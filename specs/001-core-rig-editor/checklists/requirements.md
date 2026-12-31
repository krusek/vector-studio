# Requirements & Quality Checklist: 001-core-rig-editor

**Purpose**: Verify specification completeness, constitution compliance, and edge-case coverage before generating tasks and implementing.

## Schema & Data Integrity
- [x] CHK001 Three modular schemas (`rig.vstudio.json`, `*.pose.json`, `*.anim.json`) explicitly defined with `schemaVersion: "1.0"`.
- [x] CHK002 Unique node ID invariant enforced across rig tree.
- [x] CHK003 Pivot transform order (`Translate(x,y)·Translate(p)·Rotate·Scale·Translate(-p)`) specified unambiguously.
- [x] CHK004 Pose and animation override semantics (absolute local property override) specified unambiguously.
- [x] CHK005 Validation errors include file path and schema path without destroying last valid canvas state.

## Rigging & Direct Manipulation
- [x] CHK006 Parent rotation propagates deterministically to all child groups and shapes.
- [x] CHK007 Pivot-edit drag compensates `(x, y)` so rotated/scaled artwork does not jump.
- [x] CHK008 Grouping, ungrouping, draw-order reordering, and cycle-safe reparenting covered.
- [x] CHK009 Pan/zoom viewport controls and undo/redo included.

## Animation, Poses & Round-Trip Sync
- [x] CHK010 Explicit edit-mode isolation (Rig vs. Pose vs. Animation) prevents animation tweaks from dirtying `rig.vstudio.json`.
- [x] CHK011 Easing functions (`linear`, `easeIn`, `easeOut`, `easeInOut`, `step`) and out-of-range keyframe clamping defined.
- [x] CHK012 External disk edits hot-reload via SSE; self-writes suppressed by content hash; unsaved-edit conflict prompt defined.
- [x] CHK013 Missing `rig` reference and orphaned `nodeId` tracks handled gracefully with non-crashing banners/warnings.

## Deliverable & Export
- [x] CHK014 Bundled starter mascot (`characters/starter-mascot/`) includes rig, pose, and animations.
- [x] CHK015 Standalone `.svg` export shares the core evaluator for 1:1 visual parity with the canvas.
