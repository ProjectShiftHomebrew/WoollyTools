import { decodeCtrBflim } from "./ctr-bflim.js";
import { decodeDds } from "./dds.js";
import { replaceCtrBflimTextureFromRgba } from "./ctr-bflim.js";

const MAX_PIXELS = 32 * 1024 * 1024;
const MAX_TEGRA_OUTPUT = 128 * 1024 * 1024;
const MAX_CTPK_TEXTURES = 4_096;
const MAX_CTPK_TOTAL_PIXELS = 64 * 1024 * 1024;
const ascii = new TextDecoder("ascii");
const utf8 = new TextDecoder("utf-8", { fatal: true });
const xtxFormats = new Map([
  [0x25, { name: "RGBA8", kind: "RGBA8" }],
  [0x38, { name: "RGBA8 sRGB", kind: "RGBA8" }],
  [0x6d, { name: "BGRA8", kind: "RGBA8", bgra: true }],
  [0x42, { name: "BC1", kind: "BC1" }],
  [0x43, { name: "BC2", kind: "BC2" }],
  [0x44, { name: "BC3", kind: "BC3" }],
  [0x49, { name: "BC4_UNORM", kind: "BC4" }],
  [0x4a, { name: "BC4_SNORM", kind: "BC4", signed: true }],
  [0x4b, { name: "BC5_UNORM", kind: "BC5" }],
  [0x4c, { name: "BC5_SNORM", kind: "BC5", signed: true }],
  [0x4d, { name: "BC7", kind: "BC7", limitation: "BC7 decoding is not bundled; use the separate BC7 decoder task." }],
  [0x50, { name: "BC6H", kind: "BC6H", limitation: "BC6H decoding is not supported by this browser reader." }],
]);
const nutexFormats = new Map([
  [0x0400, { name: "RGBA8", kind: "RGBA8" }],
  [0x0405, { name: "RGBA8 sRGB", kind: "RGBA8" }],
  [0x0450, { name: "BGRA8", kind: "RGBA8", bgra: true }],
  [0x0455, { name: "BGRA8 sRGB", kind: "RGBA8", bgra: true }],
  [0x0480, { name: "BC1", kind: "BC1" }],
  [0x0485, { name: "BC1 sRGB", kind: "BC1" }],
  [0x0490, { name: "BC2", kind: "BC2" }],
  [0x0495, { name: "BC2 sRGB", kind: "BC2" }],
  [0x04a0, { name: "BC3", kind: "BC3" }],
  [0x04a5, { name: "BC3 sRGB", kind: "BC3" }],
  [0x0180, { name: "BC4_UNORM", kind: "BC4" }],
  [0x0185, { name: "BC4_SNORM", kind: "BC4", signed: true }],
  [0x0280, { name: "BC5_UNORM", kind: "BC5" }],
  [0x0285, { name: "BC5_SNORM", kind: "BC5", signed: true }],
  [0x04e0, { name: "BC7", kind: "BC7", limitation: "BC7 decoding is not bundled; use the separate BC7 decoder task." }],
  [0x04e5, { name: "BC7 sRGB", kind: "BC7", limitation: "BC7 decoding is not bundled; use the separate BC7 decoder task." }],
  [0x04d7, { name: "BC6H UFLOAT", kind: "BC6H", limitation: "BC6H decoding is not supported by this browser reader." }],
  [0x04d8, { name: "BC6H SFLOAT", kind: "BC6H", limitation: "BC6H decoding is not supported by this browser reader." }],
  [0x0434, { name: "RGBA32_FLOAT", limitation: "Floating-point RGBA decoding is not supported by this browser reader." }],
]);
const texFormatMap = new Map([
  [0, 9],   // RGBA8
  [2, 7],   // RGBA5551
  [3, 5],   // RGB565
  [4, 8],   // RGBA4
  [5, 3],   // LA8
  [6, 4],   // HiLo8
  [7, 0],   // L8
  [8, 1],   // A8
  [9, 2],   // LA4
  [10, 18], // L4
  [11, 19], // A4
  [12, 10], // ETC1
  [13, 11], // ETC1A4
]);
const CTXB_FORMATS = new Map([
  [0x14016752, { id: 9, name: "RGBA8", channels: "RGBA" }],
  [0x80336752, { id: 8, name: "RGBA4", channels: "RGBA" }],
  [0x80346752, { id: 7, name: "RGBA5551", channels: "RGBA" }],
  [0x83636754, { id: 5, name: "RGB565", channels: "RGB" }],
  [0x14016756, { id: 1, name: "A8", channels: "A" }],
  [0x14016757, { id: 0, name: "L8", channels: "L" }],
  [0x67616757, { id: 18, name: "L4", channels: "L" }],
  [0x14016758, { id: 3, name: "LA8", channels: "LA" }],
  [0x0000675a, { id: 10, name: "ETC1", channels: "RGB" }],
  [0x0000675b, { id: 11, name: "ETC1A4", channels: "RGBA" }],
]);
const TXTG_FORMATS = new Map([
  [0x0101, { name: "ASTC_4x4_UNORM", channels: "RGBA", block: [4, 4, 16] }],
  [0x0102, { name: "ASTC_8x8_UNORM", channels: "RGBA", block: [8, 8, 16] }],
  [0x0105, { name: "ASTC_8x8_SRGB", channels: "RGBA", block: [8, 8, 16] }],
  [0x0109, { name: "ASTC_4x4_SRGB", channels: "RGBA", block: [4, 4, 16] }],
  [0x0202, { name: "BC1_UNORM", channels: "RGBA", block: [4, 4, 8] }],
  [0x0203, { name: "BC1_UNORM_SRGB", channels: "RGBA", block: [4, 4, 8] }],
  [0x0302, { name: "BC1_UNORM", channels: "RGBA", block: [4, 4, 8] }],
  [0x0505, { name: "BC3_UNORM_SRGB", channels: "RGBA", block: [4, 4, 16] }],
  [0x0602, { name: "BC4_UNORM", channels: "R", block: [4, 4, 8] }],
  [0x0606, { name: "BC4_UNORM", channels: "R", block: [4, 4, 8] }],
  [0x0607, { name: "BC4_UNORM", channels: "R", block: [4, 4, 8] }],
  [0x0702, { name: "BC5_UNORM", channels: "RG", block: [4, 4, 16] }],
  [0x0703, { name: "BC5_UNORM", channels: "RG", block: [4, 4, 16] }],
  [0x0707, { name: "BC5_UNORM", channels: "RG", block: [4, 4, 16] }],
  [0x0901, { name: "BC7_UNORM", channels: "RGBA", block: [4, 4, 16] }],
]);
const TXTG_CHANNELS = ["Red", "Green", "Blue", "Alpha", "Zero", "One"];
const MAX_LEGACY_TEXTURES = 4_096;
const MAX_TXTG_SURFACE_BYTES = 128 * 1024 * 1024;
const MAX_TXTG_TOTAL_SURFACE_BYTES = 256 * 1024 * 1024;
const texFormatBitsPerPixel = new Map([
  [0, 32], // RGBA8
  [2, 16], // RGBA5551
  [3, 16], // RGB565
  [4, 16], // RGBA4
  [5, 16], // LA8
  [6, 16], // HiLo8
  [7, 8],  // L8
  [8, 8],  // A8
  [9, 8],  // LA4
  [10, 4], // L4
  [11, 4], // A4
  [12, 4], // ETC1
  [13, 8], // ETC1A4
]);
const SWIZZLE_8X8 = [
  0, 1, 8, 9, 2, 3, 10, 11,
  16, 17, 24, 25, 18, 19, 26, 27,
  4, 5, 12, 13, 6, 7, 14, 15,
  20, 21, 28, 29, 22, 23, 30, 31,
  32, 33, 40, 41, 34, 35, 42, 43,
  48, 49, 56, 57, 50, 51, 58, 59,
  36, 37, 44, 45, 38, 39, 46, 47,
  52, 53, 60, 61, 54, 55, 62, 63,
];

function requireRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset > bytes.length || length > bytes.length - offset) {
    throw new RangeError(`${label} is truncated or outside the texture file.`);
  }
}

function validDimensions(width, height, label) {
  const pixels = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 1 || height < 1 || !Number.isSafeInteger(pixels) || pixels > MAX_PIXELS) {
    throw new RangeError(`${label} has invalid dimensions or exceeds the safe decoding limit.`);
  }
  return pixels;
}

function mipDimension(value, level) {
  return Math.max(1, Math.floor(value / (2 ** level)));
}

function tegraLayout(format) {
  if (format.kind === "RGBA8") return { bytesPerBlock: 4, blockWidth: 1, blockHeight: 1 };
  if (format.kind === "BC1" || format.kind === "BC4") {
    return { bytesPerBlock: 8, blockWidth: 4, blockHeight: 4 };
  }
  if (format.kind === "BC2" || format.kind === "BC3" ||
      format.kind === "BC5" || format.kind === "BC7" || format.kind === "BC6H") {
    return { bytesPerBlock: 16, blockWidth: 4, blockHeight: 4 };
  }
  return null;
}

function tegraMipShape(width, height, layout) {
  const blocksWide = Math.ceil(width / layout.blockWidth);
  const blocksHigh = Math.ceil(height / layout.blockHeight);
  const size = blocksWide * blocksHigh * layout.bytesPerBlock;
  return { blocksWide, blocksHigh, size, rowBytes: blocksWide * layout.bytesPerBlock };
}

function roundUp(value, multiple) {
  return Math.ceil(value / multiple) * multiple;
}

function tegraStoredMipSize(shape, tileMode, blockHeightLog2) {
  if (tileMode === "tight") return shape.size;
  const pitch = roundUp(shape.rowBytes, tileMode === 1 ? 32 : 64);
  const height = tileMode === 1
    ? shape.blocksHigh
    : roundUp(shape.blocksHigh, (1 << blockHeightLog2) * 8);
  return pitch * height;
}

function deswizzleTegraMip(data, shape, layout, tileMode, blockHeightLog2, label) {
  const output = new Uint8Array(shape.size);
  if (tileMode === "tight") {
    requireRange(data, 0, shape.size, `${label} mip data`);
    output.set(data.subarray(0, shape.size));
    return output;
  }
  const blockHeight = 1 << blockHeightLog2;
  const pitch = roundUp(shape.rowBytes, tileMode === 1 ? 32 : 64);
  const surfaceHeight = tileMode === 1
    ? shape.blocksHigh
    : roundUp(shape.blocksHigh, blockHeight * 8);
  const surfaceSize = pitch * surfaceHeight;
  requireRange(data, 0, surfaceSize, `${label} padded mip surface`);
  const widthInGobs = Math.ceil(shape.rowBytes / 64);
  for (let y = 0; y < shape.blocksHigh; y += 1) {
    for (let x = 0; x < shape.blocksWide; x += 1) {
      const xb = x * layout.bytesPerBlock;
      let sourceOffset;
      if (tileMode === 1) {
        sourceOffset = y * pitch + xb;
      } else {
        const gob = Math.floor(y / (8 * blockHeight)) * 512 * blockHeight * widthInGobs +
          Math.floor(xb / 64) * 512 * blockHeight +
          Math.floor((y % (8 * blockHeight)) / 8) * 512;
        const withinGob = Math.floor((xb % 64) / 32) * 256 +
          Math.floor((y % 8) / 2) * 64 +
          Math.floor((xb % 32) / 16) * 32 +
          (y % 2) * 16 +
          (xb % 16);
        sourceOffset = gob + withinGob;
      }
      if (sourceOffset + layout.bytesPerBlock > surfaceSize) {
        throw new RangeError(`${label} mip address exceeds its Tegra tile surface.`);
      }
      output.set(
        data.subarray(sourceOffset, sourceOffset + layout.bytesPerBlock),
        (y * shape.blocksWide + x) * layout.bytesPerBlock,
      );
    }
  }
  return output;
}

function makeTegraDds(level, width, height, format) {
  const isBc4 = format.kind === "BC4";
  const isBc5 = format.kind === "BC5";
  const dx10 = isBc4 || isBc5;
  const headerSize = dx10 ? 148 : 128;
  const dds = new Uint8Array(headerSize + level.length);
  const view = new DataView(dds.buffer);
  const set = (offset, value) => view.setUint32(offset, value, true);
  dds.set([0x44, 0x44, 0x53, 0x20]);
  set(4, 124);
  set(8, 0x00081007);
  set(12, height);
  set(16, width);
  set(20, level.length);
  set(76, 32);
  set(80, 4);
  const fourCC = dx10 ? "DX10" : { BC1: "DXT1", BC2: "DXT3", BC3: "DXT5" }[format.kind];
  dds.set(new TextEncoder().encode(fourCC), 84);
  set(108, 0x1000);
  if (dx10) {
    const dxgi = isBc4
      ? (format.signed ? 81 : 80)
      : (format.signed ? 84 : 83);
    set(128, dxgi);
    set(132, 3);
    set(140, 1);
  }
  dds.set(level, headerSize);
  return dds;
}

function decodeTegraLevel(data, width, height, format, layout, tileMode, blockHeightLog2, label) {
  const shape = tegraMipShape(width, height, layout);
  const linear = deswizzleTegraMip(data, shape, layout, tileMode, blockHeightLog2, label);
  if (format.kind !== "RGBA8") {
    return decodeDds(makeTegraDds(linear, width, height, format)).rgba;
  }
  if (!format.bgra) return linear;
  const rgba = new Uint8Array(linear.length);
  for (let offset = 0; offset < linear.length; offset += 4) {
    rgba[offset] = linear[offset + 2];
    rgba[offset + 1] = linear[offset + 1];
    rgba[offset + 2] = linear[offset];
    rgba[offset + 3] = linear[offset + 3];
  }
  return rgba;
}

function validateTegraMipSizes(mipSizes, width, height, layout, mipCount, label) {
  const maximumMipCount = Math.floor(Math.log2(Math.max(width, height))) + 1;
  if (!mipCount || mipCount > maximumMipCount || mipCount > mipSizes.length) {
    throw new Error(`${label} has an invalid mip count.`);
  }
  const result = [];
  for (let level = 0; level < mipCount; level += 1) {
    const mipWidth = mipDimension(width, level);
    const mipHeight = mipDimension(height, level);
    const shape = tegraMipShape(mipWidth, mipHeight, layout);
    if (mipSizes[level] !== shape.size) {
      throw new Error(`${label} mip ${level} size does not match its dimensions and format.`);
    }
    result.push({ level, width: mipWidth, height: mipHeight, size: shape.size });
  }
  return result;
}

function prepareTegraTexture({
  name, index, width, height, depth, target, formatId, format, mipCount, mipSizes,
  data, tileMode, blockHeightLog2, alignment, arrayCount = 1, source,
}) {
  validDimensions(width, height, name);
  if (!Number.isSafeInteger(depth) || depth < 1) {
    throw new RangeError(`${name} has an invalid depth.`);
  }
  if (!format) {
    format = {
      name: `format 0x${formatId.toString(16)}`,
      limitation: `${source || "Tegra"} format 0x${formatId.toString(16)} is unsupported by the browser reader.`,
    };
  }
  const layout = tegraLayout(format);
  const levels = layout
    ? validateTegraMipSizes(mipSizes, width, height, layout, mipCount, name)
    : (() => {
      const maximumMipCount = Math.floor(Math.log2(Math.max(width, height))) + 1;
      if (!mipCount || mipCount > maximumMipCount || mipCount > mipSizes.length) {
        throw new Error(`${name} has an invalid mip count.`);
      }
      return Array.from({ length: mipCount }, (_, level) => {
        const size = mipSizes[level];
        if (!Number.isSafeInteger(size) || size <= 0) {
          throw new Error(`${name} mip ${level} has an invalid declared size.`);
        }
        return { level, width: mipDimension(width, level), height: mipDimension(height, level), size };
      });
    })();
  let storedOffset = 0;
  const offsets = levels.map((level) => {
    const offset = storedOffset;
    storedOffset += layout
      ? tegraStoredMipSize(tegraMipShape(level.width, level.height, layout), tileMode, blockHeightLog2)
      : level.size;
    return offset;
  });
  if (!Number.isSafeInteger(storedOffset) || storedOffset > data.length) {
    throw new RangeError(`${name} mip surfaces extend beyond the declared image data.`);
  }
  const limitation = format.limitation ||
    (target !== undefined && target !== 1
      ? `Tegra texture target/platform tag ${target} is unsupported; only 2D target 1 is previewed.`
      : depth > 1
        ? "3D Tegra textures are not supported; only 2D images are previewed."
        : arrayCount > 1
          ? `Tegra texture arrays (${arrayCount} layers) are not supported by this preview.`
          : "");
  const metadata = {
    index,
    name,
    width,
    height,
    depth,
    target: target ?? null,
    format: format.name,
    formatId,
    mipCount,
    mipSizes: mipSizes.slice(0, mipCount),
    mipOffsets: offsets,
    tileMode: tileMode === "tight" ? "tight-linear" : tileMode === 1 ? "pitch-linear" : "block-linear",
    blockHeightLog2,
    alignment,
    arrayCount,
    decodedLevels: 0,
    limitation: limitation || null,
  };
  if (limitation) return { ...metadata, mips: [] };
  if (!layout) return { ...metadata, mips: [] };
  let totalOutput = 0;
  const mips = levels.map((level, mip) => {
    totalOutput += level.width * level.height * 4;
    if (!Number.isSafeInteger(totalOutput) || totalOutput > MAX_TEGRA_OUTPUT) {
      throw new RangeError(`${name} mip chain exceeds the browser decoding limit.`);
    }
    const mipStart = offsets[mip];
    const storedSize = tegraStoredMipSize(
      tegraMipShape(level.width, level.height, layout),
      tileMode,
      blockHeightLog2,
    );
    const rgba = decodeTegraLevel(
      data.subarray(mipStart, mipStart + storedSize),
      level.width,
      level.height,
      format,
      layout,
      tileMode,
      blockHeightLog2,
      name,
    );
    return { ...level, offset: mipStart, storedSize, rgba };
  });
  metadata.decodedLevels = mips.length;
  return { ...metadata, rgba: mips[0]?.rgba, mips };
}

function parseXtxTextureInfo(data, index) {
  requireRange(data, 0, 120, `XTX texture ${index + 1} info`);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const dataSizeBig = view.getBigUint64(0, true);
  if (dataSizeBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`XTX texture ${index + 1} image size is too large.`);
  }
  const dataSize = Number(dataSizeBig);
  const alignment = view.getUint32(8, true);
  const width = view.getUint32(12, true);
  const height = view.getUint32(16, true);
  const depth = view.getUint32(20, true);
  const target = view.getUint32(24, true);
  const formatId = view.getUint32(28, true);
  const mipCount = view.getUint32(32, true);
  const sliceSize = view.getUint32(36, true);
  const mipSizes = Array.from({ length: 17 }, (_, mip) => view.getUint32(40 + mip * 4, true));
  const textureLayout1 = view.getUint32(108, true);
  const textureLayout2 = view.getUint32(112, true);
  const blockHeightLog2 = textureLayout1 & 7;
  if (!dataSize || !sliceSize || dataSize % sliceSize !== 0) {
    throw new Error(`XTX texture ${index + 1} has invalid data and slice sizes.`);
  }
  if (blockHeightLog2 > 5) throw new Error(`XTX texture ${index + 1} has an unsupported Tegra block height.`);
  return {
    name: `texture-${index + 1}`,
    index,
    width,
    height,
    depth,
    target,
    formatId,
    format: xtxFormats.get(formatId) || (
      formatId >= 0x79 && formatId <= 0x94
        ? {
          name: "ASTC",
          limitation: "ASTC decoding is not bundled; use the separate ASTC decoder task.",
        }
        : null
    ),
    mipCount,
    mipSizes,
    dataSize,
    sliceSize,
    arrayCount: dataSize / sliceSize,
    alignment,
    textureLayout1,
    textureLayout2,
    blockHeightLog2,
  };
}

function parseXtx(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  requireRange(bytes, 0, 16, "XTX file header");
  if (ascii.decode(bytes.subarray(0, 4)) !== "DFvN") {
    throw new Error("The file does not contain the Tegra XTX DFvN signature.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = view.getUint32(4, true);
  const majorVersion = view.getUint32(8, true);
  const minorVersion = view.getUint32(12, true);
  if (headerSize < 16 || headerSize > bytes.length) throw new Error("The XTX header size is invalid.");
  const infoBlocks = [];
  const dataBlocks = [];
  let offset = headerSize;
  while (offset < bytes.length) {
    requireRange(bytes, offset, 40, "XTX block header");
    if (ascii.decode(bytes.subarray(offset, offset + 4)) !== "HBvN") {
      throw new Error(`XTX block at 0x${offset.toString(16)} has an invalid HBvN signature.`);
    }
    const blockSize = view.getUint32(offset + 4, true);
    const blockDataSize = view.getBigUint64(offset + 8, true);
    const dataOffsetBig = view.getBigInt64(offset + 16, true);
    const blockType = view.getUint32(offset + 24, true);
    if (blockDataSize > BigInt(Number.MAX_SAFE_INTEGER) ||
        dataOffsetBig < BigInt(blockSize) || dataOffsetBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error(`XTX block at 0x${offset.toString(16)} has invalid size or data offsets.`);
    }
    const dataOffset = offset + Number(dataOffsetBig);
    const blockEnd = dataOffset + Number(blockDataSize);
    if (blockSize < 40 || blockEnd > bytes.length || blockEnd <= offset) {
      throw new RangeError(`XTX block at 0x${offset.toString(16)} extends outside the file.`);
    }
    const payload = bytes.subarray(dataOffset, blockEnd);
    if (blockType === 2) infoBlocks.push(payload);
    else if (blockType === 3) dataBlocks.push(payload);
    offset = blockEnd;
  }
  if (infoBlocks.length !== dataBlocks.length) {
    throw new Error("XTX texture-info and image-data block counts do not match.");
  }
  if (!infoBlocks.length) throw new Error("XTX contains no texture blocks.");
  if (infoBlocks.length > MAX_CTPK_TEXTURES) {
    throw new RangeError("XTX texture count exceeds the browser safety limit.");
  }
  let totalOutput = 0;
  const textures = infoBlocks.map((info, index) => {
    const header = parseXtxTextureInfo(info, index);
    if (header.dataSize > dataBlocks[index].length) {
      throw new RangeError(`${header.name} declared image size exceeds its XTX data block.`);
    }
    const layout = tegraLayout(header.format || {});
    if (layout && !header.format?.limitation && header.target === 1 &&
        header.depth <= 1 && header.arrayCount === 1) {
      for (let mip = 0; mip < header.mipCount; mip += 1) {
        totalOutput += mipDimension(header.width, mip) * mipDimension(header.height, mip) * 4;
        if (!Number.isSafeInteger(totalOutput) || totalOutput > MAX_TEGRA_OUTPUT) {
          throw new RangeError("XTX texture previews exceed the browser decoding limit.");
        }
      }
    }
    return prepareTegraTexture({
      ...header,
      data: dataBlocks[index].subarray(0, header.dataSize),
      arrayCount: header.arrayCount,
      tileMode: 0,
      source: "XTX",
    });
  });
  return {
    format: "XTX Tegra texture container",
    metadata: {
      format: "XTX",
      platform: "Nintendo Switch Tegra",
      majorVersion,
      minorVersion,
      textureCount: textures.length,
      textures: textures.map(({ rgba, mips, ...texture }) => texture),
    },
    textures,
  };
}

/**
 * Reads XTX block containers and previews their supported 2D RGBA8 / BC1–BC5 textures.
 * ASTC, BC7, arrays, non-2D targets, and 3D textures remain explicit limitations.
 */
export function decodeXtx(input) {
  return parseXtx(input);
}

/**
 * Reads the single-texture NUTEXB tail header and previews supported Tegra formats.
 * BC7, ASTC-like/unknown formats, arrays, and 3D textures are reported without decoding.
 */
export function decodeNutexb(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  if (bytes.length < 112) throw new Error("The NUTEXB file is smaller than its 112-byte trailer.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trailer = bytes.length - 8;
  if (ascii.decode(bytes.subarray(trailer + 1, trailer + 4)) !== "XET") {
    throw new Error("The file does not contain the NUTEXB XET trailer.");
  }
  const header = bytes.length - 48;
  const headerName = bytes.length - 112;
  if (bytes[headerName] !== 0x20 || ascii.decode(bytes.subarray(headerName + 1, headerName + 4)) !== "XNT") {
    throw new Error("The NUTEXB XNT name block is missing.");
  }
  const nameEnd = bytes.indexOf(0, headerName + 4);
  if (nameEnd < 0 || nameEnd > headerName + 64) throw new Error("The NUTEXB texture name is unterminated.");
  let name;
  try {
    name = utf8.decode(bytes.subarray(headerName + 4, nameEnd)) || "texture";
  } catch {
    throw new Error("The NUTEXB texture name is not valid UTF-8.");
  }
  const width = view.getUint32(header + 4, true);
  const height = view.getUint32(header + 8, true);
  const depth = view.getUint32(header + 12, true);
  const formatId = view.getUint16(header + 16, true);
  const mipCount = view.getUint32(header + 24, true);
  const alignment = view.getInt32(header + 28, true);
  const arrayCount = view.getUint32(header + 32, true);
  const imageSize = view.getInt32(header + 36, true);
  validDimensions(width, height, "NUTEXB");
  if (depth < 1 || alignment < 0 || !arrayCount || arrayCount > 4_096 ||
      !Number.isSafeInteger(imageSize) || imageSize <= 0 || imageSize > headerName) {
    throw new Error("NUTEXB has invalid depth, alignment, array, or image-size fields.");
  }
  if (!mipCount || mipCount > 16) throw new Error("NUTEXB has an invalid mip count.");
  requireRange(bytes, imageSize, arrayCount * 0x40, "NUTEXB mip-size tables");
  if (imageSize + arrayCount * 0x40 > headerName) {
    throw new RangeError("NUTEXB mip-size tables overlap the texture-name block.");
  }
  const format = nutexFormats.get(formatId);
  const mipSizes = Array.from({ length: mipCount }, (_, level) => view.getUint32(imageSize + level * 4, true));
  const tileMode = alignment === 0 ? "tight" : 0;
  const texture = prepareTegraTexture({
    name,
    index: 0,
    width,
    height,
    depth,
    target: undefined,
    formatId,
    format,
    mipCount,
    mipSizes,
    data: bytes.subarray(0, imageSize),
    arrayCount,
    tileMode,
    blockHeightLog2: alignment === 0 ? 0 : 1,
    alignment,
    source: "NUTEXB",
  });
  return {
    format: "NUTEXB Tegra texture",
    metadata: {
      format: "NUTEXB",
      platform: "Nintendo Switch Tegra",
      version: view.getUint32(bytes.length - 4, true),
      textureCount: 1,
      textures: (({ rgba, mips, ...metadata }) => [metadata])(texture),
    },
    textures: [texture],
  };
}

function makeCtrBflimPayload(payload, width, height, formatId) {
  const bytes = new Uint8Array(payload.length + 40);
  bytes.set(payload);
  const view = new DataView(bytes.buffer);
  const footer = payload.length;
  bytes.set(new TextEncoder().encode("FLIM"), footer);
  view.setUint16(footer + 4, 0xfeff, true);
  view.setUint16(footer + 6, 20, true);
  view.setUint32(footer + 8, 0x01020728, true);
  view.setUint32(footer + 12, bytes.length, true);
  view.setUint16(footer + 16, 1, true);
  const image = footer + 20;
  bytes.set(new TextEncoder().encode("imag"), image);
  view.setUint32(image + 4, 16, true);
  view.setUint16(image + 8, width, true);
  view.setUint16(image + 10, height, true);
  view.setUint16(image + 12, 128, true);
  view.setUint8(image + 14, formatId);
  view.setUint8(image + 15, 8);
  view.setUint32(bytes.length - 4, payload.length, true);
  return bytes;
}

function decodeCtrPayload(payload, width, height, formatId) {
  const decoded = decodeCtrBflim(makeCtrBflimPayload(payload, width, height, formatId));
  return { width: decoded.width, height: decoded.height, rgba: decoded.rgba, format: decoded.metadata.format };
}

function asBytes(input) {
  return input instanceof Uint8Array ? input : new Uint8Array(input || 0);
}

function readCtxb(input) {
  const bytes = asBytes(input);
  requireRange(bytes, 0, 24, "CTXB header");
  if (ascii.decode(bytes.subarray(0, 4)) !== "ctxb") throw new Error("The file does not contain a CTXB header.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fileSize = view.getUint32(4, true);
  const chunkCount = view.getUint32(8, true);
  const chunkOffset = view.getUint32(16, true);
  const textureDataOffset = view.getUint32(20, true);
  if (fileSize !== 0 && fileSize !== 0xffffffff && fileSize !== bytes.length) {
    throw new Error("The CTXB declared file size does not match the supplied bytes.");
  }
  if (!chunkCount || chunkCount > MAX_LEGACY_TEXTURES) {
    throw new RangeError("CTXB chunk count is zero or exceeds the safe limit.");
  }
  if (chunkOffset < 24 || textureDataOffset < chunkOffset || textureDataOffset > bytes.length) {
    throw new RangeError("CTXB chunk or texture data offset is outside the file.");
  }

  const textures = [];
  let totalPixels = 0;
  let cursor = chunkOffset;
  for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
    requireRange(bytes, cursor, 12, `CTXB chunk ${chunkIndex + 1} header`);
    if (ascii.decode(bytes.subarray(cursor, cursor + 4)) !== "tex ") {
      throw new Error(`CTXB chunk ${chunkIndex + 1} has an invalid signature.`);
    }
    const sectionSize = view.getUint32(cursor + 4, true);
    const textureCount = view.getUint32(cursor + 8, true);
    const tableSize = textureCount * 40;
    if (!Number.isSafeInteger(tableSize) || textureCount > MAX_LEGACY_TEXTURES ||
        sectionSize < 12 || tableSize > sectionSize - 12) {
      throw new RangeError(`CTXB chunk ${chunkIndex + 1} has an invalid texture table size.`);
    }
    requireRange(bytes, cursor, sectionSize, `CTXB chunk ${chunkIndex + 1}`);
    const tableEnd = cursor + 12 + tableSize;
    if (tableEnd > textureDataOffset) {
      throw new RangeError(`CTXB chunk ${chunkIndex + 1} texture records overlap the image data.`);
    }

    for (let item = 0; item < textureCount; item += 1) {
      if (textures.length >= MAX_LEGACY_TEXTURES) {
        throw new RangeError("CTXB texture count exceeds the safe limit.");
      }
      const recordOffset = cursor + 12 + item * 40;
      const imageSize = view.getUint32(recordOffset, true);
      const maxLevel = view.getUint16(recordOffset + 4, true);
      const width = view.getUint16(recordOffset + 8, true);
      const height = view.getUint16(recordOffset + 10, true);
      // CTXB stores its PICA surface enum big-endian; surrounding fields are little-endian.
      const picaFormat = view.getUint32(recordOffset + 12, false);
      const dataOffset = view.getUint32(recordOffset + 16, true);
      const format = CTXB_FORMATS.get(picaFormat);
      validDimensions(width, height, `CTXB texture ${textures.length + 1}`);
      totalPixels += width * height;
      if (totalPixels > MAX_CTPK_TOTAL_PIXELS) {
        throw new RangeError("CTXB previews exceed the aggregate pixel limit.");
      }
      if (maxLevel > 31) throw new Error(`CTXB texture ${textures.length + 1} has an invalid maximum mip level.`);
      if (!imageSize) throw new Error(`CTXB texture ${textures.length + 1} has no image payload.`);
      if (!format) {
        throw new Error(`CTXB texture ${textures.length + 1} PICA format 0x${picaFormat.toString(16)} is unsupported.`);
      }
      const absoluteDataOffset = textureDataOffset + dataOffset;
      requireRange(bytes, absoluteDataOffset, imageSize, `CTXB texture ${textures.length + 1} image data`);
      const nameBytes = bytes.subarray(recordOffset + 20, recordOffset + 36);
      const terminator = nameBytes.indexOf(0);
      const name = ascii.decode(terminator < 0 ? nameBytes : nameBytes.subarray(0, terminator));
      const payload = bytes.subarray(absoluteDataOffset, absoluteDataOffset + imageSize);
      const decoded = decodeCtrPayload(payload, width, height, format.id);
      textures.push({
        index: textures.length,
        chunkIndex,
        name: name || `texture-${textures.length + 1}`,
        width,
        height,
        format: format.name,
        formatId: picaFormat,
        channels: format.channels,
        maxLevel,
        mipCount: maxLevel + 1,
        decodedLevels: 1,
        imageSize,
        dataOffset: absoluteDataOffset,
        recordOffset,
        rgba: decoded.rgba,
        imageData: payload,
      });
    }
    cursor += sectionSize;
  }
  if (cursor > textureDataOffset) throw new RangeError("CTXB chunks extend into the image data.");
  if (textures.length > MAX_LEGACY_TEXTURES) throw new RangeError("CTXB texture count exceeds the safe limit.");

  const ranges = textures
    .map(({ dataOffset, imageSize, index }) => ({ start: dataOffset, end: dataOffset + imageSize, index }))
    .sort((left, right) => left.start - right.start);
  for (let index = 1; index < ranges.length; index += 1) {
    if (ranges[index].start < ranges[index - 1].end) {
      throw new Error(`CTXB texture ${ranges[index].index + 1} image data overlaps another texture payload.`);
    }
  }
  return { bytes, view, fileSize, chunkCount, chunkOffset, textureDataOffset, textures };
}

/**
 * Reads CTXB chunks and decodes supported Nintendo 3DS PICA texture formats.
 * The original mip chain is retained as bytes; only the base level is previewed.
 */
export function decodeCtxb(input) {
  const parsed = readCtxb(input);
  return {
    format: "CTXB",
    metadata: {
      platform: "Nintendo 3DS",
      chunkCount: parsed.chunkCount,
      textureCount: parsed.textures.length,
      textureDataOffset: parsed.textureDataOffset,
      textures: parsed.textures.map(({ index, chunkIndex, name, width, height, format, formatId, channels, maxLevel, mipCount, decodedLevels, imageSize, dataOffset }) => ({
        index, chunkIndex, name, width, height, format, formatId, channels,
        maxLevel, mipCount, decodedLevels, imageSize, dataOffset,
      })),
      note: "PICA base levels are decoded for preview. Replacement keeps the original payload size and offsets.",
    },
    textures: parsed.textures,
  };
}

/**
 * Replaces a CTXB texture with already encoded PICA bytes. Size changes are
 * refused so every stored image offset and unrelated byte remains unchanged.
 */
export function replaceCtxbTexture(input, textureIndex, replacementInput) {
  const parsed = readCtxb(input);
  const texture = parsed.textures[textureIndex];
  if (!texture) throw new RangeError(`CTXB texture index ${textureIndex} does not exist.`);
  const replacement = asBytes(replacementInput);
  if (replacement.length !== texture.imageSize) {
    throw new Error(`CTXB replacement must be exactly ${texture.imageSize} bytes to preserve image offsets.`);
  }
  const output = new Uint8Array(parsed.bytes);
  output.set(replacement, texture.dataOffset);
  readCtxb(output);
  return output;
}

/**
 * Encodes RGBA pixels for supported uncompressed CTXB formats and replaces the
 * base level only. Mipmapped and ETC textures need a separate full-chain encoder.
 */
export function replaceCtxbTextureFromRgba(input, textureIndex, rgbaInput) {
  const parsed = readCtxb(input);
  const texture = parsed.textures[textureIndex];
  if (!texture) throw new RangeError(`CTXB texture index ${textureIndex} does not exist.`);
  if (texture.mipCount !== 1) {
    throw new Error("CTXB PNG replacement currently supports single-level textures only.");
  }
  if (texture.format === "ETC1" || texture.format === "ETC1A4" ||
      texture.format === "L4" || texture.format === "A4") {
    throw new Error(`CTXB ${texture.format} PNG replacement is not supported by the bundled encoder.`);
  }
  const rgba = asBytes(rgbaInput);
  if (rgba.length !== texture.width * texture.height * 4) {
    throw new Error(`RGBA replacement must contain exactly ${texture.width} × ${texture.height} pixels.`);
  }
  const payload = new Uint8Array(texture.imageSize);
  const wrapped = makeCtrBflimPayload(payload, texture.width, texture.height,
    CTXB_FORMATS.get(texture.formatId).id);
  const encodedBflim = replaceCtrBflimTextureFromRgba(wrapped, rgba);
  const encodedPayload = encodedBflim.subarray(0, texture.imageSize);
  if (encodedPayload.length !== texture.imageSize) {
    throw new Error("The encoded CTXB image does not preserve the original payload size.");
  }
  const output = new Uint8Array(parsed.bytes);
  output.set(encodedPayload, texture.dataOffset);
  readCtxb(output);
  return output;
}

function txtgFormat(formatId, textureSetting2) {
  const format = TXTG_FORMATS.get(formatId);
  if (!format) return null;
  if (formatId === 0x0102 && textureSetting2 === 32628) {
    return { ...format, name: "ASTC_8x5_UNORM", block: [8, 5, 16] };
  }
  return format;
}

function txtgExpectedBytes(width, height, format) {
  const [blockWidth, blockHeight, bytesPerBlock] = format.block;
  const size = Math.ceil(width / blockWidth) * Math.ceil(height / blockHeight) * bytesPerBlock;
  if (!Number.isSafeInteger(size) || size > MAX_TXTG_SURFACE_BYTES) {
    throw new RangeError("TXTG surface exceeds the safe decoding limit.");
  }
  return size;
}

function parseTxtg(input) {
  const bytes = asBytes(input);
  requireRange(bytes, 0, 0x50, "TXTG header");
  if (ascii.decode(bytes.subarray(4, 8)) !== "6PK0") throw new Error("The file does not contain a TXTG 6PK0 header.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = view.getUint16(0, true);
  const version = view.getUint16(2, true);
  const width = view.getUint16(8, true);
  const height = view.getUint16(10, true);
  const arrayCount = view.getUint16(12, true);
  const mipCount = view.getUint8(14);
  const formatFlag = view.getUint8(19);
  const formatSetting = view.getUint32(20, true);
  const selectors = Array.from(bytes.subarray(24, 28));
  const formatId = view.getUint16(60, true);
  const textureSetting2 = view.getUint32(68, true);
  validDimensions(width, height, "TXTG");
  if (headerSize < 0x50 || headerSize > bytes.length) throw new Error("The TXTG header size is invalid.");
  if (!arrayCount || !mipCount || mipCount > 32) throw new Error("The TXTG array or mip count is invalid.");
  const maximumMipCount = Math.floor(Math.log2(Math.max(width, height))) + 1;
  if (mipCount > maximumMipCount) throw new Error("The TXTG mip count exceeds its dimensions.");
  const count = arrayCount * mipCount;
  if (!Number.isSafeInteger(count) || count > MAX_LEGACY_TEXTURES) {
    throw new RangeError("TXTG surface count exceeds the safe limit.");
  }
  const format = txtgFormat(formatId, textureSetting2);
  if (!format) throw new Error(`TXTG format 0x${formatId.toString(16)} is not supported.`);
  if (selectors.some((channel) => channel >= TXTG_CHANNELS.length)) {
    throw new Error("The TXTG component selector is invalid.");
  }
  const surfaceTableOffset = headerSize;
  const sizeTableOffset = surfaceTableOffset + count * 4;
  const dataOffset = sizeTableOffset + count * 8;
  requireRange(bytes, surfaceTableOffset, count * 4, "TXTG surface index table");
  requireRange(bytes, sizeTableOffset, count * 8, "TXTG surface size table");
  if (dataOffset > bytes.length) throw new RangeError("The TXTG surface data starts outside the file.");

  const surfaceByKey = new Map();
  const surfaces = [];
  let totalExpectedBytes = 0;
  let payloadCursor = dataOffset;
  for (let index = 0; index < count; index += 1) {
    const recordOffset = surfaceTableOffset + index * 4;
    const arrayLevel = view.getUint16(recordOffset, true);
    const mipLevel = bytes[recordOffset + 2];
    const surfaceCount = bytes[recordOffset + 3];
    if (arrayLevel >= arrayCount || mipLevel >= mipCount || surfaceCount !== 1) {
      throw new Error(`TXTG surface ${index + 1} has invalid array, mip, or surface-count metadata.`);
    }
    const key = `${arrayLevel}:${mipLevel}`;
    if (surfaceByKey.has(key)) throw new Error(`TXTG surface ${index + 1} duplicates an array/mip record.`);
    const widthAtMip = Math.max(1, width >> mipLevel);
    const heightAtMip = Math.max(1, height >> mipLevel);
    const sizeRecordOffset = sizeTableOffset + index * 8;
    const compressedSize = view.getUint32(sizeRecordOffset, true);
    const sizeMarker = view.getUint32(sizeRecordOffset + 4, true);
    if (!compressedSize) throw new Error(`TXTG surface ${index + 1} has no compressed data.`);
    const absoluteDataOffset = payloadCursor;
    requireRange(bytes, absoluteDataOffset, compressedSize, `TXTG surface ${index + 1} compressed data`);
    const expectedBytes = txtgExpectedBytes(widthAtMip, heightAtMip, format);
    totalExpectedBytes += expectedBytes;
    if (totalExpectedBytes > MAX_TXTG_TOTAL_SURFACE_BYTES) {
      throw new RangeError("TXTG surfaces exceed the aggregate decompressed-data limit.");
    }
    const surface = {
      index,
      arrayLevel,
      mipLevel,
      width: widthAtMip,
      height: heightAtMip,
      format: format.name,
      channels: format.channels,
      expectedBytes,
      sizeMarker,
      compressedSize,
      dataOffset: absoluteDataOffset,
      sizeRecordOffset,
      compressedData: bytes.subarray(absoluteDataOffset, absoluteDataOffset + compressedSize),
    };
    surfaces.push(surface);
    surfaceByKey.set(key, surface);
    payloadCursor += compressedSize;
  }
  for (let arrayLevel = 0; arrayLevel < arrayCount; arrayLevel += 1) {
    for (let mipLevel = 0; mipLevel < mipCount; mipLevel += 1) {
      if (!surfaceByKey.has(`${arrayLevel}:${mipLevel}`)) {
        throw new Error(`TXTG is missing array ${arrayLevel}, mip ${mipLevel}.`);
      }
    }
  }
  return {
    bytes, view, headerSize, version, width, height, arrayCount, mipCount,
    formatId, format, formatFlag, formatSetting, selectors,
    channels: selectors.map((channel) => TXTG_CHANNELS[channel]),
    surfaceTableOffset, sizeTableOffset, dataOffset, surfaces, surfaceByKey,
  };
}

/**
 * Reads TXTG metadata and decompresses its Zstandard-compressed surfaces.
 * An optional surface decoder can return preview RGBA after native deswizzling.
 */
export function decodeTxtg(input, { decompress, decodeSurface } = {}) {
  if (typeof decompress !== "function") {
    throw new Error("TXTG preview needs the local Zstandard decompressor.");
  }
  const parsed = parseTxtg(input);
  const surfaces = parsed.surfaces.map((surface) => {
    let data = decompress(surface.compressedData, 0);
    if (data && !(data instanceof Uint8Array) && data.data instanceof Uint8Array) data = data.data;
    if (!(data instanceof Uint8Array) || data.length < surface.expectedBytes ||
        data.length > Math.min(MAX_TXTG_SURFACE_BYTES, surface.expectedBytes + 65_536)) {
      throw new Error(`TXTG surface ${surface.index + 1} expands to an invalid or unsafe byte count.`);
    }
    const preview = decodeSurface?.(data, {
      width: surface.width,
      height: surface.height,
      format: surface.format,
      channels: parsed.channels,
      arrayLevel: surface.arrayLevel,
      mipLevel: surface.mipLevel,
    });
    if (preview !== undefined && (!(preview instanceof Uint8Array) ||
        preview.length !== surface.width * surface.height * 4)) {
      throw new Error(`TXTG surface ${surface.index + 1} decoder returned invalid RGBA pixels.`);
    }
    return { ...surface, data, rgba: preview };
  });
  return {
    format: "TXTG",
    metadata: {
      platform: "Nintendo Switch",
      version: parsed.version,
      width: parsed.width,
      height: parsed.height,
      format: parsed.format.name,
      formatId: parsed.formatId,
      channels: parsed.channels,
      formatFlag: parsed.formatFlag,
      formatSetting: parsed.formatSetting,
      arrayCount: parsed.arrayCount,
      mipCount: parsed.mipCount,
      decodedSurfaces: surfaces.length,
      surfaces: surfaces.map(({ index, arrayLevel, mipLevel, width, height, format, channels, expectedBytes, compressedSize, dataOffset }) => ({
        index, arrayLevel, mipLevel, width, height, format, channels,
        expectedBytes, compressedSize, dataOffset,
      })),
      note: "Surface payloads are decompressed but remain in native layout; supply a local deswizzle/format decoder for pixel previews.",
    },
    surfaces,
  };
}

/**
 * Replaces every mip of one TXTG array level with native-layout surface bytes.
 * Compressed records must retain their original byte lengths to avoid moving
 * offsets or changing any header, surface table, or unrelated file data.
 */
export function replaceTxtgTexture(input, arrayLevel, replacementSurfaces, { decompress, compress } = {}) {
  if (typeof decompress !== "function" || typeof compress !== "function") {
    throw new Error("TXTG replacement needs the local Zstandard compressor and decompressor.");
  }
  const parsed = parseTxtg(input);
  if (!Number.isInteger(arrayLevel) || arrayLevel < 0 || arrayLevel >= parsed.arrayCount) {
    throw new RangeError(`TXTG array level ${arrayLevel} does not exist.`);
  }
  if (!Array.isArray(replacementSurfaces) || replacementSurfaces.length !== parsed.mipCount) {
    throw new Error(`TXTG replacement must include all ${parsed.mipCount} mip surfaces.`);
  }
  const output = new Uint8Array(parsed.bytes);
  for (let mipLevel = 0; mipLevel < parsed.mipCount; mipLevel += 1) {
    const surface = parsed.surfaceByKey.get(`${arrayLevel}:${mipLevel}`);
    const replacement = asBytes(replacementSurfaces[mipLevel]);
    let original = decompress(surface.compressedData, 0);
    if (original && !(original instanceof Uint8Array) && original.data instanceof Uint8Array) original = original.data;
    if (!(original instanceof Uint8Array) || original.length < surface.expectedBytes ||
        original.length > Math.min(MAX_TXTG_SURFACE_BYTES, surface.expectedBytes + 65_536)) {
      throw new Error(`TXTG surface ${surface.index + 1} expands to an invalid or unsafe byte count.`);
    }
    if (replacement.length !== original.length) {
      throw new Error(`TXTG array ${arrayLevel} mip ${mipLevel} must keep its ${original.length}-byte native surface layout.`);
    }
    const encoded = asBytes(compress(replacement));
    if (encoded.length !== surface.compressedSize) {
      throw new Error(`TXTG array ${arrayLevel} mip ${mipLevel} replacement compresses to ${encoded.length} bytes; its fixed slot is ${surface.compressedSize} bytes.`);
    }
    output.set(encoded, surface.dataOffset);
  }
  // Re-open and decompress the rebuilt records before returning the copy.
  decodeTxtg(output, { decompress });
  return output;
}

/**
 * Reads BCLIM files with the Nintendo 3DS CLIM/imag footer. The source app is
 * view-only for this format. ETC and uncompressed PICA formats are decoded;
 * other listed BCLIM enum values are rejected explicitly.
 */
export function decodeBclim(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  if (bytes.length < 40) throw new Error("The BCLIM file is too small.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const footer = bytes.length - 0x28;
  requireRange(bytes, footer, 40, "BCLIM footer");
  if (ascii.decode(bytes.subarray(footer, footer + 4)) !== "CLIM") {
    throw new Error("The file does not contain a BCLIM CLIM footer.");
  }
  const marker = view.getUint16(footer + 4, true);
  const littleEndian = marker === 0xfeff;
  if (!littleEndian && view.getUint16(footer + 4, false) !== 0xfeff) {
    throw new Error("The BCLIM byte-order marker is invalid.");
  }
  const headerSize = view.getUint16(footer + 6, littleEndian);
  if (headerSize < 20 || footer + headerSize + 20 > bytes.length) {
    throw new Error("The BCLIM header or imag block size is invalid.");
  }
  const image = footer + headerSize;
  if (ascii.decode(bytes.subarray(image, image + 4)) !== "imag") {
    throw new Error("The BCLIM imag image block is missing.");
  }
  const imageHeaderSize = view.getUint32(image + 4, littleEndian);
  const width = view.getUint16(image + 8, littleEndian);
  const height = view.getUint16(image + 10, littleEndian);
  const formatId = view.getUint8(image + 12);
  const flags = view.getUint8(image + 13);
  const alignment = view.getUint16(image + 14, littleEndian);
  const imageSize = view.getUint32(image + 16, littleEndian);
  validDimensions(width, height, "BCLIM");
  if (imageHeaderSize < 20 || image + imageHeaderSize > bytes.length ||
      !imageSize || imageSize > footer) {
    throw new Error("The BCLIM imag header or image data size is invalid.");
  }
  const formatNames = [
    "L8", "A8", "LA4", "LA8", "HiLo8", "RGB565", "RGBX8", "RGBA5551",
    "RGBA4", "RGBA8", "ETC1", "ETC1A4",
  ];
  if (formatId > 11 && formatId !== 18 && formatId !== 19) {
    throw new Error(`BCLIM format ${formatId} is not supported by the browser decoder.`);
  }
  const payload = bytes.subarray(0, imageSize);
  const ctrFormatId = formatId === 6 ? 9 : formatId;
  const decoded = decodeCtrPayload(payload, width, height, ctrFormatId);
  if (formatId === 6) {
    for (let pixel = 0; pixel < width * height; pixel += 1) decoded.rgba[pixel * 4 + 3] = 255;
  }
  return {
    ...decoded,
    metadata: {
      platform: "Nintendo 3DS",
      format: formatNames[formatId] || (formatId === 18 ? "L4" : "A4"),
      formatId,
      width,
      height,
      flags,
      alignment,
      imageSize,
      replacement: "not exposed by Switch Toolbox",
    },
  };
}

/**
 * Reads the single-image 3DS TEX layout used by Switch Toolbox. Mip-chain
 * interpretation is intentionally not claimed; these files preview only when
 * their first level is a recognized PICA format.
 */
export function decodeTex3ds(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  if (bytes.length < 0x80) throw new Error("The 3DS TEX file is smaller than its 0x80-byte header.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  const formatId = bytes[8];
  const mipCount = bytes[9];
  validDimensions(width, height, "3DS TEX");
  if (width > 0xffff || height > 0xffff) {
    throw new RangeError("3DS TEX dimensions exceed the safely supported PICA header range.");
  }
  if (!mipCount || mipCount > 32) throw new Error("The 3DS TEX mip count is invalid.");
  const format = texFormatMap.get(formatId);
  if (format === undefined) {
    throw new Error(`3DS TEX PICA format ${formatId} does not have a verified browser decoder.`);
  }
  const bitsPerPixel = texFormatBitsPerPixel.get(formatId);
  const storageWidth = Math.max(8, 2 ** Math.ceil(Math.log2(width)));
  const storageHeight = Math.max(8, 2 ** Math.ceil(Math.log2(height)));
  const requiredBytes = Math.ceil(storageWidth * storageHeight * bitsPerPixel / 8);
  requireRange(bytes, 0x80, requiredBytes, "3DS TEX base image payload");
  const payload = bytes.subarray(0x80);
  const decoded = decodeCtrPayload(payload, width, height, format);
  const nameBytes = bytes.subarray(12, 0x80);
  const terminator = nameBytes.indexOf(0);
  if (terminator < 0) throw new Error("The 3DS TEX name is not terminated within its header.");
  const name = ascii.decode(nameBytes.subarray(0, terminator));
  return {
    ...decoded,
    metadata: {
      platform: "Nintendo 3DS",
      format: decoded.format,
      formatId,
      width,
      height,
      mipCount,
      name,
      decodedLevels: 1,
      note: mipCount > 1 ? "Only the base image level is decoded." : "Single image level.",
    },
  };
}

function texLuminance(red, green, blue) {
  return Math.round((red * 299 + green * 587 + blue * 114) / 1000);
}

function texQuantize(value, maximum) {
  return Math.round(value * maximum / 255);
}

function encodeTex3dsUncompressed(rgba, width, height, formatId, requiredBytes) {
  const ctrFormat = texFormatMap.get(formatId);
  const bitsPerPixel = texFormatBitsPerPixel.get(formatId);
  const storageWidth = Math.max(8, 2 ** Math.ceil(Math.log2(width)));
  const storageHeight = Math.max(8, 2 ** Math.ceil(Math.log2(height)));
  const encoded = new Uint8Array(requiredBytes);
  let pixelIndex = 0;

  for (let tileY = 0; tileY < storageHeight; tileY += 8) {
    for (let tileX = 0; tileX < storageWidth; tileX += 8) {
      for (let pixel = 0; pixel < 64; pixel += 1) {
        const swizzled = SWIZZLE_8X8[pixel];
        const x = tileX + (swizzled & 7);
        const y = tileY + (swizzled >>> 3);
        const source = (Math.min(y, height - 1) * width + Math.min(x, width - 1)) * 4;
        const red = rgba[source];
        const green = rgba[source + 1];
        const blue = rgba[source + 2];
        const alpha = rgba[source + 3];
        const outputOffset = Math.floor(pixelIndex * bitsPerPixel / 8);
        const nibbleShift = (pixelIndex & 1) * 4;
        pixelIndex += 1;

        if (bitsPerPixel === 4) {
          const value = ctrFormat === 18
            ? texQuantize(texLuminance(red, green, blue), 15)
            : texQuantize(alpha, 15);
          encoded[outputOffset] |= value << nibbleShift;
          continue;
        }

        switch (ctrFormat) {
          case 0:
            encoded[outputOffset] = texLuminance(red, green, blue);
            break;
          case 1:
            encoded[outputOffset] = alpha;
            break;
          case 2:
            encoded[outputOffset] = (texQuantize(texLuminance(red, green, blue), 15) << 4) |
              texQuantize(alpha, 15);
            break;
          case 3:
            encoded[outputOffset] = alpha;
            encoded[outputOffset + 1] = texLuminance(red, green, blue);
            break;
          case 4:
            encoded[outputOffset] = green;
            encoded[outputOffset + 1] = red;
            break;
          case 5: {
            const word = texQuantize(red, 31) | (texQuantize(green, 63) << 5) |
              (texQuantize(blue, 31) << 11);
            encoded[outputOffset] = word & 0xff;
            encoded[outputOffset + 1] = word >>> 8;
            break;
          }
          case 7: {
            const word = (texQuantize(red, 31) << 1) | (texQuantize(green, 31) << 6) |
              (texQuantize(blue, 31) << 11) | (alpha >= 128 ? 1 : 0);
            encoded[outputOffset] = word & 0xff;
            encoded[outputOffset + 1] = word >>> 8;
            break;
          }
          case 8: {
            const word = (texQuantize(red, 15) << 4) | (texQuantize(green, 15) << 8) |
              (texQuantize(blue, 15) << 12) | texQuantize(alpha, 15);
            encoded[outputOffset] = word & 0xff;
            encoded[outputOffset + 1] = word >>> 8;
            break;
          }
          case 9:
            encoded.set(rgba.subarray(source, source + 4), outputOffset);
            break;
          default:
            throw new Error(`3DS TEX PICA format ${formatId} PNG replacement is not supported.`);
        }
      }
    }
  }
  return encoded;
}

/**
 * Replaces the base image of a raw 3DS TEX file in a same-sized copy.
 * Only mapped uncompressed PICA formats are encoded; ETC replacement requires
 * an encoder and is refused. Header bytes, mip data, and any trailing data stay
 * unchanged, and the returned file always has the original byte length.
 */
export function replaceTex3dsTextureFromRgba(input, rgbaInput) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  if (bytes.length < 0x80) throw new Error("The 3DS TEX file is smaller than its 0x80-byte header.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  const formatId = bytes[8];
  const mipCount = bytes[9];
  validDimensions(width, height, "3DS TEX");
  if (width > 0xffff || height > 0xffff) {
    throw new RangeError("3DS TEX dimensions exceed the safely supported PICA header range.");
  }
  if (!mipCount || mipCount > 32) throw new Error("The 3DS TEX mip count is invalid.");
  const format = texFormatMap.get(formatId);
  if (format === undefined) {
    throw new Error(`3DS TEX PICA format ${formatId} does not have a verified browser decoder.`);
  }
  if (formatId === 12 || formatId === 13) {
    throw new Error(`3DS TEX ${formatId === 12 ? "ETC1" : "ETC1A4"} replacement is not supported; an ETC encoder is not bundled.`);
  }
  const nameBytes = bytes.subarray(12, 0x80);
  if (nameBytes.indexOf(0) < 0) throw new Error("The 3DS TEX name is not terminated within its header.");

  const pixels = rgbaInput instanceof Uint8Array || rgbaInput instanceof Uint8ClampedArray
    ? rgbaInput
    : new Uint8Array(rgbaInput || 0);
  const expectedPixels = width * height * 4;
  if (!Number.isSafeInteger(expectedPixels) || pixels.length !== expectedPixels) {
    throw new Error(`PNG pixels must contain exactly ${width} × ${height} RGBA pixels.`);
  }

  const storageWidth = Math.max(8, 2 ** Math.ceil(Math.log2(width)));
  const storageHeight = Math.max(8, 2 ** Math.ceil(Math.log2(height)));
  const requiredBytes = Math.ceil(storageWidth * storageHeight * texFormatBitsPerPixel.get(formatId) / 8);
  requireRange(bytes, 0x80, requiredBytes, "3DS TEX base image payload");
  const payload = encodeTex3dsUncompressed(pixels, width, height, formatId, requiredBytes);
  if (payload.length !== requiredBytes || 0x80 + payload.length > bytes.length) {
    throw new Error("The replacement pixel payload does not fit the original 3DS TEX image data.");
  }

  const output = new Uint8Array(bytes);
  output.set(payload, 0x80);
  if (output.length !== bytes.length) {
    throw new Error("The replacement changed the original 3DS TEX file size.");
  }
  return output;
}

/**
 * Reads CTPK 3DS texture packages for single-face, mapped PICA formats.
 * Package rebuilding, face arrays, and non-PICA variants are not included.
 */
export function decodeCtpk(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  requireRange(bytes, 0, 0x20, "CTPK header");
  if (ascii.decode(bytes.subarray(0, 4)) !== "CTPK") throw new Error("The file does not contain a CTPK header.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4, true);
  const count = view.getUint16(6, true);
  const textureDataOffset = view.getUint32(8, true);
  const conversionInfoOffset = view.getUint32(16, true);
  if (!count || count > MAX_CTPK_TEXTURES) throw new RangeError("CTPK texture count is zero or exceeds the safe limit.");
  requireRange(bytes, 0x20, count * 32, "CTPK texture entries");
  requireRange(bytes, conversionInfoOffset, count * 4, "CTPK conversion records");
  if (textureDataOffset > bytes.length) throw new RangeError("CTPK texture data table points outside the file.");

  const textures = [];
  let totalPixels = 0;
  for (let index = 0; index < count; index += 1) {
    const entry = 0x20 + index * 32;
    const nameOffset = view.getUint32(entry, true);
    const imageSize = view.getUint32(entry + 4, true);
    const dataOffset = view.getUint32(entry + 8, true);
    const formatId = view.getUint32(entry + 12, true);
    const width = view.getUint16(entry + 16, true);
    const height = view.getUint16(entry + 18, true);
    const mipCount = bytes[entry + 20];
    const faceCount = view.getUint16(entry + 22, true);
    validDimensions(width, height, `CTPK texture ${index + 1}`);
    const ctrFormatId = texFormatMap.get(formatId);
    if (ctrFormatId === undefined) {
      throw new Error(`CTPK texture ${index + 1} PICA format ${formatId} does not have a verified browser decoder.`);
    }
    if (!mipCount || mipCount > 32) throw new Error(`CTPK texture ${index + 1} has an invalid mip count.`);
    if (faceCount > 1) {
      throw new Error(`CTPK texture ${index + 1} has ${faceCount} faces; only single-face textures are supported.`);
    }
    totalPixels += width * height;
    if (totalPixels > MAX_CTPK_TOTAL_PIXELS) throw new RangeError("CTPK previews exceed the aggregate pixel limit.");
    if (!imageSize) throw new Error(`CTPK texture ${index + 1} has no image payload.`);
    const absoluteDataOffset = textureDataOffset + dataOffset;
    requireRange(bytes, absoluteDataOffset, imageSize, `CTPK texture ${index + 1} image data`);

    let name = `texture-${index + 1}`;
    if (nameOffset) {
      requireRange(bytes, nameOffset, 1, `CTPK texture ${index + 1} name`);
      let end = nameOffset;
      while (end < bytes.length && bytes[end] !== 0 && end - nameOffset <= 1024) end += 1;
      if (end === bytes.length || end - nameOffset > 1024) {
        throw new Error(`CTPK texture ${index + 1} name is unterminated or too long.`);
      }
      name = utf8.decode(bytes.subarray(nameOffset, end)) || name;
    }
    const decoded = decodeCtrPayload(
      bytes.subarray(absoluteDataOffset, absoluteDataOffset + imageSize),
      width,
      height,
      ctrFormatId,
    );
    textures.push({
      index,
      name,
      width,
      height,
      formatId,
      format: decoded.format,
      mipCount,
      imageSize,
      decodedLevels: 1,
      rgba: decoded.rgba,
    });
  }
  return {
    format: "CTPK",
    metadata: {
      platform: "Nintendo 3DS",
      version,
      textureCount: count,
      textures: textures.map(({ index, name, width, height, format, formatId, mipCount, imageSize, decodedLevels }) => ({
        index, name, width, height, format, formatId, mipCount, imageSize, decodedLevels,
      })),
      note: "Single-face PICA previews only; package editing and face arrays are unsupported.",
    },
    textures,
  };
}

function readTgaPixel(bytes, offset, depth, grayscale, descriptor) {
  if (grayscale) {
    const gray = bytes[offset];
    return depth === 16
      ? [gray, gray, gray, bytes[offset + 1]]
      : [gray, gray, gray, 255];
  }
  if (depth === 16) {
    const value = bytes[offset] | (bytes[offset + 1] << 8);
    return [
      Math.round(((value >>> 10) & 31) * 255 / 31),
      Math.round(((value >>> 5) & 31) * 255 / 31),
      Math.round((value & 31) * 255 / 31),
      (descriptor & 0x0f) ? ((value & 0x8000) ? 255 : 0) : 255,
    ];
  }
  return [
    bytes[offset + 2], bytes[offset + 1], bytes[offset],
    depth === 32 && (descriptor & 0x0f) ? bytes[offset + 3] : 255,
  ];
}

/**
 * Decodes unpaletted true-color and grayscale TGA images (raw or RLE).
 * Indexed/color-mapped TGA and uncommon packed-depth variants remain unsupported.
 */
export function decodeTga(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  requireRange(bytes, 0, 18, "TGA header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idLength = bytes[0];
  const colorMapType = bytes[1];
  const imageType = bytes[2];
  const width = view.getUint16(12, true);
  const height = view.getUint16(14, true);
  const depth = bytes[16];
  const descriptor = bytes[17];
  const grayscale = imageType === 3 || imageType === 11;
  const rle = imageType === 10 || imageType === 11;
  if (descriptor & 0xc0) throw new Error("Interleaved TGA scanlines are not supported.");
  if (colorMapType !== 0) throw new Error("Color-mapped TGA images are not supported.");
  if (!(imageType === 2 || imageType === 3 || imageType === 10 || imageType === 11)) {
    throw new Error(`TGA image type ${imageType} is not supported.`);
  }
  if (grayscale ? ![8, 16].includes(depth) : ![16, 24, 32].includes(depth)) {
    throw new Error(`TGA pixel depth ${depth} is not supported for this image type.`);
  }
  const pixelCount = validDimensions(width, height, "TGA");
  const bytesPerPixel = depth >>> 3;
  let offset = 18 + idLength;
  requireRange(bytes, 0, offset, "TGA image identifier");
  const rgba = new Uint8Array(pixelCount * 4);
  let written = 0;

  const storePixel = (pixel) => {
    const fileX = written % width;
    const fileY = Math.floor(written / width);
    const x = (descriptor & 0x10) ? width - 1 - fileX : fileX;
    const y = (descriptor & 0x20) ? fileY : height - 1 - fileY;
    rgba.set(pixel, (y * width + x) * 4);
    written += 1;
  };

  if (!rle) {
    requireRange(bytes, offset, pixelCount * bytesPerPixel, "TGA pixel data");
    while (written < pixelCount) {
      storePixel(readTgaPixel(bytes, offset, depth, grayscale, descriptor));
      offset += bytesPerPixel;
    }
  } else {
    while (written < pixelCount) {
      requireRange(bytes, offset, 1, "TGA RLE packet");
      const packet = bytes[offset++];
      const count = (packet & 0x7f) + 1;
      if (written + count > pixelCount) throw new Error("A TGA RLE packet exceeds the declared image dimensions.");
      if (packet & 0x80) {
        requireRange(bytes, offset, bytesPerPixel, "TGA RLE pixel");
        const pixel = readTgaPixel(bytes, offset, depth, grayscale, descriptor);
        offset += bytesPerPixel;
        for (let index = 0; index < count; index += 1) storePixel(pixel);
      } else {
        requireRange(bytes, offset, count * bytesPerPixel, "TGA raw RLE packet");
        for (let index = 0; index < count; index += 1) {
          storePixel(readTgaPixel(bytes, offset, depth, grayscale, descriptor));
          offset += bytesPerPixel;
        }
      }
    }
  }
  return {
    width,
    height,
    rgba,
    metadata: {
      format: "TGA",
      imageType,
      depth,
      grayscale,
      rle,
      origin: `${descriptor & 0x20 ? "top" : "bottom"}-${descriptor & 0x10 ? "right" : "left"}`,
      colorMap: false,
    },
  };
}
