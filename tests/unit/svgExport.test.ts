import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { composeContactSheetSvg } from "../../src/core/contactSheet";
import { evaluateScene } from "../../src/core/evaluate";
import {
  parseAnimationJson,
  parsePoseJson,
  parseRigJson,
} from "../../src/core/schema";
import {
  exportFrameToSvg,
  renderFrameInnerSvg,
} from "../../src/core/svgExport";
import {
  DEFAULT_TRANSFORM,
  type AnimationDocument,
  type PoseDocument,
  type RigDocument,
} from "../../src/core/types";

function makeFullRig(): RigDocument {
  return {
    schemaVersion: "1.0",
    type: "rig",
    name: "SVG Export Test",
    canvas: { width: 500, height: 400, background: "#0f172a" },
    root: {
      id: "root",
      name: "Root",
      type: "group",
      visible: true,
      pivot: { x: 250, y: 200 },
      transform: { ...DEFAULT_TRANSFORM },
      children: [
        {
          id: "arm",
          name: "Arm",
          type: "group",
          visible: true,
          pivot: { x: 100, y: 100 },
          transform: { ...DEFAULT_TRANSFORM, opacity: 0.75 },
          children: [
            {
              id: "p1",
              name: "Path",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { ...DEFAULT_TRANSFORM },
              geometry: { kind: "path", d: "M 10 10 L 50 50" },
              style: { fill: "none", stroke: "#38bdf8", strokeWidth: 4, strokeLinecap: "round", strokeLinejoin: "round" },
            },
            {
              id: "r1",
              name: "Rect",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { ...DEFAULT_TRANSFORM },
              geometry: { kind: "rect", x: 10, y: 20, width: 30, height: 40, rx: 5 },
              style: { fill: "#f472b6", stroke: "none", strokeWidth: 0 },
            },
            {
              id: "c1",
              name: "Circle",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { ...DEFAULT_TRANSFORM },
              geometry: { kind: "circle", cx: 50, cy: 50, r: 15 },
              style: { fill: "#34d399", stroke: "none", strokeWidth: 0 },
            },
            {
              id: "e1",
              name: "Ellipse",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { ...DEFAULT_TRANSFORM },
              geometry: { kind: "ellipse", cx: 60, cy: 60, rx: 20, ry: 10 },
              style: { fill: "#fbbf24", stroke: "none", strokeWidth: 0 },
            },
            {
              id: "poly1",
              name: "Polygon",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { ...DEFAULT_TRANSFORM },
              geometry: { kind: "polygon", points: "0,0 10,0 5,10" },
              style: { fill: "#a78bfa", stroke: "#000", strokeWidth: 1 },
            },
            {
              id: "l1",
              name: "Line",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { ...DEFAULT_TRANSFORM },
              geometry: { kind: "line", x1: 1, y1: 2, x2: 3, y2: 4 },
              style: { fill: "none", stroke: "#fff", strokeWidth: 2 },
            },
          ],
        },
        {
          id: "hidden_shape",
          name: "Hidden",
          type: "shape",
          visible: false,
          pivot: { x: 0, y: 0 },
          transform: { ...DEFAULT_TRANSFORM },
          geometry: { kind: "circle", cx: 200, cy: 200, r: 50 },
          style: { fill: "#ff0000", stroke: "none", strokeWidth: 0 },
        },
      ],
    },
  };
}

describe("standalone SVG export", () => {
  it("exports valid standalone SVG with viewBox, background, opacity, all 6 primitives, and omits hidden nodes", () => {
    const svg = exportFrameToSvg(makeFullRig());

    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('viewBox="0 0 500 400"');
    expect(svg).toContain('<rect width="500" height="400" fill="#0f172a" />');
    expect(svg).toContain('id="arm"');
    expect(svg).toContain('opacity="0.75"');
    expect(svg).toContain("<path ");
    expect(svg).toContain("<rect id=\"r1\"");
    expect(svg).toContain("<circle ");
    expect(svg).toContain("<ellipse ");
    expect(svg).toContain("<polygon ");
    expect(svg).toContain("<line ");
    expect(svg).not.toContain('id="hidden_shape"');
    expect(svg.trim().endsWith("</svg>")).toBe(true);
  });

  it("applies pose and animation transforms at a given timestamp in exported SVG", () => {
    const rig = makeFullRig();
    const restSvg = exportFrameToSvg(rig);

    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Rotated",
      rig: "../rig.vstudio.json",
      nodes: { arm: { rotation: 90 } },
    };
    const poseSvg = exportFrameToSvg(rig, { pose });
    expect(poseSvg).not.toBe(restSvg);
    // 90 deg rotation around (100, 100) => matrix(0 1 -1 0 200 0)
    expect(poseSvg).toContain('id="arm" transform="matrix(0 1 -1 0 200 0)"');

    const animation: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Move",
      rig: "../rig.vstudio.json",
      duration: 1,
      fps: 24,
      loop: false,
      tracks: [
        {
          nodeId: "arm",
          property: "x",
          keyframes: [
            { time: 0, value: 0 },
            { time: 1, value: 40 },
          ],
        },
      ],
    };
    const animSvg = exportFrameToSvg(rig, { animation, time: 0.5 });
    expect(animSvg).toContain('id="arm" transform="matrix(1 0 0 1 20 0)"');
  });

  it("supports background overrides including transparent and custom colors", () => {
    const rig = makeFullRig();

    const transparentSvg = exportFrameToSvg(rig, { background: "transparent" });
    expect(transparentSvg).not.toContain('fill="#0f172a"');
    expect(transparentSvg).not.toContain('<rect width="500" height="400"');

    const whiteSvg = exportFrameToSvg(rig, { background: "#ffffff" });
    expect(whiteSvg).toContain('<rect width="500" height="400" fill="#ffffff" />');
  });

  it("renders inner frame SVG without outer <svg> wrapper via renderFrameInnerSvg", () => {
    const rig = makeFullRig();
    const inner = renderFrameInnerSvg(rig);
    expect(inner).not.toContain("<svg");
    expect(inner).not.toContain("</svg>");
    expect(inner).toContain('<rect width="500" height="400" fill="#0f172a" />');
    expect(inner).toContain('<g id="root"');
  });

  it("renders world-space pivot overlays above artwork with distinct root styling and optional labels", () => {
    const rig = makeFullRig();
    // Add a hidden group to ensure hidden groups are excluded from pivot overlay
    rig.root.children.push({
      id: "hidden_group",
      name: "Hidden Group",
      type: "group",
      visible: false,
      pivot: { x: 10, y: 10 },
      transform: { ...DEFAULT_TRANSFORM },
      children: [],
    });

    // Translate root by (20, -10) so world-space pivots shift accordingly
    const pose: PoseDocument = {
      schemaVersion: "1.0",
      type: "pose",
      name: "Shifted",
      rig: "../rig.vstudio.json",
      nodes: {
        root: { x: 20, y: -10 },
        arm: { x: 5, y: 15 },
      },
    };

    const withLabels = exportFrameToSvg(rig, {
      pose,
      showPivots: true,
      pivotLabels: true,
    });

    // Pivot overlay appears after root group
    const rootEndIdx = withLabels.indexOf("</g>\n  <g id=\"__vstudio_pivots__\">");
    expect(rootEndIdx).toBeGreaterThan(-1);

    // Root world pivot: (250 + 20, 200 - 10) = (270, 190) with amber #f59e0b
    expect(withLabels).toContain(
      'data-pivot-node="root" data-pivot-x="270" data-pivot-y="190"',
    );
    expect(withLabels).toContain('stroke="#f59e0b"');

    // Arm world pivot: (100 + 5 + 20, 100 + 15 - 10) = (125, 105) with magenta #ff2e97
    expect(withLabels).toContain(
      'data-pivot-node="arm" data-pivot-x="125" data-pivot-y="105"',
    );
    expect(withLabels).toContain('stroke="#ff2e97"');

    // Hidden group excluded
    expect(withLabels).not.toContain('data-pivot-node="hidden_group"');

    // Labels present when pivotLabels is true
    expect(withLabels).toContain(">root</text>");
    expect(withLabels).toContain(">arm</text>");

    // Labels omitted when pivotLabels is false
    const withoutLabels = exportFrameToSvg(rig, {
      pose,
      showPivots: true,
      pivotLabels: false,
    });
    expect(withoutLabels).toContain('id="__vstudio_pivots__"');
    expect(withoutLabels).not.toContain("<text ");
  });

  it("renders only the active swap-slot variant and omits inactive variant shapes and pivot crosshairs", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Slot SVG Test",
      canvas: { width: 200, height: 200, background: "#000000" },
      root: {
        id: "root",
        name: "Root",
        type: "group",
        visible: true,
        pivot: { x: 100, y: 100 },
        transform: { ...DEFAULT_TRANSFORM },
        children: [
          {
            id: "eyes",
            name: "Eyes",
            type: "group",
            slot: true,
            activeVariant: "eyes_neutral",
            visible: true,
            pivot: { x: 100, y: 80 },
            transform: { ...DEFAULT_TRANSFORM },
            children: [
              {
                id: "eyes_neutral",
                name: "Neutral",
                type: "group",
                visible: true,
                pivot: { x: 100, y: 80 },
                transform: { ...DEFAULT_TRANSFORM },
                children: [
                  {
                    id: "neutral_dot",
                    name: "Neutral Dot",
                    type: "shape",
                    visible: true,
                    pivot: { x: 100, y: 80 },
                    transform: { ...DEFAULT_TRANSFORM },
                    geometry: { kind: "circle", cx: 100, cy: 80, r: 10 },
                    style: { fill: "#38bdf8", stroke: "none", strokeWidth: 0 },
                  },
                ],
              },
              {
                id: "eyes_happy",
                name: "Happy",
                type: "group",
                visible: true,
                pivot: { x: 100, y: 80 },
                transform: { ...DEFAULT_TRANSFORM },
                children: [
                  {
                    id: "happy_arc",
                    name: "Happy Arc",
                    type: "shape",
                    visible: true,
                    pivot: { x: 100, y: 80 },
                    transform: { ...DEFAULT_TRANSFORM },
                    geometry: { kind: "path", d: "M 90 82 Q 100 72 110 82" },
                    style: { fill: "none", stroke: "#38bdf8", strokeWidth: 3 },
                  },
                ],
              },
            ],
          },
        ],
      },
    };

    const neutralSvg = exportFrameToSvg(rig, { showPivots: true, pivotLabels: true });
    expect(neutralSvg).toContain('id="neutral_dot"');
    expect(neutralSvg).not.toContain('id="happy_arc"');
    expect(neutralSvg).toContain('data-pivot-node="eyes"');
    expect(neutralSvg).toContain('data-pivot-node="eyes_neutral"');
    expect(neutralSvg).not.toContain('data-pivot-node="eyes_happy"');

    const happySvg = exportFrameToSvg(rig, {
      pose: {
        schemaVersion: "1.0",
        type: "pose",
        name: "Happy",
        rig: "../rig.vstudio.json",
        nodes: { eyes: { variant: "eyes_happy" } },
      },
      showPivots: true,
      pivotLabels: true,
    });
    expect(happySvg).toContain('id="happy_arc"');
    expect(happySvg).not.toContain('id="neutral_dot"');
    expect(happySvg).toContain('data-pivot-node="eyes_happy"');
    expect(happySvg).not.toContain('data-pivot-node="eyes_neutral"');
  });
});

describe("bundled starter-mascot (Pip the Bot)", () => {
  const mascotDir = path.resolve(process.cwd(), "characters/starter-mascot");

  it("validates rig, pose, and both animations with zero orphaned-node warnings and exports valid SVG", () => {
    const rigRaw = fs.readFileSync(path.join(mascotDir, "rig.vstudio.json"), "utf8");
    const poseRaw = fs.readFileSync(
      path.join(mascotDir, "poses/wave-high.pose.json"),
      "utf8",
    );
    const waveRaw = fs.readFileSync(
      path.join(mascotDir, "animations/wave.anim.json"),
      "utf8",
    );
    const idleRaw = fs.readFileSync(
      path.join(mascotDir, "animations/idle.anim.json"),
      "utf8",
    );

    const rigResult = parseRigJson(rigRaw);
    expect(rigResult.ok).toBe(true);
    if (!rigResult.ok) return;

    const poseResult = parsePoseJson(poseRaw);
    expect(poseResult.ok).toBe(true);
    if (!poseResult.ok) return;

    const waveResult = parseAnimationJson(waveRaw);
    expect(waveResult.ok).toBe(true);
    if (!waveResult.ok) return;

    const idleResult = parseAnimationJson(idleRaw);
    expect(idleResult.ok).toBe(true);
    if (!idleResult.ok) return;

    expect(rigResult.data.name).toBe("Pip the Bot");
    expect(rigResult.data.canvas).toEqual({
      width: 500,
      height: 500,
      background: "#0f172a",
    });

    // Zero orphaned-node warnings across pose, wave, and idle
    expect(evaluateScene(rigResult.data, { pose: poseResult.data }).warnings).toEqual([]);
    expect(
      evaluateScene(rigResult.data, { animation: waveResult.data, time: 0.75 }).warnings,
    ).toEqual([]);
    expect(
      evaluateScene(rigResult.data, { animation: idleResult.data, time: 1.2 }).warnings,
    ).toEqual([]);

    // Valid standalone SVG exports for rest, pose, and mid-wave frame
    const restSvg = exportFrameToSvg(rigResult.data);
    const poseSvg = exportFrameToSvg(rigResult.data, { pose: poseResult.data });
    const midWaveSvg = exportFrameToSvg(rigResult.data, {
      animation: waveResult.data,
      time: 0.75,
    });

    for (const svg of [restSvg, poseSvg, midWaveSvg]) {
      expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(svg).toContain('viewBox="0 0 500 500"');
      expect(svg).toContain('id="head"');
      expect(svg).toContain('id="antenna"');
      expect(svg).toContain('id="right_upper_arm"');
      expect(svg.trim().endsWith("</svg>")).toBe(true);
    }

    expect(poseSvg).not.toBe(restSvg);
    expect(midWaveSvg).not.toBe(restSvg);
  });
});

describe("bundled monkeysee character", () => {
  const monkeyDir = path.resolve(process.cwd(), "characters/monkeysee");

  it("validates rig, cheer pose, idle and jump-cheer animations with zero orphaned-node warnings and exports valid SVG", () => {
    const rigRaw = fs.readFileSync(path.join(monkeyDir, "rig.vstudio.json"), "utf8");
    const poseRaw = fs.readFileSync(
      path.join(monkeyDir, "poses/cheer.pose.json"),
      "utf8",
    );
    const idleRaw = fs.readFileSync(
      path.join(monkeyDir, "animations/idle.anim.json"),
      "utf8",
    );
    const jumpCheerRaw = fs.readFileSync(
      path.join(monkeyDir, "animations/jump-cheer.anim.json"),
      "utf8",
    );

    const rigResult = parseRigJson(rigRaw);
    expect(rigResult.ok).toBe(true);
    if (!rigResult.ok) return;

    const poseResult = parsePoseJson(poseRaw);
    expect(poseResult.ok).toBe(true);
    if (!poseResult.ok) return;

    const idleResult = parseAnimationJson(idleRaw);
    expect(idleResult.ok).toBe(true);
    if (!idleResult.ok) return;

    const jumpCheerResult = parseAnimationJson(jumpCheerRaw);
    expect(jumpCheerResult.ok).toBe(true);
    if (!jumpCheerResult.ok) return;

    expect(rigResult.data.name).toBe("MonkeySee");
    expect(rigResult.data.canvas).toEqual({
      width: 500,
      height: 500,
      background: "#0f172a",
    });

    // Zero orphaned-node warnings across pose, idle, and jump-cheer
    expect(evaluateScene(rigResult.data, { pose: poseResult.data }).warnings).toEqual([]);
    expect(
      evaluateScene(rigResult.data, { animation: idleResult.data, time: 1.2 }).warnings,
    ).toEqual([]);
    expect(
      evaluateScene(rigResult.data, { animation: jumpCheerResult.data, time: 0.7 }).warnings,
    ).toEqual([]);

    // Valid standalone SVG exports for rest, pose, idle, and mid-jump frames
    const restSvg = exportFrameToSvg(rigResult.data);
    const poseSvg = exportFrameToSvg(rigResult.data, { pose: poseResult.data });
    const idleSvg = exportFrameToSvg(rigResult.data, {
      animation: idleResult.data,
      time: 1.2,
    });
    const midJumpSvg = exportFrameToSvg(rigResult.data, {
      animation: jumpCheerResult.data,
      time: 0.7,
    });

    for (const svg of [restSvg, poseSvg, idleSvg, midJumpSvg]) {
      expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(svg).toContain('viewBox="0 0 500 500"');
      expect(svg).toContain('id="head"');
      expect(svg).toContain('id="head_face"');
      expect(svg).toContain('id="head_hair"');
      expect(svg).toContain('id="tail_base"');
      expect(svg).toContain('id="tail_mid"');
      expect(svg).toContain('id="tail_tip"');
      expect(svg).toContain('id="left_upper_arm"');
      expect(svg).toContain('id="right_upper_arm"');
      expect(svg.trim().endsWith("</svg>")).toBe(true);
    }

    expect(poseSvg).not.toBe(restSvg);
    expect(idleSvg).not.toBe(restSvg);
    expect(midJumpSvg).not.toBe(restSvg);
  });

  it("renders Z-sorted SVG element order and <defs><clipPath> with cross-branch, nested, chained, visible:false cutter, and idPrefix scoping", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Z & Clip SVG Rig",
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
            id: "front_nudged",
            name: "Front Nudged",
            type: "shape",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM, zIndex: 2 },
            geometry: { kind: "rect", x: 0, y: 0, width: 20, height: 20 },
            style: { fill: "#f00", stroke: "none", strokeWidth: 0 },
          },
          {
            id: "cutter_invisible",
            name: "Hidden Cutter",
            type: "shape",
            visible: false,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM, x: 30, y: 40 },
            geometry: { kind: "ellipse", cx: 50, cy: 50, rx: 20, ry: 10 },
            style: { fill: "#ffffff", stroke: "#000000", strokeWidth: 3 },
          },
          {
            id: "outer_clipped",
            name: "Outer Clipped Group",
            type: "group",
            visible: true,
            clipBy: "cutter_invisible",
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM, x: 10, y: 20 },
            children: [
              {
                id: "mid_clip_shape",
                name: "Mid Clip Shape",
                type: "shape",
                visible: true,
                clipBy: "cutter_invisible",
                pivot: { x: 0, y: 0 },
                transform: { ...DEFAULT_TRANSFORM },
                geometry: { kind: "circle", cx: 50, cy: 50, r: 15 },
                style: { fill: "#00ff00", stroke: "none", strokeWidth: 0 },
              },
              {
                id: "chained_target",
                name: "Chained Target",
                type: "shape",
                visible: true,
                clipBy: "mid_clip_shape",
                pivot: { x: 0, y: 0 },
                transform: { ...DEFAULT_TRANSFORM },
                geometry: { kind: "rect", x: 30, y: 30, width: 40, height: 40 },
                style: { fill: "#0000ff", stroke: "none", strokeWidth: 0 },
              },
            ],
          },
        ],
      },
    };

    const svg = exportFrameToSvg(rig, { idPrefix: "frame-0-" });

    // Z-sorted order: outer_clipped (z=0) renders BEFORE front_nudged (z=2)
    expect(svg.indexOf('id="outer_clipped"')).toBeLessThan(
      svg.indexOf('id="front_nudged"'),
    );

    // Hidden cutter is NOT painted as a visible element, but IS used in <clipPath>
    expect(svg).not.toContain('id="cutter_invisible"');
    expect(svg).toContain("<defs>");
    expect(svg).toContain(
      '<clipPath id="frame-0-vstudio-clip-outer_clipped-cutter_invisible" clipPathUnits="userSpaceOnUse">',
    );
    expect(svg).toContain(
      '<g clip-path="url(#frame-0-vstudio-clip-outer_clipped-cutter_invisible)">',
    );
    // Cross-branch matrix for mid_clip_shape inside outer_clipped(10,20) clipped by cutter_invisible(30,40):
    // M_clip = T(-10,-20) * T(30,40) = T(20,20)
    expect(svg).toContain(
      '<clipPath id="frame-0-vstudio-clip-mid_clip_shape-cutter_invisible" clipPathUnits="userSpaceOnUse">\n      <ellipse transform="matrix(1 0 0 1 20 20)" cx="50" cy="50" rx="20" ry="10" />\n    </clipPath>',
    );
    // Chained clipPath emits only mid_clip_shape geometry (no recursive clip-path inside <clipPath>)
    expect(svg).toContain(
      '<clipPath id="frame-0-vstudio-clip-chained_target-mid_clip_shape" clipPathUnits="userSpaceOnUse">\n      <circle transform="matrix(1 0 0 1 0 0)" cx="50" cy="50" r="15" />\n    </clipPath>',
    );
    // No paint/id attrs leaked into <defs>
    const defsSection = svg.slice(svg.indexOf("<defs>"), svg.indexOf("</defs>"));
    expect(defsSection).not.toContain("fill=");
    expect(defsSection).not.toContain("stroke=");

    // Singular parent matrix safely exports without NaN
    const singularSvg = exportFrameToSvg(rig, {
      pose: {
        schemaVersion: "1.0",
        type: "pose",
        name: "Singular",
        rig: "../rig.vstudio.json",
        nodes: { outer_clipped: { scaleX: 0 } },
      },
    });
    expect(singularSvg).not.toContain("NaN");
  });

  it("renders onion-skin ghost layers behind the active frame with sRGB feColorMatrix filters and zero clipPath/filter ID collisions on monkeysee", () => {
    const rigRaw = fs.readFileSync(path.join(monkeyDir, "rig.vstudio.json"), "utf8");
    const idleRaw = fs.readFileSync(
      path.join(monkeyDir, "animations/idle.anim.json"),
      "utf8",
    );
    const rigRes = parseRigJson(rigRaw);
    const idleRes = parseAnimationJson(idleRaw);
    expect(rigRes.ok && idleRes.ok).toBe(true);
    if (!rigRes.ok || !idleRes.ok) return;

    const svg = exportFrameToSvg(rigRes.data, {
      animation: idleRes.data,
      time: 0.6,
      onionSkin: { beforeCount: 2, afterCount: 1, mode: "keyframes", opacity: 0.35 },
    });

    // sRGB feColorMatrix filters emitted
    expect(svg).toContain(
      '<filter id="onion-b2-vstudio-onion-tint" color-interpolation-filters="sRGB">',
    );
    expect(svg).toContain(
      '<filter id="onion-b1-vstudio-onion-tint" color-interpolation-filters="sRGB">',
    );
    expect(svg).toContain(
      '<filter id="onion-a1-vstudio-onion-tint" color-interpolation-filters="sRGB">',
    );
    expect(svg).toContain('<feColorMatrix type="matrix" values="');

    // Ghost groups appear BEFORE the active frame <g id="root">
    const ghostIdx = svg.indexOf('data-onion-skin="before"');
    const activeRootIdx = svg.indexOf('<g id="root"');
    expect(ghostIdx).toBeGreaterThan(-1);
    expect(activeRootIdx).toBeGreaterThan(-1);
    expect(ghostIdx).toBeLessThan(activeRootIdx);

    // Scoped clipPaths for ghosts AND active frame
    expect(svg).toContain(
      'id="onion-b1-vstudio-clip-left_eye_pupil-left_eye_sclera"',
    );
    expect(svg).toContain(
      'id="vstudio-clip-left_eye_pupil-left_eye_sclera"',
    );

    // Zero duplicate id="..." attributes across the entire exported SVG
    const allIds = Array.from(svg.matchAll(/\bid="([^"]+)"/g), (m) => m[1]);
    expect(allIds.length).toBeGreaterThan(10);
    expect(new Set(allIds).size).toBe(allIds.length);
  });

  it("emits deformedPathD across exportFrameToSvg, deformed <clipPath>, composeContactSheetSvg, and onion-skin ghosts", () => {
    const restD = "M 0 100 L 100 100";
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Deformed Export Rig",
      canvas: { width: 200, height: 200, background: "#0f172a" },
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
            name: "B0",
            type: "group",
            visible: true,
            pivot: { x: 0, y: 100 },
            transform: { ...DEFAULT_TRANSFORM },
            children: [
              {
                id: "b1",
                name: "B1",
                type: "group",
                visible: true,
                pivot: { x: 100, y: 100 },
                transform: { ...DEFAULT_TRANSFORM },
                children: [],
              },
            ],
          },
          {
            id: "deformed_ribbon",
            name: "Deformed Ribbon",
            type: "shape",
            visible: true,
            pivot: { x: 50, y: 100 },
            transform: { ...DEFAULT_TRANSFORM },
            geometry: { kind: "path", d: restD },
            style: { fill: "none", stroke: "#38bdf8", strokeWidth: 6 },
            deformer: { type: "curve", boneIds: ["b0", "b1"], falloff: 1.0 },
          },
          {
            id: "clipped_box",
            name: "Clipped Box",
            type: "shape",
            visible: true,
            clipBy: "deformed_ribbon",
            pivot: { x: 50, y: 100 },
            transform: { ...DEFAULT_TRANSFORM },
            geometry: { kind: "rect", x: 0, y: 50, width: 100, height: 100 },
            style: { fill: "#f43f5e", stroke: "none", strokeWidth: 0 },
          },
        ],
      },
    };

    const anim: AnimationDocument = {
      schemaVersion: "1.0",
      type: "animation",
      name: "Wag",
      rig: "rig.vstudio.json",
      duration: 1,
      fps: 10,
      loop: false,
      tracks: [
        {
          nodeId: "b1",
          property: "y",
          keyframes: [
            { time: 0, value: 0 },
            { time: 1, value: 50 },
          ],
        },
      ],
    };

    const evAt1 = evaluateScene(rig, { animation: anim, time: 1 });
    const deformedD = evAt1.nodes.get("deformed_ribbon")?.deformedPathD;
    expect(deformedD).toBeDefined();
    expect(deformedD).not.toBe(restD);

    // 1. Single frame SVG + deformed <clipPath>
    const svg = exportFrameToSvg(rig, { animation: anim, time: 1 });
    expect(svg).toContain(`id="deformed_ribbon"`);
    expect(svg).toContain(`d="${deformedD}"`);
    const clipSection = svg.slice(svg.indexOf("<clipPath"), svg.indexOf("</clipPath>"));
    expect(clipSection).toContain(`d="${deformedD}"`);

    // 2. Contact sheet contains deformed path at t=1
    const sheet = composeContactSheetSvg(
      rig,
      [
        { index: 0, time: 0, animation: anim },
        { index: 1, time: 1, animation: anim },
      ],
      { cols: 2, tileWidth: 160 },
    );
    expect(sheet.svg).toContain(`d="${deformedD}"`);

    // 3. Onion-skin ghost at t=0.5 with before/after includes deformed curves
    const evAt05 = evaluateScene(rig, { animation: anim, time: 0.5 });
    const deformedAt05 = evAt05.nodes.get("deformed_ribbon")?.deformedPathD;
    const onionSvg = exportFrameToSvg(rig, {
      animation: anim,
      time: 0.5,
      onionSkin: { beforeCount: 1, afterCount: 1, mode: "keyframes", opacity: 0.35 },
    });
    expect(onionSvg).toContain(`d="${deformedAt05}"`);
    expect(onionSvg).toContain(`d="${deformedD}"`);
  });
});


