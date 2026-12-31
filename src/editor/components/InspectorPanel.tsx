import { useEffect, useMemo, useState } from "react";
import {
  Diamond,
  Eye,
  EyeOff,
  Lock,
  RotateCcw,
  Scissors,
  Spline,
  Trash2,
} from "lucide-react";
import {
  deleteAnchor,
  moveAnchor,
  parseSvgPath,
  serializeSvgPath,
  setAnchorHandleMode,
  toggleSubpathClosed,
} from "../../core/path";
import { findNodeById, listValidClipTargets } from "../../core/tree";
import type {
  AnimationDocument,
  EvaluationResult,
  PartialTransform2D,
  Point2D,
  PoseDocument,
  RigDocument,
  StrokeLinecap,
  StrokeLinejoin,
  Style,
  TransformProperty,
} from "../../core/types";
import type {
  CanvasTool,
  EditorMode,
  PathEditSelection,
} from "../state/useStudioStore";

export interface InspectorPanelProps {
  rig: RigDocument | null;
  rigPath: string | null;
  mode: EditorMode;
  tool: CanvasTool;
  activePose: PoseDocument | null;
  activePosePath: string | null;
  activeAnimation: AnimationDocument | null;
  activeAnimPath: string | null;
  currentTime: number;
  selectedNodeId: string | null;
  pathSelection: PathEditSelection | null;
  evaluation: EvaluationResult | null;
  onSetTool: (tool: CanvasTool) => void;
  onSelectPathAnchor: (sel: PathEditSelection | null) => void;
  onRenameNode: (nodeId: string, name: string) => void;
  onToggleVisibility: (nodeId: string) => void;
  onToggleNodeSlot: (nodeId: string, enabled: boolean) => void;
  onSetSlotVariant: (nodeId: string, variantId: string) => void;
  onClearPoseVariant: (nodeId: string) => void;
  onUpdateTransform: (nodeId: string, patch: PartialTransform2D) => void;
  onUpdateNodeClipBy: (nodeId: string, shapeId: string | undefined) => void;
  onMovePivot: (nodeId: string, pivot: Point2D) => void;
  onUpdateStyle: (nodeId: string, patch: Partial<Style>) => void;
  onUpdateShapePathD: (
    nodeId: string,
    d: string,
    recordUndo?: boolean,
  ) => void;
  onConvertToPath: (nodeId?: string) => void;
  onUpsertKeyframe: (
    nodeId: string,
    property: TransformProperty,
    time: number,
    value: number,
  ) => void;
  onUpsertVariantKeyframe: (
    nodeId: string,
    time: number,
    variantId: string,
  ) => void;
}

function basename(path: string | null, fallback: string): string {
  if (!path) return fallback;
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

export function InspectorPanel({
  rig,
  rigPath,
  mode,
  tool,
  activePose,
  activePosePath,
  activeAnimation,
  activeAnimPath,
  currentTime,
  selectedNodeId,
  pathSelection,
  evaluation,
  onSetTool,
  onSelectPathAnchor,
  onRenameNode,
  onToggleVisibility,
  onToggleNodeSlot,
  onSetSlotVariant,
  onClearPoseVariant,
  onUpdateTransform,
  onUpdateNodeClipBy,
  onMovePivot,
  onUpdateStyle,
  onUpdateShapePathD,
  onConvertToPath,
  onUpsertKeyframe,
  onUpsertVariantKeyframe,
}: InspectorPanelProps) {
  const node =
    rig && selectedNodeId ? findNodeById(rig.root, selectedNodeId) : null;
  const evaluated =
    evaluation && selectedNodeId
      ? evaluation.nodes.get(selectedNodeId) ?? null
      : null;

  const isRigMode = mode === "rig";
  const nodePathD =
    node?.type === "shape" && node.geometry.kind === "path"
      ? node.geometry.d
      : null;

  const [pathDraftD, setPathDraftD] = useState<string>(nodePathD ?? "");
  const [pathDraftError, setPathDraftError] = useState<string | null>(null);

  useEffect(() => {
    setPathDraftD(nodePathD ?? "");
    setPathDraftError(null);
  }, [selectedNodeId, nodePathD]);

  const parsedSelectedPath = useMemo(() => {
    if (nodePathD === null) return null;
    return parseSvgPath(nodePathD);
  }, [nodePathD]);

  const applyPathDraft = () => {
    if (!node || node.type !== "shape" || node.geometry.kind !== "path") return;
    const trimmed = pathDraftD.trim();
    if (trimmed === node.geometry.d) {
      setPathDraftError(null);
      return;
    }
    const parsed = parseSvgPath(trimmed);
    if (!parsed.ok) {
      setPathDraftError(parsed.error);
      return;
    }
    setPathDraftError(null);
    onUpdateShapePathD(node.id, trimmed, true);
  };

  const targetBadge =
    mode === "rig"
      ? { label: basename(rigPath, "rig.vstudio.json"), cls: "target-badge--rig" }
      : mode === "pose"
        ? {
            label: basename(activePosePath, "No pose selected"),
            cls: "target-badge--pose",
          }
        : {
            label: `${basename(activeAnimPath, "No animation")} @ ${currentTime.toFixed(2)}s`,
            cls: "target-badge--anim",
          };

  const canEditTransform =
    mode === "rig" ||
    (mode === "pose" && Boolean(activePose)) ||
    (mode === "animation" && Boolean(activeAnimation));

  const poseOverrides =
    mode === "pose" && activePose && node ? activePose.nodes[node.id] : undefined;

  const hasTrackFor = (prop: TransformProperty): boolean => {
    if (mode !== "animation" || !activeAnimation || !node) return false;
    return activeAnimation.tracks.some(
      (tr) => tr.nodeId === node.id && tr.property === prop,
    );
  };

  const hasKeyframeNow = (prop: TransformProperty): boolean => {
    if (mode !== "animation" || !activeAnimation || !node) return false;
    const track = activeAnimation.tracks.find(
      (tr) => tr.nodeId === node.id && tr.property === prop,
    );
    if (!track) return false;
    return track.keyframes.some((kf) => Math.abs(kf.time - currentTime) < 0.015);
  };

  const hasVariantTrack =
    mode === "animation" &&
    Boolean(activeAnimation) &&
    Boolean(node) &&
    activeAnimation!.tracks.some(
      (tr) => tr.nodeId === node!.id && tr.property === "variant",
    );

  const isVariantKeyedNow =
    mode === "animation" &&
    Boolean(activeAnimation) &&
    Boolean(node) &&
    Boolean(
      activeAnimation!.tracks
        .find((tr) => tr.nodeId === node!.id && tr.property === "variant")
        ?.keyframes.some((kf) => Math.abs(kf.time - currentTime) < 0.015),
    );

  const resolvedSlotVariant =
    node?.type === "group" && node.slot === true
      ? evaluated?.resolvedVariant ??
        node.activeVariant ??
        node.children[0]?.id ??
        ""
      : "";

  const renderNumberField = (
    label: string,
    prop: TransformProperty,
    value: number,
    step = 1,
    min?: number,
    max?: number,
  ) => {
    const isOverridden =
      (mode === "pose" && poseOverrides?.[prop] !== undefined) ||
      hasTrackFor(prop);
    const isKeyedNow = hasKeyframeNow(prop);

    return (
      <div
        key={prop}
        className={`inspector-field ${isOverridden ? "is-overridden" : ""}`}
      >
        <div className="inspector-field__header">
          <label className="inspector-field__label" htmlFor={`tf-${prop}`}>
            {label}
          </label>
          {mode === "animation" && node && activeAnimation && (
            <button
              type="button"
              className={`kf-mini-btn ${isKeyedNow ? "is-keyed" : ""}`}
              onClick={() => onUpsertKeyframe(node.id, prop, currentTime, value)}
              title={`Set keyframe for ${prop} at ${currentTime.toFixed(2)}s`}
              aria-label={`Keyframe ${prop}`}
            >
              <Diamond size={10} />
            </button>
          )}
        </div>
        <input
          id={`tf-${prop}`}
          type="number"
          className="studio-input"
          value={Number(value.toFixed(3))}
          step={step}
          min={min}
          max={max}
          disabled={!canEditTransform}
          onChange={(e) => {
            if (!node) return;
            const parsed = Number(e.target.value);
            if (!Number.isFinite(parsed)) return;
            onUpdateTransform(node.id, { [prop]: parsed });
          }}
        />
      </div>
    );
  };

  return (
    <aside className="studio-panel studio-panel--right" aria-label="Inspector">
      <div className="panel-header">
        <span className="panel-header__title">Inspector</span>
        <span className={`target-badge ${targetBadge.cls}`} title="Active edit target">
          {targetBadge.label}
        </span>
      </div>

      {!node || !evaluated ? (
        <div className="panel-empty">
          Select a node in the hierarchy or canvas to inspect its properties.
        </div>
      ) : (
        <div className="inspector-scroll">
          {/* Identity Section */}
          <section className="inspector-section">
            <div className="inspector-identity-row">
              <input
                type="text"
                className="studio-input inspector-name-input"
                value={node.name}
                disabled={!isRigMode}
                onChange={(e) => onRenameNode(node.id, e.target.value)}
                aria-label="Node name"
              />
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                onClick={() => onToggleVisibility(node.id)}
                title={node.visible ? "Hide node" : "Show node"}
                aria-label="Toggle visibility"
              >
                {node.visible ? <Eye size={14} /> : <EyeOff size={14} />}
              </button>
            </div>
            <div className="inspector-meta">
              <span className="meta-pill">id: {node.id}</span>
              <span className="meta-pill">
                {node.type === "group"
                  ? node.slot
                    ? "swap slot"
                    : "group"
                  : node.geometry.kind}
              </span>
            </div>
          </section>

          {/* Shape / Path Geometry Section (Rig mode, Shapes only) */}
          {node.type === "shape" && isRigMode && (
            <section className="inspector-section">
              <div className="section-title">
                <span>
                  {node.geometry.kind === "path" ? "Bezier Path" : "Shape Geometry"}
                </span>
                <span className="section-hint section-hint--rig">Edits Rig</span>
              </div>

              {node.geometry.kind !== "path" ? (
                <button
                  type="button"
                  className="btn btn--sm path-action-btn"
                  onClick={() => onConvertToPath(node.id)}
                  title="Convert primitive shape to an editable cubic bezier path"
                >
                  <Spline size={13} />
                  <span>Convert to Path</span>
                </button>
              ) : (
                <>
                  <div className="path-action-row">
                    <button
                      type="button"
                      className={`btn btn--sm path-action-btn ${tool === "edit-path" ? "is-active" : ""}`}
                      onClick={() =>
                        onSetTool(tool === "edit-path" ? "move" : "edit-path")
                      }
                      title="Toggle on-canvas Bezier anchor & handle editing (A)"
                    >
                      <Spline size={13} />
                      <span>
                        {tool === "edit-path" ? "Done Editing (A)" : "Edit Path (A)"}
                      </span>
                    </button>
                  </div>

                  {/* Selected Anchor Controls (active in Edit Path mode) */}
                  {tool === "edit-path" &&
                    parsedSelectedPath?.ok &&
                    pathSelection &&
                    pathSelection.nodeId === node.id &&
                    (() => {
                      const subpath =
                        parsedSelectedPath.path.subpaths[
                          pathSelection.subpathIndex
                        ];
                      const anchor =
                        subpath?.anchors[pathSelection.anchorIndex];
                      if (!subpath || !anchor) return null;

                      const canDeleteAnchor = !(
                        parsedSelectedPath.path.subpaths.length === 1 &&
                        subpath.anchors.length <= 2
                      );

                      return (
                        <div className="anchor-controls-card">
                          <div className="anchor-controls-card__header">
                            <span>
                              Anchor #{pathSelection.anchorIndex + 1}
                              {parsedSelectedPath.path.subpaths.length > 1
                                ? ` (Subpath ${pathSelection.subpathIndex + 1})`
                                : ""}
                            </span>
                            <span className="meta-pill">{anchor.handleMode}</span>
                          </div>

                          <div className="inspector-grid-2">
                            <div className="inspector-field">
                              <label
                                className="inspector-field__label"
                                htmlFor="anchor-x"
                              >
                                Anchor X
                              </label>
                              <input
                                id="anchor-x"
                                type="number"
                                className="studio-input"
                                step={1}
                                value={Number(anchor.x.toFixed(2))}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (!Number.isFinite(v)) return;
                                  const next = moveAnchor(
                                    parsedSelectedPath.path,
                                    pathSelection.subpathIndex,
                                    pathSelection.anchorIndex,
                                    { x: v, y: anchor.y },
                                  );
                                  onUpdateShapePathD(
                                    node.id,
                                    serializeSvgPath(next),
                                    true,
                                  );
                                }}
                              />
                            </div>
                            <div className="inspector-field">
                              <label
                                className="inspector-field__label"
                                htmlFor="anchor-y"
                              >
                                Anchor Y
                              </label>
                              <input
                                id="anchor-y"
                                type="number"
                                className="studio-input"
                                step={1}
                                value={Number(anchor.y.toFixed(2))}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (!Number.isFinite(v)) return;
                                  const next = moveAnchor(
                                    parsedSelectedPath.path,
                                    pathSelection.subpathIndex,
                                    pathSelection.anchorIndex,
                                    { x: anchor.x, y: v },
                                  );
                                  onUpdateShapePathD(
                                    node.id,
                                    serializeSvgPath(next),
                                    true,
                                  );
                                }}
                              />
                            </div>
                          </div>

                          <div className="path-toggle-group" role="group" aria-label="Handle mode">
                            <button
                              type="button"
                              className={`path-toggle-btn ${anchor.handleMode === "smooth" ? "is-active" : ""}`}
                              onClick={() => {
                                const next = setAnchorHandleMode(
                                  parsedSelectedPath.path,
                                  pathSelection.subpathIndex,
                                  pathSelection.anchorIndex,
                                  "smooth",
                                );
                                onUpdateShapePathD(
                                  node.id,
                                  serializeSvgPath(next),
                                  true,
                                );
                              }}
                            >
                              Smooth
                            </button>
                            <button
                              type="button"
                              className={`path-toggle-btn ${anchor.handleMode === "corner" ? "is-active" : ""}`}
                              onClick={() => {
                                const next = setAnchorHandleMode(
                                  parsedSelectedPath.path,
                                  pathSelection.subpathIndex,
                                  pathSelection.anchorIndex,
                                  "corner",
                                );
                                onUpdateShapePathD(
                                  node.id,
                                  serializeSvgPath(next),
                                  true,
                                );
                              }}
                            >
                              Corner
                            </button>
                          </div>

                          <div className="path-action-row">
                            <button
                              type="button"
                              className="btn btn--xs path-sub-btn"
                              onClick={() => {
                                const next = toggleSubpathClosed(
                                  parsedSelectedPath.path,
                                  pathSelection.subpathIndex,
                                );
                                onUpdateShapePathD(
                                  node.id,
                                  serializeSvgPath(next),
                                  true,
                                );
                              }}
                            >
                              {subpath.closed ? "Closed → Open" : "Open → Closed"}
                            </button>
                            <button
                              type="button"
                              className="btn btn--xs path-delete-btn"
                              disabled={!canDeleteAnchor}
                              onClick={() => {
                                const next = deleteAnchor(
                                  parsedSelectedPath.path,
                                  pathSelection.subpathIndex,
                                  pathSelection.anchorIndex,
                                );
                                if (next !== parsedSelectedPath.path) {
                                  onUpdateShapePathD(
                                    node.id,
                                    serializeSvgPath(next),
                                    true,
                                  );
                                  onSelectPathAnchor(null);
                                }
                              }}
                              title={
                                canDeleteAnchor
                                  ? "Delete selected anchor (Delete)"
                                  : "Cannot delete anchor: path must keep at least 2 anchors"
                              }
                            >
                              <Trash2 size={11} />
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                  {/* Raw SVG path `d` editor */}
                  <div className="inspector-field">
                    <div className="inspector-field__header">
                      <label
                        className="inspector-field__label"
                        htmlFor="path-d-input"
                      >
                        SVG Path Data (d)
                      </label>
                      {pathDraftD.trim() !== node.geometry.d && (
                        <button
                          type="button"
                          className="slot-key-btn"
                          onClick={applyPathDraft}
                        >
                          Apply
                        </button>
                      )}
                    </div>
                    <textarea
                      id="path-d-input"
                      className="studio-input path-d-textarea"
                      rows={3}
                      value={pathDraftD}
                      onChange={(e) => {
                        setPathDraftD(e.target.value);
                        if (pathDraftError) setPathDraftError(null);
                      }}
                      onBlur={applyPathDraft}
                      spellCheck={false}
                    />
                    {pathDraftError && (
                      <div className="path-d-error" role="alert">
                        {pathDraftError}
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          )}

          {/* Swap Slot Section (Groups only) */}
          {node.type === "group" && (isRigMode || node.slot === true) && (
            <section className="inspector-section">
              <div className="section-title">
                <span>Swap Slot</span>
                {node.slot === true && mode === "rig" && (
                  <span className="section-hint section-hint--rig">
                    Edits Rig
                  </span>
                )}
                {node.slot === true && mode === "pose" && (
                  <span className="section-hint section-hint--pose">
                    Edits Pose
                  </span>
                )}
                {node.slot === true && mode === "animation" && (
                  <span className="section-hint section-hint--anim">
                    Keys @ {currentTime.toFixed(2)}s
                  </span>
                )}
              </div>

              {isRigMode && (
                <label className="inspector-checkbox-row">
                  <input
                    type="checkbox"
                    checked={Boolean(node.slot)}
                    onChange={(e) =>
                      onToggleNodeSlot(node.id, e.target.checked)
                    }
                  />
                  <span>Swap Slot (mutually exclusive children)</span>
                </label>
              )}

              {node.slot === true && (
                <div
                  className={`inspector-field ${
                    (mode === "pose" && poseOverrides?.variant !== undefined) ||
                    hasVariantTrack
                      ? "is-overridden-variant"
                      : ""
                  }`}
                >
                  <div className="inspector-field__header">
                    <label
                      className="inspector-field__label"
                      htmlFor="slot-active-variant"
                    >
                      Active Variant
                    </label>
                    {mode === "pose" && poseOverrides?.variant !== undefined && (
                      <button
                        type="button"
                        className="slot-reset-btn"
                        onClick={() => onClearPoseVariant(node.id)}
                        title="Reset pose override back to rig default"
                      >
                        <RotateCcw size={10} />
                        <span>Reset</span>
                      </button>
                    )}
                    {mode === "animation" &&
                      activeAnimation &&
                      resolvedSlotVariant && (
                        <button
                          type="button"
                          className={`slot-key-btn ${isVariantKeyedNow ? "is-keyed" : ""}`}
                          onClick={() =>
                            onUpsertVariantKeyframe(
                              node.id,
                              currentTime,
                              resolvedSlotVariant,
                            )
                          }
                          title={`Key variant "${resolvedSlotVariant}" at ${currentTime.toFixed(2)}s`}
                        >
                          <Diamond size={10} />
                          <span>Key Variant</span>
                        </button>
                      )}
                  </div>

                  {node.children.length === 0 ? (
                    <div className="slot-empty-note">
                      Empty slot — add or reparent children in Rig mode.
                    </div>
                  ) : (
                    <select
                      id="slot-active-variant"
                      className="studio-select studio-select--variant"
                      value={resolvedSlotVariant}
                      disabled={!canEditTransform}
                      onChange={(e) => {
                        if (e.target.value) {
                          onSetSlotVariant(node.id, e.target.value);
                        }
                      }}
                    >
                      {node.children.map((child) => (
                        <option key={child.id} value={child.id}>
                          {child.name} ({child.id})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Transform Section */}
          <section className="inspector-section">
            <div className="section-title">
              <span>Transform</span>
              {mode === "pose" && (
                <span className="section-hint section-hint--pose">
                  Edits Pose
                </span>
              )}
              {mode === "animation" && (
                <span className="section-hint section-hint--anim">
                  Keys @ {currentTime.toFixed(2)}s
                </span>
              )}
            </div>
            <div className="inspector-grid-2">
              {renderNumberField("X", "x", evaluated.localTransform.x, 1)}
              {renderNumberField("Y", "y", evaluated.localTransform.y, 1)}
              {renderNumberField(
                "Rotation (°)",
                "rotation",
                evaluated.localTransform.rotation,
                1,
              )}
              {renderNumberField(
                "Opacity",
                "opacity",
                evaluated.localTransform.opacity,
                0.05,
                0,
                1,
              )}
              {renderNumberField(
                "Scale X",
                "scaleX",
                evaluated.localTransform.scaleX,
                0.05,
              )}
              {renderNumberField(
                "Scale Y",
                "scaleY",
                evaluated.localTransform.scaleY,
                0.05,
              )}
              {renderNumberField(
                "Z-Index",
                "zIndex",
                evaluated.localTransform.zIndex ?? 0,
                1,
              )}
            </div>
          </section>

          {/* Clip Mask Section */}
          {rig && (isRigMode || Boolean(node.clipBy)) && (
            <section className="inspector-section">
              <div className="section-title">
                <span>Clip Mask</span>
                {!isRigMode && (
                  <span
                    className="section-lock"
                    title="Switch to Rig mode to change clip masks"
                  >
                    <Lock size={11} /> Rig only
                  </span>
                )}
              </div>
              {isRigMode ? (
                <div className="inspector-field">
                  <label
                    className="inspector-field__label"
                    htmlFor="node-clip-by"
                  >
                    Clip By Shape
                  </label>
                  <select
                    id="node-clip-by"
                    className="studio-select studio-select--clip"
                    value={node.clipBy ?? ""}
                    onChange={(e) =>
                      onUpdateNodeClipBy(node.id, e.target.value || undefined)
                    }
                  >
                    <option value="">None</option>
                    {listValidClipTargets(rig.root, node.id).map((shape) => (
                      <option key={shape.id} value={shape.id}>
                        {shape.name} ({shape.id})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div
                  className="clip-readonly-badge"
                  title={`Clipped by ${node.clipBy}`}
                >
                  <Scissors size={12} />
                  <span>
                    Clipped by <code>{node.clipBy}</code>
                  </span>
                </div>
              )}
            </section>
          )}

          {/* Pivot Section */}
          <section className="inspector-section">
            <div className="section-title">
              <span>Joint Pivot</span>
              {!isRigMode && (
                <span className="section-lock" title="Switch to Rig mode to move pivots">
                  <Lock size={11} /> Rig only
                </span>
              )}
            </div>
            <div className="inspector-grid-2">
              <div className="inspector-field">
                <label className="inspector-field__label" htmlFor="pivot-x">
                  Pivot X
                </label>
                <input
                  id="pivot-x"
                  type="number"
                  className="studio-input"
                  value={Number(node.pivot.x.toFixed(3))}
                  step={1}
                  disabled={!isRigMode}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) {
                      onMovePivot(node.id, { x: v, y: node.pivot.y });
                    }
                  }}
                />
              </div>
              <div className="inspector-field">
                <label className="inspector-field__label" htmlFor="pivot-y">
                  Pivot Y
                </label>
                <input
                  id="pivot-y"
                  type="number"
                  className="studio-input"
                  value={Number(node.pivot.y.toFixed(3))}
                  step={1}
                  disabled={!isRigMode}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) {
                      onMovePivot(node.id, { x: node.pivot.x, y: v });
                    }
                  }}
                />
              </div>
            </div>
          </section>

          {/* Style Section (Shapes only) */}
          {node.type === "shape" && (
            <section className="inspector-section">
              <div className="section-title">
                <span>Style</span>
                {!isRigMode && (
                  <span className="section-lock" title="Switch to Rig mode to edit styles">
                    <Lock size={11} /> Rig only
                  </span>
                )}
              </div>

              <div className="inspector-field">
                <label className="inspector-field__label" htmlFor="style-fill">
                  Fill
                </label>
                <div className="color-input-row">
                  <input
                    type="color"
                    className="color-swatch"
                    value={isHexColor(node.style.fill) ? node.style.fill : "#38bdf8"}
                    disabled={!isRigMode}
                    onChange={(e) =>
                      onUpdateStyle(node.id, { fill: e.target.value })
                    }
                    aria-label="Fill color picker"
                  />
                  <input
                    id="style-fill"
                    type="text"
                    className="studio-input"
                    value={node.style.fill}
                    disabled={!isRigMode}
                    onChange={(e) =>
                      onUpdateStyle(node.id, { fill: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="inspector-field">
                <label className="inspector-field__label" htmlFor="style-stroke">
                  Stroke
                </label>
                <div className="color-input-row">
                  <input
                    type="color"
                    className="color-swatch"
                    value={
                      isHexColor(node.style.stroke) ? node.style.stroke : "#0f172a"
                    }
                    disabled={!isRigMode}
                    onChange={(e) =>
                      onUpdateStyle(node.id, { stroke: e.target.value })
                    }
                    aria-label="Stroke color picker"
                  />
                  <input
                    id="style-stroke"
                    type="text"
                    className="studio-input"
                    value={node.style.stroke}
                    disabled={!isRigMode}
                    onChange={(e) =>
                      onUpdateStyle(node.id, { stroke: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="inspector-grid-2">
                <div className="inspector-field">
                  <label
                    className="inspector-field__label"
                    htmlFor="style-stroke-width"
                  >
                    Stroke Width
                  </label>
                  <input
                    id="style-stroke-width"
                    type="number"
                    className="studio-input"
                    min={0}
                    step={0.5}
                    value={node.style.strokeWidth}
                    disabled={!isRigMode}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 0) {
                        onUpdateStyle(node.id, { strokeWidth: v });
                      }
                    }}
                  />
                </div>

                <div className="inspector-field">
                  <label className="inspector-field__label" htmlFor="style-cap">
                    Line Cap
                  </label>
                  <select
                    id="style-cap"
                    className="studio-select studio-select--xs"
                    value={node.style.strokeLinecap ?? "butt"}
                    disabled={!isRigMode}
                    onChange={(e) =>
                      onUpdateStyle(node.id, {
                        strokeLinecap: e.target.value as StrokeLinecap,
                      })
                    }
                  >
                    <option value="butt">butt</option>
                    <option value="round">round</option>
                    <option value="square">square</option>
                  </select>
                </div>

                <div className="inspector-field">
                  <label className="inspector-field__label" htmlFor="style-join">
                    Line Join
                  </label>
                  <select
                    id="style-join"
                    className="studio-select studio-select--xs"
                    value={node.style.strokeLinejoin ?? "miter"}
                    disabled={!isRigMode}
                    onChange={(e) =>
                      onUpdateStyle(node.id, {
                        strokeLinejoin: e.target.value as StrokeLinejoin,
                      })
                    }
                  >
                    <option value="miter">miter</option>
                    <option value="round">round</option>
                    <option value="bevel">bevel</option>
                  </select>
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </aside>
  );
}
