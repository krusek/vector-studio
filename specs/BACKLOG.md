# Vector Studio Backlog

Queued feature specs for future iterations. Pull any item into `/speckit-specify` when ready to design and build it.

## Active / Next Up

- **`001-core-rig-editor`** *(Drafted — see [spec.md](./001-core-rig-editor/spec.md))*
  Lean v1: modular `rig.vstudio.json` + `*.pose.json` + `*.anim.json` schemas, hierarchical groups with joint pivots, local web editor with disk sync, direct canvas manipulation, keyframe timeline, starter mascot folder, and SVG export.

---

## Queued Specs (Prioritized)

### 002 — Agent CLI & Visual Feedback Loop
- CLI (`vstudio`) to validate rig, pose, and animation files against schemas, inspect rig hierarchies/clips, and apply semantic patches (e.g., update a keyframe, recolor a group, adjust a pivot).
- Headless frame/contact-sheet renderer (export specific timestamps or a filmstrip PNG) so an agent can visually inspect its own character art and animation poses and self-correct.

### 003 — Character Swap Slots (Drawing Substitutions)
- Named variant slots inside a group (e.g., `eyes`: `neutral | happy | blink | surprised`; `mouth`: `A | E | O | M | smile | frown`; `hand`: `open | fist | point`; turnaround views).
- Keyframeable active variant on the timeline so characters can blink, lip-sync, and emote without duplicating geometry.

### 004 — Dynamic Draw Order (Z-Nudging) & Clipping/Masking
- **Z-Nudging**: Keyframeable `zIndex` on nodes/groups so limbs or props can pass in front of or behind the torso mid-animation without reparenting the rig.
- **Clipping / Cutters**: Mask a child group by a sibling or parent vector shape (e.g., pupils clipped inside `eye_white`, teeth/tongue clipped inside `mouth`).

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
