# Data Model & Contracts: Character Swap Slots (Feature 003)

**Branch**: `003-character-swap-slots` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

All additions are strictly optional/additive and remain **100% backward-compatible with `schemaVersion: "1.0"`**.

---

## 1. Core TypeScript Contracts (`src/core/types.ts`)

### 1.1 `GroupNode` Swap-Slot Fields

```ts
export interface GroupNode extends BaseRigNode {
  type: "group";
  children: RigNode[];
  /** When true, direct children are mutually exclusive drawing variants. */
  slot?: boolean;
  /** Semantic `id` of the default active direct child when `slot === true`. */
  activeVariant?: string;
}
```

### 1.2 `PoseNodeOverride` & `PoseDocument`

```ts
export interface PoseNodeOverride extends PartialTransform2D {
  /** Overrides the active variant child ID when targeting a `slot: true` GroupNode. */
  variant?: string;
}

export interface PoseDocument {
  schemaVersion: "1.0";
  type: "pose";
  name: string;
  rig: string;
  nodes: Record<string, PoseNodeOverride>;
}
```

### 1.3 Discriminated `AnimationTrack` Union

```ts
export type AnimationProperty = TransformProperty | "variant";

export const ANIMATION_PROPERTIES: readonly AnimationProperty[] = [
  ...TRANSFORM_PROPERTIES,
  "variant",
] as const;

export interface NumericKeyframe {
  time: number;
  value: number;
  easing?: EasingType;
}

/** Backwards-compatible alias for numeric keyframes. */
export type Keyframe = NumericKeyframe;

export interface VariantKeyframe {
  time: number;
  value: string;
  /** Accepted on parse for tolerance of hand-edited JSON; always ignored during evaluation (step/hold) and omitted on save. */
  easing?: EasingType;
}

export interface NumericAnimationTrack {
  nodeId: string;
  property: TransformProperty;
  keyframes: NumericKeyframe[];
}

export interface VariantAnimationTrack {
  nodeId: string;
  property: "variant";
  keyframes: VariantKeyframe[];
}

export type AnimationTrack = NumericAnimationTrack | VariantAnimationTrack;
```

### 1.4 `EvaluatedNode` & `EvaluationWarning`

```ts
export interface EvaluatedNode {
  id: string;
  node: RigNode;
  parentId: string | null;
  localTransform: Transform2D;
  localMatrix: Matrix2D;
  worldMatrix: Matrix2D;
  effectiveOpacity: number;
  effectiveVisible: boolean;
  /** Resolved active variant child ID for `slot: true` GroupNodes (undefined if empty or non-slot). */
  resolvedVariant?: string;
}

export type EvaluationWarningCode =
  | "ORPHANED_NODE"
  | "INVALID_SLOT_TARGET"
  | "ORPHANED_VARIANT";

export interface EvaluationWarning {
  code: EvaluationWarningCode;
  nodeId: string;
  source: "pose" | "animation";
  message: string;
  /** Present on `ORPHANED_VARIANT` warnings. */
  variantId?: string;
}
```

---

## 2. Zod Validation Schemas (`src/core/schema.ts`)

### 2.1 `GroupNodeSchema` & `RigDocumentSchema`

```ts
export const GroupNodeSchema: z.ZodType<GroupNode, z.ZodTypeDef, unknown> =
  z.lazy(() =>
    z
      .object({
        ...BaseNodeFields,
        type: z.literal("group"),
        children: z.array(RigNodeSchema),
        slot: z.boolean().optional(),
        activeVariant: z
          .string()
          .min(1, "activeVariant must be a non-empty string")
          .optional(),
      })
      .passthrough(),
  );
```

Additional checks inside `RigDocumentSchema.superRefine((doc, ctx) => ...)`:

1. **Non-slot with `activeVariant`** (error):
   - If `node.type === "group" && node.activeVariant !== undefined && node.slot !== true`:
     - `path: [...path, "activeVariant"]`
     - `message: 'activeVariant cannot be set on non-slot group "<id>" (set "slot": true to enable swap slot)'`
2. **Slot with invalid `activeVariant`** (error):
   - If `node.type === "group" && node.slot === true && node.activeVariant !== undefined`:
     - Let `directChildIds = new Set(node.children.map((c) => c.id))`.
     - If `!directChildIds.has(node.activeVariant)`:
       - `path: [...path, "activeVariant"]`
       - `message: 'activeVariant "<v>" on swap slot "<id>" does not match any direct child id'`
3. **Omitted `activeVariant` on `slot: true`**:
   - Valid whether `children` is empty or non-empty. (Empty slots emit a non-blocking `EMPTY_SLOT` warning in `vstudio validate`, not a schema error.)

### 2.2 `PoseNodeOverrideSchema`

```ts
export const PoseNodeOverrideSchema = PartialTransform2DSchema.extend({
  variant: z.string().min(1, "variant must be a non-empty string").optional(),
}).passthrough();

export const PoseDocumentSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    type: z.literal("pose"),
    name: z.string().min(1),
    rig: z.string().min(1),
    nodes: z.record(z.string().min(1), PoseNodeOverrideSchema),
  })
  .passthrough();
```

### 2.3 Discriminated `AnimationTrackSchema`

```ts
export const NumericKeyframeSchema = z
  .object({
    time: finiteNumber.min(0, "Keyframe time must be >= 0"),
    value: finiteNumber,
    easing: EasingTypeSchema.optional(),
  })
  .passthrough();

export const KeyframeSchema = NumericKeyframeSchema;

export const VariantKeyframeSchema = z
  .object({
    time: finiteNumber.min(0, "Keyframe time must be >= 0"),
    value: z.string().min(1, "Variant keyframe value must be a non-empty string"),
    easing: EasingTypeSchema.optional(),
  })
  .passthrough();

const makeNumericTrackSchema = <P extends TransformProperty>(prop: P) =>
  z
    .object({
      nodeId: z.string().min(1),
      property: z.literal(prop),
      keyframes: z.array(NumericKeyframeSchema),
    })
    .passthrough();

export const VariantAnimationTrackSchema = z
  .object({
    nodeId: z.string().min(1),
    property: z.literal("variant"),
    keyframes: z.array(VariantKeyframeSchema),
  })
  .passthrough();

export const AnimationTrackSchema = z.discriminatedUnion("property", [
  makeNumericTrackSchema("x"),
  makeNumericTrackSchema("y"),
  makeNumericTrackSchema("rotation"),
  makeNumericTrackSchema("scaleX"),
  makeNumericTrackSchema("scaleY"),
  makeNumericTrackSchema("opacity"),
  VariantAnimationTrackSchema,
]);
```

Using `z.discriminatedUnion("property", ...)` guarantees:
- Numeric tracks (`x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`) strictly require `value: finiteNumber`.
- Variant tracks (`"variant"`) strictly require `value: z.string().min(1)`.
- Unknown passthrough fields on both tracks and keyframes are preserved.
- Invalid `property` values produce clear Zod discriminated-union errors.

---

## 3. Evaluation Semantics (`src/core/evaluate.ts`)

### 3.1 Discrete Step/Hold Variant Track Evaluation

```ts
export function evaluateVariantTrack(
  track: VariantAnimationTrack,
  time: number,
): string | undefined {
  if (track.keyframes.length === 0) return undefined;
  const sorted = [...track.keyframes].sort((a, b) => a.time - b.time);
  if (time < sorted[0].time) return sorted[0].value;
  let active = sorted[0].value;
  for (let i = 0; i < sorted.length; i += 1) {
    if (sorted[i].time <= time) {
      active = sorted[i].value;
    } else {
      break;
    }
  }
  return active;
}
```

- `t < keyframes[0].time` → `keyframes[0].value`
- `t >= keyframes[last].time` → `keyframes[last].value`
- Duplicate timestamps: later entry in sorted order wins at exact hit.
- Non-step `easing` on a `VariantKeyframe`: ignored (always discrete step/hold).

### 3.2 Precedence & Fallback Rules

For every `slot: true` `GroupNode`:
1. Animation `variant` track at timestamp `t` (if track exists, has `>= 1` keyframe, and evaluated value is a valid direct child ID of the slot).
2. Pose `nodes[slotId].variant` (if defined and is a valid direct child ID of the slot).
3. Rig `node.activeVariant` (if defined).
4. First direct child `node.children[0]?.id` (if `children.length > 0`).
5. `undefined` (if `children.length === 0`).

Invalid override behavior (non-blocking):
- Target node ID does not exist in rig → `ORPHANED_NODE` (existing behavior).
- Target node exists, but `node.type !== "group" || node.slot !== true` → emit `INVALID_SLOT_TARGET` and ignore the variant override.
- Target node is a `slot: true` group, but requested `variantId` is not in `directChildIds` → emit `ORPHANED_VARIANT` (with `variantId`) and fall back to the next lower precedence level (e.g., pose if animation failed, or rig default `node.activeVariant ?? node.children[0]?.id`).

### 3.3 Visibility & `drawOrder` Semantics

- For a `slot: true` group with `resolvedVariant`:
  - `evaluated.resolvedVariant = resolvedVariant`.
  - When walking `node.children`: for each `child`, `childBranchActive = effectiveVisible && child.id === resolvedVariant`.
  - Inactive direct children and all of their descendants are walked with `parentVisible = false` so they exist in `result.nodes` (with `effectiveVisible: false`) for Inspector selection, **and are NOT pushed into `result.drawOrder`** (or equivalently `drawOrder` excludes inactive variant subtrees so `drawOrder` strictly contains active rendered nodes; `svgExport.ts` and `CanvasViewport.tsx` also check `effectiveVisible`).
  - If the resolved active variant child itself has `child.visible === false`, it evaluates with `effectiveVisible: false` and renders nothing (no silent fallback to another variant).

---

## 4. Core Tree Mutation Invariants (`src/core/tree.ts`)

- **`deleteNode(root, id)`**: If the deleted node's parent is a `slot: true` group whose `activeVariant === id`:
  - Compute `removedIndex` before deletion.
  - Set `activeVariant` to `nextChildren[Math.min(removedIndex, nextChildren.length - 1)]?.id` (or omit `activeVariant` / `undefined` if `nextChildren.length === 0`).
- **`reparentNode(root, nodeId, newParentId, index?)`**:
  - If `oldParent.id === newParentId` (reordering within the same swap slot), preserve `activeVariant` unchanged.
  - Otherwise, removing `nodeId` from its old parent reuses `deleteNode()` so the old slot's `activeVariant` is repaired automatically.
  - Inserting into `newParent`: if `newParent.slot === true` and `newParent.children.length === 0` (was empty before insertion), set `activeVariant = nodeId`; otherwise leave `newParent.activeVariant` unchanged.
- **`groupNodes(root, nodeIds, options?)`**:
  - If `firstParent.slot === true` and `firstParent.activeVariant` is among the grouped child IDs, update `firstParent.activeVariant` to `newGroup.id` so the slot remains schema-valid.
- **`ungroupNode(root, groupId)`**:
  - If `parent.slot === true` and `parent.activeVariant === groupId`, update `parent.activeVariant` to `promotedChildren[0]?.id ?? nextChildren[0]?.id` (or delete `activeVariant` if `nextChildren.length === 0`).
- **`setGroupSlot(root, nodeId, enabled)`** (new pure helper):
  - When `enabled === true`: sets `slot: true` and `activeVariant: node.activeVariant ?? node.children[0]?.id` (omitting `activeVariant` if `children.length === 0`).
  - When `enabled === false`: deletes `slot` and `activeVariant` properties cleanly from the group object.

---

## 5. CLI Contracts (`src/cli/` & `src/core/inspect.ts` & `src/core/patch.ts`)

### 5.1 `vstudio validate` (`src/cli/types.ts`, `src/cli/commands/validate.ts`)

Extended `DiagnosticCode`:
```ts
export type DiagnosticCode =
  | "INVALID_JSON"
  | "SCHEMA_ERROR"
  | "DUPLICATE_NODE_ID"
  | "RIG_NOT_FOUND"
  | "RIG_INVALID"
  | "ORPHANED_NODE"
  | "KEYFRAME_BEYOND_DURATION"
  | "EMPTY_SLOT"
  | "INVALID_SLOT_TARGET"
  | "ORPHANED_VARIANT";
```

| Code | Severity | Source | Condition |
|---|---|---|---|
| `SCHEMA_ERROR` | `error` | Rig | `activeVariant` set on non-slot group, or `activeVariant` not matching any direct child ID |
| `EMPTY_SLOT` | `warning` (`error` under `--strict`) | Rig | `slot: true` group with `children.length === 0` |
| `INVALID_SLOT_TARGET` | `warning` (`error` under `--strict`) | Pose / Animation | `pose.nodes[id].variant` or `property: "variant"` track targets an existing node that is not a `slot: true` group |
| `ORPHANED_VARIANT` | `warning` (`error` under `--strict`) | Pose / Animation | `pose.nodes[id].variant` or a `variant` keyframe's `value` does not match any direct child ID of the target swap slot |

### 5.2 `vstudio inspect` (`src/core/inspect.ts`, `src/cli/commands/inspect.ts`)

JSON output extensions:

```ts
export interface NodeTreeSummary {
  id: string;
  name: string;
  type: "group" | "shape";
  visible: boolean;
  pivot: { x: number; y: number };
  transform?: CompactTransform;
  /** Present when type === "group" && node.slot === true */
  slot?: true;
  /** Resolved active variant ID (node.activeVariant ?? children[0]?.id) when slot === true */
  activeVariant?: string;
  /** Direct child IDs in order when slot === true */
  variants?: string[];
  shapeKind?: ShapeGeometry["kind"];
  geometry?: GeometrySummary;
  childCount?: number;
  children?: NodeTreeSummary[];
}

export interface NodeInspectionDetail {
  // ...existing fields...
  slot?: true;
  activeVariant?: string;
  variants?: string[];
}

export interface PoseInspectionSummary {
  // ...existing fields...
  nodes: Array<{
    nodeId: string;
    overrides: CompactTransform;
    variant?: string;
  }>;
}

export interface AnimationInspectionSummary {
  // ...existing fields...
  tracks: Array<{
    nodeId: string;
    property: AnimationProperty;
    keyframeCount: number;
    timeRange: [number, number] | null;
    /** Present for numeric tracks; null for variant tracks or empty tracks. */
    valueRange: [number, number] | null;
    /** Ordered unique variant IDs referenced by a `variant` track (present only when property === "variant"). */
    variants?: string[];
  }>;
}
```

Human-readable output format:
- Rig tree line for a populated swap slot:
  `├─ eyes (group(4)) "Eyes" [slot: active=eyes_neutral | variants: eyes_neutral, eyes_happy, eyes_blink, eyes_wide]`
- Rig tree line for an empty swap slot:
  `├─ accessory (group(0)) "Accessory" [slot: empty]`
- `--node <id>` detail for a swap slot adds:
  `Slot: true (active: eyes_neutral | variants: eyes_neutral, eyes_happy, eyes_blink, eyes_wide)`
- Pose summary line includes `variant=<id>` alongside transform overrides (e.g., `- mouth [variant=mouth_open]` or `- eyes [variant=eyes_happy, y=-2]`).
- Animation summary line for a `variant` track:
  `- eyes.variant: 4 kf, t=[0s..1.45s], variants=[eyes_neutral, eyes_happy, eyes_blink]`

### 5.3 `vstudio patch` (`src/cli/args.ts`, `src/core/patch.ts`, `src/cli/commands/patch.ts`)

New CLI flag & `RawPatchOp`:
- `--set-variant <nodeId>=<variantId>` (repeatable; parsed into `{ kind: "set-variant", nodeId, variantId }`; invalid format without `=` or empty side throws `EXIT_USAGE_ERROR` = `2`).
- `--set-keyframe node=<id>,prop=variant,time=<t>,value=<variantId>[,easing=step]`
  - If `easing` is provided and `easing !== "step"`, reject with `EXIT_DOMAIN_ERROR` (`1`).
  - Omit `easing` on saved `VariantKeyframe`.
- `--delete-keyframe node=<id>,prop=variant,time=<t>`

Core patch op extensions (`src/core/patch.ts`):
```ts
export type RigPatchOp =
  | /* existing ops */
  | { kind: "set-variant"; nodeId: string; variantId: string };

export type PosePatchOp =
  | /* existing ops */
  | { kind: "set-variant"; nodeId: string; variantId: string };

export type AnimationPatchOp =
  | {
      kind: "set-keyframe";
      nodeId: string;
      property: TransformProperty;
      time: number;
      value: number;
      easing?: EasingType;
    }
  | {
      kind: "set-keyframe";
      nodeId: string;
      property: "variant";
      time: number;
      value: string;
      easing?: EasingType;
    }
  | {
      kind: "delete-keyframe";
      nodeId: string;
      property: AnimationProperty;
      time: number;
    }
  | {
      kind: "set-meta";
      duration?: number;
      fps?: number;
      loop?: boolean;
    };
```

Validation behavior on `vstudio patch`:
- **Rig (`--set-variant`)**: Atomic — errors with exit `1` if `nodeId` not found, `node.type !== "group" || node.slot !== true`, or `variantId` is not a direct child ID.
- **Pose (`--set-variant`)**: Upserts `nodes[nodeId].variant = variantId`. Cross-checks against resolved rig and emits `ORPHANED_NODE`, `INVALID_SLOT_TARGET`, or `ORPHANED_VARIANT` warnings (promoted to error + exit `1` under `--strict`).
- **Animation (`--set-keyframe ... prop=variant`)**: Upserts variant keyframe using `KEYFRAME_TIME_EPSILON` (`1e-6`), sorts ascending, omits `easing`. Cross-checks against resolved rig and emits `ORPHANED_NODE`, `INVALID_SLOT_TARGET`, or `ORPHANED_VARIANT` warnings (promoted to error + exit `1` under `--strict`).

---

## 6. Bundled Character Variant Catalog (`characters/`)

### 6.1 Pip the Bot (`characters/starter-mascot/`)

Under `head` (`pivot: { x: 250, y: 222 }`):

| Swap Slot ID | Name | `activeVariant` | Variant Child IDs (in order) | Variant Type & Visual Design |
|---|---|---|---|---|
| `eyes` | `Eyes` | `eyes_neutral` | `eyes_neutral` (`Neutral`), `eyes_happy` (`Happy`), `eyes_blink` (`Blink`), `eyes_wide` (`Wide`) | `eyes_neutral`: `GroupNode` preserving existing `left_eye`, `left_eye_spark`, `right_eye`, `right_eye_spark`. `eyes_happy`: `GroupNode` with happy upward-curved cyan visor arcs (`^ ^`). `eyes_blink`: `GroupNode` with closed horizontal cyan visor dashes (`- -`). `eyes_wide`: `GroupNode` with larger bright cyan circles + double highlights (`O O`). |
| `mouth` | `Mouth` | `mouth_smile` | `mouth_smile` (`Smile`), `mouth_open` (`Open`), `mouth_o` (`O`) | `mouth_smile`: existing `ShapeNode` (`path` smile curve). `mouth_open`: `GroupNode` with open joyful D-shape mouth + subtle inner highlight. `mouth_o`: `ShapeNode` (`ellipse` surprised/excited "O" mouth). |

Updated `characters/starter-mascot/animations/wave.anim.json` (duration `1.8s`, 24fps):
- `eyes.variant`: `0.0s → "eyes_neutral"`, `0.35s → "eyes_happy"`, `0.85s → "eyes_blink"`, `0.98s → "eyes_happy"`, `1.45s → "eyes_neutral"`
- `mouth.variant`: `0.0s → "mouth_smile"`, `0.35s → "mouth_open"`, `1.4s → "mouth_smile"`

Backward compatibility: Existing `left_eye`, `right_eye`, `mouth_smile` IDs remain intact; `poses/wave-high.pose.json` and `animations/idle.anim.json` remain 100% valid with zero warnings.

### 6.2 MonkeySee (`characters/monkeysee/`)

Under `head`:

| Swap Slot ID | Name | `activeVariant` | Variant Child IDs (in order) | Variant Type & Visual Design |
|---|---|---|---|---|
| `eyes` | `Eyes` | `eyes_neutral` | `eyes_neutral` (`Neutral`), `eyes_blink` (`Blink`), `eyes_happy` (`Happy`) | `eyes_neutral`: `GroupNode` preserving existing `left_eye` and `right_eye` groups (with sclera, pupil, highlights). `eyes_blink`: `GroupNode` with closed curved eyelid strokes. `eyes_happy`: `GroupNode` with joyful upward-arched squinting eye curves. |
| `mouth` | `Mouth` | `mouth_smile` | `mouth_smile` (`Smile`), `mouth_open` (`Open`), `mouth_excited` (`Excited`) | `mouth_smile`: `GroupNode` preserving existing `head_smile` path shape. `mouth_open`: `GroupNode` with open cheerful dark mouth cavity + tongue highlight. `mouth_excited`: `GroupNode` with wide beaming grin + bright teeth bar + tongue accent. |

Updated `characters/monkeysee/animations/jump-cheer.anim.json` (duration `1.6s`, 24fps):
- `eyes.variant`: `0.0s → "eyes_neutral"`, `0.2s → "eyes_blink"`, `0.32s → "eyes_happy"`, `1.18s → "eyes_neutral"`
- `mouth.variant`: `0.0s → "mouth_smile"`, `0.32s → "mouth_open"`, `0.55s → "mouth_excited"`, `1.15s → "mouth_open"`, `1.35s → "mouth_smile"`

Backward compatibility: Existing `left_eye`, `right_eye`, `head_smile` IDs remain intact; `poses/cheer.pose.json` and `animations/idle.anim.json` remain 100% valid with zero warnings.
