# Implementation Plan: Agent CLI & Visual Feedback Loop (`vstudio`)

**Branch**: `002-agent-cli-render` | **Date**: 2026-12-31 | **Spec**: [spec.md](./spec.md)

## Summary

Deliver the `vstudio` CLI and headless visual feedback pipeline for Vector Studio so coding agents and developers can validate rigs/poses/animations (`vstudio validate`), inspect hierarchies and clips compactly (`vstudio inspect`), render crisp standalone PNG/SVG frames and labeled multi-frame contact sheets with optional world-space pivot overlays (`vstudio render`), and apply atomic, round-trip-safe semantic patches (`vstudio patch`)—all without a browser.

Technical approach:
- Keep all domain logic (SVG frame export with pivot overlays, contact-sheet SVG composition, semantic inspection summaries, and transactional document patching) in pure, UI-independent modules under `src/core/` shared with the web editor.
- Build the CLI layer under `src/cli/` using Node 22's built-in `node:util` `parseArgs` (zero extra CLI framework dependencies).
- Rasterize deterministic SVG strings directly to PNG in Node using `@resvg/resvg-js` (prebuilt N-API Rust rasterizer, millisecond-class frame rendering, zero Chromium/Playwright overhead).
- Bundle the CLI to `dist-cli/vstudio.mjs` via `vite build --config vite.cli.config.ts` (reusing Vite 6) with an executable shim at `bin/vstudio.mjs` wired to `package.json` `"bin": { "vstudio": "./bin/vstudio.mjs" }` for instant startup.

## Technical Context

**Language/Version**: TypeScript 5.7 (strict mode, ESM) targeting Node.js 22+ (`v22.23.5` on Linux x64)

**Primary Dependencies**:
- Existing runtime: `zod` (`^3.24.1`) for schema validation
- New runtime (1 dependency): `@resvg/resvg-js` for zero-browser SVG → PNG rasterization
- Built-in Node APIs: `node:util` (`parseArgs`), `node:fs/promises`, `node:path`, `node:crypto`
- Existing build/test: `vite` 6 (`vite.cli.config.ts` for Node ESM bundle), `vitest` 2 (`tests/unit/`, `tests/integration/`)

**Storage**: Local filesystem JSON documents (`rig.vstudio.json`, `*.pose.json`, `*.anim.json`) and rendered image outputs (`.png`, `.svg`), written atomically via temp-file + rename.

**Testing**: Vitest (`npm test`) — unit tests for pure core modules (`src/core/`) and CLI parsers/formatters, plus end-to-end integration tests invoking the compiled `vstudio` binary against `characters/starter-mascot`, `characters/monkeysee`, and isolated temp fixtures.

**Target Platform**: Linux x64 (primary agent/CI host), macOS, and Windows running Node.js 22+.

**Project Type**: Local-first web app + companion Node.js CLI sharing `src/core/`.

**Performance Goals**:
- `vstudio validate characters/`: < 1s across all bundled characters (`SC-001`)
- `vstudio inspect characters/monkeysee`: ≤ 10% of raw `rig.vstudio.json` size with zero raw SVG path dumps (`SC-002`)
- `vstudio render` 8-frame mascot contact sheet PNG: < 2s end-to-end (`SC-003`)
- CLI cold startup overhead: < 50ms via pre-bundled `dist-cli/vstudio.mjs` (no `tsx` runtime compilation)

**Constraints**:
- Zero browser / Playwright / Chromium dependencies
- Strict exit code contract (`0` success, `1` domain/validation failure, `2` usage/IO error)
- Strict `--json` stdout purity (valid JSON only on `stdout` for exit `0` and `1`; exit `2` diagnostics on `stderr` only)
- No `schemaVersion` bump (operates on `schemaVersion: "1.0"`)
- Preserve all passthrough metadata and deterministic 2-space JSON formatting (`serializeDocument`)

**Scale/Scope**: Single-character folders and multi-character workspace directories containing rigs with hundreds of nodes and multi-kilobyte SVG paths, dozens of poses/animations, and contact sheets up to ~24 frames.

## Constitution Check

*Checked against Vector Studio Constitution v1.1.0 (ratified 2026-12-30).*

| Principle | Compliance | Plan Alignment |
|-----------|------------|----------------|
| **I. Agent-Native, Modular File-Based Source of Truth** | PASS | Operates directly on `rig.vstudio.json`, `*.pose.json`, and `*.anim.json` with stable semantic IDs. No opaque binary state or hidden caches. |
| **II. Round-Trip Safety** | PASS | `vstudio patch` preserves untouched nodes, key order, and passthrough metadata via Zod `.passthrough()` + `serializeDocument()`, writes atomically (temp + rename) for editor live-reload safety, and keeps pose/animation edits strictly isolated from `rig.vstudio.json`. |
| **III. Hierarchical Groups & Pivots as First-Class Primitives** | PASS | `--set-pivot --compensate` reuses `compensatePivotMove()` from `src/core/math.ts`; `--show-pivots` renders evaluated world-space group pivots (`applyMatrixToPoint(worldMatrix, node.pivot)`) directly above artwork. |
| **IV. Character & Mascot North Star** | PASS | `inspect`, `render --contact-sheet`, and `--show-pivots` are tailored specifically for verifying character limb hierarchies, joint alignment, and animation arcs. |
| **V. Lean, Incremental Slices (YAGNI)** | PASS | Adds only one runtime dependency (`@resvg/resvg-js`), uses Node 22 built-in `parseArgs` and existing Vite 6 bundler, and avoids browser automation, video encoding, or daemon processes. |
| **VI. Deterministic Evaluation & Testability** | PASS | Scene evaluation, pivot overlay SVG generation, contact-sheet SVG composition, inspection summaries, and semantic patch transactions live in pure UI-independent modules under `src/core/` with unit + CLI integration tests. |

No Constitution violations. Complexity Tracking table not required.

## Project Structure

### Documentation (this feature)

```text
specs/002-agent-cli-render/
├── spec.md                  # Feature specification & clarifications
├── plan.md                  # This file (/speckit-plan output)
├── data-model.md            # JSON output contracts, contact sheet & pivot overlay specs
├── checklists/
│   └── requirements.md      # Verification checklist (/speckit-checklist output)
└── tasks.md                 # Task breakdown (created by /speckit-tasks)
```

### Source Code (repository root)

```text
bin/
└── vstudio.mjs                  # Executable #!/usr/bin/env node shim -> ../dist-cli/vstudio.mjs

src/
├── core/                        # Pure, UI-independent domain modules (shared by web editor & CLI)
│   ├── types.ts                 # Existing core types
│   ├── math.ts                  # Existing 2D affine matrix & compensatePivotMove
│   ├── schema.ts                # Existing Zod v1.0 schemas & formatJsonPath
│   ├── tree.ts                  # Existing tree traversal & immutable updateNode
│   ├── evaluate.ts              # Existing scene & keyframe evaluation
│   ├── serialize.ts             # Existing serializeDocument, prunePoseDocument, pruneAnimationDocument
│   ├── svgExport.ts             # Extended: background override, world-space pivot overlays, inner-SVG helper
│   ├── contactSheet.ts          # NEW: timestamp sampling & multi-frame contact-sheet SVG composition
│   ├── inspect.ts               # NEW: compact rig/pose/animation & single-node inspection summaries
│   └── patch.ts                 # NEW: transactional rig/pose/animation semantic patch engine
└── cli/                         # Node.js 22 CLI layer (fs, arg parsing, rasterization, formatting)
    ├── index.ts                 # CLI dispatcher, --help/--version, exit code & error routing
    ├── types.ts                 # Exit codes, CliError, DocumentKind, shared CLI option types
    ├── args.ts                  # node:util parseArgs wrappers + comma key=value parser
    ├── discovery.ts             # Target discovery, file classification, relative rig resolution, atomic writes
    ├── rasterize.ts             # @resvg/resvg-js SVG -> PNG rasterizer
    └── commands/
        ├── validate.ts          # `vstudio validate` implementation + human/JSON formatters
        ├── inspect.ts           # `vstudio inspect` implementation + human/JSON formatters
        ├── render.ts            # `vstudio render` implementation + human/JSON formatters
        └── patch.ts             # `vstudio patch` implementation + human/JSON formatters

vite.cli.config.ts               # NEW: Vite 6 Node ESM bundle config -> dist-cli/vstudio.mjs

tests/
├── unit/
│   ├── svgExport.test.ts        # Extended: background override + --show-pivots / --pivot-labels
│   ├── contactSheet.test.ts     # NEW: timestamp sampling & contact-sheet SVG layout/labels
│   ├── inspect.test.ts          # NEW: compact summary size, no raw path dumps, --node detail
│   ├── patch.test.ts            # NEW: rig/pose/anim patches, pivot compensation (<0.01px), passthrough safety
│   └── cliArgs.test.ts          # NEW: arg parsing, conflict detection, key=value parsing, exit code 2
└── integration/
    ├── cliValidate.test.ts      # NEW: validate single file, character dir, workspace, --strict, --json, exit codes
    ├── cliInspect.test.ts       # NEW: inspect monkeysee/starter-mascot, --node, broken rig, --json
    ├── cliRender.test.ts        # NEW: standalone PNG/SVG, --time/--times/--frames, contact sheet, --show-pivots
    └── cliPatch.test.ts         # NEW: --dry-run, atomic writes, round-trip safety, invalid patch rollback
```

**Structure Decision**: Single-project monorepo layout extending the existing `src/core/` and `tests/` directories with a focused `src/cli/` layer and `bin/vstudio.mjs` entry point. Separating pure domain modules (`src/core/contactSheet.ts`, `src/core/inspect.ts`, `src/core/patch.ts`, extended `src/core/svgExport.ts`) from Node I/O (`src/cli/`) upholds Constitution Principle VI and enables fast unit tests without touching disk.

## Key Architectural Decisions

### 1. Headless SVG → PNG Rasterization (`@resvg/resvg-js`)
- **Choice**: `@resvg/resvg-js` (single new runtime dependency).
- **Rationale**: Renders Vector Studio's standard SVG output directly to PNG buffers in ~5–25ms per frame using a prebuilt Rust N-API binary—no Chromium download, no headless browser startup latency, and deterministic output across Linux/macOS/Windows.
- **Font Handling**: Initialize `Resvg` with `font: { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans Mono", monospaceFamily: "DejaVu Sans Mono", sansSerifFamily: "DejaVu Sans" }`. Contact-sheet tile labels and pivot labels use `font-family="DejaVu Sans Mono, Liberation Mono, Menlo, Consolas, monospace"` so text renders crisply across platforms.

### 2. CLI Packaging & Instant Startup (`vite.cli.config.ts` + `bin/vstudio.mjs`)
- **Choice**: Bundle `src/cli/index.ts` to `dist-cli/vstudio.mjs` via Vite 6 library/SSR build (`target: "node22"`, `formats: ["es"]`, externalizing `node:*` built-ins and `@resvg/resvg-js`), invoked by executable `bin/vstudio.mjs`.
- **Rationale**: Avoids `tsx` runtime overhead (~400ms+ per invocation) and avoids adding `esbuild`/`tsup` as direct dependencies. `package.json` exposes:
  - `"bin": { "vstudio": "./bin/vstudio.mjs" }`
  - `"scripts.build:cli": "vite build --config vite.cli.config.ts"`
  - `"scripts.vstudio": "node ./bin/vstudio.mjs"`
  - `"scripts.build": "tsc --noEmit && vite build && vite build --config vite.cli.config.ts"`
- **Testability**: `src/cli/index.ts` exports `runCli(argv, io?)` for fast in-process tests AND executes automatically when invoked via `bin/vstudio.mjs`, so integration tests can verify both the compiled binary (`child_process.execFile`) and edge cases cleanly.

### 3. Argument Parsing (`node:util` `parseArgs`)
- **Choice**: Node 22 built-in `parseArgs` with a small subcommand dispatcher in `src/cli/args.ts`.
- **Rationale**: Zero external dependencies, strict unknown-option rejection (`strict: true`), native repeatable options (`multiple: true` for `--set-transform`, `--set-keyframe`, etc.), and deterministic exit code `2` mapping on any usage/type/conflict error.
- **Repeatable Two-Argument Flags (`patch`)**: Flags like `--set-transform <nodeId> <k=v,...>` and `--set-pivot <nodeId> <k=v,...>` can be parsed cleanly either via a dedicated pre-pass/token scanner in `src/cli/args.ts` (handling `--set-transform right_arm rotation=-45,x=10` AND `--set-pivot right_arm x=120,y=180 --compensate` cleanly, where `--compensate` binds to the immediately preceding `--set-pivot` or globally to all `--set-pivot` ops in the command—let's make `--compensate` apply to the preceding `--set-pivot`, or if passed once alongside a single `--set-pivot`, apply to it, and error with exit `2` if passed without any `--set-pivot`).

### 4. Shared SVG Pipeline & Contact-Sheet Composition
- Extend `src/core/svgExport.ts` with `renderFrameInnerSvg(rig, options)` and `exportFrameToSvg(rig, options)` supporting `background`, `showPivots`, and `pivotLabels`.
- `src/core/contactSheet.ts` composes a single valid outer `<svg>` document containing a nested `<svg x="..." y="..." width="..." height="..." viewBox="0 0 W H">` per tile (with its own clip rect, background, evaluated rig markup, and optional pivot overlay), plus crisp tile border and bottom label bar (`#0  t=0.00s`).
- Single-pass rasterization: `@resvg/resvg-js` rasterizes the entire composite contact-sheet SVG in **one** call—making an 8-frame sheet render in ~50–150ms total!

### 5. Validation, Inspection, and Patching Contracts
- All `--json` schemas, diagnostic codes, pivot overlay styling, contact-sheet geometry, and patch operation rules are specified verbatim in [data-model.md](./data-model.md).
- Relative `rig` paths in `.pose.json` and `.anim.json` ALWAYS resolve via `path.resolve(path.dirname(clipAbsPath), doc.rig)`.
- Disk writes ALWAYS use atomic temp-file + rename (`writeFileAtomic`) after automatic `fs.mkdir(dir, { recursive: true })`.
