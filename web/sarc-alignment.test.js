import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import initWasm, { pack_sarc } from "./pkg/woollytools_wasm.js";
import { encodeSarc } from "./miyamoto-core.js";
import { extractSarcFile } from "./wiiu.js";
import { readSwitchArchive, rebuildSwitchArchive, setSwitchArchiveSarcRuntime } from "./switch-toolbox-workbench.js";

await initWasm({ module_or_path: readFileSync(new URL("./pkg/woollytools_wasm_bg.wasm", import.meta.url)) });

function sarcHash(name) {
  let value = 0;
  for (const byte of new TextEncoder().encode(name)) value = (Math.imul(value, 0x65) + byte) >>> 0;
  return value;
}

test("SARC builder sorts hashes and aligns data region and payloads to Nintendo boundaries", () => {
  const source = [
    { name: "z-last.bin", data: Uint8Array.from([9, 8, 7]) },
    { name: "romfs/Pack.bntx", data: Uint8Array.from([1, 2, 3, 4]), alignment: 0x2000 },
    { name: "romfs/UI.bflim", data: Uint8Array.from([5, 6]), alignment: 0x80 },
    { name: "a-first.msbt", data: Uint8Array.from([0xaa]), alignment: 0x10 },
  ];
  const bytes = encodeSarc(source);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sfat = 0x14;
  const count = view.getUint16(sfat + 6, false);
  const dataOffset = view.getUint32(0x0c, false);
  assert.equal(count, source.length);
  assert.equal(dataOffset % 0x2000, 0);
  let lastHash = -1;
  for (let index = 0; index < count; index += 1) {
    const node = sfat + 0x0c + index * 16;
    const hash = view.getUint32(node, false);
    const start = view.getUint32(node + 8, false);
    assert.ok(hash >= lastHash, "SFAT hashes must be sorted");
    lastHash = hash;
    const nameOffset = view.getUint32(node + 4, false) & 0x00ffffff;
    const nameStart = sfat + 0x0c + count * 16 + 8 + nameOffset * 4;
    let end = nameStart;
    while (bytes[end] !== 0) end += 1;
    const name = new TextDecoder().decode(bytes.subarray(nameStart, end));
    assert.equal(hash, sarcHash(name));
    const expected = source.find((entry) => entry.name === name);
    const alignment = expected.alignment || 4;
    assert.equal((dataOffset + start) % alignment, 0, `${name} payload alignment`);
  }
  const reopened = extractSarcFile(bytes);
  assert.equal(reopened.length, source.length);
  for (const entry of source) {
    const result = reopened.find((candidate) => candidate.name === entry.name);
    assert.ok(result, `missing ${entry.name}`);
    assert.deepEqual(result.data, entry.data);
  }
});

test("SARC builder rejects unsafe or non-power-of-two alignment values", () => {
  assert.throws(() => encodeSarc([{ name: "x.bin", data: new Uint8Array(), alignment: 3 }]), /invalid alignment/);
  assert.throws(() => encodeSarc([{ name: "../x.bin", data: new Uint8Array() }]), /relative/);
});

test("native Rust/WASM SARC writer rebuilds edits that reopen with aligned payloads", () => {
  const source = [
    { name: "folder/replacement.bntx", data: Uint8Array.of(1, 2), alignment: 0x2000 },
    { name: "folder/keep.bin", data: Uint8Array.of(3, 4, 5), alignment: 4 },
  ];
  const bytes = pack_sarc(source, 4);
  const reopened = extractSarcFile(bytes);
  assert.deepEqual(reopened.map((entry) => entry.name).sort(), source.map((entry) => entry.name).sort());
  assert.deepEqual(reopened.find((entry) => entry.name.endsWith("replacement.bntx")).data, source[0].data);

  setSwitchArchiveSarcRuntime((entries, alignment) => pack_sarc(entries, alignment));
  try {
    const model = readSwitchArchive(encodeSarc(source), "native.sarc");
    model.entries.find((entry) => entry.path === source[0].name).data = Uint8Array.of(9, 8, 7);
    const rebuilt = rebuildSwitchArchive(model).bytes;
    const edited = extractSarcFile(rebuilt);
    assert.deepEqual(edited.find((entry) => entry.name === source[0].name).data, Uint8Array.of(9, 8, 7));
    assert.deepEqual(edited.find((entry) => entry.name === source[1].name).data, source[1].data);
  } finally {
    setSwitchArchiveSarcRuntime(null);
  }
  assert.throws(() => pack_sarc([{ name: "folder/../unsafe.bin", data: new Uint8Array() }], 4), /safe relative paths/i);
});
