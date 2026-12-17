import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeCtrBflim,
  replaceCtrBflimTextureFromRgba,
  setCtrEtc1TextureDecoder,
  setCtrUncompressedTextureDecoder,
} from "./ctr-bflim.js";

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

test("pads small uncompressed images to one complete PICA tile", () => {
  const decoded = decodeCtrBflim(makeBflim(4, 4, 2, new Uint8Array(64).fill(0xa3)));
  assert.equal(decoded.metadata.storageWidth, 8);
  assert.equal(decoded.metadata.storageHeight, 8);
  assert.deepEqual([...decoded.rgba.subarray(0, 4)], [170, 170, 170, 51]);
  assert.equal(decoded.rgba.length, 4 * 4 * 4);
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

test("pads small ETC1 images to one complete PICA tile", () => {
  const decoded = decodeCtrBflim(makeBflim(4, 4, 10, new Uint8Array(32)));
  assert.equal(decoded.metadata.storageWidth, 8);
  assert.equal(decoded.metadata.storageHeight, 8);
  assert.equal(decoded.rgba.length, 4 * 4 * 4);
  assert.deepEqual([...decoded.rgba.subarray(0, 4)], [2, 2, 2, 255]);
});

test("uses the initialized WebAssembly ETC1 texture decoder", () => {
  let calls = 0;
  setCtrEtc1TextureDecoder((bytes, width, height, storageWidth, storageHeight, hasAlpha) => {
    calls += 1;
    assert.equal(bytes.length, 32);
    assert.deepEqual([width, height, storageWidth, storageHeight, hasAlpha], [8, 8, 8, 8, false]);
    return new Uint8Array(8 * 8 * 4).fill(19);
  });
  try {
    const decoded = decodeCtrBflim(makeBflim(8, 8, 10, new Uint8Array(32)));
    assert.equal(calls, 1);
    assert.deepEqual([...decoded.rgba.subarray(0, 4)], [19, 19, 19, 19]);
  } finally {
    setCtrEtc1TextureDecoder(null);
  }
});

test("uses the initialized WebAssembly uncompressed 3DS texture decoder", () => {
  let calls = 0;
  setCtrUncompressedTextureDecoder((bytes, width, height, storageWidth, storageHeight, formatId) => {
    calls += 1;
    assert.equal(bytes.length, 64);
    assert.deepEqual([width, height, storageWidth, storageHeight, formatId], [8, 8, 8, 8, 2]);
    return new Uint8Array(8 * 8 * 4).fill(23);
  });
  try {
    const decoded = decodeCtrBflim(makeBflim(8, 8, 2, new Uint8Array(64)));
    assert.equal(calls, 1);
    assert.deepEqual([...decoded.rgba.subarray(0, 4)], [23, 23, 23, 23]);
  } finally {
    setCtrUncompressedTextureDecoder(null);
  }
});

test("rejects unsupported 3DS BFLIM formats and wrong byte order", () => {
  const unsupported = makeBflim(32, 32, 13, new Uint8Array(512));
  assert.throws(() => decodeCtrBflim(unsupported), /format 13 is not supported/);
  const wrongEndian = makeBflim(8, 8, 2, new Uint8Array(64));
  new DataView(wrongEndian.buffer).setUint16(wrongEndian.length - 0x28 + 4, 0xfeff, false);
  assert.throws(() => decodeCtrBflim(wrongEndian), /little-endian Nintendo 3DS/);
});

test("3DS BFLIM RGBA8 PNG replacement changes stored bytes and reopens pixel-exactly", () => {
  const original = makeBflim(8, 8, 9, new Uint8Array(8 * 8 * 4));
  const before = new Uint8Array(original);
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let pixel = 0; pixel < 64; pixel += 1) {
    rgba.set([pixel * 3, 255 - pixel * 2, pixel * 4, (pixel * 17) & 0xff], pixel * 4);
  }
  const rebuilt = replaceCtrBflimTextureFromRgba(original, rgba);
  assert.notDeepEqual([...rebuilt.subarray(0, 8 * 8 * 4)], [...before.subarray(0, 8 * 8 * 4)]);
  assert.deepEqual([...decodeCtrBflim(rebuilt).rgba], [...rgba]);
  assert.deepEqual([...rebuilt.subarray(8 * 8 * 4)], [...before.subarray(8 * 8 * 4)]);
  assert.deepEqual([...original], [...before]);
});

test("3DS BFLIM PNG replacement round-trips supported uncompressed PICA formats", () => {
  const formats = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 18, 19];
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let pixel = 0; pixel < 64; pixel += 1) {
    rgba.set([(pixel * 29) & 0xff, (pixel * 47) & 0xff, (pixel * 71) & 0xff, (pixel * 13) & 0xff], pixel * 4);
  }
  for (const formatId of formats) {
    const bitsPerPixel = formatId === 18 || formatId === 19 ? 4 :
      [0, 1, 2].includes(formatId) ? 8 :
        [3, 4, 5, 7, 8].includes(formatId) ? 16 : 32;
    const source = makeBflim(8, 8, formatId, new Uint8Array(64 * bitsPerPixel / 8));
    const rebuilt = replaceCtrBflimTextureFromRgba(source, rgba);
    assert.notDeepEqual(
      [...rebuilt.subarray(0, 64 * bitsPerPixel / 8)],
      [...source.subarray(0, 64 * bitsPerPixel / 8)],
      `format ${formatId} should change the image payload`,
    );
    const reopened = decodeCtrBflim(rebuilt);
    assert.deepEqual([reopened.width, reopened.height], [8, 8]);
    assert.equal(reopened.rgba.length, rgba.length);
    for (let pixel = 0; pixel < 64; pixel += 1) {
      const [red, green, blue, alpha] = rgba.subarray(pixel * 4, pixel * 4 + 4);
      const actual = reopened.rgba.subarray(pixel * 4, pixel * 4 + 4);
      const luma = Math.round((red * 299 + green * 587 + blue * 114) / 1000);
      const expand4 = (value) => value * 17;
      const expand5 = (value) => (value << 3) | (value >>> 2);
      const expand6 = (value) => (value << 2) | (value >>> 4);
      const quantize = (value, max) => Math.round((value * max) / 255);
      const expected = {
        0: [luma, luma, luma, 255],
        1: [255, 255, 255, alpha],
        2: [expand4(quantize(luma, 15)), expand4(quantize(luma, 15)), expand4(quantize(luma, 15)), expand4(quantize(alpha, 15))],
        3: [luma, luma, luma, alpha],
        4: [red, green, 0, 255],
        5: [
          expand5(quantize(red, 31)),
          expand6(quantize(green, 63)),
          expand5(quantize(blue, 31)),
          255,
        ],
        6: [red, green, blue, alpha],
        7: [
          expand5(quantize(red, 31)),
          expand5(quantize(green, 31)),
          expand5(quantize(blue, 31)),
          alpha >= 128 ? 255 : 0,
        ],
        8: [
          expand4(quantize(red, 15)),
          expand4(quantize(green, 15)),
          expand4(quantize(blue, 15)),
          expand4(quantize(alpha, 15)),
        ],
        9: [red, green, blue, alpha],
        18: Array(3).fill(expand4(quantize(luma, 15))).concat(255),
        19: [255, 255, 255, expand4(quantize(alpha, 15))],
      }[formatId];
      assert.deepEqual([...actual], expected, `format ${formatId} pixel ${pixel}`);
    }
  }
});

test("3DS BFLIM PNG replacement rejects dimension changes and ETC without an encoder", () => {
  const rgba = new Uint8Array(8 * 8 * 4);
  const uncompressed = makeBflim(8, 8, 9, new Uint8Array(8 * 8 * 4));
  assert.throws(
    () => replaceCtrBflimTextureFromRgba(uncompressed, rgba.subarray(4)),
    /exactly 8 × 8 RGBA pixels/i,
  );
  const etc = makeBflim(8, 8, 10, new Uint8Array(32));
  assert.throws(
    () => replaceCtrBflimTextureFromRgba(etc, rgba),
    /ETC1 encoder is not bundled/i,
  );
});
