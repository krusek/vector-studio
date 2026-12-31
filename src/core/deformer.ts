import {
  applyMatrixToPoint,
  invertMatrix,
  multiplyMatrices,
} from "./math";
import {
  parseSvgPath,
  serializeSvgPath,
  type BezierAnchor,
  type BezierSubpath,
} from "./path";
import type { Matrix2D, Point2D } from "./types";

export const DEFAULT_DEFORMER_FALLOFF = 1.0;

const GAUSSIAN_SIGMA_BASE = 0.55;
const EPSILON = 1e-12;

export interface DeformerBoneSample {
  id: string;
  /** Bone's local pivot coordinates. */
  pivot: Point2D;
  /** Bone's worldMatrix at rest pose. */
  restWorldMatrix: Matrix2D;
  /** Bone's worldMatrix at the current evaluated pose/frame. */
  currentWorldMatrix: Matrix2D;
}

export type DeformPathResult =
  | { ok: true; d: string }
  | { ok: false; reason: string };

/**
 * Projects a 2D point onto a polyline of >= 2 vertices and returns the continuous
 * parameter `u` in `[0, polyline.length - 1]` corresponding to the closest point.
 */
export function projectPointOntoPolyline(
  point: Point2D,
  polyline: readonly Point2D[],
): number {
  if (polyline.length <= 1) {
    return 0;
  }

  let bestU = 0;
  let bestDistSq = Infinity;

  for (let k = 0; k < polyline.length - 1; k += 1) {
    const a = polyline[k];
    const b = polyline[k + 1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;

    let t = 0;
    if (lenSq > EPSILON) {
      const rawT = ((point.x - a.x) * abx + (point.y - a.y) * aby) / lenSq;
      t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;
    }

    const projX = a.x + t * abx;
    const projY = a.y + t * aby;
    const dx = point.x - projX;
    const dy = point.y - projY;
    const distSq = dx * dx + dy * dy;

    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestU = k + t;
    }
  }

  return bestU;
}

/**
 * Deforms an SVG path `d` string via Linear Blend Skinning across >= 2 bones.
 * - Transforms rest local points -> rest world -> LBS blended world -> current shape local.
 * - Applies identically to anchors, inHandle, and outHandle across all subpaths.
 * - Returns `{ ok: false, reason }` without throwing on invalid path data, < 2 bones,
 *   or non-invertible (|det| < 1e-12) rest/shape matrices.
 */
export function deformPathByBones(
  pathD: string,
  shapeRestWorldMatrix: Matrix2D,
  shapeCurrentWorldMatrix: Matrix2D,
  bones: readonly DeformerBoneSample[],
  falloff = DEFAULT_DEFORMER_FALLOFF,
): DeformPathResult {
  if (bones.length < 2) {
    return {
      ok: false,
      reason: `Curve deformer requires at least 2 bones (got ${bones.length}).`,
    };
  }

  if (!Number.isFinite(falloff) || falloff <= 0) {
    return {
      ok: false,
      reason: `Curve deformer falloff must be a positive finite number (got ${falloff}).`,
    };
  }

  const parsed = parseSvgPath(pathD);
  if (!parsed.ok) {
    return {
      ok: false,
      reason: `Failed to parse SVG path data: ${parsed.error}`,
    };
  }

  const invShapeCurrent = invertMatrix(shapeCurrentWorldMatrix);
  if (!invShapeCurrent) {
    return {
      ok: false,
      reason: "Shape current world matrix is singular and cannot be inverted.",
    };
  }

  const restPivots: Point2D[] = [];
  const deltaMatrices: Matrix2D[] = [];

  for (const bone of bones) {
    const invBoneRest = invertMatrix(bone.restWorldMatrix);
    if (!invBoneRest) {
      return {
        ok: false,
        reason: `Rest world matrix for bone "${bone.id}" is singular and cannot be inverted.`,
      };
    }
    restPivots.push(applyMatrixToPoint(bone.restWorldMatrix, bone.pivot));
    deltaMatrices.push(multiplyMatrices(bone.currentWorldMatrix, invBoneRest));
  }

  const sigma = GAUSSIAN_SIGMA_BASE * falloff;
  const twoSigmaSq = 2 * sigma * sigma;
  const n = bones.length;
  const weights = new Float64Array(n);

  const deformLocalPoint = (localPt: Point2D): Point2D => {
    const restWorld = applyMatrixToPoint(shapeRestWorldMatrix, localPt);
    const u = projectPointOntoPolyline(restWorld, restPivots);

    let sumW = 0;
    for (let i = 0; i < n; i += 1) {
      const diff = u - i;
      const w = Math.exp(-(diff * diff) / twoSigmaSq);
      weights[i] = w;
      sumW += w;
    }

    let blendedX = 0;
    let blendedY = 0;

    if (sumW > EPSILON) {
      const invSum = 1 / sumW;
      for (let i = 0; i < n; i += 1) {
        const w = weights[i] * invSum;
        const transformed = applyMatrixToPoint(deltaMatrices[i], restWorld);
        blendedX += w * transformed.x;
        blendedY += w * transformed.y;
      }
    } else {
      const nearest = Math.max(0, Math.min(n - 1, Math.round(u)));
      const transformed = applyMatrixToPoint(deltaMatrices[nearest], restWorld);
      blendedX = transformed.x;
      blendedY = transformed.y;
    }

    return applyMatrixToPoint(invShapeCurrent, { x: blendedX, y: blendedY });
  };

  const deformedSubpaths: BezierSubpath[] = parsed.path.subpaths.map(
    (subpath) => ({
      closed: subpath.closed,
      anchors: subpath.anchors.map((anchor): BezierAnchor => {
        const nextPos = deformLocalPoint({ x: anchor.x, y: anchor.y });
        const nextAnchor: BezierAnchor = {
          x: nextPos.x,
          y: nextPos.y,
          handleMode: anchor.handleMode,
        };
        if (anchor.inHandle) {
          nextAnchor.inHandle = deformLocalPoint(anchor.inHandle);
        }
        if (anchor.outHandle) {
          nextAnchor.outHandle = deformLocalPoint(anchor.outHandle);
        }
        return nextAnchor;
      }),
    }),
  );

  return {
    ok: true,
    d: serializeSvgPath({ subpaths: deformedSubpaths }),
  };
}
