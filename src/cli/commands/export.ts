import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { evaluateScene } from "../../core/evaluate";
import {
  buildSpritesheetAtlas,
  computeExportFrameTimestamps,
  encodeGifFrames,
  exportSpritesheetSvg,
  exportStandaloneRuntimeHtml,
  type GifFrameInput,
} from "../../core/exportFormats";
import { parseAnimationJson, parseRigJson } from "../../core/schema";
import { exportFrameToSvg } from "../../core/svgExport";
import type { ExportArgs } from "../args";
import {
  classifyDocumentFile,
  resolveRigPath,
  toDisplayPath,
} from "../discovery";
import { rasterizeSvgToPng, rasterizeSvgToRgba } from "../rasterize";
import {
  CliError,
  EXIT_DOMAIN_ERROR,
  EXIT_OK,
  EXIT_USAGE_ERROR,
  type CliIo,
  type ExitCode,
  type ExportJsonOutput,
  type ExportedOutputFile,
} from "../types";

function deriveAtlasPath(outAbsPath: string): string {
  const ext = path.extname(outAbsPath);
  if (ext.length > 0) {
    return `${outAbsPath.slice(0, -ext.length)}.atlas.json`;
  }
  return `${outAbsPath}.atlas.json`;
}

function formatHumanExport(out: ExportJsonOutput): string {
  const lines: string[] = [
    `[EXPORTED] ${out.target} (${out.format}) — ${out.frameCount} frame${out.frameCount === 1 ? "" : "s"} @ ${out.fps}fps`,
  ];
  for (const file of out.outputs) {
    const dims =
      file.width !== undefined && file.height !== undefined
        ? ` (${file.width}x${file.height}, ${file.bytes} bytes)`
        : ` (${file.bytes} bytes)`;
    lines.push(`  - [${file.kind}] ${file.path}${dims}`);
  }
  if (out.runtime) {
    lines.push(
      `  Runtime: ${out.runtime.uniqueFrameCount} unique frame${out.runtime.uniqueFrameCount === 1 ? "" : "s"}, inline player ${out.runtime.runtimeScriptBytes} bytes`,
    );
  }
  for (const warn of out.warnings) {
    lines.push(`  WARNING [${warn.code}]: ${warn.message}`);
  }
  return `${lines.join("\n")}\n`;
}

function emitExportError(
  args: ExportArgs,
  io: CliIo,
  message: string,
  meta?: Partial<ExportJsonOutput>,
): ExitCode {
  if (args.json) {
    const out: ExportJsonOutput = {
      command: "export",
      ok: false,
      target: args.target,
      rigFile: meta?.rigFile ?? "",
      format: args.format,
      fps: meta?.fps ?? args.fps ?? 0,
      loop: meta?.loop ?? false,
      stepHold: meta?.stepHold ?? 1,
      background: meta?.background ?? args.background ?? "transparent",
      frameCount: meta?.frameCount ?? 0,
      timestamps: meta?.timestamps ?? [],
      outputs: [],
      warnings: meta?.warnings ?? [],
      error: message,
    };
    io.stdout(`${JSON.stringify(out, null, 2)}\n`);
  } else {
    io.stderr(`Error: ${message}\n`);
  }
  return EXIT_DOMAIN_ERROR;
}

export async function runExportCommand(
  args: ExportArgs,
  io: CliIo,
): Promise<ExitCode> {
  const cwd = io.cwd ?? process.cwd();
  const absTarget = path.resolve(cwd, args.target);

  let targetStat;
  try {
    targetStat = await stat(absTarget);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Target animation file not found: ${args.target}`,
      );
    }
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Cannot access target "${args.target}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!targetStat.isFile()) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `export target must be an animation file, not a directory: ${args.target}`,
    );
  }

  const kind = await classifyDocumentFile(absTarget);
  if (!kind) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Unrecognized Vector Studio file: ${args.target}`,
    );
  }
  if (kind !== "animation") {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `vstudio export only supports animation (.anim.json) targets (got ${kind} file "${args.target}").`,
    );
  }

  let animRaw: string;
  try {
    animRaw = await readFile(absTarget, "utf8");
  } catch (err) {
    return emitExportError(
      args,
      io,
      `Failed to read animation "${args.target}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const parsedAnim = parseAnimationJson(animRaw);
  if (!parsedAnim.ok) {
    const first = parsedAnim.errors[0];
    return emitExportError(
      args,
      io,
      first
        ? `Invalid animation "${args.target}" (${first.path}: ${first.message})`
        : `Invalid animation "${args.target}"`,
    );
  }

  const anim = parsedAnim.data;
  const rigAbsPath = resolveRigPath(absTarget, anim.rig);
  const rigDisplay = toDisplayPath(rigAbsPath, cwd);

  let rigRaw: string;
  try {
    rigRaw = await readFile(rigAbsPath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return emitExportError(
      args,
      io,
      code === "ENOENT"
        ? `Referenced rig not found: ${anim.rig} (resolved: ${rigDisplay})`
        : `Failed to read referenced rig "${rigDisplay}": ${err instanceof Error ? err.message : String(err)}`,
      { rigFile: rigDisplay, fps: args.fps ?? anim.fps, loop: anim.loop },
    );
  }

  const parsedRig = parseRigJson(rigRaw);
  if (!parsedRig.ok) {
    const first = parsedRig.errors[0];
    return emitExportError(
      args,
      io,
      first
        ? `Referenced rig "${rigDisplay}" is invalid (${first.path}: ${first.message})`
        : `Referenced rig "${rigDisplay}" failed schema validation`,
      { rigFile: rigDisplay, fps: args.fps ?? anim.fps, loop: anim.loop },
    );
  }

  const rig = parsedRig.data;
  const exportFps = args.fps ?? anim.fps;
  const effectiveStepHold =
    anim.stepHold !== undefined && anim.stepHold > 1 ? anim.stepHold : 1;
  const effectiveBackground =
    args.background !== undefined ? args.background : rig.canvas.background;
  const absOut = path.resolve(cwd, args.out);

  // Collect evaluation warnings once at t=0
  const initialEval = evaluateScene(rig, { animation: anim, time: 0 });
  const warnings = initialEval.warnings.map((w) => ({
    code: w.code,
    message: w.message,
  }));

  try {
    const outputs: ExportedOutputFile[] = [];
    let timestamps: number[] = [];
    let spritesheetMeta: ExportJsonOutput["spritesheet"];
    let runtimeMeta: ExportJsonOutput["runtime"];

    if (args.format === "spritesheet") {
      const sheet = exportSpritesheetSvg(rig, anim, {
        fps: args.fps,
        frames: args.frames,
        cols: args.cols,
        tileWidth: args.width,
        scale: args.scale,
        padding: args.padding,
        background: args.background,
      });
      timestamps = sheet.timestamps;

      const rasterized = rasterizeSvgToPng(sheet.svg);
      const atlasAbsPath = deriveAtlasPath(absOut);
      const atlas = buildSpritesheetAtlas(
        rig,
        anim,
        sheet.layout,
        sheet.timestamps,
        path.basename(absOut),
      );
      const atlasJson = `${JSON.stringify(atlas, null, 2)}\n`;

      await mkdir(path.dirname(absOut), { recursive: true });
      await writeFile(absOut, rasterized.png);
      await writeFile(atlasAbsPath, atlasJson, "utf8");

      const outDisplay = toDisplayPath(absOut, cwd);
      const atlasDisplay = toDisplayPath(atlasAbsPath, cwd);

      outputs.push(
        {
          path: outDisplay,
          kind: "spritesheet-png",
          bytes: rasterized.png.byteLength,
          width: rasterized.width,
          height: rasterized.height,
        },
        {
          path: atlasDisplay,
          kind: "spritesheet-atlas",
          bytes: Buffer.byteLength(atlasJson, "utf8"),
        },
      );

      spritesheetMeta = {
        ...sheet.layout,
        atlasPath: atlasDisplay,
      };
    } else if (args.format === "gif") {
      timestamps = computeExportFrameTimestamps(anim, {
        fps: args.fps,
        frames: args.frames,
      });

      const gifFrames: GifFrameInput[] = [];
      let gifWidth = 0;
      let gifHeight = 0;
      for (const t of timestamps) {
        const frameSvg = exportFrameToSvg(rig, {
          animation: anim,
          time: t,
          background: effectiveBackground,
        });
        const raster = rasterizeSvgToRgba(frameSvg, {
          width: args.width,
          scale: args.scale,
        });
        gifWidth = raster.width;
        gifHeight = raster.height;
        gifFrames.push({
          rgba: raster.rgba,
          width: raster.width,
          height: raster.height,
        });
      }

      const isTransparent =
        !effectiveBackground ||
        effectiveBackground === "transparent" ||
        effectiveBackground === "none";
      const gifBytes = encodeGifFrames(gifFrames, {
        fps: exportFps,
        loop: anim.loop,
        transparent: isTransparent,
      });

      await mkdir(path.dirname(absOut), { recursive: true });
      await writeFile(absOut, gifBytes);

      outputs.push({
        path: toDisplayPath(absOut, cwd),
        kind: "gif",
        bytes: gifBytes.byteLength,
        width: gifWidth,
        height: gifHeight,
      });
    } else {
      // runtime
      const runtime = exportStandaloneRuntimeHtml(rig, anim, {
        fps: args.fps,
        frames: args.frames,
        background: effectiveBackground,
      });
      timestamps = runtime.timestamps;

      await mkdir(path.dirname(absOut), { recursive: true });
      await writeFile(absOut, runtime.html, "utf8");

      outputs.push({
        path: toDisplayPath(absOut, cwd),
        kind: "runtime-html",
        bytes: Buffer.byteLength(runtime.html, "utf8"),
      });

      runtimeMeta = {
        uniqueFrameCount: runtime.uniqueFrameCount,
        runtimeScriptBytes: runtime.runtimeScriptBytes,
      };
    }

    const output: ExportJsonOutput = {
      command: "export",
      ok: true,
      target: toDisplayPath(absTarget, cwd),
      rigFile: rigDisplay,
      format: args.format,
      fps: exportFps,
      loop: anim.loop,
      stepHold: effectiveStepHold,
      background: effectiveBackground,
      frameCount: timestamps.length,
      timestamps,
      ...(spritesheetMeta ? { spritesheet: spritesheetMeta } : {}),
      ...(runtimeMeta ? { runtime: runtimeMeta } : {}),
      outputs,
      warnings,
    };

    if (args.json) {
      io.stdout(`${JSON.stringify(output, null, 2)}\n`);
    } else {
      io.stdout(formatHumanExport(output));
    }
    return EXIT_OK;
  } catch (err) {
    return emitExportError(
      args,
      io,
      err instanceof Error ? err.message : String(err),
      {
        rigFile: rigDisplay,
        fps: exportFps,
        loop: anim.loop,
        stepHold: effectiveStepHold,
        background: effectiveBackground,
        warnings,
      },
    );
  }
}
