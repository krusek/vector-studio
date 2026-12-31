# Implementation Plan: Inverse Kinematics (IK), Constraints & Deformers

**Branch**: `007-ik-constraints-deformers` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

## Summary

Add optional per-joint rotation limits (`GroupNode.constraints.rotation`), 2-bone analytical Inverse Kinematics (`RigDocument.ikChains` + pure law-of-cosines solver in `src/core/ik.ts` writing clean FK `rotation` overrides/keyframes), and Linear Blend Skinning (LBS) curve/bone deformers (`ShapeNode.deformer` on `path` shapes + pure `src/core/deformer.ts` populating `EvaluatedNode.deformedPathD`) across the core scene engine, SVG/PNG/contact-sheet/onion-skin renderers, `vstudio` CLI (`validate`, `inspect`, `patch`, `render`), visual web editor (`B` Show Bones & IK overlay, live IK Target handle dragging in Pose/Animation modes, Rig-mode Inspector controls), and both bundled characters (**Pip the Bot** and **MonkeySee**)—100% backward-compatible with `schemaVersion: "1.0"` and introducing **zero** new runtime dependencies.

## Technical Context

**Language/Version**: TypeScript 5.7.2 (strict mode, ES modules), Node.js 22+, React 19.0.0

**Primary Dependencies**: `zod` ^3.24.1 (schema validation), `react` / `react-dom` ^19.0.0, `lucide-react` ^0.469.0, `@resvg/resvg-js` ^2.6.2 (CLI PNG rasterization). **Zero new runtime or dev dependencies.**

**Storage**: Local JSON project files on disk (`rig.vstudio.json`, `*.pose.json`, `*.anim.json`) with deterministic 2-space formatting and atomic writes.

**Testing**: Vitest 2.1.8 (`npm test` / `vitest run`) for pure core unit tests and end-to-end CLI integration tests; `npm run typecheck` (`tsc --noEmit`) and `npm run build` (Vite web + CLI bundles).

**Target Platform**: Browser (Vite React web editor) + Node.js CLI (`vstudio` via `bin/vstudio.mjs` / `dist/cli/index.js`).

**Project Type**: Single TypeScript workspace with shared UI-independent `src/core/` engine, `src/cli/` Node CLI, `src/editor/` React web editor, and `characters/` sample rigs.

**Performance Goals**:
- Analytical 2-bone IK solve: `< 0.05 ms` per chain per pointer move (smooth 60+ fps interactive dragging).
- Curve deformer LBS evaluation: `< 0.5 ms` per deformed path per frame; zero overhead on rigs without deformers (rest-pose matrices computed lazily only when an active deformed path is present).

**Constraints**:
- 100% backward compatibility with `schemaVersion: "1.0"`; all new rig fields (`constraints`, `ikChains`, `deformer`) are optional, and `PoseDocument` / `AnimationDocument` schemas remain completely unchanged.
- Pure, deterministic, UI-independent math in `src/core/` so Canvas, SVG export, contact sheets, onion-skin ghosts, and CLI `vstudio` share identical behavior.
- No `NaN` or thrown exceptions on degenerate inputs (zero-length bones, target-on-pivot, singular matrices, inactive swap-slot bones).

**Scale/Scope**: 2 new core modules (`src/core/ik.ts`, `src/core/deformer.ts`), targeted extensions across 7 existing `src/core/` modules, 5 `src/cli/` modules, 5 `src/editor/` + `src/App.tsx` modules, 2 bundled character rigs, and comprehensive unit + CLI integration test suites.

## Constitution Check

*GATE: Checked against Vector Studio Constitution v1.1.0 (Ratified 2026-12-30).*

| Principle | Compliance | Notes |
| --- | --- | --- |
| **I. Agent-Native, Modular File-Based Source of Truth** | PASS | `constraints.rotation`, `ikChains`, and `deformer` are clean, human- and LLM-readable JSON properties on `rig.vstudio.json` targeting semantic node IDs. IK solving writes standard FK `rotation` overrides/keyframes into `.pose.json` / `.anim.json`—no opaque binary blobs or baked matrices. Full `vstudio` CLI parity (`validate`, `inspect`, `patch`, `render`). |
| **II. Round-Trip Safety** | PASS | All new schemas use `.passthrough()` and optional fields. Dragging IK targets in Pose/Animation modes or running `vstudio patch --solve-ik` writes exclusively to `.pose.json` or `.anim.json` and never touches `rig.vstudio.json`. `vstudio patch --set-transform` / `--set-keyframe` preserve raw authored values on disk while `evaluateScene()` clamps deterministically at evaluation time. |
| **III. Hierarchical Groups & Pivots as First-Class Primitives** | PASS | 2-bone IK chains directly leverage parent→child→grandchild `GroupNode` hierarchies (`upperId → lowerId → effectorId`) and explicit local `pivot` coordinates. Curve deformers skin paths directly against `GroupNode` world pivot chains. |
| **IV. Character & Mascot North Star** | PASS | Directly fulfills the Constitution's explicit north star for expressive 2D characters and inverse kinematics; both bundled characters (**Pip the Bot** and **MonkeySee**) gain `left_arm_ik` / `right_arm_ik` chains and natural elbow limits. |
| **V. Lean, Incremental Slices (YAGNI)** | PASS | Analytical 2-bone IK (no FABRIK/CCD/pole vectors), lightweight Bezier-anchor LBS curve deformers (no triangle mesh cages), FK-backed pose/animation storage (no new IK track type), and zero new runtime dependencies. |
| **VI. Deterministic Evaluation & Testability** | PASS | All IK trigonometry (`src/core/ik.ts`), LBS path deformation (`src/core/deformer.ts`), rotation clamping (`src/core/evaluate.ts`), and schema validation (`src/core/schema.ts`) live in pure, UI-independent modules with automated unit & CLI integration tests. |
| **Technical Constraints & Schema Stability** | PASS | Keeps `schemaVersion: "1.0"` 100% backward-compatible; SVG export (`exportFrameToSvg`), contact sheets, and onion-skin ghosts emit standard SVG `<path d="...">` using `deformedPathD`. |

**Gate Result**: PASS (zero violations; Complexity Tracking table not required).

## Project Structure

### Documentation (this feature)

```text
specs/007-ik-constraints-deformers/
├── spec.md                    # Feature specification & clarifications
├── plan.md                    # This file (/speckit-plan output)
├── data-model.md              # TypeScript + Zod contracts, diagnostics, CLI & character schemas
├── checklists/
│   └── requirements.md        # Comprehensive FR-001–FR-012 & Constitution verification checklist
└── tasks.md                   # Execution task breakdown (/speckit-tasks output)
```

### Source Code (repository root)

Exact files to **create** or **update**:

```text
src/
├── App.tsx                                  # UPDATE: bind `B` shortcut (guarded) to toggle Show Bones & IK
├── core/
│   ├── ik.ts                                # CREATE: pure 2-bone analytical IK solver (solveTwoBoneIk, getIkChainRestLengths, clampRotationToConstraint)
│   ├── deformer.ts                          # CREATE: pure curve/bone LBS deformer (deformPathByBones, projectPointOntoPolyline)
│   ├── types.ts                             # UPDATE: RotationConstraint, NodeConstraints, IkBendDirection, IkChain, CurveDeformer, EvaluatedNode.deformedPathD, EvaluationWarningCode ("INACTIVE_DEFORMER_BONE")
│   ├── schema.ts                            # UPDATE: Zod schemas + RigDocumentSchema.superRefine checks for constraints.rotation, ikChains, deformer, and path.d on deformed shapes
│   ├── evaluate.ts                          # UPDATE: clamp GroupNode rotation to constraints.rotation in walk(); lazy rest-pose pass computing EvaluatedNode.deformedPathD & INACTIVE_DEFORMER_BONE warning
│   ├── svgExport.ts                         # UPDATE: render evaluated.deformedPathD ?? g.d in renderShapeElement() and renderClipGeometryElement()
│   ├── tree.ts                              # UPDATE: sanitizeDeformerReferences(), sanitizeIkChains(), setNodeRotationConstraint(), setShapeDeformer(), addIkChain(), removeIkChain(), toggleIkChain(), flipIkChainBend(), integrate cleanup into deleteNode() and ungroupNode()
│   ├── inspect.ts                           # UPDATE: include ikChains in RigInspectionSummary, constraints & deformer in NodeTreeSummary and NodeInspectionDetail
│   └── patch.ts                             # UPDATE: RigPatchOp (set-rotation-limit, add-ik, remove-ik, set-deformer), PosePatchOp (solve-ik), AnimationPatchOp (solve-ik), prune ikChains on delete-node
├── cli/
│   ├── types.ts                             # UPDATE: extend DiagnosticCode with INVALID_ROTATION_LIMIT, INVALID_IK_CHAIN, DUPLICATE_IK_CHAIN_ID, DEGENERATE_IK_BONE, INVALID_DEFORMER_TARGET, INVALID_DEFORMER_BONE, INVALID_DEFORMER_FALLOFF, INVALID_PATH_DATA, INACTIVE_DEFORMER_BONE
│   ├── args.ts                              # UPDATE: parse --set-rotation-limit, --add-ik, --remove-ik, --set-deformer, --solve-ik, --bend (and --time/--easing coupling) in parsePatchArgs()
│   ├── index.ts                             # UPDATE: update `vstudio patch --help` usage text with new IK/constraint/deformer flags
│   └── commands/
│       ├── validate.ts                      # UPDATE: classify new bracketed schema codes, emit DEGENERATE_IK_BONE warning, surface INACTIVE_DEFORMER_BONE across rig/pose/animation evaluations
│       ├── inspect.ts                       # UPDATE: render rot=[min,max], deformer=[b1,b2,...], and IK Chains summary section in human output
│       └── patch.ts                         # UPDATE: wire new rig/pose/animation patch ops, strict target/flag exit-2 guards, rig loading for --solve-ik
└── editor/
    ├── state/
    │   └── useStudioStore.ts                # UPDATE: showBonesOverlay state + toggle, IK/constraint/deformer rig actions, single-undo IK drag commit actions for Pose/Animation modes, sanitizeIkChains on delete/reparent
    └── components/
        ├── TopBar.tsx                       # UPDATE: add "Bones & IK (B)" toggle button in canvas toolbar
        ├── CanvasViewport.tsx               # UPDATE: render evaluated.deformedPathD ?? g.d (shapes + clipPaths), clamp interactive rotate drag to constraints.rotation, render Bones & IK overlay (parent→child pivot sticks + circular IK Target handles), interactive IK target dragging in Pose/Animation modes (read-only in Rig mode)
        └── InspectorPanel.tsx               # UPDATE: clamp rotation input to constraints.rotation; Rig-mode sections for Rotation Limits (GroupNode), Curve Deformer bone-chain editor (path ShapeNode), and IK Chains list (enable/disable, Flip Bend, remove)

characters/
├── starter-mascot/rig.vstudio.json          # UPDATE: add left_arm_ik, right_arm_ik, and elbow limits on left_forearm / right_forearm
└── monkeysee/rig.vstudio.json               # UPDATE: add left_arm_ik, right_arm_ik, and elbow limits on left_forearm / right_forearm

tests/
├── unit/
│   ├── ik.test.ts                           # CREATE: 2-bone analytical IK solver tests (accuracy, reach clamps, bendDirection, parent transforms, rotation limits, degenerate bones, target-on-pivot)
│   ├── deformer.test.ts                     # CREATE: curve deformer LBS tests (rest identity, multi-bone smooth bend, falloff, world/local round-trip, singular matrix fallback, invalid path)
│   ├── evaluate.test.ts                     # UPDATE: rotation clamping across rig/pose/anim, deformedPathD evaluation, inactive swap-slot skip & INACTIVE_DEFORMER_BONE warning
│   ├── schema.test.ts                       # UPDATE: valid/invalid constraints.rotation, ikChains, deformer validation tests
│   ├── svgExport.test.ts                    # UPDATE: deformed path rendering in exportFrameToSvg, clipPath, contactSheet, and onionSkin
│   ├── tree.test.ts                         # UPDATE: deleteNode & reparentNode cleanup of ikChains and deformer.boneIds
│   └── patch.test.ts                        # UPDATE: set-rotation-limit, add-ik, remove-ik, set-deformer, solve-ik (pose & animation)
└── integration/
    ├── cliValidate.test.ts                  # UPDATE: all new error/warning diagnostic codes & --strict behavior + characters/ validation
    ├── cliInspect.test.ts                   # UPDATE: compact tree annotations (rot=[...], deformer=[...]), IK chains summary, --json output
    ├── cliPatch.test.ts                     # UPDATE: CLI flags, atomic writes, --dry-run, --json, exit-2 guards, --solve-ik round-trip
    └── cliRender.test.ts                    # UPDATE: render deformed SVG/PNG, contact-sheet, and onion-skin with IK-posed & deformed rigs
```

**Structure Decision**: Reuse the existing 3-layer architecture (`src/core` → `src/cli` + `src/editor`) so all new geometry, IK, deformation, validation, and inspection logic is authored once in pure TypeScript modules under `src/core/` and consumed identically by the web editor and `vstudio` CLI.

## Architectural Design & Key Flows

### 1. Rotation Constraints (`src/core/evaluate.ts`, `src/core/ik.ts`)
- Pure helper `clampRotationToConstraint(degrees: number, constraint?: RotationConstraint): { value: number; clamped: boolean }` clamps any angle to `[min, max]` without mutating source documents.
- In `evaluateScene()` Pass 1 (`walk`), when `node.type === "group"` and `node.constraints?.rotation` is defined, `rawTransform.rotation` is clamped before `composeLocalMatrix(rawTransform, node.pivot)`.
- Interactive canvas rotation drags (`CanvasViewport.tsx`) and Inspector rotation numeric edits (`InspectorPanel.tsx`) clamp values to `[min, max]` before committing.
- `vstudio patch --set-transform` and `--set-keyframe` preserve raw caller values on disk (per Clarification Pass 2), relying on `evaluateScene()` for deterministic clamping.

### 2. 2-Bone Analytical IK Solver (`src/core/ik.ts`)
- Operates in `upperId`'s **parent coordinate space** via `invertMatrix(parentWorldMatrix)` so arbitrary parent translation, rotation, uniform/non-uniform scale, and mirroring work accurately.
- Computes:
  - $P_0$: `upperId`'s pivot in parent space (`{ x: upper.pivot.x + upperXf.x, y: upper.pivot.y + upperXf.y }`).
  - $v_1$: vector from `upperId` pivot to `lowerId` pivot in `upperId`'s unrotated local space (incorporating `upper`'s `scaleX/scaleY` and `lower`'s local `x/y` offset); $L_1 = \|v_1\|$, $\alpha_1 = \operatorname{atan2}(v_{1y}, v_{1x})$.
  - $v_2$: vector from `lowerId` pivot to `effectorId` pivot in `lowerId`'s unrotated local space (incorporating `lower`'s `scaleX/scaleY` and `effector`'s local `x/y` offset); $L_2 = \|v_2\|$, $\alpha_2 = \operatorname{atan2}(v_{2y}, v_{2x})$.
- Degenerate guards:
  - If `L1 <= 1e-6 && L2 <= 1e-6`: preserve current rotations (clamped to limits), `reachable: false`.
  - If only one bone is `> 1e-6`: aim the non-zero bone directly at `T_parent` (clamped), preserve the degenerate bone's rotation.
  - If `d = ||T_parent - P_0|| <= 1e-6`: preserve `upperId`'s current rotation (clamped) and fold `lowerRotation = 180 * bendDirection` (clamped).
- Standard law-of-cosines solve (SVG Y-down, positive clockwise):
  - `dClamped = clamp(d, Math.abs(L1 - L2), L1 + L2)`, `reachable = d >= Math.abs(L1 - L2) - 1e-4 && d <= L1 + L2 + 1e-4`.
  - `cosBeta = clamp((L1*L1 + dClamped*dClamped - L2*L2) / (2 * L1 * dClamped), -1, 1)`.
  - `cosGamma = clamp((L1*L1 + L2*L2 - dClamped*dClamped) / (2 * L1 * L2), -1, 1)`.
  - `upperRotation = normalizeDeg(radToDeg(thetaT - s * Math.acos(cosBeta) - alpha1))`.
  - `lowerRotation = normalizeDeg(radToDeg(s * (Math.PI - Math.acos(cosGamma)) + (alpha1 - alpha2)))`.
- Constraint pass:
  - Clamp `lowerRotation` to `lower.constraints?.rotation` first.
  - If `lowerRotation` was clamped, compute the resulting effector vector $v_{\text{eff}} = v_1 + R(\text{lowerRotation}) \cdot v_2$ in `upperId`'s unrotated frame, re-aim `upperRotation = normalizeDeg(radToDeg(thetaT - atan2(v_eff.y, v_eff.x)))`.
  - Clamp `upperRotation` to `upper.constraints?.rotation`.
  - Round both outputs to 4 decimal places (`cleanZero`) and compute forward `effectorWorld` for verification.

### 3. Curve / Bone Deformers (`src/core/deformer.ts`, `src/core/evaluate.ts`, `src/core/svgExport.ts`)
- `evaluateScene()` adds a lazy Pass 3 after `clipBy` resolution:
  - Only runs if any active-branch `path` `ShapeNode` has `deformer`.
  - Computes rest-pose `worldMatrix` map via an internal lightweight `computeRestWorldMatrices(rig.root)` (no recursive deformation).
  - For each active deformed `path` `ShapeNode`:
    - Verifies all `boneIds` resolve to active-branch `GroupNode`s (`boneEval.inActiveBranch`). If any bone is in an inactive swap-slot branch, skips deformation (`deformedPathD: undefined`) and emits `INACTIVE_DEFORMER_BONE`.
    - Calls `deformPathByBones(shape.geometry.d, shapeRestWorld, shapeCurrentWorld, boneSamples, shape.deformer.falloff)`.
    - Stores `evaluated.deformedPathD` on success; falls back silently to rest `path.d` on singular matrix (`|det| < 1e-12`).
- `deformPathByBones` uses existing `parseSvgPath` / `serializeSvgPath` from `src/core/path.ts`, projects each rest world point onto the rest bone polyline $\overline{Q_k Q_{k+1}}$ to obtain continuous parameter $u \in [0, n-1]$, computes normalized Gaussian weights with $\sigma = 0.55 \cdot \text{falloff}$, blends $p_{\text{world}} = \sum w_i (D_i \cdot p_{\text{rest}})$, transforms back by $W_{\text{shape}}^{-1}$, and applies identically to every anchor and `inHandle`/`outHandle`.
- `svgExport.ts` (`renderShapeElement` and `renderClipGeometryElement`) and `CanvasViewport.tsx` render `evaluated.deformedPathD ?? g.d`, automatically unifying Canvas, SVG export, PNG rasterization, contact sheets, and onion-skin ghosts.

### 4. Structural Integrity & Editor UX
- `deleteNode(root, id)` and `ungroupNode(root, groupId)` run both `sanitizeClipReferences` and `sanitizeDeformerReferences` (removing deleted/ungrouped bone IDs and dropping `deformer` if `< 2` bones remain).
- Rig-level callers (`patch.ts` `delete-node`, `useStudioStore.ts` `deleteSelectedNode` / `ungroupSelectedNode` / `reparentNode`) run `sanitizeIkChains(nextRoot, rig.ikChains)` so broken or orphaned IK chains are pruned automatically.
- `CanvasViewport.tsx` renders the **Bones & IK (`B`)** overlay in SVG world coordinates above artwork: subtle translucent bone sticks between parent→child visible `GroupNode` world pivots plus crisp circular IK Target handles at each enabled chain's effector world pivot. Dragging an IK target in Pose/Animation modes previews live without flooding history and commits a single Undo snapshot on `pointerup`.
