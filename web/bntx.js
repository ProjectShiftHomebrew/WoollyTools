import { decodeDds, rgbaToPng } from "./dds.js";

const MAX_TEXTURES = 8_192;
const MAX_TEXTURE_OUTPUT = 128 * 1024 * 1024;
const MAX_TOTAL_OUTPUT = 256 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

function requireRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset > bytes.length || length > bytes.length - offset) {
    throw new RangeError(`${label} points outside the BNTX file.`);
  }
}

function u64(view, offset, label) {
  let value;
  try {
    value = view.getBigUint64(offset, true);
  } catch {
    throw new RangeError(`${label} pointer is truncated.`);
  }
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`${label} pointer is too large.`);
  return Number(value);
}

function readName(bytes, view, offset, fallback) {
  if (!offset || offset > bytes.length - 2) return fallback;
  const length = view.getUint16(offset, true);
  requireRange(bytes, offset + 2, length + 1, "Texture name");
  if (bytes[offset + 2 + length] !== 0) return fallback;
  try {
    return decoder.decode(bytes.subarray(offset + 2, offset + 2 + length)) || fallback;
  } catch {
    return fallback;
  }
}

function formatName(format) {
  const fmt = (format >>> 8) & 0xff;
  const type = format & 0xff;
  const names = {
    0x02: type === 2 ? "R8_SNORM" : "R8_UNORM",
    0x03: "R4G4B4A4_UNORM",
    0x05: "R5G5B5A1_UNORM",
    0x06: "A1B5G5R5_UNORM",
    0x07: "R5G6B5_UNORM",
    0x08: "B5G6R5_UNORM",
    0x09: type === 2 ? "R8G8_SNORM" : "R8G8_UNORM",
    0x0a: type === 5 ? "R16_FLOAT" : "R16_UNORM",
    0x0b: type === 6 ? "R8G8B8A8_SRGB" : "R8G8B8A8_UNORM",
    0x0c: type === 6 ? "B8G8R8A8_SRGB" : "B8G8R8A8_UNORM",
    0x1a: "BC1_UNORM",
    0x1b: "BC2_UNORM",
    0x1c: "BC3_UNORM",
    0x1d: type === 2 ? "BC4_SNORM" : "BC4_UNORM",
    0x1e: type === 2 ? "BC5_SNORM" : "BC5_UNORM",
    0x1f: "BC6H",
    0x20: "BC7_UNORM",
    0x2d: "ASTC_4x4",
    0x2e: "ASTC_5x4",
    0x2f: "ASTC_5x5",
    0x30: "ASTC_6x5",
    0x31: "ASTC_6x6",
    0x32: "ASTC_8x5",
    0x33: "ASTC_8x6",
    0x34: "ASTC_8x8",
    0x35: "ASTC_10x5",
    0x36: "ASTC_10x6",
    0x37: "ASTC_10x8",
    0x38: "ASTC_10x10",
    0x39: "ASTC_12x10",
    0x3a: "ASTC_12x12",
  };
  return names[fmt] || `BNTX 0x${format.toString(16).padStart(4, "0")}`;
}

function safeTextureName(name, index) {
  const base = String(name || `texture-${index + 1}`)
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 120);
  return base || `texture-${index + 1}`;
}

function parseTexture(bytes, view, infoBlock, index) {
  requireRange(bytes, infoBlock, 16 + 0x90, `BRTI texture ${index + 1}`);
  if (decoder.decode(bytes.subarray(infoBlock, infoBlock + 4)) !== "BRTI") {
    throw new Error(`Texture pointer ${index + 1} does not point to a BRTI block.`);
  }
  const info = infoBlock + 16;
  const width = view.getUint32(info + 0x14, true);
  const height = view.getUint32(info + 0x18, true);
  if (!width || !height || width > 65_536 || height > 65_536) {
    throw new Error(`Texture ${index + 1} has invalid dimensions.`);
  }
  const name = readName(bytes, view, u64(view, info + 0x50, "Texture name"), `texture-${index + 1}`);
  const mipTable = u64(view, info + 0x60, "Texture mip table");
  const imageSize = view.getUint32(info + 0x40, true);
  const mipCount = view.getUint16(info + 0x06, true);
  if (!mipCount || mipCount > 32) throw new Error(`${name} has an unsupported mip count.`);
  requireRange(bytes, mipTable, mipCount * 8, `${name} mip table`);
  const dataOffset = u64(view, mipTable, `${name} image data`);
  requireRange(bytes, dataOffset, imageSize, `${name} image data`);
  const mipOffsets = Array.from({ length: mipCount }, (_, mip) => {
    const address = u64(view, mipTable + mip * 8, `${name} mip ${mip}`);
    if (address < dataOffset || address - dataOffset >= imageSize) {
      throw new Error(`${name} mip ${mip} pointer is outside the image data.`);
    }
    return address - dataOffset;
  });
  const format = view.getUint32(info + 0x0c, true);
  return {
    index,
    name,
    width,
    height,
    depth: Math.max(1, view.getUint32(info + 0x1c, true)),
    arrayCount: Math.max(1, view.getUint32(info + 0x20, true)),
    dimension: bytes[info + 1],
    format,
    formatName: formatName(format),
    flags: bytes[info],
    tileMode: view.getUint16(info + 0x02, true),
    swizzle: view.getUint16(info + 0x04, true),
    blockHeightLog2: Math.min(5, view.getUint32(info + 0x24, true) & 7),
    alignment: view.getUint32(info + 0x44, true),
    componentSelectors: view.getUint32(info + 0x48, true),
    mipCount,
    mipOffsets,
    imageSize,
    infoOffset: info,
    dataOffset,
    imageData: bytes.subarray(dataOffset, dataOffset + imageSize),
  };
}

function nativeLayout(format) {
  const fmt = (format >>> 8) & 0xff;
  const type = format & 0xff;
  if (fmt === 0x0b) return { bytesPerBlock: 4, blockWidth: 1, blockHeight: 1, kind: "RGBA8" };
  if (fmt === 0x07 && type === 1) return { bytesPerBlock: 2, blockWidth: 1, blockHeight: 1, kind: "RGB565" };
  if (fmt === 0x02 && type === 1) return { bytesPerBlock: 1, blockWidth: 1, blockHeight: 1, kind: "R8" };
  if (fmt === 0x09 && type === 1) return { bytesPerBlock: 2, blockWidth: 1, blockHeight: 1, kind: "R8G8" };
  const block = new Map([
    [0x1a, ["BC1", 8]], [0x1b, ["BC2", 16]], [0x1c, ["BC3", 16]],
    [0x1d, ["BC4", 8]], [0x1e, ["BC5", 16]],
  ]).get(fmt);
  if (block) return { bytesPerBlock: block[1], blockWidth: 4, blockHeight: 4, kind: block[0] };
  const astcBlocks = new Map([
    [0x2d, [4, 4]], [0x2e, [5, 4]], [0x2f, [5, 5]], [0x30, [6, 5]],
    [0x31, [6, 6]], [0x32, [8, 5]], [0x33, [8, 6]], [0x34, [8, 8]],
    [0x35, [10, 5]], [0x36, [10, 6]], [0x37, [10, 8]], [0x38, [10, 10]],
    [0x39, [12, 10]], [0x3a, [12, 12]],
  ]).get(fmt);
  if (astcBlocks) return { bytesPerBlock: 16, blockWidth: astcBlocks[0], blockHeight: astcBlocks[1], kind: "ASTC" };
  return null;
}

function roundUp(value, multiple) {
  return Math.ceil(value / multiple) * multiple;
}

function deswizzleMip(texture, layout, platform) {
  const width = Math.ceil(texture.width / layout.blockWidth);
  const height = Math.ceil(texture.height / layout.blockHeight);
  const outputLength = width * height * layout.bytesPerBlock;
  if (!Number.isSafeInteger(outputLength) || outputLength > MAX_TEXTURE_OUTPUT) {
    throw new RangeError(`${texture.name} first mip exceeds the browser export limit.`);
  }
  const output = new Uint8Array(outputLength);
  const blockHeight = 1 << texture.blockHeightLog2;
  const pitch = roundUp(width * layout.bytesPerBlock, texture.tileMode === 1 ? 32 : 64);
  const surfaceHeight = texture.tileMode === 1 ? height : roundUp(height, blockHeight * 8);
  const surfaceSize = pitch * surfaceHeight;
  if (!Number.isSafeInteger(surfaceSize) || surfaceSize > texture.imageData.length) {
    throw new RangeError(`${texture.name} first-mip surface exceeds its stored image data.`);
  }
  const isOrin = platform === "Ounc";
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sourceOffset;
      if (texture.tileMode === 1) {
        sourceOffset = y * pitch + x * layout.bytesPerBlock;
      } else {
        const widthInGobs = Math.ceil(width * layout.bytesPerBlock / 64);
        const gob = Math.floor(y / (8 * blockHeight)) * 512 * blockHeight * widthInGobs +
          Math.floor(x * layout.bytesPerBlock / 64) * 512 * blockHeight +
          Math.floor((y % (8 * blockHeight)) / 8) * 512;
        const xb = x * layout.bytesPerBlock;
        const gobOffset = Math.floor((xb % 64) / 32) * 256 +
          (isOrin
            ? Math.floor((y % 8) / 4) * 128 + Math.floor((xb % 32) / 16) * 64
            : Math.floor((y % 8) / 2) * 64 + Math.floor((xb % 32) / 16) * 32) +
          (isOrin ? (y % 4) * 16 : (y % 2) * 16) + (xb % 16);
        sourceOffset = gob + gobOffset;
      }
      const destinationOffset = (y * width + x) * layout.bytesPerBlock;
      if (sourceOffset + layout.bytesPerBlock <= surfaceSize &&
          sourceOffset + layout.bytesPerBlock <= texture.imageData.length) {
        output.set(texture.imageData.subarray(sourceOffset, sourceOffset + layout.bytesPerBlock), destinationOffset);
      }
    }
  }
  return output;
}

function makeDdsHeader(texture, layout, payloadSize) {
  const selectors = Array.from({ length: 4 }, (_, index) => {
    const value = (texture.componentSelectors >>> (index * 8)) & 0xff;
    return value || index + 2;
  });
  const compressed = layout.kind.startsWith("BC");
  const isDx10 = layout.kind === "BC4" || layout.kind === "BC5";
  const headerSize = isDx10 ? 148 : 128;
  const output = new Uint8Array(headerSize);
  const view = new DataView(output.buffer);
  const set = (offset, value) => view.setUint32(offset, value >>> 0, true);
  output.set([0x44, 0x44, 0x53, 0x20], 0);
  set(4, 124);
  set(8, compressed ? 0x00081007 : 0x0000100f);
  set(12, texture.height);
  set(16, texture.width);
  set(20, compressed ? payloadSize : texture.width * (layout.kind === "R8" ? 1 : layout.kind === "RGB565" || layout.kind === "R8G8" ? 2 : 4));
  set(28, 1);
  set(76, 32);
  if (compressed) {
    set(80, 4);
    if (layout.kind === "BC1") output.set([0x44, 0x58, 0x54, 0x31], 84);
    else if (layout.kind === "BC2") output.set([0x44, 0x58, 0x54, 0x33], 84);
    else if (layout.kind === "BC3") output.set([0x44, 0x58, 0x54, 0x35], 84);
    else {
      output.set([0x44, 0x58, 0x31, 0x30], 84);
      set(128, layout.kind === "BC4" ? ((texture.format & 0xff) === 2 ? 81 : 80) : ((texture.format & 0xff) === 2 ? 84 : 83));
      set(132, 3);
      set(140, 1);
    }
  } else {
    const maskTable = layout.kind === "RGBA8"
      ? [0, 0, 0x000000ff, 0x0000ff00, 0x00ff0000, 0xff000000]
      : layout.kind === "RGB565"
        ? [0, 0, 0x0000f800, 0x000007e0, 0x0000001f, 0]
        : layout.kind === "R8"
          ? [0, 0, 0x000000ff, 0, 0, 0]
          : [0, 0, 0x000000ff, 0x0000ff00, 0, 0];
    set(80, layout.kind === "R8" ? 0x20000 : layout.kind === "R8G8" ? 0x20001 : 0x40);
    set(88, (layout.kind === "R8" ? 1 : layout.kind === "RGBA8" ? 4 : 2) * 8);
    set(92, maskTable[selectors[0]] || 0);
    set(96, maskTable[selectors[1]] || 0);
    set(100, maskTable[selectors[2]] || 0);
    set(104, maskTable[selectors[3]] || 0);
  }
  set(108, 0x1000);
  return output;
}

function makeAstcFile(texture, layout, payload) {
  const header = new Uint8Array(16);
  header.set([0x13, 0xab, 0xa1, 0x5c, layout.blockWidth, layout.blockHeight, 1]);
  header[7] = texture.width & 0xff;
  header[8] = (texture.width >>> 8) & 0xff;
  header[9] = (texture.width >>> 16) & 0xff;
  header[10] = texture.height & 0xff;
  header[11] = (texture.height >>> 8) & 0xff;
  header[12] = (texture.height >>> 16) & 0xff;
  header[13] = 1;
  const bytes = new Uint8Array(header.length + payload.length);
  bytes.set(header);
  bytes.set(payload, header.length);
  return bytes;
}

function scanBntx(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  if (bytes.length < 0x40 || decoder.decode(bytes.subarray(0, 4)) !== "BNTX") {
    throw new Error("This is not a BNTX texture container.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(12, true) !== 0xfeff) throw new Error("Only little-endian BNTX containers are supported.");
  const platform = decoder.decode(bytes.subarray(0x20, 0x24));
  if (!["NX  ", "Ounc", "PC  "].includes(platform)) throw new Error(`Unsupported BNTX platform tag: ${platform}.`);
  const count = view.getUint32(0x24, true);
  if (!count || count > MAX_TEXTURES) throw new RangeError("BNTX texture count is zero or exceeds the browser safety limit.");
  const pointers = u64(view, 0x28, "Texture pointer table");
  requireRange(bytes, pointers, count * 8, "Texture pointer table");
  const textures = [];
  for (let index = 0; index < count; index += 1) {
    const infoBlock = u64(view, pointers + index * 8, `Texture ${index + 1}`);
    textures.push(parseTexture(bytes, view, infoBlock, index));
  }
  return {
    bytes,
    view,
    platform,
    version: `${view.getUint16(10, true)}.${bytes[9]}.${bytes[8]}`,
    textures,
  };
}

function mipDimension(value, level) {
  return Math.max(1, Math.floor(value / (2 ** level)));
}

function mipPayloadSize(texture, layout, mip) {
  const width = Math.ceil(mipDimension(texture.width, mip) / layout.blockWidth);
  const height = Math.ceil(mipDimension(texture.height, mip) / layout.blockHeight);
  return width * height * layout.bytesPerBlock;
}

function ddsMipPayloads(bytes, texture, layout, payloadSizes) {
  requireRange(bytes, 0, 128, "DDS header");
  if (decoder.decode(bytes.subarray(0, 4)) !== "DDS " || bytes.length < 128) {
    throw new Error("Replacement must be a complete DDS texture.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== 124 || view.getUint32(76, true) !== 32) {
    throw new Error("Replacement DDS header is invalid.");
  }
  if (view.getUint32(12, true) !== texture.height || view.getUint32(16, true) !== texture.width) {
    throw new Error("Replacement DDS dimensions must exactly match the selected BNTX texture.");
  }
  const declaredMips = view.getUint32(28, true) || 1;
  if (declaredMips !== texture.mipCount || payloadSizes.length !== texture.mipCount) {
    throw new Error(`Replacement DDS mip count must match the BNTX texture (${texture.mipCount}).`);
  }
  const pfFlags = view.getUint32(80, true);
  const fourCC = decoder.decode(bytes.subarray(84, 88));
  let payloadOffset = 128;
  if (layout.kind === "BC1" || layout.kind === "BC2" || layout.kind === "BC3") {
    const expectedFourCC = { BC1: "DXT1", BC2: "DXT3", BC3: "DXT5" }[layout.kind];
    if (fourCC !== expectedFourCC) throw new Error(`Replacement DDS format must match ${layout.kind}.`);
  } else if (layout.kind === "BC4" || layout.kind === "BC5") {
    if (fourCC !== "DX10") throw new Error(`Replacement DDS format must match ${layout.kind}.`);
    requireRange(bytes, 128, 20, "DDS DX10 header");
    const dxgi = view.getUint32(128, true);
    const expected = layout.kind === "BC4"
      ? ((texture.format & 0xff) === 2 ? 81 : 80)
      : ((texture.format & 0xff) === 2 ? 84 : 83);
    if (dxgi !== expected) throw new Error(`Replacement DDS uses DXGI format ${dxgi}, not ${layout.kind}.`);
    payloadOffset = 148;
  } else {
    const expected = makeDdsHeader(texture, layout, payloadSizes[0]);
    if (fourCC !== "\u0000\u0000\u0000\u0000" ||
        view.getUint32(80, true) !== new DataView(expected.buffer).getUint32(80, true) ||
        view.getUint32(88, true) !== new DataView(expected.buffer).getUint32(88, true) ||
        [92, 96, 100, 104].some((offset) => view.getUint32(offset, true) !== new DataView(expected.buffer).getUint32(offset, true))) {
      throw new Error("Replacement DDS pixel layout or component masks must match the BNTX texture.");
    }
  }
  if (!(pfFlags & 4) && layout.kind.startsWith("BC")) {
    throw new Error("Replacement DDS does not declare a compressed pixel format.");
  }
  const payloadTotal = payloadSizes.reduce((sum, size) => sum + size, 0);
  requireRange(bytes, payloadOffset, payloadTotal, "DDS mip chain");
  if (bytes.length !== payloadOffset + payloadTotal) {
    throw new Error("Replacement DDS must contain the matching mip chain and no trailing data.");
  }
  let offset = payloadOffset;
  return payloadSizes.map((size) => {
    const mip = bytes.subarray(offset, offset + size);
    offset += size;
    return mip;
  });
}

function swizzleMip(texture, linear, layout, platform, widthPixels, heightPixels, dataSlotSize) {
  const width = Math.ceil(widthPixels / layout.blockWidth);
  const height = Math.ceil(heightPixels / layout.blockHeight);
  const expectedLinearBytes = width * height * layout.bytesPerBlock;
  if (linear.length !== expectedLinearBytes) throw new Error("Replacement DDS payload has an unexpected byte count.");
  const blockHeight = 1 << texture.blockHeightLog2;
  const pitch = roundUp(width * layout.bytesPerBlock, texture.tileMode === 1 ? 32 : 64);
  const surfaceHeight = texture.tileMode === 1 ? height : roundUp(height, blockHeight * 8);
  const output = new Uint8Array(pitch * surfaceHeight);
  const widthInGobs = Math.ceil(width * layout.bytesPerBlock / 64);
  const isOrin = platform === "Ounc";
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let targetOffset;
      if (texture.tileMode === 1) {
        targetOffset = y * pitch + x * layout.bytesPerBlock;
      } else {
        const gob = Math.floor(y / (8 * blockHeight)) * 512 * blockHeight * widthInGobs +
          Math.floor(x * layout.bytesPerBlock / 64) * 512 * blockHeight +
          Math.floor((y % (8 * blockHeight)) / 8) * 512;
        const xb = x * layout.bytesPerBlock;
        const gobOffset = Math.floor((xb % 64) / 32) * 256 +
          (isOrin
            ? Math.floor((y % 8) / 4) * 128 + Math.floor((xb % 32) / 16) * 64
            : Math.floor((y % 8) / 2) * 64 + Math.floor((xb % 32) / 16) * 32) +
          (isOrin ? (y % 4) * 16 : (y % 2) * 16) + (xb % 16);
        targetOffset = gob + gobOffset;
      }
      const sourceOffset = (y * width + x) * layout.bytesPerBlock;
      output.set(linear.subarray(sourceOffset, sourceOffset + layout.bytesPerBlock), targetOffset);
    }
  }
  if (output.length > dataSlotSize) throw new Error("Replacement mip surface does not fit the original BNTX data slot.");
  return output;
}

export function replaceBntxTexture(input, textureName, replacementDds) {
  const scanned = scanBntx(input);
  const texture = Number.isInteger(textureName)
    ? scanned.textures[textureName]
    : scanned.textures.find((item) => item.name === textureName);
  if (!texture) throw new Error(`BNTX texture "${textureName}" was not found.`);
  if (texture.arrayCount > 1 || texture.depth > 1) throw new Error("BNTX array and 3D textures cannot be replaced in this browser editor.");
  const layout = nativeLayout(texture.format);
  if (!layout || layout.kind === "ASTC") throw new Error(`${texture.formatName} does not have a compatible DDS replacement path.`);
  const maximumMipCount = Math.floor(Math.log2(Math.max(texture.width, texture.height))) + 1;
  if (texture.mipCount > maximumMipCount) throw new Error("The BNTX texture declares more mip levels than its dimensions allow.");
  if (texture.mipOffsets[0] !== 0 || texture.mipOffsets.some((offset, index) =>
    index > 0 && offset <= texture.mipOffsets[index - 1])) {
    throw new Error("BNTX mip data pointers are not in a safe ascending order.");
  }
  const payloadSizes = Array.from({ length: texture.mipCount }, (_, mip) => mipPayloadSize(texture, layout, mip));
  const linearMips = ddsMipPayloads(
    replacementDds instanceof Uint8Array ? replacementDds : new Uint8Array(replacementDds),
    texture,
    layout,
    payloadSizes,
  );
  const output = new Uint8Array(scanned.bytes);
  for (let mip = 0; mip < texture.mipCount; mip += 1) {
    const slotStart = texture.mipOffsets[mip];
    const slotEnd = mip + 1 < texture.mipCount ? texture.mipOffsets[mip + 1] : texture.imageSize;
    if (slotEnd <= slotStart) throw new Error(`BNTX mip ${mip} has an empty or overlapping data slot.`);
    const swizzled = swizzleMip(
      texture,
      linearMips[mip],
      layout,
      scanned.platform,
      mipDimension(texture.width, mip),
      mipDimension(texture.height, mip),
      slotEnd - slotStart,
    );
    output.set(swizzled, texture.dataOffset + slotStart);
  }
  return output;
}

async function exportTexture(texture, layout, platform, toPng) {
  if (texture.arrayCount > 1 || texture.depth > 1) {
    throw new Error("Array and 3D textures are listed but not exported by this browser port.");
  }
  const payload = deswizzleMip(texture, layout, platform);
  if (layout.kind === "ASTC") return { name: `${texture.name}.astc`, data: makeAstcFile(texture, layout, payload), preview: null };
  const header = makeDdsHeader(texture, layout, payload.length);
  const dds = new Uint8Array(header.length + payload.length);
  dds.set(header);
  dds.set(payload, header.length);
  const decoded = decodeDds(dds);
  const png = await toPng(decoded.width, decoded.height, decoded.rgba);
  return { name: `${texture.name}.dds`, data: dds, preview: { name: `${texture.name}.png`, data: png } };
}

function estimateTextureOutput(texture, layout) {
  const blocksWide = Math.ceil(texture.width / layout.blockWidth);
  const blocksHigh = Math.ceil(texture.height / layout.blockHeight);
  const nativeBytes = blocksWide * blocksHigh * layout.bytesPerBlock;
  const previewBytes = layout.kind === "ASTC" ? 16 : texture.width * texture.height * 4 + 4_096;
  const estimate = nativeBytes + previewBytes + 148;
  if (!Number.isSafeInteger(estimate) || estimate > MAX_TEXTURE_OUTPUT) {
    throw new RangeError(`${texture.name} exceeds the browser's per-texture export limit.`);
  }
  return estimate;
}

export async function inspectBntx(input, { toPng = rgbaToPng } = {}) {
  const { bytes, platform, version, textures } = scanBntx(input);
  const entries = [];
  const exported = [];
  const usedNames = new Set();
  let totalOutput = 0;
  const warnings = [];
  for (const [index, texture] of textures.entries()) {
    const layout = nativeLayout(texture.format);
    const baseName = safeTextureName(texture.name, index);
    let outputName = baseName;
    let suffix = 2;
    while (usedNames.has(outputName.toLowerCase())) outputName = `${baseName}_${suffix++}`;
    usedNames.add(outputName.toLowerCase());
    texture.exportName = outputName;
    texture.exportType = layout?.kind || "";
    if (!layout) {
      warnings.push(`${texture.name}: ${texture.formatName} is listed but has no browser-native texture exporter.`);
      continue;
    }
    try {
      const estimate = estimateTextureOutput(texture, layout);
      if (totalOutput + estimate > MAX_TOTAL_OUTPUT) {
        throw new RangeError("The BNTX export output exceeds the browser's total limit.");
      }
      const result = await exportTexture({ ...texture, name: outputName }, layout, platform, toPng);
      totalOutput += result.data.byteLength + (result.preview?.data.byteLength || 0);
      if (result.data.byteLength > MAX_TEXTURE_OUTPUT || totalOutput > MAX_TOTAL_OUTPUT) {
        throw new RangeError("The BNTX export output exceeds the browser's per-texture or total limit.");
      }
      entries.push({ name: result.name, data: result.data });
      if (result.preview) entries.push(result.preview);
      exported.push(outputName);
    } catch (error) {
      warnings.push(`${texture.name}: ${error.message || String(error)}`);
    }
  }
  return {
    format: "BNTX texture container",
    metadata: {
      format: "BNTX",
      platform: platform.trim(),
      version,
      textureCount: textures.length,
      exportedTextureCount: exported.length,
      textures: textures.map((texture) => ({
        index: texture.index,
        name: texture.name,
        width: texture.width,
        height: texture.height,
        depth: texture.depth,
        arrayCount: texture.arrayCount,
        format: texture.formatName,
        mipCount: texture.mipCount,
        tileMode: texture.tileMode,
        firstMipBytes: Math.ceil(texture.width / (nativeLayout(texture.format)?.blockWidth || 1)) *
          Math.ceil(texture.height / (nativeLayout(texture.format)?.blockHeight || 1)) *
          (nativeLayout(texture.format)?.bytesPerBlock || 0),
        export: texture.exportType ? `${texture.exportType} · ${texture.arrayCount > 1 || texture.depth > 1 ? "unsupported array/depth" : "available"}` : "not available",
      })),
      note: "DDS and PNG exports contain the base mip. Compatible replacements can update the complete matching DDS mip chain in a separate copy; the source BNTX file is not modified.",
    },
    entries,
    warnings,
  };
}
