import type { Matrix2D, Point2D, Transform2D } from "./types";

export const IDENTITY_MATRIX: Readonly<Matrix2D> = {
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  e: 0,
  f: 0,
};

export function translationMatrix(tx: number, ty: number): Matrix2D {
  return { a: 1, b: 0, c: 0, d: 1, e: tx, f: ty };
}

export function rotationMatrix(degrees: number): Matrix2D {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
}

export function scaleMatrix(sx: number, sy: number): Matrix2D {
  return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
}

/**
 * Multiplies two 2D affine matrices: result = m1 * m2.
 * Applying `result` to point p equals applying `m2` first, then `m1`.
 */
export function multiplyMatrices(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

/**
 * Composes a node's local affine matrix around its explicit joint pivot:
 *   M = Translate(x, y) · Translate(px, py) · Rotate(deg) · Scale(sx, sy) · Translate(-px, -py)
 */
export function composeLocalMatrix(
  transform: Pick<Transform2D, "x" | "y" | "rotation" | "scaleX" | "scaleY">,
  pivot: Point2D,
): Matrix2D {
  const rad = (transform.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const a = cos * transform.scaleX;
  const b = sin * transform.scaleX;
  const c = -sin * transform.scaleY;
  const d = cos * transform.scaleY;

  const e = transform.x + pivot.x - (a * pivot.x + c * pivot.y);
  const f = transform.y + pivot.y - (b * pivot.x + d * pivot.y);

  return { a, b, c, d, e, f };
}

export function applyMatrixToPoint(m: Matrix2D, p: Point2D): Point2D {
  return {
    x: m.a * p.x + m.c * p.y + m.e,
    y: m.b * p.x + m.d * p.y + m.f,
  };
}

export function invertMatrix(m: Matrix2D): Matrix2D | null {
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-12) {
    return null;
  }
  const invDet = 1 / det;
  return {
    a: m.d * invDet,
    b: -m.b * invDet,
    c: -m.c * invDet,
    d: m.a * invDet,
    e: (m.c * m.f - m.d * m.e) * invDet,
    f: (m.b * m.e - m.a * m.f) * invDet,
  };
}

/**
 * Formats a number for SVG transform attributes, avoiding `-0` and excessive floating noise.
 */
export function formatSvgNumber(value: number, precision = 6): string {
  const rounded = Number(value.toFixed(precision));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

export function matrixToSvg(m: Matrix2D): string {
  return `matrix(${formatSvgNumber(m.a)} ${formatSvgNumber(m.b)} ${formatSvgNumber(m.c)} ${formatSvgNumber(m.d)} ${formatSvgNumber(m.e)} ${formatSvgNumber(m.f)})`;
}

export function toSvgTransform(
  transform: Pick<Transform2D, "x" | "y" | "rotation" | "scaleX" | "scaleY">,
  pivot: Point2D,
): string {
  return matrixToSvg(composeLocalMatrix(transform, pivot));
}

/**
 * Computes an updated Transform2D when a node's pivot moves from `oldPivot` to `newPivot`
 * such that the composed local matrix (and thus all rendered geometry) stays stationary.
 *
 * Derivation:
 *   Let R·S = [[a, c], [b, d]].
 *   Old translation: e = oldX + oldPx - (a*oldPx + c*oldPy)
 *   New translation: e = newX + newPx - (a*newPx + c*newPy)
 *   => newX = oldX + (oldPx - newPx) + a*(newPx - oldPx) + c*(newPy - oldPy)
 *   => newY = oldY + (oldPy - newPy) + b*(newPx - oldPx) + d*(newPy - oldPy)
 */
export function compensatePivotMove(
  transform: Transform2D,
  oldPivot: Point2D,
  newPivot: Point2D,
): Transform2D {
  const rad = (transform.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const a = cos * transform.scaleX;
  const b = sin * transform.scaleX;
  const c = -sin * transform.scaleY;
  const d = cos * transform.scaleY;

  const dx = newPivot.x - oldPivot.x;
  const dy = newPivot.y - oldPivot.y;

  const nextX = transform.x - dx + (a * dx + c * dy);
  const nextY = transform.y - dy + (b * dx + d * dy);

  return {
    ...transform,
    x: cleanNearZero(nextX),
    y: cleanNearZero(nextY),
  };
}

/**
 * Decomposes a 2D affine matrix (assuming no shear) into a Transform2D around a given pivot.
 * Useful when reparenting a node while preserving its world placement.
 */
export function decomposeMatrixForPivot(
  m: Matrix2D,
  pivot: Point2D,
  opacity = 1,
): Transform2D {
  const scaleX = Math.hypot(m.a, m.b);
  const det = m.a * m.d - m.b * m.c;
  const rawScaleY = Math.hypot(m.c, m.d);
  const scaleY = det < 0 ? -rawScaleY : rawScaleY;
  const rotation =
    scaleX > 1e-12 ? (Math.atan2(m.b, m.a) * 180) / Math.PI : 0;

  const x = m.e + (m.a * pivot.x + m.c * pivot.y) - pivot.x;
  const y = m.f + (m.b * pivot.x + m.d * pivot.y) - pivot.y;

  return {
    x: cleanNearZero(x),
    y: cleanNearZero(y),
    rotation: cleanNearZero(rotation),
    scaleX: cleanNearZero(scaleX),
    scaleY: cleanNearZero(scaleY),
    opacity,
  };
}

function cleanNearZero(n: number): number {
  if (Math.abs(n) < 1e-10) {
    return 0;
  }
  return Number(n.toFixed(6));
}
