import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  FlipHorizontal2,
  FolderOpen,
  Sparkles,
  X,
} from "lucide-react";
import { exportFrameToSvg } from "../../core/svgExport";
import type { PoseDocument, RigDocument } from "../../core/types";
import type { EditorMode, PoseLibraryItem } from "../state/useStudioStore";

export interface PoseLibraryPopoverProps {
  rig: RigDocument | null;
  mode: EditorMode;
  currentTime: number;
  hasActiveAnimation: boolean;
  hasActivePose: boolean;
  activePosePath: string | null;
  poseLibrary: PoseLibraryItem[];
  onApplyPoseAtPlayhead: (pose: PoseDocument) => boolean;
  onOpenPose: (path: string) => void;
  onSaveCurrentFrameAsPose: (name: string) => Promise<boolean>;
  onMirrorActivePoseOrFrame: () => boolean;
  onClose: () => void;
  placement?: "topbar" | "timeline";
}

function fileBasename(p: string): string {
  const parts = p.split("/");
  return parts[parts.length - 1] ?? p;
}

export function PoseLibraryPopover({
  rig,
  mode,
  currentTime,
  hasActiveAnimation,
  hasActivePose,
  activePosePath,
  poseLibrary,
  onApplyPoseAtPlayhead,
  onOpenPose,
  onSaveCurrentFrameAsPose,
  onMirrorActivePoseOrFrame,
  onClose,
  placement = "topbar",
}: PoseLibraryPopoverProps) {
  const [poseName, setPoseName] = useState("");
  const [saving, setSaving] = useState(false);

  const thumbnails = useMemo(() => {
    if (!rig) return new Map<string, string>();
    const map = new Map<string, string>();
    poseLibrary.forEach((item, idx) => {
      if (!item.pose) return;
      try {
        const svg = exportFrameToSvg(rig, {
          pose: item.pose,
          idPrefix: `pose-thumb-${idx}-`,
          background: "transparent",
        });
        map.set(item.path, svg);
      } catch {
        // Ignore preview error on malformed pose
      }
    });
    return map;
  }, [rig, poseLibrary]);

  const canMirror =
    (mode === "pose" && hasActivePose) ||
    (mode === "animation" && hasActiveAnimation);

  const mirrorTooltip =
    mode === "rig"
      ? "Mirror L↔R is available in Pose and Animation modes (never modifies base rig)"
      : mode === "pose"
        ? "Mirror active pose left↔right"
        : `Mirror current frame @ ${currentTime.toFixed(2)}s left↔right`;

  const handleSaveSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!poseName.trim() || saving) return;
    setSaving(true);
    const ok = await onSaveCurrentFrameAsPose(poseName.trim());
    setSaving(false);
    if (ok) {
      setPoseName("");
    }
  };

  return (
    <div
      className={`pose-library-popover pose-library-popover--${placement}`}
      role="dialog"
      aria-label="Pose Library"
    >
      <div className="pose-library-popover__header">
        <div className="pose-library-popover__title">
          <Sparkles size={13} />
          <span>Pose Library</span>
          <span className="pose-library-popover__count">
            {poseLibrary.length}
          </span>
        </div>

        <div className="pose-library-popover__header-actions">
          <button
            type="button"
            className="btn btn--xs btn--subtle pose-mirror-btn"
            onClick={() => onMirrorActivePoseOrFrame()}
            disabled={!canMirror}
            title={mirrorTooltip}
          >
            <FlipHorizontal2 size={12} />
            <span>Mirror L↔R</span>
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--xs"
            onClick={onClose}
            aria-label="Close Pose Library"
            title="Close"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Inline Save Frame as Pose form (Animation mode) */}
      {mode === "animation" && hasActiveAnimation && (
        <form
          className="pose-library-save-form"
          onSubmit={handleSaveSubmit}
          aria-label="Save current frame as pose"
        >
          <input
            type="text"
            className="studio-input studio-input--xs pose-library-save-form__input"
            placeholder={`Save frame @ ${currentTime.toFixed(2)}s as pose...`}
            value={poseName}
            onChange={(e) => setPoseName(e.target.value)}
            aria-label="New pose name"
          />
          <button
            type="submit"
            className="btn btn--xs btn--violet"
            disabled={!poseName.trim() || saving}
            title={`Capture frame @ ${currentTime.toFixed(2)}s as a reusable .pose.json`}
          >
            <BookmarkPlus size={12} />
            <span>{saving ? "Saving..." : "Save Pose"}</span>
          </button>
        </form>
      )}

      {/* Pose Grid */}
      <div className="pose-library-grid">
        {poseLibrary.length === 0 ? (
          <div className="pose-library-empty">
            No saved poses for this character yet.
            {mode === "animation"
              ? " Capture the current frame above to create one."
              : " Create a pose from the top bar."}
          </div>
        ) : (
          poseLibrary.map((item) => {
            const thumbSvg = thumbnails.get(item.path);
            const isCurrentPose =
              mode === "pose" && activePosePath === item.path;
            return (
              <div
                key={item.path}
                className={`pose-library-card ${isCurrentPose ? "is-active" : ""}`}
              >
                <div className="pose-library-card__thumb">
                  {thumbSvg ? (
                    <div
                      className="pose-thumb-frame"
                      dangerouslySetInnerHTML={{ __html: thumbSvg }}
                    />
                  ) : (
                    <div className="pose-thumb-error" title={item.error}>
                      <AlertTriangle size={16} />
                      <span>Invalid</span>
                    </div>
                  )}
                </div>

                <div className="pose-library-card__meta">
                  <span className="pose-library-card__name" title={item.name}>
                    {item.name}
                  </span>
                  <span
                    className="pose-library-card__file"
                    title={item.path}
                  >
                    {fileBasename(item.path)}
                  </span>
                </div>

                <div className="pose-library-card__actions">
                  {mode === "animation" && (
                    <button
                      type="button"
                      className="btn btn--xs btn--violet pose-card-btn"
                      disabled={!item.pose || !hasActiveAnimation}
                      onClick={() => {
                        if (item.pose) {
                          onApplyPoseAtPlayhead(item.pose);
                        }
                      }}
                      title={`Stamp "${item.name}" keyframes at ${currentTime.toFixed(2)}s`}
                    >
                      <span>Apply</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--xs btn--subtle pose-card-btn"
                    onClick={() => {
                      onOpenPose(item.path);
                      onClose();
                    }}
                    title={`Open ${fileBasename(item.path)} in Pose mode`}
                  >
                    <FolderOpen size={11} />
                    <span>Open</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
