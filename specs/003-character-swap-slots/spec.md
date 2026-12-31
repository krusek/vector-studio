# Feature Specification: Character Swap Slots (Drawing Substitutions)

**Feature Branch**: `003-character-swap-slots`

**Created**: 2026-12-31

**Status**: Draft

**Input**: User description: "Character Swap Slots / Drawing Substitutions for Vector Studio: allow any GroupNode to act as a named swap slot whose direct children are mutually exclusive variants (expressions, mouths, hands, turnarounds), support variant overrides in poses and discrete step/hold variant tracks in animations, extend the `vstudio` CLI (`validate`, `inspect`, `patch`, `render`), add visual editor controls (Rig Tree, Inspector, Timeline), and upgrade the bundled Pip the Bot and MonkeySee characters with swappable eyes and mouths—100% backward-compatible with `schemaVersion: \"1.0\"`."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Named Swap Slots in `rig.vstudio.json` & Evaluation (Priority: P1)

A character author or coding agent defines swappable parts—such as facial expressions (`eyes`: `eyes_neutral`, `eyes_happy`, `eyes_blink`, `eyes_wide`), mouth shapes (`mouth`: `mouth_smile`, `mouth_open`, `mouth_o`), hand poses (`hand`: `hand_open`, `hand_fist`, `hand_point`), or turnaround views—directly inside `rig.vstudio.json` without introducing new container node types or breaking `schemaVersion: "1.0"`. Any `GroupNode` can opt in as a **Swap Slot** by setting `"slot": true` and `"activeVariant": "<childId>"`, where each direct child (`GroupNode` or `ShapeNode`) is a mutually exclusive named variant identified by its globally unique semantic `id` (and labeled in UIs by its human-readable `name`). During scene evaluation, canvas rendering, and SVG/PNG export, only the resolved active variant child (and its subtree) is visible and drawn; all inactive variant children remain inspectable and editable in the rig file without rendering or interfering with canvas hit-testing.

**Why this priority**: Swap slots in the rig schema and core evaluation engine are the foundational data model and runtime contract that poses, animations, CLI tooling, and visual editor UI all depend on.

**Independent Test**: Define a rig with a `slot: true` group containing three direct child variants (`mouth_smile`, `mouth_open`, `mouth_o`) and `activeVariant: "mouth_open"`, validate it against `RigDocumentSchema`, evaluate it with `evaluateScene` and `exportFrameToSvg`, and verify that only `mouth_open` is `effectiveVisible` and present in `drawOrder`/SVG output while `mouth_smile` and `mouth_o` are excluded; verify existing rigs without `slot` continue to validate and render identically.

**Acceptance Scenarios**:

1. **Given** a `GroupNode` in `rig.vstudio.json` with `"slot": true`, `"activeVariant": "mouth_open"`, and direct children `[mouth_smile, mouth_open, mouth_o]`, **When** the scene is evaluated and exported to SVG, **Then** only `mouth_open` (and its descendants) evaluates with `effectiveVisible: true` and renders in `drawOrder` and SVG output, while `mouth_smile` and `mouth_o` evaluate with `effectiveVisible: false` and are omitted from rendered output.
2. **Given** a `GroupNode` with `"slot": true` and non-empty `children` where `activeVariant` is omitted, **When** the rig is validated and evaluated, **Then** validation succeeds and evaluation defaults the active variant to the first direct child (`children[0].id`).
3. **Given** a `GroupNode` with `"slot": true` and `"activeVariant"` referencing an ID that is not a direct child (missing ID, or a nested grandchild ID), OR a non-slot `GroupNode` (`slot` omitted or `false`) that sets `activeVariant`, **When** `validateRig` runs, **Then** schema validation fails with a clear JSON-path error on `activeVariant`.
4. **Given** an existing `schemaVersion: "1.0"` rig without any `slot` fields, **When** validated, evaluated, and round-trip serialized, **Then** behavior and output are 100% identical to before this feature.

---

### User Story 2 - Keyframeable Variants in Poses (`.pose.json`) & Animations (`.anim.json`) (Priority: P1)

An animator or coding agent switches a character's expressions, mouth shapes, or hands across reusable poses and keyframed animations without ever modifying `rig.vstudio.json`. In a `.pose.json` file, any node entry can specify `"variant": "<variantId>"` alongside optional transform overrides (e.g., `"mouth": { "variant": "mouth_open" }`, `"eyes": { "variant": "eyes_happy", "y": -2 }`). In a `.anim.json` file, tracks with `"property": "variant"` hold keyframes with string `value`s (`{ "time": 0.4, "value": "eyes_blink" }`) evaluated with discrete **step/hold** semantics—holding the most recent keyframe `<= time` (or the first keyframe when `time < first.time`) with zero numeric interpolation. Both the web editor canvas, standalone SVG export, and headless `vstudio render` evaluate active variants identically via the shared pure core engine.

**Why this priority**: Drawing substitutions only unlock expressive animation (blinking, lip-sync, reactions) when poses and animation timelines can override and keyframe them cleanly in modular clip files (Constitution Principles I, II, IV, VI).

**Independent Test**: Load a rig with `eyes` and `mouth` swap slots, evaluate a `.pose.json` overriding `mouth.variant` to `"mouth_open"`, and evaluate a `.anim.json` with an `eyes` `variant` track (`t=0: eyes_neutral`, `t=0.4: eyes_blink`, `t=0.55: eyes_happy`) at `t=0`, `t=0.39`, `t=0.4`, `t=0.54`, `t=0.55`, and `t=1.2`; verify exact step/hold transitions in `evaluateScene`, `exportFrameToSvg`, and `vstudio render` (both single frames and contact sheets).

**Acceptance Scenarios**:

1. **Given** a `.pose.json` containing `"nodes": { "mouth": { "variant": "mouth_open" }, "eyes": { "variant": "eyes_happy", "y": -2 } }`, **When** the pose is evaluated against the rig, **Then** `mouth` renders `mouth_open`, `eyes` renders `eyes_happy` shifted by `y = -2`, and `rig.vstudio.json` remains untouched.
2. **Given** a `.anim.json` containing a track `{ "nodeId": "eyes", "property": "variant", "keyframes": [{ "time": 0.2, "value": "eyes_neutral" }, { "time": 0.6, "value": "eyes_blink" }, { "time": 0.75, "value": "eyes_happy" }] }`, **When** evaluated at `t = 0.0`, `t = 0.59`, `t = 0.6`, and `t = 1.0`, **Then** `eyes` resolves to `eyes_neutral` at `0.0` and `0.59`, `eyes_blink` at `0.6`, and `eyes_happy` at `1.0`.
3. **Given** a `.pose.json` or `.anim.json` whose `variant` override references a nonexistent variant ID (or targets a non-slot node), **When** evaluated, **Then** evaluation does not throw, emits a structured non-blocking warning (`ORPHANED_VARIANT` or `INVALID_SLOT_TARGET`), and falls back cleanly to the rig's default active variant (for a slot) or ignores the variant override (for a non-slot).
4. **Given** a `.anim.json` with variant tracks rendered via the web editor canvas, SVG export, and `vstudio render --contact-sheet`, **Then** all three outputs display the exact same active variant artwork at every sampled timestamp.

---

### User Story 3 - CLI Support (`vstudio validate`, `inspect`, `patch`, `render`) (Priority: P2)

A coding agent authors, inspects, validates, patches, and visually verifies swap-slot expressions entirely through the `vstudio` CLI. `vstudio validate` catches invalid `activeVariant` values on rigs as schema errors and flags pose/animation variant overrides that target non-slot nodes (`INVALID_SLOT_TARGET`) or nonexistent variant IDs (`ORPHANED_VARIANT`) as warnings (promoted to errors under `--strict`). `vstudio inspect` annotates every swap-slot group in compact human and `--json` output with its active variant and complete list of available variant IDs (e.g., `[slot: active=mouth_smile | variants: mouth_smile, mouth_open, mouth_o]`) so agents never have to read raw rig JSON to discover expression names. `vstudio patch` supports `--set-variant <nodeId>=<variantId>` on rigs and poses, and `--set-keyframe node=<id>,prop=variant,time=<t>,value=<variantId>` (plus `--delete-keyframe`) on animations. `vstudio render` renders active variants identically in single frames and contact sheets and omits pivot crosshairs for inactive variant sub-groups.

**Why this priority**: Keeps the autonomous agent loop (`inspect` → `patch` → `validate` → `render`) first-class for expressions and drawing substitutions without manual JSON editing.

**Independent Test**: Run `vstudio inspect characters/starter-mascot` (verify `[slot: active=... | variants: ...]` appears for `eyes` and `mouth`), run `vstudio patch` with `--set-variant` on a rig and pose and `--set-keyframe ... prop=variant` on an animation (both `--dry-run` and real write), run `vstudio validate --strict` on valid and broken variant references (verify `INVALID_SLOT_TARGET` and `ORPHANED_VARIANT` diagnostics and exit code `1`), and run `vstudio render --contact-sheet` to confirm rendered expression swaps.

**Acceptance Scenarios**:

1. **Given** a character folder with swap slots, **When** the agent runs `vstudio inspect <character-dir>`, **Then** swap-slot groups are annotated with `[slot: active=<id> | variants: <id1>, <id2>, ...]` in human output and include `slot: true`, `activeVariant`, and `variants` metadata in `--json` output; pose and animation summaries also display variant overrides and `variant` tracks.
2. **Given** a `.pose.json` or `.anim.json` that sets `variant` on a non-slot node or references an unknown variant ID, **When** the agent runs `vstudio validate <target>`, **Then** the CLI emits `INVALID_SLOT_TARGET` or `ORPHANED_VARIANT` warnings (exit `0` by default, exit `1` with `--strict`).
3. **Given** a rig or pose file, **When** the agent runs `vstudio patch <file> --set-variant mouth=mouth_open`, **Then** the rig's `activeVariant` or pose's `nodes.mouth.variant` updates atomically with deterministic formatting (or rejects with exit `1` on a rig if `mouth` is not a slot or `mouth_open` is not a direct child).
4. **Given** an animation file, **When** the agent runs `vstudio patch <anim> --set-keyframe node=eyes,prop=variant,time=0.4,value=eyes_blink`, **Then** the `eyes` / `variant` track is upserted in ascending time order with no numeric easing and saved deterministically.

---

### User Story 4 - Visual Editor UI & Bundled Character Expressions (Priority: P2)

A human artist or developer using the local web editor sees swap slots clearly in the Rig Tree, switches expressions effortlessly in the Inspector (mode-aware across Rig, Pose, and Animation modes), and edits variant keyframes on the Timeline. Both bundled characters—`characters/starter-mascot/` (Pip the Bot) and `characters/monkeysee/` (MonkeySee)—ship with expressive `eyes` and `mouth` swap slots and updated showcase animations (`wave.anim.json` blinking and smiling; `jump-cheer.anim.json` grinning excitedly in mid-air) while preserving 100% compatibility with existing poses, animations, and automated tests.

**Why this priority**: Gives human artists intuitive direct-manipulation controls for drawing substitutions and demonstrates the feature immediately out of the box on both bundled mascots.

**Independent Test**: Open `starter-mascot` and `monkeysee` in the web editor, verify `eyes` and `mouth` show `Slot` badges and active variant pills in the Rig Tree with inactive variant children dimmed, switch variants via the Inspector dropdown in Rig, Pose, and Animation modes (verifying only the active file is written), edit a variant keyframe's value and time in the Timeline's selected-keyframe bar, play `wave.anim.json` and `jump-cheer.anim.json` to observe live expression swaps, and run the full test suite (`npm test`) and `vstudio validate characters/ --strict` to confirm zero regressions.

**Acceptance Scenarios**:

1. **Given** a character with swap slots open in the web editor, **When** viewing the Rig Tree, **Then** each swap-slot group displays a `Slot` badge and active variant pill, inactive variant children appear visually dimmed, and clicking an inactive variant's quick-activate control switches the slot's active variant for the current mode.
2. **Given** a swap-slot group selected in the Inspector, **When** the user chooses a variant from the **Active Variant** dropdown:
   - in **Rig mode**, `node.activeVariant` updates in `rig.vstudio.json`;
   - in **Pose mode**, `pose.nodes[node.id].variant` updates in the active `.pose.json` without modifying `rig.vstudio.json`;
   - in **Animation mode**, a `variant` keyframe is inserted/updated at `currentTime` in the active `.anim.json` without modifying `rig.vstudio.json`.
3. **Given** an animation with a `variant` track open in the Timeline, **When** the user selects a variant diamond keyframe, **Then** the keyframe displays its variant tooltip, and the selected-keyframe bar lets the user change its variant via a dropdown, retime it, or delete it (with discrete `Step (hold)` timing indicated instead of numeric easing options).
4. **Given** the upgraded `characters/starter-mascot/` and `characters/monkeysee/` rigs and animations, **When** validated with `vstudio validate characters/ --strict` and tested with `npm test`, **Then** all files pass with zero errors and zero warnings and all existing + new tests pass.

---

### Edge Cases

- **Empty swap slot (`slot: true`, `children: []`)**: Valid in `rig.vstudio.json` when `activeVariant` is omitted/`undefined` (renders nothing; `vstudio validate` emits a non-blocking `EMPTY_SLOT` warning). If `activeVariant` is a non-empty string on an empty slot, schema validation fails with an error.
- **`activeVariant` omitted on a non-empty swap slot**: Valid; `evaluateScene` and UI resolve the default active variant to `children[0].id`.
- **`activeVariant` set on a non-slot group (`slot` omitted or `false`)**: Rejected by `RigDocumentSchema` with a clear error so typos (forgetting `"slot": true`) are caught immediately.
- **Deleting or reparenting the currently active variant child in Rig mode**: Automatically reassigns `slotGroup.activeVariant` to the next remaining direct child (`remaining[Math.min(removedIndex, remaining.length - 1)]?.id`), or clears `activeVariant` (`undefined`) if zero children remain.
- **Reparenting a node into a swap slot in Rig mode**: The moved node becomes a variant of that slot. If the slot was empty (`children.length === 0` before insertion), `activeVariant` is set to the new child's `id`; otherwise `activeVariant` stays unchanged so the canvas does not jump unexpectedly.
- **Inactive variant canvas hit-testing & pivot overlays**: Inactive variant children (and their descendants) evaluate with `effectiveVisible: false`, MUST NOT be hit-testable on the interactive canvas, MUST NOT appear in SVG/PNG output, and MUST NOT draw pivot crosshairs under `--show-pivots`.
- **Active variant child with `visible: false`**: If the resolved active variant child itself has `visible: false`, it evaluates with `effectiveVisible: false` (renders nothing) rather than silently falling back to another variant.
- **Nested swap slots**: A variant `GroupNode` inside a swap slot may itself contain another swap slot. When the outer variant is inactive, the entire inner subtree (including the inner slot) is skipped (`effectiveVisible: false`).
- **Non-step `easing` on `variant` keyframes**: Hand-edited JSON files containing an `easing` field (e.g., `"easeInOut"`) on a `variant` keyframe remain parseable and ALWAYS evaluate with discrete step/hold semantics (ignoring non-step easing). The editor and `vstudio patch` omit `easing` on saved `variant` keyframes; passing a non-`step` easing explicitly to `vstudio patch --set-keyframe ... prop=variant` fails with exit code `1`.
- **Timestamp before first `variant` keyframe or after last `variant` keyframe**: For `t < keyframes[0].time`, evaluates to `keyframes[0].value` (matching numeric track semantics); for `t >= keyframes[last].time`, holds `keyframes[last].value`. An empty `keyframes: []` array on a `variant` track applies no override (falls back to rig default) and is pruned on save/patch.
- **Pose override pruning with `variant`**: A node entry in `pose.nodes` containing only `{ "variant": "mouth_open" }` (no transform properties) MUST NOT be pruned as empty; it is only pruned when both `variant` and all transform properties are absent.
- **Unknown passthrough metadata preservation**: Extra custom JSON fields on swap-slot groups, variant children, pose overrides, and variant keyframes MUST survive round-trip save and `vstudio patch` untouched.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST extend `GroupNode` in `rig.vstudio.json` (remaining 100% backward-compatible with `schemaVersion: "1.0"`) with optional `slot?: boolean` and `activeVariant?: string`, where each direct child of a `slot: true` group represents a mutually exclusive variant identified by its unique node `id`.
- **FR-002**: `RigDocumentSchema` MUST reject any `GroupNode` where `activeVariant` is defined and `slot !== true`, and MUST reject any `slot: true` `GroupNode` where `activeVariant` is defined and does not match the `id` of one of its direct `children`.
- **FR-003**: System MUST extend `PoseDocument` (`nodes[nodeId]`) with an optional `variant?: string` field alongside optional transform overrides, preserving backward compatibility with `schemaVersion: "1.0"` and retaining entries that specify `variant` without transform properties during pruning.
- **FR-004**: System MUST extend `AnimationTrack` to support `"property": "variant"` tracks whose keyframes hold `{ time: number, value: string, easing?: EasingType }`, while preserving strict numeric `value: number` validation for all six transform properties (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`).
- **FR-005**: The pure scene evaluation engine (`evaluateScene`) MUST resolve each swap-slot group's active variant using deterministic precedence: (1) animation `variant` track at timestamp `t` (discrete step/hold: first keyframe if `t < first.time`, otherwise latest keyframe with `time <= t`), (2) pose `nodes[slotId].variant`, (3) rig `node.activeVariant`, (4) first direct child `node.children[0]?.id`.
- **FR-006**: During scene evaluation, for every `slot: true` group, only the direct child matching the resolved active variant ID MAY evaluate as `effectiveVisible: true` (subject to parent visibility and the child's own `visible` flag); all other direct children and their descendants MUST evaluate with `effectiveVisible: false` and MUST be excluded from `drawOrder`, SVG export, PNG rendering, pivot overlays, and canvas hit-testing.
- **FR-007**: When a pose or animation specifies a `variant` targeting a non-slot node or a variant ID that does not exist among the slot's direct children, `evaluateScene` MUST emit a non-blocking `EvaluationWarning` (`INVALID_SLOT_TARGET` or `ORPHANED_VARIANT`) and fall back to the rig's default active variant (for a slot) or ignore the variant override (for a non-slot).
- **FR-008**: `vstudio validate` MUST report invalid rig `activeVariant` configurations as schema `error`s, empty swap slots (`slot: true, children: []`) as non-blocking `EMPTY_SLOT` warnings, and pose/animation variant mismatches against the resolved rig as `INVALID_SLOT_TARGET` or `ORPHANED_VARIANT` warnings (promoted to exit code `1` under `--strict`).
- **FR-009**: `vstudio inspect` MUST annotate swap-slot groups in human output with `[slot: active=<id> | variants: <id1>, <id2>, ...]` (or `[slot: empty]`), expose `slot`, `activeVariant`, and `variants` in `--json` and `--node <id>` output, and summarize pose variant overrides and animation `variant` tracks in clip inspection output.
- **FR-010**: `vstudio patch` MUST support `--set-variant <nodeId>=<variantId>` on rig files (validating slot membership atomically; exit `1` on invalid target/variant) and pose files (upserting `nodes[nodeId].variant`, emitting warnings or failing under `--strict` if invalid against the resolved rig), and MUST support `prop=variant` in `--set-keyframe` and `--delete-keyframe` on animation files (omitting `easing` on save and rejecting non-`step` easing with exit `1`).
- **FR-011**: `vstudio render` MUST evaluate active variants identically to the web editor for rigs, poses, single animation frames, and contact sheets, and MUST omit pivot crosshairs for inactive variant sub-groups when `--show-pivots` is enabled.
- **FR-012**: The web editor's Rig Tree (`RigTreePanel`) MUST badge swap-slot groups with a `Slot` indicator and active variant pill, visually dim inactive variant children, and provide a quick-activate interaction on variant children that switches the active variant according to the current editor mode (Rig, Pose, or Animation).
- **FR-013**: The web editor's Inspector (`InspectorPanel`) MUST display a mode-aware **Active Variant** dropdown whenever a swap-slot group is selected (editing `rig.vstudio.json` in Rig mode, `.pose.json` with a reset-to-default control in Pose mode, or upserting a `variant` keyframe at `currentTime` in Animation mode) and MUST allow toggling `Swap Slot` on/off on any `GroupNode` in Rig mode while preserving round-trip safety (Pose and Animation edits never write to `rig.vstudio.json`).
- **FR-014**: The web editor's Rig-mode tree mutations (deleting a node or reparenting a node into/out of a swap slot) MUST keep `activeVariant` valid automatically (reassigning to an adjacent remaining child or clearing to `undefined` when empty).
- **FR-015**: The web editor's Timeline (`TimelinePanel`) MUST render `nodeId · variant` tracks with visually distinct diamond keyframes showing variant tooltips, and when a variant keyframe is selected, MUST allow changing its variant via a dropdown, retiming it, or deleting it while indicating discrete `Step (hold)` timing.
- **FR-016**: Both bundled characters MUST be upgraded with expressive swap slots and showcase expression animations while keeping all existing poses, animations, and tests valid:
  - `characters/starter-mascot/` (Pip the Bot): `eyes` swap slot (`eyes_neutral`, `eyes_happy`, `eyes_blink`, `eyes_wide`) and `mouth` swap slot (`mouth_smile`, `mouth_open`, `mouth_o`), plus updated `animations/wave.anim.json` with blinking and smiling expressions.
  - `characters/monkeysee/` (MonkeySee): `eyes` swap slot (`eyes_neutral`, `eyes_blink`, `eyes_happy`) and `mouth` swap slot (`mouth_smile`, `mouth_open`, `mouth_excited`), plus updated `animations/jump-cheer.anim.json` grinning excitedly in mid-air.

### Key Entities

- **Swap Slot (`GroupNode` with `slot: true`)**: A standard hierarchical group whose direct children are mutually exclusive drawing variants, carrying an optional default `activeVariant` (child `id`) and standard `pivot`/`transform`/`visible` properties that apply uniformly to whichever variant is active.
- **Variant Child (`RigNode`)**: Any direct child (`GroupNode` or `ShapeNode`) of a Swap Slot; identified globally by its unique semantic `id` and labeled in the UI by its human-readable `name`.
- **Pose Variant Override (`PoseNodeOverride.variant`)**: An optional string field on a pose's `nodes[nodeId]` record specifying which direct child variant of a swap slot is active in that pose.
- **Variant Animation Track (`AnimationTrack` with `property: "variant"`)**: A discrete step/hold keyframe track targeting a swap-slot `nodeId` with `{ time: number, value: string }` keyframes.
- **Slot Evaluation & Validation Diagnostics**: Structured warnings (`EMPTY_SLOT`, `INVALID_SLOT_TARGET`, `ORPHANED_VARIANT`) shared across core evaluation and `vstudio validate`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of pre-existing `schemaVersion: "1.0"` rig, pose, and animation files and unit tests continue to validate, evaluate, and pass without modification.
- **SC-002**: Core unit tests verify swap-slot schema validation, pose/animation variant precedence, discrete step/hold evaluation (before-first, exact-hit, between-keys, after-last), nested swap slots, fallback on orphaned variants, and identical SVG/PNG output across web and CLI renderers with 100% pass rate.
- **SC-003**: `vstudio validate characters/ --strict` passes with exit code `0`, zero errors, and zero warnings across both upgraded bundled characters (`starter-mascot` and `monkeysee`), and catches 100% of injected invalid `activeVariant`, `INVALID_SLOT_TARGET`, and `ORPHANED_VARIANT` defects with exit code `1`.
- **SC-004**: `vstudio inspect characters/starter-mascot` and `vstudio inspect characters/monkeysee` surface all `eyes` and `mouth` swap slots and their variant IDs in compact output without exposing raw SVG path strings.
- **SC-005**: A coding agent can author and visually verify a blink-and-smile expression sequence end-to-end using only `vstudio inspect` → `vstudio patch --set-keyframe ... prop=variant` → `vstudio validate --strict` → `vstudio render --contact-sheet`, completing in under 3 seconds.
- **SC-006**: A human user in the web editor can switch a character's expression in Rig, Pose, or Animation mode in ≤ 2 clicks (via Inspector dropdown or Rig Tree quick-activate) and scrub the timeline to see instantaneous, glitch-free variant swaps while leaving `rig.vstudio.json` untouched during Pose and Animation edits.

## Assumptions

- **Schema Version Stability**: Because `slot`, `activeVariant`, `PoseNodeOverride.variant`, and `property: "variant"` tracks are strictly additive and optional, `schemaVersion` remains `"1.0"` with zero breaking changes (per Constitution Technical Constraints).
- **Single Active Variant per Slot**: A swap slot activates at most one direct child at a time (classic Harmony / Animate / Spine drawing-substitution semantics). Additive overlays (such as blush or glasses layered simultaneously) are modeled as regular sibling nodes or separate swap slots.
- **Node ID Immutability in UI**: The visual editor edits human-readable `name`s rather than renaming semantic `id`s; therefore `activeVariant` references remain stable during normal Rig-mode editing (except node deletion and reparenting, which are handled automatically per FR-014).
- **No Cross-Fade / Morphing**: Variant swaps are strictly discrete (step/hold). Opacity cross-fades or vector path morphing between variants are out of scope for Feature `003` (YAGNI, Constitution Principle V).

## Clarifications

### Session 2026-12-31 (Autonomous Clarification Pass 1 — Core Representation & Semantics)

- **Swap-Slot Representation (`slot: true` + `activeVariant` referencing direct child `id` vs. separate `variants` map)**:
  - **Decision**: Use `slot?: boolean` and `activeVariant?: string` on `GroupNode`, where each direct child's globally unique `id` is its variant identifier and its `name` is the human-friendly label displayed in the UI.
  - **Rationale**: Requires zero new node container types, preserves the global unique-ID invariant across the rig tree, keeps all existing tree helpers (`findNodeById`, `updateNode`, `reparentNode`, `RigTreePanel`, `vstudio inspect --node <id>`, `vstudio patch`) working without special-case container paths, allows both single-shape (`ShapeNode`) and multi-shape (`GroupNode`) variants (plus nested swap slots), and is 100% backward-compatible with `schemaVersion: "1.0"`.
  - **Ergonomics for multi-part rigs**: Semantic IDs such as `eyes_neutral`, `eyes_happy`, `eyes_blink`, `mouth_smile`, `mouth_open`, `mouth_o` remain globally unique even when a rig has separate `left_eye` and `right_eye` slots (`left_eye_blink`, `right_eye_blink`), while the UI displays each child's concise `name` (`Neutral`, `Happy`, `Blink`) alongside its `id`.
- **Evaluation Precedence**:
  - **Decision**: Animation `variant` track (at time `t`, if track exists with >= 1 keyframe) > Pose `nodes[slotId].variant` (if defined) > Rig `node.activeVariant` (if defined) > `node.children[0]?.id` (if `children.length > 0`).
  - **Fallback on invalid override**: If a pose or animation specifies a `variant` ID that is not a direct child of the slot, emit `ORPHANED_VARIANT` and fall back to the rig's default (`node.activeVariant ?? node.children[0]?.id`) so the character does not lose its face/limb.
- **Discrete Step/Hold Timing for `variant` Tracks**:
  - **Decision**: `variant` tracks NEVER numerically interpolate. Given keyframes sorted by ascending `time`: if `t < keyframes[0].time`, return `keyframes[0].value`; otherwise return the `value` of the last keyframe with `time <= t`.
  - **Easing handling**: `easing` is optional on `variant` keyframes in the schema (for tolerance of hand-edited JSON), always ignored during evaluation (forced step/hold), omitted when written by the editor or `vstudio patch`, and rejected with exit code `1` if a non-`step` easing is explicitly passed to `vstudio patch --set-keyframe ... prop=variant`.

### Session 2026-12-31 (Autonomous Clarification Pass 2 — Edge Cases, UI & CLI Contracts)

- **Empty Slots & Omitted `activeVariant`**:
  - `slot: true` with `children: []` and omitted `activeVariant` is schema-valid (allows creating a slot before adding variants in Rig mode), evaluates to rendering nothing, and produces a non-blocking `EMPTY_SLOT` warning in `vstudio validate` (which becomes an error under `--strict`).
  - `slot: true` with `children: []` and a non-empty `activeVariant` string is a schema **error**.
  - `slot: true` with `children.length > 0` and omitted `activeVariant` is schema-valid and defaults at evaluation time to `children[0].id`.
  - `activeVariant` defined when `slot` is omitted or `false` is a schema **error**.
- **Rig-Mode Mutation Invariants (Delete, Reparent, Toggle Slot)**:
  - **Deleting or reparenting out** the currently active variant child automatically updates `slotGroup.activeVariant` to `remaining[Math.min(removedIndex, remaining.length - 1)]?.id`, or `undefined` if zero children remain.
  - **Reparenting into** a swap slot sets `activeVariant` to the moved child's `id` only if the slot previously had zero children (`children.length === 0`); otherwise keeps the current `activeVariant` unchanged.
  - **Toggling `slot` on/off** in the Inspector: enabling `slot` sets `activeVariant` to `children[0]?.id` (if not already set); disabling `slot` clears `activeVariant` to `undefined`.
- **Canvas Hit-Testing, Selection & Visibility**:
  - Inactive variant children (and their descendants) have `effectiveVisible: false`, are excluded from `drawOrder`, SVG export, PNG rendering, `--show-pivots`, and canvas pointer hit-testing.
  - If the resolved active variant child itself has `visible: false`, it renders as hidden (`effectiveVisible: false`) without falling back to another variant.
  - Selecting an inactive variant child in the Rig Tree highlights its properties in the Inspector (for inspection/editing) while keeping it hidden on canvas unless the user activates it via the Rig Tree quick-activate control or the parent slot's Active Variant dropdown.
- **CLI Diagnostic Codes & `vstudio patch` Contracts**:
  - `vstudio validate` diagnostic codes for swap slots:
    - Rig schema errors (exit `1`): invalid `activeVariant` (not a direct child, or set on non-slot group).
    - Warnings (exit `0`, exit `1` under `--strict`): `EMPTY_SLOT` (rig slot with 0 children), `INVALID_SLOT_TARGET` (pose/animation `variant` targeting a non-slot node), `ORPHANED_VARIANT` (pose/animation `variant` referencing an ID not among the slot's direct children).
  - `vstudio patch` syntax:
    - `--set-variant <nodeId>=<variantId>` (repeatable) on rigs and poses; on rigs, rejects non-slot targets or unknown direct children atomically with exit `1`; on poses, validates against the resolved rig (warning by default, exit `1` under `--strict`, matching existing orphaned-node semantics).
    - `--set-keyframe node=<id>,prop=variant,time=<t>,value=<variantId>` and `--delete-keyframe node=<id>,prop=variant,time=<t>` on animations, reusing the existing `1e-6`s timestamp upsert/match tolerance and ascending sort/pruning rules.
- **Bundled Character Backward Compatibility**:
  - Upgrading `characters/starter-mascot/` and `characters/monkeysee/` MUST preserve all existing node IDs targeted by existing poses (`poses/*.pose.json`), animations (`animations/*.anim.json`), and unit tests so every existing clip and test continues to pass with zero regressions.
