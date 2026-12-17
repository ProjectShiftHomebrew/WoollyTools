const ascii = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
const align = (value, boundary) => Math.ceil(value / boundary) * boundary;
const MAX_PCK_ENTRIES = 131_072;

function ensureRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`${label} is outside the PCK file.`);
  }
}

function safeName(name) {
  return String(name).replace(/[\\/<>:"|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "").slice(0, 100) || "audio";
}

function parseBankReferences(bytes, offset, size, view) {
  if (size < 4) throw new Error("PCK bank section is truncated.");
  const count = view.getUint32(offset, true);
  if (count > MAX_PCK_ENTRIES || count * 4 + 4 > size) {
    throw new Error("PCK bank table is invalid; refusing to treat bank bytes as sound data.");
  }
  return Array.from({ length: count }, (_, index) => view.getUint32(offset + 4 + index * 4, true));
}

function parseLanguageSection(bytes, offset, size, view) {
  ensureRange(bytes, offset, size, "PCK language section");
  if (size < 4) throw new Error("PCK language section is truncated.");
  const count = view.getUint32(offset, true);
  if (count > MAX_PCK_ENTRIES || 4 + count * 8 > size) throw new Error("PCK language table has invalid bounds.");
  const languages = [];
  for (let i = 0; i < count; i += 1) {
    const record = offset + 4 + i * 8;
    const nameOffset = view.getUint32(record, true);
    const id = view.getUint32(record + 4, true);
    if (nameOffset >= size) throw new Error(`PCK language ${i} name offset is outside its section.`);
    let end = offset + nameOffset;
    while (end < offset + size && bytes[end] !== 0) end += 1;
    if (end === offset + size) throw new Error(`PCK language ${i} name is not null-terminated.`);
    languages.push({ id, name: new TextDecoder("utf-8").decode(bytes.subarray(offset + nameOffset, end)) });
  }
  return languages;
}

/** Parses AKPK PCK tables and exposes each Wwise sound payload as a named file. */
export function extractPckAudio(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 24 || ascii(bytes, 0, 4) !== "AKPK") throw new Error("This is not a PCK audio archive (AKPK).");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = view.getUint32(4, true);
  const flags = view.getUint32(8, true);
  const languageSize = view.getUint32(12, true);
  const bankSize = view.getUint32(16, true);
  const soundSize = view.getUint32(20, true);
  const v1SizeMatch = headerSize === languageSize + bankSize + soundSize + 0x10;
  const v2SizeMatch = headerSize === languageSize + bankSize + soundSize + 0x14;
  const version = v1SizeMatch ? 1 : v2SizeMatch ? 2 : 0;
  if (!version) throw new Error("PCK header sizes do not match a supported AKPK version.");
  const sectionStart = version === 1 ? 24 : 28;
  ensureRange(bytes, sectionStart, languageSize + bankSize + soundSize, "PCK sections");
  const languageOffset = sectionStart;
  const bankOffset = languageOffset + languageSize;
  const soundOffset = bankOffset + bankSize;
  const languages = parseLanguageSection(bytes, languageOffset, languageSize, view);
  const bankReferences = parseBankReferences(bytes, bankOffset, bankSize, view);
  const bankCount = bankReferences.length;
  ensureRange(bytes, soundOffset, soundSize, "PCK sound section");
  if (soundSize < 4) throw new Error("PCK sound section is truncated.");
  const soundCount = view.getUint32(soundOffset, true);
  if (soundCount > MAX_PCK_ENTRIES || 4 + soundCount * 20 > soundSize) throw new Error("PCK sound table has invalid bounds.");
  const sounds = [];
  const entries = [];
  for (let index = 0; index < soundCount; index += 1) {
    const record = soundOffset + 4 + index * 20;
    const hash = view.getUint32(record, true);
    const alignment = view.getUint32(record + 4, true);
    const size = view.getUint32(record + 8, true);
    const relativeOffset = view.getUint32(record + 12, true);
    const languageId = view.getUint32(record + 16, true);
    if (!alignment || alignment > 0x100000) throw new Error(`PCK sound ${index} has an invalid alignment.`);
    if (relativeOffset > Math.floor(bytes.length / alignment)) throw new Error(`PCK sound ${index} data offset is outside the PCK file.`);
    const dataOffset = relativeOffset * alignment;
    ensureRange(bytes, dataOffset, size, `PCK sound ${index} payload`);
    if (dataOffset < soundOffset + soundSize) throw new Error(`PCK sound ${index} payload overlaps its header tables.`);
    const fileName = `${hash.toString(16).toUpperCase()}.wem`;
    const name = `sounds/${String(index).padStart(4, "0")}_${fileName}`;
    const data = bytes.slice(dataOffset, dataOffset + size);
    sounds.push({ index, hash, alignment, size, dataOffset, languageId, name, data });
    entries.push({ name, data });
  }
  const payloadRanges = sounds.map(({ dataOffset, size }) => ({ start: dataOffset, end: dataOffset + size }))
    .sort((a, b) => a.start - b.start);
  let knownEnd = soundOffset + soundSize;
  let unknownNonzeroBytes = false;
  for (const range of payloadRanges) {
    if (range.start < knownEnd && range.end > range.start) {
      unknownNonzeroBytes = true;
      break;
    }
    if (range.start > knownEnd && bytes.subarray(knownEnd, range.start).some((byte) => byte !== 0)) {
      unknownNonzeroBytes = true;
      break;
    }
    knownEnd = Math.max(knownEnd, range.end);
  }
  if (!unknownNonzeroBytes && bytes.subarray(knownEnd).some((byte) => byte !== 0)) unknownNonzeroBytes = true;
  const warnings = [];
  const metadata = {
    format: "PCK audio archive",
    signature: "AKPK",
    version,
    flags,
    languageCount: languages.length,
    bankCount,
    soundCount,
    sections: { languageSize, bankSize, soundSize },
    parsing: "Language names, companion-bank IDs, and sound records are parsed; WEM decoding is reported per sound.",
    rebuildSafe: !unknownNonzeroBytes,
    rebuild: version === 1 && !unknownNonzeroBytes
      ? "Existing sounds can be replaced and the PCK rebuilt; add/delete and bank editing are unsupported."
      : version !== 1
        ? "Version 2 can be extracted but not rebuilt safely."
        : "Rebuild is refused when unreferenced or overlapping nonzero data may contain unknown records.",
  };
  const manifest = { metadata, languages, bankReferences, sounds: sounds.map(({ data, ...sound }) => sound), warnings };
  return {
    metadata,
    languages,
    bankReferences,
    banks: bytes.slice(bankOffset, bankOffset + bankSize),
    languageBytes: bytes.slice(languageOffset, languageOffset + languageSize),
    sounds,
    entries,
    warnings,
    manifest,
  };
}

const WEM_CODEC_NAMES = new Map([
  [0, "PCM"],
  [1, "Wwise ADPCM"],
  [2, "XMA"],
  [3, "Vorbis"],
  [4, "AAC"],
  [5, "ATRAC9"],
  [6, "Opus"],
]);

function readWemChunks(bytes) {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WAVE") {
    throw new Error("WEM payload is not a RIFF/WAVE file.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declaredEnd = view.getUint32(4, true) + 8;
  if (declaredEnd < 12 || declaredEnd > bytes.length) throw new Error("WEM RIFF size is truncated or invalid.");
  const chunks = new Map();
  for (let offset = 12; offset + 8 <= declaredEnd;) {
    const id = ascii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    ensureRange(bytes, start, size, `WEM ${id} chunk`);
    if (start + size > declaredEnd) throw new Error(`WEM ${id} chunk exceeds the declared RIFF size.`);
    if (chunks.has(id)) throw new Error(`WEM contains duplicate ${id} chunks.`);
    chunks.set(id, { offset: start, size });
    offset = start + size + (size & 1);
  }
  if (!chunks.has("fmt ") || !chunks.has("data")) throw new Error("WEM is missing its fmt or data chunk.");
  return { view, chunks };
}

function pcmWaveFormat(view, fmt) {
  if (fmt.size < 16) throw new Error("WEM fmt chunk is too short to describe audio samples.");
  const tag = view.getUint16(fmt.offset, true);
  const channels = view.getUint16(fmt.offset + 2, true);
  const sampleRate = view.getUint32(fmt.offset + 4, true);
  const byteRate = view.getUint32(fmt.offset + 8, true);
  const blockAlign = view.getUint16(fmt.offset + 12, true);
  const bitsPerSample = view.getUint16(fmt.offset + 14, true);
  let codec;
  let outputFormat = tag;

  if (tag === 0xffff) {
    if (fmt.size < 20) throw new Error("WEM Wwise fmt chunk is missing its codec identifier.");
    const codecId = view.getUint16(fmt.offset + 18, true);
    codec = WEM_CODEC_NAMES.get(codecId) ?? `Unknown Wwise codec ${codecId}`;
    if (codecId !== 0) throw new Error(`${codec} decoding is not supported in the browser converter.`);
    outputFormat = 1;
  } else if (tag === 1) {
    codec = "PCM";
  } else if (tag === 3) {
    codec = "IEEE float";
  } else {
    throw new Error(`WEM format tag ${tag} is unsupported.`);
  }

  if (!channels || channels > 32 || sampleRate < 1 || sampleRate > 768000) {
    throw new Error("WEM channel count or sample rate is invalid.");
  }
  if (outputFormat === 1 && ![8, 16, 24, 32].includes(bitsPerSample)) {
    throw new Error(`WEM PCM bit depth ${bitsPerSample} is unsupported.`);
  }
  if (outputFormat === 3 && ![32, 64].includes(bitsPerSample)) {
    throw new Error(`WEM floating-point bit depth ${bitsPerSample} is unsupported.`);
  }
  const expectedAlign = channels * (bitsPerSample / 8);
  if (!Number.isInteger(expectedAlign) || blockAlign !== expectedAlign || byteRate !== sampleRate * blockAlign) {
    throw new Error("WEM PCM sample format fields are inconsistent.");
  }
  return { tag: outputFormat, channels, sampleRate, byteRate, blockAlign, bitsPerSample, codec };
}

function makeWaveFile(format, data) {
  const fmtSize = 16;
  const paddedDataSize = data.length + (data.length & 1);
  const output = new Uint8Array(12 + 8 + fmtSize + 8 + paddedDataSize);
  const view = new DataView(output.buffer);
  output.set(new TextEncoder().encode("RIFF"), 0);
  view.setUint32(4, output.length - 8, true);
  output.set(new TextEncoder().encode("WAVEfmt "), 8);
  view.setUint32(16, fmtSize, true);
  view.setUint16(20, format.tag, true);
  view.setUint16(22, format.channels, true);
  view.setUint32(24, format.sampleRate, true);
  view.setUint32(28, format.byteRate, true);
  view.setUint16(32, format.blockAlign, true);
  view.setUint16(34, format.bitsPerSample, true);
  output.set(new TextEncoder().encode("data"), 36);
  view.setUint32(40, data.length, true);
  output.set(data, 44);
  return output;
}

function parseWwiseBank(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 12) throw new Error("Companion bank is truncated.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let bankId = null;
  for (let offset = 0; offset + 8 <= bytes.length;) {
    const id = ascii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    ensureRange(bytes, start, size, `Wwise bank ${id} chunk`);
    if (id === "BKHD") {
      if (size < 4) throw new Error("Companion bank BKHD chunk has no bank ID.");
      bankId = view.getUint32(start, true);
      break;
    }
    offset = start + size + (size & 1);
  }
  if (bankId === null) throw new Error("Companion file has no valid Wwise BKHD bank ID.");
  return { bankId, bytes };
}

/**
 * Resolves PCK bank IDs against supplied BNK files by the ID stored in each
 * BNK's BKHD chunk, then adds WAV entries for WEM codecs this browser decoder
 * supports. Original WEM entries are always retained.
 */
export function decodePckAudio(input, { companionBanks = [] } = {}) {
  const parsed = extractPckAudio(input);
  const warnings = [...parsed.warnings];
  const bankById = new Map();
  const duplicateBankIds = new Set();
  for (const candidate of companionBanks) {
    try {
      const bytes = candidate instanceof Uint8Array || candidate instanceof ArrayBuffer
        ? candidate
        : candidate?.data;
      if (!bytes) throw new Error("Companion bank input must include its file bytes.");
      const bank = parseWwiseBank(bytes);
      if (bankById.has(bank.bankId)) duplicateBankIds.add(bank.bankId);
      else bankById.set(bank.bankId, bank);
    } catch (error) {
      warnings.push(`Companion bank was not used: ${error.message}`);
    }
  }
  for (const bankId of duplicateBankIds) {
    bankById.delete(bankId);
    warnings.push(`Bank ID ${bankId} is ambiguous because multiple supplied banks declare it; none was selected.`);
  }

  const missingBankIds = [...new Set(parsed.bankReferences.filter((id) => !bankById.has(id)))];
  for (const bankId of missingBankIds) warnings.push(`PCK companion bank ${bankId} is missing; sounds that require it may not be converted.`);
  const entries = [...parsed.entries];
  const soundResults = [];
  for (const sound of parsed.sounds) {
    try {
      const { view, chunks } = readWemChunks(sound.data);
      const format = pcmWaveFormat(view, chunks.get("fmt "));
      const dataChunk = chunks.get("data");
      if (!dataChunk.size) throw new Error("WEM data chunk contains no sample data.");
      if (dataChunk.size % format.blockAlign !== 0) throw new Error("WEM data size is not a whole number of sample frames.");
      const sampleCount = dataChunk.size / format.blockAlign;
      const durationSeconds = sampleCount / format.sampleRate;
      const wavName = sound.name.replace(/\.wem$/i, ".wav");
      const wav = makeWaveFile(format, sound.data.subarray(dataChunk.offset, dataChunk.offset + dataChunk.size));
      entries.push({ name: wavName, data: wav });
      soundResults.push({
        index: sound.index,
        wemName: sound.name,
        wavName,
        status: "decoded",
        codec: format.codec,
        channels: format.channels,
        sampleRate: format.sampleRate,
        bitsPerSample: format.bitsPerSample,
        sampleCount,
        durationSeconds,
      });
    } catch (error) {
      const message = `WEM ${sound.name} was retained without conversion: ${error.message}`;
      warnings.push(message);
      soundResults.push({ index: sound.index, wemName: sound.name, status: "retained", message });
    }
  }
  const metadata = {
    ...parsed.metadata,
    decodedSoundCount: soundResults.filter((sound) => sound.status === "decoded").length,
    bankReferencesResolved: parsed.bankReferences.filter((id) => bankById.has(id)),
    missingBankReferences: missingBankIds,
  };
  const manifest = { ...parsed.manifest, metadata, sounds: soundResults, warnings };
  return {
    ...parsed,
    metadata,
    entries,
    warnings,
    manifest,
    decodedSounds: soundResults,
    resolvedBanks: parsed.bankReferences.map((id) => bankById.get(id)).filter(Boolean).map(({ bankId }) => bankId),
  };
}

/** Rebuilds a version-1 PCK after replacing one existing sound payload. */
export function replacePckAudio(input, soundIndex, replacementInput) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const parsed = extractPckAudio(bytes);
  if (parsed.metadata.version !== 1) throw new Error("PCK version 2 rebuild is unsupported; the original bytes were not changed.");
  if (!parsed.metadata.rebuildSafe) throw new Error("PCK contains unreferenced or overlapping data; rebuild is refused to preserve unknown records.");
  const target = parsed.sounds.find((sound) => sound.index === soundIndex);
  if (!target) throw new Error(`PCK sound ${soundIndex} does not exist.`);
  if (parsed.sounds.some((sound) => sound.index !== soundIndex &&
      sound.dataOffset < target.dataOffset + target.size && target.dataOffset < sound.dataOffset + sound.size)) {
    throw new Error("This PCK sound payload is shared or overlaps another sound and cannot be replaced independently.");
  }
  const replacement = replacementInput instanceof Uint8Array ? replacementInput : new Uint8Array(replacementInput);
  if (!replacement.length) throw new Error("A PCK replacement sound cannot be empty.");

  const headerSize = parsed.languageBytes.length + parsed.banks.length + (4 + parsed.sounds.length * 20) + 0x10;
  const sectionStart = 24;
  let cursor = sectionStart + parsed.languageBytes.length + parsed.banks.length + 4 + parsed.sounds.length * 20;
  const records = parsed.sounds.map((sound) => {
    const payload = sound.index === soundIndex ? replacement : sound.data;
    cursor = align(cursor, sound.alignment);
    const record = { ...sound, data: payload, size: payload.length, dataOffset: cursor };
    cursor += payload.length;
    return record;
  });
  if (cursor > 0xffffffff || records.some((sound) => sound.dataOffset / sound.alignment > 0xffffffff)) {
    throw new RangeError("Rebuilt PCK exceeds its 32-bit address limits.");
  }
  const soundSectionSize = 4 + records.length * 20;
  const output = new Uint8Array(cursor);
  const view = new DataView(output.buffer);
  output.set(new TextEncoder().encode("AKPK"), 0);
  view.setUint32(4, headerSize, true);
  view.setUint32(8, parsed.metadata.flags, true);
  view.setUint32(12, parsed.languageBytes.length, true);
  view.setUint32(16, parsed.banks.length, true);
  view.setUint32(20, soundSectionSize, true);
  output.set(parsed.languageBytes, sectionStart);
  const bankOffset = sectionStart + parsed.languageBytes.length;
  output.set(parsed.banks, bankOffset);
  const soundOffset = bankOffset + parsed.banks.length;
  view.setUint32(soundOffset, records.length, true);
  for (const sound of records) {
    const record = soundOffset + 4 + sound.index * 20;
    view.setUint32(record, sound.hash, true);
    view.setUint32(record + 4, sound.alignment, true);
    view.setUint32(record + 8, sound.size, true);
    view.setUint32(record + 12, sound.dataOffset / sound.alignment, true);
    view.setUint32(record + 16, sound.languageId, true);
    output.set(sound.data, sound.dataOffset);
  }
  const reopened = extractPckAudio(output);
  const rebuilt = reopened.sounds.find((sound) => sound.index === soundIndex);
  if (!rebuilt || rebuilt.data.length !== replacement.length || rebuilt.data.some((byte, index) => byte !== replacement[index])) {
    throw new Error("Rebuilt PCK did not preserve the replacement sound payload.");
  }
  return output;
}
