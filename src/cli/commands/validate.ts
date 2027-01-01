import { readFile } from "node:fs/promises";
import { evaluateScene } from "../../core/evaluate";
import { getIkChainRestLengths } from "../../core/ik";
import {
  formatJsonPath,
  parseAnimationJson,
  parsePoseJson,
  parseRigJson,
} from "../../core/schema";
import { collectNodeIds } from "../../core/tree";
import type { RigDocument, RigNode } from "../../core/types";
import type { ValidateArgs } from "../args";
import {
  discoverTargets,
  resolveRigPath,
  toDisplayPath,
  type DiscoveredFile,
} from "../discovery";
import {
  EXIT_DOMAIN_ERROR,
  EXIT_OK,
  type CliIo,
  type DiagnosticCode,
  type ExitCode,
  type FileValidationReport,
  type ValidateJsonOutput,
  type ValidationDiagnostic,
} from "../types";

interface CachedRigResult {
  status: "ok" | "not_found" | "invalid";
  rig?: RigDocument;
  nodeIds?: Set<string>;
  nodeMap?: Map<string, RigNode>;
  errorMessage?: string;
}

function indexRigNodes(root: RigNode): Map<string, RigNode> {
  const map = new Map<string, RigNode>();
  const walk = (node: RigNode) => {
    map.set(node.id, node);
    if (node.type === "group") {
      for (const child of node.children) {
        walk(child);
      }
    }
  };
  walk(root);
  return map;
}

function collectEmptySlotWarnings(root: RigNode): ValidationDiagnostic[] {
  const out: ValidationDiagnostic[] = [];
  const walk = (node: RigNode, pathSegments: (string | number)[]) => {
    if (node.type === "group") {
      if (node.slot === true && node.children.length === 0) {
        out.push({
          severity: "warning",
          code: "EMPTY_SLOT",
          path: formatJsonPath(pathSegments),
          message: `Swap slot "${node.id}" has no child variants`,
        });
      }
      node.children.forEach((child, idx) => {
        walk(child, [...pathSegments, "children", idx]);
      });
    }
  };
  walk(root, ["root"]);
  return out;
}

function collectDegenerateClipWarnings(
  root: RigNode,
  nodeMap: Map<string, RigNode>,
): ValidationDiagnostic[] {
  const out: ValidationDiagnostic[] = [];
  const walk = (node: RigNode, pathSegments: (string | number)[]) => {
    if (node.clipBy !== undefined) {
      const target = nodeMap.get(node.clipBy);
      if (target && target.type === "shape" && target.geometry.kind === "line") {
        out.push({
          severity: "warning",
          code: "DEGENERATE_CLIP_SHAPE",
          path: formatJsonPath([...pathSegments, "clipBy"]),
          message: `Node "${node.id}" is clipped by "${target.id}", which is a zero-area "line" shape`,
        });
      }
    }
    if (node.type === "group") {
      node.children.forEach((child, idx) => {
        walk(child, [...pathSegments, "children", idx]);
      });
    }
  };
  walk(root, ["root"]);
  return out;
}

function collectDegenerateIkBoneWarnings(
  rig: RigDocument,
): ValidationDiagnostic[] {
  const out: ValidationDiagnostic[] = [];
  const chains = rig.ikChains ?? [];
  chains.forEach((chain, index) => {
    const lengths = getIkChainRestLengths(rig, chain);
    if (!lengths) {
      return;
    }
    if (lengths.upperLength <= 1e-6) {
      out.push({
        severity: "warning",
        code: "DEGENERATE_IK_BONE",
        path: formatJsonPath(["ikChains", index]),
        message: `IK chain "${chain.id}" has zero-length upper bone (${chain.upperId} -> ${chain.lowerId}).`,
      });
    }
    if (lengths.lowerLength <= 1e-6) {
      out.push({
        severity: "warning",
        code: "DEGENERATE_IK_BONE",
        path: formatJsonPath(["ikChains", index]),
        message: `IK chain "${chain.id}" has zero-length lower bone (${chain.lowerId} -> ${chain.effectorId}).`,
      });
    }
  });
  return out;
}

const BRACKETED_SCHEMA_CODES: readonly DiagnosticCode[] = [
  "INVALID_CLIP_TARGET",
  "CLIP_CYCLE",
  "INVALID_ROTATION_LIMIT",
  "INVALID_TRANSLATE_LOCK",
  "DUPLICATE_IK_CHAIN_ID",
  "INVALID_IK_CHAIN",
  "INVALID_DEFORMER_TARGET",
  "INVALID_DEFORMER_BONE",
  "INVALID_DEFORMER_FALLOFF",
  "INVALID_PATH_DATA",
  "INVALID_EASING",
  "INVALID_STEP_HOLD",
];

function classifySchemaIssue(
  pathStr: string,
  message: string,
): ValidationDiagnostic {
  if (pathStr === "(json)") {
    return {
      severity: "error",
      code: "INVALID_JSON",
      path: pathStr,
      message,
    };
  }
  if (message.startsWith("Duplicate node id ")) {
    return {
      severity: "error",
      code: "DUPLICATE_NODE_ID",
      path: pathStr,
      message,
    };
  }
  for (const code of BRACKETED_SCHEMA_CODES) {
    const prefix = `[${code}] `;
    if (message.startsWith(prefix)) {
      return {
        severity: "error",
        code,
        path: pathStr,
        message: message.slice(prefix.length),
      };
    }
  }
  if (pathStr.endsWith(".lockTranslate") || message.includes("lockTranslate")) {
    return {
      severity: "error",
      code: "INVALID_TRANSLATE_LOCK",
      path: pathStr,
      message,
    };
  }
  return {
    severity: "error",
    code: "SCHEMA_ERROR",
    path: pathStr,
    message,
  };
}

async function loadRigCached(
  rigAbsPath: string,
  cache: Map<string, CachedRigResult>,
): Promise<CachedRigResult> {
  const existing = cache.get(rigAbsPath);
  if (existing) return existing;

  let raw: string;
  try {
    raw = await readFile(rigAbsPath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    const res: CachedRigResult = {
      status: "not_found",
      errorMessage:
        code === "ENOENT"
          ? `Referenced rig file not found: ${rigAbsPath}`
          : `Failed to read referenced rig "${rigAbsPath}": ${err instanceof Error ? err.message : String(err)}`,
    };
    cache.set(rigAbsPath, res);
    return res;
  }

  const parsed = parseRigJson(raw);
  if (!parsed.ok) {
    const first = parsed.errors[0];
    const res: CachedRigResult = {
      status: "invalid",
      errorMessage: first
        ? `Referenced rig is invalid (${first.path}: ${first.message})`
        : "Referenced rig failed schema validation",
    };
    cache.set(rigAbsPath, res);
    return res;
  }

  const res: CachedRigResult = {
    status: "ok",
    rig: parsed.data,
    nodeIds: collectNodeIds(parsed.data.root),
    nodeMap: indexRigNodes(parsed.data.root),
  };
  cache.set(rigAbsPath, res);
  return res;
}

async function validateSingleFile(
  file: DiscoveredFile,
  strict: boolean,
  cwd: string,
  rigCache: Map<string, CachedRigResult>,
): Promise<FileValidationReport> {
  const diagnostics: ValidationDiagnostic[] = [];
  let rigDisplay: string | undefined;

  let raw: string;
  try {
    raw = await readFile(file.absPath, "utf8");
  } catch (err) {
    diagnostics.push({
      severity: "error",
      code: "INVALID_JSON",
      path: "(file)",
      message: `Failed to read file: ${err instanceof Error ? err.message : String(err)}`,
    });
    return {
      file: file.relPath,
      kind: file.kind,
      ok: false,
      errors: 1,
      warnings: 0,
      diagnostics,
    };
  }

  if (file.kind === "rig") {
    const parsed = parseRigJson(raw);
    if (!parsed.ok) {
      for (const issue of parsed.errors) {
        diagnostics.push(classifySchemaIssue(issue.path, issue.message));
      }
      rigCache.set(file.absPath, {
        status: "invalid",
        errorMessage: parsed.errors[0]?.message ?? "Rig schema error",
      });
    } else {
      const nodeMap = indexRigNodes(parsed.data.root);
      diagnostics.push(...collectEmptySlotWarnings(parsed.data.root));
      diagnostics.push(
        ...collectDegenerateClipWarnings(parsed.data.root, nodeMap),
      );
      diagnostics.push(...collectDegenerateIkBoneWarnings(parsed.data));
      const restEval = evaluateScene(parsed.data);
      for (const w of restEval.warnings) {
        if (w.code === "INACTIVE_CLIP_TARGET") {
          diagnostics.push({
            severity: "warning",
            code: "INACTIVE_CLIP_TARGET",
            path: `${w.nodeId}.clipBy`,
            message: w.message,
          });
        } else if (w.code === "INACTIVE_DEFORMER_BONE") {
          diagnostics.push({
            severity: "warning",
            code: "INACTIVE_DEFORMER_BONE",
            path: `${w.nodeId}.deformer`,
            message: w.message,
          });
        }
      }
      rigCache.set(file.absPath, {
        status: "ok",
        rig: parsed.data,
        nodeIds: collectNodeIds(parsed.data.root),
        nodeMap,
      });
    }
  } else if (file.kind === "pose") {
    const parsed = parsePoseJson(raw);
    if (!parsed.ok) {
      for (const issue of parsed.errors) {
        diagnostics.push(classifySchemaIssue(issue.path, issue.message));
      }
    } else {
      const pose = parsed.data;
      const resolvedRigAbs = resolveRigPath(file.absPath, pose.rig);
      rigDisplay = toDisplayPath(resolvedRigAbs, cwd);
      const rigResult = await loadRigCached(resolvedRigAbs, rigCache);

      if (rigResult.status === "not_found") {
        diagnostics.push({
          severity: "error",
          code: "RIG_NOT_FOUND",
          path: "rig",
          message: `Rig file not found at "${pose.rig}" (resolved: ${rigDisplay})`,
        });
      } else if (rigResult.status === "invalid") {
        diagnostics.push({
          severity: "error",
          code: "RIG_INVALID",
          path: "rig",
          message: rigResult.errorMessage ?? `Referenced rig "${rigDisplay}" is invalid`,
        });
      } else if (rigResult.nodeMap && rigResult.rig) {
        for (const [nodeId, override] of Object.entries(pose.nodes)) {
          const target = rigResult.nodeMap.get(nodeId);
          if (!target) {
            diagnostics.push({
              severity: "warning",
              code: "ORPHANED_NODE",
              path: `nodes.${nodeId}`,
              message: `Pose references unknown nodeId "${nodeId}" not present in rig "${rigDisplay}"`,
            });
            continue;
          }
          if (override.variant !== undefined) {
            if (target.type !== "group" || target.slot !== true) {
              diagnostics.push({
                severity: "warning",
                code: "INVALID_SLOT_TARGET",
                path: `nodes.${nodeId}.variant`,
                message: `Pose sets variant "${override.variant}" on non-slot node "${nodeId}" in rig "${rigDisplay}"`,
              });
            } else if (
              !target.children.some((c) => c.id === override.variant)
            ) {
              diagnostics.push({
                severity: "warning",
                code: "ORPHANED_VARIANT",
                path: `nodes.${nodeId}.variant`,
                message: `Pose references unknown variant "${override.variant}" on swap slot "${nodeId}" in rig "${rigDisplay}"`,
              });
            }
          }
        }
        const poseEval = evaluateScene(rigResult.rig, { pose });
        for (const w of poseEval.warnings) {
          if (w.code === "INACTIVE_CLIP_TARGET") {
            diagnostics.push({
              severity: "warning",
              code: "INACTIVE_CLIP_TARGET",
              path: `${w.nodeId}.clipBy`,
              message: w.message,
            });
          } else if (w.code === "INACTIVE_DEFORMER_BONE") {
            diagnostics.push({
              severity: "warning",
              code: "INACTIVE_DEFORMER_BONE",
              path: `${w.nodeId}.deformer`,
              message: w.message,
            });
          }
        }
      }
    }
  } else {
    const parsed = parseAnimationJson(raw);
    if (!parsed.ok) {
      for (const issue of parsed.errors) {
        diagnostics.push(classifySchemaIssue(issue.path, issue.message));
      }
    } else {
      const anim = parsed.data;
      const resolvedRigAbs = resolveRigPath(file.absPath, anim.rig);
      rigDisplay = toDisplayPath(resolvedRigAbs, cwd);
      const rigResult = await loadRigCached(resolvedRigAbs, rigCache);

      if (rigResult.status === "not_found") {
        diagnostics.push({
          severity: "error",
          code: "RIG_NOT_FOUND",
          path: "rig",
          message: `Rig file not found at "${anim.rig}" (resolved: ${rigDisplay})`,
        });
      } else if (rigResult.status === "invalid") {
        diagnostics.push({
          severity: "error",
          code: "RIG_INVALID",
          path: "rig",
          message: rigResult.errorMessage ?? `Referenced rig "${rigDisplay}" is invalid`,
        });
      } else if (rigResult.nodeMap && rigResult.rig) {
        anim.tracks.forEach((track, trackIdx) => {
          const target = rigResult.nodeMap!.get(track.nodeId);
          if (!target) {
            diagnostics.push({
              severity: "warning",
              code: "ORPHANED_NODE",
              path: `tracks[${trackIdx}].nodeId`,
              message: `Track references unknown nodeId "${track.nodeId}" not present in rig "${rigDisplay}"`,
            });
            return;
          }
          if (track.property === "variant") {
            if (target.type !== "group" || target.slot !== true) {
              diagnostics.push({
                severity: "warning",
                code: "INVALID_SLOT_TARGET",
                path: `tracks[${trackIdx}]`,
                message: `Variant track targets non-slot node "${track.nodeId}" in rig "${rigDisplay}"`,
              });
            } else {
              const directChildIds = new Set(target.children.map((c) => c.id));
              track.keyframes.forEach((kf, kfIdx) => {
                if (!directChildIds.has(kf.value)) {
                  diagnostics.push({
                    severity: "warning",
                    code: "ORPHANED_VARIANT",
                    path: `tracks[${trackIdx}].keyframes[${kfIdx}].value`,
                    message: `Variant keyframe references unknown variant "${kf.value}" on swap slot "${track.nodeId}" in rig "${rigDisplay}"`,
                  });
                }
              });
            }
          }
        });

        const sampleTimes = new Set<number>([0]);
        for (const track of anim.tracks) {
          if (track.property === "variant") {
            for (const kf of track.keyframes) {
              sampleTimes.add(kf.time);
            }
          }
        }
        const seenInactiveClip = new Set<string>();
        const seenInactiveDeformer = new Set<string>();
        for (const t of sampleTimes) {
          const animEval = evaluateScene(rigResult.rig, {
            animation: anim,
            time: t,
          });
          for (const w of animEval.warnings) {
            if (w.code === "INACTIVE_CLIP_TARGET") {
              const key = `${w.nodeId}:${w.clipTargetId ?? ""}`;
              if (!seenInactiveClip.has(key)) {
                seenInactiveClip.add(key);
                diagnostics.push({
                  severity: "warning",
                  code: "INACTIVE_CLIP_TARGET",
                  path: `${w.nodeId}.clipBy`,
                  message: w.message,
                });
              }
            } else if (w.code === "INACTIVE_DEFORMER_BONE") {
              const key = `${w.nodeId}:${w.deformerBoneId ?? ""}`;
              if (!seenInactiveDeformer.has(key)) {
                seenInactiveDeformer.add(key);
                diagnostics.push({
                  severity: "warning",
                  code: "INACTIVE_DEFORMER_BONE",
                  path: `${w.nodeId}.deformer`,
                  message: w.message,
                });
              }
            }
          }
        }
      }

      anim.tracks.forEach((track, trackIdx) => {
        track.keyframes.forEach((kf, kfIdx) => {
          if (kf.time > anim.duration) {
            diagnostics.push({
              severity: "warning",
              code: "KEYFRAME_BEYOND_DURATION",
              path: `tracks[${trackIdx}].keyframes[${kfIdx}].time`,
              message: `Keyframe time ${kf.time}s exceeds animation duration ${anim.duration}s`,
            });
          }
        });
      });
    }
  }

  const errors = diagnostics.filter((d) => d.severity === "error").length;
  const warnings = diagnostics.filter((d) => d.severity === "warning").length;
  const ok = errors === 0 && (!strict || warnings === 0);

  return {
    file: file.relPath,
    kind: file.kind,
    ok,
    ...(rigDisplay !== undefined ? { rig: rigDisplay } : {}),
    errors,
    warnings,
    diagnostics,
  };
}

function formatHumanValidate(output: ValidateJsonOutput): string {
  const lines: string[] = [];
  for (const report of output.files) {
    const status = report.ok
      ? report.warnings > 0
        ? "WARN"
        : "OK"
      : "FAIL";
    lines.push(`[${status}] ${report.file} (${report.kind})`);
    for (const diag of report.diagnostics) {
      lines.push(
        `  ${diag.severity.toUpperCase()} [${diag.code}] ${diag.path}: ${diag.message}`,
      );
    }
  }

  const { filesChecked, filesValid, filesInvalid, errors, warnings } =
    output.summary;
  lines.push(
    `Checked ${filesChecked} file${filesChecked === 1 ? "" : "s"}: ${filesValid} valid, ${filesInvalid} invalid (${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"})${output.strict ? " [strict]" : ""}.`,
  );
  return `${lines.join("\n")}\n`;
}

export async function runValidateCommand(
  args: ValidateArgs,
  io: CliIo,
): Promise<ExitCode> {
  const cwd = io.cwd ?? process.cwd();
  const discovered = await discoverTargets(args.target, cwd);
  const rigCache = new Map<string, CachedRigResult>();

  const files: FileValidationReport[] = [];
  for (const file of discovered.files) {
    const report = await validateSingleFile(file, args.strict, cwd, rigCache);
    files.push(report);
  }

  const totalErrors = files.reduce((sum, f) => sum + f.errors, 0);
  const totalWarnings = files.reduce((sum, f) => sum + f.warnings, 0);
  const filesValid = files.filter((f) => f.ok).length;
  const filesInvalid = files.length - filesValid;
  const ok = totalErrors === 0 && (!args.strict || totalWarnings === 0);

  const output: ValidateJsonOutput = {
    command: "validate",
    ok,
    strict: args.strict,
    target: args.target,
    summary: {
      filesChecked: files.length,
      filesValid,
      filesInvalid,
      errors: totalErrors,
      warnings: totalWarnings,
    },
    files,
  };

  if (args.json) {
    io.stdout(`${JSON.stringify(output, null, 2)}\n`);
  } else {
    io.stdout(formatHumanValidate(output));
  }

  return ok ? EXIT_OK : EXIT_DOMAIN_ERROR;
}
