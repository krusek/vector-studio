# Feature Specification: Animation Polish & Multi-Format Export

**Feature Branch**: `009-animation-polish-export`

**Created**: 2027-01-01

**Status**: Draft

**Input**: User description: "Animation Polish & Multi-Format Export for Vector Studio: extend easing with custom CSS-standard cubic-bezier curves (`src/core/easing.ts`, exact Newton-Raphson/bisection solver with `< 1e-5` precision, cartoon presets `snappy`/`overshoot`/`anticipate`/`bounceOut`, overshoot `y` support) and 'Animate on 2s' stepping (`stepHold` on `AnimationDocument` evaluated in `evaluateScene` + pure `bakeStepOnTwos` helper + Timeline visual cubic-bezier curve editor & On 1s/2s/3s toggle); add a pure secondary-motion spring follow-through baker (`src/core/spring.ts`, `bakeSpringFollowThrough` with damped harmonic oscillator, seamless `loop: true` warm-up pass, CLI `--bake-spring`, and Editor popover with single Undo); add multi-format animated export (`src/core/exportFormats.ts`) supporting Spritesheet PNG + `.atlas.json`, Animated GIF via pure-JS `gifenc`, Standalone Lightweight SVG/JS Web Runtime (`.html`), and Browser WebM Video (`captureStream` + `MediaRecorder` in Web Editor); plus full CLI (`vstudio export`, `vstudio patch --set-step-hold` / `--bake-spring` / `cubic-bezier(...)`, `vstudio validate` / `inspect`) and Visual Editor `TopBar` Export dropdown menu—100% backward-compatible with `schemaVersion: \"1.0\"`."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Custom Cubic-Bezier Easing & "Animate on 2s" Stepping Helpers (Priority: P1)

An animator or coding agent crafts snappy, expressive cartoon timing using custom cubic-bezier easing curves (including anticipation `< 0` and overshoot `> 1` via `y1`/`y2`) and stepped "Animate on 2s" / "On 3s" timing. In JSON files, `easing` remains a clean `schemaVersion: "1.0"` string supporting both existing named curves (`"linear" | "easeIn" | "easeOut" | "easeInOut" | "step"`) and CSS-standard `"cubic-bezier(x1,y1,x2,y2)"` curves (e.g., `"cubic-bezier(0.34,1.56,0.64,1)"`). An optional `stepHold?: number` field on `AnimationDocument` (default `1` = smooth on 1s; `2` = on 2s) quantizes evaluation time cleanly in `evaluateScene`, complemented by a pure `bakeStepOnTwos(animation, stepHold)` helper for explicit stepped keyframe baking. In the web editor's `TimelinePanel`, selecting a numeric keyframe opens an interactive 2-handle SVG cubic-bezier curve editor with live drag handles and one-click cartoon presets, alongside an **On 1s / On 2s / On 3s** toggle in the transport bar.

**Why this priority**: Expressive easing (overshoot, anticipation, snappy settles) and stepped cartoon timing ("on 2s") are the defining visual difference between robotic interpolation and lively mascot animation (Constitution Principles IV and VI). Encoding cubic-bezier curves as CSS-standard strings and `stepHold` as an optional integer keeps `schemaVersion: "1.0"` 100% backward-compatible and instantly readable by both humans and coding agents.

**Independent Test**: Run pure unit tests in `src/core/easing.ts` and `src/core/evaluate.ts` verifying: `parseCubicBezier` / `formatCubicBezier` round-tripping and validation; `evaluateCubicBezier(x1, y1, x2, y2, u)` accuracy within `< 1e-5` across standard, steep-tangent, anticipation (`y1 < 0`), and overshoot (`y2 > 1`) curves; all 4 cartoon presets (`snappy`, `overshoot`, `anticipate`, `bounceOut`); `quantizeAnimationTime` and `evaluateScene` with `stepHold: 2` and `stepHold: 3` across both `loop: true` and `loop: false` clips; and `bakeStepOnTwos` emitting clean deduplicated `"step"` keyframes. Then verify in the web editor that dragging P1/P2 handles in the Timeline curve popover updates keyframe easing in a single Undo step and toggling **On 2s** updates `animation.stepHold` without modifying `rig.vstudio.json`.

**Acceptance Scenarios**:

1. **Given** a numeric keyframe with `easing: "cubic-bezier(0.34,1.56,0.64,1)"` (`overshoot` preset), **When** `evaluateTrack` evaluates midway between keyframes (`rawT = 0.5`), **Then** `evaluateCubicBezier` returns a value `> 1.0` with `< 1e-5` solver error, producing smooth cartoon overshoot past the target value before settling cleanly to `1.0` at `rawT = 1.0`.
2. **Given** an `AnimationDocument` with `fps: 24`, `duration: 1.0`, `loop: true`, and `stepHold: 2`, **When** `evaluateScene` evaluates `t = 0` and `t = 1/24` (frame 1), **Then** both evaluate to the exact same quantized pose at `t = 0`, and `t = 2/24` and `t = 3/24` both evaluate to `t = 2/24`, delivering crisp 12-poses/sec cartoon stepping without modifying keyframes.
3. **Given** an `AnimationDocument` with `stepHold: 2` and `loop: false`, **When** `evaluateScene` evaluates at `t = duration`, **Then** it lands cleanly on the exact `duration` pose rather than stopping one step short.
4. **Given** any valid `AnimationDocument`, **When** `bakeStepOnTwos(animation, 2)` is called, **Then** it returns a new `AnimationDocument` whose numeric tracks contain deduplicated `"step"` keyframes at `2/fps` intervals, whose `stepHold` is cleared/omitted, and whose `variant` tracks are preserved untouched without mutating the input document.
5. **Given** Animation mode in the web editor with a numeric keyframe selected in `TimelinePanel`, **When** the user opens the Easing Curve Editor popover and drags the P1 or P2 control handle (including `y` overshoot outside `[0, 1]`) or clicks a cartoon preset (`Snappy`, `Overshoot`, `Anticipate`, `Bounce`), **Then** the keyframe's `easing` updates to the canonical `cubic-bezier(x1,y1,x2,y2)` string in a single Undo snapshot, the canvas preview reflects the new timing immediately, and `rig.vstudio.json` is never modified.
6. **Given** Animation mode in the web editor, **When** the user clicks **On 2s** in the Timeline transport bar, **Then** `animation.stepHold` is set to `2` in `.anim.json` (single Undo snapshot) and playback/scrubbing immediately steps on 2s.

---

### User Story 2 - Secondary Motion / Spring Follow-Through Helper (Priority: P1)

An animator or coding agent adds lively secondary motion—overlapping drag, whip, and settle—to appendages like antennae, hair tufts, ears, tails, or capes without hand-keying dozens of frames. A pure damped harmonic oscillator baker `bakeSpringFollowThrough(rig, animation, options)` in `src/core/spring.ts` samples a chosen driver node's world-space motion (`driverNodeId`), simulates spring physics (`stiffness`, `damping`, `amplitude`, `lag`) with an automatic warm-up pass when `animation.loop === true` so looping animations have zero seam pop, clamps results to any `followerNode.constraints?.rotation`, and writes clean, simplified standard `rotation` keyframes on `followerNodeId` into `.anim.json`. The helper is accessible both from the CLI (`vstudio patch <anim.json> --bake-spring ...`) and from a compact **Add Spring Follow-Through** popover in the Visual Editor (single Undo snapshot).

**Why this priority**: Secondary motion / follow-through is one of the highest-leverage principles of character animation, yet tedious to hand-keyframe. Baking spring physics into clean standard `rotation` keyframes preserves Vector Studio's declarative, editable `.anim.json` source of truth (Constitution Principles I, II, IV, and VI) without introducing opaque runtime physics state.

**Independent Test**: Run pure unit tests against `bakeSpringFollowThrough` in `src/core/spring.ts` using bundled rigs (`starter-mascot` `antenna` driven by `head`; `monkeysee` `tail_mid` driven by `body_root`) and synthetic rigs verifying: moving driver produces lagged overshoot and damped oscillation on follower; `loop: true` animation produces matching start (`t = 0`) and end (`t = duration`) follower rotations within `< 0.05°` (zero seam pop); `followerNode.constraints.rotation` limits are strictly respected; a stationary (0-motion) driver returns gracefully (`noMotion: true`) without writing noisy micro-keyframes; keyframe simplification keeps output tracks clean and sparse; and input rig/animation objects are never mutated.

**Acceptance Scenarios**:

1. **Given** an animated character whose `head` moves/rotates over `duration: 1.2s` (`loop: true`) and a child `antenna` group, **When** `bakeSpringFollowThrough(rig, animation, { followerNodeId: "antenna", driverNodeId: "head", stiffness: 120, damping: 14, amplitude: 0.45 })` runs, **Then** it returns a new `AnimationDocument` with a clean `rotation` track on `antenna` exhibiting visible follow-through lag and damped settle, and `antenna`'s rotation at `t = 0` matches `t = duration` within `< 0.05°`.
2. **Given** a follower node with `constraints: { rotation: { min: -35, max: 35 } }`, **When** `bakeSpringFollowThrough` runs with high `amplitude`, **Then** every generated keyframe value on `followerNodeId` is clamped within `[-35, 35]` with zero `NaN` values.
3. **Given** an animation where `driverNodeId` has zero world-space motion across `[0, duration]`, **When** `bakeSpringFollowThrough` runs, **Then** it completes without error, reports `noMotion: true`, and avoids writing noisy oscillation keyframes.
4. **Given** Animation mode in the web editor, **When** the user opens the **Add Spring** popover in the Timeline/Inspector, selects driver + follower nodes and parameters, and clicks **Bake Spring**, **Then** the baked `rotation` keyframes are written to `.anim.json` in a single Undo snapshot, `rig.vstudio.json` is untouched, and pressing `Ctrl+Z` restores the prior track completely.

---

### User Story 3 - Multi-Format Animated Export (`spritesheet`, `gif`, `runtime`, `webm`) (Priority: P1)

An animator, game developer, or coding agent exports any Vector Studio animation clip into production-ready animated formats without requiring FFmpeg or heavy native video binaries:
- **Spritesheet PNG + JSON Atlas (`spritesheet`)**: Packs sampled frames into a crisp transparent or opaque PNG grid (`cols`, `tileWidth`, `padding`) alongside a companion `.atlas.json` containing frame rectangles (`index`, `time`, `x`, `y`, `width`, `height`) and clip metadata (`duration`, `fps`, `loop`, `stepHold`, `width`, `height`) ready for Phaser, PixiJS, Godot, or HTML5 Canvas.
- **Animated GIF (`gif`)**: Encodes sampled RGBA frames using pure-JS `gifenc` (zero native binaries, identical behavior in Node CLI and browser) with accurate frame delay, transparency support (`background: "transparent"`), and loop control (`repeat: 0` for looping clips, `-1` for play-once).
- **Standalone Lightweight SVG/JS Web Runtime (`runtime`)**: Generates a single self-contained `.html` file (~5 KB inline JS player + deduplicated crisp vector SVG frames) that plays the animation smoothly at 60fps in any browser with zero external dependencies, honoring `loop` and `stepHold` and exposing simple playback controls + `window.VectorStudioPlayer`.
- **Browser WebM Video (`webm` in Web Editor)**: Captures frames via browser-native `HTMLCanvasElement.captureStream()` + `MediaRecorder` (`video/webm`) for instant `.webm` video download directly from the web editor, with a clear non-blocking fallback message if `MediaRecorder` is unavailable.

**Why this priority**: Constitution Technical Constraint #3 ("Standard Interop") requires animated outputs to target open web and media formats. Providing spritesheets + JSON atlases (games), GIFs (chat/docs/social), standalone vector HTML players (web embeds), and browser-native WebM (video) covers every real-world mascot delivery target with minimal dependency footprint.

**Independent Test**: Run pure unit tests in `src/core/exportFormats.ts` verifying: `computeExportFrameTimestamps` across `loop: true` / `loop: false`, custom `fps`, explicit `frames`, and `MAX_EXPORT_FRAMES` cap; `composeSpritesheetSvg` + `buildSpritesheetAtlas` geometry, non-overlapping tile coordinates, per-tile `<clipPath>` ID prefixing, and valid JSON atlas structure; `encodeAnimatedGif` producing a valid `GIF89a` binary buffer (`GIF89a` header + trailer `0x3b`) with both opaque and transparent backgrounds; and `generateStandaloneRuntimeHtml` producing a self-contained HTML5 document containing valid SVG frames, `< 5 KB` JS player code, zero external `<script src>`/`<link>` dependencies, and `stepHold` deduplication.

**Acceptance Scenarios**:

1. **Given** a valid rig and animation clip, **When** spritesheet export runs with `cols: 4`, `tileWidth: 256`, `padding: 2`, and `background: "transparent"`, **Then** it produces a valid PNG image with exact grid dimensions `(cols * tileWidth + (cols - 1) * padding) x (rows * tileHeight + (rows - 1) * padding)` and a companion `.atlas.json` whose `frames` array matches every tile's `(x, y, width, height, index, time)` and `meta` fields accurately.
2. **Given** a valid rig and animation clip with `loop: true` and `fps: 24`, **When** animated GIF export runs (both with `background: "transparent"` and with a hex background), **Then** it produces a valid `GIF89a` file with infinite loop (`repeat: 0`), non-zero frame count, frame delay `>= 20ms`, and valid palette quantization without throwing.
3. **Given** a valid rig and animation clip (including `clipBy`, `deformer`, `slot` swaps, `cubic-bezier` easing, and `stepHold`), **When** standalone runtime export runs, **Then** it outputs a single self-contained `.html` file with zero external URLs, an inline `<script>` player `< 5 KB` (excluding frame data), responsive crisp SVG playback honoring `fps`, `loop`, and `stepHold`, and `play()`/`pause()`/`seek(t)` controls.
4. **Given** Animation mode in a browser supporting `HTMLCanvasElement.captureStream` and `MediaRecorder`, **When** the user chooses **WebM Video** from the Export menu, **Then** the editor renders the animation frames and triggers a `.webm` download; when `MediaRecorder` is unsupported, it displays a clear, non-blocking fallback notice suggesting GIF or Standalone HTML export.

---

### User Story 4 - CLI `vstudio export`, Extended `vstudio patch`, & Visual Editor Export Menu (Priority: P2)

A coding agent exports animations headlessly from the terminal via `vstudio export <anim.json> --format gif|spritesheet|runtime --out <path> [--fps <n>] [--scale <s>] [--width <px>] [--frames <n>] [--cols <n>] [--padding <px>] [--background <color|transparent>] [--json]`, configures stepped timing via `vstudio patch <anim.json> --set-step-hold <1|2|3|4>` (or `--set-meta stepHold=<n>`), bakes secondary spring motion via `vstudio patch <anim.json> --bake-spring <follower>:<driver>[:stiffness=...,damping=...,amplitude=...,lag=...]`, and sets cubic-bezier keyframes via `--set-keyframe ... easing=cubic-bezier(x1,y1,x2,y2)` and `--easing cubic-bezier(x1,y1,x2,y2)`. In the Web Editor, `TopBar` offers a unified **Export ▾** dropdown menu exposing **SVG (Current Frame)**, **Spritesheet (PNG + JSON)**, **Animated GIF**, **Standalone Web Player (.html)**, and **WebM Video**.

**Why this priority**: Full CLI parity (`vstudio export`, `vstudio patch`, `vstudio validate`, `vstudio inspect`) keeps coding agents first-class citizens alongside human animators (Constitution Principle I), while the `TopBar` Export menu makes all multi-format exports 1-click accessible in the visual studio.

**Independent Test**: Run CLI integration tests for: `vstudio export` across `gif`, `spritesheet` (verifying both `.png` and `.atlas.json` creation + auto `mkdir -p`), and `runtime` (`.html`), `--json` stdout purity, invalid format (`webm` or unknown) exiting `2`, missing rig/validation errors exiting `1`, and frame cap exceeding `600` exiting `1`; `vstudio patch` with `--set-step-hold 2`, `--set-step-hold 1` (clearing `stepHold`), `--bake-spring antenna:head:stiffness=120,damping=14`, `--set-keyframe` with `easing=cubic-bezier(0.34,1.56,0.64,1)` (verifying commas inside parentheses parse cleanly), `--dry-run`, and `--json`; `vstudio validate` rejecting malformed `cubic-bezier(...)` (`INVALID_EASING`) and invalid `stepHold` (`INVALID_STEP_HOLD`); and `vstudio inspect` reporting `stepHold` and `cubic-bezier(...)` cleanly.

**Acceptance Scenarios**:

1. **Given** `characters/starter-mascot/animations/wave.anim.json`, **When** `vstudio export characters/starter-mascot/animations/wave.anim.json --format spritesheet --out /tmp/out/wave.png --cols 4 --width 256 --json` runs, **Then** it auto-creates `/tmp/out/`, writes `wave.png` and `wave.atlas.json`, prints valid JSON metadata on stdout (and nothing else), and exits `0`.
2. **Given** an animation file, **When** `vstudio export <anim.json> --format gif --out /tmp/out/wave.gif --fps 12 --background transparent --json` and `vstudio export <anim.json> --format runtime --out /tmp/out/wave.html --json` run, **Then** both files are created cleanly, valid JSON summaries are emitted on stdout, and exit code is `0`.
3. **Given** an animation file, **When** `vstudio patch <anim.json> --set-step-hold 2 --set-keyframe node=head,prop=rotation,time=0.5,value=12,easing=cubic-bezier(0.34,1.56,0.64,1) --bake-spring antenna:head:stiffness=140,damping=12,amplitude=0.5 --json` runs, **Then** `stepHold: 2`, the cubic-bezier keyframe, and the baked spring track are validated and written atomically without modifying `rig.vstudio.json`.
4. **Given** invalid CLI usage (`vstudio export` targeting a rig or pose, `--format webm`, both `--scale` and `--width`, `--set-step-hold` or `--bake-spring` on a rig/pose), **When** executed, **Then** the CLI exits `2` (`EXIT_USAGE_ERROR`) without writing any files.
5. **Given** the Web Editor `TopBar`, **When** the user clicks **Export ▾**, **Then** all 5 export options (**SVG (Current Frame)**, **Spritesheet (PNG + JSON)**, **Animated GIF**, **Standalone Web Player (.html)**, **WebM Video**) are displayed cleanly, with animated options enabled in Animation mode and clearly disabled with tooltips in Rig/Pose modes.

---

### Edge Cases

- **Cubic-bezier out-of-range or malformed parameters**:
  - `x1` and `x2` MUST lie in `[0, 1]` (monotonic time axis for single-valued $B_x^{-1}(u)$); `y1` and `y2` MUST lie in `[-2, 3]` (allows generous cartoon anticipation & overshoot without runaway distortion).
  - Non-finite values (`NaN`, `Infinity`), wrong argument counts, or out-of-range coordinates MUST fail schema validation with `[INVALID_EASING]` (`vstudio validate` exits `1`).
  - In the visual curve editor, dragging P1/P2 clamps `x` to `[0, 1]` and `y` to `[-2, 3]` smoothly without breaking the curve.
- **Commas inside `cubic-bezier(...)` in CLI `--set-keyframe`**:
  - `--set-keyframe node=head,prop=rotation,time=0.5,value=12,easing=cubic-bezier(0.34,1.56,0.64,1)` contains commas inside `cubic-bezier(...)`. CLI key-value parsing MUST split on top-level commas outside parentheses so `easing` parses intact.
- **`stepHold` interaction with `loop: true`, `loop: false`, and `time === duration`**:
  - When `stepHold` is omitted or `1`, `evaluateScene` evaluates at the exact unquantized `time`.
  - When `stepHold >= 2`, `quantizeAnimationTime(time, fps, stepHold, duration, loop)` quantizes `t` to `Math.floor((t * fps + 1e-9) / stepHold) * stepHold / fps`.
  - For `loop: false` and `time >= duration - 1e-9`, quantization returns exact `duration` so non-looping animations always reach their final pose.
  - For `loop: true` and `time > duration`, `time` wraps modulo `duration` before quantization; at `time === duration`, if `duration * fps` is an exact multiple of `stepHold` it evaluates `duration`, otherwise it holds the last stepped frame cleanly.
- **GIF transparency, palette quantization, and browser delay floor**:
  - When `background === "transparent"`, `gifenc` quantizes with `rgba4444` and registers a dedicated transparent palette index (`transparent: true, transparentIndex`) so alpha=0 pixels remain transparent.
  - When `background` is opaque, `gifenc` quantizes with `rgb565` (max 256 colors) for cleaner gradients/outlines.
  - GIF frame delay is clamped to `>= 20ms` (`2` centiseconds) because major browsers throttle `0ms`–`10ms` GIF delays to `100ms` (10fps).
- **Spritesheet & GIF frame count safety cap**:
  - Export frame counts exceeding `MAX_EXPORT_FRAMES = 600` (e.g., a 60s clip at 60fps = 3600 frames) are rejected with a clear diagnostic error (`EXIT_DOMAIN_ERROR` `1` in CLI; non-blocking error toast in Web Editor) suggesting lower `--fps` or `--frames`.
  - For `loop: true` clips, default frame sampling uses `N = Math.max(1, Math.round(duration * exportFps))` spanning `[0, duration)` (`i / exportFps`) so the loop wrap frame (`t === duration`) is NOT duplicated as a 2-frame stutter; for `loop: false`, default sampling spans `[0, duration]` inclusively (`N = Math.max(2, Math.round(duration * exportFps) + 1)`).
- **Spring follow-through on a 0-motion driver or invalid node targets**:
  - If `driverNodeId` does not move/rotate across `[0, duration]` (`max(|drive|) < 1e-6`), `bakeSpringFollowThrough` returns `noMotion: true` and leaves `followerNodeId`'s track clean without adding noisy micro-keyframes.
  - If `followerNodeId === driverNodeId`, either node does not exist in `rig`, or `followerNodeId` is not a `GroupNode`, `bakeSpringFollowThrough` throws/returns a structured domain error (`EXIT_DOMAIN_ERROR` `1` in CLI; inline validation message in Web Editor).
- **WebM recording unsupported or interrupted**:
  - If `typeof MediaRecorder === "undefined"` or `HTMLCanvasElement.prototype.captureStream` is missing (or no `video/webm` MIME type is supported), the Web Editor displays a clear non-blocking status message recommending Animated GIF or Standalone HTML export instead of throwing.
- **`vstudio validate` on `stepHold` and `cubic-bezier(...)`**:
  - Non-integer or `< 1` `stepHold` (e.g., `0`, `-2`, `1.5`, `"2"`) emits `[INVALID_STEP_HOLD]` and exits `1`.
  - Invalid `easing` string emits `[INVALID_EASING]` and exits `1`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST remain 100% backward-compatible with `schemaVersion: "1.0"` across `RigDocument`, `PoseDocument`, and `AnimationDocument`. Only one tiny pure-JS runtime dependency (`gifenc`) is permitted for GIF89a encoding (zero native binaries, zero FFmpeg).
- **FR-002**: System MUST extend `src/core/types.ts`:
  - `NamedEasingType = "linear" | "easeIn" | "easeOut" | "easeInOut" | "step"`
  - `CubicBezierEasing = \`cubic-bezier(${number},${number},${number},${number})\``
  - `EasingType = NamedEasingType | CubicBezierEasing`
  - Optional `stepHold?: number` on `AnimationDocument` (positive integer `>= 1`, omitted or `1` = smooth on 1s).
- **FR-003**: System MUST provide a pure, UI-independent easing & stepping module `src/core/easing.ts`:
  - `parseCubicBezier(easing: string): CubicBezierParams | null` accepting optional whitespace, enforcing finite `x1, x2 ∈ [0, 1]` and `y1, y2 ∈ [-2, 3]`.
  - `formatCubicBezier(x1, y1, x2, y2): CubicBezierEasing` formatting canonical compact strings (`cubic-bezier(0.34,1.56,0.64,1)`, up to 4 decimals, no `-0`, no spaces).
  - `isValidEasing(value: string): value is EasingType` validating named easings and `cubic-bezier(...)`.
  - `evaluateCubicBezier(x1, y1, x2, y2, u): number` using hybrid Newton-Raphson + bisection with `< 1e-5` precision across all `u ∈ [0, 1]`.
  - `EASING_PRESETS` containing curated cartoon curves: `snappy` (`cubic-bezier(0.2,0.9,0.2,1)`), `overshoot` (`cubic-bezier(0.34,1.56,0.64,1)`), `anticipate` (`cubic-bezier(0.36,-0.45,0.66,1)`), and `bounceOut` (`cubic-bezier(0.22,1.35,0.36,1)`).
  - `quantizeAnimationTime(time, fps, stepHold, duration, loop): number` implementing exact "animate on Ns" frame-hold quantization with clean `loop: false` endpoint landing.
  - `bakeStepOnTwos(animation: AnimationDocument, stepHold?: number): AnimationDocument` producing a new `AnimationDocument` with deduplicated `"step"` numeric keyframes and preserved `variant` tracks.
- **FR-004**: `evaluateEasing` and `evaluateScene` in `src/core/evaluate.ts` MUST delegate cubic-bezier easing evaluation to `src/core/easing.ts` and apply `quantizeAnimationTime` whenever `animation.stepHold && animation.stepHold > 1`.
- **FR-005**: Schema validation (`src/core/schema.ts`) and `vstudio validate` MUST validate:
  - `easing` strings via `isValidEasing` (emitting `[INVALID_EASING]` on failure, exit `1`);
  - `AnimationDocument.stepHold`, when present, as a positive finite integer `>= 1` (emitting `[INVALID_STEP_HOLD]` on failure, exit `1`).
- **FR-006**: System MUST provide a pure, UI-independent secondary-motion spring baker `src/core/spring.ts`:
  - `bakeSpringFollowThrough(rig: RigDocument, animation: AnimationDocument, options: SpringFollowThroughOptions): BakeSpringResult`
  - Validates `followerNodeId` (existing `GroupNode`), `driverNodeId` (existing node, `!== followerNodeId`), and finite parameter bounds (`stiffness ∈ (0, 2000]`, `damping ∈ [0, 200]`, `amplitude ∈ [-5, 5]`, `lag ∈ [0, 1]`).
  - Samples evaluated world-space motion of `driverNodeId` using fixed substeps (`4x` sample rate), integrates a damped harmonic oscillator, runs a `2 * duration` warm-up pass when `animation.loop === true` for seamless looping (`< 0.05°` seam delta), clamps output rotations to `followerNode.constraints?.rotation`, simplifies redundant collinear/flat keyframes (`toleranceDeg`, default `0.15°`), and returns a new `AnimationDocument` with standard `rotation` keyframes on `followerNodeId` (plus `keyframeCount`, `peakDeflectionDeg`, `noMotion`).
- **FR-007**: System MUST provide a pure, UI-independent multi-format export module `src/core/exportFormats.ts`:
  - `MAX_EXPORT_FRAMES = 600` and `computeExportFrameTimestamps(animation, options)` handling `loop: true` (`[0, duration)`) vs `loop: false` (`[0, duration]`), custom `fps`, explicit `frames`, and frame-cap validation.
  - `composeSpritesheetSvg(rig, animation, options)` and `buildSpritesheetAtlas(rig, animation, layout, timestamps, imageFilename)` producing a packed grid SVG (with per-tile `clipPath` ID prefixing and optional `padding`/`background`) and standard `.atlas.json` metadata.
  - `encodeAnimatedGif(frames: GifFrameInput[], options: GifEncodeOptions): Uint8Array` using `gifenc` with `rgba4444` transparency support (`transparent: true`), `rgb565` opaque quantization, `delay >= 20ms`, and `repeat: loop ? 0 : -1`.
  - `generateStandaloneRuntimeHtml(rig, animation, options)` generating a single self-contained `.html` file with zero external dependencies, deduplicated crisp SVG frames (respecting `stepHold`), an inline JS player `< 5 KB`, responsive scaling, play/pause + loop controls, and `window.VectorStudioPlayer` (`play`, `pause`, `seek`, `setSpeed`).
- **FR-008**: CLI `vstudio` MUST add a new `export` subcommand and extend `patch` & `inspect`:
  - `vstudio export <anim.json> --format <gif|spritesheet|runtime> --out <path> [--fps <n>] [--scale <factor> | --width <px>] [--frames <N>] [--cols <N>] [--padding <px>] [--background <color|transparent>] [--json]`:
    - Auto-creates output parent directories (`mkdir -p`).
    - For `spritesheet`: writes `<out>` PNG via `@resvg/resvg-js` AND companion `<out-without-ext>.atlas.json`.
    - For `gif`: rasterizes frames via `@resvg/resvg-js` and encodes via `encodeAnimatedGif`.
    - For `runtime`: writes self-contained `.html` via `generateStandaloneRuntimeHtml`.
    - Emits clean JSON on stdout with `--json` (zero extra stdout chatter); exits `0` on success, `1` on validation/domain/frame-cap error, `2` on usage error (including `--format webm` or non-animation targets).
  - `vstudio patch <anim.json>`:
    - `--set-step-hold <N>` (positive integer `>= 1`; `1` removes `stepHold`; also supported via `--set-meta stepHold=<N>`);
    - `--bake-step-hold <N>` (integer `>= 2`; invokes `bakeStepOnTwos`);
    - `--bake-spring <follower>:<driver>[:stiffness=...,damping=...,amplitude=...,lag=...]` (repeatable; animation-only);
    - Parenthesis-aware comma splitting in `--set-keyframe` so `easing=cubic-bezier(x1,y1,x2,y2)` parses cleanly, plus `--easing cubic-bezier(x1,y1,x2,y2)`.
  - `vstudio inspect <anim.json>` includes `stepHold` (when `> 1`) in compact text output and `--json`, and preserves `cubic-bezier(...)` easing labels.
- **FR-009**: The Web Editor MUST provide visual animation polish and multi-format export controls:
  - `TimelinePanel` interactive **Easing Curve Editor** popover when a numeric keyframe is selected: 2-handle draggable SVG cubic-bezier graph (supporting `y` overshoot outside `[0, 1]`), one-click named + cartoon preset buttons (`Snappy`, `Overshoot`, `Anticipate`, `Bounce`), live preview dot, and single Undo snapshot.
  - `TimelinePanel` **On 1s / On 2s / On 3s** stepping toggle in the transport bar updating `animation.stepHold` (single Undo snapshot).
  - Compact **Add Spring** (Secondary Motion) popover in `TimelinePanel` / Inspector allowing selection of Driver node, Follower node, Stiffness, Damping, Amplitude, and Lag, baking clean `rotation` keyframes in a single Undo snapshot without modifying `rig.vstudio.json`.
  - `TopBar` **Export ▾** dropdown menu with **SVG (Current Frame)**, **Spritesheet (PNG + JSON)**, **Animated GIF**, **Standalone Web Player (.html)**, and **WebM Video** (`HTMLCanvasElement.captureStream` + `MediaRecorder` with graceful unsupported fallback).

### Key Entities

- **Cubic-Bezier Easing (`CubicBezierEasing`)**: CSS-standard string `"cubic-bezier(x1,y1,x2,y2)"` stored directly in `NumericKeyframe.easing`, with `x1, x2 ∈ [0, 1]` and `y1, y2 ∈ [-2, 3]`.
- **Animation Step Hold (`AnimationDocument.stepHold`)**: Optional positive integer (`>= 1`, default `1`) controlling frame-hold quantization during evaluation ("on 1s", "on 2s", "on 3s").
- **Spring Follow-Through Config (`SpringFollowThroughOptions`)**: Declarative physics bake parameters `{ followerNodeId, driverNodeId, stiffness?, damping?, amplitude?, lag?, sampleFps?, toleranceDeg? }` producing standard `rotation` keyframes in `.anim.json`.
- **Spritesheet Atlas (`SpritesheetAtlas`)**: Companion `.atlas.json` metadata `{ schemaVersion: "1.0", meta: { image, character, animation, duration, fps, loop, stepHold, frameCount, cols, rows, tileWidth, tileHeight, padding, width, height }, frames: [{ index, time, x, y, width, height }] }`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of pre-existing `schemaVersion: "1.0"` rig, pose, and animation files and all existing unit/CLI tests pass with zero regressions, and `vstudio validate characters/ --strict` passes with `0` errors and `0` warnings.
- **SC-002**: Pure unit tests for `src/core/easing.ts` verify `< 1e-5` cubic-bezier solver accuracy across monotonic, steep, anticipation, and overshoot curves, exact `quantizeAnimationTime` stepping on 1s/2s/3s for looping and non-looping clips, and `bakeStepOnTwos` deduplication.
- **SC-003**: Pure unit tests for `src/core/spring.ts` verify realistic lagged follow-through oscillation, `< 0.05°` loop seam continuity when `loop: true`, `constraints.rotation` clamping, and graceful `noMotion: true` handling on stationary drivers.
- **SC-004**: Pure unit tests and CLI integration tests for `src/core/exportFormats.ts` and `vstudio export` verify valid PNG + `.atlas.json` spritesheets, valid `GIF89a` animated GIFs (both transparent and opaque), self-contained `< 5 KB`-runtime standalone `.html` players with zero external dependencies, `--json` stdout purity, auto `mkdir -p`, and exit codes `0`/`1`/`2`.
- **SC-005**: CLI integration tests for `vstudio patch` (`--set-step-hold`, `--bake-step-hold`, `--bake-spring`, `--set-keyframe` with `cubic-bezier(...)`) and `vstudio validate` (`INVALID_EASING`, `INVALID_STEP_HOLD`) pass 100%.
- **SC-006**: In the Web Editor, animators can drag cubic-bezier handles in `TimelinePanel`, toggle **On 1s / On 2s / On 3s**, bake spring follow-through in a single Undo step, and export SVG, Spritesheet (PNG + JSON), Animated GIF, Standalone Web Player (`.html`), and WebM Video from the `TopBar` **Export ▾** menu without mutating `rig.vstudio.json`.

## Assumptions

- **Schema Version Stability**: `cubic-bezier(x1,y1,x2,y2)` fits inside the existing `easing` string field and `stepHold` is optional on `AnimationDocument`, preserving `schemaVersion: "1.0"` with zero migration required.
- **Single Pure-JS GIF Dependency**: `gifenc` (~4 KB pure JS, zero native binaries, MIT licensed) is used for GIF89a palette quantization and encoding in both Node CLI and browser, avoiding FFmpeg or native C++ build dependencies.
- **WebM Scope**: WebM video encoding uses browser-native `captureStream()` + `MediaRecorder` in the Web Editor only; headless CLI video encoding (FFmpeg/MP4/WebM) is intentionally excluded to keep the CLI lightweight and zero-native-binary (Constitution Principle V — YAGNI).
- **Standalone Web Runtime Strategy**: Embedding deduplicated, pre-evaluated crisp SVG frame snapshots driven by a tiny `< 5 KB` inline JS `requestAnimationFrame` player guarantees 100% visual parity with `clipBy`, curve `deformer`s, swap `slot`s, `zIndex`, `cubic-bezier` easing, and `stepHold` without duplicating the full scene evaluator into every exported HTML file.

## Clarifications

### Session 2027-01-01 (Autonomous Clarification Pass 1 — Schema Representation, Spring Model, Export Formats & CLI)

- **Cubic-Bezier Representation in `schemaVersion: "1.0"`**:
  - **Decision**: Use CSS-standard string syntax `"cubic-bezier(x1,y1,x2,y2)"` directly inside `NumericKeyframe.easing` (e.g., `"cubic-bezier(0.34,1.56,0.64,1)"`), rather than an object union `{ type: "cubicBezier", ... }`. Accept optional whitespace on parse and serialize compactly without spaces (`round4`, no `-0`).
  - **Rationale**: Zero structural change to `schemaVersion: "1.0"`, immediately readable by humans and AI agents, seamlessly compatible with existing CLI `--easing` flags, and matches universal web/CSS conventions.
- **Spring Follow-Through Physics & Storage**:
  - **Decision**: Implement `bakeSpringFollowThrough` as a pure damped harmonic oscillator that samples the driver node's evaluated world-space linear + angular acceleration at `4x` substeps, runs a `2 * duration` warm-up pass when `animation.loop === true` so `t = 0` and `t = duration` meet seamlessly (`< 0.05°`), clamps to `followerNode.constraints?.rotation`, simplifies redundant points (`toleranceDeg = 0.15°`), and writes standard `rotation` keyframes into `.anim.json`.
  - **Rationale**: Keeps `.anim.json` 100% declarative and editable by hand or agent (Constitution Principles I and VI) with zero opaque runtime physics state, while delivering natural cartoon follow-through.
- **GIF Encoder Selection**:
  - **Decision**: Use `gifenc` (pure JS/TS, ~4 KB, zero native binaries) for both Node CLI (`vstudio export --format gif`) and Web Editor GIF export.
  - **Rationale**: Runs identically in Node and browser with zero FFmpeg/native compilation overhead and supports both transparent (`rgba4444`) and opaque (`rgb565`) palette quantization.
- **Standalone Web Runtime Architecture (`--format runtime`)**:
  - **Decision**: Emit a single self-contained `.html` file containing deduplicated pre-rendered SVG frame payloads (honoring `stepHold` so held frames aren't duplicated) + a `< 5 KB` inline JS `requestAnimationFrame` player with play/pause, loop, responsive `viewBox`, and `window.VectorStudioPlayer` API.
  - **Rationale**: Guarantees 100% visual fidelity with every Vector Studio feature (`clipBy`, LBS curve `deformer`s, swap `slot`s, `zIndex`, `cubic-bezier`) while keeping runtime JS tiny and dependency-free.

### Session 2027-01-01 (Autonomous Clarification Pass 2 — Edge Cases, Bounds, CLI Parsing & Validation)

- **Cubic-Bezier Coordinate Bounds**:
  - **Decision**: Enforce `x1, x2 ∈ [0, 1]` (guaranteeing monotonic time mapping so $B_x(s) = u$ has a unique solution in `[0, 1]`) and `y1, y2 ∈ [-2, 3]` (supporting generous cartoon anticipation `< 0` and overshoot `> 1` while preventing extreme numerical blowup). Out-of-range or malformed strings fail validation with `[INVALID_EASING]`.
  - **Rationale**: Prevents non-invertible cubic-bezier loops while enabling full cartoon squash/stretch/overshoot curves.
- **CLI `--set-keyframe` Comma Parsing with `cubic-bezier(...)`**:
  - **Decision**: Parse `--set-keyframe` key-value pairs using parenthesis-aware comma splitting (`splitTopLevelCommas`) so `easing=cubic-bezier(0.34,1.56,0.64,1)` is not split on the inner commas.
  - **Rationale**: Keeps the existing ergonomic `--set-keyframe node=...,prop=...,time=...,value=...,easing=...` CLI syntax working seamlessly with `cubic-bezier(...)`.
- **`stepHold` Interaction with `loop: true`, `loop: false`, and `time === duration`**:
  - **Decision**:
    - `stepHold` omitted or `1`: unquantized `time`.
    - `stepHold >= 2`: if `!loop && time >= duration - 1e-9`, return exact `duration`; if `loop && time > duration`, wrap `((time % duration) + duration) % duration` first; then quantize `stepIndex = Math.floor((t * fps + 1e-9) / stepHold)` and return `Math.min(duration, (stepIndex * stepHold) / fps)`.
  - **Rationale**: Non-looping clips always reach their exact final pose, while looping clips hold crisp on-2s/on-3s intervals without a jarring 1-frame end stutter.
- **GIF Transparency, Quantization & Frame Delay Floor**:
  - **Decision**: Use `format: "rgba4444"` with `transparent: true` + `transparentIndex` when `background === "transparent"`, and `format: "rgb565"` when opaque. Clamp GIF frame delay to `Math.max(20, Math.round(1000 / exportFps))` ms (`>= 2` centiseconds) to avoid browser 100ms delay throttling. Set `repeat: animation.loop ? 0 : -1`.
  - **Rationale**: Ensures crisp transparent mascot GIFs play at the intended frame rate across all browsers and chat clients.
- **Spritesheet & GIF Frame Count Cap & Loop Wrap Deduplication**:
  - **Decision**: Enforce `MAX_EXPORT_FRAMES = 600` (exit `1` in CLI, clear error toast in Web Editor). Default frame sampling uses `N = Math.max(1, Math.round(duration * exportFps))` over `[0, duration)` when `loop: true` (no duplicate wrap frame) and `N = Math.max(2, Math.round(duration * exportFps) + 1)` over `[0, duration]` when `loop: false`.
  - **Rationale**: Prevents accidental OOM on long/high-fps clips and guarantees silky seamless loop playback in game engines and GIFs.
- **Spring Follow-Through on 0-Motion Driver**:
  - **Decision**: If `max(|drive|) < 1e-6` across `[0, duration]`, `bakeSpringFollowThrough` returns `noMotion: true` and does not write noisy micro-keyframes.
  - **Rationale**: Prevents polluting `.anim.json` with meaningless zero-amplitude tracks when a user picks an un-animated driver node.
- **`vstudio validate` Error Codes**:
  - **Decision**: Emit `[INVALID_EASING]` for any easing string failing `isValidEasing` (both named and `cubic-bezier(...)` syntax/bounds) and `[INVALID_STEP_HOLD]` for any `stepHold` that is not a positive finite integer `>= 1` (`vstudio validate` exits `1`).
  - **Rationale**: Matches Vector Studio's existing bracketed diagnostic error code convention (`[INVALID_CLIP_TARGET]`, `[INVALID_ROTATION_LIMIT]`, `[INVALID_TRANSLATE_LOCK]`) for deterministic agent troubleshooting.
