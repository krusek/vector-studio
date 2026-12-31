import { describe, expect, it } from "vitest";
import {
  applyPoseToAnimation,
  capturePoseFromFrame,
  findSymmetricNodePair,
  mirrorAnimationFrame,
  mirrorPoseDocument,
  mirrorPoseOverrides,
} from "../../src/core/pose";
import type {
  AnimationDocument,
  PoseDocument,
  RigDocument,
} from "../../src/core/types";

function makeRig(): RigDocument {
  return {
    schemaVersion: "1.0",
    type: "rig",
    name: "Test Monkey",
    canvas: { width: 400, height: 400, background: "#ffffff" },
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
          pivot: { x: 200, y: 120 },
          transform: {
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            opacity: 1,
          },
          children: [
            {
              id: "mouth_slot",
              name: "Mouth Slot",
              type: "group",
              slot: true,
              activeVariant: "mouth_neutral",
              visible: true,
              pivot: { x: 200, y: 140 },
              transform: {
                x: 0,
                y: 0,
                rotation: 0,
                scaleX: 1,
                scaleY: 1,
                opacity: 1,
              },
              children: [
                {
                  id: "mouth_neutral",
                  name: "Neutral",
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
                  geometry: { kind: "line", x1: -10, y1: 0, x2: 10, y2: 0 },
                  style: { fill: "none", stroke: "#000", strokeWidth: 2 },
                },
                {
                  id: "mouth_smile",
                  name: "Smile",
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
                  geometry: { kind: "path", d: "M -10 0 Q 0 10 10 0" },
                  style: { fill: "none", stroke: "#000", strokeWidth: 2 },
                },
                {
                  id: "mouth_smirk_l",
                  name: "Smirk Left",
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
                  geometry: { kind: "path", d: "M -10 0 Q -5 8 10 -2" },
                  style: { fill: "none", stroke: "#000", strokeWidth: 2 },
                },
                {
                  id: "mouth_smirk_r",
                  name: "Smirk Right",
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
                  geometry: { kind: "path", d: "M -10 -2 Q 5 8 10 0" },
                  style: { fill: "none", stroke: "#000", strokeWidth: 2 },
                },
              ],
            },
          ],
        },
        {
          id: "left_arm",
          name: "Left Arm",
          type: "group",
          visible: true,
          pivot: { x: 160, y: 200 },
          transform: {
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            opacity: 1,
          },
          children: [],
        },
        {
          id: "right_arm",
          name: "Right Arm",
          type: "group",
          visible: true,
          pivot: { x: 240, y: 200 },
          transform: {
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            opacity: 1,
          },
          children: [],
        },
        {
          id: "tail_base",
          name: "Tail Base",
          type: "group",
          visible: true,
          pivot: { x: 200, y: 260 },
          transform: {
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            opacity: 1,
          },
          children: [],
        },
      ],
    },
  };
}

function makeAnimation(
  overrides: Partial<AnimationDocument> = {},
): AnimationDocument {
  return {
    schemaVersion: "1.0",
    type: "animation",
    name: "Test Anim",
    rig: "../rig.vstudio.json",
    duration: 2,
    fps: 24,
    loop: true,
    tracks: [
      {
        nodeId: "left_arm",
        property: "rotation",
        keyframes: [
          { time: 0, value: 0, easing: "linear" },
          { time: 1.0, value: -45, easing: "easeInOut" },
        ],
      },
    ],
    ...overrides,
  };
}

describe("applyPoseToAnimation", () => {
  it("stamps numeric and variant keyframes immutably with correct defaults and 1e-6s matching", () => {
    const anim = makeAnimation();
    const animSnapshot = JSON.stringify(anim);
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Wave",
      rig: "../rig.vstudio.json",
      nodes: {
        left_arm: { rotation: -90, zIndex: 2 },
        mouth_slot: { variant: "mouth_smile" },
      },
    };

    const res = applyPoseToAnimation(anim, pose, 1.0000004);
    expect(JSON.stringify(anim)).toBe(animSnapshot);
    expect(res.appliedNodes).toEqual(["left_arm", "mouth_slot"]);
    expect(res.skippedNodes).toEqual([]);
    expect(res.keyframesStamped).toBe(3);
    expect(res.warnings).toEqual([]);

    const rotTrack = res.animation.tracks.find(
      (t) => t.nodeId === "left_arm" && t.property === "rotation",
    );
    expect(rotTrack?.keyframes).toHaveLength(2);
    expect(rotTrack?.keyframes[1]).toEqual({
      time: 1.0000004,
      value: -90,
      easing: "linear",
    });

    const zTrack = res.animation.tracks.find(
      (t) => t.nodeId === "left_arm" && t.property === "zIndex",
    );
    expect(zTrack?.keyframes[0]).toEqual({
      time: 1.0000004,
      value: 2,
      easing: "step",
    });

    const varTrack = res.animation.tracks.find(
      (t) => t.nodeId === "mouth_slot" && t.property === "variant",
    );
    expect(varTrack?.keyframes[0]).toEqual({
      time: 1.0000004,
      value: "mouth_smile",
    });
    expect("easing" in (varTrack?.keyframes[0] ?? {})).toBe(false);
  });

  it("applies explicit easing override to numeric tracks while keeping variant easing omitted", () => {
    const anim = makeAnimation({ tracks: [] });
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Pose",
      rig: "../rig.vstudio.json",
      nodes: {
        left_arm: { rotation: -30, zIndex: 1 },
        mouth_slot: { variant: "mouth_smile" },
      },
    };

    const res = applyPoseToAnimation(anim, pose, 0.5, { easing: "easeOut" });
    const rotTrack = res.animation.tracks.find(
      (t) => t.nodeId === "left_arm" && t.property === "rotation",
    );
    const zTrack = res.animation.tracks.find(
      (t) => t.nodeId === "left_arm" && t.property === "zIndex",
    );
    const varTrack = res.animation.tracks.find(
      (t) => t.nodeId === "mouth_slot" && t.property === "variant",
    );

    expect(rotTrack?.keyframes[0].easing).toBe("easeOut");
    expect(zTrack?.keyframes[0].easing).toBe("easeOut");
    expect("easing" in (varTrack?.keyframes[0] ?? {})).toBe(false);
  });

  it("skips orphaned nodes and emits ORPHANED_NODE warnings when options.rig is provided", () => {
    const rig = makeRig();
    const anim = makeAnimation({ tracks: [] });
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Stale Pose",
      rig: "../rig.vstudio.json",
      nodes: {
        left_arm: { rotation: -20 },
        ghost_limb: { rotation: 45 },
      },
    };

    const res = applyPoseToAnimation(anim, pose, 0.5, { rig });
    expect(res.appliedNodes).toEqual(["left_arm"]);
    expect(res.skippedNodes).toEqual(["ghost_limb"]);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0].code).toBe("ORPHANED_NODE");
    expect(res.warnings[0].nodeId).toBe("ghost_limb");
    expect(
      res.animation.tracks.some((t) => t.nodeId === "ghost_limb"),
    ).toBe(false);
  });
});

describe("capturePoseFromFrame", () => {
  it("captures sparse diff with 1e-4 epsilon, rest zIndex=0 handling, and swap-slot variant", () => {
    const rig = makeRig();
    const anim = makeAnimation({
      tracks: [
        {
          nodeId: "left_arm",
          property: "rotation",
          keyframes: [{ time: 0, value: -42.12346 }],
        },
        {
          nodeId: "head",
          property: "x",
          // Within 1e-4 epsilon of rest (0) -> should be omitted
          keyframes: [{ time: 0, value: 0.00005 }],
        },
        {
          nodeId: "right_arm",
          property: "zIndex",
          // Rest zIndex is undefined (treated as 0) -> 0 should be omitted
          keyframes: [{ time: 0, value: 0 }],
        },
        {
          nodeId: "tail_base",
          property: "zIndex",
          keyframes: [{ time: 0, value: -1 }],
        },
        {
          nodeId: "mouth_slot",
          property: "variant",
          keyframes: [{ time: 0, value: "mouth_smile" }],
        },
      ],
    });

    const pose = capturePoseFromFrame(rig, anim, 0, { name: "Captured" });
    expect(pose.schemaVersion).toBe("1.0");
    expect(pose.type).toBe("pose");
    expect(pose.name).toBe("Captured");
    expect(pose.rig).toBe("../rig.vstudio.json");
    expect(pose.nodes).toEqual({
      left_arm: { rotation: -42.1235 },
      tail_base: { zIndex: -1 },
      mouth_slot: { variant: "mouth_smile" },
    });
  });
});

describe("findSymmetricNodePair", () => {
  it("matches all 5 naming patterns and rejects missing counterparts", () => {
    const ids = new Set([
      "left_arm",
      "right_arm",
      "eye_left",
      "eye_right",
      "upper_left_leg",
      "upper_right_leg",
      "ear_l",
      "ear_r",
      "hand_L",
      "hand_R",
      "left_only",
      "tail_base",
    ]);

    expect(findSymmetricNodePair("left_arm", ids)).toBe("right_arm");
    expect(findSymmetricNodePair("right_arm", ids)).toBe("left_arm");
    expect(findSymmetricNodePair("eye_left", ids)).toBe("eye_right");
    expect(findSymmetricNodePair("eye_right", ids)).toBe("eye_left");
    expect(findSymmetricNodePair("upper_left_leg", ids)).toBe("upper_right_leg");
    expect(findSymmetricNodePair("upper_right_leg", ids)).toBe("upper_left_leg");
    expect(findSymmetricNodePair("ear_l", ids)).toBe("ear_r");
    expect(findSymmetricNodePair("ear_r", ids)).toBe("ear_l");
    expect(findSymmetricNodePair("hand_L", ids)).toBe("hand_R");
    expect(findSymmetricNodePair("hand_R", ids)).toBe("hand_L");
    expect(findSymmetricNodePair("left_only", ids)).toBeNull();
    expect(findSymmetricNodePair("tail_base", ids)).toBeNull();
  });
});

describe("mirrorPoseOverrides & mirrorPoseDocument", () => {
  it("swaps symmetric pairs, negates x/rotation, preserves other props, swaps symmetric variants, and mirrors center/asymmetric nodes in place", () => {
    const rig = makeRig();
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Action",
      rig: "../rig.vstudio.json",
      nodes: {
        left_arm: {
          x: 12,
          y: -5,
          rotation: -45,
          scaleX: 1.1,
          scaleY: 0.9,
          opacity: 0.8,
          zIndex: 2,
        },
        head: { x: 0, rotation: 15 },
        tail_base: { x: -8, rotation: 25 },
        mouth_slot: { variant: "mouth_smirk_l" },
      },
    };

    const { pose: mirroredPose, result } = mirrorPoseDocument(rig, pose);
    expect(result.swappedPairs).toEqual([["left_arm", "right_arm"]]);
    expect(result.mirroredInPlace).toEqual(["head", "tail_base", "mouth_slot"]);
    expect(mirroredPose.nodes).toEqual({
      right_arm: {
        x: -12,
        y: -5,
        rotation: 45,
        scaleX: 1.1,
        scaleY: 0.9,
        opacity: 0.8,
        zIndex: 2,
      },
      head: { x: 0, rotation: -15 },
      tail_base: { x: 8, rotation: -25 },
      mouth_slot: { variant: "mouth_smirk_r" },
    });
    // Ensure -0 was normalized to +0
    expect(Object.is(mirroredPose.nodes.head.x, -0)).toBe(false);
  });

  it("is an involution (mirroring twice returns the original overrides)", () => {
    const rig = makeRig();
    const orig = {
      left_arm: { x: 10, rotation: -30 },
      right_arm: { x: -4, rotation: 12 },
      head: { rotation: 8 },
      mouth_slot: { variant: "mouth_smirk_l" },
    };
    const once = mirrorPoseOverrides(rig, orig);
    const twice = mirrorPoseOverrides(rig, once.nodes);
    expect(twice.nodes).toEqual(orig);
  });
});

describe("mirrorAnimationFrame", () => {
  it("mirrors keyed frame and resets one-sided keyed pair back to rig rest value", () => {
    const rig = makeRig();
    const anim = makeAnimation({
      tracks: [
        {
          nodeId: "left_arm",
          property: "rotation",
          keyframes: [
            { time: 0, value: 0, easing: "linear" },
            { time: 1.0, value: -60, easing: "easeInOut" },
          ],
        },
        {
          nodeId: "head",
          property: "rotation",
          keyframes: [{ time: 1.0, value: 12, easing: "linear" }],
        },
      ],
    });

    const res = mirrorAnimationFrame(rig, anim, 1.0);
    expect(res.swappedPairs).toEqual([["left_arm", "right_arm"]]);
    expect(res.mirroredInPlace).toEqual(["head"]);
    expect(res.resetNodes).toEqual(["left_arm"]);

    const rightRot = res.animation.tracks.find(
      (t) => t.nodeId === "right_arm" && t.property === "rotation",
    );
    const leftRot = res.animation.tracks.find(
      (t) => t.nodeId === "left_arm" && t.property === "rotation",
    );
    const headRot = res.animation.tracks.find(
      (t) => t.nodeId === "head" && t.property === "rotation",
    );

    expect(rightRot?.keyframes.find((k) => k.time === 1.0)?.value).toBe(60);
    // left_arm was reset to rig rest value (0) at t=1.0
    expect(leftRot?.keyframes.find((k) => k.time === 1.0)?.value).toBe(0);
    expect(headRot?.keyframes.find((k) => k.time === 1.0)?.value).toBe(-12);
  });
});
