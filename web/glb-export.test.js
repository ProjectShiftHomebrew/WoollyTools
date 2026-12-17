import assert from "node:assert/strict";
import test from "node:test";
import { bfresModelsToGlb, getBfresGlbExportSummary } from "./glb-export.js";
import { parseGlbMeshImport } from "./bfres-mesh-inject.js";

const fixture = {
  models: [{
    name: "Triangle",
    shapes: [{
      name: "surface",
      material: "paint",
      positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      uvs: Float32Array.from([0, 0, 1, 0, 0, 1]),
      indices: Uint16Array.from([0, 1, 2]),
    }],
  }],
};

function readGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x46546c67);
  assert.equal(view.getUint32(4, true), 2);
  assert.equal(view.getUint32(8, true), bytes.length);
  const jsonLength = view.getUint32(12, true);
  assert.equal(view.getUint32(16, true), 0x4e4f534a);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)).trim());
  const binHeader = 20 + jsonLength;
  assert.equal(view.getUint32(binHeader + 4, true), 0x004e4942);
  const binLength = view.getUint32(binHeader, true);
  return { json, binary: bytes.subarray(binHeader + 8, binHeader + 8 + binLength) };
}

function readAccessor({ json, binary }, index) {
  const accessor = json.accessors[index];
  const bufferView = json.bufferViews[accessor.bufferView];
  const byteOffset = (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
  const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type];
  const componentBytes = accessor.componentType === 5126 ? 4 : accessor.componentType === 5125 ? 4 : 2;
  const read = accessor.componentType === 5126
    ? (offset) => new DataView(binary.buffer, binary.byteOffset, binary.byteLength).getFloat32(offset, true)
    : accessor.componentType === 5125
      ? (offset) => new DataView(binary.buffer, binary.byteOffset, binary.byteLength).getUint32(offset, true)
      : (offset) => new DataView(binary.buffer, binary.byteOffset, binary.byteLength).getUint16(offset, true);
  const stride = bufferView.byteStride || components * componentBytes;
  return Array.from({ length: accessor.count }, (_, row) =>
    Array.from({ length: components }, (_, column) => read(byteOffset + row * stride + column * componentBytes)));
}

test("exports valid GLB 2.0 with vertex, UV, normal and index accessors", () => {
  const glb = readGlb(bfresModelsToGlb(fixture));
  const { json, binary } = glb;
  assert.equal(json.asset.version, "2.0");
  assert.deepEqual(json.asset.extras.woollyToolsExportSummary.included, [
    "positions",
    "triangle indices",
    "material names",
    "available normals",
    "available UVs",
  ]);
  assert.ok(json.asset.extras.woollyToolsExportSummary.omitted.includes("BFRES animation tracks are not exported."));
  assert.ok(json.asset.extras.woollyToolsExportSummary.omitted.some((item) =>
    item.includes("Wii U BFRES versions 2.x and 3.x")));
  assert.ok(json.asset.extras.woollyToolsExportSummary.omitted.some((item) =>
    item.includes("materials and bones are read-only")));
  assert.equal(json.nodes[0].name, "Triangle");
  assert.equal(json.meshes[0].primitives[0].material, 0);
  assert.deepEqual(Object.keys(json.meshes[0].primitives[0].attributes).sort(), ["NORMAL", "POSITION", "TEXCOORD_0"]);
  assert.equal(json.materials[0].name, "paint");
  assert.equal(json.accessors.length, 4);
  assert.equal(binary.length, json.buffers[0].byteLength);
  for (const bufferView of json.bufferViews) {
    assert.ok(bufferView.byteOffset + bufferView.byteLength <= binary.length);
  }
  assert.deepEqual(json.accessors[0].min, [0, 0, 0]);
  assert.deepEqual(json.accessors[0].max, [1, 1, 0]);
  assert.deepEqual(readAccessor(glb, json.meshes[0].primitives[0].attributes.POSITION), [
    [0, 0, 0], [1, 0, 0], [0, 1, 0],
  ]);
  assert.deepEqual(readAccessor(glb, json.meshes[0].primitives[0].indices), [[0], [1], [2]]);
});

test("GLB export metadata identifies skeletal, texture, and vertex-attribute omissions", () => {
  const parsed = {
    warnings: ["Shape hidden in the source model could not be decoded."],
    models: [{
      name: "Skinned",
      boneCount: 1,
      bones: [{ name: "root", parentIndex: -1 }],
      skeleton: { bones: [{ name: "root", parentIndex: -1, local: Float64Array.from([
        1, 0, 0, 0,
        0, 1, 0, 2,
        0, 0, 1, 0,
        0, 0, 0, 1,
      ]) }] },
      materialData: [{ name: "paint", shadingModel: "Lambert", textures: [{ name: "albedo", sampler: "_a0" }] }],
      shapes: [{
        ...fixture.models[0].shapes[0],
        materialIndex: 0,
        skinCount: 1,
        attributes: [{ name: "_p0" }, { name: "_n0" }, { name: "_u0" }, { name: "_w0" }],
      }],
    }],
  };
  const summary = getBfresGlbExportSummary(parsed);
  assert.ok(summary.included.includes("bone hierarchy as reference nodes"));
  assert.ok(summary.omitted.some((item) => item.includes("Wii U BFRES versions 2.x and 3.x")));
  assert.ok(summary.omitted.some((item) => item.includes("materials and bones are read-only")));
  assert.ok(summary.omitted.some((item) => item.includes("Skin weights")));
  assert.ok(summary.omitted.some((item) => item.includes("texture images")));
  assert.ok(summary.omitted.some((item) => item.includes("shader assignments")));
  assert.ok(summary.omitted.includes("Vertex attributes not exported: _w0."));
  assert.ok(summary.omitted.includes("BFRES model warning: Shape hidden in the source model could not be decoded."));
  const glb = readGlb(bfresModelsToGlb(parsed));
  const { json } = glb;
  assert.deepEqual(json.asset.extras.woollyToolsExportSummary, summary);
  assert.equal(json.nodes[0].name, "Skinned");
  assert.deepEqual(json.nodes[0].children, [1, 2]);
  assert.deepEqual(json.nodes[2].matrix.slice(12, 15), [0, 2, 0]);
  assert.deepEqual(json.materials[0].extras.woollyToolsTextures, [
    { name: "albedo", sampler: "_a0" },
  ]);
});

test("exports multiple model hierarchies and preserves bone transforms and material references", () => {
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const parsed = {
    models: [
      fixture.models[0],
      {
        name: "Rigged",
        skeleton: { bones: [
          { name: "root", parentIndex: -1, local: Float64Array.from(identity) },
          { name: "child", parentIndex: 0, local: Float64Array.from([
            1, 0, 0, 3,
            0, 1, 0, 0,
            0, 0, 1, 0,
            0, 0, 0, 1,
          ]) },
        ] },
        materialData: [{ name: "cloth", shadingModel: "Basic" }],
        shapes: [{ ...fixture.models[0].shapes[0], name: "panel", material: "cloth", materialIndex: 0 }],
      },
    ],
  };
  const glb = readGlb(bfresModelsToGlb(parsed));
  const { json } = glb;
  assert.deepEqual(json.scenes[0].nodes, [0, 1]);
  assert.equal(json.nodes[0].name, "Triangle");
  assert.equal(json.nodes[1].name, "Rigged");
  assert.deepEqual(json.nodes[1].children, [2, 3]);
  assert.deepEqual(json.nodes[3].children, [4]);
  assert.deepEqual(json.nodes[4].matrix.slice(12, 15), [3, 0, 0]);
  assert.equal(json.meshes[1].primitives[0].material, 1);
  assert.deepEqual(readAccessor(glb, json.meshes[1].primitives[0].attributes.POSITION), [
    [0, 0, 0], [1, 0, 0], [0, 1, 0],
  ]);
  for (const node of json.nodes) {
    for (const child of node.children || []) assert.ok(child < json.nodes.length);
  }
  const reopened = parseGlbMeshImport(bfresModelsToGlb(parsed));
  assert.deepEqual(reopened.models.map((model) => model.name), ["Triangle", "Rigged"]);
  assert.deepEqual(reopened.models[1].shapes.map((shape) => shape.name), ["panel"]);
});

test("exports index buffers as unsigned 32-bit when the mesh requires it", () => {
  const positions = new Float32Array(65538 * 3);
  const bytes = bfresModelsToGlb({
    models: [{
      name: "Large",
      shapes: [{ name: "mesh", positions, indices: Uint32Array.from([0, 1, 65537]) }],
    }],
  });
  const { json } = readGlb(bytes);
  const index = json.meshes[0].primitives[0].indices;
  assert.equal(json.accessors[index].componentType, 5125);
});

test("refuses malformed vertices, indices and absent model names", () => {
  assert.throws(() => bfresModelsToGlb({ models: [] }), /matches/);
  assert.throws(() => bfresModelsToGlb(fixture, { modelName: "missing" }), /matches/);
  const invalid = structuredClone(fixture);
  invalid.models[0].shapes[0].indices = [0, 1, 9];
  assert.throws(() => bfresModelsToGlb(invalid), /outside its vertex buffer/);
});
