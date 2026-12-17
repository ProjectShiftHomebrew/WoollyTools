import assert from "node:assert/strict";
import test from "node:test";
import { applyBpsPatch, applyVcdiffPatch, createBpsPatch, createVcdiffPatch, crc32 } from "./binary-patch.js";

function fixture() {
  const source = new Uint8Array(32768);
  for (let i = 0; i < source.length; i += 1) source[i] = (i * 17 + (i >> 4)) & 255;
  const target = new Uint8Array(35000);
  target.set(source.subarray(0, 7000));
  target.set(new TextEncoder().encode("edited payload and inserted bytes"), 7000);
  target.set(source.subarray(9000, 30000), 7034);
  target.set(source.subarray(30000), 28034);
  return { source, target };
}

test("CRC32 returns the standard IEEE checksum", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("BPS create/apply supports insertions, source copies, metadata and CRC guards", () => {
  const { source, target } = fixture();
  const patch = createBpsPatch(source, target, "round-trip fixture");
  const result = applyBpsPatch(source, patch);
  assert.equal(result.metadata, "round-trip fixture");
  assert.deepEqual(result.bytes, target);
  assert.throws(() => applyBpsPatch(source.subarray(1), patch), /different source/);
  const damaged = patch.slice(); damaged[damaged.length - 5] ^= 0x40;
  assert.throws(() => applyBpsPatch(source, damaged), /checksum/);
});

test("VCDIFF create/apply supports source copies and verifies window checksums", () => {
  const { source, target } = fixture();
  const patch = createVcdiffPatch(source, target);
  assert.deepEqual(applyVcdiffPatch(source, patch).bytes, target);
  assert.throws(() => applyVcdiffPatch(source.subarray(2), patch), /outside the source|checksum/);
});
