import { evaluateScene, type EvaluateSceneOptions } from "./evaluate";
import { applyMatrixToPoint, formatSvgNumber, matrixToSvg } from "./math";
import {
  buildOnionSkinTintFilterMatrix,
  computeOnionSkinGhosts,
  type OnionSkinOptions,
} from "./onionSkin";
import type {
  EvaluatedNode,
  EvaluationResult,
  Matrix2D,
  RigDocument,
  RigNode,
  ShapeNode,
} from "./types";

export interface SvgExportOptions extends EvaluateSceneOptions {
  background?: string;
  showPivots?: boolean;
  pivotLabels?: boolean;
  idPrefix?: string;
  /** Optional onion-skin configuration (applied when `animation` is provided). */
  onionSkin?: OnionSkinOptions;
}

export type ExportFrameOptions = SvgExportOptions;

export interface PivotOverlayOptions {
  showLabels?: boolean;
}

export function sanitizeSvgId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, "_");
}

export function buildClipPathId(
  nodeId: string,
  clipShapeId: string,
  idPrefix = "",
): string {
  return `${sanitizeSvgId(idPrefix)}vstudio-clip-${sanitizeSvgId(nodeId)}-${sanitizeSvgId(clipShapeId)}`;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function buildStyleAttrs(node: ShapeNode): string {
  const attrs: string[] = [];
  attrs.push(`fill="${escapeXmlAttr(node.style.fill)}"`);
  attrs.push(`stroke="${escapeXmlAttr(node.style.stroke)}"`);
  if (node.style.strokeWidth > 0 || node.style.stroke !== "none") {
    attrs.push(`stroke-width="${formatSvgNumber(node.style.strokeWidth)}"`);
  }
  if (node.style.strokeLinecap) {
    attrs.push(`stroke-linecap="${escapeXmlAttr(node.style.strokeLinecap)}"`);
  }
  if (node.style.strokeLinejoin) {
    attrs.push(`stroke-linejoin="${escapeXmlAttr(node.style.strokeLinejoin)}"`);
  }
  return attrs.join(" ");
}

function renderClipGeometryElement(
  shapeNode: ShapeNode,
  matrix: Matrix2D,
  indent: string,
  deformedPathD?: string,
): string {
  const transformAttr = `transform="${matrixToSvg(matrix)}"`;
  const g = shapeNode.geometry;

  switch (g.kind) {
    case "path":
      return `${indent}<path ${transformAttr} d="${escapeXmlAttr(deformedPathD ?? g.d)}" />`;
    case "rect": {
      const rectAttrs = [
        `x="${formatSvgNumber(g.x)}"`,
        `y="${formatSvgNumber(g.y)}"`,
        `width="${formatSvgNumber(g.width)}"`,
        `height="${formatSvgNumber(g.height)}"`,
      ];
      if (g.rx !== undefined) {
        rectAttrs.push(`rx="${formatSvgNumber(g.rx)}"`);
      }
      if (g.ry !== undefined) {
        rectAttrs.push(`ry="${formatSvgNumber(g.ry)}"`);
      }
      return `${indent}<rect ${transformAttr} ${rectAttrs.join(" ")} />`;
    }
    case "circle":
      return `${indent}<circle ${transformAttr} cx="${formatSvgNumber(g.cx)}" cy="${formatSvgNumber(g.cy)}" r="${formatSvgNumber(g.r)}" />`;
    case "ellipse":
      return `${indent}<ellipse ${transformAttr} cx="${formatSvgNumber(g.cx)}" cy="${formatSvgNumber(g.cy)}" rx="${formatSvgNumber(g.rx)}" ry="${formatSvgNumber(g.ry)}" />`;
    case "polygon":
      return `${indent}<polygon ${transformAttr} points="${escapeXmlAttr(g.points)}" />`;
    case "line":
      return `${indent}<line ${transformAttr} x1="${formatSvgNumber(g.x1)}" y1="${formatSvgNumber(g.y1)}" x2="${formatSvgNumber(g.x2)}" y2="${formatSvgNumber(g.y2)}" />`;
  }
}

function renderShapeElement(
  node: ShapeNode,
  evaluated: EvaluatedNode,
  indent: string,
  omitNodeIds = false,
): string {
  const commonAttrs: string[] = [];
  if (!omitNodeIds) {
    commonAttrs.push(`id="${escapeXmlAttr(node.id)}"`);
  }
  commonAttrs.push(`transform="${matrixToSvg(evaluated.localMatrix)}"`);
  if (evaluated.localTransform.opacity < 1) {
    commonAttrs.push(
      `opacity="${formatSvgNumber(evaluated.localTransform.opacity)}"`,
    );
  }
  const styleAttrs = buildStyleAttrs(node);
  const g = node.geometry;

  switch (g.kind) {
    case "path":
      return `${indent}<path ${commonAttrs.join(" ")} d="${escapeXmlAttr(evaluated.deformedPathD ?? g.d)}" ${styleAttrs} />`;
    case "rect": {
      const rectAttrs = [
        `x="${formatSvgNumber(g.x)}"`,
        `y="${formatSvgNumber(g.y)}"`,
        `width="${formatSvgNumber(g.width)}"`,
        `height="${formatSvgNumber(g.height)}"`,
      ];
      if (g.rx !== undefined) {
        rectAttrs.push(`rx="${formatSvgNumber(g.rx)}"`);
      }
      if (g.ry !== undefined) {
        rectAttrs.push(`ry="${formatSvgNumber(g.ry)}"`);
      }
      return `${indent}<rect ${commonAttrs.join(" ")} ${rectAttrs.join(" ")} ${styleAttrs} />`;
    }
    case "circle":
      return `${indent}<circle ${commonAttrs.join(" ")} cx="${formatSvgNumber(g.cx)}" cy="${formatSvgNumber(g.cy)}" r="${formatSvgNumber(g.r)}" ${styleAttrs} />`;
    case "ellipse":
      return `${indent}<ellipse ${commonAttrs.join(" ")} cx="${formatSvgNumber(g.cx)}" cy="${formatSvgNumber(g.cy)}" rx="${formatSvgNumber(g.rx)}" ry="${formatSvgNumber(g.ry)}" ${styleAttrs} />`;
    case "polygon":
      return `${indent}<polygon ${commonAttrs.join(" ")} points="${escapeXmlAttr(g.points)}" ${styleAttrs} />`;
    case "line":
      return `${indent}<line ${commonAttrs.join(" ")} x1="${formatSvgNumber(g.x1)}" y1="${formatSvgNumber(g.y1)}" x2="${formatSvgNumber(g.x2)}" y2="${formatSvgNumber(g.y2)}" ${styleAttrs} />`;
  }
}

function renderNode(
  node: RigNode,
  evaluatedMap: Map<string, EvaluatedNode>,
  depth: number,
  idPrefix: string,
  clipDefs: string[],
  emittedClipIds: Set<string>,
  omitNodeIds = false,
): string | null {
  const evaluated = evaluatedMap.get(node.id);
  if (!evaluated || !evaluated.effectiveVisible) {
    return null;
  }

  const clip = evaluated.resolvedClip;
  let clipId: string | undefined;
  if (clip) {
    clipId = buildClipPathId(node.id, clip.clipShapeId, idPrefix);
    if (!emittedClipIds.has(clipId)) {
      emittedClipIds.add(clipId);
      const clipEvaluated = evaluatedMap.get(clip.clipShapeId);
      const geomLine = renderClipGeometryElement(
        clip.clipShapeNode,
        clip.matrix,
        "      ",
        clipEvaluated?.deformedPathD,
      );
      clipDefs.push(
        [
          `    <clipPath id="${escapeXmlAttr(clipId)}" clipPathUnits="userSpaceOnUse">`,
          geomLine,
          "    </clipPath>",
        ].join("\n"),
      );
    }
  }

  const outerIndent = "  ".repeat(depth);
  const innerDepth = clipId ? depth + 1 : depth;
  const innerIndent = "  ".repeat(innerDepth);

  let innerMarkup: string;

  if (node.type === "shape") {
    innerMarkup = renderShapeElement(node, evaluated, innerIndent, omitNodeIds);
  } else {
    const groupAttrs: string[] = [];
    if (!omitNodeIds) {
      groupAttrs.push(`id="${escapeXmlAttr(node.id)}"`);
    }
    groupAttrs.push(`transform="${matrixToSvg(evaluated.localMatrix)}"`);
    if (evaluated.localTransform.opacity < 1) {
      groupAttrs.push(
        `opacity="${formatSvgNumber(evaluated.localTransform.opacity)}"`,
      );
    }

    let orderedChildren: RigNode[];
    if (evaluated.sortedChildIds) {
      const childById = new Map(node.children.map((c) => [c.id, c]));
      orderedChildren = evaluated.sortedChildIds
        .map((id) => childById.get(id))
        .filter((c): c is RigNode => c !== undefined);
    } else {
      orderedChildren = node.children;
    }

    const renderedChildren = orderedChildren
      .map((child) =>
        renderNode(
          child,
          evaluatedMap,
          innerDepth + 1,
          idPrefix,
          clipDefs,
          emittedClipIds,
          omitNodeIds,
        ),
      )
      .filter((line): line is string => line !== null);

    if (renderedChildren.length === 0) {
      innerMarkup = `${innerIndent}<g ${groupAttrs.join(" ")} />`;
    } else {
      innerMarkup = [
        `${innerIndent}<g ${groupAttrs.join(" ")}>`,
        ...renderedChildren,
        `${innerIndent}</g>`,
      ].join("\n");
    }
  }

  if (clipId) {
    return [
      `${outerIndent}<g clip-path="url(#${escapeXmlAttr(clipId)})">`,
      innerMarkup,
      `${outerIndent}</g>`,
    ].join("\n");
  }

  return innerMarkup;
}

/**
 * Renders world-space pivot crosshair markers for every visible group node
 * in `<g id="__vstudio_pivots__">`.
 */
export function renderWorldPivotOverlay(
  rig: RigDocument,
  evaluated: EvaluationResult,
  options?: PivotOverlayOptions,
): string {
  const showLabels = options?.showLabels ?? true;
  const minDim = Math.min(rig.canvas.width, rig.canvas.height);
  const r = clamp(minDim * 0.01, 4, 8);
  const arm = r * 1.8;
  const dotR = r * 0.65;

  const markerLines: string[] = [];

  for (const entry of evaluated.drawOrder) {
    if (entry.node.type !== "group" || !entry.effectiveVisible) {
      continue;
    }

    const worldPivot = applyMatrixToPoint(entry.worldMatrix, entry.node.pivot);
    const px = formatSvgNumber(worldPivot.x);
    const py = formatSvgNumber(worldPivot.y);
    const x1 = formatSvgNumber(worldPivot.x - arm);
    const x2 = formatSvgNumber(worldPivot.x + arm);
    const y1 = formatSvgNumber(worldPivot.y - arm);
    const y2 = formatSvgNumber(worldPivot.y + arm);

    const isRoot = entry.node.id === rig.root.id;
    const accent = isRoot ? "#f59e0b" : "#ff2e97";

    markerLines.push(
      `    <g data-pivot-node="${escapeXmlAttr(entry.node.id)}" data-pivot-x="${px}" data-pivot-y="${py}">`,
    );
    // Dark halo underneath for contrast on any artwork
    markerLines.push(
      `      <line x1="${x1}" y1="${py}" x2="${x2}" y2="${py}" stroke="#0f172a" stroke-width="3.5" stroke-linecap="round" />`,
    );
    markerLines.push(
      `      <line x1="${px}" y1="${y1}" x2="${px}" y2="${y2}" stroke="#0f172a" stroke-width="3.5" stroke-linecap="round" />`,
    );
    // Crisp accent crosshair
    markerLines.push(
      `      <line x1="${x1}" y1="${py}" x2="${x2}" y2="${py}" stroke="${accent}" stroke-width="1.75" stroke-linecap="round" />`,
    );
    markerLines.push(
      `      <line x1="${px}" y1="${y1}" x2="${px}" y2="${y2}" stroke="${accent}" stroke-width="1.75" stroke-linecap="round" />`,
    );
    // Center dot
    markerLines.push(
      `      <circle cx="${px}" cy="${py}" r="${formatSvgNumber(dotR)}" fill="#ffffff" stroke="${accent}" stroke-width="1.75" />`,
    );

    if (showLabels) {
      const label = entry.node.id;
      const pillHeight = 16;
      const pillWidth = Math.max(24, label.length * 6.8 + 10);
      const pillX = worldPivot.x + r + 4;
      const pillY = worldPivot.y - r - pillHeight / 2;
      const textX = pillX + 5;
      const textY = pillY + 11.5;

      markerLines.push(
        `      <rect x="${formatSvgNumber(pillX)}" y="${formatSvgNumber(pillY)}" width="${formatSvgNumber(pillWidth)}" height="${formatSvgNumber(pillHeight)}" rx="3" fill="#0f172a" fill-opacity="0.82" />`,
      );
      markerLines.push(
        `      <text x="${formatSvgNumber(textX)}" y="${formatSvgNumber(textY)}" font-family="DejaVu Sans Mono, Liberation Mono, Menlo, Consolas, monospace" font-size="11" fill="#f8fafc">${escapeXmlText(label)}</text>`,
      );
    }

    markerLines.push("    </g>");
  }

  if (markerLines.length === 0) {
    return `  <g id="__vstudio_pivots__" />`;
  }

  return [
    `  <g id="__vstudio_pivots__">`,
    ...markerLines,
    "  </g>",
  ].join("\n");
}

/**
 * Renders the inner SVG markup of a single frame (background rect, evaluated
 * scene tree, and optional world-space pivot overlay) without the outer `<svg>` wrapper.
 * Used both by `exportFrameToSvg` and nested `<svg>` tiles in contact sheets.
 */
export function renderFrameInnerSvg(
  rig: RigDocument,
  options?: SvgExportOptions,
): string {
  const evaluated = evaluateScene(rig, options);
  const { width, height } = rig.canvas;
  const effectiveBackground =
    options?.background !== undefined
      ? options.background
      : rig.canvas.background;
  const idPrefix = options?.idPrefix ?? "";
  const sanitizedOuterPrefix = sanitizeSvgId(idPrefix);
  const defs: string[] = [];
  const emittedClipIds = new Set<string>();

  const ghostBlocks: string[] = [];
  if (options?.onionSkin && options.animation) {
    const currentTime = options.time ?? 0;
    const ghosts = computeOnionSkinGhosts(
      options.animation,
      currentTime,
      options.onionSkin,
    );
    for (const ghost of ghosts) {
      const ghostEval = evaluateScene(rig, {
        animation: options.animation,
        time: ghost.time,
      });
      const ghostPrefix = `${idPrefix}${ghost.idPrefix}`;
      const filterId = `${sanitizedOuterPrefix}${ghost.idPrefix}vstudio-onion-tint`;
      const matrixValues = buildOnionSkinTintFilterMatrix(ghost.tint);
      defs.push(
        [
          `    <filter id="${escapeXmlAttr(filterId)}" color-interpolation-filters="sRGB">`,
          `      <feColorMatrix type="matrix" values="${matrixValues}" />`,
          "    </filter>",
        ].join("\n"),
      );

      const ghostRootSvg = renderNode(
        rig.root,
        ghostEval.nodes,
        2,
        ghostPrefix,
        defs,
        emittedClipIds,
        true,
      );
      if (ghostRootSvg) {
        ghostBlocks.push(
          [
            `  <g data-onion-skin="${ghost.direction}" data-onion-step="${ghost.step}" opacity="${formatSvgNumber(ghost.opacity)}" filter="url(#${escapeXmlAttr(filterId)})">`,
            ghostRootSvg,
            "  </g>",
          ].join("\n"),
        );
      }
    }
  }

  const rootSvg = renderNode(
    rig.root,
    evaluated.nodes,
    1,
    idPrefix,
    defs,
    emittedClipIds,
  );

  const lines: string[] = [];

  if (defs.length > 0) {
    lines.push("  <defs>");
    lines.push(...defs);
    lines.push("  </defs>");
  }

  if (
    effectiveBackground &&
    effectiveBackground !== "none" &&
    effectiveBackground !== "transparent"
  ) {
    lines.push(
      `  <rect width="${formatSvgNumber(width)}" height="${formatSvgNumber(height)}" fill="${escapeXmlAttr(effectiveBackground)}" />`,
    );
  }

  for (const ghostBlock of ghostBlocks) {
    lines.push(ghostBlock);
  }

  if (rootSvg) {
    lines.push(rootSvg);
  }

  if (options?.showPivots) {
    lines.push(
      renderWorldPivotOverlay(rig, evaluated, {
        showLabels: options.pivotLabels ?? true,
      }),
    );
  }

  return lines.join("\n");
}

/** Alias for `renderFrameInnerSvg`. */
export const exportFrameInnerSvg = renderFrameInnerSvg;

/**
 * Exports a single evaluated frame (rest pose, saved pose, or animation timestamp)
 * as a clean, standalone `.svg` string matching the canvas 1:1.
 */
export function exportFrameToSvg(
  rig: RigDocument,
  options?: SvgExportOptions,
): string {
  const { width, height } = rig.canvas;
  const inner = renderFrameInnerSvg(rig, options);

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${formatSvgNumber(width)} ${formatSvgNumber(height)}" width="${formatSvgNumber(width)}" height="${formatSvgNumber(height)}">`,
  ];

  if (inner.length > 0) {
    lines.push(inner);
  }

  lines.push("</svg>");
  return `${lines.join("\n")}\n`;
}
