import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAX_EXPORT_FRAMES,
  buildSpritesheetAtlas,
  computeExportFrameTimestamps,
  encodeGifFrames,
  exportSpritesheetSvg,
  exportStandaloneRuntimeHtml,
} from "../../src/core/exportFormats";
import { parseAnimationJson, parseRigJson } from "../../src/core/schema";
import type { AnimationDocument, RigDocument } from "../../src/core/types";

const ROOT = path.resolve(import.meta.dirname, "../..");

function loadMascot(): { rig: RigDocument; anim: AnimationDocument } {
  const rigRes = parseRigJson(
    readFileSync(
      path.join(ROOT, "characters/starter-mascot/rig.vstudio.json"),
      "utf8",
    ),
  );
  const animRes = parseAnimationJson(
    readFileSync(
      path.join(ROOT, "characters/starter-mascot/animations/wave.anim.json"),
      "utf8",
    ),
  );
  if (!rigRes.ok || !animRes.ok) {
    throw new Error("Failed to load starter-mascot fixture");
  }
  return { rig: rigRes.data, anim: animRes.data };
}

describe("computeExportFrameTimestamps", () => {
  it("samples [0, duration) without duplicate wrap frame for loop: true", () => {
    const { anim } = loadMascot();
    const looping: AnimationDocument = {
      ...anim,
      duration: 1.0,
      fps: 12,
      loop: true,
    };
    const ts = computeExportFrameTimestamps(looping);
    expect(ts).toHaveLength(12);
    expect(ts[0]).toBe(0);
    expect(ts[ts.length - 1]).toBeLessThan(1.0);
  });

  it("samples [0, duration] inclusively for loop: false", () => {
    const { anim } = loadMascot();
    const once: AnimationDocument = {
      ...anim,
      duration: 1.0,
      fps: 10,
      loop: false,
    };
    const ts = computeExportFrameTimestamps(once);
    expect(ts).toHaveLength(11);
    expect(ts[0]).toBe(0);
    expect(ts[ts.length - 1]).toBe(1.0);
  });

  it("enforces MAX_EXPORT_FRAMES = 600 safety cap", () => {
    const { anim } = loadMascot();
    const longClip: AnimationDocument = {
      ...anim,
      duration: 60,
      fps: 24,
      loop: true,
    };
    expect(MAX_EXPORT_FRAMES).toBe(600);
    expect(() => computeExportFrameTimestamps(longClip)).toThrow(/600/);
    expect(() =>
      computeExportFrameTimestamps(anim, { frames: MAX_EXPORT_FRAMES + 1 }),
    ).toThrow(/600/);
  });
});

describe("exportSpritesheetSvg & buildSpritesheetAtlas", () => {
  it("computes exact grid dimensions, non-overlapping tiles, unique clipPath prefixes, and valid atlas", () => {
    const { rig, anim } = loadMascot();
    const sheet = exportSpritesheetSvg(rig, anim, {
      frames: 6,
      cols: 4,
      tileWidth: 128,
      padding: 4,
      background: "transparent",
    });

    expect(sheet.layout.cols).toBe(4);
    expect(sheet.layout.rows).toBe(2);
    expect(sheet.layout.tileWidth).toBe(128);
    expect(sheet.layout.padding).toBe(4);
    expect(sheet.layout.width).toBe(4 * 128 + 3 * 4);
    expect(sheet.layout.height).toBe(2 * sheet.layout.tileHeight + 1 * 4);
    expect(sheet.svg).toContain(`width="${sheet.layout.width}"`);
    expect(sheet.svg).toContain(`height="${sheet.layout.height}"`);

    const atlas = buildSpritesheetAtlas(
      rig,
      anim,
      sheet.layout,
      sheet.timestamps,
      "wave.png",
    );
    expect(atlas.schemaVersion).toBe("1.0");
    expect(atlas.meta.image).toBe("wave.png");
    expect(atlas.meta.frameCount).toBe(6);
    expect(atlas.frames).toHaveLength(6);
    expect(atlas.frames[0]).toMatchObject({ index: 0, x: 0, y: 0, width: 128 });
    expect(atlas.frames[1]).toMatchObject({ index: 1, x: 132, y: 0 });
    expect(atlas.frames[4]).toMatchObject({
      index: 4,
      x: 0,
      y: sheet.layout.tileHeight + 4,
    });
  });

  it("prefixes clipPath IDs per tile so clipped rigs never collide across frames", () => {
    const { rig, anim } = loadMascot();
    const clippedRig: RigDocument = JSON.parse(JSON.stringify(rig));
    const bodyRoot = clippedRig.root.children.find((c) => c.id === "body_root");
    const headGroup =
      bodyRoot && bodyRoot.type === "group"
        ? bodyRoot.children.find((c) => c.id === "head")
        : undefined;
    expect(headGroup?.type).toBe("group");
    if (headGroup && headGroup.type === "group") {
      const shapeTarget = headGroup.children.find((c) => c.type === "shape");
      const otherNode = headGroup.children.find(
        (c) => c.type === "shape" && c.id !== shapeTarget?.id,
      );
      expect(shapeTarget).toBeDefined();
      expect(otherNode).toBeDefined();
      otherNode!.clipBy = shapeTarget!.id;
    }

    const sheet = exportSpritesheetSvg(clippedRig, anim, {
      frames: 3,
      cols: 3,
      tileWidth: 64,
    });
    expect(sheet.svg).toContain('id="f0_vstudio-clip-');
    expect(sheet.svg).toContain('id="f1_vstudio-clip-');
    expect(sheet.svg).toContain('id="f2_vstudio-clip-');
  });
});

describe("encodeGifFrames", () => {
  function makeSolidRgba(
    width: number,
    height: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): Uint8Array {
    const buf = new Uint8Array(width * height * 4);
    for (let i = 0; i < buf.length; i += 4) {
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = a;
    }
    return buf;
  }

  it("produces a valid GIF89a binary buffer for opaque frames", () => {
    const frames = [
      { rgba: makeSolidRgba(16, 16, 255, 80, 40, 255), width: 16, height: 16 },
      { rgba: makeSolidRgba(16, 16, 40, 120, 255, 255), width: 16, height: 16 },
    ];
    const bytes = encodeGifFrames(frames, {
      fps: 24,
      loop: true,
      transparent: false,
    });

    const header = String.fromCharCode(...bytes.slice(0, 6));
    expect(header).toBe("GIF89a");
    expect(bytes[bytes.length - 1]).toBe(0x3b);
  });

  it("produces a valid GIF89a binary buffer with transparency support", () => {
    const rgba = makeSolidRgba(16, 16, 0, 0, 0, 0);
    // Paint a few opaque pixels in the middle
    for (let y = 4; y < 12; y += 1) {
      for (let x = 4; x < 12; x += 1) {
        const idx = (y * 16 + x) * 4;
        rgba[idx] = 240;
        rgba[idx + 1] = 180;
        rgba[idx + 2] = 60;
        rgba[idx + 3] = 255;
      }
    }
    const bytes = encodeGifFrames(
      [{ rgba, width: 16, height: 16 }],
      { fps: 120, loop: false, transparent: true },
    );

    const header = String.fromCharCode(...bytes.slice(0, 6));
    expect(header).toBe("GIF89a");
    expect(bytes[bytes.length - 1]).toBe(0x3b);
  });
});

describe("exportStandaloneRuntimeHtml", () => {
  it("emits self-contained HTML with < 5 KB inline JS, zero external URLs, and stepHold deduplication", () => {
    const { rig, anim } = loadMascot();
    const steppedAnim: AnimationDocument = {
      ...anim,
      stepHold: 2,
    };

    const result = exportStandaloneRuntimeHtml(rig, steppedAnim, {
      fps: 12,
      background: "#0f172a",
    });

    expect(result.html).toContain("<!DOCTYPE html>");
    expect(result.html).toContain("window.VectorStudioPlayer");
    expect(result.runtimeScriptBytes).toBeLessThan(5120);
    expect(result.frameCount).toBeGreaterThan(2);
    // With stepHold: 2, held frames are deduplicated
    expect(result.uniqueFrameCount).toBeLessThan(result.frameCount);

    // No external script/link dependencies
    expect(result.html).not.toMatch(/<script[^>]+src=/i);
    expect(result.html).not.toMatch(/<link[^>]+href=/i);
  });
});
