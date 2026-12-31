---
description: "Task breakdown for Feature 007: Inverse Kinematics (IK), Constraints & Deformers"
---

# Tasks: Inverse Kinematics (IK), Constraints & Deformers

**Input**: Design documents in `specs/007-ik-constraints-deformers/` (`spec.md`, `plan.md`, `data-model.md`, `checklists/requirements.md`)

**Prerequisites**: `plan.md`, `spec.md`, `data-model.md` (all verified consistent against Constitution v1.1.0)

**Tests**: Unit and CLI integration test tasks are explicitly included per Constitution Principle VI and `spec.md` SC-001–SC-005.

**Organization**: Tasks are phased cleanly from Foundational Core Types/Schema → US1 (Joint Rotation Limits & 2-Bone Analytical IK) → US2 (Curve / Bone Deformers & Unified Rendering) → US3 (CLI `validate`/`inspect`/`patch`/`render`) → US4a (Character Upgrades: Pip the Bot & MonkeySee) → US4b (Visual Editor UI) → Polish & E2E Verification.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no unresolved dependencies)
- **[Story]**: User story traceability (`[US1]`, `[US2]`, `[US3]`, `[US4]`)
- Exact repository-relative file paths included in every task description

---

## Phase 1: Foundational Core Types, Schema & Tree Integrity

**Purpose**: Extend shared TypeScript types, Zod schemas, and tree sanitization helpers so all downstream core, CLI, character, and editor tasks share identical 100% backward-compatible `schemaVersion: "1.0"` contracts.

**⚠️ CRITICAL**: Complete Phase 1 before starting User Story phases.

- [x] T001 Extend `src/core/types.ts` with `RotationConstraint`, `NodeConstraints`, `IkBendDirection`, `IkChain`, `CurveDeformer`, optional `GroupNode.constraints`, `RigDocument.ikChains`, `ShapeNode.deformer`, `EvaluatedNode.deformedPathD`, `EvaluationWarningCode` (`"INACTIVE_DEFORMER_BONE"`), and `EvaluationWarning.deformerBoneId` (FR-001, FR-002, FR-003, FR-005, FR-007)
- [x] T002 Extend `src/core/schema.ts` with `.passthrough()` Zod schemas (`RotationConstraintSchema`, `NodeConstraintsSchema`, `IkBendDirectionSchema`, `IkChainSchema`, `CurveDeformerSchema`), attach optional fields to `GroupNodeSchema`, `ShapeNodeSchema`, and `RigDocumentSchema`, and add `RigDocumentSchema.superRefine` checks with bracketed diagnostic codes `[INVALID_ROTATION_LIMIT]`, `[DUPLICATE_IK_CHAIN_ID]`, `[INVALID_IK_CHAIN]`, `[INVALID_DEFORMER_TARGET]`, `[INVALID_DEFORMER_BONE]`, `[INVALID_DEFORMER_FALLOFF]`, and `[INVALID_PATH_DATA]` (FR-001, FR-008)
- [x] T003 Extend `src/core/tree.ts` with `sanitizeDeformerReferences()`, `sanitizeIkChains()`, `setNodeRotationConstraint()`, `setShapeDeformer()`, `addIkChain()`, `removeIkChain()`, `toggleIkChain()`, and `flipIkChainBend()`; integrate `sanitizeDeformerReferences()` into `deleteNode()` and `ungroupNode()` so deleting or ungrouping a node removes deleted bone IDs and drops `deformer` when `< 2` bones remain (FR-010, Edge Cases)
- [x] T004 [P] Add unit tests for `constraints.rotation`, `ikChains`, and `deformer` schema validation (valid configs, backward compatibility, and all 7 new bracketed error codes) in `tests/unit/schema.test.ts`
- [x] T005 [P] Add unit tests for `deleteNode()`, `ungroupNode()`, `reparentNode()` + `sanitizeIkChains()`, `sanitizeDeformerReferences()`, and IK/constraint/deformer tree mutation helpers in `tests/unit/tree.test.ts`

**Checkpoint**: `npm run typecheck` and `tests/unit/{schema,tree}.test.ts` pass; all existing `schemaVersion: "1.0"` rigs remain valid.

---

## Phase 2: User Story 1 — Joint Rotation Limits & 2-Bone Analytical IK (Priority: P1) 🎯 MVP

**Goal**: Deliver pure, deterministic joint rotation-limit clamping in `evaluateScene()` and an exact parent-space 2-bone analytical IK solver in `src/core/ik.ts`.

**Independent Test**: Run `npx vitest run tests/unit/ik.test.ts tests/unit/evaluate.test.ts` verifying rotation clamping across rig/pose/animation, `< 1e-3` px effector accuracy on reachable targets, over/under-extension clamping, `bendDirection` `1` vs `-1`, non-identity/scaled/mirrored parent transforms, elbow-first limit clamping + shoulder re-aiming, zero-length bones, and target-on-pivot safety.

- [x] T006 [US1] Create `src/core/ik.ts` implementing `clampRotationToConstraint()`, `getIkChainRestLengths()`, and `solveTwoBoneIk(rig, evaluated, chainId, worldTarget, options?)` in `upperId`'s parent coordinate space via `invertMatrix(parentWorldMatrix)`, handling law-of-cosines solving, `bendDirection` (`1` CW / `-1` CCW), over/under-extension clamping, lower-first constraint clamping with upper re-aiming, degenerate zero-length bones (`<= 1e-6`), target-on-pivot (`d <= 1e-6`), disabled/missing chain errors, and 4-decimal rounding without `-0` (FR-002, FR-003, FR-004)
- [x] T007 [US1] Update `src/core/evaluate.ts` Pass 1 (`walk`) to clamp `GroupNode` effective `localTransform.rotation` via `clampRotationToConstraint()` before `composeLocalMatrix()` across rig rest pose, pose overrides, and interpolated animation frames without mutating source documents (FR-002)
- [x] T008 [P] [US1] Create `tests/unit/ik.test.ts` covering reachable target accuracy (`< 1e-3` px), over-extension (`d > L1 + L2`), under-extension (`d < |L1 - L2|`), `bendDirection: 1` vs `-1` and runtime `options.bendDirection` override, translated/rotated/uniformly-scaled/non-uniformly-scaled/mirrored parents, rotation-limit clamping + shoulder re-aiming, degenerate `L1 === 0` / `L2 === 0` / both zero, target-on-shoulder-pivot (`d === 0`), disabled chain failure, and `getIkChainRestLengths()` (SC-002)
- [x] T009 [P] [US1] Extend `tests/unit/evaluate.test.ts` with tests verifying `constraints.rotation` clamping across rig rest pose, pose overrides, and interpolated animation frames while asserting source documents remain unmutated (SC-002)

**Checkpoint**: User Story 1 is complete and independently verified via pure unit tests.

---

## Phase 3: User Story 2 — Curve / Bone Deformers & Unified Rendering (Priority: P1)

**Goal**: Deliver pure Linear Blend Skinning (LBS) curve/bone deformation in `src/core/deformer.ts`, lazy `EvaluatedNode.deformedPathD` computation in `evaluateScene()`, and unified deformed path rendering across SVG export, `<clipPath>`, contact sheets, and onion-skin ghosts.

**Independent Test**: Run `npx vitest run tests/unit/deformer.test.ts tests/unit/evaluate.test.ts tests/unit/svgExport.test.ts` verifying rest-pose identity (`< 0.02` px), smooth multi-bone anchor & handle bending, `falloff` scaling, world/local round-trips, singular matrix & inactive swap-slot bone fallbacks (`INACTIVE_DEFORMER_BONE`), and identical SVG output across shapes, `<clipPath>`, contact sheets, and onion-skin ghosts.

- [x] T010 [US2] Create `src/core/deformer.ts` implementing `DEFAULT_DEFORMER_FALLOFF`, `projectPointOntoPolyline()`, and `deformPathByBones(pathD, shapeRestWorldMatrix, shapeCurrentWorldMatrix, bones, falloff?)` using `parseSvgPath` / `serializeSvgPath`, continuous polyline projection ($u \in [0, n-1]$), normalized Gaussian weights ($\sigma = 0.55 \cdot \text{falloff}$), LBS world blending ($D_i = W_i \cdot W_{i,\text{rest}}^{-1}$), shape-local back-projection ($W_{\text{shape}}^{-1}$), identical deformation of anchors + `inHandle` + `outHandle`, and safe `{ ok: false, reason }` fallback on invalid path, `< 2` bones, or singular matrices (`|det| < 1e-12`) (FR-005, FR-006)
- [x] T011 [US2] Update `src/core/evaluate.ts` with lazy Pass 3 (running only when an active-branch `path` `ShapeNode` has `deformer`): compute lightweight rest-pose world matrices via internal `computeRestWorldMatrices(rig.root)`, skip inactive-branch deformed shapes silently, emit `INACTIVE_DEFORMER_BONE` warning (leaving `deformedPathD: undefined`) when any referenced bone has `!boneEval.inActiveBranch`, and populate `EvaluatedNode.deformedPathD` via `deformPathByBones()` (FR-007)
- [x] T012 [US2] Update `src/core/svgExport.ts` (`renderShapeElement()` and `renderClipGeometryElement()`) to emit `evaluated.deformedPathD ?? g.d` so `exportFrameToSvg()`, `composeContactSheetSvg()`, and `renderFrameInnerSvg()` (including `--onion-skin` ghosts and `<clipPath>` geometry) automatically render deformed curves (FR-007)
- [x] T013 [P] [US2] Create `tests/unit/deformer.test.ts` covering rest-pose identity (`< 0.02` px), 2-bone and 3-bone smooth anchor & cubic handle bending, `falloff` stiffness/smoothness response, translated/rotated parent world-to-local round-trips, singular matrix (`scaleX: 0`) fallback, `< 2` bones fallback, and invalid `path.d` fallback (SC-002)
- [x] T014 [P] [US2] Extend `tests/unit/evaluate.test.ts` with tests for `EvaluatedNode.deformedPathD` on active deformed paths, `undefined` on non-deformed or inactive swap-slot paths, `INACTIVE_DEFORMER_BONE` warning when a bone is in an inactive swap-slot branch, and zero-overhead rest pass skip when no deformers exist (SC-002)
- [x] T015 [P] [US2] Extend `tests/unit/svgExport.test.ts` with tests verifying deformed `deformedPathD` appears in `exportFrameToSvg()`, deformed `<clipPath>` emission when `clipBy` targets a deformed path, `composeContactSheetSvg()`, and onion-skin ghost frames (SC-002)

**Checkpoint**: User Stories 1 and 2 are both complete and verified across the pure core engine and all SVG renderers.

---

## Phase 4: User Story 3 — CLI Parity (`vstudio validate`, `inspect`, `patch`, `render`) (Priority: P2)

**Goal**: Expose full agent-native CLI support for validating, inspecting, authoring, solving IK, and rendering constraints, IK chains, and curve deformers with exact exit codes (`0`, `1`, `2`), atomic writes, `--dry-run`, and `--json`.

**Independent Test**: Run `npx vitest run tests/unit/patch.test.ts tests/unit/inspect.test.ts tests/unit/cliArgs.test.ts tests/integration/cliValidate.test.ts tests/integration/cliInspect.test.ts tests/integration/cliPatch.test.ts tests/integration/cliRender.test.ts`.

- [x] T016 [P] [US3] Extend `src/core/inspect.ts` to include `ikChains` on `RigInspectionSummary` and optional `constraints` / `deformer` fields on `NodeTreeSummary` and `NodeInspectionDetail` (FR-009)
- [x] T017 [P] [US3] Extend `src/core/patch.ts` with rig ops (`set-rotation-limit`, `add-ik`, `remove-ik`, `set-deformer`), pose op (`solve-ik`), animation op (`solve-ik` at `time` with optional `easing`), sequential evaluation for multiple `solve-ik` ops, and `sanitizeIkChains()` cleanup on `delete-node` (FR-010)
- [x] T018 [P] [US3] Extend `DiagnosticCode` in `src/cli/types.ts` with `INVALID_ROTATION_LIMIT`, `DUPLICATE_IK_CHAIN_ID`, `INVALID_IK_CHAIN`, `DEGENERATE_IK_BONE`, `INVALID_DEFORMER_TARGET`, `INVALID_DEFORMER_BONE`, `INVALID_DEFORMER_FALLOFF`, `INVALID_PATH_DATA`, and `INACTIVE_DEFORMER_BONE` (FR-008)
- [x] T019 [US3] Update `src/cli/args.ts` (`parsePatchArgs()`) to parse `--set-rotation-limit`, `--add-ik`, `--remove-ik`, `--set-deformer`, `--solve-ik`, and `--bend` (at most once per preceding `--solve-ik`), validating flag syntax and rejecting standalone/duplicate `--bend` with `EXIT_USAGE_ERROR` (`2`) (FR-010)
- [x] T020 [US3] Update `src/cli/commands/validate.ts` to map all 7 new bracketed schema error codes, emit `DEGENERATE_IK_BONE` warning via `getIkChainRestLengths()` when rest `L1 <= 1e-6` or `L2 <= 1e-6`, and surface `INACTIVE_DEFORMER_BONE` evaluation warnings across rig, pose, and animation validation (failing `--strict`) (FR-008)
- [x] T021 [US3] Update `src/cli/commands/inspect.ts` to annotate constrained `GroupNode`s with `rot=[min,max]`, deformed `path` `ShapeNode`s with `deformer=[b1,b2,...]` (plus `falloff=X` when `falloff !== 1`), and render the `IK Chains (N):` summary footer in human output while preserving structured `--json` output (FR-009)
- [x] T022 [US3] Update `src/cli/commands/patch.ts` and `src/cli/index.ts` help text to wire new rig/pose/animation patch ops, enforce strict target/flag `EXIT_USAGE_ERROR` (`2`) guards (rig-only flags on pose/anim; `--solve-ik` on rig; `--solve-ik` without `--time` on anim; `--solve-ik` with `--time` or `--easing` on pose), load the referenced rig for `--solve-ik`, and preserve atomic write / `--dry-run` / `--json` semantics without touching `rig.vstudio.json` during pose/anim solves (FR-010)
- [x] T023 [P] [US3] Extend unit tests in `tests/unit/patch.test.ts`, `tests/unit/inspect.test.ts`, and `tests/unit/cliArgs.test.ts` for the new core patch ops, inspection summaries, and CLI argument parsing / exit-2 syntax guards (SC-003)
- [x] T024 [P] [US3] Extend `tests/integration/cliValidate.test.ts` covering valid rigs and all 9 new error/warning diagnostic codes (`INVALID_ROTATION_LIMIT`, `DUPLICATE_IK_CHAIN_ID`, `INVALID_IK_CHAIN`, `DEGENERATE_IK_BONE`, `INVALID_DEFORMER_TARGET`, `INVALID_DEFORMER_BONE`, `INVALID_DEFORMER_FALLOFF`, `INVALID_PATH_DATA`, `INACTIVE_DEFORMER_BONE`) including `--strict` exit code `1` (SC-003)
- [x] T025 [P] [US3] Extend `tests/integration/cliInspect.test.ts` verifying `rot=[min,max]`, `deformer=[b1,b2,...]`, `IK Chains` section in compact tree output, and structured `ikChains` / `constraints` / `deformer` in `--json` output (SC-003)
- [x] T026 [P] [US3] Extend `tests/integration/cliPatch.test.ts` verifying `--set-rotation-limit`, `--add-ik`, `--remove-ik`, `--set-deformer`, `--solve-ik` on `.pose.json` and `.anim.json` (including `--bend`, `--time`, `--easing`, `--dry-run`, `--json`), `rig.vstudio.json` immutability during pose/anim IK solves, and all `EXIT_USAGE_ERROR` (`2`) & `EXIT_DOMAIN_ERROR` (`1`) cases (SC-003)
- [x] T027 [P] [US3] Extend `tests/integration/cliRender.test.ts` verifying `vstudio render` outputs identical deformed paths and IK-solved frames across single SVG/PNG renders, `--contact-sheet`, and `--onion-skin` (SC-003)

**Checkpoint**: Full `vstudio` CLI parity (`validate`, `inspect`, `patch`, `render`) is complete and verified.

---

## Phase 5: User Story 4a — Bundled Character Upgrades (Priority: P2)

**Goal**: Upgrade both bundled showcase characters (**Pip the Bot** and **MonkeySee**) with `left_arm_ik` and `right_arm_ik` IK chains plus natural elbow rotation limits encompassing 100% of existing poses and animations.

**Independent Test**: Run `node bin/vstudio.mjs validate characters/ --strict` and `node bin/vstudio.mjs inspect characters/starter-mascot/rig.vstudio.json` / `characters/monkeysee/rig.vstudio.json`, confirming `0` errors and `0` warnings.

- [x] T028 [P] [US4] Upgrade `characters/starter-mascot/rig.vstudio.json` (Pip the Bot) with `left_forearm.constraints.rotation: { min: -45, max: 145 }`, `right_forearm.constraints.rotation: { min: -145, max: 45 }`, and `ikChains` (`left_arm_ik` with `bendDirection: 1`, `right_arm_ik` with `bendDirection: -1`) (FR-012)
- [x] T029 [P] [US4] Upgrade `characters/monkeysee/rig.vstudio.json` (MonkeySee) with `left_forearm.constraints.rotation: { min: -45, max: 145 }`, `right_forearm.constraints.rotation: { min: -145, max: 45 }`, and `ikChains` (`left_arm_ik` with `bendDirection: 1`, `right_arm_ik` with `bendDirection: -1`) (FR-012)
- [x] T030 [US4] Verify `vstudio validate characters/ --strict` passes with `0` errors and `0` warnings and add regression assertions in `tests/integration/cliValidate.test.ts` confirming both bundled characters expose `left_arm_ik` / `right_arm_ik` and pass strict validation (SC-005)

**Checkpoint**: Both bundled characters ship with ready-to-use 2-bone arm IK and natural elbow constraints.

---

## Phase 6: User Story 4b — Visual Editor UI (Bones & IK Overlay, IK Target Dragging, Rig-Mode Inspector) (Priority: P2)

**Goal**: Deliver the interactive web editor experience: **Show Bones & IK (`B`)** overlay, live IK Target handle dragging in Pose/Animation modes with single-undo commits and zero rig mutations, rotation-limit clamping on canvas/Inspector edits, and Rig-mode Inspector controls for Rotation Limits, Curve Deformers, and IK Chains.

**Independent Test**: Build web bundle (`npm run build`), launch editor, press `B` to toggle skeleton sticks + IK Target handles, drag `right_hand` IK Target in Pose and Animation modes verifying live arm solving within elbow limits, single-step Undo, and untouched `rig.vstudio.json`; verify Rig-mode Inspector Rotation Limits, Curve Deformer, and IK Chains controls.

- [x] T031 [US4] Update `src/editor/state/useStudioStore.ts` to add `showBonesOverlay` boolean state + `toggleBonesOverlay()`, Rig-mode actions (`setNodeRotationConstraint`, `setShapeDeformer`, `addIkChain`, `removeIkChain`, `toggleIkChain`, `flipIkChainBend`), single-undo Pose/Animation IK drag preview & commit actions (`applyIkRotationsPreview` / `commitIkRotations`), and `sanitizeIkChains()` integration in `deleteSelectedNode()`, `ungroupSelectedNode()`, and `reparentNode()` (FR-010, FR-011)
- [x] T032 [P] [US4] Update `src/App.tsx` to bind keyboard shortcut `B` (case-insensitive, active across Rig/Pose/Animation modes, guarded against `<input>`, `<textarea>`, `<select>`, `contentEditable`, and `Ctrl`/`Cmd`/`Alt` modifiers, non-conflicting with `V`/`R`/`S`/`P`/`A`/`N`/`O`) to `toggleBonesOverlay()` (FR-011, Edge Cases)
- [x] T033 [P] [US4] Update `src/editor/components/TopBar.tsx` to add the **Bones & IK (`B`)** toggle button in the canvas toolbar reflecting `showBonesOverlay` active state (FR-011)
- [x] T034 [US4] Update `src/editor/components/CanvasViewport.tsx` to: (a) render `evaluated.deformedPathD ?? g.d` on both path shapes and `<clipPath>` elements; (b) clamp interactive rotation drags to `constraints.rotation` when defined on a `GroupNode`; (c) render the **Bones & IK** SVG overlay (parent→child visible `GroupNode` world pivot sticks + circular IK Target handles at each enabled `IkChain`'s effector world pivot); and (d) enable live IK Target handle dragging via `solveTwoBoneIk()` in Pose and Animation modes with a single Undo snapshot on `pointerup` while keeping handles read-only visual indicators in Rig mode (FR-007, FR-011)
- [x] T035 [US4] Update `src/editor/components/InspectorPanel.tsx` to: (a) clamp numeric rotation edits to `constraints.rotation` when defined on a `GroupNode`; and (b) add Rig-mode Inspector sections for **Rotation Limits** (`Min °` / `Max °` + enable/clear on `GroupNode`), **Curve Deformer** (ordered `GroupNode` bone-chain add/remove/reorder picker + `falloff` input on `path` `ShapeNode`), and **IK Chains** summary list (enable/disable toggle, **Flip Bend** `1 ↔ -1` button, and remove button) (FR-011)

**Checkpoint**: Web editor UI is complete, type-safe, and respects round-trip safety across Rig, Pose, and Animation modes.

---

## Phase 7: Polish & End-to-End Verification

**Purpose**: Final verification across typecheck, full test suite, production builds, CLI workflows, and Constitution compliance.

- [x] T036 Run full verification suite: `npm run typecheck`, `npm test` (all unit + CLI integration tests), `npm run build` (web + CLI bundles), and `node bin/vstudio.mjs validate characters/ --strict`, verifying `0` errors, `0` warnings, and zero changes to `package.json` runtime/dev dependencies (SC-001–SC-005)
- [x] T037 Verify every item `CHK001`–`CHK038` in `specs/007-ik-constraints-deformers/checklists/requirements.md` against the implemented code and mark completed items accurately

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Foundational)**: No dependencies — MUST complete first (`T001` → `T002` → `T003`, then `T004`/`T005` in parallel).
- **Phase 2 (US1 — IK & Rotation Limits)**: Depends on Phase 1 (`T006` → `T007`, then `T008`/`T009` in parallel).
- **Phase 3 (US2 — Curve Deformers & Rendering)**: Depends on Phase 1 (`T010` → `T011` → `T012`, then `T013`/`T014`/`T015` in parallel). Can run in parallel with Phase 2 except both touch `src/core/evaluate.ts` (`T007` before `T011`).
- **Phase 4 (US3 — CLI Parity)**: Depends on Phases 1, 2, and 3 (`T016`/`T017`/`T018` in parallel → `T019`/`T020`/`T021`/`T022` → `T023`–`T027` in parallel).
- **Phase 5 (US4a — Character Upgrades)**: Depends on Phase 4 (`T028`/`T029` in parallel → `T030`).
- **Phase 6 (US4b — Visual Editor UI)**: Depends on Phases 1, 2, and 3 (`T031` → `T032`/`T033`/`T034`/`T035`).
- **Phase 7 (Polish & E2E Verification)**: Depends on all prior phases (`T036` → `T037`).

### Parallel Opportunities

- **Phase 1**: `T004` (`schema.test.ts`) and `T005` (`tree.test.ts`) in parallel after `T001`–`T003`.
- **Phase 2 & 3**: `T006` (`ik.ts`) and `T010` (`deformer.ts`) have zero overlap and can be authored concurrently; unit tests `T008`/`T009`/`T013`/`T014`/`T015` can run in parallel.
- **Phase 4**: `T016` (`core/inspect.ts`), `T017` (`core/patch.ts`), and `T018` (`cli/types.ts`) in parallel; all 5 test tasks `T023`–`T027` in parallel.
- **Phase 5**: `T028` (`starter-mascot`) and `T029` (`monkeysee`) in parallel.
- **Phase 6**: `T032` (`App.tsx`) and `T033` (`TopBar.tsx`) in parallel after `T031` (`useStudioStore.ts`).
