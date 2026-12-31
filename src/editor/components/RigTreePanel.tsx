import { useMemo, useState, type DragEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Eye,
  EyeOff,
  Folder,
  FolderPlus,
  FolderMinus,
  Scissors,
  Shapes,
} from "lucide-react";
import { findNodeById, findParentOf, isDescendant } from "../../core/tree";
import type {
  EvaluationResult,
  GroupNode,
  RigDocument,
  RigNode,
} from "../../core/types";
import type { EditorMode } from "../state/useStudioStore";

export interface RigTreePanelProps {
  rig: RigDocument | null;
  evaluation: EvaluationResult | null;
  mode: EditorMode;
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
  onToggleVisibility: (id: string) => void;
  onSetSlotVariant: (slotId: string, variantId: string) => void;
  onGroupSelected: () => void;
  onUngroupSelected: () => void;
  onReorderSelected: (dir: "up" | "down") => void;
  onReparentSelected: (newParentId: string) => void;
  onReparentNodeById: (nodeId: string, newParentId: string) => void;
}

function collectGroups(root: GroupNode): GroupNode[] {
  const out: GroupNode[] = [];
  const walk = (node: RigNode) => {
    if (node.type === "group") {
      out.push(node);
      for (const child of node.children) {
        walk(child);
      }
    }
  };
  walk(root);
  return out;
}

export function RigTreePanel({
  rig,
  evaluation,
  mode,
  selectedNodeId,
  onSelectNode,
  onToggleVisibility,
  onSetSlotVariant,
  onGroupSelected,
  onUngroupSelected,
  onReorderSelected,
  onReparentSelected,
  onReparentNodeById,
}: RigTreePanelProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const isRigMode = mode === "rig";

  const selectedNode = useMemo(() => {
    if (!rig || !selectedNodeId) return null;
    return findNodeById(rig.root, selectedNodeId);
  }, [rig, selectedNodeId]);

  const selectedParent = useMemo(() => {
    if (!rig || !selectedNodeId) return null;
    return findParentOf(rig.root, selectedNodeId);
  }, [rig, selectedNodeId]);

  const allGroups = useMemo(() => {
    if (!rig) return [];
    return collectGroups(rig.root);
  }, [rig]);

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const canGroup =
    isRigMode && Boolean(selectedNode) && selectedNodeId !== rig?.root.id;
  const canUngroup =
    isRigMode &&
    selectedNode?.type === "group" &&
    selectedNodeId !== rig?.root.id;
  const canReorder =
    isRigMode && Boolean(selectedNode) && selectedNodeId !== rig?.root.id;

  const renderNode = (
    node: RigNode,
    depth: number,
    parentSlot?: { slotId: string; resolvedVariant?: string },
  ) => {
    const isGroup = node.type === "group";
    const isSlot = isGroup && node.slot === true;
    const isCollapsed = collapsed.has(node.id);
    const isSelected = node.id === selectedNodeId;
    const isRoot = rig?.root.id === node.id;
    const isDropTarget = dragOverId === node.id;

    const evNode = evaluation?.nodes.get(node.id);
    const effectiveZIndex =
      evNode?.localTransform.zIndex ?? node.transform.zIndex ?? 0;

    const resolvedVariant = isSlot
      ? evNode?.resolvedVariant ??
        node.activeVariant ??
        node.children[0]?.id
      : undefined;

    const activeVariantChild =
      isSlot && resolvedVariant
        ? node.children.find((c) => c.id === resolvedVariant)
        : undefined;

    const isVariantChild = Boolean(parentSlot);
    const isActiveVariant =
      isVariantChild && parentSlot?.resolvedVariant === node.id;
    const isInactiveVariant = isVariantChild && !isActiveVariant;

    const handleDragStart = (e: DragEvent) => {
      if (!isRigMode || isRoot) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.setData("text/plain", node.id);
      e.dataTransfer.effectAllowed = "move";
    };

    const handleDragOver = (e: DragEvent) => {
      if (!isRigMode || !isGroup) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dragOverId !== node.id) {
        setDragOverId(node.id);
      }
    };

    const handleDragLeave = () => {
      if (dragOverId === node.id) {
        setDragOverId(null);
      }
    };

    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      setDragOverId(null);
      if (!isRigMode || !isGroup) return;
      const draggedId = e.dataTransfer.getData("text/plain");
      if (draggedId && draggedId !== node.id) {
        onReparentNodeById(draggedId, node.id);
      }
    };

    return (
      <div key={node.id} className="tree-node-wrapper">
        <div
          className={`tree-row ${isSelected ? "is-selected" : ""} ${!node.visible ? "is-hidden" : ""} ${isInactiveVariant ? "is-inactive-variant" : ""} ${isActiveVariant ? "is-active-variant" : ""} ${isDropTarget ? "is-drop-target" : ""}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          onClick={() => onSelectNode(node.id)}
          onDoubleClick={
            parentSlot
              ? (e) => {
                  e.stopPropagation();
                  onSetSlotVariant(parentSlot.slotId, node.id);
                }
              : undefined
          }
          draggable={isRigMode && !isRoot}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {isGroup ? (
            <button
              type="button"
              className="tree-chevron"
              onClick={(e) => {
                e.stopPropagation();
                toggleCollapse(node.id);
              }}
              aria-label={isCollapsed ? "Expand group" : "Collapse group"}
            >
              {isCollapsed ? (
                <ChevronRight size={13} />
              ) : (
                <ChevronDown size={13} />
              )}
            </button>
          ) : (
            <span className="tree-chevron-spacer" />
          )}

          <span
            className={`tree-icon ${isSlot ? "tree-icon--slot" : isGroup ? "tree-icon--group" : "tree-icon--shape"}`}
          >
            {isGroup ? <Folder size={13} /> : <Shapes size={13} />}
          </span>

          <span className="tree-label" title={`${node.name} (${node.id})`}>
            {node.name}
          </span>

          {effectiveZIndex !== 0 && (
            <span
              className={`tree-z-pill ${effectiveZIndex > 0 ? "is-pos" : "is-neg"}`}
              title={`Draw order offset: zIndex = ${effectiveZIndex}`}
            >
              z={effectiveZIndex > 0 ? `+${effectiveZIndex}` : effectiveZIndex}
            </span>
          )}

          {node.clipBy && (
            <span
              className="tree-clip-badge"
              title={`Clipped by ${node.clipBy}`}
              aria-label={`Clipped by ${node.clipBy}`}
            >
              <Scissors size={11} />
            </span>
          )}

          {isSlot && (
            <span className="tree-slot-badges">
              <span className="slot-badge" title="Swap Slot">
                Slot
              </span>
              {resolvedVariant ? (
                <span
                  className="slot-active-pill"
                  title={`Active variant: ${activeVariantChild?.name ?? resolvedVariant} (${resolvedVariant})`}
                >
                  {activeVariantChild?.name ?? resolvedVariant}
                </span>
              ) : (
                <span className="slot-active-pill slot-active-pill--empty">
                  empty
                </span>
              )}
            </span>
          )}

          {parentSlot && (
            <button
              type="button"
              className={`tree-variant-btn ${isActiveVariant ? "is-active" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                onSetSlotVariant(parentSlot.slotId, node.id);
              }}
              title={
                isActiveVariant
                  ? `Active variant (${node.id})`
                  : `Activate variant "${node.name}" (${node.id})`
              }
              aria-label={
                isActiveVariant
                  ? `${node.name} is active variant`
                  : `Activate variant ${node.name}`
              }
            >
              {isActiveVariant ? <Check size={12} /> : <Circle size={10} />}
            </button>
          )}

          <button
            type="button"
            className="tree-eye-btn"
            onClick={(e) => {
              e.stopPropagation();
              onToggleVisibility(node.id);
            }}
            title={node.visible ? "Hide node" : "Show node"}
            aria-label={node.visible ? "Hide node" : "Show node"}
          >
            {node.visible ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
        </div>

        {isGroup && !isCollapsed && (
          <div className="tree-children">
            {node.children.map((child) =>
              renderNode(
                child,
                depth + 1,
                isSlot ? { slotId: node.id, resolvedVariant } : undefined,
              ),
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className="studio-panel studio-panel--left" aria-label="Rig Hierarchy">
      <div className="panel-header">
        <span className="panel-header__title">Hierarchy</span>
        {!isRigMode && (
          <span className="panel-header__badge">Read-only structure</span>
        )}
      </div>

      {isRigMode && (
        <div className="tree-toolbar">
          <div className="tree-toolbar__buttons">
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              onClick={onGroupSelected}
              disabled={!canGroup}
              title="Wrap selected node in a new Group"
              aria-label="Wrap in Group"
            >
              <FolderPlus size={14} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              onClick={onUngroupSelected}
              disabled={!canUngroup}
              title="Ungroup selected Group"
              aria-label="Ungroup"
            >
              <FolderMinus size={14} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              onClick={() => onReorderSelected("up")}
              disabled={!canReorder}
              title="Move earlier in draw order (behind)"
              aria-label="Move Up"
            >
              <ArrowUp size={14} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              onClick={() => onReorderSelected("down")}
              disabled={!canReorder}
              title="Move later in draw order (in front)"
              aria-label="Move Down"
            >
              <ArrowDown size={14} />
            </button>
          </div>

          {rig && selectedNode && selectedNode.id !== rig.root.id && (
            <label className="tree-reparent-row">
              <span className="tree-reparent-row__label">Parent</span>
              <select
                className="studio-select studio-select--xs"
                value={selectedParent?.id ?? ""}
                onChange={(e) => {
                  if (e.target.value) {
                    onReparentSelected(e.target.value);
                  }
                }}
                aria-label="Reparent selected node"
              >
                {allGroups.map((grp) => {
                  const invalid =
                    grp.id === selectedNode.id ||
                    isDescendant(rig.root, selectedNode.id, grp.id);
                  return (
                    <option key={grp.id} value={grp.id} disabled={invalid}>
                      {grp.name} ({grp.id})
                    </option>
                  );
                })}
              </select>
            </label>
          )}
        </div>
      )}

      <div className="tree-scroll">
        {rig ? (
          renderNode(rig.root, 0)
        ) : (
          <div className="panel-empty">No rig loaded.</div>
        )}
      </div>
    </aside>
  );
}
