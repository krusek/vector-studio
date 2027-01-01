import { Resvg, type ResvgRenderOptions } from "@resvg/resvg-js";

export interface RasterizeOptions {
  width?: number;
  scale?: number;
}

export interface RasterizeResult {
  png: Buffer;
  width: number;
  height: number;
}

export interface RasterizeRgbaResult {
  rgba: Uint8Array;
  width: number;
  height: number;
}

function renderResvg(svg: string, options?: RasterizeOptions) {
  const fitTo: ResvgRenderOptions["fitTo"] =
    options?.width !== undefined
      ? { mode: "width", value: options.width }
      : options?.scale !== undefined
        ? { mode: "zoom", value: options.scale }
        : { mode: "original" };

  const resvg = new Resvg(svg, {
    fitTo,
    font: {
      loadSystemFonts: true,
      defaultFontFamily: "DejaVu Sans Mono",
      monospaceFamily: "DejaVu Sans Mono",
      sansSerifFamily: "DejaVu Sans",
    },
  });

  return resvg.render();
}

/**
 * Rasterizes an SVG string into a PNG buffer using `@resvg/resvg-js`
 * with system font loading enabled for crisp monospace contact-sheet and pivot labels.
 */
export function rasterizeSvgToPng(
  svg: string,
  options?: RasterizeOptions,
): RasterizeResult {
  const rendered = renderResvg(svg, options);
  const png = Buffer.from(rendered.asPng());

  return {
    png,
    width: rendered.width,
    height: rendered.height,
  };
}

/**
 * Rasterizes an SVG string directly into a tightly packed RGBA `Uint8Array`
 * (`width * height * 4` bytes) via `@resvg/resvg-js`, avoiding PNG encode/decode overhead.
 */
export function rasterizeSvgToRgba(
  svg: string,
  options?: RasterizeOptions,
): RasterizeRgbaResult {
  const rendered = renderResvg(svg, options);
  const rgba = new Uint8Array(rendered.pixels);

  return {
    rgba,
    width: rendered.width,
    height: rendered.height,
  };
}
