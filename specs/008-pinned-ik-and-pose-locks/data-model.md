# Data Model & Contracts: Pinned IK & Pose Joint Locks

**Feature**: `008-pinned-ik-and-pose-locks` | **Date**: 2026-12-31 | **Schema Version**: `"1.0"` (100% backward-compatible)

---

## 1. Persistent Rig Schema Extensions (`src/core/types.ts` & `src/core/schema.ts`)

### TypeScript (`src/core/types.ts`)

```ts
export interface NodeConstraints {
  rotation?: RotationConstraint;
  /**
   * Optional Pose/Animation translation lock override for a GroupNode.
   * - `true`: lock X/Y translation in Pose & Animation modes.
   * - `false`: allow X/Y translation in Pose & Animation modes.
   * - `undefined` (omitted): apply smart default via `isNodeTranslateLocked(rig, nodeId)`.
   * Never restricts Rig mode and never alters `evaluateScene()` runtime evaluation.
   */
  lockTranslate?: boolean;
}
```

### Zod Schema (`src/core/schema.ts`)

```ts
export const NodeConstraintsSchema = z
  .object({
    rotation: RotationConstraintSchema.optional(),
    lockTranslate: z
      .boolean({
        invalid_type_error: "constraints.lockTranslate must be a boolean",
      })
      .optional(),
  })
  .passthrough();
```

**Validation & Diagnostic Rules**:
- Valid only on `GroupNode.constraints` (existing `GroupNodeSchema` already mounts `constraints: NodeConstraintsSchema.optional()`).
- If `constraints.lockTranslate` is present and not a `boolean` (e.g. `"true"`, `1`, `null`), Zod emits an issue at path `...constraints.lockTranslate` with message `"constraints.lockTranslate must be a boolean"`.
- `src/cli/types.ts` adds `"INVALID_TRANSLATE_LOCK"` to `DiagnosticCode`.
- `src/cli/commands/validate.ts` (`classifySchemaIssue`) maps any schema issue whose `path` ends with `.lockTranslate` or whose `message` mentions `lockTranslate` to `{ severity: "error", code: "INVALID_TRANSLATE_LOCK", path, message }`, causing `vstudio validate` to exit `1` (`EXIT_DOMAIN_ERROR`).
- `evaluateScene()` in `src/core/evaluate.ts` MUST NOT filter, zero, or block existing `x`/`y` overrides or keyframes on translate-locked nodes.

---

## 2. Pure Core IK & Lock Contracts (`src/core/ik.ts`)

### Types

```ts
/**
 * Transient runtime pin descriptor for a single IkChain.
 * Stored in editor state or constructed ephemerally during CLI `--move-with-pins`.
 * NEVER serialized to rig.vstudio.json, *.pose.json, or *.anim.json.
 */
export interface PinnedIkTarget {
  /** World-space (canvas SVG) anchor position where the chain's effector should stay planted. */
  targetWorld: Point2D;
  /** When true, counter-rotate `chain.effectorId` to preserve `initialEffectorWorldAngle`. */
  keepEffectorLevel: boolean;
  /** Target world-space angle (degrees in (-180, 180]) for `chain.effectorId` when `keepEffectorLevel` is true. */
  initialEffectorWorldAngle: number;
}

export interface PinnedIkSolveEntry {
  chainId: string;
  upperId: string;
  lowerId: string;
  effectorId: string;
  /** Solved local rotation for upperId (degrees, rounded to 4 decimals, no -0). */
  upperRotation: number;
  /** Solved local rotation for lowerId (degrees, rounded to 4 decimals, no -0). */
  lowerRotation: number;
  /** Solved local rotation for effectorId when `keepEffectorLevel === true` (clamped & rounded to 4 decimals, no -0). */
  effectorRotation?: number;
  /** True when targetWorld was within [|L1 - L2|, L1 + L2]. */
  reachable: boolean;
  /** True when upperRotation or lowerRotation was clamped by constraints.rotation. */
  clamped: boolean;
  /** True when effectorRotation was clamped by effectorId.constraints.rotation (false when keepEffectorLevel is false). */
  effectorClamped: boolean;
  /** Resulting effector world pivot after applying solved rotations. */
  effectorWorld: Point2D;
}

export interface PinnedIkSkippedEntry {
  chainId: string;
  reason: string;
}

export interface SolvePinnedIkResult {
  solved: PinnedIkSolveEntry[];
  skipped: PinnedIkSkippedEntry[];
}
```

### Pure Functions

#### `isNodeTranslateLocked(rig: RigDocument, nodeId: string): boolean`
Deterministic Pose/Animation translation lock resolution:
1. Find `node = findNodeById(rig.root, nodeId)`.
2. If `!node` or `node.id === rig.root.id` or `node.type !== "group"`, return `false`.
3. If `typeof node.constraints?.lockTranslate === "boolean"`, return `node.constraints.lockTranslate`.
4. Otherwise (smart default):
   - Find `parent = findParentOf(rig.root, nodeId)`.
   - If `parent?.id === rig.root.id` (direct child of `rig.root`, e.g., `body_root`, `ground_shadow`) OR `node.slot === true` (e.g., `eyes`, `mouth`), return `false`.
   - Return `true` for all other nested `GroupNode`s (`head`, `torso`, `left_upper_arm`, `left_forearm`, `left_hand`, `left_leg`, `left_shin`, `left_foot`, `tail_base`, etc.).

#### `getNodeWorldAngle(worldMatrix: Matrix2D): number`
Computes the world-space rotation angle in degrees from a 2D affine matrix `worldMatrix`:
```ts
export function getNodeWorldAngle(worldMatrix: Matrix2D): number {
  return normalizeDeg(radToDeg(Math.atan2(worldMatrix.b, worldMatrix.a)));
}
```
- Returns a finite angle in `(-180, 180]`.
- When `worldMatrix` is identity, returns `0`.

#### `isLegIkChain(chain: IkChain): boolean`
Deterministically classifies whether an `IkChain` represents a leg/foot chain (used by **Pin Feet** and default `keepEffectorLevel` selection):
```ts
const LEG_TOKEN_RE = /(?:^|[^a-z])(leg|foot|feet|shin|ankle)(?:$|[^a-z])/i;

export function isLegIkChain(chain: IkChain): boolean {
  return (
    LEG_TOKEN_RE.test(chain.id) ||
    LEG_TOKEN_RE.test(chain.name) ||
    LEG_TOKEN_RE.test(chain.effectorId)
  );
}
```
- Matches `left_leg_ik`, `right_leg_ik`, `"Left Leg IK"`, `left_foot`, `right_foot`, `shin`, `ankle`.
- Does NOT match `left_arm_ik`, `right_arm_ik`, `left_hand`, `tail_ik`.

#### `solvePinnedIkAfterParentMove(...)`
```ts
export function solvePinnedIkAfterParentMove(
  rig: RigDocument,
  evaluatedAfterMove: EvaluationResult,
  pinnedTargets: Record<string, PinnedIkTarget>,
  movedNodeIds?: readonly string[],
): SolvePinnedIkResult
```
**Algorithm**:
1. Collect entries from `pinnedTargets`. Build a node-depth map from `rig.root` so chains are processed in deterministic top-down hierarchy order (ascending depth of `chain.upperId`, tie-breaking by `rig.ikChains` order).
2. For each `chainId` in `pinnedTargets`:
   - Look up `chain` in `rig.ikChains`. If missing, push `{ chainId, reason: 'IK chain "<chainId>" not found in rig.' }` to `skipped` and continue.
   - If `chain.enabled === false`, push `{ chainId, reason: 'IK chain "<chainId>" is disabled.' }` to `skipped` and continue.
   - If `movedNodeIds` is provided and non-empty: check if any `movedId` in `movedNodeIds` equals `chain.upperId` or is an ancestor of `chain.upperId` (via `isDescendant(rig.root, movedId, chain.upperId)`). If none match, skip silently (non-ancestor move does not touch unrelated chains).
   - Call `solveTwoBoneIk(rig, evaluatedAfterMove, chain.id, pin.targetWorld)`. If `!res.ok`, push `{ chainId, reason: res.error }` to `skipped` and continue.
   - Initialize `effectorRotation: undefined` and `effectorClamped = false`.
   - If `pin.keepEffectorLevel === true`:
     - Retrieve `upperEval`, `lowerEval`, `effectorEval` from `evaluatedAfterMove.nodes` and `parentWorldMatrix` of `upperEval`.
     - Compose:
       - `M_upper = composeLocalMatrix({ ...upperEval.localTransform, rotation: res.upperRotation }, upperEval.node.pivot)`
       - `M_lower = composeLocalMatrix({ ...lowerEval.localTransform, rotation: res.lowerRotation }, lowerEval.node.pivot)`
       - `W_lower_new = multiplyMatrices(parentWorldMatrix, multiplyMatrices(M_upper, M_lower))`
     - Compute `lowerWorldAngle = getNodeWorldAngle(W_lower_new)` and `det = W_lower_new.a * W_lower_new.d - W_lower_new.b * W_lower_new.c`.
     - Compute `rawDelta = normalizeDeg(pin.initialEffectorWorldAngle - lowerWorldAngle)`.
     - Account for mirrored parent space: `rawEffectorDeg = det < 0 ? normalizeDeg(-rawDelta) : rawDelta`.
     - Clamp via `clampRotationToConstraint(rawEffectorDeg, effectorEval.node.constraints?.rotation)`.
     - Set `effectorRotation = round4(clamped.value)` and `effectorClamped = clamped.clamped`.
   - Push `PinnedIkSolveEntry` to `solved`.
3. Never mutate `rig`, `evaluatedAfterMove`, or `pinnedTargets`. Never produce `NaN` or `-0`.

---

## 3. Pure Tree Mutation Contract (`src/core/tree.ts`)

```ts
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
): TreeMutationResult
```

---

## 4. Pure Patch Contracts (`src/core/patch.ts`)

### RigPatchOp Extension
```ts
| {
    kind: "set-translate-lock";
    nodeId: string;
    /** `true` = lock, `false` = unlock, `null` = clear (revert to smart default). */
    lockTranslate: boolean | null;
  }
```
- Delegates to `setNodeTranslateLock(currentRoot, op.nodeId, op.lockTranslate)`.
- Records `PatchChange` with `op: "set-translate-lock"`, `target: op.nodeId`.

### PosePatchOp & AnimationPatchOp Extensions
```ts
export interface MoveWithPinsTargetSpec {
  chainId: string;
  /** Optional explicit world-space pin override (`@<wx>,<wy>`). When omitted, captured from pre-move evaluation. */
  targetWorld?: Point2D;
}

// In PosePatchOp:
| {
    kind: "move-with-pins";
    rig: RigDocument;
    nodeId: string;
    target: Point2D;
    pins: MoveWithPinsTargetSpec[];
    keepLevel: boolean;
  }

// In AnimationPatchOp:
| {
    kind: "move-with-pins";
    rig: RigDocument;
    nodeId: string;
    target: Point2D;
    pins: MoveWithPinsTargetSpec[];
    keepLevel: boolean;
    time: number;
    easing?: EasingType;
  }
```

**Execution Semantics (`applyPosePatches` / `applyAnimationPatches`)**:
1. Validate `op.nodeId` exists in `op.rig` (if missing → `PatchError` at `op.nodeId`).
2. Validate `op.pins.length > 0` and every `pin.chainId` exists in `op.rig.ikChains` and has `enabled !== false` (otherwise → `PatchError` at `ik.<chainId>`).
3. Evaluate pre-move scene (`evaluateScene(op.rig, { pose })` or `{ animation, time: op.time }`).
4. For each `pin` in `op.pins`:
   - Resolve `effectorEval = preEval.nodes.get(chain.effectorId)`.
   - Compute `capturedWorld = pin.targetWorld ?? applyMatrixToPoint(effectorEval.worldMatrix, effectorEval.node.pivot)`.
   - Compute `initialEffectorWorldAngle = getNodeWorldAngle(effectorEval.worldMatrix)`.
   - Store in `pinnedTargets[chain.id] = { targetWorld: capturedWorld, keepEffectorLevel: op.keepLevel, initialEffectorWorldAngle }`.
5. Apply `op.nodeId`'s `x = op.target.x` and `y = op.target.y` to working pose overrides (or animation keyframes at `op.time` with `op.easing`).
6. Re-evaluate post-move scene (`evaluateScene(op.rig, ...)`).
7. Run `solvePinnedIkAfterParentMove(op.rig, postEval, pinnedTargets)` (omitting `movedNodeIds` so every explicitly requested `--pin-ik` flag, including explicit `@<wx>,<wy>` targets, is solved); if any requested chain is reported in `skipped`, push a `PatchError`.
8. Write each solved chain's `upperId.rotation`, `lowerId.rotation`, and (when `op.keepLevel && entry.effectorRotation !== undefined`) `effectorId.rotation` to pose overrides / animation keyframes (at `op.time`, with `op.easing`).
9. Record clear `PatchChange` summaries. Never modify `rig.vstudio.json`.

---

## 5. CLI Flags, Parsing & Exit Codes (`src/cli/args.ts`, `src/cli/commands/patch.ts`, `src/cli/commands/inspect.ts`)

### New `RawPatchOp` Variants (`src/cli/args.ts`)
```ts
| {
    kind: "set-translate-lock";
    nodeId: string;
    lockTranslate: boolean | null;
  }
| {
    kind: "move-with-pins";
    nodeId: string;
    target: Point2D;
    pins: Array<{ chainId: string; targetWorld?: Point2D }>;
    keepLevel: boolean;
    time?: number;
    easing?: EasingType;
  }
```

### CLI Flag Syntax & Validation Matrix

| Flag | Syntax | Valid Targets | Exit Code on Violation |
|---|---|---|---|
| `--set-translate-lock` | `<nodeId>=true\|false\|default` (repeatable) | `rig.vstudio.json` only | `2` (`EXIT_USAGE_ERROR`) if malformed value or used on `.pose.json` / `.anim.json`; `1` (`EXIT_DOMAIN_ERROR`) if `nodeId` missing or is a `ShapeNode` |
| `--move-with-pins` | `<nodeId>=<x>,<y>` (finite numbers) | `.pose.json`, `.anim.json` | `2` (`EXIT_USAGE_ERROR`) if used on `rig.vstudio.json`, if `<x>,<y>` not finite, if paired with zero `--pin-ik` flags, if used on `.anim.json` without `--time`, or on `.pose.json` with `--time`/`--easing`; `1` (`EXIT_DOMAIN_ERROR`) if `nodeId` not in rig |
| `--pin-ik` | `<chainId>[@<wx>,<wy>]` (repeatable) | Paired with `--move-with-pins` | `2` (`EXIT_USAGE_ERROR`) if passed without `--move-with-pins`, or if `@<wx>,<wy>` is malformed; `1` (`EXIT_DOMAIN_ERROR`) if `chainId` missing or `enabled === false` |
| `--keep-level` | boolean flag (defaults to `false`) | Paired with `--move-with-pins` | `2` (`EXIT_USAGE_ERROR`) if passed without `--move-with-pins` |

All new flags work seamlessly with `--dry-run`, `--json`, and atomic file writes (`writeFileAtomic`).

### `vstudio inspect` Output (`src/cli/commands/inspect.ts`)
- **Compact tree text**: On `GroupNode`s where `node.constraints?.lockTranslate !== undefined`, append ` lockTranslate=true` or ` lockTranslate=false` right after `rot=[min,max]` (omitted when `undefined` / auto).
- **Single-node detail text**: Include `Translate lock: locked` / `unlocked` when explicitly set.
- **`--json` output**: `NodeTreeSummary.constraints` and `NodeInspectionDetail.constraints` include `lockTranslate` automatically when present on `GroupNode.constraints`.

---

## 6. Editor Store State & Actions (`src/editor/state/useStudioStore.ts`)

### Transient State (NEVER persisted to JSON, NEVER included in `HistorySnapshot` document files)

```ts
/** Active world-space IK pins keyed by IkChain.id. Cleared on character/file/Rig-mode switch. */
pinnedIkTargets: Record<string, PinnedIkTarget>;

/** Session-only translate unlock overrides in Pose/Animation mode. Cleared on character/file/Rig-mode switch. */
unlockedTranslateNodes: Set<string>;
```

### Derived Helpers & Actions

```ts
/** True if nodeId is currently translate-locked in Pose/Animation mode (respects session unlock). */
isEffectivelyTranslateLocked(nodeId: string): boolean;
// Returns false in Rig mode; in Pose/Anim returns isNodeTranslateLocked(rig, nodeId) && !unlockedTranslateNodes.has(nodeId).

/** Enabled leg IK chains on the active rig (`isLegIkChain(c) && c.enabled !== false`). */
legIkChains: IkChain[];

/** True when legIkChains.length > 0 and every enabled leg chain is currently in pinnedIkTargets. */
areFeetPinned: boolean;

/** Pin a single enabled IK chain at its current evaluated world effector position & world angle. */
pinIkChain(chainId: string, keepEffectorLevel?: boolean): boolean;
// Default `keepEffectorLevel`: `isLegIkChain(chain)`. Rejects missing or `enabled === false` chains.

/** Remove a single chain from `pinnedIkTargets`. */
unpinIkChain(chainId: string): void;

/** Toggle `keepEffectorLevel` on an already-pinned chain (recapturing `initialEffectorWorldAngle` when toggled on). */
setPinKeepLevel(chainId: string, keepEffectorLevel: boolean): void;

/** One-click toggle: if all enabled leg chains are pinned, unpin them; otherwise pin all enabled leg chains with `keepEffectorLevel: true`. */
togglePinFeet(): void;

/** Clear all active pins. */
unpinAllIk(): void;

/** Update a pinned chain's `targetWorld` after direct IK handle drag. */
updatePinnedTargetWorld(chainId: string, targetWorld: Point2D): void;

/** Shift affected pins' `targetWorld` by `(dx, dy)` after a Shift-held rigid ancestor drag. */
shiftPinnedTargets(movedNodeId: string, deltaWorld: Point2D): void;

/** Toggle session-only Pose/Animation translate unlock for `nodeId` (never mutates rig.vstudio.json). */
toggleNodeTranslateUnlock(nodeId: string): void;

/** Rig-mode persistent mutation: sets `constraints.lockTranslate` (`true` | `false` | `null` for Auto) on `rig.vstudio.json` with Undo. */
setNodeTranslateLockAction(nodeId: string, lockTranslate: boolean | null): boolean;
```

### Pinned-IK Transform & Handle Commit Contracts

1. **Ancestor Move/Rotate in Pose/Animation Mode** (`updateActiveTransform` / `applyTransformWithPins`):
   - Accepts optional `{ suspendPins?: boolean }` (used when `Shift` is held during Move drag).
   - When `mode !== "rig"`, `!suspendPins`, and `Object.keys(pinnedIkTargets).length > 0`:
     - Builds the next pose/animation state with the moved node's updated transform.
     - Evaluates `postEval = evaluateScene(rig, ...)`.
     - Calls `solvePinnedIkAfterParentMove(rig, postEval, pinnedIkTargets, [nodeId])`.
     - Merges all `solved` rotations (`upperId.rotation`, `lowerId.rotation`, and optional `effectorId.rotation`) into the **same** `activePose` / `activeAnimation` state update under the **single** Undo snapshot recorded at drag start (or single Inspector edit).
     - Never touches `rig` or `rigDirty`.
2. **Direct IK Handle Drag on a Pinned Chain** (`applyIkSolve`):
   - Runs `solveTwoBoneIk(rig, currentEval, chainId, targetWorld)`.
   - If `chainId` is in `pinnedIkTargets`:
     - Updates `pinnedIkTargets[chainId].targetWorld` to `solved.effectorWorld`.
     - If `pinnedIkTargets[chainId].keepEffectorLevel === true`, also computes and writes `effectorId.rotation` (clamped to `effectorId.constraints.rotation`) to maintain `initialEffectorWorldAngle`.
3. **Automatic Cleanup Lifecycle**:
   - Switching characters (`loadCharacter`), switching pose/animation files (`selectPose`, `selectAnimation`), or switching `mode` to `"rig"` clears both `pinnedIkTargets` (`{}`) and `unlockedTranslateNodes` (`new Set()`).
   - Scrubbing `currentTime` within the same `.anim.json` preserves both `pinnedIkTargets` and `unlockedTranslateNodes`.
   - When `rig` changes (e.g., hot-reload or chain deletion/disablement), an effect prunes any `chainId` in `pinnedIkTargets` that no longer exists in `rig.ikChains` or has `enabled === false`.
