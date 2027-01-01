import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Bone,
  BookOpen,
  ChevronDown,
  Clapperboard,
  Code2,
  Download,
  FileImage,
  Film,
  FlipHorizontal2,
  Grid,
  Layers,
  Loader2,
  Pin,
  Plus,
  Redo2,
  Save,
  Sparkles,
  Undo2,
  User,
  Video,
} from "lucide-react";
import type { PoseDocument, RigDocument } from "../../core/types";
import { IS_STANDALONE, type CharacterSummary } from "../api";
import { isWebmExportSupported } from "../exportClient";
import type { EditorMode, PoseLibraryItem } from "../state/useStudioStore";
import { PoseLibraryPopover } from "./PoseLibraryPopover";

export type AnimatedExportKind = "spritesheet" | "gif" | "runtime" | "webm";

export interface TopBarProps {
  characters: CharacterSummary[];
  activeCharacterId: string | null;
  activeCharacter: CharacterSummary | null;
  rig: RigDocument | null;
  mode: EditorMode;
  currentTime: number;
  activePosePath: string | null;
  activeAnimPath: string | null;
  hasActivePose: boolean;
  hasActiveAnimation: boolean;
  poseLibrary: PoseLibraryItem[];
  showBones: boolean;
  hasLegIkChains?: boolean;
  areFeetPinned?: boolean;
  isDirty: boolean;
  dirtyFiles: string[];
  canUndo: boolean;
  canRedo: boolean;
  exportBusyLabel?: string | null;
  onSelectCharacter: (id: string) => void;
  onSetMode: (mode: EditorMode) => void;
  onSelectPose: (path: string) => void;
  onSelectAnimation: (path: string) => void;
  onCreatePose: (name: string) => Promise<boolean>;
  onCreateAnimation: (name: string) => Promise<boolean>;
  onApplyPoseAtPlayhead: (pose: PoseDocument) => boolean;
  onSaveCurrentFrameAsPose: (name: string) => Promise<boolean>;
  onMirrorActivePoseOrFrame: () => boolean;
  onToggleShowBones: () => void;
  onTogglePinFeet?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onExportSvg: () => void;
  onExportAnimated: (kind: AnimatedExportKind) => void;
  isMobile?: boolean;
}

function fileBasename(p: string): string {
  const parts = p.split("/");
  return parts[parts.length - 1] ?? p;
}

export function TopBar({
  characters,
  activeCharacterId,
  activeCharacter,
  rig,
  mode,
  currentTime,
  activePosePath,
  activeAnimPath,
  hasActivePose,
  hasActiveAnimation,
  poseLibrary,
  showBones,
  hasLegIkChains = false,
  areFeetPinned = false,
  isDirty,
  dirtyFiles,
  canUndo,
  canRedo,
  exportBusyLabel = null,
  onSelectCharacter,
  onSetMode,
  onSelectPose,
  onSelectAnimation,
  onCreatePose,
  onCreateAnimation,
  onApplyPoseAtPlayhead,
  onSaveCurrentFrameAsPose,
  onMirrorActivePoseOrFrame,
  onToggleShowBones,
  onTogglePinFeet,
  onUndo,
  onRedo,
  onSave,
  onExportSvg,
  onExportAnimated,
  isMobile = false,
}: TopBarProps) {
  const [creatingKind, setCreatingKind] = useState<"pose" | "animation" | null>(
    null,
  );
  const [newFileName, setNewFileName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [poseLibOpen, setPoseLibOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const poseLibWrapRef = useRef<HTMLDivElement | null>(null);
  const exportWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!poseLibOpen) return;
    const onDocPointerDown = (ev: PointerEvent) => {
      if (
        poseLibWrapRef.current &&
        ev.target instanceof Node &&
        !poseLibWrapRef.current.contains(ev.target)
      ) {
        setPoseLibOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setPoseLibOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDocPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onDocPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [poseLibOpen]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDocPointerDown = (ev: PointerEvent) => {
      if (
        exportWrapRef.current &&
        ev.target instanceof Node &&
        !exportWrapRef.current.contains(ev.target)
      ) {
        setExportMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setExportMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDocPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onDocPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [exportMenuOpen]);

  const canExportAnimated = mode === "animation" && hasActiveAnimation && Boolean(rig);
  const webmSupported = isWebmExportSupported();
  const isExportBusy = Boolean(exportBusyLabel);
  const animDisabledTip =
    mode !== "animation"
      ? "Switch to Animation mode to export animated formats"
      : "Open or create an animation to export";

  const canMirror =
    (mode === "pose" && hasActivePose) ||
    (mode === "animation" && hasActiveAnimation);

  const mirrorTitle =
    mode === "rig"
      ? "Mirror L↔R is disabled in Rig mode (never modifies base rig)"
      : mode === "pose"
        ? "Mirror active pose left↔right"
        : `Mirror frame @ ${currentTime.toFixed(2)}s left↔right`;

  const handleOpenCreate = (kind: "pose" | "animation") => {
    setCreatingKind(kind);
    setNewFileName("");
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!creatingKind || !newFileName.trim() || submitting) return;
    setSubmitting(true);
    const ok =
      creatingKind === "pose"
        ? await onCreatePose(newFileName.trim())
        : await onCreateAnimation(newFileName.trim());
    setSubmitting(false);
    if (ok) {
      setCreatingKind(null);
      setNewFileName("");
    }
  };

  const dirtySummary =
    dirtyFiles.length > 0 ? dirtyFiles.map(fileBasename).join(", ") : "";

  const poseLibraryPopoverEl = poseLibOpen ? (
    <PoseLibraryPopover
      rig={rig}
      mode={mode}
      currentTime={currentTime}
      hasActiveAnimation={hasActiveAnimation}
      hasActivePose={hasActivePose}
      activePosePath={activePosePath}
      poseLibrary={poseLibrary}
      onApplyPoseAtPlayhead={onApplyPoseAtPlayhead}
      onOpenPose={onSelectPose}
      onSaveCurrentFrameAsPose={onSaveCurrentFrameAsPose}
      onMirrorActivePoseOrFrame={onMirrorActivePoseOrFrame}
      onClose={() => setPoseLibOpen(false)}
      placement="topbar"
    />
  ) : null;

  const exportMenuEl = exportMenuOpen ? (
    <div
      className="export-dropdown-menu"
      role="menu"
      aria-label="Export formats"
    >
      <button
        type="button"
        role="menuitem"
        className="export-menu-item"
        disabled={!rig || isExportBusy}
        onClick={() => {
          setExportMenuOpen(false);
          onExportSvg();
        }}
      >
        <FileImage size={14} className="export-menu-item__icon" />
        <div className="export-menu-item__text">
          <span className="export-menu-item__title">Current Frame (SVG)</span>
          <span className="export-menu-item__sub">Standalone vector snapshot</span>
        </div>
      </button>

      <div className="export-menu-divider" role="separator" />
      <div className="export-menu-section-label">Animated Clip</div>

      <button
        type="button"
        role="menuitem"
        className="export-menu-item"
        disabled={!canExportAnimated || isExportBusy}
        title={canExportAnimated ? "Export PNG grid + .atlas.json" : animDisabledTip}
        onClick={() => {
          setExportMenuOpen(false);
          onExportAnimated("spritesheet");
        }}
      >
        <Grid size={14} className="export-menu-item__icon" />
        <div className="export-menu-item__text">
          <span className="export-menu-item__title">Spritesheet (PNG + Atlas)</span>
          <span className="export-menu-item__sub">Packed grid + .atlas.json</span>
        </div>
      </button>

      <button
        type="button"
        role="menuitem"
        className="export-menu-item"
        disabled={!canExportAnimated || isExportBusy}
        title={canExportAnimated ? "Export looping GIF89a" : animDisabledTip}
        onClick={() => {
          setExportMenuOpen(false);
          onExportAnimated("gif");
        }}
      >
        <Film size={14} className="export-menu-item__icon" />
        <div className="export-menu-item__text">
          <span className="export-menu-item__title">Animated GIF</span>
          <span className="export-menu-item__sub">GIF89a with transparency</span>
        </div>
      </button>

      <button
        type="button"
        role="menuitem"
        className="export-menu-item"
        disabled={!canExportAnimated || isExportBusy}
        title={
          canExportAnimated
            ? "Export self-contained vector HTML player"
            : animDisabledTip
        }
        onClick={() => {
          setExportMenuOpen(false);
          onExportAnimated("runtime");
        }}
      >
        <Code2 size={14} className="export-menu-item__icon" />
        <div className="export-menu-item__text">
          <span className="export-menu-item__title">Standalone Web Player</span>
          <span className="export-menu-item__sub">Single-file .html SVG runtime</span>
        </div>
      </button>

      <button
        type="button"
        role="menuitem"
        className="export-menu-item"
        disabled={!canExportAnimated || isExportBusy}
        title={
          !canExportAnimated
            ? animDisabledTip
            : webmSupported
              ? "Record WebM video in browser"
              : "MediaRecorder unavailable — click for fallback info"
        }
        onClick={() => {
          setExportMenuOpen(false);
          onExportAnimated("webm");
        }}
      >
        <Video size={14} className="export-menu-item__icon" />
        <div className="export-menu-item__text">
          <span className="export-menu-item__title">
            WebM Video
            {!webmSupported && (
              <span className="export-menu-badge">Browser N/A</span>
            )}
          </span>
          <span className="export-menu-item__sub">
            Browser captureStream recording
          </span>
        </div>
      </button>
    </div>
  ) : null;

  if (isMobile) {
    return (
      <header className="studio-topbar studio-topbar--mobile">
        {/* Row 1: Character selector + Mode tabs */}
        <div className="topbar-mobile-row">
          <div className="topbar-mobile-char">
            <span
              className="studio-brand__mark"
              title="Vector Studio — Rig & Keyframe Editor"
            >
              <Sparkles size={13} />
            </span>
            <select
              className="studio-select topbar-mobile-select"
              value={activeCharacterId ?? ""}
              onChange={(e) => onSelectCharacter(e.target.value)}
              aria-label="Character"
            >
              {characters.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name}
                </option>
              ))}
            </select>
          </div>

          <div className="mode-tabs mode-tabs--mobile" role="tablist" aria-label="Editor Mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "rig"}
              className={`mode-tab mode-tab--rig ${mode === "rig" ? "is-active" : ""}`}
              onClick={() => onSetMode("rig")}
            >
              <Layers size={12} />
              <span>Rig</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "pose"}
              className={`mode-tab mode-tab--pose ${mode === "pose" ? "is-active" : ""}`}
              onClick={() => onSetMode("pose")}
            >
              <User size={12} />
              <span>Pose</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "animation"}
              className={`mode-tab mode-tab--anim ${mode === "animation" ? "is-active" : ""}`}
              onClick={() => onSetMode("animation")}
            >
              <Clapperboard size={12} />
              <span>Anim</span>
            </button>
          </div>
        </div>

        {/* Row 2: Active clip/pose selector + Undo/Redo + Save + Export */}
        <div className="topbar-mobile-row">
          <div className="topbar-mobile-doc">
            {mode === "pose" && activeCharacter && (
              <>
                <select
                  className="studio-select topbar-mobile-select"
                  value={activePosePath ?? ""}
                  onChange={(e) => {
                    if (e.target.value) onSelectPose(e.target.value);
                  }}
                  aria-label="Active Pose"
                >
                  {activeCharacter.poses.length === 0 ? (
                    <option value="">No poses yet</option>
                  ) : (
                    activeCharacter.poses.map((p) => (
                      <option key={p} value={p}>
                        {fileBasename(p)}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  className="icon-btn icon-btn--sm topbar-mobile-add"
                  onClick={() => handleOpenCreate("pose")}
                  title="Create new pose file"
                  aria-label="New pose"
                >
                  <Plus size={14} />
                </button>
              </>
            )}

            {mode === "animation" && activeCharacter && (
              <>
                <select
                  className="studio-select topbar-mobile-select"
                  value={activeAnimPath ?? ""}
                  onChange={(e) => {
                    if (e.target.value) onSelectAnimation(e.target.value);
                  }}
                  aria-label="Active Animation"
                >
                  {activeCharacter.animations.length === 0 ? (
                    <option value="">No animations yet</option>
                  ) : (
                    activeCharacter.animations.map((a) => (
                      <option key={a} value={a}>
                        {fileBasename(a)}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  className="icon-btn icon-btn--sm topbar-mobile-add"
                  onClick={() => handleOpenCreate("animation")}
                  title="Create new animation file"
                  aria-label="New animation"
                >
                  <Plus size={14} />
                </button>
              </>
            )}

            {mode === "rig" && (
              <span className="topbar-mobile-rig-pill">Base Rig</span>
            )}
          </div>

          <div className="topbar-mobile-actions">
            <div className="pose-lib-wrap" ref={poseLibWrapRef}>
              <button
                type="button"
                className={`icon-btn icon-btn--sm ${poseLibOpen ? "is-active-violet" : ""}`}
                onClick={() => setPoseLibOpen((v) => !v)}
                aria-expanded={poseLibOpen}
                aria-label="Pose Library"
                title={`Pose Library (${poseLibrary.length})`}
              >
                <BookOpen size={13} />
              </button>
              {poseLibraryPopoverEl}
            </div>

            <button
              type="button"
              className={`icon-btn icon-btn--sm ${showBones ? "is-active-ik" : ""}`}
              onClick={onToggleShowBones}
              aria-pressed={showBones}
              title="Toggle Bones & IK overlay (B)"
              aria-label="Bones and IK"
            >
              <Bone size={13} />
            </button>

            {mode !== "rig" && hasLegIkChains && onTogglePinFeet && (
              <button
                type="button"
                className={`icon-btn icon-btn--sm ${areFeetPinned ? "is-active-pin" : ""}`}
                onClick={onTogglePinFeet}
                aria-pressed={areFeetPinned}
                title={
                  areFeetPinned
                    ? "Unpin feet IK targets"
                    : "Pin feet to floor (1-drag crouch)"
                }
                aria-label={areFeetPinned ? "Unpin feet" : "Pin feet"}
              >
                <Pin size={13} />
              </button>
            )}

            <button
              type="button"
              className="icon-btn icon-btn--sm"
              onClick={() => onMirrorActivePoseOrFrame()}
              disabled={!canMirror}
              title={mirrorTitle}
              aria-label="Mirror L↔R"
            >
              <FlipHorizontal2 size={13} />
            </button>

            <div className="topbar-btn-group">
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo"
                aria-label="Undo"
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo"
                aria-label="Redo"
              >
                <Redo2 size={14} />
              </button>
            </div>

            <button
              type="button"
              className={`btn btn--xs ${isDirty ? "btn--save-dirty" : "btn--subtle"}`}
              onClick={onSave}
              disabled={!isDirty}
              title={
                IS_STANDALONE
                  ? isDirty
                    ? `Save (Local / Download JSON): ${dirtySummary}`
                    : "Standalone mode — edits stay in memory; Save downloads JSON"
                  : isDirty
                    ? `Save unsaved changes: ${dirtySummary}`
                    : "All changes saved"
              }
            >
              <Save size={12} />
              <span>
                {isDirty ? "Save" : IS_STANDALONE ? "Standalone" : "Saved"}
              </span>
              {isDirty && <span className="dirty-dot" aria-hidden="true" />}
            </button>

            <div className="export-dropdown-wrap" ref={exportWrapRef}>
              <button
                type="button"
                className={`btn btn--xs ${exportMenuOpen ? "btn--violet" : "btn--subtle"}`}
                onClick={() => setExportMenuOpen((v) => !v)}
                disabled={isExportBusy}
                aria-expanded={exportMenuOpen}
                aria-haspopup="menu"
                title={exportBusyLabel ?? "Export SVG, Spritesheet, GIF, HTML Player, or WebM"}
              >
                {isExportBusy ? (
                  <Loader2 size={12} className="spin-icon" />
                ) : (
                  <Download size={12} />
                )}
                <span>{isExportBusy ? "..." : "Export"}</span>
                <ChevronDown size={11} />
              </button>
              {exportMenuEl}
            </div>
          </div>
        </div>

        {creatingKind && (
          <form
            className="topbar-create-popover topbar-create-popover--mobile"
            onSubmit={handleCreateSubmit}
          >
            <input
              type="text"
              className="studio-input studio-input--compact"
              placeholder={
                creatingKind === "pose" ? "Pose name..." : "Animation name..."
              }
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              autoFocus
            />
            <button
              type="submit"
              className="btn btn--sm btn--primary"
              disabled={!newFileName.trim() || submitting}
            >
              Create
            </button>
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              onClick={() => setCreatingKind(null)}
            >
              Cancel
            </button>
          </form>
        )}
      </header>
    );
  }

  return (
    <header className="studio-topbar">
      <div className="topbar-section topbar-section--left">
        <div className="studio-brand" title="Vector Studio — Rig & Keyframe Editor">
          <span className="studio-brand__mark">
            <Sparkles size={14} />
          </span>
          <span className="studio-brand__text">Vector Studio</span>
          {IS_STANDALONE && (
            <span
              className="standalone-pill"
              title="Offline standalone mode — edits stay in memory and Save downloads JSON"
            >
              Standalone
            </span>
          )}
        </div>

        <div className="topbar-divider" />

        <label className="topbar-field" title="Active Character">
          <User size={13} className="topbar-field__icon" />
          <select
            className="studio-select"
            value={activeCharacterId ?? ""}
            onChange={(e) => onSelectCharacter(e.target.value)}
            aria-label="Character"
          >
            {characters.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name} ({ch.id})
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="topbar-section topbar-section--center">
        <div className="mode-tabs" role="tablist" aria-label="Editor Mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "rig"}
            className={`mode-tab mode-tab--rig ${mode === "rig" ? "is-active" : ""}`}
            onClick={() => onSetMode("rig")}
          >
            <Layers size={13} />
            <span>Rig</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "pose"}
            className={`mode-tab mode-tab--pose ${mode === "pose" ? "is-active" : ""}`}
            onClick={() => onSetMode("pose")}
          >
            <User size={13} />
            <span>Pose</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "animation"}
            className={`mode-tab mode-tab--anim ${mode === "animation" ? "is-active" : ""}`}
            onClick={() => onSetMode("animation")}
          >
            <Clapperboard size={13} />
            <span>Animation</span>
          </button>
        </div>

        {mode === "pose" && activeCharacter && (
          <div className="topbar-doc-picker">
            <select
              className="studio-select studio-select--compact"
              value={activePosePath ?? ""}
              onChange={(e) => {
                if (e.target.value) onSelectPose(e.target.value);
              }}
              aria-label="Active Pose"
            >
              {activeCharacter.poses.length === 0 ? (
                <option value="">No poses yet</option>
              ) : (
                activeCharacter.poses.map((p) => (
                  <option key={p} value={p}>
                    {fileBasename(p)}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              className="btn btn--sm btn--subtle"
              onClick={() => handleOpenCreate("pose")}
              title="Create new pose file"
            >
              <Plus size={13} />
              <span>New</span>
            </button>
          </div>
        )}

        {mode === "animation" && activeCharacter && (
          <div className="topbar-doc-picker">
            <select
              className="studio-select studio-select--compact"
              value={activeAnimPath ?? ""}
              onChange={(e) => {
                if (e.target.value) onSelectAnimation(e.target.value);
              }}
              aria-label="Active Animation"
            >
              {activeCharacter.animations.length === 0 ? (
                <option value="">No animations yet</option>
              ) : (
                activeCharacter.animations.map((a) => (
                  <option key={a} value={a}>
                    {fileBasename(a)}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              className="btn btn--sm btn--subtle"
              onClick={() => handleOpenCreate("animation")}
              title="Create new animation file"
            >
              <Plus size={13} />
              <span>New</span>
            </button>
          </div>
        )}

        <div className="topbar-pose-tools">
          <div className="pose-lib-wrap" ref={poseLibWrapRef}>
            <button
              type="button"
              className={`btn btn--sm ${poseLibOpen ? "btn--violet" : "btn--subtle"}`}
              onClick={() => setPoseLibOpen((v) => !v)}
              aria-expanded={poseLibOpen}
              title={`Open Pose Library (${poseLibrary.length})`}
            >
              <BookOpen size={13} />
              <span>Poses</span>
              {poseLibrary.length > 0 && (
                <span className="topbar-pill-count">{poseLibrary.length}</span>
              )}
            </button>
            {poseLibraryPopoverEl}
          </div>

          <button
            type="button"
            className="btn btn--sm btn--subtle pose-mirror-btn"
            onClick={() => onMirrorActivePoseOrFrame()}
            disabled={!canMirror}
            title={mirrorTitle}
          >
            <FlipHorizontal2 size={13} />
            <span>Mirror L↔R</span>
          </button>

          <button
            type="button"
            className={`btn btn--sm ${showBones ? "btn--ik-active" : "btn--subtle"}`}
            onClick={onToggleShowBones}
            aria-pressed={showBones}
            title="Toggle Bones & IK overlay (B)"
          >
            <Bone size={13} />
            <span>Bones</span>
            <span className="onion-kbd">B</span>
          </button>

          {mode !== "rig" && hasLegIkChains && onTogglePinFeet && (
            <button
              type="button"
              className={`btn btn--sm ${areFeetPinned ? "btn--pin-active" : "btn--subtle"}`}
              onClick={onTogglePinFeet}
              aria-pressed={areFeetPinned}
              title={
                areFeetPinned
                  ? "Unpin feet IK targets"
                  : "Pin feet to floor (1-drag crouch & weight shift)"
              }
            >
              <Pin size={13} />
              <span>{areFeetPinned ? "Feet Pinned" : "Pin Feet"}</span>
            </button>
          )}
        </div>

        {creatingKind && (
          <form className="topbar-create-popover" onSubmit={handleCreateSubmit}>
            <input
              type="text"
              className="studio-input studio-input--compact"
              placeholder={
                creatingKind === "pose" ? "Pose name..." : "Animation name..."
              }
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              autoFocus
            />
            <button
              type="submit"
              className="btn btn--sm btn--primary"
              disabled={!newFileName.trim() || submitting}
            >
              Create
            </button>
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              onClick={() => setCreatingKind(null)}
            >
              Cancel
            </button>
          </form>
        )}
      </div>

      <div className="topbar-section topbar-section--right">
        <div className="topbar-btn-group">
          <button
            type="button"
            className="icon-btn"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl/Cmd+Z)"
            aria-label="Undo"
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl/Cmd+Shift+Z)"
            aria-label="Redo"
          >
            <Redo2 size={15} />
          </button>
        </div>

        <button
          type="button"
          className={`btn btn--sm ${isDirty ? "btn--save-dirty" : "btn--subtle"}`}
          onClick={onSave}
          disabled={!isDirty}
          title={
            IS_STANDALONE
              ? isDirty
                ? `Save (Local / Download JSON): ${dirtySummary} (Ctrl/Cmd+S)`
                : "Standalone mode — edits stay in memory; Save downloads JSON (Ctrl/Cmd+S)"
              : isDirty
                ? `Save unsaved changes: ${dirtySummary} (Ctrl/Cmd+S)`
                : "All changes saved (Ctrl/Cmd+S)"
          }
        >
          <Save size={13} />
          <span>
            {IS_STANDALONE
              ? isDirty
                ? `Save (Download JSON)`
                : "Standalone"
              : isDirty
                ? `Save ${dirtySummary}`
                : "Saved"}
          </span>
          {isDirty && <span className="dirty-dot" aria-hidden="true" />}
        </button>

        <div className="export-dropdown-wrap" ref={exportWrapRef}>
          <button
            type="button"
            className={`btn btn--sm ${exportMenuOpen ? "btn--violet" : "btn--subtle"}`}
            onClick={() => setExportMenuOpen((v) => !v)}
            disabled={isExportBusy}
            aria-expanded={exportMenuOpen}
            aria-haspopup="menu"
            title={exportBusyLabel ?? "Export SVG, Spritesheet, GIF, HTML Player, or WebM"}
          >
            {isExportBusy ? (
              <Loader2 size={13} className="spin-icon" />
            ) : (
              <Download size={13} />
            )}
            <span>{exportBusyLabel ?? "Export"}</span>
            <ChevronDown size={12} />
          </button>
          {exportMenuEl}
        </div>
      </div>
    </header>
  );
}
