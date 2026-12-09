const text = new TextDecoder();
const MAX_PIXELS = 64 * 1024 * 1024;

function readFourCC(bytes, offset) {
  return text.decode(bytes.subarray(offset, offset + 4));
}

function requireRange(bytes, offset, length) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > bytes.length
  ) {
    throw new Error("The GTX decoder produced a truncated DDS texture.");
  }
}

function scaleMask(value, mask, fallback) {
  if (!mask) return fallback;
  const unsignedMask = mask >>> 0;
  const shift = 31 - Math.clz32(unsignedMask & -unsignedMask);
  const maximum = unsignedMask >>> shift;
  const component = ((value & unsignedMask) >>> shift) >>> 0;
  return Math.round((component * 255) / maximum);
}

function rgb565(value) {
  return [
    Math.round((((value >>> 11) & 31) * 255) / 31),
    Math.round((((value >>> 5) & 63) * 255) / 63),
    Math.round(((value & 31) * 255) / 31),
  ];
}

function colorPalette(view, offset, forceFourColors = false) {
  const first = view.getUint16(offset, true);
  const second = view.getUint16(offset + 2, true);
  const a = rgb565(first);
  const b = rgb565(second);
  const palette = [a, b];

  if (first > second || forceFourColors) {
    palette.push(a.map((channel, index) => Math.floor((2 * channel + b[index]) / 3)));
    palette.push(a.map((channel, index) => Math.floor((channel + 2 * b[index]) / 3)));
  } else {
    palette.push(a.map((channel, index) => Math.floor((channel + b[index]) / 2)));
    palette.push([0, 0, 0]);
  }
  return { palette, transparent: first <= second && !forceFourColors };
}

function decodeColorBlock(view, offset, rgba, width, height, blockX, blockY, forceFourColors = false) {
  const { palette, transparent } = colorPalette(view, offset, forceFourColors);
  const indexes = view.getUint32(offset + 4, true);
  for (let pixel = 0; pixel < 16; pixel += 1) {
    const x = blockX * 4 + (pixel & 3);
    const y = blockY * 4 + (pixel >> 2);
    if (x >= width || y >= height) continue;
    const colorIndex = (indexes >>> (pixel * 2)) & 3;
    const target = (y * width + x) * 4;
    const color = palette[colorIndex];
    rgba[target] = color[0];
    rgba[target + 1] = color[1];
    rgba[target + 2] = color[2];
    rgba[target + 3] = transparent && colorIndex === 3 ? 0 : 255;
  }
}

function decodeBc4Values(bytes, offset, signed = false) {
  let first = bytes[offset];
  let second = bytes[offset + 1];
  const convert = (value) => {
    if (!signed) return value;
    const snorm = value > 127 ? value - 256 : value;
    return Math.round((Math.max(-1, snorm / 127) + 1) * 127.5);
  };

  const a = convert(first);
  const b = convert(second);
  const palette = [a, b];
  if (signed) {
    const sa = first > 127 ? first - 256 : first;
    const sb = second > 127 ? second - 256 : second;
    if (sa > sb) {
      for (let index = 1; index <= 6; index += 1) {
        palette.push(convert(Math.round(((7 - index) * sa + index * sb) / 7) & 0xff));
      }
    } else {
      for (let index = 1; index <= 4; index += 1) {
        palette.push(convert(Math.round(((5 - index) * sa + index * sb) / 5) & 0xff));
      }
      palette.push(0);
      palette.push(255);
    }
  } else if (first > second) {
    for (let index = 1; index <= 6; index += 1) {
      palette.push(Math.floor(((7 - index) * first + index * second) / 7));
    }
  } else {
    for (let index = 1; index <= 4; index += 1) {
      palette.push(Math.floor(((5 - index) * first + index * second) / 5));
    }
    palette.push(0);
    palette.push(255);
  }

  let packedIndexes = 0n;
  for (let byte = 0; byte < 6; byte += 1) {
    packedIndexes |= BigInt(bytes[offset + 2 + byte]) << BigInt(byte * 8);
  }
  return Array.from({ length: 16 }, (_, pixel) => {
    const index = Number((packedIndexes >> BigInt(pixel * 3)) & 7n);
    return palette[index];
  });
}

function writeBlockChannel(values, rgba, width, height, blockX, blockY, channel) {
  for (let pixel = 0; pixel < 16; pixel += 1) {
    const x = blockX * 4 + (pixel & 3);
    const y = blockY * 4 + (pixel >> 2);
    if (x < width && y < height) {
      rgba[(y * width + x) * 4 + channel] = values[pixel];
    }
  }
}

function decodeBlocks(bytes, dataOffset, width, height, rgba, format) {
  const blockBytes = format === "DXT1" || format.startsWith("BC4") ? 8 : 16;
  const blocksWide = Math.ceil(width / 4);
  const blocksHigh = Math.ceil(height / 4);
  requireRange(bytes, dataOffset, blocksWide * blocksHigh * blockBytes);

  for (let by = 0; by < blocksHigh; by += 1) {
    for (let bx = 0; bx < blocksWide; bx += 1) {
      const offset = dataOffset + (by * blocksWide + bx) * blockBytes;
      if (format === "DXT1") {
        decodeColorBlock(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), offset, rgba, width, height, bx, by);
      } else if (format === "DXT3") {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        decodeColorBlock(view, offset + 8, rgba, width, height, bx, by, true);
        let alphaBits = 0n;
        for (let byte = 0; byte < 8; byte += 1) {
          alphaBits |= BigInt(bytes[offset + byte]) << BigInt(byte * 8);
        }
        for (let pixel = 0; pixel < 16; pixel += 1) {
          const x = bx * 4 + (pixel & 3);
          const y = by * 4 + (pixel >> 2);
          if (x < width && y < height) {
            rgba[(y * width + x) * 4 + 3] =
              Number((alphaBits >> BigInt(pixel * 4)) & 15n) * 17;
          }
        }
      } else if (format === "DXT5") {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        decodeColorBlock(view, offset + 8, rgba, width, height, bx, by, true);
        writeBlockChannel(decodeBc4Values(bytes, offset), rgba, width, height, bx, by, 3);
      } else if (format.startsWith("BC4")) {
        const red = decodeBc4Values(bytes, offset, format.endsWith("S"));
        for (let pixel = 0; pixel < 16; pixel += 1) {
          const x = bx * 4 + (pixel & 3);
          const y = by * 4 + (pixel >> 2);
          if (x >= width || y >= height) continue;
          const target = (y * width + x) * 4;
          rgba[target] = red[pixel];
          rgba[target + 1] = red[pixel];
          rgba[target + 2] = red[pixel];
          rgba[target + 3] = 255;
        }
      } else if (format.startsWith("BC5")) {
        const red = decodeBc4Values(bytes, offset, format.endsWith("S"));
        const green = decodeBc4Values(bytes, offset + 8, format.endsWith("S"));
        for (let pixel = 0; pixel < 16; pixel += 1) {
          const x = bx * 4 + (pixel & 3);
          const y = by * 4 + (pixel >> 2);
          if (x >= width || y >= height) continue;
          const target = (y * width + x) * 4;
          rgba[target] = red[pixel];
          rgba[target + 1] = green[pixel];
          rgba[target + 2] = 0;
          rgba[target + 3] = 255;
        }
      }
    }
  }
}

function decodeUncompressed(bytes, dataOffset, width, height, bitCount, masks, flags) {
  const bytesPerPixel = bitCount >> 3;
  if (!bytesPerPixel || ![1, 2, 3, 4].includes(bytesPerPixel)) {
    throw new Error(`Unsupported uncompressed DDS pixel size: ${bitCount} bits.`);
  }
  const pixelCount = width * height;
  requireRange(bytes, dataOffset, pixelCount * bytesPerPixel);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rgba = new Uint8Array(pixelCount * 4);
  const luminance = Boolean(flags & 0x20000);
  const alphaOnly = Boolean(flags & 0x2) && !luminance;

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = dataOffset + pixel * bytesPerPixel;
    let value;
    if (bytesPerPixel === 1) value = bytes[offset];
    else if (bytesPerPixel === 2) value = view.getUint16(offset, true);
    else if (bytesPerPixel === 3) {
      value = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
    } else value = view.getUint32(offset, true);

    const target = pixel * 4;
    if (luminance) {
      const gray = scaleMask(value, masks[0], 0);
      rgba[target] = rgba[target + 1] = rgba[target + 2] = gray;
      rgba[target + 3] = flags & 1 ? scaleMask(value, masks[1], 255) : 255;
    } else if (alphaOnly) {
      rgba[target] = rgba[target + 1] = rgba[target + 2] = 255;
      rgba[target + 3] = scaleMask(value, masks[0], 255);
    } else {
      rgba[target] = scaleMask(value, masks[0], 0);
      rgba[target + 1] = scaleMask(value, masks[1], 0);
      rgba[target + 2] = scaleMask(value, masks[2], 0);
      rgba[target + 3] = scaleMask(value, masks[3], 255);
    }
  }
  return rgba;
}

export function decodeDds(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  requireRange(bytes, 0, 128);
  if (readFourCC(bytes, 0) !== "DDS ") {
    throw new Error("The GTX decoder did not return a DDS texture.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== 124 || view.getUint32(76, true) !== 32) {
    throw new Error("The GTX decoder returned an invalid DDS header.");
  }
  const height = view.getUint32(12, true);
  const width = view.getUint32(16, true);
  const pixelCount = width * height;
  if (!width || !height || pixelCount > MAX_PIXELS) {
    throw new Error("The texture dimensions are invalid or too large to decode in this browser.");
  }

  const pixelFlags = view.getUint32(80, true);
  const fourCC = readFourCC(bytes, 84);
  let dataOffset = 128;
  let format = fourCC;
  if (fourCC === "DX10") {
    requireRange(bytes, 128, 20);
    const dxgiFormat = view.getUint32(128, true);
    format = ({ 80: "BC4U", 81: "BC4S", 83: "BC5U", 84: "BC5S" })[dxgiFormat];
    if (!format) throw new Error(`Unsupported DDS DX10 format: ${dxgiFormat}.`);
    dataOffset = 148;
  }

  const rgba = new Uint8Array(pixelCount * 4);
  if (["DXT1", "DXT3", "DXT5", "BC4U", "BC4S", "BC5U", "BC5S"].includes(format)) {
    decodeBlocks(bytes, dataOffset, width, height, rgba, format);
  } else {
    const bitCount = view.getUint32(88, true);
    const masks = [
      view.getUint32(92, true),
      view.getUint32(96, true),
      view.getUint32(100, true),
      view.getUint32(104, true),
    ];
    return { width, height, rgba: decodeUncompressed(bytes, dataOffset, width, height, bitCount, masks, pixelFlags) };
  }
  return { width, height, rgba };
}

export async function rgbaToPng(width, height, rgba) {
  let canvas;
  let context;
  if (typeof OffscreenCanvas !== "undefined") {
    canvas = new OffscreenCanvas(width, height);
    context = canvas.getContext("2d");
  } else {
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    context = canvas.getContext("2d");
  }
  if (!context) throw new Error("This browser could not create a texture canvas.");
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  const blob =
    typeof canvas.convertToBlob === "function"
      ? await canvas.convertToBlob({ type: "image/png" })
      : await new Promise((resolve, reject) => {
          canvas.toBlob((result) => {
            if (result) resolve(result);
            else reject(new Error("PNG encoding failed."));
          }, "image/png");
        });
  return new Uint8Array(await blob.arrayBuffer());
}
