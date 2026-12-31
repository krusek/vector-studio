---
description: "Implementation task breakdown for Feature 008: Pinned IK & Pose Joint Locks"
---

# Tasks: Pinned IK & Pose Joint Locks (`008-pinned-ik-and-pose-locks`)

**Input**: Design documents in `specs/008-pinned-ik-and-pose-locks/`
**Prerequisites**: `spec.md`, `plan.md`, `data-model.md`, `checklists/requirements.md`

**Organization**: Tasks are phased cleanly for incremental delivery and parallel execution across `src/core/`, `src/cli/`, `characters/`, `src/editor/`, and `tests/`, with `[US1]`–`[US4]` story traceability tags.

## Format: `[ID] [P?] [Story?] Description`

- **[P]**: Can run in parallel (different files, no unresolved dependencies)
- **[Story]**: User story mapping (`[US1]` Pose Joint Translation Locks, `[US2]` Pinned IK Targets & 1-Drag Crouch Math, `[US3]` Visual Editor Pin Controls & Indicators, `[US4]` CLI Support & Upgraded Crouch Demos)
- All file paths are repository-relative

---

## Phase 1: Core Types, Schema, Tree, IK Math & Patch (`src/core/`)

**Purpose**: Pure, UI-independent domain contracts, validation, tree mutations, pinned IK math, and patch operations (FR-001–FR-005, FR-007 core; Constitution Principles I, II, III, VI).

**⚠️ CRITICAL**: Complete Phase 1 before starting CLI wiring (Phase 2), Character Crouch Upgrades (Phase 3), or Visual Editor UI (Phase 4).

- [x] T001 [US1] Extend `NodeConstraints` in `src/core/types.ts` with optional `lockTranslate?: boolean` and JSDoc documenting Pose/Animation-only authoring semantics (`schemaVersion: "1.0"` backward-compatible).
- [x] T002 [P] [US1] Update `NodeConstraintsSchema` in `src/core/schema.ts` to validate optional `lockTranslate: z.boolean({ invalid_type_error: "constraints.lockTranslate must be a boolean" }).optional()` while keeping `.passthrough()` and leaving `src/core/evaluate.ts` unmodified for runtime `x`/`y` evaluation.
- [x] T003 [P] [US1] Implement `setNodeTranslateLock(root: GroupNode, nodeId: string, lockTranslate: boolean | null | undefined): TreeMutationResult` in `src/core/tree.ts`, mirroring `setNodeRotationConstraint` (group-only, rejects missing nodes and `ShapeNode`s, removes `lockTranslate` and prunes empty `constraints: {}` when `null`/`undefined`).
- [x] T004 [US1] Implement `isNodeTranslateLocked(rig: RigDocument, nodeId: string): boolean` in `src/core/ik.ts` honoring explicit `GroupNode.constraints.lockTranslate` booleans and applying the smart default (`false` for missing nodes, `rig.root`, `ShapeNode`s, direct children of `rig.root`, and `slot: true` groups; `true` for all other nested `GroupNode`s).
- [x] T005 [US2] Add `PinnedIkTarget`, `PinnedIkSolveEntry`, `PinnedIkSkippedEntry`, and `SolvePinnedIkResult` types plus pure helpers `getNodeWorldAngle(worldMatrix: Matrix2D): number` and `isLegIkChain(chain: IkChain): boolean` (using `/(?:^|[^a-z])(leg|foot|feet|shin|ankle)(?:$|[^a-z])/i`) in `src/core/ik.ts`.
- [x] T006 [US2] Implement `solvePinnedIkAfterParentMove(rig, evaluatedAfterMove, pinnedTargets, movedNodeIds?)` in `src/core/ik.ts` with top-down hierarchy ordering, ancestor filtering when `movedNodeIds` is non-empty, `solveTwoBoneIk` reuse, mirrored-matrix-aware `keepEffectorLevel` counter-rotation (`det(W_lower_new) < 0` sign flip + `clampRotationToConstraint` on `effectorId.constraints.rotation` + `round4` without `-0`), graceful `skipped` reporting for missing/disabled chains, and zero input mutation or `NaN`s (depends on T005).
- [x] T007 [P] [US4] Verify and update `src/core/inspect.ts` so `NodeTreeSummary.constraints` and `NodeInspectionDetail.constraints` preserve `lockTranslate` cleanly when present on `GroupNode.constraints`.
- [x] T008 [US4] Extend `src/core/patch.ts` with `MoveWithPinsTargetSpec`, `RigPatchOp` `"set-translate-lock"` (delegating to `setNodeTranslateLock`), and `PosePatchOp` / `AnimationPatchOp` `"move-with-pins"` (validating moved node and enabled pinned chains, capturing pre-move `targetWorld` / `initialEffectorWorldAngle` unless `@<wx>,<wy>` is provided, applying `<nodeId>.x`/`y`, re-evaluating, running `solvePinnedIkAfterParentMove(op.rig, postEval, pinnedTargets)`, and writing clean FK `rotation` overrides/keyframes without modifying `rig.vstudio.json`) (depends on T003, T006).
- [x] T009 [P] [US1] Add unit tests in `tests/unit/schema.test.ts` verifying valid `constraints.lockTranslate` (`true`, `false`, omitted) and rejecting non-boolean values (`"true"`, `1`, `null`) with `"constraints.lockTranslate must be a boolean"`.
- [x] T010 [P] [US1] Add unit tests in `tests/unit/tree.test.ts` for `setNodeTranslateLock` (`true`, `false`, `null`/`undefined` pruning empty `constraints: {}`, preserving sibling `constraints.rotation`, rejecting missing node or `ShapeNode`).
- [x] T011 [P] [US1] [US2] Add comprehensive unit tests in `tests/unit/ik.test.ts` covering `isNodeTranslateLocked` (explicit overrides + smart defaults across `monkeysee` and synthetic rigs), `getNodeWorldAngle`, `isLegIkChain`, and `solvePinnedIkAfterParentMove` (foot-pin `< 1e-3` px accuracy on `body_root.y = +24`, `keepEffectorLevel` `< 1e-3°` flat-foot stability, `body_root` rotation, mirrored `scaleX: -1` parent, `effectorId` rotation-limit clamping with `effectorClamped: true`, over-extension $d > L_1 + L_2$ and floor compression $d < |L_1 - L_2|$ with zero `NaN`s and seamless re-planting, disabled/missing chain `skipped`, and non-ancestor non-interference).
- [x] T012 [P] [US4] Add unit tests in `tests/unit/inspect.test.ts` and `tests/unit/patch.test.ts` covering `constraints.lockTranslate` inspection, `set-translate-lock` rig patch ops, and `move-with-pins` pose & animation patch ops (including explicit `@<wx>,<wy>`, `--keep-level`, `easing`, and domain errors on missing/disabled chains or unknown nodes).

**Checkpoint**: `npm run typecheck && npx vitest run tests/unit/schema.test.ts tests/unit/tree.test.ts tests/unit/ik.test.ts tests/unit/inspect.test.ts tests/unit/patch.test.ts` passes 100%.

---

## Phase 2: CLI Support — `validate`, `inspect`, `patch` (`src/cli/`)

**Purpose**: Full agent-native CLI parity for translation locks and pinned IK moves with strict `0`/`1`/`2` exit codes, `--dry-run`, and `--json` support (FR-005–FR-007, US4; Constitution Principle I).

- [x] T013 [P] [US4] Add `"INVALID_TRANSLATE_LOCK"` to `DiagnosticCode` in `src/cli/types.ts`.
- [x] T014 [US4] Update `classifySchemaIssue()` in `src/cli/commands/validate.ts` to map any `constraints.lockTranslate` schema issue to `{ severity: "error", code: "INVALID_TRANSLATE_LOCK", path, message }` (exiting `1`) (depends on T002, T013).
- [x] T015 [P] [US4] Update `src/cli/commands/inspect.ts` to annotate explicit `lockTranslate=true` / `lockTranslate=false` on `GroupNode`s in compact tree output (omitting when `undefined`/auto) and include `Translate lock: locked|unlocked` in single-node text output while keeping `--json` `node.constraints` intact (depends on T007).
- [x] T016 [US4] Extend `RawPatchOp` and patch argument parsing + help text in `src/cli/args.ts` for `--set-translate-lock <nodeId>=true|false|default` (repeatable), `--move-with-pins <nodeId>=<x>,<y>`, `--pin-ik <chainId>[@<wx>,<wy>]` (repeatable), and `--keep-level`, enforcing usage validation (exit `2` on malformed literals/coordinates, `--move-with-pins` without `--pin-ik`, or `--pin-ik`/`--keep-level` without `--move-with-pins`).
- [x] T017 [US4] Wire `"set-translate-lock"` (rig-only; exit `2` on pose/anim, exit `1` on missing/shape node) and `"move-with-pins"` (pose/anim only; exit `2` on rig or invalid `--time`/`--easing` combinations; exit `1` on unknown node or missing/disabled chain; compatible with `--dry-run`, `--json`, and atomic writes) in `src/cli/commands/patch.ts` (depends on T008, T016).
- [x] T018 [P] [US4] Add unit tests in `tests/unit/cliArgs.test.ts` for `--set-translate-lock`, `--move-with-pins`, `--pin-ik` (with and without `@<wx>,<wy>`), `--keep-level`, and usage error cases (exit `2`).
- [x] T019 [P] [US4] Add CLI integration tests in `tests/integration/cliValidate.test.ts` (non-boolean `constraints.lockTranslate` emitting `INVALID_TRANSLATE_LOCK` with exit `1`) and `tests/integration/cliInspect.test.ts` (explicit `lockTranslate=true|false` in text and `--json` output, omitted when auto).
- [x] T020 [US4] Add CLI integration tests in `tests/integration/cliPatch.test.ts` for `--set-translate-lock` (`true`, `false`, `default`, `--dry-run`, `--json`, exit codes `0`/`1`/`2`) and `--move-with-pins` + `--pin-ik` + `--keep-level` on both `.pose.json` and `.anim.json` (with `--time`/`--easing`, explicit `@<wx>,<wy>`, verifying `rig.vstudio.json` is untouched, and exit codes `0`/`1`/`2`) (depends on T017).

**Checkpoint**: `npx vitest run tests/unit/cliArgs.test.ts tests/integration/cliValidate.test.ts tests/integration/cliInspect.test.ts tests/integration/cliPatch.test.ts` passes 100%.

---

## Phase 3: Character Crouch Demo Upgrades (`characters/`)

**Purpose**: Upgrade bundled showcase crouch poses and anticipation animation frame using the new pinned leg IK CLI so MonkeySee and Monkey Main crouch with bent knees and flat planted feet (FR-010, US4, SC-005).

- [x] T021 [US4] Upgrade `characters/monkeysee/poses/crouch.pose.json` using `vstudio patch --move-with-pins` with `--pin-ik left_leg_ik` and `--pin-ik right_leg_ik` (anchored at rest-pose floor positions) and `--keep-level` so knees (`left_leg`, `left_shin`, `right_leg`, `right_shin`) bend naturally while `left_foot` and `right_foot` stay flat on the floor (depends on T017).
- [x] T022 [P] [US4] Upgrade `characters/monkey-main/poses/crouch.pose.json` by clearing the legacy `left_leg.y`/`right_leg.y` (`-6`) translation hacks and applying `vstudio patch --move-with-pins` with `--pin-ik left_leg_ik` and `--pin-ik right_leg_ik` (anchored at rest-pose floor positions) and `--keep-level` for true bent-knee flat-footed crouch (depends on T017).
- [x] T023 [P] [US4] Upgrade the crouch anticipation keyframe (`t = 0.28`) of `characters/monkey-main/animations/celebrate.anim.json` using `vstudio patch --move-with-pins body_root=0,18 --pin-ik left_leg_ik --pin-ik right_leg_ik --keep-level --time 0.28 --easing easeInOut` (ensuring `left_shin`/`right_shin`/`left_foot`/`right_foot` return cleanly to `0` at `t = 0`, `0.82`, and `1.8` if needed for smooth looping) (depends on T017).
- [x] T024 [US4] Verify `npm run vstudio -- validate characters/ --strict` passes with `0` errors and `0` warnings and confirm via `vstudio render` that both upgraded crouch poses and `celebrate.anim.json` at `t = 0.28` exhibit bent knees and flat planted feet (depends on T021, T022, T023).

**Checkpoint**: All 3 bundled characters pass `vstudio validate characters/ --strict` with `0` errors and `0` warnings.

---

## Phase 4: Visual Editor UI — Store, `Pin Feet`, Canvas Pin Badges, Pinned Drag & Translate Lock UI (`src/editor/`, `src/App.tsx`, `src/styles.css`)

**Purpose**: Interactive pose joint translation locks, one-click **Pin Feet** toggle, always-visible canvas pin badges, live pinned ancestor dragging (with `Shift` rigid-move override), direct pinned-handle dragging, and Inspector pin/lock controls (FR-008, FR-009, US1, US2, US3).

- [x] T025 [US1] [US2] [US3] Extend `src/editor/state/useStudioStore.ts` with transient `pinnedIkTargets: Record<string, PinnedIkTarget>` and `unlockedTranslateNodes: Set<string>` (never serialized to JSON), derived `isEffectivelyTranslateLocked(nodeId)`, `legIkChains`, and `areFeetPinned`, actions (`pinIkChain`, `unpinIkChain`, `setPinKeepLevel`, `togglePinFeet`, `unpinAllIk`, `updatePinnedTargetWorld`, `shiftPinnedTargets`, `toggleNodeTranslateUnlock`, `setNodeTranslateLockAction`), and automatic cleanup on character switch (`loadCharacter`), pose/animation file switch (`selectPose`, `selectAnimation`), Rig-mode switch, and rig hot-reload chain removal/disablement (preserving both across `currentTime` scrubbing).
- [x] T026 [US2] [US3] Update Pose/Animation transform commit (`updateActiveTransform`) and direct IK solve (`applyIkSolve`) in `src/editor/state/useStudioStore.ts` so: (a) moving/rotating an ancestor with active pins (when `!suspendPins`) runs `solvePinnedIkAfterParentMove` and commits parent transform + all solved FK rotations in a **single** Undo snapshot without modifying `rig` or `rigDirty`, and (b) directly dragging a pinned chain's own IK handle updates `pinnedIkTargets[chainId].targetWorld` to `solved.effectorWorld` and preserves `keepEffectorLevel` counter-rotation when enabled (depends on T025).
- [x] T027 [P] [US3] Add the one-click **Pin Feet** toggle button to `src/editor/components/TopBar.tsx` (visible in Pose & Animation modes whenever `legIkChains.length > 0`, highlighted when `areFeetPinned` is true, calling `togglePinFeet`).
- [x] T028 [US1] [US2] [US3] Update `src/editor/components/CanvasViewport.tsx` to:
  - In Pose/Animation mode with Move (`V`): check `isEffectivelyTranslateLocked(nodeId)`; if locked and `nodeId` is the `effectorId` of an enabled `IkChain`, route seamlessly to IK target dragging for that chain; otherwise pivot/rotate cleanly around the joint's world pivot (respecting `constraints.rotation`) and display a subtle non-blocking `"Joint locked to pivot — unlock in Inspector to move"` status pill;
  - During ancestor Move (`V`) drag with active pins: support `e.shiftKey` to suspend pinned IK re-solving and call `shiftPinnedTargets(nodeId, deltaWorld)` on pointer-up;
  - Render bright emerald/cyan thumbtack **pinned badges** at every `pin.targetWorld` in `pinnedIkTargets` even when the `B` **Show Bones & IK** overlay is toggled off (depends on T026).
- [x] T029 [P] [US1] [US3] Update `src/editor/components/InspectorPanel.tsx` to:
  - In Pose/Animation mode: disable `X`/`Y` numeric inputs on translate-locked nodes with an adjacent **Unlock Translate** / **Lock Translate** session toggle (never mutating `rig.vstudio.json`);
  - In Pose/Animation mode: add an **IK Pins** section listing each `IkChain` with a **Pin / Unpin** toggle (disabled with tooltip when `chain.enabled === false`), a **Keep Flat** (`keepEffectorLevel`) checkbox, and an **Unpin All** button when any chain is pinned;
  - In Rig mode: add a **Pose/Anim Translate Lock** (`Auto` / `Locked` / `Unlocked`) control on `GroupNode`s calling `setNodeTranslateLockAction` (depends on T025).
- [x] T030 [US1] [US2] [US3] Thread all new store state and callbacks (`pinnedIkTargets`, `unlockedTranslateNodes`, `isEffectivelyTranslateLocked`, `legIkChains`, `areFeetPinned`, `pinIkChain`, `unpinIkChain`, `setPinKeepLevel`, `togglePinFeet`, `unpinAllIk`, `shiftPinnedTargets`, `toggleNodeTranslateUnlock`, `setNodeTranslateLockAction`) through `src/App.tsx` to `TopBar`, `CanvasViewport`, and `InspectorPanel` (depends on T027, T028, T029).
- [x] T031 [P] [US1] [US3] Add CSS styling in `src/styles.css` for the **Pin Feet** active toolbar button, emerald/cyan canvas pin badges, subtle non-blocking locked-joint status pill, disabled `X`/`Y` lock button, and Inspector **IK Pins** / **Pose/Anim Translate Lock** controls.

**Checkpoint**: Web editor builds cleanly (`npm run typecheck && npm run build`) and supports 1-click **Pin Feet** → 1-drag flat-footed crouch with single Undo step, safe locked-joint Move (`V`) behavior, `Shift` rigid drag, and Inspector lock/pin controls.

---

## Phase 5: Polish & E2E Verification

**Purpose**: Final regression gates, full build & strict validation, and checklist sign-off (SC-001–SC-005).

- [x] T032 Run full verification suite: `npm run typecheck`, `npm test` (confirming all 199 pre-existing tests + all new unit/integration tests pass with 0 regressions), `npm run build` (web + CLI bundles), and `npm run vstudio -- validate characters/ --strict` (0 errors, 0 warnings).
- [x] T033 Verify `package.json` and `package-lock.json` have zero new runtime or dev dependencies, and verify `rig.vstudio.json` files are never mutated by Pose/Animation pinning or unlock operations.
- [x] T034 Update `specs/008-pinned-ik-and-pose-locks/checklists/requirements.md` marking all verified FR-001–FR-010, Edge Cases, Backward Compatibility, and Constitution v1.1.0 items complete.

---

## Dependencies & Execution Order

### Phase Dependencies

1. **Phase 1 (Core `src/core/` + Unit Tests)**: No dependencies — start immediately. Blocks Phases 2, 3, and 4.
2. **Phase 2 (CLI `src/cli/` + CLI Tests)**: Depends on Phase 1 (`T002`, `T007`, `T008`). Blocks Phase 3.
3. **Phase 3 (Character Crouch Upgrades `characters/`)**: Depends on Phase 2 (`T017`). Can run in parallel with Phase 4 once `T017` is complete.
4. **Phase 4 (Visual Editor UI `src/editor/`, `src/App.tsx`, `src/styles.css`)**: Depends on Phase 1 (`T003`, `T004`, `T005`, `T006`). Can run in parallel with Phases 2 and 3.
5. **Phase 5 (Polish & E2E Verification)**: Depends on Phases 1–4.

### Parallel Opportunities

- **Within Phase 1**: `T002` (`schema.ts`), `T003` (`tree.ts`), and `T007` (`inspect.ts`) can run in parallel after `T001` (`types.ts`); unit test tasks `T009`, `T010`, `T011`, `T012` can run in parallel once their core modules land.
- **Within Phase 2**: `T013` (`cli/types.ts`), `T015` (`cli/commands/inspect.ts`), and `T016` (`cli/args.ts`) can run in parallel; test tasks `T018` and `T019` can run in parallel.
- **Within Phase 3**: `T021`, `T022`, and `T023` target three independent character files and can run in parallel.
- **Within Phase 4**: Once `T025`/`T026` (`useStudioStore.ts`) complete, `T027` (`TopBar.tsx`), `T028` (`CanvasViewport.tsx`), `T029` (`InspectorPanel.tsx`), and `T031` (`styles.css`) can run in parallel before wiring `T030` (`App.tsx`).
