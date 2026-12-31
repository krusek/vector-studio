import { useEffect } from "react";
import { CanvasViewport } from "./editor/components/CanvasViewport";
import { InspectorPanel } from "./editor/components/InspectorPanel";
import { RigTreePanel } from "./editor/components/RigTreePanel";
import { StatusBanner } from "./editor/components/StatusBanner";
import { TimelinePanel } from "./editor/components/TimelinePanel";
import { TopBar } from "./editor/components/TopBar";
import { useStudioStore } from "./editor/state/useStudioStore";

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
        default:
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [store]);

  return (
    <div className="studio-shell">
      <TopBar
        characters={store.characters}
        activeCharacterId={store.activeCharacterId}
        activeCharacter={store.activeCharacter}
        mode={store.mode}
        activePosePath={store.activePosePath}
        activeAnimPath={store.activeAnimPath}
        isDirty={store.isDirty}
        dirtyFiles={store.dirtyFiles}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        onSelectCharacter={(id) => void store.selectCharacter(id)}
        onSetMode={store.setMode}
        onSelectPose={(path) => void store.selectPose(path)}
        onSelectAnimation={(path) => void store.selectAnimation(path)}
        onCreatePose={store.createPose}
        onCreateAnimation={store.createAnimation}
        onUndo={store.undo}
        onRedo={store.redo}
        onSave={() => void store.saveActive()}
        onExportSvg={store.exportCurrentSvg}
      />

      <StatusBanner
        validationError={store.validationError}
        brokenRigError={store.brokenRigError}
        conflict={store.conflict}
        warnings={store.warnings}
        onReloadFromDisk={() => void store.reloadFromDisk()}
        onKeepLocalEdits={store.keepLocalEdits}
        onDismissWarning={store.dismissWarning}
      />

      {store.loading ? (
        <main className="studio-loading">
          <span>Loading Vector Studio workspace...</span>
        </main>
      ) : store.loadError ? (
        <main className="studio-loading studio-loading--error">
          <span>{store.loadError}</span>
        </main>
      ) : (
        <div className="studio-main">
          <div className="studio-columns">
            <RigTreePanel
              rig={store.rig}
              mode={store.mode}
              selectedNodeId={store.selectedNodeId}
              onSelectNode={(id) => store.setSelectedNodeId(id)}
              onToggleVisibility={store.toggleVisibility}
              onGroupSelected={store.groupSelectedNode}
              onUngroupSelected={store.ungroupSelectedNode}
              onReorderSelected={store.reorderSelectedNode}
              onReparentSelected={(parentId) =>
                store.reparentSelectedNode(parentId)
              }
              onReparentNodeById={(nodeId, parentId) =>
                store.reparentNodeById(nodeId, parentId)
              }
            />

            <CanvasViewport
              rig={store.rig}
              evaluation={store.evaluation}
              mode={store.mode}
              tool={store.tool}
              showAllPivots={store.showAllPivots}
              selectedNodeId={store.selectedNodeId}
              viewport={store.viewport}
              onSetTool={store.setTool}
              onToggleShowAllPivots={store.toggleShowAllPivots}
              onSelectNode={store.setSelectedNodeId}
              onSetViewport={store.setViewport}
              onResetViewport={store.resetViewport}
              onPushUndoSnapshot={store.pushUndoSnapshot}
              onUpdateTransform={store.updateNodeTransform}
              onMovePivot={store.movePivot}
            />

            <InspectorPanel
              rig={store.rig}
              rigPath={store.rigPath}
              mode={store.mode}
              activePose={store.activePose}
              activePosePath={store.activePosePath}
              activeAnimation={store.activeAnimation}
              activeAnimPath={store.activeAnimPath}
              currentTime={store.currentTime}
              selectedNodeId={store.selectedNodeId}
              evaluation={store.evaluation}
              onRenameNode={store.renameNode}
              onToggleVisibility={store.toggleVisibility}
              onUpdateTransform={store.updateNodeTransform}
              onMovePivot={store.movePivot}
              onUpdateStyle={store.updateStyle}
              onUpsertKeyframe={store.upsertKeyframe}
            />
          </div>

          {store.mode === "animation" && (
            <TimelinePanel
              animation={store.activeAnimation}
              currentTime={store.currentTime}
              isPlaying={store.isPlaying}
              selectedNodeId={store.selectedNodeId}
              selectedKeyframe={store.selectedKeyframe}
              onSetCurrentTime={store.setCurrentTime}
              onSetIsPlaying={store.setIsPlaying}
              onTogglePlay={store.togglePlay}
              onStop={store.stopPlayback}
              onToggleLoop={store.toggleLoop}
              onSetDuration={store.setAnimationDuration}
              onSetFps={store.setAnimationFps}
              onSelectNode={(id) => store.setSelectedNodeId(id)}
              onSelectKeyframe={store.setSelectedKeyframe}
              onAddKeyframeForSelected={store.addKeyframeForSelectedNode}
              onPushUndoSnapshot={store.pushUndoSnapshot}
              onMoveKeyframeTime={store.moveKeyframeTime}
              onSetKeyframeEasing={store.setKeyframeEasing}
              onSetKeyframeValue={store.setKeyframeValue}
              onDeleteKeyframe={store.deleteKeyframe}
            />
          )}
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
