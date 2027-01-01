import { parseArgs as nodeParseArgs } from "node:util";
import { isValidEasing } from "../core/easing";
import type { ExportFormat } from "../core/exportFormats";
import type { OnionSkinMode } from "../core/onionSkin";
import {
  EASING_TYPES,
  type EasingType,
  type IkBendDirection,
} from "../core/types";
import { CliError, EXIT_USAGE_ERROR, type SubcommandName } from "./types";

export interface ValidateArgs {
  command: "validate";
  target: string;
  strict: boolean;
  json: boolean;
  help: boolean;
}

export interface InspectArgs {
  command: "inspect";
  target: string;
  node?: string;
  fullGeometry: boolean;
  json: boolean;
  help: boolean;
}

export interface RenderArgs {
  command: "render";
  target: string;
  out: string;
  format?: "png" | "svg";
  scale?: number;
  width?: number;
  background?: string;
  time?: number;
  times?: number[];
  frames?: number;
  contactSheet: boolean;
  cols?: number;
  tileWidth?: number;
  showPivots: boolean;
  pivotLabels?: boolean;
  onionSkin: boolean;
  onionBefore?: number;
  onionAfter?: number;
  onionMode?: OnionSkinMode;
  onionOpacity?: number;
  json: boolean;
  help: boolean;
}

export type RawPatchOp =
  | { kind: "set-transform"; nodeId: string; pairs: Record<string, string> }
  | {
      kind: "set-pivot";
      nodeId: string;
      pairs: Record<string, string>;
      compensate: boolean;
    }
  | { kind: "set-style"; nodeId: string; pairs: Record<string, string> }
  | { kind: "set-visible"; nodeId: string; value: boolean }
  | { kind: "rename"; nodeId: string; newName: string }
  | { kind: "set-variant"; nodeId: string; variantId: string }
  | { kind: "set-clip"; nodeId: string; clipBy: string | null }
  | { kind: "remove-node"; nodeId: string }
  | { kind: "set-keyframe"; pairs: Record<string, string> }
  | { kind: "delete-keyframe"; pairs: Record<string, string> }
  | { kind: "set-meta"; pairs: Record<string, string> }
  | { kind: "set-path"; nodeId: string; d: string }
  | { kind: "convert-to-path"; nodeId: string }
  | {
      kind: "add-shape";
      parentGroupId: string;
      shapeKind: string;
      id: string;
      attrs: Record<string, string>;
    }
  | { kind: "delete-node"; nodeId: string }
  | {
      kind: "apply-pose";
      posePath: string;
      time: number;
      easing?: EasingType;
    }
  | {
      kind: "mirror";
      time?: number;
      easing?: EasingType;
    }
  | {
      kind: "set-rotation-limit";
      nodeId: string;
      limit: { min: number; max: number } | null;
    }
  | {
      kind: "set-translate-lock";
      nodeId: string;
      lockTranslate: boolean | null;
    }
  | {
      kind: "add-ik";
      id: string;
      upperId: string;
      lowerId: string;
      effectorId: string;
      bendDirection: IkBendDirection;
    }
  | { kind: "remove-ik"; chainId: string }
  | {
      kind: "set-deformer";
      nodeId: string;
      boneIds: string[] | null;
      falloff?: number;
    }
  | {
      kind: "solve-ik";
      chainId: string;
      target: { x: number; y: number };
      bendDirection?: IkBendDirection;
      time?: number;
      easing?: EasingType;
    }
  | {
      kind: "move-with-pins";
      nodeId: string;
      target: { x: number; y: number };
      pins: Array<{ chainId: string; targetWorld?: { x: number; y: number } }>;
      keepLevel: boolean;
      time?: number;
      easing?: EasingType;
    }
  | { kind: "set-step-hold"; stepHold: number }
  | { kind: "bake-step-hold"; stepHold: number }
  | {
      kind: "bake-spring";
      followerNodeId: string;
      driverNodeId: string;
      stiffness?: number;
      damping?: number;
      amplitude?: number;
      lag?: number;
      sampleFps?: number;
      toleranceDeg?: number;
    };

export interface PatchArgs {
  command: "patch";
  file: string;
  ops: RawPatchOp[];
  dryRun: boolean;
  strict: boolean;
  json: boolean;
  help: boolean;
}

export interface ExportArgs {
  command: "export";
  target: string;
  format: ExportFormat;
  out: string;
  fps?: number;
  scale?: number;
  width?: number;
  frames?: number;
  cols?: number;
  padding?: number;
  background?: string;
  json: boolean;
  help: boolean;
}

export interface HelpArgs {
  command: "help";
  subcommand?: SubcommandName;
}

export interface VersionArgs {
  command: "version";
}

export type ParsedCliArgs =
  | ValidateArgs
  | InspectArgs
  | RenderArgs
  | PatchArgs
  | ExportArgs
  | HelpArgs
  | VersionArgs;

const SUBCOMMANDS = new Set<SubcommandName>([
  "validate",
  "inspect",
  "render",
  "patch",
  "export",
]);

/**
 * Splits a string on top-level commas outside parentheses `(...)` so values like
 * `easing=cubic-bezier(0.34,1.56,0.64,1)` are preserved intact.
 */
export function splitTopLevelCommas(raw: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      if (depth > 0) depth -= 1;
    } else if (ch === "," && depth === 0) {
      parts.push(raw.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(raw.slice(start));
  return parts;
}

export function parseKeyValuePairs(
  raw: string,
  flagName: string,
): Record<string, string> {
  if (!raw || raw.trim().length === 0) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Expected comma-separated key=value pairs for ${flagName}.`,
    );
  }
  const result: Record<string, string> = {};
  const parts = splitTopLevelCommas(raw);
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Empty key=value entry in ${flagName}: "${raw}".`,
      );
    }
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0 || eqIndex === trimmed.length - 1) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Invalid key=value pair "${trimmed}" for ${flagName}. Expected key=value.`,
      );
    }
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    if (!key || !value) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Invalid key=value pair "${trimmed}" for ${flagName}. Expected non-empty key and value.`,
      );
    }
    result[key] = value;
  }
  return result;
}

export function parseFiniteNumber(raw: string, label: string): number {
  const num = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(num)) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Invalid number "${raw}" for ${label}.`,
    );
  }
  return num;
}

export function parsePositiveNumber(raw: string, label: string): number {
  const num = parseFiniteNumber(raw, label);
  if (num <= 0) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `${label} must be a positive number (got ${raw}).`,
    );
  }
  return num;
}

export function parseNonNegativeNumber(raw: string, label: string): number {
  const num = parseFiniteNumber(raw, label);
  if (num < 0) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `${label} must be >= 0 (got ${raw}).`,
    );
  }
  return num;
}

export function parsePositiveInteger(raw: string, label: string): number {
  const num = parseFiniteNumber(raw, label);
  if (!Number.isInteger(num) || num <= 0) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `${label} must be a positive integer (got ${raw}).`,
    );
  }
  return num;
}

export function parseBooleanLiteral(raw: string, label: string): boolean {
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new CliError(
    EXIT_USAGE_ERROR,
    `${label} must be "true" or "false" (got "${raw}").`,
  );
}

function wrapParseArgs<T extends NonNullable<Parameters<typeof nodeParseArgs>[0]>>(
  config: T,
  usageHint: string,
): ReturnType<typeof nodeParseArgs<T>> {
  try {
    return nodeParseArgs(config);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new CliError(EXIT_USAGE_ERROR, message, usageHint);
  }
}

export function parseValidateArgs(argv: string[]): ValidateArgs {
  const usage = "Usage: vstudio validate <target> [--strict] [--json]";
  const { values, positionals } = wrapParseArgs(
    {
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        strict: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    },
    usage,
  );

  if (values.help) {
    return {
      command: "validate",
      target: "",
      strict: false,
      json: Boolean(values.json),
      help: true,
    };
  }

  if (positionals.length === 0) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "Missing required <target> path for validate.",
      usage,
    );
  }
  if (positionals.length > 1) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Unexpected extra argument "${positionals[1]}" for validate.`,
      usage,
    );
  }

  return {
    command: "validate",
    target: positionals[0],
    strict: Boolean(values.strict),
    json: Boolean(values.json),
    help: false,
  };
}

export function parseInspectArgs(argv: string[]): InspectArgs {
  const usage =
    "Usage: vstudio inspect <target> [--node <id>] [--full-geometry] [--json]";
  const { values, positionals } = wrapParseArgs(
    {
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        node: { type: "string" },
        "full-geometry": { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    },
    usage,
  );

  if (values.help) {
    return {
      command: "inspect",
      target: "",
      fullGeometry: false,
      json: Boolean(values.json),
      help: true,
    };
  }

  if (positionals.length === 0) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "Missing required <target> path for inspect.",
      usage,
    );
  }
  if (positionals.length > 1) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Unexpected extra argument "${positionals[1]}" for inspect.`,
      usage,
    );
  }

  const node = typeof values.node === "string" ? values.node : undefined;
  if (node !== undefined && node.trim().length === 0) {
    throw new CliError(EXIT_USAGE_ERROR, "--node requires a non-empty node ID.", usage);
  }

  return {
    command: "inspect",
    target: positionals[0],
    node,
    fullGeometry: Boolean(values["full-geometry"]),
    json: Boolean(values.json),
    help: false,
  };
}

export function parseRenderArgs(argv: string[]): RenderArgs {
  const usage =
    "Usage: vstudio render <target> --out <path> [--format png|svg] [--scale <n> | --width <px>] [--background <color>] [--time <s...> | --times <s1,s2,...> | --frames <N>] [--contact-sheet] [--cols <N>] [--tile-width <px>] [--show-pivots] [--pivot-labels | --no-pivot-labels] [--onion-skin] [--onion-before <0..5>] [--onion-after <0..5>] [--onion-mode keyframes|frames] [--onion-opacity <0..1>] [--json]";
  const { values, positionals } = wrapParseArgs(
    {
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        out: { type: "string", short: "o" },
        format: { type: "string" },
        scale: { type: "string" },
        width: { type: "string" },
        background: { type: "string" },
        time: { type: "string" },
        times: { type: "string" },
        frames: { type: "string" },
        "contact-sheet": { type: "boolean", default: false },
        cols: { type: "string" },
        "tile-width": { type: "string" },
        "show-pivots": { type: "boolean", default: false },
        "pivot-labels": { type: "boolean", default: false },
        "no-pivot-labels": { type: "boolean", default: false },
        "onion-skin": { type: "boolean", default: false },
        "onion-before": { type: "string" },
        "onion-after": { type: "string" },
        "onion-mode": { type: "string" },
        "onion-opacity": { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    },
    usage,
  );

  if (values.help) {
    return {
      command: "render",
      target: "",
      out: "",
      contactSheet: false,
      showPivots: false,
      onionSkin: false,
      json: Boolean(values.json),
      help: true,
    };
  }

  if (positionals.length === 0) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "Missing required <target> file for render.",
      usage,
    );
  }
  if (positionals.length > 1) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Unexpected extra argument "${positionals[1]}" for render.`,
      usage,
    );
  }

  const out = typeof values.out === "string" ? values.out.trim() : "";
  if (!out) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "Missing required --out <path> option for render.",
      usage,
    );
  }

  let format: "png" | "svg" | undefined;
  if (typeof values.format === "string") {
    const f = values.format.toLowerCase();
    if (f !== "png" && f !== "svg") {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Invalid --format "${values.format}". Expected "png" or "svg".`,
        usage,
      );
    }
    format = f;
  }

  const scale =
    typeof values.scale === "string"
      ? parsePositiveNumber(values.scale, "--scale")
      : undefined;
  const width =
    typeof values.width === "string"
      ? parsePositiveInteger(values.width, "--width")
      : undefined;

  if (scale !== undefined && width !== undefined) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--scale and --width are mutually exclusive.",
      usage,
    );
  }

  const contactSheet = Boolean(values["contact-sheet"]);
  const effectiveFormat =
    format ?? (out.toLowerCase().endsWith(".svg") ? "svg" : "png");

  if (contactSheet && effectiveFormat === "svg") {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--contact-sheet cannot be combined with --format svg.",
      usage,
    );
  }

  if ((scale !== undefined || width !== undefined) && contactSheet) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--scale and --width cannot be combined with --contact-sheet (use --tile-width instead).",
      usage,
    );
  }

  if ((scale !== undefined || width !== undefined) && effectiveFormat === "svg") {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--scale and --width cannot be combined with --format svg.",
      usage,
    );
  }

  const cols =
    typeof values.cols === "string"
      ? parsePositiveInteger(values.cols, "--cols")
      : undefined;
  const tileWidth =
    typeof values["tile-width"] === "string"
      ? parsePositiveInteger(values["tile-width"], "--tile-width")
      : undefined;

  if ((cols !== undefined || tileWidth !== undefined) && !contactSheet) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--cols and --tile-width are only valid with --contact-sheet.",
      usage,
    );
  }

  const time =
    typeof values.time === "string"
      ? parseNonNegativeNumber(values.time, "--time")
      : undefined;

  let times: number[] | undefined;
  if (typeof values.times === "string") {
    const parts = values.times.split(",").map((s) => s.trim());
    if (parts.length === 0 || parts.some((p) => p.length === 0)) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Invalid --times list "${values.times}". Expected comma-separated non-negative numbers.`,
        usage,
      );
    }
    times = parts.map((p) => parseNonNegativeNumber(p, "--times"));
  }

  const frames =
    typeof values.frames === "string"
      ? parsePositiveInteger(values.frames, "--frames")
      : undefined;

  const samplingFlags = [
    time !== undefined ? "--time" : null,
    times !== undefined ? "--times" : null,
    frames !== undefined ? "--frames" : null,
  ].filter(Boolean);
  if (samplingFlags.length > 1) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `${samplingFlags.join(" and ")} are mutually exclusive.`,
      usage,
    );
  }

  const pivotLabelsTrue = Boolean(values["pivot-labels"]);
  const pivotLabelsFalse = Boolean(values["no-pivot-labels"]);
  if (pivotLabelsTrue && pivotLabelsFalse) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--pivot-labels and --no-pivot-labels are mutually exclusive.",
      usage,
    );
  }

  let onionBefore: number | undefined;
  if (typeof values["onion-before"] === "string") {
    const n = parseFiniteNumber(values["onion-before"], "--onion-before");
    if (!Number.isInteger(n) || n < 0 || n > 5) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `--onion-before must be an integer between 0 and 5 (got ${values["onion-before"]}).`,
        usage,
      );
    }
    onionBefore = n;
  }

  let onionAfter: number | undefined;
  if (typeof values["onion-after"] === "string") {
    const n = parseFiniteNumber(values["onion-after"], "--onion-after");
    if (!Number.isInteger(n) || n < 0 || n > 5) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `--onion-after must be an integer between 0 and 5 (got ${values["onion-after"]}).`,
        usage,
      );
    }
    onionAfter = n;
  }

  let onionMode: OnionSkinMode | undefined;
  if (typeof values["onion-mode"] === "string") {
    const rawMode = values["onion-mode"].trim();
    if (rawMode !== "keyframes" && rawMode !== "frames") {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Invalid --onion-mode "${values["onion-mode"]}". Expected "keyframes" or "frames".`,
        usage,
      );
    }
    onionMode = rawMode;
  }

  let onionOpacity: number | undefined;
  if (typeof values["onion-opacity"] === "string") {
    const n = parseFiniteNumber(values["onion-opacity"], "--onion-opacity");
    if (n <= 0 || n > 1) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `--onion-opacity must be a number in (0, 1] (got ${values["onion-opacity"]}).`,
        usage,
      );
    }
    onionOpacity = n;
  }

  const onionSkin =
    Boolean(values["onion-skin"]) ||
    onionBefore !== undefined ||
    onionAfter !== undefined ||
    onionMode !== undefined ||
    onionOpacity !== undefined;

  return {
    command: "render",
    target: positionals[0],
    out,
    format,
    scale,
    width,
    background:
      typeof values.background === "string" ? values.background : undefined,
    time,
    times,
    frames,
    contactSheet,
    cols,
    tileWidth,
    showPivots: Boolean(values["show-pivots"]),
    pivotLabels: pivotLabelsTrue ? true : pivotLabelsFalse ? false : undefined,
    onionSkin,
    onionBefore,
    onionAfter,
    onionMode,
    onionOpacity,
    json: Boolean(values.json),
    help: false,
  };
}

export function parseExportArgs(argv: string[]): ExportArgs {
  const usage =
    "Usage: vstudio export <anim.json> --format <gif|spritesheet|runtime> --out <path> [--fps <n>] [--scale <factor> | --width <px>] [--frames <N>] [--cols <N>] [--padding <px>] [--background <color|transparent>] [--json]";
  const { values, positionals } = wrapParseArgs(
    {
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        format: { type: "string" },
        out: { type: "string", short: "o" },
        fps: { type: "string" },
        scale: { type: "string" },
        width: { type: "string" },
        frames: { type: "string" },
        cols: { type: "string" },
        padding: { type: "string" },
        background: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    },
    usage,
  );

  if (values.help) {
    return {
      command: "export",
      target: "",
      format: "gif",
      out: "",
      json: Boolean(values.json),
      help: true,
    };
  }

  if (positionals.length === 0) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "Missing required <anim.json> target file for export.",
      usage,
    );
  }
  if (positionals.length > 1) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Unexpected extra argument "${positionals[1]}" for export.`,
      usage,
    );
  }

  const rawFormat =
    typeof values.format === "string" ? values.format.trim().toLowerCase() : "";
  if (!rawFormat) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "Missing required --format <gif|spritesheet|runtime> option for export.",
      usage,
    );
  }
  if (rawFormat === "webm") {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `--format webm is only supported in the Web Editor (browser MediaRecorder). Use --format gif, spritesheet, or runtime in the CLI.`,
      usage,
    );
  }
  if (
    rawFormat !== "gif" &&
    rawFormat !== "spritesheet" &&
    rawFormat !== "runtime"
  ) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Unsupported --format "${values.format}". Expected "gif", "spritesheet", or "runtime".`,
      usage,
    );
  }

  const out = typeof values.out === "string" ? values.out.trim() : "";
  if (!out) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "Missing required --out <path> option for export.",
      usage,
    );
  }

  const fps =
    typeof values.fps === "string"
      ? parsePositiveNumber(values.fps, "--fps")
      : undefined;
  const scale =
    typeof values.scale === "string"
      ? parsePositiveNumber(values.scale, "--scale")
      : undefined;
  const width =
    typeof values.width === "string"
      ? parsePositiveInteger(values.width, "--width")
      : undefined;

  if (scale !== undefined && width !== undefined) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--scale and --width are mutually exclusive.",
      usage,
    );
  }

  const frames =
    typeof values.frames === "string"
      ? parsePositiveInteger(values.frames, "--frames")
      : undefined;
  const cols =
    typeof values.cols === "string"
      ? parsePositiveInteger(values.cols, "--cols")
      : undefined;

  let padding: number | undefined;
  if (typeof values.padding === "string") {
    const n = parseFiniteNumber(values.padding, "--padding");
    if (!Number.isInteger(n) || n < 0) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `--padding must be a non-negative integer (got ${values.padding}).`,
        usage,
      );
    }
    padding = n;
  }

  return {
    command: "export",
    target: positionals[0],
    format: rawFormat,
    out,
    fps,
    scale,
    width,
    frames,
    cols,
    padding,
    background:
      typeof values.background === "string" ? values.background : undefined,
    json: Boolean(values.json),
    help: false,
  };
}

export function parsePatchArgs(argv: string[]): PatchArgs {
  const usage =
    "Usage: vstudio patch <file> [--dry-run] [--strict] [--json] <patch-ops...>";

  let file: string | undefined;
  let dryRun = false;
  let strict = false;
  let json = false;
  let help = false;
  const ops: RawPatchOp[] = [];
  let globalCompensate = false;
  let lastPivotOpIndex = -1;
  let lastTimeTargetOpIndex = -1;
  let lastEasingTargetOpIndex = -1;
  let lastSolveIkOpIndex = -1;
  let lastMoveWithPinsOpIndex = -1;
  let pendingTime: number | undefined;
  let pendingEasing: EasingType | undefined;
  let pendingPinIks: Array<{
    chainId: string;
    targetWorld?: { x: number; y: number };
  }> = [];
  let pendingKeepLevel = false;

  const requireArg = (flag: string, idx: number, argLabel: string): string => {
    if (idx >= argv.length) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Missing ${argLabel} argument for ${flag}.`,
        usage,
      );
    }
    return argv[idx];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (token === "--help" || token === "-h") {
      help = true;
      continue;
    }
    if (token === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (token === "--strict") {
      strict = true;
      continue;
    }
    if (token === "--json") {
      json = true;
      continue;
    }
    if (token === "--compensate") {
      if (lastPivotOpIndex >= 0) {
        const op = ops[lastPivotOpIndex];
        if (op.kind === "set-pivot") {
          op.compensate = true;
        }
      } else {
        globalCompensate = true;
      }
      continue;
    }
    if (token === "--apply-pose") {
      const rawSpec = requireArg(token, ++i, "<posePath>@<time>");
      const atIdx = rawSpec.lastIndexOf("@");
      if (atIdx <= 0 || atIdx === rawSpec.length - 1) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --apply-pose argument "${rawSpec}". Expected <posePath>@<time>.`,
          usage,
        );
      }
      const posePath = rawSpec.slice(0, atIdx).trim();
      const rawTime = rawSpec.slice(atIdx + 1).trim();
      if (!posePath) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --apply-pose argument "${rawSpec}". Expected non-empty <posePath>@<time>.`,
          usage,
        );
      }
      const time = parseNonNegativeNumber(rawTime, "--apply-pose time");
      lastEasingTargetOpIndex = ops.length;
      lastSolveIkOpIndex = -1;
      ops.push({
        kind: "apply-pose",
        posePath,
        time,
        ...(pendingEasing !== undefined ? { easing: pendingEasing } : {}),
      });
      pendingEasing = undefined;
      continue;
    }
    if (token === "--mirror") {
      lastTimeTargetOpIndex = ops.length;
      lastEasingTargetOpIndex = ops.length;
      lastSolveIkOpIndex = -1;
      ops.push({
        kind: "mirror",
        ...(pendingTime !== undefined ? { time: pendingTime } : {}),
        ...(pendingEasing !== undefined ? { easing: pendingEasing } : {}),
      });
      pendingTime = undefined;
      pendingEasing = undefined;
      continue;
    }
    if (token === "--time") {
      const rawTime = requireArg(token, ++i, "<seconds>");
      const time = parseNonNegativeNumber(rawTime, "--time");
      const lastOp =
        lastTimeTargetOpIndex >= 0 ? ops[lastTimeTargetOpIndex] : undefined;
      if (
        lastOp &&
        (lastOp.kind === "mirror" ||
          lastOp.kind === "solve-ik" ||
          lastOp.kind === "move-with-pins") &&
        lastOp.time === undefined
      ) {
        lastOp.time = time;
        if (lastOp.kind === "solve-ik") {
          for (let j = lastTimeTargetOpIndex - 1; j >= 0; j -= 1) {
            const prev = ops[j];
            if (prev.kind === "solve-ik" && prev.time === undefined) {
              prev.time = time;
            } else {
              break;
            }
          }
        }
      } else if (pendingTime === undefined) {
        pendingTime = time;
      } else {
        throw new CliError(
          EXIT_USAGE_ERROR,
          "Duplicate --time option without a corresponding --mirror, --solve-ik, or --move-with-pins operation.",
          usage,
        );
      }
      continue;
    }
    if (token === "--easing") {
      const rawEasing = requireArg(
        token,
        ++i,
        `<${EASING_TYPES.join("|")}|cubic-bezier(x1,y1,x2,y2)>`,
      ).trim();
      if (!isValidEasing(rawEasing)) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --easing "${rawEasing}". Expected: ${EASING_TYPES.join(", ")}, or cubic-bezier(x1,y1,x2,y2).`,
          usage,
        );
      }
      const easing = rawEasing as EasingType;
      if (lastEasingTargetOpIndex >= 0) {
        const op = ops[lastEasingTargetOpIndex];
        if (
          op.kind === "apply-pose" ||
          op.kind === "mirror" ||
          op.kind === "solve-ik" ||
          op.kind === "move-with-pins"
        ) {
          op.easing = easing;
          if (op.kind === "solve-ik") {
            for (let j = lastEasingTargetOpIndex - 1; j >= 0; j -= 1) {
              const prev = ops[j];
              if (prev.kind === "solve-ik" && prev.easing === undefined) {
                prev.easing = easing;
              } else {
                break;
              }
            }
          }
        }
      } else if (pendingEasing === undefined) {
        pendingEasing = easing;
      } else {
        throw new CliError(
          EXIT_USAGE_ERROR,
          "Duplicate --easing option without a corresponding --apply-pose, --mirror, --solve-ik, or --move-with-pins operation.",
          usage,
        );
      }
      continue;
    }
    if (token === "--set-transform") {
      const nodeId = requireArg(token, ++i, "<nodeId>");
      const kv = requireArg(token, ++i, "<k=v,...>");
      ops.push({
        kind: "set-transform",
        nodeId,
        pairs: parseKeyValuePairs(kv, token),
      });
      continue;
    }
    if (token === "--set-pivot") {
      const nodeId = requireArg(token, ++i, "<nodeId>");
      const kv = requireArg(token, ++i, "<x=X,y=Y>");
      lastPivotOpIndex = ops.length;
      ops.push({
        kind: "set-pivot",
        nodeId,
        pairs: parseKeyValuePairs(kv, token),
        compensate: globalCompensate,
      });
      continue;
    }
    if (token === "--set-style") {
      const nodeId = requireArg(token, ++i, "<nodeId>");
      const kv = requireArg(token, ++i, "<k=v,...>");
      ops.push({
        kind: "set-style",
        nodeId,
        pairs: parseKeyValuePairs(kv, token),
      });
      continue;
    }
    if (token === "--set-visible") {
      const nodeId = requireArg(token, ++i, "<nodeId>");
      const rawBool = requireArg(token, ++i, "<true|false>");
      ops.push({
        kind: "set-visible",
        nodeId,
        value: parseBooleanLiteral(rawBool, "--set-visible"),
      });
      continue;
    }
    if (token === "--rename") {
      const nodeId = requireArg(token, ++i, "<nodeId>");
      const newName = requireArg(token, ++i, "<newName>");
      ops.push({ kind: "rename", nodeId, newName });
      continue;
    }
    if (token === "--set-variant") {
      const rawPair = requireArg(token, ++i, "<nodeId>=<variantId>");
      const eqIdx = rawPair.indexOf("=");
      if (eqIdx <= 0 || eqIdx === rawPair.length - 1) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-variant argument "${rawPair}". Expected <nodeId>=<variantId>.`,
          usage,
        );
      }
      const nodeId = rawPair.slice(0, eqIdx).trim();
      const variantId = rawPair.slice(eqIdx + 1).trim();
      if (!nodeId || !variantId) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-variant argument "${rawPair}". Expected non-empty <nodeId>=<variantId>.`,
          usage,
        );
      }
      ops.push({ kind: "set-variant", nodeId, variantId });
      continue;
    }
    if (token === "--set-clip") {
      const rawPair = requireArg(token, ++i, "<nodeId>=<shapeId|none>");
      const eqIdx = rawPair.indexOf("=");
      if (eqIdx <= 0 || eqIdx === rawPair.length - 1) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-clip argument "${rawPair}". Expected <nodeId>=<shapeId|none>.`,
          usage,
        );
      }
      const nodeId = rawPair.slice(0, eqIdx).trim();
      const rawTarget = rawPair.slice(eqIdx + 1).trim();
      if (!nodeId || !rawTarget) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-clip argument "${rawPair}". Expected non-empty <nodeId>=<shapeId|none>.`,
          usage,
        );
      }
      ops.push({
        kind: "set-clip",
        nodeId,
        clipBy: rawTarget === "none" ? null : rawTarget,
      });
      continue;
    }
    if (token === "--remove-node") {
      const nodeId = requireArg(token, ++i, "<nodeId>");
      ops.push({ kind: "remove-node", nodeId });
      continue;
    }
    if (token === "--set-keyframe") {
      const kv = requireArg(
        token,
        ++i,
        "<node=...,prop=...,time=...,value=...>",
      );
      ops.push({
        kind: "set-keyframe",
        pairs: parseKeyValuePairs(kv, token),
      });
      continue;
    }
    if (token === "--delete-keyframe") {
      const kv = requireArg(token, ++i, "<node=...,prop=...,time=...>");
      ops.push({
        kind: "delete-keyframe",
        pairs: parseKeyValuePairs(kv, token),
      });
      continue;
    }
    if (token === "--set-meta") {
      const kv = requireArg(token, ++i, "<k=v,...>");
      ops.push({
        kind: "set-meta",
        pairs: parseKeyValuePairs(kv, token),
      });
      continue;
    }
    if (token === "--set-path") {
      const rawPair = requireArg(token, ++i, "<nodeId>=<d>");
      const eqIdx = rawPair.indexOf("=");
      if (eqIdx <= 0 || eqIdx === rawPair.length - 1) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-path argument "${rawPair}". Expected <nodeId>=<d>.`,
          usage,
        );
      }
      const nodeId = rawPair.slice(0, eqIdx).trim();
      const d = rawPair.slice(eqIdx + 1).trim();
      if (!nodeId || !d) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-path argument "${rawPair}". Expected non-empty <nodeId>=<d>.`,
          usage,
        );
      }
      ops.push({ kind: "set-path", nodeId, d });
      continue;
    }
    if (token === "--convert-to-path") {
      const nodeId = requireArg(token, ++i, "<nodeId>").trim();
      if (!nodeId) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          "--convert-to-path requires a non-empty <nodeId>.",
          usage,
        );
      }
      ops.push({ kind: "convert-to-path", nodeId });
      continue;
    }
    if (token === "--add-shape") {
      const rawSpec = requireArg(
        token,
        ++i,
        "<parentGroupId>:<kind>:<id>[:<k=v,...>]",
      );
      const c1 = rawSpec.indexOf(":");
      const c2 = c1 >= 0 ? rawSpec.indexOf(":", c1 + 1) : -1;
      if (c1 < 0 || c2 < 0) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --add-shape argument "${rawSpec}". Expected <parentGroupId>:<kind>:<id>[:<k=v,...>].`,
          usage,
        );
      }
      const c3 = rawSpec.indexOf(":", c2 + 1);
      const parentGroupId = rawSpec.slice(0, c1).trim();
      const shapeKind = rawSpec.slice(c1 + 1, c2).trim();
      const id = (
        c3 === -1 ? rawSpec.slice(c2 + 1) : rawSpec.slice(c2 + 1, c3)
      ).trim();
      if (!parentGroupId || !shapeKind || !id) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --add-shape argument "${rawSpec}". Expected non-empty <parentGroupId>:<kind>:<id>.`,
          usage,
        );
      }
      const attrs =
        c3 === -1 ? {} : parseKeyValuePairs(rawSpec.slice(c3 + 1), token);
      ops.push({ kind: "add-shape", parentGroupId, shapeKind, id, attrs });
      continue;
    }
    if (token === "--delete-node") {
      const nodeId = requireArg(token, ++i, "<nodeId>").trim();
      if (!nodeId) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          "--delete-node requires a non-empty <nodeId>.",
          usage,
        );
      }
      ops.push({ kind: "delete-node", nodeId });
      continue;
    }
    if (token === "--set-rotation-limit") {
      const rawPair = requireArg(token, ++i, "<nodeId>=<min,max|none>");
      const eqIdx = rawPair.indexOf("=");
      if (eqIdx <= 0 || eqIdx === rawPair.length - 1) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-rotation-limit argument "${rawPair}". Expected <nodeId>=<min>,<max> or <nodeId>=none.`,
          usage,
        );
      }
      const nodeId = rawPair.slice(0, eqIdx).trim();
      const rhs = rawPair.slice(eqIdx + 1).trim();
      if (!nodeId || !rhs) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-rotation-limit argument "${rawPair}". Expected non-empty <nodeId>=<min>,<max> or <nodeId>=none.`,
          usage,
        );
      }
      if (rhs === "none") {
        ops.push({ kind: "set-rotation-limit", nodeId, limit: null });
      } else {
        const parts = rhs.split(",");
        if (parts.length !== 2) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid --set-rotation-limit range "${rhs}". Expected <min>,<max> or none.`,
            usage,
          );
        }
        const min = parseFiniteNumber(
          parts[0].trim(),
          "--set-rotation-limit min",
        );
        const max = parseFiniteNumber(
          parts[1].trim(),
          "--set-rotation-limit max",
        );
        ops.push({ kind: "set-rotation-limit", nodeId, limit: { min, max } });
      }
      lastSolveIkOpIndex = -1;
      continue;
    }
    if (token === "--add-ik") {
      const rawSpec = requireArg(
        token,
        ++i,
        "<id>:<upperId>:<lowerId>:<effectorId>[:1|-1]",
      );
      const parts = rawSpec.split(":");
      if (parts.length !== 4 && parts.length !== 5) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --add-ik argument "${rawSpec}". Expected <id>:<upperId>:<lowerId>:<effectorId>[:1|-1].`,
          usage,
        );
      }
      const id = parts[0].trim();
      const upperId = parts[1].trim();
      const lowerId = parts[2].trim();
      const effectorId = parts[3].trim();
      if (!id || !upperId || !lowerId || !effectorId) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --add-ik argument "${rawSpec}". Expected non-empty id, upperId, lowerId, and effectorId.`,
          usage,
        );
      }
      let bendDirection: IkBendDirection = 1;
      if (parts.length === 5) {
        const rawBend = parts[4].trim();
        if (rawBend === "1") {
          bendDirection = 1;
        } else if (rawBend === "-1") {
          bendDirection = -1;
        } else {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid --add-ik bend direction "${rawBend}". Expected 1 or -1.`,
            usage,
          );
        }
      }
      ops.push({
        kind: "add-ik",
        id,
        upperId,
        lowerId,
        effectorId,
        bendDirection,
      });
      lastSolveIkOpIndex = -1;
      continue;
    }
    if (token === "--remove-ik") {
      const chainId = requireArg(token, ++i, "<id>").trim();
      if (!chainId) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          "--remove-ik requires a non-empty <id>.",
          usage,
        );
      }
      ops.push({ kind: "remove-ik", chainId });
      lastSolveIkOpIndex = -1;
      continue;
    }
    if (token === "--set-deformer") {
      const rawPair = requireArg(
        token,
        ++i,
        "<shapeId>=<b1,b2,...>[:<falloff>]|none",
      );
      const eqIdx = rawPair.indexOf("=");
      if (eqIdx <= 0 || eqIdx === rawPair.length - 1) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-deformer argument "${rawPair}". Expected <shapeId>=<b1,b2,...>[:<falloff>] or <shapeId>=none.`,
          usage,
        );
      }
      const nodeId = rawPair.slice(0, eqIdx).trim();
      const rhs = rawPair.slice(eqIdx + 1).trim();
      if (!nodeId || !rhs) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-deformer argument "${rawPair}". Expected non-empty <shapeId>=<b1,b2,...>[:<falloff>] or <shapeId>=none.`,
          usage,
        );
      }
      if (rhs === "none") {
        ops.push({ kind: "set-deformer", nodeId, boneIds: null });
      } else {
        const colonIdx = rhs.indexOf(":");
        const rawBones = colonIdx === -1 ? rhs : rhs.slice(0, colonIdx);
        let falloff: number | undefined;
        if (colonIdx !== -1) {
          const rawFalloff = rhs.slice(colonIdx + 1).trim();
          if (!rawFalloff || rawFalloff.includes(":")) {
            throw new CliError(
              EXIT_USAGE_ERROR,
              `Invalid --set-deformer falloff in "${rawPair}". Expected a single numeric falloff after ":".`,
              usage,
            );
          }
          falloff = parseFiniteNumber(rawFalloff, "--set-deformer falloff");
        }
        const boneIds = rawBones.split(",").map((s) => s.trim());
        if (boneIds.some((b) => b.length === 0)) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid --set-deformer bone list in "${rawPair}". Expected non-empty comma-separated bone IDs.`,
            usage,
          );
        }
        ops.push({
          kind: "set-deformer",
          nodeId,
          boneIds,
          ...(falloff !== undefined ? { falloff } : {}),
        });
      }
      lastSolveIkOpIndex = -1;
      continue;
    }
    if (token === "--solve-ik") {
      const rawPair = requireArg(token, ++i, "<chainId>=<x>,<y>");
      const eqIdx = rawPair.indexOf("=");
      if (eqIdx <= 0 || eqIdx === rawPair.length - 1) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --solve-ik argument "${rawPair}". Expected <chainId>=<x>,<y>.`,
          usage,
        );
      }
      const chainId = rawPair.slice(0, eqIdx).trim();
      const rhs = rawPair.slice(eqIdx + 1).trim();
      const coords = rhs.split(",");
      if (!chainId || coords.length !== 2) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --solve-ik target "${rawPair}". Expected <chainId>=<x>,<y>.`,
          usage,
        );
      }
      const x = parseFiniteNumber(coords[0].trim(), "--solve-ik x");
      const y = parseFiniteNumber(coords[1].trim(), "--solve-ik y");
      lastSolveIkOpIndex = ops.length;
      lastTimeTargetOpIndex = ops.length;
      lastEasingTargetOpIndex = ops.length;
      ops.push({
        kind: "solve-ik",
        chainId,
        target: { x, y },
        ...(pendingTime !== undefined ? { time: pendingTime } : {}),
        ...(pendingEasing !== undefined ? { easing: pendingEasing } : {}),
      });
      pendingTime = undefined;
      pendingEasing = undefined;
      continue;
    }
    if (token === "--bend") {
      const rawBend = requireArg(token, ++i, "<1|-1>").trim();
      if (rawBend !== "1" && rawBend !== "-1") {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --bend value "${rawBend}". Expected 1 or -1.`,
          usage,
        );
      }
      if (lastSolveIkOpIndex < 0) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          "--bend must immediately follow a --solve-ik operation.",
          usage,
        );
      }
      const targetOp = ops[lastSolveIkOpIndex];
      if (!targetOp || targetOp.kind !== "solve-ik") {
        throw new CliError(
          EXIT_USAGE_ERROR,
          "--bend must immediately follow a --solve-ik operation.",
          usage,
        );
      }
      if (targetOp.bendDirection !== undefined) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Duplicate --bend option for --solve-ik "${targetOp.chainId}".`,
          usage,
        );
      }
      targetOp.bendDirection = rawBend === "1" ? 1 : -1;
      continue;
    }
    if (token === "--set-translate-lock") {
      const rawPair = requireArg(token, ++i, "<nodeId>=<true|false|default>");
      const eqIdx = rawPair.indexOf("=");
      if (eqIdx <= 0 || eqIdx === rawPair.length - 1) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-translate-lock argument "${rawPair}". Expected <nodeId>=true|false|default.`,
          usage,
        );
      }
      const nodeId = rawPair.slice(0, eqIdx).trim();
      const rhs = rawPair.slice(eqIdx + 1).trim();
      if (!nodeId || !rhs) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-translate-lock argument "${rawPair}". Expected non-empty <nodeId>=true|false|default.`,
          usage,
        );
      }
      let lockTranslate: boolean | null;
      if (rhs === "true") {
        lockTranslate = true;
      } else if (rhs === "false") {
        lockTranslate = false;
      } else if (rhs === "default") {
        lockTranslate = null;
      } else {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --set-translate-lock value "${rhs}". Expected true, false, or default.`,
          usage,
        );
      }
      ops.push({ kind: "set-translate-lock", nodeId, lockTranslate });
      lastSolveIkOpIndex = -1;
      continue;
    }
    if (token === "--move-with-pins") {
      const rawPair = requireArg(token, ++i, "<nodeId>=<x>,<y>");
      const eqIdx = rawPair.indexOf("=");
      if (eqIdx <= 0 || eqIdx === rawPair.length - 1) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --move-with-pins argument "${rawPair}". Expected <nodeId>=<x>,<y>.`,
          usage,
        );
      }
      const nodeId = rawPair.slice(0, eqIdx).trim();
      const rhs = rawPair.slice(eqIdx + 1).trim();
      const coords = rhs.split(",");
      if (!nodeId || coords.length !== 2) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --move-with-pins target "${rawPair}". Expected <nodeId>=<x>,<y>.`,
          usage,
        );
      }
      const x = parseFiniteNumber(coords[0].trim(), "--move-with-pins x");
      const y = parseFiniteNumber(coords[1].trim(), "--move-with-pins y");
      lastMoveWithPinsOpIndex = ops.length;
      lastTimeTargetOpIndex = ops.length;
      lastEasingTargetOpIndex = ops.length;
      lastSolveIkOpIndex = -1;
      ops.push({
        kind: "move-with-pins",
        nodeId,
        target: { x, y },
        pins: [...pendingPinIks],
        keepLevel: pendingKeepLevel,
        ...(pendingTime !== undefined ? { time: pendingTime } : {}),
        ...(pendingEasing !== undefined ? { easing: pendingEasing } : {}),
      });
      pendingPinIks = [];
      pendingKeepLevel = false;
      pendingTime = undefined;
      pendingEasing = undefined;
      continue;
    }
    if (token === "--pin-ik") {
      const rawSpec = requireArg(token, ++i, "<chainId>[@<wx>,<wy>]").trim();
      if (!rawSpec) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          "--pin-ik requires a non-empty <chainId>[@<wx>,<wy>].",
          usage,
        );
      }
      const atIdx = rawSpec.indexOf("@");
      let chainId: string;
      let targetWorld: { x: number; y: number } | undefined;
      if (atIdx !== -1) {
        if (atIdx === 0 || atIdx === rawSpec.length - 1 || rawSpec.indexOf("@", atIdx + 1) !== -1) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid --pin-ik argument "${rawSpec}". Expected <chainId>[@<wx>,<wy>].`,
            usage,
          );
        }
        chainId = rawSpec.slice(0, atIdx).trim();
        const rhs = rawSpec.slice(atIdx + 1).trim();
        const coords = rhs.split(",");
        if (!chainId || coords.length !== 2) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid --pin-ik coordinates "${rawSpec}". Expected <chainId>@<wx>,<wy>.`,
            usage,
          );
        }
        const x = parseFiniteNumber(coords[0].trim(), "--pin-ik wx");
        const y = parseFiniteNumber(coords[1].trim(), "--pin-ik wy");
        targetWorld = { x, y };
      } else {
        chainId = rawSpec;
      }

      const pinEntry = {
        chainId,
        ...(targetWorld !== undefined ? { targetWorld } : {}),
      };
      if (lastMoveWithPinsOpIndex >= 0) {
        const targetOp = ops[lastMoveWithPinsOpIndex];
        if (targetOp && targetOp.kind === "move-with-pins") {
          targetOp.pins.push(pinEntry);
        } else {
          pendingPinIks.push(pinEntry);
        }
      } else {
        pendingPinIks.push(pinEntry);
      }
      continue;
    }
    if (token === "--keep-level") {
      if (lastMoveWithPinsOpIndex >= 0) {
        const targetOp = ops[lastMoveWithPinsOpIndex];
        if (targetOp && targetOp.kind === "move-with-pins") {
          targetOp.keepLevel = true;
        } else {
          pendingKeepLevel = true;
        }
      } else {
        pendingKeepLevel = true;
      }
      continue;
    }
    if (token === "--set-step-hold") {
      const rawHold = requireArg(token, ++i, "<N>");
      const stepHold = parsePositiveInteger(rawHold, "--set-step-hold");
      ops.push({ kind: "set-step-hold", stepHold });
      lastSolveIkOpIndex = -1;
      continue;
    }
    if (token === "--bake-step-hold") {
      const rawHold = requireArg(token, ++i, "<N>");
      const stepHold = parsePositiveInteger(rawHold, "--bake-step-hold");
      if (stepHold < 2) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `--bake-step-hold must be an integer >= 2 (got ${rawHold}).`,
          usage,
        );
      }
      ops.push({ kind: "bake-step-hold", stepHold });
      lastSolveIkOpIndex = -1;
      continue;
    }
    if (token === "--bake-spring") {
      const rawSpec = requireArg(
        token,
        ++i,
        "<follower>:<driver>[:stiffness=...,damping=...,amplitude=...,lag=...]",
      );
      const c1 = rawSpec.indexOf(":");
      if (c1 <= 0) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --bake-spring argument "${rawSpec}". Expected <follower>:<driver>[:stiffness=...,damping=...,amplitude=...,lag=...].`,
          usage,
        );
      }
      const c2 = rawSpec.indexOf(":", c1 + 1);
      const followerNodeId = rawSpec.slice(0, c1).trim();
      const driverNodeId = (
        c2 === -1 ? rawSpec.slice(c1 + 1) : rawSpec.slice(c1 + 1, c2)
      ).trim();
      if (!followerNodeId || !driverNodeId) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Invalid --bake-spring argument "${rawSpec}". Expected non-empty <follower>:<driver>.`,
          usage,
        );
      }
      const springOp: Extract<RawPatchOp, { kind: "bake-spring" }> = {
        kind: "bake-spring",
        followerNodeId,
        driverNodeId,
      };
      if (c2 !== -1) {
        const rawParams = rawSpec.slice(c2 + 1).trim();
        if (rawParams.length > 0) {
          const pairs = parseKeyValuePairs(rawParams, "--bake-spring");
          for (const [k, v] of Object.entries(pairs)) {
            if (k === "stiffness") {
              springOp.stiffness = parseFiniteNumber(v, "--bake-spring stiffness");
            } else if (k === "damping") {
              springOp.damping = parseFiniteNumber(v, "--bake-spring damping");
            } else if (k === "amplitude") {
              springOp.amplitude = parseFiniteNumber(v, "--bake-spring amplitude");
            } else if (k === "lag") {
              springOp.lag = parseFiniteNumber(v, "--bake-spring lag");
            } else if (k === "sampleFps") {
              springOp.sampleFps = parseFiniteNumber(v, "--bake-spring sampleFps");
            } else if (k === "toleranceDeg") {
              springOp.toleranceDeg = parseFiniteNumber(
                v,
                "--bake-spring toleranceDeg",
              );
            } else {
              throw new CliError(
                EXIT_USAGE_ERROR,
                `Unknown parameter "${k}" in --bake-spring. Expected: stiffness, damping, amplitude, lag, sampleFps, toleranceDeg.`,
                usage,
              );
            }
          }
        }
      }
      ops.push(springOp);
      lastSolveIkOpIndex = -1;
      continue;
    }
    if (token.startsWith("-")) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Unknown option "${token}" for patch.`,
        usage,
      );
    }

    if (file === undefined) {
      file = token;
    } else {
      throw new CliError(
        EXIT_USAGE_ERROR,
        `Unexpected extra positional argument "${token}" for patch.`,
        usage,
      );
    }
  }

  if (help) {
    return {
      command: "patch",
      file: "",
      ops: [],
      dryRun: false,
      strict: false,
      json,
      help: true,
    };
  }

  if (!file) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "Missing required <file> path for patch.",
      usage,
    );
  }

  const hasPivotOp = ops.some((op) => op.kind === "set-pivot");
  if (globalCompensate && !hasPivotOp) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--compensate requires at least one --set-pivot operation.",
      usage,
    );
  }

  if (pendingPinIks.length > 0) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--pin-ik requires a --move-with-pins operation.",
      usage,
    );
  }

  if (pendingKeepLevel) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--keep-level requires a --move-with-pins operation.",
      usage,
    );
  }

  for (const op of ops) {
    if (op.kind === "move-with-pins" && op.pins.length === 0) {
      throw new CliError(
        EXIT_USAGE_ERROR,
        "--move-with-pins requires at least one --pin-ik <chainId>[@<wx>,<wy>] option.",
        usage,
      );
    }
  }

  if (pendingTime !== undefined) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--time requires a --mirror, --solve-ik, or --move-with-pins operation.",
      usage,
    );
  }

  if (pendingEasing !== undefined) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "--easing requires a --apply-pose, --mirror, --solve-ik, or --move-with-pins operation.",
      usage,
    );
  }

  if (ops.length === 0) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      "At least one patch operation flag is required.",
      usage,
    );
  }

  return {
    command: "patch",
    file,
    ops,
    dryRun,
    strict,
    json,
    help: false,
  };
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  if (argv.length === 0) {
    return { command: "help" };
  }

  const first = argv[0];
  if (first === "--help" || first === "-h" || first === "help") {
    const maybeSub = argv[1];
    if (maybeSub && SUBCOMMANDS.has(maybeSub as SubcommandName)) {
      return { command: "help", subcommand: maybeSub as SubcommandName };
    }
    return { command: "help" };
  }

  if (first === "--version" || first === "-v") {
    return { command: "version" };
  }

  // Allow global --json placed before subcommand (e.g. `vstudio --json validate ...`)
  let subcommandToken = first;
  let rest = argv.slice(1);
  if (first === "--json" && argv.length > 1) {
    subcommandToken = argv[1];
    rest = ["--json", ...argv.slice(2)];
  }

  if (!SUBCOMMANDS.has(subcommandToken as SubcommandName)) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Unknown command "${subcommandToken}". Expected one of: validate, inspect, render, patch, export.`,
      "Run `vstudio --help` for usage.",
    );
  }

  switch (subcommandToken as SubcommandName) {
    case "validate":
      return parseValidateArgs(rest);
    case "inspect":
      return parseInspectArgs(rest);
    case "render":
      return parseRenderArgs(rest);
    case "patch":
      return parsePatchArgs(rest);
    case "export":
      return parseExportArgs(rest);
  }
}
