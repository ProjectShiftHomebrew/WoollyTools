import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { crc64, detectExtraArchive, EXTRA_ARCHIVE_FORMATS, extraArchiveById, setPkgHashNames } from "./switch-archives-extra.js";
import { nintendoLzCompress } from "./compression.js";
import { readSwitchArchive, rebuildSwitchArchive } from "./switch-toolbox-workbench.js";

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
