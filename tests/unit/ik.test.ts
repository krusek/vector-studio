import { describe, expect, it } from "vitest";
import { evaluateScene } from "../../src/core/evaluate";
import {
  clampRotationToConstraint,
  getIkChainRestLengths,
  solveTwoBoneIk,
} from "../../src/core/ik";
import { applyMatrixToPoint } from "../../src/core/math";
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
