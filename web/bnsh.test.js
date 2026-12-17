import assert from "node:assert/strict";
import test from "node:test";
import { readBnsh } from "./bnsh.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

const ascii = (bytes, offset, value) => bytes.set(new TextEncoder().encode(value), offset);

function makeBnsh({ format = 0, compression = 0 } = {}) {
  const bytes = new Uint8Array(0x500);
  const view = new DataView(bytes.buffer);
  ascii(bytes, 0, "BNSH");
  view.setUint32(8, 0x01020304, true);
  view.setUint16(12, 0xfeff, true);
  bytes[14] = 16;
  bytes[15] = 2;
  view.setUint32(16, 0x420, true);
  view.setUint32(20, 0x440, true);
  view.setUint32(24, 0x84, true);
  view.setUint32(28, bytes.length, true);
  ascii(bytes, 0x60, "grsc");
  view.setUint32(0x64, 0x84, true);
  view.setBigUint64(0x68, BigInt(bytes.length - 0x84), true);
  view.setUint32(0x7c, 1, true);
  view.setUint32(0x80, 0x90, true);

  const filename = new TextEncoder().encode("sample.bnsh");
  view.setUint32(0x420, filename.length, true);
  bytes.set(filename, 0x424);

  const variation = 0x90;
  const program = 0xd0;
  view.setBigInt64(variation + 16, BigInt(program), true);
  bytes[program] = 1;
  bytes[program + 1] = format;
  view.setUint32(program + 4, compression, true);
  view.setBigInt64(program + 8, 0x150n, true);
  view.setBigUint64(program + 120, 0x200n, true);

  const stage = 0x150;
  if (compression === 1) {
    view.setUint32(stage, 6, true);
    view.setUint32(stage + 4, 12, true);
    view.setBigUint64(stage + 8, 0x180n, true);
    bytes.fill(0xcc, 0x180, 0x186);
  } else if (format === 3) {
    view.setUint16(stage, 2, true);
    view.setBigUint64(stage + 8, 0x180n, true);
    view.setBigUint64(stage + 16, 0x188n, true);
    view.setUint32(0x180, 4, true);
    view.setUint32(0x184, 5, true);
    view.setBigUint64(0x188, 0x1a0n, true);
    view.setBigUint64(0x190, 0x1b0n, true);
    bytes.fill(0x41, 0x1a0, 0x1a4);
    bytes.fill(0x42, 0x1b0, 0x1b5);
  } else {
    view.setBigUint64(stage + 8, 0x180n, true);
    view.setBigUint64(stage + 16, 0x190n, true);
    view.setUint32(stage + 24, 4, true);
    view.setUint32(stage + 28, 3, true);
    bytes.fill(0xaa, 0x180, 0x184);
    bytes.fill(0xbb, 0x190, 0x193);
  }

  view.setBigUint64(0x200, 0x230n, true);
  const reflection = 0x230;
  view.setBigUint64(reflection + 0x10, 0x280n, true);
  view.setBigUint64(reflection + 0x18, 0x2c0n, true);
  view.setInt32(reflection + 0x30, 1, true);
  view.setUint32(reflection + 0x38, 0x300, true);
  view.setInt32(reflection + 0x48, 2, true);
  view.setInt32(0x300, 3, true);
  view.setInt32(0x304, 0, true);

  const writeDictionary = (offset, stringOffset, name) => {
    view.setInt32(offset + 4, 1, true);
    const node = offset + 24;
    view.setBigUint64(node + 8, BigInt(stringOffset), true);
    const encoded = new TextEncoder().encode(name);
    view.setUint16(stringOffset, encoded.length, true);
    bytes.set(encoded, stringOffset + 2);
  };
  writeDictionary(0x280, 0x350, "DiffuseSampler");
  writeDictionary(0x2c0, 0x380, "GlobalParams");
  return bytes;
}

test("BNSH reads variation programs, vertex blobs, samplers and uniform blocks", async () => {
  const bytes = makeBnsh();
  const parsed = readBnsh(bytes);
  assert.equal(parsed.metadata.version, "1.2.3.4");
  assert.equal(parsed.metadata.filename, "sample.bnsh");
  assert.equal(parsed.metadata.variationCount, 1);
  assert.match(parsed.metadata.note, /editing\/recompilation is unsupported/i);
  assert.match(parsed.metadata.note, /not disassembled/i);
  assert.match(parsed.metadata.note, /real-file compatibility is not verified/i);
  const program = parsed.metadata.variations[0].programs[0];
  assert.equal(program.stages[0].name, "vertex");
  assert.deepEqual(program.stages[0].blobs.map((blob) => blob.size), [3, 4]);
  assert.deepEqual(program.reflection.vertex.samplers, [{ name: "DiffuseSampler", slot: 3 }]);
  assert.deepEqual(program.reflection.vertex.uniformBlocks, [{ name: "GlobalParams", slot: 0 }]);
  assert.deepEqual([...parsed.entries[0].data], [0xaa, 0xaa, 0xaa]);

  const inspected = await inspectSwitchFile(bytes, "sample.bnsh");
  assert.equal(inspected.format, "BNSH shader archive");
  assert.equal(inspected.metadata.variations[0].programs[0].reflection.vertex.samplers[0].name, "DiffuseSampler");
  assert.equal(inspected.entries.length, 2);
  assert.match(inspected.metadata.note, /recompilation is unsupported/i);
});

test("BNSH exports all source-text blobs from a variation", () => {
  const parsed = readBnsh(makeBnsh({ format: 3 }));
  const stage = parsed.metadata.variations[0].programs[0].stages[0];
  assert.equal(stage.type, "source");
  assert.equal(stage.codeCount, 2);
  assert.deepEqual(stage.blobs.map((blob) => blob.size), [4, 5]);
  assert.deepEqual(parsed.entries.map((entry) => entry.name.split(".").at(-1)), ["glsl", "glsl"]);
  assert.deepEqual([...parsed.entries[1].data], [0x42, 0x42, 0x42, 0x42, 0x42]);
});

test("BNSH keeps compressed shader stages exportable with their expanded size", () => {
  const parsed = readBnsh(makeBnsh({ compression: 1 }));
  const program = parsed.metadata.variations[0].programs[0];
  assert.equal(program.compression, "zlib");
  assert.equal(program.stages[0].type, "compressed");
  assert.equal(program.stages[0].blobs[0].decompressedSize, 12);
  assert.equal(parsed.entries[0].name.endsWith(".zlib.bin"), true);
  assert.deepEqual([...parsed.entries[0].data], new Array(6).fill(0xcc));
});

test("BNSH rejects malformed headers and unsafe variation tables", () => {
  assert.throws(() => readBnsh(new TextEncoder().encode("BNSH")), /complete Switch BNSH/i);
  const malformed = makeBnsh();
  new DataView(malformed.buffer).setUint32(0x80, malformed.length - 8, true);
  assert.throws(() => readBnsh(malformed), /variation table range/i);
});
