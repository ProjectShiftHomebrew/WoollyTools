import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSwitchArchiveModel,
  describeSwitchEntry,
  filterSwitchArchiveEntries,
  formatHexPreview,
  formatSwitchHexEditorInput,
  parseSwitchHexEditorInput,
  getSwitchArchiveZipEntries,
  addSwitchArchiveEntries,
  replaceSwitchArchiveEntries,
  renameSwitchArchiveEntries,
  removeSwitchArchiveEntries,
  renameSwitchArchiveEntry,
  replaceSwitchArchiveEntryData,
  propagateSwitchArchiveModelToParent,
  rebuildSwitchArchive,
  readSwitchArchive,
} from "./switch-toolbox-workbench.js";
import { decompressNintendoLz } from "./u8.js";
import { wrapYaz0Literals } from "./miyamoto-core.js";

function makeSarc(name = "message/readme.txt", payload = new TextEncoder().encode("hello from a local archive")) {
  const encodedName = new TextEncoder().encode(`${name}\0`);
  const dataOffset = Math.ceil((56 + encodedName.length) / 0x20) * 0x20;
  const bytes = new Uint8Array(dataOffset + payload.length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("SARC"), 0);
  view.setUint16(4, 0x14, true);
  view.setUint16(6, 0xfeff, true);
  view.setUint32(8, bytes.length, true);
  view.setUint32(12, dataOffset, true);
  view.setUint16(16, 0x0100, true);
  bytes.set(new TextEncoder().encode("SFAT"), 20);
  view.setUint16(24, 0x0c, true);
  view.setUint16(26, 1, true);
  view.setUint32(28, 0x65, true);
  view.setUint32(32, 0, true);
  view.setUint32(36, 0x01000000, true);
  view.setUint32(40, 0, true);
  view.setUint32(44, payload.length, true);
  bytes.set(new TextEncoder().encode("SFNT"), 48);
  view.setUint16(52, 8, true);
  view.setUint32(56, 0, true);
  bytes.set(encodedName, 56);
  bytes.set(payload, dataOffset);
  return bytes;
}

function makeU8(littleEndian = false) {
  const strings = new TextEncoder().encode("\0Dir\0a.bin\0");
  const rootOffset = 0x20;
  const nodeCount = 3;
  const nodeSectionSize = nodeCount * 12 + strings.length;
  const dataOffset = Math.ceil((rootOffset + nodeSectionSize) / 0x20) * 0x20;
  const payload = Uint8Array.of(11, 22, 33, 44);
  const bytes = new Uint8Array(dataOffset + payload.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x55aa382d, littleEndian);
  view.setUint32(4, rootOffset, littleEndian);
  view.setUint32(8, nodeSectionSize, littleEndian);
  view.setUint32(12, dataOffset, littleEndian);
  view.setUint32(rootOffset, 0x01000000, littleEndian);
  view.setUint32(rootOffset + 4, 0, littleEndian);
  view.setUint32(rootOffset + 8, nodeCount, littleEndian);
  view.setUint32(rootOffset + 12, 0x01000001, littleEndian);
  view.setUint32(rootOffset + 16, 0, littleEndian);
  view.setUint32(rootOffset + 20, nodeCount, littleEndian);
  view.setUint32(rootOffset + 24, 5, littleEndian);
  view.setUint32(rootOffset + 28, dataOffset, littleEndian);
  view.setUint32(rootOffset + 32, payload.length, littleEndian);
  bytes.set(strings, rootOffset + nodeCount * 12);
  bytes.set(payload, dataOffset);
  return bytes;
}

function wrapNintendoLz(bytes, type) {
  const header = Uint8Array.of(type, bytes.length & 0xff, (bytes.length >>> 8) & 0xff, (bytes.length >>> 16) & 0xff);
  const groups = [];
  for (let offset = 0; offset < bytes.length; offset += 8) {
    groups.push(Uint8Array.of(0), bytes.subarray(offset, offset + 8));
  }
  const result = new Uint8Array(header.length + groups.reduce((total, group) => total + group.length, 0));
  result.set(header);
  let cursor = header.length;
  for (const group of groups) {
    result.set(group, cursor);
    cursor += group.length;
  }
  return result;
}

test("opens a real SARC into a searchable local archive model", () => {
  const model = readSwitchArchive(makeSarc(), "sample.sarc");
  assert.equal(model.fileName, "sample.sarc");
  assert.equal(model.entries[0].path, "message/readme.txt");
  assert.equal(model.totalBytes, "hello from a local archive".length);
  assert.equal(new TextDecoder().decode(model.entries[0].data), "hello from a local archive");
});

test("opens big- and little-endian U8 archives with directory paths intact", () => {
  for (const littleEndian of [false, true]) {
    const model = readSwitchArchive(makeU8(littleEndian), "sample.u8");
    assert.equal(model.format, "U8 archive");
    assert.equal(model.byteOrder, littleEndian ? "little-endian" : "big-endian");
    assert.equal(model.entries[0].path, "Dir/a.bin");
    assert.deepEqual([...model.entries[0].data], [11, 22, 33, 44]);
  }
});

test("opens LZ10- and LZ11-wrapped U8 archives from .arc files", () => {
  for (const type of [0x10, 0x11]) {
    const model = readSwitchArchive(wrapNintendoLz(makeU8(), type), "compressed.arc");
    assert.equal(model.format, "U8 archive");
    assert.equal(model.compression, type === 0x10 ? "Nintendo LZ10" : "Nintendo LZ11");
    assert.equal(model.entries[0].path, "Dir/a.bin");
    assert.deepEqual([...model.entries[0].data], [11, 22, 33, 44]);
  }
});

test("rebuilds edited U8 archives while preserving byte order and LZ wrapper", () => {
  const cases = [
    { source: makeU8(false), name: "raw.u8", byteOrder: "big-endian", compression: "" },
    { source: wrapNintendoLz(makeU8(true), 0x10), name: "packed.arc", byteOrder: "little-endian", compression: "Nintendo LZ10" },
    { source: wrapNintendoLz(makeU8(false), 0x11), name: "packed.arc", byteOrder: "big-endian", compression: "Nintendo LZ11" },
  ];
  for (const item of cases) {
    const model = readSwitchArchive(item.source, item.name);
    model.entries[0].data = Uint8Array.of(90, 91, 92);
    const rebuilt = rebuildSwitchArchive(model);
    const reopened = readSwitchArchive(rebuilt.bytes, item.name);
    assert.equal(reopened.byteOrder, item.byteOrder);
    assert.equal(reopened.compression || "", item.compression);
    assert.deepEqual([...reopened.entries[0].data], [90, 91, 92]);
    assert.equal(reopened.entries[0].path, "Dir/a.bin");
  }
});

test("rebuilds browser inspection models using their source filename metadata", () => {
  const source = readSwitchArchive(makeU8(), "original.u8");
  const rebuilt = rebuildSwitchArchive({
    ...source,
    fileName: undefined,
    metadata: { file: "from-browser.u8" },
  });
  assert.equal(rebuilt.fileName, "from-browser.u8");
});

test("rebuilds browser inspection models using stored U8 byte order and compression metadata", () => {
  const source = readSwitchArchive(wrapNintendoLz(makeU8(true), 0x10), "packed.arc");
  const browserModel = {
    format: source.format,
    metadata: {
      file: source.fileName,
      byteOrder: source.byteOrder,
      compression: source.compression,
    },
    entries: source.entries,
  };
  const rebuilt = rebuildSwitchArchive(browserModel);
  const reopened = readSwitchArchive(rebuilt.bytes, "packed.arc");
  assert.equal(reopened.byteOrder, "little-endian");
  assert.equal(reopened.compression, "Nintendo LZ10");
  assert.equal(reopened.entries[0].path, "Dir/a.bin");
});

test("rebuilds edited SARC and Yaz0 archives without changing entry paths", () => {
  const sarc = makeSarc("folder/data.bin", Uint8Array.of(1, 2));
  const cases = [
    { source: sarc, name: "plain.sarc", compression: undefined },
    { source: wrapYaz0Literals(sarc), name: "packed.szs", compression: "Yaz0" },
  ];
  for (const item of cases) {
    const model = readSwitchArchive(item.source, item.name);
    model.entries[0].data = Uint8Array.of(7, 8, 9);
    const rebuilt = rebuildSwitchArchive(model);
    const reopened = readSwitchArchive(rebuilt.bytes, item.name);
    assert.equal(reopened.compression, item.compression);
    assert.equal(reopened.entries[0].path, "folder/data.bin");
    assert.deepEqual([...reopened.entries[0].data], [7, 8, 9]);
  }
});

test("renames or moves a SARC entry and preserves its contents after rebuild", () => {
  const source = readSwitchArchive(makeSarc("folder/old.bin", Uint8Array.of(4, 5, 6)), "sample.sarc");
  const entry = renameSwitchArchiveEntry(source, "folder/old.bin", "renamed/new.bin");
  assert.equal(entry.path, "renamed/new.bin");
  assert.equal(entry.name, "new.bin");
  const rebuilt = rebuildSwitchArchive(source);
  const reopened = readSwitchArchive(rebuilt.bytes, "sample.sarc");
  assert.equal(reopened.entries[0].path, "renamed/new.bin");
  assert.deepEqual([...reopened.entries[0].data], [4, 5, 6]);
});

test("refuses unsafe, colliding, and non-ASCII U8 entry paths", () => {
  const archive = {
    format: "U8 archive",
    entries: [
      { path: "folder/item.bin", name: "item.bin", data: Uint8Array.of(1) },
      { path: "folder/keep.bin", name: "keep.bin", data: Uint8Array.of(2) },
    ],
  };
  assert.throws(() => renameSwitchArchiveEntry(archive, "folder/item.bin", "../escape.bin"), /safe relative archive path/i);
  assert.throws(() => renameSwitchArchiveEntry(archive, "folder/item.bin", "folder/keep.bin"), /conflicts/i);
  assert.throws(() => renameSwitchArchiveEntry(archive, "folder/item.bin", "folder/é.bin"), /ASCII/i);
});

test("rebuilds a nested Yaz0 archive after replacing a resource entry", () => {
  const innerSource = wrapYaz0Literals(makeSarc("content/value.bin", Uint8Array.of(1, 2, 3)));
  const outer = readSwitchArchive(makeSarc("stages/nested.szs", innerSource), "outer.sarc");
  outer.entries.push({ path: "keep.bin", name: "keep.bin", data: Uint8Array.of(7, 8) });
  const innerEntry = outer.entries.find((entry) => entry.path === "stages/nested.szs");
  const inner = readSwitchArchive(innerEntry.data, "nested.szs");
  replaceSwitchArchiveEntryData(inner, "content/value.bin", Uint8Array.of(9, 8, 7));

  const childArchive = { data: innerEntry.data, analysis: inner };
  const parentArchive = { analysis: outer };
  const rebuiltInner = propagateSwitchArchiveModelToParent(childArchive, parentArchive, "stages/nested.szs");
  const rebuiltOuter = readSwitchArchive(rebuildSwitchArchive(outer).bytes, "outer.sarc");
  assert.deepEqual([...childArchive.data], [...rebuiltInner.bytes]);
  const reopenedInner = readSwitchArchive(
    rebuiltOuter.entries.find((entry) => entry.path === "stages/nested.szs").data,
    "nested.szs",
  );
  assert.deepEqual(
    [...reopenedInner.entries.find((entry) => entry.path === "content/value.bin").data],
    [9, 8, 7],
  );
  assert.deepEqual([...rebuiltOuter.entries.find((entry) => entry.path === "keep.bin").data], [7, 8]);
});

test("decodes Nintendo LZ backreferences and extended output sizes safely", () => {
  const lz10 = Uint8Array.of(0x10, 4, 0, 0, 0x40, 0x41, 0, 0);
  assert.equal(new TextDecoder().decode(decompressNintendoLz(lz10)), "AAAA");

  const lz11Long = Uint8Array.of(0x11, 18, 0, 0, 0x40, 0x41, 0, 0, 0);
  assert.equal(new TextDecoder().decode(decompressNintendoLz(lz11Long)), "A".repeat(18));

  const lz11VeryLong = Uint8Array.of(0x11, 18, 1, 0, 0x40, 0x41, 0x10, 0, 0, 0);
  assert.equal(new TextDecoder().decode(decompressNintendoLz(lz11VeryLong)), "A".repeat(274));

  const extended = Uint8Array.of(0x10, 0, 0, 0, 4, 0, 0, 0, 0, 65, 66, 67, 68);
  assert.equal(new TextDecoder().decode(decompressNintendoLz(extended)), "ABCD");
  assert.throws(() => decompressNintendoLz(Uint8Array.of(0x10, 1, 0, 0, 0x80, 0, 0)), /references data before/i);
});

test("rejects U8 directory indexes and file ranges outside the archive", () => {
  const badDirectory = makeU8();
  new DataView(badDirectory.buffer).setUint32(0x20 + 12 + 8, 1, false);
  assert.throws(() => readSwitchArchive(badDirectory), /invalid parent or end index/i);

  const badFileRange = makeU8();
  new DataView(badFileRange.buffer).setUint32(0x20 + 24 + 4, badFileRange.length, false);
  assert.throws(() => readSwitchArchive(badFileRange), /points outside the archive data/i);
});

test("sorts and filters archive paths while preserving entry bytes", () => {
  const model = buildSwitchArchiveModel([
    { name: "z/file.bin", data: Uint8Array.of(2) },
    { name: "a/file.txt", data: Uint8Array.of(1, 3) },
  ]);
  assert.deepEqual(model.entries.map((entry) => entry.path), ["a/file.txt", "z/file.bin"]);
  assert.deepEqual(filterSwitchArchiveEntries(model.entries, "Z/FILE"), [model.entries[1]]);
  assert.equal(model.totalBytes, 3);
});

test("Switch Toolbox ZIP export filters nested paths and keeps exact source bytes", () => {
  const entries = [
    { path: "content/world1/level.bin", data: Uint8Array.of(0, 7, 255) },
    { path: "content/world2/level.bin", data: Uint8Array.of(8, 9) },
    { path: "content/ui/title.bin", data: Uint8Array.of(1) },
  ];
  const result = getSwitchArchiveZipEntries(entries, "WORLD");
  assert.deepEqual(result.map((entry) => entry.path), [
    "content/world1/level.bin",
    "content/world2/level.bin",
  ]);
  assert.deepEqual([...result[0].data], [0, 7, 255]);
  assert.deepEqual([...result[1].data], [8, 9]);
});

test("Switch Toolbox ZIP export rejects traversal, duplicate paths, and empty results", () => {
  assert.throws(() => getSwitchArchiveZipEntries([
    { name: "../outside.bin", data: Uint8Array.of(1) },
  ]), /unsafe archive path/i);
  assert.throws(() => getSwitchArchiveZipEntries([
    { name: "content\\same.bin", data: Uint8Array.of(1) },
    { name: "content/same.bin", data: Uint8Array.of(2) },
  ]), /duplicate archive path/i);
  assert.throws(() => getSwitchArchiveZipEntries([
    { name: "content/world1/level.bin", data: Uint8Array.of(1) },
  ], "world2"), /no archive entries match/i);
});

test("Switch Toolbox filters archive deletions without mutating the source list", () => {
  const entries = [
    { path: "content/world1/level.bin", data: Uint8Array.of(1) },
    { path: "content/world2/level.bin", data: Uint8Array.of(2) },
    { path: "content/ui/title.bin", data: Uint8Array.of(3) },
  ];
  const result = removeSwitchArchiveEntries(entries, "WORLD");
  assert.deepEqual(result.removed, entries.slice(0, 2));
  assert.deepEqual(result.remaining, entries.slice(2));
  assert.equal(entries.length, 3);
  assert.throws(() => removeSwitchArchiveEntries(entries, ""), /enter a path filter/i);
  assert.throws(() => removeSwitchArchiveEntries(entries, "missing"), /no archive entries match/i);
});

test("Switch Toolbox adds multiple archive files atomically with nested paths", () => {
  const original = {
    format: "SARC archive",
    entries: [{ path: "keep.bin", data: new Uint8Array([1]), size: 1 }],
  };
  const additions = addSwitchArchiveEntries(original, [
    { path: "assets/one.bin", data: new Uint8Array([2, 3]) },
    { path: "assets/two.bin", data: new Uint8Array([4]) },
  ]);
  assert.equal(additions.length, 3);
  assert.deepEqual(additions.slice(1).map((entry) => entry.path), ["assets/one.bin", "assets/two.bin"]);
  assert.deepEqual([...additions[1].data], [2, 3]);
  assert.equal(original.entries.length, 1);
});

test("Switch Toolbox replaces matching archive files atomically and preserves their paths", () => {
  const original = {
    format: "SARC archive",
    entries: [
      { path: "assets/one.bin", data: Uint8Array.of(1), size: 1 },
      { path: "assets/two.bin", data: Uint8Array.of(2), size: 1 },
    ],
  };
  const replacements = replaceSwitchArchiveEntries(original, [
    { path: "assets/one.bin", data: Uint8Array.of(9, 8) },
  ]);
  assert.deepEqual(replacements.map((entry) => entry.path), ["assets/one.bin", "assets/two.bin"]);
  assert.deepEqual([...replacements[0].data], [9, 8]);
  assert.equal(replacements[1], original.entries[1]);
  assert.deepEqual([...original.entries[0].data], [1]);
  assert.throws(() => replaceSwitchArchiveEntries(original, [
    { path: "assets/one.bin", data: Uint8Array.of(4) },
    { path: "missing.bin", data: Uint8Array.of(5) },
  ]), /no archive entry exists/i);
  assert.deepEqual([...original.entries[0].data], [1]);
});

test("Switch Toolbox batch-renames matching archive prefixes without changing file bytes", () => {
  const first = { path: "assets/old/one.bin", name: "one.bin", data: Uint8Array.of(1) };
  const second = { path: "assets/old/sub/two.bin", name: "two.bin", data: Uint8Array.of(2) };
  const keep = { path: "assets/one.bin", name: "one.bin", data: Uint8Array.of(3) };
  const archive = { format: "SARC archive", entries: [first, second, keep] };
  const renamed = renameSwitchArchiveEntries(archive, "OLD", "assets/old/", "mods/new/");
  assert.deepEqual(renamed.map((entry) => entry.path), [
    "mods/new/one.bin",
    "mods/new/sub/two.bin",
    "assets/one.bin",
  ]);
  assert.deepEqual([...renamed[0].data], [1]);
  assert.equal(archive.entries[0], first);
  assert.equal(first.path, "assets/old/one.bin");
  assert.throws(
    () => renameSwitchArchiveEntries(archive, "old", "assets/old", "assets"),
    /conflicts with existing archive contents/i,
  );
  assert.deepEqual(archive.entries.map((entry) => entry.path), [
    "assets/old/one.bin",
    "assets/old/sub/two.bin",
    "assets/one.bin",
  ]);
  assert.throws(() => renameSwitchArchiveEntries(archive, "bin", "assets/old", "mods"), /not inside/i);
  assert.throws(() => renameSwitchArchiveEntries(archive, "old", "assets/old", "assets/old"), /does not change/i);
});

test("Switch Toolbox rejects unsafe or colliding batch additions without mutating the archive", () => {
  const archive = {
    format: "U8 archive",
    entries: [{ path: "content/existing.bin", data: new Uint8Array([1]), size: 1 }],
  };
  const original = archive.entries;
  for (const additions of [
    [{ path: "../escape.bin", data: new Uint8Array() }],
    [{ path: "content/new.bin", data: new Uint8Array() }, { path: "content/new.bin", data: new Uint8Array() }],
    [{ path: "content", data: new Uint8Array() }],
    [{ path: "café.bin", data: new Uint8Array() }],
  ]) {
    assert.throws(() => addSwitchArchiveEntries(archive, additions));
    assert.equal(archive.entries, original);
  }
});

test("previews safe UTF-8 text and common image signatures", () => {
  const text = { name: "config.json", data: new TextEncoder().encode("{\"ready\":true}") };
  assert.deepEqual(describeSwitchEntry(text), { kind: "text", text: "{\"ready\":true}" });
  const png = { name: "icon.png", data: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) };
  assert.deepEqual(describeSwitchEntry(png), { kind: "image", mime: "image/png" });
});

test("edits same-length binary entries through strict bounded hex input", () => {
  const source = Uint8Array.from({ length: 18 }, (_, index) => index);
  const text = formatSwitchHexEditorInput(source);
  assert.equal(text, "00 01 02 03 04 05 06 07 08 09 0a 0b 0c 0d 0e 0f\n10 11");
  assert.deepEqual([...parseSwitchHexEditorInput(text, source.length)], [...source]);
  assert.deepEqual([...parseSwitchHexEditorInput("ff ee dd", 3)], [255, 238, 221]);
  assert.throws(() => parseSwitchHexEditorInput("ff 0", 2), /complete hexadecimal byte pairs/i);
  assert.throws(() => parseSwitchHexEditorInput("ff ee", 1), /exactly 1 bytes/);
});

test("rebuilds an archive with same-length hex-edited payload bytes", () => {
  const source = makeSarc("models/material.bin", Uint8Array.of(0xaa, 0xbb, 0xcc));
  const archive = readSwitchArchive(source, "material.sarc");
  const editedBytes = parseSwitchHexEditorInput("01 02 03", 3);
  replaceSwitchArchiveEntryData(archive, "models/material.bin", editedBytes);
  const reopened = readSwitchArchive(rebuildSwitchArchive(archive).bytes, "material.sarc");
  assert.deepEqual([...reopened.entries[0].data], [1, 2, 3]);
  assert.equal(reopened.entries[0].path, "models/material.bin");
});

test("falls back to bounded hex preview for binary files", () => {
  const entry = { name: "data.bin", data: Uint8Array.of(0, 1, 65, 66) };
  const preview = describeSwitchEntry(entry);
  assert.equal(preview.kind, "hex");
  assert.match(preview.text, /^00000000\s+00 01 41 42\s+\.{2}AB$/);
  assert.match(formatHexPreview(new Uint8Array(300), 16), /284 more bytes/);
});

test("rejects unsupported formats and Yaz0 archives over the browser expansion cap", () => {
  assert.throws(() => readSwitchArchive(new TextEncoder().encode("xxxx")), /not a supported U8\/SARC\/Yaz0/i);
  const yaz0 = new Uint8Array(16);
  yaz0.set(new TextEncoder().encode("Yaz0"));
  new DataView(yaz0.buffer).setUint32(4, 512 * 1024 * 1024 + 1, false);
  assert.throws(() => readSwitchArchive(yaz0), /512 MiB browser limit/i);
});
