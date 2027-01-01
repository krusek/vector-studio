export interface Point2D {
  x: number;
  y: number;
}

export interface Transform2D {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  opacity: number;
  /** Optional sibling-scoped draw-order offset (finite number, defaults to 0 during evaluation). */
  zIndex?: number;
}

export type PartialTransform2D = Partial<Transform2D>;

export type TransformProperty = keyof Transform2D;

export const TRANSFORM_PROPERTIES: readonly TransformProperty[] = [
  "x",
  "y",
  "rotation",
  "scaleX",
  "scaleY",
  "opacity",
  "zIndex",
] as const;

export const DEFAULT_TRANSFORM: Readonly<Transform2D> = {
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  opacity: 1,
};

export const DEFAULT_PIVOT: Readonly<Point2D> = { x: 0, y: 0 };

export type StrokeLinecap = "butt" | "round" | "square";
export type StrokeLinejoin = "miter" | "round" | "bevel";

export interface Style {
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeLinecap?: StrokeLinecap;
  strokeLinejoin?: StrokeLinejoin;
}

export const DEFAULT_STYLE: Readonly<Style> = {
  fill: "none",
  stroke: "none",
  strokeWidth: 0,
};

export type ShapeGeometry =
  | { kind: "path"; d: string }
  | {
      kind: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      rx?: number;
      ry?: number;
    }
  | { kind: "circle"; cx: number; cy: number; r: number }
  | { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number }
  | { kind: "polygon"; points: string }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number };

export interface BaseRigNode {
  id: string;
  name: string;
  visible: boolean;
  pivot: Point2D;
  transform: Transform2D;
  /** Optional semantic ID of a ShapeNode in the same rig used as a vector SVG <clipPath> mask. */
  clipBy?: string;
}

export interface RotationConstraint {
  /** Minimum allowed local rotation in degrees (finite, min <= max). */
  min: number;
  /** Maximum allowed local rotation in degrees (finite, min <= max). */
  max: number;
}

export interface NodeConstraints {
  rotation?: RotationConstraint;
  /**
   * Optional Pose/Animation translation lock override for a GroupNode.
   * - `true`: lock X/Y translation in Pose & Animation modes.
   * - `false`: allow X/Y translation in Pose & Animation modes.
   * - `undefined` (omitted): apply smart default via `isNodeTranslateLocked(rig, nodeId)`.
   * Never restricts Rig mode and never alters `evaluateScene()` runtime evaluation.
   */
  lockTranslate?: boolean;
}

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

export interface CurveDeformer {
  type: "curve";
  /** Ordered list of >= 2 unique GroupNode IDs forming the deforming bone chain. */
  boneIds: string[];
  /** Optional Gaussian falloff multiplier (> 0, defaults to 1.0). Lower = stiffer joints, higher = smoother bend. */
  falloff?: number;
}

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

export interface ShapeNode extends BaseRigNode {
  type: "shape";
  geometry: ShapeGeometry;
  style: Style;
  /** Optional curve/bone LBS deformer (valid only when geometry.kind === "path"). */
  deformer?: CurveDeformer;
}

export type RigNode = GroupNode | ShapeNode;

export interface CanvasConfig {
  width: number;
  height: number;
  background: string;
}

export interface RigDocument {
  schemaVersion: "1.0";
  type: "rig";
  name: string;
  canvas: CanvasConfig;
  root: GroupNode;
  /** Optional 2-bone analytical IK chain descriptors. */
  ikChains?: IkChain[];
}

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

export type NamedEasingType =
  | "linear"
  | "easeIn"
  | "easeOut"
  | "easeInOut"
  | "step";

export type CubicBezierEasing =
  `cubic-bezier(${number},${number},${number},${number})`;

export type EasingType = NamedEasingType | CubicBezierEasing;

export const NAMED_EASING_TYPES: readonly NamedEasingType[] = [
  "linear",
  "easeIn",
  "easeOut",
  "easeInOut",
  "step",
] as const;

/** Preserved for backward compatibility with existing callers/UI dropdowns. */
export const EASING_TYPES: readonly NamedEasingType[] = NAMED_EASING_TYPES;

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

export interface AnimationDocument {
  schemaVersion: "1.0";
  type: "animation";
  name: string;
  rig: string;
  duration: number;
  fps: number;
  loop: boolean;
  /**
   * Optional frame-hold stepping factor ("Animate on Ns").
   * Positive integer >= 1. Omitted or 1 = smooth on 1s; 2 = on 2s; 3 = on 3s.
   */
  stepHold?: number;
  tracks: AnimationTrack[];
}

export type RigFile = RigDocument;
export type PoseFile = PoseDocument;
export type AnimationFile = AnimationDocument;

/**
 * Standard 2D affine transformation matrix matching SVG `matrix(a, b, c, d, e, f)`:
 *   | a  c  e |   | x |   | a*x + c*y + e |
 *   | b  d  f | * | y | = | b*x + d*y + f |
 *   | 0  0  1 |   | 1 |   |       1       |
 */
export interface Matrix2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export interface ResolvedClipMask {
  /** Semantic ID of the clipping ShapeNode. */
  clipShapeId: string;
  /** Direct reference to the clipping ShapeNode for geometry emission. */
  clipShapeNode: ShapeNode;
  /**
   * Transform mapping the clip shape's local geometry into the clipped node's
   * parent coordinate space:
   *   M_clip = invertMatrix(W_parent) * W_clipShape
   */
  matrix: Matrix2D;
}

export type ResolvedClip = ResolvedClipMask;

export interface EvaluatedNode {
  id: string;
  node: RigNode;
  parentId: string | null;
  localTransform: Transform2D;
  localMatrix: Matrix2D;
  worldMatrix: Matrix2D;
  effectiveOpacity: number;
  effectiveVisible: boolean;
  /** True iff this node is not inside an inactive swap-slot variant branch. */
  inActiveBranch: boolean;
  /** Resolved active variant child ID for `slot: true` GroupNodes (undefined if empty or non-slot). */
  resolvedVariant?: string;
  /**
   * For `GroupNode`s: direct child IDs stably sorted by ascending
   * `(effectiveZIndex, originalChildIndex)`.
   */
  sortedChildIds?: string[];
  /**
   * Present when `node.clipBy` resolves to an active-branch `ShapeNode` and
   * the parent's `worldMatrix` is invertible.
   */
  resolvedClip?: ResolvedClipMask;
  /**
   * Present on active-branch `path` `ShapeNode`s with a valid `deformer` whose
   * referenced bones are all in active branches and invertible.
   * All renderers emit `evaluated.deformedPathD ?? shape.geometry.d`.
   */
  deformedPathD?: string;
}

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

export interface EvaluationResult {
  nodes: Map<string, EvaluatedNode>;
  drawOrder: EvaluatedNode[];
  warnings: EvaluationWarning[];
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: ValidationIssue[] };
