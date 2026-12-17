const GX_FORMATS = Object.freeze({
  0: "I4",
  1: "I8",
  2: "IA4",
  3: "IA8",
  4: "RGB565",
  5: "RGB5A3",
  6: "RGBA8",
  8: "C4",
  9: "C8",
  10: "C14X2",
  14: "CMPR",
});

const PALETTE_FORMATS = new Set([8, 9, 10]);
let textureDecoder = null;

export function setGxTextureDecoder(decoder) {
  if (decoder !== null && typeof decoder !== "function") {
    throw new TypeError("The GX texture decoder must be a function or null.");
  }
  textureDecoder = decoder;
}

/**
 * Decode one classic GameCube/Wii GX texture payload for a browser preview.
 * Unknown and palette-indexed formats deliberately return raw status.
 */
export function decodeGxTexturePreview(input, {
  width,
  height,
  storageWidth = width,
  storageHeight = height,
  format,
}) {
  const name = GX_FORMATS[format] || `unknown ${format}`;
  if (!GX_FORMATS[format] || PALETTE_FORMATS.has(format)) {
    return {
      status: "raw",
      format: name,
      width,
      height,
      rgba: null,
      note: PALETTE_FORMATS.has(format)
        ? `${name} needs an external palette; this texture stays raw.`
        : `GX format ${format} is unsupported; this texture stays raw.`,
    };
  }
  if (!textureDecoder) {
    throw new Error("The offline GameCube/Wii GX texture decoder is not initialized.");
  }
  const rgba = textureDecoder(input, width, height, storageWidth, storageHeight, format);
  return { status: "preview", format: name, width, height, rgba };
}
