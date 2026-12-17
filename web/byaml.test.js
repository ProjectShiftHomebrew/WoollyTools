import test from "node:test";
import assert from "node:assert/strict";
import { decodeByaml, encodeByaml } from "./byaml.js";

function makeByaml(littleEndian, valueType = 0xd1, value = 42) {
  const bytes = new Uint8Array(48);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode(littleEndian ? "YB" : "BY"));
  view.setUint16(2, 2, littleEndian);
  view.setUint32(4, 20, littleEndian);
  view.setUint32(8, 0, littleEndian);
  view.setUint32(12, 36, littleEndian);

  view.setUint32(20, littleEndian ? (1 << 8) | 0xc2 : (0xc2 << 24) | 1, littleEndian);
  view.setUint32(24, 8, littleEndian);
  bytes.set(new TextEncoder().encode("count\0"), 28);

  view.setUint32(36, littleEndian ? (1 << 8) | 0xc1 : (0xc1 << 24) | 1, littleEndian);
  view.setUint32(40, littleEndian ? valueType << 24 : valueType, littleEndian);
  if (valueType === 0xd2) view.setFloat32(44, value, littleEndian);
  else view.setUint32(44, value, littleEndian);
  return bytes;
}

test("decodes a little-endian BYML dictionary", () => {
  const parsed = decodeByaml(makeByaml(true));
  assert.equal(parsed.byteOrder, "little-endian");
  assert.deepEqual({ ...parsed.root }, { count: 42 });
});

test("decodes a big-endian BYAML dictionary", () => {
  const parsed = decodeByaml(makeByaml(false));
  assert.equal(parsed.byteOrder, "big-endian");
  assert.deepEqual({ ...parsed.root }, { count: 42 });
});

test("rejects BYAML roots outside the file", () => {
  const bytes = makeByaml(true);
  new DataView(bytes.buffer).setUint32(12, 0xfffffff0, true);
  assert.throws(() => decodeByaml(bytes), /outside the file/i);
});

test("rejects BYAML dictionary references outside the name table", () => {
  const bytes = makeByaml(true);
  new DataView(bytes.buffer).setUint32(40, (0xd1 << 24) | 1, true);
  assert.throws(() => decodeByaml(bytes), /outside the name table/i);
});

for (const byteOrder of ["little-endian", "big-endian"]) {
  test(`rebuilds nested BYAML JSON in ${byteOrder}`, () => {
    const root = {
      title: "Woolly World",
      enabled: true,
      count: 42,
      offset: -17,
      ratio: 1.5,
      nested: { empty: null, entries: ["one", "two"] },
    };
    const bytes = encodeByaml(root, { version: 3, byteOrder });
    const parsed = decodeByaml(bytes);
    assert.equal(parsed.byteOrder, byteOrder);
    assert.equal(parsed.version, 3);
    assert.deepEqual(JSON.parse(JSON.stringify(parsed.root)), root);
  });
}

test("keeps the optional path header while rebuilding a path-free BYAML", () => {
  const bytes = encodeByaml({ key: "value" }, { supportPaths: true });
  const parsed = decodeByaml(bytes);
  assert.equal(parsed.supportPaths, true);
  assert.deepEqual({ ...parsed.root }, { key: "value" });
});

test("preserves BYAML optimized string-array nodes when rebuilding", () => {
  const original = encodeByaml({ labels: ["first", "second"] }, {
    stringArrayPaths: [["labels"]],
  });
  const parsed = decodeByaml(original);
  assert.deepEqual(parsed.root.labels, ["first", "second"]);
  assert.deepEqual(parsed.stringArrayPaths, [["labels"]]);

  parsed.root.labels[1] = "edited";
  const reopened = decodeByaml(encodeByaml(parsed.root, parsed));
  assert.deepEqual(reopened.root.labels, ["first", "edited"]);
  assert.deepEqual(reopened.stringArrayPaths, [["labels"]]);
});

test("rebuilds BYAML path arrays and path-index references without data loss", () => {
  const paths = [[{
    position: [1.25, -2.5, 3],
    normal: [0, 1, 0],
    unknown: 9,
  }, {
    position: [10, 20, 30],
    normal: [0, 0, 1],
    unknown: 0,
  }]];
  for (const byteOrder of ["little-endian", "big-endian"]) {
    const original = encodeByaml({ Route: { Path: { $byamlPathIndex: 0 } } }, {
      version: 3, byteOrder, supportPaths: true, paths,
    });
    const parsed = decodeByaml(original);
    assert.equal(parsed.pathCount, 1);
    assert.deepEqual(parsed.paths, paths);
    assert.deepEqual(parsed.root.Route.Path, { $byamlPathIndex: 0 });
    const rebuilt = encodeByaml(parsed.root, parsed);
    const reopened = decodeByaml(rebuilt);
    assert.equal(reopened.byteOrder, byteOrder);
    assert.deepEqual(reopened.paths, paths);
    assert.deepEqual(reopened.root.Route.Path, { $byamlPathIndex: 0 });
  }
});

test("rejects invalid BYAML path indices and malformed path point data", () => {
  assert.throws(() => encodeByaml({ route: { $byamlPathIndex: 0 } }), /outside the path table/i);
  assert.throws(() => encodeByaml({ route: "safe" }, { paths: [[{ position: [0, 0], normal: [0, 1, 0], unknown: 0 }]] }), /path 1, point 1 is invalid/i);
  assert.throws(() => encodeByaml({ key: "value" }, { pathCount: 1 }), /path table count/i);
});

test("rejects non-ASCII big-endian text", () => {
  assert.throws(() => encodeByaml({ text: "日本語" }, { byteOrder: "big-endian" }), /ASCII strings only/i);
});

test("preserves unsigned BYAML scalar types with explicit typed JSON wrappers", () => {
  const parsed = decodeByaml(makeByaml(true, 0xd3, 42));
  assert.deepEqual(parsed.unsupportedTypes, []);
  assert.deepEqual(parsed.root.count, { $byamlType: "uinteger", value: 42 });
  const rebuilt = decodeByaml(encodeByaml(parsed.root, parsed));
  assert.deepEqual(rebuilt.root.count, { $byamlType: "uinteger", value: 42 });
});

for (const byteOrder of ["little-endian", "big-endian"]) {
  test(`preserves integer-valued BYAML floats when editing in ${byteOrder}`, () => {
    const littleEndian = byteOrder === "little-endian";
    const original = decodeByaml(makeByaml(littleEndian, 0xd2, 1));
    assert.equal(original.root.count, 1);
    assert.deepEqual(original.scalarTypeHints, [{ path: ["count"], type: 0xd2 }]);

    original.root.count = 7;
    const rebuilt = decodeByaml(encodeByaml(original.root, original));
    assert.equal(rebuilt.root.count, 7);
    assert.equal(rebuilt.scalarTypeHints[0].type, 0xd2);
    assert.equal(rebuilt.byteOrder, byteOrder);
  });
}

for (const byteOrder of ["little-endian", "big-endian"]) {
  test(`round-trips BYAML unsigned and 64-bit scalar types in ${byteOrder}`, () => {
    const root = {
      unsigned: { $byamlType: "uinteger", value: 0xffffffff },
      signedWide: { $byamlType: "long", value: "-9223372036854775808" },
      unsignedWide: { $byamlType: "ulong", value: "18446744073709551615" },
      precise: { $byamlType: "double", value: Math.PI },
      negativeZero: { $byamlType: "double", value: "-0" },
    };
    const bytes = encodeByaml(root, { version: 3, byteOrder });
    const parsed = decodeByaml(bytes);
    assert.deepEqual(parsed.unsupportedTypes, []);
    assert.deepEqual(JSON.parse(JSON.stringify(parsed.root)), root);
    const reopened = decodeByaml(encodeByaml(parsed.root, parsed));
    assert.equal(reopened.byteOrder, byteOrder);
    assert.deepEqual(JSON.parse(JSON.stringify(reopened.root)), root);
  });
}

test("rejects malformed or out-of-range typed BYAML scalars", () => {
  assert.throws(() => encodeByaml({ value: { $byamlType: "uinteger", value: -1 } }), /unsigned integers/i);
  assert.throws(() => encodeByaml({ value: { $byamlType: "ulong", value: "-1" } }), /outside its 64-bit range/i);
  assert.throws(() => encodeByaml({ value: { $byamlType: "double", value: Infinity } }), /finite numbers/i);
  assert.throws(() => encodeByaml({ value: { $byamlType: "uinteger", value: 1, extra: true } }), /only \$byamlType and value/i);
});
