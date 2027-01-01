import type { ExportFormat, SpritesheetLayout } from "../core/exportFormats";
import type { OnionSkinConfig } from "../core/onionSkin";

export const EXIT_OK = 0 as const;
export const EXIT_DOMAIN_ERROR = 1 as const;
export const EXIT_USAGE_ERROR = 2 as const;

export type ExitCode =
  | typeof EXIT_OK
  | typeof EXIT_DOMAIN_ERROR
  | typeof EXIT_USAGE_ERROR;

export type DocumentKind = "rig" | "pose" | "animation";

export type SubcommandName =
  | "validate"
  | "inspect"
  | "render"
  | "patch"
  | "export";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd?: string;
}

export class CliError extends Error {
  readonly exitCode: ExitCode;
  readonly usageHint?: string;

  constructor(exitCode: ExitCode, message: string, usageHint?: string) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
    this.usageHint = usageHint;
  }
}

export type DiagnosticSeverity = "error" | "warning";

export type DiagnosticCode =
  | "INVALID_JSON"
  | "SCHEMA_ERROR"
  | "DUPLICATE_NODE_ID"
  | "RIG_NOT_FOUND"
  | "RIG_INVALID"
  | "ORPHANED_NODE"
  | "KEYFRAME_BEYOND_DURATION"
  | "EMPTY_SLOT"
  | "INVALID_SLOT_TARGET"
  | "ORPHANED_VARIANT"
  | "INVALID_CLIP_TARGET"
  | "CLIP_CYCLE"
  | "DEGENERATE_CLIP_SHAPE"
  | "INACTIVE_CLIP_TARGET"
  | "INVALID_ROTATION_LIMIT"
  | "INVALID_TRANSLATE_LOCK"
  | "DUPLICATE_IK_CHAIN_ID"
  | "INVALID_IK_CHAIN"
  | "DEGENERATE_IK_BONE"
  | "INVALID_DEFORMER_TARGET"
  | "INVALID_DEFORMER_BONE"
  | "INVALID_DEFORMER_FALLOFF"
  | "INVALID_PATH_DATA"
  | "INACTIVE_DEFORMER_BONE"
  | "INVALID_EASING"
  | "INVALID_STEP_HOLD";

export interface ValidationDiagnostic {
  severity: DiagnosticSeverity;
  code: DiagnosticCode;
  path: string;
  message: string;
}

export interface FileValidationReport {
  file: string;
  kind: DocumentKind;
  ok: boolean;
  rig?: string;
  errors: number;
  warnings: number;
  diagnostics: ValidationDiagnostic[];
}

export interface ValidateJsonOutput {
  command: "validate";
  ok: boolean;
  strict: boolean;
  target: string;
  summary: {
    filesChecked: number;
    filesValid: number;
    filesInvalid: number;
    errors: number;
    warnings: number;
  };
  files: FileValidationReport[];
}

export interface RenderedOutputFile {
  path: string;
  format: "png" | "svg";
  width: number;
  height: number;
  bytes: number;
  time?: number;
}

export interface RenderJsonOutput {
  command: "render";
  ok: boolean;
  target: string;
  kind: DocumentKind;
  rigFile: string;
  mode: "single" | "sequence" | "contact-sheet";
  format: "png" | "svg";
  showPivots: boolean;
  background: string;
  timestamps: number[];
  contactSheet?: {
    cols: number;
    rows: number;
    tileWidth: number;
    tileHeight: number;
    frameCount: number;
  };
  onionSkin?: OnionSkinConfig;
  outputs: RenderedOutputFile[];
  warnings: Array<{
    code: string;
    message: string;
  }>;
  error?: string;
}

export interface AppliedPatchChange {
  op: string;
  target: string;
  summary: string;
}

export interface PatchJsonOutput {
  command: "patch";
  ok: boolean;
  file: string;
  kind: DocumentKind;
  dryRun: boolean;
  written: boolean;
  changes: AppliedPatchChange[];
  warnings: Array<{
    code: string;
    message: string;
  }>;
  errors: Array<{
    path: string;
    message: string;
  }>;
  document?: Record<string, unknown>;
}

export interface ExportedOutputFile {
  path: string;
  kind: "gif" | "spritesheet-png" | "spritesheet-atlas" | "runtime-html";
  bytes: number;
  width?: number;
  height?: number;
}

export interface ExportJsonOutput {
  command: "export";
  ok: boolean;
  target: string;
  rigFile: string;
  format: ExportFormat;
  fps: number;
  loop: boolean;
  stepHold: number;
  background: string;
  frameCount: number;
  timestamps: number[];
  spritesheet?: SpritesheetLayout & { atlasPath: string };
  runtime?: { uniqueFrameCount: number; runtimeScriptBytes: number };
  outputs: ExportedOutputFile[];
  warnings: Array<{ code: string; message: string }>;
  error?: string;
}
