const AUDIO_EXTENSIONS = new Map([
  ["FSEQ", ".bfseq"],
  ["CSEQ", ".bcseq"],
  ["RSEQ", ".rseq"],
  ["SSEQ", ".sseq"],
  ["FBNK", ".bfbnk"],
  ["CBNK", ".bcbnk"],
  ["FWAR", ".bfwar"],
  ["CWAR", ".bcwar"],
  ["FWSD", ".bfwsd"],
  ["CWSD", ".bcwsd"],
  ["FGRP", ".bfgrp"],
  ["CGRP", ".bcgrp"],
  ["FWAV", ".bfwav"],
  ["BWAV", ".bwav"],
  ["CWAV", ".bcwav"],
  ["FSTM", ".bfstm"],
  ["CSTM", ".bcstm"],
]);

function assertRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`${label} is outside the BFGRP file.`);
  }
}

function readU16(bytes, offset, bigEndian) {
  assertRange(bytes, offset, 2, "BFGRP 16-bit field");
  return bigEndian
    ? (bytes[offset] << 8) | bytes[offset + 1]
    : bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes, offset, bigEndian) {
  assertRange(bytes, offset, 4, "BFGRP 32-bit field");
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

function safeStem(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[\\/<>:"|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 100) || "audio";
}

export function extractBfgrpFiles(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (bytes.length < 20 || signatureAt(bytes, 0) !== "FGRP") {
    throw new Error("This is not a valid BFGRP audio group.");
  }

  const bom = (bytes[4] << 8) | bytes[5];
  const bigEndian = bom === 0xfeff;
  if (!bigEndian && bom !== 0xfffe) {
    throw new Error("BFGRP has an unsupported byte-order marker.");
  }
  const headerSize = readU16(bytes, 6, bigEndian);
  const version = readU32(bytes, 8, bigEndian);
  const declaredSize = readU32(bytes, 12, bigEndian);
  const blockCount = readU16(bytes, 16, bigEndian);
  const fileEnd = declaredSize >= 20 && declaredSize <= bytes.length ? declaredSize : bytes.length;
  if (headerSize < 20 || headerSize > fileEnd || !blockCount || blockCount > 4096) {
    throw new Error("BFGRP has invalid header or block-table values.");
  }
  assertRange(bytes, headerSize, blockCount * 12, "BFGRP block table");

  const blocks = [];
  for (let index = 0; index < blockCount; index += 1) {
    const blockOffset = headerSize + index * 12;
    const type = readU16(bytes, blockOffset, bigEndian);
    const offset = readU32(bytes, blockOffset + 4, bigEndian);
    const size = readU32(bytes, blockOffset + 8, bigEndian);
    if (offset < headerSize + blockCount * 12 || offset + 8 > fileEnd || size > fileEnd - offset) {
      continue;
    }
    blocks.push({ index, type, offset, size, signature: signatureAt(bytes, offset) });
  }

  const infoBlocks = blocks.filter((block) =>
    (block.type === 0x4000 || block.type === 0x7800) && block.signature === "INFO",
  );
  if (!infoBlocks.length) throw new Error("BFGRP has no valid INFO block.");

  const entries = [];
  const warnings = [];
  const manifestAssets = [];
  const seenDataRanges = new Set();
  for (const infoBlock of infoBlocks) {
    const infoOffset = infoBlock.offset;
    assertRange(bytes, infoOffset, 12, "BFGRP INFO header");
    const infoSize = readU32(bytes, infoOffset + 4, bigEndian);
    const entryCount = readU32(bytes, infoOffset + 8, bigEndian);
    const infoEnd = infoSize >= 12 && infoOffset + infoSize <= fileEnd
      ? infoOffset + infoSize
      : Math.min(fileEnd, infoOffset + Math.max(infoBlock.size, 12));
    if (entryCount > 100_000 || infoOffset + 12 + entryCount * 8 > infoEnd) {
      warnings.push(`INFO block at 0x${infoOffset.toString(16)} has an invalid entry table.`);
      continue;
    }

    for (let index = 0; index < entryCount; index += 1) {
      const referenceOffset = infoOffset + 12 + index * 8;
      const locationRelativeOffset = readU32(bytes, referenceOffset + 4, bigEndian);
      const locationOffset = infoOffset + locationRelativeOffset + index * 16;
      if (locationOffset < infoOffset || locationOffset + 16 > infoEnd) {
        warnings.push(`INFO entry ${index} points outside its block.`);
        continue;
      }
      const fileIndex = readU32(bytes, locationOffset, bigEndian);
      const fileReferenceOffset = readU32(bytes, locationOffset + 8, bigEndian);
      const fileSize = readU32(bytes, locationOffset + 12, bigEndian);
      const fileInfoOffset = locationOffset + fileReferenceOffset;
      if (fileInfoOffset < infoOffset || fileInfoOffset + 8 > fileEnd ||
          signatureAt(bytes, fileInfoOffset) !== "FILE") {
        warnings.push(`INFO entry ${index} has no valid FILE payload reference.`);
        continue;
      }
      const payloadSize = readU32(bytes, fileInfoOffset + 4, bigEndian);
      const payloadOffset = fileInfoOffset + 8;
      const boundedSize = payloadSize <= fileEnd - payloadOffset
        ? payloadSize
        : fileSize <= fileEnd - payloadOffset ? fileSize : 0;
      if (!boundedSize) {
        warnings.push(`INFO entry ${index} has an invalid FILE payload size.`);
        continue;
      }
      const rangeKey = `${payloadOffset}:${boundedSize}`;
      if (seenDataRanges.has(rangeKey)) continue;
      seenDataRanges.add(rangeKey);

      const signature = signatureAt(bytes, payloadOffset);
      const extension = AUDIO_EXTENSIONS.get(signature);
      const stem = `audio_${String(index).padStart(4, "0")}_${String(fileIndex).padStart(4, "0")}`;
      const name = `${extension ? "audio" : "unrecognized_assets"}/${stem}${extension || ".dat"}`;
      const data = bytes.slice(payloadOffset, payloadOffset + boundedSize);
      entries.push({ name, data });
      manifestAssets.push({
        index,
        fileIndex,
        name,
        signature: signature || null,
        bytes: boundedSize,
        recognized: Boolean(extension),
      });
      if (!extension) {
        warnings.push(`FILE payload ${fileIndex} has ${signature || "unknown"} signature; extracted as raw .dat without conversion.`);
      }
    }
  }

  if (!entries.length) {
    throw new Error("BFGRP's INFO tables did not contain any safely extractable FILE payloads.");
  }
  const manifest = {
    format: "BFGRP",
    version,
    byteOrder: bigEndian ? "big-endian" : "little-endian",
    blockCount,
    infoBlocks: infoBlocks.map(({ type, offset, size }) => ({ type: `0x${type.toString(16)}`, offset, size })),
    assetCount: entries.length,
    assets: manifestAssets,
    warnings,
  };
  entries.push({ name: "bfgrp_library.json", data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) });
  return { metadata: { version, byteOrder: manifest.byteOrder, blockCount }, entries, assets: manifestAssets, warnings, manifest };
}
