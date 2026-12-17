import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeBclim,
  decodeCtpk,
  decodeNutexb,
  decodeTex3ds,
  decodeTga,
  decodeXtx,
  replaceTex3dsTextureFromRgba,
  decodeCtxb,
  decodeTxtg,
  replaceCtxbTexture,
  replaceCtxbTextureFromRgba,
  replaceTxtgTexture,
} from "./texture-legacy.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";
import { setCompressionRuntime } from "./compression.js";

const ascii = (bytes, offset, value) => bytes.set(new TextEncoder().encode(value), offset);

function makeBclim({
  width = 8, height = 8, format = 9, payload = new Uint8Array(width * height * 4), bigEndian = false,
} = {}) {
  const bytes = new Uint8Array(payload.length + 40);
  bytes.set(payload);
  const view = new DataView(bytes.buffer);
  const set16 = (offset, value) => view.setUint16(offset, value, !bigEndian);
  const set32 = (offset, value) => view.setUint32(offset, value, !bigEndian);
  const footer = payload.length;
  ascii(bytes, footer, "CLIM");
  set16(footer + 4, 0xfeff);
  set16(footer + 6, 20);
  set32(footer + 8, 0x01020728);
  set32(footer + 12, bytes.length);
  set16(footer + 16, 1);
  const image = footer + 20;
  ascii(bytes, image, "imag");
  set32(image + 4, 20);
  set16(image + 8, width);
  set16(image + 10, height);
  bytes[image + 12] = format;
  bytes[image + 13] = 8;
  set16(image + 14, 128);
  set32(image + 16, payload.length);
  return bytes;
}

function makeTex3ds({ width = 8, height = 8, format = 0, payload = new Uint8Array(width * height * 4) } = {}) {
  const bytes = new Uint8Array(0x80 + payload.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  bytes[8] = format;
  bytes[9] = 1;
  ascii(bytes, 12, "synthetic");
  bytes.set(payload, 0x80);
  return bytes;
}

function makeCtpk() {
  const textureDataOffset = 120;
  const first = new Uint8Array(256);
  first.set([11, 22, 33, 44]);
  const second = new Uint8Array(128);
  for (let offset = 0; offset < second.length; offset += 2) second.set([0x1f, 0], offset);
  const bytes = new Uint8Array(textureDataOffset + first.length + second.length);
  const view = new DataView(bytes.buffer);
  ascii(bytes, 0, "CTPK");
  view.setUint16(4, 1, true);
  view.setUint16(6, 2, true);
  view.setUint32(8, textureDataOffset, true);
  view.setUint32(16, 0x60, true);
  const names = [0x68, 0x6f];
  ascii(bytes, names[0], "fabric");
  ascii(bytes, names[1], "stone");
  const entries = [
    { name: names[0], size: first.length, offset: 0, format: 0, mip: 1 },
    { name: names[1], size: second.length, offset: 256, format: 3, mip: 1 },
  ];
  entries.forEach((item, index) => {
    const offset = 0x20 + index * 32;
    view.setUint32(offset, item.name, true);
    view.setUint32(offset + 4, item.size, true);
    view.setUint32(offset + 8, item.offset, true);
    view.setUint32(offset + 12, item.format, true);
    view.setUint16(offset + 16, 8, true);
    view.setUint16(offset + 18, 8, true);
    bytes[offset + 20] = item.mip;
    view.setUint16(offset + 22, 1, true);
  });
  bytes.set(first, textureDataOffset);
  bytes.set(second, textureDataOffset + 256);
  return bytes;
}

function makeCtxb(definitions = [
    { name: "fabric", format: 0x14016752, size: 8 * 8 * 4, picaId: 9, fill: [20, 80, 160, 255] },
    { name: "mask", format: 0x14016757, size: 8 * 8, picaId: 7, fill: [96] },
  ]) {
  const chunkSize = 12 + definitions.length * 40;
  const textureDataOffset = 24 + chunkSize;
  const bytes = new Uint8Array(textureDataOffset + definitions.reduce((total, item) => total + item.size, 0));
  const view = new DataView(bytes.buffer);
  ascii(bytes, 0, "ctxb");
  view.setUint32(4, bytes.length, true);
  view.setUint32(8, 1, true);
  view.setUint32(16, 24, true);
  view.setUint32(20, textureDataOffset, true);
  ascii(bytes, 24, "tex ");
  view.setUint32(28, chunkSize, true);
  view.setUint32(32, definitions.length, true);
  let dataOffset = 0;
  definitions.forEach((item, index) => {
    const record = 36 + index * 40;
    view.setUint32(record, item.size, true);
    view.setUint16(record + 4, 0, true);
    view.setUint16(record + 8, 8, true);
    view.setUint16(record + 10, 8, true);
    view.setUint32(record + 12, item.format, false);
    view.setUint32(record + 16, dataOffset, true);
    ascii(bytes, record + 20, item.name);
    const payload = bytes.subarray(textureDataOffset + dataOffset, textureDataOffset + dataOffset + item.size);
    for (let offset = 0; offset < payload.length; offset += item.fill.length) payload.set(item.fill, offset);
    dataOffset += item.size;
  });
  return bytes;
}

function makeTxtg({ format = 0x0202, textureSetting2 = 0 } = {}) {
  const width = 8;
  const height = 8;
  const arrayCount = 2;
  const mipCount = 2;
  const layouts = new Map([
    [0x0101, [4, 4, 16]], [0x0102, textureSetting2 === 32628 ? [8, 5, 16] : [8, 8, 16]],
    [0x0105, [8, 8, 16]], [0x0109, [4, 4, 16]],
    [0x0202, [4, 4, 8]], [0x0203, [4, 4, 8]], [0x0302, [4, 4, 8]],
    [0x0505, [4, 4, 16]], [0x0602, [4, 4, 8]], [0x0606, [4, 4, 8]],
    [0x0607, [4, 4, 8]], [0x0702, [4, 4, 16]], [0x0703, [4, 4, 16]],
    [0x0707, [4, 4, 16]], [0x0901, [4, 4, 16]],
  ]);
  const [blockWidth, blockHeight, bytesPerBlock] = layouts.get(format);
  const surfaces = [];
  for (let mipLevel = 0; mipLevel < mipCount; mipLevel += 1) {
    for (let arrayLevel = 0; arrayLevel < arrayCount; arrayLevel += 1) {
      const mipWidth = Math.max(1, width >> mipLevel);
      const mipHeight = Math.max(1, height >> mipLevel);
      const size = Math.ceil(mipWidth / blockWidth) * Math.ceil(mipHeight / blockHeight) * bytesPerBlock;
      surfaces.push({ arrayLevel, mipLevel, size, data: new Uint8Array(size).fill(0x20 + arrayLevel * 16 + mipLevel) });
    }
  }
  const headerSize = 0x50;
  const sizeTableOffset = headerSize + surfaces.length * 4;
  const dataOffset = sizeTableOffset + surfaces.length * 8;
  const bytes = new Uint8Array(dataOffset + surfaces.reduce((total, item) => total + item.size, 0) + 3);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, headerSize, true);
  view.setUint16(2, 0x11, true);
  ascii(bytes, 4, "6PK0");
  view.setUint16(8, width, true);
  view.setUint16(10, height, true);
  view.setUint16(12, arrayCount, true);
  bytes[14] = mipCount;
  bytes.set([0, 1, 2, 3], 24);
  view.setUint16(60, format, true);
  view.setUint32(68, textureSetting2, true);
  let payloadOffset = dataOffset;
  surfaces.forEach((surface, index) => {
    const indexOffset = headerSize + index * 4;
    view.setUint16(indexOffset, surface.arrayLevel, true);
    bytes[indexOffset + 2] = surface.mipLevel;
    bytes[indexOffset + 3] = 1;
    const sizeOffset = sizeTableOffset + index * 8;
    view.setUint32(sizeOffset, surface.size, true);
    view.setUint32(sizeOffset + 4, 6, true);
    bytes.set(surface.data, payloadOffset);
    payloadOffset += surface.size;
  });
  bytes.set([0xfa, 0xfb, 0xfc], payloadOffset);
  return bytes;
}

function tegFormat(kind) {
  return kind === "RGBA8" ? { bytesPerBlock: 4, blockWidth: 1, blockHeight: 1 }
    : kind === "BC1" || kind === "BC4" ? { bytesPerBlock: 8, blockWidth: 4, blockHeight: 4 }
      : { bytesPerBlock: 16, blockWidth: 4, blockHeight: 4 };
}

function mipBytes(kind, width, height, options = {}) {
  const layout = tegFormat(kind);
  const blocksWide = Math.ceil(width / layout.blockWidth);
  const blocksHigh = Math.ceil(height / layout.blockHeight);
  const bytes = new Uint8Array(blocksWide * blocksHigh * layout.bytesPerBlock);
  if (kind === "RGBA8") {
    for (let offset = 0; offset < bytes.length; offset += 4) {
      bytes.set(options.bgra ? [30, 20, 10, 40] : [10, 20, 30, 40], offset);
    }
    return bytes;
  }
  for (let offset = 0; offset < bytes.length; offset += layout.bytesPerBlock) {
    if (kind === "BC1") bytes.set([0x00, 0xf8, 0x00, 0xf8, 0, 0, 0, 0], offset);
    else if (kind === "BC2") {
      bytes.fill(0xff, offset, offset + 8);
      bytes.set([0x00, 0xf8, 0x00, 0xf8, 0, 0, 0, 0], offset + 8);
    } else if (kind === "BC3") {
      bytes.set([255, 255, 0, 0, 0, 0, 0, 0], offset);
      bytes.set([0x00, 0xf8, 0x00, 0xf8, 0, 0, 0, 0], offset + 8);
    } else if (kind === "BC4") {
      bytes.set(options.signed ? [127, 127, 0, 0, 0, 0, 0, 0] : [200, 200, 0, 0, 0, 0, 0, 0], offset);
    } else if (kind === "BC5") {
      bytes.set(options.signed ? [127, 127, 0, 0, 0, 0, 0, 0] : [200, 200, 0, 0, 0, 0, 0, 0], offset);
      bytes.set(options.signed ? [64, 64, 0, 0, 0, 0, 0, 0] : [100, 100, 0, 0, 0, 0, 0, 0], offset + 8);
    }
  }
  return bytes;
}

function tegraSourceOffset(x, y, shape, layout, blockHeight) {
  const xb = x * layout.bytesPerBlock;
  const widthInGobs = Math.ceil(shape.blocksWide * layout.bytesPerBlock / 64);
  const gob = Math.floor(y / (8 * blockHeight)) * 512 * blockHeight * widthInGobs +
    Math.floor(xb / 64) * 512 * blockHeight +
    Math.floor((y % (8 * blockHeight)) / 8) * 512;
  return gob + Math.floor((xb % 64) / 32) * 256 +
    Math.floor((y % 8) / 2) * 64 +
    Math.floor((xb % 32) / 16) * 32 +
    (y % 2) * 16 +
    (xb % 16);
}

function swizzleTegra(tight, width, height, kind, blockHeightLog2 = 0) {
  const layout = tegFormat(kind);
  const blocksWide = Math.ceil(width / layout.blockWidth);
  const blocksHigh = Math.ceil(height / layout.blockHeight);
  const shape = { blocksWide };
  const blockHeight = 1 << blockHeightLog2;
  const pitch = Math.ceil((blocksWide * layout.bytesPerBlock) / 64) * 64;
  const surfaceHeight = Math.ceil(blocksHigh / (blockHeight * 8)) * blockHeight * 8;
  const result = new Uint8Array(pitch * surfaceHeight);
  for (let y = 0; y < blocksHigh; y += 1) {
    for (let x = 0; x < blocksWide; x += 1) {
      const source = (y * blocksWide + x) * layout.bytesPerBlock;
      const target = tegraSourceOffset(x, y, shape, layout, blockHeight);
      result.set(tight.subarray(source, source + layout.bytesPerBlock), target);
    }
  }
  return result;
}

function makeXtx({
  width = 8, height = 8, formatId = 0x25, kind = "RGBA8", mipCount = 1,
  target = 1, blockHeightLog2 = 0, arrayCount = 1, dataOverride,
} = {}) {
  const mipSizes = Array.from({ length: mipCount }, (_, level) =>
    mipBytes(kind, Math.max(1, width >> level), Math.max(1, height >> level)).length);
  const levels = Array.from({ length: mipCount }, (_, level) => {
    const mipWidth = Math.max(1, width >> level);
    const mipHeight = Math.max(1, height >> level);
    return swizzleTegra(mipBytes(kind, mipWidth, mipHeight), mipWidth, mipHeight, kind, blockHeightLog2);
  });
  const sliceSize = levels.reduce((sum, level) => sum + level.length, 0);
  const imageData = dataOverride || new Uint8Array(sliceSize * arrayCount);
  if (!dataOverride) {
    for (let layer = 0; layer < arrayCount; layer += 1) {
      let offset = layer * sliceSize;
      for (const level of levels) {
        imageData.set(level, offset);
        offset += level.length;
      }
    }
  }
  const info = new Uint8Array(120);
  const infoView = new DataView(info.buffer);
  infoView.setBigUint64(0, BigInt(imageData.length), true);
  infoView.setUint32(8, 512, true);
  infoView.setUint32(12, width, true);
  infoView.setUint32(16, height, true);
  infoView.setUint32(20, 1, true);
  infoView.setUint32(24, target, true);
  infoView.setUint32(28, formatId, true);
  infoView.setUint32(32, mipCount, true);
  infoView.setUint32(36, sliceSize, true);
  mipSizes.forEach((size, index) => infoView.setUint32(40 + index * 4, size, true));
  infoView.setUint32(108, blockHeightLog2, true);

  const blocks = [
    { type: 2, data: info },
    { type: 3, data: imageData },
  ];
  const total = 16 + blocks.reduce((sum, block) => sum + 40 + block.data.length, 0);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  ascii(bytes, 0, "DFvN");
  view.setUint32(4, 16, true);
  view.setUint32(8, 1, true);
  view.setUint32(12, 2, true);
  let offset = 16;
  for (const block of blocks) {
    ascii(bytes, offset, "HBvN");
    view.setUint32(offset + 4, 40, true);
    view.setBigUint64(offset + 8, BigInt(block.data.length), true);
    view.setBigInt64(offset + 16, 40n, true);
    view.setUint32(offset + 24, block.type, true);
    bytes.set(block.data, offset + 40);
    offset += 40 + block.data.length;
  }
  return bytes;
}

function makeNutexb({
  width = 4, height = 4, formatId = 0x0400, kind = "RGBA8", mipCount = 1,
  alignment = 0, arrayCount = 1, depth = 1, dataOverride, name = "synthetic",
} = {}) {
  const mipSizes = Array.from({ length: mipCount }, (_, level) =>
    mipBytes(kind, Math.max(1, width >> level), Math.max(1, height >> level)).length);
  const levels = Array.from({ length: mipCount }, (_, level) => {
    const mipWidth = Math.max(1, width >> level);
    const mipHeight = Math.max(1, height >> level);
    const tight = mipBytes(kind, mipWidth, mipHeight);
    return alignment ? swizzleTegra(tight, mipWidth, mipHeight, kind, 1) : tight;
  });
  const imageSize = levels.reduce((sum, level) => sum + level.length, 0) * arrayCount;
  const bytes = new Uint8Array(imageSize + arrayCount * 0x40 + 112);
  if (dataOverride) bytes.set(dataOverride.subarray(0, Math.min(imageSize, dataOverride.length)));
  else {
    for (let layer = 0; layer < arrayCount; layer += 1) {
      let offset = layer * levels.reduce((sum, level) => sum + level.length, 0);
      for (const level of levels) {
        bytes.set(level, offset);
        offset += level.length;
      }
    }
  }
  const view = new DataView(bytes.buffer);
  for (let layer = 0; layer < arrayCount; layer += 1) {
    mipSizes.forEach((size, level) => view.setUint32(imageSize + layer * 0x40 + level * 4, size, true));
  }
  const nameOffset = bytes.length - 112;
  bytes[nameOffset] = 0x20;
  ascii(bytes, nameOffset + 1, "XNT");
  bytes.set(new TextEncoder().encode(`${name}\0`), nameOffset + 4);
  const header = bytes.length - 48;
  view.setUint32(header + 4, width, true);
  view.setUint32(header + 8, height, true);
  view.setUint32(header + 12, depth, true);
  view.setUint16(header + 16, formatId, true);
  view.setUint32(header + 24, mipCount, true);
  view.setInt32(header + 28, alignment, true);
  view.setUint32(header + 32, arrayCount, true);
  view.setInt32(header + 36, imageSize, true);
  ascii(bytes, bytes.length - 8, " XET");
  view.setUint32(bytes.length - 4, 1, true);
  return bytes;
}

function makeTga({ width = 2, height = 1, type = 2, depth = 24, descriptor = 0, pixels }) {
  const bytes = new Uint8Array(18 + pixels.length);
  bytes[2] = type;
  const view = new DataView(bytes.buffer);
  view.setUint16(12, width, true);
  view.setUint16(14, height, true);
  bytes[16] = depth;
  bytes[17] = descriptor;
  bytes.set(pixels, 18);
  return bytes;
}

test("Switch WebBox connects completed legacy texture readers to previews and native export", async () => {
  const previousCanvas = globalThis.OffscreenCanvas;
  const previousImageData = globalThis.ImageData;
  globalThis.ImageData = class FakeImageData {
    constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
  };
  globalThis.OffscreenCanvas = class FakeOffscreenCanvas {
    constructor(width, height) { this.width = width; this.height = height; }
    getContext() { return { putImageData() {} }; }
    async convertToBlob() { return new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47)]); }
  };
  setCompressionRuntime({ zstdDecompress: () => new Uint8Array(64) });
  try {
    const cases = [
      [makeCtxb(), "assets/material.ctxb", "CTXB texture container", "textures/fabric.png"],
      [makeCtpk(), "assets/package.ctpk", "CTPK texture package", "textures/fabric.png"],
      [makeBclim(), "assets/icon.bclim", "BCLIM 3DS texture", "assets/icon.png"],
      [makeTex3ds(), "assets/texture.tex", "3DS TEX texture", "synthetic.png"],
      [makeTga({ pixels: [0, 0, 255, 0, 255, 0] }), "assets/icon.tga", "TGA image", "assets/icon.png"],
      [makeTxtg(), "assets/surface.txtg", "TXTG texture resource", "surfaces/array-0/mip-0.native.bin"],
    ];
    for (const [bytes, name, format, expectedEntry] of cases) {
      const result = await inspectSwitchFile(bytes, name);
      assert.equal(result.format, format, name);
      assert.ok(result.entries.some((entry) => entry.name === expectedEntry), `${name} should expose ${expectedEntry}`);
      if (format === "TXTG texture resource") {
        assert.equal(result.imageData, undefined, "native TXTG surfaces must not be represented as PNG previews");
        assert.match(result.warnings.join(" "), /native-layout data/i);
      } else {
        assert.ok(result.imageData instanceof Uint8Array, `${name} should expose a PNG preview`);
      }
    }

    const xtx = await inspectSwitchFile(makeXtx(), "assets/scene.xtx");
    const nutexb = await inspectSwitchFile(makeNutexb(), "assets/scene.nutexb");
    assert.equal(xtx.format, "XTX Tegra texture container");
    assert.equal(nutexb.format, "NUTEXB Tegra texture");
    assert.ok(xtx.entries[0].name.startsWith("textures/"));
    assert.ok(nutexb.entries[0].name.startsWith("textures/"));

    const unsupported = await inspectSwitchFile(makeXtx({ formatId: 0x4d, kind: "BC7" }), "bc7.xtx");
    assert.equal(unsupported.imageData, undefined);
    assert.match(unsupported.warnings.join(" "), /BC7 decoding is not bundled/i);
  } finally {
    setCompressionRuntime(null);
    if (previousCanvas === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = previousCanvas;
    if (previousImageData === undefined) delete globalThis.ImageData;
    else globalThis.ImageData = previousImageData;
  }
});

test("CTXB previews supported 3DS texture records with channel and mip metadata", () => {
  const parsed = decodeCtxb(makeCtxb());
  assert.deepEqual([parsed.metadata.chunkCount, parsed.metadata.textureCount], [1, 2]);
  assert.deepEqual(parsed.textures.map(({ name, width, height, format, channels, mipCount }) =>
    [name, width, height, format, channels, mipCount]), [
    ["fabric", 8, 8, "RGBA8", "RGBA", 1],
    ["mask", 8, 8, "L8", "L", 1],
  ]);
  assert.deepEqual([...parsed.textures[0].rgba.subarray(0, 4)], [20, 80, 160, 255]);
  assert.deepEqual([...parsed.textures[1].rgba.subarray(0, 4)], [96, 96, 96, 255]);
});

test("CTXB synthetic fixtures cover supported PICA format variants", () => {
  const variants = [
    [0x14016752, "RGBA8", 256, [18, 36, 54, 72]],
    [0x80336752, "RGBA4", 128, [0xf8, 0x84]],
    [0x80346752, "RGBA5551", 128, [0x1f, 0x80]],
    [0x83636754, "RGB565", 128, [0x1f, 0]],
    [0x14016756, "A8", 64, [128]],
    [0x14016757, "L8", 64, [72]],
    [0x67616757, "L4", 32, [0x77]],
    [0x14016758, "LA8", 128, [120, 45]],
    [0x0000675a, "ETC1", 32, new Array(32).fill(0)],
    [0x0000675b, "ETC1A4", 64, new Array(64).fill(0)],
  ];
  for (const [format, name, size, fill] of variants) {
    const parsed = decodeCtxb(makeCtxb([{ name: name.toLowerCase(), format, size, fill }]));
    assert.equal(parsed.textures[0].format, name);
    assert.equal(parsed.textures[0].imageData.length, size);
    assert.equal(parsed.textures[0].rgba.length, 8 * 8 * 4);
  }
});

test("CTXB same-size replacement keeps all offsets and unrelated bytes intact", () => {
  const source = makeCtxb();
  const parsed = decodeCtxb(source);
  const first = parsed.textures[0];
  const second = parsed.textures[1];
  const replacement = new Uint8Array(first.imageSize);
  for (let offset = 0; offset < replacement.length; offset += 4) replacement.set([130, 40, 210, 255], offset);
  const rebuilt = replaceCtxbTexture(source, 0, replacement);
  assert.equal(rebuilt.length, source.length);
  assert.deepEqual([...rebuilt.subarray(0, first.dataOffset)], [...source.subarray(0, first.dataOffset)]);
  assert.deepEqual([...rebuilt.subarray(second.dataOffset, second.dataOffset + second.imageSize)],
    [...source.subarray(second.dataOffset, second.dataOffset + second.imageSize)]);
  assert.deepEqual([...decodeCtxb(rebuilt).textures[0].rgba.subarray(0, 4)], [130, 40, 210, 255]);
  assert.throws(() => replaceCtxbTexture(source, 0, replacement.subarray(1)), /exactly .* bytes/i);
});

test("CTXB RGBA replacement reopens with pixel-accurate uncompressed PICA output", () => {
  const source = makeCtxb();
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let pixel = 0; pixel < 64; pixel += 1) rgba.set([pixel * 3, 90, 170, 255], pixel * 4);
  const rebuilt = replaceCtxbTextureFromRgba(source, 0, rgba);
  const decoded = decodeCtxb(rebuilt).textures[0];
  assert.equal(decoded.imageSize, 8 * 8 * 4);
  for (let pixel = 0; pixel < 64; pixel += 1) {
    const actual = decoded.rgba.subarray(pixel * 4, pixel * 4 + 4);
    assert.ok(Math.abs(actual[0] - rgba[pixel * 4]) <= 1, `red channel for pixel ${pixel}`);
    assert.deepEqual([...actual.subarray(1)], [...rgba.subarray(pixel * 4 + 1, pixel * 4 + 4)]);
  }
});

test("CTXB rejects malformed chunk offsets, section bounds, and payload overlaps", () => {
  const badOffset = makeCtxb();
  new DataView(badOffset.buffer).setUint32(16, 0xfffffff0, true);
  assert.throws(() => decodeCtxb(badOffset), /chunk or texture data offset/i);
  const badSection = makeCtxb();
  new DataView(badSection.buffer).setUint32(28, 20, true);
  assert.throws(() => decodeCtxb(badSection), /invalid texture table size/i);
  const badPayload = makeCtxb();
  new DataView(badPayload.buffer).setUint32(36 + 16, 0xfffffff0, true);
  assert.throws(() => decodeCtxb(badPayload), /image data.*outside/i);
  const overlap = makeCtxb();
  const records = new DataView(overlap.buffer);
  records.setUint32(36 + 40 + 16, 0, true);
  assert.throws(() => decodeCtxb(overlap), /overlaps another texture payload/i);
});

test("TXTG reads surfaces and exposes format, channel selectors, arrays, and mips", () => {
  const decoded = decodeTxtg(makeTxtg(), {
    decompress: (bytes) => new Uint8Array(bytes),
    decodeSurface: (data, surface) => new Uint8Array(surface.width * surface.height * 4),
  });
  assert.deepEqual([
    decoded.metadata.width,
    decoded.metadata.height,
    decoded.metadata.format,
    decoded.metadata.arrayCount,
    decoded.metadata.mipCount,
    decoded.metadata.channels,
  ], [8, 8, "BC1_UNORM", 2, 2, ["Red", "Green", "Blue", "Alpha"]]);
  assert.deepEqual(decoded.surfaces.map(({ arrayLevel, mipLevel, width, height, data }) =>
    [arrayLevel, mipLevel, width, height, data.length]), [
    [0, 0, 8, 8, 32], [1, 0, 8, 8, 32], [0, 1, 4, 4, 8], [1, 1, 4, 4, 8],
  ]);
  assert.equal(decoded.surfaces[0].rgba.length, 8 * 8 * 4);
});

test("TXTG parses supported compression and ASTC block-layout variants", () => {
  const variants = [
    [0x0101, "ASTC_4x4_UNORM", 64],
    [0x0102, "ASTC_8x8_UNORM", 16],
    [0x0105, "ASTC_8x8_SRGB", 16],
    [0x0109, "ASTC_4x4_SRGB", 64],
    [0x0202, "BC1_UNORM", 32],
    [0x0203, "BC1_UNORM_SRGB", 32],
    [0x0302, "BC1_UNORM", 32],
    [0x0505, "BC3_UNORM_SRGB", 64],
    [0x0602, "BC4_UNORM", 32],
    [0x0606, "BC4_UNORM", 32],
    [0x0607, "BC4_UNORM", 32],
    [0x0702, "BC5_UNORM", 64],
    [0x0703, "BC5_UNORM", 64],
    [0x0707, "BC5_UNORM", 64],
    [0x0901, "BC7_UNORM", 64],
  ];
  for (const [formatId, name, expectedBytes] of variants) {
    const fixture = makeTxtg({ format: formatId });
    const result = decodeTxtg(fixture, { decompress: (bytes) => new Uint8Array(bytes) });
    assert.equal(result.metadata.format, name, `format 0x${formatId.toString(16)}`);
    assert.equal(result.surfaces[0].expectedBytes, expectedBytes, `format 0x${formatId.toString(16)}`);
  }
  const astc8x5 = makeTxtg({ format: 0x0102, textureSetting2: 32628 });
  const variant = decodeTxtg(astc8x5, { decompress: (bytes) => new Uint8Array(bytes) });
  assert.equal(variant.metadata.format, "ASTC_8x5_UNORM");
  assert.equal(variant.surfaces[0].expectedBytes, 32);
});

test("TXTG replacement retains fixed data slots, unrelated surfaces, and trailing bytes", () => {
  const source = makeTxtg();
  const decoded = decodeTxtg(source, { decompress: (bytes) => new Uint8Array(bytes) });
  const originalBytes = new Uint8Array(source);
  const rebuilt = replaceTxtgTexture(source, 1, [
    new Uint8Array(decoded.surfaces[1].data.length).fill(0x77),
    new Uint8Array(decoded.surfaces[3].data.length).fill(0x88),
  ], {
    decompress: (bytes) => new Uint8Array(bytes),
    compress: (bytes) => new Uint8Array(bytes),
  });
  const reopened = decodeTxtg(rebuilt, { decompress: (bytes) => new Uint8Array(bytes) });
  assert.equal(rebuilt.length, source.length);
  assert.deepEqual([...rebuilt.subarray(decoded.surfaces[0].dataOffset,
    decoded.surfaces[0].dataOffset + decoded.surfaces[0].compressedSize)],
  [...originalBytes.subarray(decoded.surfaces[0].dataOffset,
    decoded.surfaces[0].dataOffset + decoded.surfaces[0].compressedSize)]);
  assert.deepEqual([...reopened.surfaces[1].data], new Array(32).fill(0x77));
  assert.deepEqual([...reopened.surfaces[3].data], new Array(8).fill(0x88));
  assert.deepEqual([...rebuilt.slice(-3)], [0xfa, 0xfb, 0xfc]);
  assert.throws(() => replaceTxtgTexture(source, 1, [
    new Uint8Array(32), new Uint8Array(8),
  ], {
    decompress: (bytes) => new Uint8Array(bytes),
    compress: (bytes) => new Uint8Array(bytes.length + 1),
  }), /fixed slot/i);
});

test("TXTG rejects malformed tables, selectors, formats, and compressed payload bounds", () => {
  const noDecoder = makeTxtg();
  assert.throws(() => decodeTxtg(noDecoder), /Zstandard decompressor/i);
  const badHeaderSize = makeTxtg();
  new DataView(badHeaderSize.buffer).setUint16(0, 0xffff, true);
  assert.throws(() => decodeTxtg(badHeaderSize, { decompress: (bytes) => bytes }), /header size is invalid/i);
  const badSurface = makeTxtg();
  new DataView(badSurface.buffer).setUint16(0x50, 9, true);
  assert.throws(() => decodeTxtg(badSurface, { decompress: (bytes) => bytes }), /invalid array, mip/i);
  const badSelector = makeTxtg();
  badSelector[24] = 9;
  assert.throws(() => decodeTxtg(badSelector, { decompress: (bytes) => bytes }), /component selector/i);
  const badFormat = makeTxtg();
  new DataView(badFormat.buffer).setUint16(60, 0x7777, true);
  assert.throws(() => decodeTxtg(badFormat, { decompress: (bytes) => bytes }), /format 0x7777/i);
  const badPayload = makeTxtg();
  new DataView(badPayload.buffer).setUint32(0x50 + 4 * 4, 0xfffffff0, true);
  assert.throws(() => decodeTxtg(badPayload, { decompress: (bytes) => bytes }), /compressed data.*outside/i);
  assert.throws(() => decodeTxtg(makeTxtg(), { decompress: () => new Uint8Array(1) }), /invalid or unsafe byte count/i);
});

test("BCLIM decodes 3DS RGBA8 and reports its view-only status", () => {
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let pixel = 0; pixel < 64; pixel += 1) rgba.set([pixel, 80, 190, 255], pixel * 4);
  const decoded = decodeBclim(makeBclim({ payload: rgba }));
  assert.deepEqual([decoded.width, decoded.height, decoded.metadata.formatId], [8, 8, 9]);
  assert.deepEqual([...decoded.rgba.subarray(0, 4)], [0, 80, 190, 255]);
  assert.match(decoded.metadata.replacement, /not exposed/i);
});

test("BCLIM handles ETC1 payloads and rejects unsupported enum values and truncation", () => {
  const etc = decodeBclim(makeBclim({ format: 10, payload: new Uint8Array(32) }));
  assert.equal(etc.metadata.format, "ETC1");
  assert.throws(() => decodeBclim(makeBclim({ format: 12, payload: new Uint8Array(64) })), /format 12 is not supported/i);
  assert.throws(() => decodeBclim(makeBclim().subarray(0, 20)), /too small/i);
});

test("BCLIM parses big-endian header fields without changing pixel byte order", () => {
  const payload = new Uint8Array(8 * 8 * 4);
  payload.set([120, 20, 30, 255]);
  const decoded = decodeBclim(makeBclim({ payload, bigEndian: true }));
  assert.deepEqual([...decoded.rgba.subarray(0, 4)], [120, 20, 30, 255]);
});

test("BCLIM decodes each claimed 3DS PICA format family", () => {
  const formats = [
    [0, 64], [1, 64], [2, 64], [3, 128], [4, 128], [5, 128],
    [6, 256], [7, 128], [8, 128], [9, 256], [10, 32], [11, 64], [18, 32], [19, 32],
  ];
  for (const [format, size] of formats) {
    const decoded = decodeBclim(makeBclim({ format, payload: new Uint8Array(size).fill(0x5a) }));
    assert.deepEqual([decoded.width, decoded.height, decoded.rgba.length], [8, 8, 8 * 8 * 4], `format ${format}`);
  }
  const rgbx = decodeBclim(makeBclim({ format: 6, payload: new Uint8Array(256).fill(0x5a) }));
  assert.equal(rgbx.rgba[3], 255, "RGBX has opaque output alpha");
});

test("3DS TEX maps supported PICA formats and explicitly rejects unknown formats", () => {
  const decoded = decodeTex3ds(makeTex3ds({ format: 0, payload: new Uint8Array(8 * 8 * 4).fill(37) }));
  assert.deepEqual([decoded.metadata.formatId, decoded.metadata.name], [0, "synthetic"]);
  assert.deepEqual([...decoded.rgba.subarray(0, 4)], [37, 37, 37, 37]);
  const invalid = makeTex3ds({ format: 1, payload: new Uint8Array(8 * 8 * 3) });
  assert.throws(() => decodeTex3ds(invalid), /PICA format 1.*does not have a verified browser decoder/i);
  assert.throws(() => decodeTex3ds(makeTex3ds().subarray(0, 100)), /smaller than its 0x80-byte header/i);
});

test("3DS TEX supports each mapped format and identifies the base-only mip limit", () => {
  const formats = [
    [0, 256], [2, 128], [3, 128], [4, 128], [5, 128], [6, 128], [7, 64],
    [8, 64], [9, 64], [10, 32], [11, 32], [12, 32], [13, 64],
  ];
  for (const [format, size] of formats) {
    const source = makeTex3ds({ format, payload: new Uint8Array(size) });
    const view = new DataView(source.buffer);
    view.setUint32(0, 8, true);
    view.setUint32(4, 8, true);
    source[9] = 2;
    const decoded = decodeTex3ds(source);
    assert.equal(decoded.rgba.length, 8 * 8 * 4, `format ${format}`);
    assert.match(decoded.metadata.note, /base image level/i);
  }
});

test("3DS TEX PNG replacement round-trips all mapped uncompressed PICA formats", () => {
  const rgba = new Uint8ClampedArray(8 * 8 * 4);
  for (let pixel = 0; pixel < 64; pixel += 1) {
    rgba.set([(pixel * 29) & 0xff, (pixel * 47) & 0xff, (pixel * 71) & 0xff, (pixel * 13) & 0xff], pixel * 4);
  }
  const formats = [
    [0, 256], [2, 128], [3, 128], [4, 128], [5, 128], [6, 128],
    [7, 64], [8, 64], [9, 64], [10, 32], [11, 32],
  ];
  const expand4 = (value) => value * 17;
  const expand5 = (value) => (value << 3) | (value >>> 2);
  const expand6 = (value) => (value << 2) | (value >>> 4);
  const quantize = (value, maximum) => Math.round(value * maximum / 255);
  const luminance = (red, green, blue) => Math.round((red * 299 + green * 587 + blue * 114) / 1000);

  for (const [formatId, payloadSize] of formats) {
    const source = makeTex3ds({ format: formatId, payload: new Uint8Array(payloadSize) });
    const original = new Uint8Array(source);
    const rebuilt = replaceTex3dsTextureFromRgba(source, rgba);
    const reopened = decodeTex3ds(rebuilt);
    assert.equal(rebuilt.length, source.length, `format ${formatId} preserves the TEX file size`);
    assert.deepEqual([...source], [...original], `format ${formatId} leaves the source unchanged`);
    assert.deepEqual([...rebuilt.subarray(0, 0x80)], [...original.subarray(0, 0x80)], `format ${formatId} preserves the header`);
    assert.notDeepEqual(
      [...rebuilt.subarray(0x80)],
      [...original.subarray(0x80)],
      `format ${formatId} changes the base image payload`,
    );
    assert.equal(reopened.rgba.length, rgba.length, `format ${formatId} reopens at the original dimensions`);

    for (let pixel = 0; pixel < 64; pixel += 1) {
      const [red, green, blue, alpha] = rgba.subarray(pixel * 4, pixel * 4 + 4);
      const luma = luminance(red, green, blue);
      const nibbleLuma = expand4(quantize(luma, 15));
      const actual = [...reopened.rgba.subarray(pixel * 4, pixel * 4 + 4)];
      const expected = {
        0: [red, green, blue, alpha],
        2: [
          expand5(quantize(red, 31)),
          expand5(quantize(green, 31)),
          expand5(quantize(blue, 31)),
          alpha >= 128 ? 255 : 0,
        ],
        3: [
          expand5(quantize(red, 31)),
          expand6(quantize(green, 63)),
          expand5(quantize(blue, 31)),
          255,
        ],
        4: [
          expand4(quantize(red, 15)),
          expand4(quantize(green, 15)),
          expand4(quantize(blue, 15)),
          expand4(quantize(alpha, 15)),
        ],
        5: [luma, luma, luma, alpha],
        6: [red, green, 0, 255],
        7: [luma, luma, luma, 255],
        8: [255, 255, 255, alpha],
        9: [nibbleLuma, nibbleLuma, nibbleLuma, expand4(quantize(alpha, 15))],
        10: [nibbleLuma, nibbleLuma, nibbleLuma, 255],
        11: [255, 255, 255, expand4(quantize(alpha, 15))],
      }[formatId];
      assert.deepEqual(actual, expected, `format ${formatId} pixel ${pixel}`);
    }
  }
});

test("3DS TEX replacement preserves mip and trailing bytes without changing payload size", () => {
  const basePayload = new Uint8Array(8 * 8 * 4);
  const source = makeTex3ds({
    width: 8,
    height: 8,
    format: 0,
    payload: new Uint8Array(basePayload.length + 23).fill(0xa5),
  });
  source[9] = 3;
  const original = new Uint8Array(source);
  const replacement = new Uint8Array(8 * 8 * 4).fill(0x37);
  const rebuilt = replaceTex3dsTextureFromRgba(source, replacement);
  assert.equal(rebuilt.length, original.length);
  assert.deepEqual([...rebuilt.subarray(0, 0x80)], [...original.subarray(0, 0x80)]);
  assert.deepEqual([...rebuilt.subarray(0x80 + basePayload.length)], [...original.subarray(0x80 + basePayload.length)]);
  assert.deepEqual([...source], [...original]);
  assert.deepEqual([...decodeTex3ds(rebuilt).rgba.subarray(0, 4)], [0x37, 0x37, 0x37, 0x37]);
});

test("3DS TEX replacement refuses ETC, malformed headers, short payloads, and pixel-size changes", () => {
  const rgba = new Uint8Array(8 * 8 * 4);
  for (const [formatId, payloadSize] of [[12, 32], [13, 64]]) {
    const etc = makeTex3ds({ format: formatId, payload: new Uint8Array(payloadSize) });
    const before = new Uint8Array(etc);
    assert.throws(() => replaceTex3dsTextureFromRgba(etc, rgba), /ETC1.*encoder is not bundled/i);
    assert.deepEqual([...etc], [...before], `ETC format ${formatId} leaves the source unchanged`);
  }

  const invalidDimensions = makeTex3ds();
  new DataView(invalidDimensions.buffer).setUint32(0, 0, true);
  assert.throws(() => replaceTex3dsTextureFromRgba(invalidDimensions, rgba), /invalid dimensions/i);

  const invalidMipCount = makeTex3ds();
  invalidMipCount[9] = 0;
  assert.throws(() => replaceTex3dsTextureFromRgba(invalidMipCount, rgba), /mip count is invalid/i);

  const unterminatedName = makeTex3ds();
  unterminatedName.fill(0x41, 12, 0x80);
  assert.throws(() => replaceTex3dsTextureFromRgba(unterminatedName, rgba), /name is not terminated/i);

  const truncated = makeTex3ds().subarray(0, 0x80 + 8 * 8 * 4 - 1);
  const truncatedBefore = new Uint8Array(truncated);
  assert.throws(() => replaceTex3dsTextureFromRgba(truncated, rgba), /base image payload is truncated/i);
  assert.deepEqual([...truncated], [...truncatedBefore]);
  assert.throws(() => replaceTex3dsTextureFromRgba(makeTex3ds(), rgba.subarray(4)), /exactly 8 × 8 RGBA pixels/i);

  const unsupported = makeTex3ds({ format: 1, payload: new Uint8Array(64) });
  assert.throws(() => replaceTex3dsTextureFromRgba(unsupported, rgba), /PICA format 1.*verified browser decoder/i);
});

test("CTPK opens multiple single-face PICA images with pixel-accurate previews", () => {
  const parsed = decodeCtpk(makeCtpk());
  assert.deepEqual([parsed.metadata.version, parsed.metadata.textureCount], [1, 2]);
  assert.deepEqual(parsed.textures.map(({ name, width, height, format }) => [name, width, height, format]), [
    ["fabric", 8, 8, "RGBA8"],
    ["stone", 8, 8, "RGB565"],
  ]);
  assert.deepEqual([...parsed.textures[0].rgba.subarray(0, 4)], [11, 22, 33, 44]);
  assert.deepEqual([...parsed.textures[1].rgba.subarray(0, 4)], [255, 0, 0, 255]);
  assert.match(parsed.metadata.note, /package editing and face arrays are unsupported/i);
});

test("CTPK rejects invalid tables, unsupported formats, and face arrays", () => {
  assert.throws(() => decodeCtpk(makeCtpk().subarray(0, 30)), /header.*truncated/i);
  const badData = makeCtpk();
  new DataView(badData.buffer).setUint32(0x20 + 8, 0xfffffff0, true);
  assert.throws(() => decodeCtpk(badData), /image data.*outside/i);
  const badFormat = makeCtpk();
  new DataView(badFormat.buffer).setUint32(0x20 + 12, 1, true);
  assert.throws(() => decodeCtpk(badFormat), /PICA format 1.*verified browser decoder/i);
  const faces = makeCtpk();
  new DataView(faces.buffer).setUint16(0x20 + 22, 6, true);
  assert.throws(() => decodeCtpk(faces), /6 faces.*single-face/i);
});

test("XTX validates Tegra headers, deswizzles RGBA8, and follows mip surfaces", () => {
  const decoded = decodeXtx(makeXtx({ mipCount: 2 }));
  const texture = decoded.textures[0];
  assert.deepEqual([decoded.metadata.format, decoded.metadata.platform, texture.width, texture.height], [
    "XTX", "Nintendo Switch Tegra", 8, 8,
  ]);
  assert.deepEqual([texture.format, texture.tileMode, texture.blockHeightLog2], [
    "RGBA8", "block-linear", 0,
  ]);
  assert.deepEqual(texture.mipSizes, [256, 64]);
  assert.deepEqual(texture.mipOffsets, [0, 512]);
  assert.deepEqual(texture.mips.map(({ width, height, storedSize }) => [width, height, storedSize]), [
    [8, 8, 512], [4, 4, 512],
  ]);
  assert.deepEqual([...texture.rgba.subarray(0, 4)], [10, 20, 30, 40]);
  assert.deepEqual([...texture.mips[1].rgba.subarray(0, 4)], [10, 20, 30, 40]);
});

test("XTX decodes BC1–BC5 blocks and preserves signed BC channel variants", () => {
  const formats = [
    [0x42, "BC1"], [0x43, "BC2"], [0x44, "BC3"],
    [0x49, "BC4"], [0x4a, "BC4"], [0x4b, "BC5"], [0x4c, "BC5"],
  ];
  for (const [formatId, kind] of formats) {
    const decoded = decodeXtx(makeXtx({ width: 4, height: 4, formatId, kind })).textures[0];
    assert.equal(decoded.rgba.length, 4 * 4 * 4, `format 0x${formatId.toString(16)}`);
    if (formatId === 0x42) assert.deepEqual([...decoded.rgba.subarray(0, 4)], [255, 0, 0, 255]);
    if (formatId === 0x49) assert.deepEqual([...decoded.rgba.subarray(0, 4)], [200, 200, 200, 255]);
    if (formatId === 0x4b) assert.deepEqual([...decoded.rgba.subarray(0, 4)], [200, 100, 0, 255]);
    if (formatId === 0x43 || formatId === 0x44) assert.deepEqual([...decoded.rgba.subarray(0, 4)], [255, 0, 0, 255]);
  }
  const bgra = decodeXtx(makeXtx({
    width: 4, height: 4, formatId: 0x6d, kind: "RGBA8",
    dataOverride: swizzleTegra(mipBytes("RGBA8", 4, 4, { bgra: true }), 4, 4, "RGBA8"),
  })).textures[0];
  assert.deepEqual([...bgra.rgba.subarray(0, 4)], [10, 20, 30, 40]);
});

test("XTX reports arrays, non-2D targets, ASTC, and BC7 as explicit limitations", () => {
  const array = decodeXtx(makeXtx({ arrayCount: 2 })).textures[0];
  assert.match(array.limitation, /arrays \(2 layers\).*not supported/i);
  assert.equal(array.decodedLevels, 0);
  const target = decodeXtx(makeXtx({ target: 7 })).textures[0];
  assert.match(target.limitation, /target\/platform tag 7 is unsupported/i);
  const bc7 = decodeXtx(makeXtx({ formatId: 0x4d, kind: "BC7" })).textures[0];
  assert.match(bc7.limitation, /BC7 decoding is not bundled/i);
  const astc = decodeXtx(makeXtx({ formatId: 0x79, kind: "RGBA8" })).textures[0];
  assert.match(astc.limitation, /ASTC decoding is not bundled/i);
});

test("XTX rejects malformed signatures, block bounds, mip sizes, and block heights", () => {
  const badSignature = makeXtx();
  ascii(badSignature, 0, "NOPE");
  assert.throws(() => decodeXtx(badSignature), /DFvN signature/i);
  assert.throws(() => decodeXtx(makeXtx().subarray(0, -5)), /extends outside the file/i);
  const badMip = makeXtx();
  new DataView(badMip.buffer).setUint32(56 + 40, 1, true);
  assert.throws(() => decodeXtx(badMip), /mip 0 size does not match/i);
  const badBlockHeight = makeXtx();
  new DataView(badBlockHeight.buffer).setUint32(56 + 108, 6, true);
  assert.throws(() => decodeXtx(badBlockHeight), /unsupported Tegra block height/i);
  const badDataSize = makeXtx();
  new DataView(badDataSize.buffer).setBigUint64(56, 0x1000n, true);
  assert.throws(() => decodeXtx(badDataSize), /declared image size exceeds/i);
});

test("NUTEXB parses tight-linear mips and correctly decodes RGBA and BGRA", () => {
  const rgba = decodeNutexb(makeNutexb({ mipCount: 2 }));
  assert.deepEqual([rgba.metadata.format, rgba.textures[0].name, rgba.textures[0].tileMode], [
    "NUTEXB", "synthetic", "tight-linear",
  ]);
  assert.deepEqual(rgba.textures[0].mipOffsets, [0, 64]);
  assert.deepEqual([rgba.textures[0].width, rgba.textures[0].height], [4, 4]);
  assert.deepEqual([...rgba.textures[0].rgba.subarray(0, 4)], [10, 20, 30, 40]);
  const bgra = decodeNutexb(makeNutexb({
    formatId: 0x0450, kind: "RGBA8", dataOverride: new Uint8Array([30, 20, 10, 40, ...new Uint8Array(60)]),
  }));
  assert.deepEqual([...bgra.textures[0].rgba.subarray(0, 4)], [10, 20, 30, 40]);
});

test("NUTEXB deswizzles Tegra block-linear data and handles BC1–BC5 variants", () => {
  const swizzled = decodeNutexb(makeNutexb({ alignment: 512 }));
  assert.deepEqual([swizzled.textures[0].tileMode, swizzled.textures[0].alignment], ["block-linear", 512]);
  assert.deepEqual([...swizzled.textures[0].rgba.subarray(0, 4)], [10, 20, 30, 40]);
  const formats = [
    [0x0480, "BC1"], [0x0490, "BC2"], [0x04a0, "BC3"],
    [0x0180, "BC4"], [0x0185, "BC4"], [0x0280, "BC5"], [0x0285, "BC5"],
  ];
  for (const [formatId, kind] of formats) {
    const decoded = decodeNutexb(makeNutexb({ formatId, kind })).textures[0];
    assert.equal(decoded.rgba.length, 4 * 4 * 4, `format 0x${formatId.toString(16)}`);
    if (formatId === 0x0480) assert.deepEqual([...decoded.rgba.subarray(0, 4)], [255, 0, 0, 255]);
    if (formatId === 0x0490 || formatId === 0x04a0) {
      assert.deepEqual([...decoded.rgba.subarray(0, 4)], [255, 0, 0, 255]);
    }
  }
  const compressedSwizzle = decodeNutexb(makeNutexb({ formatId: 0x0480, kind: "BC1", alignment: 512 }));
  assert.deepEqual([...compressedSwizzle.textures[0].rgba.subarray(0, 4)], [255, 0, 0, 255]);
});

test("NUTEXB keeps BC7 and arrays explicit and rejects malformed headers or mips", () => {
  const bc7 = decodeNutexb(makeNutexb({ formatId: 0x04e0, kind: "BC7" })).textures[0];
  assert.match(bc7.limitation, /BC7 decoding is not bundled/i);
  const array = decodeNutexb(makeNutexb({ arrayCount: 2 })).textures[0];
  assert.match(array.limitation, /arrays \(2 layers\).*not supported/i);
  const unsupported = decodeNutexb(makeNutexb({ formatId: 0x7777 })).textures[0];
  assert.match(unsupported.limitation, /format 0x7777 is unsupported/i);
  const badTrailer = makeNutexb();
  ascii(badTrailer, badTrailer.length - 7, "BAD");
  assert.throws(() => decodeNutexb(badTrailer), /XET trailer/i);
  const badSize = makeNutexb();
  new DataView(badSize.buffer).setInt32(badSize.length - 12, -1, true);
  assert.throws(() => decodeNutexb(badSize), /invalid depth, alignment, array, or image-size/i);
  const badMip = makeNutexb();
  new DataView(badMip.buffer).setUint32(64, 1, true);
  assert.throws(() => decodeNutexb(badMip), /mip 0 size does not match/i);
  const badArrayTable = makeNutexb();
  new DataView(badArrayTable.buffer).setUint32(badArrayTable.length - 48 + 32, 4_096, true);
  assert.throws(() => decodeNutexb(badArrayTable), /mip-size tables.*outside/i);
});

test("TGA respects bottom/top origin and converts BGR24 to RGBA", () => {
  const bottom = decodeTga(makeTga({ pixels: [0, 0, 255, 0, 255, 0] }));
  assert.deepEqual([...bottom.rgba], [255, 0, 0, 255, 0, 255, 0, 255]);
  const top = decodeTga(makeTga({
    height: 2,
    descriptor: 0x20,
    pixels: [0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255],
  }));
  assert.deepEqual([...top.rgba.subarray(0, 4)], [255, 0, 0, 255]);
  assert.equal(top.metadata.origin, "top-left");
});

test("TGA decodes RLE grayscale, 32-bit alpha, and rejects malformed packets", () => {
  const rleGray = new Uint8Array(18 + 3);
  rleGray[2] = 11;
  const view = new DataView(rleGray.buffer);
  view.setUint16(12, 3, true);
  view.setUint16(14, 1, true);
  rleGray[16] = 8;
  rleGray.set([0x82, 73], 18);
  const gray = decodeTga(rleGray);
  assert.deepEqual([...gray.rgba], [73, 73, 73, 255, 73, 73, 73, 255, 73, 73, 73, 255]);

  const alpha = decodeTga(makeTga({ width: 1, depth: 32, descriptor: 8, pixels: [30, 20, 10, 40] }));
  assert.deepEqual([...alpha.rgba], [10, 20, 30, 40]);
  assert.throws(() => decodeTga(rleGray.subarray(0, 19)), /RLE pixel/i);
  assert.throws(() => decodeTga(makeTga({ pixels: [0, 0, 0], descriptor: 0 })), /truncated/i);
});

test("TGA decodes true-color RLE packets and honors 16-bit alpha attributes", () => {
  const tga = new Uint8Array(18 + 8);
  tga[2] = 10;
  const view = new DataView(tga.buffer);
  view.setUint16(12, 3, true);
  view.setUint16(14, 1, true);
  tga[16] = 24;
  tga.set([0x81, 0, 0, 255, 0x00, 0, 255, 0], 18);
  const decoded = decodeTga(tga);
  assert.deepEqual([...decoded.rgba], [
    255, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255,
  ]);

  const opaque16 = decodeTga(makeTga({ width: 1, depth: 16, pixels: [0x1f, 0x80] }));
  const alpha16 = decodeTga(makeTga({ width: 1, depth: 16, descriptor: 1, pixels: [0x1f, 0x80] }));
  assert.equal(opaque16.rgba[3], 255);
  assert.equal(alpha16.rgba[3], 255);
  const transparent16 = decodeTga(makeTga({ width: 1, depth: 16, descriptor: 1, pixels: [0x1f, 0] }));
  assert.equal(transparent16.rgba[3], 0);
  assert.throws(() => decodeTga(makeTga({ width: 1, depth: 8, pixels: [1] })), /pixel depth 8 is not supported/i);
  const overrun = new Uint8Array(19);
  overrun[2] = 10;
  new DataView(overrun.buffer).setUint16(12, 1, true);
  new DataView(overrun.buffer).setUint16(14, 1, true);
  overrun[16] = 24;
  overrun[18] = 0x81;
  assert.throws(() => decodeTga(overrun), /exceeds the declared image dimensions/i);
});
