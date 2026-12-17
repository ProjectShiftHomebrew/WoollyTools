const decoder = new TextDecoder("utf-8", { fatal: false });
const STAGES = ["vertex", "tess_control", "tess_eval", "geometry", "fragment", "compute"];
const MAX_VARIATIONS = 4096;
const MAX_CODE_ENTRIES = 4096;
const MAX_DICTIONARY_NODES = 4096;
const MAX_EXPORTED_BLOB_BYTES = 128 * 1024 * 1024;

function asBytes(input) {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function range(bytes, offset, size, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) ||
      offset < 0 || size < 0 || offset + size > bytes.length) {
    throw new Error(`Invalid BNSH ${label} range (offset ${offset}, size ${size}).`);
  }
}

function readU16(view, bytes, offset, label) {
  range(bytes, offset, 2, label);
  return view.getUint16(offset, true);
}

function readU32(view, bytes, offset, label) {
  range(bytes, offset, 4, label);
  return view.getUint32(offset, true);
}

function readI32(view, bytes, offset, label) {
  range(bytes, offset, 4, label);
  return view.getInt32(offset, true);
}

function readU64(view, bytes, offset, label) {
  range(bytes, offset, 8, label);
  const value = view.getBigUint64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`BNSH ${label} exceeds the safe offset range.`);
  return Number(value);
}

function readI64(view, bytes, offset, label) {
  range(bytes, offset, 8, label);
  const value = view.getBigInt64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error(`BNSH ${label} exceeds the safe offset range.`);
  }
  return Number(value);
}

function readLengthPrefixedString(view, bytes, offset, width, label, maxBytes = 4096) {
  if (!offset) return "";
  const length = width === 4
    ? readU32(view, bytes, offset, `${label} length`)
    : readU16(view, bytes, offset, `${label} length`);
  if (length > maxBytes) throw new Error(`BNSH ${label} is longer than ${maxBytes} bytes.`);
  range(bytes, offset + width, length, label);
  return decoder.decode(bytes.subarray(offset + width, offset + width + length)).replace(/\0+$/, "");
}

function readResDictionary(view, bytes, offset, slots, slotStart, warnings, label) {
  if (!offset) return [];
  if (!Number.isSafeInteger(offset) || offset < 0 || offset + 8 > bytes.length) {
    warnings.push(`The ${label} reflection dictionary points outside the file.`);
    return [];
  }
  const count = readI32(view, bytes, offset + 4, `${label} node count`);
  if (count <= 0) return [];
  if (count > MAX_DICTIONARY_NODES || offset + 8 + (count + 1) * 16 > bytes.length) {
    warnings.push(`The ${label} reflection dictionary has an invalid node table.`);
    return [];
  }
  return Array.from({ length: count }, (_, index) => {
    const node = offset + 24 + index * 16;
    const nameOffset = readI64(view, bytes, node + 8, `${label} name pointer`);
    let name = "";
    if (nameOffset > 0 && nameOffset + 2 <= bytes.length) {
      try {
        name = readLengthPrefixedString(view, bytes, nameOffset, 2, `${label} name`, 1024);
      } catch {
        let end = nameOffset + 2;
        while (end < bytes.length && bytes[end] !== 0 && end - nameOffset < 1026) end += 1;
        name = decoder.decode(bytes.subarray(nameOffset + 2, end));
      }
    }
    return {
      name: name || `${label}_${index}`,
      slot: slots?.[slotStart + index] ?? null,
    };
  });
}

function readReflection(view, bytes, programOffset, warnings) {
  if (programOffset + 128 > bytes.length) return {};
  const reflectionOffset = readU64(view, bytes, programOffset + 120, "reflection pointer");
  if (!reflectionOffset) return {};
  range(bytes, reflectionOffset, 6 * 8, "reflection stage table");
  const result = {};
  for (let stageIndex = 0; stageIndex < STAGES.length; stageIndex += 1) {
    const stageOffset = readU64(view, bytes, reflectionOffset + stageIndex * 8, "stage reflection pointer");
    if (!stageOffset) continue;
    range(bytes, stageOffset, 0x4c, "stage reflection record");
    const pointers = Array.from({ length: 5 }, (_, index) =>
      readU64(view, bytes, stageOffset + index * 8, "resource dictionary pointer"));
    const samplerStart = Math.max(0, readI32(view, bytes, stageOffset + 0x2c, "sampler slot start"));
    const uniformStart = Math.max(0, readI32(view, bytes, stageOffset + 0x30, "uniform slot start"));
    const slotsOffset = readU32(view, bytes, stageOffset + 0x38, "resource slot table pointer");
    const slotCount = readI32(view, bytes, stageOffset + 0x48, "resource slot count");
    let slots = null;
    if (slotCount > 0 && slotCount <= 8192 && slotsOffset + slotCount * 4 <= bytes.length) {
      slots = Array.from({ length: slotCount }, (_, index) =>
        readI32(view, bytes, slotsOffset + index * 4, "resource slot"));
    } else if (slotCount > 0) {
      warnings.push(`The ${STAGES[stageIndex]} shader resource-slot table is invalid.`);
    }
    result[STAGES[stageIndex]] = {
      inputs: readResDictionary(view, bytes, pointers[0], slots, 0, warnings, "input"),
      outputs: readResDictionary(view, bytes, pointers[1], slots, Math.max(0, readI32(view, bytes, stageOffset + 0x28, "output slot start")), warnings, "output"),
      samplers: readResDictionary(view, bytes, pointers[2], slots, samplerStart, warnings, "sampler"),
      uniformBlocks: readResDictionary(view, bytes, pointers[3], slots, uniformStart, warnings, "uniform block"),
      storageBuffers: readResDictionary(view, bytes, pointers[4], slots, Math.max(0, readI32(view, bytes, stageOffset + 0x34, "storage-buffer slot start")), warnings, "storage buffer"),
    };
  }
  return result;
}

function programIsPlausible(view, bytes, offset) {
  if (!Number.isSafeInteger(offset) || offset <= 0 || offset + 56 > bytes.length) return false;
  const format = bytes[offset + 1];
  const compression = readU32(view, bytes, offset + 4, "program compression");
  return format <= 3 && compression <= 1;
}

function decodeProgram(view, bytes, offset, variationIndex, kind, warnings, entries) {
  range(bytes, offset, 56, "shader program header");
  const shaderType = bytes[offset];
  const format = bytes[offset + 1];
  const compression = readU32(view, bytes, offset + 4, "shader compression");
  const program = {
    kind,
    offset,
    shaderType,
    format,
    compression: compression === 1 ? "zlib" : "none",
    stages: [],
    reflection: {},
  };

  const addBlob = (stage, blobIndex, blobOffset, blobSize, type, decompressedSize = 0) => {
    if (!Number.isSafeInteger(blobOffset) || !Number.isSafeInteger(blobSize) ||
        blobOffset < 0 || blobSize <= 0 || blobOffset + blobSize > bytes.length) {
      warnings.push(`Variation ${variationIndex} ${kind} ${stage} payload ${blobIndex} points outside the file.`);
      return null;
    }
    const blob = { offset: blobOffset, size: blobSize, type, decompressedSize };
    if (blobSize <= MAX_EXPORTED_BLOB_BYTES) {
      const suffix = type === "source" ? "glsl" : type === "compressed" ? "zlib.bin" : "bin";
      entries.push({
        name: `variation_${String(variationIndex).padStart(2, "0")}/${kind}/${stage}_${blobIndex}.${suffix}`,
        data: bytes.slice(blobOffset, blobOffset + blobSize),
      });
    } else {
      warnings.push(`Variation ${variationIndex} ${kind} ${stage} payload exceeds the 128 MiB export limit.`);
    }
    return blob;
  };

  for (let stageIndex = 0; stageIndex < STAGES.length; stageIndex += 1) {
    const stage = STAGES[stageIndex];
    const stageOffset = readI64(view, bytes, offset + 8 + stageIndex * 8, `${stage} stage pointer`);
    if (!stageOffset) continue;
    if (stageOffset < 0 || stageOffset >= bytes.length) {
      warnings.push(`Variation ${variationIndex} ${kind} ${stage} header points outside the file.`);
      continue;
    }
    const stageInfo = { name: stage, type: compression === 1 ? "compressed" : format === 3 ? "source" : "binary", blobs: [] };
    if (compression === 1) {
      range(bytes, stageOffset, 16, `${stage} compressed header`);
      const compressedSize = readU32(view, bytes, stageOffset, `${stage} compressed size`);
      const decompressedSize = readU32(view, bytes, stageOffset + 4, `${stage} decompressed size`);
      const blobOffset = readI64(view, bytes, stageOffset + 8, `${stage} compressed data pointer`);
      const blob = addBlob(stage, 0, blobOffset, compressedSize, "compressed", decompressedSize);
      if (blob) stageInfo.blobs.push(blob);
    } else if (format === 3) {
      range(bytes, stageOffset, 32, `${stage} source header`);
      const codeCount = readU16(view, bytes, stageOffset, `${stage} source count`);
      const sizeArray = readU64(view, bytes, stageOffset + 8, `${stage} source size table`);
      const offsetArray = readU64(view, bytes, stageOffset + 16, `${stage} source offset table`);
      if (codeCount > MAX_CODE_ENTRIES) throw new Error(`BNSH ${stage} has more than ${MAX_CODE_ENTRIES} source blobs.`);
      range(bytes, offsetArray, codeCount * 8, `${stage} source offsets`);
      range(bytes, sizeArray, codeCount * 4, `${stage} source sizes`);
      for (let index = 0; index < codeCount; index += 1) {
        const blobOffset = readI64(view, bytes, offsetArray + index * 8, `${stage} source pointer`);
        const blobSize = readU32(view, bytes, sizeArray + index * 4, `${stage} source size`);
        const blob = addBlob(stage, index, blobOffset, blobSize, "source");
        if (blob) stageInfo.blobs.push(blob);
      }
      stageInfo.codeCount = codeCount;
    } else {
      range(bytes, stageOffset, 64, `${stage} binary header`);
      const firstOffset = readI64(view, bytes, stageOffset + 8, `${stage} first binary pointer`);
      const secondOffset = readI64(view, bytes, stageOffset + 16, `${stage} second binary pointer`);
      const firstSize = readU32(view, bytes, stageOffset + 24, `${stage} first binary size`);
      const secondSize = readU32(view, bytes, stageOffset + 28, `${stage} second binary size`);
      const first = addBlob(stage, 0, firstOffset, secondSize, "binary");
      const second = addBlob(stage, 1, secondOffset, firstSize, "binary");
      if (first) stageInfo.blobs.push(first);
      if (second) stageInfo.blobs.push(second);
    }
    program.stages.push(stageInfo);
  }

  if (offset + 112 <= bytes.length) {
    const memorySize = readU32(view, bytes, offset + 96, "shader memory size");
    const memoryOffset = readI64(view, bytes, offset + 104, "shader memory pointer");
    if (memorySize && memoryOffset >= 0 && memoryOffset + memorySize <= bytes.length) {
      program.memoryData = { offset: memoryOffset, size: memorySize };
    } else if (memorySize) {
      warnings.push(`Variation ${variationIndex} ${kind} scratch memory points outside the file.`);
    }
  }
  program.reflection = readReflection(view, bytes, offset, warnings);
  return program;
}

/** Parse Switch BNSH headers, variations, stage payloads and available reflection metadata. */
export function readBnsh(input) {
  const bytes = asBytes(input);
  if (bytes.length < 0x84 || decoder.decode(bytes.subarray(0, 4)) !== "BNSH") {
    throw new Error("This is not a complete Switch BNSH archive.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const versionValue = readU32(view, bytes, 8, "version");
  const bom = readU16(view, bytes, 12, "byte-order mark");
  if (bom !== 0xfeff) throw new Error("Only little-endian Switch BNSH files are supported.");
  const filenameOffset = readU32(view, bytes, 16, "filename pointer");
  const pathOffset = readU32(view, bytes, 20, "path offset");
  const relocationTableOffset = readU32(view, bytes, 24, "relocation-table offset");
  const declaredFileSize = readU32(view, bytes, 28, "file size");
  if (decoder.decode(bytes.subarray(0x60, 0x64)) !== "grsc") throw new Error("BNSH is missing its grsc block.");
  const blockOffset = readU32(view, bytes, 0x64, "grsc block offset");
  const blockSize = readU64(view, bytes, 0x68, "grsc block size");
  const variationCount = readU32(view, bytes, 0x7c, "variation count");
  const variationOffset = readU32(view, bytes, 0x80, "variation table pointer");
  if (!variationCount || variationCount > MAX_VARIATIONS) throw new Error(`BNSH variation count must be 1–${MAX_VARIATIONS}.`);
  range(bytes, variationOffset, variationCount * 0x40, "variation table");
  const warnings = [];
  if (declaredFileSize && declaredFileSize !== bytes.length) warnings.push("BNSH declared file size differs from the loaded byte length.");
  if (blockOffset && blockOffset > bytes.length) warnings.push("BNSH grsc block offset points outside the file.");
  const filename = filenameOffset ? readLengthPrefixedString(view, bytes, filenameOffset, 4, "filename", 4096) : "";
  const entries = [];
  const variations = [];
  for (let index = 0; index < variationCount; index += 1) {
    const offset = variationOffset + index * 0x40;
    const sourceOffset = readI64(view, bytes, offset, "source program pointer");
    const binaryOffset = readI64(view, bytes, offset + 16, "binary program pointer");
    const sourcePlausible = programIsPlausible(view, bytes, sourceOffset);
    const binaryPlausible = programIsPlausible(view, bytes, binaryOffset);
    let programs = [];
    if (sourcePlausible && binaryPlausible && sourceOffset !== binaryOffset &&
        sourceOffset + binaryOffset !== sourceOffset && sourceOffset + binaryOffset !== binaryOffset) {
      programs = [
        decodeProgram(view, bytes, sourceOffset, index, "source_program", warnings, entries),
        decodeProgram(view, bytes, binaryOffset, index, "binary_program", warnings, entries),
      ];
    } else if (sourcePlausible && !binaryPlausible && binaryOffset === 0) {
      programs = [decodeProgram(view, bytes, sourceOffset, index, "program", warnings, entries)];
    } else if (binaryPlausible && !sourcePlausible && sourceOffset === 0) {
      programs = [decodeProgram(view, bytes, binaryOffset, index, "program", warnings, entries)];
    } else {
      const summedOffset = sourceOffset + binaryOffset;
      if (Number.isSafeInteger(summedOffset) && programIsPlausible(view, bytes, summedOffset)) {
        programs = [decodeProgram(view, bytes, summedOffset, index, "program", warnings, entries)];
      } else {
        warnings.push(`Variation ${index} has no valid shader program record.`);
      }
    }
    variations.push({ index, sourceProgramOffset: sourceOffset, binaryProgramOffset: binaryOffset, programs });
  }
  const version = [24, 16, 8, 0].map((shift) => (versionValue >>> shift) & 0xff).join(".");
  return {
    metadata: {
      format: "BNSH shader archive",
      signature: "BNSH",
      version,
      byteOrder: "little-endian",
      alignment: bytes[14],
      target: bytes[15],
      filename,
      pathOffset,
      relocationTableOffset,
      fileSize: declaredFileSize,
      grsc: { offset: blockOffset, size: blockSize },
      variationCount,
      variations,
      note: "Inspection and raw payload export only. GPU machine code is not disassembled, shader editing/recompilation is unsupported, and parser coverage uses synthetic fixtures; real-file compatibility is not verified.",
    },
    entries,
    warnings,
  };
}
