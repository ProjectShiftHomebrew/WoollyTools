import assert from "node:assert/strict";
import test from "node:test";
import { signalToNoiseDb } from "./nintendo-audio.js";
import { buildHpsFile, buildIdspFile, gcAudioToWav, isGcAudio, readGcAudio, readHps, readIdsp } from "./gc-audio.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

function tone(length, rate = 32_000, frequency = 440) {
  return Int16Array.from({ length }, (_, index) => Math.round(Math.sin(2 * Math.PI * frequency * index / rate) * 12_000));
}

test("Switch WebBox detects IDSP and exposes local WAV playback and export only", async () => {
  const source = buildIdspFile([tone(28)], { sampleRate: 32_000 });
  const before = new Uint8Array(source);
  const inspected = await inspectSwitchFile(source, "nested/music.idsp");
  assert.equal(inspected.format, "IDSP GameCube/Wii audio");
  assert.equal(inspected.metadata.codec, "DSP-ADPCM");
  assert.equal(inspected.audioPreviewEntries[0].name, "music.wav");
  assert.equal(inspected.entries[0].name, "music.wav");
  assert.match(inspected.metadata.note, /rebuilding.*not exposed/i);
  assert.deepEqual(source, before);
});

test("IDSP builder and reader preserve loop, sample, channel, and DSP metadata", () => {
  const source = [tone(4096), tone(4096, 32_000, 660)];
  const bytes = buildIdspFile(source, { sampleRate: 32_000, looping: true, loopStart: 1024, loopEnd: 4096, interleaveSize: 0x40 });
  assert.equal(isGcAudio(bytes), true);
  const parsed = readIdsp(bytes);
  assert.equal(parsed.kind, "IDSP");
  assert.equal(parsed.codec, "DSP-ADPCM");
  assert.equal(parsed.sampleRate, 32_000);
  assert.equal(parsed.sampleCount, 4096);
  assert.equal(parsed.channelCount, 2);
  assert.equal(parsed.looping, true);
  assert.equal(parsed.loopStart, 1024);
  assert.equal(parsed.loopEnd, 4096);
  assert.equal(parsed.channels[0].samples.length, 4096);
  assert.ok(signalToNoiseDb(source[0], parsed.channels[0].samples) > 20);
  assert.equal(readIdsp(bytes, { metadataOnly: true }).channels[0].samples, undefined);
  const converted = gcAudioToWav(bytes, "music/harbor.idsp");
  assert.equal(converted.name, "harbor.wav");
  assert.equal(String.fromCharCode(...converted.wav.subarray(0, 4)), "RIFF");
});

test("IDSP parser rejects invalid offsets, missing headers, and truncated frames", () => {
  assert.throws(() => readIdsp(new TextEncoder().encode("IDSP")), /header|offset/i);
  const built = buildIdspFile([tone(64)], { sampleRate: 24_000 });
  const badOffset = new Uint8Array(built);
  new DataView(badOffset.buffer).setUint32(40, 0xfffffff0);
  assert.throws(() => readIdsp(badOffset), /invalid channel|outside/i);
  const truncated = built.subarray(0, built.length - 1);
  assert.throws(() => readIdsp(truncated), /invalid channel|outside/i);
});

test("HPS builder and reader decode block audio and preserve loop metadata", () => {
  const source = [tone(8192), tone(8192, 32_000, 550)];
  const bytes = buildHpsFile(source, { sampleRate: 32_000, looping: true, loopStart: 0 });
  assert.equal(isGcAudio(bytes), true);
  const parsed = readGcAudio(bytes);
  assert.equal(parsed.kind, "HPS");
  assert.equal(parsed.codec, "DSP-ADPCM");
  assert.equal(parsed.sampleRate, 32_000);
  assert.equal(parsed.sampleCount, 8192);
  assert.equal(parsed.channelCount, 2);
  assert.equal(parsed.looping, true);
  assert.equal(parsed.loopStart, 0);
  assert.equal(parsed.channels[0].samples.length, 8192);
  assert.ok(signalToNoiseDb(source[0], parsed.channels[0].samples) > 20);
  assert.equal(readHps(bytes, { metadataOnly: true }).channels[1].samples, undefined);
});

test("HPS follows multiple data blocks and resolves a loop into the second block", () => {
  const source = [tone(58_000), tone(58_000, 32_000, 330)];
  const bytes = buildHpsFile(source, { sampleRate: 32_000, looping: true, loopStart: 57_344 });
  const parsed = readHps(bytes);
  assert.equal(parsed.blocks.length, 2);
  assert.equal(parsed.looping, true);
  assert.equal(parsed.loopStart, 57_344);
  assert.equal(parsed.sampleCount, 58_000);
  assert.ok(signalToNoiseDb(source[0], parsed.channels[0].samples) > 20);
});

test("HPS rejects damaged linked blocks and refuses unaligned loop points", () => {
  assert.throws(() => buildHpsFile([tone(4096)], { sampleRate: 32_000, looping: true, loopStart: 20 }), /align/i);
  const bytes = buildHpsFile([tone(256)], { sampleRate: 32_000 });
  const damaged = new Uint8Array(bytes);
  new DataView(damaged.buffer).setInt32(0x80 + 8, 0x7fffffff);
  assert.throws(() => readHps(damaged), /pointer|outside/i);
});
