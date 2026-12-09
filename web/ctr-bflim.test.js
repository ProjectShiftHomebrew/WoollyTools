import test from "node:test";
import assert from "node:assert/strict";
import { decodeCtrBflim } from "./ctr-bflim.js";

const ascii = (bytes, offset, value) => bytes.set(new TextEncoder().encode(value), offset);

function makeBflim(width, height, formatId, payload, flags = 8) {
  const bytes = new Uint8Array(payload.length + 40);
  bytes.set(payload, 0);
  const view = new DataView(bytes.buffer);
  const header = payload.length;
  ascii(bytes, header, "FLIM");
  view.setUint16(header + 4, 0xfeff, true);
  view.setUint16(header + 6, 20, true);
  view.setUint32(header + 8, 0x01020728, true);
  view.setUint32(header + 12, bytes.length, true);
  view.setUint16(header + 16, 1, true);
  view.setUint16(header + 18, 0, true);

  const image = header + 20;
  ascii(bytes, image, "imag");
  view.setUint32(image + 4, 16, true);
  view.setUint16(image + 8, width, true);
  view.setUint16(image + 10, height, true);
  view.setUint16(image + 12, 128, true);
  view.setUint8(image + 14, formatId);
  view.setUint8(image + 15, flags);
  view.setUint32(bytes.length - 4, payload.length, true);
  return bytes;
}

test("decodes little-endian 3DS BFLIM LA4 pixels from tiled payload", () => {
  const file = makeBflim(8, 8, 2, new Uint8Array(64).fill(0xa3));
  const decoded = decodeCtrBflim(file);
  assert.equal(decoded.metadata.format, "LA4");
  assert.deepEqual([...decoded.rgba.subarray(0, 4)], [170, 170, 170, 51]);
  assert.equal(decoded.rgba.length, 8 * 8 * 4);
});

test("decodes RGB565 textures with power-of-two storage padding", () => {
  const data = new Uint8Array(16 * 8 * 2);
  for (let i = 0; i < data.length; i += 2) data[i] = 0x1f;
  const decoded = decodeCtrBflim(makeBflim(12, 8, 5, data));
  assert.equal(decoded.metadata.storageWidth, 16);
  assert.equal(decoded.width, 12);
  assert.deepEqual([...decoded.rgba.subarray(0, 4)], [255, 0, 0, 255]);
  assert.equal(decoded.rgba.length, 12 * 8 * 4);
});

test("keeps PICA tile rows in displayed top-to-bottom order", () => {
  const payload = new Uint8Array(8 * 16);
  payload.fill(0x20, 0, 64);
  payload.fill(0xd0, 64);
  const decoded = decodeCtrBflim(makeBflim(8, 16, 0, payload));
  assert.deepEqual([...decoded.rgba.subarray(0, 4)], [0x20, 0x20, 0x20, 255]);
  assert.deepEqual([...decoded.rgba.subarray((8 * 8) * 4, (8 * 8) * 4 + 4)], [0xd0, 0xd0, 0xd0, 255]);
});

test("decodes ETC1 blocks and ETC1A4 alpha blocks", () => {
  const etc1 = decodeCtrBflim(makeBflim(8, 8, 10, new Uint8Array(32)));
  assert.deepEqual([...etc1.rgba.subarray(0, 4)], [2, 2, 2, 255]);
  const etc1a4 = decodeCtrBflim(makeBflim(8, 8, 11, new Uint8Array(64)));
  assert.deepEqual([...etc1a4.rgba.subarray(0, 4)], [2, 2, 2, 0]);
});

test("rejects unsupported 3DS BFLIM formats and wrong byte order", () => {
  const unsupported = makeBflim(32, 32, 13, new Uint8Array(512));
  assert.throws(() => decodeCtrBflim(unsupported), /format 13 is not supported/);
  const wrongEndian = makeBflim(8, 8, 2, new Uint8Array(64));
  new DataView(wrongEndian.buffer).setUint16(wrongEndian.length - 0x28 + 4, 0xfeff, false);
  assert.throws(() => decodeCtrBflim(wrongEndian), /little-endian Nintendo 3DS/);
});
