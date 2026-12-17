import assert from "node:assert/strict";
import test from "node:test";
import { inspectBarsList, rebuildBarsList } from "./barslist.js";
import { decodePckAudio, extractPckAudio, replacePckAudio } from "./pck.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

function makePck(payload, { alignment = 16, hash = 0x12ab34cd, bankIds = [] } = {}) {
  const language = new Uint8Array(4);
  const banks = new Uint8Array(4 + bankIds.length * 4);
  new DataView(banks.buffer).setUint32(0, bankIds.length, true);
  bankIds.forEach((id, index) => new DataView(banks.buffer).setUint32(4 + index * 4, id, true));
  const sounds = new Uint8Array(24);
  const soundView = new DataView(sounds.buffer);
  soundView.setUint32(0, 1, true);
  soundView.setUint32(4, hash, true);
  soundView.setUint32(8, alignment, true);
  soundView.setUint32(12, payload.length, true);
  soundView.setUint32(16, 4, true);
  const sectionsSize = language.length + banks.length + sounds.length;
  const headerSize = sectionsSize + 0x10;
  const dataOffset = Math.ceil((24 + sectionsSize) / alignment) * alignment;
  const bytes = new Uint8Array(dataOffset + payload.length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("AKPK"), 0);
  view.setUint32(4, headerSize, true);
  view.setUint32(8, 0x1234, true);
  view.setUint32(12, language.length, true);
  view.setUint32(16, banks.length, true);
  view.setUint32(20, sounds.length, true);
  bytes.set(language, 24);
  bytes.set(banks, 28);
  bytes.set(sounds, 24 + language.length + banks.length);
  bytes.set(payload, dataOffset);
  return bytes;
}

function makeWem({ codecId = 0, channels = 1, sampleRate = 8000, bitsPerSample = 16, data = Uint8Array.of(0, 0, 0xff, 0x7f) } = {}) {
  const blockAlign = channels * bitsPerSample / 8;
  const fmt = new Uint8Array(20);
  const view = new DataView(fmt.buffer);
  view.setUint16(0, 0xffff, true);
  view.setUint16(2, channels, true);
  view.setUint32(4, sampleRate, true);
  view.setUint32(8, sampleRate * blockAlign, true);
  view.setUint16(12, blockAlign, true);
  view.setUint16(14, bitsPerSample, true);
  view.setUint16(16, 2, true);
  view.setUint16(18, codecId, true);
  const riff = new Uint8Array(12 + 8 + fmt.length + 8 + data.length + (data.length & 1));
  const riffView = new DataView(riff.buffer);
  riff.set(new TextEncoder().encode("RIFF"), 0);
  riffView.setUint32(4, riff.length - 8, true);
  riff.set(new TextEncoder().encode("WAVEfmt "), 8);
  riffView.setUint32(16, fmt.length, true);
  riff.set(fmt, 20);
  riff.set(new TextEncoder().encode("data"), 40);
  riffView.setUint32(44, data.length, true);
  riff.set(data, 48);
  return riff;
}

function makeBank(bankId) {
  const bytes = new Uint8Array(12);
  bytes.set(new TextEncoder().encode("BKHD"), 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, 4, true);
  view.setUint32(8, bankId, true);
  return bytes;
}

test("PCK extraction resolves hash-named WEM payloads and replacement rebuilds records", () => {
  const originalSound = Uint8Array.of(0x52, 0x49, 0x46, 0x46, 1, 2, 3);
  const source = makePck(originalSound);
  const before = extractPckAudio(source);
  assert.equal(before.metadata.version, 1);
  assert.equal(before.metadata.soundCount, 1);
  assert.equal(before.sounds[0].name, "sounds/0000_12AB34CD.wem");
  assert.deepEqual(before.bankReferences, []);
  const replacement = Uint8Array.of(9, 8, 7, 6, 5, 4, 3, 2);
  const rebuilt = replacePckAudio(source, 0, replacement);
  const after = extractPckAudio(rebuilt);
  assert.deepEqual(after.sounds[0].data, replacement);
  assert.equal(after.sounds[0].hash, before.sounds[0].hash);
  assert.equal(after.sounds[0].alignment, before.sounds[0].alignment);
  assert.deepEqual(source, makePck(originalSound));
});

test("PCK extracts bank IDs and reports missing companion banks without guessing", () => {
  const parsed = extractPckAudio(makePck(Uint8Array.of(0x10, 0x20), { bankIds: [0xdecafbad] }));
  assert.equal(parsed.metadata.bankCount, 1);
  assert.equal(parsed.banks.length, 8);
  assert.deepEqual(parsed.bankReferences, [0xdecafbad]);
  const resolved = decodePckAudio(makePck(makeWem({ codecId: 3 }), { bankIds: [0xdecafbad] }), {
    companionBanks: [{ name: "wrong-name.bnk", data: makeBank(0x12345678) }],
  });
  assert.deepEqual(resolved.metadata.missingBankReferences, [0xdecafbad]);
  assert.deepEqual(resolved.entries.map(({ name }) => name), ["sounds/0000_12AB34CD.wem"]);
  assert.match(resolved.warnings.join(" "), /companion bank 3737844653 is missing/);
  assert.equal(resolved.decodedSounds[0].status, "retained");
});

test("PCK decodes Wwise PCM WEM into a correctly named WAV and reports sample metadata", () => {
  const payload = makeWem({ channels: 2, sampleRate: 48000, data: Uint8Array.of(1, 0, 2, 0, 3, 0, 4, 0) });
  const source = makePck(payload, { bankIds: [0xdecafbad] });
  const snapshot = new Uint8Array(source);
  const decoded = decodePckAudio(source, { companionBanks: [{ data: makeBank(0xdecafbad) }] });
  assert.deepEqual(decoded.resolvedBanks, [0xdecafbad]);
  assert.deepEqual(decoded.metadata.missingBankReferences, []);
  assert.deepEqual(decoded.entries.map(({ name }) => name), [
    "sounds/0000_12AB34CD.wem",
    "sounds/0000_12AB34CD.wav",
  ]);
  const wav = decoded.entries[1].data;
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
  assert.equal(new DataView(wav.buffer).getUint16(22, true), 2);
  assert.equal(new DataView(wav.buffer).getUint32(24, true), 48000);
  assert.deepEqual(decoded.decodedSounds[0], {
    index: 0,
    wemName: "sounds/0000_12AB34CD.wem",
    wavName: "sounds/0000_12AB34CD.wav",
    status: "decoded",
    codec: "PCM",
    channels: 2,
    sampleRate: 48000,
    bitsPerSample: 16,
    sampleCount: 2,
    durationSeconds: 2 / 48000,
  });
  assert.deepEqual(decoded.sounds[0].data, payload);
  assert.deepEqual(source, snapshot);
});

test("Switch WebBox exposes PCK extraction, PCM conversion, replacement capability, and BARSLIST limits", async () => {
  const result = await inspectSwitchFile(makePck(makeWem()), "audio.pck");
  assert.equal(result.format, "PCK Wwise audio archive");
  assert.deepEqual(result.entries.map(({ name }) => name), [
    "sounds/0000_12AB34CD.wem",
    "sounds/0000_12AB34CD.wav",
  ]);
  assert.equal(result.pck.decodedSounds[0].status, "decoded");
  assert.match(result.metadata.capabilities, /replace existing sounds/i);

  const list = new Uint8Array(16);
  list.set(new TextEncoder().encode("ARSL"));
  new DataView(list.buffer).setUint16(4, 0xfeff, false);
  const listResult = await inspectSwitchFile(list, "audio.barslist");
  assert.equal(listResult.format, "BARSLIST audio index");
  assert.equal(listResult.metadata.readOnly, true);
  assert.match(listResult.metadata.note, /record parsing.*unsupported/i);
  assert.equal(listResult.entries, undefined);
});

test("PCK retains malformed WEM bytes and reports unsupported codecs clearly", () => {
  const malformedPayload = Uint8Array.of(1, 2, 3, 4);
  const malformedSource = makePck(malformedPayload);
  const malformed = decodePckAudio(malformedSource);
  assert.equal(malformed.entries.length, 1);
  assert.equal(malformed.decodedSounds[0].status, "retained");
  assert.match(malformed.warnings.join(" "), /not a RIFF\/WAVE file/i);
  assert.deepEqual(malformed.entries[0].data, malformedPayload);
  assert.deepEqual(malformedSource, makePck(malformedPayload));

  const noSamples = makeWem({ data: new Uint8Array() });
  const empty = decodePckAudio(makePck(noSamples));
  assert.equal(empty.entries.length, 1);
  assert.match(empty.warnings.join(" "), /contains no sample data/i);

  const unsupportedPayload = makeWem({ codecId: 3 });
  const unsupportedSource = makePck(unsupportedPayload, { bankIds: [77] });
  const unsupported = decodePckAudio(unsupportedSource, { companionBanks: [{ data: makeBank(77) }] });
  assert.equal(unsupported.entries.length, 1);
  assert.equal(unsupported.decodedSounds[0].status, "retained");
  assert.match(unsupported.warnings.join(" "), /Vorbis decoding is not supported/i);
  assert.deepEqual(unsupported.sounds[0].data, unsupportedPayload);
});

test("PCK refuses to discard unreferenced data and leaves source bytes untouched", () => {
  const source = makePck(Uint8Array.of(1, 2, 3));
  const withUnknown = new Uint8Array(source.length + 4);
  withUnknown.set(source);
  withUnknown.set([0x41, 0x42, 0x43, 0x44], source.length);
  const snapshot = new Uint8Array(withUnknown);
  assert.equal(extractPckAudio(withUnknown).metadata.rebuildSafe, false);
  assert.throws(() => replacePckAudio(withUnknown, 0, Uint8Array.of(7)), /unreferenced or overlapping data/i);
  assert.deepEqual(withUnknown, snapshot);
});

test("PCK malformed tables, out-of-range sounds, and unsupported versions fail safely", () => {
  assert.throws(() => extractPckAudio(new TextEncoder().encode("AKPK")), /PCK/i);
  const source = makePck(Uint8Array.of(1, 2, 3));
  const badSoundOffset = new Uint8Array(source);
  new DataView(badSoundOffset.buffer).setUint32(48, 0xfffffff0, true);
  assert.throws(() => extractPckAudio(badSoundOffset), /outside the PCK/i);
  const version2 = makePck(Uint8Array.of(1));
  new DataView(version2.buffer).setUint32(4, 0x10 + 4 + 4 + 24 + 4, true);
  const expanded = new Uint8Array(version2.length + 4);
  expanded.set(version2.subarray(0, 24));
  expanded.set([0, 0, 0, 0], 24);
  expanded.set(version2.subarray(24), 28);
  assert.equal(extractPckAudio(expanded).metadata.version, 2);
  assert.throws(() => replacePckAudio(expanded, 0, Uint8Array.of(3)), /version 2 rebuild is unsupported/i);
});

test("BARSLIST validates its header and reports that record resolution is unavailable", () => {
  const bytes = new Uint8Array(20);
  bytes.set(new TextEncoder().encode("ARSL"), 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(4, 0xfeff, false);
  view.setUint16(6, 2, false);
  view.setUint32(8, 0, false);
  view.setUint32(12, 1, false);
  const parsed = inspectBarsList(bytes);
  assert.equal(parsed.metadata.version, 2);
  assert.equal(parsed.metadata.declaredEntryCount, 1);
  assert.equal(parsed.metadata.parsedEntryCount, 0);
  assert.equal(parsed.entries.length, 0);
  assert.deepEqual(parsed.raw, bytes);
  assert.throws(() => rebuildBarsList(parsed), /record layout.*unsupported/i);
  assert.throws(() => inspectBarsList(new TextEncoder().encode("ARSL")), /byte-order|header/i);
});
