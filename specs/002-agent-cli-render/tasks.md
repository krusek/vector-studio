---
description: "Task breakdown for Agent CLI & Visual Feedback Loop (002-agent-cli-render)"
---

# Tasks: Agent CLI & Visual Feedback Loop (`002-agent-cli-render`)

**Input**: Design documents in [`specs/002-agent-cli-render/`](./)
**Prerequisites**: [`spec.md`](./spec.md), [`plan.md`](./plan.md), [`data-model.md`](./data-model.md), [`checklists/requirements.md`](./checklists/requirements.md)

**Tests**: Unit tests (`tests/unit/`) and CLI integration tests (`tests/integration/`) are explicitly required by [`plan.md`](./plan.md) and Constitution Principle VI.

**Organization**: Tasks are grouped by phase and user story (`US1`–`US4`) so each capability can be implemented and independently verified.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story traceability (`[US1]` validate, `[US2]` inspect, `[US3]` render, `[US4]` patch)
- All paths are repository-relative from the Vector Studio root

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Install the single new runtime dependency (`@resvg/resvg-js`) and wire the `vstudio` CLI build and binary entry point.

- [x] T001 Install `@resvg/resvg-js` and update `package.json` with `"bin": { "vstudio": "./bin/vstudio.mjs" }`, `"scripts.build:cli"`, `"scripts.vstudio"`, and `"scripts.build"` (including the CLI bundle)
- [x] T002 [P] Create Vite 6 Node ESM CLI bundle configuration in `vite.cli.config.ts` targeting `node22`, outputting `dist-cli/vstudio.mjs`, and externalizing `node:*` built-ins and `@resvg/resvg-js`
- [x] T003 [P] Create executable CLI entry shim in `bin/vstudio.mjs` (`#!/usr/bin/env node` invoking `../dist-cli/vstudio.mjs` with `chmod +x`)
- [x] T004 [P] Add `dist-cli/` to `.gitignore` if not already ignored

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core CLI infrastructure (exit codes, strict argument parsing, target discovery, relative `rig` resolution, atomic file writes, and top-level dispatcher) that MUST be complete before any subcommand is implemented.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [x] T005 [P] Create shared CLI types, exit code constants (`EXIT_OK = 0`, `EXIT_DOMAIN_ERROR = 1`, `EXIT_USAGE_ERROR = 2`), `CliError`, `CliIo`, and `DocumentKind` in `src/cli/types.ts`
- [x] T006 [P] Implement `node:util` `parseArgs` wrappers, subcommand flag parsers, strict unknown/conflicting option validation, numeric validators, comma-separated `key=value` parser, and repeatable two-arg patch token scanner in `src/cli/args.ts`
- [x] T007 [P] Implement target discovery, file classification (suffix with JSON `type` fallback), ignored directory filtering (`.git`, `node_modules`, `dist`, `dist-cli`, `dist-standalone`), character vs. workspace directory detection, relative `rig` resolution (`path.resolve(path.dirname(clipPath), doc.rig)`), and atomic disk writes (`writeFileAtomic` with `fs.mkdir(..., { recursive: true })` + temp-file rename) in `src/cli/discovery.ts`
- [x] T008 [P] Create unit tests for CLI argument parsing, conflict detection, key=value parsing, and exit code `2` error handling in `tests/unit/cliArgs.test.ts`
- [x] T009 Implement top-level CLI dispatcher (`runCli(argv, io?)`), global & per-subcommand `--help` and `--version`, `--json` stdout purity routing, and exit code `0`/`1`/`2` handling in `src/cli/index.ts` (depends on T005, T006)
- [x] T010 Verify foundational CLI bundle builds via `npm run build:cli` and `tests/unit/cliArgs.test.ts` passes

**Checkpoint**: Foundation ready — user story subcommands (`US1`–`US4`) can now be implemented independently or in parallel.

---

## Phase 3: User Story 1 - Schema & Reference Validation (`vstudio validate`) (Priority: P1) 🎯 MVP

**Goal**: Validate single files, character directories, or multi-character workspaces against Vector Studio v1.0 schemas, duplicate node IDs, relative `rig` references, and orphaned `nodeId`s with deterministic `0`/`1`/`2` exit codes and `--json` / `--strict` support.

**Independent Test**: Run `vstudio validate characters/starter-mascot` (exit `0`), `vstudio validate characters/` (< 1s, exit `0`), test an orphaned `nodeId` (warning + exit `0`, then exit `1` with `--strict`), test malformed JSON / duplicate ID / broken `rig` path (exit `1`), test empty directory (exit `2`), and verify `--json` outputs strictly valid JSON on `stdout`.

### Implementation & Tests for User Story 1

- [x] T011 [US1] Implement `vstudio validate` command and human / `ValidateJsonOutput` formatters in `src/cli/commands/validate.ts` (reusing `parseRigJson`, `parsePoseJson`, `parseAnimationJson` from `src/core/schema.ts`, mapping duplicate IDs to `DUPLICATE_NODE_ID`, resolving `rig` relative to clip directory, checking `RIG_NOT_FOUND` / `RIG_INVALID` / `ORPHANED_NODE` / `KEYFRAME_BEYOND_DURATION`, and enforcing `--strict`)
- [x] T012 [US1] Wire `validate` subcommand dispatch and help text in `src/cli/index.ts`
- [x] T013 [P] [US1] Create integration tests in `tests/integration/cliValidate.test.ts` covering single files, `characters/starter-mascot`, `characters/monkeysee`, `characters/` workspace (< 1s), malformed JSON, schema violations, duplicate node IDs, broken `rig` paths, orphaned `nodeId` default vs. `--strict`, empty directory (exit `2`), and `--json` stdout purity
- [x] T014 [US1] Build CLI (`npm run build:cli`) and verify `tests/integration/cliValidate.test.ts` passes

**Checkpoint**: User Story 1 (`vstudio validate`) is independently functional and tested.

---

## Phase 4: User Story 2 - Semantic Rig & Clip Inspection (`vstudio inspect`) (Priority: P1)

**Goal**: Provide compact, token-efficient inspection of character folders, rigs, poses, animations, and individual nodes (`--node <id>`, `--full-geometry`) without dumping raw SVG path or polygon strings in default output.

**Independent Test**: Run `vstudio inspect characters/monkeysee` and verify output is ≤ 10% of raw `rig.vstudio.json` size with zero raw SVG path strings, run `vstudio inspect <rig> --node <id> --json`, test nonexistent `--node` (exit `1`), test standalone clip with broken `rig` reference (exit `0` with `rigResolved: false`), and test `--node` on a pose/anim or workspace/empty dir (exit `2`).

### Implementation & Tests for User Story 2

- [x] T015 [P] [US2] Implement pure inspection summary builders in `src/core/inspect.ts` (`inspectRig`, `inspectNode`, `inspectPose`, `inspectAnimation`, `compactTransform` omitting identity values, and `summarizeGeometry` omitting raw `d`/`points` unless `fullGeometry: true`)
- [x] T016 [P] [US2] Create unit tests in `tests/unit/inspect.test.ts` verifying compact tree output, ≤ 10% size on `characters/monkeysee/rig.vstudio.json`, zero raw SVG path strings by default, identity transform omission, `--node` detail + `fullGeometry`, and pose/animation summaries
- [x] T017 [US2] Implement `vstudio inspect` command and human / `Inspect*JsonOutput` / `InspectErrorJsonOutput` formatters in `src/cli/commands/inspect.ts` (handling character folders, single rig/pose/animation files, `--node <id>`, `--full-geometry`, broken `rig` references on standalone clips, nonexistent `--node` exit `1`, and flag-mismatch / non-character dir exit `2`) and wire into `src/cli/index.ts`
- [x] T018 [P] [US2] Create integration tests in `tests/integration/cliInspect.test.ts` covering `characters/monkeysee`, `characters/starter-mascot`, `--node <id>`, `--full-geometry`, nonexistent `--node` (exit `1`), standalone pose/animation with broken `rig` ref (exit `0` + `rigResolved: false`), `--node` on pose/anim (exit `2`), workspace/empty directory (exit `2`), and `--json` stdout purity
- [x] T019 [US2] Build CLI (`npm run build:cli`) and verify `tests/unit/inspect.test.ts` and `tests/integration/cliInspect.test.ts` pass

**Checkpoint**: User Stories 1 and 2 (`validate` and `inspect`) are independently functional and tested.

---

## Phase 5: User Story 3 - Headless Frame & Contact-Sheet PNG Renderer (`vstudio render`) (Priority: P1)

**Goal**: Render rigs, poses, and animations headlessly to crisp standalone `.png` (via `@resvg/resvg-js`) or `.svg` frames and labeled multi-frame contact sheets (`--contact-sheet`) with optional world-space pivot overlays (`--show-pivots`) matching the web editor 1:1.

**Independent Test**: Render `characters/starter-mascot/rig.vstudio.json` to `.png` and `.svg`, render `characters/starter-mascot/animations/wave.anim.json --frames 6 --contact-sheet --cols 3 --show-pivots --out tmp/wave-sheet.png` (< 2s), verify valid PNG headers and expected dimensions, and test all sampling/sizing/conflict edge cases.

### Implementation & Tests for User Story 3

- [x] T020 [P] [US3] Extend `src/core/svgExport.ts` with `ExportFrameOptions` (`background`, `showPivots`, `pivotLabels`), `renderFrameInnerSvg(rig, options)`, and world-space pivot overlay generation (`<g id="__vstudio_pivots__">` using `applyMatrixToPoint(worldMatrix, node.pivot)`, distinct `#f59e0b` root styling vs. `#ff2e97` joint crosshairs, and optional monospace pill labels) while preserving backward compatibility for `exportFrameToSvg`
- [x] T021 [P] [US3] Implement `src/core/contactSheet.ts` with `sampleAnimationTimestamps(duration, frames)` (`[0]` for `N=1`, inclusive `0..duration` for `N>=2`) and `composeContactSheetSvg(rig, tiles, options)` (grid layout, default `cols=4`, `tileWidth=320`, nested `<svg viewBox>` per tile using `renderFrameInnerSvg`, card border, and bottom `#0  t=0.00s` monospace label bar)
- [x] T022 [P] [US3] Implement `@resvg/resvg-js` rasterizer wrapper in `src/cli/rasterize.ts` (`rasterizeSvgToPng(svg, options)` with system font config `DejaVu Sans Mono` / `DejaVu Sans`, optional target `width` scaling, returning `{ png: Buffer, width: number, height: number }`)
- [x] T023 [P] [US3] Extend `tests/unit/svgExport.test.ts` for `background` override, `renderFrameInnerSvg`, `--show-pivots` world-space coordinates, root vs. child styling, and `pivotLabels`; create `tests/unit/contactSheet.test.ts` for timestamp sampling and contact-sheet SVG layout/labels
- [x] T024 [US3] Implement `vstudio render` command and human / `RenderJsonOutput` formatters in `src/cli/commands/render.ts` (handling rig/pose/animation targets, `--out`, `--format png|svg`, `--scale`, `--width`, `--background`, `--time`, `--times`, `--frames`, `--contact-sheet`, `--cols`, `--tile-width`, `--show-pivots`, `--pivot-labels`/`--no-pivot-labels`, multi-frame directory & `%d` templates, `--time > duration` warning, broken `rig` exit `1`, usage/conflict/mismatch exit `2`, and atomic writes with `mkdir -p`) and wire into `src/cli/index.ts`
- [x] T025 [P] [US3] Create integration tests in `tests/integration/cliRender.test.ts` covering standalone PNG & SVG rendering, PNG magic bytes & dimensions, `--scale`/`--width` & conflict rejection, `--background transparent`, `--time`/`--times`/`--frames`, `--time > duration` warning, `--contact-sheet --cols 3 --show-pivots` (< 2s), multi-frame directory & `%d` template vs. plain filename (exit `2`), auto-created parent directories, broken `rig` (exit `1`), animation flags on rig/pose & `--format svg --contact-sheet` (exit `2`), and `--json` stdout purity
- [x] T026 [US3] Build CLI (`npm run build:cli`) and verify `tests/unit/svgExport.test.ts`, `tests/unit/contactSheet.test.ts`, and `tests/integration/cliRender.test.ts` pass

**Checkpoint**: All P1 MVP user stories (`validate`, `inspect`, `render`) are independently functional and tested.

---

## Phase 6: User Story 4 - Semantic Patch Operations (`vstudio patch`) (Priority: P2)

**Goal**: Apply atomic, schema-validated, round-trip-safe semantic edits to rigs (`--set-transform`, `--set-pivot` + `--compensate`, `--set-style`, `--set-visible`, `--rename`), poses (`--set-transform`, `--remove-node`), and animations (`--set-keyframe`, `--delete-keyframe`, `--set-meta`) with `--dry-run`, `--strict`, and passthrough metadata preservation.

**Independent Test**: Run `vstudio patch --dry-run` on rig, pose, and animation fixtures (verify disk untouched), apply `--set-pivot --compensate` on a rotated/scaled group (verify world geometry preserved within `< 0.01px`), apply pose and animation patches (verify `rig.vstudio.json` untouched, keyframes sorted, passthrough fields preserved), and verify invalid patches exit `1` without touching disk.

### Implementation & Tests for User Story 4

- [x] T027 [P] [US4] Implement transactional semantic patch engine in `src/core/patch.ts` (`applyRigPatches`, `applyPosePatches`, `applyAnimationPatches` covering all flags in `data-model.md` §8.1, reusing `compensatePivotMove` from `src/core/math.ts`, `updateNode`/`findNodeById` from `src/core/tree.ts`, `prunePoseDocument`/`pruneAnimationDocument` from `src/core/serialize.ts`, `1e-6`s keyframe matching, `opacity` `[0,1]` validation, Zod re-validation, and passthrough preservation)
- [x] T028 [P] [US4] Create unit tests in `tests/unit/patch.test.ts` covering all rig/pose/animation patch operations, `--set-pivot --compensate` world-space preservation (`< 0.01px` on rotated/scaled groups), passthrough metadata preservation, keyframe sorting & empty track/override pruning, and rejection of invalid/out-of-range operations
- [x] T029 [US4] Implement `vstudio patch` command and human / `PatchJsonOutput` formatters in `src/cli/commands/patch.ts` (target classification, file-type/flag mismatch & zero-op exit `2`, `--compensate` binding, orphaned `nodeId` warning vs. `--strict` exit `1` when rig is resolvable, `--dry-run`, atomic disk writes via `serializeDocument` + `writeFileAtomic`) and wire into `src/cli/index.ts`
- [x] T030 [P] [US4] Create integration tests in `tests/integration/cliPatch.test.ts` covering `--dry-run` (disk untouched), atomic writes & deterministic 2-space formatting + passthrough preservation on temp fixtures, `--set-pivot --compensate`, pose & animation edits leaving `rig.vstudio.json` untouched, orphaned `nodeId` warning vs. `--strict`, invalid patch rollback (disk untouched, exit `1`), file-type/flag mismatch & `--compensate` without `--set-pivot` (exit `2`), and `--json` stdout purity
- [x] T031 [US4] Build CLI (`npm run build:cli`) and verify `tests/unit/patch.test.ts` and `tests/integration/cliPatch.test.ts` pass

**Checkpoint**: All four user stories (`validate`, `inspect`, `render`, `patch`) are complete and independently verified.

---

## Phase 7: Polish & Cross-Cutting Verification

**Purpose**: End-to-end autonomous agent workflow verification, documentation updates, and full quality gate pass.

- [x] T032 [P] Add end-to-end autonomous agent feedback loop test (`inspect` → `patch` → `validate` → `render --contact-sheet --show-pivots` using `--json` only, verifying `SC-005`) in `tests/integration/cliWorkflow.test.ts`
- [x] T033 [P] Document `vstudio` CLI usage and examples (`validate`, `inspect`, `render`, `patch`) in `README.md`
- [x] T034 Run full verification suite (`npm run typecheck`, `npm test`, `npm run build`) and smoke-test `node ./bin/vstudio.mjs` against `characters/starter-mascot` and `characters/monkeysee`
- [x] T035 Audit and check off all verified items in `specs/002-agent-cli-render/checklists/requirements.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — starts immediately (`T001` first, then `T002`–`T004` in parallel).
- **Phase 2 (Foundational)**: Depends on Phase 1 (`T005`–`T008` in parallel, then `T009`, `T010`). **BLOCKS all user stories.**
- **Phase 3 (US1 `validate`)**, **Phase 4 (US2 `inspect`)**, **Phase 5 (US3 `render`)**, **Phase 6 (US4 `patch`)**: All depend on Phase 2 completion and are otherwise independent of each other (only sharing subcommand registration lines in `src/cli/index.ts`).
- **Phase 7 (Polish)**: Depends on Phases 3–6 completion.

### Parallel Opportunities

- **Within Phase 1**: `T002`, `T003`, `T004` run in parallel.
- **Within Phase 2**: `T005`, `T006`, `T007`, `T008` run in parallel.
- **Across User Stories**: Core domain modules `src/core/inspect.ts` (`T015`), `src/core/svgExport.ts` (`T020`), `src/core/contactSheet.ts` (`T021`), `src/cli/rasterize.ts` (`T022`), and `src/core/patch.ts` (`T027`) touch distinct files and can be implemented in parallel once Phase 2 is complete.
- **Within Each Story**: Core unit tests and integration tests can be written in parallel with independent modules before final subcommand verification.

---

## Implementation Strategy

### MVP First (P1 Stories: US1 → US2 → US3)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (`vstudio validate`) → verify `tests/integration/cliValidate.test.ts`.
3. Complete Phase 4 (`vstudio inspect`) → verify `tests/unit/inspect.test.ts` & `tests/integration/cliInspect.test.ts`.
4. Complete Phase 5 (`vstudio render`) → verify `tests/unit/svgExport.test.ts`, `tests/unit/contactSheet.test.ts`, & `tests/integration/cliRender.test.ts`.

### Full Feature Delivery (+ P2 Story US4 & Polish)

5. Complete Phase 6 (`vstudio patch`) → verify `tests/unit/patch.test.ts` & `tests/integration/cliPatch.test.ts`.
6. Complete Phase 7 (`cliWorkflow.test.ts`, `README.md`, `typecheck` + `test` + `build`, checklist sign-off).
