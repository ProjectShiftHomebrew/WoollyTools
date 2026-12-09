import test from "node:test";
import assert from "node:assert/strict";
import { decodeDds } from "./dds.js";
import { inspectBntx, replaceBntxTexture } from "./bntx.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

function writeAscii(bytes, offset, value) {
  bytes.set(new TextEncoder().encode(value), offset);
}

function makeBntx({ format = 0x1a01, width = 8, height = 8, arrayCount = 1, mipCount = 1 } = {}) {
  const payload = new Uint8Array(512 * mipCount);
  if (format === 0x1a01) {
    const blocks = [
      [0x00, 0xf8, 0x1f, 0x00, 0, 0, 0, 0],
      [0x00, 0xf8, 0x1f, 0x00, 0, 0, 0, 0],
      [0x00, 0xf8, 0x1f, 0x00, 0, 0, 0, 0],
      [0x00, 0xf8, 0x1f, 0x00, 0, 0, 0, 0],
    ];
    for (let y = 0; y < 2; y += 1) {
      for (let x = 0; x < 2; x += 1) {
        const xb = x * 8;
        const offset = Math.floor((xb % 64) / 32) * 256 +
          Math.floor((y % 8) / 2) * 64 +
          Math.floor((xb % 32) / 16) * 32 +
          (y % 2) * 16 + (xb % 16);
        payload.set(blocks[y * 2 + x], offset);
      }
    }
  } else {
    payload.fill(0x2a);
  }
  for (let mip = 1; mip < mipCount; mip += 1) {
    payload.set([0xe0, 0x07, 0x1f, 0x00, 0, 0, 0, 0], 512 * mip);
  }

  const bytes = new Uint8Array(0x180 + payload.length);
  writeAscii(bytes, 0, "BNTX");
  bytes[8] = 3;
  bytes[9] = 2;
  const view = new DataView(bytes.buffer);
  view.setUint16(10, 1, true);
  view.setUint16(12, 0xfeff, true);
  writeAscii(bytes, 0x20, "NX  ");
  view.setUint32(0x24, 1, true);
  view.setBigUint64(0x28, 0x50n, true);
  view.setBigUint64(0x50, 0x60n, true);
  writeAscii(bytes, 0x60, "BRTI");
  const info = 0x70;
  bytes[info + 1] = 2;
  view.setUint16(info + 2, 0, true);
  view.setUint16(info + 6, mipCount, true);
  view.setUint32(info + 0x0c, format, true);
  view.setUint32(info + 0x14, width, true);
  view.setUint32(info + 0x18, height, true);
  view.setUint32(info + 0x1c, 1, true);
  view.setUint32(info + 0x20, arrayCount, true);
  view.setUint32(info + 0x40, payload.length, true);
  view.setUint32(info + 0x44, 512, true);
  view.setBigUint64(info + 0x50, 0x130n, true);
  view.setBigUint64(info + 0x60, 0x110n, true);
  view.setUint16(0x130, 6, true);
  writeAscii(bytes, 0x132, "Fabric");
  bytes[0x138] = 0;
  for (let mip = 0; mip < mipCount; mip += 1) {
    view.setBigUint64(0x110 + mip * 8, 0x180n + BigInt(512 * mip), true);
  }
  bytes.set(payload, 0x180);
  return bytes;
}

const mockPng = async (width, height, rgba) =>
  Uint8Array.of(0x89, 0x50, 0x4e, 0x47, width & 0xff, height & 0xff, rgba[0]);

test("BNTX inspection lists texture metadata and exports a previewable native BC1 texture", async () => {
  const parsed = await inspectBntx(makeBntx(), { toPng: mockPng });
  assert.equal(parsed.format, "BNTX texture container");
  assert.equal(parsed.metadata.platform, "NX");
  assert.equal(parsed.metadata.version, "1.2.3");
  assert.equal(parsed.metadata.textureCount, 1);
  assert.equal(parsed.metadata.exportedTextureCount, 1);
  assert.deepEqual(parsed.entries.map((entry) => entry.name), ["Fabric.dds", "Fabric.png"]);
  assert.equal(parsed.metadata.textures[0].format, "BC1_UNORM");
  assert.equal(parsed.metadata.textures[0].export, "BC1 · available");
  const decoded = decodeDds(parsed.entries[0].data);
  assert.equal(decoded.width, 8);
  assert.equal(decoded.height, 8);
  for (let offset = 0; offset < decoded.rgba.length; offset += 4) {
    assert.deepEqual([...decoded.rgba.subarray(offset, offset + 4)], [255, 0, 0, 255]);
  }
  assert.deepEqual([...parsed.entries[1].data], [0x89, 0x50, 0x4e, 0x47, 8, 8, 255]);
});

test("Switch WebBox routes BNTX files to the texture inspector", async () => {
  const inspected = await inspectSwitchFile(makeBntx(), "material.bntx", undefined, { toPng: mockPng });
  assert.equal(inspected.format, "BNTX texture container");
  assert.equal(inspected.metadata.textureCount, 1);
  assert.deepEqual(inspected.entries.map((entry) => entry.name), ["Fabric.dds", "Fabric.png"]);
});

test("BNTX inspection exports ASTC blocks as a standards-shaped .astc file", async () => {
  const parsed = await inspectBntx(makeBntx({ format: 0x2d01, width: 4, height: 4 }), { toPng: mockPng });
  assert.equal(parsed.metadata.textures[0].format, "ASTC_4x4");
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.entries[0].name, "Fabric.astc");
  assert.deepEqual([...parsed.entries[0].data.subarray(0, 16)], [
    0x13, 0xab, 0xa1, 0x5c, 4, 4, 1, 4, 0, 0, 4, 0, 0, 1, 0, 0,
  ]);
  assert.equal(parsed.entries[0].data.length, 32);
});

test("BNTX inspection preserves BC4 and uncompressed RGBA8 texture pixels in exports", async () => {
  const bc4 = await inspectBntx(makeBntx({ format: 0x1d01, width: 4, height: 4 }), { toPng: mockPng });
  const bc4Image = decodeDds(bc4.entries[0].data);
  assert.equal(bc4.entries[0].name, "Fabric.dds");
  assert.deepEqual([...bc4Image.rgba.subarray(0, 4)], [42, 42, 42, 255]);

  const rgba = await inspectBntx(makeBntx({ format: 0x0b01, width: 2, height: 2 }), { toPng: mockPng });
  const rgbaImage = decodeDds(rgba.entries[0].data);
  assert.deepEqual([...rgbaImage.rgba.subarray(0, 4)], [42, 42, 42, 42]);
});

test("BNTX replacement writes a compatible DDS into a separate block-linear copy", async () => {
  const source = makeBntx();
  const before = new Uint8Array(source);
  const exported = await inspectBntx(source, { toPng: mockPng });
  const replacement = new Uint8Array(exported.entries[0].data);
  for (let offset = 128; offset < replacement.length; offset += 8) {
    replacement.set([0x1f, 0x00, 0x00, 0xf8, 0, 0, 0, 0], offset);
  }
  const edited = replaceBntxTexture(source, 0, replacement);
  const inspected = await inspectBntx(edited, { toPng: mockPng });
  const decoded = decodeDds(inspected.entries[0].data);
  assert.deepEqual([...decoded.rgba.subarray(0, 4)], [0, 0, 255, 255]);
  assert.deepEqual([...source], [...before]);
  assert.notDeepEqual([...edited], [...source]);
});

test("BNTX replacement updates every level of a matching DDS mip chain", async () => {
  const source = makeBntx({ mipCount: 2 });
  const before = new Uint8Array(source);
  const baseDds = (await inspectBntx(source, { toPng: mockPng })).entries[0].data;
  const replacement = new Uint8Array(baseDds.length + 8);
  replacement.set(baseDds);
  replacement.set([0x1f, 0x00, 0x00, 0xf8, 0, 0, 0, 0], 128);
  replacement.set([0xe0, 0x07, 0x1f, 0x00, 0, 0, 0, 0], baseDds.length);
  const replacementView = new DataView(replacement.buffer);
  replacementView.setUint32(8, replacementView.getUint32(8, true) | 0x20000, true);
  replacementView.setUint32(28, 2, true);
  replacementView.setUint32(108, replacementView.getUint32(108, true) | 0x400008, true);

  const edited = replaceBntxTexture(source, "Fabric", replacement);
  const inspected = await inspectBntx(edited, { toPng: mockPng });
  const decoded = decodeDds(inspected.entries[0].data);
  assert.deepEqual([...decoded.rgba.subarray(0, 4)], [0, 0, 255, 255]);
  assert.deepEqual([...edited.subarray(0x180 + 512, 0x180 + 520)], [0xe0, 0x07, 0x1f, 0x00, 0, 0, 0, 0]);
  assert.deepEqual([...source], [...before]);
});

test("BNTX replacement refuses mismatched dimensions, format, and mip counts", async () => {
  const source = makeBntx();
  const dds = (await inspectBntx(source, { toPng: mockPng })).entries[0].data;
  const wrongDimension = (await inspectBntx(makeBntx({ width: 4, height: 4 }), { toPng: mockPng })).entries[0].data;
  const wrongFormat = makeBntx({ format: 0x1c01 });
  const wrongFormatDds = (await inspectBntx(wrongFormat, { toPng: mockPng })).entries[0].data;
  assert.throws(() => replaceBntxTexture(source, "Fabric", wrongDimension), /selected BNTX texture/i);
  assert.throws(() => replaceBntxTexture(source, "Fabric", wrongFormatDds), /format must match BC1/i);
  assert.throws(() => replaceBntxTexture(makeBntx({ mipCount: 2 }), "Fabric", dds), /mip count must match/i);
});

test("BNTX inspection reports unsupported formats and array textures without fabricating exports", async () => {
  const parsed = await inspectBntx(makeBntx({ format: 0x2001 }), { toPng: mockPng });
  assert.equal(parsed.metadata.exportedTextureCount, 0);
  assert.match(parsed.warnings[0], /BC7_UNORM.*no browser-native texture exporter/i);
  const arrayTexture = await inspectBntx(makeBntx({ arrayCount: 6 }), { toPng: mockPng });
  assert.equal(arrayTexture.metadata.textures[0].export, "BC1 · unsupported array/depth");
  assert.equal(arrayTexture.entries.length, 0);
  assert.match(arrayTexture.warnings[0], /Array and 3D textures are listed but not exported/i);
});

test("BNTX parser rejects bad signatures, out-of-range texture pointers, and oversized tables", async () => {
  await assert.rejects(inspectBntx(Uint8Array.of(1, 2, 3, 4)), /not a BNTX/i);
  const invalidPointer = makeBntx();
  new DataView(invalidPointer.buffer).setBigUint64(0x50, BigInt(invalidPointer.length + 8), true);
  await assert.rejects(inspectBntx(invalidPointer), /BRTI texture.*outside/i);
  const invalidTable = makeBntx();
  new DataView(invalidTable.buffer).setBigUint64(0x28, 0xffffffffffffffffn, true);
  await assert.rejects(inspectBntx(invalidTable), /pointer is too large/i);
});
