// Switch Toolbox compression formats (Switch_Toolbox_Library/Compression).
// Pure-JS LZ family (Yaz0, Yay0, MIO0, LZ10, LZ11, Wii LZ77, LZSS) plus
// WebAssembly-backed Zlib/Gzip/Deflate, LZ4, LZ4F, LZMA and Zstandard
// (including the Kirby `.cmp` and MeshCodec `MCPK` wrappers).

const MAX_OUTPUT = 512 * 1024 * 1024;
const ascii = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));
const be32 = (bytes, at) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
const le32 = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

let runtime = null;
/** Provide the WASM codecs ({ inflate, deflate, lz4BlockDecompress, lz4BlockCompress, lz4FrameDecompress, lz4FrameCompress, lzmaDecompress, lzmaCompress, zstdDecompress, zstdCompress }). */
export function setCompressionRuntime(value) { runtime = value; }
function need(name) {
  if (!runtime?.[name]) throw new Error("The compression WebAssembly runtime is not initialized.");
  return runtime[name];
}

function checkSize(size, label) {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_OUTPUT) throw new Error(`${label} expands beyond the 512 MiB browser limit.`);
}

class ByteSink {
  constructor(size = 1024) { this.bytes = new Uint8Array(size); this.length = 0; }
  push(value) {
    if (this.length === this.bytes.length) { const next = new Uint8Array(this.bytes.length * 2); next.set(this.bytes); this.bytes = next; }
    this.bytes[this.length++] = value;
  }
  result() { return this.bytes.slice(0, this.length); }
}

/**
 * Greedy LZ77 match finder with 3-byte hash chains and one-step lazy matching.
 * Returns a list of tokens: { literal } or { length, distance } (distance ≥ 1).
 */
export function lzTokens(input, { minLength = 3, maxLength, maxDistance, minDistance = 1, chain = 96 }) {
  const size = input.length;
  const head = new Int32Array(1 << 16).fill(-1);
  const previous = new Int32Array(size).fill(-1);
  const hash = (at) => ((input[at] << 8) ^ (input[at + 1] << 4) ^ input[at + 2]) & 0xffff;
  const insert = (at) => { if (at + 2 < size) { const h = hash(at); previous[at] = head[h]; head[h] = at; } };
  const find = (at) => {
    if (at + minLength > size) return null;
    const limit = Math.min(maxLength, size - at);
    let best = null;
    let candidate = head[hash(at)];
    for (let steps = 0; candidate >= 0 && steps < chain; steps += 1, candidate = previous[candidate]) {
      const distance = at - candidate;
      if (distance > maxDistance) break;
      if (distance < minDistance) continue;
      let length = 0;
      while (length < limit && input[candidate + length] === input[at + length]) length += 1;
      if (length >= minLength && (!best || length > best.length)) {
        best = { length, distance };
        if (length === limit) break;
      }
    }
    return best;
  };
  const tokens = [];
  let at = 0;
  while (at < size) {
    const match = find(at);
    insert(at);
    if (!match) { tokens.push({ literal: input[at] }); at += 1; continue; }
    if (match.length < maxLength && at + 1 < size) {
      const next = find(at + 1);
      if (next && next.length > match.length + 1) { tokens.push({ literal: input[at] }); at += 1; continue; }
    }
    tokens.push(match);
    for (let k = 1; k < match.length; k += 1) insert(at + k);
    at += match.length;
  }
  return tokens;
}

function copyMatch(output, at, distance, length, label) {
  const from = at - distance;
  if (from < 0 || at + length > output.length) throw new Error(`${label} contains an invalid back-reference.`);
  for (let k = 0; k < length; k += 1) output[at + k] = output[from + k];
}

// ---- Yaz0 ----
export function yaz0Decompress(bytes) {
  if (ascii(bytes, 0, 4) !== "Yaz0") throw new Error("Missing Yaz0 header.");
  const size = be32(bytes, 4);
  checkSize(size, "Yaz0 data");
  const output = new Uint8Array(size);
  let src = 16; let dst = 0;
  while (dst < size) {
    if (src >= bytes.length) throw new Error("The Yaz0 stream is truncated.");
    const control = bytes[src++];
    for (let bit = 7; bit >= 0 && dst < size; bit -= 1) {
      if (control & (1 << bit)) { output[dst++] = bytes[src++]; continue; }
      const b0 = bytes[src++]; const b1 = bytes[src++];
      const distance = (((b0 & 0xf) << 8) | b1) + 1;
      const length = b0 >> 4 ? (b0 >> 4) + 2 : bytes[src++] + 0x12;
      copyMatch(output, dst, distance, length, "Yaz0");
      dst += length;
    }
  }
  return output;
}

export function yaz0Compress(input, { alignment = 0 } = {}) {
  const out = new ByteSink(input.length / 2 + 64);
  for (const c of "Yaz0") out.push(c.charCodeAt(0));
  [24, 16, 8, 0].forEach((shift) => out.push((input.length >>> shift) & 0xff));
  [24, 16, 8, 0].forEach((shift) => out.push((alignment >>> shift) & 0xff));
  for (let k = 0; k < 4; k += 1) out.push(0);
  const tokens = lzTokens(input, { maxLength: 0x111, maxDistance: 0x1000 });
  for (let t = 0; t < tokens.length; t += 8) {
    const group = tokens.slice(t, t + 8);
    let control = 0;
    group.forEach((token, bit) => { if (token.literal !== undefined) control |= 0x80 >> bit; });
    out.push(control);
    for (const token of group) {
      if (token.literal !== undefined) { out.push(token.literal); continue; }
      const d = token.distance - 1;
      if (token.length < 0x12) { out.push(((token.length - 2) << 4) | (d >> 8)); out.push(d & 0xff); }
      else { out.push(d >> 8); out.push(d & 0xff); out.push(token.length - 0x12); }
    }
  }
  return out.result();
}

// ---- Yay0 / MIO0 (split mask, link and literal streams) ----
function splitDecompress(bytes, magic, extended) {
  if (ascii(bytes, 0, 4) !== magic) throw new Error(`Missing ${magic} header.`);
  const size = be32(bytes, 4);
  checkSize(size, `${magic} data`);
  let links = be32(bytes, 8);
  let chunks = be32(bytes, 12);
  let mask = 16;
  const output = new Uint8Array(size);
  let dst = 0; let bits = 0; let word = 0;
  while (dst < size) {
    if (!bits) { if (mask + 4 > bytes.length) throw new Error(`The ${magic} stream is truncated.`); word = be32(bytes, mask); mask += 4; bits = 32; }
    if (word & 0x80000000) { output[dst++] = bytes[chunks++]; }
    else {
      const link = (bytes[links] << 8) | bytes[links + 1];
      links += 2;
      const distance = (link & 0xfff) + 1;
      let length;
      if (extended) length = link >> 12 ? (link >> 12) + 2 : bytes[chunks++] + 0x12;
      else length = (link >> 12) + 3;
      copyMatch(output, dst, distance, length, magic);
      dst += length;
    }
    word = (word << 1) >>> 0;
    bits -= 1;
  }
  return output;
}

function splitCompress(input, magic, extended) {
  const tokens = lzTokens(input, { maxLength: extended ? 0x111 : 18, maxDistance: 0x1000 });
  const masks = []; const links = []; const chunks = [];
  let word = 0; let bits = 0;
  for (const token of tokens) {
    if (token.literal !== undefined) { word |= 1 << (31 - bits); chunks.push(token.literal); }
    else {
      const d = token.distance - 1;
      if (!extended) links.push(((token.length - 3) << 4) | (d >> 8), d & 0xff);
      else if (token.length < 0x12) links.push(((token.length - 2) << 4) | (d >> 8), d & 0xff);
      else { links.push(d >> 8, d & 0xff); chunks.push(token.length - 0x12); }
    }
    bits += 1;
    if (bits === 32) { masks.push(word >>> 0); word = 0; bits = 0; }
  }
  if (bits) masks.push(word >>> 0);
  const linkOffset = 16 + masks.length * 4;
  const chunkOffset = linkOffset + links.length;
  const output = new Uint8Array(chunkOffset + chunks.length);
  const view = new DataView(output.buffer);
  output.set([...magic].map((c) => c.charCodeAt(0)));
  view.setUint32(4, input.length);
  view.setUint32(8, linkOffset);
  view.setUint32(12, chunkOffset);
  masks.forEach((value, k) => view.setUint32(16 + k * 4, value));
  output.set(links, linkOffset);
  output.set(chunks, chunkOffset);
  return output;
}

export const yay0Decompress = (bytes) => splitDecompress(bytes, "Yay0", true);
export const yay0Compress = (input) => splitCompress(input, "Yay0", true);
export const mio0Decompress = (bytes) => splitDecompress(bytes, "MIO0", false);
export const mio0Compress = (input) => splitCompress(input, "MIO0", false);

// ---- Nintendo LZ10 / LZ11 ----
export function nintendoLzDecompress(bytes, start = 0) {
  const type = bytes[start];
  if (type !== 0x10 && type !== 0x11) throw new Error("Missing Nintendo LZ10/LZ11 header.");
  let size = bytes[start + 1] | (bytes[start + 2] << 8) | (bytes[start + 3] << 16);
  let src = start + 4;
  if (!size) { size = le32(bytes, src); src += 4; }
  checkSize(size, "Nintendo LZ data");
  const output = new Uint8Array(size);
  let dst = 0;
  const read = () => { if (src >= bytes.length) throw new Error("The Nintendo LZ stream is truncated."); return bytes[src++]; };
  while (dst < size) {
    const flags = read();
    for (let bit = 7; bit >= 0 && dst < size; bit -= 1) {
      if (!(flags & (1 << bit))) { output[dst++] = read(); continue; }
      let length; let distance;
      const b0 = read();
      if (type === 0x10) {
        const b1 = read();
        length = (b0 >> 4) + 3;
        distance = (((b0 & 0xf) << 8) | b1) + 1;
      } else if (b0 >> 4 === 0) {
        const b1 = read(); const b2 = read();
        length = (((b0 & 0xf) << 4) | (b1 >> 4)) + 0x11;
        distance = (((b1 & 0xf) << 8) | b2) + 1;
      } else if (b0 >> 4 === 1) {
        const b1 = read(); const b2 = read(); const b3 = read();
        length = (((b0 & 0xf) << 12) | (b1 << 4) | (b2 >> 4)) + 0x111;
        distance = (((b2 & 0xf) << 8) | b3) + 1;
      } else {
        const b1 = read();
        length = (b0 >> 4) + 1;
        distance = (((b0 & 0xf) << 8) | b1) + 1;
      }
      length = Math.min(length, size - dst);
      copyMatch(output, dst, distance, length, "Nintendo LZ");
      dst += length;
    }
  }
  return { data: output, end: src };
}

export function nintendoLzCompress(input, type = 0x10) {
  const out = new ByteSink(input.length / 2 + 16);
  out.push(type);
  if (input.length <= 0xffffff) [0, 8, 16].forEach((shift) => out.push((input.length >>> shift) & 0xff));
  else { out.push(0); out.push(0); out.push(0); [0, 8, 16, 24].forEach((shift) => out.push((input.length >>> shift) & 0xff)); }
  // Distance ≥ 2 keeps the stream safe for hardware decoders that read 16 bits at a time (VRAM-safe).
  const tokens = lzTokens(input, { maxLength: type === 0x10 ? 18 : 0x10110, maxDistance: 0x1000, minDistance: 2 });
  for (let t = 0; t < tokens.length; t += 8) {
    const group = tokens.slice(t, t + 8);
    let flags = 0;
    group.forEach((token, bit) => { if (token.literal === undefined) flags |= 0x80 >> bit; });
    out.push(flags);
    for (const token of group) {
      if (token.literal !== undefined) { out.push(token.literal); continue; }
      const d = token.distance - 1;
      const { length } = token;
      if (type === 0x10) { out.push(((length - 3) << 4) | (d >> 8)); out.push(d & 0xff); }
      else if (length <= 0x10) { out.push(((length - 1) << 4) | (d >> 8)); out.push(d & 0xff); }
      else if (length <= 0x110) {
        const l = length - 0x11;
        out.push(l >> 4); out.push(((l & 0xf) << 4) | (d >> 8)); out.push(d & 0xff);
      } else {
        const l = length - 0x111;
        out.push(0x10 | (l >> 12)); out.push((l >> 4) & 0xff); out.push(((l & 0xf) << 4) | (d >> 8)); out.push(d & 0xff);
      }
    }
  }
  while (out.length % 4) out.push(0);
  return out.result();
}

// ---- LZSS ("LzS\x01" header or 4-byte size prefix; 4 KiB ring buffer starting at 0xFEE) ----
export function lzssDecompress(bytes) {
  const hasMagic = ascii(bytes, 0, 4) === "LzS\x01";
  const size = hasMagic ? le32(bytes, 8) : le32(bytes, 0);
  checkSize(size, "LZSS data");
  if (hasMagic && le32(bytes, 12) + 0x10 !== bytes.length) throw new Error("The LZSS compressed size does not match the file size.");
  const ring = new Uint8Array(4096);
  const output = new Uint8Array(size);
  let write = 0xfee; let dst = 0; let src = hasMagic ? 0x10 : 4;
  while (src < bytes.length && dst < size) {
    let flags = bytes[src++];
    for (let bit = 0; bit < 8 && src < bytes.length && dst < size; bit += 1, flags >>= 1) {
      if (flags & 1) { output[dst++] = ring[write] = bytes[src++]; write = (write + 1) & 0xfff; continue; }
      let read = bytes[src] | ((bytes[src + 1] & 0xf0) << 4);
      const length = (bytes[src + 1] & 0x0f) + 3;
      src += 2;
      for (let k = 0; k < length && dst < size; k += 1) {
        output[dst++] = ring[write] = ring[read];
        read = (read + 1) & 0xfff; write = (write + 1) & 0xfff;
      }
    }
  }
  if (dst !== size) throw new Error(`LZSS produced ${dst} bytes, expected ${size}.`);
  return output;
}

export function lzssCompress(input, { magic = true, unknown = 0 } = {}) {
  const tokens = lzTokens(input, { maxLength: 18, maxDistance: 4096 - 18 });
  const body = new ByteSink(input.length + 16);
  for (let t = 0, position = 0; t < tokens.length; t += 8) {
    const group = tokens.slice(t, t + 8);
    let flags = 0;
    group.forEach((token, bit) => { if (token.literal !== undefined) flags |= 1 << bit; });
    body.push(flags);
    for (const token of group) {
      if (token.literal !== undefined) { body.push(token.literal); position += 1; continue; }
      const ringIndex = (0xfee + position - token.distance) & 0xfff;
      body.push(ringIndex & 0xff);
      body.push(((ringIndex >> 4) & 0xf0) | (token.length - 3));
      position += token.length;
    }
  }
  const stream = body.result();
  const header = magic ? 16 : 4;
  const output = new Uint8Array(header + stream.length);
  const view = new DataView(output.buffer);
  if (magic) {
    output.set([0x4c, 0x7a, 0x53, 0x01]);
    view.setUint32(4, unknown, true);
    view.setUint32(8, input.length, true);
    view.setUint32(12, stream.length, true);
  } else view.setUint32(0, input.length, true);
  output.set(stream, header);
  return output;
}

// ---- Registry used by Switch WebBox ----

const ZSTD_MAGIC = 0xfd2fb528;
const LZ4F_MAGIC = 0x184d2204;

/** Every compression Switch Toolbox handles, in detection order. */
export const COMPRESSION_FORMATS = [
  {
    id: "yaz0", label: "Yaz0", extensions: [".yaz0", ".szs"],
    detect: (b) => ascii(b, 0, 4) === "Yaz0",
    decompress: (b) => ({ data: yaz0Decompress(b), state: { alignment: be32(b, 8) } }),
    compress: (d, s) => yaz0Compress(d, { alignment: s?.alignment || 0 }),
  },
  { id: "yay0", label: "Yay0", extensions: [".yay0"], detect: (b) => ascii(b, 0, 4) === "Yay0",
    decompress: (b) => ({ data: yay0Decompress(b) }), compress: (d) => yay0Compress(d) },
  { id: "mio0", label: "MIO0", extensions: [".mio0"], detect: (b) => ascii(b, 0, 4) === "MIO0",
    decompress: (b) => ({ data: mio0Decompress(b) }), compress: (d) => mio0Compress(d) },
  {
    id: "zstd", label: "Zstandard", extensions: [".zs", ".zst", ".zstd"],
    detect: (b) => b.length >= 4 && le32(b, 0) === ZSTD_MAGIC,
    decompress: (b) => ({ data: need("zstdDecompress")(b, 0) }), compress: (d) => need("zstdCompress")(d),
  },
  {
    id: "zstd-kirby", label: "Zstandard (Kirby .cmp)", extensions: [".cmp"],
    detect: (b) => b.length >= 12 && le32(b, 4) === ZSTD_MAGIC,
    decompress: (b) => ({ data: need("zstdDecompress")(b.subarray(4), le32(b, 0)) }),
    compress: (d) => prefixSize(d.length, need("zstdCompress")(d)),
  },
  {
    id: "meshcodec", label: "MeshCodec (MCPK)", extensions: [".mc"],
    detect: (b) => ascii(b, 0, 4) === "MCPK",
    decompress: (b) => {
      const flags = le32(b, 8);
      const size = (flags >>> 5) * 2 ** (flags & 0xf);
      checkSize(size, "MeshCodec data");
      // MCPK stores a magicless Zstandard frame; restoring the magic makes it a standard frame.
      const frame = new Uint8Array(b.length - 0xc + 4);
      new DataView(frame.buffer).setUint32(0, ZSTD_MAGIC, true);
      frame.set(b.subarray(0xc), 4);
      return { data: need("zstdDecompress")(frame, 0).subarray(0, size), state: { version: b.slice(4, 8) } };
    },
    compress: (d, s) => {
      const frame = need("zstdCompress")(d);
      const output = new Uint8Array(0xc + frame.length - 4);
      const view = new DataView(output.buffer);
      output.set([0x4d, 0x43, 0x50, 0x4b]);
      output.set(s?.version || [1, 1, 0, 0], 4);
      const aligned = Math.ceil(d.length / 0x1000) * 0x1000;
      view.setUint32(8, ((aligned >>> 12) << 5) + 0xc, true);
      output.set(frame.subarray(4), 0xc);
      return output;
    },
  },
  {
    id: "lz4f", label: "LZ4 frame (size-prefixed .cmp)", extensions: [".cmp", ".cmpbin", ".lz4f"],
    detect: (b) => b.length >= 12 && le32(b, 4) === LZ4F_MAGIC,
    decompress: (b) => ({ data: need("lz4FrameDecompress")(b.subarray(4), MAX_OUTPUT) }),
    compress: (d) => prefixSize(d.length, need("lz4FrameCompress")(d)),
  },
  {
    id: "lz4", label: "LZ4 frame", extensions: [".lz4"],
    detect: (b) => b.length >= 8 && le32(b, 0) === LZ4F_MAGIC,
    decompress: (b) => ({ data: need("lz4FrameDecompress")(b, MAX_OUTPUT) }), compress: (d) => need("lz4FrameCompress")(d),
  },
  {
    id: "zcmp", label: "ZCMP", extensions: [".cmp"], detect: (b) => ascii(b, 0, 4) === "ZCMP",
    decompress: (b) => {
      // Switch Toolbox inflates a raw Deflate stream at 0x82 (after a zlib header at 0x80).
      return { data: need("inflate")(b.subarray(130), "deflate", MAX_OUTPUT), state: { header: b.slice(0, 130) } };
    },
    compress: (d, s) => {
      const stream = need("deflate")(d, "deflate");
      const header = s?.header || Object.assign(new Uint8Array(130), { 0: 0x5a, 1: 0x43, 2: 0x4d, 3: 0x50, 128: 0x78, 129: 0xda });
      const output = new Uint8Array(header.length + stream.length);
      output.set(header); output.set(stream, header.length);
      return output;
    },
  },
  {
    id: "lzss", label: "LZSS", extensions: [".lzs", ".lzss"],
    detect: (b, name) => ascii(b, 0, 4) === "LzS\x01" || /\.lzss?$/i.test(name),
    decompress: (b) => ({ data: lzssDecompress(b), state: { magic: ascii(b, 0, 4) === "LzS\x01", unknown: le32(b, 4) } }),
    compress: (d, s) => lzssCompress(d, { magic: s?.magic ?? true, unknown: s?.unknown || 0 }),
  },
  {
    id: "lz77-wii", label: "LZ77 (Wii .lz, LZ11)", extensions: [".lz"],
    detect: (b, name) => /\.lz$/i.test(name) && b.length >= 16 && b[12] === 0x11,
    decompress: (b) => ({ data: nintendoLzDecompress(b, 12).data, state: { header: b.slice(0, 12) } }),
    compress: (d, s) => { const body = nintendoLzCompress(d, 0x11); const out = new Uint8Array(12 + body.length); out.set(s?.header || new Uint8Array(12)); out.set(body, 12); return out; },
  },
  {
    id: "lz77-magic", label: "LZ77 (\"LZ77\" + LZ10)", extensions: [".lz77"],
    detect: (b) => ascii(b, 0, 4) === "LZ77" && b[4] === 0x10,
    decompress: (b) => ({ data: nintendoLzDecompress(b, 4).data }),
    compress: (d) => { const body = nintendoLzCompress(d, 0x10); const out = new Uint8Array(4 + body.length); out.set([0x4c, 0x5a, 0x37, 0x37]); out.set(body, 4); return out; },
  },
  {
    id: "gzip", label: "Gzip", extensions: [".gz", ".gzip"],
    detect: (b) => b[0] === 0x1f && b[1] === 0x8b,
    decompress: (b) => ({ data: need("inflate")(b, "gzip", MAX_OUTPUT) }), compress: (d) => need("deflate")(d, "gzip"),
  },
  {
    id: "zlib", label: "Zlib", extensions: [".z", ".zlib"],
    detect: (b, name) => b.length > 2 && (b[0] & 0x0f) === 8 && ((b[0] << 8) | b[1]) % 31 === 0 && (/\.(z|zlib)$/i.test(name) || [0x01, 0x5e, 0x9c, 0xda].includes(b[1])),
    decompress: (b) => ({ data: need("inflate")(b, "zlib", MAX_OUTPUT) }), compress: (d) => need("deflate")(d, "zlib"),
  },
  {
    id: "lzma", label: "LZMA", extensions: [".lzma"],
    detect: (b, name) => /\.lzma$/i.test(name) && b.length >= 13 && b[0] < 225,
    decompress: (b) => ({ data: need("lzmaDecompress")(b, MAX_OUTPUT) }), compress: (d) => need("lzmaCompress")(d),
  },
  {
    id: "lz10", label: "Nintendo LZ10", extensions: [".lz10", ".cmp", ".lz"],
    detect: (b, name) => b[0] === 0x10 && /\.(lz10|lz|cmp)$/i.test(name),
    decompress: (b) => ({ data: nintendoLzDecompress(b).data }), compress: (d) => nintendoLzCompress(d, 0x10),
  },
  {
    id: "lz11", label: "Nintendo LZ11", extensions: [".lz11", ".cmp", ".lz"],
    detect: (b, name) => b[0] === 0x11 && /\.(lz11|lz|cmp)$/i.test(name),
    decompress: (b) => ({ data: nintendoLzDecompress(b).data }), compress: (d) => nintendoLzCompress(d, 0x11),
  },
];

function prefixSize(size, payload) {
  const output = new Uint8Array(4 + payload.length);
  new DataView(output.buffer).setUint32(0, size, true);
  output.set(payload, 4);
  return output;
}

export function compressionById(id) {
  const format = COMPRESSION_FORMATS.find((item) => item.id === id);
  if (!format) throw new Error(`Unknown compression ${id}.`);
  return format;
}

/** Detect a compression wrapper (magic first, then extension-guarded formats). */
export function detectCompression(bytes, fileName = "") {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return null;
  return COMPRESSION_FORMATS.find((format) => {
    try { return format.detect(bytes, fileName); } catch { return false; }
  }) || null;
}

/** Name of the decompressed file: strips a compression-only extension (`.szs` keeps a `.sarc` hint). */
export function decompressedName(fileName, format) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".szs")) return `${fileName.slice(0, -4)}.sarc`;
  for (const extension of [...format.extensions].sort((a, b) => b.length - a.length)) {
    if (lower.endsWith(extension) && fileName.length > extension.length) {
      const stem = fileName.slice(0, -extension.length);
      return stem.includes(".") ? stem : `${stem}.bin`;
    }
  }
  return `${fileName}.dec`;
}
