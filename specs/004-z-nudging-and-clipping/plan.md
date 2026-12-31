# Implementation Plan: Dynamic Draw Order (Z-Nudging) & Clipping/Masking

**Branch**: `004-z-nudging-and-clipping` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

## Summary

Add two core 2D character rigging primitives to Vector Studio while maintaining 100% backward compatibility with `schemaVersion: "1.0"` and adding **zero new dependencies**:

1. **Dynamic Draw Order (Z-Nudging)**: Extend `Transform2D` with optional finite numeric `zIndex?: number` (defaulting to `0` at evaluation time). Because `zIndex` lives on `Transform2D`, it works uniformly across `rig.vstudio.json` rest transforms, `*.pose.json` overrides, and `*.anim.json` numeric tracks (supporting `"step"` and smooth easings). During evaluation, each `GroupNode` stably sorts its direct children by ascending `(effectiveZIndex, originalChildIndex)` and records `sortedChildIds` on `EvaluatedNode` so `EvaluationResult.drawOrder`, `svgExport.ts`, and `CanvasViewport.tsx` render and hit-test in identical order.
2. **Shape Clipping / Cutters (`clipBy`)**: Extend `BaseRigNode` (`GroupNode` and `ShapeNode`) with optional `clipBy?: string` referencing a `ShapeNode` ID in the same rig. Validate missing/non-shape targets (`INVALID_CLIP_TARGET`) and self/descendant cycles (`CLIP_CYCLE`) in `RigDocumentSchema`, and warn on zero-area `line` clip targets (`DEGENERATE_CLIP_SHAPE`) in `vstudio validate` and inactive swap-slot clip targets (`INACTIVE_CLIP_TARGET`) in `evaluateScene`. Render clipping via standard SVG `<defs><clipPath clipPathUnits="userSpaceOnUse">` using $M_{\text{clip}} = W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$ on an immediate `<g clip-path="url(#...)">` wrapper around the clipped node, with per-tile `idPrefix` scoping in `renderFrameInnerSvg` / `composeContactSheetSvg` and `canvas-` scoping in `CanvasViewport.tsx`.
3. **CLI, Visual Editor & MonkeySee Demo**: Extend `vstudio` (`validate`, `inspect`, `patch`, `render`), add mode-aware `Z-Index` + Rig-mode `Clip Mask` Inspector controls, live `z` pills + clip badges in `RigTreePanel`, `zIndex` track editing in `TimelinePanel` (defaulting Inspector-created `zIndex` keyframes to `"step"` easing), automatic `clipBy` cleanup on Rig-mode delete/reparent, and upgrade `characters/monkeysee/` with clipped glancing pupils (`idle.anim.json`) and a dynamic tail Z-nudge (`jump-cheer.anim.json`).

## Technical Context

**Language/Version**: TypeScript 5.7 (strict mode, ESM) on Node.js 22+ & modern browsers

**Primary Dependencies**: React 19, Vite 6, Zod 3.24, `@resvg/resvg-js` 2.6, `lucide-react` 0.469 — **zero new dependencies**

**Storage**: Local-first JSON files on disk (`rig.vstudio.json`, `poses/*.pose.json`, `animations/*.anim.json`) with deterministic 2-space formatting and atomic writes

**Testing**: Vitest 2.1 (`npm test` / `vitest run`) covering unit tests (`tests/unit/`) and CLI/file-sync integration tests (`tests/integration/`), plus `npm run typecheck` and `npm run build`

**Target Platform**: Local web editor (Chromium/Firefox/Safari via Vite dev server & single-file standalone build) + Node.js CLI (`vstudio`)

**Project Type**: Single TypeScript project with shared UI-independent `src/core/`, Node CLI `src/cli/`, and React web editor `src/editor/`

**Performance Goals**: Pure scene evaluation + SVG export + `@resvg/resvg-js` contact-sheet render completing end-to-end agent workflow (`inspect` → `patch` → `validate --strict` → `render --contact-sheet`) in `< 3s`; 60 fps interactive canvas scrubbing in the web editor

**Constraints**:
- Zero new npm dependencies.
- 100% backward-compatible with `schemaVersion: "1.0"` (existing rigs/poses/animations without `zIndex` or `clipBy` remain byte-for-byte valid and render identically).
- Preserve existing CLI usage contracts (including `vstudio render --contact-sheet` outputting PNG and rejecting `--format svg --contact-sheet` with exit code `2`).
- Pure scene evaluation and SVG generation MUST remain UI-independent in `src/core/` with identical output across browsers, standalone SVG, and `@resvg/resvg-js`.

**Scale/Scope**: Core schema/evaluation/SVG/tree/inspect/patch modules, 4 CLI subcommands, 4 editor UI components + store, 1 upgraded demo character (`characters/monkeysee/`), and comprehensive unit + integration test suites.

## Constitution Check

*GATE: Evaluated against Vector Studio Constitution v1.1.0 before and after Phase 1 design.*

| Principle / Constraint | Status | Verification |
|---|---|---|
| **I. Agent-Native, Modular File-Based Source of Truth** | PASS | `zIndex` (optional on `Transform2D`) and `clipBy` (optional semantic `ShapeNode` ID on `BaseRigNode`) are clean, human- and LLM-readable JSON fields. `zIndex` works in `rig.vstudio.json`, `*.pose.json`, and `*.anim.json` without duplicating rig geometry; `vstudio inspect`/`patch`/`validate`/`render` expose full agent-native access. |
| **II. Round-Trip Safety** | PASS | Omitted `zIndex`/`clipBy` are never injected unnecessarily into untouched files. Pose/Animation `Z-Index` edits write only to `.pose.json`/`.anim.json` and leave `rig.vstudio.json` untouched. Unknown passthrough JSON keys are preserved across Zod parsing, `serializeDocument`, and `vstudio patch`. |
| **III. Hierarchical Groups & Pivots as First-Class Primitives** | PASS | `zIndex` is strictly sibling-scoped within each parent `GroupNode`, preserving hierarchical transforms, pivots, and group opacity. `clipBy` computes $M_{\text{clip}} = W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$ directly from evaluated hierarchical world matrices. |
| **IV. Character & Mascot North Star** | PASS | Directly unlocks expressive 2D character features: glancing pupils clipped to sclera (`monkeysee/animations/idle.anim.json`) and limbs/tails crossing in front of or behind the torso mid-animation (`monkeysee/animations/jump-cheer.anim.json`). |
| **V. Lean, Incremental Slices (YAGNI)** | PASS | Uses standard SVG `<clipPath>` (binary vector clip) rather than heavy alpha `<mask>` pipelines or custom rasterizers; keeps `clipBy` rig-static; introduces zero new packages. |
| **VI. Deterministic Evaluation & Testability** | PASS | Stable `(effectiveZIndex, originalChildIndex)` sorting, `inActiveBranch` tracking, `resolvedClip` matrix math, `clipBy` validation, and SVG `<defs><clipPath>` generation live purely in `src/core/` and are shared by both `CanvasViewport.tsx` and `vstudio`. |
| **Technical Constraints (Schema & Interop)** | PASS | Strictly additive optional fields preserve `schemaVersion: "1.0"`. Exports valid SVG 1.1 `<defs><clipPath clipPathUnits="userSpaceOnUse">` compatible with all browsers and `@resvg/resvg-js`. |
| **Development Workflow** | PASS | Spec (`spec.md`), Plan (`plan.md`), Data Model (`data-model.md`), and Checklist (`checklists/requirements.md`) precede `tasks.md` and implementation. |

## Project Structure

### Documentation (this feature)

```text
specs/004-z-nudging-and-clipping/
├── spec.md                    # Feature specification (FR-001..FR-017, SC-001..SC-006)
├── plan.md                    # This implementation plan
├── data-model.md              # Exact TypeScript, Zod, SVG, CLI, and demo contracts
├── checklists/
│   └── requirements.md        # Comprehensive requirements & verification checklist
└── tasks.md                   # Phase 2 output (/speckit-tasks)
```

### Source Code & Assets Touched

```text
src/
├── core/
│   ├── types.ts               # Transform2D.zIndex, BaseRigNode.clipBy, EvaluatedNode (inActiveBranch, sortedChildIds, resolvedClip), EvaluationWarningCode (INACTIVE_CLIP_TARGET)
│   ├── schema.ts              # Transform2DSchema/PartialTransform2DSchema zIndex, BaseNodeFields clipBy, AnimationTrackSchema zIndex, RigDocumentSchema.superRefine (INVALID_CLIP_TARGET, CLIP_CYCLE)
│   ├── evaluate.ts            # effectiveZIndex resolution, stable sibling sorting, inActiveBranch + resolvedClip computation, INACTIVE_CLIP_TARGET warnings
│   ├── svgExport.ts           # <defs><clipPath> emission, idPrefix scoping, sanitizeSvgId, geometry-only clip shape rendering, sortedChildIds traversal
│   ├── contactSheet.ts        # Pass unique per-tile idPrefix (`tile-${tile.index}-`) into renderFrameInnerSvg
│   ├── tree.ts                # deleteNode & reparentNode clipBy cleanup; helpers setNodeClipBy / listValidClipTargets / sanitizeClipReferences
│   ├── inspect.ts             # CompactTransform.zIndex, NodeTreeSummary.clipBy, NodeInspectionDetail.clipBy & transform.zIndex
│   └── patch.ts               # RigPatchOp "set-clip" (nodeId, clipBy: string | null) with atomic validation; zIndex via existing set-transform & set-keyframe/delete-keyframe
├── cli/
│   ├── types.ts               # DiagnosticCode additions: INVALID_CLIP_TARGET, CLIP_CYCLE, DEGENERATE_CLIP_SHAPE, INACTIVE_CLIP_TARGET
│   ├── args.ts                # RawPatchOp "set-clip" & parsePatchArgs support for repeatable `--set-clip <nodeId>=<shapeId|none>`
│   ├── index.ts               # Updated CLI help text for `--set-clip` and `zIndex`
│   └── commands/
│       ├── validate.ts        # Map INVALID_CLIP_TARGET / CLIP_CYCLE schema errors; collect DEGENERATE_CLIP_SHAPE (line) warnings on rigs; collect INACTIVE_CLIP_TARGET warnings on poses/animations
│       ├── inspect.ts         # Human compact formatting: `z=<n>` in transform/node annotations, `clipBy=<shapeId>` in tree & node detail
│       ├── patch.ts           # Wire `--set-clip` (rig-only, exit 2 on pose/animation), allow `zIndex` in `--set-transform` / `--set-keyframe` / `--delete-keyframe` error messages & parsing
│       └── render.ts          # Surface `INACTIVE_CLIP_TARGET` evaluation warnings cleanly (rendering itself inherits Z-order & <clipPath> via svgExport/contactSheet)
└── editor/
    ├── state/
    │   └── useStudioStore.ts  # updateNodeClipBy action (Rig-mode only), default `easing: "step"` when keying `zIndex` from Inspector in Animation mode, update getWarningKey for INACTIVE_CLIP_TARGET, omit zIndex when reset to 0 in Rig mode
    └── components/
        ├── CanvasViewport.tsx # Render <defs><clipPath> with `canvas-` prefix using evaluated.resolvedClip, wrap clipped nodes in <g clip-path="url(#...)">, traverse children in evaluated.sortedChildIds order
        ├── InspectorPanel.tsx # Mode-aware numeric Z-Index input in Transform section; Rig-mode Clip Mask (`clipBy`) dropdown listing None + valid non-self non-descendant ShapeNodes
        ├── RigTreePanel.tsx   # Compact `z=-1` / `z=+1` pill when evaluated zIndex !== 0; subtle clip/mask icon badge with tooltip naming `node.clipBy`
        └── TimelinePanel.tsx  # Support `zIndex` track labels, value editing, drag/retime, easing selector (`step` + smooth), and delete

characters/
└── monkeysee/
    ├── rig.vstudio.json            # Add `clipBy: "left_eye_sclera"` on left_eye_pupil & left highlights; `clipBy: "right_eye_sclera"` on right_eye_pupil & right highlights
    └── animations/
        ├── idle.anim.json          # Add subtle glancing pupil x/y tracks inside eyes_neutral demonstrating clean sclera clipping
        └── jump-cheer.anim.json    # Add `tail_base` `zIndex` track (step easing: 0 -> 1 mid-cheer -> 0) demonstrating dynamic Z-nudging

tests/
├── unit/
│   ├── schema.test.ts         # zIndex finite validation, clipBy valid/INVALID_CLIP_TARGET/CLIP_CYCLE, backward-compat & passthrough
│   ├── evaluate.test.ts       # Stable sibling zIndex sort, ties, step/linear easing, swap-slot interaction, visible:false cutter, INACTIVE_CLIP_TARGET, resolvedClip math
│   ├── svgExport.test.ts      # Z-sorted output, <defs><clipPath> matrix math (sibling, cross-branch, animated clip shape, nested, chained, singular parent, visible:false cutter)
│   ├── contactSheet.test.ts   # Unique per-tile <clipPath> IDs across tiles (`tile-0-`, `tile-1-`, ...) with zero XML ID collisions
│   ├── tree.test.ts           # deleteNode & reparentNode automatic clipBy cleanup, setNodeClipBy, listValidClipTargets
│   ├── inspect.test.ts        # zIndex and clipBy in inspectRig, inspectNode, inspectPose, inspectAnimation
│   ├── patch.test.ts          # applyRigPatches set-clip (set, none, invalid target, cycle), set-transform zIndex, pose zIndex, anim zIndex keyframe
│   └── cliArgs.test.ts        # `--set-clip <nodeId>=<shapeId|none>` parsing & validation errors
└── integration/
    ├── cliValidate.test.ts    # INVALID_CLIP_TARGET, CLIP_CYCLE, DEGENERATE_CLIP_SHAPE (warning vs --strict), INACTIVE_CLIP_TARGET, `characters/ --strict`
    ├── cliInspect.test.ts     # Compact `z=<n>` & `clipBy=<id>` human output and `--json` output on monkeysee
    ├── cliPatch.test.ts       # `--set-clip`, `--set-transform ... zIndex=...`, `--set-keyframe ... prop=zIndex`, exit 2 on pose/anim `--set-clip`
    ├── cliRender.test.ts      # Single-frame SVG/PNG & `--contact-sheet` PNG with Z-nudging and clipped pupils rasterized cleanly by @resvg/resvg-js
    └── cliWorkflow.test.ts    # End-to-end agent workflow: inspect -> patch (`--set-clip` + `prop=zIndex`) -> validate --strict -> render --contact-sheet (< 3s)
```

**Structure Decision**: Reuse the existing three-layer architecture (`src/core/` pure library, `src/cli/` Node CLI, `src/editor/` React UI) with zero new directories or packages. All coordinate math, clip resolution, sorting, validation, and SVG markup live in `src/core/` so the CLI and web editor cannot diverge.

## Architecture & Implementation Phases

### Phase 1: Pure Core Engine (`src/core/`)
1. **Types & Schema (`types.ts`, `schema.ts`)**:
   - Add optional `zIndex?: number` to `Transform2D`, include `"zIndex"` in `TRANSFORM_PROPERTIES`, `TransformPropertySchema`, `AnimationPropertySchema`, and `AnimationTrackSchema`. Keep `zIndex` optional on `Transform2DSchema` (no `.default(0)`) so existing rigs/poses do not gain `"zIndex": 0` on parse/save.
   - Add optional `clipBy?: string` to `BaseRigNode` / `BaseNodeFields`.
   - Extend `RigDocumentSchema.superRefine` with a two-pass check: pass 1 collects all nodes (IDs, types, paths) and ancestor sets; pass 2 validates every `node.clipBy` for target existence & `type === "shape"` (`INVALID_CLIP_TARGET`) and non-self / non-descendant (`CLIP_CYCLE`).
2. **Evaluation (`evaluate.ts`)**:
   - Pass 1 (tree walk): resolve `effectiveZIndex = patch?.zIndex ?? node.transform.zIndex ?? 0`, compute `localMatrix` & `worldMatrix` for every node (including `visible: false` cutters in active branches), track `inActiveBranch`, and for each `GroupNode` stably sort its direct children by `(effectiveZIndex, originalChildIndex)` storing `sortedChildIds` on `EvaluatedNode` and traversing in sorted order so `drawOrder` matches Z-order.
   - Pass 2 (clip resolution): for every node with `node.clipBy`, look up target `EvaluatedNode`. If target is missing/non-shape, skip; if `evaluated.inActiveBranch && evaluated.effectiveVisible && !target.inActiveBranch`, emit non-blocking `INACTIVE_CLIP_TARGET` warning and skip clipping; otherwise compute $M_{\text{clip}} = W_{\text{parent}}^{-1} \cdot W_{\text{clipShape}}$ (using `IDENTITY_MATRIX` for root's parent). If `invertMatrix(parentWorld)` returns `null`, omit `resolvedClip` safely (no `NaN`). Otherwise attach `resolvedClip: { clipShapeId, clipShapeNode, matrix: M_clip }`.
3. **SVG Export & Contact Sheets (`svgExport.ts`, `contactSheet.ts`)**:
   - Add `idPrefix?: string` to `SvgExportOptions`.
   - Export `sanitizeSvgId(raw: string): string` and `buildClipPathId(nodeId: string, clipShapeId: string, idPrefix?: string): string` so both `svgExport.ts` and `CanvasViewport.tsx` use identical deterministic IDs.
   - During `renderFrameInnerSvg`, collect `<clipPath id="..." clipPathUnits="userSpaceOnUse">` entries into `<defs>` for every rendered node with `evaluated.resolvedClip`, rendering only the clip shape's pure geometry element with `transform="${matrixToSvg(resolvedClip.matrix)}"` (no `id`, `fill`, `stroke`, or `opacity`). Wrap the rendered node in `<g clip-path="url(#...)">`. Traverse `GroupNode` children via `evaluated.sortedChildIds`.
   - In `composeContactSheetSvg`, pass `idPrefix: "tile-${tile.index}-"` into `renderFrameInnerSvg`.
4. **Tree Mutations, Inspect & Patch (`tree.ts`, `inspect.ts`, `patch.ts`)**:
   - Add `sanitizeClipReferences(root: GroupNode): GroupNode` to clear `clipBy` when the target no longer exists, is not a `ShapeNode`, or is `node.id` / a descendant of `node`. Call it at the end of `deleteNode` and `reparentNode`. Add `setNodeClipBy` and `listValidClipTargets` helpers.
   - Update `compactTransform`, `compactPartialTransform`, `inspectRig`, and `inspectNode` to include non-zero `zIndex` and `clipBy`.
   - Add `set-clip` to `RigPatchOp` and `applyRigPatches` (`clipBy: string | null`; `"none"` clears `clipBy` by deleting the key).

### Phase 2: CLI (`src/cli/`)
1. **Types & Arg Parsing (`types.ts`, `args.ts`, `index.ts`)**:
   - Add `INVALID_CLIP_TARGET`, `CLIP_CYCLE`, `DEGENERATE_CLIP_SHAPE`, `INACTIVE_CLIP_TARGET` to `DiagnosticCode`.
   - Add repeatable `--set-clip <nodeId>=<shapeId|none>` to `parsePatchArgs` and `RawPatchOp`.
   - Update help text in `src/cli/index.ts`.
2. **Commands (`validate.ts`, `inspect.ts`, `patch.ts`, `render.ts`)**:
   - `validate.ts`: classify `INVALID_CLIP_TARGET` and `CLIP_CYCLE` schema messages to their dedicated `DiagnosticCode`s; add `collectDegenerateClipWarnings(rig.root)` for `geometry.kind === "line"` (`DEGENERATE_CLIP_SHAPE` warning, promoted under `--strict`); evaluate pose/animation warnings (or check inactive swap-slot clip targets) for `INACTIVE_CLIP_TARGET` warnings.
   - `inspect.ts`: render `z=<n>` inside compact transform annotations (`[z=-1]`) and `clipBy=<shapeId>` inline in human tree output, plus `ClipBy: <shapeId>` and `zIndex` in `--node` detail output.
   - `patch.ts`: wire `set-clip` in `toRigOps` (exit `2` on pose/animation), update transform/keyframe error messages to list `zIndex` (already accepted automatically via `TRANSFORM_PROPERTIES`).
   - `render.ts`: inherits Z-sorting and `<clipPath>` rendering automatically via `exportFrameToSvg` / `composeContactSheetSvg`; surface any `INACTIVE_CLIP_TARGET` warnings from `evaluateScene`.

### Phase 3: Visual Editor (`src/editor/`)
1. **Store (`useStudioStore.ts`)**:
   - Add `updateNodeClipBy(nodeId: string, clipShapeId: string | null)` (Rig-mode only, records undo snapshot, validates via `setNodeClipBy`).
   - In `updateNodeTransform`, when `mode === "rig"` and `patch.zIndex === 0`, omit/delete `zIndex` from `node.transform` so clean rigs don't accumulate `"zIndex": 0`; when `mode === "animation"` and `patch.zIndex !== undefined`, default new keyframes to `easing: "step"`.
   - Update `getWarningKey` to include `w.clipTargetId` for `INACTIVE_CLIP_TARGET`.
2. **Canvas (`CanvasViewport.tsx`)**:
   - Collect `<defs><clipPath id={buildClipPathId(id, clipShapeId, "canvas-")} clipPathUnits="userSpaceOnUse">` for all visible nodes with `evaluated.resolvedClip`, rendering pure geometry primitives (no pointer handlers, no paint attrs) with `transform={matrixToSvg(resolvedClip.matrix)}`.
   - Wrap each clipped node in `<g clipPath={`url(#${clipId})`}>` and render group children in `evaluated.sortedChildIds` order so visual stacking and pointer hit-testing agree.
3. **Inspector, Rig Tree & Timeline (`InspectorPanel.tsx`, `RigTreePanel.tsx`, `TimelinePanel.tsx`)**:
   - `InspectorPanel`: add mode-aware numeric `Z-Index` field in Transform section; add Rig-mode **Clip Mask** `<select>` listing `None` + `listValidClipTargets(rig.root, node.id)`.
   - `RigTreePanel`: render compact `z=+1` / `z=-1` pill when evaluated `(localTransform.zIndex ?? 0) !== 0`, and a subtle clip/mask icon (`Scissors` or `SquareDashed` from `lucide-react`) with `title={`Clipped by ${node.clipBy}`}` when `node.clipBy` is set.
   - `TimelinePanel`: verify `zIndex` track labels, numeric formatting, keyframe drag/retime, value editing, easing selector, and deletion work seamlessly.

### Phase 4: MonkeySee Demo Upgrades & Verification
1. Upgrade `characters/monkeysee/rig.vstudio.json` (`clipBy: "left_eye_sclera"` on `left_eye_pupil`, `left_eye_highlight_lg`, `left_eye_highlight_sm`; `clipBy: "right_eye_sclera"` on `right_eye_pupil`, `right_eye_highlight_lg`, `right_eye_highlight_sm`).
2. Upgrade `characters/monkeysee/animations/idle.anim.json` with subtle glancing `x`/`y` tracks on the left/right pupils and highlights so they glide smoothly inside the eye sclerae.
3. Upgrade `characters/monkeysee/animations/jump-cheer.anim.json` with a `tail_base` `zIndex` track (`t=0: 0`, `t=0.45: 1`, `t=1.15: 0`, `easing: "step"`) so the tail sweeps in front of the torso at the peak of the cheer and returns behind on landing.
4. Run full verification: `npm run typecheck`, `npm test`, `npm run build`, and `npx vstudio validate characters/ --strict` + `npx vstudio render` contact-sheet smoke checks.

## Complexity Tracking

No Constitution violations. Zero new dependencies, zero schema version bump, zero speculative abstractions.
