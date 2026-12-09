import assert from "node:assert/strict";
import test from "node:test";

import { decodeByaml, encodeByaml } from "./byaml.js";
import { extractSarcFile } from "./wiiu.js";
import { encodeSarc, wrapYaz0Literals } from "./miyamoto-core.js";
import {
  findSpotlightSceneNodes,
  filterSpotlightSceneNodes,
  findSpotlightCoordinateSequences,
  listSpotlightEditableProperties,
  duplicateSpotlightNode,
  duplicateSpotlightNodes,
  duplicateSpotlightSelection,
  addSpotlightArchiveEntry,
  getSpotlightVector,
  getSpotlightPreviewTransform,
  openSpotlightArchive,
  openSpotlightByml,
  rebuildSpotlightArchive,
  rebuildSpotlightByml,
  removeSpotlightArchiveEntry,
  renameSpotlightArchiveEntry,
  replaceSpotlightArchiveEntry,
  removeSpotlightNode,
  removeSpotlightNodes,
  moveSpotlightNodes,
  spotlightCanvasDragOffset,
  setSpotlightPosition,
  setSpotlightVector,
  setSpotlightScalarProperty,
  setSpotlightScalarPropertyForGroup,
  setSpotlightLayerForGroup,
  transformSpotlightSelection,
  setSpotlightSequencePoint,
  addSpotlightSequencePoint,
  appendSpotlightSequenceShape,
  insertSpotlightSequencePoint,
  moveSpotlightSequencePoint,
  removeSpotlightSequencePoint,
} from "./spotlight-core.js";

const scene = () => ({
  Objects: [
    { UnitConfigName: "Goomba", Translate: { X: 12, Y: 5, Z: -4 }, Scale: { X: 1, Y: 1, Z: 1 } },
    { UnitConfigName: "Coin", Translate: [40, 2, 16] },
  ],
});

test("finds editable BYAML scene positions without assuming one object database schema", () => {
  const nodes = findSpotlightSceneNodes(scene());
  assert.equal(nodes.length, 2);
  assert.equal(nodes[0].label, "Goomba");
  assert.deepEqual({ x: nodes[0].position.x, z: nodes[0].position.z }, { x: 12, z: -4 });
  assert.deepEqual({ x: nodes[1].position.x, y: nodes[1].position.y, z: nodes[1].position.z }, { x: 40, y: 2, z: 16 });
  setSpotlightPosition(nodes[0], 20.5, 8);
  assert.deepEqual(scene().Objects[0].Translate, { X: 12, Y: 5, Z: -4 });
  assert.deepEqual(nodes[0].source.Translate, { X: 20.5, Y: 5, Z: 8 });
  setSpotlightPosition(nodes[1], -3, 14);
  assert.deepEqual(nodes[1].source.Translate, [-3, 2, 14]);
});

test("filters Spotlight scene placements by name or BYML path with a bounded result list", () => {
  const nodes = findSpotlightSceneNodes({
    Main: { Objects: [
      { UnitConfigName: "Goomba", Translate: [1, 0, 2] },
      { UnitConfigName: "Coin", Translate: [3, 0, 4] },
      { UnitConfigName: "Coin", Translate: [5, 0, 6] },
    ] },
    ZoneList: [{ UnitConfigName: "ZoneStart", Translate: [0, 0, 0] }],
  });
  const byName = filterSpotlightSceneNodes(nodes, "coin", 1);
  assert.equal(byName.total, 2);
  assert.equal(byName.nodes.length, 1);
  assert.equal(byName.nodes[0].label, "Coin");
  const byPath = filterSpotlightSceneNodes(nodes, "ZoneList");
  assert.equal(byPath.total, 1);
  assert.equal(byPath.nodes[0].isZonePlacement, true);
  assert.throws(() => filterSpotlightSceneNodes(nodes, "", 0), /limit/i);
});

test("reads and edits all three scene vector axes without losing rotation or scale structure", () => {
  const root = scene();
  const node = findSpotlightSceneNodes(root)[0];
  assert.deepEqual(getSpotlightVector(node, "Scale"), { x: 1, y: 1, z: 1, hasY: true });
  setSpotlightVector(node, "Translate", 20, 9, 30);
  setSpotlightVector(node, "Scale", 2, 3, 4);
  assert.deepEqual(root.Objects[0].Translate, { X: 20, Y: 9, Z: 30 });
  assert.deepEqual(root.Objects[0].Scale, { X: 2, Y: 3, Z: 4 });
});

test("builds a bounded top-down preview from scene yaw and horizontal scale", () => {
  const root = {
    Objects: [
      { UnitConfigName: "Goomba", Translate: [0, 0, 0], Rotate: { X: 0, Y: 90, Z: 0 }, Scale: { X: 2, Y: 1, Z: 3 } },
      { UnitConfigName: "Coin", Translate: [4, 0, 4], Rotation: [0, -45, 0], Scale: [0, 1, 20] },
      { UnitConfigName: "Unknown", Translate: [8, 0, 8] },
    ],
  };
  const nodes = findSpotlightSceneNodes(root);
  assert.deepEqual(getSpotlightPreviewTransform(nodes[0]), { yawDegrees: 90, scaleX: 2, scaleZ: 3 });
  assert.deepEqual(getSpotlightPreviewTransform(nodes[1]), { yawDegrees: -45, scaleX: 0.1, scaleZ: 8 });
  assert.deepEqual(getSpotlightPreviewTransform(nodes[2]), { yawDegrees: 0, scaleX: 1, scaleZ: 1 });
});

test("rotates and scales Spotlight groups around their center without changing elevation", () => {
  const root = {
    Objects: [
      { UnitConfigName: "Left", Translate: { X: -1, Y: 7, Z: 0 }, Rotate: { X: 0, Y: 0, Z: 0 }, Scale: { X: 1, Y: 1, Z: 1 } },
      { UnitConfigName: "Right", Translate: { X: 1, Y: 9, Z: 0 }, Rotate: { X: 0, Y: 10, Z: 0 }, Scale: { X: 2, Y: 2, Z: 2 } },
    ],
  };
  const nodes = findSpotlightSceneNodes(root);
  const result = transformSpotlightSelection(nodes, 90, 2);
  assert.deepEqual(result, { transformed: 2, rotated: 2, scaled: 2 });
  assert.ok(Math.abs(root.Objects[0].Translate.X) < 1e-10);
  assert.equal(root.Objects[0].Translate.Y, 7);
  assert.equal(root.Objects[0].Translate.Z, 2);
  assert.ok(Math.abs(root.Objects[1].Translate.X) < 1e-10);
  assert.equal(root.Objects[1].Translate.Y, 9);
  assert.equal(root.Objects[1].Translate.Z, -2);
  assert.equal(root.Objects[0].Rotate.Y, 90);
  assert.equal(root.Objects[1].Rotate.Y, 100);
  assert.deepEqual(root.Objects[1].Scale, { X: 4, Y: 4, Z: 4 });
});

test("Spotlight group transforms validate all selected nodes before changing any", () => {
  const root = {
    Objects: [
      { UnitConfigName: "Good", Translate: [0, 0, 0] },
      { UnitConfigName: "Bad", Translate: { X: "not-a-number", Y: 0, Z: 0 } },
    ],
  };
  const nodes = findSpotlightSceneNodes(root);
  nodes.push({
    key: "$/Objects[1]",
    source: root.Objects[1],
    parentArray: root.Objects,
    parentIndex: 1,
    positionKey: "Translate",
  });
  const before = structuredClone(root);
  assert.throws(() => transformSpotlightSelection(nodes, 45, 2), /supported position vector/i);
  assert.deepEqual(root, before);
  assert.throws(() => transformSpotlightSelection(nodes, 0, 0), /greater than 0/i);
});

test("lists and edits existing Spotlight scalar properties without exposing IDs or vectors", () => {
  const root = {
    Objects: [{
      Id: "obj0",
      UnitConfigName: "Coin",
      Translate: { X: 1, Y: 2, Z: 3 },
      Scale: { X: 1, Y: 1, Z: 1 },
      Active: true,
      Count: 4,
      Note: "keep",
    }],
  };
  const node = findSpotlightSceneNodes(root)[0];
  assert.deepEqual(listSpotlightEditableProperties(node).map(({ key, type }) => [key, type]), [
    ["UnitConfigName", "string"], ["Active", "boolean"], ["Count", "number"], ["Note", "string"],
  ]);
  setSpotlightScalarProperty(node, "UnitConfigName", "Star");
  setSpotlightScalarProperty(node, "Active", false);
  setSpotlightScalarProperty(node, "Count", 12);
  assert.equal(node.source.UnitConfigName, "Star");
  assert.equal(node.source.Active, false);
  assert.equal(node.source.Count, 12);
  assert.throws(() => setSpotlightScalarProperty(node, "Id", "obj1"), /dedicated/i);
  assert.throws(() => setSpotlightScalarProperty(node, "Count", 2.5), /signed 32-bit integer/i);
  assert.throws(() => setSpotlightScalarProperty(node, "Note", "bad\0value"), /null-free/i);

  const encoded = encodeByaml(root, { version: 3, byteOrder: "big-endian" });
  const metadata = openSpotlightByml(encoded);
  const reopenedNode = findSpotlightSceneNodes(metadata.root)[0];
  setSpotlightScalarProperty(reopenedNode, "UnitConfigName", "Bell");
  setSpotlightScalarProperty(reopenedNode, "Count", 7);
  const roundTrip = decodeByaml(rebuildSpotlightByml(metadata.root, metadata));
  assert.equal(roundTrip.root.Objects[0].UnitConfigName, "Bell");
  assert.equal(roundTrip.root.Objects[0].Count, 7);
  assert.equal(roundTrip.byteOrder, "big-endian");
});

test("applies one Spotlight scalar property across a group atomically", () => {
  const root = {
    Objects: [
      { UnitConfigName: "Coin", Active: true, Count: 2, Translate: [0, 0] },
      { UnitConfigName: "Goomba", Active: false, Count: 7, Translate: [10, 3] },
    ],
  };
  const nodes = findSpotlightSceneNodes(root);
  setSpotlightScalarPropertyForGroup(nodes, "UnitConfigName", "Star");
  assert.deepEqual(root.Objects.map((object) => object.UnitConfigName), ["Star", "Star"]);
  assert.deepEqual(root.Objects.map((object) => object.Translate), [[0, 0], [10, 3]]);
  const metadata = openSpotlightByml(encodeByaml(root, { version: 3, byteOrder: "little-endian" }));
  const reopened = decodeByaml(rebuildSpotlightByml(metadata.root, metadata));
  assert.deepEqual(reopened.root.Objects.map((object) => object.UnitConfigName), ["Star", "Star"]);

  root.Objects[1].Count = 7.5;
  assert.throws(() => setSpotlightScalarPropertyForGroup(nodes, "Count", 4.5), /signed 32-bit integer/i);
  assert.deepEqual(root.Objects.map((object) => object.Count), [2, 7.5]);
  assert.throws(() => setSpotlightScalarPropertyForGroup(nodes, "Active", "yes"), /true or false/i);
  assert.deepEqual(root.Objects.map((object) => object.Active), [true, false]);
});

test("assigns a shared Spotlight layer to a group without changing other fields", () => {
  const root = {
    Objects: [
      { UnitConfigName: "Coin", Active: true, LayerConfigName: "Common", Translate: [0, 0] },
      { UnitConfigName: "Goomba", Active: false, LayerConfigName: "Sky", Translate: [10, 3] },
    ],
  };
  const nodes = findSpotlightSceneNodes(root);
  setSpotlightLayerForGroup(nodes, "Underwater");
  assert.deepEqual(root.Objects.map((object) => object.LayerConfigName), ["Underwater", "Underwater"]);
  assert.deepEqual(root.Objects.map((object) => object.UnitConfigName), ["Coin", "Goomba"]);
  assert.deepEqual(root.Objects.map((object) => object.Translate), [[0, 0], [10, 3]]);
  assert.throws(() => setSpotlightLayerForGroup(nodes, "  "), /non-empty/i);
});

test("reads two-axis XZ placements correctly and preserves them when applying a transform", () => {
  const root = { Objects: [{ Translate: [12, -8] }] };
  const node = findSpotlightSceneNodes(root)[0];
  assert.deepEqual({ x: node.position.x, y: node.position.y, z: node.position.z }, { x: 12, y: 0, z: -8 });
  assert.deepEqual(getSpotlightVector(node, "Translate"), { x: 12, y: 0, z: -8, hasY: false });
  setSpotlightVector(node, "Translate", 12, 0, -8);
  assert.deepEqual(root.Objects[0].Translate, [12, -8]);
  const objectVector = { source: { Bounds: { X: 4, Z: 9 } } };
  assert.deepEqual(getSpotlightVector(objectVector, "Bounds"), { x: 4, y: 0, z: 9, hasY: false });
  setSpotlightVector(objectVector, "Bounds", 7, 0, 11);
  assert.deepEqual(objectVector.source.Bounds, { X: 7, Z: 11 });
});

test("duplicates and removes placements while retaining all other object properties", () => {
  const root = scene();
  const first = findSpotlightSceneNodes(root)[0];
  const copy = duplicateSpotlightNode(first, 25);
  assert.equal(root.Objects.length, 3);
  assert.equal(copy.UnitConfigName, "Goomba");
  assert.deepEqual(copy.Scale, { X: 1, Y: 1, Z: 1 });
  assert.deepEqual(copy.Translate, { X: 37, Y: 5, Z: -4 });
  const nodes = findSpotlightSceneNodes(root);
  removeSpotlightNode(nodes[0]);
  assert.equal(root.Objects.length, 2);
  assert.equal(root.Objects[0].UnitConfigName, "Goomba");
  assert.equal(root.Objects[1].UnitConfigName, "Coin");
  assert.throws(() => duplicateSpotlightNode({ source: {}, parentArray: null }), /placement array/i);
});

test("moves selected placements together while preserving each vector representation", () => {
  const root = scene();
  const nodes = findSpotlightSceneNodes(root);
  moveSpotlightNodes(nodes, 5, 2, -3);
  assert.deepEqual(root.Objects[0].Translate, { X: 17, Y: 7, Z: -7 });
  assert.deepEqual(root.Objects[1].Translate, [45, 4, 13]);
  const planar = { Objects: [{ Translate: [1, 2] }] };
  const planarNodes = findSpotlightSceneNodes(planar);
  assert.throws(() => moveSpotlightNodes(planarNodes, 1, 1, 0), /no Y coordinate/i);
  assert.deepEqual(planar.Objects[0].Translate, [1, 2]);
  assert.throws(() => moveSpotlightNodes(nodes, Infinity, 0, 0), /finite numbers/i);
});

test("converts canvas drag pixels to rounded X/Z scene offsets", () => {
  assert.deepEqual(spotlightCanvasDragOffset(20, -10, 2), { x: 10, z: 5 });
  assert.deepEqual(spotlightCanvasDragOffset(-7, 7, 2), { x: -3, z: -3 });
  assert.throws(() => spotlightCanvasDragOffset(1, 1, 0), /positive scene scale/i);
});

test("removes selected Spotlight nodes atomically across their parent lists", () => {
  const root = {
    Objects: [{ Id: "a", Translate: { X: 0, Y: 0, Z: 0 } }, { Id: "b", Translate: { X: 1, Y: 0, Z: 0 } }],
    ZoneList: [{ Id: "z1", Translate: { X: 0, Y: 0, Z: 1 } }, { Id: "z2", Translate: { X: 1, Y: 0, Z: 1 } }],
  };
  const [objectA, objectB] = findSpotlightSceneNodes(root);
  const zoneNodes = findSpotlightSceneNodes({ ZoneList: root.ZoneList });
  removeSpotlightNodes([objectA, zoneNodes[1]]);
  assert.deepEqual(root.Objects.map((entry) => entry.Id), ["b"]);
  assert.deepEqual(root.ZoneList.map((entry) => entry.Id), ["z1"]);
  const stale = { ...objectB, parentIndex: 5 };
  assert.throws(() => removeSpotlightNodes([objectB, stale]), /still exist/i);
  assert.equal(root.Objects.length, 1);
});

test("creates bounded placement batches with configurable X/Z spacing and unique IDs", () => {
  const root = {
    Objects: [
      { Id: "obj0", Translate: { X: 10, Y: 2, Z: 20 }, Payload: 9007199254740993n },
      { Id: "obj4", Translate: { X: -1, Y: 0, Z: -1 } },
    ],
  };
  const first = findSpotlightSceneNodes(root)[0];
  const copies = duplicateSpotlightNodes(first, 3, 12.5, -5);
  assert.equal(copies.length, 3);
  assert.deepEqual(copies.map((copy) => copy.Translate), [
    { X: 22.5, Y: 2, Z: 15 },
    { X: 35, Y: 2, Z: 10 },
    { X: 47.5, Y: 2, Z: 5 },
  ]);
  assert.deepEqual(copies.map((copy) => copy.Id), ["obj5", "obj6", "obj7"]);
  assert.ok(copies.every((copy) => copy.Payload === 9007199254740993n));
  assert.equal(root.Objects.length, 5);
});

test("batch placement duplication validates count, spacing, and parent placement", () => {
  const node = findSpotlightSceneNodes(scene())[0];
  assert.throws(() => duplicateSpotlightNodes(node, 0), /between 1 and 500/);
  assert.throws(() => duplicateSpotlightNodes(node, 501), /between 1 and 500/);
  assert.throws(() => duplicateSpotlightNodes(node, 1, Infinity), /finite numbers/);
  assert.throws(() => duplicateSpotlightNodes({ source: {} }, 1), /placement array/i);
});

test("duplicates selected Spotlight placements together across arrays with fresh IDs", () => {
  const root = {
    Objects: [
      { Id: "obj2", Translate: { X: 1, Y: 0, Z: 2 }, UnitConfigName: "A" },
      { Id: "obj8", Translate: { X: 5, Y: 0, Z: 6 }, UnitConfigName: "B" },
    ],
    ZoneList: [
      { Id: "zone4", Translate: { X: -5, Y: 0, Z: 9 }, UnitConfigName: "Zone_A" },
    ],
  };
  const nodes = findSpotlightSceneNodes(root);
  const copies = duplicateSpotlightSelection([nodes[0], nodes[2]], 2, 10, -3);
  assert.equal(copies.length, 4);
  assert.deepEqual(copies.map((copy) => copy.Translate), [
    { X: 11, Y: 0, Z: -1 },
    { X: 21, Y: 0, Z: -4 },
    { X: 5, Y: 0, Z: 6 },
    { X: 15, Y: 0, Z: 3 },
  ]);
  assert.deepEqual(root.Objects.map((entry) => entry.Id), ["obj2", "obj9", "obj10", "obj8"]);
  assert.deepEqual(root.ZoneList.map((entry) => entry.Id), ["zone4", "zone5", "zone6"]);
  const stale = { ...nodes[1], parentIndex: 20 };
  const lengths = [root.Objects.length, root.ZoneList.length];
  assert.throws(() => duplicateSpotlightSelection([nodes[0], stale], 1, 2, 0), /still exist/i);
  assert.deepEqual([root.Objects.length, root.ZoneList.length], lengths);
});

test("recognizes Spotlight ZoneList placements and gives duplicates unique zone IDs", () => {
  const root = {
    ZoneList: [
      {
        Id: "zone0",
        UnitConfigName: "Zone_Middle",
        LayerConfigName: "Common",
        Translate: { X: 100, Y: 0, Z: 200 },
        Rotate: { X: 0, Y: 45, Z: 0 },
        Scale: { X: 1, Y: 1, Z: 1 },
      },
      {
        Id: "zone1",
        UnitConfigName: "Zone_Back",
        LayerConfigName: "Common",
        Translate: { X: -100, Y: 0, Z: 200 },
        Rotate: { X: 0, Y: 0, Z: 0 },
        Scale: { X: 1, Y: 1, Z: 1 },
      },
    ],
  };
  const node = findSpotlightSceneNodes(root)[0];
  assert.equal(node.isZonePlacement, true);
  assert.equal(node.label, "Zone · Zone_Middle");
  const copy = duplicateSpotlightNode(node, 50);
  assert.equal(copy.Id, "zone2");
  assert.equal(copy.LayerConfigName, "Common");
  assert.deepEqual(copy.Translate, { X: 150, Y: 0, Z: 200 });
});

test("duplicates ordinary Spotlight objects with a fresh obj ID", () => {
  const root = {
    Objects: [
      { Id: "obj0", UnitConfigName: "Coin", Translate: { X: 1, Y: 2, Z: 3 } },
      { Id: "obj4", UnitConfigName: "Goomba", Translate: { X: 8, Y: 2, Z: 3 } },
    ],
  };
  const copy = duplicateSpotlightNode(findSpotlightSceneNodes(root)[0]);
  assert.equal(copy.Id, "obj5");
  assert.equal(copy.UnitConfigName, "Coin");
});

test("Spotlight placement duplication preserves BYML BigInt and binary metadata", () => {
  const root = {
    Objects: [{
      Id: "obj0",
      UnitConfigName: "Coin",
      Translate: { X: 1, Y: 2, Z: 3 },
      GameData: { wideValue: 0x100000000n, bytes: new Uint8Array([4, 5, 6]) },
    }],
  };
  const copy = duplicateSpotlightNode(findSpotlightSceneNodes(root)[0], 12);
  assert.equal(copy.GameData.wideValue, 0x100000000n);
  assert.deepEqual(copy.GameData.bytes, new Uint8Array([4, 5, 6]));
  assert.notEqual(copy.GameData.bytes, root.Objects[0].GameData.bytes);
});

test("edits supported BYML coordinate sequences without changing point shapes", () => {
  const root = {
    Paths: {
      Rail: [[0, 1], [20, 30]],
      CameraRoute: [{ X: 5, Y: 2, Z: 8, Speed: 4 }, { X: 9, Y: 3, Z: 12, Speed: 6 }],
      NotAPath: [1, 2, 3],
    },
  };
  const sequences = findSpotlightCoordinateSequences(root);
  assert.equal(sequences.length, 2);

  const rail = sequences.find((sequence) => sequence.label === "Rail");
  setSpotlightSequencePoint(rail, 1, 40, 0, 50);
  assert.deepEqual(root.Paths.Rail[1], [40, 50]);
  const addedIndex = addSpotlightSequencePoint(rail, 100);
  assert.equal(addedIndex, 2);
  assert.deepEqual(root.Paths.Rail[2], [140, 50]);
  removeSpotlightSequencePoint(rail, 2);
  assert.equal(root.Paths.Rail.length, 2);
  assert.throws(() => removeSpotlightSequencePoint(rail, 1), /at least two/i);

  const camera = sequences.find((sequence) => sequence.label === "CameraRoute");
  setSpotlightSequencePoint(camera, 0, 7, 11, 13);
  assert.deepEqual(root.Paths.CameraRoute[0], { X: 7, Y: 11, Z: 13, Speed: 4 });
  addSpotlightSequencePoint(camera, 10);
  assert.deepEqual(root.Paths.CameraRoute[2], { X: 19, Y: 3, Z: 12, Speed: 6 });

  const encoded = encodeByaml(root, { version: 3, byteOrder: "little-endian" });
  const metadata = openSpotlightByml(encoded);
  const rebuilt = rebuildSpotlightByml(metadata.root, metadata);
  const reopened = decodeByaml(rebuilt);
  assert.deepEqual(reopened.root.Paths.Rail, [[0, 1], [40, 50]]);
  assert.deepEqual(JSON.parse(JSON.stringify(reopened.root.Paths.CameraRoute[0])), {
    X: 7, Y: 11, Z: 13, Speed: 4,
  });
});

test("inserts Spotlight path points after the selection while preserving point shape and source values", () => {
  const root = {
    Paths: {
      Rail: [[0, 1], [20, 30], [90, 100]],
      Camera: [{ X: 5, Y: 2, Z: 8, Speed: 4 }, { X: 80, Y: 3, Z: 90, Speed: 6 }],
    },
  };
  const sequences = findSpotlightCoordinateSequences(root);
  const rail = sequences.find((sequence) => sequence.label === "Rail");
  assert.equal(insertSpotlightSequencePoint(rail, 1, 5), 2);
  assert.deepEqual(root.Paths.Rail, [[0, 1], [20, 30], [25, 30], [90, 100]]);
  assert.notEqual(root.Paths.Rail[2], root.Paths.Rail[1]);

  const camera = sequences.find((sequence) => sequence.label === "Camera");
  assert.equal(insertSpotlightSequencePoint(camera, 0, 10), 1);
  assert.deepEqual(root.Paths.Camera[1], { X: 15, Y: 2, Z: 8, Speed: 4 });
  assert.deepEqual(root.Paths.Camera[2], { X: 80, Y: 3, Z: 90, Speed: 6 });
  assert.throws(() => insertSpotlightSequencePoint(rail, 4), /select a valid point/i);
  assert.deepEqual(root.Paths.Rail, [[0, 1], [20, 30], [25, 30], [90, 100]]);
  const reopened = decodeByaml(encodeByaml(root, { version: 3, byteOrder: "little-endian" }));
  assert.deepEqual(reopened.root.Paths.Rail, root.Paths.Rail);
  assert.deepEqual(JSON.parse(JSON.stringify(reopened.root.Paths.Camera)), root.Paths.Camera);
});

test("reorders Spotlight path points without changing point data and rejects invalid destinations", () => {
  const root = {
    Paths: {
      Route: [
        { X: 1, Y: 2, Z: 3, Speed: 4 },
        { X: 10, Y: 20, Z: 30, Speed: 5 },
        { X: 100, Y: 200, Z: 300, Speed: 6 },
      ],
    },
  };
  const sequence = findSpotlightCoordinateSequences(root)[0];
  assert.equal(moveSpotlightSequencePoint(sequence, 2, 1), 1);
  assert.deepEqual(JSON.parse(JSON.stringify(root.Paths.Route)), [
    { X: 1, Y: 2, Z: 3, Speed: 4 },
    { X: 100, Y: 200, Z: 300, Speed: 6 },
    { X: 10, Y: 20, Z: 30, Speed: 5 },
  ]);
  assert.throws(() => moveSpotlightSequencePoint(sequence, 0, 3), /valid source and destination/i);
  const reopened = decodeByaml(encodeByaml(root, { version: 3, byteOrder: "little-endian" }));
  assert.deepEqual(JSON.parse(JSON.stringify(reopened.root.Paths.Route)), JSON.parse(JSON.stringify(root.Paths.Route)));
});

test("preserves BYAML version and byte order when rebuilding editable scene data", () => {
  for (const byteOrder of ["big-endian", "little-endian"]) {
    const original = encodeByaml(scene(), { version: 3, byteOrder });
    const metadata = openSpotlightByml(original);
    const node = findSpotlightSceneNodes(metadata.root)[0];
    setSpotlightPosition(node, 77, -22);
    const rebuilt = rebuildSpotlightByml(metadata.root, metadata);
    const reopened = decodeByaml(rebuilt);
    assert.equal(reopened.byteOrder, byteOrder);
    assert.deepEqual({ ...reopened.root.Objects[0].Translate }, { X: 77, Y: 5, Z: -22 });
  }
});

test("rebuilds a full SZS while preserving entries not edited in the scene editor", () => {
  const byml = encodeByaml(scene(), { version: 3, byteOrder: "little-endian" });
  const source = wrapYaz0Literals(encodeSarc([
    { name: "Stage/SceneData.byml", data: byml },
    { name: "Stage/keep.bin", data: new Uint8Array([8, 6, 7]) },
  ]));
  const archive = openSpotlightArchive(source, "stage.szs");
  assert.deepEqual(archive.bymlPaths, ["Stage/SceneData.byml"]);
  const metadata = openSpotlightByml(archive.entries[0].data);
  const node = findSpotlightSceneNodes(metadata.root)[1];
  setSpotlightPosition(node, 31, 11);
  const replacements = new Map([["Stage/SceneData.byml", rebuildSpotlightByml(metadata.root, metadata)]]);
  const output = rebuildSpotlightArchive(archive, replacements);
  const entries = extractSarcFile(output);
  assert.deepEqual([...entries.find((entry) => entry.name === "Stage/keep.bin").data], [8, 6, 7]);
  const savedByml = openSpotlightByml(entries.find((entry) => entry.name === "Stage/SceneData.byml").data);
  assert.deepEqual(savedByml.root.Objects[1].Translate, [31, 2, 11]);
});

test("adds, replaces, renames, and removes stage archive entries safely", () => {
  const source = wrapYaz0Literals(encodeSarc([
    { name: "Stage/SceneData.byml", data: encodeByaml(scene(), { version: 3 }) },
    { name: "Stage/keep.bin", data: Uint8Array.of(8, 6, 7) },
    { name: "Stage/remove.bin", data: Uint8Array.of(5) },
  ]));
  const archive = openSpotlightArchive(source, "stage.szs");
  const byml = archive.entries.find((entry) => entry.name === "Stage/SceneData.byml");
  const keep = archive.entries.find((entry) => entry.name === "Stage/keep.bin");
  replaceSpotlightArchiveEntry(archive, keep, Uint8Array.of(3, 2, 1));
  renameSpotlightArchiveEntry(archive, keep, "Stage/renamed.bin");
  const added = addSpotlightArchiveEntry(archive, "Stage/custom.bin", Uint8Array.of(4, 5));
  assert.deepEqual(archive.bymlPaths, ["Stage/SceneData.byml"]);
  assert.throws(() => addSpotlightArchiveEntry(archive, "../escape.bin", new Uint8Array()), /cannot contain/i);
  assert.throws(() => addSpotlightArchiveEntry(archive, "Stage/RENAMED.bin", new Uint8Array()), /already exists/i);
  const removed = archive.entries.find((entry) => entry.name === "Stage/remove.bin");
  removeSpotlightArchiveEntry(archive, removed);
  assert.equal(archive.entries.includes(removed), false);
  assert.deepEqual([...keep.data], [3, 2, 1]);
  assert.ok(archive.entries.includes(byml));
  assert.ok(archive.entries.includes(added));
  const rebuiltEntries = extractSarcFile(rebuildSpotlightArchive(archive, new Map()));
  assert.deepEqual([...rebuiltEntries.find((entry) => entry.name === "Stage/renamed.bin").data], [3, 2, 1]);
  assert.deepEqual([...rebuiltEntries.find((entry) => entry.name === "Stage/custom.bin").data], [4, 5]);
  assert.equal(rebuiltEntries.some((entry) => entry.name === "Stage/remove.bin"), false);
  assert.ok(rebuiltEntries.some((entry) => entry.name === "Stage/SceneData.byml"));
});

test("rejects stage archives without files and non-finite scene positions", () => {
  assert.throws(() => rebuildSpotlightArchive({ entries: [] }, new Map()), /open a SARC/i);
  const node = findSpotlightSceneNodes(scene())[0];
  assert.throws(() => setSpotlightPosition(node, Number.NaN, 1), /finite/i);
});

test("appends line, circle, and square templates using the selected path point shape", () => {
  const objectRoot = { Paths: { Rail: [{ x: 1, y: 2, z: 3 }, { x: 5, y: 6, z: 7 }] } };
  const objectSequence = findSpotlightCoordinateSequences(objectRoot)[0];
  const line = appendSpotlightSequenceShape(objectSequence, "line", 2, 20);
  assert.deepEqual(line, { firstIndex: 2, count: 2 });
  assert.deepEqual(objectRoot.Paths.Rail.slice(2), [
    { x: 15, y: 6, z: 7 },
    { x: 25, y: 6, z: 7 },
  ]);
  const arrayRoot = { Paths: { Rail: [[0, 0], [0, 0]] } };
  const arraySequence = findSpotlightCoordinateSequences(arrayRoot)[0];
  assert.deepEqual(appendSpotlightSequenceShape(arraySequence, "circle", 8, 10), { firstIndex: 2, count: 8 });
  assert.equal(arrayRoot.Paths.Rail.length, 10);
  assert.ok(arrayRoot.Paths.Rail.slice(2).every((point) => point.length === 2));
  assert.deepEqual(appendSpotlightSequenceShape(arraySequence, "square", 4, 20), { firstIndex: 10, count: 4 });
  assert.equal(arrayRoot.Paths.Rail.length, 14);
});

test("path templates refuse metadata-bearing points and invalid sizes without partial edits", () => {
  const sequence = { points: [{ Position: [0, 0, 0], ControlIn: [1, 2, 3] }, { Position: [4, 0, 0], ControlIn: [5, 2, 3] }] };
  const before = structuredClone(sequence.points);
  assert.throws(() => appendSpotlightSequenceShape(sequence, "line", 2, 20), /extra metadata/i);
  assert.deepEqual(sequence.points, before);
  const simple = { points: [[0, 0], [5, 5]] };
  assert.throws(() => appendSpotlightSequenceShape(simple, "circle", 2, 10), /3 to 500/i);
  assert.throws(() => appendSpotlightSequenceShape(simple, "line", 2, 0), /positive finite/i);
  assert.deepEqual(simple.points, [[0, 0], [5, 5]]);
});
