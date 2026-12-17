import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { bfresModelsToObj, decodeGx2Attribute, readBfresModels } from "./bfres-model.js";
import { bfresModelsToGlb } from "./glb-export.js";
import { orbitViewProjection, shapeColor, triangleEdges } from "./bfres-model-viewer.js";

const YWW = new URL("../../../generated-artifacts/nonbin-repairs/recovered-containers/Yoshi's Woolly World/Yoshi's Woolly World [AYCE0101]/content/", import.meta.url);
const allowLocalGameFixtures = process.env.WOOLLYTOOLS_ENABLE_GAME_FIXTURE_TESTS === "1";
const sample = (path) => {
  if (!allowLocalGameFixtures) return null;
  const url = new URL(path, YWW);
  return existsSync(url) ? readFileSync(url) : null;
};

test("decodes GX2 vertex attribute formats", () => {
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  view.setFloat32(0, 1.5, false); view.setFloat32(4, -2, false); view.setFloat32(8, 0.25, false);
  assert.deepEqual(decodeGx2Attribute(view, 0, 0x811), [1.5, -2, 0.25]);
  view.setUint16(0, 0x3c00, false); view.setUint16(2, 0xc000, false);
  assert.deepEqual(decodeGx2Attribute(view, 0, 0x808), [1, -2]);
  // 10/10/10 signed normalized: x = +511, y = -511, z = 0
  view.setUint32(0, (0 << 20) | ((0x400 - 511) << 10) | 511, false);
  const [x, y, z] = decodeGx2Attribute(view, 0, 0x20b);
  assert.equal(x, 1); assert.equal(y, -1); assert.equal(z, 0);
  bytes.set([255, 0, 128, 7], 0);
  assert.deepEqual(decodeGx2Attribute(view, 0, 0x100), [255]);
  assert.deepEqual(decodeGx2Attribute(view, 0, 0x00a).map((value) => Math.round(value * 255)), [255, 0, 128, 7]);
  assert.throws(() => decodeGx2Attribute(view, 0, 0x81f), /Unsupported GX2/);
});

test("viewer helpers build edges, colours, and a finite camera matrix", () => {
  assert.deepEqual([...triangleEdges(Uint32Array.of(0, 1, 2))], [0, 1, 1, 2, 2, 0]);
  assert.notDeepEqual(shapeColor(0), shapeColor(1));
  const matrix = orbitViewProjection({ yaw: 0.5, pitch: 0.3, distance: 4, target: [0, 1, 0], aspect: 1.5, near: 0.01, far: 100 });
  assert.equal(matrix.length, 16);
  assert.ok([...matrix].every(Number.isFinite));
});

test("rejects non-FRES data", () => {
  assert.throws(() => readBfresModels(new Uint8Array(64)), /FRES header/);
});

const en002 = sample("chara/enemy/EN002/EN002.bfres");
test("reads the YWW EN002 enemy models with rigid and smooth skinning", { skip: !en002 && "YWW dump not present" }, () => {
  const parsed = readBfresModels(en002);
  assert.deepEqual(parsed.warnings, []);
  assert.deepEqual(parsed.models.map((model) => model.name), ["EN002_0000", "nurbsToPoly_0000"]);
  const [body] = parsed.models;
  assert.equal(body.boneCount, 13);
  assert.equal(body.shapes.length, 6);
  const eye = body.shapes.find((shape) => shape.name === "P_eye__eye_MT");
  assert.equal(eye.skinning, "rigid matrix");
  assert.equal(eye.vertexCount, 140);
  assert.equal(eye.triangleCount, 192);
  for (const shape of body.shapes) {
    assert.ok(shape.positions.every(Number.isFinite), `${shape.name} positions are finite`);
    assert.ok(shape.indices.every((index) => index < shape.vertexCount), `${shape.name} indices in range`);
  }
  // Model stands on the ground at about one unit tall.
  assert.ok(Math.abs(body.bounds.min[1]) < 0.05);
  assert.ok(body.bounds.max[1] > 0.9 && body.bounds.max[1] < 1.1);

  const obj = bfresModelsToObj(parsed, { modelName: "EN002_0000" });
  const vertices = obj.split("\n").filter((line) => line.startsWith("v ")).length;
  const faces = obj.split("\n").filter((line) => line.startsWith("f ")).length;
  assert.equal(vertices, body.shapes.reduce((sum, shape) => sum + shape.vertexCount, 0));
  assert.equal(faces, body.shapes.reduce((sum, shape) => sum + shape.triangleCount, 0));
  assert.match(obj, /^usemtl eye_MT$/m);
});

test("exports the real YWW EN002 model as a self-contained GLB", { skip: !en002 && "YWW dump not present" }, () => {
  const parsed = readBfresModels(en002);
  const model = parsed.models[0];
  const bytes = bfresModelsToGlb(parsed, { modelName: model.name });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x46546c67);
  assert.equal(view.getUint32(4, true), 2);
  assert.equal(view.getUint32(8, true), bytes.length);
  const jsonLength = view.getUint32(12, true);
  assert.equal(view.getUint32(16, true), 0x4e4f534a);
  const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)).trim());
  assert.equal(gltf.asset.version, "2.0");
  assert.equal(gltf.meshes[0].primitives.length, model.shapes.length);
  assert.ok(gltf.accessors.length >= model.shapes.length * 2);
  assert.ok(gltf.buffers[0].byteLength > 0);
  const binHeader = 20 + jsonLength;
  assert.equal(view.getUint32(binHeader + 4, true), 0x004e4942);
  assert.equal(binHeader + 8 + view.getUint32(binHeader, true), bytes.length);
});

const stage = sample("stage/testmap020/testmap020.bfres");
test("reads a version 2.x YWW stage BFRES with the older bone layout", { skip: !stage && "YWW dump not present" }, () => {
  const parsed = readBfresModels(stage);
  assert.deepEqual(parsed.warnings, []);
  const shapes = parsed.models.flatMap((model) => model.shapes);
  assert.ok(shapes.length > 100);
  assert.ok(shapes.every((shape) => shape.triangleCount > 0));
});

test("reads EN002 materials with sampler-bound albedo textures", { skip: !en002 && "YWW dump not present" }, () => {
  const [body] = readBfresModels(en002).models;
  const fin = body.materialData.find((material) => material.name === "EN002_re_001_fin_MT");
  assert.equal(fin.shadingModel, "YsBasic");
  assert.equal(fin.albedo, "col_fin");
  assert.deepEqual(fin.textures.map((texture) => `${texture.sampler}=${texture.name}`), ["_a2=env_map_kawatori", "_a0=col_fin", "_a1=spec_keito"]);
  assert.deepEqual(fin.texSrt.scale, [1, 1]);
});

test("samples EN002 skeletal animations into a looping, continuous pose", { skip: !en002 && "YWW dump not present" }, async () => {
  const { readBfresSkeletalAnimations, sampleCurve, sampleSkeletonPose } = await import("./bfres-anim.js");
  const { poseShape } = await import("./bfres-model.js");
  const { animations, warnings } = readBfresSkeletalAnimations(en002);
  assert.deepEqual(warnings, []);
  assert.equal(animations.length, 9);
  const idle = animations.find((animation) => animation.name === "EN002_0001");
  assert.equal(idle.frameCount, 60);
  assert.ok(idle.euler && idle.loop);
  const root = idle.bones.find((bone) => bone.name === "J_root");
  const curve = root.curves[0];
  assert.equal(curve.targetOffset, 0x20); // rotate X
  assert.ok(Math.abs(sampleCurve(curve, 0) - root.base.rotate[0]) < 1e-3);
  assert.ok(Math.abs(sampleCurve(curve, 60) - sampleCurve(curve, 0)) < 1e-3);
  const [model] = readBfresModels(en002).models;
  const bind = model.shapes.map((shape) => shape.positions.slice());
  const worlds = sampleSkeletonPose(model.skeleton, idle, 30);
  for (const shape of model.shapes) poseShape(shape, model.skeleton, worlds);
  const moved = model.shapes.some((shape, index) => shape.positions.some((value, k) => Math.abs(value - bind[index][k]) > 0.01));
  assert.ok(moved, "frame 30 deforms the mesh");
  assert.ok(model.shapes.every((shape) => shape.positions.every(Number.isFinite)));
  // Unanimated bind pose reproduces the stored mesh exactly.
  for (const shape of model.shapes) poseShape(shape, model.skeleton, model.skeleton.bones.map((bone) => bone.world));
  model.shapes.forEach((shape, index) => shape.positions.forEach((value, k) => assert.ok(Math.abs(value - bind[index][k]) < 1e-4)));
});
