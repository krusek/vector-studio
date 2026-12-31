import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  applyAnimationPatches,
  applyPosePatches,
  applyRigPatches,
  type AnimationPatchOp,
  type PosePatchOp,
  type RigPatchOp,
} from "../../core/patch";
import {
  parseAnimationJson,
  parsePoseJson,
  parseRigJson,
} from "../../core/schema";
import { serializeDocument } from "../../core/serialize";
import { collectNodeIds } from "../../core/tree";
import {
  EASING_TYPES,
  TRANSFORM_PROPERTIES,
  type EasingType,
  type PartialTransform2D,
  type Point2D,
  type StrokeLinecap,
  type StrokeLinejoin,
  type Style,
  type TransformProperty,
} from "../../core/types";
import {
  parseBooleanLiteral,
  parseFiniteNumber,
  type PatchArgs,
  type RawPatchOp,
} from "../args";
import {
  classifyDocumentFile,
  resolveRigPath,
  toDisplayPath,
  writeFileAtomic,
} from "../discovery";
import {
  CliError,
  EXIT_DOMAIN_ERROR,
  EXIT_OK,
  EXIT_USAGE_ERROR,
  type CliIo,
  type DocumentKind,
  type ExitCode,
  type PatchJsonOutput,
} from "../types";

const TRANSFORM_KEYS = new Set<string>(TRANSFORM_PROPERTIES);
const EASING_SET = new Set<string>(EASING_TYPES);
const LINECAPS = new Set<string>(["butt", "round", "square"]);
const LINEJOINS = new Set<string>(["miter", "round", "bevel"]);

function parseTransformPairs(
  pairs: Record<string, string>,
): PartialTransform2D {
  const patch: PartialTransform2D = {};
  for (const [k, v] of Object.entries(pairs)) {
    if (!TRANSFORM_KEYS.has(k)) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Unknown transform property "${k}" in --set-transform. Expected: x, y, rotation, scaleX, scaleY, opacity.`,
      );
    }
    patch[k as TransformProperty] = parseFiniteNumber(
      v,
      `--set-transform ${k}`,
    );
  }
  return patch;
}

function parsePivotPairs(pairs: Record<string, string>): Partial<Point2D> {
  const pivot: Partial<Point2D> = {};
  for (const [k, v] of Object.entries(pairs)) {
    if (k !== "x" && k !== "y") {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Unknown pivot coordinate "${k}" in --set-pivot. Expected: x, y.`,
      );
    }
    pivot[k] = parseFiniteNumber(v, `--set-pivot ${k}`);
  }
  return pivot;
}

function parseStylePairs(pairs: Record<string, string>): Partial<Style> {
  const style: Partial<Style> = {};
  for (const [k, v] of Object.entries(pairs)) {
    switch (k) {
      case "fill":
        style.fill = v;
        break;
      case "stroke":
        style.stroke = v;
        break;
      case "strokeWidth":
        style.strokeWidth = parseFiniteNumber(v, "--set-style strokeWidth");
        break;
      case "strokeLinecap":
        if (!LINECAPS.has(v)) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid strokeLinecap "${v}". Expected: butt, round, square.`,
          );
        }
        style.strokeLinecap = v as StrokeLinecap;
        break;
      case "strokeLinejoin":
        if (!LINEJOINS.has(v)) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid strokeLinejoin "${v}". Expected: miter, round, bevel.`,
          );
        }
        style.strokeLinejoin = v as StrokeLinejoin;
        break;
      default:
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Unknown style property "${k}" in --set-style. Expected: fill, stroke, strokeWidth, strokeLinecap, strokeLinejoin.`,
        );
    }
  }
  return style;
}

function toRigOps(ops: RawPatchOp[]): RigPatchOp[] {
  return ops.map((op): RigPatchOp => {
    switch (op.kind) {
      case "set-transform":
        return {
          kind: "set-transform",
          nodeId: op.nodeId,
          patch: parseTransformPairs(op.pairs),
        };
      case "set-pivot":
        return {
          kind: "set-pivot",
          nodeId: op.nodeId,
          pivot: parsePivotPairs(op.pairs),
          compensate: op.compensate,
        };
      case "set-style":
        return {
          kind: "set-style",
          nodeId: op.nodeId,
          style: parseStylePairs(op.pairs),
        };
      case "set-visible":
        return {
          kind: "set-visible",
          nodeId: op.nodeId,
          visible: op.value,
        };
      case "rename":
        return {
          kind: "rename",
          nodeId: op.nodeId,
          newName: op.newName,
        };
      default:
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Flag --${op.kind} is not supported on rig files.`,
        );
    }
  });
}

function toPoseOps(ops: RawPatchOp[]): PosePatchOp[] {
  return ops.map((op): PosePatchOp => {
    switch (op.kind) {
      case "set-transform":
        return {
          kind: "set-transform",
          nodeId: op.nodeId,
          patch: parseTransformPairs(op.pairs),
        };
      case "remove-node":
        return {
          kind: "remove-node",
          nodeId: op.nodeId,
        };
      default:
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Flag --${op.kind} is not supported on pose files.`,
        );
    }
  });
}

function toAnimationOps(ops: RawPatchOp[]): AnimationPatchOp[] {
  return ops.map((op): AnimationPatchOp => {
    switch (op.kind) {
      case "set-keyframe": {
        const allowed = new Set(["node", "prop", "time", "value", "easing"]);
        for (const k of Object.keys(op.pairs)) {
          if (!allowed.has(k)) {
            throw new CliError(
              EXIT_USAGE_ERROR,
              `Unknown key "${k}" in --set-keyframe. Expected: node, prop, time, value, easing.`,
            );
          }
        }
        const nodeId = op.pairs.node;
        const prop = op.pairs.prop;
        const rawTime = op.pairs.time;
        const rawValue = op.pairs.value;
        if (!nodeId || !prop || rawTime === undefined || rawValue === undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `--set-keyframe requires node=<id>,prop=<p>,time=<t>,value=<v>.`,
          );
        }
        if (!TRANSFORM_KEYS.has(prop)) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid property "${prop}" in --set-keyframe. Expected: x, y, rotation, scaleX, scaleY, opacity.`,
          );
        }
        let easing: EasingType | undefined;
        if (op.pairs.easing !== undefined) {
          if (!EASING_SET.has(op.pairs.easing)) {
            throw new CliError(
              EXIT_USAGE_ERROR,
              `Invalid easing "${op.pairs.easing}" in --set-keyframe. Expected: ${EASING_TYPES.join(", ")}.`,
            );
          }
          easing = op.pairs.easing as EasingType;
        }
        return {
          kind: "set-keyframe",
          nodeId,
          property: prop as TransformProperty,
          time: parseFiniteNumber(rawTime, "--set-keyframe time"),
          value: parseFiniteNumber(rawValue, "--set-keyframe value"),
          easing,
        };
      }
      case "delete-keyframe": {
        const allowed = new Set(["node", "prop", "time"]);
        for (const k of Object.keys(op.pairs)) {
          if (!allowed.has(k)) {
            throw new CliError(
              EXIT_USAGE_ERROR,
              `Unknown key "${k}" in --delete-keyframe. Expected: node, prop, time.`,
            );
          }
        }
        const nodeId = op.pairs.node;
        const prop = op.pairs.prop;
        const rawTime = op.pairs.time;
        if (!nodeId || !prop || rawTime === undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `--delete-keyframe requires node=<id>,prop=<p>,time=<t>.`,
          );
        }
        if (!TRANSFORM_KEYS.has(prop)) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid property "${prop}" in --delete-keyframe. Expected: x, y, rotation, scaleX, scaleY, opacity.`,
          );
        }
        return {
          kind: "delete-keyframe",
          nodeId,
          property: prop as TransformProperty,
          time: parseFiniteNumber(rawTime, "--delete-keyframe time"),
        };
      }
      case "set-meta": {
        const out: {
          kind: "set-meta";
          duration?: number;
          fps?: number;
          loop?: boolean;
        } = { kind: "set-meta" };
        for (const [k, v] of Object.entries(op.pairs)) {
          if (k === "duration") {
            out.duration = parseFiniteNumber(v, "--set-meta duration");
          } else if (k === "fps") {
            out.fps = parseFiniteNumber(v, "--set-meta fps");
          } else if (k === "loop") {
            out.loop = parseBooleanLiteral(v, "--set-meta loop");
          } else {
            throw new CliError(
              EXIT_USAGE_ERROR,
              `Unknown metadata key "${k}" in --set-meta. Expected: duration, fps, loop.`,
            );
          }
        }
        return out;
      }
      default:
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Flag --${op.kind} is not supported on animation files.`,
        );
    }
  });
}

async function collectRigNodeIdsIfResolvable(
  clipAbsPath: string,
  rigField: string,
): Promise<Set<string> | null> {
  try {
    const resolved = resolveRigPath(clipAbsPath, rigField);
    const raw = await readFile(resolved, "utf8");
    const parsed = parseRigJson(raw);
    if (!parsed.ok) return null;
    return collectNodeIds(parsed.data.root);
  } catch {
    return null;
  }
}

function formatHumanPatch(out: PatchJsonOutput): string {
  const lines: string[] = [];
  if (out.ok) {
    lines.push(
      `${out.dryRun ? "[DRY-RUN]" : "[PATCHED]"} ${out.file} (${out.kind}) — ${out.changes.length} change${out.changes.length === 1 ? "" : "s"}`,
    );
    for (const change of out.changes) {
      lines.push(`  - ${change.summary}`);
    }
    for (const warn of out.warnings) {
      lines.push(`  WARNING [${warn.code}]: ${warn.message}`);
    }
  } else {
    lines.push(`[FAILED] ${out.file} (${out.kind}) — no changes written`);
    for (const err of out.errors) {
      lines.push(`  ERROR ${err.path}: ${err.message}`);
    }
    for (const warn of out.warnings) {
      lines.push(`  WARNING [${warn.code}]: ${warn.message}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function emitPatchOutput(
  out: PatchJsonOutput,
  jsonMode: boolean,
  io: CliIo,
): ExitCode {
  if (jsonMode) {
    io.stdout(`${JSON.stringify(out, null, 2)}\n`);
  } else {
    io.stdout(formatHumanPatch(out));
  }
  return out.ok ? EXIT_OK : EXIT_DOMAIN_ERROR;
}

export async function runPatchCommand(
  args: PatchArgs,
  io: CliIo,
): Promise<ExitCode> {
  const cwd = io.cwd ?? process.cwd();
  const absPath = path.resolve(cwd, args.file);

  let fileStat;
  try {
    fileStat = await stat(absPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new CliError(EXIT_USAGE_ERROR, `Target file not found: ${args.file}`);
    }
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Cannot access file "${args.file}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!fileStat.isFile()) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `patch target must be a file, not a directory: ${args.file}`,
    );
  }

  const kind: DocumentKind | null = await classifyDocumentFile(absPath);
  if (!kind) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Unrecognized Vector Studio file: ${args.file}`,
    );
  }

  const displayFile = toDisplayPath(absPath, cwd);

  // Convert and validate flag compatibility before reading/patching (exit 2 on mismatch)
  const rigOps = kind === "rig" ? toRigOps(args.ops) : [];
  const poseOps = kind === "pose" ? toPoseOps(args.ops) : [];
  const animOps = kind === "animation" ? toAnimationOps(args.ops) : [];

  const raw = await readFile(absPath, "utf8");
  const warnings: Array<{ code: string; message: string }> = [];

  if (kind === "rig") {
    const parsed = parseRigJson(raw);
    if (!parsed.ok) {
      return emitPatchOutput(
        {
          command: "patch",
          ok: false,
          file: displayFile,
          kind,
          dryRun: args.dryRun,
          written: false,
          changes: [],
          warnings,
          errors: parsed.errors,
        },
        args.json,
        io,
      );
    }

    const res = applyRigPatches(parsed.data, rigOps);
    if (!res.ok) {
      return emitPatchOutput(
        {
          command: "patch",
          ok: false,
          file: displayFile,
          kind,
          dryRun: args.dryRun,
          written: false,
          changes: [],
          warnings,
          errors: res.errors,
        },
        args.json,
        io,
      );
    }

    if (!args.dryRun) {
      await writeFileAtomic(absPath, serializeDocument(res.document));
    }

    return emitPatchOutput(
      {
        command: "patch",
        ok: true,
        file: displayFile,
        kind,
        dryRun: args.dryRun,
        written: !args.dryRun,
        changes: res.changes,
        warnings,
        errors: [],
        ...(args.dryRun
          ? { document: res.document as unknown as Record<string, unknown> }
          : {}),
      },
      args.json,
      io,
    );
  }

  if (kind === "pose") {
    const parsed = parsePoseJson(raw);
    if (!parsed.ok) {
      return emitPatchOutput(
        {
          command: "patch",
          ok: false,
          file: displayFile,
          kind,
          dryRun: args.dryRun,
          written: false,
          changes: [],
          warnings,
          errors: parsed.errors,
        },
        args.json,
        io,
      );
    }

    const res = applyPosePatches(parsed.data, poseOps);
    if (!res.ok) {
      return emitPatchOutput(
        {
          command: "patch",
          ok: false,
          file: displayFile,
          kind,
          dryRun: args.dryRun,
          written: false,
          changes: [],
          warnings,
          errors: res.errors,
        },
        args.json,
        io,
      );
    }

    const rigNodeIds = await collectRigNodeIdsIfResolvable(
      absPath,
      res.document.rig,
    );
    if (rigNodeIds) {
      for (const nodeId of Object.keys(res.document.nodes)) {
        if (!rigNodeIds.has(nodeId)) {
          warnings.push({
            code: "ORPHANED_NODE",
            message: `Pose references unknown nodeId "${nodeId}" not present in referenced rig`,
          });
        }
      }
    }

    if (args.strict && warnings.length > 0) {
      return emitPatchOutput(
        {
          command: "patch",
          ok: false,
          file: displayFile,
          kind,
          dryRun: args.dryRun,
          written: false,
          changes: res.changes,
          warnings,
          errors: warnings.map((w) => ({ path: "nodes", message: w.message })),
        },
        args.json,
        io,
      );
    }

    if (!args.dryRun) {
      await writeFileAtomic(absPath, serializeDocument(res.document));
    }

    return emitPatchOutput(
      {
        command: "patch",
        ok: true,
        file: displayFile,
        kind,
        dryRun: args.dryRun,
        written: !args.dryRun,
        changes: res.changes,
        warnings,
        errors: [],
        ...(args.dryRun
          ? { document: res.document as unknown as Record<string, unknown> }
          : {}),
      },
      args.json,
      io,
    );
  }

  // Animation
  const parsed = parseAnimationJson(raw);
  if (!parsed.ok) {
    return emitPatchOutput(
      {
        command: "patch",
        ok: false,
        file: displayFile,
        kind,
        dryRun: args.dryRun,
        written: false,
        changes: [],
        warnings,
        errors: parsed.errors,
      },
      args.json,
      io,
    );
  }

  const res = applyAnimationPatches(parsed.data, animOps);
  if (!res.ok) {
    return emitPatchOutput(
      {
        command: "patch",
        ok: false,
        file: displayFile,
        kind,
        dryRun: args.dryRun,
        written: false,
        changes: [],
        warnings,
        errors: res.errors,
      },
      args.json,
      io,
    );
  }

  const rigNodeIds = await collectRigNodeIdsIfResolvable(
    absPath,
    res.document.rig,
  );
  if (rigNodeIds) {
    const seenOrphans = new Set<string>();
    for (const track of res.document.tracks) {
      if (!rigNodeIds.has(track.nodeId) && !seenOrphans.has(track.nodeId)) {
        seenOrphans.add(track.nodeId);
        warnings.push({
          code: "ORPHANED_NODE",
          message: `Animation track references unknown nodeId "${track.nodeId}" not present in referenced rig`,
        });
      }
    }
  }

  if (args.strict && warnings.length > 0) {
    return emitPatchOutput(
      {
        command: "patch",
        ok: false,
        file: displayFile,
        kind,
        dryRun: args.dryRun,
        written: false,
        changes: res.changes,
        warnings,
        errors: warnings.map((w) => ({ path: "tracks", message: w.message })),
      },
      args.json,
      io,
    );
  }

  if (!args.dryRun) {
    await writeFileAtomic(absPath, serializeDocument(res.document));
  }

  return emitPatchOutput(
    {
      command: "patch",
      ok: true,
      file: displayFile,
      kind,
      dryRun: args.dryRun,
      written: !args.dryRun,
      changes: res.changes,
      warnings,
      errors: [],
      ...(args.dryRun
        ? { document: res.document as unknown as Record<string, unknown> }
        : {}),
    },
    args.json,
    io,
  );
}
