import assert from "node:assert/strict";
import test from "node:test";
import {
  buildWaveFile,
  CODEC_DSP_ADPCM,
  CODEC_PCM16,
  decodeWav,
  encodeWav,
  nintendoAudioToWav,
  readNintendoAudio,
  signalToNoiseDb,
} from "./nintendo-audio.js";
import { extractBarsAudio, replaceBarsAudio } from "./bars.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

function makeAudio(kind, littleEndian, seed) {
  const samples = Array.from({ length: 48 }, (_, index) =>
    Math.round(Math.sin((index + seed) * 0.37) * 12_000));
  return buildWaveFile([samples], {
    sampleRate: 32_000 + seed,
    kind,
    littleEndian,
    codec: CODEC_PCM16,
  });
}

function makeBars(assets, bigEndian = true) {
  const littleEndian = !bigEndian;
  const tableEnd = 16 + assets.length * 12;
  let cursor = Math.ceil(tableEnd / 0x20) * 0x20;
  const records = [];
  for (const asset of assets) {
    const metadata = new Uint8Array(0x40);
    metadata.set(new TextEncoder().encode("AMTA"), 0);
    new DataView(metadata.buffer).setUint32(8, metadata.length, littleEndian);
    new DataView(metadata.buffer).setUint32(0x24, 0x0c, littleEndian);
    metadata.set(new TextEncoder().encode(asset.name), 0x30);
    const metadataOffset = cursor;
    cursor += metadata.length;
    cursor = Math.ceil(cursor / 0x20) * 0x20;
    const audioOffset = cursor;
    cursor += asset.audio.length;
    records.push({ ...asset, metadata, metadataOffset, audioOffset });
    cursor = Math.ceil(cursor / 0x20) * 0x20;
  }

  const bytes = new Uint8Array(cursor);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("BARS"), 0);
  view.setUint32(4, bytes.length, littleEndian);
  view.setUint16(8, 0xfeff, littleEndian);
  view.setUint16(10, 1, littleEndian);
  view.setUint32(12, assets.length, littleEndian);
  const hashStart = 16;
  const pairStart = hashStart + assets.length * 4;
  for (const [index, asset] of records.entries()) {
    view.setUint32(hashStart + index * 4, 0x10203040 + index, littleEndian);
    view.setUint32(pairStart + index * 8, asset.metadataOffset, littleEndian);
    view.setUint32(pairStart + index * 8 + 4, asset.audioOffset, littleEndian);
    bytes.set(asset.metadata, asset.metadataOffset);
    bytes.set(asset.audio, asset.audioOffset);
  }
  return bytes;
}

test("BARS audio replacement relocates chunks and preserves other assets", () => {
  const original = makeBars([
    { name: "menu_theme", audio: makeAudio("FWAV", false, 1) },
    { name: "battle_theme", audio: makeAudio("CWAV", true, 2) },
  ]);
  const before = extractBarsAudio(original);
  assert.deepEqual(before.assets.map((asset) => asset.name), ["menu_theme", "battle_theme"]);

  const replacement = makeAudio("FWAV", false, 7);
  const rebuilt = replaceBarsAudio(original, 0, replacement);
  const after = extractBarsAudio(rebuilt);
  assert.equal(after.metadata.assetCount, 2);
  assert.equal(after.assets[0].audioBytes, replacement.length);
  assert.equal(after.assets[1].audioBytes, before.assets[1].audioBytes);
  const replacementEntry = after.entries.find((entry) => entry.name === after.assets[0].audio);
  const preservedEntry = after.entries.find((entry) => entry.name === after.assets[1].audio);
  assert.deepEqual(replacementEntry.data, replacement);
  assert.deepEqual(preservedEntry.data, before.entries.find((entry) => entry.name === before.assets[1].audio).data);
  assert.equal(readNintendoAudio(replacementEntry.data).sampleRate, 32_007);

  const view = new DataView(rebuilt.buffer, rebuilt.byteOffset, rebuilt.byteLength);
  const pairStart = 16 + after.metadata.assetCount * 4;
  for (let index = 0; index < after.metadata.assetCount; index += 1) {
    assert.equal(view.getUint32(pairStart + index * 8, false) % 0x20, 0);
    assert.equal(view.getUint32(pairStart + index * 8 + 4, false) % 0x20, 0);
  }
});

test("BARS replaces a WAV with an encoded FWAV and reopens the relocated asset", () => {
  const sampleRate = 24_000;
  const sourcePcm = Int16Array.from(
    { length: 8192 },
    (_, index) => Math.round(Math.sin((2 * Math.PI * 440 * index) / sampleRate) * 11_000),
  );
  const wav = decodeWav(encodeWav([sourcePcm], sampleRate));
  const originalWave = buildWaveFile([Int16Array.of(1, 2, 3)], {
    sampleRate,
    kind: "FWAV",
    codec: CODEC_DSP_ADPCM,
  });
  const original = makeBars([{ name: "replacement_test", audio: originalWave }]);
  const replacement = buildWaveFile(wav.channels, {
    sampleRate: wav.sampleRate,
    kind: "FWAV",
    looping: true,
    loopStart: 1024,
  });
  const rebuilt = replaceBarsAudio(original, 0, replacement);
  const archive = extractBarsAudio(rebuilt);
  const child = archive.entries.find((entry) => entry.name === archive.assets[0].audio);
  const parsed = readNintendoAudio(child.data);

  assert.equal(archive.assets[0].audioBytes, replacement.length);
  assert.equal(parsed.kind, "FWAV");
  assert.equal(parsed.loopStart, 1024);
  assert.equal(parsed.sampleCount, sourcePcm.length);
  assert.ok(signalToNoiseDb(sourcePcm, parsed.channels[0].samples) > 25);
});

test("BARS child waves expose loop/channel metadata and decode to playable WAV", () => {
  const wave = buildWaveFile([
    Int16Array.from({ length: 96 }, (_, index) => Math.round(Math.sin(index * 0.2) * 12_000)),
    Int16Array.from({ length: 96 }, (_, index) => Math.round(Math.sin(index * 0.3) * 8_000)),
  ], {
    sampleRate: 44_100,
    kind: "FWAV",
    codec: CODEC_PCM16,
    looping: true,
    loopStart: 24,
  });
  const archive = extractBarsAudio(makeBars([{ name: "stereo_theme", audio: wave }]));
  const asset = archive.assets[0];
  const child = archive.entries.find((entry) => entry.name === asset.audio);
  const { parsed, wav } = nintendoAudioToWav(child.data);
  const decoded = decodeWav(wav);

  assert.equal(asset.name, "stereo_theme");
  assert.equal(asset.audioSignature, "FWAV");
  assert.equal(parsed.codec, CODEC_PCM16);
  assert.equal(parsed.sampleRate, 44_100);
  assert.equal(parsed.channelCount, 2);
  assert.equal(parsed.looping, true);
  assert.equal(parsed.loopStart, 24);
  assert.equal(decoded.channels.length, 2);
  assert.equal(decoded.channels[0].length, 96);
});

test("Switch WebBox exposes named BARS audio entries as playable child files", async () => {
  const audio = makeAudio("FWAV", false, 11);
  const inspected = await inspectSwitchFile(makeBars([{ name: "world_map", audio }]), "music.bars");
  const asset = inspected.audioArchive.assets[0];
  const child = inspected.entries.find((entry) => entry.name === asset.audio);

  assert.equal(inspected.format, "BARS audio archive");
  assert.equal(asset.name, "world_map");
  assert.equal(asset.audioSignature, "FWAV");
  assert.ok(child, "the archive analysis exposes the named FWAV as a child asset");
  const { parsed, wav } = nintendoAudioToWav(child.data);
  assert.equal(parsed.sampleRate, 32_011);
  assert.equal(decodeWav(wav).channels[0].length, 48);
});

test("BARS refuses shared and unsupported audio payload replacement", () => {
  const audio = makeAudio("FWAV", false, 3);
  const shared = makeBars([
    { name: "one", audio },
    { name: "two", audio },
  ]);
  const sharedView = new DataView(shared.buffer);
  const pairStart = 16 + 2 * 4;
  sharedView.setUint32(pairStart + 12, sharedView.getUint32(pairStart + 4, false), false);
  assert.throws(() => replaceBarsAudio(shared, 0, audio), /shared or overlaps metadata/i);

  const unsupported = new Uint8Array(audio);
  unsupported.set(new TextEncoder().encode("BWAV"), 0);
  const source = makeBars([{ name: "legacy", audio: unsupported }]);
  assert.throws(() => replaceBarsAudio(source, 0, audio), /BWAV audio replacement is not supported/i);
});

test("BARS extracts legacy RWAV as a named raw child without claiming a decoder", () => {
  const legacy = makeAudio("FWAV", false, 12);
  legacy.set(new TextEncoder().encode("RWAV"), 0);
  const archive = extractBarsAudio(makeBars([{ name: "old_theme", audio: legacy }]));
  assert.equal(archive.assets[0].audioSignature, "RWAV");
  assert.match(archive.assets[0].audio, /old_theme\.brwav$/);
  assert.throws(() => replaceBarsAudio(makeBars([{ name: "old_theme", audio: legacy }]), 0, legacy), /RWAV audio replacement is not supported/i);
});

test("BARS refuses malformed or mismatched replacement audio without changing the source", () => {
  const original = makeBars([{ name: "theme", audio: makeAudio("FWAV", false, 5) }]);
  const snapshot = new Uint8Array(original);
  const malformed = new Uint8Array(16);
  malformed.set(new TextEncoder().encode("FWAV"));
  assert.throws(() => replaceBarsAudio(original, 0, malformed), /byte-order mark|truncated|outside the file/i);

  const wrongKind = makeAudio("CWAV", true, 6);
  assert.throws(() => replaceBarsAudio(original, 0, wrongKind), /does not match the original FWAV/i);
  assert.deepEqual(original, snapshot);
});

test("BARS replacement respects little-endian archive tables", () => {
  const source = makeBars([{ name: "level", audio: makeAudio("CWAV", true, 4) }], false);
  const replacement = makeAudio("CWAV", true, 8);
  const rebuilt = replaceBarsAudio(source, 0, replacement);
  const parsed = extractBarsAudio(rebuilt);
  assert.equal(parsed.metadata.byteOrder, "little-endian");
  assert.deepEqual(parsed.entries.find((entry) => entry.name === parsed.assets[0].audio).data, replacement);
});
