import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  inspectAnimation,
  inspectNode,
  inspectPose,
  inspectRig,
  type AnimationInspectionSummary,
  type CompactTransform,
  type NodeInspectionDetail,
  type NodeTreeSummary,
  type PoseInspectionSummary,
  type RigInspectionSummary,
} from "../../core/inspect";
import {
  parseAnimationJson,
  parsePoseJson,
  parseRigJson,
} from "../../core/schema";
import type { InspectArgs } from "../args";
import {
  classifyDocumentFile,
  discoverCharacterFolder,
  findChildCharacterFolders,
  resolveRigPath,
  toDisplayPath,
} from "../discovery";
import {
  CliError,
  EXIT_DOMAIN_ERROR,
  EXIT_OK,
  EXIT_USAGE_ERROR,
  type CliIo,
  type ExitCode,
} from "../types";

export interface InspectCharacterJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "character";
  target: string;
  rig: RigInspectionSummary;
  poses: PoseInspectionSummary[];
  animations: AnimationInspectionSummary[];
}

export interface InspectRigJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "rig";
  target: string;
  rig: RigInspectionSummary;
}

export interface InspectNodeJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "node";
  target: string;
  rigFile: string;
  node: NodeInspectionDetail;
}

export interface InspectPoseJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "pose";
  target: string;
  pose: PoseInspectionSummary;
}

export interface InspectAnimationJsonOutput {
  command: "inspect";
  ok: true;
  targetKind: "animation";
  target: string;
  animation: AnimationInspectionSummary;
}

export interface InspectErrorJsonOutput {
  command: "inspect";
  ok: false;
  target: string;
  error: string;
}

export type InspectJsonOutput =
  | InspectCharacterJsonOutput
  | InspectRigJsonOutput
  | InspectNodeJsonOutput
  | InspectPoseJsonOutput
  | InspectAnimationJsonOutput
  | InspectErrorJsonOutput;

async function checkRigRef(
  clipAbsPath: string,
  rigField: string,
): Promise<{ rigResolved: boolean; rigError?: string }> {
  const resolved = resolveRigPath(clipAbsPath, rigField);
  let raw: string;
  try {
    raw = await readFile(resolved, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return {
      rigResolved: false,
      rigError:
        code === "ENOENT"
          ? `Referenced rig not found: ${rigField}`
          : `Failed to read referenced rig "${rigField}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const parsed = parseRigJson(raw);
  if (!parsed.ok) {
    const first = parsed.errors[0];
    return {
      rigResolved: false,
      rigError: first
        ? `Referenced rig is invalid (${first.path}: ${first.message})`
        : "Referenced rig failed schema validation",
    };
  }
  return { rigResolved: true };
}

function formatCompactTransform(t?: CompactTransform): string {
  if (!t) return "";
  const parts = Object.entries(t).map(([k, v]) =>
    k === "zIndex" ? `z=${v}` : `${k}=${v}`,
  );
  return parts.length > 0 ? ` [${parts.join(", ")}]` : "";
}

function formatTreeLines(
  node: NodeTreeSummary,
  prefix: string,
  isLast: boolean,
  isRoot: boolean,
  lines: string[],
): void {
  const connector = isRoot ? "" : isLast ? "└─ " : "├─ ";
  const kindTag =
    node.type === "group"
      ? `group(${node.childCount ?? 0})`
      : `shape:${node.shapeKind ?? "unknown"}`;
  const visTag = node.visible ? "" : " [hidden]";
  const pivotTag =
    node.pivot.x !== 0 || node.pivot.y !== 0
      ? ` pivot(${node.pivot.x},${node.pivot.y})`
      : "";
  const xfTag = formatCompactTransform(node.transform);
  const clipTag = node.clipBy !== undefined ? ` clipBy=${node.clipBy}` : "";
  const rotTag =
    node.constraints?.rotation !== undefined
      ? ` rot=[${node.constraints.rotation.min},${node.constraints.rotation.max}]`
      : "";
  const lockTag =
    node.constraints?.lockTranslate !== undefined
      ? ` lockTranslate=${node.constraints.lockTranslate}`
      : "";
  const deformerTag =
    node.deformer !== undefined
      ? ` deformer=[${node.deformer.boneIds.join(",")}]${
          node.deformer.falloff !== undefined && node.deformer.falloff !== 1
            ? ` falloff=${node.deformer.falloff}`
            : ""
        }`
      : "";
  const slotTag =
    node.slot === true
      ? node.variants && node.variants.length > 0
        ? ` [slot: active=${node.activeVariant} | variants: ${node.variants.join(", ")}]`
        : " [slot: empty]"
      : "";
  lines.push(
    `${prefix}${connector}${node.id} (${kindTag}) "${node.name}"${pivotTag}${xfTag}${rotTag}${lockTag}${deformerTag}${clipTag}${slotTag}${visTag}`,
  );

  if (node.children && node.children.length > 0) {
    const childPrefix = isRoot ? "" : prefix + (isLast ? "   " : "│  ");
    node.children.forEach((child, idx) => {
      formatTreeLines(
        child,
        childPrefix,
        idx === node.children!.length - 1,
        false,
        lines,
      );
    });
  }
}

function formatHumanRig(rig: RigInspectionSummary): string {
  const lines: string[] = [
    `Rig: ${rig.name} (${rig.file})`,
    `Canvas: ${rig.canvas.width}x${rig.canvas.height} (bg: ${rig.canvas.background})`,
    `Nodes: ${rig.stats.totalNodes} (${rig.stats.groups} groups, ${rig.stats.shapes} shapes)`,
    "",
  ];
  formatTreeLines(rig.tree, "", true, true, lines);
  if (rig.ikChains && rig.ikChains.length > 0) {
    lines.push("");
    lines.push(`IK Chains (${rig.ikChains.length}):`);
    for (const chain of rig.ikChains) {
      lines.push(
        `  - ${chain.id} "${chain.name}": ${chain.upperId} -> ${chain.lowerId} -> ${chain.effectorId} (bend=${chain.bendDirection}, enabled=${chain.enabled ?? true})`,
      );
    }
  }
  return lines.join("\n");
}

function formatHumanPose(pose: PoseInspectionSummary): string {
  const lines: string[] = [
    `Pose: ${pose.name} (${pose.file})`,
    `Rig: ${pose.rig} (${pose.rigResolved ? "resolved" : `unresolved: ${pose.rigError}`})`,
    `Overrides (${pose.nodeCount}):`,
  ];
  for (const entry of pose.nodes) {
    const parts: string[] = [];
    if (entry.variant !== undefined) {
      parts.push(`variant=${entry.variant}`);
    }
    for (const [k, v] of Object.entries(entry.overrides)) {
      parts.push(`${k}=${v}`);
    }
    const suffix = parts.length > 0 ? ` [${parts.join(", ")}]` : "";
    lines.push(`  - ${entry.nodeId}${suffix}`);
  }
  return lines.join("\n");
}

function formatHumanAnimation(anim: AnimationInspectionSummary): string {
  const stepTag =
    anim.stepHold !== undefined && anim.stepHold > 1
      ? `, on ${anim.stepHold}s (stepHold=${anim.stepHold})`
      : "";
  const lines: string[] = [
    `Animation: ${anim.name} (${anim.file})`,
    `Rig: ${anim.rig} (${anim.rigResolved ? "resolved" : `unresolved: ${anim.rigError}`})`,
    `Timing: ${anim.duration}s @ ${anim.fps}fps (loop: ${anim.loop}${stepTag})`,
    `Tracks (${anim.trackCount} across ${anim.trackedNodes.length} nodes):`,
  ];
  for (const track of anim.tracks) {
    const tRange = track.timeRange
      ? `[${track.timeRange[0]}s..${track.timeRange[1]}s]`
      : "[]";
    if (track.property === "variant") {
      const variantsList = `[${(track.variants ?? []).join(", ")}]`;
      lines.push(
        `  - ${track.nodeId}.variant: ${track.keyframeCount} kf, t=${tRange}, variants=${variantsList}`,
      );
    } else {
      const vRange = track.valueRange
        ? `[${track.valueRange[0]}..${track.valueRange[1]}]`
        : "[]";
      const easingTag =
        track.easings && track.easings.length > 0
          ? `, easings=[${track.easings.join(", ")}]`
          : "";
      lines.push(
        `  - ${track.nodeId}.${track.property}: ${track.keyframeCount} kf, t=${tRange}, v=${vRange}${easingTag}`,
      );
    }
  }
  return lines.join("\n");
}

function formatHumanNode(out: InspectNodeJsonOutput): string {
  const n = out.node;
  const zSuffix =
    n.transform.zIndex !== undefined ? `, zIndex=${n.transform.zIndex}` : "";
  const lines: string[] = [
    `Node: ${n.id} (${n.type}) "${n.name}"`,
    `Rig: ${out.rigFile}`,
    `Parent: ${n.parentId ?? "(none)"}`,
    `Visible: ${n.visible}`,
    `Pivot: (${n.pivot.x}, ${n.pivot.y})`,
    `Transform: x=${n.transform.x}, y=${n.transform.y}, rotation=${n.transform.rotation}, scaleX=${n.transform.scaleX}, scaleY=${n.transform.scaleY}, opacity=${n.transform.opacity}${zSuffix}`,
  ];
  if (n.constraints?.rotation !== undefined) {
    lines.push(
      `Constraints: rot=[${n.constraints.rotation.min},${n.constraints.rotation.max}]`,
    );
  }
  if (n.constraints?.lockTranslate !== undefined) {
    lines.push(
      `Translate lock: ${n.constraints.lockTranslate ? "locked" : "unlocked"}`,
    );
  }
  if (n.deformer !== undefined) {
    const falloffSuffix =
      n.deformer.falloff !== undefined && n.deformer.falloff !== 1
        ? ` falloff=${n.deformer.falloff}`
        : "";
    lines.push(
      `Deformer: curve deformer=[${n.deformer.boneIds.join(",")}]${falloffSuffix}`,
    );
  }
  if (n.clipBy !== undefined) {
    lines.push(`ClipBy: ${n.clipBy}`);
  }
  if (n.slot === true) {
    const slotDetail =
      n.variants && n.variants.length > 0
        ? `active: ${n.activeVariant} | variants: ${n.variants.join(", ")}`
        : "empty";
    lines.push(`Slot: true (${slotDetail})`);
  }
  if (n.type === "group") {
    lines.push(
      `Children (${n.childIds.length}): ${n.childIds.length > 0 ? n.childIds.join(", ") : "(none)"}`,
    );
  }
  if (n.style) {
    lines.push(
      `Style: fill=${n.style.fill}, stroke=${n.style.stroke}, strokeWidth=${n.style.strokeWidth}`,
    );
  }
  if (n.geometry) {
    lines.push(`Geometry: ${n.geometry.summary}`);
    if (n.geometry.raw) {
      lines.push(`Raw: ${JSON.stringify(n.geometry.raw)}`);
    }
  }
  return lines.join("\n");
}

function emitError(
  args: InspectArgs,
  io: CliIo,
  message: string,
): ExitCode {
  if (args.json) {
    const out: InspectErrorJsonOutput = {
      command: "inspect",
      ok: false,
      target: args.target,
      error: message,
    };
    io.stdout(`${JSON.stringify(out, null, 2)}\n`);
  } else {
    io.stderr(`Error: ${message}\n`);
  }
  return EXIT_DOMAIN_ERROR;
}

export async function runInspectCommand(
  args: InspectArgs,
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
    const char = await discoverCharacterFolder(absTarget, cwd);
    if (!char) {
      const childChars = await findChildCharacterFolders(absTarget, cwd);
      if (childChars.length > 0) {
        throw new CliError(
          EXIT_USAGE_ERROR,
          `"${args.target}" is not a character folder (no rig.vstudio.json). Found character folders: ${childChars.join(", ")}`,
        );
      }
      throw new CliError(
        EXIT_USAGE_ERROR,
        `No Vector Studio character folder found in directory: ${args.target}`,
      );
    }

    const rigRaw = await readFile(char.rig.absPath, "utf8");
    const rigParsed = parseRigJson(rigRaw);
    if (!rigParsed.ok) {
      const first = rigParsed.errors[0];
      return emitError(
        args,
        io,
        first
          ? `Invalid rig "${char.rig.relPath}" (${first.path}: ${first.message})`
          : `Invalid rig "${char.rig.relPath}"`,
      );
    }

    if (args.node !== undefined) {
      const detail = inspectNode(rigParsed.data, args.node, {
        fullGeometry: args.fullGeometry,
      });
      if (!detail) {
        return emitError(args, io, `Node "${args.node}" not found in rig`);
      }
      const out: InspectNodeJsonOutput = {
        command: "inspect",
        ok: true,
        targetKind: "node",
        target: args.target,
        rigFile: char.rig.relPath,
        node: detail,
      };
      if (args.json) {
        io.stdout(`${JSON.stringify(out, null, 2)}\n`);
      } else {
        io.stdout(`${formatHumanNode(out)}\n`);
      }
      return EXIT_OK;
    }

    const rigSummary = inspectRig(rigParsed.data, char.rig.relPath, {
      fullGeometry: args.fullGeometry,
    });

    const poses: PoseInspectionSummary[] = [];
    for (const poseFile of char.poses) {
      const raw = await readFile(poseFile.absPath, "utf8");
      const parsed = parsePoseJson(raw);
      if (!parsed.ok) {
        const first = parsed.errors[0];
        return emitError(
          args,
          io,
          first
            ? `Invalid pose "${poseFile.relPath}" (${first.path}: ${first.message})`
            : `Invalid pose "${poseFile.relPath}"`,
        );
      }
      const rigStatus = await checkRigRef(poseFile.absPath, parsed.data.rig);
      poses.push(inspectPose(parsed.data, poseFile.relPath, rigStatus));
    }

    const animations: AnimationInspectionSummary[] = [];
    for (const animFile of char.animations) {
      const raw = await readFile(animFile.absPath, "utf8");
      const parsed = parseAnimationJson(raw);
      if (!parsed.ok) {
        const first = parsed.errors[0];
        return emitError(
          args,
          io,
          first
            ? `Invalid animation "${animFile.relPath}" (${first.path}: ${first.message})`
            : `Invalid animation "${animFile.relPath}"`,
        );
      }
      const rigStatus = await checkRigRef(animFile.absPath, parsed.data.rig);
      animations.push(inspectAnimation(parsed.data, animFile.relPath, rigStatus));
    }

    const out: InspectCharacterJsonOutput = {
      command: "inspect",
      ok: true,
      targetKind: "character",
      target: args.target,
      rig: rigSummary,
      poses,
      animations,
    };

    if (args.json) {
      io.stdout(`${JSON.stringify(out, null, 2)}\n`);
    } else {
      const sections: string[] = [formatHumanRig(rigSummary)];
      if (poses.length > 0) {
        sections.push(
          `\nPoses (${poses.length}):\n${poses.map((p) => `  - ${p.name} (${p.file}, ${p.nodeCount} overrides)`).join("\n")}`,
        );
      }
      if (animations.length > 0) {
        sections.push(
          `\nAnimations (${animations.length}):\n${animations.map((a) => `  - ${a.name} (${a.file}, ${a.duration}s @ ${a.fps}fps, ${a.trackCount} tracks)`).join("\n")}`,
        );
      }
      io.stdout(`${sections.join("\n")}\n`);
    }
    return EXIT_OK;
  }

  if (!targetStat.isFile()) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Target is neither a file nor a directory: ${args.target}`,
    );
  }

  const kind = await classifyDocumentFile(absTarget);
  if (!kind) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `Unrecognized Vector Studio file: ${args.target}`,
    );
  }

  const displayFile = toDisplayPath(absTarget, cwd);

  if ((kind === "pose" || kind === "animation") && (args.node !== undefined || args.fullGeometry)) {
    throw new CliError(
      EXIT_USAGE_ERROR,
      `--node and --full-geometry are only supported on rig or character targets (got ${kind} file "${args.target}").`,
    );
  }

  const raw = await readFile(absTarget, "utf8");

  if (kind === "rig") {
    const parsed = parseRigJson(raw);
    if (!parsed.ok) {
      const first = parsed.errors[0];
      return emitError(
        args,
        io,
        first
          ? `Invalid rig "${displayFile}" (${first.path}: ${first.message})`
          : `Invalid rig "${displayFile}"`,
      );
    }

    if (args.node !== undefined) {
      const detail = inspectNode(parsed.data, args.node, {
        fullGeometry: args.fullGeometry,
      });
      if (!detail) {
        return emitError(args, io, `Node "${args.node}" not found in rig`);
      }
      const out: InspectNodeJsonOutput = {
        command: "inspect",
        ok: true,
        targetKind: "node",
        target: args.target,
        rigFile: displayFile,
        node: detail,
      };
      if (args.json) {
        io.stdout(`${JSON.stringify(out, null, 2)}\n`);
      } else {
        io.stdout(`${formatHumanNode(out)}\n`);
      }
      return EXIT_OK;
    }

    const rigSummary = inspectRig(parsed.data, displayFile, {
      fullGeometry: args.fullGeometry,
    });
    const out: InspectRigJsonOutput = {
      command: "inspect",
      ok: true,
      targetKind: "rig",
      target: args.target,
      rig: rigSummary,
    };
    if (args.json) {
      io.stdout(`${JSON.stringify(out, null, 2)}\n`);
    } else {
      io.stdout(`${formatHumanRig(rigSummary)}\n`);
    }
    return EXIT_OK;
  }

  if (kind === "pose") {
    const parsed = parsePoseJson(raw);
    if (!parsed.ok) {
      const first = parsed.errors[0];
      return emitError(
        args,
        io,
        first
          ? `Invalid pose "${displayFile}" (${first.path}: ${first.message})`
          : `Invalid pose "${displayFile}"`,
      );
    }
    const rigStatus = await checkRigRef(absTarget, parsed.data.rig);
    const poseSummary = inspectPose(parsed.data, displayFile, rigStatus);
    const out: InspectPoseJsonOutput = {
      command: "inspect",
      ok: true,
      targetKind: "pose",
      target: args.target,
      pose: poseSummary,
    };
    if (args.json) {
      io.stdout(`${JSON.stringify(out, null, 2)}\n`);
    } else {
      io.stdout(`${formatHumanPose(poseSummary)}\n`);
    }
    return EXIT_OK;
  }

  const parsed = parseAnimationJson(raw);
  if (!parsed.ok) {
    const first = parsed.errors[0];
    return emitError(
      args,
      io,
      first
        ? `Invalid animation "${displayFile}" (${first.path}: ${first.message})`
        : `Invalid animation "${displayFile}"`,
    );
  }
  const rigStatus = await checkRigRef(absTarget, parsed.data.rig);
  const animSummary = inspectAnimation(parsed.data, displayFile, rigStatus);
  const out: InspectAnimationJsonOutput = {
    command: "inspect",
    ok: true,
    targetKind: "animation",
    target: args.target,
    animation: animSummary,
  };
  if (args.json) {
    io.stdout(`${JSON.stringify(out, null, 2)}\n`);
  } else {
    io.stdout(`${formatHumanAnimation(animSummary)}\n`);
  }
  return EXIT_OK;
}
