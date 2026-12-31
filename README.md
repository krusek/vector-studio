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

- **Rig (`rig.vstudio.json`)**: Defines `canvas` (`width`, `height`, `background`) and a `root` group tree of `"group"` and `"shape"` nodes. Every node has a tree-wide unique semantic `id`, `name`, `visible`, `pivot` (`{ x, y }`), and `transform` (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`). Any `"group"` can act as a **Swap Slot** (`slot: true`, `activeVariant: "<childId>"`) whose direct children are mutually exclusive drawing variants (e.g., `eyes`, `mouth`). Shape nodes specify `geometry` (`path`, `rect`, `circle`, `ellipse`, `polygon`, or `line`) and `style` (`fill`, `stroke`, `strokeWidth`, `strokeLinecap`, `strokeLinejoin`). Draw order is depth-first.
- **Pose (`poses/*.pose.json`)**: References `"rig": "../rig.vstudio.json"` and maps semantic `nodeId`s under `nodes` to sparse absolute local transform overrides and/or `variant` slot overrides; omitted properties inherit from the rig rest pose.
- **Animation (`animations/*.anim.json`)**: References `"rig": "../rig.vstudio.json"` with `duration`, `fps`, `loop`, and `tracks` (`nodeId`, `property`, `keyframes`). Transform tracks keyframe `{ time, value, easing }` (`"linear" | "easeIn" | "easeOut" | "easeInOut" | "step"`), and `"property": "variant"` tracks keyframe discrete step/hold drawing substitutions. Editing a pose or animation file never mutates `rig.vstudio.json`, and external edits on disk hot-reload live in the studio.

## Agent CLI (`vstudio`)

Vector Studio includes a zero-browser Node CLI (`vstudio`) for autonomous agent validation, compact rig inspection, headless PNG/SVG rendering, and atomic semantic patching:

```bash
npm run build:cli

# 1. Validate schemas, duplicate IDs, relative rig refs, swap slots, and orphaned nodeIds
node ./bin/vstudio.mjs validate characters/ --strict --json

# 2. Compact semantic inspection (surfaces swap slots & variants without dumping raw paths)
node ./bin/vstudio.mjs inspect characters/monkeysee
node ./bin/vstudio.mjs inspect characters/monkeysee --node right_upper_arm --json

# 3. Headless PNG/SVG frame & labeled contact-sheet rendering (with world-space pivots)
node ./bin/vstudio.mjs render characters/starter-mascot/rig.vstudio.json --out tmp/pip.png
node ./bin/vstudio.mjs render characters/starter-mascot/animations/wave.anim.json \
  --frames 6 --contact-sheet --cols 3 --show-pivots --out tmp/wave-sheet.png

# 4. Atomic, schema-validated semantic patches (--dry-run supported)
node ./bin/vstudio.mjs patch characters/starter-mascot/rig.vstudio.json \
  --set-pivot right_upper_arm x=335,y=252 --compensate --dry-run --json
node ./bin/vstudio.mjs patch characters/starter-mascot/poses/wave-high.pose.json \
  --set-variant eyes=eyes_happy --set-variant mouth=mouth_open --dry-run --json
node ./bin/vstudio.mjs patch characters/starter-mascot/animations/wave.anim.json \
  --set-keyframe node=eyes,prop=variant,time=0.35,value=eyes_happy
```

All subcommands support `--json` (strictly one valid JSON object on `stdout`) and deterministic exit codes (`0` = valid/ok, `1` = domain/schema error, `2` = usage/I/O error).

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `V` | Move tool |
| `R` | Rotate tool |
| `S` | Scale tool |
| `P` | Pivot edit mode |
| `Space` | Play / Pause timeline |
| `Cmd/Ctrl+S` | Save active file |
| `Cmd/Ctrl+Z` | Undo (`Cmd/Ctrl+Shift+Z` to Redo) |

## Spec-Driven Development (Spec Kit)

This repository uses [GitHub Spec Kit](https://github.com/github/spec-kit) with the Antigravity (`agy`) integration:

- **Constitution**: [`.specify/memory/constitution.md`](.specify/memory/constitution.md) — core architectural principles.
- **Feature Backlog**: [`specs/BACKLOG.md`](specs/BACKLOG.md) — completed and queued specs (z-nudging, bezier editing, onion skinning, IK, exports, Antigravity plugin/skill).
- **Completed Specs**:
  - [`specs/001-core-rig-editor/spec.md`](specs/001-core-rig-editor/spec.md) — Lean v1 Core Rig & Keyframe Editor.
  - [`specs/002-agent-cli-render/spec.md`](specs/002-agent-cli-render/spec.md) — Agent CLI & Visual Feedback Loop (`vstudio`).
  - [`specs/003-character-swap-slots/spec.md`](specs/003-character-swap-slots/spec.md) — Character Swap Slots (Drawing Substitutions).
