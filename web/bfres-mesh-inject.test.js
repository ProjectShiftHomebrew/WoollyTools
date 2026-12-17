import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { readBfresModels } from "./bfres-model.js";
import { bfresModelsToGlb } from "./glb-export.js";
import { injectBfresMeshGlb, parseGlbMeshImport } from "./bfres-mesh-inject.js";
import { readBfresSkeletalAnimations, sampleSkeletonPose } from "./bfres-anim.js";

const YWW = new URL("../../../generated-artifacts/nonbin-repairs/recovered-containers/Yoshi's Woolly World/Yoshi's Woolly World [AYCE0101]/content/", import.meta.url);
const samplePath = new URL("chara/enemy/EN002/EN002.bfres", YWW);
const allowLocalGameFixtures = process.env.WOOLLYTOOLS_ENABLE_GAME_FIXTURE_TESTS === "1";
const sample = allowLocalGameFixtures && existsSync(samplePath) ? new Uint8Array(readFileSync(samplePath)) : null;

function parseGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const jsonStart = 20;
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(jsonStart, jsonStart + jsonLength)).trim());
  const binaryHeader = jsonStart + jsonLength;
  const binaryStart = binaryHeader + 8;
  return { json, binaryStart };
}

function editFirstVertexX(glbBytes, modelName, shapeNames, x) {
  const bytes = glbBytes.slice();
  const { json, binaryStart } = parseGlb(bytes);
  const mesh = json.meshes.find((candidate) => candidate.name === modelName);
  assert.ok(mesh, `GLB mesh ${modelName} exists`);
  for (const shapeName of shapeNames) {
    const primitive = mesh.primitives.find((candidate) =>
      candidate.extras?.woollyToolsShapeName === shapeName);
    assert.ok(primitive, `GLB primitive ${shapeName} exists`);
    const accessor = json.accessors[primitive.attributes.POSITION];
    const bufferView = json.bufferViews[accessor.bufferView];
    const byteOffset = binaryStart + (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setFloat32(byteOffset, x, true);
  }
  return bytes;
}

function makeAccessorGlb({
  normalizedPosition = false,
  normalizedNormal = true,
  positionViewByteLength,
} = {}) {
  const chunks = [];
  let binaryLength = 0;
  const bufferViews = [];
  const accessors = [];
  const align4 = (value) => (value + 3) & ~3;
  const addAccessor = (values, { componentType, count, type, normalized = false }) => {
    binaryLength = align4(binaryLength);
    const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength).slice();
    chunks.push({ offset: binaryLength, bytes });
    bufferViews.push({ buffer: 0, byteOffset: binaryLength, byteLength: bytes.length });
    accessors.push({
      bufferView: bufferViews.length - 1,
      componentType,
      count,
      type,
      ...(normalized ? { normalized: true } : {}),
    });
    binaryLength += bytes.length;
    return accessors.length - 1;
  };
  const floatBytes = (values) => {
    const bytes = new Uint8Array(values.length * 4);
    const view = new DataView(bytes.buffer);
    values.forEach((value, index) => view.setFloat32(index * 4, value, true));
    return bytes;
  };
  const position = addAccessor(floatBytes([
    0, 0, 0,
    1, 0, 0,
    0, 1, 0,
  ]), { componentType: 5126, count: 3, type: "VEC3", normalized: normalizedPosition });
  const normal = addAccessor(Int8Array.from([-127, 0, 127, 0, 0, 127, 127, 0, 0]), {
    componentType: 5120, count: 3, type: "VEC3", normalized: normalizedNormal,
  });
  const uv = addAccessor(Uint16Array.from([0, 0, 65535, 0, 0, 65535]), {
    componentType: 5123, count: 3, type: "VEC2", normalized: true,
  });
  const indices = addAccessor(Uint16Array.from([0, 1, 2]), {
    componentType: 5123, count: 3, type: "SCALAR",
  });
  const binary = new Uint8Array(align4(binaryLength));
  for (const chunk of chunks) binary.set(chunk.bytes, chunk.offset);
  const gltf = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{
      name: "synthetic",
      primitives: [{
        attributes: { POSITION: position, NORMAL: normal, TEXCOORD_0: uv },
        indices,
        mode: 4,
        extras: { woollyToolsShapeName: "shape" },
      }],
    }],
    buffers: [{ byteLength: binary.length }],
    bufferViews,
    accessors,
  };
  if (positionViewByteLength !== undefined) bufferViews[0].byteLength = positionViewByteLength;
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLength = align4(json.length);
  const output = new Uint8Array(12 + 8 + jsonLength + 8 + binary.length);
  const view = new DataView(output.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, output.length, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  output.fill(0x20, 20, 20 + jsonLength);
  output.set(json, 20);
  const binaryHeader = 20 + jsonLength;
  view.setUint32(binaryHeader, binary.length, true);
  view.setUint32(binaryHeader + 4, 0x004e4942, true);
  output.set(binary, binaryHeader + 8);
  return output;
}

function makeSyntheticBfres({ version = 0x03050003, skinCount = 0 } = {}) {
  const hasSkeleton = (version >>> 24) === 3;
  const hasAnimation = (version >>> 24) === 3;
  const bytes = new Uint8Array(0x900);
  const view = new DataView(bytes.buffer);
  const text = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
  const relative = (field, target) => view.setInt32(field, target - field, false);

  text(0, "FRES");
  view.setUint32(4, version, false);
  view.setUint16(8, 0xfeff, false);
  view.setUint32(0x0c, bytes.length, false);
  relative(0x20, 0x80);
  if (hasAnimation) relative(0x28, 0xc0);

  // One model dictionary entry.
  view.setUint32(0x84, 1, false);
  relative(0x80 + 24 + 8, 0x500);
  relative(0x80 + 24 + 12, 0x100);

  // Model: one FVTX, one shape, one material, and (on 3.x) one identity bone.
  text(0x100, "FMDL");
  if (hasSkeleton) relative(0x10c, 0x200);
  relative(0x100 + 16, 0x180);
  relative(0x100 + 20, 0x1c0);
  relative(0x100 + 24, 0x450);
  view.setUint16(0x100 + 32, 1, false);

  // FVTX with a single float32 position attribute.
  text(0x180, "FVTX");
  bytes[0x184] = skinCount ? 2 : 1;
  bytes[0x185] = 1;
  view.setUint32(0x188, 3, false);
  bytes[0x18c] = skinCount;
  relative(0x190, 0x280);
  relative(0x198, 0x2a0);
  relative(0x280, 0x520);
  bytes[0x284] = 0;
  view.setUint16(0x286, 0, false);
  view.setUint32(0x288, 0x811, false);
  if (skinCount) {
    relative(0x28c, 0x550);
    bytes[0x290] = 0;
    view.setUint16(0x292, 12, false);
    view.setUint32(0x294, 0x00a, false);
  }
  view.setUint32(0x2a4, skinCount ? 48 : 36, false);
  view.setUint16(0x2ac, skinCount ? 16 : 12, false);
  relative(0x2b4, 0x300);
  const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  positions.forEach((value, index) => {
    const vertex = Math.floor(index / 3);
    const component = index % 3;
    view.setFloat32(0x300 + vertex * (skinCount ? 16 : 12) + component * 4, value, false);
  });
  if (skinCount) {
    for (let vertex = 0; vertex < 3; vertex += 1) bytes.fill(0, 0x30c + vertex * 16, 0x310 + vertex * 16);
    text(0x550, "_i0");
    bytes[0x553] = 0;
  }

  // Shape dictionary and one triangle-list mesh.
  view.setUint32(0x1c4, 1, false);
  relative(0x1c0 + 24 + 8, 0x530);
  relative(0x1c0 + 24 + 12, 0x360);
  text(0x360, "FSHP");
  view.setUint16(0x360 + 14, 0, false);
  view.setUint16(0x360 + 16, 0, false);
  view.setUint16(0x360 + 18, 0, false);
  bytes[0x360 + ((version >>> 24) === 2 ? 0x1b : 0x17)] = 1;
  relative(0x360 + 0x24, 0x3c0);
  view.setUint32(0x3c0, 4, false);
  view.setUint32(0x3c4, 0, false);
  view.setUint32(0x3c8, 3, false);
  view.setUint16(0x3cc, 1, false);
  relative(0x3d0, 0x400);
  relative(0x3d4, 0x420);
  view.setUint32(0x400, 0, false);
  view.setUint32(0x404, 3, false);
  view.setUint32(0x424, 6, false);
  view.setUint16(0x42c, 2, false);
  relative(0x434, 0x440);
  view.setUint16(0x440, 0, true);
  view.setUint16(0x442, 1, true);
  view.setUint16(0x444, 2, true);

  // One material dictionary record with a named FMAT.
  view.setUint32(0x454, 1, false);
  relative(0x470, 0x560);
  relative(0x474, 0x4a0);
  text(0x4a0, "FMAT");
  relative(0x4a4, 0x560);

  if (hasSkeleton) {
    text(0x200, "FSKL");
    view.setUint16(0x208, 1, false);
    relative(0x214, 0x240);
    relative(0x240, 0x590);
    view.setInt16(0x246, -1, false);
    [1, 1, 1].forEach((value, index) => view.setFloat32(0x254 + index * 4, value, false));
    [0, 0, 0, 1].forEach((value, index) => view.setFloat32(0x260 + index * 4, value, false));
    [0, 0, 0].forEach((value, index) => view.setFloat32(0x270 + index * 4, value, false));
  }

  if (hasAnimation) {
    // One synthetic FSKA with a two-key linear translation curve for the root bone.
    view.setUint32(0xc4, 1, false);
    relative(0xe0, 0x720);
    relative(0xe4, 0x600);
    text(0x600, "FSKA");
    view.setInt32(0x610, 2, false);
    view.setUint16(0x614, 1, false);
    relative(0x620, 0x660);
    view.setUint32(0x660, 1 << 5, false);
    relative(0x664, 0x700);
    bytes[0x66a] = 1;
    relative(0x670, 0x680);
    relative(0x674, 0x6e0);
    [0, 0, 0].forEach((value, index) => view.setFloat32(0x6e0 + index * 4, value, false));
    view.setUint16(0x680, 0x10, false);
    view.setUint16(0x682, 2, false);
    view.setUint32(0x684, 0x10, false);
    view.setFloat32(0x688, 0, false);
    view.setFloat32(0x68c, 1, false);
    view.setFloat32(0x690, 1, false);
    relative(0x69c, 0x6c0);
    relative(0x6a0, 0x6c8);
    view.setFloat32(0x6c0, 0, false);
    view.setFloat32(0x6c4, 1, false);
    [0, 1, 1, 0].forEach((value, index) => view.setFloat32(0x6c8 + index * 4, value, false));
    text(0x700, "synthetic_bone");
    bytes[0x700 + "synthetic_bone".length] = 0;
    text(0x720, "synthetic_anim");
    bytes[0x720 + "synthetic_anim".length] = 0;
  }

  text(0x500, "synthetic_model");
  bytes[0x500 + "synthetic_model".length] = 0;
  text(0x520, "_p0");
  bytes[0x523] = 0;
  text(0x530, "triangle");
  bytes[0x538] = 0;
  text(0x560, "synthetic_material");
  bytes[0x560 + "synthetic_material".length] = 0;
  text(0x590, "synthetic_bone");
  bytes[0x590 + "synthetic_bone".length] = 0;
  return bytes;
}

const parsedSource = sample ? readBfresModels(sample) : null;
const staticModel = parsedSource?.models.find((model) => model.name === "nurbsToPoly_0000");

test("GLB importer rejects malformed headers and incomplete chunks", () => {
  assert.throws(() => parseGlbMeshImport(new Uint8Array(12)), /GLB/);
  const invalid = new Uint8Array(20);
  new DataView(invalid.buffer).setUint32(0, 0x46546c67, true);
  new DataView(invalid.buffer).setUint32(4, 2, true);
  new DataView(invalid.buffer).setUint32(8, invalid.length, true);
  assert.throws(() => parseGlbMeshImport(invalid), /chunk/);
});

test("synthetic BFRES exports, accepts a GLB edit, reopens, and preserves topology", () => {
  const original = makeSyntheticBfres();
  const parsed = readBfresModels(original);
  assert.deepEqual(parsed.warnings, []);
  assert.equal(parsed.models[0].name, "synthetic_model");
  assert.equal(parsed.models[0].shapes[0].name, "triangle");
  assert.equal(parsed.models[0].shapes[0].material, "synthetic_material");
  assert.deepEqual(parsed.models[0].skeleton.bones.map((bone) => bone.name), ["synthetic_bone"]);
  assert.deepEqual([...parsed.models[0].shapes[0].indices], [0, 1, 2]);
  const animationResult = readBfresSkeletalAnimations(original);
  assert.deepEqual(animationResult.warnings, []);
  assert.equal(animationResult.animations[0].name, "synthetic_anim");
  const posed = sampleSkeletonPose(parsed.models[0].skeleton, animationResult.animations[0], 1);
  assert.equal(posed[0][3], 1, "synthetic FSKA translation is sampled onto the model bone");

  const sourceGlb = bfresModelsToGlb(parsed, { modelName: "synthetic_model" });
  const editedModel = {
    ...parsed.models[0],
    shapes: [{
      ...parsed.models[0].shapes[0],
      positions: Float32Array.from([0.125, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 2, 1, 0, 1, 2]),
    }],
  };
  const editedGlb = bfresModelsToGlb({ models: [editedModel] });
  const rebuilt = injectBfresMeshGlb(original, editedGlb, { modelName: "synthetic_model" });
  const reopened = readBfresModels(rebuilt);
  assert.deepEqual(reopened.warnings, []);
  assert.equal(reopened.models[0].shapes[0].positions[0], 0.125);
  assert.equal(reopened.models[0].shapes[0].material, "synthetic_material");
  assert.deepEqual(reopened.models[0].skeleton.bones.map((bone) => bone.name), ["synthetic_bone"]);
  assert.deepEqual([...reopened.models[0].shapes[0].indices], [0, 2, 1, 0, 1, 2]);
  assert.deepEqual([...reopened.models[0].shapes[0].positions.slice(3)], [1, 0, 0, 0, 1, 0]);
  assert.deepEqual([...original], [...makeSyntheticBfres()], "injection must not mutate the source fixture");
  const reopenedAnimations = readBfresSkeletalAnimations(rebuilt);
  assert.deepEqual(reopenedAnimations.warnings, []);
  assert.equal(reopenedAnimations.animations[0].name, "synthetic_anim");
});

test("synthetic Wii U BFRES 2.x models can be viewed and exported but not mesh-imported", () => {
  const bytes = makeSyntheticBfres({ version: 0x02020000 });
  const parsed = readBfresModels(bytes);
  assert.deepEqual(parsed.warnings, []);
  assert.equal(parsed.models[0].shapes[0].material, "synthetic_material");
  const glb = bfresModelsToGlb(parsed, { modelName: "synthetic_model" });
  assert.equal(parseGlbMeshImport(glb).models[0].shapes[0].name, "triangle");
  assert.throws(
    () => injectBfresMeshGlb(bytes, glb, { modelName: "synthetic_model" }),
    /Only Wii U BFRES 3\.x/,
  );
  assert.throws(
    () => readBfresModels(makeSyntheticBfres({ version: 0x04000000 })),
    /versions 2\.x and 3\.x are supported/,
  );
});

test("truncated synthetic BFRES model tables fail instead of producing partial geometry", () => {
  const truncated = makeSyntheticBfres().subarray(0, 0x110);
  assert.throws(() => readBfresModels(truncated), /outside the file/);
});

test("synthetic BFRES import refuses skinning, vertex-count changes, and added shapes", () => {
  const original = makeSyntheticBfres();
  const parsed = readBfresModels(original);
  const sourceShape = parsed.models[0].shapes[0];
  const skinned = makeSyntheticBfres({ skinCount: 1 });
  assert.throws(
    () => injectBfresMeshGlb(skinned, bfresModelsToGlb(readBfresModels(skinned))),
    /Skinned or transformed/,
  );

  const resized = {
    ...parsed.models[0],
    shapes: [{
      ...sourceShape,
      positions: Float32Array.from([...sourceShape.positions, 0, 0, 0.5]),
      indices: Uint32Array.from([0, 1, 2]),
    }],
  };
  assert.throws(
    () => injectBfresMeshGlb(original, bfresModelsToGlb({ models: [resized] })),
    /changes its vertex count/,
  );

  const addedShape = {
    ...parsed.models[0],
    shapes: [sourceShape, { ...sourceShape, name: "second_shape" }],
  };
  assert.throws(
    () => injectBfresMeshGlb(original, bfresModelsToGlb({ models: [addedShape] })),
    /replace every existing BFRES shape/,
  );

  const changedMaterial = {
    ...parsed.models[0],
    shapes: [{ ...sourceShape, material: "other_material" }],
  };
  assert.throws(
    () => injectBfresMeshGlb(original, bfresModelsToGlb({ models: [changedMaterial] })),
    /does not match BFRES shape/,
  );

  const changedBone = {
    ...parsed.models[0],
    skeleton: {
      ...parsed.models[0].skeleton,
      bones: [{
        ...parsed.models[0].skeleton.bones[0],
        local: Float64Array.from([
          1, 0, 0, 0.25,
          0, 1, 0, 0,
          0, 0, 1, 0,
          0, 0, 0, 1,
        ]),
      }],
    },
  };
  assert.throws(
    () => injectBfresMeshGlb(original, bfresModelsToGlb({ models: [changedBone] })),
    /bone names, transforms, and hierarchy must match/,
  );

  const outsideBounds = editFirstVertexX(
    bfresModelsToGlb(parsed, { modelName: "synthetic_model" }),
    "synthetic_model",
    ["triangle"],
    2,
  );
  assert.throws(
    () => injectBfresMeshGlb(original, outsideBounds),
    /expands its existing bounds/,
  );
});

test("GLB importer decodes normalized integer normals and texture coordinates", () => {
  const [shape] = parseGlbMeshImport(makeAccessorGlb()).models[0].shapes;
  assert.deepEqual([...shape.normals], [-1, 0, 1, 0, 0, 1, 1, 0, 0]);
  assert.deepEqual([...shape.uvs], [0, 0, 1, 0, 0, 1]);
  assert.deepEqual([...shape.indices], [0, 1, 2]);
});

test("GLB importer rejects normalized floating-point geometry accessors", () => {
  assert.throws(
    () => parseGlbMeshImport(makeAccessorGlb({ normalizedPosition: true })),
    /normalized accessor unsupported/,
  );
});

test("GLB importer rejects unnormalized integer normals and out-of-range accessors", () => {
  assert.throws(
    () => parseGlbMeshImport(makeAccessorGlb({ normalizedNormal: false })),
    /integer components must use glTF normalization/,
  );
  assert.throws(
    () => parseGlbMeshImport(makeAccessorGlb({ positionViewByteLength: Number.MAX_SAFE_INTEGER })),
    /reads beyond its buffer view/,
  );
});

test("the WoollyTools GLB retains exact BFRES shape names for import", { skip: !staticModel && "YWW dump not present" }, () => {
  const bytes = bfresModelsToGlb(parsedSource, { modelName: staticModel.name });
  const parsed = parseGlbMeshImport(bytes);
  assert.equal(parsed.models.length, 1);
  assert.equal(parsed.models[0].name, staticModel.name);
  assert.deepEqual(parsed.models[0].shapes.map((shape) => shape.name), staticModel.shapes.map((shape) => shape.name));
  assert.deepEqual([...parsed.models[0].shapes[0].indices], [...staticModel.shapes[0].indices]);
});

test("same-topology GLB geometry is injected in place and the BFRES reopens", { skip: !staticModel && "YWW dump not present" }, () => {
  const sourceGlb = bfresModelsToGlb(parsedSource, { modelName: staticModel.name });
  const unchanged = injectBfresMeshGlb(sample, sourceGlb, { modelName: staticModel.name });
  assert.equal(unchanged.length, sample.length);
  assert.deepEqual(unchanged, sample);

  const targetShape = staticModel.shapes[0];
  const minX = Math.min(...Array.from({ length: targetShape.vertexCount }, (_, index) => targetShape.positions[index * 3]));
  const maxX = Math.max(...Array.from({ length: targetShape.vertexCount }, (_, index) => targetShape.positions[index * 3]));
  assert.ok(maxX - minX > 0.05);
  const editedX = minX + (maxX - minX) * 0.02;
  const editedGlb = editFirstVertexX(
    sourceGlb,
    staticModel.name,
    staticModel.shapes.map((shape) => shape.name),
    editedX,
  );
  const rebuilt = injectBfresMeshGlb(sample, editedGlb, { modelName: staticModel.name });
  assert.equal(rebuilt.length, sample.length);
  assert.notDeepEqual(rebuilt, sample);

  const reopened = readBfresModels(rebuilt);
  assert.deepEqual(reopened.warnings, []);
  const model = reopened.models.find((candidate) => candidate.name === staticModel.name);
  assert.ok(Math.abs(model.shapes[0].positions[0] - editedX) <= 0.002);
  assert.deepEqual([...model.shapes[0].indices], [...staticModel.shapes[0].indices]);
  assert.ok(Math.abs(model.shapes[1].positions[0] - editedX) <= 0.002);
});

test("static GLB import can grow an existing index buffer and reopen the BFRES", { skip: !staticModel && "YWW dump not present" }, () => {
  const expandedModel = {
    ...staticModel,
    shapes: staticModel.shapes.map((shape) => ({
      ...shape,
      indices: Uint32Array.from([
        ...shape.indices,
        shape.indices[0],
        shape.indices[1],
        shape.indices[2],
      ]),
    })),
  };
  const glb = bfresModelsToGlb({ models: [expandedModel] });
  const rebuilt = injectBfresMeshGlb(sample, glb, { modelName: staticModel.name });
  assert.ok(rebuilt.length > sample.length);
  assert.equal(new DataView(rebuilt.buffer, rebuilt.byteOffset, rebuilt.byteLength).getUint32(0x0c, false), rebuilt.length);

  const reopened = readBfresModels(rebuilt);
  assert.deepEqual(reopened.warnings, []);
  const model = reopened.models.find((candidate) => candidate.name === staticModel.name);
  for (const shape of model.shapes) {
    const original = staticModel.shapes.find((candidate) => candidate.name === shape.name);
    assert.equal(shape.indices.length, original.indices.length + 3);
    assert.deepEqual([...shape.indices.slice(-3)], [...original.indices.slice(0, 3)]);
  }
});

test("fixed-layout injector refuses skinned models before changing their source", { skip: !parsedSource && "YWW dump not present" }, () => {
  const bytes = bfresModelsToGlb(parsedSource, { modelName: "EN002_0000" });
  assert.throws(
    () => injectBfresMeshGlb(sample, bytes, { modelName: "EN002_0000" }),
    /Skinned or transformed/,
  );
});
