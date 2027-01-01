import type {
  AnimationDocument,
  AnimationTrack,
  PoseDocument,
  PoseNodeOverride,
  RigDocument,
} from "./types";

/**
 * Deterministic 2-space JSON serialization with a trailing newline.
 * Preserves key insertion order and any passthrough unknown metadata fields.
 */
export function serializeDocument(
  doc: RigDocument | PoseDocument | AnimationDocument | Record<string, unknown>,
): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/**
 * Removes empty node override objects from a PoseDocument without mutating the input.
 * Retains variant-only overrides and preserves any unknown passthrough metadata fields.
 */
export function prunePoseDocument(pose: PoseDocument): PoseDocument {
  const cleanedNodes: Record<string, PoseNodeOverride> = {};
  for (const [nodeId, override] of Object.entries(pose.nodes)) {
    const cleanedOverride: PoseNodeOverride = {};
    let hasKey = false;
    for (const [k, v] of Object.entries(override)) {
      if (v !== undefined) {
        (cleanedOverride as Record<string, unknown>)[k] = v;
        hasKey = true;
      }
    }
    if (hasKey) {
      cleanedNodes[nodeId] = cleanedOverride;
    }
  }
  return {
    ...pose,
    nodes: cleanedNodes,
  };
}

/**
 * Removes tracks with zero keyframes, sorts keyframes by ascending time,
 * and omits `easing` from saved variant keyframes while preserving passthrough metadata.
 */
export function pruneAnimationDocument(
  anim: AnimationDocument,
): AnimationDocument {
  const cleanedTracks: AnimationTrack[] = anim.tracks
    .filter((track) => track.keyframes.length > 0)
    .map((track): AnimationTrack => {
      if (track.property === "variant") {
        const sortedVariantKeyframes = [...track.keyframes]
          .sort((a, b) => a.time - b.time)
          .map((kf) => {
            const { easing: _easing, ...rest } = kf;
            return rest;
          });
        return {
          ...track,
          keyframes: sortedVariantKeyframes,
        };
      }
      return {
        ...track,
        keyframes: [...track.keyframes].sort((a, b) => a.time - b.time),
      };
    });

  if (anim.stepHold === undefined || anim.stepHold <= 1) {
    const { stepHold: _omitted, ...rest } = anim;
    return {
      ...rest,
      tracks: cleanedTracks,
    };
  }

  return {
    ...anim,
    tracks: cleanedTracks,
  };
}
