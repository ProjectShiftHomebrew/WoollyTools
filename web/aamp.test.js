import test from "node:test";
import assert from "node:assert/strict";
import { decodeAamp, encodeAampV1, encodeAampV2 } from "./aamp.js";

function makeAampV1(littleEndian) {
  const bytes = new Uint8Array(76);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("AAMP"));
  view.setUint32(4, 1, littleEndian);
  view.setUint32(8, 1, littleEndian);
  bytes.set([0x91, 0x82, 0x73, 0x64], 12);
  view.setUint32(16, 0x01020304, littleEndian);
  view.setUint32(20, 4, littleEndian);
  bytes.set(new TextEncoder().encode("test"), 24);
  const root = 28;
  view.setUint32(root, 48, littleEndian);
  view.setUint32(root + 4, 0x1111, littleEndian);
  view.setUint32(root + 8, 0, littleEndian);
  view.setUint32(root + 12, 1, littleEndian);
  const object = root + 16;
  view.setUint32(object, 32, littleEndian);
  view.setUint32(object + 4, 1, littleEndian);
  view.setUint32(object + 8, 0x2222, littleEndian);
  view.setUint32(object + 12, 0x3333, littleEndian);
  const entry = object + 16;
  view.setUint32(entry, 16, littleEndian);
  view.setUint32(entry + 4, 2, littleEndian);
  view.setUint32(entry + 8, 0x4444, littleEndian);
  view.setInt32(entry + 12, -17, littleEndian);
  return bytes;
}

function makeAampV2(littleEndian) {
  const bytes = new Uint8Array(96);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("AAMP"));
  view.setUint32(4, 2, littleEndian);
  view.setUint32(8, 1, littleEndian);
  bytes.set([0xa1, 0xb2, 0xc3, 0xd4], 12);
  view.setUint32(16, 2, littleEndian);
  view.setUint32(20, 16, littleEndian);
  bytes.set(new TextEncoder().encode("test"), 48);
  bytes.set(Array.from({ length: 24 }, (_, index) => 0x80 + index), 24);
  const list = 64;
  view.setUint32(list, 0x1111, littleEndian);
  view.setUint16(list + 4, 0, littleEndian);
  view.setUint16(list + 6, 0, littleEndian);
  view.setUint16(list + 8, 3, littleEndian);
  view.setUint16(list + 10, 1, littleEndian);
  const object = list + 12;
  view.setUint32(object, 0x2222, littleEndian);
  view.setUint16(object + 4, 2, littleEndian);
  view.setUint16(object + 6, 1, littleEndian);
  const entry = object + 8;
  view.setUint32(entry, 0x4444, littleEndian);
  view.setUint32(entry + 4, (2 << 24) | 2, littleEndian);
  view.setInt32(entry + 8, -17, littleEndian);
  return bytes;
}

for (const littleEndian of [true, false]) {
  const byteOrder = littleEndian ? "little-endian" : "big-endian";
  test(`decodes AAMP v1 ${byteOrder} parameter entries`, () => {
    const decoded = decodeAamp(makeAampV1(littleEndian));
    assert.equal(decoded.metadata.version, 1);
    assert.equal(decoded.metadata.byteOrder, byteOrder);
    assert.equal(decoded.metadata.parameterObjectType, "test");
    assert.equal(decoded.root.objects[0].parameters[0].value, -17);
  });

  test(`decodes AAMP v2 ${byteOrder} parameter entries`, () => {
    const decoded = decodeAamp(makeAampV2(littleEndian));
    assert.equal(decoded.metadata.version, 2);
    assert.equal(decoded.metadata.byteOrder, byteOrder);
    assert.equal(decoded.metadata.parameterObjectType, "test");
    assert.equal(decoded.root.objects[0].parameters[0].value, -17);
  });

  test(`rebuilds edited AAMP v1 values in ${byteOrder}`, () => {
    const decoded = decodeAamp(makeAampV1(littleEndian));
    decoded.root.objects[0].parameters[0].value = -19;
    const rebuilt = encodeAampV1(decoded.root, decoded.metadata);
    const reparsed = decodeAamp(rebuilt);
    assert.equal(reparsed.metadata.byteOrder, byteOrder);
    assert.equal(reparsed.metadata.parameterObjectType, "test");
    assert.deepEqual(reparsed.metadata.reservedHeaderBytes, [0x91, 0x82, 0x73, 0x64]);
    assert.equal(reparsed.root.objects[0].parameters[0].value, -19);
  });

  test(`rebuilds edited AAMP v2 values in ${byteOrder}`, () => {
    const decoded = decodeAamp(makeAampV2(littleEndian));
    decoded.root.objects[0].parameters[0].value = -23;
    const rebuilt = encodeAampV2(decoded.root, decoded.metadata);
    const reparsed = decodeAamp(rebuilt);
    assert.equal(reparsed.metadata.version, 2);
    assert.equal(reparsed.metadata.byteOrder, byteOrder);
    assert.equal(reparsed.metadata.parameterObjectType, "test");
    assert.deepEqual(reparsed.metadata.reservedHeaderBytes, [0xa1, 0xb2, 0xc3, 0xd4]);
    assert.deepEqual(reparsed.metadata.opaqueHeaderBytes, Array.from({ length: 24 }, (_, index) => 0x80 + index));
    assert.equal(reparsed.root.objects[0].parameters[0].value, -23);
  });
}

test("AAMP v2 rebuilds nested lists, strings, vectors, and counted buffers", () => {
  const root = {
    hash: "0x00001111",
    lists: [{
      hash: "0x00001212",
      lists: [],
      objects: [{
        hash: "0x00002222",
        parameters: [
          { hash: "0x00000001", type: "String32", value: "hello" },
          { hash: "0x00000002", type: "Vec3", value: [1.25, -2, 3] },
          { hash: "0x00000003", type: "BufferBinary", value: [0, 17, 255] },
          { hash: "0x00000004", type: "Int", value: null },
        ],
      }],
    }],
    objects: [],
  };
  const result = decodeAamp(encodeAampV2(root, {
    byteOrder: "little-endian",
    parameterObjectType: "nested",
    parameterObjectVersion: 2,
  }));
  const parameters = result.root.lists[0].objects[0].parameters;
  assert.equal(parameters[0].value, "hello");
  assert.deepEqual(parameters[1].value, [1.25, -2, 3]);
  assert.deepEqual(parameters[2].value, [0, 17, 255]);
  assert.equal(parameters[3].value, null);
  assert.deepEqual(parameters.map((parameter) => parameter.hash), [
    "0x00000001", "0x00000002", "0x00000003", "0x00000004",
  ]);
  assert.equal(result.metadata.listCount, 2);
  assert.equal(result.metadata.parameterObjectVersion, 2);
});

for (const version of [1, 2]) {
  test(`AAMP v${version} preserves parameter, object, and list ordering`, () => {
    const metadata = { version, byteOrder: "big-endian", parameterObjectType: "ordered" };
    const root = {
      hash: "0x1",
      lists: [{
        hash: "0x2",
        lists: [{ hash: "0x3", lists: [], objects: [{ hash: "0x4", groupHash: "0x5", parameters: [] }] }],
        objects: [{ hash: "0x6", groupHash: "0x7", parameters: [] }],
      }],
      objects: [{
        hash: "0x8",
        groupHash: "0x9",
        parameters: [
          { hash: "0x10", type: "Int", value: 1 },
          { hash: "0x11", type: "Float", value: 2.5 },
        ],
      }, {
        hash: "0x12",
        groupHash: "0x13",
        parameters: [],
      }],
    };
    const encode = version === 1 ? encodeAampV1 : encodeAampV2;
    const first = decodeAamp(encode(root, metadata));
    const second = decodeAamp(encode(first.root, first.metadata));
    assert.deepEqual(second.root.objects.map(({ hash }) => hash), ["0x00000008", "0x00000012"]);
    assert.deepEqual(second.root.objects[0].parameters.map(({ hash }) => hash), ["0x00000010", "0x00000011"]);
    assert.deepEqual(second.root.lists.map(({ hash }) => hash), ["0x00000002"]);
    assert.deepEqual(second.root.lists[0].lists.map(({ hash }) => hash), ["0x00000003"]);
  });
}

for (const littleEndian of [true, false]) {
  test(`AAMP v1 preserves opaque unknown parameter bytes ${littleEndian ? "little" : "big"}-endian`, () => {
    const original = makeAampV1(littleEndian);
    new DataView(original.buffer).setUint32(64, 21, littleEndian);
    const decoded = decodeAamp(original);
    const unknown = decoded.root.objects[0].parameters[0];
    assert.equal(unknown.type, "Unknown21");
    const expectedRawHex = littleEndian ? "efffffff" : "ffffffef";
    assert.deepEqual(unknown.value, { rawHex: expectedRawHex });
    const rebuilt = encodeAampV1(decoded.root, decoded.metadata);
    const reopened = decodeAamp(rebuilt);
    assert.equal(reopened.root.objects[0].parameters[0].type, "Unknown21");
    assert.deepEqual(reopened.root.objects[0].parameters[0].value, { rawHex: expectedRawHex });
  });
}

test("AAMP refuses malformed opaque parameter hex instead of zero-filling it", () => {
  const root = {
    hash: "0x1",
    lists: [],
    objects: [{
      hash: "0x2",
      groupHash: "0x3",
      parameters: [{ hash: "0x4", type: "Unknown21", value: { rawHex: "gg" } }],
    }],
  };
  assert.throws(() => encodeAampV1(root), /type “Unknown21” cannot be rebuilt/i);
});

test("rejects AAMP files with an unsupported version", () => {
  const bytes = makeAampV1(true);
  new DataView(bytes.buffer).setUint32(4, 3, true);
  assert.throws(() => decodeAamp(bytes), /unsupported AAMP version 3/i);
});

test("rejects truncated AAMP lists", () => {
  const bytes = makeAampV1(true).subarray(0, 45);
  assert.throws(() => decodeAamp(bytes), /outside the file or truncated|bounds are invalid/i);
});
