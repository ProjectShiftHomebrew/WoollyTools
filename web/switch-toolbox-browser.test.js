import test from "node:test";
import assert from "node:assert/strict";
import {
  appendMsbtMessage,
  decodeAllBfresTexturePngs,
  decodeBfresTexturePng,
  inspectSwitchFile,
  rebuildBsonJson,
  setSwitchToolboxBsonRuntime,
  setSwitchToolboxGtxConverter,
} from "./switch-toolbox-browser.js";
import { encodeByaml } from "./byaml.js";

test("the browser workbench exposes FSEQ event bytes for fixed-size editing", async () => {
  const bytes = new Uint8Array(44);
  bytes.set(new TextEncoder().encode("FSEQ"), 0);
  bytes.set([0xff, 0xfe], 4);
  const view = new DataView(bytes.buffer);
  view.setUint16(6, 1, true);
  view.setUint32(12, bytes.length, true);
  bytes.set(new TextEncoder().encode("DATA"), 32);
  view.setUint32(36, 12, true);
  bytes.set([0x10, 0x22, 0x30, 0x44], 40);
  const inspected = await inspectSwitchFile(bytes, "theme.fseq");
  assert.equal(inspected.format, "FSEQ sound sequence");
  assert.equal(inspected.fseq.metadata.dataSection.codeBytes, 4);
  assert.deepEqual([...inspected.fseq.entries[0].data], [0x10, 0x22, 0x30, 0x44]);
});

test("MSBT quick-add appends an indexed draft while preserving other JSON fields", () => {
  const result = appendMsbtMessage(JSON.stringify({ language: "en", messages: [{ index: 0, text: "Hello" }] }));
  const parsed = JSON.parse(result.json);
  assert.equal(result.index, 1);
  assert.equal(parsed.language, "en");
  assert.deepEqual(parsed.messages[1], { index: 1, text: "" });
  assert.throws(() => appendMsbtMessage('{"items":[]}'), /messages.*array/i);
});

test("BFRES texture export decodes the selected GTX locally without editing its source", async () => {
  const gtx = Uint8Array.of(0x47, 0x66, 0x78, 0x32, 1, 2, 3);
  const source = { format: "BFRES resource", metadata: { textureNames: ["Cloth"] }, entries: [
    { name: "Texture/Cloth.gtx", data: gtx },
  ] };
  const pngBytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);
  let passedGtx;
  const exported = await decodeBfresTexturePng(source, "Cloth", async (bytes, name) => {
    passedGtx = { bytes, name };
    return { images: [{ name: "Cloth.png", data: pngBytes }] };
  });
  assert.equal(passedGtx.bytes, gtx);
  assert.equal(passedGtx.name, "Texture/Cloth.gtx");
  assert.deepEqual(exported, { name: "Cloth.png", data: pngBytes });
  assert.deepEqual([...source.entries[0].data], [0x47, 0x66, 0x78, 0x32, 1, 2, 3]);
});

test("BFRES batch export preserves texture order and creates unique local PNG names", async () => {
  const firstGtx = Uint8Array.of(0x47, 0x66, 0x78, 0x32, 1);
  const secondGtx = Uint8Array.of(0x47, 0x66, 0x78, 0x32, 2);
  const analysis = {
    format: "BFRES resource",
    metadata: { textureNames: ["shared", "shared"] },
    entries: [
      { name: "Texture/first.gtx", data: firstGtx },
      { name: "Texture/second.gtx", data: secondGtx },
    ],
  };
  const progress = [];
  const files = await decodeAllBfresTexturePngs(analysis, async (bytes) => ({
    images: [{ name: "texture.png", data: Uint8Array.of(bytes[4], 0x50, 0x4e, 0x47) }],
  }), (current, total, name) => progress.push([current, total, name]));
  assert.deepEqual(files.map((file) => file.name), ["shared.png", "shared-2.png"]);
  assert.deepEqual(files.map((file) => [...file.data]), [[1, 0x50, 0x4e, 0x47], [2, 0x50, 0x4e, 0x47]]);
  assert.deepEqual(progress, [[1, 2, "shared"], [2, 2, "shared"]]);
  assert.deepEqual([...analysis.entries[0].data], [0x47, 0x66, 0x78, 0x32, 1]);
});

function makeSingleEntrySarc() {
  const bytes = new Uint8Array(0x41);
  const view = new DataView(bytes.buffer);
  const write = (offset, text) => {
    for (let index = 0; index < text.length; index += 1) bytes[offset + index] = text.charCodeAt(index);
  };
  write(0, "SARC");
  view.setUint16(4, 0x14, false);
  view.setUint16(6, 0xfeff, false);
  view.setUint32(8, bytes.length, false);
  view.setUint32(12, 0x40, false);
  view.setUint16(16, 0x0100, false);
  view.setUint16(18, 0, false);
  write(0x14, "SFAT");
  view.setUint16(0x18, 0x0c, false);
  view.setUint16(0x1a, 1, false);
  view.setUint32(0x1c, 0x65, false);
  view.setUint32(0x20, 0, false);
  view.setUint32(0x24, 0, false);
  view.setUint32(0x28, 0, false);
  view.setUint32(0x2c, 1, false);
  write(0x30, "SFNT");
  view.setUint16(0x34, 8, false);
  view.setUint16(0x36, 0, false);
  bytes[0x40] = 0x5a;
  return bytes;
}

function makeWiiUBflim() {
  const bytes = new Uint8Array(20 + 40);
  bytes.fill(0xff, 0, 20);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FLIM"), 20);
  view.setUint16(24, 0xfeff, false);
  view.setUint16(26, 20, false);
  view.setUint32(32, bytes.length, false);
  bytes.set(new TextEncoder().encode("imag"), 40);
  view.setUint32(44, 16, false);
  view.setUint16(48, 2, false);
  view.setUint16(50, 2, false);
  view.setUint16(52, 128, false);
  view.setUint8(54, 9);
  view.setUint8(55, 1);
  view.setUint32(bytes.length - 4, 16, false);
  return bytes;
}

function makeU8() {
  const strings = new TextEncoder().encode("\0Dir\0a.bin\0");
  const root = 0x20;
  const nodeCount = 3;
  const sectionSize = nodeCount * 12 + strings.length;
  const dataOffset = Math.ceil((root + sectionSize) / 0x20) * 0x20;
  const bytes = new Uint8Array(dataOffset + 1);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x55aa382d, false);
  view.setUint32(4, root, false);
  view.setUint32(8, sectionSize, false);
  view.setUint32(12, dataOffset, false);
  view.setUint32(root, 0x01000000, false);
  view.setUint32(root + 8, nodeCount, false);
  view.setUint32(root + 12, 0x01000001, false);
  view.setUint32(root + 20, nodeCount, false);
  view.setUint32(root + 24, 5, false);
  view.setUint32(root + 28, dataOffset, false);
  view.setUint32(root + 32, 1, false);
  bytes.set(strings, root + nodeCount * 12);
  bytes[dataOffset] = 0x5a;
  return bytes;
}

function wrapNintendoLz(bytes, type) {
  const header = Uint8Array.of(type, bytes.length & 0xff, (bytes.length >>> 8) & 0xff, (bytes.length >>> 16) & 0xff);
  const groups = [];
  for (let offset = 0; offset < bytes.length; offset += 8) {
    groups.push(Uint8Array.of(0), bytes.subarray(offset, offset + 8));
  }
  const result = new Uint8Array(header.length + groups.reduce((total, group) => total + group.length, 0));
  result.set(header);
  let cursor = header.length;
  for (const group of groups) {
    result.set(group, cursor);
    cursor += group.length;
  }
  return result;
}

function makeLittleEndianByml() {
  const bytes = new Uint8Array(48);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("YB"));
  view.setUint16(2, 2, true);
  view.setUint32(4, 20, true);
  view.setUint32(8, 0, true);
  view.setUint32(12, 36, true);
  view.setUint32(20, (1 << 8) | 0xc2, true);
  view.setUint32(24, 8, true);
  bytes.set(new TextEncoder().encode("count\0"), 28);
  view.setUint32(36, (1 << 8) | 0xc1, true);
  view.setUint32(40, 0xd1 << 24, true);
  view.setInt32(44, 42, true);
  return bytes;
}

function makeAampV1() {
  const bytes = new Uint8Array(76);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("AAMP"));
  view.setUint32(4, 1, true);
  view.setUint32(16, 1, true);
  view.setUint32(20, 4, true);
  bytes.set(new TextEncoder().encode("test"), 24);
  const root = 28;
  view.setUint32(root, 48, true);
  view.setUint32(root + 12, 1, true);
  const object = root + 16;
  view.setUint32(object, 32, true);
  view.setUint32(object + 4, 1, true);
  const entry = object + 16;
  view.setUint32(entry, 16, true);
  view.setUint32(entry + 4, 2, true);
  view.setUint32(entry + 8, 0x4444, true);
  view.setInt32(entry + 12, -17, true);
  return bytes;
}

function makeAampV2() {
  const bytes = new Uint8Array(96);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("AAMP"));
  view.setUint32(4, 2, true);
  view.setUint32(8, 1, true);
  view.setUint32(16, 2, true);
  view.setUint32(20, 16, true);
  bytes.set(new TextEncoder().encode("test"), 48);
  const list = 64;
  view.setUint32(list, 0x1111, true);
  view.setUint16(list + 8, 3, true);
  view.setUint16(list + 10, 1, true);
  const object = list + 12;
  view.setUint32(object, 0x2222, true);
  view.setUint16(object + 4, 2, true);
  view.setUint16(object + 6, 1, true);
  const entry = object + 8;
  view.setUint32(entry, 0x4444, true);
  view.setUint32(entry + 4, (2 << 24) | 2, true);
  view.setInt32(entry + 8, -17, true);
  return bytes;
}

function makeMsbt() {
  const message = new TextEncoder().encode("Hi\u0000");
  const body = new Uint8Array(8 + message.length);
  const bodyView = new DataView(body.buffer);
  bodyView.setUint32(0, 1, true);
  bodyView.setUint32(4, 8, true);
  body.set(message, 8);
  const bytes = new Uint8Array(64);
  bytes.set(new TextEncoder().encode("MsgStdBn"));
  new DataView(bytes.buffer).setUint16(8, 0xfffe, false);
  bytes[12] = 0;
  bytes[13] = 3;
  const view = new DataView(bytes.buffer);
  view.setUint16(14, 1, true);
  view.setUint32(18, bytes.length, true);
  bytes.set(new TextEncoder().encode("TXT2"), 32);
  view.setUint32(36, body.length, true);
  bytes.set(body, 48);
  return bytes;
}

function makeMsbp() {
  const text = new TextEncoder().encode("Hi\u0000");
  const body = new Uint8Array(8 + text.length);
  const bodyView = new DataView(body.buffer);
  bodyView.setUint32(0, 1, true);
  bodyView.setUint32(4, 8, true);
  body.set(text, 8);
  const bytes = new Uint8Array(64);
  bytes.set(new TextEncoder().encode("MsgPrjBn"));
  new DataView(bytes.buffer).setUint16(8, 0xfffe, false);
  bytes[13] = 3;
  const view = new DataView(bytes.buffer);
  view.setUint16(14, 1, true);
  view.setUint32(18, bytes.length, true);
  bytes.set(new TextEncoder().encode("CTI1"), 32);
  view.setUint32(36, body.length, true);
  bytes.set(body, 48);
  return bytes;
}

function makeBflyt() {
  const bytes = new Uint8Array(104);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FLYT"));
  view.setUint16(4, 0xfffe, false);
  view.setUint16(6, 20, true);
  view.setUint32(8, 0x08000000, true);
  view.setUint32(12, bytes.length, true);
  view.setUint16(16, 1, true);
  bytes.set(new TextEncoder().encode("pan1"), 20);
  view.setUint32(24, 84, true);
  bytes[28] = 1;
  bytes[30] = 255;
  bytes.set(new TextEncoder().encode("Pane"), 32);
  [0, 0, 0].forEach((value, index) => view.setFloat32(64 + index * 4, value, true));
  [0, 0, 0].forEach((value, index) => view.setFloat32(76 + index * 4, value, true));
  [1, 1].forEach((value, index) => view.setFloat32(88 + index * 4, value, true));
  view.setFloat32(96, 128, true);
  view.setFloat32(100, 64, true);
  return bytes;
}

function makeBflytText() {
  const bytes = new Uint8Array(200);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FLYT"));
  view.setUint16(4, 0xfffe, false);
  view.setUint16(6, 20, true);
  view.setUint32(8, 0x08000000, true);
  view.setUint32(12, bytes.length, true);
  view.setUint16(16, 1, true);
  bytes.set(new TextEncoder().encode("txt1"), 20);
  view.setUint32(24, 180, true);
  bytes[28] = 1;
  bytes[29] = 0x52;
  bytes[30] = 255;
  bytes.set(new TextEncoder().encode("Message"), 32);
  bytes.set(new TextEncoder().encode("Caption"), 56);
  view.setUint16(104, 10, true);
  view.setUint16(106, 10, true);
  view.setFloat32(116, 0.5, true);
  view.setUint32(120, 164, true);
  bytes.set([240, 230, 220, 255], 124);
  bytes.set([10, 20, 30, 255], 128);
  view.setFloat32(132, 18, true);
  view.setFloat32(136, 20, true);
  view.setFloat32(140, 1, true);
  view.setFloat32(144, 2, true);
  view.setUint32(148, 174, true);
  view.setFloat32(152, 1, true);
  view.setFloat32(156, -1, true);
  view.setFloat32(160, 1, true);
  view.setFloat32(164, 1, true);
  bytes.set([0, 0, 0, 128], 168);
  bytes.set([255, 255, 255, 128], 172);
  view.setFloat32(176, 0, true);
  for (let index = 0; index < 4; index += 1) bytes[184 + index * 2] = "Edit".charCodeAt(index);
  bytes.set(new TextEncoder().encode("Name"), 194);
  return bytes;
}

function makeBflan() {
  const sectionSize = 96;
  const bytes = new Uint8Array(20 + sectionSize);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FLAN"));
  view.setUint16(4, 0xfffe, false);
  view.setUint16(6, 20, true);
  view.setUint32(8, 0x08000000, true);
  view.setUint32(12, bytes.length, true);
  view.setUint16(16, 1, true);
  bytes.set(new TextEncoder().encode("pai1"), 20);
  view.setUint32(24, sectionSize, true);
  view.setUint16(28, 60, true);
  view.setUint16(34, 1, true);
  view.setUint32(36, 20, true);
  view.setUint32(40, 24, true);
  bytes.set(new TextEncoder().encode("Pane"), 44);
  bytes[72] = 1;
  view.setUint32(76, 36, true);
  bytes.set(new TextEncoder().encode("RLPA"), 80);
  bytes[84] = 1;
  view.setUint32(88, 12, true);
  bytes[94] = 1;
  view.setUint16(96, 1, true);
  view.setUint32(100, 12, true);
  view.setFloat32(104, 5, true);
  view.setInt16(108, -5, true);
  return bytes;
}

function makeBffnt() {
  const bytes = new Uint8Array(164);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FFNT"));
  view.setUint16(4, 0xfffe, false);
  view.setUint16(6, 32, true);
  view.setUint32(8, 0x04000000, true);
  view.setUint32(12, bytes.length, true);
  view.setUint16(16, 3, true);
  bytes.set(new TextEncoder().encode("FINF"), 32);
  view.setUint32(36, 32, true);
  bytes[40] = 1;
  bytes[41] = 16;
  bytes[42] = 8;
  bytes[43] = 12;
  view.setUint16(44, 18, true);
  view.setUint16(46, 65, true);
  view.setInt8(48, -1);
  bytes[49] = 7;
  bytes[50] = 8;
  bytes[51] = 1;
  view.setUint32(52, 72, true);
  view.setUint32(56, 108, true);
  view.setUint32(60, 128, true);
  bytes.set(new TextEncoder().encode("TGLP"), 64);
  view.setUint32(68, 36, true);
  bytes[72] = 8;
  bytes[73] = 8;
  bytes[74] = 1;
  bytes[75] = 8;
  view.setUint32(76, 4, true);
  view.setUint16(80, 7, true);
  view.setUint16(84, 1, true);
  view.setUint16(86, 1, true);
  view.setUint16(88, 8, true);
  view.setUint16(90, 8, true);
  view.setUint32(92, 160, true);
  bytes.set(new TextEncoder().encode("CWDH"), 100);
  view.setUint32(104, 19, true);
  view.setUint16(108, 65, true);
  view.setUint16(110, 65, true);
  view.setUint32(112, 0, true);
  view.setInt8(116, -2);
  bytes[117] = 6;
  bytes[118] = 7;
  bytes.set(new TextEncoder().encode("CMAP"), 120);
  view.setUint16(128, 65, true);
  view.setUint16(130, 65, true);
  view.setUint16(132, 1, true);
  view.setUint32(136, 0, true);
  view.setInt16(140, 3, true);
  bytes.set([0x11, 0x22, 0x33, 0x44], 160);
  return bytes;
}

function makeBsonHeader(version = 3, littleEndian = false) {
  const bytes = new Uint8Array(16);
  bytes.set(new TextEncoder().encode("BSON"));
  new DataView(bytes.buffer).setUint32(4, version, littleEndian);
  return bytes;
}

test("the browser workbench opens SARC and exposes its entries", async () => {
  const result = await inspectSwitchFile(makeSingleEntrySarc(), "sample.sarc");
  assert.match(result.format, /SARC|SZS/i);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].data[0], 0x5a);
});

test("the browser workbench inspects U8 archives as expandable file trees", async () => {
  const result = await inspectSwitchFile(makeU8(), "sample.u8");
  assert.equal(result.format, "U8 archive");
  assert.equal(result.metadata.byteOrder, "big-endian");
  assert.equal(result.metadata.nodeCount, 3);
  assert.equal(result.entries[0].name, "Dir/a.bin");
  assert.equal(result.entries[0].data[0], 0x5a);
});

test("the browser workbench identifies compressed U8 .arc files", async () => {
  const result = await inspectSwitchFile(wrapNintendoLz(makeU8(), 0x11), "sample.arc");
  assert.equal(result.format, "U8 archive");
  assert.equal(result.metadata.compression, "Nintendo LZ11");
  assert.equal(result.entries[0].name, "Dir/a.bin");
});

test("the browser workbench previews decoded BYML and exports structured JSON", async () => {
  const result = await inspectSwitchFile(makeLittleEndianByml(), "stageinfo.byml");
  assert.match(result.format, /BYAML \/ BYML/i);
  assert.deepEqual(JSON.parse(result.json), { count: 42 });
});

test("the browser workbench keeps typed BYAML numeric values editable as tagged JSON", async () => {
  const root = {
    objectId: { $byamlType: "uinteger", value: 4294967295 },
    exactSeed: { $byamlType: "ulong", value: "18446744073709551615" },
  };
  const bytes = encodeByaml(root, { byteOrder: "little-endian" });
  const result = await inspectSwitchFile(bytes, "typed-resource.byml");
  assert.deepEqual(result.metadata.unsupportedTypes, []);
  assert.deepEqual(JSON.parse(result.json), root);
});

test("Wii U BFLIM previews and exports a decoded PNG while preserving the GTX source", async () => {
  const progress = [];
  const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);
  setSwitchToolboxGtxConverter(async (bytes, name, onProgress) => {
    assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), "Gfx2");
    assert.equal(name, "room.gtx");
    onProgress("Converted wrapped BFLIM");
    return { images: [{ name: "texture0.png", data: png, width: 2, height: 2 }], errors: [] };
  });
  const result = await inspectSwitchFile(makeWiiUBflim(), "room.bflim", (message) => progress.push(message));
  assert.equal(result.format, "BFLIM · Wii U");
  assert.equal(result.metadata.decodedTextureCount, 1);
  assert.equal(result.entries[0].name, "room.gtx");
  assert.equal(result.entries[1].name, "room.png");
  assert.deepEqual(result.imageData, png);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(progress, ["Converted wrapped BFLIM"]);
});

test("the browser workbench inspects AAMP and exposes its parameter tree as JSON", async () => {
  const result = await inspectSwitchFile(makeAampV1(), "sample.aamp");
  assert.equal(result.format, "AAMP parameter archive");
  assert.equal(JSON.parse(result.json).root.objects[0].parameters[0].value, -17);
});

test("the browser workbench exposes editable AAMP v2 metadata and values", async () => {
  const result = await inspectSwitchFile(makeAampV2(), "sample.aamp");
  assert.equal(result.format, "AAMP parameter archive");
  assert.equal(result.metadata.version, 2);
  assert.equal(result.metadata.byteOrder, "little-endian");
  assert.equal(JSON.parse(result.json).root.objects[0].parameters[0].value, -17);
});

test("the browser workbench exposes MSBT messages and encoding metadata", async () => {
  const result = await inspectSwitchFile(makeMsbt(), "sample.msbt");
  assert.equal(result.format, "MSBT message table");
  assert.equal(result.metadata.messageCount, 1);
  assert.equal(result.metadata.textEncoding, "UTF-8");
  assert.equal(result.messages[0].text, "Hi");
});

test("the browser workbench exposes editable MSBP section strings", async () => {
  const result = await inspectSwitchFile(makeMsbp(), "sample.msbp");
  assert.equal(result.format, "MSBP message project");
  assert.equal(result.msbp[0].signature, "CTI1");
  assert.equal(result.msbp[0].strings[0].text, "Hi");
});

test("the browser workbench exposes BFLYT pane transforms for editing", async () => {
  const result = await inspectSwitchFile(makeBflyt(), "layout.bflyt");
  assert.equal(result.format, "BFLYT layout");
  assert.equal(result.metadata.panes[0].name, "Pane");
  assert.deepEqual(result.metadata.panes[0].scale, [1, 1]);
});

test("the browser workbench exposes decoded BFLYT txt1 strings", async () => {
  const result = await inspectSwitchFile(makeBflytText(), "message.bflyt");
  assert.equal(result.format, "BFLYT layout");
  assert.equal(result.metadata.panes[0].type, "txt1");
  assert.equal(result.metadata.panes[0].text, "Edit");
  assert.equal(result.metadata.panes[0].textByteLength, 8);
  assert.equal(result.metadata.panes[0].textBoxName, "Name");
  assert.deepEqual(result.metadata.panes[0].fontTopColor, [240, 230, 220, 255]);
  assert.deepEqual([
    result.metadata.panes[0].originX,
    result.metadata.panes[0].originY,
    result.metadata.panes[0].parentOriginX,
    result.metadata.panes[0].parentOriginY,
  ], [2, 0, 1, 1]);
});

test("the browser workbench exposes BFLAN keyframes for editing", async () => {
  const result = await inspectSwitchFile(makeBflan(), "animation.bflan");
  assert.equal(result.format, "BFLAN animation");
  assert.equal(result.animationInfo.entries[0].paneName, "Pane");
  assert.equal(result.animationInfo.entries[0].tags[0].tracks[0].keyframes[0].value, -5);
});

test("the browser workbench exposes BFFNT metrics and glyph-width tables", async () => {
  const result = await inspectSwitchFile(makeBffnt(), "font.bffnt");
  assert.equal(result.format, "BFFNT font · CTR");
  assert.equal(result.metadata.fontInfo.height, 16);
  assert.equal(result.metadata.characterWidths[0].glyphIndex, 65);
  assert.equal(result.metadata.characterMap[0].codePoint, 65);
});

test("the browser workbench identifies Good-Feel BSON version and byte order", async () => {
  setSwitchToolboxBsonRuntime({
    decode: () => JSON.stringify({ name: "Yoshi", count: 3 }),
    encode: () => new Uint8Array([1, 2, 3]),
  });
  const result = await inspectSwitchFile(makeBsonHeader(2), "object.bson");
  assert.equal(result.format, "Good-Feel BSON");
  assert.deepEqual(result.bson, { version: 2, byteOrder: "big-endian" });
  assert.deepEqual(JSON.parse(result.json), { name: "Yoshi", count: 3 });
});

test("the BSON editor passes validated JSON with source version and byte order to its writer", () => {
  let argumentsSeen;
  const { root, bytes } = rebuildBsonJson(
    '{"name":"Yoshi","count":3}',
    { version: 2, byteOrder: "big-endian" },
    { encode: (...args) => (argumentsSeen = args, new Uint8Array([4, 5])) },
  );
  assert.deepEqual(root, { name: "Yoshi", count: 3 });
  assert.deepEqual([...bytes], [4, 5]);
  assert.deepEqual(argumentsSeen, ['{"name":"Yoshi","count":3}', 2, "big-endian"]);
});

test("the BSON editor refuses values the Good-Feel JSON writer would change", () => {
  assert.throws(() => rebuildBsonJson('{"value":null}', { version: 3, byteOrder: "big-endian" }, { encode() {} }), /null values/i);
  assert.throws(() => rebuildBsonJson('{"value":2147483648}', { version: 3, byteOrder: "big-endian" }, { encode() {} }), /32-bit/i);
  assert.throws(() => rebuildBsonJson('[]', { version: 3, byteOrder: "big-endian" }, { encode() {} }), /root must be a JSON object/i);
});

test("unknown resources are identified as raw instead of mislabeled as supported", async () => {
  const result = await inspectSwitchFile(new Uint8Array([0x12, 0x34, 0x56]), "unknown.bin");
  assert.equal(result.format, "Raw / unsupported resource");
  assert.equal(result.metadata.size, 3);
  assert.equal(result.metadata.signature, "12 34 56");
});

test("known but truncated MSBT input reports a parser error", async () => {
  await assert.rejects(
    inspectSwitchFile(new TextEncoder().encode("MsgStdBn"), "broken.msbt"),
    /truncated header/i,
  );
});

test("GTX resources use the configured local texture converter", async () => {
  const progress = [];
  setSwitchToolboxGtxConverter(async (_bytes, _name, onProgress) => {
    onProgress("Decoding texture");
    return {
      images: [{ name: "texture.png", data: new Uint8Array([0x89, 0x50]), width: 1, height: 1 }],
      errors: [],
    };
  });
  const result = await inspectSwitchFile(new Uint8Array([1]), "texture.gtx", (message) => progress.push(message));
  assert.equal(result.format, "GTX / GFD texture");
  assert.equal(result.entries[0].name, "texture.png");
  assert.deepEqual(progress, ["Decoding texture"]);
});
