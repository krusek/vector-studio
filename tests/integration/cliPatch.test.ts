import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type { PatchJsonOutput } from "../../src/cli/types";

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

async function makeTempCopyOfMascot(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "vstudio-patch-"));
  tempDirs.push(dir);
  await cp(path.join(REPO_ROOT, "characters/starter-mascot"), dir, {
    recursive: true,
  });
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("vstudio patch (integration)", () => {
  it("supports --dry-run without modifying disk and returns patched document", async () => {
    const dir = await makeTempCopyOfMascot();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const beforeRaw = await readFile(rigPath, "utf8");

    const res = await runBin([
      "patch",
      rigPath,
      "--set-transform",
      "root",
      "x=15,y=-10",
      "--dry-run",
      "--json",
    ]);

    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe("");
    const parsed = JSON.parse(res.stdout) as PatchJsonOutput;
    expect(parsed.ok).toBe(true);
    expect(parsed.dryRun).toBe(true);
    expect(parsed.written).toBe(false);
    expect(parsed.document).toBeDefined();

    const afterRaw = await readFile(rigPath, "utf8");
    expect(afterRaw).toBe(beforeRaw);
  });

  it("writes rig patches atomically with --set-pivot --compensate and preserves passthrough metadata", async () => {
    const dir = await makeTempCopyOfMascot();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const orig = JSON.parse(await readFile(rigPath, "utf8")) as Record<
      string,
      unknown
    >;
    orig.customAuthor = "keep-roundtrip";
    await writeFile(rigPath, `${JSON.stringify(orig, null, 2)}\n`);

    const res = await runBin([
      "patch",
      rigPath,
      "--set-pivot",
      "root",
      "x=250,y=250",
      "--compensate",
      "--rename",
      "root",
      "Mascot Root",
      "--json",
    ]);

    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe("");
    const parsed = JSON.parse(res.stdout) as PatchJsonOutput;
    expect(parsed.ok).toBe(true);
    expect(parsed.written).toBe(true);
    expect(parsed.changes).toHaveLength(2);

    const updatedRaw = await readFile(rigPath, "utf8");
    expect(updatedRaw.endsWith("\n")).toBe(true);
    const updated = JSON.parse(updatedRaw) as {
      customAuthor?: string;
      root: { name: string; pivot: { x: number; y: number } };
    };
    expect(updated.customAuthor).toBe("keep-roundtrip");
    expect(updated.root.name).toBe("Mascot Root");
    expect(updated.root.pivot).toEqual({ x: 250, y: 250 });
  });

  it("patches pose and animation files while leaving rig.vstudio.json untouched and handles --strict orphan checks", async () => {
    const dir = await makeTempCopyOfMascot();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const posePath = path.join(dir, "poses/wave-high.pose.json");
    const animPath = path.join(dir, "animations/wave.anim.json");
    const rigBefore = await readFile(rigPath, "utf8");

    // Patch pose with orphaned node under --strict -> rejected (exit 1), disk untouched
    const poseBefore = await readFile(posePath, "utf8");
    const strictOrphan = await runBin([
      "patch",
      posePath,
      "--set-transform",
      "ghost_limb",
      "rotation=40",
      "--strict",
      "--json",
    ]);
    expect(strictOrphan.exitCode).toBe(1);
    expect(strictOrphan.stderr).toBe("");
    const strictOut = JSON.parse(strictOrphan.stdout) as PatchJsonOutput;
    expect(strictOut.ok).toBe(false);
    expect(strictOut.written).toBe(false);
    expect(strictOut.warnings[0].code).toBe("ORPHANED_NODE");
    expect(await readFile(posePath, "utf8")).toBe(poseBefore);

    // Without --strict, orphaned node warns and writes (exit 0)
    const warnOrphan = await runBin([
      "patch",
      posePath,
      "--set-transform",
      "ghost_limb",
      "rotation=40",
      "--json",
    ]);
    expect(warnOrphan.exitCode).toBe(0);
    const warnOut = JSON.parse(warnOrphan.stdout) as PatchJsonOutput;
    expect(warnOut.ok).toBe(true);
    expect(warnOut.written).toBe(true);
    expect(warnOut.warnings[0].code).toBe("ORPHANED_NODE");

    // Patch animation keyframes and metadata
    const animRes = await runBin([
      "patch",
      animPath,
      "--set-keyframe",
      "node=root,prop=y,time=0.5,value=-12,easing=easeOut",
      "--set-meta",
      "fps=30,loop=true",
      "--json",
    ]);
    expect(animRes.exitCode).toBe(0);
    const animOut = JSON.parse(animRes.stdout) as PatchJsonOutput;
    expect(animOut.ok).toBe(true);
    expect(animOut.written).toBe(true);

    // rig.vstudio.json must remain byte-for-byte identical
    expect(await readFile(rigPath, "utf8")).toBe(rigBefore);
  });

  it("rolls back invalid patches without touching disk (exit 1) and rejects mismatched flags (exit 2)", async () => {
    const dir = await makeTempCopyOfMascot();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const animPath = path.join(dir, "animations/wave.anim.json");
    const rigBefore = await readFile(rigPath, "utf8");

    // Invalid rig patch (nonexistent node) -> exit 1, disk untouched
    const badRig = await runBin([
      "patch",
      rigPath,
      "--set-visible",
      "no_such_node",
      "false",
      "--json",
    ]);
    expect(badRig.exitCode).toBe(1);
    expect(badRig.stderr).toBe("");
    const badRigOut = JSON.parse(badRig.stdout) as PatchJsonOutput;
    expect(badRigOut.ok).toBe(false);
    expect(badRigOut.written).toBe(false);
    expect(await readFile(rigPath, "utf8")).toBe(rigBefore);

    // Out-of-range opacity on animation -> exit 1
    const badOpacity = await runBin([
      "patch",
      animPath,
      "--set-keyframe",
      "node=root,prop=opacity,time=0,value=1.5",
      "--json",
    ]);
    expect(badOpacity.exitCode).toBe(1);
    expect(badOpacity.stderr).toBe("");

    // File-type/flag mismatch (--set-keyframe on rig) -> exit 2, empty stdout
    const mismatch = await runBin([
      "patch",
      rigPath,
      "--set-keyframe",
      "node=root,prop=x,time=0,value=10",
      "--json",
    ]);
    expect(mismatch.exitCode).toBe(2);
    expect(mismatch.stdout).toBe("");
    expect(mismatch.stderr).toMatch(/not supported on rig/);

    // --compensate without --set-pivot -> exit 2
    const badComp = await runBin([
      "patch",
      rigPath,
      "--compensate",
      "--set-transform",
      "root",
      "x=1",
      "--json",
    ]);
    expect(badComp.exitCode).toBe(2);
    expect(badComp.stdout).toBe("");
  });

  it("supports --set-variant on rigs/poses and prop=variant on animations (with --strict and non-step easing rejection)", async () => {
    const dir = await makeTempCopyOfMascot();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const posePath = path.join(dir, "poses/wave-high.pose.json");
    const animPath = path.join(dir, "animations/wave.anim.json");

    // Rig --set-variant valid & invalid
    const rigOk = await runBin([
      "patch",
      rigPath,
      "--set-variant",
      "eyes=eyes_wide",
      "--json",
    ]);
    expect(rigOk.exitCode).toBe(0);
    const rigOut = JSON.parse(rigOk.stdout) as PatchJsonOutput;
    expect(rigOut.ok).toBe(true);
    expect(rigOut.written).toBe(true);

    const rigInvalid = await runBin([
      "patch",
      rigPath,
      "--set-variant",
      "eyes=eyes_nope",
      "--json",
    ]);
    expect(rigInvalid.exitCode).toBe(1);

    // Pose --set-variant valid + --strict orphan rejection
    const poseOk = await runBin([
      "patch",
      posePath,
      "--set-variant",
      "mouth=mouth_o",
      "--strict",
      "--json",
    ]);
    expect(poseOk.exitCode).toBe(0);
    const poseParsed = JSON.parse(await readFile(posePath, "utf8")) as {
      nodes: Record<string, { variant?: string }>;
    };
    expect(poseParsed.nodes.mouth?.variant).toBe("mouth_o");

    const poseStrictBad = await runBin([
      "patch",
      posePath,
      "--set-variant",
      "eyes=eyes_nope",
      "--strict",
      "--json",
    ]);
    expect(poseStrictBad.exitCode).toBe(1);
    const poseStrictOut = JSON.parse(poseStrictBad.stdout) as PatchJsonOutput;
    expect(poseStrictOut.warnings[0].code).toBe("ORPHANED_VARIANT");

    // Animation prop=variant: reject non-step easing (exit 1), accept valid, delete keyframe
    const animBadEasing = await runBin([
      "patch",
      animPath,
      "--set-keyframe",
      "node=eyes,prop=variant,time=0.5,value=eyes_wide,easing=linear",
      "--json",
    ]);
    expect(animBadEasing.exitCode).toBe(1);

    const animOk = await runBin([
      "patch",
      animPath,
      "--set-keyframe",
      "node=eyes,prop=variant,time=0.5,value=eyes_wide,easing=step",
      "--strict",
      "--json",
    ]);
    expect(animOk.exitCode).toBe(0);

    const animDel = await runBin([
      "patch",
      animPath,
      "--delete-keyframe",
      "node=eyes,prop=variant,time=0.5",
      "--strict",
      "--json",
    ]);
    expect(animDel.exitCode).toBe(0);
  });

  it("supports --set-clip (rig-only) and zIndex across rig, pose, and animation patches", async () => {
    const dir = await makeTempCopyOfMascot();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const posePath = path.join(dir, "poses", "wave-high.pose.json");
    const animPath = path.join(dir, "animations", "wave.anim.json");

    // Set clipBy + zIndex on rig
    const rigSet = await runBin([
      "patch",
      rigPath,
      "--set-clip",
      "left_eye=head_visor",
      "--set-transform",
      "left_upper_arm",
      "zIndex=-1",
      "--json",
    ]);
    expect(rigSet.exitCode).toBe(0);
    const rigSetOut = JSON.parse(rigSet.stdout) as PatchJsonOutput;
    expect(rigSetOut.ok).toBe(true);
    expect(rigSetOut.written).toBe(true);

    // Inspect confirms z=-1 and clipBy=head_visor
    const inspectAfter = await runBin(["inspect", rigPath]);
    expect(inspectAfter.exitCode).toBe(0);
    expect(inspectAfter.stdout).toContain("z=-1");
    expect(inspectAfter.stdout).toContain("clipBy=head_visor");

    // Clear clipBy with =none
    const rigClear = await runBin([
      "patch",
      rigPath,
      "--set-clip",
      "left_eye=none",
      "--json",
    ]);
    expect(rigClear.exitCode).toBe(0);
    const inspectCleared = await runBin(["inspect", rigPath, "--node", "left_eye", "--json"]);
    expect(inspectCleared.exitCode).toBe(0);
    expect(JSON.parse(inspectCleared.stdout).node.clipBy).toBeUndefined();

    // Invalid target (group) and cycle -> exit 1
    const rigGroupTarget = await runBin([
      "patch",
      rigPath,
      "--set-clip",
      "left_eye=head",
      "--json",
    ]);
    expect(rigGroupTarget.exitCode).toBe(1);

    const rigCycle = await runBin([
      "patch",
      rigPath,
      "--set-clip",
      "head=head_visor",
      "--json",
    ]);
    expect(rigCycle.exitCode).toBe(1);

    // --set-clip on pose or animation -> exit 2 (usage error)
    const poseClipErr = await runBin([
      "patch",
      posePath,
      "--set-clip",
      "left_eye=head_visor",
    ]);
    expect(poseClipErr.exitCode).toBe(2);

    const animClipErr = await runBin([
      "patch",
      animPath,
      "--set-clip",
      "left_eye=head_visor",
    ]);
    expect(animClipErr.exitCode).toBe(2);

    // Pose zIndex + animation prop=zIndex
    const poseZ = await runBin([
      "patch",
      posePath,
      "--set-transform",
      "left_upper_arm",
      "zIndex=2",
      "--strict",
      "--json",
    ]);
    expect(poseZ.exitCode).toBe(0);

    const animZ = await runBin([
      "patch",
      animPath,
      "--set-keyframe",
      "node=left_upper_arm,prop=zIndex,time=0.5,value=1,easing=step",
      "--strict",
      "--json",
    ]);
    expect(animZ.exitCode).toBe(0);
  });

  it("supports --add-shape, --convert-to-path, --set-path, and --delete-node with dry-run, chaining, and exit codes 0/1/2", async () => {
    const dir = await makeTempCopyOfMascot();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const posePath = path.join(dir, "poses", "wave-high.pose.json");
    const animPath = path.join(dir, "animations", "wave.anim.json");

    // Dry-run chained add-shape + convert-to-path + set-path + set-style
    const dryRes = await runBin([
      "patch",
      rigPath,
      "--add-shape",
      "head:rect:crest:x=-20,y=-60,width=40,height=20,rx=4,name=Crest",
      "--convert-to-path",
      "crest",
      "--set-path",
      "crest=M -20 -60 C -10 -80 10 -80 20 -60 L 20 -40 L -20 -40 Z",
      "--set-style",
      "crest",
      "fill=#f59e0b",
      "--dry-run",
      "--json",
    ]);
    expect(dryRes.exitCode).toBe(0);
    const dryJson = JSON.parse(dryRes.stdout) as PatchJsonOutput;
    expect(dryJson.ok).toBe(true);
    expect(dryJson.dryRun).toBe(true);
    expect(dryJson.written).toBe(false);
    expect(dryJson.changes).toHaveLength(4);

    // Apply for real
    const applyRes = await runBin([
      "patch",
      rigPath,
      "--add-shape",
      "head:rect:crest:x=-20,y=-60,width=40,height=20,rx=4,name=Crest",
      "--convert-to-path",
      "crest",
      "--set-path",
      "crest=M -20 -60 C -10 -80 10 -80 20 -60 L 20 -40 L -20 -40 Z",
      "--set-style",
      "crest",
      "fill=#f59e0b",
      "--json",
    ]);
    expect(applyRes.exitCode).toBe(0);
    const applyJson = JSON.parse(applyRes.stdout) as PatchJsonOutput;
    expect(applyJson.ok).toBe(true);
    expect(applyJson.written).toBe(true);

    // Inspect confirms crest exists as a path with updated d
    const inspectCrest = await runBin([
      "inspect",
      rigPath,
      "--node",
      "crest",
      "--full-geometry",
      "--json",
    ]);
    expect(inspectCrest.exitCode).toBe(0);
    const crestNode = JSON.parse(inspectCrest.stdout).node;
    expect(crestNode.geometry.raw).toEqual({
      kind: "path",
      d: "M -20 -60 C -10 -80 10 -80 20 -60 L 20 -40 L -20 -40 Z",
    });

    // Delete crest
    const delRes = await runBin([
      "patch",
      rigPath,
      "--delete-node",
      "crest",
      "--json",
    ]);
    expect(delRes.exitCode).toBe(0);
    const inspectDeleted = await runBin(["inspect", rigPath, "--node", "crest"]);
    expect(inspectDeleted.exitCode).toBe(1);

    // Negative exit-code 1 (domain errors):
    // - malformed SVG d
    const badD = await runBin([
      "patch",
      rigPath,
      "--add-shape",
      "head:path:bad_p:d=L 10 20",
      "--json",
    ]);
    expect(badD.exitCode).toBe(1);

    // - duplicate ID
    const dupId = await runBin([
      "patch",
      rigPath,
      "--add-shape",
      "head:circle:left_eye",
      "--json",
    ]);
    expect(dupId.exitCode).toBe(1);

    // - unknown shape kind
    const badKind = await runBin([
      "patch",
      rigPath,
      "--add-shape",
      "head:star:my_star",
      "--json",
    ]);
    expect(badKind.exitCode).toBe(1);

    // - non-group parent
    const nonGroupParent = await runBin([
      "patch",
      rigPath,
      "--add-shape",
      "left_eye:circle:sub_dot",
      "--json",
    ]);
    expect(nonGroupParent.exitCode).toBe(1);

    // - invalid geometry attribute
    const badAttr = await runBin([
      "patch",
      rigPath,
      "--add-shape",
      "head:circle:neg_c:r=-5",
      "--json",
    ]);
    expect(badAttr.exitCode).toBe(1);

    // - deleting root
    const delRoot = await runBin([
      "patch",
      rigPath,
      "--delete-node",
      "root",
      "--json",
    ]);
    expect(delRoot.exitCode).toBe(1);

    // Negative exit-code 2 (usage errors on pose & animation files):
    for (const target of [posePath, animPath]) {
      expect(
        (await runBin(["patch", target, "--set-path", "a=M 0 0 L 1 1"])).exitCode,
      ).toBe(2);
      expect(
        (await runBin(["patch", target, "--convert-to-path", "a"])).exitCode,
      ).toBe(2);
      expect(
        (await runBin(["patch", target, "--add-shape", "root:rect:b"])).exitCode,
      ).toBe(2);
      expect(
        (await runBin(["patch", target, "--delete-node", "a"])).exitCode,
      ).toBe(2);
    }
  });

  it("supports --apply-pose and --mirror on pose & animation with --dry-run, --strict, validate --strict, and exit 1/2 guards", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "vstudio-patch-ms-"));
    tempDirs.push(dir);
    await cp(path.join(REPO_ROOT, "characters/monkeysee"), dir, {
      recursive: true,
    });

    const rigPath = path.join(dir, "rig.vstudio.json");
    const posePath = path.join(dir, "poses/cheer.pose.json");
    const animPath = path.join(dir, "animations/idle.anim.json");
    const rigBefore = await readFile(rigPath, "utf8");

    // 1. --apply-pose --dry-run --json (cwd-relative pose path)
    const dryApply = await runBin(
      [
        "patch",
        "animations/idle.anim.json",
        "--apply-pose",
        "poses/cheer.pose.json@0.5",
        "--easing",
        "easeOut",
        "--dry-run",
        "--json",
      ],
      dir,
    );
    expect(dryApply.exitCode).toBe(0);
    const dryOut = JSON.parse(dryApply.stdout) as PatchJsonOutput;
    expect(dryOut.ok).toBe(true);
    expect(dryOut.dryRun).toBe(true);
    expect(dryOut.written).toBe(false);
    expect(dryOut.changes[0].op).toBe("apply-pose");

    // 2. Apply pose for real + validate --strict passes
    const realApply = await runBin(
      [
        "patch",
        "animations/idle.anim.json",
        "--apply-pose",
        "poses/cheer.pose.json@0.5",
        "--easing",
        "easeOut",
        "--strict",
        "--json",
      ],
      dir,
    );
    expect(realApply.exitCode).toBe(0);
    expect((await runBin(["validate", dir, "--strict"])).exitCode).toBe(0);

    // 3. --apply-pose with orphaned node fails under --strict (exit 1)
    const orphanPosePath = path.join(dir, "poses/orphan.pose.json");
    await writeFile(
      orphanPosePath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "pose",
        name: "Orphan",
        rig: "../rig.vstudio.json",
        nodes: { ghost_limb: { rotation: 30 } },
      }),
    );
    const strictOrphan = await runBin(
      [
        "patch",
        "animations/idle.anim.json",
        "--apply-pose",
        "poses/orphan.pose.json@0.25",
        "--strict",
        "--json",
      ],
      dir,
    );
    expect(strictOrphan.exitCode).toBe(1);
    const strictOrphanOut = JSON.parse(strictOrphan.stdout) as PatchJsonOutput;
    expect(strictOrphanOut.warnings.some((w) => w.code === "ORPHANED_NODE")).toBe(
      true,
    );
    await rm(orphanPosePath);

    // 4. --mirror on pose (swaps left/right and keeps rig untouched)
    const mirrorPose = await runBin([
      "patch",
      posePath,
      "--mirror",
      "--strict",
      "--json",
    ]);
    expect(mirrorPose.exitCode).toBe(0);
    const mirrorPoseOut = JSON.parse(mirrorPose.stdout) as PatchJsonOutput;
    expect(mirrorPoseOut.ok).toBe(true);
    expect(mirrorPoseOut.changes[0].op).toBe("mirror");

    // 5. --mirror --time on animation + validate --strict passes
    const mirrorAnim = await runBin([
      "patch",
      animPath,
      "--mirror",
      "--time",
      "0.5",
      "--strict",
      "--json",
    ]);
    expect(mirrorAnim.exitCode).toBe(0);
    expect((await runBin(["validate", dir, "--strict"])).exitCode).toBe(0);
    expect(await readFile(rigPath, "utf8")).toBe(rigBefore);

    // 6. Negative exit 1: missing pose / schema-invalid pose
    const missingPose = await runBin(
      [
        "patch",
        "animations/idle.anim.json",
        "--apply-pose",
        "poses/does-not-exist.pose.json@0.5",
        "--json",
      ],
      dir,
    );
    expect(missingPose.exitCode).toBe(1);

    const invalidPosePath = path.join(dir, "poses/broken.pose.json");
    await writeFile(invalidPosePath, "{ not valid json");
    const badPose = await runBin(
      [
        "patch",
        "animations/idle.anim.json",
        "--apply-pose",
        "poses/broken.pose.json@0.5",
        "--json",
      ],
      dir,
    );
    expect(badPose.exitCode).toBe(1);

    // 7. Negative exit 2: wrong targets / missing or forbidden --time
    expect(
      (await runBin(["patch", rigPath, "--apply-pose", `${posePath}@0.5`]))
        .exitCode,
    ).toBe(2);
    expect(
      (await runBin(["patch", posePath, "--apply-pose", `${posePath}@0.5`]))
        .exitCode,
    ).toBe(2);
    expect((await runBin(["patch", rigPath, "--mirror"])).exitCode).toBe(2);
    expect((await runBin(["patch", animPath, "--mirror"])).exitCode).toBe(2);
    expect(
      (await runBin(["patch", posePath, "--mirror", "--time", "0.5"])).exitCode,
    ).toBe(2);
  });

  it("supports --set-rotation-limit, --add-ik, --remove-ik, --set-deformer, and --solve-ik with strict exit codes and rig immutability", async () => {
    const dir = await makeTempCopyOfMascot();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const posePath = path.join(dir, "poses/wave-high.pose.json");
    const animPath = path.join(dir, "animations/wave.anim.json");

    // 1. Rig mutations: --set-rotation-limit, --remove-ik, --add-ik, --set-deformer
    const rigPatch = await runBin([
      "patch",
      rigPath,
      "--set-rotation-limit",
      "left_forearm=-40,140",
      "--remove-ik",
      "right_arm_ik",
      "--add-ik",
      "right_arm_ik:right_upper_arm:right_forearm:right_hand:-1",
      "--add-shape",
      "torso:path:scarf:d=M 186 248 L 186 344",
      "--set-deformer",
      "scarf=left_upper_arm,left_forearm,left_hand:1.2",
      "--json",
    ]);
    expect(rigPatch.exitCode).toBe(0);
    const rigPatchOut = JSON.parse(rigPatch.stdout) as PatchJsonOutput;
    expect(rigPatchOut.ok).toBe(true);
    expect(rigPatchOut.written).toBe(true);
    expect((await runBin(["validate", dir, "--strict"])).exitCode).toBe(0);

    const rigBeforeSolve = await readFile(rigPath, "utf8");

    // 2. --solve-ik on pose (--dry-run and real write) leaves rig untouched
    const dryPoseIk = await runBin([
      "patch",
      posePath,
      "--solve-ik",
      "right_arm_ik=360,290",
      "--dry-run",
      "--json",
    ]);
    expect(dryPoseIk.exitCode).toBe(0);
    expect((JSON.parse(dryPoseIk.stdout) as PatchJsonOutput).written).toBe(false);

    const poseIk = await runBin([
      "patch",
      posePath,
      "--solve-ik",
      "right_arm_ik=360,290",
      "--bend",
      "-1",
      "--json",
    ]);
    expect(poseIk.exitCode).toBe(0);
    const poseIkOut = JSON.parse(poseIk.stdout) as PatchJsonOutput;
    expect(poseIkOut.changes[0].op).toBe("solve-ik");
    expect(await readFile(rigPath, "utf8")).toBe(rigBeforeSolve);

    // 3. --solve-ik on animation with --time and --easing leaves rig untouched
    const animIk = await runBin([
      "patch",
      animPath,
      "--solve-ik",
      "left_arm_ik=140,290",
      "--time",
      "0.5",
      "--easing",
      "easeOut",
      "--json",
    ]);
    expect(animIk.exitCode).toBe(0);
    expect(await readFile(rigPath, "utf8")).toBe(rigBeforeSolve);
    expect((await runBin(["validate", dir, "--strict"])).exitCode).toBe(0);

    // 4. Exit 2 usage guards: rig-only flags on pose/anim, --solve-ik on rig, missing/forbidden --time
    expect(
      (await runBin(["patch", posePath, "--set-rotation-limit", "left_forearm=-10,10"])).exitCode,
    ).toBe(2);
    expect(
      (await runBin(["patch", animPath, "--remove-ik", "left_arm_ik"])).exitCode,
    ).toBe(2);
    expect(
      (await runBin(["patch", rigPath, "--solve-ik", "left_arm_ik=150,250"])).exitCode,
    ).toBe(2);
    expect(
      (await runBin(["patch", animPath, "--solve-ik", "left_arm_ik=150,250"])).exitCode,
    ).toBe(2);
    expect(
      (await runBin(["patch", posePath, "--solve-ik", "left_arm_ik=150,250", "--time", "0.5"])).exitCode,
    ).toBe(2);
    expect(
      (await runBin(["patch", posePath, "--solve-ik", "left_arm_ik=150,250", "--easing", "linear"])).exitCode,
    ).toBe(2);

    // 5. Exit 1 domain errors: unknown chain, min > max, non-positive falloff
    expect(
      (await runBin(["patch", posePath, "--solve-ik", "unknown_ik=100,100"])).exitCode,
    ).toBe(1);
    expect(
      (await runBin(["patch", rigPath, "--set-rotation-limit", "left_forearm=90,10"])).exitCode,
    ).toBe(1);
    expect(
      (await runBin(["patch", rigPath, "--set-deformer", "scarf=left_upper_arm,left_forearm:0"])).exitCode,
    ).toBe(1);
  });

  it("supports --set-translate-lock and --move-with-pins + --pin-ik + --keep-level on pose & animation with strict exit codes", async () => {
    const dir = await makeTempCopyOfMascot();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const posePath = path.join(dir, "poses/wave-high.pose.json");
    const animPath = path.join(dir, "animations/wave.anim.json");

    // 1. --set-translate-lock true, false, default (--dry-run and real write)
    const dryLock = await runBin([
      "patch",
      rigPath,
      "--set-translate-lock",
      "head=true",
      "--dry-run",
      "--json",
    ]);
    expect(dryLock.exitCode).toBe(0);
    expect((JSON.parse(dryLock.stdout) as PatchJsonOutput).written).toBe(false);

    const setLock = await runBin([
      "patch",
      rigPath,
      "--set-translate-lock",
      "head=true",
      "--set-translate-lock",
      "body_root=false",
      "--json",
    ]);
    expect(setLock.exitCode).toBe(0);
    expect((JSON.parse(setLock.stdout) as PatchJsonOutput).written).toBe(true);
    expect((await runBin(["validate", dir, "--strict"])).exitCode).toBe(0);

    const clearLock = await runBin([
      "patch",
      rigPath,
      "--set-translate-lock",
      "head=default",
      "--set-translate-lock",
      "body_root=default",
      "--json",
    ]);
    expect(clearLock.exitCode).toBe(0);

    const rigBeforeMove = await readFile(rigPath, "utf8");

    // 2. --move-with-pins on pose (--dry-run and real write) leaves rig untouched
    const dryPoseMove = await runBin([
      "patch",
      posePath,
      "--move-with-pins",
      "body_root=0,16",
      "--pin-ik",
      "left_leg_ik",
      "--pin-ik",
      "right_leg_ik",
      "--keep-level",
      "--dry-run",
      "--json",
    ]);
    expect(dryPoseMove.exitCode).toBe(0);
    const dryPoseOut = JSON.parse(dryPoseMove.stdout) as PatchJsonOutput;
    expect(dryPoseOut.written).toBe(false);
    expect(dryPoseOut.changes[0].op).toBe("move-with-pins");

    const poseMove = await runBin([
      "patch",
      posePath,
      "--move-with-pins",
      "body_root=0,16",
      "--pin-ik",
      "left_leg_ik",
      "--pin-ik",
      "right_leg_ik",
      "--keep-level",
      "--json",
    ]);
    expect(poseMove.exitCode).toBe(0);
    expect(await readFile(rigPath, "utf8")).toBe(rigBeforeMove);
    const updatedPose = JSON.parse(await readFile(posePath, "utf8")) as {
      nodes: Record<string, { x?: number; y?: number; rotation?: number }>;
    };
    expect(updatedPose.nodes.body_root).toMatchObject({ x: 0, y: 16 });
    expect(typeof updatedPose.nodes.left_leg.rotation).toBe("number");
    expect(typeof updatedPose.nodes.left_shin.rotation).toBe("number");
    expect(typeof updatedPose.nodes.left_foot.rotation).toBe("number");

    // 3. --move-with-pins on animation with explicit @wx,wy, --time, and --easing leaves rig untouched
    const animMove = await runBin([
      "patch",
      animPath,
      "--move-with-pins",
      "body_root=0,14",
      "--pin-ik",
      "left_leg_ik@222,396",
      "--pin-ik",
      "right_leg_ik@278,396",
      "--keep-level",
      "--time",
      "0.4",
      "--easing",
      "easeInOut",
      "--json",
    ]);
    expect(animMove.exitCode).toBe(0);
    expect(await readFile(rigPath, "utf8")).toBe(rigBeforeMove);
    expect((await runBin(["validate", dir, "--strict"])).exitCode).toBe(0);

    // 4. Exit 2 usage guards
    expect(
      (await runBin(["patch", posePath, "--set-translate-lock", "head=true"])).exitCode,
    ).toBe(2);
    expect(
      (await runBin(["patch", animPath, "--set-translate-lock", "head=true"])).exitCode,
    ).toBe(2);
    expect(
      (
        await runBin([
          "patch",
          rigPath,
          "--move-with-pins",
          "body_root=0,10",
          "--pin-ik",
          "left_leg_ik",
        ])
      ).exitCode,
    ).toBe(2);
    expect(
      (
        await runBin([
          "patch",
          animPath,
          "--move-with-pins",
          "body_root=0,10",
          "--pin-ik",
          "left_leg_ik",
        ])
      ).exitCode,
    ).toBe(2);
    expect(
      (
        await runBin([
          "patch",
          posePath,
          "--move-with-pins",
          "body_root=0,10",
          "--pin-ik",
          "left_leg_ik",
          "--time",
          "0.5",
        ])
      ).exitCode,
    ).toBe(2);
    expect(
      (
        await runBin([
          "patch",
          posePath,
          "--move-with-pins",
          "body_root=0,10",
          "--pin-ik",
          "left_leg_ik",
          "--easing",
          "easeIn",
        ])
      ).exitCode,
    ).toBe(2);

    // 5. Exit 1 domain errors: missing node, shape node on set-translate-lock, missing IK chain
    expect(
      (await runBin(["patch", rigPath, "--set-translate-lock", "nonexistent=true"])).exitCode,
    ).toBe(1);
    expect(
      (
        await runBin([
          "patch",
          posePath,
          "--move-with-pins",
          "body_root=0,10",
          "--pin-ik",
          "no_such_chain",
        ])
      ).exitCode,
    ).toBe(1);
    expect(
      (
        await runBin([
          "patch",
          posePath,
          "--move-with-pins",
          "no_such_node=0,10",
          "--pin-ik",
          "left_leg_ik",
        ])
      ).exitCode,
    ).toBe(1);
  });

  it("supports --set-step-hold, --bake-step-hold, --bake-spring, and cubic-bezier(...) in --set-keyframe without touching rig", async () => {
    const dir = await makeTempCopyOfMascot();
    const rigPath = path.join(dir, "rig.vstudio.json");
    const posePath = path.join(dir, "poses/happy.pose.json");
    const animPath = path.join(dir, "animations/wave.anim.json");
    const rigBefore = await readFile(rigPath, "utf8");

    // 1. --dry-run preview with --set-step-hold, cubic-bezier --set-keyframe, and --bake-spring
    const dryRes = await runBin([
      "patch",
      animPath,
      "--set-step-hold",
      "2",
      "--set-keyframe",
      "node=head,prop=rotation,time=0.5,value=12,easing=cubic-bezier(0.34,1.56,0.64,1)",
      "--bake-spring",
      "antenna:head:stiffness=140,damping=12,amplitude=0.5",
      "--dry-run",
      "--json",
    ]);
    expect(dryRes.exitCode).toBe(0);
    const dryOut = JSON.parse(dryRes.stdout) as {
      ok: boolean;
      written: boolean;
      document: { stepHold?: number; tracks: Array<{ nodeId: string; property: string }> };
    };
    expect(dryOut.ok).toBe(true);
    expect(dryOut.written).toBe(false);
    expect(dryOut.document.stepHold).toBe(2);
    expect(
      dryOut.document.tracks.some(
        (t) => t.nodeId === "antenna" && t.property === "rotation",
      ),
    ).toBe(true);

    // 2. Write atomically and verify rig is untouched + passes strict validation
    const writeRes = await runBin([
      "patch",
      animPath,
      "--set-step-hold",
      "2",
      "--set-keyframe",
      "node=head,prop=rotation,time=0.5,value=12,easing=cubic-bezier(0.34,1.56,0.64,1)",
      "--bake-spring",
      "antenna:head:stiffness=140,damping=12,amplitude=0.5",
      "--json",
    ]);
    expect(writeRes.exitCode).toBe(0);
    expect(await readFile(rigPath, "utf8")).toBe(rigBefore);
    expect((await runBin(["validate", dir, "--strict"])).exitCode).toBe(0);

    // 3. --bake-step-hold 2 bakes stepped keyframes and clears stepHold
    const bakeRes = await runBin([
      "patch",
      animPath,
      "--bake-step-hold",
      "2",
      "--json",
    ]);
    expect(bakeRes.exitCode).toBe(0);
    const bakedAnim = JSON.parse(await readFile(animPath, "utf8")) as {
      stepHold?: number;
    };
    expect(bakedAnim.stepHold).toBeUndefined();

    // 4. Exit 2 on rig/pose targets
    expect(
      (await runBin(["patch", rigPath, "--set-step-hold", "2"])).exitCode,
    ).toBe(2);
    expect(
      (await runBin(["patch", posePath, "--bake-spring", "antenna:head"])).exitCode,
    ).toBe(2);
  });
});


