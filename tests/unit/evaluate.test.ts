import { describe, expect, it } from "vitest";
import {
  evaluateEasing,
  evaluateScene,
  evaluateTrack,
  evaluateVariantTrack,
} from "../../src/core/evaluate";
import {
  DEFAULT_TRANSFORM,
  type AnimationDocument,
  type NumericAnimationTrack,
  type PoseDocument,
  type RigDocument,
  type VariantAnimationTrack,
} from "../../src/core/types";

function makeTestRig(): RigDocument {
  return {
    schemaVersion: "1.0",
    type: "rig",
    name: "Eval Rig",
    canvas: { width: 400, height: 400, background: "#000000" },
    root: {
      id: "root",
      name: "Root",
      type: "group",
      visible: true,
      pivot: { x: 200, y: 200 },
      transform: { ...DEFAULT_TRANSFORM },
      children: [
        {
          id: "arm",
          name: "Arm",
          type: "group",
          visible: true,
          pivot: { x: 100, y: 100 },
          transform: { ...DEFAULT_TRANSFORM, opacity: 0.8 },
          children: [
            {
              id: "hand",
              name: "Hand",
              type: "shape",
              visible: true,
              pivot: { x: 150, y: 100 },
              transform: { ...DEFAULT_TRANSFORM, opacity: 0.5 },
              geometry: { kind: "circle", cx: 150, cy: 100, r: 12 },
              style: { fill: "#38bdf8", stroke: "none", strokeWidth: 0 },
            },
          ],
        },
        {
          id: "hidden_group",
          name: "Hidden",
          type: "group",
          visible: false,
          pivot: { x: 0, y: 0 },
          transform: { ...DEFAULT_TRANSFORM },
          children: [
            {
              id: "hidden_child",
              name: "Hidden Child",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { ...DEFAULT_TRANSFORM },
              geometry: { kind: "rect", x: 0, y: 0, width: 10, height: 10 },
              style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
            },
          ],
        },
      ],
    },
  };
}

describe("scene evaluation & keyframe interpolation", () => {
  it("evaluates all 5 easing curves accurately", () => {
    expect(evaluateEasing("linear", 0.5)).toBeCloseTo(0.5, 6);
    expect(evaluateEasing("easeIn", 0.5)).toBeCloseTo(0.25, 6);
    expect(evaluateEasing("easeOut", 0.5)).toBeCloseTo(0.75, 6);
    expect(evaluateEasing("easeInOut", 0.25)).toBeCloseTo(0.125, 6);
    expect(evaluateEasing("easeInOut", 0.5)).toBeCloseTo(0.5, 6);
    expect(evaluateEasing("easeInOut", 0.75)).toBeCloseTo(0.875, 6);
    expect(evaluateEasing("step", 0)).toBe(0);
    expect(evaluateEasing("step", 0.99)).toBe(0);
    expect(evaluateEasing("step", 1)).toBe(1);
  });

  it("clamps before first / after last keyframe and interpolates unsorted keyframes numerically", () => {
    const track: NumericAnimationTrack = {
      nodeId: "arm",
      property: "rotation",
      // Intentionally unsorted + negative to multi-turn angle (> 360)
      keyframes: [
        { time: 2.0, value: 540, easing: "linear" },
        { time: 1.0, value: -180, easing: "linear" },
      ],
    };

    expect(evaluateTrack(track, 0)).toBe(-180);
    expect(evaluateTrack(track, 1.5)).toBeCloseTo(180, 6); // strictly numerical midpoint, no 360 wrapping
    expect(evaluateTrack(track, 2.5)).toBe(540);
  });

  it("evaluates rest pose draw order, effective opacity, and visibility inheritance", () => {
    const rig = makeTestRig();
    const res = evaluateScene(rig);

    expect(res.warnings).toHaveLength(0);
    expect(res.drawOrder.map((n) => n.id)).toEqual([
      "root",
      "arm",
      "hand",
      "hidden_group",
      "hidden_child",
    ]);

    expect(res.nodes.get("hand")?.effectiveOpacity).toBeCloseTo(0.4, 6);
    expect(res.nodes.get("hidden_group")?.effectiveVisible).toBe(false);
    expect(res.nodes.get("hidden_child")?.effectiveVisible).toBe(false);
  });

  it("applies sparse pose overrides as absolute local values and reports orphaned nodeIds", () => {
    const rig = makeTestRig();
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Wave",
      rig: "../rig.vstudio.json",
      nodes: {
        arm: { rotation: -120 },
        ghost_node: { x: 50 },
      },
    };

    const res = evaluateScene(rig, { pose });
    const arm = res.nodes.get("arm");
    expect(arm?.localTransform.rotation).toBe(-120);
    expect(arm?.localTransform.opacity).toBe(0.8); // inherited from rig rest

    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toMatchObject({
      code: "ORPHANED_NODE",
      nodeId: "ghost_node",
      source: "pose",
    });
  });

  it("evaluates animation tracks at timestamp t and warns on orphaned tracks", () => {
    const rig = makeTestRig();
    const animation: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Swing",
      rig: "../rig.vstudio.json",
      duration: 2,
      fps: 24,
      loop: true,
      tracks: [
        {
          nodeId: "arm",
          property: "rotation",
          keyframes: [
            { time: 0, value: 0, easing: "easeIn" },
            { time: 1, value: -100, easing: "step" },
            { time: 2, value: 0 },
          ],
        },
        {
          nodeId: "deleted_limb",
          property: "x",
          keyframes: [{ time: 0, value: 10 }],
        },
      ],
    };

    const atHalf = evaluateScene(rig, { animation, time: 0.5 });
    expect(atHalf.nodes.get("arm")?.localTransform.rotation).toBeCloseTo(-25, 6);
    expect(atHalf.warnings).toHaveLength(1);
    expect(atHalf.warnings[0]).toMatchObject({
      code: "ORPHANED_NODE",
      nodeId: "deleted_limb",
      source: "animation",
    });

    // Step easing holds -100 until time = 2
    const atOnePointFive = evaluateScene(rig, { animation, time: 1.5 });
    expect(atOnePointFive.nodes.get("arm")?.localTransform.rotation).toBe(-100);
  });

  it("evaluates variant tracks with discrete step/hold semantics", () => {
    const track: VariantAnimationTrack = {
      nodeId: "eyes",
      property: "variant",
      keyframes: [
        { time: 0.8, value: "eyes_blink", easing: "easeInOut" },
        { time: 0.2, value: "eyes_neutral", easing: "linear" },
        { time: 1.0, value: "eyes_happy" },
      ],
    };
    expect(evaluateVariantTrack(track, 0)).toBe("eyes_neutral");
    expect(evaluateVariantTrack(track, 0.2)).toBe("eyes_neutral");
    expect(evaluateVariantTrack(track, 0.799)).toBe("eyes_neutral");
    expect(evaluateVariantTrack(track, 0.8)).toBe("eyes_blink");
    expect(evaluateVariantTrack(track, 0.99)).toBe("eyes_blink");
    expect(evaluateVariantTrack(track, 1.0)).toBe("eyes_happy");
    expect(evaluateVariantTrack(track, 5.0)).toBe("eyes_happy");

    expect(
      evaluateVariantTrack({ nodeId: "eyes", property: "variant", keyframes: [] }, 0.5),
    ).toBeUndefined();
  });

  it("resolves swap slots with precedence (animation > pose > rig > first child), nested slots, visible:false active variant, and fallback warnings", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Slot Eval Rig",
      canvas: { width: 200, height: 200, background: "#000" },
      root: {
        id: "root",
        name: "Root",
        type: "group",
        visible: true,
        pivot: { x: 0, y: 0 },
        transform: { ...DEFAULT_TRANSFORM },
        children: [
          {
            id: "eyes",
            name: "Eyes",
            type: "group",
            slot: true,
            activeVariant: "eyes_b",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM },
            children: [
              {
                id: "eyes_a",
                name: "A",
                type: "group",
                visible: true,
                pivot: { x: 0, y: 0 },
                transform: { ...DEFAULT_TRANSFORM },
                children: [
                  {
                    id: "nested_slot",
                    name: "Nested Slot",
                    type: "group",
                    slot: true,
                    visible: true,
                    pivot: { x: 0, y: 0 },
                    transform: { ...DEFAULT_TRANSFORM },
                    children: [
                      {
                        id: "nested_1",
                        name: "N1",
                        type: "shape",
                        visible: true,
                        pivot: { x: 0, y: 0 },
                        transform: { ...DEFAULT_TRANSFORM },
                        geometry: { kind: "circle", cx: 0, cy: 0, r: 2 },
                        style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
                      },
                      {
                        id: "nested_2",
                        name: "N2",
                        type: "shape",
                        visible: true,
                        pivot: { x: 0, y: 0 },
                        transform: { ...DEFAULT_TRANSFORM },
                        geometry: { kind: "circle", cx: 0, cy: 0, r: 4 },
                        style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
                      },
                    ],
                  },
                ],
              },
              {
                id: "eyes_b",
                name: "B",
                type: "shape",
                visible: true,
                pivot: { x: 0, y: 0 },
                transform: { ...DEFAULT_TRANSFORM },
                geometry: { kind: "circle", cx: 10, cy: 10, r: 5 },
                style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
              },
              {
                id: "eyes_hidden",
                name: "Hidden",
                type: "shape",
                visible: false,
                pivot: { x: 0, y: 0 },
                transform: { ...DEFAULT_TRANSFORM },
                geometry: { kind: "circle", cx: 10, cy: 10, r: 5 },
                style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
              },
            ],
          },
          {
            id: "non_slot",
            name: "Non Slot",
            type: "group",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM },
            children: [],
          },
        ],
      },
    };

    // Rig default -> eyes_b active; eyes_a & nested descendants suppressed and excluded from drawOrder
    const rest = evaluateScene(rig);
    expect(rest.nodes.get("eyes")?.resolvedVariant).toBe("eyes_b");
    expect(rest.nodes.get("eyes_b")?.effectiveVisible).toBe(true);
    expect(rest.nodes.get("eyes_a")?.effectiveVisible).toBe(false);
    expect(rest.nodes.get("nested_1")?.effectiveVisible).toBe(false);
    expect(rest.drawOrder.map((n) => n.id)).toEqual(["root", "eyes", "eyes_b", "non_slot"]);

    // Pose overrides rig -> eyes_a active; nested_slot defaults to first child nested_1
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "PoseA",
      rig: "../rig.vstudio.json",
      nodes: { eyes: { variant: "eyes_a" } },
    };
    const withPose = evaluateScene(rig, { pose });
    expect(withPose.nodes.get("eyes")?.resolvedVariant).toBe("eyes_a");
    expect(withPose.nodes.get("nested_slot")?.resolvedVariant).toBe("nested_1");
    expect(withPose.nodes.get("nested_1")?.effectiveVisible).toBe(true);
    expect(withPose.nodes.get("nested_2")?.effectiveVisible).toBe(false);
    expect(withPose.drawOrder.map((n) => n.id)).toEqual([
      "root",
      "eyes",
      "eyes_a",
      "nested_slot",
      "nested_1",
      "non_slot",
    ]);

    // Animation overrides pose -> eyes_hidden stays visible:false without falling back
    const anim: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Anim",
      rig: "../rig.vstudio.json",
      duration: 1,
      fps: 24,
      loop: false,
      tracks: [
        {
          nodeId: "eyes",
          property: "variant",
          keyframes: [{ time: 0, value: "eyes_hidden" }],
        },
      ],
    };
    const withAnim = evaluateScene(rig, { pose, animation: anim, time: 0 });
    expect(withAnim.nodes.get("eyes")?.resolvedVariant).toBe("eyes_hidden");
    expect(withAnim.nodes.get("eyes_hidden")?.effectiveVisible).toBe(false);
    expect(withAnim.nodes.get("eyes_b")?.effectiveVisible).toBe(false);

    // Invalid slot target & orphaned variant warnings + fallback to pose/rig default
    const badAnim: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "BadAnim",
      rig: "../rig.vstudio.json",
      duration: 1,
      fps: 24,
      loop: false,
      tracks: [
        {
          nodeId: "non_slot",
          property: "variant",
          keyframes: [{ time: 0, value: "anything" }],
        },
        {
          nodeId: "eyes",
          property: "variant",
          keyframes: [{ time: 0, value: "eyes_deleted" }],
        },
      ],
    };
    const withWarnings = evaluateScene(rig, { pose, animation: badAnim, time: 0 });
    expect(withWarnings.nodes.get("eyes")?.resolvedVariant).toBe("eyes_a"); // fell back to pose
    expect(withWarnings.warnings.map((w) => w.code)).toEqual([
      "INVALID_SLOT_TARGET",
      "ORPHANED_VARIANT",
    ]);
    expect(withWarnings.warnings[1].variantId).toBe("eyes_deleted");
  });

  it("stably sorts direct group children by effectiveZIndex across rest, pose, and animation (step & linear)", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Z Sort Rig",
      canvas: { width: 200, height: 200, background: "#000" },
      root: {
        id: "root",
        name: "Root",
        type: "group",
        visible: true,
        pivot: { x: 0, y: 0 },
        transform: { ...DEFAULT_TRANSFORM },
        children: [
          {
            id: "a",
            name: "A",
            type: "shape",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM },
            geometry: { kind: "circle", cx: 10, cy: 10, r: 5 },
            style: { fill: "#f00", stroke: "none", strokeWidth: 0 },
          },
          {
            id: "b",
            name: "B",
            type: "group",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM, zIndex: 2 },
            children: [
              {
                id: "b_child",
                name: "B Child",
                type: "shape",
                visible: true,
                pivot: { x: 0, y: 0 },
                transform: { ...DEFAULT_TRANSFORM, zIndex: -99 }, // scoped inside B only!
                geometry: { kind: "circle", cx: 20, cy: 20, r: 5 },
                style: { fill: "#0f0", stroke: "none", strokeWidth: 0 },
              },
            ],
          },
          {
            id: "c",
            name: "C",
            type: "shape",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM },
            geometry: { kind: "circle", cx: 30, cy: 30, r: 5 },
            style: { fill: "#00f", stroke: "none", strokeWidth: 0 },
          },
          {
            id: "d",
            name: "D",
            type: "shape",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM, zIndex: -1 },
            geometry: { kind: "circle", cx: 40, cy: 40, r: 5 },
            style: { fill: "#ff0", stroke: "none", strokeWidth: 0 },
          },
        ],
      },
    };

    // Rest: d (-1), a (0, idx 0), c (0, idx 2) [tie preserved], b (2) + b_child inside b
    const rest = evaluateScene(rig);
    expect(rest.nodes.get("root")?.sortedChildIds).toEqual(["d", "a", "c", "b"]);
    expect(rest.drawOrder.map((n) => n.id)).toEqual([
      "root",
      "d",
      "a",
      "c",
      "b",
      "b_child",
    ]);

    // Pose overrides a to zIndex: 5 -> moves behind nothing, renders last
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Pose Z",
      rig: "../rig.vstudio.json",
      nodes: { a: { zIndex: 5 } },
    };
    const poseRes = evaluateScene(rig, { pose });
    expect(poseRes.nodes.get("root")?.sortedChildIds).toEqual(["d", "c", "b", "a"]);

    // Animation overrides d with step & linear easing
    const anim: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Anim Z",
      rig: "../rig.vstudio.json",
      duration: 2,
      fps: 24,
      loop: false,
      tracks: [
        {
          nodeId: "d",
          property: "zIndex",
          keyframes: [
            { time: 0, value: -1, easing: "step" },
            { time: 1, value: 1, easing: "linear" },
            { time: 2, value: 3 },
          ],
        },
      ],
    };
    expect(evaluateScene(rig, { animation: anim, time: 0.5 }).nodes.get("root")?.sortedChildIds).toEqual(["d", "a", "c", "b"]);
    expect(evaluateScene(rig, { animation: anim, time: 1.0 }).nodes.get("root")?.sortedChildIds).toEqual(["a", "c", "d", "b"]);
    expect(evaluateScene(rig, { animation: anim, time: 1.75 }).nodes.get("d")?.localTransform.zIndex).toBeCloseTo(2.5, 6);
    expect(evaluateScene(rig, { animation: anim, time: 1.75 }).nodes.get("root")?.sortedChildIds).toEqual(["a", "c", "b", "d"]);
  });

  it("resolves clipBy masks for visible:false cutters, emits INACTIVE_CLIP_TARGET on inactive swap-slot targets, and handles singular parent matrices safely", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Clip Eval Rig",
      canvas: { width: 200, height: 200, background: "#000" },
      root: {
        id: "root",
        name: "Root",
        type: "group",
        visible: true,
        pivot: { x: 0, y: 0 },
        transform: { ...DEFAULT_TRANSFORM },
        children: [
          {
            id: "cutter_hidden",
            name: "Hidden Cutter",
            type: "shape",
            visible: false,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM, x: 15, y: 25 },
            geometry: { kind: "circle", cx: 50, cy: 50, r: 20 },
            style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
          },
          {
            id: "clipped_group",
            name: "Clipped Group",
            type: "group",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM, x: 10, y: 5 },
            children: [
              {
                id: "clipped_shape",
                name: "Clipped Shape",
                type: "shape",
                visible: true,
                clipBy: "cutter_hidden",
                pivot: { x: 0, y: 0 },
                transform: { ...DEFAULT_TRANSFORM },
                geometry: { kind: "rect", x: 0, y: 0, width: 100, height: 100 },
                style: { fill: "#f00", stroke: "none", strokeWidth: 0 },
              },
            ],
          },
          {
            id: "slot_group",
            name: "Slot",
            type: "group",
            slot: true,
            activeVariant: "v_active",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM },
            children: [
              {
                id: "v_active",
                name: "Active",
                type: "shape",
                visible: true,
                pivot: { x: 0, y: 0 },
                transform: { ...DEFAULT_TRANSFORM },
                geometry: { kind: "circle", cx: 10, cy: 10, r: 5 },
                style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
              },
              {
                id: "v_inactive",
                name: "Inactive Cutter",
                type: "shape",
                visible: true,
                pivot: { x: 0, y: 0 },
                transform: { ...DEFAULT_TRANSFORM },
                geometry: { kind: "circle", cx: 10, cy: 10, r: 5 },
                style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
              },
            ],
          },
          {
            id: "clipped_by_inactive",
            name: "Clipped By Inactive",
            type: "shape",
            visible: true,
            clipBy: "v_inactive",
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM },
            geometry: { kind: "rect", x: 0, y: 0, width: 20, height: 20 },
            style: { fill: "#0f0", stroke: "none", strokeWidth: 0 },
          },
        ],
      },
    };

    const res = evaluateScene(rig);
    // Pure cutter is in active branch even though visible: false
    const cutter = res.nodes.get("cutter_hidden");
    expect(cutter?.inActiveBranch).toBe(true);
    expect(cutter?.effectiveVisible).toBe(false);

    // M_clip = inv(W_clipped_group) * W_cutter_hidden = T(-10, -5) * T(15, 25) = T(5, 20)
    const clipped = res.nodes.get("clipped_shape");
    expect(clipped?.resolvedClip?.clipShapeId).toBe("cutter_hidden");
    expect(clipped?.resolvedClip?.matrix.e).toBeCloseTo(5, 6);
    expect(clipped?.resolvedClip?.matrix.f).toBeCloseTo(20, 6);

    // Inactive swap-slot target emits INACTIVE_CLIP_TARGET warning and skips clipping
    expect(res.nodes.get("clipped_by_inactive")?.resolvedClip).toBeUndefined();
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toMatchObject({
      code: "INACTIVE_CLIP_TARGET",
      nodeId: "clipped_by_inactive",
      clipTargetId: "v_inactive",
      source: "rig",
    });

    // Singular parent matrix (scaleX: 0) safely omits resolvedClip without NaN
    const singularPose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Singular",
      rig: "../rig.vstudio.json",
      nodes: { clipped_group: { scaleX: 0 } },
    };
    const singularRes = evaluateScene(rig, { pose: singularPose });
    expect(singularRes.nodes.get("clipped_shape")?.resolvedClip).toBeUndefined();
  });

  it("clamps GroupNode rotation to constraints.rotation across rest pose, pose overrides, and animation frames without mutating inputs", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Constrained Rig",
      canvas: { width: 200, height: 200, background: "transparent" },
      root: {
        id: "root",
        name: "Root",
        type: "group",
        visible: true,
        pivot: { x: 0, y: 0 },
        transform: { ...DEFAULT_TRANSFORM },
        children: [
          {
            id: "elbow",
            name: "Elbow",
            type: "group",
            visible: true,
            pivot: { x: 100, y: 100 },
            transform: { ...DEFAULT_TRANSFORM, rotation: 160 }, // exceeds max=120
            constraints: { rotation: { min: -30, max: 120 } },
            children: [],
          },
        ],
      },
    };

    // Rest pose clamps 160 -> 120 without mutating rig
    const rest = evaluateScene(rig);
    expect(rest.nodes.get("elbow")?.localTransform.rotation).toBe(120);
    expect(rig.root.children[0].transform.rotation).toBe(160);

    // Pose override clamps -90 -> -30 without mutating pose
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Extreme",
      rig: "../rig.vstudio.json",
      nodes: { elbow: { rotation: -90 } },
    };
    const posed = evaluateScene(rig, { pose });
    expect(posed.nodes.get("elbow")?.localTransform.rotation).toBe(-30);
    expect(pose.nodes.elbow.rotation).toBe(-90);

    // Animation frame clamps interpolated value
    const anim: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Swing",
      rig: "../rig.vstudio.json",
      duration: 1,
      fps: 24,
      loop: false,
      tracks: [
        {
          nodeId: "elbow",
          property: "rotation",
          keyframes: [
            { time: 0, value: -100, easing: "linear" },
            { time: 1, value: 200 },
          ],
        },
      ],
    };
    expect(evaluateScene(rig, { animation: anim, time: 0 }).nodes.get("elbow")?.localTransform.rotation).toBe(-30);
    expect(evaluateScene(rig, { animation: anim, time: 0.5 }).nodes.get("elbow")?.localTransform.rotation).toBe(50);
    expect(evaluateScene(rig, { animation: anim, time: 1 }).nodes.get("elbow")?.localTransform.rotation).toBe(120);
  });

  it("evaluates deformedPathD on active deformed paths, skips inactive swap-slot paths, and emits INACTIVE_DEFORMER_BONE", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Deformer Eval Rig",
      canvas: { width: 300, height: 300, background: "transparent" },
      root: {
        id: "root",
        name: "Root",
        type: "group",
        visible: true,
        pivot: { x: 0, y: 0 },
        transform: { ...DEFAULT_TRANSFORM },
        children: [
          {
            id: "b0",
            name: "Bone 0",
            type: "group",
            visible: true,
            pivot: { x: 0, y: 100 },
            transform: { ...DEFAULT_TRANSFORM },
            children: [
              {
                id: "b1",
                name: "Bone 1",
                type: "group",
                visible: true,
                pivot: { x: 100, y: 100 },
                transform: { ...DEFAULT_TRANSFORM },
                children: [],
              },
            ],
          },
          {
            id: "ribbon",
            name: "Ribbon",
            type: "shape",
            visible: true,
            pivot: { x: 50, y: 100 },
            transform: { ...DEFAULT_TRANSFORM },
            geometry: { kind: "path", d: "M 0 100 L 100 100" },
            style: { fill: "none", stroke: "#000", strokeWidth: 4 },
            deformer: { type: "curve", boneIds: ["b0", "b1"], falloff: 1.0 },
          },
          {
            id: "slot_bones",
            name: "Slot Bones",
            type: "group",
            slot: true,
            activeVariant: "v_on",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM },
            children: [
              {
                id: "v_on",
                name: "On",
                type: "group",
                visible: true,
                pivot: { x: 0, y: 0 },
                transform: { ...DEFAULT_TRANSFORM },
                children: [],
              },
              {
                id: "v_off",
                name: "Off",
                type: "group",
                visible: true,
                pivot: { x: 50, y: 0 },
                transform: { ...DEFAULT_TRANSFORM },
                children: [],
              },
            ],
          },
          {
            id: "broken_ribbon",
            name: "Broken Ribbon",
            type: "shape",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM },
            geometry: { kind: "path", d: "M 0 0 L 50 0" },
            style: { fill: "none", stroke: "#f00", strokeWidth: 2 },
            deformer: { type: "curve", boneIds: ["b0", "v_off"] },
          },
        ],
      },
    };

    const posed = evaluateScene(rig, {
      pose: {
        schemaVersion: "1.0",
        type: "pose",
        name: "Bend",
        rig: "rig.vstudio.json",
        nodes: { b1: { y: 40 } },
      },
    });

    const ribbonEval = posed.nodes.get("ribbon");
    expect(ribbonEval?.deformedPathD).toBeDefined();
    expect(ribbonEval?.deformedPathD).not.toBe("M 0 100 L 100 100");

    // broken_ribbon references inactive swap-slot bone v_off -> skips deformation + warns
    expect(posed.nodes.get("broken_ribbon")?.deformedPathD).toBeUndefined();
    const warn = posed.warnings.find((w) => w.code === "INACTIVE_DEFORMER_BONE");
    expect(warn).toMatchObject({
      code: "INACTIVE_DEFORMER_BONE",
      nodeId: "broken_ribbon",
      deformerBoneId: "v_off",
      source: "pose",
    });
  });

  it("evaluates cubic-bezier overshoot easing and stepHold on 2s for looping and non-looping clips", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Polish Eval Rig",
      canvas: { width: 200, height: 200, background: "transparent" },
      root: {
        id: "root",
        name: "Root",
        type: "group",
        visible: true,
        pivot: { x: 100, y: 100 },
        transform: { ...DEFAULT_TRANSFORM },
        children: [],
      },
    };

    const bezierAnim: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Overshoot",
      rig: "../rig.vstudio.json",
      duration: 1.0,
      fps: 24,
      loop: false,
      tracks: [
        {
          nodeId: "root",
          property: "rotation",
          keyframes: [
            {
              time: 0,
              value: 0,
              easing: "cubic-bezier(0.34,1.56,0.64,1)",
            },
            { time: 1.0, value: 100 },
          ],
        },
      ],
    };

    // Mid-way through overshoot curve exceeds target 100 before settling cleanly to 100
    const midRot = evaluateScene(rig, { animation: bezierAnim, time: 0.5 }).nodes.get("root")!.localTransform.rotation;
    expect(midRot).toBeGreaterThan(100);
    expect(evaluateScene(rig, { animation: bezierAnim, time: 1.0 }).nodes.get("root")!.localTransform.rotation).toBeCloseTo(100, 6);

    // stepHold: 2 on looping 24fps clip holds pairs of frames identically
    const steppedLoop: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Stepped Loop",
      rig: "../rig.vstudio.json",
      duration: 1.0,
      fps: 24,
      loop: true,
      stepHold: 2,
      tracks: [
        {
          nodeId: "root",
          property: "rotation",
          keyframes: [
            { time: 0, value: 0, easing: "linear" },
            { time: 1.0, value: 240 },
          ],
        },
      ],
    };
    const r0 = evaluateScene(rig, { animation: steppedLoop, time: 0 }).nodes.get("root")!.localTransform.rotation;
    const r1 = evaluateScene(rig, { animation: steppedLoop, time: 1 / 24 }).nodes.get("root")!.localTransform.rotation;
    const r2 = evaluateScene(rig, { animation: steppedLoop, time: 2 / 24 }).nodes.get("root")!.localTransform.rotation;
    const r3 = evaluateScene(rig, { animation: steppedLoop, time: 3 / 24 }).nodes.get("root")!.localTransform.rotation;
    expect(r0).toBeCloseTo(0, 6);
    expect(r1).toBeCloseTo(r0, 6);
    expect(r2).toBeCloseTo(20, 6);
    expect(r3).toBeCloseTo(r2, 6);

    // stepHold: 2 on non-looping clip lands cleanly on exact duration
    const steppedOnce: AnimationDocument = {
      ...steppedLoop,
      loop: false,
      duration: 1.05,
    };
    expect(
      evaluateScene(rig, { animation: steppedOnce, time: 1.05 }).nodes.get("root")!.localTransform.rotation,
    ).toBeCloseTo(240, 6);
  });
});
