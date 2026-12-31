# Feature Specification: Inverse Kinematics (IK), Constraints & Deformers

**Feature Branch**: `007-ik-constraints-deformers`

**Created**: 2026-12-31

**Status**: Draft

**Input**: User description: "Inverse Kinematics (IK), Constraints & Deformers for Vector Studio: add optional joint rotation limits (`constraints.rotation`) on `GroupNode`, 2-bone analytical IK chains (`ikChains` on `RigDocument` + pure `src/core/ik.ts` law-of-cosines solver writing clean FK `rotation` overrides/keyframes), curve/bone Linear Blend Skinning deformers (`deformer` on `path` `ShapeNode` + pure `src/core/deformer.ts` populating `EvaluatedNode.deformedPathD` across Canvas, SVG export, contact sheets, and onion-skin rendering), full `vstudio` CLI parity (`validate`, `inspect`, `patch`, `render`), visual editor UI (`B` Show Bones & IK overlay, draggable IK Target handles in Pose/Animation modes, Rig-mode Inspector controls for Rotation Limits, Curve Deformer, and IK Chains), and character upgrades for Pip the Bot and MonkeySee—100% backward-compatible with `schemaVersion: \"1.0\"` and zero new runtime dependencies."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Joint Rotation Limits & 2-Bone Analytical IK (Priority: P1)

A core library consumer (web editor or `vstudio` CLI) enforces optional per-joint rotation limits (`constraints.rotation: { min, max }`) on any `GroupNode` during scene evaluation, interactive posing, and IK solving, and computes exact 2-bone analytical inverse kinematics (`solveTwoBoneIk` in `src/core/ik.ts`) for `ikChains` defined on a `RigDocument`—producing deterministic local `upperRotation` and `lowerRotation` values in degrees that write back as standard FK `rotation` overrides/keyframes into `.pose.json` or `.anim.json` without changing `schemaVersion: "1.0"`.

**Why this priority**: Joint constraints and 2-bone analytical IK are the mathematical foundation of natural limb posing (Constitution Principles III, IV, and VI). Solving IK in a pure, UI-independent module ensures the visual canvas, CLI `vstudio patch --solve-ik`, and automated tests produce identical, deterministic joint angles while keeping pose and animation files clean, human-readable FK transforms.

**Independent Test**: Run pure unit tests against `src/core/evaluate.ts` and `src/core/ik.ts` covering: rotation-limit clamping in `evaluateScene()` across rig rest transforms, pose overrides, and interpolated animation frames; analytical law-of-cosines `solveTwoBoneIk` across reachable targets (verifying world effector lands within `1e-3` px of target), over-extended targets (`d > L1 + L2`, clamping to straight reach toward target), under-extended targets (`d < |L1 - L2|`), `bendDirection: 1` vs `-1`, non-identity parent world transforms (translated/rotated/scaled torso or `body_root`), joint rotation-limit enforcement during IK solve, and degenerate inputs (zero-length bone, target on shoulder pivot).

**Acceptance Scenarios**:

1. **Given** a `GroupNode` with `constraints: { rotation: { min: -45, max: 145 } }`, **When** `evaluateScene()` evaluates a pose or animation frame requesting `rotation: 180` (or `-90`), **Then** the evaluated `localTransform.rotation` is deterministically clamped to `145` (or `-45`) without mutating the source rig, pose, or animation document.
2. **Given** a `RigDocument` with an `IkChain` `{ id: "right_arm_ik", name: "Right Arm IK", upperId: "right_upper_arm", lowerId: "right_forearm", effectorId: "right_hand", bendDirection: -1 }` and a reachable world target `(tx, ty)`, **When** `solveTwoBoneIk(rig, evaluated, "right_arm_ik", { x: tx, y: ty })` is called, **Then** it returns exact local `upperRotation` and `lowerRotation` (degrees) such that re-evaluating the rig with those two FK rotations places `right_hand`'s world pivot within `1e-3` px of `(tx, ty)` and bends in the requested `bendDirection`.
3. **Given** a world target beyond maximum reach (`d > L1 + L2`) or inside minimum reach (`d < |L1 - L2|`), **When** `solveTwoBoneIk` runs, **Then** it does not return `NaN`; it smoothly clamps to full extension pointing directly at the target (when over-extended) or maximum fold toward the target (when under-extended).
4. **Given** an IK chain whose `upperId` or `lowerId` has `constraints.rotation`, **When** `solveTwoBoneIk` computes a solution that would exceed either joint's `[min, max]` range, **Then** the solver enforces the limits deterministically (clamping `lowerRotation` first and re-aiming `upperRotation` toward the target within `upperId`'s own `[min, max]` range) and reports `clamped: true`.
5. **Given** a character whose parent `body_root` is translated, rotated, and uniformly scaled, **When** `solveTwoBoneIk` solves for a world target `(tx, ty)`, **Then** the solver accounts for the parent's full world transform and places `effectorId` accurately at `(tx, ty)`.

---

### User Story 2 - Curve / Bone Deformers (Priority: P1)

A core library consumer (web editor or `vstudio` CLI) attaches an optional curve/bone deformer (`deformer: { type: "curve", boneIds: string[], falloff?: number }`) to any `path` `ShapeNode` so its cubic bezier anchors and handles deform smoothly across a multi-bone chain using Linear Blend Skinning (LBS) in pure `src/core/deformer.ts`. `evaluateScene()` stores the deformed SVG `d` string in `EvaluatedNode.deformedPathD`, automatically driving identical rendering across `CanvasViewport`, `svgExport.ts`, `contactSheet.ts`, `vstudio render`, and `--onion-skin` with zero new runtime dependencies.

**Why this priority**: Rubber-hose limbs, seamless tails, and flexible hair strands require smooth vector deformation across multiple joints without introducing heavy mesh engines (Constitution Principles IV, V, and VI). Computing `deformedPathD` directly during scene evaluation guarantees 100% visual parity between the interactive canvas and headless CLI renders.

**Independent Test**: Run pure unit tests against `src/core/deformer.ts`, `src/core/evaluate.ts`, and `src/core/svgExport.ts` covering: rest-pose identity (when all bones are at rest transforms, `deformedPathD` matches the parsed/serialized rest `path.d` within `0.02` px); single-bone and multi-bone rigid/smooth bending (verifying anchors near bone 0 stay anchored to bone 0, anchors near bone N-1 follow bone N-1, and mid-chain anchors & cubic handles blend smoothly without kinks); `falloff` parameter responsiveness; world-to-shape-local round-trip under translated/rotated parent groups; non-deformed paths leaving `deformedPathD` undefined; and identical SVG output in `exportFrameToSvg`, `composeContactSheetSvg`, and `--onion-skin` ghost frames.

**Acceptance Scenarios**:

1. **Given** a `path` `ShapeNode` with `deformer: { type: "curve", boneIds: ["tail_base", "tail_mid", "tail_tip"] }` and all bones in their rest pose, **When** `evaluateScene()` runs, **Then** every bone delta matrix $D_i = W_i \cdot W_{i,\text{rest}}^{-1}$ equals the identity matrix and `EvaluatedNode.deformedPathD` matches the original rest path geometry.
2. **Given** the same deformed `path` `ShapeNode` with `tail_mid` rotated by `35°` and `tail_tip` rotated by `-25°`, **When** `evaluateScene()` runs, **Then** `deformPathByBones` transforms every anchor and cubic bezier handle (`inHandle`, `outHandle`) by the smooth, normalized bone-polyline weights, converts back into the shape's local coordinate space via $W_{\text{shape}}^{-1}$, and serializes the result to `EvaluatedNode.deformedPathD`.
3. **Given** an evaluated scene containing a deformed `path` `ShapeNode`, **When** rendered via `CanvasViewport`, `exportFrameToSvg`, `composeContactSheetSvg`, or `vstudio render --onion-skin`, **Then** every renderer emits `evaluatedNode.deformedPathD ?? shape.geometry.d` so live canvas, SVG export, PNG rasterization, contact sheets, and onion-skin ghosts all display the exact same deformed curve.
4. **Given** a `ShapeNode` with `deformer` that is also referenced by `clipBy` on another node, **When** `evaluateScene()` and `svgExport.ts` emit the `<clipPath>`, **Then** the `<clipPath>` uses the deformed `deformedPathD` so vector clipping stays aligned with the deformed silhouette.

---

### User Story 3 - CLI Support (`vstudio validate`, `inspect`, `patch`, `render`) (Priority: P2)

A coding agent validates, inspects, authors, and solves IK chains, joint rotation limits, and curve deformers entirely from the command line using `vstudio validate`, `vstudio inspect`, `vstudio patch`, and `vstudio render`, maintaining full parity with the visual editor and `vstudio`'s atomic write, `--dry-run`, `--json`, and exit-code contracts.

**Why this priority**: Vector Studio is agent-native (Constitution Principle I); agents need deterministic CLI commands to configure rig constraints/IK/deformers, verify rig integrity (`validate --strict`), inspect constrained joints/IK chains/deformers (`inspect`), and pose limbs via `--solve-ik` (`patch`) without hand-computing trigonometry.

**Independent Test**: Run CLI integration tests exercising: `vstudio validate` (valid configs + all new error/warning codes including `INVALID_ROTATION_LIMIT`, `INVALID_IK_CHAIN`, `DUPLICATE_IK_CHAIN_ID`, `DEGENERATE_IK_BONE`, `INVALID_DEFORMER_TARGET`, `INVALID_DEFORMER_BONE`, `INACTIVE_DEFORMER_BONE`); `vstudio inspect` (compact tree and `--json` output showing `ikChains`, `rot=[min,max]`, and `deformer=[b1,b2,...]`); `vstudio patch` on rig (`--set-rotation-limit`, `--add-ik`, `--remove-ik`, `--set-deformer`), pose (`--solve-ik <chainId>=<x>,<y> [--bend 1|-1]`), and animation (`--solve-ik <chainId>=<x>,<y> --time <t> [--bend 1|-1] [--easing <e>]`); and `vstudio render` verifying deformed paths and IK-solved frames render cleanly to SVG and PNG.

**Acceptance Scenarios**:

1. **Given** a rig with valid `constraints.rotation`, `ikChains`, and `deformer` definitions, **When** `vstudio validate <rig>` runs, **Then** it exits `0` with zero errors; **When** a rig contains `min > max`, duplicate IK chain IDs, broken `upperId → lowerId → effectorId` ancestry, a non-`GroupNode` IK member, a `deformer` on a non-`path` shape, `< 2` `boneIds`, missing/non-`GroupNode` `boneIds`, or invalid `path.d`, **Then** `vstudio validate` reports structured error diagnostics and exits `1`; **When** an IK bone has zero rest length, **Then** `vstudio validate` emits a `DEGENERATE_IK_BONE` warning (causing `--strict` to exit `1`).
2. **Given** a rig with `ikChains`, rotation-limited joints, and curve-deformed paths, **When** `vstudio inspect <rig>` (and `--json`) runs, **Then** the compact tree annotates constrained joints with `rot=[min,max]` and deformed paths with `deformer=[b1,b2,...]`, lists all `ikChains` in a dedicated summary section, and exposes structured `ikChains`, `constraints`, and `deformer` fields in `--json` output.
3. **Given** a `rig.vstudio.json`, **When** `vstudio patch` runs with `--set-rotation-limit <nodeId>=<min>,<max>|none`, `--add-ik <id>:<upperId>:<lowerId>:<effectorId>[:1|-1]`, `--remove-ik <id>`, or `--set-deformer <shapeId>=<b1,b2,...>[:<falloff>]|none`, **Then** the rig file is updated atomically (respecting `--dry-run` and `--json`) and re-validated before write.
4. **Given** a `.pose.json` or `.anim.json` referencing a rig with `ikChains`, **When** `vstudio patch <pose.json> --solve-ik <chainId>=<x>,<y> [--bend 1|-1]` or `vstudio patch <anim.json> --solve-ik <chainId>=<x>,<y> --time <t> [--bend 1|-1] [--easing <e>]` runs, **Then** the CLI solves 2-bone IK against the currently evaluated pose/frame and writes clean `upperId.rotation` and `lowerId.rotation` overrides/keyframes atomically without modifying `rig.vstudio.json`.
5. **Given** invalid CLI flag combinations (e.g., `--solve-ik` on `rig.vstudio.json`, `--solve-ik` without `--time` on `.anim.json`, `--solve-ik --time` on `.pose.json`, rig-only `--add-ik`/`--set-rotation-limit`/`--set-deformer` on a pose or animation, or malformed flag syntax), **When** invoked via `vstudio patch`, **Then** the CLI exits with `EXIT_USAGE_ERROR` (`2`) without writing any file.

---

### User Story 4 - Visual Editor UI (IK Target Dragging, Bone Overlay, Constraints UI) & Character Upgrades (Priority: P2)

A human animator toggles the **Show Bones & IK (`B`)** overlay on the canvas to view crisp skeleton sticks connecting parent→child group pivots and draggable circular **IK Target handles** at each enabled IK chain's effector. In Pose and Animation modes, dragging an IK target handle solves `upperId` and `lowerId` live (respecting joint rotation limits) with a single Undo snapshot and writes exclusively to `.pose.json` or `.anim.json`. In Rig mode, the Inspector exposes controls for **Rotation Limits** (`Min °` / `Max °`) on `GroupNode`, **Curve Deformer** bone-chain editing on `path` shapes, and **IK Chains** summary/flip-bend controls. Both bundled showcase characters (**Pip the Bot** and **MonkeySee**) are upgraded with `left_arm_ik` and `right_arm_ik` chains plus natural elbow rotation limits.

**Why this priority**: Direct manipulation of IK targets with visual skeleton feedback turns multi-joint arm posing from a two-step rotate-shoulder-then-elbow workflow into a single intuitive drag, while upgrading both bundled characters lets users and agents experience IK out of the box.

**Independent Test**: Open `characters/starter-mascot` and `characters/monkeysee` in the web editor: press `B` to toggle the **Bones & IK** overlay verifying skeleton sticks and IK target handles appear; switch to Pose or Animation mode and drag `right_hand`'s IK target handle verifying `right_upper_arm` and `right_forearm` solve smoothly in real time, obey elbow rotation limits, create a single Undo entry on pointer-up, and leave `rig.vstudio.json` completely untouched; switch to Rig mode and verify Inspector controls for Rotation Limits, Curve Deformer, and IK Chains (including flip-bend); run `vstudio validate characters/ --strict` verifying 0 errors and 0 warnings across both upgraded characters and all their existing poses and animations.

**Acceptance Scenarios**:

1. **Given** any character open in the web editor, **When** the user presses `B` (outside text inputs and without `Ctrl`/`Cmd`/`Alt`) or clicks the **Bones & IK** toolbar toggle, **Then** the canvas toggles a crisp skeleton overlay drawing parent→child pivot sticks plus circular **IK Target handles** at each enabled IK chain's effector world pivot.
2. **Given** Pose mode or Animation mode with an enabled IK chain visible, **When** the user drags an IK Target handle on the canvas, **Then** `solveTwoBoneIk` runs live on every pointer move, updating `upperId.rotation` and `lowerId.rotation` in `.pose.json` (Pose mode) or at `currentTime` in `.anim.json` (Animation mode), clamping to `constraints.rotation`, committing as a single Undo snapshot on pointer-up, and never modifying `rig.vstudio.json`.
3. **Given** Rig mode, **When** the user selects a `GroupNode`, **Then** the Inspector displays **Rotation Limits** (`Min °` / `Max °` inputs + enable/clear toggle) and an **IK Chains** section (showing chains with enable/disable and **Flip Bend** `1 ↔ -1` controls); **When** the user selects a `path` `ShapeNode`, **Then** the Inspector displays a **Curve Deformer** bone-chain display/editor allowing adding/removing/reordering `GroupNode` bone IDs and adjusting `falloff`.
4. **Given** Rig mode, **When** the user drags on an IK Target handle, **Then** IK target handles are rendered as read-only visual indicators (non-posing in Rig mode) so dragging in Rig mode never accidentally animates rest poses.
5. **Given** the upgraded `characters/starter-mascot/rig.vstudio.json` (Pip the Bot) and `characters/monkeysee/rig.vstudio.json` (MonkeySee), **When** `vstudio validate characters/ --strict` runs, **Then** every rig, pose, and animation validates with `0` errors and `0` warnings, and all existing poses and animations remain 100% within the configured elbow rotation limits.

---

### Edge Cases

- **Degenerate IK bone length (`L1 <= 1e-6` or `L2 <= 1e-6`)**:
  - `solveTwoBoneIk` MUST NOT divide by zero or return `NaN`. If `L1 <= 1e-6` and `L2 <= 1e-6`, it preserves current rotations (clamped to any limits) and reports `reachable: false`. If only one bone has length `> 1e-6`, it aims the non-zero bone directly toward the target (clamped to limits) and preserves the degenerate bone's rotation. `vstudio validate` emits a `DEGENERATE_IK_BONE` warning for any IK chain where rest `L1 <= 1e-6` or `L2 <= 1e-6`.
- **Target placed directly on the shoulder pivot (`distance <= 1e-6`)**:
  - When the target coincides with `upperId`'s world pivot (`d <= 1e-6`), `atan2(dy, dx)` is ill-defined. `solveTwoBoneIk` MUST preserve the upper bone's current local rotation (clamped to its limits) and fold the lower bone to maximum under-extension (`180 * bendDirection`, clamped to `lowerId`'s limits) rather than producing `NaN` or flipping arbitrarily.
- **Deleting or reparenting a node referenced by `ikChains` or `deformer` in Rig mode**:
  - Deleting a node (or any ancestor subtree containing it) in Rig mode or via `vstudio patch --delete-node`:
    - Removes any `IkChain` referencing a deleted `upperId`, `lowerId`, or `effectorId`.
    - Removes deleted bone IDs from any `ShapeNode.deformer.boneIds`; if fewer than `2` bone IDs remain on that shape, removes `shape.deformer` cleanly (preventing invalid dangling deformers).
  - Reparenting a node in Rig mode (`reparentNode`):
    - If reparenting breaks the direct parent-child chain (`lowerId` no longer direct child of `upperId`, or `effectorId` no longer direct child of `lowerId`), the broken `IkChain` is automatically pruned so the rig never enters an invalid state on disk.
- **`deformer` on a `path` shape inside an inactive swap-slot variant**:
  - When a deformed `ShapeNode` is inside an inactive swap-slot branch (`!inActiveBranch`), `evaluateScene()` skips computing `deformedPathD` (leaving it `undefined`), avoiding wasted work while keeping `vstudio validate` aware of its schema validity.
- **`deformer` when one or more referenced bones are inside an inactive swap-slot variant (or have a singular matrix)**:
  - If any bone in `deformer.boneIds` is not in an active swap-slot branch (`!boneEval.inActiveBranch`) during evaluation, `evaluateScene()` skips deformation for that shape (falling back cleanly to the rest `path.d` with `deformedPathD: undefined`) and emits a non-blocking `INACTIVE_DEFORMER_BONE` evaluation warning (mirroring `INACTIVE_CLIP_TARGET` from Feature 004).
  - If any bone's rest `worldMatrix` or the shape's current `worldMatrix` is non-invertible (determinant `|det| < 1e-12`, e.g., `scaleX === 0`), `deformPathByBones` falls back cleanly to the undeformed rest `path.d` without throwing or emitting `NaN`.
- **Interaction between `constraints.rotation` and `vstudio patch --set-transform` / `--set-keyframe` / interactive dragging**:
  - `constraints.rotation` is enforced at **evaluation time** (`evaluateScene()`), during **interactive canvas rotation & IK dragging**, and during **`solveTwoBoneIk`**.
  - On `vstudio patch --set-transform <nodeId> rotation=<deg>` (rig/pose) and `--set-keyframe <nodeId>.rotation@...` (animation): the CLI preserves the caller's explicit numeric value on disk (maintaining round-trip fidelity so agents can inspect/edit raw values), while `evaluateScene()` clamps deterministically at evaluation time, interactive canvas drags & Inspector numeric edits clamp to `[min, max]`, and `solveTwoBoneIk` / `vstudio patch --solve-ik` always output clamped rotations within `[min, max]`.
- **Keyboard shortcut `B` non-conflict**:
  - Existing shortcuts `V` (Move), `R` (Rotate), `S` (Scale), `P` (Pivot), `A` (Edit Path), `N` (Pen), and `O` (Onion Skin) remain completely untouched.
  - `B` toggles **Show Bones & IK** across all modes (Rig, Pose, Animation) and is ignored whenever focus is inside `<input>`, `<textarea>`, `<select>`, or `contentEditable`, or when `Ctrl`/`Cmd`/`Alt` modifiers are held.
- **Non-uniform parent scale on 2-bone IK**:
  - If an ancestor of `upperId` has non-uniform scale (`|scaleX| !== |scaleY|`), the solver transforms the target into `upperId`'s parent local space via `invertMatrix(parentWorldMatrix)` before solving in parent-local Euclidean coordinates, so the law-of-cosines geometry stays exact in parent space and maps cleanly through any parent transform (including non-uniform scale or mirror flip `scaleX: -1`).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST keep `RigDocument`, `PoseDocument`, and `AnimationDocument` 100% backward-compatible with `schemaVersion: "1.0"` and introduce **zero** new runtime dependencies. All new fields (`GroupNode.constraints`, `RigDocument.ikChains`, `ShapeNode.deformer`) MUST be optional so all pre-existing rig, pose, and animation files remain valid without migration.
- **FR-002**: System MUST extend `GroupNode` with optional `constraints?: NodeConstraints` where `NodeConstraints = { rotation?: RotationConstraint }` and `RotationConstraint = { min: number; max: number }` (both finite numbers in degrees with `min <= max`).
  - `evaluateScene()` MUST clamp a `GroupNode`'s effective `localTransform.rotation` to `[constraints.rotation.min, constraints.rotation.max]` before composing `localMatrix` (across rig rest pose, pose overrides, and interpolated animation frames).
- **FR-003**: System MUST extend `RigDocument` with optional `ikChains?: IkChain[]`, where each `IkChain` has `{ id: string; name: string; upperId: string; lowerId: string; effectorId: string; bendDirection: 1 | -1; enabled?: boolean }` (`enabled` defaults to `true` when omitted), requiring `upperId`, `lowerId`, and `effectorId` to be distinct `GroupNode` IDs in the rig where `lowerId` is a direct child of `upperId` and `effectorId` is a direct child of `lowerId`, and all `ikChains[].id` values are unique within the rig.
- **FR-004**: System MUST provide a pure, UI-independent 2-bone analytical IK solver module (`src/core/ik.ts`) implementing `solveTwoBoneIk(rig, evaluated, chainId, worldTarget, options?)`:
  - Computes bone lengths `L1` (distance from `upperId` pivot to `lowerId` pivot in `upperId`'s rest/current local frame) and `L2` (distance from `lowerId` pivot to `effectorId` pivot in `lowerId`'s local frame) accounting for any rest/current `x`/`y`/`scaleX`/`scaleY` offsets.
  - Transforms `worldTarget` into `upperId`'s parent coordinate space using `invertMatrix(parentWorldMatrix)`.
  - Solves exact local `upperRotation` and `lowerRotation` (in degrees, normalized cleanly and rounded to 4 decimal places without `-0`) via the law of cosines, respecting `bendDirection` (`1` = clockwise / positive elbow angle in SVG Y-down space, `-1` = counter-clockwise / negative elbow angle; overridable via `options.bendDirection`).
  - Handles over-extension (`d > L1 + L2`), under-extension (`d < |L1 - L2|`), zero-length bones (`L1 <= 1e-6` or `L2 <= 1e-6`), and target-on-pivot (`d <= 1e-6`) without `NaN` or exceptions.
  - Enforces `constraints.rotation` on both `lowerId` and `upperId` deterministically (clamping `lowerRotation` to `lowerId`'s limits first, then re-aiming `upperRotation` so the vector from shoulder to effector aligns with the target, and finally clamping `upperRotation` to `upperId`'s limits), returning `{ ok: true, upperId, lowerId, upperRotation, lowerRotation, reachable, clamped, effectorWorld }` or `{ ok: false, error }`.
- **FR-005**: System MUST extend `ShapeNode` with optional `deformer?: CurveDeformer` where `CurveDeformer = { type: "curve"; boneIds: string[]; falloff?: number }` (`boneIds.length >= 2`, each referencing an existing `GroupNode` ID in the rig; optional `falloff > 0`, default `1.0`). Only `ShapeNode`s with `geometry.kind === "path"` may define `deformer`.
- **FR-006**: System MUST provide a pure, UI-independent curve/bone deformer module (`src/core/deformer.ts`) implementing `deformPathByBones(pathD, shapeRestWorldMatrix, shapeCurrentWorldMatrix, bones, falloff?)`:
  - Parses `pathD` via `parseSvgPath` (returning `null` on invalid path).
  - Computes each bone's rest world pivot $P_{i,\text{rest}} = W_{i,\text{rest}} \cdot \text{pivot}_i$ and delta matrix $D_i = W_i \cdot W_{i,\text{rest}}^{-1}$.
  - For every anchor (`x, y`) and cubic control handle (`inHandle`, `outHandle`) in every subpath, transforms the rest local point into rest world space ($p_{\text{rest}} = W_{\text{shape,rest}} \cdot p_{\text{local}}$), computes normalized smooth weights $w_i \ge 0, \sum w_i = 1$ along the rest bone polyline (using segment-projection + smooth falloff kernel controlled by `falloff`), evaluates the Linear Blend Skinning world position $p_{\text{world}} = \sum_i w_i (D_i \cdot p_{\text{rest}})$, transforms back into the shape's current local space via $p'_{\text{local}} = W_{\text{shape}}^{-1} \cdot p_{\text{world}}$, and serializes the resulting `EditablePath` via `serializeSvgPath`.
- **FR-007**: `evaluateScene()` in `src/core/evaluate.ts` MUST compute `EvaluatedNode.deformedPathD?: string` for active-branch `path` `ShapeNode`s with a `deformer` (lazily caching or computing the rig's rest-pose bone/shape world matrices), emit an `INACTIVE_DEFORMER_BONE` warning (leaving `deformedPathD` undefined) if any referenced bone is in an inactive swap-slot branch, and ALL renderers (`CanvasViewport`, `svgExport.ts` including `<clipPath>` emission, `contactSheet.ts`, `vstudio render`, and `--onion-skin` ghosts) MUST render `evaluatedNode.deformedPathD ?? shape.geometry.d`.
- **FR-008**: Schema validation (`src/core/schema.ts`) and `vstudio validate` MUST validate:
  - `constraints.rotation`: both `min` and `max` are finite numbers and `min <= max` (error `INVALID_ROTATION_LIMIT`);
  - `ikChains`: unique `id`s (error `DUPLICATE_IK_CHAIN_ID`), valid `bendDirection` (`1` or `-1`), `upperId`/`lowerId`/`effectorId` exist as distinct `GroupNode`s with strict direct parent-child chain `upperId → lowerId → effectorId` (error `INVALID_IK_CHAIN`), and non-zero rest bone lengths (warning `DEGENERATE_IK_BONE` if `L1 <= 1e-6` or `L2 <= 1e-6`);
  - `deformer`: only on `ShapeNode` with `geometry.kind === "path"` (error `INVALID_DEFORMER_TARGET`), `type === "curve"`, `boneIds` array of `>= 2` unique existing `GroupNode` IDs (error `INVALID_DEFORMER_BONE`), optional `falloff` finite and `> 0` (error `INVALID_DEFORMER_FALLOFF`), and parseable `path.d` (error `INVALID_PATH_DATA`);
  - evaluation warning `INACTIVE_DEFORMER_BONE` surfaced in `vstudio validate` (failing `--strict` just like `INACTIVE_CLIP_TARGET`).
- **FR-009**: `vstudio inspect` MUST report `ikChains` (ID, name, `upperId → lowerId → effectorId`, `bendDirection`, `enabled`) in both text and `--json` output, annotate constrained `GroupNode`s with `rot=[min,max]` in compact tree output, and annotate deformed `path` `ShapeNode`s with `deformer=[b1,b2,...]` in compact tree output (and include `constraints` / `deformer` in `--json` node objects).
- **FR-010**: `vstudio patch` MUST support:
  - Rig-only operations (exit `2` on pose/animation targets):
    - `--set-rotation-limit <nodeId>=<min>,<max>|none` (repeatable);
    - `--add-ik <id>:<upperId>:<lowerId>:<effectorId>[:1|-1]` (repeatable, default bendDirection `1`, auto-generates readable `name` from `id`);
    - `--remove-ik <id>` (repeatable);
    - `--set-deformer <shapeId>=<b1,b2,...>[:<falloff>]|none` (repeatable, comma-separated bone IDs with optional `:<falloff>` defaulting to `1.0`, or `none` to clear);
  - Pose & Animation operations (exit `2` on rig targets):
    - `--solve-ik <chainId>=<x>,<y>` (repeatable) with optional `--bend 1|-1`, plus `--time <t>` (required on `.anim.json`, forbidden on `.pose.json`, exit `2` otherwise) and optional `--easing <e>` (animation only): loads the referenced rig, evaluates the current pose/frame, runs `solveTwoBoneIk`, and writes clean `upperId.rotation` and `lowerId.rotation` overrides (pose) or keyframes at `--time` (animation) atomically;
  - Automatic cleanup in `deleteNode` / `--delete-node`, `ungroupNode`, and `reparentNode` so deleting, ungrouping, or reparenting a node never leaves orphaned `ikChains` or `< 2`-bone `deformer` references;
  - Full compatibility with `--dry-run`, `--json`, and atomic file writes.
- **FR-011**: The web editor MUST add:
  - **Show Bones & IK (`B`)** toolbar toggle and keyboard shortcut (`B`, all modes, guarded against text inputs and `Ctrl`/`Cmd`/`Alt`, non-conflicting with `V`/`R`/`S`/`P`/`A`/`N`/`O`): renders crisp skeleton sticks connecting parent→child `GroupNode` world pivots and circular **IK Target handles** at each enabled `IkChain`'s effector world pivot;
  - Interactive **IK Target handle dragging** in Pose and Animation modes: solves `upperId` + `lowerId` live via `solveTwoBoneIk`, clamps to `constraints.rotation`, commits a single Undo snapshot on pointer-up, and writes strictly to `.pose.json` or `.anim.json` (read-only indicator in Rig mode);
  - Interactive canvas rotation drag and Inspector rotation input clamping when a `GroupNode` has `constraints.rotation`;
  - Rig-mode Inspector sections for:
    - **Rotation Limits** (`Min °` / `Max °` + Clear) on `GroupNode`;
    - **Curve Deformer** (bone-chain list with add/remove/reorder `GroupNode` picker and `falloff` input) on `path` `ShapeNode`;
    - **IK Chains** summary list (enable/disable toggle, **Flip Bend** `1 ↔ -1` button, and remove button) in Rig mode.
- **FR-012**: Bundled characters **Pip the Bot** (`characters/starter-mascot/rig.vstudio.json`) and **MonkeySee** (`characters/monkeysee/rig.vstudio.json`) MUST be upgraded with `left_arm_ik` (`left_upper_arm → left_forearm → left_hand`) and `right_arm_ik` (`right_upper_arm → right_forearm → right_hand`) IK chains plus natural elbow rotation limits on `left_forearm` and `right_forearm` that encompass 100% of their existing poses and animations, passing `vstudio validate characters/ --strict` with `0` errors and `0` warnings.

### Key Entities

- **Rotation Constraint (`RotationConstraint` / `NodeConstraints`)**: Optional per-`GroupNode` angular bounds `{ min: number; max: number }` (in degrees, `min <= max`) enforced deterministically during scene evaluation, canvas manipulation, and IK solving.
- **2-Bone IK Chain (`IkChain`)**: A rig-level semantic descriptor (`id`, `name`, `upperId`, `lowerId`, `effectorId`, `bendDirection: 1 | -1`, `enabled?: boolean`) identifying a 3-node parent→child→grandchild `GroupNode` limb for analytical 2-bone IK solving.
- **IK Solve Result (`SolveTwoBoneIkResult`)**: Output of `solveTwoBoneIk` containing local `upperRotation` and `lowerRotation` (degrees), `reachable` and `clamped` flags, and resulting `effectorWorld` coordinates (or `{ ok: false, error }` on failure).
- **Curve Deformer (`CurveDeformer`)**: Optional per-`path`-`ShapeNode` skinning descriptor (`{ type: "curve"; boneIds: string[]; falloff?: number }`) binding the path's bezier anchors and handles to an ordered chain of `>= 2` `GroupNode` bones via Linear Blend Skinning.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of pre-existing `schemaVersion: "1.0"` rig, pose, and animation files and all existing unit/CLI tests pass with zero regressions and zero new runtime dependencies.
- **SC-002**: Pure unit tests for `src/core/ik.ts`, `src/core/deformer.ts`, and `evaluateScene()` achieve 100% pass rate covering: analytical 2-bone IK accuracy (`< 1e-3` px effector error on reachable targets), over/under-extension clamping, `bendDirection` flipping, parent transform composition, rotation-limit enforcement, degenerate zero-length bones and target-on-pivot safety, curve deformer rest-pose identity (`< 0.02` px), smooth multi-bone LBS bending, `falloff` scaling, and inactive/singular bone fallbacks.
- **SC-003**: `vstudio validate`, `inspect`, `patch`, and `render` pass 100% of CLI integration tests for valid and invalid `constraints.rotation`, `ikChains`, and `deformer` configurations, `--solve-ik` on poses and animations, and rendered deformed SVGs/PNGs (including `--contact-sheet` and `--onion-skin`), with exact exit codes (`0`, `1`, `2`).
- **SC-004**: In the web editor, pressing `B` toggles skeleton sticks and IK Target handles; dragging an IK target handle in Pose or Animation mode solves both arm joints live within elbow limits, commits a single Undo step, and leaves `rig.vstudio.json` untouched; and Rig-mode Inspector controls cleanly author Rotation Limits, Curve Deformers, and IK Chain settings.
- **SC-005**: `vstudio validate characters/ --strict` passes with `0` errors and `0` warnings on both upgraded characters (**Pip the Bot** and **MonkeySee**) and all of their existing poses and animations.

## Assumptions

- **Schema Version Stability**: All new rig fields (`GroupNode.constraints`, `RigDocument.ikChains`, `ShapeNode.deformer`) are strictly optional; no new fields are added to `PoseDocument` or `AnimationDocument` (IK writes standard FK `rotation` overrides/keyframes), keeping `schemaVersion: "1.0"` 100% intact.
- **FK-Backed IK Storage**: Per Constitution Principles I and V (YAGNI), IK targets are NOT stored as separate IK-target animation tracks in v1; solving IK (via canvas drag or `vstudio patch --solve-ik`) writes clean, standard FK `rotation` overrides/keyframes on `upperId` and `lowerId`.
- **2-Bone Analytical Scope**: Multi-bone FABRIK/CCD solvers, pole vectors, look-at/aim constraints, and 2D triangle mesh cages are explicitly deferred out of scope for Feature 007.
- **Linear Blend Skinning on Bezier Control Points**: Deforming cubic bezier anchors and their `inHandle`/`outHandle` control points via LBS provides smooth, fast, artifact-free curve deformation for rubber-hose limbs, tails, and hair strands without subdividing paths or adding external geometry libraries.

## Clarifications

### Session 2026-12-31 (Autonomous Clarification Pass 1 — IK Math, Joint Limits & Curve Deformer LBS)

- **2-Bone IK Coordinate Space & Law-of-Cosines Convention**:
  - **Decision**: Solve 2-bone IK in `upperId`'s **parent coordinate space** by transforming `worldTarget` via `invertMatrix(parentWorldMatrix)`. Let $P_0$ be `upperId`'s pivot in parent space (including `upperId`'s local `x, y`), $v_1$ be the rest/unrotated vector from `upperId`'s pivot to `lowerId`'s pivot in `upperId`'s local space (length $L_1 = \|v_1\|$, base angle $\alpha_1 = \operatorname{atan2}(v_{1y}, v_{1x})$), and $v_2$ be the vector from `lowerId`'s pivot to `effectorId`'s pivot in `lowerId`'s local space (length $L_2 = \|v_2\|$, base angle $\alpha_2 = \operatorname{atan2}(v_{2y}, v_{2x})$). Using the law of cosines on distance $d = \operatorname{clamp}(\|T_{\text{parent}} - P_0\|, |L_1 - L_2|, L_1 + L_2)$:
    - $\cos\beta = \operatorname{clamp}\!\left(\frac{L_1^2 + d^2 - L_2^2}{2 L_1 d}, -1, 1\right)$, $\cos\gamma = \operatorname{clamp}\!\left(\frac{L_1^2 + L_2^2 - d^2}{2 L_1 L_2}, -1, 1\right)$.
    - Target angle $\theta_T = \operatorname{atan2}(T_y - P_{0y}, T_x - P_{0x})$.
    - With SVG Y-down positive-clockwise angles and `bendDirection` $s \in \{1, -1\}$:
      - `upperWorldLocal` = $\theta_T - s \cdot \arccos(\cos\beta) - \alpha_1$
      - `lowerRotation` = $s \cdot (\pi - \arccos(\cos\gamma)) + (\alpha_1 - \alpha_2)$ (normalized to `[-180, 180]` degrees before limit clamping).
  - **Rationale**: Solving in `upperId`'s parent space automatically handles arbitrary parent translation, rotation, and scale (including mirrored characters) while supporting limbs whose rest pose points in any direction (downward, sideways, diagonal)—not just along `+X`.
- **Joint Rotation Limit Enforcement During IK Solving**:
  - **Decision**: When `lowerId` has `constraints.rotation`, clamp `lowerRotation` to `[min, max]` first. If `lowerRotation` was clamped, recompute the resulting effective vector from `upperId` pivot to `effectorId` in `upperId`'s unrotated frame (length $L_{\text{eff}}$, angle $\alpha_{\text{eff}}$) and re-aim `upperRotation = normalizeDeg(θ_T - α_eff)` so the effector still lands as close as possible along the ray to the target. Finally, clamp `upperRotation` to `upperId.constraints.rotation` if present. Set `clamped = true` whenever either joint was clamped.
  - **Rationale**: Re-aiming the upper bone after elbow clamping prevents the limb from drifting off-angle when an elbow hits its natural stop, matching standard 2D character rigging behavior (Spine/Rive).
- **Curve Deformer Polyline Weighting & LBS Formula**:
  - **Decision**: For a `deformer` with ordered `boneIds` $[b_0, \dots, b_{n-1}]$ ($n \ge 2$), compute each bone's rest world pivot $Q_i = W_{i,\text{rest}} \cdot \text{pivot}_i$ and current delta matrix $D_i = W_i \cdot W_{i,\text{rest}}^{-1}$. For each rest world point $p_{\text{rest}} = W_{\text{shape,rest}} \cdot p_{\text{local}}$:
    - Project $p_{\text{rest}}$ onto each polyline segment $\overline{Q_k Q_{k+1}}$ ($k = 0 \dots n-2$) to find the closest point on the polyline, yielding a continuous chain parameter $u \in [0, n - 1]$ (where $u = k + t$, $t \in [0, 1]$).
    - Compute smooth Gaussian-like weights $w_i^{\text{raw}} = \exp\!\left(-\frac{(u - i)^2}{2 \sigma^2}\right)$ where $\sigma = 0.55 \cdot \text{falloff}$ (default `falloff = 1.0`), normalized so $\sum_{i=0}^{n-1} w_i = 1$.
    - Blend position via $p_{\text{world}} = \sum_{i=0}^{n-1} w_i (D_i \cdot p_{\text{rest}})$, then map into current shape-local space via $p'_{\text{local}} = W_{\text{shape}}^{-1} \cdot p_{\text{world}}$.
    - Apply identically to every anchor `(x, y)` and its optional `inHandle` and `outHandle` across all subpaths, then serialize with `serializeSvgPath`.
  - **Rationale**: Continuous polyline projection + normalized Gaussian weights guarantees $C^\infty$ smooth transitions across 2, 3, or more bones, exact identity at rest pose ($\sum w_i I p = p$), intuitive `falloff` control (smaller `falloff` = stiffer joints, larger `falloff` = smoother rubber-hose bend), and zero external dependencies.
- **Natural Elbow Rotation Limits for Pip the Bot & MonkeySee**:
  - **Decision**: Configure `left_arm_ik` (`left_upper_arm → left_forearm → left_hand`, `bendDirection: 1`) and `right_arm_ik` (`right_upper_arm → right_forearm → right_hand`, `bendDirection: -1`) on both characters, with symmetric elbow limits `left_forearm: { min: -45, max: 145 }` and `right_forearm: { min: -145, max: 45 }`.
  - **Rationale**: Verified across all existing poses and animations in `characters/starter-mascot` (`left_forearm` `[-18, 28]`, `right_forearm` `[-40, 18]`) and `characters/monkeysee` (`left_forearm` `[-22, 22]`, `right_forearm` `[-24, 22]`): every single existing pose and animation stays well inside `[-45, 145]` / `[-145, 45]`, while preventing unnatural backward elbow bending during interactive IK dragging.

### Session 2026-12-31 (Autonomous Clarification Pass 2 — Edge Cases, Deletion/Reparenting, Swap Slots & CLI Guards)

- **Degenerate IK Bone (`L1 === 0` or `L2 === 0`) & Target Exactly on Shoulder Pivot (`d === 0`)**:
  - **Decision**:
    - Treat bone length `<= 1e-6` as degenerate. If both `L1 <= 1e-6` and `L2 <= 1e-6`, return current local rotations (clamped to limits) with `reachable: false`. If only one bone is non-zero, aim that bone directly at the target (clamped to limits) and keep the zero-length bone's rotation. `vstudio validate` emits a `DEGENERATE_IK_BONE` warning for any IK chain where rest `L1 <= 1e-6` or `L2 <= 1e-6`.
    - When target distance `d <= 1e-6` (target directly on `upperId` pivot), preserve `upperId`'s current local rotation (clamped to limits) and set `lowerRotation` to `180 * bendDirection` (clamped to limits), avoiding `atan2(0, 0)` instability and `NaN`.
  - **Rationale**: Guarantees total mathematical safety across arbitrary user/agent drags and malformed/WIP rigs.
- **Deleting or Reparenting Nodes Referenced by `ikChains` or `deformer` in Rig Mode**:
  - **Decision**:
    - `deleteNode(rig, nodeId)` (used by both the web editor Rig mode and `vstudio patch --delete-node`) collects all removed IDs in the deleted subtree, prunes any `IkChain` referencing a removed `upperId`, `lowerId`, or `effectorId`, and strips removed IDs from every remaining `ShapeNode.deformer.boneIds` (removing `deformer` entirely if fewer than `2` bone IDs remain).
    - `reparentNode(rig, nodeId, newParentId)` verifies every `IkChain` afterward and prunes any chain whose direct parent-child ancestry (`upperId → lowerId → effectorId`) was broken.
  - **Rationale**: Guarantees Rig-mode structural edits never leave a `rig.vstudio.json` that fails `vstudio validate`.
- **Curve Deformer Interactions with Swap Slots (`slot: true`) & Non-Invertible Matrices**:
  - **Decision**:
    - If a deformed `ShapeNode` is inside an inactive swap-slot branch (`!inActiveBranch`), `evaluateScene()` skips computing `deformedPathD` without emitting a warning.
    - If an active-branch deformed `ShapeNode` references a bone in `deformer.boneIds` that is inside an inactive swap-slot branch (`!boneEval.inActiveBranch`), `evaluateScene()` skips deformation (leaving `deformedPathD: undefined` so the rest path renders safely) and emits a non-blocking `INACTIVE_DEFORMER_BONE` evaluation warning (surfaced by `vstudio validate`, matching `INACTIVE_CLIP_TARGET`).
    - If any bone's rest `worldMatrix` or the shape's current `worldMatrix` is singular (`|det| < 1e-12`), `deformPathByBones` returns `null` so `evaluateScene()` falls back cleanly to the rest `path.d`.
    - Duplicate bone IDs in `deformer.boneIds` are rejected at schema validation time (`INVALID_DEFORMER_BONE`).
  - **Rationale**: Prevents silent visual corruption or crashes when combining Feature 003 swap slots with Feature 007 curve deformers.
- **Interaction Between `constraints.rotation` and `vstudio patch --set-transform` / `--set-keyframe`**:
  - **Decision**:
    - `evaluateScene()` ALWAYS clamps effective `localTransform.rotation` to `[min, max]` when rendering/evaluating any rig, pose, or animation.
    - `vstudio patch --solve-ik` and interactive canvas drags/Inspector edits ALWAYS write clamped rotations within `[min, max]`.
    - `vstudio patch --set-transform` and `--set-keyframe` write the caller's requested numeric value as-is (preserving raw JSON round-trip fidelity and existing CLI behavior), while `evaluateScene()` clamps at runtime if the value lies outside `[min, max]`.
  - **Rationale**: Keeps `vstudio patch --set-transform` / `--set-keyframe` predictable and non-destructive (e.g., if a user temporarily tightens a limit and later widens it, raw keyframes aren't permanently overwritten), while guaranteeing rendered frames and IK solves always obey constraints.
- **Keyboard Shortcut `B` Non-Conflict & CLI Exit Codes**:
  - **Decision**:
    - Bind `B` (case-insensitive) to toggle **Show Bones & IK** across Rig, Pose, and Animation modes, strictly guarded against focus in `<input>`, `<textarea>`, `<select>`, or `contentEditable` and against `Ctrl`/`Cmd`/`Alt` modifiers. Existing shortcuts `V`, `R`, `S`, `P`, `A`, `N`, and `O` are completely unchanged.
    - In `vstudio patch`:
      - Rig-only flags (`--set-rotation-limit`, `--add-ik`, `--remove-ik`, `--set-deformer`) exit `2` (`EXIT_USAGE_ERROR`) on pose/animation targets; domain errors (unknown node ID, non-`GroupNode`, invalid ancestry, non-`path` shape) exit `1` (`EXIT_DOMAIN_ERROR`).
      - `--solve-ik` exits `2` on `rig.vstudio.json`, exits `2` on `.anim.json` without `--time`, exits `2` on `.pose.json` with `--time` or `--easing`, and exits `1` if the referenced `chainId` does not exist or is disabled/invalid.
  - **Rationale**: Strictly preserves `vstudio`'s exit-code contract (`0` = ok, `1` = domain error, `2` = usage error) and editor shortcut ergonomics.
