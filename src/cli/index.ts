import { parseCliArgs } from "./args";
import { runExportCommand } from "./commands/export";
import { runInspectCommand } from "./commands/inspect";
import { runPatchCommand } from "./commands/patch";
import { runRenderCommand } from "./commands/render";
import { runValidateCommand } from "./commands/validate";
import {
  CliError,
  EXIT_OK,
  EXIT_USAGE_ERROR,
  type CliIo,
  type ExitCode,
  type SubcommandName,
} from "./types";

export const CLI_VERSION = "0.1.0";

const GLOBAL_HELP = `vstudio ${CLI_VERSION} — Vector Studio Agent CLI

Usage:
  vstudio <command> [options]

Commands:
  validate <target>    Validate rig, pose, or animation files (file, character dir, or workspace)
  inspect  <target>    Compact semantic summary of a character, rig, pose, animation, or node
  render   <target>    Render standalone PNG/SVG frames or multi-frame contact sheets headlessly
  export   <anim>      Export animations to Spritesheet (PNG + JSON), Animated GIF, or Standalone HTML
  patch    <file>      Apply atomic, schema-validated semantic edits to a rig, pose, or animation

Global options:
  --json               Emit machine-readable JSON on stdout
  -h, --help           Show help for vstudio or a subcommand
  -v, --version        Show version number

Run \`vstudio <command> --help\` for command-specific options.
`;

const SUBCOMMAND_HELP: Record<SubcommandName, string> = {
  validate: `Usage: vstudio validate <target> [--strict] [--json]

Validate a single file, character folder, or workspace directory against
Vector Studio v1.0 schemas, duplicate node IDs, swap-slot invariants,
clipBy targets/cycles, rotation limits, IK chains, curve deformers,
cubic-bezier easing curves, stepHold values, relative rig paths, and
orphaned nodeId/variant references.

Options:
  --strict             Promote warnings (orphaned nodeIds, empty slots, invalid slot targets, orphaned variants, degenerate/inactive clip targets, degenerate IK bones, inactive deformer bones) to errors (exit 1)
  --json               Emit ValidateJsonOutput on stdout
  -h, --help           Show this help message
`,
  inspect: `Usage: vstudio inspect <target> [--node <id>] [--full-geometry] [--json]

Print a compact, token-efficient summary of a character folder, rig (with swap
slots, variants, rotation limits, deformers, and IK chains), pose, or animation
(including stepHold and custom cubic-bezier easings) without dumping raw SVG path data.

Options:
  --node <id>          Inspect a single rig node in detail (rig/character targets only)
  --full-geometry      Include raw geometry payload (path d / polygon points)
  --json               Emit Inspect*JsonOutput on stdout
  -h, --help           Show this help message
`,
  render: `Usage: vstudio render <target> --out <path> [options]

Render a rig, pose, or animation headlessly to PNG or SVG frames, or a
labeled multi-frame contact sheet with optional world-space pivot overlays
and onion-skin ghost frames.

Options:
  -o, --out <path>         Output file path, directory, or printf template (%d) (required)
  --format <png|svg>       Output format (default: inferred from --out or png)
  --scale <factor>         Raster scale factor (exclusive with --width)
  --width <px>             Raster output width in pixels (exclusive with --scale)
  --background <color>     Override canvas background (e.g. transparent, #ffffff)
  --time <seconds>         Single animation timestamp (default: 0)
  --times <t1,t2,...>      Comma-separated animation timestamps
  --frames <N>             Sample N evenly spaced animation frames across [0, duration]
  --contact-sheet          Compose sampled frames into a single labeled PNG grid
  --cols <N>               Contact sheet columns (default: 4)
  --tile-width <px>        Contact sheet tile width in pixels (default: 320)
  --show-pivots            Overlay evaluated world-space group pivots above artwork
  --pivot-labels           Show node ID labels next to pivot crosshairs
  --no-pivot-labels        Hide node ID labels next to pivot crosshairs
  --onion-skin             Render tinted before/after ghost frames behind active animation frame
  --onion-before <0..5>    Previous ghost frame count (default: 2; implies --onion-skin)
  --onion-after <0..5>     Next ghost frame count (default: 1; implies --onion-skin)
  --onion-mode <mode>      Ghost sampling mode: keyframes | frames (default: keyframes; implies --onion-skin)
  --onion-opacity <0..1>   Base opacity for closest ghost in (0, 1] (default: 0.35; implies --onion-skin)
  --json                   Emit RenderJsonOutput on stdout
  -h, --help               Show this help message
`,
  export: `Usage: vstudio export <anim.json> --format <gif|spritesheet|runtime> --out <path> [options]

Export an animation clip headlessly to multi-format production assets:
  - spritesheet: Packed PNG spritesheet + companion <out>.atlas.json metadata
  - gif:         Animated GIF89a (pure-JS gifenc, transparent or opaque)
  - runtime:     Self-contained standalone HTML5/SVG web player (< 5 KB inline JS)

Options:
  --format <fmt>           Output format: gif | spritesheet | runtime (required)
  -o, --out <path>         Output file path (auto-creates parent dirs; required)
  --fps <n>                Override sampling FPS (default: animation.fps)
  --scale <factor>         Raster scale factor (exclusive with --width)
  --width <px>             Tile/frame width in pixels (exclusive with --scale)
  --frames <N>             Explicit frame count override (max 600)
  --cols <N>               Spritesheet grid columns (default: 4)
  --padding <px>           Spritesheet inter-tile padding in pixels (default: 0)
  --background <color>     Background override (e.g. transparent, #ffffff)
  --json                   Emit ExportJsonOutput on stdout
  -h, --help               Show this help message
`,
  patch: `Usage: vstudio patch <file> [--dry-run] [--strict] [--json] <patch-ops...>

Apply atomic, schema-validated semantic edits to a rig, pose, or animation file.

Rig operations:
  --set-transform <nodeId> <k=v,...>   Update x, y, rotation, scaleX, scaleY, opacity, zIndex
  --set-pivot <nodeId> <x=X,y=Y>       Update node pivot
  --compensate                         Keep geometry stationary on --set-pivot
  --set-style <nodeId> <k=v,...>       Update shape fill, stroke, strokeWidth, strokeLinecap, strokeLinejoin
  --set-visible <nodeId> <true|false>  Update node visibility
  --rename <nodeId> <newName>          Update node name
  --set-variant <nodeId>=<variantId>   Update activeVariant on a swap-slot group
  --set-clip <nodeId>=<shapeId|none>   Set or clear clipBy vector clip mask on a node
  --set-rotation-limit <nodeId>=<min>,<max>|none
                                       Set or clear joint rotation limits on a group node
  --set-translate-lock <nodeId>=<true|false|default>
                                       Set or clear Pose/Animation translation lock on a group node
  --add-ik <id>:<upper>:<lower>:<effector>[:1|-1]
                                       Add a 2-bone analytical IK chain (default bend: 1)
  --remove-ik <id>                     Remove an IK chain by id
  --set-deformer <shapeId>=<b1,b2,...>[:<falloff>]|none
                                       Attach or clear a curve/bone LBS deformer on a path shape
  --set-path <nodeId>=<d>              Replace SVG path data on a path shape node (validated)
  --convert-to-path <nodeId>           Convert a primitive shape node to an equivalent path
  --add-shape <parent>:<kind>:<id>[:<k=v,...>]
                                       Add a shape (rect|circle|ellipse|polygon|line|path) under a group
  --delete-node <nodeId>               Delete a non-root node/subtree (repairs slots, clipBy, IK, deformers)

Pose operations:
  --set-transform <nodeId> <k=v,...>   Upsert sparse transform override (including zIndex)
  --set-variant <nodeId>=<variantId>   Upsert swap-slot variant override
  --remove-node <nodeId>               Remove node override entry
  --mirror                             Mirror pose left↔right using referenced rig
  --solve-ik <chainId>=<x>,<y> [--bend 1|-1]
                                       Solve 2-bone IK to world target and write FK rotation overrides
  --move-with-pins <nodeId>=<x>,<y> --pin-ik <chainId>[@<wx>,<wy>] [--keep-level]
                                       Move node while re-solving pinned IK chains (and optional level effectors)

Animation operations:
  --set-keyframe node=<id>,prop=<p>,time=<t>,value=<v>[,easing=<e>]
                                       prop: x, y, rotation, scaleX, scaleY, opacity, zIndex, or variant
                                       easing: linear, easeIn, easeOut, easeInOut, step, or cubic-bezier(x1,y1,x2,y2)
  --delete-keyframe node=<id>,prop=<p>,time=<t>
  --set-meta <k=v,...>                 Update duration, fps, loop, stepHold
  --set-step-hold <N>                  Set "Animate on Ns" stepping (1 clears stepHold; 2 = on 2s; 3 = on 3s)
  --bake-step-hold <N>                 Bake numeric tracks into deduplicated "step" keyframes on Ns (N >= 2)
  --bake-spring <follower>:<driver>[:stiffness=...,damping=...,amplitude=...,lag=...]
                                       Bake damped spring follow-through rotation keyframes onto follower group
  --apply-pose <posePath>@<time>       Stamp a saved .pose.json into animation at <time> (repeatable)
  --mirror --time <seconds>            Mirror evaluated animation frame left↔right at <seconds>
  --solve-ik <chainId>=<x>,<y> [--bend 1|-1] --time <seconds>
                                       Solve 2-bone IK at <seconds> and write FK rotation keyframes
  --move-with-pins <nodeId>=<x>,<y> --pin-ik <chainId>[@<wx>,<wy>] [--keep-level] --time <seconds>
                                       Move node at <seconds> while re-solving pinned IK chains
  --easing <e>                         Override numeric easing (named or cubic-bezier) for preceding op

Options:
  --dry-run            Validate and report changes without writing to disk
  --strict             Treat orphaned nodeId/variant/slot warnings as errors (exit 1)
  --json               Emit PatchJsonOutput on stdout
  -h, --help           Show this help message
`,
};

export async function runCli(
  argv: string[],
  ioOverride?: Partial<CliIo>,
): Promise<ExitCode> {
  const io: CliIo = {
    stdout: ioOverride?.stdout ?? ((text) => process.stdout.write(text)),
    stderr: ioOverride?.stderr ?? ((text) => process.stderr.write(text)),
    cwd: ioOverride?.cwd ?? process.cwd(),
  };

  try {
    const parsed = parseCliArgs(argv);

    if (parsed.command === "help") {
      io.stdout(
        parsed.subcommand ? SUBCOMMAND_HELP[parsed.subcommand] : GLOBAL_HELP,
      );
      return EXIT_OK;
    }

    if (parsed.command === "version") {
      io.stdout(`${CLI_VERSION}\n`);
      return EXIT_OK;
    }

    if (parsed.help) {
      io.stdout(SUBCOMMAND_HELP[parsed.command]);
      return EXIT_OK;
    }

    switch (parsed.command) {
      case "validate":
        return await runValidateCommand(parsed, io);
      case "inspect":
        return await runInspectCommand(parsed, io);
      case "render":
        return await runRenderCommand(parsed, io);
      case "patch":
        return await runPatchCommand(parsed, io);
      case "export":
        return await runExportCommand(parsed, io);
    }
  } catch (err) {
    if (err instanceof CliError) {
      io.stderr(`Error: ${err.message}\n`);
      if (err.usageHint) {
        io.stderr(`${err.usageHint}\n`);
      }
      return err.exitCode;
    }
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: ${message}\n`);
    return EXIT_USAGE_ERROR;
  }
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const code = await runCli(argv);
  process.exitCode = code;
}
