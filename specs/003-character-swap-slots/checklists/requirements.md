# Requirements & Verification Checklist: Character Swap Slots (Feature 003)

**Branch**: `003-character-swap-slots` | **Date**: 2026-12-31 | **Spec**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md)

---

## Functional Requirements (FR-001 – FR-016)

- [x] **FR-001 (`GroupNode` slot fields)**: `GroupNode` supports optional `slot?: boolean` and `activeVariant?: string` while staying `schemaVersion: "1.0"`.
- [x] **FR-002 (`RigDocumentSchema` validation)**:
  - [x] Rejects `activeVariant` when `slot !== true` with a clear JSON-path error on `activeVariant`.
  - [x] Rejects `activeVariant` on a `slot: true` group when it does not match any direct child `id` (including grandchild IDs or missing IDs).
  - [x] Accepts `slot: true` with omitted `activeVariant` (both empty and non-empty `children`).
- [x] **FR-003 (`PoseDocument` variant override)**:
  - [x] `PoseNodeOverride` supports optional `variant?: string` alongside `PartialTransform2D`.
  - [x] `prunePoseDocument()` retains entries that contain only `{ variant: "..." }` (prunes only when both `variant` and all transform properties are absent).
- [x] **FR-004 (`AnimationTrack` discriminated union)**:
  - [x] Supports `"property": "variant"` tracks with `{ time: number, value: string, easing?: EasingType }`.
  - [x] Preserves strict `value: number` validation for all six transform properties (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`).
- [x] **FR-005 (Evaluation precedence & step/hold)**:
  - [x] Precedence: animation `variant` track at `t` > pose `nodes[slotId].variant` > rig `node.activeVariant` > `node.children[0]?.id`.
  - [x] Discrete step/hold: `t < first.time` → `first.value`; otherwise latest keyframe with `time <= t`; ignores any non-step `easing`.
- [x] **FR-006 (Inactive subtree suppression)**:
  - [x] Only the resolved active direct child (subject to parent visibility and its own `visible` flag) evaluates with `effectiveVisible: true`.
  - [x] All inactive direct children and their descendants evaluate with `effectiveVisible: false` and are excluded from `drawOrder`, SVG export, PNG rendering, `--show-pivots`, and canvas hit-testing.
- [x] **FR-007 (Evaluation warnings & fallback)**:
  - [x] Emits non-blocking `INVALID_SLOT_TARGET` when pose/animation `variant` targets a non-slot node and ignores the override.
  - [x] Emits non-blocking `ORPHANED_VARIANT` (with `variantId`) when pose/animation `variant` references a nonexistent child ID and falls back to rig default.
- [x] **FR-008 (`vstudio validate`)**:
  - [x] Reports invalid rig `activeVariant` as `SCHEMA_ERROR` (exit `1`).
  - [x] Reports empty swap slots (`slot: true, children: []`) as `EMPTY_SLOT` warning (exit `0`, exit `1` under `--strict`).
  - [x] Reports pose/animation mismatches against resolved rig as `INVALID_SLOT_TARGET` or `ORPHANED_VARIANT` warnings (exit `0`, exit `1` under `--strict`).
- [x] **FR-009 (`vstudio inspect`)**:
  - [x] Human rig output annotates slots with `[slot: active=<id> | variants: <id1>, <id2>, ...]` or `[slot: empty]`.
  - [x] `--json` and `--node <id>` expose `slot`, `activeVariant`, and `variants`.
  - [x] Pose and animation inspection summaries surface variant overrides and `variant` tracks without dumping raw SVG path data.
- [x] **FR-010 (`vstudio patch`)**:
  - [x] `--set-variant <nodeId>=<variantId>` works on rigs (atomic; exit `1` on non-slot or invalid child) and poses (rig cross-check warnings; exit `1` under `--strict`).
  - [x] `--set-keyframe node=<id>,prop=variant,time=<t>,value=<variantId>` and `--delete-keyframe` work on animations, omitting `easing` on save and rejecting non-`step` easing with exit `1`.
- [x] **FR-011 (`vstudio render`)**:
  - [x] Single frames, sequences, and contact sheets render active variants identically to the web editor.
  - [x] `--show-pivots` omits pivot crosshairs for inactive variant sub-groups.
- [x] **FR-012 (Editor Rig Tree)**:
  - [x] Swap-slot groups show a `Slot` badge and active variant pill.
  - [x] Inactive variant children appear visually dimmed.
  - [x] Clicking a variant child's quick-activate control switches the active variant for the current mode (Rig, Pose, or Animation).
- [x] **FR-013 (Editor Inspector)**:
  - [x] Mode-aware **Active Variant** dropdown when a swap-slot group is selected (Rig edits `rig.vstudio.json`, Pose edits `.pose.json` with reset-to-default control, Animation upserts a `variant` keyframe at `currentTime`).
  - [x] Rig mode allows toggling `Swap Slot` on/off on any `GroupNode`.
  - [x] Pose and Animation variant changes NEVER modify `rig.vstudio.json`.
- [x] **FR-014 (Editor Rig-mode tree mutation invariants)**:
  - [x] Deleting or reparenting out the active variant child automatically reassigns `activeVariant` to `remaining[Math.min(removedIndex, remaining.length - 1)]?.id` (or `undefined` if empty).
  - [x] Reparenting a node into an empty swap slot sets `activeVariant` to that node's `id`; reparenting into a non-empty slot leaves `activeVariant` unchanged.
- [x] **FR-015 (Editor Timeline)**:
  - [x] Renders `nodeId · variant` tracks with visually distinct diamond keyframes and variant tooltips.
  - [x] Selecting a variant keyframe lets the user change its variant via dropdown, retime it, or delete it, and displays discrete `Step (hold)` timing instead of numeric easing options.
- [x] **FR-016 (Bundled characters)**:
  - [x] `characters/starter-mascot/`: `eyes` (`eyes_neutral`, `eyes_happy`, `eyes_blink`, `eyes_wide`) + `mouth` (`mouth_smile`, `mouth_open`, `mouth_o`) + updated `animations/wave.anim.json`.
  - [x] `characters/monkeysee/`: `eyes` (`eyes_neutral`, `eyes_blink`, `eyes_happy`) + `mouth` (`mouth_smile`, `mouth_open`, `mouth_excited`) + updated `animations/jump-cheer.anim.json`.

---

## Edge Cases

- [x] Empty swap slot (`slot: true, children: []`) with omitted `activeVariant` validates cleanly, renders nothing, and emits `EMPTY_SLOT` in `vstudio validate`.
- [x] Empty swap slot with non-empty `activeVariant` fails `RigDocumentSchema` with a clear error.
- [x] Non-empty swap slot with omitted `activeVariant` defaults to `children[0].id` during evaluation.
- [x] Active variant child with `visible: false` renders nothing (`effectiveVisible: false`) without falling back to another variant.
- [x] Nested swap slots: when an outer variant is inactive, the entire inner subtree (including any inner swap slot) has `effectiveVisible: false` and is omitted from `drawOrder`.
- [x] Hand-edited JSON with non-step `easing` on a `variant` keyframe parses cleanly, evaluates as discrete step/hold, and omits `easing` when re-saved via editor or `vstudio patch`.
- [x] Empty `keyframes: []` on a `variant` track applies no override (falls back to rig default) and is pruned on save/patch.
- [x] Selecting an inactive variant child in the Rig Tree shows its properties in the Inspector without activating it on canvas.
- [x] Unknown passthrough JSON fields on swap-slot groups, variant children, pose overrides, and variant keyframes survive round-trip save and `vstudio patch` untouched.

---

## Backward Compatibility

- [x] `schemaVersion` remains `"1.0"` across all rig, pose, and animation schemas.
- [x] 100% of pre-existing unit and integration tests pass without breaking changes.
- [x] Existing rigs without `slot` / `activeVariant` validate, evaluate, and round-trip serialize identically.
- [x] Upgraded `starter-mascot` and `monkeysee` rigs preserve all node IDs referenced by existing poses (`wave-high.pose.json`, `cheer.pose.json`) and animations (`idle.anim.json`), and pass `vstudio validate characters/ --strict` with 0 errors and 0 warnings.

---

## Constitution v1.1.0 Compliance

- [x] **Principle I (Agent-Native, Modular Files)**: All slot/variant state is stored cleanly in `rig.vstudio.json`, `*.pose.json`, and `*.anim.json` with semantic IDs.
- [x] **Principle II (Round-Trip Safety)**: Pose/Animation edits never write to `rig.vstudio.json`; passthrough metadata and 2-space formatting preserved.
- [x] **Principle III (Hierarchical Groups & Pivots)**: Slots are standard `GroupNode`s with full pivot/transform propagation.
- [x] **Principle IV (Character & Mascot North Star)**: Expressive facial swap slots demonstrated on both bundled mascots.
- [x] **Principle V (Lean, Incremental Slices / YAGNI)**: Zero new runtime dependencies; no speculative morphing or cross-fades.
- [x] **Principle VI (Deterministic Evaluation & Testability)**: Pure `src/core/` logic shared identically by web editor and `vstudio` CLI; `npm run typecheck`, `npm test`, and `npm run build` all pass.
