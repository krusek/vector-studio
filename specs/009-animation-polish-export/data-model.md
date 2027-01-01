# Data Model & Contracts: Animation Polish & Multi-Format Export

**Feature**: `009-animation-polish-export` | **Date**: 2027-01-01 | **Schema Version**: `"1.0"` (100% Backward-Compatible)

---

## 1. Core TypeScript Types (`src/core/types.ts`)

### 1.1 Easing Types

```ts
export type NamedEasingType =
  | "linear"
  | "easeIn"
  | "easeOut"
  | "easeInOut"
  | "step";

export type CubicBezierEasing =
  `cubic-bezier(${number},${number},${number},${number})`;

export type EasingType = NamedEasingType | CubicBezierEasing;

export const NAMED_EASING_TYPES: readonly NamedEasingType[] = [
  "linear",
  "easeIn",
  "easeOut",
  "easeInOut",
  "step",
] as const;

/** Preserved for backward compatibility with existing callers/UI dropdowns. */
export const EASING_TYPES: readonly NamedEasingType[] = NAMED_EASING_TYPES;
```

### 1.2 `AnimationDocument` Extension

```ts
export interface AnimationDocument {
  schemaVersion: "1.0";
  type: "animation";
  name: string;
  rig: string;
  duration: number;
  fps: number;
  loop: boolean;
  /**
   * Optional frame-hold stepping factor ("Animate on Ns").
   * Positive integer >= 1. Omitted or 1 = smooth on 1s; 2 = on 2s; 3 = on 3s.
   */
  stepHold?: number;
  tracks: AnimationTrack[];
}
```

> **Backward Compatibility**: `stepHold` is optional and omitted by `pruneAnimationDocument()` when `<= 1` or `undefined`. Existing `schemaVersion: "1.0"` files without `stepHold` parse and evaluate identically.

---

## 2. Zod Validation Schemas (`src/core/schema.ts`)

### 2.1 `EasingTypeSchema`

```ts
export const EasingTypeSchema: z.ZodType<EasingType> = z
  .string()
  .superRefine((value, ctx) => {
    if (!isValidEasing(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `[INVALID_EASING] Invalid easing "${value}". Expected one of linear, easeIn, easeOut, easeInOut, step, or cubic-bezier(x1,y1,x2,y2) with x1,x2 in [0, 1] and y1,y2 in [-2, 3].`,
      });
    }
  }) as unknown as z.ZodType<EasingType>;
```

### 2.2 `AnimationDocumentSchema` (`stepHold` validation)

```ts
export const AnimationDocumentSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    type: z.literal("animation"),
    name: z.string().min(1),
    rig: z.string().min(1),
    duration: finiteNumber.positive("Animation duration must be positive"),
    fps: finiteNumber.positive("Animation fps must be positive"),
    loop: z.boolean(),
    stepHold: z.any().optional(),
    tracks: z.array(AnimationTrackSchema),
  })
  .passthrough()
  .superRefine((doc, ctx) => {
    if (doc.stepHold !== undefined) {
      if (
        typeof doc.stepHold !== "number" ||
        !Number.isFinite(doc.stepHold) ||
        !Number.isInteger(doc.stepHold) ||
        doc.stepHold < 1
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["stepHold"],
          message: `[INVALID_STEP_HOLD] Animation stepHold must be a finite integer >= 1 (received ${JSON.stringify(doc.stepHold)}).`,
        });
      }
    }
  });
```

> Using `z.any().optional()` + `.superRefine(...)` mirrors `lockTranslate` in `NodeConstraintsSchema` so non-number types (e.g., `"2"`, `null`, `1.5`, `0`, `-2`) reliably produce the deterministic `[INVALID_STEP_HOLD]` diagnostic code in `vstudio validate`.

---

## 3. Easing & Stepping Module (`src/core/easing.ts`)

```ts
export interface CubicBezierParams {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type EasingPresetName =
  | "snappy"
  | "overshoot"
  | "anticipate"
  | "bounceOut";

export const EASING_PRESETS: Readonly<Record<EasingPresetName, CubicBezierEasing>> = {
  snappy: "cubic-bezier(0.2,0.9,0.2,1)",
  overshoot: "cubic-bezier(0.34,1.56,0.64,1)",
  anticipate: "cubic-bezier(0.36,-0.45,0.66,1)",
  bounceOut: "cubic-bezier(0.22,1.35,0.36,1)",
} as const;

/** Coordinate bounds enforced by parser, schema, and UI handles. */
export const CUBIC_BEZIER_X_MIN = 0;
export const CUBIC_BEZIER_X_MAX = 1;
export const CUBIC_BEZIER_Y_MIN = -2;
export const CUBIC_BEZIER_Y_MAX = 3;

/** Parses `cubic-bezier(x1, y1, x2, y2)` with optional whitespace; returns null if malformed or out of bounds. */
export function parseCubicBezier(easing: string): CubicBezierParams | null;

/** Formats canonical compact string `cubic-bezier(x1,y1,x2,y2)` (<= 4 decimals, no `-0`, no spaces). */
export function formatCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): CubicBezierEasing;

/** Type guard validating named easings and in-bounds cubic-bezier(...) strings. */
export function isValidEasing(value: string): value is EasingType;

/**
 * Evaluates cubic-bezier(x1,y1,x2,y2) at normalized time u in [0, 1].
 * Hybrid Newton-Raphson (<= 8 iters) + bisection fallback (< 1e-5 error).
 * Output is unclamped to support anticipation (< 0) and overshoot (> 1).
 */
export function evaluateCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  u: number,
): number;

/**
 * Quantizes evaluation time for "Animate on Ns" stepping.
 * - stepHold <= 1 or undefined: returns exact `time`.
 * - loop === false && time >= duration - 1e-9: returns exact `duration`.
 * - loop === true && time > duration: wraps modulo `duration` first.
 * - Otherwise: Math.min(duration, Math.floor((t * fps + 1e-9) / stepHold) * stepHold / fps).
 */
export function quantizeAnimationTime(
  time: number,
  fps: number,
  stepHold: number | undefined,
  duration: number,
  loop: boolean,
): number;

/**
 * Returns a new AnimationDocument with numeric tracks baked to deduplicated "step"
 * keyframes at `stepHold / fps` intervals, `stepHold` cleared, and `variant` tracks preserved.
 * Never mutates the input document.
 */
export function bakeStepOnTwos(
  animation: AnimationDocument,
  stepHold?: number,
): AnimationDocument;
```

---

## 4. Secondary Motion / Spring Follow-Through (`src/core/spring.ts`)

```ts
export interface SpringFollowThroughOptions {
  /** Target GroupNode ID receiving baked `rotation` keyframes. */
  followerNodeId: string;
  /** Source RigNode ID whose evaluated world-space motion drives the spring (must !== followerNodeId). */
  driverNodeId: string;
  /** Spring stiffness constant in (0, 2000]. Default: 120. */
  stiffness?: number;
  /** Velocity damping constant in [0, 200]. Default: 14. */
  damping?: number;
  /** Drive torque multiplier in [-5, 5] (negative inverts sway direction). Default: 0.45. */
  amplitude?: number;
  /** Optional phase lag in [0, 1] (maps to 0..0.25s sample offset). Default: 0. */
  lag?: number;
  /** Sampling rate in Hz before simplification. Defaults to animation.fps. */
  sampleFps?: number;
  /** Ramer-Douglas-Peucker simplification tolerance in degrees (>= 0). Default: 0.15. */
  toleranceDeg?: number;
}

export interface SpringFollowThroughResult {
  /** New AnimationDocument with baked `rotation` track on `followerNodeId` (input never mutated). */
  animation: AnimationDocument;
  /** Number of keyframes written to `followerNodeId`'s rotation track (0 if noMotion). */
  keyframeCount: number;
  /** Maximum absolute deflection in degrees relative to follower's rest rotation. */
  peakDeflectionDeg: number;
  /** True when driver exhibited negligible world-space motion (`max(|drive|) < 1e-6`). */
  noMotion: boolean;
}

/** Alias matching spec FR-006 naming. */
export type BakeSpringResult = SpringFollowThroughResult;

/**
 * Simulates a damped harmonic oscillator driven by `driverNodeId`'s world-space motion
 * and bakes clean, constraint-clamped `rotation` keyframes onto `followerNodeId`.
 * Runs a 2 * duration warm-up pass when `animation.loop === true` (< 0.05 deg seam delta).
 * Throws Error on invalid node IDs, non-group follower, self-drive, or out-of-range options.
 */
export function bakeSpringFollowThrough(
  rig: RigDocument,
  animation: AnimationDocument,
  options: SpringFollowThroughOptions,
): SpringFollowThroughResult;
```

---

## 5. Multi-Format Export (`src/core/exportFormats.ts`)

### 5.1 Core Export Types & Frame Sampling

```ts
/** Headless / core animated export formats (CLI + Browser). */
export type ExportFormat = "gif" | "spritesheet" | "runtime";

/** Full Web Editor export menu formats (includes static SVG & browser-only WebM). */
export type EditorExportFormat = "svg" | ExportFormat | "webm";

export const MAX_EXPORT_FRAMES = 600;

export interface ExportFrameTimestampOptions {
  /** Override sampling FPS (defaults to animation.fps). */
  fps?: number;
  /** Explicit frame count override (mutually exclusive with fps-derived count). */
  frames?: number;
}

/**
 * Computes frame sample timestamps in seconds:
 * - Explicit `frames`: N evenly spaced samples (loop: `[0, duration)`, non-loop: `[0, duration]`).
 * - Default: `loop: true` => `N = Math.max(1, Math.round(duration * exportFps))` over `[0, duration)`.
 *            `loop: false` => `N = Math.max(2, Math.round(duration * exportFps) + 1)` over `[0, duration]`.
 * Throws Error if computed count exceeds `MAX_EXPORT_FRAMES` (600) or inputs are invalid.
 */
export function computeExportFrameTimestamps(
  animation: AnimationDocument,
  options?: ExportFrameTimestampOptions,
): number[];
```

### 5.2 Spritesheet SVG + JSON Atlas

```ts
export interface SpritesheetExportOptions extends ExportFrameTimestampOptions {
  /** Columns in the grid (default: 4, integer >= 1). */
  cols?: number;
  /** Single tile width in pixels (default: rig.canvas.width or scaled width). */
  tileWidth?: number;
  /** Scale multiplier applied to rig.canvas dimensions (exclusive with tileWidth). */
  scale?: number;
  /** Inter-tile padding in pixels (default: 0, integer >= 0). */
  padding?: number;
  /** Background override (`"transparent"` or CSS color; defaults to rig.canvas.background). */
  background?: string;
}

export interface SpritesheetLayout {
  cols: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  padding: number;
  width: number;
  height: number;
  frameCount: number;
}

export interface SpritesheetAtlasFrame {
  index: number;
  time: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpritesheetAtlasMeta {
  image: string;
  character: string;
  animation: string;
  duration: number;
  fps: number;
  loop: boolean;
  stepHold: number;
  frameCount: number;
  cols: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  padding: number;
  width: number;
  height: number;
}

export interface SpritesheetAtlas {
  schemaVersion: "1.0";
  meta: SpritesheetAtlasMeta;
  frames: SpritesheetAtlasFrame[];
}

export interface SpritesheetSvgResult {
  svg: string;
  layout: SpritesheetLayout;
  timestamps: number[];
}

/** Composes all sampled animation frames into a packed vector SVG grid with per-tile clipPath ID prefixes. */
export function exportSpritesheetSvg(
  rig: RigDocument,
  animation: AnimationDocument,
  options?: SpritesheetExportOptions,
): SpritesheetSvgResult;

/** Builds the companion `.atlas.json` object matching the composed grid layout. */
export function buildSpritesheetAtlas(
  rig: RigDocument,
  animation: AnimationDocument,
  layout: SpritesheetLayout,
  timestamps: number[],
  imageFilename: string,
): SpritesheetAtlas;
```

### 5.3 Animated GIF Encoding (`gifenc`)

```ts
export interface GifFrameInput {
  /** Tightly packed RGBA pixels (`width * height * 4` bytes). */
  rgba: Uint8Array;
  width: number;
  height: number;
  /** Optional per-frame delay override in ms (clamped >= 20ms). */
  delayMs?: number;
}

export interface GifEncodeOptions {
  /** Target playback FPS used to compute default frame delay (clamped >= 20ms). */
  fps: number;
  /** True => repeat: 0 (infinite loop); False => repeat: -1 (play once). */
  loop: boolean;
  /** True when background === "transparent" (uses rgba4444 + transparentIndex). */
  transparent: boolean;
  /** Maximum palette colors in [2, 256]. Default: 256. */
  maxColors?: number;
}

/** Encodes RGBA frames into a valid GIF89a binary buffer via pure-JS `gifenc`. */
export function encodeGifFrames(
  frames: GifFrameInput[],
  options: GifEncodeOptions,
): Uint8Array;
```

### 5.4 Standalone SVG/JS Web Runtime (`.html`)

```ts
export interface StandaloneRuntimeOptions extends ExportFrameTimestampOptions {
  /** Background override (`"transparent"` or CSS color; defaults to rig.canvas.background). */
  background?: string;
  /** Document `<title>` (defaults to `${rig.name} — ${animation.name}`). */
  title?: string;
  /** Show compact play/pause + loop HUD controls (default: true). */
  controls?: boolean;
}

export interface StandaloneRuntimeResult {
  html: string;
  frameCount: number;
  uniqueFrameCount: number;
  runtimeScriptBytes: number;
  timestamps: number[];
}

/**
 * Generates a single self-contained HTML5 file with zero external URLs,
 * deduplicated SVG frame payloads (honoring stepHold), responsive viewBox,
 * inline `< 5 KB` requestAnimationFrame player, and `window.VectorStudioPlayer` API.
 */
export function exportStandaloneRuntimeHtml(
  rig: RigDocument,
  animation: AnimationDocument,
  options?: StandaloneRuntimeOptions,
): StandaloneRuntimeResult;
```

> **Aliases**: For seamless alignment with spec FR-007 references, `exportFormats.ts` also exports `composeSpritesheetSvg = exportSpritesheetSvg`, `encodeAnimatedGif = encodeGifFrames`, and `generateStandaloneRuntimeHtml = exportStandaloneRuntimeHtml`.

---

## 6. CLI Contracts (`src/cli/`)

### 6.1 `vstudio export`

**Syntax**:
```text
vstudio export <anim.json> --format <gif|spritesheet|runtime> --out <path>
  [--fps <n>]
  [--scale <factor> | --width <px>]
  [--frames <N>]
  [--cols <N>]
  [--padding <px>]
  [--background <color|transparent>]
  [--json]
```

**Exit Codes**:
- `0` (`EXIT_OK`): Export succeeded and all output files written (parent dirs auto-created via `mkdir -p`).
- `1` (`EXIT_DOMAIN_ERROR`): Validation failure, missing/invalid referenced rig, frame count `> 600` (`MAX_EXPORT_FRAMES`), or file I/O failure.
- `2` (`EXIT_USAGE_ERROR`): Missing `--format` or `--out`, unsupported `--format` (including `webm` with helpful browser-only note), target is a rig/pose instead of an animation, mutually exclusive `--scale` + `--width`, or invalid numeric flags.

**`ExportJsonOutput` (`--json` on stdout)**:
```ts
export interface ExportedOutputFile {
  path: string;
  kind: "gif" | "spritesheet-png" | "spritesheet-atlas" | "runtime-html";
  bytes: number;
  width?: number;
  height?: number;
}

export interface ExportJsonOutput {
  command: "export";
  ok: boolean;
  target: string;
  rigFile: string;
  format: ExportFormat;
  fps: number;
  loop: boolean;
  stepHold: number;
  background: string;
  frameCount: number;
  timestamps: number[];
  spritesheet?: SpritesheetLayout & { atlasPath: string };
  runtime?: { uniqueFrameCount: number; runtimeScriptBytes: number };
  outputs: ExportedOutputFile[];
  warnings: Array<{ code: string; message: string }>;
  error?: string;
}
```

### 6.2 `vstudio patch` Extensions (Animation-Only Operations)

**New Flags**:
- `--set-step-hold <N>`: Positive integer `>= 1`. Setting `1` clears `stepHold` from the document. Also accepted via `--set-meta stepHold=<N>`.
- `--bake-step-hold <N>`: Integer `>= 2`. Invokes `bakeStepOnTwos(animation, N)` and clears `stepHold`.
- `--bake-spring <follower>:<driver>[:stiffness=...,damping=...,amplitude=...,lag=...]`: Repeatable. Resolves the referenced rig and invokes `bakeSpringFollowThrough()`.
- `--set-keyframe node=<id>,prop=<p>,time=<t>,value=<v>[,easing=<e>]`: Uses parenthesis-aware `splitTopLevelCommas()` so `easing=cubic-bezier(0.34,1.56,0.64,1)` parses cleanly.
- `--easing <e>`: Accepts both named easings and `cubic-bezier(x1,y1,x2,y2)`.

**New & Extended `AnimationPatchOp` Variants (`src/core/patch.ts`)**:
```ts
// Extend existing set-meta variant with optional `stepHold?: number`:
| {
    kind: "set-meta";
    duration?: number;
    fps?: number;
    loop?: boolean;
    stepHold?: number;
  }
| { kind: "set-step-hold"; stepHold: number }
| { kind: "bake-step-hold"; stepHold: number }
| {
    kind: "bake-spring";
    rig: RigDocument;
    options: SpringFollowThroughOptions;
  }
```

**Exit Codes**:
- `0` (`EXIT_OK`): Validated and written atomically (or previewed with `--dry-run`).
- `1` (`EXIT_DOMAIN_ERROR`): Invalid node IDs / non-group follower / out-of-range spring params / schema failure / `--strict` warning.
- `2` (`EXIT_USAGE_ERROR`): Using `--set-step-hold`, `--bake-step-hold`, or `--bake-spring` on a rig or pose file, or malformed flag syntax.

### 6.3 `vstudio validate` & `vstudio inspect` Extensions

- **`DiagnosticCode` additions (`src/cli/types.ts`)**:
  - `"INVALID_EASING"` — emitted when any keyframe `easing` fails `isValidEasing()`.
  - `"INVALID_STEP_HOLD"` — emitted when `AnimationDocument.stepHold` is present and not a finite integer `>= 1`.
- **`AnimationInspectionSummary` additions (`src/core/inspect.ts`)**:
  - `stepHold?: number;` (included when `animation.stepHold && animation.stepHold > 1`; shown in compact text summary header as e.g. `on 2s` / `stepHold=2`).
  - `tracks[i].easings?: CubicBezierEasing[];` (omitted when a track has no `cubic-bezier(...)` keyframes so existing inspect output is untouched; when present, lists unique `cubic-bezier(...)` easing strings on that track in both `--json` and compact text output).
