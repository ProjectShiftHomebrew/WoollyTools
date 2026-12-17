import { decodeDspAdpcm, dspByteCount, encodeDspAdpcm, encodeWav } from "./nintendo-audio.js";

const text = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
const align = (value, boundary) => Math.ceil(value / boundary) * boundary;
const NIBBLES_PER_SAMPLE_FRAME = 16;
const SAMPLES_PER_FRAME = 14;
const BYTES_PER_FRAME = 8;

function reader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const range = (offset, size, label) => {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > bytes.length) {
      throw new Error(`${label} is outside the audio file.`);
    }
  };
  return {
    u16(offset, label = "Audio field") { range(offset, 2, label); return view.getUint16(offset, false); },
    i16(offset, label = "Audio field") { range(offset, 2, label); return view.getInt16(offset, false); },
    u32(offset, label = "Audio field") { range(offset, 4, label); return view.getUint32(offset, false); },
    i32(offset, label = "Audio field") { range(offset, 4, label); return view.getInt32(offset, false); },
    range,
  };
}

function nibbleToSample(nibble) {
  const frame = Math.floor(nibble / NIBBLES_PER_SAMPLE_FRAME);
  const within = nibble % NIBBLES_PER_SAMPLE_FRAME;
  return frame * SAMPLES_PER_FRAME + Math.max(0, within - 2);
}

function sampleToNibble(sample) {
  return sample + Math.floor(sample / SAMPLES_PER_FRAME) * 2 + 2;
}

function readGcChannel(bytes, sampleCount, coefs, startContext) {
  const needed = dspByteCount(sampleCount);
  if (bytes.length < needed) throw new Error("GC-ADPCM channel ends before the declared sample count.");
  return decodeDspAdpcm(bytes.subarray(0, needed), sampleCount, coefs, {
    yn1: startContext.hist1,
    yn2: startContext.hist2,
  });
}

function interleave(channels, blockSize, paddedChannelLength) {
  const output = new Uint8Array(paddedChannelLength * channels.length);
  if (blockSize === 0) {
    channels.forEach((channel, index) => output.set(channel, index * paddedChannelLength));
    return output;
  }
  let sourceOffset = 0;
  let targetOffset = 0;
  while (sourceOffset < paddedChannelLength) {
    const count = Math.min(blockSize, paddedChannelLength - sourceOffset);
    for (const channel of channels) {
      output.set(channel.subarray(sourceOffset, sourceOffset + count), targetOffset);
      targetOffset += count;
    }
    sourceOffset += count;
  }
  return output;
}

function deinterleave(bytes, channelCount, blockSize, channelLength) {
  if (bytes.length < channelCount * channelLength) throw new Error("GC-ADPCM payload ends before all channel data.");
  const channels = Array.from({ length: channelCount }, () => new Uint8Array(channelLength));
  if (blockSize === 0) {
    channels.forEach((channel, index) => channel.set(bytes.subarray(index * channelLength, (index + 1) * channelLength)));
    return channels;
  }
  let sourceOffset = 0;
  let targetOffset = 0;
  while (targetOffset < channelLength) {
    const count = Math.min(blockSize, channelLength - targetOffset);
    for (const channel of channels) {
      channel.set(bytes.subarray(sourceOffset, sourceOffset + count), targetOffset);
      sourceOffset += count;
    }
    targetOffset += count;
  }
  return channels;
}

/** Parses and decodes Nintendo DSP-ADPCM IDSP files (GameCube/Wii). */
export function readIdsp(input, { metadataOnly = false } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (text(bytes, 0, 4) !== "IDSP") throw new Error("This is not an IDSP audio file.");
  const r = reader(bytes);
  r.range(0, 0x40, "IDSP header");
  const channelCount = r.u32(8, "IDSP channel count");
  const sampleRate = r.u32(12, "IDSP sample rate");
  const sampleCount = r.u32(16, "IDSP sample count");
  const loopStart = r.u32(20, "IDSP loop start");
  const loopEnd = r.u32(24, "IDSP loop end");
  const interleaveSize = r.u32(28, "IDSP interleave size");
  const headerSize = r.u32(32, "IDSP channel table offset");
  const channelInfoSize = r.u32(36, "IDSP channel record size");
  const audioDataOffset = r.u32(40, "IDSP audio offset");
  const audioDataLength = r.u32(44, "IDSP channel data size");
  if (channelCount < 1 || channelCount > 16 || sampleRate < 1 || sampleRate > 384_000 ||
      sampleCount < 1 || headerSize < 0x40 || channelInfoSize < 0x60 ||
      audioDataLength < dspByteCount(sampleCount) ||
      headerSize + channelCount * channelInfoSize > bytes.length ||
      audioDataOffset < headerSize + channelCount * channelInfoSize ||
      audioDataOffset + channelCount * audioDataLength > bytes.length) {
    throw new Error("IDSP header contains invalid channel, sample, or data ranges.");
  }
  if (loopStart > loopEnd || loopEnd > sampleCount) throw new Error("IDSP loop points are outside the declared sample range.");

  const channelsInfo = [];
  for (let channel = 0; channel < channelCount; channel += 1) {
    const base = headerSize + channel * channelInfoSize;
    r.range(base, 0x60, `IDSP channel ${channel} information`);
    const coefs = new Int16Array(16);
    for (let i = 0; i < coefs.length; i += 1) coefs[i] = r.i16(base + 0x1c + i * 2);
    channelsInfo.push({
      sampleCount: r.u32(base, `IDSP channel ${channel} sample count`),
      nibbleCount: r.u32(base + 4, `IDSP channel ${channel} nibble count`),
      sampleRate: r.u32(base + 8, `IDSP channel ${channel} sample rate`),
      looping: r.u16(base + 12, `IDSP channel ${channel} loop flag`) === 1,
      startAddress: r.u32(base + 16, `IDSP channel ${channel} loop start`),
      endAddress: r.u32(base + 20, `IDSP channel ${channel} loop end`),
      coefs,
      gain: r.i16(base + 0x3c, `IDSP channel ${channel} gain`),
      start: { predScale: r.i16(base + 0x3e), hist1: r.i16(base + 0x40), hist2: r.i16(base + 0x42) },
      loop: { predScale: r.i16(base + 0x44), hist1: r.i16(base + 0x46), hist2: r.i16(base + 0x48) },
    });
  }
  if (channelsInfo.some((channel) => channel.sampleCount !== sampleCount || channel.sampleRate !== sampleRate)) {
    throw new Error("IDSP channel sample counts or sample rates do not match the file header.");
  }
  const rawChannels = deinterleave(bytes.subarray(audioDataOffset, audioDataOffset + channelCount * audioDataLength),
    channelCount, interleaveSize, audioDataLength);
  const channels = channelsInfo.map((info, index) => ({
    info,
    samples: metadataOnly ? undefined : readGcChannel(rawChannels[index], sampleCount, info.coefs, info.start),
  }));
  return {
    kind: "IDSP", codec: "DSP-ADPCM", codecSupported: true, sampleRate, sampleCount, channelCount,
    looping: channelsInfo.some((channel) => channel.looping), loopStart, loopEnd,
    interleaveSize, audioDataLength, channels,
  };
}

/** Builds a big-endian IDSP file from equal-length PCM channels. */
export function buildIdspFile(channels, { sampleRate, looping = false, loopStart = 0, loopEnd, interleaveSize = 0x2000 } = {}) {
  if (!channels.length || channels.length > 16 || !sampleRate) throw new Error("IDSP requires PCM channels and a sample rate.");
  const sampleCount = channels[0].length;
  if (!sampleCount || channels.some((channel) => channel.length !== sampleCount)) throw new Error("IDSP channels must have the same nonzero sample count.");
  const resolvedLoopEnd = loopEnd ?? sampleCount;
  if (loopStart < 0 || resolvedLoopEnd > sampleCount || loopStart > resolvedLoopEnd) throw new RangeError("IDSP loop points are outside the sample range.");
  const blockSize = interleaveSize === 0 ? 0 : interleaveSize;
  if (blockSize !== 0 && blockSize % BYTES_PER_FRAME !== 0) throw new Error("IDSP interleave size must be a multiple of 8 bytes.");
  const encoded = channels.map((pcm) => encodeDspAdpcm(pcm, { loopStart }));
  const channelDataSize = blockSize ? align(dspByteCount(sampleCount), blockSize) : dspByteCount(sampleCount);
  const channelTableOffset = 0x40;
  const channelInfoSize = 0x60;
  const audioDataOffset = channelTableOffset + channels.length * channelInfoSize;
  const output = new Uint8Array(audioDataOffset + channelDataSize * channels.length);
  const view = new DataView(output.buffer);
  const putText = (offset, value) => output.set([...value].map((char) => char.charCodeAt(0)), offset);
  putText(0, "IDSP");
  view.setUint32(4, 0);
  [channels.length, sampleRate, sampleCount, looping ? loopStart : 0, looping ? resolvedLoopEnd : sampleCount,
    blockSize, channelTableOffset, channelInfoSize, audioDataOffset, channelDataSize].forEach((value, index) => view.setUint32(8 + index * 4, value));
  for (let channel = 0; channel < channels.length; channel += 1) {
    const base = channelTableOffset + channel * channelInfoSize;
    const encodedChannel = encoded[channel];
    view.setUint32(base, sampleCount);
    view.setUint32(base + 4, Math.ceil(sampleCount / SAMPLES_PER_FRAME) * NIBBLES_PER_SAMPLE_FRAME);
    view.setUint32(base + 8, sampleRate);
    view.setInt16(base + 12, looping ? 1 : 0);
    view.setUint32(base + 16, sampleToNibble(looping ? loopStart : 0));
    view.setUint32(base + 20, sampleToNibble(looping ? resolvedLoopEnd - 1 : sampleCount - 1));
    view.setUint32(base + 24, sampleToNibble(0));
    for (let i = 0; i < 16; i += 1) view.setInt16(base + 0x1c + i * 2, encodedChannel.coefs[i]);
    view.setInt16(base + 0x3c, 0);
    view.setInt16(base + 0x3e, encodedChannel.ps);
    view.setInt16(base + 0x40, encodedChannel.yn1);
    view.setInt16(base + 0x42, encodedChannel.yn2);
    view.setInt16(base + 0x44, encodedChannel.loopPs);
    view.setInt16(base + 0x46, encodedChannel.loopYn1);
    view.setInt16(base + 0x48, encodedChannel.loopYn2);
  }
  output.set(interleave(encoded.map((channel) => channel.data), blockSize, channelDataSize), audioDataOffset);
  return output;
}

function readGcContext(r, offset, label) {
  return { predScale: r.i16(offset, label), hist1: r.i16(offset + 2, label), hist2: r.i16(offset + 4, label) };
}

/** Parses and decodes Nintendo HPS block-streamed DSP-ADPCM files. */
export function readHps(input, { metadataOnly = false } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (text(bytes, 0, 8) !== " HALPST\0") throw new Error("This is not an HPS audio file (HALPST signature missing).");
  const r = reader(bytes);
  r.range(0, 16, "HPS header");
  const sampleRate = r.u32(8, "HPS sample rate");
  const channelCount = r.u32(12, "HPS channel count");
  if (sampleRate < 1 || sampleRate > 384_000 || channelCount < 1 || channelCount > 16) {
    throw new Error("HPS declares an invalid sample rate or channel count.");
  }
  const channelInfos = [];
  for (let channel = 0; channel < channelCount; channel += 1) {
    const base = 16 + channel * 0x38;
    r.range(base, 0x38, `HPS channel ${channel} header`);
    const coefs = new Int16Array(16);
    for (let i = 0; i < 16; i += 1) coefs[i] = r.i16(base + 16 + i * 2);
    const endAddress = r.u32(base + 8, `HPS channel ${channel} end address`);
    channelInfos.push({
      maxBlockSize: r.u32(base, `HPS channel ${channel} maximum block size`),
      endAddress,
      sampleCount: nibbleToSample(endAddress) + 1,
      coefs,
      gain: r.i16(base + 48),
      start: readGcContext(r, base + 50, `HPS channel ${channel} start context`),
    });
  }
  if (channelInfos.some((channel) => channel.sampleCount !== channelInfos[0].sampleCount)) {
    throw new Error("HPS channels have different declared sample counts.");
  }

  const firstBlock = align(Math.max(0x80, 16 + 0x38 * channelCount), 0x20);
  const blocks = [];
  const visited = new Set();
  let offset = firstBlock;
  let loopBlockOffset = -1;
  for (let index = 0; index < 65_536; index += 1) {
    if (offset < firstBlock || offset + 12 > bytes.length) throw new Error("HPS block pointer is outside the file.");
    if (visited.has(offset)) {
      loopBlockOffset = offset;
      break;
    }
    visited.add(offset);
    const size = r.u32(offset, `HPS block ${index} size`);
    const finalNibble = r.u32(offset + 4, `HPS block ${index} final nibble`);
    const nextOffset = r.i32(offset + 8, `HPS block ${index} next pointer`);
    if (!size || size % channelCount !== 0 || finalNibble > (size / channelCount) * 2 - 1) {
      throw new Error(`HPS block ${index} has invalid channel or nibble sizes.`);
    }
    const contextStart = offset + 12;
    r.range(contextStart, channelCount * 8, `HPS block ${index} channel contexts`);
    const dataStart = align(contextStart + channelCount * 8, 0x20);
    const perChannelSize = size / channelCount;
    const audioBytes = Math.floor((finalNibble + 2) / 2);
    if (audioBytes > perChannelSize) throw new Error(`HPS block ${index} audio exceeds its declared channel block.`);
    const audioEnd = dataStart + (channelCount - 1) * perChannelSize + audioBytes;
    r.range(dataStart, audioEnd - dataStart, `HPS block ${index} audio`);
    const blockChannels = [];
    for (let channel = 0; channel < channelCount; channel += 1) {
      const context = readGcContext(r, contextStart + channel * 8, `HPS block ${index} context`);
      blockChannels.push({ context, data: bytes.slice(dataStart + channel * perChannelSize, dataStart + channel * perChannelSize + audioBytes) });
    }
    blocks.push({ offset, size, finalNibble, nextOffset, channels: blockChannels, audioBytes });
    if (nextOffset === -1) break;
    if (nextOffset < 0 || nextOffset >= bytes.length) throw new Error(`HPS block ${index} has an invalid next-block pointer.`);
    if (nextOffset <= offset) {
      if (visited.has(nextOffset)) { loopBlockOffset = nextOffset; break; }
      throw new Error(`HPS block ${index} points backward to an unknown block.`);
    }
    offset = nextOffset;
    if (index === 65_535) throw new Error("HPS contains too many linked blocks.");
  }
  if (!blocks.length) throw new Error("HPS contains no audio blocks.");
  const channels = channelInfos.map((info, channel) => {
    const data = new Uint8Array(blocks.reduce((sum, block) => sum + block.channels[channel].data.length, 0));
    let cursor = 0;
    for (const block of blocks) { data.set(block.channels[channel].data, cursor); cursor += block.channels[channel].data.length; }
    return { info, samples: metadataOnly ? undefined : readGcChannel(data, info.sampleCount, info.coefs, info.start) };
  });
  const loopIndex = loopBlockOffset < 0 ? -1 : blocks.findIndex((block) => block.offset === loopBlockOffset);
  const loopStart = loopIndex < 0 ? 0 : blocks.slice(0, loopIndex).reduce((sum, block) => sum + Math.floor((block.finalNibble + 1) / 16) * SAMPLES_PER_FRAME, 0);
  return {
    kind: "HPS", codec: "DSP-ADPCM", codecSupported: true, sampleRate, sampleCount: channelInfos[0].sampleCount,
    channelCount, looping: loopIndex >= 0, loopStart, loopEnd: channelInfos[0].sampleCount, blocks, channels,
  };
}

/** Builds an HPS stream with aligned 0x10000-byte aggregate blocks. */
export function buildHpsFile(channels, { sampleRate, looping = false, loopStart = 0 } = {}) {
  if (!channels.length || channels.length > 16 || !sampleRate) throw new Error("HPS requires PCM channels and a sample rate.");
  const sampleCount = channels[0].length;
  if (!sampleCount || channels.some((channel) => channel.length !== sampleCount)) throw new Error("HPS channels must have the same nonzero sample count.");
  if (loopStart < 0 || loopStart >= sampleCount) throw new RangeError("HPS loop start is outside the sample range.");
  const bytesPerChannelBlock = Math.floor(0x10000 / channels.length / 0x20) * 0x20;
  const samplesPerBlock = bytesPerChannelBlock / BYTES_PER_FRAME * SAMPLES_PER_FRAME;
  if (looping && loopStart % samplesPerBlock !== 0) throw new Error(`HPS loop start must align to a ${samplesPerBlock}-sample block boundary.`);
  const encoded = channels.map((pcm) => encodeDspAdpcm(pcm, { loopStart }));
  const totalChannelBytes = dspByteCount(sampleCount);
  const blockCount = Math.ceil(totalChannelBytes / bytesPerChannelBlock);
  const headerSize = align(Math.max(0x80, 16 + 0x38 * channels.length), 0x20);
  const blocks = [];
  let cursor = headerSize;
  for (let i = 0; i < blockCount; i += 1) {
    const sourceOffset = i * bytesPerChannelBlock;
    const channelBytes = Math.min(bytesPerChannelBlock, totalChannelBytes - sourceOffset);
    const paddedChannelBytes = align(channelBytes, 0x20);
    const blockSize = paddedChannelBytes * channels.length;
    const headerBytes = align(12 + 8 * channels.length, 0x20);
    blocks.push({ offset: cursor, sourceOffset, channelBytes, paddedChannelBytes, size: blockSize, headerBytes, totalSize: headerBytes + blockSize });
    cursor += headerBytes + blockSize;
  }
  const loopBlock = looping ? Math.floor((loopStart / SAMPLES_PER_FRAME * BYTES_PER_FRAME) / bytesPerChannelBlock) : -1;
  const output = new Uint8Array(cursor);
  const view = new DataView(output.buffer);
  output.set(new TextEncoder().encode(" HALPST\0"), 0);
  view.setUint32(8, sampleRate);
  view.setUint32(12, channels.length);
  for (let c = 0; c < channels.length; c += 1) {
    const base = 16 + c * 0x38;
    const value = encoded[c];
    view.setUint32(base, 0x10000);
    view.setUint32(base + 4, sampleToNibble(0));
    view.setUint32(base + 8, sampleToNibble(sampleCount - 1));
    view.setUint32(base + 12, sampleToNibble(0));
    for (let i = 0; i < 16; i += 1) view.setInt16(base + 16 + i * 2, value.coefs[i]);
    view.setInt16(base + 48, 0);
    view.setInt16(base + 50, value.ps);
    view.setInt16(base + 52, value.yn1);
    view.setInt16(base + 54, value.yn2);
  }
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const last = i === blocks.length - 1;
    const startNibble = Math.floor(block.sourceOffset / BYTES_PER_FRAME) * NIBBLES_PER_SAMPLE_FRAME;
    const endNibble = Math.min(Math.ceil(sampleCount / SAMPLES_PER_FRAME) * NIBBLES_PER_SAMPLE_FRAME, startNibble + block.channelBytes / BYTES_PER_FRAME * NIBBLES_PER_SAMPLE_FRAME) - 1;
    const nextOffset = last ? (looping ? blocks[loopBlock].offset : -1) : blocks[i + 1].offset;
    view.setUint32(block.offset, block.size);
    view.setUint32(block.offset + 4, endNibble - startNibble);
    view.setInt32(block.offset + 8, nextOffset);
    for (let c = 0; c < channels.length; c += 1) {
      const contextOffset = block.offset + 12 + c * 8;
      const sampleBefore = Math.max(0, Math.floor(block.sourceOffset / BYTES_PER_FRAME) * SAMPLES_PER_FRAME);
      const value = encoded[c];
      view.setInt16(contextOffset, sampleBefore === 0 ? value.ps : value.data[block.sourceOffset] || 0);
      view.setInt16(contextOffset + 2, sampleBefore > 0 ? channels[c][sampleBefore - 1] : 0);
      view.setInt16(contextOffset + 4, sampleBefore > 1 ? channels[c][sampleBefore - 2] : 0);
      view.setInt16(contextOffset + 6, 0);
      const dataOffset = block.offset + block.headerBytes + c * block.paddedChannelBytes;
      output.set(value.data.subarray(block.sourceOffset, block.sourceOffset + block.channelBytes), dataOffset);
    }
  }
  return output;
}

export function isGcAudio(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  return text(bytes, 0, 4) === "IDSP" || text(bytes, 0, 8) === " HALPST\0";
}

export function readGcAudio(input, options) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (text(bytes, 0, 4) === "IDSP") return readIdsp(bytes, options);
  if (text(bytes, 0, 8) === " HALPST\0") return readHps(bytes, options);
  throw new Error(`Unsupported GameCube/Wii audio signature ${JSON.stringify(text(bytes, 0, 4))}.`);
}

/** Decodes IDSP/HPS to PCM WAV and keeps the safe source stem for the output name. */
export function gcAudioToWav(input, sourceName = "audio") {
  const parsed = readGcAudio(input);
  const leaf = String(sourceName).replace(/\\/g, "/").split("/").pop() || "audio";
  const stem = leaf.replace(/\.[^.]*$/, "").replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "") || "audio";
  return {
    name: `${stem}.wav`,
    parsed,
    wav: encodeWav(parsed.channels.map((channel) => channel.samples), parsed.sampleRate),
  };
}
