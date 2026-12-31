import { describe, expect, it } from "vitest";
import {
  IDENTITY_MATRIX,
  applyMatrixToPoint,
  compensatePivotMove,
  composeLocalMatrix,
  decomposeMatrixForPivot,
  invertMatrix,
  matrixToSvg,
  multiplyMatrices,
  toSvgTransform,
} from "../../src/core/math";
import { DEFAULT_TRANSFORM, type Transform2D } from "../../src/core/types";

describe("2D affine matrix & pivot math", () => {
  it("produces identity matrix at rest regardless of pivot coordinates", () => {
    const m = composeLocalMatrix(DEFAULT_TRANSFORM, { x: 250, y: 180 });
    expect(m.a).toBeCloseTo(1, 6);
    expect(m.b).toBeCloseTo(0, 6);
    expect(m.c).toBeCloseTo(0, 6);
    expect(m.d).toBeCloseTo(1, 6);
    expect(m.e).toBeCloseTo(0, 6);
    expect(m.f).toBeCloseTo(0, 6);
    expect(matrixToSvg(m)).toBe("matrix(1 0 0 1 0 0)");
  });

  it("rotates points clockwise around an explicit non-origin pivot", () => {
    const pivot = { x: 100, y: 100 };
    const m = composeLocalMatrix(
      { ...DEFAULT_TRANSFORM, rotation: 90 },
      pivot,
    );

    // Pivot itself does not move
    const pPivot = applyMatrixToPoint(m, pivot);
    expect(pPivot.x).toBeCloseTo(100, 6);
    expect(pPivot.y).toBeCloseTo(100, 6);

    // Point (150, 100) rotated 90 deg clockwise around (100, 100) lands at (100, 150)
    const pTip = applyMatrixToPoint(m, { x: 150, y: 100 });
    expect(pTip.x).toBeCloseTo(100, 6);
    expect(pTip.y).toBeCloseTo(150, 6);
  });

  it("composes parent and child transforms accurately (skeletal limb orbit)", () => {
    // Upper arm pivots at shoulder (100, 100), rotated 90 deg CW
    const shoulder = { x: 100, y: 100 };
    const upperLocal = composeLocalMatrix(
      { ...DEFAULT_TRANSFORM, rotation: 90 },
      shoulder,
    );

    // Forearm pivots at elbow (150, 100), rotated another 90 deg CW locally
    const elbow = { x: 150, y: 100 };
    const forearmLocal = composeLocalMatrix(
      { ...DEFAULT_TRANSFORM, rotation: 90 },
      elbow,
    );

    const forearmWorld = multiplyMatrices(upperLocal, forearmLocal);

    // Hand tip at (200, 100):
    // After forearmLocal (90 CW around (150, 100)) -> (150, 150)
    // After upperLocal (90 CW around (100, 100)) -> (100 - 50, 100 + 50) = (50, 150)
    const handWorld = applyMatrixToPoint(forearmWorld, { x: 200, y: 100 });
    expect(handWorld.x).toBeCloseTo(50, 6);
    expect(handWorld.y).toBeCloseTo(150, 6);
  });

  it("inverts affine matrices cleanly and returns null for singular matrices", () => {
    const m = composeLocalMatrix(
      { x: 35, y: -18, rotation: 42, scaleX: 1.5, scaleY: 0.75 },
      { x: 120, y: 80 },
    );
    const inv = invertMatrix(m);
    expect(inv).not.toBeNull();
    if (inv) {
      const prod = multiplyMatrices(m, inv);
      expect(prod.a).toBeCloseTo(IDENTITY_MATRIX.a, 6);
      expect(prod.b).toBeCloseTo(IDENTITY_MATRIX.b, 6);
      expect(prod.c).toBeCloseTo(IDENTITY_MATRIX.c, 6);
      expect(prod.d).toBeCloseTo(IDENTITY_MATRIX.d, 6);
      expect(prod.e).toBeCloseTo(IDENTITY_MATRIX.e, 6);
      expect(prod.f).toBeCloseTo(IDENTITY_MATRIX.f, 6);
    }

    const singular = composeLocalMatrix(
      { x: 0, y: 0, rotation: 0, scaleX: 0, scaleY: 1 },
      { x: 0, y: 0 },
    );
    expect(invertMatrix(singular)).toBeNull();
  });

  it("compensates pivot movement on a rotated + scaled node so rendered geometry stays stationary", () => {
    const transform: Transform2D = {
      x: 24,
      y: -12,
      rotation: 37,
      scaleX: 1.4,
      scaleY: 0.85,
      opacity: 0.9,
    };
    const oldPivot = { x: 120, y: 90 };
    const newPivot = { x: 205, y: 160 };

    const beforeMatrix = composeLocalMatrix(transform, oldPivot);
    const compensated = compensatePivotMove(transform, oldPivot, newPivot);
    const afterMatrix = composeLocalMatrix(compensated, newPivot);

    // Every sample vertex must map to the exact same world position
    const samplePoints = [
      { x: 0, y: 0 },
      { x: 120, y: 90 },
      { x: 205, y: 160 },
      { x: 310, y: 45 },
    ];
    for (const pt of samplePoints) {
      const before = applyMatrixToPoint(beforeMatrix, pt);
      const after = applyMatrixToPoint(afterMatrix, pt);
      expect(after.x).toBeCloseTo(before.x, 4);
      expect(after.y).toBeCloseTo(before.y, 4);
    }

    expect(compensated.rotation).toBe(transform.rotation);
    expect(compensated.scaleX).toBe(transform.scaleX);
    expect(compensated.scaleY).toBe(transform.scaleY);
    expect(compensated.opacity).toBe(transform.opacity);
  });

  it("decomposes a matrix back into transform around a pivot and formats SVG transforms", () => {
    const pivot = { x: 75, y: 140 };
    const original: Transform2D = {
      x: 15,
      y: -30,
      rotation: -45,
      scaleX: 2,
      scaleY: 0.5,
      opacity: 0.8,
    };
    const m = composeLocalMatrix(original, pivot);
    const decomposed = decomposeMatrixForPivot(m, pivot, original.opacity);

    expect(decomposed.x).toBeCloseTo(original.x, 4);
    expect(decomposed.y).toBeCloseTo(original.y, 4);
    expect(decomposed.rotation).toBeCloseTo(original.rotation, 4);
    expect(decomposed.scaleX).toBeCloseTo(original.scaleX, 4);
    expect(decomposed.scaleY).toBeCloseTo(original.scaleY, 4);
    expect(decomposed.opacity).toBe(0.8);
    expect(toSvgTransform(original, pivot)).toBe(matrixToSvg(m));
  });
});
