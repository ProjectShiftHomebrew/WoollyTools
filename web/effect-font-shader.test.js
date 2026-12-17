import assert from "node:assert/strict";
import test from "node:test";

import {
  decodeBfttf,
  inspectNvnShader,
  inspectSwitchBfsha,
  readEff,
  readEfct,
  readNushdb,
  readSharc,
  readSharcfb,
  writeEfctEdits,
} from "./effect-font-shader.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

const encoder = new TextEncoder();
const putText = (bytes, offset, value) => bytes.set(encoder.encode(value), offset);
const signature = (bytes, offset, value) => putText(bytes, offset, value);

function makeEfct(magic = "EFCF") {
  const littleEndian = magic === "EFCC";
  const bytes = new Uint8Array(42);
  const view = new DataView(bytes.buffer);
  signature(bytes, 0, magic);
  view.setUint32(4, 7, littleEndian);
  view.setUint16(8, 1, littleEndian);
  view.setUint16(10, 1, littleEndian);
  view.setUint16(12, 3, littleEndian);
  view.setUint16(14, 0x1234, littleEndian);
  view.setUint32(16, 120, littleEndian);
  view.setInt32(20, 1, littleEndian);
  view.setInt32(24, 1, littleEndian);
  view.setInt32(28, 9, littleEndian);
  putText(bytes, 32, "p\0");
  bytes[34] = 0xa5;
  bytes[35] = 0x5a;
  return bytes;
}

function makeEff() {
  const bytes = new Uint8Array(28);
  signature(bytes, 0, "EFFN");
  signature(bytes, 16, "VFXB");
  bytes.fill(0x77, 20);
  return bytes;
}

function makeBfttf() {
  const key = 2785117442;
  const bytes = new Uint8Array(20);
  new DataView(bytes.buffer).setUint32(0, 0x1a879bd9, true);
  new DataView(bytes.buffer).setUint32(4, (12 ^ key) >>> 0, false);
  const plain = Uint8Array.of(0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  for (let offset = 0; offset < plain.length; offset += 4) {
    const word = new DataView(plain.buffer).getUint32(offset, false);
    new DataView(bytes.buffer).setUint32(8 + offset, (word ^ key) >>> 0, false);
  }
  return bytes;
}

function makeNushdb() {
  const bytes = new Uint8Array(144);
  const view = new DataView(bytes.buffer);
  signature(bytes, 0, "HBSS");
  signature(bytes, 16, "RDHS");
  view.setUint16(20, 2, true);
  view.setUint16(22, 1, true);
  view.setBigUint64(24, 16n, true);
  view.setBigUint64(32, 1n, true);
  view.setBigInt64(40, 80n, true);
  putText(bytes, 120, "main\0");
  view.setUint32(52, 0, true);
  view.setBigInt64(56, 80n, true);
  view.setBigUint64(64, 4n, true);
  bytes.set([1, 2, 3, 4], 136);
  return bytes;
}

function makeSharc() {
  const bytes = new Uint8Array(128);
  const view = new DataView(bytes.buffer);
  signature(bytes, 0, "AAHS");
  view.setUint32(4, 13, true);
  view.setUint32(8, bytes.length, true);
  view.setUint32(16, 4, true);
  putText(bytes, 20, "demo");
  const fields = 24;
  const programOffset = fields + 8;
  const programSize = 8 + 22 + 4;
  const sourceOffset = programOffset + programSize;
  view.setUint32(fields, sourceOffset - fields, true);
  view.setUint32(fields + 4, 1, true);
  view.setUint32(programOffset, programSize, true);
  view.setUint32(programOffset + 4, 4, true);
  putText(bytes, programOffset + 30, "prog");
  const sourceSectionSize = 8 + 16 + 4 + 3;
  view.setUint32(sourceOffset, sourceSectionSize, true);
  view.setUint32(sourceOffset + 4, 1, true);
  view.setUint32(sourceOffset + 8, 23, true);
  view.setUint32(sourceOffset + 12, 4, true);
  view.setUint32(sourceOffset + 16, 3, true);
  putText(bytes, sourceOffset + 24, "src1");
  putText(bytes, sourceOffset + 28, "abc");
  const result = bytes.slice(0, sourceOffset + sourceSectionSize);
  new DataView(result.buffer).setUint32(8, result.length, true);
  return result;
}

function makeSharcfb() {
  const bytes = new Uint8Array(96);
  const view = new DataView(bytes.buffer);
  signature(bytes, 0, "BAHS");
  view.setUint32(4, 1, false);
  view.setUint32(8, bytes.length, false);
  view.setUint32(12, 0, false);
  view.setUint32(20, 4, true);
  putText(bytes, 24, "demo");
  const binaryStart = 28;
  const binarySectionSize = 8 + 20;
  view.setUint32(binaryStart, binarySectionSize, true);
  view.setUint32(binaryStart + 4, 1, true);
  view.setUint32(binaryStart + 8, 20, true);
  view.setUint32(binaryStart + 12, 0, true);
  view.setUint32(binaryStart + 16, 16, true);
  view.setUint32(binaryStart + 20, 4, true);
  bytes.set([9, 8, 7, 6], binaryStart + 24);
  const programs = binaryStart + binarySectionSize;
  view.setUint32(programs, 8 + 20, true);
  view.setUint32(programs + 4, 1, true);
  view.setUint32(programs + 8, 20, true);
  view.setUint32(programs + 12, 4, true);
  view.setUint32(programs + 16, 1, false);
  view.setUint32(programs + 20, 0, true);
  putText(bytes, programs + 24, "prog");
  return bytes;
}

function makeBffntVariant(magic) {
  const bytes = new Uint8Array(164);
  const view = new DataView(bytes.buffer);
  putText(bytes, 0, magic);
  view.setUint16(4, 0xfffe, false);
  const legacyWii = magic === "RFNT";
  if (legacyWii) {
    view.setUint16(6, 1, true);
    view.setUint32(8, bytes.length, true);
    view.setUint16(12, 32, true);
    view.setUint16(14, 2, true);
  } else {
    view.setUint16(6, 32, true);
    view.setUint32(8, 0x04000000, true);
    view.setUint32(12, bytes.length, true);
    view.setUint16(16, 2, true);
  }
  putText(bytes, 32, "FINF");
  view.setUint32(36, 32, true);
  view.setUint8(41, 8);
  view.setUint32(52, 72, true);
  putText(bytes, 64, "TGLP");
  view.setUint32(68, 36, true);
  view.setUint8(72, 1);
  view.setUint8(73, 1);
  view.setUint8(74, 1);
  view.setUint32(76, 4, true);
  view.setUint16(84, 1, true);
  view.setUint16(86, 1, true);
  view.setUint16(88, 2, true);
  view.setUint16(90, 2, true);
  view.setUint32(92, 160, true);
  bytes.set([0, 64, 128, 255], 160);
  return bytes;
}

test("EFCF and EFCC expose individual metadata and edit rows without altering unknown bytes", async () => {
  for (const magic of ["EFCF", "EFCC"]) {
    const source = makeEfct(magic);
    const parsed = readEfct(source);
    assert.equal(parsed.magic, magic);
    assert.equal(parsed.displayEntries[0].ptclName, "p");
    const edited = writeEfctEdits(source, parsed, [{
      activeTime: 300,
      ptclStringSlot: 0,
      stringBankSlot: -1,
      slotSpecificPtclData: 12,
    }]);
    const reopened = readEfct(edited);
    assert.equal(reopened.entries[0].activeTime, 300);
    assert.equal(reopened.entries[0].stringBankSlot, -1);
    assert.equal(reopened.entries[0].slotSpecificPtclData, 12);
    assert.deepEqual(edited.slice(32), source.slice(32));
    const inspected = await inspectSwitchFile(source, "table.efc");
    assert.equal(inspected.format, "EFCF effect table");
    assert.equal(inspected.familyEditor.kind, "efct");
    assert.deepEqual(inspected.familyEditor.value, parsed.entries.map((entry) => ({
      activeTime: entry.activeTime,
      ptclStringSlot: entry.ptclStringSlot,
      stringBankSlot: entry.stringBankSlot,
      slotSpecificPtclData: entry.slotSpecificPtclData,
    })));
    assert.throws(() => writeEfctEdits(source, parsed, []), /every original row/i);
    const differentSource = makeEfct(magic === "EFCF" ? "EFCC" : "EFCF");
    assert.throws(() => writeEfctEdits(differentSource, parsed, [{
      activeTime: 1, ptclStringSlot: 0, stringBankSlot: 0, slotSpecificPtclData: 0,
    }]), /metadata does not match/i);
  }
});

test("EFCF rejects truncated tables and malformed strings", () => {
  const truncated = makeEfct();
  new DataView(truncated.buffer).setUint16(8, 8, false);
  assert.throws(() => readEfct(truncated), /entry table range/i);
  const badString = makeEfct();
  badString.fill(0x70, 33);
  assert.throws(() => readEfct(badString), /Unterminated EFCF string/i);
});

test("EFFN exposes its aligned VFXB child as unchanged bytes", async () => {
  const parsed = readEff(makeEff());
  assert.equal(parsed.headerBytes, 16);
  assert.deepEqual([...parsed.payload], [...makeEff().slice(16)]);
  const inspected = await inspectSwitchFile(makeEff(), "effect.eff");
  assert.equal(inspected.format, "EFF Namco effect");
  assert.deepEqual(inspected.entries[0].data, parsed.payload);
  assert.throws(() => readEff(new TextEncoder().encode("EFFNxxxx")), /no aligned VFXB/i);
});

test("BFTTF decrypts recognized OpenType data and rejects bad sizes", async () => {
  const source = makeBfttf();
  const parsed = decodeBfttf(source);
  assert.equal(parsed.fontKind, "TrueType");
  assert.equal(parsed.declaredSize, 12);
  assert.deepEqual([...parsed.font.slice(0, 4)], [0, 1, 0, 0]);
  const inspected = await inspectSwitchFile(source, "test.bfttf");
  assert.equal(inspected.format, "BFTTF encrypted font");
  assert.deepEqual(inspected.entries[0].data, parsed.font);
  const malformed = source.slice();
  new DataView(malformed.buffer).setUint32(4, 0, false);
  assert.throws(() => decodeBfttf(malformed), /invalid or truncated/i);
});

test("BFFNT, BCFNT, and BRFNT are individually classified", async () => {
  for (const [magic, expected, extension] of [
    ["FFNT", "BFFNT font", "bffnt"],
    ["CFNT", "BCFNT font", "bcfnt"],
    ["RFNT", "BRFNT font", "brfnt"],
  ]) {
    const inspected = await inspectSwitchFile(makeBffntVariant(magic), `font.${extension}`);
    assert.ok(inspected.format.startsWith(expected), `${magic} should classify as ${expected}`);
  }
});

test("NUSHDB exports bounded native program payloads and rejects invalid pointers", async () => {
  const source = makeNushdb();
  const parsed = readNushdb(source);
  assert.equal(parsed.metadata.version, "2.1");
  assert.equal(parsed.metadata.programs[0].stage, "vertex");
  assert.deepEqual([...parsed.entries[0].data], [1, 2, 3, 4]);
  assert.equal((await inspectSwitchFile(source, "sample.nushdb")).format, "NUSHDB shader database");
  const malformed = source.slice();
  new DataView(malformed.buffer).setBigInt64(56, 0x1000n, true);
  assert.throws(() => readNushdb(malformed), /payload points outside/i);
});

test("SHARC reads source and program directory records while preserving raw source bytes", async () => {
  const source = makeSharc();
  const parsed = readSharc(source);
  assert.equal(parsed.metadata.name, "demo");
  assert.deepEqual(parsed.metadata.programs.map(({ name }) => name), ["prog"]);
  assert.deepEqual(parsed.entries.map(({ name }) => name), ["src1.shift-jis.bin"]);
  assert.deepEqual([...parsed.entries[0].data], [97, 98, 99]);
  assert.equal((await inspectSwitchFile(source, "sample.sharc")).format, "SHARC shader source archive");
  const malformed = source.slice();
  new DataView(malformed.buffer).setUint32(32, 0xffffffff, true);
  assert.throws(() => readSharc(malformed), /program 0 section is invalid/i);
});

test("SHARCFB distinguishes Wii U and NX archives and exports native binary blocks", async () => {
  const source = makeSharcfb();
  const parsed = readSharcfb(source);
  assert.equal(parsed.metadata.platform, "Wii U");
  assert.equal(parsed.metadata.programs[0].name, "prog");
  assert.deepEqual([...parsed.entries[0].data], [9, 8, 7, 6]);
  assert.equal((await inspectSwitchFile(source, "sample.sharcfb")).format, "SHARCFB shader archive");

  const nx = new Uint8Array(24);
  signature(nx, 0, "BAHS");
  new DataView(nx.buffer).setUint32(12, 0, false);
  new DataView(nx.buffer).setUint32(20, 4096, true);
  assert.equal(readSharcfb(nx).metadata.platform, "Nintendo Switch");
  const malformed = source.slice();
  new DataView(malformed.buffer).setUint32(32, 0xffffffff, true);
  assert.throws(() => readSharcfb(malformed), /binary section bounds/i);
});

test("NVNSH and Switch BFSHA are individually identified without fake GPU previews", async () => {
  const nvn = new Uint8Array(12);
  signature(nvn, 0, "NVNsh");
  assert.equal(inspectNvnShader(nvn).metadata.signature, "NVNsh");
  assert.equal((await inspectSwitchFile(nvn, "shader.nvnbin")).format, "NVNSH shader binary");
  assert.throws(() => inspectNvnShader(new Uint8Array(5)), /not an NVNsh/i);

  const bfs = new Uint8Array(32);
  signature(bfs, 0, "FSHA");
  new DataView(bfs.buffer).setUint32(4, 0x20202020, true);
  assert.equal(inspectSwitchBfsha(bfs).metadata.platform, "Nintendo Switch");
  assert.equal((await inspectSwitchFile(bfs, "shader.bfsha")).format, "BFSHA shader archive");
  const malformed = bfs.slice();
  new DataView(malformed.buffer).setUint32(4, 0, true);
  assert.throws(() => inspectSwitchBfsha(malformed), /not a Switch BFSHA/i);
});

