# Feature Specification: Agent CLI & Visual Feedback Loop

**Feature Branch**: `002-agent-cli-render`

**Created**: 2026-12-31

**Status**: Draft

**Input**: User description: "Agent CLI (`vstudio`) and headless frame/contact-sheet renderer for Vector Studio: validate rig/pose/animation files against schemas and references, inspect character hierarchies and clips compactly, render standalone PNG/SVG frames and labeled contact sheets (with optional pivot overlays), and apply safe round-trip-preserving semantic patches."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Schema & Reference Validation (`vstudio validate`) (Priority: P1)

A coding agent or developer runs `vstudio validate <target>` against a single file (`rig.vstudio.json`, `*.pose.json`, `*.anim.json`), a character folder (`characters/monkeysee/`), or a workspace directory (`characters/`). The CLI parses each file, validates it against the official Vector Studio schemas, verifies that every `.pose.json` and `.anim.json` resolves its relative `rig` reference to a valid rig file, and checks that all targeted `nodeId`s exist in that rig. Results are reported with exact file paths, JSON paths, severities (`error` vs. `warning`), and actionable messages in either concise human-readable text or strict `--json` output, exiting with deterministic status codes (`0` valid, `1` validation failure, `2` usage/IO error).

**Why this priority**: Validation is the fastest, cheapest safety gate in an agent's authoring loop. Catching schema mistakes, broken `rig` paths, duplicate IDs, or misspelled `nodeId`s before rendering or opening the web editor prevents wasted iterations and silent animation bugs.

**Independent Test**: Run `vstudio validate characters/starter-mascot` (expect exit `0`), introduce a misspelled `nodeId` in a temporary `.anim.json` (expect warning and exit `0`, then exit `1` with `--strict`), introduce a broken `rig` path or invalid schema field (expect error and exit `1`), and verify `--json` outputs valid JSON on `stdout`.

**Acceptance Scenarios**:

1. **Given** a valid character folder (`rig.vstudio.json`, `poses/*.pose.json`, `animations/*.anim.json`), **When** the user runs `vstudio validate characters/starter-mascot`, **Then** all files are discovered and validated, a concise summary reports zero errors and zero warnings, and the process exits with code `0`.
2. **Given** a `.anim.json` or `.pose.json` referencing a `nodeId` not present in its rig, **When** the user runs `vstudio validate <file>`, **Then** the CLI reports an orphaned-node `warning` with the filename, JSON path, and missing `nodeId`, exiting `0` by default and exiting `1` when `--strict` is passed.
3. **Given** a file with malformed JSON, a schema violation (e.g., duplicate node `id`, negative `duration`), or a broken relative `rig` path, **When** the user runs `vstudio validate <target>`, **Then** the CLI reports each `error` with file path, JSON path, and message, and exits with code `1`.
4. **Given** any validation run with `--json`, **When** the command completes (valid or invalid), **Then** `stdout` contains exclusively a single valid JSON report object with per-file diagnostics and aggregate counts, with no ANSI escape codes or stray prose.

---

### User Story 2 - Semantic Rig & Clip Inspection (`vstudio inspect`) (Priority: P1)

A coding agent needs to understand a character's skeletal hierarchy, joint pivots, and existing poses/animations before authoring a new animation or editing a limb—without burning thousands of tokens reading raw SVG `path` `d` strings. The agent runs `vstudio inspect <target>` on a character folder, rig, pose, or animation file and receives a compact, token-efficient summary: the indented hierarchy tree (semantic `id`, `name`, `type`, `pivot`, non-default rest `transform`, child count, visibility), plus a listing of discovered poses (overridden node IDs) and animations (`duration`, `fps`, `loop`, tracked `nodeId`s and properties). For deep inspection of one part, the agent passes `--node <id>` to inspect its full properties, style, parent/children, and geometry summary.

**Why this priority**: Real character rigs (such as `characters/monkeysee/rig.vstudio.json`) contain thousands of lines of SVG path coordinates. Giving agents an instant semantic map of node IDs, pivots, and clips makes authoring poses and animations dramatically faster, cheaper, and less error-prone.

**Independent Test**: Run `vstudio inspect characters/monkeysee` and verify output is compact (< 100 lines, zero raw SVG path strings), lists the full group/shape hierarchy with pivots and all poses/animations, and verify `vstudio inspect characters/monkeysee/rig.vstudio.json --node <id> --json` returns complete structured metadata for that node.

**Acceptance Scenarios**:

1. **Given** a character folder containing a complex rig with long SVG paths, poses, and animations, **When** the agent runs `vstudio inspect <character-dir>`, **Then** the CLI prints the canvas dimensions, compact hierarchy tree (omitting raw SVG path strings), and a summary table of all poses and animations with their durations, fps, and targeted node IDs.
2. **Given** a valid rig file and an existing node ID, **When** the agent runs `vstudio inspect <rig-file> --node <id>`, **Then** the CLI outputs that node's full metadata (id, name, type, parent, children count/IDs, visibility, pivot, rest transform, style, and summarized geometry).
3. **Given** a `.pose.json` or `.anim.json` file, **When** the agent runs `vstudio inspect <clip-file>`, **Then** the CLI summarizes the clip's metadata, referenced rig path, overridden/tracked nodes, property tracks, keyframe counts, and time ranges.
4. **Given** `--json` is passed to any `vstudio inspect` invocation, **When** the command succeeds, **Then** `stdout` contains a clean, parseable JSON representation of the inspection summary (without raw path coordinate dumps unless explicitly requested).

---

### User Story 3 - Headless Frame & Contact-Sheet PNG Renderer (`vstudio render`) (Priority: P1)

After creating or tweaking a character rig, pose, or animation, an agent needs to *see* the rendered result so it can verify proportions, limb articulation, joint pivot placement, and animation arc—closing the visual feedback loop without opening a browser. The agent runs `vstudio render <target> --out <path>` to render a rig at rest, a `.pose.json`, or a `.anim.json` at specific timestamp(s) (`--time 0.75`, `--times 0,0.4,0.8,1.2`, or `--frames 6` evenly spaced across duration) into a crisp standalone `.png` (or `.svg`), or into a labeled multi-frame **contact sheet / filmstrip PNG** (`--contact-sheet`, `--cols 4`) where each tile displays its frame index and timestamp. Adding `--show-pivots` overlays crisp joint pivot crosshairs and labels in world space so the agent can immediately spot misaligned shoulders, elbows, or hips.

**Why this priority**: Visual self-verification is the defining superpower of an agent-native animation studio. Without headless PNG rendering and contact sheets, an agent is animating blind.

**Independent Test**: Render `characters/starter-mascot/rig.vstudio.json` to a standalone `.png`, render `characters/starter-mascot/animations/wave.anim.json --frames 6 --contact-sheet --cols 3 --show-pivots --out tmp/wave-sheet.png`, and verify both PNGs are valid, non-empty images whose dimensions match expectations and visually match the web editor's SVG output.

**Acceptance Scenarios**:

1. **Given** a `rig.vstudio.json` or `.pose.json` file, **When** the user runs `vstudio render <file> --out <file.png>`, **Then** the CLI evaluates the scene using the shared core evaluation engine and writes a crisp standalone `.png` (or `.svg` when `--format svg` or `.svg` extension is specified) matching the web editor's rendering 1:1.
2. **Given** a `.anim.json` file and `--time 0.4`, **When** the user runs `vstudio render <anim-file> --time 0.4 --out frame.png`, **Then** the CLI evaluates the animation at `t = 0.4s` and outputs a single `.png` frame.
3. **Given** a `.anim.json` file and `--frames 6 --contact-sheet --cols 3 --out sheet.png`, **When** the user runs `vstudio render`, **Then** the CLI samples 6 evenly spaced timestamps from `0` to `duration` inclusive, arranges them in a 3×2 grid with clearly legible frame index and timestamp labels on each tile, and writes a single composite `.png`.
4. **Given** `--show-pivots` is passed on any render, **When** the image is generated, **Then** every visible group's evaluated world-space pivot is drawn as a high-contrast crosshair overlay above the character artwork so joint alignment can be visually verified.

---

### User Story 4 - Semantic Patch Operations (`vstudio patch`) (Priority: P2)

A coding agent wants to make targeted adjustments—such as shifting a shoulder pivot without moving the arm artwork, recoloring a shape, adding or updating a keyframe, or tweaking an animation's duration—without manually reading, editing, and rewriting a large JSON file. The agent runs `vstudio patch <file>` with one or more semantic patch flags:
- **On rigs**: `--set-transform`, `--set-pivot` (with optional `--compensate` to keep rotated/scaled artwork visually stationary), `--set-style`, `--set-visible`, `--rename`.
- **On poses**: `--set-transform` (upsert sparse node override), `--remove-node`.
- **On animations**: `--set-keyframe` (node, property, time, value, optional easing), `--delete-keyframe`, `--set-meta` (duration, fps, loop).

All operations in one command are applied in memory, validated against the file's schema, and either previewed via `--dry-run` or written atomically with deterministic formatting (`serializeDocument`) while preserving all untouched nodes, key order, and passthrough metadata.

**Why this priority**: While agents *can* edit JSON files directly (making US1–US3 the P1 MVP), semantic CLI patches eliminate common manual JSON mistakes (malformed commas, uncompensated pivot shifts, unsorted keyframes, accidental diffs on unrelated nodes) and make iterative visual-feedback tweaks fast and safe.

**Independent Test**: Run `vstudio patch` with `--dry-run` on a rig, pose, and animation to verify the preview diff/JSON leaves disk untouched; then apply `--set-pivot --compensate`, `--set-style`, and `--set-keyframe` without `--dry-run`, verify valid round-trip JSON formatting and untouched passthrough metadata, and verify an invalid patch (e.g., unknown `nodeId` or invalid easing) exits `1` without modifying the file.

**Acceptance Scenarios**:

1. **Given** a `rig.vstudio.json` containing a rotated group, **When** the agent runs `vstudio patch <rig> --set-pivot <nodeId> x=<X>,y=<Y> --compensate`, **Then** the node's `pivot` updates to `(X, Y)` and its `transform.x`/`transform.y` are mathematically compensated so rendered world-space geometry stays stationary, written atomically with deterministic 2-space JSON.
2. **Given** a `.pose.json` file, **When** the agent runs `vstudio patch <pose> --set-transform <nodeId> rotation=-45` or `--remove-node <nodeId>`, **Then** only that node's sparse override is upserted or removed (and empty override objects are pruned), leaving `rig.vstudio.json` untouched.
3. **Given** a `.anim.json` file, **When** the agent runs `vstudio patch <anim> --set-keyframe node=<id>,prop=rotation,time=0.5,value=-90,easing=easeInOut` or `--delete-keyframe node=<id>,prop=rotation,time=0.5` or `--set-meta duration=2.0,fps=30,loop=false`, **Then** the track is created/updated/pruned with keyframes kept in ascending time order and saved deterministically.
4. **Given** `--dry-run` is passed, **When** `vstudio patch` executes a valid patch, **Then** the CLI prints the resulting diff or JSON summary without modifying any file on disk and exits `0`.
5. **Given** a patch targeting a nonexistent `nodeId` on a rig, an out-of-range value (e.g., `opacity=1.5`, `duration=0`), or an invalid easing name, **When** `vstudio patch` runs, **Then** it refuses the entire patch before touching disk, reports the specific error, and exits with code `1`.

---

### Edge Cases

- **Invalid timestamps or frame counts**: Passing negative timestamps (`--time -0.5`), non-numeric values (`--time abc`), `--frames 0`, `--frames -3`, non-integer `--frames 2.5`, or `--cols 0` MUST fail immediately with a clear usage error on `stderr` and exit code `2`.
- **Timestamps beyond animation duration**: Passing `--time` greater than `anim.duration` (e.g., `t = 2.0` on a `1.6s` clip) MUST emit a non-blocking warning (on `stderr`, or in JSON warnings) and evaluate cleanly by holding the last keyframe value (matching core evaluation semantics).
- **Zero-duration animations & empty clips**: Animations with `duration <= 0` fail schema validation (exit code `1`) before rendering. Valid animations with `tracks: []` or empty keyframes render cleanly in the rig's rest pose at every requested timestamp.
- **Missing output parent directories**: When `--out path/to/new/dir/frame.png` points to a non-existent directory, `vstudio render` MUST automatically create intermediate parent directories before writing.
- **Multiple frames without `--contact-sheet`**: When multiple timestamps are requested (`--times` with >1 values or `--frames >= 2`) without `--contact-sheet`, if `--out` points to a single image filename (e.g., `out.png`) rather than a directory or `%d` pattern, the CLI MUST exit with code `2` and instruct the user to pass `--contact-sheet` or specify an output directory.
- **Relative path resolution (`cwd` vs. file directory)**: CLI arguments (`<target>`, `--out`) resolve relative to the caller's current working directory (`cwd`), whereas the `rig` field inside `.pose.json` and `.anim.json` MUST resolve relative to the directory containing that pose or animation file.
- **Empty target directory**: Running `vstudio validate` or `vstudio inspect` on a directory containing zero Vector Studio files (`*.vstudio.json`, `*.pose.json`, `*.anim.json`) MUST fail with a clear error (exit code `2`) rather than silently reporting "0 errors, valid".
- **Broken rig reference during `render` or `inspect`**: If a `.pose.json` or `.anim.json` points to a missing or invalid `rig` file, `vstudio render` MUST fail with exit code `1` and report the unresolved path; `vstudio inspect` on a standalone clip MUST still inspect the clip's own metadata while clearly flagging the broken rig reference.
- **`--json` stdout purity**: When `--json` is enabled, `stdout` MUST contain only valid JSON—never progress spinners, ANSI color codes, or human banners. Non-fatal warnings go inside the JSON payload (or `stderr` when streaming binary output), and fatal usage/IO errors (exit `2`) write diagnostics to `stderr` with empty `stdout`.
- **File-type mismatch on `patch` or `render`**: Passing animation-only flags (`--time`, `--frames`, `--contact-sheet`, `--set-keyframe`) for a static rig or pose file—or rig-only flags (`--set-pivot`, `--set-style`) for a pose/animation file—MUST fail with exit code `2` and a clear explanation.
- **Conflicting sampling flags**: Passing more than one of `--time`, `--times`, or `--frames` in a single `vstudio render` invocation MUST fail with exit code `2`.
- **Unknown passthrough metadata preservation**: Any custom/extra JSON properties on rigs, nodes, poses, or animations MUST survive `vstudio patch` unchanged.
- **Orphaned node ID on pose/animation patch**: When patching a `.pose.json` or `.anim.json` with a `nodeId` that does not exist in its referenced rig (if the rig is resolvable on disk), `vstudio patch` MUST emit a warning by default and refuse the patch (exit `1`) if `--strict` is passed.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST provide a `vstudio` CLI executable (invocable locally via npm bin / `npx vstudio` / package script) supporting four subcommands: `validate`, `inspect`, `render`, and `patch`, plus `--help` and `--version`.
- **FR-002**: System MUST enforce a consistent, machine-friendly exit code contract across all subcommands: `0` for success/valid, `1` for domain validation failures (including warnings under `--strict`) or rejected invalid patches, and `2` for CLI usage errors, unknown/conflicting flags, missing files, or I/O errors.
- **FR-003**: System MUST support `--json` output on `validate`, `inspect`, `render`, and `patch` such that `stdout` contains exclusively valid, parseable JSON for all domain outcomes (exit `0` and `1`), with zero ANSI escape sequences or non-JSON prose.
- **FR-004**: `vstudio validate <target>` MUST accept a single file (`rig.vstudio.json`, `*.pose.json`, `*.anim.json`), a character folder, or a workspace directory containing multiple character folders, recursively discovering Vector Studio documents.
- **FR-005**: `vstudio validate` MUST check JSON syntax, schema conformance (reusing the shared core validation schemas), duplicate node IDs, relative `rig` reference resolution (resolved from the referencing file's directory), and `nodeId` existence in the referenced rig (reporting orphaned IDs as `warning`, promoted to failure under `--strict`).
- **FR-006**: `vstudio inspect <target>` MUST produce a compact, token-efficient summary of a character folder, rig, pose, or animation—displaying canvas config, indented node hierarchy (`id`, `name`, `type`, `pivot`, non-default rest `transform`, child count, visibility), and discovered poses/animations (`duration`, `fps`, `loop`, targeted node IDs)—without dumping raw SVG path `d` or polygon `points` strings in the default view.
- **FR-007**: `vstudio inspect` MUST support `--node <id>` to inspect a single node's complete metadata (parent, children, pivot, full transform, visibility, style, and summarized geometry, with optional `--full-geometry` to include raw path data).
- **FR-008**: `vstudio render <target> --out <path>` MUST evaluate rigs, poses, and animations using the exact same pure scene-evaluation and SVG-export pipeline as the web editor, outputting standalone `.png` (default) or `.svg` (when `--format svg` or `.svg` output extension is specified).
- **FR-009**: `vstudio render` on `.anim.json` files MUST support timestamp selection via `--time <sec>`, `--times <t1,t2,...>`, or `--frames <N>` (evenly spaced from `0` to `duration` inclusive), as well as multi-frame composite **contact sheet / filmstrip PNG** output via `--contact-sheet` with configurable `--cols <N>` (default `4`), configurable tile width, and legible per-tile frame index & timestamp labels.
- **FR-010**: `vstudio render` MUST support `--show-pivots` to render visible group world-space pivots as high-contrast crosshair overlays (with optional labels) above the character artwork, and `--background <color|transparent>` to override the rig's default canvas background.
- **FR-011**: `vstudio render` MUST automatically create missing parent directories for `--out` and write output files atomically.
- **FR-012**: `vstudio patch <file>` MUST support safe semantic mutations scoped to the target document type:
  - **Rig**: `--set-transform`, `--set-pivot` (with optional `--compensate`), `--set-style`, `--set-visible`, `--rename`.
  - **Pose**: `--set-transform` (sparse upsert), `--remove-node`.
  - **Animation**: `--set-keyframe` (upsert by node/property/time with optional easing), `--delete-keyframe`, `--set-meta` (`duration`, `fps`, `loop`).
- **FR-013**: `vstudio patch` MUST apply all operations in an invocation as a single in-memory transaction, re-validate the resulting document against its schema (and prune empty pose overrides / empty animation tracks with sorted keyframes), refuse invalid patches before touching disk, support `--dry-run`, and persist valid patches atomically using deterministic 2-space JSON serialization (`serializeDocument`) while preserving all untouched fields and passthrough metadata.

### Key Entities

- **Target Scope**: A single Vector Studio document (`rig`, `pose`, `animation`), a character directory (containing `rig.vstudio.json` plus poses/animations), or a workspace directory containing multiple character directories.
- **Validation Diagnostic**: A structured issue attached to a file path, containing `severity` (`"error" | "warning"`), `code`, `path` (JSON path), and human-readable `message`.
- **Inspection Summary**: A token-bounded representation of a character or document—node tree summaries (omitting bulky path coordinates), clip metadata, and tracked/overridden node IDs.
- **Render Request & Contact Sheet**: A specification of target document, sampled timestamps, output format (`png` | `svg`), layout mode (single frame, multi-file directory, or gridded contact sheet with `cols` and tile labels), background override, and debug overlays (`showPivots`).
- **Semantic Patch Transaction**: An ordered list of typed edit operations applied to a single document in memory, producing either a schema-validated updated document (with diff/summary) or a rejected error report with zero disk side effects.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: `vstudio validate characters/` validates all bundled characters (`starter-mascot`, `monkeysee`) in under 1 second and catches 100% of schema violations, broken `rig` references, and orphaned `nodeId` references with actionable file and JSON paths.
- **SC-002**: `vstudio inspect characters/monkeysee` produces a complete hierarchical and clip summary in ≤ 10% of the character/token size of the raw `rig.vstudio.json` file, with zero raw SVG path strings in default output.
- **SC-003**: `vstudio render` produces crisp, valid PNGs and labeled contact sheets in under 2 seconds for a typical 8-frame mascot animation, visually matching the web editor's SVG rendering 1:1 (identical transforms, draw order, colors, and pivot positions).
- **SC-004**: `vstudio patch` applies rig, pose, and animation edits with zero unintended diffs on unrelated nodes or passthrough metadata, and `--set-pivot --compensate` preserves rendered world-space geometry within `< 0.01px` error on rotated/scaled groups.
- **SC-005**: A coding agent can complete a full autonomous visual feedback loop—`inspect` → `patch` → `validate` → `render --contact-sheet --show-pivots`—using only CLI commands and `--json` outputs without manually editing raw JSON or opening a browser.

## Assumptions

- **Shared Core Purity**: All schema validation, scene graph math, pivot compensation, pose/animation evaluation, SVG generation, and deterministic serialization live in pure UI-independent modules under `src/core/`, shared directly by both the web editor and the `vstudio` CLI (per Constitution Principle VI).
- **Headless Rasterization Without a Browser**: PNG rendering runs purely headlessly in Node.js (converting the deterministic SVG output to PNG without requiring Chromium, Playwright, or a running Vite dev server), keeping CLI startup fast and CI/sandbox friendly.
- **Local Filesystem Scope**: Unlike the web editor's HTTP file-sync bridge (which restricts writes to `characters/`), the `vstudio` CLI operates like standard developer CLIs (`eslint`, `prettier`) on any local file or directory path passed by the user/agent.
- **No Schema Version Bump**: Feature `002` operates fully on `schemaVersion: "1.0"` rig, pose, and animation files without altering file schemas.

## Clarifications

### Session 2026-12-31 (Autonomous Clarification Pass 1 & Pass 2)

- **Exit Code Contract**:
  - `0`: Success (valid files, inspection printed, render written, or patch applied/dry-run succeeded).
  - `1`: Domain failure (schema error, broken `rig` reference, warning under `--strict`, or invalid/rejected patch).
  - `2`: Usage or I/O failure (unknown/conflicting flags, invalid numeric arguments like negative timestamps or `--frames 0`, missing input file, empty directory with no Vector Studio files, or file-type/flag mismatch).
- **`--json` Stdout Purity & Error Routing**:
  - When `--json` is passed, `stdout` MUST contain exclusively one valid JSON payload for all domain outcomes (exit `0` and exit `1`) so callers can reliably pipe to `jq` or `JSON.parse`.
  - Exit `2` (usage/IO) errors write a concise diagnostic to `stderr` and nothing to `stdout`.
  - Non-fatal warnings (e.g., timestamp > `duration` during `render`, or orphaned `nodeId` during `patch` without `--strict`) are included in the JSON `warnings` array when `--json` is set, or printed to `stderr` in human mode.
- **Relative Path Resolution**:
  - CLI positional targets (`<target>`) and `--out <path>` resolve relative to `process.cwd()`.
  - The `rig` field inside `.pose.json` and `.anim.json` ALWAYS resolves relative to the directory containing that pose or animation file (`path.dirname(clipPath)`), never `cwd`.
- **Target Auto-Detection & Discovery**:
  - Single files are classified by filename suffix (`*.vstudio.json`, `*.pose.json`, `*.anim.json`) with fallback to the parsed JSON `type` field (`"rig" | "pose" | "animation"`).
  - A directory containing `rig.vstudio.json` is treated as a character folder; a directory without a direct `rig.vstudio.json` is scanned for character subdirectories (and standalone Vector Studio files). If zero Vector Studio files are found, the CLI exits with code `2`.
- **Render Sampling, Defaults & Multi-Frame Output**:
  - `--time`, `--times`, and `--frames` are mutually exclusive (combining them exits `2`).
  - On a `rig` or `.pose.json`, passing animation sampling flags (`--time`, `--times`, `--frames`, `--contact-sheet`) fails with exit code `2`.
  - On a `.anim.json`, omitting all sampling flags defaults to `--time 0` (single frame), EXCEPT when `--contact-sheet` is passed, in which case it defaults to `--frames 8`.
  - `--frames N` samples `[0]` for `N = 1`, and `t_i = (i / (N - 1)) * duration` for `i = 0..N-1` when `N >= 2` (inclusive of start `0` and end `duration`).
  - Output format is inferred from `--format png|svg` if provided, otherwise from the `--out` file extension (`.svg` → SVG, `.png` or directory → PNG). `--contact-sheet` always outputs PNG (passing `--format svg --contact-sheet` exits `2`).
  - Requesting multiple frames without `--contact-sheet` requires `--out` to be a directory (writing `frame-000.png`, `frame-001.png`, ...) or a filename template containing `%d` (e.g., `out/wave-%d.png`); passing a plain `.png` filename without `--contact-sheet` exits `2` with a clear hint.
  - Missing parent directories for `--out` are created automatically (`mkdir -p`).
- **Contact Sheet Sizing & Pivot Overlay**:
  - Contact sheets default to `--cols 4` and a default tile width of `320px` (preserving canvas aspect ratio, configurable via `--tile-width <px>`) with a crisp label bar per tile (`#0  t=0.00s`) so sheets remain sharp and token-efficient for vision models.
  - Single-frame PNG renders default to the rig's native `canvas.width × canvas.height` (scalable via `--scale <factor>` or `--width <px>`).
  - `--show-pivots` renders world-space crosshair + dot markers for every visible `GroupNode` (with distinct amber/gold root styling so the root origin is distinguishable from character joints) above the artwork, with compact `id` labels enabled by default on standalone single-frame renders and disabled by default on contact sheets (overridable via `--pivot-labels` / `--no-pivot-labels`).
- **Patch Syntax, Atomicity & Round-Trip Semantics**:
  - Key-value option payloads use concise comma-separated `key=value` syntax (e.g., `--set-transform right_arm rotation=-45,x=10`, `--set-pivot right_arm x=120,y=180 --compensate`, `--set-style torso_body fill=#ff0000,strokeWidth=3`, `--set-keyframe node=right_arm,prop=rotation,time=0.4,value=-125,easing=easeInOut`), repeatable in a single command.
  - All patch operations in one command execute as an atomic in-memory transaction; if any operation fails or post-patch Zod validation fails, disk is untouched and exit code is `1`.
  - `--set-keyframe` matches existing keyframes within time tolerance `1e-6` seconds (upserting value/easing in place) and sorts keyframes ascending via `pruneAnimationDocument`. `--delete-keyframe` fails with exit `1` if no keyframe matches within `1e-6` seconds.
  - `--dry-run` computes and validates the full patched document and outputs a concise summary/diff (or JSON when `--json` is passed) without writing to disk.
  - Disk writes use atomic temp-file + rename with `serializeDocument` (2-space indentation, trailing newline, preserving passthrough fields), ensuring compatibility with the web editor's live file watcher.
- **Inspect Output Conciseness**:
  - Default human `inspect` output omits identity rest-transform components (showing only non-default `x`, `y`, `rot`, `scale`, `opacity`), shows shape geometry as compact kind tags (`shape:path`, `shape:circle`), and never prints raw SVG `d` or `points` strings unless `--node <id> --full-geometry` is explicitly requested.
