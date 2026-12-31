# Requirements Checklist: Pinned IK & Pose Joint Locks (`008-pinned-ik-and-pose-locks`)

**Purpose**: Pre-implementation and post-implementation verification checklist covering all functional requirements (FR-001–FR-010), edge cases, backward compatibility, and Constitution v1.1.0 compliance.  
**Created**: 2026-12-31 | **Spec**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md) | **Data Model**: [data-model.md](../data-model.md)

---

## Functional Requirements (FR-001 – FR-010)

- [x] **FR-001 — Schema Compatibility & Zero Dependencies**:
  - `schemaVersion` remains `"1.0"` across `RigDocument`, `PoseDocument`, and `AnimationDocument`.
  - `package.json` adds zero new runtime or dev dependencies.
  - `GroupNode.constraints.lockTranslate` is strictly optional.
  - `pinnedIkTargets` and `unlockedTranslateNodes` are transient runtime state and are never serialized to any JSON file.
- [x] **FR-002 — `NodeConstraints.lockTranslate` Type**:
  - `NodeConstraints` in `src/core/types.ts` includes optional `lockTranslate?: boolean`.
- [x] **FR-003 — `isNodeTranslateLocked(rig, nodeId)` Pure Helper**:
  - Returns `false` for missing `nodeId`, `rig.root.id`, and all `ShapeNode`s (at any depth, e.g., `left_eye_pupil`).
  - Honors explicit boolean `node.constraints.lockTranslate` (`true` or `false`) on `GroupNode`s over the smart default.
  - When `lockTranslate` is omitted (`undefined`), returns `false` for direct children of `rig.root` (`body_root`, `ground_shadow`) and `slot: true` `GroupNode`s (`eyes`, `mouth`), and returns `true` for all other nested `GroupNode`s (`head`, `torso`, limbs, feet, tail segments).
- [x] **FR-004 — World-Angle, Leg-Chain Detection & Pinned IK Solver (`src/core/ik.ts`)**:
  - `getNodeWorldAngle(worldMatrix)` returns finite degrees normalized to `(-180, 180]`.
  - `isLegIkChain(chain)` matches leg/foot chains (`left_leg_ik`, `right_leg_ik`, `left_foot`, etc.) and excludes arm/tail chains.
  - `solvePinnedIkAfterParentMove(rig, evaluatedAfterMove, pinnedTargets, movedNodeIds?)`:
    - Processes active enabled pinned chains in deterministic top-down hierarchy order.
    - Filters to chains where an ID in `movedNodeIds` is `upperId` or an ancestor of `upperId` when `movedNodeIds` is provided.
    - Solves each affected chain with `solveTwoBoneIk` to `< 1e-3` px accuracy on reachable targets.
    - When `keepEffectorLevel === true`, computes `W_lower_new`, accounts for `det(W_lower_new) < 0` on mirrored parents, counter-rotates `effectorId` to within `< 1e-3°` of `initialEffectorWorldAngle`, clamps via `clampRotationToConstraint`, and rounds via `round4` without `-0`.
    - Returns `{ solved, skipped }` without mutating inputs or producing `NaN`.
- [x] **FR-005 — Schema Validation & Runtime Evaluation Compatibility**:
  - `NodeConstraintsSchema` in `src/core/schema.ts` validates `lockTranslate` as optional `boolean`.
  - Non-boolean `constraints.lockTranslate` emits `INVALID_TRANSLATE_LOCK` in `vstudio validate` and exits `1`.
  - `evaluateScene()` continues evaluating existing `x`/`y` overrides and keyframes on translate-locked nodes unmodified.
- [x] **FR-006 — `vstudio inspect` Support**:
  - Compact tree output annotates explicit `lockTranslate=true` / `lockTranslate=false` on `GroupNode`s (omitting when `undefined`/auto).
  - `--json` output includes `constraints.lockTranslate` inside `node.constraints` for both rig tree and single-node inspection.
- [x] **FR-007 — `vstudio patch` Parity**:
  - `--set-translate-lock <nodeId>=true|false|default` (repeatable, rig-only): writes boolean or removes `lockTranslate` (pruning empty `constraints: {}`); exits `2` on pose/anim targets or invalid literal; exits `1` on unknown node or `ShapeNode`.
  - `--move-with-pins <nodeId>=<x>,<y>` + `--pin-ik <chainId>[@<wx>,<wy>]` (repeatable) + optional `--keep-level` + `--time <t>` (required on anim, forbidden on pose) + optional `--easing <e>` (anim only): captures pre-move targets (or uses `@<wx>,<wy>`), moves `<nodeId>`, solves pinned IK, and writes clean FK overrides/keyframes atomically without modifying `rig.vstudio.json`.
  - Invalid flag combinations exit `2` (`EXIT_USAGE_ERROR`); missing/disabled pinned chain or unknown moved node exits `1` (`EXIT_DOMAIN_ERROR`).
  - Works cleanly with `--dry-run` and `--json`.
- [x] **FR-008 — Web Editor Pose Joint Translation Locks**:
  - In Pose/Animation mode with Move (`V`): dragging a translate-locked `GroupNode` that is an enabled IK effector routes smoothly to IK target dragging; dragging a locked non-effector smoothly pivots around its world pivot (clamped to `constraints.rotation`) and displays `"Joint locked to pivot — unlock in Inspector to move"`.
  - Inspector disables `X`/`Y` inputs on locked nodes in Pose/Animation mode with an adjacent **Unlock Translate** toggle (session-only; never mutates `rig.vstudio.json`).
  - Rig mode stays fully translatable and exposes **Pose/Anim Translate Lock** (`Auto` / `Locked` / `Unlocked`) writing `constraints.lockTranslate` to `rig.vstudio.json`.
- [x] **FR-009 — Web Editor Pinned IK Controls & Visual Indicators**:
  - Transient `pinnedIkTargets` state clears automatically on character switch, pose/animation file switch, Rig-mode switch, and prunes removed/disabled chains on rig hot-reload.
  - Ancestor drag/rotate re-solves affected pinned chains live and commits parent transform + solved FK rotations in a **single** Undo snapshot without touching `rig.vstudio.json`.
  - Bright emerald/cyan thumbtack pin badges render at each pinned chain's `targetWorld` even when the `B` **Show Bones & IK** overlay is toggled off.
  - One-click **Pin Feet** toggle appears in TopBar / canvas toolbar when enabled leg IK chains exist and pins/unpins them with `keepEffectorLevel: true`.
  - Inspector **IK Pins** section shows per-chain **Pin / Unpin**, **Keep Flat**, and **Unpin All** controls.
- [x] **FR-010 — Upgraded Crouch Demos**:
  - `characters/monkeysee/poses/crouch.pose.json` upgraded with pinned foot IK (bent knees + flat planted feet).
  - `characters/monkey-main/poses/crouch.pose.json` upgraded with pinned foot IK (bent knees + flat planted feet).
  - `characters/monkey-main/animations/celebrate.anim.json` crouch anticipation keyframe (`t = 0.28`) upgraded with pinned foot IK.
  - `vstudio validate characters/ --strict` passes with `0` errors and `0` warnings.

---

## Edge Cases Verification

- [x] **Direct drag of a pinned chain's own IK handle (or locked effector via `V`)**: solves IK live, updates `pinnedIkTargets[chainId].targetWorld` to solved `effectorWorld`, and preserves `keepEffectorLevel` counter-rotation if enabled.
- [x] **Disabled IK chain (`chain.enabled === false`)**: Pin toggle disabled in UI with tooltip; excluded from **Pin Feet**; pruned on hot-reload; skipped cleanly in `solvePinnedIkAfterParentMove`; rejected with exit `1` in CLI `--move-with-pins --pin-ik`.
- [x] **`Shift`-held ancestor drag**: suspends pinned IK re-solving so character translates rigidly; on pointer-up, shifts affected pins' `targetWorld` by the exact world displacement `(dx, dy)`.
- [x] **Mirrored parent (`scaleX < 0`) + `effectorId.constraints.rotation` under `keepEffectorLevel: true`**: counter-rotation flips sign when `det(W_lower_new) < 0` and clamps to `[min, max]`, reporting `effectorClamped: true`.
- [x] **Over-extension ($d > L_1 + L_2$) and floor compression ($d < |L_1 - L_2|$)**: smooth stretch toward `targetWorld` with zero `NaN`s (`reachable: false`) and seamless re-planting when lowered back within reach.
- [x] **Non-ancestor move/rotate with active pins**: rotating `head` or `tail_base` while feet are pinned does not overwrite unrelated leg overrides/keyframes.
- [x] **Animation timeline scrubbing with active pins**: scrubbing `currentTime` within the same `.anim.json` preserves `pinnedIkTargets` and `unlockedTranslateNodes`.

---

## Backward Compatibility & Regression Gates

- [x] All 199 pre-existing unit & integration tests pass with zero modifications to existing expectations.
- [x] `npm run typecheck` passes with `0` TypeScript errors.
- [x] `npm test` passes 100% (existing + new unit & CLI integration tests).
- [x] `npm run build` (web + CLI bundles) succeeds cleanly.
- [x] `npm run vstudio -- validate characters/ --strict` exits `0` with `0` errors and `0` warnings.

---

## Constitution v1.1.0 Compliance

- [x] **Principle I (Agent-Native JSON)**: Only clean, semantic JSON fields (`constraints.lockTranslate`, standard FK overrides/keyframes); full CLI parity.
- [x] **Principle II (Round-Trip Safety)**: Transient pin/unlock state never written to disk; Pose/Animation edits never modify `rig.vstudio.json`.
- [x] **Principle III (Hierarchical Groups & Pivots)**: Smart-default locks protect joint hierarchy; pinned IK respects parent–child pivots.
- [x] **Principle IV (Character & Mascot North Star)**: Expressive 1-drag knee-bending crouches and safe limb posing verified on MonkeySee and Monkey Main.
- [x] **Principle V (Lean YAGNI)**: Zero new dependencies, zero schema bump, no speculative persistent IK tracks.
- [x] **Principle VI (Deterministic Evaluation & Testability)**: All lock/pin/IK math lives in pure `src/core/` modules with deterministic unit tests.
