import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  Crosshair,
  Maximize2,
  Move,
  RotateCw,
  Scale,
  Target,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  IDENTITY_MATRIX,
  applyMatrixToPoint,
  invertMatrix,
  matrixToSvg,
} from "../../core/math";
import { buildClipPathId } from "../../core/svgExport";
import { findParentOf } from "../../core/tree";
import type {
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
  ViewportState,
} from "../state/useStudioStore";

export const DRAG_THRESHOLD_PX = 3;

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
  mode: EditorMode;
  tool: CanvasTool;
  showAllPivots: boolean;
  selectedNodeId: string | null;
  viewport: ViewportState;
  onSetTool: (tool: CanvasTool) => void;
  onToggleShowAllPivots: () => void;
  onSelectNode: (id: string | null) => void;
  onSetViewport: (vp: ViewportState) => void;
  onResetViewport: () => void;
  onPushUndoSnapshot: () => void;
  onUpdateTransform: (
    nodeId: string,
    patch: PartialTransform2D,
    options?: { recordUndo?: boolean },
  ) => void;
  onMovePivot: (
    nodeId: string,
    pivot: Point2D,
    options?: { recordUndo?: boolean },
  ) => void;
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
      startX: number;
      startY: number;
      startClientX: number;
      startClientY: number;
      hasMoved: boolean;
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
    };

function renderShapePrimitive(
  node: ShapeNode,
  onPointerDown: (e: ReactPointerEvent<SVGElement>) => void,
  onDoubleClick: (e: ReactMouseEvent<SVGElement>) => void,
  cursor: string,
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
      return <path d={g.d} {...commonProps} />;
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

function renderClipGeometryPrimitive(node: ShapeNode, matrix: Matrix2D) {
  const transform = matrixToSvg(matrix);
  const g = node.geometry;

  switch (g.kind) {
    case "path":
      return <path transform={transform} d={g.d} />;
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

export function CanvasViewport({
  rig,
  evaluation,
  mode,
  tool,
  showAllPivots,
  selectedNodeId,
  viewport,
  onSetTool,
  onToggleShowAllPivots,
  onSelectNode,
  onSetViewport,
  onResetViewport,
  onPushUndoSnapshot,
  onUpdateTransform,
  onMovePivot,
  isMobile = false,
  fitKey,
}: CanvasViewportProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  const [stageMeasured, setStageMeasured] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [liveAngleReadout, setLiveAngleReadout] = useState<number | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const userAdjustedViewportRef = useRef(false);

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
      startX: evNode.localTransform.x,
      startY: evNode.localTransform.y,
      startClientX: e.clientX,
      startClientY: e.clientY,
      hasMoved: immediate,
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

  const handleBackgroundPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button === 1 || spacePressed) {
      startPan(e);
      return;
    }
    if (e.button === 0 && e.target === svgRef.current) {
      onSelectNode(null);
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
    e.stopPropagation();

    const targetNodeId = resolveCanvasTargetNodeId(
      rig,
      shapeId,
      mode,
      selectedNodeId,
    );
    onSelectNode(targetNodeId);

    if (tool === "move") {
      startMoveDrag(targetNodeId, e, false);
    } else if (tool === "rotate") {
      startRotateDragForNode(targetNodeId, e, false);
    }
  };

  const handleShapeDoubleClick = (
    shapeId: string,
    e: ReactMouseEvent<SVGElement>,
  ) => {
    if (mode !== "rig") return;
    e.stopPropagation();
    onSelectNode(shapeId);
  };

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const session = dragRef.current;
    if (!session) return;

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

      const curParent = applyMatrixToPoint(session.invParentWorld, curWorld);
      const dx = curParent.x - session.startParentPt.x;
      const dy = curParent.y - session.startParentPt.y;
      onUpdateTransform(
        session.nodeId,
        {
          x: session.startX + dx,
          y: session.startY + dy,
        },
        { recordUndo: false },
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
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (dragRef.current) {
      dragRef.current = null;
      setLiveAngleReadout(null);
      releasePointer(e.pointerId);
    }
  };

  const shapeCursor = tool === "rotate" ? "grab" : "pointer";

  const clipDefs = useMemo(() => {
    if (!evaluation) return [];
    const defs: Array<{
      id: string;
      clipShapeNode: ShapeNode;
      matrix: Matrix2D;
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
      defs.push({
        id: clipId,
        clipShapeNode: ev.resolvedClip.clipShapeNode,
        matrix: ev.resolvedClip.matrix,
      });
    }
    return defs;
  }, [evaluation]);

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
          className={`tool-btn ${showAllPivots ? "is-active-amber" : ""}`}
          onClick={onToggleShowAllPivots}
          title="Toggle all joint pivot markers"
          aria-label="Show all pivots"
        >
          <Target size={15} />
        </button>
      </div>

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
        className={`canvas-svg ${spacePressed ? "is-panning" : ""}`}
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
              {renderClipGeometryPrimitive(def.clipShapeNode, def.matrix)}
            </clipPath>
          ))}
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
                } else if (e.button === 0) {
                  onSelectNode(null);
                }
              }}
            />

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

            {/* Selected Node Gizmos */}
            {selectedEval && selectedWorldPivot && (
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
                        startMoveDrag(selectedEval.id, e);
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
