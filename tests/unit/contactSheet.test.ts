import { describe, expect, it } from "vitest";
import {
  composeContactSheetSvg,
  sampleAnimationTimestamps,
  sampleTimestamps,
} from "../../src/core/contactSheet";
import {
  DEFAULT_TRANSFORM,
  type AnimationDocument,
  type RigDocument,
} from "../../src/core/types";

function makeTestRig(width = 500, height = 500): RigDocument {
  return {
    schemaVersion: "1.0",
    type: "rig",
    name: "Sheet Rig",
    canvas: { width, height, background: "#0f172a" },
    root: {
      id: "root",
      name: "Root",
      type: "group",
      visible: true,
      pivot: { x: width / 2, y: height / 2 },
      transform: { ...DEFAULT_TRANSFORM },
      children: [
        {
          id: "arm",
          name: "Arm",
          type: "group",
          visible: true,
          pivot: { x: 100, y: 100 },
          transform: { ...DEFAULT_TRANSFORM },
          children: [
            {
              id: "dot",
              name: "Dot",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { ...DEFAULT_TRANSFORM },
              geometry: { kind: "circle", cx: 100, cy: 100, r: 20 },
              style: { fill: "#38bdf8", stroke: "none", strokeWidth: 0 },
            },
          ],
        },
      ],
    },
  };
}

function makeTestAnim(duration = 2): AnimationDocument {
  return {
    schemaVersion: "1.0",
    type: "animation",
    name: "Wave",
    rig: "../rig.vstudio.json",
    duration,
    fps: 24,
    loop: true,
    tracks: [
      {
        nodeId: "arm",
        property: "rotation",
        keyframes: [
          { time: 0, value: 0 },
          { time: duration, value: 90 },
        ],
      },
    ],
  };
}

describe("contactSheet timestamp sampling", () => {
  it("handles N=1 edge case returning [0]", () => {
    expect(sampleAnimationTimestamps(2.5, 1)).toEqual([0]);
  });

  it("samples evenly spaced inclusive timestamps for N >= 2", () => {
    expect(sampleAnimationTimestamps(2, 2)).toEqual([0, 2]);
    expect(sampleAnimationTimestamps(2, 5)).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(sampleAnimationTimestamps(1, 4)).toEqual([0, 0.333333, 0.666667, 1]);
  });

  it("rejects non-positive or non-integer frames", () => {
    expect(() => sampleAnimationTimestamps(1, 0)).toThrow();
    expect(() => sampleAnimationTimestamps(1, -2)).toThrow();
    expect(() => sampleAnimationTimestamps(1, 1.5)).toThrow();
  });

  it("resolves sampleTimestamps defaults and explicit overrides", () => {
    expect(sampleTimestamps({ duration: 2 })).toEqual([0]);
    expect(sampleTimestamps({ duration: 2, time: 0.75 })).toEqual([0.75]);
    expect(sampleTimestamps({ duration: 2, times: [0.1, 0.9] })).toEqual([
      0.1, 0.9,
    ]);
    expect(sampleTimestamps({ duration: 2, frames: 3 })).toEqual([0, 1, 2]);
    expect(sampleTimestamps({ duration: 2, contactSheet: true })).toHaveLength(
      8,
    );
  });
});

describe("composeContactSheetSvg", () => {
  it("computes grid dimensions and renders labeled tiles with nested viewBox SVGs", () => {
    const rig = makeTestRig(500, 400);
    const anim = makeTestAnim(2);
    const times = sampleAnimationTimestamps(anim.duration, 6);
    const tiles = times.map((time, index) => ({
      index,
      time,
      animation: anim,
    }));

    const sheet = composeContactSheetSvg(rig, tiles, {
      cols: 3,
      tileWidth: 320,
    });

    // tileHeight = round(320 * 400 / 500) = 256, labelHeight = 28 => tileTotalHeight = 284
    // sheetWidth = 16*2 + 3*320 + 2*12 = 32 + 960 + 24 = 1016
    // sheetHeight = 16*2 + 2*284 + 1*12 = 32 + 568 + 12 = 612
    expect(sheet.cols).toBe(3);
    expect(sheet.rows).toBe(2);
    expect(sheet.tileWidth).toBe(320);
    expect(sheet.tileHeight).toBe(256);
    expect(sheet.width).toBe(1016);
    expect(sheet.height).toBe(612);
    expect(sheet.frameCount).toBe(6);

    expect(sheet.svg).toContain('viewBox="0 0 1016 612"');
    expect(sheet.svg).toContain('viewBox="0 0 500 400"');
    expect(sheet.svg).toContain("#0  t=0.00s");
    expect(sheet.svg).toContain("#5  t=2.00s");
    expect(sheet.svg).toContain('fill="#0f172a"');
  });

  it("clamps effectiveCols when frame count is less than cols", () => {
    const rig = makeTestRig(500, 500);
    const anim = makeTestAnim(1);
    const sheet = composeContactSheetSvg(
      rig,
      [{ index: 0, time: 0, animation: anim }],
      { cols: 4, tileWidth: 200 },
    );

    expect(sheet.cols).toBe(1);
    expect(sheet.rows).toBe(1);
    expect(sheet.width).toBe(16 * 2 + 200);
    expect(sheet.height).toBe(16 * 2 + 200 + 28);
  });

  it("hides pivot labels by default on contact sheets when showPivots is enabled", () => {
    const rig = makeTestRig();
    const anim = makeTestAnim(1);
    const tiles = [{ index: 0, time: 0, animation: anim }];

    const defaultSheet = composeContactSheetSvg(rig, tiles, {
      showPivots: true,
    });
    expect(defaultSheet.svg).toContain('id="__vstudio_pivots__"');
    expect(defaultSheet.svg).not.toContain(">arm</text>");

    const labeledSheet = composeContactSheetSvg(rig, tiles, {
      showPivots: true,
      pivotLabels: true,
    });
    expect(labeledSheet.svg).toContain(">arm</text>");
  });

  it("scopes <clipPath> IDs uniquely per tile with zero duplicate clipPath IDs across tiles", () => {
    const rig = makeTestRig(300, 300);
    rig.root.children.push({
      id: "mask_circle",
      name: "Mask",
      type: "shape",
      visible: false,
      pivot: { x: 0, y: 0 },
      transform: { ...DEFAULT_TRANSFORM },
      geometry: { kind: "circle", cx: 100, cy: 100, r: 30 },
      style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
    });
    rig.root.children[0].clipBy = "mask_circle";

    const anim = makeTestAnim(2);
    const tiles = [
      { index: 0, time: 0, animation: anim },
      { index: 1, time: 1, animation: anim },
      { index: 2, time: 2, animation: anim },
    ];
    const sheet = composeContactSheetSvg(rig, tiles, { cols: 3, tileWidth: 200 });

    expect(sheet.svg).toContain('id="tile-0-vstudio-clip-arm-mask_circle"');
    expect(sheet.svg).toContain('id="tile-1-vstudio-clip-arm-mask_circle"');
    expect(sheet.svg).toContain('id="tile-2-vstudio-clip-arm-mask_circle"');
    expect(sheet.svg).toContain('clip-path="url(#tile-0-vstudio-clip-arm-mask_circle)"');
    expect(sheet.svg).toContain('clip-path="url(#tile-1-vstudio-clip-arm-mask_circle)"');
    expect(sheet.svg).toContain('clip-path="url(#tile-2-vstudio-clip-arm-mask_circle)"');

    const clipIds = Array.from(
      sheet.svg.matchAll(/<clipPath id="([^"]+)"/g),
      (m) => m[1],
    );
    expect(clipIds).toHaveLength(3);
    expect(new Set(clipIds).size).toBe(3);
  });

  it("scopes all ghost <clipPath> and <filter> IDs with tile-<idx>-onion-... and produces zero duplicate filter/clipPath IDs", () => {
    const rig = makeTestRig(300, 300);
    rig.root.children.push({
      id: "mask_circle",
      name: "Mask",
      type: "shape",
      visible: false,
      pivot: { x: 0, y: 0 },
      transform: { ...DEFAULT_TRANSFORM },
      geometry: { kind: "circle", cx: 100, cy: 100, r: 30 },
      style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
    });
    rig.root.children[0].clipBy = "mask_circle";

    const anim: AnimationDocument = {
      ...makeTestAnim(2),
      tracks: [
        {
          nodeId: "arm",
          property: "rotation",
          keyframes: [
            { time: 0, value: 0 },
            { time: 0.5, value: 30 },
            { time: 1.0, value: 60 },
            { time: 1.5, value: 90 },
            { time: 2.0, value: 0 },
          ],
        },
      ],
    };

    const tiles = [
      { index: 0, time: 0.5, animation: anim },
      { index: 1, time: 1.0, animation: anim },
      { index: 2, time: 1.5, animation: anim },
    ];
    const sheet = composeContactSheetSvg(rig, tiles, {
      cols: 3,
      tileWidth: 200,
      onionSkin: { beforeCount: 2, afterCount: 1, mode: "keyframes", opacity: 0.35 },
    });

    expect(sheet.svg).toContain('id="tile-0-onion-b1-vstudio-onion-tint"');
    expect(sheet.svg).toContain('id="tile-1-onion-b2-vstudio-onion-tint"');
    expect(sheet.svg).toContain('id="tile-2-onion-a1-vstudio-onion-tint"');
    expect(sheet.svg).toContain(
      'id="tile-0-onion-b1-vstudio-clip-arm-mask_circle"',
    );
    expect(sheet.svg).toContain(
      'id="tile-1-onion-a1-vstudio-clip-arm-mask_circle"',
    );

    const filterIds = Array.from(
      sheet.svg.matchAll(/<filter id="([^"]+)"/g),
      (m) => m[1],
    );
    expect(filterIds).toHaveLength(9); // 3 tiles * 3 ghosts
    expect(new Set(filterIds).size).toBe(9);

    const clipIds = Array.from(
      sheet.svg.matchAll(/<clipPath id="([^"]+)"/g),
      (m) => m[1],
    );
    expect(clipIds).toHaveLength(12); // 3 tiles * (3 ghosts + 1 active)
    expect(new Set(clipIds).size).toBe(12);
  });
});

