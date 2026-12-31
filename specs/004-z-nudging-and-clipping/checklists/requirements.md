# Requirements & Verification Checklist: Dynamic Draw Order (Z-Nudging) & Clipping/Masking

**Feature**: `004-z-nudging-and-clipping` | **Spec**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md) | **Data Model**: [data-model.md](../data-model.md)

---

## Functional Requirements (FR-001 – FR-017)

### Core Schema & Evaluation (FR-001 – FR-005)
- [x] **FR-001**: `Transform2D` supports optional finite numeric `zIndex?: number` (defaults to `0` at evaluation time) across `RigDocument`, `PoseDocument`, and `AnimationDocument` (`"property": "zIndex"`) with `schemaVersion: "1.0"`.
- [x] **FR-002**: `evaluateScene` resolves `effectiveZIndex = animValue ?? poseValue ?? node.transform.zIndex ?? 0` and stably sorts each `GroupNode`'s direct children by ascending `(effectiveZIndex, originalChildIndex)` into `EvaluatedNode.sortedChildIds` and `EvaluationResult.drawOrder`.
- [x] **FR-003**: `BaseRigNode` (`GroupNode` and `ShapeNode`) supports optional `clipBy?: string` referencing a `ShapeNode` ID in the same rig with `schemaVersion: "1.0"`.
- [x] **FR-004**: `RigDocumentSchema` rejects missing/non-`ShapeNode` `clipBy` targets (`INVALID_CLIP_TARGET`) and self/descendant `clipBy` targets (`CLIP_CYCLE`), and rejects non-finite `zIndex` values (`NaN`, `Infinity`, `-Infinity`).
- [x] **FR-005**: `evaluateScene` computes `worldMatrix` for all nodes (including `visible: false` pure cutter shapes in active branches), tracks `EvaluatedNode.inActiveBranch`, resolves `EvaluatedNode.resolvedClip` with $M_{\text{clip}} = W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$, and emits a non-blocking `INACTIVE_CLIP_TARGET` warning when an active visible node references a clip shape in an inactive swap-slot branch.

### SVG Export, Contact Sheets & Canvas Rendering (FR-006 – FR-008)
- [x] **FR-006**: `svgExport.ts` and `CanvasViewport.tsx` render `clipBy` via `<defs><clipPath id="..." clipPathUnits="userSpaceOnUse">` containing the clip shape's pure geometry (no `id`/paint attrs) transformed by $M_{\text{clip}} = W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$, applied to an immediate `<g clip-path="url(#...)">` wrapper around the clipped node; safely omits the clip wrapper if $W_{\text{parent}}$ is singular or the clip target is inactive.
- [x] **FR-007**: `renderFrameInnerSvg` accepts optional `idPrefix?: string` to scope `<clipPath>` IDs (`${idPrefix}vstudio-clip-${nodeId}-${clipBy}` sanitized), and `composeContactSheetSvg` passes unique per-tile `idPrefix` (`tile-${tile.index}-`) with zero XML ID collisions across tiles; `CanvasViewport.tsx` uses a dedicated `canvas-` prefix.
- [x] **FR-008**: Both `svgExport.ts` and `CanvasViewport.tsx` traverse `GroupNode` children in `evaluated.sortedChildIds` order so visual stacking and browser pointer hit-testing agree with `evaluateScene.drawOrder`.

### CLI (`vstudio validate`, `inspect`, `patch`, `render`) (FR-009 – FR-012)
- [x] **FR-009**: `vstudio validate` reports `INVALID_CLIP_TARGET`, `CLIP_CYCLE`, and non-finite `zIndex` as errors (exit `1`), and emits non-blocking `DEGENERATE_CLIP_SHAPE` warnings for `geometry.kind === "line"` clip targets and `INACTIVE_CLIP_TARGET` warnings for inactive swap-slot clip targets (exit `0` by default, exit `1` under `--strict`).
- [x] **FR-010**: `vstudio inspect` annotates non-zero `zIndex` as `z=<n>` and `clipBy` as `clipBy=<shapeId>` in compact human tree output, exposes `zIndex` and `clipBy` in `--json` and `--node <id>` outputs, and includes `zIndex` overrides/tracks in pose and animation summaries.
- [x] **FR-011**: `vstudio patch` supports `zIndex=<number>` in `--set-transform` (rigs/poses), `prop=zIndex` in `--set-keyframe`/`--delete-keyframe` (animations), and repeatable `--set-clip <nodeId>=<shapeId|none>` on rig files (atomic validation with exit `1` on missing/non-shape/cycle errors; exit `2` when used on pose/animation files).
- [x] **FR-012**: `vstudio render` renders Z-nudged draw order and `<clipPath>` masking identically across single-frame SVG, single-frame PNG (`@resvg/resvg-js`), frame sequences, and `--contact-sheet` PNG outputs (preserving existing `--format svg --contact-sheet` exit `2` guard).

### Visual Editor UI & Safe Mutations (FR-013 – FR-016)
- [x] **FR-013**: `InspectorPanel` provides a mode-aware numeric `Z-Index` input in Transform (writing to `rig.vstudio.json` in Rig mode omitting `zIndex` when reset to `0`, writing to `.pose.json` in Pose mode, and upserting a `zIndex` keyframe with default `"step"` easing in Animation mode without touching `rig.vstudio.json`) and a Rig-mode **Clip Mask (`clipBy`)** dropdown listing `None` + all valid non-self, non-descendant `ShapeNode`s.
- [x] **FR-014**: `RigTreePanel` displays a compact `z=-1` / `z=+1` pill whenever evaluated `zIndex !== 0` and a subtle clip/mask icon badge with tooltip naming `node.clipBy` whenever `clipBy` is set.
- [x] **FR-015**: `TimelinePanel` renders and supports full keyframe editing (insert, drag/retime, value edit, easing edit, delete) for `nodeId · zIndex` tracks, defaulting new `zIndex` keyframes created from the Inspector to `"step"` easing.
- [x] **FR-016**: Rig-mode `deleteNode` and `reparentNode` automatically clear any `clipBy` reference that points to a deleted node or would form a `CLIP_CYCLE` after reparenting.

### MonkeySee Demo Character Upgrade (FR-017)
- [x] **FR-017**: `characters/monkeysee/` is upgraded cleanly:
  - `rig.vstudio.json`: `left_eye_pupil`, `left_eye_highlight_lg`, `left_eye_highlight_sm` clipped by `left_eye_sclera`; `right_eye_pupil`, `right_eye_highlight_lg`, `right_eye_highlight_sm` clipped by `right_eye_sclera`.
  - `animations/idle.anim.json`: subtle glancing pupil motion inside `eyes_neutral` demonstrating clean sclera clipping.
  - `animations/jump-cheer.anim.json`: `tail_base` `zIndex` track (`step` easing) crossing in front of `torso` mid-cheer and returning behind.

---

## Edge Cases & Correctness

- [x] **Tied `zIndex` stability**: Equal `effectiveZIndex` values (including omitted/`0`) preserve exact original `children` array order.
- [x] **Sibling-scoped stacking**: `zIndex` never breaks a child out of its parent `GroupNode`'s transform, opacity, or clip mask.
- [x] **Nested `clipBy`**: Ancestor `GroupNode` and descendant both clipped emit nested `<g clip-path="url(#...)">` wrappers that intersect cleanly.
- [x] **Chained `clipBy`**: `nodeA` → `shapeB` → `shapeC` uses `shapeB`'s raw geometry + world transform only (no recursive `<clipPath>`).
- [x] **Self & descendant cycles**: `node.clipBy === node.id` and descendant targets are rejected with `CLIP_CYCLE` in schema validation, `vstudio validate`, and `vstudio patch --set-clip`, and excluded from the Inspector dropdown.
- [x] **Singular parent matrix**: `scaleX === 0` or `scaleY === 0` on a parent omits the clip wrapper safely without emitting `NaN`.
- [x] **Pure cutter (`visible: false`) vs. inactive swap-slot variant**: `visible: false` in an active branch clips normally with zero warnings without painting itself; an inactive swap-slot variant skips clipping and emits `INACTIVE_CLIP_TARGET`.
- [x] **Degenerate `line` clip shape**: Schema-valid, but emits `DEGENERATE_CLIP_SHAPE` warning in `vstudio validate` (error under `--strict`).
- [x] **Contact-sheet ID isolation**: Multi-tile `composeContactSheetSvg` emits unique `<clipPath>` IDs per tile (`tile-0-`, `tile-1-`, ...) with zero duplicate `id="..."` attributes across the document.
- [x] **Swap-slot `zIndex` interaction**: `zIndex` on a slot reorders the slot among its siblings; `zIndex` inside a variant group reorders that variant's children; `zIndex` on a direct variant child is valid and harmless.
- [x] **Passthrough metadata preservation**: Unknown JSON keys on nodes, transforms, poses, and keyframes survive parse, save, and `vstudio patch` untouched.

---

## Backward Compatibility & Constitution v1.1.0 Compliance

- [x] **Zero new dependencies**: `package.json` dependencies and devDependencies are unchanged.
- [x] **Schema compatibility (`SC-001`)**: `schemaVersion` remains `"1.0"`; `characters/starter-mascot/`, `characters/monkeysee/poses/cheer.pose.json`, and all pre-existing unit/integration tests pass without modification.
- [x] **Round-trip safety (Principle II)**: Editing `Z-Index` in Pose or Animation mode never mutates `rig.vstudio.json`; untouched rigs do not gain spurious `"zIndex": 0` fields.
- [x] **Pure deterministic core (Principle VI)**: All math, sorting, clip resolution, validation, and SVG emission live in `src/core/` with 100% unit test coverage (`SC-002`).
- [x] **End-to-end validation & rendering (`SC-003`, `SC-004`, `SC-005`)**:
  - `npm run typecheck` exits `0`.
  - `npm test` passes 100%.
  - `npm run build` exits `0`.
  - `vstudio validate characters/ --strict` exits `0` with 0 errors and 0 warnings.
  - End-to-end CLI workflow (`inspect` → `patch --set-clip` + `prop=zIndex` → `validate --strict` → `render --contact-sheet`) completes cleanly in `< 3s`.
