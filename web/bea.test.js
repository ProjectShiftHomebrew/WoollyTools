import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import initWasm, { zstd_compress, zstd_decompress } from "./pkg/woollytools_wasm.js";
import { buildBeaDictionary, extractBeaFiles, findBeaDictionaryKey, readBea, writeBea } from "./bea.js";

await initWasm({ module_or_path: readFileSync(new URL("./pkg/woollytools_wasm_bg.wasm", import.meta.url)) });
const decompress = (bytes, size) => zstd_decompress(bytes, size);
const compress = (bytes) => zstd_compress(bytes);
const text = (value) => new TextEncoder().encode(value);

function seed(major2, compressed = true) {
  return {
    header: {
      version: { major: 1, major2, minor: 0, minor2: 0 }, byteOrder: 0xfeff, alignment: 3, targetAddressSize: 0x40,
      name: "Sample", compressionName: major2 >= 5 && compressed ? "zstd" : null, references: major2 >= 5 ? ["Other.bea"] : [],
    },
    files: [],
  };
}

const sampleEntries = () => [
  { name: "Model/Body.bfres", data: text("FRES".repeat(5000)) },
  { name: "Model/Head.bfres", data: text("head-data-".repeat(300)) },
  { name: "Effect/Fire.ptcl", data: new Uint8Array(4096).map((_, index) => (index * 37) & 0xff) },
];

for (const major2 of [4, 5, 6]) {
  test(`BEA v1.${major2} archives round-trip names, metadata and Zstandard payloads`, () => {
    const { bytes, warnings } = writeBea(seed(major2), sampleEntries(), compress);
    assert.equal(warnings.length, 3); // all three files are new to the seed archive
    const parsed = readBea(bytes);
    assert.equal(parsed.header.versionText, `1.${major2}.0.0`);
    assert.equal(parsed.header.name, "Sample");
    assert.deepEqual(parsed.dictionaryKeys, sampleEntries().map((entry) => entry.name));
    if (major2 >= 5) {
      assert.equal(parsed.header.compressionName, "zstd");
      assert.deepEqual(parsed.header.references, ["Other.bea"]);
    }
    // New files follow the archive's compression name (v1.4 headers have none).
    assert.ok(parsed.files.every((file) => file.compressed === major2 >= 5));
    const view = new DataView(bytes.buffer);
    const rlt = view.getUint32(24, true);
    assert.equal(String.fromCharCode(...bytes.subarray(rlt, rlt + 4)), "_RLT");
    assert.equal(rlt % 8, 0);
    const sectionSize = view.getUint32(rlt + 28, true); // ends at the string pool, before alignment padding
    assert.ok(sectionSize <= rlt && rlt - sectionSize < 8);
    assert.equal(view.getUint32(28, true), rlt + 40 + view.getUint32(rlt + 36, true) * 8);
    parsed.files.forEach((file) => assert.equal((file.stored.byteOffset - bytes.byteOffset) % 8, 0));
    const files = extractBeaFiles(parsed, decompress);
    assert.deepEqual(files, sampleEntries());
  });
}

test("BEA rebuild keeps per-file IDs, types and storage mode when one file changes", () => {
  const original = writeBea(seed(6), sampleEntries(), compress).bytes;
  const parsed = readBea(original);
  parsed.files[0].fileId1 = 0x1122334455667788n; // emulate IDs present in a shipped archive
  parsed.files[0].fileType = "FRES";
  const entries = extractBeaFiles(parsed, decompress);
  entries[1] = { ...entries[1], data: text("edited head") };
  const rebuilt = writeBea(parsed, entries, compress);
  assert.deepEqual(rebuilt.warnings, []);
  const reopened = readBea(rebuilt.bytes);
  assert.equal(reopened.files[0].fileId1, 0x1122334455667788n);
  assert.equal(reopened.files[0].fileType, "FRES");
  assert.equal(new TextDecoder().decode(extractBeaFiles(reopened, decompress)[1].data), "edited head");
});

test("Uncompressed BEA files stay stored as-is", () => {
  const seeded = seed(4, false);
  const { bytes } = writeBea(seeded, [{ name: "raw.bin", data: text("raw") }], compress);
  const parsed = readBea(bytes);
  // A brand-new file in an archive without compressed files is stored raw.
  assert.equal(parsed.files[0].compressed, false);
  assert.deepEqual(extractBeaFiles(parsed, null), [{ name: "raw.bin", data: text("raw") }]);
});

test("The _DIC Patricia trie finds every key and rejects missing ones", () => {
  const keys = Array.from({ length: 300 }, (_, index) => `dir${index % 7}/file_${index}.bin`).concat(["a", "ab", "abc", "b"]);
  const nodes = buildBeaDictionary(keys);
  assert.equal(nodes.length, keys.length + 1);
  assert.equal(nodes[0].reference, 0xffffffff);
  keys.forEach((key, index) => assert.equal(findBeaDictionaryKey(nodes, key), index + 1, key));
  assert.equal(findBeaDictionaryKey(nodes, "missing.bin"), -1);
  assert.throws(() => buildBeaDictionary(["same", "same"]), /Duplicate/);
});

test("BEA reader rejects truncated and foreign data", () => {
  const { bytes } = writeBea(seed(5), sampleEntries(), compress);
  assert.throws(() => readBea(bytes.subarray(0, 200)), /outside the file|Invalid BEA/);
  assert.throws(() => readBea(text("SARC".padEnd(100, "\0"))), /not a BEA/);
});

test("Switch WebBox opens, edits and rebuilds a BEA archive", async () => {
  const { BEA_ARCHIVE_FORMAT, readSwitchArchive, rebuildSwitchArchive, replaceSwitchArchiveEntryData, setSwitchArchiveZstdRuntime } =
    await import("./switch-toolbox-workbench.js");
  const { inspectSwitchFile } = await import("./switch-toolbox-browser.js");
  setSwitchArchiveZstdRuntime({ decompress, compress });
  const source = writeBea(seed(6), sampleEntries(), compress).bytes;
  const analysis = await inspectSwitchFile(source, "Level.bea");
  assert.equal(analysis.format, BEA_ARCHIVE_FORMAT);
  assert.equal(analysis.metadata.bea.files.length, 3);
  const model = readSwitchArchive(source, "Level.bea");
  replaceSwitchArchiveEntryData(model, "Effect/Fire.ptcl", text("new effect"));
  const rebuilt = rebuildSwitchArchive(model);
  const reopened = readSwitchArchive(rebuilt.bytes, "Level.bea");
  assert.equal(new TextDecoder().decode(reopened.entries.find((entry) => entry.path === "Effect/Fire.ptcl").data), "new effect");
  assert.deepEqual(reopened.bea.files.map((file) => file.name), ["Model/Body.bfres", "Model/Head.bfres", "Effect/Fire.ptcl"]);
});

test("BEA writer handles archives larger than its initial buffer", () => {
  const entries = Array.from({ length: 900 }, (_, index) => ({ name: `files/entry_${index}.bin`, data: new Uint8Array(300).fill(index & 0xff) }));
  const { bytes } = writeBea(seed(5, false), entries, compress);
  assert.ok(bytes.length > 0x10000 * 4);
  assert.deepEqual(extractBeaFiles(readBea(bytes), decompress), entries);
});
