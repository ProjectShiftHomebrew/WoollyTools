import assert from "node:assert/strict";
import test from "node:test";

import {
  isKcl, kclSummary, kclToObj, kclTriangles, kclToViewerModel, objToKclTriangles, queryKclPoint, readKcl, remapKclFlags,
  triangleIntersectsBox, writeKcl,
} from "./kcl.js";

function terrain(size = 24, step = 40) {
  const height = (x, z) => Math.sin(x * 0.7) * 30 + Math.cos(z * 0.45) * 20 + x * 3;
  const triangles = [];
  for (let x = 0; x < size; x += 1) for (let z = 0; z < size; z += 1) {
    const p = (i, k) => [(x + i) * step - 300, height(x + i, z + k), (z + k) * step + 120];
    const flags = (x * 7 + z) % 3 === 0 ? 0x0010 : x > size / 2 ? 0x1234 : 0;
    triangles.push({ vertices: [p(0, 0), p(0, 1), p(1, 0)], flags });
    triangles.push({ vertices: [p(1, 0), p(0, 1), p(1, 1)], flags });
  }
  return triangles;
}

const centroid = (vertices) => [0, 1, 2].map((axis) => (vertices[0][axis] + vertices[1][axis] + vertices[2][axis]) / 3);

function assertSameTriangles(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((triangle, index) => {
    assert.equal(triangle.flags, expected[index].flags);
    triangle.vertices.forEach((vertex, corner) => vertex.forEach((value, axis) =>
      assert.ok(Math.abs(value - expected[index].vertices[corner][axis]) < 0.02, `triangle ${index} corner ${corner}`)));
  });
}

for (const littleEndian of [false, true]) {
  test(`KCL ${littleEndian ? "Switch (little-endian)" : "Wii U (big-endian)"} write/read round-trips prism geometry and flags`, () => {
    const source = terrain();
    const { bytes, modelCount } = writeKcl(source, { littleEndian });
    assert.equal(modelCount, 1);
    assert.ok(isKcl(bytes));
    const parsed = readKcl(bytes);
    assert.deepEqual(parsed.warnings, []);
    assert.equal(parsed.header.byteOrder, littleEndian ? "little-endian" : "big-endian");
    assertSameTriangles(kclTriangles(parsed), source);
    // Every triangle must be found by the game's octree walk at its own centroid.
    source.forEach((triangle, index) => {
      const hit = queryKclPoint(bytes, parsed, centroid(triangle.vertices));
      assert.ok(hit && hit.prisms.includes(index), `triangle ${index} is reachable`);
    });
    assert.equal(queryKclPoint(bytes, parsed, [1e6, 0, 0]), null);
    const summary = kclSummary(parsed);
    assert.deepEqual(summary.collisionFlags.map((item) => item.flags), ["0x0000", "0x0010", "0x1234"]);
    assert.ok(summary.modelDetails[0].octreeLeaves > 8);
  });
}

test("Large KCL meshes are split into several models through the model octree", () => {
  const source = terrain(30, 25);
  const { bytes, modelCount } = writeKcl(source, { maxPrismsPerModel: 400 });
  assert.ok(modelCount > 1);
  const parsed = readKcl(bytes);
  assert.deepEqual(parsed.warnings, []);
  assertSameTriangles(kclTriangles(parsed), source);
  source.forEach((triangle, index) => {
    const hit = queryKclPoint(bytes, parsed, centroid(triangle.vertices));
    const model = parsed.models[hit.model];
    assert.ok(hit.prisms.some((prism) => model.prisms[prism].globalIndex === index), `triangle ${index} is reachable`);
  });
});

test("KCL OBJ export re-imports with the same flags, and flags can be remapped in place", () => {
  const { bytes } = writeKcl(terrain(8));
  const parsed = readKcl(bytes);
  const obj = kclToObj(parsed);
  assert.match(obj, /^g Flag_0x1234$/m);
  const reimported = objToKclTriangles(obj);
  const rebuilt = readKcl(writeKcl(reimported, { template: parsed }).bytes);
  const byFlags = (list) => list.reduce((map, t) => map.set(t.flags, (map.get(t.flags) || 0) + 1), new Map());
  assert.deepEqual(byFlags(kclTriangles(rebuilt)), byFlags(kclTriangles(parsed)));
  const remapped = remapKclFlags(bytes, parsed, { 0x10: 0x99 });
  assert.ok(remapped.changed > 0);
  const after = readKcl(remapped.bytes);
  assert.equal(kclTriangles(after).filter((t) => t.flags === 0x99).length, remapped.changed);
  assert.equal(remapped.bytes.length, bytes.length);
  assert.equal(kclToViewerModel(after).shapes.length, 3);
});

test("Triangle/box overlap and input validation", () => {
  assert.ok(triangleIntersectsBox([[0, 0, 0], [10, 0, 0], [0, 10, 0]], [-1, -1, -1], 2));
  assert.ok(!triangleIntersectsBox([[0, 0, 0], [10, 0, 0], [0, 10, 0]], [6, 6, -1], 2));
  assert.ok(triangleIntersectsBox([[-50, 5, -50], [50, 5, -50], [0, 5, 50]], [-1, 4, -1], 2));
  assert.throws(() => objToKclTriangles("v 0 0 0\n"), /no faces/);
  assert.throws(() => readKcl(new Uint8Array(64)), /not a KCL/);
});
