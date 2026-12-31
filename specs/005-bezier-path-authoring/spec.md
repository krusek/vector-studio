# Feature Specification: Bezier Path & Shape Authoring Tools

**Feature Branch**: `005-bezier-path-authoring`

**Created**: 2026-12-31

**Status**: Draft

**Input**: User description: "Bezier Path & Shape Authoring Tools for Vector Studio: add a pure SVG path parser, cubic bezier editing model, and primitive-to-path converter (`src/core/path.ts`); add direct canvas bezier anchor and handle editing (`Edit Path` tool `A`) in Rig mode with world-space overlays, exact de Casteljau segment splitting, smooth/corner handle modes, and single-entry drag Undo/Redo; add the Pen tool (`N`), Primitive Shape Creator, and Inspector Convert to Path action in Rig mode; and extend `vstudio patch` on rigs with `--set-path`, `--convert-to-path`, `--add-shape`, and `--delete-node`—100% backward-compatible with `schemaVersion: \"1.0\"`."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Pure SVG Path Parser, Bezier Model, & Primitive-to-Path Conversion (Priority: P1)

A core library consumer (web editor or `vstudio` CLI) parses any standard SVG `d` path string into a structured, immutable cubic bezier model (`BezierPath`), performs lossless geometry edits (moving anchors/handles, inserting vertices via exact de Casteljau subdivision, deleting anchors, toggling smooth/corner handles and open/closed subpaths), converts any primitive `ShapeGeometry` (`rect`, `circle`, `ellipse`, `polygon`, `line`) into an equivalent editable `path` geometry, and serializes back to clean, deterministic absolute `M`/`L`/`C`/`Z` SVG `d` strings rounded to 2 decimal places.

**Why this priority**: Pure, UI-independent path math (Constitution Principle VI) is the foundation shared by direct canvas editing (US2), Pen/shape authoring (US3), and CLI patching (US4), while keeping `rig.vstudio.json` 100% backward-compatible with `schemaVersion: "1.0"` and crisp for git diffs and coding agents (Principle I).

**Independent Test**: Run pure unit tests against `src/core/path.ts` covering parsing of all SVG commands (`M/m`, `L/l`, `H/h`, `V/v`, `C/c`, `S/s`, `Q/q`, `T/t`, `A/a`, `Z/z`, compact arc flags, multi-subpath holes), deterministic serialization (2-decimal rounding, no `-0`, minimal `L` vs `C`), primitive conversion (`rect` sharp & rounded `rx`/`ry`, `circle`, `ellipse`, `polygon`, `line`), and all editing operations (verifying exact curve preservation on de Casteljau subdivision, smooth handle collinearity, and anchor-deletion bounds).

**Acceptance Scenarios**:

1. **Given** an SVG path string containing mixed absolute/relative commands (`M/m`, `L/l`, `H/h`, `V/v`, `C/c`, `S/s`, `Q/q`, `T/t`, `A/a`, `Z/z`) across one or more subpaths, **When** parsed with `parseSvgPath(d)` and serialized with `serializeSvgPath(path)`, **Then** all curves convert accurately to cubic bezier anchors (`Q`/`T` exact degree elevation, `A`/`a` ≤ 90° arc segments with radial error < 0.001 px), multi-subpath structure is preserved, and the output is a deterministic absolute `M`/`L`/`C`/`Z` string rounded to at most 2 decimal places.
2. **Given** any primitive `ShapeGeometry` (`rect` with or without `rx`/`ry`, `circle`, `ellipse`, `polygon`, `line`), **When** converted with `primitiveToPathGeometry(geometry)`, **Then** it produces a `{ kind: "path", d }` geometry matching the original outline (using standard 4-segment cubic $\kappa = \frac{4(\sqrt{2}-1)}{3} \approx 0.55228475$ for circles, ellipses, and rounded rectangle corners).
3. **Given** a cubic bezier segment between two anchors, **When** `insertAnchorOnSegment(path, subpathIdx, segmentIdx, t)` is called for any $t \in (0, 1)$, **Then** exact de Casteljau subdivision splits the segment into two cubic segments whose combined curve matches the original curve identically (0 geometric distortion).
4. **Given** an anchor with `handleMode: "smooth"` and both `inHandle` and `outHandle`, **When** `moveHandle` moves `outHandle` (without `breakSmooth`), **Then** `inHandle` rotates to remain collinear on the opposite side of the anchor while preserving its own distance from the anchor; **When** `moveHandle` is called with `breakSmooth: true`, **Then** `handleMode` switches to `"corner"` and `inHandle` stays fixed.
5. **Given** an anchor moved with `moveAnchor`, **When** its position changes by $(\Delta x, \Delta y)$, **Then** both its `inHandle` and `outHandle` (if present) translate by the exact same $(\Delta x, \Delta y)$, leaving neighboring anchors untouched.
6. **Given** a malformed SVG `d` string (empty, missing initial `M`/`m`, unknown command, truncated arguments, or non-finite values), **When** passed to `parseSvgPath(d)`, **Then** it returns `{ ok: false, error: "..." }` without throwing.

---

### User Story 2 - Direct Bezier Anchor & Handle Editing on Canvas (`Edit Path` Tool `A`) (Priority: P1)

A human artist in **Rig mode** selects any `path` `ShapeNode` and activates the **Edit Path (`A`)** tool (via keyboard `A`, floating canvas toolbar, double-clicking the path on canvas, or clicking **Edit Path** in the Inspector). Anchor markers (squares for `corner`, circles for `smooth`) and tangent handle lines/knobs appear directly over the shape in accurate world space—transformed through the entire parent group hierarchy. The artist drags anchors to reshape silhouettes, drags handle knobs to tune curvature (holding `Alt` to break into a corner, `Shift` to snap angle), clicks directly on a curve segment to insert a vertex without distorting the curve, deletes selected anchors with `Delete`/`Backspace`, and toggles `Corner`/`Smooth` or `Open`/`Closed` in the Inspector—with a single Undo/Redo step per drag and strict isolation to `rig.vstudio.json`.

**Why this priority**: Direct on-canvas bezier editing is the primary human-authoring capability of Feature 005, letting artists refine character outlines, expressions, hair tufts, and limbs visually without leaving Vector Studio.

**Independent Test**: Open `characters/monkeysee` in Rig mode, select a `path` shape (e.g., inside a rotated/translated parent group like `head` or `tail`), press `A`, drag an anchor and a handle knob (verifying accurate world↔local transform inversion and single-entry Undo/Redo), click a curve segment to insert an anchor without altering the silhouette, toggle `Corner`/`Smooth`, press `Delete` on the inserted anchor, verify `rig.vstudio.json` updates cleanly, and switch to Pose/Animation mode verifying Edit Path exits back to `move` and never mutates `rig.vstudio.json`.

**Acceptance Scenarios**:

1. **Given** a `path` `ShapeNode` inside one or more transformed parent `GroupNode`s in Rig mode, **When** the user activates **Edit Path (`A`)** (or double-clicks the path), **Then** anchor markers and tangent handle knobs render accurately aligned with the rendered SVG path in world space at zoom-invariant screen sizes.
2. **Given** Edit Path is active on a `path` shape, **When** the user drags an anchor or handle knob on the canvas, **Then** pointer movement is inverted via `invertMatrix(worldMatrix)` back to the shape's local coordinate space, the SVG path updates live during the drag, and releasing the pointer records exactly ONE Undo history entry for the entire drag.
3. **Given** Edit Path is active on a smooth anchor, **When** the user drags a handle knob normally, **Then** the opposite handle stays collinear; **When** the user holds `Alt` while dragging a handle knob, **Then** the anchor breaks into `"corner"` mode and the opposite handle remains stationary; **When** the user holds `Shift` while dragging a handle knob, **Then** the handle angle snaps to 15° increments in local space.
4. **Given** Edit Path is active, **When** the user clicks directly on a path segment between two anchors, **Then** a new anchor is inserted at the exact curve parameter $t$ via de Casteljau subdivision without changing the curve's visual shape, and the new anchor becomes selected.
5. **Given** an anchor is selected in Edit Path mode on a subpath with at least 3 anchors, **When** the user presses `Delete`/`Backspace` (or clicks **Delete Anchor** in the Inspector), **Then** the anchor is removed, neighboring segments reconnect cleanly, and the change is undoable.
6. **Given** the user is in Pose mode or Animation mode, **When** pressing `A` or switching from Rig mode while Edit Path is active, **Then** Edit Path is unavailable (automatically falling back to `move` on mode switch) and `rig.vstudio.json` is never mutated.

---

### User Story 3 - Pen Tool (`N`) & Primitive Shape Creation / Conversion in UI (Priority: P2)

A human artist in **Rig mode** authors brand-new character parts directly inside Vector Studio without hand-writing JSON. They can:
1. Create any primitive shape (`rect`, `ellipse`, `circle`, `polygon`, `line`) or starter `path` via a **+ Shape** popover (in the Rig Tree header / canvas toolbar), placed inside the currently selected `GroupNode` (or sibling's parent, or `root`) with a clean semantic auto-ID, centered pivot, and sensible default styling.
2. Draw custom bezier silhouettes from scratch using the **Pen (`N`)** tool: clicking to place corner points, click-dragging to pull symmetric smooth cubic handles, clicking the first anchor to close the path, or pressing `Enter`/`Escape` (or clicking **Finish**) to commit an open path as a new `ShapeNode` (`kind: "path"`).
3. Click **Convert to Path** in the Inspector for any selected primitive (`rect`, `circle`, `ellipse`, `polygon`, `line`) to convert it into an editable bezier `path` in one click while preserving its `id`, `name`, `pivot`, `transform`, `style`, and `clipBy`.

**Why this priority**: Complements US2 by letting artists create new limbs, accessories, and custom organic curves from scratch inside the UI and seamlessly upgrade primitives into editable paths.

**Independent Test**: In Rig mode, create a `rect` via `+ Shape` (verify auto-ID, centered pivot, default styling, and placement under selected group), click **Convert to Path** in Inspector and edit its rounded/corner anchors with `A`, then press `N` (Pen tool), click-and-drag 3 anchors and click the first anchor to close a new organic `ShapeNode` (`kind: "path"`), plus draw a 2-anchor open path and commit with `Enter`; verify clean `rig.vstudio.json` serialization, Undo/Redo, and `vstudio validate --strict` exit `0`.

**Acceptance Scenarios**:

1. **Given** Rig mode with a `GroupNode` (e.g., `head`) selected, **When** the user opens `+ Shape` and chooses `rect`, `ellipse`, `circle`, `polygon`, `line`, or `path`, **Then** a new `ShapeNode` is appended to `head.children` with a unique semantic ID (e.g., `shape_rect`, `shape_rect_2`), pivot centered on the shape, geometry placed at canvas center in `head`'s local space, and sensible default stroke/fill styling.
2. **Given** Rig mode with the **Pen (`N`)** tool active, **When** the user clicks on the canvas to place corner anchors and clicks-and-drags to pull symmetric cubic handles, **Then** a live curve preview (including rubber-band next segment) renders in world space; clicking the first anchor (with ≥ 2 anchors placed) closes the subpath and commits a new `ShapeNode` (`kind: "path"`) with pivot centered on its anchor bounding box.
3. **Given** an in-progress Pen path with ≥ 2 anchors, **When** the user presses `Enter`, presses `Escape`, or clicks **Finish** in the Pen HUD bar, **Then** an open `ShapeNode` (`kind: "path"`) is committed and selected; **When** < 2 anchors are placed (or the user clicks **Cancel**), **Then** the draft is discarded cleanly with no node created.
4. **Given** any non-path primitive `ShapeNode` (`rect`, `circle`, `ellipse`, `polygon`, `line`) selected in Rig mode, **When** the user clicks **Convert to Path** in the Inspector, **Then** `node.geometry` converts to an equivalent `{ kind: "path", d }` in one undoable action while preserving `id`, `name`, `pivot`, `transform`, `style`, and `clipBy`.
5. **Given** a user switches out of Rig mode while drawing with the Pen tool, **When** entering Pose or Animation mode, **Then** any uncommitted Pen draft is discarded and the active tool resets to `move`.

---

### User Story 4 - CLI Support (`vstudio patch` Geometry & Shape Authoring) (Priority: P2)

A coding agent authors, converts, reshapes, and deletes shapes in `rig.vstudio.json` atomically through `vstudio patch` without hand-editing large JSON files:
- `--set-path <nodeId>=<d>` updates an existing `path` `ShapeNode`'s `d` string with full SVG path syntax validation.
- `--convert-to-path <nodeId>` converts any primitive `ShapeNode` into an equivalent `path` `ShapeNode`.
- `--add-shape <parentGroupId>:<kind>:<id>[:<k=v,...>]` creates and appends a new primitive or `path` `ShapeNode` under `<parentGroupId>` with optional geometry/name attributes and clean defaults (chainable in the same command with `--set-path`, `--set-style`, `--set-transform`, `--set-pivot`, `--set-clip`).
- `--delete-node <nodeId>` removes any non-root node (or group subtree) from the rig using `deleteNode`, automatically repairing swap-slot `activeVariant` and clearing dangling `clipBy` references.

**Why this priority**: Keeps Vector Studio's agent-native `inspect → patch → validate → render` loop complete for full shape and path authoring (Constitution Principle I).

**Independent Test**: Run `vstudio patch` on a temporary rig copy exercising `--add-shape head:circle:nose:cx=0,cy=0,r=12`, `--convert-to-path nose`, `--set-path nose="M 0 -12 C 6.63 -12 12 -6.63 12 0 Z"`, and `--delete-node nose` (both `--dry-run` and atomic write), plus negative tests for malformed `d`, duplicate IDs, non-group parents, deleting `root`, and running rig-only flags on `.pose.json`/`.anim.json`; verify exit codes (`0`, `1`, `2`), JSON summaries, and `vstudio validate --strict`.

**Acceptance Scenarios**:

1. **Given** a `rig.vstudio.json` containing a `path` `ShapeNode`, **When** `vstudio patch <rig> --set-path <nodeId>="<valid d>"` runs, **Then** the node's `geometry.d` updates atomically; **When** `<d>` is malformed or `<nodeId>` is missing or not a `path` `ShapeNode`, **Then** it exits with code `1` without writing.
2. **Given** a `rig.vstudio.json` containing a primitive `ShapeNode` (`rect`, `circle`, `ellipse`, `polygon`, `line`), **When** `vstudio patch <rig> --convert-to-path <nodeId>` runs, **Then** `geometry` becomes `{ kind: "path", d: "..." }` matching the primitive; if already `kind: "path"`, it succeeds idempotently; if `<nodeId>` is missing or a `GroupNode`, it exits with code `1`.
3. **Given** a `rig.vstudio.json` with a `GroupNode` `<parent>`, **When** `vstudio patch <rig> --add-shape <parent>:<kind>:<id>[:<k=v,...>]` runs (optionally chained with `--set-style`, `--set-transform`, `--set-path`), **Then** the new `ShapeNode` is appended to `<parent>.children` (setting `activeVariant` if `<parent>` is an empty swap slot) and written atomically; duplicate `<id>`, unknown `<kind>`, missing/non-group `<parent>`, or invalid geometry attributes exit with code `1` without writing.
4. **Given** a `rig.vstudio.json`, **When** `vstudio patch <rig> --delete-node <nodeId>` runs, **Then** the node (and any descendants) is removed safely via `deleteNode`, auto-repairing swap-slot `activeVariant` and clearing any `clipBy` references to deleted nodes; attempting to delete `root` or a missing node exits with code `1`.
5. **Given** a `.pose.json` or `.anim.json` file, **When** any of `--set-path`, `--convert-to-path`, `--add-shape`, or `--delete-node` is passed to `vstudio patch`, **Then** the CLI rejects the invocation with usage exit code `2`.

---

### Edge Cases

- **Multi-subpath `d` strings (compound paths with holes)**: Paths with multiple `M ... Z M ... Z` subpaths parse into `subpaths: BezierSubpath[]`, render all subpaths' anchors and handles on canvas, support inserting/moving/deleting anchors in any subpath independently, and serialize all subpaths back cleanly.
- **Deleting anchors down to < 2**:
  - On the **last remaining subpath** of a `path` `ShapeNode`, deleting an anchor when `anchors.length <= 2` is blocked (pure function returns the path unchanged; UI disables the Delete Anchor button and ignores `Delete`/`Backspace` on that anchor) so a shape never collapses into an invalid 0- or 1-point path.
  - On a **multi-subpath** path (`subpaths.length > 1`), deleting an anchor from a 2-anchor subpath removes that subpath cleanly while keeping all other subpaths intact.
- **Singular `worldMatrix` during canvas path editing**: If the selected `path` node (or any ancestor group) has `scaleX === 0` or `scaleY === 0`, `invertMatrix(worldMatrix)` returns `null`. The canvas MUST NOT emit `NaN` or mutate `d`; it disables anchor/handle dragging and segment insertion safely and displays a non-blocking hint ("Cannot edit vertices while node scale is 0").
- **`Alt` and `Shift` modifiers during canvas dragging**:
  - Holding `Alt` while dragging a handle knob breaks a `"smooth"` anchor into `"corner"` mode so the dragged handle moves independently.
  - Holding `Shift` while dragging a handle knob (in Edit Path or Pen tool) snaps the handle's angle around its anchor to 15° increments in local space.
  - Holding `Shift` while dragging an anchor constrains translation to the nearest 45° axis (horizontal, vertical, or diagonal) relative to drag start in local space.
- **Elliptical arc (`A`/`a`) conversion precision & compact syntax**:
  - Standard W3C SVG 1.1 Appendix F.6 endpoint-to-center parameterization MUST handle `large-arc-flag` and `sweep-flag` without intervening spaces/commas (e.g., `A10 10 0 0120 20`), auto-scale undersized radii, split sweeps into ≤ 90° segments approximated by cubics (radial error < 0.001 px for typical radii), and degrade `rx === 0 || ry === 0` (or coincident endpoints) to straight `L` (or no-op) per SVG spec.
- **Malformed `d` string in `--set-path` or external file**:
  - `vstudio patch --set-path` rejects empty strings, missing initial `M`/`m`, unknown command letters, wrong parameter counts, or non-finite numbers with `EXIT_DOMAIN_ERROR` (`1`) and a diagnostic message without modifying the file.
  - In the web editor, if a loaded `path` shape has an unparseable `d` string (e.g., from an external hand-edit), Edit Path displays a non-blocking error banner instead of crashing the canvas.
- **Adding shapes inside swap slots (`slot: true`)**:
  - If the target parent `GroupNode` is an **empty** swap slot (`slot: true`, `children.length === 0`), both the UI and CLI `--add-shape` automatically set `activeVariant` to the new shape's ID so `RigDocumentSchema` stays valid.
  - If the target parent is a **non-empty** swap slot, the web UI switches `activeVariant` to the newly created shape so it is immediately visible and editable on canvas, whereas CLI `--add-shape` preserves the existing `activeVariant` (agents can explicitly chain `--set-variant <slotId>=<newId>`).
- **Keyboard shortcut conflicts with existing `V`/`R`/`S`/`P` tools**:
  - Existing shortcuts `V` (Move), `R` (Rotate), `S` (Scale), and `P` (Pivot) remain untouched.
  - Edit Path uses `A` and Pen uses `N` (avoiding `P`, which is already Pivot).
  - `A`, `N`, `Enter`, `Escape`, `Delete`, and `Backspace` are ignored whenever focus is inside an `<input>`, `<textarea>`, `<select>`, or `contentEditable` element, or when `Ctrl`/`Cmd`/`Alt` modifiers are pressed.
- **Degenerate primitives during conversion**:
  - `rect` with `width === 0` or `height === 0`, `circle` with `r === 0`, `ellipse` with `rx === 0` or `ry === 0`, or `polygon` with < 2 points MUST convert deterministically without producing `NaN` (clamping `rx`/`ry` cleanly and producing a valid minimal `M ... L ...` path).
- **Round-trip metadata preservation**:
  - Untouched `path` `ShapeNode`s in `rig.vstudio.json` MUST NOT have their `d` strings reformatted on unrelated edits.
  - Converting a primitive to `path` or editing a path MUST preserve all unrelated node properties (`id`, `name`, `visible`, `pivot`, `transform`, `style`, `clipBy`, and any unknown passthrough JSON keys).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST provide a pure, UI-independent module (`src/core/path.ts`) defining `BezierAnchor`, `BezierSubpath`, and `BezierPath` types with absolute local-space coordinates and explicit `handleMode: "smooth" | "corner"` per anchor, while keeping `RigDocument` 100% backward-compatible with `schemaVersion: "1.0"` (`geometry: { kind: "path", d: string }`).
- **FR-002**: `parseSvgPath(d: string)` MUST parse all standard SVG path commands (`M/m`, `L/l`, `H/h`, `V/v`, `C/c`, `S/s`, `Q/q`, `T/t`, `A/a`, `Z/z`, including implicit repeated commands, scientific notation, compact arc flags, and multi-subpath strings) into a `BezierPath` result (`{ ok: true, path } | { ok: false, error }`), converting `Q`/`T` via exact degree elevation and `A`/`a` via ≤ 90° cubic bezier segments (radial error < 0.001 px).
- **FR-003**: `serializeSvgPath(path: BezierPath)` MUST emit a deterministic, minimal SVG `d` string using absolute `M`, `L`, `C`, and `Z` commands with all coordinates rounded to at most 2 decimal places (stripping trailing zeros and normalizing `-0` to `0`).
- **FR-004**: `primitiveToPathGeometry(geometry: ShapeGeometry)` MUST convert `rect` (sharp and rounded `rx`/`ry` clamped to `width/2` and `height/2`), `circle`, `ellipse` (using 4-segment cubic $\kappa = \frac{4(\sqrt{2}-1)}{3} \approx 0.55228475$), `polygon`, and `line` geometries into equivalent `{ kind: "path", d }` geometries, returning existing `path` geometries unchanged.
- **FR-005**: `src/core/path.ts` MUST provide pure, immutable bezier editing functions:
  - `moveAnchor` (translating anchor and its `inHandle`/`outHandle` together);
  - `moveHandle` (enforcing opposite-handle collinearity when `handleMode === "smooth"`, or breaking to `"corner"` when `breakSmooth: true`);
  - `insertAnchorOnSegment` (exact de Casteljau subdivision at $t \in (0, 1)$ for cubic segments and linear split for straight segments);
  - `deleteAnchor` (enforcing ≥ 2 anchors on the last remaining subpath, or removing a 2-anchor subpath when other subpaths exist);
  - `setAnchorHandleMode` (toggling `"smooth"` ↔ `"corner"`, synthesizing tangent handles along neighbor chords when smoothing a sharp corner with no handles);
  - `toggleSubpathClosed` (toggling `closed` on a subpath);
  - `findClosestPointOnPath` (returning the closest `PathHitResult`: `{ subpathIndex, segmentIndex, t, point, distance }` for canvas hit-testing).
- **FR-006**: The web editor MUST add two Rig-mode-only tools to the tool palette and keyboard handler: **Edit Path (`A`)** (`"edit-path"`) and **Pen (`N`)** (`"pen"`), preserving existing `V`/`R`/`S`/`P` shortcuts and automatically resetting `"edit-path"` / `"pen"` back to `"move"` (and discarding any uncommitted Pen draft) when switching to Pose or Animation mode.
- **FR-007**: When **Edit Path (`A`)** is active in Rig mode and a `path` `ShapeNode` is selected (or when double-clicking a `path` `ShapeNode` in Rig mode), `CanvasViewport` MUST render zoom-invariant world-space overlays for all subpath anchors (squares for `corner`, circles for `smooth`) and tangent handle lines/knobs, transforming local points via `worldMatrix` and inverting pointer drags via `invertMatrix(worldMatrix)` back to local space (disabling drags safely with a non-blocking hint if `worldMatrix` is singular).
- **FR-008**: In **Edit Path (`A`)** mode, users MUST be able to:
  - drag any anchor to move it with its handles (`Shift` snaps to 45° axes);
  - drag any handle knob to adjust curvature (`Alt` breaks to `"corner"`, `Shift` snaps angle to 15° increments);
  - click directly on any path segment to insert a vertex at exact $t$ via de Casteljau subdivision without altering curve shape;
  - double-click an anchor (or use Inspector controls) to toggle `"smooth"` ↔ `"corner"`;
  - press `Delete`/`Backspace` (or click **Delete Anchor** in Inspector) to delete the selected anchor;
  - toggle subpath `Open` / `Closed` in the Inspector;
  - undo/redo every drag or click operation as a single Undo history entry.
- **FR-009**: The web editor MUST provide a Rig-mode **+ Shape** creator (accessible in the Rig Tree header and/or canvas toolbar) supporting `rect`, `ellipse`, `circle`, `polygon`, `line`, and `path`, inserting into the selected `GroupNode` (or selected shape's parent, or `rig.root`) with a unique semantic ID (`generateUniqueId`), centered pivot, canvas-centered placement in parent local space, and sensible default styling (updating `activeVariant` if inserted into a swap slot).
- **FR-010**: The web editor MUST provide a Rig-mode **Pen (`N`)** tool where clicking places corner anchors, clicking-and-dragging pulls symmetric smooth cubic handles (`Shift` snaps to 15°), clicking the first anchor (when ≥ 2 anchors exist) closes and commits a new `ShapeNode` (`kind: "path"`), pressing `Enter` / `Escape` (or clicking **Finish**) commits an open path when ≥ 2 anchors exist (or discards when < 2 anchors), and clicking **Cancel** discards the draft—computing the new node's pivot as its anchor bounding-box center and recording one Undo entry on commit.
- **FR-011**: The web editor's Inspector (`InspectorPanel`) MUST display a Rig-mode **Convert to Path** button for any selected non-path primitive `ShapeNode` (`rect`, `circle`, `ellipse`, `polygon`, `line`) that converts `node.geometry` in one undoable action while preserving all other node properties, and an **Edit Path** button (plus selected-anchor `Smooth`/`Corner`, `Delete Anchor`, and `Open`/`Closed` controls) for `path` `ShapeNode`s.
- **FR-012**: `src/core/patch.ts` and `vstudio patch` MUST support four new repeatable rig-only patch operations (rejected on `.pose.json` / `.anim.json` with exit code `2`, supporting `--dry-run` and `--json`):
  - `--set-path <nodeId>=<d>`: validates `<d>` via `parseSvgPath` and updates `geometry.d` on an existing `path` `ShapeNode` (exit `1` on invalid `d`, missing node, or non-path node);
  - `--convert-to-path <nodeId>`: converts an existing primitive `ShapeNode` to `{ kind: "path", d }` via `primitiveToPathGeometry` (idempotent on existing `path` nodes; exit `1` on missing node or `GroupNode`);
  - `--add-shape <parentGroupId>:<kind>:<id>[:<k=v,...>]`: appends a new `ShapeNode` of `<kind>` (`rect`, `circle`, `ellipse`, `polygon`, `line`, `path`) with semantic `<id>` and optional geometry/name attributes under `<parentGroupId>` (sets `activeVariant` only if `<parentGroupId>` is an empty swap slot; exit `1` on duplicate ID, invalid kind/attributes, or missing/non-group parent);
  - `--delete-node <nodeId>`: removes a non-root node (and its subtree) via `deleteNode`, auto-repairing swap-slot `activeVariant` and clearing dangling `clipBy` references (exit `1` on root or missing node).
- **FR-013**: All Rig-mode shape creation, conversion, path editing, and CLI patch operations MUST preserve unrelated rig structure, comments/passthrough metadata, and untouched path `d` strings (Constitution Principle II).

### Key Entities

- **Bezier Anchor (`BezierAnchor`)**: A point `(x, y)` in a shape's local coordinate space with optional absolute-local `inHandle?: Point2D`, `outHandle?: Point2D`, and `handleMode: "smooth" | "corner"`.
- **Bezier Subpath (`BezierSubpath`)**: An ordered list of `BezierAnchor`s plus a `closed: boolean` flag representing one continuous contour (`M ... [Z]`) within a `path` geometry.
- **Bezier Path (`BezierPath`)**: A collection of one or more `BezierSubpath`s parsed from or serialized to a standard SVG `geometry: { kind: "path", d: string }`.
- **Active Path Selection (`PathEditSelection`)**: Transient UI-only editor state (never persisted to disk) tracking `{ nodeId, subpathIndex, anchorIndex }` while the Edit Path (`A`) tool is active.
- **Pen Draft (`PenDraftState`)**: Transient UI-only editor state (never persisted to disk) holding the in-progress `BezierAnchor[]`, target `parentGroupId`, and cursor rubber-band preview while drawing with the Pen (`N`) tool.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of pre-existing `schemaVersion: "1.0"` rig, pose, and animation files and all existing unit/CLI tests continue to validate and pass with zero regressions.
- **SC-002**: Pure unit tests for `src/core/path.ts` achieve 100% pass rate across all SVG command types (`M/L/H/V/C/S/Q/T/A/Z` absolute & relative, multi-subpath, compact arc flags, malformed inputs), primitive-to-path conversions (with arc/circle cubic accuracy < 0.001 px and exact rounded-rect clamping), de Casteljau subdivision (max curve deviation < 0.001 px), smooth/corner handle constraints, and deterministic 2-decimal serialization.
- **SC-003**: In the web editor (Rig mode), a user can create a primitive shape, convert it to a path, insert/move/delete anchors and adjust smooth/corner handles on a transformed child node, and draw a closed organic shape with the Pen tool—with every drag undoable in a single `Ctrl/Cmd+Z` step and zero unintended mutations to `rig.vstudio.json` when in Pose or Animation mode.
- **SC-004**: A coding agent can add a shape, convert a primitive to a path, update a path `d` string, and delete a node cleanly via `vstudio patch` (`--add-shape`, `--convert-to-path`, `--set-path`, `--delete-node`), passing `vstudio validate --strict` and `vstudio render` in under 3 seconds.
- **SC-005**: `vstudio patch` rejects 100% of tested invalid inputs (malformed `d` strings, duplicate shape IDs, non-group parents, deleting `root`, rig-only flags on pose/animation files) with the documented exit codes (`1` for domain errors, `2` for usage errors) without corrupting the target file.

## Assumptions

- **Schema Version Stability**: Because all authored and edited bezier paths serialize to the existing `geometry: { kind: "path", d: string }` structure, `schemaVersion` remains `"1.0"` with zero breaking changes (Constitution Technical Constraints).
- **Cubic Bezier Internal Representation**: Internally normalizing `Q`/`T`/`S`/`A` commands to cubic bezier anchors (`M`/`L`/`C`/`Z`) provides a single, uniform editing UX (matching Figma/Illustrator/Inkscape conventions) without sacrificing visual fidelity.
- **No Path Morphing Animation in Feature 005**: Keyframing individual path vertex positions over time (`d` morphing) is explicitly out of scope for Feature 005 (YAGNI, Constitution Principle V); path authoring is strictly a Rig-mode geometry operation.
- **No Boolean Path Operations**: Union/subtract/intersect path booleans and compound-path joining are deferred out of scope; multi-subpath `d` strings are preserved and editable as-is.
- **Single-Anchor Selection**: Selecting and editing one anchor at a time (plus full-node move/rotate/scale via `V`/`R`/`S`) keeps Edit Path crisp and lean for v1; multi-anchor marquee selection can be added in a future slice if needed.

## Clarifications

### Session 2026-12-31 (Autonomous Clarification Pass 1 — Core Bezier Model, Precision & Serialization)

- **Absolute Local-Space Handle Coordinates**:
  - **Decision**: `BezierAnchor.inHandle` and `outHandle` store absolute coordinates in the `ShapeNode`'s local coordinate space (not relative offsets from the anchor).
  - **Rationale**: Simplifies de Casteljau subdivision, world-matrix transformation (`applyMatrixToPoint(worldMatrix, handle)`), SVG `C` serialization, and hit-testing with zero offset-conversion bugs. `moveAnchor` explicitly translates both handles by the anchor's `(\Delta x, \Delta y)`.
- **Deterministic 2-Decimal Serialization**:
  - **Decision**: `serializeSvgPath` rounds all coordinates to at most 2 decimal places (`Number(v.toFixed(2))`, stripping trailing zeros and converting `-0` to `0`) and emits only absolute `M`, `L`, `C`, `Z` commands. Untouched `path` nodes in a rig are never re-serialized on unrelated saves.
  - **Rationale**: Keeps `rig.vstudio.json` diffs compact and human/agent-readable (Constitution Principle I) while preserving 0.01 px precision (well below subpixel rendering thresholds).
- **Elliptical Arc (`A`/`a`) Conversion Precision**:
  - **Decision**: Implement W3C SVG 1.1 Appendix F.6 endpoint-to-center arc parameterization, including compact flag tokenization (e.g., `01`), automatic radius scaling when radii are too small, splitting sweeps into segments of at most 90° ($\pi/2$ rad), and converting each arc segment to a cubic bezier with $\alpha = \frac{4}{3}\tan(\Delta\theta / 4)$ (radial error < 0.001 px). Degenerate arcs (`rx === 0 || ry === 0`) convert to straight `L` per SVG spec.
  - **Rationale**: Guarantees visually indistinguishable curves when editing existing SVG paths that contain `A`/`a` commands.
- **Smooth vs. Corner Handle Semantics**:
  - **Decision**: On parse, an anchor is inferred as `"smooth"` when both `inHandle` and `outHandle` exist (non-zero length) and point in opposite collinear directions (dot product of normalized handle vectors $\le -0.999$, i.e., within ~2.5°); otherwise `"corner"`. Dragging a handle on a `"smooth"` anchor rotates the opposite handle to remain collinear while preserving the opposite handle's existing length. Switching a sharp corner (with no handles) to `"smooth"` synthesizes symmetric tangent handles along the neighbor chord (25% of adjacent chord lengths) so handles become immediately draggable.
  - **Rationale**: Matches standard vector authoring tools while keeping existing asymmetric smooth curves intact when parsed from SVG.

### Session 2026-12-31 (Autonomous Clarification Pass 2 — Edge Cases, Shortcuts, Swap Slots & CLI Ergonomics)

- **Multi-Subpath `d` Strings & Minimum Anchor Deletion Guard**:
  - **Decision**: `BezierPath` models `subpaths: BezierSubpath[]`. All subpaths render and are editable on canvas (selection tracks `{ subpathIndex, anchorIndex }`). Deleting an anchor from a subpath with `anchors.length <= 2` removes that entire subpath if `subpaths.length > 1`, and is blocked (no-op) if it is the last remaining subpath.
  - **Rationale**: Preserves compound shapes (such as rings or characters with cutouts) without data loss and guarantees a `ShapeNode` never degrades into an invalid 0- or 1-point path.
- **Singular `worldMatrix` Guard During Canvas Editing**:
  - **Decision**: Before starting any Edit Path drag or segment-insert hit-test, compute `invWorld = invertMatrix(evaluatedNode.worldMatrix)`. If `invWorld === null` (e.g., node or ancestor has `scaleX === 0` or `scaleY === 0`), block pointer edits safely, display a non-blocking hint banner, and never write `NaN` to `geometry.d`.
  - **Rationale**: Prevents silent geometry corruption on squashed/hidden-scale rig nodes.
- **`Alt` & `Shift` Modifiers on Canvas**:
  - **Decision**: In Edit Path (`A`), `Alt` + handle drag breaks `"smooth"` into `"corner"` (moving only the dragged handle); `Shift` + handle drag (in Edit Path or Pen) snaps handle angle to 15° increments in local space; `Shift` + anchor drag constrains movement to 45° axes from drag start.
  - **Rationale**: Gives artists precise control over sharp cusps and horizontal/vertical tangents without extra UI clutter.
- **Keyboard Shortcut Non-Conflict (`V`/`R`/`S`/`P` vs `A`/`N`)**:
  - **Decision**: Keep `V` (Move), `R` (Rotate), `S` (Scale), and `P` (Pivot) completely unchanged. Bind **Edit Path** to `A` and **Pen** to `N` (both Rig-mode-only). Ignore single-key shortcuts when focus is inside form controls or when `Ctrl`/`Cmd`/`Alt` is pressed.
  - **Rationale**: Zero conflict with existing Pivot (`P`) shortcut while staying intuitive (`A` = Anchor/Direct Select, `N` = Pen).
- **Pen Tool Commit & Cancel Semantics**:
  - **Decision**: Clicking the first anchor (within `10 / zoom` px, when ≥ 2 anchors exist) closes and commits the path. Pressing `Enter`, pressing `Escape`, or clicking **Finish** in the Pen HUD bar commits an open path when ≥ 2 anchors exist (or cancels cleanly when < 2 anchors exist). A dedicated **Cancel** button in the Pen HUD bar discards a multi-anchor draft without creating a node. Switching out of Rig mode always discards uncommitted drafts and resets the tool to `move`.
  - **Rationale**: Satisfies quick keyboard completion (`Enter`/`Escape`) while still giving artists an explicit escape hatch to discard an unwanted multi-point draft.
- **Adding Shapes Inside Swap Slots (`slot: true`)**:
  - **Decision**: Adding a shape to an **empty** `slot: true` `GroupNode` automatically sets `activeVariant` to the new shape's ID in both UI and CLI (preserving schema validity). Adding a shape to a **non-empty** swap slot switches `activeVariant` to the new shape in the web UI (so the user immediately sees and can edit what they just created), whereas CLI `--add-shape` leaves the existing `activeVariant` unchanged (agents can chain `--set-variant <slotId>=<newId>` explicitly).
  - **Rationale**: Balances immediate visual feedback for humans with deterministic non-surprising mutations for automated CLI scripts.
- **CLI `vstudio patch` Exact Syntax & Distinction from `--remove-node`**:
  - **Decision**:
    - `--set-path <nodeId>=<d>`: single-token `nodeId=d` syntax (matching `--set-clip`), validated via `parseSvgPath(d)`; preserves the validated `d` string verbatim.
    - `--convert-to-path <nodeId>`: single-token syntax, idempotent on existing `path` nodes.
    - `--add-shape <parentGroupId>:<kind>:<id>[:<k=v,...>]`: fixed 1-token syntax (never ambiguous with subsequent `--flags`), supporting `kind` in `rect|circle|ellipse|polygon|line|path` and optional comma-separated geometry/name overrides (e.g., `cx=0,cy=0,r=24`, `x=-20,y=-10,width=40,height=20,rx=4`, `x1=0,y1=0,x2=40,y2=0`, `points=0 -20 20 20 -20 20`, `name=Left Brow`), with sensible defaults when omitted; chainable in one atomic call with `--set-path`, `--set-style`, `--set-transform`, `--set-pivot`, and `--set-clip`.
    - `--delete-node <nodeId>`: rig-only node deletion via `deleteNode` (auto-repairing swap-slot `activeVariant` and `clipBy`), clearly distinct from the existing pose-only `--remove-node <nodeId>` flag.
    - All four flags are rig-only (exit `2` on pose/animation files; exit `1` on domain/validation errors).
  - **Rationale**: Consistent with existing `vstudio patch` argument parsing, unambiguous in shell scripts, and safe against partial writes.
