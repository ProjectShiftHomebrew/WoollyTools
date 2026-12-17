import assert from "node:assert/strict";
import test from "node:test";
import {
  CODEC_DSP_ADPCM,
  CODEC_PCM16,
  buildStreamFile,
  buildWaveFile,
  decodeWav,
  encodeWav,
  nintendoAudioToWav,
  readNintendoAudio,
  signalToNoiseDb,
} from "./nintendo-audio.js";
import {
  extractBfsarAudio,
  extractBfsarSections,
  extractBfwarWaves,
  replaceBfsarAudioInPlace,
  replaceBfwarWaveInPlace,
} from "./bfsar.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

function makeWave(sampleCount, seed = 1) {
  const samples = Array.from({ length: sampleCount }, (_, index) =>
    Math.round(Math.sin((index + seed) * 0.17) * 9_000));
  return buildWaveFile([samples], {
    sampleRate: 32_000,
    kind: "FWAV",
    littleEndian: false,
    codec: CODEC_PCM16,
  });
}

function makeBfsar(payload, allocationBytes, bigEndian = true) {
  const little = !bigEndian;
  const headerEnd = 0x38;
  const strgOffset = 0x40;
  const strgSize = 0x20;
  const infoOffset = 0x60;
  const infoSize = 0x60;
  const fileOffset = 0xc0;
  const poolOffset = fileOffset + 8;
  const fileSize = poolOffset + allocationBytes;
  const bytes = new Uint8Array(fileSize);
  const view = new DataView(bytes.buffer);
  const text = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
  text(0, "FSAR");
  view.setUint16(4, 0xfeff, little);
  view.setUint16(6, headerEnd, little);
  view.setUint32(8, 0x01000000, little);
  view.setUint32(12, fileSize, little);
  view.setUint16(16, 3, little);
  for (const [index, id, offset, size] of [
    [0, 0x2000, strgOffset, strgSize],
    [1, 0x2001, infoOffset, infoSize],
    [2, 0x2002, fileOffset, 8 + allocationBytes],
  ]) {
    const entry = 20 + index * 12;
    view.setUint16(entry, id, little);
    view.setUint32(entry + 4, offset, little);
    view.setUint32(entry + 8, size, little);
  }
  text(strgOffset, "STRG");
  view.setUint32(strgOffset + 4, strgSize, little);
  view.setInt32(strgOffset + 0x0c, -1, little);
  view.setInt32(strgOffset + 0x14, -1, little);

  text(infoOffset, "INFO");
  view.setUint32(infoOffset + 4, infoSize, little);
  const infoBody = infoOffset + 8;
  for (let index = 0; index < 7; index += 1) {
    view.setInt32(infoBody + index * 8 + 4, index === 6 ? 0x38 : -1, little);
  }
  const fileTable = infoBody + 0x38;
  view.setUint32(fileTable, 1, little);
  view.setInt32(fileTable + 8, 12, little);
  const record = fileTable + 12;
  view.setUint16(record, 0x220c, little);
  view.setInt32(record + 4, 8, little);
  const internal = record + 8;
  view.setUint32(internal + 4, 0, little);
  view.setUint32(internal + 8, allocationBytes, little);

  text(fileOffset, "FILE");
  view.setUint32(fileOffset + 4, 8 + allocationBytes, little);
  bytes.set(payload, poolOffset);
  return bytes;
}

function makeBfwar(payload, allocationBytes, bigEndian = true) {
  const little = !bigEndian;
  const infoOffset = 0x40;
  const infoSize = 0x18;
  const fileOffset = 0x60;
  const fileSize = 8 + allocationBytes;
  const bytes = new Uint8Array(fileOffset + fileSize);
  const view = new DataView(bytes.buffer);
  const text = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
  text(0, "FWAR");
  view.setUint16(4, 0xfeff, little);
  view.setUint16(6, 0x38, little);
  view.setUint32(8, 0x01000000, little);
  view.setUint32(12, bytes.length, little);
  view.setUint16(16, 2, little);
  for (const [index, id, offset, size] of [
    [0, 0x2001, infoOffset, infoSize],
    [1, 0x2002, fileOffset, fileSize],
  ]) {
    const entry = 20 + index * 12;
    view.setUint16(entry, id, little);
    view.setUint32(entry + 4, offset, little);
    view.setUint32(entry + 8, size, little);
  }
  text(infoOffset, "INFO");
  view.setUint32(infoOffset + 4, infoSize, little);
  view.setUint32(infoOffset + 8, 1, little);
  view.setUint32(infoOffset + 16, 0, little);
  view.setUint32(infoOffset + 20, allocationBytes, little);
  text(fileOffset, "FILE");
  view.setUint32(fileOffset + 4, fileSize, little);
  bytes.set(payload, fileOffset + 8);
  return bytes;
}

function rebuildWithSectionOrder(bytes, order, extraSections = []) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = view.getUint16(4, false) === 0xfffe;
  const count = view.getUint16(16, little);
  const sections = [];
  for (let index = 0; index < count; index += 1) {
    const entryOffset = 20 + index * 12;
    const offset = view.getUint32(entryOffset + 4, little);
    const size = view.getUint32(entryOffset + 8, little);
    sections.push({
      id: view.getUint16(entryOffset, little),
      data: bytes.slice(offset, offset + size),
    });
  }
  const byId = new Map(sections.map((section) => [section.id, section]));
  const ordered = order.map((id) => byId.get(id));
  ordered.push(...extraSections.map(({ id, signature }) => {
    const data = new Uint8Array(8);
    data.set(new TextEncoder().encode(signature));
    new DataView(data.buffer).setUint32(4, 8, little);
    return { id, data };
  }));
  const tableEnd = 20 + ordered.length * 12;
  const headerSize = Math.max(view.getUint16(6, little), tableEnd);
  let cursor = Math.ceil(headerSize / 0x20) * 0x20;
  const output = new Uint8Array(cursor + ordered.reduce((sum, section) => sum + section.data.length, 0));
  output.set(bytes.subarray(0, Math.min(view.getUint16(6, little), bytes.length)));
  const outputView = new DataView(output.buffer);
  outputView.setUint16(6, headerSize, little);
  outputView.setUint16(16, ordered.length, little);
  for (let index = 0; index < ordered.length; index += 1) {
    const section = ordered[index];
    const entryOffset = 20 + index * 12;
    outputView.setUint16(entryOffset, section.id, little);
    outputView.setUint32(entryOffset + 4, cursor, little);
    outputView.setUint32(entryOffset + 8, section.data.length, little);
    output.set(section.data, cursor);
    cursor += section.data.length;
  }
  outputView.setUint32(12, output.length, little);
  return output;
}

test("BFSAR replaces a FWAV inside its allocated FILE slot and updates INFO size", () => {
  const original = makeBfsar(makeWave(32), 2048);
  const replacement = makeWave(128, 9);
  const before = extractBfsarAudio(original);
  assert.equal(before.assets.length, 1);
  assert.equal(before.assets[0].allocationBytes, 2048);
  const rebuilt = replaceBfsarAudioInPlace(original, 0, replacement);
  const after = extractBfsarAudio(rebuilt);
  assert.equal(after.assets[0].byteLength, replacement.length);
  assert.equal(after.assets[0].allocationBytes, replacement.length);
  assert.deepEqual(after.entries[0].data, replacement);
  assert.equal(readNintendoAudio(after.entries[0].data).sampleCount, 128);
  assert.deepEqual(original, makeBfsar(makeWave(32), 2048));
});

test("DSP-ADPCM FWAV round-trips through BFSAR to a high-SNR RIFF WAV", () => {
  const sampleRate = 32_000;
  const original = Int16Array.from(
    { length: sampleRate },
    (_, index) => Math.round(Math.sin((2 * Math.PI * 440 * index) / sampleRate) * 15_000),
  );
  const fwav = buildWaveFile([original], {
    sampleRate,
    kind: "FWAV",
    codec: CODEC_DSP_ADPCM,
    looping: true,
    loopStart: 8_000,
  });
  const archive = makeBfsar(fwav, 32_768);
  const extracted = extractBfsarAudio(archive).entries[0].data;
  const { wav, parsed } = nintendoAudioToWav(extracted);
  const decoded = decodeWav(wav);
  assert.equal(parsed.codec, CODEC_DSP_ADPCM);
  assert.equal(decoded.sampleRate, sampleRate);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
  assert.equal(decoded.channels[0].length, original.length);
  assert.ok(decoded.channels[0].some((sample) => sample !== 0));
  assert.ok(signalToNoiseDb(original, decoded.channels[0]) > 25);
});

test("Switch WebBox resolves BFSAR audio metadata and playable child files", async () => {
  const source = makeBfsar(makeWave(64), 512);
  const inspected = await inspectSwitchFile(source, "library.bfsar");
  const asset = inspected.audioArchive.assets[0];
  const child = inspected.entries.find((entry) => entry.name === asset.filename);

  assert.equal(inspected.format, "BFSAR audio archive");
  assert.equal(inspected.metadata.audioLibrary, "1 embedded audio file(s) resolved");
  assert.deepEqual(asset.names, []);
  assert.equal(asset.signature, "FWAV");
  assert.ok(child, "the archive analysis exposes the resolved FWAV as a child asset");
  const { parsed, wav } = nintendoAudioToWav(child.data);
  assert.equal(parsed.sampleCount, 64);
  assert.equal(decodeWav(wav).channels[0].length, 64);
});

test("BFSAR appends larger audio into its final FILE section", () => {
  const original = makeBfsar(makeWave(32), 512);
  const replacement = makeWave(2048, 17);
  const originalAsset = extractBfsarAudio(original).assets[0];
  const rebuilt = replaceBfsarAudioInPlace(original, 0, replacement);
  const parsed = extractBfsarAudio(rebuilt);
  assert.ok(rebuilt.length > original.length);
  assert.ok(parsed.assets[0].fileOffset > originalAsset.fileOffset);
  assert.deepEqual(parsed.entries[0].data, replacement);
});

test("BFSAR injects a WAV as a valid FSTM and updates its FILE reference", () => {
  const sampleRate = 32_000;
  const pcm = Int16Array.from(
    { length: 12_345 },
    (_, index) => Math.round(Math.sin((2 * Math.PI * 523.25 * index) / sampleRate) * 13_000),
  );
  const wav = decodeWav(encodeWav([pcm], sampleRate));
  const originalStream = buildStreamFile([Int16Array.of(0, 100, -100)], {
    sampleRate,
    kind: "FSTM",
    blockSize: 0x20,
  });
  const original = makeBfsar(originalStream, originalStream.length);
  const replacement = buildStreamFile(wav.channels, {
    sampleRate: wav.sampleRate,
    kind: "FSTM",
    looping: true,
    loopStart: 4096,
  });
  const rebuilt = replaceBfsarAudioInPlace(original, 0, replacement);
  const parsed = extractBfsarAudio(rebuilt);
  const { parsed: stream, wav: decodedWav } = nintendoAudioToWav(parsed.entries[0].data);
  const decoded = decodeWav(decodedWav);

  assert.ok(rebuilt.length > original.length, "larger replacement is appended to the final FILE section");
  assert.equal(parsed.assets[0].byteLength, replacement.length);
  assert.equal(stream.kind, "FSTM");
  assert.equal(stream.loopStart, 4096);
  assert.equal(decoded.channels[0].length, pcm.length);
  assert.ok(signalToNoiseDb(pcm, decoded.channels[0]) > 25);
});

test("BFSAR preserves trailing data during growth and rejects codec changes", () => {
  const original = makeBfsar(makeWave(32), 512);
  const trailing = new Uint8Array(original.length + 16);
  trailing.set(original);
  new DataView(trailing.buffer).setUint32(12, trailing.length, false);
  const trailer = trailing.slice(original.length);
  const grown = replaceBfsarAudioInPlace(trailing, 0, makeWave(2048));
  assert.deepEqual(extractBfsarAudio(grown).entries[0].data, makeWave(2048));
  assert.deepEqual(grown.subarray(grown.length - trailer.length), trailer);
  const wrongKind = makeWave(32);
  wrongKind.set(new TextEncoder().encode("CWAV"), 0);
  assert.throws(() => replaceBfsarAudioInPlace(original, 0, wrongKind), /does not match the original FWAV/i);
});

test("BFSAR grows FILE and relocates later known sections and references", () => {
  const source = makeBfsar(makeWave(32), 512);
  const original = rebuildWithSectionOrder(source, [0x2000, 0x2002, 0x2001]);
  const replacement = makeWave(2048, 23);
  const before = extractBfsarAudio(original);
  const beforeSections = extractBfsarSections(original).sections;
  const rebuilt = replaceBfsarAudioInPlace(original, 0, replacement);
  const after = extractBfsarAudio(rebuilt);
  const afterSections = extractBfsarSections(rebuilt).sections;

  assert.deepEqual(after.entries[0].data, replacement);
  assert.equal(after.assets[0].byteLength, replacement.length);
  assert.ok(after.assets[0].fileOffset > before.assets[0].fileOffset);
  const beforeInfo = beforeSections.find((section) => section.id === 0x2001);
  const afterInfo = afterSections.find((section) => section.id === 0x2001);
  const afterFile = afterSections.find((section) => section.id === 0x2002);
  const expectedInfo = original.slice(beforeInfo.offset, beforeInfo.offset + beforeInfo.size);
  const expectedInfoView = new DataView(expectedInfo.buffer);
  const relativeOffsetField = before.assets[0].offsetFieldOffset - beforeInfo.offset;
  const relativeSizeField = before.assets[0].sizeFieldOffset - beforeInfo.offset;
  expectedInfoView.setUint32(relativeOffsetField, after.assets[0].fileOffset - (afterFile.offset + 8), false);
  expectedInfoView.setUint32(relativeSizeField, replacement.length, false);
  assert.deepEqual(
    rebuilt.subarray(afterInfo.offset, afterInfo.offset + afterInfo.size),
    expectedInfo,
  );
  assert.ok(
    afterInfo.offset > beforeInfo.offset,
  );
  assert.equal((afterInfo.offset - beforeInfo.offset) % 0x20, 0);

  const littleSource = makeBfsar(makeWave(32), 512, false);
  const littleArchive = rebuildWithSectionOrder(littleSource, [0x2000, 0x2002, 0x2001]);
  const littleReplacement = makeWave(1024, 41);
  const littleRebuilt = replaceBfsarAudioInPlace(littleArchive, 0, littleReplacement);
  assert.equal(extractBfsarAudio(littleRebuilt).metadata.byteOrder, "little-endian");
  assert.deepEqual(extractBfsarAudio(littleRebuilt).entries[0].data, littleReplacement);
});

test("BFSAR refuses unknown sections after FILE without changing the archive", () => {
  const source = makeBfsar(makeWave(32), 512);
  const original = rebuildWithSectionOrder(source, [0x2000, 0x2002, 0x2001], [
    { id: 0x7777, signature: "JUNK" },
  ]);
  const snapshot = new Uint8Array(original);
  assert.throws(
    () => replaceBfsarAudioInPlace(original, 0, makeWave(2048, 29)),
    /layout cannot be relocated safely/i,
  );
  assert.deepEqual(original, snapshot);
});

test("BFSAR refuses malformed replacement audio and leaves the original archive unchanged", () => {
  const original = makeBfsar(makeWave(32), 512);
  const snapshot = new Uint8Array(original);
  const malformed = new TextEncoder().encode("FWAV");

  assert.throws(
    () => replaceBfsarAudioInPlace(original, 0, malformed),
    /byte-order mark|truncated|outside the file/i,
  );
  assert.deepEqual(original, snapshot);
  assert.equal(readNintendoAudio(extractBfsarAudio(original).entries[0].data).sampleCount, 32);
});

test("BFSAR reports unsupported sequence assets without changing the archive", () => {
  const sequence = new Uint8Array(32);
  sequence.set(new TextEncoder().encode("CWSD"));
  const original = makeBfsar(sequence, 64);
  const snapshot = new Uint8Array(original);

  assert.throws(
    () => replaceBfsarAudioInPlace(original, 0, makeWave(64)),
    /CWSD audio replacement is not supported/i,
  );
  assert.deepEqual(original, snapshot);
});

test("BFSAR replacement honors little-endian section tables", () => {
  const original = makeBfsar(makeWave(24), 1024, false);
  const replacement = makeWave(64, 11);
  const rebuilt = replaceBfsarAudioInPlace(original, 0, replacement);
  assert.equal(extractBfsarAudio(rebuilt).metadata.byteOrder, "little-endian");
  assert.deepEqual(extractBfsarAudio(rebuilt).entries[0].data, replacement);
});

test("BFWAR replaces an FWAV in place and keeps its FILE-pool size", () => {
  const original = makeBfwar(makeWave(32), 1024);
  const replacement = makeWave(96, 13);
  const rebuilt = replaceBfwarWaveInPlace(original, 0, replacement);
  const parsed = extractBfwarWaves(rebuilt);
  assert.equal(parsed.assets[0].byteLength, replacement.length);
  assert.deepEqual(parsed.entries[0].data, replacement);
  assert.equal(rebuilt.length, original.length);
});

test("BFWAR appends an oversized wave when FILE is the final section", () => {
  const original = makeBfwar(makeWave(32), 256);
  const replacement = makeWave(2048, 19);
  const rebuilt = replaceBfwarWaveInPlace(original, 0, replacement);
  const parsed = extractBfwarWaves(rebuilt);
  assert.ok(rebuilt.length > original.length);
  assert.ok(parsed.assets[0].fileOffset > extractBfwarWaves(original).assets[0].fileOffset);
  assert.deepEqual(parsed.entries[0].data, replacement);
});

test("BFWAR grows FILE and relocates INFO when it follows the wave pool", () => {
  const source = makeBfwar(makeWave(32), 256);
  const original = rebuildWithSectionOrder(source, [0x2002, 0x2001]);
  const replacement = makeWave(2048, 31);
  const before = extractBfwarWaves(original);
  const rebuilt = replaceBfwarWaveInPlace(original, 0, replacement);
  const after = extractBfwarWaves(rebuilt);

  assert.deepEqual(after.entries[0].data, replacement);
  assert.equal(after.assets[0].byteLength, replacement.length);
  assert.ok(after.metadata.fileSection.offset < after.metadata.sections.find((section) => section.id === 0x2001).offset);
  assert.ok(after.metadata.sections.find((section) => section.id === 0x2001).offset >
    before.metadata.sections.find((section) => section.id === 0x2001).offset);
});

test("BFWAR refuses unknown sections after FILE without changing the archive", () => {
  const source = makeBfwar(makeWave(32), 256);
  const original = rebuildWithSectionOrder(source, [0x2002, 0x2001], [
    { id: 0x7777, signature: "JUNK" },
  ]);
  const snapshot = new Uint8Array(original);
  assert.throws(
    () => replaceBfwarWaveInPlace(original, 0, makeWave(2048, 37)),
    /layout cannot be relocated safely/i,
  );
  assert.deepEqual(original, snapshot);
});

test("BFWAR rejects malformed matching-signature waves without changing the archive", () => {
  const original = makeBfwar(makeWave(32), 1024);
  const snapshot = new Uint8Array(original);
  const waveBefore = extractBfwarWaves(original).entries[0].data;
  const malformed = new Uint8Array(16);
  malformed.set(new TextEncoder().encode("FWAV"));

  assert.throws(
    () => replaceBfwarWaveInPlace(original, 0, malformed),
    /byte-order mark|truncated|outside the file/i,
  );
  assert.deepEqual(original, snapshot);
  assert.deepEqual(extractBfwarWaves(original).entries[0].data, waveBefore);
});
