const utf8Decoder = new TextDecoder("utf-8");
const utf16beDecoder = new TextDecoder("utf-16be");
const utf8Encoder = new TextEncoder();

function assertRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`${label} is outside the MSBP file.`);
  }
}

function readU16(bytes, offset, bigEndian) {
  assertRange(bytes, offset, 2, "MSBP 16-bit field");
  return bigEndian
    ? (bytes[offset] << 8) | bytes[offset + 1]
    : bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes, offset, bigEndian) {
  assertRange(bytes, offset, 4, "MSBP 32-bit field");
  return bigEndian
    ? ((bytes[offset] * 0x1000000) + (bytes[offset + 1] << 16) +
      (bytes[offset + 2] << 8) + bytes[offset + 3]) >>> 0
    : ((bytes[offset + 3] * 0x1000000) + (bytes[offset + 2] << 16) +
      (bytes[offset + 1] << 8) + bytes[offset]) >>> 0;
}

function readText(bytes, offset, end, encoding) {
  if (encoding === 1) {
    let cursor = offset;
    while (cursor + 1 < end && (cursor - offset) < 8192) {
      if (bytes[cursor] === 0 && bytes[cursor + 1] === 0) break;
      cursor += 2;
    }
    return utf16beDecoder.decode(bytes.subarray(offset, cursor));
  }
  let cursor = offset;
  while (cursor < end && bytes[cursor] !== 0 && cursor - offset < 8192) cursor += 1;
  return utf8Decoder.decode(bytes.subarray(offset, cursor));
}

function decodeCti1(bytes, dataOffset, dataLength, bigEndian, encoding) {
  if (dataLength < 4) throw new Error("CTI1 section is missing its entry count.");
  const count = readU32(bytes, dataOffset, bigEndian);
  if (count > 100_000 || 4 + count * 4 > dataLength) {
    throw new Error("CTI1 string-offset table is invalid.");
  }
  const strings = [];
  for (let index = 0; index < count; index += 1) {
    const relativeOffset = readU32(bytes, dataOffset + 4 + index * 4, bigEndian);
    if (relativeOffset >= dataLength) throw new Error(`CTI1 string ${index} points outside its section.`);
    strings.push({ index, offset: relativeOffset, text: readText(bytes, dataOffset + relativeOffset, dataOffset + dataLength, encoding) });
  }
  return strings;
}

function decodeSlb1(bytes, dataOffset, dataLength, bigEndian, encoding) {
  if (dataLength < 4) throw new Error("SLB1 section is missing its group count.");
  const count = readU32(bytes, dataOffset, bigEndian);
  if (count > 100_000 || 4 + count * 8 > dataLength) {
    throw new Error("SLB1 group-offset table is invalid.");
  }
  const groups = [];
  for (let index = 0; index < count; index += 1) {
    const entry = dataOffset + 4 + index * 8;
    const textCount = readU32(bytes, entry, bigEndian);
    const relativeOffset = readU32(bytes, entry + 4, bigEndian);
    if (textCount > 100_000 || relativeOffset >= dataLength) {
      throw new Error(`SLB1 group ${index} has invalid bounds.`);
    }
    let cursor = dataOffset + relativeOffset;
    const texts = [];
    for (let textIndex = 0; textIndex < textCount; textIndex += 1) {
      if (cursor >= dataOffset + dataLength) throw new Error(`SLB1 group ${index} text table is truncated.`);
      const text = readText(bytes, cursor, dataOffset + dataLength, encoding);
      cursor += (encoding === 1 ? text.length * 2 + 2 : new TextEncoder().encode(text).length + 1);
      assertRange(bytes, cursor, 2, `SLB1 group ${index} entry metadata`);
      const unknown = readU16(bytes, cursor, bigEndian);
      cursor += 2;
      texts.push({ text, unknown });
    }
    groups.push({ index, offset: relativeOffset, texts });
  }
  return groups;
}

export function decodeMsbp(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (bytes.length < 32 || String.fromCharCode(...bytes.subarray(0, 8)) !== "MsgPrjBn") {
    throw new Error("This is not a valid MSBP Message Studio project.");
  }
  const bom = (bytes[8] << 8) | bytes[9];
  const bigEndian = bom === 0xfeff;
  if (!bigEndian && bom !== 0xfffe) throw new Error("MSBP has an unsupported byte-order marker.");
  const encoding = bytes[12];
  const version = bytes[13];
  const sectionCount = readU16(bytes, 14, bigEndian);
  const declaredSize = readU32(bytes, 18, bigEndian);
  const fileEnd = declaredSize >= 32 && declaredSize <= bytes.length ? declaredSize : bytes.length;
  if (!sectionCount || sectionCount > 2048) throw new Error("MSBP has an invalid section count.");

  const entries = [];
  const warnings = [];
  const sections = [];
  let cursor = 32;
  const signatureCounts = new Map();
  for (let index = 0; index < sectionCount; index += 1) {
    assertRange(bytes, cursor, 16, `MSBP section ${index + 1} header`);
    const signature = String.fromCharCode(...bytes.subarray(cursor, cursor + 4));
    const sectionSize = readU32(bytes, cursor + 4, bigEndian);
    const dataOffset = cursor + 16;
    assertRange(bytes, dataOffset, sectionSize, `${signature} section`);
    const sectionEnd = dataOffset + sectionSize;
    const duplicateIndex = signatureCounts.get(signature) || 0;
    signatureCounts.set(signature, duplicateIndex + 1);
    const sectionName = `${signature}_${String(duplicateIndex).padStart(3, "0")}`;
    const paddedEnd = Math.min(bytes.length, Math.ceil(sectionEnd / 16) * 16);
    const section = {
      index,
      signature,
      offset: cursor,
      size: sectionSize,
      paddedEnd,
      raw: `sections/${sectionName}.bin`,
    };

    try {
      if (signature === "CTI1") section.strings = decodeCti1(bytes, dataOffset, sectionSize, bigEndian, encoding);
      else if (signature === "SLB1") section.groups = decodeSlb1(bytes, dataOffset, sectionSize, bigEndian, encoding);
    } catch (error) {
      warnings.push(`${signature} section ${index}: ${error instanceof Error ? error.message : String(error)}`);
    }
    sections.push(section);
    entries.push({ name: section.raw, data: bytes.slice(dataOffset, sectionEnd) });
    cursor = Math.ceil(sectionEnd / 16) * 16;
  }

  const manifest = {
    format: "MSBP",
    description: "Message Studio Binary Project",
    version,
    byteOrder: bigEndian ? "big-endian" : "little-endian",
    encoding: encoding === 1 ? "UTF-16BE" : "UTF-8",
    declaredSize,
    sectionCount,
    sections,
    warnings,
  };
  entries.push({ name: "msbp_project.json", data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`) });
  return { metadata: manifest, entries, assets: sections, warnings, manifest };
}

function encodeMsbpText(text, encoding) {
  if (typeof text !== "string" || text.includes("\u0000")) {
    throw new Error("MSBP strings must be text without embedded null terminators.");
  }
  if (encoding === 1) {
    const bytes = new Uint8Array((text.length + 1) * 2);
    const view = new DataView(bytes.buffer);
    for (let index = 0; index < text.length; index += 1) {
      view.setUint16(index * 2, text.charCodeAt(index), false);
    }
    if (new TextDecoder("utf-16be", { fatal: true }).decode(bytes) !== `${text}\u0000`) {
      throw new Error("MSBP text contains invalid UTF-16.");
    }
    return bytes;
  }
  const bytes = utf8Encoder.encode(`${text}\u0000`);
  if (new TextDecoder("utf-8", { fatal: true }).decode(bytes) !== `${text}\u0000`) {
    throw new Error("MSBP text cannot be represented as valid UTF-8.");
  }
  return bytes;
}

function writeUint32(target, offset, value, bigEndian) {
  new DataView(target.buffer, target.byteOffset, target.byteLength).setUint32(offset, value, !bigEndian);
}

function writeUint16(target, offset, value, bigEndian) {
  new DataView(target.buffer, target.byteOffset, target.byteLength).setUint16(offset, value, !bigEndian);
}

function encodeCti1(strings, encoding, bigEndian) {
  if (!Array.isArray(strings) || strings.length > 100_000) throw new Error("CTI1 strings are invalid or exceed the supported limit.");
  const encoded = strings.map((string, index) => {
    if (string.index !== index) throw new Error("CTI1 string order and indexes cannot change.");
    return encodeMsbpText(string.text, encoding);
  });
  const tableEnd = 4 + strings.length * 4;
  const bodyLength = tableEnd + encoded.reduce((sum, text) => sum + text.length, 0);
  if (bodyLength > 512 * 1024 * 1024) throw new Error("CTI1 exceeds the 512 MiB browser rebuild limit.");
  const body = new Uint8Array(bodyLength);
  writeUint32(body, 0, strings.length, bigEndian);
  let offset = tableEnd;
  encoded.forEach((text, index) => {
    writeUint32(body, 4 + index * 4, offset, bigEndian);
    body.set(text, offset);
    offset += text.length;
  });
  return body;
}

function encodeSlb1(groups, encoding, bigEndian) {
  if (!Array.isArray(groups) || groups.length > 100_000) throw new Error("SLB1 groups are invalid or exceed the supported limit.");
  const encodedGroups = groups.map((group, groupIndex) => {
    if (group.index !== groupIndex || !Array.isArray(group.texts) || group.texts.length > 100_000) {
      throw new Error("SLB1 group order or entry count cannot change.");
    }
    return group.texts.map((entry) => {
      if (!Number.isInteger(entry.unknown) || entry.unknown < 0 || entry.unknown > 0xffff) {
        throw new Error("SLB1 entry metadata must remain an unsigned 16-bit value.");
      }
      return { text: encodeMsbpText(entry.text, encoding), unknown: entry.unknown };
    });
  });
  const tableEnd = 4 + groups.length * 8;
  const dataLength = encodedGroups.reduce(
    (sum, group) => sum + group.reduce((groupSum, entry) => groupSum + entry.text.length + 2, 0),
    0,
  );
  if (tableEnd + dataLength > 512 * 1024 * 1024) {
    throw new Error("SLB1 exceeds the 512 MiB browser rebuild limit.");
  }
  const body = new Uint8Array(tableEnd + dataLength);
  writeUint32(body, 0, groups.length, bigEndian);
  let offset = tableEnd;
  encodedGroups.forEach((group, groupIndex) => {
    writeUint32(body, 4 + groupIndex * 8, group.length, bigEndian);
    writeUint32(body, 8 + groupIndex * 8, offset, bigEndian);
    for (const entry of group) {
      body.set(entry.text, offset);
      offset += entry.text.length;
      writeUint16(body, offset, entry.unknown, bigEndian);
      offset += 2;
    }
  });
  return body;
}

export function encodeMsbp(inputBytes, editedSections) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const parsed = decodeMsbp(bytes);
  const sections = Array.isArray(editedSections) ? editedSections : editedSections?.sections;
  if (!Array.isArray(sections) || sections.length !== parsed.assets.length) {
    throw new Error("MSBP rebuilding requires the original section order and count.");
  }
  const bigEndian = parsed.metadata.byteOrder === "big-endian";
  const encoding = bytes[12];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const replacements = new Map();
  for (const source of parsed.assets) {
    const edited = sections[source.index];
    if (!edited || edited.index !== source.index || edited.signature !== source.signature) {
      throw new Error("MSBP section order and signatures cannot change.");
    }
    if (edited.offset !== source.offset || edited.size !== source.size ||
        edited.paddedEnd !== source.paddedEnd || edited.raw !== source.raw) {
      throw new Error("MSBP section metadata cannot be changed.");
    }
    if (Object.keys(edited).some((key) =>
      !["index", "signature", "offset", "size", "paddedEnd", "raw", "strings", "groups"].includes(key),
    )) {
      throw new Error("MSBP sections contain unsupported fields.");
    }
    if ((!source.strings && edited.strings !== undefined) || (!source.groups && edited.groups !== undefined)) {
      throw new Error("Only successfully decoded CTI1 and SLB1 sections can be edited.");
    }
    if (source.signature === "CTI1" && source.strings) {
      const newStrings = edited.strings;
      if (!Array.isArray(newStrings) || newStrings.length !== source.strings.length) {
        throw new Error("CTI1 string count cannot change because other sections may reference its indexes.");
      }
      newStrings.forEach((entry, index) => {
        if (entry.index !== index || entry.offset !== source.strings[index].offset) {
          throw new Error("CTI1 string order and source offsets cannot change.");
        }
        if (Object.keys(entry).some((key) => !["index", "offset", "text"].includes(key))) {
          throw new Error("CTI1 strings contain unsupported fields.");
        }
      });
      if (newStrings.some((entry, index) => entry.text !== source.strings[index].text)) {
        replacements.set(source.index, encodeCti1(newStrings, encoding, bigEndian));
      }
    } else if (source.signature === "SLB1" && source.groups) {
      if (!Array.isArray(edited.groups) || edited.groups.length !== source.groups.length) {
        throw new Error("SLB1 group count cannot change.");
      }
      edited.groups.forEach((group, groupIndex) => {
        const original = source.groups[groupIndex];
        if (group.index !== groupIndex || group.offset !== original.offset ||
            !Array.isArray(group.texts) || group.texts.length !== original.texts.length) {
          throw new Error("SLB1 group order, offsets, and entry counts cannot change.");
        }
        if (Object.keys(group).some((key) => !["index", "offset", "texts"].includes(key))) {
          throw new Error("SLB1 groups contain unsupported fields.");
        }
        group.texts.forEach((entry, entryIndex) => {
          if (entry.unknown !== original.texts[entryIndex].unknown) {
            throw new Error("SLB1 unknown entry metadata cannot be changed.");
          }
          if (Object.keys(entry).some((key) => !["text", "unknown"].includes(key))) {
            throw new Error("SLB1 entries contain unsupported fields.");
          }
        });
      });
      const changed = source.groups.some((group, groupIndex) =>
        edited.groups[groupIndex].texts.some((entry, entryIndex) =>
          entry.text !== group.texts[entryIndex].text,
        ),
      );
      if (changed) {
        replacements.set(source.index, encodeSlb1(edited.groups, encoding, bigEndian));
      }
    }
  }
  if (!replacements.size) return bytes.slice();

  const chunks = [bytes.slice(0, 32)];
  for (const section of parsed.assets) {
    const body = replacements.get(section.index);
    if (!body) {
      chunks.push(bytes.slice(section.offset, section.paddedEnd));
      continue;
    }
    const chunk = new Uint8Array(Math.ceil((16 + body.length) / 16) * 16).fill(0xab);
    chunk.set(bytes.subarray(section.offset, section.offset + 16));
    writeUint32(chunk, 4, body.length, bigEndian);
    chunk.set(body, 16);
    chunks.push(chunk);
  }
  const lastSection = parsed.assets.at(-1);
  const tailOffset = lastSection?.paddedEnd ?? 32;
  if (tailOffset < bytes.length) chunks.push(bytes.slice(tailOffset));
  const outputLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (outputLength > 512 * 1024 * 1024) throw new Error("Rebuilt MSBP exceeds the 512 MiB browser limit.");
  const output = new Uint8Array(outputLength);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  new DataView(output.buffer).setUint32(18, output.length, !bigEndian);
  return output;
}
