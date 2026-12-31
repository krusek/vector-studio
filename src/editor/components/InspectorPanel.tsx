import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Bone,
  Diamond,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Gauge,
  Lock,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Scissors,
  Spline,
  Trash2,
  Unlock,
  Waves,
  X,
} from "lucide-react";
import {
  isNodeTranslateLocked,
  type PinnedIkTarget,
} from "../../core/ik";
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
  CurveDeformer,
  EvaluationResult,
  GroupNode,
  IkBendDirection,
  IkChain,
  PartialTransform2D,
  Point2D,
  PoseDocument,
  RigDocument,
  RotationConstraint,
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
  pinnedIkTargets?: Record<string, PinnedIkTarget>;
  unlockedTranslateNodes?: Set<string>;
  isEffectivelyTranslateLocked?: (nodeId: string) => boolean;
  onSetTool: (tool: CanvasTool) => void;
  onSelectPathAnchor: (sel: PathEditSelection | null) => void;
  onRenameNode: (nodeId: string, name: string) => void;
  onToggleVisibility: (nodeId: string) => void;
  onToggleNodeSlot: (nodeId: string, enabled: boolean) => void;
  onSetSlotVariant: (nodeId: string, variantId: string) => void;
  onClearPoseVariant: (nodeId: string) => void;
  onUpdateTransform: (nodeId: string, patch: PartialTransform2D) => void;
  onUpdateNodeClipBy: (nodeId: string, shapeId: string | undefined) => void;
  onSetRotationConstraint: (
    nodeId: string,
    constraint: RotationConstraint | undefined,
  ) => void;
  onSetNodeTranslateLock?: (
    nodeId: string,
    lockTranslate: boolean | null | undefined,
  ) => boolean;
  onToggleNodeTranslateUnlock?: (nodeId: string) => void;
  onPinIkChain?: (chainId: string, keepEffectorLevel?: boolean) => boolean;
  onUnpinIkChain?: (chainId: string) => void;
  onSetPinKeepLevel?: (chainId: string, keepEffectorLevel: boolean) => void;
  onUnpinAllIk?: () => void;
  onSetNodeDeformer: (
    shapeId: string,
    deformer: CurveDeformer | undefined,
  ) => void;
  onAddRigIkChain: (chain: IkChain) => boolean;
  onToggleRigIkChain: (chainId: string) => void;
  onFlipRigIkChainBend: (chainId: string) => void;
  onRemoveRigIkChain: (chainId: string) => void;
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

function collectGroupNodes(root: GroupNode): GroupNode[] {
  const result: GroupNode[] = [];
  const walk = (g: GroupNode) => {
    result.push(g);
    for (const child of g.children) {
      if (child.type === "group") {
        walk(child);
      }
    }
  };
  walk(root);
  return result;
}

function makeUniqueIkId(existing: IkChain[], base: string): string {
  const slug =
    base
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "") || "ik_chain";
  const used = new Set(existing.map((c) => c.id));
  if (!used.has(slug)) return slug;
  let i = 2;
  while (used.has(`${slug}_${i}`)) i += 1;
  return `${slug}_${i}`;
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
  pinnedIkTargets = {},
  unlockedTranslateNodes,
  isEffectivelyTranslateLocked,
  onSetTool,
  onSelectPathAnchor,
  onRenameNode,
  onToggleVisibility,
  onToggleNodeSlot,
  onSetSlotVariant,
  onClearPoseVariant,
  onUpdateTransform,
  onUpdateNodeClipBy,
  onSetRotationConstraint,
  onSetNodeTranslateLock,
  onToggleNodeTranslateUnlock,
  onPinIkChain,
  onUnpinIkChain,
  onSetPinKeepLevel,
  onUnpinAllIk,
  onSetNodeDeformer,
  onAddRigIkChain,
  onToggleRigIkChain,
  onFlipRigIkChainBend,
  onRemoveRigIkChain,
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

  // Rotation limits draft state (synced to selected GroupNode)
  const rotConstraint =
    node?.type === "group" ? node.constraints?.rotation : undefined;
  const [limitMinDraft, setLimitMinDraft] = useState<string>(
    rotConstraint ? String(rotConstraint.min) : "-90",
  );
  const [limitMaxDraft, setLimitMaxDraft] = useState<string>(
    rotConstraint ? String(rotConstraint.max) : "90",
  );

  // Curve deformer draft state (synced to selected path ShapeNode)
  const shapeDeformer =
    node?.type === "shape" && node.geometry.kind === "path"
      ? node.deformer
      : undefined;
  const [draftDeformerBones, setDraftDeformerBones] = useState<string[]>(
    shapeDeformer?.boneIds ?? [],
  );
  const [selectedBoneToAdd, setSelectedBoneToAdd] = useState<string>("");

  // Add 2-Bone IK form state (Rig mode)
  const [showAddIkForm, setShowAddIkForm] = useState<boolean>(false);
  const [ikUpperId, setIkUpperId] = useState<string>("");
  const [ikLowerId, setIkLowerId] = useState<string>("");
  const [ikEffectorId, setIkEffectorId] = useState<string>("");
  const [ikNameDraft, setIkNameDraft] = useState<string>("");
  const [ikBendDraft, setIkBendDraft] = useState<IkBendDirection>(1);

  useEffect(() => {
    setPathDraftD(nodePathD ?? "");
    setPathDraftError(null);
  }, [selectedNodeId, nodePathD]);

  useEffect(() => {
    setLimitMinDraft(rotConstraint ? String(rotConstraint.min) : "-90");
    setLimitMaxDraft(rotConstraint ? String(rotConstraint.max) : "90");
  }, [selectedNodeId, rotConstraint?.min, rotConstraint?.max]);

  useEffect(() => {
    setDraftDeformerBones(shapeDeformer?.boneIds ?? []);
    setSelectedBoneToAdd("");
  }, [selectedNodeId, shapeDeformer]);

  const allGroups = useMemo(
    () => (rig ? collectGroupNodes(rig.root) : []),
    [rig],
  );

  // Valid upperId candidates for 2-bone IK: groups with a child group that itself has a child group
  const validIkUpperGroups = useMemo(
    () =>
      allGroups.filter((g) =>
        g.children.some(
          (c) =>
            c.type === "group" && c.children.some((gc) => gc.type === "group"),
        ),
      ),
    [allGroups],
  );

  const validIkLowerGroups = useMemo(() => {
    const upper = validIkUpperGroups.find((g) => g.id === ikUpperId);
    if (!upper) return [];
    return upper.children.filter(
      (c): c is GroupNode =>
        c.type === "group" && c.children.some((gc) => gc.type === "group"),
    );
  }, [validIkUpperGroups, ikUpperId]);

  const validIkEffectorGroups = useMemo(() => {
    const lower = validIkLowerGroups.find((g) => g.id === ikLowerId);
    if (!lower) return [];
    return lower.children.filter((c): c is GroupNode => c.type === "group");
  }, [validIkLowerGroups, ikLowerId]);

  // Keep cascading IK selects in sync when opening form or changing upper/lower
  useEffect(() => {
    if (!showAddIkForm) return;
    const nextUpper =
      validIkUpperGroups.find((g) => g.id === ikUpperId)?.id ??
      validIkUpperGroups[0]?.id ??
      "";
    if (nextUpper !== ikUpperId) {
      setIkUpperId(nextUpper);
    }
  }, [showAddIkForm, validIkUpperGroups, ikUpperId]);

  useEffect(() => {
    if (!showAddIkForm) return;
    const nextLower =
      validIkLowerGroups.find((g) => g.id === ikLowerId)?.id ??
      validIkLowerGroups[0]?.id ??
      "";
    if (nextLower !== ikLowerId) {
      setIkLowerId(nextLower);
    }
  }, [showAddIkForm, validIkLowerGroups, ikLowerId]);

  useEffect(() => {
    if (!showAddIkForm) return;
    const nextEff =
      validIkEffectorGroups.find((g) => g.id === ikEffectorId)?.id ??
      validIkEffectorGroups[0]?.id ??
      "";
    if (nextEff !== ikEffectorId) {
      setIkEffectorId(nextEff);
    }
  }, [showAddIkForm, validIkEffectorGroups, ikEffectorId]);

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

  const baseTranslateLocked = Boolean(
    rig && node && isNodeTranslateLocked(rig, node.id),
  );
  const isTranslateLockedNow = Boolean(
    !isRigMode &&
      node &&
      (isEffectivelyTranslateLocked
        ? isEffectivelyTranslateLocked(node.id)
        : baseTranslateLocked && !unlockedTranslateNodes?.has(node.id)),
  );
  const isSessionUnlocked = Boolean(
    !isRigMode && node && baseTranslateLocked && !isTranslateLockedNow,
  );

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
    const isPropLocked =
      (prop === "x" || prop === "y") && isTranslateLockedNow;

    return (
      <div
        key={prop}
        className={`inspector-field ${isOverridden ? "is-overridden" : ""} ${isPropLocked ? "is-translate-locked" : ""}`}
      >
        <div className="inspector-field__header">
          <label className="inspector-field__label" htmlFor={`tf-${prop}`}>
            {label}
          </label>
          {mode === "animation" && node && activeAnimation && (
            <button
              type="button"
              className={`kf-mini-btn ${isKeyedNow ? "is-keyed" : ""}`}
              disabled={isPropLocked}
              onClick={() => onUpsertKeyframe(node.id, prop, currentTime, value)}
              title={
                isPropLocked
                  ? "Unlock X/Y translation to keyframe position"
                  : `Set keyframe for ${prop} at ${currentTime.toFixed(2)}s`
              }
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
          disabled={!canEditTransform || isPropLocked}
          title={
            isPropLocked
              ? "Joint X/Y translation is locked in Pose/Animation mode — click Unlock X/Y above"
              : undefined
          }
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

            {!isRigMode && baseTranslateLocked && onToggleNodeTranslateUnlock && (
              <div
                className={`translate-lock-bar ${isSessionUnlocked ? "is-unlocked" : "is-locked"}`}
              >
                <span className="translate-lock-bar__label">
                  {isSessionUnlocked ? (
                    <>
                      <Unlock size={11} />
                      <span>X/Y unlocked (session)</span>
                    </>
                  ) : (
                    <>
                      <Lock size={11} />
                      <span>X/Y locked to pivot</span>
                    </>
                  )}
                </span>
                <button
                  type="button"
                  className={`btn btn--xs ${isSessionUnlocked ? "btn--pin-active" : "btn--subtle"}`}
                  onClick={() => onToggleNodeTranslateUnlock(node.id)}
                  title={
                    isSessionUnlocked
                      ? "Re-lock X/Y translation to pivot"
                      : "Unlock X/Y translation for this session (never edits rig.vstudio.json)"
                  }
                >
                  {isSessionUnlocked ? "Lock X/Y" : "Unlock X/Y"}
                </button>
              </div>
            )}

            <div className="inspector-grid-2">
              {renderNumberField("X", "x", evaluated.localTransform.x, 1)}
              {renderNumberField("Y", "y", evaluated.localTransform.y, 1)}
              {renderNumberField(
                "Rotation (°)",
                "rotation",
                evaluated.localTransform.rotation,
                1,
                rotConstraint?.min,
                rotConstraint?.max,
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

          {/* Pinned IK Targets Section (Pose & Animation modes) */}
          {!isRigMode &&
            rig &&
            rig.ikChains &&
            rig.ikChains.length > 0 &&
            onPinIkChain &&
            onUnpinIkChain && (
              <section className="inspector-section">
                <div className="section-title">
                  <span className="section-title__with-icon">
                    <Pin size={12} />
                    <span>
                      Pinned IK
                      {Object.keys(pinnedIkTargets).length > 0
                        ? ` (${Object.keys(pinnedIkTargets).length})`
                        : ""}
                    </span>
                  </span>
                  {Object.keys(pinnedIkTargets).length > 0 && onUnpinAllIk && (
                    <button
                      type="button"
                      className="slot-reset-btn"
                      onClick={onUnpinAllIk}
                      title="Unpin all IK targets"
                    >
                      <PinOff size={10} />
                      <span>Unpin All</span>
                    </button>
                  )}
                </div>

                <ul className="ik-pin-list">
                  {rig.ikChains.map((chain) => {
                    const enabled = chain.enabled !== false;
                    const pin = pinnedIkTargets[chain.id];
                    const isPinned = Boolean(pin);
                    return (
                      <li
                        key={chain.id}
                        className={`ik-pin-row ${isPinned ? "is-pinned" : ""} ${enabled ? "" : "is-disabled"}`}
                      >
                        <div className="ik-pin-row__top">
                          <div className="ik-pin-row__meta">
                            <span className="ik-pin-row__name">{chain.name}</span>
                            <span className="ik-pin-row__eff">
                              {chain.effectorId}
                            </span>
                          </div>
                          <button
                            type="button"
                            className={`btn btn--xs ${isPinned ? "btn--pin-active" : "btn--subtle"}`}
                            disabled={!enabled}
                            onClick={() => {
                              if (isPinned) {
                                onUnpinIkChain(chain.id);
                              } else {
                                onPinIkChain(chain.id);
                              }
                            }}
                            title={
                              !enabled
                                ? "Enable this IK chain in Rig mode to pin it"
                                : isPinned
                                  ? `Unpin ${chain.name}`
                                  : `Pin ${chain.name} in world space`
                            }
                          >
                            <Pin size={10} />
                            <span>{isPinned ? "Pinned" : "Pin"}</span>
                          </button>
                        </div>

                        {isPinned && pin && onSetPinKeepLevel && (
                          <label className="ik-pin-row__keep-flat">
                            <input
                              type="checkbox"
                              checked={pin.keepEffectorLevel}
                              onChange={(e) =>
                                onSetPinKeepLevel(chain.id, e.target.checked)
                              }
                            />
                            <span>Keep Flat ({chain.effectorId})</span>
                          </label>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

          {/* Pose/Anim Translate Lock Section (Rig mode, GroupNodes only) */}
          {isRigMode &&
            rig &&
            node.type === "group" &&
            onSetNodeTranslateLock && (
              <section className="inspector-section">
                <div className="section-title">
                  <span className="section-title__with-icon">
                    <Lock size={12} />
                    <span>Translate in Pose/Anim</span>
                  </span>
                  <span className="section-hint section-hint--rig">
                    Edits Rig
                  </span>
                </div>

                <div className="inspector-field">
                  <select
                    id="node-translate-lock"
                    className="studio-select studio-select--xs"
                    aria-label="Translate in Pose/Anim"
                    value={
                      node.constraints?.lockTranslate === true
                        ? "locked"
                        : node.constraints?.lockTranslate === false
                          ? "unlocked"
                          : "auto"
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === "locked") {
                        onSetNodeTranslateLock(node.id, true);
                      } else if (val === "unlocked") {
                        onSetNodeTranslateLock(node.id, false);
                      } else {
                        onSetNodeTranslateLock(node.id, null);
                      }
                    }}
                  >
                    <option value="auto">
                      {node.constraints?.lockTranslate === undefined
                        ? `Auto (Smart: ${baseTranslateLocked ? "Locked" : "Unlocked"})`
                        : "Auto (Smart)"}
                    </option>
                    <option value="locked">Locked</option>
                    <option value="unlocked">Unlocked</option>
                  </select>
                </div>
              </section>
            )}

          {/* Rotation Limits Section (Groups only) */}
          {node.type === "group" && (isRigMode || Boolean(rotConstraint)) && (
            <section className="inspector-section">
              <div className="section-title">
                <span className="section-title__with-icon">
                  <Gauge size={12} />
                  <span>Rotation Limits</span>
                </span>
                {isRigMode ? (
                  rotConstraint ? (
                    <button
                      type="button"
                      className="slot-reset-btn"
                      onClick={() => onSetRotationConstraint(node.id, undefined)}
                      title="Remove rotation limits from this joint"
                    >
                      <X size={10} />
                      <span>Clear</span>
                    </button>
                  ) : (
                    <span className="section-hint section-hint--rig">
                      Edits Rig
                    </span>
                  )
                ) : (
                  <span
                    className="section-lock"
                    title="Switch to Rig mode to edit rotation limits"
                  >
                    <Lock size={11} /> Rig only
                  </span>
                )}
              </div>

              {isRigMode ? (
                <>
                  <div className="inspector-grid-2">
                    <div className="inspector-field">
                      <label
                        className="inspector-field__label"
                        htmlFor="rot-limit-min"
                      >
                        Min (°)
                      </label>
                      <input
                        id="rot-limit-min"
                        type="number"
                        className="studio-input"
                        step={5}
                        value={limitMinDraft}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setLimitMinDraft(raw);
                          const minVal = Number(raw);
                          const maxVal = Number(limitMaxDraft);
                          if (
                            rotConstraint &&
                            Number.isFinite(minVal) &&
                            Number.isFinite(maxVal) &&
                            minVal <= maxVal
                          ) {
                            onSetRotationConstraint(node.id, {
                              min: minVal,
                              max: maxVal,
                            });
                          }
                        }}
                      />
                    </div>
                    <div className="inspector-field">
                      <label
                        className="inspector-field__label"
                        htmlFor="rot-limit-max"
                      >
                        Max (°)
                      </label>
                      <input
                        id="rot-limit-max"
                        type="number"
                        className="studio-input"
                        step={5}
                        value={limitMaxDraft}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setLimitMaxDraft(raw);
                          const minVal = Number(limitMinDraft);
                          const maxVal = Number(raw);
                          if (
                            rotConstraint &&
                            Number.isFinite(minVal) &&
                            Number.isFinite(maxVal) &&
                            minVal <= maxVal
                          ) {
                            onSetRotationConstraint(node.id, {
                              min: minVal,
                              max: maxVal,
                            });
                          }
                        }}
                      />
                    </div>
                  </div>
                  {!rotConstraint && (
                    <button
                      type="button"
                      className="btn btn--xs path-action-btn"
                      onClick={() => {
                        const minVal = Number(limitMinDraft);
                        const maxVal = Number(limitMaxDraft);
                        if (
                          !Number.isFinite(minVal) ||
                          !Number.isFinite(maxVal) ||
                          minVal > maxVal
                        ) {
                          return;
                        }
                        onSetRotationConstraint(node.id, {
                          min: minVal,
                          max: maxVal,
                        });
                      }}
                    >
                      <Plus size={11} />
                      <span>Set Rotation Limits</span>
                    </button>
                  )}
                  {Number(limitMinDraft) > Number(limitMaxDraft) && (
                    <div className="path-d-error" role="alert">
                      Min must be less than or equal to Max.
                    </div>
                  )}
                </>
              ) : (
                rotConstraint && (
                  <div
                    className="limit-readonly-badge"
                    title={`Rotation clamped to [${rotConstraint.min}°, ${rotConstraint.max}°]`}
                  >
                    <Gauge size={12} />
                    <span>
                      Limits:{" "}
                      <code>
                        [{rotConstraint.min}°, {rotConstraint.max}°]
                      </code>
                    </span>
                  </div>
                )
              )}
            </section>
          )}

          {/* Curve Deformer Section (Path ShapeNodes only) */}
          {node.type === "shape" &&
            node.geometry.kind === "path" &&
            (isRigMode || Boolean(shapeDeformer)) && (
              <section className="inspector-section">
                <div className="section-title">
                  <span className="section-title__with-icon">
                    <Waves size={12} />
                    <span>Curve Deformer</span>
                  </span>
                  {isRigMode ? (
                    shapeDeformer ? (
                      <button
                        type="button"
                        className="slot-reset-btn"
                        onClick={() => {
                          setDraftDeformerBones([]);
                          onSetNodeDeformer(node.id, undefined);
                        }}
                        title="Remove curve deformer from this path"
                      >
                        <X size={10} />
                        <span>Clear</span>
                      </button>
                    ) : (
                      <span className="section-hint section-hint--rig">
                        Edits Rig
                      </span>
                    )
                  ) : (
                    <span
                      className="section-lock"
                      title="Switch to Rig mode to edit curve deformers"
                    >
                      <Lock size={11} /> Rig only
                    </span>
                  )}
                </div>

                {isRigMode ? (
                  <div className="deformer-editor">
                    {draftDeformerBones.length > 0 && (
                      <ul className="deformer-bone-list">
                        {draftDeformerBones.map((boneId, idx) => {
                          const boneNode = rig
                            ? findNodeById(rig.root, boneId)
                            : null;
                          const commitBones = (nextBones: string[]) => {
                            setDraftDeformerBones(nextBones);
                            if (nextBones.length >= 2) {
                              onSetNodeDeformer(node.id, {
                                type: "curve",
                                boneIds: nextBones,
                                ...(shapeDeformer?.falloff !== undefined
                                  ? { falloff: shapeDeformer.falloff }
                                  : {}),
                              });
                            } else if (shapeDeformer) {
                              onSetNodeDeformer(node.id, undefined);
                            }
                          };
                          return (
                            <li key={boneId} className="deformer-bone-row">
                              <span className="deformer-bone-idx">
                                {idx + 1}
                              </span>
                              <span
                                className="deformer-bone-name"
                                title={boneId}
                              >
                                {boneNode ? boneNode.name : boneId}
                              </span>
                              <div className="deformer-bone-actions">
                                <button
                                  type="button"
                                  className="icon-btn icon-btn--xs"
                                  disabled={idx === 0}
                                  onClick={() => {
                                    const next = [...draftDeformerBones];
                                    [next[idx - 1], next[idx]] = [
                                      next[idx],
                                      next[idx - 1],
                                    ];
                                    commitBones(next);
                                  }}
                                  title="Move bone up"
                                  aria-label={`Move ${boneId} up`}
                                >
                                  <ArrowUp size={10} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn icon-btn--xs"
                                  disabled={
                                    idx === draftDeformerBones.length - 1
                                  }
                                  onClick={() => {
                                    const next = [...draftDeformerBones];
                                    [next[idx], next[idx + 1]] = [
                                      next[idx + 1],
                                      next[idx],
                                    ];
                                    commitBones(next);
                                  }}
                                  title="Move bone down"
                                  aria-label={`Move ${boneId} down`}
                                >
                                  <ArrowDown size={10} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn icon-btn--xs"
                                  onClick={() => {
                                    commitBones(
                                      draftDeformerBones.filter(
                                        (id) => id !== boneId,
                                      ),
                                    );
                                  }}
                                  title="Remove bone"
                                  aria-label={`Remove ${boneId}`}
                                >
                                  <X size={10} />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {draftDeformerBones.length === 1 && (
                      <div className="deformer-hint">
                        Add at least 1 more bone (min 2) to activate deformation.
                      </div>
                    )}

                    {(() => {
                      const availableBones = allGroups.filter(
                        (g) => !draftDeformerBones.includes(g.id),
                      );
                      const effectivePick =
                        availableBones.find((g) => g.id === selectedBoneToAdd)
                          ?.id ??
                        availableBones[0]?.id ??
                        "";
                      return (
                        <div className="deformer-add-row">
                          <select
                            className="studio-select studio-select--xs"
                            value={effectivePick}
                            disabled={availableBones.length === 0}
                            onChange={(e) =>
                              setSelectedBoneToAdd(e.target.value)
                            }
                            aria-label="Add deformer bone"
                          >
                            {availableBones.length === 0 ? (
                              <option value="">No more groups</option>
                            ) : (
                              availableBones.map((g) => (
                                <option key={g.id} value={g.id}>
                                  {g.name} ({g.id})
                                </option>
                              ))
                            )}
                          </select>
                          <button
                            type="button"
                            className="btn btn--xs btn--subtle"
                            disabled={!effectivePick}
                            onClick={() => {
                              if (!effectivePick) return;
                              const nextBones = [
                                ...draftDeformerBones,
                                effectivePick,
                              ];
                              setDraftDeformerBones(nextBones);
                              if (nextBones.length >= 2) {
                                onSetNodeDeformer(node.id, {
                                  type: "curve",
                                  boneIds: nextBones,
                                  ...(shapeDeformer?.falloff !== undefined
                                    ? { falloff: shapeDeformer.falloff }
                                    : {}),
                                });
                              }
                            }}
                          >
                            <Plus size={11} />
                            <span>Bone</span>
                          </button>
                        </div>
                      );
                    })()}

                    {shapeDeformer && (
                      <div className="inspector-field">
                        <label
                          className="inspector-field__label"
                          htmlFor="deformer-falloff"
                        >
                          Falloff
                        </label>
                        <input
                          id="deformer-falloff"
                          type="number"
                          className="studio-input"
                          min={0.1}
                          step={0.1}
                          value={shapeDeformer.falloff ?? 1}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v > 0) {
                              onSetNodeDeformer(node.id, {
                                ...shapeDeformer,
                                falloff: v,
                              });
                            }
                          }}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  shapeDeformer && (
                    <div className="limit-readonly-badge">
                      <Waves size={12} />
                      <span>
                        Bones:{" "}
                        <code>{shapeDeformer.boneIds.join(" → ")}</code>
                      </span>
                    </div>
                  )
                )}
              </section>
            )}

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

          {/* IK Chains Section (Rig mode — Rig-level 2-bone IK list & builder) */}
          {rig && isRigMode && (
            <section className="inspector-section">
              <div className="section-title">
                <span className="section-title__with-icon">
                  <Bone size={12} />
                  <span>IK Chains ({rig.ikChains?.length ?? 0})</span>
                </span>
                <button
                  type="button"
                  className="slot-key-btn"
                  onClick={() => setShowAddIkForm((v) => !v)}
                  disabled={validIkUpperGroups.length === 0}
                  title={
                    validIkUpperGroups.length === 0
                      ? "Need a 3-level GroupNode hierarchy (upper -> lower -> effector)"
                      : "Add a 2-bone IK chain"
                  }
                >
                  <Plus size={10} />
                  <span>{showAddIkForm ? "Close" : "Add 2-Bone IK"}</span>
                </button>
              </div>

              {showAddIkForm && (
                <div className="ik-add-form">
                  <div className="inspector-field">
                    <label className="inspector-field__label" htmlFor="ik-name">
                      Name
                    </label>
                    <input
                      id="ik-name"
                      type="text"
                      className="studio-input"
                      placeholder="e.g. Right Arm IK"
                      value={ikNameDraft}
                      onChange={(e) => setIkNameDraft(e.target.value)}
                    />
                  </div>
                  <div className="inspector-field">
                    <label className="inspector-field__label" htmlFor="ik-upper">
                      Upper Joint
                    </label>
                    <select
                      id="ik-upper"
                      className="studio-select studio-select--xs"
                      value={ikUpperId}
                      onChange={(e) => setIkUpperId(e.target.value)}
                    >
                      {validIkUpperGroups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} ({g.id})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="inspector-field">
                    <label className="inspector-field__label" htmlFor="ik-lower">
                      Lower Joint (child)
                    </label>
                    <select
                      id="ik-lower"
                      className="studio-select studio-select--xs"
                      value={ikLowerId}
                      onChange={(e) => setIkLowerId(e.target.value)}
                    >
                      {validIkLowerGroups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} ({g.id})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="inspector-field">
                    <label
                      className="inspector-field__label"
                      htmlFor="ik-effector"
                    >
                      Effector (grandchild)
                    </label>
                    <select
                      id="ik-effector"
                      className="studio-select studio-select--xs"
                      value={ikEffectorId}
                      onChange={(e) => setIkEffectorId(e.target.value)}
                    >
                      {validIkEffectorGroups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} ({g.id})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="inspector-field">
                    <label className="inspector-field__label" htmlFor="ik-bend">
                      Bend Direction
                    </label>
                    <select
                      id="ik-bend"
                      className="studio-select studio-select--xs"
                      value={String(ikBendDraft)}
                      onChange={(e) =>
                        setIkBendDraft(e.target.value === "-1" ? -1 : 1)
                      }
                    >
                      <option value="1">+1 (Clockwise)</option>
                      <option value="-1">-1 (Counter-Clockwise)</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    className="btn btn--xs btn--primary"
                    disabled={!ikUpperId || !ikLowerId || !ikEffectorId}
                    onClick={() => {
                      const fallbackName = `${ikUpperId} IK`;
                      const name = ikNameDraft.trim() || fallbackName;
                      const id = makeUniqueIkId(rig.ikChains ?? [], name);
                      const ok = onAddRigIkChain({
                        id,
                        name,
                        upperId: ikUpperId,
                        lowerId: ikLowerId,
                        effectorId: ikEffectorId,
                        bendDirection: ikBendDraft,
                        enabled: true,
                      });
                      if (ok) {
                        setIkNameDraft("");
                        setShowAddIkForm(false);
                      }
                    }}
                  >
                    <Plus size={11} />
                    <span>Add Chain</span>
                  </button>
                </div>
              )}

              {!rig.ikChains || rig.ikChains.length === 0 ? (
                <div className="slot-empty-note">
                  No IK chains defined on this rig.
                </div>
              ) : (
                <ul className="ik-chain-list">
                  {rig.ikChains.map((chain) => {
                    const enabled = chain.enabled !== false;
                    return (
                      <li
                        key={chain.id}
                        className={`ik-chain-card ${enabled ? "" : "is-disabled"}`}
                      >
                        <div className="ik-chain-card__top">
                          <span className="ik-chain-card__name">
                            {chain.name}
                          </span>
                          <span className="meta-pill">{chain.id}</span>
                        </div>
                        <div className="ik-chain-card__path">
                          {chain.upperId} → {chain.lowerId} → {chain.effectorId}
                        </div>
                        <div className="ik-chain-card__actions">
                          <button
                            type="button"
                            className={`btn btn--xs ${enabled ? "btn--ik-active" : "btn--subtle"}`}
                            onClick={() => onToggleRigIkChain(chain.id)}
                            title={
                              enabled ? "Disable IK chain" : "Enable IK chain"
                            }
                          >
                            {enabled ? "Enabled" : "Disabled"}
                          </button>
                          <button
                            type="button"
                            className="btn btn--xs btn--subtle"
                            onClick={() => onFlipRigIkChainBend(chain.id)}
                            title="Flip elbow/knee bend direction"
                          >
                            <FlipHorizontal2 size={11} />
                            <span>Bend {chain.bendDirection === 1 ? "+1" : "-1"}</span>
                          </button>
                          <button
                            type="button"
                            className="icon-btn icon-btn--xs"
                            onClick={() => onRemoveRigIkChain(chain.id)}
                            title={`Remove IK chain ${chain.id}`}
                            aria-label={`Remove ${chain.name}`}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </aside>
  );
}
