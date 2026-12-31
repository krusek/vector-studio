# Vector Studio Backlog

Queued feature specs for future iterations. Pull any item into `/speckit-specify` when ready to design and build it.

## Active / Next Up

- **`001-core-rig-editor`** *(Drafted — see [spec.md](./001-core-rig-editor/spec.md))*
  Lean v1: semantic `.vstudio.json` file format, hierarchical groups with joint pivots, local web editor with disk sync, direct canvas manipulation, keyframe timeline, starter mascot rig, and SVG export.

---

## Queued Specs (Prioritized)

### 002 — Agent CLI & Visual Feedback Loop
- CLI (`vstudio`) to validate `.vstudio.json` files against the schema, inspect rig hierarchies/clips, and apply semantic patches (e.g., update a keyframe, recolor a group, adjust a pivot).
- Headless frame/contact-sheet renderer (export specific timestamps or a filmstrip PNG) so an agent can visually inspect its own character art and animation poses and self-correct.

### 003 — Character Swap Slots (Expressions, Mouths, Hands)
- Named variant slots inside a group (e.g., `eyes`: `neutral | happy | blink | surprised`; `mouth`: `smile | open | o_shape`; `hand`: `open | fist | point`).
- Keyframeable active variant on the timeline so characters can blink, talk, and emote without duplicating geometry.

### 004 — Bezier Path & Shape Authoring Tools
- Direct anchor-point and bezier handle editing on the canvas (add/move/delete vertices, smooth vs. corner handles).
- Pen tool and primitive shape creation/conversion directly inside the UI.

### 005 — Onion Skinning & Pose Helpers
- Configurable onion skinning (previous/next keyframes tinted on canvas) for smoother manual pose tweaking.
- Named pose library (save/apply reusable poses like `wave_high`, `idle_rest`) and pose mirroring.

### 006 — Inverse Kinematics (IK) & Constraints
- 2-bone IK chains for arms and legs (drag a hand or foot target and let upper/lower limb angles solve automatically, while still baking or storing clean keyframe data).
- Rotation limits on joints so limbs bend naturally.

### 007 — Animation Polish & Multi-Format Export
- Visual easing curve editor (cubic-bezier handles, step/hold interpolation for snappy character poses).
- Animated export formats: WebM/MP4 video, GIF, spritesheet + JSON metadata, and Lottie / standalone lightweight JS/SVG runtime.
- Secondary motion / follow-through helpers (spring/lag for hair, ears, tails, capes).

### 008 — Antigravity Plugin / Skill Integration
- Package Vector Studio's schema guide, CLI commands, and visual feedback workflow as a dedicated Antigravity skill/plugin so agents know how to author, rig, inspect, and animate mascots out of the box.
