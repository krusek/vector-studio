import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Clapperboard,
  Layers,
  Maximize2,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
} from "lucide-react";
import { deleteAnchor, parseSvgPath, serializeSvgPath } from "./core/path";
import { findNodeById } from "./core/tree";
import { CanvasViewport } from "./editor/components/CanvasViewport";
import { InspectorPanel } from "./editor/components/InspectorPanel";
import { RigTreePanel } from "./editor/components/RigTreePanel";
import { StatusBanner, type ExportNotice } from "./editor/components/StatusBanner";
import { TimelinePanel } from "./editor/components/TimelinePanel";
import { TopBar, type AnimatedExportKind } from "./editor/components/TopBar";
import {
  exportAnimatedGifDownload,
  exportSpritesheetDownload,
  exportStandaloneHtmlDownload,
  exportWebmVideoDownload,
} from "./editor/exportClient";
import { useStudioStore } from "./editor/state/useStudioStore";

type MobileDrawerTab = "none" | "timeline" | "rig" | "inspector";

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mql = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    setMatches(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);

  return matches;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export function App() {
  const store = useStudioStore();
  const isMobile = useMediaQuery("(max-width: 900px)");
  const [mobileDrawer, setMobileDrawer] = useState<MobileDrawerTab>("none");
  const [exportBusyLabel, setExportBusyLabel] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<ExportNotice | null>(null);

  const currentTimeRef = useRef(store.currentTime);
  currentTimeRef.current = store.currentTime;

  const handleExportAnimated = async (kind: AnimatedExportKind) => {
    if (!store.rig || !store.activeAnimation) {
      setExportNotice({
        kind: "warning",
        message: "Open an animation in Animation mode to export animated formats.",
      });
      return;
    }

    setExportNotice(null);
    const charSlug = store.activeCharacterId ?? "character";
    const animSlug =
      store.activeAnimation.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "animation";
    const baseName = `${charSlug}-${animSlug}`;

    try {
      let result;
      if (kind === "spritesheet") {
        setExportBusyLabel("Spritesheet...");
        result = await exportSpritesheetDownload(
          store.rig,
          store.activeAnimation,
          {
            baseName,
            onProgress: (_f, label) => setExportBusyLabel(label),
          },
        );
      } else if (kind === "gif") {
        setExportBusyLabel("GIF...");
        result = await exportAnimatedGifDownload(
          store.rig,
          store.activeAnimation,
          {
            baseName,
            onProgress: (_f, label) => setExportBusyLabel(label),
          },
        );
      } else if (kind === "runtime") {
        setExportBusyLabel("HTML...");
        result = exportStandaloneHtmlDownload(
          store.rig,
          store.activeAnimation,
          { baseName },
        );
      } else {
        setExportBusyLabel("WebM...");
        result = await exportWebmVideoDownload(
          store.rig,
          store.activeAnimation,
          {
            baseName,
            onProgress: (_f, label) => setExportBusyLabel(label),
          },
        );
      }

      if (result.ok) {
        store.showToast(result.message);
      } else {
        setExportNotice({
          kind: result.unsupported ? "warning" : "error",
          message: result.message,
        });
      }
    } finally {
      setExportBusyLabel(null);
    }
  };

  // Close Timeline drawer if user switches out of Animation mode on mobile
  useEffect(() => {
    if (store.mode !== "animation" && mobileDrawer === "timeline") {
      setMobileDrawer("none");
    }
  }, [store.mode, mobileDrawer]);

  // Smooth requestAnimationFrame playback loop (active across desktop and mobile views)
  useEffect(() => {
    if (!store.isPlaying || !store.activeAnimation) return;
    let rafId = 0;
    let lastTs = performance.now();
    const anim = store.activeAnimation;

    const step = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const dur = anim.duration;
      let next = currentTimeRef.current + dt;
      if (next >= dur) {
        if (anim.loop) {
          next = dur > 0 ? next % dur : 0;
        } else {
          store.setCurrentTime(dur);
          store.setIsPlaying(false);
          return;
        }
      }
      store.setCurrentTime(next);
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [
    store.isPlaying,
    store.activeAnimation,
    store.setCurrentTime,
    store.setIsPlaying,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void store.saveActive();
        return;
      }

      if (mod && e.key.toLowerCase() === "z") {
        if (isTypingTarget(e.target)) return;
        e.preventDefault();
        if (e.shiftKey) {
          store.redo();
        } else {
          store.undo();
        }
        return;
      }

      if (mod && e.key.toLowerCase() === "y") {
        if (isTypingTarget(e.target)) return;
        e.preventDefault();
        store.redo();
        return;
      }

      if (isTypingTarget(e.target) || mod || e.altKey) {
        return;
      }

      if (e.code === "Space") {
        if (store.mode === "animation") {
          e.preventDefault();
          store.togglePlay();
        }
        return;
      }

      if (e.key === "Enter") {
        if (store.mode === "rig" && store.tool === "pen" && store.penDraft) {
          e.preventDefault();
          if (store.penDraft.anchors.length >= 2) {
            store.commitPenPath(false);
          } else {
            store.cancelPenDraft();
          }
        }
        return;
      }

      if (e.key === "Escape") {
        if (store.mode === "rig" && store.tool === "pen") {
          e.preventDefault();
          if (store.penDraft) {
            store.cancelPenDraft();
          } else {
            store.setTool("move");
          }
        } else if (store.mode === "rig" && store.tool === "edit-path") {
          e.preventDefault();
          store.setTool("move");
        }
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        if (
          store.mode === "rig" &&
          store.tool === "edit-path" &&
          store.pathSelection &&
          store.rig
        ) {
          const target = findNodeById(
            store.rig.root,
            store.pathSelection.nodeId,
          );
          if (
            target &&
            target.type === "shape" &&
            target.geometry.kind === "path"
          ) {
            e.preventDefault();
            const parsed = parseSvgPath(target.geometry.d);
            if (parsed.ok) {
              const next = deleteAnchor(
                parsed.path,
                store.pathSelection.subpathIndex,
                store.pathSelection.anchorIndex,
              );
              if (next !== parsed.path) {
                store.updateShapePathD(target.id, serializeSvgPath(next), true);
                store.setPathSelection(null);
              }
            }
          }
        }
        return;
      }

      switch (e.key.toLowerCase()) {
        case "v":
          store.setTool("move");
          break;
        case "r":
          store.setTool("rotate");
          break;
        case "s":
          store.setTool("scale");
          break;
        case "p":
          if (store.mode === "rig") {
            store.setTool("pivot");
          }
          break;
        case "a":
          if (store.mode === "rig") {
            store.setTool("edit-path");
          }
          break;
        case "n":
          if (store.mode === "rig") {
            store.setTool("pen");
          }
          break;
        case "o":
          if (store.mode === "animation") {
            e.preventDefault();
            store.toggleOnionSkin();
          }
          break;
        case "b":
          e.preventDefault();
          store.toggleShowBones();
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [store]);

  const toggleMobileDrawer = (tab: Exclude<MobileDrawerTab, "none">) => {
    setMobileDrawer((prev) => (prev === tab ? "none" : tab));
  };

  const rigTreeElement = (
    <RigTreePanel
      rig={store.rig}
      evaluation={store.evaluation}
      mode={store.mode}
      selectedNodeId={store.selectedNodeId}
      onSelectNode={(id) => store.setSelectedNodeId(id)}
      onToggleVisibility={store.toggleVisibility}
      onSetSlotVariant={store.setSlotVariant}
      onGroupSelected={store.groupSelectedNode}
      onUngroupSelected={store.ungroupSelectedNode}
      onReorderSelected={store.reorderSelectedNode}
      onReparentSelected={(parentId) => store.reparentSelectedNode(parentId)}
      onReparentNodeById={(nodeId, parentId) =>
        store.reparentNodeById(nodeId, parentId)
      }
      onAddPrimitiveShape={store.addPrimitiveShape}
      onDeleteNode={store.deleteNodeById}
    />
  );

  const canvasElement = (
    <CanvasViewport
      rig={store.rig}
      evaluation={store.evaluation}
      activeAnimation={store.activeAnimation}
      currentTime={store.currentTime}
      onionSkinEnabled={store.onionSkinEnabled}
      onionSkinOptions={store.onionSkinOptions}
      mode={store.mode}
      tool={store.tool}
      showAllPivots={store.showAllPivots}
      showBones={store.showBones}
      pinnedIkTargets={store.pinnedIkTargets}
      isEffectivelyTranslateLocked={store.isEffectivelyTranslateLocked}
      selectedNodeId={store.selectedNodeId}
      pathSelection={store.pathSelection}
      penDraft={store.penDraft}
      viewport={store.viewport}
      onSetTool={store.setTool}
      onToggleShowAllPivots={store.toggleShowAllPivots}
      onToggleShowBones={store.toggleShowBones}
      onApplyIkSolve={store.applyIkSolve}
      onShiftPinnedTargets={store.shiftPinnedTargets}
      onSelectNode={store.setSelectedNodeId}
      onSelectPathAnchor={store.setPathSelection}
      onSetPenDraft={store.setPenDraft}
      onSetViewport={store.setViewport}
      onResetViewport={store.resetViewport}
      onPushUndoSnapshot={store.pushUndoSnapshot}
      onUpdateTransform={store.updateNodeTransform}
      onMovePivot={store.movePivot}
      onUpdateShapePathD={store.updateShapePathD}
      onAddPrimitiveShape={store.addPrimitiveShape}
      onCommitPenPath={store.commitPenPath}
      onCancelPenDraft={store.cancelPenDraft}
      isMobile={isMobile}
      fitKey={store.activeCharacterId}
    />
  );

  const inspectorElement = (
    <InspectorPanel
      rig={store.rig}
      rigPath={store.rigPath}
      mode={store.mode}
      tool={store.tool}
      activePose={store.activePose}
      activePosePath={store.activePosePath}
      activeAnimation={store.activeAnimation}
      activeAnimPath={store.activeAnimPath}
      currentTime={store.currentTime}
      selectedNodeId={store.selectedNodeId}
      pathSelection={store.pathSelection}
      evaluation={store.evaluation}
      pinnedIkTargets={store.pinnedIkTargets}
      unlockedTranslateNodes={store.unlockedTranslateNodes}
      isEffectivelyTranslateLocked={store.isEffectivelyTranslateLocked}
      onSetTool={store.setTool}
      onSelectPathAnchor={store.setPathSelection}
      onRenameNode={store.renameNode}
      onToggleVisibility={store.toggleVisibility}
      onToggleNodeSlot={store.toggleNodeSlot}
      onSetSlotVariant={store.setSlotVariant}
      onClearPoseVariant={store.clearPoseVariant}
      onUpdateTransform={store.updateNodeTransform}
      onUpdateNodeClipBy={store.updateNodeClipBy}
      onSetRotationConstraint={store.setRotationConstraint}
      onSetNodeTranslateLock={store.setNodeTranslateLockAction}
      onToggleNodeTranslateUnlock={store.toggleNodeTranslateUnlock}
      onPinIkChain={store.pinIkChain}
      onUnpinIkChain={store.unpinIkChain}
      onSetPinKeepLevel={store.setPinKeepLevel}
      onUnpinAllIk={store.unpinAllIk}
      onSetNodeDeformer={store.setNodeDeformer}
      onAddRigIkChain={store.addRigIkChain}
      onToggleRigIkChain={store.toggleRigIkChain}
      onFlipRigIkChainBend={store.flipRigIkChainBend}
      onRemoveRigIkChain={store.removeRigIkChain}
      onMovePivot={store.movePivot}
      onUpdateStyle={store.updateStyle}
      onUpdateShapePathD={store.updateShapePathD}
      onConvertToPath={store.convertSelectedToPath}
      onUpsertKeyframe={store.upsertKeyframe}
      onUpsertVariantKeyframe={store.upsertVariantKeyframe}
    />
  );

  const timelineElement = (
    <TimelinePanel
      rig={store.rig}
      animation={store.activeAnimation}
      currentTime={store.currentTime}
      isPlaying={store.isPlaying}
      selectedNodeId={store.selectedNodeId}
      selectedKeyframe={store.selectedKeyframe}
      onionSkinEnabled={store.onionSkinEnabled}
      onionSkinOptions={store.onionSkinOptions}
      onToggleOnionSkin={store.toggleOnionSkin}
      onUpdateOnionSkinOptions={store.updateOnionSkinOptions}
      onSetCurrentTime={store.setCurrentTime}
      onSetIsPlaying={store.setIsPlaying}
      onTogglePlay={store.togglePlay}
      onStop={store.stopPlayback}
      onToggleLoop={store.toggleLoop}
      onSetDuration={store.setAnimationDuration}
      onSetFps={store.setAnimationFps}
      onSetStepHold={store.setAnimationStepHold}
      onBakeStepHold={store.bakeAnimationStepOnTwos}
      onBakeSpring={store.bakeSpringIntoAnimation}
      onSelectNode={(id) => store.setSelectedNodeId(id)}
      onSelectKeyframe={store.setSelectedKeyframe}
      onAddKeyframeForSelected={store.addKeyframeForSelectedNode}
      onPushUndoSnapshot={store.pushUndoSnapshot}
      onMoveKeyframeTime={store.moveKeyframeTime}
      onSetKeyframeEasing={store.setKeyframeEasing}
      onSetKeyframeValue={store.setKeyframeValue}
      onSetVariantKeyframeValue={store.setVariantKeyframeValue}
      onDeleteKeyframe={store.deleteKeyframe}
    />
  );

  return (
    <div className={`studio-shell ${isMobile ? "studio-shell--mobile" : ""}`}>
      <TopBar
        characters={store.characters}
        activeCharacterId={store.activeCharacterId}
        activeCharacter={store.activeCharacter}
        rig={store.rig}
        mode={store.mode}
        currentTime={store.currentTime}
        activePosePath={store.activePosePath}
        activeAnimPath={store.activeAnimPath}
        hasActivePose={Boolean(store.activePose)}
        hasActiveAnimation={Boolean(store.activeAnimation)}
        poseLibrary={store.poseLibrary}
        showBones={store.showBones}
        hasLegIkChains={store.legIkChains.length > 0}
        areFeetPinned={store.areFeetPinned}
        isDirty={store.isDirty}
        dirtyFiles={store.dirtyFiles}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        exportBusyLabel={exportBusyLabel}
        onSelectCharacter={(id) => void store.selectCharacter(id)}
        onSetMode={store.setMode}
        onSelectPose={(path) => void store.selectPose(path)}
        onSelectAnimation={(path) => void store.selectAnimation(path)}
        onCreatePose={store.createPose}
        onCreateAnimation={store.createAnimation}
        onApplyPoseAtPlayhead={store.applyPoseAtPlayhead}
        onSaveCurrentFrameAsPose={store.saveCurrentFrameAsPose}
        onMirrorActivePoseOrFrame={store.mirrorActivePoseOrFrame}
        onToggleShowBones={store.toggleShowBones}
        onTogglePinFeet={store.togglePinFeet}
        onUndo={store.undo}
        onRedo={store.redo}
        onSave={() => void store.saveActive()}
        onExportSvg={store.exportCurrentSvg}
        onExportAnimated={(kind) => void handleExportAnimated(kind)}
        isMobile={isMobile}
      />

      <StatusBanner
        validationError={store.validationError}
        brokenRigError={store.brokenRigError}
        conflict={store.conflict}
        warnings={store.warnings}
        exportNotice={exportNotice}
        onReloadFromDisk={() => void store.reloadFromDisk()}
        onKeepLocalEdits={store.keepLocalEdits}
        onDismissWarning={store.dismissWarning}
        onDismissExportNotice={() => setExportNotice(null)}
      />

      {store.loading ? (
        <main className="studio-loading">
          <span>Loading Vector Studio workspace...</span>
        </main>
      ) : store.loadError ? (
        <main className="studio-loading studio-loading--error">
          <span>{store.loadError}</span>
        </main>
      ) : isMobile ? (
        <div className="studio-main studio-main--mobile">
          <div className="mobile-canvas-wrap">{canvasElement}</div>

          {/* Compact playback & scrubber bar when full Timeline drawer is closed */}
          {store.mode === "animation" &&
            store.activeAnimation &&
            mobileDrawer !== "timeline" && (
              <div
                className="mobile-mini-transport"
                role="region"
                aria-label="Playback Controls"
              >
                <button
                  type="button"
                  className={`icon-btn icon-btn--sm ${store.isPlaying ? "is-active-violet" : ""}`}
                  onClick={store.togglePlay}
                  aria-label={store.isPlaying ? "Pause" : "Play"}
                  title={store.isPlaying ? "Pause" : "Play"}
                >
                  {store.isPlaying ? <Pause size={15} /> : <Play size={15} />}
                </button>
                <button
                  type="button"
                  className="icon-btn icon-btn--sm"
                  onClick={store.stopPlayback}
                  aria-label="Stop"
                  title="Stop and rewind"
                >
                  <Square size={13} />
                </button>
                <button
                  type="button"
                  className={`icon-btn icon-btn--sm ${store.onionSkinEnabled ? "is-active-onion" : ""}`}
                  onClick={store.toggleOnionSkin}
                  aria-pressed={store.onionSkinEnabled}
                  aria-label="Toggle Onion Skinning"
                  title="Toggle Onion Skinning (O)"
                >
                  <Layers size={13} />
                </button>
                <input
                  type="range"
                  className="mobile-scrubber"
                  min={0}
                  max={Math.max(0.01, store.activeAnimation.duration)}
                  step={0.01}
                  value={Math.min(
                    store.activeAnimation.duration,
                    store.currentTime,
                  )}
                  onChange={(e) => {
                    store.setIsPlaying(false);
                    store.setCurrentTime(Number(e.target.value));
                  }}
                  aria-label="Scrub animation timeline"
                />
                <span className="mobile-mini-timecode">
                  {store.currentTime.toFixed(2)}s /{" "}
                  {store.activeAnimation.duration.toFixed(2)}s
                </span>
              </div>
            )}

          {/* Collapsible Bottom Drawer */}
          {mobileDrawer !== "none" && (
            <div
              className="mobile-drawer"
              role="region"
              aria-label={
                mobileDrawer === "timeline"
                  ? "Timeline Drawer"
                  : mobileDrawer === "rig"
                    ? "Rig Tree Drawer"
                    : "Inspector Drawer"
              }
            >
              {mobileDrawer === "timeline" && timelineElement}
              {mobileDrawer === "rig" && rigTreeElement}
              {mobileDrawer === "inspector" && inspectorElement}
            </div>
          )}

          {/* Bottom Navigation Tab Bar */}
          <nav className="mobile-tabbar" aria-label="Studio Panels">
            <button
              type="button"
              className={`mobile-tab ${mobileDrawer === "none" ? "is-active" : ""}`}
              onClick={() => setMobileDrawer("none")}
              aria-pressed={mobileDrawer === "none"}
            >
              {mobileDrawer === "none" ? (
                <Maximize2 size={15} />
              ) : (
                <ChevronDown size={15} />
              )}
              <span>{mobileDrawer === "none" ? "Canvas" : "Hide"}</span>
            </button>

            {store.mode === "animation" && (
              <button
                type="button"
                className={`mobile-tab mobile-tab--anim ${mobileDrawer === "timeline" ? "is-active" : ""}`}
                onClick={() => toggleMobileDrawer("timeline")}
                aria-pressed={mobileDrawer === "timeline"}
              >
                <Clapperboard size={15} />
                <span>Timeline</span>
              </button>
            )}

            <button
              type="button"
              className={`mobile-tab ${mobileDrawer === "rig" ? "is-active" : ""}`}
              onClick={() => toggleMobileDrawer("rig")}
              aria-pressed={mobileDrawer === "rig"}
            >
              <Layers size={15} />
              <span>Rig Tree</span>
            </button>

            <button
              type="button"
              className={`mobile-tab ${mobileDrawer === "inspector" ? "is-active" : ""}`}
              onClick={() => toggleMobileDrawer("inspector")}
              aria-pressed={mobileDrawer === "inspector"}
            >
              <SlidersHorizontal size={15} />
              <span>Inspector</span>
            </button>
          </nav>
        </div>
      ) : (
        <div className="studio-main">
          <div className="studio-columns">
            {rigTreeElement}
            {canvasElement}
            {inspectorElement}
          </div>

          {store.mode === "animation" && timelineElement}
        </div>
      )}

      {store.toastMessage && (
        <div className="studio-toast" role="status" aria-live="polite">
          {store.toastMessage}
        </div>
      )}
    </div>
  );
}
