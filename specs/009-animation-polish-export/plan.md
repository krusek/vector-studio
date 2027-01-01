# Implementation Plan: Animation Polish & Multi-Format Export

**Branch**: `009-animation-polish-export` | **Date**: 2027-01-01 | **Spec**: [spec.md](./spec.md)

## Summary

Feature `009-animation-polish-export` upgrades Vector Studio's animation authoring and delivery pipeline while remaining **100% backward-compatible with `schemaVersion: "1.0"`**:

1. **Custom Cubic-Bezier Easing & "Animate on 2s" Stepping** (`src/core/easing.ts`, `src/core/evaluate.ts`, `src/core/schema.ts`):
   - Extend `EasingType` with CSS-standard `"cubic-bezier(x1,y1,x2,y2)"` strings (`x1, x2 ∈ [0, 1]`, `y1, y2 ∈ [-2, 3]` for anticipation & overshoot), solved via hybrid Newton-Raphson + bisection to `< 1e-5` precision, plus curated cartoon presets (`snappy`, `overshoot`, `anticipate`, `bounceOut`).
   - Add optional `stepHold?: number` (`>= 1`, default `1`) on `AnimationDocument`, applied deterministically in `evaluateScene()` via `quantizeAnimationTime()`, alongside a pure `bakeStepOnTwos()` helper for explicit stepped keyframe baking.
2. **Secondary Motion / Spring Follow-Through Baker** (`src/core/spring.ts`):
   - Pure damped harmonic oscillator baker `bakeSpringFollowThrough()` sampling evaluated world-space motion of a driver node at `4x` substeps, running a `2 * duration` warm-up pass when `animation.loop === true` (`< 0.05°` loop seam delta), clamping to `followerNode.constraints?.rotation`, simplifying redundant points, and writing standard `rotation` keyframes into `.anim.json`.
3. **Multi-Format Animated Export** (`src/core/exportFormats.ts`, `src/cli/commands/export.ts`, `src/editor/exportClient.ts`):
   - **Spritesheet PNG + `.atlas.json`**: Packed vector grid via `exportSpritesheetSvg()` + `@resvg/resvg-js` (Node CLI) / HTML5 Canvas (Browser), plus standard JSON atlas metadata.
   - **Animated GIF (GIF89a)**: Pure-JS `gifenc` (~4 KB, zero native binaries, identical in Node CLI & Browser) with `rgba4444` transparency (`transparent: true`), `rgb565` opaque quantization, `>= 20ms` frame delay floor, and `repeat: loop ? 0 : -1`.
   - **Standalone SVG/JS Web Runtime (`.html`)**: Single self-contained HTML5 file with deduplicated SVG frames (honoring `stepHold`), `< 5 KB` inline `requestAnimationFrame` player, responsive `viewBox`, controls, and `window.VectorStudioPlayer`.
   - **WebM Video (Browser only)**: Native `HTMLCanvasElement.captureStream()` + `MediaRecorder` (`video/webm`) in the Web Editor with graceful non-blocking fallback when unsupported.
4. **Full CLI & Visual Editor Parity**:
   - New `vstudio export` subcommand (`gif | spritesheet | runtime`), extended `vstudio patch` (`--set-step-hold`, `--bake-step-hold`, `--bake-spring`, parenthesis-aware `--set-keyframe` for `cubic-bezier(...)`), extended `vstudio validate` (`[INVALID_EASING]`, `[INVALID_STEP_HOLD]`), and `vstudio inspect` (`stepHold`).
   - Web Editor `TimelinePanel` interactive 2-handle SVG Easing Curve popover + **On 1s / On 2s / On 3s** toggle + **Add Spring** popover (single Undo snapshot), and `TopBar` **Export ▾** dropdown menu.

## Technical Context

**Language/Version**: TypeScript 5.7 (strict mode), Node.js 22 (ESM), React 19  
**Primary Dependencies**:
- Existing: `zod` (`^3.24.1`), `@resvg/resvg-js` (`^2.6.2`), `react` / `react-dom` (`^19.0.0`), `lucide-react` (`^0.469.0`), `vite` (`^6.0.6`), `vitest` (`^2.1.8`)
- **1 New Pure-JS Runtime Dependency**: `gifenc` (`^1.0.3`, ~4 KB MIT-licensed pure JS/TS GIF89a quantizer & encoder, zero native binaries, works identically in Node CLI and browser)

**Storage**: Local-first modular JSON files on disk (`rig.vstudio.json`, `poses/*.pose.json`, `animations/*.anim.json`) with deterministic 2-space formatting; exported artifacts written to user-specified paths (CLI) or browser Blob downloads (Web Editor).  
**Testing**: Vitest (`npm test` — unit tests in `tests/unit/` + CLI/file-sync integration tests in `tests/integration/`) + `npm run typecheck` + `npm run build` + `vstudio validate characters/ --strict`.  
**Target Platform**: Node.js 22 CLI (`vstudio`) + Modern Desktop/Mobile Web Browsers (Vite web editor + standalone bundle).  
**Project Type**: Single TypeScript project (`src/core` shared pure library + `src/cli` headless agent CLI + `src/editor` React visual studio).  
**Performance Goals**:
- Cubic-bezier solver: `< 1e-5` error in `<= 8` Newton-Raphson iterations + bisection fallback (`< 1 µs` per evaluation).
- Spring follow-through bake: `< 50 ms` for a 5s clip at 24fps (`4x` substeps + `2x` loop warm-up).
- Standalone runtime inline JS: `< 5 KB` (excluding SVG frame payloads), 60fps `requestAnimationFrame` playback.
- Frame safety cap: `MAX_EXPORT_FRAMES = 600` enforced across CLI and browser exports.

**Constraints**:
- 100% backward-compatible with `schemaVersion: "1.0"` (zero migration required).
- Zero FFmpeg or native video binaries; WebM is browser-native only.
- Editing animations (easing, `stepHold`, spring bake) MUST NEVER mutate `rig.vstudio.json`.
- All `--json` CLI commands MUST emit pure JSON on `stdout` with zero extraneous log output.

**Scale/Scope**: 3 new core modules, 1 new CLI command, 1 browser export helper, 2 new editor popovers, targeted updates across existing core/CLI/editor modules, and full unit + integration test coverage.

## Constitution Check

*Checked against Vector Studio Constitution **v1.1.0** (Ratified 2026-12-30).*

| Principle / Constraint | Status | Verification / Design Alignment |
| --- | --- | --- |
| **I. Agent-Native, Modular File-Based Source of Truth** | PASS | `cubic-bezier(x1,y1,x2,y2)` is a clean CSS-standard string in `NumericKeyframe.easing`; `stepHold` is an optional integer on `AnimationDocument`; spring follow-through bakes directly into standard, hand-editable `rotation` keyframes in `.anim.json` with zero opaque physics blobs. Full CLI parity via `vstudio export` & `vstudio patch`. |
| **II. Round-Trip Safety** | PASS | All animation polish edits (easing curves, `stepHold`, spring bake) write solely to `.anim.json` and never touch `rig.vstudio.json`. `pruneAnimationDocument()` preserves `stepHold`, `cubic-bezier(...)` strings, and unknown passthrough fields. |
| **III. Hierarchical Groups & Pivots as First-Class Primitives** | PASS | `bakeSpringFollowThrough()` samples world-space motion from the evaluated parent–child transform hierarchy (`evaluateScene`) and writes local `rotation` keyframes onto a `GroupNode` pivot, respecting `constraints.rotation`. |
| **IV. Character & Mascot North Star** | PASS | Overshoot/anticipation easing, "Animate on 2s" stepping, and spring follow-through directly serve expressive 2D mascot animation (ears, antennae, tails, limbs, hair tufts). |
| **V. Lean, Incremental Slices (YAGNI)** | PASS | Adds only 1 tiny pure-JS dep (`gifenc`, ~4 KB) for GIF89a. Excludes FFmpeg/native video encoders (browser-native WebM only). Standalone runtime embeds deduplicated pre-evaluated SVG frames with a `< 5 KB` JS player instead of duplicating the scene evaluator. |
| **VI. Deterministic Evaluation & Testability** | PASS | All math and export composition (`src/core/easing.ts`, `src/core/spring.ts`, `src/core/exportFormats.ts`) live in pure, UI-independent modules with deterministic unit tests shared by both CLI and Web Editor. |
| **Technical Constraint: Modular Project File Formats (`schemaVersion: "1.0"`)** | PASS | Zero breaking schema changes; existing v1.0 files validate and evaluate identically. |
| **Technical Constraint: Standard Interop** | PASS | Exports standard PNG + `.atlas.json`, GIF89a, self-contained HTML5/SVG, and browser WebM. |

**Gate Result**: **PASS** — Zero Constitution violations.

## Project Structure

### Documentation (this feature)

```text
specs/009-animation-polish-export/
├── spec.md                      # Feature specification & clarifications
├── plan.md                      # This implementation plan
├── data-model.md                # Exact TypeScript, Zod, & CLI contracts
├── checklists/
│   └── requirements.md          # Requirements, edge-case & Constitution checklist
└── tasks.md                     # Task breakdown (created by /speckit-tasks)
```

### Source Code (repository root)

#### New Files to Create
```text
src/
├── core/
│   ├── easing.ts                # Cubic-bezier parser/formatter/solver, cartoon presets, quantizeAnimationTime, bakeStepOnTwos
│   ├── spring.ts                # Pure damped harmonic oscillator baker (bakeSpringFollowThrough) + keyframe simplifier
│   └── exportFormats.ts         # computeExportFrameTimestamps, exportSpritesheetSvg, buildSpritesheetAtlas, encodeGifFrames, exportStandaloneRuntimeHtml
├── cli/
│   └── commands/
│       └── export.ts            # `vstudio export` subcommand (spritesheet, gif, runtime)
└── editor/
    ├── exportClient.ts          # Browser-side rasterizer + Spritesheet/GIF/Runtime/WebM download helpers
    └── components/
        ├── EasingCurvePopover.tsx   # Interactive 2-handle SVG cubic-bezier curve editor + cartoon presets
        └── SpringBakePopover.tsx    # Compact Secondary Motion / Spring Follow-Through popover

tests/
├── unit/
│   ├── easing.test.ts           # Cubic-bezier solver accuracy, presets, quantizeAnimationTime, bakeStepOnTwos
│   ├── spring.test.ts           # Spring follow-through oscillation, loop seam < 0.05°, rotation clamp, 0-motion driver
│   └── exportFormats.test.ts    # Timestamps/frame cap, spritesheet SVG + atlas, GIF89a transparent/opaque, standalone HTML < 5 KB JS
└── integration/
    └── cliExport.test.ts        # `vstudio export` (spritesheet, gif, runtime), `--json`, auto mkdir -p, exit codes 0/1/2
```

#### Existing Files to Update
```text
package.json                     # Add `gifenc` dependency
src/
├── core/
│   ├── types.ts                 # NamedEasingType, CubicBezierEasing, EasingType, AnimationDocument.stepHold
│   ├── schema.ts                # EasingTypeSchema ([INVALID_EASING]), AnimationDocumentSchema.stepHold ([INVALID_STEP_HOLD])
│   ├── evaluate.ts              # Delegate cubic-bezier to src/core/easing.ts; apply quantizeAnimationTime when stepHold > 1
│   ├── serialize.ts             # Omit stepHold when <= 1 during pruneAnimationDocument (keep clean JSON)
│   ├── inspect.ts               # Surface stepHold (when > 1) in AnimationInspectionSummary & compact text formatter
│   └── patch.ts                 # AnimationPatchOp additions: set-step-hold, bake-step-hold, bake-spring; set-meta stepHold support
├── cli/
│   ├── types.ts                 # SubcommandName += "export", DiagnosticCode += "INVALID_EASING" | "INVALID_STEP_HOLD", ExportJsonOutput
│   ├── args.ts                  # Parse `export` subcommand; patch `--set-step-hold`, `--bake-step-hold`, `--bake-spring`; splitTopLevelCommas for `--set-keyframe`
│   ├── index.ts                 # Register `export` subcommand & updated help text for `export` and `patch`
│   ├── rasterize.ts             # Add `rasterizeSvgToRgba()` returning raw RGBA Uint8Array directly from Resvg `rendered.pixels` (zero PNG re-decode overhead for GIF)
│   └── commands/
│       ├── validate.ts          # Map [INVALID_EASING] and [INVALID_STEP_HOLD] schema issues to dedicated DiagnosticCodes
│       ├── inspect.ts           # Include stepHold in animation inspect text/JSON output
│       └── patch.ts             # Wire --set-step-hold, --bake-step-hold, --bake-spring (loads referenced rig), and cubic-bezier easing
├── editor/
│   ├── state/useStudioStore.ts  # Add setAnimationStepHold(), bakeSpringIntoAnimation() (single Undo snapshot each, anim-only dirty flag)
│   └── components/
│       ├── TimelinePanel.tsx    # Integrate EasingCurvePopover trigger on numeric keyframe selection, On 1s/2s/3s toggle, and SpringBakePopover button
│       └── TopBar.tsx           # Replace single Export SVG button with Export ▾ dropdown menu (SVG, Spritesheet, GIF, Standalone HTML, WebM)
├── App.tsx                      # Wire TopBar Export ▾ handlers (using exportClient.ts) and TimelinePanel stepHold / spring bake callbacks
└── styles.css                   # Styling for Export dropdown menu, EasingCurvePopover SVG graph, On 1s/2s/3s segmented toggle, and SpringBakePopover

tests/
├── unit/
│   ├── evaluate.test.ts         # Add cubic-bezier & stepHold evaluation tests
│   ├── schema.test.ts           # Add INVALID_EASING & INVALID_STEP_HOLD tests
│   ├── patch.test.ts            # Add set-step-hold, bake-step-hold, bake-spring, cubic-bezier patch tests
│   └── cliArgs.test.ts          # Add `vstudio export` & parenthesis-aware `--set-keyframe` arg parsing tests
└── integration/
    ├── cliValidate.test.ts      # Add INVALID_EASING & INVALID_STEP_HOLD CLI validation tests
    ├── cliInspect.test.ts       # Add stepHold & cubic-bezier inspect output tests
    └── cliPatch.test.ts         # Add --set-step-hold, --bake-step-hold, --bake-spring, cubic-bezier CLI patch tests
```

**Structure Decision**: Preserve Vector Studio's existing single-project three-layer architecture (`src/core` pure math/schema/export, `src/cli` Node agent CLI, `src/editor` React UI). Every algorithmic capability lives in `src/core` so both `vstudio` CLI and the Web Editor share identical deterministic behavior.

## Key Technical Decisions

### 1. Cubic-Bezier Solver (`src/core/easing.ts`)
- Polynomial form for $B_x(s)$ and $B_y(s)$ with $P_0 = (0, 0)$ and $P_3 = (1, 1)$:
  - $B_x(s) = ((a_x s + b_x) s + c_x) s$, where $c_x = 3 x_1$, $b_x = 3(x_2 - x_1) - c_x$, $a_x = 1 - c_x - b_x$.
  - Derivative $B_x'(s) = (3 a_x s + 2 b_x) s + c_x$.
- Given input $u \in [0, 1]$:
  - Endpoints $u \le 0 \Rightarrow 0$, $u \ge 1 \Rightarrow 1$.
  - Linear fast-path when $|x_1 - y_1| < 10^{-9}$ and $|x_2 - y_2| < 10^{-9}$.
  - Up to 8 Newton-Raphson iterations starting at $s = u$ whenever $|B_x'(s)| \ge 10^{-6}$, stopping when $|B_x(s) - u| < 10^{-6}$.
  - Guaranteed monotonic bisection fallback over $[0, 1]$ (up to 30 iterations, tolerance $10^{-6}$) for steep/flat tangents ($x_1 = 0$ or $x_2 = 1$).
  - Returns $B_y(s)$ directly (unclamped, preserving anticipation $< 0$ and overshoot $> 1$).

### 2. "Animate on 2s" Quantization & Baking (`src/core/easing.ts`)
- `quantizeAnimationTime(time, fps, stepHold, duration, loop)`:
  - If `!stepHold || stepHold <= 1 || fps <= 0 || duration <= 0`, returns `time`.
  - If `!loop && time >= duration - 1e-9`, returns `duration` (exact final pose).
  - If `loop`: normalizes `t = time === duration ? duration : ((time % duration) + duration) % duration`.
  - Computes `stepIndex = Math.floor((t * fps + 1e-9) / stepHold)` and returns `Math.min(duration, (stepIndex * stepHold) / fps)`.
- `bakeStepOnTwos(animation, stepHold = 2)`:
  - Samples every numeric track at quantized intervals `k * stepHold / fps` across `[0, duration]` (always including `0` and, for `loop: false`, `duration`).
  - Emits `"step"` keyframes, deduplicating consecutive equal values (`|v - prev| < 1e-6`), removes `stepHold`, and preserves `variant` tracks untouched.

### 3. Spring Follow-Through Physics (`src/core/spring.ts`)
- Samples `driverNodeId`'s evaluated world transform (evaluating with `stepHold: undefined` so stepped animations do not inject stairstep acceleration spikes, while preserving `animation.stepHold` on the returned document) at `dt = 1 / (sampleFps * 4)` (`4x` fixed substeps) across `[0, duration]`.
- Extracts world-space driver pivot position $(p_x, p_y)$ and world rotation $\theta_d$ (derived from `Math.atan2(worldMatrix.b, worldMatrix.a)` in degrees, unwrapped continuously across $\pm 180^\circ$).
- Computes combined drive signal from finite-difference world linear acceleration (scaled by canvas diagonal) and angular acceleration, projected into a signed torque impulse scaled by `amplitude` and optional `lag` phase delay (`lag * 0.25s`).
- Integrates damped harmonic oscillator:
  $$\ddot{\phi} = -k (\phi - \phi_{\text{rest}}) - c \dot{\phi} + \tau_{\text{drive}}$$
  using semi-implicit Euler at fixed `subDt`.
- When `animation.loop === true`, runs a `2 * duration` warm-up pass before recording `[0, duration]` so the oscillator reaches periodic steady state (`|phi(0) - phi(duration)| < 0.05°`, with an exact endpoint blend if numerical residual exists).
- Clamps every sampled angle to `followerNode.constraints?.rotation` (`min`/`max`).
- If `max(|drive|) < 1e-6`, returns `{ animation, keyframeCount: 0, peakDeflectionDeg: 0, noMotion: true }` without altering tracks.
- Simplifies the recorded curve using Ramer–Douglas–Peucker (`toleranceDeg`, default `0.15°`) while preserving local extrema, writing standard `linear` `rotation` keyframes on `followerNodeId` (replacing any existing `rotation` track on `followerNodeId`).

### 4. Multi-Format Export (`src/core/exportFormats.ts` & `src/cli/rasterize.ts`)
- **Shared `gifenc` encoding**: `encodeGifFrames()` uses `quantize(rgba, 256, { format: transparent ? "rgba4444" : "rgb565", oneBitAlpha: transparent })` + `applyPalette()` + `GIFEncoder().writeFrame(..., { palette, delay, transparent, transparentIndex, repeat })`. Delay is clamped to `Math.max(20, Math.round(1000 / fps))`.
- **Node CLI RGBA rasterization**: Add `rasterizeSvgToRgba()` to `src/cli/rasterize.ts` reading `rendered.pixels` directly from `@resvg/resvg-js` (already RGBA `Uint8Array`), avoiding an extra PNG encode/decode cycle per GIF frame.
- **Spritesheet SVG composition**: `exportSpritesheetSvg()` lays out `N` tiles in a `cols x rows` grid of `(tileWidth x tileHeight)` with `padding`, calling `renderFrameInnerSvg()` (from `src/core/svgExport.ts`) with unique per-tile `idPrefix: "f" + i + "_"` so `<clipPath>` IDs never collide across tiles.
- **Standalone Runtime HTML**: Deduplicates consecutive identical frames (e.g., when `stepHold > 1` or static holds) into a compact frame table `F[]` + timeline index map `I[]` and embeds a minified, zero-dependency `< 5 KB` JS player exposing `window.VectorStudioPlayer`.

## Complexity Tracking

No Constitution Check violations.

| Addition | Justification | Simpler Alternative Rejected Because |
| --- | --- | --- |
| `gifenc` (~4 KB pure JS) | Required by FR-001/FR-007 for GIF89a LZW + palette quantization with transparency in both Node CLI and browser | Hand-writing median-cut/NeuQuant palette quantization + LZW bit-packing from scratch is error-prone and adds >400 LOC of tricky binary codec code; FFmpeg violates zero-native-binary constraint |
