# Vector Studio

An **agent-native, file-based vector graphic and skeletal animation studio** built for tight collaboration between AI agents and humans—with a focus on mascots and characters.

## Core Idea

- **Clean, semantic files on disk (`.vstudio.json`)**: Named parts, hierarchical groups with explicit joint pivots, and declarative keyframe animations that agents can author and patch reliably.
- **Visual direct-manipulation editor**: Open the same file on a live canvas to tweak shapes, adjust joint pivots, pose limbs, and refine keyframes—saving clean diffs right back to disk.
- **Two-way loop**: Agents draft characters and animations; you tweak them visually; agents iterate while keeping your edits.

## Spec-Driven Development (Spec Kit)

This repository uses [GitHub Spec Kit](https://github.com/github/spec-kit) with the Antigravity (`agy`) integration:

- **Constitution**: [`.specify/memory/constitution.md`](.specify/memory/constitution.md) — core architectural principles.
- **Feature Backlog**: [`specs/BACKLOG.md`](specs/BACKLOG.md) — queued future specs (agent CLI & render loop, swap slots/expressions, bezier editing, onion skinning, IK, exports, Antigravity plugin/skill).
- **Current Spec**: [`specs/001-core-rig-editor/spec.md`](specs/001-core-rig-editor/spec.md) — Lean v1 Core Rig & Keyframe Editor.
