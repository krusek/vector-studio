# Vector Studio Backlog

Queued feature specs for future iterations. Pull any item into `/speckit-specify` when ready to design and build it.

## Completed Specs

- **`001-core-rig-editor`** *(Completed — see [spec.md](./001-core-rig-editor/spec.md))*
  Lean v1: modular `rig.vstudio.json` + `*.pose.json` + `*.anim.json` schemas, hierarchical groups with joint pivots, local web editor with disk sync, direct canvas manipulation, keyframe timeline, starter mascot folder, and SVG export.
- **`002-agent-cli-render`** *(Completed — see [spec.md](./002-agent-cli-render/spec.md))*
  Agent CLI (`vstudio`) with `validate`, `inspect`, `render` (headless PNG/SVG frames, labeled contact sheets, world-space pivot overlays), and atomic semantic `patch` operations.
- **`003-character-swap-slots`** *(Completed — see [spec.md](./003-character-swap-slots/spec.md))*
  Drawing substitutions on any `GroupNode` (`slot: true`, `activeVariant`), Pose `variant` overrides, discrete step/hold `"property": "variant"` animation tracks, full `vstudio` CLI support (`validate`/`inspect`/`patch --set-variant`/`render`), mode-aware web editor controls, and expressive `eyes` + `mouth` slots on Pip the Bot and MonkeySee.
- **`004-z-nudging-and-clipping`** *(Completed — see [spec.md](./004-z-nudging-and-clipping/spec.md))*
  Dynamic sibling-scoped draw order (`zIndex` across rigs, poses, and animations with stable sorting), vector shape clipping/cutters (`clipBy` via SVG `<defs><clipPath>` with per-tile contact-sheet ID scoping), full `vstudio` CLI support (`--set-clip`, `zIndex`, `INVALID_CLIP_TARGET`/`CLIP_CYCLE`/`DEGENERATE_CLIP_SHAPE`/`INACTIVE_CLIP_TARGET`), mode-aware web editor UI, and upgraded MonkeySee demos (sclera-clipped glancing pupils and dynamic tail Z-nudging).
- **`005-bezier-path-authoring`** *(Completed — see [spec.md](./005-bezier-path-authoring/spec.md))*
  Pure SVG 1.1 path parser/cubic bezier engine (`src/core/path.ts`) with W3C Appendix F.6 arc conversion, de Casteljau subdivision, primitive-to-path conversion, and deterministic 2-decimal serialization; Rig-mode **Edit Path (`A`)**, **Pen (`N`)**, **+ Shape**, and **Convert to Path** tools in the web editor; and full `vstudio patch` CLI parity (`--set-path`, `--convert-to-path`, `--add-shape`, `--delete-node`).
- **`006-onion-skin-and-poses`** *(Completed — see [spec.md](./006-onion-skin-and-poses/spec.md))*
  Pure onion-skin ghost-frame engine (`src/core/onionSkin.ts`) and pose/symmetry mirroring helpers (`src/core/pose.ts`); Animation-mode canvas onion skinning (`O` shortcut, settings popover, sRGB `<feColorMatrix>` tint filters, per-ghost `<clipPath>` scoping); **Pose Library** browser with live isolated-prefix SVG thumbnails, **Apply at Playhead**, **Open Pose**, **Save Frame as Pose**, and **Mirror L↔R**; and full CLI parity (`vstudio render --onion-skin`, `vstudio patch --apply-pose` / `--mirror`).
- **`007-ik-constraints-deformers`** *(Completed — see [spec.md](./007-ik-constraints-deformers/spec.md))*
  Joint rotation limits (`GroupNode.constraints.rotation`), pure parent-space 2-bone analytical IK (`src/core/ik.ts`, `RigDocument.ikChains`, writing standard FK `rotation` overrides/keyframes), Linear Blend Skinning curve/bone deformers (`src/core/deformer.ts`, `ShapeNode.deformer`, `EvaluatedNode.deformedPathD` across Canvas/SVG/PNG/contact-sheet/onion-skin/clipPath renderers), full `vstudio` CLI parity (`validate`, `inspect`, `patch --set-rotation-limit`/`--add-ik`/`--remove-ik`/`--set-deformer`/`--solve-ik`, `render`), visual editor **Bones & IK (`B`)** overlay with live IK Target dragging and Rig-mode Inspector controls, and upgraded Pip the Bot & MonkeySee arm IK rigs.
- **`008-pinned-ik-and-pose-locks`** *(Completed — see [spec.md](./008-pinned-ik-and-pose-locks/spec.md))*
  Pose/Animation joint translation locks (`GroupNode.constraints.lockTranslate` + smart defaults via `isNodeTranslateLocked`), world-space pinned IK targets (`solvePinnedIkAfterParentMove`, `keepEffectorLevel` flat-foot counter-rotation, mirrored parent support), full `vstudio` CLI parity (`validate` `INVALID_TRANSLATE_LOCK`, `inspect`, `patch --set-translate-lock`/`--move-with-pins`/`--pin-ik`/`--keep-level`), visual editor **Pin Feet** toggle, always-visible emerald/cyan canvas pin badges, locked-joint drag routing, `Shift` rigid translation, Inspector **Pinned IK** & **Translate Lock** controls, and upgraded bent-knee flat-footed crouch demos on MonkeySee & Monkey Main.
- **`009-animation-polish-export`** *(Completed — see [spec.md](./009-animation-polish-export/spec.md))*
  CSS-standard custom `cubic-bezier(x1,y1,x2,y2)` easing solver (`src/core/easing.ts`, `< 1e-5` precision, overshoot/anticipation support, cartoon presets `snappy`/`overshoot`/`anticipate`/`bounceOut`), "Animate on 2s / 3s" stepped playback (`AnimationDocument.stepHold`, `quantizeAnimationTime`, `bakeStepOnTwos`), pure secondary-motion spring follow-through baker (`src/core/spring.ts`, damped harmonic oscillator with seamless `loop: true` warm-up and constraint clamping), multi-format animated export (`src/core/exportFormats.ts` — Spritesheet PNG + `.atlas.json`, pure-JS `gifenc` Animated GIF89a, `< 5 KB` self-contained SVG/JS HTML runtime, and browser-native WebM video with graceful fallback), full `vstudio` CLI parity (`export`, `patch --set-step-hold`/`--bake-step-hold`/`--bake-spring`/`cubic-bezier(...)`, `validate`, `inspect`), and visual editor Timeline Easing Curve Editor, On 1s/2s/3s toggle, Add Spring popover, and TopBar **Export ▾** menu.

---

## Queued Specs (Prioritized)

### 010 — Antigravity Plugin / Skill Integration
- Package Vector Studio's schema guide, CLI commands, and visual feedback workflow as a dedicated Antigravity skill/plugin so agents know how to author, rig, inspect, and animate mascots out of the box.
