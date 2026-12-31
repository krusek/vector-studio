import type {
  AnimationDocument,
  PartialTransform2D,
  PoseDocument,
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
 * Preserves any unknown passthrough metadata fields on the PoseDocument.
 */
export function prunePoseDocument(pose: PoseDocument): PoseDocument {
  const cleanedNodes: Record<string, PartialTransform2D> = {};
  for (const [nodeId, override] of Object.entries(pose.nodes)) {
    const cleanedOverride: PartialTransform2D = {};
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
 * Removes tracks with zero keyframes and sorts keyframes by ascending time.
 * Preserves any unknown passthrough metadata fields on the AnimationDocument.
 */
export function pruneAnimationDocument(
  anim: AnimationDocument,
): AnimationDocument {
  const cleanedTracks = anim.tracks
    .filter((track) => track.keyframes.length > 0)
    .map((track) => ({
      ...track,
      keyframes: [...track.keyframes].sort((a, b) => a.time - b.time),
    }));

  return {
    ...anim,
    tracks: cleanedTracks,
  };
}
