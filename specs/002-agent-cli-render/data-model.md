# Data Model & CLI Contracts: Agent CLI & Visual Feedback Loop (`002-agent-cli-render`)

This document defines the exact JSON output contracts for `--json` mode, exit codes, diagnostic codes, contact-sheet SVG composition geometry, world-space pivot overlay rules, and semantic patch operations.

---

## 1. Global Exit Code & Output Contract

| Exit Code | Meaning | `stdout` (Human Mode) | `stdout` (`--json` Mode) | `stderr` |
|-----------|---------|-----------------------|--------------------------|----------|
| `0` | Success / valid | Human report | Single valid JSON object (no ANSI, no prose) | Non-fatal warnings (human mode only; in `--json` mode, warnings live inside JSON) |
| `1` | Domain failure (schema error, broken `rig` ref, warning under `--strict`, invalid/rejected patch) | Human error report | Single valid JSON object with `"ok": false` | Empty in `--json` mode; summary/errors in human mode |
| `2` | Usage or I/O error (unknown/conflicting flags, invalid numeric args, missing file, empty dir, file-type/flag mismatch, FS error) | Empty | Empty | Concise error message (+ usage hint) |

---

## 2. Document Discovery & Classification

- **Document Kinds**: `"rig" | "pose" | "animation"`
- **File Classification Order**:
  1. Filename suffix: `*.vstudio.json` → `"rig"`, `*.pose.json` → `"pose"`, `*.anim.json` → `"animation"`.
  2. Fallback (for `.json` files without standard suffix): parse JSON and inspect top-level `type` (`"rig" | "pose" | "animation"`).
  3. Unrecognized file → exit `2`.
- **Directory Discovery**:
  - Ignore hidden directories (`.git`, etc.), `node_modules`, `dist`, `dist-cli`, `dist-standalone`.
  - If `<dir>/rig.vstudio.json` exists, `<dir>` is a **character folder**; discover `rig.vstudio.json` plus any `*.pose.json` and `*.anim.json` recursively inside `<dir>` (sorted deterministically by relative path).
  - Otherwise, `<dir>` is a **workspace directory**; recursively discover all `*.vstudio.json`, `*.pose.json`, and `*.anim.json` files (sorted deterministically).
  - If zero Vector Studio documents are discovered → fail with exit `2`.
- **Relative `rig` Resolution**:
  - For any pose or animation at `clipPath`, `resolvedRigPath = path.resolve(path.dirname(clipPath), doc.rig)`.

---

## 3. `vstudio validate --json` Contract

```ts
export type DiagnosticSeverity = "error" | "warning";

export type DiagnosticCode =
  | "INVALID_JSON"
  | "SCHEMA_ERROR"
  | "DUPLICATE_NODE_ID"
  | "RIG_NOT_FOUND"
  | "RIG_INVALID"
  | "ORPHANED_NODE"
  | "KEYFRAME_BEYOND_DURATION";

export interface ValidationDiagnostic {
  severity: DiagnosticSeverity;
  code: DiagnosticCode;
  path: string;       // JSON path, e.g. "root.children[1].id", "tracks[0].nodeId", "rig", "(json)"
  message: string;
}

export interface FileValidationReport {
  file: string;       // Path relative to cwd (or normalized input path)
  kind: "rig" | "pose" | "animation";
  ok: boolean;        // false if any error, OR any warning when strict=true
  rig?: string;       // Resolved rig path (for pose/animation) if resolvable
  errors: number;
  warnings: number;
  diagnostics: ValidationDiagnostic[];
}

export interface ValidateJsonOutput {
  command: "validate";
  ok: boolean;        // true iff totalErrors === 0 && (!strict || totalWarnings === 0)
  strict: boolean;
  target: string;
  summary: {
    filesChecked: number;
    filesValid: number;
    filesInvalid: number;
    errors: number;
    warnings: number;
  };
  files: FileValidationReport[];
}
```

**Notes**:
- `DUPLICATE_NODE_ID` is emitted when `RigDocumentSchema`'s `superRefine` detects a duplicate node ID (severity: `"error"`).
- `RIG_NOT_FOUND` (missing file) and `RIG_INVALID` (referenced rig fails JSON/schema validation) have severity `"error"`.
- `ORPHANED_NODE` (a pose's `nodes[id]` or animation track's `nodeId` is absent from the resolved rig's node set) has severity `"warning"`, promoted to failure (`ok: false`, exit `1`) under `--strict`.
- `KEYFRAME_BEYOND_DURATION` (optional informational warning if a keyframe `time > anim.duration`, severity `"warning"`).

---

## 4. `vstudio inspect --json` Contract

`vstudio inspect` supports four shapes depending on the target (`character`, `rig`, `pose`, `animation`) plus `--node <id>` mode.

### 4.1 Shared Sub-Types

```ts
export interface CompactTransform {
  x?: number;
  y?: number;
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
  opacity?: number;
}

export interface NodeTreeSummary {
  id: string;
  name: string;
  type: "group" | "shape";
  visible: boolean;
  pivot: { x: number; y: number };
  transform?: CompactTransform; // Omitted if strictly identity {x:0,y:0,rotation:0,scaleX:1,scaleY:1,opacity:1}
  shapeKind?: "path" | "rect" | "circle" | "ellipse" | "polygon" | "line";
  childCount?: number;          // Present on groups
  children?: NodeTreeSummary[]; // Present on groups
}

export interface GeometrySummary {
  kind: "path" | "rect" | "circle" | "ellipse" | "polygon" | "line";
  summary: string;              // e.g. "path (1482 chars, 42 commands)" or "circle (cx=0, cy=0, r=24)"
  raw?: Record<string, unknown>;// Included ONLY when --full-geometry is passed
}

export interface RigInspectionSummary {
  file: string;
  name: string;
  schemaVersion: "1.0";
  canvas: { width: number; height: number; background: string };
  stats: {
    totalNodes: number;
    groups: number;
    shapes: number;
  };
  tree: NodeTreeSummary;
}

export interface PoseInspectionSummary {
  file: string;
  name: string;
  schemaVersion: "1.0";
  rig: string;
  rigResolved: boolean;
  rigError?: string;
  nodeCount: number;
  nodes: Array<{
    nodeId: string;
    overrides: CompactTransform;
  }>;
}

export interface AnimationInspectionSummary {
  file: string;
  name: string;
  schemaVersion: "1.0";
  rig: string;
  rigResolved: boolean;
  rigError?: string;
  duration: number;
  fps: number;
  loop: boolean;
  trackCount: number;
  trackedNodes: string[];
  tracks: Array<{
    nodeId: string;
    property: "x" | "y" | "rotation" | "scaleX" | "scaleY" | "opacity";
    keyframeCount: number;
    timeRange: [number, number] | null;
    valueRange: [number, number] | null;
  }>;
}
```

### 4.2 Top-Level `inspect --json` Payloads

```ts
export interface InspectCharacterJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "character";
  target: string;
  rig: RigInspectionSummary;
  poses: PoseInspectionSummary[];
  animations: AnimationInspectionSummary[];
}

export interface InspectRigJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "rig";
  target: string;
  rig: RigInspectionSummary;
}

export interface InspectNodeJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "node";
  target: string;
  rigFile: string;
  node: {
    id: string;
    name: string;
    type: "group" | "shape";
    parentId: string | null;
    childIds: string[];
    visible: boolean;
    pivot: { x: number; y: number };
    transform: {
      x: number;
      y: number;
      rotation: number;
      scaleX: number;
      scaleY: number;
      opacity: number;
    };
    style?: {
      fill: string;
      stroke: string;
      strokeWidth: number;
      strokeLinecap?: string;
      strokeLinejoin?: string;
    };
    geometry?: GeometrySummary;
  };
}

export interface InspectPoseJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "pose";
  target: string;
  pose: PoseInspectionSummary;
}

export interface InspectAnimationJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "animation";
  target: string;
  animation: AnimationInspectionSummary;
}
export interface InspectErrorJsonOutput {
  command: "inspect";
  ok: false;
  target: string;
  error: string;
}
```

- If `--node <id>` is requested on a rig/character and `<id>` does not exist, return `InspectErrorJsonOutput` (`ok: false`, `error: "Node \"<id>\" not found in rig"`) and exit `1`.
- If the target file has invalid JSON or fails schema validation, return `InspectErrorJsonOutput` (`ok: false`, `error`) and exit `1`.
- Passing `--node <id>` or `--full-geometry` on a `.pose.json` or `.anim.json` target fails with exit `2` (file-type/flag mismatch).
- Passing a workspace directory (no direct `rig.vstudio.json`) to `vstudio inspect` fails with exit `2` and hints which character folders were found (or reports that no Vector Studio files were found if empty).
- Inspecting a standalone `.pose.json` or `.anim.json` with a broken `rig` reference succeeds (exit `0`) and sets `rigResolved: false` + `rigError`.

---

## 5. `vstudio render --json` Contract

```ts
export interface RenderedOutputFile {
  path: string;
  format: "png" | "svg";
  width: number;
  height: number;
  bytes: number;
  time?: number;      // Present for single-frame animation outputs
}

export interface RenderJsonOutput {
  command: "render";
  ok: boolean;
  target: string;
  kind: "rig" | "pose" | "animation";
  rigFile: string;
  mode: "single" | "sequence" | "contact-sheet";
  format: "png" | "svg";
  showPivots: boolean;
  background: string; // Effective background used
  timestamps: number[];
  contactSheet?: {
    cols: number;
    rows: number;
    tileWidth: number;
    tileHeight: number;
    frameCount: number;
  };
  outputs: RenderedOutputFile[];
  warnings: Array<{
    code: string;
    message: string;
  }>;
  error?: string;     // Present when ok === false (exit 1)
}
```

**Render Usage Rules (Exit `2`)**:
- `--out <path>` is required; passing a directory as `<target>` fails with exit `2`.
- `--scale <factor>` and `--width <px>` are mutually exclusive, must be positive finite numbers, and cannot be combined with `--contact-sheet` or `--format svg`.
- `--tile-width <px>` and `--cols <N>` must be positive integers (valid only with `--contact-sheet`).

---

## 6. Contact-Sheet SVG Composition Rules (`src/core/contactSheet.ts`)

1. **Timestamp Sampling (`sampleAnimationTimestamps(duration, frames)`)**:
   - `frames === 1` → `[0]`
   - `frames >= 2` → for `i = 0 .. frames - 1`: `t_i = i === frames - 1 ? duration : Number(((i / (frames - 1)) * duration).toFixed(6))`
2. **Grid Layout**:
   - Default `cols = 4`; effective columns `effectiveCols = Math.max(1, Math.min(cols, tiles.length))`.
   - `rows = Math.ceil(tiles.length / effectiveCols)`.
   - Default `tileWidth = 320`; `tileHeight = Math.max(1, Math.round((tileWidth * rig.canvas.height) / rig.canvas.width))`.
   - Constants: `padding = 16`, `gap = 12`, `labelHeight = 28`, `tileTotalHeight = tileHeight + labelHeight`.
   - Composite dimensions:
     - `sheetWidth = padding * 2 + effectiveCols * tileWidth + (effectiveCols - 1) * gap`
     - `sheetHeight = padding * 2 + rows * tileTotalHeight + (rows - 1) * gap`
3. **Tile Structure**:
   - Sheet background: `<rect width="W" height="H" fill="#0f172a" />`.
   - For each tile `i` at `(col = i % effectiveCols, row = Math.floor(i / effectiveCols))`:
     - `tx = padding + col * (tileWidth + gap)`, `ty = padding + row * (tileTotalHeight + gap)`.
     - Tile card frame: `<rect x="tx" y="ty" width="tileWidth" height="tileTotalHeight" rx="6" fill="#1e293b" stroke="#334155" stroke-width="1" />`.
     - Artwork viewport: nested `<svg x="tx" y="ty" width="tileWidth" height="tileHeight" viewBox="0 0 canvasW canvasH" overflow="hidden">` containing the exact inner frame SVG produced by `renderFrameInnerSvg(rig, ...)` (so clipping, transforms, draw order, and pivot overlays match standalone frames 1:1).
     - Label bar at bottom of tile (`y = ty + tileHeight`, height `labelHeight`):
       - Divider line `stroke="#334155"`.
       - Monospace text (`font-family="DejaVu Sans Mono, Liberation Mono, Menlo, Consolas, monospace"`, `font-size="13"`, `fill="#f8fafc"`): `#${index}  t=${time.toFixed(2)}s`.

---

## 7. World-Space Pivot Overlay Rules (`src/core/svgExport.ts`)

When `showPivots: true` is passed to `exportFrameToSvg` / `renderFrameInnerSvg`:
- Evaluate the scene (`evaluateScene(rig, options)`).
- Collect every `EvaluatedNode` where `node.type === "group"` and `effectiveVisible === true`.
- Compute each group's world-space pivot coordinate:
  ```ts
  const worldPivot = applyMatrixToPoint(evaluated.worldMatrix, node.pivot);
  ```
- Render a dedicated overlay group `<g id="__vstudio_pivots__">` **after** the character `<g id="root">` so markers always appear above artwork.
- Visual styling (scaled modestly relative to canvas size, e.g., `r = clamp(minDim * 0.01, 4, 8)`):
  - **Standard groups**: high-contrast magenta/cyan crosshair — dark halo stroke (`#0f172a`, `stroke-width="3.5"`) underneath a crisp `#ff2e97` (bright magenta) crosshair (`±1.8r`) + center circle (`r * 0.65`, `fill="#ffffff"`, `stroke="#ff2e97"`).
  - **Root group (`node.id === rig.root.id`)**: distinct amber/gold styling (`#f59e0b`) so root origin is visually distinguishable from character joints.
- **Labels (`pivotLabels`)**:
  - Default `true` on standalone single-frame renders; default `false` on contact sheets (to prevent label clutter at `320px` tile width), overridable via `--pivot-labels` / `--no-pivot-labels`.
  - When enabled, render a small dark translucent pill (`fill="#0f172a"`, `fill-opacity="0.82"`, `rx="3"`) offset `(+r + 4, -r)` from `worldPivot` with `#f8fafc` monospace text displaying `node.id`.

---

## 8. `vstudio patch` Operations & `--json` Contract

### 8.1 Supported Patch Flags (Repeatable)

| Target Kind | Flag | Arguments | Semantics |
|-------------|------|-----------|-----------|
| `rig` | `--set-transform` | `<nodeId> <k=v,...>` | Updates any subset of `x, y, rotation, scaleX, scaleY, opacity` on `node.transform` |
| `rig` | `--set-pivot` | `<nodeId> <x=X,y=Y>` | Updates `node.pivot`; if `--compensate` is set, calls `compensatePivotMove(node.transform, oldPivot, newPivot)` so rendered geometry stays stationary (`< 0.01px`) |
| `rig` | `--set-style` | `<nodeId> <k=v,...>` | Updates shape style (`fill, stroke, strokeWidth, strokeLinecap, strokeLinejoin`); fails exit `1` if target is a group |
| `rig` | `--set-visible` | `<nodeId> <true\|false>` | Updates `node.visible` |
| `rig` | `--rename` | `<nodeId> <newName>` | Updates `node.name` (non-empty string) |
| `pose` | `--set-transform` | `<nodeId> <k=v,...>` | Upserts sparse transform override in `pose.nodes[nodeId]` |
| `pose` | `--remove-node` | `<nodeId>` | Removes `pose.nodes[nodeId]` (fails exit `1` if not present) |
| `animation` | `--set-keyframe` | `node=<id>,prop=<p>,time=<t>,value=<v>[,easing=<e>]` | Upserts keyframe in matching `(nodeId, property)` track (matching time within `1e-6`s); creates track if missing; sorts ascending via `pruneAnimationDocument` |
| `animation` | `--delete-keyframe` | `node=<id>,prop=<p>,time=<t>` | Removes keyframe within `1e-6`s (fails exit `1` if no match); prunes empty track |
| `animation` | `--set-meta` | `<k=v,...>` | Updates any subset of `duration` (>0), `fps` (>0), `loop` (`true\|false`) |

**Patch Flag & Validation Rules**:
- At least one patch operation flag is required; invoking `vstudio patch <file>` with zero operations (or passing a directory) fails with exit `2`.
- `--compensate` binds to the immediately preceding `--set-pivot` (or applies to all `--set-pivot` operations if placed before the first `--set-pivot`); passing `--compensate` without any `--set-pivot` fails with exit `2`.
- `--strict` is accepted on `patch` (promotes orphaned `nodeId` warnings on pose/animation patches to exit `1` without writing).
- `--set-keyframe` with `prop=opacity` validates `0 <= value <= 1` (rejecting out-of-range values with exit `1`).

### 8.2 `vstudio patch --json` Contract

```ts
export interface AppliedPatchChange {
  op: string;         // e.g. "set-pivot", "set-transform", "set-keyframe", "set-meta"
  target: string;     // nodeId, "nodeId.property@time", or "meta"
  summary: string;    // Concise human-readable description of the change
}

export interface PatchJsonOutput {
  command: "patch";
  ok: boolean;
  file: string;
  kind: "rig" | "pose" | "animation";
  dryRun: boolean;
  written: boolean;   // true iff ok && !dryRun
  changes: AppliedPatchChange[];
  warnings: Array<{
    code: string;
    message: string;
  }>;
  errors: Array<{
    path: string;
    message: string;
  }>;
  document?: Record<string, unknown>; // Included on dryRun when ok === true
}
```
