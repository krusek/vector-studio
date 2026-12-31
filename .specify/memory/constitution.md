# Vector Studio Constitution

## Core Principles

### I. Agent-Native, Modular File-Based Source of Truth (NON-NEGOTIABLE)
Every Vector Studio character is stored as clean, human- and LLM-readable JSON files on disk with deterministic formatting and stable semantic IDs. Rig geometry (`rig.vstudio.json`), animation clips (`*.anim.json`), and poses (`*.pose.json`) are separated into focused files that reference the rig by relative path and target parts by semantic node ID. There are no opaque binary formats, no meaningless auto-generated IDs like `path427` when a semantic name is available, and no baked transform matrices that obscure intent. Both a coding agent editing files directly and a human editing on the visual canvas operate on the exact same files—allowing agents to author or tweak animations without risking accidental edits to rig artwork.

### II. Round-Trip Safety
Visual edits made in the editor MUST preserve unrelated structure, semantic names, comments/metadata, and formatting when saving back to disk. Editing an animation or pose MUST only write to that animation/pose file and leave the rig file untouched. Conversely, external file edits made by an agent to a rig, pose, or animation file MUST hot-reload cleanly in the editor without corrupting user state or losing rig structure.

### III. Hierarchical Groups & Pivots as First-Class Primitives
Grouping and skeletal animation are unified through a parent–child transform tree where every group has an explicit local pivot (joint) point. Moving or rotating a parent group propagates deterministically to all child groups and shapes. Character rigs (torso, head, limbs, hands) are expressed directly through this hierarchy.

### IV. Character & Mascot North Star
Architectural decisions prioritize expressive 2D characters and mascots—requiring clean limb hierarchies, explicit draw/z-order, joint pivots, poseability, and future support for swappable parts (expressions, mouths, hands) and inverse kinematics—rather than flat static icons or charts.

### V. Lean, Incremental Slices (YAGNI)
Build small, end-to-end usable vertical slices. Avoid speculative complexity (e.g., full mesh deformation, custom rendering engines, or heavy plugin systems) until a feature spec explicitly justifies them. Every spec must deliver an independently testable capability.

### VI. Deterministic Evaluation & Testability
Scene graph math (hierarchy transforms, pivot rotation, pose application, keyframe interpolation, easing) and file schema validation MUST live in pure, UI-independent modules with automated unit tests so both the web editor and future CLI/agent tools share identical rendering and animation behavior.

## Technical Constraints

- **Modular Project File Formats**: Versioned JSON schemas with explicit `schemaVersion`:
  - **Rig (`rig.vstudio.json`)**: Canvas dimensions, semantic vector shapes, hierarchical groups with explicit local `pivot` coordinates, draw order, and rest-pose `transform` (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`).
  - **Animation (`*.anim.json`)**: Relative `rig` reference, `duration`, `fps`, `loop`, and sparse keyframe tracks targeting semantic `nodeId`s.
  - **Pose (`*.pose.json`)**: Relative `rig` reference and a sparse map of node transform overrides on top of the rig's rest pose.
- **Local-First Workflow**: The editor runs locally and reads/writes project files on disk so any coding agent (or future Antigravity plugin/skill) can collaborate via standard file and CLI operations.
- **Standard Interop**: Static frames MUST export cleanly to standard SVG; animated outputs MUST target open web/media formats.

## Development Workflow

- Every feature starts as a Spec Kit specification in `specs/<NNN-feature-name>/spec.md`, followed by `plan.md` and `tasks.md` before implementation.
- Future ideas and deferred scope are tracked in `specs/BACKLOG.md` so v1 stays lean without losing long-term character/animation goals.
- Schema changes must be backward-compatible or bump `schemaVersion` with a documented migration path.

## Governance

This constitution supersedes ad-hoc design decisions. Any feature plan or implementation that violates a core principle (for example, introducing opaque state not represented in the project files) must either be redesigned to comply or explicitly amend this constitution with rationale.

**Version**: 1.1.0 | **Ratified**: 2026-12-30 | **Last Amended**: 2026-12-30
