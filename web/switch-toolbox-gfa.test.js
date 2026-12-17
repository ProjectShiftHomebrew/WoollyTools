import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import initWasm, { extract_gfa, pack_gfa, pack_gfa_layout, pack_gfa_with_offset } from "./pkg/woollytools_wasm.js";
import {
  addSwitchArchiveEntries,
  GFA_ARCHIVE_FORMAT,
  readGfaHeader,
  readSwitchArchive,
  removeSwitchArchiveEntries,
  renameSwitchArchiveEntry,
  rebuildSwitchArchive,
  replaceSwitchArchiveEntries,
  replaceSwitchArchiveEntryData,
  setSwitchArchiveGfaRuntime,
} from "./switch-toolbox-workbench.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

await initWasm({ module_or_path: readFileSync(new URL("./pkg/woollytools_wasm_bg.wasm", import.meta.url)) });
setSwitchArchiveGfaRuntime({
  extract: (bytes) => extract_gfa(bytes),
  pack: (files, version, compression, gfcpOffset, alignment = 0x10) => pack_gfa_layout(files, version, compression, gfcpOffset, alignment),
});

const text = (value) => new TextEncoder().encode(value);
const sample = () => [
  { name: "a.txt", data: text("alpha payload") },
  { name: "folder/b.bin", data: new Uint8Array([1, 2, 3, 4, 5]) },
];

test("GFA header reports version, compression, and the Yoshi's Woolly World payload offset", () => {
  const packed = pack_gfa(sample(), "3.1", "bpe", true);
  assert.deepEqual(readGfaHeader(packed), {
    version: "3.1", compression: "bpe", gfcpOffset: 0x2000, fileCount: 3, dataAlignment: 0x10, ywwOffset: true,
  });
  const plain = readGfaHeader(pack_gfa(sample(), "2.0", "none", false));
  assert.equal(plain.version, "2.0");
  assert.equal(plain.compression, "none");
  assert.equal(plain.ywwOffset, false);
});

test("Switch WebBox opens a GFA archive and rebuilds edits with its original settings", () => {
  const source = pack_gfa(sample(), "3.1", "bpe", true);
  const model = readSwitchArchive(source, "level.gfa");
  assert.equal(model.format, GFA_ARCHIVE_FORMAT);
  assert.deepEqual(model.entries.map((entry) => entry.path).sort(), ["a.txt", "folder/b.bin"]);
  replaceSwitchArchiveEntryData(model, "a.txt", text("edited"));
  const rebuilt = rebuildSwitchArchive(model);
  assert.deepEqual(rebuilt.warnings, []);
  const header = readGfaHeader(rebuilt.bytes);
  assert.equal(header.version, "3.1");
  assert.equal(header.compression, "bpe");
  assert.equal(header.gfcpOffset, 0x2000);
  const reopened = readSwitchArchive(rebuilt.bytes, "level.gfa");
  assert.equal(new TextDecoder().decode(reopened.entries.find((entry) => entry.path === "a.txt").data), "edited");
  assert.deepEqual([...reopened.entries.find((entry) => entry.path === "folder/b.bin").data], [1, 2, 3, 4, 5]);
});

test("GFA supports adding, replacing, moving, and deleting nested paths before native rebuild", () => {
  const source = pack_gfa(sample(), "3.1", "bpe", true);
  const model = readSwitchArchive(source, "mutable.gfa");
  model.entries = addSwitchArchiveEntries(model, [
    { path: "new/deep/temporary.bin", data: text("temporary") },
    { path: "new/deep/added.bin", data: text("added") },
  ]);
  model.entries = replaceSwitchArchiveEntries(model, [
    { path: "folder/b.bin", data: text("replacement") },
  ]);
  renameSwitchArchiveEntry(model, "a.txt", "moved/a.txt");
  model.entries = removeSwitchArchiveEntries(model.entries, "temporary.bin").remaining;

  const rebuilt = rebuildSwitchArchive(model);
  const reopened = readSwitchArchive(rebuilt.bytes, "mutable.gfa");
  assert.deepEqual(reopened.entries.map((entry) => entry.path).sort(), [
    "folder/b.bin",
    "moved/a.txt",
    "new/deep/added.bin",
  ]);
  assert.equal(readGfaHeader(rebuilt.bytes).compression, "bpe");
  assert.equal(new TextDecoder().decode(reopened.entries.find((entry) => entry.path === "folder/b.bin").data), "replacement");
  assert.equal(new TextDecoder().decode(reopened.entries.find((entry) => entry.path === "moved/a.txt").data), "alpha payload");
  assert.equal(new TextDecoder().decode(reopened.entries.find((entry) => entry.path === "new/deep/added.bin").data), "added");
});

test("GFA rebuild falls back to the default offset when the table outgrows 0x2000", () => {
  const model = readSwitchArchive(pack_gfa(sample(), "3.0", "none", true), "big.gfa");
  model.entries = Array.from({ length: 600 }, (_, index) => ({
    path: `objects/very_long_folder_name/item_${String(index).padStart(4, "0")}.bin`,
    data: new Uint8Array([index & 0xff]),
  }));
  const rebuilt = rebuildSwitchArchive(model);
  assert.equal(rebuilt.warnings.length, 1);
  const header = readGfaHeader(rebuilt.bytes);
  assert.notEqual(header.gfcpOffset, 0x2000);
  assert.equal(readSwitchArchive(rebuilt.bytes, "big.gfa").entries.length, 600);
});

test("GFA rebuild rejects duplicate paths instead of packing ambiguous files", () => {
  const model = readSwitchArchive(pack_gfa(sample(), "3.1", "none", false), "dup.gfa");
  model.entries.push({ path: "a.txt", data: text("second") });
  assert.throws(() => rebuildSwitchArchive(model), /Duplicate GFA path/);
});

test("Switch WebBox inspection lists GFA metadata and children", async () => {
  const analysis = await inspectSwitchFile(pack_gfa(sample(), "3.1", "lz10", true), "sample.gfa");
  assert.equal(analysis.format, GFA_ARCHIVE_FORMAT);
  assert.equal(analysis.metadata.gfaVersion, "3.1");
  assert.equal(analysis.metadata.compression, "lz10");
  assert.equal(analysis.metadata.gfaPayloadOffset, "0x2000");
  assert.deepEqual(analysis.entries.map((entry) => entry.name), ["a.txt", "folder/b.bin"]);
});

test("GFA reading reports a clear error when the WebAssembly runtime is missing", () => {
  const packed = pack_gfa(sample(), "3.1", "none", false);
  setSwitchArchiveGfaRuntime(null);
  try {
    assert.throws(() => readSwitchArchive(packed, "x.gfa"), /GfArch WebAssembly runtime is not initialized/);
  } finally {
    setSwitchArchiveGfaRuntime({
      extract: (bytes) => extract_gfa(bytes),
      pack: (files, version, compression, gfcpOffset, alignment = 0x10) => pack_gfa_layout(files, version, compression, gfcpOffset, alignment),
    });
  }
});

test("GFA rebuild preserves a non-default source payload offset such as 0x8000", () => {
  const source = pack_gfa_with_offset(sample(), "3.1", "bpe", 0x8000);
  const model = readSwitchArchive(source, "data.gfa");
  assert.equal(model.gfa.gfcpOffset, 0x8000);
  const rebuilt = rebuildSwitchArchive(model);
  assert.equal(readGfaHeader(rebuilt.bytes).gfcpOffset, 0x8000);
});

test("BPE-packed GFA payloads with long low-entropy blocks round-trip without corruption", () => {
  const big = new Uint8Array(400_000);
  for (let index = 0; index < big.length; index += 1009) big[index] = index % 251;
  const files = [{ name: "zeros.bin", data: big }, { name: "tail.txt", data: text("after the large block") }];
  const model = readSwitchArchive(pack_gfa(files, "3.1", "bpe", false), "large.gfa");
  const reopened = readSwitchArchive(rebuildSwitchArchive(model).bytes, "large.gfa");
  assert.deepEqual(reopened.entries.find((entry) => entry.path === "zeros.bin").data, big);
  assert.equal(new TextDecoder().decode(reopened.entries.find((entry) => entry.path === "tail.txt").data), "after the large block");
});

test("Packing rejects a custom offset that would overlap the file table", () => {
  assert.throws(() => pack_gfa_with_offset(sample(), "3.1", "none", 0x40), /does not fit before GFCP offset/);
});

const ywwDataGfa = new URL("../../../generated-artifacts/yww-extracted/Yoshi's Woolly World/Yoshi's Woolly World [AYCE0101]/content/data.gfa", import.meta.url);
const allowLocalGameFixtures = process.env.WOOLLYTOOLS_ENABLE_GAME_FIXTURE_TESTS === "1";

test("GFA rebuild writes folder records instead of flattening nested paths", () => {
  const files = [
    { name: "stage/a/x.txt", data: text("one") },
    { name: "stage/b/x.txt", data: text("same basename, other folder") },
    { name: "root.bin", data: new Uint8Array([9]) },
  ];
  const source = pack_gfa_layout(files, "3.1", "none", 0x2000, 0x2000);
  const header = readGfaHeader(source);
  assert.equal(header.fileCount, 6); // stage, root.bin, a, b, x.txt, x.txt
  assert.equal(header.dataAlignment, 0x2000);
  const model = readSwitchArchive(source, "nested.gfa");
  const reopened = readSwitchArchive(rebuildSwitchArchive(model).bytes, "nested.gfa");
  assert.deepEqual(reopened.entries.map((entry) => entry.path).sort(), ["root.bin", "stage/a/x.txt", "stage/b/x.txt"]);
  assert.equal(new TextDecoder().decode(reopened.entries.find((entry) => entry.path === "stage/b/x.txt").data), "same basename, other folder");
  assert.throws(() => pack_gfa_layout(files, "3.1", "none", 0, 0x2000), /multiple of it/);
});

test("Rebuilding the shipped YWW data.gfa reproduces its original folder table", {
  skip: !allowLocalGameFixtures || !existsSync(ywwDataGfa),
}, () => {
  const original = new Uint8Array(readFileSync(ywwDataGfa));
  const model = readSwitchArchive(original, "data.gfa");
  const header = readGfaHeader(original);
  assert.equal(header.dataAlignment, 0x2000);
  const rebuilt = rebuildSwitchArchive(model);
  const count = header.fileCount;
  const nameEnd = new DataView(original.buffer).getUint32(0x10, true) + 0x2c;
  assert.equal(readGfaHeader(rebuilt.bytes).fileCount, count);
  assert.deepEqual(rebuilt.bytes.subarray(0x30, nameEnd), original.subarray(0x30, nameEnd));
  const reopened = readSwitchArchive(rebuilt.bytes, "data.gfa");
  assert.equal(reopened.entries.length, model.entries.length);
  model.entries.forEach((entry, index) => {
    const match = reopened.entries.find((candidate) => candidate.path === entry.path);
    assert.ok(match, entry.path);
    assert.deepEqual(match.data, entry.data, entry.path);
  });
});
