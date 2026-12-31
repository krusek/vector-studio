# Feature Specification: Dynamic Draw Order (Z-Nudging) & Clipping/Masking

**Feature Branch**: `004-z-nudging-and-clipping`

**Created**: 2026-12-31

**Status**: Draft

**Input**: User description: "Dynamic Draw Order (Z-Nudging) & Clipping/Masking for Vector Studio: add optional keyframeable `zIndex` on `Transform2D` for sibling-scoped dynamic draw ordering in rigs, poses, and animations; add optional `clipBy` on `GroupNode` and `ShapeNode` referencing a `ShapeNode` ID rendered via standard SVG `<defs><clipPath>` with exact coordinate-space math across browsers, `svgExport.ts`, `@resvg/resvg-js`, and multi-frame contact sheets; extend the `vstudio` CLI (`validate`, `inspect`, `patch`, `render`); add visual editor controls (Inspector, Rig Tree, Timeline); and upgrade `characters/monkeysee/` with clipped glancing pupils and a Z-nudge animation showcase—100% backward-compatible with `schemaVersion: \"1.0\"`."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Dynamic Draw Order (Z-Nudging) in Rigs, Poses & Animations (Priority: P1)

A character animator or coding agent dynamically reorders sibling limbs, tails, or props in front of or behind the torso mid-animation—or in a saved pose—without reparenting or duplicating nodes in `rig.vstudio.json`. Any node's `transform` supports an optional finite numeric `zIndex?: number` (default `0`). Because `zIndex` lives on `Transform2D`, it works uniformly in rig rest poses (`node.transform.zIndex`), pose overrides (`pose.nodes[id].zIndex`), and animation tracks (`{ "nodeId": "...", "property": "zIndex", "keyframes": [...] }`). During scene evaluation and rendering, each parent `GroupNode` sorts its direct children stably by ascending `(effectiveZIndex, originalChildIndex)`—so ties preserve exact array order and every existing `schemaVersion: "1.0"` rig renders byte-for-byte identically.

**Why this priority**: Dynamic draw order is a core 2D rigging primitive (Constitution Principle IV) that unlocks expressive character turns, arm-behind-back poses, and tail/prop crossings without polluting rig hierarchy or breaking modular clip separation (Principles I & II).

**Independent Test**: Define a rig with three sibling shapes `[back, mid, front]` all omitting `zIndex` (default `0`), evaluate rest pose (verify order `back, mid, front`), evaluate a `.pose.json` setting `back.zIndex = 2` (verify order `mid, front, back`), and evaluate a `.anim.json` with a `back` `zIndex` track using both `"step"` easing (`t=0: 0`, `t=0.5: 2`) and `"linear"` easing (`t=0: -1`, `t=1: 1`, crossing `mid` at `0` at `t=0.5`); verify identical draw order in `evaluateScene`, `exportFrameToSvg`, and `vstudio render`.

**Acceptance Scenarios**:

1. **Given** a `GroupNode` with direct children `[tail_base, torso, right_arm]` all with omitted or `0` `zIndex`, **When** evaluated at rest pose, **Then** children render in original array order `[tail_base, torso, right_arm]`, identical to pre-004 behavior.
2. **Given** a `.pose.json` setting `"tail_base": { "zIndex": 1 }`, **When** evaluated against the rig, **Then** `tail_base` renders after `torso` and `right_arm` (order `[torso, right_arm, tail_base]`), while `rig.vstudio.json` remains untouched.
3. **Given** a `.anim.json` containing a `"property": "zIndex"` track with `"easing": "step"` (`t=0: 0`, `t=0.5: 2`), **When** evaluated at `t = 0.49` and `t = 0.5`, **Then** the node stays at `zIndex = 0` at `0.49` and snaps cleanly to `zIndex = 2` at `0.5`.
4. **Given** a `.anim.json` containing a `"property": "zIndex"` track with `"easing": "linear"` (`t=0: -1`, `t=1: 1`) alongside a sibling at `zIndex = 0`, **When** evaluated at `t = 0.25` (`-0.5`), `t = 0.5` (`0`), and `t = 0.75` (`+0.5`), **Then** the node renders behind the sibling at `0.25`, breaks the tie by original child index at `0.5`, and renders in front of the sibling at `0.75`.
5. **Given** two sibling nodes where the first has a higher `zIndex` than the second, **When** rendered in the interactive SVG canvas, **Then** both visual occlusion and pointer hit-testing respect the Z-sorted order (the visually topmost node receives pointer hits).

---

### User Story 2 - Shape Clipping / Cutters (`clipBy`) with Exact SVG Coordinate Math (Priority: P1)

A character author or coding agent clips any `GroupNode` or `ShapeNode` to the vector outline of any `ShapeNode` in the rig via an optional `clipBy?: string` field on the clipped node (e.g., pupils clipped inside `left_eye_sclera` and `right_eye_sclera`, or teeth/tongue clipped inside `mouth_cavity`). Clipping renders via standard SVG `<defs><clipPath clipPathUnits="userSpaceOnUse">` using the clip shape's evaluated world transform mapped into the clipped node's parent coordinate space ($M_{\text{clip}} = W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$), applied on an immediate `<g clip-path="url(#...)">` wrapper around the clipped node. This guarantees 100% identical rendering across browsers, standalone `svgExport.ts`, headless `@resvg/resvg-js` PNG rasterization, and multi-frame contact sheets (with unique per-tile `<clipPath>` IDs). Both visible dual-purpose clip shapes (like `left_eye_sclera`, which both paints and clips) and invisible pure cutter masks (`visible: false`, which clips without painting itself) work seamlessly.

**Why this priority**: Clipping/cutters are essential for expressive 2D faces (glancing pupils staying inside eye whites, tongues/teeth staying inside mouths, shading inside limbs) and must share a single pure, deterministic SVG representation between editor and CLI (Constitution Principles IV & VI).

**Independent Test**: Build a rig with `left_eye_sclera` (ellipse) and `left_eye_pupil` (`clipBy: "left_eye_sclera"`), translate `left_eye_pupil` by `x: +25` so half extends past the sclera, and test both `visible: true` (dual-purpose) and `visible: false` (pure cutter) on the clip shape; export via `exportFrameToSvg`, rasterize via `@resvg/resvg-js`, and compose a 2-tile contact sheet via `composeContactSheetSvg`, verifying valid `<defs><clipPath>`, exact relative transform math, zero ID collisions across tiles, and clipped pixels in PNG output.

**Acceptance Scenarios**:

1. **Given** a `ShapeNode` (`left_eye_pupil`) or `GroupNode` (`mouth_contents`) with `"clipBy": "left_eye_sclera"`, **When** evaluated and exported to SVG, **Then** `<defs>` contains a `<clipPath id="..." clipPathUnits="userSpaceOnUse">` holding `left_eye_sclera`'s geometry transformed by $W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$, and the clipped node is wrapped in `<g clip-path="url(#...)">`.
2. **Given** a clip shape with `"visible": false` in an active rig branch (a pure cutter mask), **When** evaluated and rendered, **Then** the cutter shape itself is NOT painted into the scene, while the clipped node IS still clipped to the cutter's evaluated world-space geometry.
3. **Given** a clip shape with `"visible": true` (e.g., `left_eye_sclera`), **When** evaluated and rendered, **Then** the sclera paints normally in its Z-sorted position AND clips any node referencing it via `clipBy`.
4. **Given** a multi-frame animation rendered as a contact sheet via `composeContactSheetSvg`, **When** a clipped node and/or its clip shape moves between tiles, **Then** each tile emits uniquely scoped `<clipPath>` IDs so tiles never collide or inherit another tile's clip geometry.
5. **Given** an active node whose `clipBy` target resides inside an inactive swap-slot variant branch, **When** evaluated and rendered, **Then** evaluation does not throw, emits a non-blocking `INACTIVE_CLIP_TARGET` warning, and renders the active node unclipped.

---

### User Story 3 - CLI Support (`vstudio validate`, `inspect`, `patch`, `render`) (Priority: P2)

A coding agent validates, inspects, patches, and renders both `zIndex` and `clipBy` end-to-end through the `vstudio` CLI without hand-editing raw JSON. `vstudio validate` catches broken `clipBy` references (`INVALID_CLIP_TARGET`) and self/descendant clipping cycles (`CLIP_CYCLE`) as rig schema errors, and flags zero-area `line` clip targets (`DEGENERATE_CLIP_SHAPE`) as non-blocking warnings (promoted to errors under `--strict`). `vstudio inspect` surfaces non-zero `zIndex` (`z=-1`) and `clipBy` (`clipBy=left_eye_sclera`) in compact tree and `--json` outputs. `vstudio patch` supports `zIndex` in `--set-transform` (rigs/poses) and `prop=zIndex` in `--set-keyframe`/`--delete-keyframe` (animations), plus `--set-clip <nodeId>=<shapeId|none>` on rigs. `vstudio render` renders Z-nudged draw order and `<clipPath>` masking identically across single-frame SVG/PNG and multi-frame contact sheets.

**Why this priority**: Preserves Vector Studio's agent-native `inspect → patch → validate → render` loop for draw-order adjustments and cutter masks (Constitution Principle I).

**Independent Test**: Run `vstudio inspect characters/monkeysee` (confirm `clipBy=left_eye_sclera` and `zIndex` annotations appear in compact and `--json` output), run `vstudio patch` with `--set-transform <nodeId> zIndex=1`, `--set-clip <node>=<shape|none>`, and `--set-keyframe ... prop=zIndex` (testing `--dry-run`, valid writes, and invalid target/cycle rejections), run `vstudio validate --strict` on valid and broken rigs (`INVALID_CLIP_TARGET`, `CLIP_CYCLE`, `DEGENERATE_CLIP_SHAPE`), and run `vstudio render --contact-sheet` to confirm PNG output alongside single-frame SVG/PNG.

**Acceptance Scenarios**:

1. **Given** a rig where a node's `clipBy` points to a missing ID or a `GroupNode`, OR points to itself or one of its own descendants, **When** `vstudio validate` runs, **Then** it exits with code `1` and reports `INVALID_CLIP_TARGET` or `CLIP_CYCLE` with the exact node path.
2. **Given** a rig where a node's `clipBy` targets a `ShapeNode` with `geometry.kind === "line"`, **When** `vstudio validate` runs, **Then** it emits a `DEGENERATE_CLIP_SHAPE` warning (exit `0` by default, exit `1` under `--strict`).
3. **Given** a character with non-zero `zIndex` and `clipBy` attributes, **When** `vstudio inspect <character-dir>` runs, **Then** compact human output annotates affected nodes with `z=<n>` and `clipBy=<shapeId>` and `--json` output exposes `zIndex` and `clipBy` metadata (plus `zIndex` overrides/tracks in pose and animation summaries).
4. **Given** a rig, pose, or animation file, **When** `vstudio patch` runs with `--set-transform tail_base zIndex=1`, `--set-clip left_eye_pupil=left_eye_sclera` (or `=none`), or `--set-keyframe node=tail_base,prop=zIndex,time=0.4,value=1,easing=step`, **Then** the file updates atomically with deterministic formatting, and invalid `--set-clip` targets/cycles reject with exit code `1` without writing.
5. **Given** an animation using both `zIndex` tracks and `clipBy` masks, **When** `vstudio render` runs for single-frame `.svg`/`.png` and for `--contact-sheet` `.png` (preserving the existing `--format svg --contact-sheet` exit `2` guard), **Then** single frames and every contact-sheet tile render with exact Z-order and non-colliding per-tile `<clipPath>` IDs.

---

### User Story 4 - Visual Editor UI & Upgraded MonkeySee Character Demos (Priority: P2)

A human artist or developer using the local web editor controls draw order and clip masks directly in the Inspector, sees live Z-order pills and clip badges in the Rig Tree, and edits `zIndex` keyframes on the Timeline (defaulting to `"step"` easing when keyed from the Inspector). The bundled `characters/monkeysee/` character is upgraded so `eyes_neutral` pupils are clipped by `left_eye_sclera` and `right_eye_sclera`, `idle.anim.json` features a clean subtle pupil glance inside the eye whites, and `jump-cheer.anim.json` showcases dynamic `zIndex` nudging as MonkeySee's tail sweeps in front of the torso mid-cheer—while `characters/starter-mascot/`, all existing poses/animations, and all tests remain 100% passing.

**Why this priority**: Makes Z-nudging and clipping immediately usable by human artists in the visual editor and provides a living, visually verifiable reference character for both humans and agents.

**Independent Test**: Open `characters/monkeysee` in the web editor, verify `left_eye_pupil` and `right_eye_pupil` show clip badges in the Rig Tree and `Clip Mask` dropdown in Rig-mode Inspector, edit `Z-Index` in Rig, Pose, and Animation modes (verifying only the active file is written and new `zIndex` keyframes default to `"step"` easing), play `idle.anim.json` (clipped glancing pupils) and `jump-cheer.anim.json` (live `z=+1` pill in Rig Tree and tail crossing in front of torso), and run `npm test` + `vstudio validate characters/ --strict` with 0 errors and 0 warnings.

**Acceptance Scenarios**:

1. **Given** any node selected in the Inspector's Transform section, **When** the user edits `Z-Index`:
   - in **Rig mode**, `node.transform.zIndex` updates in `rig.vstudio.json` (omitted when reset to `0` if clean);
   - in **Pose mode**, `pose.nodes[node.id].zIndex` updates in the active `.pose.json` without modifying `rig.vstudio.json`;
   - in **Animation mode**, a `zIndex` keyframe is upserted at `currentTime` in the active `.anim.json` with default `"step"` easing without modifying `rig.vstudio.json`.
2. **Given** a `GroupNode` or `ShapeNode` selected in Rig mode, **When** the user opens the **Clip Mask (`clipBy`)** dropdown in the Inspector, **Then** it lists `None` plus all valid `ShapeNode`s in the rig (automatically excluding self and descendants so cycles cannot be created), and selecting an option updates `node.clipBy` in `rig.vstudio.json`.
3. **Given** a character open in the web editor, **When** viewing the Rig Tree, **Then** nodes with non-zero evaluated `zIndex` display a compact `z=-1` / `z=+1` pill and nodes with `clipBy` display a subtle clip/mask icon badge with a tooltip naming the clip shape.
4. **Given** an animation with a `nodeId · zIndex` track open in the Timeline, **When** the user drags, edits, or deletes a `zIndex` keyframe, **Then** the track behaves identically to other numeric tracks (with `"step"` easing supported alongside smooth easings).
5. **Given** the upgraded `characters/monkeysee/` (`rig.vstudio.json`, `animations/idle.anim.json`, `animations/jump-cheer.anim.json`) and unchanged `characters/starter-mascot/`, **When** running `npm test` and `vstudio validate characters/ --strict`, **Then** all tests pass and validation exits with code `0`, zero errors, and zero warnings.

---

### Edge Cases

- **Tied `zIndex` values**: Siblings with identical `effectiveZIndex` (including omitted/`0`) MUST preserve their exact original `children` array order (guaranteed stable sort).
- **Sibling-scoped stacking**: `zIndex` only reorders direct children within their shared parent `GroupNode`; a child cannot break out of its parent's stacking context, opacity, transform, or clip mask.
- **Nested `clipBy` (ancestor + descendant both clipped)**: When a `GroupNode` has `clipBy: "shapeA"` and a descendant inside it has `clipBy: "shapeB"`, both `<g clip-path="url(#...)">` wrappers are emitted so SVG naturally intersects both clip regions.
- **Chained `clipBy` (clip shape itself has `clipBy`)**: When `nodeA` has `clipBy: "shapeB"` and `shapeB` itself has `clipBy: "shapeC"`, the `<clipPath>` for `nodeA` uses `shapeB`'s raw geometry + world transform only (standard SVG `<clipPath>` semantics; prevents mutual `shapeA <-> shapeB` recursion).
- **Self-clip and descendant-clip cycles**: `node.clipBy === node.id` or `clipBy` pointing to any descendant of `node` is rejected as a `CLIP_CYCLE` schema error because the clip shape's world matrix depends on `node`'s own transform.
- **Singular parent matrix (`scaleX === 0` or `scaleY === 0`)**: If `invertMatrix(parentWorldMatrix)` returns `null` when computing $M_{\text{clip}} = W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$, the clip wrapper is omitted safely (the subtree already has zero rendered area; never emits `NaN` into SVG).
- **Invisible clip shape (`visible: false`) vs. inactive swap-slot variant**:
  - A `ShapeNode` with `visible: false` in an active branch is a **pure cutter mask**: it does not paint itself, its `worldMatrix` is still evaluated, and any node referencing it via `clipBy` IS clipped normally with zero warnings.
  - A `ShapeNode` inside an **inactive swap-slot variant branch** (`inActiveBranch === false`) is swapped out: if an active node references it via `clipBy`, clipping is skipped safely and `evaluateScene` emits a non-blocking `INACTIVE_CLIP_TARGET` warning.
- **`clipBy` targeting a `line` shape**: A `line` geometry has zero enclosed fill area and would hide the clipped node completely in SVG; schema-valid as a `ShapeNode`, but `vstudio validate` emits a non-blocking `DEGENERATE_CLIP_SHAPE` warning (error under `--strict`).
- **Contact-sheet `<clipPath>` ID collisions**: Multiple `<svg>` tiles in a single contact-sheet SVG document share one XML ID namespace; `renderFrameInnerSvg` accepts an optional `idPrefix` (passed uniquely per tile by `composeContactSheetSvg`, e.g., `tile-0-`, `tile-1-`) so `<clipPath>` IDs never collide across tiles or across multiple nodes sharing the same clip shape.
- **Deleting or reparenting a clip shape in Rig mode**:
  - Deleting a `ShapeNode` (or a `GroupNode` containing it) automatically clears `clipBy` (`undefined`) on any remaining node that referenced a deleted ID.
  - Reparenting a node in Rig mode that would place a `clipBy` target inside the clipped node's own subtree automatically clears that `clipBy` (`undefined`) to preserve schema validity.
- **`zIndex` interaction with swap slots**: `zIndex` on a `slot: true` `GroupNode` reorders the entire slot relative to its siblings; `zIndex` on children inside a multi-node variant group reorders those children normally; `zIndex` on direct variant children of a swap slot is valid but has no sibling effect since only one variant is active at a time.
- **Non-finite `zIndex`**: `NaN`, `Infinity`, or `-Infinity` are rejected by schema validation (finite numbers only).
- **Round-trip metadata preservation**: Omitting `zIndex` or `clipBy` on existing rigs/poses preserves exact file structure; unknown passthrough JSON keys on nodes, transforms, poses, and keyframes survive round-trip save and `vstudio patch` untouched.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST extend `Transform2D` with an optional finite numeric `zIndex?: number` (defaulting to `0` during evaluation) while remaining 100% backward-compatible with `schemaVersion: "1.0"` across `RigDocument` (`node.transform`), `PoseDocument` (`nodes[id]`), and `AnimationDocument` (`"property": "zIndex"` numeric tracks).
- **FR-002**: The pure scene evaluation engine (`evaluateScene`) MUST resolve each node's `effectiveZIndex = animValue ?? poseValue ?? node.transform.zIndex ?? 0` and sort each `GroupNode`'s direct children stably by ascending `(effectiveZIndex, originalChildIndex)` so `EvaluationResult.drawOrder` and all renderers share identical Z-sorted order (preserving original array order on ties).
- **FR-003**: System MUST extend `BaseRigNode` (`GroupNode` and `ShapeNode`) in `rig.vstudio.json` with an optional `clipBy?: string` referencing the semantic `id` of a `ShapeNode` in the same rig, remaining 100% backward-compatible with `schemaVersion: "1.0"`.
- **FR-004**: `RigDocumentSchema` MUST validate every `clipBy` reference in a rig and reject: (a) missing node IDs or `GroupNode` targets (`INVALID_CLIP_TARGET`), and (b) self-references or targets that are descendants of the clipped node (`CLIP_CYCLE`).
- **FR-005**: During scene evaluation, `evaluateScene` MUST compute `worldMatrix` for all nodes (including `visible: false` cutter shapes in active branches) and track whether each node is in an active swap-slot branch (`inActiveBranch`), emitting a non-blocking `INACTIVE_CLIP_TARGET` `EvaluationWarning` if an active visible node's `clipBy` target resides in an inactive swap-slot branch.
- **FR-006**: Both `svgExport.ts` (`renderFrameInnerSvg` / `exportFrameToSvg`) and the interactive web canvas (`CanvasViewport`) MUST render `clipBy` using standard SVG `<defs><clipPath id="..." clipPathUnits="userSpaceOnUse">` containing the clip shape's geometry element (without `id`/paint attributes) transformed by $M_{\text{clip}} = W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$, applied to an immediate `<g clip-path="url(#...)">` wrapper around the clipped node; if $W_{\text{parent}}$ is singular or the clip target is in an inactive swap-slot branch, the clip wrapper MUST be omitted safely without error.
- **FR-007**: `renderFrameInnerSvg` MUST accept an optional `idPrefix?: string` (used to scope every emitted `<clipPath>` ID per clipped node, e.g., `${idPrefix}vstudio-clip-${nodeId}-${clipBy}` sanitized for XML IDs), and `composeContactSheetSvg` MUST pass a unique per-tile `idPrefix` so multi-frame contact sheets never suffer `<clipPath>` ID collisions in browsers or `@resvg/resvg-js`.
- **FR-008**: Both the interactive web canvas (`CanvasViewport`) and `svgExport.ts` MUST render each `GroupNode`'s children in the evaluated `(effectiveZIndex, originalChildIndex)` order so visual stacking and pointer hit-testing always match `evaluateScene`'s `drawOrder`.
- **FR-009**: `vstudio validate` MUST report invalid `clipBy` references (`INVALID_CLIP_TARGET`), cyclic `clipBy` references (`CLIP_CYCLE`), and non-finite `zIndex` values as schema errors (exit `1`), and MUST emit non-blocking `DEGENERATE_CLIP_SHAPE` warnings (when `clipBy` targets a `ShapeNode` with `geometry.kind === "line"`) and `INACTIVE_CLIP_TARGET` warnings (when an active visible node's `clipBy` target is in an inactive swap-slot branch) — exit `0` by default, exit `1` under `--strict`.
- **FR-010**: `vstudio inspect` MUST annotate nodes with non-zero `zIndex` (`z=<n>`) and `clipBy` (`clipBy=<shapeId>`) in compact human tree output, expose `zIndex` and `clipBy` in `--json` and `--node <id>` output, and include `zIndex` overrides/tracks in pose and animation summaries.
- **FR-011**: `vstudio patch` MUST support `zIndex=<number>` inside `--set-transform` on rigs and poses, `prop=zIndex` inside `--set-keyframe` and `--delete-keyframe` on animations, and a repeatable `--set-clip <nodeId>=<shapeId|none>` flag on rig files (validating target existence, `ShapeNode` type, and non-cycle atomically with exit `1` on failure, and rejecting `--set-clip` on pose/animation files with usage exit `2`).
- **FR-012**: `vstudio render` MUST render Z-nudged draw order and `<clipPath>` masking identically across single-frame SVG, single-frame PNG (`@resvg/resvg-js`), frame sequences, and `--contact-sheet` outputs.
- **FR-013**: The web editor's Inspector (`InspectorPanel`) MUST include a mode-aware numeric `Z-Index` input in the Transform section (writing to `rig.vstudio.json` in Rig mode, `.pose.json` in Pose mode, and upserting a `zIndex` keyframe with default `"step"` easing at `currentTime` in Animation mode without touching `rig.vstudio.json`) and a Rig-mode **Clip Mask (`clipBy`)** selector dropdown listing `None` plus all valid non-self, non-descendant `ShapeNode`s.
- **FR-014**: The web editor's Rig Tree (`RigTreePanel`) MUST display a compact `z=-1` / `z=+1` pill whenever a node's evaluated `zIndex !== 0` and a subtle clip/mask icon badge with tooltip whenever `node.clipBy` is set.
- **FR-015**: The web editor's Timeline (`TimelinePanel`) MUST render and support full keyframe editing (insert, drag/retime, value edit, easing edit, delete) for `nodeId · zIndex` tracks, defaulting new `zIndex` keyframes created from the Inspector to `"step"` easing.
- **FR-016**: The web editor's Rig-mode tree mutations (node deletion and node reparenting) MUST automatically clear any `clipBy` reference that points to a deleted node or would form a `CLIP_CYCLE` after reparenting.
- **FR-017**: `characters/monkeysee/` MUST be upgraded while preserving 100% compatibility with existing poses, animations, `characters/starter-mascot/`, and all tests:
  - `characters/monkeysee/rig.vstudio.json`: clip `left_eye_pupil` (and left eye highlights) by `left_eye_sclera` and `right_eye_pupil` (and right eye highlights) by `right_eye_sclera` inside `eyes_neutral`.
  - `characters/monkeysee/animations/idle.anim.json`: add a subtle pupil glance demonstrating clean sclera clipping.
  - `characters/monkeysee/animations/jump-cheer.anim.json`: add a dynamic `zIndex` track (e.g., `tail_base` sweeping in front of the torso mid-cheer and returning behind) demonstrating Z-nudging.

### Key Entities

- **Dynamic Draw Order (`Transform2D.zIndex`)**: An optional finite numeric stacking offset (default `0`) evaluated per node in rigs, poses, and animations to stably sort direct children within their parent `GroupNode`.
- **Clip Mask Reference (`BaseRigNode.clipBy`)**: An optional semantic `ShapeNode` ID on any `GroupNode` or `ShapeNode` that masks the node's rendered output to the target shape's evaluated world-space vector geometry via SVG `<clipPath>`.
- **Pure Cutter Mask (`ShapeNode` with `visible: false`)**: A `ShapeNode` in an active rig branch that does not paint itself yet still evaluates its `worldMatrix` so other nodes can clip against it.
- **Scoped ClipPath Definition**: An SVG `<clipPath id="..." clipPathUnits="userSpaceOnUse">` element in `<defs>` uniquely scoped per tile/frame and per clipped node, carrying the clip shape's pure geometry transformed by $W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$.
- **Clipping & Draw-Order Diagnostics**: Structured schema/validation/evaluation codes (`INVALID_CLIP_TARGET`, `CLIP_CYCLE`, `DEGENERATE_CLIP_SHAPE`, `INACTIVE_CLIP_TARGET`) shared across core validation, evaluation, and `vstudio validate`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of pre-existing `schemaVersion: "1.0"` rig, pose, and animation files and unit tests continue to validate, evaluate, and pass without modification.
- **SC-002**: Core unit tests verify stable sibling-scoped `zIndex` sorting (ties, negative/positive values, `step` and smooth easing, swap-slot interaction), `clipBy` validation (`INVALID_CLIP_TARGET`, `CLIP_CYCLE`, `DEGENERATE_CLIP_SHAPE`), SVG `<defs><clipPath>` coordinate-space math (sibling, cross-branch, animated clip shape, nested `clipBy`, `visible: false` cutter, inactive swap-slot target, singular parent matrix), and unique per-tile contact-sheet IDs with 100% pass rate.
- **SC-003**: `vstudio validate characters/ --strict` passes with exit code `0`, zero errors, and zero warnings across both `characters/starter-mascot/` and upgraded `characters/monkeysee/`, and catches 100% of injected `INVALID_CLIP_TARGET`, `CLIP_CYCLE`, and `DEGENERATE_CLIP_SHAPE` defects with exit code `1`.
- **SC-004**: `vstudio render` produces visually accurate clipped PNGs (via `@resvg/resvg-js`) and SVGs for single frames and multi-frame contact sheets with zero `<clipPath>` ID collisions.
- **SC-005**: A coding agent can add a `clipBy` mask and keyframe a `zIndex` crossing end-to-end using only `vstudio inspect` → `vstudio patch` (`--set-clip`, `--set-keyframe ... prop=zIndex`) → `vstudio validate --strict` → `vstudio render --contact-sheet`, completing in under 3 seconds.
- **SC-006**: A human user in the web editor can assign a clip mask in Rig mode or keyframe a `zIndex` nudge in Rig/Pose/Animation mode in ≤ 2 clicks, see live `z` pills and clip badges in the Rig Tree, and verify that Pose/Animation `zIndex` edits never modify `rig.vstudio.json`.

## Assumptions

- **Schema Version Stability**: Because `Transform2D.zIndex` and `BaseRigNode.clipBy` are strictly additive and optional, `schemaVersion` remains `"1.0"` with zero breaking changes (per Constitution Technical Constraints).
- **SVG Hard Clip Semantics (`<clipPath>`)**: `clipBy` uses standard SVG `<clipPath>` (crisp binary vector clipping to the target shape's fill geometry, ignoring stroke width and fill/opacity styling). Alpha/luminance `<mask>` feathering or inverted ("punch-out") cutters are out of scope for Feature `004` (YAGNI, Constitution Principle V).
- **Rig-Static `clipBy` Assignment**: `clipBy` is authored on `rig.vstudio.json` (not dynamically swapped per pose/keyframe); animating the clip shape's own transform (or toggling a swap slot containing different clipped variants) covers animated mask motion without complicating pose/animation schemas.
- **Single-Parent Stacking Contexts**: `zIndex` is strictly sibling-scoped within each `GroupNode` (analogous to CSS stacking contexts), preserving hierarchical transforms, group opacity, and group-level `clipBy` cleanly.

## Clarifications

### Session 2026-12-31 (Autonomous Clarification Pass 1 — Core Semantics & SVG Coordinate Math)

- **`zIndex` Placement & Serialization**:
  - **Decision**: Add optional `zIndex?: number` on `Transform2D` (finite numbers only; omitted/`undefined` evaluates to `0`).
  - **Rationale**: Automatically integrates with `RigNode.transform`, `PoseNodeOverride` (`PartialTransform2D`), `TRANSFORM_PROPERTIES`, and `NumericAnimationTrack` (`"property": "zIndex"`) with zero duplicate schema types and 100% backward compatibility for existing rigs (untouched files do not gain unwanted `"zIndex": 0` fields).
- **Sibling-Scoped Stable Sort**:
  - **Decision**: Within each `GroupNode`, direct children are sorted by ascending `(effectiveZIndex, originalChildIndex)` during `evaluateScene`, `svgExport.ts`, and `CanvasViewport` rendering.
  - **Rationale**: Guarantees that omitted/`0` `zIndex` renders identically to original array order, keeps group opacity/transforms/clipping well-defined, and ensures browser SVG pointer hit-testing naturally matches the visually topmost Z-sorted node.
- **SVG `<clipPath>` Coordinate-Space Math & Wrapper Strategy**:
  - **Decision**: Wrap each clipped node `N` (inside parent `P`) in an immediate `<g clip-path="url(#${clipId})">` before `N`'s own `transform="${matrixToSvg(N.localMatrix)}"`. Place the `<clipPath id="${clipId}" clipPathUnits="userSpaceOnUse">` in `<defs>` containing the clip shape `S`'s pure geometry element (with `id`, `fill`, `stroke`, `opacity` stripped) and `transform="${matrixToSvg(M_clip)}"`, where $M_{\text{clip}} = W_P^{-1} \cdot W_S$.
  - **Rationale**:
    1. Because the `<g clip-path="...">` lives in `P`'s coordinate space (not `N`'s), translating/rotating/scaling `N` (e.g., sliding a pupil inside `left_eye_sclera`) moves `N` cleanly inside the clip region without inverting `N`'s own matrix (even if `N` is squashed to `scaleX: 0`).
    2. Works identically whether `S` is a sibling of `N` ($W_P^{-1} \cdot W_S = L_S$), in a different parent branch, or animated independently.
    3. Standard SVG 1.1 `userSpaceOnUse` works identically in Chromium, Firefox, Safari, standalone SVG exports, and `@resvg/resvg-js`.
- **Visible Clip Shape vs. Invisible Pure Cutter vs. Inactive Swap-Slot Variant**:
  - **Decision**:
    - `S.visible === true` in an active branch: paints normally AND clips `N`.
    - `S.visible === false` in an active branch: does NOT paint itself (pure cutter mask), still has its `worldMatrix` computed in `evaluateScene`, and DOES clip `N` with zero warnings.
    - `S` inside an inactive swap-slot branch (`inActiveBranch === false`) while `N` is active: clipping is skipped safely and `evaluateScene` emits a non-blocking `INACTIVE_CLIP_TARGET` warning.

### Session 2026-12-31 (Autonomous Clarification Pass 2 — Edge Cases, Mutations, CLI & UI)

- **Nested & Chained `clipBy`**:
  - **Ancestor + descendant both clipped**: Supported natively—SVG intersects nested `<g clip-path="url(#...)">` wrappers cleanly.
  - **Clip shape itself has `clipBy`** (`nodeA` → `shapeB` → `shapeC`): `nodeA`'s `<clipPath>` uses `shapeB`'s geometry + world transform only (matching SVG `<clipPath>` semantics and preventing mutual-clip recursion).
  - **Self-clip or descendant-clip** (`node.clipBy === node.id` or target is a descendant of `node`): Rejected as `CLIP_CYCLE` in `RigDocumentSchema` and `vstudio patch --set-clip`.
- **Contact-Sheet & Multi-Node `<clipPath>` ID Collisions**:
  - **Decision**: Each clipped node emits its own `<clipPath>` ID formatted as `${idPrefix}vstudio-clip-${sanitizeId(node.id)}-${sanitizeId(clipShape.id)}` (since two nodes in different parents sharing the same clip shape have different $W_P^{-1} \cdot W_S$ matrices). `composeContactSheetSvg` passes a unique per-tile `idPrefix` (`tile-${tile.index}-`) to `renderFrameInnerSvg`, and the web editor's `CanvasViewport` uses a dedicated prefix (e.g., `canvas-`) so IDs never collide across tiles or DOM instances.
- **Degenerate `line` Clip Shapes**:
  - **Decision**: `clipBy` targeting a `ShapeNode` with `geometry.kind === "line"` remains schema-valid (it is a `ShapeNode`), but `vstudio validate` emits a non-blocking `DEGENERATE_CLIP_SHAPE` warning (promoted to exit `1` under `--strict`) because a `<line>` has zero fill area in SVG `<clipPath>`.
- **Rig-Mode Delete & Reparent Safety**:
  - **Decision**: Deleting a node (or subtree) in Rig mode automatically clears `clipBy` (`undefined`) on any remaining node referencing a deleted ID. Reparenting a node in Rig mode automatically clears `clipBy` on any node whose clip target has become a descendant of itself.
- **`zIndex` Interaction with Swap Slots & Hit-Testing**:
  - **Decision**: `zIndex` on a swap-slot `GroupNode` reorders the slot among its siblings; `zIndex` inside a variant `GroupNode` reorders that variant's children; `zIndex` on direct variant children of a slot is allowed and harmless. Because `CanvasViewport` renders children in ascending `(effectiveZIndex, originalChildIndex)` order, SVG DOM paint order and pointer hit-testing automatically agree.
- **Animation Keying UX & CLI Contracts**:
  - **Decision**: Keying `zIndex` from the web editor's Inspector in Animation mode defaults `easing` to `"step"` (editable to any `EasingType` in the Timeline); `vstudio patch --set-keyframe ... prop=zIndex` uses standard numeric keyframe semantics (default `"linear"` unless `easing=step` is passed, matching existing `vstudio patch` numeric tracks).
  - **CLI `--set-clip` syntax**: `--set-clip <nodeId>=<shapeId|none>` (repeatable) on rig files only (exit `2` on pose/animation files; exit `1` on missing node, non-`ShapeNode` target, or `CLIP_CYCLE`).
  - **Compact `vstudio inspect` formatting**: Non-zero `zIndex` renders as `z=-1` / `z=1` and `clipBy` renders as `clipBy=<shapeId>` inline alongside existing node annotations; Rig Tree pills display `z=-1` / `z=+1` for instant visual polarity.
