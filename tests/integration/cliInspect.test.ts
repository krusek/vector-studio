import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type {
  InspectCharacterJsonOutput,
  InspectErrorJsonOutput,
  InspectNodeJsonOutput,
  InspectPoseJsonOutput,
} from "../../src/cli/commands/inspect";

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
  const dir = await mkdtemp(path.join(tmpdir(), "vstudio-inspect-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("vstudio inspect (integration)", () => {
  it("inspects characters/monkeysee compactly (<= 10% raw rig size, no raw path dumps)", async () => {
    const rawRig = await readFile(
      path.join(REPO_ROOT, "characters/monkeysee/rig.vstudio.json"),
      "utf8",
    );

    const human = await runBin(["inspect", "characters/monkeysee"]);
    expect(human.exitCode).toBe(0);
    expect(human.stdout.length).toBeLessThanOrEqual(rawRig.length * 0.1);

    const jsonRes = await runBin(["inspect", "characters/monkeysee", "--json"]);
    expect(jsonRes.exitCode).toBe(0);
    expect(jsonRes.stderr).toBe("");
    const parsed = JSON.parse(jsonRes.stdout) as InspectCharacterJsonOutput;
    expect(parsed.command).toBe("inspect");
    expect(parsed.ok).toBe(true);
    expect(parsed.targetKind).toBe("character");
    expect(parsed.rig.stats.totalNodes).toBeGreaterThan(10);
    expect(JSON.stringify(parsed)).not.toContain('"d":');
    expect(JSON.stringify(parsed.rig).length).toBeLessThanOrEqual(
      rawRig.length * 0.25,
    );
    expect(JSON.stringify(parsed).length).toBeLessThanOrEqual(
      rawRig.length * 0.35,
    );
  });

  it("inspects characters/starter-mascot and supports --node and --full-geometry", async () => {
    const charRes = await runBin([
      "inspect",
      "characters/starter-mascot",
      "--json",
    ]);
    expect(charRes.exitCode).toBe(0);
    const charOut = JSON.parse(charRes.stdout) as InspectCharacterJsonOutput;
    expect(charOut.poses.length).toBeGreaterThan(0);
    expect(charOut.animations.length).toBeGreaterThan(0);

    const nodeRes = await runBin([
      "inspect",
      "characters/starter-mascot",
      "--node",
      "root",
      "--json",
    ]);
    expect(nodeRes.exitCode).toBe(0);
    expect(nodeRes.stderr).toBe("");
    const nodeOut = JSON.parse(nodeRes.stdout) as InspectNodeJsonOutput;
    expect(nodeOut.targetKind).toBe("node");
    expect(nodeOut.node.id).toBe("root");
    expect(nodeOut.node.parentId).toBeNull();
  });

  it("exits 1 with InspectErrorJsonOutput when --node does not exist", async () => {
    const res = await runBin([
      "inspect",
      "characters/starter-mascot",
      "--node",
      "missing_limb",
      "--json",
    ]);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toBe("");
    const parsed = JSON.parse(res.stdout) as InspectErrorJsonOutput;
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain("missing_limb");
  });

  it("inspects standalone pose with broken rig reference and exits 0 with rigResolved: false", async () => {
    const dir = await makeTempDir();
    const posePath = path.join(dir, "orphan.pose.json");
    await writeFile(
      posePath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "pose",
        name: "Detached",
        rig: "./missing.vstudio.json",
        nodes: { arm: { rotation: 15 } },
      }),
    );

    const res = await runBin(["inspect", posePath, "--json"]);
    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe("");
    const parsed = JSON.parse(res.stdout) as InspectPoseJsonOutput;
    expect(parsed.ok).toBe(true);
    expect(parsed.targetKind).toBe("pose");
    expect(parsed.pose.rigResolved).toBe(false);
    expect(parsed.pose.rigError).toBeTruthy();
  });

  it("exits 2 on --node/--full-geometry against pose/animation or non-character directories", async () => {
    const poseMismatch = await runBin([
      "inspect",
      "characters/starter-mascot/poses/wave-high.pose.json",
      "--node",
      "root",
      "--json",
    ]);
    expect(poseMismatch.exitCode).toBe(2);
    expect(poseMismatch.stdout).toBe("");
    expect(poseMismatch.stderr).toMatch(/only supported on rig/);

    const workspaceRes = await runBin(["inspect", "characters/", "--json"]);
    expect(workspaceRes.exitCode).toBe(2);
    expect(workspaceRes.stdout).toBe("");
    expect(workspaceRes.stderr).toMatch(/character folders/i);

    const emptyDir = await makeTempDir();
    const emptyRes = await runBin(["inspect", emptyDir, "--json"]);
    expect(emptyRes.exitCode).toBe(2);
    expect(emptyRes.stdout).toBe("");
  });

  it("annotates swap slots in human and JSON inspect output including --node", async () => {
    const humanMascot = await runBin(["inspect", "characters/starter-mascot"]);
    expect(humanMascot.exitCode).toBe(0);
    expect(humanMascot.stdout).toContain(
      "[slot: active=eyes_neutral | variants: eyes_neutral, eyes_happy, eyes_blink, eyes_wide]",
    );
    expect(humanMascot.stdout).toContain(
      "[slot: active=mouth_smile | variants: mouth_smile, mouth_open, mouth_o]",
    );

    const nodeEyes = await runBin([
      "inspect",
      "characters/starter-mascot",
      "--node",
      "eyes",
    ]);
    expect(nodeEyes.exitCode).toBe(0);
    expect(nodeEyes.stdout).toContain(
      "Slot: true (active: eyes_neutral | variants: eyes_neutral, eyes_happy, eyes_blink, eyes_wide)",
    );

    const nodeEyesJson = await runBin([
      "inspect",
      "characters/starter-mascot",
      "--node",
      "eyes",
      "--json",
    ]);
    expect(nodeEyesJson.exitCode).toBe(0);
    const parsedNode = JSON.parse(nodeEyesJson.stdout) as InspectNodeJsonOutput;
    expect(parsedNode.node.slot).toBe(true);
    expect(parsedNode.node.activeVariant).toBe("eyes_neutral");
    expect(parsedNode.node.variants).toEqual([
      "eyes_neutral",
      "eyes_happy",
      "eyes_blink",
      "eyes_wide",
    ]);

    const waveAnim = await runBin([
      "inspect",
      "characters/starter-mascot/animations/wave.anim.json",
    ]);
    expect(waveAnim.exitCode).toBe(0);
    expect(waveAnim.stdout).toContain("eyes.variant:");
    expect(waveAnim.stdout).toContain("variants=[eyes_neutral, eyes_happy, eyes_blink]");
  });

  it("displays clipBy and zIndex in human and JSON inspect output on monkeysee", async () => {
    const humanMonkey = await runBin(["inspect", "characters/monkeysee"]);
    expect(humanMonkey.exitCode).toBe(0);
    expect(humanMonkey.stdout).toContain("clipBy=left_eye_sclera");
    expect(humanMonkey.stdout).toContain("clipBy=right_eye_sclera");

    const nodeHuman = await runBin([
      "inspect",
      "characters/monkeysee",
      "--node",
      "left_eye_pupil",
    ]);
    expect(nodeHuman.exitCode).toBe(0);
    expect(nodeHuman.stdout).toContain("ClipBy: left_eye_sclera");

    const nodeJson = await runBin([
      "inspect",
      "characters/monkeysee",
      "--node",
      "left_eye_pupil",
      "--json",
    ]);
    expect(nodeJson.exitCode).toBe(0);
    const parsed = JSON.parse(nodeJson.stdout) as InspectNodeJsonOutput;
    expect(parsed.node.clipBy).toBe("left_eye_sclera");

    const jumpAnim = await runBin([
      "inspect",
      "characters/monkeysee/animations/jump-cheer.anim.json",
    ]);
    expect(jumpAnim.exitCode).toBe(0);
    expect(jumpAnim.stdout).toContain("tail_base.zIndex:");
  });

  it("displays rot=[min,max], IK Chains summary, and deformer annotations in human and JSON inspect output", async () => {
    // 1. Bundled Pip the Bot exposes elbow/knee rot limits and arm + leg IK chains
    const pipHuman = await runBin(["inspect", "characters/starter-mascot"]);
    expect(pipHuman.exitCode).toBe(0);
    expect(pipHuman.stdout).toContain("rot=[-45,145]");
    expect(pipHuman.stdout).toContain("rot=[-145,45]");
    expect(pipHuman.stdout).toContain("rot=[-120,45]");
    expect(pipHuman.stdout).toContain("rot=[-45,120]");
    expect(pipHuman.stdout).toContain("IK Chains (4):");
    expect(pipHuman.stdout).toContain(
      'left_arm_ik "Left Arm IK": left_upper_arm -> left_forearm -> left_hand (bend=1, enabled=true)',
    );
    expect(pipHuman.stdout).toContain(
      'right_arm_ik "Right Arm IK": right_upper_arm -> right_forearm -> right_hand (bend=-1, enabled=true)',
    );
    expect(pipHuman.stdout).toContain(
      'left_leg_ik "Left Leg IK": left_leg -> left_shin -> left_foot (bend=-1, enabled=true)',
    );
    expect(pipHuman.stdout).toContain(
      'right_leg_ik "Right Leg IK": right_leg -> right_shin -> right_foot (bend=1, enabled=true)',
    );

    const pipJson = await runBin([
      "inspect",
      "characters/starter-mascot/rig.vstudio.json",
      "--json",
    ]);
    expect(pipJson.exitCode).toBe(0);
    const parsedPip = JSON.parse(pipJson.stdout) as {
      rig: { ikChains?: Array<{ id: string }> };
    };
    expect(parsedPip.rig.ikChains?.map((c) => c.id)).toEqual([
      "left_arm_ik",
      "right_arm_ik",
      "left_leg_ik",
      "right_leg_ik",
    ]);

    // 2. --node on constrained forearm
    const forearmNode = await runBin([
      "inspect",
      "characters/monkeysee",
      "--node",
      "left_forearm",
    ]);
    expect(forearmNode.exitCode).toBe(0);
    expect(forearmNode.stdout).toContain("Constraints: rot=[-45,145]");

    // 3. Rig with curve deformer
    const dir = await makeTempDir();
    const deformRig = path.join(dir, "rig.vstudio.json");
    await writeFile(
      deformRig,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "DeformInspect",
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
              id: "b0",
              name: "B0",
              type: "group",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [],
            },
            {
              id: "b1",
              name: "B1",
              type: "group",
              visible: true,
              pivot: { x: 100, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              children: [],
            },
            {
              id: "ribbon",
              name: "Ribbon",
              type: "shape",
              visible: true,
              pivot: { x: 50, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              geometry: { kind: "path", d: "M 0 0 L 100 0" },
              style: { fill: "none", stroke: "#000", strokeWidth: 4 },
              deformer: { type: "curve", boneIds: ["b0", "b1"], falloff: 1.5 },
            },
          ],
        },
      }),
    );

    const deformHuman = await runBin(["inspect", deformRig]);
    expect(deformHuman.exitCode).toBe(0);
    expect(deformHuman.stdout).toContain("deformer=[b0,b1] falloff=1.5");

    const deformNodeJson = await runBin([
      "inspect",
      deformRig,
      "--node",
      "ribbon",
      "--json",
    ]);
    expect(deformNodeJson.exitCode).toBe(0);
    const parsedDeformNode = JSON.parse(deformNodeJson.stdout) as InspectNodeJsonOutput;
    expect(parsedDeformNode.node.deformer).toEqual({
      type: "curve",
      boneIds: ["b0", "b1"],
      falloff: 1.5,
    });
  });

  it("displays explicit lockTranslate=true|false in human & JSON inspect output and omits when auto", async () => {
    const dir = await makeTempDir();
    const lockRig = path.join(dir, "rig.vstudio.json");
    await writeFile(
      lockRig,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "rig",
        name: "LockInspect",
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
              id: "locked_grp",
              name: "Locked",
              type: "group",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              constraints: { lockTranslate: true },
              children: [],
            },
            {
              id: "unlocked_grp",
              name: "Unlocked",
              type: "group",
              visible: true,
              pivot: { x: 0, y: 0 },
              transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 },
              constraints: { lockTranslate: false },
              children: [],
            },
            {
              id: "auto_grp",
              name: "Auto",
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

    const human = await runBin(["inspect", lockRig]);
    expect(human.exitCode).toBe(0);
    expect(human.stdout).toContain('locked_grp (group(0)) "Locked" lockTranslate=true');
    expect(human.stdout).toContain('unlocked_grp (group(0)) "Unlocked" lockTranslate=false');
    expect(human.stdout).not.toContain('auto_grp (group(0)) "Auto" lockTranslate=');

    const lockedNode = await runBin(["inspect", lockRig, "--node", "locked_grp"]);
    expect(lockedNode.exitCode).toBe(0);
    expect(lockedNode.stdout).toContain("Translate lock: locked");

    const unlockedNode = await runBin(["inspect", lockRig, "--node", "unlocked_grp"]);
    expect(unlockedNode.exitCode).toBe(0);
    expect(unlockedNode.stdout).toContain("Translate lock: unlocked");

    const autoNode = await runBin(["inspect", lockRig, "--node", "auto_grp"]);
    expect(autoNode.exitCode).toBe(0);
    expect(autoNode.stdout).not.toContain("Translate lock:");

    const nodeJson = await runBin(["inspect", lockRig, "--node", "locked_grp", "--json"]);
    expect(nodeJson.exitCode).toBe(0);
    const parsed = JSON.parse(nodeJson.stdout) as InspectNodeJsonOutput;
    expect(parsed.node.constraints?.lockTranslate).toBe(true);
  });

  it("displays stepHold (on 2s) and custom cubic-bezier easings in animation inspect text and JSON output", async () => {
    const dir = await makeTempDir();
    const animPath = path.join(dir, "polish.anim.json");
    await writeFile(
      animPath,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "animation",
        name: "Polish Inspect",
        rig: "../rig.vstudio.json",
        duration: 1.0,
        fps: 24,
        loop: true,
        stepHold: 2,
        tracks: [
          {
            nodeId: "head",
            property: "rotation",
            keyframes: [
              { time: 0, value: 0, easing: "cubic-bezier(0.34,1.56,0.64,1)" },
              { time: 1, value: 15, easing: "linear" },
            ],
          },
        ],
      }),
    );

    const human = await runBin(["inspect", animPath]);
    expect(human.exitCode).toBe(0);
    expect(human.stdout).toContain("on 2s (stepHold=2)");
    expect(human.stdout).toContain("cubic-bezier(0.34,1.56,0.64,1)");

    const jsonRes = await runBin(["inspect", animPath, "--json"]);
    expect(jsonRes.exitCode).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout) as {
      animation: {
        stepHold?: number;
        tracks: Array<{ easings?: string[] }>;
      };
    };
    expect(parsed.animation.stepHold).toBe(2);
    expect(parsed.animation.tracks[0].easings).toEqual([
      "cubic-bezier(0.34,1.56,0.64,1)",
    ]);
  });
});
