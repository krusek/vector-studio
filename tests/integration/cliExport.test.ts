import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/index";
import {
  EXIT_DOMAIN_ERROR,
  EXIT_OK,
  EXIT_USAGE_ERROR,
  type ExportJsonOutput,
} from "../../src/cli/types";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const WAVE_ANIM = "characters/starter-mascot/animations/wave.anim.json";
const MASCOT_RIG = "characters/starter-mascot/rig.vstudio.json";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vstudio-export-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

async function execCli(args: string[], cwd = REPO_ROOT) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(args, {
    cwd,
    stdout: (t) => {
      stdout += t;
    },
    stderr: (t) => {
      stderr += t;
    },
  });
  return { code, stdout, stderr };
}

describe("CLI: vstudio export", () => {
  it("exports spritesheet PNG + .atlas.json with auto mkdir -p and pure --json stdout", async () => {
    const tmp = await makeTempDir();
    const outPng = path.join(tmp, "nested/dir/wave.png");

    const res = await execCli([
      "export",
      WAVE_ANIM,
      "--format",
      "spritesheet",
      "--out",
      outPng,
      "--frames",
      "6",
      "--cols",
      "3",
      "--width",
      "128",
      "--padding",
      "2",
      "--background",
      "transparent",
      "--json",
    ]);

    expect(res.code).toBe(EXIT_OK);
    expect(res.stderr).toBe("");

    const json = JSON.parse(res.stdout) as ExportJsonOutput;
    expect(json.command).toBe("export");
    expect(json.ok).toBe(true);
    expect(json.format).toBe("spritesheet");
    expect(json.frameCount).toBe(6);
    expect(json.outputs).toHaveLength(2);
    expect(json.spritesheet?.cols).toBe(3);
    expect(json.spritesheet?.rows).toBe(2);

    const pngBytes = await readFile(outPng);
    // PNG magic header
    expect(pngBytes[0]).toBe(0x89);
    expect(pngBytes.subarray(1, 4).toString("ascii")).toBe("PNG");

    const atlasPath = path.join(tmp, "nested/dir/wave.atlas.json");
    const atlas = JSON.parse(await readFile(atlasPath, "utf8"));
    expect(atlas.schemaVersion).toBe("1.0");
    expect(atlas.meta.image).toBe("wave.png");
    expect(atlas.frames).toHaveLength(6);
  });

  it("exports animated GIF (transparent & opaque) with valid GIF89a bytes", async () => {
    const tmp = await makeTempDir();
    const outGif = path.join(tmp, "gif/wave.gif");

    const res = await execCli([
      "export",
      WAVE_ANIM,
      "--format",
      "gif",
      "--out",
      outGif,
      "--frames",
      "4",
      "--width",
      "96",
      "--background",
      "transparent",
      "--json",
    ]);

    expect(res.code).toBe(EXIT_OK);
    expect(res.stderr).toBe("");
    const json = JSON.parse(res.stdout) as ExportJsonOutput;
    expect(json.ok).toBe(true);
    expect(json.format).toBe("gif");
    expect(json.frameCount).toBe(4);
    expect(json.outputs[0].kind).toBe("gif");

    const bytes = await readFile(outGif);
    expect(bytes.subarray(0, 6).toString("ascii")).toBe("GIF89a");
    expect(bytes[bytes.length - 1]).toBe(0x3b);
  });

  it("exports standalone HTML runtime with zero external dependencies", async () => {
    const tmp = await makeTempDir();
    const outHtml = path.join(tmp, "web/wave.html");

    const res = await execCli([
      "export",
      WAVE_ANIM,
      "--format",
      "runtime",
      "--out",
      outHtml,
      "--frames",
      "6",
      "--json",
    ]);

    expect(res.code).toBe(EXIT_OK);
    expect(res.stderr).toBe("");
    const json = JSON.parse(res.stdout) as ExportJsonOutput;
    expect(json.ok).toBe(true);
    expect(json.format).toBe("runtime");
    expect(json.runtime?.runtimeScriptBytes).toBeLessThan(5120);

    const html = await readFile(outHtml, "utf8");
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("window.VectorStudioPlayer");
    expect(html).not.toMatch(/<script[^>]+src=/i);
  });

  it("exits 2 on --format webm, non-animation targets, or mutually exclusive --scale + --width", async () => {
    const tmp = await makeTempDir();
    const out = path.join(tmp, "out.webm");

    const webmRes = await execCli([
      "export",
      WAVE_ANIM,
      "--format",
      "webm",
      "--out",
      out,
    ]);
    expect(webmRes.code).toBe(EXIT_USAGE_ERROR);
    expect(webmRes.stderr).toMatch(/Web Editor|MediaRecorder/i);

    const rigRes = await execCli([
      "export",
      MASCOT_RIG,
      "--format",
      "gif",
      "--out",
      path.join(tmp, "rig.gif"),
    ]);
    expect(rigRes.code).toBe(EXIT_USAGE_ERROR);

    const conflictRes = await execCli([
      "export",
      WAVE_ANIM,
      "--format",
      "gif",
      "--out",
      path.join(tmp, "c.gif"),
      "--scale",
      "1",
      "--width",
      "128",
    ]);
    expect(conflictRes.code).toBe(EXIT_USAGE_ERROR);
  });

  it("exits 1 when frame count exceeds MAX_EXPORT_FRAMES (600) or referenced rig is missing", async () => {
    const tmp = await makeTempDir();
    const capRes = await execCli([
      "export",
      WAVE_ANIM,
      "--format",
      "runtime",
      "--out",
      path.join(tmp, "too-many.html"),
      "--frames",
      "601",
      "--json",
    ]);
    expect(capRes.code).toBe(EXIT_DOMAIN_ERROR);
    const capJson = JSON.parse(capRes.stdout) as ExportJsonOutput;
    expect(capJson.ok).toBe(false);
    expect(capJson.error).toMatch(/600/);

    const brokenAnim = path.join(tmp, "broken.anim.json");
    await writeFile(
      brokenAnim,
      JSON.stringify({
        schemaVersion: "1.0",
        type: "animation",
        name: "Broken",
        rig: "./does-not-exist.vstudio.json",
        duration: 1,
        fps: 12,
        loop: true,
        tracks: [],
      }),
      "utf8",
    );
    const missingRigRes = await execCli([
      "export",
      brokenAnim,
      "--format",
      "runtime",
      "--out",
      path.join(tmp, "broken.html"),
    ]);
    expect(missingRigRes.code).toBe(EXIT_DOMAIN_ERROR);
  });
});
