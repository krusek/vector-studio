import { useMemo, useState } from "react";
import { Waves, X } from "lucide-react";
import type { SpringFollowThroughOptions } from "../../core/spring";
import { findNodeById, findParentOf } from "../../core/tree";
import type { GroupNode, RigDocument, RigNode } from "../../core/types";
import type { BakeSpringActionResult } from "../state/useStudioStore";

export interface SpringBakePopoverProps {
  rig: RigDocument;
  selectedNodeId: string | null;
  onBakeSpring: (options: SpringFollowThroughOptions) => BakeSpringActionResult;
  onClose: () => void;
}

interface SpringPreset {
  id: string;
  label: string;
  stiffness: number;
  damping: number;
  amplitude: number;
  lag: number;
}

const SPRING_PRESETS: readonly SpringPreset[] = [
  {
    id: "tail",
    label: "Tail",
    stiffness: 110,
    damping: 10,
    amplitude: 0.55,
    lag: 0.12,
  },
  {
    id: "ears",
    label: "Ears / Hair",
    stiffness: 165,
    damping: 14,
    amplitude: 0.4,
    lag: 0.06,
  },
  {
    id: "heavy",
    label: "Heavy",
    stiffness: 65,
    damping: 11,
    amplitude: 0.7,
    lag: 0.22,
  },
];

function collectGroups(root: GroupNode): GroupNode[] {
  const result: GroupNode[] = [];
  const visit = (node: RigNode) => {
    if (node.type === "group") {
      result.push(node);
      for (const child of node.children) {
        visit(child);
      }
    }
  };
  visit(root);
  return result;
}

export function SpringBakePopover({
  rig,
  selectedNodeId,
  onBakeSpring,
  onClose,
}: SpringBakePopoverProps) {
  const groups = useMemo(() => collectGroups(rig.root), [rig.root]);
  const nonRootGroups = useMemo(
    () => groups.filter((g) => g.id !== rig.root.id),
    [groups, rig.root.id],
  );
  const followerChoices = nonRootGroups.length > 0 ? nonRootGroups : groups;

  const initialFollowerId = useMemo(() => {
    if (selectedNodeId) {
      const sel = findNodeById(rig.root, selectedNodeId);
      if (sel && sel.type === "group" && sel.id !== rig.root.id) {
        return sel.id;
      }
      const parent = findParentOf(rig.root, selectedNodeId);
      if (parent && parent.id !== rig.root.id) {
        return parent.id;
      }
    }
    return followerChoices[0]?.id ?? rig.root.id;
  }, [rig.root, selectedNodeId, followerChoices]);

  const initialDriverId = useMemo(() => {
    const parent = findParentOf(rig.root, initialFollowerId);
    if (parent && parent.id !== initialFollowerId) {
      return parent.id;
    }
    const bodyRoot = groups.find(
      (g) => g.id === "body_root" && g.id !== initialFollowerId,
    );
    if (bodyRoot) return bodyRoot.id;
    const other = groups.find((g) => g.id !== initialFollowerId);
    return other?.id ?? rig.root.id;
  }, [rig.root, groups, initialFollowerId]);

  const [followerNodeId, setFollowerNodeId] = useState<string>(initialFollowerId);
  const [driverNodeId, setDriverNodeId] = useState<string>(initialDriverId);
  const [stiffness, setStiffness] = useState<number>(120);
  const [damping, setDamping] = useState<number>(14);
  const [amplitude, setAmplitude] = useState<number>(0.45);
  const [lag, setLag] = useState<number>(0.08);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "warning" | "error";
    text: string;
  } | null>(null);

  const sameNode = followerNodeId === driverNodeId;

  const handleApplyPreset = (preset: SpringPreset) => {
    setStiffness(preset.stiffness);
    setDamping(preset.damping);
    setAmplitude(preset.amplitude);
    setLag(preset.lag);
    setFeedback(null);
  };

  const handleBake = () => {
    if (sameNode) {
      setFeedback({
        kind: "error",
        text: "Driver and Target must be different nodes.",
      });
      return;
    }
    const res = onBakeSpring({
      followerNodeId,
      driverNodeId,
      stiffness,
      damping,
      amplitude,
      lag,
    });
    if (!res.ok) {
      setFeedback({
        kind: "error",
        text: res.error ?? "Failed to bake spring follow-through.",
      });
      return;
    }
    if (res.noMotion) {
      setFeedback({
        kind: "warning",
        text: `Driver "${driverNodeId}" has no world-space motion in this clip. Pick an animated driver node (e.g. body_root or head).`,
      });
      return;
    }
    setFeedback({
      kind: "success",
      text: `Baked ${res.keyframeCount} rotation keyframes onto "${followerNodeId}" (peak ${res.peakDeflectionDeg.toFixed(1)}°). Ctrl+Z to undo.`,
    });
  };

  return (
    <div
      className="spring-popover"
      role="dialog"
      aria-label="Bake Spring Follow-Through"
    >
      <div className="spring-popover__header">
        <span className="spring-popover__title">
          <Waves size={13} />
          <span>Add Spring Follow-Through</span>
        </span>
        <button
          type="button"
          className="icon-btn icon-btn--xs"
          onClick={onClose}
          aria-label="Close spring popover"
        >
          <X size={13} />
        </button>
      </div>

      {/* Node Selectors */}
      <div className="spring-popover__grid">
        <label className="spring-field">
          <span>Driver (motion source)</span>
          <select
            className="studio-select studio-select--xs"
            value={driverNodeId}
            onChange={(e) => {
              setDriverNodeId(e.target.value);
              setFeedback(null);
            }}
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.id})
              </option>
            ))}
          </select>
        </label>

        <label className="spring-field">
          <span>Target (follower group)</span>
          <select
            className="studio-select studio-select--xs"
            value={followerNodeId}
            onChange={(e) => {
              setFollowerNodeId(e.target.value);
              setFeedback(null);
            }}
          >
            {followerChoices.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.id})
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Presets */}
      <div className="spring-popover__presets">
        {SPRING_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="easing-pill"
            onClick={() => handleApplyPreset(p)}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Physics Sliders */}
      <div className="spring-sliders">
        <label className="spring-slider-row">
          <div className="spring-slider-row__top">
            <span>Stiffness</span>
            <code>{stiffness}</code>
          </div>
          <input
            type="range"
            min={20}
            max={400}
            step={5}
            value={stiffness}
            onChange={(e) => setStiffness(Number(e.target.value))}
          />
        </label>

        <label className="spring-slider-row">
          <div className="spring-slider-row__top">
            <span>Damping</span>
            <code>{damping}</code>
          </div>
          <input
            type="range"
            min={2}
            max={50}
            step={1}
            value={damping}
            onChange={(e) => setDamping(Number(e.target.value))}
          />
        </label>

        <label className="spring-slider-row">
          <div className="spring-slider-row__top">
            <span>Amplitude</span>
            <code>{amplitude.toFixed(2)}</code>
          </div>
          <input
            type="range"
            min={-2}
            max={2}
            step={0.05}
            value={amplitude}
            onChange={(e) => setAmplitude(Number(e.target.value))}
          />
        </label>

        <label className="spring-slider-row">
          <div className="spring-slider-row__top">
            <span>Lag</span>
            <code>{lag.toFixed(2)}</code>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={lag}
            onChange={(e) => setLag(Number(e.target.value))}
          />
        </label>
      </div>

      {feedback && (
        <div
          className={`spring-feedback spring-feedback--${feedback.kind}`}
          role={feedback.kind === "error" ? "alert" : "status"}
        >
          {feedback.text}
        </div>
      )}

      <div className="spring-popover__actions">
        <button
          type="button"
          className="btn btn--sm btn--violet spring-bake-btn"
          onClick={handleBake}
          disabled={sameNode}
        >
          <Waves size={13} />
          <span>Bake Spring</span>
        </button>
      </div>
    </div>
  );
}
