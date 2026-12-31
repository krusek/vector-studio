import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type { RenderJsonOutput } from "../../src/cli/types";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const BIN_PATH = path.join(REPO_ROOT, "bin/vstudio.mjs");
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngDimensions(buf: Buffer): { width: number; height: number } {
  expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
  // IHDR chunk starts at byte 8 (4 len + 4 'IHDR' + 4 width + 4 height)
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

async function runBin(
  args: string[],
  cwd = REPO_ROOT,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync("node", [BIN_PATH, ...args], {
      cwd,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      exitCode: typeof e.code === "number" ? e.code : 1,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? "",
    };
  }
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "vstudio-render-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("vstudio render (integration)", () => {
  it("renders standalone PNG and SVG frames with auto-created parent directories", async () => {
    const dir = await makeTempDir();
    const pngOut = path.join(dir, "nested/dir/pip.png");
    const svgOut = path.join(dir, "nested/svg/pip.svg");

    const pngRes = await runBin([
      "render",
      "characters/starter-mascot/rig.vstudio.json",
      "--out",
      pngOut,
      "--json",
    ]);
    expect(pngRes.exitCode).toBe(0);
    expect(pngRes.stderr).toBe("");
    const pngJson = JSON.parse(pngRes.stdout) as RenderJsonOutput;
    expect(pngJson.command).toBe("render");
    expect(pngJson.ok).toBe(true);
    expect(pngJson.kind).toBe("rig");
    expect(pngJson.mode).toBe("single");
    expect(pngJson.format).toBe("png");
    expect(pngJson.outputs).toHaveLength(1);
    expect(pngJson.outputs[0].width).toBe(500);
    expect(pngJson.outputs[0].height).toBe(500);

    const pngBuf = await readFile(pngOut);
    expect(readPngDimensions(pngBuf)).toEqual({ width: 500, height: 500 });

    const svgRes = await runBin([
      "render",
      "characters/starter-mascot/poses/wave-high.pose.json",
      "--out",
      svgOut,
      "--background",
      "transparent",
      "--show-pivots",
      "--json",
    ]);
    expect(svgRes.exitCode).toBe(0);
    expect(svgRes.stderr).toBe("");
    const svgJson = JSON.parse(svgRes.stdout) as RenderJsonOutput;
    expect(svgJson.ok).toBe(true);
    expect(svgJson.kind).toBe("pose");
    expect(svgJson.format).toBe("svg");
    expect(svgJson.showPivots).toBe(true);
    expect(svgJson.background).toBe("transparent");

    const svgText = await readFile(svgOut, "utf8");
    expect(svgText).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svgText).not.toContain('<rect width="500" height="500"');
    expect(svgText).toContain('id="__vstudio_pivots__"');
  });

  it("supports --scale and --width sizing for PNG and rejects combining both", async () => {
    const dir = await makeTempDir();
    const scaledOut = path.join(dir, "scaled.png");
    const widthOut = path.join(dir, "width.png");

    const scaleRes = await runBin([
      "render",
      "characters/starter-mascot/rig.vstudio.json",
      "--scale",
      "0.5",
      "--out",
      scaledOut,
      "--json",
    ]);
    expect(scaleRes.exitCode).toBe(0);
    expect(readPngDimensions(await readFile(scaledOut))).toEqual({
      width: 250,
      height: 250,
    });

    const widthRes = await runBin([
      "render",
      "characters/starter-mascot/rig.vstudio.json",
      "--width",
      "300",
      "--out",
      widthOut,
      "--json",
    ]);
    expect(widthRes.exitCode).toBe(0);
    expect(readPngDimensions(await readFile(widthOut))).toEqual({
      width: 300,
      height: 300,
    });

    const conflictRes = await runBin([
      "render",
      "characters/starter-mascot/rig.vstudio.json",
      "--scale",
      "2",
      "--width",
      "300",
      "--out",
      path.join(dir, "bad.png"),
    ]);
    expect(conflictRes.exitCode).toBe(2);
    expect(conflictRes.stdout).toBe("");
  });

  it("renders contact sheets for wave.anim.json and jump-cheer.anim.json in under 2s", async () => {
    const dir = await makeTempDir();
    const waveSheet = path.join(dir, "wave-sheet.png");
    const jumpSheet = path.join(dir, "jump-sheet.png");

    const startWave = performance.now();
    const waveRes = await runBin([
      "render",
      "characters/starter-mascot/animations/wave.anim.json",
      "--frames",
      "6",
      "--contact-sheet",
      "--cols",
      "3",
      "--show-pivots",
      "--out",
      waveSheet,
      "--json",
    ]);
    const waveMs = performance.now() - startWave;

    expect(waveRes.exitCode).toBe(0);
    expect(waveRes.stderr).toBe("");
    expect(waveMs).toBeLessThan(2000);
    const waveJson = JSON.parse(waveRes.stdout) as RenderJsonOutput;
    expect(waveJson.mode).toBe("contact-sheet");
    expect(waveJson.contactSheet).toEqual({
      cols: 3,
      rows: 2,
      tileWidth: 320,
      tileHeight: 320,
      frameCount: 6,
    });
    expect(readPngDimensions(await readFile(waveSheet))).toEqual({
      width: 16 * 2 + 3 * 320 + 2 * 12,
      height: 16 * 2 + 2 * (320 + 28) + 12,
    });

    const startJump = performance.now();
    const jumpRes = await runBin([
      "render",
      "characters/monkeysee/animations/jump-cheer.anim.json",
      "--contact-sheet",
      "--out",
      jumpSheet,
      "--json",
    ]);
    const jumpMs = performance.now() - startJump;

    expect(jumpRes.exitCode).toBe(0);
    expect(jumpMs).toBeLessThan(2000);
    const jumpJson = JSON.parse(jumpRes.stdout) as RenderJsonOutput;
    expect(jumpJson.contactSheet?.frameCount).toBe(8);
    expect(jumpJson.contactSheet?.cols).toBe(4);
    expect(jumpJson.contactSheet?.rows).toBe(2);
    expect(readPngDimensions(await readFile(jumpSheet))).toEqual({
      width: 16 * 2 + 4 * 320 + 3 * 12,
      height: 16 * 2 + 2 * (320 + 28) + 12,
    });
  });

  it("supports multi-frame directory and %d pattern outputs, and rejects plain single filename", async () => {
    const dir = await makeTempDir();
    const seqDir = path.join(dir, "frames");
    const seqRes = await runBin([
      "render",
      "characters/starter-mascot/animations/wave.anim.json",
      "--times",
      "0,0.5,1.0",
      "--out",
      seqDir,
      "--json",
    ]);
    expect(seqRes.exitCode).toBe(0);
    const seqJson = JSON.parse(seqRes.stdout) as RenderJsonOutput;
    expect(seqJson.mode).toBe("sequence");
    expect(seqJson.outputs).toHaveLength(3);
    expect(seqJson.outputs[0].path.endsWith("frame-000.png")).toBe(true);
    expect(seqJson.outputs[2].path.endsWith("frame-002.png")).toBe(true);

    const patternOut = path.join(dir, "shot-%02d.svg");
    const patRes = await runBin([
      "render",
      "characters/starter-mascot/animations/wave.anim.json",
      "--frames",
      "2",
      "--format",
      "svg",
      "--out",
      patternOut,
      "--json",
    ]);
    expect(patRes.exitCode).toBe(0);
    const patJson = JSON.parse(patRes.stdout) as RenderJsonOutput;
    expect(patJson.outputs).toHaveLength(2);
    expect(patJson.outputs[0].path.endsWith("shot-00.svg")).toBe(true);
    expect(patJson.outputs[1].path.endsWith("shot-01.svg")).toBe(true);

    const plainFileRes = await runBin([
      "render",
      "characters/starter-mascot/animations/wave.anim.json",
      "--frames",
      "3",
      "--out",
      path.join(dir, "single.png"),
    ]);
    expect(plainFileRes.exitCode).toBe(2);
    expect(plainFileRes.stdout).toBe("");
    expect(plainFileRes.stderr).toContain("--contact-sheet");
  });

  it("emits TIME_BEYOND_DURATION warning when --time exceeds animation duration", async () => {
    const dir = await makeTempDir();
    const out = path.join(dir, "beyond.png");
    const res = await runBin([
      "render",
      "characters/starter-mascot/animations/wave.anim.json",
      "--time",
      "99",
      "--out",
      out,
      "--json",
    ]);
    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe("");
    const parsed = JSON.parse(res.stdout) as RenderJsonOutput;
    expect(parsed.warnings.some((w) => w.code === "TIME_BEYOND_DURATION")).toBe(
      true,
    );
  });

  it("returns exit 1 on broken rig reference and exit 2 on invalid flag combinations", async () => {
    const dir = await makeTempDir();
    const brokenPose = path.join(dir, "broken.pose.json");
    await writeFile(
      brokenPose,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "pose",
        name: "Broken",
        rig: "./does-not-exist.vstudio.json",
        nodes: {},
      }),
    );

    const brokenRes = await runBin([
      "render",
      brokenPose,
      "--out",
      path.join(dir, "broken.png"),
      "--json",
    ]);
    expect(brokenRes.exitCode).toBe(1);
    expect(brokenRes.stderr).toBe("");
    const brokenJson = JSON.parse(brokenRes.stdout) as RenderJsonOutput;
    expect(brokenJson.ok).toBe(false);
    expect(brokenJson.error).toContain("Referenced rig not found");

    // Animation-only flag on rig -> exit 2
    const rigAnimFlag = await runBin([
      "render",
      "characters/starter-mascot/rig.vstudio.json",
      "--time",
      "0.5",
      "--out",
      path.join(dir, "bad.png"),
    ]);
    expect(rigAnimFlag.exitCode).toBe(2);

    // --format svg --contact-sheet -> exit 2
    const svgSheet = await runBin([
      "render",
      "characters/starter-mascot/animations/wave.anim.json",
      "--format",
      "svg",
      "--contact-sheet",
      "--out",
      path.join(dir, "bad.svg"),
    ]);
    expect(svgSheet.exitCode).toBe(2);
  });

  it("renders active variant per timestamp and excludes inactive variant sub-groups from --show-pivots", async () => {
    const dir = await makeTempDir();
    const t0Svg = path.join(dir, "t0.svg");
    const tHappySvg = path.join(dir, "tHappy.svg");

    const r0 = await runBin([
      "render",
      "characters/starter-mascot/animations/wave.anim.json",
      "--time",
      "0",
      "--show-pivots",
      "--pivot-labels",
      "--out",
      t0Svg,
      "--json",
    ]);
    expect(r0.exitCode).toBe(0);
    const svg0 = await readFile(t0Svg, "utf8");
    expect(svg0).toContain('id="left_eye"');
    expect(svg0).not.toContain('id="left_eye_happy"');
    expect(svg0).toContain('data-pivot-node="eyes_neutral"');
    expect(svg0).not.toContain('data-pivot-node="eyes_happy"');

    const rHappy = await runBin([
      "render",
      "characters/starter-mascot/animations/wave.anim.json",
      "--time",
      "0.5",
      "--show-pivots",
      "--pivot-labels",
      "--out",
      tHappySvg,
      "--json",
    ]);
    expect(rHappy.exitCode).toBe(0);
    const svgHappy = await readFile(tHappySvg, "utf8");
    expect(svgHappy).toContain('id="left_eye_happy"');
    expect(svgHappy).not.toContain('id="left_eye"');
    expect(svgHappy).toContain('id="mouth_open_cavity"');
    expect(svgHappy).toContain('data-pivot-node="eyes_happy"');
    expect(svgHappy).not.toContain('data-pivot-node="eyes_neutral"');
  });

  it("renders MonkeySee clipped pupils and Z-nudged tail cleanly to SVG, PNG, and contact sheets", async () => {
    const dir = await makeTempDir();
    const idleSvgPath = path.join(dir, "idle-glance.svg");
    const idleSheetPath = path.join(dir, "idle-sheet.png");
    const jumpEarlySvgPath = path.join(dir, "jump-t0.svg");
    const jumpMidSvgPath = path.join(dir, "jump-t06.svg");

    // 1. MonkeySee idle at t=0.6s (glancing right) -> SVG contains <defs><clipPath> for left/right pupils
    const rIdleSvg = await runBin([
      "render",
      "characters/monkeysee/animations/idle.anim.json",
      "--time",
      "0.6",
      "--out",
      idleSvgPath,
      "--json",
    ]);
    expect(rIdleSvg.exitCode).toBe(0);
    const idleSvg = await readFile(idleSvgPath, "utf8");
    expect(idleSvg).toContain("<defs>");
    expect(idleSvg).toContain('id="vstudio-clip-left_eye_pupil-left_eye_sclera"');
    expect(idleSvg).toContain('id="vstudio-clip-right_eye_pupil-right_eye_sclera"');
    expect(idleSvg).toContain('clip-path="url(#vstudio-clip-left_eye_pupil-left_eye_sclera)"');

    // 2. Contact sheet PNG for idle.anim.json rasterizes cleanly via @resvg/resvg-js
    const rIdleSheet = await runBin([
      "render",
      "characters/monkeysee/animations/idle.anim.json",
      "--contact-sheet",
      "--frames",
      "4",
      "--cols",
      "2",
      "--out",
      idleSheetPath,
      "--json",
    ]);
    expect(rIdleSheet.exitCode).toBe(0);
    const sheetOut = JSON.parse(rIdleSheet.stdout) as RenderJsonOutput;
    expect(sheetOut.ok).toBe(true);
    expect(sheetOut.outputs[0].bytes).toBeGreaterThan(1000);

    // 3. Jump-cheer Z-nudging: tail_base renders BEFORE torso at t=0, and AFTER torso at t=0.6
    const rJump0 = await runBin([
      "render",
      "characters/monkeysee/animations/jump-cheer.anim.json",
      "--time",
      "0",
      "--out",
      jumpEarlySvgPath,
      "--json",
    ]);
    expect(rJump0.exitCode).toBe(0);
    const jump0Svg = await readFile(jumpEarlySvgPath, "utf8");
    expect(jump0Svg.indexOf('id="tail_base"')).toBeLessThan(
      jump0Svg.indexOf('id="torso"'),
    );

    const rJumpMid = await runBin([
      "render",
      "characters/monkeysee/animations/jump-cheer.anim.json",
      "--time",
      "0.6",
      "--out",
      jumpMidSvgPath,
      "--json",
    ]);
    expect(rJumpMid.exitCode).toBe(0);
    const jumpMidSvg = await readFile(jumpMidSvgPath, "utf8");
    expect(jumpMidSvg.indexOf('id="tail_base"')).toBeGreaterThan(
      jumpMidSvg.indexOf('id="torso"'),
    );
  });

  it("renders animation SVG, PNG, and contact sheet with --onion-skin and rejects --onion-* on rig/pose (exit 2)", async () => {
    const dir = await makeTempDir();
    const onionSvgPath = path.join(dir, "jump-onion.svg");
    const plainPngPath = path.join(dir, "jump-plain.png");
    const onionPngPath = path.join(dir, "jump-onion.png");
    const sheetPngPath = path.join(dir, "jump-sheet-onion.png");

    // 1. SVG with --onion-skin
    const rSvg = await runBin([
      "render",
      "characters/monkeysee/animations/jump-cheer.anim.json",
      "--time",
      "0.5",
      "--onion-skin",
      "--onion-before",
      "2",
      "--onion-after",
      "1",
      "--out",
      onionSvgPath,
      "--json",
    ]);
    expect(rSvg.exitCode).toBe(0);
    const svgJson = JSON.parse(rSvg.stdout) as RenderJsonOutput;
    expect(svgJson.ok).toBe(true);
    expect(svgJson.onionSkin).toEqual({
      beforeCount: 2,
      afterCount: 1,
      mode: "keyframes",
      opacity: 0.35,
      beforeTint: "#3b82f6",
      afterTint: "#22c55e",
    });

    const svgText = await readFile(onionSvgPath, "utf8");
    expect(svgText).toContain('color-interpolation-filters="sRGB"');
    expect(svgText).toContain('data-onion-skin="before"');
    expect(svgText).toContain('data-onion-skin="after"');

    // 2. PNG with --onion-skin rasterizes cleanly via @resvg/resvg-js and differs from plain PNG
    const rPlainPng = await runBin([
      "render",
      "characters/monkeysee/animations/jump-cheer.anim.json",
      "--time",
      "0.5",
      "--out",
      plainPngPath,
      "--json",
    ]);
    expect(rPlainPng.exitCode).toBe(0);

    const rOnionPng = await runBin([
      "render",
      "characters/monkeysee/animations/jump-cheer.anim.json",
      "--time",
      "0.5",
      "--onion-skin",
      "--out",
      onionPngPath,
      "--json",
    ]);
    expect(rOnionPng.exitCode).toBe(0);
    const plainBuf = await readFile(plainPngPath);
    const onionBuf = await readFile(onionPngPath);
    expect(readPngDimensions(onionBuf)).toEqual({ width: 500, height: 500 });
    expect(onionBuf.equals(plainBuf)).toBe(false);

    // 3. Contact sheet with --onion-skin
    const rSheet = await runBin([
      "render",
      "characters/monkeysee/animations/jump-cheer.anim.json",
      "--contact-sheet",
      "--frames",
      "4",
      "--cols",
      "2",
      "--onion-before",
      "1",
      "--onion-after",
      "1",
      "--out",
      sheetPngPath,
      "--json",
    ]);
    expect(rSheet.exitCode).toBe(0);
    const sheetJson = JSON.parse(rSheet.stdout) as RenderJsonOutput;
    expect(sheetJson.onionSkin?.beforeCount).toBe(1);
    expect(sheetJson.onionSkin?.afterCount).toBe(1);
    expect(sheetJson.outputs[0].bytes).toBeGreaterThan(1000);

    // 4. Reject --onion-* on rig and pose targets (exit 2)
    const rRigErr = await runBin([
      "render",
      "characters/monkeysee/rig.vstudio.json",
      "--onion-skin",
      "--out",
      path.join(dir, "bad-rig.png"),
    ]);
    expect(rRigErr.exitCode).toBe(2);

    const rPoseErr = await runBin([
      "render",
      "characters/monkeysee/poses/cheer.pose.json",
      "--onion-before",
      "1",
      "--out",
      path.join(dir, "bad-pose.png"),
    ]);
    expect(rPoseErr.exitCode).toBe(2);
  });

  it("renders IK-solved and curve-deformed rigs consistently across SVG, PNG, contact sheet, and onion skin", async () => {
    const dir = await makeTempDir();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const animPath = path.join(dir, "reach.anim.json");
    const restD = "M 100 100 L 100 200";

    await writeFile(
      rigPath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "DeformRenderRig",
        canvas: { width: 300, height: 300, background: "#0f172a" },
        root: {
          id: "root",
          name: "Root",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [
            {
              id: "upper",
              name: "Upper",
              type: "group",
              visible: true,
              pivot: { x: 100, y: 100 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [
                {
                  id: "lower",
                  name: "Lower",
                  type: "group",
                  visible: true,
                  pivot: { x: 100, y: 150 },
                  transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                  children: [
                    {
                      id: "hand",
                      name: "Hand",
                      type: "group",
                      visible: true,
                      pivot: { x: 100, y: 200 },
                      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                      children: [],
                    },
                  ],
                },
              ],
            },
            {
              id: "sleeve",
              name: "Sleeve",
              type: "shape",
              visible: true,
              pivot: { x: 100, y: 150 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              geometry: { kind: "path", d: restD },
              style: { fill: "none", stroke: "#38bdf8", strokeWidth: 8, strokeLinecap: "round" },
              deformer: { type: "curve", boneIds: ["upper", "lower", "hand"], falloff: 1.0 },
            },
          ],
        },
        ikChains: [
          {
            id: "arm_ik",
            name: "Arm IK",
            upperId: "upper",
            lowerId: "lower",
            effectorId: "hand",
            bendDirection: 1,
            enabled: true,
          },
        ],
      }),
    );

    await writeFile(
      animPath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "animation",
        name: "Reach",
        rig: "./rig.vstudio.json",
        duration: 1,
        fps: 10,
        loop: false,
        tracks: [],
      }),
    );

    // Solve IK at t=0 and t=1 via CLI patch
    expect(
      (
        await runBin([
          "patch",
          animPath,
          "--solve-ik",
          "arm_ik=100,200",
          "--time",
          "0",
          "--solve-ik",
          "arm_ik=170,150",
          "--time",
          "1",
        ])
      ).exitCode,
    ).toBe(0);

    const svgPath = path.join(dir, "frame1.svg");
    const pngPath = path.join(dir, "frame1.png");
    const sheetPath = path.join(dir, "sheet.png");
    const onionSvgPath = path.join(dir, "onion.svg");

    expect(
      (await runBin(["render", animPath, "--time", "1", "--out", svgPath])).exitCode,
    ).toBe(0);
    const svgText = await readFile(svgPath, "utf8");
    expect(svgText).toContain('id="sleeve"');
    expect(svgText).not.toContain(`d="${restD}"`);

    expect(
      (await runBin(["render", animPath, "--time", "1", "--out", pngPath])).exitCode,
    ).toBe(0);
    const pngBuf = await readFile(pngPath);
    expect(readPngDimensions(pngBuf)).toEqual({ width: 300, height: 300 });

    expect(
      (
        await runBin([
          "render",
          animPath,
          "--contact-sheet",
          "--frames",
          "3",
          "--cols",
          "3",
          "--out",
          sheetPath,
        ])
      ).exitCode,
    ).toBe(0);
    expect((await readFile(sheetPath)).length).toBeGreaterThan(500);

    expect(
      (
        await runBin([
          "render",
          animPath,
          "--time",
          "0.5",
          "--onion-skin",
          "--out",
          onionSvgPath,
        ])
      ).exitCode,
    ).toBe(0);
    const onionText = await readFile(onionSvgPath, "utf8");
    expect(onionText).toContain('data-onion-skin="before"');
    expect(onionText).toContain('data-onion-skin="after"');
  });
});

