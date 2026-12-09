const decoder = new TextDecoder();
const MAX_OUTPUT_BYTES = 1024 * 1024 * 1024;
const MAX_ENTRIES = 250_000;

function assertRange(bytes, offset, length, label) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > bytes.length
  ) {
    throw new Error(`Invalid archive: ${label} is outside the file.`);
  }
}

function safePath(name, fallback) {
  const parts = String(name || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..");
  return parts.length ? parts.join("/") : fallback;
}

function readU16(view, offset, littleEndian) {
  return view.getUint16(offset, littleEndian);
}

function readU32(view, offset, littleEndian = false) {
  return view.getUint32(offset, littleEndian);
}

function parseSarc(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assertRange(bytes, 0, 0x20, "SARC header");
  if (decoder.decode(bytes.subarray(0, 4)) !== "SARC") {
    throw new Error("This is not a SARC archive.");
  }

  const bom = readU16(view, 6, false);
  if (bom !== 0xfeff && bom !== 0xfffe) {
    throw new Error("SARC has an unsupported byte-order marker.");
  }
  const littleEndian = bom === 0xfffe;
  const dataOffset = readU32(view, 12, littleEndian);
  if (decoder.decode(bytes.subarray(20, 24)) !== "SFAT") {
    throw new Error("SARC file table is missing.");
  }

  const sfatHeaderSize = readU16(view, 24, littleEndian);
  if (sfatHeaderSize < 8) {
    throw new Error("SARC file table has an invalid header size.");
  }
  const fileCount = readU16(view, 26, littleEndian);
  if (fileCount > MAX_ENTRIES) throw new Error("SARC contains too many entries.");
  const nodeStart = 20 + sfatHeaderSize;
  const stringTableHeader = nodeStart + fileCount * 16;
  assertRange(bytes, nodeStart, fileCount * 16, "SARC node table");
  assertRange(bytes, stringTableHeader, 8, "SARC filename table");
  if (decoder.decode(bytes.subarray(stringTableHeader, stringTableHeader + 4)) !== "SFNT") {
    throw new Error("SARC filename table is missing.");
  }
  const stringStart = stringTableHeader + 8;
  const entries = [];

  for (let index = 0; index < fileCount; index += 1) {
    const node = nodeStart + index * 16;
    const attributes = readU32(view, node + 4, littleEndian);
    const start = readU32(view, node + 8, littleEndian);
    const end = readU32(view, node + 12, littleEndian);
    if (end < start || dataOffset + end > bytes.length) {
      throw new Error(`SARC entry ${index + 1} has invalid data bounds.`);
    }

    let name = `file_${String(index + 1).padStart(5, "0")}.bin`;
    if (attributes & 0x01000000) {
      const nameOffset = stringStart + (attributes & 0x00ffffff) * 4;
      assertRange(bytes, nameOffset, 1, `SARC filename ${index + 1}`);
      let nameEnd = nameOffset;
      while (nameEnd < bytes.length && bytes[nameEnd] !== 0) nameEnd += 1;
      if (nameEnd === bytes.length) {
        throw new Error(`SARC filename ${index + 1} is not terminated.`);
      }
      name = decoder.decode(bytes.subarray(nameOffset, nameEnd));
    }

    entries.push({
      name: safePath(name, `file_${index + 1}.bin`),
      data: bytes.subarray(dataOffset + start, dataOffset + end),
    });
  }
  return entries;
}

export function decompressYaz0(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assertRange(bytes, 0, 16, "Yaz0 header");
  if (decoder.decode(bytes.subarray(0, 4)) !== "Yaz0") {
    throw new Error("This is not a Yaz0-compressed SZS file.");
  }
  const outputSize = readU32(view, 4);
  if (outputSize > MAX_OUTPUT_BYTES) {
    throw new Error("The expanded archive is over the 1 GiB browser limit.");
  }

  const output = new Uint8Array(outputSize);
  let inputOffset = 16;
  let outputOffset = 0;
  while (outputOffset < outputSize) {
    assertRange(bytes, inputOffset, 1, "Yaz0 control byte");
    const control = bytes[inputOffset++];
    for (let bit = 7; bit >= 0 && outputOffset < outputSize; bit -= 1) {
      if (control & (1 << bit)) {
        assertRange(bytes, inputOffset, 1, "Yaz0 literal");
        output[outputOffset++] = bytes[inputOffset++];
        continue;
      }

      assertRange(bytes, inputOffset, 2, "Yaz0 back-reference");
      const first = bytes[inputOffset++];
      const second = bytes[inputOffset++];
      const distance = ((first & 0x0f) << 8) | second;
      let length = first >> 4;
      if (length === 0) {
        assertRange(bytes, inputOffset, 1, "Yaz0 extended length");
        length = bytes[inputOffset++] + 0x12;
      } else {
        length += 2;
      }
      const sourceOffset = outputOffset - distance - 1;
      if (sourceOffset < 0 || outputOffset + length > outputSize) {
        throw new Error("Yaz0 contains an invalid back-reference.");
      }
      for (let copyIndex = 0; copyIndex < length; copyIndex += 1) {
        output[outputOffset++] = output[sourceOffset + copyIndex];
      }
    }
  }
  return output;
}

export function extractSarcFile(inputBytes) {
  let bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const magic = decoder.decode(bytes.subarray(0, 4));
  if (magic === "Yaz0") bytes = decompressYaz0(bytes);
  return parseSarc(bytes);
}

export function extractIpkFile(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assertRange(bytes, 0, 48, "IPK header");
  if (readU32(view, 0) !== 0x50ec12ba) {
    throw new Error("This is not a supported Rayman Origins IPK archive.");
  }
  const dataOffset = readU32(view, 12);
  const fileCount = readU32(view, 16);
  if (fileCount > MAX_ENTRIES) throw new Error("IPK contains too many entries.");
  let offset = 48;
  const entries = [];

  for (let index = 0; index < fileCount; index += 1) {
    assertRange(bytes, offset, 24, `IPK entry ${index + 1}`);
    offset += 4;
    const fileSize = readU32(view, offset);
    offset += 24;
    assertRange(bytes, offset, 8, `IPK entry ${index + 1} metadata`);
    const fileDataOffset = readU32(view, offset);
    offset += 4;
    const folderLength = readU32(view, offset);
    offset += 4;
    assertRange(bytes, offset, folderLength + 4, `IPK entry ${index + 1} folder name`);
    const folder = decoder.decode(bytes.subarray(offset, offset + folderLength));
    offset += folderLength;
    const nameLength = readU32(view, offset);
    offset += 4;
    assertRange(bytes, offset, nameLength + 8, `IPK entry ${index + 1} filename`);
    const name = decoder.decode(bytes.subarray(offset, offset + nameLength));
    offset += nameLength + 8;

    const absoluteDataOffset = dataOffset + fileDataOffset;
    assertRange(bytes, absoluteDataOffset, fileSize, `IPK entry ${index + 1} contents`);
    entries.push({
      name: safePath(`${folder}/${name}`, `file_${index + 1}.bin`),
      data: bytes.subarray(absoluteDataOffset, absoluteDataOffset + fileSize),
    });
  }
  return entries;
}

async function inflateZlib(bytes) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("RPX symbol reading needs a browser with DecompressionStream support.");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function readRpxSymbols(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assertRange(bytes, 0, 0x70, "RPX/RPL ELF header");
  if (
    readU32(view, 0) !== 0x7f454c46 ||
    readU16(view, 7, false) !== 0xcafe
  ) {
    throw new Error("This file does not have the expected Wii U RPX/RPL header.");
  }

  const sectionCount = readU16(view, 0x30, false);
  const sectionTable = readU32(view, 0x20, false);
  const sectionEntrySize = readU16(view, 0x2e, false) || 40;
  if (sectionCount > 4096 || sectionEntrySize < 16) {
    throw new Error("RPX/RPL has an invalid section table.");
  }
  assertRange(bytes, sectionTable, sectionCount * sectionEntrySize, "RPX/RPL section table");

  let symbolSection;
  for (let index = 0; index < sectionCount; index += 1) {
    const section = sectionTable + index * sectionEntrySize;
    if (readU32(view, section + 4, false) === 0xc0000000) {
      symbolSection = {
        offset: readU32(view, section + 8, false),
        size: readU32(view, section + 12, false),
      };
      break;
    }
  }
  if (!symbolSection || symbolSection.size < 5) {
    throw new Error("No compressed RPX/RPL symbol section was found.");
  }
  assertRange(bytes, symbolSection.offset, symbolSection.size, "RPX/RPL symbol data");
  const symbols = await inflateZlib(
    bytes.subarray(symbolSection.offset + 4, symbolSection.offset + symbolSection.size),
  );
  const symbolView = new DataView(symbols.buffer, symbols.byteOffset, symbols.byteLength);
  assertRange(symbols, 0, 4, "RPX/RPL symbol count");
  const count = readU32(symbolView, 0);
  if (count > 1_000_000) throw new Error("RPX/RPL symbol count is too large.");
  let offset = 8 + 8 * (count + 1);
  assertRange(symbols, offset, 0, "RPX/RPL symbol names");
  const names = [];
  for (let index = 0; index < count; index += 1) {
    let end = offset;
    while (end < symbols.length && symbols[end] !== 0) end += 1;
    if (end === symbols.length) throw new Error("RPX/RPL symbol table is truncated.");
    names.push(decoder.decode(symbols.subarray(offset, end)));
    offset = end + 1;
  }
  return names;
}
