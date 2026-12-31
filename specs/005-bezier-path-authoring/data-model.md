# Data Model & Interface Contracts: Bezier Path & Shape Authoring Tools

**Feature**: `005-bezier-path-authoring` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

All persisted project files remain **100% compatible with `schemaVersion: "1.0"`**. Edited and authored paths serialize directly to the existing `ShapeGeometry` variant `{ kind: "path", d: string }` in `rig.vstudio.json`.

---

## 1. Pure Bezier Path Model (`src/core/path.ts`)

```ts
import type { Point2D, ShapeGeometry } from "./types";

export type HandleMode = "smooth" | "corner";

/**
 * A single vertex in a cubic bezier subpath.
 * `x`, `y`, `inHandle`, and `outHandle` are all absolute coordinates in the
 * owning ShapeNode's local coordinate space.
 */
export interface BezierAnchor {
  x: number;
  y: number;
  /** Incoming cubic control point (C2 of the segment ending at this anchor). */
  inHandle?: Point2D;
  /** Outgoing cubic control point (C1 of the segment starting at this anchor). */
  outHandle?: Point2D;
  handleMode: HandleMode;
}

/**
 * One continuous contour (`M ... [Z]`) within an SVG path.
 */
export interface BezierSubpath {
  anchors: BezierAnchor[];
  closed: boolean;
}

/**
 * Structured, immutable cubic bezier representation of an SVG `d` path string.
 */
export interface EditablePath {
  subpaths: BezierSubpath[];
}

/** Spec-compatible alias for EditablePath. */
export type BezierPath = EditablePath;

export type ParsePathResult =
  | { ok: true; path: EditablePath }
  | { ok: false; error: string };

/**
 * Result of hit-testing a local-space point against all segments of an EditablePath.
 */
export interface PathHitResult {
  subpathIndex: number;
  /** Segment index i connects anchors[i] -> anchors[(i + 1) % anchors.length]. */
  segmentIndex: number;
  /** Curve parameter t in [0, 1] along the matched segment. */
  t: number;
  /** Exact point on the curve at parameter t in local space. */
  point: Point2D;
  /** Euclidean distance from query point to `point` in local space. */
  distance: number;
}

export interface MoveHandleOptions {
  /** When true (e.g. Alt+drag), switches anchor to `"corner"` and leaves opposite handle fixed. */
  breakSmooth?: boolean;
}

export interface PathBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}
```

### Core Functions Exported by `src/core/path.ts`

```ts
export const KAPPA = (4 * (Math.SQRT2 - 1)) / 3; // ≈ 0.5522847498307936

export function formatPathNumber(value: number): string;
export function parseSvgPath(d: string): ParsePathResult;
export function serializeSvgPath(path: EditablePath): string;
export function primitiveToPathGeometry(
  geometry: ShapeGeometry,
): { kind: "path"; d: string };

export function moveAnchor(
  path: EditablePath,
  subpathIndex: number,
  anchorIndex: number,
  nextPos: Point2D,
): EditablePath;

export function moveHandle(
  path: EditablePath,
  subpathIndex: number,
  anchorIndex: number,
  which: "in" | "out",
  nextPos: Point2D,
  options?: MoveHandleOptions,
): EditablePath;

export function insertAnchorOnSegment(
  path: EditablePath,
  subpathIndex: number,
  segmentIndex: number,
  t: number,
): { path: EditablePath; insertedAnchorIndex: number };

export function deleteAnchor(
  path: EditablePath,
  subpathIndex: number,
  anchorIndex: number,
): EditablePath;

export function setAnchorHandleMode(
  path: EditablePath,
  subpathIndex: number,
  anchorIndex: number,
  mode: HandleMode,
): EditablePath;

export function toggleSubpathClosed(
  path: EditablePath,
  subpathIndex: number,
): EditablePath;

export function findClosestPointOnPath(
  path: EditablePath,
  localPoint: Point2D,
  samplesPerSegment?: number,
): PathHitResult | null;

export function computePathBounds(path: EditablePath): PathBounds | null;
```

### Behavioral Invariants
- **Handle coordinates**: `inHandle` and `outHandle` are absolute local-space `Point2D` values. `moveAnchor` shifts both handles by the exact same `(\Delta x, \Delta y)`.
- **Smooth collinearity**: On `parseSvgPath`, `handleMode` is `"smooth"` iff both handles exist with length `> 1e-6` and $\hat{v}_{\text{in}} \cdot \hat{v}_{\text{out}} \le -0.999$; otherwise `"corner"`. In `moveHandle` with `handleMode === "smooth"` and `!options?.breakSmooth`, the opposite handle (if present) rotates to remain collinear while preserving its existing length.
- **Minimum anchor guard**: `deleteAnchor` on a subpath with `anchors.length <= 2` removes that subpath when `path.subpaths.length > 1`, and returns `path` unchanged when `path.subpaths.length === 1`.
- **Serialization**: Rounds all coordinates to at most 2 decimal places (`Number(v.toFixed(2))`), strips trailing zeros, normalizes `-0` to `0`, and emits only absolute `M`, `L`, `C`, `Z`.
- **Arc precision**: W3C SVG 1.1 Appendix F.6 parameterization, ≤ 90° sweep subdivisions, radial error `< 0.001 px`.

---

## 2. Tree Authoring Helpers (`src/core/tree.ts`)

```ts
import type { GroupNode, Point2D, RigNode, ShapeGeometry, ShapeNode, Style } from "./types";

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
): AddNodeResult;

/**
 * Creates a clean, schema-valid `ShapeNode` for any `ShapeKind` with centered
 * pivot, identity rest transform, and sensible default stroke/fill styling.
 */
export function createDefaultShapeNode(
  kind: ShapeKind,
  options: CreateDefaultShapeOptions,
): ShapeNode;
```

### Default Geometry & Styling by `ShapeKind` (centered at `center = { x: cx, y: cy }`)

| `kind` | Default `geometry` | Default `pivot` | Default `style` |
|---|---|---|---|
| `"rect"` | `{ kind: "rect", x: cx - 50, y: cy - 35, width: 100, height: 70, rx: 8 }` | `{ x: cx, y: cy }` | `{ fill: "#4f86f7", stroke: "#1d2b4f", strokeWidth: 3, strokeLinecap: "round", strokeLinejoin: "round" }` |
| `"circle"` | `{ kind: "circle", cx, cy, r: 40 }` | `{ x: cx, y: cy }` | same filled shape default |
| `"ellipse"` | `{ kind: "ellipse", cx, cy, rx: 50, ry: 35 }` | `{ x: cx, y: cy }` | same filled shape default |
| `"polygon"` | `{ kind: "polygon", points: "<equilateral triangle radius 45 around (cx,cy)>" }` | `{ x: cx, y: cy }` | same filled shape default |
| `"line"` | `{ kind: "line", x1: cx - 50, y1: cy, x2: cx + 50, y2: cy }` | `{ x: cx, y: cy }` | `{ fill: "none", stroke: "#1d2b4f", strokeWidth: 4, strokeLinecap: "round", strokeLinejoin: "round" }` |
| `"path"` | `{ kind: "path", d: "M <cx-45> <cy+20> C <cx-45> <cy-30> <cx+45> <cy-30> <cx+45> <cy+20>" }` | `{ x: cx, y: cy }` | `{ fill: "none", stroke: "#1d2b4f", strokeWidth: 4, strokeLinecap: "round", strokeLinejoin: "round" }` |

*(When `options.geometry` is supplied, `pivot` defaults to the bounding center of that geometry unless `options.pivot` is explicitly provided.)*

---

## 3. Core Patch Engine Extensions (`src/core/patch.ts`)

```ts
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
  // --- Feature 005 additions ---
  | { kind: "set-path"; nodeId: string; d: string }
  | { kind: "convert-to-path"; nodeId: string }
  | { kind: "add-shape"; parentGroupId: string; shape: ShapeNode }
  | { kind: "delete-node"; nodeId: string };
```

### Semantics in `applyRigPatches`

| `op.kind` | Preconditions / Domain Errors (`ok: false`) | Mutation & Summary |
|---|---|---|
| `"set-path"` | Node missing; `targetNode.type !== "shape"`; `targetNode.geometry.kind !== "path"`; `parseSvgPath(op.d)` returns `{ ok: false, error }`. | Replaces `geometry.d` with validated `op.d` (preserving all other node fields & passthrough keys). |
| `"convert-to-path"` | Node missing; `targetNode.type !== "shape"`. | Replaces `geometry` with `primitiveToPathGeometry(node.geometry)`. Idempotent if already `kind: "path"`. |
| `"add-shape"` | `parentGroupId` missing or not a `GroupNode`; `shape.id` already exists in rig; `shape.geometry.kind === "path"` with invalid `d`. | Calls `addNode(currentRoot, op.parentGroupId, op.shape)` (sets `activeVariant` only if parent is an empty swap slot; preserves existing `activeVariant` on non-empty swap slots). Subsequent ops in the same `applyRigPatches` call can immediately target `op.shape.id`. |
| `"delete-node"` | Node missing; `op.nodeId === currentRoot.id` ("Cannot delete root group"). | Calls `deleteNode(currentRoot, op.nodeId)` (removes node/subtree, repairs swap-slot `activeVariant`, runs `sanitizeClipReferences`). |

---

## 4. CLI Argument Syntax & Exit-Code Rules (`src/cli/args.ts`, `src/cli/commands/patch.ts`)

### `RawPatchOp` Additions (`src/cli/args.ts`)

```ts
export type RawPatchOp =
  | /* existing 11 ops ... */
  | { kind: "set-path"; nodeId: string; d: string }
  | { kind: "convert-to-path"; nodeId: string }
  | {
      kind: "add-shape";
      parentGroupId: string;
      shapeKind: string;
      id: string;
      attrs: Record<string, string>;
    }
  | { kind: "delete-node"; nodeId: string };
```

### Flag Grammar & Parsing Rules

1. **`--set-path <nodeId>=<d>`** (1 argument token, repeatable):
   - Splits on first `=`. Missing/empty `<nodeId>` or `<d>` → `EXIT_USAGE_ERROR` (`2`).
   - `<d>` may contain spaces, commas, minus signs, and `=` is not valid in SVG paths, so splitting on the first `=` is unambiguous.
   - Validated in `applyRigPatches` via `parseSvgPath(d)` → invalid `d`, missing node, or non-path node exits `EXIT_DOMAIN_ERROR` (`1`).

2. **`--convert-to-path <nodeId>`** (1 argument token, repeatable):
   - Empty `<nodeId>` → `EXIT_USAGE_ERROR` (`2`).
   - Missing node or `GroupNode` → `EXIT_DOMAIN_ERROR` (`1`). Existing `path` `ShapeNode` succeeds idempotently (`0`).

3. **`--add-shape <parentGroupId>:<kind>:<id>[:<k=v,...>]`** (1 argument token, repeatable):
   - Split first three `:`-delimited fields: `parentGroupId`, `kind`, `id`, with optional 4th field `attrsRaw` (everything after the 3rd `:`, parsed via `parseKeyValuePairs` if present).
   - Fewer than 3 `:`-separated segments or empty `parentGroupId` / `kind` / `id` → `EXIT_USAGE_ERROR` (`2`).
   - Allowed `kind` values: `rect | circle | ellipse | polygon | line | path` (unknown `kind` → `EXIT_DOMAIN_ERROR` `1` in `toRigOps` / `applyRigPatches` per spec AS-3 & SC-005).
   - Allowed optional `<k=v,...>` attributes per `kind` (all kinds also accept `name=<displayName>`):
     - `rect`: `x`, `y`, `width`, `height`, `rx`, `ry` (finite numbers; `width >= 0`, `height >= 0`, `rx >= 0`, `ry >= 0`)
     - `circle`: `cx`, `cy`, `r` (finite numbers; `r >= 0`)
     - `ellipse`: `cx`, `cy`, `rx`, `ry` (finite numbers; `rx >= 0`, `ry >= 0`)
     - `polygon`: `points` (space-separated numbers, e.g., `points=0 -20 20 20 -20 20`, ≥ 2 pairs)
     - `line`: `x1`, `y1`, `x2`, `y2` (finite numbers)
     - `path`: `d` (valid space-separated SVG path string without commas; or omit `d` and chain `--set-path <id>="..."` for arbitrary SVG `d` strings)
   - Unknown attribute key or invalid attribute value for `<kind>` → `EXIT_DOMAIN_ERROR` (`1`) without writing.
   - Chainable in the same `vstudio patch` invocation with `--set-path`, `--set-style`, `--set-transform`, `--set-pivot`, `--set-clip`, `--set-variant`.

4. **`--delete-node <nodeId>`** (1 argument token, repeatable):
   - Distinct from pose-only `--remove-node <nodeId>`.
   - Missing node or `root` → `EXIT_DOMAIN_ERROR` (`1`).

### Exit-Code Matrix

| Exit Code | Constant | Trigger Conditions |
|---|---|---|
| `0` | `EXIT_OK` | Valid patch applied atomically (or validated under `--dry-run`). |
| `1` | `EXIT_DOMAIN_ERROR` | Malformed SVG `d` in `--set-path` or `--add-shape`; missing node; non-path node for `--set-path`; `GroupNode` for `--convert-to-path`; duplicate `<id>`, unknown `<kind>`, missing/non-group `<parent>`, or invalid geometry attributes for `--add-shape`; deleting `root` or missing node for `--delete-node`; post-patch `RigDocumentSchema` or `--strict` validation failure. |
| `2` | `EXIT_USAGE_ERROR` | Missing flag argument, malformed `<nodeId>=<d>` or `<parent>:<kind>:<id>` syntax, unknown CLI flag, or using any of `--set-path`, `--convert-to-path`, `--add-shape`, `--delete-node` on a `.pose.json` or `.anim.json` file. |

---

## 5. Web Editor State & UI Contracts (`src/editor/`)

### Tool & Transient State (`src/editor/state/useStudioStore.ts`)

```ts
export type CanvasTool =
  | "move"
  | "rotate"
  | "scale"
  | "pivot"
  | "edit-path"
  | "pen";

/**
 * Transient UI-only selection while `tool === "edit-path"` (never persisted to disk).
 */
export interface PathEditSelection {
  nodeId: string;
  subpathIndex: number;
  anchorIndex: number;
}

/**
 * Transient UI-only draft state while `tool === "pen"` (never persisted to disk).
 */
export interface PenDraftState {
  parentGroupId: string;
  anchors: BezierAnchor[];
  /** Current pointer position in parentGroup's local space for live rubber-band preview. */
  previewPoint: Point2D | null;
  /** True when cursor is within close-ring threshold (`10 / zoom` px) of anchors[0] with >= 2 anchors. */
  hoveringStart: boolean;
}
```

### New Store Actions (`useStudioStore.ts`)

- `updateNodePathD(nodeId: string, d: string, options?: { recordUndo?: boolean }): void`
  - Rig-mode only; updates `geometry.d` on a `path` `ShapeNode`, marks `rigDirty = true`, records undo snapshot iff `recordUndo !== false`.
- `convertNodeToPath(nodeId: string): void`
  - Rig-mode only; converts any non-path primitive `ShapeNode` via `primitiveToPathGeometry`, records single undo snapshot, marks `rigDirty = true`.
- `addShapeNode(kind: ShapeKind): string | null`
  - Rig-mode only; resolves target parent (`selected` if `GroupNode`, else `findParentOf(rig.root, selected)` if `ShapeNode`, else `rig.root`), computes canvas center `(rig.canvas.width / 2, rig.canvas.height / 2)` inverted into parent local space via `invertMatrix(parentWorld)` (falling back to `{ x: 0, y: 0 }` if singular), generates unique semantic ID via `generateUniqueId(rig.root, `shape_${kind}`)`, calls `createDefaultShapeNode` + `addNode(..., { activateInSlot: true })`, records single undo snapshot, selects the new node, and returns its ID.
- `commitPenPath(parentGroupId: string, subpath: BezierSubpath): string | null`
  - Rig-mode only; requires `subpath.anchors.length >= 2`. Computes `bounds = computePathBounds({ subpaths: [subpath] })`, serializes `d = serializeSvgPath({ subpaths: [subpath] })`, creates a `ShapeNode` (`kind: "path"`, unique ID `shape_path`, pivot centered at `{ x: bounds.centerX, y: bounds.centerY }`, filled style if `subpath.closed` else stroked open-path style), inserts via `addNode(..., { activateInSlot: true })`, records single undo snapshot, clears `penDraft`, selects the new node, and switches tool to `"edit-path"`.
- `deleteNodeById(nodeId: string): void`
  - Rig-mode only; blocks deleting `rig.root.id`, calls `deleteNode(rig.root, nodeId)`, records single undo snapshot, clears `selectedNodeId` if deleted.

### Canvas Drag Sessions (`src/editor/components/CanvasViewport.tsx`)

Extend `DragSession` discriminated union with:
- `kind: "edit-anchor"`: `{ nodeId, subpathIndex, anchorIndex, invWorld, initialPath, startLocalPt, startAnchorPos, undoPushed }`
- `kind: "edit-handle"`: `{ nodeId, subpathIndex, anchorIndex, which: "in" | "out", invWorld, initialPath, undoPushed }`
- `kind: "pen-drag"`: `{ anchorIndex, invParentWorld, anchorLocalPt }` (live symmetric handle pull during Pen click-drag)

### Keyboard Shortcuts (`src/App.tsx`)

| Key | Mode | Behavior |
|---|---|---|
| `V` / `R` / `S` | All | Existing Move / Rotate / Scale tools (unchanged). |
| `P` | Rig | Existing Pivot tool (unchanged). |
| `A` | Rig | Activate **Edit Path** (`"edit-path"`). |
| `N` | Rig | Activate **Pen** (`"pen"`). |
| `Enter` / `Escape` | Rig + Pen | Commit open path if `penDraft.anchors.length >= 2`; otherwise discard draft. |
| `Delete` / `Backspace` | Rig + Edit Path | Delete selected anchor via `deleteAnchor` (no-op if last subpath has `<= 2` anchors). |

*(All single-key shortcuts are ignored when focus is inside `<input>`, `<textarea>`, `<select>`, or `contentEditable`, or when `Ctrl`/`Cmd`/`Alt` is pressed.)*
