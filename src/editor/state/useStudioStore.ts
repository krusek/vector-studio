import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bakeStepOnTwos, isValidEasing } from "../../core/easing";
import { evaluateScene } from "../../core/evaluate";
import {
  bakeSpringFollowThrough,
  type SpringFollowThroughOptions,
} from "../../core/spring";
import {
  clampRotationToConstraint,
  getNodeWorldAngle,
  isLegIkChain,
  isNodeTranslateLocked,
  solvePinnedIkAfterParentMove,
  solveTwoBoneIk,
  type PinnedIkTarget,
} from "../../core/ik";
import {
  IDENTITY_MATRIX,
  applyMatrixToPoint,
  invertMatrix,
} from "../../core/math";
import {
  computePathBounds,
  primitiveToPathGeometry,
  serializeSvgPath,
  type BezierAnchor,
  type BezierSubpath,
} from "../../core/path";
import {
  DEFAULT_ONION_SKIN_CONFIG,
  resolveOnionSkinConfig,
  type OnionSkinConfig,
} from "../../core/onionSkin";
import {
  applyPoseToAnimation,
  capturePoseFromFrame,
  mirrorAnimationFrame,
  mirrorPoseDocument,
} from "../../core/pose";
import {
  parseAnimationJson,
  parsePoseJson,
  parseRigJson,
} from "../../core/schema";
import {
  pruneAnimationDocument,
  prunePoseDocument,
  serializeDocument,
} from "../../core/serialize";
import { exportFrameToSvg } from "../../core/svgExport";
import {
  addIkChain,
  addNode,
  createDefaultShapeNode,
  deleteNode,
  findNodeById,
  findParentOf,
  flipIkChainBend,
  generateUniqueId,
  groupNodes,
  isDescendant,
  moveNodePivot,
  removeIkChain,
  reorderNode,
  reparentNode,
  sanitizeIkChains,
  setActiveVariant,
  setGroupSlot,
  setNodeClipBy,
  setNodeRotationConstraint,
  setNodeTranslateLock,
  setShapeDeformer,
  toggleIkChain,
  ungroupNode,
  updateNode,
  type ShapeKind,
} from "../../core/tree";
import type {
  AnimationDocument,
  AnimationProperty,
  CurveDeformer,
  EasingType,
  EvaluationResult,
  EvaluationWarning,
  GroupNode,
  IkChain,
  PartialTransform2D,
  Point2D,
  PoseDocument,
  PoseNodeOverride,
  RigDocument,
  RotationConstraint,
  Style,
  Transform2D,
  TransformProperty,
  ValidationIssue,
} from "../../core/types";
import {
  createFile,
  listCharacters,
  readFile,
  subscribeFileEvents,
  writeFile,
  type CharacterSummary,
  type FileChangedEvent,
} from "../api";

export type EditorMode = "rig" | "pose" | "animation";
export type CanvasTool =
  | "move"
  | "rotate"
  | "scale"
  | "pivot"
  | "edit-path"
  | "pen";

/**
 * Transient UI-only selection while `tool === "edit-path"` (never persisted to disk).
 */
export interface PathEditSelection {
  nodeId: string;
  subpathIndex: number;
  anchorIndex: number;
}

/**
 * Transient UI-only draft state while `tool === "pen"` (never persisted to disk).
 */
export interface PenDraftState {
  parentGroupId: string;
  anchors: BezierAnchor[];
  previewPoint: Point2D | null;
  hoveringStart: boolean;
}

export interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
}

export interface ValidationErrorBanner {
  filePath: string;
  issues: ValidationIssue[];
}

export interface BrokenRigError {
  filePath: string;
  rigRef: string;
  message: string;
}

export interface ExternalConflict {
  filePath: string;
  kind: "rig" | "pose" | "animation";
}

export interface SelectedKeyframe {
  nodeId: string;
  property: AnimationProperty;
  time: number;
}

export interface BakeSpringActionResult {
  ok: boolean;
  keyframeCount: number;
  peakDeflectionDeg: number;
  noMotion: boolean;
  error?: string;
}

export interface PoseLibraryItem {
  /** Workspace-relative path, e.g. "monkeysee/poses/wave.pose.json". */
  path: string;
  /** Display name from `pose.name` (falls back to filename stem if invalid). */
  name: string;
  /** Parsed PoseDocument when valid, or null if file failed validation. */
  pose: PoseDocument | null;
  /** Validation or read error message if `pose === null`. */
  error?: string;
}

export function getWarningKey(w: EvaluationWarning): string {
  return `${w.code}:${w.source}:${w.nodeId}:${w.variantId ?? ""}:${w.clipTargetId ?? ""}:${w.deformerBoneId ?? ""}`;
}

function withSanitizedIkChains(
  rigDoc: RigDocument,
  nextRoot: GroupNode,
): RigDocument {
  const nextChains = sanitizeIkChains(nextRoot, rigDoc.ikChains);
  if (nextChains && nextChains.length > 0) {
    return { ...rigDoc, root: nextRoot, ikChains: nextChains };
  }
  const { ikChains: _removed, ...rest } = rigDoc;
  return { ...rest, root: nextRoot };
}

interface HistorySnapshot {
  rig: RigDocument | null;
  activePose: PoseDocument | null;
  activeAnimation: AnimationDocument | null;
  rigDirty: boolean;
  poseDirty: boolean;
  animDirty: boolean;
  selectedNodeId: string | null;
}

const MAX_HISTORY = 100;
const TIME_EPSILON = 0.0005;

function roundTime(t: number): number {
  return Math.max(0, Number(t.toFixed(4)));
}

function roundNumber(n: number, decimals = 3): number {
  const v = Number(n.toFixed(decimals));
  return Object.is(v, -0) ? 0 : v;
}

function slugifyFileName(name: string, fallback: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || fallback;
}

/**
 * Resolves a POSIX relative path like "../rig.vstudio.json" against a document path
 * like "starter-mascot/animations/wave.anim.json".
 * Returns null if the resolved path escapes above the characters root.
 */
function resolveRelativePath(fromFile: string, relRef: string): string | null {
  if (!relRef || relRef.startsWith("/")) {
    return null;
  }
  const baseParts = fromFile.split("/").slice(0, -1);
  const refParts = relRef.replace(/\\/g, "/").split("/");
  const stack = [...baseParts];

  for (const part of refParts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length === 0) {
        return null;
      }
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join("/");
}

function upsertTrackKeyframe(
  anim: AnimationDocument,
  nodeId: string,
  property: TransformProperty,
  rawTime: number,
  rawValue: number,
  easing?: EasingType,
): AnimationDocument {
  const time = roundTime(Math.min(anim.duration, Math.max(0, rawTime)));
  const value =
    property === "opacity"
      ? Math.max(0, Math.min(1, roundNumber(rawValue, 4)))
      : roundNumber(rawValue, 3);
  const defaultEasing: EasingType =
    property === "zIndex" ? "step" : "easeInOut";

  const trackIndex = anim.tracks.findIndex(
    (tr) => tr.nodeId === nodeId && tr.property === property,
  );

  if (trackIndex === -1) {
    return {
      ...anim,
      tracks: [
        ...anim.tracks,
        {
          nodeId,
          property,
          keyframes: [{ time, value, easing: easing ?? defaultEasing }],
        },
      ],
    };
  }

  const targetTrack = anim.tracks[trackIndex];
  if (targetTrack.property === "variant") {
    return anim;
  }
  const existingIdx = targetTrack.keyframes.findIndex(
    (kf) => Math.abs(kf.time - time) <= TIME_EPSILON,
  );

  let nextKeyframes;
  if (existingIdx !== -1) {
    nextKeyframes = targetTrack.keyframes.map((kf, idx) =>
      idx === existingIdx
        ? {
            ...kf,
            time,
            value,
            easing: easing ?? kf.easing ?? defaultEasing,
          }
        : kf,
    );
  } else {
    nextKeyframes = [
      ...targetTrack.keyframes,
      { time, value, easing: easing ?? defaultEasing },
    ].sort((a, b) => a.time - b.time);
  }

  const nextTracks = anim.tracks.map((tr, idx) =>
    idx === trackIndex && tr.property !== "variant"
      ? { ...tr, keyframes: nextKeyframes }
      : tr,
  );

  return {
    ...anim,
    tracks: nextTracks,
  };
}

function upsertVariantTrackKeyframe(
  anim: AnimationDocument,
  nodeId: string,
  rawTime: number,
  variantId: string,
): AnimationDocument {
  const time = roundTime(Math.min(anim.duration, Math.max(0, rawTime)));
  const trackIndex = anim.tracks.findIndex(
    (tr) => tr.nodeId === nodeId && tr.property === "variant",
  );

  if (trackIndex === -1) {
    return {
      ...anim,
      tracks: [
        ...anim.tracks,
        {
          nodeId,
          property: "variant",
          keyframes: [{ time, value: variantId }],
        },
      ],
    };
  }

  const targetTrack = anim.tracks[trackIndex];
  if (targetTrack.property !== "variant") {
    return anim;
  }

  const existingIdx = targetTrack.keyframes.findIndex(
    (kf) => Math.abs(kf.time - time) <= TIME_EPSILON,
  );

  const nextKeyframes =
    existingIdx !== -1
      ? targetTrack.keyframes.map((kf, idx) => {
          if (idx !== existingIdx) return kf;
          const { easing: _ignored, ...rest } = kf;
          return { ...rest, time, value: variantId };
        })
      : [...targetTrack.keyframes, { time, value: variantId }].sort(
          (a, b) => a.time - b.time,
        );

  const nextTracks = anim.tracks.map((tr, idx) =>
    idx === trackIndex && tr.property === "variant"
      ? { ...tr, keyframes: nextKeyframes }
      : tr,
  );

  return {
    ...anim,
    tracks: nextTracks,
  };
}

export function useStudioStore() {
  const [characters, setCharacters] = useState<CharacterSummary[]>([]);
  const [activeCharacterId, setActiveCharacterId] = useState<string | null>(
    null,
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setModeState] = useState<EditorMode>("animation");
  const [tool, setToolState] = useState<CanvasTool>("rotate");
  const [showAllPivots, setShowAllPivots] = useState<boolean>(false);
  const [showBones, setShowBones] = useState<boolean>(false);

  const [rigPath, setRigPath] = useState<string | null>(null);
  const [rig, setRig] = useState<RigDocument | null>(null);
  const [rigDirty, setRigDirty] = useState<boolean>(false);

  const [activePosePath, setActivePosePath] = useState<string | null>(null);
  const [activePose, setActivePose] = useState<PoseDocument | null>(null);
  const [poseDirty, setPoseDirty] = useState<boolean>(false);

  const [activeAnimPath, setActiveAnimPath] = useState<string | null>(null);
  const [activeAnimation, setActiveAnimation] =
    useState<AnimationDocument | null>(null);
  const [animDirty, setAnimDirty] = useState<boolean>(false);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedKeyframe, setSelectedKeyframe] =
    useState<SelectedKeyframe | null>(null);
  const [pathSelection, setPathSelection] =
    useState<PathEditSelection | null>(null);
  const [penDraft, setPenDraft] = useState<PenDraftState | null>(null);

  const [currentTime, setCurrentTimeState] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  // Transient viewport-only onion-skin settings (never persisted to project JSON)
  const [onionSkinEnabled, setOnionSkinEnabled] = useState<boolean>(false);
  const [onionSkinOptions, setOnionSkinOptions] = useState<OnionSkinConfig>(
    () => ({ ...DEFAULT_ONION_SKIN_CONFIG }),
  );

  // Transient Pose/Animation pinned IK targets & session-only translate unlocks (never serialized)
  const [pinnedIkTargets, setPinnedIkTargets] = useState<
    Record<string, PinnedIkTarget>
  >({});
  const [unlockedTranslateNodes, setUnlockedTranslateNodes] = useState<
    Set<string>
  >(() => new Set());

  // Preloaded/cached Pose Library entries for the active character
  const [poseLibrary, setPoseLibrary] = useState<PoseLibraryItem[]>([]);
  const poseLibraryReqIdRef = useRef<number>(0);

  const [viewport, setViewport] = useState<ViewportState>({
    panX: 0,
    panY: 0,
    zoom: 1,
  });

  const [validationError, setValidationError] =
    useState<ValidationErrorBanner | null>(null);
  const [brokenRigError, setBrokenRigError] = useState<BrokenRigError | null>(
    null,
  );
  const [conflict, setConflict] = useState<ExternalConflict | null>(null);
  const [dismissedWarnings, setDismissedWarnings] = useState<Set<string>>(
    () => new Set(),
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);

  const lastSavedHashesRef = useRef<Map<string, string>>(new Map());
  const toastTimerRef = useRef<number | null>(null);

  // Clear path anchor selection whenever the selected node changes
  useEffect(() => {
    setPathSelection((curr) =>
      curr && curr.nodeId !== selectedNodeId ? null : curr,
    );
  }, [selectedNodeId]);

  // Prune stale or disabled IK chain pins whenever the rig updates (e.g. hot-reload)
  useEffect(() => {
    if (!rig) {
      setPinnedIkTargets((prev) =>
        Object.keys(prev).length === 0 ? prev : {},
      );
      return;
    }
    const enabledIds = new Set(
      (rig.ikChains ?? [])
        .filter((c) => c.enabled !== false)
        .map((c) => c.id),
    );
    setPinnedIkTargets((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next: Record<string, PinnedIkTarget> = {};
      for (const k of keys) {
        if (enabledIds.has(k)) {
          next[k] = prev[k];
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [rig]);

  // Refs for latest state inside SSE handler and callbacks
  const stateRef = useRef({
    rig,
    rigPath,
    rigDirty,
    activePose,
    activePosePath,
    poseDirty,
    activeAnimation,
    activeAnimPath,
    animDirty,
    selectedNodeId,
    mode,
    tool,
    pathSelection,
    penDraft,
    currentTime,
    activeCharacterId,
    characters,
    pinnedIkTargets,
    unlockedTranslateNodes,
  });

  stateRef.current = {
    rig,
    rigPath,
    rigDirty,
    activePose,
    activePosePath,
    poseDirty,
    activeAnimation,
    activeAnimPath,
    animDirty,
    selectedNodeId,
    mode,
    tool,
    pathSelection,
    penDraft,
    currentTime,
    activeCharacterId,
    characters,
    pinnedIkTargets,
    unlockedTranslateNodes,
  };

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  const captureSnapshot = useCallback((): HistorySnapshot => {
    const s = stateRef.current;
    return {
      rig: s.rig,
      activePose: s.activePose,
      activeAnimation: s.activeAnimation,
      rigDirty: s.rigDirty,
      poseDirty: s.poseDirty,
      animDirty: s.animDirty,
      selectedNodeId: s.selectedNodeId,
    };
  }, []);

  const pushUndoSnapshot = useCallback(() => {
    const snap = captureSnapshot();
    setUndoStack((prev) => {
      const next = [...prev, snap];
      return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
    });
    setRedoStack([]);
  }, [captureSnapshot]);

  const undo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      const currentSnap = captureSnapshot();
      setRedoStack((rPrev) => [...rPrev, currentSnap]);
      setRig(last.rig);
      setActivePose(last.activePose);
      setActiveAnimation(last.activeAnimation);
      setRigDirty(last.rigDirty);
      setPoseDirty(last.poseDirty);
      setAnimDirty(last.animDirty);
      setSelectedNodeId(last.selectedNodeId);
      setPenDraft(null);
      return prev.slice(0, -1);
    });
  }, [captureSnapshot]);

  const redo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const nextSnap = prev[prev.length - 1];
      const currentSnap = captureSnapshot();
      setUndoStack((uPrev) => [...uPrev, currentSnap]);
      setRig(nextSnap.rig);
      setActivePose(nextSnap.activePose);
      setActiveAnimation(nextSnap.activeAnimation);
      setRigDirty(nextSnap.rigDirty);
      setPoseDirty(nextSnap.poseDirty);
      setAnimDirty(nextSnap.animDirty);
      setSelectedNodeId(nextSnap.selectedNodeId);
      setPenDraft(null);
      return prev.slice(0, -1);
    });
  }, [captureSnapshot]);

  const validateRigReference = useCallback(
    async (docPath: string, rigRef: string, expectedRigPath: string | null) => {
      const resolved = resolveRelativePath(docPath, rigRef);
      if (!resolved) {
        setBrokenRigError({
          filePath: docPath,
          rigRef,
          message: `Broken rig reference "${rigRef}" in ${docPath}: path resolves outside the characters directory.`,
        });
        return;
      }
      if (expectedRigPath && resolved === expectedRigPath) {
        setBrokenRigError(null);
        return;
      }
      try {
        await readFile(resolved);
        setBrokenRigError(null);
      } catch {
        setBrokenRigError({
          filePath: docPath,
          rigRef,
          message: `Broken rig reference "${rigRef}" in ${docPath}: target "${resolved}" was not found on disk.`,
        });
      }
    },
    [],
  );

  const loadRigFile = useCallback(async (path: string): Promise<RigDocument | null> => {
    try {
      const res = await readFile(path);
      lastSavedHashesRef.current.set(path, res.hash);
      const parsed = parseRigJson(res.content);
      if (!parsed.ok) {
        setValidationError({ filePath: path, issues: parsed.errors });
        return null;
      }
      setValidationError((curr) => (curr?.filePath === path ? null : curr));
      setRigPath(path);
      setRig(parsed.data);
      setRigDirty(false);
      return parsed.data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setValidationError({
        filePath: path,
        issues: [{ path: "(file)", message: msg }],
      });
      return null;
    }
  }, []);

  const loadPoseFile = useCallback(
    async (path: string, expectedRigPath?: string | null): Promise<PoseDocument | null> => {
      try {
        const res = await readFile(path);
        lastSavedHashesRef.current.set(path, res.hash);
        const parsed = parsePoseJson(res.content);
        if (!parsed.ok) {
          setValidationError({ filePath: path, issues: parsed.errors });
          return null;
        }
        setValidationError((curr) => (curr?.filePath === path ? null : curr));
        setActivePosePath(path);
        setActivePose(parsed.data);
        setPoseDirty(false);
        setDismissedWarnings(new Set());
        await validateRigReference(
          path,
          parsed.data.rig,
          expectedRigPath ?? stateRef.current.rigPath,
        );
        return parsed.data;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setValidationError({
          filePath: path,
          issues: [{ path: "(file)", message: msg }],
        });
        return null;
      }
    },
    [validateRigReference],
  );

  const loadAnimationFile = useCallback(
    async (
      path: string,
      expectedRigPath?: string | null,
    ): Promise<AnimationDocument | null> => {
      try {
        const res = await readFile(path);
        lastSavedHashesRef.current.set(path, res.hash);
        const parsed = parseAnimationJson(res.content);
        if (!parsed.ok) {
          setValidationError({ filePath: path, issues: parsed.errors });
          return null;
        }
        setValidationError((curr) => (curr?.filePath === path ? null : curr));
        setActiveAnimPath(path);
        setActiveAnimation(parsed.data);
        setAnimDirty(false);
        setCurrentTimeState(0);
        setIsPlaying(false);
        setSelectedKeyframe(null);
        setDismissedWarnings(new Set());
        await validateRigReference(
          path,
          parsed.data.rig,
          expectedRigPath ?? stateRef.current.rigPath,
        );
        return parsed.data;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setValidationError({
          filePath: path,
          issues: [{ path: "(file)", message: msg }],
        });
        return null;
      }
    },
    [validateRigReference],
  );

  const refreshPoseLibrary = useCallback(async (posePaths: string[]) => {
    const reqId = (poseLibraryReqIdRef.current += 1);
    if (posePaths.length === 0) {
      setPoseLibrary([]);
      return;
    }
    const items = await Promise.all(
      posePaths.map(async (path): Promise<PoseLibraryItem> => {
        const fileName = path.split("/").pop() ?? path;
        const fallbackName = fileName.replace(/\.pose\.json$/i, "");
        try {
          const res = await readFile(path);
          const parsed = parsePoseJson(res.content);
          if (!parsed.ok) {
            return {
              path,
              name: fallbackName,
              pose: null,
              error: parsed.errors[0]?.message ?? "Invalid pose JSON",
            };
          }
          return {
            path,
            name: parsed.data.name || fallbackName,
            pose: parsed.data,
          };
        } catch (err) {
          return {
            path,
            name: fallbackName,
            pose: null,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }),
    );
    if (poseLibraryReqIdRef.current === reqId) {
      setPoseLibrary(items);
    }
  }, []);

  const openCharacter = useCallback(
    async (charSummary: CharacterSummary) => {
      setActiveCharacterId(charSummary.id);
      setUndoStack([]);
      setRedoStack([]);
      setConflict(null);
      setBrokenRigError(null);
      setValidationError(null);
      setDismissedWarnings(new Set());
      setIsPlaying(false);
      setSelectedKeyframe(null);
      setPathSelection(null);
      setPenDraft(null);
      setPinnedIkTargets({});
      setUnlockedTranslateNodes(new Set());
      setActivePose(null);
      setActivePosePath(null);
      setPoseDirty(false);
      setActiveAnimation(null);
      setActiveAnimPath(null);
      setAnimDirty(false);
      setPoseLibrary([]);

      const loadedRig = await loadRigFile(charSummary.rigPath);
      if (loadedRig) {
        const firstChild = loadedRig.root.children[0];
        setSelectedNodeId(firstChild ? firstChild.id : loadedRig.root.id);
      } else {
        setSelectedNodeId(null);
      }

      // Preload character pose library in background
      void refreshPoseLibrary(charSummary.poses);

      // Default to animation mode with wave.anim.json if available
      const preferredAnim =
        charSummary.animations.find((p) => p.endsWith("/wave.anim.json")) ??
        charSummary.animations[0] ??
        null;

      const preferredPose =
        charSummary.poses.find((p) => p.endsWith("/wave-high.pose.json")) ??
        charSummary.poses[0] ??
        null;

      if (preferredPose) {
        await loadPoseFile(preferredPose, charSummary.rigPath);
      }

      if (preferredAnim) {
        await loadAnimationFile(preferredAnim, charSummary.rigPath);
        setModeState("animation");
        setToolState("rotate");
      } else if (preferredPose) {
        setModeState("pose");
        setToolState("rotate");
      } else {
        setModeState("rig");
        setToolState("move");
      }
    },
    [loadAnimationFile, loadPoseFile, loadRigFile, refreshPoseLibrary],
  );

  // Initial character discovery & auto-load starter-mascot
  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      setLoadError(null);
      try {
        const list = await listCharacters();
        if (cancelled) return;
        setCharacters(list);
        if (list.length === 0) {
          setLoadError("No characters found in characters/ directory.");
          setLoading(false);
          return;
        }
        const starter =
          list.find((c) => c.id === "starter-mascot") ?? list[0];
        await openCharacter(starter);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Failed to load characters.",
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [openCharacter]);

  // SSE hot-reload subscription
  useEffect(() => {
    const unsubscribe = subscribeFileEvents((ev: FileChangedEvent) => {
      const s = stateRef.current;

      // Ignore self-writes with matching hash
      if (ev.hash && lastSavedHashesRef.current.get(ev.path) === ev.hash) {
        return;
      }

      // Refresh character directory listing on structural file changes
      if (
        ev.path.endsWith(".pose.json") ||
        ev.path.endsWith(".anim.json") ||
        ev.path.endsWith("rig.vstudio.json")
      ) {
        void listCharacters()
          .then((list) => {
            setCharacters(list);
            if (ev.path.endsWith(".pose.json")) {
              const charId = stateRef.current.activeCharacterId;
              const activeChar = list.find((c) => c.id === charId);
              if (activeChar) {
                void refreshPoseLibrary(activeChar.poses);
              }
            }
          })
          .catch(() => {
            // ignore transient listing errors
          });
      }

      if (ev.path === s.rigPath) {
        if (s.rigDirty) {
          setConflict({ filePath: ev.path, kind: "rig" });
        } else {
          void loadRigFile(ev.path).then((ok) => {
            if (ok) showToast(`Hot-reloaded ${ev.path}`);
          });
        }
        return;
      }

      if (ev.path === s.activePosePath) {
        if (s.poseDirty) {
          setConflict({ filePath: ev.path, kind: "pose" });
        } else {
          void loadPoseFile(ev.path, s.rigPath).then((ok) => {
            if (ok) showToast(`Hot-reloaded ${ev.path}`);
          });
        }
        return;
      }

      if (ev.path === s.activeAnimPath) {
        if (s.animDirty) {
          setConflict({ filePath: ev.path, kind: "animation" });
        } else {
          void loadAnimationFile(ev.path, s.rigPath).then((ok) => {
            if (ok) showToast(`Hot-reloaded ${ev.path}`);
          });
        }
      }
    });

    return unsubscribe;
  }, [loadAnimationFile, loadPoseFile, loadRigFile, refreshPoseLibrary, showToast]);

  const activeCharacter = useMemo(
    () => characters.find((c) => c.id === activeCharacterId) ?? null,
    [characters, activeCharacterId],
  );

  const selectCharacter = useCallback(
    async (characterId: string) => {
      const target = stateRef.current.characters.find(
        (c) => c.id === characterId,
      );
      if (!target) return;
      setLoading(true);
      await openCharacter(target);
      setLoading(false);
    },
    [openCharacter],
  );

  const setMode = useCallback(
    (nextMode: EditorMode) => {
      setModeState(nextMode);
      if (nextMode !== "animation") {
        setIsPlaying(false);
      }
      if (nextMode === "pose" || nextMode === "animation") {
        setToolState("rotate");
        setPathSelection(null);
        setPenDraft(null);
      } else if (nextMode === "rig") {
        setToolState((t) => (t === "rotate" ? "move" : t));
        setPinnedIkTargets({});
        setUnlockedTranslateNodes(new Set());
      }
      const s = stateRef.current;
      const char = s.characters.find((c) => c.id === s.activeCharacterId);
      if (nextMode === "pose" && !s.activePose && char && char.poses.length > 0) {
        void loadPoseFile(char.poses[0], s.rigPath);
      }
      if (
        nextMode === "animation" &&
        !s.activeAnimation &&
        char &&
        char.animations.length > 0
      ) {
        void loadAnimationFile(char.animations[0], s.rigPath);
      }
    },
    [loadAnimationFile, loadPoseFile],
  );

  const setTool = useCallback((nextTool: CanvasTool) => {
    if (
      (nextTool === "pivot" || nextTool === "edit-path" || nextTool === "pen") &&
      stateRef.current.mode !== "rig"
    ) {
      return;
    }
    if (nextTool !== "edit-path") {
      setPathSelection(null);
    }
    if (nextTool !== "pen") {
      setPenDraft(null);
    }
    setToolState(nextTool);
  }, []);

  const toggleShowAllPivots = useCallback(() => {
    setShowAllPivots((v) => !v);
  }, []);

  const toggleShowBones = useCallback(() => {
    setShowBones((v) => !v);
  }, []);

  const toggleOnionSkin = useCallback(() => {
    setOnionSkinEnabled((v) => !v);
  }, []);

  const updateOnionSkinOptions = useCallback(
    (patch: Partial<OnionSkinConfig>) => {
      setOnionSkinOptions((prev) =>
        resolveOnionSkinConfig({ ...prev, ...patch }),
      );
    },
    [],
  );

  const selectPose = useCallback(
    async (posePath: string) => {
      const prevMode = stateRef.current.mode;
      setModeState("pose");
      setIsPlaying(false);
      setPathSelection(null);
      setPenDraft(null);
      setPinnedIkTargets({});
      setUnlockedTranslateNodes(new Set());
      if (prevMode === "rig") {
        setToolState("rotate");
      } else {
        setToolState((t) =>
          t === "pivot" || t === "edit-path" || t === "pen" ? "rotate" : t,
        );
      }
      await loadPoseFile(posePath, stateRef.current.rigPath);
    },
    [loadPoseFile],
  );

  const selectAnimation = useCallback(
    async (animPath: string) => {
      const prevMode = stateRef.current.mode;
      setModeState("animation");
      setPathSelection(null);
      setPenDraft(null);
      setPinnedIkTargets({});
      setUnlockedTranslateNodes(new Set());
      if (prevMode === "rig") {
        setToolState("rotate");
      } else {
        setToolState((t) =>
          t === "pivot" || t === "edit-path" || t === "pen" ? "rotate" : t,
        );
      }
      await loadAnimationFile(animPath, stateRef.current.rigPath);
    },
    [loadAnimationFile],
  );

  const createPose = useCallback(
    async (rawName: string): Promise<boolean> => {
      const s = stateRef.current;
      if (!s.activeCharacterId) return false;
      const name = rawName.trim() || "New Pose";
      const slug = slugifyFileName(name, "new-pose");
      const relPath = `${s.activeCharacterId}/poses/${slug}.pose.json`;
      const doc: PoseDocument = {
        schemaVersion: "1.0",
        type: "pose",
        name,
        rig: "../rig.vstudio.json",
        nodes: {},
      };
      try {
        const content = serializeDocument(doc);
        const res = await createFile(relPath, content);
        lastSavedHashesRef.current.set(relPath, res.hash);
        const updatedChars = await listCharacters();
        setCharacters(updatedChars);
        const updatedActive = updatedChars.find(
          (c) => c.id === s.activeCharacterId,
        );
        if (updatedActive) {
          void refreshPoseLibrary(updatedActive.poses);
        }
        setActivePosePath(relPath);
        setActivePose(doc);
        setPoseDirty(false);
        setModeState("pose");
        setToolState("rotate");
        setPathSelection(null);
        setPenDraft(null);
        setPinnedIkTargets({});
        setUnlockedTranslateNodes(new Set());
        setIsPlaying(false);
        setBrokenRigError(null);
        showToast(`Created ${relPath}`);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`Could not create pose: ${msg}`);
        return false;
      }
    },
    [refreshPoseLibrary, showToast],
  );

  const createAnimation = useCallback(
    async (rawName: string): Promise<boolean> => {
      const s = stateRef.current;
      if (!s.activeCharacterId) return false;
      const name = rawName.trim() || "New Animation";
      const slug = slugifyFileName(name, "new-anim");
      const relPath = `${s.activeCharacterId}/animations/${slug}.anim.json`;
      const doc: AnimationDocument = {
        schemaVersion: "1.0",
        type: "animation",
        name,
        rig: "../rig.vstudio.json",
        duration: 2,
        fps: 24,
        loop: true,
        tracks: [],
      };
      try {
        const content = serializeDocument(doc);
        const res = await createFile(relPath, content);
        lastSavedHashesRef.current.set(relPath, res.hash);
        const updatedChars = await listCharacters();
        setCharacters(updatedChars);
        setActiveAnimPath(relPath);
        setActiveAnimation(doc);
        setAnimDirty(false);
        setCurrentTimeState(0);
        setIsPlaying(false);
        setSelectedKeyframe(null);
        setModeState("animation");
        setToolState("rotate");
        setPathSelection(null);
        setPenDraft(null);
        setPinnedIkTargets({});
        setUnlockedTranslateNodes(new Set());
        setBrokenRigError(null);
        showToast(`Created ${relPath}`);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`Could not create animation: ${msg}`);
        return false;
      }
    },
    [showToast],
  );

  // Mode-isolated transform editing (with live pinned IK re-solving in Pose/Animation modes)
  const updateNodeTransform = useCallback(
    (
      nodeId: string,
      patch: PartialTransform2D,
      options?: { recordUndo?: boolean; suspendPins?: boolean },
    ) => {
      const recordUndo = options?.recordUndo ?? true;
      const suspendPins = options?.suspendPins ?? false;
      const s = stateRef.current;
      if (!s.rig) return;
      const rigSnap = s.rig;
      const pinsSnap = s.pinnedIkTargets;
      const hasActivePins = !suspendPins && Object.keys(pinsSnap).length > 0;

      if (recordUndo) {
        pushUndoSnapshot();
      }

      const targetNode = findNodeById(rigSnap.root, nodeId);
      const effectivePatch: PartialTransform2D =
        patch.rotation !== undefined &&
        targetNode?.type === "group" &&
        targetNode.constraints?.rotation
          ? {
              ...patch,
              rotation: clampRotationToConstraint(
                patch.rotation,
                targetNode.constraints.rotation,
              ).value,
            }
          : patch;

      if (s.mode === "rig") {
        setRig((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            root: updateNode(prev.root, nodeId, (node) => {
              const nextZIndex =
                effectivePatch.zIndex !== undefined
                  ? roundNumber(effectivePatch.zIndex)
                  : node.transform.zIndex;
              const { zIndex: _prevZ, ...baseTransform } = node.transform;
              const nextTransform: Transform2D = {
                ...baseTransform,
                x:
                  effectivePatch.x !== undefined
                    ? roundNumber(effectivePatch.x)
                    : node.transform.x,
                y:
                  effectivePatch.y !== undefined
                    ? roundNumber(effectivePatch.y)
                    : node.transform.y,
                rotation:
                  effectivePatch.rotation !== undefined
                    ? roundNumber(effectivePatch.rotation)
                    : node.transform.rotation,
                scaleX:
                  effectivePatch.scaleX !== undefined
                    ? roundNumber(effectivePatch.scaleX, 4)
                    : node.transform.scaleX,
                scaleY:
                  effectivePatch.scaleY !== undefined
                    ? roundNumber(effectivePatch.scaleY, 4)
                    : node.transform.scaleY,
                opacity:
                  effectivePatch.opacity !== undefined
                    ? Math.max(0, Math.min(1, roundNumber(effectivePatch.opacity, 4)))
                    : node.transform.opacity,
              };
              if (nextZIndex !== undefined && nextZIndex !== 0) {
                nextTransform.zIndex = nextZIndex;
              }
              return {
                ...node,
                transform: nextTransform,
              };
            }),
          };
        });
        setRigDirty(true);
        return;
      }

      if (s.mode === "pose") {
        if (!s.activePose) return;
        setActivePose((prev) => {
          if (!prev) return prev;
          const existing = prev.nodes[nodeId] ?? {};
          const nextOverride: PoseNodeOverride = { ...existing };
          if (effectivePatch.x !== undefined)
            nextOverride.x = roundNumber(effectivePatch.x);
          if (effectivePatch.y !== undefined)
            nextOverride.y = roundNumber(effectivePatch.y);
          if (effectivePatch.rotation !== undefined)
            nextOverride.rotation = roundNumber(effectivePatch.rotation);
          if (effectivePatch.scaleX !== undefined)
            nextOverride.scaleX = roundNumber(effectivePatch.scaleX, 4);
          if (effectivePatch.scaleY !== undefined)
            nextOverride.scaleY = roundNumber(effectivePatch.scaleY, 4);
          if (effectivePatch.opacity !== undefined)
            nextOverride.opacity = Math.max(
              0,
              Math.min(1, roundNumber(effectivePatch.opacity, 4)),
            );
          if (effectivePatch.zIndex !== undefined)
            nextOverride.zIndex = roundNumber(effectivePatch.zIndex);

          const nextNodes: Record<string, PoseNodeOverride> = {
            ...prev.nodes,
            [nodeId]: nextOverride,
          };
          const nextPose: PoseDocument = {
            ...prev,
            nodes: nextNodes,
          };

          if (hasActivePins) {
            const postEval = evaluateScene(rigSnap, { pose: nextPose });
            const pinRes = solvePinnedIkAfterParentMove(
              rigSnap,
              postEval,
              pinsSnap,
              [nodeId],
            );
            for (const entry of pinRes.solved) {
              nextNodes[entry.upperId] = {
                ...(nextNodes[entry.upperId] ?? {}),
                rotation: entry.upperRotation,
              };
              nextNodes[entry.lowerId] = {
                ...(nextNodes[entry.lowerId] ?? {}),
                rotation: entry.lowerRotation,
              };
              if (entry.effectorRotation !== undefined) {
                nextNodes[entry.effectorId] = {
                  ...(nextNodes[entry.effectorId] ?? {}),
                  rotation: entry.effectorRotation,
                };
              }
            }
          }

          return nextPose;
        });
        setPoseDirty(true);
        return;
      }

      // Animation mode: upsert keyframes at currentTime
      if (s.mode === "animation") {
        if (!s.activeAnimation) return;
        const t = s.currentTime;
        setActiveAnimation((prev) => {
          if (!prev) return prev;
          let next = prev;
          const entries = Object.entries(effectivePatch) as [
            TransformProperty,
            number | undefined,
          ][];
          for (const [prop, val] of entries) {
            if (val !== undefined) {
              next = upsertTrackKeyframe(next, nodeId, prop, t, val);
            }
          }

          if (hasActivePins) {
            const postEval = evaluateScene(rigSnap, {
              animation: next,
              time: t,
            });
            const pinRes = solvePinnedIkAfterParentMove(
              rigSnap,
              postEval,
              pinsSnap,
              [nodeId],
            );
            for (const entry of pinRes.solved) {
              next = upsertTrackKeyframe(
                next,
                entry.upperId,
                "rotation",
                t,
                entry.upperRotation,
              );
              next = upsertTrackKeyframe(
                next,
                entry.lowerId,
                "rotation",
                t,
                entry.lowerRotation,
              );
              if (entry.effectorRotation !== undefined) {
                next = upsertTrackKeyframe(
                  next,
                  entry.effectorId,
                  "rotation",
                  t,
                  entry.effectorRotation,
                );
              }
            }
          }

          return next;
        });
        setAnimDirty(true);
      }
    },
    [pushUndoSnapshot],
  );

  // Rig-mode clip mask assignment
  const updateNodeClipBy = useCallback(
    (nodeId: string, shapeId: string | undefined) => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return;
      const target = findNodeById(s.rig.root, nodeId);
      if (!target) return;
      const normalized = shapeId && shapeId.trim() ? shapeId.trim() : null;
      if ((target.clipBy ?? null) === normalized) return;
      const res = setNodeClipBy(s.rig.root, nodeId, normalized);
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return;
      }
      pushUndoSnapshot();
      setRig((prev) => (prev ? { ...prev, root: res.root } : prev));
      setRigDirty(true);
    },
    [pushUndoSnapshot, showToast],
  );

  // Mode-aware swap-slot operations
  const toggleNodeSlot = useCallback(
    (nodeId: string, enabled: boolean) => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return;
      const target = findNodeById(s.rig.root, nodeId);
      if (!target || target.type !== "group") return;
      if (Boolean(target.slot) === enabled) return;
      pushUndoSnapshot();
      setRig((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          root: setGroupSlot(prev.root, nodeId, enabled),
        };
      });
      setRigDirty(true);
    },
    [pushUndoSnapshot],
  );

  const setSlotVariant = useCallback(
    (nodeId: string, variantId: string) => {
      const s = stateRef.current;
      if (!s.rig) return;
      const target = findNodeById(s.rig.root, nodeId);
      if (!target || target.type !== "group" || target.slot !== true) return;
      if (!target.children.some((c) => c.id === variantId)) return;

      if (s.mode === "rig") {
        if (target.activeVariant === variantId) return;
        pushUndoSnapshot();
        setRig((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            root: setActiveVariant(prev.root, nodeId, variantId),
          };
        });
        setRigDirty(true);
        return;
      }

      if (s.mode === "pose") {
        if (!s.activePose) return;
        pushUndoSnapshot();
        setActivePose((prev) => {
          if (!prev) return prev;
          const existing = prev.nodes[nodeId] ?? {};
          return {
            ...prev,
            nodes: {
              ...prev.nodes,
              [nodeId]: {
                ...existing,
                variant: variantId,
              },
            },
          };
        });
        setPoseDirty(true);
        return;
      }

      // Animation mode: upsert discrete variant keyframe at currentTime
      if (s.mode === "animation") {
        if (!s.activeAnimation) return;
        pushUndoSnapshot();
        const t = roundTime(
          Math.min(s.activeAnimation.duration, Math.max(0, s.currentTime)),
        );
        setActiveAnimation((prev) =>
          prev ? upsertVariantTrackKeyframe(prev, nodeId, t, variantId) : prev,
        );
        setSelectedKeyframe({ nodeId, property: "variant", time: t });
        setAnimDirty(true);
      }
    },
    [pushUndoSnapshot],
  );

  const clearPoseVariant = useCallback(
    (nodeId: string) => {
      const s = stateRef.current;
      if (s.mode !== "pose" || !s.activePose) return;
      const existing = s.activePose.nodes[nodeId];
      if (!existing || existing.variant === undefined) return;
      pushUndoSnapshot();
      setActivePose((prev) => {
        if (!prev) return prev;
        const curr = prev.nodes[nodeId];
        if (!curr) return prev;
        const { variant: _removed, ...rest } = curr;
        const nextNodes = { ...prev.nodes };
        if (Object.keys(rest).length === 0) {
          delete nextNodes[nodeId];
        } else {
          nextNodes[nodeId] = rest;
        }
        return {
          ...prev,
          nodes: nextNodes,
        };
      });
      setPoseDirty(true);
    },
    [pushUndoSnapshot],
  );

  // Rig-mode tree & style operations
  const toggleVisibility = useCallback(
    (nodeId: string) => {
      if (!stateRef.current.rig) return;
      pushUndoSnapshot();
      setRig((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          root: updateNode(prev.root, nodeId, (node) => ({
            ...node,
            visible: !node.visible,
          })),
        };
      });
      setRigDirty(true);
    },
    [pushUndoSnapshot],
  );

  const renameNode = useCallback(
    (nodeId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed || !stateRef.current.rig) return;
      pushUndoSnapshot();
      setRig((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          root: updateNode(prev.root, nodeId, (node) => ({
            ...node,
            name: trimmed,
          })),
        };
      });
      setRigDirty(true);
    },
    [pushUndoSnapshot],
  );

  const updateStyle = useCallback(
    (nodeId: string, patch: Partial<Style>) => {
      if (!stateRef.current.rig || stateRef.current.mode !== "rig") return;
      pushUndoSnapshot();
      setRig((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          root: updateNode(prev.root, nodeId, (node) => {
            if (node.type !== "shape") return node;
            return {
              ...node,
              style: {
                ...node.style,
                ...patch,
              },
            };
          }),
        };
      });
      setRigDirty(true);
    },
    [pushUndoSnapshot],
  );

  const movePivot = useCallback(
    (
      nodeId: string,
      newPivot: Point2D,
      options?: { recordUndo?: boolean },
    ) => {
      if (!stateRef.current.rig || stateRef.current.mode !== "rig") return;
      if (options?.recordUndo ?? true) {
        pushUndoSnapshot();
      }
      const rounded: Point2D = {
        x: roundNumber(newPivot.x),
        y: roundNumber(newPivot.y),
      };
      setRig((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          root: moveNodePivot(prev.root, nodeId, rounded),
        };
      });
      setRigDirty(true);
    },
    [pushUndoSnapshot],
  );

  const groupSelectedNode = useCallback(() => {
    const s = stateRef.current;
    if (!s.rig || !s.selectedNodeId || s.mode !== "rig") return;
    if (s.selectedNodeId === s.rig.root.id) return;
    const target = findNodeById(s.rig.root, s.selectedNodeId);
    if (!target) return;
    pushUndoSnapshot();
    const res = groupNodes(s.rig.root, [s.selectedNodeId], {
      name: `${target.name} Group`,
    });
    if (res.groupId) {
      setRig(withSanitizedIkChains(s.rig, res.root));
      setSelectedNodeId(res.groupId);
      setRigDirty(true);
    }
  }, [pushUndoSnapshot]);

  const ungroupSelectedNode = useCallback(() => {
    const s = stateRef.current;
    if (!s.rig || !s.selectedNodeId || s.mode !== "rig") return;
    if (s.selectedNodeId === s.rig.root.id) return;
    const target = findNodeById(s.rig.root, s.selectedNodeId);
    if (!target || target.type !== "group") return;
    const parent = findParentOf(s.rig.root, s.selectedNodeId);
    pushUndoSnapshot();
    const nextRoot = ungroupNode(s.rig.root, s.selectedNodeId);
    setRig(withSanitizedIkChains(s.rig, nextRoot));
    setSelectedNodeId(target.children[0]?.id ?? parent?.id ?? s.rig.root.id);
    setRigDirty(true);
  }, [pushUndoSnapshot]);

  const reparentSelectedNode = useCallback(
    (newParentId: string, index?: number): { ok: boolean; reason?: string } => {
      const s = stateRef.current;
      if (!s.rig || !s.selectedNodeId || s.mode !== "rig") {
        return { ok: false, reason: "Switch to Rig mode to reparent nodes." };
      }
      const res = reparentNode(s.rig.root, s.selectedNodeId, newParentId, index);
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return { ok: false, reason: res.reason };
      }
      pushUndoSnapshot();
      setRig(withSanitizedIkChains(s.rig, res.root));
      setRigDirty(true);
      return { ok: true };
    },
    [pushUndoSnapshot, showToast],
  );

  const reparentNodeById = useCallback(
    (
      nodeId: string,
      newParentId: string,
      index?: number,
    ): { ok: boolean; reason?: string } => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") {
        return { ok: false, reason: "Switch to Rig mode to reparent nodes." };
      }
      const res = reparentNode(s.rig.root, nodeId, newParentId, index);
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return { ok: false, reason: res.reason };
      }
      pushUndoSnapshot();
      setRig(withSanitizedIkChains(s.rig, res.root));
      setRigDirty(true);
      return { ok: true };
    },
    [pushUndoSnapshot, showToast],
  );

  const reorderSelectedNode = useCallback(
    (direction: "up" | "down" | number) => {
      const s = stateRef.current;
      if (!s.rig || !s.selectedNodeId || s.mode !== "rig") return;
      const nextRoot = reorderNode(s.rig.root, s.selectedNodeId, direction);
      if (nextRoot !== s.rig.root) {
        pushUndoSnapshot();
        setRig({ ...s.rig, root: nextRoot });
        setRigDirty(true);
      }
    },
    [pushUndoSnapshot],
  );

  // Timeline operations
  const setCurrentTime = useCallback((t: number) => {
    const duration = stateRef.current.activeAnimation?.duration ?? 1;
    const clamped = Math.max(0, Math.min(duration, t));
    setCurrentTimeState(clamped);
  }, []);

  const togglePlay = useCallback(() => {
    if (stateRef.current.mode !== "animation" || !stateRef.current.activeAnimation) {
      return;
    }
    setIsPlaying((playing) => {
      if (!playing) {
        const dur = stateRef.current.activeAnimation?.duration ?? 0;
        if (dur > 0 && stateRef.current.currentTime >= dur - 0.001) {
          setCurrentTimeState(0);
        }
      }
      return !playing;
    });
  }, []);

  const stopPlayback = useCallback(() => {
    setIsPlaying(false);
    setCurrentTimeState(0);
  }, []);

  const toggleLoop = useCallback(() => {
    if (!stateRef.current.activeAnimation) return;
    pushUndoSnapshot();
    setActiveAnimation((prev) => (prev ? { ...prev, loop: !prev.loop } : prev));
    setAnimDirty(true);
  }, [pushUndoSnapshot]);

  const setAnimationDuration = useCallback(
    (duration: number) => {
      if (!Number.isFinite(duration) || duration <= 0.05) return;
      if (!stateRef.current.activeAnimation) return;
      pushUndoSnapshot();
      const rounded = roundNumber(duration, 3);
      setActiveAnimation((prev) =>
        prev ? { ...prev, duration: rounded } : prev,
      );
      setCurrentTimeState((t) => Math.min(t, rounded));
      setAnimDirty(true);
    },
    [pushUndoSnapshot],
  );

  const setAnimationFps = useCallback(
    (fps: number) => {
      if (!Number.isFinite(fps) || fps < 1 || fps > 120) return;
      if (!stateRef.current.activeAnimation) return;
      pushUndoSnapshot();
      setActiveAnimation((prev) =>
        prev ? { ...prev, fps: Math.round(fps) } : prev,
      );
      setAnimDirty(true);
    },
    [pushUndoSnapshot],
  );

  const setAnimationStepHold = useCallback(
    (stepHold: number) => {
      if (
        !Number.isFinite(stepHold) ||
        !Number.isInteger(stepHold) ||
        stepHold < 1
      ) {
        return;
      }
      const anim = stateRef.current.activeAnimation;
      if (!anim) return;
      const current = anim.stepHold && anim.stepHold > 1 ? anim.stepHold : 1;
      if (current === stepHold) return;

      pushUndoSnapshot();
      setActiveAnimation((prev) => {
        if (!prev) return prev;
        if (stepHold <= 1) {
          const { stepHold: _removed, ...rest } = prev;
          return rest;
        }
        return { ...prev, stepHold };
      });
      setAnimDirty(true);
      showToast(
        stepHold <= 1
          ? "Playback stepping: On 1s (smooth)"
          : `Playback stepping: On ${stepHold}s`,
      );
    },
    [pushUndoSnapshot, showToast],
  );

  const bakeAnimationStepOnTwos = useCallback(
    (stepHold = 2) => {
      const anim = stateRef.current.activeAnimation;
      if (!anim) return;
      if (
        !Number.isFinite(stepHold) ||
        !Number.isInteger(stepHold) ||
        stepHold < 2
      ) {
        return;
      }
      try {
        const baked = bakeStepOnTwos(anim, stepHold);
        pushUndoSnapshot();
        setActiveAnimation(baked);
        setAnimDirty(true);
        showToast(`Baked animation keyframes on ${stepHold}s (step)`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`Could not bake stepped keyframes: ${msg}`);
      }
    },
    [pushUndoSnapshot, showToast],
  );

  const bakeSpringIntoAnimation = useCallback(
    (options: SpringFollowThroughOptions): BakeSpringActionResult => {
      const s = stateRef.current;
      if (!s.rig || !s.activeAnimation) {
        return {
          ok: false,
          keyframeCount: 0,
          peakDeflectionDeg: 0,
          noMotion: false,
          error: "Open an animation before baking spring follow-through.",
        };
      }
      try {
        const res = bakeSpringFollowThrough(s.rig, s.activeAnimation, options);
        if (res.noMotion) {
          showToast(
            `Driver "${options.driverNodeId}" has no motion in this animation.`,
          );
          return {
            ok: true,
            keyframeCount: 0,
            peakDeflectionDeg: 0,
            noMotion: true,
          };
        }
        pushUndoSnapshot();
        setActiveAnimation(res.animation);
        setAnimDirty(true);
        showToast(
          `Baked spring on ${options.followerNodeId} (${res.keyframeCount} keyframes, peak ${res.peakDeflectionDeg.toFixed(1)}°)`,
        );
        return {
          ok: true,
          keyframeCount: res.keyframeCount,
          peakDeflectionDeg: res.peakDeflectionDeg,
          noMotion: false,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          keyframeCount: 0,
          peakDeflectionDeg: 0,
          noMotion: false,
          error: msg,
        };
      }
    },
    [pushUndoSnapshot, showToast],
  );

  const upsertKeyframe = useCallback(
    (
      nodeId: string,
      property: TransformProperty,
      time: number,
      value: number,
      easing?: EasingType,
      options?: { recordUndo?: boolean },
    ) => {
      if (!stateRef.current.activeAnimation) return;
      if (options?.recordUndo ?? true) {
        pushUndoSnapshot();
      }
      const roundedT = roundTime(
        Math.min(stateRef.current.activeAnimation.duration, Math.max(0, time)),
      );
      setActiveAnimation((prev) =>
        prev
          ? upsertTrackKeyframe(prev, nodeId, property, roundedT, value, easing)
          : prev,
      );
      setSelectedKeyframe({ nodeId, property, time: roundedT });
      setAnimDirty(true);
    },
    [pushUndoSnapshot],
  );

  const upsertVariantKeyframe = useCallback(
    (
      nodeId: string,
      time: number,
      variantId: string,
      options?: { recordUndo?: boolean },
    ) => {
      if (!stateRef.current.activeAnimation) return;
      if (options?.recordUndo ?? true) {
        pushUndoSnapshot();
      }
      const roundedT = roundTime(
        Math.min(stateRef.current.activeAnimation.duration, Math.max(0, time)),
      );
      setActiveAnimation((prev) =>
        prev ? upsertVariantTrackKeyframe(prev, nodeId, roundedT, variantId) : prev,
      );
      setSelectedKeyframe({ nodeId, property: "variant", time: roundedT });
      setAnimDirty(true);
    },
    [pushUndoSnapshot],
  );

  const moveKeyframeTime = useCallback(
    (
      nodeId: string,
      property: AnimationProperty,
      oldTime: number,
      newTime: number,
      options?: { recordUndo?: boolean },
    ) => {
      const anim = stateRef.current.activeAnimation;
      if (!anim) return;
      if (options?.recordUndo ?? true) {
        pushUndoSnapshot();
      }
      const clampedNew = roundTime(Math.min(anim.duration, Math.max(0, newTime)));
      setActiveAnimation((prev) => {
        if (!prev) return prev;
        const nextTracks = prev.tracks.map((tr) => {
          if (tr.nodeId !== nodeId || tr.property !== property) return tr;
          if (tr.property === "variant") {
            const idx = tr.keyframes.findIndex(
              (kf) => Math.abs(kf.time - oldTime) <= TIME_EPSILON,
            );
            if (idx === -1) return tr;
            const { easing: _ignored, ...rest } = tr.keyframes[idx];
            const moved = { ...rest, time: clampedNew };
            const filtered = tr.keyframes.filter(
              (kf, i) =>
                i !== idx && Math.abs(kf.time - clampedNew) > TIME_EPSILON,
            );
            const sorted = [...filtered, moved].sort((a, b) => a.time - b.time);
            return { ...tr, keyframes: sorted };
          }
          const idx = tr.keyframes.findIndex(
            (kf) => Math.abs(kf.time - oldTime) <= TIME_EPSILON,
          );
          if (idx === -1) return tr;
          const moved = { ...tr.keyframes[idx], time: clampedNew };
          const filtered = tr.keyframes.filter(
            (kf, i) =>
              i !== idx && Math.abs(kf.time - clampedNew) > TIME_EPSILON,
          );
          const sorted = [...filtered, moved].sort((a, b) => a.time - b.time);
          return { ...tr, keyframes: sorted };
        });
        return { ...prev, tracks: nextTracks };
      });
      setSelectedKeyframe({ nodeId, property, time: clampedNew });
      setAnimDirty(true);
    },
    [pushUndoSnapshot],
  );

  const setKeyframeEasing = useCallback(
    (
      nodeId: string,
      property: TransformProperty,
      time: number,
      easing: EasingType,
      options?: { recordUndo?: boolean },
    ) => {
      if (!stateRef.current.activeAnimation) return;
      if (!isValidEasing(easing)) return;
      if (options?.recordUndo ?? true) {
        pushUndoSnapshot();
      }
      setActiveAnimation((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tracks: prev.tracks.map((tr) => {
            if (
              tr.property === "variant" ||
              tr.nodeId !== nodeId ||
              tr.property !== property
            ) {
              return tr;
            }
            return {
              ...tr,
              keyframes: tr.keyframes.map((kf) =>
                Math.abs(kf.time - time) <= TIME_EPSILON
                  ? { ...kf, easing }
                  : kf,
              ),
            };
          }),
        };
      });
      setAnimDirty(true);
    },
    [pushUndoSnapshot],
  );

  const setKeyframeValue = useCallback(
    (
      nodeId: string,
      property: TransformProperty,
      time: number,
      value: number,
    ) => {
      if (!stateRef.current.activeAnimation) return;
      pushUndoSnapshot();
      const clampedVal =
        property === "opacity"
          ? Math.max(0, Math.min(1, roundNumber(value, 4)))
          : roundNumber(value, 3);
      setActiveAnimation((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tracks: prev.tracks.map((tr) => {
            if (
              tr.property === "variant" ||
              tr.nodeId !== nodeId ||
              tr.property !== property
            ) {
              return tr;
            }
            return {
              ...tr,
              keyframes: tr.keyframes.map((kf) =>
                Math.abs(kf.time - time) <= TIME_EPSILON
                  ? { ...kf, value: clampedVal }
                  : kf,
              ),
            };
          }),
        };
      });
      setAnimDirty(true);
    },
    [pushUndoSnapshot],
  );

  const setVariantKeyframeValue = useCallback(
    (nodeId: string, time: number, variantId: string) => {
      if (!stateRef.current.activeAnimation) return;
      pushUndoSnapshot();
      setActiveAnimation((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tracks: prev.tracks.map((tr) => {
            if (tr.nodeId !== nodeId || tr.property !== "variant") return tr;
            return {
              ...tr,
              keyframes: tr.keyframes.map((kf) => {
                if (Math.abs(kf.time - time) > TIME_EPSILON) return kf;
                const { easing: _ignored, ...rest } = kf;
                return { ...rest, value: variantId };
              }),
            };
          }),
        };
      });
      setAnimDirty(true);
    },
    [pushUndoSnapshot],
  );

  const deleteKeyframe = useCallback(
    (nodeId: string, property: AnimationProperty, time: number) => {
      if (!stateRef.current.activeAnimation) return;
      pushUndoSnapshot();
      setActiveAnimation((prev) => {
        if (!prev) return prev;
        const nextTracks = prev.tracks
          .map((tr) => {
            if (tr.nodeId !== nodeId || tr.property !== property) return tr;
            if (tr.property === "variant") {
              return {
                ...tr,
                keyframes: tr.keyframes.filter(
                  (kf) => Math.abs(kf.time - time) > TIME_EPSILON,
                ),
              };
            }
            return {
              ...tr,
              keyframes: tr.keyframes.filter(
                (kf) => Math.abs(kf.time - time) > TIME_EPSILON,
              ),
            };
          })
          .filter((tr) => tr.keyframes.length > 0);
        return { ...prev, tracks: nextTracks };
      });
      setSelectedKeyframe((curr) =>
        curr &&
        curr.nodeId === nodeId &&
        curr.property === property &&
        Math.abs(curr.time - time) <= TIME_EPSILON
          ? null
          : curr,
      );
      setAnimDirty(true);
    },
    [pushUndoSnapshot],
  );

  // Scene evaluation
  const evaluation: EvaluationResult | null = useMemo(() => {
    if (!rig) return null;
    if (mode === "pose" && activePose) {
      return evaluateScene(rig, { pose: activePose });
    }
    if (mode === "animation" && activeAnimation) {
      return evaluateScene(rig, {
        animation: activeAnimation,
        time: currentTime,
      });
    }
    return evaluateScene(rig);
  }, [rig, mode, activePose, activeAnimation, currentTime]);

  // Rig-mode Bezier path & shape authoring actions
  const resolveTargetParentId = useCallback(
    (rigDoc: RigDocument, explicitParentId?: string): string => {
      if (explicitParentId) {
        const explicitNode = findNodeById(rigDoc.root, explicitParentId);
        if (explicitNode && explicitNode.type === "group") {
          return explicitNode.id;
        }
      }
      const selId = stateRef.current.selectedNodeId;
      if (selId) {
        const selNode = findNodeById(rigDoc.root, selId);
        if (selNode) {
          if (selNode.type === "group") {
            return selNode.id;
          }
          const parent = findParentOf(rigDoc.root, selId);
          if (parent) {
            return parent.id;
          }
        }
      }
      return rigDoc.root.id;
    },
    [],
  );

  const updateShapePathD = useCallback(
    (nodeId: string, d: string, recordUndo = true) => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return;
      if (recordUndo) {
        pushUndoSnapshot();
      }
      setRig((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          root: updateNode(prev.root, nodeId, (node) => {
            if (node.type !== "shape" || node.geometry.kind !== "path") {
              return node;
            }
            return {
              ...node,
              geometry: {
                ...node.geometry,
                d,
              },
            };
          }),
        };
      });
      setRigDirty(true);
    },
    [pushUndoSnapshot],
  );

  const convertSelectedToPath = useCallback(
    (nodeId?: string) => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return;
      const targetId = nodeId ?? s.selectedNodeId;
      if (!targetId) return;
      const target = findNodeById(s.rig.root, targetId);
      if (!target || target.type !== "shape") return;

      if (target.geometry.kind === "path") {
        setSelectedNodeId(targetId);
        setToolState("edit-path");
        return;
      }

      const nextGeometry = primitiveToPathGeometry(target.geometry);
      pushUndoSnapshot();
      setRig((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          root: updateNode(prev.root, targetId, (node) =>
            node.type === "shape"
              ? { ...node, geometry: nextGeometry }
              : node,
          ),
        };
      });
      setRigDirty(true);
      setSelectedNodeId(targetId);
      setPathSelection(null);
      setPenDraft(null);
      setToolState("edit-path");
      showToast(`Converted ${target.name} to Path`);
    },
    [pushUndoSnapshot, showToast],
  );

  const addPrimitiveShape = useCallback(
    (kind: ShapeKind, parentGroupId?: string): string | null => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return null;

      const resolvedParentId = resolveTargetParentId(s.rig, parentGroupId);
      const parentWorld =
        evaluation?.nodes.get(resolvedParentId)?.worldMatrix ?? IDENTITY_MATRIX;
      const invParentWorld = invertMatrix(parentWorld);
      const canvasCenter: Point2D = {
        x: s.rig.canvas.width / 2,
        y: s.rig.canvas.height / 2,
      };
      const localCenter = invParentWorld
        ? applyMatrixToPoint(invParentWorld, canvasCenter)
        : { x: 0, y: 0 };

      const newId = generateUniqueId(s.rig.root, `shape_${kind}`);
      const shape = createDefaultShapeNode(kind, {
        id: newId,
        center: {
          x: roundNumber(localCenter.x, 2),
          y: roundNumber(localCenter.y, 2),
        },
      });

      const res = addNode(s.rig.root, resolvedParentId, shape, {
        activateInSlot: true,
      });
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return null;
      }

      pushUndoSnapshot();
      setRig({ ...s.rig, root: res.root });
      setRigDirty(true);
      setSelectedNodeId(newId);
      setPathSelection(null);
      setPenDraft(null);
      if (kind === "path") {
        setToolState("edit-path");
      } else if (s.tool === "pen" || s.tool === "edit-path") {
        setToolState("move");
      }
      showToast(`Added ${shape.name} (${newId})`);
      return newId;
    },
    [evaluation, pushUndoSnapshot, resolveTargetParentId, showToast],
  );

  const deleteNodeById = useCallback(
    (nodeId: string) => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return;
      if (nodeId === s.rig.root.id) {
        showToast("Cannot delete root group.");
        return;
      }
      const target = findNodeById(s.rig.root, nodeId);
      if (!target) return;
      const parent = findParentOf(s.rig.root, nodeId);
      const nextRoot = deleteNode(s.rig.root, nodeId);
      if (nextRoot === s.rig.root) return;

      pushUndoSnapshot();
      setRig(withSanitizedIkChains(s.rig, nextRoot));
      setRigDirty(true);
      if (
        s.selectedNodeId === nodeId ||
        (s.selectedNodeId && !findNodeById(nextRoot, s.selectedNodeId))
      ) {
        setSelectedNodeId(parent?.id ?? nextRoot.id);
      }
      setPathSelection((curr) =>
        curr && !findNodeById(nextRoot, curr.nodeId) ? null : curr,
      );
      showToast(`Deleted ${target.name}`);
    },
    [pushUndoSnapshot, showToast],
  );

  // Rig-mode Rotation Constraints, Curve Deformers, and IK Chains (Feature 007)
  const setRotationConstraint = useCallback(
    (nodeId: string, constraint: RotationConstraint | undefined) => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return;
      const res = setNodeRotationConstraint(
        s.rig.root,
        nodeId,
        constraint ?? null,
      );
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return;
      }
      if (res.root === s.rig.root) return;
      pushUndoSnapshot();
      setRig((prev) => (prev ? { ...prev, root: res.root } : prev));
      setRigDirty(true);
    },
    [pushUndoSnapshot, showToast],
  );

  const setNodeDeformer = useCallback(
    (shapeId: string, deformer: CurveDeformer | undefined) => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return;
      const res = setShapeDeformer(s.rig.root, shapeId, deformer ?? null);
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return;
      }
      if (res.root === s.rig.root) return;
      pushUndoSnapshot();
      setRig((prev) => (prev ? { ...prev, root: res.root } : prev));
      setRigDirty(true);
    },
    [pushUndoSnapshot, showToast],
  );

  const addRigIkChain = useCallback(
    (chain: IkChain): boolean => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return false;
      const res = addIkChain(s.rig, chain);
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return false;
      }
      pushUndoSnapshot();
      setRig(res.rig);
      setRigDirty(true);
      showToast(`Added IK chain "${chain.name}"`);
      return true;
    },
    [pushUndoSnapshot, showToast],
  );

  const toggleRigIkChain = useCallback(
    (chainId: string) => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return;
      const res = toggleIkChain(s.rig, chainId);
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return;
      }
      pushUndoSnapshot();
      setRig(res.rig);
      setRigDirty(true);
    },
    [pushUndoSnapshot, showToast],
  );

  const flipRigIkChainBend = useCallback(
    (chainId: string) => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return;
      const res = flipIkChainBend(s.rig, chainId);
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return;
      }
      pushUndoSnapshot();
      setRig(res.rig);
      setRigDirty(true);
    },
    [pushUndoSnapshot, showToast],
  );

  const removeRigIkChain = useCallback(
    (chainId: string) => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return;
      const res = removeIkChain(s.rig, chainId);
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return;
      }
      pushUndoSnapshot();
      setRig(res.rig);
      setRigDirty(true);
      showToast(`Removed IK chain "${chainId}"`);
    },
    [pushUndoSnapshot, showToast],
  );

  // Pose / Animation mode live 2-bone IK solver (strictly isolated from rig.vstudio.json)
  const applyIkSolve = useCallback(
    (chainId: string, targetWorld: Point2D, recordUndo = true): boolean => {
      const s = stateRef.current;
      if (!s.rig || s.mode === "rig") return false;

      const currentEval =
        s.mode === "pose" && s.activePose
          ? evaluateScene(s.rig, { pose: s.activePose })
          : s.mode === "animation" && s.activeAnimation
            ? evaluateScene(s.rig, {
                animation: s.activeAnimation,
                time: s.currentTime,
              })
            : null;
      if (!currentEval) return false;

      const activePin = s.pinnedIkTargets[chainId];
      let upperId: string;
      let lowerId: string;
      let effectorId: string;
      let upperRotation: number;
      let lowerRotation: number;
      let effectorRotation: number | undefined;
      let effectorWorld: Point2D;

      if (activePin) {
        const pinRes = solvePinnedIkAfterParentMove(s.rig, currentEval, {
          [chainId]: {
            ...activePin,
            targetWorld,
          },
        });
        const entry = pinRes.solved[0];
        if (!entry) return false;
        upperId = entry.upperId;
        lowerId = entry.lowerId;
        effectorId = entry.effectorId;
        upperRotation = entry.upperRotation;
        lowerRotation = entry.lowerRotation;
        effectorRotation = entry.effectorRotation;
        effectorWorld = entry.effectorWorld;
      } else {
        const solved = solveTwoBoneIk(s.rig, currentEval, chainId, targetWorld);
        if (!solved.ok) return false;
        upperId = solved.upperId;
        lowerId = solved.lowerId;
        effectorId = solved.effectorId;
        upperRotation = solved.upperRotation;
        lowerRotation = solved.lowerRotation;
        effectorWorld = solved.effectorWorld;
      }

      if (recordUndo) {
        pushUndoSnapshot();
      }

      if (activePin) {
        setPinnedIkTargets((prev) => {
          const existing = prev[chainId];
          if (!existing) return prev;
          return {
            ...prev,
            [chainId]: {
              ...existing,
              targetWorld: effectorWorld,
            },
          };
        });
      }

      if (s.mode === "pose" && s.activePose) {
        setActivePose((prev) => {
          if (!prev) return prev;
          const nextNodes: Record<string, PoseNodeOverride> = {
            ...prev.nodes,
            [upperId]: {
              ...(prev.nodes[upperId] ?? {}),
              rotation: upperRotation,
            },
            [lowerId]: {
              ...(prev.nodes[lowerId] ?? {}),
              rotation: lowerRotation,
            },
          };
          if (effectorRotation !== undefined) {
            nextNodes[effectorId] = {
              ...(prev.nodes[effectorId] ?? {}),
              rotation: effectorRotation,
            };
          }
          return {
            ...prev,
            nodes: nextNodes,
          };
        });
        setPoseDirty(true);
        return true;
      }

      if (s.mode === "animation" && s.activeAnimation) {
        const t = s.currentTime;
        setActiveAnimation((prev) => {
          if (!prev) return prev;
          let next = upsertTrackKeyframe(
            prev,
            upperId,
            "rotation",
            t,
            upperRotation,
          );
          next = upsertTrackKeyframe(
            next,
            lowerId,
            "rotation",
            t,
            lowerRotation,
          );
          if (effectorRotation !== undefined) {
            next = upsertTrackKeyframe(
              next,
              effectorId,
              "rotation",
              t,
              effectorRotation,
            );
          }
          return next;
        });
        setAnimDirty(true);
        return true;
      }

      return false;
    },
    [pushUndoSnapshot],
  );

  // Pinned IK Targets & Pose Joint Translation Locks (Feature 008)
  const isEffectivelyTranslateLocked = useCallback(
    (nodeId: string): boolean => {
      if (!rig || mode === "rig") return false;
      return isNodeTranslateLocked(rig, nodeId) && !unlockedTranslateNodes.has(nodeId);
    },
    [rig, mode, unlockedTranslateNodes],
  );

  const legIkChains = useMemo(
    () =>
      (rig?.ikChains ?? []).filter(
        (c) => c.enabled !== false && isLegIkChain(c),
      ),
    [rig],
  );

  const areFeetPinned = useMemo(
    () =>
      legIkChains.length > 0 &&
      legIkChains.every((c) => Boolean(pinnedIkTargets[c.id])),
    [legIkChains, pinnedIkTargets],
  );

  const pinIkChain = useCallback(
    (chainId: string, keepEffectorLevel?: boolean): boolean => {
      const s = stateRef.current;
      if (!s.rig || s.mode === "rig") return false;
      const chain = (s.rig.ikChains ?? []).find((c) => c.id === chainId);
      if (!chain || chain.enabled === false) return false;

      const currentEval =
        s.mode === "pose" && s.activePose
          ? evaluateScene(s.rig, { pose: s.activePose })
          : s.mode === "animation" && s.activeAnimation
            ? evaluateScene(s.rig, {
                animation: s.activeAnimation,
                time: s.currentTime,
              })
            : evaluateScene(s.rig);
      const effEv = currentEval.nodes.get(chain.effectorId);
      if (!effEv) return false;

      const rawWorld = applyMatrixToPoint(effEv.worldMatrix, effEv.node.pivot);
      const targetWorld: Point2D = {
        x: roundNumber(rawWorld.x, 4),
        y: roundNumber(rawWorld.y, 4),
      };
      const initialEffectorWorldAngle = getNodeWorldAngle(effEv.worldMatrix);
      const keepLevel = keepEffectorLevel ?? isLegIkChain(chain);

      setPinnedIkTargets((prev) => ({
        ...prev,
        [chain.id]: {
          targetWorld,
          keepEffectorLevel: keepLevel,
          initialEffectorWorldAngle,
        },
      }));
      return true;
    },
    [],
  );

  const unpinIkChain = useCallback((chainId: string) => {
    setPinnedIkTargets((prev) => {
      if (!(chainId in prev)) return prev;
      const next = { ...prev };
      delete next[chainId];
      return next;
    });
  }, []);

  const setPinKeepLevel = useCallback(
    (chainId: string, keepEffectorLevel: boolean) => {
      const s = stateRef.current;
      if (!s.rig) return;
      const chain = (s.rig.ikChains ?? []).find((c) => c.id === chainId);
      let recapturedAngle: number | undefined;
      if (keepEffectorLevel && chain) {
        const currentEval =
          s.mode === "pose" && s.activePose
            ? evaluateScene(s.rig, { pose: s.activePose })
            : s.mode === "animation" && s.activeAnimation
              ? evaluateScene(s.rig, {
                  animation: s.activeAnimation,
                  time: s.currentTime,
                })
              : evaluateScene(s.rig);
        const effEv = currentEval.nodes.get(chain.effectorId);
        if (effEv) {
          recapturedAngle = getNodeWorldAngle(effEv.worldMatrix);
        }
      }

      setPinnedIkTargets((prev) => {
        const existing = prev[chainId];
        if (!existing) return prev;
        return {
          ...prev,
          [chainId]: {
            ...existing,
            keepEffectorLevel,
            initialEffectorWorldAngle:
              recapturedAngle ?? existing.initialEffectorWorldAngle,
          },
        };
      });
    },
    [],
  );

  const togglePinFeet = useCallback(() => {
    const s = stateRef.current;
    if (!s.rig || s.mode === "rig") return;
    const enabledLegs = (s.rig.ikChains ?? []).filter(
      (c) => c.enabled !== false && isLegIkChain(c),
    );
    if (enabledLegs.length === 0) return;

    const allPinned = enabledLegs.every((c) => Boolean(s.pinnedIkTargets[c.id]));
    if (allPinned) {
      setPinnedIkTargets((prev) => {
        const next = { ...prev };
        for (const leg of enabledLegs) {
          delete next[leg.id];
        }
        return next;
      });
      showToast("Unpinned feet");
      return;
    }

    const currentEval =
      s.mode === "pose" && s.activePose
        ? evaluateScene(s.rig, { pose: s.activePose })
        : s.mode === "animation" && s.activeAnimation
          ? evaluateScene(s.rig, {
              animation: s.activeAnimation,
              time: s.currentTime,
            })
          : evaluateScene(s.rig);

    setPinnedIkTargets((prev) => {
      const next = { ...prev };
      for (const leg of enabledLegs) {
        const effEv = currentEval.nodes.get(leg.effectorId);
        if (!effEv) continue;
        const rawWorld = applyMatrixToPoint(effEv.worldMatrix, effEv.node.pivot);
        next[leg.id] = {
          targetWorld: {
            x: roundNumber(rawWorld.x, 4),
            y: roundNumber(rawWorld.y, 4),
          },
          keepEffectorLevel: true,
          initialEffectorWorldAngle: getNodeWorldAngle(effEv.worldMatrix),
        };
      }
      return next;
    });
    const hipsParent = findParentOf(s.rig.root, enabledLegs[0].upperId);
    if (hipsParent && hipsParent.id !== s.rig.root.id) {
      setSelectedNodeId(hipsParent.id);
    }
    setToolState("move");
    showToast("Feet pinned — drag body down to crouch");
  }, [showToast]);

  const unpinAllIk = useCallback(() => {
    setPinnedIkTargets({});
  }, []);

  const updatePinnedTargetWorld = useCallback(
    (chainId: string, targetWorld: Point2D) => {
      setPinnedIkTargets((prev) => {
        const existing = prev[chainId];
        if (!existing) return prev;
        return {
          ...prev,
          [chainId]: {
            ...existing,
            targetWorld: {
              x: roundNumber(targetWorld.x, 4),
              y: roundNumber(targetWorld.y, 4),
            },
          },
        };
      });
    },
    [],
  );

  const shiftPinnedTargets = useCallback(
    (movedNodeId: string, deltaWorld: Point2D) => {
      const s = stateRef.current;
      if (!s.rig) return;
      if (
        !Number.isFinite(deltaWorld.x) ||
        !Number.isFinite(deltaWorld.y) ||
        (Math.abs(deltaWorld.x) < 1e-6 && Math.abs(deltaWorld.y) < 1e-6)
      ) {
        return;
      }
      const rigRoot = s.rig.root;
      const chains = s.rig.ikChains ?? [];
      setPinnedIkTargets((prev) => {
        const keys = Object.keys(prev);
        if (keys.length === 0) return prev;
        let changed = false;
        const next: Record<string, PinnedIkTarget> = { ...prev };
        for (const chainId of keys) {
          const chain = chains.find((c) => c.id === chainId);
          if (!chain) continue;
          if (
            chain.upperId === movedNodeId ||
            isDescendant(rigRoot, movedNodeId, chain.upperId)
          ) {
            const pin = prev[chainId];
            next[chainId] = {
              ...pin,
              targetWorld: {
                x: roundNumber(pin.targetWorld.x + deltaWorld.x, 4),
                y: roundNumber(pin.targetWorld.y + deltaWorld.y, 4),
              },
            };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    [],
  );

  const toggleNodeTranslateUnlock = useCallback((nodeId: string) => {
    setUnlockedTranslateNodes((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);

  const setNodeTranslateLockAction = useCallback(
    (nodeId: string, lockTranslate: boolean | null | undefined): boolean => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return false;
      const res = setNodeTranslateLock(s.rig.root, nodeId, lockTranslate);
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return false;
      }
      if (res.root === s.rig.root) return true;
      pushUndoSnapshot();
      setRig((prev) => (prev ? { ...prev, root: res.root } : prev));
      setRigDirty(true);
      return true;
    },
    [pushUndoSnapshot, showToast],
  );

  const commitPenPath = useCallback(
    (closed: boolean): string | null => {
      const s = stateRef.current;
      if (!s.rig || s.mode !== "rig") return null;
      const draft = s.penDraft;
      if (!draft || draft.anchors.length < 2) {
        setPenDraft(null);
        return null;
      }

      const subpath: BezierSubpath = {
        anchors: draft.anchors,
        closed,
      };
      const editablePath = { subpaths: [subpath] };
      const d = serializeSvgPath(editablePath);
      const bounds = computePathBounds(editablePath);
      const pivot: Point2D = bounds
        ? {
            x: roundNumber(bounds.centerX, 2),
            y: roundNumber(bounds.centerY, 2),
          }
        : {
            x: roundNumber(draft.anchors[0].x, 2),
            y: roundNumber(draft.anchors[0].y, 2),
          };

      const parentNode = findNodeById(s.rig.root, draft.parentGroupId);
      const parentId =
        parentNode && parentNode.type === "group"
          ? parentNode.id
          : s.rig.root.id;

      const newId = generateUniqueId(s.rig.root, "shape_path");
      const style: Partial<Style> = closed
        ? {
            fill: "#4f86f7",
            stroke: "#1d2b4f",
            strokeWidth: 3,
            strokeLinecap: "round",
            strokeLinejoin: "round",
          }
        : {
            fill: "none",
            stroke: "#1d2b4f",
            strokeWidth: 4,
            strokeLinecap: "round",
            strokeLinejoin: "round",
          };

      const shape = createDefaultShapeNode("path", {
        id: newId,
        name: "Path",
        geometry: { kind: "path", d },
        pivot,
        style,
      });

      const res = addNode(s.rig.root, parentId, shape, {
        activateInSlot: true,
      });
      if (!res.ok) {
        if (res.reason) showToast(res.reason);
        return null;
      }

      pushUndoSnapshot();
      setRig({ ...s.rig, root: res.root });
      setRigDirty(true);
      setPenDraft(null);
      setSelectedNodeId(newId);
      setPathSelection(null);
      setToolState("edit-path");
      showToast(`Created ${shape.name} (${newId})`);
      return newId;
    },
    [pushUndoSnapshot, showToast],
  );

  const cancelPenDraft = useCallback(() => {
    setPenDraft(null);
  }, []);

  const addKeyframeForSelectedNode = useCallback(() => {
    const s = stateRef.current;
    if (
      s.mode !== "animation" ||
      !s.activeAnimation ||
      !s.selectedNodeId ||
      !evaluation
    ) {
      return;
    }
    const evalNode = evaluation.nodes.get(s.selectedNodeId);
    if (!evalNode) return;
    pushUndoSnapshot();
    const t = roundTime(s.currentTime);
    const existingProps: TransformProperty[] = s.activeAnimation.tracks
      .filter(
        (tr): tr is Exclude<typeof tr, { property: "variant" }> =>
          tr.nodeId === s.selectedNodeId && tr.property !== "variant",
      )
      .map((tr) => tr.property);
    const propsToKey: TransformProperty[] =
      existingProps.length > 0 ? existingProps : ["rotation"];

    setActiveAnimation((prev) => {
      if (!prev) return prev;
      let next = prev;
      for (const prop of propsToKey) {
        next = upsertTrackKeyframe(
          next,
          s.selectedNodeId!,
          prop,
          t,
          evalNode.localTransform[prop] ?? 0,
        );
      }
      return next;
    });
    setSelectedKeyframe({
      nodeId: s.selectedNodeId,
      property: propsToKey[0],
      time: t,
    });
    setAnimDirty(true);
    showToast(`Keyframed ${s.selectedNodeId} at ${t.toFixed(2)}s`);
  }, [evaluation, pushUndoSnapshot, showToast]);

  // Pose Library & Symmetry Mirroring (Feature 006)
  const applyPoseAtPlayhead = useCallback(
    (pose: PoseDocument): boolean => {
      const s = stateRef.current;
      if (s.mode !== "animation" || !s.activeAnimation || !s.rig) {
        return false;
      }
      const t = roundTime(s.currentTime);
      const res = applyPoseToAnimation(s.activeAnimation, pose, t, {
        rig: s.rig,
      });
      pushUndoSnapshot();
      setActiveAnimation(res.animation);
      setAnimDirty(true);
      const skipNote =
        res.skippedNodes.length > 0
          ? ` (${res.skippedNodes.length} skipped)`
          : "";
      showToast(
        `Applied pose "${pose.name}" @ ${t.toFixed(2)}s (${res.keyframesStamped} keyframes)${skipNote}`,
      );
      return true;
    },
    [pushUndoSnapshot, showToast],
  );

  const saveCurrentFrameAsPose = useCallback(
    async (rawName: string): Promise<boolean> => {
      const s = stateRef.current;
      if (
        s.mode !== "animation" ||
        !s.activeAnimation ||
        !s.rig ||
        !s.activeCharacterId
      ) {
        return false;
      }
      const name = rawName.trim() || "Captured Pose";
      const baseSlug = slugifyFileName(name, "captured-pose");
      const existingPoses = new Set(
        s.characters.find((c) => c.id === s.activeCharacterId)?.poses ?? [],
      );
      let relPath = `${s.activeCharacterId}/poses/${baseSlug}.pose.json`;
      let suffix = 2;
      while (existingPoses.has(relPath)) {
        relPath = `${s.activeCharacterId}/poses/${baseSlug}-${suffix}.pose.json`;
        suffix += 1;
      }

      const t = roundTime(s.currentTime);
      const captured = capturePoseFromFrame(s.rig, s.activeAnimation, t, {
        name,
        rigRef: s.activeAnimation.rig || "../rig.vstudio.json",
      });

      try {
        const content = serializeDocument(captured);
        const res = await createFile(relPath, content);
        lastSavedHashesRef.current.set(relPath, res.hash);
        const updatedChars = await listCharacters();
        setCharacters(updatedChars);
        const updatedActive = updatedChars.find(
          (c) => c.id === s.activeCharacterId,
        );
        if (updatedActive) {
          await refreshPoseLibrary(updatedActive.poses);
        }
        const fileName = relPath.split("/").pop() ?? relPath;
        showToast(`Saved pose "${name}" (${fileName})`);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`Could not save pose: ${msg}`);
        return false;
      }
    },
    [refreshPoseLibrary, showToast],
  );

  const mirrorActivePoseOrFrame = useCallback((): boolean => {
    const s = stateRef.current;
    // Strict mode isolation: never mutate rig.vstudio.json
    if (!s.rig || s.mode === "rig") {
      return false;
    }

    if (s.mode === "pose") {
      if (!s.activePose) return false;
      const { pose: mirroredPose, result } = mirrorPoseDocument(
        s.rig,
        s.activePose,
      );
      pushUndoSnapshot();
      setActivePose(mirroredPose);
      setPoseDirty(true);
      showToast(
        `Mirrored pose L↔R (${result.swappedPairs.length} pair${result.swappedPairs.length === 1 ? "" : "s"}, ${result.mirroredInPlace.length} center)`,
      );
      return true;
    }

    if (s.mode === "animation") {
      if (!s.activeAnimation) return false;
      const t = roundTime(s.currentTime);
      const res = mirrorAnimationFrame(s.rig, s.activeAnimation, t);
      pushUndoSnapshot();
      setActiveAnimation(res.animation);
      setAnimDirty(true);
      showToast(
        `Mirrored frame @ ${t.toFixed(2)}s L↔R (${res.swappedPairs.length} pair${res.swappedPairs.length === 1 ? "" : "s"}, ${res.keyframesStamped} keyframes)`,
      );
      return true;
    }

    return false;
  }, [pushUndoSnapshot, showToast]);

  // Save only dirty file(s)
  const saveActive = useCallback(async () => {
    const s = stateRef.current;
    const savedPaths: string[] = [];

    try {
      if (s.rigDirty && s.rig && s.rigPath) {
        const content = serializeDocument(s.rig);
        const res = await writeFile(s.rigPath, content);
        lastSavedHashesRef.current.set(s.rigPath, res.hash);
        setRigDirty(false);
        savedPaths.push(s.rigPath);
      }

      if (s.poseDirty && s.activePose && s.activePosePath) {
        const pruned = prunePoseDocument(s.activePose);
        const content = serializeDocument(pruned);
        const res = await writeFile(s.activePosePath, content);
        lastSavedHashesRef.current.set(s.activePosePath, res.hash);
        setActivePose(pruned);
        setPoseDirty(false);
        savedPaths.push(s.activePosePath);
        setPoseLibrary((prev) =>
          prev.map((item) =>
            item.path === s.activePosePath
              ? {
                  ...item,
                  name: pruned.name || item.name,
                  pose: pruned,
                  error: undefined,
                }
              : item,
          ),
        );
      }

      if (s.animDirty && s.activeAnimation && s.activeAnimPath) {
        const pruned = pruneAnimationDocument(s.activeAnimation);
        const content = serializeDocument(pruned);
        const res = await writeFile(s.activeAnimPath, content);
        lastSavedHashesRef.current.set(s.activeAnimPath, res.hash);
        setActiveAnimation(pruned);
        setAnimDirty(false);
        savedPaths.push(s.activeAnimPath);
      }

      if (savedPaths.length > 0) {
        setConflict((curr) =>
          curr && savedPaths.includes(curr.filePath) ? null : curr,
        );
        showToast(`Saved ${savedPaths.join(", ")}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Save failed: ${msg}`);
    }
  }, [showToast]);

  const reloadFromDisk = useCallback(async () => {
    if (!conflict) return;
    const target = conflict;
    setConflict(null);
    if (target.kind === "rig") {
      await loadRigFile(target.filePath);
    } else if (target.kind === "pose") {
      await loadPoseFile(target.filePath, stateRef.current.rigPath);
    } else {
      await loadAnimationFile(target.filePath, stateRef.current.rigPath);
    }
    showToast(`Reloaded ${target.filePath} from disk`);
  }, [conflict, loadAnimationFile, loadPoseFile, loadRigFile, showToast]);

  const keepLocalEdits = useCallback(() => {
    setConflict(null);
  }, []);

  const dismissWarning = useCallback((key: string) => {
    setDismissedWarnings((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const resetViewport = useCallback(() => {
    setViewport({ panX: 0, panY: 0, zoom: 1 });
  }, []);

  const exportCurrentSvg = useCallback(() => {
    const s = stateRef.current;
    if (!s.rig) return;
    const opts =
      s.mode === "pose" && s.activePose
        ? { pose: s.activePose }
        : s.mode === "animation" && s.activeAnimation
          ? { animation: s.activeAnimation, time: s.currentTime }
          : undefined;
    const svg = exportFrameToSvg(s.rig, opts);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const baseName = s.activeCharacterId ?? "character";
    const suffix =
      s.mode === "pose" && s.activePose
        ? slugifyFileName(s.activePose.name, "pose")
        : s.mode === "animation" && s.activeAnimation
          ? `${slugifyFileName(s.activeAnimation.name, "anim")}-${s.currentTime.toFixed(2)}s`
          : "rest";
    a.href = url;
    a.download = `${baseName}-${suffix}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`Exported ${a.download}`);
  }, [showToast]);

  const warnings: EvaluationWarning[] = useMemo(() => {
    if (!evaluation) return [];
    return evaluation.warnings.filter(
      (w) => !dismissedWarnings.has(getWarningKey(w)),
    );
  }, [evaluation, dismissedWarnings]);

  const dirtyFiles = useMemo(() => {
    const files: string[] = [];
    if (rigDirty && rigPath) files.push(rigPath);
    if (poseDirty && activePosePath) files.push(activePosePath);
    if (animDirty && activeAnimPath) files.push(activeAnimPath);
    return files;
  }, [rigDirty, rigPath, poseDirty, activePosePath, animDirty, activeAnimPath]);

  const isDirty = dirtyFiles.length > 0;

  return {
    // Character discovery
    characters,
    activeCharacterId,
    activeCharacter,
    loading,
    loadError,
    selectCharacter,

    // Mode & tool
    mode,
    setMode,
    tool,
    setTool,
    showAllPivots,
    toggleShowAllPivots,
    showBones,
    toggleShowBones,

    // Transient onion skinning (never persisted)
    onionSkinEnabled,
    onionSkinOptions,
    toggleOnionSkin,
    updateOnionSkinOptions,

    // Transient pinned IK targets & pose joint translation locks (never persisted)
    pinnedIkTargets,
    unlockedTranslateNodes,
    isEffectivelyTranslateLocked,
    legIkChains,
    areFeetPinned,
    pinIkChain,
    unpinIkChain,
    setPinKeepLevel,
    togglePinFeet,
    unpinAllIk,
    updatePinnedTargetWorld,
    shiftPinnedTargets,
    toggleNodeTranslateUnlock,
    setNodeTranslateLockAction,

    // Pose Library & Symmetry Mirroring
    poseLibrary,
    applyPoseAtPlayhead,
    saveCurrentFrameAsPose,
    mirrorActivePoseOrFrame,
    mirrorCurrentPoseOrFrame: mirrorActivePoseOrFrame,

    // Documents & dirty flags
    rigPath,
    rig,
    rigDirty,
    activePosePath,
    activePose,
    poseDirty,
    activeAnimPath,
    activeAnimation,
    animDirty,
    isDirty,
    dirtyFiles,

    // Pose & animation selection / creation
    selectPose,
    selectAnimation,
    createPose,
    createAnimation,

    // Selection & evaluation
    selectedNodeId,
    setSelectedNodeId,
    selectedKeyframe,
    setSelectedKeyframe,
    pathSelection,
    setPathSelection,
    penDraft,
    setPenDraft,
    evaluation,

    // Viewport
    viewport,
    setViewport,
    resetViewport,

    // Timeline playback
    currentTime,
    setCurrentTime,
    isPlaying,
    setIsPlaying,
    togglePlay,
    stopPlayback,
    toggleLoop,
    setAnimationDuration,
    setAnimationFps,
    setAnimationStepHold,
    bakeAnimationStepOnTwos,
    bakeSpringIntoAnimation,

    // Mutations
    pushUndoSnapshot,
    updateNodeTransform,
    updateNodeClipBy,
    setRotationConstraint,
    setNodeDeformer,
    addRigIkChain,
    toggleRigIkChain,
    flipRigIkChainBend,
    removeRigIkChain,
    applyIkSolve,
    toggleNodeSlot,
    setSlotVariant,
    clearPoseVariant,
    toggleVisibility,
    renameNode,
    updateStyle,
    movePivot,
    groupSelectedNode,
    ungroupSelectedNode,
    reparentSelectedNode,
    reparentNodeById,
    reorderSelectedNode,
    updateShapePathD,
    convertSelectedToPath,
    addPrimitiveShape,
    deleteNodeById,
    commitPenPath,
    cancelPenDraft,
    upsertKeyframe,
    upsertVariantKeyframe,
    addKeyframeForSelectedNode,
    moveKeyframeTime,
    setKeyframeEasing,
    setKeyframeValue,
    setVariantKeyframeValue,
    deleteKeyframe,

    // History & persistence
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    undo,
    redo,
    saveActive,
    exportCurrentSvg,

    // Banners & diagnostics
    validationError,
    brokenRigError,
    conflict,
    reloadFromDisk,
    keepLocalEdits,
    warnings,
    dismissWarning,
    toastMessage,
    showToast,
  };
}

export type StudioStore = ReturnType<typeof useStudioStore>;
