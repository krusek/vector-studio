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
}

export interface GroupNode extends BaseRigNode {
  type: "group";
  children: RigNode[];
  /** When true, direct children are mutually exclusive drawing variants. */
  slot?: boolean;
  /** Semantic `id` of the default active direct child when `slot === true`. */
  activeVariant?: string;
}

export interface ShapeNode extends BaseRigNode {
  type: "shape";
  geometry: ShapeGeometry;
  style: Style;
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

export type EasingType = "linear" | "easeIn" | "easeOut" | "easeInOut" | "step";

export const EASING_TYPES: readonly EasingType[] = [
  "linear",
  "easeIn",
  "easeOut",
  "easeInOut",
  "step",
] as const;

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
