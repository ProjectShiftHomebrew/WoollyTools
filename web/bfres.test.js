import assert from "node:assert/strict";
import test from "node:test";
import { extractBfres, findBfresTextureGtxEntry, replaceBfresTexturePayload } from "./bfres.js";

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

function makeBfres() {
  const groupStart = 0x80;
  const nodeStart = groupStart + 24;
  const dataStart = 0x100;
  const imageStart = dataStart + 0xc0;
  const mipStart = imageStart + SOURCE_IMAGE.length;
  const name = new TextEncoder().encode(`${TEXTURE_NAME}\0`);
  const nameStart = 0x300;
  const bytes = new Uint8Array(nameStart + name.length);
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
  SURFACE.forEach((value, index) => view.setUint32(dataStart + 4 + index * 4, value, false));
  const imageField = 176;
  const mipmapField = 180;
  view.setInt32(dataStart + imageField, imageStart - (dataStart + imageField), false);
  view.setInt32(dataStart + mipmapField, mipStart - (dataStart + mipmapField), false);
  bytes.set(SOURCE_IMAGE, imageStart);
  bytes.set(SOURCE_MIP, mipStart);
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
