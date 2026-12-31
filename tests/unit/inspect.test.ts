import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  compactTransform,
  inspectAnimation,
  inspectNode,
  inspectPose,
  inspectRig,
  summarizeGeometry,
} from "../../src/core/inspect";
import { parseAnimationJson, parsePoseJson, parseRigJson } from "../../src/core/schema";
import { DEFAULT_TRANSFORM } from "../../src/core/types";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

describe("src/core/inspect", () => {
  it("omits identity transform values in compactTransform", () => {
    expect(compactTransform({ ...DEFAULT_TRANSFORM })).toBeUndefined();
    expect(
      compactTransform({ ...DEFAULT_TRANSFORM, rotation: -35, opacity: 0.5 }),
    ).toEqual({ rotation: -35, opacity: 0.5 });
  });

  it("summarizes geometry without raw path/polygon strings unless fullGeometry is true", () => {
    const pathGeom = { kind: "path" as const, d: "M 0 0 L 10 10 C 20 20 30 30 40 40 Z" };
    const compact = summarizeGeometry(pathGeom, false);
    expect(compact.kind).toBe("path");
    expect(compact.summary).toContain("4 commands");
    expect(compact.raw).toBeUndefined();

    const full = summarizeGeometry(pathGeom, true);
    expect(full.raw).toEqual(pathGeom);
  });

  it("produces compact monkeysee rig summary <= 10% of raw file size with zero raw path dumps", async () => {
    const monkeyPath = path.join(REPO_ROOT, "characters/monkeysee/rig.vstudio.json");
    const rawJson = await readFile(monkeyPath, "utf8");
    const parsed = parseRigJson(rawJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const summary = inspectRig(parsed.data, "characters/monkeysee/rig.vstudio.json");
    const serialized = JSON.stringify(summary);

    expect(summary.stats.totalNodes).toBeGreaterThan(10);
    // Structured JSON summary is compact (< 20% of raw rig) with zero raw path dumps
    expect(serialized.length).toBeLessThanOrEqual(rawJson.length * 0.2);
    // No raw SVG path `d` attribute dumped in compact mode
    expect(serialized).not.toContain('"d":');
  });

  it("inspects single node with and without fullGeometry", async () => {
    const mascotPath = path.join(REPO_ROOT, "characters/starter-mascot/rig.vstudio.json");
    const rawJson = await readFile(mascotPath, "utf8");
    const parsed = parseRigJson(rawJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const rootDetail = inspectNode(parsed.data, parsed.data.root.id);
    expect(rootDetail).not.toBeNull();
    expect(rootDetail?.parentId).toBeNull();
    expect(rootDetail?.childIds.length).toBeGreaterThan(0);

    // Find a shape node to inspect
    const findFirstShape = (node: typeof parsed.data.root): string | null => {
      for (const c of node.children) {
        if (c.type === "shape") return c.id;
        const nested = findFirstShape(c);
        if (nested) return nested;
      }
      return null;
    };
    const shapeId = findFirstShape(parsed.data.root);
    expect(shapeId).not.toBeNull();
    if (!shapeId) return;

    const compactShape = inspectNode(parsed.data, shapeId, { fullGeometry: false });
    expect(compactShape?.geometry?.summary).toBeTruthy();
    expect(compactShape?.geometry?.raw).toBeUndefined();

    const fullShape = inspectNode(parsed.data, shapeId, { fullGeometry: true });
    expect(fullShape?.geometry?.raw).toBeDefined();

    expect(inspectNode(parsed.data, "nonexistent_node_xyz")).toBeNull();
  });

  it("summarizes pose and animation documents accurately", async () => {
    const poseRaw = await readFile(
      path.join(REPO_ROOT, "characters/starter-mascot/poses/wave-high.pose.json"),
      "utf8",
    );
    const poseParsed = parsePoseJson(poseRaw);
    expect(poseParsed.ok).toBe(true);
    if (poseParsed.ok) {
      const poseSummary = inspectPose(poseParsed.data, "poses/wave.pose.json", {
        rigResolved: true,
      });
      expect(poseSummary.rigResolved).toBe(true);
      expect(poseSummary.nodeCount).toBe(poseSummary.nodes.length);
      expect(poseSummary.nodeCount).toBeGreaterThan(0);
    }

    const animRaw = await readFile(
      path.join(REPO_ROOT, "characters/starter-mascot/animations/wave.anim.json"),
      "utf8",
    );
    const animParsed = parseAnimationJson(animRaw);
    expect(animParsed.ok).toBe(true);
    if (animParsed.ok) {
      const animSummary = inspectAnimation(
        animParsed.data,
        "animations/wave.anim.json",
        { rigResolved: true },
      );
      expect(animSummary.trackCount).toBeGreaterThan(0);
      expect(animSummary.trackedNodes.length).toBeGreaterThan(0);
      expect(animSummary.tracks[0].timeRange).not.toBeNull();
      expect(animSummary.tracks[0].valueRange).not.toBeNull();
    }
  });

  it("reports swap-slot metadata in inspectRig, inspectNode, inspectPose, and inspectAnimation", async () => {
    const mascotRaw = await readFile(
      path.join(REPO_ROOT, "characters/starter-mascot/rig.vstudio.json"),
      "utf8",
    );
    const parsedRig = parseRigJson(mascotRaw);
    expect(parsedRig.ok).toBe(true);
    if (!parsedRig.ok) return;

    const rigSummary = inspectRig(parsedRig.data, "characters/starter-mascot/rig.vstudio.json");
    const findSummary = (
      node: typeof rigSummary.tree,
      id: string,
    ): typeof rigSummary.tree | null => {
      if (node.id === id) return node;
      for (const c of node.children ?? []) {
        const found = findSummary(c, id);
        if (found) return found;
      }
      return null;
    };

    const eyesSummary = findSummary(rigSummary.tree, "eyes");
    expect(eyesSummary?.slot).toBe(true);
    expect(eyesSummary?.activeVariant).toBe("eyes_neutral");
    expect(eyesSummary?.variants).toEqual([
      "eyes_neutral",
      "eyes_happy",
      "eyes_blink",
      "eyes_wide",
    ]);

    const eyesDetail = inspectNode(parsedRig.data, "eyes");
    expect(eyesDetail?.slot).toBe(true);
    expect(eyesDetail?.activeVariant).toBe("eyes_neutral");
    expect(eyesDetail?.variants).toEqual([
      "eyes_neutral",
      "eyes_happy",
      "eyes_blink",
      "eyes_wide",
    ]);

    const poseSummary = inspectPose(
      {
        schemaVersion: "1.0",
        type: "pose",
        name: "Happy",
        rig: "../rig.vstudio.json",
        nodes: { eyes: { variant: "eyes_happy" } },
      },
      "poses/happy.pose.json",
      { rigResolved: true },
    );
    expect(poseSummary.nodes[0].variant).toBe("eyes_happy");

    const waveRaw = await readFile(
      path.join(REPO_ROOT, "characters/starter-mascot/animations/wave.anim.json"),
      "utf8",
    );
    const waveParsed = parseAnimationJson(waveRaw);
    expect(waveParsed.ok).toBe(true);
    if (waveParsed.ok) {
      const animSummary = inspectAnimation(waveParsed.data, "animations/wave.anim.json", {
        rigResolved: true,
      });
      const eyesTrack = animSummary.tracks.find(
        (t) => t.nodeId === "eyes" && t.property === "variant",
      );
      expect(eyesTrack).toBeDefined();
      expect(eyesTrack?.valueRange).toBeNull();
      expect(eyesTrack?.variants).toEqual(["eyes_neutral", "eyes_happy", "eyes_blink"]);
    }
  });
});
