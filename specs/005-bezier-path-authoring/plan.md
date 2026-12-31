# Implementation Plan: Bezier Path & Shape Authoring Tools

**Branch**: `005-bezier-path-authoring` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

## Summary

Add end-to-end Bezier path and shape authoring to Vector Studio across the pure core library, the `vstudio` agent CLI, and the Rig-mode web editor while maintaining **100% backward compatibility with `schemaVersion: "1.0"`** and adding **zero new dependencies**:

1. **Pure SVG Path Parser, Cubic Bezier Editing Model & Primitive-to-Path Converter (`src/core/path.ts`)**: Parse all standard SVG 1.1 `d` path commands (`M/m`, `L/l`, `H/h`, `V/v`, `C/c`, `S/s`, `Q/q`, `T/t`, `A/a`, `Z/z`, including implicit repeats, scientific notation, compact arc flags, and multi-subpath holes) into an immutable `EditablePath` (`BezierPath`) cubic bezier model with absolute local-space coordinates and per-anchor `HandleMode` (`"smooth" | "corner"`). Provide pure editing primitives (`moveAnchor`, `moveHandle`, `insertAnchorOnSegment` via exact de Casteljau subdivision, `deleteAnchor` with ≥ 2 anchor guard, `setAnchorHandleMode`, `toggleSubpathClosed`, `findClosestPointOnPath`, `computePathBounds`), `primitiveToPathGeometry` for `rect` (sharp & rounded), `circle`, `ellipse`, `polygon`, and `line`, and deterministic absolute `M`/`L`/`C`/`Z` serialization rounded to ≤ 2 decimals (`serializeSvgPath`).
2. **Tree & Patch Core Extensions (`src/core/tree.ts`, `src/core/patch.ts`)**: Add `addNode` (supporting optional `index`, duplicate-ID checks, and swap-slot `activeVariant` handling) and `createDefaultShapeNode` helpers in `src/core/tree.ts`. Extend `RigPatchOp` and `applyRigPatches` with four atomic rig-only operations: `set-path`, `convert-to-path`, `add-shape`, and `delete-node` (reusing `deleteNode` for swap-slot & `clipBy` cleanup).
3. **CLI Authoring (`src/cli/`)**: Extend `vstudio patch` with `--set-path <nodeId>=<d>`, `--convert-to-path <nodeId>`, `--add-shape <parentGroupId>:<kind>:<id>[:<k=v,...>]`, and `--delete-node <nodeId>` (repeatable, chainable, `--dry-run`/`--json` aware, rejected with exit code `2` on `.pose.json`/`.anim.json`, exit code `1` on domain/validation errors).
4. **Rig-Mode Visual Authoring UI (`src/editor/`, `src/App.tsx`, `src/styles.css`)**:
   - Extend `CanvasTool` to `"move" | "rotate" | "scale" | "pivot" | "edit-path" | "pen"`, binding **Edit Path** to `A` and **Pen** to `N` (Rig-mode only; auto-resetting to `"move"` and discarding uncommitted Pen drafts on Pose/Animation mode switch).
   - Direct canvas Bezier overlay in `CanvasViewport.tsx` transforming anchors/handles through `worldMatrix` and inverting pointer drags via `invertMatrix(worldMatrix)` (with singular-matrix guard), supporting anchor/handle drags (`Alt` break-smooth, `Shift` 15° handle snap / 45° anchor axis snap), click-on-segment de Casteljau insertion, double-click anchor smooth/corner toggle, `Delete`/`Backspace` anchor removal, and single-entry Undo/Redo per drag.
   - Interactive **Pen (`N`)** tool with live world-space curve & rubber-band preview, click for corners, click-drag for symmetric smooth handles, close-on-first-anchor, `Enter`/`Escape`/Finish open-path commit, and Cancel discard.
   - **+ Shape** popover (`rect`, `ellipse`, `circle`, `polygon`, `line`, `path`) in `RigTreePanel.tsx` and/or `CanvasViewport.tsx`, plus Inspector **Convert to Path**, **Edit Path**, and selected-anchor `Smooth`/`Corner`, `Delete Anchor`, and `Open`/`Closed` controls in `InspectorPanel.tsx`.

## Technical Context

**Language/Version**: TypeScript 5.7 (strict mode, ESM) on Node.js 22+ & modern browsers

**Primary Dependencies**: React 19, Vite 6, Zod 3.24, `@resvg/resvg-js` 2.6, `lucide-react` 0.469 — **zero new dependencies**

**Storage**: Local-first JSON files on disk (`rig.vstudio.json`, `poses/*.pose.json`, `animations/*.anim.json`) with deterministic 2-space formatting and atomic writes; untouched `path` `d` strings are never reformatted on unrelated saves

**Testing**: Vitest 2.1 (`npm test` / `vitest run`) covering unit tests (`tests/unit/`) and CLI/file-sync integration tests (`tests/integration/`), plus `npm run typecheck` and `npm run build`

**Target Platform**: Local web editor (Chromium/Firefox/Safari via Vite dev server & single-file standalone build) + Node.js CLI (`vstudio`)

**Project Type**: Single TypeScript project with shared UI-independent `src/core/`, Node CLI `src/cli/`, and React web editor `src/editor/`

**Performance Goals**:
- Pure SVG path parse/edit/serialize and de Casteljau hit-testing in `< 1 ms` per typical character shape (maintaining 60 fps interactive canvas dragging).
- End-to-end CLI agent workflow (`vstudio patch --add-shape / --convert-to-path / --set-path / --delete-node` → `vstudio validate --strict` → `vstudio render`) completing in `< 3s`.

**Constraints**:
- **Zero new npm dependencies** (`package.json` unchanged).
- **100% backward-compatible with `schemaVersion: "1.0"`** — all authored/edited paths serialize directly to existing `geometry: { kind: "path", d: string }`; no new persisted schema fields.
- Elliptical arc (`A`/`a`) cubic approximation radial error `< 0.001 px`; de Casteljau subdivision deviation `< 0.001 px`.
- Singular `worldMatrix` (`invertMatrix === null`) MUST NOT emit `NaN` or mutate `d`.
- Rig-only authoring: Edit Path (`A`), Pen (`N`), `+ Shape`, and Convert to Path are strictly Rig-mode operations and never mutate `rig.vstudio.json` from Pose or Animation mode.

**Scale/Scope**: 1 new core module (`src/core/path.ts`), 2 updated core modules (`tree.ts`, `patch.ts`), 3 updated CLI files (`args.ts`, `commands/patch.ts`, `index.ts`), 6 updated editor/app files (`useStudioStore.ts`, `CanvasViewport.tsx`, `InspectorPanel.tsx`, `RigTreePanel.tsx`, `App.tsx`, `styles.css`), 1 new unit test file (`tests/unit/path.test.ts`), and 5 extended unit/integration test files.

## Constitution Check

*GATE: Evaluated against Vector Studio Constitution v1.1.0 before and after Phase 1 design.*

| Principle / Constraint | Status | Verification |
|---|---|---|
| **I. Agent-Native, Modular File-Based Source of Truth** | PASS | Every edited/authored bezier path persists cleanly to standard `geometry: { kind: "path", d: string }` in `rig.vstudio.json` with deterministic 2-decimal `M`/`L`/`C`/`Z` formatting and semantic IDs (`generateUniqueId`). Transient editor state (`PathEditSelection`, `PenDraftState`) is never persisted. Agents have full parity via `vstudio patch` (`--set-path`, `--convert-to-path`, `--add-shape`, `--delete-node`). |
| **II. Round-Trip Safety** | PASS | Untouched `path` nodes in `rig.vstudio.json` are never re-serialized on unrelated edits. Converting a primitive or editing a path preserves `id`, `name`, `visible`, `pivot`, `transform`, `style`, `clipBy`, and unknown passthrough JSON keys. Edit Path and Pen are disabled in Pose/Animation modes so `rig.vstudio.json` is never mutated outside Rig mode. |
| **III. Hierarchical Groups & Pivots as First-Class Primitives** | PASS | Canvas bezier overlays transform local anchor/handle points via `applyMatrixToPoint(evaluated.worldMatrix, pt)` and invert drags via `invertMatrix(evaluated.worldMatrix)` so child shapes inside nested rotated/scaled groups edit accurately. New shapes created via `+ Shape` or Pen automatically center their `pivot` on their geometry/anchor bounds inside the target parent group. |
| **IV. Character & Mascot North Star** | PASS | Unlocks direct creation and refinement of expressive character silhouettes, hair tufts, mouths, hands, and swap-slot variants in both the visual editor and CLI without leaving Vector Studio. |
| **V. Lean, Incremental Slices (YAGNI)** | PASS | Scoped strictly to Rig-mode cubic bezier authoring, primitive creation/conversion, and CLI patching. Defers path-morph animation tracks, boolean path operations, and multi-anchor marquee selection. Introduces zero new dependencies. |
| **VI. Deterministic Evaluation & Testability** | PASS | All SVG path parsing, W3C Appendix F.6 arc-to-cubic conversion, de Casteljau subdivision, closest-point hit-testing, smooth/corner handle constraints, primitive-to-path conversion, and deterministic serialization live in pure, UI-independent `src/core/path.ts` with comprehensive Vitest coverage. |
| **Technical Constraints (Schema & Interop)** | PASS | Preserves `schemaVersion: "1.0"` with zero breaking changes. Emitted SVG `d` strings use standard absolute `M`/`L`/`C`/`Z` commands compatible with every browser, standalone SVG export, and `@resvg/resvg-js`. |
| **Development Workflow** | PASS | Spec (`spec.md`), Plan (`plan.md`), Data Model (`data-model.md`), and Checklist (`checklists/requirements.md`) precede `tasks.md` and implementation. |

## Project Structure

### Documentation (this feature)

```text
specs/005-bezier-path-authoring/
├── spec.md                    # Feature specification (FR-001..FR-013, SC-001..SC-005)
├── plan.md                    # This implementation plan
├── data-model.md              # Exact TypeScript interfaces, tree/patch/CLI/UI contracts
├── checklists/
│   └── requirements.md        # Comprehensive requirements & verification checklist
└── tasks.md                   # Phase 2 output (/speckit-tasks — actionable implementation tasks)
```

### Source Code & Tests Touched

```text
src/
├── core/
│   ├── path.ts                # [NEW] Pure SVG path tokenizer/parser (M/L/H/V/C/S/Q/T/A/Z),
│   │                          #       W3C App. F.6 arc-to-cubic, EditablePath/BezierPath model,
│   │                          #       moveAnchor, moveHandle, insertAnchorOnSegment (de Casteljau),
│   │                          #       deleteAnchor, setAnchorHandleMode, toggleSubpathClosed,
│   │                          #       findClosestPointOnPath, computePathBounds,
│   │                          #       primitiveToPathGeometry, serializeSvgPath (2-dec)
│   ├── tree.ts                # [UPDATE] Add `addNode` (duplicate-ID guard, empty swap-slot
│   │                          #          activeVariant auto-init, optional activateInSlot) and
│   │                          #          `createDefaultShapeNode` helpers
│   └── patch.ts               # [UPDATE] Extend `RigPatchOp` & `applyRigPatches` with
│                              #          `set-path`, `convert-to-path`, `add-shape`, `delete-node`
├── cli/
│   ├── args.ts                # [UPDATE] Extend `RawPatchOp` & `parsePatchArgs` with
│   │                          #          `--set-path`, `--convert-to-path`, `--add-shape`, `--delete-node`
│   ├── commands/
│   │   └── patch.ts           # [UPDATE] Map new rig-only flags in `toRigOps` (validate kind/attrs),
│   │                          #          reject on pose/animation with EXIT_USAGE_ERROR (2)
│   └── index.ts               # [UPDATE] Document new rig patch flags in `SUBCOMMAND_HELP.patch`
├── editor/
│   ├── state/
│   │   └── useStudioStore.ts  # [UPDATE] Extend `CanvasTool` with `"edit-path" | "pen"`,
│   │                          #          add `PathEditSelection`, `PenDraftState`, mode-switch reset,
│   │                          #          and Rig-mode actions: `updateNodePathD`, `convertNodeToPath`,
│   │                          #          `addShapeNode`, `commitPenPath`, `deleteNodeById`
│   └── components/
│       ├── CanvasViewport.tsx # [UPDATE] Toolbar buttons for Edit Path (`A`), Pen (`N`), `+ Shape`;
│       │                      #          world-space bezier overlay (anchors, handles, hit-targets),
│       │                      #          anchor/handle drag sessions (Alt/Shift, singular-matrix guard),
│       │                      #          segment click de Casteljau insert, double-click path/anchor,
│       │                      #          Pen tool interactive drawing + HUD bar (Finish/Cancel)
│       ├── InspectorPanel.tsx # [UPDATE] Rig-mode `Convert to Path` button for primitives;
│       │                      #          `Edit Path` toggle + selected-anchor `Smooth`/`Corner`,
│       │                      #          `Delete Anchor`, and `Open`/`Closed` controls for paths
│       └── RigTreePanel.tsx   # [UPDATE] Rig-mode `+ Shape` popover (`rect`, `ellipse`, `circle`,
│                              #          `polygon`, `line`, `path`) in Rig Tree header
├── App.tsx                    # [UPDATE] Wire `A` (Edit Path), `N` (Pen), `Enter`/`Escape` (Pen),
│                              #          `Delete`/`Backspace` (selected anchor in Edit Path), and
│                              #          pass new store props/callbacks to RigTree, Canvas, Inspector
└── styles.css                 # [UPDATE] Styles for bezier overlay handles/anchors, Pen HUD bar,
                               #          `+ Shape` popover menu, and Inspector path action buttons

tests/
├── unit/
│   ├── path.test.ts           # [NEW] Full unit test suite for `src/core/path.ts` (SC-002)
│   ├── tree.test.ts           # [UPDATE] Tests for `addNode` (swap slots, duplicates) & `createDefaultShapeNode`
│   ├── patch.test.ts          # [UPDATE] Tests for `set-path`, `convert-to-path`, `add-shape`, `delete-node`
│   └── cliArgs.test.ts        # [UPDATE] Tests for `--set-path`, `--convert-to-path`, `--add-shape`, `--delete-node`
└── integration/
    ├── cliPatch.test.ts       # [UPDATE] End-to-end tests for new rig patch flags, chaining, dry-run, exit codes 0/1/2
    └── cliWorkflow.test.ts    # [UPDATE] Agent workflow: `--add-shape` -> `--convert-to-path` -> `--set-path` -> `validate --strict` -> `render` -> `--delete-node`
```

**Structure Decision**: Reuse the existing three-layer architecture (`src/core/` pure library, `src/cli/` Node CLI, `src/editor/` React UI) with a single new pure core module (`src/core/path.ts`) and zero new npm packages. All bezier math, SVG path parsing/serialization, hit-testing, and primitive conversion live in `src/core/path.ts` so the web editor and CLI share identical geometry behavior.

## Architecture & Implementation Phases

### Phase 1: Pure Core Path Engine (`src/core/path.ts`)
1. **Tokenizer & SVG `d` Parser (`parseSvgPath`)**:
   - Tokenize commands (`[MmLlHhVvCcSsQqTtAaZz]`) and signed/floating/scientific numbers, plus special 1-digit flag parsing (`0` or `1`) for `A`/`a` parameters 4 & 5 (`large-arc-flag`, `sweep-flag`) so compact sequences like `A10 10 0 0120 20` parse accurately.
   - Validate non-empty input, initial `M`/`m`, exact parameter arities, implicit repeated commands (`M`→`L`, `m`→`l`), and finite numbers; return `{ ok: false, error }` without throwing on malformed inputs.
   - Convert `Q`/`q`/`T`/`t` to cubic via exact degree elevation ($C_1 = P_0 + \frac{2}{3}(Q - P_0)$, $C_2 = P_2 + \frac{2}{3}(Q - P_2)$).
   - Convert `A`/`a` via W3C SVG 1.1 Appendix F.6 endpoint-to-center parameterization, auto-scaling undersized radii, degrading `rx === 0 || ry === 0` to `L`, splitting sweeps into segments $\le \pi/2$, and approximating each arc segment with cubic factor $\alpha = \frac{4}{3}\tan(\Delta\theta/4)$ (radial error `< 0.001 px`).
   - Handle `Z`/`z` closure cleanly: if the closing anchor coincides with the first anchor within epsilon (`1e-4`), merge its `inHandle` onto anchor `0` and mark `closed: true` rather than duplicating the start vertex.
   - Infer initial `handleMode`: `"smooth"` when both `inHandle` and `outHandle` are non-zero and opposite collinear ($\hat{v}_{\text{in}} \cdot \hat{v}_{\text{out}} \le -0.999$), else `"corner"`.
2. **Deterministic Serializer (`serializeSvgPath`)**:
   - Round coordinates via `formatPathNumber(n)` (`Number(n.toFixed(2))`, normalizing `-0` to `0`, stripping trailing zeros).
   - Emit `M x y`, then per segment: `C c1x c1y c2x c2y ex ey` when either outgoing/incoming handle is present (using the endpoint itself for a missing one-sided handle), or `L ex ey` when both handles are absent.
   - For closed subpaths, emit the closing segment back to anchor `0` (omitting redundant zero-length `L` to anchor `0` when both handles are absent) followed by `Z`.
3. **Primitive-to-Path Converter (`primitiveToPathGeometry`)**:
   - `path`: return unchanged.
   - `rect`: sharp 4-corner closed path, or rounded 8-anchor closed path with `rx`/`ry` clamped to `[0, width/2]` and `[0, height/2]` using $\kappa = \frac{4(\sqrt{2}-1)}{3} \approx 0.55228475$.
   - `circle` / `ellipse`: 4-anchor closed path (top, right, bottom, left) using $\kappa$.
   - `polygon`: parse space/comma-separated coordinate pairs into closed `M ... L ... Z` (handles degenerate `< 2` points safely without `NaN`).
   - `line`: open 2-anchor `M x1 y1 L x2 y2`.
4. **Immutable Bezier Editing & Hit-Testing**:
   - `moveAnchor(path, subpathIndex, anchorIndex, nextPos)`: translates `x`, `y`, `inHandle`, and `outHandle` by `(\Delta x, \Delta y)`.
   - `moveHandle(path, subpathIndex, anchorIndex, which, nextPos, options?)`: updates `inHandle` or `outHandle`; if `options?.breakSmooth`, switches `handleMode` to `"corner"`; else if `handleMode === "smooth"` and opposite handle exists, rotates opposite handle to stay collinear while preserving its existing distance.
   - `insertAnchorOnSegment(path, subpathIndex, segmentIndex, t)`: exact de Casteljau subdivision for cubic segments (updating prev `outHandle`, inserting new `"smooth"` anchor with split `inHandle`/`outHandle`, updating next `inHandle`) or linear interpolation for straight segments (inserting `"corner"` anchor).
   - `deleteAnchor(path, subpathIndex, anchorIndex)`: if `subpath.anchors.length <= 2`, remove subpath when `path.subpaths.length > 1`, otherwise no-op returning `path` unchanged.
   - `setAnchorHandleMode(path, subpathIndex, anchorIndex, mode)`: toggles `"smooth"` ↔ `"corner"`; when smoothing an anchor without handles, synthesizes collinear tangent handles at 25% of adjacent chord lengths.
   - `toggleSubpathClosed(path, subpathIndex)`: flips `closed` on target subpath.
   - `findClosestPointOnPath(path, localPt, samplesPerSegment = 24)`: samples each segment + refines `t` via golden-section/local search to return `PathHitResult | null`.
   - `computePathBounds(path)`: computes anchor + handle bounding box for Pen pivot centering.

### Phase 2: Tree & Patch Core + CLI (`src/core/tree.ts`, `src/core/patch.ts`, `src/cli/`)
1. **Tree Helpers (`src/core/tree.ts`)**:
   - `addNode(root, parentGroupId, node, options?)`: validates parent exists and is a `GroupNode`, rejects duplicate IDs across `collectNodeIds(root)` (including descendants if `node` is a group), inserts at optional `index` (default append), sets `activeVariant = node.id` if parent is an empty swap slot (`slot: true && children.length === 0`) or if `options?.activateInSlot === true && parent.slot === true`.
   - `createDefaultShapeNode(kind, options)`: constructs a valid `ShapeNode` with clean default geometry centered around `center` (or overridden attributes), pivot centered on geometry bounds, `DEFAULT_TRANSFORM`, and sensible default styling (`fill`/`stroke`/`strokeWidth`/`strokeLinecap`/`strokeLinejoin`).
2. **Core Patch Engine (`src/core/patch.ts`)**:
   - Extend `RigPatchOp` with `set-path`, `convert-to-path`, `add-shape`, and `delete-node`.
   - Handle `add-shape` before the shared `findNodeById(currentRoot, op.nodeId)` guard (since `add-shape` targets `parentGroupId` + new `shape.id`), and handle `delete-node` with explicit `root` rejection (`op.nodeId === currentRoot.id`) and `deleteNode(currentRoot, op.nodeId)` (which auto-repairs swap-slot `activeVariant` and calls `sanitizeClipReferences`).
   - Validate `set-path` via `parseSvgPath(op.d)` (preserving validated `op.d` verbatim on the node), `convert-to-path` via `primitiveToPathGeometry` (idempotent on existing `path` nodes, error on `GroupNode`).
3. **CLI Wiring (`src/cli/args.ts`, `src/cli/commands/patch.ts`, `src/cli/index.ts`)**:
   - Parse `--set-path <nodeId>=<d>`, `--convert-to-path <nodeId>`, `--add-shape <parentGroupId>:<kind>:<id>[:<k=v,...>]`, and `--delete-node <nodeId>` as repeatable `RawPatchOp` entries in `parsePatchArgs`.
   - In `src/cli/commands/patch.ts`, convert these in `toRigOps` (parsing & validating `--add-shape` geometry/name attributes per `kind`) and reject all four in `toPoseOps` and `toAnimationOps` with `EXIT_USAGE_ERROR` (`2`).
   - Update `SUBCOMMAND_HELP.patch` in `src/cli/index.ts`.

### Phase 3: Web Editor UI (`src/editor/`, `src/App.tsx`, `src/styles.css`)
1. **Store (`src/editor/state/useStudioStore.ts`)**:
   - Extend `CanvasTool = "move" | "rotate" | "scale" | "pivot" | "edit-path" | "pen"`.
   - Add transient UI state `pathSelection: PathEditSelection | null` and `penDraft: PenDraftState | null` (never persisted, cleared on mode switch / character switch / tool exit).
   - Update `setMode` so leaving `"rig"` resets `"edit-path"` / `"pen"` to `"move"` and clears `pathSelection` and `penDraft`.
   - Add Rig-mode store actions: `updateNodePathD(nodeId, d, { recordUndo })`, `convertNodeToPath(nodeId)`, `addShapeNode(kind)`, `commitPenPath(subpath)`, `deleteNodeById(nodeId)` — all guarded by `mode === "rig"`, recording a single undo snapshot when `recordUndo !== false`, and computing canvas-centered placement in the target parent group's local space via `invertMatrix(parentWorld)`.
2. **Canvas Viewport (`src/editor/components/CanvasViewport.tsx`)**:
   - Add Rig-mode toolbar buttons for **Edit Path (`A`)**, **Pen (`N`)**, and **+ Shape** popover.
   - Double-clicking a `path` `ShapeNode` in Rig mode selects it and activates `"edit-path"`.
   - Render zoom-invariant SVG `<g className="path-edit-overlay">` when `mode === "rig" && tool === "edit-path"` on a selected `path` node:
     - Parse `geometry.d` via `parseSvgPath`; show non-blocking error banner if malformed, or hint banner if `invertMatrix(worldMatrix) === null`.
     - Render clickable hit-path stroke for de Casteljau segment insertion (`findClosestPointOnPath`), tangent handle lines + circular knobs, and anchor markers (squares for `"corner"`, circles for `"smooth"`, highlighted when selected).
     - Support pointer drag sessions (`edit-anchor`, `edit-handle`) with single `onPushUndoSnapshot()` on drag threshold, `Alt` break-smooth, `Shift` 15° handle angle snap and 45° anchor axis snap, and double-click anchor to toggle `"smooth"` ↔ `"corner"`.
   - Render live Pen preview overlay + floating Pen HUD bar (**Finish**, **Cancel**, anchor count) when `mode === "rig" && tool === "pen"`:
     - Click adds corner anchor; click-drag pulls symmetric smooth handles (`Shift` 15° snap); hovering/clicking first anchor within `10 / zoom` px (when ≥ 2 anchors) highlights close ring and closes + commits on click.
3. **Inspector, Rig Tree & Shortcuts (`InspectorPanel.tsx`, `RigTreePanel.tsx`, `App.tsx`, `styles.css`)**:
   - `InspectorPanel.tsx`: show **Convert to Path** for Rig-mode primitive `ShapeNode`s; show **Edit Path** toggle + selected-anchor `Smooth`/`Corner`, `Delete Anchor` (disabled when last subpath has ≤ 2 anchors), and `Open`/`Closed` subpath toggle for Rig-mode `path` `ShapeNode`s.
   - `RigTreePanel.tsx`: add Rig-mode **+ Shape** dropdown popover (`rect`, `ellipse`, `circle`, `polygon`, `line`, `path`) in header.
   - `App.tsx`: add `A` (Edit Path), `N` (Pen), `Enter`/`Escape` (Pen commit/cancel), and `Delete`/`Backspace` (delete selected anchor in Edit Path) to keyboard handler while respecting `isTypingTarget` and modifier guards.

### Phase 4: Verification & Test Suites (`tests/`)
- Unit tests: `tests/unit/path.test.ts` (new), plus extensions to `tree.test.ts`, `patch.test.ts`, `cliArgs.test.ts`.
- Integration tests: `tests/integration/cliPatch.test.ts` and `tests/integration/cliWorkflow.test.ts`.
- Quality gates: `npm run typecheck`, `npm test`, `npm run build`, and `vstudio validate characters/ --strict`.

## Complexity Tracking

No Constitution violations — zero new dependencies, zero schema version bumps, and pure core math isolated in `src/core/path.ts`.
