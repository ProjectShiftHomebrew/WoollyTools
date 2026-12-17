import test from "node:test";
import assert from "node:assert/strict";
import { extractBflim, replaceBflimTextureFromRgba } from "./bflim.js";

function makeWiiUBflim({
  formatId = 12,
  tileMode = 4,
  swizzle = 3,
  payload = new Uint8Array(64).fill(0x55),
  gap = 7,
} = {}) {
  const bytes = new Uint8Array(payload.length + gap + 40);
  bytes.set(payload);
  bytes.fill(0xa7, payload.length, payload.length + gap);
  const view = new DataView(bytes.buffer);
  const footer = bytes.length - 40;
  const write = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
  write(footer, "FLIM");
  view.setUint16(footer + 4, 0xfeff, false);
  view.setUint16(footer + 6, 20, false);
  view.setUint32(footer + 12, bytes.length, false);
  write(footer + 20, "imag");
  view.setUint32(footer + 24, 16, false);
  view.setUint16(footer + 28, 4, false);
  view.setUint16(footer + 30, 4, false);
  view.setUint16(footer + 32, 256, false);
  view.setUint8(footer + 34, formatId);
  view.setUint8(footer + 35, tileMode | (swizzle << 5));
  view.setUint32(bytes.length - 4, payload.length, false);
  return bytes;
}

function makeGtx({
  width = 4,
  height = 4,
  format = 0x31,
  tileMode = 4,
  swizzle = 3,
  image = new Uint8Array(32).fill(0xc3),
} = {}) {
  const headerSize = 32;
  const surfaceOffset = headerSize + 32;
  const imageBlockOffset = surfaceOffset + 156;
  const endBlockOffset = imageBlockOffset + 32 + image.length;
  const bytes = new Uint8Array(endBlockOffset + 32);
  const view = new DataView(bytes.buffer);
  const write = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
  write(0, "Gfx2");
  view.setUint32(4, headerSize, false);
  view.setUint32(8, 7, false);
  view.setUint32(12, 1, false);
  const block = (offset, type, size) => {
    write(offset, "BLK{");
    view.setUint32(offset + 4, 32, false);
    view.setUint32(offset + 8, 1, false);
    view.setUint32(offset + 16, type, false);
    view.setUint32(offset + 20, size, false);
  };
  block(headerSize, 0x0b, 156);
  const surface = surfaceOffset;
  [1, width, height, 1, 1, format, 0, 1, image.length, 0, 0, 0, tileMode,
    swizzle << 8, 256, 0].forEach((value, index) => view.setUint32(surface + index * 4, value, false));
  bytes.set([0, 1, 2, 3], surface + 132);
  block(imageBlockOffset, 0x0c, image.length);
  bytes.set(image, imageBlockOffset + 32);
  block(endBlockOffset, 1, 0);
  return bytes;
}

function imagePayloadFromGtx(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const legacyLayout = view.getUint32(8, false) === 6 && view.getUint32(12, false) === 0;
  const imageType = legacyLayout ? 0x0b : 0x0c;
  for (let offset = view.getUint32(4, false); offset < bytes.length;) {
    const headerSize = view.getUint32(offset + 4, false);
    const type = view.getUint32(offset + 16, false);
    const size = view.getUint32(offset + 20, false);
    const dataOffset = offset + headerSize;
    if (type === imageType) return bytes.slice(dataOffset, dataOffset + size);
    offset = dataOffset + size;
  }
  throw new Error("No image data block found.");
}

test("Wii U BC1 BFLIM replacement rebuilds payload and file sizes and reopens", () => {
  const original = makeWiiUBflim();
  const replacementGtx = makeGtx();
  const rgba = new Uint8Array(4 * 4 * 4).fill(128);
  const output = replaceBflimTextureFromRgba(original, rgba, replacementGtx);
  const opened = extractBflim(output);
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  const footer = output.length - 40;

  assert.equal(opened.metadata.width, 4);
  assert.equal(opened.metadata.height, 4);
  assert.equal(opened.metadata.formatId, 12);
  assert.equal(opened.metadata.tileMode, 4);
  assert.equal(opened.metadata.swizzle, 3 << 8);
  assert.equal(opened.metadata.imageDataSize, 32);
  assert.equal(view.getUint32(footer + 12, false), output.length);
  assert.equal(view.getUint32(output.length - 4, false), 32);
  assert.equal(output.length, original.length - 64 + 32);
  assert.deepEqual([...output.subarray(32, 39)], new Array(7).fill(0xa7));
  assert.deepEqual([...imagePayloadFromGtx(opened.gtx)], [...new Uint8Array(32).fill(0xc3)]);
});

test("Wii U BC1 sRGB BFLIM replacement preserves the sRGB format", () => {
  const original = makeWiiUBflim({ formatId: 21 });
  const replacementGtx = makeGtx({ format: 0x431 });
  const output = replaceBflimTextureFromRgba(original, new Uint8Array(64), replacementGtx);
  assert.equal(extractBflim(output).metadata.formatId, 21);
  assert.equal(extractBflim(output).metadata.formatName, "BC1 sRGB");
});

test("Wii U BFLIM replacement rejects unsupported formats and mismatched GTX settings", () => {
  const rgba = new Uint8Array(4 * 4 * 4);
  assert.throws(
    () => replaceBflimTextureFromRgba(makeWiiUBflim({ formatId: 13 }), rgba, makeGtx()),
    /only BC1 and BC1 sRGB can be re-encoded/,
  );
  assert.throws(
    () => replaceBflimTextureFromRgba(makeWiiUBflim(), rgba, makeGtx({ tileMode: 5 })),
    /must match the BFLIM dimensions, BC1 format, mip count, tile mode, and swizzle/,
  );
  assert.throws(
    () => replaceBflimTextureFromRgba(makeWiiUBflim(), new Uint8Array(4), makeGtx()),
    /exactly 4 × 4 RGBA pixels/,
  );
});
