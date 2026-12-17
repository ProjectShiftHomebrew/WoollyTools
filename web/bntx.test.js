import test from "node:test";
import assert from "node:assert/strict";
import { decodeDds } from "./dds.js";
import {
  inspectBntx,
  replaceBntxTexture,
  replaceBntxTextureFromRgba,
  setBntxDeswizzler,
} from "./bntx.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

function writeAscii(bytes, offset, value) {
  bytes.set(new TextEncoder().encode(value), offset);
}

function makeBntx({
  format = 0x1a01,
  width = 8,
  height = 8,
  arrayCount = 1,
  mipCount = 1,
  dimension = 1,
  alignment = 512,
  tileMode = 0,
} = {}) {
  const subresourceCount = (dimension === 3 || dimension === 8) ? arrayCount * 6 : arrayCount;
  const isBc1 = format === 0x1a01;
  const blockWidth = isBc1 ? 4 : 1;
  const blockHeight = isBc1 ? 4 : 1;
  const bytesPerBlock = isBc1 ? 8 : 4;
  const mipLayouts = [];
  let imageSize = 0;
  for (let mip = 0; mip < mipCount; mip += 1) {
    const widthBlocks = Math.ceil(Math.max(1, width >> mip) / blockWidth);
    const heightBlocks = Math.ceil(Math.max(1, height >> mip) / blockHeight);
    const pitch = Math.ceil(widthBlocks * bytesPerBlock / (tileMode === 1 ? 32 : 64)) *
      (tileMode === 1 ? 32 : 64);
    const surfaceHeight = tileMode === 1 ? heightBlocks : Math.ceil(heightBlocks / 8) * 8;
    const surfaceSize = pitch * surfaceHeight;
    const layerStride = Math.ceil(surfaceSize / alignment) * alignment;
    mipLayouts.push({ mipOffset: imageSize, layerStride, surfaceSize });
    imageSize += layerStride * subresourceCount;
  }
  const payload = new Uint8Array(imageSize);
  payload.fill(0x2a);
  if (isBc1) {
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
  if (subresourceCount > 1) {
    for (let mip = 0; mip < mipCount; mip += 1) {
      for (let subresource = 0; subresource < subresourceCount; subresource += 1) {
        const { mipOffset, layerStride } = mipLayouts[mip];
        const start = mipOffset + layerStride * subresource;
        payload.fill(20 + subresource * 20 + mip, start, start + layerStride);
      }
    }
  } else {
    for (let mip = 1; mip < mipCount; mip += 1) {
      payload.set([0xe0, 0x07, 0x1f, 0x00, 0, 0, 0, 0], mipLayouts[mip].mipOffset);
    }
  }

  const bytes = new Uint8Array(0x180 + imageSize);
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
  bytes[info + 1] = dimension;
  view.setUint16(info + 2, tileMode, true);
  view.setUint16(info + 6, mipCount, true);
  view.setUint32(info + 0x0c, format, true);
  view.setUint32(info + 0x14, width, true);
  view.setUint32(info + 0x18, height, true);
  view.setUint32(info + 0x1c, 1, true);
  view.setUint32(info + 0x20, arrayCount, true);
  view.setUint32(info + 0x40, payload.length, true);
  view.setUint32(info + 0x44, alignment, true);
  view.setBigUint64(info + 0x50, 0x130n, true);
  view.setBigUint64(info + 0x60, 0x110n, true);
  view.setUint16(0x130, 6, true);
  writeAscii(bytes, 0x132, "Fabric");
  bytes[0x138] = 0;
  for (let mip = 0; mip < mipCount; mip += 1) {
    view.setBigUint64(0x110 + mip * 8, 0x180n + BigInt(mipLayouts[mip].mipOffset), true);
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
  assert.equal(parsed.metadata.textures[0].export, "BC1 · PNG and DDS available");
  const decoded = decodeDds(parsed.entries[0].data);
  assert.equal(decoded.width, 8);
  assert.equal(decoded.height, 8);
  for (let offset = 0; offset < decoded.rgba.length; offset += 4) {
    assert.deepEqual([...decoded.rgba.subarray(offset, offset + 4)], [255, 0, 0, 255]);
  }
  assert.deepEqual([...parsed.entries[1].data], [0x89, 0x50, 0x4e, 0x47, 8, 8, 255]);
});

test("BNTX inspection uses the initialized WebAssembly Tegra deswizzler", async () => {
  let call;
  setBntxDeswizzler((bytes, width, height, bytesPerBlock, tileMode, blockHeightLog2, isOrin) => {
    call = { bytes: bytes.length, width, height, bytesPerBlock, tileMode, blockHeightLog2, isOrin };
    return new Uint8Array(width * height * bytesPerBlock);
  });
  try {
    const parsed = await inspectBntx(makeBntx(), { toPng: mockPng });
    assert.deepEqual(call, {
      bytes: 512,
      width: 2,
      height: 2,
      bytesPerBlock: 8,
      tileMode: 0,
      blockHeightLog2: 0,
      isOrin: false,
    });
    assert.equal(parsed.metadata.exportedTextureCount, 1);
  } finally {
    setBntxDeswizzler(null);
  }
});

test("Switch WebBox routes BNTX files to the texture inspector", async () => {
  const inspected = await inspectSwitchFile(makeBntx(), "material.bntx", undefined, { toPng: mockPng });
  assert.equal(inspected.format, "BNTX texture container");
  assert.equal(inspected.metadata.textureCount, 1);
  assert.deepEqual(inspected.entries.map((entry) => entry.name), ["Fabric.dds", "Fabric.png"]);
});

test("Switch WebBox keeps BNTX array-layer exports available to the viewer", async () => {
  const inspected = await inspectSwitchFile(
    makeBntx({
      format: 0x0b01, width: 4, height: 4, arrayCount: 2,
      dimension: 5, tileMode: 1, alignment: 32,
    }),
    "array-texture.bntx",
    undefined,
    { toPng: mockPng },
  );
  assert.equal(inspected.metadata.textures[0].subresources[1].label, "Layer 2");
  assert.ok(inspected.entries.some((entry) => entry.name === "Fabric.layer-2.png"));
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
  const mipOne = inspected.entries.find((entry) => entry.name === "Fabric.mip-1.png");
  assert.ok(mipOne);
  assert.deepEqual([...mipOne.data.subarray(0, 7)], [0x89, 0x50, 0x4e, 0x47, 4, 4, 0]);
  const mipDds = decodeDds(inspected.entries.find((entry) => entry.name === "Fabric.mip-1.dds").data);
  assert.deepEqual([mipDds.width, mipDds.height], [4, 4]);
  assert.deepEqual([...edited.subarray(0x180 + 512, 0x180 + 520)], [0xe0, 0x07, 0x1f, 0x00, 0, 0, 0, 0]);
  assert.deepEqual([...source], [...before]);
});

test("BNTX metadata lists per-mip dimensions and distinguishes raw ASTC from PNG", async () => {
  const bc1 = await inspectBntx(makeBntx({ width: 8, height: 8, mipCount: 2 }), { toPng: mockPng });
  assert.deepEqual(bc1.metadata.textures[0].mips.map(({ level, width, height, previewName }) =>
    [level, width, height, previewName]), [
    [0, 8, 8, "Fabric.png"],
    [1, 4, 4, "Fabric.mip-1.png"],
  ]);
  assert.match(bc1.metadata.note, /each mip as a separate DDS and PNG preview/i);

  const astc = await inspectBntx(makeBntx({ format: 0x2d01, width: 4, height: 4, mipCount: 2 }), { toPng: mockPng });
  assert.equal(astc.metadata.textures[0].mips[1].previewName, null);
  assert.match(astc.metadata.textures[0].export, /raw blocks only.*PNG decoder not bundled/i);
  assert.ok(astc.entries.some((entry) => entry.name === "Fabric.mip-1.astc"));
});

test("BNTX RGBA8 PNG pixel replacement preserves pixels and builds box-filtered mips", async () => {
  const source = makeBntx({ format: 0x0b01, width: 8, height: 8, mipCount: 2 });
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let pixel = 0; pixel < 64; pixel += 1) rgba.set([pixel * 3, 200 - pixel, pixel, 255], pixel * 4);
  const rebuilt = replaceBntxTextureFromRgba(source, "Fabric", rgba);
  const inspection = await inspectBntx(rebuilt, { toPng: mockPng });
  assert.equal(inspection.metadata.textures[0].mipCount, 2);
  const dds = inspection.entries.find((entry) => entry.name === "Fabric.dds");
  assert.ok(dds);
  assert.deepEqual([...decodeDds(dds.data).rgba], [...rgba]);

  const view = new DataView(rebuilt.buffer, rebuilt.byteOffset, rebuilt.byteLength);
  const mipOffset = Number(view.getBigUint64(0x118, true));
  const secondMip = rebuilt.subarray(mipOffset, mipOffset + 64);
  const expectedFirstChannel = Math.round((0 + 3 + 24 + 27) / 4);
  assert.equal(secondMip[0], expectedFirstChannel);
  assert.equal(secondMip[3], 255);
});

test("BNTX mip generation filters RGB with alpha to prevent transparent-edge color bleed", async () => {
  const source = makeBntx({ format: 0x0b01, width: 8, height: 8, mipCount: 2 });
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      rgba.set(x === 0 && y === 0 ? [255, 0, 0, 0] : [0, 0, 255, 255], (y * 8 + x) * 4);
    }
  }
  const rebuilt = replaceBntxTextureFromRgba(source, "Fabric", rgba);
  const reopened = await inspectBntx(rebuilt, { toPng: mockPng });
  const mip = decodeDds(reopened.entries.find((entry) => entry.name === "Fabric.mip-1.dds").data);
  assert.deepEqual([...mip.rgba.subarray(0, 4)], [0, 0, 255, 191]);
});

test("BNTX RGBA8 PNG replacement refuses mismatched pixels and compressed textures", () => {
  const rgba = new Uint8Array(8 * 8 * 4);
  assert.throws(
    () => replaceBntxTextureFromRgba(makeBntx({ format: 0x0b01 }), "Fabric", rgba.subarray(4)),
    /exactly 8 × 8 RGBA pixels/i,
  );
  assert.throws(
    () => replaceBntxTextureFromRgba(makeBntx(), "Fabric", rgba),
    /block encoder is not initialized/i,
  );
});

test("BNTX BC1 PNG replacement uses an injected block encoder for every mip", async () => {
  const source = makeBntx({ width: 8, height: 8, mipCount: 2 });
  const rgba = new Uint8Array(8 * 8 * 4);
  rgba.fill(127);
  const calls = [];
  const encodeBc1 = (kind, mip, width, height) => {
    calls.push({ kind, width, height, bytes: mip.length });
    return new Uint8Array(Math.ceil(width / 4) * Math.ceil(height / 4) * 8);
  };
  const rebuilt = replaceBntxTextureFromRgba(source, "Fabric", rgba, encodeBc1);
  assert.deepEqual(calls.map(({ kind, width, height }) => [kind, width, height]), [
    ["BC1", 8, 8], ["BC1", 4, 4],
  ]);
  const inspection = await inspectBntx(rebuilt, { toPng: mockPng });
  assert.equal(inspection.metadata.textures[0].mipCount, 2);
  assert.ok(inspection.entries.some((entry) => entry.name === "Fabric.dds"));
});

test("BNTX BC3, BC4, and BC5 PNG replacement builds compatible mip chains", async () => {
  const rgba = new Uint8Array(8 * 8 * 4);
  const blockBytes = { BC2: 16, BC3: 16, BC4: 8, BC5: 16 };
  for (const [kind, format] of [
    ["BC2", 0x1b01], ["BC3", 0x1c01], ["BC4", 0x1d01], ["BC5", 0x1e01],
  ]) {
    const calls = [];
    const encode = (receivedKind, mip, width, height) => {
      calls.push([receivedKind, width, height]);
      return new Uint8Array(Math.ceil(width / 4) * Math.ceil(height / 4) * blockBytes[kind]);
    };
    const result = replaceBntxTextureFromRgba(
      makeBntx({ format, width: 8, height: 8, mipCount: 2 }),
      "Fabric",
      rgba,
      encode,
    );
    assert.equal(String.fromCharCode(...result.subarray(0, 4)), "BNTX");
    assert.deepEqual(calls, [[kind, 8, 8], [kind, 4, 4]]);
    const reopened = await inspectBntx(result, { toPng: mockPng });
    assert.equal(reopened.metadata.textures[0].mipCount, 2);
    assert.ok(reopened.entries.some((entry) => entry.name === "Fabric.dds"));
  }
  assert.throws(
    () => replaceBntxTextureFromRgba(
      makeBntx({ format: 0x1d02, width: 8, height: 8 }),
      "Fabric",
      rgba,
      () => new Uint8Array(32),
    ),
    /signed-channel PNG encoding is not supported/i,
  );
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

test("BNTX inspection exports supported array subresources with identifiable names", async () => {
  const parsed = await inspectBntx(makeBntx({ format: 0x2001 }), { toPng: mockPng });
  assert.equal(parsed.metadata.exportedTextureCount, 0);
  assert.match(parsed.warnings[0], /BC7_UNORM.*no browser-native texture exporter/i);
  const arrayTexture = await inspectBntx(
    makeBntx({
      format: 0x0b01, width: 4, height: 4, arrayCount: 2,
      mipCount: 2, dimension: 5, tileMode: 1, alignment: 32,
    }),
    { toPng: mockPng },
  );
  assert.deepEqual(arrayTexture.entries.map((entry) => entry.name), [
    "Fabric.layer-1.dds", "Fabric.layer-1.png",
    "Fabric.layer-1.mip-1.dds", "Fabric.layer-1.mip-1.png",
    "Fabric.layer-2.dds", "Fabric.layer-2.png",
    "Fabric.layer-2.mip-1.dds", "Fabric.layer-2.mip-1.png",
  ]);
  assert.deepEqual(arrayTexture.metadata.textures[0].subresources.map(({ index, label, kind }) =>
    [index, label, kind]), [
    [0, "Layer 1", "array-layer"],
    [1, "Layer 2", "array-layer"],
  ]);
  assert.equal(arrayTexture.metadata.textures[0].subresources[1].mips[1].previewName,
    "Fabric.layer-2.mip-1.png");
});

test("BNTX inspection preserves cube face order and reads each selected mip slice", async () => {
  const seen = [];
  setBntxDeswizzler((bytes, width, height, bytesPerBlock) => {
    const marker = bytes[0];
    seen.push(marker);
    const output = new Uint8Array(width * height * bytesPerBlock);
    for (let offset = 0; offset < output.length; offset += 4) {
      output.set([marker, 0, 0, 255], offset);
    }
    return output;
  });
  try {
    const parsed = await inspectBntx(
      makeBntx({ format: 0x0b01, width: 2, height: 2, dimension: 3, mipCount: 2 }),
      { toPng: mockPng },
    );
    assert.deepEqual(parsed.metadata.textures[0].subresources.map(({ label }) => label), [
      "Face POSITIVE X", "Face NEGATIVE X", "Face POSITIVE Y",
      "Face NEGATIVE Y", "Face POSITIVE Z", "Face NEGATIVE Z",
    ]);
    assert.deepEqual(seen, [20, 21, 40, 41, 60, 61, 80, 81, 100, 101, 120, 121]);
    assert.equal(parsed.entries.find((entry) => entry.name === "Fabric.face-positive-z.mip-1.png").data[6], 101);
    assert.equal(parsed.entries.find((entry) => entry.name === "Fabric.face-negative-z.png").data[6], 120);
  } finally {
    setBntxDeswizzler(null);
  }
});

test("BNTX inspection refuses array mip tables that cannot contain every aligned layer", async () => {
  const malformed = makeBntx({
    format: 0x0b01, width: 2, height: 2, arrayCount: 2, mipCount: 2, dimension: 5,
  });
  new DataView(malformed.buffer).setBigUint64(0x118, 0x180n + 512n, true);
  const parsed = await inspectBntx(malformed, { toPng: mockPng });
  assert.equal(parsed.entries.length, 0);
  assert.deepEqual(parsed.metadata.textures[0].subresources, []);
  assert.match(parsed.warnings[0], /incomplete or misaligned subresource table/i);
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

test("BNTX parser rejects unsupported tile modes, block heights, and unordered mip pointers", async () => {
  const badTileMode = makeBntx();
  new DataView(badTileMode.buffer).setUint16(0x72, 2, true);
  await assert.rejects(inspectBntx(badTileMode), /tile mode 2 is not supported/i);

  const badBlockHeight = makeBntx();
  new DataView(badBlockHeight.buffer).setUint32(0x94, 6, true);
  await assert.rejects(inspectBntx(badBlockHeight), /unsupported Tegra block height/i);

  const badMipTable = makeBntx({ mipCount: 2 });
  new DataView(badMipTable.buffer).setBigUint64(0x118, 0x180n, true);
  await assert.rejects(inspectBntx(badMipTable), /mip data pointers are not in a safe ascending order/i);
});
