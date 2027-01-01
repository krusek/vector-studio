# Tasks: Animation Polish & Multi-Format Export

**Input**: Design documents from `/specs/009-animation-polish-export/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [data-model.md](./data-model.md), [checklists/requirements.md](./checklists/requirements.md)

**Tests**: Unit and CLI integration tests are explicitly requested in `spec.md` (SC-001 through SC-005) and Constitution Principle VI (Deterministic Evaluation & Testability).

**Organization**: Tasks are phased cleanly across Setup (`gifenc`), Core Easing/StepHold/Spring/ExportFormats (US1–US3), CLI `export`/`patch`/`validate`/`inspect` (US4), Web Editor UI & Export Menu (US1–US4), and Polish & Verification.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no blocking dependencies)
- **[Story]**: User story traceability (`[US1]`, `[US2]`, `[US3]`, `[US4]`)
- All file paths are repository-relative from the project root.

---

## Phase 1: Setup (`gifenc` Dependency)

**Purpose**: Add the single pure-JS GIF89a runtime dependency (`gifenc`) and confirm clean baseline tooling.

- [x] T001 Install pure-JS `gifenc` (`^1.0.3`) in `package.json` (and lockfile) with zero native binaries and verify `npm run typecheck` succeeds
- [x] T002 [P] Verify `gifenc` TypeScript module resolution (add minimal ambient type declaration if needed by `tsc --noEmit` in strict mode) so both Node CLI and Vite browser builds import `GIFEncoder`, `quantize`, and `applyPalette` cleanly

**Checkpoint**: `gifenc` is installed and typechecks cleanly for both Node ESM and browser bundles.

---

## Phase 2: Foundational Core Types, Easing Math, Schema & Serialization

**Purpose**: Establish the shared `schemaVersion: "1.0"` backward-compatible types, cubic-bezier/stepping math, Zod validation, and animation serialization that all user stories depend on.

**⚠️ CRITICAL**: Complete this phase before starting User Story 2, 3, 4, or Web Editor work.

- [x] T003 [US1] Extend `src/core/types.ts` with `NamedEasingType`, `CubicBezierEasing` template literal type, union `EasingType`, `NAMED_EASING_TYPES` (preserving `EASING_TYPES` alias), and optional `stepHold?: number` on `AnimationDocument` per `data-model.md` §1
- [x] T004 [US1] Create `src/core/easing.ts` implementing `CubicBezierParams`, `EasingPresetName`, `EASING_PRESETS` (`snappy`, `overshoot`, `anticipate`, `bounceOut`), coordinate bound constants (`[0, 1]` for `x`, `[-2, 3]` for `y`), `parseCubicBezier()`, `formatCubicBezier()` (max 4 decimals, no `-0`, no spaces), `isValidEasing()`, hybrid Newton-Raphson (`<= 8` iters) + bisection fallback `evaluateCubicBezier()` (`< 1e-5` accuracy, unclamped `y`), `quantizeAnimationTime()` (clean `loop: false` endpoint landing and `loop: true` wrap), and immutable `bakeStepOnTwos(animation, stepHold)` (deduplicated `"step"` numeric keyframes, cleared `stepHold`, preserved `variant` tracks)
- [x] T005 [US1] Update `src/core/schema.ts` to validate `EasingTypeSchema` via `isValidEasing()` emitting `[INVALID_EASING]` on failure, and validate optional `AnimationDocumentSchema.stepHold` via `z.any().optional()` + `.superRefine(...)` emitting `[INVALID_STEP_HOLD]` for non-finite, non-integer, or `< 1` values
- [x] T006 [P] [US1] Update `src/core/serialize.ts` so `pruneAnimationDocument()` omits `stepHold` when `undefined` or `<= 1` while preserving `stepHold >= 2`, `cubic-bezier(...)` strings, and unknown passthrough metadata

**Checkpoint**: `schemaVersion: "1.0"` types, easing solver, stepping helpers, schema validation, and serialization are ready.

---

## Phase 3: User Story 1 — Custom Cubic-Bezier Easing & "Animate on 2s" Stepping (Core & Tests) 🎯 MVP

**Goal**: Wire cubic-bezier evaluation and `stepHold` quantization into the core scene evaluator, inspection, and patch engine with full unit test coverage.

**Independent Test**: `npx vitest run tests/unit/easing.test.ts tests/unit/evaluate.test.ts tests/unit/schema.test.ts` passes with `< 1e-5` bezier accuracy, exact on-2s/on-3s stepping for `loop: true`/`false`, `bakeStepOnTwos` deduplication, and `[INVALID_EASING]`/`[INVALID_STEP_HOLD]` schema diagnostics.

- [x] T007 [US1] Update `src/core/evaluate.ts` so `evaluateEasing()` delegates `cubic-bezier(...)` strings to `parseCubicBezier()` + `evaluateCubicBezier()` in `src/core/easing.ts`, and `evaluateScene()` applies `quantizeAnimationTime()` whenever `animation.stepHold && animation.stepHold > 1`
- [x] T008 [P] [US1] Update `src/core/inspect.ts` to include optional `stepHold` (when `> 1`) on `AnimationInspectionSummary` and optional `easings?: CubicBezierEasing[]` on `tracks[i]` (only when custom `cubic-bezier(...)` keyframes exist, preserving existing output for legacy clips)
- [x] T009 [P] [US1] Update `src/core/patch.ts` to extend `AnimationPatchOp` (`set-meta` with optional `stepHold`, plus `set-step-hold` and `bake-step-hold` variants) and implement them in `applyAnimationPatches()` while validating cubic-bezier easing strings via `isValidEasing()`
- [x] T010 [P] [US1] Create `tests/unit/easing.test.ts` and extend `tests/unit/evaluate.test.ts`, `tests/unit/schema.test.ts`, and `tests/unit/patch.test.ts` covering: `parseCubicBezier`/`formatCubicBezier` round-tripping and out-of-bounds rejection; `< 1e-5` accuracy across standard, steep-tangent (`x1=0`/`x2=1`), anticipation (`y1 < 0`), and overshoot (`y2 > 1`) curves; all 4 `EASING_PRESETS`; `quantizeAnimationTime` & `evaluateScene` on 1s/2s/3s (`loop: true` and `loop: false` endpoint landing); `bakeStepOnTwos` deduplication and `variant` track preservation; `[INVALID_EASING]`/`[INVALID_STEP_HOLD]` schema errors; and `set-step-hold`/`bake-step-hold` patch ops

**Checkpoint**: User Story 1 core math, schema, evaluation, inspection, and patching are complete and independently verified.

---

## Phase 4: User Story 2 — Secondary Motion / Spring Follow-Through Helper (Core & Tests)

**Goal**: Implement the pure damped harmonic oscillator secondary-motion baker in `src/core/spring.ts`, wire it into `src/core/patch.ts`, and verify with unit tests.

**Independent Test**: `npx vitest run tests/unit/spring.test.ts tests/unit/patch.test.ts` passes on bundled rigs (`starter-mascot` `antenna` driven by `head`; `monkeysee` `tail_mid` driven by `body_root`) and synthetic rigs verifying follow-through oscillation, `< 0.05°` loop seam continuity, `constraints.rotation` clamping, `noMotion: true` on stationary drivers, and zero input mutation.

- [x] T011 [US2] Create `src/core/spring.ts` implementing `SpringFollowThroughOptions`, `SpringFollowThroughResult` (aliased as `BakeSpringResult`), and `bakeSpringFollowThrough(rig, animation, options)`:
  - Validate `followerNodeId` (existing `GroupNode`), `driverNodeId` (existing node, `!== followerNodeId`), and finite parameter bounds (`stiffness ∈ (0, 2000]`, `damping ∈ [0, 200]`, `amplitude ∈ [-5, 5]`, `lag ∈ [0, 1]`, `sampleFps > 0`, `toleranceDeg >= 0`)
  - Sample `driverNodeId`'s world transform across `[0, duration]` at `4x` fixed substeps (evaluating with `stepHold: undefined` to avoid stairstep acceleration spikes, while preserving `animation.stepHold` on the returned clip)
  - Integrate semi-implicit Euler damped harmonic oscillator with `2 * duration` warm-up pass when `animation.loop === true` (`< 0.05°` start/end seam delta)
  - Detect stationary drivers (`max(|drive|) < 1e-6`) returning `{ animation, keyframeCount: 0, peakDeflectionDeg: 0, noMotion: true }`
  - Clamp every sample strictly to `followerNode.constraints?.rotation` (`min`/`max`), simplify via Ramer-Douglas-Peucker (`toleranceDeg = 0.15°`) preserving local extrema, and return a new `AnimationDocument` with standard `rotation` keyframes on `followerNodeId`
- [x] T012 [US2] Extend `AnimationPatchOp` in `src/core/patch.ts` with `{ kind: "bake-spring"; rig: RigDocument; options: SpringFollowThroughOptions }` and handle it inside `applyAnimationPatches()` (reporting `noMotion` cleanly and returning domain errors on invalid targets/params)
- [x] T013 [P] [US2] Create `tests/unit/spring.test.ts` and add `bake-spring` tests to `tests/unit/patch.test.ts` verifying lagged overshoot & damped settle, `< 0.05°` loop seam continuity (`loop: true`), `constraints.rotation` clamping with zero `NaN`s, `noMotion: true` on stationary drivers, keyframe simplification sparsity, invalid target/parameter rejection, and immutability of input `rig`/`animation`

**Checkpoint**: User Story 2 spring follow-through baker is complete and independently verified.

---

## Phase 5: User Story 3 — Multi-Format Animated Export (Core & Tests)

**Goal**: Implement pure, UI-independent frame sampling, Spritesheet SVG + `.atlas.json`, `gifenc` GIF89a encoding, and `< 5 KB`-runtime standalone HTML export in `src/core/exportFormats.ts`.

**Independent Test**: `npx vitest run tests/unit/exportFormats.test.ts` passes verifying `computeExportFrameTimestamps` + `MAX_EXPORT_FRAMES = 600` cap, spritesheet grid geometry + per-tile `<clipPath>` `idPrefix` + `.atlas.json`, valid `GIF89a` buffers (transparent & opaque), and self-contained standalone `.html` with `< 5 KB` JS player and zero external URLs.

- [x] T014 [US3] Create `src/core/exportFormats.ts` with `ExportFormat`, `EditorExportFormat`, `MAX_EXPORT_FRAMES = 600`, `ExportFrameTimestampOptions`, and `computeExportFrameTimestamps(animation, options)` (handling `loop: true` `[0, duration)` without duplicate wrap frame, `loop: false` `[0, duration]` inclusive, explicit `frames` override, and `> 600` frame cap error)
- [x] T015 [US3] Implement `exportSpritesheetSvg(rig, animation, options)` (aliased as `composeSpritesheetSvg`) and `buildSpritesheetAtlas(rig, animation, layout, timestamps, imageFilename)` in `src/core/exportFormats.ts` using `renderFrameInnerSvg()` from `src/core/svgExport.ts` with unique per-tile `idPrefix: "f" + i + "_"`, exact `(cols * tileWidth + (cols - 1) * padding) x (rows * tileHeight + (rows - 1) * padding)` dimensions, optional `background`, and `schemaVersion: "1.0"` `.atlas.json` metadata
- [x] T016 [US3] Implement `encodeGifFrames(frames, options)` (aliased as `encodeAnimatedGif`) in `src/core/exportFormats.ts` using `gifenc` (`quantize` with `rgba4444` + `oneBitAlpha: true` + `transparentIndex` when `transparent: true`, `rgb565` when opaque, `delay = Math.max(20, ...)` ms floor, and `repeat: loop ? 0 : -1`)
- [x] T017 [US3] Implement `exportStandaloneRuntimeHtml(rig, animation, options)` (aliased as `generateStandaloneRuntimeHtml`) in `src/core/exportFormats.ts` emitting a single self-contained HTML5 document with zero external `<script src>`/`<link>` URLs, deduplicated SVG frame payloads (honoring `stepHold`), responsive `viewBox`, compact play/pause + loop HUD controls, `< 5 KB` inline `requestAnimationFrame` player script (`runtimeScriptBytes < 5120`), and `window.VectorStudioPlayer` (`play`, `pause`, `seek`, `setSpeed`)
- [x] T018 [P] [US3] Create `tests/unit/exportFormats.test.ts` verifying: `computeExportFrameTimestamps` (`loop: true`/`false`, custom `fps`, explicit `frames`, `> 600` rejection); spritesheet grid dimensions, non-overlapping tile coordinates, unique `<clipPath>` prefixes, and `.atlas.json` schema; valid `GIF89a` header (`GIF89a`) + trailer (`0x3b`) for both transparent and opaque RGBA frames; and standalone HTML self-containment (no external URLs), `stepHold` frame deduplication, `runtimeScriptBytes < 5120`, and `window.VectorStudioPlayer` presence

**Checkpoint**: User Story 3 pure multi-format export core is complete and independently verified.

---

## Phase 6: User Story 4 — CLI `vstudio export`, Extended `patch`, `validate`, & `inspect`

**Goal**: Deliver full headless CLI parity (`vstudio export`, extended `vstudio patch`, `vstudio validate`, `vstudio inspect`) with clean `--json` output, auto `mkdir -p`, and deterministic exit codes `0`/`1`/`2`.

**Independent Test**: `npx vitest run tests/unit/cliArgs.test.ts tests/integration/cliExport.test.ts tests/integration/cliValidate.test.ts tests/integration/cliInspect.test.ts tests/integration/cliPatch.test.ts` passes 100%.

- [x] T019 [P] [US4] Update `src/cli/types.ts` to add `"export"` to `SubcommandName`, `"INVALID_EASING" | "INVALID_STEP_HOLD"` to `DiagnosticCode`, and `ExportedOutputFile` + `ExportJsonOutput` interfaces per `data-model.md` §6.1 & §6.3
- [x] T020 [P] [US4] Update `src/cli/rasterize.ts` to add `rasterizeSvgToRgba(svg, options)` returning `{ rgba: Uint8Array; width: number; height: number }` directly from `@resvg/resvg-js` `rendered.pixels` (zero PNG encode/decode overhead for GIF frames)
- [x] T021 [US4] Update `src/cli/args.ts` to:
  - Parse `vstudio export <anim.json> --format <gif|spritesheet|runtime> --out <path> [--fps <n>] [--scale <factor> | --width <px>] [--frames <N>] [--cols <N>] [--padding <px>] [--background <color|transparent>] [--json]` (exiting `2` on missing required flags, unsupported `--format` including `webm` with browser-only hint, mutually exclusive `--scale` + `--width`, or invalid numeric flags)
  - Add parenthesis-aware `splitTopLevelCommas()` for `--set-keyframe` so `easing=cubic-bezier(0.34,1.56,0.64,1)` parses intact, and accept `cubic-bezier(...)` on `--easing`
  - Parse `--set-step-hold <N>`, `--set-meta stepHold=<N>`, `--bake-step-hold <N>`, and repeatable `--bake-spring <follower>:<driver>[:stiffness=...,damping=...,amplitude=...,lag=...]` on `vstudio patch`
- [x] T022 [US4] Create `src/cli/commands/export.ts` implementing `runExportCommand()` for `spritesheet` (rasterize via `rasterizeSvgToPng` + write `<out>` PNG and companion `<out-without-ext>.atlas.json`), `gif` (rasterize sampled SVG frames via `rasterizeSvgToRgba` + `encodeGifFrames`), and `runtime` (`exportStandaloneRuntimeHtml`), with auto `mkdir -p`, `--json` stdout purity, and exit codes `0` (ok), `1` (validation/rig/frame-cap/IO error), `2` (usage error including non-animation target)
- [x] T023 [P] [US4] Update `src/cli/commands/validate.ts` to map `[INVALID_EASING]` and `[INVALID_STEP_HOLD]` Zod issues to their dedicated `DiagnosticCode`s (`exit 1`)
- [x] T024 [P] [US4] Update `src/cli/commands/inspect.ts` to display `stepHold` (when `> 1`, e.g., `on 2s`) and track `cubic-bezier(...)` easing labels in compact text output and `--json`
- [x] T025 [US4] Update `src/cli/commands/patch.ts` to wire `--set-step-hold`, `--set-meta stepHold=...`, `--bake-step-hold`, and repeatable `--bake-spring` (loading referenced rig; rejecting rig/pose targets with exit `2`; validating and writing atomically without touching `rig.vstudio.json`)
- [x] T026 [US4] Update `src/cli/index.ts` to register the `export` subcommand and update CLI `--help` documentation for `export` and `patch`
- [x] T027 [P] [US4] Update `tests/unit/cliArgs.test.ts` with argument parsing tests for `vstudio export`, parenthesis-aware `--set-keyframe` with `cubic-bezier(...)`, `--set-step-hold`, `--bake-step-hold`, and `--bake-spring`
- [x] T028 [P] [US4] Create `tests/integration/cliExport.test.ts` testing `vstudio export` across `spritesheet` (`.png` + `.atlas.json` + auto `mkdir -p`), `gif` (transparent & opaque `GIF89a`), `runtime` (self-contained `.html`), `--json` stdout purity, exit `2` on `--format webm` / rig target / `--scale` + `--width`, and exit `1` on validation error / missing rig / `> 600` frames
- [x] T029 [P] [US4] Extend `tests/integration/cliValidate.test.ts`, `tests/integration/cliInspect.test.ts`, and `tests/integration/cliPatch.test.ts` covering `[INVALID_EASING]` / `[INVALID_STEP_HOLD]`, `inspect` `stepHold` & `cubic-bezier(...)` output, and `patch` `--set-step-hold`, `--bake-step-hold`, `--bake-spring`, `--set-keyframe` with `cubic-bezier(...)`, `--dry-run`, `--json`, and exit `2` on rig/pose targets

**Checkpoint**: Full headless CLI parity (`export`, `patch`, `validate`, `inspect`) is complete and verified via integration tests.

---

## Phase 7: Web Editor — Easing Curve Editor, On 1s/2s/3s Toggle, Add Spring Popover, & Export ▾ Menu

**Goal**: Deliver interactive visual animation polish tools in `TimelinePanel` and the unified multi-format **Export ▾** dropdown menu (including browser-native WebM) in `TopBar`, with single-Undo safety and zero unintended rig mutations.

**Independent Test**: `npm run typecheck && npm run build` succeeds cleanly; in the Web Editor, dragging P1/P2 in the curve editor, toggling On 1s/2s/3s, and baking spring follow-through each create a single Undo snapshot and leave `rig.vstudio.json` untouched; **Export ▾** lists all 5 formats with animated options disabled + tooltips in Rig/Pose modes and graceful WebM fallback when `MediaRecorder` is unavailable.

- [x] T030 [P] [US3] Create `src/editor/exportClient.ts` implementing browser-side Blob downloads for:
  - Spritesheet PNG (rasterized via SVG `Image` + `HTMLCanvasElement`) + companion `.atlas.json`
  - Animated GIF (rasterized per-frame RGBA from `HTMLCanvasElement` → `encodeGifFrames`) with `MAX_EXPORT_FRAMES` check
  - Standalone Web Player (`.html` via `exportStandaloneRuntimeHtml`)
  - WebM Video (`HTMLCanvasElement.captureStream()` + `MediaRecorder` `video/webm`, returning a structured unsupported fallback status message recommending GIF or Standalone HTML when `MediaRecorder`/`captureStream` is unavailable)
- [x] T031 [P] [US1] [US2] Update `src/editor/state/useStudioStore.ts` to add `setAnimationStepHold(stepHold: number)` and `bakeSpringIntoAnimation(options: SpringFollowThroughOptions)` (each pushing a single Undo snapshot, updating only the active animation state/dirty flag, and never marking `rig.vstudio.json` dirty)
- [x] T032 [P] [US1] Create `src/editor/components/EasingCurvePopover.tsx` rendering an interactive 2-handle SVG cubic-bezier graph (`x ∈ [0, 1]`, `y ∈ [-2, 3]` overshoot canvas padding), draggable P1/P2 handles, live animated preview dot, named easing buttons (`Linear`, `Ease In`, `Ease Out`, `Ease In-Out`, `Step`), and one-click cartoon presets (`Snappy`, `Overshoot`, `Anticipate`, `Bounce`), committing canonical `cubic-bezier(x1,y1,x2,y2)` updates in a single Undo snapshot
- [x] T033 [P] [US2] Create `src/editor/components/SpringBakePopover.tsx` rendering a compact **Add Spring** popover with Driver node selector, Follower `GroupNode` selector, Stiffness, Damping, Amplitude, and Lag inputs, inline validation / `noMotion` feedback, and a **Bake Spring** action calling `bakeSpringIntoAnimation()` in a single Undo snapshot
- [x] T034 [US1] [US2] Update `src/editor/components/TimelinePanel.tsx` to integrate:
  - Trigger button opening `EasingCurvePopover` when a numeric keyframe is selected (showing current easing/preset badge)
  - Segmented **On 1s / On 2s / On 3s** toggle in the transport bar wired to `setAnimationStepHold()`
  - **Add Spring** button in the Timeline header opening `SpringBakePopover`
- [x] T035 [US3] [US4] Update `src/editor/components/TopBar.tsx` to replace the single Export SVG button with an accessible **Export ▾** dropdown menu exposing **SVG (Current Frame)**, **Spritesheet (PNG + JSON)**, **Animated GIF**, **Standalone Web Player (.html)**, and **WebM Video** (animated options enabled in Animation mode and disabled with clear tooltips in Rig/Pose modes, plus busy/exporting indicator)
- [x] T036 [US1] [US2] [US3] [US4] Update `src/App.tsx` to wire `TopBar` **Export ▾** actions to `src/editor/exportClient.ts` (showing non-blocking status/error/fallback banners via `StatusBanner`) and pass `setAnimationStepHold` + `bakeSpringIntoAnimation` callbacks to `TimelinePanel`
- [x] T037 [P] [US1] [US2] [US3] [US4] Update `src/styles.css` with clean dark-studio styling for the `TopBar` **Export ▾** dropdown menu, `EasingCurvePopover` interactive SVG graph & preset pills, `On 1s / On 2s / On 3s` segmented toggle, and `SpringBakePopover` form controls

**Checkpoint**: Web Editor animation polish controls and multi-format Export menu are fully wired and styled.

---

## Phase 8: Polish & Cross-Cutting Verification

**Purpose**: End-to-end verification across TypeScript, full Vitest suite, production bundle, character validation, and CLI smoke tests.

- [x] T038 Run `npm run typecheck` and `npm test` across the entire repository; fix any type or test issues so 100% of unit and integration tests pass with zero regressions
- [x] T039 Run `npm run build` to verify clean Vite production bundle (including `gifenc` browser bundling) and CLI TypeScript build
- [x] T040 Run `vstudio validate characters/ --strict` and verify `0` errors and `0` warnings across all bundled characters (`SC-001`)
- [x] T041 Run end-to-end CLI smoke verification on `characters/starter-mascot/animations/wave.anim.json` (exporting `spritesheet`, `gif`, and `runtime` into a temp directory, and testing `vstudio patch --dry-run` with `--set-step-hold 2`, `--set-keyframe ... easing=cubic-bezier(0.34,1.56,0.64,1)`, and `--bake-spring antenna:head`) confirming clean JSON output and valid output artifacts
- [x] T042 Update `specs/009-animation-polish-export/checklists/requirements.md` to mark completed items after final verification

---

## Dependencies & Execution Order

### Phase Dependencies

1. **Phase 1 (Setup)**: Independent — starts immediately (`T001`–`T002`).
2. **Phase 2 (Foundational)**: Depends on Phase 1 (`T003` → `T004` → `T005`; `T006` parallel after `T003`). **Blocks Phases 3–7**.
3. **Phase 3 (US1 Core)**, **Phase 4 (US2 Core)**, and **Phase 5 (US3 Core)**: Can proceed sequentially in priority order or in parallel once Phase 2 finishes:
   - US1 (`T007`–`T010`): `evaluate.ts`, `inspect.ts`, `patch.ts`, unit tests.
   - US2 (`T011`–`T013`): `spring.ts` (uses `evaluateScene` from `T007`), `patch.ts` extension, unit tests.
   - US3 (`T014`–`T018`): `exportFormats.ts` (uses `evaluateScene`/`svgExport` + `gifenc`), unit tests.
4. **Phase 6 (US4 CLI)**: Depends on Phases 3, 4, and 5 (`T019`–`T029`).
5. **Phase 7 (Web Editor)**: Depends on Phases 3, 4, and 5 (`T030`–`T037`); can run in parallel with Phase 6.
6. **Phase 8 (Polish & Verification)**: Depends on Phases 6 and 7 (`T038`–`T042`).

### Parallel Opportunities

- Within Phase 2: `T006` (`serialize.ts`) runs in parallel with `T004`–`T005`.
- Within Phase 3: `T008` (`inspect.ts`), `T009` (`patch.ts`), and `T010` (tests) can run in parallel once `T007` lands.
- Across Phases 4 & 5: `src/core/spring.ts` (`T011`) and `src/core/exportFormats.ts` (`T014`–`T017`) touch completely disjoint files and can be built in parallel.
- Within Phase 6: `T019` (`cli/types.ts`) and `T020` (`cli/rasterize.ts`) run in parallel; `T023` (`validate.ts`) and `T024` (`inspect.ts`) run in parallel; all test files `T027`, `T028`, `T029` run in parallel.
- Within Phase 7: `T030` (`exportClient.ts`), `T031` (`useStudioStore.ts`), `T032` (`EasingCurvePopover.tsx`), `T033` (`SpringBakePopover.tsx`), and `T037` (`styles.css`) all touch disjoint files and can run in parallel before wiring in `T034`–`T036`.

### Implementation Strategy

- **MVP First**: Complete Phases 1–3 (`T001`–`T010`) to land cubic-bezier easing and "Animate on 2s" stepping with full core test coverage.
- **Core Capabilities**: Complete Phase 4 (`T011`–`T013`, spring follow-through) and Phase 5 (`T014`–`T018`, spritesheet/GIF/standalone HTML runtime).
- **Surface Parity**: Complete Phase 6 (`T019`–`T029`, CLI `export`/`patch`/`validate`/`inspect`) and Phase 7 (`T030`–`T037`, Web Editor popovers & Export ▾ menu).
- **Verify**: Run Phase 8 (`T038`–`T042`) for full regression, build, and Constitution compliance verification.
