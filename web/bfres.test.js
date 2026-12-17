import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { decodeDds } from "./dds.js";
import { makeBcDdsFromRgba } from "./gtx.js";
import { initSync, encode_bc } from "./pkg/woollytools_wasm.js";
import {
  extractBfres,
  findBfresTextureGtxEntry,
  getBfresPngEncodingSettings,
  readGtxTexturePayload,
  replaceBfresTexturePayload,
} from "./bfres.js";

initSync({ module: readFileSync(new URL("./pkg/woollytools_wasm_bg.wasm", import.meta.url)) });

const TEXTURE_NAME = "custom_test";
const SOURCE_IMAGE = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
const SOURCE_MIP = Uint8Array.from([9, 10, 11, 12, 13, 14, 15, 16]);
const SURFACE = [
  1, 4, 4, 1, 2, 0x31, 0, 1, 8, 0, 8, 0, 4, 0x30000, 4096, 8,
];

function writeBlock(bytes, view, cursor, type, payload) {
  bytes.set(new TextEncoder().encode("BLK{"), cursor);
  view.setUint32(cursor + 4, 32, false);
  view.setUint32(cursor + 8, 1, false);
  view.setUint32(cursor + 16, type, false);
  view.setUint32(cursor + 20, payload.length, false);
  bytes.set(payload, cursor + 32);
  return cursor + 32 + payload.length;
}

function makeGtx({ surface = SURFACE, image = SOURCE_IMAGE, mip = SOURCE_MIP } = {}) {
  const surfaceBytes = new Uint8Array(156);
  const surfaceView = new DataView(surfaceBytes.buffer);
  surface.forEach((value, index) => surfaceView.setUint32(index * 4, value, false));
  const size = 32 + 32 + 156 + 32 + image.length + 32 + mip.length + 32;
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("Gfx2"), 0);
  [32, 7, 1, 2, 1, 0, 0].forEach((value, index) =>
    view.setUint32(4 + index * 4, value, false),
  );
  let cursor = 32;
  cursor = writeBlock(bytes, view, cursor, 0x0b, surfaceBytes);
  cursor = writeBlock(bytes, view, cursor, 0x0c, image);
  cursor = writeBlock(bytes, view, cursor, 0x0d, mip);
  writeBlock(bytes, view, cursor, 1, new Uint8Array());
  return bytes;
}

function makeBfres({ surface = SURFACE, image = SOURCE_IMAGE, mip = SOURCE_MIP } = {}) {
  const groupStart = 0x80;
  const nodeStart = groupStart + 24;
  const dataStart = 0x100;
  const imageStart = dataStart + 0xc0;
  const mipStart = imageStart + image.length;
  const name = new TextEncoder().encode(`${TEXTURE_NAME}\0`);
  const nameStart = 0x300;
  const bytes = new Uint8Array(Math.max(nameStart + name.length, mipStart + mip.length));
  const view = new DataView(bytes.buffer);

  bytes.set(new TextEncoder().encode("FRES"), 0);
  view.setUint32(4, 0x03050003, false);
  view.setUint16(8, 0xfeff, false);
  view.setUint32(0x24, groupStart - 0x24, false);
  view.setUint32(groupStart + 4, 1, false);
  view.setUint32(nodeStart + 8, nameStart - (nodeStart + 8), false);
  view.setInt32(nodeStart + 12, dataStart - (nodeStart + 12), false);
  bytes.set(name, nameStart);

  bytes.set(new TextEncoder().encode("FTEX"), dataStart);
  surface.forEach((value, index) => view.setUint32(dataStart + 4 + index * 4, value, false));
  const imageField = 176;
  const mipmapField = 180;
  view.setInt32(dataStart + imageField, imageStart - (dataStart + imageField), false);
  view.setInt32(dataStart + mipmapField, mipStart - (dataStart + mipmapField), false);
  bytes.set(image, imageStart);
  bytes.set(mip, mipStart);
  return bytes;
}

test("replaces only the chosen BFRES texture image and mip payloads", () => {
  const original = makeBfres();
  const replacementImage = Uint8Array.from([21, 22, 23, 24, 25, 26, 27, 28]);
  const replacementMip = Uint8Array.from([31, 32, 33, 34, 35, 36, 37, 38]);
  const output = replaceBfresTexturePayload(
    original,
    TEXTURE_NAME,
    makeGtx({ image: replacementImage, mip: replacementMip }),
  );

  assert.deepEqual([...output.subarray(0x1c0, 0x1c8)], [...replacementImage]);
  assert.deepEqual([...output.subarray(0x1c8, 0x1d0)], [...replacementMip]);
  assert.deepEqual([...output.subarray(0, 0x1c0)], [...original.subarray(0, 0x1c0)]);
  assert.deepEqual([...output.subarray(0x1d0)], [...original.subarray(0x1d0)]);
  const reopened = extractBfres(output);
  const texture = findBfresTextureGtxEntry(reopened, TEXTURE_NAME);
  const reopenedPayload = readGtxTexturePayload(texture.data);
  assert.deepEqual(reopenedPayload.image, replacementImage);
  assert.deepEqual(reopenedPayload.mipmaps, replacementMip);
});

test("BFRES inspection exposes texture names for browser replacement", () => {
  const parsed = extractBfres(makeBfres());
  assert.deepEqual(parsed.textureNames, [TEXTURE_NAME]);
});

test("BFRES extracted GTX maps to the selected texture name and refuses ambiguous matches", () => {
  const first = { name: "Texture/First.gtx", data: Uint8Array.of(0x47, 0x66, 0x78, 0x32) };
  const second = { name: "Texture/Second.gtx", data: Uint8Array.of(0x47, 0x66, 0x78, 0x32) };
  const parsed = { textureNames: ["First", "Second"], entries: [first, second] };
  assert.equal(findBfresTextureGtxEntry(parsed, "Second"), second);
  const renamed = { textureNames: ["A", "B"], entries: [
    { name: "Texture/renamed_a.gtx", data: first.data },
    { name: "Texture/renamed_b.gtx", data: second.data },
  ] };
  assert.equal(findBfresTextureGtxEntry(renamed, "B"), renamed.entries[1]);
  assert.throws(() => findBfresTextureGtxEntry({ ...renamed, entries: renamed.entries.slice(0, 1) }, "B"), /safely match/i);
});

test("rejects texture replacements with incompatible surface metadata", () => {
  const wrongSurface = [...SURFACE];
  wrongSurface[5] = 0x33;
  assert.throws(
    () => replaceBfresTexturePayload(makeBfres(), TEXTURE_NAME, makeGtx({ surface: wrongSurface })),
    /surface field 5/,
  );
});

test("rejects replacement payloads that would change BFRES pointer sizes", () => {
  assert.throws(
    () => replaceBfresTexturePayload(makeBfres(), TEXTURE_NAME, makeGtx({ image: new Uint8Array(7) })),
    /data size does not match/,
  );
});

test("BFRES PNG settings validate dimensions, formats, signedness, and GX2 layout", () => {
  const formats = [
    [0x31, "BC1", false],
    [0x431, "BC1", true],
    [0x32, "BC2", false],
    [0x432, "BC2", true],
    [0x33, "BC3", false],
    [0x433, "BC3", true],
    [0x34, "BC4", false],
    [0x35, "BC5", false],
  ];
  for (const [formatId, kind, srgb] of formats) {
    const surface = [...SURFACE];
    surface[5] = formatId;
    surface[12] = 4;
    surface[13] = 0x30100;
    const settings = getBfresPngEncodingSettings(makeGtx({ surface }));
    assert.deepEqual(
      [settings.kind, settings.srgb, settings.width, settings.height, settings.mipCount,
        settings.tileMode, settings.swizzle],
      [kind, srgb, 4, 4, 2, 4, 1],
    );
  }

  const signed = [...SURFACE];
  signed[5] = 0x234;
  assert.throws(
    () => getBfresPngEncodingSettings(makeGtx({ surface: signed })),
    /signed BC4\/BC5.*not supported/i,
  );
  const signedBc5 = [...SURFACE];
  signedBc5[5] = 0x235;
  assert.throws(
    () => getBfresPngEncodingSettings(makeGtx({ surface: signedBc5 })),
    /signed BC4\/BC5.*not supported/i,
  );
  const unsupportedSrgb = [...SURFACE];
  unsupportedSrgb[5] = 0x434;
  assert.throws(
    () => getBfresPngEncodingSettings(makeGtx({ surface: unsupportedSrgb })),
    /GX2 format.*not supported/i,
  );
  const arrayTexture = [...SURFACE];
  arrayTexture[0] = 2;
  assert.throws(
    () => getBfresPngEncodingSettings(makeGtx({ surface: arrayTexture })),
    /only non-array 2D/i,
  );
  const badTileMode = [...SURFACE];
  badTileMode[12] = 17;
  assert.throws(
    () => getBfresPngEncodingSettings(makeGtx({ surface: badTileMode })),
    /tile mode/i,
  );
  const badDimensions = [...SURFACE];
  badDimensions[1] = 0;
  assert.throws(
    () => getBfresPngEncodingSettings(makeGtx({ surface: badDimensions })),
    /dimensions are invalid/i,
  );
  const badMipCount = [...SURFACE];
  badMipCount[4] = 4;
  assert.throws(
    () => getBfresPngEncodingSettings(makeGtx({ surface: badMipCount })),
    /unsupported mip count/i,
  );
  const badPayload = [...SURFACE];
  badPayload[8] = 9;
  assert.throws(
    () => getBfresPngEncodingSettings(makeGtx({ surface: badPayload })),
    /payload sizes do not match/i,
  );
});

test("BC2–BC5 PNG payloads reopen from BFRES and decode within format tolerance", () => {
  const formats = [
    ["BC2", 0x32, false, 16],
    ["BC2", 0x432, true, 16],
    ["BC3", 0x33, false, 16],
    ["BC3", 0x433, true, 16],
    ["BC4", 0x34, false, 8],
    ["BC5", 0x35, false, 16],
  ];
  const width = 8;
  const height = 8;
  const mipCount = 2;
  const rgba = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    rgba.set([100, 120, 200, 160], pixel * 4);
  }

  for (const [kind, formatId, srgb, bytesPerBlock] of formats) {
    const dds = makeBcDdsFromRgba(
      rgba,
      width,
      height,
      mipCount,
      kind,
      (encoderKind, pixels, mipWidth, mipHeight) =>
        encode_bc(encoderKind, pixels, mipWidth, mipHeight),
    );
    const ddsHeaderSize = kind === "BC4" || kind === "BC5" ? 148 : 128;
    const baseSize = Math.ceil(width / 4) * Math.ceil(height / 4) * bytesPerBlock;
    const mipSize = bytesPerBlock;
    const image = dds.slice(ddsHeaderSize, ddsHeaderSize + baseSize);
    const mip = dds.slice(ddsHeaderSize + baseSize, ddsHeaderSize + baseSize + mipSize);
    const surface = [...SURFACE];
    surface[1] = width;
    surface[2] = height;
    surface[4] = mipCount;
    surface[5] = formatId;
    surface[8] = image.length;
    surface[10] = mip.length;
    surface[12] = 4;
    surface[13] = 0x30100;

    const output = replaceBfresTexturePayload(
      makeBfres({
        surface,
        image: new Uint8Array(image.length),
        mip: new Uint8Array(mip.length),
      }),
      TEXTURE_NAME,
      makeGtx({ surface, image, mip }),
    );
    const reopened = extractBfres(output);
    const reopenedGtx = findBfresTextureGtxEntry(reopened, TEXTURE_NAME);
    const reopenedPayload = readGtxTexturePayload(reopenedGtx.data);
    assert.deepEqual(reopenedPayload.image, image);
    assert.deepEqual(reopenedPayload.mipmaps, mip);

    const reopenedDds = dds.slice();
    reopenedDds.set(reopenedPayload.image, ddsHeaderSize);
    reopenedDds.set(reopenedPayload.mipmaps, ddsHeaderSize + baseSize);
    const decoded = decodeDds(reopenedDds);
    const pixel = [...decoded.rgba.subarray(0, 4)];
    if (kind === "BC4") {
      assert.ok(Math.abs(pixel[0] - 100) <= 12, `${kind} red ${pixel[0]} is outside tolerance`);
    } else if (kind === "BC5") {
      assert.ok(Math.abs(pixel[0] - 100) <= 12, `${kind} red ${pixel[0]} is outside tolerance`);
      assert.ok(Math.abs(pixel[1] - 120) <= 12, `${kind} green ${pixel[1]} is outside tolerance`);
    } else {
      assert.ok(Math.abs(pixel[0] - 100) <= 20, `${kind} red ${pixel[0]} is outside tolerance`);
      assert.ok(Math.abs(pixel[1] - 120) <= 20, `${kind} green ${pixel[1]} is outside tolerance`);
      assert.ok(Math.abs(pixel[2] - 200) <= 20, `${kind} blue ${pixel[2]} is outside tolerance`);
      assert.ok(Math.abs(pixel[3] - 160) <= (kind === "BC2" ? 9 : 24),
        `${kind} alpha ${pixel[3]} is outside tolerance`);
    }
    assert.equal(decoded.width, width);
    assert.equal(decoded.height, height);
    assert.equal(getBfresPngEncodingSettings(reopenedGtx.data).srgb, srgb);
  }
});
