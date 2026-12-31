---

description: "Executable task list for Feature 004: Dynamic Draw Order (Z-Nudging) & Clipping/Masking"
---

# Tasks: Dynamic Draw Order (Z-Nudging) & Clipping/Masking

**Input**: Design documents from `specs/004-z-nudging-and-clipping/`
**Prerequisites**: [spec.md](./spec.md), [plan.md](./plan.md), [data-model.md](./data-model.md), [checklists/requirements.md](./checklists/requirements.md)

**Tests**: Unit and integration tests are explicitly required by `spec.md` (`SC-001`–`SC-006`) and Constitution Principle VI (Deterministic Evaluation & Testability).

**Organization**: Tasks are phased cleanly across architectural layers (**Core Engine → CLI Support → Web Editor UI → MonkeySee Character Demos → Polish & E2E Verification**) and tagged with `[US1]`–`[US4]` for full traceability back to `spec.md`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no unresolved dependencies)
- **[Story]**: User Story mapping (`[US1]` = Z-Nudging, `[US2]` = Clipping/Cutters, `[US3]` = CLI Support, `[US4]` = Visual Editor UI & MonkeySee Demos)
- All paths are repository-relative from the root of `vector-studio`.

---

## Phase 1: Core Engine (`src/core/`)

**Purpose**: Pure, UI-independent types, Zod schemas, scene evaluation, SVG `<defs><clipPath>` rendering, contact-sheet ID scoping, safe tree mutations, and core inspect/patch logic shared by both `vstudio` CLI and the React web editor (Constitution Principle VI).

**Checkpoint Goal**: `evaluateScene`, `exportFrameToSvg`, `composeContactSheetSvg`, `tree`, `inspect`, and `patch` implement 100% of `FR-001`–`FR-008`, `FR-016`, and all edge cases with passing Vitest unit suites.

- [x] T001 [US1] [US2] Extend core types in `src/core/types.ts`: add optional `zIndex?: number` to `Transform2D` and `"zIndex"` to `TRANSFORM_PROPERTIES` (leaving `DEFAULT_TRANSFORM` unchanged); add optional `clipBy?: string` to `BaseRigNode`; add `ResolvedClipMask` interface; extend `EvaluatedNode` with `inActiveBranch: boolean`, `sortedChildIds?: string[]`, and `resolvedClip?: ResolvedClipMask`; add `"INACTIVE_CLIP_TARGET"` to `EvaluationWarningCode` and optional `clipTargetId?: string` to `EvaluationWarning` (`FR-001`, `FR-003`, `FR-005`).
- [x] T002 [US1] [US2] Extend Zod schemas and validation in `src/core/schema.ts` (depends on T001): add `zIndex: finiteNumber.optional()` to `Transform2DSchema` and `PartialTransform2DSchema`; add `"zIndex"` to `TransformPropertySchema`, `AnimationPropertySchema`, and `AnimationTrackSchema` (`makeNumericTrackSchema("zIndex")`); add `clipBy: z.string().min(1, ...).optional()` to `BaseNodeFields`; extend `RigDocumentSchema.superRefine` with a two-pass check rejecting self-clip (`[CLIP_CYCLE]`), missing or non-`ShapeNode` targets (`[INVALID_CLIP_TARGET]`), and descendant-clip cycles (`[CLIP_CYCLE]`) (`FR-001`, `FR-003`, `FR-004`).
- [x] T003 [US1] [US2] Update scene evaluation in `src/core/evaluate.ts` (depends on T001, T002): resolve `effectiveZIndex = patch?.zIndex ?? node.transform.zIndex ?? 0`; stably sort each `GroupNode`'s direct children by ascending `(effectiveZIndex, originalChildIndex)` into `EvaluatedNode.sortedChildIds` and traverse in sorted order so `EvaluationResult.drawOrder` matches Z-order; track `inActiveBranch` and compute `worldMatrix` for all nodes including `visible: false` pure cutters; run Pass 2 clip resolution computing $M_{\text{clip}} = W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$ into `EvaluatedNode.resolvedClip` (safely omitting on singular parent matrix or inactive target, and emitting deduplicated `INACTIVE_CLIP_TARGET` warnings when an active visible node targets an inactive swap-slot branch) (`FR-002`, `FR-005`).
- [x] T004 [US1] [US2] Update SVG export in `src/core/svgExport.ts` (depends on T003): add optional `idPrefix?: string` to `SvgExportOptions`; export `sanitizeSvgId` and `buildClipPathId(nodeId, clipShapeId, idPrefix)`; render `GroupNode` children in `evaluated.sortedChildIds` order; collect `<clipPath id="..." clipPathUnits="userSpaceOnUse">` entries into `<defs>` containing only the clip shape's pure geometry element (no `id`, `fill`, `stroke`, `opacity`) transformed by `matrixToSvg(resolvedClip.matrix)` and wrap each clipped node in `<g clip-path="url(#...)">` (`FR-006`, `FR-007`, `FR-008`).
- [x] T005 [P] [US2] Update contact-sheet SVG composition in `src/core/contactSheet.ts` (depends on T004): pass unique per-tile `idPrefix: \`tile-${tile.index}-\`` into `renderFrameInnerSvg` so multi-frame contact sheets never have `<clipPath>` XML ID collisions (`FR-007`).
- [x] T006 [P] [US2] Implement safe clip-reference mutations in `src/core/tree.ts` (depends on T001): add `sanitizeClipReferences(root: GroupNode): GroupNode` and invoke it at the end of `deleteNode` and `reparentNode`; add `setNodeClipBy(root, nodeId, clipShapeId)` and `listValidClipTargets(root, nodeId)` helpers (`FR-016`).
- [x] T007 [P] [US1] [US2] Update core inspection models in `src/core/inspect.ts` (depends on T001): add `zIndex?: number` to `CompactTransform` (emit when non-zero on rigs or defined on poses); add `clipBy?: string` to `NodeTreeSummary` and `NodeInspectionDetail`; include `transform.zIndex` on `NodeInspectionDetail` when non-zero or set (`FR-010`).
- [x] T008 [P] [US1] [US2] Update core patching engine in `src/core/patch.ts` (depends on T002, T006): add `{ kind: "set-clip"; nodeId: string; clipBy: string | null }` to `RigPatchOp` and implement atomic validation in `applyRigPatches` (clearing `clipBy` when `null`, rejecting missing node, missing/non-shape target, or self/descendant cycle); verify `zIndex` works seamlessly through `set-transform` (rig & pose) and `set-keyframe` / `delete-keyframe` (animation) while preserving passthrough metadata (`FR-011`).
- [x] T009 [P] [US1] [US2] Add unit tests for `zIndex` and `clipBy` schema validation in `tests/unit/schema.test.ts` (depends on T002): cover finite vs non-finite `zIndex` (`NaN`, `Infinity`, `-Infinity`), `zIndex` animation track schema, valid `clipBy`, `INVALID_CLIP_TARGET` (missing ID, `GroupNode` target), `CLIP_CYCLE` (self-clip, direct child, deeply nested descendant), `schemaVersion: "1.0"` backward compatibility, and passthrough metadata preservation (`SC-001`, `SC-002`).
- [x] T010 [P] [US1] [US2] Add unit tests for evaluation in `tests/unit/evaluate.test.ts` (depends on T003): cover stable sibling `zIndex` sorting, tie preservation, negative/positive values, pose overrides, animation `"step"` and `"linear"` easing, sibling-scoped stacking isolation, swap-slot `zIndex` interaction, `visible: false` pure cutter `worldMatrix` & `resolvedClip`, `INACTIVE_CLIP_TARGET` warning on inactive swap-slot target, and singular parent matrix (`scaleX: 0` / `scaleY: 0`) omitting `resolvedClip` without `NaN` (`SC-002`).
- [x] T011 [P] [US1] [US2] Add unit tests for SVG export in `tests/unit/svgExport.test.ts` (depends on T004): cover Z-sorted SVG element order, `<defs><clipPath clipPathUnits="userSpaceOnUse">` emission, $W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$ math for sibling, cross-branch, and animated clip shapes, nested `clipBy` (ancestor + descendant), chained `clipBy` (`A -> B -> C` non-recursive), `visible: false` cutter (clipped without painting cutter), `visible: true` dual-purpose clip shape, singular parent matrix safety, and `idPrefix` scoping (`SC-002`).
- [x] T012 [P] [US2] Add unit tests for contact-sheet `<clipPath>` ID isolation in `tests/unit/contactSheet.test.ts` (depends on T005): verify multi-tile `composeContactSheetSvg` emits unique `tile-0-vstudio-clip-...`, `tile-1-vstudio-clip-...` IDs with zero duplicate `id="..."` attributes across the combined SVG document (`SC-002`, `SC-004`).
- [x] T013 [P] [US2] Add unit tests for safe tree mutations in `tests/unit/tree.test.ts` (depends on T006): cover `deleteNode` clearing `clipBy` when deleting a clip shape or an ancestor group containing it, `reparentNode` clearing `clipBy` when reparenting would create a cycle, `setNodeClipBy` set/clear/reject cases, and `listValidClipTargets` excluding self and descendants (`FR-016`, `SC-002`).
- [x] T014 [P] [US1] [US2] Add unit tests for core inspect & patch in `tests/unit/inspect.test.ts` and `tests/unit/patch.test.ts` (depends on T007, T008): cover `zIndex` & `clipBy` in `inspectRig`, `inspectNode`, `inspectPose`, `inspectAnimation`, and `applyRigPatches` (`set-clip` set/clear/error, `set-transform` `zIndex`), `applyPosePatches` (`zIndex`), and `applyAnimationPatches` (`prop=zIndex` set/delete) (`SC-002`).

**Checkpoint**: Run `npx vitest run tests/unit/` — all Phase 1 core unit tests pass with 100% backward compatibility (`SC-001`, `SC-002`).

---

## Phase 2: CLI Support (`src/cli/`)

**Purpose**: Extend `vstudio` (`validate`, `inspect`, `patch`, `render`) for full agent-native authoring, validation, and rendering of `zIndex` and `clipBy` (`US3`, `FR-009`–`FR-012`).

**Checkpoint Goal**: Every CLI subcommand supports `zIndex` and `clipBy` end-to-end with exact exit codes (`0`, `1`, `2`) and passing CLI unit + integration tests.

- [x] T015 [P] [US3] Add `INVALID_CLIP_TARGET`, `CLIP_CYCLE`, `DEGENERATE_CLIP_SHAPE`, and `INACTIVE_CLIP_TARGET` to `DiagnosticCode` in `src/cli/types.ts` (`FR-009`).
- [x] T016 [P] [US3] Extend `RawPatchOp` and `parsePatchArgs` in `src/cli/args.ts` to parse repeatable `--set-clip <nodeId>=<shapeId|none>` (`"none"` → `null`; exit `2` on malformed syntax) and update CLI help text in `src/cli/index.ts` for `--set-clip` and `zIndex` (`FR-011`).
- [x] T017 [US3] Update `src/cli/commands/validate.ts` (depends on T002, T003, T015): map `[INVALID_CLIP_TARGET]` and `[CLIP_CYCLE]` schema issues to their dedicated `DiagnosticCode`s (severity `"error"`, exit `1`); add `collectDegenerateClipWarnings(rig.root)` emitting `DEGENERATE_CLIP_SHAPE` warnings for `geometry.kind === "line"` clip targets; surface `INACTIVE_CLIP_TARGET` warnings during rig/pose/animation validation (exit `0` by default, exit `1` under `--strict`) (`FR-009`).
- [x] T018 [P] [US3] Update `src/cli/commands/inspect.ts` (depends on T007): format non-zero `zIndex` as `z=<n>` in compact transform annotations and `clipBy=<shapeId>` inline in human tree output; display `zIndex=<n>` and `ClipBy: <shapeId>` in `--node <id>` human output; verify pose/animation summaries include `zIndex` overrides and tracks (`FR-010`).
- [x] T019 [P] [US3] Update `src/cli/commands/patch.ts` (depends on T008, T016): wire `set-clip` into `toRigOps` (rejecting `--set-clip` on pose/animation files with usage exit `2`), and ensure `--set-transform`, `--set-keyframe`, and `--delete-keyframe` accept `zIndex` with clear error messages (`FR-011`).
- [x] T020 [P] [US3] Update `src/cli/commands/render.ts` (depends on T003, T004, T005): surface any `INACTIVE_CLIP_TARGET` evaluation warnings cleanly in human and `--json` output while preserving existing single-frame SVG/PNG and `--contact-sheet` PNG rendering (including `--format svg --contact-sheet` exit `2` guard) (`FR-012`).
- [x] T021 [P] [US3] Add CLI argument parsing unit tests in `tests/unit/cliArgs.test.ts` (depends on T016): cover repeatable `--set-clip node=shape`, `--set-clip node=none`, malformed `--set-clip` syntax (exit `2`), and `--set-transform node zIndex=1` / `--set-keyframe ... prop=zIndex` (`FR-011`).
- [x] T022 [P] [US3] Add CLI validation integration tests in `tests/integration/cliValidate.test.ts` (depends on T017): cover `INVALID_CLIP_TARGET` (exit `1`), `CLIP_CYCLE` (exit `1`), non-finite `zIndex` (exit `1`), `DEGENERATE_CLIP_SHAPE` (exit `0` default vs exit `1` under `--strict`), and `INACTIVE_CLIP_TARGET` (exit `0` default vs exit `1` under `--strict`) (`FR-009`, `SC-003`).
- [x] T023 [P] [US3] Add CLI inspect & patch integration tests in `tests/integration/cliInspect.test.ts` and `tests/integration/cliPatch.test.ts` (depends on T018, T019): cover compact `z=<n>` & `clipBy=<id>` human and `--json` output, `--node <id>` detail, `--set-clip` set/clear/dry-run/invalid-target/cycle/exit-2-on-pose-or-anim, `--set-transform <nodeId> zIndex=1`, and `--set-keyframe ... prop=zIndex` (`FR-010`, `FR-011`).
- [x] T024 [P] [US3] Add CLI render integration tests in `tests/integration/cliRender.test.ts` (depends on T020): verify single-frame SVG contains `<defs><clipPath>` and Z-sorted order, single-frame PNG and `--contact-sheet` PNG rasterize cleanly via `@resvg/resvg-js` with clipped pixels verified, and `--format svg --contact-sheet` still exits `2` (`FR-012`, `SC-004`).

**Checkpoint**: Run `npx vitest run tests/unit/cliArgs.test.ts tests/integration/cliValidate.test.ts tests/integration/cliInspect.test.ts tests/integration/cliPatch.test.ts tests/integration/cliRender.test.ts` — all CLI tests pass.

---

## Phase 3: Web Editor UI (`src/editor/`)

**Purpose**: Wire Z-nudging and `clipBy` into the local React web editor with live `<clipPath>` rendering, Z-sorted hit-testing, mode-aware Inspector controls, Rig Tree badges/pills, and Timeline `zIndex` track editing (`US4`, `FR-006`, `FR-008`, `FR-013`–`FR-016`).

**Checkpoint Goal**: A human user can assign `clipBy` in Rig mode, edit `Z-Index` in Rig/Pose/Animation mode (defaulting new `zIndex` keyframes to `"step"` easing without touching `rig.vstudio.json` in Pose/Animation modes), and see live Z-order, clip masks, `z` pills, and clip badges in the UI (`SC-006`).

- [x] T025 [US4] Update studio store in `src/editor/state/useStudioStore.ts` (depends on T003, T006): add `updateNodeClipBy(nodeId: string, clipShapeId: string | null)` action (Rig-mode only, pushes undo snapshot, uses `setNodeClipBy`, marks rig dirty); in `updateNodeTransform`, omit `zIndex` from `node.transform` when `mode === "rig"` and `patch.zIndex === 0` (round-trip cleanliness, Principle II), and default new `zIndex` keyframes created in `mode === "animation"` to `easing: "step"`; update `getWarningKey` to include `w.clipTargetId` for `INACTIVE_CLIP_TARGET` (`FR-013`, `FR-015`, `FR-016`).
- [x] T026 [P] [US4] Update interactive canvas in `src/editor/components/CanvasViewport.tsx` (depends on T004, T025): collect `<defs><clipPath id={buildClipPathId(id, clipShapeId, "canvas-")} clipPathUnits="userSpaceOnUse">` for all visible nodes with `evaluated.resolvedClip` (rendering pure geometry primitives without pointer handlers or paint attributes transformed by `matrixToSvg(resolvedClip.matrix)`); wrap each clipped node in `<g clipPath={\`url(#${clipId})\`}>`; traverse `GroupNode` children in `evaluated.sortedChildIds` order so visual stacking and pointer hit-testing always match `evaluateScene` (`FR-006`, `FR-007`, `FR-008`).
- [x] T027 [P] [US4] Update Inspector in `src/editor/components/InspectorPanel.tsx` (depends on T006, T025): add mode-aware numeric `Z-Index` input in the Transform section (displaying evaluated `zIndex ?? 0`, calling `updateNodeTransform(node.id, { zIndex })` in Rig/Pose/Animation modes); add Rig-mode **Clip Mask (`clipBy`)** `<select>` dropdown listing `None` plus `listValidClipTargets(rig.root, node.id)` (excluding self and descendants) wired to `updateNodeClipBy` (`FR-013`, `SC-006`).
- [x] T028 [P] [US4] Update Rig Tree in `src/editor/components/RigTreePanel.tsx` (depends on T003, T025): display a compact `z=+1` / `z=-1` pill next to nodes whose evaluated `(localTransform.zIndex ?? 0) !== 0` and a subtle clip/mask icon badge (`lucide-react`) with tooltip `Clipped by <clipBy>` whenever `node.clipBy` is set (`FR-014`).
- [x] T029 [P] [US4] Verify and update Timeline in `src/editor/components/TimelinePanel.tsx` (depends on T025): ensure `nodeId · zIndex` tracks render cleanly with numeric value formatting, keyframe insert/drag/retime, value editing, easing selector (`step` and smooth easings), and deletion (`FR-015`).

**Checkpoint**: Run `npm run typecheck` and `npm run build` — web editor compiles cleanly with zero TypeScript or Vite bundling errors.

---

## Phase 4: MonkeySee Character Demos (`characters/monkeysee/`)

**Purpose**: Upgrade the bundled `characters/monkeysee/` reference character to showcase clipped glancing pupils and dynamic tail Z-nudging while keeping `characters/monkeysee/poses/cheer.pose.json` and `characters/starter-mascot/` 100% untouched (`US4`, `FR-017`).

**Checkpoint Goal**: `characters/monkeysee/` passes `vstudio validate characters/ --strict` with 0 errors and 0 warnings, and visually demonstrates both clipping and Z-nudging in rendered frames and contact sheets.

- [x] T030 [US4] Upgrade `characters/monkeysee/rig.vstudio.json` (depends on T002): add `"clipBy": "left_eye_sclera"` on `left_eye_pupil`, `left_eye_highlight_lg`, and `left_eye_highlight_sm`, and `"clipBy": "right_eye_sclera"` on `right_eye_pupil`, `right_eye_highlight_lg`, and `right_eye_highlight_sm` inside `eyes_neutral`, preserving deterministic formatting and all existing IDs/geometry (`FR-017`).
- [x] T031 [P] [US4] Upgrade `characters/monkeysee/animations/idle.anim.json` (depends on T030): add smooth looping glancing `x` (and subtle `y`) tracks within `[0, 2.4]`s on `left_eye_pupil`, `left_eye_highlight_lg`, `left_eye_highlight_sm`, `right_eye_pupil`, `right_eye_highlight_lg`, and `right_eye_highlight_sm` with amplitude reaching the sclera edge so clipping is clearly visible (`FR-017`).
- [x] T032 [P] [US4] Upgrade `characters/monkeysee/animations/jump-cheer.anim.json` (depends on T030): add a `tail_base` `zIndex` track (`t=0: 0`, `t=0.45: 1`, `t=1.15: 0`, `"easing": "step"`) so `tail_base` dynamically crosses in front of `torso` mid-cheer and returns behind on landing (`FR-017`).

**Checkpoint**: Run `npx vstudio validate characters/ --strict` — exits `0` with 0 errors and 0 warnings across both `characters/starter-mascot/` and `characters/monkeysee/` (`SC-003`).

---

## Phase 5: Polish & E2E Verification

**Purpose**: Verify the full agent workflow, zero-dependency constraint, backward compatibility, typecheck, build, and requirements checklist (`SC-001`–`SC-006`).

- [x] T033 [US3] [US4] Add end-to-end agent workflow test in `tests/integration/cliWorkflow.test.ts` (depends on T022–T024, T030–T032): exercise `vstudio inspect` → `vstudio patch` (`--set-clip` + `--set-keyframe ... prop=zIndex`) → `vstudio validate --strict` → `vstudio render --contact-sheet` on a temp copy of `characters/monkeysee/`, verifying exit codes, output artifacts, and total runtime `< 3s` (`SC-005`).
- [x] T034 Run full verification suite (`npm run typecheck`, `npm test`, `npm run build`, `npx vstudio validate characters/ --strict`, and `npx vstudio render` contact-sheet smoke check on `characters/monkeysee/animations/idle.anim.json` and `jump-cheer.anim.json`), confirm `package.json` has zero new dependencies and `characters/starter-mascot/` + `characters/monkeysee/poses/cheer.pose.json` are untouched, and check off all items in `specs/004-z-nudging-and-clipping/checklists/requirements.md` (`SC-001`–`SC-006`).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Core Engine)**: Starts immediately (`T001` → `T002` → `T003` → `T004`). Once `T001`–`T004` land, `T005`, `T006`, `T007`, `T008` and all Phase 1 unit test tasks (`T009`–`T014`) can proceed in parallel.
- **Phase 2 (CLI Support)**: Depends on Phase 1 core modules (`T002`–`T008`). `T015` & `T016` unblock `T017`–`T020`, followed by parallel CLI tests (`T021`–`T024`).
- **Phase 3 (Web Editor UI)**: Depends on Phase 1 (`T003`, `T004`, `T006`) and can run in parallel with Phase 2 once Phase 1 is complete. `T025` unblocks parallel component updates (`T026`–`T029`).
- **Phase 4 (MonkeySee Character Demos)**: Depends on `T002` (schema validation). `T030` unblocks `T031` and `T032` in parallel.
- **Phase 5 (Polish & E2E Verification)**: Depends on Phases 1–4 (`T033` → `T034`).

### Parallel Opportunities

- Within Phase 1: `T005`, `T006`, `T007`, `T008` touch distinct files in `src/core/`; `T009`–`T014` touch distinct test files in `tests/unit/`.
- Phase 2 (CLI) and Phase 3 (Web Editor UI) and Phase 4 (MonkeySee Demos) can proceed in parallel once Phase 1 core modules are in place.
- Within Phase 3: `T026`, `T027`, `T028`, `T029` touch four separate React components after `T025` (`useStudioStore.ts`).

---

## Notes

- Zero new npm dependencies (`package.json` stays untouched).
- `schemaVersion` remains `"1.0"` — omitted `zIndex` and `clipBy` MUST NOT be serialized into untouched files.
- `vstudio render --contact-sheet` outputs PNG (never SVG; preserve `--format svg --contact-sheet` exit `2`).
- Every task references exact repository-relative file paths and maps cleanly to `FR-001`–`FR-017` and `SC-001`–`SC-006`.
