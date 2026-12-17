const text = new TextDecoder("ascii");
const MAX_PIXELS = 32 * 1024 * 1024;
let wasmEtc1TextureDecoder = null;
let wasmCtrUncompressedTextureDecoder = null;

export function setCtrEtc1TextureDecoder(decoder) {
  wasmEtc1TextureDecoder = typeof decoder === "function" ? decoder : null;
}

export function setCtrUncompressedTextureDecoder(decoder) {
  wasmCtrUncompressedTextureDecoder = typeof decoder === "function" ? decoder : null;
}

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
const ETC1_MODIFIERS = [
  [2, 8, -2, -8],
  [5, 17, -5, -17],
  [9, 29, -9, -29],
  [13, 42, -13, -42],
  [18, 60, -18, -60],
  [24, 80, -24, -80],
  [33, 106, -33, -106],
  [47, 183, -47, -183],
];

const FORMAT_INFO = new Map([
  [0, { name: "L8", bitsPerPixel: 8 }],
  [1, { name: "A8", bitsPerPixel: 8 }],
  [2, { name: "LA4", bitsPerPixel: 8 }],
  [3, { name: "LA8", bitsPerPixel: 16 }],
  [4, { name: "HiLo8", bitsPerPixel: 16 }],
  [5, { name: "RGB565", bitsPerPixel: 16 }],
  [6, { name: "BGRA8", bitsPerPixel: 32 }],
  [7, { name: "RGBA5551", bitsPerPixel: 16 }],
  [8, { name: "RGBA4", bitsPerPixel: 16 }],
  [9, { name: "RGBA8", bitsPerPixel: 32 }],
  [10, { name: "ETC1", bitsPerPixel: 4, etc: true }],
  [11, { name: "ETC1A4", bitsPerPixel: 8, etc: true, alpha: true }],
  [18, { name: "L4", bitsPerPixel: 4 }],
  [19, { name: "A4", bitsPerPixel: 4 }],
]);

function range(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`The 3DS BFLIM is truncated at ${label}.`);
  }
}

function nextPowerOfTwo(value) {
  let result = 1;
  while (result < value) result *= 2;
  return result;
}

function expand4(value) {
  return (value & 15) * 17;
}

function expand5(value) {
  return ((value & 31) << 3) | ((value & 31) >>> 2);
}

function expand6(value) {
  return ((value & 63) << 2) | ((value & 63) >>> 4);
}

function clampByte(value) {
  return Math.max(0, Math.min(255, value));
}

function etc1Pixel(selectors, high, x, y, table) {
  const index = x * 4 + y;
  const lsb = index < 8
    ? (selectors >>> (index + 24)) & 1
    : (selectors >>> (index + 8)) & 1;
  const msb = index < 8
    ? (selectors >>> (index + 8)) & 2
    : (selectors >>> (index - 8)) & 2;
  const modifier = ETC1_MODIFIERS[table][lsb + msb];
  const differential = Boolean(high & 0x02000000);
  let r1, g1, b1, r2, g2, b2;

  if (differential) {
    b1 = high & 0xf8;
    g1 = (high & 0x00f800) >>> 8;
    r1 = (high & 0xf80000) >>> 16;
    let db = high & 7;
    let dg = (high >>> 8) & 7;
    let dr = (high >>> 16) & 7;
    if (db & 4) db -= 8;
    if (dg & 4) dg -= 8;
    if (dr & 4) dr -= 8;
    b2 = (((b1 >>> 3) + db) << 3);
    g2 = (((g1 >>> 3) + dg) << 3);
    r2 = (((r1 >>> 3) + dr) << 3);
    b1 |= b1 >>> 5;
    g1 |= g1 >>> 5;
    r1 |= r1 >>> 5;
    b2 = expand5(b2 >>> 3);
    g2 = expand5(g2 >>> 3);
    r2 = expand5(r2 >>> 3);
  } else {
    b1 = high & 0xf0;
    g1 = (high & 0x00f000) >>> 8;
    r1 = (high & 0xf00000) >>> 16;
    b2 = (high & 0x0f) << 4;
    g2 = (high & 0x000f00) >>> 4;
    r2 = (high & 0x0f0000) >>> 12;
    b1 |= b1 >>> 4;
    g1 |= g1 >>> 4;
    r1 |= r1 >>> 4;
    b2 |= b2 >>> 4;
    g2 |= g2 >>> 4;
    r2 |= r2 >>> 4;
  }

  const flip = Boolean(high & 0x01000000);
  const firstHalf = flip ? y < 2 : x < 2;
  const r = firstHalf ? r1 : r2;
  const g = firstHalf ? g1 : g2;
  const b = firstHalf ? b1 : b2;
  return [
    clampByte(r + modifier),
    clampByte(g + modifier),
    clampByte(b + modifier),
  ];
}

function decodeEtcColorBlock(bytes, offset, alphaBytes, output, width, height, x0, y0) {
  const selectors = (
    (bytes[offset] * 0x1000000) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  ) >>> 0;
  const high = (
    (bytes[offset + 4] * 0x1000000) +
    (bytes[offset + 5] << 16) +
    (bytes[offset + 6] << 8) +
    bytes[offset + 7]
  ) >>> 0;
  const table1 = (high >>> 29) & 7;
  const table2 = (high >>> 26) & 7;
  const flip = Boolean(high & 0x01000000);
  const differential = Boolean(high & 0x02000000);
  if (differential) {
    const rb = ((high >>> 19) & 31) + sign3((high >>> 16) & 7);
    const gb = ((high >>> 11) & 31) + sign3((high >>> 8) & 7);
    const bb = ((high >>> 3) & 31) + sign3(high & 7);
    if (rb < 0 || rb > 31 || gb < 0 || gb > 31 || bb < 0 || bb > 31) {
      throw new Error("The ETC1 block has an invalid differential color endpoint.");
    }
  }

  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      const table = (flip ? y < 2 : x < 2) ? table1 : table2;
      const [r, g, b] = etc1Pixel(selectors, high, x, y, table);
      const outX = x0 + x;
      const outY = y0 + y;
      if (outX < 0 || outX >= width || outY < 0 || outY >= height) continue;
      const target = (outY * width + outX) * 4;
      output[target] = r;
      output[target + 1] = g;
      output[target + 2] = b;
      const alphaIndex = (x * 4 + y);
      const alpha = alphaBytes
        ? ((alphaBytes[alphaIndex >>> 1] >>> ((alphaIndex & 1) * 4)) & 15) * 17
        : 255;
      output[target + 3] = alpha;
    }
  }
}

function sign3(value) {
  return (value & 4) ? value - 8 : value;
}

function decodeEtc(bytes, width, height, storageWidth, storageHeight, format) {
  if (wasmEtc1TextureDecoder) {
    const decoded = wasmEtc1TextureDecoder(
      bytes,
      width,
      height,
      storageWidth,
      storageHeight,
      Boolean(format.alpha),
    );
    if (!(decoded instanceof Uint8Array) || decoded.length !== width * height * 4) {
      throw new Error("The local ETC1 decoder returned an invalid RGBA texture.");
    }
    return decoded;
  }

  const output = new Uint8Array(width * height * 4);
  let offset = 0;
  const blockBytes = format.alpha ? 16 : 8;
  for (let tileY = 0; tileY < storageHeight; tileY += 8) {
    for (let tileX = 0; tileX < storageWidth; tileX += 8) {
      for (let blockY = 0; blockY < 8; blockY += 4) {
        for (let blockX = 0; blockX < 8; blockX += 4) {
          const alphaBytes = format.alpha ? bytes.subarray(offset, offset + 8) : null;
          offset += format.alpha ? 8 : 0;
          decodeEtcColorBlock(bytes, offset, alphaBytes, output, width, height, tileX + blockX, tileY + blockY);
          offset += 8;
        }
      }
    }
  }
  if (offset !== bytes.length || bytes.length % blockBytes !== 0) {
    throw new Error("The ETC1 payload size does not match its padded texture dimensions.");
  }
  return output;
}

function decodeUncompressed(bytes, width, height, storageWidth, storageHeight, format, formatId) {
  if (wasmCtrUncompressedTextureDecoder) {
    const decoded = wasmCtrUncompressedTextureDecoder(
      bytes,
      width,
      height,
      storageWidth,
      storageHeight,
      formatId,
    );
    if (!(decoded instanceof Uint8Array) || decoded.length !== width * height * 4) {
      throw new Error("The local 3DS texture decoder returned an invalid RGBA image.");
    }
    return decoded;
  }

  const output = new Uint8Array(width * height * 4);
  const bitsPerPixel = format.bitsPerPixel;
  let pixelIndex = 0;
  for (let tileY = 0; tileY < storageHeight; tileY += 8) {
    for (let tileX = 0; tileX < storageWidth; tileX += 8) {
      for (let pixel = 0; pixel < 64; pixel += 1) {
        const swizzled = SWIZZLE_8X8[pixel];
        const x = tileX + (swizzled & 7);
        const y = tileY + (swizzled >>> 3);
        const inputOffset = Math.floor(pixelIndex * bitsPerPixel / 8);
        const nibbleShift = (pixelIndex & 1) * 4;
        pixelIndex += 1;
        if (x >= width || y >= height) continue;

        const targetY = y;
        const target = (targetY * width + x) * 4;
        const byte = bytes[inputOffset];
        const value = bitsPerPixel === 4 ? (byte >>> nibbleShift) & 15 : 0;
        switch (format.name) {
          case "L8":
            output.set([byte, byte, byte, 255], target);
            break;
          case "A8":
            output.set([255, 255, 255, byte], target);
            break;
          case "LA4": {
            const luma = expand4(byte >>> 4);
            output.set([luma, luma, luma, expand4(byte & 15)], target);
            break;
          }
          case "LA8":
            output.set([bytes[inputOffset + 1], bytes[inputOffset + 1], bytes[inputOffset + 1], byte], target);
            break;
          case "HiLo8":
            output.set([bytes[inputOffset + 1], byte, 0, 255], target);
            break;
          case "RGB565": {
            const word = byte | (bytes[inputOffset + 1] << 8);
            output.set([
              expand5((word >>> 0) & 31),
              expand6((word >>> 5) & 63),
              expand5((word >>> 11) & 31),
              255,
            ], target);
            break;
          }
          case "BGRA8":
            output.set([bytes[inputOffset + 2], bytes[inputOffset + 1], byte, bytes[inputOffset + 3]], target);
            break;
          case "RGBA5551": {
            const word = byte | (bytes[inputOffset + 1] << 8);
            output.set([
              expand5((word >>> 1) & 31),
              expand5((word >>> 6) & 31),
              expand5((word >>> 11) & 31),
              (word & 1) ? 255 : 0,
            ], target);
            break;
          }
          case "RGBA4": {
            const word = byte | (bytes[inputOffset + 1] << 8);
            output.set([
              expand4((word >>> 4) & 15),
              expand4((word >>> 8) & 15),
              expand4((word >>> 12) & 15),
              expand4(word & 15),
            ], target);
            break;
          }
          case "RGBA8":
            output.set(bytes.subarray(inputOffset, inputOffset + 4), target);
            break;
          case "L4": {
            const luma = expand4(value);
            output.set([luma, luma, luma, 255], target);
            break;
          }
          case "A4":
            output.set([255, 255, 255, expand4(value)], target);
            break;
          default:
            throw new Error(`3DS BFLIM format ${format.name} is not supported.`);
        }
      }
    }
  }
  return output;
}

function parseCtrBflimHeader(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 40) throw new Error("The 3DS BFLIM file is too small.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerOffset = bytes.length - 0x28;
  range(bytes, headerOffset, 20, "FLIM header");
  if (text.decode(bytes.subarray(headerOffset, headerOffset + 4)) !== "FLIM") {
    throw new Error("The file does not contain a BFLIM FLIM footer.");
  }
  if (view.getUint16(headerOffset + 4, true) !== 0xfeff) {
    throw new Error("This decoder targets little-endian Nintendo 3DS BFLIM files.");
  }
  const headerSize = view.getUint16(headerOffset + 6, true);
  if (headerSize < 20) throw new Error("The 3DS BFLIM header size is invalid.");
  const imageHeader = headerOffset + headerSize;
  range(bytes, imageHeader, 20, "imag header");
  if (text.decode(bytes.subarray(imageHeader, imageHeader + 4)) !== "imag") {
    throw new Error("The 3DS BFLIM imag block is missing.");
  }
  const imageHeaderSize = view.getUint32(imageHeader + 4, true);
  const width = view.getUint16(imageHeader + 8, true);
  const height = view.getUint16(imageHeader + 10, true);
  const alignment = view.getUint16(imageHeader + 12, true);
  const formatId = view.getUint8(imageHeader + 14);
  const flags = view.getUint8(imageHeader + 15);
  const imageSize = view.getUint32(bytes.length - 4, true);
  if (imageHeaderSize < 16 || imageHeader + imageHeaderSize + 4 > bytes.length ||
      !width || !height || width * height > MAX_PIXELS) {
    throw new Error("The 3DS BFLIM image header has invalid dimensions or sizes.");
  }
  const format = FORMAT_INFO.get(formatId);
  if (!format) throw new Error(`3DS BFLIM format ${formatId} is not supported by the browser decoder.`);
  const storageWidth = Math.max(8, nextPowerOfTwo(width));
  const storageHeight = Math.max(8, nextPowerOfTwo(height));
  const requiredBytes = Math.ceil(storageWidth * storageHeight * format.bitsPerPixel / 8);
  if (imageSize < requiredBytes) {
    throw new Error(
      `3DS BFLIM ${format.name} payload is too short: expected at least ${requiredBytes} bytes, found ${imageSize}.`,
    );
  }
  if (!imageSize || imageSize > headerOffset) {
    throw new Error("The 3DS BFLIM image data size is invalid.");
  }
  range(bytes, 0, imageSize, "image pixels");
  return {
    bytes,
    view,
    headerOffset,
    imageHeader,
    width,
    height,
    alignment,
    formatId,
    flags,
    imageSize,
    requiredBytes,
    storageWidth,
    storageHeight,
    format,
  };
}

function luminance(red, green, blue) {
  return Math.round((red * 299 + green * 587 + blue * 114) / 1000);
}

function quantize(value, maximum) {
  return Math.round((value * maximum) / 255);
}

function encodeCtrUncompressed(rgba, texture) {
  const { width, height, storageWidth, storageHeight, format, formatId } = texture;
  if (format.etc) {
    throw new Error(`3DS BFLIM ${format.name} PNG replacement is not supported; an ETC1 encoder is not bundled.`);
  }
  const encoded = new Uint8Array(Math.ceil(storageWidth * storageHeight * format.bitsPerPixel / 8));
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
        const outputOffset = Math.floor(pixelIndex * format.bitsPerPixel / 8);
        const nibbleShift = (pixelIndex & 1) * 4;
        pixelIndex += 1;

        if (format.bitsPerPixel === 4) {
          let nibble;
          if (formatId === 18) nibble = quantize(luminance(red, green, blue), 15);
          else if (formatId === 19) nibble = quantize(alpha, 15);
          else throw new Error(`3DS BFLIM ${format.name} PNG replacement is not supported.`);
          encoded[outputOffset] |= nibble << nibbleShift;
          continue;
        }

        switch (formatId) {
          case 0:
            encoded[outputOffset] = luminance(red, green, blue);
            break;
          case 1:
            encoded[outputOffset] = alpha;
            break;
          case 2:
            encoded[outputOffset] = (quantize(luminance(red, green, blue), 15) << 4) | quantize(alpha, 15);
            break;
          case 3:
            encoded[outputOffset] = alpha;
            encoded[outputOffset + 1] = luminance(red, green, blue);
            break;
          case 4:
            encoded[outputOffset] = green;
            encoded[outputOffset + 1] = red;
            break;
          case 5: {
            const word = quantize(red, 31) | (quantize(green, 63) << 5) | (quantize(blue, 31) << 11);
            encoded[outputOffset] = word & 0xff;
            encoded[outputOffset + 1] = word >>> 8;
            break;
          }
          case 6:
            encoded.set([blue, green, red, alpha], outputOffset);
            break;
          case 7: {
            const word = (quantize(red, 31) << 1) | (quantize(green, 31) << 6) |
              (quantize(blue, 31) << 11) | (alpha >= 128 ? 1 : 0);
            encoded[outputOffset] = word & 0xff;
            encoded[outputOffset + 1] = word >>> 8;
            break;
          }
          case 8: {
            const word = (quantize(red, 15) << 4) | (quantize(green, 15) << 8) |
              (quantize(blue, 15) << 12) | quantize(alpha, 15);
            encoded[outputOffset] = word & 0xff;
            encoded[outputOffset + 1] = word >>> 8;
            break;
          }
          case 9:
            encoded.set(rgba.subarray(source, source + 4), outputOffset);
            break;
          default:
            throw new Error(`3DS BFLIM ${format.name} PNG replacement is not supported.`);
        }
      }
    }
  }
  return encoded;
}

/**
 * Replaces supported uncompressed 3DS BFLIM pixels in a same-sized copy.
 * ETC1/ETC1A4 require a separate encoder and are rejected.
 */
export function replaceCtrBflimTextureFromRgba(input, rgba) {
  const texture = parseCtrBflimHeader(input);
  if (texture.format.etc) {
    throw new Error(`3DS BFLIM ${texture.format.name} PNG replacement is not supported; an ETC1 encoder is not bundled.`);
  }
  const pixels = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba || 0);
  const expected = texture.width * texture.height * 4;
  if (!Number.isSafeInteger(expected) || pixels.length !== expected) {
    throw new Error(`PNG pixels must contain exactly ${texture.width} × ${texture.height} RGBA pixels.`);
  }
  const payload = encodeCtrUncompressed(pixels, texture);
  if (payload.length !== texture.requiredBytes || payload.length > texture.imageSize) {
    throw new Error("The replacement pixel payload does not fit the original 3DS BFLIM image data.");
  }
  const output = new Uint8Array(texture.bytes);
  output.set(payload, 0);
  return output;
}

/**
 * Decodes CTR/PICA BFLIM resources from the supplied 3DS game dump.
 * Output is RGBA8 pixels in displayed orientation; the source archive is untouched.
 */
export function decodeCtrBflim(input) {
  const texture = parseCtrBflimHeader(input);
  const { bytes, width, height, alignment, formatId, flags,
    imageSize, storageWidth, storageHeight, format } = texture;
  const payload = bytes.subarray(0, imageSize);
  const rgba = format.etc
    ? decodeEtc(payload, width, height, storageWidth, storageHeight, format)
    : decodeUncompressed(payload, width, height, storageWidth, storageHeight, format, formatId);

  return {
    width,
    height,
    rgba,
    metadata: {
      platform: "Nintendo 3DS",
      formatId,
      format: format.name,
      alignment,
      flags,
      storageWidth,
      storageHeight,
      imageSize,
    },
  };
}
