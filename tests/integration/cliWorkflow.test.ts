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
import type {
  AnimationInspectionSummary,
  NodeTreeSummary,
  RigInspectionSummary,
} from "../../src/core/inspect";

interface InspectCharacterJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "character";
  rig: RigInspectionSummary;
  animations: AnimationInspectionSummary[];
}

function findSummaryNode(
  node: NodeTreeSummary,
  id: string,
): NodeTreeSummary | undefined {
  if (node.id === id) return node;
  if (!node.children) return undefined;
  for (const child of node.children) {
    const found = findSummaryNode(child, id);
    if (found) return found;
  }
  return undefined;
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

  it("completes a swap-slot agent workflow (inspect -> patch prop=variant -> validate --strict -> render --contact-sheet)", async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), "vstudio-slot-workflow-"));
    tempDirs.push(workDir);

    const charDir = path.join(workDir, "starter-mascot");
    await cp(path.join(REPO_ROOT, "characters/starter-mascot"), charDir, {
      recursive: true,
    });

    const startedAt = performance.now();

    // 1. Inspect discovers eyes & mouth swap slots and their variants
    const inspectRes = await runBin(["inspect", charDir, "--json"]);
    expect(inspectRes.exitCode).toBe(0);
    expect(inspectRes.stderr).toBe("");
    const inspected = JSON.parse(
      inspectRes.stdout,
    ) as InspectCharacterJsonOutput;
    expect(inspected.ok).toBe(true);

    const eyesSlot = findSummaryNode(inspected.rig.tree, "eyes");
    const mouthSlot = findSummaryNode(inspected.rig.tree, "mouth");
    expect(eyesSlot?.slot).toBe(true);
    expect(eyesSlot?.variants).toEqual([
      "eyes_neutral",
      "eyes_happy",
      "eyes_blink",
      "eyes_wide",
    ]);
    expect(mouthSlot?.slot).toBe(true);
    expect(mouthSlot?.variants).toEqual([
      "mouth_smile",
      "mouth_open",
      "mouth_o",
    ]);

    const waveAnimPath = path.join(charDir, "animations/wave.anim.json");
    const beforeSheet = path.join(workDir, "renders/slot-before.png");
    const afterSheet = path.join(workDir, "renders/slot-after.png");

    // Baseline render before patching variants
    const renderBeforeRes = await runBin([
      "render",
      waveAnimPath,
      "--frames",
      "4",
      "--contact-sheet",
      "--out",
      beforeSheet,
      "--json",
    ]);
    expect(renderBeforeRes.exitCode).toBe(0);
    const beforePng = await readFile(beforeSheet);

    // 2. Patch eyes & mouth variant keyframes semantically
    const patchRes = await runBin([
      "patch",
      waveAnimPath,
      "--set-keyframe",
      "node=eyes,prop=variant,time=0.0,value=eyes_wide",
      "--set-keyframe",
      "node=mouth,prop=variant,time=0.0,value=mouth_o",
      "--strict",
      "--json",
    ]);
    expect(patchRes.exitCode).toBe(0);
    expect(patchRes.stderr).toBe("");
    const patchJson = JSON.parse(patchRes.stdout) as PatchJsonOutput;
    expect(patchJson.ok).toBe(true);
    expect(patchJson.written).toBe(true);
    expect(patchJson.changes).toHaveLength(2);

    // 3. Validate strictly with zero errors and zero warnings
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

    // 4. Render updated contact sheet and confirm pixel diff
    const renderAfterRes = await runBin([
      "render",
      waveAnimPath,
      "--frames",
      "4",
      "--contact-sheet",
      "--out",
      afterSheet,
      "--json",
    ]);
    expect(renderAfterRes.exitCode).toBe(0);
    expect(renderAfterRes.stderr).toBe("");
    const afterJson = JSON.parse(renderAfterRes.stdout) as RenderJsonOutput;
    expect(afterJson.ok).toBe(true);
    expect(afterJson.mode).toBe("contact-sheet");
    const afterPng = await readFile(afterSheet);
    expect(afterPng.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(afterPng.equals(beforePng)).toBe(false);

    const elapsedMs = performance.now() - startedAt;
    expect(elapsedMs).toBeLessThan(3000);
  });

  it("completes a Z-nudging & clipping agent workflow on monkeysee (inspect -> patch --set-clip + prop=zIndex -> validate --strict -> render --contact-sheet)", async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), "vstudio-zclip-workflow-"));
    tempDirs.push(workDir);

    const charDir = path.join(workDir, "monkeysee");
    await cp(path.join(REPO_ROOT, "characters/monkeysee"), charDir, {
      recursive: true,
    });

    const rigPath = path.join(charDir, "rig.vstudio.json");
    const jumpAnimPath = path.join(charDir, "animations/jump-cheer.anim.json");
    const beforeSheet = path.join(workDir, "renders/monkeysee-before.png");
    const afterSheet = path.join(workDir, "renders/monkeysee-after.png");

    // Baseline render before patching
    const renderBeforeRes = await runBin([
      "render",
      jumpAnimPath,
      "--frames",
      "4",
      "--contact-sheet",
      "--out",
      beforeSheet,
      "--json",
    ]);
    expect(renderBeforeRes.exitCode).toBe(0);
    const beforePng = await readFile(beforeSheet);

    const startedAt = performance.now();

    // 1. Inspect discovers clipped eye pupils and tail_base
    const inspectRes = await runBin(["inspect", charDir, "--json"]);
    expect(inspectRes.exitCode).toBe(0);
    expect(inspectRes.stderr).toBe("");
    const inspected = JSON.parse(
      inspectRes.stdout,
    ) as InspectCharacterJsonOutput;
    expect(inspected.ok).toBe(true);
    const leftPupil = findSummaryNode(inspected.rig.tree, "left_eye_pupil");
    expect(leftPupil?.clipBy).toBe("left_eye_sclera");
    const tailBase = findSummaryNode(inspected.rig.tree, "tail_base");
    expect(tailBase).toBeDefined();

    // 2. Patch rig clipBy (--set-clip) and animation zIndex (--set-keyframe prop=zIndex)
    const patchRigRes = await runBin([
      "patch",
      rigPath,
      "--set-clip",
      "torso_belly=torso_body",
      "--strict",
      "--json",
    ]);
    expect(patchRigRes.exitCode).toBe(0);
    expect(patchRigRes.stderr).toBe("");
    const patchRigJson = JSON.parse(patchRigRes.stdout) as PatchJsonOutput;
    expect(patchRigJson.ok).toBe(true);
    expect(patchRigJson.written).toBe(true);

    const patchAnimRes = await runBin([
      "patch",
      jumpAnimPath,
      "--set-keyframe",
      "node=tail_base,prop=zIndex,time=0.0,value=2,easing=step",
      "--set-keyframe",
      "node=tail_base,prop=zIndex,time=0.6,value=-1,easing=step",
      "--strict",
      "--json",
    ]);
    expect(patchAnimRes.exitCode).toBe(0);
    expect(patchAnimRes.stderr).toBe("");
    const patchAnimJson = JSON.parse(patchAnimRes.stdout) as PatchJsonOutput;
    expect(patchAnimJson.ok).toBe(true);
    expect(patchAnimJson.written).toBe(true);
    expect(patchAnimJson.changes).toHaveLength(2);

    // 3. Validate strictly with zero errors and zero warnings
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

    // 4. Render updated contact sheet and verify PNG output & visual diff
    const renderAfterRes = await runBin([
      "render",
      jumpAnimPath,
      "--frames",
      "4",
      "--contact-sheet",
      "--out",
      afterSheet,
      "--json",
    ]);
    expect(renderAfterRes.exitCode).toBe(0);
    expect(renderAfterRes.stderr).toBe("");
    const afterJson = JSON.parse(renderAfterRes.stdout) as RenderJsonOutput;
    expect(afterJson.ok).toBe(true);
    expect(afterJson.mode).toBe("contact-sheet");
    const afterPng = await readFile(afterSheet);
    expect(afterPng.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(afterPng.equals(beforePng)).toBe(false);

    const elapsedMs = performance.now() - startedAt;
    expect(elapsedMs).toBeLessThan(3000);
  });

  it("completes end-to-end bezier authoring workflow (--add-shape -> --convert-to-path -> --set-path -> validate --strict -> render -> --delete-node) in < 3s", async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), "vstudio-bezier-workflow-"));
    tempDirs.push(workDir);

    const charDir = path.join(workDir, "starter-mascot");
    await cp(path.join(REPO_ROOT, "characters/starter-mascot"), charDir, {
      recursive: true,
    });

    const rigPath = path.join(charDir, "rig.vstudio.json");
    const outSvg = path.join(workDir, "renders/mascot-authored.svg");
    const outPng = path.join(workDir, "renders/mascot-authored.png");

    const startedAt = performance.now();

    // 1. Add shape, convert to path, set custom bezier curve, and style it
    const patchAdd = await runBin([
      "patch",
      rigPath,
      "--add-shape",
      "head:ellipse:hat_brim:cx=0,cy=-65,rx=48,ry=12,name=Hat Brim",
      "--convert-to-path",
      "hat_brim",
      "--set-path",
      "hat_brim=M -48 -65 C -30 -88 30 -88 48 -65 C 30 -52 -30 -52 -48 -65 Z",
      "--set-style",
      "hat_brim",
      "fill=#ef4444,stroke=#7f1d1d,strokeWidth=3",
      "--json",
    ]);
    expect(patchAdd.exitCode).toBe(0);
    expect(patchAdd.stderr).toBe("");
    expect((JSON.parse(patchAdd.stdout) as PatchJsonOutput).ok).toBe(true);

    // 2. Validate strictly with zero errors and zero warnings
    const valRes = await runBin(["validate", charDir, "--strict", "--json"]);
    expect(valRes.exitCode).toBe(0);
    const valJson = JSON.parse(valRes.stdout) as ValidateJsonOutput;
    expect(valJson.ok).toBe(true);
    expect(valJson.summary.errors).toBe(0);
    expect(valJson.summary.warnings).toBe(0);

    // 3. Render both SVG and PNG
    const svgRes = await runBin([
      "render",
      rigPath,
      "--format",
      "svg",
      "--out",
      outSvg,
      "--json",
    ]);
    expect(svgRes.exitCode).toBe(0);
    const svgContent = await readFile(outSvg, "utf8");
    expect(svgContent).toContain("M -48 -65 C -30 -88 30 -88 48 -65");

    const pngRes = await runBin([
      "render",
      rigPath,
      "--out",
      outPng,
      "--json",
    ]);
    expect(pngRes.exitCode).toBe(0);
    const pngBytes = await readFile(outPng);
    expect(pngBytes.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);

    // 4. Delete authored shape and re-validate
    const delRes = await runBin([
      "patch",
      rigPath,
      "--delete-node",
      "hat_brim",
      "--json",
    ]);
    expect(delRes.exitCode).toBe(0);

    const valAfterDel = await runBin(["validate", charDir, "--strict", "--json"]);
    expect(valAfterDel.exitCode).toBe(0);

    const elapsedMs = performance.now() - startedAt;
    expect(elapsedMs).toBeLessThan(3000);
  });
});

