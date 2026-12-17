import { readNintendoAudio } from "./nintendo-audio.js";

const decoder = new TextDecoder("utf-8");
const BARS_AUDIO_EXTENSIONS = new Map([
  ["FWAV", ".bfwav"],
  ["BWAV", ".bwav"],
  ["FSTM", ".bfstm"],
  ["CSTM", ".bcstm"],
  ["RSTM", ".brstm"],
  ["RWAV", ".brwav"],
  ["CWAV", ".bcwav"],
]);

function assertRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`${label} is outside the BARS file.`);
  }
}

function readU16(bytes, offset, bigEndian) {
  assertRange(bytes, offset, 2, "BARS 16-bit field");
  return bigEndian
    ? (bytes[offset] << 8) | bytes[offset + 1]
    : bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes, offset, bigEndian) {
  assertRange(bytes, offset, 4, "BARS 32-bit field");
  return bigEndian
    ? ((bytes[offset] * 0x1000000) + (bytes[offset + 1] << 16) +
      (bytes[offset + 2] << 8) + bytes[offset + 3]) >>> 0
    : ((bytes[offset + 3] * 0x1000000) + (bytes[offset + 2] << 16) +
      (bytes[offset + 1] << 8) + bytes[offset]) >>> 0;
}

function signatureAt(bytes, offset) {
  if (offset < 0 || offset + 4 > bytes.length) return "";
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

function safeStem(value, fallback) {
  const cleaned = String(value || "")
    .normalize("NFKC")
    .replace(/[\\/<>:"|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 120);
  return cleaned || fallback;
}

function readAmtaName(bytes, offset, end, bigEndian) {
  if (signatureAt(bytes, offset) !== "AMTA" || offset + 0x30 > end) return "";
  const relativeNameOffset = readU32(bytes, offset + 0x24, bigEndian);
  const nameOffset = offset + 0x24 + relativeNameOffset;
  if (nameOffset < offset + 0x28 || nameOffset >= end) return "";
  let nameEnd = nameOffset;
  while (nameEnd < end && bytes[nameEnd] !== 0 && nameEnd - nameOffset < 512) nameEnd += 1;
  return decoder.decode(bytes.subarray(nameOffset, nameEnd)).replace(/\0/g, "");
}

function chunkLength(bytes, offset, signature, fileEnd, bigEndian, nextOffset) {
  if (offset + 12 > fileEnd) return 0;
  if (["FWAV", "CWAV", "FSTM", "CSTM", "RSTM", "RWAV"].includes(signature) && offset + 16 <= fileEnd) {
    const audioSize = readU32(bytes, offset + 12, bigEndian);
    if (audioSize >= 16 && offset + audioSize <= fileEnd) return audioSize;
  }
  const declaredLength = readU32(bytes, offset + 8, bigEndian);
  if (declaredLength >= 12 && offset + declaredLength <= fileEnd) return declaredLength;
  const fallbackEnd = nextOffset > offset ? Math.min(nextOffset, fileEnd) : fileEnd;
  return fallbackEnd - offset;
}

function align(value, boundary) {
  return Math.ceil(value / boundary) * boundary;
}

function writeU32(bytes, offset, value, bigEndian) {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(offset, value, !bigEndian);
}

export function extractBarsAudio(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (bytes.length < 16 || signatureAt(bytes, 0) !== "BARS") {
    throw new Error("This is not a valid BARS sound archive.");
  }

  const bom = (bytes[8] << 8) | bytes[9];
  const bigEndian = bom === 0xfeff;
  if (!bigEndian && bom !== 0xfffe) {
    throw new Error("BARS has an unsupported byte-order marker.");
  }

  const declaredSize = readU32(bytes, 4, bigEndian);
  const fileEnd = declaredSize >= 16 && declaredSize <= bytes.length ? declaredSize : bytes.length;
  const version = readU16(bytes, 10, bigEndian);
  const assetCount = readU32(bytes, 12, bigEndian);
  if (!assetCount || assetCount > 100_000) {
    throw new Error("BARS has an invalid asset count.");
  }

  const hashTableStart = 16;
  const pairTableStart = hashTableStart + assetCount * 4;
  const tableEnd = pairTableStart + assetCount * 8;
  if (!Number.isSafeInteger(tableEnd) || tableEnd > fileEnd) {
    throw new Error("BARS asset tables are truncated or invalid.");
  }

  const references = [];
  const offsets = [];
  for (let index = 0; index < assetCount; index += 1) {
    const hash = readU32(bytes, hashTableStart + index * 4, bigEndian);
    const pairOffset = pairTableStart + index * 8;
    const metadataOffset = readU32(bytes, pairOffset, bigEndian);
    const audioOffset = readU32(bytes, pairOffset + 4, bigEndian);
    references.push({ index, hash, metadataOffset, audioOffset });
    for (const offset of [metadataOffset, audioOffset]) {
      if (offset !== 0xffffffff && offset >= tableEnd && offset < fileEnd) offsets.push(offset);
    }
  }
  offsets.sort((a, b) => a - b);

  const entries = [];
  const warnings = [];
  const assets = [];
  for (const reference of references) {
    const assetNumber = String(reference.index).padStart(4, "0");
    const metadataOffset = reference.metadataOffset;
    const audioOffset = reference.audioOffset;
    let sourceName = "";
    let metadataEntry = null;

    if (metadataOffset !== 0xffffffff && metadataOffset < fileEnd) {
      const metadataSignature = signatureAt(bytes, metadataOffset);
      if (metadataSignature === "AMTA" && metadataOffset + 12 <= fileEnd) {
        const metadataSize = readU32(bytes, metadataOffset + 8, bigEndian);
        const nextOffset = offsets.find((offset) => offset > metadataOffset) ?? fileEnd;
        const boundedSize = metadataSize >= 12 && metadataOffset + metadataSize <= fileEnd
          ? metadataSize
          : Math.max(0, nextOffset - metadataOffset);
        if (boundedSize >= 12) {
          sourceName = readAmtaName(bytes, metadataOffset, metadataOffset + boundedSize, bigEndian);
          const stem = safeStem(sourceName, `asset_${assetNumber}`);
          metadataEntry = {
            name: `metadata/${assetNumber}_${stem}.amta`,
            data: bytes.slice(metadataOffset, metadataOffset + boundedSize),
          };
          entries.push(metadataEntry);
        } else {
          warnings.push(`Asset ${reference.index}: the AMTA metadata chunk has no valid size.`);
        }
      } else if (metadataSignature) {
        warnings.push(`Asset ${reference.index}: metadata offset points to ${metadataSignature}, not AMTA.`);
      }
    }

    let audioEntry = null;
    let audioSignature = "";
    if (audioOffset !== 0xffffffff && audioOffset < fileEnd) {
      audioSignature = signatureAt(bytes, audioOffset);
      const extension = BARS_AUDIO_EXTENSIONS.get(audioSignature);
      const nextOffset = offsets.find((offset) => offset > audioOffset) ?? fileEnd;
      const audioSize = chunkLength(bytes, audioOffset, audioSignature, fileEnd, bigEndian, nextOffset);
      if (audioSize > 0) {
        const stem = safeStem(sourceName, `asset_${assetNumber}`);
        audioEntry = {
          name: `${extension ? "audio" : "unrecognized_assets"}/${assetNumber}_${stem}${extension || ".dat"}`,
          data: bytes.slice(audioOffset, audioOffset + audioSize),
        };
        entries.push(audioEntry);
        if (!extension) {
          warnings.push(`Asset ${reference.index}: ${audioSignature || "unknown"} payload was extracted as raw .dat; no decoder is available.`);
        }
      } else {
        warnings.push(`Asset ${reference.index}: audio payload could not be bounded safely.`);
      }
    }

    assets.push({
      index: reference.index,
      hash: reference.hash,
      name: sourceName || `asset_${assetNumber}`,
      metadata: metadataEntry?.name ?? null,
      audio: audioEntry?.name ?? null,
      audioSignature: audioSignature || null,
      audioBytes: audioEntry?.data.byteLength ?? 0,
    });
  }

  const manifest = {
    format: "BARS",
    version,
    byteOrder: bigEndian ? "big-endian" : "little-endian",
    assetCount,
    extractedFiles: entries.length,
    assets,
    warnings,
  };
  return { metadata: { version, byteOrder: manifest.byteOrder, assetCount }, entries, assets, warnings, manifest };
}

/** Rebuilds a BARS archive with one replacement wave and relocated payload offsets. */
export function replaceBarsAudio(inputBytes, assetIndex, replacementInput) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const parsed = extractBarsAudio(bytes);
  const asset = parsed.assets.find((entry) => entry.index === assetIndex);
  if (!asset?.audio || !asset.audioSignature) {
    throw new Error(`BARS asset ${assetIndex} has no replaceable audio payload.`);
  }
  if (!["FWAV", "CWAV", "FSTM", "CSTM"].includes(asset.audioSignature)) {
    throw new Error(`${asset.audioSignature} audio replacement is not supported yet.`);
  }
  const replacement = replacementInput instanceof Uint8Array
    ? replacementInput
    : new Uint8Array(replacementInput);
  if (replacement.length < 16 ||
      !["FWAV", "CWAV", "FSTM", "CSTM"].includes(signatureAt(replacement, 0))) {
    throw new Error("The replacement must be a complete FWAV, CWAV, FSTM, or CSTM file.");
  }
  if (signatureAt(replacement, 0) !== asset.audioSignature) {
    throw new Error(`Replacement ${signatureAt(replacement, 0)} does not match the original ${asset.audioSignature} payload.`);
  }
  readNintendoAudio(replacement);

  const bom = (bytes[8] << 8) | bytes[9];
  const bigEndian = bom === 0xfeff;
  const declaredSize = readU32(bytes, 4, bigEndian);
  const fileEnd = declaredSize >= 16 && declaredSize <= bytes.length ? declaredSize : bytes.length;
  const assetCount = readU32(bytes, 12, bigEndian);
  const hashTableStart = 16;
  const pairTableStart = hashTableStart + assetCount * 4;
  const tableEnd = pairTableStart + assetCount * 8;
  if (tableEnd > fileEnd) throw new Error("BARS tables are truncated; refusing to rebuild.");
  const targetAudioOffset = readU32(bytes, pairTableStart + assetIndex * 8 + 4, bigEndian);

  const offsets = new Set();
  const references = [];
  for (let index = 0; index < assetCount; index += 1) {
    const pair = pairTableStart + index * 8;
    const metadataOffset = readU32(bytes, pair, bigEndian);
    const audioOffset = readU32(bytes, pair + 4, bigEndian);
    for (const offset of [metadataOffset, audioOffset]) {
      if (offset === 0xffffffff) continue;
      if (offset < tableEnd || offset >= fileEnd) {
        throw new Error(`BARS asset ${index} has an out-of-range payload pointer.`);
      }
      offsets.add(offset);
    }
    references.push({ metadataOffset, audioOffset });
  }
  const sharedTarget = references.filter((entry) => entry.audioOffset === targetAudioOffset).length;
  if (sharedTarget !== 1 || references.some((entry) => entry.metadataOffset === targetAudioOffset)) {
    throw new Error("This BARS audio payload is shared or overlaps metadata and cannot be replaced independently.");
  }

  const sortedOffsets = [...offsets].sort((a, b) => a - b);
  const chunks = [];
  for (let index = 0; index < sortedOffsets.length; index += 1) {
    const offset = sortedOffsets[index];
    const nextOffset = sortedOffsets[index + 1] ?? fileEnd;
    const signature = signatureAt(bytes, offset);
    let chunkSize = 0;
    if (signature === "AMTA" && offset + 12 <= fileEnd) {
      chunkSize = readU32(bytes, offset + 8, bigEndian);
    } else if (["FWAV", "CWAV", "FSTM", "CSTM"].includes(signature) && offset + 16 <= fileEnd) {
      chunkSize = readU32(bytes, offset + 12, bigEndian);
    } else if (offset + 12 <= fileEnd) {
      chunkSize = readU32(bytes, offset + 8, bigEndian);
    }
    if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0 || chunkSize > nextOffset - offset) {
      chunkSize = nextOffset - offset;
    }
    let data = bytes.slice(offset, offset + chunkSize);
    if (offset === targetAudioOffset) data = replacement;
    const trailing = bytes.subarray(offset + chunkSize, nextOffset);
    if (trailing.length && offset !== targetAudioOffset) {
      const withPadding = new Uint8Array(data.length + trailing.length);
      withPadding.set(data);
      withPadding.set(trailing, data.length);
      data = withPadding;
    }
    chunks.push({ oldOffset: offset, data });
  }

  let outputSize = align(tableEnd, 0x20);
  const movedOffsets = new Map();
  for (const chunk of chunks) {
    outputSize = align(outputSize, 0x20);
    movedOffsets.set(chunk.oldOffset, outputSize);
    outputSize += chunk.data.length;
  }
  outputSize = align(outputSize, 0x20);
  if (!Number.isSafeInteger(outputSize) || outputSize > 0xffffffff) {
    throw new RangeError("Rebuilt BARS exceeds the format's 32-bit file-size limit.");
  }
  const output = new Uint8Array(outputSize);
  output.set(bytes.subarray(0, tableEnd));
  writeU32(output, 4, outputSize, bigEndian);
  let cursor = align(tableEnd, 0x20);
  for (const chunk of chunks) {
    cursor = align(cursor, 0x20);
    output.set(chunk.data, cursor);
    cursor += chunk.data.length;
  }
  for (let index = 0; index < references.length; index += 1) {
    const pair = pairTableStart + index * 8;
    const { metadataOffset, audioOffset } = references[index];
    if (metadataOffset !== 0xffffffff) writeU32(output, pair, movedOffsets.get(metadataOffset), bigEndian);
    if (audioOffset !== 0xffffffff) writeU32(output, pair + 4, movedOffsets.get(audioOffset), bigEndian);
  }
  const reopened = extractBarsAudio(output);
  const rebuiltAsset = reopened.assets.find((entry) => entry.index === assetIndex);
  if (!rebuiltAsset?.audio || rebuiltAsset.audioBytes < replacement.length) {
    throw new Error("Rebuilt BARS did not preserve the replacement audio payload.");
  }
  return output;
}
