import assert from "node:assert/strict";
import test from "node:test";

import { extractFseq, formatFseqHex, parseFseqHex, replaceFseqData } from "./bfseq.js";

function makeFseq(bigEndian = false) {
  const bytes = new Uint8Array(44);
  bytes.set(new TextEncoder().encode("FSEQ"), 0);
  bytes[4] = bigEndian ? 0xfe : 0xff;
  bytes[5] = bigEndian ? 0xff : 0xfe;
  const view = new DataView(bytes.buffer);
  view.setUint16(6, 1, !bigEndian);
  view.setUint32(12, bytes.length, !bigEndian);
  bytes.set(new TextEncoder().encode("DATA"), 32);
  view.setUint32(36, 12, !bigEndian);
  bytes.set([0x10, 0x22, 0x30, 0x44], 40);
  return bytes;
}

test("FSEQ hex editing parses exact byte pairs and formats stable rows", () => {
  assert.deepEqual([...parseFseqHex("0x10 22\n30,44")], [0x10, 0x22, 0x30, 0x44]);
  assert.equal(formatFseqHex(Uint8Array.from([0x10, 0x22, 0x30, 0x44]), 2), "10 22\n30 44");
  assert.throws(() => parseFseqHex("10 2"), /two hexadecimal digits/i);
  assert.throws(() => parseFseqHex(""), /at least one/i);
});

test("FSEQ DATA replacement is same-size, endian-safe, and preserves the container", () => {
  for (const bigEndian of [false, true]) {
    const source = makeFseq(bigEndian);
    const edited = replaceFseqData(source, Uint8Array.from([0xaa, 0xbb, 0xcc, 0xdd]));
    assert.deepEqual([...source.subarray(40)], [0x10, 0x22, 0x30, 0x44]);
    assert.deepEqual([...edited.subarray(40)], [0xaa, 0xbb, 0xcc, 0xdd]);
    assert.deepEqual([...edited.subarray(0, 40)], [...source.subarray(0, 40)]);
    assert.equal(extractFseq(edited).metadata.byteOrder, bigEndian ? "big-endian" : "little-endian");
    assert.throws(() => replaceFseqData(source, new Uint8Array(3)), /must stay 4 bytes/i);
  }
});
