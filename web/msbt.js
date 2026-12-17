const decoder = new TextDecoder("utf-8");

function requireRange(bytes, offset, length, description) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > bytes.length
  ) {
    throw new Error(`The MSBT file has a truncated ${description} section.`);
  }
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function decodeMessage(bytes, encoding, littleEndian) {
  let text;
  if (encoding === 0) {
    text = new TextDecoder("utf-8").decode(bytes);
  } else {
    const aligned = bytes.subarray(0, bytes.length - (bytes.length % 2));
    text = new TextDecoder(littleEndian ? "utf-16le" : "utf-16be").decode(aligned);
  }
  return text.replace(/\u0000+$/g, "");
}

function decodeMessageControlSegments(bytes, encoding, littleEndian) {
  const unitSize = encoding === 0 ? 1 : 2;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readUnit = (offset) => unitSize === 1
    ? bytes[offset]
    : view.getUint16(offset, littleEndian);
  const tokens = [];
  const parts = [];
  let textStart = 0;
  let offset = 0;

  while (offset + unitSize <= bytes.length) {
    const marker = readUnit(offset);
    if (marker === 0x000f) return { editable: false, tokens: [] };
    if (marker !== 0x000e) {
      offset += unitSize;
      continue;
    }

    const headerSize = unitSize + 6;
    if (offset + headerSize > bytes.length) return { editable: false, tokens: [] };
    const payloadLength = view.getUint16(offset + unitSize + 4, littleEndian);
    const tokenLength = headerSize + payloadLength;
    if (unitSize === 2 && payloadLength % 2 !== 0) return { editable: false, tokens: [] };
    if (offset + tokenLength > bytes.length) return { editable: false, tokens: [] };

    if (offset > textStart) {
      parts.push(decodeMessage(bytes.subarray(textStart, offset), encoding, littleEndian));
    }
    const tokenBytes = bytes.slice(offset, offset + tokenLength);
    const tokenHex = hex(tokenBytes);
    tokens.push({ rawHex: tokenHex });
    parts.push(`⟦MSBT:${tokenHex}⟧`);
    offset += tokenLength;
    textStart = offset;
  }

  if (!tokens.length) return null;
  if (textStart < bytes.length) {
    parts.push(decodeMessage(bytes.subarray(textStart), encoding, littleEndian));
  }
  return { editable: true, tokens, text: parts.join("") };
}

function msbtLabelHash(bytes) {
  let hash = 0;
  for (const byte of bytes) hash = (Math.imul(hash, 0x492) + byte) >>> 0;
  return hash;
}

function readMsbtLabels(bytes, labelSection, textCount, readU32) {
  const labelsByIndex = new Map();
  if (!labelSection) return { labelsByIndex, labelGroups: null };
  if (labelSection.size < 4) throw new Error("The MSBT label section is incomplete.");
  const groupCount = readU32(labelSection.bodyStart);
  if (groupCount > 65_536) throw new Error("The MSBT declares too many label groups.");
  const tableLength = 4 + groupCount * 8;
  requireRange(bytes, labelSection.bodyStart, tableLength, "label group table");
  const groups = [];
  const ranges = [];
  for (let groupIndex = 0; groupIndex < groupCount; groupIndex += 1) {
    const tableOffset = labelSection.bodyStart + 4 + groupIndex * 8;
    const labelCount = readU32(tableOffset);
    const relativeOffset = readU32(tableOffset + 4);
    if (labelCount > 1_000_000) throw new Error("The MSBT declares too many labels.");
    const group = { labelCount, relativeOffset, entries: [], start: null, end: null };
    if (labelCount) {
      let position = labelSection.bodyStart + relativeOffset;
      group.start = position - labelSection.bodyStart;
      for (let item = 0; item < labelCount; item += 1) {
        requireRange(bytes, position, 1, "label");
        const nameLength = bytes[position];
        position += 1;
        requireRange(bytes, position, nameLength + 4, "label");
        let name;
        try {
          name = new TextDecoder("utf-8", { fatal: true })
            .decode(bytes.subarray(position, position + nameLength));
        } catch {
          throw new Error("The MSBT contains a label that is not valid UTF-8.");
        }
        const nameBytes = bytes.slice(position, position + nameLength);
        position += nameLength;
        const messageIndex = readU32(position);
        position += 4;
        const entry = { name, nameBytes, messageIndex, validMessageIndex: messageIndex < textCount };
        group.entries.push(entry);
        if (messageIndex < textCount) {
          const names = labelsByIndex.get(messageIndex) || [];
          names.push(name);
          labelsByIndex.set(messageIndex, names);
        }
      }
      group.end = position - labelSection.bodyStart;
      if (position > labelSection.bodyEnd) {
        throw new Error("The MSBT label records exceed the LBL1 section.");
      }
      if (group.start < tableLength) {
        throw new Error("The MSBT label records overlap their group table.");
      }
      ranges.push({ start: group.start, end: group.end, groupIndex });
    }
    groups.push(group);
  }
  ranges.sort((left, right) => left.start - right.start);
  for (let index = 1; index < ranges.length; index += 1) {
    if (ranges[index].start < ranges[index - 1].end) {
      throw new Error("The MSBT label groups have overlapping records.");
    }
  }
  return {
    labelsByIndex,
    labelGroups: { groupCount, tableLength, groups, ranges },
  };
}

function encodeMsbtLabelBody(bytes, labelSection, labelGroups, renamedLabels, writeU32) {
  const { groupCount, tableLength, groups, ranges } = labelGroups;
  const outputGroups = Array.from({ length: groupCount }, () => []);
  const labelsSeen = new Set();
  const labelOrdinals = new Map();
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    for (const entry of groups[groupIndex].entries) {
      let name = entry.name;
      if (renamedLabels.has(entry.messageIndex)) {
        const ordinal = labelOrdinals.get(entry.messageIndex) || 0;
        name = renamedLabels.get(entry.messageIndex)[ordinal];
        labelOrdinals.set(entry.messageIndex, ordinal + 1);
      }
      if (labelsSeen.has(name)) throw new Error(`MSBT label "${name}" is used more than once.`);
      labelsSeen.add(name);
      const encodedName = new TextEncoder().encode(name);
      if (!name || encodedName.length > 255 || /[\u0000-\u001f\u007f]/.test(name) ||
          new TextDecoder("utf-8", { fatal: true }).decode(encodedName) !== name) {
        throw new Error("MSBT labels must be valid UTF-8 text of 1–255 bytes without control characters.");
      }
      const targetGroup = entry.validMessageIndex && groupCount
        ? msbtLabelHash(encodedName) % groupCount
        : groupIndex;
      const record = new Uint8Array(1 + encodedName.length + 4);
      record[0] = encodedName.length;
      record.set(encodedName, 1);
      writeU32(record, 1 + encodedName.length, entry.messageIndex);
      outputGroups[targetGroup].push(record);
    }
  }
  for (const [messageIndex, names] of renamedLabels) {
    const expected = groups.reduce((sum, group) =>
      sum + group.entries.filter((entry) => entry.messageIndex === messageIndex).length, 0);
    if (names.length !== expected) {
      throw new Error(`MSBT message ${messageIndex} must keep the same number of labels.`);
    }
  }

  const originalBodyStart = labelSection.bodyStart;
  const originalBodyEnd = labelSection.bodyEnd;
  const table = new Uint8Array(tableLength);
  writeU32(table, 0, groupCount);
  for (let index = 0; index < groupCount; index += 1) {
    writeU32(table, 4 + index * 8, outputGroups[index].length);
    writeU32(table, 8 + index * 8, groups[index].relativeOffset);
  }

  const chunks = [table];
  let outputOffset = tableLength;
  let sourceOffset = tableLength;
  const writtenGroups = new Set();
  const appendGroup = (groupIndex) => {
    const records = outputGroups[groupIndex];
    if (!records.length) return;
    writeU32(table, 4 + groupIndex * 8, records.length);
    writeU32(table, 8 + groupIndex * 8, outputOffset);
    for (const record of records) {
      chunks.push(record);
      outputOffset += record.length;
    }
    writtenGroups.add(groupIndex);
  };
  for (const range of ranges) {
    if (range.start > sourceOffset) {
      const opaque = bytes.slice(originalBodyStart + sourceOffset, originalBodyStart + range.start);
      chunks.push(opaque);
      outputOffset += opaque.length;
    }
    appendGroup(range.groupIndex);
    sourceOffset = range.end;
  }
  if (sourceOffset < labelSection.size) {
    const opaque = bytes.slice(originalBodyStart + sourceOffset, originalBodyEnd);
    chunks.push(opaque);
    outputOffset += opaque.length;
  }
  for (let groupIndex = 0; groupIndex < groupCount; groupIndex += 1) {
    if (!writtenGroups.has(groupIndex)) appendGroup(groupIndex);
  }
  const body = new Uint8Array(outputOffset);
  let cursor = 0;
  for (const chunk of chunks) {
    body.set(chunk, cursor);
    cursor += chunk.length;
  }
  return body;
}

/**
 * Reads MSBT message sections without changing the source bytes. rawHex is
 * included for messages with control markers so tagged text is not silently
 * discarded by the human-readable export.
 */
export function decodeMsbt(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  requireRange(bytes, 0, 32, "header");
  if (decoder.decode(bytes.subarray(0, 8)) !== "MsgStdBn") {
    throw new Error("This is not an MSBT message file (expected MsgStdBn).");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom = view.getUint16(8, false);
  if (bom !== 0xfeff && bom !== 0xfffe) {
    throw new Error("The MSBT byte-order marker is invalid.");
  }
  const littleEndian = bom === 0xfffe;
  const readU16 = (offset) => {
    requireRange(bytes, offset, 2, "header");
    return view.getUint16(offset, littleEndian);
  };
  const readU32 = (offset) => {
    requireRange(bytes, offset, 4, "header");
    return view.getUint32(offset, littleEndian);
  };

  const encoding = bytes[12];
  if (encoding !== 0 && encoding !== 1) {
    throw new Error(`MSBT text encoding ${encoding} is not supported.`);
  }
  const version = bytes[13];
  const sectionCount = readU16(14);
  if (sectionCount > 256) throw new Error("The MSBT declares too many sections.");
  const declaredSize = readU32(18);
  if (declaredSize && declaredSize > bytes.length) {
    throw new Error("The MSBT header declares a file size larger than the uploaded file.");
  }

  const sections = new Map();
  const sectionSummaries = [];
  let cursor = 32;
  for (let index = 0; index < sectionCount; index += 1) {
    requireRange(bytes, cursor, 16, "section header");
    const signature = decoder.decode(bytes.subarray(cursor, cursor + 4));
    const size = readU32(cursor + 4);
    const bodyStart = cursor + 16;
    const bodyEnd = bodyStart + size;
    requireRange(bytes, bodyStart, size, `${signature} section`);
    const section = { signature, start: cursor, bodyStart, bodyEnd, size };
    sections.set(signature, section);
    sectionSummaries.push({ signature, size });
    cursor = Math.ceil(bodyEnd / 16) * 16;
    if (cursor > bytes.length && index + 1 < sectionCount) {
      throw new Error(`The ${signature} section exceeds the uploaded file.`);
    }
  }

  const textSection = sections.get("TXT2") || sections.get("TXTW");
  if (!textSection) throw new Error("The MSBT has no TXT2 or TXTW message section.");
  if (textSection.size < 4) throw new Error("The MSBT text section is incomplete.");
  const textCount = readU32(textSection.bodyStart);
  if (textCount > 1_000_000) throw new Error("The MSBT declares an unreasonable number of messages.");
  const offsetsStart = textSection.bodyStart + 4;
  requireRange(bytes, offsetsStart, textCount * 4, "message offset table");
  const offsets = Array.from({ length: textCount }, (_, index) => readU32(offsetsStart + index * 4));
  const labelSection = sections.get("LBL1");
  const { labelsByIndex } = readMsbtLabels(bytes, labelSection, textCount, readU32);

  const idsByIndex = new Map();
  const idSection = sections.get("NLI1");
  if (idSection && idSection.size >= 4) {
    const idCount = readU32(idSection.bodyStart);
    if (idCount <= 1_000_000) {
      requireRange(bytes, idSection.bodyStart + 4, idCount * 8, "message ID table");
      for (let index = 0; index < idCount; index += 1) {
        const position = idSection.bodyStart + 4 + index * 8;
        idsByIndex.set(readU32(position + 4), readU32(position));
      }
    }
  }

  const messages = offsets.map((relativeStart, index) => {
    const relativeEnd = index + 1 < offsets.length ? offsets[index + 1] : textSection.size;
    if (relativeStart > relativeEnd || relativeEnd > textSection.size) {
      throw new Error(`The MSBT message offset ${index} points outside its text section.`);
    }
    const start = textSection.bodyStart + relativeStart;
    const end = textSection.bodyStart + relativeEnd;
    requireRange(bytes, start, end - start, `message ${index}`);
    const raw = bytes.subarray(start, end);
    const controlSegments = decodeMessageControlSegments(raw, encoding, littleEndian);
    const text = controlSegments?.editable ? controlSegments.text : decodeMessage(raw, encoding, littleEndian);
    const hasControlMarkers = /[\u000e\u000f]/.test(text);
    const labels = labelsByIndex.get(index) || [];
    return {
      index,
      ...(labels.length ? { labels } : {}),
      ...(idsByIndex.has(index) ? { messageId: idsByIndex.get(index) } : {}),
      text,
      ...(hasControlMarkers || controlSegments ? {
        rawHex: hex(raw),
        controlTokens: controlSegments?.tokens || [],
        controlTokensEditable: controlSegments?.editable === true,
        note: controlSegments?.editable
          ? "Control tokens are shown as ⟦MSBT:hex⟧ placeholders; preserve them unchanged when editing surrounding text."
          : "rawHex preserves embedded MSBT control-code bytes; this token sequence is read-only.",
      } : {}),
    };
  });

  return {
    format: "MSBT",
    version,
    byteOrder: littleEndian ? "little-endian" : "big-endian",
    textEncoding: encoding === 0 ? "UTF-8" : littleEndian ? "UTF-16LE" : "UTF-16BE",
    messageCount: messages.length,
    hasIdTable: Boolean(idSection),
    messages,
    sections: sectionSummaries,
  };
}

function quoteCsv(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function spreadsheetSafeText(value) {
  const text = String(value);
  return /^[\t\r ]*[=+\-@]/.test(text) ? `'${text}` : text;
}

export function exportMsbtCsv(messages) {
  if (!Array.isArray(messages)) throw new Error("MSBT CSV export expects a messages array.");
  const rows = [["index", "labels", "messageId", "text"]];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || message.index !== index || typeof message.text !== "string") {
      throw new Error(`MSBT message ${index} is missing, reordered, or has invalid text.`);
    }
    rows.push([
      String(index),
      JSON.stringify(message.labels || []),
      message.messageId === undefined ? "" : String(message.messageId),
      spreadsheetSafeText(message.text),
    ]);
  }
  return `${rows.map((row) => row.map(quoteCsv).join(",")).join("\r\n")}\r\n`;
}

function parseCsv(text) {
  const source = String(text).replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let afterQuote = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (afterQuote) {
      if (character === ",") {
        row.push(field);
        field = "";
      } else if (character === "\n" || character === "\r") {
        if (character === "\r" && source[index + 1] === "\n") index += 1;
        row.push(field);
        if (row.some((value) => value !== "")) rows.push(row);
        row = [];
        field = "";
      } else {
        throw new Error("The CSV has unexpected data after a closing quote.");
      }
      afterQuote = false;
      continue;
    }
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === '"') {
      throw new Error("The CSV contains a quote outside a quoted field.");
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }
  if (quoted) throw new Error("The CSV contains an unterminated quoted field.");
  if (field.length || row.length) {
    row.push(field);
    if (row.some((value) => value !== "")) rows.push(row);
  }
  return rows;
}

export function importMsbtCsv(text, messages) {
  if (!Array.isArray(messages)) throw new Error("MSBT CSV import expects the current messages array.");
  const rows = parseCsv(text);
  const header = ["index", "labels", "messageId", "text"];
  if (!rows.length || rows[0].length !== header.length ||
      rows[0].some((value, index) => value !== header[index])) {
    throw new Error("CSV header must be index, labels, messageId, text in that order.");
  }
  const updates = new Map();
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (row.length !== header.length) throw new Error(`CSV row ${rowIndex + 1} must have four columns.`);
    if (!/^(0|[1-9]\d*)$/.test(row[0])) {
      throw new Error(`CSV row ${rowIndex + 1} has an invalid MSBT message index.`);
    }
    const index = Number(row[0]);
    if (!Number.isSafeInteger(index) || index >= messages.length) {
      throw new Error(`CSV row ${rowIndex + 1} has an invalid MSBT message index.`);
    }
    if (updates.has(index)) throw new Error(`CSV contains duplicate message index ${index}.`);
    const current = messages[index];
    if (!current || current.index !== index || typeof current.text !== "string") {
      throw new Error(`The current MSBT message ${index} is missing or out of order.`);
    }
    let labels;
    try {
      labels = JSON.parse(row[1]);
    } catch {
      throw new Error(`CSV row ${rowIndex + 1} has invalid JSON in the labels column.`);
    }
    if (!Array.isArray(labels) || JSON.stringify(labels) !== JSON.stringify(current.labels || [])) {
      throw new Error(`CSV row ${rowIndex + 1} labels do not match message ${index}; import was stopped to prevent misapplied translations.`);
    }
    const expectedId = current.messageId === undefined ? "" : String(current.messageId);
    if (row[2] !== expectedId) {
      throw new Error(`CSV row ${rowIndex + 1} message ID does not match message ${index}.`);
    }
    if (typeof current.rawHex === "string" && row[3] !== current.text) {
      throw new Error(`Message ${index} contains control codes and cannot be changed through CSV.`);
    }
    const text = row[3].replace(/^'(?=[\t\r ]*[=+\-@])/, "");
    updates.set(index, text);
  }
  return {
    messages: messages.map((message, index) =>
      updates.has(index) ? { ...message, text: updates.get(index) } : message),
    updatedCount: updates.size,
  };
}

export function encodeMsbtMessages(input, editedMessages) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const decoded = decodeMsbt(bytes);
  const messages = Array.isArray(editedMessages) ? editedMessages : editedMessages?.messages;
  const originalCount = decoded.messageCount;
  if (!Array.isArray(messages) || messages.length < originalCount || messages.length > 1_000_000) {
    throw new Error("MSBT rebuilding keeps every original message and allows up to one million total messages.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleEndian = decoded.byteOrder === "little-endian";
  const readU16 = (offset) => view.getUint16(offset, littleEndian);
  const readU32 = (offset) => view.getUint32(offset, littleEndian);
  const writeU32 = (target, offset, value) => {
    new DataView(target.buffer, target.byteOffset, target.byteLength).setUint32(offset, value, littleEndian);
  };
  const sectionCount = readU16(14);
  const sections = [];
  let cursor = 32;
  let textSectionIndex = -1;
  for (let index = 0; index < sectionCount; index += 1) {
    requireRange(bytes, cursor, 16, "section header");
    const signature = decoder.decode(bytes.subarray(cursor, cursor + 4));
    const size = readU32(cursor + 4);
    const bodyStart = cursor + 16;
    const bodyEnd = bodyStart + size;
    requireRange(bytes, bodyStart, size, `${signature} section`);
    const end = Math.min(bytes.length, Math.ceil(bodyEnd / 16) * 16);
    if (signature === "TXT2" || signature === "TXTW") {
      if (textSectionIndex !== -1) throw new Error("MSBT contains multiple text sections and cannot be rebuilt safely.");
      textSectionIndex = index;
    }
    sections.push({ signature, start: cursor, bodyStart, bodyEnd, size, end });
    cursor = Math.ceil(bodyEnd / 16) * 16;
  }
  const textSection = sections[textSectionIndex];
  if (!textSection) throw new Error("MSBT has no TXT2 or TXTW section to rebuild.");
  const idSectionIndex = sections.findIndex((section) => section.signature === "NLI1");
  const idSection = idSectionIndex >= 0 ? sections[idSectionIndex] : null;
  const labelSectionIndex = sections.findIndex((section) => section.signature === "LBL1");
  const labelSection = labelSectionIndex >= 0 ? sections[labelSectionIndex] : null;
  const labelGroups = labelSection
    ? readMsbtLabels(bytes, labelSection, originalCount, readU32).labelGroups
    : null;
  const count = readU32(textSection.bodyStart);
  const offsetsStart = textSection.bodyStart + 4;
  requireRange(bytes, offsetsStart, count * 4, "message offset table");
  if (count !== originalCount) throw new Error("The source MSBT message count changed during parsing.");
  const offsets = Array.from({ length: count }, (_, index) => readU32(offsetsStart + index * 4));
  const encodeText = (text, index) => {
    if (/[\u0000\u000e\u000f]/.test(text)) {
      throw new Error(`MSBT message ${index} contains terminators or control markers; edit it without those codes.`);
    }
    const terminated = `${text}\u0000`;
    if (decoded.textEncoding === "UTF-8") {
      const encoded = new TextEncoder().encode(terminated);
      if (new TextDecoder("utf-8", { fatal: true }).decode(encoded) !== terminated) {
        throw new Error(`MSBT message ${index} contains text that cannot be encoded as UTF-8.`);
      }
      return encoded;
    }
    const encoded = new Uint8Array(terminated.length * 2);
    const encodedView = new DataView(encoded.buffer);
    for (let position = 0; position < terminated.length; position += 1) {
      encodedView.setUint16(position * 2, terminated.charCodeAt(position), littleEndian);
    }
    if (new TextDecoder(littleEndian ? "utf-16le" : "utf-16be", { fatal: true }).decode(encoded) !== terminated) {
      throw new Error(`MSBT message ${index} contains invalid UTF-16 text.`);
    }
    return encoded;
  };
  const encodeTextWithControlTokens = (text, index, original) => {
    const expectedTokens = original.controlTokens.map((token) => token.rawHex);
    const pattern = /⟦MSBT:([0-9a-fA-F]+)⟧/g;
    const outputParts = [];
    let previous = 0;
    let tokenIndex = 0;
    let match;
    while ((match = pattern.exec(text))) {
      const tokenHex = match[1].toLowerCase();
      if (expectedTokens[tokenIndex] !== tokenHex) {
        throw new Error(`MSBT message ${index} control tokens must remain present and in their original order.`);
      }
      const textBytes = encodeText(text.slice(previous, match.index), index);
      outputParts.push(textBytes.slice(0, textBytes.length - (decoded.textEncoding === "UTF-8" ? 1 : 2)));
      outputParts.push(Uint8Array.from(tokenHex.match(/../g), (pair) => Number.parseInt(pair, 16)));
      tokenIndex += 1;
      previous = pattern.lastIndex;
    }
    if (text.includes("⟦MSBT:") && tokenIndex !== (text.match(/⟦MSBT:/g) || []).length) {
      throw new Error(`MSBT message ${index} contains an invalid control-token placeholder.`);
    }
    if (tokenIndex !== expectedTokens.length) {
      throw new Error(`MSBT message ${index} control tokens must remain present and in their original order.`);
    }
    const finalText = encodeText(text.slice(previous), index);
    outputParts.push(finalText);
    const totalLength = outputParts.reduce((sum, part) => sum + part.length, 0);
    const result = new Uint8Array(totalLength);
    let cursor = 0;
    for (const part of outputParts) {
      result.set(part, cursor);
      cursor += part.length;
    }
    return result;
  };
  const usedMessageIds = new Set(decoded.messages.flatMap((message) =>
    message.messageId === undefined ? [] : [message.messageId]));
  const appendedIds = [];
  const renamedLabels = new Map();
  let hasLabelChanges = false;
  const encodedMessages = messages.map((message, index) => {
    if (!message || message.index !== index || typeof message.text !== "string") {
      throw new Error(`MSBT message ${index} is missing, reordered, or has invalid text.`);
    }
    const allowed = new Set([
      "index", "labels", "messageId", "text", "rawHex", "controlTokens", "controlTokensEditable", "note",
    ]);
    if (Object.keys(message).some((key) => !allowed.has(key))) {
      throw new Error(`MSBT message ${index} contains unsupported fields.`);
    }
    if (index >= originalCount) {
      if ((Object.hasOwn(message, "labels") && (!Array.isArray(message.labels) || message.labels.length)) ||
          Object.hasOwn(message, "rawHex") || Object.hasOwn(message, "controlTokens") ||
          Object.hasOwn(message, "controlTokensEditable") || Object.hasOwn(message, "note")) {
        throw new Error(`New MSBT message ${index} must be an unlabeled plain-text entry with no control-code metadata.`);
      }
      if (Object.hasOwn(message, "messageId")) {
        const id = message.messageId;
        if (!idSection) throw new Error("Adding a message ID requires an existing NLI1 ID table.");
        if (!Number.isInteger(id) || id < 0 || id > 0xffffffff) {
          throw new Error(`New MSBT message ${index} ID must be an unsigned 32-bit integer.`);
        }
        if (usedMessageIds.has(id)) throw new Error(`MSBT message ID ${id} is already in use.`);
        usedMessageIds.add(id);
        appendedIds.push({ id, index });
      }
      return encodeText(message.text, index);
    }
    const original = decoded.messages[index];
    const originalLabels = original.labels || [];
    const labels = message.labels === undefined ? originalLabels : message.labels;
    if (!Array.isArray(labels) || labels.length !== originalLabels.length ||
        labels.some((label) => typeof label !== "string")) {
      throw new Error(`MSBT message ${index} must keep the same number of existing labels and use text labels.`);
    }
    if (labels.some((label, labelIndex) => label !== originalLabels[labelIndex])) {
      if (!labelGroups) {
        throw new Error(`MSBT message ${index} has no editable LBL1 label records.`);
      }
      renamedLabels.set(index, labels);
      hasLabelChanges = true;
    }
    if (message.messageId !== original.messageId ||
        message.rawHex !== original.rawHex ||
        JSON.stringify(message.controlTokens || []) !== JSON.stringify(original.controlTokens || []) ||
        message.controlTokensEditable !== original.controlTokensEditable ||
        message.note !== original.note) {
      throw new Error(`MSBT message ${index} metadata and control-code bytes must remain unchanged.`);
    }
    const relativeStart = offsets[index];
    const relativeEnd = index + 1 < offsets.length ? offsets[index + 1] : textSection.size;
    if (relativeStart > relativeEnd || relativeEnd > textSection.size) {
      throw new Error(`MSBT message ${index} has an invalid source offset.`);
    }
    const sourceBytes = bytes.subarray(
      textSection.bodyStart + relativeStart,
      textSection.bodyStart + relativeEnd,
    );
    if (message.text === original.text) return new Uint8Array(sourceBytes);
    if (original.rawHex) {
      if (original.controlTokensEditable) return encodeTextWithControlTokens(message.text, index, original);
      throw new Error(`MSBT message ${index} contains control codes that cannot be safely parsed; its text is read-only.`);
    }
    return encodeText(message.text, index);
  });

  const outputCount = messages.length;
  const textBodyLength = 4 + outputCount * 4 + encodedMessages.reduce((sum, message) => sum + message.length, 0);
  const textBody = new Uint8Array(textBodyLength);
  writeU32(textBody, 0, outputCount);
  let dataOffset = 4 + outputCount * 4;
  encodedMessages.forEach((message, index) => {
    writeU32(textBody, 4 + index * 4, dataOffset);
    textBody.set(message, dataOffset);
    dataOffset += message.length;
  });
  let idBody;
  if (appendedIds.length) {
    const idCount = readU32(idSection.bodyStart);
    if (idCount > 1_000_000) throw new Error("The source MSBT ID table exceeds the safe editing limit.");
    const idTableStart = idSection.bodyStart + 4;
    const existingTableLength = idCount * 8;
    requireRange(bytes, idTableStart, existingTableLength, "message ID table");
    const oldTableEnd = idSection.bodyStart + 4 + existingTableLength;
    const trailingBytes = bytes.subarray(oldTableEnd, idSection.bodyEnd);
    idBody = new Uint8Array(4 + (idCount + appendedIds.length) * 8 + trailingBytes.length);
    writeU32(idBody, 0, idCount + appendedIds.length);
    idBody.set(bytes.subarray(idTableStart, oldTableEnd), 4);
    const idView = new DataView(idBody.buffer, idBody.byteOffset, idBody.byteLength);
    appendedIds.forEach(({ id, index }, appendedIndex) => {
      const offset = 4 + (idCount + appendedIndex) * 8;
      idView.setUint32(offset, id, littleEndian);
      idView.setUint32(offset + 4, index, littleEndian);
    });
    idBody.set(trailingBytes, 4 + (idCount + appendedIds.length) * 8);
  }
  const labelBody = hasLabelChanges
    ? encodeMsbtLabelBody(bytes, labelSection, labelGroups, renamedLabels, writeU32)
    : null;

  const chunks = [bytes.slice(0, 32)];
  const replaceSection = (section, body) => {
    const sectionLength = Math.ceil((16 + body.length) / 16) * 16;
    const replacement = new Uint8Array(sectionLength);
    replacement.set(bytes.subarray(section.start, section.start + 16), 0);
    new DataView(replacement.buffer).setUint32(4, body.length, littleEndian);
    replacement.set(body, 16);
    replacement.fill(0xab, 16 + body.length);
    const originalPadding = bytes.subarray(section.bodyEnd, section.end);
    replacement.set(
      originalPadding.subarray(0, Math.max(0, sectionLength - 16 - body.length)),
      16 + body.length,
    );
    return replacement;
  };
  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index];
    if (labelBody && index === labelSectionIndex) {
      chunks.push(replaceSection(section, labelBody));
      continue;
    }
    if (index !== textSectionIndex) {
      if (idBody && index === idSectionIndex) {
        chunks.push(replaceSection(section, idBody));
        continue;
      }
      chunks.push(bytes.slice(section.start, section.end));
      continue;
    }
    chunks.push(replaceSection(section, textBody));
  }
  if (cursor < bytes.length) chunks.push(bytes.slice(cursor));
  const outputLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  if (outputLength > 512 * 1024 * 1024) throw new Error("Rebuilt MSBT exceeds the 512 MiB browser limit.");
  const output = new Uint8Array(outputLength);
  let outputOffset = 0;
  for (const chunk of chunks) {
    output.set(chunk, outputOffset);
    outputOffset += chunk.length;
  }
  writeU32(output, 18, output.length);
  return output;
}
