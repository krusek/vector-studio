import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type { ValidateJsonOutput } from "../../src/cli/types";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const BIN_PATH = path.join(REPO_ROOT, "bin/vstudio.mjs");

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
  const dir = await mkdtemp(path.join(tmpdir(), "vstudio-validate-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("vstudio validate (integration)", () => {
  it("validates characters/starter-mascot and characters/monkeysee cleanly", async () => {
    const mascot = await runBin([
      "validate",
      "characters/starter-mascot",
      "--json",
    ]);
    expect(mascot.exitCode).toBe(0);
    expect(mascot.stderr).toBe("");
    const parsedMascot = JSON.parse(mascot.stdout) as ValidateJsonOutput;
    expect(parsedMascot.command).toBe("validate");
    expect(parsedMascot.ok).toBe(true);
    expect(parsedMascot.summary.filesChecked).toBeGreaterThanOrEqual(2);
    expect(parsedMascot.summary.errors).toBe(0);

    const monkey = await runBin(["validate", "characters/monkeysee", "--json"]);
    expect(monkey.exitCode).toBe(0);
    expect(monkey.stderr).toBe("");
    const parsedMonkey = JSON.parse(monkey.stdout) as ValidateJsonOutput;
    expect(parsedMonkey.ok).toBe(true);
    expect(parsedMonkey.summary.errors).toBe(0);
  });

  it("validates the entire characters/ workspace in under 1s", async () => {
    const start = performance.now();
    const res = await runBin(["validate", "characters/", "--json"]);
    const elapsedMs = performance.now() - start;

    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe("");
    expect(elapsedMs).toBeLessThan(1000);
    const parsed = JSON.parse(res.stdout) as ValidateJsonOutput;
    expect(parsed.ok).toBe(true);
    expect(parsed.summary.filesChecked).toBeGreaterThanOrEqual(3);
  });

  it("reports INVALID_JSON, SCHEMA_ERROR, and DUPLICATE_NODE_ID with exit 1", async () => {
    const dir = await makeTempDir();

    const badJsonPath = path.join(dir, "bad.vstudio.json");
    await writeFile(badJsonPath, "{ not valid json");
    const badJsonRes = await runBin(["validate", badJsonPath, "--json"]);
    expect(badJsonRes.exitCode).toBe(1);
    expect(badJsonRes.stderr).toBe("");
    const badJsonOut = JSON.parse(badJsonRes.stdout) as ValidateJsonOutput;
    expect(badJsonOut.ok).toBe(false);
    expect(badJsonOut.files[0].diagnostics[0].code).toBe("INVALID_JSON");

    const dupRigPath = path.join(dir, "dup.vstudio.json");
    await writeFile(
      dupRigPath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "DupRig",
        canvas: { width: 100, height: 100, background: "transparent" },
        root: {
          id: "root",
          name: "Root",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [
            {
              id: "dup_id",
              name: "One",
              type: "group",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [],
            },
            {
              id: "dup_id",
              name: "Two",
              type: "group",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [],
            },
          ],
        },
      }),
    );
    const dupRes = await runBin(["validate", dupRigPath, "--json"]);
    expect(dupRes.exitCode).toBe(1);
    expect(dupRes.stderr).toBe("");
    const dupOut = JSON.parse(dupRes.stdout) as ValidateJsonOutput;
    expect(dupOut.files[0].diagnostics[0].code).toBe("DUPLICATE_NODE_ID");

    const badSchemaPath = path.join(dir, "schema.pose.json");
    await writeFile(
      badSchemaPath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "pose",
        name: "",
        rig: "./rig.vstudio.json",
        nodes: {},
      }),
    );
    const schemaRes = await runBin(["validate", badSchemaPath, "--json"]);
    expect(schemaRes.exitCode).toBe(1);
    const schemaOut = JSON.parse(schemaRes.stdout) as ValidateJsonOutput;
    expect(schemaOut.files[0].diagnostics[0].code).toBe("SCHEMA_ERROR");
  });

  it("reports RIG_NOT_FOUND for broken relative rig reference with exit 1", async () => {
    const dir = await makeTempDir();
    const posePath = path.join(dir, "broken.pose.json");
    await writeFile(
      posePath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "pose",
        name: "Broken",
        rig: "./does-not-exist.vstudio.json",
        nodes: {},
      }),
    );

    const res = await runBin(["validate", posePath, "--json"]);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toBe("");
    const parsed = JSON.parse(res.stdout) as ValidateJsonOutput;
    expect(parsed.ok).toBe(false);
    expect(parsed.files[0].diagnostics[0].code).toBe("RIG_NOT_FOUND");
  });

  it("warns on orphaned nodeId with exit 0 by default and fails with exit 1 under --strict", async () => {
    const dir = await makeTempDir();
    const rigPath = path.join(dir, "rig.vstudio.json");
    await writeFile(
      rigPath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "Mini",
        canvas: { width: 100, height: 100, background: "transparent" },
        root: {
          id: "root",
          name: "Root",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [],
        },
      }),
    );

    const posePath = path.join(dir, "orphan.pose.json");
    await writeFile(
      posePath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "pose",
        name: "OrphanPose",
        rig: "./rig.vstudio.json",
        nodes: { ghost_arm: { rotation: 25 } },
      }),
    );

    const defaultRes = await runBin(["validate", posePath, "--json"]);
    expect(defaultRes.exitCode).toBe(0);
    expect(defaultRes.stderr).toBe("");
    const defaultOut = JSON.parse(defaultRes.stdout) as ValidateJsonOutput;
    expect(defaultOut.ok).toBe(true);
    expect(defaultOut.summary.warnings).toBe(1);
    expect(defaultOut.files[0].diagnostics[0].code).toBe("ORPHANED_NODE");

    const strictRes = await runBin([
      "validate",
      posePath,
      "--strict",
      "--json",
    ]);
    expect(strictRes.exitCode).toBe(1);
    expect(strictRes.stderr).toBe("");
    const strictOut = JSON.parse(strictRes.stdout) as ValidateJsonOutput;
    expect(strictOut.ok).toBe(false);
    expect(strictOut.strict).toBe(true);
  });

  it("exits 2 on empty directory with empty stdout under --json", async () => {
    const dir = await makeTempDir();
    const res = await runBin(["validate", dir, "--json"]);
    expect(res.exitCode).toBe(2);
    expect(res.stdout).toBe("");
    expect(res.stderr).toMatch(/No Vector Studio files found/);
  });

  it("reports EMPTY_SLOT, INVALID_SLOT_TARGET, and ORPHANED_VARIANT warnings and fails under --strict", async () => {
    const dir = await makeTempDir();
    const rigPath = path.join(dir, "rig.vstudio.json");
    await writeFile(
      rigPath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "SlotRig",
        canvas: { width: 100, height: 100, background: "transparent" },
        root: {
          id: "root",
          name: "Root",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [
            {
              id: "eyes",
              name: "Eyes",
              type: "group",
              slot: true,
              activeVariant: "eyes_a",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [
                {
                  id: "eyes_a",
                  name: "A",
                  type: "shape",
                  visible: true,
                  pivot: { x: 0, y: 0 },
                  transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                  geometry: { kind: "circle", cx: 0, cy: 0, r: 5 },
                  style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
                },
              ],
            },
            {
              id: "empty_slot",
              name: "Empty Slot",
              type: "group",
              slot: true,
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [],
            },
          ],
        },
      }),
    );

    const posePath = path.join(dir, "bad.pose.json");
    await writeFile(
      posePath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "pose",
        name: "BadPose",
        rig: "./rig.vstudio.json",
        nodes: {
          root: { variant: "eyes" },
          eyes: { variant: "eyes_missing" },
        },
      }),
    );

    const animPath = path.join(dir, "bad.anim.json");
    await writeFile(
      animPath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "animation",
        name: "BadAnim",
        rig: "./rig.vstudio.json",
        duration: 1,
        fps: 24,
        loop: false,
        tracks: [
          {
            nodeId: "root",
            property: "variant",
            keyframes: [{ time: 0, value: "eyes" }],
          },
          {
            nodeId: "eyes",
            property: "variant",
            keyframes: [{ time: 0, value: "eyes_missing" }],
          },
        ],
      }),
    );

    const defaultRes = await runBin(["validate", dir, "--json"]);
    expect(defaultRes.exitCode).toBe(0);
    const defaultOut = JSON.parse(defaultRes.stdout) as ValidateJsonOutput;
    const allCodes = defaultOut.files.flatMap((f) => f.diagnostics.map((d) => d.code));
    expect(allCodes).toContain("EMPTY_SLOT");
    expect(allCodes).toContain("INVALID_SLOT_TARGET");
    expect(allCodes).toContain("ORPHANED_VARIANT");

    const strictRes = await runBin(["validate", dir, "--strict", "--json"]);
    expect(strictRes.exitCode).toBe(1);
    const strictOut = JSON.parse(strictRes.stdout) as ValidateJsonOutput;
    expect(strictOut.ok).toBe(false);
  });

  it("reports INVALID_CLIP_TARGET, CLIP_CYCLE, DEGENERATE_CLIP_SHAPE, and INACTIVE_CLIP_TARGET cleanly (including --strict)", async () => {
    const dir = await makeTempDir();

    // 1. INVALID_CLIP_TARGET (missing target + group target) and CLIP_CYCLE (self + descendant)
    const badClipRig = path.join(dir, "bad-clip.vstudio.json");
    await writeFile(
      badClipRig,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "BadClip",
        canvas: { width: 100, height: 100, background: "transparent" },
        root: {
          id: "root",
          name: "Root",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [
            {
              id: "g_cycle",
              name: "Cycle Group",
              type: "group",
              visible: true,
              clipBy: "s_child",
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [
                {
                  id: "s_child",
                  name: "Child Shape",
                  type: "shape",
                  visible: true,
                  clipBy: "missing_shape",
                  pivot: { x: 0, y: 0 },
                  transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                  geometry: { kind: "circle", cx: 10, cy: 10, r: 5 },
                  style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
                },
              ],
            },
          ],
        },
      }),
    );

    const errRes = await runBin(["validate", badClipRig, "--json"]);
    expect(errRes.exitCode).toBe(1);
    const errOut = JSON.parse(errRes.stdout) as ValidateJsonOutput;
    const errCodes = errOut.files[0].diagnostics.map((d) => d.code);
    expect(errCodes).toContain("CLIP_CYCLE");
    expect(errCodes).toContain("INVALID_CLIP_TARGET");

    // 2. DEGENERATE_CLIP_SHAPE (line) & INACTIVE_CLIP_TARGET (swap slot) warnings -> exit 0 default, exit 1 --strict
    const warnDir = await makeTempDir();
    const warnRig = path.join(warnDir, "rig.vstudio.json");
    await writeFile(
      warnRig,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "WarnClip",
        canvas: { width: 100, height: 100, background: "transparent" },
        root: {
          id: "root",
          name: "Root",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [
            {
              id: "line_mask",
              name: "Line Mask",
              type: "shape",
              visible: false,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              geometry: { kind: "line", x1: 0, y1: 0, x2: 50, y2: 50 },
              style: { fill: "none", stroke: "#fff", strokeWidth: 2 },
            },
            {
              id: "clipped_by_line",
              name: "Clipped By Line",
              type: "shape",
              visible: true,
              clipBy: "line_mask",
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              geometry: { kind: "rect", x: 0, y: 0, width: 20, height: 20 },
              style: { fill: "#f00", stroke: "none", strokeWidth: 0 },
            },
            {
              id: "slot_a",
              name: "Slot",
              type: "group",
              slot: true,
              activeVariant: "v1",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [
                {
                  id: "v1",
                  name: "V1",
                  type: "shape",
                  visible: true,
                  pivot: { x: 0, y: 0 },
                  transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                  geometry: { kind: "circle", cx: 10, cy: 10, r: 5 },
                  style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
                },
                {
                  id: "v2",
                  name: "V2",
                  type: "shape",
                  visible: true,
                  pivot: { x: 0, y: 0 },
                  transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                  geometry: { kind: "circle", cx: 10, cy: 10, r: 5 },
                  style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
                },
              ],
            },
            {
              id: "clipped_by_v2",
              name: "Clipped By V2",
              type: "shape",
              visible: true,
              clipBy: "v2",
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              geometry: { kind: "rect", x: 0, y: 0, width: 10, height: 10 },
              style: { fill: "#0f0", stroke: "none", strokeWidth: 0 },
            },
          ],
        },
      }),
    );

    const warnDefault = await runBin(["validate", warnRig, "--json"]);
    expect(warnDefault.exitCode).toBe(0);
    const warnOut = JSON.parse(warnDefault.stdout) as ValidateJsonOutput;
    const warnCodes = warnOut.files[0].diagnostics.map((d) => d.code);
    expect(warnCodes).toContain("DEGENERATE_CLIP_SHAPE");
    expect(warnCodes).toContain("INACTIVE_CLIP_TARGET");

    const warnStrict = await runBin(["validate", warnRig, "--strict", "--json"]);
    expect(warnStrict.exitCode).toBe(1);
    const warnStrictOut = JSON.parse(warnStrict.stdout) as ValidateJsonOutput;
    expect(warnStrictOut.ok).toBe(false);
  });

  it("reports all 9 IK, rotation-limit, and curve-deformer diagnostic codes and validates bundled characters strictly", async () => {
    const dir = await makeTempDir();

    // 1. All 7 schema errors in one rig
    const errRig = path.join(dir, "bad-ik-deform.vstudio.json");
    await writeFile(
      errRig,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "BadIkDeform",
        canvas: { width: 200, height: 200, background: "transparent" },
        root: {
          id: "root",
          name: "Root",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [
            {
              id: "g_upper",
              name: "Upper",
              type: "group",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              constraints: { rotation: { min: 100, max: 10 } },
              children: [
                {
                  id: "g_lower",
                  name: "Lower",
                  type: "group",
                  visible: true,
                  pivot: { x: 0, y: 50 },
                  transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                  children: [
                    {
                      id: "g_hand",
                      name: "Hand",
                      type: "group",
                      visible: true,
                      pivot: { x: 0, y: 100 },
                      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                      children: [],
                    },
                  ],
                },
              ],
            },
            {
              id: "bad_rect_deform",
              name: "Rect",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              geometry: { kind: "rect", x: 0, y: 0, width: 10, height: 10 },
              style: { fill: "#fff", stroke: "none", strokeWidth: 0 },
              deformer: { type: "curve", boneIds: ["g_upper"], falloff: -1 },
            },
            {
              id: "bad_path_deform",
              name: "Bad Path",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              geometry: { kind: "path", d: "NOT_VALID_D" },
              style: { fill: "none", stroke: "#000", strokeWidth: 2 },
              deformer: { type: "curve", boneIds: ["g_upper", "g_lower"] },
            },
          ],
        },
        ikChains: [
          {
            id: "dup_ik",
            name: "IK 1",
            upperId: "g_upper",
            lowerId: "g_lower",
            effectorId: "g_hand",
            bendDirection: 1,
          },
          {
            id: "dup_ik",
            name: "IK 2",
            upperId: "g_upper",
            lowerId: "g_hand",
            effectorId: "g_lower",
            bendDirection: 1,
          },
        ],
      }),
    );

    const errRes = await runBin(["validate", errRig, "--json"]);
    expect(errRes.exitCode).toBe(1);
    const errOut = JSON.parse(errRes.stdout) as ValidateJsonOutput;
    const errCodes = errOut.files[0].diagnostics.map((d) => d.code);
    expect(errCodes).toContain("INVALID_ROTATION_LIMIT");
    expect(errCodes).toContain("DUPLICATE_IK_CHAIN_ID");
    expect(errCodes).toContain("INVALID_IK_CHAIN");
    expect(errCodes).toContain("INVALID_DEFORMER_TARGET");
    expect(errCodes).toContain("INVALID_DEFORMER_BONE");
    expect(errCodes).toContain("INVALID_DEFORMER_FALLOFF");
    expect(errCodes).toContain("INVALID_PATH_DATA");

    // 2. DEGENERATE_IK_BONE & INACTIVE_DEFORMER_BONE warnings -> exit 0 default, exit 1 --strict
    const warnRig = path.join(dir, "warn-ik-deform.vstudio.json");
    await writeFile(
      warnRig,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "WarnIkDeform",
        canvas: { width: 200, height: 200, background: "transparent" },
        root: {
          id: "root",
          name: "Root",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [
            {
              id: "g_upper",
              name: "Upper",
              type: "group",
              visible: true,
              pivot: { x: 50, y: 50 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [
                {
                  id: "g_lower",
                  name: "Lower",
                  type: "group",
                  visible: true,
                  pivot: { x: 50, y: 50 }, // zero-length upper bone
                  transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                  children: [
                    {
                      id: "g_hand",
                      name: "Hand",
                      type: "group",
                      visible: true,
                      pivot: { x: 50, y: 100 },
                      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                      children: [],
                    },
                  ],
                },
              ],
            },
            {
              id: "slot_g",
              name: "Slot",
              type: "group",
              slot: true,
              activeVariant: "v_on",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [
                {
                  id: "v_on",
                  name: "On",
                  type: "group",
                  visible: true,
                  pivot: { x: 0, y: 0 },
                  transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                  children: [],
                },
                {
                  id: "v_off",
                  name: "Off",
                  type: "group",
                  visible: true,
                  pivot: { x: 50, y: 0 },
                  transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
                  children: [],
                },
              ],
            },
            {
              id: "ribbon",
              name: "Ribbon",
              type: "shape",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              geometry: { kind: "path", d: "M 0 0 L 50 0" },
              style: { fill: "none", stroke: "#000", strokeWidth: 2 },
              deformer: { type: "curve", boneIds: ["g_upper", "v_off"] },
            },
          ],
        },
        ikChains: [
          {
            id: "degen_ik",
            name: "Degen IK",
            upperId: "g_upper",
            lowerId: "g_lower",
            effectorId: "g_hand",
            bendDirection: 1,
          },
        ],
      }),
    );

    const warnRes = await runBin(["validate", warnRig, "--json"]);
    expect(warnRes.exitCode).toBe(0);
    const warnOut = JSON.parse(warnRes.stdout) as ValidateJsonOutput;
    const warnCodes = warnOut.files[0].diagnostics.map((d) => d.code);
    expect(warnCodes).toContain("DEGENERATE_IK_BONE");
    expect(warnCodes).toContain("INACTIVE_DEFORMER_BONE");

    const warnStrict = await runBin(["validate", warnRig, "--strict", "--json"]);
    expect(warnStrict.exitCode).toBe(1);

    // 3. Bundled characters/ strict validation passes with 19/19 valid, 0 errors, 0 warnings
    const charsStrict = await runBin(["validate", "characters/", "--strict", "--json"]);
    expect(charsStrict.exitCode).toBe(0);
    const charsOut = JSON.parse(charsStrict.stdout) as ValidateJsonOutput;
    expect(charsOut.ok).toBe(true);
    expect(charsOut.summary.filesChecked).toBe(19);
    expect(charsOut.summary.errors).toBe(0);
    expect(charsOut.summary.warnings).toBe(0);
  });

  it("reports INVALID_TRANSLATE_LOCK with exit 1 when constraints.lockTranslate is non-boolean", async () => {
    const dir = await makeTempDir();
    const badRig = path.join(dir, "bad-lock.vstudio.json");
    await writeFile(
      badRig,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "BadLock",
        canvas: { width: 200, height: 200, background: "transparent" },
        root: {
          id: "root",
          name: "Root",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          children: [
            {
              id: "head",
              name: "Head",
              type: "group",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              constraints: { lockTranslate: "true" },
              children: [],
            },
          ],
        },
      }),
    );

    const res = await runBin(["validate", badRig, "--json"]);
    expect(res.exitCode).toBe(1);
    const out = JSON.parse(res.stdout) as ValidateJsonOutput;
    expect(out.ok).toBe(false);
    expect(out.files[0].diagnostics.some((d) => d.code === "INVALID_TRANSLATE_LOCK")).toBe(true);
  });

  it("reports INVALID_EASING and INVALID_STEP_HOLD with exit 1 on malformed animation files", async () => {
    const dir = await makeTempDir();
    const badAnim = path.join(dir, "bad-polish.anim.json");
    await writeFile(
      badAnim,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "animation",
        name: "Bad Polish",
        rig: "../rig.vstudio.json",
        duration: 1.0,
        fps: 24,
        loop: true,
        stepHold: 0,
        tracks: [
          {
            nodeId: "head",
            property: "rotation",
            keyframes: [
              { time: 0, value: 0, easing: "cubic-bezier(1.5,0,0.5,1)" },
            ],
          },
        ],
      }),
    );

    const res = await runBin(["validate", badAnim, "--json"]);
    expect(res.exitCode).toBe(1);
    const out = JSON.parse(res.stdout) as ValidateJsonOutput;
    expect(out.ok).toBe(false);
    const codes = out.files[0].diagnostics.map((d) => d.code);
    expect(codes).toContain("INVALID_EASING");
    expect(codes).toContain("INVALID_STEP_HOLD");
  });
});
