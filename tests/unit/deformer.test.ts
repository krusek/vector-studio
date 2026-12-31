import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEFORMER_FALLOFF,
  deformPathByBones,
  projectPointOntoPolyline,
  type DeformerBoneSample,
} from "../../src/core/deformer";
import {
  IDENTITY_MATRIX,
  composeLocalMatrix,
  multiplyMatrices,
  translationMatrix,
} from "../../src/core/math";
import { parseSvgPath } from "../../src/core/path";
import { DEFAULT_TRANSFORM } from "../../src/core/types";

describe("projectPointOntoPolyline", () => {
  it("projects points continuously onto multi-segment bone polylines", () => {
    const poly = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 200, y: 0 },
    ];
    expect(projectPointOntoPolyline({ x: -20, y: 10 }, poly)).toBeCloseTo(0, 6);
    expect(projectPointOntoPolyline({ x: 50, y: 15 }, poly)).toBeCloseTo(0.5, 6);
    expect(projectPointOntoPolyline({ x: 100, y: -5 }, poly)).toBeCloseTo(1.0, 6);
    expect(projectPointOntoPolyline({ x: 175, y: 20 }, poly)).toBeCloseTo(1.75, 6);
    expect(projectPointOntoPolyline({ x: 250, y: 0 }, poly)).toBeCloseTo(2.0, 6);
  });
});

describe("deformPathByBones", () => {
  const restPath = "M 0 0 C 33 0 67 0 100 0 C 133 0 167 0 200 0";

  it("preserves geometry within < 0.02 px at rest pose (identity)", () => {
    const bones: DeformerBoneSample[] = [
      {
        id: "b0",
        pivot: { x: 0, y: 0 },
        restWorldMatrix: IDENTITY_MATRIX,
        currentWorldMatrix: IDENTITY_MATRIX,
      },
      {
        id: "b1",
        pivot: { x: 100, y: 0 },
        restWorldMatrix: IDENTITY_MATRIX,
        currentWorldMatrix: IDENTITY_MATRIX,
      },
      {
        id: "b2",
        pivot: { x: 200, y: 0 },
        restWorldMatrix: IDENTITY_MATRIX,
        currentWorldMatrix: IDENTITY_MATRIX,
      },
    ];

    const res = deformPathByBones(
      restPath,
      IDENTITY_MATRIX,
      IDENTITY_MATRIX,
      bones,
      DEFAULT_DEFORMER_FALLOFF,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const origParsed = parseSvgPath(restPath);
    const nextParsed = parseSvgPath(res.d);
    expect(origParsed.ok && nextParsed.ok).toBe(true);
    if (!origParsed.ok || !nextParsed.ok) return;

    const origAnchors = origParsed.path.subpaths[0].anchors;
    const nextAnchors = nextParsed.path.subpaths[0].anchors;
    expect(nextAnchors).toHaveLength(origAnchors.length);
    for (let i = 0; i < origAnchors.length; i += 1) {
      expect(
        Math.hypot(nextAnchors[i].x - origAnchors[i].x, nextAnchors[i].y - origAnchors[i].y),
      ).toBeLessThan(0.02);
    }
  });

  it("smoothly bends anchors and cubic handles across 2-bone and 3-bone chains and responds to falloff", () => {
    const b1Rot = composeLocalMatrix(
      { ...DEFAULT_TRANSFORM, rotation: 90 },
      { x: 100, y: 0 },
    );
    const bones: DeformerBoneSample[] = [
      {
        id: "b0",
        pivot: { x: 0, y: 0 },
        restWorldMatrix: IDENTITY_MATRIX,
        currentWorldMatrix: IDENTITY_MATRIX,
      },
      {
        id: "b1",
        pivot: { x: 100, y: 0 },
        restWorldMatrix: IDENTITY_MATRIX,
        currentWorldMatrix: b1Rot,
      },
      {
        id: "b2",
        pivot: { x: 200, y: 0 },
        restWorldMatrix: IDENTITY_MATRIX,
        currentWorldMatrix: b1Rot,
      },
    ];

    const stiff = deformPathByBones(
      restPath,
      IDENTITY_MATRIX,
      IDENTITY_MATRIX,
      bones,
      0.4,
    );
    const smooth = deformPathByBones(
      restPath,
      IDENTITY_MATRIX,
      IDENTITY_MATRIX,
      bones,
      1.8,
    );
    expect(stiff.ok && smooth.ok).toBe(true);
    if (!stiff.ok || !smooth.ok) return;

    expect(stiff.d).not.toBe(restPath);
    expect(stiff.d).not.toBe(smooth.d);

    const stiffParsed = parseSvgPath(stiff.d);
    const smoothParsed = parseSvgPath(smooth.d);
    expect(stiffParsed.ok && smoothParsed.ok).toBe(true);
    if (!stiffParsed.ok || !smoothParsed.ok) return;

    // Tip (originally at (200, 0)) should bend downward (+Y) toward (100, 100)
    const stiffTip = stiffParsed.path.subpaths[0].anchors[2];
    expect(stiffTip.y).toBeGreaterThan(70);
    // Out-handle of anchor 0 should also deform (not stay frozen at y=0)
    expect(smoothParsed.path.subpaths[0].anchors[0].outHandle).toBeDefined();
    expect(smoothParsed.path.subpaths[0].anchors[0].outHandle!.y).not.toBe(0);
  });

  it("handles translated and rotated parent world-to-local round-trips accurately", () => {
    const parentRest = multiplyMatrices(
      translationMatrix(50, 80),
      composeLocalMatrix({ ...DEFAULT_TRANSFORM, rotation: 25 }, { x: 0, y: 0 }),
    );
    const bones: DeformerBoneSample[] = [
      {
        id: "b0",
        pivot: { x: 0, y: 0 },
        restWorldMatrix: parentRest,
        currentWorldMatrix: parentRest,
      },
      {
        id: "b1",
        pivot: { x: 100, y: 0 },
        restWorldMatrix: parentRest,
        currentWorldMatrix: parentRest,
      },
    ];

    const res = deformPathByBones("M 0 0 L 100 0", parentRest, parentRest, bones);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const parsed = parseSvgPath(res.d);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.path.subpaths[0].anchors[0].x).toBeCloseTo(0, 1);
    expect(parsed.path.subpaths[0].anchors[0].y).toBeCloseTo(0, 1);
    expect(parsed.path.subpaths[0].anchors[1].x).toBeCloseTo(100, 1);
    expect(parsed.path.subpaths[0].anchors[1].y).toBeCloseTo(0, 1);
  });

  it("returns ok:false gracefully on singular matrices, < 2 bones, non-positive falloff, or invalid path", () => {
    const singular = composeLocalMatrix(
      { ...DEFAULT_TRANSFORM, scaleX: 0 },
      { x: 0, y: 0 },
    );
    const validBones: DeformerBoneSample[] = [
      {
        id: "b0",
        pivot: { x: 0, y: 0 },
        restWorldMatrix: IDENTITY_MATRIX,
        currentWorldMatrix: IDENTITY_MATRIX,
      },
      {
        id: "b1",
        pivot: { x: 100, y: 0 },
        restWorldMatrix: IDENTITY_MATRIX,
        currentWorldMatrix: IDENTITY_MATRIX,
      },
    ];

    // Singular shape current matrix
    expect(
      deformPathByBones("M 0 0 L 100 0", IDENTITY_MATRIX, singular, validBones).ok,
    ).toBe(false);

    // Singular bone rest matrix
    expect(
      deformPathByBones("M 0 0 L 100 0", IDENTITY_MATRIX, IDENTITY_MATRIX, [
        { ...validBones[0], restWorldMatrix: singular },
        validBones[1],
      ]).ok,
    ).toBe(false);

    // Fewer than 2 bones
    expect(
      deformPathByBones("M 0 0 L 100 0", IDENTITY_MATRIX, IDENTITY_MATRIX, [
        validBones[0],
      ]).ok,
    ).toBe(false);

    // Non-positive falloff
    expect(
      deformPathByBones("M 0 0 L 100 0", IDENTITY_MATRIX, IDENTITY_MATRIX, validBones, 0).ok,
    ).toBe(false);

    // Invalid SVG path
    expect(
      deformPathByBones("NOT_A_PATH", IDENTITY_MATRIX, IDENTITY_MATRIX, validBones).ok,
    ).toBe(false);
  });
});
