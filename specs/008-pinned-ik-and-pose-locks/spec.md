# Feature Specification: Pinned IK & Pose Joint Locks

**Feature Branch**: `008-pinned-ik-and-pose-locks`

**Created**: 2026-12-31

**Status**: Draft

**Input**: User description: "Pinned IK & Pose Joint Locks for Vector Studio: add optional pose joint translation locks (`constraints.lockTranslate` on `GroupNode` + pure `isNodeTranslateLocked` smart-default helper so connected joints like heads, elbows, knees, and feet cannot be accidentally detached in Pose/Animation modes while roots and floating shapes stay freely movable), world-space Pinned IK Targets (`solvePinnedIkAfterParentMove` in `src/core/ik.ts` with optional `keepEffectorLevel` flat-feet counter-rotation so dragging `body_root` down bends knees automatically while keeping feet glued flat on the floor and writes clean FK keyframes with a single Undo step), visual editor pin indicators, one-click 'Pin Feet' toggle, and Inspector pin/lock controls, plus full `vstudio` CLI parity (`--set-translate-lock`, `--move-with-pins` + `--pin-ik` + `--keep-level`, `validate`/`inspect` support) and upgraded knee-bending crouch demos for MonkeySee and Monkey Main—100% backward-compatible with `schemaVersion: \"1.0\"` and zero new runtime dependencies."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Pose Joint Translation Locks (`constraints.lockTranslate` + Smart Default Lock) (Priority: P1)

An animator or agent posing a character in Pose or Animation mode is protected from accidentally detaching connected skeletal joints (head, torso, upper arms, forearms, legs, shins, feet, tail segments) when dragging with the Move (`V`) tool, while roots (`body_root`, `ground_shadow`), swap slots, and floating shapes (`left_eye_pupil`, `right_eye_pupil`) remain freely translatable by default. A pure helper `isNodeTranslateLocked(rig, nodeId)` determines lock state by honoring an explicit optional `GroupNode.constraints.lockTranslate` boolean when present and otherwise applying a safe structural smart default. In the web editor, Rig mode stays fully unlocked (and lets rig authors configure `constraints.lockTranslate`), while Pose/Animation mode locks `X`/`Y` inputs with a deliberate **Lock / Unlock Translate** toggle for intentional detachment and routes Move (`V`) drags on locked joints cleanly without ripping limbs off.

**Why this priority**: Preventing accidental joint detachment is the #1 daily usability issue in hierarchical 2D character posing (Constitution Principles III and IV). Putting the lock resolution rule in a pure, UI-independent helper guarantees deterministic behavior across the web editor, CLI, and automated tests while remaining 100% backward-compatible with every existing `schemaVersion: "1.0"` rig.

**Independent Test**: Run pure unit tests for `isNodeTranslateLocked(rig, nodeId)` covering explicit `lockTranslate: true`, explicit `lockTranslate: false`, and omitted `lockTranslate` across `rig.root`, direct children of `rig.root` (`body_root`, `ground_shadow`), `ShapeNode`s (`left_eye_pupil`), nested `slot: true` `GroupNode`s (`eyes`, `mouth`), and nested non-slot `GroupNode`s (`head`, `torso`, `left_upper_arm`, `left_forearm`, `left_leg`, `left_shin`, `left_foot`, `tail_base`); then verify in the web editor that dragging a locked non-effector limb with `V` in Pose/Animation mode does not modify `x`/`y`, dragging a locked IK effector routes to IK drag, clicking **Unlock Translate** in the Inspector enables `X`/`Y` translation without mutating `rig.vstudio.json`, and Rig mode remains fully translatable with a `Lock Translate in Pose/Anim` control.

**Acceptance Scenarios**:

1. **Given** a `RigDocument` with no `constraints.lockTranslate` specified on any node, **When** `isNodeTranslateLocked(rig, nodeId)` is called, **Then** it returns `false` for `rig.root`, direct children of `rig.root` (`body_root`, `ground_shadow`), all `ShapeNode`s (`left_eye_pupil`), and nested `slot: true` `GroupNode`s (`eyes`, `mouth`), and returns `true` for all nested non-slot `GroupNode`s (`head`, `torso`, `left_upper_arm`, `left_forearm`, `left_leg`, `left_shin`, `left_foot`, `tail_base`).
2. **Given** a `GroupNode` with explicit `constraints: { lockTranslate: false }` (on a nested group like `head`) or `constraints: { lockTranslate: true }` (on a root child like `ground_shadow`), **When** `isNodeTranslateLocked(rig, nodeId)` is called, **Then** it honors the explicit boolean value over the smart default.
3. **Given** Pose or Animation mode in the web editor with the Move (`V`) tool active, **When** the user drags a translate-locked `GroupNode` that is NOT an enabled IK effector (e.g., `head` or `left_upper_arm`), **Then** the node's `x`/`y` coordinates are NOT modified; instead, the drag smoothly pivots the joint around its own world pivot (respecting `constraints.rotation`) and displays a subtle non-blocking `"Joint locked to pivot — unlock in Inspector to move"` status indicator.
4. **Given** Pose or Animation mode with the Move (`V`) tool active, **When** the user drags a translate-locked `GroupNode` that IS the `effectorId` of an enabled `IkChain` (e.g., `left_hand` or `left_foot`), **Then** the drag smoothly routes to live 2-bone IK target dragging for that chain rather than detaching the effector.
5. **Given** Pose or Animation mode with a translate-locked `GroupNode` selected, **When** the user views the Inspector, **Then** the `X` and `Y` numeric inputs are disabled with an adjacent **Unlock Translate** toggle button; clicking **Unlock Translate** enables `X`/`Y` editing and canvas translation for that node in the current session without modifying `rig.vstudio.json`.
6. **Given** Rig mode in the web editor, **When** any `GroupNode` is selected, **Then** canvas Move (`V`) and Inspector `X`/`Y` inputs remain fully unlocked, and the Inspector displays a **Pose/Anim Translate Lock** control (`Auto` / `Locked` / `Unlocked`) that writes or clears `constraints.lockTranslate` in `rig.vstudio.json`.

---

### User Story 2 - Pinned IK Targets & 1-Drag Knee-Bending Crouch (World-Space Foot/Hand Pinning) (Priority: P1)

An animator pins one or more enabled IK chains (such as `left_leg_ik` and `right_leg_ik`) to their current world-space effector positions (`targetWorld`) in transient editor state, optionally with `keepEffectorLevel: true` (default for leg/foot pins). When the animator moves or rotates `body_root` (or any ancestor of a pinned chain) in Pose or Animation mode, the pure solver `solvePinnedIkAfterParentMove(rig, evaluatedAfterMove, pinnedTargets, movedNodeIds?)` automatically re-solves every affected pinned `IkChain` via `solveTwoBoneIk`, keeps each pinned foot glued to its floor `targetWorld`, counter-rotates `effectorId` (`left_foot` / `right_foot`) to maintain its flat world angle (`initialEffectorWorldAngle`), and writes clean, standard FK overrides/keyframes (`body_root.x`/`y` + `upperId.rotation` + `lowerId.rotation` + optional `effectorId.rotation`) into `.pose.json` or `.anim.json` in a single Undo snapshot—never modifying `rig.vstudio.json`.

**Why this priority**: World-space foot/hand pinning turns multi-joint crouching, weight shifts, and planted-hand poses into a single intuitive drag of `body_root` while keeping the file format 100% clean, human-readable FK transforms (Constitution Principles I, II, IV, and VI).

**Independent Test**: Run pure unit tests against `solvePinnedIkAfterParentMove` in `src/core/ik.ts` using `characters/monkeysee/rig.vstudio.json` and synthetic rigs covering: moving `body_root` downward by `+24px` with `left_leg_ik` & `right_leg_ik` pinned verifying both feet stay within `1e-3` px of their initial `targetWorld` and knees bend symmetrically in their configured `bendDirection`; `keepEffectorLevel: true` verifying `left_foot` and `right_foot` world angles stay within `1e-3°` of `initialEffectorWorldAngle` (e.g., `0°` flat on the floor); rotating `body_root` while pinned; dragging `body_root` higher than maximum leg reach ($d > L_1 + L_2$) verifying smooth leg extension toward `targetWorld` with zero `NaN`s and seamless re-planting when lowered; `effectorId` rotation-limit clamping during `keepEffectorLevel`; and verifying transient pin state is never written to any JSON file.

**Acceptance Scenarios**:

1. **Given** `left_leg_ik` and `right_leg_ik` pinned at their rest-pose world effector positions with `keepEffectorLevel: true` and `initialEffectorWorldAngle: 0`, **When** `body_root` is translated downward by `y = +24` in Pose or Animation mode, **Then** `solvePinnedIkAfterParentMove` solves both chains so `left_foot` and `right_foot` remain within `1e-3` px of their pinned `targetWorld`, knees bend naturally according to each chain's `bendDirection`, and `left_foot` / `right_foot` are counter-rotated so their world angles remain within `1e-3°` of `0°` (flat on the floor).
2. **Given** an active pinned IK chain, **When** `body_root` (or an ancestor such as `torso`) is dragged or rotated in Pose or Animation mode and released, **Then** all resulting FK overrides (`body_root.x`/`y` + `upperId.rotation` + `lowerId.rotation` + `effectorId.rotation` when `keepEffectorLevel: true`) are written to `.pose.json` or `.anim.json` (at `currentTime`) as a single Undo snapshot, and `rig.vstudio.json` is never modified.
3. **Given** pinned leg IK chains, **When** `body_root` is dragged higher than full leg reach ($d > L_1 + L_2$), **Then** `solveTwoBoneIk` smoothly stretches both legs straight toward their pinned `targetWorld` coordinates without `NaN` or snapping (`reachable: false`), and as soon as `body_root` is dragged back within reach, both feet re-plant seamlessly at their exact `targetWorld` positions.
4. **Given** a pinned IK chain whose `effectorId` has `constraints.rotation`, **When** `keepEffectorLevel: true` computes a counter-rotation outside `[min, max]`, **Then** `effectorRotation` is clamped to `effectorId`'s `[min, max]` range and `effectorClamped: true` is reported without throwing.
5. **Given** a character with pinned IK targets in the web editor, **When** the user saves the pose or animation, **Then** `pinnedIkTargets` remains purely transient editor state and is never serialized to `rig.vstudio.json`, `.pose.json`, or `.anim.json`.

---

### User Story 3 - Visual Editor Pin Controls & Pin Indicators (Priority: P2)

A human animator sees clear visual pin indicators on the canvas for every pinned IK effector, can tap a one-click **"Pin Feet"** button in the toolbar to immediately pin/unpin all leg IK chains (with `keepEffectorLevel: true`) for instant 1-drag crouching, and can manage individual chain pins (**Pin / Unpin**, **Keep Flat**, and **Unpin All**) from the Inspector in Pose and Animation modes, with automatic cleanup of stale pins on character/document/mode switches.

**Why this priority**: Discoverable, 1-click controls ("Pin Feet" → drag monkey down → instant crouch) and unmistakable canvas pin badges make pinned IK immediately approachable without requiring users to hunt through menus or remember shortcuts.

**Independent Test**: Open `characters/monkeysee` in Pose mode in the web editor: click **Pin Feet** in the top/canvas toolbar verifying bright emerald/cyan thumbtack pin badges immediately appear on `left_foot` and `right_foot` (even if the `B` skeleton overlay was off); drag `body_root` downward verifying knees bend and feet remain flat on the floor in real time; open the Inspector verifying per-chain **Pin / Unpin**, **Keep Flat**, and **Unpin All** controls reflect live state; drag a pinned foot's IK handle directly verifying its pin `targetWorld` updates to the new position; hold `Shift` while dragging `body_root` verifying rigid translation of the crouched character without unpinning; switch characters verifying all stale pins clear automatically.

**Acceptance Scenarios**:

1. **Given** Pose or Animation mode on a character with enabled leg IK chains (`left_leg_ik`, `right_leg_ik`), **When** the user clicks the one-click **Pin Feet** toggle in the TopBar / floating canvas bar, **Then** all enabled leg/foot IK chains are pinned at their current evaluated world effector positions with `keepEffectorLevel: true`, the button highlights as active, and clicking it again unpins those leg chains.
2. **Given** one or more pinned IK chains in Pose or Animation mode, **When** rendered on the canvas, **Then** each pinned effector displays a distinct **pinned badge** (emerald/cyan thumbtack ring and pin glyph) at its `targetWorld`—visible even when the `B` **Show Bones & IK** overlay is toggled off—and visually distinguishable from unpinned IK handles.
3. **Given** Pose or Animation mode, **When** the user opens the Inspector's **IK Pins** section, **Then** each enabled `IkChain` displays a **Pin / Unpin** toggle and a **Keep Flat** (`keepEffectorLevel`) checkbox, and an **Unpin All** button appears whenever at least one chain is pinned.
4. **Given** a pinned IK chain, **When** the user directly drags that chain's own IK handle (or its translate-locked effector via Move `V`), **Then** the drag solves IK live AND updates that pin's stored `targetWorld` to the new effector world position so subsequent `body_root` drags stay anchored to the new placement.
5. **Given** active pins in the web editor, **When** the user switches characters, switches to a different pose/animation file, or switches into Rig mode, **Then** all transient `pinnedIkTargets` are automatically cleared so stale world coordinates never leak across contexts.

---

### User Story 4 - CLI Support (`vstudio patch` + `validate`/`inspect`) & Upgraded Crouch Demos (Priority: P2)

A coding agent configures `constraints.lockTranslate` on rigs (`vstudio patch <rig> --set-translate-lock <nodeId>=true|false|default`), validates and inspects translation locks (`vstudio validate`, `vstudio inspect`), and authors natural flat-footed knee-bending crouches in poses and animations in a single atomic command (`vstudio patch <pose|anim> --move-with-pins <nodeId>=<x>,<y> --pin-ik <chainId>[@<wx>,<wy>] [--pin-ik ...] [--keep-level] [--time <t>] [--easing <e>]`). Bundled showcase poses and animations—`characters/monkeysee/poses/crouch.pose.json`, `characters/monkey-main/poses/crouch.pose.json`, and the crouch anticipation keyframe of `characters/monkey-main/animations/celebrate.anim.json`—are upgraded using pinned foot IK so Monkey actually crouches with bent knees and flat planted feet.

**Why this priority**: Full CLI parity upholds Vector Studio's agent-native constitution (Principle I), enabling coding agents to author grounded crouches, weight shifts, and joint lock policies deterministically from the terminal, while upgraded demos immediately showcase the visual quality of pinned leg IK.

**Independent Test**: Run CLI integration tests for: `vstudio validate` rejecting non-boolean `constraints.lockTranslate` with `INVALID_TRANSLATE_LOCK` (exit `1`); `vstudio inspect` text and `--json` output showing explicit `lockTranslate` annotations; `vstudio patch <rig> --set-translate-lock head=false` and `head=default` (with `--dry-run` and `--json`); `vstudio patch <pose> --move-with-pins body_root=0,24 --pin-ik left_leg_ik --pin-ik right_leg_ik --keep-level` and the animation equivalent with `--time 0.28 --easing easeInOut`; invalid flag combinations exiting `2` (`EXIT_USAGE_ERROR`) and disabled/missing pinned chains exiting `1` (`EXIT_DOMAIN_ERROR`); and `vstudio validate characters/ --strict` + `vstudio render` on the upgraded crouch poses and `celebrate.anim.json`.

**Acceptance Scenarios**:

1. **Given** a `rig.vstudio.json`, **When** `vstudio patch <rig> --set-translate-lock <nodeId>=true|false|default` runs, **Then** `true`/`false` writes `constraints.lockTranslate` on the target `GroupNode`, `default` removes `constraints.lockTranslate` (pruning an empty `constraints: {}` object), the file is re-validated and written atomically, and using `--set-translate-lock` on a pose/animation exits `2` (`EXIT_USAGE_ERROR`) while targeting a non-existent node or `ShapeNode` exits `1` (`EXIT_DOMAIN_ERROR`).
2. **Given** a `.pose.json` referencing a rig with `left_leg_ik` and `right_leg_ik`, **When** `vstudio patch <pose.json> --move-with-pins body_root=0,24 --pin-ik left_leg_ik --pin-ik right_leg_ik --keep-level` runs, **Then** the CLI captures each pinned effector's pre-move world target (or uses explicit `@<wx>,<wy>` if provided), applies `body_root.x = 0, body_root.y = 24`, re-evaluates and runs `solvePinnedIkAfterParentMove`, and atomically writes `body_root.x`/`y`, `left_leg.rotation`, `left_shin.rotation`, `left_foot.rotation`, `right_leg.rotation`, `right_shin.rotation`, and `right_foot.rotation` without modifying `rig.vstudio.json`.
3. **Given** an `.anim.json` referencing a rig with leg IK chains, **When** `vstudio patch <anim.json> --move-with-pins body_root=0,18 --pin-ik left_leg_ik --pin-ik right_leg_ik --keep-level --time 0.28 --easing easeInOut` runs, **Then** the CLI evaluates the frame at `t = 0.28`, solves pinned IK after moving `body_root`, and upserts clean FK keyframes at `t = 0.28` with `easing: "easeInOut"` atomically.
4. **Given** invalid CLI usage (`--move-with-pins` on `rig.vstudio.json`, `--move-with-pins` without any `--pin-ik`, `--pin-ik` or `--keep-level` without `--move-with-pins`, `--move-with-pins` on `.anim.json` without `--time`, or `--move-with-pins` on `.pose.json` with `--time` or `--easing`), **When** invoked via `vstudio patch`, **Then** the CLI exits `2` (`EXIT_USAGE_ERROR`) without writing any file.
5. **Given** the upgraded `characters/monkeysee/poses/crouch.pose.json`, `characters/monkey-main/poses/crouch.pose.json`, and `characters/monkey-main/animations/celebrate.anim.json`, **When** `vstudio validate characters/ --strict` runs, **Then** all characters, poses, and animations pass with `0` errors and `0` warnings, and evaluating both crouch poses shows bent knees (`left_shin`/`right_shin` non-zero rotation) with feet planted flat near their rest floor height.

---

### Edge Cases

- **Pinning an IK chain then dragging that chain's own IK handle directly**:
  - Directly dragging a pinned chain's IK handle (or dragging its translate-locked effector with Move `V`) MUST solve IK to the pointer position AND update `pinnedIkTargets[chainId].targetWorld` to the newly solved `effectorWorld` (and if `keepEffectorLevel` is `true`, keep `effectorId` counter-rotated to `initialEffectorWorldAngle` during the drag). Subsequent `body_root` drags then keep the effector glued to its updated placement.
- **Pinning a disabled IK chain (`chain.enabled === false`)**:
  - In the web editor, disabled chains cannot be pinned (their Pin toggle is disabled with a clear tooltip) and are excluded from **Pin Feet**. If a rig hot-reloads with a previously pinned chain now disabled or removed, the editor prunes that chain from `pinnedIkTargets`.
  - In `solvePinnedIkAfterParentMove`, any pinned `chainId` that is missing or has `enabled === false` is skipped gracefully (reported in `skipped`) rather than throwing.
  - In `vstudio patch --move-with-pins ... --pin-ik <chainId>`, passing a missing or disabled `chainId` exits `1` (`EXIT_DOMAIN_ERROR`) with a clear diagnostic error.
- **Dragging `body_root` (or an ancestor) with `Shift` held vs normal drag**:
  - Normal drag of `body_root` (or any ancestor of a pinned chain) keeps pinned effectors anchored in world space by re-solving all affected pinned IK chains live.
  - Holding `Shift` while dragging `body_root` (or any ancestor) temporarily suspends pinned IK re-solving so the character moves rigidly as a unit; on pointer-up, each affected pin's `targetWorld` is shifted by the same world displacement so the pins remain valid at the character's new canvas location without needing to unpin and re-pin.
- **`keepEffectorLevel` when `effectorId` has `constraints.rotation` or under mirrored parent scale**:
  - When computing the flat-foot counter-rotation `rawEffectorRotation`, the solver accounts for the sign of `det(W_lower_new)` (handling horizontally flipped characters with `scaleX < 0`) and clamps `rawEffectorRotation` via `clampRotationToConstraint(rawEffectorRotation, effectorNode.constraints?.rotation)`, reporting `effectorClamped: true` if clamped.
- **Dragging `body_root` beyond leg reach ($d > L_1 + L_2$) or below floor ($d < |L_1 - L_2|$)**:
  - `solveTwoBoneIk` clamps target distance cleanly to `[|L1 - L2|, L1 + L2]` without `NaN`, stretching legs straight toward the floor when lifted too high and re-planting seamlessly the instant `body_root` returns within reach.
- **Existing `x`/`y` overrides or keyframes on translate-locked nodes**:
  - `constraints.lockTranslate` is an authoring/interaction guardrail, NOT a runtime transform eraser: `evaluateScene()` MUST continue evaluating existing `x`/`y` overrides and keyframes on translate-locked nodes unmodified so all 199 existing tests and all existing character poses/animations behave with 100% backward compatibility.
- **Non-ancestor move when pins are active**:
  - Moving or rotating a node that is NOT an ancestor of a pinned chain (e.g., rotating `head` or `tail_base` while feet are pinned) does NOT unnecessarily re-solve or overwrite unrelated leg rotation overrides/keyframes.
- **Animation timeline scrubbing with active pins**:
  - Scrubbing `currentTime` within the same `.anim.json` preserves active `pinnedIkTargets` (allowing an animator to pin feet at `t = 0`, scrub to `t = 0.28`, and drag `body_root` down to create a grounded crouch keyframe), while switching characters, switching pose/animation files, or entering Rig mode clears all pins.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST remain 100% backward-compatible with `schemaVersion: "1.0"` across `RigDocument`, `PoseDocument`, and `AnimationDocument` and introduce **zero** new runtime dependencies. `GroupNode.constraints.lockTranslate` MUST be optional, and `pinnedIkTargets` MUST remain transient runtime state never persisted to JSON files.
- **FR-002**: System MUST extend `NodeConstraints` in `src/core/types.ts` with optional `lockTranslate?: boolean` (valid on `GroupNode.constraints`).
- **FR-003**: System MUST provide a pure, UI-independent helper `isNodeTranslateLocked(rig: RigDocument, nodeId: string): boolean` in `src/core/ik.ts`:
  - Returns `false` if `nodeId` is not found in `rig`, if `nodeId === rig.root.id`, or if the node is a `ShapeNode`.
  - If `node.type === "group"` and `typeof node.constraints?.lockTranslate === "boolean"`, returns `node.constraints.lockTranslate`.
  - Otherwise (smart default): returns `false` if the `GroupNode` is a direct child of `rig.root` or has `node.slot === true`; returns `true` for all other nested `GroupNode`s.
- **FR-004**: System MUST provide pure, UI-independent world-angle and pinned-IK helpers in `src/core/ik.ts`:
  - `getNodeWorldAngle(worldMatrix: Matrix2D): number` returning the world-space rotation angle in degrees (normalized to `(-180, 180]`, handling mirrored matrices cleanly);
  - `isLegIkChain(chain: IkChain): boolean` deterministically identifying leg/foot IK chains (matching `/(?:^|[^a-z])(leg|foot|feet|shin|ankle)(?:$|[^a-z])/i` in `chain.id`, `chain.name`, or `chain.effectorId`—e.g. `left_leg_ik`, `right_leg_ik`, `left_foot`) for the one-click **Pin Feet** toggle and default `keepEffectorLevel` selection;
  - `solvePinnedIkAfterParentMove(rig, evaluatedAfterMove, pinnedTargets, movedNodeIds?)`:
    - Iterates active enabled `IkChain`s present in `pinnedTargets` (filtered to chains where at least one ID in `movedNodeIds` is an ancestor of `chain.upperId` or equals `chain.upperId`, when `movedNodeIds` is provided) in deterministic top-down hierarchy order.
    - Runs `solveTwoBoneIk(rig, evaluatedAfterMove, chain.id, pin.targetWorld)` for each affected chain.
    - When `pin.keepEffectorLevel === true`, computes `W_lower_new` from the solved `upperRotation` and `lowerRotation`, calculates the counter-rotation needed to maintain `pin.initialEffectorWorldAngle` (accounting for mirrored parent matrices where `det(W_lower_new) < 0`), clamps it against `effectorNode.constraints?.rotation` via `clampRotationToConstraint`, and rounds to 4 decimals without `-0`.
    - Returns structured per-chain results (`solved`: array of `{ chainId, upperId, lowerId, effectorId, upperRotation, lowerRotation, effectorRotation?, reachable, clamped, effectorClamped, effectorWorld }`; `skipped`: array of `{ chainId, reason }`) without mutating inputs or producing `NaN`.
- **FR-005**: Schema validation (`src/core/schema.ts`) and `vstudio validate` MUST validate `GroupNode.constraints.lockTranslate`: if present, it MUST be a `boolean` (otherwise emit error `INVALID_TRANSLATE_LOCK` and exit `1`). `evaluateScene()` MUST NOT strip or alter existing `x`/`y` overrides/keyframes on translate-locked nodes.
- **FR-006**: `vstudio inspect` MUST expose explicit `constraints.lockTranslate` in both compact tree output (annotating `GroupNode`s with `lockTranslate=true` or `lockTranslate=false` when explicitly set) and `--json` output (inside `node.constraints`).
- **FR-007**: `vstudio patch` MUST support:
  - Rig-only flag (exit `2` on pose/animation targets; exit `1` on unknown node or `ShapeNode`):
    - `--set-translate-lock <nodeId>=true|false|default` (repeatable): sets `constraints.lockTranslate` to `true`/`false`, or removes `constraints.lockTranslate` (pruning empty `constraints: {}`) when `default`.
  - Pose & Animation flags (exit `2` on rig targets or invalid flag combinations; exit `1` on unknown/disabled chain or unknown moved node):
    - `--move-with-pins <nodeId>=<x>,<y>` combined with one or more `--pin-ik <chainId>[@<wx>,<wy>]` flags, optional `--keep-level` (defaults to `false` when omitted), plus `--time <t>` (required on `.anim.json`, forbidden on `.pose.json`) and optional `--easing <e>` (animation only).
    - Captures each pinned chain's pre-move `targetWorld` and `initialEffectorWorldAngle` from the currently evaluated pose/frame (overriding `targetWorld` with `@<wx>,<wy>` when explicitly given), applies `<nodeId>.x = <x>` and `<nodeId>.y = <y>`, re-evaluates, runs `solvePinnedIkAfterParentMove`, and writes `<nodeId>.x`/`y` plus each solved chain's `upperId.rotation`, `lowerId.rotation`, and (when `--keep-level`) `effectorId.rotation` atomically without modifying `rig.vstudio.json`.
  - Full compatibility with `--dry-run`, `--json`, and atomic file writes.
- **FR-008**: The web editor MUST implement Pose Joint Translation Locks in Pose & Animation modes:
  - Dragging a translate-locked `GroupNode` with Move (`V`) MUST NOT detach/translate it: if it is the `effectorId` of an enabled `IkChain`, route smoothly to IK target dragging for that chain; otherwise, pivot/rotate the joint cleanly around its world pivot (respecting `constraints.rotation`) and show a subtle non-blocking `"Joint locked to pivot — unlock in Inspector to move"` feedback pill.
  - Inspector `X`/`Y` inputs for a translate-locked node MUST be disabled until the user clicks the adjacent **Unlock Translate** toggle (session-only override in Pose/Animation mode; never modifies `rig.vstudio.json`).
  - Rig mode MUST stay fully unlocked for translation and expose a **Pose/Anim Translate Lock** (`Auto` / `Locked` / `Unlocked`) control on `GroupNode`s writing `constraints.lockTranslate` to `rig.vstudio.json`.
- **FR-009**: The web editor MUST implement Pinned IK Targets in Pose & Animation modes:
  - Maintain transient `pinnedIkTargets: Record<string, PinnedIkTarget>` in editor store state (cleared automatically on character switch, pose/animation file switch, Rig-mode switch, or chain deletion/disablement).
  - Re-solve affected pinned IK chains live via `solvePinnedIkAfterParentMove` whenever an ancestor (such as `body_root` or `torso`) is dragged or rotated on the canvas (unless `Shift` is held during a Move drag, which moves rigidly and translates affected pin `targetWorld` coordinates by the same world delta on pointer-up), committing all resulting FK overrides/keyframes as a single Undo snapshot and never modifying `rig.vstudio.json`.
  - Directly dragging a pinned chain's IK target handle (or its translate-locked effector via Move `V`) updates that pin's `targetWorld` to the new solved `effectorWorld`.
  - Render a distinct **pinned badge** (emerald/cyan thumbtack ring + pin glyph) on the canvas at each pinned chain's `targetWorld`, visible whenever any chain is pinned (even if `B` **Show Bones & IK** is off).
  - Provide a one-click **Pin Feet** toggle in the TopBar / floating canvas bar (when the rig has enabled leg IK chains) that pins/unpins all enabled leg IK chains with `keepEffectorLevel: true`, plus per-chain **Pin / Unpin**, **Keep Flat**, and **Unpin All** controls in the Pose/Animation Inspector.
- **FR-010**: Bundled demos `characters/monkeysee/poses/crouch.pose.json`, `characters/monkey-main/poses/crouch.pose.json`, and the crouch anticipation keyframe (`t = 0.28`) of `characters/monkey-main/animations/celebrate.anim.json` MUST be upgraded using pinned leg IK (`left_leg_ik`, `right_leg_ik`, `--keep-level`) so Monkey crouches with bent knees (`left_leg`, `left_shin`, `right_leg`, `right_shin`) and flat planted feet (`left_foot`, `right_foot`), passing `vstudio validate characters/ --strict` with `0` errors and `0` warnings.

### Key Entities

- **Translation Lock Constraint (`NodeConstraints.lockTranslate`)**: Optional boolean on `GroupNode.constraints` explicitly overriding the Pose/Animation translation lock smart default (`true` = locked, `false` = unlocked, `undefined` = smart default).
- **Pinned IK Target (`PinnedIkTarget`)**: Transient runtime pin descriptor `{ targetWorld: Point2D; keepEffectorLevel: boolean; initialEffectorWorldAngle: number }` keyed by `IkChain.id`, never persisted to project JSON files.
- **Pinned IK Solve Result (`SolvePinnedIkResult`)**: Structured output of `solvePinnedIkAfterParentMove` containing `solved` per-chain FK rotation updates (`upperRotation`, `lowerRotation`, optional `effectorRotation`, `reachable`, `clamped`, `effectorClamped`, `effectorWorld`) and `skipped` chain records.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of pre-existing `schemaVersion: "1.0"` rig, pose, and animation files and all 199 existing unit/CLI tests pass with zero regressions and zero new runtime dependencies.
- **SC-002**: Pure unit tests for `isNodeTranslateLocked`, `getNodeWorldAngle`, `isLegIkChain`, and `solvePinnedIkAfterParentMove` pass 100%, verifying `< 1e-3` px foot-pin accuracy on reachable crouches, `< 1e-3°` flat-foot world-angle stability under `keepEffectorLevel: true`, smooth over-extension stretch ($d > L_1 + L_2$) with zero `NaN`s and seamless re-planting, mirrored parent handling, `effectorId` rotation-limit clamping, and non-ancestor non-interference.
- **SC-003**: CLI integration tests for `vstudio validate` (`INVALID_TRANSLATE_LOCK`), `vstudio inspect` (`lockTranslate` text & `--json`), and `vstudio patch` (`--set-translate-lock`, `--move-with-pins` + `--pin-ik` + `--keep-level` on poses and animations, `--dry-run`, `--json`, and exit codes `0`/`1`/`2`) pass 100%.
- **SC-004**: In the web editor, tapping **Pin Feet** and dragging `body_root` downward produces a live knee-bending crouch with flat planted feet committed in a single Undo step without touching `rig.vstudio.json`; dragging a translate-locked joint never detaches it; and Inspector unlock/pin controls and canvas pin badges function cleanly across Pose, Animation, and Rig modes.
- **SC-005**: `vstudio validate characters/ --strict` passes with `0` errors and `0` warnings across all characters, including the upgraded `characters/monkeysee/poses/crouch.pose.json`, `characters/monkey-main/poses/crouch.pose.json`, and `characters/monkey-main/animations/celebrate.anim.json`.

## Assumptions

- **Schema Version Stability**: `constraints.lockTranslate` is strictly optional on `GroupNode`, and `pinnedIkTargets` is strictly transient runtime state (writing standard FK `rotation` overrides/keyframes on `upperId`, `lowerId`, and optionally `effectorId`), preserving `schemaVersion: "1.0"` without migration.
- **Existing Leg IK Chains**: All three bundled characters (`starter-mascot`, `monkeysee`, `monkey-main`) already define `left_leg_ik` (`left_leg → left_shin → left_foot`) and `right_leg_ik` (`right_leg → right_shin → right_foot`) chains, so **Pin Feet** and crouch upgrades work immediately on existing rigs.
- **Transient Pin Persistence Scope**: Persisting IK pin state across browser reloads or inside `.anim.json` tracks (IK/FK space-switching tracks) is explicitly deferred out of scope for Feature 008 (Constitution Principle V — YAGNI).

## Clarifications

### Session 2026-12-31 (Autonomous Clarification Pass 1 — Smart Default Lock, Pin Math & CLI Syntax)

- **Smart Default Rules for `isNodeTranslateLocked(rig, nodeId)`**:
  - **Decision**:
    1. If `nodeId` is missing, equals `rig.root.id`, or references a `ShapeNode` (at any depth, e.g., `left_eye_pupil`, `right_eye_pupil`), return `false` (unlocked).
    2. If `node.type === "group"` and `typeof node.constraints?.lockTranslate === "boolean"`, return `node.constraints.lockTranslate`.
    3. Otherwise (omitted/`undefined`), return `false` if `node` is a direct child of `rig.root` (`body_root`, `ground_shadow`) OR has `node.slot === true` (`eyes`, `mouth`); return `true` for all other nested `GroupNode`s (`head`, `torso`, `left_upper_arm`, `left_forearm`, `left_hand`, `left_leg`, `left_shin`, `left_foot`, `tail_base`, etc.).
  - **Rationale**: Protects every connected skeletal joint out of the box across all existing rigs without requiring manual migration, while keeping root movers, ground shadows, facial swap slots, and floating pupil shapes freely translatable.
- **Behavior When Dragging a Translate-Locked Joint with Move (`V`) in Pose/Animation Mode**:
  - **Decision**:
    - If the translate-locked `GroupNode` is the `effectorId` of an enabled `IkChain`, Move (`V`) drag seamlessly routes to IK target dragging for that chain (if multiple enabled chains share an effector, pick the first in `rig.ikChains`).
    - Otherwise, Move (`V`) drag does NOT modify `x`/`y`; it smoothly rotates/pivots the joint around its world pivot (clamped to `constraints.rotation`) and displays a subtle, non-blocking status pill (`"Joint locked to pivot — unlock in Inspector to move"`).
    - Clicking **Unlock Translate** in the Inspector adds `nodeId` to a transient per-session `unlockedTranslateNodes: Set<string>` in editor state (cleared on character/document/mode switch) so the user can deliberately translate `x`/`y` without mutating `rig.vstudio.json`.
  - **Rationale**: Eliminates both accidental limb detachment and "dead drag" frustration, while preserving Constitution Principle II (never mutating `rig.vstudio.json` during Pose/Animation editing).
- **Flat-Foot Counter-Rotation (`keepEffectorLevel`) Formula**:
  - **Decision**: Define `getNodeWorldAngle(m: Matrix2D): number` as `normalizeDeg(radToDeg(Math.atan2(m.b, m.a)))`. After `solveTwoBoneIk` yields `upperRotation` and `lowerRotation`, compose `W_lower_new = parentWorldMatrix * M_upper(upperRotation) * M_lower(lowerRotation)`. Compute `lowerWorldAngle = getNodeWorldAngle(W_lower_new)` and `det = W_lower_new.a * W_lower_new.d - W_lower_new.b * W_lower_new.c`. Because a mirrored parent (`det < 0`) reverses local positive rotation direction in world space, compute `rawDelta = normalizeDeg(pin.initialEffectorWorldAngle - lowerWorldAngle)` and `rawEffectorRotation = det < 0 ? normalizeDeg(-rawDelta) : rawDelta`, then clamp via `clampRotationToConstraint(rawEffectorRotation, effectorNode.constraints?.rotation)` and round to 4 decimals (`round4`, no `-0`).
  - **Rationale**: Guarantees exact `< 1e-3°` flat-foot leveling across arbitrary `body_root` rotations, non-zero parent rotations, and mirrored (`scaleX: -1`) characters, while respecting `effectorId.constraints.rotation`.
- **CLI Syntax for Pinned IK Moves (`vstudio patch`)**:
  - **Decision**: Use dedicated `--move-with-pins <nodeId>=<x>,<y>` paired with one or more `--pin-ik <chainId>[@<wx>,<wy>]` flags, optional `--keep-level` (boolean flag, defaults to `false` when omitted), plus `--time <t>` (required on `.anim.json`, forbidden on `.pose.json`) and optional `--easing <e>` (animation only).
    - Example (pose): `vstudio patch characters/monkeysee/poses/crouch.pose.json --move-with-pins body_root=0,24 --pin-ik left_leg_ik --pin-ik right_leg_ik --keep-level`
    - Example (animation): `vstudio patch characters/monkey-main/animations/celebrate.anim.json --move-with-pins body_root=0,18 --pin-ik left_leg_ik --pin-ik right_leg_ik --keep-level --time 0.28 --easing easeInOut`
  - **Rationale**: Dedicated `--move-with-pins` avoids all ambiguity with multi-node `--set-transform` / `--set-keyframe` operations, makes pre-move pin capture vs post-move IK solving explicit, supports optional `@<wx>,<wy>` explicit floor targets for idempotent re-runs on already-crouched files, and keeps CLI behavior explicit (`--keep-level` opt-in vs UI "Pin Feet" defaulting `keepEffectorLevel: true`).

### Session 2026-12-31 (Autonomous Clarification Pass 2 — Edge Cases, Pin Interactions, Validation & Backward Compatibility)

- **Dragging a Pinned IK Chain's Own Handle Directly**:
  - **Decision**: When the user drags the IK target handle of a chain that is already in `pinnedIkTargets` (either via the IK handle or via Move `V` on its translate-locked effector), the drag solves `solveTwoBoneIk` live, updates `pinnedIkTargets[chainId].targetWorld` to the newly solved `effectorWorld`, and (if `keepEffectorLevel` is `true`) counter-rotates `effectorId` to preserve `initialEffectorWorldAngle`.
  - **Rationale**: Lets animators reposition a planted foot or hand (e.g., taking a step or widening a stance) without having to unpin, drag, and re-pin.
- **Pinning or Referencing a Disabled IK Chain (`chain.enabled === false`)**:
  - **Decision**:
    - Web editor: disables the per-chain **Pin** button for disabled chains, excludes disabled chains from **Pin Feet**, and automatically prunes any pinned chain that becomes disabled or deleted on rig hot-reload.
    - Pure helper `solvePinnedIkAfterParentMove`: skips missing or disabled chains cleanly and records them in `skipped: [{ chainId, reason }]`.
    - CLI `vstudio patch --move-with-pins ... --pin-ik <chainId>`: fails with `EXIT_DOMAIN_ERROR` (`1`) if `<chainId>` does not exist or has `enabled === false`.
  - **Rationale**: Consistent, non-crashing behavior in the interactive UI and pure math layer, with strict fail-fast feedback in agent CLI scripts.
- **Dragging `body_root` with `Shift` Held vs Normal Drag**:
  - **Decision**: Normal Move (`V`) drag on `body_root` (or any ancestor of a pinned chain) re-solves all affected pinned IK chains in real time. Holding `Shift` during a Move (`V`) drag temporarily suspends pinned IK re-solving so the character translates rigidly; on pointer-up, each affected pin's `targetWorld` is offset by the exact world displacement `(deltaWorldX, deltaWorldY)` so pins stay synced at the new position.
  - **Rationale**: Gives animators an effortless way to reposition an already-crouched character across the stage without breaking their foot pins.
- **Effector Rotation Limits Under `keepEffectorLevel: true`**:
  - **Decision**: Always clamp the computed `effectorRotation` against `effectorNode.constraints?.rotation` using `clampRotationToConstraint`, setting `effectorClamped: true` when clamped. Never write an out-of-range ankle rotation.
  - **Rationale**: Ensures Feature 008's flat-foot counter-rotation strictly obeys Feature 007's joint rotation constraints.
- **`vstudio validate` & `vstudio inspect` Annotations for `lockTranslate`**:
  - **Decision**:
    - `src/core/schema.ts` validates that `GroupNode.constraints.lockTranslate`, when present, is a `boolean`; any non-boolean value emits error code `INVALID_TRANSLATE_LOCK` (`vstudio validate` exits `1`).
    - `vstudio inspect` compact tree annotates explicit `lockTranslate=true` / `lockTranslate=false` alongside `rot=[min,max]` on `GroupNode`s (omitting it when `undefined`/auto to keep trees concise), and `--json` includes `constraints.lockTranslate` in `node.constraints`.
  - **Rationale**: Keeps `inspect` output scannable for agents while exposing explicit overrides cleanly in both text and JSON formats.
- **Backward Compatibility with All 199 Existing Tests & `vstudio validate characters/ --strict`**:
  - **Decision**:
    - `evaluateScene()` does NOT zero out or block existing `x`/`y` overrides or keyframes on translate-locked nodes; translation lock is enforced at authoring/interaction time only.
    - All existing 199 tests remain green without modifying any pre-existing test expectations.
    - Upgraded crouch files (`characters/monkeysee/poses/crouch.pose.json`, `characters/monkey-main/poses/crouch.pose.json`, and `characters/monkey-main/animations/celebrate.anim.json`) use only standard `schemaVersion: "1.0"` FK overrides/keyframes and pass `vstudio validate characters/ --strict` with `0` errors and `0` warnings.
  - **Rationale**: Strictly honors Constitution Principles I, II, and VI and guarantees zero regressions across the entire repository.
