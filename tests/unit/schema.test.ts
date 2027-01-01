import { describe, expect, it } from "vitest";
import {
  parseAnimationJson,
  parsePoseJson,
  parseRigJson,
  validateAnimation,
  validatePose,
  validateRig,
} from "../../src/core/schema";
import {
  pruneAnimationDocument,
  prunePoseDocument,
  serializeDocument,
} from "../../src/core/serialize";
import type {
  AnimationDocument,
  PoseDocument,
  RigDocument,
} from "../../src/core/types";

function makeValidRig(): RigDocument {
  return {
    schemaVersion: "1.0",
    type: "rig",
    name: "Test Rig",
    canvas: { width: 500, height: 500, background: "#0f172a" },
    root: {
      id: "root",
      name: "Root",
      type: "group",
      visible: true,
      pivot: { x: 250, y: 250 },
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
      children: [
        {
          id: "shape_path",
          name: "Path",
          type: "shape",
          visible: true,
          pivot: { x: 10, y: 10 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          geometry: { kind: "path", d: "M 0 0 L 10 10 Z" },
          style: { fill: "#fff", stroke: "#000", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" },
        },
        {
          id: "shape_rect",
          name: "Rect",
          type: "shape",
          visible: true,
          pivot: { x: 50, y: 50 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          geometry: { kind: "rect", x: 10, y: 20, width: 80, height: 40, rx: 6, ry: 6 },
          style: { fill: "#38bdf8", stroke: "none", strokeWidth: 0 },
        },
        {
          id: "shape_circle",
          name: "Circle",
          type: "shape",
          visible: true,
          pivot: { x: 100, y: 100 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          geometry: { kind: "circle", cx: 100, cy: 100, r: 25 },
          style: { fill: "#f472b6", stroke: "none", strokeWidth: 0 },
        },
        {
          id: "shape_ellipse",
          name: "Ellipse",
          type: "shape",
          visible: true,
          pivot: { x: 150, y: 150 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          geometry: { kind: "ellipse", cx: 150, cy: 150, rx: 30, ry: 15 },
          style: { fill: "#34d399", stroke: "none", strokeWidth: 0 },
        },
        {
          id: "shape_polygon",
          name: "Polygon",
          type: "shape",
          visible: true,
          pivot: { x: 200, y: 200 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          geometry: { kind: "polygon", points: "0,0 20,0 10,20" },
          style: { fill: "#fbbf24", stroke: "#000", strokeWidth: 1 },
        },
        {
          id: "shape_line",
          name: "Line",
          type: "shape",
          visible: true,
          pivot: { x: 250, y: 250 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          geometry: { kind: "line", x1: 0, y1: 0, x2: 50, y2: 50 },
          style: { fill: "none", stroke: "#ffffff", strokeWidth: 3, strokeLinecap: "round" },
        },
      ],
    },
  };
}

describe("schema validation & serialization", () => {
  it("validates a rig containing all 6 shape primitives", () => {
    const rig = makeValidRig();
    const res = validateRig(rig);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.root.children).toHaveLength(6);
    }
  });

  it("rejects duplicate node IDs across the rig tree with exact JSON path", () => {
    const rig = makeValidRig();
    rig.root.children.push({
      id: "nested_group",
      name: "Nested",
      type: "group",
      visible: true,
      pivot: { x: 0, y: 0 },
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
      children: [
        {
          id: "shape_rect",
          name: "Duplicate Rect",
          type: "shape",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          geometry: { kind: "circle", cx: 0, cy: 0, r: 5 },
          style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
        },
      ],
    });

    const res = validateRig(rig);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.some((e) => e.path === "root.children[6].children[0].id")).toBe(true);
      expect(res.errors.some((e) => e.message.includes('Duplicate node id "shape_rect"'))).toBe(true);
    }
  });

  it("rejects malformed JSON with a friendly (json) path error", () => {
    const res = parseRigJson("{ invalid json");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0].path).toBe("(json)");
      expect(res.errors[0].message).toContain("Failed to parse JSON");
    }
  });

  it("rejects invalid schemaVersion and reports structured error path", () => {
    const raw = { ...makeValidRig(), schemaVersion: "2.0" };
    const res = validateRig(raw);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.some((e) => e.path === "schemaVersion")).toBe(true);
    }
  });

  it("preserves unknown passthrough metadata on rig, node, pose, and animation round-trips", () => {
    const rigWithMeta = {
      ...makeValidRig(),
      author: "agent-007",
      tags: ["mascot", "v1"],
      root: {
        ...makeValidRig().root,
        customJointHint: "pelvis",
      },
    };
    const rigRes = parseRigJson(serializeDocument(rigWithMeta));
    expect(rigRes.ok).toBe(true);
    if (rigRes.ok) {
      const roundTripped = JSON.parse(serializeDocument(rigRes.data)) as Record<string, unknown>;
      expect(roundTripped.author).toBe("agent-007");
      expect((roundTripped.root as Record<string, unknown>).customJointHint).toBe("pelvis");
    }

    const poseWithMeta = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Wave High",
      rig: "../rig.vstudio.json",
      nodes: { shape_rect: { rotation: -45 } },
      generatedBy: "codex",
    };
    const poseRes = parsePoseJson(serializeDocument(poseWithMeta));
    expect(poseRes.ok).toBe(true);
    if (poseRes.ok) {
      const out = serializeDocument(poseRes.data);
      expect(out.endsWith("\n")).toBe(true);
      expect(JSON.parse(out).generatedBy).toBe("codex");
    }

    const animWithMeta = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Wave",
      rig: "../rig.vstudio.json",
      duration: 1.5,
      fps: 24,
      loop: true,
      tracks: [
        {
          nodeId: "shape_rect",
          property: "rotation",
          keyframes: [
            { time: 0, value: 0, easing: "easeInOut" },
            { time: 1.5, value: -90 },
          ],
          notes: "arm swing",
        },
      ],
      prompt: "friendly wave",
    };
    const animRes = parseAnimationJson(serializeDocument(animWithMeta));
    expect(animRes.ok).toBe(true);
    if (animRes.ok) {
      const parsed = JSON.parse(serializeDocument(animRes.data));
      expect(parsed.prompt).toBe("friendly wave");
      expect(parsed.tracks[0].notes).toBe("arm swing");
    }
  });

  it("validates and rejects invalid poses and animations", () => {
    const badPose = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Bad",
      rig: "../rig.vstudio.json",
      nodes: { arm: { opacity: 2.5 } },
    };
    const poseRes = validatePose(badPose);
    expect(poseRes.ok).toBe(false);
    if (!poseRes.ok) {
      expect(poseRes.errors[0].path).toBe("nodes.arm.opacity");
    }

    const badAnim = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Bad Anim",
      rig: "../rig.vstudio.json",
      duration: -1,
      fps: 24,
      loop: true,
      tracks: [],
    };
    const animRes = validateAnimation(badAnim);
    expect(animRes.ok).toBe(false);
    if (!animRes.ok) {
      expect(animRes.errors[0].path).toBe("duration");
    }
  });

  it("prunes empty pose overrides and empty animation tracks while sorting keyframes", () => {
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Sparse",
      rig: "../rig.vstudio.json",
      nodes: {
        empty_node: {},
        active_node: { rotation: 20, x: undefined },
      },
    };
    const cleanedPose = prunePoseDocument(pose);
    expect(Object.keys(cleanedPose.nodes)).toEqual(["active_node"]);
    expect(cleanedPose.nodes.active_node).toEqual({ rotation: 20 });

    const anim: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Test",
      rig: "../rig.vstudio.json",
      duration: 2,
      fps: 24,
      loop: true,
      tracks: [
        { nodeId: "empty", property: "x", keyframes: [] },
        {
          nodeId: "arm",
          property: "rotation",
          keyframes: [
            { time: 1.0, value: 45 },
            { time: 0.0, value: 0 },
          ],
        },
      ],
    };
    const cleanedAnim = pruneAnimationDocument(anim);
    expect(cleanedAnim.tracks).toHaveLength(1);
    expect(cleanedAnim.tracks[0].keyframes.map((k) => k.time)).toEqual([0, 1]);
  });

  it("validates swap-slot activeVariant rules and rejects invalid slot configurations", () => {
    const baseRig = makeValidRig();
    const validSlotRig: RigDocument = {
      ...baseRig,
      root: {
        ...baseRig.root,
        children: [
          {
            id: "eyes",
            name: "Eyes",
            type: "group",
            slot: true,
            activeVariant: "eyes_neutral",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            children: [
              {
                id: "eyes_neutral",
                name: "Neutral",
                type: "group",
                visible: true,
                pivot: { x: 0, y: 0 },
                transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                children: [
                  {
                    id: "grandchild_eye",
                    name: "Grandchild",
                    type: "shape",
                    visible: true,
                    pivot: { x: 0, y: 0 },
                    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                    geometry: { kind: "circle", cx: 0, cy: 0, r: 5 },
                    style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
                  },
                ],
              },
            ],
          },
          {
            id: "empty_slot",
            name: "Empty Slot",
            type: "group",
            slot: true,
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            children: [],
          },
        ],
      },
    };
    expect(validateRig(validSlotRig).ok).toBe(true);

    // Non-slot with activeVariant rejected
    const nonSlotActive = structuredClone(validSlotRig);
    (nonSlotActive.root.children[0] as { slot?: boolean }).slot = false;
    const nonSlotRes = validateRig(nonSlotActive);
    expect(nonSlotRes.ok).toBe(false);
    if (!nonSlotRes.ok) {
      expect(nonSlotRes.errors[0].path).toBe("root.children[0].activeVariant");
      expect(nonSlotRes.errors[0].message).toContain("non-slot");
    }

    // Slot referencing missing child rejected
    const missingChild = structuredClone(validSlotRig);
    (missingChild.root.children[0] as { activeVariant?: string }).activeVariant = "eyes_missing";
    const missingRes = validateRig(missingChild);
    expect(missingRes.ok).toBe(false);
    if (!missingRes.ok) {
      expect(missingRes.errors[0].path).toBe("root.children[0].activeVariant");
    }

    // Slot referencing grandchild ID (not direct child) rejected
    const grandchildRef = structuredClone(validSlotRig);
    (grandchildRef.root.children[0] as { activeVariant?: string }).activeVariant = "grandchild_eye";
    expect(validateRig(grandchildRef).ok).toBe(false);

    // Empty slot with activeVariant set rejected
    const emptyWithActive = structuredClone(validSlotRig);
    (emptyWithActive.root.children[1] as { activeVariant?: string }).activeVariant = "anything";
    expect(validateRig(emptyWithActive).ok).toBe(false);
  });

  it("validates PoseNodeOverride.variant, discriminated AnimationTrackSchema, and serialization pruning", () => {
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Happy",
      rig: "../rig.vstudio.json",
      nodes: {
        eyes: { variant: "eyes_happy" },
        empty_node: {},
      },
    };
    expect(validatePose(pose).ok).toBe(true);
    const prunedPose = prunePoseDocument(pose);
    expect(prunedPose.nodes).toEqual({ eyes: { variant: "eyes_happy" } });

    // Empty string variant rejected
    expect(
      validatePose({ ...pose, nodes: { eyes: { variant: "" } } }).ok,
    ).toBe(false);

    // Discriminated animation tracks: numeric requires number, variant requires non-empty string
    const validAnim = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Blink",
      rig: "../rig.vstudio.json",
      duration: 1,
      fps: 24,
      loop: true,
      tracks: [
        {
          nodeId: "eyes",
          property: "variant",
          keyframes: [
            { time: 0.5, value: "eyes_blink", easing: "easeInOut", note: "meta" },
            { time: 0, value: "eyes_neutral" },
          ],
          customTrackTag: "expr",
        },
        {
          nodeId: "head",
          property: "rotation",
          keyframes: [{ time: 0, value: 12 }],
        },
      ],
    };
    const animRes = validateAnimation(validAnim);
    expect(animRes.ok).toBe(true);
    if (animRes.ok) {
      const pruned = pruneAnimationDocument(animRes.data);
      const varTrack = pruned.tracks[0];
      expect(varTrack.property).toBe("variant");
      expect(varTrack.keyframes.map((k) => k.time)).toEqual([0, 0.5]);
      // easing stripped on save, unknown metadata preserved
      expect("easing" in varTrack.keyframes[1]).toBe(false);
      expect((varTrack.keyframes[1] as unknown as Record<string, unknown>).note).toBe("meta");
      expect((varTrack as unknown as Record<string, unknown>).customTrackTag).toBe("expr");
    }

    // Reject string value on numeric track
    expect(
      validateAnimation({
        ...validAnim,
        tracks: [{ nodeId: "head", property: "rotation", keyframes: [{ time: 0, value: "eyes_happy" }] }],
      }).ok,
    ).toBe(false);

    // Reject numeric value on variant track
    expect(
      validateAnimation({
        ...validAnim,
        tracks: [{ nodeId: "eyes", property: "variant", keyframes: [{ time: 0, value: 42 }] }],
      }).ok,
    ).toBe(false);
  });

  it("validates finite zIndex on rigs, poses, and animations while rejecting non-finite values and omitting zIndex by default", () => {
    const rig = makeValidRig();
    const restRes = validateRig(rig);
    expect(restRes.ok).toBe(true);
    if (restRes.ok) {
      // Backward compatibility: omitted zIndex is NOT injected as 0
      expect("zIndex" in restRes.data.root.transform).toBe(false);
    }

    // Valid finite zIndex values (negative, zero, fractional, positive)
    rig.root.children[0].transform = { ...rig.root.children[0].transform, zIndex: -2.5 };
    rig.root.children[1].transform = { ...rig.root.children[1].transform, zIndex: 3 };
    expect(validateRig(rig).ok).toBe(true);

    // Non-finite zIndex rejected on rig
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const badRig = makeValidRig();
      badRig.root.children[0].transform = { ...badRig.root.children[0].transform, zIndex: bad };
      expect(validateRig(badRig).ok).toBe(false);
    }

    // Valid & invalid zIndex on pose
    expect(
      validatePose({
        schemaVersion: "1.0",
        type: "pose",
        name: "Z Pose",
        rig: "../rig.vstudio.json",
        nodes: { shape_rect: { zIndex: -1 } },
      }).ok,
    ).toBe(true);
    expect(
      validatePose({
        schemaVersion: "1.0",
        type: "pose",
        name: "Bad Z Pose",
        rig: "../rig.vstudio.json",
        nodes: { shape_rect: { zIndex: Number.POSITIVE_INFINITY } },
      }).ok,
    ).toBe(false);

    // Valid & invalid zIndex animation track
    expect(
      validateAnimation({
        schemaVersion: "1.0",
        type: "animation",
        name: "Z Anim",
        rig: "../rig.vstudio.json",
        duration: 1.5,
        fps: 24,
        loop: true,
        tracks: [
          {
            nodeId: "shape_rect",
            property: "zIndex",
            keyframes: [
              { time: 0, value: 0, easing: "step" },
              { time: 0.5, value: 1, easing: "step" },
            ],
          },
        ],
      }).ok,
    ).toBe(true);
    expect(
      validateAnimation({
        schemaVersion: "1.0",
        type: "animation",
        name: "Bad Z Anim",
        rig: "../rig.vstudio.json",
        duration: 1.5,
        fps: 24,
        loop: true,
        tracks: [
          {
            nodeId: "shape_rect",
            property: "zIndex",
            keyframes: [{ time: 0, value: Number.NaN }],
          },
        ],
      }).ok,
    ).toBe(false);
  });

  it("validates clipBy targets and rejects INVALID_CLIP_TARGET and CLIP_CYCLE", () => {
    // Valid sibling clipBy
    const validRig = makeValidRig();
    validRig.root.children[1].clipBy = "shape_circle";
    expect(validateRig(validRig).ok).toBe(true);

    // Missing target -> INVALID_CLIP_TARGET
    const missingRig = makeValidRig();
    missingRig.root.children[0].clipBy = "does_not_exist";
    const missingRes = validateRig(missingRig);
    expect(missingRes.ok).toBe(false);
    if (!missingRes.ok) {
      expect(missingRes.errors[0].path).toBe("root.children[0].clipBy");
      expect(missingRes.errors[0].message).toContain("[INVALID_CLIP_TARGET]");
    }

    // Group target -> INVALID_CLIP_TARGET
    const groupTargetRig = makeValidRig();
    groupTargetRig.root.children[0].clipBy = "root";
    const groupTargetRes = validateRig(groupTargetRig);
    expect(groupTargetRes.ok).toBe(false);
    if (!groupTargetRes.ok) {
      expect(groupTargetRes.errors[0].message).toContain("[INVALID_CLIP_TARGET]");
    }

    // Self-clip -> CLIP_CYCLE
    const selfRig = makeValidRig();
    selfRig.root.children[0].clipBy = "shape_path";
    const selfRes = validateRig(selfRig);
    expect(selfRes.ok).toBe(false);
    if (!selfRes.ok) {
      expect(selfRes.errors[0].message).toContain("[CLIP_CYCLE]");
    }

    // Direct child & deeply nested descendant clip -> CLIP_CYCLE
    const cycleRig = makeValidRig();
    cycleRig.root.children.push({
      id: "outer_group",
      name: "Outer",
      type: "group",
      visible: true,
      clipBy: "deep_shape",
      pivot: { x: 0, y: 0 },
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
      children: [
        {
          id: "inner_group",
          name: "Inner",
          type: "group",
          visible: true,
          clipBy: "deep_shape",
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [
            {
              id: "deep_shape",
              name: "Deep Shape",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              geometry: { kind: "circle", cx: 0, cy: 0, r: 10 },
              style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
            },
          ],
        },
      ],
    });
    const cycleRes = validateRig(cycleRig);
    expect(cycleRes.ok).toBe(false);
    if (!cycleRes.ok) {
      const cycleMsgs = cycleRes.errors.filter((e) => e.message.includes("[CLIP_CYCLE]"));
      expect(cycleMsgs).toHaveLength(2);
    }
  });

  it("validates constraints.rotation, ikChains, and curve deformers and emits all 7 new bracketed error codes", () => {
    const makeRigWithLimb = (): RigDocument => ({
      schemaVersion: "1.0",
      type: "rig",
      name: "IK & Deformer Rig",
      canvas: { width: 400, height: 400, background: "transparent" },
      root: {
        id: "root",
        name: "Root",
        type: "group",
        visible: true,
        pivot: { x: 0, y: 0 },
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
        children: [
          {
            id: "upper",
            name: "Upper",
            type: "group",
            visible: true,
            pivot: { x: 100, y: 100 },
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            children: [
              {
                id: "lower",
                name: "Lower",
                type: "group",
                visible: true,
                pivot: { x: 100, y: 150 },
                transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                constraints: { rotation: { min: -45, max: 145 } },
                children: [
                  {
                    id: "hand",
                    name: "Hand",
                    type: "group",
                    visible: true,
                    pivot: { x: 100, y: 200 },
                    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                    children: [],
                  },
                ],
              },
            ],
          },
          {
            id: "sleeve_path",
            name: "Sleeve",
            type: "shape",
            visible: true,
            pivot: { x: 100, y: 150 },
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            geometry: { kind: "path", d: "M 100 100 L 100 200" },
            style: { fill: "none", stroke: "#000", strokeWidth: 4 },
            deformer: {
              type: "curve",
              boneIds: ["upper", "lower", "hand"],
              falloff: 1.0,
            },
          },
          {
            id: "box_rect",
            name: "Box",
            type: "shape",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            geometry: { kind: "rect", x: 0, y: 0, width: 20, height: 20 },
            style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
          },
        ],
      },
      ikChains: [
        {
          id: "arm_ik",
          name: "Arm IK",
          upperId: "upper",
          lowerId: "lower",
          effectorId: "hand",
          bendDirection: 1,
          enabled: true,
        },
      ],
    });

    // Valid rig passes
    expect(validateRig(makeRigWithLimb()).ok).toBe(true);

    // 1. [INVALID_ROTATION_LIMIT] min > max
    const badLimit = makeRigWithLimb();
    const upperGroup = badLimit.root.children[0];
    if (upperGroup.type === "group" && upperGroup.children[0].type === "group") {
      upperGroup.children[0].constraints = { rotation: { min: 90, max: 10 } };
    }
    const r1 = validateRig(badLimit);
    expect(r1.ok).toBe(false);
    if (!r1.ok) {
      expect(r1.errors.some((e) => e.message.includes("[INVALID_ROTATION_LIMIT]"))).toBe(true);
    }

    // 2. [DUPLICATE_IK_CHAIN_ID]
    const dupIk = makeRigWithLimb();
    dupIk.ikChains!.push({ ...dupIk.ikChains![0] });
    const r2 = validateRig(dupIk);
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.errors.some((e) => e.message.includes("[DUPLICATE_IK_CHAIN_ID]"))).toBe(true);
    }

    // 3. [INVALID_IK_CHAIN] broken ancestry
    const badIk = makeRigWithLimb();
    badIk.ikChains![0].effectorId = "upper";
    const r3 = validateRig(badIk);
    expect(r3.ok).toBe(false);
    if (!r3.ok) {
      expect(r3.errors.some((e) => e.message.includes("[INVALID_IK_CHAIN]"))).toBe(true);
    }

    // 4. [INVALID_DEFORMER_TARGET] non-path shape
    const badDeformTarget = makeRigWithLimb();
    const rectShape = badDeformTarget.root.children[2];
    if (rectShape.type === "shape") {
      rectShape.deformer = { type: "curve", boneIds: ["upper", "lower"] };
    }
    const r4 = validateRig(badDeformTarget);
    expect(r4.ok).toBe(false);
    if (!r4.ok) {
      expect(r4.errors.some((e) => e.message.includes("[INVALID_DEFORMER_TARGET]"))).toBe(true);
    }

    // 5. [INVALID_DEFORMER_BONE] < 2 bones, duplicate, missing, or non-group
    const badDeformBones = makeRigWithLimb();
    const pathShape = badDeformBones.root.children[1];
    if (pathShape.type === "shape") {
      pathShape.deformer = { type: "curve", boneIds: ["upper"] };
    }
    const r5 = validateRig(badDeformBones);
    expect(r5.ok).toBe(false);
    if (!r5.ok) {
      expect(r5.errors.some((e) => e.message.includes("[INVALID_DEFORMER_BONE]"))).toBe(true);
    }

    const dupBone = makeRigWithLimb();
    if (dupBone.root.children[1].type === "shape") {
      dupBone.root.children[1].deformer = { type: "curve", boneIds: ["upper", "upper"] };
    }
    const r5b = validateRig(dupBone);
    expect(r5b.ok).toBe(false);
    if (!r5b.ok) {
      expect(r5b.errors.some((e) => e.message.includes("[INVALID_DEFORMER_BONE]"))).toBe(true);
    }

    const shapeBone = makeRigWithLimb();
    if (shapeBone.root.children[1].type === "shape") {
      shapeBone.root.children[1].deformer = { type: "curve", boneIds: ["upper", "box_rect"] };
    }
    const r5c = validateRig(shapeBone);
    expect(r5c.ok).toBe(false);
    if (!r5c.ok) {
      expect(r5c.errors.some((e) => e.message.includes("[INVALID_DEFORMER_BONE]"))).toBe(true);
    }

    // 6. [INVALID_DEFORMER_FALLOFF] <= 0
    const badFalloff = makeRigWithLimb();
    if (badFalloff.root.children[1].type === "shape") {
      badFalloff.root.children[1].deformer = {
        type: "curve",
        boneIds: ["upper", "lower"],
        falloff: 0,
      };
    }
    const r6 = validateRig(badFalloff);
    expect(r6.ok).toBe(false);
    if (!r6.ok) {
      expect(r6.errors.some((e) => e.message.includes("[INVALID_DEFORMER_FALLOFF]"))).toBe(true);
    }

    // 7. [INVALID_PATH_DATA] unparseable d on deformed path
    const badPath = makeRigWithLimb();
    if (badPath.root.children[1].type === "shape") {
      badPath.root.children[1].geometry = { kind: "path", d: "NOT_VALID_SVG" };
    }
    const r7 = validateRig(badPath);
    expect(r7.ok).toBe(false);
    if (!r7.ok) {
      expect(r7.errors.some((e) => e.message.includes("[INVALID_PATH_DATA]"))).toBe(true);
    }
  });

  it("validates constraints.lockTranslate booleans and rejects non-boolean values", () => {
    const makeRigWithGroup = (lockTranslate?: unknown) => {
      const rig = makeValidRig();
      rig.root.children.push({
        id: "limb_group",
        name: "Limb",
        type: "group",
        visible: true,
        pivot: { x: 0, y: 0 },
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
        ...(lockTranslate !== undefined
          ? { constraints: { lockTranslate } }
          : {}),
        children: [],
      } as unknown as RigDocument["root"]["children"][number]);
      return rig;
    };

    expect(validateRig(makeRigWithGroup(true)).ok).toBe(true);
    expect(validateRig(makeRigWithGroup(false)).ok).toBe(true);
    expect(validateRig(makeRigWithGroup(undefined)).ok).toBe(true);

    for (const bad of ["true", 1, null]) {
      const res = validateRig(makeRigWithGroup(bad));
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(
          res.errors.some(
            (e) =>
              e.path.endsWith(".lockTranslate") &&
              e.message.includes("constraints.lockTranslate must be a boolean") &&
              e.message.includes("[INVALID_TRANSLATE_LOCK]"),
          ),
        ).toBe(true);
      }
    }
  });

  it("validates cubic-bezier easings and stepHold and emits [INVALID_EASING] and [INVALID_STEP_HOLD]", () => {
    const validAnim = {
      schemaVersion: "1.0" as const,
      type: "animation" as const,
      name: "Polish Anim",
      rig: "../rig.vstudio.json",
      duration: 1.2,
      fps: 24,
      loop: true,
      stepHold: 2,
      tracks: [
        {
          nodeId: "head",
          property: "rotation" as const,
          keyframes: [
            { time: 0, value: 0, easing: "cubic-bezier(0.34,1.56,0.64,1)" },
            { time: 1.2, value: 20, easing: "cubic-bezier(0.36,-0.45,0.66,1)" },
          ],
        },
      ],
    };
    expect(validateAnimation(validAnim).ok).toBe(true);

    // Malformed / out-of-bounds easing -> [INVALID_EASING]
    for (const badEasing of [
      "bounce",
      "cubic-bezier(1.2,0,0.5,1)",
      "cubic-bezier(0.2,4.0,0.5,1)",
      "cubic-bezier(0.2,0.5,0.8)",
    ]) {
      const res = validateAnimation({
        ...validAnim,
        tracks: [
          {
            nodeId: "head",
            property: "rotation",
            keyframes: [{ time: 0, value: 0, easing: badEasing }],
          },
        ],
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.errors.some((e) => e.message.includes("[INVALID_EASING]"))).toBe(true);
      }
    }

    // Invalid stepHold -> [INVALID_STEP_HOLD]
    for (const badHold of [0, -2, 1.5, "2", null]) {
      const res = validateAnimation({
        ...validAnim,
        stepHold: badHold,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(
          res.errors.some(
            (e) =>
              e.path === "stepHold" &&
              e.message.includes("[INVALID_STEP_HOLD]"),
          ),
        ).toBe(true);
      }
    }
  });
});
