import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateTrack } from "../../src/core/evaluate";
import { parseAnimationJson, parseRigJson } from "../../src/core/schema";
import { bakeSpringFollowThrough } from "../../src/core/spring";
import type {
  AnimationDocument,
  NumericAnimationTrack,
  RigDocument,
} from "../../src/core/types";

const ROOT = path.resolve(import.meta.dirname, "../..");

function loadFixture(relPath: string): string {
  return readFileSync(path.join(ROOT, relPath), "utf8");
}

function makeSyntheticRig(rotConstraint?: { min: number; max: number }): RigDocument {
  return {
    schemaVersion: "1.0",
    type: "rig",
    name: "Spring Test Rig",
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
          pivot: { x: 200, y: 150 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [
            {
              id: "head_shape",
              name: "Head Shape",
              type: "shape",
              visible: true,
              pivot: { x: 200, y: 150 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              geometry: { kind: "circle", cx: 200, cy: 150, r: 40 },
              style: { fill: "#38bdf8", stroke: "#0f172a", strokeWidth: 3 },
            },
            {
              id: "antenna",
              name: "Antenna",
              type: "group",
              visible: true,
              pivot: { x: 200, y: 110 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              ...(rotConstraint
                ? { constraints: { rotation: rotConstraint } }
                : {}),
              children: [
                {
                  id: "antenna_stem",
                  name: "Stem",
                  type: "shape",
                  visible: true,
                  pivot: { x: 200, y: 110 },
                  transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                  geometry: { kind: "line", x1: 200, y1: 110, x2: 200, y2: 70 },
                  style: { fill: "none", stroke: "#0f172a", strokeWidth: 4 },
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

function makeHeadBobAnimation(loop: boolean): AnimationDocument {
  return {
    schemaVersion: "1.0",
    type: "animation",
    name: "Head Bob",
    rig: "../rig.vstudio.json",
    duration: 1.2,
    fps: 24,
    loop,
    tracks: [
      {
        nodeId: "head",
        property: "rotation",
        keyframes: [
          { time: 0, value: 0, easing: "easeInOut" },
          { time: 0.3, value: 18, easing: "easeInOut" },
          { time: 0.6, value: -16, easing: "easeInOut" },
          { time: 1.2, value: 0, easing: "easeInOut" },
        ],
      },
    ],
  };
}

describe("bakeSpringFollowThrough", () => {
  it("produces visible follow-through oscillation with < 0.05 deg loop seam on looping clips", () => {
    const rig = makeSyntheticRig();
    const anim = makeHeadBobAnimation(true);
    const rigSnapshot = JSON.stringify(rig);
    const animSnapshot = JSON.stringify(anim);

    const res = bakeSpringFollowThrough(rig, anim, {
      followerNodeId: "antenna",
      driverNodeId: "head",
      stiffness: 120,
      damping: 14,
      amplitude: 0.45,
    });

    expect(res.noMotion).toBe(false);
    expect(res.keyframeCount).toBeGreaterThan(2);
    expect(res.peakDeflectionDeg).toBeGreaterThan(1);

    const track = res.animation.tracks.find(
      (t): t is NumericAnimationTrack =>
        t.nodeId === "antenna" && t.property === "rotation",
    );
    expect(track).toBeDefined();
    expect(track!.keyframes.length).toBe(res.keyframeCount);
    expect(track!.keyframes.every((kf) => Number.isFinite(kf.value))).toBe(true);

    const startVal = evaluateTrack(track!, 0)!;
    const endVal = evaluateTrack(track!, anim.duration)!;
    expect(Math.abs(startVal - endVal)).toBeLessThan(0.05);

    // Zero input mutation
    expect(JSON.stringify(rig)).toBe(rigSnapshot);
    expect(JSON.stringify(anim)).toBe(animSnapshot);
  });

  it("strictly clamps output keyframes to followerNode.constraints.rotation with zero NaNs", () => {
    const rig = makeSyntheticRig({ min: -12, max: 12 });
    const anim = makeHeadBobAnimation(true);

    const res = bakeSpringFollowThrough(rig, anim, {
      followerNodeId: "antenna",
      driverNodeId: "head",
      stiffness: 80,
      damping: 4,
      amplitude: 3.5,
    });

    expect(res.noMotion).toBe(false);
    const track = res.animation.tracks.find(
      (t): t is NumericAnimationTrack =>
        t.nodeId === "antenna" && t.property === "rotation",
    )!;
    for (const kf of track.keyframes) {
      expect(Number.isFinite(kf.value)).toBe(true);
      expect(kf.value).toBeGreaterThanOrEqual(-12);
      expect(kf.value).toBeLessThanOrEqual(12);
    }
  });

  it("reports noMotion: true without adding noisy keyframes for stationary drivers", () => {
    const rig = makeSyntheticRig();
    const staticAnim: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Static",
      rig: "../rig.vstudio.json",
      duration: 1.0,
      fps: 24,
      loop: true,
      tracks: [],
    };

    const res = bakeSpringFollowThrough(rig, staticAnim, {
      followerNodeId: "antenna",
      driverNodeId: "head",
    });

    expect(res.noMotion).toBe(true);
    expect(res.keyframeCount).toBe(0);
    expect(res.peakDeflectionDeg).toBe(0);
    expect(res.animation.tracks).toHaveLength(0);
  });

  it("simplifies output tracks sparsely and works on bundled starter-mascot rig", () => {
    const rigRes = parseRigJson(
      loadFixture("characters/starter-mascot/rig.vstudio.json"),
    );
    const animRes = parseAnimationJson(
      loadFixture("characters/starter-mascot/animations/wave.anim.json"),
    );
    expect(rigRes.ok).toBe(true);
    expect(animRes.ok).toBe(true);
    if (!rigRes.ok || !animRes.ok) return;

    const denseSamples = Math.round(animRes.data.duration * animRes.data.fps) + 1;
    const res = bakeSpringFollowThrough(rigRes.data, animRes.data, {
      followerNodeId: "antenna",
      driverNodeId: "head",
      stiffness: 120,
      damping: 14,
      amplitude: 0.45,
      toleranceDeg: 0.5,
    });

    expect(res.noMotion).toBe(false);
    expect(res.keyframeCount).toBeLessThanOrEqual(denseSamples);
    expect(res.peakDeflectionDeg).toBeGreaterThan(0);
  });

  it("rejects invalid targets, non-group follower, self-drive, and out-of-range parameters", () => {
    const rig = makeSyntheticRig();
    const anim = makeHeadBobAnimation(false);

    expect(() =>
      bakeSpringFollowThrough(rig, anim, {
        followerNodeId: "head",
        driverNodeId: "head",
      }),
    ).toThrow(/distinct/i);

    expect(() =>
      bakeSpringFollowThrough(rig, anim, {
        followerNodeId: "head_shape",
        driverNodeId: "head",
      }),
    ).toThrow(/group/i);

    expect(() =>
      bakeSpringFollowThrough(rig, anim, {
        followerNodeId: "missing",
        driverNodeId: "head",
      }),
    ).toThrow(/not found/i);

    expect(() =>
      bakeSpringFollowThrough(rig, anim, {
        followerNodeId: "antenna",
        driverNodeId: "head",
        stiffness: 0,
      }),
    ).toThrow(/stiffness/i);

    expect(() =>
      bakeSpringFollowThrough(rig, anim, {
        followerNodeId: "antenna",
        driverNodeId: "head",
        amplitude: 9,
      }),
    ).toThrow(/amplitude/i);
  });
});
