import test from "node:test";
import assert from "node:assert/strict";
import { extractSarcFile } from "./wiiu.js";

function makeSarc({
  name = "blyt/test.bflyt",
  payload = [0x46, 0x4c, 0x59, 0x54],
  littleEndian = true,
} = {}) {
  const encodedName = new TextEncoder().encode(`${name}\0`);
  const dataOffset = Math.ceil((56 + encodedName.length) / 0x20) * 0x20;
  const bytes = new Uint8Array(dataOffset + payload.length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("SARC"), 0);
  view.setUint16(4, 0x14, littleEndian);
  view.setUint16(6, 0xfeff, littleEndian);
  view.setUint32(8, bytes.length, littleEndian);
  view.setUint32(12, dataOffset, littleEndian);
  view.setUint16(16, 0x0100, littleEndian);
  bytes.set(new TextEncoder().encode("SFAT"), 20);
  view.setUint16(24, 0x0c, littleEndian);
  view.setUint16(26, 1, littleEndian);
  view.setUint32(28, 0x65, littleEndian);
  view.setUint32(32, 0, littleEndian);
  view.setUint32(36, 0x01000000, littleEndian);
  view.setUint32(40, 0, littleEndian);
  view.setUint32(44, payload.length, littleEndian);
  bytes.set(new TextEncoder().encode("SFNT"), 48);
  view.setUint16(52, 8, littleEndian);
  view.setUint32(56, 0, littleEndian);
  bytes.set(encodedName, 56);
  bytes.set(payload, dataOffset);
  return bytes;
}

test("extracts SARC entries when SFAT includes its hash multiplier", () => {
  const [entry] = extractSarcFile(makeSarc());
  assert.equal(entry.name, "blyt/test.bflyt");
  assert.deepEqual([...entry.data], [0x46, 0x4c, 0x59, 0x54]);
});

test("extracts big-endian Wii U SARC entries", () => {
  const [entry] = extractSarcFile(makeSarc({ littleEndian: false }));
  assert.equal(entry.name, "blyt/test.bflyt");
  assert.deepEqual([...entry.data], [0x46, 0x4c, 0x59, 0x54]);
});

test("rejects a malformed SFAT header size", () => {
  const bytes = makeSarc();
  new DataView(bytes.buffer).setUint16(24, 4, true);
  assert.throws(() => extractSarcFile(bytes), /invalid header size/i);
});
