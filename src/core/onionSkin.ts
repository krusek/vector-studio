import type { AnimationDocument } from "./types";

export type OnionSkinMode = "keyframes" | "frames";

export interface OnionSkinOptions {
  /** Number of previous ghost frames to show (integer 0..5, default 2). */
  beforeCount?: number;
  /** Number of next ghost frames to show (integer 0..5, default 1). */
  afterCount?: number;
  /** Sampling strategy: unique animation keyframes or fixed 1/fps steps (default "keyframes"). */
  mode?: OnionSkinMode;
  /** Base opacity for the closest ghost frame (0 < opacity <= 1, default 0.35). */
  opacity?: number;
  /** Hex tint color for previous ("before") ghosts (default "#3b82f6"). */
  beforeTint?: string;
  /** Hex tint color for next ("after") ghosts (default "#22c55e"). */
  afterTint?: string;
}

/** Fully resolved onion-skin configuration with all defaults populated. */
export interface OnionSkinConfig {
  beforeCount: number;
  afterCount: number;
  mode: OnionSkinMode;
  opacity: number;
  beforeTint: string;
  afterTint: string;
}

export const DEFAULT_ONION_SKIN_CONFIG: Readonly<OnionSkinConfig> = {
  beforeCount: 2,
  afterCount: 1,
  mode: "keyframes",
  opacity: 0.35,
  beforeTint: "#3b82f6",
  afterTint: "#22c55e",
};

export interface OnionSkinGhost {
  /** Evaluated animation timestamp in seconds. */
  time: number;
  /** Direction relative to currentTime. */
  direction: "before" | "after";
  /** 1-based distance step from currentTime (1 = closest, N = farthest). */
  step: number;
  /** Distance-attenuated opacity: baseOpacity * ((count - step + 1) / count), rounded to 4 decimals. */
  opacity: number;
  /** Hex tint color for this ghost ("#3b82f6" or "#22c55e" by default). */
  tint: string;
  /**
   * Unique prefix for scoping SVG <clipPath> and <filter> IDs:
   *   "onion-b<step>-" for before ghosts, "onion-a<step>-" for after ghosts.
   */
  idPrefix: string;
}

/** Alias matching spec terminology. */
export type OnionSkinGhostFrame = OnionSkinGhost;

const TIME_EPSILON = 1e-6;
const MIN_COUNT = 0;
const MAX_COUNT = 5;
const FALLBACK_TINT_HEX = "#3b82f6";

function clampCount(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  const rounded = Math.round(value);
  return Math.max(MIN_COUNT, Math.min(MAX_COUNT, rounded));
}

function clampOpacity(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.min(1, value);
}

function normalizeHexOrDefault(
  value: string | undefined,
  fallback: string,
): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

export function resolveOnionSkinConfig(
  options?: OnionSkinOptions,
): OnionSkinConfig {
  const mode: OnionSkinMode =
    options?.mode === "frames" || options?.mode === "keyframes"
      ? options.mode
      : DEFAULT_ONION_SKIN_CONFIG.mode;

  return {
    beforeCount: clampCount(
      options?.beforeCount,
      DEFAULT_ONION_SKIN_CONFIG.beforeCount,
    ),
    afterCount: clampCount(
      options?.afterCount,
      DEFAULT_ONION_SKIN_CONFIG.afterCount,
    ),
    mode,
    opacity: clampOpacity(options?.opacity, DEFAULT_ONION_SKIN_CONFIG.opacity),
    beforeTint: normalizeHexOrDefault(
      options?.beforeTint,
      DEFAULT_ONION_SKIN_CONFIG.beforeTint,
    ),
    afterTint: normalizeHexOrDefault(
      options?.afterTint,
      DEFAULT_ONION_SKIN_CONFIG.afterTint,
    ),
  };
}

function areLoopEquivalent(a: number, b: number, duration: number): boolean {
  if (Math.abs(a - b) <= TIME_EPSILON) {
    return true;
  }
  const aAtSeam =
    Math.abs(a) <= TIME_EPSILON || Math.abs(a - duration) <= TIME_EPSILON;
  const bAtSeam =
    Math.abs(b) <= TIME_EPSILON || Math.abs(b - duration) <= TIME_EPSILON;
  return aAtSeam && bAtSeam;
}

function collectUniqueKeyframeTimes(animation: AnimationDocument): number[] {
  const rawTimes: number[] = [];
  for (const track of animation.tracks) {
    for (const kf of track.keyframes) {
      if (Number.isFinite(kf.time)) {
        rawTimes.push(kf.time);
      }
    }
  }
  if (rawTimes.length === 0) {
    return [];
  }
  rawTimes.sort((a, b) => a - b);
  const unique: number[] = [rawTimes[0]];
  for (let i = 1; i < rawTimes.length; i += 1) {
    if (Math.abs(rawTimes[i] - unique[unique.length - 1]) > TIME_EPSILON) {
      unique.push(rawTimes[i]);
    }
  }
  return unique;
}

function normalizeTimeValue(t: number): number {
  const rounded = Number(t.toFixed(6));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function sampleKeyframeDirection(
  uniqueTimes: number[],
  currentTime: number,
  duration: number,
  loop: boolean,
  direction: "before" | "after",
  count: number,
): number[] {
  if (count <= 0 || uniqueTimes.length === 0) {
    return [];
  }

  if (!loop) {
    const candidates =
      direction === "before"
        ? uniqueTimes.filter((t) => t < currentTime - TIME_EPSILON).reverse()
        : uniqueTimes.filter((t) => t > currentTime + TIME_EPSILON);
    return candidates.slice(0, count);
  }

  const refTime =
    currentTime >= -TIME_EPSILON && currentTime <= duration + TIME_EPSILON
      ? currentTime
      : ((currentTime % duration) + duration) % duration;

  const primary =
    direction === "before"
      ? uniqueTimes.filter((t) => t < refTime - TIME_EPSILON).reverse()
      : uniqueTimes.filter((t) => t > refTime + TIME_EPSILON);
  const wrapped =
    direction === "before" ? [...uniqueTimes].reverse() : uniqueTimes;

  const selected: number[] = [];
  for (const candidate of [...primary, ...wrapped]) {
    if (selected.length >= count) {
      break;
    }
    if (areLoopEquivalent(candidate, refTime, duration)) {
      continue;
    }
    if (selected.some((s) => areLoopEquivalent(candidate, s, duration))) {
      continue;
    }
    selected.push(candidate);
  }

  return selected;
}

function sampleFrameDirection(
  currentTime: number,
  duration: number,
  fps: number,
  loop: boolean,
  direction: "before" | "after",
  count: number,
): number[] {
  if (count <= 0) {
    return [];
  }

  const stepSeconds = 1 / fps;
  const sign = direction === "before" ? -1 : 1;
  const selected: number[] = [];

  for (let i = 1; i <= count; i += 1) {
    const raw = currentTime + sign * i * stepSeconds;
    if (!loop) {
      if (raw < -TIME_EPSILON || raw > duration + TIME_EPSILON) {
        continue;
      }
      let clamped = raw;
      if (Math.abs(clamped) <= TIME_EPSILON) {
        clamped = 0;
      } else if (Math.abs(clamped - duration) <= TIME_EPSILON) {
        clamped = duration;
      }
      if (Math.abs(clamped - currentTime) <= TIME_EPSILON) {
        continue;
      }
      if (selected.some((s) => Math.abs(s - clamped) <= TIME_EPSILON)) {
        continue;
      }
      selected.push(normalizeTimeValue(clamped));
    } else {
      let wrapped = ((raw % duration) + duration) % duration;
      if (Math.abs(wrapped - duration) <= TIME_EPSILON) {
        wrapped = 0;
      }
      if (areLoopEquivalent(wrapped, currentTime, duration)) {
        continue;
      }
      if (selected.some((s) => areLoopEquivalent(wrapped, s, duration))) {
        continue;
      }
      selected.push(normalizeTimeValue(wrapped));
    }
  }

  return selected;
}

function computeDistanceOpacity(
  baseOpacity: number,
  step: number,
  count: number,
): number {
  const denom = Math.max(1, count);
  const ratio = (denom - step + 1) / denom;
  return Number((baseOpacity * ratio).toFixed(4));
}

/**
 * Computes deterministic onion-skin ghost descriptors for `animation` at `currentTime`,
 * sorted in paint order (farthest step first, "before" before "after" at equal step).
 */
export function computeOnionSkinGhosts(
  animation: AnimationDocument,
  currentTime: number,
  options?: OnionSkinOptions,
): OnionSkinGhost[] {
  if (
    !Number.isFinite(animation.duration) ||
    animation.duration <= 0 ||
    !Number.isFinite(currentTime)
  ) {
    return [];
  }

  const config = resolveOnionSkinConfig(options);
  if (config.beforeCount === 0 && config.afterCount === 0) {
    return [];
  }

  let beforeTimes: number[];
  let afterTimes: number[];

  if (config.mode === "keyframes") {
    const uniqueTimes = collectUniqueKeyframeTimes(animation);
    if (uniqueTimes.length === 0) {
      return [];
    }
    beforeTimes = sampleKeyframeDirection(
      uniqueTimes,
      currentTime,
      animation.duration,
      animation.loop,
      "before",
      config.beforeCount,
    );
    afterTimes = sampleKeyframeDirection(
      uniqueTimes,
      currentTime,
      animation.duration,
      animation.loop,
      "after",
      config.afterCount,
    );
  } else {
    const fps =
      Number.isFinite(animation.fps) && animation.fps > 0 ? animation.fps : 24;
    beforeTimes = sampleFrameDirection(
      currentTime,
      animation.duration,
      fps,
      animation.loop,
      "before",
      config.beforeCount,
    );
    afterTimes = sampleFrameDirection(
      currentTime,
      animation.duration,
      fps,
      animation.loop,
      "after",
      config.afterCount,
    );
  }

  const ghosts: OnionSkinGhost[] = [];

  for (let idx = 0; idx < beforeTimes.length; idx += 1) {
    const step = idx + 1;
    ghosts.push({
      time: beforeTimes[idx],
      direction: "before",
      step,
      opacity: computeDistanceOpacity(config.opacity, step, config.beforeCount),
      tint: config.beforeTint,
      idPrefix: `onion-b${step}-`,
    });
  }

  for (let idx = 0; idx < afterTimes.length; idx += 1) {
    const step = idx + 1;
    ghosts.push({
      time: afterTimes[idx],
      direction: "after",
      step,
      opacity: computeDistanceOpacity(config.opacity, step, config.afterCount),
      tint: config.afterTint,
      idPrefix: `onion-a${step}-`,
    });
  }

  // Paint order: farthest step first; "before" before "after" at equal step.
  ghosts.sort((a, b) => {
    if (a.step !== b.step) {
      return b.step - a.step;
    }
    if (a.direction !== b.direction) {
      return a.direction === "before" ? -1 : 1;
    }
    return a.time - b.time;
  });

  return ghosts;
}

function parseHexRgb(hexColor: string): [number, number, number] | null {
  const trimmed = hexColor.trim();
  const shortMatch = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(trimmed);
  if (shortMatch) {
    const r = parseInt(shortMatch[1] + shortMatch[1], 16) / 255;
    const g = parseInt(shortMatch[2] + shortMatch[2], 16) / 255;
    const b = parseInt(shortMatch[3] + shortMatch[3], 16) / 255;
    return [r, g, b];
  }
  const longMatch = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(
    trimmed,
  );
  if (longMatch) {
    const r = parseInt(longMatch[1], 16) / 255;
    const g = parseInt(longMatch[2], 16) / 255;
    const b = parseInt(longMatch[3], 16) / 255;
    return [r, g, b];
  }
  return null;
}

function formatMatrixNumber(n: number): string {
  const rounded = Number(n.toFixed(6));
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/**
 * Builds a 20-value sRGB <feColorMatrix type="matrix"> string that tints source
 * artwork toward `hexColor` while preserving luminance contrast and alpha (A' = A).
 * Compatible with both modern browsers and `@resvg/resvg-js`.
 *
 * Matrix formula for normalized tint (tr, tg, tb) in [0, 1]:
 *   L = 0.299*R + 0.587*G + 0.114*B
 *   c_out = (0.35 + 0.65 * L) * c_tint
 *   A' = 1*A
 *
 * Falls back to "#3b82f6" if `hexColor` is malformed.
 */
export function buildOnionSkinTintFilterMatrix(hexColor: string): string {
  const rgb =
    parseHexRgb(hexColor) ?? parseHexRgb(FALLBACK_TINT_HEX) ?? [0.231373, 0.509804, 0.964706];
  const [tr, tg, tb] = rgb;

  const lumScale = 0.65;
  const baseBias = 0.35;
  const lr = 0.299;
  const lg = 0.587;
  const lb = 0.114;

  const values = [
    lumScale * tr * lr,
    lumScale * tr * lg,
    lumScale * tr * lb,
    0,
    baseBias * tr,
    lumScale * tg * lr,
    lumScale * tg * lg,
    lumScale * tg * lb,
    0,
    baseBias * tg,
    lumScale * tb * lr,
    lumScale * tb * lg,
    lumScale * tb * lb,
    0,
    baseBias * tb,
    0,
    0,
    0,
    1,
    0,
  ];

  return values.map(formatMatrixNumber).join(" ");
}
