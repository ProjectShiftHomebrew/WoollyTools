import assert from "node:assert/strict";
import test from "node:test";
import { encodeSarc, wrapYaz0Literals } from "./miyamoto-core.js";
import { sarcNameHash, validateSwitchConsoleSafety } from "./switch-console-validator.js";

function sarcHash(name) {
  let hash = 0;
  for (const byte of new TextEncoder().encode(name)) hash = (Math.imul(hash, 0x65) + byte) >>> 0;
  return hash;
}

test("SARC name hashes use the complete UTF-8 archive path", () => {
  assert.equal(sarcNameHash("content/Stage/MainStage.byml"), 0x272f30cc);
});

test("SARC console-safety validation accepts sorted, aligned archives and Yaz0 wrappers", () => {
  const bytes = encodeSarc([
    { name: "content/z.bin", data: Uint8Array.of(1, 2, 3) },
    { name: "content/texture.bntx", data: Uint8Array.of(0x42, 0x4e, 0x54, 0x58), alignment: 0x2000 },
  ]);
  const result = validateSwitchConsoleSafety(bytes, "archive.sarc");
  assert.equal(result.safe, true);
  assert.equal(result.entryCount, 2);
  assert.equal(result.checks.length, 4);
  const wrapped = validateSwitchConsoleSafety(wrapYaz0Literals(bytes), "archive.szs");
  assert.equal(wrapped.format, "SZS / Yaz0-wrapped SARC");
  assert.equal(wrapped.safe, true);
});

test("SARC console-safety validation rejects incorrect hashes, ordering, and asset alignment", () => {
  const bytes = encodeSarc([
    { name: "a.bin", data: Uint8Array.of(1) },
    { name: "b.bin", data: Uint8Array.of(2) },
  ]);
  const badHash = bytes.slice();
  new DataView(badHash.buffer).setUint32(0x20, sarcHash("a.bin") + 1, false);
  assert.throws(() => validateSwitchConsoleSafety(badHash), /incorrect SFAT hash/i);

  const badOrder = bytes.slice();
  const first = badOrder.slice(0x20, 0x30);
  badOrder.copyWithin(0x20, 0x30, 0x40);
  badOrder.set(first, 0x30);
  assert.throws(() => validateSwitchConsoleSafety(badOrder), /not sorted/i);

  const underAligned = encodeSarc([
    { name: "texture.bntx", data: Uint8Array.of(0x42, 0x4e, 0x54, 0x58) },
  ]);
  assert.throws(() => validateSwitchConsoleSafety(underAligned), /required 0x2000 boundary/i);
});

test("SARC console-safety validation refuses unsupported and malformed files", () => {
  assert.throws(() => validateSwitchConsoleSafety(Uint8Array.of(1, 2, 3)), /only SARC/i);
  const badSize = encodeSarc([{ name: "empty.bin", data: new Uint8Array() }]);
  new DataView(badSize.buffer).setUint32(8, badSize.length + 1, false);
  assert.throws(() => validateSwitchConsoleSafety(badSize), /file-size header/i);
});

test("SARC validation rejects filenames that point outside the name table", () => {
  const bytes = encodeSarc([{ name: "safe.bin", data: Uint8Array.of(1) }]);
  const view = new DataView(bytes.buffer);
  const count = view.getUint16(0x1a, false);
  const sfntStart = 0x20 + count * 16;
  const dataOffset = view.getUint32(12, false);
  const invalidNameOffset = Math.ceil((dataOffset - (sfntStart + 8)) / 4);
  view.setUint32(0x24, 0x01000000 | invalidNameOffset, false);
  assert.throws(() => validateSwitchConsoleSafety(bytes), /outside the SFNT string table/i);
});
