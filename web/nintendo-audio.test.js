import assert from "node:assert/strict";
import test from "node:test";
import {
  CODEC_DSP_ADPCM, CODEC_IMA_ADPCM, CODEC_PCM16, buildStreamFile, buildWaveFile, decodeDspAdpcm, decodeImaAdpcm, decodeWav,
  encodeDspAdpcm, encodeImaAdpcm, encodeWav, isNintendoAudio, nintendoAudioToWav, readNintendoAudio, readNintendoAudioMetadata,
  setDspAdpcmDecoder, setDspAdpcmEncoder, signalToNoiseDb,
} from "./nintendo-audio.js";

function tone(samples, rate, hz, amplitude = 12000, phase = 0) {
  return Int16Array.from({ length: samples }, (_, i) => Math.round(amplitude * Math.sin((2 * Math.PI * hz * i) / rate + phase)));
}

test("DSP-ADPCM encoder creates a real, non-silent signal with high SNR", () => {
  const pcm = tone(48000, 48000, 440);
  const encoded = encodeDspAdpcm(pcm, { loopStart: 14336 });
  const decoded = decodeDspAdpcm(encoded.data, pcm.length, encoded.coefs);
  assert.ok(encoded.data.length > 0);
  assert.ok(signalToNoiseDb(pcm, decoded) > 25);
  assert.equal(encoded.loopYn1, decoded[14335]);
  assert.equal(encoded.loopYn2, decoded[14334]);
});

test("DSP-ADPCM wave builders delegate encoding to the installed WASM runtime", () => {
  let receivedLoopStart = null;
  setDspAdpcmEncoder((samples, loopStart) => {
    receivedLoopStart = loopStart;
    assert.ok(samples instanceof Int16Array);
    return {
      data: Uint8Array.of(0x03, 0, 0, 0, 0, 0, 0, 0),
      coefs: new Int16Array(16),
      ps: 0x03,
      yn1: 0,
      yn2: 0,
      loopPs: 0x03,
      loopYn1: 0,
      loopYn2: 0,
    };
  });
  try {
    const encoded = encodeDspAdpcm(Int16Array.of(12, -12), { loopStart: 1 });
    assert.equal(receivedLoopStart, 1);
    assert.equal(encoded.data[0], 0x03);
  } finally {
    setDspAdpcmEncoder(null);
  }
});

test("DSP-ADPCM playback delegates decoding to the installed WASM runtime", () => {
  let received = null;
  setDspAdpcmDecoder((bytes, sampleCount, coefs, yn1, yn2) => {
    received = { bytes, sampleCount, coefs, yn1, yn2 };
    return Int16Array.of(11, -11);
  });
  try {
    const data = Uint8Array.of(0x03, 0, 0, 0, 0, 0, 0, 0);
    const coefs = new Int16Array(16);
    const decoded = decodeDspAdpcm(data, 2, coefs, { yn1: 4, yn2: -4 });
    assert.deepEqual([...decoded], [11, -11]);
    assert.equal(received.bytes, data);
    assert.equal(received.sampleCount, 2);
    assert.equal(received.coefs, coefs);
    assert.equal(received.yn1, 4);
    assert.equal(received.yn2, -4);
  } finally {
    setDspAdpcmDecoder(null);
  }
});

test("FWAV and CWAV rebuild, decode, preserve looping and create valid RIFF WAV", () => {
  const rate = 32000;
  const pcm = [tone(rate, rate, 440), tone(rate, rate, 660, 9000, 0.4)];
  for (const kind of ["FWAV", "CWAV"]) {
    const file = buildWaveFile(pcm, { kind, sampleRate: rate, looping: true, loopStart: 1000 });
    assert.ok(isNintendoAudio(file));
    const parsed = readNintendoAudio(file);
    assert.equal(parsed.kind, kind);
    assert.equal(parsed.codec, CODEC_DSP_ADPCM);
    assert.equal(parsed.sampleCount, rate);
    assert.equal(parsed.loopStart, 1000);
    assert.ok(signalToNoiseDb(pcm[0], parsed.channels[0].samples) > 25);
    const { wav } = nintendoAudioToWav(file);
    assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
    const decoded = decodeWav(wav);
    assert.equal(decoded.sampleRate, rate);
    assert.equal(decoded.channels.length, 2);
    assert.equal(decoded.channels[0].length, rate);
  }
});

test("IMA-ADPCM FWAV and CWAV replacements reopen with matching dimensions and codec metadata", () => {
  const rate = 24000;
  const pcm = [tone(1001, rate, 440), tone(1001, rate, 660, 9000, 0.4)];
  for (const kind of ["FWAV", "CWAV"]) {
    const first = buildWaveFile(pcm, {
      kind, sampleRate: rate, codec: CODEC_IMA_ADPCM, looping: true, loopStart: 64,
    });
    const original = readNintendoAudio(first);
    assert.equal(original.codec, CODEC_IMA_ADPCM);
    assert.equal(original.channelCount, pcm.length);
    assert.equal(original.sampleCount, pcm[0].length);
    assert.ok(original.channels.every(({ info }) =>
      Number.isInteger(info.ima.predictor) && info.ima.stepIndex >= 0 && info.ima.stepIndex <= 88));

    const replacementWav = decodeWav(encodeWav(pcm, rate));
    const rebuilt = buildWaveFile(replacementWav.channels, {
      kind: original.kind,
      littleEndian: original.littleEndian,
      sampleRate: replacementWav.sampleRate,
      codec: original.codec,
      looping: original.looping,
      loopStart: original.loopStart,
    });
    const reopened = readNintendoAudio(rebuilt);
    assert.equal(reopened.codec, CODEC_IMA_ADPCM);
    assert.equal(reopened.codecName, "IMA-ADPCM");
    assert.equal(reopened.sampleCount, replacementWav.channels[0].length);
    assert.equal(reopened.channelCount, replacementWav.channels.length);
    assert.equal(reopened.looping, true);
    assert.equal(reopened.loopStart, 64);
    assert.ok(reopened.channels.every(({ samples }) => samples.length === pcm[0].length));
    assert.ok(reopened.channels.every(({ info }) =>
      Number.isInteger(info.ima.predictor) && info.ima.stepIndex >= 0 && info.ima.stepIndex <= 88));
  }
});

test("IMA-ADPCM encoder uses low-nibble-first data and validates its codec state", () => {
  const pcm = tone(1001, 24000, 440);
  const encoded = encodeImaAdpcm(pcm);
  assert.equal(encoded.data.length, Math.ceil(pcm.length / 2));
  assert.equal(encoded.predictor, pcm[0]);
  assert.ok(encoded.data[0] >= 0 && encoded.data[0] <= 0xff);
  const decoded = readNintendoAudio(buildWaveFile([pcm], {
    kind: "FWAV", sampleRate: 22050, codec: CODEC_IMA_ADPCM,
  })).channels[0].samples;
  assert.equal(decoded.length, pcm.length);
  assert.ok(signalToNoiseDb(pcm, decoded) > 20);
  assert.throws(() => encodeImaAdpcm(pcm, { stepIndex: 89 }), /step index must be between 0 and 88/i);
});

test("IMA-ADPCM decoding rejects incomplete payloads and invalid sample counts", () => {
  assert.throws(() => decodeImaAdpcm(new Uint8Array(0), 1), /data ends before the declared sample count/i);
  assert.throws(() => decodeImaAdpcm(new Uint8Array(0), -1), /sample count must be a non-negative integer/i);
});

test("FSTM and CSTM block streams round-trip across multiple data blocks", () => {
  const rate = 48000;
  const pcm = [tone(100000, rate, 440), tone(100000, rate, 330, 8000, 1)];
  for (const kind of ["FSTM", "CSTM"]) {
    const file = buildStreamFile(pcm, { kind, sampleRate: rate, looping: true, loopStart: 14336 });
    const parsed = readNintendoAudio(file);
    assert.equal(parsed.kind, kind);
    assert.equal(parsed.sampleCount, 100000);
    assert.ok(parsed.blockCount > 1);
    assert.equal(parsed.loopStart, 14336);
    for (let c = 0; c < pcm.length; c += 1) assert.ok(signalToNoiseDb(pcm[c], parsed.channels[c].samples) > 25);
    const { wav } = nintendoAudioToWav(file);
    const decoded = decodeWav(wav);
    assert.equal(decoded.channels[0].length, 100000);
  }
});

test("audio archive metadata reads codec and loop fields without decoding samples", () => {
  const file = buildWaveFile([tone(128, 24000, 440)], {
    sampleRate: 24000, kind: "FWAV", looping: true, loopStart: 32,
  });
  assert.deepEqual(readNintendoAudioMetadata(file), {
    kind: "FWAV",
    codec: CODEC_DSP_ADPCM,
    codecName: "DSP-ADPCM",
    codecSupported: true,
    sampleRate: 24000,
    channelCount: 1,
    looping: true,
    loopStart: 32,
    loopEnd: 128,
    sampleCount: 128,
  });
});

test("DSP-ADPCM decoding rejects partial frames instead of returning silent samples", () => {
  assert.throws(
    () => decodeDspAdpcm(Uint8Array.of(0x00, 0x00), 1, new Int16Array(16)),
    /data ends before the declared sample count/i,
  );
  assert.throws(
    () => decodeDspAdpcm(new Uint8Array(8), 1, new Int16Array(4)),
    /coefficient table must contain 8 predictor pairs/i,
  );
  assert.throws(
    () => decodeDspAdpcm(new Uint8Array(8), -1, new Int16Array(16)),
    /sample count must be a non-negative integer/i,
  );
});

test("unknown Nintendo audio codecs are identified as unsupported in metadata", () => {
  const file = buildWaveFile([tone(32, 24000, 440)], { sampleRate: 24000, kind: "FWAV", codec: CODEC_PCM16 });
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const blockCount = view.getUint16(0x10, false);
  let infoOffset = -1;
  for (let index = 0; index < blockCount; index += 1) {
    const entry = 0x14 + index * 12;
    if (view.getUint16(entry, false) === 0x7000) infoOffset = view.getUint32(entry + 4, false);
  }
  assert.ok(infoOffset >= 0);
  file[infoOffset + 8] = 9;
  const metadata = readNintendoAudioMetadata(file);
  assert.equal(metadata.codec, 9);
  assert.equal(metadata.codecName, "Unsupported codec 9");
  assert.equal(metadata.codecSupported, false);
  assert.throws(() => nintendoAudioToWav(file), /Audio codec 9 is not supported/i);
});

test("signature detection allows short malformed files to reach explicit parser errors", () => {
  const truncated = new TextEncoder().encode("FWAV");
  assert.equal(isNintendoAudio(truncated), true);
  assert.throws(() => readNintendoAudio(truncated), /header ends before the byte-order marker/i);
});

test("PCM16 FWAV output preserves all sample values", () => {
  const input = [Int16Array.from([-32768, -100, 0, 100, 32767])];
  const file = buildWaveFile(input, { sampleRate: 22050, kind: "FWAV", codec: CODEC_PCM16 });
  const parsed = readNintendoAudio(file);
  assert.equal(parsed.codec, CODEC_PCM16);
  assert.deepEqual([...parsed.channels[0].samples], [...input[0]]);
});

test("WAV encoder and decoder preserve interleaved PCM samples", () => {
  const channels = [Int16Array.from([-1000, 0, 1000]), Int16Array.from([500, -500, 250])];
  assert.deepEqual(decodeWav(encodeWav(channels, 44100)).channels.map((x) => [...x]), channels.map((x) => [...x]));
});
