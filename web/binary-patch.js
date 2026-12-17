// Optional binary patches: BPS (beat) and VCDIFF/xdelta3 creation and
// application. These sit alongside full-file exports and never replace them.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes, initial = 0) {
  let crc = ~initial >>> 0;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

export function adler32(bytes) {
  let a = 1; let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

class ByteWriter {
  constructor(size = 1024) { this.bytes = new Uint8Array(size); this.length = 0; }
  ensure(extra) {
    if (this.length + extra <= this.bytes.length) return;
    let size = this.bytes.length * 2;
    while (size < this.length + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.bytes.subarray(0, this.length));
    this.bytes = next;
  }
  byte(value) { this.ensure(1); this.bytes[this.length++] = value; }
  write(data) { this.ensure(data.length); this.bytes.set(data, this.length); this.length += data.length; }
  u32le(value) { this.byte(value & 0xff); this.byte((value >>> 8) & 0xff); this.byte((value >>> 16) & 0xff); this.byte((value >>> 24) & 0xff); }
  result() { return this.bytes.slice(0, this.length); }
}

// Shared block matcher: finds copy candidates from a hash of 8-byte windows.
const MATCH_KEY = 8;
function hashAt(bytes, i) {
  let h = 2166136261;
  for (let k = 0; k < MATCH_KEY; k += 1) h = Math.imul(h ^ bytes[i + k], 16777619);
  return h >>> 0;
}

function buildIndex(source, bits = 20) {
  const table = new Int32Array(1 << bits).fill(-1);
  const mask = (1 << bits) - 1;
  for (let i = 0; i + MATCH_KEY <= source.length; i += 1) table[hashAt(source, i) & mask] = i;
  return { table, mask };
}

function matchLength(a, ai, b, bi) {
  let length = 0;
  while (ai + length < a.length && bi + length < b.length && a[ai + length] === b[bi + length]) length += 1;
  return length;
}

/**
 * Splits target into operations: { type: "same", length } (bytes equal to the
 * source at the same offset), { type: "copy", from, length } (source copy) and
 * { type: "literal", start, length } (target bytes).
 */
function diffOperations(source, target) {
  const index = buildIndex(source);
  const ops = [];
  let literalStart = -1;
  const flush = (end) => {
    if (literalStart >= 0) ops.push({ type: "literal", start: literalStart, length: end - literalStart });
    literalStart = -1;
  };
  let i = 0;
  while (i < target.length) {
    const same = i < source.length ? matchLength(source, i, target, i) : 0;
    if (same >= 4) {
      flush(i);
      ops.push({ type: "same", length: same });
      i += same;
      continue;
    }
    if (i + MATCH_KEY <= target.length) {
      const candidate = index.table[hashAt(target, i) & index.mask];
      if (candidate >= 0) {
        const length = matchLength(source, candidate, target, i);
        if (length >= MATCH_KEY) {
          flush(i);
          ops.push({ type: "copy", from: candidate, length });
          i += length;
          continue;
        }
      }
    }
    if (literalStart < 0) literalStart = i;
    i += 1;
  }
  flush(target.length);
  return ops;
}

// ---------------------------------------------------------------- BPS

function bpsNumber(writer, value) {
  let data = value;
  for (;;) {
    const x = data % 128;
    data = Math.floor(data / 128);
    if (data === 0) { writer.byte(0x80 | x); break; }
    writer.byte(x);
    data -= 1;
  }
}

function bpsRead(bytes, state) {
  let data = 0;
  let shift = 1;
  for (;;) {
    if (state.offset >= bytes.length) throw new Error("BPS patch ends inside a number.");
    const x = bytes[state.offset++];
    data += (x & 0x7f) * shift;
    if (x & 0x80) break;
    shift *= 128;
    data += shift;
  }
  return data;
}

export function createBpsPatch(source, target, metadata = "") {
  const writer = new ByteWriter(Math.max(1024, target.length / 4));
  writer.write(new TextEncoder().encode("BPS1"));
  bpsNumber(writer, source.length);
  bpsNumber(writer, target.length);
  const meta = new TextEncoder().encode(metadata);
  bpsNumber(writer, meta.length);
  writer.write(meta);
  let sourceRelative = 0;
  let outputOffset = 0;
  for (const op of diffOperations(source, target)) {
    if (op.type === "same") {
      bpsNumber(writer, ((op.length - 1) * 4) + 0);
    } else if (op.type === "literal") {
      bpsNumber(writer, ((op.length - 1) * 4) + 1);
      writer.write(target.subarray(op.start, op.start + op.length));
    } else {
      bpsNumber(writer, ((op.length - 1) * 4) + 2);
      const delta = op.from - sourceRelative;
      bpsNumber(writer, (Math.abs(delta) * 2) + (delta < 0 ? 1 : 0));
      sourceRelative = op.from + op.length;
    }
    outputOffset += op.length;
  }
  if (outputOffset !== target.length) throw new Error("BPS encoder produced the wrong output length.");
  writer.u32le(crc32(source));
  writer.u32le(crc32(target));
  writer.u32le(crc32(writer.bytes.subarray(0, writer.length)));
  return writer.result();
}

export function applyBpsPatch(source, patch, { verify = true } = {}) {
  if (String.fromCharCode(...patch.subarray(0, 4)) !== "BPS1") throw new Error("This is not a BPS patch.");
  if (patch.length < 4 + 12) throw new Error("BPS patch is truncated.");
  const view = new DataView(patch.buffer, patch.byteOffset, patch.byteLength);
  const footer = patch.length - 12;
  const sourceCrc = view.getUint32(footer, true);
  const targetCrc = view.getUint32(footer + 4, true);
  const patchCrc = view.getUint32(footer + 8, true);
  if (verify && crc32(patch.subarray(0, footer + 8)) !== patchCrc) throw new Error("BPS patch checksum does not match; the patch is damaged.");
  const state = { offset: 4 };
  const sourceSize = bpsRead(patch, state);
  const targetSize = bpsRead(patch, state);
  const metaSize = bpsRead(patch, state);
  const metadata = new TextDecoder().decode(patch.subarray(state.offset, state.offset + metaSize));
  state.offset += metaSize;
  if (verify && (source.length !== sourceSize || crc32(source) !== sourceCrc)) {
    throw new Error("This BPS patch was made for a different source file (size or CRC32 mismatch).");
  }
  const output = new Uint8Array(targetSize);
  let outputOffset = 0;
  let sourceRelative = 0;
  let targetRelative = 0;
  while (state.offset < footer) {
    const data = bpsRead(patch, state);
    const command = data & 3;
    const length = Math.floor(data / 4) + 1;
    if (outputOffset + length > targetSize) throw new Error("BPS patch writes past the target size.");
    if (command === 0) {
      output.set(source.subarray(outputOffset, outputOffset + length), outputOffset);
    } else if (command === 1) {
      output.set(patch.subarray(state.offset, state.offset + length), outputOffset);
      state.offset += length;
    } else {
      const raw = bpsRead(patch, state);
      const delta = (raw & 1 ? -1 : 1) * Math.floor(raw / 2);
      if (command === 2) {
        sourceRelative += delta;
        output.set(source.subarray(sourceRelative, sourceRelative + length), outputOffset);
        sourceRelative += length;
      } else {
        targetRelative += delta;
        for (let i = 0; i < length; i += 1) output[outputOffset + i] = output[targetRelative++];
      }
    }
    outputOffset += length;
  }
  if (outputOffset !== targetSize) throw new Error("BPS patch did not produce the declared target size.");
  if (verify && crc32(output) !== targetCrc) throw new Error("Patched output CRC32 does not match the patch.");
  return { bytes: output, metadata };
}

// ---------------------------------------------------------------- VCDIFF

const VCD_SOURCE = 0x01;
const VCD_TARGET = 0x02;
const VCD_ADLER32 = 0x04;
const NOOP = 0; const ADD = 1; const RUN = 2; const COPY = 3;

function defaultCodeTable() {
  const table = [];
  const push = (t1, s1, m1, t2 = NOOP, s2 = 0, m2 = 0) => table.push({ t1, s1, m1, t2, s2, m2 });
  push(RUN, 0, 0);
  for (let size = 0; size <= 17; size += 1) push(ADD, size, 0);
  for (let mode = 0; mode < 9; mode += 1) {
    push(COPY, 0, mode);
    for (let size = 4; size <= 18; size += 1) push(COPY, size, mode);
  }
  for (let mode = 0; mode < 6; mode += 1) {
    for (let add = 1; add <= 4; add += 1) for (let copy = 4; copy <= 6; copy += 1) push(ADD, add, 0, COPY, copy, mode);
  }
  for (let mode = 6; mode < 9; mode += 1) for (let add = 1; add <= 4; add += 1) push(ADD, add, 0, COPY, 4, mode);
  for (let mode = 0; mode < 9; mode += 1) push(COPY, 4, mode, ADD, 1, 0);
  return table;
}
const CODE_TABLE = defaultCodeTable();

function vcdWriteInt(writer, value) {
  const groups = [];
  let rest = value;
  do { groups.unshift(rest % 128); rest = Math.floor(rest / 128); } while (rest > 0);
  groups.forEach((group, i) => writer.byte(i < groups.length - 1 ? group | 0x80 : group));
}

function vcdReadInt(bytes, state) {
  let value = 0;
  for (let i = 0; i < 9; i += 1) {
    if (state.offset >= bytes.length) throw new Error("VCDIFF data ends inside an integer.");
    const byte = bytes[state.offset++];
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) return value;
  }
  throw new Error("VCDIFF integer is too large.");
}

function vcdIntBytes(value) {
  const writer = new ByteWriter(8);
  vcdWriteInt(writer, value);
  return writer.result();
}

export function createVcdiffPatch(source, target, { checksum = true } = {}) {
  const data = new ByteWriter(1024);
  const inst = new ByteWriter(1024);
  const addr = new ByteWriter(1024);
  let position = 0;
  for (const op of diffOperations(source, target)) {
    if (op.type === "literal") {
      inst.byte(1); // ADD, size follows
      vcdWriteInt(inst, op.length);
      data.write(target.subarray(op.start, op.start + op.length));
    } else {
      inst.byte(19); // COPY mode 0 (VCD_SELF), size follows
      vcdWriteInt(inst, op.length);
      vcdWriteInt(addr, op.type === "same" ? position : op.from);
    }
    position += op.length;
  }
  const out = new ByteWriter(target.length / 4 + 64);
  out.write([0xd6, 0xc3, 0xc4, 0x00]);
  out.byte(0x00);
  out.byte(VCD_SOURCE | (checksum ? VCD_ADLER32 : 0));
  vcdWriteInt(out, source.length);
  vcdWriteInt(out, 0);
  const dataBytes = data.result();
  const instBytes = inst.result();
  const addrBytes = addr.result();
  const bodyLength = vcdIntBytes(target.length).length + 1
    + vcdIntBytes(dataBytes.length).length + vcdIntBytes(instBytes.length).length + vcdIntBytes(addrBytes.length).length
    + (checksum ? 4 : 0) + dataBytes.length + instBytes.length + addrBytes.length;
  vcdWriteInt(out, bodyLength);
  vcdWriteInt(out, target.length);
  out.byte(0);
  vcdWriteInt(out, dataBytes.length);
  vcdWriteInt(out, instBytes.length);
  vcdWriteInt(out, addrBytes.length);
  if (checksum) {
    const sum = adler32(target);
    out.write([(sum >>> 24) & 0xff, (sum >>> 16) & 0xff, (sum >>> 8) & 0xff, sum & 0xff]);
  }
  out.write(dataBytes); out.write(instBytes); out.write(addrBytes);
  return out.result();
}

export function applyVcdiffPatch(source, patch, { verify = true } = {}) {
  if (patch[0] !== 0xd6 || patch[1] !== 0xc3 || patch[2] !== 0xc4) throw new Error("This is not a VCDIFF / xdelta patch.");
  const state = { offset: 5 };
  const headerIndicator = patch[4];
  if (headerIndicator & 0x01) throw new Error("This xdelta patch uses secondary compression (e.g. LZMA/DJW), which is not supported; recreate it with `xdelta3 -S none`.");
  if (headerIndicator & 0x02) throw new Error("Custom VCDIFF code tables are not supported.");
  if (headerIndicator & 0x04) {
    const length = vcdReadInt(patch, state);
    state.offset += length;
  }
  const chunks = [];
  let total = 0;
  while (state.offset < patch.length) {
    const windowIndicator = patch[state.offset++];
    let segment = null;
    if (windowIndicator & (VCD_SOURCE | VCD_TARGET)) {
      const length = vcdReadInt(patch, state);
      const position = vcdReadInt(patch, state);
      segment = { length, position, fromTarget: Boolean(windowIndicator & VCD_TARGET) };
    }
    vcdReadInt(patch, state); // delta encoding length
    const windowLength = vcdReadInt(patch, state);
    const deltaIndicator = patch[state.offset++];
    if (deltaIndicator) throw new Error("Compressed VCDIFF sections are not supported.");
    const dataLength = vcdReadInt(patch, state);
    const instLength = vcdReadInt(patch, state);
    const addrLength = vcdReadInt(patch, state);
    let checksum = null;
    if (windowIndicator & VCD_ADLER32) {
      checksum = ((patch[state.offset] << 24) | (patch[state.offset + 1] << 16) | (patch[state.offset + 2] << 8) | patch[state.offset + 3]) >>> 0;
      state.offset += 4;
    }
    const dataStart = state.offset;
    const instStart = dataStart + dataLength;
    const addrStart = instStart + instLength;
    state.offset = addrStart + addrLength;
    if (state.offset > patch.length) throw new Error("VCDIFF window is truncated.");
    const previous = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { previous.set(chunk, offset); offset += chunk.length; }
    let segmentBytes = new Uint8Array(0);
    if (segment) {
      const base = segment.fromTarget ? previous : source;
      if (segment.position + segment.length > base.length) throw new Error("VCDIFF source segment is outside the source file.");
      segmentBytes = base.subarray(segment.position, segment.position + segment.length);
    }
    const out = new Uint8Array(windowLength);
    let here = 0;
    const d = { offset: dataStart };
    const ins = { offset: instStart };
    const ad = { offset: addrStart };
    const near = [0, 0, 0, 0];
    let nextSlot = 0;
    const same = new Array(3 * 256).fill(0);
    const decodeAddress = (mode) => {
      const position = segmentBytes.length + here;
      let address;
      if (mode === 0) address = vcdReadInt(patch, ad);
      else if (mode === 1) address = position - vcdReadInt(patch, ad);
      else if (mode < 6) address = near[mode - 2] + vcdReadInt(patch, ad);
      else address = same[(mode - 6) * 256 + patch[ad.offset++]];
      near[nextSlot] = address;
      nextSlot = (nextSlot + 1) % 4;
      same[address % (3 * 256)] = address;
      return address;
    };
    const execute = (type, size, mode) => {
      if (type === NOOP) return;
      if (size === 0) size = vcdReadInt(patch, ins);
      if (here + size > windowLength) throw new Error("VCDIFF instruction writes past the window.");
      if (type === ADD) {
        out.set(patch.subarray(d.offset, d.offset + size), here);
        d.offset += size;
      } else if (type === RUN) {
        out.fill(patch[d.offset++], here, here + size);
      } else {
        let address = decodeAddress(mode);
        for (let i = 0; i < size; i += 1, address += 1) {
          out[here + i] = address < segmentBytes.length ? segmentBytes[address] : out[address - segmentBytes.length];
        }
      }
      here += size;
    };
    while (ins.offset < addrStart) {
      const entry = CODE_TABLE[patch[ins.offset++]];
      execute(entry.t1, entry.s1, entry.m1);
      execute(entry.t2, entry.s2, entry.m2);
    }
    if (here !== windowLength) throw new Error("VCDIFF window produced the wrong length.");
    if (verify && checksum !== null && adler32(out) !== checksum) throw new Error("VCDIFF window checksum does not match.");
    chunks.push(out);
    total += out.length;
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return { bytes: result };
}

export function detectPatchFormat(patch) {
  if (String.fromCharCode(...patch.subarray(0, 4)) === "BPS1") return "bps";
  if (patch[0] === 0xd6 && patch[1] === 0xc3 && patch[2] === 0xc4) return "xdelta";
  return null;
}

export function applyPatch(source, patch) {
  const format = detectPatchFormat(patch);
  if (format === "bps") return applyBpsPatch(source, patch).bytes;
  if (format === "xdelta") return applyVcdiffPatch(source, patch).bytes;
  throw new Error("Unknown patch format; expected .bps or .xdelta (VCDIFF).");
}
