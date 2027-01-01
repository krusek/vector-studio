import {
  buildSpritesheetAtlas,
  computeExportFrameTimestamps,
  encodeGifFrames,
  exportSpritesheetSvg,
  exportStandaloneRuntimeHtml,
  type GifFrameInput,
} from "../core/exportFormats";
import { exportFrameToSvg } from "../core/svgExport";
import type { AnimationDocument, RigDocument } from "../core/types";

export interface BrowserExportResult {
  ok: boolean;
  /** Human-readable summary or error/fallback message. */
  message: string;
  /** True when the browser lacks native APIs for the requested format (e.g. WebM). */
  unsupported?: boolean;
  /** Detailed error string if export failed. */
  error?: string;
}

export interface BrowserExportOptions {
  /** Filename prefix without extension, e.g. "starter-mascot-wave". */
  baseName: string;
  /** Optional FPS override (defaults to animation.fps). */
  fps?: number;
  /** Optional target width in pixels (defaults to rig.canvas.width). */
  width?: number;
  /** Spritesheet column count (default: 4). */
  cols?: number;
  /** Spritesheet tile padding in pixels (default: 0). */
  padding?: number;
  /** Background override ("transparent" or CSS color; defaults to rig.canvas.background). */
  background?: string;
  /** Optional progress callback (fraction in [0, 1]). */
  onProgress?: (fraction: number, label: string) => void;
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadSvgToImage(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to rasterize SVG frame in browser."));
    };
    img.src = url;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("Browser failed to encode PNG blob from canvas."));
      }
    }, "image/png");
  });
}

function resolveTargetDimensions(
  rig: RigDocument,
  targetWidth?: number,
): { width: number; height: number } {
  const baseW = Math.max(1, Math.round(rig.canvas.width));
  const baseH = Math.max(1, Math.round(rig.canvas.height));
  if (targetWidth !== undefined && Number.isFinite(targetWidth) && targetWidth > 0) {
    const w = Math.max(1, Math.round(targetWidth));
    const h = Math.max(1, Math.round((baseH / baseW) * w));
    return { width: w, height: h };
  }
  return { width: baseW, height: baseH };
}

function isTransparentBackground(bg: string | undefined): boolean {
  return !bg || bg === "transparent" || bg === "none";
}

/**
 * Rasterizes the packed spritesheet SVG onto an offscreen canvas and downloads
 * both `<baseName>-spritesheet.png` and `<baseName>-spritesheet.atlas.json`.
 */
export async function exportSpritesheetDownload(
  rig: RigDocument,
  animation: AnimationDocument,
  options: BrowserExportOptions,
): Promise<BrowserExportResult> {
  try {
    options.onProgress?.(0.1, "Composing spritesheet...");
    const cols = options.cols ?? 4;
    const padding = options.padding ?? 0;
    const tileWidth = options.width ?? Math.min(256, Math.round(rig.canvas.width));
    const background = options.background ?? "transparent";

    const result = exportSpritesheetSvg(rig, animation, {
      fps: options.fps,
      cols,
      tileWidth,
      padding,
      background,
    });

    options.onProgress?.(0.45, "Rasterizing spritesheet PNG...");
    const img = await loadSvgToImage(result.svg);
    const canvas = document.createElement("canvas");
    canvas.width = result.layout.width;
    canvas.height = result.layout.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not acquire 2D canvas context for spritesheet export.");
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    options.onProgress?.(0.8, "Encoding PNG & Atlas JSON...");
    const pngFilename = `${options.baseName}-spritesheet.png`;
    const atlasFilename = `${options.baseName}-spritesheet.atlas.json`;

    const pngBlob = await canvasToPngBlob(canvas);
    const atlas = buildSpritesheetAtlas(
      rig,
      animation,
      result.layout,
      result.timestamps,
      pngFilename,
    );
    const atlasBlob = new Blob([`${JSON.stringify(atlas, null, 2)}\n`], {
      type: "application/json;charset=utf-8",
    });

    triggerBrowserDownload(pngBlob, pngFilename);
    window.setTimeout(() => triggerBrowserDownload(atlasBlob, atlasFilename), 150);

    options.onProgress?.(1, "Spritesheet exported");
    return {
      ok: true,
      message: `Exported ${pngFilename} + .atlas.json (${result.layout.frameCount} frames, ${result.layout.width}×${result.layout.height})`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `Spritesheet export failed: ${msg}`,
      error: msg,
    };
  }
}

/**
 * Rasterizes sampled animation frames onto an offscreen canvas, encodes them
 * via pure-JS `gifenc` (`encodeGifFrames`), and downloads `<baseName>.gif`.
 */
export async function exportAnimatedGifDownload(
  rig: RigDocument,
  animation: AnimationDocument,
  options: BrowserExportOptions,
): Promise<BrowserExportResult> {
  try {
    const exportFps = options.fps ?? Math.min(24, animation.fps);
    const timestamps = computeExportFrameTimestamps(animation, { fps: exportFps });
    const { width, height } = resolveTargetDimensions(
      rig,
      options.width ?? Math.min(384, Math.round(rig.canvas.width)),
    );
    const effectiveBackground =
      options.background !== undefined ? options.background : rig.canvas.background;
    const transparent = isTransparentBackground(effectiveBackground);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Could not acquire 2D canvas context for GIF export.");
    }

    const gifFrames: GifFrameInput[] = [];
    for (let i = 0; i < timestamps.length; i += 1) {
      options.onProgress?.(
        (i / timestamps.length) * 0.8,
        `Rendering GIF frame ${i + 1}/${timestamps.length}...`,
      );
      const svg = exportFrameToSvg(rig, {
        animation,
        time: timestamps[i],
        background: effectiveBackground,
      });
      const img = await loadSvgToImage(svg);
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      gifFrames.push({
        rgba: new Uint8Array(
          imageData.data.buffer,
          imageData.data.byteOffset,
          imageData.data.byteLength,
        ).slice(),
        width,
        height,
      });
    }

    options.onProgress?.(0.9, "Encoding GIF89a...");
    const bytes = encodeGifFrames(gifFrames, {
      fps: exportFps,
      loop: animation.loop,
      transparent,
    });

    const filename = `${options.baseName}.gif`;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: "image/gif" });
    triggerBrowserDownload(blob, filename);

    options.onProgress?.(1, "GIF exported");
    return {
      ok: true,
      message: `Exported ${filename} (${gifFrames.length} frames, ${(bytes.byteLength / 1024).toFixed(1)} KB)`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `GIF export failed: ${msg}`,
      error: msg,
    };
  }
}

/**
 * Generates a self-contained HTML5 vector player via `exportStandaloneRuntimeHtml`
 * and downloads `<baseName>-player.html`.
 */
export function exportStandaloneHtmlDownload(
  rig: RigDocument,
  animation: AnimationDocument,
  options: BrowserExportOptions,
): BrowserExportResult {
  try {
    options.onProgress?.(0.2, "Building standalone HTML player...");
    const result = exportStandaloneRuntimeHtml(rig, animation, {
      fps: options.fps,
      background: options.background,
    });

    const filename = `${options.baseName}-player.html`;
    const blob = new Blob([result.html], { type: "text/html;charset=utf-8" });
    triggerBrowserDownload(blob, filename);

    options.onProgress?.(1, "Standalone HTML exported");
    return {
      ok: true,
      message: `Exported ${filename} (${result.uniqueFrameCount} unique frames, ${(result.runtimeScriptBytes / 1024).toFixed(1)} KB player)`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `Standalone HTML export failed: ${msg}`,
      error: msg,
    };
  }
}

/**
 * Returns the best supported `video/webm` MIME type, or `null` if the browser
 * does not support `MediaRecorder` + `HTMLCanvasElement.captureStream`.
 */
export function pickSupportedWebmMimeType(): string | null {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof HTMLCanvasElement === "undefined" ||
    typeof HTMLCanvasElement.prototype.captureStream !== "function"
  ) {
    return null;
  }
  const candidates = [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  for (const mime of candidates) {
    try {
      if (typeof MediaRecorder.isTypeSupported === "function") {
        if (MediaRecorder.isTypeSupported(mime)) {
          return mime;
        }
      } else {
        return "video/webm";
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

export function isWebmExportSupported(): boolean {
  return pickSupportedWebmMimeType() !== null;
}

/**
 * Captures sampled frames onto an offscreen canvas using browser-native
 * `HTMLCanvasElement.captureStream()` + `MediaRecorder` (`video/webm`).
 * Returns a clean, non-throwing unsupported fallback result when unavailable.
 */
export async function exportWebmVideoDownload(
  rig: RigDocument,
  animation: AnimationDocument,
  options: BrowserExportOptions,
): Promise<BrowserExportResult> {
  const mimeType = pickSupportedWebmMimeType();
  if (!mimeType) {
    return {
      ok: false,
      unsupported: true,
      message:
        "WebM video recording is not supported in this browser (MediaRecorder or canvas.captureStream unavailable). Try Animated GIF or Standalone Web Player (.html) instead.",
    };
  }

  try {
    const exportFps = options.fps ?? animation.fps;
    const timestamps = computeExportFrameTimestamps(animation, { fps: exportFps });
    const { width, height } = resolveTargetDimensions(rig, options.width);
    const effectiveBackground =
      options.background !== undefined ? options.background : rig.canvas.background;
    const bgFill = isTransparentBackground(effectiveBackground)
      ? "#090e1a"
      : effectiveBackground;

    // Pre-rasterize frames so MediaRecorder timing is smooth and jitter-free
    const renderedFrames: HTMLImageElement[] = [];
    for (let i = 0; i < timestamps.length; i += 1) {
      options.onProgress?.(
        (i / timestamps.length) * 0.5,
        `Preparing WebM frame ${i + 1}/${timestamps.length}...`,
      );
      const svg = exportFrameToSvg(rig, {
        animation,
        time: timestamps[i],
        background: bgFill,
      });
      renderedFrames.push(await loadSvgToImage(svg));
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not acquire 2D canvas context for WebM recording.");
    }

    const stream = canvas.captureStream(exportFps);
    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(stream, { mimeType });

    const stoppedPromise = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };
      recorder.onerror = () => {
        reject(new Error("Browser MediaRecorder encountered an error while recording WebM."));
      };
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: mimeType }));
      };
    });

    recorder.start();
    const frameIntervalMs = Math.max(16, Math.round(1000 / exportFps));

    for (let i = 0; i < renderedFrames.length; i += 1) {
      options.onProgress?.(
        0.5 + (i / renderedFrames.length) * 0.45,
        `Recording WebM frame ${i + 1}/${renderedFrames.length}...`,
      );
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(renderedFrames[i], 0, 0, width, height);
      await new Promise((r) => window.setTimeout(r, frameIntervalMs));
    }

    recorder.stop();
    for (const track of stream.getTracks()) {
      track.stop();
    }

    const webmBlob = await stoppedPromise;
    const filename = `${options.baseName}.webm`;
    triggerBrowserDownload(webmBlob, filename);

    options.onProgress?.(1, "WebM exported");
    return {
      ok: true,
      message: `Exported ${filename} (${renderedFrames.length} frames, ${(webmBlob.size / 1024).toFixed(1)} KB)`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `WebM export failed: ${msg}. Try Animated GIF or Standalone Web Player (.html) instead.`,
      error: msg,
    };
  }
}
