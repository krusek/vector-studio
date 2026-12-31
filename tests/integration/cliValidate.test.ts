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
});
