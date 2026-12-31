# Implementation Plan: Pinned IK & Pose Joint Locks

**Branch**: `008-pinned-ik-and-pose-locks` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

## Summary

Feature `008-pinned-ik-and-pose-locks` adds two tightly complementary character-posing capabilities to Vector Studio while staying 100% backward-compatible with `schemaVersion: "1.0"` and introducing **zero** new runtime dependencies:

1. **Pose Joint Translation Locks (`NodeConstraints.lockTranslate` + Smart Defaults)**:
   - Extends `NodeConstraints` on `GroupNode` with optional `lockTranslate?: boolean` and provides a pure, UI-independent helper `isNodeTranslateLocked(rig, nodeId)` in `src/core/ik.ts` that honors explicit `lockTranslate` booleans and otherwise protects nested non-slot `GroupNode`s (`head`, `torso`, limbs, feet, tail segments) while keeping `rig.root`, direct root children (`body_root`, `ground_shadow`), `slot: true` groups (`eyes`, `mouth`), and all `ShapeNode`s (`left_eye_pupil`, `right_eye_pupil`) freely translatable.
   - Enforced only at authoring/interaction time (`evaluateScene()` never strips or alters existing `x`/`y` overrides/keyframes). In Pose/Animation modes, Move (`V`) drags on translate-locked effectors smoothly route to IK target dragging; Move (`V`) drags on locked non-effector joints smoothly pivot/rotate around the joint's world pivot with a subtle non-blocking status pill; Inspector `X`/`Y` inputs are locked with a session-only **Unlock Translate** toggle (never mutating `rig.vstudio.json`). Rig mode remains fully unlocked and exposes a **Pose/Anim Translate Lock** (`Auto` / `Locked` / `Unlocked`) control.

2. **World-Space Pinned IK Targets (`solvePinnedIkAfterParentMove`) + CLI Parity + Upgraded Crouch Demos**:
   - Adds pure `getNodeWorldAngle`, `isLegIkChain`, and `solvePinnedIkAfterParentMove` in `src/core/ik.ts` so moving or rotating `body_root` (or any ancestor) re-solves every affected pinned `IkChain` via `solveTwoBoneIk`, optionally counter-rotates `effectorId` (`keepEffectorLevel: true`, handling mirrored parent matrices and clamping to `effectorId.constraints.rotation`) to keep feet flat on the floor, and commits clean FK overrides/keyframes (`body_root.x`/`y`, `upperId.rotation`, `lowerId.rotation`, optional `effectorId.rotation`) in a single Undo snapshot without touching `rig.vstudio.json`.
   - Adds transient `pinnedIkTargets` and `unlockedTranslateNodes` state to `useStudioStore`, a one-click **Pin Feet** toggle in `TopBar` / floating canvas bar, distinct emerald/cyan canvas pin badges (always visible when pinned even if `B` skeleton overlay is off), `Shift`-drag rigid translation with pin-target shifting, direct pinned-handle dragging that updates `targetWorld`, and per-chain **Pin / Unpin**, **Keep Flat**, and **Unpin All** controls in `InspectorPanel`.
   - Adds full `vstudio` CLI parity (`validate` `INVALID_TRANSLATE_LOCK`, `inspect` `lockTranslate` text & `--json` annotations, `patch --set-translate-lock <nodeId>=true|false|default`, and `patch --move-with-pins <nodeId>=<x>,<y> --pin-ik <chainId>[@<wx>,<wy>] [--keep-level] [--time <t>] [--easing <e>]`) and upgrades `characters/monkeysee/poses/crouch.pose.json`, `characters/monkey-main/poses/crouch.pose.json`, and `characters/monkey-main/animations/celebrate.anim.json` (`t = 0.28`) to true flat-footed knee-bending crouches.

## Technical Context

**Language/Version**: TypeScript 5.7.2 (strict mode, ESM) targeting Node.js 22+ and modern browsers  
**Primary Dependencies**: Existing stack only — `react` 19, `react-dom` 19, `lucide-react`, `zod` 3.24, `@resvg/resvg-js` (CLI PNG export). **Zero new runtime or dev dependencies.**  
**Storage**: Modular local JSON files on disk (`rig.vstudio.json`, `*.pose.json`, `*.anim.json`, `schemaVersion: "1.0"`); transient editor pin/unlock state kept strictly in React state (never serialized)  
**Testing**: Vitest 2.1.8 (`npm test` — unit tests in `tests/unit/`, CLI integration tests in `tests/integration/`) + `npm run typecheck` + `npm run build`  
**Target Platform**: Web browser (Vite + React 19 editor) and Node.js CLI (`vstudio` via `bin/vstudio.mjs` / `vite.cli.config.ts`)  
**Performance Goals**: Interactive 60 fps live canvas dragging with 2+ pinned IK chains (`solvePinnedIkAfterParentMove` runs analytical 2-bone trig in `< 0.1 ms` per pointer move); deterministic CLI execution  
**Constraints**: 100% backward-compatible with `schemaVersion: "1.0"`; zero regressions across all 199 existing tests; `rig.vstudio.json` must never be mutated by Pose/Animation posing or pinning; zero `NaN` or `-0` values written to JSON  
**Scale/Scope**: Single-repo modular TypeScript codebase spanning `src/core/`, `src/cli/`, `src/editor/`, `characters/`, and `tests/`

## Constitution Check

*GATE: Evaluated against Vector Studio Constitution v1.1.0 before implementation.*

| Principle | Status | Verification |
|---|---|---|
| **I. Agent-Native, Modular File-Based Source of Truth** | PASS | `constraints.lockTranslate` is a clean, optional semantic boolean on `GroupNode` in `rig.vstudio.json`. Pinned IK solves write standard, human-readable FK `rotation` and `x`/`y` overrides/keyframes into `.pose.json` / `.anim.json`. No opaque binary state or baked matrices. Full CLI parity via `vstudio validate`, `inspect`, and `patch`. |
| **II. Round-Trip Safety** | PASS | Pinned IK targets (`pinnedIkTargets`) and Pose/Animation translate unlock overrides (`unlockedTranslateNodes`) are strictly transient editor state and never written to JSON. Editing poses/animations with pinned IK or unlocking a joint never mutates `rig.vstudio.json`. `constraints.lockTranslate` uses `.passthrough()` Zod schemas and prunes empty `constraints: {}` cleanly. |
| **III. Hierarchical Groups & Pivots as First-Class Primitives** | PASS | Smart-default translate locking directly protects parent–child joint hierarchy integrity while allowing root movers, slots, and floating shapes to translate freely. Pinned IK operates directly on hierarchical `upperId -> lowerId -> effectorId` chains and their explicit pivots. |
| **IV. Character & Mascot North Star** | PASS | Directly solves the #1 posing pain point for 2D characters (accidental limb detachment) and enables 1-drag flat-footed knee-bending crouches, weight shifts, and grounded animation anticipation frames on MonkeySee and Monkey Main. |
| **V. Lean, Incremental Slices (YAGNI)** | PASS | Zero new dependencies, zero schema version bump, analytical 2-bone trig built directly on Feature 007's `solveTwoBoneIk`, and transient-only pin state (persistent IK/FK space-switching animation tracks explicitly deferred). |
| **VI. Deterministic Evaluation & Testability** | PASS | All lock resolution (`isNodeTranslateLocked`), world-angle math (`getNodeWorldAngle`), leg chain detection (`isLegIkChain`), pinned IK solving (`solvePinnedIkAfterParentMove`), tree mutation (`setNodeTranslateLock`), schema validation, and patch execution live in pure, UI-independent `src/core/` modules with unit & CLI integration tests. |

**Gate Result**: ALL 6 PRINCIPLES PASS. No constitution violations or amendments required.

## Project Structure

### Documentation (this feature)

```text
specs/008-pinned-ik-and-pose-locks/
├── spec.md                      # Feature specification & clarifications
├── plan.md                      # This file (/speckit-plan output)
├── data-model.md                # Exact TS + Zod contracts, CLI flags/exit codes, store state
├── checklists/
│   └── requirements.md          # Verification checklist (FR-001..FR-010, edge cases, constitution)
└── tasks.md                     # Task breakdown (/speckit-tasks output — next phase)
```

### Source Code & Assets to Update

```text
src/
├── core/
│   ├── types.ts                 # Extend NodeConstraints with optional `lockTranslate?: boolean`
│   ├── schema.ts                # Validate `constraints.lockTranslate` boolean; emit clear path/message for INVALID_TRANSLATE_LOCK
│   ├── ik.ts                    # Add `PinnedIkTarget`, `PinnedIkSolveEntry`, `PinnedIkSkippedEntry`, `SolvePinnedIkResult`, `isNodeTranslateLocked`, `getNodeWorldAngle`, `isLegIkChain`, `solvePinnedIkAfterParentMove`
│   ├── tree.ts                  # Add `setNodeTranslateLock(root, nodeId, lockTranslate: boolean | null | undefined)`
│   ├── inspect.ts               # Preserve `constraints.lockTranslate` in `NodeTreeSummary` & `NodeInspectionDetail`
│   └── patch.ts                 # Add `set-translate-lock` RigPatchOp; add `move-with-pins` PosePatchOp & AnimationPatchOp
├── cli/
│   ├── types.ts                 # Add `"INVALID_TRANSLATE_LOCK"` to `DiagnosticCode`
│   ├── args.ts                  # Parse `--set-translate-lock`, `--move-with-pins`, `--pin-ik`, `--keep-level`; update patch help text
│   └── commands/
│       ├── validate.ts          # Classify non-boolean `constraints.lockTranslate` schema issue as `INVALID_TRANSLATE_LOCK`
│       ├── inspect.ts           # Render explicit `lockTranslate=true|false` in compact tree & node detail text output
│       └── patch.ts             # Wire `--set-translate-lock` (rig-only) & `--move-with-pins` + `--pin-ik` + `--keep-level` (pose/anim) with strict exit codes (0/1/2)
├── editor/
│   ├── state/
│   │   └── useStudioStore.ts    # Add transient `pinnedIkTargets`, `unlockedTranslateNodes`, `pinIkChain`, `unpinIkChain`, `togglePinFeet`, `setPinKeepLevel`, `unpinAllIk`, `updatePinnedTargetWorld`, `shiftPinnedTargets`, `toggleNodeTranslateUnlock`, `setNodeTranslateLockAction`, pinned-IK-aware `updateActiveTransform` / `applyIkSolve`, and auto-cleanup on character/file/mode/rig-reload changes
│   └── components/
│       ├── TopBar.tsx           # Add one-click "Pin Feet" toggle button (visible in Pose/Animation when rig has enabled leg IK chains)
│       ├── CanvasViewport.tsx   # Route Move (V) drags on locked effectors -> IK drag, locked non-effectors -> pivot rotate + subtle status pill; re-solve pinned IK during ancestor drags (`Shift` = rigid move + shift pin targets on pointer-up); update pinned `targetWorld` on direct handle drag; render emerald/cyan pinned badges even when `B` skeleton overlay is off
│       └── InspectorPanel.tsx   # Pose/Anim: disable X/Y on locked nodes + Unlock Translate toggle; add IK Pins section (Pin/Unpin, Keep Flat, Unpin All); Rig mode: add Pose/Anim Translate Lock (Auto / Locked / Unlocked) control
├── App.tsx                      # Thread new store props/callbacks to TopBar, CanvasViewport, and InspectorPanel
└── styles.css                   # Styling for Pin Feet active state, canvas pin badges, locked-joint status pill, and Inspector pin/lock controls

characters/
├── monkeysee/
│   └── poses/
│       └── crouch.pose.json     # Regenerate via `vstudio patch --move-with-pins ... --pin-ik left_leg_ik --pin-ik right_leg_ik --keep-level`
└── monkey-main/
    ├── poses/
    │   └── crouch.pose.json     # Regenerate via `vstudio patch --move-with-pins ... --pin-ik left_leg_ik --pin-ik right_leg_ik --keep-level`
    └── animations/
        └── celebrate.anim.json  # Upgrade crouch anticipation keyframe at t=0.28 via `--move-with-pins ... --keep-level --time 0.28 --easing easeInOut`

tests/
├── unit/
│   ├── ik.test.ts               # Unit tests for `isNodeTranslateLocked`, `getNodeWorldAngle`, `isLegIkChain`, `solvePinnedIkAfterParentMove` (accuracy < 1e-3, keepEffectorLevel, mirrored parent, over-extension, effector clamp, disabled/missing chain skip, non-ancestor non-interference)
│   ├── tree.test.ts             # Unit tests for `setNodeTranslateLock` (true, false, null/undefined pruning empty constraints, shape/missing rejection)
│   ├── schema.test.ts           # Unit tests for valid/invalid `constraints.lockTranslate`
│   ├── inspect.test.ts          # Unit tests for `constraints.lockTranslate` in `inspectRig` & `inspectNode`
│   ├── patch.test.ts            # Unit tests for `set-translate-lock` and `move-with-pins` (pose & animation, explicit `@wx,wy`, `--keep-level`, errors)
│   └── cliArgs.test.ts          # Unit tests for `--set-translate-lock`, `--move-with-pins`, `--pin-ik`, `--keep-level` arg parsing & usage errors
└── integration/
    ├── cliValidate.test.ts      # Integration test for `INVALID_TRANSLATE_LOCK` (exit 1) & `characters/ --strict` (0 errors, 0 warnings)
    ├── cliInspect.test.ts       # Integration test for `lockTranslate=true|false` text & `--json` output
    └── cliPatch.test.ts         # Integration tests for `--set-translate-lock`, `--move-with-pins` + `--pin-ik` + `--keep-level` (pose & anim, `--dry-run`, `--json`, exit codes 0/1/2)
```

**Structure Decision**: Single-project layered layout (`src/core/` pure domain logic → `src/cli/` Node CLI → `src/editor/` React web editor) matching all previous Vector Studio features (001–007). No new packages, build targets, or external dependencies are introduced.

## Implementation Phases

### Phase 1: Pure Core Math, Schema, Tree, Inspect & Patch (`src/core/`)
1. **`src/core/types.ts`**: Add `lockTranslate?: boolean` to `NodeConstraints`.
2. **`src/core/schema.ts`**: Add `lockTranslate: z.boolean().optional()` to `NodeConstraintsSchema` (with a custom Zod message containing `"lockTranslate must be a boolean"` so `validate.ts` classifies it cleanly as `INVALID_TRANSLATE_LOCK`). Verify `evaluateScene()` remains completely untouched for `x`/`y` evaluation.
3. **`src/core/tree.ts`**: Implement `setNodeTranslateLock(root, nodeId, lockTranslate)` mirroring `setNodeRotationConstraint` (group-only, prunes empty `constraints: {}` when cleared).
4. **`src/core/ik.ts`**: Implement:
   - `isNodeTranslateLocked(rig, nodeId)`
   - `getNodeWorldAngle(worldMatrix)`
   - `isLegIkChain(chain)`
   - `solvePinnedIkAfterParentMove(rig, evaluatedAfterMove, pinnedTargets, movedNodeIds?)` (top-down hierarchy order, `solveTwoBoneIk` reuse, mirrored-matrix-aware `keepEffectorLevel` counter-rotation with `clampRotationToConstraint`, `round4` without `-0`, graceful `skipped` reporting).
5. **`src/core/inspect.ts`**: Ensure `constraints` (including `lockTranslate`) flows through `inspectRig` and `inspectNode` unchanged.
6. **`src/core/patch.ts`**:
   - Add `{ kind: "set-translate-lock"; nodeId: string; lockTranslate: boolean | null }` to `RigPatchOp` and handle in `applyRigPatches`.
   - Add `{ kind: "move-with-pins"; rig: RigDocument; nodeId: string; target: Point2D; pins: MoveWithPinsTargetSpec[]; keepLevel: boolean }` to `PosePatchOp` (and animation variant with `time: number; easing?: EasingType` to `AnimationPatchOp`), capturing pre-move `targetWorld` / `initialEffectorWorldAngle` unless overridden by explicit `@wx,wy`, applying `<nodeId>.x`/`y`, re-evaluating, running `solvePinnedIkAfterParentMove`, and writing clean FK overrides/keyframes atomically.

### Phase 2: CLI Support (`src/cli/`)
1. **`src/cli/types.ts`**: Add `"INVALID_TRANSLATE_LOCK"` to `DiagnosticCode`.
2. **`src/cli/commands/validate.ts`**: Map `constraints.lockTranslate` schema issues in `classifySchemaIssue()` to `"INVALID_TRANSLATE_LOCK"`.
3. **`src/cli/commands/inspect.ts`**: Annotate explicit `lockTranslate=true` / `lockTranslate=false` in `formatTreeLines` (alongside `rot=[min,max]`) and in single-node text output.
4. **`src/cli/args.ts` & `src/cli/commands/patch.ts`**:
   - Parse `--set-translate-lock <nodeId>=true|false|default` (repeatable, rig-only).
   - Parse `--move-with-pins <nodeId>=<x>,<y>`, `--pin-ik <chainId>[@<wx>,<wy>]` (repeatable), and `--keep-level` (boolean flag), combining with `--time` / `--easing` and validating all cross-flag rules (exit `2` on usage errors, exit `1` on domain errors such as missing/disabled chain or unknown node).

### Phase 3: Web Editor (`src/editor/`, `src/App.tsx`, `src/styles.css`)
1. **`src/editor/state/useStudioStore.ts`**:
   - Add transient `pinnedIkTargets: Record<string, PinnedIkTarget>` and `unlockedTranslateNodes: Set<string>` (both excluded from JSON serialization; cleared on character switch, pose/animation file switch, Rig-mode switch, and pruned when a rig hot-reload removes or disables a chain).
   - Add pin actions (`pinIkChain`, `unpinIkChain`, `togglePinFeet`, `setPinKeepLevel`, `unpinAllIk`, `updatePinnedTargetWorld`, `shiftPinnedTargets`) and lock actions (`toggleNodeTranslateUnlock`, `setNodeTranslateLockAction`).
   - Update Pose/Animation transform commit path so moving/rotating an ancestor with active pins (when `suspendPins` is false) runs `solvePinnedIkAfterParentMove` and commits the parent transform + all solved FK rotations in a **single** Undo snapshot without modifying `rig.vstudio.json`.
   - Update `applyIkSolve` so dragging a pinned chain's own handle updates `pinnedIkTargets[chainId].targetWorld` to `solved.effectorWorld` and preserves `keepEffectorLevel` counter-rotation if enabled.
2. **`src/editor/components/CanvasViewport.tsx`**:
   - In Pose/Animation mode with Move (`V`): check `isNodeTranslateLocked(rig, nodeId) && !unlockedTranslateNodes.has(nodeId)`. If locked and `nodeId` is the `effectorId` of an enabled `IkChain`, start IK drag for that chain; otherwise start pivot-rotation drag around the node's world pivot and display the subtle non-blocking `"Joint locked to pivot — unlock in Inspector to move"` pill.
   - During ancestor Move (`V`) drag with active pins: if `e.shiftKey` is held, suspend pinned IK re-solving and on pointer-up call `shiftPinnedTargets` by `(deltaWorldX, deltaWorldY)`.
   - Render bright emerald/cyan thumbtack pin badges at `pin.targetWorld` for every entry in `pinnedIkTargets`, visible whenever any chain is pinned (even if `showSkeleton` / `B` is off).
3. **`src/editor/components/TopBar.tsx` & `InspectorPanel.tsx`**:
   - Add one-click **Pin Feet** toggle button in `TopBar` (and/or canvas toolbar) when in Pose/Animation mode and `rig.ikChains` has enabled leg chains (`isLegIkChain`).
   - In `InspectorPanel`: disable `X`/`Y` inputs on locked nodes in Pose/Animation mode with an adjacent **Unlock Translate** / **Lock Translate** toggle; add an **IK Pins** section with per-chain **Pin / Unpin** (disabled with tooltip for disabled chains), **Keep Flat** checkbox, and **Unpin All** button; in Rig mode, add **Pose/Anim Translate Lock** (`Auto` / `Locked` / `Unlocked`) on `GroupNode`s.

### Phase 4: Character Crouch Upgrades & Verification
1. Upgrade `characters/monkeysee/poses/crouch.pose.json`, `characters/monkey-main/poses/crouch.pose.json`, and `characters/monkey-main/animations/celebrate.anim.json` (`t = 0.28`) using the new `vstudio patch --move-with-pins ... --pin-ik left_leg_ik --pin-ik right_leg_ik --keep-level` CLI command.
2. Add comprehensive unit and CLI integration tests across `tests/unit/` and `tests/integration/`.
3. Run `npm run typecheck`, `npm test`, `npm run build`, and `npm run vstudio -- validate characters/ --strict`, plus visual verification of rendered crouch SVGs/PNGs.

## Complexity Tracking

No Constitution violations — no complexity waivers required.
