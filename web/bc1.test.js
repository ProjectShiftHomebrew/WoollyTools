import assert from "node:assert/strict";
import test from "node:test";
import { encodeBc1Dds } from "./bc1.js";
import { decodeDds } from "./dds.js";

function solidPixels(width, height, color) {
  const pixels = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < pixels.length; offset += 4) {
    pixels.set(color, offset);
  }
  return pixels;
}

test("encodes BC1 DDS pixels and decodes them back to the expected color", () => {
  const dds = encodeBc1Dds(4, 4, solidPixels(4, 4, [240, 24, 16, 255]), 1);
  const decoded = decodeDds(dds);
  assert.equal(decoded.width, 4);
  assert.equal(decoded.height, 4);
  for (let offset = 0; offset < decoded.rgba.length; offset += 4) {
    assert.ok(decoded.rgba[offset] > 190);
    assert.ok(decoded.rgba[offset + 1] < 80);
    assert.ok(decoded.rgba[offset + 2] < 80);
    assert.equal(decoded.rgba[offset + 3], 255);
  }
});

test("writes the requested complete mip chain into DDS", () => {
  const dds = encodeBc1Dds(8, 8, solidPixels(8, 8, [0, 180, 40, 255]), 4);
  const view = new DataView(dds.buffer, dds.byteOffset, dds.byteLength);
  assert.equal(view.getUint32(28, true), 4);
  assert.equal(dds.length, 128 + 32 + 8 + 8 + 8);
  assert.deepEqual([...dds.subarray(84, 88)], [0x44, 0x58, 0x54, 0x31]);
});

test("rejects invalid pixel buffers and excessive mip counts", () => {
  assert.throws(() => encodeBc1Dds(4, 4, new Uint8Array(4), 1), /dimensions or RGBA/);
  assert.throws(() => encodeBc1Dds(4, 4, solidPixels(4, 4, [0, 0, 0, 255]), 4), /Mip count/);
});
