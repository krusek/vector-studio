import { describe, expect, it } from "vitest";
import { applyMatrixToPoint, composeLocalMatrix } from "../../src/core/math";
import {
  applyAnimationPatches,
  applyPosePatches,
  applyRigPatches,
} from "../../src/core/patch";
import { createDefaultShapeNode, findNodeById } from "../../src/core/tree";
import type {
  AnimationDocument,
  GroupNode,
  PoseDocument,
  RigDocument,
  ShapeNode,
} from "../../src/core/types";

function makeRig(): RigDocument & { customMeta?: string } {
  return {
    schemaVersion: "1.0",
    type: "rig",
    name: "TestRig",
    customMeta: "keep-me",
    canvas: { width: 400, height: 400, background: "transparent" },
    root: {
      id: "root",
      name: "Root",
      type: "group",
      visible: true,
      pivot: { x: 200, y: 200 },
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
      children: [
        {
          id: "right_arm",
          name: "Right Arm",
          type: "group",
          visible: true,
          pivot: { x: 100, y: 150 },
          transform: {
            x: 12,
            y: -8,
            rotation: 37,
            scaleX: 1.25,
            scaleY: 0.85,
            opacity: 1,
          },
          children: [
            {
              id: "arm_shape",
              name: "Arm Shape",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: {
                x: 0,
                y: 0,
                rotation: 0,
                scaleX: 1,
                scaleY: 1,
                opacity: 1,
              },
              geometry: { kind: "rect", x: 100, y: 150, width: 80, height: 20 },
              style: { fill: "#3b82f6", stroke: "#0f172a", strokeWidth: 2 },
            },
          ],
        },
      ],
    },
  };
}

describe("src/core/patch", () => {
  it("applies rig transform, style, visible, and rename patches while preserving passthrough metadata", () => {
    const rig = makeRig();
    const res = applyRigPatches(rig, [
      { kind: "set-transform", nodeId: "right_arm", patch: { rotation: -45 } },
      {
        kind: "set-style",
        nodeId: "arm_shape",
        style: { fill: "#ef4444", strokeWidth: 4 },
      },
      { kind: "set-visible", nodeId: "arm_shape", visible: false },
      { kind: "rename", nodeId: "right_arm", newName: "Waving Arm" },
    ]);

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect((res.document as RigDocument & { customMeta?: string }).customMeta).toBe(
      "keep-me",
    );
    const arm = findNodeById(res.document.root, "right_arm");
    expect(arm?.transform.rotation).toBe(-45);
    expect(arm?.name).toBe("Waving Arm");

    const shape = findNodeById(res.document.root, "arm_shape");
    expect(shape?.visible).toBe(false);
    if (shape?.type === "shape") {
      expect(shape.style.fill).toBe("#ef4444");
      expect(shape.style.strokeWidth).toBe(4);
    }
    expect(res.changes).toHaveLength(4);
  });

  it("preserves world-space geometry within < 0.01px on --set-pivot --compensate for rotated & scaled groups", () => {
    const rig = makeRig();
    const beforeArm = findNodeById(rig.root, "right_arm")!;
    const beforeMatrix = composeLocalMatrix(beforeArm.transform, beforeArm.pivot);
    const samplePoints = [
      { x: 100, y: 150 },
      { x: 180, y: 170 },
      { x: 140, y: 160 },
    ];
    const beforeWorld = samplePoints.map((p) =>
      applyMatrixToPoint(beforeMatrix, p),
    );

    const res = applyRigPatches(rig, [
      {
        kind: "set-pivot",
        nodeId: "right_arm",
        pivot: { x: 145, y: 162 },
        compensate: true,
      },
    ]);

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const afterArm = findNodeById(res.document.root, "right_arm")!;
    expect(afterArm.pivot).toEqual({ x: 145, y: 162 });
    const afterMatrix = composeLocalMatrix(afterArm.transform, afterArm.pivot);
    const afterWorld = samplePoints.map((p) =>
      applyMatrixToPoint(afterMatrix, p),
    );

    for (let i = 0; i < samplePoints.length; i += 1) {
      const dist = Math.hypot(
        afterWorld[i].x - beforeWorld[i].x,
        afterWorld[i].y - beforeWorld[i].y,
      );
      expect(dist).toBeLessThan(0.01);
    }
  });

  it("rejects setting style on a group or missing node transactionally", () => {
    const rig = makeRig();
    const groupStyleRes = applyRigPatches(rig, [
      { kind: "set-style", nodeId: "right_arm", style: { fill: "#000" } },
    ]);
    expect(groupStyleRes.ok).toBe(false);

    const missingRes = applyRigPatches(rig, [
      { kind: "set-visible", nodeId: "no_such_node", visible: false },
    ]);
    expect(missingRes.ok).toBe(false);
  });

  it("patches pose overrides and removes nodes while preserving passthrough metadata", () => {
    const pose: PoseDocument & { author?: string } = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Wave",
      rig: "../rig.vstudio.json",
      author: "agent",
      nodes: {
        right_arm: { rotation: -20 },
      },
    };

    const res = applyPosePatches(pose, [
      { kind: "set-transform", nodeId: "right_arm", patch: { x: 5 } },
      { kind: "set-transform", nodeId: "head", patch: { rotation: 10 } },
      { kind: "remove-node", nodeId: "right_arm" },
    ]);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect((res.document as PoseDocument & { author?: string }).author).toBe(
      "agent",
    );
    expect(res.document.nodes.right_arm).toBeUndefined();
    expect(res.document.nodes.head).toEqual({ rotation: 10 });

    const badRemove = applyPosePatches(pose, [
      { kind: "remove-node", nodeId: "not_in_pose" },
    ]);
    expect(badRemove.ok).toBe(false);
  });

  it("patches animation keyframes (1e-6s matching, sorting, empty track pruning, opacity bounds, meta)", () => {
    const anim: AnimationDocument & { note?: string } = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Wave",
      rig: "../rig.vstudio.json",
      note: "keep-note",
      duration: 1.0,
      fps: 24,
      loop: true,
      tracks: [
        {
          nodeId: "right_arm",
          property: "rotation",
          keyframes: [
            { time: 0, value: 0, easing: "linear" },
            { time: 0.5, value: -30, easing: "easeInOut" },
          ],
        },
      ],
    };

    const res = applyAnimationPatches(anim, [
      // Update existing keyframe within 1e-6s
      {
        kind: "set-keyframe",
        nodeId: "right_arm",
        property: "rotation",
        time: 0.5000001,
        value: -45,
        easing: "easeOut",
      },
      // Insert out-of-order keyframe to verify ascending sort
      {
        kind: "set-keyframe",
        nodeId: "right_arm",
        property: "rotation",
        time: 0.25,
        value: -20,
      },
      // Add new track and then delete its only keyframe -> track pruned
      {
        kind: "set-keyframe",
        nodeId: "head",
        property: "opacity",
        time: 0,
        value: 0.8,
      },
      {
        kind: "delete-keyframe",
        nodeId: "head",
        property: "opacity",
        time: 0,
      },
      { kind: "set-meta", duration: 2.0, fps: 30, loop: false },
    ]);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect((res.document as AnimationDocument & { note?: string }).note).toBe(
      "keep-note",
    );
    expect(res.document.duration).toBe(2.0);
    expect(res.document.fps).toBe(30);
    expect(res.document.loop).toBe(false);
    expect(res.document.tracks).toHaveLength(1);
    expect(res.document.tracks[0].keyframes.map((k) => k.time)).toEqual([
      0, 0.25, 0.5000001,
    ]);
    expect(res.document.tracks[0].keyframes[2].value).toBe(-45);

    // Reject out-of-range opacity
    const badOpacity = applyAnimationPatches(anim, [
      {
        kind: "set-keyframe",
        nodeId: "head",
        property: "opacity",
        time: 0.2,
        value: 1.5,
      },
    ]);
    expect(badOpacity.ok).toBe(false);

    // Reject deleting non-existent keyframe
    const badDelete = applyAnimationPatches(anim, [
      {
        kind: "delete-keyframe",
        nodeId: "right_arm",
        property: "rotation",
        time: 0.99,
      },
    ]);
    expect(badDelete.ok).toBe(false);
  });

  it("applies set-variant on rigs/poses and variant keyframes on animations (rejecting non-step easing)", () => {
    const rig = makeRig();
    rig.root.children.push({
      id: "eyes",
      name: "Eyes",
      type: "group",
      slot: true,
      activeVariant: "eyes_a",
      visible: true,
      pivot: { x: 0, y: 0 },
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
      children: [
        {
          id: "eyes_a",
          name: "A",
          type: "shape",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          geometry: { kind: "circle", cx: 0, cy: 0, r: 5 },
          style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
        },
        {
          id: "eyes_b",
          name: "B",
          type: "shape",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          geometry: { kind: "circle", cx: 0, cy: 0, r: 8 },
          style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
        },
      ],
    });

    // Rig set-variant valid & invalid
    const rigOk = applyRigPatches(rig, [
      { kind: "set-variant", nodeId: "eyes", variantId: "eyes_b" },
    ]);
    expect(rigOk.ok).toBe(true);
    if (rigOk.ok) {
      const eyes = findNodeById(rigOk.document.root, "eyes");
      expect(eyes?.type === "group" && eyes.activeVariant).toBe("eyes_b");
    }

    expect(
      applyRigPatches(rig, [{ kind: "set-variant", nodeId: "right_arm", variantId: "arm_shape" }]).ok,
    ).toBe(false);
    expect(
      applyRigPatches(rig, [{ kind: "set-variant", nodeId: "eyes", variantId: "missing" }]).ok,
    ).toBe(false);

    // Pose set-variant
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "P",
      rig: "../rig.vstudio.json",
      nodes: {},
    };
    const poseRes = applyPosePatches(pose, [
      { kind: "set-variant", nodeId: "eyes", variantId: "eyes_b" },
    ]);
    expect(poseRes.ok).toBe(true);
    if (poseRes.ok) {
      expect(poseRes.document.nodes.eyes).toEqual({ variant: "eyes_b" });
    }

    // Animation variant keyframes: upsert, omit easing on save, reject non-step easing, delete
    const anim: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "A",
      rig: "../rig.vstudio.json",
      duration: 1,
      fps: 24,
      loop: false,
      tracks: [],
    };
    const animBadEasing = applyAnimationPatches(anim, [
      {
        kind: "set-keyframe",
        nodeId: "eyes",
        property: "variant",
        time: 0,
        value: "eyes_a",
        easing: "linear",
      },
    ]);
    expect(animBadEasing.ok).toBe(false);

    const animOk = applyAnimationPatches(anim, [
      {
        kind: "set-keyframe",
        nodeId: "eyes",
        property: "variant",
        time: 0.5,
        value: "eyes_b",
        easing: "step",
      },
      {
        kind: "set-keyframe",
        nodeId: "eyes",
        property: "variant",
        time: 0,
        value: "eyes_a",
      },
    ]);
    expect(animOk.ok).toBe(true);
    if (animOk.ok) {
      const vt = animOk.document.tracks[0];
      expect(vt.property).toBe("variant");
      expect(vt.keyframes).toEqual([
        { time: 0, value: "eyes_a" },
        { time: 0.5, value: "eyes_b" },
      ]);
      const animDel = applyAnimationPatches(animOk.document, [
        { kind: "delete-keyframe", nodeId: "eyes", property: "variant", time: 0.5 },
      ]);
      expect(animDel.ok).toBe(true);
      if (animDel.ok) {
        expect(animDel.document.tracks[0].keyframes).toHaveLength(1);
      }
    }
  });

  it("applies set-clip and zIndex patches across rigs, poses, and animations", () => {
    const rig = makeRig();
    rig.root.children.push({
      id: "mask_circle",
      name: "Mask Circle",
      type: "shape",
      visible: false,
      pivot: { x: 0, y: 0 },
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
      geometry: { kind: "circle", cx: 100, cy: 100, r: 40 },
      style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
    });

    // Valid set-clip and set-transform zIndex
    const res = applyRigPatches(rig, [
      { kind: "set-clip", nodeId: "right_arm", clipBy: "mask_circle" },
      { kind: "set-transform", nodeId: "right_arm", patch: { zIndex: -2 } },
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const arm = res.document.root.children.find((c) => c.id === "right_arm");
    expect(arm?.clipBy).toBe("mask_circle");
    expect(arm?.transform.zIndex).toBe(-2);

    // Clear clipBy with null
    const cleared = applyRigPatches(res.document, [
      { kind: "set-clip", nodeId: "right_arm", clipBy: null },
    ]);
    expect(cleared.ok).toBe(true);
    if (cleared.ok) {
      const armAfter = cleared.document.root.children.find((c) => c.id === "right_arm");
      expect("clipBy" in (armAfter ?? {})).toBe(false);
    }

    // Reject missing target, group target, self-clip, and descendant cycle
    expect(
      applyRigPatches(rig, [{ kind: "set-clip", nodeId: "right_arm", clipBy: "ghost" }]).ok,
    ).toBe(false);
    expect(
      applyRigPatches(rig, [{ kind: "set-clip", nodeId: "mask_circle", clipBy: "right_arm" }]).ok,
    ).toBe(false);
    expect(
      applyRigPatches(rig, [{ kind: "set-clip", nodeId: "mask_circle", clipBy: "mask_circle" }]).ok,
    ).toBe(false);
    expect(
      applyRigPatches(rig, [{ kind: "set-clip", nodeId: "right_arm", clipBy: "arm_shape" }]).ok,
    ).toBe(false);

    // Pose zIndex override
    const poseRes = applyPosePatches(
      {
        schemaVersion: "1.0",
        type: "pose",
        name: "Z Pose",
        rig: "../rig.vstudio.json",
        nodes: {},
      },
      [{ kind: "set-transform", nodeId: "right_arm", patch: { zIndex: 3 } }],
    );
    expect(poseRes.ok).toBe(true);
    if (poseRes.ok) {
      expect(poseRes.document.nodes.right_arm.zIndex).toBe(3);
    }

    // Animation zIndex keyframe set & delete
    const animRes = applyAnimationPatches(
      {
        schemaVersion: "1.0",
        type: "animation",
        name: "Z Anim",
        rig: "../rig.vstudio.json",
        duration: 1.5,
        fps: 24,
        loop: true,
        tracks: [],
      },
      [
        {
          kind: "set-keyframe",
          nodeId: "right_arm",
          property: "zIndex",
          time: 0,
          value: 0,
          easing: "step",
        },
        {
          kind: "set-keyframe",
          nodeId: "right_arm",
          property: "zIndex",
          time: 0.5,
          value: 1,
          easing: "step",
        },
      ],
    );
    expect(animRes.ok).toBe(true);
    if (animRes.ok) {
      expect(animRes.document.tracks).toHaveLength(1);
      expect(animRes.document.tracks[0].property).toBe("zIndex");
      const delRes = applyAnimationPatches(animRes.document, [
        { kind: "delete-keyframe", nodeId: "right_arm", property: "zIndex", time: 0.5 },
      ]);
      expect(delRes.ok).toBe(true);
      if (delRes.ok) {
        expect(delRes.document.tracks[0].keyframes).toHaveLength(1);
      }
    }
  });

  it("supports set-path, convert-to-path, add-shape chaining, delete-node cleanup, and preserves untouched d & metadata", () => {
    const rig = makeRig();
    const untouchedD = "M   1.000   2.000   L  10.000   2.000";
    const existingPath = createDefaultShapeNode("path", {
      id: "untouched_path",
      geometry: { kind: "path", d: untouchedD },
    });
    const clipMask = createDefaultShapeNode("circle", {
      id: "clip_mask",
      geometry: { kind: "circle", cx: 0, cy: 0, r: 25 },
    });
    const clippedNode = {
      ...createDefaultShapeNode("rect", { id: "clipped_rect" }),
      clipBy: "clip_mask",
    };
    rig.root.children.push(existingPath, clipMask, clippedNode);

    const newBadge = createDefaultShapeNode("rect", {
      id: "badge",
      geometry: { kind: "rect", x: 0, y: 0, width: 40, height: 20 },
    });

    // Chain add-shape -> set-style -> convert-to-path -> set-path in one atomic call
    const chained = applyRigPatches(rig, [
      { kind: "add-shape", parentGroupId: "root", shape: newBadge },
      { kind: "set-style", nodeId: "badge", style: { fill: "#22c55e" } },
      { kind: "convert-to-path", nodeId: "badge" },
      { kind: "set-path", nodeId: "badge", d: "M 0 0 C 10 0 20 10 30 10 Z" },
    ]);
    expect(chained.ok).toBe(true);
    if (!chained.ok) return;

    // Passthrough custom metadata & untouched path d preserved verbatim
    expect((chained.document as RigDocument & { customMeta?: string }).customMeta).toBe(
      "keep-me",
    );
    const untouchedAfter = findNodeById(chained.document.root, "untouched_path") as ShapeNode;
    expect(untouchedAfter.geometry).toEqual({ kind: "path", d: untouchedD });

    const badgeAfter = findNodeById(chained.document.root, "badge") as ShapeNode;
    expect(badgeAfter.style.fill).toBe("#22c55e");
    expect(badgeAfter.geometry).toEqual({
      kind: "path",
      d: "M 0 0 C 10 0 20 10 30 10 Z",
    });

    // Idempotent convert-to-path on an existing path
    const idemp = applyRigPatches(chained.document, [
      { kind: "convert-to-path", nodeId: "badge" },
    ]);
    expect(idemp.ok).toBe(true);

    // delete-node removes clip_mask and auto-clears clipBy on clipped_rect
    const deleted = applyRigPatches(chained.document, [
      { kind: "delete-node", nodeId: "clip_mask" },
    ]);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(findNodeById(deleted.document.root, "clip_mask")).toBeNull();
    expect(findNodeById(deleted.document.root, "clipped_rect")?.clipBy).toBeUndefined();

    // Domain errors:
    // - malformed SVG d on set-path
    expect(
      applyRigPatches(chained.document, [
        { kind: "set-path", nodeId: "badge", d: "L 10 20" },
      ]).ok,
    ).toBe(false);
    // - set-path on non-path primitive
    expect(
      applyRigPatches(chained.document, [
        { kind: "set-path", nodeId: "clipped_rect", d: "M 0 0 L 10 10" },
      ]).ok,
    ).toBe(false);
    // - convert-to-path on GroupNode
    expect(
      applyRigPatches(chained.document, [
        { kind: "convert-to-path", nodeId: "root" },
      ]).ok,
    ).toBe(false);
    // - delete-node on root
    expect(
      applyRigPatches(chained.document, [
        { kind: "delete-node", nodeId: "root" },
      ]).ok,
    ).toBe(false);
    // - add-shape with duplicate ID
    expect(
      applyRigPatches(chained.document, [
        { kind: "add-shape", parentGroupId: "root", shape: newBadge },
      ]).ok,
    ).toBe(false);
  });

  it("supports set-rotation-limit, add-ik, remove-ik, set-deformer, delete-node IK pruning, and solve-ik on pose & animation", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "IK Patch Rig",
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
            id: "sleeve",
            name: "Sleeve",
            type: "shape",
            visible: true,
            pivot: { x: 100, y: 150 },
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            geometry: { kind: "path", d: "M 100 100 L 100 200" },
            style: { fill: "none", stroke: "#000", strokeWidth: 4 },
          },
        ],
      },
    };

    const patchedRig = applyRigPatches(rig, [
      { kind: "set-rotation-limit", nodeId: "lower", limit: { min: -45, max: 145 } },
      {
        kind: "add-ik",
        chain: {
          id: "arm_ik",
          name: "Arm IK",
          upperId: "upper",
          lowerId: "lower",
          effectorId: "hand",
          bendDirection: 1,
          enabled: true,
        },
      },
      {
        kind: "set-deformer",
        nodeId: "sleeve",
        deformer: { type: "curve", boneIds: ["upper", "lower", "hand"], falloff: 1.2 },
      },
    ]);
    expect(patchedRig.ok).toBe(true);
    if (!patchedRig.ok) return;

    expect(patchedRig.document.ikChains).toHaveLength(1);
    const sleeve = findNodeById(patchedRig.document.root, "sleeve") as ShapeNode;
    expect(sleeve.deformer?.boneIds).toEqual(["upper", "lower", "hand"]);

    // Pose solve-ik writes FK rotations on upper and lower
    const poseRes = applyPosePatches(
      {
        schemaVersion: "1.0",
        type: "pose",
        name: "Reach",
        rig: "../rig.vstudio.json",
        nodes: {},
      },
      [
        {
          kind: "solve-ik",
          rig: patchedRig.document,
          chainId: "arm_ik",
          target: { x: 150, y: 150 },
        },
      ],
    );
    expect(poseRes.ok).toBe(true);
    if (poseRes.ok) {
      expect(typeof poseRes.document.nodes.upper.rotation).toBe("number");
      expect(typeof poseRes.document.nodes.lower.rotation).toBe("number");
    }

    // Animation solve-ik stamps rotation keyframes at t=0.5 with easing
    const animRes = applyAnimationPatches(
      {
        schemaVersion: "1.0",
        type: "animation",
        name: "ReachAnim",
        rig: "../rig.vstudio.json",
        duration: 1,
        fps: 24,
        loop: false,
        tracks: [],
      },
      [
        {
          kind: "solve-ik",
          rig: patchedRig.document,
          chainId: "arm_ik",
          target: { x: 150, y: 150 },
          time: 0.5,
          easing: "easeOut",
        },
      ],
    );
    expect(animRes.ok).toBe(true);
    if (animRes.ok) {
      expect(animRes.document.tracks).toHaveLength(2);
      expect(animRes.document.tracks[0].keyframes[0].time).toBe(0.5);
      expect(animRes.document.tracks[0].keyframes[0].easing).toBe("easeOut");
    }

    // delete-node prunes broken IK chains and removes deleted bone from deformer
    const afterDelete = applyRigPatches(patchedRig.document, [
      { kind: "delete-node", nodeId: "hand" },
    ]);
    expect(afterDelete.ok).toBe(true);
    if (afterDelete.ok) {
      expect(afterDelete.document.ikChains).toBeUndefined();
      const sAfter = findNodeById(afterDelete.document.root, "sleeve") as ShapeNode;
      expect(sAfter.deformer?.boneIds).toEqual(["upper", "lower"]);
    }

    // remove-ik removes existing chain and fails on unknown chain
    const afterRemove = applyRigPatches(patchedRig.document, [
      { kind: "remove-ik", chainId: "arm_ik" },
    ]);
    expect(afterRemove.ok).toBe(true);
    if (afterRemove.ok) {
      expect(afterRemove.document.ikChains).toBeUndefined();
    }
    expect(
      applyRigPatches(patchedRig.document, [
        { kind: "remove-ik", chainId: "missing_ik" },
      ]).ok,
    ).toBe(false);
  });

  it("supports set-translate-lock on rig and move-with-pins on pose & animation", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Pinned Patch Rig",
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
            id: "body_root",
            name: "Body Root",
            type: "group",
            visible: true,
            pivot: { x: 200, y: 200 },
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            children: [
              {
                id: "left_leg",
                name: "Left Leg",
                type: "group",
                visible: true,
                pivot: { x: 180, y: 240 },
                transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                children: [
                  {
                    id: "left_shin",
                    name: "Left Shin",
                    type: "group",
                    visible: true,
                    pivot: { x: 180, y: 300 },
                    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                    children: [
                      {
                        id: "left_foot",
                        name: "Left Foot",
                        type: "group",
                        visible: true,
                        pivot: { x: 180, y: 360 },
                        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                        children: [],
                      },
                    ],
                  },
                ],
              },
              {
                id: "marker_shape",
                name: "Marker",
                type: "shape",
                visible: true,
                pivot: { x: 200, y: 200 },
                transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                geometry: { kind: "circle", cx: 200, cy: 200, r: 10 },
                style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
              },
            ],
          },
        ],
      },
      ikChains: [
        {
          id: "left_leg_ik",
          name: "Left Leg IK",
          upperId: "left_leg",
          lowerId: "left_shin",
          effectorId: "left_foot",
          bendDirection: -1,
          enabled: true,
        },
        {
          id: "disabled_ik",
          name: "Disabled IK",
          upperId: "left_leg",
          lowerId: "left_shin",
          effectorId: "left_foot",
          bendDirection: -1,
          enabled: false,
        },
      ],
    };

    // set-translate-lock true -> false -> null (pruning empty constraints)
    const locked = applyRigPatches(rig, [
      { kind: "set-translate-lock", nodeId: "left_leg", lockTranslate: true },
    ]);
    expect(locked.ok).toBe(true);
    if (!locked.ok) return;
    expect(
      (findNodeById(locked.document.root, "left_leg") as GroupNode).constraints
        ?.lockTranslate,
    ).toBe(true);

    const unlocked = applyRigPatches(locked.document, [
      { kind: "set-translate-lock", nodeId: "left_leg", lockTranslate: false },
    ]);
    expect(unlocked.ok).toBe(true);
    if (!unlocked.ok) return;
    expect(
      (findNodeById(unlocked.document.root, "left_leg") as GroupNode).constraints
        ?.lockTranslate,
    ).toBe(false);

    const cleared = applyRigPatches(unlocked.document, [
      { kind: "set-translate-lock", nodeId: "left_leg", lockTranslate: null },
    ]);
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(
      (findNodeById(cleared.document.root, "left_leg") as GroupNode).constraints,
    ).toBeUndefined();

    // Reject shape node & missing node
    expect(
      applyRigPatches(rig, [
        { kind: "set-translate-lock", nodeId: "marker_shape", lockTranslate: true },
      ]).ok,
    ).toBe(false);
    expect(
      applyRigPatches(rig, [
        { kind: "set-translate-lock", nodeId: "unknown", lockTranslate: true },
      ]).ok,
    ).toBe(false);

    // Pose move-with-pins with keepLevel=true
    const poseRes = applyPosePatches(
      {
        schemaVersion: "1.0",
        type: "pose",
        name: "Crouch",
        rig: "../rig.vstudio.json",
        nodes: {},
      },
      [
        {
          kind: "move-with-pins",
          rig,
          nodeId: "body_root",
          target: { x: 0, y: 24 },
          pins: [{ chainId: "left_leg_ik" }],
          keepLevel: true,
        },
      ],
    );
    expect(poseRes.ok).toBe(true);
    if (!poseRes.ok) return;
    expect(poseRes.document.nodes.body_root).toEqual({ x: 0, y: 24 });
    expect(poseRes.document.nodes.left_leg.rotation).not.toBe(0);
    expect(poseRes.document.nodes.left_shin.rotation).not.toBe(0);
    expect(typeof poseRes.document.nodes.left_foot.rotation).toBe("number");

    // Pose move-with-pins with explicit @wx,wy and keepLevel=false omits effector rotation
    const poseExplicit = applyPosePatches(
      {
        schemaVersion: "1.0",
        type: "pose",
        name: "ExplicitPin",
        rig: "../rig.vstudio.json",
        nodes: {},
      },
      [
        {
          kind: "move-with-pins",
          rig,
          nodeId: "body_root",
          target: { x: 5, y: 20 },
          pins: [{ chainId: "left_leg_ik", targetWorld: { x: 180, y: 360 } }],
          keepLevel: false,
        },
      ],
    );
    expect(poseExplicit.ok).toBe(true);
    if (poseExplicit.ok) {
      expect(poseExplicit.document.nodes.left_foot).toBeUndefined();
    }

    // Animation move-with-pins with easing
    const animRes = applyAnimationPatches(
      {
        schemaVersion: "1.0",
        type: "animation",
        name: "CrouchAnim",
        rig: "../rig.vstudio.json",
        duration: 1,
        fps: 24,
        loop: false,
        tracks: [],
      },
      [
        {
          kind: "move-with-pins",
          rig,
          nodeId: "body_root",
          target: { x: 0, y: 20 },
          pins: [{ chainId: "left_leg_ik" }],
          keepLevel: true,
          time: 0.28,
          easing: "easeInOut",
        },
      ],
    );
    expect(animRes.ok).toBe(true);
    if (animRes.ok) {
      const propKeys = animRes.document.tracks.map(
        (t) => `${t.nodeId}.${t.property}`,
      );
      expect(propKeys).toContain("body_root.x");
      expect(propKeys).toContain("body_root.y");
      expect(propKeys).toContain("left_leg.rotation");
      expect(propKeys).toContain("left_shin.rotation");
      expect(propKeys).toContain("left_foot.rotation");
      for (const tr of animRes.document.tracks) {
        expect(tr.keyframes[0].time).toBe(0.28);
        expect(tr.keyframes[0].easing).toBe("easeInOut");
      }
    }

    // Domain errors: unknown node, missing chain, disabled chain
    const badPoseBase = {
      schemaVersion: "1.0" as const,
      type: "pose" as const,
      name: "Err",
      rig: "../rig.vstudio.json",
      nodes: {},
    };
    expect(
      applyPosePatches(badPoseBase, [
        {
          kind: "move-with-pins",
          rig,
          nodeId: "no_such_node",
          target: { x: 0, y: 10 },
          pins: [{ chainId: "left_leg_ik" }],
          keepLevel: false,
        },
      ]).ok,
    ).toBe(false);
    expect(
      applyPosePatches(badPoseBase, [
        {
          kind: "move-with-pins",
          rig,
          nodeId: "body_root",
          target: { x: 0, y: 10 },
          pins: [{ chainId: "missing_ik" }],
          keepLevel: false,
        },
      ]).ok,
    ).toBe(false);
    expect(
      applyPosePatches(badPoseBase, [
        {
          kind: "move-with-pins",
          rig,
          nodeId: "body_root",
          target: { x: 0, y: 10 },
          pins: [{ chainId: "disabled_ik" }],
          keepLevel: false,
        },
      ]).ok,
    ).toBe(false);
  });

  it("supports set-step-hold, bake-step-hold, cubic-bezier easing, and bake-spring in applyAnimationPatches", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Spring Patch Rig",
      canvas: { width: 400, height: 400, background: "transparent" },
      root: {
        id: "root",
        name: "Root",
        type: "group",
        visible: true,
        pivot: { x: 200, y: 200 },
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
        children: [
          {
            id: "head",
            name: "Head",
            type: "group",
            visible: true,
            pivot: { x: 200, y: 160 },
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            children: [
              {
                id: "antenna",
                name: "Antenna",
                type: "group",
                visible: true,
                pivot: { x: 200, y: 120 },
                transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                children: [],
              },
            ],
          },
        ],
      },
    };

    const baseAnim = {
      schemaVersion: "1.0" as const,
      type: "animation" as const,
      name: "Polish Patch Test",
      rig: "../rig.vstudio.json",
      duration: 1.0,
      fps: 24,
      loop: true,
      tracks: [
        {
          nodeId: "head",
          property: "rotation" as const,
          keyframes: [
            { time: 0, value: 0, easing: "linear" as const },
            { time: 0.5, value: 20, easing: "linear" as const },
            { time: 1.0, value: 0, easing: "linear" as const },
          ],
        },
      ],
    };

    // set-step-hold 2 + cubic-bezier keyframe + bake-spring
    const res1 = applyAnimationPatches(baseAnim, [
      { kind: "set-step-hold", stepHold: 2 },
      {
        kind: "set-keyframe",
        nodeId: "head",
        property: "rotation",
        time: 0.5,
        value: 22,
        easing: "cubic-bezier(0.34,1.56,0.64,1)",
      },
      {
        kind: "bake-spring",
        rig,
        options: {
          followerNodeId: "antenna",
          driverNodeId: "head",
          stiffness: 120,
          damping: 14,
          amplitude: 0.5,
        },
      },
    ]);
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;
    expect(res1.document.stepHold).toBe(2);
    expect(
      res1.document.tracks.some(
        (t) => t.nodeId === "antenna" && t.property === "rotation",
      ),
    ).toBe(true);

    // set-step-hold 1 clears stepHold
    const resCleared = applyAnimationPatches(res1.document, [
      { kind: "set-step-hold", stepHold: 1 },
    ]);
    expect(resCleared.ok).toBe(true);
    if (resCleared.ok) {
      expect(resCleared.document.stepHold).toBeUndefined();
    }

    // bake-step-hold 2 bakes to step keyframes and clears stepHold
    const resBaked = applyAnimationPatches(res1.document, [
      { kind: "bake-step-hold", stepHold: 2 },
    ]);
    expect(resBaked.ok).toBe(true);
    if (resBaked.ok) {
      expect(resBaked.document.stepHold).toBeUndefined();
      const headTrack = resBaked.document.tracks.find(
        (t) => t.nodeId === "head" && t.property === "rotation",
      );
      expect(headTrack?.keyframes.every((kf) => kf.easing === "step")).toBe(true);
    }

    // Invalid spring follower returns domain error
    const badSpring = applyAnimationPatches(baseAnim, [
      {
        kind: "bake-spring",
        rig,
        options: { followerNodeId: "missing", driverNodeId: "head" },
      },
    ]);
    expect(badSpring.ok).toBe(false);
  });
});

