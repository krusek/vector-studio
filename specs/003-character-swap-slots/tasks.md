# Tasks: Character Swap Slots (Drawing Substitutions)

**Input**: Design documents from `/specs/003-character-swap-slots/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [data-model.md](./data-model.md), [checklists/requirements.md](./checklists/requirements.md)

**Tests**: Automated Vitest unit and integration tests are explicitly required by the specification (SC-001–SC-005) and Constitution Principle VI.

**Organization**: Tasks are phased cleanly across Core Engine → CLI (`validate`/`inspect`/`patch`/`render`) → Web Editor UI → Bundled Characters (`starter-mascot` & `monkeysee`) → Polish & Verification, tagged with `[US1]`–`[US4]` for story traceability.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (`[US1]`–`[US4]`)
- Exact repository-relative file paths are included in every task description

---

## Phase 1: Pure Core Engine — Types, Schema, Evaluate, Serialize & Tree (`src/core/`) 🎯 MVP

**Goal**: Deliver the foundational, UI-independent swap-slot data model, strict `schemaVersion: "1.0"` backward-compatible validation, deterministic discrete step/hold scene evaluation with precedence & fallback warnings, round-trip-safe serialization, and auto-repairing tree mutations (`US1` & `US2`).

**Independent Test**: Run `npx vitest run tests/unit/schema.test.ts tests/unit/evaluate.test.ts tests/unit/tree.test.ts tests/unit/svgExport.test.ts` and verify 100% pass rate including backward compatibility with existing `schemaVersion: "1.0"` fixtures.

- [x] T001 [US1] Extend core TypeScript contracts in `src/core/types.ts`: add `slot?: boolean` and `activeVariant?: string` to `GroupNode`; introduce `PoseNodeOverride = PartialTransform2D & { variant?: string }` on `PoseDocument.nodes`; add `AnimationProperty`, `ANIMATION_PROPERTIES`, `NumericKeyframe` (`Keyframe` alias), `VariantKeyframe`, and discriminated `AnimationTrack = NumericAnimationTrack | VariantAnimationTrack`; add `resolvedVariant?: string` to `EvaluatedNode` and `EvaluationWarningCode` (`"ORPHANED_NODE" | "INVALID_SLOT_TARGET" | "ORPHANED_VARIANT"`) + `variantId?: string` to `EvaluationWarning` (FR-001, FR-003, FR-004, FR-007)
- [x] T002 [US1] Extend Zod schemas in `src/core/schema.ts` (depends on T001): add optional `slot` and `activeVariant` to `GroupNodeSchema`; enforce in `RigDocumentSchema.superRefine` that `activeVariant` is rejected when `slot !== true` and rejected when it does not match a direct child `id`; add `PoseNodeOverrideSchema` with `.passthrough()`; replace `AnimationTrackSchema` with `z.discriminatedUnion("property", ...)` enforcing numeric `value` for the 6 transform properties and non-empty string `value` for `"variant"` while preserving `.passthrough()` (FR-001, FR-002, FR-003, FR-004)
- [x] T003 [US2] Implement swap-slot evaluation in `src/core/evaluate.ts` (depends on T001, T002): export `evaluateVariantTrack()` with discrete step/hold semantics (`t < first.time` → `first.value`, otherwise latest keyframe with `time <= t`, ignoring any `easing`); narrow `evaluateTrack()` for numeric tracks; update `evaluateScene()` with precedence (animation > pose > rig `activeVariant` > `children[0]?.id`), non-blocking `INVALID_SLOT_TARGET` and `ORPHANED_VARIANT` warnings with fallback, `resolvedVariant` population, and inactive variant subtree suppression (`effectiveVisible: false`, excluded from `drawOrder`, while still honoring an active child's own `visible: false`) (FR-005, FR-006, FR-007)
- [x] T004 [P] [US2] Update round-trip serialization helpers in `src/core/serialize.ts` (depends on T001): update `prunePoseDocument()` to retain `PoseNodeOverride` entries containing only `{ variant: "..." }`; update `pruneAnimationDocument()` to prune empty tracks, sort numeric and variant keyframes by ascending `time`, and strip `easing` from saved `VariantKeyframe`s while preserving unknown passthrough metadata (FR-003, FR-004)
- [x] T005 [P] [US1] Implement swap-slot tree mutation invariants in `src/core/tree.ts` (depends on T001): update `deleteNode()` to reassign `activeVariant` to `nextChildren[Math.min(removedIndex, nextChildren.length - 1)]?.id` (or omit when empty); update `reparentNode()` to preserve `activeVariant` on same-parent moves, repair the old slot via `deleteNode()`, and set `activeVariant = nodeId` only when inserting into an empty slot (`children.length === 0`); update `groupNodes()` and `ungroupNode()` to repair `activeVariant` if affected; export `setGroupSlot(root, nodeId, enabled)` (FR-014)
- [x] T006 [P] [US1] Add unit tests in `tests/unit/schema.test.ts` covering valid/invalid `slot` and `activeVariant` (missing child, grandchild ID, non-slot with `activeVariant`, empty slot with omitted vs set `activeVariant`), `PoseNodeOverride.variant`, discriminated `AnimationTrackSchema` (numeric vs string values), and unknown passthrough metadata preservation
- [x] T007 [P] [US2] Add unit tests in `tests/unit/evaluate.test.ts` covering precedence (animation > pose > rig > first child), discrete step/hold boundaries (before-first, exact-hit, between-keys, after-last, non-step easing ignored, empty track), nested swap slots, `visible: false` active variant, and `INVALID_SLOT_TARGET`/`ORPHANED_VARIANT` warnings + fallback
- [x] T008 [P] [US1] Add unit tests in `tests/unit/tree.test.ts` covering `deleteNode()` activeVariant reassignment (middle, last, only child), `reparentNode()` (out of slot, into empty slot, into non-empty slot with omitted/set `activeVariant`, within same slot), `groupNodes()`/`ungroupNode()` slot repair, and `setGroupSlot()` toggle on/off
- [x] T009 [P] [US1] Add unit tests in `tests/unit/svgExport.test.ts` verifying `exportFrameToSvg()` and `renderWorldPivotOverlay()` render only the active variant subtree and omit inactive variant shapes and inactive variant sub-group pivot crosshairs (FR-006, FR-011)

**Checkpoint**: Pure core engine (`src/core/`) fully supports swap slots, pose/animation variants, deterministic SVG export, and tree mutations with 100% passing unit tests.

---

## Phase 2: `vstudio` CLI Support — `validate`, `inspect`, `patch`, `render` (`src/core/`, `src/cli/`)

**Goal**: Enable autonomous agents to discover swap slots, patch rig/pose/animation variants, validate variant integrity strictly, and visually verify renders via the `vstudio` CLI (`US3`).

**Independent Test**: Run `npx vitest run tests/unit/cliArgs.test.ts tests/unit/inspect.test.ts tests/unit/patch.test.ts tests/integration/cliValidate.test.ts tests/integration/cliInspect.test.ts tests/integration/cliPatch.test.ts tests/integration/cliRender.test.ts`.

- [x] T010 [P] [US3] Extend core inspection builders in `src/core/inspect.ts` (depends on T001): include `slot: true`, resolved `activeVariant`, and `variants` (direct child IDs in order) on `NodeTreeSummary` and `NodeInspectionDetail`; include optional `variant` on `PoseInspectionSummary.nodes`; update `AnimationInspectionSummary.tracks` to support `property: AnimationProperty`, `valueRange: null` for variant tracks, and ordered unique `variants?: string[]` (FR-009)
- [x] T011 [P] [US3] Extend core patch engine in `src/core/patch.ts` (depends on T001, T002, T004): add `{ kind: "set-variant"; nodeId: string; variantId: string }` to `RigPatchOp` (atomic validation: node exists, `slot === true`, `variantId` is direct child) and `PosePatchOp` (upserts `nodes[nodeId].variant`); extend `AnimationPatchOp` `set-keyframe` and `delete-keyframe` to support `property: "variant"` (string `value`, reject non-`step` easing with error, omit `easing` on save, preserve `KEYFRAME_TIME_EPSILON` upsert/delete & passthrough metadata) (FR-010)
- [x] T012 [P] [US3] Add `"EMPTY_SLOT"`, `"INVALID_SLOT_TARGET"`, and `"ORPHANED_VARIANT"` to `DiagnosticCode` in `src/cli/types.ts` (FR-008)
- [x] T013 [P] [US3] Add `{ kind: "set-variant"; nodeId: string; variantId: string }` to `RawPatchOp` and parse repeatable `--set-variant <nodeId>=<variantId>` in `parsePatchArgs()` in `src/cli/args.ts` (throw `EXIT_USAGE_ERROR` = `2` on missing `=` or empty nodeId/variantId) (FR-010)
- [x] T014 [US3] Extend `src/cli/commands/validate.ts` (depends on T002, T012): cache per-rig `Map<string, RigNode>` alongside `nodeIds`; emit `EMPTY_SLOT` warnings for `slot: true` rig groups with 0 children; cross-check pose `variant` overrides and animation `variant` tracks against the resolved rig to emit `INVALID_SLOT_TARGET` and `ORPHANED_VARIANT` warnings (promoted to exit code `1` under `--strict`) (FR-008)
- [x] T015 [P] [US3] Extend `src/cli/commands/inspect.ts` (depends on T010): annotate swap slots in `formatTreeLines()` with `[slot: active=<id> | variants: <id1>, <id2>, ...]` or `[slot: empty]`; include `Slot:` line in `formatHumanNode()`, `variant=<id>` in `formatHumanPose()`, and variant sequence in `formatHumanAnimation()` (FR-009)
- [x] T016 [US3] Wire swap-slot patch flags in `src/cli/commands/patch.ts` (depends on T011, T012, T013): map `--set-variant` to `RigPatchOp` (atomic exit `1` on invalid target/variant) and `PosePatchOp` (rig cross-check emitting `ORPHANED_NODE`, `INVALID_SLOT_TARGET`, `ORPHANED_VARIANT` warnings, failing under `--strict`); map `prop=variant` in `--set-keyframe` (string `value`, reject non-`step` easing with exit `1`) and `--delete-keyframe` with rig cross-check warnings (FR-010)
- [x] T017 [P] [US3] Update `SUBCOMMAND_HELP` text in `src/cli/index.ts` to document `--set-variant <nodeId>=<variantId>`, `prop=variant` keyframes, and swap-slot inspection/validation behavior (FR-008, FR-009, FR-010)
- [x] T018 [P] [US3] Add unit tests for CLI arg parsing and core inspect/patch swap-slot behavior in `tests/unit/cliArgs.test.ts`, `tests/unit/inspect.test.ts`, and `tests/unit/patch.test.ts`
- [x] T019 [P] [US3] Add CLI integration tests covering `vstudio validate` (`EMPTY_SLOT`, `INVALID_SLOT_TARGET`, `ORPHANED_VARIANT`, `--strict`), `vstudio inspect` (human + JSON + `--node`), `vstudio patch` (`--set-variant`, `prop=variant`, `--dry-run`, `--strict`, non-`step` easing exit `1`), and `vstudio render` (single frame, contact sheet, `--show-pivots` excluding inactive variant sub-groups) in `tests/integration/cliValidate.test.ts`, `tests/integration/cliInspect.test.ts`, `tests/integration/cliPatch.test.ts`, and `tests/integration/cliRender.test.ts` (FR-008, FR-009, FR-010, FR-011)

**Checkpoint**: All 4 `vstudio` CLI subcommands (`validate`, `inspect`, `patch`, `render`) support swap slots end-to-end with passing unit and integration tests.

---

## Phase 3: Local Web Editor UI (`src/editor/`, `src/App.tsx`, `src/styles.css`)

**Goal**: Provide intuitive, mode-aware visual controls for swap slots across the Rig Tree, Inspector, Timeline, and Status Banner while maintaining strict round-trip safety (`US4`).

**Independent Test**: Run `npm run typecheck && npm run build`, open a character with swap slots in the web editor, and verify Rig Tree badges/dimming/quick-activate, Inspector mode-aware Active Variant dropdown & Swap Slot toggle (verifying Pose/Animation edits never write `rig.vstudio.json`), and Timeline variant keyframe selection/dropdown/retiming/deletion.

- [x] T020 [US4] Extend `useStudioStore` in `src/editor/state/useStudioStore.ts` (depends on T003, T004, T005): add mode-aware `setSlotVariant(slotId, variantId)` (Rig updates `node.activeVariant`; Pose updates `pose.nodes[slotId].variant`; Animation upserts a `variant` keyframe at `currentTime` with no `easing`), `clearPoseVariant(slotId)`, and Rig-mode `toggleGroupSlot(nodeId, enabled)`; generalize `SelectedKeyframe.property` to `AnimationProperty` and add `setVariantKeyframeValue()` plus retiming/deletion support for `variant` tracks; key warning dismissals by `code` + `source` + `nodeId` + `variantId` (FR-012, FR-013, FR-014, FR-015)
- [x] T021 [P] [US4] Update `RigTreePanel` in `src/editor/components/RigTreePanel.tsx` (depends on T020): display a `Slot` badge and resolved active variant pill on `slot: true` groups; visually dim inactive direct variant children (`is-inactive-variant`); add a quick-activate button on variant child rows invoking `onSetSlotVariant(parent.id, child.id)` while keeping row click for selection/inspection (FR-012)
- [x] T022 [P] [US4] Update `InspectorPanel` in `src/editor/components/InspectorPanel.tsx` (depends on T020): add a **Swap Slot** section when a `GroupNode` is selected with a Rig-mode `Swap Slot` toggle (`onToggleGroupSlot`), a mode-aware **Active Variant** `<select>` listing direct children as `${child.name} (${child.id})`, a Pose-mode "Reset to rig default" button when overridden (`onClearPoseVariant`), and an Animation-mode keyframe status/upsert control at `currentTime` (FR-013)
- [x] T023 [P] [US4] Update `TimelinePanel` in `src/editor/components/TimelinePanel.tsx` (depends on T020): render `nodeId · variant` rows with visually distinct diamond keyframes (`kf-diamond--variant`) and `variant @ t=Xs` tooltips; when a `variant` keyframe is selected, render a variant `<select>` dropdown (resolved from `rig` slot children, with an orphaned fallback option if missing), time input, delete button, and static `Step (hold)` badge instead of numeric easing options (FR-015)
- [x] T024 [P] [US4] Update `StatusBanner` in `src/editor/components/StatusBanner.tsx` (depends on T001): display distinct human-readable titles and collision-free dismiss keys (`code:source:nodeId:variantId`) for `ORPHANED_NODE`, `INVALID_SLOT_TARGET`, and `ORPHANED_VARIANT` warnings (FR-007)
- [x] T025 [US4] Wire new store callbacks (`setSlotVariant`, `clearPoseVariant`, `toggleGroupSlot`, `setVariantKeyframeValue`) and `rig`/`evaluation` props in `src/App.tsx` to `RigTreePanel`, `InspectorPanel`, `TimelinePanel`, and `StatusBanner` (depends on T020–T024)
- [x] T026 [P] [US4] Add CSS styles in `src/styles.css` for `.slot-badge`, `.slot-active-pill`, `.is-inactive-variant` row dimming, variant quick-activate buttons, `.kf-diamond--variant` emerald/teal keyframe diamonds, and the `Step (hold)` timing pill (FR-012, FR-015)

**Checkpoint**: Web editor cleanly displays, switches, and keyframes swap slots across Rig, Pose, and Animation modes with zero TypeScript or Vite build errors.

---

## Phase 4: Bundled Character Upgrades (`characters/`)

**Goal**: Upgrade both bundled mascots (`starter-mascot` and `monkeysee`) with expressive `eyes` and `mouth` swap slots and updated showcase animations while preserving 100% compatibility with all existing poses, animations, and tests (`US4`).

**Independent Test**: Run `npm run vstudio -- validate characters/ --strict`, `npm run vstudio -- inspect characters/starter-mascot`, and `npm run vstudio -- inspect characters/monkeysee` and verify exit code `0`, zero warnings, and all `eyes`/`mouth` slots and variants displayed.

- [x] T027 [P] [US4] Upgrade Pip the Bot in `characters/starter-mascot/rig.vstudio.json` (depends on T002): add `eyes` swap slot (`activeVariant: "eyes_neutral"`, children `eyes_neutral` preserving existing `left_eye`/`left_eye_spark`/`right_eye`/`right_eye_spark`, `eyes_happy`, `eyes_blink`, `eyes_wide`) and `mouth` swap slot (`activeVariant: "mouth_smile"`, children `mouth_smile` preserving existing `mouth_smile` shape, `mouth_open`, `mouth_o`) per `data-model.md` §6.1 (FR-016)
- [x] T028 [US4] Update `characters/starter-mascot/animations/wave.anim.json` (depends on T027): add `eyes` (`0.0s → eyes_neutral`, `0.35s → eyes_happy`, `0.85s → eyes_blink`, `0.98s → eyes_happy`, `1.45s → eyes_neutral`) and `mouth` (`0.0s → mouth_smile`, `0.35s → mouth_open`, `1.4s → mouth_smile`) `variant` tracks (FR-016)
- [x] T029 [P] [US4] Upgrade MonkeySee in `characters/monkeysee/rig.vstudio.json` (depends on T002): add `eyes` swap slot (`activeVariant: "eyes_neutral"`, children `eyes_neutral` preserving existing `left_eye`/`right_eye` groups, `eyes_blink`, `eyes_happy`) and `mouth` swap slot (`activeVariant: "mouth_smile"`, children `mouth_smile` preserving existing `head_smile` shape, `mouth_open`, `mouth_excited`) per `data-model.md` §6.2 (FR-016)
- [x] T030 [US4] Update `characters/monkeysee/animations/jump-cheer.anim.json` (depends on T029): add `eyes` (`0.0s → eyes_neutral`, `0.2s → eyes_blink`, `0.32s → eyes_happy`, `1.18s → eyes_neutral`) and `mouth` (`0.0s → mouth_smile`, `0.32s → mouth_open`, `0.55s → mouth_excited`, `1.15s → mouth_open`, `1.35s → mouth_smile`) `variant` tracks (FR-016)

**Checkpoint**: Both bundled characters validate with zero errors and zero warnings under `--strict` and showcase expressive drawing substitutions out of the box.

---

## Phase 5: Polish & End-to-End Verification

**Goal**: Verify the complete autonomous agent workflow, full test suite, typechecking, production build, and requirements checklist (`SC-001`–`SC-006`).

- [x] T031 [US3] Add end-to-end agent workflow integration test in `tests/integration/cliWorkflow.test.ts` (depends on T014–T016, T027–T030): exercise `vstudio inspect` → `vstudio patch --set-keyframe ... prop=variant` → `vstudio validate --strict` → `vstudio render --contact-sheet` on a temp copy of `starter-mascot` and verify completion < 3s and expected rendered output (SC-005)
- [x] T032 Run full verification suite (`npm run typecheck`, `npm test`, `npm run build`, `npm run vstudio -- validate characters/ --strict`, `npm run vstudio -- inspect characters/starter-mascot`, `npm run vstudio -- inspect characters/monkeysee`) and mark completed items in `specs/003-character-swap-slots/checklists/requirements.md` (SC-001–SC-006)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Core Engine — `T001`–`T009`)**: No external dependencies — start immediately. `T001` → `T002` → `T003` form the core spine; `T004`, `T005`, and `T006`–`T009` can parallelize once their direct prerequisites land.
- **Phase 2 (`vstudio` CLI — `T010`–`T019`)**: Depends on Phase 1 (`T001`–`T004`). `T010`, `T011`, `T012`, `T013`, `T015`, `T017` can run in parallel across separate files.
- **Phase 3 (Web Editor UI — `T020`–`T026`)**: Depends on Phase 1 (`T001`–`T005`). Can run in parallel with Phase 2. Inside Phase 3, `T020` (`useStudioStore.ts`) precedes `T021`–`T023` and `T025`; `T021`, `T022`, `T023`, `T024`, `T026` can run in parallel.
- **Phase 4 (Bundled Characters — `T027`–`T030`)**: Depends on Phase 1 (`T002`) for schema validation. `T027`/`T028` (Pip the Bot) and `T029`/`T030` (MonkeySee) are completely independent and can run in parallel.
- **Phase 5 (Polish & Verification — `T031`–`T032`)**: Depends on Phases 1–4.

### Parallel Opportunities

- After `T002` completes, **Phase 2 (CLI)**, **Phase 3 (Web Editor UI)**, and **Phase 4 (Bundled Characters)** can progress concurrently with zero file conflicts.
- Within Phase 1: `T004` (`serialize.ts`) and `T005` (`tree.ts`) run in parallel; unit tests `T006`–`T009` run in parallel.
- Within Phase 2: `T010` (`core/inspect.ts`), `T011` (`core/patch.ts`), `T012` (`cli/types.ts`), and `T013` (`cli/args.ts`) run in parallel.
- Within Phase 3: `T021` (`RigTreePanel.tsx`), `T022` (`InspectorPanel.tsx`), `T023` (`TimelinePanel.tsx`), `T024` (`StatusBanner.tsx`), and `T026` (`styles.css`) run in parallel after `T020`.
- Within Phase 4: `T027` + `T028` (`starter-mascot`) and `T029` + `T030` (`monkeysee`) run in parallel.

### Requirement Coverage Matrix

| Requirement | Covered By Tasks |
|---|---|
| FR-001 (`GroupNode` slot fields) | T001, T002, T006 |
| FR-002 (`RigDocumentSchema` validation) | T002, T006 |
| FR-003 (`PoseDocument` variant override & pruning) | T001, T002, T004, T006 |
| FR-004 (`AnimationTrack` discriminated union) | T001, T002, T004, T006 |
| FR-005 (Evaluation precedence & step/hold) | T003, T007 |
| FR-006 (Inactive subtree suppression & `drawOrder`) | T003, T007, T009 |
| FR-007 (Evaluation warnings & fallback) | T001, T003, T007, T024 |
| FR-008 (`vstudio validate`) | T012, T014, T017, T019 |
| FR-009 (`vstudio inspect`) | T010, T015, T017, T018, T019 |
| FR-010 (`vstudio patch`) | T011, T013, T016, T017, T018, T019 |
| FR-011 (`vstudio render`) | T003, T009, T019, T031 |
| FR-012 (Editor Rig Tree) | T020, T021, T025, T026 |
| FR-013 (Editor Inspector) | T020, T022, T025 |
| FR-014 (Rig-mode tree mutation invariants) | T005, T008, T020 |
| FR-015 (Editor Timeline) | T020, T023, T025, T026 |
| FR-016 (Bundled characters) | T027, T028, T029, T030, T032 |
