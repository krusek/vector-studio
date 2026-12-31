# Requirements & Implementation Checklist: Agent CLI & Visual Feedback Loop (`002-agent-cli-render`)

**Spec**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md) | **Data Model**: [data-model.md](../data-model.md)

---

## A. CLI Surface, Packaging & Exit Codes (FR-001, FR-002, FR-003)

- [x] `vstudio` executable wired via `bin/vstudio.mjs`, `dist-cli/vstudio.mjs` (`vite.cli.config.ts`), `package.json` `"bin"`, `"build:cli"`, and `"vstudio"` script.
- [x] Supports subcommands `validate`, `inspect`, `render`, `patch`, plus global and per-subcommand `--help` and `--version`.
- [x] Exit code `0` on valid/successful runs.
- [x] Exit code `1` on domain failures (schema violation, broken `rig` path, warning under `--strict`, nonexistent `--node`, rejected patch).
- [x] Exit code `2` on usage or I/O errors (unknown flag, conflicting flags, invalid numeric arg, missing input file, empty directory, file-type/flag mismatch).
- [x] `--json` stdout purity: `stdout` contains strictly one valid JSON object (zero ANSI escape codes, zero stray banners/prose) for exit `0` and `1`; exit `2` writes diagnostics to `stderr` with empty `stdout`.
- [x] Non-fatal warnings appear inside JSON `warnings` array in `--json` mode and on `stderr` in human mode.

## B. Validation (`vstudio validate` — FR-004, FR-005, SC-001)

- [x] Accepts single file (`rig.vstudio.json`, `*.pose.json`, `*.anim.json`), character directory, or multi-character workspace directory.
- [x] Classifies files by suffix with fallback to JSON `type` field; rejects empty directories with exit `2`.
- [x] Validates JSON syntax, Zod v1.0 schemas (`src/core/schema.ts`), and duplicate node IDs with exact file paths and JSON paths.
- [x] Resolves `rig` field in `.pose.json` and `.anim.json` relative to `path.dirname(clipPath)` (never `process.cwd()`).
- [x] Reports missing/invalid referenced `rig` as `error` (exit `1`).
- [x] Reports orphaned `nodeId`s in poses/animations as `warning` (exit `0` by default, exit `1` with `--strict`).
- [x] Validates `characters/` (`starter-mascot` + `monkeysee`) in `< 1s` with exit `0`.

## C. Semantic Inspection (`vstudio inspect` — FR-006, FR-007, SC-002)

- [x] Character folder view shows canvas config, indented node tree (`id`, `name`, `type`, `pivot`, non-default `transform`, child count, visibility), and discovered poses/animations (`duration`, `fps`, `loop`, tracked/overridden node IDs).
- [x] Default output omits identity rest-transform components and NEVER dumps raw SVG `path` `d` or `polygon` `points` strings.
- [x] `vstudio inspect characters/monkeysee` output is `<= 10%` of raw `rig.vstudio.json` size.
- [x] `--node <id>` returns complete node metadata (parent, children, pivot, full transform, visibility, style, summarized geometry); `--full-geometry` includes raw geometry.
- [x] Nonexistent `--node <id>` fails with exit `1`.
- [x] Standalone `.pose.json` / `.anim.json` inspection summarizes metadata and clearly flags broken `rig` references without crashing.

## D. Headless Frame & Contact-Sheet Rendering (`vstudio render` — FR-008, FR-009, FR-010, FR-011, SC-003)

- [x] Uses exact shared `evaluateScene` + `exportFrameToSvg` / `renderFrameInnerSvg` pipeline from `src/core/` (1:1 match with web editor).
- [x] Renders standalone `.png` (default via `@resvg/resvg-js`, zero browser) and `.svg` (`--format svg` or `.svg` extension).
- [x] Supports `--scale <factor>` and `--width <px>` for single-frame PNG sizing; rejects combining both or non-positive values with exit `2`.
- [x] Supports `--background <color|transparent>` overriding `rig.canvas.background`.
- [x] Animation sampling supports `--time <sec>`, `--times <t1,t2,...>`, and `--frames <N>` (`[0]` for `N=1`, inclusive `0..duration` for `N>=2`).
- [x] Rejects conflicting sampling flags (`--time` + `--frames`, etc.), negative timestamps, non-numeric values, `--frames <= 0`, non-integer `--frames`, and `--cols <= 0` with exit `2`.
- [x] Rejects animation-only flags (`--time`, `--times`, `--frames`, `--contact-sheet`) on static rigs/poses with exit `2`, and `--format svg --contact-sheet` with exit `2`.
- [x] Defaults `.anim.json` with no sampling flags to `--time 0` (single frame), or `--frames 8` when `--contact-sheet` is set.
- [x] Emits non-blocking warning and holds last keyframe when `--time > anim.duration`.
- [x] Multi-frame output without `--contact-sheet` writes to directory (`frame-000.png`, ...) or `%d` template; rejects plain single filename (e.g., `out.png`) with exit `2` and actionable hint.
- [x] Contact sheet (`--contact-sheet`, default `--cols 4`, `--tile-width 320`) renders crisp labeled tiles (`#0  t=0.00s`) in `< 2s` for an 8-frame mascot clip.
- [x] `--show-pivots` overlays world-space crosshairs for visible groups above artwork (distinct root styling), with `--pivot-labels` / `--no-pivot-labels` control.
- [x] Automatically creates missing parent directories for `--out` and writes output files atomically.

## E. Semantic Patch Operations (`vstudio patch` — FR-012, FR-013, SC-004, SC-005)

- [x] Rig operations: `--set-transform`, `--set-pivot` (with `--compensate` preserving world geometry `< 0.01px`), `--set-style` (shapes only), `--set-visible`, `--rename`.
- [x] Pose operations: `--set-transform` (sparse upsert), `--remove-node` (prunes empty overrides, leaves rig untouched).
- [x] Animation operations: `--set-keyframe` (upsert within `1e-6`s tolerance, sorted ascending), `--delete-keyframe` (fails exit `1` if no match within `1e-6`s, prunes empty track), `--set-meta` (`duration`, `fps`, `loop`).
- [x] Rejects file-type/flag mismatches (e.g., `--set-pivot` on `.pose.json`, `--set-keyframe` on `rig.vstudio.json`) with exit `2`.
- [x] Executes all operations in one invocation as an atomic in-memory transaction; re-validates with Zod before touching disk; refuses invalid patches (exit `1`) with zero disk modification.
- [x] Emits warning on orphaned `nodeId` when patching pose/animation with resolvable rig; refuses patch (exit `1`) under `--strict`.
- [x] Supports `--dry-run` (outputs summary/JSON, leaves disk untouched).
- [x] Persists valid patches atomically (temp + rename) using `serializeDocument` (2-space JSON, trailing newline), preserving untouched nodes, key order, and passthrough metadata.

## F. Constitution & Quality Gates

- [x] **Principle I & II**: Zero opaque binary state; round-trip passthrough metadata preserved; pose/anim patches never modify `rig.vstudio.json`.
- [x] **Principle III & IV**: Pivot math reuses `src/core/math.ts` (`compensatePivotMove`, `applyMatrixToPoint`).
- [x] **Principle V**: Only one new runtime dependency (`@resvg/resvg-js`); zero browser/Playwright/CLI-framework bloat.
- [x] **Principle VI**: All core logic in pure `src/core/` modules with unit tests; full CLI integration suite in `tests/integration/`; `npm run typecheck`, `npm test`, and `npm run build` all pass cleanly.
