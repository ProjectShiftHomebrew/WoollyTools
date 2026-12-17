import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv } from "node:crypto";
import {
  decodeBsmat,
  decodeCourseMapCamera,
  decodeDkctfMsbt,
  decodeNknCsv,
  decodeNloc,
  decodeTpFileSizeTable,
  decodeXlink,
  encodeBsmat,
  encodeCourseMapCamera,
  encodeNknCsv,
  encodeNloc,
  encodeTpFileSizeTable,
  inspectLuac,
} from "./data-formats.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

const encoder = new TextEncoder();

function bsmatFixture() {
  return {
    format: "BSMAT",
    typeId: 1_114_114,
    name: "mat_01",
    translucency: "TRANSLUCENT",
    renderLayer: 7,
    shaderPath: "shader/test",
    blending: { enabled: 1, operation: "ADD", source: "SRC_ALPHA", destination: "INV_SRC_ALPHA" },
    polygonInfo: { cullMode: "BACK" },
    stencil: {
      enabled: 0, mask: 0xffff, reference: 7, fail: "KEEP", pass: "REPLACE",
      depthFail: "INVERT", depthPass: "INCR", compare: "GREATER",
    },
    alphaTest: { enabled: 1, compare: "GREATER", reference: 0.5 },
    polyFillMode: 9,
    depthTest: { enabled: 1, writeEnabled: 0, compare: "LESSEQUAL", prepass: 1 },
    reservedHex: "a1b2c3d4",
    shaderStages: [{
      type: "Fragment",
      uniforms: [
        { name: "fColor", format: "f", values: [0.25, "-0"] },
        { name: "iMode", format: "i", values: [-3, 8] },
        { name: "uFlags", format: "u", values: [0, 4_000_000_000] },
      ],
      samplers: [{
        name: "sTex", sampler: "Sampler0", type: "2D", slotId: 5, filePath: "tex/a",
        minFilter: "LINEAR", magFilter: "NEAREST", mipFilter: "LINEARMIPLINEAR",
        compareMode: "ALWAYS", wrapU: "REPEAT", wrapV: "MIRROR",
        borderColor: 0xff001122, minLod: 0, lodBias: "-0", anisotropic: 1,
        maxMipLevel: 9, maxAnisotropy: 16,
      }],
    }],
    trailingHex: "deadcafe",
  };
}

function xlinkFixture() {
  const bytes = new Uint8Array(131);
  bytes.set(encoder.encode("XLNK"));
  const view = new DataView(bytes.buffer);
  view.setUint32(4, bytes.length, true);
  view.setUint32(8, 3, true);
  view.setUint32(68, 116, true); // local-name string table
  view.setUint32(72, 24, true); // parameter table size
  view.setUint32(76, 1, true); // user parameters
  view.setUint32(84, 9, true); // unknown parameter count
  view.setUint32(88, 1, true); // trigger parameters
  view.setUint32(92, 0, true);
  view.setUint32(96, 2, true);
  view.setInt32(100, -7, true);
  view.setUint32(104, 7, true);
  view.setUint32(108, 77, true);
  view.setUint32(112, 0x12345678, true);
  bytes.set(encoder.encode("health\0mystery\0"), 116);
  return bytes;
}

function dkctfFixture(chunk = Uint8Array.of(1, 2, 3), littleEndian = true) {
  const bytes = new Uint8Array(56 + chunk.length);
  bytes.set(encoder.encode("RFRM"));
  const view = new DataView(bytes.buffer);
  view.setBigUint64(4, BigInt(bytes.length), littleEndian);
  bytes.set(encoder.encode("MSBT"), 20);
  view.setUint32(24, 1, littleEndian);
  view.setUint32(28, 2, littleEndian);
  bytes.set(encoder.encode("ENGL"), 32);
  view.setBigInt64(36, BigInt(chunk.length), littleEndian);
  view.setUint32(44, 0, littleEndian);
  view.setBigInt64(48, 0n, littleEndian);
  bytes.set(chunk, 56);
  return bytes;
}

function minimalMsbt() {
  const bytes = new Uint8Array(64);
  bytes.set(encoder.encode("MsgStdBn"));
  const view = new DataView(bytes.buffer);
  view.setUint16(8, 0xfffe, false);
  bytes[12] = 0;
  view.setUint16(14, 1, true);
  view.setUint32(18, bytes.length, true);
  bytes.set(encoder.encode("TXT2"), 32);
  view.setUint32(36, 11, true);
  view.setUint32(48, 1, true);
  view.setUint32(52, 8, true);
  bytes.set(encoder.encode("hi\0"), 56);
  return bytes;
}

test("BSMAT preserves uniform scalar types, unknown enum values, and opaque bytes", () => {
  const source = bsmatFixture();
  const encoded = encodeBsmat(source);
  const decoded = decodeBsmat(encoded);
  assert.deepEqual(decoded, source);
  decoded.shaderStages[0].uniforms[2].values[1] = 4_000_000_001;
  const reopened = decodeBsmat(encodeBsmat(decoded));
  assert.equal(reopened.shaderStages[0].uniforms[2].format, "u");
  assert.equal(reopened.shaderStages[0].uniforms[2].values[1], 4_000_000_001);
  assert.equal(reopened.trailingHex, "deadcafe");
  assert.throws(() => decodeBsmat(encoded.subarray(0, 8)), /truncated/i);
  assert.throws(() => encodeBsmat({ ...source, shaderStages: [{ ...source.shaderStages[0], uniforms: [{ name: "bad", format: "q", values: [1] }] }] }), /invalid type/i);
  assert.throws(() => encodeBsmat({ ...source, unknownRecord: 1 }), /unsupported field/i);
});

test("NKN uses source AES-CBC blocks and rebuilds zero-padded UTF-8 text", () => {
  const originalText = "key,value\r\nalpha,1";
  const padded = new Uint8Array(128);
  padded.set(encoder.encode(originalText));
  const cipher = createCipheriv("aes-128-cbc", Buffer.from("au3x5kBAnBbxqsqP"), Buffer.from("L8bdU63qcwpNYvR7"));
  cipher.setAutoPadding(false);
  const sourceCiphertext = Buffer.concat([cipher.update(padded), cipher.final()]);
  const decoded = decodeNknCsv(sourceCiphertext);
  assert.equal(decoded.text, originalText);
  assert.equal(decoded.paddingBytes, 128 - encoder.encode(originalText).length);
  const rebuilt = encodeNknCsv(decoded.text);
  assert.deepEqual(Buffer.from(rebuilt), sourceCiphertext);
  assert.equal(decodeNknCsv(rebuilt).text, originalText);
  assert.throws(() => decodeNknCsv(Uint8Array.of(1, 2, 3)), /complete 16-byte blocks/i);
  assert.throws(() => encodeNknCsv("bad\0text"), /null characters/i);
});

for (const byteOrder of ["little-endian", "big-endian"]) {
  test(`NLOC keeps ${byteOrder} encoding, IDs, unknown headers, and reordered offsets on rebuild`, () => {
    const model = {
      format: "NLOC",
      byteOrder,
      unknown0x4: byteOrder === "little-endian" ? 1 : 0,
      unknown0x4RawHex: byteOrder === "little-endian" ? "01000000" : "00000000",
      languageId: 0x1234,
      entryCount: 2,
      unknown0x10: 0xaabbccdd,
      entries: [{ id: 0xdeadbeef, text: "Hello" }, { id: 7, text: "世界" }],
      trailingHex: "a1b2c3d4",
    };
    const decoded = decodeNloc(encodeNloc(model));
    assert.equal(decoded.byteOrder, byteOrder);
    assert.equal(decoded.unknown0x10, model.unknown0x10);
    assert.equal(decoded.trailingHex, model.trailingHex);
    assert.deepEqual(decoded.entries, model.entries);
    decoded.entries.reverse();
    decoded.entries[0].text = "updated";
    const reopened = decodeNloc(encodeNloc(decoded));
    assert.deepEqual(reopened.entries, decoded.entries);
    assert.throws(() => decodeNloc(encodeNloc(model).subarray(0, 21)), /entry table|truncated/i);
  });
}

test("Lua bytecode is identified as read-only with its real header facts", () => {
  const bytes = Uint8Array.of(0x1b, 0x4c, 0x75, 0x61, 0x53, 0, 1, 4, 8, 4, 8, 0, 1, 2);
  const parsed = inspectLuac(bytes);
  assert.equal(parsed.format, "LUAC bytecode");
  assert.equal(parsed.byteOrder, "little-endian");
  assert.equal(parsed.integralNumbers, false);
  assert.equal(parsed.editable, false);
  assert.throws(() => inspectLuac(bytes.subarray(0, 7)), /truncated/i);
  assert.throws(() => inspectLuac(new Uint8Array(12)), /not a Lua bytecode/i);
});

test("DKCTF MSBT wrapper exposes opaque chunks without claiming edit support", () => {
  const source = dkctfFixture(Uint8Array.of(9, 8, 7));
  const parsed = decodeDkctfMsbt(source);
  assert.equal(parsed.readOnly, true);
  assert.equal(parsed.chunks[0].type, "ENGL");
  assert.deepEqual([...parsed.chunks[0].data], [9, 8, 7]);
  assert.throws(() => decodeDkctfMsbt(source.subarray(0, 52)), /larger than the file/i);
  assert.throws(() => decodeDkctfMsbt(encoder.encode("RFRMshort")), /not a DKCTF/i);
});

test("workbench reads standard MSBT messages embedded in a read-only DKCTF wrapper", async () => {
  const inspected = await inspectSwitchFile(dkctfFixture(minimalMsbt()), "wrapped.msbt");
  assert.equal(inspected.dkctfMsbt.chunks[0].messageTable.messageCount, 1);
  assert.equal(inspected.dkctfMsbt.chunks[0].messageTable.messages[0].text, "hi");
  assert.equal(inspected.metadata.readOnly, true);
});

test("XLINK inventories supported parameter metadata and refuses truncated structures", () => {
  const parsed = decodeXlink(xlinkFixture());
  assert.equal(parsed.format, "XLINK effect link");
  assert.equal(parsed.readOnly, true);
  assert.deepEqual(parsed.parameterTable.definitions, [
    { group: "user", name: "health", type: 2, defaultValue: -7 },
    { group: "trigger", name: "mystery", type: 77, defaultValue: { rawUint32: 0x12345678 } },
  ]);
  assert.equal(parsed.parameterTable.unknownParamCount, 9);
  assert.equal(parsed.preservedUnparsed.sourceByteLength, 131);
  assert.throws(() => decodeXlink(xlinkFixture().subarray(0, 71)), /truncated/i);
  assert.throws(() => decodeXlink(encoder.encode("not a link")), /not an XLINK/i);
});

test("Course MapCamera fields rebuild without losing trailing bytes", () => {
  const camera = {
    positionX: 1, positionY: 2, positionZ: 3,
    targetX: 4, targetY: 5, targetZ: 6,
    unknown1: 7, unknown2: 1, unknown3: 9,
    boundingWidth: 10, boundingHeight: 11, unknownByte: 0x77,
  };
  const model = { format: "Course MapCamera", byteOrder: "big-endian", camera, trailingHex: "aabbcc" };
  const decoded = decodeCourseMapCamera(encodeCourseMapCamera(model));
  assert.deepEqual(decoded, model);
  decoded.camera.targetX = 14;
  const reopened = decodeCourseMapCamera(encodeCourseMapCamera(decoded));
  assert.equal(reopened.camera.targetX, 14);
  assert.equal(reopened.trailingHex, "aabbcc");
  assert.throws(() => decodeCourseMapCamera(new Uint8Array(48)), /truncated/i);
  const invalid = encodeCourseMapCamera(model);
  new DataView(invalid.buffer).setFloat32(28, 3, false);
  assert.throws(() => decodeCourseMapCamera(invalid), /byte order cannot be identified/i);
});

test("TPHD tables preserve row order, duplicate paths, and all four decompressed fields", () => {
  const compressed = {
    format: "TPHD file-size table",
    kind: "compressed",
    entries: [{ filePath: "a/file.bin", size: 42 }, { filePath: "a/file.bin", size: 43 }],
  };
  const compressedBytes = encodeTpFileSizeTable(compressed);
  const reopenedCompressed = decodeTpFileSizeTable(compressedBytes, "FileSizeList.txt");
  assert.deepEqual(reopenedCompressed.entries, compressed.entries);
  const decompressed = {
    format: "TPHD file-size table",
    kind: "decompressed",
    entries: [{ filePath: "path/世界.bin", compressedSize: 17, decompressedSize: 99, percentage: "17.2%" }],
  };
  assert.deepEqual(
    decodeTpFileSizeTable(encodeTpFileSizeTable(decompressed), "DecompressedSizeList.txt").entries,
    decompressed.entries,
  );
  assert.throws(() => decodeTpFileSizeTable(Uint8Array.of(65), "FileSizeList.txt"), /unterminated/i);
  assert.throws(() => encodeTpFileSizeTable({ ...compressed, entries: [{ filePath: "bad", size: -1 }] }), /integer/i);
});

test("workbench dispatch recognizes every added format without mislabeling read-only files", async () => {
  const bsmat = encodeBsmat(bsmatFixture());
  const bsmatResult = await inspectSwitchFile(bsmat, "materials/sample.bsmat");
  assert.equal(bsmatResult.format, "BSMAT material");
  assert.equal(bsmatResult.familyEditor.kind, "bsmat");
  const nknResult = await inspectSwitchFile(encodeNknCsv("a,b\n1,2"), "text/sample.nkn");
  assert.equal(nknResult.format, "NKN encrypted CSV");
  assert.equal(nknResult.familyEditor.kind, "nkn");
  const nlocResult = await inspectSwitchFile(encodeNloc({
    format: "NLOC", byteOrder: "little-endian", languageId: 1, unknown0x10: 0, entries: [{ id: 1, text: "Hi" }],
  }), "localization/sample.nloc");
  assert.equal(nlocResult.format, "NLOC localization");
  assert.equal(nlocResult.familyEditor.kind, "nloc");
  const luac = await inspectSwitchFile(Uint8Array.of(0x1b, 0x4c, 0x75, 0x61, 0x53, 0, 1, 4, 8, 4, 8, 0), "sample.luac");
  assert.equal(luac.format, "LUAC bytecode");
  assert.equal(luac.familyEditor.kind, "read-only");
  assert.equal(luac.familyEditor.editable, false, "LUAC remains inspection-only");
  assert.equal((await inspectSwitchFile(dkctfFixture(), "wrapped.msbt")).format, "DKCTF MSBT wrapper");
  assert.equal((await inspectSwitchFile(xlinkFixture(), "effects.bslnk")).format, "XLINK effect link");
  const camera = new Uint8Array(49);
  new DataView(camera.buffer).setFloat32(28, 1, false);
  const cameraResult = await inspectSwitchFile(camera, "course_mapcamera.bin");
  assert.equal(cameraResult.format, "Course MapCamera data");
  assert.equal(cameraResult.familyEditor.kind, "map-camera");
  const tpResult = await inspectSwitchFile(encodeTpFileSizeTable({
    format: "TPHD file-size table", kind: "compressed", entries: [{ filePath: "a.bin", size: 1 }],
  }), "FileSizeList.txt");
  assert.equal(tpResult.format, "TPHD file-size table");
  assert.equal(tpResult.familyEditor.kind, "tphd");
  assert.equal((await inspectSwitchFile(encoder.encode("print('script')"), "source.lua")).format, "Raw / unsupported resource");
});
