import { describe, expect, it } from "vitest";
import {
  KAPPA,
  computePathBounds,
  deleteAnchor,
  findClosestPointOnPath,
  formatPathNumber,
  insertAnchorOnSegment,
  moveAnchor,
  moveHandle,
  parseSvgPath,
  primitiveToPathGeometry,
  serializeSvgPath,
  setAnchorHandleMode,
  toggleSubpathClosed,
  type EditablePath,
} from "../../src/core/path";
import type { Point2D } from "../../src/core/types";

function evalCubic(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number,
): Point2D {
  const mt = 1 - t;
  return {
    x:
      mt * mt * mt * p0.x +
      3 * mt * mt * t * p1.x +
      3 * mt * t * t * p2.x +
      t * t * t * p3.x,
    y:
      mt * mt * mt * p0.y +
      3 * mt * mt * t * p1.y +
      3 * mt * t * t * p2.y +
      t * t * t * p3.y,
  };
}

function evalQuad(p0: Point2D, q: Point2D, p2: Point2D, t: number): Point2D {
  const mt = 1 - t;
  return {
    x: mt * mt * p0.x + 2 * mt * t * q.x + t * t * p2.x,
    y: mt * mt * p0.y + 2 * mt * t * q.y + t * t * p2.y,
  };
}

describe("formatPathNumber", () => {
  it("rounds to at most 2 decimals, strips trailing zeros, and normalizes -0", () => {
    expect(formatPathNumber(12.3456)).toBe("12.35");
    expect(formatPathNumber(12.5)).toBe("12.5");
    expect(formatPathNumber(12.001)).toBe("12");
    expect(formatPathNumber(-0)).toBe("0");
    expect(formatPathNumber(-0.001)).toBe("0");
    expect(formatPathNumber(Number.NaN)).toBe("0");
    expect(formatPathNumber(Number.POSITIVE_INFINITY)).toBe("0");
  });
});

describe("parseSvgPath & serializeSvgPath", () => {
  it("parses M/m, L/l, H/h, V/v, Z/z and implicit repeats", () => {
    const res = parseSvgPath("M 10 20 30 20 h 10 v 15 l -20 5 H 10 V 20 z");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.path.subpaths).toHaveLength(1);
    const sp = res.path.subpaths[0];
    expect(sp.closed).toBe(true);
    // Closing vertex (10,20) coincides with start (10,20) so it is merged
    expect(sp.anchors.map((a) => [a.x, a.y])).toEqual([
      [10, 20],
      [30, 20],
      [40, 20],
      [40, 35],
      [20, 40],
      [10, 40],
    ]);
    expect(serializeSvgPath(res.path)).toBe(
      "M 10 20 L 30 20 L 40 20 L 40 35 L 20 40 L 10 40 Z",
    );
  });

  it("parses relative m with implicit relative l repeats and scientific notation", () => {
    const res = parseSvgPath("m 1e1 -2.5e0 5.5 2.5 -1.5e1 .5");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const anchors = res.path.subpaths[0].anchors;
    expect(anchors).toHaveLength(3);
    expect(anchors[0]).toMatchObject({ x: 10, y: -2.5 });
    expect(anchors[1]).toMatchObject({ x: 15.5, y: 0 });
    expect(anchors[2]).toMatchObject({ x: 0.5, y: 0.5 });
  });

  it("parses tight negative numbers and decimals without spaces", () => {
    const res = parseSvgPath("M10-20L-5.5.25");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.path.subpaths[0].anchors.map((a) => [a.x, a.y])).toEqual([
      [10, -20],
      [-5.5, 0.25],
    ]);
  });

  it("parses C/c and S/s smooth cubic curves and infers smooth handleMode", () => {
    const res = parseSvgPath("M 0 0 C 10 0 20 10 30 10 S 50 0 60 0");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const anchors = res.path.subpaths[0].anchors;
    expect(anchors).toHaveLength(3);
    // Anchor 1 has inHandle (20, 10) and reflected outHandle (40, 10) -> collinear smooth!
    expect(anchors[1].inHandle).toEqual({ x: 20, y: 10 });
    expect(anchors[1].outHandle).toEqual({ x: 40, y: 10 });
    expect(anchors[1].handleMode).toBe("smooth");
    expect(serializeSvgPath(res.path)).toBe(
      "M 0 0 C 10 0 20 10 30 10 C 40 10 50 0 60 0",
    );
  });

  it("handles S after non-cubic command by using current point as C1", () => {
    const res = parseSvgPath("M 0 0 L 10 10 S 20 30 40 10");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const anchors = res.path.subpaths[0].anchors;
    expect(anchors[1].outHandle).toEqual({ x: 10, y: 10 });
    expect(anchors[2].inHandle).toEqual({ x: 20, y: 30 });
  });

  it("elevates Q/q and T/t quadratic curves to exact equivalent cubics", () => {
    const res = parseSvgPath("M 0 0 Q 30 60 60 0 T 120 0");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const [a0, a1, a2] = res.path.subpaths[0].anchors;
    expect(a1.handleMode).toBe("smooth");

    // Verify exact geometric equivalence on first quadratic (0,0)-(30,60)-(60,0)
    for (let i = 0; i <= 20; i += 1) {
      const t = i / 20;
      const expected = evalQuad({ x: 0, y: 0 }, { x: 30, y: 60 }, { x: 60, y: 0 }, t);
      const actual = evalCubic(a0, a0.outHandle!, a1.inHandle!, a1, t);
      expect(Math.hypot(actual.x - expected.x, actual.y - expected.y)).toBeLessThan(1e-6);
    }

    // Verify exact geometric equivalence on reflected T segment (60,0)-(90,-60)-(120,0)
    for (let i = 0; i <= 20; i += 1) {
      const t = i / 20;
      const expected = evalQuad({ x: 60, y: 0 }, { x: 90, y: -60 }, { x: 120, y: 0 }, t);
      const actual = evalCubic(a1, a1.outHandle!, a2.inHandle!, a2, t);
      expect(Math.hypot(actual.x - expected.x, actual.y - expected.y)).toBeLessThan(1e-6);
    }
  });

  it("parses compact arc flags (e.g. a20 20 0 0120 20) and converts arcs with < 0.001 px radial error", () => {
    // Semicircle of radius 50 centered at (50, 0), from (0,0) to (100,0)
    const semi = parseSvgPath("M 0 0 A 50 50 0 01100 0");
    expect(semi.ok).toBe(true);
    if (!semi.ok) return;

    const anchors = semi.path.subpaths[0].anchors;
    expect(anchors.length).toBeGreaterThanOrEqual(3);
    expect(anchors[anchors.length - 1]).toMatchObject({ x: 100, y: 0 });

    let maxErr = 0;
    for (let s = 0; s < anchors.length - 1; s += 1) {
      const a = anchors[s];
      const b = anchors[s + 1];
      for (let i = 0; i <= 40; i += 1) {
        const pt = evalCubic(a, a.outHandle!, b.inHandle!, b, i / 40);
        const err = Math.abs(Math.hypot(pt.x - 50, pt.y - 0) - 50);
        if (err > maxErr) maxErr = err;
      }
    }
    expect(maxErr).toBeLessThan(0.001);

    // Compact relative arc flags `01` without spaces
    const compact = parseSvgPath("M 10 10 a20 20 0 0120 20");
    expect(compact.ok).toBe(true);
    if (!compact.ok) return;
    const cAnchors = compact.path.subpaths[0].anchors;
    expect(cAnchors[cAnchors.length - 1]).toMatchObject({ x: 30, y: 30 });
    let maxCompactErr = 0;
    for (let s = 0; s < cAnchors.length - 1; s += 1) {
      const a = cAnchors[s];
      const b = cAnchors[s + 1];
      for (let i = 0; i <= 40; i += 1) {
        const pt = evalCubic(a, a.outHandle!, b.inHandle!, b, i / 40);
        // Quarter circle from (10,10) to (30,30) with sweep=1 has center (10,30), r=20
        const err = Math.abs(Math.hypot(pt.x - 10, pt.y - 30) - 20);
        if (err > maxCompactErr) maxCompactErr = err;
      }
    }
    expect(maxCompactErr).toBeLessThan(0.001);
  });

  it("handles degenerate arcs (rx=0 or ry=0 -> L) and undersized radii auto-scaling", () => {
    const degen = parseSvgPath("M 0 0 A 0 20 0 0 1 30 40");
    expect(degen.ok).toBe(true);
    if (!degen.ok) return;
    expect(serializeSvgPath(degen.path)).toBe("M 0 0 L 30 40");

    const undersized = parseSvgPath("M 0 0 A 5 5 0 0 1 100 0");
    expect(undersized.ok).toBe(true);
    if (!undersized.ok) return;
    const anchors = undersized.path.subpaths[0].anchors;
    expect(anchors[anchors.length - 1]).toMatchObject({ x: 100, y: 0 });
  });

  it("preserves multi-subpath contours (e.g. donut with hole) across parse -> serialize -> parse", () => {
    const d = "M 0 0 L 100 0 L 100 100 L 0 100 Z M 25 25 L 75 25 L 75 75 L 25 75 Z";
    const parsed = parseSvgPath(d);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.path.subpaths).toHaveLength(2);
    expect(parsed.path.subpaths[0].closed).toBe(true);
    expect(parsed.path.subpaths[1].closed).toBe(true);

    const out = serializeSvgPath(parsed.path);
    expect(out).toBe(d);
    const reparsed = parseSvgPath(out);
    expect(reparsed.ok).toBe(true);
    if (reparsed.ok) {
      expect(reparsed.path.subpaths).toHaveLength(2);
    }
  });

  it("merges closing cubic curve inHandle onto anchor 0 on Z", () => {
    const d = "M 0 0 C 10 0 20 10 20 20 C 20 30 10 40 0 20 C -10 10 -10 0 0 0 Z";
    const parsed = parseSvgPath(d);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.path.subpaths[0].closed).toBe(true);
    expect(parsed.path.subpaths[0].anchors).toHaveLength(3);
    expect(parsed.path.subpaths[0].anchors[0].inHandle).toEqual({ x: -10, y: 0 });
    expect(serializeSvgPath(parsed.path)).toBe(d);
  });

  it("rejects malformed SVG path strings cleanly without throwing", () => {
    const invalidInputs = [
      "",
      "   ",
      "L 10 20",
      "M 10",
      "M 0 0 C 1 2 3 4 5",
      "M 0 0 A 10 10 0 2 1 20 20",
      "M 0 0 B 10 20",
      "M 0 0 L 10 20 ;",
      "not a path",
    ];
    for (const bad of invalidInputs) {
      const res = parseSvgPath(bad);
      expect(res.ok).toBe(false);
    }
  });
});

describe("primitiveToPathGeometry", () => {
  it("passes through existing path geometry unchanged", () => {
    const raw = "M 1.2345 2.3456 L 9.8765 0";
    expect(primitiveToPathGeometry({ kind: "path", d: raw })).toEqual({
      kind: "path",
      d: raw,
    });
  });

  it("converts sharp and rounded rect (clamping oversized rx/ry)", () => {
    const sharp = primitiveToPathGeometry({
      kind: "rect",
      x: 10,
      y: 20,
      width: 100,
      height: 50,
    });
    expect(sharp).toEqual({
      kind: "path",
      d: "M 10 20 L 110 20 L 110 70 L 10 70 Z",
    });

    const rounded = primitiveToPathGeometry({
      kind: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 60,
      rx: 10,
    });
    const parsed = parseSvgPath(rounded.d);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.path.subpaths[0].closed).toBe(true);
      expect(parsed.path.subpaths[0].anchors).toHaveLength(8);
    }

    // Oversized rx/ry clamped to width/2, height/2 -> collapses to 4-anchor ellipse
    const clamped = primitiveToPathGeometry({
      kind: "rect",
      x: 0,
      y: 0,
      width: 80,
      height: 40,
      rx: 999,
      ry: 999,
    });
    const parsedClamped = parseSvgPath(clamped.d);
    expect(parsedClamped.ok).toBe(true);
    if (parsedClamped.ok) {
      expect(parsedClamped.path.subpaths[0].anchors).toHaveLength(4);
    }

    // Degenerate zero-size rect produces valid path without NaN
    const zero = primitiveToPathGeometry({
      kind: "rect",
      x: 5,
      y: 5,
      width: 0,
      height: 0,
    });
    expect(zero.d).not.toContain("NaN");
    expect(parseSvgPath(zero.d).ok).toBe(true);
  });

  it("converts circle and ellipse using KAPPA 4-anchor cubics", () => {
    const circle = primitiveToPathGeometry({
      kind: "circle",
      cx: 100,
      cy: 100,
      r: 50,
    });
    const parsed = parseSvgPath(circle.d);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const anchors = parsed.path.subpaths[0].anchors;
    expect(anchors).toHaveLength(4);
    expect(anchors[0].x).toBe(100);
    expect(anchors[0].y).toBe(50);
    expect(anchors[0].outHandle?.x).toBeCloseTo(100 + 50 * KAPPA, 1);

    const ellipse = primitiveToPathGeometry({
      kind: "ellipse",
      cx: 0,
      cy: 0,
      rx: 60,
      ry: 30,
    });
    const parsedE = parseSvgPath(ellipse.d);
    expect(parsedE.ok).toBe(true);
    if (parsedE.ok) {
      expect(parsedE.path.subpaths[0].anchors).toHaveLength(4);
      expect(parsedE.path.subpaths[0].closed).toBe(true);
    }
  });

  it("converts polygon (including degenerate inputs) and line", () => {
    const poly = primitiveToPathGeometry({
      kind: "polygon",
      points: "0,-20 20,20 -20,20",
    });
    expect(poly).toEqual({
      kind: "path",
      d: "M 0 -20 L 20 20 L -20 20 Z",
    });

    const emptyPoly = primitiveToPathGeometry({ kind: "polygon", points: "" });
    expect(emptyPoly.d).toBe("M 0 0 Z");
    expect(emptyPoly.d).not.toContain("NaN");

    const line = primitiveToPathGeometry({
      kind: "line",
      x1: -10,
      y1: 5,
      x2: 40,
      y2: -15,
    });
    expect(line).toEqual({
      kind: "path",
      d: "M -10 5 L 40 -15",
    });
  });
});

describe("immutable bezier editing primitives", () => {
  it("moveAnchor shifts anchor and both handles by the same delta without mutating input", () => {
    const path: EditablePath = {
      subpaths: [
        {
          closed: false,
          anchors: [
            {
              x: 10,
              y: 20,
              inHandle: { x: 0, y: 20 },
              outHandle: { x: 20, y: 20 },
              handleMode: "smooth",
            },
            { x: 50, y: 50, handleMode: "corner" },
          ],
        },
      ],
    };

    const moved = moveAnchor(path, 0, 0, { x: 25, y: 30 });
    expect(path.subpaths[0].anchors[0].x).toBe(10); // immutable
    expect(moved.subpaths[0].anchors[0]).toEqual({
      x: 25,
      y: 30,
      inHandle: { x: 15, y: 30 },
      outHandle: { x: 35, y: 30 },
      handleMode: "smooth",
    });
  });

  it("moveHandle maintains smooth collinearity, supports breakSmooth, and snaps angles", () => {
    const path: EditablePath = {
      subpaths: [
        {
          closed: false,
          anchors: [
            {
              x: 0,
              y: 0,
              inHandle: { x: -20, y: 0 },
              outHandle: { x: 10, y: 0 },
              handleMode: "smooth",
            },
            { x: 50, y: 0, handleMode: "corner" },
          ],
        },
      ],
    };

    // Move outHandle to (0, 15) -> inHandle should rotate to (0, -20) preserving length 20
    const smoothMoved = moveHandle(path, 0, 0, "out", { x: 0, y: 15 });
    expect(smoothMoved.subpaths[0].anchors[0].handleMode).toBe("smooth");
    expect(smoothMoved.subpaths[0].anchors[0].inHandle?.x).toBeCloseTo(0, 6);
    expect(smoothMoved.subpaths[0].anchors[0].inHandle?.y).toBeCloseTo(-20, 6);

    // Alt-drag breakSmooth switches to corner and leaves inHandle untouched
    const broken = moveHandle(
      path,
      0,
      0,
      "out",
      { x: 0, y: 15 },
      { breakSmooth: true },
    );
    expect(broken.subpaths[0].anchors[0].handleMode).toBe("corner");
    expect(broken.subpaths[0].anchors[0].inHandle).toEqual({ x: -20, y: 0 });

    // Shift-snap at 15 degrees
    const snapped = moveHandle(
      path,
      0,
      0,
      "out",
      { x: 10, y: 2 }, // ~11.31 deg -> snaps to 15 deg
      { snapAngleDeg: 15 },
    );
    const out = snapped.subpaths[0].anchors[0].outHandle!;
    const angleDeg = (Math.atan2(out.y, out.x) * 180) / Math.PI;
    expect(angleDeg).toBeCloseTo(15, 6);
  });

  it("insertAnchorOnSegment uses exact de Casteljau subdivision with < 0.001 px deviation", () => {
    const path: EditablePath = {
      subpaths: [
        {
          closed: false,
          anchors: [
            { x: 0, y: 0, outHandle: { x: 30, y: 80 }, handleMode: "corner" },
            { x: 100, y: 20, inHandle: { x: 70, y: -40 }, handleMode: "corner" },
          ],
        },
      ],
    };

    const splitT = 0.35;
    const { path: splitPath, insertedAnchorIndex } = insertAnchorOnSegment(
      path,
      0,
      0,
      splitT,
    );
    expect(insertedAnchorIndex).toBe(1);
    const [a0, mid, a1] = splitPath.subpaths[0].anchors;
    expect(mid.handleMode).toBe("smooth");

    // Compare original curve at u in [0, 1] against left/right sub-curves
    const orig0 = path.subpaths[0].anchors[0];
    const orig1 = path.subpaths[0].anchors[1];
    for (let i = 0; i <= 50; i += 1) {
      const u = i / 50;
      const expected = evalCubic(orig0, orig0.outHandle!, orig1.inHandle!, orig1, u);
      const actual =
        u <= splitT
          ? evalCubic(a0, a0.outHandle!, mid.inHandle!, mid, u / splitT)
          : evalCubic(mid, mid.outHandle!, a1.inHandle!, a1, (u - splitT) / (1 - splitT));
      expect(Math.hypot(actual.x - expected.x, actual.y - expected.y)).toBeLessThan(0.001);
    }
  });

  it("insertAnchorOnSegment splits straight segments linearly and handles closed closing segments", () => {
    const tri: EditablePath = {
      subpaths: [
        {
          closed: true,
          anchors: [
            { x: 0, y: 0, handleMode: "corner" },
            { x: 100, y: 0, handleMode: "corner" },
            { x: 50, y: 100, handleMode: "corner" },
          ],
        },
      ],
    };
    // Closing segment index 2 connects (50,100) -> (0,0)
    const { path: next, insertedAnchorIndex } = insertAnchorOnSegment(tri, 0, 2, 0.5);
    expect(insertedAnchorIndex).toBe(3);
    expect(next.subpaths[0].anchors[3]).toEqual({
      x: 25,
      y: 50,
      handleMode: "corner",
    });
  });

  it("deleteAnchor enforces minimum 2 anchors on last subpath and removes 2-anchor subpath when multiple exist", () => {
    const twoAnchor: EditablePath = {
      subpaths: [
        {
          closed: false,
          anchors: [
            { x: 0, y: 0, handleMode: "corner" },
            { x: 10, y: 10, handleMode: "corner" },
          ],
        },
      ],
    };
    expect(deleteAnchor(twoAnchor, 0, 0)).toBe(twoAnchor);

    const multi: EditablePath = {
      subpaths: [
        twoAnchor.subpaths[0],
        {
          closed: true,
          anchors: [
            { x: 0, y: 0, handleMode: "corner" },
            { x: 10, y: 0, handleMode: "corner" },
            { x: 5, y: 10, handleMode: "corner" },
          ],
        },
      ],
    };
    const afterRemoveSubpath = deleteAnchor(multi, 0, 0);
    expect(afterRemoveSubpath.subpaths).toHaveLength(1);
    expect(afterRemoveSubpath.subpaths[0].anchors).toHaveLength(3);

    const afterRemoveAnchor = deleteAnchor(afterRemoveSubpath, 0, 1);
    expect(afterRemoveAnchor.subpaths[0].anchors).toHaveLength(2);
  });

  it("setAnchorHandleMode synthesizes 25%-chord handles when smoothing a handle-less corner", () => {
    const path: EditablePath = {
      subpaths: [
        {
          closed: false,
          anchors: [
            { x: 0, y: 0, handleMode: "corner" },
            { x: 40, y: 0, handleMode: "corner" },
            { x: 80, y: 0, handleMode: "corner" },
          ],
        },
      ],
    };
    const smoothed = setAnchorHandleMode(path, 0, 1, "smooth");
    const a1 = smoothed.subpaths[0].anchors[1];
    expect(a1.handleMode).toBe("smooth");
    expect(a1.inHandle).toEqual({ x: 30, y: 0 });
    expect(a1.outHandle).toEqual({ x: 50, y: 0 });

    const backToCorner = setAnchorHandleMode(smoothed, 0, 1, "corner");
    expect(backToCorner.subpaths[0].anchors[1].handleMode).toBe("corner");
    expect(backToCorner.subpaths[0].anchors[1].inHandle).toEqual({ x: 30, y: 0 });
  });

  it("toggleSubpathClosed flips closed state immutably", () => {
    const res = parseSvgPath("M 0 0 L 10 0 L 10 10");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const closed = toggleSubpathClosed(res.path, 0);
    expect(res.path.subpaths[0].closed).toBe(false);
    expect(closed.subpaths[0].closed).toBe(true);
  });

  it("findClosestPointOnPath locates closest point on straight and cubic segments", () => {
    const parsed = parseSvgPath("M 0 0 C 0 50 100 50 100 0");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // Midpoint of symmetric cubic at t=0.5 is (50, 37.5)
    const hit = findClosestPointOnPath(parsed.path, { x: 50, y: 40 });
    expect(hit).not.toBeNull();
    expect(hit!.subpathIndex).toBe(0);
    expect(hit!.segmentIndex).toBe(0);
    expect(hit!.t).toBeCloseTo(0.5, 3);
    expect(hit!.point.x).toBeCloseTo(50, 2);
    expect(hit!.point.y).toBeCloseTo(37.5, 2);
    expect(hit!.distance).toBeCloseTo(2.5, 2);

    expect(findClosestPointOnPath({ subpaths: [] }, { x: 0, y: 0 })).toBeNull();
  });

  it("computePathBounds encloses anchors and handles and returns null for empty paths", () => {
    const path: EditablePath = {
      subpaths: [
        {
          closed: false,
          anchors: [
            { x: 10, y: 20, outHandle: { x: 10, y: -10 }, handleMode: "corner" },
            { x: 50, y: 40, inHandle: { x: 70, y: 40 }, handleMode: "corner" },
          ],
        },
      ],
    };
    expect(computePathBounds(path)).toEqual({
      minX: 10,
      minY: -10,
      maxX: 70,
      maxY: 40,
      width: 60,
      height: 50,
      centerX: 40,
      centerY: 15,
    });
    expect(computePathBounds({ subpaths: [] })).toBeNull();
  });
});
