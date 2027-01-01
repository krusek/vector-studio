import {
  NAMED_EASING_TYPES,
  type AnimationDocument,
  type AnimationTrack,
  type CubicBezierEasing,
  type EasingType,
  type NamedEasingType,
  type NumericAnimationTrack,
  type NumericKeyframe,
} from "./types";

export interface CubicBezierParams {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type EasingPresetName =
  | "snappy"
  | "overshoot"
  | "anticipate"
  | "bounceOut";

export const EASING_PRESETS: Readonly<Record<EasingPresetName, CubicBezierEasing>> = {
  snappy: "cubic-bezier(0.2,0.9,0.2,1)",
  overshoot: "cubic-bezier(0.34,1.56,0.64,1)",
  anticipate: "cubic-bezier(0.36,-0.45,0.66,1)",
  bounceOut: "cubic-bezier(0.22,1.35,0.36,1)",
} as const;

/** Coordinate bounds enforced by parser, schema, and UI handles. */
export const CUBIC_BEZIER_X_MIN = 0;
export const CUBIC_BEZIER_X_MAX = 1;
export const CUBIC_BEZIER_Y_MIN = -2;
export const CUBIC_BEZIER_Y_MAX = 3;

const NAMED_EASING_SET = new Set<string>(NAMED_EASING_TYPES);

const CUBIC_BEZIER_REGEX =
  /^\s*cubic-bezier\(\s*([^,\s()]+)\s*,\s*([^,\s()]+)\s*,\s*([^,\s()]+)\s*,\s*([^,\s()]+)\s*\)\s*$/;

const STRICT_FLOAT_REGEX = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function parseStrictFiniteNumber(token: string): number | null {
  if (!STRICT_FLOAT_REGEX.test(token)) {
    return null;
  }
  const n = Number(token);
  return Number.isFinite(n) ? n : null;
}

function round4(value: number): number {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
}

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Parses `cubic-bezier(x1, y1, x2, y2)` with optional whitespace.
 * Enforces finite `x1, x2 in [0, 1]` and `y1, y2 in [-2, 3]`.
 * Returns `null` if malformed or out of bounds.
 */
export function parseCubicBezier(easing: string): CubicBezierParams | null {
  if (typeof easing !== "string") {
    return null;
  }
  const match = CUBIC_BEZIER_REGEX.exec(easing);
  if (!match) {
    return null;
  }
  const x1 = parseStrictFiniteNumber(match[1]);
  const y1 = parseStrictFiniteNumber(match[2]);
  const x2 = parseStrictFiniteNumber(match[3]);
  const y2 = parseStrictFiniteNumber(match[4]);
  if (x1 === null || y1 === null || x2 === null || y2 === null) {
    return null;
  }
  if (
    x1 < CUBIC_BEZIER_X_MIN ||
    x1 > CUBIC_BEZIER_X_MAX ||
    x2 < CUBIC_BEZIER_X_MIN ||
    x2 > CUBIC_BEZIER_X_MAX ||
    y1 < CUBIC_BEZIER_Y_MIN ||
    y1 > CUBIC_BEZIER_Y_MAX ||
    y2 < CUBIC_BEZIER_Y_MIN ||
    y2 > CUBIC_BEZIER_Y_MAX
  ) {
    return null;
  }
  return { x1, y1, x2, y2 };
}

/**
 * Formats a canonical compact cubic-bezier string `cubic-bezier(x1,y1,x2,y2)`
 * with at most 4 decimal places, no `-0`, and no spaces.
 */
export function formatCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): CubicBezierEasing {
  return `cubic-bezier(${round4(x1)},${round4(y1)},${round4(x2)},${round4(y2)})` as CubicBezierEasing;
}

/**
 * Type guard validating named easings and in-bounds `cubic-bezier(...)` strings.
 */
export function isValidEasing(value: string): value is EasingType {
  if (typeof value !== "string") {
    return false;
  }
  if (NAMED_EASING_SET.has(value)) {
    return true;
  }
  return parseCubicBezier(value) !== null;
}

/**
 * Evaluates cubic-bezier(x1, y1, x2, y2) at normalized time `u` in `[0, 1]`.
 * Uses hybrid Newton-Raphson (up to 8 iterations) + guaranteed monotonic bisection
 * fallback to achieve `< 1e-5` precision across all curves.
 * Output is unclamped to support anticipation (`< 0`) and overshoot (`> 1`).
 */
export function evaluateCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  u: number,
): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;

  // Linear fast-path
  if (Math.abs(x1 - y1) < 1e-9 && Math.abs(x2 - y2) < 1e-9) {
    return u;
  }

  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;

  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;

  const sampleX = (s: number): number => ((ax * s + bx) * s + cx) * s;
  const sampleY = (s: number): number => ((ay * s + by) * s + cy) * s;
  const sampleDerivX = (s: number): number => (3 * ax * s + 2 * bx) * s + cx;

  // Newton-Raphson pass (up to 8 iterations)
  let s = u;
  let converged = false;
  for (let i = 0; i < 8; i += 1) {
    const xErr = sampleX(s) - u;
    if (Math.abs(xErr) < 1e-7) {
      converged = true;
      break;
    }
    const dx = sampleDerivX(s);
    if (Math.abs(dx) < 1e-6) {
      break;
    }
    const nextS = s - xErr / dx;
    if (nextS < 0 || nextS > 1) {
      break;
    }
    s = nextS;
  }

  // Monotonic bisection fallback for steep/flat tangents
  if (!converged) {
    let lo = 0;
    let hi = 1;
    s = u;
    for (let i = 0; i < 32; i += 1) {
      const mid = 0.5 * (lo + hi);
      const xErr = sampleX(mid) - u;
      s = mid;
      if (Math.abs(xErr) < 1e-7 || hi - lo < 1e-9) {
        break;
      }
      if (xErr < 0) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
  }

  return sampleY(s);
}

/**
 * Evaluates a named or `cubic-bezier(...)` easing curve for `t` in `[0, 1]`.
 */
export function evaluateEasing(type: EasingType, t: number): number {
  const u = clamp01(t);
  switch (type as NamedEasingType) {
    case "linear":
      return u;
    case "easeIn":
      return u * u;
    case "easeOut":
      return 1 - (1 - u) * (1 - u);
    case "easeInOut":
      return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    case "step":
      return u >= 1 ? 1 : 0;
    default: {
      const parsed = parseCubicBezier(type);
      if (parsed) {
        return evaluateCubicBezier(
          parsed.x1,
          parsed.y1,
          parsed.x2,
          parsed.y2,
          u,
        );
      }
      return u;
    }
  }
}

/**
 * Quantizes evaluation time for "Animate on Ns" stepping.
 * - `stepHold <= 1` or `undefined`: returns exact `time`.
 * - `loop === false && time >= duration - 1e-9`: returns exact `duration`.
 * - `loop === true && time > duration`: wraps modulo `duration` first.
 * - Otherwise: `Math.min(duration, Math.floor((t * fps + 1e-9) / stepHold) * stepHold / fps)`.
 */
export function quantizeAnimationTime(
  time: number,
  fps: number,
  stepHold: number | undefined,
  duration: number,
  loop: boolean,
): number {
  if (
    stepHold === undefined ||
    !Number.isFinite(stepHold) ||
    stepHold <= 1 ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    return time;
  }

  if (!loop && time >= duration - 1e-9) {
    return duration;
  }

  let t = time;
  if (loop) {
    if (time > duration || time < 0) {
      t = ((time % duration) + duration) % duration;
    }
  } else if (time < 0) {
    t = 0;
  }

  const stepIndex = Math.floor((t * fps + 1e-9) / stepHold);
  return Math.min(duration, (stepIndex * stepHold) / fps);
}

function sampleNumericTrackLocal(
  track: NumericAnimationTrack,
  time: number,
): number | undefined {
  if (track.keyframes.length === 0) {
    return undefined;
  }
  const sorted = [...track.keyframes].sort((a, b) => a.time - b.time);
  if (time <= sorted[0].time) {
    return sorted[0].value;
  }
  const last = sorted[sorted.length - 1];
  if (time >= last.time) {
    return last.value;
  }
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const k0 = sorted[i];
    const k1 = sorted[i + 1];
    if (time >= k0.time && time <= k1.time) {
      const span = k1.time - k0.time;
      if (span <= 0) {
        return k1.value;
      }
      const rawT = (time - k0.time) / span;
      const easedT = evaluateEasing(k0.easing ?? "linear", rawT);
      return k0.value + (k1.value - k0.value) * easedT;
    }
  }
  return last.value;
}

function roundTime6(t: number): number {
  const rounded = Math.round(t * 1e6) / 1e6;
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
}

/**
 * Returns a new `AnimationDocument` with numeric tracks baked to deduplicated `"step"`
 * keyframes at `stepHold / fps` intervals, `stepHold` cleared, and `variant` tracks preserved.
 * Never mutates the input document.
 */
export function bakeStepOnTwos(
  animation: AnimationDocument,
  stepHold = 2,
): AnimationDocument {
  if (!Number.isFinite(stepHold) || !Number.isInteger(stepHold) || stepHold < 1) {
    throw new Error(
      `stepHold must be a finite integer >= 1 (received ${stepHold}).`,
    );
  }

  const stepSec = stepHold / animation.fps;
  const sampleTimes: number[] = [];
  for (let k = 0; ; k += 1) {
    const t = k * stepSec;
    if (t > animation.duration + 1e-9) {
      break;
    }
    const clamped = Math.min(animation.duration, t);
    sampleTimes.push(roundTime6(clamped));
    if (clamped >= animation.duration - 1e-9) {
      break;
    }
  }

  if (
    !animation.loop &&
    sampleTimes.length > 0 &&
    animation.duration - sampleTimes[sampleTimes.length - 1] > 1e-6
  ) {
    sampleTimes.push(roundTime6(animation.duration));
  }

  const bakedTracks: AnimationTrack[] = animation.tracks.map(
    (track): AnimationTrack => {
      if (track.property === "variant") {
        return {
          ...track,
          keyframes: track.keyframes.map((kf) => ({ ...kf })),
        };
      }

      const bakedKeyframes: NumericKeyframe[] = [];
      let prevValue: number | undefined;
      for (const t of sampleTimes) {
        const sampled = sampleNumericTrackLocal(track, t);
        if (sampled === undefined) {
          continue;
        }
        const roundedVal = Math.round(sampled * 10000) / 10000;
        const cleanVal = Object.is(roundedVal, -0) ? 0 : roundedVal;
        if (prevValue === undefined || Math.abs(cleanVal - prevValue) >= 1e-6) {
          bakedKeyframes.push({
            time: t,
            value: cleanVal,
            easing: "step",
          });
          prevValue = cleanVal;
        }
      }

      return {
        ...track,
        keyframes: bakedKeyframes,
      };
    },
  );

  const { stepHold: _removed, ...rest } = animation;
  return {
    ...rest,
    tracks: bakedTracks,
  };
}
