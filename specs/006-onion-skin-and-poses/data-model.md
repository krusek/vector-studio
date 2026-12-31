# Data Model & Contracts: Onion Skinning & Pose Helpers

**Feature**: `006-onion-skin-and-poses` | **Date**: 2026-12-31 | **Schema Version**: `"1.0"` (unchanged, 100% backward-compatible)

> **Persistence Rule (FR-001)**: No new fields are added to `RigDocument`, `PoseDocument`, or `AnimationDocument`. All onion-skin types below are strictly transient (viewport UI state / render options) and are never written to project JSON files.

---

## 1. Onion Skinning (`src/core/onionSkin.ts`)

```ts
export type OnionSkinMode = "keyframes" | "frames";

export interface OnionSkinOptions {
  /** Number of previous ghost frames to show (integer 0..5, default 2). */
  beforeCount?: number;
  /** Number of next ghost frames to show (integer 0..5, default 1). */
  afterCount?: number;
  /** Sampling strategy: unique animation keyframes or fixed 1/fps steps (default "keyframes"). */
  mode?: OnionSkinMode;
  /** Base opacity for the closest ghost frame (0 < opacity <= 1, default 0.35). */
  opacity?: number;
  /** Hex tint color for previous ("before") ghosts (default "#3b82f6"). */
  beforeTint?: string;
  /** Hex tint color for next ("after") ghosts (default "#22c55e"). */
  afterTint?: string;
}

/** Fully resolved onion-skin configuration with all defaults populated. */
export interface OnionSkinConfig {
  beforeCount: number;
  afterCount: number;
  mode: OnionSkinMode;
  opacity: number;
  beforeTint: string;
  afterTint: string;
}

export const DEFAULT_ONION_SKIN_CONFIG: Readonly<OnionSkinConfig> = {
  beforeCount: 2,
  afterCount: 1,
  mode: "keyframes",
  opacity: 0.35,
  beforeTint: "#3b82f6",
  afterTint: "#22c55e",
};

export interface OnionSkinGhost {
  /** Evaluated animation timestamp in seconds. */
  time: number;
  /** Direction relative to currentTime. */
  direction: "before" | "after";
  /** 1-based distance step from currentTime (1 = closest, N = farthest). */
  step: number;
  /** Distance-attenuated opacity: baseOpacity * ((count - step + 1) / count), rounded to 4 decimals. */
  opacity: number;
  /** Hex tint color for this ghost ("#3b82f6" or "#22c55e" by default). */
  tint: string;
  /**
   * Unique prefix for scoping SVG <clipPath> and <filter> IDs:
   *   "onion-b<step>-" for before ghosts, "onion-a<step>-" for after ghosts.
   */
  idPrefix: string;
}

/** Alias matching spec terminology. */
export type OnionSkinGhostFrame = OnionSkinGhost;
```

### Core Functions (`src/core/onionSkin.ts`)

```ts
export function resolveOnionSkinConfig(
  options?: OnionSkinOptions,
): OnionSkinConfig;

/**
 * Computes deterministic onion-skin ghost descriptors for `animation` at `currentTime`,
 * sorted in paint order (farthest step first, "before" before "after" at equal step).
 */
export function computeOnionSkinGhosts(
  animation: AnimationDocument,
  currentTime: number,
  options?: OnionSkinOptions,
): OnionSkinGhost[];

/**
 * Builds a 20-value sRGB <feColorMatrix type="matrix"> string that tints source
 * artwork toward `hexColor` while preserving luminance contrast and alpha (A' = A).
 * Compatible with both modern browsers and `@resvg/resvg-js`.
 *
 * Matrix formula for normalized tint (tr, tg, tb) in [0, 1]:
 *   L = 0.299*R + 0.587*G + 0.114*B
 *   c_out = (0.35 + 0.65 * L) * c_tint  (or equivalent luminance-preserving tint)
 *   Specifically:
 *     R' = 0.65*tr*(0.299*R + 0.587*G + 0.114*B) + 0.35*tr
 *     G' = 0.65*tg*(0.299*R + 0.587*G + 0.114*B) + 0.35*tg
 *     B' = 0.65*tb*(0.299*R + 0.587*G + 0.114*B) + 0.35*tb
 *     A' = 1*A
 *
 * Falls back to "#3b82f6" if `hexColor` is malformed.
 */
export function buildOnionSkinTintFilterMatrix(hexColor: string): string;
```

### Sampling Invariants
- **Deduplication epsilon**: `1e-6` seconds.
- **0 keyframes / `duration <= 0`**: Returns `[]` cleanly.
- **`loop: false`**:
  - `"keyframes"`: Strictly `< currentTime - 1e-6` (before) and `> currentTime + 1e-6` (after).
  - `"frames"`: `currentTime ± step / fps`; any candidate `< 0` or `> duration` is omitted (never clamped).
- **`loop: true` (`duration > 0`)**:
  - `"frames"`: Wraps `((t % duration) + duration) % duration`; skips any wrapped timestamp within `1e-6`s of `currentTime` or an already-selected ghost in the same direction.
  - `"keyframes"`: Wraps around sorted unique keyframes when fewer than `beforeCount`/`afterCount` lie on one side, treating `0` and `duration` as equivalent loop seams when `currentTime` is within `1e-6`s of either, and deduplicating within `1e-6`s.

---

## 2. Pose & Mirror Helpers (`src/core/pose.ts`)

```ts
export interface ApplyPoseOptions {
  /**
   * Optional explicit easing for numeric keyframes stamped by this pose.
   * When omitted: "zIndex" defaults to "step", other numeric properties default to "linear".
   * Ignored for "variant" keyframes (easing is always omitted on VariantKeyframe).
   */
  easing?: EasingType;
  /**
   * Optional rig document. When provided, any nodeId in `pose.nodes` absent from
   * `rig` is skipped and reported as an `ORPHANED_NODE` warning instead of injecting
   * a dead track into `animation.tracks`.
   */
  rig?: RigDocument;
}

export interface ApplyPoseResult {
  /** New immutable AnimationDocument with pose keyframes stamped at `time`. */
  animation: AnimationDocument;
  /** Node IDs from `pose.nodes` that were stamped into `animation.tracks`. */
  appliedNodes: string[];
  /** Node IDs skipped because they were not found in `options.rig`. */
  skippedNodes: string[];
  /** Total number of keyframes added or updated. */
  keyframesStamped: number;
  /** Non-blocking warnings (e.g., `ORPHANED_NODE` when `options.rig` is supplied). */
  warnings: EvaluationWarning[];
}

export interface CapturePoseOptions {
  /** Human-readable pose name for `PoseDocument.name`. */
  name: string;
  /**
   * Relative rig path for `PoseDocument.rig` (defaults to `animation.rig`,
   * e.g., `"../rig.vstudio.json"`).
   */
  rigRef?: string;
  /** Numeric diff threshold against rig rest pose (default `1e-4`). */
  epsilon?: number;
}

export interface MirrorPoseResult {
  /** New sparse node override map with symmetric pairs swapped and x/rotation negated. */
  nodes: Record<string, PoseNodeOverride>;
  /** Symmetric pairs encountered and swapped (`[leftId, rightId]`). */
  swappedPairs: Array<[string, string]>;
  /** Unpaired/center nodes mirrored in place (x and rotation negated). */
  mirroredInPlace: string[];
}

export interface MirrorAnimationFrameOptions {
  /** Optional explicit easing for stamped numeric keyframes (same defaults as ApplyPoseOptions). */
  easing?: EasingType;
}

export interface MirrorAnimationFrameResult {
  /** New immutable AnimationDocument with mirrored overrides and rest-value resets stamped at `time`. */
  animation: AnimationDocument;
  /** Symmetric pairs swapped at `time`. */
  swappedPairs: Array<[string, string]>;
  /** Unpaired/center nodes mirrored in place at `time`. */
  mirroredInPlace: string[];
  /** Node IDs that had one or more properties reset back to rig rest value at `time`. */
  resetNodes: string[];
  /** Total number of keyframes added or updated. */
  keyframesStamped: number;
}
```

### Core Functions (`src/core/pose.ts`)

```ts
export function applyPoseToAnimation(
  animation: AnimationDocument,
  pose: PoseDocument,
  time: number,
  options?: ApplyPoseOptions,
): ApplyPoseResult;

export function capturePoseFromFrame(
  rig: RigDocument,
  animation: AnimationDocument,
  time: number,
  options: CapturePoseOptions,
): PoseDocument;

/**
 * Finds the left↔right symmetric counterpart of `nodeId` if it exists in `rigNodeIds`
 * and differs from `nodeId`.
 * Pattern precedence:
 *   1. `left_*` ↔ `right_*`
 *   2. `*_left` ↔ `*_right`
 *   3. `*_left_*` ↔ `*_right_*`
 *   4. `*_l` ↔ `*_r`
 *   5. `*_L` ↔ `*_R`
 */
export function findSymmetricNodePair(
  nodeId: string,
  rigNodeIds: ReadonlySet<string>,
): string | null;

export function mirrorPoseOverrides(
  rig: RigDocument,
  overrides: Record<string, PoseNodeOverride>,
): MirrorPoseResult;

export function mirrorPoseDocument(
  rig: RigDocument,
  pose: PoseDocument,
): { pose: PoseDocument; result: MirrorPoseResult };

export function mirrorAnimationFrame(
  rig: RigDocument,
  animation: AnimationDocument,
  time: number,
  options?: MirrorAnimationFrameOptions,
): MirrorAnimationFrameResult;
```

---

## 3. SVG Export, Contact Sheet & Core Patch Extensions

### `src/core/svgExport.ts`
```ts
export interface SvgExportOptions extends EvaluateSceneOptions {
  background?: string;
  showPivots?: boolean;
  pivotLabels?: boolean;
  idPrefix?: string;
  /** Optional onion-skin configuration (applied when `animation` is provided). */
  onionSkin?: OnionSkinOptions;
}
```
- Ghost filter ID: `${sanitizeSvgId(outerPrefix)}${ghost.idPrefix}vstudio-onion-tint`
- Ghost clipPath ID: `buildClipPathId(node.id, clip.clipShapeId, `${outerPrefix}${ghost.idPrefix}`)`

### `src/core/contactSheet.ts`
```ts
export interface ContactSheetOptions {
  cols?: number;
  tileWidth?: number;
  background?: string;
  showPivots?: boolean;
  pivotLabels?: boolean;
  /** Optional onion-skin configuration applied to each animation tile. */
  onionSkin?: OnionSkinOptions;
}
```
- Each tile passes `idPrefix: `tile-${tile.index}-`` and `onionSkin: options?.onionSkin` to `renderFrameInnerSvg`, producing fully scoped IDs `tile-<idx>-onion-b<k>-vstudio-onion-tint` and `tile-<idx>-onion-b<k>-vstudio-clip-<node>-<shape>`.

### `src/core/patch.ts`
```ts
// Backward-compatible PatchResult extension to surface non-blocking warnings
// (e.g., ORPHANED_NODE from apply-pose) to `vstudio patch --strict`:
export type PatchResult<T> =
  | { ok: true; document: T; changes: PatchChange[]; warnings?: EvaluationWarning[] }
  | { ok: false; errors: PatchError[] };

// Extended PosePatchOp:
export type PosePatchOp =
  | { kind: "set-transform"; nodeId: string; patch: PartialTransform2D }
  | { kind: "set-variant"; nodeId: string; variantId: string }
  | { kind: "remove-node"; nodeId: string }
  | { kind: "mirror"; rig: RigDocument };

// Extended AnimationPatchOp:
export type AnimationPatchOp =
  | { kind: "set-keyframe"; /* ...existing... */ }
  | { kind: "delete-keyframe"; /* ...existing... */ }
  | { kind: "set-meta"; /* ...existing... */ }
  | { kind: "apply-pose"; pose: PoseDocument; poseLabel: string; time: number; easing?: EasingType; rig?: RigDocument }
  | { kind: "mirror"; rig: RigDocument; time: number; easing?: EasingType };
```

---

## 4. Web Editor State (`src/editor/state/useStudioStore.ts`)

```ts
export interface PoseLibraryItem {
  /** Workspace-relative path, e.g. "monkeysee/poses/wave.pose.json". */
  path: string;
  /** Display name from `pose.name` (falls back to filename stem if invalid). */
  name: string;
  /** Parsed PoseDocument when valid, or null if file failed validation. */
  pose: PoseDocument | null;
  /** Validation or read error message if `pose === null`. */
  error?: string;
}
```

Transient onion-skin state exposed by `useStudioStore`:
- `onionSkinEnabled: boolean` (default `false`; active only when `mode === "animation"`)
- `onionSkinOptions: OnionSkinConfig` (default `DEFAULT_ONION_SKIN_CONFIG`)
- `toggleOnionSkin: () => void`
- `updateOnionSkinOptions: (patch: Partial<OnionSkinConfig>) => void`
- `poseLibrary: PoseLibraryItem[]`
- `applyPoseAtPlayhead: (pose: PoseDocument) => boolean` (single Undo step, sets `animDirty = true`)
- `saveCurrentFrameAsPose: (name: string) => Promise<boolean>` (writes unique `poses/<slug>.pose.json` via `createFile`, refreshes `poseLibrary`)
- `mirrorCurrentPoseOrFrame: () => boolean` (Pose mode → `mirrorPoseDocument`; Animation mode → `mirrorAnimationFrame`; Rig mode → no-op returning `false`; single Undo step)

---

## 5. CLI Flags, JSON Output & Exit Codes

### 5.1 `vstudio render` Onion-Skin Flags (`src/cli/args.ts`, `src/cli/commands/render.ts`)

| Flag | Type / Range | Default | Behavior |
|---|---|---|---|
| `--onion-skin` | boolean | `false` | Enables onion-skin ghost rendering on `.anim.json` targets (single-frame, sequence, `--contact-sheet`, SVG & PNG). |
| `--onion-before <N>` | integer `0..5` | `2` | Number of previous ghosts. Passing implies `--onion-skin`. |
| `--onion-after <N>` | integer `0..5` | `1` | Number of next ghosts. Passing implies `--onion-skin`. |
| `--onion-mode <mode>` | `"keyframes" \| "frames"` | `"keyframes"` | Ghost sampling mode. Passing implies `--onion-skin`. |
| `--onion-opacity <n>` | float `(0, 1]` | `0.35` | Base opacity for closest ghost. Passing implies `--onion-skin`. |

**`RenderJsonOutput` extension (`src/cli/types.ts`)**:
```ts
onionSkin?: OnionSkinConfig; // present when onion skinning was enabled
```

**Exit codes for `vstudio render` onion-skin flags**:
- `0` (`EXIT_OK`): Rendered successfully.
- `1` (`EXIT_DOMAIN_ERROR`): Invalid animation/rig JSON or schema failure.
- `2` (`EXIT_USAGE_ERROR`):
  - Any `--onion-*` flag passed on a `rig` or `pose` target.
  - `--onion-before` or `--onion-after` not an integer in `0..5`.
  - `--onion-opacity` not a finite number in `(0, 1]`.
  - `--onion-mode` not `"keyframes"` or `"frames"`.

### 5.2 `vstudio patch` Pose & Mirror Flags (`src/cli/args.ts`, `src/cli/commands/patch.ts`)

| Flag | Syntax | Target Kind | Behavior |
|---|---|---|---|
| `--apply-pose` | `--apply-pose <posePath>@<time>` (repeatable) | `animation` only | Splits on **last** `@` (`lastIndexOf("@")`), resolves `<posePath>` relative to `cwd`, loads & validates `.pose.json`, stamps overrides into target `.anim.json` at `<time>` (`>= 0`). |
| `--easing` | `--easing <linear\|easeIn\|easeOut\|easeInOut\|step>` | Attaches to preceding `--apply-pose` or `--mirror` (on animation) | Overrides default numeric keyframe easing (`zIndex` still defaults to `"step"` when `--easing` is omitted; `variant` always omits `easing`). |
| `--mirror` | `--mirror` | `pose` or `animation` | Mirrors L↔R using the referenced rig. Forbidden on `rig.vstudio.json`. |
| `--time` | `--time <seconds>` (`>= 0`) | Required with `--mirror` on `animation`; forbidden on `pose` | Timestamp at which `mirrorAnimationFrame` captures, mirrors, and stamps keyframes. |

**Exit codes for `vstudio patch` pose & mirror flags**:
- `0` (`EXIT_OK`): Patched (or `--dry-run` verified) and validated cleanly.
- `1` (`EXIT_DOMAIN_ERROR`):
  - `--apply-pose` references a missing, unreadable, or schema-invalid `.pose.json` file.
  - Referenced rig cannot be loaded/validated (needed for `--mirror` or `--apply-pose` validation).
  - `--strict` is set and warnings (such as `ORPHANED_NODE` from `--apply-pose`) are present.
- `2` (`EXIT_USAGE_ERROR`):
  - `--apply-pose` used on `rig.vstudio.json` or `*.pose.json`.
  - Malformed `<posePath>@<time>` (missing `@`, empty `<posePath>`, non-numeric or `< 0` `<time>`).
  - Invalid `--easing` value, or `--easing` used without a compatible op.
  - `--mirror` used on `rig.vstudio.json`.
  - `--mirror` used on `*.anim.json` without `--time <t>`.
  - `--mirror` combined with `--time` on `*.pose.json`.
  - Invalid or negative `--time` value.
