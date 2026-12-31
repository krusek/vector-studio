# Implementation Plan: Onion Skinning & Pose Helpers

**Branch**: `006-onion-skin-and-poses` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

## Summary

Feature 006 adds **Onion Skinning** and **Pose Library / L↔R Mirroring Helpers** across Vector Studio's pure core library, React/SVG web editor, and headless `vstudio` CLI—while keeping `RigDocument`, `PoseDocument`, and `AnimationDocument` 100% backward-compatible with `schemaVersion: "1.0"` and introducing **zero new npm dependencies**.

Core architecture:
1. **Pure Onion-Skin Engine (`src/core/onionSkin.ts`)**: Deterministic ghost-frame sampling in `"keyframes"` and `"frames"` modes (with `loop: true` seam wrapping vs `loop: false` boundary omission, 0-keyframe safety, distance-based opacity falloff, farthest-to-closest paint order, unique per-ghost `idPrefix`, and sRGB `<feColorMatrix>` tint matrix generation compatible with both browsers and `@resvg/resvg-js`).
2. **Pure Pose & Symmetry Helpers (`src/core/pose.ts`)**: Immutable `applyPoseToAnimation` (`1e-6`s matching, `"step"` default for `zIndex`, omitted `easing` for `variant`, optional rig-aware `ORPHANED_NODE` skipping/warnings), `capturePoseFromFrame` (`1e-4` epsilon sparse diffing against rig rest pose), `findSymmetricNodePair` (`left_*`↔`right_*`, `*_left`↔`*_right`, `*_left_*`↔`*_right_*`, `*_l`↔`*_r`, `*_L`↔`*_R`), `mirrorPoseOverrides` (paired swap + `x`/`rotation` negation, in-place center/asymmetric negation, symmetric slot-variant swap), and `mirrorAnimationFrame` (including rest-value reset for one-sided keyed pairs).
3. **SVG Export, Contact Sheet & Core Patch Integration (`src/core/svgExport.ts`, `src/core/contactSheet.ts`, `src/core/patch.ts`)**: Optional `onionSkin?: OnionSkinOptions` rendering behind the active frame with per-ghost `<filter>` and `<clipPath>` ID scoping (`${outerPrefix}onion-b<k>-` / `${outerPrefix}onion-a<k>-`), plus `apply-pose` and `mirror` patch operations in `src/core/patch.ts`.
4. **Web Editor (`src/editor/`)**: Transient Animation-mode onion-skin state + `O` shortcut + compact settings popover + `pointer-events: none` ghost overlay in `CanvasViewport`; **Pose Library** popover with live isolated-prefix SVG thumbnails (`pose-thumb-<index>-`), **Apply at Playhead**, **Open Pose**, **Save Frame as Pose** (slugified non-colliding `poses/<slug>.pose.json`), and **Mirror L↔R** (Pose & Animation modes, disabled in Rig mode) with single-entry Undo/Redo.
5. **CLI (`src/cli/`)**: `vstudio render --onion-skin` (`--onion-before`, `--onion-after`, `--onion-mode`, `--onion-opacity`) for single-frame, sequence, and `--contact-sheet` (SVG + PNG), and `vstudio patch --apply-pose <posePath>@<time> [--easing <e>]` and `--mirror [--time <t>]` with strict exit-code validation (`0` ok, `1` domain error, `2` usage error).

## Technical Context

**Language/Version**: TypeScript 5.7 (strict mode, ESM), Node.js 22+

**Primary Dependencies**: **Zero new dependencies.** Uses existing stack only: React 19, Vite 6, Zod 3, `lucide-react`, `@resvg/resvg-js`, `node:util` (`parseArgs`), `node:fs/promises`.

**Storage**: Local JSON files on disk (`rig.vstudio.json`, `poses/*.pose.json`, `animations/*.anim.json`)—`schemaVersion: "1.0"` unchanged. Onion-skin settings are strictly transient (never persisted to project JSON).

**Testing**: Vitest 2 (`npm test` / `npx vitest run`) — unit tests in `tests/unit/` and CLI/file-sync integration tests in `tests/integration/`.

**Target Platform**: Modern desktop/mobile browsers (SVG DOM) + headless Linux/macOS/Windows Node.js CLI (`vstudio` with `@resvg/resvg-js`).

**Project Type**: Single TypeScript repository combining pure core library (`src/core/`), React/Vite web editor (`src/editor/`), and Node CLI (`src/cli/`).

**Performance Goals**: Interactive 60 fps scrubbing in `CanvasViewport` with up to 10 ghost frames (5 before + 5 after) via memoized per-ghost `evaluateScene` calls; `< 500ms` headless PNG/contact-sheet rendering with onion skinning.

**Constraints**:
- Zero new runtime or dev dependencies.
- 100% backward compatibility with `schemaVersion: "1.0"` (no schema changes).
- Identical SVG tinting output in browsers and `@resvg/resvg-js` via `<filter color-interpolation-filters="sRGB"><feColorMatrix type="matrix" .../></filter>`.
- Strict file isolation: pose/animation edits and onion-skin toggles never mutate `rig.vstudio.json`.
- Zero SVG `<clipPath>` or `<filter>` ID collisions across canvas ghosts, active frame, contact-sheet tiles, and Pose Library thumbnails.

**Scale/Scope**: 2 new core modules, 3 updated core modules, 5 updated CLI modules, 1 new editor component + 5 updated editor files, 2 new unit test suites + 5 updated unit/integration test suites.

## Constitution Check

*Evaluated against Vector Studio Constitution **v1.1.0** (Ratified 2026-12-30).*

| Principle / Constraint | Compliance Status | Verification / Design Alignment |
|---|---|---|
| **I. Agent-Native, Modular File-Based Source of Truth** | PASS | Saved poses are clean sparse `*.pose.json` files; applied/mirrored animations write deterministic `*.anim.json` tracks; onion-skin settings are strictly transient UI/render state and never pollute project files. `vstudio render --onion-skin` and `vstudio patch --apply-pose`/`--mirror` give agents full parity. |
| **II. Round-Trip Safety** | PASS | Applying a pose, saving a frame as a pose, or mirroring in Pose/Animation mode writes ONLY to the targeted `.anim.json` or `.pose.json` file; `rig.vstudio.json` is never modified (Mirror L↔R is disabled in Rig mode and rejected by CLI with exit `2`). Existing poses are never overwritten on Save Frame as Pose (`-2`, `-3` suffixing). |
| **III. Hierarchical Groups & Pivots as First-Class Primitives** | PASS | Onion-skin ghosts evaluate the full hierarchical scene graph (`evaluateScene`), preserving parent–child pivot transforms, swap slots, z-order, and `clipBy` masks. Mirroring operates on local semantic transforms (`x`, `rotation`) across the rig hierarchy without baking matrices. |
| **IV. Character & Mascot North Star** | PASS | Directly accelerates expressive 2D character animation (arc inspection via onion skinning, reusable expression/contact poses via Pose Library, one-click symmetric walk/wave cycles via L↔R mirroring with asymmetric limb safety for appendages like MonkeySee's tail). |
| **V. Lean, Incremental Slices (YAGNI)** | PASS | Zero new dependencies, no custom symmetry-map schema extensions, no persistent onion-skin settings in project files, no pose-to-pose multi-frame blending. Independently testable P1/P2 vertical slices. |
| **VI. Deterministic Evaluation & Testability** | PASS | All ghost sampling, tint matrix math, pose stamping, sparse pose capture, symmetry pairing, and L↔R mirroring live in pure, UI-independent modules (`src/core/onionSkin.ts`, `src/core/pose.ts`) shared identically by the web editor and `vstudio` CLI, backed by comprehensive unit and integration tests. |
| **Technical Constraints (`schemaVersion: "1.0"`, Standard Interop)** | PASS | Zero schema changes (`schemaVersion: "1.0"` intact); exported SVGs remain standard SVG 1.1 with sRGB `<feColorMatrix>` filters and scoped `<clipPath>` IDs. |

**Gate Result**: **PASS** — zero violations, no Complexity Tracking exceptions required.

## Project Structure

### Documentation (this feature)

```text
specs/006-onion-skin-and-poses/
├── spec.md                      # Feature specification & clarifications
├── plan.md                      # This file (/speckit-plan output)
├── data-model.md                # Exact TypeScript interfaces, CLI flags & exit codes
├── checklists/
│   └── requirements.md          # FR-001–FR-009, edge cases & Constitution checklist
└── tasks.md                     # Implementation tasks (/speckit-tasks output, next phase)
```

### Source Code (repository root)

```text
src/
├── core/
│   ├── onionSkin.ts             # [NEW] Pure ghost sampling, opacity falloff, sRGB tint matrix
│   ├── pose.ts                  # [NEW] Pure applyPoseToAnimation, capturePoseFromFrame, findSymmetricNodePair, mirrorPoseOverrides, mirrorAnimationFrame
│   ├── svgExport.ts             # [UPDATE] Optional onionSkin rendering in renderFrameInnerSvg/exportFrameToSvg with per-ghost <filter> + <clipPath> scoping
│   ├── contactSheet.ts          # [UPDATE] Pass optional onionSkin into tile renderFrameInnerSvg with tile-<n>- prefix chaining
│   └── patch.ts                 # [UPDATE] Support apply-pose & mirror ops in PosePatchOp / AnimationPatchOp (delegating to src/core/pose.ts)
├── cli/
│   ├── args.ts                  # [UPDATE] Parse --onion-skin/--onion-before/--onion-after/--onion-mode/--onion-opacity on render; --apply-pose/--easing/--mirror/--time on patch
│   ├── types.ts                 # [UPDATE] Extend RenderJsonOutput with optional onionSkin metadata
│   ├── index.ts                 # [UPDATE] Update render & patch --help text
│   └── commands/
│       ├── render.ts            # [UPDATE] Reject --onion-* on rig/pose (exit 2); pass resolved OnionSkinOptions to exportFrameToSvg & composeContactSheetSvg
│       └── patch.ts             # [UPDATE] Resolve & load --apply-pose <posePath>@<time> (cwd-relative, lastIndexOf('@')), handle --mirror guards (exit 2 on rig / missing or forbidden --time), pass loaded rig to pose helpers
├── editor/
│   ├── state/
│   │   └── useStudioStore.ts    # [UPDATE] Transient onionSkinEnabled + onionSkinOptions state, poseLibrary: PoseLibraryItem[] loader/cache, applyPoseAtPlayhead, saveCurrentFrameAsPose (unique slug via createFile), mirrorCurrentPoseOrFrame (single Undo step)
│   └── components/
│       ├── CanvasViewport.tsx   # [UPDATE] Render pointer-events: none onion-skin ghost <g> layers behind active frame with scoped <filter> + <clipPath> IDs; Animation-mode Onion Skin toolbar button + settings popover
│       ├── PoseLibraryPopover.tsx # [NEW] Character pose browser with live isolated-prefix SVG thumbnails, Apply at Playhead, Open Pose, Save Frame as Pose, and Mirror L↔R
│       ├── TimelinePanel.tsx    # [UPDATE] Compact Animation-mode toolbar controls for Onion Skin toggle, Pose Library trigger, Save Frame as Pose, and Mirror L↔R
│       └── TopBar.tsx           # [UPDATE] Pose-mode Mirror L↔R action & Pose Library quick access (hidden/disabled in Rig mode)
├── App.tsx                      # [UPDATE] Bind `O` shortcut (Animation mode only, input/modifier guarded) and wire new store props to TopBar, CanvasViewport, TimelinePanel
└── styles.css                   # [UPDATE] Styles for onion-skin popover, Pose Library grid/thumbnail cards, and compact action buttons

tests/
├── unit/
│   ├── onionSkin.test.ts        # [NEW] Ghost sampling (keyframes/frames, loop true/false, 0-keyframe, falloff, paint order, tint matrix)
│   ├── pose.test.ts             # [NEW] applyPoseToAnimation, capturePoseFromFrame, findSymmetricNodePair, mirrorPoseOverrides, mirrorAnimationFrame
│   ├── svgExport.test.ts        # [UPDATE] Onion-skin SVG export, <filter> + <clipPath> ID scoping, zero collisions
│   ├── contactSheet.test.ts     # [UPDATE] Contact-sheet onion-skin tile+ghost ID scoping
│   └── cliArgs.test.ts          # [UPDATE] Render --onion-* & Patch --apply-pose/--mirror/--time/--easing argument parsing & validation
└── integration/
    ├── cliRender.test.ts        # [UPDATE] Single-frame SVG/PNG & contact-sheet PNG with --onion-skin (verifying tinted pixels via resvg & exit 2 guards)
    └── cliPatch.test.ts         # [UPDATE] --apply-pose, --mirror on pose & animation, --dry-run/--json, exit 1/2 negative cases, vstudio validate --strict pass
```

**Structure Decision**: Extends Vector Studio's existing 3-layer modular layout (`src/core` → `src/cli` & `src/editor`) with two focused pure core modules (`onionSkin.ts`, `pose.ts`) and one new editor UI component (`PoseLibraryPopover.tsx`), preserving strict separation between pure scene math and UI/IO layers.

## Architectural Design & Key Flows

### 1. Onion-Skin Ghost Pipeline (`src/core/onionSkin.ts` → `svgExport.ts`, `contactSheet.ts`, `CanvasViewport.tsx`)
- `computeOnionSkinGhosts(animation, currentTime, options?)` resolves defaults (`beforeCount: 2`, `afterCount: 1`, `mode: "keyframes"`, `opacity: 0.35`, `beforeTint: "#3b82f6"`, `afterTint: "#22c55e"`), collects candidate timestamps per direction with `1e-6`s deduplication, computes strictly decreasing distance opacity `Number((baseOpacity * ((count - step + 1) / count)).toFixed(4))`, assigns unique `idPrefix` (`onion-b<step>-` / `onion-a<step>-`), and sorts farthest-to-closest (`step` descending; `"before"` before `"after"` at equal step).
- `buildOnionSkinTintFilterMatrix(hexColor)` parses `#RGB`/`#RRGGBB` into normalized `(tr, tg, tb)` and returns a 20-number `<feColorMatrix type="matrix">` string tinting Rec. 601 luminance (`L = 0.299R + 0.587G + 0.114B`) toward the target RGB (`c_out = (0.35 + 0.65 * L) * c_tint`) while keeping `A' = A`.
- In `svgExport.ts`, when `options.onionSkin` and `options.animation` are provided, `renderFrameInnerSvg` computes ghosts, evaluates each ghost at `ghost.time`, emits `<filter id="${outerPrefix}${ghost.idPrefix}vstudio-onion-tint" color-interpolation-filters="sRGB">` and ghost `<clipPath>`s using `${outerPrefix}${ghost.idPrefix}`, and wraps each ghost's scene tree in `<g data-onion-skin="${ghost.direction}" data-onion-step="${ghost.step}" opacity="${ghost.opacity}" filter="url(#...)">` **before** the active frame `<g>`.
- In `CanvasViewport.tsx`, the same `computeOnionSkinGhosts` + `buildOnionSkinTintFilterMatrix` functions drive a memoized React SVG ghost layer rendered immediately before the active scene tree with `pointerEvents="none"`, using the same `onion-b<k>-` / `onion-a<k>-` `<clipPath>` and `<filter>` prefixes so active canvas shapes (prefix `""`) and ghosts never collide.

### 2. Pose Stamping, Sparse Capture & L↔R Mirroring (`src/core/pose.ts` → `patch.ts`, `useStudioStore.ts`, `cli/commands/patch.ts`)
- **`applyPoseToAnimation(animation, pose, time, options?)`**: Iterates `Object.entries(pose.nodes)`. When `options?.rig` is provided, skips any `nodeId` absent from the rig and records an `EvaluationWarning` (`code: "ORPHANED_NODE"`). For each numeric property in `TRANSFORM_PROPERTIES`, upserts a keyframe at `time` (matching within `1e-6`s, sorted ascending); default easing is `options?.easing ?? (prop === "zIndex" ? "step" : "linear")`. For `variant`, upserts a `VariantKeyframe` with `easing` always omitted. Returns `{ animation, appliedNodes, skippedNodes, warnings }` without mutating inputs.
- **`capturePoseFromFrame(rig, animation, time, options)`**: Evaluates the scene at `time`, traverses `rig.root`, compares each node's `localTransform` against rig rest `transform` (treating undefined rest `zIndex` as `0`) with epsilon `1e-4` (rounding to 4 decimals and normalizing `-0` to `0`), includes `variant` on `slot: true` groups when `resolvedVariant !== node.activeVariant`, omits unchanged nodes, and returns a `schemaVersion: "1.0"` `PoseDocument` (`rig: options.rigRef ?? animation.rig`).
- **`findSymmetricNodePair(nodeId, rigNodeIds)`**: Tests patterns in deterministic order: `^left_(.+)$`↔`right_$1`, `^(.+)_left$`↔`$1_right`, `^(.+)_left_(.+)$`↔`$1_right_$2`, `^(.+)_l$`↔`$1_r`, `^(.+)_L$`↔`$1_R` (and reverse). Returns counterpart only if `counterpart !== nodeId && rigNodeIds.has(counterpart)`.
- **`mirrorPoseOverrides(rig, overrides)`**: Builds a set of all rig node IDs, swaps overrides between paired nodes, negates `x` and `rotation` (normalizing `-0` to `0`) on both paired and unpaired/center nodes while preserving `y`/`scaleX`/`scaleY`/`opacity`/`zIndex`, and swaps `variant` on `slot: true` groups when a symmetric sibling variant ID exists in `group.children`.
- **`mirrorAnimationFrame(rig, animation, time, options?)`**: Captures the current frame overrides via `capturePoseFromFrame`, mirrors them via `mirrorPoseOverrides`, computes rest-value resets for any originally overridden property on a paired node whose counterpart was at rest (so the original side returns to its rig rest value at `time`), and stamps both the mirrored overrides and resets into `animation` at `time`.

### 3. Web Editor Integration (`src/editor/`)
- **Transient State**: `useStudioStore` holds `onionSkinEnabled: boolean` (default `false`) and `onionSkinOptions: OnionSkinConfig` (initialized from `DEFAULT_ONION_SKIN_CONFIG`). Toggling or editing these never marks any document dirty and never triggers `writeFile`.
- **Pose Library**: `useStudioStore` loads and parses all `activeCharacter.poses` files (re-fetching on character switch, `createFile`, or SSE `file-changed` events for `.pose.json` files) into `PoseLibraryItem[]`. `PoseLibraryPopover` renders each pose's live SVG thumbnail via `exportFrameToSvg(rig, { pose: item.pose, idPrefix: `pose-thumb-${idx}-` })` (or lightweight React SVG renderer with `idPrefix`) so thumbnails never collide with each other or the main canvas.
- **Undo/Redo & File Isolation**: `applyPoseAtPlayhead` and `mirrorCurrentPoseOrFrame` each call `pushUndoSnapshot()` once before mutating `activeAnimation` (setting `animDirty = true`) or `activePose` (setting `poseDirty = true`), leaving `rig` untouched. `saveCurrentFrameAsPose(name)` computes a collision-free path `poses/<slug>.pose.json` (appending `-2`, `-3`, ... against `activeCharacter.poses`), writes via `createFile`, and refreshes character poses.

### 4. CLI Integration (`src/cli/`)
- **`vstudio render`**: Adds `--onion-skin` (boolean), `--onion-before` (int `0..5`), `--onion-after` (int `0..5`), `--onion-mode` (`keyframes` | `frames`), `--onion-opacity` (float `(0, 1]`). Any `--onion-*` flag implicitly enables onion skinning (or requires animation target; on rig/pose targets, throws `CliError(EXIT_USAGE_ERROR)`). Passes `onionSkin` to `exportFrameToSvg` and `composeContactSheetSvg`.
- **`vstudio patch`**: Adds `--apply-pose <posePath>@<time>` (repeatable, optional trailing `--easing <e>`, animation-only) and `--mirror` (with optional `--time <t>` on animation; forbidden `--time` on pose; forbidden `--mirror` on rig). Parses `<posePath>@<time>` via `lastIndexOf("@")` and resolves `<posePath>` relative to `cwd`. Missing/invalid pose files return `EXIT_DOMAIN_ERROR` (`1`); wrong target kind or missing/forbidden `--time` throws `CliError(EXIT_USAGE_ERROR)` (`2`).

## Complexity Tracking

*No Constitution Check violations — table intentionally omitted.*
