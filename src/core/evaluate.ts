import { IDENTITY_MATRIX, composeLocalMatrix, multiplyMatrices } from "./math";
import { collectNodeIds } from "./tree";
import type {
  AnimationDocument,
  AnimationTrack,
  EasingType,
  EvaluatedNode,
  EvaluationResult,
  EvaluationWarning,
  Matrix2D,
  PartialTransform2D,
  PoseDocument,
  RigDocument,
  RigNode,
  Transform2D,
} from "./types";

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Evaluates a normalized easing curve for `t` in `[0, 1]`.
 */
export function evaluateEasing(type: EasingType, t: number): number {
  const u = clamp01(t);
  switch (type) {
    case "linear":
      return u;
    case "easeIn":
      return u * u;
    case "easeOut":
      return 1 - (1 - u) * (1 - u);
    case "easeInOut":
      return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    case "step":
      return u >= 1 ? 1 : 0;
  }
}

/**
 * Evaluates an animation track at `time` (seconds).
 * - Keyframes are evaluated in ascending time order (without mutating input).
 * - Before the first keyframe, returns the first keyframe's value.
 * - After the last keyframe, holds the last keyframe's value.
 * - Interpolation is strictly numerical (no forced 360-degree angle wrapping).
 */
export function evaluateTrack(
  track: AnimationTrack,
  time: number,
): number | undefined {
  if (track.keyframes.length === 0) {
    return undefined;
  }
  const sorted = [...track.keyframes].sort((a, b) => a.time - b.time);

  if (time <= sorted[0].time) {
    return sorted[0].value;
  }
  const last = sorted[sorted.length - 1];
  if (time >= last.time) {
    return last.value;
  }

  for (let i = 0; i < sorted.length - 1; i += 1) {
    const k0 = sorted[i];
    const k1 = sorted[i + 1];
    if (time >= k0.time && time <= k1.time) {
      const span = k1.time - k0.time;
      if (span <= 0) {
        return k1.value;
      }
      const rawT = (time - k0.time) / span;
      const easedT = evaluateEasing(k0.easing ?? "linear", rawT);
      return k0.value + (k1.value - k0.value) * easedT;
    }
  }

  return last.value;
}

export interface EvaluateSceneOptions {
  pose?: PoseDocument;
  animation?: AnimationDocument;
  time?: number;
}

/**
 * Evaluates a rig at rest pose, with an optional PoseDocument override,
 * and/or an optional AnimationDocument evaluated at `time` (default 0).
 * Reports non-blocking warnings for orphaned `nodeId`s referenced by poses or animations.
 */
export function evaluateScene(
  rig: RigDocument,
  options?: EvaluateSceneOptions,
): EvaluationResult {
  const validIds = collectNodeIds(rig.root);
  const warnings: EvaluationWarning[] = [];
  const warnedKeys = new Set<string>();
  const overrides = new Map<string, PartialTransform2D>();

  const recordOverride = (
    nodeId: string,
    patch: PartialTransform2D,
    source: "pose" | "animation",
  ) => {
    if (!validIds.has(nodeId)) {
      const key = `${source}:${nodeId}`;
      if (!warnedKeys.has(key)) {
        warnedKeys.add(key);
        warnings.push({
          code: "ORPHANED_NODE",
          nodeId,
          source,
          message: `${source === "pose" ? "Pose" : "Animation"} references missing nodeId "${nodeId}".`,
        });
      }
      return;
    }
    const existing = overrides.get(nodeId) ?? {};
    overrides.set(nodeId, { ...existing, ...patch });
  };

  if (options?.pose) {
    for (const [nodeId, partial] of Object.entries(options.pose.nodes)) {
      recordOverride(nodeId, partial, "pose");
    }
  }

  if (options?.animation) {
    const t = options.time ?? 0;
    for (const track of options.animation.tracks) {
      if (!validIds.has(track.nodeId)) {
        recordOverride(track.nodeId, {}, "animation");
        continue;
      }
      const value = evaluateTrack(track, t);
      if (value !== undefined) {
        recordOverride(
          track.nodeId,
          { [track.property]: value } as PartialTransform2D,
          "animation",
        );
      }
    }
  }

  const nodes = new Map<string, EvaluatedNode>();
  const drawOrder: EvaluatedNode[] = [];

  const walk = (
    node: RigNode,
    parentId: string | null,
    parentWorld: Matrix2D,
    parentOpacity: number,
    parentVisible: boolean,
  ) => {
    const patch = overrides.get(node.id);
    const rawTransform: Transform2D = patch
      ? {
          x: patch.x ?? node.transform.x,
          y: patch.y ?? node.transform.y,
          rotation: patch.rotation ?? node.transform.rotation,
          scaleX: patch.scaleX ?? node.transform.scaleX,
          scaleY: patch.scaleY ?? node.transform.scaleY,
          opacity: clamp01(patch.opacity ?? node.transform.opacity),
        }
      : {
          ...node.transform,
          opacity: clamp01(node.transform.opacity),
        };

    const localMatrix = composeLocalMatrix(rawTransform, node.pivot);
    const worldMatrix = multiplyMatrices(parentWorld, localMatrix);
    const effectiveOpacity = parentOpacity * rawTransform.opacity;
    const effectiveVisible = parentVisible && node.visible;

    const evaluated: EvaluatedNode = {
      id: node.id,
      node,
      parentId,
      localTransform: rawTransform,
      localMatrix,
      worldMatrix,
      effectiveOpacity,
      effectiveVisible,
    };

    nodes.set(node.id, evaluated);
    drawOrder.push(evaluated);

    if (node.type === "group") {
      for (const child of node.children) {
        walk(child, node.id, worldMatrix, effectiveOpacity, effectiveVisible);
      }
    }
  };

  walk(rig.root, null, IDENTITY_MATRIX, 1, true);

  return { nodes, drawOrder, warnings };
}
