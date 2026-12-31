# Data Model & Contracts: Inverse Kinematics (IK), Constraints & Deformers

**Feature**: `007-ik-constraints-deformers` | **Date**: 2026-12-31 | **Schema Version**: `"1.0"` (100% backward-compatible)

All additions to `RigDocument`, `GroupNode`, and `ShapeNode` are strictly optional. `PoseDocument` and `AnimationDocument` schemas are **unchanged**—IK solves write standard FK `rotation` overrides and keyframes.

---

## 1. Core TypeScript Interfaces (`src/core/types.ts`)

### 1.1 Joint Rotation Constraints

```ts
export interface RotationConstraint {
  /** Minimum allowed local rotation in degrees (finite, min <= max). */
  min: number;
  /** Maximum allowed local rotation in degrees (finite, min <= max). */
  max: number;
}

export interface NodeConstraints {
  rotation?: RotationConstraint;
}
```

Added to `GroupNode`:

```ts
export interface GroupNode extends BaseRigNode {
  type: "group";
  children: RigNode[];
  /** When true, direct children are mutually exclusive drawing variants. */
  slot?: boolean;
  /** Semantic `id` of the default active direct child when `slot === true`. */
  activeVariant?: string;
  /** Optional joint constraints enforced during evaluation, canvas editing, and IK solving. */
  constraints?: NodeConstraints;
}
```

### 1.2 2-Bone IK Chains

```ts
export type IkBendDirection = 1 | -1;

export interface IkChain {
  /** Unique semantic identifier within the rig (e.g. "right_arm_ik"). */
  id: string;
  /** Human-readable display name (e.g. "Right Arm IK"). */
  name: string;
  /** Semantic ID of the upper limb GroupNode (e.g. "right_upper_arm"). */
  upperId: string;
  /** Semantic ID of the lower limb GroupNode (must be direct child of upperId). */
  lowerId: string;
  /** Semantic ID of the effector GroupNode (must be direct child of lowerId). */
  effectorId: string;
  /** Preferred elbow/knee bend direction in SVG Y-down space: 1 = clockwise, -1 = counter-clockwise. */
  bendDirection: IkBendDirection;
  /** Whether the IK handle is active in the editor/CLI (defaults to true when omitted). */
  enabled?: boolean;
}
```

Added to `RigDocument`:

```ts
export interface RigDocument {
  schemaVersion: "1.0";
  type: "rig";
  name: string;
  canvas: CanvasConfig;
  root: GroupNode;
  /** Optional 2-bone analytical IK chain descriptors. */
  ikChains?: IkChain[];
}
```

### 1.3 Curve / Bone Deformers

```ts
export interface CurveDeformer {
  type: "curve";
  /** Ordered list of >= 2 unique GroupNode IDs forming the deforming bone chain. */
  boneIds: string[];
  /** Optional Gaussian falloff multiplier (> 0, defaults to 1.0). Lower = stiffer joints, higher = smoother bend. */
  falloff?: number;
}
```

Added to `ShapeNode`:

```ts
export interface ShapeNode extends BaseRigNode {
  type: "shape";
  geometry: ShapeGeometry;
  style: Style;
  /** Optional curve/bone LBS deformer (valid only when geometry.kind === "path"). */
  deformer?: CurveDeformer;
}
```

### 1.4 Evaluation Output & Warnings

Extended on `EvaluatedNode`:

```ts
export interface EvaluatedNode {
  // ...existing fields unchanged...
  /**
   * Present on active-branch `path` `ShapeNode`s with a valid `deformer` whose
   * referenced bones are all in active branches and invertible.
   * All renderers emit `evaluated.deformedPathD ?? shape.geometry.d`.
   */
  deformedPathD?: string;
}
```

Extended on `EvaluationWarningCode` & `EvaluationWarning`:

```ts
export type EvaluationWarningCode =
  | "ORPHANED_NODE"
  | "INVALID_SLOT_TARGET"
  | "ORPHANED_VARIANT"
  | "INACTIVE_CLIP_TARGET"
  | "INACTIVE_DEFORMER_BONE";

export interface EvaluationWarning {
  code: EvaluationWarningCode;
  nodeId: string;
  source: "rig" | "pose" | "animation";
  message: string;
  /** Present on `ORPHANED_VARIANT` warnings. */
  variantId?: string;
  /** Present on `INACTIVE_CLIP_TARGET` warnings. */
  clipTargetId?: string;
  /** Present on `INACTIVE_DEFORMER_BONE` warnings. */
  deformerBoneId?: string;
}
```

---

## 2. Pure Solver & Deformer Contracts

### 2.1 `src/core/ik.ts`

```ts
export interface SolveTwoBoneIkOptions {
  /** Optional runtime override for chain.bendDirection (1 or -1). */
  bendDirection?: IkBendDirection;
}

export interface SolveTwoBoneIkInput {
  rig: RigDocument;
  evaluated: EvaluationResult;
  chainId: string;
  worldTarget: Point2D;
  options?: SolveTwoBoneIkOptions;
}

export interface SolveTwoBoneIkSuccess {
  ok: true;
  chainId: string;
  upperId: string;
  lowerId: string;
  effectorId: string;
  /** Solved local rotation for upperId in degrees (rounded to 4 decimals, no -0). */
  upperRotation: number;
  /** Solved local rotation for lowerId in degrees (rounded to 4 decimals, no -0). */
  lowerRotation: number;
  /** True when target distance was within [|L1 - L2|, L1 + L2]. */
  reachable: boolean;
  /** True when either upperRotation or lowerRotation was clamped by constraints.rotation. */
  clamped: boolean;
  /** Resulting effector world pivot position after applying upperRotation and lowerRotation. */
  effectorWorld: Point2D;
}

export interface SolveTwoBoneIkFailure {
  ok: false;
  error: string;
}

export type SolveTwoBoneIkResult = SolveTwoBoneIkSuccess | SolveTwoBoneIkFailure;

/**
 * Solves 2-bone analytical IK in `upperId`'s parent coordinate space.
 * Returns `{ ok: false, error }` when `chainId` is not found, `chain.enabled === false`,
 * or chain nodes/transforms are missing or non-invertible.
 */
export function solveTwoBoneIk(
  rig: RigDocument,
  evaluated: EvaluationResult,
  chainId: string,
  worldTarget: Point2D,
  options?: SolveTwoBoneIkOptions,
): SolveTwoBoneIkResult;

export interface IkBoneLengths {
  upperLength: number;
  lowerLength: number;
}

/** Computes rest-pose bone lengths L1 (upper->lower) and L2 (lower->effector) for validation. */
export function getIkChainRestLengths(
  rig: RigDocument,
  chain: IkChain,
): IkBoneLengths | null;

/** Clamps a rotation angle in degrees to an optional RotationConstraint. */
export function clampRotationToConstraint(
  degrees: number,
  constraint?: RotationConstraint,
): { value: number; clamped: boolean };
```

### 2.2 `src/core/deformer.ts`

```ts
export interface DeformerBoneSample {
  id: string;
  /** Bone's local pivot coordinates. */
  pivot: Point2D;
  /** Bone's worldMatrix at rest pose. */
  restWorldMatrix: Matrix2D;
  /** Bone's worldMatrix at the current evaluated pose/frame. */
  currentWorldMatrix: Matrix2D;
}

export type DeformPathResult =
  | { ok: true; d: string }
  | { ok: false; reason: string };

export const DEFAULT_DEFORMER_FALLOFF = 1.0;

/**
 * Deforms an SVG path `d` string via Linear Blend Skinning across >= 2 bones.
 * - Transforms rest local points -> rest world -> LBS blended world -> current shape local.
 * - Applies identically to anchors, inHandle, and outHandle across all subpaths.
 * - Returns `{ ok: false, reason }` without throwing on invalid path data, < 2 bones,
 *   or non-invertible (|det| < 1e-12) rest/shape matrices.
 */
export function deformPathByBones(
  pathD: string,
  shapeRestWorldMatrix: Matrix2D,
  shapeCurrentWorldMatrix: Matrix2D,
  bones: readonly DeformerBoneSample[],
  falloff?: number,
): DeformPathResult;
```

---

## 3. Zod Schema Contracts (`src/core/schema.ts`)

```ts
export const RotationConstraintSchema = z
  .object({
    min: finiteNumber,
    max: finiteNumber,
  })
  .passthrough();

export const NodeConstraintsSchema = z
  .object({
    rotation: RotationConstraintSchema.optional(),
  })
  .passthrough();

export const IkBendDirectionSchema = z.union([z.literal(1), z.literal(-1)]);

export const IkChainSchema = z
  .object({
    id: z.string().min(1, "IK chain id must be a non-empty string"),
    name: z.string().min(1, "IK chain name must be a non-empty string"),
    upperId: z.string().min(1, "IK chain upperId must be a non-empty string"),
    lowerId: z.string().min(1, "IK chain lowerId must be a non-empty string"),
    effectorId: z.string().min(1, "IK chain effectorId must be a non-empty string"),
    bendDirection: IkBendDirectionSchema,
    enabled: z.boolean().optional(),
  })
  .passthrough();

export const CurveDeformerSchema = z
  .object({
    type: z.literal("curve"),
    boneIds: z.array(z.string().min(1)),
    falloff: finiteNumber.optional(),
  })
  .passthrough();
```

### Cross-Field `RigDocumentSchema.superRefine` Rules (Bracketed Diagnostic Codes)

| Check | Error Prefix | Condition |
| --- | --- | --- |
| Rotation bounds | `[INVALID_ROTATION_LIMIT]` | `node.constraints?.rotation` has `min > max` |
| Duplicate IK ID | `[DUPLICATE_IK_CHAIN_ID]` | Two entries in `doc.ikChains` share the same `id` |
| IK ancestry & types | `[INVALID_IK_CHAIN]` | `upperId`, `lowerId`, or `effectorId` missing, not a `GroupNode`, not distinct, `lowerId` not direct child of `upperId`, or `effectorId` not direct child of `lowerId` |
| Deformer target kind | `[INVALID_DEFORMER_TARGET]` | `ShapeNode.deformer` defined when `geometry.kind !== "path"` |
| Deformer bones | `[INVALID_DEFORMER_BONE]` | `deformer.boneIds.length < 2`, duplicate IDs in `boneIds`, or any ID missing / not a `GroupNode` |
| Deformer falloff | `[INVALID_DEFORMER_FALLOFF]` | `deformer.falloff !== undefined && (!Number.isFinite(falloff) || falloff <= 0)` |
| Deformed path data | `[INVALID_PATH_DATA]` | `ShapeNode.deformer` present and `parseSvgPath(geometry.d)` returns `{ ok: false }` |

---

## 4. CLI Diagnostic Codes (`src/cli/types.ts` & `src/cli/commands/validate.ts`)

Additions to `DiagnosticCode`:

| Code | Severity | Source | Description |
| --- | --- | --- | --- |
| `INVALID_ROTATION_LIMIT` | `error` | Schema (`superRefine`) | `constraints.rotation.min > constraints.rotation.max` |
| `DUPLICATE_IK_CHAIN_ID` | `error` | Schema (`superRefine`) | Duplicate `ikChains[].id` in rig |
| `INVALID_IK_CHAIN` | `error` | Schema (`superRefine`) | Missing/non-group/non-distinct member or broken `upperId → lowerId → effectorId` direct parent-child chain |
| `DEGENERATE_IK_BONE` | `warning` | `validate.ts` | Rest-pose bone length `L1 <= 1e-6` or `L2 <= 1e-6` (fails `--strict`) |
| `INVALID_DEFORMER_TARGET` | `error` | Schema (`superRefine`) | `deformer` attached to non-`path` shape |
| `INVALID_DEFORMER_BONE` | `error` | Schema (`superRefine`) | `< 2` bones, duplicate bone IDs, or missing/non-`GroupNode` bone ID |
| `INVALID_DEFORMER_FALLOFF` | `error` | Schema (`superRefine`) | `deformer.falloff <= 0` or non-finite |
| `INVALID_PATH_DATA` | `error` | Schema (`superRefine`) | Unparseable SVG `d` string on deformed path shape |
| `INACTIVE_DEFORMER_BONE` | `warning` | `evaluateScene()` | Active-branch deformed shape references a bone in an inactive swap-slot variant (fails `--strict`) |

---

## 5. CLI `vstudio patch` & `vstudio inspect` Contracts

### 5.1 New `vstudio patch` Flags & Exit Codes

Exit codes: `0` (`EXIT_OK`), `1` (`EXIT_DOMAIN_ERROR`), `2` (`EXIT_USAGE_ERROR`).

| Flag | Target | Repeatable | Syntax | Exit `2` (Usage) | Exit `1` (Domain) |
| --- | --- | --- | --- | --- | --- |
| `--set-rotation-limit` | Rig only | Yes | `<nodeId>=<min>,<max>` or `<nodeId>=none` | Used on pose/anim; missing `=`; non-finite min/max | Unknown node; non-`GroupNode`; `min > max` |
| `--add-ik` | Rig only | Yes | `<id>:<upperId>:<lowerId>:<effectorId>[:1\|-1]` | Used on pose/anim; wrong segment count; bend not `1`/`-1` | Duplicate `id`; missing/non-group/broken ancestry |
| `--remove-ik` | Rig only | Yes | `<id>` | Used on pose/anim; empty `<id>` | IK chain `<id>` not found |
| `--set-deformer` | Rig only | Yes | `<shapeId>=<b1,b2,...>[:<falloff>]` or `<shapeId>=none` | Used on pose/anim; missing `=`; bad falloff number | Unknown shape; non-`path` shape; `< 2` or duplicate/non-group bones; `falloff <= 0` |
| `--solve-ik` | Pose / Anim | Yes | `<chainId>=<x>,<y>` | Used on rig; bad `x,y`; missing `--time` on anim; `--time` or `--easing` present on pose | Rig missing/invalid; `chainId` unknown or `enabled === false` |
| `--bend` | Modifier for `--solve-ik` | Yes (at most once per preceding `--solve-ik`) | `1` or `-1` | Not `1`/`-1`; used without preceding `--solve-ik`; repeated for same `--solve-ik` | — |

*Note*: `--solve-ik` evaluates the target pose/animation frame sequentially (so multiple `--solve-ik` flags in one invocation solve against up-to-date transforms), writes clean `upperId.rotation` and `lowerId.rotation` overrides (pose) or keyframes at `--time` with optional `--easing` (animation), and never writes to `rig.vstudio.json`.

### 5.2 `vstudio inspect` Extensions (`src/core/inspect.ts`, `src/cli/commands/inspect.ts`)

- `RigInspectionSummary`: adds `ikChains?: IkChain[]` (omitted when rig has none, or included when present).
- `NodeTreeSummary` & `NodeInspectionDetail`: add optional `constraints?: NodeConstraints` (on `GroupNode`) and `deformer?: CurveDeformer` (on `ShapeNode`).
- Compact tree text output:
  - Constrained group: appends ` rot=[min,max]` (e.g., `rot=[-45,145]`).
  - Deformed path shape: appends ` deformer=[b1,b2,...]` (plus `falloff=X` if `falloff !== undefined && falloff !== 1`).
  - Rig summary footer: when `ikChains.length > 0`, prints an `IK Chains (N):` section listing each chain: `- <id> "<name>": <upperId> -> <lowerId> -> <effectorId> (bend=<1|-1>, enabled=<true|false>)`.

---

## 6. Bundled Character Upgrades

### 6.1 Pip the Bot (`characters/starter-mascot/rig.vstudio.json`)

- `left_forearm.constraints`: `{ "rotation": { "min": -45, "max": 145 } }`
- `right_forearm.constraints`: `{ "rotation": { "min": -145, "max": 45 } }`
- `ikChains`:

```json
"ikChains": [
  {
    "id": "left_arm_ik",
    "name": "Left Arm IK",
    "upperId": "left_upper_arm",
    "lowerId": "left_forearm",
    "effectorId": "left_hand",
    "bendDirection": 1,
    "enabled": true
  },
  {
    "id": "right_arm_ik",
    "name": "Right Arm IK",
    "upperId": "right_upper_arm",
    "lowerId": "right_forearm",
    "effectorId": "right_hand",
    "bendDirection": -1,
    "enabled": true
  }
]
```

Rest bone lengths: `L1 = 50 px` (`(186,248)→(186,298)` / `(314,248)→(314,298)`), `L2 = 46 px` (`(186,298)→(186,344)` / `(314,298)→(314,344)`).

### 6.2 MonkeySee (`characters/monkeysee/rig.vstudio.json`)

- `left_forearm.constraints`: `{ "rotation": { "min": -45, "max": 145 } }`
- `right_forearm.constraints`: `{ "rotation": { "min": -145, "max": 45 } }`
- `ikChains`: identical `left_arm_ik` and `right_arm_ik` definitions.

Rest bone lengths: `L1 = 50 px` (`(196,250)→(196,300)` / `(304,250)→(304,300)`), `L2 = 44 px` (`(196,300)→(196,344)` / `(304,300)→(304,344)`).
