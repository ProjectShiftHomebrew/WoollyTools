function assertRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`${label} is outside the BFSEQ file.`);
  }
}

function readU16(bytes, offset, bigEndian) {
  assertRange(bytes, offset, 2, "BFSEQ 16-bit field");
  return bigEndian
    ? (bytes[offset] << 8) | bytes[offset + 1]
    : bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes, offset, bigEndian) {
  assertRange(bytes, offset, 4, "BFSEQ 32-bit field");
  return bigEndian
    ? ((bytes[offset] * 0x1000000) + (bytes[offset + 1] << 16) +
      (bytes[offset + 2] << 8) + bytes[offset + 3]) >>> 0
    : ((bytes[offset + 3] * 0x1000000) + (bytes[offset + 2] << 16) +
      (bytes[offset + 1] << 8) + bytes[offset]) >>> 0;
}

function findSection(bytes, signature, fileEnd, bigEndian) {
  for (let offset = 0x20; offset + 8 <= fileEnd; offset += 4) {
    if (String.fromCharCode(...bytes.subarray(offset, offset + 4)) !== signature) continue;
    const size = readU32(bytes, offset + 4, bigEndian);
    if (size >= 8 && offset + size <= fileEnd) {
      return { signature, offset, size, dataOffset: offset + 8, dataSize: size - 8 };
    }
  }
  return null;
}

export function extractFseq(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (bytes.length < 32 || String.fromCharCode(...bytes.subarray(0, 4)) !== "FSEQ") {
    throw new Error("This is not a valid BFSEQ/FSEQ sequence file.");
  }
  const bom = (bytes[4] << 8) | bytes[5];
  const bigEndian = bom === 0xfeff;
  if (!bigEndian && bom !== 0xfffe) throw new Error("FSEQ has an unsupported byte-order marker.");
  const version = readU16(bytes, 6, bigEndian);
  const declaredSize = readU32(bytes, 12, bigEndian);
  const fileEnd = declaredSize >= 32 && declaredSize <= bytes.length ? declaredSize : bytes.length;
  const data = findSection(bytes, "DATA", fileEnd, bigEndian);
  if (!data || data.dataSize === 0) throw new Error("FSEQ has no safely bounded DATA sequence section.");
  const labels = findSection(bytes, "LABL", fileEnd, bigEndian);
  const entries = [
    { name: "sequence_data.seq", data: bytes.slice(data.dataOffset, data.dataOffset + data.dataSize) },
  ];
  if (labels) entries.push({ name: "sequence_labels.labl", data: bytes.slice(labels.offset, labels.offset + labels.size) });
  const manifest = {
    format: "FSEQ",
    description: "NintendoWare Wii U sequence container",
    version,
    byteOrder: bigEndian ? "big-endian" : "little-endian",
    declaredSize,
    dataSection: { offset: data.offset, size: data.size, codeBytes: data.dataSize },
    labelSection: labels ? { offset: labels.offset, size: labels.size, bytes: labels.size } : null,
    note: "The DATA bytes are sequence event code, not rendered audio. A bank/sample-aware sequence synthesizer is required to produce WAV.",
  };
  entries.push({ name: "bfseq_info.json", data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) });
  return { metadata: manifest, entries, assets: [data, ...(labels ? [labels] : [])], warnings: [], manifest };
}

export function parseFseqHex(text) {
  if (typeof text !== "string") throw new TypeError("Enter FSEQ bytes as pairs of hexadecimal digits.");
  const tokens = text.trim().split(/[\s,]+/).filter(Boolean);
  if (!tokens.length) throw new Error("Enter at least one FSEQ sequence byte.");
  if (tokens.length > 64 * 1024 * 1024) throw new RangeError("FSEQ text exceeds the browser editor limit.");
  const bytes = new Uint8Array(tokens.length);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index].replace(/^0x/i, "");
    if (!/^[0-9a-f]{2}$/i.test(token)) {
      throw new Error(`Invalid FSEQ byte at item ${index + 1}; use exactly two hexadecimal digits per byte.`);
    }
    bytes[index] = Number.parseInt(token, 16);
  }
  return bytes;
}

export function formatFseqHex(inputBytes, bytesPerLine = 16) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (!Number.isInteger(bytesPerLine) || bytesPerLine < 1 || bytesPerLine > 64) {
    throw new RangeError("FSEQ hex line width must be between 1 and 64 bytes.");
  }
  const lines = [];
  for (let offset = 0; offset < bytes.length; offset += bytesPerLine) {
    lines.push(Array.from(bytes.subarray(offset, offset + bytesPerLine), (byte) =>
      byte.toString(16).padStart(2, "0")).join(" "));
  }
  return lines.join("\n");
}

export function replaceFseqData(inputBytes, sequenceBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const sequence = sequenceBytes instanceof Uint8Array ? sequenceBytes : new Uint8Array(sequenceBytes);
  const parsed = extractFseq(bytes);
  const section = parsed.assets[0];
  if (sequence.length !== section.dataSize) {
    throw new RangeError(`FSEQ DATA must stay ${section.dataSize} bytes so section offsets and labels remain unchanged.`);
  }
  const output = bytes.slice();
  output.set(sequence, section.dataOffset);
  return output;
}
