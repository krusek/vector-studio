import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { isValidEasing } from "../../core/easing";
import {
  applyAnimationPatches,
  applyPosePatches,
  applyRigPatches,
  type AnimationPatchOp,
  type PatchError,
  type PosePatchOp,
  type RigPatchOp,
} from "../../core/patch";
import {
  parseAnimationJson,
  parsePoseJson,
  parseRigJson,
} from "../../core/schema";
import { serializeDocument } from "../../core/serialize";
import { createDefaultShapeNode, type ShapeKind } from "../../core/tree";
import {
  EASING_TYPES,
  TRANSFORM_PROPERTIES,
  type AnimationProperty,
  type EasingType,
  type PartialTransform2D,
  type Point2D,
  type RigNode,
  type ShapeGeometry,
  type StrokeLinecap,
  type StrokeLinejoin,
  type Style,
  type TransformProperty,
} from "../../core/types";
import {
  parseBooleanLiteral,
  parseFiniteNumber,
  parsePositiveInteger,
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
        `Unknown transform property "${k}" in --set-transform. Expected: x, y, rotation, scaleX, scaleY, opacity, zIndex.`,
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

const SHAPE_KINDS = new Set<string>([
  "rect",
  "circle",
  "ellipse",
  "polygon",
  "line",
  "path",
]);

function parseDomainFiniteNumber(
  raw: string,
  pathStr: string,
  label: string,
): { ok: true; value: number } | { ok: false; error: PatchError } {
  const num = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(num)) {
    return {
      ok: false,
      error: {
        path: pathStr,
        message: `Invalid number "${raw}" for ${label}.`,
      },
    };
  }
  return { ok: true, value: num };
}

function parseDomainNonNegativeNumber(
  raw: string,
  pathStr: string,
  label: string,
): { ok: true; value: number } | { ok: false; error: PatchError } {
  const res = parseDomainFiniteNumber(raw, pathStr, label);
  if (!res.ok) return res;
  if (res.value < 0) {
    return {
      ok: false,
      error: {
        path: pathStr,
        message: `${label} must be >= 0 (got ${raw}).`,
      },
    };
  }
  return res;
}

function buildAddShapeRigOp(
  op: Extract<RawPatchOp, { kind: "add-shape" }>,
): { ok: true; rigOp: RigPatchOp } | { ok: false; error: PatchError } {
  if (!SHAPE_KINDS.has(op.shapeKind)) {
    return {
      ok: false,
      error: {
        path: `${op.id}.geometry.kind`,
        message: `Unknown shape kind "${op.shapeKind}" in --add-shape. Expected: rect, circle, ellipse, polygon, line, path.`,
      },
    };
  }

  const kind = op.shapeKind as ShapeKind;
  const attrs = op.attrs;
  const name = attrs.name;
  const geomKeys = Object.keys(attrs).filter((k) => k !== "name");

  let geometry: ShapeGeometry | undefined;

  if (geomKeys.length > 0) {
    switch (kind) {
      case "rect": {
        const allowed = new Set(["x", "y", "width", "height", "rx", "ry"]);
        for (const k of geomKeys) {
          if (!allowed.has(k)) {
            return {
              ok: false,
              error: {
                path: `${op.id}.geometry.${k}`,
                message: `Unknown attribute "${k}" for rect shape in --add-shape. Allowed: x, y, width, height, rx, ry, name.`,
              },
            };
          }
        }
        const rect: Extract<ShapeGeometry, { kind: "rect" }> = {
          kind: "rect",
          x: -50,
          y: -35,
          width: 100,
          height: 70,
        };
        if (attrs.x !== undefined) {
          const r = parseDomainFiniteNumber(attrs.x, `${op.id}.geometry.x`, "rect x");
          if (!r.ok) return r;
          rect.x = r.value;
        }
        if (attrs.y !== undefined) {
          const r = parseDomainFiniteNumber(attrs.y, `${op.id}.geometry.y`, "rect y");
          if (!r.ok) return r;
          rect.y = r.value;
        }
        if (attrs.width !== undefined) {
          const r = parseDomainNonNegativeNumber(
            attrs.width,
            `${op.id}.geometry.width`,
            "rect width",
          );
          if (!r.ok) return r;
          rect.width = r.value;
        }
        if (attrs.height !== undefined) {
          const r = parseDomainNonNegativeNumber(
            attrs.height,
            `${op.id}.geometry.height`,
            "rect height",
          );
          if (!r.ok) return r;
          rect.height = r.value;
        }
        if (attrs.rx !== undefined) {
          const r = parseDomainNonNegativeNumber(
            attrs.rx,
            `${op.id}.geometry.rx`,
            "rect rx",
          );
          if (!r.ok) return r;
          rect.rx = r.value;
        }
        if (attrs.ry !== undefined) {
          const r = parseDomainNonNegativeNumber(
            attrs.ry,
            `${op.id}.geometry.ry`,
            "rect ry",
          );
          if (!r.ok) return r;
          rect.ry = r.value;
        }
        geometry = rect;
        break;
      }

      case "circle": {
        const allowed = new Set(["cx", "cy", "r"]);
        for (const k of geomKeys) {
          if (!allowed.has(k)) {
            return {
              ok: false,
              error: {
                path: `${op.id}.geometry.${k}`,
                message: `Unknown attribute "${k}" for circle shape in --add-shape. Allowed: cx, cy, r, name.`,
              },
            };
          }
        }
        const circle: Extract<ShapeGeometry, { kind: "circle" }> = {
          kind: "circle",
          cx: 0,
          cy: 0,
          r: 40,
        };
        if (attrs.cx !== undefined) {
          const r = parseDomainFiniteNumber(attrs.cx, `${op.id}.geometry.cx`, "circle cx");
          if (!r.ok) return r;
          circle.cx = r.value;
        }
        if (attrs.cy !== undefined) {
          const r = parseDomainFiniteNumber(attrs.cy, `${op.id}.geometry.cy`, "circle cy");
          if (!r.ok) return r;
          circle.cy = r.value;
        }
        if (attrs.r !== undefined) {
          const r = parseDomainNonNegativeNumber(attrs.r, `${op.id}.geometry.r`, "circle r");
          if (!r.ok) return r;
          circle.r = r.value;
        }
        geometry = circle;
        break;
      }

      case "ellipse": {
        const allowed = new Set(["cx", "cy", "rx", "ry"]);
        for (const k of geomKeys) {
          if (!allowed.has(k)) {
            return {
              ok: false,
              error: {
                path: `${op.id}.geometry.${k}`,
                message: `Unknown attribute "${k}" for ellipse shape in --add-shape. Allowed: cx, cy, rx, ry, name.`,
              },
            };
          }
        }
        const ellipse: Extract<ShapeGeometry, { kind: "ellipse" }> = {
          kind: "ellipse",
          cx: 0,
          cy: 0,
          rx: 50,
          ry: 35,
        };
        if (attrs.cx !== undefined) {
          const r = parseDomainFiniteNumber(attrs.cx, `${op.id}.geometry.cx`, "ellipse cx");
          if (!r.ok) return r;
          ellipse.cx = r.value;
        }
        if (attrs.cy !== undefined) {
          const r = parseDomainFiniteNumber(attrs.cy, `${op.id}.geometry.cy`, "ellipse cy");
          if (!r.ok) return r;
          ellipse.cy = r.value;
        }
        if (attrs.rx !== undefined) {
          const r = parseDomainNonNegativeNumber(
            attrs.rx,
            `${op.id}.geometry.rx`,
            "ellipse rx",
          );
          if (!r.ok) return r;
          ellipse.rx = r.value;
        }
        if (attrs.ry !== undefined) {
          const r = parseDomainNonNegativeNumber(
            attrs.ry,
            `${op.id}.geometry.ry`,
            "ellipse ry",
          );
          if (!r.ok) return r;
          ellipse.ry = r.value;
        }
        geometry = ellipse;
        break;
      }

      case "polygon": {
        const allowed = new Set(["points"]);
        for (const k of geomKeys) {
          if (!allowed.has(k)) {
            return {
              ok: false,
              error: {
                path: `${op.id}.geometry.${k}`,
                message: `Unknown attribute "${k}" for polygon shape in --add-shape. Allowed: points, name.`,
              },
            };
          }
        }
        const tokens = attrs.points
          .trim()
          .split(/\s+/)
          .filter((s) => s.length > 0);
        const nums = tokens.map(Number);
        if (
          nums.length < 4 ||
          nums.length % 2 !== 0 ||
          nums.some((n) => !Number.isFinite(n))
        ) {
          return {
            ok: false,
            error: {
              path: `${op.id}.geometry.points`,
              message: `Invalid polygon points "${attrs.points}". Expected at least 2 space-separated x y coordinate pairs.`,
            },
          };
        }
        geometry = { kind: "polygon", points: attrs.points.trim() };
        break;
      }

      case "line": {
        const allowed = new Set(["x1", "y1", "x2", "y2"]);
        for (const k of geomKeys) {
          if (!allowed.has(k)) {
            return {
              ok: false,
              error: {
                path: `${op.id}.geometry.${k}`,
                message: `Unknown attribute "${k}" for line shape in --add-shape. Allowed: x1, y1, x2, y2, name.`,
              },
            };
          }
        }
        const line: Extract<ShapeGeometry, { kind: "line" }> = {
          kind: "line",
          x1: -50,
          y1: 0,
          x2: 50,
          y2: 0,
        };
        if (attrs.x1 !== undefined) {
          const r = parseDomainFiniteNumber(attrs.x1, `${op.id}.geometry.x1`, "line x1");
          if (!r.ok) return r;
          line.x1 = r.value;
        }
        if (attrs.y1 !== undefined) {
          const r = parseDomainFiniteNumber(attrs.y1, `${op.id}.geometry.y1`, "line y1");
          if (!r.ok) return r;
          line.y1 = r.value;
        }
        if (attrs.x2 !== undefined) {
          const r = parseDomainFiniteNumber(attrs.x2, `${op.id}.geometry.x2`, "line x2");
          if (!r.ok) return r;
          line.x2 = r.value;
        }
        if (attrs.y2 !== undefined) {
          const r = parseDomainFiniteNumber(attrs.y2, `${op.id}.geometry.y2`, "line y2");
          if (!r.ok) return r;
          line.y2 = r.value;
        }
        geometry = line;
        break;
      }

      case "path": {
        const allowed = new Set(["d"]);
        for (const k of geomKeys) {
          if (!allowed.has(k)) {
            return {
              ok: false,
              error: {
                path: `${op.id}.geometry.${k}`,
                message: `Unknown attribute "${k}" for path shape in --add-shape. Allowed: d, name.`,
              },
            };
          }
        }
        geometry = { kind: "path", d: attrs.d };
        break;
      }
    }
  }

  const shape = createDefaultShapeNode(kind, {
    id: op.id,
    name,
    geometry,
  });

  return {
    ok: true,
    rigOp: {
      kind: "add-shape",
      parentGroupId: op.parentGroupId,
      shape,
    },
  };
}

function toRigOps(ops: RawPatchOp[]): {
  rigOps: RigPatchOp[];
  domainErrors: PatchError[];
} {
  const rigOps: RigPatchOp[] = [];
  const domainErrors: PatchError[] = [];

  for (const op of ops) {
    switch (op.kind) {
      case "set-transform":
        rigOps.push({
          kind: "set-transform",
          nodeId: op.nodeId,
          patch: parseTransformPairs(op.pairs),
        });
        break;
      case "set-pivot":
        rigOps.push({
          kind: "set-pivot",
          nodeId: op.nodeId,
          pivot: parsePivotPairs(op.pairs),
          compensate: op.compensate,
        });
        break;
      case "set-style":
        rigOps.push({
          kind: "set-style",
          nodeId: op.nodeId,
          style: parseStylePairs(op.pairs),
        });
        break;
      case "set-visible":
        rigOps.push({
          kind: "set-visible",
          nodeId: op.nodeId,
          visible: op.value,
        });
        break;
      case "rename":
        rigOps.push({
          kind: "rename",
          nodeId: op.nodeId,
          newName: op.newName,
        });
        break;
      case "set-variant":
        rigOps.push({
          kind: "set-variant",
          nodeId: op.nodeId,
          variantId: op.variantId,
        });
        break;
      case "set-clip":
        rigOps.push({
          kind: "set-clip",
          nodeId: op.nodeId,
          clipBy: op.clipBy,
        });
        break;
      case "set-path":
        rigOps.push({
          kind: "set-path",
          nodeId: op.nodeId,
          d: op.d,
        });
        break;
      case "convert-to-path":
        rigOps.push({
          kind: "convert-to-path",
          nodeId: op.nodeId,
        });
        break;
      case "add-shape": {
        const built = buildAddShapeRigOp(op);
        if (!built.ok) {
          domainErrors.push(built.error);
        } else {
          rigOps.push(built.rigOp);
        }
        break;
      }
      case "delete-node":
        rigOps.push({
          kind: "delete-node",
          nodeId: op.nodeId,
        });
        break;
      case "set-rotation-limit":
        rigOps.push({
          kind: "set-rotation-limit",
          nodeId: op.nodeId,
          limit: op.limit,
        });
        break;
      case "set-translate-lock":
        rigOps.push({
          kind: "set-translate-lock",
          nodeId: op.nodeId,
          lockTranslate: op.lockTranslate,
        });
        break;
      case "add-ik":
        rigOps.push({
          kind: "add-ik",
          chain: {
            id: op.id,
            name: op.id,
            upperId: op.upperId,
            lowerId: op.lowerId,
            effectorId: op.effectorId,
            bendDirection: op.bendDirection,
            enabled: true,
          },
        });
        break;
      case "remove-ik":
        rigOps.push({
          kind: "remove-ik",
          chainId: op.chainId,
        });
        break;
      case "set-deformer":
        rigOps.push({
          kind: "set-deformer",
          nodeId: op.nodeId,
          deformer:
            op.boneIds === null
              ? null
              : {
                  type: "curve",
                  boneIds: op.boneIds,
                  ...(op.falloff !== undefined ? { falloff: op.falloff } : {}),
                },
        });
        break;
      default:
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Flag --${op.kind} is not supported on rig files.`,
        );
    }
  }

  return { rigOps, domainErrors };
}

function validatePoseOpsCompatibility(ops: RawPatchOp[]): void {
  for (const op of ops) {
    switch (op.kind) {
      case "set-transform":
        parseTransformPairs(op.pairs);
        break;
      case "set-variant":
      case "remove-node":
        break;
      case "mirror":
        if (op.time !== undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--time cannot be used with --mirror on pose files.",
          );
        }
        if (op.easing !== undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--easing cannot be used with --mirror on pose files.",
          );
        }
        break;
      case "solve-ik":
        if (op.time !== undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--time cannot be used with --solve-ik on pose files.",
          );
        }
        if (op.easing !== undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--easing cannot be used with --solve-ik on pose files.",
          );
        }
        break;
      case "move-with-pins":
        if (op.time !== undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--time cannot be used with --move-with-pins on pose files.",
          );
        }
        if (op.easing !== undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--easing cannot be used with --move-with-pins on pose files.",
          );
        }
        break;
      default:
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Flag --${op.kind} is not supported on pose files.`,
        );
    }
  }
}

function toPoseOps(
  ops: RawPatchOp[],
  referencedRig: import("../../core/types").RigDocument | null,
): PosePatchOp[] {
  return ops.map((op): PosePatchOp => {
    switch (op.kind) {
      case "set-transform":
        return {
          kind: "set-transform",
          nodeId: op.nodeId,
          patch: parseTransformPairs(op.pairs),
        };
      case "set-variant":
        return {
          kind: "set-variant",
          nodeId: op.nodeId,
          variantId: op.variantId,
        };
      case "remove-node":
        return {
          kind: "remove-node",
          nodeId: op.nodeId,
        };
      case "mirror":
        if (!referencedRig) {
          throw new Error("Referenced rig required for --mirror on pose.");
        }
        return {
          kind: "mirror",
          rig: referencedRig,
        };
      case "solve-ik":
        if (!referencedRig) {
          throw new Error("Referenced rig required for --solve-ik on pose.");
        }
        return {
          kind: "solve-ik",
          rig: referencedRig,
          chainId: op.chainId,
          target: op.target,
          ...(op.bendDirection !== undefined
            ? { bendDirection: op.bendDirection }
            : {}),
        };
      case "move-with-pins":
        if (!referencedRig) {
          throw new Error("Referenced rig required for --move-with-pins on pose.");
        }
        return {
          kind: "move-with-pins",
          rig: referencedRig,
          nodeId: op.nodeId,
          target: op.target,
          pins: op.pins,
          keepLevel: op.keepLevel,
        };
      default:
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Flag --${op.kind} is not supported on pose files.`,
        );
    }
  });
}

function validateAnimationOpsCompatibility(ops: RawPatchOp[]): void {
  for (const op of ops) {
    switch (op.kind) {
      case "set-keyframe":
      case "delete-keyframe":
      case "set-meta":
      case "set-step-hold":
      case "bake-step-hold":
      case "bake-spring":
      case "apply-pose":
        break;
      case "mirror":
        if (op.time === undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--mirror on animation files requires --time <seconds>.",
          );
        }
        break;
      case "solve-ik":
        if (op.time === undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--solve-ik on animation files requires --time <seconds>.",
          );
        }
        break;
      case "move-with-pins":
        if (op.time === undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--move-with-pins on animation files requires --time <seconds>.",
          );
        }
        break;
      default:
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Flag --${op.kind} is not supported on animation files.`,
        );
    }
  }
}

function toAnimationOps(
  ops: RawPatchOp[],
  loadedPoses: Map<string, import("../../core/types").PoseDocument>,
  referencedRig: import("../../core/types").RigDocument | null,
): AnimationPatchOp[] {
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
        if (prop !== "variant" && !TRANSFORM_KEYS.has(prop)) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid property "${prop}" in --set-keyframe. Expected: x, y, rotation, scaleX, scaleY, opacity, zIndex, variant.`,
          );
        }
        let easing: EasingType | undefined;
        if (op.pairs.easing !== undefined) {
          if (!isValidEasing(op.pairs.easing)) {
            throw new CliError(
              EXIT_USAGE_ERROR,
              `Invalid easing "${op.pairs.easing}" in --set-keyframe. Expected: ${EASING_TYPES.join(", ")}, or cubic-bezier(x1,y1,x2,y2).`,
            );
          }
          easing = op.pairs.easing;
        }
        if (prop === "variant") {
          return {
            kind: "set-keyframe",
            nodeId,
            property: "variant",
            time: parseFiniteNumber(rawTime, "--set-keyframe time"),
            value: rawValue,
            easing,
          };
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
        if (prop !== "variant" && !TRANSFORM_KEYS.has(prop)) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            `Invalid property "${prop}" in --delete-keyframe. Expected: x, y, rotation, scaleX, scaleY, opacity, zIndex, variant.`,
          );
        }
        return {
          kind: "delete-keyframe",
          nodeId,
          property: prop as AnimationProperty,
          time: parseFiniteNumber(rawTime, "--delete-keyframe time"),
        };
      }
      case "set-meta": {
        const out: {
          kind: "set-meta";
          duration?: number;
          fps?: number;
          loop?: boolean;
          stepHold?: number;
        } = { kind: "set-meta" };
        for (const [k, v] of Object.entries(op.pairs)) {
          if (k === "duration") {
            out.duration = parseFiniteNumber(v, "--set-meta duration");
          } else if (k === "fps") {
            out.fps = parseFiniteNumber(v, "--set-meta fps");
          } else if (k === "loop") {
            out.loop = parseBooleanLiteral(v, "--set-meta loop");
          } else if (k === "stepHold") {
            out.stepHold = parsePositiveInteger(v, "--set-meta stepHold");
          } else {
            throw new CliError(
              EXIT_USAGE_ERROR,
              `Unknown metadata key "${k}" in --set-meta. Expected: duration, fps, loop, stepHold.`,
            );
          }
        }
        return out;
      }
      case "set-step-hold":
        return { kind: "set-step-hold", stepHold: op.stepHold };
      case "bake-step-hold":
        return { kind: "bake-step-hold", stepHold: op.stepHold };
      case "bake-spring": {
        if (!referencedRig) {
          throw new Error(
            "Referenced rig required for --bake-spring on animation.",
          );
        }
        return {
          kind: "bake-spring",
          rig: referencedRig,
          options: {
            followerNodeId: op.followerNodeId,
            driverNodeId: op.driverNodeId,
            ...(op.stiffness !== undefined ? { stiffness: op.stiffness } : {}),
            ...(op.damping !== undefined ? { damping: op.damping } : {}),
            ...(op.amplitude !== undefined ? { amplitude: op.amplitude } : {}),
            ...(op.lag !== undefined ? { lag: op.lag } : {}),
            ...(op.sampleFps !== undefined ? { sampleFps: op.sampleFps } : {}),
            ...(op.toleranceDeg !== undefined
              ? { toleranceDeg: op.toleranceDeg }
              : {}),
          },
        };
      }
      case "apply-pose": {
        const pose = loadedPoses.get(op.posePath);
        if (!pose) {
          throw new Error(`Pose "${op.posePath}" was not loaded.`);
        }
        return {
          kind: "apply-pose",
          pose,
          poseLabel: op.posePath,
          time: op.time,
          easing: op.easing,
          rig: referencedRig ?? undefined,
        };
      }
      case "mirror": {
        if (op.time === undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--mirror on animation files requires --time <seconds>.",
          );
        }
        if (!referencedRig) {
          throw new Error("Referenced rig required for --mirror on animation.");
        }
        return {
          kind: "mirror",
          rig: referencedRig,
          time: op.time,
          easing: op.easing,
        };
      }
      case "solve-ik": {
        if (op.time === undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--solve-ik on animation files requires --time <seconds>.",
          );
        }
        if (!referencedRig) {
          throw new Error("Referenced rig required for --solve-ik on animation.");
        }
        return {
          kind: "solve-ik",
          rig: referencedRig,
          chainId: op.chainId,
          target: op.target,
          time: op.time,
          ...(op.bendDirection !== undefined
            ? { bendDirection: op.bendDirection }
            : {}),
          ...(op.easing !== undefined ? { easing: op.easing } : {}),
        };
      }
      case "move-with-pins": {
        if (op.time === undefined) {
          throw new CliError(
            EXIT_USAGE_ERROR,
            "--move-with-pins on animation files requires --time <seconds>.",
          );
        }
        if (!referencedRig) {
          throw new Error(
            "Referenced rig required for --move-with-pins on animation.",
          );
        }
        return {
          kind: "move-with-pins",
          rig: referencedRig,
          nodeId: op.nodeId,
          target: op.target,
          pins: op.pins,
          keepLevel: op.keepLevel,
          time: op.time,
          ...(op.easing !== undefined ? { easing: op.easing } : {}),
        };
      }
      default:
        throw new CliError(
          EXIT_USAGE_ERROR,
          `Flag --${op.kind} is not supported on animation files.`,
        );
    }
  });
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

async function loadReferencedRigDocument(
  clipAbsPath: string,
  rigField: string,
): Promise<
  | { ok: true; rig: import("../../core/types").RigDocument }
  | { ok: false; error: PatchError }
> {
  const resolved = resolveRigPath(clipAbsPath, rigField);
  let raw: string;
  try {
    raw = await readFile(resolved, "utf8");
  } catch {
    return {
      ok: false,
      error: {
        path: "rig",
        message: `Referenced rig not found: ${rigField} (resolved: ${resolved})`,
      },
    };
  }
  const parsed = parseRigJson(raw);
  if (!parsed.ok) {
    const detail = parsed.errors
      .map((i) => `${i.path}: ${i.message}`)
      .join("; ");
    return {
      ok: false,
      error: {
        path: "rig",
        message: `Referenced rig "${rigField}" is invalid: ${detail}`,
      },
    };
  }
  return { ok: true, rig: parsed.data };
}

async function collectRigNodeMapIfResolvable(
  clipAbsPath: string,
  rigField: string,
): Promise<Map<string, RigNode> | null> {
  const loaded = await loadReferencedRigDocument(clipAbsPath, rigField);
  return loaded.ok ? indexRigNodes(loaded.rig.root) : null;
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
  const rigConversion = kind === "rig" ? toRigOps(args.ops) : null;
  const rigOps = rigConversion?.rigOps ?? [];
  const rigDomainErrors = rigConversion?.domainErrors ?? [];
  if (kind === "pose") {
    validatePoseOpsCompatibility(args.ops);
  }
  if (kind === "animation") {
    validateAnimationOpsCompatibility(args.ops);
  }

  const raw = await readFile(absPath, "utf8");
  const warnings: Array<{ code: string; message: string }> = [];

  if (kind === "rig") {
    if (rigDomainErrors.length > 0) {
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
          errors: rigDomainErrors,
        },
        args.json,
        io,
      );
    }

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

    const needsRig = args.ops.some(
      (op) =>
        op.kind === "mirror" ||
        op.kind === "solve-ik" ||
        op.kind === "move-with-pins",
    );
    let referencedRig: import("../../core/types").RigDocument | null = null;
    if (needsRig) {
      const loadedRig = await loadReferencedRigDocument(
        absPath,
        parsed.data.rig,
      );
      if (!loadedRig.ok) {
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
            errors: [loadedRig.error],
          },
          args.json,
          io,
        );
      }
      referencedRig = loadedRig.rig;
    }

    const poseOps = toPoseOps(args.ops, referencedRig);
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

    const rigNodeMap = referencedRig
      ? indexRigNodes(referencedRig.root)
      : await collectRigNodeMapIfResolvable(absPath, res.document.rig);
    if (rigNodeMap) {
      for (const [nodeId, override] of Object.entries(res.document.nodes)) {
        const target = rigNodeMap.get(nodeId);
        if (!target) {
          warnings.push({
            code: "ORPHANED_NODE",
            message: `Pose references unknown nodeId "${nodeId}" not present in referenced rig`,
          });
          continue;
        }
        if (override.variant !== undefined) {
          if (target.type !== "group" || target.slot !== true) {
            warnings.push({
              code: "INVALID_SLOT_TARGET",
              message: `Pose sets variant "${override.variant}" on non-slot node "${nodeId}" in referenced rig`,
            });
          } else if (!target.children.some((c) => c.id === override.variant)) {
            warnings.push({
              code: "ORPHANED_VARIANT",
              message: `Pose references unknown variant "${override.variant}" on swap slot "${nodeId}" in referenced rig`,
            });
          }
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

  const needsRig = args.ops.some(
    (op) =>
      op.kind === "apply-pose" ||
      op.kind === "mirror" ||
      op.kind === "solve-ik" ||
      op.kind === "move-with-pins" ||
      op.kind === "bake-spring",
  );
  let referencedRig: import("../../core/types").RigDocument | null = null;
  if (needsRig) {
    const loadedRig = await loadReferencedRigDocument(absPath, parsed.data.rig);
    if (!loadedRig.ok) {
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
          errors: [loadedRig.error],
        },
        args.json,
        io,
      );
    }
    referencedRig = loadedRig.rig;
  }

  const loadedPoses = new Map<
    string,
    import("../../core/types").PoseDocument
  >();
  const poseLoadErrors: PatchError[] = [];
  for (const op of args.ops) {
    if (op.kind !== "apply-pose" || loadedPoses.has(op.posePath)) {
      continue;
    }
    const poseAbsPath = path.resolve(cwd, op.posePath);
    let poseRaw: string;
    try {
      poseRaw = await readFile(poseAbsPath, "utf8");
    } catch {
      poseLoadErrors.push({
        path: op.posePath,
        message: `Pose file not found or unreadable: ${op.posePath}`,
      });
      continue;
    }
    const parsedPose = parsePoseJson(poseRaw);
    if (!parsedPose.ok) {
      const detail = parsedPose.errors
        .map((i) => `${i.path}: ${i.message}`)
        .join("; ");
      poseLoadErrors.push({
        path: op.posePath,
        message: `Invalid pose file "${op.posePath}": ${detail}`,
      });
      continue;
    }
    loadedPoses.set(op.posePath, parsedPose.data);
  }

  if (poseLoadErrors.length > 0) {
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
        errors: poseLoadErrors,
      },
      args.json,
      io,
    );
  }

  const animOps = toAnimationOps(args.ops, loadedPoses, referencedRig);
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

  if (res.warnings) {
    for (const w of res.warnings) {
      warnings.push({ code: w.code, message: w.message });
    }
  }

  const rigNodeMap = referencedRig
    ? indexRigNodes(referencedRig.root)
    : await collectRigNodeMapIfResolvable(absPath, res.document.rig);
  if (rigNodeMap) {
    const seenOrphans = new Set<string>();
    const seenInvalidSlot = new Set<string>();
    const seenOrphanedVariants = new Set<string>();
    for (const track of res.document.tracks) {
      const target = rigNodeMap.get(track.nodeId);
      if (!target) {
        if (!seenOrphans.has(track.nodeId)) {
          seenOrphans.add(track.nodeId);
          warnings.push({
            code: "ORPHANED_NODE",
            message: `Animation track references unknown nodeId "${track.nodeId}" not present in referenced rig`,
          });
        }
        continue;
      }
      if (track.property === "variant") {
        if (target.type !== "group" || target.slot !== true) {
          if (!seenInvalidSlot.has(track.nodeId)) {
            seenInvalidSlot.add(track.nodeId);
            warnings.push({
              code: "INVALID_SLOT_TARGET",
              message: `Variant track targets non-slot node "${track.nodeId}" in referenced rig`,
            });
          }
        } else {
          const directChildIds = new Set(target.children.map((c) => c.id));
          for (const kf of track.keyframes) {
            const key = `${track.nodeId}:${kf.value}`;
            if (
              !directChildIds.has(kf.value) &&
              !seenOrphanedVariants.has(key)
            ) {
              seenOrphanedVariants.add(key);
              warnings.push({
                code: "ORPHANED_VARIANT",
                message: `Variant keyframe references unknown variant "${kf.value}" on swap slot "${track.nodeId}" in referenced rig`,
              });
            }
          }
        }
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
