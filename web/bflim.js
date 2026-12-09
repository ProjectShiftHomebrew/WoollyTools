const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();
const MAX_PIXELS = 32 * 1024 * 1024;

const SUPPORTED_FORMATS = new Map([
  [9, { name: "RGBA8", gx2: 0x1a }],
  [12, { name: "BC1", gx2: 0x31 }],
  [13, { name: "BC2", gx2: 0x32 }],
  [14, { name: "BC3", gx2: 0x33 }],
  [15, { name: "BC4 luminance", gx2: 0x34 }],
  [16, { name: "BC4 alpha", gx2: 0x34, alphaOnly: true }],
  [17, { name: "BC5", gx2: 0x35 }],
  [20, { name: "RGBA8 sRGB", gx2: 0x41a }],
  [21, { name: "BC1 sRGB", gx2: 0x431 }],
  [22, { name: "BC2 sRGB", gx2: 0x432 }],
  [23, { name: "BC3 sRGB", gx2: 0x433 }],
]);

function requireRange(bytes, offset, length, name) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > bytes.length
  ) {
    throw new Error(`The BFLIM file is truncated at ${name}.`);
  }
}

function writeAscii(bytes, offset, value) {
  bytes.set(textEncoder.encode(value), offset);
}

function writeBlockHeader(view, bytes, offset, type, payloadSize) {
  writeAscii(bytes, offset, "BLK{");
  view.setUint32(offset + 4, 32, false);
  view.setUint32(offset + 8, 1, false);
  view.setUint32(offset + 12, 0, false);
  view.setUint32(offset + 16, type, false);
  view.setUint32(offset + 20, payloadSize, false);
  view.setUint32(offset + 24, 0, false);
  view.setUint32(offset + 28, 0, false);
}

/**
 * Reads Wii U BFLIM image headers and wraps supported GX2 image payloads in a
 * minimal GFD container understood by the included GTX Extractor decoder.
 */
export function extractBflim(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 0x28 + 20) throw new Error("The BFLIM file is too small.");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerOffset = bytes.length - 0x28;
  requireRange(bytes, headerOffset, 20, "FLIM header");
  if (textDecoder.decode(bytes.subarray(headerOffset, headerOffset + 4)) !== "FLIM") {
    throw new Error("The file does not contain a Wii U FLIM header.");
  }
  const byteOrder = view.getUint16(headerOffset + 4, false);
  if (byteOrder !== 0xfeff) {
    throw new Error("This BFLIM byte order is not supported; the browser converter targets Wii U files.");
  }

  const headerSize = view.getUint16(headerOffset + 6, false);
  const declaredSize = view.getUint32(headerOffset + 12, false);
  if (headerSize < 20 || (declaredSize && declaredSize > bytes.length)) {
    throw new Error("The BFLIM header has invalid size fields.");
  }
  const imageOffset = headerOffset + headerSize;
  requireRange(bytes, imageOffset, 20, "imag block and image-size trailer");
  if (textDecoder.decode(bytes.subarray(imageOffset, imageOffset + 4)) !== "imag") {
    throw new Error("The BFLIM imag image block is missing.");
  }

  const imageHeaderSize = view.getUint32(imageOffset + 4, false);
  const width = view.getUint16(imageOffset + 8, false);
  const height = view.getUint16(imageOffset + 10, false);
  const alignment = view.getUint16(imageOffset + 12, false);
  const formatId = view.getUint8(imageOffset + 14);
  const flags = view.getUint8(imageOffset + 15);
  const imageDataSize = view.getUint32(bytes.length - 4, false);
  const tileMode = flags & 0x1f;
  const swizzle = ((flags >> 5) & 7) << 8;
  const format = SUPPORTED_FORMATS.get(formatId);

  if (imageHeaderSize < 16 || imageOffset + imageHeaderSize + 4 > bytes.length) {
    throw new Error("The BFLIM imag block size is invalid.");
  }
  if (!width || !height || width * height > MAX_PIXELS) {
    throw new Error("The BFLIM image dimensions are invalid or exceed the safe decoding limit.");
  }
  if (!format) {
    throw new Error(`BFLIM format ${formatId} is not supported by the current PNG decoder.`);
  }
  if (tileMode < 1 || tileMode > 16) {
    throw new Error(`BFLIM GX2 tile mode ${tileMode} is not supported.`);
  }
  if (!imageDataSize || imageDataSize > headerOffset) {
    throw new Error("The BFLIM image data size is invalid.");
  }
  requireRange(bytes, 0, imageDataSize, "image pixels");

  const imageData = bytes.subarray(0, imageDataSize);
  const surfacePayloadSize = 156;
  const surfaceBlockOffset = 32;
  const surfacePayloadOffset = surfaceBlockOffset + 32;
  const imageBlockOffset = surfaceBlockOffset + 32 + surfacePayloadSize;
  const gfd = new Uint8Array(imageBlockOffset + 32 + imageData.length);
  const gfdView = new DataView(gfd.buffer);

  writeAscii(gfd, 0, "Gfx2");
  [32, 6, 0, 2, 1, 0, 0].forEach((value, index) => {
    gfdView.setUint32(4 + index * 4, value, false);
  });

  writeBlockHeader(gfdView, gfd, surfaceBlockOffset, 0x0a, surfacePayloadSize);
  const surface = [
    1, width, height, 1, 1, format.gx2, 0, 1,
    imageData.length, 0, 0, 0, tileMode, swizzle, alignment || 4096, 0,
  ];
  surface.forEach((value, index) => {
    gfdView.setUint32(surfacePayloadOffset + index * 4, value, false);
  });
  const selectorsOffset = surfacePayloadOffset + 64 + 68;
  gfd.set([0, 1, 2, 3], selectorsOffset);

  writeBlockHeader(gfdView, gfd, imageBlockOffset, 0x0b, imageData.length);
  gfd.set(imageData, imageBlockOffset + 32);

  return {
    gtx: gfd,
    metadata: {
      format: "BFLIM",
      platform: "Wii U GX2",
      width,
      height,
      formatId,
      formatName: format.name,
      tileMode,
      swizzle,
      alignment: alignment || 4096,
      imageDataSize,
      alphaOnly: Boolean(format.alphaOnly),
    },
  };
}
