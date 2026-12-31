import {
  IDENTITY_MATRIX,
  compensatePivotMove,
  composeLocalMatrix,
  decomposeMatrixForPivot,
  invertMatrix,
  multiplyMatrices,
} from "./math";
import { computePathBounds, formatPathNumber, parseSvgPath } from "./path";
import {
  DEFAULT_TRANSFORM,
  type CurveDeformer,
  type GroupNode,
  type IkChain,
  type Matrix2D,
  type Point2D,
  type RigDocument,
  type RigNode,
  type RotationConstraint,
  type ShapeGeometry,
  type ShapeNode,
  type Style,
} from "./types";

export function findNodeById(root: RigNode, id: string): RigNode | null {
  if (root.id === id) {
    return root;
  }
  if (root.type === "group") {
    for (const child of root.children) {
      const found = findNodeById(child, id);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

export const findNode = findNodeById;

export function findParentOf(root: GroupNode, id: string): GroupNode | null {
  if (root.id === id) {
    return null;
  }
  for (const child of root.children) {
    if (child.id === id) {
      return root;
    }
    if (child.type === "group") {
      const found = findParentOf(child, id);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

export const findParent = findParentOf;

/**
 * Returns true if `candidateId` is strictly a descendant of `ancestorId`.
 */
export function isDescendant(
  root: RigNode,
  ancestorId: string,
  candidateId: string,
): boolean {
  if (ancestorId === candidateId) {
    return false;
  }
  const ancestor = findNodeById(root, ancestorId);
  if (!ancestor || ancestor.type !== "group") {
    return false;
  }
  return findNodeById(ancestor, candidateId) !== null;
}

export function collectNodeIds(root: RigNode): Set<string> {
  const ids = new Set<string>();
  const walk = (node: RigNode) => {
    ids.add(node.id);
    if (node.type === "group") {
      for (const child of node.children) {
        walk(child);
      }
    }
  };
  walk(root);
  return ids;
}

export function generateUniqueId(root: RigNode, baseName: string): string {
  const existing = collectNodeIds(root);
  const slug =
    baseName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "") || "node";

  if (!existing.has(slug)) {
    return slug;
  }
  let counter = 2;
  while (existing.has(`${slug}_${counter}`)) {
    counter += 1;
  }
  return `${slug}_${counter}`;
}

export function updateNode(
  root: GroupNode,
  id: string,
  updater: (node: RigNode) => RigNode,
): GroupNode {
  const visit = (node: RigNode): RigNode => {
    if (node.id === id) {
      return updater(node);
    }
    if (node.type === "group") {
      let changed = false;
      const nextChildren = node.children.map((child) => {
        const updated = visit(child);
        if (updated !== child) {
          changed = true;
        }
        return updated;
      });
      return changed ? { ...node, children: nextChildren } : node;
    }
    return node;
  };

  const result = visit(root);
  return result.type === "group" ? result : root;
}

/**
 * Removes any invalid or cyclic `clipBy` references across the rig tree:
 * - missing target ID
 * - non-`ShapeNode` target
 * - self-clip (`clipBy === node.id`) or descendant-clip cycle
 */
export function sanitizeClipReferences(root: GroupNode): GroupNode {
  const nodeById = new Map<string, RigNode>();
  const ancestorsById = new Map<string, Set<string>>();

  const index = (node: RigNode, ancestors: Set<string>) => {
    nodeById.set(node.id, node);
    ancestorsById.set(node.id, new Set(ancestors));
    if (node.type === "group") {
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(node.id);
      for (const child of node.children) {
        index(child, nextAncestors);
      }
    }
  };
  index(root, new Set<string>());

  const clean = (node: RigNode): RigNode => {
    let stripClip = false;
    if (node.clipBy !== undefined) {
      const target = nodeById.get(node.clipBy);
      if (
        !target ||
        target.type !== "shape" ||
        target.id === node.id ||
        ancestorsById.get(target.id)?.has(node.id)
      ) {
        stripClip = true;
      }
    }

    if (node.type === "group") {
      let childrenChanged = false;
      const nextChildren = node.children.map((child) => {
        const cleanedChild = clean(child);
        if (cleanedChild !== child) {
          childrenChanged = true;
        }
        return cleanedChild;
      });
      if (!stripClip && !childrenChanged) {
        return node;
      }
      if (stripClip) {
        const { clipBy: _removed, ...rest } = node;
        return {
          ...rest,
          children: childrenChanged ? nextChildren : node.children,
        };
      }
      return { ...node, children: nextChildren };
    }

    if (stripClip) {
      const { clipBy: _removed, ...rest } = node;
      return rest;
    }
    return node;
  };

  const cleaned = clean(root);
  return cleaned.type === "group" ? cleaned : root;
}

/**
 * Sanitizes curve deformer bone references across the rig tree:
 * - removes bone IDs that no longer exist or are not `GroupNode`s (deduplicating if needed)
 * - drops `deformer` entirely if fewer than 2 valid bones remain or if shape is not a `path`
 */
export function sanitizeDeformerReferences(root: GroupNode): GroupNode {
  const groupIds = new Set<string>();
  const index = (node: RigNode) => {
    if (node.type === "group") {
      groupIds.add(node.id);
      for (const child of node.children) {
        index(child);
      }
    }
  };
  index(root);

  const clean = (node: RigNode): RigNode => {
    if (node.type === "group") {
      let childrenChanged = false;
      const nextChildren = node.children.map((child) => {
        const cleanedChild = clean(child);
        if (cleanedChild !== child) {
          childrenChanged = true;
        }
        return cleanedChild;
      });
      return childrenChanged ? { ...node, children: nextChildren } : node;
    }

    if (node.deformer === undefined) {
      return node;
    }

    if (node.geometry.kind !== "path") {
      const { deformer: _removed, ...rest } = node;
      return rest;
    }

    const seen = new Set<string>();
    const validBones: string[] = [];
    for (const boneId of node.deformer.boneIds) {
      if (groupIds.has(boneId) && !seen.has(boneId)) {
        seen.add(boneId);
        validBones.push(boneId);
      }
    }

    if (validBones.length < 2) {
      const { deformer: _removed, ...rest } = node;
      return rest;
    }

    const same =
      validBones.length === node.deformer.boneIds.length &&
      validBones.every((id, i) => id === node.deformer!.boneIds[i]);
    if (same) {
      return node;
    }

    return {
      ...node,
      deformer: {
        ...node.deformer,
        boneIds: validBones,
      },
    };
  };

  const cleaned = clean(root);
  return cleaned.type === "group" ? cleaned : root;
}

/**
 * Prunes any IK chains whose `upperId`, `lowerId`, or `effectorId` no longer exist,
 * are not distinct `GroupNode`s, or no longer form a direct `upperId -> lowerId -> effectorId` chain.
 * Returns `undefined` when no valid chains remain.
 */
export function sanitizeIkChains(
  root: GroupNode,
  ikChains?: IkChain[],
): IkChain[] | undefined {
  if (!ikChains || ikChains.length === 0) {
    return undefined;
  }

  const nodeById = new Map<string, RigNode>();
  const parentById = new Map<string, string | null>();
  const index = (node: RigNode, parentId: string | null) => {
    nodeById.set(node.id, node);
    parentById.set(node.id, parentId);
    if (node.type === "group") {
      for (const child of node.children) {
        index(child, node.id);
      }
    }
  };
  index(root, null);

  const valid = ikChains.filter((chain) => {
    const { upperId, lowerId, effectorId } = chain;
    if (
      upperId === lowerId ||
      lowerId === effectorId ||
      upperId === effectorId
    ) {
      return false;
    }
    const upper = nodeById.get(upperId);
    const lower = nodeById.get(lowerId);
    const effector = nodeById.get(effectorId);
    if (
      upper?.type !== "group" ||
      lower?.type !== "group" ||
      effector?.type !== "group"
    ) {
      return false;
    }
    return (
      parentById.get(lowerId) === upperId &&
      parentById.get(effectorId) === lowerId
    );
  });

  return valid.length > 0 ? valid : undefined;
}

function removeNodeWithoutClipSanitize(root: GroupNode, id: string): GroupNode {
  if (root.id === id) {
    return root;
  }
  const visit = (group: GroupNode): GroupNode => {
    let changed = false;
    let removedIndex = -1;
    const nextChildren: RigNode[] = [];
    for (let i = 0; i < group.children.length; i += 1) {
      const child = group.children[i];
      if (child.id === id) {
        changed = true;
        removedIndex = i;
        continue;
      }
      if (child.type === "group") {
        const updated = visit(child);
        if (updated !== child) {
          changed = true;
        }
        nextChildren.push(updated);
      } else {
        nextChildren.push(child);
      }
    }
    if (!changed) {
      return group;
    }
    if (
      removedIndex !== -1 &&
      group.slot === true &&
      group.activeVariant === id
    ) {
      if (nextChildren.length === 0) {
        const { activeVariant: _removed, ...rest } = group;
        return { ...rest, children: nextChildren };
      }
      const nextActive =
        nextChildren[Math.min(removedIndex, nextChildren.length - 1)].id;
      return { ...group, children: nextChildren, activeVariant: nextActive };
    }
    return { ...group, children: nextChildren };
  };
  return visit(root);
}

export function deleteNode(root: GroupNode, id: string): GroupNode {
  const without = removeNodeWithoutClipSanitize(root, id);
  return without === root
    ? root
    : sanitizeDeformerReferences(sanitizeClipReferences(without));
}

/**
 * Moves a node's pivot to `newPivot` while adjusting `transform.x` and `transform.y`
 * so the node's rendered geometry does not shift.
 */
export function moveNodePivot(
  root: GroupNode,
  id: string,
  newPivot: Point2D,
): GroupNode {
  return updateNode(root, id, (node) => ({
    ...node,
    pivot: { x: newPivot.x, y: newPivot.y },
    transform: compensatePivotMove(node.transform, node.pivot, newPivot),
  }));
}

function computeWorldMatrixMap(root: GroupNode): Map<string, Matrix2D> {
  const map = new Map<string, Matrix2D>();
  const walk = (node: RigNode, parentWorld: Matrix2D) => {
    const local = composeLocalMatrix(node.transform, node.pivot);
    const world = multiplyMatrices(parentWorld, local);
    map.set(node.id, world);
    if (node.type === "group") {
      for (const child of node.children) {
        walk(child, world);
      }
    }
  };
  walk(root, IDENTITY_MATRIX);
  return map;
}

export interface GroupNodesOptions {
  id?: string;
  name?: string;
}

export interface GroupNodesResult {
  root: GroupNode;
  groupId: string | null;
}

/**
 * Groups the specified sibling nodes (under the first valid node's parent) into a new GroupNode
 * inserted at the earliest selected child's draw-order index.
 */
export function groupNodes(
  root: GroupNode,
  nodeIds: string[],
  options?: GroupNodesOptions,
): GroupNodesResult {
  const uniqueIds = Array.from(new Set(nodeIds)).filter((id) => id !== root.id);
  if (uniqueIds.length === 0) {
    return { root, groupId: null };
  }

  const firstParent = findParentOf(root, uniqueIds[0]);
  if (!firstParent) {
    return { root, groupId: null };
  }

  const idSet = new Set(uniqueIds);
  const siblingsToGroup: RigNode[] = [];
  let insertIndex = -1;

  firstParent.children.forEach((child, idx) => {
    if (idSet.has(child.id)) {
      if (insertIndex === -1) {
        insertIndex = idx;
      }
      siblingsToGroup.push(child);
    }
  });

  if (siblingsToGroup.length === 0) {
    return { root, groupId: null };
  }

  const avgPivot: Point2D = {
    x:
      siblingsToGroup.reduce((sum, n) => sum + n.pivot.x, 0) /
      siblingsToGroup.length,
    y:
      siblingsToGroup.reduce((sum, n) => sum + n.pivot.y, 0) /
      siblingsToGroup.length,
  };

  const groupName = options?.name?.trim() || "Group";
  const groupId =
    options?.id && !collectNodeIds(root).has(options.id)
      ? options.id
      : generateUniqueId(root, options?.id ?? groupName);

  const newGroup: GroupNode = {
    id: groupId,
    name: groupName,
    type: "group",
    visible: true,
    pivot: {
      x: Number(avgPivot.x.toFixed(4)),
      y: Number(avgPivot.y.toFixed(4)),
    },
    transform: { ...DEFAULT_TRANSFORM },
    children: siblingsToGroup,
  };

  const nextRoot = updateNode(root, firstParent.id, (parentNode) => {
    if (parentNode.type !== "group") {
      return parentNode;
    }
    const groupedSet = new Set(siblingsToGroup.map((n) => n.id));
    const remaining: RigNode[] = [];
    parentNode.children.forEach((child, idx) => {
      if (idx === insertIndex) {
        remaining.push(newGroup);
      }
      if (!groupedSet.has(child.id)) {
        remaining.push(child);
      }
    });
    if (
      parentNode.slot === true &&
      parentNode.activeVariant !== undefined &&
      groupedSet.has(parentNode.activeVariant)
    ) {
      return { ...parentNode, children: remaining, activeVariant: groupId };
    }
    return { ...parentNode, children: remaining };
  });

  return { root: nextRoot, groupId };
}

/**
 * Ungroups `groupId` by splicing its children into its parent at the group's index.
 * Preserves each child's composed transform when the group had non-identity transforms.
 */
export function ungroupNode(root: GroupNode, groupId: string): GroupNode {
  if (root.id === groupId) {
    return root;
  }
  const target = findNodeById(root, groupId);
  if (!target || target.type !== "group") {
    return root;
  }
  const parent = findParentOf(root, groupId);
  if (!parent) {
    return root;
  }

  const groupLocal = composeLocalMatrix(target.transform, target.pivot);
  const promotedChildren: RigNode[] = target.children.map((child) => {
    const childLocal = composeLocalMatrix(child.transform, child.pivot);
    const combined = multiplyMatrices(groupLocal, childLocal);
    const nextTransform = decomposeMatrixForPivot(
      combined,
      child.pivot,
      Number((target.transform.opacity * child.transform.opacity).toFixed(6)),
    );
    return {
      ...child,
      transform: nextTransform,
    };
  });

  const ungrouped = updateNode(root, parent.id, (parentNode) => {
    if (parentNode.type !== "group") {
      return parentNode;
    }
    const nextChildren: RigNode[] = [];
    for (const child of parentNode.children) {
      if (child.id === groupId) {
        nextChildren.push(...promotedChildren);
      } else {
        nextChildren.push(child);
      }
    }
    if (parentNode.slot === true && parentNode.activeVariant === groupId) {
      const nextActive = promotedChildren[0]?.id ?? nextChildren[0]?.id;
      if (nextActive === undefined) {
        const { activeVariant: _removed, ...rest } = parentNode;
        return { ...rest, children: nextChildren };
      }
      return {
        ...parentNode,
        children: nextChildren,
        activeVariant: nextActive,
      };
    }
    return { ...parentNode, children: nextChildren };
  });

  return sanitizeDeformerReferences(sanitizeClipReferences(ungrouped));
}

export interface ReparentResult {
  root: GroupNode;
  ok: boolean;
  reason?: string;
}

/**
 * Moves `nodeId` to become a child of `newParentId` (at optional `index`).
 * Rejects cycles (moving a node into itself or any of its descendants) and root moves.
 * Preserves the node's world-space transform after reparenting.
 * Maintains `activeVariant` invariants on source and destination swap slots.
 */
export function reparentNode(
  root: GroupNode,
  nodeId: string,
  newParentId: string,
  index?: number,
): ReparentResult {
  if (nodeId === root.id) {
    return { root, ok: false, reason: "Cannot reparent the root group." };
  }
  if (nodeId === newParentId) {
    return { root, ok: false, reason: "Cannot reparent a node onto itself." };
  }
  const node = findNodeById(root, nodeId);
  if (!node) {
    return { root, ok: false, reason: `Node "${nodeId}" not found.` };
  }
  const newParent = findNodeById(root, newParentId);
  if (!newParent || newParent.type !== "group") {
    return {
      root,
      ok: false,
      reason: `Target parent "${newParentId}" is not a group.`,
    };
  }
  if (isDescendant(root, nodeId, newParentId)) {
    return {
      root,
      ok: false,
      reason: `Cannot move "${nodeId}" into its own descendant "${newParentId}".`,
    };
  }

  const worldMatrices = computeWorldMatrixMap(root);
  const nodeWorld = worldMatrices.get(nodeId) ?? IDENTITY_MATRIX;
  const newParentWorld = worldMatrices.get(newParentId) ?? IDENTITY_MATRIX;
  const invNewParentWorld = invertMatrix(newParentWorld);

  let updatedNode: RigNode = node;
  if (invNewParentWorld) {
    const newLocalMatrix = multiplyMatrices(invNewParentWorld, nodeWorld);
    const decomposed = decomposeMatrixForPivot(
      newLocalMatrix,
      node.pivot,
      node.transform.opacity,
    );
    updatedNode = {
      ...node,
      transform:
        node.transform.zIndex !== undefined
          ? { ...decomposed, zIndex: node.transform.zIndex }
          : decomposed,
    };
  }

  const oldParent = findParentOf(root, nodeId);
  if (oldParent && oldParent.id === newParentId) {
    const reorderedRoot = updateNode(root, newParentId, (parentNode) => {
      if (parentNode.type !== "group") {
        return parentNode;
      }
      const nextChildren = parentNode.children.filter((c) => c.id !== nodeId);
      const insertAt =
        index === undefined
          ? nextChildren.length
          : Math.max(0, Math.min(index, nextChildren.length));
      nextChildren.splice(insertAt, 0, updatedNode);
      return { ...parentNode, children: nextChildren };
    });
    return {
      root: sanitizeDeformerReferences(sanitizeClipReferences(reorderedRoot)),
      ok: true,
    };
  }

  const withoutNode = removeNodeWithoutClipSanitize(root, nodeId);
  const insertedRoot = updateNode(withoutNode, newParentId, (parentNode) => {
    if (parentNode.type !== "group") {
      return parentNode;
    }
    const wasEmpty = parentNode.children.length === 0;
    const nextChildren = [...parentNode.children];
    const insertAt =
      index === undefined
        ? nextChildren.length
        : Math.max(0, Math.min(index, nextChildren.length));
    nextChildren.splice(insertAt, 0, updatedNode);
    if (parentNode.slot === true && wasEmpty) {
      return {
        ...parentNode,
        children: nextChildren,
        activeVariant: updatedNode.id,
      };
    }
    return { ...parentNode, children: nextChildren };
  });

  return {
    root: sanitizeDeformerReferences(sanitizeClipReferences(insertedRoot)),
    ok: true,
  };
}

export interface SetClipResult {
  root: GroupNode;
  ok: boolean;
  reason?: string;
}

/**
 * Sets or clears `clipBy` on `nodeId` after validating that the target is a valid
 * non-self, non-descendant `ShapeNode`. Passing `null` or `undefined` clears `clipBy`.
 */
export function setNodeClipBy(
  root: GroupNode,
  nodeId: string,
  clipShapeId: string | null | undefined,
): SetClipResult {
  const node = findNodeById(root, nodeId);
  if (!node) {
    return { root, ok: false, reason: `Node "${nodeId}" not found.` };
  }

  if (clipShapeId === null || clipShapeId === undefined) {
    const nextRoot = updateNode(root, nodeId, (current) => {
      if (current.clipBy === undefined) {
        return current;
      }
      const { clipBy: _removed, ...rest } = current;
      return rest;
    });
    return { root: nextRoot, ok: true };
  }

  if (clipShapeId === nodeId) {
    return {
      root,
      ok: false,
      reason: `Node "${nodeId}" cannot clip itself (clipBy "${clipShapeId}").`,
    };
  }

  const target = findNodeById(root, clipShapeId);
  if (!target) {
    return {
      root,
      ok: false,
      reason: `Clip target "${clipShapeId}" does not match any node in rig.`,
    };
  }

  if (target.type !== "shape") {
    return {
      root,
      ok: false,
      reason: `Clip target "${clipShapeId}" must be a shape node (got "${target.type}").`,
    };
  }

  if (isDescendant(root, nodeId, clipShapeId)) {
    return {
      root,
      ok: false,
      reason: `Clip target "${clipShapeId}" is a descendant of "${nodeId}" (would create a clipping cycle).`,
    };
  }

  const nextRoot = updateNode(root, nodeId, (current) => ({
    ...current,
    clipBy: clipShapeId,
  }));
  return { root: nextRoot, ok: true };
}

/**
 * Returns all `ShapeNode`s in `root` (in tree order) that are valid `clipBy`
 * targets for `nodeId` (excluding `nodeId` itself and any descendants of `nodeId`).
 */
export function listValidClipTargets(
  root: GroupNode,
  nodeId: string,
): ShapeNode[] {
  const results: ShapeNode[] = [];
  const walk = (node: RigNode) => {
    if (node.id === nodeId) {
      return;
    }
    if (node.type === "shape") {
      results.push(node);
      return;
    }
    for (const child of node.children) {
      walk(child);
    }
  };
  walk(root);
  return results;
}

/**
 * Toggles a GroupNode's swap-slot status cleanly.
 * - When enabled: sets `slot: true` and ensures `activeVariant` points to a valid direct child (or omits it if empty).
 * - When disabled: removes both `slot` and `activeVariant` properties.
 */
export function setGroupSlot(
  root: GroupNode,
  nodeId: string,
  enabled: boolean,
): GroupNode {
  return updateNode(root, nodeId, (node) => {
    if (node.type !== "group") {
      return node;
    }
    if (enabled) {
      const hasValidActive =
        node.activeVariant !== undefined &&
        node.children.some((c) => c.id === node.activeVariant);
      const nextActive = hasValidActive
        ? node.activeVariant
        : node.children[0]?.id;
      if (nextActive === undefined) {
        const { activeVariant: _removed, ...rest } = node;
        return { ...rest, slot: true };
      }
      return { ...node, slot: true, activeVariant: nextActive };
    }
    const { slot: _slot, activeVariant: _activeVariant, ...rest } = node;
    return rest;
  });
}

export const toggleNodeSlot = setGroupSlot;

/**
 * Sets `activeVariant` on a `slot: true` GroupNode when `variantId` matches a direct child ID.
 * Returns the tree unchanged if the node is missing, not a swap slot, or `variantId` is not a direct child.
 */
export function setActiveVariant(
  root: GroupNode,
  nodeId: string,
  variantId: string,
): GroupNode {
  return updateNode(root, nodeId, (node) => {
    if (node.type !== "group" || node.slot !== true) {
      return node;
    }
    if (!node.children.some((c) => c.id === variantId)) {
      return node;
    }
    if (node.activeVariant === variantId) {
      return node;
    }
    return { ...node, activeVariant: variantId };
  });
}

/**
 * Reorders `nodeId` within its parent's `children` array.
 * - `"up"`: move one step earlier (behind in draw order / higher in tree list)
 * - `"down"`: move one step later (in front in draw order / lower in tree list)
 * - `number`: move directly to that target index (clamped to valid range)
 */
export function reorderNode(
  root: GroupNode,
  nodeId: string,
  target: "up" | "down" | number,
): GroupNode {
  const parent = findParentOf(root, nodeId);
  if (!parent) {
    return root;
  }
  const currentIndex = parent.children.findIndex((c) => c.id === nodeId);
  if (currentIndex === -1) {
    return root;
  }

  let nextIndex: number;
  if (target === "up") {
    nextIndex = Math.max(0, currentIndex - 1);
  } else if (target === "down") {
    nextIndex = Math.min(parent.children.length - 1, currentIndex + 1);
  } else {
    nextIndex = Math.max(0, Math.min(parent.children.length - 1, target));
  }

  if (nextIndex === currentIndex) {
    return root;
  }

  return updateNode(root, parent.id, (parentNode) => {
    if (parentNode.type !== "group") {
      return parentNode;
    }
    const nextChildren = [...parentNode.children];
    const [moved] = nextChildren.splice(currentIndex, 1);
    nextChildren.splice(nextIndex, 0, moved);
    return { ...parentNode, children: nextChildren };
  });
}

export type ShapeKind = ShapeGeometry["kind"];

export interface AddNodeOptions {
  /** Optional insertion index inside `parent.children` (clamped; defaults to append). */
  index?: number;
  /**
   * When true and `parent` is a `slot: true` GroupNode, also switches
   * `parent.activeVariant` to `node.id` even if the slot was already non-empty.
   * Used by the web UI; CLI omits/sets false so existing activeVariant is preserved
   * unless the slot was empty.
   */
  activateInSlot?: boolean;
}

export interface AddNodeResult {
  root: GroupNode;
  ok: boolean;
  reason?: string;
}

export interface CreateDefaultShapeOptions {
  id: string;
  name?: string;
  /** Local-space center point for default geometry placement (defaults to { x: 0, y: 0 }). */
  center?: Point2D;
  /** Optional explicit geometry override (if provided, pivot defaults to geometry center). */
  geometry?: ShapeGeometry;
  /** Optional explicit pivot override (defaults to geometry center). */
  pivot?: Point2D;
  /** Optional style overrides merged over kind-appropriate defaults. */
  style?: Partial<Style>;
}

/**
 * Appends (or inserts at `options.index`) `node` under `parentGroupId`.
 * - Rejects missing or non-group `parentGroupId`.
 * - Rejects duplicate node IDs anywhere in `root` (including descendants of `node`).
 * - Automatically sets `activeVariant = node.id` if `parent` is an empty swap slot
 *   (`slot === true && children.length === 0`) or if `options?.activateInSlot` is true.
 */
export function addNode(
  root: GroupNode,
  parentGroupId: string,
  node: RigNode,
  options?: AddNodeOptions,
): AddNodeResult {
  const parent = findNodeById(root, parentGroupId);
  if (!parent) {
    return {
      root,
      ok: false,
      reason: `Parent group "${parentGroupId}" not found.`,
    };
  }
  if (parent.type !== "group") {
    return {
      root,
      ok: false,
      reason: `Target parent "${parentGroupId}" is not a group (got "${parent.type}").`,
    };
  }

  const existingIds = collectNodeIds(root);
  const incomingIds = collectNodeIds(node);
  for (const id of incomingIds) {
    if (existingIds.has(id)) {
      return {
        root,
        ok: false,
        reason: `Duplicate node ID "${id}" already exists in rig.`,
      };
    }
  }

  const nextRoot = updateNode(root, parentGroupId, (parentNode) => {
    if (parentNode.type !== "group") {
      return parentNode;
    }
    const wasEmpty = parentNode.children.length === 0;
    const nextChildren = [...parentNode.children];
    const insertAt =
      options?.index === undefined
        ? nextChildren.length
        : Math.max(0, Math.min(options.index, nextChildren.length));
    nextChildren.splice(insertAt, 0, node);

    if (parentNode.slot === true && (wasEmpty || options?.activateInSlot === true)) {
      return {
        ...parentNode,
        children: nextChildren,
        activeVariant: node.id,
      };
    }
    return { ...parentNode, children: nextChildren };
  });

  return { root: nextRoot, ok: true };
}

const DEFAULT_FILLED_STYLE: Style = {
  fill: "#4f86f7",
  stroke: "#1d2b4f",
  strokeWidth: 3,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

const DEFAULT_STROKED_STYLE: Style = {
  fill: "none",
  stroke: "#1d2b4f",
  strokeWidth: 4,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

const DEFAULT_SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: "Rectangle",
  circle: "Circle",
  ellipse: "Ellipse",
  polygon: "Polygon",
  line: "Line",
  path: "Path",
};

function computeGeometryCenter(
  geometry: ShapeGeometry,
  fallback: Point2D,
): Point2D {
  switch (geometry.kind) {
    case "rect":
      return {
        x: geometry.x + geometry.width / 2,
        y: geometry.y + geometry.height / 2,
      };
    case "circle":
      return { x: geometry.cx, y: geometry.cy };
    case "ellipse":
      return { x: geometry.cx, y: geometry.cy };
    case "line":
      return {
        x: (geometry.x1 + geometry.x2) / 2,
        y: (geometry.y1 + geometry.y2) / 2,
      };
    case "polygon": {
      const nums = geometry.points
        .trim()
        .split(/[\s,]+/)
        .filter((s) => s.length > 0)
        .map(Number)
        .filter((n) => Number.isFinite(n));
      if (nums.length < 2) {
        return { ...fallback };
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const x = nums[i];
        const y = nums[i + 1];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    }
    case "path": {
      const parsed = parseSvgPath(geometry.d);
      if (parsed.ok) {
        const bounds = computePathBounds(parsed.path);
        if (bounds) {
          return { x: bounds.centerX, y: bounds.centerY };
        }
      }
      return { ...fallback };
    }
  }
}

function buildDefaultGeometry(kind: ShapeKind, center: Point2D): ShapeGeometry {
  const cx = center.x;
  const cy = center.y;
  const f = formatPathNumber;

  switch (kind) {
    case "rect":
      return {
        kind: "rect",
        x: cx - 50,
        y: cy - 35,
        width: 100,
        height: 70,
        rx: 8,
      };
    case "circle":
      return {
        kind: "circle",
        cx,
        cy,
        r: 40,
      };
    case "ellipse":
      return {
        kind: "ellipse",
        cx,
        cy,
        rx: 50,
        ry: 35,
      };
    case "polygon": {
      const r = 45;
      const dx = r * Math.cos(Math.PI / 6);
      const dy = r * Math.sin(Math.PI / 6);
      const points = `${f(cx)},${f(cy - r)} ${f(cx + dx)},${f(cy + dy)} ${f(cx - dx)},${f(cy + dy)}`;
      return { kind: "polygon", points };
    }
    case "line":
      return {
        kind: "line",
        x1: cx - 50,
        y1: cy,
        x2: cx + 50,
        y2: cy,
      };
    case "path":
      return {
        kind: "path",
        d: `M ${f(cx - 45)} ${f(cy + 20)} C ${f(cx - 45)} ${f(cy - 30)} ${f(cx + 45)} ${f(cy - 30)} ${f(cx + 45)} ${f(cy + 20)}`,
      };
  }
}

/**
 * Creates a clean, schema-valid `ShapeNode` for any `ShapeKind` with centered
 * pivot, identity rest transform, and sensible default stroke/fill styling.
 */
export function createDefaultShapeNode(
  kind: ShapeKind,
  options: CreateDefaultShapeOptions,
): ShapeNode {
  const center: Point2D = {
    x: options.center?.x ?? 0,
    y: options.center?.y ?? 0,
  };
  const geometry = options.geometry ?? buildDefaultGeometry(kind, center);
  const defaultPivot = options.geometry
    ? computeGeometryCenter(options.geometry, center)
    : { x: center.x, y: center.y };
  const pivot: Point2D = options.pivot
    ? { x: options.pivot.x, y: options.pivot.y }
    : {
        x: Number(defaultPivot.x.toFixed(4)),
        y: Number(defaultPivot.y.toFixed(4)),
      };

  const baseStyle =
    kind === "line" || kind === "path"
      ? DEFAULT_STROKED_STYLE
      : DEFAULT_FILLED_STYLE;

  const style: Style = {
    ...baseStyle,
    ...(options.style ?? {}),
  };

  return {
    id: options.id,
    name: options.name?.trim() || DEFAULT_SHAPE_LABELS[kind],
    type: "shape",
    visible: true,
    pivot,
    transform: { ...DEFAULT_TRANSFORM },
    geometry,
    style,
  };
}

export interface TreeMutationResult {
  root: GroupNode;
  ok: boolean;
  reason?: string;
}

export interface RigIkMutationResult {
  rig: RigDocument;
  ok: boolean;
  reason?: string;
}

/**
 * Sets or clears `constraints.rotation` on a `GroupNode`.
 * Passing `null` or `undefined` clears the rotation constraint (and omits `constraints` if empty).
 */
export function setNodeRotationConstraint(
  root: GroupNode,
  nodeId: string,
  constraint: RotationConstraint | null | undefined,
): TreeMutationResult {
  const target = findNodeById(root, nodeId);
  if (!target) {
    return { root, ok: false, reason: `Node "${nodeId}" not found.` };
  }
  if (target.type !== "group") {
    return {
      root,
      ok: false,
      reason: `Rotation constraints can only be set on group nodes (got "${target.type}" for "${nodeId}").`,
    };
  }

  if (constraint === null || constraint === undefined) {
    const nextRoot = updateNode(root, nodeId, (node) => {
      if (node.type !== "group" || !node.constraints?.rotation) {
        return node;
      }
      const { rotation: _removed, ...otherConstraints } = node.constraints;
      if (Object.keys(otherConstraints).length === 0) {
        const { constraints: _dropped, ...rest } = node;
        return rest;
      }
      return { ...node, constraints: otherConstraints };
    });
    return { root: nextRoot, ok: true };
  }

  if (!Number.isFinite(constraint.min) || !Number.isFinite(constraint.max)) {
    return {
      root,
      ok: false,
      reason: `Rotation constraint min and max must be finite numbers.`,
    };
  }
  if (constraint.min > constraint.max) {
    return {
      root,
      ok: false,
      reason: `Rotation constraint min (${constraint.min}) must be <= max (${constraint.max}).`,
    };
  }

  const nextRoot = updateNode(root, nodeId, (node) => {
    if (node.type !== "group") {
      return node;
    }
    return {
      ...node,
      constraints: {
        ...(node.constraints ?? {}),
        rotation: { min: constraint.min, max: constraint.max },
      },
    };
  });
  return { root: nextRoot, ok: true };
}

/**
 * Sets or clears `constraints.lockTranslate` on a `GroupNode`.
 * - `true` / `false`: writes `constraints.lockTranslate`.
 * - `null` / `undefined`: removes `constraints.lockTranslate` and prunes empty `constraints: {}`.
 * Rejects missing nodes or `ShapeNode` targets with `{ ok: false, reason }`.
 */
export function setNodeTranslateLock(
  root: GroupNode,
  nodeId: string,
  lockTranslate: boolean | null | undefined,
): TreeMutationResult {
  const target = findNodeById(root, nodeId);
  if (!target) {
    return { root, ok: false, reason: `Node "${nodeId}" not found.` };
  }
  if (target.type !== "group") {
    return {
      root,
      ok: false,
      reason: `Translate lock constraints can only be set on group nodes (got "${target.type}" for "${nodeId}").`,
    };
  }

  if (lockTranslate === null || lockTranslate === undefined) {
    const nextRoot = updateNode(root, nodeId, (node) => {
      if (node.type !== "group" || node.constraints?.lockTranslate === undefined) {
        return node;
      }
      const { lockTranslate: _removed, ...otherConstraints } = node.constraints;
      if (Object.keys(otherConstraints).length === 0) {
        const { constraints: _dropped, ...rest } = node;
        return rest;
      }
      return { ...node, constraints: otherConstraints };
    });
    return { root: nextRoot, ok: true };
  }

  const nextRoot = updateNode(root, nodeId, (node) => {
    if (node.type !== "group") {
      return node;
    }
    return {
      ...node,
      constraints: {
        ...(node.constraints ?? {}),
        lockTranslate,
      },
    };
  });
  return { root: nextRoot, ok: true };
}

/**
 * Sets or clears `deformer` on a `path` `ShapeNode`.
 * Passing `null` or `undefined` clears `deformer`.
 */
export function setShapeDeformer(
  root: GroupNode,
  shapeId: string,
  deformer: CurveDeformer | null | undefined,
): TreeMutationResult {
  const target = findNodeById(root, shapeId);
  if (!target) {
    return { root, ok: false, reason: `Node "${shapeId}" not found.` };
  }
  if (target.type !== "shape") {
    return {
      root,
      ok: false,
      reason: `Deformer can only be set on a shape node (got "${target.type}" for "${shapeId}").`,
    };
  }

  if (deformer === null || deformer === undefined) {
    const nextRoot = updateNode(root, shapeId, (node) => {
      if (node.type !== "shape" || node.deformer === undefined) {
        return node;
      }
      const { deformer: _removed, ...rest } = node;
      return rest;
    });
    return { root: nextRoot, ok: true };
  }

  if (target.geometry.kind !== "path") {
    return {
      root,
      ok: false,
      reason: `Deformer on shape "${shapeId}" is only supported on "path" shapes (got "${target.geometry.kind}").`,
    };
  }

  const parsedPath = parseSvgPath(target.geometry.d);
  if (!parsedPath.ok) {
    return {
      root,
      ok: false,
      reason: `Deformed path shape "${shapeId}" has invalid SVG path data: ${parsedPath.error}`,
    };
  }

  if (deformer.boneIds.length < 2) {
    return {
      root,
      ok: false,
      reason: `Deformer requires at least 2 boneIds (got ${deformer.boneIds.length}).`,
    };
  }

  const seenBones = new Set<string>();
  for (const boneId of deformer.boneIds) {
    if (seenBones.has(boneId)) {
      return {
        root,
        ok: false,
        reason: `Deformer contains duplicate boneId "${boneId}".`,
      };
    }
    seenBones.add(boneId);
    const bone = findNodeById(root, boneId);
    if (!bone) {
      return {
        root,
        ok: false,
        reason: `Deformer boneId "${boneId}" does not match any node in rig.`,
      };
    }
    if (bone.type !== "group") {
      return {
        root,
        ok: false,
        reason: `Deformer boneId "${boneId}" must reference a group node (got "${bone.type}").`,
      };
    }
  }

  if (
    deformer.falloff !== undefined &&
    (!Number.isFinite(deformer.falloff) || deformer.falloff <= 0)
  ) {
    return {
      root,
      ok: false,
      reason: `Deformer falloff must be a positive finite number (got ${deformer.falloff}).`,
    };
  }

  const cleanDeformer: CurveDeformer = {
    type: "curve",
    boneIds: [...deformer.boneIds],
    ...(deformer.falloff !== undefined ? { falloff: deformer.falloff } : {}),
  };

  const nextRoot = updateNode(root, shapeId, (node) => {
    if (node.type !== "shape") {
      return node;
    }
    return {
      ...node,
      deformer: cleanDeformer,
    };
  });
  return { root: nextRoot, ok: true };
}

function validateIkChainAgainstRoot(
  root: GroupNode,
  chain: IkChain,
): string | null {
  if (!chain.id.trim()) {
    return "IK chain id must be a non-empty string.";
  }
  if (!chain.name.trim()) {
    return "IK chain name must be a non-empty string.";
  }
  if (chain.bendDirection !== 1 && chain.bendDirection !== -1) {
    return `IK chain bendDirection must be 1 or -1 (got ${String(chain.bendDirection)}).`;
  }
  const { upperId, lowerId, effectorId } = chain;
  if (
    upperId === lowerId ||
    lowerId === effectorId ||
    upperId === effectorId
  ) {
    return `IK chain "${chain.id}" must reference 3 distinct group nodes.`;
  }
  const upper = findNodeById(root, upperId);
  const lower = findNodeById(root, lowerId);
  const effector = findNodeById(root, effectorId);
  if (!upper || upper.type !== "group") {
    return `IK chain "${chain.id}" upperId "${upperId}" must reference an existing group node.`;
  }
  if (!lower || lower.type !== "group") {
    return `IK chain "${chain.id}" lowerId "${lowerId}" must reference an existing group node.`;
  }
  if (!effector || effector.type !== "group") {
    return `IK chain "${chain.id}" effectorId "${effectorId}" must reference an existing group node.`;
  }
  if (findParentOf(root, lowerId)?.id !== upperId) {
    return `IK chain "${chain.id}" lowerId "${lowerId}" must be a direct child of upperId "${upperId}".`;
  }
  if (findParentOf(root, effectorId)?.id !== lowerId) {
    return `IK chain "${chain.id}" effectorId "${effectorId}" must be a direct child of lowerId "${lowerId}".`;
  }
  return null;
}

/**
 * Adds a new 2-bone IK chain to `rig.ikChains`, rejecting duplicate chain IDs or broken ancestry.
 */
export function addIkChain(
  rig: RigDocument,
  chain: IkChain,
): RigIkMutationResult {
  const existing = rig.ikChains ?? [];
  if (existing.some((c) => c.id === chain.id)) {
    return {
      rig,
      ok: false,
      reason: `IK chain with id "${chain.id}" already exists.`,
    };
  }
  const err = validateIkChainAgainstRoot(rig.root, chain);
  if (err) {
    return { rig, ok: false, reason: err };
  }
  return {
    rig: {
      ...rig,
      ikChains: [...existing, { ...chain }],
    },
    ok: true,
  };
}

/**
 * Adds or updates a 2-bone IK chain by `chain.id` after validating ancestry and node types.
 */
export function upsertIkChain(
  rig: RigDocument,
  chain: IkChain,
): RigIkMutationResult {
  const err = validateIkChainAgainstRoot(rig.root, chain);
  if (err) {
    return { rig, ok: false, reason: err };
  }
  const existing = rig.ikChains ?? [];
  const idx = existing.findIndex((c) => c.id === chain.id);
  const nextChains =
    idx === -1
      ? [...existing, { ...chain }]
      : existing.map((c, i) => (i === idx ? { ...chain } : c));
  return {
    rig: {
      ...rig,
      ikChains: nextChains,
    },
    ok: true,
  };
}

/**
 * Removes an IK chain by `chainId`. Omits `rig.ikChains` when no chains remain.
 */
export function removeIkChain(
  rig: RigDocument,
  chainId: string,
): RigIkMutationResult {
  const existing = rig.ikChains ?? [];
  if (!existing.some((c) => c.id === chainId)) {
    return {
      rig,
      ok: false,
      reason: `IK chain "${chainId}" not found.`,
    };
  }
  const nextChains = existing.filter((c) => c.id !== chainId);
  if (nextChains.length === 0) {
    const { ikChains: _removed, ...rest } = rig;
    return { rig: rest, ok: true };
  }
  return {
    rig: {
      ...rig,
      ikChains: nextChains,
    },
    ok: true,
  };
}

/**
 * Enables, disables, or toggles an IK chain's `enabled` flag (defaults to `true` when omitted).
 */
export function toggleIkChain(
  rig: RigDocument,
  chainId: string,
  enabled?: boolean,
): RigIkMutationResult {
  const existing = rig.ikChains ?? [];
  const target = existing.find((c) => c.id === chainId);
  if (!target) {
    return {
      rig,
      ok: false,
      reason: `IK chain "${chainId}" not found.`,
    };
  }
  const nextEnabled =
    enabled !== undefined ? enabled : !(target.enabled ?? true);
  return {
    rig: {
      ...rig,
      ikChains: existing.map((c) =>
        c.id === chainId ? { ...c, enabled: nextEnabled } : c,
      ),
    },
    ok: true,
  };
}

/**
 * Flips an IK chain's `bendDirection` between `1` and `-1`.
 */
export function flipIkChainBend(
  rig: RigDocument,
  chainId: string,
): RigIkMutationResult {
  const existing = rig.ikChains ?? [];
  const target = existing.find((c) => c.id === chainId);
  if (!target) {
    return {
      rig,
      ok: false,
      reason: `IK chain "${chainId}" not found.`,
    };
  }
  return {
    rig: {
      ...rig,
      ikChains: existing.map((c) =>
        c.id === chainId
          ? { ...c, bendDirection: c.bendDirection === 1 ? -1 : 1 }
          : c,
      ),
    },
    ok: true,
  };
}


