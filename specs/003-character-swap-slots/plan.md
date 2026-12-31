# Implementation Plan: Character Swap Slots (Drawing Substitutions)

**Branch**: `003-character-swap-slots` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

## Summary

Add **Character Swap Slots (Drawing Substitutions)** across Vector Studio's pure core engine, `vstudio` CLI, local web editor, and both bundled mascots (`starter-mascot` and `monkeysee`) while remaining **100% backward-compatible with `schemaVersion: "1.0"`** and introducing **zero new runtime dependencies**.

Any `GroupNode` in `rig.vstudio.json` can opt in as a swap slot via `slot?: boolean` and `activeVariant?: string`, where each direct child (`GroupNode` or `ShapeNode`) is a mutually exclusive variant identified by its globally unique semantic `id`. Poses (`.pose.json`) override active variants via `nodes[slotId].variant`, and animations (`.anim.json`) keyframe them via discriminated `"property": "variant"` tracks evaluated with discrete **step/hold** semantics. All renderers (web canvas, SVG export, headless PNG/contact-sheet CLI) consume `evaluateScene()` so inactive variant subtrees evaluate with `effectiveVisible: false`, are excluded from `drawOrder`, and never render, receive hit-tests, or draw pivot crosshairs.

## Technical Context

**Language/Version**: TypeScript 5.7.2 (strict mode, ESM), Node.js 22+
**Primary Dependencies**: Existing stack only — `zod` ^3.24.1, `react` ^19.0.0, `react-dom` ^19.0.0, `lucide-react` ^0.469.0, `@resvg/resvg-js` ^2.6.2 (**zero new runtime or dev dependencies**)
**Storage**: Local JSON project files on disk (`characters/<name>/rig.vstudio.json`, `poses/*.pose.json`, `animations/*.anim.json`)
**Testing**: Vitest 2.1.8 (`npm test`), TypeScript typechecking (`npm run typecheck`), Vite builds (`npm run build`)
**Target Platform**: Local browser web editor (Vite 6) + headless Node.js CLI (`vstudio`)
**Project Type**: Single TypeScript repository (`src/core/` pure library, `src/cli/` Node CLI, `src/editor/` React web UI)
**Performance Goals**: Pure O(N) single-pass scene evaluation (<1ms per frame for typical 50–200 node character rigs); end-to-end agent CLI workflow (`inspect` → `patch` → `validate --strict` → `render --contact-sheet`) completing in <3s
**Constraints**:
- Zero breaking changes to `schemaVersion: "1.0"` rigs, poses, or animations
- Zero new runtime dependencies
- Round-trip preservation of unknown passthrough JSON metadata fields and 2-space deterministic formatting
- Pose and Animation edits MUST NEVER mutate `rig.vstudio.json`
**Scale/Scope**: Core schema/evaluation/tree/inspect/patch modules, 4 CLI subcommands, 4 editor UI components + studio store, 2 bundled character rigs + 2 showcase animations, unit + integration tests

## Constitution Check

*GATE: Checked against Vector Studio Constitution v1.1.0 (Ratified 2026-12-30).*

| Principle / Constraint | Status | Verification |
|---|---|---|
| **I. Agent-Native, Modular File-Based Source of Truth** | PASS | Swap slots live directly in `rig.vstudio.json` (`slot`, `activeVariant`), overrides in `*.pose.json` (`nodes[id].variant`), and expression timelines in `*.anim.json` (`property: "variant"`). Semantic IDs (`eyes_neutral`, `mouth_open`, etc.) are preserved; no opaque binary state or baked matrices. |
| **II. Round-Trip Safety** | PASS | All Zod schemas retain `.passthrough()` so custom metadata survives round-trip saves and `vstudio patch`. Pose/Animation variant switching only writes to the active `.pose.json` / `.anim.json` and never touches `rig.vstudio.json`. External disk edits hot-reload cleanly. |
| **III. Hierarchical Groups & Pivots as First-Class Primitives** | PASS | Swap slots are standard `GroupNode`s—no parallel container type. A slot's `pivot` and `transform` propagate identically to whichever variant child is active, and variant children may themselves be groups with nested pivots or nested swap slots. |
| **IV. Character & Mascot North Star** | PASS | Directly fulfills the Constitution's stated North Star ("future support for swappable parts (expressions, mouths, hands)") and ships working `eyes` + `mouth` slots on both Pip the Bot and MonkeySee. |
| **V. Lean, Incremental Slices (YAGNI)** | PASS | Strictly discrete step/hold substitutions using existing `GroupNode` containers; explicitly excludes cross-fades, vector morphing, additive multi-variant blending, and new dependencies. |
| **VI. Deterministic Evaluation & Testability** | PASS | Variant resolution, discrete step/hold track evaluation, tree mutation invariants, validation, inspection, and patching all live in pure, UI-independent `src/core/` modules with automated Vitest unit + integration tests shared identically by the web editor and `vstudio` CLI. |
| **Technical Constraints (Schema & Interop)** | PASS | Strictly additive `schemaVersion: "1.0"` fields; standalone SVG export (`exportFrameToSvg`) and PNG/contact-sheet renders exclude inactive variants identically. |
| **Development Workflow** | PASS | Spec (`spec.md`) → Plan (`plan.md`, `data-model.md`) → Checklist (`checklists/requirements.md`) → Tasks (`tasks.md`) → Implementation. |

**Gate Result**: ALL PASS — zero constitution violations; Complexity Tracking table not required.

## Project Structure

### Documentation (this feature)

```text
specs/003-character-swap-slots/
├── spec.md                      # Feature specification & clarifications
├── plan.md                      # This file (/speckit-plan output)
├── data-model.md                # Exact TypeScript, Zod, CLI JSON, & character contracts
├── checklists/
│   └── requirements.md          # FR-001–FR-016, edge cases, backward-compat, & Constitution checklist
└── tasks.md                     # Phase 2 output (/speckit-tasks — created next)
```

### Source Code — Exact Files to Touch

```text
src/
├── core/
│   ├── types.ts                 # GroupNode.slot/activeVariant, PoseNodeOverride, NumericAnimationTrack | VariantAnimationTrack, EvaluationWarning codes, EvaluatedNode.resolvedVariant
│   ├── schema.ts                # GroupNodeSchema slot fields, RigDocumentSchema.superRefine activeVariant checks, PoseNodeOverrideSchema, discriminated AnimationTrackSchema
│   ├── evaluate.ts              # resolveSlotVariant(), discrete step/hold evaluateVariantTrack(), evaluateScene() precedence + fallback warnings + inactive subtree suppression
│   ├── serialize.ts             # prunePoseDocument() keeps variant-only entries; pruneAnimationDocument() strips easing from variant tracks & sorts/prunes empty tracks
│   ├── tree.ts                  # Pure slot mutation helpers (deleteNode/reparentNode auto-repair activeVariant; setGroupSlot helper)
│   ├── inspect.ts               # NodeTreeSummary & NodeInspectionDetail slot/activeVariant/variants; PoseInspectionSummary variant overrides; AnimationInspectionSummary variant tracks
│   └── patch.ts                 # RigPatchOp/PosePatchOp set-variant; AnimationPatchOp set-keyframe/delete-keyframe for property: "variant" (reject non-step easing, omit easing on save)
│
├── cli/
│   ├── types.ts                 # DiagnosticCode += "EMPTY_SLOT" | "INVALID_SLOT_TARGET" | "ORPHANED_VARIANT"
│   ├── args.ts                  # RawPatchOp += set-variant; parsePatchArgs() parses --set-variant <nodeId>=<variantId>
│   ├── index.ts                 # Update SUBCOMMAND_HELP for validate, inspect, patch (document --set-variant & prop=variant)
│   └── commands/
│       ├── validate.ts          # Emit EMPTY_SLOT on rig slots with 0 children; INVALID_SLOT_TARGET & ORPHANED_VARIANT on poses & animations (promoted under --strict)
│       ├── inspect.ts           # Human formatters: [slot: active=<id> | variants: ...] / [slot: empty], pose variant overrides, animation variant tracks
│       └── patch.ts             # Wire --set-variant on rigs (atomic validation) & poses (rig cross-check + --strict); wire prop=variant in --set-keyframe/--delete-keyframe
│
├── editor/
│   ├── state/
│   │   └── useStudioStore.ts    # Mode-aware setSlotVariant(), clearPoseVariant(), toggleGroupSlot(), SelectedKeyframe supporting AnimationProperty, upsertVariantKeyframe(), setVariantKeyframeValue(), Rig-mode delete/reparent activeVariant repair, warning key deduplication by code
│   └── components/
│       ├── RigTreePanel.tsx     # Slot badge + active variant pill, dimmed inactive variant rows, quick-activate button on variant children
│       ├── InspectorPanel.tsx   # Mode-aware Active Variant dropdown, Pose reset-to-default button, Animation keyframe indicator, Rig-mode Swap Slot toggle
│       ├── TimelinePanel.tsx    # Render nodeId · variant tracks with distinct diamond keyframes, variant tooltips, and selected-keyframe variant dropdown + "Step (hold)" indicator
│       └── StatusBanner.tsx     # Display INVALID_SLOT_TARGET & ORPHANED_VARIANT warnings with distinct labels and collision-free dismiss keys
│
├── App.tsx                      # Pass new store callbacks & rig/evaluation props to RigTreePanel, InspectorPanel, TimelinePanel
└── styles.css                   # Styling for slot badges, active variant pills, dimmed inactive rows, quick-activate button, and distinct variant keyframe diamonds

characters/
├── starter-mascot/
│   ├── rig.vstudio.json         # Add eyes (eyes_neutral, eyes_happy, eyes_blink, eyes_wide) & mouth (mouth_smile, mouth_open, mouth_o) swap slots
│   └── animations/
│       └── wave.anim.json       # Add eyes & mouth variant tracks (blinking & happy smile during wave)
└── monkeysee/
    ├── rig.vstudio.json         # Add eyes (eyes_neutral, eyes_blink, eyes_happy) & mouth (mouth_smile, mouth_open, mouth_excited) swap slots
    └── animations/
        └── jump-cheer.anim.json # Add eyes & mouth variant tracks (excited grin & happy eyes at jump apex)

tests/
├── unit/
│   ├── schema.test.ts           # Swap slot valid/invalid activeVariant, non-slot activeVariant, PoseNodeOverride.variant, discriminated AnimationTrackSchema
│   ├── evaluate.test.ts         # Precedence (anim > pose > rig > first child), step/hold boundaries, nested slots, visible:false active variant, orphaned/invalid warnings
│   ├── tree.test.ts             # deleteNode/reparentNode activeVariant auto-repair, reparent into empty vs non-empty slot, toggle slot
│   ├── inspect.test.ts          # inspectRig/inspectNode/inspectPose/inspectAnimation slot & variant summaries
│   ├── patch.test.ts            # applyRigPatches/applyPosePatches set-variant; applyAnimationPatches prop=variant & easing rejection
│   ├── svgExport.test.ts        # Inactive variants omitted from SVG & --show-pivots overlay
│   └── cliArgs.test.ts          # parsePatchArgs --set-variant parsing & error cases
└── integration/
    ├── cliValidate.test.ts      # EMPTY_SLOT, INVALID_SLOT_TARGET, ORPHANED_VARIANT (default vs --strict), upgraded bundled characters
    ├── cliInspect.test.ts       # [slot: active=... | variants: ...] human + JSON output on starter-mascot & monkeysee
    ├── cliPatch.test.ts         # --set-variant on rig/pose, --set-keyframe/--delete-keyframe prop=variant on anim, --dry-run & --strict
    ├── cliRender.test.ts        # Single frame & contact-sheet variant switching, --show-pivots omits inactive variant sub-groups
    └── cliWorkflow.test.ts      # End-to-end inspect → patch (prop=variant) → validate --strict → render --contact-sheet
```

**Note on `src/core/svgExport.ts` and `src/editor/components/CanvasViewport.tsx`**:
Both already gate rendering and pivot overlays strictly on `evaluated.effectiveVisible` (and `evaluated.drawOrder` for pivots). Once `evaluateScene()` sets `effectiveVisible: false` for inactive variant subtrees and excludes them from `drawOrder`, SVG export, PNG rendering, `--show-pivots`, and canvas hit-testing all work automatically without duplicating slot logic. We will verify this explicitly with unit and integration tests.

## Architecture & Implementation Phases

### Phase 1: Pure Core Data Model, Schema & Scene Evaluation (`src/core/`)
1. **Types (`src/core/types.ts`)**:
   - Extend `GroupNode` with `slot?: boolean` and `activeVariant?: string`.
   - Introduce `PoseNodeOverride = PartialTransform2D & { variant?: string }` and update `PoseDocument.nodes`.
   - Split `AnimationTrack` into a discriminated union `NumericAnimationTrack | VariantAnimationTrack` with `AnimationProperty = TransformProperty | "variant"`.
   - Extend `EvaluatedNode` with `resolvedVariant?: string` (populated on `slot: true` groups).
   - Extend `EvaluationWarning` with `code: "ORPHANED_NODE" | "INVALID_SLOT_TARGET" | "ORPHANED_VARIANT"` and optional `variantId?: string`.
2. **Schema (`src/core/schema.ts`)**:
   - Add `slot: z.boolean().optional()` and `activeVariant: z.string().min(1).optional()` to `GroupNodeSchema`.
   - In `RigDocumentSchema.superRefine`: validate that `activeVariant` is forbidden when `node.slot !== true`, and when `node.slot === true` and `activeVariant !== undefined`, `activeVariant` MUST match a direct child's `id`.
   - Replace `PoseDocumentSchema.nodes` value schema with `PoseNodeOverrideSchema` (passthrough `PartialTransform2D` + `variant?: string`).
   - Replace `AnimationTrackSchema` with `z.discriminatedUnion("property", [NumericAnimationTrackSchema_x..opacity, VariantAnimationTrackSchema])` (or equivalent Zod discriminated union across the 6 numeric properties + `"variant"` so strict numeric vs string keyframe validation is enforced while retaining `.passthrough()`).
3. **Evaluation (`src/core/evaluate.ts`)**:
   - Add `evaluateVariantTrack(track: VariantAnimationTrack, time: number): string | undefined` implementing discrete step/hold (`t < first.time` → `first.value`; otherwise last keyframe with `time <= t`; ignores any `easing`).
   - Keep `evaluateTrack()` overloaded or narrowed for numeric tracks, and export `evaluateVariantTrack()`.
   - In `evaluateScene()`:
     - Index rig nodes by ID (node map) to check `node.type === "group" && node.slot === true` and direct child ID sets.
     - Collect variant overrides from `pose` then `animation` (animation wins over pose); validate target is a slot (else emit `INVALID_SLOT_TARGET`) and variant ID is a direct child (else emit `ORPHANED_VARIANT` and fall back to rig default).
     - During tree walk: for `slot: true` groups, compute `resolvedVariant = overrideVariant ?? node.activeVariant ?? node.children[0]?.id`. Only push visible / active-branch nodes into `drawOrder` (inactive variant children and their entire descendants are still recorded in `nodes` map with `effectiveVisible: false` so Inspector can inspect them when selected in Rig Tree, while being excluded from `drawOrder`, SVG export, pivot overlays, and canvas hit-testing).
4. **Serialization & Tree Helpers (`src/core/serialize.ts`, `src/core/tree.ts`)**:
   - Update `prunePoseDocument()` to use `PoseNodeOverride` (retains `{ variant: "..." }` entries).
   - Update `pruneAnimationDocument()` to sort both numeric and variant tracks and omit `easing` on saved `VariantKeyframe`s while preserving unknown passthrough fields.
   - Update `deleteNode()` and `reparentNode()` in `src/core/tree.ts` to maintain `activeVariant` invariants automatically (FR-014): removing the active child from a slot selects `remaining[Math.min(removedIndex, remaining.length - 1)]?.id` (or `undefined` when empty); reparenting into an empty slot sets `activeVariant` to the moved child's `id`. Add `setGroupSlot(root, nodeId, enabled)` helper.
5. **Core Inspection & Patching (`src/core/inspect.ts`, `src/core/patch.ts`)**:
   - Extend `inspectRig()`, `inspectNode()`, `inspectPose()`, `inspectAnimation()` with slot/variant metadata.
   - Extend `applyRigPatches()`, `applyPosePatches()`, and `applyAnimationPatches()` with `set-variant` and `property: "variant"` keyframe operations.

### Phase 2: `vstudio` CLI Extensions (`src/cli/`)
1. **`src/cli/types.ts` & `src/cli/args.ts` & `src/cli/index.ts`**:
   - Add `EMPTY_SLOT`, `INVALID_SLOT_TARGET`, `ORPHANED_VARIANT` to `DiagnosticCode`.
   - Add `--set-variant <nodeId>=<variantId>` (repeatable) to `parsePatchArgs()`.
   - Update `SUBCOMMAND_HELP` text.
2. **`src/cli/commands/validate.ts`**:
   - Cache a `Map<string, RigNode>` alongside `nodeIds` per rig.
   - On rigs: walk tree and emit `EMPTY_SLOT` warnings for `slot: true` groups with `children.length === 0`.
   - On poses and animations: check every `variant` override / `variant` track against the resolved rig; emit `INVALID_SLOT_TARGET` if target node exists but is not a `slot: true` group, and `ORPHANED_VARIANT` if a variant ID is not a direct child of that slot (warnings by default, exit `1` under `--strict`).
3. **`src/cli/commands/inspect.ts`**:
   - Append `[slot: active=<id> | variants: <id1>, <id2>, ...]` or `[slot: empty]` in `formatTreeLines()`.
   - Show slot fields in `formatHumanNode()`, `variant=<id>` in `formatHumanPose()`, and variant sequence/count in `formatHumanAnimation()`.
4. **`src/cli/commands/patch.ts`**:
   - Wire `--set-variant` to `RigPatchOp` (atomic validation, exit `1` on non-slot or invalid child) and `PosePatchOp` (rig cross-check emits `ORPHANED_NODE` / `INVALID_SLOT_TARGET` / `ORPHANED_VARIANT` warnings, failing under `--strict`).
   - Wire `prop=variant` in `--set-keyframe` (string `value`, reject non-`step` easing with exit `1`, omit `easing` on save) and `--delete-keyframe`, plus rig cross-check warnings (`INVALID_SLOT_TARGET`, `ORPHANED_VARIANT`).

### Phase 3: Local Web Editor UI (`src/editor/`, `src/App.tsx`, `src/styles.css`)
1. **Store (`src/editor/state/useStudioStore.ts`)**:
   - Add `setSlotVariant(slotId, variantId)` (mode-aware: Rig writes `node.activeVariant`; Pose writes `pose.nodes[slotId].variant`; Animation upserts a `variant` keyframe at `currentTime` with no `easing`).
   - Add `clearPoseVariant(slotId)` (removes `variant` from `pose.nodes[slotId]` and prunes if empty).
   - Add `toggleGroupSlot(nodeId, enabled)` (Rig mode only, uses `setGroupSlot()`).
   - Generalize `SelectedKeyframe.property` to `AnimationProperty`, and support retiming, deleting, and changing variant values on `variant` keyframes.
   - Update warning dismissal keys to include `w.code` and `w.variantId`.
2. **Rig Tree (`src/editor/components/RigTreePanel.tsx`)**:
   - Show `Slot` badge + resolved active variant pill on `slot: true` groups.
   - Dim inactive direct children of a swap slot (`is-inactive-variant`) and add a quick-activate button on each variant child row that calls `onSetSlotVariant(parent.id, child.id)`.
3. **Inspector (`src/editor/components/InspectorPanel.tsx`)**:
   - Add a **Swap Slot** section when a `GroupNode` is selected:
     - In Rig mode: toggle `Swap Slot` on/off.
     - Whenever `node.slot === true`: render mode-aware **Active Variant** `<select>` populated with `node.children` (`${child.name} (${child.id})`), plus Pose "Reset to rig default" button when overridden, and Animation keyframe indicator/button at `currentTime`.
4. **Timeline (`src/editor/components/TimelinePanel.tsx`)**:
   - Render `nodeId · variant` rows with visually distinct emerald/teal diamond keyframes (`kf-diamond--variant`) whose `title` tooltip shows `variant @ t=Xs`.
   - When a `variant` keyframe is selected, render a variant `<select>` dropdown (resolved from `rig` slot children, with fallback text option if orphaned), time input, delete button, and a static `Step (hold)` badge instead of the numeric easing `<select>`.
5. **Status Banner (`src/editor/components/StatusBanner.tsx`)**:
   - Render human-readable titles for `ORPHANED_NODE`, `INVALID_SLOT_TARGET`, and `ORPHANED_VARIANT` with unique dismiss keys.

### Phase 4: Bundled Character Upgrades & Verification (`characters/`, `tests/`)
1. **Pip the Bot (`characters/starter-mascot/`)**:
   - Upgrade `rig.vstudio.json` with `eyes` and `mouth` swap slots (preserving existing `left_eye`, `right_eye`, `mouth_smile` node IDs inside the default variants).
   - Upgrade `animations/wave.anim.json` with expressive `eyes` and `mouth` variant tracks.
2. **MonkeySee (`characters/monkeysee/`)**:
   - Upgrade `rig.vstudio.json` with `eyes` and `mouth` swap slots (preserving existing `left_eye`, `right_eye`, `head_smile` node IDs inside the default variants).
   - Upgrade `animations/jump-cheer.anim.json` with expressive `eyes` and `mouth` variant tracks.
3. **Automated Verification**:
   - Add comprehensive unit tests (`tests/unit/`) and integration tests (`tests/integration/`).
   - Run `npm run typecheck`, `npm test`, `npm run build`, and `npm run vstudio -- validate characters/ --strict`.

## Complexity Tracking

No Constitution violations — no justifications required.
