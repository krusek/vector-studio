import { bakeStepOnTwos, isValidEasing } from "./easing";
import { evaluateScene } from "./evaluate";
import {
  getNodeWorldAngle,
  solvePinnedIkAfterParentMove,
  solveTwoBoneIk,
  type PinnedIkTarget,
} from "./ik";
import { applyMatrixToPoint, compensatePivotMove } from "./math";
import { parseSvgPath, primitiveToPathGeometry } from "./path";
import {
  applyPoseToAnimation,
  mirrorAnimationFrame,
  mirrorPoseDocument,
} from "./pose";
import { validateAnimation, validatePose, validateRig } from "./schema";
import { pruneAnimationDocument, prunePoseDocument } from "./serialize";
import {
  bakeSpringFollowThrough,
  type SpringFollowThroughOptions,
} from "./spring";
import {
  addIkChain,
  addNode,
  deleteNode,
  findNodeById,
  removeIkChain,
  sanitizeIkChains,
  setNodeClipBy,
  setNodeRotationConstraint,
  setNodeTranslateLock,
  setShapeDeformer,
  updateNode,
} from "./tree";
import type {
  AnimationDocument,
  AnimationProperty,
  AnimationTrack,
  CurveDeformer,
  EasingType,
  EvaluationWarning,
  IkBendDirection,
  IkChain,
  NumericAnimationTrack,
  PartialTransform2D,
  Point2D,
  PoseDocument,
  PoseNodeOverride,
  RigDocument,
  RotationConstraint,
  ShapeNode,
  Style,
  TransformProperty,
  VariantAnimationTrack,
} from "./types";

export const KEYFRAME_TIME_EPSILON = 1e-6;

export interface PatchChange {
  op: string;
  target: string;
  summary: string;
}

export interface PatchError {
  path: string;
  message: string;
}

export type PatchResult<T> =
  | {
      ok: true;
      document: T;
      changes: PatchChange[];
      warnings?: EvaluationWarning[];
    }
  | { ok: false; errors: PatchError[] };

export type RigPatchOp =
  | { kind: "set-transform"; nodeId: string; patch: PartialTransform2D }
  | {
      kind: "set-pivot";
      nodeId: string;
      pivot: Partial<Point2D>;
      compensate?: boolean;
    }
  | { kind: "set-style"; nodeId: string; style: Partial<Style> }
  | { kind: "set-visible"; nodeId: string; visible: boolean }
  | { kind: "rename"; nodeId: string; newName: string }
  | { kind: "set-variant"; nodeId: string; variantId: string }
  | { kind: "set-clip"; nodeId: string; clipBy: string | null }
  | { kind: "set-path"; nodeId: string; d: string }
  | { kind: "convert-to-path"; nodeId: string }
  | { kind: "add-shape"; parentGroupId: string; shape: ShapeNode }
  | { kind: "delete-node"; nodeId: string }
  | {
      kind: "set-rotation-limit";
      nodeId: string;
      limit: RotationConstraint | null;
    }
  | {
      kind: "set-translate-lock";
      nodeId: string;
      /** `true` = lock, `false` = unlock, `null` = clear (revert to smart default). */
      lockTranslate: boolean | null;
    }
  | { kind: "add-ik"; chain: IkChain }
  | { kind: "remove-ik"; chainId: string }
  | { kind: "set-deformer"; nodeId: string; deformer: CurveDeformer | null };

export interface MoveWithPinsTargetSpec {
  chainId: string;
  /** Optional explicit world-space pin override (`@<wx>,<wy>`). When omitted, captured from pre-move evaluation. */
  targetWorld?: Point2D;
}

export type PosePatchOp =
  | { kind: "set-transform"; nodeId: string; patch: PartialTransform2D }
  | { kind: "set-variant"; nodeId: string; variantId: string }
  | { kind: "remove-node"; nodeId: string }
  | { kind: "mirror"; rig: RigDocument }
  | {
      kind: "solve-ik";
      rig: RigDocument;
      chainId: string;
      target: Point2D;
      bendDirection?: IkBendDirection;
    }
  | {
      kind: "move-with-pins";
      rig: RigDocument;
      nodeId: string;
      target: Point2D;
      pins: MoveWithPinsTargetSpec[];
      keepLevel: boolean;
    };

export type AnimationPatchOp =
  | {
      kind: "set-keyframe";
      nodeId: string;
      property: TransformProperty;
      time: number;
      value: number;
      easing?: EasingType;
    }
  | {
      kind: "set-keyframe";
      nodeId: string;
      property: "variant";
      time: number;
      value: string;
      easing?: EasingType;
    }
  | {
      kind: "delete-keyframe";
      nodeId: string;
      property: AnimationProperty;
      time: number;
    }
  | {
      kind: "set-meta";
      duration?: number;
      fps?: number;
      loop?: boolean;
      stepHold?: number;
    }
  | { kind: "set-step-hold"; stepHold: number }
  | { kind: "bake-step-hold"; stepHold: number }
  | {
      kind: "bake-spring";
      rig: RigDocument;
      options: SpringFollowThroughOptions;
    }
  | {
      kind: "apply-pose";
      pose: PoseDocument;
      poseLabel: string;
      time: number;
      easing?: EasingType;
      rig?: RigDocument;
    }
  | {
      kind: "mirror";
      rig: RigDocument;
      time: number;
      easing?: EasingType;
    }
  | {
      kind: "solve-ik";
      rig: RigDocument;
      chainId: string;
      target: Point2D;
      time: number;
      bendDirection?: IkBendDirection;
      easing?: EasingType;
    }
  | {
      kind: "move-with-pins";
      rig: RigDocument;
      nodeId: string;
      target: Point2D;
      pins: MoveWithPinsTargetSpec[];
      keepLevel: boolean;
      time: number;
      easing?: EasingType;
    };

function formatKV(obj: Record<string, unknown>): string {
  return Object.entries(obj)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
}

export function applyRigPatches(
  rig: RigDocument,
  ops: RigPatchOp[],
): PatchResult<RigDocument> {
  const errors: PatchError[] = [];
  const changes: PatchChange[] = [];
  let currentRoot = rig.root;
  let currentIkChains: IkChain[] | undefined = rig.ikChains
    ? rig.ikChains.map((c) => ({ ...c }))
    : undefined;

  const buildCurrentRig = (): RigDocument => {
    const { ikChains: _old, ...rest } = rig;
    return {
      ...rest,
      root: currentRoot,
      ...(currentIkChains && currentIkChains.length > 0
        ? { ikChains: currentIkChains }
        : {}),
    };
  };

  for (const op of ops) {
    if (op.kind === "add-shape") {
      if (op.shape.geometry.kind === "path") {
        const parsedPath = parseSvgPath(op.shape.geometry.d);
        if (!parsedPath.ok) {
          errors.push({
            path: `${op.shape.id}.geometry.d`,
            message: `Invalid SVG path data on new shape "${op.shape.id}": ${parsedPath.error}`,
          });
          continue;
        }
      }
      const res = addNode(currentRoot, op.parentGroupId, op.shape);
      if (!res.ok) {
        errors.push({
          path: op.parentGroupId,
          message:
            res.reason ??
            `Failed to add shape "${op.shape.id}" under "${op.parentGroupId}"`,
        });
        continue;
      }
      currentRoot = res.root;
      changes.push({
        op: "add-shape",
        target: op.shape.id,
        summary: `Added ${op.shape.geometry.kind} shape "${op.shape.id}" under "${op.parentGroupId}"`,
      });
      continue;
    }

    if (op.kind === "add-ik") {
      const res = addIkChain(buildCurrentRig(), op.chain);
      if (!res.ok) {
        errors.push({
          path: `ikChains.${op.chain.id}`,
          message: res.reason ?? `Failed to add IK chain "${op.chain.id}"`,
        });
        continue;
      }
      currentIkChains = res.rig.ikChains;
      changes.push({
        op: "add-ik",
        target: op.chain.id,
        summary: `Added IK chain "${op.chain.id}" (${op.chain.upperId} -> ${op.chain.lowerId} -> ${op.chain.effectorId}, bend=${op.chain.bendDirection})`,
      });
      continue;
    }

    if (op.kind === "remove-ik") {
      const res = removeIkChain(buildCurrentRig(), op.chainId);
      if (!res.ok) {
        errors.push({
          path: `ikChains.${op.chainId}`,
          message: res.reason ?? `IK chain "${op.chainId}" not found`,
        });
        continue;
      }
      currentIkChains = res.rig.ikChains;
      changes.push({
        op: "remove-ik",
        target: op.chainId,
        summary: `Removed IK chain "${op.chainId}"`,
      });
      continue;
    }

    const targetNode = findNodeById(currentRoot, op.nodeId);
    if (!targetNode) {
      errors.push({
        path: op.nodeId,
        message: `Node "${op.nodeId}" not found in rig`,
      });
      continue;
    }

    switch (op.kind) {
      case "set-transform": {
        if (
          op.patch.opacity !== undefined &&
          (op.patch.opacity < 0 || op.patch.opacity > 1)
        ) {
          errors.push({
            path: `${op.nodeId}.transform.opacity`,
            message: `Opacity must be between 0 and 1 (got ${op.patch.opacity})`,
          });
          continue;
        }
        if (
          op.patch.zIndex !== undefined &&
          !Number.isFinite(op.patch.zIndex)
        ) {
          errors.push({
            path: `${op.nodeId}.transform.zIndex`,
            message: `zIndex must be a finite number (got ${op.patch.zIndex})`,
          });
          continue;
        }
        currentRoot = updateNode(currentRoot, op.nodeId, (node) => ({
          ...node,
          transform: {
            ...node.transform,
            ...op.patch,
          },
        }));
        changes.push({
          op: "set-transform",
          target: op.nodeId,
          summary: `Updated transform on "${op.nodeId}" (${formatKV(op.patch as Record<string, unknown>)})`,
        });
        break;
      }

      case "set-pivot": {
        const nextPivot: Point2D = {
          x: op.pivot.x ?? targetNode.pivot.x,
          y: op.pivot.y ?? targetNode.pivot.y,
        };
        const compensate = Boolean(op.compensate);
        currentRoot = updateNode(currentRoot, op.nodeId, (node) => ({
          ...node,
          pivot: {
            ...node.pivot,
            x: nextPivot.x,
            y: nextPivot.y,
          },
          transform: compensate
            ? compensatePivotMove(node.transform, node.pivot, nextPivot)
            : node.transform,
        }));
        changes.push({
          op: "set-pivot",
          target: op.nodeId,
          summary: `Set pivot on "${op.nodeId}" to (${nextPivot.x}, ${nextPivot.y})${compensate ? " with transform compensation" : ""}`,
        });
        break;
      }

      case "set-style": {
        if (targetNode.type !== "shape") {
          errors.push({
            path: op.nodeId,
            message: `Cannot set style on group node "${op.nodeId}" (only shape nodes have style)`,
          });
          continue;
        }
        if (op.style.strokeWidth !== undefined && op.style.strokeWidth < 0) {
          errors.push({
            path: `${op.nodeId}.style.strokeWidth`,
            message: `strokeWidth must be >= 0 (got ${op.style.strokeWidth})`,
          });
          continue;
        }
        currentRoot = updateNode(currentRoot, op.nodeId, (node) => {
          if (node.type !== "shape") return node;
          return {
            ...node,
            style: {
              ...node.style,
              ...op.style,
            },
          };
        });
        changes.push({
          op: "set-style",
          target: op.nodeId,
          summary: `Updated style on "${op.nodeId}" (${formatKV(op.style as Record<string, unknown>)})`,
        });
        break;
      }

      case "set-visible": {
        currentRoot = updateNode(currentRoot, op.nodeId, (node) => ({
          ...node,
          visible: op.visible,
        }));
        changes.push({
          op: "set-visible",
          target: op.nodeId,
          summary: `Set visibility on "${op.nodeId}" to ${op.visible}`,
        });
        break;
      }

      case "rename": {
        if (op.newName.trim().length === 0) {
          errors.push({
            path: `${op.nodeId}.name`,
            message: `Node name must be a non-empty string`,
          });
          continue;
        }
        currentRoot = updateNode(currentRoot, op.nodeId, (node) => ({
          ...node,
          name: op.newName,
        }));
        changes.push({
          op: "rename",
          target: op.nodeId,
          summary: `Renamed "${op.nodeId}" to "${op.newName}"`,
        });
        break;
      }

      case "set-variant": {
        if (targetNode.type !== "group" || targetNode.slot !== true) {
          errors.push({
            path: op.nodeId,
            message: `Cannot set activeVariant on non-slot node "${op.nodeId}"`,
          });
          continue;
        }
        const hasChild = targetNode.children.some(
          (c) => c.id === op.variantId,
        );
        if (!hasChild) {
          errors.push({
            path: `${op.nodeId}.activeVariant`,
            message: `Variant "${op.variantId}" does not match any direct child of swap slot "${op.nodeId}"`,
          });
          continue;
        }
        currentRoot = updateNode(currentRoot, op.nodeId, (node) => {
          if (node.type !== "group") return node;
          return {
            ...node,
            activeVariant: op.variantId,
          };
        });
        changes.push({
          op: "set-variant",
          target: op.nodeId,
          summary: `Set activeVariant on "${op.nodeId}" to "${op.variantId}"`,
        });
        break;
      }

      case "set-clip": {
        const res = setNodeClipBy(currentRoot, op.nodeId, op.clipBy);
        if (!res.ok) {
          errors.push({
            path: `${op.nodeId}.clipBy`,
            message:
              res.reason ??
              `Invalid clipBy "${op.clipBy}" on node "${op.nodeId}"`,
          });
          continue;
        }
        currentRoot = res.root;
        changes.push({
          op: "set-clip",
          target: op.nodeId,
          summary:
            op.clipBy === null
              ? `Cleared clipBy on "${op.nodeId}"`
              : `Set clipBy on "${op.nodeId}" to "${op.clipBy}"`,
        });
        break;
      }

      case "set-path": {
        if (targetNode.type !== "shape") {
          errors.push({
            path: op.nodeId,
            message: `Cannot set path on group node "${op.nodeId}" (only path shape nodes support set-path)`,
          });
          continue;
        }
        if (targetNode.geometry.kind !== "path") {
          errors.push({
            path: `${op.nodeId}.geometry`,
            message: `Cannot set path on "${op.nodeId}" with geometry kind "${targetNode.geometry.kind}" (convert to path first)`,
          });
          continue;
        }
        const parsedPath = parseSvgPath(op.d);
        if (!parsedPath.ok) {
          errors.push({
            path: `${op.nodeId}.geometry.d`,
            message: `Invalid SVG path data for "${op.nodeId}": ${parsedPath.error}`,
          });
          continue;
        }
        currentRoot = updateNode(currentRoot, op.nodeId, (node) => {
          if (node.type !== "shape" || node.geometry.kind !== "path") {
            return node;
          }
          return {
            ...node,
            geometry: {
              ...node.geometry,
              kind: "path",
              d: op.d,
            },
          };
        });
        changes.push({
          op: "set-path",
          target: op.nodeId,
          summary: `Updated path data on "${op.nodeId}"`,
        });
        break;
      }

      case "convert-to-path": {
        if (targetNode.type !== "shape") {
          errors.push({
            path: op.nodeId,
            message: `Cannot convert group node "${op.nodeId}" to path (only shape nodes can be converted)`,
          });
          continue;
        }
        const prevKind = targetNode.geometry.kind;
        if (prevKind !== "path") {
          const nextGeometry = primitiveToPathGeometry(targetNode.geometry);
          currentRoot = updateNode(currentRoot, op.nodeId, (node) => {
            if (node.type !== "shape") return node;
            return {
              ...node,
              geometry: nextGeometry,
            };
          });
        }
        changes.push({
          op: "convert-to-path",
          target: op.nodeId,
          summary:
            prevKind === "path"
              ? `Node "${op.nodeId}" is already a path (no-op)`
              : `Converted "${op.nodeId}" (${prevKind}) to path`,
        });
        break;
      }

      case "delete-node": {
        if (op.nodeId === currentRoot.id) {
          errors.push({
            path: op.nodeId,
            message: `Cannot delete root group "${op.nodeId}"`,
          });
          continue;
        }
        currentRoot = deleteNode(currentRoot, op.nodeId);
        currentIkChains = sanitizeIkChains(currentRoot, currentIkChains);
        changes.push({
          op: "delete-node",
          target: op.nodeId,
          summary: `Deleted node "${op.nodeId}" from rig`,
        });
        break;
      }

      case "set-rotation-limit": {
        const res = setNodeRotationConstraint(currentRoot, op.nodeId, op.limit);
        if (!res.ok) {
          errors.push({
            path: `${op.nodeId}.constraints.rotation`,
            message:
              res.reason ??
              `Failed to set rotation limit on "${op.nodeId}"`,
          });
          continue;
        }
        currentRoot = res.root;
        changes.push({
          op: "set-rotation-limit",
          target: op.nodeId,
          summary:
            op.limit === null
              ? `Cleared rotation limit on "${op.nodeId}"`
              : `Set rotation limit on "${op.nodeId}" to [${op.limit.min}, ${op.limit.max}]`,
        });
        break;
      }

      case "set-translate-lock": {
        const res = setNodeTranslateLock(
          currentRoot,
          op.nodeId,
          op.lockTranslate,
        );
        if (!res.ok) {
          errors.push({
            path: `${op.nodeId}.constraints.lockTranslate`,
            message:
              res.reason ??
              `Failed to set translate lock on "${op.nodeId}"`,
          });
          continue;
        }
        currentRoot = res.root;
        changes.push({
          op: "set-translate-lock",
          target: op.nodeId,
          summary:
            op.lockTranslate === null
              ? `Cleared translate lock on "${op.nodeId}" (reverted to smart default)`
              : `Set translate lock on "${op.nodeId}" to ${op.lockTranslate}`,
        });
        break;
      }

      case "set-deformer": {
        const res = setShapeDeformer(currentRoot, op.nodeId, op.deformer);
        if (!res.ok) {
          errors.push({
            path: `${op.nodeId}.deformer`,
            message:
              res.reason ?? `Failed to set deformer on "${op.nodeId}"`,
          });
          continue;
        }
        currentRoot = res.root;
        changes.push({
          op: "set-deformer",
          target: op.nodeId,
          summary:
            op.deformer === null
              ? `Cleared curve deformer on "${op.nodeId}"`
              : `Set curve deformer on "${op.nodeId}" (bones=[${op.deformer.boneIds.join(",")}]${op.deformer.falloff !== undefined ? `, falloff=${op.deformer.falloff}` : ""})`,
        });
        break;
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const candidate = buildCurrentRig();

  const validated = validateRig(candidate);
  if (!validated.ok) {
    return { ok: false, errors: validated.errors };
  }

  return {
    ok: true,
    document: validated.data,
    changes,
  };
}

export function applyPosePatches(
  pose: PoseDocument,
  ops: PosePatchOp[],
): PatchResult<PoseDocument> {
  const errors: PatchError[] = [];
  const changes: PatchChange[] = [];
  const nextNodes: Record<string, PoseNodeOverride> = {};

  for (const [k, v] of Object.entries(pose.nodes)) {
    nextNodes[k] = { ...v };
  }

  for (const op of ops) {
    switch (op.kind) {
      case "set-transform": {
        if (
          op.patch.opacity !== undefined &&
          (op.patch.opacity < 0 || op.patch.opacity > 1)
        ) {
          errors.push({
            path: `nodes.${op.nodeId}.opacity`,
            message: `Opacity must be between 0 and 1 (got ${op.patch.opacity})`,
          });
          continue;
        }
        if (
          op.patch.zIndex !== undefined &&
          !Number.isFinite(op.patch.zIndex)
        ) {
          errors.push({
            path: `nodes.${op.nodeId}.zIndex`,
            message: `zIndex must be a finite number (got ${op.patch.zIndex})`,
          });
          continue;
        }
        const existed = Object.prototype.hasOwnProperty.call(
          nextNodes,
          op.nodeId,
        );
        nextNodes[op.nodeId] = {
          ...(nextNodes[op.nodeId] ?? {}),
          ...op.patch,
        };
        changes.push({
          op: "set-transform",
          target: op.nodeId,
          summary: `${existed ? "Updated" : "Added"} pose override for "${op.nodeId}" (${formatKV(op.patch as Record<string, unknown>)})`,
        });
        break;
      }

      case "set-variant": {
        if (op.variantId.trim().length === 0) {
          errors.push({
            path: `nodes.${op.nodeId}.variant`,
            message: `Variant id must be a non-empty string`,
          });
          continue;
        }
        const existed = Object.prototype.hasOwnProperty.call(
          nextNodes,
          op.nodeId,
        );
        nextNodes[op.nodeId] = {
          ...(nextNodes[op.nodeId] ?? {}),
          variant: op.variantId,
        };
        changes.push({
          op: "set-variant",
          target: op.nodeId,
          summary: `${existed ? "Updated" : "Added"} pose variant for "${op.nodeId}" -> "${op.variantId}"`,
        });
        break;
      }

      case "remove-node": {
        if (!Object.prototype.hasOwnProperty.call(nextNodes, op.nodeId)) {
          errors.push({
            path: `nodes.${op.nodeId}`,
            message: `Node "${op.nodeId}" is not present in pose`,
          });
          continue;
        }
        delete nextNodes[op.nodeId];
        changes.push({
          op: "remove-node",
          target: op.nodeId,
          summary: `Removed pose override for "${op.nodeId}"`,
        });
        break;
      }

      case "mirror": {
        const { pose: mirroredPose, result } = mirrorPoseDocument(op.rig, {
          ...pose,
          nodes: nextNodes,
        });
        for (const k of Object.keys(nextNodes)) {
          delete nextNodes[k];
        }
        for (const [k, v] of Object.entries(mirroredPose.nodes)) {
          nextNodes[k] = { ...v };
        }
        changes.push({
          op: "mirror",
          target: "pose",
          summary: `Mirrored pose L↔R (${result.swappedPairs.length} swapped pair${result.swappedPairs.length === 1 ? "" : "s"}, ${result.mirroredInPlace.length} in-place node${result.mirroredInPlace.length === 1 ? "" : "s"})`,
        });
        break;
      }

      case "solve-ik": {
        const evaluated = evaluateScene(op.rig, {
          pose: { ...pose, nodes: nextNodes },
        });
        const solved = solveTwoBoneIk(
          op.rig,
          evaluated,
          op.chainId,
          op.target,
          op.bendDirection !== undefined
            ? { bendDirection: op.bendDirection }
            : undefined,
        );
        if (!solved.ok) {
          errors.push({
            path: `ik.${op.chainId}`,
            message: solved.error,
          });
          continue;
        }
        nextNodes[solved.upperId] = {
          ...(nextNodes[solved.upperId] ?? {}),
          rotation: solved.upperRotation,
        };
        nextNodes[solved.lowerId] = {
          ...(nextNodes[solved.lowerId] ?? {}),
          rotation: solved.lowerRotation,
        };
        changes.push({
          op: "solve-ik",
          target: op.chainId,
          summary: `Solved IK "${op.chainId}" -> (${op.target.x}, ${op.target.y}) [${solved.upperId}.rotation=${solved.upperRotation}, ${solved.lowerId}.rotation=${solved.lowerRotation}]`,
        });
        break;
      }

      case "move-with-pins": {
        const opErrors: PatchError[] = [];
        if (!Number.isFinite(op.target.x) || !Number.isFinite(op.target.y)) {
          opErrors.push({
            path: op.nodeId,
            message: `Move target coordinates for "${op.nodeId}" must be finite numbers.`,
          });
        }
        const targetNode = findNodeById(op.rig.root, op.nodeId);
        if (!targetNode) {
          opErrors.push({
            path: op.nodeId,
            message: `Node "${op.nodeId}" not found in rig "${op.rig.name}".`,
          });
        }
        if (op.pins.length === 0) {
          opErrors.push({
            path: "ik",
            message: "move-with-pins requires at least one pinned IK chain.",
          });
        }
        const chains = op.rig.ikChains ?? [];
        const resolvedChains: Array<{
          pin: MoveWithPinsTargetSpec;
          chain: IkChain;
        }> = [];
        for (const pin of op.pins) {
          const chain = chains.find((c) => c.id === pin.chainId);
          if (!chain) {
            opErrors.push({
              path: `ik.${pin.chainId}`,
              message: `IK chain "${pin.chainId}" not found in rig "${op.rig.name}".`,
            });
            continue;
          }
          if (chain.enabled === false) {
            opErrors.push({
              path: `ik.${pin.chainId}`,
              message: `IK chain "${pin.chainId}" is disabled.`,
            });
            continue;
          }
          if (
            pin.targetWorld &&
            (!Number.isFinite(pin.targetWorld.x) ||
              !Number.isFinite(pin.targetWorld.y))
          ) {
            opErrors.push({
              path: `ik.${pin.chainId}`,
              message: `Pinned IK target coordinates for "${pin.chainId}" must be finite numbers.`,
            });
            continue;
          }
          resolvedChains.push({ pin, chain });
        }

        if (opErrors.length > 0) {
          errors.push(...opErrors);
          continue;
        }

        const preEval = evaluateScene(op.rig, {
          pose: { ...pose, nodes: nextNodes },
        });
        const pinnedTargets: Record<string, PinnedIkTarget> = {};
        let missingEval = false;
        for (const { pin, chain } of resolvedChains) {
          const effectorEval = preEval.nodes.get(chain.effectorId);
          if (!effectorEval) {
            errors.push({
              path: `ik.${chain.id}`,
              message: `Effector node "${chain.effectorId}" for IK chain "${chain.id}" not found in evaluated scene.`,
            });
            missingEval = true;
            continue;
          }
          const capturedWorld =
            pin.targetWorld ??
            applyMatrixToPoint(
              effectorEval.worldMatrix,
              effectorEval.node.pivot,
            );
          const initialEffectorWorldAngle = getNodeWorldAngle(
            effectorEval.worldMatrix,
          );
          pinnedTargets[chain.id] = {
            targetWorld: capturedWorld,
            keepEffectorLevel: op.keepLevel,
            initialEffectorWorldAngle,
          };
        }
        if (missingEval) {
          continue;
        }

        nextNodes[op.nodeId] = {
          ...(nextNodes[op.nodeId] ?? {}),
          x: op.target.x,
          y: op.target.y,
        };

        const postEval = evaluateScene(op.rig, {
          pose: { ...pose, nodes: nextNodes },
        });
        const solvedResult = solvePinnedIkAfterParentMove(
          op.rig,
          postEval,
          pinnedTargets,
        );
        if (solvedResult.skipped.length > 0) {
          for (const skip of solvedResult.skipped) {
            errors.push({
              path: `ik.${skip.chainId}`,
              message: skip.reason,
            });
          }
          continue;
        }

        const solvedSummaries: string[] = [];
        for (const entry of solvedResult.solved) {
          nextNodes[entry.upperId] = {
            ...(nextNodes[entry.upperId] ?? {}),
            rotation: entry.upperRotation,
          };
          nextNodes[entry.lowerId] = {
            ...(nextNodes[entry.lowerId] ?? {}),
            rotation: entry.lowerRotation,
          };
          let part = `${entry.chainId}: ${entry.upperId}.rotation=${entry.upperRotation}, ${entry.lowerId}.rotation=${entry.lowerRotation}`;
          if (op.keepLevel && entry.effectorRotation !== undefined) {
            nextNodes[entry.effectorId] = {
              ...(nextNodes[entry.effectorId] ?? {}),
              rotation: entry.effectorRotation,
            };
            part += `, ${entry.effectorId}.rotation=${entry.effectorRotation}`;
          }
          solvedSummaries.push(part);
        }

        changes.push({
          op: "move-with-pins",
          target: op.nodeId,
          summary: `Moved "${op.nodeId}" -> (${op.target.x}, ${op.target.y}) with ${solvedResult.solved.length} pinned IK chain${solvedResult.solved.length === 1 ? "" : "s"}${op.keepLevel ? " (keep-level)" : ""} [${solvedSummaries.join("; ")}]`,
        });
        break;
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const candidate = prunePoseDocument({
    ...pose,
    nodes: nextNodes,
  });

  const validated = validatePose(candidate);
  if (!validated.ok) {
    return { ok: false, errors: validated.errors };
  }

  return {
    ok: true,
    document: validated.data,
    changes,
  };
}

export function applyAnimationPatches(
  anim: AnimationDocument,
  ops: AnimationPatchOp[],
): PatchResult<AnimationDocument> {
  const errors: PatchError[] = [];
  const changes: PatchChange[] = [];
  const warnings: EvaluationWarning[] = [];

  let duration = anim.duration;
  let fps = anim.fps;
  let loop = anim.loop;
  let stepHold: number | undefined = anim.stepHold;
  let tracks: AnimationTrack[] = anim.tracks.map((t): AnimationTrack =>
    t.property === "variant"
      ? {
          ...t,
          keyframes: t.keyframes.map((kf) => ({ ...kf })),
        }
      : {
          ...t,
          keyframes: t.keyframes.map((kf) => ({ ...kf })),
        },
  );

  for (const op of ops) {
    switch (op.kind) {
      case "set-keyframe": {
        if (!Number.isFinite(op.time) || op.time < 0) {
          errors.push({
            path: `${op.nodeId}.${op.property}@${op.time}`,
            message: `Keyframe time must be >= 0 (got ${op.time})`,
          });
          continue;
        }

        if (op.property === "variant") {
          if (typeof op.value !== "string" || op.value.trim().length === 0) {
            errors.push({
              path: `${op.nodeId}.variant@${op.time}`,
              message: `Variant keyframe value must be a non-empty string`,
            });
            continue;
          }
          if (op.easing !== undefined && op.easing !== "step") {
            errors.push({
              path: `${op.nodeId}.variant@${op.time}`,
              message: `Variant keyframes only support discrete "step" timing (got "${op.easing}")`,
            });
            continue;
          }

          let track = tracks.find(
            (t): t is VariantAnimationTrack =>
              t.nodeId === op.nodeId && t.property === "variant",
          );
          if (!track) {
            track = {
              nodeId: op.nodeId,
              property: "variant",
              keyframes: [],
            };
            tracks.push(track);
          }

          const existingIdx = track.keyframes.findIndex(
            (kf) => Math.abs(kf.time - op.time) <= KEYFRAME_TIME_EPSILON,
          );
          if (existingIdx >= 0) {
            const { easing: _oldEasing, ...prevRest } =
              track.keyframes[existingIdx];
            track.keyframes[existingIdx] = {
              ...prevRest,
              time: op.time,
              value: op.value,
            };
          } else {
            track.keyframes.push({
              time: op.time,
              value: op.value,
            });
          }

          changes.push({
            op: "set-keyframe",
            target: `${op.nodeId}.variant@${op.time}`,
            summary: `${existingIdx >= 0 ? "Updated" : "Added"} variant keyframe ${op.nodeId}.variant at t=${op.time}s -> "${op.value}"`,
          });
          break;
        }

        if (!Number.isFinite(op.value)) {
          errors.push({
            path: `${op.nodeId}.${op.property}@${op.time}`,
            message: `Keyframe value must be a finite number`,
          });
          continue;
        }
        if (op.property === "opacity" && (op.value < 0 || op.value > 1)) {
          errors.push({
            path: `${op.nodeId}.${op.property}@${op.time}`,
            message: `Opacity keyframe value must be between 0 and 1 (got ${op.value})`,
          });
          continue;
        }
        if (op.easing !== undefined && !isValidEasing(op.easing)) {
          errors.push({
            path: `${op.nodeId}.${op.property}@${op.time}.easing`,
            message: `[INVALID_EASING] Invalid easing "${op.easing}". Expected one of linear, easeIn, easeOut, easeInOut, step, or cubic-bezier(x1,y1,x2,y2).`,
          });
          continue;
        }

        let track = tracks.find(
          (t): t is NumericAnimationTrack =>
            t.nodeId === op.nodeId && t.property === op.property,
        );
        if (!track) {
          track = {
            nodeId: op.nodeId,
            property: op.property,
            keyframes: [],
          };
          tracks.push(track);
        }

        const existingIdx = track.keyframes.findIndex(
          (kf) => Math.abs(kf.time - op.time) <= KEYFRAME_TIME_EPSILON,
        );
        if (existingIdx >= 0) {
          const prev = track.keyframes[existingIdx];
          track.keyframes[existingIdx] = {
            ...prev,
            time: op.time,
            value: op.value,
            ...(op.easing !== undefined ? { easing: op.easing } : {}),
          };
        } else {
          track.keyframes.push({
            time: op.time,
            value: op.value,
            ...(op.easing !== undefined ? { easing: op.easing } : {}),
          });
        }

        changes.push({
          op: "set-keyframe",
          target: `${op.nodeId}.${op.property}@${op.time}`,
          summary: `${existingIdx >= 0 ? "Updated" : "Added"} keyframe ${op.nodeId}.${op.property} at t=${op.time}s -> ${op.value}${op.easing ? ` (${op.easing})` : ""}`,
        });
        break;
      }

      case "delete-keyframe": {
        const track = tracks.find(
          (t) => t.nodeId === op.nodeId && t.property === op.property,
        );
        const kfIdx = track
          ? track.keyframes.findIndex(
              (kf) => Math.abs(kf.time - op.time) <= KEYFRAME_TIME_EPSILON,
            )
          : -1;

        if (!track || kfIdx < 0) {
          errors.push({
            path: `${op.nodeId}.${op.property}@${op.time}`,
            message: `Keyframe not found at ${op.nodeId}.${op.property}@${op.time}`,
          });
          continue;
        }

        track.keyframes.splice(kfIdx, 1);
        changes.push({
          op: "delete-keyframe",
          target: `${op.nodeId}.${op.property}@${op.time}`,
          summary: `Deleted keyframe ${op.nodeId}.${op.property} at t=${op.time}s`,
        });
        break;
      }

      case "set-meta": {
        if (op.duration !== undefined) {
          if (!Number.isFinite(op.duration) || op.duration <= 0) {
            errors.push({
              path: "duration",
              message: `Animation duration must be positive (got ${op.duration})`,
            });
            continue;
          }
          duration = op.duration;
        }
        if (op.fps !== undefined) {
          if (!Number.isFinite(op.fps) || op.fps <= 0) {
            errors.push({
              path: "fps",
              message: `Animation fps must be positive (got ${op.fps})`,
            });
            continue;
          }
          fps = op.fps;
        }
        if (op.loop !== undefined) {
          loop = op.loop;
        }
        if (op.stepHold !== undefined) {
          if (
            !Number.isFinite(op.stepHold) ||
            !Number.isInteger(op.stepHold) ||
            op.stepHold < 1
          ) {
            errors.push({
              path: "stepHold",
              message: `[INVALID_STEP_HOLD] Animation stepHold must be a finite integer >= 1 (got ${op.stepHold})`,
            });
            continue;
          }
          stepHold = op.stepHold > 1 ? op.stepHold : undefined;
        }
        changes.push({
          op: "set-meta",
          target: "meta",
          summary: `Updated animation metadata (${formatKV({ duration: op.duration, fps: op.fps, loop: op.loop, stepHold: op.stepHold })})`,
        });
        break;
      }

      case "set-step-hold": {
        if (
          !Number.isFinite(op.stepHold) ||
          !Number.isInteger(op.stepHold) ||
          op.stepHold < 1
        ) {
          errors.push({
            path: "stepHold",
            message: `[INVALID_STEP_HOLD] Animation stepHold must be a finite integer >= 1 (got ${op.stepHold})`,
          });
          continue;
        }
        stepHold = op.stepHold > 1 ? op.stepHold : undefined;
        changes.push({
          op: "set-step-hold",
          target: "stepHold",
          summary:
            op.stepHold > 1
              ? `Set animation stepHold to ${op.stepHold} (on ${op.stepHold}s)`
              : `Cleared animation stepHold (smooth on 1s)`,
        });
        break;
      }

      case "bake-step-hold": {
        if (
          !Number.isFinite(op.stepHold) ||
          !Number.isInteger(op.stepHold) ||
          op.stepHold < 2
        ) {
          errors.push({
            path: "stepHold",
            message: `[INVALID_STEP_HOLD] bake-step-hold requires a finite integer >= 2 (got ${op.stepHold})`,
          });
          continue;
        }
        const baked = bakeStepOnTwos(
          {
            ...anim,
            duration,
            fps,
            loop,
            ...(stepHold !== undefined ? { stepHold } : {}),
            tracks,
          },
          op.stepHold,
        );
        tracks = baked.tracks;
        stepHold = undefined;
        changes.push({
          op: "bake-step-hold",
          target: "tracks",
          summary: `Baked numeric tracks to stepped keyframes on ${op.stepHold}s (cleared stepHold)`,
        });
        break;
      }

      case "bake-spring": {
        try {
          const baked = bakeSpringFollowThrough(
            op.rig,
            {
              ...anim,
              duration,
              fps,
              loop,
              ...(stepHold !== undefined ? { stepHold } : {}),
              tracks,
            },
            op.options,
          );
          tracks = baked.animation.tracks;
          changes.push({
            op: "bake-spring",
            target: `${op.options.followerNodeId}<-${op.options.driverNodeId}`,
            summary: baked.noMotion
              ? `Spring bake skipped for "${op.options.followerNodeId}" (driver "${op.options.driverNodeId}" has no motion)`
              : `Baked spring follow-through onto "${op.options.followerNodeId}" driven by "${op.options.driverNodeId}" (${baked.keyframeCount} keyframes, peak ${baked.peakDeflectionDeg} deg)`,
          });
        } catch (err) {
          errors.push({
            path: `spring.${op.options.followerNodeId}`,
            message: err instanceof Error ? err.message : String(err),
          });
        }
        break;
      }

      case "apply-pose": {
        if (!Number.isFinite(op.time) || op.time < 0) {
          errors.push({
            path: `${op.poseLabel}@${op.time}`,
            message: `Pose timestamp must be >= 0 (got ${op.time})`,
          });
          continue;
        }
        const applied = applyPoseToAnimation(
          { ...anim, duration, fps, loop, tracks },
          op.pose,
          op.time,
          { easing: op.easing, rig: op.rig },
        );
        tracks = applied.animation.tracks;
        for (const w of applied.warnings) {
          warnings.push(w);
        }
        changes.push({
          op: "apply-pose",
          target: `${op.poseLabel}@${op.time}`,
          summary: `Applied pose "${op.poseLabel}" at t=${op.time}s (${applied.appliedNodes.length} node${applied.appliedNodes.length === 1 ? "" : "s"}, ${applied.keyframesStamped} keyframe${applied.keyframesStamped === 1 ? "" : "s"}${applied.skippedNodes.length > 0 ? `, ${applied.skippedNodes.length} skipped` : ""})`,
        });
        break;
      }

      case "mirror": {
        if (!Number.isFinite(op.time) || op.time < 0) {
          errors.push({
            path: `mirror@${op.time}`,
            message: `Mirror timestamp must be >= 0 (got ${op.time})`,
          });
          continue;
        }
        const mirrored = mirrorAnimationFrame(
          op.rig,
          { ...anim, duration, fps, loop, tracks },
          op.time,
          { easing: op.easing },
        );
        tracks = mirrored.animation.tracks;
        changes.push({
          op: "mirror",
          target: `frame@${op.time}`,
          summary: `Mirrored animation frame at t=${op.time}s (${mirrored.swappedPairs.length} swapped pair${mirrored.swappedPairs.length === 1 ? "" : "s"}, ${mirrored.mirroredInPlace.length} in-place, ${mirrored.resetNodes.length} reset, ${mirrored.keyframesStamped} keyframe${mirrored.keyframesStamped === 1 ? "" : "s"})`,
        });
        break;
      }

      case "solve-ik": {
        if (!Number.isFinite(op.time) || op.time < 0) {
          errors.push({
            path: `ik.${op.chainId}@${op.time}`,
            message: `IK solve timestamp must be >= 0 (got ${op.time})`,
          });
          continue;
        }
        const evaluated = evaluateScene(op.rig, {
          animation: { ...anim, duration, fps, loop, tracks },
          time: op.time,
        });
        const solved = solveTwoBoneIk(
          op.rig,
          evaluated,
          op.chainId,
          op.target,
          op.bendDirection !== undefined
            ? { bendDirection: op.bendDirection }
            : undefined,
        );
        if (!solved.ok) {
          errors.push({
            path: `ik.${op.chainId}@${op.time}`,
            message: solved.error,
          });
          continue;
        }
        const upsertRotationKf = (nodeId: string, value: number) => {
          let track = tracks.find(
            (t): t is NumericAnimationTrack =>
              t.nodeId === nodeId && t.property === "rotation",
          );
          if (!track) {
            track = { nodeId, property: "rotation", keyframes: [] };
            tracks.push(track);
          }
          const existingIdx = track.keyframes.findIndex(
            (kf) => Math.abs(kf.time - op.time) <= KEYFRAME_TIME_EPSILON,
          );
          if (existingIdx >= 0) {
            const prev = track.keyframes[existingIdx];
            track.keyframes[existingIdx] = {
              ...prev,
              time: op.time,
              value,
              ...(op.easing !== undefined ? { easing: op.easing } : {}),
            };
          } else {
            track.keyframes.push({
              time: op.time,
              value,
              ...(op.easing !== undefined ? { easing: op.easing } : {}),
            });
          }
        };
        upsertRotationKf(solved.upperId, solved.upperRotation);
        upsertRotationKf(solved.lowerId, solved.lowerRotation);
        changes.push({
          op: "solve-ik",
          target: `${op.chainId}@${op.time}`,
          summary: `Solved IK "${op.chainId}" at t=${op.time}s -> (${op.target.x}, ${op.target.y}) [${solved.upperId}.rotation=${solved.upperRotation}, ${solved.lowerId}.rotation=${solved.lowerRotation}]${op.easing ? ` (${op.easing})` : ""}`,
        });
        break;
      }

      case "move-with-pins": {
        const opErrors: PatchError[] = [];
        if (!Number.isFinite(op.time) || op.time < 0) {
          opErrors.push({
            path: `${op.nodeId}@${op.time}`,
            message: `Keyframe time must be >= 0 (got ${op.time})`,
          });
        }
        if (!Number.isFinite(op.target.x) || !Number.isFinite(op.target.y)) {
          opErrors.push({
            path: `${op.nodeId}@${op.time}`,
            message: `Move target coordinates for "${op.nodeId}" must be finite numbers.`,
          });
        }
        const targetNode = findNodeById(op.rig.root, op.nodeId);
        if (!targetNode) {
          opErrors.push({
            path: op.nodeId,
            message: `Node "${op.nodeId}" not found in rig "${op.rig.name}".`,
          });
        }
        if (op.pins.length === 0) {
          opErrors.push({
            path: "ik",
            message: "move-with-pins requires at least one pinned IK chain.",
          });
        }
        const chains = op.rig.ikChains ?? [];
        const resolvedChains: Array<{
          pin: MoveWithPinsTargetSpec;
          chain: IkChain;
        }> = [];
        for (const pin of op.pins) {
          const chain = chains.find((c) => c.id === pin.chainId);
          if (!chain) {
            opErrors.push({
              path: `ik.${pin.chainId}`,
              message: `IK chain "${pin.chainId}" not found in rig "${op.rig.name}".`,
            });
            continue;
          }
          if (chain.enabled === false) {
            opErrors.push({
              path: `ik.${pin.chainId}`,
              message: `IK chain "${pin.chainId}" is disabled.`,
            });
            continue;
          }
          if (
            pin.targetWorld &&
            (!Number.isFinite(pin.targetWorld.x) ||
              !Number.isFinite(pin.targetWorld.y))
          ) {
            opErrors.push({
              path: `ik.${pin.chainId}`,
              message: `Pinned IK target coordinates for "${pin.chainId}" must be finite numbers.`,
            });
            continue;
          }
          resolvedChains.push({ pin, chain });
        }

        if (opErrors.length > 0) {
          errors.push(...opErrors);
          continue;
        }

        const preEval = evaluateScene(op.rig, {
          animation: { ...anim, duration, fps, loop, tracks },
          time: op.time,
        });
        const pinnedTargets: Record<string, PinnedIkTarget> = {};
        let missingEval = false;
        for (const { pin, chain } of resolvedChains) {
          const effectorEval = preEval.nodes.get(chain.effectorId);
          if (!effectorEval) {
            errors.push({
              path: `ik.${chain.id}`,
              message: `Effector node "${chain.effectorId}" for IK chain "${chain.id}" not found in evaluated scene.`,
            });
            missingEval = true;
            continue;
          }
          const capturedWorld =
            pin.targetWorld ??
            applyMatrixToPoint(
              effectorEval.worldMatrix,
              effectorEval.node.pivot,
            );
          const initialEffectorWorldAngle = getNodeWorldAngle(
            effectorEval.worldMatrix,
          );
          pinnedTargets[chain.id] = {
            targetWorld: capturedWorld,
            keepEffectorLevel: op.keepLevel,
            initialEffectorWorldAngle,
          };
        }
        if (missingEval) {
          continue;
        }

        const upsertNumericKf = (
          nodeId: string,
          property: TransformProperty,
          value: number,
        ) => {
          let track = tracks.find(
            (t): t is NumericAnimationTrack =>
              t.nodeId === nodeId && t.property === property,
          );
          if (!track) {
            track = { nodeId, property, keyframes: [] };
            tracks.push(track);
          }
          const existingIdx = track.keyframes.findIndex(
            (kf) => Math.abs(kf.time - op.time) <= KEYFRAME_TIME_EPSILON,
          );
          if (existingIdx >= 0) {
            const prev = track.keyframes[existingIdx];
            track.keyframes[existingIdx] = {
              ...prev,
              time: op.time,
              value,
              ...(op.easing !== undefined ? { easing: op.easing } : {}),
            };
          } else {
            track.keyframes.push({
              time: op.time,
              value,
              ...(op.easing !== undefined ? { easing: op.easing } : {}),
            });
          }
        };

        upsertNumericKf(op.nodeId, "x", op.target.x);
        upsertNumericKf(op.nodeId, "y", op.target.y);

        const postEval = evaluateScene(op.rig, {
          animation: { ...anim, duration, fps, loop, tracks },
          time: op.time,
        });
        const solvedResult = solvePinnedIkAfterParentMove(
          op.rig,
          postEval,
          pinnedTargets,
        );
        if (solvedResult.skipped.length > 0) {
          for (const skip of solvedResult.skipped) {
            errors.push({
              path: `ik.${skip.chainId}`,
              message: skip.reason,
            });
          }
          continue;
        }

        const solvedSummaries: string[] = [];
        for (const entry of solvedResult.solved) {
          upsertNumericKf(entry.upperId, "rotation", entry.upperRotation);
          upsertNumericKf(entry.lowerId, "rotation", entry.lowerRotation);
          let part = `${entry.chainId}: ${entry.upperId}.rotation=${entry.upperRotation}, ${entry.lowerId}.rotation=${entry.lowerRotation}`;
          if (op.keepLevel && entry.effectorRotation !== undefined) {
            upsertNumericKf(
              entry.effectorId,
              "rotation",
              entry.effectorRotation,
            );
            part += `, ${entry.effectorId}.rotation=${entry.effectorRotation}`;
          }
          solvedSummaries.push(part);
        }

        changes.push({
          op: "move-with-pins",
          target: `${op.nodeId}@${op.time}`,
          summary: `Moved "${op.nodeId}" at t=${op.time}s -> (${op.target.x}, ${op.target.y}) with ${solvedResult.solved.length} pinned IK chain${solvedResult.solved.length === 1 ? "" : "s"}${op.keepLevel ? " (keep-level)" : ""} [${solvedSummaries.join("; ")}]${op.easing ? ` (${op.easing})` : ""}`,
        });
        break;
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const candidate = pruneAnimationDocument({
    ...anim,
    duration,
    fps,
    loop,
    stepHold,
    tracks,
  });

  const validated = validateAnimation(candidate);
  if (!validated.ok) {
    return { ok: false, errors: validated.errors };
  }

  return {
    ok: true,
    document: validated.data,
    changes,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
