import assert from "node:assert/strict";
import test from "node:test";
import { listAampParameters, setAampParameterValue } from "./aamp-parameter-editor.js";

function sampleRoot() {
  return {
    objects: [{ hash: "0x01", parameters: [{ hash: "0x10", type: "Int", value: 4 }] }],
    lists: [{
      hash: "0x02",
      objects: [{
        hash: "0x03",
        parameters: [
          { hash: "0x20", type: "Bool", value: false },
          { hash: "0x21", type: "Vec3", value: [1, 2, 3] },
          { hash: "0x22", type: "BufferBinary", value: [1, 2, 3] },
        ],
      }],
      lists: [{
        hash: "0x04",
        objects: [{ hash: "0x05", parameters: [{ hash: "0x30", type: "String64", value: "hello" }] }],
        lists: [],
      }],
    }],
  };
}

test("lists parameters with their nested list and object context", () => {
  const parameters = listAampParameters(sampleRoot());
  assert.equal(parameters.length, 5);
  assert.equal(parameters[0].context, "Root › Object 0x01");
  assert.match(parameters[1].context, /List 0x02.*Object 0x03/);
  assert.match(parameters[4].context, /List 0x02.*List 0x04.*Object 0x05/);
  assert.deepEqual(listAampParameters(sampleRoot(), "vec3").map((entry) => entry.hash), ["0x21"]);
});

test("updates scalar and nested typed parameters by stable JSON paths", () => {
  const root = sampleRoot();
  const parameters = listAampParameters(root);
  assert.equal(setAampParameterValue(root, parameters[0].path, -17), -17);
  assert.equal(setAampParameterValue(root, parameters[1].path, true), true);
  assert.deepEqual(setAampParameterValue(root, parameters[2].path, [1.5, 2, -8]), [1.5, 2, -8]);
  assert.deepEqual(setAampParameterValue(root, parameters[3].path, [255, 0]), [255, 0]);
  assert.equal(setAampParameterValue(root, parameters[4].path, "renamed"), "renamed");
  assert.equal(root.objects[0].parameters[0].value, -17);
  assert.equal(root.lists[0].lists[0].objects[0].parameters[0].value, "renamed");
});

test("validates AAMP parameter types and refuses unsafe paths", () => {
  const root = sampleRoot();
  const parameters = listAampParameters(root);
  assert.throws(() => setAampParameterValue(root, parameters[0].path, 1.5), /signed 32-bit/i);
  assert.throws(() => setAampParameterValue(root, parameters[3].path, [1, 999]), /invalid value/i);
  assert.throws(() => setAampParameterValue(root, ["__proto__", 0, "parameters", 0], 1), /unsupported collection/i);
  assert.throws(() => setAampParameterValue(root, ["objects", 4, "parameters", 0], 1), /path no longer exists/i);
});

test("validates vector sizes, fixed strings, and read-only unknown types", () => {
  const root = {
    objects: [{
      parameters: [
        { type: "Vec2", value: [0, 0] },
        { type: "String32", value: "ok" },
        { type: "Unknown21", value: { rawHex: "ff" } },
      ],
    }],
    lists: [],
  };
  const [vector, string, unknown] = listAampParameters(root);
  assert.throws(() => setAampParameterValue(root, vector.path, [1]), /needs 2 finite/i);
  assert.throws(() => setAampParameterValue(root, string.path, "x".repeat(32)), /fewer than 32/i);
  assert.throws(() => setAampParameterValue(root, unknown.path, { rawHex: "00" }), /read-only/i);
});
