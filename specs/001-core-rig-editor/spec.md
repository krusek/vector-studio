# Feature Specification: Core Rig & Keyframe Editor (v1)

**Feature Branch**: `001-core-rig-editor`

**Created**: 2026-12-30

**Status**: Draft

**Input**: User description: "Lean v1 file-based vector graphic and skeletal animation editor designed for agent + human collaboration, focused on mascots and characters, with hierarchical grouping/pivots and keyframe animations."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Open, Inspect, and Tweak an Agent-Created Character Rig (Priority: P1)

A user opens a character folder containing a `rig.vstudio.json` file created by an agent in the Vector Studio web editor. They see the character rendered accurately on the canvas alongside its hierarchical layer/rig tree (e.g., `torso` → `head`, `left_arm` → `left_forearm`). They select a part, tweak its position, rotation, scale, fill/stroke color, or opacity on the canvas/inspector, and save cleanly back to `rig.vstudio.json` on disk. When the agent edits the rig file externally, the editor automatically reloads and reflects the changes.

**Why this priority**: This is the foundational agent ↔ human loop. Even before animation, being able to visually inspect and make small tweaks to an agent-generated vector graphic—and round-trip cleanly to disk—delivers immediate value.

**Independent Test**: Load the bundled starter mascot's `rig.vstudio.json`, move/recolor a shape in the UI, save to disk, verify the JSON remains clean and human-readable with semantic IDs intact, then edit a color directly in `rig.vstudio.json` on disk and verify the canvas updates automatically.

**Acceptance Scenarios**:

1. **Given** a valid `rig.vstudio.json` file in the workspace, **When** the user opens it in Vector Studio, **Then** the canvas renders all groups and vector shapes in the declared draw order with accurate transforms and styles.
2. **Given** a loaded character rig, **When** the user selects a shape or group and changes its fill, stroke, opacity, position, scale, or rotation, **Then** the canvas updates live and saving writes only clean, minimal changes back to `rig.vstudio.json` without mangling unrelated parts.
3. **Given** a rig open in the editor, **When** an external tool or agent modifies and saves `rig.vstudio.json` on disk, **Then** the editor detects the change and reloads the scene on the canvas without requiring a manual browser refresh.

---

### User Story 2 - Hierarchical Groups with Explicit Joint Pivots (Priority: P1)

A user or agent organizes character parts into nested groups (such as `torso` → `right_upper_arm` → `right_forearm` → `right_hand`), each with an explicit local pivot (joint) point. Rotating or moving a parent group transforms all child groups and shapes around that parent's pivot. The user can group/ungroup elements, reparent nodes in the rig tree, and visually drag a group's pivot handle to place the joint accurately (e.g., at the shoulder or elbow).

**Why this priority**: Hierarchical groups with pivots are the core mechanism that makes skeletal character rigging work and directly addresses moving connected body parts together relative to the rest of the graphic.

**Independent Test**: Create or load a 3-part arm (`upper_arm` → `forearm` → `hand`), place pivots at the shoulder and elbow, rotate `upper_arm` by 30°, and verify `forearm` and `hand` orbit the shoulder together while preserving their relative alignment; then rotate `forearm` and verify only `forearm` and `hand` move around the elbow.

**Acceptance Scenarios**:

1. **Given** nested groups with defined pivots, **When** the user rotates a parent group on the canvas or in the inspector, **Then** all descendant groups and shapes rotate together around the parent's pivot point.
2. **Given** a selected group, **When** the user switches to pivot-edit mode and drags the pivot marker, **Then** the group's pivot moves to the new joint location without shifting the rendered artwork out of place.
3. **Given** multiple shapes or groups, **When** the user groups them or drags a node onto another group in the rig tree, **Then** the hierarchy updates and child transforms remain visually consistent.

---

### User Story 3 - Separate Animation & Pose Files on Top of a Rig (Priority: P2)

A user opens a character folder that has a `rig.vstudio.json` plus separate animation files (`animations/wave.anim.json`, `animations/idle.anim.json`) and optional pose files (`poses/wave-high.pose.json`) referencing that rig. The user can switch between Rest Pose, saved poses, and animation clips. On an animation clip, the user can play, pause, loop, and scrub the timeline, pose a group at any timestamp to insert or update a keyframe, drag or delete keyframes, and choose basic easing (`linear`, `easeIn`, `easeOut`, `easeInOut`, `step`). Saving an animation or pose writes only to that `.anim.json` or `.pose.json` file, leaving `rig.vstudio.json` untouched—and external agent edits to either the rig or the active animation hot-reload seamlessly.

**Why this priority**: Separating animations and poses from the rig enables the core agent workflow: an agent can author a new `jump.anim.json` in ~40 lines of JSON without touching rig artwork, while rig art tweaks automatically propagate to every animation.

**Independent Test**: Open the starter mascot's `animations/wave.anim.json`, press Play to see smooth limb interpolation, pause at `0.5s`, rotate the forearm slightly to update the keyframe, drag a keyframe from `0.5s` to `0.6s`, save, and verify only `animations/wave.anim.json` changed on disk while `rig.vstudio.json` remained unmodified.

**Acceptance Scenarios**:

1. **Given** a character folder with `rig.vstudio.json` and `animations/wave.anim.json`, **When** the user selects the `wave` animation and scrubs or plays the timeline, **Then** the canvas smoothly interpolates transforms between keyframes according to each keyframe's easing function.
2. **Given** the playhead is at a timestamp `t` in an active animation, **When** the user rotates or moves a group, **Then** the editor creates or updates the keyframe for that group's modified property at `t` in the active `.anim.json` file without altering `rig.vstudio.json`.
3. **Given** a `.pose.json` file referencing the rig, **When** the user opens or saves a pose, **Then** the canvas applies the sparse node overrides on top of the rig's rest pose and saves only the overridden node properties to the `.pose.json` file.
4. **Given** an active animation open in the editor, **When** an agent updates `rig.vstudio.json` (e.g., changes a color or shape) OR updates the `.anim.json` file on disk, **Then** the editor reloads the changed file and immediately renders the combined result.

---

### User Story 4 - Starter Mascot Folder & Standard SVG Export (Priority: P3)

A new user launches Vector Studio and immediately sees a bundled starter mascot folder (`characters/starter-mascot/`) containing `rig.vstudio.json`, at least one sample pose (`poses/*.pose.json`), and a sample animation (`animations/wave.anim.json`) so they can explore editing right away. At any frame (rest pose, saved pose, or animation timestamp), the user can export the current pose as a clean, standalone `.svg` file.

**Why this priority**: Provides an instant, idiomatic reference example for both humans and agents (demonstrating clean rig/pose/animation separation) and ensures work created in Vector Studio can be used outside the editor immediately.

**Independent Test**: Launch the app with the starter mascot, scrub `wave.anim.json` to a mid-wave frame, click Export SVG, and verify the exported `.svg` opens cleanly in a browser with the exact posed geometry.

**Acceptance Scenarios**:

1. **Given** a fresh launch with no custom file specified, **When** the user opens Vector Studio, **Then** the bundled starter mascot loads with its rig hierarchy, sample pose, and sample animation ready to inspect and play.
2. **Given** any loaded character at rest, in a pose, or at an animation timestamp `t`, **When** the user triggers SVG export, **Then** a valid, self-contained `.svg` file representing the exact visible frame is generated.

---

### Edge Cases

- What happens when an agent writes invalid JSON or a schema error to `rig.vstudio.json`, a `.anim.json`, or a `.pose.json` file on disk? The editor MUST display a clear, non-destructive validation error banner (with the filename and specific path/message) while keeping the last valid scene visible until the file is fixed.
- What happens when a `.anim.json` or `.pose.json` file references a `rig` path that does not exist or cannot be resolved? The editor MUST surface a clear broken-reference error pointing to the missing path without crashing.
- What happens when a user has unsaved canvas edits and the open rig, pose, or animation file changes externally on disk? The editor MUST warn the user and let them choose to reload from disk or keep/save their local edits, preventing silent data loss.
- What happens when an animation or pose references a node ID that no longer exists in `rig.vstudio.json` (e.g., deleted or renamed)? Playback MUST ignore the orphaned track/override gracefully and surface a non-blocking warning in the UI.
- What happens when a group is reparented into one of its own descendants? The editor MUST prevent circular hierarchies.
- What happens when a rotation crosses 0°/360° or uses negative angles? Interpolation MUST interpolate numerically between declared keyframe angle values predictably so agents and humans can intentionally animate multi-turn or shortest-arc swings.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST define three versioned, human- and agent-readable JSON schemas:
  - **Rig (`rig.vstudio.json`)**: canvas dimensions, hierarchical groups, vector primitives (`path`, `rect`, `ellipse`, `circle`, `polygon`, `line`), styling (`fill`, `stroke`, `strokeWidth`, `strokeLinecap`, `strokeLinejoin`), explicit local pivots, and rest-pose transforms (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`).
  - **Animation (`*.anim.json`)**: relative `rig` file reference, `name`, `duration`, `fps`, `loop`, and per-node property tracks (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`) with timestamped keyframes and easing (`linear`, `easeIn`, `easeOut`, `easeInOut`, `step`).
  - **Pose (`*.pose.json`)**: relative `rig` file reference, `name`, and a sparse map of per-node transform overrides applied on top of the rig's rest pose.
- **FR-002**: System MUST provide a local file-sync bridge so the web editor can discover character folders, open/save `rig.vstudio.json`, `*.anim.json`, and `*.pose.json` files on disk, and watch them for automatic live reload on external edits.
- **FR-003**: System MUST render the scene graph accurately with nested group transforms evaluated around each group's local pivot point and respected in deterministic draw order, compositing active pose or animation overrides cleanly on top of the rig's rest pose.
- **FR-004**: Users MUST be able to select shapes or groups on the canvas or in the rig hierarchy tree, and directly manipulate position, rotation, scale, and pivot point on the canvas (with pan/zoom viewport controls and undo/redo).
- **FR-005**: Users MUST be able to inspect and edit basic properties (semantic name, transform values, pivot coordinates, fill, stroke, stroke width, opacity, visibility) in an inspector panel, with clear mode awareness of whether edits target the Rig (rest pose), a Pose file, or an Animation keyframe.
- **FR-006**: Users MUST be able to group/ungroup nodes, reorder draw order, and reparent nodes in the rig hierarchy tree while preventing cycles.
- **FR-007**: Users MUST be able to create, open, play, pause, loop, and scrub `.anim.json` clips, create/update/move/delete keyframes, and switch between Rest Pose, `.pose.json` files, and `.anim.json` clips.
- **FR-008**: System MUST validate rig, pose, and animation files against their schemas and surface clear, actionable error messages when malformed or when references are missing.
- **FR-009**: System MUST include a bundled starter mascot folder (`characters/starter-mascot/`) with `rig.vstudio.json`, a sample `.pose.json`, and a sample `.anim.json`, and MUST support exporting the current posed frame to a standalone `.svg` file.

### Key Entities

- **Rig (`rig.vstudio.json`)**: Source of truth for a character's artwork and skeleton—contains `schemaVersion`, `name`, `canvas` (`width`, `height`, `background`), and hierarchical `root` / ordered nodes in their rest pose.
- **Node (`GroupNode` | `ShapeNode`)**: A named scene element with unique semantic `id`, human-readable `name`, `visible` flag, `transform` (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`), and `pivot` (`x`, `y`). A `GroupNode` holds ordered `children`; a `ShapeNode` holds vector geometry (`kind`, path `d` or primitive geometry) and `style`.
- **Pose (`*.pose.json`)**: Lightweight snapshot containing `schemaVersion`, `name`, `rig` (relative path to `rig.vstudio.json`), and `nodes` (sparse map of `nodeId` → partial transform overrides).
- **Animation (`*.anim.json`)**: Standalone timeline file containing `schemaVersion`, `name`, `rig` (relative path to `rig.vstudio.json`), `duration` (seconds), `fps`, `loop`, and `tracks`.
- **Track & Keyframe**: Associates a target `nodeId` and `property` with time-ordered keyframes (`time`, `value`, `easing`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A coding agent can create a new character rig (`rig.vstudio.json`) and a separate animation file (`animations/*.anim.json`) using only the schema documentation, and the editor renders and plays them on the first load with zero manual conversion steps.
- **SC-002**: External edits saved to an open rig, pose, or animation file appear on the editor canvas within 500ms without losing the user's current viewport zoom/pan.
- **SC-003**: Saving a keyframe tweak writes only to the active `.anim.json` file (zero diff on `rig.vstudio.json`), and saving a rig tweak produces a clean, minimal git diff that preserves all untouched nodes and IDs.
- **SC-004**: Interactive canvas dragging, pivot rotation, and timeline scrubbing run smoothly at ≥ 60 FPS for a typical mascot rig (50–150 shapes across 10–30 groups).
- **SC-005**: Exported `.svg` files open cleanly in standard browsers and visually match the rendered canvas frame.

## Assumptions

- **Local-first v1**: Vector Studio runs as a local web app + lightweight local file server (Vite dev server middleware with file-watch endpoints) in v1; cloud hosting and multi-user collaboration are out of scope.
- **Forward Kinematics (FK) first**: Limbs are posed by rotating parent/child groups around joint pivots; Inverse Kinematics (IK) is queued in `specs/BACKLOG.md` (`007-inverse-kinematics`).
- **Primitive & path rendering first**: Agents and files can use full SVG path `d` strings and standard primitives; interactive bezier anchor-point editing on canvas is queued in `specs/BACKLOG.md` (`005-bezier-path-editing`).
- **Desktop browser focus**: Editor UI is designed for desktop mouse/trackpad workflows; touch/mobile editing is out of scope for v1.

## Clarifications

### Session 2026-12-30 (Autonomous Pre-Plan Resolution)

- **Pivot & Transform Composition**: Local node transforms evaluate in standard pivot order: `Translate(x, y) · Translate(pivot.x, pivot.y) · Rotate(rotationDeg) · Scale(scaleX, scaleY) · Translate(-pivot.x, -pivot.y)`. With default transform (`0, 0, 0°, 1, 1`), changing `pivot` produces the identity matrix so rest artwork never shifts unexpectedly; dragging a pivot on an already-rotated/scaled node compensates `(x, y)` so rendered geometry stays visually stationary.
- **Override Semantics (Pose & Animation)**: Pose overrides and animation keyframe values are **absolute** for the specified local property (replacing the rig's rest value for that property while untouched properties inherit from the rig rest pose). This keeps `.pose.json` and `.anim.json` files self-explanatory for both agents and humans.
- **Edit Mode Isolation**: The editor exposes an explicit mode indicator (**Rig** | **Pose** | **Animation**). Transform edits in Pose or Animation mode mutate only the active `.pose.json` or `.anim.json` file (never `rig.vstudio.json`), while structural/art edits (grouping, reparenting, pivot placement, shape colors) are performed in Rig mode.
- **File-Sync Transport & Safety**: Local file I/O runs via a Vite middleware REST + Server-Sent Events (SSE) bridge scoped strictly to the workspace `characters/` directory (rejecting path traversal). Saves are written atomically with deterministic 2-space JSON formatting and tracked by content hash so self-writes never trigger false external-conflict banners.
- **Rendering & Export Parity**: The interactive canvas renders via SVG using the same pure scene-evaluation module as the standalone `.svg` exporter, guaranteeing 1:1 visual parity and infinite zoom crispness.
- **Puppet-Style Canvas Interaction**: Clicking any shape on the canvas selects its owning limb/part group (falling back to the leaf shape only for direct children of `root`, or when double-clicked / selected from the Rig Tree in Rig mode). Pose and Animation modes default to the Rotate (`R`) tool, allowing direct-drag rotation on any limb around its world pivot (with a 3px tap threshold so taps select without pushing undo entries or modifying keyframes), while Rig mode defaults to Move (`V`).
