import { evaluateScene, type EvaluateSceneOptions } from "./evaluate";
import { formatSvgNumber, matrixToSvg } from "./math";
import type { EvaluatedNode, RigDocument, RigNode, ShapeNode } from "./types";

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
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

function renderShapeElement(
  node: ShapeNode,
  evaluated: EvaluatedNode,
  indent: string,
): string {
  const commonAttrs: string[] = [
    `id="${escapeXmlAttr(node.id)}"`,
    `transform="${matrixToSvg(evaluated.localMatrix)}"`,
  ];
  if (evaluated.localTransform.opacity < 1) {
    commonAttrs.push(
      `opacity="${formatSvgNumber(evaluated.localTransform.opacity)}"`,
    );
  }
  const styleAttrs = buildStyleAttrs(node);
  const g = node.geometry;

  switch (g.kind) {
    case "path":
      return `${indent}<path ${commonAttrs.join(" ")} d="${escapeXmlAttr(g.d)}" ${styleAttrs} />`;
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
): string | null {
  const evaluated = evaluatedMap.get(node.id);
  if (!evaluated || !evaluated.effectiveVisible) {
    return null;
  }

  const indent = "  ".repeat(depth);

  if (node.type === "shape") {
    return renderShapeElement(node, evaluated, indent);
  }

  const groupAttrs: string[] = [
    `id="${escapeXmlAttr(node.id)}"`,
    `transform="${matrixToSvg(evaluated.localMatrix)}"`,
  ];
  if (evaluated.localTransform.opacity < 1) {
    groupAttrs.push(
      `opacity="${formatSvgNumber(evaluated.localTransform.opacity)}"`,
    );
  }

  const renderedChildren = node.children
    .map((child) => renderNode(child, evaluatedMap, depth + 1))
    .filter((line): line is string => line !== null);

  if (renderedChildren.length === 0) {
    return `${indent}<g ${groupAttrs.join(" ")} />`;
  }

  return [
    `${indent}<g ${groupAttrs.join(" ")}>`,
    ...renderedChildren,
    `${indent}</g>`,
  ].join("\n");
}

/**
 * Exports a single evaluated frame (rest pose, saved pose, or animation timestamp)
 * as a clean, standalone `.svg` string matching the canvas 1:1.
 */
export function exportFrameToSvg(
  rig: RigDocument,
  options?: EvaluateSceneOptions,
): string {
  const { nodes } = evaluateScene(rig, options);
  const { width, height, background } = rig.canvas;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${formatSvgNumber(width)} ${formatSvgNumber(height)}" width="${formatSvgNumber(width)}" height="${formatSvgNumber(height)}">`,
  ];

  if (background && background !== "none" && background !== "transparent") {
    lines.push(
      `  <rect width="${formatSvgNumber(width)}" height="${formatSvgNumber(height)}" fill="${escapeXmlAttr(background)}" />`,
    );
  }

  const rootSvg = renderNode(rig.root, nodes, 1);
  if (rootSvg) {
    lines.push(rootSvg);
  }

  lines.push("</svg>");
  return `${lines.join("\n")}\n`;
}
