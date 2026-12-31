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

export interface PoseDocument {
  schemaVersion: "1.0";
  type: "pose";
  name: string;
  rig: string;
  nodes: Record<string, PartialTransform2D>;
}

export type EasingType = "linear" | "easeIn" | "easeOut" | "easeInOut" | "step";

export const EASING_TYPES: readonly EasingType[] = [
  "linear",
  "easeIn",
  "easeOut",
  "easeInOut",
  "step",
] as const;

export interface Keyframe {
  time: number;
  value: number;
  easing?: EasingType;
}

export interface AnimationTrack {
  nodeId: string;
  property: TransformProperty;
  keyframes: Keyframe[];
}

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
}

export interface EvaluationWarning {
  code: "ORPHANED_NODE";
  nodeId: string;
  source: "pose" | "animation";
  message: string;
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
