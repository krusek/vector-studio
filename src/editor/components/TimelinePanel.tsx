import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ChevronDown,
  Diamond,
  Layers,
  Pause,
  Play,
  Plus,
  Repeat,
  Spline,
  Square,
  Trash2,
  Waves,
} from "lucide-react";
import type { OnionSkinConfig, OnionSkinMode } from "../../core/onionSkin";
import type { SpringFollowThroughOptions } from "../../core/spring";
import { findNodeById } from "../../core/tree";
import type {
  AnimationDocument,
  AnimationProperty,
  EasingType,
  RigDocument,
  TransformProperty,
} from "../../core/types";
import type {
  BakeSpringActionResult,
  SelectedKeyframe,
} from "../state/useStudioStore";
import {
  EasingCurvePopover,
  formatEasingBadgeLabel,
} from "./EasingCurvePopover";
import { SpringBakePopover } from "./SpringBakePopover";

export interface TimelinePanelProps {
  rig: RigDocument | null;
  animation: AnimationDocument | null;
  currentTime: number;
  isPlaying: boolean;
  selectedNodeId: string | null;
  selectedKeyframe: SelectedKeyframe | null;
  onionSkinEnabled: boolean;
  onionSkinOptions: OnionSkinConfig;
  onToggleOnionSkin: () => void;
  onUpdateOnionSkinOptions: (patch: Partial<OnionSkinConfig>) => void;
  onSetCurrentTime: (t: number) => void;
  onSetIsPlaying: (playing: boolean) => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onSetDuration: (duration: number) => void;
  onSetFps: (fps: number) => void;
  onSetStepHold: (stepHold: number) => void;
  onBakeStepHold: (stepHold?: number) => void;
  onBakeSpring: (options: SpringFollowThroughOptions) => BakeSpringActionResult;
  onSelectNode: (nodeId: string) => void;
  onSelectKeyframe: (kf: SelectedKeyframe | null) => void;
  onAddKeyframeForSelected: () => void;
  onPushUndoSnapshot: () => void;
  onMoveKeyframeTime: (
    nodeId: string,
    property: AnimationProperty,
    oldTime: number,
    newTime: number,
    options?: { recordUndo?: boolean },
  ) => void;
  onSetKeyframeEasing: (
    nodeId: string,
    property: TransformProperty,
    time: number,
    easing: EasingType,
    options?: { recordUndo?: boolean },
  ) => void;
  onSetKeyframeValue: (
    nodeId: string,
    property: TransformProperty,
    time: number,
    value: number,
  ) => void;
  onSetVariantKeyframeValue: (
    nodeId: string,
    time: number,
    variantId: string,
  ) => void;
  onDeleteKeyframe: (
    nodeId: string,
    property: AnimationProperty,
    time: number,
  ) => void;
}

const TIME_EPSILON = 0.001;

export function TimelinePanel({
  rig,
  animation,
  currentTime,
  isPlaying,
  selectedNodeId,
  selectedKeyframe,
  onionSkinEnabled,
  onionSkinOptions,
  onToggleOnionSkin,
  onUpdateOnionSkinOptions,
  onSetCurrentTime,
  onSetIsPlaying,
  onTogglePlay,
  onStop,
  onToggleLoop,
  onSetDuration,
  onSetFps,
  onSetStepHold,
  onBakeStepHold,
  onBakeSpring,
  onSelectNode,
  onSelectKeyframe,
  onAddKeyframeForSelected,
  onPushUndoSnapshot,
  onMoveKeyframeTime,
  onSetKeyframeEasing,
  onSetKeyframeValue,
  onSetVariantKeyframeValue,
  onDeleteKeyframe,
}: TimelinePanelProps) {
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const onionPopoverRef = useRef<HTMLDivElement | null>(null);
  const springPopoverRef = useRef<HTMLDivElement | null>(null);
  const easingPopoverRef = useRef<HTMLDivElement | null>(null);
  const [onionMenuOpen, setOnionMenuOpen] = useState(false);
  const [springOpen, setSpringOpen] = useState(false);
  const [easingOpen, setEasingOpen] = useState(false);

  useEffect(() => {
    if (!onionMenuOpen) return;
    const onDocPointerDown = (ev: PointerEvent) => {
      if (
        onionPopoverRef.current &&
        ev.target instanceof Node &&
        !onionPopoverRef.current.contains(ev.target)
      ) {
        setOnionMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDocPointerDown);
    return () => window.removeEventListener("pointerdown", onDocPointerDown);
  }, [onionMenuOpen]);

  useEffect(() => {
    if (!springOpen) return;
    const onDocPointerDown = (ev: PointerEvent) => {
      if (
        springPopoverRef.current &&
        ev.target instanceof Node &&
        !springPopoverRef.current.contains(ev.target)
      ) {
        setSpringOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setSpringOpen(false);
    };
    window.addEventListener("pointerdown", onDocPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onDocPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [springOpen]);

  useEffect(() => {
    if (!easingOpen) return;
    const onDocPointerDown = (ev: PointerEvent) => {
      if (
        easingPopoverRef.current &&
        ev.target instanceof Node &&
        !easingPopoverRef.current.contains(ev.target)
      ) {
        setEasingOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setEasingOpen(false);
    };
    window.addEventListener("pointerdown", onDocPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onDocPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [easingOpen]);

  // Close easing popover if selected keyframe is cleared
  useEffect(() => {
    if (!selectedKeyframe) {
      setEasingOpen(false);
    }
  }, [selectedKeyframe]);

  const dragKfRef = useRef<{
    nodeId: string;
    property: AnimationProperty;
    currentKfTime: number;
  } | null>(null);

  const scrubbingRef = useRef(false);

  const duration = animation?.duration ?? 1;
  const fps = animation?.fps ?? 24;
  const currentFrame = Math.round(currentTime * fps);
  const totalFrames = Math.round(duration * fps);

  const clientXToTime = useCallback(
    (clientX: number, container: HTMLElement): number => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return Number((ratio * duration).toFixed(3));
    },
    [duration],
  );

  const handleRulerPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!animation) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubbingRef.current = true;
    onSetIsPlaying(false);
    onSetCurrentTime(clientXToTime(e.clientX, e.currentTarget));
  };

  const handleRulerPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    onSetCurrentTime(clientXToTime(e.clientX, e.currentTarget));
  };

  const handleRulerPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubbingRef.current) {
      scrubbingRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const activeKfData = useMemo(() => {
    if (!animation || !selectedKeyframe) return null;
    const track = animation.tracks.find(
      (tr) =>
        tr.nodeId === selectedKeyframe.nodeId &&
        tr.property === selectedKeyframe.property,
    );
    if (!track) return null;
    if (track.property === "variant") {
      const kf = track.keyframes.find(
        (k) => Math.abs(k.time - selectedKeyframe.time) <= TIME_EPSILON,
      );
      if (!kf) return null;
      return { kind: "variant" as const, track, kf };
    }
    const kf = track.keyframes.find(
      (k) => Math.abs(k.time - selectedKeyframe.time) <= TIME_EPSILON,
    );
    if (!kf) return null;
    return { kind: "numeric" as const, track, kf };
  }, [animation, selectedKeyframe]);

  const ticks = useMemo(() => {
    const count = Math.max(2, Math.min(12, Math.ceil(duration * 4)));
    const arr: number[] = [];
    for (let i = 0; i <= count; i += 1) {
      arr.push((duration * i) / count);
    }
    return arr;
  }, [duration]);

  const playheadPct = duration > 0 ? (currentTime / duration) * 100 : 0;

  if (!animation) {
    return (
      <section className="timeline-panel timeline-panel--empty" aria-label="Timeline">
        <span>No animation file selected. Create or choose one from the top bar.</span>
      </section>
    );
  }

  return (
    <section className="timeline-panel" aria-label="Animation Timeline">
      {/* Transport Bar */}
      <div className="timeline-transport">
        <div className="timeline-transport__left">
          <button
            type="button"
            className={`icon-btn icon-btn--sm ${isPlaying ? "is-active-violet" : ""}`}
            onClick={onTogglePlay}
            title="Play / Pause (Space)"
            aria-label={isPlaying ? "Pause" : "Play"}
          >
            {isPlaying ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--sm"
            onClick={onStop}
            title="Stop and rewind to 0s"
            aria-label="Stop"
          >
            <Square size={13} />
          </button>
          <button
            type="button"
            className={`icon-btn icon-btn--sm ${animation.loop ? "is-active-violet" : ""}`}
            onClick={onToggleLoop}
            title={animation.loop ? "Loop enabled" : "Loop disabled"}
            aria-label="Toggle Loop"
          >
            <Repeat size={13} />
          </button>

          <div className="timeline-timecode">
            <span className="timeline-timecode__time">
              {currentTime.toFixed(2)}s
            </span>
            <span className="timeline-timecode__sep">/</span>
            <span className="timeline-timecode__dur">
              {duration.toFixed(2)}s
            </span>
            <span className="timeline-timecode__frame">
              F{currentFrame}/{totalFrames}
            </span>
          </div>
        </div>

        <div className="timeline-transport__right">
          {/* Onion Skin Toggle & Settings Popover */}
          <div className="onion-control-wrap" ref={onionPopoverRef}>
            <div className="onion-split-btn">
              <button
                type="button"
                className={`btn btn--xs onion-toggle-btn ${onionSkinEnabled ? "is-active" : ""}`}
                onClick={onToggleOnionSkin}
                aria-pressed={onionSkinEnabled}
                title="Toggle Onion Skinning (O)"
              >
                <Layers size={12} />
                <span>Onion</span>
                <kbd className="onion-kbd">O</kbd>
              </button>
              <button
                type="button"
                className={`btn btn--xs onion-caret-btn ${onionMenuOpen ? "is-open" : ""} ${onionSkinEnabled ? "is-active" : ""}`}
                onClick={() => setOnionMenuOpen((open) => !open)}
                aria-expanded={onionMenuOpen}
                aria-label="Onion Skin settings"
                title="Onion Skin settings"
              >
                <ChevronDown size={11} />
              </button>
            </div>

            {onionMenuOpen && (
              <div
                className="onion-popover"
                role="dialog"
                aria-label="Onion Skin Settings"
              >
                <div className="onion-popover__header">
                  <span>Onion Skin</span>
                  <div className="onion-legend">
                    <span className="onion-legend__item">
                      <span
                        className="onion-dot"
                        style={{ background: onionSkinOptions.beforeTint }}
                      />
                      Before
                    </span>
                    <span className="onion-legend__item">
                      <span
                        className="onion-dot"
                        style={{ background: onionSkinOptions.afterTint }}
                      />
                      After
                    </span>
                  </div>
                </div>

                <div className="onion-popover__row">
                  <label className="onion-field">
                    <span>Before</span>
                    <input
                      type="number"
                      className="studio-input studio-input--xs"
                      min={0}
                      max={5}
                      step={1}
                      value={onionSkinOptions.beforeCount}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          onUpdateOnionSkinOptions({
                            beforeCount: Math.max(0, Math.min(5, Math.round(v))),
                          });
                        }
                      }}
                    />
                  </label>
                  <label className="onion-field">
                    <span>After</span>
                    <input
                      type="number"
                      className="studio-input studio-input--xs"
                      min={0}
                      max={5}
                      step={1}
                      value={onionSkinOptions.afterCount}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          onUpdateOnionSkinOptions({
                            afterCount: Math.max(0, Math.min(5, Math.round(v))),
                          });
                        }
                      }}
                    />
                  </label>
                </div>

                <div className="onion-popover__section">
                  <span className="onion-popover__label">Mode</span>
                  <div className="onion-mode-toggle" role="group" aria-label="Onion Skin Mode">
                    {(["keyframes", "frames"] as OnionSkinMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`onion-mode-btn ${onionSkinOptions.mode === m ? "is-active" : ""}`}
                        onClick={() => onUpdateOnionSkinOptions({ mode: m })}
                      >
                        {m === "keyframes" ? "Keyframes" : "Frames"}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="onion-popover__section">
                  <div className="onion-popover__label-row">
                    <span className="onion-popover__label">Opacity</span>
                    <span className="onion-popover__val">
                      {Math.round(onionSkinOptions.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    className="onion-opacity-slider"
                    min={0.1}
                    max={0.6}
                    step={0.05}
                    value={Math.min(0.6, Math.max(0.1, onionSkinOptions.opacity))}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        onUpdateOnionSkinOptions({ opacity: v });
                      }
                    }}
                  />
                </label>
              </div>
            )}
          </div>

          {/* On 1s / On 2s / On 3s Stepped Playback Toggle */}
          <div className="step-hold-wrap">
            <div
              className="step-hold-toggle"
              role="group"
              aria-label="Playback frame stepping"
            >
              {([1, 2, 3] as const).map((n) => {
                const activeStepHold =
                  animation.stepHold && animation.stepHold > 1
                    ? animation.stepHold
                    : 1;
                const isActive = activeStepHold === n;
                return (
                  <button
                    key={n}
                    type="button"
                    className={`step-hold-btn ${isActive ? "is-active" : ""}`}
                    onClick={() => onSetStepHold(n)}
                    aria-pressed={isActive}
                    title={
                      n === 1
                        ? "Smooth playback on 1s"
                        : `Animate on ${n}s (hold each pose for ${n} frames)`
                    }
                  >
                    {n}s
                  </button>
                );
              })}
            </div>
            {animation.stepHold && animation.stepHold > 1 && (
              <button
                type="button"
                className="btn btn--xs btn--subtle"
                onClick={() => onBakeStepHold(animation.stepHold)}
                title={`Bake tracks to explicit stepped keyframes on ${animation.stepHold}s`}
              >
                Bake {animation.stepHold}s
              </button>
            )}
          </div>

          {/* Secondary Motion / Spring Follow-Through Popover */}
          <div className="spring-control-wrap" ref={springPopoverRef}>
            <button
              type="button"
              className={`btn btn--xs ${springOpen ? "btn--violet" : "btn--subtle"}`}
              onClick={() => setSpringOpen((open) => !open)}
              disabled={!rig}
              aria-expanded={springOpen}
              title="Bake secondary-motion spring follow-through onto a group"
            >
              <Waves size={12} />
              <span>Spring</span>
            </button>

            {springOpen && rig && (
              <SpringBakePopover
                rig={rig}
                selectedNodeId={selectedNodeId}
                onBakeSpring={onBakeSpring}
                onClose={() => setSpringOpen(false)}
              />
            )}
          </div>

          <label className="timeline-compact-field">
            <span>Dur</span>
            <input
              type="number"
              className="studio-input studio-input--xs"
              min={0.1}
              step={0.1}
              value={duration}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) onSetDuration(v);
              }}
            />
          </label>
          <label className="timeline-compact-field">
            <span>FPS</span>
            <input
              type="number"
              className="studio-input studio-input--xs"
              min={1}
              max={120}
              step={1}
              value={fps}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) onSetFps(v);
              }}
            />
          </label>

          <button
            type="button"
            className="btn btn--sm btn--violet"
            onClick={onAddKeyframeForSelected}
            disabled={!selectedNodeId}
            title={
              selectedNodeId
                ? `Add keyframe for ${selectedNodeId} at ${currentTime.toFixed(2)}s`
                : "Select a node to add a keyframe"
            }
          >
            <Plus size={13} />
            <span>Keyframe</span>
          </button>
        </div>
      </div>

      {/* Ruler & Tracks */}
      <div className="timeline-body">
        <div className="timeline-ruler-row">
          <div className="timeline-track-label-col timeline-track-label-col--header">
            Tracks ({animation.tracks.length})
          </div>
          <div
            className="timeline-ruler"
            onPointerDown={handleRulerPointerDown}
            onPointerMove={handleRulerPointerMove}
            onPointerUp={handleRulerPointerUp}
            onPointerCancel={handleRulerPointerUp}
          >
            {ticks.map((t, idx) => {
              const pct = duration > 0 ? (t / duration) * 100 : 0;
              const isLast = idx === ticks.length - 1;
              return (
                <div
                  key={idx}
                  className="timeline-tick"
                  style={{ left: `${pct}%` }}
                >
                  <span
                    className="timeline-tick__label"
                    style={
                      isLast
                        ? { transform: "translateX(calc(-100% - 4px))", display: "inline-block" }
                        : undefined
                    }
                  >
                    {t.toFixed(2)}s
                  </span>
                </div>
              );
            })}
            <div
              className="timeline-playhead-head"
              style={{ left: `${playheadPct}%` }}
            />
          </div>
        </div>

        <div className="timeline-tracks-scroll" ref={lanesRef}>
          {animation.tracks.length === 0 ? (
            <div className="timeline-empty-tracks">
              No tracks yet. Select a node and move/rotate it on the canvas or
              click <strong>+ Keyframe</strong>.
            </div>
          ) : (
            animation.tracks.map((track) => {
              const isNodeSelected = track.nodeId === selectedNodeId;
              const isVariantTrack = track.property === "variant";
              const isZIndexTrack = track.property === "zIndex";
              return (
                <div
                  key={`${track.nodeId}:${track.property}`}
                  className={`timeline-track-row ${isNodeSelected ? "is-selected-node" : ""} ${isVariantTrack ? "is-variant-track" : ""} ${isZIndexTrack ? "is-zindex-track" : ""}`}
                >
                  <button
                    type="button"
                    className="timeline-track-label-col timeline-track-label-btn"
                    onClick={() => onSelectNode(track.nodeId)}
                    title={`Select ${track.nodeId}`}
                  >
                    <span className="track-node-id">{track.nodeId}</span>
                    <span
                      className={`track-prop-badge ${isVariantTrack ? "track-prop-badge--variant" : isZIndexTrack ? "track-prop-badge--zindex" : ""}`}
                    >
                      {track.property}
                    </span>
                  </button>

                  <div
                    className="timeline-track-lane"
                    onPointerDown={(e) => {
                      if (e.target === e.currentTarget) {
                        onSetIsPlaying(false);
                        onSetCurrentTime(clientXToTime(e.clientX, e.currentTarget));
                      }
                    }}
                  >
                    <div
                      className="timeline-playhead-line"
                      style={{ left: `${playheadPct}%` }}
                    />

                    {track.keyframes.map((kf, idx) => {
                      const pct = duration > 0 ? (kf.time / duration) * 100 : 0;
                      const isKfSelected =
                        selectedKeyframe?.nodeId === track.nodeId &&
                        selectedKeyframe?.property === track.property &&
                        Math.abs(selectedKeyframe.time - kf.time) <= TIME_EPSILON;

                      return (
                        <button
                          key={`${kf.time}-${idx}`}
                          type="button"
                          className={`kf-diamond ${isVariantTrack ? "kf-diamond--variant" : isZIndexTrack ? "kf-diamond--zindex" : ""} ${isKfSelected ? "is-selected" : ""}`}
                          style={{ left: `${pct}%` }}
                          title={`${track.nodeId}.${track.property} = ${kf.value} @ ${kf.time.toFixed(2)}s (${isVariantTrack ? "step" : (kf.easing ?? "linear")})`}
                          aria-label={`Keyframe at ${kf.time.toFixed(2)}s`}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            onSetIsPlaying(false);
                            onSelectNode(track.nodeId);
                            onSetCurrentTime(kf.time);
                            onSelectKeyframe({
                              nodeId: track.nodeId,
                              property: track.property,
                              time: kf.time,
                            });
                            onPushUndoSnapshot();
                            e.currentTarget.setPointerCapture(e.pointerId);
                            dragKfRef.current = {
                              nodeId: track.nodeId,
                              property: track.property,
                              currentKfTime: kf.time,
                            };
                          }}
                          onPointerMove={(e) => {
                            const drag = dragKfRef.current;
                            if (!drag) return;
                            const lane = e.currentTarget.parentElement;
                            if (!lane) return;
                            const nextTime = clientXToTime(e.clientX, lane);
                            if (Math.abs(nextTime - drag.currentKfTime) > 0.001) {
                              onMoveKeyframeTime(
                                drag.nodeId,
                                drag.property,
                                drag.currentKfTime,
                                nextTime,
                                { recordUndo: false },
                              );
                              drag.currentKfTime = nextTime;
                              onSetCurrentTime(nextTime);
                            }
                          }}
                          onPointerUp={(e) => {
                            if (dragKfRef.current) {
                              dragKfRef.current = null;
                              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                                e.currentTarget.releasePointerCapture(e.pointerId);
                              }
                            }
                          }}
                        >
                          <Diamond size={10} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Selected Keyframe Bar */}
      {activeKfData && (
        <div className="timeline-kf-bar">
          <div className="timeline-kf-bar__info">
            <Diamond
              size={11}
              className={
                activeKfData.kind === "variant"
                  ? "kf-accent kf-accent--variant"
                  : activeKfData.track.property === "zIndex"
                    ? "kf-accent kf-accent--zindex"
                    : "kf-accent"
              }
            />
            <span>
              <strong>{activeKfData.track.nodeId}</strong> ·{" "}
              <code>{activeKfData.track.property}</code> @{" "}
              <code>{activeKfData.kf.time.toFixed(3)}s</code>
            </span>
          </div>

          <div className="timeline-kf-bar__controls">
            {activeKfData.kind === "variant" ? (
              (() => {
                const slotNode = rig
                  ? findNodeById(rig.root, activeKfData.track.nodeId)
                  : null;
                const slotChildren =
                  slotNode && slotNode.type === "group" ? slotNode.children : [];
                const hasCurrentOption = slotChildren.some(
                  (c) => c.id === activeKfData.kf.value,
                );
                return (
                  <>
                    <label className="timeline-compact-field">
                      <span>Variant</span>
                      <select
                        className="studio-select studio-select--xs studio-select--variant"
                        value={activeKfData.kf.value}
                        onChange={(e) => {
                          if (e.target.value) {
                            onSetVariantKeyframeValue(
                              activeKfData.track.nodeId,
                              activeKfData.kf.time,
                              e.target.value,
                            );
                          }
                        }}
                      >
                        {!hasCurrentOption && (
                          <option value={activeKfData.kf.value}>
                            {activeKfData.kf.value} (missing)
                          </option>
                        )}
                        {slotChildren.map((child) => (
                          <option key={child.id} value={child.id}>
                            {child.name} ({child.id})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="timeline-compact-field">
                      <span>Time</span>
                      <input
                        type="number"
                        className="studio-input studio-input--xs"
                        min={0}
                        max={duration}
                        step={0.05}
                        value={Number(activeKfData.kf.time.toFixed(3))}
                        onChange={(e) => {
                          const t = Number(e.target.value);
                          if (Number.isFinite(t)) {
                            onMoveKeyframeTime(
                              activeKfData.track.nodeId,
                              "variant",
                              activeKfData.kf.time,
                              t,
                            );
                            onSetCurrentTime(t);
                          }
                        }}
                      />
                    </label>

                    <span
                      className="kf-step-badge"
                      title="Variant tracks always switch discretely (step/hold)"
                    >
                      Step (hold)
                    </span>
                  </>
                );
              })()
            ) : (
              <>
                <label className="timeline-compact-field">
                  <span>Value</span>
                  <input
                    type="number"
                    className="studio-input studio-input--xs"
                    step={activeKfData.track.property === "opacity" ? 0.05 : 1}
                    value={activeKfData.kf.value}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        onSetKeyframeValue(
                          activeKfData.track.nodeId,
                          activeKfData.track.property,
                          activeKfData.kf.time,
                          v,
                        );
                      }
                    }}
                  />
                </label>

                <div className="easing-control-wrap" ref={easingPopoverRef}>
                  <span className="timeline-compact-label">Easing</span>
                  <button
                    type="button"
                    className={`btn btn--xs easing-trigger-btn ${easingOpen ? "btn--violet" : "btn--subtle"}`}
                    onClick={() => setEasingOpen((open) => !open)}
                    aria-expanded={easingOpen}
                    title={`Edit easing curve (${activeKfData.kf.easing ?? "linear"})`}
                  >
                    <Spline size={12} />
                    <span>
                      {formatEasingBadgeLabel(
                        activeKfData.kf.easing ?? "linear",
                      )}
                    </span>
                  </button>

                  {easingOpen && (
                    <EasingCurvePopover
                      easing={activeKfData.kf.easing ?? "linear"}
                      onPushUndoSnapshot={onPushUndoSnapshot}
                      onChangeEasing={(nextEasing, opts) => {
                        onSetKeyframeEasing(
                          activeKfData.track.nodeId,
                          activeKfData.track.property,
                          activeKfData.kf.time,
                          nextEasing,
                          opts,
                        );
                      }}
                      onClose={() => setEasingOpen(false)}
                    />
                  )}
                </div>
              </>
            )}

            <button
              type="button"
              className="btn btn--xs btn--danger"
              onClick={() => {
                onDeleteKeyframe(
                  activeKfData.track.nodeId,
                  activeKfData.track.property,
                  activeKfData.kf.time,
                );
              }}
              title="Delete selected keyframe"
            >
              <Trash2 size={12} />
              <span>Delete</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
