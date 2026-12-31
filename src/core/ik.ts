import {
  IDENTITY_MATRIX,
  applyMatrixToPoint,
  composeLocalMatrix,
  invertMatrix,
  multiplyMatrices,
} from "./math";
import { findNodeById } from "./tree";
import type {
  EvaluationResult,
  IkBendDirection,
  IkChain,
  Point2D,
  RigDocument,
  RotationConstraint,
} from "./types";

const EPSILON = 1e-6;
const REACH_EPSILON = 1e-4;

export interface SolveTwoBoneIkOptions {
  /** Optional runtime override for chain.bendDirection (1 or -1). */
  bendDirection?: IkBendDirection;
}

export interface SolveTwoBoneIkInput {
  rig: RigDocument;
  evaluated: EvaluationResult;
  chainId: string;
  worldTarget: Point2D;
  options?: SolveTwoBoneIkOptions;
}

export interface SolveTwoBoneIkSuccess {
  ok: true;
  chainId: string;
  upperId: string;
  lowerId: string;
  effectorId: string;
  /** Solved local rotation for upperId in degrees (rounded to 4 decimals, no -0). */
  upperRotation: number;
  /** Solved local rotation for lowerId in degrees (rounded to 4 decimals, no -0). */
  lowerRotation: number;
  /** True when target distance was within [|L1 - L2|, L1 + L2]. */
  reachable: boolean;
  /** True when either upperRotation or lowerRotation was clamped by constraints.rotation. */
  clamped: boolean;
  /** Resulting effector world pivot position after applying upperRotation and lowerRotation. */
  effectorWorld: Point2D;
}

export interface SolveTwoBoneIkFailure {
  ok: false;
  error: string;
}

export type SolveTwoBoneIkResult = SolveTwoBoneIkSuccess | SolveTwoBoneIkFailure;

export interface IkBoneLengths {
  upperLength: number;
  lowerLength: number;
}

function clampNumber(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function normalizeDeg(deg: number): number {
  let a = (((deg + 180) % 360) + 360) % 360 - 180;
  if (a <= -180) {
    a += 360;
  }
  return a;
}

function round4(value: number): number {
  const rounded = Number(value.toFixed(4));
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
}

/**
 * Clamps a rotation angle in degrees to an optional RotationConstraint.
 */
export function clampRotationToConstraint(
  degrees: number,
  constraint?: RotationConstraint,
): { value: number; clamped: boolean } {
  if (!constraint) {
    return { value: degrees, clamped: false };
  }
  if (degrees < constraint.min) {
    return { value: constraint.min, clamped: true };
  }
  if (degrees > constraint.max) {
    return { value: constraint.max, clamped: true };
  }
  return { value: degrees, clamped: false };
}

/**
 * Computes rest-pose bone lengths L1 (upper->lower) and L2 (lower->effector) for validation.
 */
export function getIkChainRestLengths(
  rig: RigDocument,
  chain: IkChain,
): IkBoneLengths | null {
  const upper = findNodeById(rig.root, chain.upperId);
  const lower = findNodeById(rig.root, chain.lowerId);
  const effector = findNodeById(rig.root, chain.effectorId);
  if (
    !upper ||
    upper.type !== "group" ||
    !lower ||
    lower.type !== "group" ||
    !effector ||
    effector.type !== "group"
  ) {
    return null;
  }

  const q1x = lower.pivot.x + lower.transform.x;
  const q1y = lower.pivot.y + lower.transform.y;
  const v1x = (q1x - upper.pivot.x) * upper.transform.scaleX;
  const v1y = (q1y - upper.pivot.y) * upper.transform.scaleY;

  const q2x = effector.pivot.x + effector.transform.x;
  const q2y = effector.pivot.y + effector.transform.y;
  const v2x =
    (q2x - lower.pivot.x) * lower.transform.scaleX * upper.transform.scaleX;
  const v2y =
    (q2y - lower.pivot.y) * lower.transform.scaleY * upper.transform.scaleY;

  return {
    upperLength: Math.hypot(v1x, v1y),
    lowerLength: Math.hypot(v2x, v2y),
  };
}

/**
 * Solves 2-bone analytical IK in `upperId`'s parent coordinate space.
 * Returns `{ ok: false, error }` when `chainId` is not found, `chain.enabled === false`,
 * or chain nodes/transforms are missing or non-invertible.
 */
export function solveTwoBoneIk(
  rig: RigDocument,
  evaluated: EvaluationResult,
  chainId: string,
  worldTarget: Point2D,
  options?: SolveTwoBoneIkOptions,
): SolveTwoBoneIkResult {
  if (
    !Number.isFinite(worldTarget.x) ||
    !Number.isFinite(worldTarget.y)
  ) {
    return {
      ok: false,
      error: `IK target coordinates must be finite numbers.`,
    };
  }

  const chain = rig.ikChains?.find((c) => c.id === chainId);
  if (!chain) {
    return {
      ok: false,
      error: `IK chain "${chainId}" not found in rig "${rig.name}".`,
    };
  }
  if (chain.enabled === false) {
    return {
      ok: false,
      error: `IK chain "${chainId}" is disabled.`,
    };
  }

  const upperEval = evaluated.nodes.get(chain.upperId);
  const lowerEval = evaluated.nodes.get(chain.lowerId);
  const effectorEval = evaluated.nodes.get(chain.effectorId);

  if (
    !upperEval ||
    upperEval.node.type !== "group" ||
    !lowerEval ||
    lowerEval.node.type !== "group" ||
    !effectorEval ||
    effectorEval.node.type !== "group"
  ) {
    return {
      ok: false,
      error: `IK chain "${chainId}" references missing or non-group evaluated nodes.`,
    };
  }

  const upperNode = upperEval.node;
  const lowerNode = lowerEval.node;
  const effectorNode = effectorEval.node;

  const parentWorldMatrix = upperEval.parentId
    ? (evaluated.nodes.get(upperEval.parentId)?.worldMatrix ?? IDENTITY_MATRIX)
    : IDENTITY_MATRIX;
  const invParentWorld = invertMatrix(parentWorldMatrix);
  if (!invParentWorld) {
    return {
      ok: false,
      error: `IK chain "${chainId}" parent world matrix is singular and cannot be inverted.`,
    };
  }

  const targetParent = applyMatrixToPoint(invParentWorld, worldTarget);
  const upperXf = upperEval.localTransform;
  const lowerXf = lowerEval.localTransform;
  const effectorXf = effectorEval.localTransform;

  // Upper pivot in parent coordinate space
  const p0x = upperNode.pivot.x + upperXf.x;
  const p0y = upperNode.pivot.y + upperXf.y;

  // Bone vectors in upperId's unrotated parent-aligned local frame
  const v1x = (lowerNode.pivot.x + lowerXf.x - upperNode.pivot.x) * upperXf.scaleX;
  const v1y = (lowerNode.pivot.y + lowerXf.y - upperNode.pivot.y) * upperXf.scaleY;

  const v2x =
    (effectorNode.pivot.x + effectorXf.x - lowerNode.pivot.x) *
    lowerXf.scaleX *
    upperXf.scaleX;
  const v2y =
    (effectorNode.pivot.y + effectorXf.y - lowerNode.pivot.y) *
    lowerXf.scaleY *
    upperXf.scaleY;

  const L1 = Math.hypot(v1x, v1y);
  const L2 = Math.hypot(v2x, v2y);

  const dx = targetParent.x - p0x;
  const dy = targetParent.y - p0y;
  const d = Math.hypot(dx, dy);

  const s: IkBendDirection = options?.bendDirection ?? chain.bendDirection;
  const upperConstraint = upperNode.constraints?.rotation;
  const lowerConstraint = lowerNode.constraints?.rotation;

  let rawUpperDeg = upperXf.rotation;
  let rawLowerDeg = lowerXf.rotation;
  let reachable = false;
  let clamped = false;

  if (L1 <= EPSILON && L2 <= EPSILON) {
    // Both bones degenerate: preserve current rotations (clamped)
    const cUpper = clampRotationToConstraint(rawUpperDeg, upperConstraint);
    const cLower = clampRotationToConstraint(rawLowerDeg, lowerConstraint);
    rawUpperDeg = cUpper.value;
    rawLowerDeg = cLower.value;
    clamped = cUpper.clamped || cLower.clamped;
    reachable = d <= REACH_EPSILON;
  } else if (L1 <= EPSILON) {
    // Upper bone degenerate, lower bone non-zero: preserve upper rotation, aim lower bone
    const cUpper = clampRotationToConstraint(upperXf.rotation, upperConstraint);
    rawUpperDeg = cUpper.value;
    if (d > EPSILON) {
      const thetaT = Math.atan2(dy, dx);
      const alpha2 = Math.atan2(v2y, v2x);
      const targetLowerDeg = normalizeDeg(
        radToDeg(thetaT - alpha2) - rawUpperDeg,
      );
      const cLower = clampRotationToConstraint(targetLowerDeg, lowerConstraint);
      rawLowerDeg = cLower.value;
      clamped = cUpper.clamped || cLower.clamped;
    } else {
      const cLower = clampRotationToConstraint(lowerXf.rotation, lowerConstraint);
      rawLowerDeg = cLower.value;
      clamped = cUpper.clamped || cLower.clamped;
    }
    reachable = Math.abs(d - L2) <= REACH_EPSILON;
  } else if (L2 <= EPSILON) {
    // Lower bone degenerate, upper bone non-zero: aim upper bone, preserve lower rotation
    const cLower = clampRotationToConstraint(lowerXf.rotation, lowerConstraint);
    rawLowerDeg = cLower.value;
    if (d > EPSILON) {
      const thetaT = Math.atan2(dy, dx);
      const alpha1 = Math.atan2(v1y, v1x);
      const targetUpperDeg = normalizeDeg(radToDeg(thetaT - alpha1));
      const cUpper = clampRotationToConstraint(targetUpperDeg, upperConstraint);
      rawUpperDeg = cUpper.value;
      clamped = cUpper.clamped || cLower.clamped;
    } else {
      const cUpper = clampRotationToConstraint(upperXf.rotation, upperConstraint);
      rawUpperDeg = cUpper.value;
      clamped = cUpper.clamped || cLower.clamped;
    }
    reachable = Math.abs(d - L1) <= REACH_EPSILON;
  } else if (d <= EPSILON) {
    // Target coincides with upper pivot: preserve upper rotation, fold lower joint
    const cUpper = clampRotationToConstraint(upperXf.rotation, upperConstraint);
    const cLower = clampRotationToConstraint(180 * s, lowerConstraint);
    rawUpperDeg = cUpper.value;
    rawLowerDeg = cLower.value;
    clamped = cUpper.clamped || cLower.clamped;
    reachable = Math.abs(L1 - L2) <= REACH_EPSILON;
  } else {
    // Standard 2-bone analytical law-of-cosines solve
    const minReach = Math.abs(L1 - L2);
    const maxReach = L1 + L2;
    reachable = d >= minReach - REACH_EPSILON && d <= maxReach + REACH_EPSILON;
    const dClamped = clampNumber(d, minReach, maxReach);

    const alpha1 = Math.atan2(v1y, v1x);
    const alpha2 = Math.atan2(v2y, v2x);
    const thetaT = Math.atan2(dy, dx);

    const cosBeta = clampNumber(
      (L1 * L1 + dClamped * dClamped - L2 * L2) / (2 * L1 * dClamped),
      -1,
      1,
    );
    const cosGamma = clampNumber(
      (L1 * L1 + L2 * L2 - dClamped * dClamped) / (2 * L1 * L2),
      -1,
      1,
    );

    const beta = Math.acos(cosBeta);
    const gamma = Math.acos(cosGamma);

    const solvedUpper = normalizeDeg(radToDeg(thetaT - s * beta - alpha1));
    const solvedLower = normalizeDeg(
      radToDeg(s * (Math.PI - gamma) + (alpha1 - alpha2)),
    );

    // Constraint pass: clamp lower first, then re-aim upper if lower was clamped
    const cLower = clampRotationToConstraint(solvedLower, lowerConstraint);
    rawLowerDeg = cLower.value;

    let upperCandidate = solvedUpper;
    if (cLower.clamped) {
      const lowerRad = degToRad(rawLowerDeg);
      const cosL = Math.cos(lowerRad);
      const sinL = Math.sin(lowerRad);
      const effX = v1x + (v2x * cosL - v2y * sinL);
      const effY = v1y + (v2x * sinL + v2y * cosL);
      if (Math.hypot(effX, effY) > EPSILON) {
        upperCandidate = normalizeDeg(radToDeg(thetaT - Math.atan2(effY, effX)));
      }
    }

    const cUpper = clampRotationToConstraint(upperCandidate, upperConstraint);
    rawUpperDeg = cUpper.value;
    clamped = cLower.clamped || cUpper.clamped;
  }

  const upperRotation = round4(rawUpperDeg);
  const lowerRotation = round4(rawLowerDeg);

  // Forward-kinematics verification for effectorWorld
  const solvedUpperMatrix = composeLocalMatrix(
    { ...upperXf, rotation: upperRotation },
    upperNode.pivot,
  );
  const solvedLowerMatrix = composeLocalMatrix(
    { ...lowerXf, rotation: lowerRotation },
    lowerNode.pivot,
  );
  const solvedEffectorMatrix = composeLocalMatrix(
    effectorXf,
    effectorNode.pivot,
  );
  const effectorWorldMatrix = multiplyMatrices(
    parentWorldMatrix,
    multiplyMatrices(
      solvedUpperMatrix,
      multiplyMatrices(solvedLowerMatrix, solvedEffectorMatrix),
    ),
  );
  const effectorWorld = applyMatrixToPoint(
    effectorWorldMatrix,
    effectorNode.pivot,
  );

  return {
    ok: true,
    chainId: chain.id,
    upperId: chain.upperId,
    lowerId: chain.lowerId,
    effectorId: chain.effectorId,
    upperRotation,
    lowerRotation,
    reachable,
    clamped,
    effectorWorld: {
      x: round4(effectorWorld.x),
      y: round4(effectorWorld.y),
    },
  };
}
