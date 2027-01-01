import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type SetStateAction,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  Bone,
  Check,
  Crosshair,
  Lock,
  Maximize2,
  Move,
  PenTool,
  Plus,
  RotateCw,
  Scale,
  Spline,
  Target,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { evaluateScene } from "../../core/evaluate";
import {
  clampRotationToConstraint,
  type PinnedIkTarget,
} from "../../core/ik";
import {
  IDENTITY_MATRIX,
  applyMatrixToPoint,
  invertMatrix,
  matrixToSvg,
} from "../../core/math";
import {
  DEFAULT_ONION_SKIN_CONFIG,
  buildOnionSkinTintFilterMatrix,
  computeOnionSkinGhosts,
  type OnionSkinConfig,
  type OnionSkinGhost,
} from "../../core/onionSkin";
import {
  findClosestPointOnPath,
  formatPathNumber,
  insertAnchorOnSegment,
  moveAnchor,
  moveHandle,
  parseSvgPath,
  serializeSvgPath,
  setAnchorHandleMode,
  type BezierAnchor,
  type EditablePath,
} from "../../core/path";
import { buildClipPathId } from "../../core/svgExport";
import {
  findNodeById,
  findParentOf,
  isDescendant,
  type ShapeKind,
} from "../../core/tree";
import type {
  AnimationDocument,
  EvaluatedNode,
  EvaluationResult,
  Matrix2D,
  PartialTransform2D,
  Point2D,
  RigDocument,
  RigNode,
  ShapeNode,
} from "../../core/types";
import type {
  CanvasTool,
  EditorMode,
  PathEditSelection,
  PenDraftState,
  ViewportState,
} from "../state/useStudioStore";

export const DRAG_THRESHOLD_PX = 3;

const SHAPE_KIND_ITEMS: Array<{ kind: ShapeKind; label: string }> = [
  { kind: "rect", label: "Rect" },
  { kind: "ellipse", label: "Ellipse" },
  { kind: "circle", label: "Circle" },
  { kind: "polygon", label: "Polygon" },
  { kind: "line", label: "Line" },
  { kind: "path", label: "Path" },
];

/**
 * Resolves which rig node should be targeted when clicking/dragging a rendered
 * shape on the canvas:
 * - Resolves to the owning limb/part group (`parent.id`) when `parent` is not
 *   `rig.root`, so clicking any part of a limb manipulates the connected group.
 * - Resolves to `shapeId` if the shape is a direct child of `rig.root` (e.g.
 *   `ground_shadow`).
 * - In `rig` mode only, preserves an already-selected leaf `shapeId` (selected
 *   via double-click on canvas or via the Rig Tree) so individual artwork
 *   shapes remain directly editable.
 */
export function resolveCanvasTargetNodeId(
  rig: RigDocument | null,
  shapeId: string,
  mode: EditorMode,
  selectedNodeId: string | null,
): string {
  if (!rig) return shapeId;
  if (mode === "rig" && selectedNodeId === shapeId) {
    return shapeId;
  }
  const parent = findParentOf(rig.root, shapeId);
  if (parent && parent.id !== rig.root.id) {
    return parent.id;
  }
  return shapeId;
}

export interface CanvasViewportProps {
  rig: RigDocument | null;
  evaluation: EvaluationResult | null;
  activeAnimation?: AnimationDocument | null;
  currentTime?: number;
  onionSkinEnabled?: boolean;
  onionSkinOptions?: OnionSkinConfig;
  mode: EditorMode;
  tool: CanvasTool;
  showAllPivots: boolean;
  showBones: boolean;
  pinnedIkTargets?: Record<string, PinnedIkTarget>;
  isEffectivelyTranslateLocked?: (nodeId: string) => boolean;
  selectedNodeId: string | null;
  pathSelection: PathEditSelection | null;
  penDraft: PenDraftState | null;
  viewport: ViewportState;
  onSetTool: (tool: CanvasTool) => void;
  onToggleShowAllPivots: () => void;
  onToggleShowBones: () => void;
  onApplyIkSolve: (
    chainId: string,
    targetWorld: Point2D,
    recordUndo?: boolean,
  ) => boolean;
  onShiftPinnedTargets?: (movedNodeId: string, deltaWorld: Point2D) => void;
  onSelectNode: (id: string | null) => void;
  onSelectPathAnchor: (sel: PathEditSelection | null) => void;
  onSetPenDraft: Dispatch<SetStateAction<PenDraftState | null>>;
  onSetViewport: (vp: ViewportState) => void;
  onResetViewport: () => void;
  onPushUndoSnapshot: () => void;
  onUpdateTransform: (
    nodeId: string,
    patch: PartialTransform2D,
    options?: { recordUndo?: boolean; suspendPins?: boolean },
  ) => void;
  onMovePivot: (
    nodeId: string,
    pivot: Point2D,
    options?: { recordUndo?: boolean },
  ) => void;
  onUpdateShapePathD: (
    nodeId: string,
    d: string,
    recordUndo?: boolean,
  ) => void;
  onAddPrimitiveShape: (kind: ShapeKind) => void;
  onCommitPenPath: (closed: boolean) => void;
  onCancelPenDraft: () => void;
  isMobile?: boolean;
  fitKey?: string | null;
}

type DragSession =
  | {
      kind: "pan";
      startClientX: number;
      startClientY: number;
      startPanX: number;
      startPanY: number;
    }
  | {
      kind: "move";
      nodeId: string;
      invParentWorld: Matrix2D;
      startParentPt: Point2D;
      startWorld: Point2D;
      lastWorld: Point2D;
      startX: number;
      startY: number;
      startClientX: number;
      startClientY: number;
      hasMoved: boolean;
      usedShiftRigid: boolean;
    }
  | {
      kind: "rotate";
      nodeId: string;
      worldPivot: Point2D;
      startClientX: number;
      startClientY: number;
      startDistFromPivot: number;
      lastAngleDeg: number;
      accumulatedDeg: number;
      startRotation: number;
      hasMoved: boolean;
    }
  | {
      kind: "scale";
      nodeId: string;
      worldPivot: Point2D;
      startDist: number;
      startScaleX: number;
      startScaleY: number;
    }
  | {
      kind: "pivot";
      nodeId: string;
      invNodeWorld: Matrix2D;
    }
  | {
      kind: "ik-target";
      chainId: string;
    }
  | {
      kind: "edit-anchor";
      nodeId: string;
      subpathIndex: number;
      anchorIndex: number;
      invWorld: Matrix2D;
      initialPath: EditablePath;
      startLocalPt: Point2D;
      startAnchorPos: Point2D;
      startClientX: number;
      startClientY: number;
      undoPushed: boolean;
    }
  | {
      kind: "edit-handle";
      nodeId: string;
      subpathIndex: number;
      anchorIndex: number;
      which: "in" | "out";
      invWorld: Matrix2D;
      initialPath: EditablePath;
      startClientX: number;
      startClientY: number;
      undoPushed: boolean;
    }
  | {
      kind: "pen-drag";
      anchorIndex: number;
      invParentWorld: Matrix2D;
      anchorLocalPt: Point2D;
      startClientX: number;
      startClientY: number;
    };

function renderShapePrimitive(
  node: ShapeNode,
  onPointerDown: (e: ReactPointerEvent<SVGElement>) => void,
  onDoubleClick: (e: ReactMouseEvent<SVGElement>) => void,
  cursor: string,
  deformedPathD?: string,
) {
  const g = node.geometry;
  const commonProps = {
    fill: node.style.fill,
    stroke: node.style.stroke,
    strokeWidth: node.style.strokeWidth,
    strokeLinecap: node.style.strokeLinecap,
    strokeLinejoin: node.style.strokeLinejoin,
    onPointerDown,
    onDoubleClick,
    style: { cursor },
  };

  switch (g.kind) {
    case "path":
      return <path d={deformedPathD ?? g.d} {...commonProps} />;
    case "rect":
      return (
        <rect
          x={g.x}
          y={g.y}
          width={g.width}
          height={g.height}
          rx={g.rx}
          ry={g.ry}
          {...commonProps}
        />
      );
    case "circle":
      return <circle cx={g.cx} cy={g.cy} r={g.r} {...commonProps} />;
    case "ellipse":
      return (
        <ellipse cx={g.cx} cy={g.cy} rx={g.rx} ry={g.ry} {...commonProps} />
      );
    case "polygon":
      return <polygon points={g.points} {...commonProps} />;
    case "line":
      return (
        <line x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} {...commonProps} />
      );
  }
}

function renderClipGeometryPrimitive(
  node: ShapeNode,
  matrix: Matrix2D,
  deformedPathD?: string,
) {
  const transform = matrixToSvg(matrix);
  const g = node.geometry;

  switch (g.kind) {
    case "path":
      return <path transform={transform} d={deformedPathD ?? g.d} />;
    case "rect":
      return (
        <rect
          transform={transform}
          x={g.x}
          y={g.y}
          width={g.width}
          height={g.height}
          rx={g.rx}
          ry={g.ry}
        />
      );
    case "circle":
      return <circle transform={transform} cx={g.cx} cy={g.cy} r={g.r} />;
    case "ellipse":
      return (
        <ellipse
          transform={transform}
          cx={g.cx}
          cy={g.cy}
          rx={g.rx}
          ry={g.ry}
        />
      );
    case "polygon":
      return <polygon transform={transform} points={g.points} />;
    case "line":
      return (
        <line
          transform={transform}
          x1={g.x1}
          y1={g.y1}
          x2={g.x2}
          y2={g.y2}
        />
      );
  }
}

function renderGhostShapePrimitive(node: ShapeNode, deformedPathD?: string) {
  const g = node.geometry;
  const commonProps = {
    fill: node.style.fill,
    stroke: node.style.stroke,
    strokeWidth: node.style.strokeWidth,
    strokeLinecap: node.style.strokeLinecap,
    strokeLinejoin: node.style.strokeLinejoin,
  };

  switch (g.kind) {
    case "path":
      return <path d={deformedPathD ?? g.d} {...commonProps} />;
    case "rect":
      return (
        <rect
          x={g.x}
          y={g.y}
          width={g.width}
          height={g.height}
          rx={g.rx}
          ry={g.ry}
          {...commonProps}
        />
      );
    case "circle":
      return <circle cx={g.cx} cy={g.cy} r={g.r} {...commonProps} />;
    case "ellipse":
      return (
        <ellipse cx={g.cx} cy={g.cy} rx={g.rx} ry={g.ry} {...commonProps} />
      );
    case "polygon":
      return <polygon points={g.points} {...commonProps} />;
    case "line":
      return (
        <line x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} {...commonProps} />
      );
  }
}

export function CanvasViewport({
  rig,
  evaluation,
  activeAnimation = null,
  currentTime = 0,
  onionSkinEnabled = false,
  onionSkinOptions = DEFAULT_ONION_SKIN_CONFIG,
  mode,
  tool,
  showAllPivots,
  showBones,
  pinnedIkTargets = {},
  isEffectivelyTranslateLocked,
  selectedNodeId,
  pathSelection,
  penDraft,
  viewport,
  onSetTool,
  onToggleShowAllPivots,
  onToggleShowBones,
  onApplyIkSolve,
  onShiftPinnedTargets,
  onSelectNode,
  onSelectPathAnchor,
  onSetPenDraft,
  onSetViewport,
  onResetViewport,
  onPushUndoSnapshot,
  onUpdateTransform,
  onMovePivot,
  onUpdateShapePathD,
  onAddPrimitiveShape,
  onCommitPenPath,
  onCancelPenDraft,
  isMobile = false,
  fitKey,
}: CanvasViewportProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const shapeMenuRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  const [stageMeasured, setStageMeasured] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [shapeMenuOpen, setShapeMenuOpen] = useState(false);
  const [liveAngleReadout, setLiveAngleReadout] = useState<number | null>(null);
  const [lockedJointHint, setLockedJointHint] = useState<string | null>(null);
  const lockedHintTimerRef = useRef<number | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const userAdjustedViewportRef = useRef(false);

  const showLockedJointHint = useCallback((message: string) => {
    setLockedJointHint(message);
    if (lockedHintTimerRef.current !== null) {
      window.clearTimeout(lockedHintTimerRef.current);
    }
    lockedHintTimerRef.current = window.setTimeout(() => {
      setLockedJointHint(null);
      lockedHintTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (lockedHintTimerRef.current !== null) {
        window.clearTimeout(lockedHintTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!shapeMenuOpen) return;
    const onDocPointerDown = (ev: PointerEvent) => {
      if (
        shapeMenuRef.current &&
        ev.target instanceof Node &&
        !shapeMenuRef.current.contains(ev.target)
      ) {
        setShapeMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDocPointerDown);
    return () => window.removeEventListener("pointerdown", onDocPointerDown);
  }, [shapeMenuOpen]);

  useEffect(() => {
    if (mode !== "rig") {
      setShapeMenuOpen(false);
    }
  }, [mode]);

  useEffect(() => {
    userAdjustedViewportRef.current = false;
  }, [fitKey, isMobile]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
        setStageMeasured(true);
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isEditableElement(e.target)) {
        setSpacePressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePressed(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const svg = svgRef.current;
      const cw = rig?.canvas.width ?? 512;
      const ch = rig?.canvas.height ?? 512;
      if (!svg) return { x: 0, y: 0 };
      const rect = svg.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const worldX =
        (sx - rect.width / 2 - viewport.panX) / viewport.zoom + cw / 2;
      const worldY =
        (sy - rect.height / 2 - viewport.panY) / viewport.zoom + ch / 2;
      return { x: worldX, y: worldY };
    },
    [rig, viewport],
  );

  const computeFitViewport = useCallback((): ViewportState | null => {
    if (!rig || stageSize.width <= 0 || stageSize.height <= 0) return null;
    const padX = isMobile ? 24 : 72;
    const padY = isMobile ? 64 : 72;
    const availW = Math.max(80, stageSize.width - padX);
    const availH = Math.max(80, stageSize.height - padY);
    const fitZoom = Math.max(
      0.2,
      Math.min(availW / rig.canvas.width, availH / rig.canvas.height, 2.5),
    );
    return { panX: 0, panY: 0, zoom: Number(fitZoom.toFixed(3)) };
  }, [isMobile, rig, stageSize.height, stageSize.width]);

  const fitCanvas = useCallback(() => {
    userAdjustedViewportRef.current = false;
    const next = computeFitViewport();
    if (!next) {
      onResetViewport();
      return;
    }
    onSetViewport(next);
  }, [computeFitViewport, onResetViewport, onSetViewport]);

  // Auto-fit the entire artboard on mobile on first load and when stage resizes
  // (e.g. opening/closing bottom drawer) unless the user manually zoomed/panned.
  useEffect(() => {
    if (!isMobile || !stageMeasured || !rig || userAdjustedViewportRef.current) {
      return;
    }
    const next = computeFitViewport();
    if (!next) return;
    if (
      Math.abs(viewport.zoom - next.zoom) > 0.005 ||
      Math.abs(viewport.panX - next.panX) > 0.5 ||
      Math.abs(viewport.panY - next.panY) > 0.5
    ) {
      onSetViewport(next);
    }
  }, [isMobile, stageMeasured, rig, computeFitViewport, viewport, onSetViewport]);

  const handleWheel = (e: ReactWheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const svg = svgRef.current;
    if (!svg || !rig) return;
    userAdjustedViewportRef.current = true;
    const rect = svg.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextZoom = Math.max(0.15, Math.min(8, viewport.zoom * factor));

    const worldX =
      (sx - rect.width / 2 - viewport.panX) / viewport.zoom +
      rig.canvas.width / 2;
    const worldY =
      (sy - rect.height / 2 - viewport.panY) / viewport.zoom +
      rig.canvas.height / 2;

    const nextPanX =
      sx - rect.width / 2 - (worldX - rig.canvas.width / 2) * nextZoom;
    const nextPanY =
      sy - rect.height / 2 - (worldY - rig.canvas.height / 2) * nextZoom;

    onSetViewport({ panX: nextPanX, panY: nextPanY, zoom: nextZoom });
  };

  const selectedEval: EvaluatedNode | null = useMemo(() => {
    if (!evaluation || !selectedNodeId) return null;
    return evaluation.nodes.get(selectedNodeId) ?? null;
  }, [evaluation, selectedNodeId]);

  const selectedWorldPivot: Point2D | null = useMemo(() => {
    if (!selectedEval) return null;
    return applyMatrixToPoint(selectedEval.worldMatrix, selectedEval.node.pivot);
  }, [selectedEval]);

  const capturePointer = (pointerId: number) => {
    try {
      svgRef.current?.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic or already-released pointer IDs
    }
  };

  const releasePointer = (pointerId: number) => {
    try {
      if (svgRef.current?.hasPointerCapture(pointerId)) {
        svgRef.current.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore if pointer capture is already released
    }
  };

  const startPan = (e: ReactPointerEvent<SVGElement>) => {
    e.stopPropagation();
    userAdjustedViewportRef.current = true;
    capturePointer(e.pointerId);
    dragRef.current = {
      kind: "pan",
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: viewport.panX,
      startPanY: viewport.panY,
    };
  };

  const startMoveDrag = (
    nodeId: string,
    e: ReactPointerEvent<SVGElement>,
    immediate = true,
  ) => {
    if (!evaluation) return;
    const evNode = evaluation.nodes.get(nodeId);
    if (!evNode) return;
    const parentWorld = evNode.parentId
      ? evaluation.nodes.get(evNode.parentId)?.worldMatrix ?? IDENTITY_MATRIX
      : IDENTITY_MATRIX;
    const invParentWorld = invertMatrix(parentWorld) ?? IDENTITY_MATRIX;
    const startWorld = clientToWorld(e.clientX, e.clientY);
    const startParentPt = applyMatrixToPoint(invParentWorld, startWorld);

    if (immediate) {
      onPushUndoSnapshot();
      capturePointer(e.pointerId);
    }
    dragRef.current = {
      kind: "move",
      nodeId,
      invParentWorld,
      startParentPt,
      startWorld,
      lastWorld: startWorld,
      startX: evNode.localTransform.x,
      startY: evNode.localTransform.y,
      startClientX: e.clientX,
      startClientY: e.clientY,
      hasMoved: immediate,
      usedShiftRigid: false,
    };
  };

  const startRotateDragForNode = (
    nodeId: string,
    e: ReactPointerEvent<SVGElement>,
    immediate: boolean,
  ) => {
    if (!evaluation) return;
    const evNode = evaluation.nodes.get(nodeId);
    if (!evNode) return;
    const worldPivot = applyMatrixToPoint(evNode.worldMatrix, evNode.node.pivot);
    const startWorld = clientToWorld(e.clientX, e.clientY);
    const startDistFromPivot = Math.hypot(
      startWorld.x - worldPivot.x,
      startWorld.y - worldPivot.y,
    );
    const angleDeg =
      (Math.atan2(startWorld.y - worldPivot.y, startWorld.x - worldPivot.x) *
        180) /
      Math.PI;

    if (immediate) {
      onPushUndoSnapshot();
      capturePointer(e.pointerId);
      setLiveAngleReadout(evNode.localTransform.rotation);
    }
    dragRef.current = {
      kind: "rotate",
      nodeId: evNode.id,
      worldPivot,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startDistFromPivot,
      lastAngleDeg: angleDeg,
      accumulatedDeg: 0,
      startRotation: evNode.localTransform.rotation,
      hasMoved: immediate,
    };
  };

  const startRotateDrag = (e: ReactPointerEvent<SVGElement>) => {
    if (!selectedEval || !selectedWorldPivot) return;
    e.stopPropagation();
    startRotateDragForNode(selectedEval.id, e, true);
  };

  const startScaleDrag = (e: ReactPointerEvent<SVGElement>) => {
    if (!selectedEval || !selectedWorldPivot) return;
    e.stopPropagation();
    const startWorld = clientToWorld(e.clientX, e.clientY);
    const startDist = Math.max(
      4,
      Math.hypot(
        startWorld.x - selectedWorldPivot.x,
        startWorld.y - selectedWorldPivot.y,
      ),
    );

    onPushUndoSnapshot();
    capturePointer(e.pointerId);
    dragRef.current = {
      kind: "scale",
      nodeId: selectedEval.id,
      worldPivot: selectedWorldPivot,
      startDist,
      startScaleX: selectedEval.localTransform.scaleX,
      startScaleY: selectedEval.localTransform.scaleY,
    };
  };

  const startPivotDrag = (e: ReactPointerEvent<SVGElement>) => {
    if (!selectedEval || mode !== "rig") return;
    e.stopPropagation();
    const invNodeWorld = invertMatrix(selectedEval.worldMatrix);
    if (!invNodeWorld) return;
    onPushUndoSnapshot();
    capturePointer(e.pointerId);
    dragRef.current = {
      kind: "pivot",
      nodeId: selectedEval.id,
      invNodeWorld,
    };
  };

  const startIkTargetDrag = (
    chainId: string,
    e: ReactPointerEvent<SVGElement>,
  ) => {
    if (e.button === 1 || spacePressed) {
      startPan(e);
      return;
    }
    if (e.button !== 0 || mode === "rig") return;
    e.stopPropagation();
    onPushUndoSnapshot();
    capturePointer(e.pointerId);
    dragRef.current = {
      kind: "ik-target",
      chainId,
    };
    const worldPt = clientToWorld(e.clientX, e.clientY);
    onApplyIkSolve(chainId, worldPt, false);
  };

  const startSmartMoveOrLockedDrag = (
    targetNodeId: string,
    e: ReactPointerEvent<SVGElement>,
    immediate: boolean,
  ) => {
    const isLocked =
      mode !== "rig" && Boolean(isEffectivelyTranslateLocked?.(targetNodeId));
    if (isLocked) {
      const effectorChain = (rig?.ikChains ?? []).find(
        (c) => c.enabled !== false && c.effectorId === targetNodeId,
      );
      if (effectorChain) {
        startIkTargetDrag(effectorChain.id, e);
        return;
      }
      if (rig && Object.keys(pinnedIkTargets).length > 0) {
        const parent = findParentOf(rig.root, targetNodeId);
        if (
          parent &&
          parent.id !== rig.root.id &&
          !isEffectivelyTranslateLocked?.(parent.id)
        ) {
          const pinnedIds = Object.keys(pinnedIkTargets);
          const parentIsPinnedAncestor = (rig.ikChains ?? []).some(
            (c) =>
              pinnedIds.includes(c.id) &&
              isDescendant(rig.root, parent.id, c.upperId),
          );
          if (parentIsPinnedAncestor) {
            onSelectNode(parent.id);
            startMoveDrag(parent.id, e, immediate);
            return;
          }
        }
      }
      showLockedJointHint("Joint locked to pivot — unlock in Inspector to move");
      startRotateDragForNode(targetNodeId, e, immediate);
      return;
    }
    startMoveDrag(targetNodeId, e, immediate);
  };

  // Edit Path mode derived state
  const editPathState = useMemo(() => {
    if (mode !== "rig" || tool !== "edit-path" || !selectedEval) {
      return null;
    }
    if (
      selectedEval.node.type !== "shape" ||
      selectedEval.node.geometry.kind !== "path"
    ) {
      return null;
    }
    const parsed = parseSvgPath(selectedEval.node.geometry.d);
    const invWorld = invertMatrix(selectedEval.worldMatrix);
    return {
      node: selectedEval.node,
      worldMatrix: selectedEval.worldMatrix,
      invWorld,
      parsed,
    };
  }, [mode, tool, selectedEval]);

  // Pen mode parent group & transform resolution
  const penTargetState = useMemo(() => {
    if (mode !== "rig" || tool !== "pen" || !rig) {
      return null;
    }
    let parentGroupId = rig.root.id;
    if (penDraft) {
      const existing = findNodeById(rig.root, penDraft.parentGroupId);
      if (existing && existing.type === "group") {
        parentGroupId = existing.id;
      }
    } else if (selectedNodeId) {
      const selNode = findNodeById(rig.root, selectedNodeId);
      if (selNode) {
        if (selNode.type === "group") {
          parentGroupId = selNode.id;
        } else {
          parentGroupId = findParentOf(rig.root, selectedNodeId)?.id ?? rig.root.id;
        }
      }
    }
    const parentWorld =
      evaluation?.nodes.get(parentGroupId)?.worldMatrix ?? IDENTITY_MATRIX;
    const invParentWorld = invertMatrix(parentWorld);
    return {
      parentGroupId,
      parentWorld,
      invParentWorld,
    };
  }, [mode, tool, rig, penDraft, selectedNodeId, evaluation]);

  const handlePenCanvasPointerDown = (e: ReactPointerEvent<SVGElement>) => {
    if (mode !== "rig" || tool !== "pen" || !penTargetState) return;
    if (!penTargetState.invParentWorld) return;
    e.stopPropagation();

    const worldPt = clientToWorld(e.clientX, e.clientY);
    const localPt = applyMatrixToPoint(penTargetState.invParentWorld, worldPt);

    if (penDraft && penDraft.anchors.length >= 2) {
      const firstWorld = applyMatrixToPoint(
        penTargetState.parentWorld,
        penDraft.anchors[0],
      );
      const closeDistWorld = Math.hypot(
        worldPt.x - firstWorld.x,
        worldPt.y - firstWorld.y,
      );
      if (closeDistWorld <= 10 / viewport.zoom) {
        onCommitPenPath(true);
        return;
      }
    }

    const newAnchor: BezierAnchor = {
      x: localPt.x,
      y: localPt.y,
      handleMode: "corner",
    };

    const nextIndex = penDraft ? penDraft.anchors.length : 0;
    onSetPenDraft((prev) => {
      if (!prev) {
        return {
          parentGroupId: penTargetState.parentGroupId,
          anchors: [newAnchor],
          previewPoint: localPt,
          hoveringStart: false,
        };
      }
      return {
        ...prev,
        anchors: [...prev.anchors, newAnchor],
        previewPoint: localPt,
        hoveringStart: false,
      };
    });

    capturePointer(e.pointerId);
    dragRef.current = {
      kind: "pen-drag",
      anchorIndex: nextIndex,
      invParentWorld: penTargetState.invParentWorld,
      anchorLocalPt: localPt,
      startClientX: e.clientX,
      startClientY: e.clientY,
    };
  };

  const handlePathSegmentPointerDown = (e: ReactPointerEvent<SVGPathElement>) => {
    if (e.button === 1 || spacePressed) {
      startPan(e);
      return;
    }
    if (e.button !== 0 || !editPathState || !editPathState.parsed.ok) return;
    if (!editPathState.invWorld) return;
    e.stopPropagation();

    const worldPt = clientToWorld(e.clientX, e.clientY);
    const localPt = applyMatrixToPoint(editPathState.invWorld, worldPt);
    const hit = findClosestPointOnPath(editPathState.parsed.path, localPt);
    if (!hit) return;

    const inserted = insertAnchorOnSegment(
      editPathState.parsed.path,
      hit.subpathIndex,
      hit.segmentIndex,
      hit.t,
    );
    if (inserted.insertedAnchorIndex < 0) return;

    onUpdateShapePathD(
      editPathState.node.id,
      serializeSvgPath(inserted.path),
      true,
    );
    onSelectPathAnchor({
      nodeId: editPathState.node.id,
      subpathIndex: hit.subpathIndex,
      anchorIndex: inserted.insertedAnchorIndex,
    });
  };

  const handleAnchorPointerDown = (
    subpathIndex: number,
    anchorIndex: number,
    e: ReactPointerEvent<SVGElement>,
  ) => {
    if (e.button === 1 || spacePressed) {
      startPan(e);
      return;
    }
    if (e.button !== 0 || !editPathState || !editPathState.parsed.ok) return;
    e.stopPropagation();

    onSelectPathAnchor({
      nodeId: editPathState.node.id,
      subpathIndex,
      anchorIndex,
    });

    if (!editPathState.invWorld) return;
    const anchor =
      editPathState.parsed.path.subpaths[subpathIndex]?.anchors[anchorIndex];
    if (!anchor) return;

    const startWorld = clientToWorld(e.clientX, e.clientY);
    const startLocalPt = applyMatrixToPoint(editPathState.invWorld, startWorld);
    capturePointer(e.pointerId);
    dragRef.current = {
      kind: "edit-anchor",
      nodeId: editPathState.node.id,
      subpathIndex,
      anchorIndex,
      invWorld: editPathState.invWorld,
      initialPath: editPathState.parsed.path,
      startLocalPt,
      startAnchorPos: { x: anchor.x, y: anchor.y },
      startClientX: e.clientX,
      startClientY: e.clientY,
      undoPushed: false,
    };
  };

  const handleAnchorDoubleClick = (
    subpathIndex: number,
    anchorIndex: number,
    e: ReactMouseEvent<SVGElement>,
  ) => {
    if (!editPathState || !editPathState.parsed.ok) return;
    e.stopPropagation();
    const anchor =
      editPathState.parsed.path.subpaths[subpathIndex]?.anchors[anchorIndex];
    if (!anchor) return;
    const nextMode = anchor.handleMode === "smooth" ? "corner" : "smooth";
    const nextPath = setAnchorHandleMode(
      editPathState.parsed.path,
      subpathIndex,
      anchorIndex,
      nextMode,
    );
    onUpdateShapePathD(editPathState.node.id, serializeSvgPath(nextPath), true);
  };

  const handleHandlePointerDown = (
    subpathIndex: number,
    anchorIndex: number,
    which: "in" | "out",
    e: ReactPointerEvent<SVGElement>,
  ) => {
    if (e.button === 1 || spacePressed) {
      startPan(e);
      return;
    }
    if (e.button !== 0 || !editPathState || !editPathState.parsed.ok) return;
    e.stopPropagation();

    onSelectPathAnchor({
      nodeId: editPathState.node.id,
      subpathIndex,
      anchorIndex,
    });

    if (!editPathState.invWorld) return;
    capturePointer(e.pointerId);
    dragRef.current = {
      kind: "edit-handle",
      nodeId: editPathState.node.id,
      subpathIndex,
      anchorIndex,
      which,
      invWorld: editPathState.invWorld,
      initialPath: editPathState.parsed.path,
      startClientX: e.clientX,
      startClientY: e.clientY,
      undoPushed: false,
    };
  };

  const handleBackgroundPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button === 1 || spacePressed) {
      startPan(e);
      return;
    }
    if (e.button === 0 && mode === "rig" && tool === "pen") {
      handlePenCanvasPointerDown(e);
      return;
    }
    if (e.button === 0 && e.target === svgRef.current) {
      onSelectNode(null);
      onSelectPathAnchor(null);
    }
  };

  const handleShapePointerDown = (
    shapeId: string,
    e: ReactPointerEvent<SVGElement>,
  ) => {
    if (e.button === 1 || spacePressed) {
      startPan(e);
      return;
    }
    if (e.button !== 0) return;

    if (mode === "rig" && tool === "pen") {
      handlePenCanvasPointerDown(e);
      return;
    }

    e.stopPropagation();

    if (mode === "rig" && tool === "edit-path") {
      onSelectNode(shapeId);
      if (shapeId !== selectedNodeId) {
        onSelectPathAnchor(null);
      }
      return;
    }

    const targetNodeId = resolveCanvasTargetNodeId(
      rig,
      shapeId,
      mode,
      selectedNodeId,
    );
    onSelectNode(targetNodeId);

    if (tool === "move") {
      startSmartMoveOrLockedDrag(targetNodeId, e, false);
    } else if (tool === "rotate") {
      startRotateDragForNode(targetNodeId, e, false);
    }
  };

  const handleShapeDoubleClick = (
    shapeId: string,
    e: ReactMouseEvent<SVGElement>,
  ) => {
    if (mode !== "rig") return;
    if (tool === "pen") return;
    e.stopPropagation();
    onSelectNode(shapeId);
    if (rig) {
      const node = findNodeById(rig.root, shapeId);
      if (node && node.type === "shape" && node.geometry.kind === "path") {
        onSetTool("edit-path");
      }
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const session = dragRef.current;

    if (!session) {
      // Live rubber-band preview when hovering with the Pen tool
      if (
        mode === "rig" &&
        tool === "pen" &&
        penDraft &&
        penTargetState &&
        penTargetState.invParentWorld
      ) {
        const curWorld = clientToWorld(e.clientX, e.clientY);
        const curLocal = applyMatrixToPoint(
          penTargetState.invParentWorld,
          curWorld,
        );
        let hoveringStart = false;
        if (penDraft.anchors.length >= 2) {
          const firstWorld = applyMatrixToPoint(
            penTargetState.parentWorld,
            penDraft.anchors[0],
          );
          hoveringStart =
            Math.hypot(curWorld.x - firstWorld.x, curWorld.y - firstWorld.y) <=
            10 / viewport.zoom;
        }
        onSetPenDraft((prev) =>
          prev
            ? {
                ...prev,
                previewPoint: curLocal,
                hoveringStart,
              }
            : prev,
        );
      }
      return;
    }

    // Guard against stale uncaptured mouse sessions if button was released outside SVG
    if (
      e.pointerType === "mouse" &&
      e.buttons === 0 &&
      (session.kind === "move" || session.kind === "rotate") &&
      !session.hasMoved
    ) {
      dragRef.current = null;
      return;
    }

    if (session.kind === "pan") {
      const dx = e.clientX - session.startClientX;
      const dy = e.clientY - session.startClientY;
      onSetViewport({
        ...viewport,
        panX: session.startPanX + dx,
        panY: session.startPanY + dy,
      });
      return;
    }

    const curWorld = clientToWorld(e.clientX, e.clientY);

    if (session.kind === "edit-anchor") {
      if (!session.undoPushed) {
        if (
          Math.hypot(
            e.clientX - session.startClientX,
            e.clientY - session.startClientY,
          ) < DRAG_THRESHOLD_PX
        ) {
          return;
        }
        session.undoPushed = true;
        onPushUndoSnapshot();
      }
      const curLocal = applyMatrixToPoint(session.invWorld, curWorld);
      let dx = curLocal.x - session.startLocalPt.x;
      let dy = curLocal.y - session.startLocalPt.y;
      if (e.shiftKey) {
        const len = Math.hypot(dx, dy);
        if (len > 1e-6) {
          const snappedAngle =
            Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          dx = Math.cos(snappedAngle) * len;
          dy = Math.sin(snappedAngle) * len;
        }
      }
      const nextPos: Point2D = {
        x: session.startAnchorPos.x + dx,
        y: session.startAnchorPos.y + dy,
      };
      const nextPath = moveAnchor(
        session.initialPath,
        session.subpathIndex,
        session.anchorIndex,
        nextPos,
      );
      onUpdateShapePathD(session.nodeId, serializeSvgPath(nextPath), false);
      return;
    }

    if (session.kind === "edit-handle") {
      if (!session.undoPushed) {
        if (
          Math.hypot(
            e.clientX - session.startClientX,
            e.clientY - session.startClientY,
          ) < DRAG_THRESHOLD_PX
        ) {
          return;
        }
        session.undoPushed = true;
        onPushUndoSnapshot();
      }
      const curLocal = applyMatrixToPoint(session.invWorld, curWorld);
      const nextPath = moveHandle(
        session.initialPath,
        session.subpathIndex,
        session.anchorIndex,
        session.which,
        curLocal,
        {
          breakSmooth: e.altKey,
          snapAngleDeg: e.shiftKey ? 15 : undefined,
        },
      );
      onUpdateShapePathD(session.nodeId, serializeSvgPath(nextPath), false);
      return;
    }

    if (session.kind === "pen-drag") {
      if (
        Math.hypot(
          e.clientX - session.startClientX,
          e.clientY - session.startClientY,
        ) < DRAG_THRESHOLD_PX
      ) {
        return;
      }
      const curLocal = applyMatrixToPoint(session.invParentWorld, curWorld);
      let dx = curLocal.x - session.anchorLocalPt.x;
      let dy = curLocal.y - session.anchorLocalPt.y;
      if (e.shiftKey) {
        const len = Math.hypot(dx, dy);
        if (len > 1e-6) {
          const stepRad = (15 * Math.PI) / 180;
          const snappedAngle = Math.round(Math.atan2(dy, dx) / stepRad) * stepRad;
          dx = Math.cos(snappedAngle) * len;
          dy = Math.sin(snappedAngle) * len;
        }
      }
      const outHandle: Point2D = {
        x: session.anchorLocalPt.x + dx,
        y: session.anchorLocalPt.y + dy,
      };
      const inHandle: Point2D = {
        x: session.anchorLocalPt.x - dx,
        y: session.anchorLocalPt.y - dy,
      };
      onSetPenDraft((prev) => {
        if (!prev || !prev.anchors[session.anchorIndex]) return prev;
        const nextAnchors = prev.anchors.slice();
        nextAnchors[session.anchorIndex] = {
          ...nextAnchors[session.anchorIndex],
          inHandle,
          outHandle,
          handleMode: "smooth",
        };
        return {
          ...prev,
          anchors: nextAnchors,
          previewPoint: outHandle,
        };
      });
      return;
    }

    if (session.kind === "move") {
      if (!session.hasMoved) {
        if (
          Math.hypot(
            e.clientX - session.startClientX,
            e.clientY - session.startClientY,
          ) < DRAG_THRESHOLD_PX
        ) {
          return;
        }
        session.hasMoved = true;
        onPushUndoSnapshot();
        capturePointer(e.pointerId);
      }

      session.lastWorld = curWorld;
      const curParent = applyMatrixToPoint(session.invParentWorld, curWorld);
      const dx = curParent.x - session.startParentPt.x;
      const dy = curParent.y - session.startParentPt.y;
      const suspendPins =
        e.shiftKey && mode !== "rig" && Object.keys(pinnedIkTargets).length > 0;
      if (suspendPins) {
        session.usedShiftRigid = true;
      }
      onUpdateTransform(
        session.nodeId,
        {
          x: session.startX + dx,
          y: session.startY + dy,
        },
        { recordUndo: false, suspendPins },
      );
      return;
    }

    if (session.kind === "rotate") {
      const angleDeg =
        (Math.atan2(
          curWorld.y - session.worldPivot.y,
          curWorld.x - session.worldPivot.x,
        ) *
          180) /
        Math.PI;

      if (!session.hasMoved) {
        if (
          Math.hypot(
            e.clientX - session.startClientX,
            e.clientY - session.startClientY,
          ) < DRAG_THRESHOLD_PX
        ) {
          return;
        }
        session.hasMoved = true;
        onPushUndoSnapshot();
        capturePointer(e.pointerId);
        // Avoid an initial angular jump if the user clicked directly on top of the pivot
        if (session.startDistFromPivot < 4) {
          session.lastAngleDeg = angleDeg;
        }
      }

      let delta = angleDeg - session.lastAngleDeg;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      session.lastAngleDeg = angleDeg;
      session.accumulatedDeg += delta;

      let nextRot = session.startRotation + session.accumulatedDeg;
      if (e.shiftKey) {
        nextRot = Math.round(nextRot / 15) * 15;
      }
      const rotNode = rig ? findNodeById(rig.root, session.nodeId) : null;
      if (rotNode?.type === "group" && rotNode.constraints?.rotation) {
        nextRot = clampRotationToConstraint(
          nextRot,
          rotNode.constraints.rotation,
        ).value;
      }
      setLiveAngleReadout(nextRot);
      onUpdateTransform(
        session.nodeId,
        { rotation: nextRot },
        { recordUndo: false },
      );
      return;
    }

    if (session.kind === "scale") {
      const curDist = Math.max(
        2,
        Math.hypot(
          curWorld.x - session.worldPivot.x,
          curWorld.y - session.worldPivot.y,
        ),
      );
      const factor = curDist / session.startDist;
      onUpdateTransform(
        session.nodeId,
        {
          scaleX: session.startScaleX * factor,
          scaleY: session.startScaleY * factor,
        },
        { recordUndo: false },
      );
      return;
    }

    if (session.kind === "pivot") {
      const nextLocalPivot = applyMatrixToPoint(session.invNodeWorld, curWorld);
      onMovePivot(session.nodeId, nextLocalPivot, { recordUndo: false });
      return;
    }

    if (session.kind === "ik-target") {
      onApplyIkSolve(session.chainId, curWorld, false);
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const finished = dragRef.current;
    if (finished) {
      if (
        finished.kind === "move" &&
        finished.hasMoved &&
        finished.usedShiftRigid &&
        onShiftPinnedTargets
      ) {
        onShiftPinnedTargets(finished.nodeId, {
          x: finished.lastWorld.x - finished.startWorld.x,
          y: finished.lastWorld.y - finished.startWorld.y,
        });
      }
      dragRef.current = null;
      setLiveAngleReadout(null);
      releasePointer(e.pointerId);
    }
  };

  const shapeCursor =
    tool === "pen"
      ? "crosshair"
      : tool === "rotate"
        ? "grab"
        : "pointer";

  const clipDefs = useMemo(() => {
    if (!evaluation) return [];
    const defs: Array<{
      id: string;
      clipShapeNode: ShapeNode;
      matrix: Matrix2D;
      deformedPathD?: string;
    }> = [];
    const seen = new Set<string>();
    for (const ev of evaluation.nodes.values()) {
      if (!ev.effectiveVisible || !ev.resolvedClip) continue;
      const clipId = buildClipPathId(
        ev.id,
        ev.resolvedClip.clipShapeId,
        "canvas-",
      );
      if (seen.has(clipId)) continue;
      seen.add(clipId);
      const clipEval = evaluation.nodes.get(ev.resolvedClip.clipShapeId);
      defs.push({
        id: clipId,
        clipShapeNode: ev.resolvedClip.clipShapeNode,
        matrix: ev.resolvedClip.matrix,
        deformedPathD: clipEval?.deformedPathD,
      });
    }
    return defs;
  }, [evaluation]);

  const onionSkinLayers = useMemo(() => {
    if (
      mode !== "animation" ||
      !onionSkinEnabled ||
      !rig ||
      !activeAnimation
    ) {
      return [];
    }
    const ghosts: OnionSkinGhost[] = computeOnionSkinGhosts(
      activeAnimation,
      currentTime,
      onionSkinOptions,
    );
    return ghosts.map((ghost) => {
      const ghostEval = evaluateScene(rig, {
        animation: activeAnimation,
        time: ghost.time,
      });
      const prefix = `canvas-${ghost.idPrefix}`;
      const ghostClips: Array<{
        id: string;
        clipShapeNode: ShapeNode;
        matrix: Matrix2D;
        deformedPathD?: string;
      }> = [];
      const seen = new Set<string>();
      for (const ev of ghostEval.nodes.values()) {
        if (!ev.effectiveVisible || !ev.resolvedClip) continue;
        const clipId = buildClipPathId(
          ev.id,
          ev.resolvedClip.clipShapeId,
          prefix,
        );
        if (seen.has(clipId)) continue;
        seen.add(clipId);
        const clipEval = ghostEval.nodes.get(ev.resolvedClip.clipShapeId);
        ghostClips.push({
          id: clipId,
          clipShapeNode: ev.resolvedClip.clipShapeNode,
          matrix: ev.resolvedClip.matrix,
          deformedPathD: clipEval?.deformedPathD,
        });
      }
      return {
        ghost,
        prefix,
        evaluation: ghostEval,
        clipDefs: ghostClips,
      };
    });
  }, [mode, onionSkinEnabled, rig, activeAnimation, currentTime, onionSkinOptions]);

  const onionSkinFilterMatrices = useMemo(() => {
    if (onionSkinLayers.length === 0) return null;
    return {
      before: buildOnionSkinTintFilterMatrix(onionSkinOptions.beforeTint),
      after: buildOnionSkinTintFilterMatrix(onionSkinOptions.afterTint),
    };
  }, [onionSkinLayers.length, onionSkinOptions.beforeTint, onionSkinOptions.afterTint]);

  const renderGhostNode = (
    node: RigNode,
    ghostEval: EvaluationResult,
    clipPrefix: string,
  ): ReactNode => {
    const ev = ghostEval.nodes.get(node.id);
    if (!ev || !ev.effectiveVisible) return null;

    const transformAttr = matrixToSvg(ev.localMatrix);
    const opacityAttr =
      ev.localTransform.opacity < 1 ? ev.localTransform.opacity : undefined;
    const clipId = ev.resolvedClip
      ? buildClipPathId(node.id, ev.resolvedClip.clipShapeId, clipPrefix)
      : undefined;

    if (node.type === "shape") {
      const shapeGroup = (
        <g
          key={clipId ? undefined : node.id}
          transform={transformAttr}
          opacity={opacityAttr}
        >
          {renderGhostShapePrimitive(node, ev.deformedPathD)}
        </g>
      );
      return clipId ? (
        <g key={node.id} clipPath={`url(#${clipId})`}>
          {shapeGroup}
        </g>
      ) : (
        shapeGroup
      );
    }

    const childById = new Map(node.children.map((c) => [c.id, c]));
    const orderedChildren = ev.sortedChildIds
      ? ev.sortedChildIds
          .map((id) => childById.get(id))
          .filter((c): c is RigNode => c !== undefined)
      : node.children;

    const groupEl = (
      <g
        key={clipId ? undefined : node.id}
        transform={transformAttr}
        opacity={opacityAttr}
      >
        {orderedChildren.map((child) =>
          renderGhostNode(child, ghostEval, clipPrefix),
        )}
      </g>
    );
    return clipId ? (
      <g key={node.id} clipPath={`url(#${clipId})`}>
        {groupEl}
      </g>
    ) : (
      groupEl
    );
  };

  const renderRigNode = (node: RigNode): ReactNode => {
    if (!evaluation) return null;
    const ev = evaluation.nodes.get(node.id);
    if (!ev || !ev.effectiveVisible) return null;

    const transformAttr = matrixToSvg(ev.localMatrix);
    const opacityAttr =
      ev.localTransform.opacity < 1 ? ev.localTransform.opacity : undefined;
    const clipId = ev.resolvedClip
      ? buildClipPathId(node.id, ev.resolvedClip.clipShapeId, "canvas-")
      : undefined;

    if (node.type === "shape") {
      const isSelected = node.id === selectedNodeId;
      const shapeGroup = (
        <g
          key={clipId ? undefined : node.id}
          data-node-id={node.id}
          transform={transformAttr}
          opacity={opacityAttr}
          className={isSelected ? "canvas-node-selected" : undefined}
        >
          {renderShapePrimitive(
            node,
            (e) => handleShapePointerDown(node.id, e),
            (e) => handleShapeDoubleClick(node.id, e),
            shapeCursor,
            ev.deformedPathD,
          )}
        </g>
      );
      return clipId ? (
        <g key={node.id} clipPath={`url(#${clipId})`}>
          {shapeGroup}
        </g>
      ) : (
        shapeGroup
      );
    }

    const isSelected = node.id === selectedNodeId;
    const childById = new Map(node.children.map((c) => [c.id, c]));
    const orderedChildren = ev.sortedChildIds
      ? ev.sortedChildIds
          .map((id) => childById.get(id))
          .filter((c): c is RigNode => c !== undefined)
      : node.children;

    const groupEl = (
      <g
        key={clipId ? undefined : node.id}
        data-node-id={node.id}
        transform={transformAttr}
        opacity={opacityAttr}
        className={isSelected ? "canvas-node-selected" : undefined}
      >
        {orderedChildren.map((child) => renderRigNode(child))}
      </g>
    );
    return clipId ? (
      <g key={node.id} clipPath={`url(#${clipId})`}>
        {groupEl}
      </g>
    ) : (
      groupEl
    );
  };

  const cw = rig?.canvas.width ?? 512;
  const ch = rig?.canvas.height ?? 512;
  const invZoom = 1 / viewport.zoom;
  const gizmoRadius = 46 * invZoom;
  const handleR = 6 * invZoom;

  const worldTransform = `translate(${stageSize.width / 2 + viewport.panX} ${stageSize.height / 2 + viewport.panY}) scale(${viewport.zoom}) translate(${-cw / 2} ${-ch / 2})`;

  return (
    <section className="canvas-stage" ref={stageRef} aria-label="Canvas Viewport">
      {/* Floating Tool Bar */}
      <div className="canvas-floating-tools" role="toolbar" aria-label="Canvas Tools">
        <button
          type="button"
          className={`tool-btn ${tool === "move" ? "is-active" : ""}`}
          onClick={() => onSetTool("move")}
          title="Move tool (V)"
          aria-label="Move tool"
        >
          <Move size={15} />
          <span className="tool-btn__key">V</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${tool === "rotate" ? "is-active" : ""}`}
          onClick={() => onSetTool("rotate")}
          title="Rotate tool (R)"
          aria-label="Rotate tool"
        >
          <RotateCw size={15} />
          <span className="tool-btn__key">R</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${tool === "scale" ? "is-active" : ""}`}
          onClick={() => onSetTool("scale")}
          title="Scale tool (S)"
          aria-label="Scale tool"
        >
          <Scale size={15} />
          <span className="tool-btn__key">S</span>
        </button>
        <button
          type="button"
          className={`tool-btn tool-btn--pivot ${tool === "pivot" ? "is-active" : ""}`}
          onClick={() => onSetTool("pivot")}
          disabled={mode !== "rig"}
          title={
            mode === "rig"
              ? "Pivot edit tool (P) — move joint without shifting art"
              : "Pivot editing is available in Rig mode"
          }
          aria-label="Pivot edit tool"
        >
          <Crosshair size={15} />
          <span className="tool-btn__key">P</span>
        </button>

        <div className="tool-divider" />

        <button
          type="button"
          className={`tool-btn tool-btn--path ${tool === "edit-path" ? "is-active" : ""}`}
          onClick={() => onSetTool("edit-path")}
          disabled={mode !== "rig"}
          title={
            mode === "rig"
              ? "Edit Path tool (A) — drag bezier anchors & handles, click curve to insert"
              : "Edit Path is available in Rig mode"
          }
          aria-label="Edit Path tool"
        >
          <Spline size={15} />
          <span className="tool-btn__key">A</span>
        </button>

        <button
          type="button"
          className={`tool-btn tool-btn--pen ${tool === "pen" ? "is-active" : ""}`}
          onClick={() => onSetTool("pen")}
          disabled={mode !== "rig"}
          title={
            mode === "rig"
              ? "Pen tool (N) — click for corners, drag for smooth curves"
              : "Pen tool is available in Rig mode"
          }
          aria-label="Pen tool"
        >
          <PenTool size={15} />
          <span className="tool-btn__key">N</span>
        </button>

        {mode === "rig" && (
          <div className="shape-popover-wrap" ref={shapeMenuRef}>
            <button
              type="button"
              className={`tool-btn tool-btn--add-shape ${shapeMenuOpen ? "is-active" : ""}`}
              onClick={() => setShapeMenuOpen((open) => !open)}
              title="Add a primitive shape to the selected group"
              aria-label="Add shape"
              aria-expanded={shapeMenuOpen}
            >
              <Plus size={14} />
              <span className="tool-btn__label">Shape</span>
            </button>
            {shapeMenuOpen && (
              <div className="shape-popover" role="menu" aria-label="Add Shape">
                {SHAPE_KIND_ITEMS.map((item) => (
                  <button
                    key={item.kind}
                    type="button"
                    role="menuitem"
                    className="shape-popover__item"
                    onClick={() => {
                      onAddPrimitiveShape(item.kind);
                      setShapeMenuOpen(false);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="tool-divider" />

        <button
          type="button"
          className={`tool-btn ${showAllPivots ? "is-active-amber" : ""}`}
          onClick={onToggleShowAllPivots}
          title="Toggle all joint pivot markers"
          aria-label="Show all pivots"
        >
          <Target size={15} />
        </button>

        <button
          type="button"
          className={`tool-btn tool-btn--bones ${showBones ? "is-active-ik" : ""}`}
          onClick={onToggleShowBones}
          aria-pressed={showBones}
          title="Toggle Bones & IK overlay (B)"
          aria-label="Show Bones and IK"
        >
          <Bone size={15} />
          <span className="tool-btn__key">B</span>
        </button>
      </div>

      {/* Non-blocking Path / Transform Hint Banners */}
      {editPathState && !editPathState.parsed.ok && (
        <div
          className="canvas-hint-banner canvas-hint-banner--error"
          role="alert"
        >
          Invalid SVG path data: {editPathState.parsed.error}
        </div>
      )}
      {editPathState && editPathState.parsed.ok && !editPathState.invWorld && (
        <div
          className="canvas-hint-banner canvas-hint-banner--warn"
          role="status"
        >
          Path anchors cannot be dragged while this node or an ancestor has zero scale.
        </div>
      )}
      {penTargetState && !penTargetState.invParentWorld && (
        <div
          className="canvas-hint-banner canvas-hint-banner--warn"
          role="status"
        >
          Cannot draw with Pen inside a group with zero scale.
        </div>
      )}
      {lockedJointHint && (
        <div
          className="canvas-hint-banner canvas-hint-banner--lock"
          role="status"
          aria-live="polite"
        >
          <Lock size={12} />
          <span>{lockedJointHint}</span>
        </div>
      )}

      {/* Floating Pen HUD Bar */}
      {mode === "rig" && tool === "pen" && (
        <div className="pen-hud-bar" role="region" aria-label="Pen Tool Controls">
          <span className="pen-hud-bar__status">
            {penDraft && penDraft.anchors.length > 0
              ? `${penDraft.anchors.length} anchor${penDraft.anchors.length === 1 ? "" : "s"}`
              : "Click for corner · Drag for curve"}
          </span>
          <div className="pen-hud-bar__actions">
            <button
              type="button"
              className="btn btn--xs btn--primary"
              disabled={!penDraft || penDraft.anchors.length < 2}
              onClick={() => onCommitPenPath(false)}
              title="Finish open path (Enter)"
            >
              <Check size={12} />
              <span>Finish Open</span>
            </button>
            <button
              type="button"
              className="btn btn--xs"
              disabled={!penDraft || penDraft.anchors.length < 2}
              onClick={() => onCommitPenPath(true)}
              title="Close and commit path"
            >
              <span>Close Path</span>
            </button>
            <button
              type="button"
              className="btn btn--xs btn--ghost"
              onClick={onCancelPenDraft}
              title="Discard draft (Esc)"
            >
              <X size={12} />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {/* Floating Zoom Controls */}
      <div className="canvas-floating-zoom">
        <button
          type="button"
          className="icon-btn icon-btn--xs"
          onClick={() => {
            userAdjustedViewportRef.current = true;
            onSetViewport({
              ...viewport,
              zoom: Math.max(0.15, viewport.zoom / 1.2),
            });
          }}
          title="Zoom out"
          aria-label="Zoom out"
        >
          <ZoomOut size={13} />
        </button>
        <span className="zoom-readout">{Math.round(viewport.zoom * 100)}%</span>
        <button
          type="button"
          className="icon-btn icon-btn--xs"
          onClick={() => {
            userAdjustedViewportRef.current = true;
            onSetViewport({
              ...viewport,
              zoom: Math.min(8, viewport.zoom * 1.2),
            });
          }}
          title="Zoom in"
          aria-label="Zoom in"
        >
          <ZoomIn size={13} />
        </button>
        <button
          type="button"
          className="icon-btn icon-btn--xs"
          onClick={fitCanvas}
          title="Fit canvas to viewport"
          aria-label="Fit canvas"
        >
          <Maximize2 size={13} />
        </button>
        <button
          type="button"
          className="btn btn--xs btn--ghost"
          onClick={() => {
            userAdjustedViewportRef.current = true;
            onResetViewport();
          }}
          title="Reset to 100%"
        >
          1:1
        </button>
      </div>

      <svg
        ref={svgRef}
        className={`canvas-svg ${spacePressed ? "is-panning" : ""} ${mode === "rig" && tool === "pen" ? "is-pen-mode" : ""}`}
        onWheel={handleWheel}
        onPointerDown={handleBackgroundPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <defs>
          <pattern
            id="studio-grid-minor"
            width="24"
            height="24"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 24 0 L 0 0 0 24"
              fill="none"
              stroke="rgba(148, 163, 184, 0.08)"
              strokeWidth="1"
            />
          </pattern>
          <pattern
            id="studio-grid-major"
            width="120"
            height="120"
            patternUnits="userSpaceOnUse"
          >
            <rect width="120" height="120" fill="url(#studio-grid-minor)" />
            <path
              d="M 120 0 L 0 0 0 120"
              fill="none"
              stroke="rgba(148, 163, 184, 0.16)"
              strokeWidth="1"
            />
          </pattern>
          {clipDefs.map((def) => (
            <clipPath
              key={def.id}
              id={def.id}
              clipPathUnits="userSpaceOnUse"
            >
              {renderClipGeometryPrimitive(
                def.clipShapeNode,
                def.matrix,
                def.deformedPathD,
              )}
            </clipPath>
          ))}
          {onionSkinFilterMatrices && (
            <>
              <filter
                id="canvas-onion-filter-before"
                colorInterpolationFilters="sRGB"
              >
                <feColorMatrix
                  type="matrix"
                  values={onionSkinFilterMatrices.before}
                />
              </filter>
              <filter
                id="canvas-onion-filter-after"
                colorInterpolationFilters="sRGB"
              >
                <feColorMatrix
                  type="matrix"
                  values={onionSkinFilterMatrices.after}
                />
              </filter>
            </>
          )}
          {onionSkinLayers.map((layer) =>
            layer.clipDefs.map((def) => (
              <clipPath
                key={def.id}
                id={def.id}
                clipPathUnits="userSpaceOnUse"
              >
                {renderClipGeometryPrimitive(
                  def.clipShapeNode,
                  def.matrix,
                  def.deformedPathD,
                )}
              </clipPath>
            )),
          )}
        </defs>

        {/* Subtle infinite workspace grid */}
        <rect width="100%" height="100%" fill="url(#studio-grid-major)" />

        {rig && (
          <g transform={worldTransform}>
            {/* Artboard backdrop */}
            <rect
              x={0}
              y={0}
              width={cw}
              height={ch}
              fill={
                rig.canvas.background &&
                rig.canvas.background !== "transparent" &&
                rig.canvas.background !== "none"
                  ? rig.canvas.background
                  : "#0f172a"
              }
              stroke="rgba(148, 163, 184, 0.35)"
              strokeWidth={1 * invZoom}
              rx={4 * invZoom}
              onPointerDown={(e) => {
                if (e.button === 1 || spacePressed) {
                  startPan(e);
                } else if (e.button === 0 && mode === "rig" && tool === "pen") {
                  handlePenCanvasPointerDown(e);
                } else if (e.button === 0) {
                  onSelectNode(null);
                  onSelectPathAnchor(null);
                }
              }}
            />

            {/* Onion-Skin Ghost Layers (rendered behind active character, non-interactive) */}
            {onionSkinLayers.map((layer) => (
              <g
                key={layer.ghost.idPrefix}
                className="onion-skin-ghost"
                data-onion-skin={layer.ghost.direction}
                data-onion-step={layer.ghost.step}
                pointerEvents="none"
                filter={`url(#canvas-onion-filter-${layer.ghost.direction})`}
                opacity={layer.ghost.opacity}
              >
                {renderGhostNode(rig.root, layer.evaluation, layer.prefix)}
              </g>
            ))}

            {/* Evaluated Rig Scene */}
            {renderRigNode(rig.root)}

            {/* Show All Pivots Overlay */}
            {showAllPivots &&
              evaluation &&
              evaluation.drawOrder.map((ev) => {
                if (!ev.effectiveVisible || ev.id === selectedNodeId) return null;
                const wp = applyMatrixToPoint(ev.worldMatrix, ev.node.pivot);
                const r = 4 * invZoom;
                return (
                  <g
                    key={`pivot-${ev.id}`}
                    transform={`translate(${wp.x} ${wp.y})`}
                    pointerEvents="none"
                  >
                    <circle
                      r={r}
                      fill="none"
                      stroke="rgba(251, 191, 36, 0.65)"
                      strokeWidth={1.2 * invZoom}
                    />
                    <line
                      x1={-r * 1.4}
                      y1={0}
                      x2={r * 1.4}
                      y2={0}
                      stroke="rgba(251, 191, 36, 0.65)"
                      strokeWidth={1 * invZoom}
                    />
                    <line
                      x1={0}
                      y1={-r * 1.4}
                      x2={0}
                      y2={r * 1.4}
                      stroke="rgba(251, 191, 36, 0.65)"
                      strokeWidth={1 * invZoom}
                    />
                  </g>
                );
              })}

            {/* Bones & IK Overlay (toggled via B or toolbar button) */}
            {showBones && evaluation && (() => {
              const boneSticks: Array<{
                key: string;
                from: Point2D;
                to: Point2D;
              }> = [];
              for (const ev of evaluation.nodes.values()) {
                if (
                  ev.node.type !== "group" ||
                  !ev.effectiveVisible ||
                  !ev.parentId ||
                  ev.parentId === rig.root.id
                ) {
                  continue;
                }
                const parentEv = evaluation.nodes.get(ev.parentId);
                if (
                  !parentEv ||
                  parentEv.node.type !== "group" ||
                  !parentEv.effectiveVisible
                ) {
                  continue;
                }
                const from = applyMatrixToPoint(
                  parentEv.worldMatrix,
                  parentEv.node.pivot,
                );
                const to = applyMatrixToPoint(ev.worldMatrix, ev.node.pivot);
                if (Math.hypot(to.x - from.x, to.y - from.y) > 0.5) {
                  boneSticks.push({
                    key: `bone-${parentEv.id}-${ev.id}`,
                    from,
                    to,
                  });
                }
              }

              const enabledChains = (rig.ikChains ?? []).filter(
                (c) => c.enabled !== false,
              );
              const isIkInteractive = mode !== "rig";
              const targetR = 7.5 * invZoom;

              return (
                <g className="bones-ik-overlay">
                  {/* Skeleton bone sticks (parent -> child visible GroupNode pivots) */}
                  {boneSticks.map((stick) => (
                    <g key={stick.key} pointerEvents="none">
                      <line
                        x1={stick.from.x}
                        y1={stick.from.y}
                        x2={stick.to.x}
                        y2={stick.to.y}
                        className="bone-stick-halo"
                        strokeWidth={4.2 * invZoom}
                        strokeLinecap="round"
                      />
                      <line
                        x1={stick.from.x}
                        y1={stick.from.y}
                        x2={stick.to.x}
                        y2={stick.to.y}
                        className="bone-stick-line"
                        strokeWidth={1.8 * invZoom}
                        strokeLinecap="round"
                      />
                      <circle
                        cx={stick.from.x}
                        cy={stick.from.y}
                        r={2.8 * invZoom}
                        className="bone-joint-dot"
                        strokeWidth={1 * invZoom}
                      />
                      <circle
                        cx={stick.to.x}
                        cy={stick.to.y}
                        r={2.4 * invZoom}
                        className="bone-joint-dot"
                        strokeWidth={1 * invZoom}
                      />
                    </g>
                  ))}

                  {/* Highlighted IK chains + interactive/read-only IK Target handles */}
                  {enabledChains.map((chain) => {
                    const upperEv = evaluation.nodes.get(chain.upperId);
                    const lowerEv = evaluation.nodes.get(chain.lowerId);
                    const effEv = evaluation.nodes.get(chain.effectorId);
                    if (
                      !upperEv?.effectiveVisible ||
                      !lowerEv?.effectiveVisible ||
                      !effEv?.effectiveVisible
                    ) {
                      return null;
                    }
                    const pUpper = applyMatrixToPoint(
                      upperEv.worldMatrix,
                      upperEv.node.pivot,
                    );
                    const pLower = applyMatrixToPoint(
                      lowerEv.worldMatrix,
                      lowerEv.node.pivot,
                    );
                    const pEff = applyMatrixToPoint(
                      effEv.worldMatrix,
                      effEv.node.pivot,
                    );
                    const tooltip = isIkInteractive
                      ? `${chain.name} — drag to solve IK`
                      : `${chain.name} — Switch to Pose or Animation mode to drag IK targets`;

                    return (
                      <g key={`ik-chain-${chain.id}`} data-ik-chain={chain.id}>
                        <polyline
                          points={`${pUpper.x},${pUpper.y} ${pLower.x},${pLower.y} ${pEff.x},${pEff.y}`}
                          fill="none"
                          className="ik-chain-line"
                          strokeWidth={2.4 * invZoom}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          pointerEvents="none"
                        />
                        <circle
                          cx={pUpper.x}
                          cy={pUpper.y}
                          r={3.5 * invZoom}
                          className="ik-joint-dot"
                          strokeWidth={1.3 * invZoom}
                          pointerEvents="none"
                        />
                        <circle
                          cx={pLower.x}
                          cy={pLower.y}
                          r={3.8 * invZoom}
                          className="ik-joint-dot ik-joint-dot--elbow"
                          strokeWidth={1.3 * invZoom}
                          pointerEvents="none"
                        />
                        <g
                          transform={`translate(${pEff.x} ${pEff.y})`}
                          className={`ik-target-handle ${isIkInteractive ? "is-interactive" : "is-readonly"}`}
                          pointerEvents="auto"
                          style={{
                            cursor: isIkInteractive ? "grab" : "default",
                          }}
                          onPointerDown={
                            isIkInteractive
                              ? (e) => startIkTargetDrag(chain.id, e)
                              : undefined
                          }
                        >
                          <title>{tooltip}</title>
                          {/* Enlarged invisible hit area for comfortable mouse & touch dragging */}
                          <circle
                            r={targetR * 1.8}
                            fill="transparent"
                          />
                          <circle
                            r={targetR}
                            className="ik-target-ring"
                            strokeWidth={2 * invZoom}
                          />
                          <line
                            x1={-targetR * 1.45}
                            y1={0}
                            x2={-targetR * 0.55}
                            y2={0}
                            className="ik-target-tick"
                            strokeWidth={1.4 * invZoom}
                            pointerEvents="none"
                          />
                          <line
                            x1={targetR * 0.55}
                            y1={0}
                            x2={targetR * 1.45}
                            y2={0}
                            className="ik-target-tick"
                            strokeWidth={1.4 * invZoom}
                            pointerEvents="none"
                          />
                          <line
                            x1={0}
                            y1={-targetR * 1.45}
                            x2={0}
                            y2={-targetR * 0.55}
                            className="ik-target-tick"
                            strokeWidth={1.4 * invZoom}
                            pointerEvents="none"
                          />
                          <line
                            x1={0}
                            y1={targetR * 0.55}
                            x2={0}
                            y2={targetR * 1.45}
                            className="ik-target-tick"
                            strokeWidth={1.4 * invZoom}
                            pointerEvents="none"
                          />
                          <circle
                            r={2.5 * invZoom}
                            className="ik-target-core"
                            pointerEvents="none"
                          />
                        </g>
                      </g>
                    );
                  })}
                </g>
              );
            })()}

            {/* Pinned IK Target Badges (always visible in Pose/Anim when any chain is pinned) */}
            {mode !== "rig" &&
              evaluation &&
              Object.keys(pinnedIkTargets).length > 0 && (
                <g className="ik-pins-overlay">
                  {Object.entries(pinnedIkTargets).map(([chainId, pin]) => {
                    const chain = (rig.ikChains ?? []).find(
                      (c) => c.id === chainId && c.enabled !== false,
                    );
                    if (!chain) return null;
                    const pinR = 8.5 * invZoom;
                    const { x, y } = pin.targetWorld;
                    const tooltip = `${chain.name} — Pinned${pin.keepEffectorLevel ? " (Keep Flat)" : ""} · Drag to reposition`;
                    return (
                      <g
                        key={`ik-pin-${chainId}`}
                        data-ik-pin={chainId}
                        transform={`translate(${x} ${y})`}
                        className="ik-pin-badge"
                        pointerEvents="auto"
                        style={{ cursor: "grab" }}
                        onPointerDown={(e) => startIkTargetDrag(chainId, e)}
                      >
                        <title>{tooltip}</title>
                        {/* Enlarged hit target for comfortable drag */}
                        <circle r={pinR * 1.9} fill="transparent" />
                        {/* Outer emerald/cyan dashed anchor halo */}
                        <circle
                          r={pinR * 1.38}
                          className="ik-pin-badge__halo"
                          strokeWidth={1.6 * invZoom}
                          strokeDasharray={`${3.2 * invZoom} ${2.2 * invZoom}`}
                          pointerEvents="none"
                        />
                        {/* Solid anchor ring */}
                        <circle
                          r={pinR}
                          className="ik-pin-badge__ring"
                          strokeWidth={2.1 * invZoom}
                        />
                        {/* Crisp thumbtack / diamond anchor icon */}
                        <polygon
                          points={`0,${-pinR * 0.62} ${pinR * 0.55},0 0,${pinR * 0.62} ${-pinR * 0.55},0`}
                          className="ik-pin-badge__diamond"
                          pointerEvents="none"
                        />
                        {/* Ground-flat underline bar when keepEffectorLevel is active */}
                        {pin.keepEffectorLevel && (
                          <line
                            x1={-pinR * 1.1}
                            y1={pinR * 1.25}
                            x2={pinR * 1.1}
                            y2={pinR * 1.25}
                            className="ik-pin-badge__level-bar"
                            strokeWidth={2 * invZoom}
                            strokeLinecap="round"
                            pointerEvents="none"
                          />
                        )}
                      </g>
                    );
                  })}
                </g>
              )}

            {/* Selected Node Gizmos */}
            {selectedEval &&
              selectedWorldPivot &&
              tool !== "edit-path" &&
              tool !== "pen" && (
                <g className="canvas-gizmo">
                {/* Move Gizmo */}
                {tool === "move" && (
                  <g
                    transform={`translate(${selectedWorldPivot.x} ${selectedWorldPivot.y})`}
                  >
                    <line
                      x1={0}
                      y1={0}
                      x2={36 * invZoom}
                      y2={0}
                      stroke="#f87171"
                      strokeWidth={1.8 * invZoom}
                      pointerEvents="none"
                    />
                    <line
                      x1={0}
                      y1={0}
                      x2={0}
                      y2={36 * invZoom}
                      stroke="#34d399"
                      strokeWidth={1.8 * invZoom}
                      pointerEvents="none"
                    />
                    <circle
                      r={handleR * 1.25}
                      fill="rgba(56, 189, 248, 0.22)"
                      stroke="#38bdf8"
                      strokeWidth={1.8 * invZoom}
                      style={{ cursor: "move" }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        startSmartMoveOrLockedDrag(selectedEval.id, e, true);
                      }}
                    />
                  </g>
                )}

                {/* Rotate Gizmo */}
                {tool === "rotate" && (
                  <g
                    transform={`translate(${selectedWorldPivot.x} ${selectedWorldPivot.y})`}
                  >
                    <circle
                      r={gizmoRadius}
                      fill="none"
                      stroke="rgba(56, 189, 248, 0.75)"
                      strokeWidth={1.8 * invZoom}
                      strokeDasharray={`${4 * invZoom} ${3 * invZoom}`}
                      style={{ cursor: "grab" }}
                      onPointerDown={startRotateDrag}
                    />
                    <line
                      x1={0}
                      y1={0}
                      x2={0}
                      y2={-gizmoRadius}
                      stroke="rgba(56, 189, 248, 0.8)"
                      strokeWidth={1.5 * invZoom}
                      pointerEvents="none"
                    />
                    <circle
                      cx={0}
                      cy={-gizmoRadius}
                      r={handleR}
                      fill="#38bdf8"
                      stroke="#0f172a"
                      strokeWidth={1.5 * invZoom}
                      style={{ cursor: "grab" }}
                      onPointerDown={startRotateDrag}
                    />
                    {liveAngleReadout !== null && (
                      <g
                        transform={`translate(${gizmoRadius + 10 * invZoom} ${-8 * invZoom})`}
                        pointerEvents="none"
                      >
                        <rect
                          x={-4 * invZoom}
                          y={-12 * invZoom}
                          width={56 * invZoom}
                          height={20 * invZoom}
                          rx={4 * invZoom}
                          fill="rgba(15, 23, 42, 0.92)"
                          stroke="#38bdf8"
                          strokeWidth={1 * invZoom}
                        />
                        <text
                          x={24 * invZoom}
                          y={2 * invZoom}
                          textAnchor="middle"
                          fill="#f8fafc"
                          fontSize={11 * invZoom}
                          fontFamily="ui-monospace, monospace"
                        >
                          {liveAngleReadout.toFixed(1)}°
                        </text>
                      </g>
                    )}
                  </g>
                )}

                {/* Scale Gizmo */}
                {tool === "scale" && (
                  <g
                    transform={`translate(${selectedWorldPivot.x} ${selectedWorldPivot.y})`}
                  >
                    <line
                      x1={0}
                      y1={0}
                      x2={gizmoRadius}
                      y2={-gizmoRadius}
                      stroke="#a78bfa"
                      strokeWidth={1.6 * invZoom}
                      strokeDasharray={`${3 * invZoom} ${3 * invZoom}`}
                      pointerEvents="none"
                    />
                    <rect
                      x={gizmoRadius - handleR}
                      y={-gizmoRadius - handleR}
                      width={handleR * 2}
                      height={handleR * 2}
                      rx={2 * invZoom}
                      fill="#a78bfa"
                      stroke="#0f172a"
                      strokeWidth={1.5 * invZoom}
                      style={{ cursor: "nesw-resize" }}
                      onPointerDown={startScaleDrag}
                    />
                  </g>
                )}

                {/* Selected Pivot Crosshair (interactive in Pivot tool) */}
                <g
                  transform={`translate(${selectedWorldPivot.x} ${selectedWorldPivot.y})`}
                  style={{
                    cursor: tool === "pivot" && mode === "rig" ? "crosshair" : "default",
                  }}
                  onPointerDown={
                    tool === "pivot" && mode === "rig"
                      ? startPivotDrag
                      : undefined
                  }
                >
                  <circle
                    r={(tool === "pivot" ? 9 : 5.5) * invZoom}
                    fill={
                      tool === "pivot"
                        ? "rgba(251, 191, 36, 0.25)"
                        : "rgba(15, 23, 42, 0.7)"
                    }
                    stroke={tool === "pivot" ? "#fbbf24" : "#38bdf8"}
                    strokeWidth={(tool === "pivot" ? 2 : 1.5) * invZoom}
                  />
                  <line
                    x1={-10 * invZoom}
                    y1={0}
                    x2={10 * invZoom}
                    y2={0}
                    stroke={tool === "pivot" ? "#fbbf24" : "#38bdf8"}
                    strokeWidth={1.3 * invZoom}
                    pointerEvents="none"
                  />
                  <line
                    x1={0}
                    y1={-10 * invZoom}
                    x2={0}
                    y2={10 * invZoom}
                    stroke={tool === "pivot" ? "#fbbf24" : "#38bdf8"}
                    strokeWidth={1.3 * invZoom}
                    pointerEvents="none"
                  />
                </g>
              </g>
            )}

            {/* Edit Path Bezier Overlay (Rig mode + Edit Path tool) */}
            {editPathState && editPathState.parsed.ok && (
              <g className="path-edit-overlay">
                {/* Highlighted path outline & segment insertion hit-target */}
                <g transform={matrixToSvg(editPathState.worldMatrix)}>
                  <path
                    d={editPathState.node.geometry.kind === "path" ? editPathState.node.geometry.d : ""}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth={1.6}
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                    className="path-edit-outline"
                  />
                  {editPathState.invWorld && (
                    <path
                      d={editPathState.node.geometry.kind === "path" ? editPathState.node.geometry.d : ""}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={12}
                      vectorEffect="non-scaling-stroke"
                      style={{ cursor: "copy" }}
                      onPointerDown={handlePathSegmentPointerDown}
                    />
                  )}
                </g>

                {/* World-space tangent handles & anchor points */}
                {editPathState.parsed.path.subpaths.map((subpath, sIdx) =>
                  subpath.anchors.map((anchor, aIdx) => {
                    const aw = applyMatrixToPoint(editPathState.worldMatrix, anchor);
                    const inW = anchor.inHandle
                      ? applyMatrixToPoint(
                          editPathState.worldMatrix,
                          anchor.inHandle,
                        )
                      : null;
                    const outW = anchor.outHandle
                      ? applyMatrixToPoint(
                          editPathState.worldMatrix,
                          anchor.outHandle,
                        )
                      : null;
                    const isAnchorSelected =
                      pathSelection?.nodeId === editPathState.node.id &&
                      pathSelection.subpathIndex === sIdx &&
                      pathSelection.anchorIndex === aIdx;
                    const anchorSize = (isAnchorSelected ? 5.2 : 4.2) * invZoom;
                    const knobR = 3.6 * invZoom;
                    const canDrag = Boolean(editPathState.invWorld);

                    return (
                      <g key={`ep-${sIdx}-${aIdx}`}>
                        {/* Tangent lines */}
                        {inW && (
                          <line
                            x1={aw.x}
                            y1={aw.y}
                            x2={inW.x}
                            y2={inW.y}
                            className="path-handle-line"
                            strokeWidth={1.1 * invZoom}
                            pointerEvents="none"
                          />
                        )}
                        {outW && (
                          <line
                            x1={aw.x}
                            y1={aw.y}
                            x2={outW.x}
                            y2={outW.y}
                            className="path-handle-line"
                            strokeWidth={1.1 * invZoom}
                            pointerEvents="none"
                          />
                        )}

                        {/* Handle knobs */}
                        {inW && (
                          <circle
                            cx={inW.x}
                            cy={inW.y}
                            r={knobR}
                            className={`path-handle-knob ${isAnchorSelected ? "is-selected" : ""}`}
                            strokeWidth={1.4 * invZoom}
                            style={{ cursor: canDrag ? "pointer" : "not-allowed" }}
                            onPointerDown={(e) =>
                              handleHandlePointerDown(sIdx, aIdx, "in", e)
                            }
                          />
                        )}
                        {outW && (
                          <circle
                            cx={outW.x}
                            cy={outW.y}
                            r={knobR}
                            className={`path-handle-knob ${isAnchorSelected ? "is-selected" : ""}`}
                            strokeWidth={1.4 * invZoom}
                            style={{ cursor: canDrag ? "pointer" : "not-allowed" }}
                            onPointerDown={(e) =>
                              handleHandlePointerDown(sIdx, aIdx, "out", e)
                            }
                          />
                        )}

                        {/* Anchor marker: circle for smooth, square for corner */}
                        {anchor.handleMode === "smooth" ? (
                          <circle
                            cx={aw.x}
                            cy={aw.y}
                            r={anchorSize}
                            className={`path-anchor path-anchor--smooth ${isAnchorSelected ? "is-selected" : ""}`}
                            strokeWidth={1.6 * invZoom}
                            style={{ cursor: canDrag ? "move" : "pointer" }}
                            onPointerDown={(e) =>
                              handleAnchorPointerDown(sIdx, aIdx, e)
                            }
                            onDoubleClick={(e) =>
                              handleAnchorDoubleClick(sIdx, aIdx, e)
                            }
                          />
                        ) : (
                          <rect
                            x={aw.x - anchorSize}
                            y={aw.y - anchorSize}
                            width={anchorSize * 2}
                            height={anchorSize * 2}
                            className={`path-anchor path-anchor--corner ${isAnchorSelected ? "is-selected" : ""}`}
                            strokeWidth={1.6 * invZoom}
                            style={{ cursor: canDrag ? "move" : "pointer" }}
                            onPointerDown={(e) =>
                              handleAnchorPointerDown(sIdx, aIdx, e)
                            }
                            onDoubleClick={(e) =>
                              handleAnchorDoubleClick(sIdx, aIdx, e)
                            }
                          />
                        )}
                      </g>
                    );
                  }),
                )}
              </g>
            )}

            {/* Pen Draft Overlay (Rig mode + Pen tool) */}
            {mode === "rig" &&
              tool === "pen" &&
              penDraft &&
              penDraft.anchors.length > 0 &&
              penTargetState && (() => {
                const anchors = penDraft.anchors;
                const committedD =
                  anchors.length >= 2
                    ? serializeSvgPath({
                        subpaths: [{ anchors, closed: false }],
                      })
                    : "";
                const lastAnchor = anchors[anchors.length - 1];
                const firstAnchor = anchors[0];
                const targetPt = penDraft.hoveringStart
                  ? { x: firstAnchor.x, y: firstAnchor.y }
                  : penDraft.previewPoint;
                let rubberD = "";
                if (targetPt) {
                  const f = formatPathNumber;
                  const c1 = lastAnchor.outHandle;
                  const c2 = penDraft.hoveringStart
                    ? firstAnchor.inHandle
                    : undefined;
                  if (c1 || c2) {
                    const p1 = c1 ?? { x: lastAnchor.x, y: lastAnchor.y };
                    const p2 = c2 ?? targetPt;
                    rubberD = `M ${f(lastAnchor.x)} ${f(lastAnchor.y)} C ${f(p1.x)} ${f(p1.y)} ${f(p2.x)} ${f(p2.y)} ${f(targetPt.x)} ${f(targetPt.y)}`;
                  } else {
                    rubberD = `M ${f(lastAnchor.x)} ${f(lastAnchor.y)} L ${f(targetPt.x)} ${f(targetPt.y)}`;
                  }
                }
                const firstW = applyMatrixToPoint(
                  penTargetState.parentWorld,
                  firstAnchor,
                );
                return (
                  <g className="pen-draft-overlay" pointerEvents="none">
                    <g transform={matrixToSvg(penTargetState.parentWorld)}>
                      {committedD && (
                        <path
                          d={committedD}
                          fill="none"
                          stroke="#38bdf8"
                          strokeWidth={2}
                          vectorEffect="non-scaling-stroke"
                        />
                      )}
                      {rubberD && (
                        <path
                          d={rubberD}
                          fill="none"
                          className="pen-rubber-band"
                          strokeWidth={1.5}
                          strokeDasharray="5 4"
                          vectorEffect="non-scaling-stroke"
                        />
                      )}
                    </g>

                    {/* Close-path ring highlight on anchor 0 */}
                    {penDraft.hoveringStart && (
                      <circle
                        cx={firstW.x}
                        cy={firstW.y}
                        r={9 * invZoom}
                        className="pen-close-ring"
                        strokeWidth={1.8 * invZoom}
                      />
                    )}

                    {/* Draft anchors & handles */}
                    {anchors.map((anchor, idx) => {
                      const aw = applyMatrixToPoint(
                        penTargetState.parentWorld,
                        anchor,
                      );
                      const inW = anchor.inHandle
                        ? applyMatrixToPoint(
                            penTargetState.parentWorld,
                            anchor.inHandle,
                          )
                        : null;
                      const outW = anchor.outHandle
                        ? applyMatrixToPoint(
                            penTargetState.parentWorld,
                            anchor.outHandle,
                          )
                        : null;
                      const size = 4.2 * invZoom;
                      const knobR = 3.2 * invZoom;
                      const isLast = idx === anchors.length - 1;
                      return (
                        <g key={`pen-a-${idx}`}>
                          {inW && (
                            <>
                              <line
                                x1={aw.x}
                                y1={aw.y}
                                x2={inW.x}
                                y2={inW.y}
                                className="path-handle-line"
                                strokeWidth={1 * invZoom}
                              />
                              <circle
                                cx={inW.x}
                                cy={inW.y}
                                r={knobR}
                                className="path-handle-knob"
                                strokeWidth={1.3 * invZoom}
                              />
                            </>
                          )}
                          {outW && (
                            <>
                              <line
                                x1={aw.x}
                                y1={aw.y}
                                x2={outW.x}
                                y2={outW.y}
                                className="path-handle-line"
                                strokeWidth={1 * invZoom}
                              />
                              <circle
                                cx={outW.x}
                                cy={outW.y}
                                r={knobR}
                                className="path-handle-knob"
                                strokeWidth={1.3 * invZoom}
                              />
                            </>
                          )}
                          {anchor.handleMode === "smooth" ? (
                            <circle
                              cx={aw.x}
                              cy={aw.y}
                              r={size}
                              className={`path-anchor path-anchor--smooth ${isLast ? "is-selected" : ""}`}
                              strokeWidth={1.5 * invZoom}
                            />
                          ) : (
                            <rect
                              x={aw.x - size}
                              y={aw.y - size}
                              width={size * 2}
                              height={size * 2}
                              className={`path-anchor path-anchor--corner ${isLast ? "is-selected" : ""}`}
                              strokeWidth={1.5 * invZoom}
                            />
                          )}
                        </g>
                      );
                    })}
                  </g>
                );
              })()}
          </g>
        )}
      </svg>
    </section>
  );
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}
