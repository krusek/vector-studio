import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type {
  PatchJsonOutput,
  RenderJsonOutput,
  ValidateJsonOutput,
} from "../../src/cli/types";
import type { AnimationInspectionSummary } from "../../src/core/inspect";

interface InspectCharacterJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "character";
  animations: AnimationInspectionSummary[];
}

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const BIN_PATH = path.join(REPO_ROOT, "bin/vstudio.mjs");
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("autonomous agent CLI workflow (inspect -> render -> patch -> validate -> render)", () => {
  it("completes a full visual feedback loop using --json without opening a browser", async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), "vstudio-workflow-"));
    tempDirs.push(workDir);

    const charDir = path.join(workDir, "starter-mascot");
    await cp(path.join(REPO_ROOT, "characters/starter-mascot"), charDir, {
      recursive: true,
    });

    // 1. Inspect the character folder
    const inspectRes = await runBin(["inspect", charDir, "--json"]);
    expect(inspectRes.exitCode).toBe(0);
    expect(inspectRes.stderr).toBe("");
    const inspected = JSON.parse(
      inspectRes.stdout,
    ) as InspectCharacterJsonOutput;
    expect(inspected.ok).toBe(true);
    expect(inspected.targetKind).toBe("character");
    const waveAnimSummary = inspected.animations.find((a) =>
      a.file.endsWith("wave.anim.json"),
    );
    expect(waveAnimSummary).toBeDefined();
    expect(waveAnimSummary!.trackedNodes).toContain("right_upper_arm");

    const waveAnimPath = path.join(charDir, "animations/wave.anim.json");
    const beforeSheet = path.join(workDir, "renders/wave-before.png");
    const afterSheet = path.join(workDir, "renders/wave-after.png");

    // 2. Render initial contact sheet with pivot overlays
    const renderBeforeRes = await runBin([
      "render",
      waveAnimPath,
      "--frames",
      "4",
      "--contact-sheet",
      "--show-pivots",
      "--out",
      beforeSheet,
      "--json",
    ]);
    expect(renderBeforeRes.exitCode).toBe(0);
    expect(renderBeforeRes.stderr).toBe("");
    const beforeJson = JSON.parse(renderBeforeRes.stdout) as RenderJsonOutput;
    expect(beforeJson.ok).toBe(true);
    expect(beforeJson.mode).toBe("contact-sheet");
    const beforePng = await readFile(beforeSheet);
    expect(beforePng.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);

    // 3. Patch a keyframe semantically
    const patchRes = await runBin([
      "patch",
      waveAnimPath,
      "--set-keyframe",
      "node=right_upper_arm,prop=rotation,time=0.5,value=-145,easing=easeInOut",
      "--json",
    ]);
    expect(patchRes.exitCode).toBe(0);
    expect(patchRes.stderr).toBe("");
    const patchJson = JSON.parse(patchRes.stdout) as PatchJsonOutput;
    expect(patchJson.ok).toBe(true);
    expect(patchJson.written).toBe(true);
    expect(patchJson.changes).toHaveLength(1);

    // 4. Validate the entire character directory strictly
    const validateRes = await runBin([
      "validate",
      charDir,
      "--strict",
      "--json",
    ]);
    expect(validateRes.exitCode).toBe(0);
    expect(validateRes.stderr).toBe("");
    const validateJson = JSON.parse(validateRes.stdout) as ValidateJsonOutput;
    expect(validateJson.ok).toBe(true);
    expect(validateJson.summary.errors).toBe(0);
    expect(validateJson.summary.warnings).toBe(0);

    // 5. Re-render contact sheet and verify visual output changed
    const renderAfterRes = await runBin([
      "render",
      waveAnimPath,
      "--frames",
      "4",
      "--contact-sheet",
      "--show-pivots",
      "--out",
      afterSheet,
      "--json",
    ]);
    expect(renderAfterRes.exitCode).toBe(0);
    expect(renderAfterRes.stderr).toBe("");
    const afterJson = JSON.parse(renderAfterRes.stdout) as RenderJsonOutput;
    expect(afterJson.ok).toBe(true);
    const afterPng = await readFile(afterSheet);
    expect(afterPng.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(afterPng.equals(beforePng)).toBe(false);
  });
});
