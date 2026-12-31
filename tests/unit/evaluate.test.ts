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
});
