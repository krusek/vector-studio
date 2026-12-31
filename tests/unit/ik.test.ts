import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateScene } from "../../src/core/evaluate";
import {
  clampRotationToConstraint,
  getIkChainRestLengths,
  getNodeWorldAngle,
  isLegIkChain,
  isNodeTranslateLocked,
  solvePinnedIkAfterParentMove,
  solveTwoBoneIk,
  type PinnedIkTarget,
} from "../../src/core/ik";
import { applyMatrixToPoint, composeLocalMatrix } from "../../src/core/math";
import { parseRigJson } from "../../src/core/schema";
import {
  DEFAULT_TRANSFORM,
  type GroupNode,
  type IkChain,
  type RigDocument,
  type RotationConstraint,
} from "../../src/core/types";

function makeArmRig(options?: {
  rootTransform?: Partial<typeof DEFAULT_TRANSFORM>;
  upperPivot?: { x: number; y: number };
  lowerPivot?: { x: number; y: number };
  effectorPivot?: { x: number; y: number };
  upperConstraint?: RotationConstraint;
  lowerConstraint?: RotationConstraint;
  bendDirection?: 1 | -1;
  enabled?: boolean;
}): RigDocument {
  const upperPivot = options?.upperPivot ?? { x: 100, y: 100 };
  const lowerPivot = options?.lowerPivot ?? { x: 100, y: 160 };
  const effectorPivot = options?.effectorPivot ?? { x: 100, y: 200 };

  const effector: GroupNode = {
    id: "hand",
    name: "Hand",
    type: "group",
    visible: true,
    pivot: effectorPivot,
    transform: { ...DEFAULT_TRANSFORM },
    children: [],
  };

  const lower: GroupNode = {
    id: "forearm",
    name: "Forearm",
    type: "group",
    visible: true,
    pivot: lowerPivot,
    transform: { ...DEFAULT_TRANSFORM },
    ...(options?.lowerConstraint
      ? { constraints: { rotation: options.lowerConstraint } }
      : {}),
    children: [effector],
  };

  const upper: GroupNode = {
    id: "upper_arm",
    name: "Upper Arm",
    type: "group",
    visible: true,
    pivot: upperPivot,
    transform: { ...DEFAULT_TRANSFORM },
    ...(options?.upperConstraint
      ? { constraints: { rotation: options.upperConstraint } }
      : {}),
    children: [lower],
  };

  const chain: IkChain = {
    id: "arm_ik",
    name: "Arm IK",
    upperId: "upper_arm",
    lowerId: "forearm",
    effectorId: "hand",
    bendDirection: options?.bendDirection ?? 1,
    ...(options?.enabled !== undefined ? { enabled: options.enabled } : {}),
  };

  return {
    schemaVersion: "1.0",
    type: "rig",
    name: "IK Test Rig",
    canvas: { width: 400, height: 400, background: "transparent" },
    root: {
      id: "root",
      name: "Root",
      type: "group",
      visible: true,
      pivot: { x: 100, y: 100 },
      transform: { ...DEFAULT_TRANSFORM, ...(options?.rootTransform ?? {}) },
      children: [upper],
    },
    ikChains: [chain],
  };
}

describe("clampRotationToConstraint", () => {
  it("returns unchanged degrees when no constraint is provided", () => {
    expect(clampRotationToConstraint(125)).toEqual({ value: 125, clamped: false });
  });

  it("clamps below min and above max while preserving in-range values", () => {
    const c: RotationConstraint = { min: -45, max: 145 };
    expect(clampRotationToConstraint(30, c)).toEqual({ value: 30, clamped: false });
    expect(clampRotationToConstraint(-90, c)).toEqual({ value: -45, clamped: true });
    expect(clampRotationToConstraint(200, c)).toEqual({ value: 145, clamped: true });
  });
});

describe("getIkChainRestLengths", () => {
  it("computes exact rest bone lengths L1 and L2", () => {
    const rig = makeArmRig();
    const lengths = getIkChainRestLengths(rig, rig.ikChains![0]);
    expect(lengths).not.toBeNull();
    expect(lengths!.upperLength).toBeCloseTo(60, 6);
    expect(lengths!.lowerLength).toBeCloseTo(40, 6);
  });

  it("returns null when a referenced node is missing", () => {
    const rig = makeArmRig();
    const broken: IkChain = { ...rig.ikChains![0], effectorId: "missing" };
    expect(getIkChainRestLengths(rig, broken)).toBeNull();
  });
});

describe("solveTwoBoneIk", () => {
  it("hits reachable targets within < 1e-3 px and matches evaluateScene forward kinematics", () => {
    const rig = makeArmRig();
    const evaluated = evaluateScene(rig);
    const target = { x: 150, y: 150 }; // dist = sqrt(50^2 + 50^2) ~= 70.71 in [20, 100]

    const res = solveTwoBoneIk(rig, evaluated, "arm_ik", target);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.reachable).toBe(true);
    expect(res.clamped).toBe(false);
    expect(Math.hypot(res.effectorWorld.x - target.x, res.effectorWorld.y - target.y)).toBeLessThan(1e-3);

    // Re-evaluating with the solved FK rotations lands the hand pivot on target
    const verify = evaluateScene(rig, {
      pose: {
        schemaVersion: "1.0",
        type: "pose",
        name: "Solved",
        rig: "rig.vstudio.json",
        nodes: {
          upper_arm: { rotation: res.upperRotation },
          forearm: { rotation: res.lowerRotation },
        },
      },
    });
    const handEval = verify.nodes.get("hand")!;
    const handWorld = applyMatrixToPoint(handEval.worldMatrix, handEval.node.pivot);
    expect(Math.hypot(handWorld.x - target.x, handWorld.y - target.y)).toBeLessThan(1e-3);
  });

  it("clamps over-extended (d > L1 + L2) and under-extended (d < |L1 - L2|) targets cleanly", () => {
    const rig = makeArmRig(); // L1 = 60, L2 = 40, minReach = 20, maxReach = 100
    const evaluated = evaluateScene(rig);

    // Over-extended: 250 px to the right of shoulder (100, 100)
    const farRes = solveTwoBoneIk(rig, evaluated, "arm_ik", { x: 350, y: 100 });
    expect(farRes.ok).toBe(true);
    if (!farRes.ok) return;
    expect(farRes.reachable).toBe(false);
    expect(farRes.lowerRotation).toBeCloseTo(0, 3);
    expect(farRes.effectorWorld.x).toBeCloseTo(200, 2);
    expect(farRes.effectorWorld.y).toBeCloseTo(100, 2);

    // Under-extended: 5 px below shoulder (< |60 - 40| = 20)
    const nearRes = solveTwoBoneIk(rig, evaluated, "arm_ik", { x: 100, y: 105 });
    expect(nearRes.ok).toBe(true);
    if (!nearRes.ok) return;
    expect(nearRes.reachable).toBe(false);
    expect(Math.abs(nearRes.lowerRotation)).toBeCloseTo(180, 3);
    expect(nearRes.effectorWorld.x).toBeCloseTo(100, 2);
    expect(nearRes.effectorWorld.y).toBeCloseTo(120, 2);
  });

  it("respects bendDirection 1 vs -1 and runtime options.bendDirection override", () => {
    const rig = makeArmRig({ bendDirection: 1 });
    const evaluated = evaluateScene(rig);
    const target = { x: 100, y: 170 };

    const cwRes = solveTwoBoneIk(rig, evaluated, "arm_ik", target);
    const ccwRes = solveTwoBoneIk(rig, evaluated, "arm_ik", target, {
      bendDirection: -1,
    });
    expect(cwRes.ok && ccwRes.ok).toBe(true);
    if (!cwRes.ok || !ccwRes.ok) return;

    expect(cwRes.lowerRotation).toBeGreaterThan(0);
    expect(ccwRes.lowerRotation).toBeLessThan(0);
    expect(cwRes.lowerRotation).toBeCloseTo(-ccwRes.lowerRotation, 3);
    expect(Math.hypot(cwRes.effectorWorld.x - target.x, cwRes.effectorWorld.y - target.y)).toBeLessThan(1e-3);
    expect(Math.hypot(ccwRes.effectorWorld.x - target.x, ccwRes.effectorWorld.y - target.y)).toBeLessThan(1e-3);
  });

  it("solves accurately under translated, rotated, uniformly scaled, non-uniformly scaled, and mirrored parents", () => {
    const configs: Array<Partial<typeof DEFAULT_TRANSFORM>> = [
      { x: 45, y: -30 },
      { x: 20, y: 15, rotation: 35 },
      { scaleX: 1.5, scaleY: 1.5, rotation: -20 },
      { scaleX: 1.4, scaleY: 0.8, x: 10, y: 20 },
      { scaleX: -1, scaleY: 1, x: 30, rotation: 15 },
    ];

    for (const rootTransform of configs) {
      const rig = makeArmRig({ rootTransform });
      const evaluated = evaluateScene(rig);
      // Compute a reachable point in parent space, then transform to world space
      const rootWorld = evaluated.nodes.get("root")!.worldMatrix;
      const target = applyMatrixToPoint(rootWorld, { x: 145, y: 155 });

      const res = solveTwoBoneIk(rig, evaluated, "arm_ik", target);
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      expect(res.reachable).toBe(true);
      expect(
        Math.hypot(res.effectorWorld.x - target.x, res.effectorWorld.y - target.y),
      ).toBeLessThan(1e-2);
    }
  });

  it("clamps lower joint rotation limit first, re-aims upper joint, and clamps upper joint limit", () => {
    const rig = makeArmRig({
      bendDirection: 1,
      lowerConstraint: { min: 0, max: 30 },
      upperConstraint: { min: -120, max: 120 },
    });
    const evaluated = evaluateScene(rig);
    // Target close to shoulder demands elbow bend > 90°, which gets clamped to 30°
    const res = solveTwoBoneIk(rig, evaluated, "arm_ik", { x: 100, y: 150 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.clamped).toBe(true);
    expect(res.lowerRotation).toBe(30);
    // Upper rotation should have re-aimed so the effector vector points straight toward (100, 150) (downwards)
    expect(res.effectorWorld.x).toBeCloseTo(100, 1);
    expect(res.effectorWorld.y).toBeGreaterThan(150);
  });

  it("handles degenerate zero-length bones and target-on-pivot without NaN", () => {
    // L1 === 0, L2 > 0
    const zeroUpperRig = makeArmRig({
      upperPivot: { x: 100, y: 100 },
      lowerPivot: { x: 100, y: 100 },
      effectorPivot: { x: 100, y: 150 },
    });
    const r1 = solveTwoBoneIk(zeroUpperRig, evaluateScene(zeroUpperRig), "arm_ik", {
      x: 150,
      y: 100,
    });
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(Number.isFinite(r1.upperRotation)).toBe(true);
      expect(Number.isFinite(r1.lowerRotation)).toBe(true);
      expect(r1.effectorWorld.x).toBeCloseTo(150, 2);
    }

    // L2 === 0, L1 > 0
    const zeroLowerRig = makeArmRig({
      upperPivot: { x: 100, y: 100 },
      lowerPivot: { x: 100, y: 160 },
      effectorPivot: { x: 100, y: 160 },
    });
    const r2 = solveTwoBoneIk(zeroLowerRig, evaluateScene(zeroLowerRig), "arm_ik", {
      x: 160,
      y: 100,
    });
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(Number.isFinite(r2.upperRotation)).toBe(true);
      expect(Number.isFinite(r2.lowerRotation)).toBe(true);
      expect(r2.effectorWorld.x).toBeCloseTo(160, 2);
    }

    // Both bones zero
    const bothZeroRig = makeArmRig({
      upperPivot: { x: 100, y: 100 },
      lowerPivot: { x: 100, y: 100 },
      effectorPivot: { x: 100, y: 100 },
    });
    const r3 = solveTwoBoneIk(bothZeroRig, evaluateScene(bothZeroRig), "arm_ik", {
      x: 200,
      y: 200,
    });
    expect(r3.ok).toBe(true);
    if (r3.ok) {
      expect(r3.reachable).toBe(false);
      expect(Number.isFinite(r3.upperRotation)).toBe(true);
    }

    // Target directly on shoulder pivot (d === 0)
    const normalRig = makeArmRig();
    const r4 = solveTwoBoneIk(normalRig, evaluateScene(normalRig), "arm_ik", {
      x: 100,
      y: 100,
    });
    expect(r4.ok).toBe(true);
    if (r4.ok) {
      expect(Number.isFinite(r4.upperRotation)).toBe(true);
      expect(Math.abs(r4.lowerRotation)).toBe(180);
    }
  });

  it("returns ok:false for missing or disabled chains", () => {
    const disabledRig = makeArmRig({ enabled: false });
    const ev = evaluateScene(disabledRig);

    const missing = solveTwoBoneIk(disabledRig, ev, "nonexistent", { x: 100, y: 150 });
    expect(missing.ok).toBe(false);

    const disabled = solveTwoBoneIk(disabledRig, ev, "arm_ik", { x: 100, y: 150 });
    expect(disabled.ok).toBe(false);
  });
});

function loadMonkeySeeRig(): RigDocument {
  const raw = readFileSync(
    path.resolve(process.cwd(), "characters/monkeysee/rig.vstudio.json"),
    "utf8",
  );
  const parsed = parseRigJson(raw);
  if (!parsed.ok) {
    throw new Error("Failed to parse monkeysee rig");
  }
  return parsed.data;
}

describe("isNodeTranslateLocked", () => {
  it("applies smart defaults across monkeysee rig", () => {
    const rig = loadMonkeySeeRig();
    // Root, direct children of root, slots, shapes, and missing nodes are unlocked
    expect(isNodeTranslateLocked(rig, rig.root.id)).toBe(false);
    expect(isNodeTranslateLocked(rig, "body_root")).toBe(false);
    expect(isNodeTranslateLocked(rig, "ground_shadow")).toBe(false);
    expect(isNodeTranslateLocked(rig, "eyes")).toBe(false);
    expect(isNodeTranslateLocked(rig, "mouth")).toBe(false);
    expect(isNodeTranslateLocked(rig, "left_eye_pupil")).toBe(false);
    expect(isNodeTranslateLocked(rig, "nonexistent")).toBe(false);

    // Nested non-slot groups are locked by default
    expect(isNodeTranslateLocked(rig, "head")).toBe(true);
    expect(isNodeTranslateLocked(rig, "torso")).toBe(true);
    expect(isNodeTranslateLocked(rig, "left_leg")).toBe(true);
    expect(isNodeTranslateLocked(rig, "left_shin")).toBe(true);
    expect(isNodeTranslateLocked(rig, "left_foot")).toBe(true);
    expect(isNodeTranslateLocked(rig, "left_upper_arm")).toBe(true);
    expect(isNodeTranslateLocked(rig, "tail_base")).toBe(true);
  });

  it("honors explicit constraints.lockTranslate overrides on any non-root GroupNode", () => {
    const rig = loadMonkeySeeRig();
    const bodyRoot = rig.root.children.find(
      (c): c is GroupNode => c.id === "body_root" && c.type === "group",
    )!;
    bodyRoot.constraints = { lockTranslate: true };
    const head = bodyRoot.children.find(
      (c): c is GroupNode => c.id === "head" && c.type === "group",
    )!;
    head.constraints = { lockTranslate: false };

    expect(isNodeTranslateLocked(rig, "body_root")).toBe(true);
    expect(isNodeTranslateLocked(rig, "head")).toBe(false);
  });
});

describe("getNodeWorldAngle & isLegIkChain", () => {
  it("computes normalized world angles from affine matrices", () => {
    expect(getNodeWorldAngle(composeLocalMatrix({ ...DEFAULT_TRANSFORM, rotation: 0 }, { x: 0, y: 0 }))).toBe(0);
    expect(getNodeWorldAngle(composeLocalMatrix({ ...DEFAULT_TRANSFORM, rotation: 45 }, { x: 10, y: 20 }))).toBeCloseTo(45, 6);
    expect(getNodeWorldAngle(composeLocalMatrix({ ...DEFAULT_TRANSFORM, rotation: -135 }, { x: 0, y: 0 }))).toBeCloseTo(-135, 6);
    expect(getNodeWorldAngle(composeLocalMatrix({ ...DEFAULT_TRANSFORM, rotation: 270 }, { x: 0, y: 0 }))).toBeCloseTo(-90, 6);
  });

  it("classifies leg/foot chains accurately without false positives on arm/tail chains", () => {
    const base: IkChain = {
      id: "x",
      name: "X",
      upperId: "u",
      lowerId: "l",
      effectorId: "e",
      bendDirection: 1,
    };
    expect(isLegIkChain({ ...base, id: "left_leg_ik" })).toBe(true);
    expect(isLegIkChain({ ...base, id: "right_leg_ik" })).toBe(true);
    expect(isLegIkChain({ ...base, name: "Left Foot Chain" })).toBe(true);
    expect(isLegIkChain({ ...base, effectorId: "left_ankle" })).toBe(true);
    expect(isLegIkChain({ ...base, id: "shin_ik" })).toBe(true);
    expect(isLegIkChain({ ...base, id: "left_arm_ik", name: "Left Arm", effectorId: "left_hand" })).toBe(false);
    expect(isLegIkChain({ ...base, id: "tail_ik", name: "Tail", effectorId: "tail_tip" })).toBe(false);
  });
});

describe("solvePinnedIkAfterParentMove", () => {
  it("keeps both feet planted within < 1e-3 px and level within < 1e-3 deg when body_root drops by +24 px", () => {
    const rig = loadMonkeySeeRig();
    const restEval = evaluateScene(rig);
    const leftFootRest = restEval.nodes.get("left_foot")!;
    const rightFootRest = restEval.nodes.get("right_foot")!;

    const leftTarget = applyMatrixToPoint(leftFootRest.worldMatrix, leftFootRest.node.pivot);
    const rightTarget = applyMatrixToPoint(rightFootRest.worldMatrix, rightFootRest.node.pivot);

    const pins: Record<string, PinnedIkTarget> = {
      left_leg_ik: {
        targetWorld: leftTarget,
        keepEffectorLevel: true,
        initialEffectorWorldAngle: getNodeWorldAngle(leftFootRest.worldMatrix),
      },
      right_leg_ik: {
        targetWorld: rightTarget,
        keepEffectorLevel: true,
        initialEffectorWorldAngle: getNodeWorldAngle(rightFootRest.worldMatrix),
      },
    };

    const movedPose = {
      schemaVersion: "1.0" as const,
      type: "pose" as const,
      name: "Crouch",
      rig: "../rig.vstudio.json",
      nodes: { body_root: { y: 24 } },
    };
    const evalAfterMove = evaluateScene(rig, { pose: movedPose });
    const result = solvePinnedIkAfterParentMove(rig, evalAfterMove, pins, ["body_root"]);

    expect(result.skipped).toHaveLength(0);
    expect(result.solved).toHaveLength(2);

    const poseNodes: Record<string, { x?: number; y?: number; rotation?: number }> = {
      body_root: { y: 24 },
    };
    for (const entry of result.solved) {
      expect(entry.reachable).toBe(true);
      expect(entry.effectorRotation).toBeDefined();
      poseNodes[entry.upperId] = { rotation: entry.upperRotation };
      poseNodes[entry.lowerId] = { rotation: entry.lowerRotation };
      poseNodes[entry.effectorId] = { rotation: entry.effectorRotation };
    }

    const verifyEval = evaluateScene(rig, {
      pose: { ...movedPose, nodes: poseNodes },
    });

    for (const [id, expectedWorld] of [
      ["left_foot", leftTarget],
      ["right_foot", rightTarget],
    ] as const) {
      const footEval = verifyEval.nodes.get(id)!;
      const footWorld = applyMatrixToPoint(footEval.worldMatrix, footEval.node.pivot);
      expect(Math.hypot(footWorld.x - expectedWorld.x, footWorld.y - expectedWorld.y)).toBeLessThan(1e-3);
      expect(Math.abs(getNodeWorldAngle(footEval.worldMatrix))).toBeLessThan(1e-3);
    }
  });

  it("maintains level effectors under body_root rotation and mirrored scaleX=-1 parent", () => {
    for (const bodyTransform of [
      { y: 12, rotation: 15 },
      { y: 14, scaleX: -1, scaleY: 1, rotation: -10 },
    ]) {
      const rig = loadMonkeySeeRig();
      const basePose = {
        schemaVersion: "1.0" as const,
        type: "pose" as const,
        name: "MirrorStart",
        rig: "../rig.vstudio.json",
        nodes: { body_root: { scaleX: bodyTransform.scaleX ?? 1, scaleY: bodyTransform.scaleY ?? 1 } },
      };
      const preEval = evaluateScene(rig, { pose: basePose });
      const leftFootPre = preEval.nodes.get("left_foot")!;
      const leftTarget = applyMatrixToPoint(leftFootPre.worldMatrix, leftFootPre.node.pivot);
      const initialAngle = getNodeWorldAngle(leftFootPre.worldMatrix);

      const postPose = {
        ...basePose,
        nodes: { body_root: bodyTransform },
      };
      const postEval = evaluateScene(rig, { pose: postPose });
      const solved = solvePinnedIkAfterParentMove(
        rig,
        postEval,
        {
          left_leg_ik: {
            targetWorld: leftTarget,
            keepEffectorLevel: true,
            initialEffectorWorldAngle: initialAngle,
          },
        },
        ["body_root"],
      );
      expect(solved.solved).toHaveLength(1);
      const entry = solved.solved[0];
      expect(entry.reachable).toBe(true);

      const verifyEval = evaluateScene(rig, {
        pose: {
          ...postPose,
          nodes: {
            body_root: bodyTransform,
            [entry.upperId]: { rotation: entry.upperRotation },
            [entry.lowerId]: { rotation: entry.lowerRotation },
            [entry.effectorId]: { rotation: entry.effectorRotation },
          },
        },
      });
      const footAfter = verifyEval.nodes.get("left_foot")!;
      const angleDiff = Math.abs(getNodeWorldAngle(footAfter.worldMatrix) - initialAngle);
      const wrappedDiff = Math.min(angleDiff, 360 - angleDiff);
      expect(wrappedDiff).toBeLessThan(1e-2);
    }
  });

  it("clamps effector rotation to effectorId.constraints.rotation with effectorClamped: true", () => {
    const rig = loadMonkeySeeRig();
    const restEval = evaluateScene(rig);
    const leftFootNode = restEval.nodes.get("left_foot")!.node as GroupNode;
    leftFootNode.constraints = { rotation: { min: -5, max: 5 } };

    const leftTarget = applyMatrixToPoint(
      restEval.nodes.get("left_foot")!.worldMatrix,
      leftFootNode.pivot,
    );
    const movedEval = evaluateScene(rig, {
      pose: {
        schemaVersion: "1.0",
        type: "pose",
        name: "DeepCrouch",
        rig: "../rig.vstudio.json",
        nodes: { body_root: { y: 24 } },
      },
    });
    const res = solvePinnedIkAfterParentMove(rig, movedEval, {
      left_leg_ik: {
        targetWorld: leftTarget,
        keepEffectorLevel: true,
        initialEffectorWorldAngle: 0,
      },
    });
    expect(res.solved).toHaveLength(1);
    expect(res.solved[0].effectorClamped).toBe(true);
    expect(Math.abs(res.solved[0].effectorRotation!)).toBeLessThanOrEqual(5);
  });

  it("stretches cleanly beyond reach (d > L1 + L2) and floor compression (d < |L1 - L2|) without NaN and re-plants cleanly", () => {
    const rig = loadMonkeySeeRig();
    const restEval = evaluateScene(rig);
    const leftFootRest = restEval.nodes.get("left_foot")!;
    const leftTarget = applyMatrixToPoint(leftFootRest.worldMatrix, leftFootRest.node.pivot);
    const pin: Record<string, PinnedIkTarget> = {
      left_leg_ik: {
        targetWorld: leftTarget,
        keepEffectorLevel: true,
        initialEffectorWorldAngle: 0,
      },
    };

    // Over-extension: jump way up (y = -200)
    const jumpEval = evaluateScene(rig, {
      pose: {
        schemaVersion: "1.0",
        type: "pose",
        name: "Jump",
        rig: "../rig.vstudio.json",
        nodes: { body_root: { y: -200 } },
      },
    });
    const jumpRes = solvePinnedIkAfterParentMove(rig, jumpEval, pin, ["body_root"]);
    expect(jumpRes.solved).toHaveLength(1);
    expect(jumpRes.solved[0].reachable).toBe(false);
    expect(Number.isFinite(jumpRes.solved[0].upperRotation)).toBe(true);
    expect(Number.isFinite(jumpRes.solved[0].lowerRotation)).toBe(true);
    expect(Number.isFinite(jumpRes.solved[0].effectorRotation!)).toBe(true);

    // Floor compression: drop deep (y = +80)
    const squishEval = evaluateScene(rig, {
      pose: {
        schemaVersion: "1.0",
        type: "pose",
        name: "Squish",
        rig: "../rig.vstudio.json",
        nodes: { body_root: { y: 80 } },
      },
    });
    const squishRes = solvePinnedIkAfterParentMove(rig, squishEval, pin, ["body_root"]);
    expect(squishRes.solved).toHaveLength(1);
    expect(Number.isFinite(squishRes.solved[0].upperRotation)).toBe(true);
    expect(Number.isFinite(squishRes.solved[0].lowerRotation)).toBe(true);

    // Seamless re-plant when returning to reachable crouch (y = 16)
    const replantEval = evaluateScene(rig, {
      pose: {
        schemaVersion: "1.0",
        type: "pose",
        name: "Replant",
        rig: "../rig.vstudio.json",
        nodes: { body_root: { y: 16 } },
      },
    });
    const replantRes = solvePinnedIkAfterParentMove(rig, replantEval, pin, ["body_root"]);
    expect(replantRes.solved[0].reachable).toBe(true);
    expect(
      Math.hypot(
        replantRes.solved[0].effectorWorld.x - leftTarget.x,
        replantRes.solved[0].effectorWorld.y - leftTarget.y,
      ),
    ).toBeLessThan(1e-3);
  });

  it("reports missing/disabled chains in skipped and ignores non-ancestor moves", () => {
    const rig = loadMonkeySeeRig();
    const disabledChain = rig.ikChains!.find((c) => c.id === "right_leg_ik")!;
    disabledChain.enabled = false;
    const ev = evaluateScene(rig);

    const res = solvePinnedIkAfterParentMove(
      rig,
      ev,
      {
        left_leg_ik: {
          targetWorld: { x: 224, y: 396 },
          keepEffectorLevel: true,
          initialEffectorWorldAngle: 0,
        },
        right_leg_ik: {
          targetWorld: { x: 276, y: 396 },
          keepEffectorLevel: true,
          initialEffectorWorldAngle: 0,
        },
        missing_ik: {
          targetWorld: { x: 0, y: 0 },
          keepEffectorLevel: false,
          initialEffectorWorldAngle: 0,
        },
      },
      ["head"], // not an ancestor of left_leg_ik
    );

    // left_leg_ik silently skipped because "head" is not an ancestor of left_leg
    expect(res.solved).toHaveLength(0);
    // right_leg_ik (disabled) and missing_ik (not found) reported in skipped
    expect(res.skipped.map((s) => s.chainId).sort()).toEqual([
      "missing_ik",
      "right_leg_ik",
    ]);
  });
});
