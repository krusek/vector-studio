# Tasks: Onion Skinning & Pose Helpers

**Input**: Design documents from `specs/006-onion-skin-and-poses/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [data-model.md](./data-model.md), [checklists/requirements.md](./checklists/requirements.md)

**Tests**: Unit and integration tests are explicitly requested in `spec.md` (`SC-001`–`SC-005`) and `plan.md`, and are included in each phase alongside implementation.

**Organization**: Tasks are phased cleanly from pure core math → SVG/contact-sheet & CLI support → Web Editor Onion Skinning & Pose Library UI → Polish & E2E verification, tagged with `[US1]`–`[US4]` for full traceability.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (`US1`, `US2`, `US3`, `US4`)
- Exact repository-relative file paths are included in every task description.

---

## Phase 1: Core Onion-Skin & Pose Engine (User Story 1 — Priority: P1) 🎯 MVP

**Goal**: Implement pure, UI-independent onion-skin ghost-frame sampling, sRGB `<feColorMatrix>` tint matrix generation, pose-to-animation stamping, sparse frame-to-pose capture, and L↔R symmetry mirroring without mutating inputs or changing `schemaVersion: "1.0"` (`FR-001`, `FR-002`, `FR-003`, `FR-004`).

**Independent Test**: `npx vitest run tests/unit/onionSkin.test.ts tests/unit/pose.test.ts` passes 100% with zero UI or filesystem dependencies.

- [x] T001 [P] [US1] Create `src/core/onionSkin.ts` exporting `OnionSkinMode`, `OnionSkinOptions`, `OnionSkinConfig`, `OnionSkinGhost`, `OnionSkinGhostFrame`, `DEFAULT_ONION_SKIN_CONFIG`, `resolveOnionSkinConfig`, `computeOnionSkinGhosts` (keyframes & frames modes, `loop: false` boundary omission vs `loop: true` seam wrapping, `1e-6`s deduplication, 0-keyframe/`duration <= 0` empty result, `baseOpacity * ((count - step + 1) / count)` falloff rounded to 4 decimals, farthest-to-closest paint order, unique `onion-b<step>-`/`onion-a<step>-` `idPrefix`), and `buildOnionSkinTintFilterMatrix` (Rec. 601 sRGB `<feColorMatrix>` formula `c_out = (0.35 + 0.65 * L) * c_tint`, `A' = A`, fallback `#3b82f6`).
- [x] T002 [P] [US1] Create `src/core/pose.ts` exporting `ApplyPoseOptions`, `ApplyPoseResult`, `CapturePoseOptions`, `MirrorPoseResult`, `MirrorAnimationFrameOptions`, `MirrorAnimationFrameResult`, `applyPoseToAnimation` (`1e-6`s keyframe upsert, sorted order, `zIndex` `"step"` default, omitted `variant` easing, optional `options.rig` `ORPHANED_NODE` skipping & warnings), `capturePoseFromFrame` (`1e-4` epsilon diffing across all 7 `TRANSFORM_PROPERTIES` with undefined rest `zIndex` as `0`, 4-decimal rounding + `-0`→`0`, swap-slot `variant` diffing, sparse node omission), `findSymmetricNodePair` (`left_*`↔`right_*`, `*_left`↔`*_right`, `*_left_*`↔`*_right_*`, `*_l`↔`*_r`, `*_L`↔`*_R` gated on `rigNodeIds`), `mirrorPoseOverrides`, `mirrorPoseDocument`, and `mirrorAnimationFrame` (including rest-value resets for one-sided keyed pairs).
- [x] T003 [P] [US1] Create unit tests in `tests/unit/onionSkin.test.ts` covering `resolveOnionSkinConfig`, keyframe-mode and frame-mode ghost sampling, `loop: false` boundary omission, `loop: true` seam wrapping and deduplication, 0-keyframe / zero-duration clips, strictly decreasing distance opacity falloff, farthest-to-closest paint ordering, unique `idPrefix` values, and `buildOnionSkinTintFilterMatrix` (valid `#RGB`/`#RRGGBB` and malformed fallback). (depends on T001)
- [x] T004 [P] [US1] Create unit tests in `tests/unit/pose.test.ts` covering `applyPoseToAnimation` (immutability, `1e-6`s matching, `zIndex` `"step"` default, omitted `variant` easing, `options.easing` override, `options.rig` `ORPHANED_NODE` skipping/warnings), `capturePoseFromFrame` (`1e-4` epsilon, rest `zIndex: 0`, swap-slot `variant`, sparse output), `findSymmetricNodePair` (all 5 patterns + non-existent counterpart rejection), `mirrorPoseOverrides`/`mirrorPoseDocument` (symmetric pairs, center nodes, asymmetric limbs like `tail_base`, symmetric sibling variants, `-0` normalization), and `mirrorAnimationFrame` (one-sided keyed pair rest-value reset). (depends on T002)

**Checkpoint**: Phase 1 delivers a fully tested, UI-independent pure core engine shared by SVG export, CLI, and Web Editor.

---

## Phase 2: SVG/Contact-Sheet & CLI Support (User Story 4 — Priority: P2)

**Goal**: Integrate onion-skin rendering into SVG export and contact sheets with collision-free `<filter>`/`<clipPath>` scoping (`FR-005`), wire pose/mirror ops into core patch (`src/core/patch.ts`), and expose `vstudio render --onion-skin` (`FR-008`) and `vstudio patch --apply-pose` / `--mirror` (`FR-009`) with strict exit-code discipline.

**Independent Test**: `npx vitest run tests/unit/svgExport.test.ts tests/unit/contactSheet.test.ts tests/unit/cliArgs.test.ts tests/integration/cliRender.test.ts tests/integration/cliPatch.test.ts` passes 100%, including `@resvg/resvg-js` tinted PNG verification and exit `1`/`2` negative tests.

### SVG Export, Contact Sheet & Core Patch Integration

- [x] T005 [US4] Extend `SvgExportOptions` and `renderFrameInnerSvg` / `exportFrameToSvg` in `src/core/svgExport.ts` to accept optional `onionSkin?: OnionSkinOptions` (applied when `animation` is provided), emitting `<filter id="${outerPrefix}${ghost.idPrefix}vstudio-onion-tint" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="..." /></filter>` and ghost `<clipPath>` definitions scoped with `${outerPrefix}${ghost.idPrefix}`, and rendering each ghost `<g data-onion-skin="..." data-onion-step="..." opacity="..." filter="url(#...)">` behind the active frame. (depends on T001)
- [x] T006 [US4] Extend `ContactSheetOptions` and `composeContactSheetSvg` in `src/core/contactSheet.ts` to forward optional `onionSkin?: OnionSkinOptions` into per-tile `renderFrameInnerSvg` calls with `idPrefix: tile-${tile.index}-` so every tile's ghosts have globally unique `tile-<idx>-onion-b<k>-` / `tile-<idx>-onion-a<k>-` `<clipPath>` and `<filter>` IDs. (depends on T005)
- [x] T007 [P] [US4] Extend `PatchResult<T>` (optional `warnings?: EvaluationWarning[]`), `PosePatchOp` (`{ kind: "mirror"; rig: RigDocument }`), and `AnimationPatchOp` (`{ kind: "apply-pose"; pose; poseLabel; time; easing?; rig? }`, `{ kind: "mirror"; rig; time; easing? }`) in `src/core/patch.ts`, delegating to `src/core/pose.ts` and preserving immutability and deterministic pruning. (depends on T002)

### CLI Parsing, Commands & Help Text

- [x] T008 [P] [US4] Extend `RenderJsonOutput` in `src/cli/types.ts` with optional `onionSkin?: OnionSkinConfig`. (depends on T001)
- [x] T009 [US4] Extend `RenderArgs`, `RawPatchOp`, and argument parsing in `src/cli/args.ts` to parse and validate `--onion-skin`, `--onion-before <0..5>`, `--onion-after <0..5>`, `--onion-mode keyframes|frames`, and `--onion-opacity (0, 1]` on `render` (any `--onion-*` flag implicitly enables onion skinning; out-of-range throws `CliError(EXIT_USAGE_ERROR)`), plus `--apply-pose <posePath>@<time>` (repeatable, `lastIndexOf("@")` split), `--easing <e>`, `--mirror`, and `--time <seconds>` on `patch`. (depends on T001, T008)
- [x] T010 [US4] Update `src/cli/commands/render.ts` to reject any `--onion-*` flag on `rig` or `pose` targets with `CliError(EXIT_USAGE_ERROR)` (`2`), pass resolved `OnionSkinConfig` to `exportFrameToSvg` (single-frame & sequence) and `composeContactSheetSvg` (`--contact-sheet`), and include `onionSkin` in `RenderJsonOutput`. (depends on T005, T006, T009)
- [x] T011 [US4] Update `src/cli/commands/patch.ts` to resolve `--apply-pose <posePath>@<time>` relative to `cwd`, load/validate the `.pose.json` (`EXIT_DOMAIN_ERROR` `1` on missing/invalid pose or rig), enforce target/flag guards (`EXIT_USAGE_ERROR` `2` for `--apply-pose` on rig/pose, `--mirror` on rig, `--mirror` without `--time` on animation, `--mirror --time` on pose, incompatible `--easing`), delegate via `applyPosePatches`/`applyAnimationPatches`, merge `res.warnings` into `warnings` for `--strict` (`EXIT_DOMAIN_ERROR` `1`), and preserve `--dry-run`, `--json`, and atomic writes. (depends on T007, T009)
- [x] T012 [P] [US4] Update `vstudio render --help` and `vstudio patch --help` usage text in `src/cli/index.ts` to document all new onion-skin, `--apply-pose`, `--easing`, `--mirror`, and `--time` flags. (depends on T009)

### Phase 2 Unit & Integration Tests

- [x] T013 [P] [US4] Add unit tests in `tests/unit/svgExport.test.ts` verifying onion-skin ghost `<g>` ordering behind the active frame, `<filter color-interpolation-filters="sRGB"><feColorMatrix .../></filter>` emission, and zero `<clipPath>`/`<filter>` ID collisions on rigs with `clipBy` masks (e.g., `monkeysee`). (depends on T005)
- [x] T014 [P] [US4] Add unit tests in `tests/unit/contactSheet.test.ts` verifying `--contact-sheet` with `onionSkin` scopes all ghost `<clipPath>` and `<filter>` IDs with `tile-<idx>-onion-...` and produces zero duplicate `id="..."` attributes across the entire SVG. (depends on T006)
- [x] T015 [P] [US4] Add unit tests in `tests/unit/cliArgs.test.ts` verifying `render` `--onion-*` parsing/implicit enablement/range rejections (`exit 2`) and `patch` `--apply-pose` (`lastIndexOf("@")` with `@` in path), `--easing`, `--mirror`, and `--time` parsing/validation. (depends on T009)
- [x] T016 [P] [US4] Add integration tests in `tests/integration/cliRender.test.ts` verifying `vstudio render <anim.json> --time <t> --onion-skin` (SVG & `@resvg/resvg-js` PNG with verified blue/green tinted pixels), `--contact-sheet --onion-skin` (zero ID collisions), JSON output `onionSkin` metadata, and exit code `2` when `--onion-*` is passed on a rig or pose. (depends on T010)
- [x] T017 [P] [US4] Add integration tests in `tests/integration/cliPatch.test.ts` verifying `vstudio patch <anim.json> --apply-pose <posePath>@<time> [--easing <e>]` (including `--dry-run`, `--json`, `--strict` on orphaned nodes, and `vstudio validate --strict` pass), `vstudio patch <pose.json> --mirror`, `vstudio patch <anim.json> --mirror --time <t>`, and negative exit-code tests (`1` for missing/invalid pose, `2` for `--apply-pose` on rig/pose, `--mirror` on rig, `--mirror` without `--time` on anim, `--mirror --time` on pose). (depends on T011)

**Checkpoint**: Phase 2 delivers complete SVG/contact-sheet onion-skin rendering and full `vstudio` CLI parity (`render --onion-skin`, `patch --apply-pose`, `patch --mirror`).

---

## Phase 3: Web Editor Onion Skinning & Pose Library UI (User Stories 2 & 3 — Priority: P1/P2)

**Goal**: Add transient Animation-mode onion skinning (`O` shortcut, settings popover, `pointer-events: none` ghost overlay with scoped `<clipPath>`/`<filter>` IDs — `FR-006`) and the **Pose Library** browser with live isolated-prefix SVG thumbnails, **Apply at Playhead**, **Open Pose**, **Save Frame as Pose**, and **Mirror L↔R** (`FR-007`), all with single-entry Undo/Redo and strict file isolation (`FR-001`, Constitution Principle II).

**Independent Test**: Launch the Vite dev server on `characters/monkeysee`, test `O` toggle + settings popover + `clipBy` non-collision + pointer pass-through in Animation mode (and auto-hide in Rig/Pose mode), test Pose Library live thumbnails + **Apply at Playhead** + **Save Frame as Pose** + **Open Pose** + **Mirror L↔R** (in Animation and Pose modes, disabled in Rig mode), verify single-step `Ctrl/Cmd+Z` Undo and zero `rig.vstudio.json` modification.

- [x] T018 [US2] [US3] Extend `src/editor/state/useStudioStore.ts` with transient `onionSkinEnabled` (default `false`), `onionSkinOptions: OnionSkinConfig` (default `DEFAULT_ONION_SKIN_CONFIG`), `toggleOnionSkin`, `updateOnionSkinOptions` (never marking documents dirty), `poseLibrary: PoseLibraryItem[]` loader/cache (reacting to character switch, `createFile`, and SSE `file-changed` events for `.pose.json`), `applyPoseAtPlayhead(pose)` (single `pushUndoSnapshot`, sets `animDirty = true`), `saveCurrentFrameAsPose(name)` (captures via `capturePoseFromFrame`, computes collision-free `poses/<slug>.pose.json` with `-2`/`-3` suffixing, writes via `createFile`, refreshes `poseLibrary`), and `mirrorCurrentPoseOrFrame()` (Pose → `mirrorPoseDocument` + `poseDirty`; Animation → `mirrorAnimationFrame` + `animDirty`; Rig → no-op `false`; single Undo entry). (depends on T001, T002)
- [x] T019 [US2] Update `src/editor/components/CanvasViewport.tsx` to render memoized onion-skin ghost layers (`computeOnionSkinGhosts` + `buildOnionSkinTintFilterMatrix`) immediately **behind** the active scene tree when `mode === "animation" && onionSkinEnabled`, wrapping all ghosts in `pointerEvents="none"` with unique per-ghost `<filter>` and `<clipPath>` IDs (`onion-b<k>-`, `onion-a<k>-`) so active shapes and clipped pupils never collide, and hiding cleanly in Rig/Pose modes. (depends on T018)
- [x] T020 [P] [US3] Create `src/editor/components/PoseLibraryPopover.tsx` displaying all `poseLibrary` entries for the active character with live SVG thumbnail previews (rendered with isolated `idPrefix: pose-thumb-${index}-` so `<clipPath>` IDs never collide with the canvas or sibling thumbnails), plus **Apply at Playhead** (Animation mode), **Open Pose**, **Save Frame as Pose** (inline name input + submit), and **Mirror L↔R** actions. (depends on T005, T018)
- [x] T021 [US2] [US3] Update `src/editor/components/TimelinePanel.tsx` to add compact Animation-mode toolbar controls: **Onion Skin** toggle button (`O` badge) with its compact settings popover (`Before: 0..5`, `After: 0..5`, `Mode: Keyframes | Frames`, `Opacity: 10%..60%`), **Poses** trigger opening `PoseLibraryPopover`, **Save Pose** quick action, and **Mirror L↔R** button. (depends on T018, T020)
- [x] T022 [US3] Update `src/editor/components/TopBar.tsx` to expose **Mirror L↔R** and **Pose Library** quick access in Pose mode (and keep **Mirror L↔R** hidden/disabled in Rig mode so `rig.vstudio.json` is never mutated). (depends on T018, T020)
- [x] T023 [US2] [US3] Update `src/App.tsx` to bind keyboard shortcut `O` (Animation mode only, ignored when focus is inside `<input>`/`<textarea>`/`<select>`/`contentEditable` or when `Ctrl`/`Cmd`/`Alt` modifiers are pressed, preserving `V`/`R`/`S`/`P`/`A`/`N`) and wire the new store state/handlers to `TopBar`, `CanvasViewport`, and `TimelinePanel`. (depends on T019, T021, T022)
- [x] T024 [P] [US2] [US3] Add clean, compact CSS styles in `src/styles.css` for the Onion Skin settings popover, Pose Library grid/thumbnail cards, inline Save Frame as Pose form, and active toggle indicators. (depends on T020, T021)

**Checkpoint**: Phase 3 delivers the complete interactive Onion Skinning overlay and Pose Library / Mirror L↔R web editor workflow.

---

## Phase 4: Polish & E2E Verification

**Goal**: Verify zero regressions, zero new dependencies, visual `@resvg/resvg-js` tinting parity, end-to-end web editor ergonomics, and 100% checklist sign-off (`SC-001`–`SC-005`).

- [x] T025 Run full static & automated verification suite (`npm run typecheck`, `npm test`, `npm run build`, and `npx tsx src/cli/index.ts validate --strict characters/`) and confirm zero regressions and unchanged `package.json` dependencies. (depends on T013–T017, T023, T024)
- [x] T026 Run end-to-end CLI verification on `characters/monkeysee` (`vstudio render --time 0.5 --onion-skin --out /tmp/ms-onion.png`, `--contact-sheet --onion-skin --out /tmp/ms-sheet.png`, and `vstudio patch --apply-pose` / `--mirror --dry-run --json`) verifying tinted ghost pixels, clipped eye accuracy, and clean `vstudio validate --strict`. (depends on T025)
- [x] T027 Run live web editor E2E verification (Vite dev server + browser check on `characters/monkeysee`): toggle onion skin with `O`, adjust `Before`/`After`/`Mode`/`Opacity`, verify `clipBy` pupils render without collisions and pointer drags pass through ghosts, open Pose Library verifying live thumbnails, test **Apply at Playhead**, **Mirror L↔R** (Animation & Pose modes, unavailable in Rig mode), **Save Frame as Pose** (collision-safe filename), single-step Undo/Redo, and confirm `git status` shows zero unintended edits to `rig.vstudio.json` or existing project files. (depends on T025)
- [x] T028 Review and check off all verified items in `specs/006-onion-skin-and-poses/checklists/requirements.md` and update `spec.md` status from `Draft` to `Implemented` upon completion. (depends on T026, T027)

---

## Dependencies & Execution Order

### Phase Dependencies

1. **Phase 1 (Core Engine — US1)**: No prerequisites; blocks all downstream phases.
   - `T001` (`onionSkin.ts`) and `T002` (`pose.ts`) can run in parallel.
   - `T003` (`onionSkin.test.ts`) depends on `T001`; `T004` (`pose.test.ts`) depends on `T002`.
2. **Phase 2 (SVG/Contact-Sheet & CLI — US4)**: Depends on Phase 1 (`T001`, `T002`).
   - `T005` → `T006` (SVG export → contact sheet) can run in parallel with `T007` (core `patch.ts`) and `T008` (`cli/types.ts`).
   - `T009` (`cli/args.ts`) unlocks `T010` (`cli/commands/render.ts`), `T011` (`cli/commands/patch.ts`), `T012` (`cli/index.ts`), and `T015` (`cliArgs.test.ts`).
   - All Phase 2 test tasks (`T013`–`T017`) can run in parallel once their respective implementation files are complete.
3. **Phase 3 (Web Editor UI — US2 & US3)**: Depends on Phase 1 (`T001`, `T002`) and `T005` (for `exportFrameToSvg` isolated-prefix thumbnails in `PoseLibraryPopover.tsx`). Can overlap with CLI commands (`T007`–`T017`).
   - `T018` (`useStudioStore.ts`) unlocks `T019` (`CanvasViewport.tsx`) and `T020` (`PoseLibraryPopover.tsx`) in parallel.
   - `T021` (`TimelinePanel.tsx`) and `T022` (`TopBar.tsx`) depend on `T018` & `T020`, followed by `T023` (`App.tsx`) and `T024` (`styles.css`).
4. **Phase 4 (Polish & E2E Verification)**: Depends on Phases 1–3 (`T001`–`T024`).

### Parallel Opportunities

- **Phase 1**: `T001` ∥ `T002`, then `T003` ∥ `T004`.
- **Phase 2**: (`T005` → `T006`) ∥ `T007` ∥ `T008`; then `T010` ∥ `T011` ∥ `T012`; then `T013` ∥ `T014` ∥ `T015` ∥ `T016` ∥ `T017`.
- **Phase 3**: `T019` ∥ `T020`, then `T021` ∥ `T022` ∥ `T024`.

### Implementation Strategy

1. **MVP Core First (Phase 1)**: Build and unit-test `src/core/onionSkin.ts` and `src/core/pose.ts` until `tests/unit/onionSkin.test.ts` and `tests/unit/pose.test.ts` pass 100%.
2. **Export & CLI Parity (Phase 2)**: Wire onion skinning into `svgExport.ts` / `contactSheet.ts` and expose `vstudio render --onion-skin` + `vstudio patch --apply-pose`/`--mirror`, verified via unit + integration tests.
3. **Interactive Editor UX (Phase 3)**: Wire transient onion-skin state, canvas overlay, `O` shortcut, Pose Library with live thumbnails, and Mirror L↔R into the React web editor.
4. **E2E Sign-Off (Phase 4)**: Run full test/typecheck/build/validate gate, CLI visual smoke checks, and live browser verification on `characters/monkeysee`.
