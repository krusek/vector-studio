import { deformPathByBones, type DeformerBoneSample } from "./deformer";
import {
  evaluateEasing as evaluateEasingCurve,
  quantizeAnimationTime,
} from "./easing";
import { clampRotationToConstraint } from "./ik";
import {
  IDENTITY_MATRIX,
  composeLocalMatrix,
  invertMatrix,
  multiplyMatrices,
} from "./math";
import type {
  AnimationDocument,
  EasingType,
  EvaluatedNode,
  EvaluationResult,
  EvaluationWarning,
  Matrix2D,
  NumericAnimationTrack,
  PartialTransform2D,
  PoseDocument,
  RigDocument,
  RigNode,
  ShapeNode,
  Transform2D,
  VariantAnimationTrack,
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
  return evaluateEasingCurve(type, t);
}

/**
 * Evaluates a numeric animation track at `time` (seconds).
 * - Keyframes are evaluated in ascending time order (without mutating input).
 * - Before the first keyframe, returns the first keyframe's value.
 * - After the last keyframe, holds the last keyframe's value.
 * - Interpolation is strictly numerical (no forced 360-degree angle wrapping).
 */
export function evaluateTrack(
  track: NumericAnimationTrack,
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

/**
 * Evaluates a discrete variant animation track at `time` (seconds) using step/hold semantics.
 * - Keyframes are evaluated in ascending time order (without mutating input).
 * - Before the first keyframe, returns the first keyframe's value.
 * - Otherwise returns the latest keyframe with `kf.time <= time`.
 * - Any `easing` field is ignored.
 */
export function evaluateVariantTrack(
  track: VariantAnimationTrack,
  time: number,
): string | undefined {
  if (track.keyframes.length === 0) {
    return undefined;
  }
  const sorted = [...track.keyframes].sort((a, b) => a.time - b.time);
  if (time < sorted[0].time) {
    return sorted[0].value;
  }
  let active = sorted[0].value;
  for (let i = 0; i < sorted.length; i += 1) {
    if (sorted[i].time <= time) {
      active = sorted[i].value;
    } else {
      break;
    }
  }
  return active;
}

export interface EvaluateSceneOptions {
  pose?: PoseDocument;
  animation?: AnimationDocument;
  time?: number;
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

/**
 * Evaluates a rig at rest pose, with an optional PoseDocument override,
 * and/or an optional AnimationDocument evaluated at `time` (default 0).
 * Reports non-blocking warnings for orphaned `nodeId`s, invalid slot targets,
 * and orphaned variant IDs referenced by poses or animations.
 */
export function evaluateScene(
  rig: RigDocument,
  options?: EvaluateSceneOptions,
): EvaluationResult {
  const rigNodeMap = indexRigNodes(rig.root);
  const warnings: EvaluationWarning[] = [];
  const warnedKeys = new Set<string>();
  const overrides = new Map<string, PartialTransform2D>();
  const variantOverrides = new Map<string, string>();

  const pushWarning = (key: string, warning: EvaluationWarning) => {
    if (!warnedKeys.has(key)) {
      warnedKeys.add(key);
      warnings.push(warning);
    }
  };

  const recordOverride = (
    nodeId: string,
    patch: PartialTransform2D,
    source: "pose" | "animation",
  ) => {
    if (!rigNodeMap.has(nodeId)) {
      pushWarning(`ORPHANED_NODE:${source}:${nodeId}`, {
        code: "ORPHANED_NODE",
        nodeId,
        source,
        message: `${source === "pose" ? "Pose" : "Animation"} references missing nodeId "${nodeId}".`,
      });
      return;
    }
    const existing = overrides.get(nodeId) ?? {};
    overrides.set(nodeId, { ...existing, ...patch });
  };

  const recordVariantOverride = (
    nodeId: string,
    variantId: string,
    source: "pose" | "animation",
  ) => {
    const target = rigNodeMap.get(nodeId);
    if (!target) {
      pushWarning(`ORPHANED_NODE:${source}:${nodeId}`, {
        code: "ORPHANED_NODE",
        nodeId,
        source,
        message: `${source === "pose" ? "Pose" : "Animation"} references missing nodeId "${nodeId}".`,
      });
      return;
    }
    if (target.type !== "group" || target.slot !== true) {
      pushWarning(`INVALID_SLOT_TARGET:${source}:${nodeId}`, {
        code: "INVALID_SLOT_TARGET",
        nodeId,
        source,
        message: `${source === "pose" ? "Pose" : "Animation"} sets variant on non-slot node "${nodeId}".`,
      });
      return;
    }
    const directChildIds = new Set(target.children.map((c) => c.id));
    if (!directChildIds.has(variantId)) {
      pushWarning(`ORPHANED_VARIANT:${source}:${nodeId}:${variantId}`, {
        code: "ORPHANED_VARIANT",
        nodeId,
        source,
        variantId,
        message: `${source === "pose" ? "Pose" : "Animation"} references missing variant "${variantId}" on swap slot "${nodeId}".`,
      });
      return;
    }
    variantOverrides.set(nodeId, variantId);
  };

  if (options?.pose) {
    for (const [nodeId, partial] of Object.entries(options.pose.nodes)) {
      if (!rigNodeMap.has(nodeId)) {
        recordOverride(nodeId, {}, "pose");
        continue;
      }
      const { variant, ...transformPatch } = partial;
      recordOverride(nodeId, transformPatch, "pose");
      if (variant !== undefined) {
        recordVariantOverride(nodeId, variant, "pose");
      }
    }
  }

  if (options?.animation) {
    const rawTime = options.time ?? 0;
    const t =
      options.animation.stepHold !== undefined && options.animation.stepHold > 1
        ? quantizeAnimationTime(
            rawTime,
            options.animation.fps,
            options.animation.stepHold,
            options.animation.duration,
            options.animation.loop,
          )
        : rawTime;
    for (const track of options.animation.tracks) {
      if (!rigNodeMap.has(track.nodeId)) {
        recordOverride(track.nodeId, {}, "animation");
        continue;
      }
      if (track.property === "variant") {
        const value = evaluateVariantTrack(track, t);
        if (value !== undefined) {
          recordVariantOverride(track.nodeId, value, "animation");
        }
      } else {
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
  }

  const nodes = new Map<string, EvaluatedNode>();
  const drawOrder: EvaluatedNode[] = [];

  const resolveEffectiveZIndex = (node: RigNode): number => {
    const patch = overrides.get(node.id);
    return patch?.zIndex ?? node.transform.zIndex ?? 0;
  };

  const walk = (
    node: RigNode,
    parentId: string | null,
    parentWorld: Matrix2D,
    parentOpacity: number,
    parentVisible: boolean,
    inActiveBranch: boolean,
  ) => {
    const patch = overrides.get(node.id);
    const hasZIndex =
      patch?.zIndex !== undefined || node.transform.zIndex !== undefined;
    const effectiveZIndex = patch?.zIndex ?? node.transform.zIndex ?? 0;

    const rawTransform: Transform2D = patch
      ? {
          x: patch.x ?? node.transform.x,
          y: patch.y ?? node.transform.y,
          rotation: patch.rotation ?? node.transform.rotation,
          scaleX: patch.scaleX ?? node.transform.scaleX,
          scaleY: patch.scaleY ?? node.transform.scaleY,
          opacity: clamp01(patch.opacity ?? node.transform.opacity),
          ...(hasZIndex ? { zIndex: effectiveZIndex } : {}),
        }
      : {
          ...node.transform,
          opacity: clamp01(node.transform.opacity),
        };

    if (node.type === "group" && node.constraints?.rotation) {
      rawTransform.rotation = clampRotationToConstraint(
        rawTransform.rotation,
        node.constraints.rotation,
      ).value;
    }

    const localMatrix = composeLocalMatrix(rawTransform, node.pivot);
    const worldMatrix = multiplyMatrices(parentWorld, localMatrix);
    const effectiveOpacity = parentOpacity * rawTransform.opacity;
    const effectiveVisible = parentVisible && node.visible;

    const isSlot = node.type === "group" && node.slot === true;
    const resolvedVariant = isSlot
      ? (variantOverrides.get(node.id) ??
        node.activeVariant ??
        node.children[0]?.id)
      : undefined;

    let sortedChildren: RigNode[] | undefined;
    if (node.type === "group") {
      sortedChildren = node.children
        .map((child, originalIndex) => ({
          child,
          originalIndex,
          z: resolveEffectiveZIndex(child),
        }))
        .sort((a, b) =>
          a.z !== b.z ? a.z - b.z : a.originalIndex - b.originalIndex,
        )
        .map((entry) => entry.child);
    }

    const evaluated: EvaluatedNode = {
      id: node.id,
      node,
      parentId,
      localTransform: rawTransform,
      localMatrix,
      worldMatrix,
      effectiveOpacity,
      effectiveVisible,
      inActiveBranch,
      ...(resolvedVariant !== undefined ? { resolvedVariant } : {}),
      ...(sortedChildren !== undefined
        ? { sortedChildIds: sortedChildren.map((c) => c.id) }
        : {}),
    };

    nodes.set(node.id, evaluated);
    if (inActiveBranch) {
      drawOrder.push(evaluated);
    }

    if (sortedChildren !== undefined) {
      for (const child of sortedChildren) {
        const isChildActive = !isSlot || child.id === resolvedVariant;
        walk(
          child,
          node.id,
          worldMatrix,
          effectiveOpacity,
          effectiveVisible && isChildActive,
          inActiveBranch && isChildActive,
        );
      }
    }
  };

  walk(rig.root, null, IDENTITY_MATRIX, 1, true, true);

  // Pass 2: Resolve clipBy references into parent-space clip matrices.
  const warningSource: "rig" | "pose" | "animation" = options?.animation
    ? "animation"
    : options?.pose
      ? "pose"
      : "rig";

  for (const evaluated of nodes.values()) {
    const clipShapeId = evaluated.node.clipBy;
    if (!clipShapeId) {
      continue;
    }
    const target = nodes.get(clipShapeId);
    if (!target || target.node.type !== "shape") {
      continue;
    }
    if (!target.inActiveBranch) {
      if (evaluated.inActiveBranch && evaluated.effectiveVisible) {
        pushWarning(`INACTIVE_CLIP_TARGET:${evaluated.id}:${clipShapeId}`, {
          code: "INACTIVE_CLIP_TARGET",
          nodeId: evaluated.id,
          clipTargetId: clipShapeId,
          source: warningSource,
          message: `Node "${evaluated.id}" is clipped by "${clipShapeId}", which is currently in an inactive swap-slot branch; clipping skipped.`,
        });
      }
      continue;
    }
    const parentWorld = evaluated.parentId
      ? (nodes.get(evaluated.parentId)?.worldMatrix ?? IDENTITY_MATRIX)
      : IDENTITY_MATRIX;
    const invParent = invertMatrix(parentWorld);
    if (invParent !== null) {
      evaluated.resolvedClip = {
        clipShapeId: target.id,
        clipShapeNode: target.node,
        matrix: multiplyMatrices(invParent, target.worldMatrix),
      };
    }
  }

  // Pass 3 (lazy): Evaluate curve/bone deformers on active-branch path shapes.
  const activeDeformedNodes: EvaluatedNode[] = [];
  for (const evaluated of nodes.values()) {
    if (
      evaluated.inActiveBranch &&
      evaluated.node.type === "shape" &&
      evaluated.node.geometry.kind === "path" &&
      evaluated.node.deformer !== undefined
    ) {
      activeDeformedNodes.push(evaluated);
    }
  }

  if (activeDeformedNodes.length > 0) {
    const restWorldMatrices = computeRestWorldMatrices(rig.root);

    for (const evaluated of activeDeformedNodes) {
      const shape = evaluated.node as ShapeNode;
      if (shape.geometry.kind !== "path" || !shape.deformer) {
        continue;
      }

      const deformer = shape.deformer;
      let skipDeform = false;
      const boneSamples: DeformerBoneSample[] = [];

      for (const boneId of deformer.boneIds) {
        const boneEval = nodes.get(boneId);
        if (!boneEval || boneEval.node.type !== "group") {
          skipDeform = true;
          continue;
        }
        if (!boneEval.inActiveBranch) {
          pushWarning(`INACTIVE_DEFORMER_BONE:${evaluated.id}:${boneId}`, {
            code: "INACTIVE_DEFORMER_BONE",
            nodeId: evaluated.id,
            deformerBoneId: boneId,
            source: warningSource,
            message: `Deformed shape "${evaluated.id}" references bone "${boneId}", which is currently in an inactive swap-slot branch; deformation skipped.`,
          });
          skipDeform = true;
          continue;
        }
        const boneRestWorld = restWorldMatrices.get(boneId);
        if (!boneRestWorld) {
          skipDeform = true;
          continue;
        }
        boneSamples.push({
          id: boneId,
          pivot: boneEval.node.pivot,
          restWorldMatrix: boneRestWorld,
          currentWorldMatrix: boneEval.worldMatrix,
        });
      }

      if (skipDeform || boneSamples.length < 2) {
        continue;
      }

      const shapeRestWorld = restWorldMatrices.get(shape.id);
      if (!shapeRestWorld) {
        continue;
      }

      const deformed = deformPathByBones(
        shape.geometry.d,
        shapeRestWorld,
        evaluated.worldMatrix,
        boneSamples,
        deformer.falloff,
      );
      if (deformed.ok) {
        evaluated.deformedPathD = deformed.d;
      }
    }
  }

  return { nodes, drawOrder, warnings };
}

function computeRestWorldMatrices(root: RigNode): Map<string, Matrix2D> {
  const map = new Map<string, Matrix2D>();
  const walkRest = (node: RigNode, parentWorld: Matrix2D) => {
    const rotation =
      node.type === "group" && node.constraints?.rotation
        ? clampRotationToConstraint(
            node.transform.rotation,
            node.constraints.rotation,
          ).value
        : node.transform.rotation;
    const localMatrix = composeLocalMatrix(
      { ...node.transform, rotation },
      node.pivot,
    );
    const worldMatrix = multiplyMatrices(parentWorld, localMatrix);
    map.set(node.id, worldMatrix);
    if (node.type === "group") {
      for (const child of node.children) {
        walkRest(child, worldMatrix);
      }
    }
  };
  walkRest(root, IDENTITY_MATRIX);
  return map;
}
