// Client-side Nintendo audio codecs: DSP-ADPCM / IMA-ADPCM / PCM decoding,
// DSP-ADPCM / IMA-ADPCM encoding, FWAV/CWAV/FSTM/CSTM parsing, FWAV/CWAV building and
// RIFF WAVE reading/writing. Everything runs locally without network access.

export const CODEC_PCM8 = 0;
export const CODEC_PCM16 = 1;
export const CODEC_DSP_ADPCM = 2;
export const CODEC_IMA_ADPCM = 3;
export const CODEC_NAMES = Object.freeze(["PCM8", "PCM16", "DSP-ADPCM", "IMA-ADPCM"]);

const SAMPLES_PER_FRAME = 14;
const BYTES_PER_FRAME = 8;
let wasmDspAdpcmEncoder = null;
let wasmDspAdpcmDecoder = null;

const clamp16 = (value) => (value > 32767 ? 32767 : value < -32768 ? -32768 : value);
const ascii = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
const align = (value, alignment) => Math.ceil(value / alignment) * alignment;

export function dspFrameCount(samples) {
  return Math.ceil(samples / SAMPLES_PER_FRAME);
}

export function dspByteCount(samples) {
  return dspFrameCount(samples) * BYTES_PER_FRAME;
}

export function setDspAdpcmEncoder(encoder) {
  if (encoder !== null && typeof encoder !== "function") {
    throw new TypeError("The DSP-ADPCM WASM encoder must be a function or null.");
  }
  wasmDspAdpcmEncoder = encoder;
}

export function setDspAdpcmDecoder(decoder) {
  if (decoder !== null && typeof decoder !== "function") {
    throw new TypeError("The DSP-ADPCM WASM decoder must be a function or null.");
  }
  wasmDspAdpcmDecoder = decoder;
}

export function decodeDspAdpcm(bytes, sampleCount, coefs, { yn1 = 0, yn2 = 0 } = {}) {
  if (!Number.isSafeInteger(sampleCount) || sampleCount < 0) {
    throw new RangeError("DSP-ADPCM sample count must be a non-negative integer.");
  }
  if (!coefs || coefs.length < 16) {
    throw new Error("DSP-ADPCM coefficient table must contain 8 predictor pairs.");
  }
  if (Math.ceil(sampleCount / SAMPLES_PER_FRAME) * BYTES_PER_FRAME > bytes.length) {
    throw new Error("DSP-ADPCM data ends before the declared sample count.");
  }
  if (wasmDspAdpcmDecoder) {
    const decoded = wasmDspAdpcmDecoder(bytes, sampleCount, coefs, yn1, yn2);
    return decoded instanceof Int16Array ? decoded : new Int16Array(decoded);
  }
  const out = new Int16Array(sampleCount);
  let hist1 = yn1;
  let hist2 = yn2;
  let written = 0;
  for (let frame = 0; written < sampleCount; frame += 1) {
    const base = frame * BYTES_PER_FRAME;
    if (base + BYTES_PER_FRAME > bytes.length) {
      throw new Error("DSP-ADPCM data ends before the declared sample count.");
    }
    const header = bytes[base];
    const scale = 1 << (header & 0x0f);
    const predictor = (header >> 4) & 0x07;
    const c1 = coefs[predictor * 2];
    const c2 = coefs[predictor * 2 + 1];
    for (let i = 0; i < SAMPLES_PER_FRAME && written < sampleCount; i += 1) {
      const byte = bytes[base + 1 + (i >> 1)];
      let nibble = i & 1 ? byte & 0x0f : byte >> 4;
      if (nibble >= 8) nibble -= 16;
      const sample = clamp16(((nibble * scale) * 2048 + 1024 + c1 * hist1 + c2 * hist2) >> 11);
      hist2 = hist1;
      hist1 = sample;
      out[written] = sample;
      written += 1;
    }
  }
  return out;
}

const IMA_STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97,
  107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796,
  876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871,
  5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623,
  27086, 29794, 32767,
];
const IMA_INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];

export function decodeImaAdpcm(bytes, sampleCount, { predictor = 0, stepIndex = 0 } = {}) {
  if (!Number.isSafeInteger(sampleCount) || sampleCount < 0) {
    throw new RangeError("IMA-ADPCM sample count must be a non-negative integer.");
  }
  if (Math.ceil(sampleCount / 2) > bytes.length) {
    throw new Error("IMA-ADPCM data ends before the declared sample count.");
  }
  const out = new Int16Array(sampleCount);
  let value = predictor;
  let index = Math.min(88, Math.max(0, stepIndex));
  for (let i = 0; i < sampleCount; i += 1) {
    const byte = bytes[i >> 1];
    if (byte === undefined) throw new Error("IMA-ADPCM data ends before the declared sample count.");
    const nibble = i & 1 ? byte >> 4 : byte & 0x0f;
    const step = IMA_STEPS[index];
    let diff = step >> 3;
    if (nibble & 4) diff += step;
    if (nibble & 2) diff += step >> 1;
    if (nibble & 1) diff += step >> 2;
    value = clamp16(nibble & 8 ? value - diff : value + diff);
    index = Math.min(88, Math.max(0, index + IMA_INDEX[nibble & 7]));
    out[i] = value;
  }
  return out;
}

/** Encodes one channel of PCM as low-nibble-first IMA-ADPCM. */
export function encodeImaAdpcm(samples, { predictor = samples[0] || 0, stepIndex = 0 } = {}) {
  if (!(samples instanceof Int16Array) && !ArrayBuffer.isView(samples) && !Array.isArray(samples)) {
    throw new TypeError("IMA-ADPCM samples must be an array of signed 16-bit values.");
  }
  if (!Number.isInteger(predictor) || predictor < -32768 || predictor > 32767) {
    throw new RangeError("IMA-ADPCM predictor must be a signed 16-bit value.");
  }
  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex > 88) {
    throw new RangeError("IMA-ADPCM step index must be between 0 and 88.");
  }
  const data = new Uint8Array(Math.ceil(samples.length / 2));
  let value = predictor;
  let index = stepIndex;
  for (let i = 0; i < samples.length; i += 1) {
    const target = clamp16(samples[i]);
    const step = IMA_STEPS[index];
    const difference = target - value;
    let nibble = difference < 0 ? 8 : 0;
    let remaining = Math.abs(difference);
    let delta = step >> 3;
    if (remaining >= step) { nibble |= 4; remaining -= step; delta += step; }
    if (remaining >= (step >> 1)) { nibble |= 2; remaining -= step >> 1; delta += step >> 1; }
    if (remaining >= (step >> 2)) { nibble |= 1; delta += step >> 2; }
    value = clamp16(value + (nibble & 8 ? -delta : delta));
    index = Math.min(88, Math.max(0, index + IMA_INDEX[nibble & 7]));
    if (i & 1) data[i >> 1] |= nibble << 4;
    else data[i >> 1] = nibble;
  }
  return { data, predictor, stepIndex };
}

// ---------------------------------------------------------------- encoder

function solve2(r11, r12, r22, b1, b2) {
  const det = r11 * r22 - r12 * r12;
  if (Math.abs(det) < 1e-9 * Math.max(1, r11 * r22)) {
    return r11 > 1e-9 ? [b1 / r11, 0] : [0, 0];
  }
  return [(b1 * r22 - b2 * r12) / det, (b2 * r11 - b1 * r12) / det];
}

function quantizeCoef(value) {
  return Math.max(-32768, Math.min(32767, Math.round(value * 2048)));
}

/**
 * Computes 8 DSP-ADPCM predictor pairs (Q11) for a channel. Each 14-sample
 * frame contributes its autocorrelation statistics; a Lloyd iteration then
 * clusters frames into 8 predictors that minimise total prediction residual.
 */
export function computeDspCoefficients(samples) {
  const frames = [];
  for (let start = 0; start < samples.length; start += SAMPLES_PER_FRAME) {
    let r11 = 0; let r12 = 0; let r22 = 0; let b1 = 0; let b2 = 0; let r00 = 0;
    for (let i = start; i < Math.min(samples.length, start + SAMPLES_PER_FRAME); i += 1) {
      const x = samples[i];
      const h1 = i > 0 ? samples[i - 1] : 0;
      const h2 = i > 1 ? samples[i - 2] : 0;
      r00 += x * x; r11 += h1 * h1; r12 += h1 * h2; r22 += h2 * h2; b1 += x * h1; b2 += x * h2;
    }
    if (r00 > 0) frames.push({ r00, r11, r12, r22, b1, b2 });
  }
  const residual = (frame, [a1, a2]) =>
    frame.r00 - 2 * (a1 * frame.b1 + a2 * frame.b2) + a1 * a1 * frame.r11 + 2 * a1 * a2 * frame.r12 + a2 * a2 * frame.r22;
  const clampPair = ([a1, a2]) => [Math.max(-15.99, Math.min(15.99, a1)), Math.max(-15.99, Math.min(15.99, a2))];
  let centers;
  if (!frames.length) {
    centers = Array.from({ length: 8 }, () => [0, 0]);
  } else {
    const per = frames.map((frame) => clampPair(solve2(frame.r11, frame.r12, frame.r22, frame.b1, frame.b2)));
    const order = per.map((pair, index) => [pair[0] * 4 + pair[1], index]).sort((a, b) => a[0] - b[0]);
    centers = Array.from({ length: 8 }, (_, k) => per[order[Math.min(order.length - 1, Math.floor(((k + 0.5) * order.length) / 8))][1]]);
    centers[0] = clampPair(solve2(...frames.reduce((acc, f) => [acc[0] + f.r11, acc[1] + f.r12, acc[2] + f.r22, acc[3] + f.b1, acc[4] + f.b2], [0, 0, 0, 0, 0])));
    for (let iteration = 0; iteration < 12; iteration += 1) {
      const sums = Array.from({ length: 8 }, () => [0, 0, 0, 0, 0, 0]);
      for (const frame of frames) {
        let best = 0; let bestError = Infinity;
        for (let k = 0; k < 8; k += 1) {
          const error = residual(frame, centers[k]);
          if (error < bestError) { bestError = error; best = k; }
        }
        const sum = sums[best];
        sum[0] += frame.r11; sum[1] += frame.r12; sum[2] += frame.r22; sum[3] += frame.b1; sum[4] += frame.b2; sum[5] += 1;
      }
      for (let k = 0; k < 8; k += 1) {
        if (sums[k][5]) centers[k] = clampPair(solve2(sums[k][0], sums[k][1], sums[k][2], sums[k][3], sums[k][4]));
      }
    }
  }
  const coefs = new Int16Array(16);
  centers.forEach(([a1, a2], k) => {
    coefs[k * 2] = quantizeCoef(a1);
    coefs[k * 2 + 1] = quantizeCoef(a2);
  });
  return coefs;
}

function encodeFrame(samples, start, count, coefs, hist1, hist2, out, outOffset) {
  let best = null;
  for (let predictor = 0; predictor < 8; predictor += 1) {
    const c1 = coefs[predictor * 2];
    const c2 = coefs[predictor * 2 + 1];
    let peak = 0;
    {
      let h1 = hist1; let h2 = hist2;
      for (let i = 0; i < count; i += 1) {
        const x = samples[start + i];
        const distance = x - (c1 * h1 + c2 * h2) / 2048;
        peak = Math.max(peak, Math.abs(distance));
        h2 = h1; h1 = x;
      }
    }
    let firstScale = 0;
    while (firstScale < 12 && peak > 7 * (1 << firstScale)) firstScale += 1;
    for (let scale = Math.max(0, firstScale - 1); scale <= Math.min(12, firstScale + 1); scale += 1) {
      let h1 = hist1; let h2 = hist2; let error = 0;
      const nibbles = new Int8Array(SAMPLES_PER_FRAME);
      for (let i = 0; i < count; i += 1) {
        const x = samples[start + i];
        const predicted = c1 * h1 + c2 * h2;
        let nibble = Math.round((x * 2048 - predicted - 1024) / (2048 * (1 << scale)));
        nibble = nibble > 7 ? 7 : nibble < -8 ? -8 : nibble;
        let decoded = clamp16(((nibble * (1 << scale)) * 2048 + 1024 + predicted) >> 11);
        // Nudge the nibble if the neighbour reproduces the sample better.
        for (const candidate of [nibble - 1, nibble + 1]) {
          if (candidate < -8 || candidate > 7) continue;
          const alternative = clamp16(((candidate * (1 << scale)) * 2048 + 1024 + predicted) >> 11);
          if (Math.abs(alternative - x) < Math.abs(decoded - x)) { nibble = candidate; decoded = alternative; }
        }
        nibbles[i] = nibble;
        error += (decoded - x) * (decoded - x);
        h2 = h1; h1 = decoded;
      }
      if (!best || error < best.error) best = { error, predictor, scale, nibbles, h1, h2 };
    }
  }
  out[outOffset] = (best.predictor << 4) | best.scale;
  for (let i = 0; i < SAMPLES_PER_FRAME; i += 2) {
    out[outOffset + 1 + (i >> 1)] = ((best.nibbles[i] & 0x0f) << 4) | (best.nibbles[i + 1] & 0x0f);
  }
  return [best.h1, best.h2];
}

/**
 * Encodes one channel of 16-bit PCM as Nintendo 4-bit DSP-ADPCM and returns
 * the payload with the context fields a FWAV/CWAV/DSP header needs.
 */
export function encodeDspAdpcm(samples, { loopStart = 0, coefs = null } = {}) {
  if (wasmDspAdpcmEncoder && !coefs) {
    const encoded = wasmDspAdpcmEncoder(samples, loopStart);
    return {
      ...encoded,
      data: encoded.data instanceof Uint8Array ? encoded.data : new Uint8Array(encoded.data),
      coefs: encoded.coefs instanceof Int16Array ? encoded.coefs : new Int16Array(encoded.coefs),
    };
  }
  coefs ||= computeDspCoefficients(samples);
  const data = new Uint8Array(dspByteCount(samples.length));
  let h1 = 0; let h2 = 0;
  let loop = { ps: 0, yn1: 0, yn2: 0 };
  for (let frame = 0, start = 0; start < samples.length; frame += 1, start += SAMPLES_PER_FRAME) {
    const count = Math.min(SAMPLES_PER_FRAME, samples.length - start);
    const before = [h1, h2];
    [h1, h2] = encodeFrame(samples, start, count, coefs, h1, h2, data, frame * BYTES_PER_FRAME);
    if (loopStart >= start && loopStart < start + SAMPLES_PER_FRAME) {
      loop = { ps: data[frame * BYTES_PER_FRAME], yn1: before[0], yn2: before[1] };
      if (loopStart !== start) {
        const decoded = decodeDspAdpcm(data.subarray(0, (frame + 1) * BYTES_PER_FRAME), loopStart, coefs);
        loop.yn1 = decoded[loopStart - 1] ?? 0;
        loop.yn2 = decoded[loopStart - 2] ?? 0;
      }
    }
  }
  return { data, coefs, ps: data[0] || 0, yn1: 0, yn2: 0, loopPs: loop.ps, loopYn1: loop.yn1, loopYn2: loop.yn2 };
}

// ---------------------------------------------------------------- containers

function makeReader(bytes) {
  if (bytes.length < 6) throw new Error("Audio header ends before the byte-order marker.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom = view.getUint16(4, false);
  if (bom !== 0xfeff && bom !== 0xfffe) throw new Error("The audio header has no valid byte-order mark.");
  const little = bom === 0xfffe;
  const check = (offset, size) => {
    if (offset < 0 || offset + size > bytes.length) throw new Error(`Audio structure at 0x${offset.toString(16)} is outside the file.`);
  };
  return {
    little,
    u8: (o) => { check(o, 1); return view.getUint8(o); },
    u16: (o) => { check(o, 2); return view.getUint16(o, little); },
    i16: (o) => { check(o, 2); return view.getInt16(o, little); },
    u32: (o) => { check(o, 4); return view.getUint32(o, little); },
    i32: (o) => { check(o, 4); return view.getInt32(o, little); },
  };
}

function readDspInfo(reader, offset) {
  const coefs = new Int16Array(16);
  for (let i = 0; i < 16; i += 1) coefs[i] = reader.i16(offset + i * 2);
  return {
    coefs,
    ps: reader.u16(offset + 0x20), yn1: reader.i16(offset + 0x22), yn2: reader.i16(offset + 0x24),
    loopPs: reader.u16(offset + 0x26), loopYn1: reader.i16(offset + 0x28), loopYn2: reader.i16(offset + 0x2a),
  };
}

function findBlock(reader, bytes, type) {
  const count = reader.u16(0x10);
  for (let i = 0; i < count; i += 1) {
    const entry = 0x14 + i * 12;
    if (reader.u16(entry) === type) return { offset: reader.u32(entry + 4), size: reader.u32(entry + 8) };
  }
  return null;
}

function decodeChannel(codec, bytes, sampleCount, info) {
  if (codec === CODEC_PCM16) {
    const out = new Int16Array(sampleCount);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < sampleCount * 2) throw new Error("PCM16 data ends before the declared sample count.");
    for (let i = 0; i < sampleCount; i += 1) out[i] = view.getInt16(i * 2, info.little);
    return out;
  }
  if (codec === CODEC_PCM8) {
    if (bytes.length < sampleCount) throw new Error("PCM8 data ends before the declared sample count.");
    return Int16Array.from(bytes.subarray(0, sampleCount), (value) => ((value << 24) >> 24) * 256);
  }
  if (codec === CODEC_DSP_ADPCM) return decodeDspAdpcm(bytes, sampleCount, info.dsp.coefs, { yn1: info.dsp.yn1, yn2: info.dsp.yn2 });
  if (codec === CODEC_IMA_ADPCM) return decodeImaAdpcm(bytes, sampleCount, info.ima || {});
  throw new Error(`Audio codec ${codec} is not supported.`);
}

function audioCodecName(codec) {
  return CODEC_NAMES[codec] || `Unsupported codec ${codec}`;
}

/** Parses an FWAV (Wii U/Switch) or CWAV (3DS) wave file. */
export function readWaveFile(input, { metadataOnly = false } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const magic = ascii(bytes, 0, 4);
  if (magic !== "FWAV" && magic !== "CWAV") throw new Error("This is not an FWAV or CWAV wave file.");
  const reader = makeReader(bytes);
  const infoRef = findBlock(reader, bytes, 0x7000);
  const dataRef = findBlock(reader, bytes, 0x7001);
  if (!infoRef || !dataRef) throw new Error("Wave file is missing its INFO or DATA block.");
  const info = infoRef.offset;
  if (ascii(bytes, info, 4) !== "INFO" || ascii(bytes, dataRef.offset, 4) !== "DATA") throw new Error("Wave block magic is invalid.");
  const codec = reader.u8(info + 8);
  const looping = reader.u8(info + 9) !== 0;
  const sampleRate = reader.u32(info + 0x0c);
  const loopStart = reader.u32(info + 0x10);
  const sampleCount = reader.u32(info + 0x14);
  const table = info + 0x1c;
  const channelCount = reader.u32(table);
  if (channelCount < 1 || channelCount > 16) throw new Error(`Wave declares an unsupported channel count (${channelCount}).`);
  const dataBody = dataRef.offset + 8;
  const channels = [];
  for (let c = 0; c < channelCount; c += 1) {
    const channelInfo = table + reader.i32(table + 4 + c * 8 + 4);
    const sampleOffset = dataBody + reader.i32(channelInfo + 4);
    const codecInfo = { little: reader.little };
    const adpcmOffset = reader.i32(channelInfo + 0x0c);
    if (codec === CODEC_DSP_ADPCM) codecInfo.dsp = readDspInfo(reader, channelInfo + adpcmOffset);
    if (codec === CODEC_IMA_ADPCM) codecInfo.ima = { predictor: reader.i16(channelInfo + adpcmOffset), stepIndex: reader.u8(channelInfo + adpcmOffset + 2) };
    const length = codec === CODEC_DSP_ADPCM ? dspByteCount(sampleCount) : codec === CODEC_PCM16 ? sampleCount * 2 : codec === CODEC_PCM8 ? sampleCount : Math.ceil(sampleCount / 2);
    const channel = { offset: sampleOffset, length, info: codecInfo };
    if (!metadataOnly) {
      channel.samples = decodeChannel(codec, bytes.subarray(sampleOffset, sampleOffset + length), sampleCount, codecInfo);
    }
    channels.push(channel);
  }
  return {
    kind: magic, version: reader.u32(8), littleEndian: reader.little, codec, codecName: audioCodecName(codec),
    codecSupported: codec >= CODEC_PCM8 && codec <= CODEC_IMA_ADPCM,
    looping, sampleRate, loopStart, loopEnd: sampleCount, sampleCount, channelCount, channels,
  };
}

/** Parses an FSTM (Wii U/Switch) or CSTM (3DS) block-interleaved stream. */
export function readStreamFile(input, { metadataOnly = false } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const magic = ascii(bytes, 0, 4);
  if (magic !== "FSTM" && magic !== "CSTM") throw new Error("This is not an FSTM or CSTM stream.");
  const reader = makeReader(bytes);
  const infoRef = findBlock(reader, bytes, 0x4000);
  const dataRef = findBlock(reader, bytes, 0x4002);
  if (!infoRef || !dataRef) throw new Error("Stream is missing its INFO or DATA block.");
  const info = infoRef.offset;
  const body = info + 8;
  const streamInfo = body + reader.i32(body + 4);
  const channelTable = body + reader.i32(body + 0x14);
  const codec = reader.u8(streamInfo);
  const looping = reader.u8(streamInfo + 1) !== 0;
  const channelCount = reader.u8(streamInfo + 2);
  const sampleRate = reader.u32(streamInfo + 4);
  const loopStart = reader.u32(streamInfo + 8);
  const sampleCount = reader.u32(streamInfo + 0x0c);
  const blockCount = reader.u32(streamInfo + 0x10);
  const blockSize = reader.u32(streamInfo + 0x14);
  const blockSamples = reader.u32(streamInfo + 0x18);
  const lastBlockSize = reader.u32(streamInfo + 0x1c);
  const lastBlockSamples = reader.u32(streamInfo + 0x20);
  const lastBlockPadded = reader.u32(streamInfo + 0x24);
  const sampleDataOffset = reader.i32(streamInfo + 0x34);
  if (channelCount < 1 || channelCount > 16 || blockCount < 1) throw new Error("Stream declares an invalid channel or block count.");
  if (metadataOnly) {
    return {
      kind: magic,
      littleEndian: reader.little,
      codec,
      codecName: audioCodecName(codec),
      codecSupported: codec >= CODEC_PCM8 && codec <= CODEC_IMA_ADPCM,
      looping,
      sampleRate,
      loopStart,
      loopEnd: sampleCount,
      sampleCount,
      channelCount,
      blockCount,
      blockSize,
      blockSamples,
      lastBlockSamples,
      channels: [],
    };
  }
  const infos = [];
  for (let c = 0; c < channelCount; c += 1) {
    const entry = channelTable + reader.i32(channelTable + 4 + c * 8 + 4);
    const adpcm = reader.i32(entry + 4);
    const codecInfo = { little: reader.little };
    if (codec === CODEC_DSP_ADPCM) codecInfo.dsp = readDspInfo(reader, entry + adpcm);
    if (codec === CODEC_IMA_ADPCM) codecInfo.ima = { predictor: reader.i16(entry + adpcm), stepIndex: reader.u8(entry + adpcm + 2) };
    infos.push(codecInfo);
  }
  const perChannelBytes = (blockCount - 1) * blockSize + lastBlockSize;
  const joined = infos.map(() => new Uint8Array(perChannelBytes));
  let cursor = dataRef.offset + 8 + sampleDataOffset;
  for (let block = 0; block < blockCount; block += 1) {
    const last = block === blockCount - 1;
    const stride = last ? lastBlockPadded : blockSize;
    const size = last ? lastBlockSize : blockSize;
    for (let c = 0; c < channelCount; c += 1) {
      if (cursor + size > bytes.length) throw new Error("Stream data ends before its last block.");
      joined[c].set(bytes.subarray(cursor, cursor + size), block * blockSize);
      cursor += stride;
    }
  }
  const channels = joined.map((data, c) => ({ info: infos[c], samples: decodeChannel(codec, data, sampleCount, infos[c]) }));
  return {
    kind: magic, littleEndian: reader.little, codec, codecName: audioCodecName(codec),
    codecSupported: codec >= CODEC_PCM8 && codec <= CODEC_IMA_ADPCM, looping, sampleRate,
    loopStart, loopEnd: sampleCount, sampleCount, channelCount, blockCount, blockSize, blockSamples, lastBlockSamples, channels,
  };
}

export function readNintendoAudio(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const magic = ascii(bytes, 0, 4);
  if (magic === "FWAV" || magic === "CWAV") return readWaveFile(bytes);
  if (magic === "FSTM" || magic === "CSTM") return readStreamFile(bytes);
  throw new Error(`Unsupported audio container ${JSON.stringify(magic)}.`);
}

/** Reads stream/wave metadata without allocating decoded PCM sample buffers. */
export function readNintendoAudioMetadata(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const magic = ascii(bytes, 0, 4);
  const parsed = magic === "FWAV" || magic === "CWAV"
    ? readWaveFile(bytes, { metadataOnly: true })
    : magic === "FSTM" || magic === "CSTM"
      ? readStreamFile(bytes, { metadataOnly: true })
      : null;
  if (!parsed) throw new Error(`Unsupported audio container ${JSON.stringify(magic)}.`);
  return {
    kind: parsed.kind,
    codec: parsed.codec,
    codecName: parsed.codecName,
    codecSupported: parsed.codecSupported,
    sampleRate: parsed.sampleRate,
    channelCount: parsed.channelCount,
    looping: parsed.looping,
    loopStart: parsed.loopStart,
    loopEnd: parsed.loopEnd,
    sampleCount: parsed.sampleCount,
  };
}

export function isNintendoAudio(bytes) {
  if (!bytes || bytes.length < 4) return false;
  const magic = ascii(bytes, 0, 4);
  return ["FWAV", "CWAV", "FSTM", "CSTM"].includes(magic);
}

/**
 * Builds an FWAV (big-endian by default, Wii U) or CWAV (little-endian, 3DS)
 * from PCM channels. DSP-ADPCM, IMA-ADPCM and PCM16 channels are supported.
 */
export function buildWaveFile(channels, {
  sampleRate, kind = "FWAV", littleEndian = kind === "CWAV", codec = CODEC_DSP_ADPCM, looping = false, loopStart = 0,
} = {}) {
  if (!channels.length) throw new Error("At least one channel is required.");
  if (!sampleRate) throw new Error("A sample rate is required.");
  const sampleCount = channels[0].length;
  if (channels.some((channel) => channel.length !== sampleCount)) throw new Error("All channels must have the same length.");
  if (codec !== CODEC_DSP_ADPCM && codec !== CODEC_IMA_ADPCM && codec !== CODEC_PCM16) {
    throw new Error("Only DSP-ADPCM, IMA-ADPCM, and PCM16 wave output is supported.");
  }
  const encoded = channels.map((samples) => (
    codec === CODEC_DSP_ADPCM ? encodeDspAdpcm(samples, { loopStart })
      : codec === CODEC_IMA_ADPCM ? encodeImaAdpcm(samples)
        : null
  ));
  const channelBytes = codec === CODEC_DSP_ADPCM
    ? dspByteCount(sampleCount)
    : codec === CODEC_IMA_ADPCM ? Math.ceil(sampleCount / 2) : sampleCount * 2;
  const channelStride = align(channelBytes, 0x20);
  const count = channels.length;
  const tableSize = 4 + count * 8;
  const channelInfoSize = 0x14;
  const adpcmSize = codec === CODEC_DSP_ADPCM ? 0x2e : codec === CODEC_IMA_ADPCM ? 4 : 0;
  const infoBodyStart = 0x1c;
  const channelInfoStart = infoBodyStart + tableSize;
  const adpcmStart = channelInfoStart + count * channelInfoSize;
  const infoSize = align(adpcmStart + count * align(adpcmSize, 2), 0x20);
  const infoOffset = 0x40;
  const dataOffset = infoOffset + infoSize;
  const dataSize = 0x20 + channelStride * count;
  const fileSize = dataOffset + dataSize;
  const bytes = new Uint8Array(fileSize);
  const view = new DataView(bytes.buffer);
  const le = littleEndian;
  bytes.set([...kind].map((c) => c.charCodeAt(0)), 0);
  view.setUint16(4, 0xfeff, le);
  view.setUint16(6, 0x40, le);
  view.setUint32(8, kind === "CWAV" ? 0x02010000 : 0x00010200, le);
  view.setUint32(0x0c, fileSize, le);
  view.setUint16(0x10, 2, le);
  view.setUint16(0x14, 0x7000, le); view.setUint32(0x18, infoOffset, le); view.setUint32(0x1c, infoSize, le);
  view.setUint16(0x20, 0x7001, le); view.setUint32(0x24, dataOffset, le); view.setUint32(0x28, dataSize, le);
  const info = infoOffset;
  bytes.set([0x49, 0x4e, 0x46, 0x4f], info);
  view.setUint32(info + 4, infoSize, le);
  view.setUint8(info + 8, codec);
  view.setUint8(info + 9, looping ? 1 : 0);
  view.setUint32(info + 0x0c, sampleRate, le);
  view.setUint32(info + 0x10, looping ? loopStart : 0, le);
  view.setUint32(info + 0x14, sampleCount, le);
  view.setUint32(info + 0x18, looping ? loopStart : 0, le);
  const table = info + infoBodyStart;
  view.setUint32(table, count, le);
  for (let c = 0; c < count; c += 1) {
    const channelInfo = info + channelInfoStart + c * channelInfoSize;
    view.setUint16(table + 4 + c * 8, 0x7100, le);
    view.setInt32(table + 4 + c * 8 + 4, channelInfo - table, le);
    view.setUint16(channelInfo, 0x1f00, le);
    view.setInt32(channelInfo + 4, 0x18 + c * channelStride, le);
    if (codec === CODEC_DSP_ADPCM) {
      const adpcm = info + adpcmStart + c * align(adpcmSize, 2);
      view.setUint16(channelInfo + 8, 0x0300, le);
      view.setInt32(channelInfo + 0x0c, adpcm - channelInfo, le);
      const e = encoded[c];
      for (let i = 0; i < 16; i += 1) view.setInt16(adpcm + i * 2, e.coefs[i], le);
      view.setUint16(adpcm + 0x20, e.ps, le); view.setInt16(adpcm + 0x22, 0, le); view.setInt16(adpcm + 0x24, 0, le);
      view.setUint16(adpcm + 0x26, e.loopPs, le); view.setInt16(adpcm + 0x28, e.loopYn1, le); view.setInt16(adpcm + 0x2a, e.loopYn2, le);
    } else if (codec === CODEC_IMA_ADPCM) {
      const adpcm = info + adpcmStart + c * align(adpcmSize, 2);
      view.setUint16(channelInfo + 8, 0x0301, le);
      view.setInt32(channelInfo + 0x0c, adpcm - channelInfo, le);
      view.setInt16(adpcm, encoded[c].predictor, le);
      view.setUint8(adpcm + 2, encoded[c].stepIndex);
      view.setUint8(adpcm + 3, 0);
    } else {
      view.setUint16(channelInfo + 8, 0, le);
      view.setInt32(channelInfo + 0x0c, -1, le);
    }
  }
  bytes.set([0x44, 0x41, 0x54, 0x41], dataOffset);
  view.setUint32(dataOffset + 4, dataSize, le);
  for (let c = 0; c < count; c += 1) {
    const target = dataOffset + 0x20 + c * channelStride;
    if (codec === CODEC_DSP_ADPCM || codec === CODEC_IMA_ADPCM) bytes.set(encoded[c].data, target);
    else channels[c].forEach((sample, i) => view.setInt16(target + i * 2, sample, le));
  }
  return bytes;
}

/**
 * Builds a block-interleaved DSP-ADPCM FSTM (big-endian, Wii U) or CSTM
 * (little-endian, 3DS) stream with INFO, SEEK and DATA blocks.
 */
export function buildStreamFile(channels, {
  sampleRate, kind = "FSTM", littleEndian = kind === "CSTM", looping = false, loopStart = 0, blockSize = 0x2000,
} = {}) {
  if (!channels.length || !sampleRate) throw new Error("Channels and a sample rate are required.");
  const sampleCount = channels[0].length;
  if (channels.some((channel) => channel.length !== sampleCount)) throw new Error("All channels must have the same length.");
  if (blockSize % BYTES_PER_FRAME || blockSize < 0x20) throw new Error("Block size must be a multiple of 8 bytes.");
  const count = channels.length;
  const encoded = channels.map((samples) => encodeDspAdpcm(samples, { loopStart }));
  const decoded = encoded.map((e) => decodeDspAdpcm(e.data, sampleCount, e.coefs));
  const totalBytes = dspByteCount(sampleCount);
  const blockSamples = (blockSize / BYTES_PER_FRAME) * SAMPLES_PER_FRAME;
  const blockCount = Math.max(1, Math.ceil(totalBytes / blockSize));
  const lastBlockSize = totalBytes - (blockCount - 1) * blockSize;
  const lastBlockSamples = sampleCount - (blockCount - 1) * blockSamples;
  const lastPadded = align(lastBlockSize, 0x20);
  const le = littleEndian;
  // INFO layout (offsets relative to the INFO body at INFO+8).
  const streamInfoRel = 0x18;
  const channelTableRel = streamInfoRel + 0x38;
  const channelEntryRel = channelTableRel + 4 + count * 8;
  const adpcmRel = channelEntryRel + count * 8;
  const infoSize = align(8 + adpcmRel + count * 0x2e, 0x20);
  const seekSize = align(8 + blockCount * count * 4, 0x20);
  const dataSize = 0x20 + (blockCount - 1) * blockSize * count + lastPadded * count;
  const infoOffset = 0x40;
  const seekOffset = infoOffset + infoSize;
  const dataOffset = seekOffset + seekSize;
  const fileSize = dataOffset + dataSize;
  const bytes = new Uint8Array(fileSize);
  const view = new DataView(bytes.buffer);
  const tag = (offset, text) => [...text].forEach((c, i) => { bytes[offset + i] = c.charCodeAt(0); });
  tag(0, kind);
  view.setUint16(4, 0xfeff, le); view.setUint16(6, 0x40, le);
  view.setUint32(8, kind === "CSTM" ? 0x02000000 : 0x00030000, le);
  view.setUint32(0x0c, fileSize, le); view.setUint16(0x10, 3, le);
  [[0x4000, infoOffset, infoSize], [0x4001, seekOffset, seekSize], [0x4002, dataOffset, dataSize]].forEach(([type, offset, size], i) => {
    view.setUint16(0x14 + i * 12, type, le); view.setUint32(0x18 + i * 12, offset, le); view.setUint32(0x1c + i * 12, size, le);
  });
  tag(infoOffset, "INFO"); view.setUint32(infoOffset + 4, infoSize, le);
  const body = infoOffset + 8;
  view.setUint16(body, 0x4100, le); view.setInt32(body + 4, streamInfoRel, le);
  view.setUint16(body + 8, 0, le); view.setInt32(body + 0x0c, -1, le);
  view.setUint16(body + 0x10, 0x0101, le); view.setInt32(body + 0x14, channelTableRel, le);
  const si = body + streamInfoRel;
  view.setUint8(si, CODEC_DSP_ADPCM); view.setUint8(si + 1, looping ? 1 : 0); view.setUint8(si + 2, count);
  view.setUint32(si + 4, sampleRate, le); view.setUint32(si + 8, looping ? loopStart : 0, le);
  view.setUint32(si + 0x0c, sampleCount, le); view.setUint32(si + 0x10, blockCount, le);
  view.setUint32(si + 0x14, blockSize, le); view.setUint32(si + 0x18, blockSamples, le);
  view.setUint32(si + 0x1c, lastBlockSize, le); view.setUint32(si + 0x20, lastBlockSamples, le);
  view.setUint32(si + 0x24, lastPadded, le); view.setUint32(si + 0x28, 4, le); view.setUint32(si + 0x2c, blockSamples, le);
  view.setUint16(si + 0x30, 0x1f00, le); view.setInt32(si + 0x34, 0x18, le);
  const table = body + channelTableRel;
  view.setUint32(table, count, le);
  for (let c = 0; c < count; c += 1) {
    const entry = body + channelEntryRel + c * 8;
    const adpcm = body + adpcmRel + c * 0x2e;
    view.setUint16(table + 4 + c * 8, 0x4102, le); view.setInt32(table + 8 + c * 8, entry - table, le);
    view.setUint16(entry, 0x0300, le); view.setInt32(entry + 4, adpcm - entry, le);
    const e = encoded[c];
    for (let i = 0; i < 16; i += 1) view.setInt16(adpcm + i * 2, e.coefs[i], le);
    view.setUint16(adpcm + 0x20, e.ps, le);
    view.setUint16(adpcm + 0x26, e.loopPs, le); view.setInt16(adpcm + 0x28, e.loopYn1, le); view.setInt16(adpcm + 0x2a, e.loopYn2, le);
  }
  tag(seekOffset, "SEEK"); view.setUint32(seekOffset + 4, seekSize, le);
  for (let block = 0; block < blockCount; block += 1) {
    const start = block * blockSamples;
    for (let c = 0; c < count; c += 1) {
      const at = seekOffset + 8 + (block * count + c) * 4;
      view.setInt16(at, start > 0 ? decoded[c][start - 1] : 0, le);
      view.setInt16(at + 2, start > 1 ? decoded[c][start - 2] : 0, le);
    }
  }
  tag(dataOffset, "DATA"); view.setUint32(dataOffset + 4, dataSize, le);
  let cursor = dataOffset + 0x20;
  for (let block = 0; block < blockCount; block += 1) {
    const last = block === blockCount - 1;
    for (let c = 0; c < count; c += 1) {
      const from = block * blockSize;
      bytes.set(encoded[c].data.subarray(from, from + (last ? lastBlockSize : blockSize)), cursor);
      cursor += last ? lastPadded : blockSize;
    }
  }
  return bytes;
}

// ---------------------------------------------------------------- RIFF WAVE

export function encodeWav(channels, sampleRate) {
  const count = channels.length;
  const frames = channels[0]?.length || 0;
  const dataBytes = frames * count * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const tag = (offset, text) => [...text].forEach((c, i) => { bytes[offset + i] = c.charCodeAt(0); });
  tag(0, "RIFF"); view.setUint32(4, 36 + dataBytes, true); tag(8, "WAVE");
  tag(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, count, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * count * 2, true);
  view.setUint16(32, count * 2, true); view.setUint16(34, 16, true);
  tag(36, "data"); view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let i = 0; i < frames; i += 1) {
    for (let c = 0; c < count; c += 1) { view.setInt16(offset, channels[c][i], true); offset += 2; }
  }
  return bytes;
}

export function decodeWav(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WAVE") throw new Error("This is not a RIFF WAVE file.");
  let offset = 12;
  let format = null;
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      format = {
        tag: view.getUint16(body, true), channels: view.getUint16(body + 2, true), sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
      if (format.tag === 0xfffe && size >= 26) format.tag = view.getUint16(body + 24, true);
    } else if (id === "data") {
      if (!format) throw new Error("WAVE data appears before its fmt chunk.");
      const { channels, bits, tag } = format;
      const width = bits / 8;
      const frames = Math.floor(Math.min(size, bytes.length - body) / (width * channels));
      const out = Array.from({ length: channels }, () => new Int16Array(frames));
      for (let i = 0; i < frames; i += 1) {
        for (let c = 0; c < channels; c += 1) {
          const at = body + (i * channels + c) * width;
          let value;
          if (tag === 3 && bits === 32) value = Math.round(Math.max(-1, Math.min(1, view.getFloat32(at, true))) * 32767);
          else if (tag !== 1) throw new Error(`WAVE format tag ${tag} is not supported; use PCM or float.`);
          else if (bits === 16) value = view.getInt16(at, true);
          else if (bits === 8) value = (bytes[at] - 128) << 8;
          else if (bits === 24) value = (bytes[at + 1] | (bytes[at + 2] << 8)) << 16 >> 16;
          else if (bits === 32) value = view.getInt32(at, true) >> 16;
          else throw new Error(`${bits}-bit WAVE samples are not supported.`);
          out[c][i] = value;
        }
      }
      return { sampleRate: format.sampleRate, channels: out };
    }
    offset = body + size + (size & 1);
  }
  throw new Error("WAVE file has no data chunk.");
}

export function nintendoAudioToWav(input) {
  const parsed = readNintendoAudio(input);
  return { parsed, wav: encodeWav(parsed.channels.map((channel) => channel.samples), parsed.sampleRate) };
}

export function signalToNoiseDb(reference, test) {
  let signal = 0; let noise = 0;
  for (let i = 0; i < reference.length; i += 1) {
    signal += reference[i] * reference[i];
    const diff = reference[i] - (test[i] || 0);
    noise += diff * diff;
  }
  return noise === 0 ? Infinity : 10 * Math.log10(signal / noise);
}
