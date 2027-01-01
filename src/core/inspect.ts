import { parseCubicBezier } from "./easing";
import { findNodeById, findParentOf } from "./tree";
import type {
  AnimationDocument,
  AnimationProperty,
  CubicBezierEasing,
  CurveDeformer,
  IkChain,
  NodeConstraints,
  PartialTransform2D,
  PoseDocument,
  RigDocument,
  RigNode,
  ShapeGeometry,
  Transform2D,
} from "./types";

export interface CompactTransform {
  x?: number;
  y?: number;
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
  opacity?: number;
  zIndex?: number;
}

export interface NodeTreeSummary {
  id: string;
  name: string;
  type: "group" | "shape";
  visible: boolean;
  pivot: { x: number; y: number };
  transform?: CompactTransform;
  clipBy?: string;
  /** Present when type === "group" && node.slot === true */
  slot?: true;
  /** Resolved active variant ID (node.activeVariant ?? children[0]?.id) when slot === true */
  activeVariant?: string;
  /** Direct child IDs in order when slot === true */
  variants?: string[];
  /** Optional joint constraints on a GroupNode. */
  constraints?: NodeConstraints;
  /** Optional curve deformer on a path ShapeNode. */
  deformer?: CurveDeformer;
  shapeKind?: ShapeGeometry["kind"];
  geometry?: GeometrySummary;
  childCount?: number;
  children?: NodeTreeSummary[];
}

export interface GeometrySummary {
  kind: ShapeGeometry["kind"];
  summary: string;
  raw?: Record<string, unknown>;
}

export interface RigInspectionSummary {
  file: string;
  name: string;
  schemaVersion: "1.0";
  canvas: { width: number; height: number; background: string };
  stats: {
    totalNodes: number;
    groups: number;
    shapes: number;
  };
  ikChains?: IkChain[];
  tree: NodeTreeSummary;
}

export interface NodeInspectionDetail {
  id: string;
  name: string;
  type: "group" | "shape";
  parentId: string | null;
  childIds: string[];
  visible: boolean;
  pivot: { x: number; y: number };
  transform: {
    x: number;
    y: number;
    rotation: number;
    scaleX: number;
    scaleY: number;
    opacity: number;
    zIndex?: number;
  };
  clipBy?: string;
  slot?: true;
  activeVariant?: string;
  variants?: string[];
  constraints?: NodeConstraints;
  deformer?: CurveDeformer;
  style?: {
    fill: string;
    stroke: string;
    strokeWidth: number;
    strokeLinecap?: string;
    strokeLinejoin?: string;
  };
  geometry?: GeometrySummary;
}

export interface PoseInspectionSummary {
  file: string;
  name: string;
  schemaVersion: "1.0";
  rig: string;
  rigResolved: boolean;
  rigError?: string;
  nodeCount: number;
  nodes: Array<{
    nodeId: string;
    overrides: CompactTransform;
    variant?: string;
  }>;
}

export interface AnimationInspectionSummary {
  file: string;
  name: string;
  schemaVersion: "1.0";
  rig: string;
  rigResolved: boolean;
  rigError?: string;
  duration: number;
  fps: number;
  loop: boolean;
  stepHold?: number;
  trackCount: number;
  trackedNodes: string[];
  tracks: Array<{
    nodeId: string;
    property: AnimationProperty;
    keyframeCount: number;
    timeRange: [number, number] | null;
    valueRange: [number, number] | null;
    variants?: string[];
    easings?: CubicBezierEasing[];
  }>;
}

export interface InspectOptions {
  fullGeometry?: boolean;
}

export function compactTransform(
  transform: Transform2D,
): CompactTransform | undefined {
  const out: CompactTransform = {};
  let hasAny = false;

  if (transform.x !== 0) {
    out.x = transform.x;
    hasAny = true;
  }
  if (transform.y !== 0) {
    out.y = transform.y;
    hasAny = true;
  }
  if (transform.rotation !== 0) {
    out.rotation = transform.rotation;
    hasAny = true;
  }
  if (transform.scaleX !== 1) {
    out.scaleX = transform.scaleX;
    hasAny = true;
  }
  if (transform.scaleY !== 1) {
    out.scaleY = transform.scaleY;
    hasAny = true;
  }
  if (transform.opacity !== 1) {
    out.opacity = transform.opacity;
    hasAny = true;
  }
  if (transform.zIndex !== undefined && transform.zIndex !== 0) {
    out.zIndex = transform.zIndex;
    hasAny = true;
  }

  return hasAny ? out : undefined;
}

export function compactPartialTransform(
  partial: PartialTransform2D,
): CompactTransform {
  const out: CompactTransform = {};
  if (partial.x !== undefined) out.x = partial.x;
  if (partial.y !== undefined) out.y = partial.y;
  if (partial.rotation !== undefined) out.rotation = partial.rotation;
  if (partial.scaleX !== undefined) out.scaleX = partial.scaleX;
  if (partial.scaleY !== undefined) out.scaleY = partial.scaleY;
  if (partial.opacity !== undefined) out.opacity = partial.opacity;
  if (partial.zIndex !== undefined) out.zIndex = partial.zIndex;
  return out;
}

export function summarizeGeometry(
  geometry: ShapeGeometry,
  fullGeometry = false,
): GeometrySummary {
  let summary: string;

  switch (geometry.kind) {
    case "path": {
      const commands = geometry.d.match(/[MmZzLlHhVvCcSsQqTtAa]/g)?.length ?? 0;
      summary = `path (${geometry.d.length} chars, ${commands} commands)`;
      break;
    }
    case "rect": {
      const extras: string[] = [];
      if (geometry.rx !== undefined) extras.push(`rx=${geometry.rx}`);
      if (geometry.ry !== undefined) extras.push(`ry=${geometry.ry}`);
      const suffix = extras.length > 0 ? `, ${extras.join(", ")}` : "";
      summary = `rect (x=${geometry.x}, y=${geometry.y}, width=${geometry.width}, height=${geometry.height}${suffix})`;
      break;
    }
    case "circle":
      summary = `circle (cx=${geometry.cx}, cy=${geometry.cy}, r=${geometry.r})`;
      break;
    case "ellipse":
      summary = `ellipse (cx=${geometry.cx}, cy=${geometry.cy}, rx=${geometry.rx}, ry=${geometry.ry})`;
      break;
    case "polygon": {
      const trimmed = geometry.points.trim();
      const pointCount = trimmed
        ? trimmed.split(/\s+/).filter(Boolean).length
        : 0;
      summary = `polygon (${pointCount} points, ${geometry.points.length} chars)`;
      break;
    }
    case "line":
      summary = `line (${geometry.x1},${geometry.y1} -> ${geometry.x2},${geometry.y2})`;
      break;
  }

  return {
    kind: geometry.kind,
    summary,
    ...(fullGeometry
      ? { raw: { ...(geometry as unknown as Record<string, unknown>) } }
      : {}),
  };
}

export function inspectRig(
  rig: RigDocument,
  file: string,
  options?: InspectOptions,
): RigInspectionSummary {
  const fullGeometry = Boolean(options?.fullGeometry);
  let totalNodes = 0;
  let groups = 0;
  let shapes = 0;

  const visit = (node: RigNode): NodeTreeSummary => {
    totalNodes += 1;
    const compact = compactTransform(node.transform);

    if (node.type === "group") {
      groups += 1;
      const children = node.children.map(visit);
      const slotFields =
        node.slot === true
          ? {
              slot: true as const,
              ...(node.activeVariant !== undefined || node.children[0]
                ? { activeVariant: node.activeVariant ?? node.children[0].id }
                : {}),
              variants: node.children.map((c) => c.id),
            }
          : {};
      return {
        id: node.id,
        name: node.name,
        type: "group",
        visible: node.visible,
        pivot: { x: node.pivot.x, y: node.pivot.y },
        ...(compact ? { transform: compact } : {}),
        ...(node.clipBy !== undefined ? { clipBy: node.clipBy } : {}),
        ...slotFields,
        ...(node.constraints !== undefined ? { constraints: node.constraints } : {}),
        childCount: children.length,
        children,
      };
    }

    shapes += 1;
    return {
      id: node.id,
      name: node.name,
      type: "shape",
      visible: node.visible,
      pivot: { x: node.pivot.x, y: node.pivot.y },
      ...(compact ? { transform: compact } : {}),
      ...(node.clipBy !== undefined ? { clipBy: node.clipBy } : {}),
      ...(node.deformer !== undefined ? { deformer: node.deformer } : {}),
      shapeKind: node.geometry.kind,
      ...(fullGeometry
        ? { geometry: summarizeGeometry(node.geometry, true) }
        : {}),
    };
  };

  const tree = visit(rig.root);

  return {
    file,
    name: rig.name,
    schemaVersion: rig.schemaVersion,
    canvas: {
      width: rig.canvas.width,
      height: rig.canvas.height,
      background: rig.canvas.background,
    },
    stats: {
      totalNodes,
      groups,
      shapes,
    },
    ...(rig.ikChains && rig.ikChains.length > 0 ? { ikChains: rig.ikChains } : {}),
    tree,
  };
}

export function inspectNode(
  rig: RigDocument,
  nodeId: string,
  options?: InspectOptions,
): NodeInspectionDetail | null {
  const node = findNodeById(rig.root, nodeId);
  if (!node) {
    return null;
  }

  const parent = findParentOf(rig.root, nodeId);
  const base: NodeInspectionDetail = {
    id: node.id,
    name: node.name,
    type: node.type,
    parentId: parent ? parent.id : null,
    childIds: node.type === "group" ? node.children.map((c) => c.id) : [],
    visible: node.visible,
    pivot: { x: node.pivot.x, y: node.pivot.y },
    transform: {
      x: node.transform.x,
      y: node.transform.y,
      rotation: node.transform.rotation,
      scaleX: node.transform.scaleX,
      scaleY: node.transform.scaleY,
      opacity: node.transform.opacity,
      ...(node.transform.zIndex !== undefined
        ? { zIndex: node.transform.zIndex }
        : {}),
    },
    ...(node.clipBy !== undefined ? { clipBy: node.clipBy } : {}),
  };

  if (node.type === "group") {
    if (node.slot === true) {
      base.slot = true;
      const resolved = node.activeVariant ?? node.children[0]?.id;
      if (resolved !== undefined) {
        base.activeVariant = resolved;
      }
      base.variants = node.children.map((c) => c.id);
    }
    if (node.constraints !== undefined) {
      base.constraints = node.constraints;
    }
  }

  if (node.type === "shape") {
    if (node.deformer !== undefined) {
      base.deformer = node.deformer;
    }
    base.style = {
      fill: node.style.fill,
      stroke: node.style.stroke,
      strokeWidth: node.style.strokeWidth,
      ...(node.style.strokeLinecap !== undefined
        ? { strokeLinecap: node.style.strokeLinecap }
        : {}),
      ...(node.style.strokeLinejoin !== undefined
        ? { strokeLinejoin: node.style.strokeLinejoin }
        : {}),
    };
    base.geometry = summarizeGeometry(
      node.geometry,
      Boolean(options?.fullGeometry),
    );
  }

  return base;
}

export function inspectPose(
  pose: PoseDocument,
  file: string,
  rigStatus: { rigResolved: boolean; rigError?: string },
): PoseInspectionSummary {
  const nodes = Object.entries(pose.nodes).map(([nodeId, overrides]) => ({
    nodeId,
    overrides: compactPartialTransform(overrides),
    ...(overrides.variant !== undefined ? { variant: overrides.variant } : {}),
  }));

  return {
    file,
    name: pose.name,
    schemaVersion: pose.schemaVersion,
    rig: pose.rig,
    rigResolved: rigStatus.rigResolved,
    ...(rigStatus.rigError !== undefined ? { rigError: rigStatus.rigError } : {}),
    nodeCount: nodes.length,
    nodes,
  };
}

export function inspectAnimation(
  anim: AnimationDocument,
  file: string,
  rigStatus: { rigResolved: boolean; rigError?: string },
): AnimationInspectionSummary {
  const trackedSet = new Set<string>();
  const trackedNodes: string[] = [];

  const tracks = anim.tracks.map((track) => {
    if (!trackedSet.has(track.nodeId)) {
      trackedSet.add(track.nodeId);
      trackedNodes.push(track.nodeId);
    }

    if (track.property === "variant") {
      let timeRange: [number, number] | null = null;
      const variants: string[] = [];
      const seenVariants = new Set<string>();
      if (track.keyframes.length > 0) {
        const sorted = [...track.keyframes].sort((a, b) => a.time - b.time);
        timeRange = [sorted[0].time, sorted[sorted.length - 1].time];
        for (const kf of sorted) {
          if (!seenVariants.has(kf.value)) {
            seenVariants.add(kf.value);
            variants.push(kf.value);
          }
        }
      }
      return {
        nodeId: track.nodeId,
        property: track.property,
        keyframeCount: track.keyframes.length,
        timeRange,
        valueRange: null,
        variants,
      };
    }

    let timeRange: [number, number] | null = null;
    let valueRange: [number, number] | null = null;
    const customEasings: CubicBezierEasing[] = [];
    const seenEasings = new Set<string>();
    if (track.keyframes.length > 0) {
      let minT = Infinity;
      let maxT = -Infinity;
      let minV = Infinity;
      let maxV = -Infinity;
      for (const kf of track.keyframes) {
        if (kf.time < minT) minT = kf.time;
        if (kf.time > maxT) maxT = kf.time;
        if (kf.value < minV) minV = kf.value;
        if (kf.value > maxV) maxV = kf.value;
        if (
          kf.easing &&
          parseCubicBezier(kf.easing) !== null &&
          !seenEasings.has(kf.easing)
        ) {
          seenEasings.add(kf.easing);
          customEasings.push(kf.easing as CubicBezierEasing);
        }
      }
      timeRange = [minT, maxT];
      valueRange = [minV, maxV];
    }

    return {
      nodeId: track.nodeId,
      property: track.property,
      keyframeCount: track.keyframes.length,
      timeRange,
      valueRange,
      ...(customEasings.length > 0 ? { easings: customEasings } : {}),
    };
  });

  return {
    file,
    name: anim.name,
    schemaVersion: anim.schemaVersion,
    rig: anim.rig,
    rigResolved: rigStatus.rigResolved,
    ...(rigStatus.rigError !== undefined ? { rigError: rigStatus.rigError } : {}),
    duration: anim.duration,
    fps: anim.fps,
    loop: anim.loop,
    ...(anim.stepHold !== undefined && anim.stepHold > 1
      ? { stepHold: anim.stepHold }
      : {}),
    trackCount: tracks.length,
    trackedNodes,
    tracks,
  };
}
