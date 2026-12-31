# Tasks: Bezier Path & Shape Authoring Tools

**Input**: Design documents from `specs/005-bezier-path-authoring/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [data-model.md](./data-model.md), [requirements.md](./checklists/requirements.md)

**Tests**: Unit and CLI integration tests are explicitly requested in the specification (`SC-001`–`SC-005`, Constitution Principle VI) and included in each phase.

**Organization**: Tasks are phased cleanly for incremental delivery and independent testability:
- **Phase 1**: Core Path Engine (`US1`, Priority P1 — 🎯 MVP Foundation)
- **Phase 2**: Tree & CLI Patch Authoring (`US4`, Priority P2 — unlocks shared tree helpers for `US3` + full agent CLI parity)
- **Phase 3**: Visual Editor UI — Direct Bezier Editing (`Edit Path` Tool `A`) (`US2`, Priority P1)
- **Phase 4**: Visual Editor UI — `Pen` (`N`), `+ Shape`, & `Convert to Path` (`US3`, Priority P2)
- **Phase 5**: Polish & E2E Verification (Cross-cutting quality gates & sign-off)

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story label (`[US1]`, `[US2]`, `[US3]`, `[US4]`) for traceability
- All paths are repository-relative (`src/`, `tests/`, `specs/`)

---

## Phase 1: Core Path Engine (`src/core/path.ts`) — User Story 1 (Priority: P1) 🎯 MVP

**Goal**: Implement the pure, UI-independent SVG path parser, cubic bezier editing model, primitive-to-path converter, hit-tester, and deterministic 2-decimal serializer while keeping `RigDocument` 100% backward-compatible with `schemaVersion: "1.0"`.

**Independent Test**: `npx vitest run tests/unit/path.test.ts` passes 100% across all SVG commands (`M/L/H/V/C/S/Q/T/A/Z` absolute & relative, compact arc flags, multi-subpath, malformed inputs), primitive conversions, de Casteljau subdivision (`< 0.001 px` deviation), arc-to-cubic precision (`< 0.001 px` radial error), smooth/corner handle constraints, and deterministic 2-decimal serialization.

### Implementation for User Story 1

- [x] T001 [US1] Create `src/core/path.ts` with exported data-model types (`HandleMode`, `BezierAnchor`, `BezierSubpath`, `EditablePath`, `BezierPath`, `ParsePathResult`, `PathHitResult`, `MoveHandleOptions`, `PathBounds`), `KAPPA` constant, and `formatPathNumber` (2-decimal rounding, trailing-zero stripping, `-0` → `0`)
- [x] T002 [US1] Implement SVG path tokenizer and `parseSvgPath(d: string): ParsePathResult` in `src/core/path.ts` supporting all standard SVG 1.1 commands (`M/m`, `L/l`, `H/h`, `V/v`, `C/c`, `S/s`, `Q/q`, `T/t`, `A/a`, `Z/z`), implicit repeated commands, scientific notation, compact arc flags (`01`), multi-subpath contours, exact quadratic-to-cubic degree elevation, W3C Appendix F.6 elliptical arc-to-cubic conversion (≤ 90° segments, `< 0.001 px` radial error, degenerate `rx === 0 || ry === 0` → `L`), `Z` start-anchor merge, initial `handleMode` inference (`dot <= -0.999`), and non-throwing `{ ok: false, error }` validation for malformed inputs
- [x] T003 [US1] Implement `serializeSvgPath(path: EditablePath): string` in `src/core/path.ts` emitting minimal deterministic absolute `M`, `L`, `C`, and `Z` commands formatted with `formatPathNumber` (using `L` when both segment handles are absent, omitting redundant zero-length closing `L` before `Z`)
- [x] T004 [US1] Implement `primitiveToPathGeometry(geometry: ShapeGeometry): { kind: "path"; d: string }` in `src/core/path.ts` covering `rect` (sharp & rounded with `rx`/`ry` clamped to `[0, width/2]` and `[0, height/2]` using `KAPPA`), `circle`, `ellipse` (4-segment cubic `KAPPA`), `polygon` (including degenerate `< 2` points without `NaN`), `line`, and pass-through for existing `path`
- [x] T005 [US1] Implement immutable bezier editing functions in `src/core/path.ts`: `moveAnchor` (translating `inHandle`/`outHandle` by `(Δx, Δy)`), `moveHandle` (smooth collinearity preserving opposite handle length, `breakSmooth: true` switching to `"corner"`), `insertAnchorOnSegment` (exact de Casteljau cubic subdivision and linear straight-segment split), `deleteAnchor` (blocking deletion on last subpath with `<= 2` anchors; removing a 2-anchor subpath when `subpaths.length > 1`), `setAnchorHandleMode` (synthesizing 25%-chord tangent handles when smoothing a handle-less corner), and `toggleSubpathClosed`
- [x] T006 [US1] Implement `findClosestPointOnPath(path, localPoint, samplesPerSegment = 24): PathHitResult | null` (coarse sampling + local golden-section refinement across open/closed subpaths) and `computePathBounds(path): PathBounds | null` in `src/core/path.ts`

### Tests for User Story 1

- [x] T007 [US1] Create comprehensive pure unit test suite in `tests/unit/path.test.ts` covering `FR-001`–`FR-005` and `SC-002`: all SVG commands (absolute/relative, implicit repeats, scientific notation, compact arc flags, multi-subpath holes), malformed `d` rejection, W3C arc radial error `< 0.001 px`, deterministic 2-decimal serialization (no `-0`), all primitive conversions (including degenerate zero-size primitives), de Casteljau subdivision (`< 0.001 px` curve deviation), smooth/corner handle constraints, `deleteAnchor` minimum-anchor guard, `setAnchorHandleMode`, `toggleSubpathClosed`, `findClosestPointOnPath`, and `computePathBounds`

**Checkpoint**: `npx vitest run tests/unit/path.test.ts` passes 100%; pure core path engine is complete and ready to power both CLI and web editor.

---

## Phase 2: Tree & CLI Patch Authoring (`src/core/tree.ts`, `src/core/patch.ts`, `src/cli/`) — User Story 4 (Priority: P2)

**Goal**: Add shared rig tree shape-creation helpers (`addNode`, `createDefaultShapeNode`), extend `applyRigPatches` with `set-path`, `convert-to-path`, `add-shape`, and `delete-node`, and expose full agent CLI parity via `vstudio patch`.

**Independent Test**: `npx vitest run tests/unit/tree.test.ts tests/unit/patch.test.ts tests/unit/cliArgs.test.ts tests/integration/cliPatch.test.ts tests/integration/cliWorkflow.test.ts` passes 100%, verifying atomic writes, `--dry-run`, `--json`, chaining, exit codes (`0`, `1`, `2`), and `vstudio validate --strict` + `vstudio render` in `< 3s`.

### Tree & Core Patch Implementation

- [x] T008 [P] [US4] Add `ShapeKind`, `AddNodeOptions`, `AddNodeResult`, `CreateDefaultShapeOptions`, `addNode` (parent group validation, duplicate-ID guard across `collectNodeIds`, optional `index`, empty swap-slot `activeVariant` auto-init, optional `activateInSlot`), and `createDefaultShapeNode` (clean defaults & geometry-centered pivot for all 6 kinds) to `src/core/tree.ts`
- [x] T009 [US4] Extend `RigPatchOp` and `applyRigPatches` in `src/core/patch.ts` with `set-path` (`parseSvgPath` validation, verbatim `d` preservation), `convert-to-path` (`primitiveToPathGeometry`, idempotent on `path`, error on `GroupNode`), `add-shape` (handled before `findNodeById` guard, delegates to `addNode`, validates `path` `d`), and `delete-node` (rejects `root`, delegates to `deleteNode` for swap-slot & `clipBy` cleanup) while preserving passthrough metadata and untouched path `d` strings

### CLI Argument Parsing & Command Wiring

- [x] T010 [P] [US4] Extend `RawPatchOp` and `parsePatchArgs` in `src/cli/args.ts` to parse repeatable `--set-path <nodeId>=<d>`, `--convert-to-path <nodeId>`, `--add-shape <parentGroupId>:<kind>:<id>[:<k=v,...>]`, and `--delete-node <nodeId>` with strict `EXIT_USAGE_ERROR` (`2`) checks on malformed flag syntax
- [x] T011 [US4] Update `src/cli/commands/patch.ts` to map the 4 new rig-only ops in `toRigOps` (validating `<kind>` and per-kind geometry/`name` attributes with `EXIT_DOMAIN_ERROR` `1`, constructing `ShapeNode` via `createDefaultShapeNode`) and reject all 4 flags in `toPoseOps` and `toAnimationOps` with `EXIT_USAGE_ERROR` (`2`)
- [x] T012 [P] [US4] Update `SUBCOMMAND_HELP.patch` in `src/cli/index.ts` to document `--set-path`, `--convert-to-path`, `--add-shape`, and `--delete-node` with concise examples

### Tests for User Story 4

- [x] T013 [P] [US4] Extend `tests/unit/tree.test.ts` with unit tests for `addNode` (append/indexed insert, missing/non-group parent, duplicate IDs including nested children, empty vs non-empty swap slots with `activateInSlot`) and `createDefaultShapeNode` (all 6 kinds, custom geometry/pivot/style)
- [x] T014 [P] [US4] Extend `tests/unit/patch.test.ts` with unit tests for `set-path`, `convert-to-path`, `add-shape` (chained with `set-style`/`set-transform`/`set-path`), `delete-node` (root rejection, swap-slot & `clipBy` repair), and passthrough metadata + untouched `d` preservation
- [x] T015 [P] [US4] Extend `tests/unit/cliArgs.test.ts` with parser tests for `--set-path`, `--convert-to-path`, `--add-shape` (with and without `attrs`), `--delete-node`, and malformed usage errors (`EXIT_USAGE_ERROR`)
- [x] T016 [US4] Extend `tests/integration/cliPatch.test.ts` with end-to-end tests covering all 4 new rig flags, chaining, `--dry-run`, `--json`, swap-slot behavior, and negative exit-code matrix (`1` for malformed `d`/duplicate ID/unknown kind/non-group parent/invalid attrs/deleting `root`, `2` for pose/animation files)
- [x] T017 [US4] Extend `tests/integration/cliWorkflow.test.ts` with an end-to-end agent workflow test (`--add-shape` → `--convert-to-path` → `--set-path` → `vstudio validate --strict` → `vstudio render` → `--delete-node`) verifying `< 3s` execution and valid SVG/PNG output

**Checkpoint**: All core tree/patch unit tests and CLI integration tests pass; coding agents have complete shape/path authoring parity via `vstudio patch`.

---

## Phase 3: Visual Editor UI — Direct Bezier Editing (`Edit Path` Tool `A`) — User Story 2 (Priority: P1)

**Goal**: Deliver Rig-mode direct on-canvas bezier anchor and handle editing (`Edit Path` tool `A`) with accurate world↔local matrix inversion, zoom-invariant overlays, exact de Casteljau segment splitting, smooth/corner handle modes, `Alt`/`Shift` modifiers, single-entry Undo/Redo per drag, and strict Pose/Animation isolation.

**Independent Test**: Open `characters/monkeysee` in Rig mode, select a `path` shape inside a rotated/translated parent group, press `A` (or double-click the path), drag an anchor (`Shift` 45° snap) and handle (`Alt` break-smooth, `Shift` 15° snap), click a segment to insert an anchor without altering curvature, double-click an anchor to toggle smooth/corner, press `Delete` on the inserted anchor, verify single-step `Ctrl/Cmd+Z` Undo/Redo, and switch to Pose/Animation mode verifying automatic reset to `move` and zero rig mutations.

### State & UI Implementation for User Story 2

- [x] T018 [US2] Update `src/editor/state/useStudioStore.ts` to extend `CanvasTool` with `"edit-path" | "pen"`, add transient `PathEditSelection` state (cleared on mode/character/selection/tool change), update `setMode` to reset `"edit-path"`/`"pen"` back to `"move"` when leaving Rig mode, and add Rig-mode-guarded `updateNodePathD(nodeId, d, options?: { recordUndo?: boolean })`
- [x] T019 [US2] Update `src/editor/components/CanvasViewport.tsx` to add the Rig-mode **Edit Path (`A`)** toolbar button, double-click on a `path` `ShapeNode` to enter `"edit-path"`, and zoom-invariant `<g className="path-edit-overlay">` rendering all subpath anchors (squares for `corner`, circles for `smooth`) and tangent handle lines/knobs via `applyMatrixToPoint(evaluated.worldMatrix, pt)` with non-blocking banners for malformed `d` or singular `worldMatrix` (`invertMatrix === null`)
- [x] T020 [US2] Implement Edit Path pointer interactions in `src/editor/components/CanvasViewport.tsx`: `edit-anchor` and `edit-handle` drag sessions inverting pointer coordinates via `invertMatrix(worldMatrix)` with single `onPushUndoSnapshot()` per drag, `Alt` break-smooth on handle drag, `Shift` 15° handle angle snap and 45° anchor axis snap, click-on-segment de Casteljau anchor insertion via `findClosestPointOnPath` + `insertAnchorOnSegment`, and double-click anchor to toggle `"smooth"` ↔ `"corner"`
- [x] T021 [P] [US2] Update `src/editor/components/InspectorPanel.tsx` to render Rig-mode **Edit Path** toggle button and selected-anchor controls (`Smooth` / `Corner` toggle, `Delete Anchor` button disabled when last subpath has `<= 2` anchors, and `Open` / `Closed` subpath toggle) for selected `path` `ShapeNode`s
- [x] T022 [US2] Update `src/App.tsx` to wire keyboard shortcuts `A` (Rig-mode Edit Path) and `Delete`/`Backspace` (delete selected anchor in Edit Path, respecting `isTypingTarget` and `Ctrl`/`Cmd`/`Alt` guards) and pass Edit Path state/callbacks between `useStudioStore`, `CanvasViewport`, and `InspectorPanel`
- [x] T023 [P] [US2] Add CSS styles in `src/styles.css` for `.path-edit-overlay` anchor squares/circles, active selection ring, handle tangent lines/knobs, non-blocking warning/error hint banners, and Inspector path action buttons

**Checkpoint**: Direct on-canvas bezier editing (`Edit Path` `A`) works end-to-end on transformed character shapes with single-entry Undo/Redo and strict Rig-mode isolation.

---

## Phase 4: Visual Editor UI — `Pen` (`N`), `+ Shape`, & `Convert to Path` — User Story 3 (Priority: P2)

**Goal**: Enable artists in Rig mode to author brand-new primitive shapes (`+ Shape`), draw custom organic bezier paths from scratch with the **Pen (`N`)** tool, and convert any primitive shape to an editable `path` in one click from the Inspector.

**Independent Test**: In Rig mode, create a `rect` via `+ Shape` under a selected group (verify semantic auto-ID, centered pivot, canvas-centered placement in parent local space, and swap-slot activation), click **Convert to Path** in Inspector and edit its anchors with `A`, then press `N` (Pen), click-drag 3 anchors and close on the first anchor to commit a filled `path` `ShapeNode`, draw a 2-anchor open path and commit with `Enter`, test **Cancel** discard and Pose-mode switch discard, and verify Undo/Redo + `vstudio validate --strict`.

### State & UI Implementation for User Story 3

- [x] T024 [US3] Update `src/editor/state/useStudioStore.ts` to add transient `PenDraftState` (cleared on mode/character switch and tool exit) and Rig-mode-guarded actions: `convertNodeToPath(nodeId)` (via `primitiveToPathGeometry`), `addShapeNode(kind: ShapeKind)` (resolving parent group, canvas center inverted into parent local space via `invertMatrix`, `generateUniqueId(rig.root, \`shape_${kind}\`)`, `createDefaultShapeNode`, `addNode(..., { activateInSlot: true })`), `commitPenPath(parentGroupId, subpath)` (requiring `>= 2` anchors, bounding-box centered pivot via `computePathBounds`, closed=filled / open=stroked style, switching tool to `"edit-path"`), and `deleteNodeById(nodeId)` (root guard, `deleteNode`)
- [x] T025 [US3] Update `src/editor/components/CanvasViewport.tsx` to add the Rig-mode **Pen (`N`)** toolbar button, **+ Shape** popover button (`rect`, `ellipse`, `circle`, `polygon`, `line`, `path`), live world-space Pen curve & rubber-band preview overlay (`pen-drag` session for click corners and click-drag symmetric smooth handles with `Shift` 15° snap, close-ring highlight within `10 / zoom` px on anchor `0` when `>= 2` anchors), and floating Pen HUD bar (**Finish**, **Cancel**, anchor count)
- [x] T026 [P] [US3] Update `src/editor/components/RigTreePanel.tsx` to add the Rig-mode **+ Shape** dropdown popover (`rect`, `ellipse`, `circle`, `polygon`, `line`, `path`) in the Rig Tree header
- [x] T027 [P] [US3] Update `src/editor/components/InspectorPanel.tsx` to display the Rig-mode **Convert to Path** button for any selected non-path primitive `ShapeNode` (`rect`, `circle`, `ellipse`, `polygon`, `line`)
- [x] T028 [US3] Update `src/App.tsx` to wire keyboard shortcuts `N` (Rig-mode Pen) and `Enter`/`Escape` (Pen commit open path when `>= 2` anchors or discard when `< 2`, respecting `isTypingTarget` and `Ctrl`/`Cmd`/`Alt` guards) and connect `addShapeNode`, `convertNodeToPath`, `commitPenPath`, and `penDraft` props to `RigTreePanel`, `CanvasViewport`, and `InspectorPanel`
- [x] T029 [P] [US3] Add CSS styles in `src/styles.css` for the floating Pen HUD bar, Pen close-ring & rubber-band preview strokes, and `+ Shape` popover menu

**Checkpoint**: Artists can create primitives, convert them to paths, edit bezier curves directly on canvas, and draw new paths from scratch with the Pen tool — all in Rig mode with full Undo/Redo and clean `rig.vstudio.json` serialization.

---

## Phase 5: Polish & E2E Verification

**Purpose**: Verify zero regressions, Constitution v1.1.0 compliance, round-trip safety, and full end-to-end build/test/validation gates across all user stories.

- [x] T030 [P] Verify `package.json` has zero new dependencies and run `npm run typecheck` (`tsc --noEmit`) fixing any strict TypeScript errors across `src/` and `tests/`
- [x] T031 Run the full automated test suite (`npm test` / `vitest run`) and production build (`npm run build`), confirming 100% pass rate and zero regressions on all pre-existing tests (`SC-001`–`SC-005`)
- [x] T032 Run `npx tsx src/cli/index.ts validate characters/ --strict` and execute an end-to-end CLI smoke check (`--add-shape`, `--convert-to-path`, `--set-path`, `--delete-node` on a temp copy) verifying untouched `path` `d` strings and passthrough metadata remain intact (`FR-013`)
- [x] T033 Perform a visual E2E verification of the web editor (`Rig` mode: `+ Shape` → `Convert to Path` → `Edit Path` (`A`) drag/insert/smooth/delete/Undo → `Pen` (`N`) closed & open paths → switch to `Pose`/`Animation` verifying auto-reset to `move` and zero rig mutations) and check off all verified items in `specs/005-bezier-path-authoring/checklists/requirements.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Core Path Engine — US1)**: No prerequisites; **BLOCKS** Phase 2 (`patch.ts` uses `parseSvgPath` & `primitiveToPathGeometry`), Phase 3 (`CanvasViewport` & `InspectorPanel` use `src/core/path.ts`), and Phase 4 (`commitPenPath` & `convertNodeToPath` use `src/core/path.ts`).
- **Phase 2 (Tree & CLI Patch — US4)**: Depends on Phase 1 (`T001`–`T006`). `T008` (`src/core/tree.ts` `addNode` & `createDefaultShapeNode`) is also a prerequisite for Phase 4 (`T024`).
- **Phase 3 (Visual Editor: Edit Path — US2)**: Depends on Phase 1 (`T001`–`T006`); can run in parallel with Phase 2 CLI tasks (`T009`–`T017`).
- **Phase 4 (Visual Editor: Pen, + Shape, Convert to Path — US3)**: Depends on Phase 1, `T008` (`src/core/tree.ts`), and Phase 3 (`T018`, `T019`, `T022` in shared UI files).
- **Phase 5 (Polish & E2E Verification)**: Depends on Phases 1–4.

### Parallel Opportunities

- **Within Phase 2**: `T008` (`src/core/tree.ts`), `T010` (`src/cli/args.ts`), and `T012` (`src/cli/index.ts`) touch separate files and can run in parallel; test files `T013`, `T014`, and `T015` can also run in parallel.
- **Across Phases 2 & 3**: Once Phase 1 completes, CLI tasks (`T009`–`T017`) and Edit Path UI tasks (`T018`–`T023`) operate on disjoint files and can proceed concurrently.
- **Within Phases 3 & 4**: `InspectorPanel.tsx` (`T021`/`T027`), `RigTreePanel.tsx` (`T026`), and `styles.css` (`T023`/`T029`) can be edited in parallel with `CanvasViewport.tsx` once store types/actions (`T018`/`T024`) are in place.

---

## Implementation Strategy

### Incremental Delivery Order

1. **MVP Core (`Phase 1`: `T001`–`T007`)**: Deliver & test the pure `src/core/path.ts` engine first so all math, arc precision, de Casteljau subdivision, and 2-decimal serialization are proven before touching CLI or UI.
2. **Agent CLI Parity (`Phase 2`: `T008`–`T017`)**: Land `addNode`/`createDefaultShapeNode` + `vstudio patch` authoring flags + full unit/integration tests.
3. **Direct Canvas Editing (`Phase 3`: `T018`–`T023`)**: Ship `Edit Path` (`A`) with world-space overlays, drag sessions, and Inspector anchor controls.
4. **Shape Creation & Pen Tool (`Phase 4`: `T024`–`T029`)**: Add `Pen` (`N`), `+ Shape`, and `Convert to Path`.
5. **Final Verification (`Phase 5`: `T030`–`T033`)**: Run `typecheck`, `test`, `build`, `validate --strict`, and visual E2E checks.
