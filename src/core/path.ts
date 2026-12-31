import type { Point2D, ShapeGeometry } from "./types";

export type HandleMode = "smooth" | "corner";

/**
 * A single vertex in a cubic bezier subpath.
 * `x`, `y`, `inHandle`, and `outHandle` are all absolute coordinates in the
 * owning ShapeNode's local coordinate space.
 */
export interface BezierAnchor {
  x: number;
  y: number;
  /** Incoming cubic control point (C2 of the segment ending at this anchor). */
  inHandle?: Point2D;
  /** Outgoing cubic control point (C1 of the segment starting at this anchor). */
  outHandle?: Point2D;
  handleMode: HandleMode;
}

/**
 * One continuous contour (`M ... [Z]`) within an SVG path.
 */
export interface BezierSubpath {
  anchors: BezierAnchor[];
  closed: boolean;
}

/**
 * Structured, immutable cubic bezier representation of an SVG `d` path string.
 */
export interface EditablePath {
  subpaths: BezierSubpath[];
}

/** Spec-compatible alias for EditablePath. */
export type BezierPath = EditablePath;

export type ParsePathResult =
  | { ok: true; path: EditablePath }
  | { ok: false; error: string };

/**
 * Result of hit-testing a local-space point against all segments of an EditablePath.
 */
export interface PathHitResult {
  subpathIndex: number;
  /** Segment index i connects anchors[i] -> anchors[(i + 1) % anchors.length]. */
  segmentIndex: number;
  /** Curve parameter t in [0, 1] along the matched segment. */
  t: number;
  /** Exact point on the curve at parameter t in local space. */
  point: Point2D;
  /** Euclidean distance from query point to `point` in local space. */
  distance: number;
}

export interface MoveHandleOptions {
  /** When true (e.g. Alt+drag), switches anchor to `"corner"` and leaves opposite handle fixed. */
  breakSmooth?: boolean;
  /** Optional angular snap increment in degrees (e.g. 15 for Shift-snap) relative to the anchor. */
  snapAngleDeg?: number;
}

export interface PathBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

/** Cubic bezier approximation factor for a 90° circular arc: 4 * (sqrt(2) - 1) / 3. */
export const KAPPA = (4 * (Math.SQRT2 - 1)) / 3;

const EPSILON = 1e-6;
const MERGE_EPSILON = 1e-4;
const SMOOTH_DOT_THRESHOLD = -0.999;

/**
 * Formats a coordinate for deterministic SVG `d` output:
 * rounds to at most 2 decimal places, strips trailing zeros, and normalizes `-0` to `0`.
 */
export function formatPathNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return "0";
  }
  const rounded = Number(value.toFixed(2));
  const normalized = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  return String(normalized);
}

function lerpPoint(a: Point2D, b: Point2D, t: number): Point2D {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

function evaluateCubic(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number,
): Point2D {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const c = 3 * mt * t2;
  const d = t2 * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

function vectorAngle(ux: number, uy: number, vx: number, vy: number): number {
  const dot = ux * vx + uy * vy;
  const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (len <= 0) {
    return 0;
  }
  const clamped = Math.max(-1, Math.min(1, dot / len));
  const angle = Math.acos(clamped);
  return ux * vy - uy * vx < 0 ? -angle : angle;
}

interface CubicSegment {
  c1: Point2D;
  c2: Point2D;
  end: Point2D;
}

/**
 * Converts an SVG 1.1 elliptical arc (W3C Appendix F.6) into one or more cubic
 * bezier segments with sweep <= 90 degrees (< 0.001 px radial error).
 */
function arcToCubicSegments(
  x1: number,
  y1: number,
  rxInput: number,
  ryInput: number,
  xAxisRotationDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
): CubicSegment[] {
  let rx = Math.abs(rxInput);
  let ry = Math.abs(ryInput);

  const phi = (xAxisRotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  // F.6.6: Ensure radii are large enough
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const sqrtLambda = Math.sqrt(lambda);
    rx *= sqrtLambda;
    ry *= sqrtLambda;
  }

  // F.6.5.2: Compute center in primed coordinates
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;

  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const sign = largeArcFlag === sweepFlag ? -1 : 1;
  const coef = den === 0 ? 0 : sign * Math.sqrt(num / den);

  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);

  // F.6.5.3: Compute center in original coordinates
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  // F.6.5.5 - F.6.5.6: Compute start angle and sweep angle
  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const theta1 = vectorAngle(1, 0, ux, uy);
  let dTheta = vectorAngle(ux, uy, vx, vy);

  if (sweepFlag === 0 && dTheta > 0) {
    dTheta -= 2 * Math.PI;
  } else if (sweepFlag === 1 && dTheta < 0) {
    dTheta += 2 * Math.PI;
  }

  const maxRadius = Math.max(rx, ry);
  // Error of a cubic approximation to a circular arc of sweep Δθ scales as ~0.0002725 * R * (Δθ / (π/2))^6.
  const baseMaxSegAngle = Math.PI / 2;
  const maxSegAngle =
    maxRadius * 0.0002725 > 0.0008
      ? baseMaxSegAngle / Math.pow((maxRadius * 0.0002725) / 0.0008, 1 / 6)
      : baseMaxSegAngle;
  const numSegments = Math.max(
    1,
    Math.ceil(Math.abs(dTheta) / Math.min(baseMaxSegAngle, maxSegAngle)),
  );
  const segDelta = dTheta / numSegments;
  const alpha = (4 / 3) * Math.tan(segDelta / 4);

  const mapUnitPoint = (px: number, py: number): Point2D => ({
    x: cx + cosPhi * rx * px - sinPhi * ry * py,
    y: cy + sinPhi * rx * px + cosPhi * ry * py,
  });

  const segments: CubicSegment[] = [];
  for (let i = 0; i < numSegments; i += 1) {
    const t1 = theta1 + i * segDelta;
    const t2 = t1 + segDelta;
    const cos1 = Math.cos(t1);
    const sin1 = Math.sin(t1);
    const cos2 = Math.cos(t2);
    const sin2 = Math.sin(t2);

    const c1 = mapUnitPoint(cos1 - alpha * sin1, sin1 + alpha * cos1);
    const c2 = mapUnitPoint(cos2 + alpha * sin2, sin2 - alpha * cos2);
    const end =
      i === numSegments - 1 ? { x: x2, y: y2 } : mapUnitPoint(cos2, sin2);

    segments.push({ c1, c2, end });
  }

  return segments;
}

const VALID_COMMANDS = new Set([
  "M",
  "m",
  "L",
  "l",
  "H",
  "h",
  "V",
  "v",
  "C",
  "c",
  "S",
  "s",
  "Q",
  "q",
  "T",
  "t",
  "A",
  "a",
  "Z",
  "z",
]);

const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/;

function isNumberStart(ch: string | undefined): boolean {
  if (!ch) return false;
  return (
    (ch >= "0" && ch <= "9") || ch === "+" || ch === "-" || ch === "."
  );
}

function inferHandleMode(anchor: BezierAnchor): HandleMode {
  if (!anchor.inHandle || !anchor.outHandle) {
    return "corner";
  }
  const inDx = anchor.inHandle.x - anchor.x;
  const inDy = anchor.inHandle.y - anchor.y;
  const outDx = anchor.outHandle.x - anchor.x;
  const outDy = anchor.outHandle.y - anchor.y;
  const inLen = Math.hypot(inDx, inDy);
  const outLen = Math.hypot(outDx, outDy);
  if (inLen <= EPSILON || outLen <= EPSILON) {
    return "corner";
  }
  const dot = (inDx * outDx + inDy * outDy) / (inLen * outLen);
  return dot <= SMOOTH_DOT_THRESHOLD ? "smooth" : "corner";
}

/**
 * Parses any valid SVG 1.1 `d` path string into an immutable `EditablePath`.
 * Never throws on malformed input; returns `{ ok: false, error }` instead.
 */
export function parseSvgPath(d: string): ParsePathResult {
  if (typeof d !== "string") {
    return { ok: false, error: "SVG path data must be a string." };
  }

  const len = d.length;
  let pos = 0;

  const skipWs = () => {
    while (pos < len && /\s/.test(d[pos])) {
      pos += 1;
    }
  };

  const skipCommaWs = () => {
    skipWs();
    if (pos < len && d[pos] === ",") {
      pos += 1;
      skipWs();
    }
  };

  const readNumber = (context: string): { ok: true; value: number } | { ok: false; error: string } => {
    skipCommaWs();
    if (pos >= len) {
      return {
        ok: false,
        error: `Unexpected end of path while reading number for "${context}" at index ${pos}.`,
      };
    }
    const match = NUMBER_RE.exec(d.slice(pos));
    if (!match) {
      return {
        ok: false,
        error: `Expected number for "${context}" at index ${pos}, found "${d[pos]}".`,
      };
    }
    const raw = match[0];
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      return {
        ok: false,
        error: `Non-finite number "${raw}" for "${context}" at index ${pos}.`,
      };
    }
    pos += raw.length;
    return { ok: true, value };
  };

  const readFlag = (context: string): { ok: true; value: 0 | 1 } | { ok: false; error: string } => {
    skipCommaWs();
    if (pos >= len) {
      return {
        ok: false,
        error: `Unexpected end of path while reading arc flag for "${context}" at index ${pos}.`,
      };
    }
    const ch = d[pos];
    if (ch !== "0" && ch !== "1") {
      return {
        ok: false,
        error: `Expected arc flag (0 or 1) for "${context}" at index ${pos}, found "${ch}".`,
      };
    }
    pos += 1;
    return { ok: true, value: ch === "1" ? 1 : 0 };
  };

  skipWs();
  if (pos >= len) {
    return { ok: false, error: "SVG path data is empty." };
  }

  const firstChar = d[pos];
  if (firstChar !== "M" && firstChar !== "m") {
    return {
      ok: false,
      error: `SVG path must start with "M" or "m", found "${firstChar}" at index ${pos}.`,
    };
  }

  const subpaths: BezierSubpath[] = [];
  let currentSubpath: BezierSubpath | null = null;
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let lastCmd = "";
  let lastCubicCp2: Point2D | null = null;
  let lastQuadCp: Point2D | null = null;

  const ensureOpenSubpath = () => {
    if (!currentSubpath || currentSubpath.closed) {
      currentSubpath = {
        anchors: [{ x: curX, y: curY, handleMode: "corner" }],
        closed: false,
      };
      subpaths.push(currentSubpath);
      startX = curX;
      startY = curY;
    }
  };

  while (pos < len) {
    skipWs();
    if (pos >= len) {
      break;
    }

    const cmdChar = d[pos];
    if (!VALID_COMMANDS.has(cmdChar)) {
      return {
        ok: false,
        error: `Unexpected token "${cmdChar}" at index ${pos}.`,
      };
    }
    pos += 1;

    if (cmdChar === "Z" || cmdChar === "z") {
      if (currentSubpath && currentSubpath.anchors.length > 0) {
        currentSubpath.closed = true;
        if (currentSubpath.anchors.length > 1) {
          const first = currentSubpath.anchors[0];
          const last =
            currentSubpath.anchors[currentSubpath.anchors.length - 1];
          if (Math.hypot(last.x - first.x, last.y - first.y) <= MERGE_EPSILON) {
            if (last.inHandle) {
              first.inHandle = last.inHandle;
            }
            currentSubpath.anchors.pop();
          }
        }
      }
      curX = startX;
      curY = startY;
      lastCmd = cmdChar;
      lastCubicCp2 = null;
      lastQuadCp = null;
      continue;
    }

    let activeCmd = cmdChar;
    let iteration = 0;

    while (true) {
      if (iteration > 0) {
        // Check if another implicit tuple of arguments follows
        const savedPos = pos;
        skipCommaWs();
        if (pos >= len || !isNumberStart(d[pos])) {
          pos = savedPos;
          break;
        }
        // Restoring savedPos is fine; readNumber will skipCommaWs again
        pos = savedPos;
      }

      const isRel = activeCmd === activeCmd.toLowerCase();
      const upper = activeCmd.toUpperCase();

      if (upper === "M") {
        const nx = readNumber(activeCmd);
        if (!nx.ok) return nx;
        const ny = readNumber(activeCmd);
        if (!ny.ok) return ny;

        const targetX = isRel ? curX + nx.value : nx.value;
        const targetY = isRel ? curY + ny.value : ny.value;

        currentSubpath = {
          anchors: [{ x: targetX, y: targetY, handleMode: "corner" }],
          closed: false,
        };
        subpaths.push(currentSubpath);
        curX = targetX;
        curY = targetY;
        startX = targetX;
        startY = targetY;
        lastCmd = activeCmd;
        lastCubicCp2 = null;
        lastQuadCp = null;

        // SVG 1.1: Subsequent coordinate pairs after M/m are treated as implicit L/l
        activeCmd = isRel ? "l" : "L";
      } else if (upper === "L") {
        const nx = readNumber(activeCmd);
        if (!nx.ok) return nx;
        const ny = readNumber(activeCmd);
        if (!ny.ok) return ny;

        ensureOpenSubpath();
        const targetX = isRel ? curX + nx.value : nx.value;
        const targetY = isRel ? curY + ny.value : ny.value;
        currentSubpath!.anchors.push({
          x: targetX,
          y: targetY,
          handleMode: "corner",
        });
        curX = targetX;
        curY = targetY;
        lastCmd = activeCmd;
        lastCubicCp2 = null;
        lastQuadCp = null;
      } else if (upper === "H") {
        const nx = readNumber(activeCmd);
        if (!nx.ok) return nx;

        ensureOpenSubpath();
        const targetX = isRel ? curX + nx.value : nx.value;
        currentSubpath!.anchors.push({
          x: targetX,
          y: curY,
          handleMode: "corner",
        });
        curX = targetX;
        lastCmd = activeCmd;
        lastCubicCp2 = null;
        lastQuadCp = null;
      } else if (upper === "V") {
        const ny = readNumber(activeCmd);
        if (!ny.ok) return ny;

        ensureOpenSubpath();
        const targetY = isRel ? curY + ny.value : ny.value;
        currentSubpath!.anchors.push({
          x: curX,
          y: targetY,
          handleMode: "corner",
        });
        curY = targetY;
        lastCmd = activeCmd;
        lastCubicCp2 = null;
        lastQuadCp = null;
      } else if (upper === "C") {
        const x1 = readNumber(activeCmd);
        if (!x1.ok) return x1;
        const y1 = readNumber(activeCmd);
        if (!y1.ok) return y1;
        const x2 = readNumber(activeCmd);
        if (!x2.ok) return x2;
        const y2 = readNumber(activeCmd);
        if (!y2.ok) return y2;
        const ex = readNumber(activeCmd);
        if (!ex.ok) return ex;
        const ey = readNumber(activeCmd);
        if (!ey.ok) return ey;

        ensureOpenSubpath();
        const c1: Point2D = {
          x: isRel ? curX + x1.value : x1.value,
          y: isRel ? curY + y1.value : y1.value,
        };
        const c2: Point2D = {
          x: isRel ? curX + x2.value : x2.value,
          y: isRel ? curY + y2.value : y2.value,
        };
        const targetX = isRel ? curX + ex.value : ex.value;
        const targetY = isRel ? curY + ey.value : ey.value;

        const prev = currentSubpath!.anchors[currentSubpath!.anchors.length - 1];
        prev.outHandle = c1;
        currentSubpath!.anchors.push({
          x: targetX,
          y: targetY,
          inHandle: c2,
          handleMode: "corner",
        });
        curX = targetX;
        curY = targetY;
        lastCmd = activeCmd;
        lastCubicCp2 = c2;
        lastQuadCp = null;
      } else if (upper === "S") {
        const x2 = readNumber(activeCmd);
        if (!x2.ok) return x2;
        const y2 = readNumber(activeCmd);
        if (!y2.ok) return y2;
        const ex = readNumber(activeCmd);
        if (!ex.ok) return ex;
        const ey = readNumber(activeCmd);
        if (!ey.ok) return ey;

        ensureOpenSubpath();
        const c1: Point2D =
          (lastCmd === "C" ||
            lastCmd === "c" ||
            lastCmd === "S" ||
            lastCmd === "s") &&
          lastCubicCp2
            ? {
                x: 2 * curX - lastCubicCp2.x,
                y: 2 * curY - lastCubicCp2.y,
              }
            : { x: curX, y: curY };

        const c2: Point2D = {
          x: isRel ? curX + x2.value : x2.value,
          y: isRel ? curY + y2.value : y2.value,
        };
        const targetX = isRel ? curX + ex.value : ex.value;
        const targetY = isRel ? curY + ey.value : ey.value;

        const prev = currentSubpath!.anchors[currentSubpath!.anchors.length - 1];
        prev.outHandle = c1;
        currentSubpath!.anchors.push({
          x: targetX,
          y: targetY,
          inHandle: c2,
          handleMode: "corner",
        });
        curX = targetX;
        curY = targetY;
        lastCmd = activeCmd;
        lastCubicCp2 = c2;
        lastQuadCp = null;
      } else if (upper === "Q") {
        const qxRaw = readNumber(activeCmd);
        if (!qxRaw.ok) return qxRaw;
        const qyRaw = readNumber(activeCmd);
        if (!qyRaw.ok) return qyRaw;
        const ex = readNumber(activeCmd);
        if (!ex.ok) return ex;
        const ey = readNumber(activeCmd);
        if (!ey.ok) return ey;

        ensureOpenSubpath();
        const qx = isRel ? curX + qxRaw.value : qxRaw.value;
        const qy = isRel ? curY + qyRaw.value : qyRaw.value;
        const targetX = isRel ? curX + ex.value : ex.value;
        const targetY = isRel ? curY + ey.value : ey.value;

        // Exact quadratic-to-cubic degree elevation
        const c1: Point2D = {
          x: curX + (2 / 3) * (qx - curX),
          y: curY + (2 / 3) * (qy - curY),
        };
        const c2: Point2D = {
          x: targetX + (2 / 3) * (qx - targetX),
          y: targetY + (2 / 3) * (qy - targetY),
        };

        const prev = currentSubpath!.anchors[currentSubpath!.anchors.length - 1];
        prev.outHandle = c1;
        currentSubpath!.anchors.push({
          x: targetX,
          y: targetY,
          inHandle: c2,
          handleMode: "corner",
        });
        curX = targetX;
        curY = targetY;
        lastCmd = activeCmd;
        lastQuadCp = { x: qx, y: qy };
        lastCubicCp2 = null;
      } else if (upper === "T") {
        const ex = readNumber(activeCmd);
        if (!ex.ok) return ex;
        const ey = readNumber(activeCmd);
        if (!ey.ok) return ey;

        ensureOpenSubpath();
        const q: Point2D =
          (lastCmd === "Q" ||
            lastCmd === "q" ||
            lastCmd === "T" ||
            lastCmd === "t") &&
          lastQuadCp
            ? {
                x: 2 * curX - lastQuadCp.x,
                y: 2 * curY - lastQuadCp.y,
              }
            : { x: curX, y: curY };

        const targetX = isRel ? curX + ex.value : ex.value;
        const targetY = isRel ? curY + ey.value : ey.value;

        const c1: Point2D = {
          x: curX + (2 / 3) * (q.x - curX),
          y: curY + (2 / 3) * (q.y - curY),
        };
        const c2: Point2D = {
          x: targetX + (2 / 3) * (q.x - targetX),
          y: targetY + (2 / 3) * (q.y - targetY),
        };

        const prev = currentSubpath!.anchors[currentSubpath!.anchors.length - 1];
        prev.outHandle = c1;
        currentSubpath!.anchors.push({
          x: targetX,
          y: targetY,
          inHandle: c2,
          handleMode: "corner",
        });
        curX = targetX;
        curY = targetY;
        lastCmd = activeCmd;
        lastQuadCp = q;
        lastCubicCp2 = null;
      } else if (upper === "A") {
        const rx = readNumber(activeCmd);
        if (!rx.ok) return rx;
        const ry = readNumber(activeCmd);
        if (!ry.ok) return ry;
        const rot = readNumber(activeCmd);
        if (!rot.ok) return rot;
        const largeArc = readFlag(activeCmd);
        if (!largeArc.ok) return largeArc;
        const sweep = readFlag(activeCmd);
        if (!sweep.ok) return sweep;
        const ex = readNumber(activeCmd);
        if (!ex.ok) return ex;
        const ey = readNumber(activeCmd);
        if (!ey.ok) return ey;

        ensureOpenSubpath();
        const targetX = isRel ? curX + ex.value : ex.value;
        const targetY = isRel ? curY + ey.value : ey.value;

        if (
          Math.abs(targetX - curX) <= EPSILON &&
          Math.abs(targetY - curY) <= EPSILON
        ) {
          // Zero-length arc: omit segment per SVG F.6.2
        } else if (rx.value === 0 || ry.value === 0) {
          // Degenerate zero-radius arc degrades to straight line per SVG F.6.2
          currentSubpath!.anchors.push({
            x: targetX,
            y: targetY,
            handleMode: "corner",
          });
        } else {
          const segments = arcToCubicSegments(
            curX,
            curY,
            rx.value,
            ry.value,
            rot.value,
            largeArc.value,
            sweep.value,
            targetX,
            targetY,
          );
          for (const seg of segments) {
            const prev =
              currentSubpath!.anchors[currentSubpath!.anchors.length - 1];
            prev.outHandle = seg.c1;
            currentSubpath!.anchors.push({
              x: seg.end.x,
              y: seg.end.y,
              inHandle: seg.c2,
              handleMode: "corner",
            });
          }
        }

        curX = targetX;
        curY = targetY;
        lastCmd = activeCmd;
        lastCubicCp2 = null;
        lastQuadCp = null;
      }

      iteration += 1;
    }
  }

  if (subpaths.length === 0) {
    return { ok: false, error: "SVG path contains no subpaths." };
  }

  for (const subpath of subpaths) {
    for (const anchor of subpath.anchors) {
      anchor.handleMode = inferHandleMode(anchor);
    }
  }

  return { ok: true, path: { subpaths } };
}

/**
 * Serializes an `EditablePath` into a deterministic, minimal absolute SVG `d` string
 * using only `M`, `L`, `C`, and `Z` commands formatted to at most 2 decimal places.
 */
export function serializeSvgPath(path: EditablePath): string {
  const parts: string[] = [];

  for (const subpath of path.subpaths) {
    const { anchors, closed } = subpath;
    if (anchors.length === 0) {
      continue;
    }

    const first = anchors[0];
    parts.push(`M ${formatPathNumber(first.x)} ${formatPathNumber(first.y)}`);

    for (let i = 0; i < anchors.length - 1; i += 1) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (a.outHandle || b.inHandle) {
        const c1 = a.outHandle ?? { x: a.x, y: a.y };
        const c2 = b.inHandle ?? { x: b.x, y: b.y };
        parts.push(
          `C ${formatPathNumber(c1.x)} ${formatPathNumber(c1.y)} ${formatPathNumber(c2.x)} ${formatPathNumber(c2.y)} ${formatPathNumber(b.x)} ${formatPathNumber(b.y)}`,
        );
      } else {
        parts.push(`L ${formatPathNumber(b.x)} ${formatPathNumber(b.y)}`);
      }
    }

    if (closed) {
      if (anchors.length >= 2) {
        const last = anchors[anchors.length - 1];
        if (last.outHandle || first.inHandle) {
          const c1 = last.outHandle ?? { x: last.x, y: last.y };
          const c2 = first.inHandle ?? { x: first.x, y: first.y };
          parts.push(
            `C ${formatPathNumber(c1.x)} ${formatPathNumber(c1.y)} ${formatPathNumber(c2.x)} ${formatPathNumber(c2.y)} ${formatPathNumber(first.x)} ${formatPathNumber(first.y)}`,
          );
        }
      }
      parts.push("Z");
    }
  }

  return parts.join(" ");
}

function buildEllipseSubpath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): BezierSubpath {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return {
    closed: true,
    anchors: [
      {
        x: cx,
        y: cy - ry,
        inHandle: { x: cx - kx, y: cy - ry },
        outHandle: { x: cx + kx, y: cy - ry },
        handleMode: "smooth",
      },
      {
        x: cx + rx,
        y: cy,
        inHandle: { x: cx + rx, y: cy - ky },
        outHandle: { x: cx + rx, y: cy + ky },
        handleMode: "smooth",
      },
      {
        x: cx,
        y: cy + ry,
        inHandle: { x: cx + kx, y: cy + ry },
        outHandle: { x: cx - kx, y: cy + ry },
        handleMode: "smooth",
      },
      {
        x: cx - rx,
        y: cy,
        inHandle: { x: cx - rx, y: cy + ky },
        outHandle: { x: cx - rx, y: cy - ky },
        handleMode: "smooth",
      },
    ],
  };
}

/**
 * Converts any `ShapeGeometry` primitive (`rect`, `circle`, `ellipse`, `polygon`,
 * `line`) into an exact `{ kind: "path", d }` geometry. Existing `path` geometries
 * are returned unchanged.
 */
export function primitiveToPathGeometry(
  geometry: ShapeGeometry,
): { kind: "path"; d: string } {
  switch (geometry.kind) {
    case "path":
      return { kind: "path", d: geometry.d };

    case "rect": {
      const { x, y, width, height } = geometry;
      const w = Math.max(0, width);
      const h = Math.max(0, height);
      const rawRx = geometry.rx ?? geometry.ry ?? 0;
      const rawRy = geometry.ry ?? geometry.rx ?? 0;
      const rx = Math.max(0, Math.min(rawRx, w / 2));
      const ry = Math.max(0, Math.min(rawRy, h / 2));

      if (rx <= EPSILON || ry <= EPSILON) {
        const path: EditablePath = {
          subpaths: [
            {
              closed: true,
              anchors: [
                { x, y, handleMode: "corner" },
                { x: x + w, y, handleMode: "corner" },
                { x: x + w, y: y + h, handleMode: "corner" },
                { x, y: y + h, handleMode: "corner" },
              ],
            },
          ],
        };
        return { kind: "path", d: serializeSvgPath(path) };
      }

      const fullRx = Math.abs(rx - w / 2) <= EPSILON;
      const fullRy = Math.abs(ry - h / 2) <= EPSILON;
      if (fullRx && fullRy) {
        return {
          kind: "path",
          d: serializeSvgPath({
            subpaths: [buildEllipseSubpath(x + w / 2, y + h / 2, rx, ry)],
          }),
        };
      }

      const kx = rx * KAPPA;
      const ky = ry * KAPPA;
      const anchors: BezierAnchor[] = [];

      // Top edge
      if (fullRx) {
        anchors.push({
          x: x + rx,
          y,
          inHandle: { x: x + rx - kx, y },
          outHandle: { x: x + rx + kx, y },
          handleMode: "smooth",
        });
      } else {
        anchors.push(
          {
            x: x + rx,
            y,
            inHandle: { x: x + rx - kx, y },
            handleMode: "corner",
          },
          {
            x: x + w - rx,
            y,
            outHandle: { x: x + w - rx + kx, y },
            handleMode: "corner",
          },
        );
      }

      // Right edge
      if (fullRy) {
        anchors.push({
          x: x + w,
          y: y + ry,
          inHandle: { x: x + w, y: y + ry - ky },
          outHandle: { x: x + w, y: y + ry + ky },
          handleMode: "smooth",
        });
      } else {
        anchors.push(
          {
            x: x + w,
            y: y + ry,
            inHandle: { x: x + w, y: y + ry - ky },
            handleMode: "corner",
          },
          {
            x: x + w,
            y: y + h - ry,
            outHandle: { x: x + w, y: y + h - ry + ky },
            handleMode: "corner",
          },
        );
      }

      // Bottom edge
      if (fullRx) {
        anchors.push({
          x: x + w - rx,
          y: y + h,
          inHandle: { x: x + w - rx + kx, y: y + h },
          outHandle: { x: x + w - rx - kx, y: y + h },
          handleMode: "smooth",
        });
      } else {
        anchors.push(
          {
            x: x + w - rx,
            y: y + h,
            inHandle: { x: x + w - rx + kx, y: y + h },
            handleMode: "corner",
          },
          {
            x: x + rx,
            y: y + h,
            outHandle: { x: x + rx - kx, y: y + h },
            handleMode: "corner",
          },
        );
      }

      // Left edge
      if (fullRy) {
        anchors.push({
          x,
          y: y + h - ry,
          inHandle: { x, y: y + h - ry + ky },
          outHandle: { x, y: y + h - ry - ky },
          handleMode: "smooth",
        });
      } else {
        anchors.push(
          {
            x,
            y: y + h - ry,
            inHandle: { x, y: y + h - ry + ky },
            handleMode: "corner",
          },
          {
            x,
            y: y + ry,
            outHandle: { x, y: y + ry - ky },
            handleMode: "corner",
          },
        );
      }

      return {
        kind: "path",
        d: serializeSvgPath({ subpaths: [{ closed: true, anchors }] }),
      };
    }

    case "circle": {
      const r = Math.max(0, geometry.r);
      return {
        kind: "path",
        d: serializeSvgPath({
          subpaths: [buildEllipseSubpath(geometry.cx, geometry.cy, r, r)],
        }),
      };
    }

    case "ellipse": {
      const rx = Math.max(0, geometry.rx);
      const ry = Math.max(0, geometry.ry);
      return {
        kind: "path",
        d: serializeSvgPath({
          subpaths: [buildEllipseSubpath(geometry.cx, geometry.cy, rx, ry)],
        }),
      };
    }

    case "polygon": {
      const nums = geometry.points
        .trim()
        .split(/[\s,]+/)
        .filter((s) => s.length > 0)
        .map(Number)
        .filter((n) => Number.isFinite(n));

      const anchors: BezierAnchor[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        anchors.push({
          x: nums[i],
          y: nums[i + 1],
          handleMode: "corner",
        });
      }

      if (anchors.length === 0) {
        return { kind: "path", d: "M 0 0 Z" };
      }

      return {
        kind: "path",
        d: serializeSvgPath({ subpaths: [{ closed: true, anchors }] }),
      };
    }

    case "line": {
      return {
        kind: "path",
        d: serializeSvgPath({
          subpaths: [
            {
              closed: false,
              anchors: [
                { x: geometry.x1, y: geometry.y1, handleMode: "corner" },
                { x: geometry.x2, y: geometry.y2, handleMode: "corner" },
              ],
            },
          ],
        }),
      };
    }
  }
}

function updateSubpath(
  path: EditablePath,
  subpathIndex: number,
  updater: (subpath: BezierSubpath) => BezierSubpath,
): EditablePath {
  if (subpathIndex < 0 || subpathIndex >= path.subpaths.length) {
    return path;
  }
  const current = path.subpaths[subpathIndex];
  const next = updater(current);
  if (next === current) {
    return path;
  }
  const subpaths = path.subpaths.slice();
  subpaths[subpathIndex] = next;
  return { subpaths };
}

/**
 * Moves an anchor to `nextPos`, shifting its `inHandle` and `outHandle` by the exact same `(Δx, Δy)`.
 */
export function moveAnchor(
  path: EditablePath,
  subpathIndex: number,
  anchorIndex: number,
  nextPos: Point2D,
): EditablePath {
  return updateSubpath(path, subpathIndex, (subpath) => {
    if (anchorIndex < 0 || anchorIndex >= subpath.anchors.length) {
      return subpath;
    }
    const anchor = subpath.anchors[anchorIndex];
    const dx = nextPos.x - anchor.x;
    const dy = nextPos.y - anchor.y;
    const nextAnchor: BezierAnchor = {
      ...anchor,
      x: nextPos.x,
      y: nextPos.y,
      ...(anchor.inHandle
        ? {
            inHandle: {
              x: anchor.inHandle.x + dx,
              y: anchor.inHandle.y + dy,
            },
          }
        : {}),
      ...(anchor.outHandle
        ? {
            outHandle: {
              x: anchor.outHandle.x + dx,
              y: anchor.outHandle.y + dy,
            },
          }
        : {}),
    };
    const anchors = subpath.anchors.slice();
    anchors[anchorIndex] = nextAnchor;
    return { ...subpath, anchors };
  });
}

/**
 * Moves an anchor's `inHandle` or `outHandle`.
 * - If `options?.snapAngleDeg` is positive, snaps handle angle to multiples of `snapAngleDeg` around the anchor.
 * - If `options?.breakSmooth` is true, switches `handleMode` to `"corner"` and leaves the opposite handle untouched.
 * - Otherwise, when `handleMode === "smooth"` and the opposite handle exists, rotates the opposite handle
 *   to remain collinear while preserving its existing length.
 */
export function moveHandle(
  path: EditablePath,
  subpathIndex: number,
  anchorIndex: number,
  which: "in" | "out",
  nextPos: Point2D,
  options?: MoveHandleOptions,
): EditablePath {
  return updateSubpath(path, subpathIndex, (subpath) => {
    if (anchorIndex < 0 || anchorIndex >= subpath.anchors.length) {
      return subpath;
    }
    const anchor = subpath.anchors[anchorIndex];
    let targetPos: Point2D = { x: nextPos.x, y: nextPos.y };

    if (
      options?.snapAngleDeg !== undefined &&
      Number.isFinite(options.snapAngleDeg) &&
      options.snapAngleDeg > 0
    ) {
      const dx = targetPos.x - anchor.x;
      const dy = targetPos.y - anchor.y;
      const dist = Math.hypot(dx, dy);
      if (dist > EPSILON) {
        const stepRad = (options.snapAngleDeg * Math.PI) / 180;
        const snappedAngle = Math.round(Math.atan2(dy, dx) / stepRad) * stepRad;
        targetPos = {
          x: anchor.x + Math.cos(snappedAngle) * dist,
          y: anchor.y + Math.sin(snappedAngle) * dist,
        };
      }
    }

    const nextMode: HandleMode = options?.breakSmooth
      ? "corner"
      : anchor.handleMode;

    let nextIn = anchor.inHandle;
    let nextOut = anchor.outHandle;

    if (which === "in") {
      nextIn = targetPos;
    } else {
      nextOut = targetPos;
    }

    if (nextMode === "smooth") {
      const opp = which === "in" ? anchor.outHandle : anchor.inHandle;
      if (opp) {
        const dx = targetPos.x - anchor.x;
        const dy = targetPos.y - anchor.y;
        const len = Math.hypot(dx, dy);
        const oppLen = Math.hypot(opp.x - anchor.x, opp.y - anchor.y);
        if (len > EPSILON && oppLen > EPSILON) {
          const mirrored: Point2D = {
            x: anchor.x - (dx / len) * oppLen,
            y: anchor.y - (dy / len) * oppLen,
          };
          if (which === "in") {
            nextOut = mirrored;
          } else {
            nextIn = mirrored;
          }
        }
      }
    }

    const nextAnchor: BezierAnchor = {
      ...anchor,
      handleMode: nextMode,
      ...(nextIn ? { inHandle: nextIn } : {}),
      ...(nextOut ? { outHandle: nextOut } : {}),
    };

    const anchors = subpath.anchors.slice();
    anchors[anchorIndex] = nextAnchor;
    return { ...subpath, anchors };
  });
}

/**
 * Splits a segment at parameter `t` in `[0, 1]` using exact de Casteljau subdivision
 * (for cubic segments) or linear interpolation (for straight segments), preserving
 * the exact geometric shape of the path.
 */
export function insertAnchorOnSegment(
  path: EditablePath,
  subpathIndex: number,
  segmentIndex: number,
  t: number,
): { path: EditablePath; insertedAnchorIndex: number } {
  if (subpathIndex < 0 || subpathIndex >= path.subpaths.length) {
    return { path, insertedAnchorIndex: -1 };
  }
  const subpath = path.subpaths[subpathIndex];
  const count = subpath.anchors.length;
  const segCount = subpath.closed ? count : count - 1;
  if (segmentIndex < 0 || segmentIndex >= segCount || count < 2) {
    return { path, insertedAnchorIndex: -1 };
  }

  const clampedT = Math.max(0, Math.min(1, t));
  const aIdx = segmentIndex;
  const bIdx = (segmentIndex + 1) % count;
  const a = subpath.anchors[aIdx];
  const b = subpath.anchors[bIdx];

  const insertAt = segmentIndex + 1;
  const anchors = subpath.anchors.slice();

  if (!a.outHandle && !b.inHandle) {
    const mid = lerpPoint(a, b, clampedT);
    const inserted: BezierAnchor = {
      x: mid.x,
      y: mid.y,
      handleMode: "corner",
    };
    anchors.splice(insertAt, 0, inserted);
  } else {
    const p0: Point2D = { x: a.x, y: a.y };
    const p1: Point2D = a.outHandle ?? p0;
    const p3: Point2D = { x: b.x, y: b.y };
    const p2: Point2D = b.inHandle ?? p3;

    const q0 = lerpPoint(p0, p1, clampedT);
    const q1 = lerpPoint(p1, p2, clampedT);
    const q2 = lerpPoint(p2, p3, clampedT);
    const r0 = lerpPoint(q0, q1, clampedT);
    const r1 = lerpPoint(q1, q2, clampedT);
    const s = lerpPoint(r0, r1, clampedT);

    anchors[aIdx] = { ...a, outHandle: q0 };
    anchors[bIdx] = { ...b, inHandle: q2 };

    const inserted: BezierAnchor = {
      x: s.x,
      y: s.y,
      inHandle: r0,
      outHandle: r1,
      handleMode: "smooth",
    };
    anchors.splice(insertAt, 0, inserted);
  }

  const subpaths = path.subpaths.slice();
  subpaths[subpathIndex] = { ...subpath, anchors };
  return { path: { subpaths }, insertedAnchorIndex: insertAt };
}

/**
 * Deletes an anchor from a subpath.
 * - If the subpath has `<= 2` anchors and there are multiple subpaths, removes that subpath.
 * - If the subpath has `<= 2` anchors and it is the only subpath, returns `path` unchanged.
 */
export function deleteAnchor(
  path: EditablePath,
  subpathIndex: number,
  anchorIndex: number,
): EditablePath {
  if (subpathIndex < 0 || subpathIndex >= path.subpaths.length) {
    return path;
  }
  const subpath = path.subpaths[subpathIndex];
  if (anchorIndex < 0 || anchorIndex >= subpath.anchors.length) {
    return path;
  }

  if (subpath.anchors.length <= 2) {
    if (path.subpaths.length > 1) {
      const subpaths = path.subpaths.slice();
      subpaths.splice(subpathIndex, 1);
      return { subpaths };
    }
    return path;
  }

  const anchors = subpath.anchors.slice();
  anchors.splice(anchorIndex, 1);
  const subpaths = path.subpaths.slice();
  subpaths[subpathIndex] = { ...subpath, anchors };
  return { subpaths };
}

/**
 * Sets an anchor's handle mode to `"smooth"` or `"corner"`.
 * - Switching to `"corner"` preserves existing handle positions.
 * - Switching to `"smooth"` aligns existing handles collinearly, mirrors a single handle,
 *   or synthesizes collinear tangent handles at 25% of adjacent chord lengths when absent.
 */
export function setAnchorHandleMode(
  path: EditablePath,
  subpathIndex: number,
  anchorIndex: number,
  mode: HandleMode,
): EditablePath {
  return updateSubpath(path, subpathIndex, (subpath) => {
    if (anchorIndex < 0 || anchorIndex >= subpath.anchors.length) {
      return subpath;
    }
    const anchor = subpath.anchors[anchorIndex];

    if (mode === "corner") {
      if (anchor.handleMode === "corner") {
        return subpath;
      }
      const anchors = subpath.anchors.slice();
      anchors[anchorIndex] = { ...anchor, handleMode: "corner" };
      return { ...subpath, anchors };
    }

    // mode === "smooth"
    const inVec = anchor.inHandle
      ? { x: anchor.inHandle.x - anchor.x, y: anchor.inHandle.y - anchor.y }
      : null;
    const outVec = anchor.outHandle
      ? { x: anchor.outHandle.x - anchor.x, y: anchor.outHandle.y - anchor.y }
      : null;
    const inLen = inVec ? Math.hypot(inVec.x, inVec.y) : 0;
    const outLen = outVec ? Math.hypot(outVec.x, outVec.y) : 0;

    let nextIn = anchor.inHandle;
    let nextOut = anchor.outHandle;

    if (inLen > EPSILON && outLen > EPSILON && inVec && outVec) {
      // Align opposite collinearly along average tangent direction while preserving lengths
      const inUx = inVec.x / inLen;
      const inUy = inVec.y / inLen;
      const outUx = outVec.x / outLen;
      const outUy = outVec.y / outLen;
      let tx = outUx - inUx;
      let ty = outUy - inUy;
      let tLen = Math.hypot(tx, ty);
      if (tLen <= EPSILON) {
        // Handles were pointing in the exact same direction; use outVec direction
        tx = outUx;
        ty = outUy;
        tLen = 1;
      }
      const ux = tx / tLen;
      const uy = ty / tLen;
      nextOut = { x: anchor.x + ux * outLen, y: anchor.y + uy * outLen };
      nextIn = { x: anchor.x - ux * inLen, y: anchor.y - uy * inLen };
    } else if (outLen > EPSILON && outVec) {
      nextIn = { x: anchor.x - outVec.x, y: anchor.y - outVec.y };
    } else if (inLen > EPSILON && inVec) {
      nextOut = { x: anchor.x - inVec.x, y: anchor.y - inVec.y };
    } else {
      // Synthesize collinear tangent handles at 25% of adjacent chord lengths
      const count = subpath.anchors.length;
      const prev =
        anchorIndex > 0
          ? subpath.anchors[anchorIndex - 1]
          : subpath.closed && count > 1
            ? subpath.anchors[count - 1]
            : null;
      const next =
        anchorIndex < count - 1
          ? subpath.anchors[anchorIndex + 1]
          : subpath.closed && count > 1
            ? subpath.anchors[0]
            : null;

      let tx = 0;
      let ty = 0;
      if (prev && next) {
        tx = next.x - prev.x;
        ty = next.y - prev.y;
      } else if (next) {
        tx = next.x - anchor.x;
        ty = next.y - anchor.y;
      } else if (prev) {
        tx = anchor.x - prev.x;
        ty = anchor.y - prev.y;
      }

      const tLen = Math.hypot(tx, ty);
      if (tLen > EPSILON) {
        const ux = tx / tLen;
        const uy = ty / tLen;
        if (prev) {
          const chordIn = Math.hypot(anchor.x - prev.x, anchor.y - prev.y);
          if (chordIn > EPSILON) {
            nextIn = {
              x: anchor.x - ux * chordIn * 0.25,
              y: anchor.y - uy * chordIn * 0.25,
            };
          }
        }
        if (next) {
          const chordOut = Math.hypot(next.x - anchor.x, next.y - anchor.y);
          if (chordOut > EPSILON) {
            nextOut = {
              x: anchor.x + ux * chordOut * 0.25,
              y: anchor.y + uy * chordOut * 0.25,
            };
          }
        }
      }
    }

    const anchors = subpath.anchors.slice();
    anchors[anchorIndex] = {
      ...anchor,
      handleMode: "smooth",
      ...(nextIn ? { inHandle: nextIn } : {}),
      ...(nextOut ? { outHandle: nextOut } : {}),
    };
    return { ...subpath, anchors };
  });
}

/**
 * Toggles the `closed` state of a subpath.
 */
export function toggleSubpathClosed(
  path: EditablePath,
  subpathIndex: number,
): EditablePath {
  return updateSubpath(path, subpathIndex, (subpath) => ({
    ...subpath,
    closed: !subpath.closed,
  }));
}

const GOLDEN_RATIO_INV = (Math.sqrt(5) - 1) / 2;

/**
 * Finds the closest point on any segment of `path` to `localPoint`.
 * Uses exact projection for straight segments and coarse sampling + golden-section
 * refinement for cubic bezier segments.
 */
export function findClosestPointOnPath(
  path: EditablePath,
  localPoint: Point2D,
  samplesPerSegment = 24,
): PathHitResult | null {
  const samples = Math.max(4, Math.floor(samplesPerSegment));
  let best: PathHitResult | null = null;

  for (let sIdx = 0; sIdx < path.subpaths.length; sIdx += 1) {
    const subpath = path.subpaths[sIdx];
    const count = subpath.anchors.length;
    if (count < 2) {
      continue;
    }
    const segCount = subpath.closed ? count : count - 1;

    for (let segIdx = 0; segIdx < segCount; segIdx += 1) {
      const a = subpath.anchors[segIdx];
      const b = subpath.anchors[(segIdx + 1) % count];

      if (!a.outHandle && !b.inHandle) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const lenSq = dx * dx + dy * dy;
        const t =
          lenSq <= EPSILON * EPSILON
            ? 0
            : Math.max(
                0,
                Math.min(
                  1,
                  ((localPoint.x - a.x) * dx + (localPoint.y - a.y) * dy) /
                    lenSq,
                ),
              );
        const point = { x: a.x + dx * t, y: a.y + dy * t };
        const distance = Math.hypot(
          localPoint.x - point.x,
          localPoint.y - point.y,
        );
        if (!best || distance < best.distance) {
          best = { subpathIndex: sIdx, segmentIndex: segIdx, t, point, distance };
        }
      } else {
        const p0: Point2D = { x: a.x, y: a.y };
        const p1: Point2D = a.outHandle ?? p0;
        const p3: Point2D = { x: b.x, y: b.y };
        const p2: Point2D = b.inHandle ?? p3;

        const distSqAt = (tVal: number): number => {
          const pt = evaluateCubic(p0, p1, p2, p3, tVal);
          const dx = localPoint.x - pt.x;
          const dy = localPoint.y - pt.y;
          return dx * dx + dy * dy;
        };

        let bestT = 0;
        let bestDistSq = Infinity;
        for (let k = 0; k <= samples; k += 1) {
          const tVal = k / samples;
          const dSq = distSqAt(tVal);
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestT = tVal;
          }
        }

        // Local golden-section refinement around bestT
        const step = 1 / samples;
        let lo = Math.max(0, bestT - step);
        let hi = Math.min(1, bestT + step);
        let c = hi - GOLDEN_RATIO_INV * (hi - lo);
        let dVal = lo + GOLDEN_RATIO_INV * (hi - lo);
        let fc = distSqAt(c);
        let fd = distSqAt(dVal);

        for (let iter = 0; iter < 20; iter += 1) {
          if (fc < fd) {
            hi = dVal;
            dVal = c;
            fd = fc;
            c = hi - GOLDEN_RATIO_INV * (hi - lo);
            fc = distSqAt(c);
          } else {
            lo = c;
            c = dVal;
            fc = fd;
            dVal = lo + GOLDEN_RATIO_INV * (hi - lo);
            fd = distSqAt(dVal);
          }
        }

        const refinedT = (lo + hi) / 2;
        const refinedPoint = evaluateCubic(p0, p1, p2, p3, refinedT);
        const distance = Math.hypot(
          localPoint.x - refinedPoint.x,
          localPoint.y - refinedPoint.y,
        );

        if (!best || distance < best.distance) {
          best = {
            subpathIndex: sIdx,
            segmentIndex: segIdx,
            t: refinedT,
            point: refinedPoint,
            distance,
          };
        }
      }
    }
  }

  return best;
}

/**
 * Computes the bounding box enclosing all anchors and control handles of `path`.
 */
export function computePathBounds(path: EditablePath): PathBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let hasPoint = false;

  const include = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    hasPoint = true;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const subpath of path.subpaths) {
    for (const anchor of subpath.anchors) {
      include(anchor.x, anchor.y);
      if (anchor.inHandle) {
        include(anchor.inHandle.x, anchor.inHandle.y);
      }
      if (anchor.outHandle) {
        include(anchor.outHandle.x, anchor.outHandle.y);
      }
    }
  }

  if (!hasPoint) {
    return null;
  }

  const width = maxX - minX;
  const height = maxY - minY;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width,
    height,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
  };
}
