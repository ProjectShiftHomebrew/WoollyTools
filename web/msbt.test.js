import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  decodeMsbt,
  encodeMsbtMessages,
  exportMsbtCsv,
  importMsbtCsv,
} from "./msbt.js";

function makeMsbt({
  littleEndian = true,
  encoding = 0,
  rawMessages,
  includeIdTable = true,
  labelEntries = [{ name: "One", messageIndex: 0 }],
  labelGroupCount = 1,
  unknownLabelBytes = [],
} = {}) {
  const u16 = (target, offset, value) => new DataView(target.buffer).setUint16(offset, value, littleEndian);
  const u32 = (target, offset, value) => new DataView(target.buffer).setUint32(offset, value, littleEndian);
  const labelHash = (name) => {
    let hash = 0;
    for (const byte of new TextEncoder().encode(name)) hash = (Math.imul(hash, 0x492) + byte) >>> 0;
    return hash;
  };
  const encodeText = (text) => {
    const terminated = `${text}\u0000`;
    if (encoding === 0) return new TextEncoder().encode(terminated);
    const output = new Uint8Array(terminated.length * 2);
    const view = new DataView(output.buffer);
    for (let index = 0; index < terminated.length; index += 1) {
      view.setUint16(index * 2, terminated.charCodeAt(index), littleEndian);
    }
    return output;
  };
  const messages = rawMessages || [encodeText("One"), encodeText("Two")];
  const textBody = new Uint8Array(4 + messages.length * 4 + messages.reduce((sum, item) => sum + item.length, 0));
  u32(textBody, 0, messages.length);
  let offset = 4 + messages.length * 4;
  messages.forEach((message, index) => {
    u32(textBody, 4 + index * 4, offset);
    textBody.set(message, offset);
    offset += message.length;
  });
  const labelBuckets = Array.from({ length: labelGroupCount }, () => []);
  for (const entry of labelEntries) labelBuckets[labelHash(entry.name) % labelGroupCount].push(entry);
  const labelTableLength = 4 + labelGroupCount * 8;
  const encodedLabelBuckets = labelBuckets.map((bucket) => {
    const encoded = [];
    for (const { name, messageIndex } of bucket) {
      const nameBytes = new TextEncoder().encode(name);
      const record = new Uint8Array(1 + nameBytes.length + 4);
      record[0] = nameBytes.length;
      record.set(nameBytes, 1);
      u32(record, 1 + nameBytes.length, messageIndex);
      encoded.push(record);
    }
    return encoded;
  });
  const labelBodyLength = labelTableLength + encodedLabelBuckets.flat()
    .reduce((sum, record) => sum + record.length, 0) + unknownLabelBytes.length;
  const labelBody = new Uint8Array(labelBodyLength);
  u32(labelBody, 0, labelGroupCount);
  let labelOffset = labelTableLength;
  for (let index = 0; index < labelGroupCount; index += 1) {
    const records = encodedLabelBuckets[index];
    u32(labelBody, 4 + index * 8, records.length);
    u32(labelBody, 8 + index * 8, labelOffset);
    for (const record of records) {
      labelBody.set(record, labelOffset);
      labelOffset += record.length;
    }
  }
  labelBody.set(unknownLabelBytes, labelOffset);
  const idBody = new Uint8Array(12);
  u32(idBody, 0, 1);
  u32(idBody, 4, 0x12345678);
  u32(idBody, 8, 1);
  const opaqueBody = Uint8Array.of(1, 2, 3, 4, 5);
  const sectionData = [
    ["TXT2", textBody],
    ["LBL1", labelBody],
    ...(includeIdTable ? [["NLI1", idBody]] : []),
    ["ATR1", opaqueBody],
  ];
  const chunks = [];
  for (const [signature, body] of sectionData) {
    const size = Math.ceil((16 + body.length) / 16) * 16;
    const section = new Uint8Array(size).fill(0xab);
    section.set(new TextEncoder().encode(signature), 0);
    u32(section, 4, body.length);
    section.fill(0, 8, 16);
    section.set(body, 16);
    chunks.push(section);
  }
  const fileSize = 32 + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const header = new Uint8Array(32);
  header.set(new TextEncoder().encode("MsgStdBn"));
  new DataView(header.buffer).setUint16(8, littleEndian ? 0xfffe : 0xfeff, false);
  u16(header, 10, 0);
  header[12] = encoding;
  header[13] = 3;
  u16(header, 14, sectionData.length);
  u16(header, 16, 7);
  u32(header, 18, fileSize);
  const output = new Uint8Array(fileSize);
  output.set(header);
  let cursor = 32;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}

function getSectionBody(bytes, signature) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleEndian = view.getUint16(8, false) === 0xfffe;
  const readU16 = (offset) => view.getUint16(offset, littleEndian);
  const readU32 = (offset) => view.getUint32(offset, littleEndian);
  let cursor = 32;
  for (let index = 0; index < readU16(14); index += 1) {
    const name = new TextDecoder().decode(bytes.subarray(cursor, cursor + 4));
    const size = readU32(cursor + 4);
    const bodyStart = cursor + 16;
    if (name === signature) return bytes.slice(bodyStart, bodyStart + size);
    cursor = Math.ceil((bodyStart + size) / 16) * 16;
  }
  return null;
}

function getSectionPadding(bytes, signature) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleEndian = view.getUint16(8, false) === 0xfffe;
  let cursor = 32;
  for (let index = 0; index < view.getUint16(14, littleEndian); index += 1) {
    const name = new TextDecoder().decode(bytes.subarray(cursor, cursor + 4));
    const size = view.getUint32(cursor + 4, littleEndian);
    const bodyStart = cursor + 16;
    const bodyEnd = bodyStart + size;
    const alignedEnd = Math.min(bytes.length, Math.ceil(bodyEnd / 16) * 16);
    if (name === signature) return bytes.slice(bodyEnd, alignedEnd);
    cursor = Math.ceil(bodyEnd / 16) * 16;
  }
  return null;
}

test("MSBT text edits retain original section padding bytes", () => {
  const original = makeMsbt();
  const originalPadding = getSectionPadding(original, "TXT2");
  originalPadding.forEach((_, index) => {
    const sectionBody = getSectionBody(original, "TXT2");
    const paddingStart = 32 + 16 + sectionBody.length;
    original[paddingStart + index] = 0x30 + index;
  });
  const expectedPadding = getSectionPadding(original, "TXT2");
  const messages = decodeMsbt(original).messages;
  messages[0].text = "Uno";
  const rebuilt = encodeMsbtMessages(original, messages);
  assert.deepEqual(getSectionPadding(rebuilt, "TXT2"), expectedPadding);
  assert.equal(decodeMsbt(rebuilt).messages[0].text, "Uno");
});

for (const { name, littleEndian, encoding } of [
  { name: "little-endian UTF-8", littleEndian: true, encoding: 0 },
  { name: "little-endian UTF-16", littleEndian: true, encoding: 1 },
  { name: "big-endian UTF-16", littleEndian: false, encoding: 1 },
]) {
  test(`rebuilds edited MSBT messages in ${name}`, () => {
    const original = makeMsbt({ littleEndian, encoding });
    const decoded = decodeMsbt(original);
    decoded.messages[0].text = "First message";
    const rebuilt = encodeMsbtMessages(original, decoded.messages);
    const result = decodeMsbt(rebuilt);
    assert.equal(result.byteOrder, decoded.byteOrder);
    assert.equal(result.textEncoding, decoded.textEncoding);
    assert.equal(result.messageCount, 2);
    assert.equal(result.messages[0].text, "First message");
    assert.equal(result.messages[1].text, "Two");
    assert.deepEqual(result.messages[0].labels, ["One"]);
    assert.equal(result.messages[1].messageId, 0x12345678);
    assert.equal(new DataView(rebuilt.buffer).getUint32(18, littleEndian), rebuilt.length);
    for (const signature of ["LBL1", "NLI1", "ATR1"]) {
      assert.deepEqual(getSectionBody(rebuilt, signature), getSectionBody(original, signature));
    }
  });
}

test("MSBT label renames rebuild hash groups and offsets while preserving IDs and opaque bytes", () => {
  const opaque = Uint8Array.of(0xde, 0xad, 0xbe, 0xef, 0x81, 0x27);
  const original = makeMsbt({
    labelGroupCount: 7,
    labelEntries: [
      { name: "Alpha", messageIndex: 0 },
      { name: "Bravo", messageIndex: 0 },
      { name: "Charlie", messageIndex: 1 },
    ],
    unknownLabelBytes: opaque,
  });
  const decoded = decodeMsbt(original);
  const edited = structuredClone(decoded.messages);
  edited[0].labels = edited[0].labels.map((label) =>
    label === "Alpha" ? "A longer renamed label" : "Beta");
  edited[1].labels = ["Renamed Charlie"];
  const rebuilt = encodeMsbtMessages(original, edited);
  const reopened = decodeMsbt(rebuilt);
  assert.deepEqual(new Set(reopened.messages[0].labels), new Set(["A longer renamed label", "Beta"]));
  assert.deepEqual(reopened.messages[1].labels, ["Renamed Charlie"]);
  assert.deepEqual(reopened.messages.map((message) => message.index), [0, 1]);
  assert.equal(reopened.messages[1].messageId, decoded.messages[1].messageId);
  assert.equal(reopened.messages[0].text, decoded.messages[0].text);

  const labelBody = getSectionBody(rebuilt, "LBL1");
  const view = new DataView(labelBody.buffer, labelBody.byteOffset, labelBody.byteLength);
  const groupCount = view.getUint32(0, true);
  const expectedLabels = new Set(["A longer renamed label", "Beta", "Renamed Charlie"]);
  const actualLabels = new Set();
  for (let groupIndex = 0; groupIndex < groupCount; groupIndex += 1) {
    const entryCount = view.getUint32(4 + groupIndex * 8, true);
    let offset = view.getUint32(8 + groupIndex * 8, true);
    for (let entryIndex = 0; entryIndex < entryCount; entryIndex += 1) {
      const byteLength = labelBody[offset++];
      const nameBytes = labelBody.subarray(offset, offset + byteLength);
      const name = new TextDecoder("utf-8", { fatal: true }).decode(nameBytes);
      offset += byteLength;
      const messageIndex = view.getUint32(offset, true);
      offset += 4;
      let hash = 0;
      for (const byte of nameBytes) hash = (Math.imul(hash, 0x492) + byte) >>> 0;
      assert.equal(hash % groupCount, groupIndex, `${name} is in its correct hash group`);
      assert.ok(messageIndex < reopened.messageCount);
      actualLabels.add(name);
    }
  }
  assert.deepEqual(actualLabels, expectedLabels);
  assert.equal(view.getUint32(4, true) + view.getUint32(4 + 1 * 8, true) +
    view.getUint32(4 + 2 * 8, true) + view.getUint32(4 + 3 * 8, true) +
    view.getUint32(4 + 4 * 8, true) + view.getUint32(4 + 5 * 8, true) +
    view.getUint32(4 + 6 * 8, true), expectedLabels.size);
  assert.ok(labelBody.some((_, index) =>
    opaque.every((byte, opaqueIndex) => labelBody[index + opaqueIndex] === byte)));
  assert.equal(new DataView(rebuilt.buffer, rebuilt.byteOffset, rebuilt.byteLength).getUint32(18, true), rebuilt.length);
});

test("MSBT label renames reject invalid names and label-count changes", () => {
  const original = makeMsbt({
    labelEntries: [
      { name: "First", messageIndex: 0 },
      { name: "Second", messageIndex: 1 },
    ],
  });
  for (const invalidName of ["", "Bad\u0000Name", "Bad\nName", "x".repeat(256)]) {
    const edited = decodeMsbt(original).messages;
    edited[0].labels = [invalidName];
    assert.throws(() => encodeMsbtMessages(original, edited), /labels must be valid UTF-8/i);
  }
  const duplicate = decodeMsbt(original).messages;
  duplicate[0].labels = ["Shared"];
  duplicate[1].labels = ["Shared"];
  assert.throws(() => encodeMsbtMessages(original, duplicate), /used more than once/i);

  const wrongCount = decodeMsbt(original).messages;
  wrongCount[0].labels = ["First", "Extra"];
  assert.throws(() => encodeMsbtMessages(original, wrongCount), /same number of existing labels/i);
});

test("MSBT rebuild edits text around opaque control tokens without changing token bytes", () => {
  const littleEndian = true;
  const controls = Uint8Array.of(0x0e, 0x00, 0x34, 0x12, 0x02, 0x00, 0x02, 0x00, 0x00, 0x00);
  const plain = Uint8Array.of(0x6f, 0x00, 0x6b, 0x00, 0x00, 0x00);
  const encodeUtf16le = (text) => {
    const bytes = new Uint8Array(text.length * 2);
    const view = new DataView(bytes.buffer);
    for (let index = 0; index < text.length; index += 1) view.setUint16(index * 2, text.charCodeAt(index), true);
    return bytes;
  };
  const before = encodeUtf16le("Before");
  const after = encodeUtf16le("After\u0000");
  const controlledText = new Uint8Array(before.length + controls.length + after.length);
  controlledText.set(before);
  controlledText.set(controls, before.length);
  controlledText.set(after, before.length + controls.length);
  const original = makeMsbt({ littleEndian, encoding: 1, rawMessages: [controlledText, plain] });
  const decoded = decodeMsbt(original);
  assert.equal(decoded.messages[0].text, `Before⟦MSBT:${hexForTest(controls)}⟧After`);
  assert.equal(decoded.messages[0].controlTokensEditable, true);
  assert.deepEqual(decoded.messages[0].controlTokens, [{ rawHex: hexForTest(controls) }]);
  const unchanged = encodeMsbtMessages(original, decoded.messages);
  assert.deepEqual(getSectionBody(unchanged, "TXT2"), getSectionBody(original, "TXT2"));
  const edited = structuredClone(decoded.messages);
  edited[0].text = `Edited before⟦MSBT:${hexForTest(controls)}⟧ and after`;
  const rebuilt = encodeMsbtMessages(original, edited);
  const reopened = decodeMsbt(rebuilt);
  assert.equal(reopened.messages[0].text, edited[0].text);
  assert.deepEqual(reopened.messages[0].controlTokens, decoded.messages[0].controlTokens);
  assert.equal(reopened.messages[1].text, "ok");

  edited[0].text = "Removed the token";
  assert.throws(() => encodeMsbtMessages(original, edited), /control tokens must remain/);
  edited[0].text = `Changed token⟦MSBT:0e00341202000001⟧`;
  assert.throws(() => encodeMsbtMessages(original, edited), /control tokens must remain/);
});

function hexForTest(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const realYwwMsbtPath = fileURLToPath(new URL(
  "../../../generated-artifacts/yww-browser-runtime-build/original-assets/Yoshi's Woolly World/Yoshi's Woolly World [AYCE0101]/content/message/EU_English/merino.msbt",
  import.meta.url,
));
const allowLocalGameFixtures = process.env.WOOLLYTOOLS_ENABLE_GAME_FIXTURE_TESTS === "1";
test("real YWW MSBT control tokens remain editable and byte-identical after rebuild", {
  skip: !allowLocalGameFixtures || !existsSync(realYwwMsbtPath),
}, () => {
  const original = new Uint8Array(readFileSync(realYwwMsbtPath));
  const parsed = decodeMsbt(original);
  const controlled = parsed.messages.filter((message) => message.rawHex);
  assert.ok(controlled.length > 0);
  assert.ok(controlled.every((message) => message.controlTokensEditable));

  for (const source of controlled.slice(0, 3)) {
    const edited = structuredClone(parsed.messages);
    const placeholder = source.controlTokens[0]
      ? `⟦MSBT:${source.controlTokens[0].rawHex}⟧`
      : "";
    edited[source.index].text = `Edited ${source.text}`;
    const rebuilt = encodeMsbtMessages(original, edited);
    const reopened = decodeMsbt(rebuilt).messages[source.index];
    assert.equal(reopened.text, edited[source.index].text);
    assert.deepEqual(reopened.controlTokens, source.controlTokens);
    if (placeholder) assert.ok(reopened.text.includes(placeholder));
  }
});

for (const { name, littleEndian, encoding } of [
  { name: "UTF-8", littleEndian: true, encoding: 0 },
  { name: "UTF-16LE", littleEndian: true, encoding: 1 },
  { name: "UTF-16BE", littleEndian: false, encoding: 1 },
]) {
  test(`MSBT can append an unlabeled message in ${name} without changing other sections`, () => {
    const original = makeMsbt({ littleEndian, encoding });
    const decoded = decodeMsbt(original);
    const messages = [...decoded.messages, { index: 2, text: "Third message" }];
    const rebuilt = encodeMsbtMessages(original, messages);
    const result = decodeMsbt(rebuilt);
    assert.equal(result.messageCount, 3);
    assert.deepEqual(result.messages[0].labels, ["One"]);
    assert.equal(result.messages[1].messageId, 0x12345678);
    assert.equal(result.messages[2].text, "Third message");
    assert.equal(result.messages[2].labels, undefined);
    for (const signature of ["LBL1", "NLI1", "ATR1"]) {
      assert.deepEqual(getSectionBody(rebuilt, signature), getSectionBody(original, signature));
    }
  });
}

for (const littleEndian of [true, false]) {
  test(`MSBT appends unique message IDs in ${littleEndian ? "little" : "big"} endian`, () => {
    const original = makeMsbt({ littleEndian, encoding: 1 });
    const decoded = decodeMsbt(original);
    assert.equal(decoded.hasIdTable, true);
    const messages = [...decoded.messages, { index: 2, text: "Third message", messageId: 0xdeadbeef }];
    const rebuilt = encodeMsbtMessages(original, messages);
    const result = decodeMsbt(rebuilt);
    assert.equal(result.messages[2].messageId, 0xdeadbeef);
    assert.equal(result.messages[1].messageId, 0x12345678);
    assert.equal(result.messageCount, 3);
  });
}

test("MSBT appending refuses IDs without a table and duplicate IDs", () => {
  const withoutIds = makeMsbt({ includeIdTable: false });
  const decodedWithoutIds = decodeMsbt(withoutIds);
  assert.equal(decodedWithoutIds.hasIdTable, false);
  assert.throws(
    () => encodeMsbtMessages(withoutIds, [...decodedWithoutIds.messages, { index: 2, text: "Third", messageId: 7 }]),
    /requires an existing NLI1/i,
  );
  const withIds = decodeMsbt(makeMsbt());
  assert.throws(
    () => encodeMsbtMessages(makeMsbt(), [...withIds.messages, { index: 2, text: "Third", messageId: 0x12345678 }]),
    /already in use/i,
  );
  assert.throws(
    () => encodeMsbtMessages(makeMsbt(), [...withIds.messages, { index: 2, text: "Third", messageId: -1 }]),
    /unsigned 32-bit integer/i,
  );
});

test("MSBT translation CSV round-trips commas, quotes, newlines, Unicode, labels, and IDs", () => {
  const messages = decodeMsbt(makeMsbt()).messages;
  const translated = structuredClone(messages);
  translated[0].text = 'Salut, "monde"\nligne deux — 世界';
  translated[1].text = "=HYPERLINK(\"example.invalid\")";
  const csv = exportMsbtCsv(translated);
  assert.match(csv, /'=/);
  const imported = importMsbtCsv(csv, messages);
  assert.equal(imported.updatedCount, 2);
  assert.deepEqual(imported.messages.map((message) => message.text), translated.map((message) => message.text));
  assert.deepEqual(imported.messages[0].labels, ["One"]);
  assert.equal(imported.messages[1].messageId, 0x12345678);

  const partial = importMsbtCsv(exportMsbtCsv([translated[0]]), messages);
  assert.equal(partial.updatedCount, 1);
  assert.equal(partial.messages[1].text, messages[1].text);
});

test("MSBT translation CSV refuses mismatched labels, IDs, duplicate rows, and malformed quoting", () => {
  const messages = decodeMsbt(makeMsbt()).messages;
  const csv = exportMsbtCsv(messages);
  assert.throws(() => importMsbtCsv(csv.replaceAll("One", "Different"), messages), /labels do not match/i);
  assert.throws(() => importMsbtCsv(csv.replace("305419896", "7"), messages), /message ID does not match/i);
  assert.throws(() => importMsbtCsv(`${csv}${csv.slice(csv.indexOf("\r\n") + 2)}`, messages), /duplicate message index/i);
  assert.throws(() => importMsbtCsv('"index","labels","messageId","text"\r\n"0","[]","","bad', messages), /unterminated quoted field/i);
});

test("MSBT rebuild rejects reordered, deleted, labeled appends, and control-marker text", () => {
  const original = makeMsbt();
  const decoded = decodeMsbt(original);
  assert.throws(() => encodeMsbtMessages(original, [...decoded.messages].reverse()), /reordered/);
  assert.throws(() => encodeMsbtMessages(original, decoded.messages.slice(0, 1)), /keeps every original message/i);
  assert.throws(
    () => encodeMsbtMessages(original, [...decoded.messages, { index: 2, text: "Third", labels: ["new"] }]),
    /unlabeled plain-text entry/i,
  );
  assert.throws(
    () => encodeMsbtMessages(original, [...decoded.messages, { index: 2, text: "Third", labels: {} }]),
    /unlabeled plain-text entry/i,
  );
  const edited = structuredClone(decoded.messages);
  edited[0].text = "invalid\u000e";
  assert.throws(() => encodeMsbtMessages(original, edited), /control markers/);
});
