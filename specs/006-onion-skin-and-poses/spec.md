# Feature Specification: Onion Skinning & Pose Helpers

**Feature Branch**: `006-onion-skin-and-poses`

**Created**: 2026-12-31

**Status**: Implemented

**Input**: User description: "Onion Skinning & Pose Helpers for Vector Studio: add pure onion-skin ghost-frame calculation (`src/core/onionSkin.ts`) and pose/mirror helpers (`src/core/pose.ts`); add a toggleable canvas onion-skinning overlay (`O` shortcut) and compact settings popover in Animation mode with per-ghost `<clipPath>` scoping and SVG tint filters; add a Pose Library browser with live SVG thumbnails, Apply at Playhead, Open Pose, Save Frame as Pose, and Mirror L↔R actions in the web editor; and extend `vstudio render` (`--onion-skin`, `--onion-before`, `--onion-after`, `--onion-mode`, `--onion-opacity`) and `vstudio patch` (`--apply-pose`, `--mirror`)—100% backward-compatible with `schemaVersion: \"1.0\"`."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Pure Onion-Skin Sampling & Pose/Mirror Helpers (Priority: P1)

A core library consumer (web editor or `vstudio` CLI) computes deterministic onion-skin ghost frames for any `AnimationDocument` at any timestamp, stamps saved `.pose.json` overrides into animation keyframes, captures sparse `.pose.json` snapshots from any evaluated animation frame, and mirrors pose overrides or animation frames across the left↔right symmetry axis—all inside pure, UI-independent modules (`src/core/onionSkin.ts`, `src/core/pose.ts`) without mutating inputs or changing `schemaVersion: "1.0"`.

**Why this priority**: Pure, deterministic scene/pose math (Constitution Principle VI) is the single source of truth shared by the web editor canvas (US2), Pose Library & mirroring UI (US3), and `vstudio` CLI (US4), guaranteeing identical ghost-frame sampling, pose application, and L↔R mirroring across human and agent workflows.

**Independent Test**: Run pure unit tests against `src/core/onionSkin.ts` and `src/core/pose.ts` covering: keyframe-mode and frame-mode ghost sampling (including `loop: false` boundary omission, `loop: true` seam wrapping, 0-keyframe clips, distance-based opacity falloff, and deterministic paint ordering); `applyPoseToAnimation` (`1e-6`s keyframe matching, `"step"` default easing for `zIndex`, omitted easing for `variant`, orphaned-node handling); `capturePoseFromFrame` (sparse `1e-4` epsilon diffing against rig rest pose across transforms, `zIndex`, and swap-slot `variant`s); and `mirrorPoseOverrides` / `mirrorAnimationFrame` (symmetric pairs `left_*`↔`right_*`, `*_left`↔`*_right`, `*_left_*`↔`*_right_*`, `*_l`↔`*_r`, `*_L`↔`*_R`, unpaired center/asymmetric nodes like `head`/`torso`/`tail_base`, symmetric variant swapping, and rest-value reset on one-sided animation pairs).

**Acceptance Scenarios**:

1. **Given** an `AnimationDocument` with keyframes at `0.0s`, `0.25s`, `0.5s`, `0.75s`, `1.0s`, **When** `computeOnionSkinGhosts(animation, 0.5, { beforeCount: 2, afterCount: 1, mode: "keyframes", opacity: 0.35 })` is called, **Then** it returns 3 ghost descriptors (`0.0s` step 2 before, `0.25s` step 1 before, `0.75s` step 1 after) ordered farthest-to-closest with strictly decreasing distance-based opacity, distinct before/after tints, and unique `idPrefix` values (`onion-b2-`, `onion-b1-`, `onion-a1-`).
2. **Given** a `PoseDocument` overriding numeric transforms (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`, `zIndex`) and swap-slot `variant`, **When** `applyPoseToAnimation(animation, pose, 0.4)` is called, **Then** every overridden property is stamped into `animation.tracks` at `0.4s` (updating existing keyframes within `1e-6`s or inserting in sorted order), `zIndex` keyframes default to `easing: "step"`, `variant` keyframes omit `easing`, and the original `animation` object is not mutated.
3. **Given** a `RigDocument` and an `AnimationDocument` evaluated at `time`, **When** `capturePoseFromFrame(rig, animation, time, { name: "Mid Jump" })` is called, **Then** it returns a valid `schemaVersion: "1.0"` `PoseDocument` containing only nodes and properties that differ from the rig's rest pose by more than `1e-4` (plus any non-default swap-slot `variant`).
4. **Given** a rig with symmetric left/right limb pairs (e.g., `left_upper_arm`↔`right_upper_arm`, `head_left_ear`↔`head_right_ear`, `arm_l`↔`arm_r`), center nodes (`head`, `torso`, `body_root`), and unpaired asymmetric limbs (`tail_base`), **When** `mirrorPoseOverrides(rig, overrides)` is called, **Then** paired nodes swap overrides with `x` and `rotation` negated, unpaired/center nodes negate `x` and `rotation` in place, `y`/`scaleX`/`scaleY`/`opacity`/`zIndex` are preserved, and symmetric swap-slot `variant` IDs (when a matching counterpart exists in the slot) are swapped.
5. **Given** an animation where `left_upper_arm.rotation` is keyed to `-45` at `t = 0.5s` while `right_upper_arm` is at rest (`0`), **When** `mirrorAnimationFrame(rig, animation, 0.5)` is called, **Then** `right_upper_arm.rotation` is keyed to `45` at `0.5s` AND `left_upper_arm.rotation` is keyed back to its rig rest value (`0`) at `0.5s` so the unmirrored pose does not linger.

---

### User Story 2 - Canvas Onion Skinning Overlay & Controls (Priority: P1)

A human animator in **Animation mode** toggles onion skinning directly from the canvas/timeline toolbar or by pressing `O`, and optionally adjusts settings (`Before: 0..5`, `After: 0..5`, `Mode: Keyframes | Frames`, `Opacity: 10%..60%`) in a compact popover. Semi-transparent tinted ghost frames (cool blue for previous frames, emerald green for next frames) render *behind* the active frame with `pointer-events: none` so the animator can scrub, pose limbs, and judge arcs/spacing cleanly without interfering with canvas selection or handles, and without ever polluting `.vstudio.json` or `.anim.json` on disk.

**Why this priority**: Visual onion skinning is the highest-impact animation ergonomics upgrade in Feature 006, making manual keyframe posing, walk cycles, and follow-through arcs dramatically faster and cleaner.

**Independent Test**: Open `characters/monkeysee` in Animation mode, scrub to a mid-clip timestamp, press `O` to enable onion skinning, verify tinted before/after ghosts appear behind the active frame without intercepting pointer clicks/drags on limbs, verify clipped eyes/pupils (`clipBy`) render accurately in both ghosts and the active frame with zero `<clipPath>` ID collisions, adjust `Before`, `After`, `Mode` (`Keyframes` vs `Frames`), and `Opacity` in the popover, switch to Rig/Pose mode verifying ghosts hide cleanly, and verify no project JSON file is marked dirty or modified.

**Acceptance Scenarios**:

1. **Given** the web editor is in Animation mode, **When** the user presses `O` (outside text inputs and without `Ctrl`/`Cmd`/`Alt`) or clicks the **Onion Skin** toolbar button, **Then** onion skinning toggles on/off and renders tinted ghost frames behind the active character frame.
2. **Given** onion skinning is enabled in Animation mode, **When** the user opens the Onion Skin settings popover and changes `Before` (`0..5`), `After` (`0..5`), `Mode` (`Keyframes` | `Frames`), or `Opacity` (`10%..60%`), **Then** the canvas ghost overlay updates immediately and deterministically.
3. **Given** a character with vector clipping masks (`clipBy`, such as MonkeySee's sclera-clipped pupils), **When** onion skinning renders multiple ghost frames alongside the active frame, **Then** each ghost frame scopes its `<clipPath>` and `<filter>` definitions with its unique `idPrefix` (`onion-b1-`, `onion-a1-`, etc.) so neither the ghosts nor the active frame suffer `<clipPath>` ID collisions.
4. **Given** onion skinning is enabled, **When** the user drags a limb or clicks shapes on the canvas, **Then** all onion-skin ghost layers have `pointer-events: none` and never block or intercept hit-testing on the active frame.
5. **Given** onion skinning is enabled in Animation mode, **When** the user switches to Rig mode or Pose mode, **Then** the onion-skin overlay hides cleanly (retaining its transient settings for when the user returns to Animation mode) and `O` does not activate onion skinning outside Animation mode.

---

### User Story 3 - Pose Library Browser & Pose Mirroring (Priority: P2)

A human animator browses all saved `.pose.json` files for the active character in a **Pose Library** panel/popover complete with live SVG thumbnail previews, applies any pose directly into animation keyframes at the current playhead (`Apply at Playhead`), opens any pose in Pose mode (`Open Pose`), saves the current evaluated animation frame as a reusable `.pose.json` file (`Save Frame as Pose`), and mirrors poses or animation frames left↔right in one click (`Mirror L↔R`)—all with single-entry Undo/Redo and strict file isolation.

**Why this priority**: Turns `.pose.json` files from passive standalone files into an active animation production library (reusing contact/passing/expression poses across clips and mirroring walk/run cycles in one click).

**Independent Test**: Open `characters/monkeysee` in Animation mode, open the Pose Library panel verifying all character `.pose.json` files display live SVG thumbnails (with zero `<clipPath>` collisions against the main canvas), click **Apply at Playhead** on a pose (verify keyframes stamp at `currentTime` in one Undo step and `rig.vstudio.json` is untouched), click **Mirror L↔R** (verify symmetric limbs swap and negate `x`/`rotation` in one Undo step), click **Save Frame as Pose** to create a new `.pose.json` file on disk via `createFile` (verify it appears immediately in the Pose Library and validates cleanly), and click **Open Pose** + **Mirror L↔R** in Pose mode (verify `.pose.json` updates in one Undo step).

**Acceptance Scenarios**:

1. **Given** a character with one or more `.pose.json` files in its project directory, **When** the user opens the **Pose Library** panel/popover, **Then** every `.pose.json` for the active character is listed with its name and a live SVG thumbnail preview (each rendered with an isolated `idPrefix` so `<clipPath>` IDs never collide).
2. **Given** Animation mode with the playhead at `currentTime`, **When** the user clicks **Apply at Playhead** on a pose in the Pose Library, **Then** all pose overrides stamp into keyframes at `currentTime` as a single Undo history entry, saving only to the active `.anim.json` and leaving `rig.vstudio.json` untouched.
3. **Given** Animation mode with the playhead at `currentTime`, **When** the user clicks **Save Frame as Pose** and provides a pose name, **Then** the current evaluated frame's sparse overrides are captured via `capturePoseFromFrame` and saved to a new `<slug>.pose.json` file in the character's `poses/` folder via `createFile`, immediately appearing in the Pose Library.
4. **Given** any pose listed in the Pose Library, **When** the user clicks **Open Pose**, **Then** the editor switches to Pose mode and loads that `.pose.json` for direct editing.
5. **Given** the user clicks **Mirror L↔R**, **When** in Pose mode, **Then** the active pose is mirrored via `mirrorPoseOverrides` in one Undo step (saving only to the active `.pose.json`); **When** in Animation mode, **Then** the frame at `currentTime` is mirrored via `mirrorAnimationFrame` in one Undo step (saving only to the active `.anim.json`); **When** in Rig mode, **Then** **Mirror L↔R** is unavailable so `rig.vstudio.json` is never mutated.

---

### User Story 4 - CLI Support (`vstudio render --onion-skin` & `vstudio patch` Pose Helpers) (Priority: P2)

A coding agent renders motion arcs visually using `vstudio render --onion-skin` (in both single-frame and `--contact-sheet` outputs, SVG and PNG) and composes or mirrors animations and poses atomically via `vstudio patch` (`--apply-pose <posePath>@<time> [--easing <e>]` and `--mirror [--time <t>]`), keeping the agent-native `inspect → patch → validate → render` loop complete.

**Why this priority**: Enables coding agents to visually inspect motion trajectories in rendered PNGs/contact sheets and build symmetric walk/wave cycles from reusable poses without hand-editing hundreds of keyframe lines (Constitution Principle I).

**Independent Test**: Run CLI integration tests exercising: `vstudio render <anim.json> --time 0.5 --onion-skin --onion-before 2 --onion-after 1 --onion-mode keyframes --onion-opacity 0.35 --out frame.svg` and `.png` plus `--contact-sheet --onion-skin`; `vstudio patch <anim.json> --apply-pose <posePath>@0.5 --easing easeInOut` (and `--dry-run`/`--json`); `vstudio patch <pose.json> --mirror`; `vstudio patch <anim.json> --mirror --time 0.5`; and negative tests verifying exit code `2` for `--onion-skin` on rig/pose, `--apply-pose` on rig/pose, `--mirror` on `rig.vstudio.json`, `--mirror` without `--time` on `.anim.json`, `--mirror --time` on `.pose.json`, and exit code `1` for missing/invalid pose paths.

**Acceptance Scenarios**:

1. **Given** an `.anim.json` file, **When** `vstudio render <anim.json> --time <t> --onion-skin [--onion-before <n>] [--onion-after <n>] [--onion-mode keyframes|frames] [--onion-opacity <0..1>] --out <file.svg|file.png>` runs, **Then** it renders tinted onion-skin ghost frames behind the active frame in both SVG and `@resvg/resvg-js` PNG outputs with unique per-ghost `<clipPath>` and `<filter>` IDs.
2. **Given** an `.anim.json` file and `--contact-sheet --onion-skin`, **When** `vstudio render` runs, **Then** every contact-sheet tile renders its own timestamp's onion-skin ghosts behind its active frame with tile-and-ghost-scoped IDs (`tile-<idx>-onion-b<k>-`, `tile-<idx>-onion-a<k>-`) and zero ID collisions.
3. **Given** an `.anim.json` file and a valid `.pose.json` file, **When** `vstudio patch <anim.json> --apply-pose <posePath>@<time> [--easing <e>]` runs, **Then** the pose's overrides are stamped into `<anim.json>` at `<time>` atomically (respecting `--dry-run` and `--json`).
4. **Given** a `.pose.json` file, **When** `vstudio patch <pose.json> --mirror` runs, **Then** the pose is mirrored L↔R atomically; **Given** an `.anim.json` file, **When** `vstudio patch <anim.json> --mirror --time <t>` runs, **Then** the frame at `<t>` is mirrored L↔R and keyed atomically.
5. **Given** invalid flag combinations (`--onion-skin` on a rig or pose, `--apply-pose` on a rig or pose, `--mirror` on `rig.vstudio.json`, `--mirror` without `--time` on `.anim.json`, `--mirror --time` on `.pose.json`, or out-of-range `--onion-*` arguments), **When** invoked via `vstudio`, **Then** the CLI exits with usage code `2` without writing any file.

---

### Edge Cases

- **SVG tinting compatibility across browsers AND `@resvg/resvg-js`**:
  - Onion-skin tinting MUST work identically in both web browsers (Chromium/Firefox/Safari) and headless `@resvg/resvg-js` PNG rasterization. Using an SVG `<filter id="..." color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="..." /></filter>` applied to each ghost `<g>` (with explicit `opacity` on the ghost `<g>`) is verified to tint pixels accurately in both engines without altering node geometry or breaking `<clipPath>` masks.
- **Ghost frames on `loop: true` vs `loop: false` animations**:
  - When `loop: false`:
    - In `"keyframes"` mode, only keyframes strictly before `currentTime - 1e-6` (for before ghosts) and strictly after `currentTime + 1e-6` (for after ghosts) are included; at `t = 0` there are 0 before ghosts and at `t = duration` there are 0 after ghosts.
    - In `"frames"` mode, candidate timestamps `currentTime ± k / fps` outside `[0, duration]` are omitted (never clamped onto `0` or `duration`, preventing duplicate stacked ghosts at boundaries).
  - When `loop: true` (and `duration > 0`):
    - In `"frames"` mode, candidate timestamps wrap modulo `duration` (`((t % duration) + duration) % duration`), omitting any wrapped candidate within `1e-6`s of `currentTime` or of an already-selected ghost in the same direction.
    - In `"keyframes"` mode, if fewer than `beforeCount` (or `afterCount`) unique keyframes lie on one side of `currentTime`, sampling wraps around from the opposite end of the unique keyframe list (treating `0` and `duration` as equivalent loop seams when `currentTime` is within `1e-6`s of either, and deduplicating any timestamp within `1e-6`s of `currentTime` or already-selected ghosts).
- **Animations with 0 keyframes (or `duration === 0`)**:
  - In `"keyframes"` mode with 0 keyframes across all tracks, `computeOnionSkinGhosts` returns `[]` cleanly without throwing.
  - In `"frames"` mode with `duration <= 0` or `beforeCount === 0 && afterCount === 0`, `computeOnionSkinGhosts` returns `[]`.
- **Applying a pose with orphaned node IDs**:
  - If a `.pose.json` references a `nodeId` that no longer exists in the rig:
    - When `rig` is provided to `applyPoseToAnimation`, orphaned node IDs are skipped (so dead tracks are not injected into `animation.tracks`) and reported as non-blocking warnings (`ORPHANED_NODE`)—never throwing or aborting the rest of the pose.
    - When `rig` is omitted (pure animation-only call), all `pose.nodes` entries are stamped deterministically.
- **Mirroring asymmetric limbs (e.g., `tail_base`, `tail_mid`, `tail_tip`) and center nodes (`head`, `torso`, `body_root`, `antenna`)**:
  - Symmetry pairing only pairs two nodes when the candidate counterpart ID actually exists in the rig (`rigNodeIds.has(counterpartId)` and `counterpartId !== nodeId`).
  - Unpaired nodes—both center nodes and asymmetric single-sided limbs like MonkeySee's `tail_base`/`tail_mid`/`tail_tip`—are mirrored in place by negating `x` and `rotation` (normalizing `-0` to `0`) while preserving `y`, `scaleX`, `scaleY`, `opacity`, `zIndex`, and `variant`.
- **Mirroring an animation frame with one-sided keyed pairs**:
  - If `left_leg` has a non-default override at `time` and `right_leg` is at rest, `mirrorAnimationFrame` MUST stamp the mirrored override onto `right_leg` AND stamp `left_leg`'s rig rest value for that property at `time`, so `left_leg` does not retain its old unmirrored pose.
- **Duplicate `<clipPath>` and `<filter>` IDs**:
  - Every ghost layer uses a unique `idPrefix` (`onion-b1-`, `onion-b2-`, `onion-a1-`, ..., prefixed with `tile-<n>-` in contact sheets) for both its `<clipPath>` IDs and its `<filter>` ID.
  - Every Pose Library thumbnail SVG uses a unique `idPrefix` (`pose-thumb-<index>-`) so thumbnails mounted simultaneously in the DOM never collide with each other or with the main canvas.
- **`--apply-pose` path resolution & `@` parsing**:
  - `<posePath>@<time>` splits on the **last** `@` character (`lastIndexOf("@")`) so directory paths containing `@` (e.g., `@scope/poses/wave.pose.json@0.5`) parse unambiguously.
  - `<posePath>` resolves relative to `cwd` (consistent with all other CLI file arguments). Missing files or invalid `.pose.json` documents exit with `EXIT_DOMAIN_ERROR` (`1`) without modifying the target animation.
- **`--mirror` target restrictions**:
  - Running `vstudio patch rig.vstudio.json --mirror` exits with `EXIT_USAGE_ERROR` (`2`).
  - Running `vstudio patch clip.anim.json --mirror` without `--time <t>` exits with `EXIT_USAGE_ERROR` (`2`).
  - Running `vstudio patch wave.pose.json --mirror --time 0.5` exits with `EXIT_USAGE_ERROR` (`2`).
- **Keyboard shortcut `O` non-conflict**:
  - Existing shortcuts `V` (Move), `R` (Rotate), `S` (Scale), `P` (Pivot), `A` (Edit Path), and `N` (Pen) remain untouched.
  - `O` toggles onion skinning ONLY in Animation mode and is ignored whenever focus is inside `<input>`, `<textarea>`, `<select>`, or `contentEditable`, or when `Ctrl`/`Cmd`/`Alt` modifiers are held.
- **Save Frame as Pose filename collisions & sanitization**:
  - User-entered pose names are slugified (`[a-z0-9-]+`) into `poses/<slug>.pose.json`; if a file with that name already exists, a numeric suffix (`-2`, `-3`, ...) is appended automatically so existing poses are never silently overwritten.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST keep `RigDocument`, `PoseDocument`, and `AnimationDocument` 100% backward-compatible with `schemaVersion: "1.0"`. Onion-skinning configuration MUST remain strictly transient (UI state / render option) and MUST NEVER be persisted into any project JSON file.
- **FR-002**: System MUST provide a pure, UI-independent module (`src/core/onionSkin.ts`) defining `OnionSkinConfig`, `OnionSkinGhostFrame`, `DEFAULT_ONION_SKIN_CONFIG`, `computeOnionSkinGhosts(animation, currentTime, config)`, and `buildOnionSkinTintFilterMatrix(hexColor)` (generating an sRGB `<feColorMatrix>` 4×5 matrix compatible with both browsers and `@resvg/resvg-js`).
- **FR-003**: `computeOnionSkinGhosts` MUST support:
  - `beforeCount` (`0..5`, default `2`) and `afterCount` (`0..5`, default `1`);
  - `mode: "keyframes" | "frames"` (default `"keyframes"`);
  - `opacity` (`0 < opacity <= 1`, default `0.35`, UI slider `0.10..0.60`);
  - `beforeTint` (default `#3b82f6`) and `afterTint` (default `#22c55e`);
  - deterministic distance-based opacity falloff `baseOpacity * ((count - step + 1) / count)` for step `1..count`;
  - loop-aware sampling (`loop: false` omits out-of-range frames; `loop: true` wraps across the `0`/`duration` seam while deduplicating within `1e-6`s);
  - paint-order sorting (farthest ghosts first, closest ghosts last) and unique per-ghost `idPrefix` (`onion-b<step>-`, `onion-a<step>-`).
- **FR-004**: System MUST provide a pure, UI-independent module (`src/core/pose.ts`) implementing:
  - `applyPoseToAnimation(animation, pose, time, options?)`: immutably stamps all overridden properties (numeric transforms including `zIndex`, plus `variant`) from `pose.nodes` into `animation.tracks` at `time` using `1e-6`s timestamp matching, defaulting `zIndex` easing to `"step"`, omitting `easing` on `"variant"` keyframes, and skipping/warning on orphaned node IDs when `options.rig` is supplied;
  - `capturePoseFromFrame(rig, animation, time, options)`: evaluates the frame and emits a clean, sparse `PoseDocument` containing only overrides differing from the rig's rest pose beyond `1e-4` epsilon (numeric transforms including `zIndex` with rest default `0`, and swap-slot `variant`s differing from `activeVariant`);
  - `findSymmetricNodePair(nodeId, rigNodeIds)`: detects left↔right pairs across `left_*`↔`right_*`, `*_left`↔`*_right`, `*_left_*`↔`*_right_*`, `*_l`↔`*_r`, and `*_L`↔`*_R` only when the counterpart exists in `rigNodeIds`;
  - `mirrorPoseOverrides(rig, overrides)`: swaps paired nodes' overrides while negating `x` and `rotation` (normalizing `-0` to `0`), negates `x` and `rotation` in place on unpaired/center nodes, preserves `y`/`scaleX`/`scaleY`/`opacity`/`zIndex`, and swaps `variant` to its symmetric sibling variant when one exists in that slot's children;
  - `mirrorAnimationFrame(rig, animation, time, options?)`: captures the evaluated frame at `time`, mirrors it via `mirrorPoseOverrides`, stamps the mirrored overrides at `time`, and resets any originally overridden property on a paired node whose counterpart was at rest back to its rig rest value at `time`.
- **FR-005**: `src/core/svgExport.ts` (`renderFrameInnerSvg` / `exportFrameToSvg`) and `src/core/contactSheet.ts` (`composeContactSheetSvg`) MUST accept an optional `onionSkin?: OnionSkinOptions` option (applicable when `animation` is provided), rendering tinted ghost frames behind the active frame using `<filter color-interpolation-filters="sRGB"><feColorMatrix .../></filter>` and per-ghost scoped `idPrefix` values (`${outerPrefix}onion-b<k>-`, `${outerPrefix}onion-a<k>-`) so `<clipPath>` and `<filter>` IDs never collide in single frames or contact sheets.
- **FR-006**: The web editor MUST add Animation-mode onion-skinning controls:
  - an **Onion Skin** toggle button in the toolbar/timeline header and keyboard shortcut `O` (Animation mode only, guarded against text inputs and `Ctrl`/`Cmd`/`Alt` modifiers, non-conflicting with `V`/`R`/`S`/`P`/`A`/`N`);
  - a compact settings popover for `Before` (`0..5`), `After` (`0..5`), `Mode` (`Keyframes` | `Frames`), and `Opacity` (`10%..60%`);
  - a non-interactive (`pointer-events: none`) ghost overlay rendered behind the active frame in `CanvasViewport`, hidden automatically outside Animation mode.
- **FR-007**: The web editor MUST provide a **Pose Library** panel/popover displaying all `.pose.json` files for the active character with live SVG thumbnail previews (each using an isolated `idPrefix`) and actions:
  - **Apply at Playhead** (Animation mode): applies the pose at `currentTime` via `applyPoseToAnimation` as a single Undo entry, saving only to the active `.anim.json` and never touching `rig.vstudio.json`;
  - **Open Pose**: loads the selected `.pose.json` in Pose mode;
  - **Save Frame as Pose** (Animation mode): captures the current frame via `capturePoseFromFrame`, prompts for a name, writes a unique `<slug>.pose.json` under the character's `poses/` directory via `createFile`, and refreshes the Pose Library;
  - **Mirror L↔R**: mirrors the active pose in Pose mode (`mirrorPoseOverrides`) or mirrors the frame at `currentTime` in Animation mode (`mirrorAnimationFrame`) as a single Undo entry (disabled/hidden in Rig mode).
- **FR-008**: `vstudio render` MUST support `--onion-skin` (and optional `--onion-before <0..5>`, `--onion-after <0..5>`, `--onion-mode keyframes|frames`, `--onion-opacity <0..1>`; passing any `--onion-*` option implicitly enables `--onion-skin`) on `.anim.json` targets in single-frame, sequence, and `--contact-sheet` modes for both SVG and PNG outputs, rejecting any `--onion-*` flag on rig/pose targets or out-of-range values with exit code `2`.
- **FR-009**: `vstudio patch` MUST support:
  - `--apply-pose <posePath>@<time>` (with optional `--easing <e>`, repeatable, animation-only): resolves `<posePath>` relative to `cwd` (splitting on the last `@`), parses the `.pose.json`, and stamps it into the target `.anim.json` at `<time>` (exit `2` on rig/pose targets or invalid syntax; exit `1` on missing/invalid pose file);
  - `--mirror` (with optional `--time <t>`, pose or animation only): mirrors `.pose.json` directly (rejects `--time` with exit `2`), mirrors `.anim.json` at `--time <t>` (requires `--time`, else exit `2`), and rejects `rig.vstudio.json` with exit `2`;
  - full compatibility with `--dry-run`, `--json`, and atomic file writes.

### Key Entities

- **Onion Skin Config (`OnionSkinConfig`)**: Transient viewport/render configuration (`beforeCount`, `afterCount`, `mode`, `opacity`, `beforeTint`, `afterTint`) controlling ghost-frame calculation and tint rendering. Never persisted to project JSON files.
- **Onion Skin Ghost Frame (`OnionSkinGhostFrame`)**: A computed ghost render descriptor (`time`, `direction: "before" | "after"`, `step`, `opacity`, `tint`, `idPrefix`) consumed identically by `CanvasViewport` and `svgExport.ts`.
- **Symmetric Node Pair**: A pair of semantic node IDs in a `RigDocument` related by a left↔right naming convention (`left_*`↔`right_*`, `*_left`↔`*_right`, `*_left_*`↔`*_right_*`, `*_l`↔`*_r`, `*_L`↔`*_R`) where both IDs exist in the rig.
- **Pose Library Entry**: A character-scoped `.pose.json` record discovered from the project file tree, paired with its parsed `PoseDocument` and live SVG preview thumbnail.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of pre-existing `schemaVersion: "1.0"` rig, pose, and animation files and all existing unit/CLI tests continue to validate and pass with zero regressions.
- **SC-002**: Pure unit tests for `src/core/onionSkin.ts` and `src/core/pose.ts` achieve 100% pass rate covering keyframe/frame sampling, loop wrapping vs clamping, 0-keyframe clips, distance-based opacity falloff, pose stamping (`zIndex` `"step"` default, `variant` omitted easing, orphaned-node handling), sparse pose capture (`1e-4` epsilon), and L↔R mirroring (symmetric pairs, asymmetric limbs, center nodes, symmetric variants, and one-sided animation resets).
- **SC-003**: In the web editor, an animator can toggle onion skinning with `O`, tune `Before`/`After`/`Mode`/`Opacity`, verify clipped parts render cleanly in both ghosts and active frame without pointer interference, browse live Pose Library thumbnails, apply a pose at playhead, mirror a pose or animation frame L↔R, and save a frame as a new `.pose.json`—each mutation undoable in a single `Ctrl/Cmd+Z` step with zero unintended writes to `rig.vstudio.json`.
- **SC-004**: `vstudio render <anim.json> --time <t> --onion-skin` produces visually tinted PNGs (via `@resvg/resvg-js`) and clean SVGs (in both single-frame and `--contact-sheet` modes) with zero `<clipPath>`/`<filter>` ID collisions, and `vstudio patch` applies poses and mirrors poses/animations atomically passing `vstudio validate --strict` with exit `0`.
- **SC-005**: `vstudio render` and `vstudio patch` reject 100% of tested invalid invocations (`--onion-skin` on rig/pose, `--apply-pose` on rig/pose, `--mirror` on `rig.vstudio.json`, `--mirror` without `--time` on `.anim.json`, missing pose files, out-of-range numeric flags) with documented exit codes (`2` for usage errors, `1` for domain errors) and zero file corruption.

## Assumptions

- **Schema Version Stability**: No new fields are added to `rig.vstudio.json`, `*.pose.json`, or `*.anim.json`, keeping `schemaVersion: "1.0"` 100% intact.
- **Symmetry Convention**: Mirroring relies on semantic left↔right node ID naming conventions (`left_*`↔`right_*`, `*_left`↔`*_right`, `*_left_*`↔`*_right_*`, `*_l`↔`*_r`, `*_L`↔`*_R`), matching Vector Studio's semantic-ID principle (Constitution Principle I) and existing rigs (`starter-mascot` and `monkeysee`). Explicit custom symmetry-map metadata in `rig.vstudio.json` is deferred out of scope (YAGNI).
- **No Persistent Onion-Skin Settings**: Onion-skin settings reset to defaults on page reload (transient editor state); persisting per-user UI preferences in `localStorage` is optional/non-blocking and never touches project JSON files.
- **Single-Frame Pose Stamping**: `--apply-pose` and **Apply at Playhead** stamp keyframes at a single timestamp; multi-frame pose-to-pose blending or pose asset thumbnails saved to disk are out of scope for Feature 006.

## Clarifications

### Session 2026-12-31 (Autonomous Clarification Pass 1 — Core Onion-Skin Math, SVG Tinting & Pose Semantics)

- **SVG Tinting Method Compatible with Both Browsers and `@resvg/resvg-js`**:
  - **Decision**: Tint each onion-skin ghost `<g>` using an inline SVG filter `<filter id="${prefix}vstudio-onion-tint" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="..." /></filter>` paired with `opacity="${ghost.opacity}"` on the ghost wrapper `<g>`. The 4×5 matrix blends source luminance (`0.299R + 0.587G + 0.114B`) toward the target tint RGB (default `#3b82f6` blue for before, `#22c55e` green for after) while keeping `A' = A`, preserving silhouette contrast and interior details.
  - **Rationale**: Directly verified against `@resvg/resvg-js` (pure red `#ff0000` tinted to blue RGBA `(36, 44, 108, 128)` at 0.5 opacity) and natively supported in all modern browsers, unlike CSS `filter` properties which `@resvg/resvg-js` ignores or `fill` overrides which would clobber strokes and gradients.
- **Distance-Based Opacity Falloff & Paint Order**:
  - **Decision**: For a direction with `count` ghosts (`step = 1..count`, where `step = 1` is closest to `currentTime`), compute `ghostOpacity = Number((baseOpacity * ((count - step + 1) / count)).toFixed(4))`. Sort returned ghosts in paint order: farthest step first (`step` descending, before ghosts then after ghosts at equal step), so closer ghosts draw cleanly on top of farther ghosts, and ALL ghosts render behind the active frame.
  - **Rationale**: Deterministic, strictly decreasing, guarantees `step = 1` matches the user-configured `opacity`, and never drops to `0`.
- **Sparse Pose Capture Threshold & Rest Defaults (`capturePoseFromFrame`)**:
  - **Decision**: Compare each node's evaluated `localTransform` against its rig rest `transform` across all 7 `TRANSFORM_PROPERTIES` (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`, `zIndex`, treating undefined rest `zIndex` as `0`) using epsilon `1e-4`. Include a `slot: true` `GroupNode`'s `resolvedVariant` only when it differs from `node.activeVariant`. Round captured numeric values to 4 decimal places (normalizing `-0` to `0`) and omit nodes with zero overridden properties.
  - **Rationale**: Produces minimal, git-friendly `.pose.json` files without floating-point interpolation noise.
- **Pose Application Easing & Matching (`applyPoseToAnimation`)**:
  - **Decision**: Match existing keyframes within `1e-6`s (`Math.abs(kf.time - time) <= 1e-6`), updating in place or inserting in ascending time order. When inserting a new keyframe (or when `options.easing` is explicitly specified): use `options.easing` if provided; otherwise default `zIndex` keyframes to `"step"` and other numeric properties to `"linear"`; ALWAYS omit `easing` on `"variant"` keyframes (per `VariantKeyframe` convention).
  - **Rationale**: Preserves snappy draw-order flips on `zIndex`, keeps variant tracks schema-clean, and matches `src/core/patch.ts` keyframe-matching precision.

### Session 2026-12-31 (Autonomous Clarification Pass 2 — Edge Cases, Loop Wrapping, Mirroring & CLI Guards)

- **Ghost Frames on `loop: true` vs `loop: false` and 0-Keyframe Animations**:
  - **Decision**:
    - `loop: false`: `"keyframes"` mode selects strictly earlier (`< currentTime - 1e-6`) and strictly later (`> currentTime + 1e-6`) unique keyframes; `"frames"` mode omits any `currentTime ± k / fps` outside `[0, duration]` (never stacking clamped duplicates at `0` or `duration`).
    - `loop: true` (with `duration > 0`): `"frames"` mode wraps `currentTime ± k / fps` modulo `duration` (`((t % duration) + duration) % duration`), deduplicating against `currentTime` and already-selected ghosts within `1e-6`s; `"keyframes"` mode wraps around the sorted unique keyframe list when fewer than `beforeCount`/`afterCount` keyframes exist on one side (treating `0` and `duration` as equivalent seam timestamps when `currentTime` is at either boundary).
    - 0 keyframes in `"keyframes"` mode (or `duration <= 0` in `"frames"` mode) returns `[]` cleanly.
  - **Rationale**: Gives animators accurate loop-seam onion skins on cyclic walk/idle animations while preventing stacked duplicate ghosts at the start/end of one-shot clips.
- **Applying a Pose with Orphaned Node IDs**:
  - **Decision**: When `options.rig` is provided to `applyPoseToAnimation`, any `nodeId` in `pose.nodes` not present in the rig is skipped (preventing dead tracks in `.anim.json`) and surfaced as a non-blocking `ORPHANED_NODE` warning; when `options.rig` is omitted, all `pose.nodes` entries are stamped deterministically. Both the web editor and `vstudio patch --apply-pose` load the referenced rig and pass it in.
  - **Rationale**: Keeps animations clean and `vstudio validate --strict`-passing even when applying an older pose after a rig refactor.
- **Mirroring Symmetric Pairs, Asymmetric Limbs (`tail_base`), Symmetric Variants & One-Sided Animation Pairs**:
  - **Decision**:
    - `findSymmetricNodePair` checks patterns in order: `left_*`↔`right_*`, `*_left`↔`*_right`, `*_left_*`↔`*_right_*` (handling MonkeySee's `head_left_ear`↔`head_right_ear`), `*_l`↔`*_r`, and `*_L`↔`*_R`, succeeding only when the counterpart exists in `rigNodeIds` and differs from `nodeId`.
    - Unpaired nodes—including center nodes (`body_root`, `torso`, `head`, `antenna`) AND asymmetric limbs (`tail_base`, `tail_mid`, `tail_tip`)—negate `x` and `rotation` in place (normalizing `-0` to `0`) and preserve `y`, `scaleX`, `scaleY`, `opacity`, `zIndex`.
    - On `slot: true` `GroupNode`s, if the `variant` ID has a symmetric sibling variant ID in `node.children` matching the same L↔R patterns, `variant` swaps to that sibling; otherwise it is preserved unchanged.
    - In `mirrorAnimationFrame(rig, animation, time)`, any property that was non-default at `time` on a paired node whose counterpart was at rest is explicitly keyed back to its rig rest value at `time` so the old side does not remain frozen in its unmirrored pose.
  - **Rationale**: Handles every real-world rig pattern in `starter-mascot` and `monkeysee` cleanly without corrupting asymmetric appendages or leaving ghosted one-sided tracks.
- **CLI `--apply-pose` Path Resolution & `--mirror` Target Guards**:
  - **Decision**:
    - `--apply-pose <posePath>@<time>` splits on `lastIndexOf("@")` and resolves `<posePath>` relative to `cwd` (matching all other `vstudio` path arguments). Missing/unreadable/invalid pose files exit with `EXIT_DOMAIN_ERROR` (`1`). Passing `--apply-pose` on `rig.vstudio.json` or `*.pose.json`, or malformed `<posePath>@<time>`, exits with `EXIT_USAGE_ERROR` (`2`).
    - `--mirror` is rejected on `rig.vstudio.json` with `EXIT_USAGE_ERROR` (`2`). On `*.anim.json`, `--time <t>` is required (omitting it exits with `2`). On `*.pose.json`, `--time` is forbidden (passing it exits with `2`).
    - `--onion-skin` and all `--onion-*` flags on `vstudio render` are rejected on non-animation targets (`rig.vstudio.json`, `*.pose.json`) with `EXIT_USAGE_ERROR` (`2`), as are out-of-range values (`--onion-before`/`--onion-after` outside integer `0..5`, `--onion-opacity` outside `(0, 1]`, or invalid `--onion-mode`).
  - **Rationale**: Matches `vstudio`'s strict exit-code contract (`0` = ok, `1` = domain error, `2` = usage error) and prevents accidental rig mutations.
- **Keyboard Shortcut `O` & Unique SVG ID Scoping**:
  - **Decision**: Bind `O` exclusively in Animation mode to toggle onion skinning, guarded against focus in `<input>`/`<textarea>`/`<select>`/`contentEditable` and against `Ctrl`/`Cmd`/`Alt` modifiers—leaving `V`/`R`/`S`/`P`/`A`/`N` completely untouched. Scope all ghost `<clipPath>` and `<filter>` IDs with `${outerPrefix}onion-b<k>-` / `${outerPrefix}onion-a<k>-` and all Pose Library thumbnail SVGs with `pose-thumb-<index>-`.
  - **Rationale**: Zero shortcut regressions and zero DOM/SVG ID collisions across canvas ghosts, contact-sheet tiles, and Pose Library thumbnails.
