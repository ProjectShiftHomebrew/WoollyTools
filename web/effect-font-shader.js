const decoder = new TextDecoder("utf-8", { fatal: false });
const encoder = new TextEncoder();
const MAX_RECORDS = 100_000;
const MAX_SHADER_BYTES = 128 * 1024 * 1024;

function bytesOf(input) {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function ascii(bytes, offset, length = 4) {
  return decoder.decode(bytes.subarray(offset, offset + length));
}

function range(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`Invalid ${label} range.`);
  }
}

function readCString(bytes, offset, limit, label) {
  range(bytes, offset, 1, label);
  const endLimit = Math.min(bytes.length, offset + limit);
  let end = offset;
  while (end < endLimit && bytes[end] !== 0) end += 1;
  if (end === endLimit && (end === bytes.length || end - offset === limit)) {
    throw new Error(`Unterminated ${label}.`);
  }
  return { value: decoder.decode(bytes.subarray(offset, end)), end: end + (bytes[end] === 0 ? 1 : 0) };
}

function endianView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Read and safely update the editable table rows exposed by Switch Toolbox's EFCF editor. */
export function readEfct(input) {
  const bytes = bytesOf(input);
  range(bytes, 0, 16, "EFCF header");
  const magic = ascii(bytes, 0);
  if (magic !== "EFCF" && magic !== "EFCC") throw new Error("This is not an EFCF/EFCC effect table.");
  const littleEndian = magic === "EFCC";
  const view = endianView(bytes);
  const u16 = (offset) => view.getUint16(offset, littleEndian);
  const u32 = (offset) => view.getUint32(offset, littleEndian);
  const i32 = (offset) => view.getInt32(offset, littleEndian);
  const version = u32(4);
  const entryCount = u16(8);
  const stringCount = u16(10);
  const slotSpecificDataCount = u16(12);
  const reserved = u16(14);
  if (entryCount > MAX_RECORDS || stringCount > MAX_RECORDS) throw new Error("EFCF declares too many rows.");
  const entriesOffset = 16;
  const stringsOffset = entriesOffset + entryCount * 16;
  range(bytes, entriesOffset, entryCount * 16, "EFCF entry table");
  const entries = Array.from({ length: entryCount }, (_, index) => {
    const offset = entriesOffset + index * 16;
    return {
      activeTime: u32(offset),
      ptclStringSlot: i32(offset + 4) - 1,
      stringBankSlot: i32(offset + 8) - 1,
      slotSpecificPtclData: i32(offset + 12),
      fileOffset: offset,
    };
  });
  const strings = [];
  let cursor = stringsOffset;
  for (let index = 0; index < stringCount; index += 1) {
    const item = readCString(bytes, cursor, 1_000_000, `EFCF string ${index}`);
    strings.push(item.value);
    cursor = item.end;
    if (cursor & 1) cursor += 1;
    range(bytes, cursor, 0, "EFCF string alignment");
  }
  const displayEntries = entries.map((entry) => ({
    activeTime: entry.activeTime,
    ptclStringSlot: entry.ptclStringSlot,
    ptclName: strings[entry.ptclStringSlot] ?? null,
    stringBankSlot: entry.stringBankSlot,
    stringBankName: strings[entry.stringBankSlot] ?? null,
    slotSpecificPtclData: entry.slotSpecificPtclData,
  }));
  return {
    magic,
    version,
    byteOrder: littleEndian ? "little-endian" : "big-endian",
    slotSpecificDataCount,
    reserved,
    entries,
    strings,
    displayEntries,
    entriesOffset,
    trailingOffset: cursor,
  };
}

/** Edit only existing EFCF numeric rows, leaving strings, reserved data, and unknown bytes intact. */
export function writeEfctEdits(input, parsed, rows) {
  const source = bytesOf(input);
  const original = readEfct(source);
  if (original.magic !== parsed?.magic || original.entries.length !== parsed?.entries?.length ||
      JSON.stringify(original.strings) !== JSON.stringify(parsed.strings)) {
    throw new Error("EFCF edit metadata does not match the source table.");
  }
  if (!Array.isArray(rows) || rows.length !== original.entries.length) {
    throw new Error("EFCF edits must keep every original row and its order.");
  }
  const output = source.slice();
  const view = endianView(output);
  const littleEndian = original.magic === "EFCC";
  rows.forEach((row, index) => {
    const originalEntry = original.entries[index];
    if (!row || Object.keys(row).some((key) =>
      !["activeTime", "ptclStringSlot", "stringBankSlot", "slotSpecificPtclData"].includes(key))) {
      throw new Error(`EFCF row ${index} has unsupported fields.`);
    }
    const activeTime = row.activeTime;
    if (!Number.isInteger(activeTime) || activeTime < 0 || activeTime > 0xffffffff) {
      throw new RangeError(`EFCF row ${index} active time must fit an unsigned 32-bit field.`);
    }
    for (const [key, offset] of [["ptclStringSlot", 4], ["stringBankSlot", 8], ["slotSpecificPtclData", 12]]) {
      const value = row[key];
      if (!Number.isInteger(value) || value < -1 || value > 0x7ffffffe) {
        throw new RangeError(`EFCF row ${index} ${key} must fit its signed 32-bit index.`);
      }
      if (key !== "slotSpecificPtclData" && value >= parsed.strings.length) {
        throw new RangeError(`EFCF row ${index} ${key} does not reference an existing string.`);
      }
      if (key === "slotSpecificPtclData" && value < 0) {
        throw new RangeError(`EFCF row ${index} slot-specific data must be nonnegative.`);
      }
      view.setInt32(originalEntry.fileOffset + offset, key === "slotSpecificPtclData" ? value : value + 1, littleEndian);
    }
    view.setUint32(originalEntry.fileOffset, activeTime, littleEndian);
  });
  return output;
}

/** Split a Namco EFFN wrapper at its embedded VFXB particle payload. */
export function readEff(input) {
  const bytes = bytesOf(input);
  range(bytes, 0, 8, "EFF header");
  if (ascii(bytes, 0) !== "EFFN") throw new Error("This is not a Namco EFFN effect.");
  let payloadOffset = -1;
  for (let offset = 4; offset + 4 <= bytes.length; offset += 4) {
    if (ascii(bytes, offset) === "VFXB") {
      payloadOffset = offset;
      break;
    }
  }
  if (payloadOffset < 0) throw new Error("EFFN has no aligned VFXB particle payload.");
  return {
    signature: "EFFN",
    headerBytes: payloadOffset,
    payloadSignature: "VFXB",
    payloadBytes: bytes.length - payloadOffset,
    header: bytes.slice(0, payloadOffset),
    payload: bytes.slice(payloadOffset),
    note: "Switch Toolbox exports the embedded VFXB/PTCL child. Particle simulation is platform-specific; the embedded payload is preserved as raw bytes.",
  };
}

const BFTTF_KEYS = new Map([
  [0x1a879bd9, 2785117442],
  [0x1e1af836, 1231165446],
  [0xc1de68f3, 2364726489],
]);

function sfntKind(bytes) {
  const tag = ascii(bytes, 0);
  if (tag === "OTTO") return "OpenType CFF";
  if (tag === "true") return "TrueType";
  if (tag === "typ1") return "Type 1 OpenType";
  if (bytes.length >= 4 && endianView(bytes).getUint32(0, false) === 0x00010000) return "TrueType";
  throw new Error("Decrypted BFTTF payload is not a recognized OpenType/TrueType font.");
}

/** Decrypt BFTTF/BFOTF data for raw export and browser-side font preview consumers. */
export function decodeBfttf(input) {
  const bytes = bytesOf(input);
  range(bytes, 0, 12, "BFTTF header");
  const view = endianView(bytes);
  const key = BFTTF_KEYS.get(view.getUint32(0, true));
  if (key === undefined) throw new Error("This is not a recognized BFTTF/BFOTF file.");
  const declaredSize = (view.getUint32(4, false) ^ key) >>> 0;
  const encryptedSize = bytes.length - 8;
  if (!declaredSize || declaredSize > encryptedSize || encryptedSize % 4 !== 0) {
    throw new Error("BFTTF declares an invalid or truncated font payload.");
  }
  const decrypted = new Uint8Array(encryptedSize);
  const outputView = endianView(decrypted);
  for (let sourceOffset = 8; sourceOffset < bytes.length; sourceOffset += 4) {
    outputView.setUint32(sourceOffset - 8, (view.getUint32(sourceOffset, false) ^ key) >>> 0, false);
  }
  const font = decrypted.slice(0, declaredSize);
  return {
    magic: view.getUint32(0, true),
    key,
    declaredSize,
    fontKind: sfntKind(font),
    font,
    paddedBytes: encryptedSize - declaredSize,
    note: "The encrypted Cafe font is decrypted for unchanged raw font export. Rendering requires a browser OpenType font preview; no font editing is supported.",
  };
}

/** Read Namco's HBSS/RDHS shader directory and export its native shader payloads unchanged. */
export function readNushdb(input) {
  const bytes = bytesOf(input);
  range(bytes, 0, 40, "NUSHDB header");
  if (ascii(bytes, 0) !== "HBSS" || ascii(bytes, 16) !== "RDHS") {
    throw new Error("This is not a Namco NUSHDB (HBSS/RDHS) shader database.");
  }
  const view = endianView(bytes);
  const major = view.getUint16(20, true);
  const minor = view.getUint16(22, true);
  const programCount = Number(view.getBigUint64(32, true));
  if (!Number.isSafeInteger(programCount) || programCount > MAX_RECORDS) {
    throw new Error("NUSHDB declares too many shader programs.");
  }
  let cursor = 40;
  const programs = [];
  const entries = [];
  for (let index = 0; index < programCount; index += 1) {
    range(bytes, cursor, 48, `NUSHDB program ${index}`);
    const nameDelta = view.getBigInt64(cursor, true);
    if (nameDelta > BigInt(Number.MAX_SAFE_INTEGER) || nameDelta < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error(`NUSHDB program ${index} name pointer is unsafe.`);
    }
    const nameOffset = nameDelta === 0n ? -1 : cursor + Number(nameDelta);
    const name = nameOffset < 0 ? "" : readCString(bytes, nameOffset, 4096, `NUSHDB program ${index} name`).value;
    const type = view.getUint32(cursor + 12, true);
    const pointerField = cursor + 16;
    const pointerDelta = view.getBigInt64(pointerField, true);
    if (pointerDelta > BigInt(Number.MAX_SAFE_INTEGER) || pointerDelta < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error(`NUSHDB program ${index} offset is unsafe.`);
    }
    const sizeBig = view.getBigUint64(cursor + 24, true);
    if (sizeBig > BigInt(MAX_SHADER_BYTES)) throw new Error(`NUSHDB program ${index} exceeds the export limit.`);
    const size = Number(sizeBig);
    const dataOffset = pointerDelta === 0n ? 0 : pointerField + Number(pointerDelta);
    if (size && (dataOffset < 0 || dataOffset + size > bytes.length)) {
      throw new Error(`NUSHDB program ${index} payload points outside the file.`);
    }
    const stage = type === 0 ? "vertex" : type === 2 ? "fragment" : `platform-type-${type}`;
    const program = { name, type, stage, size, dataOffset };
    programs.push(program);
    if (size) entries.push({ name: `${name || `program_${index}`}.${stage}.bin`, data: bytes.slice(dataOffset, dataOffset + size) });
    cursor += 48;
  }
  return {
    metadata: {
      format: "NUSHDB shader database",
      signature: "HBSS/RDHS",
      version: `${major}.${minor}`,
      programCount,
      programs,
      note: "Program payloads are exported unchanged. Switch Toolbox's decompiler requires its native platform decoder; GPU shader rendering and recompilation are unsupported.",
    },
    entries,
  };
}

/** Inspect Switch Toolbox's SHARC source archive records; preserve source bytes without transcoding. */
export function readSharc(input) {
  const bytes = bytesOf(input);
  range(bytes, 0, 24, "SHARC header");
  if (ascii(bytes, 0) !== "AAHS") throw new Error("This is not an AAHS SHARC source archive.");
  const view = endianView(bytes);
  const version = view.getUint32(4, true);
  const declaredSize = view.getUint32(8, true);
  const fileNameLength = view.getUint32(16, true);
  if (declaredSize && declaredSize > bytes.length) throw new Error("SHARC declares a truncated file size.");
  range(bytes, 20, fileNameLength + 8, "SHARC name and tables");
  const name = decoder.decode(bytes.subarray(20, 20 + fileNameLength)).replace(/\0+$/, "");
  const fields = 20 + fileNameLength;
  const sourceRelative = view.getUint32(fields, true);
  const programCount = view.getUint32(fields + 4, true);
  if (programCount > MAX_RECORDS) throw new Error("SHARC declares too many programs.");
  let cursor = fields + 8;
  const programs = [];
  for (let index = 0; index < programCount; index += 1) {
    range(bytes, cursor, 8, `SHARC program ${index}`);
    const size = view.getUint32(cursor, true);
    const nameLength = view.getUint32(cursor + 4, true);
    if (size < 8 || size > bytes.length - cursor) throw new Error(`SHARC program ${index} section is invalid.`);
    const fixedBytes = version >= 13 ? 22 : 12;
    if (8 + fixedBytes + nameLength > size) throw new Error(`SHARC program ${index} name exceeds its section.`);
    const programNameOffset = cursor + 8 + fixedBytes;
    const programName = decoder.decode(bytes.subarray(programNameOffset, programNameOffset + nameLength)).replace(/\0+$/, "");
    programs.push({ name: programName, sectionOffset: cursor, sectionSize: size });
    cursor += size;
  }
  const sourceOffset = fields + sourceRelative;
  range(bytes, sourceOffset, 8, "SHARC source table");
  const sourceSectionSize = view.getUint32(sourceOffset, true);
  const sourceCount = view.getUint32(sourceOffset + 4, true);
  if (sourceCount > MAX_RECORDS || sourceSectionSize < 8 || sourceOffset + sourceSectionSize > bytes.length) {
    throw new Error("SHARC source table bounds are invalid.");
  }
  cursor = sourceOffset + 8;
  const sources = [];
  const entries = [];
  for (let index = 0; index < sourceCount; index += 1) {
    range(bytes, cursor, 16, `SHARC source ${index}`);
    const size = view.getUint32(cursor, true);
    const nameLength = view.getUint32(cursor + 4, true);
    const codeLength = view.getUint32(cursor + 8, true);
    if (size < 16 || cursor + size > sourceOffset + sourceSectionSize ||
        16 + nameLength + codeLength > size) throw new Error(`SHARC source ${index} section is invalid.`);
    const sourceName = decoder.decode(bytes.subarray(cursor + 16, cursor + 16 + nameLength)).replace(/\0+$/, "");
    const dataOffset = cursor + 16 + nameLength;
    sources.push({ name: sourceName, size: codeLength, offset: dataOffset });
    entries.push({ name: `${sourceName || `source_${index}`}.shift-jis.bin`, data: bytes.slice(dataOffset, dataOffset + codeLength) });
    cursor += size;
  }
  return {
    metadata: {
      format: "SHARC shader source archive",
      signature: "AAHS",
      version,
      declaredSize,
      name,
      programCount,
      programs,
      sourceCount,
      sources,
      note: "Switch Toolbox displays Shift-JIS source records and shader metadata. This browser reader exports source bytes unchanged; native GX2 programs are not translated or rendered.",
    },
    entries,
  };
}

const SHARCFB_TYPES = ["vertex", "fragment", "geometry"];

/** Inspect Wii U SHARCFB binary blocks; NX variants are identified but not misparsed. */
export function readSharcfb(input) {
  const bytes = bytesOf(input);
  range(bytes, 0, 24, "SHARCFB header");
  if (ascii(bytes, 0) !== "BAHS") throw new Error("This is not a BAHS SHARCFB binary archive.");
  const view = endianView(bytes);
  const version = view.getUint32(4, false);
  const declaredSize = view.getUint32(8, false);
  const bom = view.getUint32(12, false);
  if (bom !== 1 && bom !== 0) throw new Error("SHARCFB byte-order marker is invalid.");
  const littleEndian = bom === 0;
  const nameLength = view.getUint32(20, littleEndian);
  if (nameLength === 4096 || nameLength === 8192) {
    return {
      metadata: {
        format: "SHARCFB shader archive",
        signature: "BAHS",
        version,
        platform: "Nintendo Switch",
        variant: "NX",
        declaredSize,
        note: "This is the Switch Toolbox NX archive layout. The platform-specific variation table is recognized but not decoded or rebuilt here.",
      },
      entries: [],
    };
  }
  if (declaredSize && declaredSize > bytes.length) throw new Error("SHARCFB declares a truncated file size.");
  if (nameLength > 4096) throw new Error("SHARCFB name is too long.");
  range(bytes, 24, nameLength + 8, "SHARCFB name and sections");
  const name = decoder.decode(bytes.subarray(24, 24 + nameLength)).replace(/\0+$/, "");
  let cursor = 24 + nameLength;
  const binarySectionSize = view.getUint32(cursor, littleEndian);
  const binaryCount = view.getUint32(cursor + 4, littleEndian);
  if (binaryCount > MAX_RECORDS || binarySectionSize < 8 || cursor + binarySectionSize > bytes.length) {
    throw new Error("SHARCFB binary section bounds are invalid.");
  }
  cursor += 8;
  const binaries = [];
  const entries = [];
  for (let index = 0; index < binaryCount; index += 1) {
    range(bytes, cursor, 16, `SHARCFB binary ${index}`);
    const sectionSize = view.getUint32(cursor, littleEndian);
    const type = view.getUint32(cursor + 4, littleEndian);
    const dataOffset = view.getUint32(cursor + 8, littleEndian);
    const dataSize = view.getUint32(cursor + 12, littleEndian);
    if (sectionSize < 16 || cursor + sectionSize > 24 + nameLength + binarySectionSize ||
        dataSize > sectionSize - 16) throw new Error(`SHARCFB binary ${index} section is invalid.`);
    const stage = SHARCFB_TYPES[type] || `platform-type-${type}`;
    const absoluteDataOffset = cursor + 16;
    binaries.push({ index, stage, dataSize, sectionOffset: cursor, sectionSize });
    entries.push({ name: `shader_${index}_${stage}.bin`, data: bytes.slice(absoluteDataOffset, absoluteDataOffset + dataSize) });
    cursor += sectionSize;
  }
  const programTable = 24 + nameLength + binarySectionSize;
  range(bytes, programTable, 8, "SHARCFB program table");
  const programSectionSize = view.getUint32(programTable, littleEndian);
  const programCount = view.getUint32(programTable + 4, littleEndian);
  if (programCount > MAX_RECORDS || programSectionSize < 8 || programTable + programSectionSize > bytes.length) {
    throw new Error("SHARCFB program section bounds are invalid.");
  }
  cursor = programTable + 8;
  const programs = [];
  for (let index = 0; index < programCount; index += 1) {
    range(bytes, cursor, 16, `SHARCFB program ${index}`);
    const sectionSize = view.getUint32(cursor, littleEndian);
    const programNameLength = view.getUint32(cursor + 4, littleEndian);
    const type = view.getUint32(cursor + 8, false);
    const binaryIndex = view.getUint32(cursor + 12, littleEndian);
    if (sectionSize < 16 || cursor + sectionSize > programTable + programSectionSize ||
        16 + programNameLength > sectionSize) throw new Error(`SHARCFB program ${index} section is invalid.`);
    const programName = decoder.decode(bytes.subarray(cursor + 16, cursor + 16 + programNameLength)).replace(/\0+$/, "");
    const programStage = ({ 1: "vertex", 2: "fragment", 3: "compute", 4: "geometry" })[type] ||
      `platform-type-${type}`;
    programs.push({ name: programName, stage: programStage, binaryIndex });
    cursor += sectionSize;
  }
  return {
    metadata: {
      format: "SHARCFB shader archive",
      signature: "BAHS",
      version,
      platform: "Wii U",
      byteOrder: littleEndian ? "little-endian" : "big-endian",
      name,
      binaryCount,
      binaries,
      programCount,
      programs,
      note: "Native GX2 program bytes are exported unchanged. Shader recompilation and GPU rendering are unsupported; shader-program metadata is inspection-only.",
    },
    entries,
  };
}

/** Identify opaque NVN binaries without labeling native code as a rendered shader. */
export function inspectNvnShader(input) {
  const bytes = bytesOf(input);
  range(bytes, 0, 5, "NVNSH header");
  if (ascii(bytes, 0, 5) !== "NVNsh") throw new Error("This is not an NVNsh shader binary.");
  return {
    metadata: {
      format: "NVNSH shader binary",
      signature: "NVNsh",
      byteSize: bytes.length,
      note: "Switch Toolbox recognizes this native NVN binary but does not decode or edit its GPU program. The file remains available unchanged.",
    },
    entries: [],
  };
}

export function inspectSwitchBfsha(input) {
  const bytes = bytesOf(input);
  range(bytes, 0, 8, "BFSHA header");
  if (ascii(bytes, 0) !== "FSHA") throw new Error("This is not an FSHA shader archive.");
  const view = endianView(bytes);
  const marker = view.getUint32(4, true);
  if (marker !== 0x20202020) throw new Error("This is a Wii U FSHA archive, not a Switch BFSHA file.");
  return {
    metadata: {
      format: "BFSHA shader archive",
      signature: "FSHA",
      platform: "Nintendo Switch",
      byteSize: bytes.length,
      note: "Switch Toolbox opens Switch BFSHA models through its native BfshaLibrary. This file is identified but not decoded, edited, or translated to a browser shader.",
    },
    entries: [],
  };
}
