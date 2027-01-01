import { describe, expect, it } from "vitest";
import {
  parseCliArgs,
  parseKeyValuePairs,
  parsePatchArgs,
  parseRenderArgs,
} from "../../src/cli/args";
import { runCli } from "../../src/cli/index";
import { CliError, EXIT_OK, EXIT_USAGE_ERROR } from "../../src/cli/types";

function expectUsageError(fn: () => unknown): CliError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(CliError);
    expect((err as CliError).exitCode).toBe(EXIT_USAGE_ERROR);
    return err as CliError;
  }
  throw new Error("Expected CliError with exitCode 2");
}

describe("CLI argument parsing", () => {
  it("parses help and version flags", () => {
    expect(parseCliArgs([])).toEqual({ command: "help" });
    expect(parseCliArgs(["--help"])).toEqual({ command: "help" });
    expect(parseCliArgs(["help", "validate"])).toEqual({
      command: "help",
      subcommand: "validate",
    });
    expect(parseCliArgs(["--version"])).toEqual({ command: "version" });
  });

  it("rejects unknown subcommand with exit code 2", () => {
    const err = expectUsageError(() => parseCliArgs(["unknown-cmd"]));
    expect(err.message).toMatch(/Unknown command/);
  });

  it("parses validate arguments including global --json before subcommand", () => {
    expect(
      parseCliArgs(["validate", "characters/", "--strict", "--json"]),
    ).toEqual({
      command: "validate",
      target: "characters/",
      strict: true,
      json: true,
      help: false,
    });

    expect(parseCliArgs(["--json", "validate", "characters/"])).toEqual({
      command: "validate",
      target: "characters/",
      strict: false,
      json: true,
      help: false,
    });
  });

  it("rejects missing target or unknown flags on validate", () => {
    expectUsageError(() => parseCliArgs(["validate"]));
    expectUsageError(() => parseCliArgs(["validate", "a", "b"]));
    expectUsageError(() => parseCliArgs(["validate", "a", "--bogus"]));
  });

  it("parses inspect arguments", () => {
    expect(
      parseCliArgs([
        "inspect",
        "characters/monkeysee",
        "--node",
        "right_arm",
        "--full-geometry",
        "--json",
      ]),
    ).toEqual({
      command: "inspect",
      target: "characters/monkeysee",
      node: "right_arm",
      fullGeometry: true,
      json: true,
      help: false,
    });

    expectUsageError(() => parseCliArgs(["inspect"]));
    expectUsageError(() => parseCliArgs(["inspect", "a", "--node", "   "]));
  });

  it("parses render arguments and enforces conflict rules", () => {
    const parsed = parseRenderArgs([
      "wave.anim.json",
      "--out",
      "tmp/sheet.png",
      "--frames",
      "6",
      "--contact-sheet",
      "--cols",
      "3",
      "--tile-width",
      "240",
      "--show-pivots",
      "--no-pivot-labels",
      "--json",
    ]);
    expect(parsed.frames).toBe(6);
    expect(parsed.contactSheet).toBe(true);
    expect(parsed.cols).toBe(3);
    expect(parsed.tileWidth).toBe(240);
    expect(parsed.showPivots).toBe(true);
    expect(parsed.pivotLabels).toBe(false);

    // Missing --out
    expectUsageError(() => parseRenderArgs(["rig.vstudio.json"]));
    // --scale + --width conflict
    expectUsageError(() =>
      parseRenderArgs([
        "rig.vstudio.json",
        "--out",
        "out.png",
        "--scale",
        "2",
        "--width",
        "512",
      ]),
    );
    // --scale + --contact-sheet conflict
    expectUsageError(() =>
      parseRenderArgs([
        "wave.anim.json",
        "--out",
        "out.png",
        "--contact-sheet",
        "--scale",
        "2",
      ]),
    );
    // --format svg + --contact-sheet conflict
    expectUsageError(() =>
      parseRenderArgs([
        "wave.anim.json",
        "--out",
        "out.svg",
        "--format",
        "svg",
        "--contact-sheet",
      ]),
    );
    // --cols without --contact-sheet
    expectUsageError(() =>
      parseRenderArgs(["wave.anim.json", "--out", "out.png", "--cols", "3"]),
    );
    // --time + --frames conflict
    expectUsageError(() =>
      parseRenderArgs([
        "wave.anim.json",
        "--out",
        "out.png",
        "--time",
        "0.5",
        "--frames",
        "4",
      ]),
    );
    // --pivot-labels + --no-pivot-labels conflict
    expectUsageError(() =>
      parseRenderArgs([
        "rig.vstudio.json",
        "--out",
        "out.png",
        "--pivot-labels",
        "--no-pivot-labels",
      ]),
    );
    // Non-positive --frames
    expectUsageError(() =>
      parseRenderArgs(["wave.anim.json", "--out", "out.png", "--frames", "0"]),
    );
  });

  it("parses comma-separated key=value pairs strictly", () => {
    expect(parseKeyValuePairs("rotation=-45,x=10.5", "--set-transform")).toEqual(
      { rotation: "-45", x: "10.5" },
    );
    expectUsageError(() => parseKeyValuePairs("", "--set-transform"));
    expectUsageError(() => parseKeyValuePairs("rotation", "--set-transform"));
    expectUsageError(() => parseKeyValuePairs("x=1,", "--set-transform"));
    expectUsageError(() => parseKeyValuePairs("=1", "--set-transform"));
  });

  it("parses repeatable patch operations and --compensate binding", () => {
    const parsed = parsePatchArgs([
      "rig.vstudio.json",
      "--set-pivot",
      "right_arm",
      "x=120,y=180",
      "--compensate",
      "--set-transform",
      "right_arm",
      "rotation=-30",
      "--set-visible",
      "hat",
      "false",
      "--dry-run",
      "--json",
    ]);

    expect(parsed.file).toBe("rig.vstudio.json");
    expect(parsed.dryRun).toBe(true);
    expect(parsed.json).toBe(true);
    expect(parsed.ops).toEqual([
      {
        kind: "set-pivot",
        nodeId: "right_arm",
        pairs: { x: "120", y: "180" },
        compensate: true,
      },
      {
        kind: "set-transform",
        nodeId: "right_arm",
        pairs: { rotation: "-30" },
      },
      {
        kind: "set-visible",
        nodeId: "hat",
        value: false,
      },
    ]);

    // Global --compensate before first --set-pivot applies to all --set-pivot ops
    const globalComp = parsePatchArgs([
      "rig.vstudio.json",
      "--compensate",
      "--set-pivot",
      "a",
      "x=1,y=2",
      "--set-pivot",
      "b",
      "x=3,y=4",
    ]);
    expect(globalComp.ops).toEqual([
      { kind: "set-pivot", nodeId: "a", pairs: { x: "1", y: "2" }, compensate: true },
      { kind: "set-pivot", nodeId: "b", pairs: { x: "3", y: "4" }, compensate: true },
    ]);

    // --compensate without --set-pivot -> exit 2
    expectUsageError(() =>
      parsePatchArgs([
        "rig.vstudio.json",
        "--compensate",
        "--set-transform",
        "a",
        "x=1",
      ]),
    );

    // Zero patch ops -> exit 2
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json"]));
  });

  it("keeps stdout empty on exit 2 errors in runCli", async () => {
    let stdout = "";
    let stderr = "";
    const code = await runCli(["validate", "--bogus", "--json"], {
      stdout: (s) => {
        stdout += s;
      },
      stderr: (s) => {
        stderr += s;
      },
    });
    expect(code).toBe(EXIT_USAGE_ERROR);
    expect(stdout).toBe("");
    expect(stderr).toMatch(/Error:/);

    let helpOut = "";
    const helpCode = await runCli(["--help"], {
      stdout: (s) => {
        helpOut += s;
      },
      stderr: () => {},
    });
    expect(helpCode).toBe(EXIT_OK);
    expect(helpOut).toContain("vstudio");
  });

  it("parses repeatable --set-variant <nodeId>=<variantId> and rejects malformed pairs", () => {
    const parsed = parsePatchArgs([
      "rig.vstudio.json",
      "--set-variant",
      "eyes=eyes_happy",
      "--set-variant",
      "mouth=mouth_open",
    ]);
    expect(parsed.ops).toEqual([
      { kind: "set-variant", nodeId: "eyes", variantId: "eyes_happy" },
      { kind: "set-variant", nodeId: "mouth", variantId: "mouth_open" },
    ]);

    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-variant"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-variant", "eyes"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-variant", "=eyes_happy"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-variant", "eyes="]));
  });

  it("parses repeatable --set-clip <nodeId>=<shapeId|none> and zIndex transform/keyframe args", () => {
    const parsed = parsePatchArgs([
      "rig.vstudio.json",
      "--set-clip",
      "left_eye_pupil=left_eye_sclera",
      "--set-clip",
      "right_eye_pupil=none",
      "--set-transform",
      "tail_base",
      "zIndex=-1",
      "--set-keyframe",
      "node=tail_base,prop=zIndex,time=0.5,value=1,easing=step",
    ]);
    expect(parsed.ops).toEqual([
      { kind: "set-clip", nodeId: "left_eye_pupil", clipBy: "left_eye_sclera" },
      { kind: "set-clip", nodeId: "right_eye_pupil", clipBy: null },
      { kind: "set-transform", nodeId: "tail_base", pairs: { zIndex: "-1" } },
      {
        kind: "set-keyframe",
        pairs: {
          node: "tail_base",
          prop: "zIndex",
          time: "0.5",
          value: "1",
          easing: "step",
        },
      },
    ]);

    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-clip"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-clip", "pupil"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-clip", "=sclera"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-clip", "pupil="]));
  });

  it("parses repeatable --set-path, --convert-to-path, --add-shape, and --delete-node and rejects malformed usage", () => {
    const parsed = parsePatchArgs([
      "rig.vstudio.json",
      "--add-shape",
      "head:rect:badge",
      "--add-shape",
      "head:circle:dot:cx=10,cy=20,r=5,name=Dot",
      "--convert-to-path",
      "badge",
      "--set-path",
      "badge=M 0 0 L 10 0 L 10 10 Z",
      "--delete-node",
      "dot",
    ]);

    expect(parsed.ops).toEqual([
      {
        kind: "add-shape",
        parentGroupId: "head",
        shapeKind: "rect",
        id: "badge",
        attrs: {},
      },
      {
        kind: "add-shape",
        parentGroupId: "head",
        shapeKind: "circle",
        id: "dot",
        attrs: { cx: "10", cy: "20", r: "5", name: "Dot" },
      },
      { kind: "convert-to-path", nodeId: "badge" },
      { kind: "set-path", nodeId: "badge", d: "M 0 0 L 10 0 L 10 10 Z" },
      { kind: "delete-node", nodeId: "dot" },
    ]);

    // Malformed --set-path
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-path"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-path", "nodeOnly"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-path", "=M 0 0"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--set-path", "node="]));

    // Malformed --convert-to-path
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--convert-to-path"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--convert-to-path", "   "]));

    // Malformed --add-shape
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--add-shape"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--add-shape", "root:rect"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--add-shape", ":rect:id"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--add-shape", "root::id"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--add-shape", "root:rect:"]));
    expectUsageError(() =>
      parsePatchArgs(["rig.vstudio.json", "--add-shape", "root:rect:id:badpair"]),
    );

    // Malformed --delete-node
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--delete-node"]));
    expectUsageError(() => parsePatchArgs(["rig.vstudio.json", "--delete-node", "  "]));
  });

  it("parses render --onion-* flags with implicit enablement and rejects out-of-range values", () => {
    const basic = parseRenderArgs([
      "wave.anim.json",
      "--out",
      "out.png",
      "--onion-skin",
    ]);
    expect(basic.onionSkin).toBe(true);
    expect(basic.onionBefore).toBeUndefined();

    const implicit = parseRenderArgs([
      "wave.anim.json",
      "--out",
      "out.png",
      "--onion-before",
      "3",
      "--onion-after",
      "0",
      "--onion-mode",
      "frames",
      "--onion-opacity",
      "0.5",
    ]);
    expect(implicit.onionSkin).toBe(true);
    expect(implicit.onionBefore).toBe(3);
    expect(implicit.onionAfter).toBe(0);
    expect(implicit.onionMode).toBe("frames");
    expect(implicit.onionOpacity).toBe(0.5);

    // Out-of-range / invalid values -> exit 2
    expectUsageError(() =>
      parseRenderArgs(["a.anim.json", "--out", "o.png", "--onion-before", "6"]),
    );
    expectUsageError(() =>
      parseRenderArgs(["a.anim.json", "--out", "o.png", "--onion-before", "-1"]),
    );
    expectUsageError(() =>
      parseRenderArgs(["a.anim.json", "--out", "o.png", "--onion-after", "1.5"]),
    );
    expectUsageError(() =>
      parseRenderArgs(["a.anim.json", "--out", "o.png", "--onion-mode", "steps"]),
    );
    expectUsageError(() =>
      parseRenderArgs(["a.anim.json", "--out", "o.png", "--onion-opacity", "0"]),
    );
    expectUsageError(() =>
      parseRenderArgs(["a.anim.json", "--out", "o.png", "--onion-opacity", "1.2"]),
    );
  });

  it("parses patch --apply-pose (including @ in path), --easing, --mirror, and --time", () => {
    const parsed = parsePatchArgs([
      "wave.anim.json",
      "--apply-pose",
      "dir/@team/cheer.pose.json@0.5",
      "--easing",
      "easeOut",
      "--apply-pose",
      "poses/rest.pose.json@1.0",
      "--mirror",
      "--time",
      "1.5",
      "--easing",
      "easeInOut",
    ]);

    expect(parsed.ops).toEqual([
      {
        kind: "apply-pose",
        posePath: "dir/@team/cheer.pose.json",
        time: 0.5,
        easing: "easeOut",
      },
      {
        kind: "apply-pose",
        posePath: "poses/rest.pose.json",
        time: 1.0,
      },
      {
        kind: "mirror",
        time: 1.5,
        easing: "easeInOut",
      },
    ]);

    // Malformed --apply-pose / --easing / --time -> exit 2
    expectUsageError(() =>
      parsePatchArgs(["a.anim.json", "--apply-pose", "no-at-sign.pose.json"]),
    );
    expectUsageError(() =>
      parsePatchArgs(["a.anim.json", "--apply-pose", "@0.5"]),
    );
    expectUsageError(() =>
      parsePatchArgs(["a.anim.json", "--apply-pose", "p.pose.json@-1"]),
    );
    expectUsageError(() =>
      parsePatchArgs(["a.anim.json", "--apply-pose", "p.pose.json@abc"]),
    );
    expectUsageError(() =>
      parsePatchArgs(["a.anim.json", "--apply-pose", "p.pose.json@0.5", "--easing", "bounce"]),
    );
    expectUsageError(() =>
      parsePatchArgs(["a.anim.json", "--time", "0.5", "--set-meta", "fps=30"]),
    );
    expectUsageError(() =>
      parsePatchArgs(["a.anim.json", "--easing", "linear", "--set-meta", "fps=30"]),
    );
  });

  it("parses --set-rotation-limit, --add-ik, --remove-ik, --set-deformer, --solve-ik, and --bend and rejects malformed syntax", () => {
    const rigParsed = parsePatchArgs([
      "rig.vstudio.json",
      "--set-rotation-limit",
      "left_forearm=-45,145",
      "--set-rotation-limit",
      "right_forearm=none",
      "--add-ik",
      "left_arm_ik:left_upper_arm:left_forearm:left_hand:1",
      "--add-ik",
      "right_arm_ik:right_upper_arm:right_forearm:right_hand:-1",
      "--remove-ik",
      "old_ik",
      "--set-deformer",
      "tail_path=tail_base,tail_mid,tail_tip:1.25",
      "--set-deformer",
      "cape_path=none",
    ]);
    expect(rigParsed.ops).toEqual([
      { kind: "set-rotation-limit", nodeId: "left_forearm", limit: { min: -45, max: 145 } },
      { kind: "set-rotation-limit", nodeId: "right_forearm", limit: null },
      {
        kind: "add-ik",
        id: "left_arm_ik",
        upperId: "left_upper_arm",
        lowerId: "left_forearm",
        effectorId: "left_hand",
        bendDirection: 1,
      },
      {
        kind: "add-ik",
        id: "right_arm_ik",
        upperId: "right_upper_arm",
        lowerId: "right_forearm",
        effectorId: "right_hand",
        bendDirection: -1,
      },
      { kind: "remove-ik", chainId: "old_ik" },
      {
        kind: "set-deformer",
        nodeId: "tail_path",
        boneIds: ["tail_base", "tail_mid", "tail_tip"],
        falloff: 1.25,
      },
      { kind: "set-deformer", nodeId: "cape_path", boneIds: null },
    ]);

    const animParsed = parsePatchArgs([
      "wave.anim.json",
      "--solve-ik",
      "left_arm_ik=150,260",
      "--bend",
      "-1",
      "--time",
      "0.5",
      "--easing",
      "easeOut",
    ]);
    expect(animParsed.ops).toEqual([
      {
        kind: "solve-ik",
        chainId: "left_arm_ik",
        target: { x: 150, y: 260 },
        bendDirection: -1,
        time: 0.5,
        easing: "easeOut",
      },
    ]);

    // Exit 2 usage errors
    expectUsageError(() => parsePatchArgs(["r.vstudio.json", "--set-rotation-limit", "bad"]));
    expectUsageError(() => parsePatchArgs(["r.vstudio.json", "--set-rotation-limit", "n=abc,10"]));
    expectUsageError(() => parsePatchArgs(["r.vstudio.json", "--add-ik", "a:b:c"]));
    expectUsageError(() => parsePatchArgs(["r.vstudio.json", "--add-ik", "a:b:c:d:2"]));
    expectUsageError(() => parsePatchArgs(["r.vstudio.json", "--remove-ik", "  "]));
    expectUsageError(() => parsePatchArgs(["r.vstudio.json", "--set-deformer", "no_eq"]));
    expectUsageError(() => parsePatchArgs(["r.vstudio.json", "--set-deformer", "s=b1,b2:notnum"]));
    expectUsageError(() => parsePatchArgs(["p.pose.json", "--solve-ik", "chain=100"]));
    expectUsageError(() => parsePatchArgs(["p.pose.json", "--bend", "1"]));
    expectUsageError(() =>
      parsePatchArgs(["p.pose.json", "--solve-ik", "c=10,20", "--bend", "1", "--bend", "-1"]),
    );
    expectUsageError(() =>
      parsePatchArgs(["p.pose.json", "--solve-ik", "c=10,20", "--bend", "0"]),
    );
  });

  it("parses --set-translate-lock, --move-with-pins, --pin-ik (with & without @wx,wy), and --keep-level and rejects malformed usage", () => {
    const rigParsed = parsePatchArgs([
      "rig.vstudio.json",
      "--set-translate-lock",
      "head=true",
      "--set-translate-lock",
      "left_leg=false",
      "--set-translate-lock",
      "torso=default",
    ]);
    expect(rigParsed.ops).toEqual([
      { kind: "set-translate-lock", nodeId: "head", lockTranslate: true },
      { kind: "set-translate-lock", nodeId: "left_leg", lockTranslate: false },
      { kind: "set-translate-lock", nodeId: "torso", lockTranslate: null },
    ]);

    const poseParsed = parsePatchArgs([
      "crouch.pose.json",
      "--move-with-pins",
      "body_root=0,24",
      "--pin-ik",
      "left_leg_ik",
      "--pin-ik",
      "right_leg_ik@276,398",
      "--keep-level",
    ]);
    expect(poseParsed.ops).toEqual([
      {
        kind: "move-with-pins",
        nodeId: "body_root",
        target: { x: 0, y: 24 },
        pins: [
          { chainId: "left_leg_ik" },
          { chainId: "right_leg_ik", targetWorld: { x: 276, y: 398 } },
        ],
        keepLevel: true,
      },
    ]);

    const animParsed = parsePatchArgs([
      "celebrate.anim.json",
      "--move-with-pins",
      "body_root=0,18",
      "--pin-ik",
      "left_leg_ik@224,398",
      "--keep-level",
      "--time",
      "0.28",
      "--easing",
      "easeInOut",
    ]);
    expect(animParsed.ops).toEqual([
      {
        kind: "move-with-pins",
        nodeId: "body_root",
        target: { x: 0, y: 18 },
        pins: [{ chainId: "left_leg_ik", targetWorld: { x: 224, y: 398 } }],
        keepLevel: true,
        time: 0.28,
        easing: "easeInOut",
      },
    ]);

    // Exit 2 usage errors
    expectUsageError(() => parsePatchArgs(["r.vstudio.json", "--set-translate-lock", "head"]));
    expectUsageError(() => parsePatchArgs(["r.vstudio.json", "--set-translate-lock", "head=yes"]));
    expectUsageError(() => parsePatchArgs(["r.vstudio.json", "--set-translate-lock", "=true"]));
    expectUsageError(() => parsePatchArgs(["p.pose.json", "--move-with-pins", "body_root=0,24"])); // zero --pin-ik
    expectUsageError(() => parsePatchArgs(["p.pose.json", "--move-with-pins", "body_root=abc,24", "--pin-ik", "l"]));
    expectUsageError(() => parsePatchArgs(["p.pose.json", "--pin-ik", "left_leg_ik"])); // without --move-with-pins
    expectUsageError(() => parsePatchArgs(["p.pose.json", "--keep-level", "--set-transform", "head", "rotation=5"])); // without --move-with-pins
    expectUsageError(() =>
      parsePatchArgs(["p.pose.json", "--move-with-pins", "body_root=0,10", "--pin-ik", "left_leg_ik@bad"]),
    );
    expectUsageError(() =>
      parsePatchArgs(["p.pose.json", "--move-with-pins", "body_root=0,10", "--pin-ik", "left_leg_ik@10,NaN"]),
    );
  });

  it("parses cubic-bezier(...) in --set-keyframe and --easing, plus --set-step-hold, --bake-step-hold, and --bake-spring", () => {
    const parsed = parsePatchArgs([
      "wave.anim.json",
      "--set-step-hold",
      "2",
      "--set-keyframe",
      "node=head,prop=rotation,time=0.5,value=12,easing=cubic-bezier(0.34,1.56,0.64,1)",
      "--bake-spring",
      "antenna:head:stiffness=140,damping=12,amplitude=0.5,lag=0.2",
      "--bake-step-hold",
      "2",
      "--mirror",
      "--time",
      "0.4",
      "--easing",
      "cubic-bezier(0.2,0.9,0.2,1)",
    ]);

    expect(parsed.ops).toEqual([
      { kind: "set-step-hold", stepHold: 2 },
      {
        kind: "set-keyframe",
        pairs: {
          node: "head",
          prop: "rotation",
          time: "0.5",
          value: "12",
          easing: "cubic-bezier(0.34,1.56,0.64,1)",
        },
      },
      {
        kind: "bake-spring",
        followerNodeId: "antenna",
        driverNodeId: "head",
        stiffness: 140,
        damping: 12,
        amplitude: 0.5,
        lag: 0.2,
      },
      { kind: "bake-step-hold", stepHold: 2 },
      {
        kind: "mirror",
        time: 0.4,
        easing: "cubic-bezier(0.2,0.9,0.2,1)",
      },
    ]);

    expectUsageError(() => parsePatchArgs(["a.anim.json", "--set-step-hold", "0"]));
    expectUsageError(() => parsePatchArgs(["a.anim.json", "--bake-step-hold", "1"]));
    expectUsageError(() => parsePatchArgs(["a.anim.json", "--bake-spring", "antenna"]));
    expectUsageError(() => parsePatchArgs(["a.anim.json", "--bake-spring", "antenna:head:unknown=5"]));
    expectUsageError(() => parsePatchArgs(["a.anim.json", "--mirror", "--time", "0", "--easing", "cubic-bezier(2,0,1,1)"]));
  });

  it("parses vstudio export arguments and rejects invalid formats or conflicting flags", () => {
    const exp = parseCliArgs([
      "export",
      "wave.anim.json",
      "--format",
      "spritesheet",
      "--out",
      "out/wave.png",
      "--fps",
      "12",
      "--width",
      "256",
      "--cols",
      "4",
      "--padding",
      "2",
      "--background",
      "transparent",
      "--json",
    ]);
    expect(exp).toEqual({
      command: "export",
      target: "wave.anim.json",
      format: "spritesheet",
      out: "out/wave.png",
      fps: 12,
      scale: undefined,
      width: 256,
      frames: undefined,
      cols: 4,
      padding: 2,
      background: "transparent",
      json: true,
      help: false,
    });

    expectUsageError(() => parseCliArgs(["export", "wave.anim.json", "--out", "a.gif"]));
    expectUsageError(() => parseCliArgs(["export", "wave.anim.json", "--format", "gif"]));
    expectUsageError(() => parseCliArgs(["export", "wave.anim.json", "--format", "webm", "--out", "a.webm"]));
    expectUsageError(() =>
      parseCliArgs(["export", "wave.anim.json", "--format", "gif", "--out", "a.gif", "--scale", "1", "--width", "128"]),
    );
  });
});


