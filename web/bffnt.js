import { decodeDds } from "./dds.js";

const textDecoder = new TextDecoder("utf-8");

function requireRange(bytes, offset, length, description) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > bytes.length
  ) {
    throw new Error(`The BFFNT file has a truncated ${description}.`);
  }
}

function signature(bytes, offset) {
  requireRange(bytes, offset, 4, "section signature");
  return textDecoder.decode(bytes.subarray(offset, offset + 4));
}

function safeText(bytes, offset, length) {
  requireRange(bytes, offset, length, "string");
  return textDecoder.decode(bytes.subarray(offset, offset + length));
}

/**
 * Parses BFFNT/BCFNT/BRFNT headers and extracts texture-sheet payloads as raw
 * data. Supported Wii U Cafe alpha/luminance and BC4 sheets can also be decoded.
 */
export function extractBffnt(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  requireRange(bytes, 0, 32, "header");
  const magic = signature(bytes, 0);
  if (!["FFNT", "CFNT", "RFNT", "TNFR"].includes(magic)) {
    throw new Error("This is not a recognized BFFNT/BCFNT/BRFNT font file.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom = view.getUint16(4, false);
  if (bom !== 0xfffe && bom !== 0xfeff) {
    throw new Error("The font byte-order marker is invalid.");
  }
  const littleEndian = bom === 0xfffe;
  const u16 = (offset) => {
    requireRange(bytes, offset, 2, "font header");
    return view.getUint16(offset, littleEndian);
  };
  const s16 = (offset) => {
    requireRange(bytes, offset, 2, "font header");
    return view.getInt16(offset, littleEndian);
  };
  const u32 = (offset) => {
    requireRange(bytes, offset, 4, "font header");
    return view.getUint32(offset, littleEndian);
  };
  const s8 = (offset) => {
    requireRange(bytes, offset, 1, "font section");
    return view.getInt8(offset);
  };
  const u8 = (offset) => {
    requireRange(bytes, offset, 1, "font section");
    return bytes[offset];
  };

  let headerSize;
  let version;
  let fileSize;
  let sectionCount;
  let platform;
  if (magic === "RFNT" || magic === "TNFR") {
    platform = "Wii";
    version = u16(6);
    fileSize = u32(8);
    headerSize = u16(12);
    sectionCount = u16(14);
  } else {
    headerSize = u16(6);
    version = u32(8);
    fileSize = u32(12);
    sectionCount = u16(16);
    platform = magic === "CFNT" ? "CTR" : littleEndian ? (version >= 0x04010000 ? "NX" : "CTR") : "Cafe";
  }
  if (sectionCount > 128) throw new Error("The font declares too many sections.");
  if (fileSize && fileSize > bytes.length) throw new Error("The font header declares a larger file than was uploaded.");
  if (sectionCount < 1) throw new Error("The font declares no sections.");
  const finf = headerSize;
  requireRange(bytes, finf, 32, "FINF section");
  if (signature(bytes, finf) !== "FINF") throw new Error("The font has no FINF information section.");
  const fontInfo = {
    type: u8(finf + 8),
    height: u8(finf + 9),
    width: u8(finf + 10),
    ascent: u8(finf + 11),
    lineFeed: u16(finf + 12),
    alterCharacterIndex: u16(finf + 14),
    defaultLeft: s8(finf + 16),
    defaultGlyphWidth: u8(finf + 17),
    defaultCharacterWidth: u8(finf + 18),
    characterEncoding: u8(finf + 19),
  };
  const tglpPointer = u32(finf + 20);
  if (tglpPointer < 8) throw new Error("The FINF section has an invalid TGLP pointer.");
  const tglp = tglpPointer - 8;
  requireRange(bytes, tglp, 36, "TGLP section");
  if (signature(bytes, tglp) !== "TGLP") throw new Error("The FINF TGLP pointer does not point to a TGLP section.");
  const tglpSize = u32(tglp + 4);
  requireRange(bytes, tglp, tglpSize, "TGLP section");
  const texture = {
    cellWidth: u8(tglp + 8),
    cellHeight: u8(tglp + 9),
    sheetCount: u8(tglp + 10),
    maxCharacterWidth: u8(tglp + 11),
    sheetSize: u32(tglp + 12),
    baseline: u16(tglp + 16),
    formatCode: u16(tglp + 18),
    cellsPerRow: u16(tglp + 20),
    cellsPerColumn: u16(tglp + 22),
    sheetWidth: u16(tglp + 24),
    sheetHeight: u16(tglp + 26),
    sheetDataOffset: u32(tglp + 28),
  };
  if (texture.sheetCount > 128 || texture.sheetWidth > 16384 || texture.sheetHeight > 16384) {
    throw new Error("The font texture dimensions exceed the safe export limits.");
  }

  const entries = [];
  if (texture.sheetDataOffset) {
    requireRange(bytes, texture.sheetDataOffset, 4, "texture sheet data");
    if (signature(bytes, texture.sheetDataOffset) === "BNTX") {
      requireRange(bytes, texture.sheetDataOffset, 0x20, "embedded BNTX header");
      const embeddedSize = new DataView(
        bytes.buffer,
        bytes.byteOffset + texture.sheetDataOffset + 0x1c,
        4,
      ).getUint32(0, true);
      requireRange(bytes, texture.sheetDataOffset, embeddedSize, "embedded BNTX texture");
      entries.push({ name: "sheet_0.bntx", data: bytes.subarray(texture.sheetDataOffset, texture.sheetDataOffset + embeddedSize) });
    } else {
      if (!texture.sheetSize) throw new Error("The font's texture sheet size is zero.");
      for (let index = 0; index < texture.sheetCount; index += 1) {
        const offset = texture.sheetDataOffset + index * texture.sheetSize;
        requireRange(bytes, offset, texture.sheetSize, `texture sheet ${index}`);
        entries.push({ name: `sheet_${index}.bin`, data: bytes.subarray(offset, offset + texture.sheetSize) });
      }
    }
  }

  const cmap = [];
  const cmapPointer = u32(finf + 28);
  if (cmapPointer >= 8) {
    let current = cmapPointer - 8;
    const visited = new Set();
    let cmapSections = 0;
    while (current && cmapSections < 128 && cmap.length < 1_000_000) {
      cmapSections += 1;
      requireRange(bytes, current, 16, "CMAP section");
      if (signature(bytes, current) !== "CMAP" || visited.has(current)) break;
      visited.add(current);
      const isNx = platform === "NX";
      const codeBegin = isNx ? u32(current + 8) : u16(current + 8);
      const codeEnd = isNx ? u32(current + 12) : u16(current + 10);
      const typeOffset = current + (isNx ? 16 : 12);
      const mapType = u16(typeOffset);
      const nextOffset = u32(typeOffset + 4);
      const dataOffset = typeOffset + 8;
      if (codeEnd >= codeBegin && codeEnd - codeBegin < 1_000_000) {
        if (mapType === 0) {
          const base = u16(dataOffset);
          for (let code = codeBegin; code <= codeEnd; code += 1) {
            cmap.push({
              codePoint: code,
              glyphIndex: code - codeBegin + base,
              mappingType: mapType,
              mappingOffset: dataOffset,
              mappingCodeBegin: codeBegin,
            });
          }
        } else if (mapType === 1) {
          requireRange(bytes, dataOffset, (codeEnd - codeBegin + 1) * 2, "CMAP table");
          for (let code = codeBegin; code <= codeEnd; code += 1) {
            const mappingOffset = dataOffset + (code - codeBegin) * 2;
            const glyphIndex = s16(mappingOffset);
            cmap.push({ codePoint: code, glyphIndex, mappingType: mapType, mappingOffset });
          }
        } else if (mapType === 2) {
          const count = u16(dataOffset);
          let position = dataOffset + 2 + (isNx ? 2 : 0);
          const entrySize = isNx ? 8 : 4;
          requireRange(bytes, position, count * entrySize, "CMAP scan table");
          for (let index = 0; index < count; index += 1) {
            const codePoint = isNx ? u32(position) : u16(position);
            const mappingOffset = position + (isNx ? 4 : 2);
            const glyphIndex = s16(mappingOffset);
            cmap.push({ codePoint, glyphIndex, mappingType: mapType, mappingOffset });
            position += entrySize;
          }
        }
      }
      current = nextOffset >= 8 ? nextOffset - 8 : 0;
    }
  }

  const widths = [];
  const cwdhPointer = u32(finf + 24);
  if (cwdhPointer >= 8) {
    let current = cwdhPointer - 8;
    const visited = new Set();
    while (current && widths.length < 1_000_000) {
      requireRange(bytes, current, 16, "CWDH section");
      if (signature(bytes, current) !== "CWDH" || visited.has(current)) break;
      visited.add(current);
      const first = u16(current + 8);
      const last = u16(current + 10);
      const nextOffset = u32(current + 12);
      if (last < first || last - first > 65535) break;
      let position = current + 16;
      requireRange(bytes, position, (last - first + 1) * 3, "CWDH width table");
      for (let glyphIndex = first; glyphIndex <= last; glyphIndex += 1) {
        widths.push({
          glyphIndex,
          left: s8(position),
          glyphWidth: u8(position + 1),
          characterWidth: u8(position + 2),
          fileOffset: position,
        });
        position += 3;
      }
      current = nextOffset >= 8 ? nextOffset - 8 : 0;
    }
  }

  const metadata = {
    format: "BFFNT",
    magic,
    platform,
    byteOrder: littleEndian ? "little-endian" : "big-endian",
    version: `0x${version.toString(16).padStart(8, "0")}`,
    declaredFileSize: fileSize,
    fontInfo,
    texture,
    characterMap: cmap,
    characterWidths: widths,
    sections: [
      { name: "FINF", offset: finf, size: u32(finf + 4) },
      { name: "TGLP", offset: tglp, size: tglpSize },
    ],
    textureExportNote: platform === "Cafe"
      ? "Raw Wii U texture sheets are included; supported linear alpha/luminance and BC4 sheets are also decoded to PNG."
      : platform === "NX"
        ? "Switch sheet data is an embedded BNTX container and is exported unchanged."
        : "Texture sheet bytes are exported unchanged; no PNG conversion is claimed.",
  };
  if (!entries.length) throw new Error("The font has no extractable texture-sheet data.");
  entries.unshift({ name: "metadata.json", data: new TextEncoder().encode(`${JSON.stringify(metadata, null, 2)}\n`) });
  return { metadata, entries };
}

export function encodeBffntEdits(input, edits) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const parsed = extractBffnt(bytes);
  const sourceInfo = parsed.metadata.fontInfo;
  const sourceWidths = parsed.metadata.characterWidths;
  const sourceMap = parsed.metadata.characterMap;
  const fontInfo = edits?.fontInfo;
  const characterWidths = edits?.characterWidths;
  const characterMap = edits?.characterMap;
  const infoKeys = Object.keys(sourceInfo);
  if (!fontInfo || typeof fontInfo !== "object" || Array.isArray(fontInfo) ||
      infoKeys.some((key) => !Object.hasOwn(fontInfo, key)) ||
      Object.keys(fontInfo).some((key) => !infoKeys.includes(key))) {
    throw new Error("BFFNT edits must keep the original font-information fields.");
  }
  if (!Array.isArray(characterWidths) || characterWidths.length !== sourceWidths.length) {
    throw new Error("BFFNT edits must keep the original character-width table and order.");
  }
  if (Object.keys(edits).some((key) => !["fontInfo", "characterWidths", "characterMap"].includes(key))) {
    throw new Error("BFFNT edit data contains unsupported fields.");
  }
  if (characterMap !== undefined &&
      (!Array.isArray(characterMap) || characterMap.length !== sourceMap.length)) {
    throw new Error("BFFNT edits must keep the original character-map rows and order.");
  }
  if (fontInfo.type !== sourceInfo.type || fontInfo.characterEncoding !== sourceInfo.characterEncoding) {
    throw new Error("BFFNT font type and character encoding cannot be changed.");
  }

  const rebuilt = bytes.slice();
  const view = new DataView(rebuilt.buffer, rebuilt.byteOffset, rebuilt.byteLength);
  const littleEndian = parsed.metadata.byteOrder === "little-endian";
  const finfOffset = parsed.metadata.sections.find((section) => section.name === "FINF")?.offset;
  if (!Number.isInteger(finfOffset)) throw new Error("BFFNT FINF section could not be located.");
  const unsigned = (value, maximum, label) => {
    if (!Number.isInteger(value) || value < 0 || value > maximum) {
      throw new Error(`${label} must be an integer from 0 to ${maximum}.`);
    }
    return value;
  };
  const signedByte = (value, label) => {
    if (!Number.isInteger(value) || value < -128 || value > 127) {
      throw new Error(`${label} must fit a signed 8-bit field.`);
    }
    return value;
  };
  for (const [key, offset] of [["height", 9], ["width", 10], ["ascent", 11]]) {
    view.setUint8(finfOffset + offset, unsigned(fontInfo[key], 0xff, `BFFNT ${key}`));
  }
  view.setUint16(finfOffset + 12, unsigned(fontInfo.lineFeed, 0xffff, "BFFNT line feed"), littleEndian);
  view.setUint16(
    finfOffset + 14,
    unsigned(fontInfo.alterCharacterIndex, 0xffff, "BFFNT alternate character index"),
    littleEndian,
  );
  view.setInt8(finfOffset + 16, signedByte(fontInfo.defaultLeft, "BFFNT default left bearing"));
  view.setUint8(finfOffset + 17, unsigned(fontInfo.defaultGlyphWidth, 0xff, "BFFNT default glyph width"));
  view.setUint8(finfOffset + 18, unsigned(fontInfo.defaultCharacterWidth, 0xff, "BFFNT default character width"));

  for (let index = 0; index < sourceWidths.length; index += 1) {
    const source = sourceWidths[index];
    const width = characterWidths[index];
    if (!width || Object.keys(width).some((key) =>
      !["glyphIndex", "left", "glyphWidth", "characterWidth"].includes(key)) ||
        width.glyphIndex !== source.glyphIndex) {
      throw new Error(`BFFNT character-width row ${index} identity and fields must remain unchanged.`);
    }
    const offset = source.fileOffset;
    view.setInt8(offset, signedByte(width.left, `BFFNT glyph ${source.glyphIndex} left bearing`));
    view.setUint8(offset + 1, unsigned(width.glyphWidth, 0xff, `BFFNT glyph ${source.glyphIndex} width`));
    view.setUint8(
      offset + 2,
      unsigned(width.characterWidth, 0xff, `BFFNT glyph ${source.glyphIndex} character width`),
    );
  }
  if (characterMap) {
    const rangeEdits = new Map();
    for (let index = 0; index < sourceMap.length; index += 1) {
      const source = sourceMap[index];
      const mapping = characterMap[index];
      if (!mapping || Object.keys(mapping).some((key) => !["codePoint", "glyphIndex"].includes(key)) ||
          mapping.codePoint !== source.codePoint) {
        throw new Error(`BFFNT character-map row ${index} code point and fields must remain unchanged.`);
      }
      if (source.mappingType === 0) {
        const base = mapping.glyphIndex - (source.codePoint - source.mappingCodeBegin);
        unsigned(base, 0xffff, `BFFNT character map U+${source.codePoint.toString(16)}`);
        const previous = rangeEdits.get(source.mappingOffset);
        if (previous !== undefined && previous !== base) {
          throw new Error("BFFNT sequential character maps can only shift their glyph range uniformly.");
        }
        rangeEdits.set(source.mappingOffset, base);
      } else if (source.mappingType === 1 || source.mappingType === 2) {
        if (!Number.isInteger(mapping.glyphIndex) ||
            (mapping.glyphIndex !== -1 && (mapping.glyphIndex < 0 || mapping.glyphIndex > 0x7fff))) {
          throw new Error(`BFFNT glyph index for U+${source.codePoint.toString(16)} must be -1 or a nonnegative signed 16-bit index.`);
        }
        view.setInt16(source.mappingOffset, mapping.glyphIndex, littleEndian);
      } else {
        throw new Error(`BFFNT character-map row ${index} uses an unsupported mapping type.`);
      }
    }
    for (const [offset, base] of rangeEdits) view.setUint16(offset, base, littleEndian);
  }
  return rebuilt;
}

export function updateBffntInspector(edits, glyphRowIndex, values) {
  const fontInfo = edits?.fontInfo;
  const widths = edits?.characterWidths;
  if (!fontInfo || typeof fontInfo !== "object" || !Array.isArray(widths) ||
      !Number.isInteger(glyphRowIndex) || glyphRowIndex < 0 || glyphRowIndex >= widths.length) {
    throw new Error("Select a valid BFFNT font and glyph-width row.");
  }
  const bounded = (value, minimum, maximum, label) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < minimum || number > maximum) {
      throw new RangeError(`${label} must be an integer from ${minimum} to ${maximum}.`);
    }
    return number;
  };
  const nextFontInfo = {
    height: bounded(values.height, 0, 0xff, "Font height"),
    width: bounded(values.width, 0, 0xff, "Font width"),
    ascent: bounded(values.ascent, 0, 0xff, "Font ascent"),
    lineFeed: bounded(values.lineFeed, 0, 0xffff, "Font line feed"),
    alterCharacterIndex: bounded(values.alterCharacterIndex, 0, 0xffff, "Alternate character index"),
    defaultLeft: bounded(values.defaultLeft, -0x80, 0x7f, "Default left bearing"),
    defaultGlyphWidth: bounded(values.defaultGlyphWidth, 0, 0xff, "Default glyph width"),
    defaultCharacterWidth: bounded(values.defaultCharacterWidth, 0, 0xff, "Default character width"),
  };
  const row = widths[glyphRowIndex];
  const nextWidth = {
    left: bounded(values.left, -0x80, 0x7f, "Glyph left bearing"),
    glyphWidth: bounded(values.glyphWidth, 0, 0xff, "Glyph width"),
    characterWidth: bounded(values.characterWidth, 0, 0xff, "Character advance"),
  };
  Object.assign(fontInfo, nextFontInfo);
  Object.assign(row, nextWidth);
  return { fontInfo, row };
}

export function updateBffntCharacterMapInspector(edits, mapRowIndex, glyphIndex, sourceMap) {
  const map = edits?.characterMap;
  if (!Array.isArray(map) || !Array.isArray(sourceMap) || map.length !== sourceMap.length ||
      !Number.isInteger(mapRowIndex) || mapRowIndex < 0 || mapRowIndex >= map.length) {
    throw new Error("Select an editable BFFNT character-map row.");
  }
  const selected = map[mapRowIndex];
  const source = sourceMap[mapRowIndex];
  if (!selected || !source || selected.codePoint !== source.codePoint) {
    throw new Error("The selected BFFNT mapping row no longer matches its source.");
  }
  const target = Number(glyphIndex);
  const updates = [];
  if (source.mappingType === 0) {
    if (!Number.isInteger(target) || target < 0 || target > 0xffff) {
      throw new RangeError("Sequential-map glyph indexes must be from 0 to 65535.");
    }
    const delta = target - Number(selected.glyphIndex);
    for (let index = 0; index < map.length; index += 1) {
      const sourceRow = sourceMap[index];
      const editedRow = map[index];
      if (sourceRow.mappingOffset !== source.mappingOffset || sourceRow.mappingType !== 0) continue;
      if (!editedRow || editedRow.codePoint !== sourceRow.codePoint ||
          !Number.isInteger(editedRow.glyphIndex)) {
        throw new Error("The sequential BFFNT map cannot be shifted because one of its rows changed.");
      }
      const nextGlyph = editedRow.glyphIndex + delta;
      if (!Number.isInteger(nextGlyph) || nextGlyph < 0 || nextGlyph > 0xffff) {
        throw new RangeError("Shifting this sequential map would exceed glyph indexes 0–65535.");
      }
      updates.push({ row: editedRow, glyphIndex: nextGlyph });
    }
  } else if (source.mappingType === 1 || source.mappingType === 2) {
    if (!Number.isInteger(target) || (target !== -1 && (target < 0 || target > 0x7fff))) {
      throw new RangeError("Direct BFFNT glyph indexes must be -1 or from 0 to 32767.");
    }
    updates.push({ row: selected, glyphIndex: target });
  } else {
    throw new Error("This BFFNT mapping type cannot be edited safely.");
  }
  for (const update of updates) update.row.glyphIndex = update.glyphIndex;
  return updates.length;
}

const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < table.length; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function pngCrc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = new TextEncoder().encode(type);
  const body = new Uint8Array(typeBytes.length + data.length);
  body.set(typeBytes);
  body.set(data, typeBytes.length);
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  chunk.set(body, 4);
  view.setUint32(8 + data.length, pngCrc32(body), false);
  return chunk;
}

function zlibStore(bytes) {
  const blockCount = Math.max(1, Math.ceil(bytes.length / 65_535));
  const output = new Uint8Array(2 + blockCount * 5 + bytes.length + 4);
  output[0] = 0x78;
  output[1] = 0x01;
  let outputOffset = 2;
  for (let offset = 0; offset < bytes.length || (bytes.length === 0 && offset === 0);) {
    const length = Math.min(65_535, bytes.length - offset);
    const final = offset + length >= bytes.length;
    output[outputOffset++] = final ? 1 : 0;
    output[outputOffset++] = length & 0xff;
    output[outputOffset++] = (length >>> 8) & 0xff;
    const inverse = (~length) & 0xffff;
    output[outputOffset++] = inverse & 0xff;
    output[outputOffset++] = (inverse >>> 8) & 0xff;
    output.set(bytes.subarray(offset, offset + length), outputOffset);
    outputOffset += length;
    offset += length;
    if (final) break;
  }
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65_521;
    b = (b + a) % 65_521;
  }
  new DataView(output.buffer).setUint32(outputOffset, ((b << 16) | a) >>> 0, false);
  return output;
}

function encodeRgbaPng(width, height, rgba) {
  if (!width || !height || width * height > 16_777_216 || rgba.length !== width * height * 4) {
    throw new Error("The decoded font sheet dimensions or pixel data are invalid.");
  }
  const stride = width * 4;
  const scanlines = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    scanlines.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlibStore(scanlines);
  const chunks = [PNG_SIGNATURE, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", new Uint8Array())];
  const result = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function bc4Dds(width, height, data) {
  const dds = new Uint8Array(148 + data.length);
  dds.set(new TextEncoder().encode("DDS "));
  const view = new DataView(dds.buffer);
  view.setUint32(4, 124, true);
  view.setUint32(8, 0x00081007, true);
  view.setUint32(12, height, true);
  view.setUint32(16, width, true);
  view.setUint32(20, data.length, true);
  view.setUint32(76, 32, true);
  view.setUint32(80, 4, true);
  dds.set(new TextEncoder().encode("DX10"), 84);
  view.setUint32(108, 0x1000, true);
  view.setUint32(128, 80, true);
  view.setUint32(132, 3, true);
  view.setUint32(140, 1, true);
  dds.set(data, 148);
  return dds;
}

function flipVertically(rgba, width, height) {
  const stride = width * 4;
  const output = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y += 1) {
    output.set(rgba.subarray(y * stride, (y + 1) * stride), (height - 1 - y) * stride);
  }
  return output;
}

// Cafe TGLP sheets use GX2 MODE_2D_TILED_THIN1, not linear rows.
// Specialized from the bundled GTX Addrlib address calculation (one slice,
// no MSAA, no bank swizzle). Keep unsupported small-surface modes explicit.
function untileCafeSheet(raw, width, height, bpp, compressed = false) {
  const columns = compressed ? Math.ceil(width / 4) : width;
  const rows = compressed ? Math.ceil(height / 4) : height;
  if (columns < 32 || rows < 16) throw new Error("Cafe font sheet requires an unimplemented small-surface tile mode.");
  const pitch = Math.ceil(columns / 32) * 32;
  const bytesPerElement = bpp / 8;
  const linear = new Uint8Array(columns * rows * bytesPerElement);
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const bits = bpp === 64
        ? [x & 1, y & 1, (x >> 1) & 1, (x >> 2) & 1, (y >> 1) & 1, (y >> 2) & 1]
        : [x & 1, (x >> 1) & 1, y & 1, (x >> 2) & 1, (y >> 1) & 1, (y >> 2) & 1];
      const pixel = bits.reduce((value, bit, index) => value | (bit << index), 0);
      const pipe = ((y >> 3) ^ (x >> 3)) & 1;
      const bank = (((y >> 5) ^ (x >> 3)) & 1) | ((((y >> 4) ^ (x >> 4)) & 1) << 1);
      const macro = Math.floor(x / 32) + (pitch / 32) * Math.floor(y / 16);
      const total = pixel * bytesPerElement + macro * 32 * 16 * bytesPerElement / 8;
      const source = (bank << 9) | (pipe << 8) | (total & 255) | ((total & ~255) << 3);
      if (source + bytesPerElement > raw.length) throw new Error("Cafe font tiled data is truncated.");
      linear.set(raw.subarray(source, source + bytesPerElement), (y * columns + x) * bytesPerElement);
    }
  }
  return linear;
}

function decodeCafeSheet(raw, texture, index) {
  const width = texture.sheetWidth;
  const height = texture.sheetHeight;
  const pixelCount = width * height;
  if (!width || !height || pixelCount > 16_777_216) {
    throw new Error(`Sheet ${index} dimensions exceed the PNG export limit.`);
  }
  const rgba = new Uint8Array(pixelCount * 4);
  const format = texture.formatCode;
  if (format === 12) {
    const decoded = decodeDds(bc4Dds(width, height, untileCafeSheet(raw, width, height, 64, true)));
    for (let offset = 0; offset < decoded.rgba.length; offset += 4) {
      const alpha = decoded.rgba[offset];
      decoded.rgba.set([255, 255, 255, alpha], offset);
    }
    return { rgba: flipVertically(decoded.rgba, width, height), width, height };
  }
  if (format === 0 || format === 14) raw = untileCafeSheet(raw, width, height, 32);
  const bytesPerPixel = ({ 0: 4, 14: 4, 1: 3, 5: 2, 7: 1, 8: 1 })[format];
  if (bytesPerPixel) {
    const expected = pixelCount * bytesPerPixel;
    if (raw.length < expected) throw new Error(`Sheet ${index} is shorter than its ${width}×${height} format requires.`);
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      const source = pixel * bytesPerPixel;
      const target = pixel * 4;
      if (format === 0 || format === 14) {
        rgba.set(raw.subarray(source, source + 4), target);
      } else if (format === 1) {
        rgba[target] = raw[source];
        rgba[target + 1] = raw[source + 1];
        rgba[target + 2] = raw[source + 2];
        rgba[target + 3] = 255;
      } else if (format === 5) {
        rgba[target] = rgba[target + 1] = rgba[target + 2] = raw[source];
        rgba[target + 3] = raw[source + 1];
      } else if (format === 7) {
        rgba[target] = rgba[target + 1] = rgba[target + 2] = raw[source];
        rgba[target + 3] = 255;
      } else {
        rgba[target] = rgba[target + 1] = rgba[target + 2] = 255;
        rgba[target + 3] = raw[source];
      }
    }
    return { rgba: flipVertically(rgba, width, height), width, height };
  }
  if (format === 10 || format === 11) {
    if (raw.length < Math.ceil(pixelCount / 2)) throw new Error(`Sheet ${index} is shorter than its 4-bit format requires.`);
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      const packed = raw[pixel >>> 1];
      const nibble = pixel & 1 ? packed & 0x0f : packed >>> 4;
      const value = nibble * 17;
      const target = pixel * 4;
      if (format === 10) {
        rgba[target] = rgba[target + 1] = rgba[target + 2] = value;
        rgba[target + 3] = 255;
      } else {
        rgba[target] = rgba[target + 1] = rgba[target + 2] = 255;
        rgba[target + 3] = value;
      }
    }
    return { rgba: flipVertically(rgba, width, height), width, height };
  }
  throw new Error(`BFFNT texture format ${format} is preserved as raw data but is not decoded to PNG.`);
}

export async function decodeBffntSheets(input, extracted = null) {
  const parsed = extracted || extractBffnt(input);
  const { metadata, entries } = parsed;
  if (metadata.platform !== "Cafe") {
    return { images: [], warnings: ["PNG conversion currently targets supported Wii U Cafe font sheets; embedded BNTX or other platforms remain raw."] };
  }
  const rawSheets = entries.filter((entry) => /^sheet_\d+\.bin$/i.test(entry.name));
  const images = [];
  const warnings = [];
  let totalPixels = 0;
  for (let index = 0; index < rawSheets.length; index += 1) {
    try {
      const pixels = metadata.texture.sheetWidth * metadata.texture.sheetHeight;
      if (totalPixels + pixels > 16_777_216) {
        warnings.push("PNG export stopped at the 16,777,216-pixel per-font safety limit; remaining raw sheets were preserved.");
        break;
      }
      const decoded = decodeCafeSheet(rawSheets[index].data, metadata.texture, index);
      totalPixels += decoded.width * decoded.height;
      images.push({
        name: rawSheets[index].name.replace(/\.bin$/i, ".png"),
        data: encodeRgbaPng(decoded.width, decoded.height, decoded.rgba),
        width: decoded.width,
        height: decoded.height,
        formatCode: metadata.texture.formatCode,
      });
    } catch (error) {
      warnings.push(`${rawSheets[index].name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!rawSheets.length) warnings.push("No raw Wii U Cafe font sheets were found to decode.");
  return { images, warnings };
}
