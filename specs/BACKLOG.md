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

---

## Queued Specs (Prioritized)

### 005 — Bezier Path & Shape Authoring Tools
- Direct anchor-point and bezier handle editing on the canvas (add/move/delete vertices, smooth vs. corner handles).
- Pen tool and primitive shape creation/conversion directly inside the UI.

### 006 — Onion Skinning & Pose Helpers
- Configurable onion skinning (previous/next keyframes tinted on canvas) for smoother manual pose tweaking.
- Pose library browser (preview/apply `.pose.json` files directly into animation keyframes) and pose mirroring.

### 007 — Inverse Kinematics (IK), Constraints & Deformers
- 2-bone IK chains for arms and legs (drag a hand or foot target and let upper/lower limb angles solve automatically, while storing clean keyframe data).
- Rotation limits on joints so limbs bend naturally.
- Curve/bone deformers for seamless rubber-hose limbs, tails, or hair strands.

### 008 — Animation Polish & Multi-Format Export
- Visual easing curve editor (cubic-bezier handles, "animate on 2s" stepping helpers for snappy cartoon timing).
- Animated export formats: WebM/MP4 video, GIF, spritesheet + JSON metadata, and Lottie / standalone lightweight JS/SVG runtime.
- Secondary motion / follow-through helpers (spring/lag for hair, ears, tails, capes).

### 009 — Antigravity Plugin / Skill Integration
- Package Vector Studio's schema guide, CLI commands, and visual feedback workflow as a dedicated Antigravity skill/plugin so agents know how to author, rig, inspect, and animate mascots out of the box.
