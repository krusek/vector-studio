import { describe, expect, it } from "vitest";
import {
  evaluateEasing,
  evaluateScene,
  evaluateTrack,
} from "../../src/core/evaluate";
import {
  DEFAULT_TRANSFORM,
  type AnimationDocument,
  type AnimationTrack,
  type PoseDocument,
  type RigDocument,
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
    const track: AnimationTrack = {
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
});
