import assert from "node:assert/strict";
import test from "node:test";

import {
  addMapbinNode,
  collectMapbinNodes,
  duplicateMapbinNode,
  duplicateMapbinNodes,
  MapbinVisualEditor,
  moveMapbinNodes,
  removeMapbinNode,
  removeMapbinNodes,
  updateMapbinNodeData,
  updateMapbinNodeName,
} from "./mapbin-visual-editor.js";
import { decodeMapbin, encodeMapbin } from "./mapbin.js";

const sample = () => ({
  root: {
    nodeType: 0,
    nodeKind: "MapSet",
    data: {},
    children: {
      MapObjSet: [{
        nodeType: 2,
        nodeKind: "MapObjSet",
        data: { name: "WoollyTree", position: { x: 10, y: 20, z: 4 } },
        children: {},
      }],
      MapPath: [{
        nodeType: 6,
        nodeKind: "MapPath",
        data: { name: "Walkway", points: [{ x: 1, y: 2 }, { x: 5, y: 8 }] },
        children: {},
      }],
      MapRect: [{
        nodeType: 7,
        nodeKind: "MapRect",
        data: { name: "CameraBounds", boundsStart: { x: 0, y: 0 }, boundsEnd: { x: 20, y: 10 } },
        children: {},
      }],
    },
  },
});

function emptyMapbin(version) {
  version = Math.fround(version);
  return {
    version,
    objectTypes: [],
    itemTypes: [],
    collisionTypes: [],
    rectTypes: [],
    enemyTypes: [],
    unkTypes1: [],
    opaqueTrailingBase64: "",
    root: {
      nodeType: 0,
      nodeKind: "MapSet",
      data: {
        unk1: version >= Math.fround(4.7) ? 0 : null,
        boundsStart: { x: 0, y: 0 },
        boundsEnd: { x: 100, y: 50 },
      },
      children: {},
    },
  };
}

test("collects positioned MAPBIN objects, path points, and rectangle bounds", () => {
  const nodes = collectMapbinNodes(sample());
  assert.deepEqual(nodes.map((node) => node.kind), ["MapObjSet", "MapPath", "MapPath", "MapRect"]);
  assert.equal(nodes[0].name, "WoollyTree");
  assert.equal(nodes[0].hasZ, true);
  assert.deepEqual(nodes[1].point, { x: 1, y: 2, z: 0 });
  assert.equal(nodes[3].point.x, 10);
  assert.equal(nodes[3].point.y, 5);
});

test("moving a 3D object updates its binary model position data", () => {
  const data = sample();
  const object = collectMapbinNodes(data)[0];
  object.setPosition(-3.5, 44, 7);
  assert.deepEqual(data.root.children.MapObjSet[0].data.position, { x: -3.5, y: 44, z: 7 });
});

test("moves selected MAPBIN nodes together while preserving rectangle geometry", () => {
  const data = sample();
  const nodes = collectMapbinNodes(data);
  moveMapbinNodes(nodes, 2, -3);
  assert.deepEqual(data.root.children.MapObjSet[0].data.position, { x: 12, y: 17, z: 4 });
  assert.deepEqual(data.root.children.MapPath[0].data.points, [{ x: 3, y: -1 }, { x: 7, y: 5 }]);
  assert.deepEqual(data.root.children.MapRect[0].data.boundsStart, { x: 2, y: -3 });
  assert.deepEqual(data.root.children.MapRect[0].data.boundsEnd, { x: 22, y: 7 });
  const atomic = sample();
  const first = collectMapbinNodes(atomic)[0];
  const overflow = {
    key: "overflow",
    point: { x: 3.4028234663852886e38, y: 0 },
    setPosition() { throw new Error("a rejected move must not reach mutation"); },
  };
  assert.throws(() => moveMapbinNodes([first, overflow], 1e38, 0), /no nodes were moved/i);
  assert.deepEqual(atomic.root.children.MapObjSet[0].data.position, { x: 10, y: 20, z: 4 });
  assert.throws(() => moveMapbinNodes(nodes, Infinity, 0), /finite 32-bit/i);
});

test("editing positioned MAPBIN node data survives binary rebuild and decode", () => {
  const data = {
    version: 4.0,
    objectTypes: [],
    itemTypes: [],
    collisionTypes: [],
    rectTypes: [],
    enemyTypes: [],
    unkTypes1: [],
    opaqueTrailingBase64: "",
    root: {
      nodeType: 0,
      data: { unk1: null, boundsStart: { x: 0, y: 0 }, boundsEnd: { x: 100, y: 50 } },
      children: {
        MapObjSet: [{
          nodeType: 2,
          data: {
            name: "WoollyTree",
            position: { x: 10, y: 20, z: 4 },
            unk3: 0,
            unk4: { x: 0, y: 0 },
            unk5: "",
            unk8: { x: 0, y: 0 },
            unk9: { x: 0, y: 0 },
            params: { intValues: [0, 0, 0, 0, 0], floatValues: [0, 0, 0, 0, 0], stringValues: ["", "", "", "", ""] },
          },
          children: {},
        }],
      },
    },
  };
  const node = collectMapbinNodes(data)[0];
  updateMapbinNodeData(data, node.key, {
    ...node.sourceData,
    params: { ...node.sourceData.params, intValues: [7, 0, 0, 0, 0] },
  });
  const rebuilt = encodeMapbin(data);
  const decoded = decodeMapbin(rebuilt);
  assert.equal(decoded.data.root.children.MapObjSet[0].data.name, "WoollyTree");
  assert.equal(decoded.data.root.children.MapObjSet[0].data.params.intValues[0], 7);
});

test("refuses non-object MAPBIN node property edits", () => {
  assert.throws(() => updateMapbinNodeData(sample(), "root/MapObjSet[0]", []), /JSON object/i);
});

for (const version of [4.0, 4.42, 4.43, 4.44, 4.45, 4.5, 4.6, 4.7, 4.71, 4.72, 4.75]) {
  test(`adds every supported MAPBIN child type with valid defaults at version ${version}`, () => {
    const kinds = [
      "MapPolySet", "MapObjSet", "MapItemSet", "MapEnemySet", "MapLocator",
      "MapPath", "MapRect", "MapCircle", "MapTerrain",
    ];
    for (const kind of kinds) {
      const data = emptyMapbin(version);
      const { key, node } = addMapbinNode(data, kind, 12.5, -3, "AddedNode");
      assert.equal(key, `root/${kind}[0]`);
      assert.equal(node.data.position?.x ?? node.data.points?.[0]?.x ?? node.data.boundsStart?.x ?? node.data.line?.start?.x, 12.5);
      const rebuilt = decodeMapbin(encodeMapbin(data)).data;
      assert.equal(rebuilt.root.children[kind][0].nodeKind, kind);
    }
  });
}

test("MAPBIN node creation validates type, root, coordinates, and byte-limited names", () => {
  assert.throws(() => addMapbinNode(sample(), "UnknownKind", 0, 0), /Unsupported MAPBIN child type/);
  assert.throws(() => addMapbinNode({ version: 4, root: null }, "MapLocator", 0, 0), /MapSet root/);
  assert.throws(() => addMapbinNode(emptyMapbin(4), "MapCircle", Infinity, 0), /finite/);
  assert.throws(() => addMapbinNode(emptyMapbin(4), "MapObjSet", 0, 0, "x".repeat(33)), /32-byte limit/);
});

test("edits direct-string MAPBIN node names and preserves them in a binary round-trip", () => {
  const data = emptyMapbin(4.75);
  const { key } = addMapbinNode(data, "MapLocator", 4, 9, "OldLocator");
  const edited = updateMapbinNodeName(data, key, "北風");
  assert.equal(edited.name, "北風");
  const reopened = decodeMapbin(encodeMapbin(data)).data;
  assert.equal(reopened.root.children.MapLocator[0].data.name, "北風");
});

test("MAPBIN object and item names update their shared string tables safely", () => {
  const data = emptyMapbin(4.75);
  const objectKey = addMapbinNode(data, "MapObjSet", 4, 9, "OldObject").key;
  const itemKey = addMapbinNode(data, "MapItemSet", 14, 19, "OldItem").key;
  updateMapbinNodeName(data, objectKey, "NewObject");
  updateMapbinNodeName(data, itemKey, "NewItem");
  const reopened = decodeMapbin(encodeMapbin(data)).data;
  assert.equal(reopened.root.children.MapObjSet[0].data.name, "NewObject");
  assert.equal(reopened.root.children.MapItemSet[0].data.name, "NewItem");
  assert.ok(reopened.objectTypes.includes("NewObject"));
  assert.ok(reopened.itemTypes.includes("NewItem"));
});

test("MAPBIN name editing checks byte limits and refuses unresolved references", () => {
  const data = emptyMapbin(4.75);
  const locator = addMapbinNode(data, "MapLocator", 0, 0, "Locator").key;
  const enemy = addMapbinNode(data, "MapEnemySet", 0, 0, "Enemy").key;
  const object = addMapbinNode(data, "MapObjSet", 0, 0, "Tree").key;
  data.root.children.MapObjSet[0].data.name = { unresolvedIndex: 12 };
  assert.throws(() => updateMapbinNodeName(data, locator, "é".repeat(33)), /64-byte field limit/i);
  assert.throws(() => updateMapbinNodeName(data, enemy, "x".repeat(33)), /32-byte field limit/i);
  assert.throws(() => updateMapbinNodeName(data, locator, "bad\u0000name"), /null character/i);
  assert.throws(() => updateMapbinNodeName(data, object, "Changed"), /plain-text name/i);
});

test("MAPBIN rebuild refuses unresolved table references and null-containing strings", () => {
  const unresolved = emptyMapbin(4.75);
  unresolved.root.children.MapPolySet = [{
    nodeType: 1,
    nodeKind: "MapPolySet",
    data: {
      line: {
        start: { x: 0, y: 0 },
        end: { x: 1, y: 1 },
        collisionNormal: { x: 0, y: 1 },
      },
      collisionType: { unresolvedIndex: 12 },
      unk3: 0,
    },
    children: {},
  }];
  assert.throws(() => encodeMapbin(unresolved), /unresolved MAPBIN table index 12/i);

  const nullName = emptyMapbin(4.75);
  addMapbinNode(nullName, "MapLocator", 0, 0, "valid");
  nullName.root.children.MapLocator[0].data.name = "not\0representable";
  assert.throws(() => encodeMapbin(nullName), /cannot contain a null character/i);
});

test("deletes only the selected MAPBIN node and rebuilds the remaining level data", () => {
  const data = emptyMapbin(4.75);
  addMapbinNode(data, "MapObjSet", 10, 20, "KeepMe");
  addMapbinNode(data, "MapLocator", 30, 40, "RemoveMe");
  const removed = removeMapbinNode(data, "root/MapLocator[0]");
  assert.equal(removed.data.name, "RemoveMe");
  const decoded = decodeMapbin(encodeMapbin(data)).data;
  assert.deepEqual(decoded.root.children.MapLocator, []);
  assert.equal(decoded.root.children.MapObjSet[0].data.name, "KeepMe");
});

test("deletes selected MAPBIN path points and nodes safely as one group", () => {
  const data = sample();
  const nodes = collectMapbinNodes(data);
  assert.equal(removeMapbinNodes(data, [nodes[1].key, nodes[2].key, nodes[3].key]), 3);
  assert.deepEqual(data.root.children.MapPath[0].data.points, []);
  assert.deepEqual(data.root.children.MapRect, []);
  assert.deepEqual(data.root.children.MapObjSet.map((node) => node.data.name), ["WoollyTree"]);

  const atomic = sample();
  const before = JSON.stringify(atomic);
  const initialNodes = collectMapbinNodes(atomic);
  assert.throws(() => removeMapbinNodes(atomic, [
    initialNodes[0].key,
    "root/MapObjSet[99]",
  ]), /no longer exists/i);
  assert.equal(JSON.stringify(atomic), before);
  assert.throws(() => removeMapbinNodes(atomic, [
    initialNodes[1].key.replace(/\/point \d+$/, ""),
    initialNodes[1].key,
  ]), /path or its points/i);
});

test("duplicates nested MAPBIN nodes with shifted positions and preserves their source", () => {
  const data = emptyMapbin(4.75);
  addMapbinNode(data, "MapObjSet", 10, 20, "Parent");
  data.root.children.MapObjSet[0].children.MapLocator = [{
    nodeType: 5,
    nodeKind: "MapLocator",
    data: { name: "Child", position: { x: 2, y: 3, z: 4 }, params: { intValues: [1, 2, 3], floatValues: [0, 0, 0], stringValues: ["", "", ""] } },
    children: {},
  }];
  const { key } = duplicateMapbinNode(data, "root/MapObjSet[0]/MapLocator[0]", 8, -5);
  const children = data.root.children.MapObjSet[0].children.MapLocator;
  assert.equal(key, "root/MapObjSet[0]/MapLocator[1]");
  assert.deepEqual(children[0].data.position, { x: 2, y: 3, z: 4 });
  assert.deepEqual(children[1].data.position, { x: 10, y: -2, z: 4 });
  assert.deepEqual(children[1].data.params.intValues, [1, 2, 3]);
  const reopened = decodeMapbin(encodeMapbin(data)).data;
  assert.deepEqual(reopened.root.children.MapObjSet[0].children.MapLocator[1].data.position, { x: 10, y: -2, z: 4 });
});

test("duplicates MAPBIN selections atomically and returns each new marker key", () => {
  const data = sample();
  const nodes = collectMapbinNodes(data);
  const duplicates = duplicateMapbinNodes(data, [nodes[0].key, nodes[3].key], 3, -2);
  assert.equal(duplicates.length, 2);
  assert.deepEqual(data.root.children.MapObjSet.map((node) => node.data.position), [
    { x: 10, y: 20, z: 4 },
    { x: 13, y: 18, z: 4 },
  ]);
  assert.deepEqual(data.root.children.MapRect.map((node) => [node.data.boundsStart, node.data.boundsEnd]), [
    [{ x: 0, y: 0 }, { x: 20, y: 10 }],
    [{ x: 3, y: -2 }, { x: 23, y: 8 }],
  ]);
  const rebuiltNodes = collectMapbinNodes(data);
  assert.ok(duplicates.every((duplicate) => rebuiltNodes.some((node) => node.key === duplicate.selectedKey)));

  const atomic = sample();
  atomic.root.children.MapObjSet[0].children.MapLocator = [{
    nodeType: 5,
    nodeKind: "MapLocator",
    data: { name: "Nested", position: { x: 2, y: 3, z: 0 } },
    children: {},
  }];
  const before = JSON.stringify(atomic);
  const atomicNodes = collectMapbinNodes(atomic);
  assert.throws(() => duplicateMapbinNodes(atomic, [atomicNodes[0].key, atomicNodes[3].key], 1e39, 0), /finite 32-bit/i);
  assert.equal(JSON.stringify(atomic), before);
  assert.throws(() => duplicateMapbinNodes(atomic, [
    "root/MapObjSet[0]",
    "root/MapObjSet[0]/MapLocator[0]",
  ]), /parent and its child/i);
});

test("duplicates a selected MAPBIN path marker as a shifted path", () => {
  const data = emptyMapbin(4.75);
  const { key } = addMapbinNode(data, "MapPath", 1, 2, "Route");
  const source = data.root.children.MapPath[0];
  source.data.points = [{ x: 1, y: 2 }, { x: 7, y: 9 }];
  const result = duplicateMapbinNode(data, `${key}/point 2`, -3, 6);
  const copy = data.root.children.MapPath[1];
  assert.equal(result.key, "root/MapPath[1]");
  assert.equal(result.selectedKey, "root/MapPath[1]/point 1");
  assert.deepEqual(copy.data.points, [{ x: -2, y: 8 }, { x: 4, y: 15 }]);
  assert.deepEqual(source.data.points, [{ x: 1, y: 2 }, { x: 7, y: 9 }]);
  assert.equal(decodeMapbin(encodeMapbin(data)).data.root.children.MapPath.length, 2);
});

test("rejects invalid MAPBIN duplicate paths or offsets without adding a node", () => {
  const data = emptyMapbin(4.75);
  addMapbinNode(data, "MapLocator", 1, 2, "Locator");
  assert.throws(() => duplicateMapbinNode(data, "root/MapLocator[8]", 4, 4), /no longer exists/i);
  assert.throws(() => duplicateMapbinNode(data, "root/MapLocator[0]", Infinity, 4), /finite numbers/i);
  assert.equal(data.root.children.MapLocator.length, 1);
});

test("MAPBIN node deletion resolves nested paths and refuses path-point keys", () => {
  const data = emptyMapbin(4.75);
  addMapbinNode(data, "MapObjSet", 10, 20, "Parent");
  const parent = data.root.children.MapObjSet[0];
  parent.children.MapLocator = [
    {
      nodeType: 5, nodeKind: "MapLocator",
      data: {
        name: "Nested", position: { x: 2, y: 3, z: 0 },
        params: { intValues: [0, 0, 0], floatValues: [0, 0, 0], stringValues: ["", "", ""] },
      },
      children: {},
    },
  ];
  assert.equal(removeMapbinNode(data, "root/MapObjSet[0]/MapLocator[0]").data.name, "Nested");
  assert.throws(() => removeMapbinNode(data, "root/MapPath[0]/point 1"), /not a path marker/i);
  assert.throws(() => removeMapbinNode(data, "root/MapLocator[9]"), /no longer exists/i);
});

test("moving a MAPBIN path marker updates only that path point", () => {
  const data = sample();
  const point = collectMapbinNodes(data)[1];
  point.setPosition(9, -4);
  assert.deepEqual(data.root.children.MapPath[0].data.points, [{ x: 9, y: -4 }, { x: 5, y: 8 }]);
});

test("moving a MAPBIN rectangle keeps its width and height", () => {
  const data = sample();
  const rect = collectMapbinNodes(data)[3];
  rect.setPosition(40, 60);
  assert.deepEqual(data.root.children.MapRect[0].data.boundsStart, { x: 30, y: 55 });
  assert.deepEqual(data.root.children.MapRect[0].data.boundsEnd, { x: 50, y: 65 });
});

test("returns no points for an empty or missing MAPBIN tree", () => {
  assert.deepEqual(collectMapbinNodes(null), []);
  assert.deepEqual(collectMapbinNodes({ root: null }), []);
});

test("a visual coordinate edit survives a MAPBIN binary rebuild and decode", () => {
  const data = {
    version: 4.0,
    objectTypes: [],
    itemTypes: [],
    collisionTypes: [],
    rectTypes: [],
    enemyTypes: [],
    unkTypes1: [],
    opaqueTrailingBase64: "",
    root: {
      nodeType: 0,
      data: { unk1: null, boundsStart: { x: 0, y: 0 }, boundsEnd: { x: 100, y: 50 } },
      children: {
        MapObjSet: [{
          nodeType: 2,
          data: {
            name: "WoollyTree",
            position: { x: 10, y: 20, z: 4 },
            unk3: 0,
            unk4: { x: 0, y: 0 },
            unk5: "",
            unk8: { x: 0, y: 0 },
            unk9: { x: 0, y: 0 },
            params: { intValues: [0, 0, 0, 0, 0], floatValues: [0, 0, 0, 0, 0], stringValues: ["", "", "", "", ""] },
          },
          children: {},
        }],
      },
    },
  };
  const object = collectMapbinNodes(data)[0];
  object.setPosition(55.25, -12.5, 8);
  const rebuilt = encodeMapbin(data);
  const decoded = decodeMapbin(rebuilt);
  assert.deepEqual(decoded.data.root.children.MapObjSet[0].data.position, { x: 55.25, y: -12.5, z: 8 });
});

test("canvas selection and dragging update the selected MAPBIN node", () => {
  const previousWindow = globalThis.window;
  const calls = [];
  const context = Object.fromEntries([
    "setTransform", "clearRect", "fillRect", "beginPath", "moveTo", "lineTo",
    "closePath", "fill", "stroke", "arc", "roundRect", "fillText",
  ].map((name) => [name, () => {}]));
  const handlers = {};
  const rect = { left: 0, top: 0, width: 500, height: 300 };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => context,
    getBoundingClientRect: () => rect,
    addEventListener: (name, handler) => { handlers[name] = handler; },
    setPointerCapture: () => {},
  };
  globalThis.window = { devicePixelRatio: 1, addEventListener: () => {} };
  try {
    const data = sample();
    const editor = new MapbinVisualEditor(canvas, { onChange: (...args) => calls.push(args) });
    editor.setData(data);
    const before = editor.worldToScreen(editor.getSelected().point);
    handlers.pointerdown({ clientX: before.x, clientY: before.y, pointerId: 1, preventDefault() {} });
    handlers.pointermove({ clientX: before.x + 40, clientY: before.y - 20 });
    handlers.pointerup();
    assert.equal(calls.length, 1);
    assert.equal(data.root.children.MapObjSet[0].data.position.x > 10, true);
    assert.equal(data.root.children.MapObjSet[0].data.position.y > 20, true);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("canvas modifier selection drags multiple MAPBIN nodes together", () => {
  const previousWindow = globalThis.window;
  const context = Object.fromEntries([
    "setTransform", "clearRect", "fillRect", "beginPath", "moveTo", "lineTo",
    "closePath", "fill", "stroke", "arc", "roundRect", "fillText",
  ].map((name) => [name, () => {}]));
  const handlers = {};
  const rect = { left: 0, top: 0, width: 500, height: 300 };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => context,
    getBoundingClientRect: () => rect,
    addEventListener: (name, handler) => { handlers[name] = handler; },
    setPointerCapture: () => {},
  };
  globalThis.window = { devicePixelRatio: 1, addEventListener: () => {} };
  try {
    const data = sample();
    let lastChange = null;
    const editor = new MapbinVisualEditor(canvas, {
      onChange: (...args) => { lastChange = args; },
    });
    editor.setData(data);
    const initial = collectMapbinNodes(data);
    const selectedPathPoint = initial[1];
    const screen = editor.worldToScreen(selectedPathPoint.point);
    const scale = editor.transform.scale;
    handlers.pointerdown({
      clientX: screen.x, clientY: screen.y, pointerId: 3, shiftKey: true, preventDefault() {},
    });
    assert.equal(editor.getSelectedNodes().length, 2);
    handlers.pointermove({ clientX: screen.x + 3 * scale, clientY: screen.y - 4 * scale });
    handlers.pointerup();
    assert.deepEqual(data.root.children.MapObjSet[0].data.position, { x: 13, y: 24, z: 4 });
    assert.equal(data.root.children.MapPath[0].data.points[0].x, 4);
    assert.ok(Math.abs(data.root.children.MapPath[0].data.points[0].y - 6) < 1e-9);
    assert.equal(lastChange[2].length, 2);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("canvas Ctrl+A selects all MAPBIN markers and Escape clears them", () => {
  const previousWindow = globalThis.window;
  const context = Object.fromEntries([
    "setTransform", "clearRect", "fillRect", "beginPath", "moveTo", "lineTo",
    "closePath", "fill", "stroke", "arc", "roundRect", "fillText",
  ].map((name) => [name, () => {}]));
  const handlers = {};
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 300 }),
    addEventListener: (name, handler) => { handlers[name] = handler; },
  };
  globalThis.window = { devicePixelRatio: 1, addEventListener: () => {} };
  try {
    const editor = new MapbinVisualEditor(canvas);
    editor.setData(sample());
    let prevented = false;
    handlers.keydown({
      key: "a", ctrlKey: true, metaKey: false, altKey: false,
      preventDefault() { prevented = true; },
    });
    assert.equal(prevented, true);
    assert.equal(editor.getSelectedNodes().length, editor.nodes.length);
    handlers.keydown({
      key: "Escape", ctrlKey: false, metaKey: false, altKey: false,
      preventDefault() { prevented = true; },
    });
    assert.equal(editor.getSelectedNodes().length, 0);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("canvas renders loaded object sprites and keeps selection outlines", () => {
  const previousWindow = globalThis.window;
  let drawCount = 0;
  let outlineCount = 0;
  const context = Object.fromEntries([
    "setTransform", "clearRect", "fillRect", "beginPath", "moveTo", "lineTo",
    "closePath", "fill", "stroke", "arc", "roundRect", "fillText", "save",
    "translate", "rotate", "restore",
  ].map((name) => [name, () => {}]));
  context.drawImage = () => { drawCount += 1; };
  context.strokeRect = () => { outlineCount += 1; };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 300 }),
    addEventListener: () => {},
  };
  globalThis.window = { devicePixelRatio: 1, addEventListener: () => {} };
  try {
    const image = { complete: true, naturalWidth: 24, naturalHeight: 32 };
    const editor = new MapbinVisualEditor(canvas, {
      getNodeImage: (node) => node.name === "WoollyTree"
        ? { image, anchor: "bottom_center", rotation: 0.25 }
        : null,
    });
    editor.setData(sample());
    assert.equal(drawCount, 1);
    assert.equal(outlineCount, 1);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
