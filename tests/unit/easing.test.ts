import { describe, expect, it } from "vitest";
import {
  EASING_PRESETS,
  bakeStepOnTwos,
  evaluateCubicBezier,
  evaluateEasing,
  formatCubicBezier,
  isValidEasing,
  parseCubicBezier,
  quantizeAnimationTime,
} from "../../src/core/easing";
import type { AnimationDocument } from "../../src/core/types";

function bezierAxis(p1: number, p2: number, s: number): number {
  const cx = 3 * p1;
  const bx = 3 * (p2 - p1) - cx;
  const ax = 1 - cx - bx;
  return ((ax * s + bx) * s + cx) * s;
}

describe("cubic-bezier parsing, formatting & validation", () => {
  it("parses valid cubic-bezier strings with optional whitespace and signs", () => {
    expect(parseCubicBezier("cubic-bezier(0.34,1.56,0.64,1)")).toEqual({
      x1: 0.34,
      y1: 1.56,
      x2: 0.64,
      y2: 1,
    });
    expect(parseCubicBezier("  cubic-bezier( 0.36 , -0.45 , 0.66 , 1.0 )  ")).toEqual({
      x1: 0.36,
      y1: -0.45,
      x2: 0.66,
      y2: 1,
    });
    expect(parseCubicBezier("cubic-bezier(0,-2,1,3)")).toEqual({
      x1: 0,
      y1: -2,
      x2: 1,
      y2: 3,
    });
  });

  it("rejects out-of-bounds, malformed, or non-finite cubic-bezier strings", () => {
    expect(parseCubicBezier("cubic-bezier(-0.1,0,0.5,1)")).toBeNull();
    expect(parseCubicBezier("cubic-bezier(0.2,0,1.01,1)")).toBeNull();
    expect(parseCubicBezier("cubic-bezier(0.2,-2.1,0.5,1)")).toBeNull();
    expect(parseCubicBezier("cubic-bezier(0.2,0,0.5,3.1)")).toBeNull();
    expect(parseCubicBezier("cubic-bezier(0.2,0.5,0.8)")).toBeNull();
    expect(parseCubicBezier("cubic-bezier(0.2,0.5,0.8,1,0)")).toBeNull();
    expect(parseCubicBezier("cubic-bezier(NaN,0,1,1)")).toBeNull();
    expect(parseCubicBezier("cubic-bezier(0,Infinity,1,1)")).toBeNull();
    expect(parseCubicBezier("bezier(0.2,0.5,0.8,1)")).toBeNull();
  });

  it("formats canonical compact strings with <= 4 decimals and no -0", () => {
    expect(formatCubicBezier(0.34, 1.56, 0.64, 1)).toBe(
      "cubic-bezier(0.34,1.56,0.64,1)",
    );
    expect(formatCubicBezier(-0, 0.123456, 0.99999, -0.00001)).toBe(
      "cubic-bezier(0,0.1235,1,0)",
    );
  });

  it("validates named easings and cubic-bezier presets via isValidEasing", () => {
    for (const named of ["linear", "easeIn", "easeOut", "easeInOut", "step"]) {
      expect(isValidEasing(named)).toBe(true);
    }
    for (const preset of Object.values(EASING_PRESETS)) {
      expect(isValidEasing(preset)).toBe(true);
    }
    expect(isValidEasing("elastic")).toBe(false);
    expect(isValidEasing("cubic-bezier(2,0,1,1)")).toBe(false);
  });
});

describe("cubic-bezier solver accuracy (< 1e-5)", () => {
  const curves: Array<[string, number, number, number, number]> = [
    ["standard ease", 0.25, 0.1, 0.25, 1],
    ["linear", 0, 0, 1, 1],
    ["steep tangent x1=0", 0, 0.8, 0.2, 1],
    ["steep tangent x2=1", 0.8, 0, 1, 0.2],
    ["flat S-curve", 0.95, 0.05, 0.05, 0.95],
    ["snappy preset", 0.2, 0.9, 0.2, 1],
    ["overshoot preset", 0.34, 1.56, 0.64, 1],
    ["anticipate preset", 0.36, -0.45, 0.66, 1],
    ["bounceOut preset", 0.22, 1.35, 0.36, 1],
  ];

  for (const [label, x1, y1, x2, y2] of curves) {
    it(`matches parametric curve within < 1e-5 for ${label}`, () => {
      expect(evaluateCubicBezier(x1, y1, x2, y2, 0)).toBe(0);
      expect(evaluateCubicBezier(x1, y1, x2, y2, 1)).toBe(1);

      for (let i = 1; i < 40; i += 1) {
        const s = i / 40;
        const u = bezierAxis(x1, x2, s);
        const expectedY = bezierAxis(y1, y2, s);
        const actualY = evaluateCubicBezier(x1, y1, x2, y2, u);
        expect(Math.abs(actualY - expectedY)).toBeLessThan(1e-5);
      }
    });
  }

  it("supports overshoot (> 1) and anticipation (< 0) without clamping", () => {
    expect(evaluateEasing(EASING_PRESETS.overshoot, 0.5)).toBeGreaterThan(1.0);
    expect(evaluateEasing(EASING_PRESETS.anticipate, 0.2)).toBeLessThan(0.0);
    expect(evaluateEasing(EASING_PRESETS.bounceOut, 0.5)).toBeGreaterThan(1.0);
    expect(evaluateEasing(EASING_PRESETS.snappy, 0.25)).toBeGreaterThan(0.5);
  });
});

describe("quantizeAnimationTime & bakeStepOnTwos", () => {
  it("returns exact time when stepHold is omitted or 1", () => {
    expect(quantizeAnimationTime(0.123, 24, undefined, 1.0, true)).toBe(0.123);
    expect(quantizeAnimationTime(0.123, 24, 1, 1.0, false)).toBe(0.123);
  });

  it("quantizes cleanly on 2s and 3s for looping animations", () => {
    // 24fps, on 2s: frames 0 & 1 -> 0; frames 2 & 3 -> 2/24
    expect(quantizeAnimationTime(0, 24, 2, 1.0, true)).toBeCloseTo(0, 9);
    expect(quantizeAnimationTime(1 / 24, 24, 2, 1.0, true)).toBeCloseTo(0, 9);
    expect(quantizeAnimationTime(2 / 24, 24, 2, 1.0, true)).toBeCloseTo(
      2 / 24,
      9,
    );
    expect(quantizeAnimationTime(3 / 24, 24, 2, 1.0, true)).toBeCloseTo(
      2 / 24,
      9,
    );
    // Wraps modulo duration for t > duration
    expect(quantizeAnimationTime(1.0 + 1 / 24, 24, 2, 1.0, true)).toBeCloseTo(
      0,
      9,
    );
    // On 3s: frames 0,1,2 -> 0; frames 3,4,5 -> 3/24
    expect(quantizeAnimationTime(2 / 24, 24, 3, 1.0, true)).toBeCloseTo(0, 9);
    expect(quantizeAnimationTime(4 / 24, 24, 3, 1.0, true)).toBeCloseTo(
      3 / 24,
      9,
    );
  });

  it("lands cleanly on exact duration for non-looping clips", () => {
    // duration = 1.05s at 24fps on 2s (25.2 frames, not a multiple of 2)
    expect(quantizeAnimationTime(1.05, 24, 2, 1.05, false)).toBe(1.05);
    expect(quantizeAnimationTime(1.2, 24, 2, 1.05, false)).toBe(1.05);
    expect(quantizeAnimationTime(1 / 24, 24, 2, 1.05, false)).toBeCloseTo(0, 9);
  });

  it("bakes numeric tracks to deduplicated step keyframes and preserves variant tracks immutably", () => {
    const input: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Step Test",
      rig: "../rig.vstudio.json",
      duration: 0.5,
      fps: 24,
      loop: false,
      stepHold: 2,
      tracks: [
        {
          nodeId: "head",
          property: "rotation",
          keyframes: [
            { time: 0, value: 0, easing: "linear" },
            { time: 0.25, value: 20, easing: "linear" },
            { time: 0.5, value: 20, easing: "linear" },
          ],
        },
        {
          nodeId: "mouth",
          property: "variant",
          keyframes: [
            { time: 0, value: "smile" },
            { time: 0.25, value: "open" },
          ],
        },
      ],
    };

    const snapshot = JSON.stringify(input);
    const baked = bakeStepOnTwos(input, 2);

    // Input never mutated
    expect(JSON.stringify(input)).toBe(snapshot);
    // stepHold cleared
    expect(baked.stepHold).toBeUndefined();

    const rotTrack = baked.tracks.find(
      (t) => t.nodeId === "head" && t.property === "rotation",
    );
    expect(rotTrack).toBeDefined();
    if (rotTrack && rotTrack.property !== "variant") {
      expect(rotTrack.keyframes.every((kf) => kf.easing === "step")).toBe(true);
      // Constant hold from 0.25..0.5 should be deduplicated (only 1 keyframe at value 20)
      const val20Count = rotTrack.keyframes.filter((kf) => kf.value === 20).length;
      expect(val20Count).toBe(1);
    }

    const varTrack = baked.tracks.find((t) => t.property === "variant");
    expect(varTrack).toEqual(input.tracks[1]);
  });
});
