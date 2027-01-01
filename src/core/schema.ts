import { z } from "zod";
import { isValidEasing } from "./easing";
import { parseSvgPath } from "./path";
import type {
  AnimationDocument,
  EasingType,
  GroupNode,
  PoseDocument,
  RigDocument,
  RigNode,
  ShapeNode,
  ValidationIssue,
  ValidationResult,
} from "./types";

const finiteNumber = z.number().finite();

export const Point2DSchema = z
  .object({
    x: finiteNumber,
    y: finiteNumber,
  })
  .passthrough();

export const Transform2DSchema = z
  .object({
    x: finiteNumber.default(0),
    y: finiteNumber.default(0),
    rotation: finiteNumber.default(0),
    scaleX: finiteNumber.default(1),
    scaleY: finiteNumber.default(1),
    opacity: finiteNumber.min(0).max(1).default(1),
    zIndex: finiteNumber.optional(),
  })
  .passthrough();

export const PartialTransform2DSchema = z
  .object({
    x: finiteNumber.optional(),
    y: finiteNumber.optional(),
    rotation: finiteNumber.optional(),
    scaleX: finiteNumber.optional(),
    scaleY: finiteNumber.optional(),
    opacity: finiteNumber.min(0).max(1).optional(),
    zIndex: finiteNumber.optional(),
  })
  .passthrough();

export const StyleSchema = z
  .object({
    fill: z.string().default("none"),
    stroke: z.string().default("none"),
    strokeWidth: finiteNumber.min(0).default(0),
    strokeLinecap: z.enum(["butt", "round", "square"]).optional(),
    strokeLinejoin: z.enum(["miter", "round", "bevel"]).optional(),
  })
  .passthrough();

export const ShapeGeometrySchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("path"),
      d: z.string().min(1),
    })
    .passthrough(),
  z
    .object({
      kind: z.literal("rect"),
      x: finiteNumber,
      y: finiteNumber,
      width: finiteNumber.min(0),
      height: finiteNumber.min(0),
      rx: finiteNumber.min(0).optional(),
      ry: finiteNumber.min(0).optional(),
    })
    .passthrough(),
  z
    .object({
      kind: z.literal("circle"),
      cx: finiteNumber,
      cy: finiteNumber,
      r: finiteNumber.min(0),
    })
    .passthrough(),
  z
    .object({
      kind: z.literal("ellipse"),
      cx: finiteNumber,
      cy: finiteNumber,
      rx: finiteNumber.min(0),
      ry: finiteNumber.min(0),
    })
    .passthrough(),
  z
    .object({
      kind: z.literal("polygon"),
      points: z.string().min(1),
    })
    .passthrough(),
  z
    .object({
      kind: z.literal("line"),
      x1: finiteNumber,
      y1: finiteNumber,
      x2: finiteNumber,
      y2: finiteNumber,
    })
    .passthrough(),
]);

const BaseNodeFields = {
  id: z.string().min(1, "Node id must be a non-empty string"),
  name: z.string().min(1, "Node name must be a non-empty string"),
  visible: z.boolean().default(true),
  pivot: Point2DSchema.default({ x: 0, y: 0 }),
  transform: Transform2DSchema.default({
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
  }),
  clipBy: z.string().min(1, "clipBy must be a non-empty node id").optional(),
};

export const RotationConstraintSchema = z
  .object({
    min: finiteNumber,
    max: finiteNumber,
  })
  .passthrough();

export const NodeConstraintsSchema = z
  .object({
    rotation: RotationConstraintSchema.optional(),
    lockTranslate: z.any().optional(),
  })
  .passthrough();

export const IkBendDirectionSchema = z.union([z.literal(1), z.literal(-1)]);

export const IkChainSchema = z
  .object({
    id: z.string().min(1, "IK chain id must be a non-empty string"),
    name: z.string().min(1, "IK chain name must be a non-empty string"),
    upperId: z.string().min(1, "IK chain upperId must be a non-empty string"),
    lowerId: z.string().min(1, "IK chain lowerId must be a non-empty string"),
    effectorId: z.string().min(1, "IK chain effectorId must be a non-empty string"),
    bendDirection: IkBendDirectionSchema,
    enabled: z.boolean().optional(),
  })
  .passthrough();

export const CurveDeformerSchema = z
  .object({
    type: z.literal("curve"),
    boneIds: z.array(z.string().min(1)),
    falloff: finiteNumber.optional(),
  })
  .passthrough();

export const ShapeNodeSchema = z
  .object({
    ...BaseNodeFields,
    type: z.literal("shape"),
    geometry: ShapeGeometrySchema,
    style: StyleSchema.default({ fill: "none", stroke: "none", strokeWidth: 0 }),
    deformer: CurveDeformerSchema.optional(),
  })
  .passthrough();

export const RigNodeSchema: z.ZodType<RigNode, z.ZodTypeDef, unknown> = z.lazy(
  () => z.union([GroupNodeSchema, ShapeNodeSchema]),
);

export const GroupNodeSchema: z.ZodType<GroupNode, z.ZodTypeDef, unknown> =
  z.lazy(() =>
    z
      .object({
        ...BaseNodeFields,
        type: z.literal("group"),
        children: z.array(RigNodeSchema),
        slot: z.boolean().optional(),
        activeVariant: z
          .string()
          .min(1, "activeVariant must be a non-empty string")
          .optional(),
        constraints: NodeConstraintsSchema.optional(),
      })
      .passthrough(),
  );

export const CanvasConfigSchema = z
  .object({
    width: finiteNumber.positive("Canvas width must be positive"),
    height: finiteNumber.positive("Canvas height must be positive"),
    background: z.string().default("transparent"),
  })
  .passthrough();

export const RigDocumentSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    type: z.literal("rig"),
    name: z.string().min(1),
    canvas: CanvasConfigSchema,
    root: GroupNodeSchema,
    ikChains: z.array(IkChainSchema).optional(),
  })
  .passthrough()
  .superRefine((doc, ctx) => {
    const seen = new Map<string, (string | number)[]>();
    const nodeById = new Map<string, RigNode>();
    const parentById = new Map<string, string | null>();
    const ancestorsById = new Map<string, Set<string>>();
    const clippedEntries: Array<{ node: RigNode; path: (string | number)[] }> =
      [];
    const deformedEntries: Array<{ node: ShapeNode; path: (string | number)[] }> =
      [];

    const walk = (
      node: RigNode,
      path: (string | number)[],
      parentId: string | null,
      ancestors: Set<string>,
    ) => {
      const existing = seen.get(node.id);
      if (existing) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "id"],
          message: `Duplicate node id "${node.id}" (already defined at ${formatJsonPath(existing)})`,
        });
      } else {
        seen.set(node.id, path);
        nodeById.set(node.id, node);
        parentById.set(node.id, parentId);
        ancestorsById.set(node.id, new Set(ancestors));
      }

      if (node.clipBy !== undefined) {
        clippedEntries.push({ node, path });
      }

      if (node.type === "shape" && node.deformer !== undefined) {
        deformedEntries.push({ node, path });
      }

      if (node.type === "group") {
        if (node.constraints?.rotation !== undefined) {
          const { min, max } = node.constraints.rotation;
          if (min > max) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [...path, "constraints", "rotation"],
              message: `[INVALID_ROTATION_LIMIT] Rotation constraint on group "${node.id}" has min (${min}) > max (${max}).`,
            });
          }
        }

        if (
          node.constraints?.lockTranslate !== undefined &&
          typeof node.constraints.lockTranslate !== "boolean"
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...path, "constraints", "lockTranslate"],
            message: `[INVALID_TRANSLATE_LOCK] constraints.lockTranslate must be a boolean on group "${node.id}".`,
          });
        }

        if (node.activeVariant !== undefined && node.slot !== true) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...path, "activeVariant"],
            message: `activeVariant cannot be set on non-slot group "${node.id}" (set "slot": true to enable swap slot)`,
          });
        } else if (node.slot === true && node.activeVariant !== undefined) {
          const directChildIds = new Set(node.children.map((c) => c.id));
          if (!directChildIds.has(node.activeVariant)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [...path, "activeVariant"],
              message: `activeVariant "${node.activeVariant}" on swap slot "${node.id}" does not match any direct child id`,
            });
          }
        }

        const nextAncestors = new Set(ancestors);
        nextAncestors.add(node.id);
        node.children.forEach((child, index) => {
          walk(child, [...path, "children", index], node.id, nextAncestors);
        });
      }
    };

    walk(doc.root, ["root"], null, new Set<string>());

    for (const { node, path } of clippedEntries) {
      const targetId = node.clipBy!;
      if (targetId === node.id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "clipBy"],
          message: `[CLIP_CYCLE] Node "${node.id}" cannot clip itself (clipBy "${targetId}").`,
        });
        continue;
      }

      const target = nodeById.get(targetId);
      if (!target) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "clipBy"],
          message: `[INVALID_CLIP_TARGET] clipBy "${targetId}" on node "${node.id}" does not match any node in rig.`,
        });
        continue;
      }

      if (target.type !== "shape") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "clipBy"],
          message: `[INVALID_CLIP_TARGET] clipBy "${targetId}" on node "${node.id}" must reference a shape node (got "${target.type}").`,
        });
        continue;
      }

      if (ancestorsById.get(targetId)?.has(node.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "clipBy"],
          message: `[CLIP_CYCLE] clipBy "${targetId}" on node "${node.id}" creates a clipping cycle because "${targetId}" is a descendant of "${node.id}".`,
        });
      }
    }

    // Validate curve deformers
    for (const { node, path } of deformedEntries) {
      const deformer = node.deformer!;
      if (node.geometry.kind !== "path") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "deformer"],
          message: `[INVALID_DEFORMER_TARGET] Deformer on shape "${node.id}" is only supported on "path" shapes (got "${node.geometry.kind}").`,
        });
      } else {
        const parsed = parseSvgPath(node.geometry.d);
        if (!parsed.ok) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...path, "geometry", "d"],
            message: `[INVALID_PATH_DATA] Deformed path shape "${node.id}" has invalid SVG path data: ${parsed.error}`,
          });
        }
      }

      if (
        deformer.falloff !== undefined &&
        (!Number.isFinite(deformer.falloff) || deformer.falloff <= 0)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "deformer", "falloff"],
          message: `[INVALID_DEFORMER_FALLOFF] Deformer falloff on shape "${node.id}" must be a positive finite number (got ${deformer.falloff}).`,
        });
      }

      if (deformer.boneIds.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "deformer", "boneIds"],
          message: `[INVALID_DEFORMER_BONE] Deformer on shape "${node.id}" requires at least 2 boneIds (got ${deformer.boneIds.length}).`,
        });
      }

      const seenBones = new Set<string>();
      deformer.boneIds.forEach((boneId, idx) => {
        if (seenBones.has(boneId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...path, "deformer", "boneIds", idx],
            message: `[INVALID_DEFORMER_BONE] Deformer on shape "${node.id}" contains duplicate boneId "${boneId}".`,
          });
          return;
        }
        seenBones.add(boneId);

        const boneNode = nodeById.get(boneId);
        if (!boneNode) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...path, "deformer", "boneIds", idx],
            message: `[INVALID_DEFORMER_BONE] Deformer boneId "${boneId}" on shape "${node.id}" does not match any node in rig.`,
          });
        } else if (boneNode.type !== "group") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...path, "deformer", "boneIds", idx],
            message: `[INVALID_DEFORMER_BONE] Deformer boneId "${boneId}" on shape "${node.id}" must reference a group node (got "${boneNode.type}").`,
          });
        }
      });
    }

    // Validate 2-bone IK chains
    if (doc.ikChains !== undefined) {
      const seenChainIds = new Set<string>();
      doc.ikChains.forEach((chain, index) => {
        if (seenChainIds.has(chain.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["ikChains", index, "id"],
            message: `[DUPLICATE_IK_CHAIN_ID] Duplicate IK chain id "${chain.id}".`,
          });
        } else {
          seenChainIds.add(chain.id);
        }

        const { upperId, lowerId, effectorId } = chain;
        if (
          upperId === lowerId ||
          lowerId === effectorId ||
          upperId === effectorId
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["ikChains", index],
            message: `[INVALID_IK_CHAIN] IK chain "${chain.id}" must reference 3 distinct group nodes (got upperId="${upperId}", lowerId="${lowerId}", effectorId="${effectorId}").`,
          });
          return;
        }

        const upper = nodeById.get(upperId);
        const lower = nodeById.get(lowerId);
        const effector = nodeById.get(effectorId);

        if (!upper || upper.type !== "group") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["ikChains", index, "upperId"],
            message: `[INVALID_IK_CHAIN] IK chain "${chain.id}" upperId "${upperId}" must reference an existing group node.`,
          });
        }
        if (!lower || lower.type !== "group") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["ikChains", index, "lowerId"],
            message: `[INVALID_IK_CHAIN] IK chain "${chain.id}" lowerId "${lowerId}" must reference an existing group node.`,
          });
        }
        if (!effector || effector.type !== "group") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["ikChains", index, "effectorId"],
            message: `[INVALID_IK_CHAIN] IK chain "${chain.id}" effectorId "${effectorId}" must reference an existing group node.`,
          });
        }

        if (
          upper?.type === "group" &&
          lower?.type === "group" &&
          parentById.get(lowerId) !== upperId
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["ikChains", index, "lowerId"],
            message: `[INVALID_IK_CHAIN] IK chain "${chain.id}" lowerId "${lowerId}" must be a direct child of upperId "${upperId}".`,
          });
        }
        if (
          lower?.type === "group" &&
          effector?.type === "group" &&
          parentById.get(effectorId) !== lowerId
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["ikChains", index, "effectorId"],
            message: `[INVALID_IK_CHAIN] IK chain "${chain.id}" effectorId "${effectorId}" must be a direct child of lowerId "${lowerId}".`,
          });
        }
      });
    }
  });

export const PoseNodeOverrideSchema = PartialTransform2DSchema.extend({
  variant: z.string().min(1, "variant must be a non-empty string").optional(),
}).passthrough();

export const PoseDocumentSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    type: z.literal("pose"),
    name: z.string().min(1),
    rig: z.string().min(1),
    nodes: z.record(z.string().min(1), PoseNodeOverrideSchema),
  })
  .passthrough();

export const EasingTypeSchema: z.ZodType<EasingType> = z
  .string()
  .superRefine((value, ctx) => {
    if (!isValidEasing(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `[INVALID_EASING] Invalid easing "${value}". Expected one of linear, easeIn, easeOut, easeInOut, step, or cubic-bezier(x1,y1,x2,y2) with x1,x2 in [0, 1] and y1,y2 in [-2, 3].`,
      });
    }
  }) as unknown as z.ZodType<EasingType>;

export const TransformPropertySchema = z.enum([
  "x",
  "y",
  "rotation",
  "scaleX",
  "scaleY",
  "opacity",
  "zIndex",
]);

export const AnimationPropertySchema = z.enum([
  "x",
  "y",
  "rotation",
  "scaleX",
  "scaleY",
  "opacity",
  "zIndex",
  "variant",
]);

export const NumericKeyframeSchema = z
  .object({
    time: finiteNumber.min(0, "Keyframe time must be >= 0"),
    value: finiteNumber,
    easing: EasingTypeSchema.optional(),
  })
  .passthrough();

export const KeyframeSchema = NumericKeyframeSchema;

export const VariantKeyframeSchema = z
  .object({
    time: finiteNumber.min(0, "Keyframe time must be >= 0"),
    value: z.string().min(1, "Variant keyframe value must be a non-empty string"),
    easing: EasingTypeSchema.optional(),
  })
  .passthrough();

const makeNumericTrackSchema = <
  P extends "x" | "y" | "rotation" | "scaleX" | "scaleY" | "opacity" | "zIndex",
>(
  prop: P,
) =>
  z
    .object({
      nodeId: z.string().min(1),
      property: z.literal(prop),
      keyframes: z.array(NumericKeyframeSchema),
    })
    .passthrough();

export const VariantAnimationTrackSchema = z
  .object({
    nodeId: z.string().min(1),
    property: z.literal("variant"),
    keyframes: z.array(VariantKeyframeSchema),
  })
  .passthrough();

export const AnimationTrackSchema = z.discriminatedUnion("property", [
  makeNumericTrackSchema("x"),
  makeNumericTrackSchema("y"),
  makeNumericTrackSchema("rotation"),
  makeNumericTrackSchema("scaleX"),
  makeNumericTrackSchema("scaleY"),
  makeNumericTrackSchema("opacity"),
  makeNumericTrackSchema("zIndex"),
  VariantAnimationTrackSchema,
]);

export const AnimationDocumentSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    type: z.literal("animation"),
    name: z.string().min(1),
    rig: z.string().min(1),
    duration: finiteNumber.positive("Animation duration must be positive"),
    fps: finiteNumber.positive("Animation fps must be positive"),
    loop: z.boolean(),
    stepHold: z.any().optional(),
    tracks: z.array(AnimationTrackSchema),
  })
  .passthrough()
  .superRefine((doc, ctx) => {
    if (doc.stepHold !== undefined) {
      if (
        typeof doc.stepHold !== "number" ||
        !Number.isFinite(doc.stepHold) ||
        !Number.isInteger(doc.stepHold) ||
        doc.stepHold < 1
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["stepHold"],
          message: `[INVALID_STEP_HOLD] Animation stepHold must be a finite integer >= 1 (received ${JSON.stringify(doc.stepHold)}).`,
        });
      }
    }
  });

export function formatJsonPath(path: (string | number)[]): string {
  if (path.length === 0) {
    return "(root)";
  }
  return path.reduce<string>((acc, segment) => {
    if (typeof segment === "number") {
      return `${acc}[${segment}]`;
    }
    return acc.length === 0 ? segment : `${acc}.${segment}`;
  }, "");
}

export function formatZodErrors(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: formatJsonPath(issue.path),
    message: issue.message,
  }));
}

function validateWithSchema<T>(
  schema: z.ZodType<T>,
  input: unknown,
): ValidationResult<T> {
  const result = schema.safeParse(input);
  if (result.success) {
    return { ok: true, data: result.data };
  }
  return { ok: false, errors: formatZodErrors(result.error) };
}

function parseJsonAndValidate<T>(
  schema: z.ZodType<T>,
  rawJson: string,
): ValidationResult<T> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid JSON syntax";
    return {
      ok: false,
      errors: [{ path: "(json)", message: `Failed to parse JSON: ${message}` }],
    };
  }
  return validateWithSchema(schema, parsed);
}

export function validateRig(input: unknown): ValidationResult<RigDocument> {
  return validateWithSchema(RigDocumentSchema as z.ZodType<RigDocument>, input);
}

export function validatePose(input: unknown): ValidationResult<PoseDocument> {
  return validateWithSchema(
    PoseDocumentSchema as z.ZodType<PoseDocument>,
    input,
  );
}

export function validateAnimation(
  input: unknown,
): ValidationResult<AnimationDocument> {
  return validateWithSchema(
    AnimationDocumentSchema as z.ZodType<AnimationDocument>,
    input,
  );
}

export function parseRigJson(rawJson: string): ValidationResult<RigDocument> {
  return parseJsonAndValidate(
    RigDocumentSchema as z.ZodType<RigDocument>,
    rawJson,
  );
}

export function parsePoseJson(rawJson: string): ValidationResult<PoseDocument> {
  return parseJsonAndValidate(
    PoseDocumentSchema as z.ZodType<PoseDocument>,
    rawJson,
  );
}

export function parseAnimationJson(
  rawJson: string,
): ValidationResult<AnimationDocument> {
  return parseJsonAndValidate(
    AnimationDocumentSchema as z.ZodType<AnimationDocument>,
    rawJson,
  );
}
