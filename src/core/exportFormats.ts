import { GIFEncoder, applyPalette, quantize } from "gifenc";
import { formatSvgNumber } from "./math";
import { renderFrameInnerSvg } from "./svgExport";
import type { AnimationDocument, RigDocument } from "./types";

/** Headless / core animated export formats (CLI + Browser). */
export type ExportFormat = "gif" | "spritesheet" | "runtime";

/** Full Web Editor export menu formats (includes static SVG & browser-only WebM). */
export type EditorExportFormat = "svg" | ExportFormat | "webm";

export const MAX_EXPORT_FRAMES = 600;

export interface ExportFrameTimestampOptions {
  /** Override sampling FPS (defaults to animation.fps). */
  fps?: number;
  /** Explicit frame count override (mutually exclusive with fps-derived count). */
  frames?: number;
}

export interface SpritesheetExportOptions extends ExportFrameTimestampOptions {
  /** Columns in the grid (default: 4, integer >= 1). */
  cols?: number;
  /** Single tile width in pixels (default: rig.canvas.width or scaled width). */
  tileWidth?: number;
  /** Scale multiplier applied to rig.canvas dimensions (exclusive with tileWidth). */
  scale?: number;
  /** Inter-tile padding in pixels (default: 0, integer >= 0). */
  padding?: number;
  /** Background override (`"transparent"` or CSS color; defaults to rig.canvas.background). */
  background?: string;
}

export interface SpritesheetLayout {
  cols: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  padding: number;
  width: number;
  height: number;
  frameCount: number;
}

export interface SpritesheetAtlasFrame {
  index: number;
  time: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpritesheetAtlasMeta {
  image: string;
  character: string;
  animation: string;
  duration: number;
  fps: number;
  loop: boolean;
  stepHold: number;
  frameCount: number;
  cols: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  padding: number;
  width: number;
  height: number;
}

export interface SpritesheetAtlas {
  schemaVersion: "1.0";
  meta: SpritesheetAtlasMeta;
  frames: SpritesheetAtlasFrame[];
}

export interface SpritesheetSvgResult {
  svg: string;
  layout: SpritesheetLayout;
  timestamps: number[];
}

export interface GifFrameInput {
  /** Tightly packed RGBA pixels (`width * height * 4` bytes). */
  rgba: Uint8Array;
  width: number;
  height: number;
  /** Optional per-frame delay override in ms (clamped >= 20ms). */
  delayMs?: number;
}

export interface GifEncodeOptions {
  /** Target playback FPS used to compute default frame delay (clamped >= 20ms). */
  fps: number;
  /** True => repeat: 0 (infinite loop); False => repeat: -1 (play once). */
  loop: boolean;
  /** True when background === "transparent" (uses rgba4444 + transparentIndex). */
  transparent: boolean;
  /** Maximum palette colors in [2, 256]. Default: 256. */
  maxColors?: number;
}

export interface StandaloneRuntimeOptions extends ExportFrameTimestampOptions {
  /** Background override (`"transparent"` or CSS color; defaults to rig.canvas.background). */
  background?: string;
  /** Document `<title>` (defaults to `${rig.name} — ${animation.name}`). */
  title?: string;
  /** Show compact play/pause + loop HUD controls (default: true). */
  controls?: boolean;
}

export interface StandaloneRuntimeResult {
  html: string;
  frameCount: number;
  uniqueFrameCount: number;
  runtimeScriptBytes: number;
  timestamps: number[];
}

function roundTime6(t: number): number {
  const rounded = Math.round(t * 1e6) / 1e6;
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Computes frame sample timestamps in seconds:
 * - Explicit `frames`: N evenly spaced samples (loop: `[0, duration)`, non-loop: `[0, duration]`).
 * - Default: `loop: true` => `N = Math.max(1, Math.round(duration * exportFps))` over `[0, duration)`.
 *            `loop: false` => `N = Math.max(2, Math.round(duration * exportFps) + 1)` over `[0, duration]`.
 * Throws Error if computed count exceeds `MAX_EXPORT_FRAMES` (600) or inputs are invalid.
 */
export function computeExportFrameTimestamps(
  animation: AnimationDocument,
  options?: ExportFrameTimestampOptions,
): number[] {
  const duration = animation.duration;
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Animation duration must be positive (got ${duration}).`);
  }

  let count: number;
  if (options?.frames !== undefined) {
    if (
      !Number.isFinite(options.frames) ||
      !Number.isInteger(options.frames) ||
      options.frames < 1
    ) {
      throw new Error(
        `Export --frames must be a positive integer (got ${options.frames}).`,
      );
    }
    count = options.frames;
  } else {
    const exportFps = options?.fps ?? animation.fps;
    if (!Number.isFinite(exportFps) || exportFps <= 0) {
      throw new Error(
        `Export --fps must be a positive finite number (got ${exportFps}).`,
      );
    }
    count = animation.loop
      ? Math.max(1, Math.round(duration * exportFps))
      : Math.max(2, Math.round(duration * exportFps) + 1);
  }

  if (count > MAX_EXPORT_FRAMES) {
    throw new Error(
      `Export frame count (${count}) exceeds safety cap of ${MAX_EXPORT_FRAMES} frames. Reduce --fps or specify a smaller --frames value.`,
    );
  }

  if (count === 1) {
    return [0];
  }

  const timestamps: number[] = [];
  if (animation.loop) {
    for (let i = 0; i < count; i += 1) {
      timestamps.push(roundTime6((i * duration) / count));
    }
  } else {
    for (let i = 0; i < count; i += 1) {
      const t = i === count - 1 ? duration : (i * duration) / (count - 1);
      timestamps.push(roundTime6(t));
    }
  }
  return timestamps;
}

/**
 * Composes all sampled animation frames into a packed vector SVG grid
 * with unique per-tile `<clipPath>` ID prefixes (`f0_`, `f1_`, ...).
 */
export function exportSpritesheetSvg(
  rig: RigDocument,
  animation: AnimationDocument,
  options?: SpritesheetExportOptions,
): SpritesheetSvgResult {
  if (options?.tileWidth !== undefined && options?.scale !== undefined) {
    throw new Error("Spritesheet export options tileWidth and scale are mutually exclusive.");
  }

  const cols = options?.cols ?? 4;
  if (!Number.isFinite(cols) || !Number.isInteger(cols) || cols < 1) {
    throw new Error(`Spritesheet cols must be an integer >= 1 (got ${cols}).`);
  }

  const padding = options?.padding ?? 0;
  if (!Number.isFinite(padding) || !Number.isInteger(padding) || padding < 0) {
    throw new Error(
      `Spritesheet padding must be an integer >= 0 (got ${padding}).`,
    );
  }

  let tileWidth: number;
  let tileHeight: number;
  if (options?.tileWidth !== undefined) {
    if (!Number.isFinite(options.tileWidth) || options.tileWidth <= 0) {
      throw new Error(
        `Spritesheet tileWidth must be a positive number (got ${options.tileWidth}).`,
      );
    }
    tileWidth = Math.max(1, Math.round(options.tileWidth));
    tileHeight = Math.max(
      1,
      Math.round((rig.canvas.height / rig.canvas.width) * tileWidth),
    );
  } else if (options?.scale !== undefined) {
    if (!Number.isFinite(options.scale) || options.scale <= 0) {
      throw new Error(
        `Spritesheet scale must be a positive number (got ${options.scale}).`,
      );
    }
    tileWidth = Math.max(1, Math.round(rig.canvas.width * options.scale));
    tileHeight = Math.max(1, Math.round(rig.canvas.height * options.scale));
  } else {
    tileWidth = Math.max(1, Math.round(rig.canvas.width));
    tileHeight = Math.max(1, Math.round(rig.canvas.height));
  }

  const timestamps = computeExportFrameTimestamps(animation, options);
  const frameCount = timestamps.length;
  const rows = Math.max(1, Math.ceil(frameCount / cols));
  const width = cols * tileWidth + (cols - 1) * padding;
  const height = rows * tileHeight + (rows - 1) * padding;

  const effectiveBackground =
    options?.background !== undefined
      ? options.background
      : rig.canvas.background;
  const isOpaqueBg =
    Boolean(effectiveBackground) &&
    effectiveBackground !== "transparent" &&
    effectiveBackground !== "none";

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${formatSvgNumber(width)} ${formatSvgNumber(height)}" width="${formatSvgNumber(width)}" height="${formatSvgNumber(height)}">`,
  ];

  if (isOpaqueBg) {
    lines.push(
      `  <rect width="${formatSvgNumber(width)}" height="${formatSvgNumber(height)}" fill="${escapeXmlAttr(effectiveBackground)}" />`,
    );
  }

  const vbW = formatSvgNumber(rig.canvas.width);
  const vbH = formatSvgNumber(rig.canvas.height);

  for (let i = 0; i < frameCount; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = col * (tileWidth + padding);
    const y = row * (tileHeight + padding);

    const inner = renderFrameInnerSvg(rig, {
      animation,
      time: timestamps[i],
      background: "transparent",
      idPrefix: `f${i}_`,
    });

    lines.push(
      `  <svg x="${formatSvgNumber(x)}" y="${formatSvgNumber(y)}" width="${formatSvgNumber(tileWidth)}" height="${formatSvgNumber(tileHeight)}" viewBox="0 0 ${vbW} ${vbH}">`,
    );
    if (inner.length > 0) {
      lines.push(inner);
    }
    lines.push("  </svg>");
  }

  lines.push("</svg>");

  const layout: SpritesheetLayout = {
    cols,
    rows,
    tileWidth,
    tileHeight,
    padding,
    width,
    height,
    frameCount,
  };

  return {
    svg: `${lines.join("\n")}\n`,
    layout,
    timestamps,
  };
}

/** Alias matching spec FR-007 naming. */
export const composeSpritesheetSvg = exportSpritesheetSvg;

/**
 * Builds the companion `.atlas.json` object matching the composed spritesheet grid layout.
 */
export function buildSpritesheetAtlas(
  rig: RigDocument,
  animation: AnimationDocument,
  layout: SpritesheetLayout,
  timestamps: number[],
  imageFilename: string,
): SpritesheetAtlas {
  const frames: SpritesheetAtlasFrame[] = timestamps.map((time, index) => {
    const col = index % layout.cols;
    const row = Math.floor(index / layout.cols);
    return {
      index,
      time,
      x: col * (layout.tileWidth + layout.padding),
      y: row * (layout.tileHeight + layout.padding),
      width: layout.tileWidth,
      height: layout.tileHeight,
    };
  });

  return {
    schemaVersion: "1.0",
    meta: {
      image: imageFilename,
      character: rig.name,
      animation: animation.name,
      duration: animation.duration,
      fps: animation.fps,
      loop: animation.loop,
      stepHold:
        animation.stepHold !== undefined && animation.stepHold > 1
          ? animation.stepHold
          : 1,
      frameCount: layout.frameCount,
      cols: layout.cols,
      rows: layout.rows,
      tileWidth: layout.tileWidth,
      tileHeight: layout.tileHeight,
      padding: layout.padding,
      width: layout.width,
      height: layout.height,
    },
    frames,
  };
}

/**
 * Encodes RGBA frames into a valid GIF89a binary buffer via pure-JS `gifenc`.
 * - Uses `rgba4444` + `oneBitAlpha: true` + `transparentIndex` when `transparent: true`.
 * - Uses `rgb565` when opaque.
 * - Clamps frame delay to `>= 20ms` (`2` centiseconds) to avoid browser delay throttling.
 * - Sets `repeat: loop ? 0 : -1`.
 */
export function encodeGifFrames(
  frames: GifFrameInput[],
  options: GifEncodeOptions,
): Uint8Array {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error("GIF encoding requires at least 1 frame.");
  }
  if (frames.length > MAX_EXPORT_FRAMES) {
    throw new Error(
      `GIF frame count (${frames.length}) exceeds safety cap of ${MAX_EXPORT_FRAMES} frames.`,
    );
  }
  if (!Number.isFinite(options.fps) || options.fps <= 0) {
    throw new Error(`GIF fps must be a positive finite number (got ${options.fps}).`);
  }

  const maxColors = Math.max(
    2,
    Math.min(256, Math.round(options.maxColors ?? 256)),
  );
  const defaultDelayMs = Math.max(20, Math.round(1000 / options.fps));
  const format = options.transparent ? "rgba4444" : "rgb565";
  const repeat = options.loop ? 0 : -1;

  const gif = GIFEncoder();

  for (let i = 0; i < frames.length; i += 1) {
    const frame = frames[i];
    const expectedBytes = frame.width * frame.height * 4;
    if (frame.rgba.length !== expectedBytes) {
      throw new Error(
        `GIF frame ${i} RGBA length mismatch: expected ${expectedBytes} bytes for ${frame.width}x${frame.height}, got ${frame.rgba.length}.`,
      );
    }

    const palette = quantize(
      frame.rgba,
      maxColors,
      options.transparent
        ? { format: "rgba4444", oneBitAlpha: true }
        : { format: "rgb565" },
    );

    let transparentIndex = -1;
    if (options.transparent) {
      for (let p = 0; p < palette.length; p += 1) {
        const entry = palette[p];
        if (entry.length === 4 && entry[3] === 0) {
          transparentIndex = p;
          break;
        }
      }
    }

    const indexed = applyPalette(frame.rgba, palette, format);
    const delay = Math.max(20, Math.round(frame.delayMs ?? defaultDelayMs));

    gif.writeFrame(indexed, frame.width, frame.height, {
      palette,
      delay,
      ...(i === 0 ? { repeat } : {}),
      ...(options.transparent && transparentIndex >= 0
        ? { transparent: true, transparentIndex, dispose: 2 }
        : {}),
    });
  }

  gif.finish();
  return gif.bytes();
}

/** Alias matching spec FR-007 naming. */
export const encodeAnimatedGif = encodeGifFrames;

const STANDALONE_PLAYER_SCRIPT = `(function(){
var d=JSON.parse(document.getElementById("vs-data").textContent);
var stage=document.getElementById("vs-stage");
var btnPlay=document.getElementById("vs-play");
var btnLoop=document.getElementById("vs-loop");
var lblTime=document.getElementById("vs-time");
var playing=true,loop=!!d.loop,speed=1,t=0,lastTs=0,curUnique=-1;
var dur=d.duration||1,n=d.indices.length;
function idxFor(sec){
if(n<=1)return 0;
var frac=dur>0?sec/dur:0;
if(loop){frac=((frac%1)+1)%1;return Math.min(n-1,Math.floor(frac*n));}
frac=Math.max(0,Math.min(1,frac));
return Math.min(n-1,Math.round(frac*(n-1)));
}
function render(){
var ui=d.indices[idxFor(t)];
if(ui!==curUnique){curUnique=ui;stage.innerHTML=d.frames[ui]||"";}
if(lblTime)lblTime.textContent=t.toFixed(2)+"s / "+dur.toFixed(2)+"s";
if(btnPlay)btnPlay.textContent=playing?"Pause":"Play";
if(btnLoop)btnLoop.textContent=loop?"Loop: On":"Loop: Off";
}
function tick(ts){
if(!lastTs)lastTs=ts;
var dt=(ts-lastTs)/1000;
lastTs=ts;
if(playing){
t+=dt*speed;
if(t>=dur){if(loop){t=t%dur;}else{t=dur;playing=false;}}
else if(t<0){t=loop?((t%dur)+dur)%dur:0;}
render();
}
requestAnimationFrame(tick);
}
if(btnPlay)btnPlay.addEventListener("click",function(){if(!playing&&!loop&&t>=dur)t=0;playing=!playing;render();});
if(btnLoop)btnLoop.addEventListener("click",function(){loop=!loop;render();});
window.VectorStudioPlayer={
play:function(){if(!loop&&t>=dur)t=0;playing=true;render();},
pause:function(){playing=false;render();},
seek:function(sec){t=Math.max(0,Math.min(dur,Number(sec)||0));render();},
setSpeed:function(s){var v=Number(s);if(isFinite(v)&&v>0)speed=v;},
getState:function(){return{playing:playing,loop:loop,time:t,duration:dur,speed:speed,frameCount:n,uniqueFrameCount:d.frames.length};}
};
render();
requestAnimationFrame(tick);
})();`;

/**
 * Generates a single self-contained HTML5 file with zero external URLs,
 * deduplicated SVG frame payloads (honoring `stepHold`), responsive `viewBox`,
 * inline `< 5 KB` `requestAnimationFrame` player, and `window.VectorStudioPlayer` API.
 */
export function exportStandaloneRuntimeHtml(
  rig: RigDocument,
  animation: AnimationDocument,
  options?: StandaloneRuntimeOptions,
): StandaloneRuntimeResult {
  const timestamps = computeExportFrameTimestamps(animation, options);
  const effectiveBackground =
    options?.background !== undefined
      ? options.background
      : rig.canvas.background;
  const title = options?.title ?? `${rig.name} — ${animation.name}`;
  const showControls = options?.controls !== false;

  const uniqueFrames: string[] = [];
  const frameIndexMap = new Map<string, number>();
  const timelineIndices: number[] = [];

  for (const t of timestamps) {
    const inner = renderFrameInnerSvg(rig, {
      animation,
      time: t,
      background: effectiveBackground,
      idPrefix: "rt_",
    });
    let idx = frameIndexMap.get(inner);
    if (idx === undefined) {
      idx = uniqueFrames.length;
      frameIndexMap.set(inner, idx);
      uniqueFrames.push(inner);
    }
    timelineIndices.push(idx);
  }

  const payload = {
    name: animation.name,
    character: rig.name,
    duration: animation.duration,
    fps: options?.fps ?? animation.fps,
    loop: animation.loop,
    stepHold:
      animation.stepHold !== undefined && animation.stepHold > 1
        ? animation.stepHold
        : 1,
    frames: uniqueFrames,
    indices: timelineIndices,
  };

  // Prevent premature closing of <script> tags in embedded JSON
  const safeJson = JSON.stringify(payload).replace(/<\/script/gi, "<\\/script");
  const runtimeScriptBytes = new TextEncoder().encode(
    STANDALONE_PLAYER_SCRIPT,
  ).length;

  const pageBg =
    effectiveBackground &&
    effectiveBackground !== "transparent" &&
    effectiveBackground !== "none"
      ? effectiveBackground
      : "#111827";

  const vbW = formatSvgNumber(rig.canvas.width);
  const vbH = formatSvgNumber(rig.canvas.height);

  const controlsHtml = showControls
    ? `<div class="vs-hud"><button id="vs-play" type="button">Pause</button><button id="vs-loop" type="button">${animation.loop ? "Loop: On" : "Loop: Off"}</button><span id="vs-time">0.00s / ${animation.duration.toFixed(2)}s</span></div>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtmlText(title)}</title>
<style>
*{box-sizing:border-box}
html,body{margin:0;padding:0;width:100%;height:100%;background:${escapeXmlAttr(pageBg)};color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden}
.vs-wrap{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:12px}
#vs-stage{max-width:100%;max-height:calc(100vh - 64px);width:auto;height:auto;display:block}
.vs-hud{display:flex;align-items:center;gap:8px;background:rgba(15,23,42,0.82);padding:6px 10px;border-radius:8px;font-size:12px}
.vs-hud button{background:#334155;color:#f8fafc;border:1px solid #475569;border-radius:5px;padding:4px 10px;cursor:pointer;font-size:12px}
.vs-hud button:hover{background:#475569}
#vs-time{font-variant-numeric:tabular-nums;color:#cbd5e1;min-width:86px;text-align:right}
</style>
</head>
<body>
<div class="vs-wrap">
<svg id="vs-stage" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vbW} ${vbH}" width="${vbW}" height="${vbH}"></svg>
${controlsHtml}
</div>
<script id="vs-data" type="application/json">${safeJson}</script>
<script>${STANDALONE_PLAYER_SCRIPT}</script>
</body>
</html>
`;

  return {
    html,
    frameCount: timestamps.length,
    uniqueFrameCount: uniqueFrames.length,
    runtimeScriptBytes,
    timestamps,
  };
}

/** Alias matching spec FR-007 naming. */
export const generateStandaloneRuntimeHtml = exportStandaloneRuntimeHtml;
