import { evaluateScene } from "./evaluate";
import {
  TRANSFORM_PROPERTIES,
  type AnimationDocument,
  type AnimationTrack,
  type EasingType,
  type EvaluationWarning,
  type NumericAnimationTrack,
  type PoseDocument,
  type PoseNodeOverride,
  type RigDocument,
  type RigNode,
  type VariantAnimationTrack,
} from "./types";

const KEYFRAME_TIME_EPSILON = 1e-6;
const DEFAULT_CAPTURE_EPSILON = 1e-4;

export interface ApplyPoseOptions {
  /**
   * Optional explicit easing for numeric keyframes stamped by this pose.
   * When omitted: "zIndex" defaults to "step", other numeric properties default to "linear".
   * Ignored for "variant" keyframes (easing is always omitted on VariantKeyframe).
   */
  easing?: EasingType;
  /**
   * Optional rig document. When provided, any nodeId in `pose.nodes` absent from
   * `rig` is skipped and reported as an `ORPHANED_NODE` warning instead of injecting
   * a dead track into `animation.tracks`.
   */
  rig?: RigDocument;
}

export interface ApplyPoseResult {
  /** New immutable AnimationDocument with pose keyframes stamped at `time`. */
  animation: AnimationDocument;
  /** Node IDs from `pose.nodes` that were stamped into `animation.tracks`. */
  appliedNodes: string[];
  /** Node IDs skipped because they were not found in `options.rig`. */
  skippedNodes: string[];
  /** Total number of keyframes added or updated. */
  keyframesStamped: number;
  /** Non-blocking warnings (e.g., `ORPHANED_NODE` when `options.rig` is supplied). */
  warnings: EvaluationWarning[];
}

export interface CapturePoseOptions {
  /** Human-readable pose name for `PoseDocument.name`. */
  name: string;
  /**
   * Relative rig path for `PoseDocument.rig` (defaults to `animation.rig`,
   * e.g., `"../rig.vstudio.json"`).
   */
  rigRef?: string;
  /** Numeric diff threshold against rig rest pose (default `1e-4`). */
  epsilon?: number;
}

export interface MirrorPoseResult {
  /** New sparse node override map with symmetric pairs swapped and x/rotation negated. */
  nodes: Record<string, PoseNodeOverride>;
  /** Symmetric pairs encountered and swapped (`[leftId, rightId]`). */
  swappedPairs: Array<[string, string]>;
  /** Unpaired/center nodes mirrored in place (x and rotation negated). */
  mirroredInPlace: string[];
}

export interface MirrorAnimationFrameOptions {
  /** Optional explicit easing for stamped numeric keyframes (same defaults as ApplyPoseOptions). */
  easing?: EasingType;
}

export interface MirrorAnimationFrameResult {
  /** New immutable AnimationDocument with mirrored overrides and rest-value resets stamped at `time`. */
  animation: AnimationDocument;
  /** Symmetric pairs swapped at `time`. */
  swappedPairs: Array<[string, string]>;
  /** Unpaired/center nodes mirrored in place at `time`. */
  mirroredInPlace: string[];
  /** Node IDs that had one or more properties reset back to rig rest value at `time`. */
  resetNodes: string[];
  /** Total number of keyframes added or updated. */
  keyframesStamped: number;
}

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function indexRigNodes(root: RigNode): Map<string, RigNode> {
  const map = new Map<string, RigNode>();
  const walk = (node: RigNode) => {
    map.set(node.id, node);
    if (node.type === "group") {
      for (const child of node.children) {
        walk(child);
      }
    }
  };
  walk(root);
  return map;
}

function cloneTracks(tracks: AnimationTrack[]): AnimationTrack[] {
  return tracks.map((track): AnimationTrack =>
    track.property === "variant"
      ? {
          ...track,
          keyframes: track.keyframes.map((kf) => ({ ...kf })),
        }
      : {
          ...track,
          keyframes: track.keyframes.map((kf) => ({ ...kf })),
        },
  );
}

/**
 * Stamps all node overrides from `pose` into `animation` at `time` (seconds)
 * without mutating either input document.
 */
export function applyPoseToAnimation(
  animation: AnimationDocument,
  pose: PoseDocument,
  time: number,
  options?: ApplyPoseOptions,
): ApplyPoseResult {
  const rigNodeMap = options?.rig ? indexRigNodes(options.rig.root) : null;
  const nextTracks = cloneTracks(animation.tracks);
  const appliedNodes: string[] = [];
  const skippedNodes: string[] = [];
  const warnings: EvaluationWarning[] = [];
  let keyframesStamped = 0;

  for (const [nodeId, override] of Object.entries(pose.nodes)) {
    if (rigNodeMap && !rigNodeMap.has(nodeId)) {
      skippedNodes.push(nodeId);
      warnings.push({
        code: "ORPHANED_NODE",
        nodeId,
        source: "pose",
        message: `Pose "${pose.name}" references missing nodeId "${nodeId}" not present in rig; skipped.`,
      });
      continue;
    }

    let stampedAny = false;

    for (const prop of TRANSFORM_PROPERTIES) {
      const value = override[prop];
      if (value === undefined) {
        continue;
      }

      const easing: EasingType =
        options?.easing ?? (prop === "zIndex" ? "step" : "linear");

      let track = nextTracks.find(
        (t): t is NumericAnimationTrack =>
          t.nodeId === nodeId && t.property === prop,
      );
      if (!track) {
        track = {
          nodeId,
          property: prop,
          keyframes: [],
        };
        nextTracks.push(track);
      }

      const existingIdx = track.keyframes.findIndex(
        (kf) => Math.abs(kf.time - time) <= KEYFRAME_TIME_EPSILON,
      );
      if (existingIdx >= 0) {
        track.keyframes[existingIdx] = {
          time,
          value,
          easing,
        };
      } else {
        track.keyframes.push({
          time,
          value,
          easing,
        });
      }
      track.keyframes.sort((a, b) => a.time - b.time);

      keyframesStamped += 1;
      stampedAny = true;
    }

    if (override.variant !== undefined) {
      let track = nextTracks.find(
        (t): t is VariantAnimationTrack =>
          t.nodeId === nodeId && t.property === "variant",
      );
      if (!track) {
        track = {
          nodeId,
          property: "variant",
          keyframes: [],
        };
        nextTracks.push(track);
      }

      const existingIdx = track.keyframes.findIndex(
        (kf) => Math.abs(kf.time - time) <= KEYFRAME_TIME_EPSILON,
      );
      if (existingIdx >= 0) {
        track.keyframes[existingIdx] = {
          time,
          value: override.variant,
        };
      } else {
        track.keyframes.push({
          time,
          value: override.variant,
        });
      }
      track.keyframes.sort((a, b) => a.time - b.time);

      keyframesStamped += 1;
      stampedAny = true;
    }

    if (stampedAny) {
      appliedNodes.push(nodeId);
    }
  }

  return {
    animation: {
      ...animation,
      tracks: nextTracks,
    },
    appliedNodes,
    skippedNodes,
    keyframesStamped,
    warnings,
  };
}

/**
 * Evaluates `animation` at `time` and captures a sparse `PoseDocument` containing
 * only properties that differ from `rig`'s rest pose beyond `options.epsilon` (default `1e-4`).
 */
export function capturePoseFromFrame(
  rig: RigDocument,
  animation: AnimationDocument,
  time: number,
  options: CapturePoseOptions,
): PoseDocument {
  const epsilon = options.epsilon ?? DEFAULT_CAPTURE_EPSILON;
  const evaluated = evaluateScene(rig, { animation, time });
  const nodes: Record<string, PoseNodeOverride> = {};

  const walk = (node: RigNode) => {
    const evalNode = evaluated.nodes.get(node.id);
    if (evalNode) {
      const override: PoseNodeOverride = {};
      let hasDiff = false;

      for (const prop of TRANSFORM_PROPERTIES) {
        const restVal =
          prop === "zIndex" ? (node.transform.zIndex ?? 0) : node.transform[prop];
        const evalVal =
          prop === "zIndex"
            ? (evalNode.localTransform.zIndex ?? 0)
            : evalNode.localTransform[prop];

        if (Math.abs(evalVal - restVal) > epsilon) {
          override[prop] = normalizeZero(Number(evalVal.toFixed(4)));
          hasDiff = true;
        }
      }

      if (node.type === "group" && node.slot === true) {
        const restVariant = node.activeVariant ?? node.children[0]?.id;
        if (
          evalNode.resolvedVariant !== undefined &&
          evalNode.resolvedVariant !== restVariant
        ) {
          override.variant = evalNode.resolvedVariant;
          hasDiff = true;
        }
      }

      if (hasDiff) {
        nodes[node.id] = override;
      }
    }

    if (node.type === "group") {
      for (const child of node.children) {
        walk(child);
      }
    }
  };

  walk(rig.root);

  return {
    schemaVersion: "1.0",
    type: "pose",
    name: options.name,
    rig: options.rigRef ?? animation.rig,
    nodes,
  };
}

interface SymmetryPattern {
  leftRe: RegExp;
  rightRe: RegExp;
  toRight: (match: RegExpExecArray) => string;
  toLeft: (match: RegExpExecArray) => string;
}

const SYMMETRY_PATTERNS: readonly SymmetryPattern[] = [
  {
    leftRe: /^left_(.+)$/,
    rightRe: /^right_(.+)$/,
    toRight: (m) => `right_${m[1]}`,
    toLeft: (m) => `left_${m[1]}`,
  },
  {
    leftRe: /^(.+)_left$/,
    rightRe: /^(.+)_right$/,
    toRight: (m) => `${m[1]}_right`,
    toLeft: (m) => `${m[1]}_left`,
  },
  {
    leftRe: /^(.+)_left_(.+)$/,
    rightRe: /^(.+)_right_(.+)$/,
    toRight: (m) => `${m[1]}_right_${m[2]}`,
    toLeft: (m) => `${m[1]}_left_${m[2]}`,
  },
  {
    leftRe: /^(.+)_l$/,
    rightRe: /^(.+)_r$/,
    toRight: (m) => `${m[1]}_r`,
    toLeft: (m) => `${m[1]}_l`,
  },
  {
    leftRe: /^(.+)_L$/,
    rightRe: /^(.+)_R$/,
    toRight: (m) => `${m[1]}_R`,
    toLeft: (m) => `${m[1]}_L`,
  },
];

function matchSymmetricPair(
  nodeId: string,
  rigNodeIds: ReadonlySet<string>,
): { counterpart: string; side: "left" | "right" } | null {
  for (const pattern of SYMMETRY_PATTERNS) {
    const leftMatch = pattern.leftRe.exec(nodeId);
    if (leftMatch) {
      const counterpart = pattern.toRight(leftMatch);
      if (counterpart !== nodeId && rigNodeIds.has(counterpart)) {
        return { counterpart, side: "left" };
      }
    }
    const rightMatch = pattern.rightRe.exec(nodeId);
    if (rightMatch) {
      const counterpart = pattern.toLeft(rightMatch);
      if (counterpart !== nodeId && rigNodeIds.has(counterpart)) {
        return { counterpart, side: "right" };
      }
    }
  }
  return null;
}

/**
 * Finds the left↔right symmetric counterpart of `nodeId` if it exists in `rigNodeIds`
 * and differs from `nodeId`.
 * Pattern precedence:
 *   1. `left_*` ↔ `right_*`
 *   2. `*_left` ↔ `*_right`
 *   3. `*_left_*` ↔ `*_right_*`
 *   4. `*_l` ↔ `*_r`
 *   5. `*_L` ↔ `*_R`
 */
export function findSymmetricNodePair(
  nodeId: string,
  rigNodeIds: ReadonlySet<string>,
): string | null {
  return matchSymmetricPair(nodeId, rigNodeIds)?.counterpart ?? null;
}

function mirrorSingleOverride(
  targetNode: RigNode | undefined,
  source: PoseNodeOverride,
): PoseNodeOverride {
  const mirrored: PoseNodeOverride = {};

  for (const prop of TRANSFORM_PROPERTIES) {
    const val = source[prop];
    if (val === undefined) {
      continue;
    }
    if (prop === "x" || prop === "rotation") {
      mirrored[prop] = normalizeZero(-val);
    } else {
      mirrored[prop] = val;
    }
  }

  if (source.variant !== undefined) {
    if (targetNode && targetNode.type === "group" && targetNode.slot === true) {
      const siblingIds = new Set(targetNode.children.map((c) => c.id));
      const symmetricVariant = findSymmetricNodePair(source.variant, siblingIds);
      mirrored.variant = symmetricVariant ?? source.variant;
    } else {
      mirrored.variant = source.variant;
    }
  }

  return mirrored;
}

/**
 * Mirrors a sparse pose override map left↔right using `rig`'s node hierarchy:
 * - Paired symmetric nodes swap overrides and negate `x` & `rotation`.
 * - Unpaired/center/asymmetric nodes mirror in place (negating `x` & `rotation`).
 * - Swap-slot `variant` overrides map to a symmetric sibling variant ID when present.
 */
export function mirrorPoseOverrides(
  rig: RigDocument,
  overrides: Record<string, PoseNodeOverride>,
): MirrorPoseResult {
  const rigNodeMap = indexRigNodes(rig.root);
  const rigNodeIds = new Set(rigNodeMap.keys());
  const nodes: Record<string, PoseNodeOverride> = {};
  const swappedPairs: Array<[string, string]> = [];
  const mirroredInPlace: string[] = [];
  const visited = new Set<string>();

  for (const nodeId of Object.keys(overrides)) {
    if (visited.has(nodeId)) {
      continue;
    }

    const match = matchSymmetricPair(nodeId, rigNodeIds);
    if (match) {
      const pairId = match.counterpart;
      visited.add(nodeId);
      visited.add(pairId);

      const leftId = match.side === "left" ? nodeId : pairId;
      const rightId = match.side === "left" ? pairId : nodeId;
      swappedPairs.push([leftId, rightId]);

      const sourceA = overrides[nodeId];
      const sourceB = overrides[pairId];

      if (sourceA !== undefined) {
        nodes[pairId] = mirrorSingleOverride(rigNodeMap.get(pairId), sourceA);
      }
      if (sourceB !== undefined) {
        nodes[nodeId] = mirrorSingleOverride(rigNodeMap.get(nodeId), sourceB);
      }
    } else {
      visited.add(nodeId);
      nodes[nodeId] = mirrorSingleOverride(
        rigNodeMap.get(nodeId),
        overrides[nodeId],
      );
      mirroredInPlace.push(nodeId);
    }
  }

  return {
    nodes,
    swappedPairs,
    mirroredInPlace,
  };
}

/**
 * Returns a new immutable `PoseDocument` mirrored left↔right against `rig`.
 */
export function mirrorPoseDocument(
  rig: RigDocument,
  pose: PoseDocument,
): { pose: PoseDocument; result: MirrorPoseResult } {
  const result = mirrorPoseOverrides(rig, pose.nodes);
  return {
    pose: {
      ...pose,
      nodes: result.nodes,
    },
    result,
  };
}

/**
 * Mirrors an animation frame at `time` left↔right against `rig`, stamping mirrored
 * overrides and resetting any originally overridden property on a paired node whose
 * counterpart was at rest back to its rig rest value.
 */
export function mirrorAnimationFrame(
  rig: RigDocument,
  animation: AnimationDocument,
  time: number,
  options?: MirrorAnimationFrameOptions,
): MirrorAnimationFrameResult {
  const rigNodeMap = indexRigNodes(rig.root);
  const captured = capturePoseFromFrame(rig, animation, time, {
    name: "__mirror_capture__",
  });
  const mirrored = mirrorPoseOverrides(rig, captured.nodes);

  const combinedNodes: Record<string, PoseNodeOverride> = {};
  for (const [nodeId, override] of Object.entries(mirrored.nodes)) {
    combinedNodes[nodeId] = { ...override };
  }

  const resetNodeSet = new Set<string>();

  for (const [nodeId, origOverride] of Object.entries(captured.nodes)) {
    const rigNode = rigNodeMap.get(nodeId);
    if (!rigNode) {
      continue;
    }
    const mirroredForNode = combinedNodes[nodeId];

    for (const prop of TRANSFORM_PROPERTIES) {
      if (
        origOverride[prop] !== undefined &&
        mirroredForNode?.[prop] === undefined
      ) {
        const restVal =
          prop === "zIndex"
            ? (rigNode.transform.zIndex ?? 0)
            : rigNode.transform[prop];
        if (!combinedNodes[nodeId]) {
          combinedNodes[nodeId] = {};
        }
        combinedNodes[nodeId][prop] = normalizeZero(restVal);
        resetNodeSet.add(nodeId);
      }
    }

    if (
      origOverride.variant !== undefined &&
      mirroredForNode?.variant === undefined &&
      rigNode.type === "group" &&
      rigNode.slot === true
    ) {
      const restVariant = rigNode.activeVariant ?? rigNode.children[0]?.id;
      if (restVariant !== undefined) {
        if (!combinedNodes[nodeId]) {
          combinedNodes[nodeId] = {};
        }
        combinedNodes[nodeId].variant = restVariant;
        resetNodeSet.add(nodeId);
      }
    }
  }

  const syntheticPose: PoseDocument = {
    schemaVersion: "1.0",
    type: "pose",
    name: "__mirror_frame__",
    rig: animation.rig,
    nodes: combinedNodes,
  };

  const applied = applyPoseToAnimation(animation, syntheticPose, time, {
    easing: options?.easing,
    rig,
  });

  return {
    animation: applied.animation,
    swappedPairs: mirrored.swappedPairs,
    mirroredInPlace: mirrored.mirroredInPlace,
    resetNodes: Array.from(resetNodeSet),
    keyframesStamped: applied.keyframesStamped,
  };
}
