# Requirements Checklist: Inverse Kinematics (IK), Constraints & Deformers

**Purpose**: Verify specification completeness, mathematical/schema rigor, edge-case coverage, backward compatibility, and Constitution v1.1.0 compliance for Feature `007-ik-constraints-deformers`.
**Created**: 2026-12-31
**Feature**: [spec.md](../spec.md) | [plan.md](../plan.md) | [data-model.md](../data-model.md)

---

## Backward Compatibility & Dependencies (FR-001, SC-001)

- [x] CHK001 `RigDocument`, `PoseDocument`, and `AnimationDocument` remain `schemaVersion: "1.0"` with zero breaking changes
- [x] CHK002 `GroupNode.constraints`, `RigDocument.ikChains`, and `ShapeNode.deformer` are strictly optional with `.passthrough()` Zod schemas
- [x] CHK003 Zero new runtime or dev dependencies added to `package.json`
- [x] CHK004 All pre-existing unit tests and CLI integration tests pass with zero regressions

## Joint Rotation Limits (FR-002, SC-002)

- [x] CHK005 `GroupNode.constraints.rotation` validates finite `min` and `max` with `min <= max` (error `INVALID_ROTATION_LIMIT`)
- [x] CHK006 `evaluateScene()` deterministically clamps `GroupNode` effective `localTransform.rotation` to `[min, max]` before composing `localMatrix` across rig rest pose, pose overrides, and interpolated animation frames
- [x] CHK007 Clamping in `evaluateScene()` never mutates the input rig, pose, or animation documents
- [x] CHK008 Interactive canvas rotation drags and Inspector numeric rotation edits clamp to `[min, max]` when `constraints.rotation` is defined
- [x] CHK009 `vstudio patch --set-transform` and `--set-keyframe` preserve raw authored values on disk (clamped at evaluation time)

## 2-Bone Analytical IK (FR-003, FR-004, SC-002)

- [x] CHK010 `RigDocument.ikChains` validates unique `id`s (`DUPLICATE_IK_CHAIN_ID`), `bendDirection` ∈ `{1, -1}`, and strict direct parent-child `GroupNode` ancestry `upperId → lowerId → effectorId` (`INVALID_IK_CHAIN`)
- [x] CHK011 `solveTwoBoneIk` in pure `src/core/ik.ts` transforms `worldTarget` into `upperId`'s parent coordinate space via `invertMatrix(parentWorldMatrix)` (handling translated, rotated, scaled, non-uniformly scaled, and mirrored parents)
- [x] CHK012 Reachable targets place `effectorId`'s world pivot within `< 1e-3` px of `worldTarget` in the requested `bendDirection` (`1` CW / `-1` CCW in SVG Y-down space)
- [x] CHK013 Over-extended targets (`d > L1 + L2`) clamp smoothly to full extension pointing directly toward target (`reachable: false`, no `NaN`)
- [x] CHK014 Under-extended targets (`d < |L1 - L2|`) clamp smoothly to minimum reach fold toward target (`reachable: false`, no `NaN`)
- [x] CHK015 Constraint enforcement clamps `lowerRotation` to `lowerId.constraints.rotation` first, re-aims `upperRotation` along the ray to target, then clamps `upperRotation` to `upperId.constraints.rotation`, setting `clamped: true`
- [x] CHK016 Degenerate zero-length bones (`L1 <= 1e-6` or `L2 <= 1e-6`) and target-on-shoulder-pivot (`d <= 1e-6`) produce finite, deterministic outputs with zero `NaN`s or exceptions
- [x] CHK017 Solved rotations are normalized, rounded cleanly to 4 decimal places without `-0`, and written strictly as standard FK `rotation` overrides/keyframes (no new pose/anim track types)

## Curve / Bone Deformers (FR-005, FR-006, FR-007, SC-002)

- [x] CHK018 `ShapeNode.deformer` validates `geometry.kind === "path"` (`INVALID_DEFORMER_TARGET`), `type === "curve"`, `>= 2` unique existing `GroupNode` `boneIds` (`INVALID_DEFORMER_BONE`), optional `falloff > 0` (`INVALID_DEFORMER_FALLOFF`), and parseable `path.d` (`INVALID_PATH_DATA`)
- [x] CHK019 `deformPathByBones` in pure `src/core/deformer.ts` achieves rest-pose identity (`< 0.02` px) when all bones are at rest transforms
- [x] CHK020 Multi-bone LBS smoothly deforms anchors and cubic bezier handles (`inHandle`, `outHandle`) across 2, 3, or more bones with continuous polyline projection and `falloff`-scaled Gaussian weights
- [x] CHK021 `evaluateScene()` lazily computes rest-pose world matrices only when needed, populates `EvaluatedNode.deformedPathD` for active-branch deformed paths, skips inactive-branch shapes silently, emits `INACTIVE_DEFORMER_BONE` warning (leaving `deformedPathD` undefined) when any referenced bone is in an inactive swap-slot branch, and falls back safely on singular matrices (`|det| < 1e-12`)
- [x] CHK022 All renderers (`CanvasViewport`, `svgExport.ts` shapes and `<clipPath>` elements, `contactSheet.ts`, `vstudio render`, and `--onion-skin` ghosts) emit `evaluated.deformedPathD ?? shape.geometry.d`

## Structural Integrity & Edge Cases (FR-010, Edge Cases)

- [x] CHK023 `deleteNode` / `--delete-node` and `ungroupNode` remove deleted/ungrouped IDs from `ShapeNode.deformer.boneIds` (dropping `deformer` when `< 2` bones remain) and prune any `IkChain` referencing a removed `upperId`, `lowerId`, or `effectorId`
- [x] CHK024 `reparentNode` prunes any `IkChain` whose direct parent-child ancestry (`upperId → lowerId → effectorId`) is broken by the reparent

## CLI Parity (`vstudio validate`, `inspect`, `patch`, `render`) (FR-008, FR-009, FR-010, SC-003)

- [x] CHK025 `vstudio validate` surfaces all new error codes (`INVALID_ROTATION_LIMIT`, `DUPLICATE_IK_CHAIN_ID`, `INVALID_IK_CHAIN`, `INVALID_DEFORMER_TARGET`, `INVALID_DEFORMER_BONE`, `INVALID_DEFORMER_FALLOFF`, `INVALID_PATH_DATA`) and warning codes (`DEGENERATE_IK_BONE`, `INACTIVE_DEFORMER_BONE`), with `--strict` exiting `1` on warnings
- [x] CHK026 `vstudio inspect` annotates `rot=[min,max]` and `deformer=[b1,b2,...]` in compact tree output, renders an `IK Chains` summary section, and includes structured `ikChains`, `constraints`, and `deformer` in `--json` output
- [x] CHK027 `vstudio patch` supports `--set-rotation-limit`, `--add-ik`, `--remove-ik`, `--set-deformer` on rigs and `--solve-ik` (`--bend`, `--time`, `--easing`) on poses/animations with atomic writes, `--dry-run`, `--json`, and exact exit codes (`0`, `1`, `2`)
- [x] CHK028 `vstudio patch` exits `2` (`EXIT_USAGE_ERROR`) on invalid target/flag combinations (rig-only flags on pose/anim; `--solve-ik` on rig; `--solve-ik` without `--time` on anim; `--solve-ik` with `--time` or `--easing` on pose)
- [x] CHK029 `vstudio render` produces identical deformed SVG/PNG frames across single renders, sequences, `--contact-sheet`, and `--onion-skin`

## Visual Editor UI & Bundled Characters (FR-011, FR-012, SC-004, SC-005)

- [x] CHK030 `B` shortcut (guarded against text inputs and `Ctrl`/`Cmd`/`Alt`, non-conflicting with `V`/`R`/`S`/`P`/`A`/`N`/`O`) and toolbar button toggle **Show Bones & IK** overlay across all modes
- [x] CHK031 Overlay draws parent→child `GroupNode` world pivot sticks and circular IK Target handles at each enabled chain's effector world pivot
- [x] CHK032 Dragging an IK Target handle in Pose or Animation mode solves both joints live within rotation limits, commits a single Undo snapshot on pointer-up, and leaves `rig.vstudio.json` untouched (read-only indicator in Rig mode)
- [x] CHK033 Rig-mode Inspector provides Rotation Limits (`Min °` / `Max °` + Clear) on `GroupNode`, Curve Deformer bone-chain & `falloff` editor on `path` `ShapeNode`, and IK Chains list with enable/disable, **Flip Bend** (`1 ↔ -1`), and remove controls
- [x] CHK034 Both `characters/starter-mascot/rig.vstudio.json` (Pip the Bot) and `characters/monkeysee/rig.vstudio.json` (MonkeySee) define `left_arm_ik`, `right_arm_ik`, and elbow rotation limits (`[-45, 145]` / `[-145, 45]`) encompassing 100% of existing poses/animations, passing `vstudio validate characters/ --strict` with `0` errors and `0` warnings

## Constitution Compliance (v1.1.0)

- [x] CHK035 Principle I (Agent-Native JSON Source of Truth): All new state is explicit, semantic JSON in `rig.vstudio.json` with full CLI parity
- [x] CHK036 Principle II (Round-Trip Safety): Pose/Animation IK edits never modify `rig.vstudio.json`; unknown fields preserved via `.passthrough()`
- [x] CHK037 Principle III & IV (Hierarchical Pivots & Character North Star): IK and deformers operate natively on `GroupNode` pivot hierarchies
- [x] CHK038 Principle V & VI (Lean YAGNI & Deterministic Evaluation): Pure UI-independent math in `src/core/{ik,deformer,evaluate}.ts`, zero new dependencies, full automated unit + CLI test coverage
