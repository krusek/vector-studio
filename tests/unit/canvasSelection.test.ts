import { describe, expect, it } from "vitest";
import { DEFAULT_TRANSFORM, type RigDocument } from "../../src/core/types";
import { resolveCanvasTargetNodeId } from "../../src/editor/components/CanvasViewport";

const sampleRig: RigDocument = {
  schemaVersion: "1.0",
  type: "rig",
  name: "Test Puppet",
  canvas: { width: 512, height: 512, background: "transparent" },
  root: {
    id: "root",
    name: "Root",
    type: "group",
    visible: true,
    pivot: { x: 256, y: 256 },
    transform: { ...DEFAULT_TRANSFORM },
    children: [
      {
        id: "ground_shadow",
        name: "Ground Shadow",
        type: "shape",
        visible: true,
        pivot: { x: 256, y: 460 },
        transform: { ...DEFAULT_TRANSFORM },
        geometry: { kind: "ellipse", cx: 256, cy: 460, rx: 80, ry: 16 },
        style: { fill: "#000000", stroke: "none", strokeWidth: 0 },
      },
      {
        id: "torso",
        name: "Torso",
        type: "group",
        visible: true,
        pivot: { x: 256, y: 300 },
        transform: { ...DEFAULT_TRANSFORM },
        children: [
          {
            id: "torso_body",
            name: "Torso Body",
            type: "shape",
            visible: true,
            pivot: { x: 256, y: 300 },
            transform: { ...DEFAULT_TRANSFORM },
            geometry: { kind: "rect", x: 220, y: 240, width: 72, height: 100 },
            style: { fill: "#38bdf8", stroke: "none", strokeWidth: 0 },
          },
          {
            id: "right_upper_arm",
            name: "Right Upper Arm",
            type: "group",
            visible: true,
            pivot: { x: 292, y: 260 },
            transform: { ...DEFAULT_TRANSFORM },
            children: [
              {
                id: "right_forearm",
                name: "Right Forearm",
                type: "group",
                visible: true,
                pivot: { x: 330, y: 260 },
                transform: { ...DEFAULT_TRANSFORM },
                children: [
                  {
                    id: "right_forearm_mesh",
                    name: "Right Forearm Shape",
                    type: "shape",
                    visible: true,
                    pivot: { x: 350, y: 260 },
                    transform: { ...DEFAULT_TRANSFORM },
                    geometry: { kind: "rect", x: 330, y: 250, width: 40, height: 20 },
                    style: { fill: "#38bdf8", stroke: "none", strokeWidth: 0 },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
};

describe("resolveCanvasTargetNodeId", () => {
  it("resolves nested limb shapes to their owning limb group", () => {
    expect(
      resolveCanvasTargetNodeId(sampleRig, "right_forearm_mesh", "animation", null),
    ).toBe("right_forearm");
    expect(
      resolveCanvasTargetNodeId(sampleRig, "torso_body", "pose", null),
    ).toBe("torso");
    expect(
      resolveCanvasTargetNodeId(sampleRig, "right_forearm_mesh", "rig", null),
    ).toBe("right_forearm");
  });

  it("resolves shapes directly under root to the shape itself", () => {
    expect(
      resolveCanvasTargetNodeId(sampleRig, "ground_shadow", "animation", null),
    ).toBe("ground_shadow");
    expect(
      resolveCanvasTargetNodeId(sampleRig, "ground_shadow", "rig", null),
    ).toBe("ground_shadow");
  });

  it("preserves an already-selected leaf shape only in rig mode", () => {
    expect(
      resolveCanvasTargetNodeId(
        sampleRig,
        "right_forearm_mesh",
        "rig",
        "right_forearm_mesh",
      ),
    ).toBe("right_forearm_mesh");

    expect(
      resolveCanvasTargetNodeId(
        sampleRig,
        "right_forearm_mesh",
        "animation",
        "right_forearm_mesh",
      ),
    ).toBe("right_forearm");

    expect(
      resolveCanvasTargetNodeId(
        sampleRig,
        "right_forearm_mesh",
        "pose",
        "right_forearm_mesh",
      ),
    ).toBe("right_forearm");
  });
});
