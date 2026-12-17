import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";

import {
  decodeBffntSheets,
  encodeBffntEdits,
  extractBffnt,
  updateBffntCharacterMapInspector,
  updateBffntInspector,
} from "./bffnt.js";

function makeBffnt(littleEndian = true) {
  const bytes = new Uint8Array(164);
  const view = new DataView(bytes.buffer);
  const u16 = (offset, value) => view.setUint16(offset, value, littleEndian);
  const u32 = (offset, value) => view.setUint32(offset, value, littleEndian);
  bytes.set(new TextEncoder().encode("FFNT"));
  view.setUint16(4, littleEndian ? 0xfffe : 0xfeff, false);
  u16(6, 32);
  u32(8, 0x04000000);
  u32(12, bytes.length);
  u16(16, 3);

  bytes.set(new TextEncoder().encode("FINF"), 32);
  u32(36, 32);
  bytes[40] = 1;
  bytes[41] = 16;
  bytes[42] = 8;
  bytes[43] = 12;
  u16(44, 18);
  u16(46, 65);
  view.setInt8(48, -1);
  bytes[49] = 7;
  bytes[50] = 8;
  bytes[51] = 1;
  u32(52, 72);
  u32(56, 108);
  u32(60, 128);

  bytes.set(new TextEncoder().encode("TGLP"), 64);
  u32(68, 36);
  bytes[72] = 8;
  bytes[73] = 8;
  bytes[74] = 1;
  bytes[75] = 8;
  u32(76, 4);
  u16(80, 7);
  u16(82, 0);
  u16(84, 1);
  u16(86, 1);
  u16(88, 8);
  u16(90, 8);
  u32(92, 160);

  bytes.set(new TextEncoder().encode("CWDH"), 100);
  u32(104, 19);
  u16(108, 65);
  u16(110, 65);
  u32(112, 0);
  view.setInt8(116, -2);
  bytes[117] = 6;
  bytes[118] = 7;
  bytes.set(new TextEncoder().encode("CMAP"), 120);
  u16(128, 65);
  u16(130, 65);
  u16(132, 1);
  u32(136, 0);
  view.setInt16(140, 3, littleEndian);
  bytes.set([0x11, 0x22, 0x33, 0x44], 160);
  return bytes;
}

function makeCafeBitmapFontSheet(formatCode, width, height, pixels) {
  const bytes = new Uint8Array(160 + pixels.length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FFNT"));
  view.setUint16(4, 0xfeff, false);
  view.setUint16(6, 32, false);
  view.setUint32(8, 0x04000000, false);
  view.setUint32(12, bytes.length, false);
  view.setUint16(16, 1, false);
  bytes.set(new TextEncoder().encode("FINF"), 32);
  view.setUint32(36, 32, false);
  view.setUint8(41, 8);
  view.setUint16(44, 8, false);
  view.setUint16(46, 0, false);
  view.setUint32(52, 72, false);
  bytes.set(new TextEncoder().encode("TGLP"), 64);
  view.setUint32(68, 36, false);
  view.setUint8(72, 1);
  view.setUint8(73, 1);
  view.setUint8(74, 1);
  view.setUint32(76, pixels.length, false);
  view.setUint16(84, 1, false);
  view.setUint16(86, 1, false);
  view.setUint16(88, width, false);
  view.setUint16(90, height, false);
  view.setUint32(92, 160, false);
  view.setUint16(82, formatCode, false);
  bytes.set(pixels, 160);
  return bytes;
}

function readStoredPngRgba(png) {
  const chunks = [];
  let width = 0;
  let height = 0;
  for (let offset = 8; offset < png.length;) {
    const view = new DataView(png.buffer, png.byteOffset + offset, 8);
    const length = view.getUint32(0, false);
    const type = new TextDecoder().decode(png.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    if (type === "IHDR") {
      const header = new DataView(png.buffer, png.byteOffset + dataStart, length);
      width = header.getUint32(0, false);
      height = header.getUint32(4, false);
    } else if (type === "IDAT") {
      chunks.push(png.subarray(dataStart, dataStart + length));
    }
    offset = dataStart + length + 4;
  }
  const compressed = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    compressed.set(chunk, offset);
    offset += chunk.length;
  }
  const scanlines = inflateSync(compressed);
  const rowSize = width * 4;
  const rgba = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    assert.equal(scanlines[row * (rowSize + 1)], 0, "expected unfiltered PNG rows");
    rgba.set(scanlines.subarray(row * (rowSize + 1) + 1, (row + 1) * (rowSize + 1)), row * rowSize);
  }
  return { width, height, rgba };
}

test("Wii U BFFNT linear luminance sheet converts to pixel-accurate offline PNG", async () => {
  const parsed = await decodeBffntSheets(
    makeCafeBitmapFontSheet(7, 2, 2, Uint8Array.of(10, 80, 160, 240)),
  );
  assert.equal(parsed.warnings.length, 0);
  assert.equal(parsed.images.length, 1);
  assert.equal(parsed.images[0].name, "sheet_0.png");
  const png = readStoredPngRgba(parsed.images[0].data);
  assert.deepEqual([png.width, png.height], [2, 2]);
  assert.deepEqual([...png.rgba], [
    160, 160, 160, 255, 240, 240, 240, 255,
    10, 10, 10, 255, 80, 80, 80, 255,
  ]);
});

test("unsupported BFFNT sheet formats stay raw and report the missing decoder", async () => {
  const bytes = makeCafeBitmapFontSheet(99, 2, 2, Uint8Array.of(1, 2, 3, 4));
  const extracted = extractBffnt(bytes);
  const decoded = await decodeBffntSheets(bytes, extracted);
  assert.equal(decoded.images.length, 0);
  assert.match(decoded.warnings[0], /format 99.*not decoded/i);
  assert.equal(extracted.entries.find((entry) => entry.name === "sheet_0.bin").data.length, 4);
});

for (const littleEndian of [true, false]) {
  test(`BFFNT metrics and glyph widths rebuild in ${littleEndian ? "little" : "big"}-endian`, () => {
    const original = makeBffnt(littleEndian);
    const parsed = extractBffnt(original);
    const edits = {
      fontInfo: { ...parsed.metadata.fontInfo, height: 20, lineFeed: 22, defaultLeft: -3 },
      characterWidths: parsed.metadata.characterWidths.map(({ glyphIndex, left, glyphWidth, characterWidth }) => ({
        glyphIndex,
        left: left + 1,
        glyphWidth: glyphWidth + 2,
        characterWidth: characterWidth + 3,
      })),
    };
    const rebuilt = encodeBffntEdits(original, edits);
    const result = extractBffnt(rebuilt);
    assert.equal(result.metadata.fontInfo.height, 20);
    assert.equal(result.metadata.fontInfo.lineFeed, 22);
    assert.equal(result.metadata.fontInfo.defaultLeft, -3);
    assert.deepEqual(result.metadata.characterWidths.map(({ glyphIndex, left, glyphWidth, characterWidth }) => ({
      glyphIndex,
      left,
      glyphWidth,
      characterWidth,
    })), [{ glyphIndex: 65, left: -1, glyphWidth: 8, characterWidth: 10 }]);
    assert.deepEqual(rebuilt.slice(119), original.slice(119));
    assert.deepEqual(original, makeBffnt(littleEndian));
  });
}

test("BFFNT edits reject changed indexes, font encodings, and out-of-range metrics", () => {
  const original = makeBffnt();
  const parsed = extractBffnt(original);
  const base = {
    fontInfo: { ...parsed.metadata.fontInfo },
    characterWidths: parsed.metadata.characterWidths.map(({ glyphIndex, left, glyphWidth, characterWidth }) => ({
      glyphIndex,
      left,
      glyphWidth,
      characterWidth,
    })),
  };
  const changedIndex = structuredClone(base);
  changedIndex.characterWidths[0].glyphIndex += 1;
  assert.throws(() => encodeBffntEdits(original, changedIndex), /identity and fields/);
  const changedEncoding = structuredClone(base);
  changedEncoding.fontInfo.characterEncoding += 1;
  assert.throws(() => encodeBffntEdits(original, changedEncoding), /cannot be changed/);
  const outOfRange = structuredClone(base);
  outOfRange.characterWidths[0].left = -129;
  assert.throws(() => encodeBffntEdits(original, outOfRange), /signed 8-bit/);
});

test("BFFNT direct inspector applies font metrics and a glyph row atomically", () => {
  const parsed = extractBffnt(makeBffnt());
  const edits = {
    fontInfo: { ...parsed.metadata.fontInfo },
    characterWidths: parsed.metadata.characterWidths.map(({ glyphIndex, left, glyphWidth, characterWidth }) => ({
      glyphIndex, left, glyphWidth, characterWidth,
    })),
  };
  const updated = updateBffntInspector(edits, 0, {
    height: 20, width: 12, ascent: 16, lineFeed: 22, alterCharacterIndex: 65,
    defaultLeft: -3, defaultGlyphWidth: 9, defaultCharacterWidth: 11,
    left: -1, glyphWidth: 8, characterWidth: 10,
  });
  assert.equal(updated.fontInfo.height, 20);
  assert.deepEqual(updated.row, { glyphIndex: 65, left: -1, glyphWidth: 8, characterWidth: 10 });
  const before = structuredClone(edits);
  assert.throws(() => updateBffntInspector(edits, 0, {
    height: 300, width: 12, ascent: 16, lineFeed: 22, alterCharacterIndex: 65,
    defaultLeft: -3, defaultGlyphWidth: 9, defaultCharacterWidth: 11,
    left: 0, glyphWidth: 8, characterWidth: 10,
  }), /Font height/);
  assert.deepEqual(edits, before);
});

test("BFFNT character-map inspector edits direct and sequential mappings safely", () => {
  const parsed = extractBffnt(makeBffnt());
  const edits = {
    characterMap: parsed.metadata.characterMap.map(({ codePoint, glyphIndex }) => ({ codePoint, glyphIndex })),
  };
  assert.equal(updateBffntCharacterMapInspector(edits, 0, 9, parsed.metadata.characterMap), 1);
  assert.equal(edits.characterMap[0].glyphIndex, 9);
  const sourceMap = [
    { codePoint: 65, glyphIndex: 3, mappingType: 0, mappingOffset: 12 },
    { codePoint: 66, glyphIndex: 4, mappingType: 0, mappingOffset: 12 },
  ];
  const sequential = { characterMap: sourceMap.map(({ codePoint, glyphIndex }) => ({ codePoint, glyphIndex })) };
  assert.equal(updateBffntCharacterMapInspector(sequential, 1, 8, sourceMap), 2);
  assert.deepEqual(sequential.characterMap.map(({ glyphIndex }) => glyphIndex), [7, 8]);
  assert.throws(() => updateBffntCharacterMapInspector(sequential, 0, 0xffff, sourceMap), /exceed glyph indexes/i);
  assert.deepEqual(sequential.characterMap.map(({ glyphIndex }) => glyphIndex), [7, 8]);
});

test("BFFNT explicit character maps can change glyph indexes without changing code points", () => {
  const original = makeBffnt();
  const parsed = extractBffnt(original);
  assert.deepEqual(parsed.metadata.characterMap.map(({ codePoint, glyphIndex }) => ({ codePoint, glyphIndex })), [
    { codePoint: 65, glyphIndex: 3 },
  ]);
  const edits = {
    fontInfo: { ...parsed.metadata.fontInfo },
    characterWidths: parsed.metadata.characterWidths.map(({ glyphIndex, left, glyphWidth, characterWidth }) => ({
      glyphIndex,
      left,
      glyphWidth,
      characterWidth,
    })),
    characterMap: [{ codePoint: 65, glyphIndex: 9 }],
  };
  const rebuilt = encodeBffntEdits(original, edits);
  assert.equal(extractBffnt(rebuilt).metadata.characterMap[0].glyphIndex, 9);
  assert.deepEqual(rebuilt.slice(0, 140), original.slice(0, 140));
  assert.deepEqual(rebuilt.slice(142), original.slice(142));
});

test("BFFNT sequential character maps only accept uniform glyph-range shifts", () => {
  const original = makeBffnt();
  const view = new DataView(original.buffer);
  view.setUint16(132, 0, true);
  view.setUint16(130, 66, true);
  view.setUint16(140, 4, true);
  const parsed = extractBffnt(original);
  const edits = {
    fontInfo: { ...parsed.metadata.fontInfo },
    characterWidths: parsed.metadata.characterWidths.map(({ glyphIndex, left, glyphWidth, characterWidth }) => ({
      glyphIndex,
      left,
      glyphWidth,
      characterWidth,
    })),
    characterMap: [
      { codePoint: 65, glyphIndex: 6 },
      { codePoint: 66, glyphIndex: 7 },
    ],
  };
  const rebuilt = encodeBffntEdits(original, edits);
  const result = extractBffnt(rebuilt).metadata.characterMap;
  assert.deepEqual(result.map(({ codePoint, glyphIndex }) => ({ codePoint, glyphIndex })), [
    { codePoint: 65, glyphIndex: 6 },
    { codePoint: 66, glyphIndex: 7 },
  ]);
  edits.characterMap[1].glyphIndex = 8;
  assert.throws(() => encodeBffntEdits(original, edits), /uniformly/);
});

test("BFFNT scan-table mappings can change glyph indexes while preserving code points", () => {
  const original = makeBffnt();
  const view = new DataView(original.buffer);
  view.setUint16(132, 2, true);
  view.setUint16(140, 1, true);
  view.setUint16(142, 65, true);
  view.setInt16(144, 3, true);
  const parsed = extractBffnt(original);
  const edits = {
    fontInfo: { ...parsed.metadata.fontInfo },
    characterWidths: parsed.metadata.characterWidths.map(({ glyphIndex, left, glyphWidth, characterWidth }) => ({
      glyphIndex,
      left,
      glyphWidth,
      characterWidth,
    })),
    characterMap: [{ codePoint: 65, glyphIndex: 11 }],
  };
  const rebuilt = encodeBffntEdits(original, edits);
  assert.deepEqual(
    extractBffnt(rebuilt).metadata.characterMap.map(({ codePoint, glyphIndex }) => ({ codePoint, glyphIndex })),
    [{ codePoint: 65, glyphIndex: 11 }],
  );
  assert.deepEqual(rebuilt.slice(0, 144), original.slice(0, 144));
  assert.deepEqual(rebuilt.slice(146), original.slice(146));
});

for (const mappingType of [1, 2]) {
  test(`BFFNT map type ${mappingType} can fill a missing glyph slot`, () => {
    const original = makeBffnt();
    const view = new DataView(original.buffer);
    view.setUint16(132, mappingType, true);
    if (mappingType === 1) {
      view.setInt16(140, -1, true);
    } else {
      view.setUint16(140, 1, true);
      view.setUint16(142, 65, true);
      view.setInt16(144, -1, true);
    }
    const parsed = extractBffnt(original);
    assert.equal(parsed.metadata.characterMap[0].glyphIndex, -1);
    const edits = {
      fontInfo: { ...parsed.metadata.fontInfo },
      characterWidths: parsed.metadata.characterWidths.map(({ glyphIndex, left, glyphWidth, characterWidth }) => ({
        glyphIndex,
        left,
        glyphWidth,
        characterWidth,
      })),
      characterMap: [{ codePoint: 65, glyphIndex: 13 }],
    };
    const rebuilt = encodeBffntEdits(original, edits);
    assert.equal(extractBffnt(rebuilt).metadata.characterMap[0].glyphIndex, 13);
  });
}
