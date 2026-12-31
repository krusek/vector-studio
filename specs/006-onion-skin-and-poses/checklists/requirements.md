# Requirements & Design Verification Checklist: Onion Skinning & Pose Helpers

**Feature**: `006-onion-skin-and-poses` | **Created**: 2026-12-31 | **Spec**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md) | **Data Model**: [data-model.md](../data-model.md)

## Functional Requirements (FR-001 – FR-009)

- [x] **FR-001 (Schema v1.0 & Transient State)**: `RigDocument`, `PoseDocument`, and `AnimationDocument` remain 100% backward-compatible with `schemaVersion: "1.0"`. Onion-skin configuration is strictly transient (UI/render state) and is never written into any project JSON file.
- [x] **FR-002 (Core Onion-Skin Module)**: `src/core/onionSkin.ts` is pure and UI-independent, exporting `OnionSkinMode`, `OnionSkinOptions`, `OnionSkinConfig`, `OnionSkinGhost`, `OnionSkinGhostFrame`, `DEFAULT_ONION_SKIN_CONFIG`, `resolveOnionSkinConfig`, `computeOnionSkinGhosts`, and `buildOnionSkinTintFilterMatrix`.
- [x] **FR-003 (Ghost Sampling & Falloff)**: `computeOnionSkinGhosts` supports `beforeCount` (`0..5`, default `2`), `afterCount` (`0..5`, default `1`), `mode` (`"keyframes" | "frames"`, default `"keyframes"`), `opacity` (`(0, 1]`, default `0.35`), `beforeTint` (`#3b82f6`), `afterTint` (`#22c55e`), distance falloff `baseOpacity * ((count - step + 1) / count)`, loop-aware sampling, farthest-to-closest paint order, and unique `idPrefix` (`onion-b<step>-`, `onion-a<step>-`).
- [x] **FR-004 (Core Pose & Mirror Module)**: `src/core/pose.ts` is pure and UI-independent, exporting `applyPoseToAnimation`, `capturePoseFromFrame`, `findSymmetricNodePair`, `mirrorPoseOverrides`, `mirrorPoseDocument`, and `mirrorAnimationFrame` with exact epsilon (`1e-6`s keyframe matching, `1e-4` sparse capture), `zIndex` `"step"` default easing, omitted `variant` easing, and optional rig-aware `ORPHANED_NODE` handling.
- [x] **FR-005 (SVG Export & Contact Sheet)**: `renderFrameInnerSvg`, `exportFrameToSvg`, and `composeContactSheetSvg` accept optional `onionSkin`, rendering tinted ghosts behind the active frame using `<filter color-interpolation-filters="sRGB"><feColorMatrix type="matrix" .../></filter>` and scoped IDs (`${outerPrefix}onion-b<k>-`, `${outerPrefix}onion-a<k>-`) with zero `<clipPath>` or `<filter>` collisions.
- [x] **FR-006 (Web Editor Onion Skinning)**: Animation mode includes an **Onion Skin** toggle button, `O` keyboard shortcut (Animation mode only, input/modifier guarded, non-conflicting with `V`/`R`/`S`/`P`/`A`/`N`), compact popover (`Before: 0..5`, `After: 0..5`, `Mode: Keyframes | Frames`, `Opacity: 10%..60%`), and `pointer-events: none` ghost overlay hidden automatically in Rig/Pose mode.
- [x] **FR-007 (Web Editor Pose Library & Mirroring)**: Pose Library panel/popover lists all `.pose.json` files for the active character with live SVG thumbnails (isolated `pose-thumb-<index>-` prefixes), **Apply at Playhead** (single Undo entry, animation-only save), **Open Pose**, **Save Frame as Pose** (collision-safe `poses/<slug>.pose.json` via `createFile`), and **Mirror L↔R** (Pose & Animation modes, single Undo entry, disabled/hidden in Rig mode).
- [x] **FR-008 (CLI `vstudio render --onion-skin`)**: Supports `--onion-skin`, `--onion-before <0..5>`, `--onion-after <0..5>`, `--onion-mode keyframes|frames`, and `--onion-opacity <0..1>` on `.anim.json` targets across single-frame, sequence, and `--contact-sheet` modes for SVG and PNG outputs; rejects non-animation targets and out-of-range values with exit code `2`.
- [x] **FR-009 (CLI `vstudio patch` Pose & Mirror)**: Supports repeatable `--apply-pose <posePath>@<time>` (with optional `--easing <e>`, animation-only, `lastIndexOf("@")` parsing, `cwd`-relative path) and `--mirror` (pose directly; animation with required `--time <t>`; forbidden on rig; forbidden `--time` on pose), compatible with `--dry-run`, `--json`, `--strict`, and atomic writes.

## Edge Cases & Correctness

- [x] **Browser & `@resvg/resvg-js` Tinting Parity**: SVG `<filter color-interpolation-filters="sRGB"><feColorMatrix type="matrix" .../></filter>` tints pixels visibly and accurately in both browsers and headless `@resvg/resvg-js` PNG rasterization without breaking `clipBy` masks.
- [x] **`loop: false` Boundaries**: Keyframes mode selects strictly `< currentTime - 1e-6` / `> currentTime + 1e-6`; frames mode omits out-of-range timestamps outside `[0, duration]` without clamping duplicates.
- [x] **`loop: true` Seam Wrapping**: Wraps modulo `duration` in frames mode and across the unique keyframe list in keyframes mode (treating `0` and `duration` as equivalent seam points when at boundary), deduplicating within `1e-6`s.
- [x] **0-Keyframe & Zero-Duration Clips**: `computeOnionSkinGhosts` returns `[]` cleanly without throwing.
- [x] **Orphaned Pose Nodes**: `applyPoseToAnimation` with `options.rig` skips unknown `nodeId`s and emits non-blocking `ORPHANED_NODE` warnings; without `options.rig`, stamps all entries deterministically.
- [x] **Symmetric Pairs, Asymmetric Limbs & Center Nodes**: Pairs `left_*`↔`right_*`, `*_left`↔`*_right`, `*_left_*`↔`*_right_*`, `*_l`↔`*_r`, `*_L`↔`*_R` only when counterpart exists in rig; negates `x` and `rotation` in place (normalizing `-0` to `0`) on center nodes (`head`, `torso`) and asymmetric limbs (`tail_base`, `tail_mid`, `tail_tip`); swaps symmetric slot `variant` siblings when present.
- [x] **One-Sided Animation Pair Reset**: `mirrorAnimationFrame` resets originally overridden properties on paired nodes whose counterpart was at rest back to their rig rest value at `time`.
- [x] **Zero SVG ID Collisions**: Ghost `<clipPath>`/`<filter>` IDs, contact-sheet tile+ghost IDs, active canvas IDs, and Pose Library thumbnail IDs are all disjoint.
- [x] **Save Frame as Pose Filename Collisions**: Slugifies pose names into `poses/<slug>.pose.json` and auto-suffixes `-2`, `-3`, ... so existing pose files are never overwritten.
- [x] **CLI Error & Exit-Code Discipline**: Exit `2` for all invalid flag combinations/target mismatches (`--onion-*` on rig/pose, `--apply-pose` on rig/pose, `--mirror` on rig, `--mirror` without `--time` on anim, `--mirror --time` on pose, out-of-range numbers); exit `1` for missing/invalid pose files or `--strict` warnings; zero files written on error.

## Backward Compatibility & Constitution v1.1.0 Compliance

- [x] **Zero New Dependencies**: `package.json` runtime and dev dependencies are unchanged.
- [x] **Zero Regressions**: All existing unit tests (`tests/unit/*`), integration tests (`tests/integration/*`), `npm run typecheck`, `npm run build`, and `vstudio validate --strict characters/` pass cleanly.
- [x] **Principle I (Modular File-Based Source of Truth)**: No opaque binary state; onion-skin settings never serialized to JSON; full CLI parity.
- [x] **Principle II (Round-Trip Safety)**: Pose/animation operations never touch `rig.vstudio.json`; Mirror L↔R is unavailable in Rig mode and rejected by CLI on rig files.
- [x] **Principle III & IV (Hierarchy & Character North Star)**: All operations preserve pivot hierarchy, swap slots, z-order, and `clipBy` masks on real characters (`starter-mascot`, `monkeysee`).
- [x] **Principle V (Lean / YAGNI)**: No speculative schema extensions, no custom symmetry maps, no multi-frame pose blending.
- [x] **Principle VI (Deterministic Evaluation & Testability)**: Pure core modules (`src/core/onionSkin.ts`, `src/core/pose.ts`) are shared identically by web editor and CLI with comprehensive unit tests.
