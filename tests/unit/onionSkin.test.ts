import { describe, expect, it } from "vitest";
import {
  DEFAULT_ONION_SKIN_CONFIG,
  buildOnionSkinTintFilterMatrix,
  computeOnionSkinGhosts,
  resolveOnionSkinConfig,
} from "../../src/core/onionSkin";
import type { AnimationDocument } from "../../src/core/types";

function makeAnimation(
  overrides: Partial<AnimationDocument> = {},
): AnimationDocument {
  return {
    schemaVersion: "1.0",
    type: "animation",
    name: "Test Clip",
    rig: "../rig.vstudio.json",
    duration: 2,
    fps: 24,
    loop: false,
    tracks: [
      {
        nodeId: "head",
        property: "rotation",
        keyframes: [
          { time: 0, value: 0, easing: "linear" },
          { time: 0.5, value: 15, easing: "easeInOut" },
          { time: 1.0, value: -15, easing: "easeInOut" },
          { time: 1.5, value: 10, easing: "linear" },
          { time: 2.0, value: 0, easing: "linear" },
        ],
      },
      {
        nodeId: "left_arm",
        property: "x",
        keyframes: [
          // Duplicate timestamp within 1e-6s of 0.5 should be deduplicated
          { time: 0.5000004, value: 20, easing: "linear" },
          { time: 1.0, value: -20, easing: "linear" },
        ],
      },
    ],
    ...overrides,
  };
}

describe("resolveOnionSkinConfig", () => {
  it("returns defaults when options are omitted", () => {
    expect(resolveOnionSkinConfig()).toEqual(DEFAULT_ONION_SKIN_CONFIG);
  });

  it("clamps counts to 0..5 and opacity to (0, 1]", () => {
    const resolved = resolveOnionSkinConfig({
      beforeCount: 9,
      afterCount: -2,
      mode: "frames",
      opacity: 1.5,
      beforeTint: "#112233",
      afterTint: "#445566",
    });
    expect(resolved).toEqual({
      beforeCount: 5,
      afterCount: 0,
      mode: "frames",
      opacity: 1,
      beforeTint: "#112233",
      afterTint: "#445566",
    });

    expect(resolveOnionSkinConfig({ opacity: 0 }).opacity).toBe(
      DEFAULT_ONION_SKIN_CONFIG.opacity,
    );
    expect(resolveOnionSkinConfig({ opacity: -0.2 }).opacity).toBe(
      DEFAULT_ONION_SKIN_CONFIG.opacity,
    );
  });
});

describe("computeOnionSkinGhosts", () => {
  it("samples keyframes mode with distance falloff, unique prefixes, and farthest-to-closest paint order", () => {
    const anim = makeAnimation({ loop: false });
    const ghosts = computeOnionSkinGhosts(anim, 1.0, {
      beforeCount: 2,
      afterCount: 1,
      mode: "keyframes",
      opacity: 0.4,
    });

    // Paint order: step 2 before (t=0), then step 1 before (t=0.5), then step 1 after (t=1.5)
    expect(ghosts).toHaveLength(3);
    expect(ghosts[0]).toEqual({
      time: 0,
      direction: "before",
      step: 2,
      opacity: 0.2,
      tint: "#3b82f6",
      idPrefix: "onion-b2-",
    });
    expect(ghosts[1]).toEqual({
      time: 0.5,
      direction: "before",
      step: 1,
      opacity: 0.4,
      tint: "#3b82f6",
      idPrefix: "onion-b1-",
    });
    expect(ghosts[2]).toEqual({
      time: 1.5,
      direction: "after",
      step: 1,
      opacity: 0.4,
      tint: "#22c55e",
      idPrefix: "onion-a1-",
    });
  });

  it("omits out-of-bounds ghosts when loop is false in keyframes and frames modes", () => {
    const anim = makeAnimation({ loop: false, duration: 1, fps: 10 });

    const kfAtStart = computeOnionSkinGhosts(anim, 0, {
      beforeCount: 2,
      afterCount: 1,
      mode: "keyframes",
    });
    expect(kfAtStart.every((g) => g.direction === "after")).toBe(true);

    const frameAtStart = computeOnionSkinGhosts(anim, 0, {
      beforeCount: 2,
      afterCount: 2,
      mode: "frames",
    });
    expect(frameAtStart.map((g) => [g.direction, g.step, g.time])).toEqual([
      ["after", 2, 0.2],
      ["after", 1, 0.1],
    ]);

    const frameAtEnd = computeOnionSkinGhosts(anim, 1, {
      beforeCount: 2,
      afterCount: 2,
      mode: "frames",
    });
    expect(frameAtEnd.map((g) => [g.direction, g.step, g.time])).toEqual([
      ["before", 2, 0.8],
      ["before", 1, 0.9],
    ]);
  });

  it("wraps across loop seam and deduplicates 0/duration seam when loop is true in keyframes mode", () => {
    const anim = makeAnimation({ loop: true, duration: 2 });

    // At t=0: before wraps to 1.5 (step 1) and 1.0 (step 2), skipping 2.0 (equivalent to t=0 seam)
    const atZero = computeOnionSkinGhosts(anim, 0, {
      beforeCount: 2,
      afterCount: 1,
      mode: "keyframes",
    });
    expect(atZero.map((g) => [g.direction, g.step, g.time])).toEqual([
      ["before", 2, 1.0],
      ["before", 1, 1.5],
      ["after", 1, 0.5],
    ]);

    // At t=0.5: before gets 0 (step 1), then wraps skipping 2.0 (same seam as 0) to 1.5 (step 2)
    const atHalf = computeOnionSkinGhosts(anim, 0.5, {
      beforeCount: 2,
      afterCount: 1,
      mode: "keyframes",
    });
    expect(atHalf.map((g) => [g.direction, g.step, g.time])).toEqual([
      ["before", 2, 1.5],
      ["before", 1, 0],
      ["after", 1, 1.0],
    ]);
  });

  it("wraps frames mode cleanly when loop is true and avoids duplicating currentTime", () => {
    const anim = makeAnimation({ loop: true, duration: 1, fps: 10 });
    const ghosts = computeOnionSkinGhosts(anim, 0, {
      beforeCount: 2,
      afterCount: 2,
      mode: "frames",
    });
    expect(ghosts.map((g) => [g.direction, g.step, g.time])).toEqual([
      ["before", 2, 0.8],
      ["after", 2, 0.2],
      ["before", 1, 0.9],
      ["after", 1, 0.1],
    ]);
  });

  it("returns empty array cleanly for 0-keyframe clips, zero duration, or zero counts", () => {
    const emptyAnim = makeAnimation({ tracks: [] });
    expect(computeOnionSkinGhosts(emptyAnim, 0.5)).toEqual([]);

    const zeroDur = makeAnimation({ duration: 0 });
    expect(computeOnionSkinGhosts(zeroDur, 0)).toEqual([]);

    const normal = makeAnimation();
    expect(
      computeOnionSkinGhosts(normal, 1.0, { beforeCount: 0, afterCount: 0 }),
    ).toEqual([]);
  });

  it("enforces strictly decreasing distance opacity falloff rounded to 4 decimals", () => {
    const anim = makeAnimation({ loop: true, duration: 2, fps: 10 });
    const ghosts = computeOnionSkinGhosts(anim, 1.0, {
      beforeCount: 3,
      afterCount: 0,
      mode: "frames",
      opacity: 0.35,
    });
    // Paint order: step 3, step 2, step 1
    expect(ghosts.map((g) => g.step)).toEqual([3, 2, 1]);
    expect(ghosts.map((g) => g.opacity)).toEqual([0.1167, 0.2333, 0.35]);
    expect(ghosts[0].opacity).toBeLessThan(ghosts[1].opacity);
    expect(ghosts[1].opacity).toBeLessThan(ghosts[2].opacity);
  });
});

describe("buildOnionSkinTintFilterMatrix", () => {
  it("builds a 20-number sRGB luminance-tinted matrix preserving alpha", () => {
    const matrixStr = buildOnionSkinTintFilterMatrix("#3b82f6");
    const nums = matrixStr.split(/\s+/).map(Number);
    expect(nums).toHaveLength(20);
    expect(nums.every((n) => Number.isFinite(n))).toBe(true);

    // Alpha row must preserve alpha: 0 0 0 1 0
    expect(nums.slice(15, 20)).toEqual([0, 0, 0, 1, 0]);

    // Check pure white (R=G=B=1, L=1) maps to (tr, tg, tb)
    const rOut = nums[0] + nums[1] + nums[2] + nums[4];
    const gOut = nums[5] + nums[6] + nums[7] + nums[9];
    const bOut = nums[10] + nums[11] + nums[12] + nums[14];
    expect(rOut).toBeCloseTo(0x3b / 255, 4);
    expect(gOut).toBeCloseTo(0x82 / 255, 4);
    expect(bOut).toBeCloseTo(0xf6 / 255, 4);

    // Check pure black (R=G=B=0, L=0) maps to 0.35 * (tr, tg, tb)
    expect(nums[4]).toBeCloseTo(0.35 * (0x3b / 255), 4);
    expect(nums[9]).toBeCloseTo(0.35 * (0x82 / 255), 4);
    expect(nums[14]).toBeCloseTo(0.35 * (0xf6 / 255), 4);
  });

  it("supports 3-digit #RGB hex colors", () => {
    expect(buildOnionSkinTintFilterMatrix("#0f0")).toBe(
      buildOnionSkinTintFilterMatrix("#00ff00"),
    );
  });

  it("falls back to #3b82f6 for malformed hex colors", () => {
    const fallback = buildOnionSkinTintFilterMatrix("#3b82f6");
    expect(buildOnionSkinTintFilterMatrix("not-a-color")).toBe(fallback);
    expect(buildOnionSkinTintFilterMatrix("#12345")).toBe(fallback);
  });
});
