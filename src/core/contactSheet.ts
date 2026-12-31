import { formatSvgNumber } from "./math";
import type { OnionSkinOptions } from "./onionSkin";
import { renderFrameInnerSvg } from "./svgExport";
import type { AnimationDocument, PoseDocument, RigDocument } from "./types";

export const DEFAULT_CONTACT_SHEET_FRAMES = 8;
export const DEFAULT_CONTACT_SHEET_COLS = 4;
export const DEFAULT_CONTACT_SHEET_TILE_WIDTH = 320;

const SHEET_PADDING = 16;
const SHEET_GAP = 12;
const TILE_LABEL_HEIGHT = 28;

export interface SampleTimestampsInput {
  time?: number;
  times?: number[];
  frames?: number;
  duration: number;
  contactSheet?: boolean;
}

export interface ContactSheetTileInput {
  index: number;
  time?: number;
  label?: string;
  pose?: PoseDocument;
  animation?: AnimationDocument;
}

export interface ContactSheetOptions {
  cols?: number;
  tileWidth?: number;
  background?: string;
  showPivots?: boolean;
  pivotLabels?: boolean;
  /** Optional onion-skin configuration applied to each animation tile. */
  onionSkin?: OnionSkinOptions;
}

export interface ContactSheetResult {
  svg: string;
  width: number;
  height: number;
  cols: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  frameCount: number;
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Samples `frames` evenly spaced timestamps across `[0, duration]`.
 * - `frames === 1` -> `[0]`
 * - `frames >= 2` -> inclusive `0 .. duration`
 */
export function sampleAnimationTimestamps(
  duration: number,
  frames: number,
): number[] {
  if (!Number.isInteger(frames) || frames < 1) {
    throw new Error(`frames must be a positive integer (got ${frames}).`);
  }
  if (frames === 1) {
    return [0];
  }
  const result: number[] = [];
  for (let i = 0; i < frames; i += 1) {
    if (i === frames - 1) {
      result.push(duration);
    } else {
      result.push(Number(((i / (frames - 1)) * duration).toFixed(6)));
    }
  }
  return result;
}

/**
 * Resolves the effective list of animation timestamps from CLI / API sampling options.
 */
export function sampleTimestamps(input: SampleTimestampsInput): number[] {
  if (input.times !== undefined) {
    return [...input.times];
  }
  if (input.time !== undefined) {
    return [input.time];
  }
  if (input.frames !== undefined) {
    return sampleAnimationTimestamps(input.duration, input.frames);
  }
  if (input.contactSheet) {
    return sampleAnimationTimestamps(
      input.duration,
      DEFAULT_CONTACT_SHEET_FRAMES,
    );
  }
  return [0];
}

/**
 * Composes multiple evaluated frames of a rig into a single dark-slate grid SVG
 * with per-tile borders, nested `<svg viewBox>` viewports, and monospace timestamp labels.
 */
export function composeContactSheetSvg(
  rig: RigDocument,
  tiles: ContactSheetTileInput[],
  options?: ContactSheetOptions,
): ContactSheetResult {
  if (tiles.length === 0) {
    throw new Error("composeContactSheetSvg requires at least one tile.");
  }

  const requestedCols = options?.cols ?? DEFAULT_CONTACT_SHEET_COLS;
  const effectiveCols = Math.max(1, Math.min(requestedCols, tiles.length));
  const rows = Math.ceil(tiles.length / effectiveCols);

  const tileWidth = options?.tileWidth ?? DEFAULT_CONTACT_SHEET_TILE_WIDTH;
  const tileHeight = Math.max(
    1,
    Math.round((tileWidth * rig.canvas.height) / rig.canvas.width),
  );
  const tileTotalHeight = tileHeight + TILE_LABEL_HEIGHT;

  const sheetWidth =
    SHEET_PADDING * 2 +
    effectiveCols * tileWidth +
    (effectiveCols - 1) * SHEET_GAP;
  const sheetHeight =
    SHEET_PADDING * 2 +
    rows * tileTotalHeight +
    (rows - 1) * SHEET_GAP;

  const canvasW = formatSvgNumber(rig.canvas.width);
  const canvasH = formatSvgNumber(rig.canvas.height);
  const pivotLabels = options?.pivotLabels ?? false;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sheetWidth} ${sheetHeight}" width="${sheetWidth}" height="${sheetHeight}">`,
    `  <rect width="${sheetWidth}" height="${sheetHeight}" fill="#0f172a" />`,
  ];

  for (let i = 0; i < tiles.length; i += 1) {
    const tile = tiles[i];
    const col = i % effectiveCols;
    const row = Math.floor(i / effectiveCols);
    const tx = SHEET_PADDING + col * (tileWidth + SHEET_GAP);
    const ty = SHEET_PADDING + row * (tileTotalHeight + SHEET_GAP);

    const innerSvg = renderFrameInnerSvg(rig, {
      pose: tile.pose,
      animation: tile.animation,
      time: tile.time,
      background: options?.background,
      showPivots: options?.showPivots,
      pivotLabels,
      idPrefix: `tile-${tile.index}-`,
      onionSkin: options?.onionSkin,
    });

    const labelText =
      tile.label ?? `#${tile.index}  t=${(tile.time ?? 0).toFixed(2)}s`;

    lines.push(`  <g data-tile-index="${tile.index}">`);
    lines.push(
      `    <rect x="${tx}" y="${ty}" width="${tileWidth}" height="${tileTotalHeight}" rx="6" fill="#1e293b" stroke="#334155" stroke-width="1" />`,
    );
    lines.push(
      `    <svg x="${tx}" y="${ty}" width="${tileWidth}" height="${tileHeight}" viewBox="0 0 ${canvasW} ${canvasH}" overflow="hidden">`,
    );
    if (innerSvg.length > 0) {
      for (const innerLine of innerSvg.split("\n")) {
        lines.push(`    ${innerLine}`);
      }
    }
    lines.push("    </svg>");
    lines.push(
      `    <line x1="${tx}" y1="${ty + tileHeight}" x2="${tx + tileWidth}" y2="${ty + tileHeight}" stroke="#334155" stroke-width="1" />`,
    );
    lines.push(
      `    <text x="${tx + 10}" y="${ty + tileHeight + 19}" font-family="DejaVu Sans Mono, Liberation Mono, Menlo, Consolas, monospace" font-size="13" fill="#f8fafc">${escapeXmlText(labelText)}</text>`,
    );
    lines.push("  </g>");
  }

  lines.push("</svg>");

  return {
    svg: `${lines.join("\n")}\n`,
    width: sheetWidth,
    height: sheetHeight,
    cols: effectiveCols,
    rows,
    tileWidth,
    tileHeight,
    frameCount: tiles.length,
  };
}
