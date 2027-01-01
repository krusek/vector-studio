import { evaluateScene } from "./evaluate";
import { clampRotationToConstraint } from "./ik";
import { applyMatrixToPoint } from "./math";
import { findNodeById } from "./tree";
import type {
  AnimationDocument,
  AnimationTrack,
  NumericAnimationTrack,
  NumericKeyframe,
  RigDocument,
} from "./types";

export interface SpringFollowThroughOptions {
  /** Target GroupNode ID receiving baked `rotation` keyframes. */
  followerNodeId: string;
  /** Source RigNode ID whose evaluated world-space motion drives the spring (must !== followerNodeId). */
  driverNodeId: string;
  /** Spring stiffness constant in (0, 2000]. Default: 120. */
  stiffness?: number;
  /** Velocity damping constant in [0, 200]. Default: 14. */
  damping?: number;
  /** Drive torque multiplier in [-5, 5] (negative inverts sway direction). Default: 0.45. */
  amplitude?: number;
  /** Optional phase lag in [0, 1] (maps to 0..0.25s sample offset). Default: 0. */
  lag?: number;
  /** Sampling rate in Hz before simplification. Defaults to animation.fps. */
  sampleFps?: number;
  /** Ramer-Douglas-Peucker simplification tolerance in degrees (>= 0). Default: 0.15. */
  toleranceDeg?: number;
}

export interface SpringFollowThroughResult {
  /** New AnimationDocument with baked `rotation` track on `followerNodeId` (input never mutated). */
  animation: AnimationDocument;
  /** Number of keyframes written to `followerNodeId`'s rotation track (0 if noMotion). */
  keyframeCount: number;
  /** Maximum absolute deflection in degrees relative to follower's rest rotation. */
  peakDeflectionDeg: number;
  /** True when driver exhibited negligible world-space motion (`max(|drive|) < 1e-6`). */
  noMotion: boolean;
}

/** Alias matching spec FR-006 naming. */
export type BakeSpringResult = SpringFollowThroughResult;

const SUBSTEPS_PER_SAMPLE = 4;
const DRIVE_GAIN = 3.5;

function round4(value: number): number {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
}

function roundTime6(t: number): number {
  const rounded = Math.round(t * 1e6) / 1e6;
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
}

function cloneAnimationDocument(anim: AnimationDocument): AnimationDocument {
  return {
    ...anim,
    tracks: anim.tracks.map((track): AnimationTrack =>
      track.property === "variant"
        ? { ...track, keyframes: track.keyframes.map((kf) => ({ ...kf })) }
        : { ...track, keyframes: track.keyframes.map((kf) => ({ ...kf })) },
    ),
  };
}

interface TimeValueSample {
  time: number;
  value: number;
}

/**
 * Vertical-error Ramer-Douglas-Peucker simplification for linear keyframe tracks.
 * Preserves endpoints and any point whose deviation from linear interpolation
 * exceeds `toleranceDeg`.
 */
function simplifyKeyframesRdp(
  samples: TimeValueSample[],
  toleranceDeg: number,
): TimeValueSample[] {
  if (samples.length <= 2 || toleranceDeg <= 0) {
    return samples;
  }

  const keep = new Uint8Array(samples.length);
  keep[0] = 1;
  keep[samples.length - 1] = 1;

  const recurse = (startIdx: number, endIdx: number) => {
    if (endIdx - startIdx <= 1) {
      return;
    }
    const p0 = samples[startIdx];
    const p1 = samples[endIdx];
    const span = p1.time - p0.time;

    let maxErr = -1;
    let maxIdx = -1;
    for (let i = startIdx + 1; i < endIdx; i += 1) {
      const p = samples[i];
      const frac = span > 0 ? (p.time - p0.time) / span : 0;
      const interp = p0.value + (p1.value - p0.value) * frac;
      const err = Math.abs(p.value - interp);
      if (err > maxErr) {
        maxErr = err;
        maxIdx = i;
      }
    }

    if (maxIdx > startIdx && maxErr > toleranceDeg) {
      keep[maxIdx] = 1;
      recurse(startIdx, maxIdx);
      recurse(maxIdx, endIdx);
    }
  };

  recurse(0, samples.length - 1);

  const out: TimeValueSample[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    if (keep[i]) {
      out.push(samples[i]);
    }
  }
  return out;
}

/**
 * Simulates a damped harmonic oscillator driven by `driverNodeId`'s world-space motion
 * and bakes clean, constraint-clamped `rotation` keyframes onto `followerNodeId`.
 * Runs a `2 * duration` warm-up pass when `animation.loop === true` (`< 0.05°` seam delta).
 * Throws Error on invalid node IDs, non-group follower, self-drive, or out-of-range options.
 */
export function bakeSpringFollowThrough(
  rig: RigDocument,
  animation: AnimationDocument,
  options: SpringFollowThroughOptions,
): SpringFollowThroughResult {
  const { followerNodeId, driverNodeId } = options;

  if (!followerNodeId || typeof followerNodeId !== "string") {
    throw new Error("Spring follow-through requires a non-empty followerNodeId.");
  }
  if (!driverNodeId || typeof driverNodeId !== "string") {
    throw new Error("Spring follow-through requires a non-empty driverNodeId.");
  }
  if (followerNodeId === driverNodeId) {
    throw new Error(
      `followerNodeId and driverNodeId must be distinct nodes (both were "${followerNodeId}").`,
    );
  }

  const followerNode = findNodeById(rig.root, followerNodeId);
  if (!followerNode) {
    throw new Error(`Follower node "${followerNodeId}" not found in rig "${rig.name}".`);
  }
  if (followerNode.type !== "group") {
    throw new Error(
      `Follower node "${followerNodeId}" must be a group node (got "${followerNode.type}").`,
    );
  }

  const driverNode = findNodeById(rig.root, driverNodeId);
  if (!driverNode) {
    throw new Error(`Driver node "${driverNodeId}" not found in rig "${rig.name}".`);
  }

  const stiffness = options.stiffness ?? 120;
  const damping = options.damping ?? 14;
  const amplitude = options.amplitude ?? 0.45;
  const lag = options.lag ?? 0;
  const sampleFps = options.sampleFps ?? animation.fps;
  const toleranceDeg = options.toleranceDeg ?? 0.15;

  if (!Number.isFinite(stiffness) || stiffness <= 0 || stiffness > 2000) {
    throw new Error(
      `Spring stiffness must be a finite number in (0, 2000] (got ${stiffness}).`,
    );
  }
  if (!Number.isFinite(damping) || damping < 0 || damping > 200) {
    throw new Error(
      `Spring damping must be a finite number in [0, 200] (got ${damping}).`,
    );
  }
  if (!Number.isFinite(amplitude) || amplitude < -5 || amplitude > 5) {
    throw new Error(
      `Spring amplitude must be a finite number in [-5, 5] (got ${amplitude}).`,
    );
  }
  if (!Number.isFinite(lag) || lag < 0 || lag > 1) {
    throw new Error(
      `Spring lag must be a finite number in [0, 1] (got ${lag}).`,
    );
  }
  if (!Number.isFinite(sampleFps) || sampleFps <= 0) {
    throw new Error(
      `Spring sampleFps must be a positive finite number (got ${sampleFps}).`,
    );
  }
  if (!Number.isFinite(toleranceDeg) || toleranceDeg < 0) {
    throw new Error(
      `Spring toleranceDeg must be a finite number >= 0 (got ${toleranceDeg}).`,
    );
  }

  const duration = animation.duration;
  const sampleCount = Math.max(2, Math.round(duration * sampleFps));
  const totalSubsteps = sampleCount * SUBSTEPS_PER_SAMPLE;
  const subDt = duration / totalSubsteps;

  // Evaluate driver motion smoothly without stepHold quantization to avoid stairstep acceleration spikes
  const { stepHold: _ignoredStepHold, ...smoothBase } = animation;
  const smoothAnim: AnimationDocument = {
    ...smoothBase,
    tracks: animation.tracks,
  };

  const px = new Float64Array(totalSubsteps + 1);
  const py = new Float64Array(totalSubsteps + 1);
  const theta = new Float64Array(totalSubsteps + 1);

  for (let k = 0; k <= totalSubsteps; k += 1) {
    const t = k === totalSubsteps ? duration : k * subDt;
    const evaluated = evaluateScene(rig, { animation: smoothAnim, time: t });
    const driverEval = evaluated.nodes.get(driverNodeId);
    if (!driverEval) {
      throw new Error(
        `Driver node "${driverNodeId}" was missing from evaluated scene.`,
      );
    }
    const worldPivot = applyMatrixToPoint(
      driverEval.worldMatrix,
      driverEval.node.pivot,
    );
    px[k] = worldPivot.x;
    py[k] = worldPivot.y;
    let deg =
      (Math.atan2(driverEval.worldMatrix.b, driverEval.worldMatrix.a) * 180) /
      Math.PI;
    if (k > 0) {
      // Unwrap angle continuously across +/-180 deg
      const prev = theta[k - 1];
      while (deg - prev > 180) deg -= 360;
      while (deg - prev < -180) deg += 360;
    }
    theta[k] = deg;
  }

  // Check if driver is completely stationary
  let minPx = px[0];
  let maxPx = px[0];
  let minPy = py[0];
  let maxPy = py[0];
  let minTheta = theta[0];
  let maxTheta = theta[0];
  for (let k = 1; k <= totalSubsteps; k += 1) {
    if (px[k] < minPx) minPx = px[k];
    if (px[k] > maxPx) maxPx = px[k];
    if (py[k] < minPy) minPy = py[k];
    if (py[k] > maxPy) maxPy = py[k];
    if (theta[k] < minTheta) minTheta = theta[k];
    if (theta[k] > maxTheta) maxTheta = theta[k];
  }

  const invDt2 = 1 / (subDt * subDt);
  const diag = Math.hypot(rig.canvas.width, rig.canvas.height) || 512;
  const linToDeg = 360 / diag;

  const rawDrive = new Float64Array(totalSubsteps + 1);
  let maxAbsDrive = 0;

  for (let k = 0; k <= totalSubsteps; k += 1) {
    let prevIdx: number;
    let nextIdx: number;
    if (animation.loop) {
      const idx = k % totalSubsteps;
      prevIdx = (idx - 1 + totalSubsteps) % totalSubsteps;
      nextIdx = (idx + 1) % totalSubsteps;
    } else {
      prevIdx = Math.max(0, k - 1);
      nextIdx = Math.min(totalSubsteps, k + 1);
    }

    const ax = (px[nextIdx] - 2 * px[k] + px[prevIdx]) * invDt2;
    const ay = (py[nextIdx] - 2 * py[k] + py[prevIdx]) * invDt2;
    const alpha = (theta[nextIdx] - 2 * theta[k] + theta[prevIdx]) * invDt2;

    const accel = -alpha + (-ax + 0.65 * ay) * linToDeg;
    rawDrive[k] = Number.isFinite(accel) ? accel : 0;
    const absVal = Math.abs(rawDrive[k]);
    if (absVal > maxAbsDrive) {
      maxAbsDrive = absVal;
    }
  }

  const hasPositionMotion = maxPx - minPx >= 1e-6 || maxPy - minPy >= 1e-6;
  const hasAngleMotion = maxTheta - minTheta >= 1e-6;

  if ((!hasPositionMotion && !hasAngleMotion) || maxAbsDrive < 1e-6) {
    return {
      animation: cloneAnimationDocument(animation),
      keyframeCount: 0,
      peakDeflectionDeg: 0,
      noMotion: true,
    };
  }

  // Optional lag offset (0..1 maps to 0..0.25s)
  const lagSteps = Math.round((lag * 0.25) / subDt);
  const sampleDrive = (stepIdx: number): number => {
    let idx = stepIdx - lagSteps;
    if (animation.loop) {
      idx = ((idx % totalSubsteps) + totalSubsteps) % totalSubsteps;
    } else {
      if (idx < 0) idx = 0;
      if (idx > totalSubsteps) idx = totalSubsteps;
    }
    return amplitude * DRIVE_GAIN * rawDrive[idx];
  };

  const restRotation = followerNode.transform.rotation;
  const rotConstraint = followerNode.constraints?.rotation;

  let phi = restRotation;
  let vel = 0;

  // Semi-implicit Euler step
  const stepSpring = (torque: number) => {
    const accel = -stiffness * (phi - restRotation) - damping * vel + torque;
    vel += accel * subDt;
    phi += vel * subDt;
    if (!Number.isFinite(phi) || !Number.isFinite(vel)) {
      phi = restRotation;
      vel = 0;
    }
  };

  // Seamless loop warm-up pass (2 * duration)
  if (animation.loop) {
    const warmupSteps = totalSubsteps * 2;
    for (let s = 0; s < warmupSteps; s += 1) {
      stepSpring(sampleDrive(s % totalSubsteps));
    }
  }

  // Record across [0, duration]
  const recorded: TimeValueSample[] = [];
  for (let m = 0; m <= sampleCount; m += 1) {
    const t = m === sampleCount ? duration : (m * duration) / sampleCount;
    recorded.push({ time: roundTime6(t), value: phi });
    if (m < sampleCount) {
      const baseStep = m * SUBSTEPS_PER_SAMPLE;
      for (let sub = 0; sub < SUBSTEPS_PER_SAMPLE; sub += 1) {
        stepSpring(sampleDrive(baseStep + sub));
      }
    }
  }

  // Ensure exact periodic continuity for looping animations (< 0.05 deg seam)
  if (animation.loop && recorded.length >= 2) {
    const seamDelta = recorded[0].value - recorded[recorded.length - 1].value;
    if (Math.abs(seamDelta) > 1e-6) {
      const denom = recorded.length - 1;
      for (let m = 0; m < recorded.length; m += 1) {
        recorded[m].value += seamDelta * (m / denom);
      }
    }
  }

  // Enforce follower rotation constraint and compute peak deflection
  let peakDeflectionDeg = 0;
  for (let m = 0; m < recorded.length; m += 1) {
    let val = recorded[m].value;
    if (!Number.isFinite(val)) {
      val = restRotation;
    }
    if (rotConstraint) {
      val = clampRotationToConstraint(val, rotConstraint).value;
    }
    recorded[m].value = val;
    const defl = Math.abs(val - restRotation);
    if (defl > peakDeflectionDeg) {
      peakDeflectionDeg = defl;
    }
  }

  // Simplify redundant collinear points while preserving peaks & endpoints
  const simplified = simplifyKeyframesRdp(recorded, toleranceDeg);
  const keyframes: NumericKeyframe[] = simplified.map((sample) => {
    let val = round4(sample.value);
    if (rotConstraint) {
      val = round4(clampRotationToConstraint(val, rotConstraint).value);
    }
    return {
      time: sample.time,
      value: val,
      easing: "linear",
    };
  });

  // Build new immutable AnimationDocument with updated rotation track on followerNodeId
  const cloned = cloneAnimationDocument(animation);
  const existingIdx = cloned.tracks.findIndex(
    (t) => t.nodeId === followerNodeId && t.property === "rotation",
  );
  const nextTrack: NumericAnimationTrack = {
    nodeId: followerNodeId,
    property: "rotation",
    keyframes,
  };
  if (existingIdx >= 0) {
    cloned.tracks[existingIdx] = nextTrack;
  } else {
    cloned.tracks.push(nextTrack);
  }

  return {
    animation: cloned,
    keyframeCount: keyframes.length,
    peakDeflectionDeg: round4(peakDeflectionDeg),
    noMotion: false,
  };
}
