import assert from "node:assert/strict";
import test from "node:test";
import {
  getMerinoObjectDefinition,
  parseMerinoObjectCatalog,
  writeMerinoObjectParameter,
} from "./merino-object-catalog.js";

test("loads native-style objectdata JSON and exposes named parameter definitions", () => {
  const result = parseMerinoObjectCatalog({
    MapObjSet: {
      WoollyTree: {
        display_name: "Woolly Tree",
        description: "A test object.",
        parameters: {
          Kind: { data_type: "dropdown_int", slot: 0, values: { Normal: 0, Golden: 2 } },
          Active: { data_type: "bool", slot: 1 },
        },
      },
    },
    IgnoredMetadata: { value: true },
  });
  assert.equal(result.objectCount, 1);
  assert.equal(result.parameterCount, 2);
  assert.equal(
    getMerinoObjectDefinition(result.catalog, { kind: "MapObjSet", name: "WoollyTree" }).displayName,
    "Woolly Tree",
  );
  assert.equal(getMerinoObjectDefinition(result.catalog, { kind: "MapObjSet", name: "Missing" }), null);
});

test("rejects malformed, unsupported, and invalid dropdown catalog definitions", () => {
  assert.throws(() => parseMerinoObjectCatalog("{"), /not valid JSON/i);
  assert.throws(() => parseMerinoObjectCatalog({ UnknownSet: {} }), /no supported MAPBIN/i);
  assert.throws(() => parseMerinoObjectCatalog({
    MapEnemySet: { Enemy: { parameters: { Mode: { data_type: "mystery", slot: 0 } } } },
  }), /unsupported type or parameter slot/i);
  assert.throws(() => parseMerinoObjectCatalog({
    MapObjSet: { Tree: { parameters: { Mode: { data_type: "dropdown_int", slot: 0, values: { Bad: 1.5 } } } } },
  }), /dropdown values object/i);
});

test("writes typed MAPBIN parameters without changing other slots", () => {
  const node = { params: { intValues: [0, 4, 9], floatValues: [1, 2, 3], stringValues: ["a", "b", "c"] } };
  const dropdown = { dataType: "dropdown_int", slot: 0, values: [{ label: "Normal", value: 0 }, { label: "Golden", value: 2 }] };
  const bool = { dataType: "bool", slot: 1 };
  const float = { dataType: "float", slot: 2 };
  const string = { dataType: "string", slot: 1 };
  assert.equal(writeMerinoObjectParameter(node, dropdown, 2), 2);
  assert.equal(writeMerinoObjectParameter(node, bool, true), 1);
  assert.equal(writeMerinoObjectParameter(node, float, 1.25), 1.25);
  assert.equal(writeMerinoObjectParameter(node, string, "changed"), "changed");
  assert.deepEqual(node.params, {
    intValues: [2, 1, 9],
    floatValues: [1, 2, 1.25],
    stringValues: ["a", "changed", "c"],
  });
});

test("typed parameter writes reject invalid values and missing source slots", () => {
  const node = { params: { intValues: [0], floatValues: [0], stringValues: [""] } };
  assert.throws(() => writeMerinoObjectParameter(node, { dataType: "int", slot: 0 }, 1.5), /signed 32-bit/i);
  assert.throws(() => writeMerinoObjectParameter(node, { dataType: "dropdown_int", slot: 0, values: [{ value: 1 }] }, 2), /listed values/i);
  assert.throws(() => writeMerinoObjectParameter(node, { dataType: "float", slot: 0 }, Infinity), /finite 32-bit/i);
  assert.throws(() => writeMerinoObjectParameter(node, { dataType: "string", slot: 0 }, "x".repeat(65)), /64-byte/i);
  assert.throws(() => writeMerinoObjectParameter(node, { dataType: "int", slot: 2 }, 1), /not present/i);
  assert.deepEqual(node.params, { intValues: [0], floatValues: [0], stringValues: [""] });
});
