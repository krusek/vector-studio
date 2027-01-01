# Vector Studio

An **agent-native, file-based vector graphic and skeletal animation studio** built for tight collaboration between AI agents and humans—with a focus on mascots and characters.

## Core Idea

- **Clean, semantic files on disk (`.vstudio.json`)**: Named parts, hierarchical groups with explicit joint pivots, and declarative keyframe animations that agents can author and patch reliably.
- **Visual direct-manipulation editor**: Open the same file on a live canvas to tweak shapes, adjust joint pivots, pose limbs, and refine keyframes—saving clean diffs right back to disk.
- **Two-way loop**: Agents draft characters and animations; you tweak them visually; agents iterate while keeping your edits.

## Quickstart

```bash
npm install
npm run dev      # Start local studio editor + file-sync server
npm test         # Run Vitest unit and integration suite
npm run build    # Type-check and build production bundle
```

On launch, Vector Studio automatically loads the bundled starter mascot ("Pip the Bot") from [`characters/starter-mascot/`](characters/starter-mascot/).

## Character Folder Layout

Each character lives in its own folder under `characters/<name>/` with modular, human- and agent-editable JSON files:

```text
characters/<name>/
├── rig.vstudio.json           # Hierarchical vector rig (groups, shapes, pivots, styles)
├── poses/
│   └── *.pose.json            # Named static poses referencing ../rig.vstudio.json
└── animations/
    └── *.anim.json            # Keyframe animations referencing ../rig.vstudio.json
```

See [`characters/starter-mascot/`](characters/starter-mascot/) for a complete working example (`rig.vstudio.json`, `poses/wave-high.pose.json`, `animations/wave.anim.json`, and `animations/idle.anim.json`).

## Agent-Ready Schema Guide

All three file formats use `"schemaVersion": "1.0"`, UTF-8 JSON with 2-space indentation, and preserve unknown metadata fields on round-trip save. Full contract details are documented in [`specs/001-core-rig-editor/data-model.md`](specs/001-core-rig-editor/data-model.md).

- **Rig (`rig.vstudio.json`)**: Defines `canvas` (`width`, `height`, `background`), an optional `ikChains` array of 2-bone analytical IK descriptors (`id`, `name`, `upperId`, `lowerId`, `effectorId`, `bendDirection`, `enabled`), and a `root` group tree of `"group"` and `"shape"` nodes. Every node has a tree-wide unique semantic `id`, `name`, `visible`, `pivot` (`{ x, y }`), and `transform` (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`, plus optional sibling-scoped `zIndex`). Any `"group"` can define `constraints.rotation` (`{ min, max }` in degrees), `constraints.lockTranslate` (`boolean`, controlling Pose/Animation translation lock behavior over smart defaults), and/or act as a **Swap Slot** (`slot: true`, `activeVariant: "<childId>"`) whose direct children are mutually exclusive drawing variants (e.g., `eyes`, `mouth`). Any node can specify `clipBy: "<shapeId>"` to mask itself using any non-descendant `ShapeNode` in the rig (rendered via SVG `<defs><clipPath>`). Shape nodes specify `geometry` (`path`, `rect`, `circle`, `ellipse`, `polygon`, or `line`), `style` (`fill`, `stroke`, `strokeWidth`, `strokeLinecap`, `strokeLinejoin`), and on `"path"` shapes an optional `deformer` (`{ type: "curve", boneIds, falloff? }`) for smooth Linear Blend Skinning across bone chains. Draw order is depth-first, stably sorted per group by `(zIndex, originalIndex)`.
- **Pose (`poses/*.pose.json`)**: References `"rig": "../rig.vstudio.json"` and maps semantic `nodeId`s under `nodes` to sparse absolute local transform overrides (including `zIndex`) and/or `variant` slot overrides; omitted properties inherit from the rig rest pose.
- **Animation (`animations/*.anim.json`)**: References `"rig": "../rig.vstudio.json"` with `duration`, `fps`, `loop`, optional `stepHold` (`>= 1` integer for "Animate on 2s / 3s" stepped playback), and `tracks` (`nodeId`, `property`, `keyframes`). Transform tracks (including `"property": "zIndex"`) keyframe `{ time, value, easing }` supporting both named curves (`"linear" | "easeIn" | "easeOut" | "easeInOut" | "step"`) and CSS-standard `"cubic-bezier(x1,y1,x2,y2)"` curves (including anticipation `< 0` and overshoot `> 1`), and `"property": "variant"` tracks keyframe discrete step/hold drawing substitutions. Editing a pose or animation file never mutates `rig.vstudio.json`, and external edits on disk hot-reload live in the studio.

## Agent CLI (`vstudio`)

Vector Studio includes a zero-browser Node CLI (`vstudio`) for autonomous agent validation, compact rig inspection, headless PNG/SVG rendering, multi-format animated export, and atomic semantic patching:

```bash
npm run build:cli

# 1. Validate schemas, duplicate IDs, relative rig refs, swap slots, clip masks, IK chains, deformers, easing curves, stepHold, and orphaned nodeIds
node ./bin/vstudio.mjs validate characters/ --strict --json

# 2. Compact semantic inspection (surfaces swap slots, clipBy masks, zIndex, rotation limits, translate locks, deformers, IK chains, stepHold, and cubic-bezier curves)
node ./bin/vstudio.mjs inspect characters/monkeysee
node ./bin/vstudio.mjs inspect characters/monkeysee --node right_upper_arm --json

# 3. Headless PNG/SVG frame & labeled contact-sheet rendering (with world-space pivots & onion skinning)
node ./bin/vstudio.mjs render characters/starter-mascot/rig.vstudio.json --out tmp/pip.png
node ./bin/vstudio.mjs render characters/starter-mascot/animations/wave.anim.json \
  --frames 6 --contact-sheet --cols 3 --show-pivots --out tmp/wave-sheet.png
node ./bin/vstudio.mjs render characters/starter-mascot/animations/wave.anim.json \
  --time 0.75 --onion-skin --onion-before 2 --onion-after 1 --onion-mode keyframes --out tmp/wave-onion.png

# 4. Multi-format animated export (Spritesheet PNG + .atlas.json, transparent GIF89a, and self-contained <5KB SVG/JS HTML player)
node ./bin/vstudio.mjs export characters/starter-mascot/animations/wave.anim.json \
  --format spritesheet --out tmp/wave-sheet.png --fps 12 --width 256 --cols 4 --json
node ./bin/vstudio.mjs export characters/starter-mascot/animations/wave.anim.json \
  --format gif --out tmp/wave.gif --fps 12 --width 256 --background transparent --json
node ./bin/vstudio.mjs export characters/starter-mascot/animations/wave.anim.json \
  --format runtime --out tmp/wave-player.html --fps 12 --json

# 5. Atomic, schema-validated semantic patches (--dry-run supported)
node ./bin/vstudio.mjs patch characters/starter-mascot/rig.vstudio.json \
  --set-pivot right_upper_arm x=335,y=252 --compensate --dry-run --json
node ./bin/vstudio.mjs patch characters/monkeysee/rig.vstudio.json \
  --set-clip left_eye_pupil=left_eye_sclera --dry-run --json
node ./bin/vstudio.mjs patch characters/monkeysee/rig.vstudio.json \
  --set-rotation-limit right_forearm=-145,45 \
  --set-translate-lock head=true \
  --add-ik custom_arm_ik:right_upper_arm:right_forearm:right_hand:-1 --dry-run --json
node ./bin/vstudio.mjs patch characters/monkeysee/rig.vstudio.json \
  --set-deformer tail_curve=body,tail_base,tail_mid,tail_tip:1.2 --dry-run --json
node ./bin/vstudio.mjs patch characters/monkeysee/poses/cheer.pose.json \
  --solve-ik right_arm_ik=375,195 --solve-ik left_arm_ik=130,210 --dry-run --json
node ./bin/vstudio.mjs patch characters/monkeysee/poses/crouch.pose.json \
  --move-with-pins body_root=0,24 --pin-ik left_leg_ik --pin-ik right_leg_ik --keep-level --dry-run --json
node ./bin/vstudio.mjs patch characters/monkeysee/animations/jump-cheer.anim.json \
  --solve-ik right_arm_ik=375,195 --time 0.5 --easing easeInOut --dry-run --json
node ./bin/vstudio.mjs patch characters/starter-mascot/animations/wave.anim.json \
  --set-step-hold 2 \
  --set-keyframe node=head,prop=rotation,time=0.5,value=12,easing=cubic-bezier(0.34,1.56,0.64,1) \
  --bake-spring antenna:head:stiffness=120,damping=14,amplitude=0.45 --dry-run --json
node ./bin/vstudio.mjs patch characters/monkeysee/rig.vstudio.json \
  --add-shape head:rect:brow_badge:width=24,height=10 --convert-to-path brow_badge \
  --set-path 'brow_badge=M 0 0 C 8 -6 16 -6 24 0' --dry-run --json
node ./bin/vstudio.mjs patch characters/monkeysee/rig.vstudio.json \
  --delete-node brow_badge --dry-run --json
node ./bin/vstudio.mjs patch characters/starter-mascot/poses/wave-high.pose.json \
  --set-variant eyes=eyes_happy --set-variant mouth=mouth_open --dry-run --json
node ./bin/vstudio.mjs patch characters/monkeysee/animations/jump-cheer.anim.json \
  --set-keyframe node=tail_base,prop=zIndex,time=0.45,value=1,easing=step --dry-run --json
node ./bin/vstudio.mjs patch characters/starter-mascot/animations/wave.anim.json \
  --apply-pose characters/starter-mascot/poses/wave-high.pose.json@0.5 --easing easeInOut --dry-run --json
node ./bin/vstudio.mjs patch characters/starter-mascot/poses/wave-high.pose.json \
  --mirror --dry-run --json
node ./bin/vstudio.mjs patch characters/starter-mascot/animations/wave.anim.json \
  --mirror --time 0.75 --dry-run --json
```

All subcommands support `--json` (strictly one valid JSON object on `stdout`) and deterministic exit codes (`0` = valid/ok, `1` = domain/schema error, `2` = usage/I/O error).

## Rig-Mode Authoring, Animation Helpers & Keyboard Shortcuts

In **Rig** mode, you can author and reshape vector artwork directly on the canvas using **Edit Path (`A`)** (drag anchors/handles with `Alt` break-smooth and `Shift` angle snap, click curve segments to subdivide, double-click anchors to toggle smooth/corner), **Pen (`N`)** (click for corners, drag for smooth cubic curves, close on the start anchor or press `Enter`), **+ Shape** (`Rect`, `Ellipse`, `Circle`, `Polygon`, `Line`, `Path` in the canvas toolbar or Rig Tree), and **Convert to Path** in the Inspector. You can also configure **Rotation Limits**, **Translate in Pose/Anim** (`Auto (Smart)` / `Locked` / `Unlocked`), **Curve Deformers**, and **2-Bone IK Chains** directly in the Rig-mode Inspector.

In **Animation** and **Pose** modes, connected joints are safely **translate-locked** by default so dragging with Move (`V`) never accidentally detaches limbs (locked IK effectors route smoothly to IK dragging; other locked joints pivot around their joint with a session-only **Unlock X/Y** toggle in the Inspector). Click **Pin Feet** in the top bar (or pin individual chains in the Inspector's **Pinned IK** section with optional **Keep Flat**) to plant feet in world space—then drag `body_root` down for a 1-drag flat-footed knee-bending crouch (or hold `Shift` while dragging to translate rigidly and shift pins). Press **`B`** (or click **Bones**) to toggle the **Bones & IK** overlay and drag circular **IK Target** handles to solve 2-bone limbs live within joint rotation limits (writing clean FK `rotation` overrides/keyframes without modifying `rig.vstudio.json`). In the **Timeline**, polish cartoon motion with the interactive **Easing Curve Editor** (draggable cubic-bezier handles with anticipation/overshoot and one-click `Snappy`, `Overshoot`, `Anticipate`, `Bounce` presets), **On 1s / On 2s / On 3s** stepped playback (plus optional **Bake 2s**), and the **Spring** secondary-motion follow-through baker (single Undo snapshot). Use the top bar **Export ▾** menu to download **Current Frame (SVG)**, **Spritesheet (PNG + Atlas JSON)**, **Animated GIF**, **Standalone Web Player (.html)**, or browser-native **WebM Video**. You can also inspect motion arcs with **Onion Skinning (`O`)** (configurable `Before`/`After` ghost count, `Keyframes | Frames` sampling mode, and opacity in the timeline popover), browse live SVG thumbnails in the **Pose Library** (**Apply at Playhead**, **Open Pose**, and **Save Frame as Pose**), and flip symmetric limbs/center transforms in one click with **Mirror L↔R** (disabled in Rig mode so `rig.vstudio.json` is never mutated).

| Shortcut | Action |
| --- | --- |
| `V` | Move tool |
| `R` | Rotate tool |
| `S` | Scale tool |
| `P` | Pivot edit mode (Rig mode) |
| `A` | Edit Path tool — Bezier anchors & handles (Rig mode) |
| `N` | Pen tool — draw new Bezier paths (Rig mode) |
| `B` | Toggle Bones & IK overlay (all modes; draggable IK targets in Pose/Animation) |
| `O` | Toggle Onion Skinning (Animation mode) |
| `Enter` / `Esc` | Commit open Pen path / Cancel Pen draft or exit Edit Path |
| `Delete` / `Backspace` | Delete selected Bezier anchor (Edit Path mode) |
| `Space` | Play / Pause timeline |
| `Cmd/Ctrl+S` | Save active file |
| `Cmd/Ctrl+Z` | Undo (`Cmd/Ctrl+Shift+Z` to Redo) |

## Spec-Driven Development (Spec Kit)

This repository uses [GitHub Spec Kit](https://github.com/github/spec-kit) with the Antigravity (`agy`) integration:

- **Constitution**: [`.specify/memory/constitution.md`](.specify/memory/constitution.md) — core architectural principles.
- **Feature Backlog**: [`specs/BACKLOG.md`](specs/BACKLOG.md) — completed and queued specs (Antigravity plugin/skill).
- **Completed Specs**:
  - [`specs/001-core-rig-editor/spec.md`](specs/001-core-rig-editor/spec.md) — Lean v1 Core Rig & Keyframe Editor.
  - [`specs/002-agent-cli-render/spec.md`](specs/002-agent-cli-render/spec.md) — Agent CLI & Visual Feedback Loop (`vstudio`).
  - [`specs/003-character-swap-slots/spec.md`](specs/003-character-swap-slots/spec.md) — Character Swap Slots (Drawing Substitutions).
  - [`specs/004-z-nudging-and-clipping/spec.md`](specs/004-z-nudging-and-clipping/spec.md) — Dynamic Draw Order (Z-Nudging) & Clipping/Masking.
  - [`specs/005-bezier-path-authoring/spec.md`](specs/005-bezier-path-authoring/spec.md) — Bezier Path & Shape Authoring Tools.
  - [`specs/006-onion-skin-and-poses/spec.md`](specs/006-onion-skin-and-poses/spec.md) — Onion Skinning & Pose Helpers.
  - [`specs/007-ik-constraints-deformers/spec.md`](specs/007-ik-constraints-deformers/spec.md) — Inverse Kinematics (IK), Constraints & Deformers.
  - [`specs/008-pinned-ik-and-pose-locks/spec.md`](specs/008-pinned-ik-and-pose-locks/spec.md) — Pinned IK & Pose Joint Locks.
  - [`specs/009-animation-polish-export/spec.md`](specs/009-animation-polish-export/spec.md) — Animation Polish & Multi-Format Export.
