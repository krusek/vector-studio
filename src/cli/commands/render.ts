import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  composeContactSheetSvg,
  sampleTimestamps,
} from "../../core/contactSheet";
import { evaluateScene } from "../../core/evaluate";
import {
  resolveOnionSkinConfig,
  type OnionSkinConfig,
} from "../../core/onionSkin";
import {
  parseAnimationJson,
  parsePoseJson,
  parseRigJson,
} from "../../core/schema";
import { exportFrameToSvg } from "../../core/svgExport";
import type {
  AnimationDocument,
  PoseDocument,
  RigDocument,
} from "../../core/types";
import type { RenderArgs } from "../args";
import {
  classifyDocumentFile,
  resolveRigPath,
  toDisplayPath,
  writeFileAtomic,
} from "../discovery";
import { rasterizeSvgToPng } from "../rasterize";
import {
  CliError,
  EXIT_DOMAIN_ERROR,
  EXIT_OK,
  EXIT_USAGE_ERROR,
  type CliIo,
  type DocumentKind,
  type ExitCode,
  type RenderedOutputFile,
  type RenderJsonOutput,
} from "../types";

const PRINTF_INT_RE = /%(0?)(\d*)d/;

function formatFrameTemplate(template: string, index: number): string {
  return template.replace(PRINTF_INT_RE, (_match, zeroPad, widthStr) => {
    const raw = String(index);
    const width = widthStr ? Number(widthStr) : 0;
    if (width > raw.length) {
      return raw.padStart(width, zeroPad === "0" ? "0" : "0");
    }
    return raw;
  });
}

async function resolveSequenceOutputPaths(
  outInput: string,
  cwd: string,
  frameCount: number,
  format: "png" | "svg",
): Promise<string[]> {
  if (PRINTF_INT_RE.test(outInput)) {
    const paths: string[] = [];
    for (let i = 0; i < frameCount; i += 1) {
      paths.push(path.resolve(cwd, formatFrameTemplate(outInput, i)));
    }
    return paths;
  }

  const absOut = path.resolve(cwd, outInput);
  let existingIsDir = false;
  let existingIsFile = false;

  try {
    const s = await stat(absOut);
    existingIsDir = s.isDirectory();
    existingIsFile = s.isFile();
  } catch {
    // Does not exist yet
  }

  if (existingIsFile) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Cannot write ${frameCount} frames to existing file "${outInput}".`,
      `Pass a directory path, a printf template like "frame-%03d.${format}", or add --contact-sheet.`,
    );
  }

  const looksLikeDir =
    existingIsDir ||
    outInput.endsWith("/") ||
    outInput.endsWith(path.sep) ||
    path.extname(outInput) === "";

  if (!looksLikeDir) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Cannot write ${frameCount} frames to single file "${outInput}".`,
      `Pass a directory path, a printf template like "frame-%03d.${format}", or add --contact-sheet.`,
    );
  }

  const padWidth = Math.max(3, String(frameCount - 1).length);
  const paths: string[] = [];
  for (let i = 0; i < frameCount; i += 1) {
    const name = `frame-${String(i).padStart(padWidth, "0")}.${format}`;
    paths.push(path.join(absOut, name));
  }
  return paths;
}

function emitDomainError(
  args: RenderArgs,
  io: CliIo,
  kind: DocumentKind,
  rigFile: string,
  format: "png" | "svg",
  error: string,
): ExitCode {
  if (args.json) {
    const payload: RenderJsonOutput = {
      command: "render",
      ok: false,
      target: args.target,
      kind,
      rigFile,
      mode: args.contactSheet ? "contact-sheet" : "single",
      format,
      showPivots: args.showPivots,
      background: args.background ?? "",
      timestamps: [],
      outputs: [],
      warnings: [],
      error,
    };
    io.stdout(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    io.stderr(`Error: ${error}\n`);
  }
  return EXIT_DOMAIN_ERROR;
}

export async function runRenderCommand(
  args: RenderArgs,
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
        `Target path not found: ${args.target}`,
      );
    }
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Cannot access target "${args.target}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (targetStat.isDirectory()) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `render target must be a file, not a directory: ${args.target}`,
      "Pass a rig.vstudio.json, *.pose.json, or *.anim.json file.",
    );
  }

  const kind = await classifyDocumentFile(absTarget);
  if (!kind) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Unrecognized Vector Studio file: ${args.target} (expected *.vstudio.json, *.pose.json, *.anim.json, or JSON with top-level "type")`,
    );
  }

  // Reject animation-only flags on static rig / pose targets
  if (kind !== "animation") {
    const invalidFlags: string[] = [];
    if (args.time !== undefined) invalidFlags.push("--time");
    if (args.times !== undefined) invalidFlags.push("--times");
    if (args.frames !== undefined) invalidFlags.push("--frames");
    if (args.contactSheet) invalidFlags.push("--contact-sheet");
    if (args.onionSkin) invalidFlags.push("--onion-skin");
    if (invalidFlags.length > 0) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `${invalidFlags.join(", ")} can only be used with animation (*.anim.json) targets (got ${kind}).`,
      );
    }
  }

  const format: "png" | "svg" =
    args.format ?? (args.out.toLowerCase().endsWith(".svg") ? "svg" : "png");
  const displayTarget = toDisplayPath(absTarget, cwd);

  // Load and validate target document + referenced rig
  let rawTarget: string;
  try {
    rawTarget = await readFile(absTarget, "utf8");
  } catch (err) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Failed to read target "${args.target}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let rig: RigDocument;
  let rigAbsPath: string;
  let pose: PoseDocument | undefined;
  let animation: AnimationDocument | undefined;

  if (kind === "rig") {
    const parsed = parseRigJson(rawTarget);
    if (!parsed.ok) {
      const detail = parsed.errors.map((i) => `${i.path}: ${i.message}`).join("; ");
      return emitDomainError(
        args,
        io,
        kind,
        displayTarget,
        format,
        `Invalid rig "${args.target}": ${detail}`,
      );
    }
    rig = parsed.data;
    rigAbsPath = absTarget;
  } else if (kind === "pose") {
    const parsed = parsePoseJson(rawTarget);
    if (!parsed.ok) {
      const detail = parsed.errors.map((i) => `${i.path}: ${i.message}`).join("; ");
      return emitDomainError(
        args,
        io,
        kind,
        "",
        format,
        `Invalid pose "${args.target}": ${detail}`,
      );
    }
    pose = parsed.data;
    rigAbsPath = resolveRigPath(absTarget, pose.rig);
    const loadedRig = await loadReferencedRig(rigAbsPath);
    if (!loadedRig.ok) {
      return emitDomainError(
        args,
        io,
        kind,
        toDisplayPath(rigAbsPath, cwd),
        format,
        loadedRig.error,
      );
    }
    rig = loadedRig.rig;
  } else {
    const parsed = parseAnimationJson(rawTarget);
    if (!parsed.ok) {
      const detail = parsed.errors.map((i) => `${i.path}: ${i.message}`).join("; ");
      return emitDomainError(
        args,
        io,
        kind,
        "",
        format,
        `Invalid animation "${args.target}": ${detail}`,
      );
    }
    animation = parsed.data;
    rigAbsPath = resolveRigPath(absTarget, animation.rig);
    const loadedRig = await loadReferencedRig(rigAbsPath);
    if (!loadedRig.ok) {
      return emitDomainError(
        args,
        io,
        kind,
        toDisplayPath(rigAbsPath, cwd),
        format,
        loadedRig.error,
      );
    }
    rig = loadedRig.rig;
  }

  const rigFile = toDisplayPath(rigAbsPath, cwd);
  const effectiveBackground = args.background ?? rig.canvas.background;

  // Determine timestamps and render mode
  const timestamps =
    kind === "animation" && animation
      ? sampleTimestamps({
          time: args.time,
          times: args.times,
          frames: args.frames,
          duration: animation.duration,
          contactSheet: args.contactSheet,
        })
      : [];

  const mode: "single" | "sequence" | "contact-sheet" =
    kind === "animation"
      ? args.contactSheet
        ? "contact-sheet"
        : timestamps.length > 1
          ? "sequence"
          : "single"
      : "single";

  // Collect non-fatal warnings across rendered timestamps (deduplicated)
  const warnings: Array<{ code: string; message: string }> = [];
  const seenWarningKeys = new Set<string>();
  const sampleCheckTimes =
    timestamps.length > 0 ? timestamps : [0];
  for (const t of sampleCheckTimes) {
    const evalCheck = evaluateScene(rig, {
      pose,
      animation,
      time: t,
    });
    for (const w of evalCheck.warnings) {
      const key = `${w.code}:${w.nodeId}:${w.variantId ?? ""}:${w.clipTargetId ?? ""}`;
      if (!seenWarningKeys.has(key)) {
        seenWarningKeys.add(key);
        warnings.push({ code: w.code, message: w.message });
      }
    }
  }

  if (animation) {
    const warnedTimes = new Set<number>();
    for (const t of timestamps) {
      if (t > animation.duration && !warnedTimes.has(t)) {
        warnedTimes.add(t);
        warnings.push({
          code: "TIME_BEYOND_DURATION",
          message: `Timestamp ${t}s exceeds animation duration ${animation.duration}s; holding final keyframe.`,
        });
      }
    }
  }

  const onionSkinConfig: OnionSkinConfig | undefined =
    args.onionSkin && kind === "animation"
      ? resolveOnionSkinConfig({
          beforeCount: args.onionBefore,
          afterCount: args.onionAfter,
          mode: args.onionMode,
          opacity: args.onionOpacity,
        })
      : undefined;

  const outputs: RenderedOutputFile[] = [];
  let contactSheetMeta: RenderJsonOutput["contactSheet"];

  if (mode === "contact-sheet" && animation) {
    const absOut = path.resolve(cwd, args.out);
    await ensureNotExistingDirectory(absOut, args.out);

    const tiles = timestamps.map((time, index) => ({
      index,
      time,
      animation,
    }));

    const sheet = composeContactSheetSvg(rig, tiles, {
      cols: args.cols,
      tileWidth: args.tileWidth,
      background: effectiveBackground,
      showPivots: args.showPivots,
      pivotLabels: args.pivotLabels ?? false,
      onionSkin: onionSkinConfig,
    });

    const { png, width, height } = rasterizeSvgToPng(sheet.svg);
    await writeFileAtomic(absOut, png);

    contactSheetMeta = {
      cols: sheet.cols,
      rows: sheet.rows,
      tileWidth: sheet.tileWidth,
      tileHeight: sheet.tileHeight,
      frameCount: sheet.frameCount,
    };

    outputs.push({
      path: toDisplayPath(absOut, cwd),
      format: "png",
      width,
      height,
      bytes: png.byteLength,
    });
  } else if (mode === "sequence" && animation) {
    const outPaths = await resolveSequenceOutputPaths(
      args.out,
      cwd,
      timestamps.length,
      format,
    );

    for (let i = 0; i < timestamps.length; i += 1) {
      const t = timestamps[i];
      const frameAbsOut = outPaths[i];
      const svg = exportFrameToSvg(rig, {
        animation,
        time: t,
        background: effectiveBackground,
        showPivots: args.showPivots,
        pivotLabels: args.pivotLabels ?? true,
        onionSkin: onionSkinConfig,
      });

      if (format === "svg") {
        const bytes = Buffer.byteLength(svg, "utf8");
        await writeFileAtomic(frameAbsOut, svg);
        outputs.push({
          path: toDisplayPath(frameAbsOut, cwd),
          format: "svg",
          width: rig.canvas.width,
          height: rig.canvas.height,
          bytes,
          time: t,
        });
      } else {
        const { png, width, height } = rasterizeSvgToPng(svg, {
          width: args.width,
          scale: args.scale,
        });
        await writeFileAtomic(frameAbsOut, png);
        outputs.push({
          path: toDisplayPath(frameAbsOut, cwd),
          format: "png",
          width,
          height,
          bytes: png.byteLength,
          time: t,
        });
      }
    }
  } else {
    const absOut = path.resolve(cwd, args.out);
    await ensureNotExistingDirectory(absOut, args.out);

    const frameTime = kind === "animation" ? (timestamps[0] ?? 0) : undefined;
    const svg = exportFrameToSvg(rig, {
      pose,
      animation,
      time: frameTime,
      background: effectiveBackground,
      showPivots: args.showPivots,
      pivotLabels: args.pivotLabels ?? true,
      onionSkin: onionSkinConfig,
    });

    if (format === "svg") {
      const bytes = Buffer.byteLength(svg, "utf8");
      await writeFileAtomic(absOut, svg);
      outputs.push({
        path: toDisplayPath(absOut, cwd),
        format: "svg",
        width: rig.canvas.width,
        height: rig.canvas.height,
        bytes,
        ...(frameTime !== undefined ? { time: frameTime } : {}),
      });
    } else {
      const { png, width, height } = rasterizeSvgToPng(svg, {
        width: args.width,
        scale: args.scale,
      });
      await writeFileAtomic(absOut, png);
      outputs.push({
        path: toDisplayPath(absOut, cwd),
        format: "png",
        width,
        height,
        bytes: png.byteLength,
        ...(frameTime !== undefined ? { time: frameTime } : {}),
      });
    }
  }

  const payload: RenderJsonOutput = {
    command: "render",
    ok: true,
    target: displayTarget,
    kind,
    rigFile,
    mode,
    format,
    showPivots: args.showPivots,
    background: effectiveBackground,
    timestamps,
    ...(contactSheetMeta ? { contactSheet: contactSheetMeta } : {}),
    ...(onionSkinConfig ? { onionSkin: onionSkinConfig } : {}),
    outputs,
    warnings,
  };

  if (args.json) {
    io.stdout(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    for (const w of warnings) {
      io.stderr(`Warning [${w.code}]: ${w.message}\n`);
    }
    if (mode === "contact-sheet" && contactSheetMeta) {
      const out = outputs[0];
      io.stdout(
        `Rendered contact sheet (${contactSheetMeta.frameCount} frames, ${contactSheetMeta.cols}x${contactSheetMeta.rows}, ${out.width}x${out.height}px, ${out.bytes} bytes) -> ${out.path}\n`,
      );
    } else if (mode === "sequence") {
      io.stdout(
        `Rendered ${outputs.length} ${format.toUpperCase()} frames:\n`,
      );
      for (const out of outputs) {
        const timeTag = out.time !== undefined ? ` (t=${out.time}s)` : "";
        io.stdout(
          `  ${out.path}  ${out.width}x${out.height}px  ${out.bytes} bytes${timeTag}\n`,
        );
      }
    } else {
      const out = outputs[0];
      const timeTag = out.time !== undefined ? ` at t=${out.time}s` : "";
      io.stdout(
        `Rendered ${out.format.toUpperCase()} (${out.width}x${out.height}px, ${out.bytes} bytes)${timeTag} -> ${out.path}\n`,
      );
    }
  }

  return EXIT_OK;
}

async function ensureNotExistingDirectory(
  absOut: string,
  displayOut: string,
): Promise<void> {
  try {
    const s = await stat(absOut);
    if (s.isDirectory()) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Output path "${displayOut}" is a directory; expected a file path.`,
      );
    }
  } catch (err) {
    if (err instanceof CliError) throw err;
    // ENOENT is expected for new output files
  }
}

async function loadReferencedRig(
  rigAbsPath: string,
): Promise<{ ok: true; rig: RigDocument } | { ok: false; error: string }> {
  let raw: string;
  try {
    raw = await readFile(rigAbsPath, "utf8");
  } catch {
    return {
      ok: false,
      error: `Referenced rig not found: ${rigAbsPath}`,
    };
  }
  const parsed = parseRigJson(raw);
  if (!parsed.ok) {
    const detail = parsed.errors.map((i) => `${i.path}: ${i.message}`).join("; ");
    return {
      ok: false,
      error: `Referenced rig is invalid (${rigAbsPath}): ${detail}`,
    };
  }
  return { ok: true, rig: parsed.data };
}
