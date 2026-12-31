# Data Model & Contracts: Dynamic Draw Order (Z-Nudging) & Clipping/Masking

**Feature**: `004-z-nudging-and-clipping` | **Schema Version**: `"1.0"` (100% backward-compatible)

---

## 1. Core TypeScript Contracts (`src/core/types.ts`)

### 1.1 `Transform2D` & Properties

```ts
export interface Transform2D {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  opacity: number;
  /** Optional sibling-scoped draw-order offset (finite number, defaults to 0 during evaluation). */
  zIndex?: number;
}

export type PartialTransform2D = Partial<Transform2D>;

export type TransformProperty = keyof Transform2D;

export const TRANSFORM_PROPERTIES: readonly TransformProperty[] = [
  "x",
  "y",
  "rotation",
  "scaleX",
  "scaleY",
  "opacity",
  "zIndex",
] as const;
```

- `DEFAULT_TRANSFORM` remains `{ x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 }` (omits `zIndex` so newly created nodes stay clean and existing fixtures remain unchanged).
- `AnimationProperty = TransformProperty | "variant"` automatically includes `"zIndex"`, and `NumericAnimationTrack` (`property: TransformProperty`) automatically supports `{ nodeId, property: "zIndex", keyframes }`.
- `PoseNodeOverride extends PartialTransform2D` automatically supports `zIndex?: number`.

### 1.2 `BaseRigNode` (`clipBy`)

```ts
export interface BaseRigNode {
  id: string;
  name: string;
  visible: boolean;
  pivot: Point2D;
  transform: Transform2D;
  /** Optional semantic ID of a ShapeNode in the same rig used as a vector SVG <clipPath> mask. */
  clipBy?: string;
}
```

- Inherited by both `GroupNode` and `ShapeNode`.
- Omitted (`undefined`) when unclipped; never serialized as `null` or `""`.

### 1.3 `EvaluatedNode` & `ResolvedClipMask`

```ts
export interface ResolvedClipMask {
  /** Semantic ID of the clipping ShapeNode. */
  clipShapeId: string;
  /** Direct reference to the clipping ShapeNode for geometry emission. */
  clipShapeNode: ShapeNode;
  /**
   * Transform mapping the clip shape's local geometry into the clipped node's
   * parent coordinate space:
   *   M_clip = invertMatrix(W_parent) * W_clipShape
   */
  matrix: Matrix2D;
}

export interface EvaluatedNode {
  id: string;
  node: RigNode;
  parentId: string | null;
  localTransform: Transform2D;
  localMatrix: Matrix2D;
  worldMatrix: Matrix2D;
  effectiveOpacity: number;
  effectiveVisible: boolean;
  /** True iff this node is not inside an inactive swap-slot variant branch. */
  inActiveBranch: boolean;
  /** Resolved active variant child ID for `slot: true` GroupNodes (undefined if empty or non-slot). */
  resolvedVariant?: string;
  /**
   * For `GroupNode`s: direct child IDs stably sorted by ascending
   * `(effectiveZIndex, originalChildIndex)`.
   */
  sortedChildIds?: string[];
  /**
   * Present when `node.clipBy` resolves to an active-branch `ShapeNode` and
   * the parent's `worldMatrix` is invertible.
   */
  resolvedClip?: ResolvedClipMask;
}
```

### 1.4 `EvaluationWarningCode` & `EvaluationWarning`

```ts
export type EvaluationWarningCode =
  | "ORPHANED_NODE"
  | "INVALID_SLOT_TARGET"
  | "ORPHANED_VARIANT"
  | "INACTIVE_CLIP_TARGET";

export interface EvaluationWarning {
  code: EvaluationWarningCode;
  nodeId: string;
  source: "rig" | "pose" | "animation";
  message: string;
  /** Present on `ORPHANED_VARIANT` warnings. */
  variantId?: string;
  /** Present on `INACTIVE_CLIP_TARGET` warnings. */
  clipTargetId?: string;
}
```

- When an active, visible node (`inActiveBranch && effectiveVisible`) has `node.clipBy = targetId` and the target node has `inActiveBranch === false`:
  - `resolvedClip` is omitted (`undefined`) so the node renders unclipped safely.
  - `evaluateScene` emits one deduplicated `EvaluationWarning`:
    - `code: "INACTIVE_CLIP_TARGET"`
    - `nodeId: node.id`
    - `clipTargetId: targetId`
    - `source`: `"animation"` if an animation was evaluated, else `"pose"` if a pose was evaluated, else `"rig"`
    - `message`: `Node "${node.id}" is clipped by "${targetId}", which is currently in an inactive swap-slot branch; clipping skipped.`

---

## 2. Zod Schema Contracts (`src/core/schema.ts`)

### 2.1 Transform & Animation Schemas

```ts
export const Transform2DSchema = z
  .object({
    x: finiteNumber.default(0),
    y: finiteNumber.default(0),
    rotation: finiteNumber.default(0),
    scaleX: finiteNumber.default(1),
    scaleY: finiteNumber.default(1),
    opacity: finiteNumber.min(0).max(1).default(1),
    zIndex: finiteNumber.optional(),
  })
  .passthrough();

export const PartialTransform2DSchema = z
  .object({
    x: finiteNumber.optional(),
    y: finiteNumber.optional(),
    rotation: finiteNumber.optional(),
    scaleX: finiteNumber.optional(),
    scaleY: finiteNumber.optional(),
    opacity: finiteNumber.min(0).max(1).optional(),
    zIndex: finiteNumber.optional(),
  })
  .passthrough();

export const TransformPropertySchema = z.enum([
  "x",
  "y",
  "rotation",
  "scaleX",
  "scaleY",
  "opacity",
  "zIndex",
]);

export const AnimationPropertySchema = z.enum([
  "x",
  "y",
  "rotation",
  "scaleX",
  "scaleY",
  "opacity",
  "zIndex",
  "variant",
]);
```

- `AnimationTrackSchema` adds `makeNumericTrackSchema("zIndex")` to the discriminated union.
- `BaseNodeFields` adds:
  ```ts
  clipBy: z.string().min(1, "clipBy must be a non-empty node id").optional(),
  ```
- Non-finite `zIndex` (`NaN`, `Infinity`, `-Infinity`) is rejected by `finiteNumber = z.number().finite()`.

### 2.2 `RigDocumentSchema.superRefine` Clip Validation

Two-pass validation inside `RigDocumentSchema.superRefine`:

1. **Pass 1 (Collect)**: Walk `doc.root` to record:
   - Duplicate node IDs (existing check).
   - Swap-slot `activeVariant` checks (existing check).
   - `nodeById: Map<string, RigNode>`
   - `ancestorsById: Map<string, Set<string>>` (all strict ancestor IDs of each node)
   - `clippedEntries: Array<{ node: RigNode; path: (string | number)[] }>` for every node with `node.clipBy !== undefined`.
2. **Pass 2 (Validate `clipBy`)**: For each `{ node, path }` in `clippedEntries`:
   - `const targetId = node.clipBy!;`
   - **Self-clip cycle (`CLIP_CYCLE`)**: If `targetId === node.id`, add issue at `[...path, "clipBy"]`:
     `[CLIP_CYCLE] Node "${node.id}" cannot clip itself (clipBy "${targetId}").`
   - **Missing target (`INVALID_CLIP_TARGET`)**: Else if `!nodeById.has(targetId)`, add issue at `[...path, "clipBy"]`:
     `[INVALID_CLIP_TARGET] clipBy "${targetId}" on node "${node.id}" does not match any node in rig.`
   - **Non-shape target (`INVALID_CLIP_TARGET`)**: Else if `nodeById.get(targetId)!.type !== "shape"`, add issue at `[...path, "clipBy"]`:
     `[INVALID_CLIP_TARGET] clipBy "${targetId}" on node "${node.id}" must reference a shape node (got "group").`
   - **Descendant cycle (`CLIP_CYCLE`)**: Else if `ancestorsById.get(targetId)?.has(node.id)`, add issue at `[...path, "clipBy"]`:
     `[CLIP_CYCLE] clipBy "${targetId}" on node "${node.id}" creates a clipping cycle because "${targetId}" is a descendant of "${node.id}".`

*(Note: Prefixing the message with `[INVALID_CLIP_TARGET]` / `[CLIP_CYCLE]` allows `classifySchemaIssue` in `src/cli/commands/validate.ts` to map each Zod issue unambiguously to its exact `DiagnosticCode`.)*

---

## 3. Scene Evaluation Rules (`src/core/evaluate.ts`)

1. **Effective `zIndex` Resolution**:
   - `const effectiveZIndex = patch?.zIndex ?? node.transform.zIndex ?? 0;`
   - Store `zIndex` on `evaluated.localTransform` when non-undefined (or `effectiveZIndex !== 0`, keeping `localTransform.zIndex` aligned with resolved value: if `patch?.zIndex !== undefined || node.transform.zIndex !== undefined`, set `zIndex: effectiveZIndex`; consumers read `evaluated.localTransform.zIndex ?? 0`).
2. **Stable Sibling Sort**:
   - For every `GroupNode`, compute:
     ```ts
     const sortedChildren = node.children
       .map((child, originalIndex) => ({
         child,
         originalIndex,
         z: resolveEffectiveZIndex(child),
       }))
       .sort((a, b) => (a.z !== b.z ? a.z - b.z : a.originalIndex - b.originalIndex))
       .map((entry) => entry.child);
     ```
   - Record `sortedChildIds: sortedChildren.map((c) => c.id)` on `evaluated`.
   - Recurse into `sortedChildren` in that order so `EvaluationResult.drawOrder` reflects exact Z-sorted paint order.
3. **Active-Branch & Pure Cutter Tracking**:
   - Every node in the tree is walked and has `worldMatrix` computed, including:
     - `visible: false` nodes in active branches (`inActiveBranch: true`, `effectiveVisible: false`) — **pure cutter masks**.
     - Nodes inside inactive swap-slot variants (`inActiveBranch: false`, `effectiveVisible: false`).
4. **Clip Matrix Resolution (Pass 2)**:
   - After all `worldMatrix` values are populated in `nodes`:
     - For each `evaluated` with `evaluated.node.clipBy !== undefined`:
       - Look up `target = nodes.get(evaluated.node.clipBy)`.
       - If `!target || target.node.type !== "shape"`, skip.
       - If `!target.inActiveBranch`:
         - If `evaluated.inActiveBranch && evaluated.effectiveVisible`, emit `INACTIVE_CLIP_TARGET` warning.
         - Skip setting `resolvedClip`.
       - Otherwise:
         - `const parentWorld = evaluated.parentId ? (nodes.get(evaluated.parentId)?.worldMatrix ?? IDENTITY_MATRIX) : IDENTITY_MATRIX;`
         - `const invParent = invertMatrix(parentWorld);`
         - If `invParent !== null`, set:
           ```ts
           evaluated.resolvedClip = {
             clipShapeId: target.id,
             clipShapeNode: target.node,
             matrix: multiplyMatrices(invParent, target.worldMatrix),
           };
           ```
         - If `invParent === null` (singular parent matrix, e.g., `scaleX === 0` or `scaleY === 0`), omit `resolvedClip` safely (never emit `NaN`).

---

## 4. SVG `<defs><clipPath>` Rendering & `idPrefix` Contracts (`src/core/svgExport.ts`, `src/core/contactSheet.ts`, `src/editor/components/CanvasViewport.tsx`)

### 4.1 Deterministic ID Scoping

```ts
export function sanitizeSvgId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, "_");
}

export function buildClipPathId(
  nodeId: string,
  clipShapeId: string,
  idPrefix = "",
): string {
  return `${sanitizeSvgId(idPrefix)}vstudio-clip-${sanitizeSvgId(nodeId)}-${sanitizeSvgId(clipShapeId)}`;
}
```

- Single-frame `exportFrameToSvg` / `renderFrameInnerSvg`: `idPrefix` defaults to `""` → `vstudio-clip-left_eye_pupil-left_eye_sclera`.
- Multi-frame `composeContactSheetSvg`: passes `idPrefix: "tile-${tile.index}-"` → `tile-0-vstudio-clip-left_eye_pupil-left_eye_sclera`, `tile-1-vstudio-clip-...` (zero XML ID collisions across tiles).
- Web editor `CanvasViewport.tsx`: passes `idPrefix = "canvas-"` → `canvas-vstudio-clip-...` (isolated from any other SVG elements on the page).

### 4.2 `<defs><clipPath>` Markup Structure

When a rendered node `N` has `evaluated.resolvedClip`:

1. Emit inside `<defs>` (only when at least one `<clipPath>` is collected for the frame):
   ```xml
     <defs>
       <clipPath id="vstudio-clip-left_eye_pupil-left_eye_sclera" clipPathUnits="userSpaceOnUse">
         <ellipse transform="matrix(1 0 0 1 0 0)" cx="225.03" cy="169" rx="20.88" ry="18.9" />
       </clipPath>
     </defs>
   ```
   - The inner geometry element (`<path>`, `<rect>`, `<circle>`, `<ellipse>`, `<polygon>`, `<line>`) has **only** `transform="${matrixToSvg(resolvedClip.matrix)}"` plus its geometry attributes (`d`, `x/y/width/height/rx/ry`, `cx/cy/r`, `cx/cy/rx/ry`, `points`, `x1/y1/x2/y2`).
   - Paint/identity attributes (`id`, `fill`, `stroke`, `stroke-width`, `opacity`) are stripped.
2. Wrap `N`'s rendered element in an immediate `<g clip-path="url(#...)">` in `N`'s parent coordinate space:
   ```xml
     <g clip-path="url(#vstudio-clip-left_eye_pupil-left_eye_sclera)">
       <ellipse id="left_eye_pupil" transform="matrix(...)" cx="225.93" cy="168.32" rx="11.88" ry="11.16" fill="#000000" stroke="none" />
     </g>
   ```
3. **Nested `clipBy`**: If both a `GroupNode` and a descendant inside it have `resolvedClip`, both emit `<clipPath>` entries and `<g clip-path="url(#...)">` wrappers; SVG intersects them natively.
4. **Chained `clipBy`**: If `nodeA.clipBy === "shapeB"` and `shapeB.clipBy === "shapeC"`, `nodeA`'s `<clipPath>` emits only `shapeB`'s geometry + `M_clip` (no recursive `clip-path` inside `<clipPath>`).
5. **Child Ordering**: `renderNode` in `svgExport.ts` and `renderRigNode` in `CanvasViewport.tsx` iterate `evaluated.sortedChildIds` (falling back to `node.children`) so Z-sorted paint order and browser pointer hit-testing always match `evaluateScene`.

---

## 5. Safe Tree Mutation Contracts (`src/core/tree.ts`)

- `sanitizeClipReferences(root: GroupNode): GroupNode`:
  - Indexes all remaining node IDs, types, and ancestor chains.
  - Clears `clipBy` (omits the property) on any node whose `clipBy` target:
    - no longer exists in `root`, OR
    - is not a `ShapeNode`, OR
    - equals `node.id` or is a descendant of `node`.
- `deleteNode(root, id)`: runs `sanitizeClipReferences` on the resulting tree so deleting a clip shape (or a group containing it) automatically unclips referencing nodes.
- `reparentNode(root, nodeId, newParentId, index)`: runs `sanitizeClipReferences` on the resulting tree so reparenting never leaves a `CLIP_CYCLE`.
- `setNodeClipBy(root: GroupNode, nodeId: string, clipShapeId: string | null): { root: GroupNode; ok: boolean; reason?: string }`:
  - `clipShapeId === null`: removes `clipBy` from `nodeId`.
  - Otherwise validates target exists, is a `ShapeNode`, is not `nodeId`, and is not a descendant of `nodeId`, then sets `node.clipBy = clipShapeId`.
- `listValidClipTargets(root: GroupNode, nodeId: string): ShapeNode[]`:
  - Returns all `ShapeNode`s in `root` (in tree order) excluding `nodeId` and any descendants of `nodeId` (used by `InspectorPanel` dropdown).

---

## 6. CLI Contracts (`src/cli/`)

### 6.1 `DiagnosticCode` (`src/cli/types.ts`)

```ts
export type DiagnosticCode =
  | "INVALID_JSON"
  | "SCHEMA_ERROR"
  | "DUPLICATE_NODE_ID"
  | "RIG_NOT_FOUND"
  | "RIG_INVALID"
  | "ORPHANED_NODE"
  | "KEYFRAME_BEYOND_DURATION"
  | "EMPTY_SLOT"
  | "INVALID_SLOT_TARGET"
  | "ORPHANED_VARIANT"
  | "INVALID_CLIP_TARGET"
  | "CLIP_CYCLE"
  | "DEGENERATE_CLIP_SHAPE"
  | "INACTIVE_CLIP_TARGET";
```

- `INVALID_CLIP_TARGET` (severity: `"error"`, exit `1`) — rig `clipBy` points to missing ID or `GroupNode`.
- `CLIP_CYCLE` (severity: `"error"`, exit `1`) — rig `clipBy` points to self or descendant.
- `DEGENERATE_CLIP_SHAPE` (severity: `"warning"`, exit `0` default / exit `1` with `--strict`) — rig `clipBy` targets a `ShapeNode` with `geometry.kind === "line"`.
- `INACTIVE_CLIP_TARGET` (severity: `"warning"`, exit `0` default / exit `1` with `--strict`) — evaluated rig/pose/animation has an active visible node clipped by a `ShapeNode` inside an inactive swap-slot branch.

### 6.2 `vstudio inspect` (`src/core/inspect.ts`, `src/cli/commands/inspect.ts`)

- `CompactTransform` adds `zIndex?: number` (included when `transform.zIndex !== undefined && transform.zIndex !== 0` for rigs, or whenever defined on pose overrides).
- `NodeTreeSummary` adds `clipBy?: string`.
- `NodeInspectionDetail` adds `clipBy?: string` and `transform.zIndex?: number` (included when defined or as `zIndex: number`—omitting when undefined or defaulting cleanly; in `--node` JSON `transform.zIndex` is present when non-zero or explicitly set, and `clipBy` is present when set).
- Human compact tree formatting:
  - Non-zero `zIndex` displays as `z=<n>` (e.g., `[z=-1]` or `[rotation=10, z=1]`).
  - `clipBy` displays inline as `clipBy=<shapeId>` (e.g., `left_eye_pupil (shape:ellipse) "Left Eye Pupil" pivot(225.93,168.32) clipBy=left_eye_sclera`).
- Human `--node` formatting:
  - Includes `zIndex=<n>` in `Transform:` line when non-zero (or set), and `ClipBy: <shapeId>` line when `n.clipBy` is set.
- Pose & Animation summaries:
  - Pose overrides include `zIndex=<n>` when present.
  - Animation tracks list `nodeId.zIndex: <N> kf, t=[...], v=[...]`.

### 6.3 `vstudio patch` (`src/core/patch.ts`, `src/cli/args.ts`, `src/cli/commands/patch.ts`)

- **New rig-only flag**: `--set-clip <nodeId>=<shapeId|none>` (repeatable).
  - Parsed into `RawPatchOp = { kind: "set-clip"; nodeId: string; clipBy: string | null }` (`"none"` → `null`).
  - Usage error (exit `2`) if malformed (missing `=`, empty nodeId/value) or used on pose/animation files.
  - Domain error (exit `1`, no write) if `nodeId` missing, target missing, target is a `GroupNode` (`INVALID_CLIP_TARGET`), or self/descendant cycle (`CLIP_CYCLE`).
  - On `clipBy: null`: removes `clipBy` key from the node cleanly.
- **Transform & Keyframe `zIndex`**:
  - `--set-transform <nodeId> zIndex=1` works on rigs and poses (finite number required).
  - `--set-keyframe node=<id>,prop=zIndex,time=<t>,value=<v>[,easing=step]` works on animations (standard numeric track semantics; default easing omitted/linear unless `easing=step` passed).
  - `--delete-keyframe node=<id>,prop=zIndex,time=<t>` works on animations.

### 6.4 `vstudio render` (`src/cli/commands/render.ts`)

- Single-frame `.svg` and `.png`, frame sequences, and `--contact-sheet` (PNG via `composeContactSheetSvg` → `rasterizeSvgToPng`) automatically render Z-sorted order and `<defs><clipPath>` with zero ID collisions.
- Preserves existing CLI usage rule: `--contact-sheet` outputs PNG and rejects `--format svg --contact-sheet` with exit code `2` (verified by `cliArgs.test.ts` and `cliRender.test.ts`).

---

## 7. MonkeySee Demo Upgrade Contracts (`characters/monkeysee/`)

1. **`characters/monkeysee/rig.vstudio.json`**:
   - Inside `eyes_neutral` → `left_eye`:
     - `left_eye_pupil`: `"clipBy": "left_eye_sclera"`
     - `left_eye_highlight_lg`: `"clipBy": "left_eye_sclera"`
     - `left_eye_highlight_sm`: `"clipBy": "left_eye_sclera"`
   - Inside `eyes_neutral` → `right_eye`:
     - `right_eye_pupil`: `"clipBy": "right_eye_sclera"`
     - `right_eye_highlight_lg`: `"clipBy": "right_eye_sclera"`
     - `right_eye_highlight_sm`: `"clipBy": "right_eye_sclera"`
2. **`characters/monkeysee/animations/idle.anim.json`**:
   - Add smooth glancing `x` (and subtle `y`) tracks on `left_eye_pupil`, `left_eye_highlight_lg`, `left_eye_highlight_sm`, `right_eye_pupil`, `right_eye_highlight_lg`, `right_eye_highlight_sm` within `[0, 2.4]`s (returning cleanly to `0` at `t=2.4` for seamless looping) with sufficient amplitude (e.g., `x: +11` to `-11`) so the pupils visibly touch and clip cleanly against the sclera edges.
3. **`characters/monkeysee/animations/jump-cheer.anim.json`**:
   - Add a `tail_base` `zIndex` track (`t=0: 0`, `t=0.45: 1`, `t=1.15: 0`, `easing: "step"`) so `tail_base` (direct child of `body_root`) dynamically crosses in front of `torso` at the apex of the cheer and returns behind on landing.
4. **Compatibility**:
   - `characters/monkeysee/poses/cheer.pose.json` and all of `characters/starter-mascot/` remain untouched and pass `vstudio validate characters/ --strict` with 0 errors and 0 warnings.
