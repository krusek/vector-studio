# Requirements & Verification Checklist: Bezier Path & Shape Authoring Tools

**Feature**: `005-bezier-path-authoring` | **Spec**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md) | **Data Model**: [data-model.md](../data-model.md)

---

## Functional Requirements (FR-001 – FR-013)

### Pure Core Path Engine (`src/core/path.ts`) (FR-001 – FR-005)
- [x] **FR-001**: `src/core/path.ts` exports pure, UI-independent types `HandleMode`, `BezierAnchor`, `BezierSubpath`, `EditablePath` (`BezierPath` alias), `ParsePathResult`, and `PathHitResult` using absolute local-space coordinates while keeping `RigDocument` 100% compatible with `schemaVersion: "1.0"` (`geometry: { kind: "path", d: string }`).
- [x] **FR-002**: `parseSvgPath(d)` parses all standard SVG 1.1 path commands (`M/m`, `L/l`, `H/h`, `V/v`, `C/c`, `S/s`, `Q/q`, `T/t`, `A/a`, `Z/z`, including implicit repeated commands, scientific notation, compact arc flags like `01`, and multi-subpath strings) into `{ ok: true, path } | { ok: false, error }` without throwing; elevates `Q`/`T` exactly to cubic and converts `A`/`a` via W3C Appendix F.6 ≤ 90° cubic segments with radial error `< 0.001 px`.
- [x] **FR-003**: `serializeSvgPath(path)` emits deterministic, minimal absolute `M`/`L`/`C`/`Z` strings rounded to at most 2 decimal places, stripping trailing zeros and normalizing `-0` to `0`.
- [x] **FR-004**: `primitiveToPathGeometry(geometry)` converts `rect` (sharp and rounded `rx`/`ry` clamped to `width/2` and `height/2`), `circle`, `ellipse` (4-segment cubic $\kappa = \frac{4(\sqrt{2}-1)}{3} \approx 0.55228475$), `polygon`, and `line` into equivalent `{ kind: "path", d }`, returning existing `path` geometries unchanged.
- [x] **FR-005**: `src/core/path.ts` implements immutable editing & hit-testing functions:
  - `moveAnchor` (translates anchor and both `inHandle`/`outHandle` together);
  - `moveHandle` (preserves opposite-handle collinearity & length when `handleMode === "smooth"`; switches to `"corner"` without moving opposite handle when `breakSmooth: true`);
  - `insertAnchorOnSegment` (exact de Casteljau subdivision at $t \in (0, 1)$ with `< 0.001 px` curve deviation; linear split for straight segments);
  - `deleteAnchor` (blocks deletion when last remaining subpath has `<= 2` anchors; removes a 2-anchor subpath cleanly when `subpaths.length > 1`);
  - `setAnchorHandleMode` (toggles `"smooth"` ↔ `"corner"`, synthesizing 25%-chord tangent handles when smoothing a handle-less corner);
  - `toggleSubpathClosed` (flips `closed` on target subpath);
  - `findClosestPointOnPath` (returns closest `PathHitResult` for canvas segment hit-testing).

### Web Editor Rig-Mode Authoring (`src/editor/`, `src/App.tsx`) (FR-006 – FR-011)
- [x] **FR-006**: Tool palette and keyboard handler add Rig-mode-only **Edit Path (`A`)** (`"edit-path"`) and **Pen (`N`)** (`"pen"`) without conflicting with `V`/`R`/`S`/`P`; switching to Pose or Animation mode automatically resets `"edit-path"` / `"pen"` to `"move"` and discards any uncommitted Pen draft.
- [x] **FR-007**: In **Edit Path (`A`)** mode on a selected `path` `ShapeNode` (or on double-clicking a `path` `ShapeNode` in Rig mode), `CanvasViewport` renders zoom-invariant world-space overlays for all subpath anchors (squares for `corner`, circles for `smooth`) and tangent handle lines/knobs transformed via `worldMatrix` and inverted via `invertMatrix(worldMatrix)` (disabling drags safely with a non-blocking hint if `worldMatrix` is singular).
- [x] **FR-008**: In **Edit Path (`A`)** mode, users can:
  - drag anchors (`Shift` constrains to 45° axes from drag start);
  - drag handle knobs (`Alt` breaks to `"corner"`, `Shift` snaps angle to 15° increments in local space);
  - click directly on a path segment to insert an anchor via de Casteljau subdivision without altering curve shape;
  - double-click an anchor (or use Inspector controls) to toggle `"smooth"` ↔ `"corner"`;
  - press `Delete`/`Backspace` (or click **Delete Anchor** in Inspector) to remove the selected anchor;
  - toggle subpath `Open`/`Closed` in Inspector;
  - undo/redo every drag or click operation as a single Undo history entry.
- [x] **FR-009**: Rig-mode **+ Shape** creator (in `RigTreePanel` header and/or `CanvasViewport` toolbar) creates `rect`, `ellipse`, `circle`, `polygon`, `line`, or `path` inside the selected `GroupNode` (or selected shape's parent, or `rig.root`) with unique semantic ID (`generateUniqueId`), centered pivot, canvas-centered placement in parent local space, sensible default styling, and automatic `activeVariant` update when inserted into a swap slot.
- [x] **FR-010**: Rig-mode **Pen (`N`)** tool places corner anchors on click, pulls symmetric smooth handles on click-drag (`Shift` 15° snap), renders live curve + rubber-band preview in world space, closes and commits on clicking the first anchor (within `10 / zoom` px when `>= 2` anchors), commits an open path on `Enter` / `Escape` / **Finish** when `>= 2` anchors (or discards when `< 2`), discards on **Cancel**, centers the new node's pivot on its anchor bounding box, and records one Undo entry.
- [x] **FR-011**: `InspectorPanel` shows Rig-mode **Convert to Path** for selected primitive `ShapeNode`s (preserving `id`, `name`, `visible`, `pivot`, `transform`, `style`, `clipBy`, and passthrough metadata in one undoable action) and **Edit Path** + selected-anchor `Smooth`/`Corner`, `Delete Anchor`, and `Open`/`Closed` controls for selected `path` `ShapeNode`s.

### CLI Patch Authoring (`src/core/patch.ts`, `src/cli/`) (FR-012 – FR-013)
- [x] **FR-012**: `applyRigPatches` and `vstudio patch` support four repeatable rig-only operations (rejected on `.pose.json`/`.anim.json` with exit code `2`, supporting `--dry-run` and `--json`):
  - `--set-path <nodeId>=<d>`: validates `<d>` via `parseSvgPath`, updates `geometry.d` verbatim on an existing `path` `ShapeNode` (exit `1` on invalid `d`, missing node, or non-path node);
  - `--convert-to-path <nodeId>`: converts primitive `ShapeNode` via `primitiveToPathGeometry` (idempotent on `path` nodes; exit `1` on missing node or `GroupNode`);
  - `--add-shape <parentGroupId>:<kind>:<id>[:<k=v,...>]`: appends new `ShapeNode` of `<kind>` under `<parentGroupId>` with optional geometry/name attributes (sets `activeVariant` only if parent is an empty swap slot; chainable with `--set-path`, `--set-style`, `--set-transform`, `--set-pivot`, `--set-clip`; exit `1` on duplicate ID, unknown kind, invalid attrs, or missing/non-group parent);
  - `--delete-node <nodeId>`: removes non-root node/subtree via `deleteNode`, auto-repairing swap-slot `activeVariant` and clearing dangling `clipBy` references (exit `1` on `root` or missing node).
- [x] **FR-013**: All shape creation, conversion, path editing, and CLI patch operations preserve unrelated rig structure, passthrough JSON metadata, and untouched `path` `d` strings.

---

## Edge Cases & Correctness

- [x] **Multi-subpath compound paths (holes)**: Multiple `M ... Z M ... Z` subpaths parse, render all anchors/handles, edit independently by `(subpathIndex, anchorIndex)`, and serialize cleanly.
- [x] **Minimum anchor deletion guard**: Last subpath with `<= 2` anchors blocks deletion (pure no-op + disabled UI button); multi-subpath 2-anchor subpath removes that subpath cleanly.
- [x] **Singular `worldMatrix` (`scaleX === 0` or `scaleY === 0`)**: `invertMatrix` returning `null` disables drags/insertions safely, displays a non-blocking hint banner, and never emits `NaN`.
- [x] **Canvas modifiers (`Alt` & `Shift`)**: `Alt`+handle drag breaks smooth→corner; `Shift`+handle drag snaps to 15° in local space; `Shift`+anchor drag constrains to 45° axes from drag start.
- [x] **Compact SVG arc syntax & degenerate arcs**: `A10 10 0 0120 20` tokenizes accurately; undersized radii auto-scale; `rx === 0 || ry === 0` degrades to straight `L`; coincident endpoints no-op cleanly.
- [x] **Malformed `d` handling**: `parseSvgPath` returns `{ ok: false, error }` without throwing; CLI `--set-path` exits `1` without writing; web editor shows non-blocking error banner without crashing canvas.
- [x] **Swap-slot (`slot: true`) shape insertion**: Empty swap slot sets `activeVariant` in both UI and CLI; non-empty swap slot switches `activeVariant` in UI and preserves existing `activeVariant` in CLI.
- [x] **Keyboard focus & modifier guards**: `A`, `N`, `Enter`, `Escape`, `Delete`, `Backspace` are ignored inside form inputs/`contentEditable` and when `Ctrl`/`Cmd`/`Alt` modifiers are active; `V`/`R`/`S`/`P` remain unchanged.
- [x] **Degenerate primitives**: Zero-dimension `rect`/`circle`/`ellipse` or `< 2`-point `polygon` convert deterministically without `NaN`.
- [x] **Untouched path preservation**: Unrelated rig edits never reformat untouched `path` `d` strings.

---

## Backward Compatibility & Constitution v1.1.0 Compliance

- [x] **Zero new dependencies**: `package.json` `dependencies` and `devDependencies` remain unchanged.
- [x] **Schema backward compatibility (`SC-001`)**: `schemaVersion` remains `"1.0"`; all pre-existing rigs, poses, animations, and unit/integration tests pass with zero regressions.
- [x] **Pure deterministic core (`SC-002`, Principle VI)**: `tests/unit/path.test.ts` passes 100% across all SVG commands, arc precision (`< 0.001 px`), primitive conversions, de Casteljau subdivision (`< 0.001 px`), handle constraints, and 2-decimal serialization.
- [x] **Round-trip safety & mode isolation (`SC-003`, Principle II)**: Edit Path and Pen never mutate `rig.vstudio.json` in Pose or Animation mode; every canvas drag records exactly one Undo entry.
- [x] **CLI agent workflow & exit-code enforcement (`SC-004`, `SC-005`)**:
  - `npm run typecheck` exits `0`.
  - `npm test` passes 100%.
  - `npm run build` exits `0`.
  - `vstudio validate characters/ --strict` exits `0`.
  - End-to-end CLI workflow (`--add-shape` → `--convert-to-path` → `--set-path` → `validate --strict` → `render` → `--delete-node`) completes in `< 3s`, and all tested invalid inputs return exit code `1` (domain) or `2` (usage) without corrupting files.
