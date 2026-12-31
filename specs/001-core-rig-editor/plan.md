# Implementation Plan: Core Rig & Keyframe Editor (v1)

**Branch**: `001-core-rig-editor` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Build Vector Studio v1: an agent-native, file-based 2D vector character rigging and keyframe animation editor. A character lives as a modular folder (`rig.vstudio.json`, `poses/*.pose.json`, `animations/*.anim.json`) on disk. A pure TypeScript core engine (`src/core/`) handles Zod schema validation, 2D matrix/pivot hierarchy math, pose & keyframe interpolation, round-trip deterministic serialization, and standalone SVG export. A lightweight Vite middleware bridge (`server/fileSyncPlugin.ts`) serves REST + Server-Sent Events (SSE) for listing, reading, saving, and watching character files on disk. A studio-grade React + SVG web editor (`src/editor/`) provides direct manipulation (move, rotate around pivot, scale, pivot placement), hierarchical rig tree (group/ungroup/reparent/reorder), property inspector, and keyframe timeline.

## Technical Context

**Language/Version**: TypeScript 5.x (strict mode) on Node.js 22  
**Primary Dependencies**: React 19, Vite 6, Zod 3 (schema validation), Lucide React (icons)  
**Storage**: Local JSON files on disk (`characters/<character>/rig.vstudio.json`, `poses/*.pose.json`, `animations/*.anim.json`)  
**Testing**: Vitest (unit tests for pure core math/schemas/serialization/export + integration tests for file-sync API)  
**Target Platform**: Local desktop browser (Chrome/Firefox/Safari) backed by local Vite Node dev server  
**Project Type**: Local-first web application + pure reusable core library (`src/core/`)  
**Performance Goals**: ≥ 60 FPS interactive dragging, pivot rotation, and timeline scrubbing for 50–150 shapes across 10–30 groups; < 500ms external file hot-reload  
**Constraints**: Zero external database or cloud runtime; strict path-traversal protection on local file endpoints; deterministic 2-space JSON output for minimal git diffs  
**Scale/Scope**: Single-user local studio workspace supporting multiple character folders and animation/pose files per character

## Constitution Check

*GATE: Checked against `.specify/memory/constitution.md` v1.1.0.*

- [x] **I. Agent-Native, Modular File-Based Source of Truth**: Three clean JSON schemas (`rig.vstudio.json`, `*.pose.json`, `*.anim.json`) with semantic IDs, explicit pivots, and zero opaque binary state.
- [x] **II. Round-Trip Safety**: Deterministic JSON formatting; Pose/Animation edits never write to `rig.vstudio.json`; SSE watcher ignores self-writes via content hash and warns on unsaved conflicts.
- [x] **III. Hierarchical Groups & Pivots as First-Class Primitives**: Unified `GroupNode` hierarchy with local `pivot` and `Translate(x,y)·Translate(p)·Rotate·Scale·Translate(-p)` math.
- [x] **IV. Character & Mascot North Star**: Starter mascot demonstrates full body/head/limb hierarchy with rounded joint caps, wave pose, and wave/idle animations.
- [x] **V. Lean, Incremental Slices**: Focused on FK rigging, primitive/path rendering, keyframe timeline, and SVG export; IK, swap slots, bezier point editing, and CLI are cleanly deferred in `specs/BACKLOG.md`.
- [x] **VI. Deterministic Evaluation & Testability**: All schemas, matrix math, tree operations, animation interpolation, and SVG export live in UI-free `src/core/` with Vitest suites.

## Project Structure

### Documentation (this feature)

```text
specs/001-core-rig-editor/
├── spec.md                     # Feature specification + Clarifications
├── plan.md                     # This implementation plan
├── data-model.md               # Exact JSON schemas and TypeScript contracts
├── tasks.md                    # Actionable phased task list
└── checklists/
    └── requirements.md         # Quality & completeness checklist
```

### Source Code (repository root)

```text
characters/
└── starter-mascot/
    ├── rig.vstudio.json        # Bundled starter mascot rig ("Pip the Bot")
    ├── poses/
    │   └── wave-high.pose.json # Sample pose overriding arm/head transforms
    └── animations/
        ├── wave.anim.json      # Friendly waving animation
        └── idle.anim.json      # Subtle breathing/bobbing idle loop

server/
└── fileSyncPlugin.ts           # Vite plugin: REST file API + SSE fs.watch bridge

src/
├── core/                       # Pure, UI-independent engine (Vitest-tested)
│   ├── types.ts                # Core TypeScript types
│   ├── schema.ts               # Zod schemas & friendly error formatter
│   ├── math.ts                 # 2D affine matrices, pivot transform & compensation
│   ├── tree.ts                 # Node lookup, cycle-safe reparent, group/ungroup, reorder
│   ├── evaluate.ts             # Evaluate rest + pose / animation tracks + easing
│   ├── serialize.ts            # Deterministic 2-space JSON serialization
│   └── svgExport.ts            # Standalone .svg generator matching canvas 1:1
├── editor/
│   ├── api.ts                  # Client for file-sync REST + SSE
│   ├── state/
│   │   └── useStudioStore.ts   # Studio state, mode isolation, undo/redo, dirty tracking
│   └── components/
│       ├── TopBar.tsx          # Character/file switcher, Rig/Pose/Anim mode, Save, Export SVG
│       ├── RigTreePanel.tsx    # Hierarchical tree, visibility, group/ungroup, reorder, reparent
│       ├── CanvasViewport.tsx  # SVG renderer, pan/zoom, move/rotate/scale/pivot gizmos
│       ├── InspectorPanel.tsx  # Semantic name, transform, pivot, style, mode-aware edits
│       ├── TimelinePanel.tsx   # Play/pause/loop, scrubber, tracks, drag/add/delete keyframes, easing
│       └── StatusBanner.tsx    # Validation errors, broken refs, external-change conflict prompt
├── App.tsx
├── main.tsx
└── styles.css

tests/
├── unit/
│   ├── schema.test.ts
│   ├── math.test.ts
│   ├── tree.test.ts
│   ├── evaluate.test.ts
│   └── svgExport.test.ts
└── integration/
    └── fileSync.test.ts
```

**Structure Decision**: Single Vite + TypeScript repository with strict separation between pure engine (`src/core/`), local file bridge (`server/`), and visual editor (`src/editor/`). This keeps setup effortless (`npm run dev`) while keeping `src/core/` directly importable by future CLI (`002`) and plugin (`009`) packages.

## Complexity Tracking

No constitution violations. All components map directly to FR-001 through FR-009.
