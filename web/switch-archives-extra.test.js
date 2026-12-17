import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { crc64, detectExtraArchive, EXTRA_ARCHIVE_FORMATS, extraArchiveById, setPkgHashNames } from "./switch-archives-extra.js";
import { lzssCompress, nintendoLzCompress } from "./compression.js";
import { encodeU8Archive } from "./u8.js";
import {
  addSwitchArchiveEntries,
  readSwitchArchive,
  rebuildSwitchArchive,
  removeSwitchArchiveEntries,
  renameSwitchArchiveEntry,
  replaceSwitchArchiveEntries,
} from "./switch-toolbox-workbench.js";

const bytes = (...values) => Uint8Array.from(values);
const text = (value) => new TextEncoder().encode(value);
const sample = (seed, size) => Uint8Array.from({ length: size }, (_, k) => (k * seed + 7) & 0xff);

const nested = [
  { name: "root.bin", data: sample(3, 37) },
  { name: "layout/blyt/a.bclyt", data: sample(5, 300) },
  { name: "layout/timg/b.bclim", data: sample(7, 129) },
  { name: "layout/timg/c.bclim", data: sample(9, 0) },
];
const flat = [{ name: "alpha.bin", data: sample(11, 70) }, { name: "beta.gtx", data: sample(13, 5) }, { name: "gamma.dat", data: sample(17, 200) }];
const names = { vibs: "x.vibs", pkg: "x.pkg" };

for (const format of EXTRA_ARCHIVE_FORMATS.filter((item) => item.write)) {
  test(`${format.label}: write → detect → read preserves names and bytes`, () => {
    const files = ["narc", "rarc", "darc"].includes(format.id) ? nested : flat;
    const packed = format.write(files, format.id === "pkg" ? undefined : undefined);
    const name = names[format.id] || "x.bin";
    assert.equal(detectExtraArchive(packed, name)?.id, format.id);
    const { entries, state } = format.read(packed, name);
    const byName = new Map(entries.map((entry) => [entry.name, entry.data]));
    for (const file of files) {
      const key = format.id === "pkg" ? crc64(file.name).toString(16).toUpperCase() : file.name;
      assert.deepEqual(byName.get(key), file.data, `${file.name}`);
    }
    assert.equal(entries.length, files.length);
    // A second write from the parsed state is byte-identical (stable rebuild).
    assert.deepEqual(format.write(entries, state), format.write(format.read(format.write(entries, state), name).entries, state));
  });
}

test("NARC: reads a nameless Nitro archive the way Pokémon games store them", () => {
  const files = [sample(2, 6), sample(4, 9)];
  const narc = extraArchiveById("narc").write(files.map((data, k) => ({ name: `file_${k}.bin`, data })), { named: false, little: true, order: ["file_0.bin", "file_1.bin"] });
  const { entries, state } = extraArchiveById("narc").read(narc);
  assert.equal(state.named, false);
  assert.deepEqual(entries.map((entry) => entry.data), files);
  assert.equal(new DataView(narc.buffer).getUint32(8, true), narc.length);
});

test("RARC: matches the GameCube layout (root/., .. nodes, 0x20 header, string pool)", () => {
  const packed = extraArchiveById("rarc").write(nested, undefined);
  const view = new DataView(packed.buffer);
  assert.equal(String.fromCharCode(...packed.subarray(0, 4)), "RARC");
  assert.equal(view.getUint32(4), packed.length);
  assert.equal(view.getUint32(8), 0x20);
  const strings = 0x20 + view.getUint32(0x20 + 20);
  assert.equal(String.fromCharCode(...packed.subarray(strings, strings + 5)), ".\0..\0");
  const reopened = extraArchiveById("rarc").read(packed);
  assert.equal(reopened.state.rootName, "root");
});

test("PKG: Switch Toolbox CRC64 matches the Metroid Dread hash list", () => {
  assert.equal(crc64("actors/characters/armadigger/animations/crazy_armadigger.bcskla").toString(), "746212277780100076");
  assert.equal(crc64("actors/characters/armadigger/charclasses/armadigger.bmsad").toString(), "11529289159037483245");
  setPkgHashNames(new Map([["746212277780100076", "actors/characters/armadigger/animations/crazy_armadigger.bcskla"]]));
  const packed = extraArchiveById("pkg").write([{ name: "actors/characters/armadigger/animations/crazy_armadigger.bcskla", data: bytes(1, 2) }]);
  assert.equal(extraArchiveById("pkg").read(packed).entries[0].name, "actors/characters/armadigger/animations/crazy_armadigger.bcskla");
  setPkgHashNames(null);
  const dread = JSON.parse(readFileSync(new URL("./hashes/metroid-dread.json", import.meta.url)));
  const sampleKeys = Object.keys(dread).slice(0, 200);
  for (const key of sampleKeys) assert.equal(crc64(dread[key]).toString(), key);
});

test("APAK keeps per-file hash, alignment, and sorts data by alignment like Switch Toolbox", () => {
  const format = extraArchiveById("apak");
  const files = [{ name: "a.layout", data: sample(3, 10) }, { name: "m.bfres", data: sample(5, 20) }];
  const packed = format.write(files);
  const view = new DataView(packed.buffer);
  assert.equal(view.getUint16(6, true), 5);
  const bfresOffset = view.getUint32(0x18 + 64 + 4, true);
  const layoutOffset = view.getUint32(0x18 + 4, true);
  assert.equal(bfresOffset % 8192, 0);
  assert.ok(bfresOffset < layoutOffset, "8 KiB-aligned files are written first");
});

test("ME01 pads names to 128 bytes with '0' and data with the archive alignment", () => {
  const packed = extraArchiveById("me01").write(flat, { alignment: 0x20 });
  assert.equal(packed[12 + flat.length * 8 + "alpha.bin".length + 1], 0x30);
  const { entries } = extraArchiveById("me01").read(packed);
  assert.deepEqual(entries.map((entry) => entry.name), flat.map((file) => file.name));
});

test("LZARC decodes headerless LZ11 records", () => {
  const payload = sample(19, 500);
  const stream = nintendoLzCompress(payload, 0x11).subarray(4);
  const record = 148;
  const offset = 12 + record;
  const file = new Uint8Array(offset + 8 + stream.length);
  const view = new DataView(file.buffer);
  view.setUint32(0, file.length); view.setUint32(8, 1);
  file.set(text("stage.bin"), 12);
  view.setUint32(12 + 128, offset);
  view.setUint32(12 + 132, stream.length + 8);
  view.setUint32(12 + 144, payload.length);
  file.set(stream, offset + 8);
  const { entries } = extraArchiveById("lzarc").read(file);
  assert.deepEqual(entries[0].data, payload);
});

test("Workbench opens, edits and rebuilds an extra archive; read-only ones refuse", () => {
  const packed = extraArchiveById("darc").write(nested);
  const model = readSwitchArchive(packed, "ui.arc");
  assert.equal(model.format, "DARC (3DS archive)");
  model.entries.find((entry) => entry.path === "root.bin").data = bytes(9, 9, 9);
  const rebuilt = readSwitchArchive(rebuildSwitchArchive(model).bytes, "ui.arc");
  assert.deepEqual([...rebuilt.entries.find((entry) => entry.path === "root.bin").data], [9, 9, 9]);
  assert.equal(rebuilt.entries.length, nested.length);
  const lz = { ...model, extraArchive: "lzarc" };
  assert.throws(() => rebuildSwitchArchive(lz), /read-only/);
});

for (const id of ["darc", "rarc"]) {
  test(`${id.toUpperCase()}: add, replace, move, and delete nested files before rebuilding`, () => {
    const format = extraArchiveById(id);
    const model = readSwitchArchive(format.write(nested), `sample.${id}`);
    model.entries = addSwitchArchiveEntries(model, [
      { path: "added/deep/new.bin", data: bytes(1, 3, 5) },
    ]);
    model.entries = replaceSwitchArchiveEntries(model, [
      { path: "layout/timg/b.bclim", data: bytes(8, 6, 4) },
    ]);
    renameSwitchArchiveEntry(model, "root.bin", "moved/root.bin");
    model.entries = removeSwitchArchiveEntries(model.entries, "layout/timg/c.bclim").remaining;

    const reopened = readSwitchArchive(rebuildSwitchArchive(model).bytes, `sample.${id}`);
    const byPath = new Map(reopened.entries.map((entry) => [entry.path, entry.data]));
    assert.deepEqual([...byPath.keys()].sort(), [
      "added/deep/new.bin",
      "layout/blyt/a.bclyt",
      "layout/timg/b.bclim",
      "moved/root.bin",
    ]);
    assert.deepEqual(byPath.get("added/deep/new.bin"), bytes(1, 3, 5));
    assert.deepEqual(byPath.get("layout/timg/b.bclim"), bytes(8, 6, 4));
    assert.deepEqual(byPath.get("moved/root.bin"), nested[0].data);
  });
}

test("RARC: retains folder node types and assigns consecutive IDs only to files", () => {
  const format = extraArchiveById("rarc");
  const source = format.write(nested);
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const info = view.getUint32(8);
  const directoryTable = info + view.getUint32(info + 4);
  source.set(text("TEX "), directoryTable + 16);
  const model = readSwitchArchive(source, "typed.arc");
  const rebuilt = rebuildSwitchArchive(model).bytes;
  const rebuiltView = new DataView(rebuilt.buffer, rebuilt.byteOffset, rebuilt.byteLength);
  const rebuiltInfo = rebuiltView.getUint32(8);
  const rebuiltDirectories = rebuiltInfo + rebuiltView.getUint32(rebuiltInfo + 4);
  assert.equal(String.fromCharCode(...rebuilt.subarray(rebuiltDirectories + 16, rebuiltDirectories + 20)), "TEX ");

  const nodeTable = rebuiltInfo + rebuiltView.getUint32(rebuiltInfo + 12);
  const nodeCount = rebuiltView.getUint32(rebuiltInfo + 8);
  const fileIds = [];
  for (let index = 0; index < nodeCount; index += 1) {
    const node = nodeTable + index * 20;
    const flags = rebuilt[node + 4];
    if (!(flags & 2)) fileIds.push(rebuiltView.getUint16(node));
  }
  assert.deepEqual(fileIds, Array.from({ length: nested.length }, (_, index) => index));
});

test("DARC and RARC reject truncated tables and out-of-range table references", () => {
  const darc = extraArchiveById("darc").write(nested);
  const darcCount = darc.slice();
  new DataView(darcCount.buffer).setUint32(0x1c + 8, 0xffff_ffff, true);
  assert.throws(() => extraArchiveById("darc").read(darcCount), /node table is truncated/i);

  const rarc = extraArchiveById("rarc").write(nested);
  const rarcDirectoryCount = rarc.slice();
  new DataView(rarcDirectoryCount.buffer).setUint32(0x20, 0xffff_ffff, false);
  assert.throws(() => extraArchiveById("rarc").read(rarcDirectoryCount), /points outside the archive/i);
  const rarcNodePointer = rarc.slice();
  const rarcInfo = new DataView(rarcNodePointer.buffer).getUint32(8);
  const directoryTable = rarcInfo + new DataView(rarcNodePointer.buffer).getUint32(rarcInfo + 4);
  new DataView(rarcNodePointer.buffer).setUint32(directoryTable + 12, 0xffff_ffff, false);
  assert.throws(() => extraArchiveById("rarc").read(rarcNodePointer), /outside the node table/i);
});

test("LZS archive detection reads bounded fixed records and reports read-only behavior", () => {
  const payload = bytes(1, 2, 3, 4);
  const file = new Uint8Array(68);
  const view = new DataView(file.buffer);
  view.setUint32(4, 64, false);
  view.setUint32(8, payload.length, false);
  view.setUint32(12, 0, false);
  file.set(text("inside.bin"), 16);
  file.set(payload, 64);
  const format = extraArchiveById("lzs-archive");
  assert.equal(detectExtraArchive(file, "sample.lzs")?.id, "lzs-archive");
  assert.deepEqual(format.read(file).entries, [{ name: "inside.bin", data: payload }]);
  assert.equal(format.write, undefined);
  const model = readSwitchArchive(file, "sample.lzs");
  assert.throws(() => rebuildSwitchArchive(model), /read-only/i);
  const malformed = file.slice();
  new DataView(malformed.buffer).setUint32(8, malformed.length, false);
  assert.throws(() => format.read(malformed), /outside the archive data/i);
});

test("LZS archive detection does not take over `.lzs` LZSS-compressed files", () => {
  const payload = text("a compression-only .lzs file");
  const compressed = lzssCompress(payload);
  assert.equal(detectExtraArchive(compressed, "encoded.lzs"), null);
  const opened = readSwitchArchive(compressed, "encoded.lzs");
  assert.equal(opened.format, "Compressed file");
  assert.deepEqual(opened.entries[0].data, payload);
});

test("BNR opens its nested U8 entries without rewriting IMD5 payloads", () => {
  const content = encodeU8Archive([
    { name: "banner/banner.bin", data: bytes(5, 4, 3) },
    { name: "sound/keep.bns", data: bytes(9, 8) },
  ]);
  const bnr = new Uint8Array(0x600 + content.length);
  bnr.set(text("IMET"), 64);
  bnr.set(content, 0x600);
  const format = extraArchiveById("bnr");
  assert.equal(detectExtraArchive(bnr, "opening.bnr")?.id, "bnr");
  const parsed = format.read(bnr);
  assert.deepEqual(parsed.entries.map((entry) => entry.name), ["banner/banner.bin", "sound/keep.bns"]);
  assert.deepEqual(parsed.entries.map((entry) => entry.data), [bytes(5, 4, 3), bytes(9, 8)]);
  assert.equal(format.write, undefined);
  assert.throws(() => rebuildSwitchArchive(readSwitchArchive(bnr, "opening.bnr")), /read-only/i);
  assert.throws(() => format.read(bnr.subarray(0, bnr.length - 1)), /U8|truncated/i);
});

test("MKAGPDX PAC reads names and data relative to its aligned data block", () => {
  const file = new Uint8Array(97);
  const view = new DataView(file.buffer);
  file.set(text("pack"), 0);
  view.setUint32(4, 2, true);
  view.setUint32(8, 8, true); // String pool follows the first 8 data bytes.
  view.setUint32(12, 32, true);
  view.setUint32(20 + 4, 0, true);
  view.setUint32(20 + 8, 0, true);
  view.setUint32(20 + 12, 3, true);
  view.setUint32(36 + 4, 10, true);
  view.setUint32(36 + 8, 3, true);
  view.setUint32(36 + 12, 3, true);
  file.set(bytes(1, 2, 3, 4, 5, 6), 64);
  file.set(text("first.bin\0dir/second.bin\0"), 72);
  const format = extraArchiveById("pac-mkagpdx");
  assert.equal(detectExtraArchive(file, "sample.pac")?.id, "pac-mkagpdx");
  const parsed = format.read(file);
  assert.deepEqual(parsed.entries.map((entry) => entry.name), ["first.bin", "dir/second.bin"]);
  assert.deepEqual(parsed.entries.map((entry) => entry.data), [bytes(1, 2, 3), bytes(4, 5, 6)]);
  assert.equal(format.write, undefined);
  assert.throws(() => rebuildSwitchArchive(readSwitchArchive(file, "sample.pac")), /read-only/i);
  const malformed = file.slice();
  new DataView(malformed.buffer).setUint32(28, 0xffff_ffff, true);
  assert.throws(() => format.read(malformed), /outside the archive data/i);
});

test("Platinum PKZ reads uncompressed records and validates name/data extents", () => {
  const file = new Uint8Array(76);
  const view = new DataView(file.buffer);
  file.set(text("pkz"), 0);
  view.setBigUint64(8, BigInt(file.length), false);
  view.setUint32(16, 1, false);
  view.setUint32(20, 32, false);
  view.setBigUint64(24, 9n, false);
  view.setBigUint64(32, 0n, false);
  view.setBigUint64(40, 3n, false);
  view.setBigUint64(48, 73n, false);
  view.setBigUint64(56, 3n, false);
  file.set(text("a.bin\0\0\0\0"), 64);
  file.set(bytes(7, 8, 9), 73);
  const format = extraArchiveById("pkz");
  assert.equal(detectExtraArchive(file, "content.pkz")?.id, "pkz");
  assert.deepEqual(format.read(file).entries, [{ name: "a.bin", data: bytes(7, 8, 9) }]);
  assert.equal(format.write, undefined);
  assert.throws(() => rebuildSwitchArchive(readSwitchArchive(file, "content.pkz")), /read-only/i);
  const malformed = file.slice();
  new DataView(malformed.buffer).setBigUint64(48, 0xffff_ffffn, false);
  assert.throws(() => format.read(malformed), /outside the archive data/i);
});
