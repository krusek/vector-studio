import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { X } from "lucide-react";
import {
  CUBIC_BEZIER_X_MAX,
  CUBIC_BEZIER_X_MIN,
  CUBIC_BEZIER_Y_MAX,
  CUBIC_BEZIER_Y_MIN,
  EASING_PRESETS,
  evaluateEasing,
  formatCubicBezier,
  parseCubicBezier,
  type CubicBezierParams,
  type EasingPresetName,
} from "../../core/easing";
import type { EasingType, NamedEasingType } from "../../core/types";

export interface EasingCurvePopoverProps {
  easing: EasingType;
  onChangeEasing: (
    easing: EasingType,
    options?: { recordUndo?: boolean },
  ) => void;
  onPushUndoSnapshot: () => void;
  onClose: () => void;
}

const NAMED_BUTTONS: ReadonlyArray<{ value: NamedEasingType; label: string }> = [
  { value: "linear", label: "Linear" },
  { value: "easeIn", label: "Ease In" },
  { value: "easeOut", label: "Ease Out" },
  { value: "easeInOut", label: "Ease In-Out" },
  { value: "step", label: "Step" },
];

const CARTOON_PRESET_BUTTONS: ReadonlyArray<{
  key: EasingPresetName;
  label: string;
}> = [
  { key: "snappy", label: "Snappy" },
  { key: "overshoot", label: "Overshoot" },
  { key: "anticipate", label: "Anticipate" },
  { key: "bounceOut", label: "Bounce" },
];

const NAMED_APPROX_BEZIER: Record<Exclude<NamedEasingType, "step">, CubicBezierParams> = {
  linear: { x1: 0, y1: 0, x2: 1, y2: 1 },
  easeIn: { x1: 0.42, y1: 0, x2: 1, y2: 1 },
  easeOut: { x1: 0, y1: 0, x2: 0.58, y2: 1 },
  easeInOut: { x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
};

export function formatEasingBadgeLabel(easing: EasingType): string {
  for (const preset of CARTOON_PRESET_BUTTONS) {
    if (EASING_PRESETS[preset.key] === easing) {
      return preset.label;
    }
  }
  const parsed = parseCubicBezier(easing);
  if (parsed) {
    return `Bezier(${Number(parsed.x1.toFixed(2))},${Number(parsed.y1.toFixed(2))},${Number(parsed.x2.toFixed(2))},${Number(parsed.y2.toFixed(2))})`;
  }
  return easing;
}

// SVG graph coordinate mapping:
// ViewBox: 220 x 190
// Plot area: x in [24, 184] (width 160), y=1 at 58, y=0 at 138 (unit height 80)
// Allows visible overshoot up to y ~= 1.72 and anticipation down to y ~= -0.65 directly in view,
// and dynamically scales if dragged further within [-2, 3].
const SVG_W = 220;
const SVG_H = 190;
const PLOT_LEFT = 24;
const PLOT_WIDTH = 160;
const RAIL_X = 202;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round2(v: number): number {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

export function EasingCurvePopover({
  easing,
  onChangeEasing,
  onPushUndoSnapshot,
  onClose,
}: EasingCurvePopoverProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef<"p1" | "p2" | null>(null);
  const [previewU, setPreviewU] = useState(0);

  // Continuous live preview dot loop (1.5s cycle with brief pause at endpoints)
  useEffect(() => {
    let rafId = 0;
    const start = performance.now();
    const cycleMs = 1500;
    const tick = (now: number) => {
      const elapsed = (now - start) % cycleMs;
      const frac = elapsed / cycleMs;
      // 0..0.75 active travel, 0.75..1.0 hold at 1.0
      const u = frac <= 0.75 ? frac / 0.75 : 1;
      setPreviewU(u);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const isStep = easing === "step";
  const params: CubicBezierParams = useMemo(() => {
    const parsed = parseCubicBezier(easing);
    if (parsed) return parsed;
    if (easing === "step") {
      return { x1: 0, y1: 0, x2: 1, y2: 1 };
    }
    return NAMED_APPROX_BEZIER[easing as Exclude<NamedEasingType, "step">] ?? {
      x1: 0.42,
      y1: 0,
      x2: 0.58,
      y2: 1,
    };
  }, [easing]);

  // Dynamic Y-range so standard overshoot fits comfortably and extreme [-2, 3] stays reachable
  const { yMinView, yMaxView } = useMemo(() => {
    const minY = Math.min(-0.6, params.y1 - 0.15, params.y2 - 0.15);
    const maxY = Math.max(1.65, params.y1 + 0.15, params.y2 + 0.15);
    return {
      yMinView: Math.max(CUBIC_BEZIER_Y_MIN - 0.15, minY),
      yMaxView: Math.min(CUBIC_BEZIER_Y_MAX + 0.15, maxY),
    };
  }, [params.y1, params.y2]);

  const PAD_TOP = 14;
  const PAD_BOTTOM = 14;
  const plotH = SVG_H - PAD_TOP - PAD_BOTTOM;

  const toSvgX = useCallback((x: number) => PLOT_LEFT + x * PLOT_WIDTH, []);
  const toSvgY = useCallback(
    (y: number) => {
      const span = yMaxView - yMinView || 1;
      return PAD_TOP + ((yMaxView - y) / span) * plotH;
    },
    [yMinView, yMaxView, plotH],
  );

  const clientToNormalized = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const svg = svgRef.current;
      if (!svg) return { x: 0.5, y: 0.5 };
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
      const svgX = ((clientX - rect.left) / rect.width) * SVG_W;
      const svgY = ((clientY - rect.top) / rect.height) * SVG_H;
      const x = clamp(
        (svgX - PLOT_LEFT) / PLOT_WIDTH,
        CUBIC_BEZIER_X_MIN,
        CUBIC_BEZIER_X_MAX,
      );
      const span = yMaxView - yMinView || 1;
      const rawY = yMaxView - ((svgY - PAD_TOP) / plotH) * span;
      const y = clamp(rawY, CUBIC_BEZIER_Y_MIN, CUBIC_BEZIER_Y_MAX);
      return { x: round2(x), y: round2(y) };
    },
    [yMinView, yMaxView, plotH],
  );

  const handlePointerDownHandle = (
    which: "p1" | "p2",
    e: ReactPointerEvent<SVGCircleElement>,
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = which;
    onPushUndoSnapshot();
  };

  const handlePointerMoveHandle = (e: ReactPointerEvent<SVGCircleElement>) => {
    const which = draggingRef.current;
    if (!which) return;
    const pt = clientToNormalized(e.clientX, e.clientY);
    const next =
      which === "p1"
        ? formatCubicBezier(pt.x, pt.y, params.x2, params.y2)
        : formatCubicBezier(params.x1, params.y1, pt.x, pt.y);
    onChangeEasing(next, { recordUndo: false });
  };

  const handlePointerUpHandle = (e: ReactPointerEvent<SVGCircleElement>) => {
    if (draggingRef.current) {
      draggingRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  // Sample curve polyline for exact visual representation (works for named, step, and cubic-bezier)
  const curvePathD = useMemo(() => {
    if (isStep) {
      const x0 = toSvgX(0);
      const y0 = toSvgY(0);
      const x1 = toSvgX(1);
      const y1 = toSvgY(1);
      return `M ${x0} ${y0} L ${x1} ${y0} L ${x1} ${y1}`;
    }
    const pts: string[] = [];
    const steps = 48;
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const y = evaluateEasing(easing, u);
      pts.push(`${i === 0 ? "M" : "L"} ${toSvgX(u).toFixed(2)} ${toSvgY(y).toFixed(2)}`);
    }
    return pts.join(" ");
  }, [easing, isStep, toSvgX, toSvgY]);

  const previewY = evaluateEasing(easing, previewU);
  const p0x = toSvgX(0);
  const p0y = toSvgY(0);
  const p3x = toSvgX(1);
  const p3y = toSvgY(1);
  const p1x = toSvgX(params.x1);
  const p1y = toSvgY(params.y1);
  const p2x = toSvgX(params.x2);
  const p2y = toSvgY(params.y2);

  const handleNumericChange = (
    field: keyof CubicBezierParams,
    raw: string,
  ) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    const isX = field === "x1" || field === "x2";
    const clamped = isX
      ? clamp(val, CUBIC_BEZIER_X_MIN, CUBIC_BEZIER_X_MAX)
      : clamp(val, CUBIC_BEZIER_Y_MIN, CUBIC_BEZIER_Y_MAX);
    const next = { ...params, [field]: clamped };
    onChangeEasing(formatCubicBezier(next.x1, next.y1, next.x2, next.y2), {
      recordUndo: true,
    });
  };

  return (
    <div
      className="easing-popover"
      role="dialog"
      aria-label="Easing Curve Editor"
    >
      <div className="easing-popover__header">
        <span>Easing Curve</span>
        <button
          type="button"
          className="icon-btn icon-btn--xs"
          onClick={onClose}
          aria-label="Close easing editor"
        >
          <X size={13} />
        </button>
      </div>

      {/* Interactive 2D SVG Curve Canvas */}
      <div className="easing-popover__graph-wrap">
        <svg
          ref={svgRef}
          className="easing-popover__svg"
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          role="img"
          aria-label={`Easing curve ${easing}`}
        >
          {/* Unit [0,1]x[0,1] reference box */}
          <rect
            x={p0x}
            y={p3y}
            width={PLOT_WIDTH}
            height={p0y - p3y}
            className="easing-graph__unit-box"
          />

          {/* Diagonal linear reference */}
          <line
            x1={p0x}
            y1={p0y}
            x2={p3x}
            y2={p3y}
            className="easing-graph__diag"
          />

          {/* Overshoot / Anticipation labels */}
          <text x={p0x - 4} y={p3y + 3} className="easing-graph__axis-lbl" textAnchor="end">
            1
          </text>
          <text x={p0x - 4} y={p0y + 3} className="easing-graph__axis-lbl" textAnchor="end">
            0
          </text>

          {/* Tangent arms for P1 and P2 */}
          {!isStep && (
            <>
              <line
                x1={p0x}
                y1={p0y}
                x2={p1x}
                y2={p1y}
                className="easing-graph__tangent easing-graph__tangent--p1"
              />
              <line
                x1={p3x}
                y1={p3y}
                x2={p2x}
                y2={p2y}
                className="easing-graph__tangent easing-graph__tangent--p2"
              />
            </>
          )}

          {/* Main Easing Curve */}
          <path d={curvePathD} className="easing-graph__curve" />

          {/* Endpoints */}
          <circle cx={p0x} cy={p0y} r={3.5} className="easing-graph__endpoint" />
          <circle cx={p3x} cy={p3y} r={3.5} className="easing-graph__endpoint" />

          {/* Live animated preview dot on curve */}
          <circle
            cx={toSvgX(previewU)}
            cy={toSvgY(previewY)}
            r={3.5}
            className="easing-graph__preview-dot"
          />

          {/* Side vertical motion preview rail */}
          <line
            x1={RAIL_X}
            y1={p3y}
            x2={RAIL_X}
            y2={p0y}
            className="easing-graph__rail"
          />
          <circle
            cx={RAIL_X}
            cy={toSvgY(previewY)}
            r={4.5}
            className="easing-graph__rail-dot"
          />

          {/* Draggable P1 and P2 Control Handles */}
          {!isStep && (
            <>
              <circle
                cx={p1x}
                cy={p1y}
                r={6.5}
                className="easing-graph__handle easing-graph__handle--p1"
                onPointerDown={(e) => handlePointerDownHandle("p1", e)}
                onPointerMove={handlePointerMoveHandle}
                onPointerUp={handlePointerUpHandle}
                onPointerCancel={handlePointerUpHandle}
              >
                <title>{`P1 (${params.x1}, ${params.y1}) — drag to adjust`}</title>
              </circle>
              <circle
                cx={p2x}
                cy={p2y}
                r={6.5}
                className="easing-graph__handle easing-graph__handle--p2"
                onPointerDown={(e) => handlePointerDownHandle("p2", e)}
                onPointerMove={handlePointerMoveHandle}
                onPointerUp={handlePointerUpHandle}
                onPointerCancel={handlePointerUpHandle}
              >
                <title>{`P2 (${params.x2}, ${params.y2}) — drag to adjust`}</title>
              </circle>
            </>
          )}
        </svg>
      </div>

      {/* Live Numeric Readout & Direct Coordinate Inputs */}
      <div className="easing-popover__readout">
        <code className="easing-popover__code" title={easing}>
          {easing}
        </code>
      </div>

      {!isStep && (
        <div className="easing-popover__coords">
          <label className="easing-coord-field">
            <span>x1</span>
            <input
              type="number"
              className="studio-input studio-input--xs"
              min={CUBIC_BEZIER_X_MIN}
              max={CUBIC_BEZIER_X_MAX}
              step={0.05}
              value={params.x1}
              onChange={(e) => handleNumericChange("x1", e.target.value)}
            />
          </label>
          <label className="easing-coord-field">
            <span>y1</span>
            <input
              type="number"
              className="studio-input studio-input--xs"
              min={CUBIC_BEZIER_Y_MIN}
              max={CUBIC_BEZIER_Y_MAX}
              step={0.05}
              value={params.y1}
              onChange={(e) => handleNumericChange("y1", e.target.value)}
            />
          </label>
          <label className="easing-coord-field">
            <span>x2</span>
            <input
              type="number"
              className="studio-input studio-input--xs"
              min={CUBIC_BEZIER_X_MIN}
              max={CUBIC_BEZIER_X_MAX}
              step={0.05}
              value={params.x2}
              onChange={(e) => handleNumericChange("x2", e.target.value)}
            />
          </label>
          <label className="easing-coord-field">
            <span>y2</span>
            <input
              type="number"
              className="studio-input studio-input--xs"
              min={CUBIC_BEZIER_Y_MIN}
              max={CUBIC_BEZIER_Y_MAX}
              step={0.05}
              value={params.y2}
              onChange={(e) => handleNumericChange("y2", e.target.value)}
            />
          </label>
        </div>
      )}

      {/* Cartoon Presets */}
      <div className="easing-popover__section">
        <span className="easing-popover__label">Cartoon Presets</span>
        <div className="easing-pill-grid">
          {CARTOON_PRESET_BUTTONS.map((preset) => {
            const presetVal = EASING_PRESETS[preset.key];
            const active = easing === presetVal;
            return (
              <button
                key={preset.key}
                type="button"
                className={`easing-pill easing-pill--cartoon ${active ? "is-active" : ""}`}
                onClick={() => onChangeEasing(presetVal, { recordUndo: true })}
                title={presetVal}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Named Easings */}
      <div className="easing-popover__section">
        <span className="easing-popover__label">Standard</span>
        <div className="easing-pill-grid easing-pill-grid--named">
          {NAMED_BUTTONS.map((btn) => {
            const active = easing === btn.value;
            return (
              <button
                key={btn.value}
                type="button"
                className={`easing-pill ${active ? "is-active" : ""}`}
                onClick={() => onChangeEasing(btn.value, { recordUndo: true })}
              >
                {btn.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
