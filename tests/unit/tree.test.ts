import { describe, expect, it } from "vitest";
import { applyMatrixToPoint, composeLocalMatrix, multiplyMatrices } from "../../src/core/math";
import {
  addIkChain,
  addNode,
  collectNodeIds,
  createDefaultShapeNode,
  deleteNode,
  findNodeById,
  findParentOf,
  flipIkChainBend,
  generateUniqueId,
  groupNodes,
  isDescendant,
  listValidClipTargets,
  moveNodePivot,
  removeIkChain,
  reorderNode,
  reparentNode,
  sanitizeClipReferences,
  sanitizeDeformerReferences,
  sanitizeIkChains,
  setActiveVariant,
  setGroupSlot,
  setNodeClipBy,
  setNodeRotationConstraint,
  setNodeTranslateLock,
  setShapeDeformer,
  toggleIkChain,
  ungroupNode,
  upsertIkChain,
  type ShapeKind,
} from "../../src/core/tree";
import {
  DEFAULT_TRANSFORM,
  type GroupNode,
  type RigDocument,
  type ShapeNode,
} from "../../src/core/types";

function makeShape(id: string, x = 0, y = 0, rotation = 0): ShapeNode {
  return {
    id,
    name: id,
    type: "shape",
    visible: true,
    pivot: { x: 100, y: 100 },
    transform: { ...DEFAULT_TRANSFORM, x, y, rotation },
    geometry: { kind: "circle", cx: 120, cy: 100, r: 10 },
    style: { fill: "#38bdf8", stroke: "none", strokeWidth: 0 },
  };
}

function makeTree(): GroupNode {
  return {
    id: "root",
    name: "Root",
    type: "group",
    visible: true,
    pivot: { x: 250, y: 250 },
    transform: { ...DEFAULT_TRANSFORM },
    children: [
      {
        id: "arm",
        name: "Arm",
        type: "group",
        visible: true,
        pivot: { x: 100, y: 100 },
        transform: { ...DEFAULT_TRANSFORM, x: 20, rotation: 30 },
        children: [
          {
            id: "forearm",
            name: "Forearm",
            type: "group",
            visible: true,
            pivot: { x: 140, y: 100 },
            transform: { ...DEFAULT_TRANSFORM, rotation: 15 },
            children: [makeShape("hand", 0, 0, 0)],
          },
        ],
      },
      makeShape("torso"),
      makeShape("head"),
    ],
  };
}

describe("immutable rig tree helpers", () => {
  it("finds nodes, parents, descendants, and generates unique IDs", () => {
    const root = makeTree();
    expect(findNodeById(root, "hand")?.id).toBe("hand");
    expect(findNodeById(root, "missing")).toBeNull();
    expect(findParentOf(root, "hand")?.id).toBe("forearm");
    expect(findParentOf(root, "root")).toBeNull();
    expect(isDescendant(root, "arm", "hand")).toBe(true);
    expect(isDescendant(root, "hand", "arm")).toBe(false);
    expect(isDescendant(root, "arm", "arm")).toBe(false);

    const ids = collectNodeIds(root);
    expect(ids.size).toBe(6);
    expect(generateUniqueId(root, "Arm")).toBe("arm_2");
    expect(generateUniqueId(root, "Left Leg!")).toBe("left_leg");
  });

  it("groups and ungroups siblings while preserving world transforms", () => {
    const root = makeTree();
    const { root: grouped, groupId } = groupNodes(root, ["torso", "head"], {
      name: "Upper Body",
    });
    expect(groupId).toBe("upper_body");
    expect(grouped.children.map((c) => c.id)).toEqual(["arm", "upper_body"]);

    const upper = findNodeById(grouped, "upper_body") as GroupNode;
    expect(upper.children.map((c) => c.id)).toEqual(["torso", "head"]);

    // Apply a rotation to the new group, then ungroup and verify child world placement stays intact
    const rotatedGrouped: GroupNode = {
      ...grouped,
      children: grouped.children.map((c) =>
        c.id === "upper_body"
          ? { ...c, transform: { ...c.transform, x: 15, rotation: 45 } }
          : c,
      ),
    };
    const beforeUpper = findNodeById(rotatedGrouped, "upper_body") as GroupNode;
    const beforeHead = findNodeById(rotatedGrouped, "head") as ShapeNode;
    const beforeWorld = multiplyMatrices(
      composeLocalMatrix(beforeUpper.transform, beforeUpper.pivot),
      composeLocalMatrix(beforeHead.transform, beforeHead.pivot),
    );

    const ungrouped = ungroupNode(rotatedGrouped, "upper_body");
    expect(ungrouped.children.map((c) => c.id)).toEqual(["arm", "torso", "head"]);

    const afterHead = findNodeById(ungrouped, "head") as ShapeNode;
    const afterWorld = composeLocalMatrix(afterHead.transform, afterHead.pivot);
    const pBefore = applyMatrixToPoint(beforeWorld, { x: 120, y: 100 });
    const pAfter = applyMatrixToPoint(afterWorld, { x: 120, y: 100 });
    expect(pAfter.x).toBeCloseTo(pBefore.x, 4);
    expect(pAfter.y).toBeCloseTo(pBefore.y, 4);
  });

  it("reorders sibling nodes up, down, and to explicit index", () => {
    const root = makeTree();
    expect(root.children.map((c) => c.id)).toEqual(["arm", "torso", "head"]);

    const movedUp = reorderNode(root, "head", "up");
    expect(movedUp.children.map((c) => c.id)).toEqual(["arm", "head", "torso"]);

    const movedDown = reorderNode(movedUp, "arm", "down");
    expect(movedDown.children.map((c) => c.id)).toEqual(["head", "arm", "torso"]);

    const movedToFront = reorderNode(movedDown, "torso", 0);
    expect(movedToFront.children.map((c) => c.id)).toEqual(["torso", "head", "arm"]);
  });

  it("blocks cyclic reparenting and preserves world transform on valid reparent", () => {
    const root = makeTree();

    // Cyclic: arm -> forearm (descendant)
    const cycleAttempt = reparentNode(root, "arm", "forearm");
    expect(cycleAttempt.ok).toBe(false);
    expect(cycleAttempt.root).toBe(root);

    // Self: arm -> arm
    const selfAttempt = reparentNode(root, "arm", "arm");
    expect(selfAttempt.ok).toBe(false);

    // Root cannot be reparented
    const rootAttempt = reparentNode(root, "root", "arm");
    expect(rootAttempt.ok).toBe(false);

    // Valid: reparent `hand` from `forearm` directly to `root`, preserving world point
    const arm = findNodeById(root, "arm") as GroupNode;
    const forearm = findNodeById(root, "forearm") as GroupNode;
    const hand = findNodeById(root, "hand") as ShapeNode;
    const beforeWorld = multiplyMatrices(
      multiplyMatrices(
        composeLocalMatrix(arm.transform, arm.pivot),
        composeLocalMatrix(forearm.transform, forearm.pivot),
      ),
      composeLocalMatrix(hand.transform, hand.pivot),
    );
    const ptBefore = applyMatrixToPoint(beforeWorld, { x: 120, y: 100 });

    const reparented = reparentNode(root, "hand", "root", 0);
    expect(reparented.ok).toBe(true);
    expect(reparented.root.children[0].id).toBe("hand");

    const movedHand = findNodeById(reparented.root, "hand") as ShapeNode;
    const afterWorld = composeLocalMatrix(movedHand.transform, movedHand.pivot);
    const ptAfter = applyMatrixToPoint(afterWorld, { x: 120, y: 100 });

    expect(ptAfter.x).toBeCloseTo(ptBefore.x, 4);
    expect(ptAfter.y).toBeCloseTo(ptBefore.y, 4);
  });

  it("moves node pivot with compensation and deletes non-root nodes safely", () => {
    const root = makeTree();
    const armBefore = findNodeById(root, "arm") as GroupNode;
    const mBefore = composeLocalMatrix(armBefore.transform, armBefore.pivot);

    const updated = moveNodePivot(root, "arm", { x: 160, y: 130 });
    const armAfter = findNodeById(updated, "arm") as GroupNode;
    const mAfter = composeLocalMatrix(armAfter.transform, armAfter.pivot);

    const pBefore = applyMatrixToPoint(mBefore, { x: 120, y: 100 });
    const pAfter = applyMatrixToPoint(mAfter, { x: 120, y: 100 });
    expect(pAfter.x).toBeCloseTo(pBefore.x, 4);
    expect(pAfter.y).toBeCloseTo(pBefore.y, 4);

    // Delete leaf and verify root cannot be deleted
    const deleted = deleteNode(root, "torso");
    expect(findNodeById(deleted, "torso")).toBeNull();
    expect(deleteNode(root, "root")).toBe(root);
  });

  it("maintains activeVariant invariants on deleteNode, reparentNode, groupNodes, ungroupNode, and setGroupSlot", () => {
    const slotRoot: GroupNode = {
      id: "root",
      name: "Root",
      type: "group",
      visible: true,
      pivot: { x: 0, y: 0 },
      transform: { ...DEFAULT_TRANSFORM },
      children: [
        {
          id: "eyes",
          name: "Eyes",
          type: "group",
          slot: true,
          activeVariant: "v2",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { ...DEFAULT_TRANSFORM },
          children: [makeShape("v1"), makeShape("v2"), makeShape("v3")],
        },
        {
          id: "empty_slot",
          name: "Empty Slot",
          type: "group",
          slot: true,
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { ...DEFAULT_TRANSFORM },
          children: [],
        },
        makeShape("loose"),
      ],
    };

    // Delete middle active child -> selects next neighbor at same index ("v3")
    const afterDelMiddle = deleteNode(slotRoot, "v2");
    expect((findNodeById(afterDelMiddle, "eyes") as GroupNode).activeVariant).toBe("v3");

    // Delete last active child -> selects previous neighbor ("v1")
    const afterDelLast = deleteNode(afterDelMiddle, "v3");
    expect((findNodeById(afterDelLast, "eyes") as GroupNode).activeVariant).toBe("v1");

    // Delete only remaining child -> omits activeVariant
    const afterDelOnly = deleteNode(afterDelLast, "v1");
    const emptyEyes = findNodeById(afterDelOnly, "eyes") as GroupNode;
    expect(emptyEyes.children).toHaveLength(0);
    expect("activeVariant" in emptyEyes).toBe(false);

    // Reparent within same slot preserves activeVariant
    const sameSlot = reparentNode(slotRoot, "v2", "eyes", 0);
    expect(sameSlot.ok).toBe(true);
    expect((findNodeById(sameSlot.root, "eyes") as GroupNode).activeVariant).toBe("v2");

    // Reparent active child out of slot into empty slot repairs old slot and activates in empty slot
    const movedToEmpty = reparentNode(slotRoot, "v2", "empty_slot");
    expect(movedToEmpty.ok).toBe(true);
    expect((findNodeById(movedToEmpty.root, "eyes") as GroupNode).activeVariant).toBe("v3");
    expect((findNodeById(movedToEmpty.root, "empty_slot") as GroupNode).activeVariant).toBe("v2");

    // Reparent another child into non-empty slot keeps existing activeVariant
    const movedToNonEmpty = reparentNode(movedToEmpty.root, "loose", "empty_slot");
    expect(movedToNonEmpty.ok).toBe(true);
    expect((findNodeById(movedToNonEmpty.root, "empty_slot") as GroupNode).activeVariant).toBe("v2");

    // groupNodes wrapping activeVariant updates parent slot activeVariant to new group
    const grouped = groupNodes(slotRoot, ["v2", "v3"], { id: "v_group", name: "Grouped" });
    expect(grouped.groupId).toBe("v_group");
    expect((findNodeById(grouped.root, "eyes") as GroupNode).activeVariant).toBe("v_group");

    // ungroupNode on activeVariant promotes first child as activeVariant
    const ungrouped = ungroupNode(grouped.root, "v_group");
    expect((findNodeById(ungrouped, "eyes") as GroupNode).activeVariant).toBe("v2");

    // setGroupSlot toggle off removes slot and activeVariant; toggle on restores slot and first child
    const disabled = setGroupSlot(slotRoot, "eyes", false);
    const disabledEyes = findNodeById(disabled, "eyes") as GroupNode;
    expect("slot" in disabledEyes).toBe(false);
    expect("activeVariant" in disabledEyes).toBe(false);

    const reenabled = setGroupSlot(disabled, "eyes", true);
    const reenabledEyes = findNodeById(reenabled, "eyes") as GroupNode;
    expect(reenabledEyes.slot).toBe(true);
    expect(reenabledEyes.activeVariant).toBe("v1");

    // setActiveVariant updates valid child and ignores invalid child
    const switched = setActiveVariant(reenabled, "eyes", "v3");
    expect((findNodeById(switched, "eyes") as GroupNode).activeVariant).toBe("v3");
    expect(setActiveVariant(switched, "eyes", "nonexistent")).toBe(switched);
  });

  it("manages clipBy references safely across setNodeClipBy, listValidClipTargets, deleteNode, and reparentNode", () => {
    const root = makeTree();

    // listValidClipTargets excludes self and descendants
    expect(listValidClipTargets(root, "arm").map((s) => s.id)).toEqual([
      "torso",
      "head",
    ]);
    expect(listValidClipTargets(root, "torso").map((s) => s.id)).toEqual([
      "hand",
      "head",
    ]);

    // setNodeClipBy rejects self, missing, group, and descendant
    expect(setNodeClipBy(root, "torso", "torso").ok).toBe(false);
    expect(setNodeClipBy(root, "torso", "missing").ok).toBe(false);
    expect(setNodeClipBy(root, "torso", "arm").ok).toBe(false);
    expect(setNodeClipBy(root, "arm", "hand").ok).toBe(false);

    // Valid setNodeClipBy
    const clipped1 = setNodeClipBy(root, "arm", "torso");
    expect(clipped1.ok).toBe(true);
    expect(findNodeById(clipped1.root, "arm")?.clipBy).toBe("torso");

    // Valid setNodeClipBy on head clipped by hand (inside arm -> forearm)
    const clipped2 = setNodeClipBy(clipped1.root, "head", "hand");
    expect(clipped2.ok).toBe(true);
    expect(findNodeById(clipped2.root, "head")?.clipBy).toBe("hand");

    // Reparenting torso into arm creates a cycle (arm.clipBy === "torso") -> auto-sanitized!
    const reparentCycle = reparentNode(clipped2.root, "torso", "arm");
    expect(reparentCycle.ok).toBe(true);
    expect(findNodeById(reparentCycle.root, "arm")?.clipBy).toBeUndefined();
    // head.clipBy === "hand" remains valid
    expect(findNodeById(reparentCycle.root, "head")?.clipBy).toBe("hand");

    // Reparenting hand to root (still valid for head) preserves head.clipBy!
    const reparentValid = reparentNode(clipped2.root, "hand", "root");
    expect(reparentValid.ok).toBe(true);
    expect(findNodeById(reparentValid.root, "head")?.clipBy).toBe("hand");

    // Deleting forearm (which contains hand) automatically clears head.clipBy
    const afterDeleteGroup = deleteNode(clipped2.root, "forearm");
    expect(findNodeById(afterDeleteGroup, "hand")).toBeNull();
    expect(findNodeById(afterDeleteGroup, "head")?.clipBy).toBeUndefined();

    // Clearing clipBy explicitly omits the key
    const cleared = setNodeClipBy(clipped1.root, "arm", null);
    expect(cleared.ok).toBe(true);
    expect("clipBy" in (findNodeById(cleared.root, "arm") ?? {})).toBe(false);

    // sanitizeClipReferences returns original reference when nothing is invalid
    expect(sanitizeClipReferences(clipped1.root)).toBe(clipped1.root);
  });

  it("addNode appends/inserts at index, rejects bad parents & duplicate IDs, and manages swap-slot activeVariant", () => {
    const root = makeTree();
    const badge = createDefaultShapeNode("rect", { id: "badge" });

    // Append to existing group
    const appended = addNode(root, "arm", badge);
    expect(appended.ok).toBe(true);
    const arm = findNodeById(appended.root, "arm") as GroupNode;
    expect(arm.children[arm.children.length - 1].id).toBe("badge");

    // Insert at explicit index 0
    const first = createDefaultShapeNode("circle", { id: "first_dot" });
    const inserted = addNode(appended.root, "arm", first, { index: 0 });
    expect(inserted.ok).toBe(true);
    expect((findNodeById(inserted.root, "arm") as GroupNode).children[0].id).toBe(
      "first_dot",
    );

    // Reject missing parent & non-group parent
    expect(addNode(root, "missing_group", badge).ok).toBe(false);
    expect(addNode(root, "torso", badge).ok).toBe(false);

    // Reject duplicate ID (both top-level and nested child inside a group)
    expect(addNode(root, "root", createDefaultShapeNode("rect", { id: "hand" })).ok).toBe(
      false,
    );
    const nestedDupGroup: GroupNode = {
      id: "new_group",
      name: "New Group",
      type: "group",
      visible: true,
      pivot: { x: 0, y: 0 },
      transform: { ...DEFAULT_TRANSFORM },
      children: [createDefaultShapeNode("circle", { id: "torso" })],
    };
    expect(addNode(root, "root", nestedDupGroup).ok).toBe(false);

    // Empty swap slot auto-activates first added child
    const emptySlot: GroupNode = {
      id: "mouth_slot",
      name: "Mouth Slot",
      type: "group",
      visible: true,
      pivot: { x: 0, y: 0 },
      transform: { ...DEFAULT_TRANSFORM },
      slot: true,
      children: [],
    };
    const withSlot = addNode(root, "root", emptySlot);
    expect(withSlot.ok).toBe(true);

    const v1 = createDefaultShapeNode("path", { id: "mouth_smile" });
    const afterV1 = addNode(withSlot.root, "mouth_slot", v1);
    expect(afterV1.ok).toBe(true);
    expect((findNodeById(afterV1.root, "mouth_slot") as GroupNode).activeVariant).toBe(
      "mouth_smile",
    );

    // Non-empty swap slot preserves activeVariant by default, activates only when activateInSlot: true
    const v2 = createDefaultShapeNode("path", { id: "mouth_open" });
    const afterV2Default = addNode(afterV1.root, "mouth_slot", v2);
    expect(afterV2Default.ok).toBe(true);
    expect(
      (findNodeById(afterV2Default.root, "mouth_slot") as GroupNode).activeVariant,
    ).toBe("mouth_smile");

    const afterV2Activate = addNode(afterV1.root, "mouth_slot", v2, {
      activateInSlot: true,
    });
    expect(afterV2Activate.ok).toBe(true);
    expect(
      (findNodeById(afterV2Activate.root, "mouth_slot") as GroupNode).activeVariant,
    ).toBe("mouth_open");
  });

  it("createDefaultShapeNode produces valid defaults and centered pivots for all 6 kinds", () => {
    const kinds: ShapeKind[] = [
      "rect",
      "circle",
      "ellipse",
      "polygon",
      "line",
      "path",
    ];
    for (const kind of kinds) {
      const node = createDefaultShapeNode(kind, {
        id: `test_${kind}`,
        center: { x: 100, y: 200 },
      });
      expect(node.id).toBe(`test_${kind}`);
      expect(node.type).toBe("shape");
      expect(node.geometry.kind).toBe(kind);
      expect(node.pivot).toEqual({ x: 100, y: 200 });
      expect(node.transform).toEqual(DEFAULT_TRANSFORM);
    }

    // Custom geometry derives pivot from geometry center unless pivot is overridden
    const customRect = createDefaultShapeNode("rect", {
      id: "custom_rect",
      name: "Custom Box",
      geometry: { kind: "rect", x: 10, y: 20, width: 80, height: 40 },
      style: { fill: "#ff0000" },
    });
    expect(customRect.name).toBe("Custom Box");
    expect(customRect.pivot).toEqual({ x: 50, y: 40 });
    expect(customRect.style.fill).toBe("#ff0000");

    const explicitPivot = createDefaultShapeNode("circle", {
      id: "explicit_piv",
      geometry: { kind: "circle", cx: 10, cy: 20, r: 15 },
      pivot: { x: 0, y: 0 },
    });
    expect(explicitPivot.pivot).toEqual({ x: 0, y: 0 });
  });

  it("sanitizes deformer references on deleteNode/ungroupNode and prunes broken IK chains via sanitizeIkChains", () => {
    const root: GroupNode = {
      id: "root",
      name: "Root",
      type: "group",
      visible: true,
      pivot: { x: 0, y: 0 },
      transform: { ...DEFAULT_TRANSFORM },
      children: [
        {
          id: "upper",
          name: "Upper",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { ...DEFAULT_TRANSFORM },
          children: [
            {
              id: "lower",
              name: "Lower",
              type: "group",
              visible: true,
              pivot: { x: 0, y: 50 },
              transform: { ...DEFAULT_TRANSFORM },
              children: [
                {
                  id: "hand",
                  name: "Hand",
                  type: "group",
                  visible: true,
                  pivot: { x: 0, y: 100 },
                  transform: { ...DEFAULT_TRANSFORM },
                  children: [],
                },
              ],
            },
          ],
        },
        {
          id: "sleeve_3",
          name: "Sleeve 3",
          type: "shape",
          visible: true,
          pivot: { x: 0, y: 50 },
          transform: { ...DEFAULT_TRANSFORM },
          geometry: { kind: "path", d: "M 0 0 L 0 100" },
          style: { fill: "none", stroke: "#000", strokeWidth: 4 },
          deformer: { type: "curve", boneIds: ["upper", "lower", "hand"] },
        },
        {
          id: "sleeve_2",
          name: "Sleeve 2",
          type: "shape",
          visible: true,
          pivot: { x: 0, y: 25 },
          transform: { ...DEFAULT_TRANSFORM },
          geometry: { kind: "path", d: "M 0 0 L 0 50" },
          style: { fill: "none", stroke: "#000", strokeWidth: 4 },
          deformer: { type: "curve", boneIds: ["lower", "hand"] },
        },
      ],
    };

    const chains = [
      {
        id: "arm_ik",
        name: "Arm IK",
        upperId: "upper",
        lowerId: "lower",
        effectorId: "hand",
        bendDirection: 1 as const,
      },
    ];

    expect(sanitizeIkChains(root, chains)).toHaveLength(1);

    // Deleting hand removes it from sleeve_3 (2 bones remain) and drops deformer on sleeve_2 (< 2 remain)
    const afterDelete = deleteNode(root, "hand");
    const s3 = findNodeById(afterDelete, "sleeve_3") as ShapeNode;
    const s2 = findNodeById(afterDelete, "sleeve_2") as ShapeNode;
    expect(s3.deformer?.boneIds).toEqual(["upper", "lower"]);
    expect(s2.deformer).toBeUndefined();
    expect(sanitizeIkChains(afterDelete, chains)).toBeUndefined();

    // Ungrouping lower removes lower from sleeve_3 (upper, hand remain) and drops deformer on sleeve_2
    const afterUngroup = ungroupNode(root, "lower");
    const s3u = findNodeById(afterUngroup, "sleeve_3") as ShapeNode;
    const s2u = findNodeById(afterUngroup, "sleeve_2") as ShapeNode;
    expect(s3u.deformer?.boneIds).toEqual(["upper", "hand"]);
    expect(s2u.deformer).toBeUndefined();
    expect(sanitizeIkChains(afterUngroup, chains)).toBeUndefined();

    // Reparenting hand directly under root breaks upper -> lower -> hand ancestry
    const reparented = reparentNode(root, "hand", "root");
    expect(reparented.ok).toBe(true);
    expect(sanitizeIkChains(reparented.root, chains)).toBeUndefined();
    expect(sanitizeDeformerReferences(reparented.root)).toBeDefined();
  });

  it("mutates rotation constraints, curve deformers, and IK chains with validation", () => {
    const rig: RigDocument = {
      schemaVersion: "1.0",
      type: "rig",
      name: "Mutator Rig",
      canvas: { width: 200, height: 200, background: "transparent" },
      root: {
        id: "root",
        name: "Root",
        type: "group",
        visible: true,
        pivot: { x: 0, y: 0 },
        transform: { ...DEFAULT_TRANSFORM },
        children: [
          {
            id: "upper",
            name: "Upper",
            type: "group",
            visible: true,
            pivot: { x: 0, y: 0 },
            transform: { ...DEFAULT_TRANSFORM },
            children: [
              {
                id: "lower",
                name: "Lower",
                type: "group",
                visible: true,
                pivot: { x: 0, y: 40 },
                transform: { ...DEFAULT_TRANSFORM },
                children: [
                  {
                    id: "hand",
                    name: "Hand",
                    type: "group",
                    visible: true,
                    pivot: { x: 0, y: 80 },
                    transform: { ...DEFAULT_TRANSFORM },
                    children: [],
                  },
                ],
              },
            ],
          },
          {
            id: "ribbon",
            name: "Ribbon",
            type: "shape",
            visible: true,
            pivot: { x: 0, y: 40 },
            transform: { ...DEFAULT_TRANSFORM },
            geometry: { kind: "path", d: "M 0 0 L 0 80" },
            style: { fill: "none", stroke: "#000", strokeWidth: 3 },
          },
        ],
      },
    };

    // Rotation constraint set, reject invalid, clear
    const setLim = setNodeRotationConstraint(rig.root, "lower", { min: -45, max: 145 });
    expect(setLim.ok).toBe(true);
    expect((findNodeById(setLim.root, "lower") as GroupNode).constraints?.rotation).toEqual({
      min: -45,
      max: 145,
    });
    expect(setNodeRotationConstraint(rig.root, "lower", { min: 50, max: 10 }).ok).toBe(false);
    expect(setNodeRotationConstraint(rig.root, "ribbon", { min: 0, max: 10 }).ok).toBe(false);
    const clearedLim = setNodeRotationConstraint(setLim.root, "lower", null);
    expect((findNodeById(clearedLim.root, "lower") as GroupNode).constraints).toBeUndefined();

    // Curve deformer set, reject invalid, clear
    const setDef = setShapeDeformer(rig.root, "ribbon", {
      type: "curve",
      boneIds: ["upper", "lower"],
      falloff: 1.2,
    });
    expect(setDef.ok).toBe(true);
    expect((findNodeById(setDef.root, "ribbon") as ShapeNode).deformer).toEqual({
      type: "curve",
      boneIds: ["upper", "lower"],
      falloff: 1.2,
    });
    expect(setShapeDeformer(rig.root, "ribbon", { type: "curve", boneIds: ["upper"] }).ok).toBe(false);
    const clearedDef = setShapeDeformer(setDef.root, "ribbon", null);
    expect((findNodeById(clearedDef.root, "ribbon") as ShapeNode).deformer).toBeUndefined();

    // IK chain add, duplicate reject, upsert, flip, toggle, remove
    const chain = {
      id: "arm_ik",
      name: "Arm IK",
      upperId: "upper",
      lowerId: "lower",
      effectorId: "hand",
      bendDirection: 1 as const,
    };
    const added = addIkChain(rig, chain);
    expect(added.ok).toBe(true);
    expect(addIkChain(added.rig, chain).ok).toBe(false);
    const upserted = upsertIkChain(added.rig, { ...chain, name: "Updated Arm IK" });
    expect(upserted.ok).toBe(true);
    expect(upserted.rig.ikChains?.[0].name).toBe("Updated Arm IK");
    const flipped = flipIkChainBend(upserted.rig, "arm_ik");
    expect(flipped.rig.ikChains?.[0].bendDirection).toBe(-1);
    const toggled = toggleIkChain(flipped.rig, "arm_ik");
    expect(toggled.rig.ikChains?.[0].enabled).toBe(false);
    const removed = removeIkChain(toggled.rig, "arm_ik");
    expect(removed.ok).toBe(true);
    expect(removed.rig.ikChains).toBeUndefined();
  });

  it("sets, updates, clears, and prunes constraints.lockTranslate via setNodeTranslateLock", () => {
    const root: GroupNode = {
      id: "root",
      name: "Root",
      type: "group",
      visible: true,
      pivot: { x: 0, y: 0 },
      transform: { ...DEFAULT_TRANSFORM },
      children: [
        {
          id: "upper",
          name: "Upper",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { ...DEFAULT_TRANSFORM },
          constraints: { rotation: { min: -45, max: 45 } },
          children: [],
        },
        {
          id: "plain_group",
          name: "Plain Group",
          type: "group",
          visible: true,
          pivot: { x: 0, y: 0 },
          transform: { ...DEFAULT_TRANSFORM },
          children: [],
        },
        makeShape("leaf_shape"),
      ],
    };

    // Set true and false on plain_group
    const locked = setNodeTranslateLock(root, "plain_group", true);
    expect(locked.ok).toBe(true);
    expect(
      (findNodeById(locked.root, "plain_group") as GroupNode).constraints,
    ).toEqual({ lockTranslate: true });

    const unlocked = setNodeTranslateLock(locked.root, "plain_group", false);
    expect(unlocked.ok).toBe(true);
    expect(
      (findNodeById(unlocked.root, "plain_group") as GroupNode).constraints,
    ).toEqual({ lockTranslate: false });

    // Clear with null prunes empty constraints object
    const clearedNull = setNodeTranslateLock(unlocked.root, "plain_group", null);
    expect(clearedNull.ok).toBe(true);
    expect(
      (findNodeById(clearedNull.root, "plain_group") as GroupNode).constraints,
    ).toBeUndefined();

    // Preserves sibling constraints.rotation when setting and clearing with undefined
    const withBoth = setNodeTranslateLock(root, "upper", false);
    expect(withBoth.ok).toBe(true);
    expect(
      (findNodeById(withBoth.root, "upper") as GroupNode).constraints,
    ).toEqual({ rotation: { min: -45, max: 45 }, lockTranslate: false });

    const clearedUndef = setNodeTranslateLock(withBoth.root, "upper", undefined);
    expect(clearedUndef.ok).toBe(true);
    expect(
      (findNodeById(clearedUndef.root, "upper") as GroupNode).constraints,
    ).toEqual({ rotation: { min: -45, max: 45 } });

    // Reject missing node and ShapeNode
    expect(setNodeTranslateLock(root, "missing_node", true).ok).toBe(false);
    expect(setNodeTranslateLock(root, "leaf_shape", true).ok).toBe(false);
  });
});

