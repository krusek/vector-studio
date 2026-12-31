# Tasks: Core Rig & Keyframe Editor (v1)

**Input**: Design documents from `/specs/001-core-rig-editor/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [data-model.md](./data-model.md)

**Tests**: Automated Vitest unit and integration tests are REQUIRED per Constitution Principle VI (Deterministic Evaluation & Testability) and [plan.md](./plan.md).

**Organization**: Tasks are grouped by phase and user story (`US1`–`US4`) so each story can be implemented and validated independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: User story traceability label (`[US1]`, `[US2]`, `[US3]`, `[US4]`)
- Exact repository-relative file paths are included in every task description.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Initialize the TypeScript, Vite, React, Zod, and Vitest workspace and directory structure.

- [x] T001 Initialize Node/TypeScript/Vite/React/Vitest configuration (`package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`) with React 19, Vite 6, Zod 3, Lucide React, TypeScript 5 strict mode, and npm scripts (`dev`, `build`, `test`, `typecheck`)
- [x] T002 [P] Create application shell entrypoints and dark studio theme styles in `src/main.tsx`, `src/App.tsx`, and `src/styles.css`
- [x] T003 [P] Create source, server, starter-character, and test directory scaffolding (`src/core/`, `src/editor/state/`, `src/editor/components/`, `server/`, `characters/starter-mascot/`, `tests/unit/`, `tests/integration/`)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Pure core types, Zod schemas, 2D pivot matrix math, deterministic JSON serialization, and the local file-sync REST + SSE bridge required by all user stories.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [x] T004 Define core TypeScript types (`Point2D`, `Transform2D`, `Style`, `ShapeGeometry`, `GroupNode`, `ShapeNode`, `RigNode`, `RigFile`, `PoseFile`, `AnimationFile`, `AnimationTrack`, `Keyframe`, `EasingType`, `EvaluatedNode`, `ValidationIssue`) in `src/core/types.ts` (FR-001)
- [x] T005 [P] Implement Zod schemas for `rig.vstudio.json`, `*.pose.json`, and `*.anim.json` with `.passthrough()` metadata preservation, tree-wide unique `nodeId` validation, `root.type === "group"` invariant, and friendly path-formatted error messages in `src/core/schema.ts` (FR-001, FR-008)
- [x] T006 [P] Implement pure 2D affine matrix math, local pivot transform composition (`Translate(x,y)·Translate(p)·Rotate(deg)·Scale(sx,sy)·Translate(-p)`), parent-to-child world matrix propagation, inverse transforms, and pivot-move `(x, y)` compensation in `src/core/math.ts` (FR-003)
- [x] T007 [P] Implement deterministic 2-space JSON serialization (with trailing newline and preservation of unknown metadata keys) in `src/core/serialize.ts` (FR-001, Constitution II)
- [x] T008 [P] Write unit tests for rig/pose/animation Zod schemas (all 6 shape primitives, duplicate node IDs, malformed JSON, passthrough metadata) and deterministic round-trip serialization in `tests/unit/schema.test.ts`
- [x] T009 [P] Write unit tests for 2D affine matrix multiplication, nested pivot rotation/scale propagation, inverse transforms, and pivot-move visual stationarity compensation in `tests/unit/math.test.ts`
- [x] T010 Implement Vite file-sync plugin (`GET /api/characters`, `GET /api/file`, atomic `PUT /api/file` with self-write content-hash tracking, `POST /api/file` with 409 conflict guard, `GET /api/events` SSE `fs.watch` stream, and strict `characters/` path-traversal rejection returning 400) in `server/fileSyncPlugin.ts` and register it in `vite.config.ts` (FR-002)
- [x] T011 Write integration tests for the file-sync REST + SSE API (character discovery, read/write/create, atomic save, self-write hash suppression, path-traversal 400 rejection, 404/409 responses, and external-edit SSE events) in `tests/integration/fileSync.test.ts` (FR-002)
- [x] T012 Implement browser file-sync API client (typed REST helpers and SSE `EventSource` listener) in `src/editor/api.ts` (FR-002)

**Checkpoint**: Pure core contracts, math, serialization, and local file-sync bridge are tested and ready; user story implementation can proceed.

---

## Phase 3: User Story 1 - Open, Inspect, and Tweak an Agent-Created Character Rig (Priority: P1) 🎯 MVP

**Goal**: Open a character's `rig.vstudio.json`, render all groups and shapes accurately in draw order, select and edit transforms/styles/visibility on canvas or inspector, save cleanly back to disk, and hot-reload on external edits without losing viewport state or silently overwriting unsaved work.

**Independent Test**: Load a `rig.vstudio.json`, select a shape, change its position/rotation/scale/fill/stroke/opacity, save to disk, verify clean minimal JSON diff with semantic IDs preserved, then modify a fill color externally on disk and verify the canvas updates automatically within 500ms.

### Implementation for User Story 1

- [x] T013 [US1] Implement base rest-pose scene evaluator (depth-first draw order, world matrices, effective opacity, visibility propagation) in `src/core/evaluate.ts` (FR-003)
- [x] T014 [US1] Implement studio state store (`useStudioStore`) managing character discovery, active rig loading, selection, viewport pan/zoom, Rig-mode edits, undo/redo history stack, dirty tracking, atomic save to `rig.vstudio.json`, non-destructive validation error state (keeping last valid scene visible), and external SSE hot-reload with unsaved-conflict detection in `src/editor/state/useStudioStore.ts` (FR-002, FR-004, FR-005, FR-008)
- [x] T015 [P] [US1] Build `StatusBanner.tsx` for non-destructive validation error banners (filename + path/message), broken-reference error alerts, orphaned-node warnings, and external-change conflict prompt (Reload from disk vs Keep/Save local edits) in `src/editor/components/StatusBanner.tsx` (FR-008)
- [x] T016 [P] [US1] Build `TopBar.tsx` with character switcher, active mode/file indicator shell, Save button (dirty dot + `Ctrl/Cmd+S`), Undo/Redo controls (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`), and Export SVG button slot in `src/editor/components/TopBar.tsx` (FR-004, FR-005)
- [x] T017 [P] [US1] Build `CanvasViewport.tsx` SVG renderer supporting all 6 shape primitives (`path`, `rect`, `circle`, `ellipse`, `polygon`, `line`), styling (`fill`, `stroke`, `strokeWidth`, `strokeLinecap`, `strokeLinejoin`), pan/zoom controls (wheel zoom, pan drag, reset/fit view), click-to-select, and direct-manipulation move/rotate/scale gizmos in `src/editor/components/CanvasViewport.tsx` (FR-003, FR-004)
- [x] T018 [P] [US1] Build `InspectorPanel.tsx` for viewing and editing semantic `name`, `id` display, `visible` toggle, `transform` (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`), `pivot` (`x`, `y`), and shape `style` (`fill`, `stroke`, `strokeWidth`, `strokeLinecap`, `strokeLinejoin`) in `src/editor/components/InspectorPanel.tsx` (FR-005)
- [x] T019 [US1] Assemble the studio shell (`TopBar`, `CanvasViewport`, `InspectorPanel`, `StatusBanner`, keyboard shortcuts) wired to `useStudioStore` in `src/App.tsx` (FR-002–FR-005)

**Checkpoint**: User Story 1 (MVP) is complete—users can open, inspect, tweak, save, and live-reload `rig.vstudio.json` files.

---

## Phase 4: User Story 2 - Hierarchical Groups with Explicit Joint Pivots (Priority: P1)

**Goal**: Support full skeletal rig hierarchy operations (group, ungroup, reparent with cycle prevention, draw-order reorder) and interactive pivot-edit mode so joints can be placed accurately without shifting rendered artwork.

**Independent Test**: Load a 3-part limb (`upper_arm` → `forearm` → `hand`), place pivots at shoulder and elbow in pivot-edit mode without shifting geometry, rotate `upper_arm` by 30° and verify descendants orbit together, then reparent/group/ungroup nodes and verify cycle attempts are blocked.

### Implementation for User Story 2

- [x] T020 [US2] Implement pure hierarchy tree operations (`findNode`, `findParent`, `isDescendant` cycle guard, `reparentNode` preserving world placement, `groupNodes`, `ungroupNode`, `reorderNode`, and `moveNodePivot` with position compensation) in `src/core/tree.ts` (FR-006)
- [x] T021 [P] [US2] Write unit tests for node lookup, circular-reparent prevention, group/ungroup transform consistency, draw-order reordering, and compensated pivot repositioning in `tests/unit/tree.test.ts` (FR-006)
- [x] T022 [US2] Add hierarchy mutations (group, ungroup, reparent, reorder, and pivot-edit mode + compensated pivot dragging) with undo/redo integration in `src/editor/state/useStudioStore.ts` (FR-004, FR-006)
- [x] T023 [P] [US2] Build `RigTreePanel.tsx` displaying the collapsible parent–child rig hierarchy, visibility toggles, selection sync, Group/Ungroup buttons, draw-order reorder controls, and drag-and-drop reparenting with cycle prevention in `src/editor/components/RigTreePanel.tsx` (FR-004, FR-006)
- [x] T024 [US2] Add joint pivot marker visualization, interactive pivot-edit drag handle (keeping rendered artwork stationary via compensation), and pivot-centered rotation gizmo in `src/editor/components/CanvasViewport.tsx` (FR-004, Constitution III)
- [x] T025 [US2] Mount `RigTreePanel` in the left dock and add the Pivot Edit mode toggle in `src/App.tsx` and `src/editor/components/TopBar.tsx` (FR-004, FR-006)

**Checkpoint**: User Stories 1 and 2 are complete—full FK skeletal rigging with hierarchical groups, draw-order control, and joint pivots works end-to-end.

---

## Phase 5: User Story 3 - Separate Animation & Pose Files on Top of a Rig (Priority: P2)

**Goal**: Load, create, edit, and save standalone `.pose.json` and `.anim.json` files referencing `rig.vstudio.json`, with timeline playback, scrubbing, easing interpolation, keyframe CRUD, strict mode isolation, broken-rig/orphaned-node diagnostics, and dual-file live reload.

**Independent Test**: Open `animations/wave.anim.json`, play and scrub the timeline, pause at `0.5s`, rotate a limb to update/create a keyframe, drag a keyframe to `0.6s`, change its easing, save, and confirm only `animations/wave.anim.json` changed on disk while `rig.vstudio.json` stayed untouched; edit `rig.vstudio.json` externally and confirm the combined animated view updates live.

### Implementation for User Story 3

- [x] T026 [US3] Extend `src/core/evaluate.ts` to composite absolute local `PoseFile` overrides and evaluate `AnimationFile` tracks at timestamp `t` (sorted keyframes, strict numerical interpolation including negative and >360° angles, before-first/after-last clamping, all 5 easings: `linear`, `easeIn`, `easeOut`, `easeInOut`, `step`, and orphaned `nodeId` warning reporting) (FR-001, FR-003, FR-007)
- [x] T027 [P] [US3] Write unit tests for pose compositing, animation interpolation across all 5 easings, boundary clamping, numerical angle interpolation across 0°/360° and negative values, and orphaned `nodeId` warning collection in `tests/unit/evaluate.test.ts` (FR-003, FR-007)
- [x] T028 [US3] Extend `src/editor/state/useStudioStore.ts` with **Rig | Pose | Animation** mode switching, pose/animation loading and creation (`POST /api/file`), strict save isolation (Pose/Animation edits never mutate or dirty `rig.vstudio.json`), broken `rig` path validation, keyframe insert/update/move/delete/easing mutations, playback/loop/scrub state, and dual hot-reload when either `rig.vstudio.json` or the active `.pose.json`/`.anim.json` changes on disk (FR-002, FR-005, FR-007, FR-008)
- [x] T029 [P] [US3] Build `TimelinePanel.tsx` with Play/Pause/Loop controls, timestamp & frame indicator, interactive scrubber, duration/fps controls, per-node/property tracks, keyframe creation/selection/drag-retime/deletion, and easing picker (`linear`, `easeIn`, `easeOut`, `easeInOut`, `step`) in `src/editor/components/TimelinePanel.tsx` (FR-007)
- [x] T030 [US3] Update `src/editor/components/TopBar.tsx` and `src/editor/components/InspectorPanel.tsx` with explicit **Rig | Pose | Animation** mode indicator, pose/animation file switcher + "+ New Pose" / "+ New Animation" actions, and mode-aware inspector controls (highlighting overridden/keyframed properties and guiding rig-only art/structure edits to Rig mode) (FR-005, FR-007)
- [x] T031 [US3] Mount `TimelinePanel` in the bottom dock (active in Animation mode) and wire the `requestAnimationFrame` playback loop in `src/App.tsx` (FR-007)

**Checkpoint**: User Stories 1, 2, and 3 are complete—modular rig/pose/animation authoring, playback, and dual hot-reload work cleanly.

---

## Phase 6: User Story 4 - Starter Mascot Folder & Standard SVG Export (Priority: P3)

**Goal**: Provide a bundled, idiomatic starter mascot ("Pip the Bot") ready on first launch and standalone `.svg` export matching the rendered canvas 1:1 for any rest pose, saved pose, or animation timestamp.

**Independent Test**: Launch Vector Studio fresh, verify `characters/starter-mascot/` loads automatically with its rig, `wave-high.pose.json`, `wave.anim.json`, and `idle.anim.json`; scrub `wave.anim.json` to a mid-wave frame, click Export SVG, and verify the downloaded `.svg` renders identically in a browser.

### Implementation for User Story 4

- [x] T032 [P] [US4] Author the bundled starter mascot rig ("Pip the Bot") with semantic IDs, expressive body/head/face/antenna/limbs hierarchy, explicit joint pivots, and rounded joint caps in `characters/starter-mascot/rig.vstudio.json` (FR-009)
- [x] T033 [P] [US4] Author the starter mascot sample pose (`characters/starter-mascot/poses/wave-high.pose.json`) and sample animations (`characters/starter-mascot/animations/wave.anim.json`, `characters/starter-mascot/animations/idle.anim.json`) referencing `../rig.vstudio.json` (FR-009)
- [x] T034 [P] [US4] Implement standalone `.svg` exporter using `src/core/evaluate.ts` (emitting valid `<svg>` with `viewBox`, background rect, exact evaluated transforms, opacity, visibility filtering, and all 6 primitives) in `src/core/svgExport.ts` (FR-009)
- [x] T035 [P] [US4] Write unit tests for `svgExport.ts` (rest pose, pose override, animation timestamp, hidden nodes, all 6 shape primitives) and schema validation of the bundled `characters/starter-mascot/` files in `tests/unit/svgExport.test.ts` (FR-009)
- [x] T036 [US4] Wire automatic default loading of `characters/starter-mascot/` on fresh launch and connect the "Export SVG" button in `src/editor/components/TopBar.tsx` and `src/App.tsx` to export and download the current posed `.svg` frame (FR-009)

**Checkpoint**: All 4 user stories are independently functional and testable.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Verify all edge cases, run full typecheck/test/build gates, and document agent + human usage.

- [x] T037 [P] Verify all 6 spec edge cases (malformed JSON banner, broken `rig` path alert, unsaved external-edit conflict prompt, orphaned `nodeId` warning, circular reparenting guard, numerical angle interpolation) and run `npm run typecheck`, `npm test`, and `npm run build` with zero errors
- [x] T038 [P] Update `README.md` with local quickstart (`npm install`, `npm run dev`, `npm test`), `characters/<name>/` modular file layout, and schema reference links

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — start immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1 — **BLOCKS** all user stories.
- **Phase 3 (US1 — MVP)**: Depends on Phase 2.
- **Phase 4 (US2 — Hierarchy & Pivots)**: Depends on Phase 2; integrates cleanly with US1 components (`useStudioStore`, `CanvasViewport`, `App`).
- **Phase 5 (US3 — Animations & Poses)**: Depends on Phase 2 and US1 (`evaluate.ts`, `useStudioStore`, `TopBar`, `InspectorPanel`).
- **Phase 6 (US4 — Starter Mascot & SVG Export)**: Pure assets & exporter (`T032`–`T035`) can run right after Phase 2/US1; UI wiring (`T036`) integrates into `TopBar`/`App`.
- **Phase 7 (Polish)**: Depends on all user stories being complete.

### Parallel Opportunities

- Within **Phase 2**: `T005`, `T006`, `T007` can run in parallel after `T004`; `T008` and `T009` can run in parallel with `T010`.
- Within **Phase 3 (US1)**: `T015`, `T016`, `T017`, `T018` can all run in parallel after `T014`.
- Within **Phase 4 (US2)**: `T021` and `T023` can run in parallel with `T022`/`T024`.
- Within **Phase 5 (US3)**: `T027` and `T029` can run in parallel with `T028`.
- Within **Phase 6 (US4)**: `T032`, `T033`, `T034`, `T035` can all run in parallel.
- Within **Phase 7 (Polish)**: `T037` and `T038` can run in parallel.
