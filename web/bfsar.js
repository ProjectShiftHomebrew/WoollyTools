import { readNintendoAudio } from "./nintendo-audio.js";

const decoder = new TextDecoder("ascii");
const SECTION_NAMES = new Map([
  [0x2000, "STRG"],
  [0x2001, "INFO"],
  [0x2002, "FILE"],
]);
const MAX_SECTIONS = 512;

function requireRange(bytes, offset, length, label) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > bytes.length
  ) {
    throw new Error(`The BFSAR file is truncated at ${label}.`);
  }
}

function appendToFileSection({
  bytes,
  fileSection,
  sections,
  payloadReferenceOffset,
  payloadSizeOffset,
  replacement,
  littleEndian,
  declaredSize,
  formatName,
  isSupportedSection,
}) {
  if (
    !fileSection ||
    declaredSize !== bytes.length ||
    fileSection.sectionHeaderSize !== fileSection.size ||
    fileSection.offset + fileSection.size > declaredSize
  ) {
    throw new RangeError(`The ${formatName} layout cannot be relocated safely.`);
  }

  const ordered = [...sections].sort((a, b) => a.offset - b.offset);
  for (let index = 0; index < ordered.length; index += 1) {
    const section = ordered[index];
    if (
      !isSupportedSection(section) ||
      section.sectionHeaderSize !== section.size ||
      (index > 0 && ordered[index - 1].offset + ordered[index - 1].size > section.offset)
    ) {
      throw new RangeError(`The ${formatName} layout cannot be relocated safely.`);
    }
  }
  if (!sections.includes(fileSection)) {
    throw new RangeError(`The ${formatName} layout cannot be relocated safely.`);
  }

  const insertionOffset = fileSection.offset + fileSection.size;
  if (sections.some((section) => section !== fileSection && section.offset < insertionOffset && section.offset + section.size > fileSection.offset)) {
    throw new RangeError(`The ${formatName} layout cannot be relocated safely.`);
  }
  const shiftedSections = sections.filter((section) => section.offset >= insertionOffset);
  const payloadOffset = Math.ceil(insertionOffset / 0x20) * 0x20;
  const addedSize = Math.ceil((payloadOffset - insertionOffset + replacement.length) / 0x20) * 0x20;
  const nextFileSectionSize = fileSection.size + addedSize;
  if (
    !Number.isSafeInteger(addedSize) ||
    payloadOffset - (fileSection.offset + 8) > 0xffffffff ||
    nextFileSectionSize > 0xffffffff ||
    bytes.length + addedSize > 0xffffffff
  ) {
    throw new RangeError(`The rebuilt ${formatName} would exceed its 32-bit addressable size.`);
  }

  const output = new Uint8Array(bytes.length + addedSize);
  output.set(bytes.subarray(0, insertionOffset));
  output.set(bytes.subarray(insertionOffset), insertionOffset + addedSize);
  output.set(replacement, payloadOffset);
  const view = new DataView(output.buffer);
  const adjustedReferenceOffset = payloadReferenceOffset >= insertionOffset
    ? payloadReferenceOffset + addedSize
    : payloadReferenceOffset;
  const adjustedSizeOffset = payloadSizeOffset >= insertionOffset
    ? payloadSizeOffset + addedSize
    : payloadSizeOffset;
  view.setUint32(adjustedReferenceOffset, payloadOffset - (fileSection.offset + 8), littleEndian);
  view.setUint32(adjustedSizeOffset, replacement.length, littleEndian);
  view.setUint32(fileSection.entryOffset + 8, nextFileSectionSize, littleEndian);
  view.setUint32(fileSection.offset + 4, nextFileSectionSize, littleEndian);
  for (const section of shiftedSections) {
    view.setUint32(section.entryOffset + 4, section.offset + addedSize, littleEndian);
  }
  view.setUint32(12, output.length, littleEndian);
  return output;
}

/**
 * Splits the outer Wii U Cafe sound-archive sections. Sound-wave entries are
 * not decoded here; the source archive remains available for reconstruction.
 */
export function extractBfsarSections(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  requireRange(bytes, 0, 20, "header");
  if (decoder.decode(bytes.subarray(0, 4)) !== "FSAR") {
    throw new Error("This is not a BFSAR sound archive (expected FSAR).");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom = view.getUint16(4, false);
  if (bom !== 0xfeff && bom !== 0xfffe) {
    throw new Error("The BFSAR byte-order marker is invalid.");
  }
  const littleEndian = bom === 0xfffe;
  const u16 = (offset) => {
    requireRange(bytes, offset, 2, "header");
    return view.getUint16(offset, littleEndian);
  };
  const u32 = (offset) => {
    requireRange(bytes, offset, 4, "header");
    return view.getUint32(offset, littleEndian);
  };

  const headerSize = u16(6);
  const version = u32(8);
  const declaredSize = u32(12);
  const sectionCount = u16(16);
  const fileSize = declaredSize || bytes.length;
  const sectionTableEnd = 20 + sectionCount * 12;
  if (
    !sectionCount ||
    sectionCount > MAX_SECTIONS ||
    fileSize > bytes.length ||
    headerSize < 20 ||
    sectionTableEnd > fileSize ||
    headerSize > fileSize
  ) {
    throw new Error("The BFSAR header or section table has invalid sizes.");
  }
  const headerEnd = Math.max(headerSize, sectionTableEnd);
  const sections = [];
  for (let index = 0; index < sectionCount; index += 1) {
    const entryOffset = 20 + index * 12;
    const id = u16(entryOffset);
    const offset = u32(entryOffset + 4);
    const size = u32(entryOffset + 8);
    if (offset < headerEnd || size < 8 || offset + size > fileSize) {
      throw new Error(`BFSAR section ${index + 1} has an invalid offset or size.`);
    }
    const signature = decoder.decode(bytes.subarray(offset, offset + 4));
    if (!/^[\x20-\x7e]{4}$/.test(signature)) {
      throw new Error(`BFSAR section ${index + 1} has an invalid signature.`);
    }
    const sectionHeaderSize = u32(offset + 4);
    const safeName = (SECTION_NAMES.get(id) || signature).replace(/[^a-z0-9_-]/gi, "_");
    sections.push({
      id,
      entryOffset,
      name: `sections/${String(index + 1).padStart(3, "0")}_${safeName}.bin`,
      signature,
      offset,
      size,
      sectionHeaderSize,
    });
  }
  const ordered = [...sections].sort((a, b) => a.offset - b.offset);
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index - 1].offset + ordered[index - 1].size > ordered[index].offset) {
      throw new Error("BFSAR section ranges overlap.");
    }
  }

  const entries = [{
    name: "header.bin",
    signature: "header",
    offset: 0,
    size: headerEnd,
    data: bytes.slice(0, headerEnd),
  }];
  let cursor = headerEnd;
  for (const section of ordered) {
    if (section.offset > cursor) {
      entries.push({
        name: `padding/${String(entries.length).padStart(3, "0")}.bin`,
        signature: "padding",
        offset: cursor,
        size: section.offset - cursor,
        data: bytes.slice(cursor, section.offset),
      });
    }
    entries.push({
      name: section.name,
      signature: section.signature,
      offset: section.offset,
      size: section.size,
      data: bytes.slice(section.offset, section.offset + section.size),
    });
    cursor = section.offset + section.size;
  }
  if (cursor < fileSize) {
    entries.push({
      name: "trailing.bin",
      signature: "trailing",
      offset: cursor,
      size: fileSize - cursor,
      data: bytes.slice(cursor, fileSize),
    });
  }

  return {
    metadata: {
      format: "BFSAR",
      platform: "Wii U Cafe",
      formatName: "Cafe sound archive",
      version: `0x${version.toString(16).padStart(8, "0")}`,
      byteOrder: littleEndian ? "little-endian" : "big-endian",
      headerSize: headerEnd,
      declaredFileSize: fileSize,
      sectionCount,
      exportNote: "The outer sound-archive sections are preserved as raw binary. This does not decode or convert the embedded wave files.",
      reconstructionOrder: entries.map((entry) => entry.name),
    },
    entries,
    sections: sections.map(({ id, entryOffset, name, signature, offset, size, sectionHeaderSize }) => ({
      id,
      entryOffset,
      name,
      knownSectionName: SECTION_NAMES.get(id) || null,
      signature,
      offset,
      size,
      sectionHeaderSize,
    })),
  };
}

const AUDIO_FILE_EXTENSIONS = new Map([
  ["RSEQ", ".rseq"],
  ["CSEQ", ".bcseq"],
  ["FSEQ", ".bfseq"],
  ["SSEQ", ".sseq"],
  ["CBNK", ".bcbnk"],
  ["FBNK", ".bfbnk"],
  ["CWAR", ".bcwar"],
  ["FWAR", ".bfwar"],
  ["CWSD", ".bcwsd"],
  ["FWSD", ".bfwsd"],
  ["CGRP", ".bcgrp"],
  ["FGRP", ".bfgrp"],
  ["CWAV", ".bcwav"],
  ["FWAV", ".bfwav"],
  ["CSTM", ".bcstm"],
  ["FSTM", ".bfstm"],
]);
const MAX_BFSAR_AUDIO_ENTRIES = 131_072;
const MAX_BFSAR_STRINGS = 262_144;

function safeAudioStem(name) {
  const cleaned = String(name || "")
    .normalize("NFKC")
    .replace(/[\\/]+/g, "_")
    .replace(/[\u0000-\u001f<>:"|?*]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^\.+|[. ]+$/g, "")
    .slice(0, 96);
  return cleaned || "audio";
}

/**
 * Reads the BFSAR INFO references and FILE pool, exports recognized Nintendo
 * audio containers, and associates them with sound/bank/wave-archive names.
 * Unknown FILE-pool payloads are reported rather than mislabeled as .bin files.
 */
export function extractBfsarAudio(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const outer = extractBfsarSections(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleEndian = outer.metadata.byteOrder === "little-endian";
  const u16 = (offset) => {
    requireRange(bytes, offset, 2, "sound-library entry");
    return view.getUint16(offset, littleEndian);
  };
  const u32 = (offset) => {
    requireRange(bytes, offset, 4, "sound-library entry");
    return view.getUint32(offset, littleEndian);
  };
  const i32 = (offset) => {
    requireRange(bytes, offset, 4, "sound-library reference");
    return view.getInt32(offset, littleEndian);
  };

  const findSection = (name) => outer.sections.find(
    (section) => section.knownSectionName === name || section.signature === name,
  );
  const strg = findSection("STRG");
  const info = findSection("INFO");
  const file = findSection("FILE");
  if (!strg || !info || !file) {
    throw new Error("The BFSAR must contain STRG, INFO, and FILE sections to extract its audio library.");
  }

  const strgEnd = strg.offset + strg.size;
  const stringTableRelative = i32(strg.offset + 0x0c);
  const lookupTableRelative = i32(strg.offset + 0x14);
  const strings = [];
  const stringTableOffset = stringTableRelative >= 0 ? strg.offset + stringTableRelative + 8 : -1;
  if (stringTableOffset >= 0) {
    requireRange(bytes, stringTableOffset, 4, "STRG string table");
    const stringCount = u32(stringTableOffset);
    if (stringCount > MAX_BFSAR_STRINGS) throw new Error("The BFSAR string table is too large.");
    requireRange(bytes, stringTableOffset + 4, stringCount * 12, "STRG string records");
    for (let index = 0; index < stringCount; index += 1) {
      const record = stringTableOffset + 4 + index * 12;
      const relative = i32(record + 4);
      const length = u32(record + 8);
      const textOffset = strg.offset + relative + 24;
      if (relative < 0 || !length || textOffset + length > strgEnd) {
        strings.push("");
        continue;
      }
      const text = new TextDecoder("utf-8").decode(bytes.subarray(textOffset, textOffset + length));
      strings.push(text.replace(/\0+$/, ""));
    }
  }

  const namesByEntryId = new Map();
  if (lookupTableRelative >= 0) {
    const lookupOffset = strg.offset + lookupTableRelative + 8;
    requireRange(bytes, lookupOffset, 8, "STRG lookup table");
    const nodeCount = u32(lookupOffset + 4);
    if (nodeCount > MAX_BFSAR_STRINGS) throw new Error("The BFSAR name lookup table is too large.");
    const nodesOffset = lookupOffset + 8;
    requireRange(bytes, nodesOffset, nodeCount * 20, "STRG lookup nodes");
    for (let index = 0; index < nodeCount; index += 1) {
      const node = nodesOffset + index * 20;
      if (!u16(node)) continue;
      const stringIndex = u32(node + 12);
      const entryId = u32(node + 16);
      if (stringIndex < strings.length && strings[stringIndex]) namesByEntryId.set(entryId, strings[stringIndex]);
    }
  }

  const infoBody = info.offset + 8;
  const infoEnd = info.offset + info.size;
  if (infoBody + 0x38 > infoEnd) throw new Error("The BFSAR INFO section does not include a complete file table reference.");
  const tableOffsets = [];
  for (let index = 0; index < 7; index += 1) {
    tableOffsets.push(i32(infoBody + index * 8 + 4));
  }

  const fileTableRelative = tableOffsets[6];
  if (fileTableRelative < 0) throw new Error("The BFSAR INFO section has no embedded FILE table.");
  const fileTable = infoBody + fileTableRelative;
  requireRange(bytes, fileTable, 4, "INFO FILE table");
  const fileCount = u32(fileTable);
  if (fileCount > MAX_BFSAR_AUDIO_ENTRIES) throw new Error("The BFSAR FILE table contains too many entries.");
  requireRange(bytes, fileTable + 4, fileCount * 8, "INFO FILE references");

  const filePoolOffset = file.offset + 8;
  const filePoolSize = Math.max(0, file.size - 8);
  const fileEntries = [];
  for (let index = 0; index < fileCount; index += 1) {
    const referenceOffset = i32(fileTable + 4 + index * 8 + 4);
    if (referenceOffset < 0) {
      fileEntries.push(null);
      continue;
    }
    const record = fileTable + referenceOffset;
    if (record < fileTable || record + 8 > infoEnd) {
      fileEntries.push(null);
      continue;
    }
    const locationType = u16(record);
    const locationOffset = i32(record + 4);
    if (locationType !== 0x220c || locationOffset < 0) {
      fileEntries.push(null);
      continue;
    }
    const internal = record + locationOffset;
    if (internal < record || internal + 12 > infoEnd) {
      fileEntries.push(null);
      continue;
    }
    const offset = u32(internal + 4);
    const size = u32(internal + 8);
    if (!size || offset + size > filePoolSize) {
      fileEntries.push(null);
      continue;
    }
    fileEntries.push({
      index,
      offset,
      size,
      absoluteOffset: filePoolOffset + offset,
      offsetFieldOffset: internal + 4,
      sizeFieldOffset: internal + 8,
    });
  }

  const namesByFileIndex = new Map();
  const addNamesFromInfoTable = (tableIndex, entryType, minimumSize, flagOffset, stringOffset) => {
    const relative = tableOffsets[tableIndex];
    if (relative < 0) return;
    const table = infoBody + relative;
    requireRange(bytes, table, 4, "INFO named table");
    const count = u32(table);
    if (count > MAX_BFSAR_AUDIO_ENTRIES) throw new Error("A BFSAR named table contains too many entries.");
    requireRange(bytes, table + 4, count * 8, "INFO named references");
    for (let index = 0; index < count; index += 1) {
      const reference = i32(table + 4 + index * 8 + 4);
      if (reference < 0) continue;
      const record = table + reference;
      if (record < table || record + minimumSize > infoEnd) continue;
      const fileIndex = u32(record);
      if (fileIndex >= fileEntries.length || !fileEntries[fileIndex]) continue;
      const names = namesByFileIndex.get(fileIndex) || [];
      const flagBits = u32(record + flagOffset);
      const stringIndex = u32(record + stringOffset);
      const explicitName = (flagBits & 1) && stringIndex < strings.length ? strings[stringIndex] : "";
      const indexedName = namesByEntryId.get(((entryType << 24) | index) >>> 0) || "";
      for (const name of [explicitName, indexedName]) {
        if (name && !names.includes(name)) names.push(name);
      }
      if (names.length) namesByFileIndex.set(fileIndex, names);
    }
  };
  addNamesFromInfoTable(0, 1, 0x1c, 0x14, 0x18);
  addNamesFromInfoTable(1, 3, 0x10, 0x08, 0x0c);
  addNamesFromInfoTable(3, 5, 0x10, 0x08, 0x0c);
  addNamesFromInfoTable(5, 6, 0x0c, 0x04, 0x08);

  const warnings = [];
  const entries = [];
  const assets = [];
  let unsupportedFileEntries = 0;
  for (const entry of fileEntries) {
    if (!entry) continue;
    requireRange(bytes, entry.absoluteOffset, Math.min(entry.size, 4), "FILE pool asset");
    const signature = entry.size >= 4
      ? decoder.decode(bytes.subarray(entry.absoluteOffset, entry.absoluteOffset + 4))
      : "";
    const extension = AUDIO_FILE_EXTENSIONS.get(signature);
    if (!extension) {
      unsupportedFileEntries += 1;
      warnings.push(`FILE item ${entry.index} has unrecognized or unsupported payload ${JSON.stringify(signature)} (${entry.size} bytes); it was not mislabeled as a .bin file.`);
      continue;
    }
    const symbolicNames = namesByFileIndex.get(entry.index) || [];
    const label = symbolicNames[0] || `audio_${String(entry.index).padStart(4, "0")}`;
    const filename = `${String(entry.index).padStart(4, "0")}_${safeAudioStem(label)}${extension}`;
    const outputName = `audio/${filename}`;
    entries.push({
      name: outputName,
      data: bytes.slice(entry.absoluteOffset, entry.absoluteOffset + entry.size),
      fileIndex: entry.index,
      signature,
      extension,
      symbolicNames,
      size: entry.size,
    });
    assets.push({
      fileIndex: entry.index,
      filename: outputName,
      signature,
      extension,
      byteLength: entry.size,
      names: symbolicNames,
      fileOffset: entry.absoluteOffset,
      allocationBytes: entry.size,
      offsetFieldOffset: entry.offsetFieldOffset,
      sizeFieldOffset: entry.sizeFieldOffset,
    });
  }

  if (!entries.length) warnings.push("No recognized embedded audio containers were found in the BFSAR FILE pool.");
  const metadata = {
    format: "BFSAR audio library",
    platform: outer.metadata.platform,
    version: outer.metadata.version,
    byteOrder: outer.metadata.byteOrder,
    fileTableEntries: fileCount,
    extractedAudioFiles: entries.length,
    unsupportedFileEntries,
    description: "Recognized audio containers are extracted from the FILE pool. In the bulk extractor, supported BFWAV/BFSTM streams are converted to WAV in the same output folder.",
  };
  const manifest = { metadata, assets, warnings };
  return {
    metadata,
    entries,
    assets,
    warnings,
    manifest,
  };
}

/** Replaces one BFSAR FILE-pool payload without shifting the archive's pointers. */
export function replaceBfsarAudioInPlace(input, fileIndex, replacementInput) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const parsed = extractBfsarAudio(bytes);
  const asset = parsed.assets.find((entry) => entry.fileIndex === fileIndex);
  if (!asset) throw new Error(`BFSAR FILE entry ${fileIndex} is not a recognized audio asset.`);
  if (!["FWAV", "CWAV", "FSTM", "CSTM"].includes(asset.signature)) {
    throw new Error(`${asset.signature} audio replacement is not supported yet.`);
  }
  const replacement = replacementInput instanceof Uint8Array
    ? replacementInput
    : new Uint8Array(replacementInput);
  const signature = decoder.decode(replacement.subarray(0, 4));
  if (!["FWAV", "CWAV", "FSTM", "CSTM"].includes(signature)) {
    throw new Error("The replacement must be a complete FWAV, CWAV, FSTM, or CSTM file.");
  }
  if (signature !== asset.signature) {
    throw new Error(`Replacement ${signature} does not match the original ${asset.signature} payload.`);
  }
  readNintendoAudio(replacement);
  if (parsed.assets.filter((entry) => entry.fileOffset === asset.fileOffset).length !== 1) {
    throw new Error("This BFSAR audio payload is shared by multiple entries and cannot be replaced independently.");
  }

  const outer = extractBfsarSections(bytes);
  const littleEndian = outer.metadata.byteOrder === "little-endian";
  let output;
  if (replacement.length <= asset.allocationBytes) {
    output = new Uint8Array(bytes);
    output.fill(0, asset.fileOffset, asset.fileOffset + asset.allocationBytes);
    output.set(replacement, asset.fileOffset);
    new DataView(output.buffer).setUint32(asset.sizeFieldOffset, replacement.length, littleEndian);
  } else {
    const fileSection = outer.sections.find((section) => section.id === 0x2002);
    const declaredSize = outer.metadata.declaredFileSize;
    const sectionIds = new Set();
    output = appendToFileSection({
      bytes,
      fileSection,
      sections: outer.sections,
      payloadReferenceOffset: asset.offsetFieldOffset,
      payloadSizeOffset: asset.sizeFieldOffset,
      replacement,
      littleEndian,
      declaredSize,
      formatName: "BFSAR",
      isSupportedSection: (section) => {
        const expectedSignature = SECTION_NAMES.get(section.id);
        if (!expectedSignature || section.signature !== expectedSignature || sectionIds.has(section.id)) return false;
        sectionIds.add(section.id);
        return true;
      },
    });
  }
  const reopened = extractBfsarAudio(output);
  const updated = reopened.entries.find((entry) => entry.fileIndex === fileIndex);
  if (!updated || updated.data.length !== replacement.length ||
      updated.data.some((byte, index) => byte !== replacement[index])) {
    throw new Error("Rebuilt BFSAR did not preserve the replacement audio payload.");
  }
  return output;
}

/**
 * Extracts each embedded FWAV/CWAV from a Wii U or CTR wave archive.
 */
export function extractBfwarWaves(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  requireRange(bytes, 0, 20, "wave-archive header");
  const magic = decoder.decode(bytes.subarray(0, 4));
  if (magic !== "FWAR" && magic !== "CWAR") {
    throw new Error("This is not a supported FWAR/CWAR wave archive.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom = view.getUint16(4, false);
  if (bom !== 0xfeff && bom !== 0xfffe) throw new Error("The wave-archive byte-order marker is invalid.");
  const littleEndian = bom === 0xfffe;
  const u16 = (offset) => {
    requireRange(bytes, offset, 2, "wave-archive header");
    return view.getUint16(offset, littleEndian);
  };
  const u32 = (offset) => {
    requireRange(bytes, offset, 4, "wave-archive section");
    return view.getUint32(offset, littleEndian);
  };
  const headerSize = u16(6);
  const declaredSize = u32(12) || bytes.length;
  const blockCount = u16(16);
  const blockTableEnd = 20 + blockCount * 12;
  if (!blockCount || blockCount > 16 || declaredSize > bytes.length || headerSize < 20 || blockTableEnd > declaredSize) {
    throw new Error("The wave-archive header or section table has invalid sizes.");
  }
  const headerEnd = Math.max(headerSize, blockTableEnd);
  let info = null;
  let file = null;
  const sections = [];
  for (let index = 0; index < blockCount; index += 1) {
    const record = 20 + index * 12;
    const id = u16(record);
    const offset = u32(record + 4);
    const size = u32(record + 8);
    if (offset < headerEnd || size < 8 || offset + size > declaredSize) {
      throw new Error(`Wave-archive section ${index + 1} has an invalid offset or size.`);
    }
    const signature = decoder.decode(bytes.subarray(offset, offset + 4));
    const sectionHeaderSize = u32(offset + 4);
    const section = { id, offset, size, entryOffset: record, signature, sectionHeaderSize };
    sections.push(section);
    if (id === 0x2001 || signature === "INFO") info = section;
    if (id === 0x2002 || signature === "FILE") file = section;
  }
  if (!info || !file) throw new Error("The wave archive must contain INFO and FILE sections.");
  const orderedSections = [...sections].sort((a, b) => a.offset - b.offset);
  for (let index = 1; index < orderedSections.length; index += 1) {
    if (orderedSections[index - 1].offset + orderedSections[index - 1].size > orderedSections[index].offset) {
      throw new Error("Wave-archive section ranges overlap.");
    }
  }
  const infoBody = info.offset + 8;
  const infoEnd = info.offset + info.size;
  requireRange(bytes, infoBody, 4, "wave-archive INFO table");
  const waveCount = u32(infoBody);
  if (waveCount > 65_536 || infoBody + 4 + waveCount * 12 > infoEnd) {
    throw new Error("The wave archive's INFO table has invalid wave entries.");
  }
  const poolStart = file.offset + 8;
  const poolSize = file.size - 8;
  const entries = [];
  const assets = [];
  const warnings = [];
  for (let index = 0; index < waveCount; index += 1) {
    const record = infoBody + 4 + index * 12;
    const offset = u32(record + 4);
    const size = u32(record + 8);
    if (!size || offset + size > poolSize) {
      warnings.push(`Wave ${index} has an invalid FILE-pool range and was skipped.`);
      continue;
    }
    const absoluteOffset = poolStart + offset;
    const signature = size >= 4 ? decoder.decode(bytes.subarray(absoluteOffset, absoluteOffset + 4)) : "";
    const extension = AUDIO_FILE_EXTENSIONS.get(signature);
    if (!extension || ![".bfwav", ".bcwav"].includes(extension)) {
      warnings.push(`Wave ${index} has unsupported payload ${JSON.stringify(signature)}; it was not mislabeled as a .bin file.`);
      continue;
    }
    const filename = `waves/wave_${String(index).padStart(4, "0")}${extension}`;
    entries.push({
      name: filename,
      data: bytes.slice(absoluteOffset, absoluteOffset + size),
      fileIndex: index,
      signature,
      extension,
      size,
    });
    assets.push({
      fileIndex: index,
      filename,
      signature,
      extension,
      byteLength: size,
      fileOffset: absoluteOffset,
      allocationBytes: size,
      offsetFieldOffset: record + 4,
      sizeFieldOffset: record + 8,
    });
  }
  if (!entries.length) warnings.push("No supported FWAV/CWAV wave files were found in the wave archive.");
  const metadata = {
    format: magic === "FWAR" ? "BFWAR wave library" : "BCWAR wave library",
    version: `0x${u32(8).toString(16).padStart(8, "0")}`,
    byteOrder: littleEndian ? "little-endian" : "big-endian",
    declaredFileSize: declaredSize,
    waveTableEntries: waveCount,
    extractedWaves: entries.length,
    fileSection: file,
    sections,
  };
  const manifest = { metadata, assets, warnings };
  return { metadata, entries, assets, warnings, manifest };
}

/** Replaces one FWAR/CWAR wave in its original FILE-pool slot. */
export function replaceBfwarWaveInPlace(input, fileIndex, replacementInput) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const parsed = extractBfwarWaves(bytes);
  const asset = parsed.assets.find((entry) => entry.fileIndex === fileIndex);
  if (!asset) throw new Error(`Wave-archive entry ${fileIndex} is not a recognized FWAV/CWAV asset.`);
  const replacement = replacementInput instanceof Uint8Array
    ? replacementInput
    : new Uint8Array(replacementInput);
  const signature = decoder.decode(replacement.subarray(0, 4));
  if (signature !== asset.signature) {
    throw new Error(`Replacement ${signature} does not match the original ${asset.signature} wave.`);
  }
  readNintendoAudio(replacement);
  if (parsed.assets.filter((entry) => entry.fileOffset === asset.fileOffset).length !== 1) {
    throw new Error("This wave payload is shared by multiple entries and cannot be replaced independently.");
  }
  const littleEndian = parsed.metadata.byteOrder === "little-endian";
  let output;
  if (replacement.length <= asset.allocationBytes) {
    output = new Uint8Array(bytes);
    output.fill(0, asset.fileOffset, asset.fileOffset + asset.allocationBytes);
    output.set(replacement, asset.fileOffset);
    new DataView(output.buffer).setUint32(asset.sizeFieldOffset, replacement.length, littleEndian);
  } else {
    const fileSection = parsed.metadata.fileSection;
    const declaredSize = parsed.metadata.declaredFileSize;
    const sectionIds = new Set();
    output = appendToFileSection({
      bytes,
      fileSection,
      sections: parsed.metadata.sections,
      payloadReferenceOffset: asset.offsetFieldOffset,
      payloadSizeOffset: asset.sizeFieldOffset,
      replacement,
      littleEndian,
      declaredSize,
      formatName: "BFWAR",
      isSupportedSection: (section) => {
        const expectedSignature = section.id === 0x2001 ? "INFO" : section.id === 0x2002 ? "FILE" : null;
        if (!expectedSignature || section.signature !== expectedSignature || sectionIds.has(section.id)) return false;
        sectionIds.add(section.id);
        return true;
      },
    });
  }
  const reopened = extractBfwarWaves(output);
  const updated = reopened.entries.find((entry) => entry.fileIndex === fileIndex);
  if (!updated || updated.data.length !== replacement.length ||
      updated.data.some((byte, index) => byte !== replacement[index])) {
    throw new Error("Rebuilt wave archive did not preserve the replacement payload.");
  }
  return output;
}
