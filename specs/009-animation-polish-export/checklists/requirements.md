# Feature Checklist: Animation Polish & Multi-Format Export (`009-animation-polish-export`)

**Created**: 2027-01-01 | **Spec**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md) | **Data Model**: [data-model.md](../data-model.md)

Use this checklist to verify completeness across functional requirements, edge cases, backward compatibility, and Vector Studio Constitution v1.1.0 compliance.

---

## 1. Backward Compatibility & Dependencies (FR-001)

- [x] All existing `schemaVersion: "1.0"` rig, pose, and animation files in `characters/` validate with `0` errors and `0` warnings under `vstudio validate characters/ --strict`.
- [x] All pre-existing unit and integration tests pass with zero regressions.
- [x] Only one new runtime dependency is added to `package.json`: pure-JS `gifenc` (zero FFmpeg, zero native C++/video binaries).
- [x] `pruneAnimationDocument()` omits `stepHold` when `undefined` or `<= 1`, keeping untouched animation files byte-compatible.

---

## 2. Cubic-Bezier Easing & "Animate on 2s" Stepping (FR-002, FR-003, FR-004, FR-005)

- [x] `src/core/types.ts` defines `NamedEasingType`, `CubicBezierEasing`, `EasingType`, and optional `AnimationDocument.stepHold?: number`.
- [x] `parseCubicBezier()` accepts optional whitespace, rejects non-finite numbers, wrong arity, `x1, x2 ∉ [0, 1]`, and `y1, y2 ∉ [-2, 3]`.
- [x] `formatCubicBezier()` emits compact canonical strings (`cubic-bezier(0.34,1.56,0.64,1)`), max 4 decimals, no `-0`, no spaces.
- [x] `evaluateCubicBezier()` solves $B_x(s) = u$ via hybrid Newton-Raphson + bisection with `< 1e-5` error across monotonic, steep-tangent (`x1=0`/`x2=1`), anticipation (`y1 < 0`), and overshoot (`y2 > 1`) curves, without clamping output $y$.
- [x] `EASING_PRESETS` exports `snappy`, `overshoot`, `anticipate`, and `bounceOut` with exact spec values.
- [x] `quantizeAnimationTime()` returns exact `time` when `stepHold` is omitted/`1`; steps cleanly on 2s/3s when `stepHold >= 2`; lands on exact `duration` for `loop: false` at `t >= duration - 1e-9`; wraps modulo `duration` for `loop: true` when `t > duration`.
- [x] `evaluateEasing()` and `evaluateScene()` in `src/core/evaluate.ts` delegate cubic-bezier evaluation and `stepHold` quantization to `src/core/easing.ts`.
- [x] `bakeStepOnTwos()` returns a new `AnimationDocument` with deduplicated `"step"` numeric keyframes, cleared `stepHold`, preserved `variant` tracks, and zero mutation of the input document.
- [x] `src/core/schema.ts` and `vstudio validate` emit `[INVALID_EASING]` for malformed/out-of-bounds easing strings and `[INVALID_STEP_HOLD]` for non-integer or `< 1` `stepHold` values (exit `1`).

---

## 3. Secondary Motion / Spring Follow-Through (FR-006)

- [x] `bakeSpringFollowThrough()` in `src/core/spring.ts` validates `followerNodeId` (must exist and be a `GroupNode`), `driverNodeId` (must exist and `!== followerNodeId`), and parameter bounds (`stiffness ∈ (0, 2000]`, `damping ∈ [0, 200]`, `amplitude ∈ [-5, 5]`, `lag ∈ [0, 1]`).
- [x] Samples driver world-space motion at `4x` fixed substeps and integrates a damped harmonic oscillator.
- [x] Runs a `2 * duration` warm-up pass when `animation.loop === true` so follower rotation at `t = 0` matches `t = duration` within `< 0.05°`.
- [x] Clamps all baked follower rotations strictly to `followerNode.constraints?.rotation` (`min`/`max`) with zero `NaN` values.
- [x] Detects stationary drivers (`max(|drive|) < 1e-6`), returns `noMotion: true`, and avoids writing noisy micro-keyframes.
- [x] Simplifies redundant keyframes (`toleranceDeg = 0.15°`) while preserving peaks/overshoots and never mutates input `rig` or `animation`.

---

## 4. Multi-Format Animated Export (FR-007)

- [x] `computeExportFrameTimestamps()` enforces `MAX_EXPORT_FRAMES = 600`, samples `[0, duration)` without duplicate wrap frame when `loop: true`, and samples `[0, duration]` inclusively when `loop: false`.
- [x] `exportSpritesheetSvg()` + `buildSpritesheetAtlas()` pack frames into a non-overlapping `cols x rows` grid with exact dimensions `(cols * tileWidth + (cols - 1) * padding) x (rows * tileHeight + (rows - 1) * padding)`, per-tile `<clipPath>` ID prefixes (`idPrefix`), and valid `schemaVersion: "1.0"` `.atlas.json`.
- [x] `encodeGifFrames()` produces valid `GIF89a` buffers (`GIF89a` header + `0x3b` trailer) using `gifenc`: `rgba4444` + `transparent: true` + `transparentIndex` for transparent backgrounds, `rgb565` for opaque backgrounds, frame delay `>= 20ms`, and `repeat: loop ? 0 : -1`.
- [x] `exportStandaloneRuntimeHtml()` emits a single self-contained HTML5 file with zero external `<script src>`/`<link>` URLs, deduplicated SVG frames honoring `stepHold`, inline JS player `< 5 KB`, responsive `viewBox`, play/pause + loop controls, and `window.VectorStudioPlayer` (`play`, `pause`, `seek`, `setSpeed`).
- [x] `rasterizeSvgToRgba()` in `src/cli/rasterize.ts` extracts RGBA pixels directly from `@resvg/resvg-js` for fast headless GIF encoding.

---

## 5. CLI Parity: `export`, `patch`, `validate`, `inspect` (FR-008)

- [x] `vstudio export <anim.json> --format <gif|spritesheet|runtime> --out <path>` auto-creates parent directories (`mkdir -p`) and writes `.png` + `.atlas.json` (spritesheet), `.gif` (gif), or `.html` (runtime).
- [x] `vstudio export --json` prints valid `ExportJsonOutput` on stdout with zero extraneous stdout chatter.
- [x] `vstudio export` exits `0` on success, `1` on domain/validation/rig-missing/frame-cap (`> 600`) error, and `2` on usage error (including `--format webm`, non-animation target, or `--scale` + `--width` together).
- [x] `vstudio patch <anim.json>` supports `--set-step-hold <N>` (and `--set-meta stepHold=<N>`), `--bake-step-hold <N>`, repeatable `--bake-spring <follower>:<driver>[:...]`, and `--easing cubic-bezier(...)`.
- [x] CLI `--set-keyframe` uses parenthesis-aware comma splitting (`splitTopLevelCommas`) so `easing=cubic-bezier(0.34,1.56,0.64,1)` parses cleanly.
- [x] Using animation-only patch flags (`--set-step-hold`, `--bake-step-hold`, `--bake-spring`) on a rig or pose exits `2` without writing files.
- [x] `vstudio inspect <anim.json>` reports `stepHold` (when `> 1`) and `cubic-bezier(...)` labels in both compact text and `--json`.

---

## 6. Web Editor UX & State Safety (FR-009)

- [x] `TimelinePanel` displays an interactive 2-handle SVG **Easing Curve Editor** popover when a numeric keyframe is selected, supporting P1/P2 drag (`x ∈ [0, 1]`, `y ∈ [-2, 3]`), cartoon presets (`Snappy`, `Overshoot`, `Anticipate`, `Bounce`), live preview dot, and single Undo snapshot.
- [x] `TimelinePanel` transport bar includes an **On 1s / On 2s / On 3s** stepping toggle updating `animation.stepHold` in a single Undo snapshot.
- [x] `TimelinePanel` includes a compact **Add Spring** popover (Driver, Follower, Stiffness, Damping, Amplitude, Lag) that bakes `rotation` keyframes in a single Undo snapshot and restores cleanly on `Ctrl+Z`.
- [x] `TopBar` provides an **Export ▾** dropdown menu with **SVG (Current Frame)**, **Spritesheet (PNG + JSON)**, **Animated GIF**, **Standalone Web Player (.html)**, and **WebM Video** (animated options enabled in Animation mode, disabled with tooltips in Rig/Pose modes).
- [x] Browser WebM export uses `HTMLCanvasElement.captureStream()` + `MediaRecorder` (`video/webm`) and displays a clear non-blocking fallback message recommending GIF or Standalone HTML when unsupported.
- [x] None of the animation polish or export actions in the Web Editor ever mark `rig.vstudio.json` dirty or write to it.

---

## 7. Constitution v1.1.0 Compliance

- [x] **Principle I (Agent-Native Source of Truth)**: All new features are stored declaratively in `.anim.json` with full CLI parity.
- [x] **Principle II (Round-Trip Safety)**: Rig files remain untouched during animation edits; passthrough metadata preserved.
- [x] **Principle III (Hierarchical Groups & Pivots)**: Spring follow-through operates on hierarchical world transforms and local group pivots.
- [x] **Principle IV (Character & Mascot North Star)**: Expressive overshoot/anticipation curves, on-2s stepping, and secondary motion directly target 2D character animation.
- [x] **Principle V (Lean / YAGNI)**: Minimal footprint (`gifenc` only; no FFmpeg; `< 5 KB` standalone player).
- [x] **Principle VI (Deterministic Evaluation & Testability)**: Pure, UI-independent modules in `src/core/` with comprehensive Vitest unit + integration tests.
