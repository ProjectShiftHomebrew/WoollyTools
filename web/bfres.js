const HEADER_SIZE = 0x6c;
const GROUP_NAMES = [
  "0_FMDL",
  "1_FTEX",
  "2_FSKA",
  "3_FSHU",
  "4_FSHU",
  "5_FSHU",
  "6_FTXP",
  "7_FVIS",
  "8_FVIS",
  "9_FSHA",
  "10_FSCN",
  "11_EmbeddedFiles",
];
const decoder = new TextDecoder();

function ensureRange(bytes, offset, length, label) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > bytes.length
  ) {
    throw new Error(`Invalid BFRES: ${label} points outside the file.`);
  }
}

function readU16(view, offset) {
  return view.getUint16(offset, false);
}

function readU32(view, offset) {
  return view.getUint32(offset, false);
}

function readI32(view, offset) {
  return view.getInt32(offset, false);
}

function readCString(bytes, offset) {
  ensureRange(bytes, offset, 1, "a string");
  const endLimit = Math.min(bytes.length, offset + 4096);
  let end = offset;
  while (end < endLimit && bytes[end] !== 0) end += 1;
  if (end === endLimit && end < bytes.length) {
    throw new Error("Invalid BFRES: a name is longer than 4096 bytes.");
  }
  return decoder.decode(bytes.subarray(offset, end));
}

function safeZipPath(name, fallback) {
  const parts = String(name || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..");
  return parts.length ? parts.join("/") : fallback;
}

function readGroup(bytes, view, index) {
  const offsetField = 0x20 + index * 4;
  const relativeOffset = readU32(view, offsetField);
  if (!relativeOffset) return null;

  const groupStart = offsetField + relativeOffset;
  ensureRange(bytes, groupStart, 24, `group ${index} header`);
  const nodeCount = readU32(view, groupStart + 4);
  if (nodeCount > 100000 || nodeCount > Math.floor((bytes.length - groupStart - 24) / 16)) {
    throw new Error(`Invalid BFRES: group ${index} has an invalid node count.`);
  }

  const nodes = [];
  for (let nodeIndex = 0; nodeIndex < nodeCount; nodeIndex += 1) {
    const nodeOffset = groupStart + 24 + nodeIndex * 16;
    ensureRange(bytes, nodeOffset, 16, `group ${index} node`);
    const nameOffset = readU32(view, nodeOffset + 8);
    const name = readCString(bytes, nodeOffset + 8 + nameOffset);
    const dataOffset = readI32(view, nodeOffset + 12);
    const dataStart = nodeOffset + 12 + dataOffset;

    nodes.push({ index: nodeIndex, nodeOffset, name, dataStart });
  }

  return { index, name: GROUP_NAMES[index], groupStart, nodes };
}

function nextStartAfter(sortedStarts, offset) {
  let low = 0;
  let high = sortedStarts.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (sortedStarts[middle] <= offset) low = middle + 1;
    else high = middle;
  }
  return sortedStarts[low];
}

function createBlock(view, bytes, cursor, type, dataSize, id = 0, typeIndex = 0) {
  bytes.set([0x42, 0x4c, 0x4b, 0x7b], cursor);
  cursor += 4;
  for (const value of [32, 1, 0, type, dataSize, id, typeIndex]) {
    view.setUint32(cursor, value, false);
    cursor += 4;
  }
  return cursor;
}

function createGtx(bytes, dataStart, version) {
  ensureRange(bytes, dataStart, 0xc0, "FTEX header");
  if (decoder.decode(bytes.subarray(dataStart, dataStart + 4)) !== "FTEX") {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const filenameField = version < 0x03000000 ? 164 : 168;
  const imageField = filenameField + 8;
  const mipmapField = filenameField + 12;
  const filenameOffset = readI32(view, dataStart + filenameField);
  const filename = readCString(bytes, dataStart + filenameField + filenameOffset);
  const imageSize = readU32(view, dataStart + 36);
  const mipmapSize = readU32(view, dataStart + 44);
  const imageDataStart = dataStart + imageField + readI32(view, dataStart + imageField);
  const mipmapDataStart = dataStart + mipmapField + readI32(view, dataStart + mipmapField);
  ensureRange(bytes, imageDataStart, imageSize, "FTEX image data");
  ensureRange(bytes, mipmapDataStart, mipmapSize, "FTEX mipmap data");

  const gtx = new Uint8Array(316 + imageSize + mipmapSize);
  const gtxView = new DataView(gtx.buffer);
  let cursor = 0;
  gtx.set([0x47, 0x66, 0x78, 0x32], cursor);
  cursor += 4;
  for (const value of [32, 7, 1, 2, 0, 0, 0]) {
    gtxView.setUint32(cursor, value, false);
    cursor += 4;
  }

  cursor = createBlock(gtxView, gtx, cursor, 11, 156);
  gtx.set(bytes.subarray(dataStart + 4, dataStart + 160), cursor);
  cursor += 156;

  cursor = createBlock(gtxView, gtx, cursor, 12, imageSize);
  gtx.set(bytes.subarray(imageDataStart, imageDataStart + imageSize), cursor);
  cursor += imageSize;

  cursor = createBlock(gtxView, gtx, cursor, 13, mipmapSize);
  gtx.set(bytes.subarray(mipmapDataStart, mipmapDataStart + mipmapSize), cursor);
  cursor += mipmapSize;

  createBlock(gtxView, gtx, cursor, 1, 0);
  return { filename, data: gtx };
}

export function readGtxTexturePayload(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  ensureRange(bytes, 0, 32, "GTX header");
  if (decoder.decode(bytes.subarray(0, 4)) !== "Gfx2") {
    throw new Error("Replacement texture is not a GTX/GFD file.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = readU32(view, 4);
  const majorVersion = readU32(view, 8);
  if (headerSize < 32 || headerSize > bytes.length || majorVersion < 6 || majorVersion > 7) {
    throw new Error("Replacement GTX has an unsupported header.");
  }

  let surface;
  let image;
  let mipmaps;
  let cursor = headerSize;
  while (cursor < bytes.length) {
    ensureRange(bytes, cursor, 32, "GTX block header");
    if (decoder.decode(bytes.subarray(cursor, cursor + 4)) !== "BLK{") {
      throw new Error("Replacement GTX contains an invalid block signature.");
    }
    const blockHeaderSize = readU32(view, cursor + 4);
    const type = readU32(view, cursor + 16);
    const payloadSize = readU32(view, cursor + 20);
    if (blockHeaderSize < 32) throw new Error("Replacement GTX has an invalid block header size.");
    const payloadStart = cursor + blockHeaderSize;
    ensureRange(bytes, payloadStart, payloadSize, "GTX block payload");

    if (type === 0x0b) {
      if (surface) throw new Error("Replacement GTX contains more than one surface.");
      ensureRange(bytes, payloadStart, 64, "GX2 surface descriptor");
      surface = Array.from({ length: 16 }, (_, index) =>
        readU32(view, payloadStart + index * 4),
      );
    } else if (type === 0x0c) {
      if (image) throw new Error("Replacement GTX contains more than one image payload.");
      image = bytes.slice(payloadStart, payloadStart + payloadSize);
    } else if (type === 0x0d) {
      if (mipmaps) throw new Error("Replacement GTX contains more than one mipmap payload.");
      mipmaps = bytes.slice(payloadStart, payloadStart + payloadSize);
    } else if (type === 1) {
      break;
    }
    cursor = payloadStart + payloadSize;
  }

  if (!surface || !image) throw new Error("Replacement GTX is missing its surface or image data.");
  return { surface, image, mipmaps: mipmaps || new Uint8Array() };
}

export function getBfresPngEncodingSettings(inputGtx) {
  const { surface, image, mipmaps } = readGtxTexturePayload(inputGtx);
  const format = {
    0x31: { kind: "BC1", srgb: false },
    0x431: { kind: "BC1", srgb: true },
    0x32: { kind: "BC2", srgb: false },
    0x432: { kind: "BC2", srgb: true },
    0x33: { kind: "BC3", srgb: false },
    0x433: { kind: "BC3", srgb: true },
    0x34: { kind: "BC4", srgb: false },
    0x35: { kind: "BC5", srgb: false },
  }[surface[5]];
  if (!format) {
    if (surface[5] === 0x234 || surface[5] === 0x235) {
      throw new Error("Signed BC4/BC5 PNG encoding is not supported; use a matching GTX replacement.");
    }
    throw new Error(`GX2 format 0x${surface[5].toString(16)} is not supported for PNG replacement.`);
  }
  if (surface[0] !== 1 || surface[3] !== 1) {
    throw new Error("PNG replacement supports only non-array 2D BFRES textures.");
  }
  if (!surface[1] || !surface[2] || surface[1] > 16_384 || surface[2] > 16_384 ||
      surface[1] * surface[2] > 16 * 1024 * 1024) {
    throw new Error("The BFRES texture dimensions are invalid or exceed the PNG replacement limit.");
  }
  const maxMipCount = Math.floor(Math.log2(Math.max(surface[1], surface[2]))) + 1;
  if (!surface[4] || surface[4] > Math.min(maxMipCount, 14)) {
    throw new Error("The BFRES texture declares an unsupported mip count for its dimensions.");
  }
  if (surface[12] < 1 || surface[12] > 16) {
    throw new Error("The BFRES texture uses an unsupported GX2 tile mode.");
  }
  if (surface[8] !== image.length || surface[10] !== mipmaps.length) {
    throw new Error("The BFRES GTX payload sizes do not match its GX2 surface descriptor.");
  }
  return {
    ...format,
    width: surface[1],
    height: surface[2],
    mipCount: surface[4],
    tileMode: surface[12],
    swizzle: (surface[13] >>> 8) & 7,
  };
}

/**
 * Replaces one texture's GX2 payload inside an existing BFRES while preserving
 * its model, resource tables, and all unrelated texture data.
 *
 * The replacement GTX must retain the source texture's dimensions, format,
 * mip layout, tile mode, and payload sizes; this prevents unsafe pointer edits.
 */
export function replaceBfresTexturePayload(inputBfres, textureName, replacementGtx) {
  const bytes = inputBfres instanceof Uint8Array ? inputBfres : new Uint8Array(inputBfres);
  ensureRange(bytes, 0, HEADER_SIZE, "header");
  if (decoder.decode(bytes.subarray(0, 4)) !== "FRES") {
    throw new Error("This file does not have a BFRES FRES header.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = readU32(view, 4);
  if (readU16(view, 8) !== 0xfeff) {
    throw new Error("This BFRES byte order is not supported by the texture replacer.");
  }

  const textureGroup = readGroup(bytes, view, 1);
  const textureNode = textureGroup?.nodes.find((node) => node.name === textureName);
  if (!textureNode) throw new Error(`BFRES texture "${textureName}" was not found.`);
  const dataStart = textureNode.dataStart;
  ensureRange(bytes, dataStart, 0xc0, `${textureName} FTEX header`);
  if (decoder.decode(bytes.subarray(dataStart, dataStart + 4)) !== "FTEX") {
    throw new Error(`BFRES texture "${textureName}" does not contain an FTEX header.`);
  }

  const replacement = readGtxTexturePayload(replacementGtx);
  const sourceSurface = Array.from({ length: 16 }, (_, index) =>
    readU32(view, dataStart + 4 + index * 4),
  );
  const requiredSurfaceFields = [0, 1, 2, 3, 4, 5, 6, 7, 12, 13, 14, 15];
  for (const field of requiredSurfaceFields) {
    if (replacement.surface[field] !== sourceSurface[field]) {
      throw new Error(
        `Replacement texture metadata differs from the source at GX2 surface field ${field}.`,
      );
    }
  }

  const imageSize = sourceSurface[8];
  const mipmapSize = sourceSurface[10];
  if (replacement.image.length !== imageSize || replacement.mipmaps.length !== mipmapSize) {
    throw new Error(
      `Replacement texture data size does not match the source (${replacement.image.length}/${imageSize} image bytes, ${replacement.mipmaps.length}/${mipmapSize} mipmap bytes).`,
    );
  }

  const filenameField = version < 0x03000000 ? 164 : 168;
  const imageField = filenameField + 8;
  const mipmapField = filenameField + 12;
  const imageStart = dataStart + imageField + readI32(view, dataStart + imageField);
  const mipmapStart = dataStart + mipmapField + readI32(view, dataStart + mipmapField);
  ensureRange(bytes, imageStart, imageSize, `${textureName} image payload`);
  ensureRange(bytes, mipmapStart, mipmapSize, `${textureName} mipmap payload`);

  const output = bytes.slice();
  output.set(replacement.image, imageStart);
  output.set(replacement.mipmaps, mipmapStart);
  return output;
}

/**
 * Extracts the indexed BFRES subfiles described by the supplied BFRES-Extractor
 * source. Files remain in the browser and are returned as ZIP-ready entries.
 */
export function extractBfres(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  ensureRange(bytes, 0, HEADER_SIZE, "header");
  if (decoder.decode(bytes.subarray(0, 4)) !== "FRES") {
    throw new Error("This file does not have a BFRES FRES header.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = readU32(view, 4);
  if (readU16(view, 8) !== 0xfeff) {
    throw new Error("This BFRES byte order is not supported by the supplied extractor.");
  }
  const groupLimit = version <= 16842759 ? 9 : version < 0x02020000 ? 11 : 12;
  const stringTableOffset = readU32(view, 0x1c);
  const groups = Array.from({ length: groupLimit }, (_, index) =>
    readGroup(bytes, view, index),
  );
  const normalNodes = groups
    .filter((group) => group && group.index < 11)
    .flatMap((group) => group.nodes);
  const textureNames = groups.find((group) => group?.index === 1)?.nodes.map((node) => node.name) || [];
  const normalStarts = normalNodes
    .map((node) => node.dataStart)
    .filter((offset) => offset >= 0 && offset < bytes.length)
    .sort((a, b) => a - b);
  const entries = [];
  const warnings = [];

  for (const group of groups) {
    if (!group) continue;
    for (const node of group.nodes) {
      if (group.index === 11) {
        ensureRange(bytes, node.dataStart, 8, "embedded data offset pair");
        const pairDataOffset = readU32(view, node.dataStart);
        const pairDataLength = readU32(view, node.dataStart + 4);
        const embeddedStart = HEADER_SIZE + pairDataOffset + node.index * 8;
        ensureRange(bytes, embeddedStart, pairDataLength, "embedded file");
        entries.push({
          name: `${group.name}/${safeZipPath(node.name, `unnamed_${node.index}`)}`,
          data: bytes.subarray(embeddedStart, embeddedStart + pairDataLength),
        });
        continue;
      }

      const nextStart = nextStartAfter(normalStarts, node.dataStart);
      const boundaries = [bytes.length];
      if (nextStart !== undefined) boundaries.push(nextStart);
      if (stringTableOffset > node.dataStart && stringTableOffset <= bytes.length) {
        boundaries.push(stringTableOffset);
      }
      const dataEnd = Math.min(...boundaries);
      const dataLength = dataEnd - node.dataStart;
      ensureRange(bytes, node.dataStart, dataLength, `${group.name} subfile`);

      const fileName = safeZipPath(node.name, `unnamed_${node.index}`);
      entries.push({
        name: `${group.name}/${fileName}`,
        data: bytes.subarray(node.dataStart, dataEnd),
      });

      if (group.index === 1) {
        try {
          const texture = createGtx(bytes, node.dataStart, version);
          if (texture) {
            const gtxName = safeZipPath(texture.filename, `texture_${node.index}`);
            const extension = /\.gtx$/i.test(gtxName) ? "" : ".gtx";
            entries.push({
              name: `${group.name}/${gtxName}${extension}`,
              data: texture.data,
            });
          }
        } catch (error) {
          warnings.push(
            `Skipped GTX conversion for ${fileName}: ${error.message || String(error)}`,
          );
        }
      }
    }
  }

  return {
    version,
    entries,
    groupCount: groups.filter((group) => group?.nodes.length).length,
    textureNames,
    warnings,
  };
}

export function findBfresTextureGtxEntry(parsed, textureName) {
  const names = Array.isArray(parsed?.textureNames) ? parsed.textureNames : [];
  const entries = Array.isArray(parsed?.entries) ? parsed.entries : [];
  const requested = String(textureName ?? "").replace(/\\/g, "/").split("/").at(-1).replace(/\.gtx$/i, "").toLocaleLowerCase("en-US");
  if (!requested) throw new Error("Choose a BFRES texture to export.");
  const textures = entries.filter((entry) =>
    entry?.data instanceof Uint8Array &&
    new TextDecoder("ascii").decode(entry.data.subarray(0, 4)) === "Gfx2");
  const exact = textures.find((entry) =>
    String(entry.name || "").replace(/\\/g, "/").split("/").at(-1).replace(/\.gtx$/i, "").toLocaleLowerCase("en-US") === requested);
  if (exact) return exact;
  const index = names.findIndex((name) => String(name).toLocaleLowerCase("en-US") === String(textureName).toLocaleLowerCase("en-US"));
  if (index >= 0 && textures.length === names.length) return textures[index];
  throw new Error(`Could not safely match ${textureName} to an extracted GTX texture.`);
}
