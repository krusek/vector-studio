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

/**
 * Rasterizes an SVG string into a PNG buffer using `@resvg/resvg-js`
 * with system font loading enabled for crisp monospace contact-sheet and pivot labels.
 */
export function rasterizeSvgToPng(
  svg: string,
  options?: RasterizeOptions,
): RasterizeResult {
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

  const rendered = resvg.render();
  const png = Buffer.from(rendered.asPng());

  return {
    png,
    width: rendered.width,
    height: rendered.height,
  };
}
