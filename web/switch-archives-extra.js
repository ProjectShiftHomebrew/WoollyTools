// Additional Switch Toolbox archive formats (File_Format_Library/FileFormats/Archives):
// NARC, RARC/CRAR, DARC, TMPK, VIBS, ME01/SA01, APAK, PKG (Metroid Dread), LZARC, NXARC, WTA.
// Each format: { id, label, detect(bytes, name), read(bytes, name) → { entries, state }, write?(entries, state) }.
// Writers keep the original entry order and per-entry fields; new entries get the same defaults as Switch Toolbox.

import { compressionById, nintendoLzDecompress } from "./compression.js";

const textDecoder = new TextDecoder("utf-8");
const textEncoder = new TextEncoder();
const ascii = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));
const extensionOf = (name) => (/\.[^./]+$/.exec(name)?.[0] || "").toLowerCase();

class Reader {
  constructor(bytes, little) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.little = little;
  }
  check(at, size) {
    if (at < 0 || at + size > this.bytes.length) throw new Error(`The archive is truncated (needs offset 0x${(at + size).toString(16)}).`);
  }
  u8(at) { this.check(at, 1); return this.bytes[at]; }
  u16(at) { this.check(at, 2); return this.view.getUint16(at, this.little); }
  u32(at) { this.check(at, 4); return this.view.getUint32(at, this.little); }
  u64(at) { this.check(at, 8); return this.view.getBigUint64(at, this.little); }
  slice(at, size) { this.check(at, size); return this.bytes.slice(at, at + size); }
  cstring(at, max = this.bytes.length - at) {
    let end = at;
    while (end < this.bytes.length && end - at < max && this.bytes[end]) end += 1;
    return textDecoder.decode(this.bytes.subarray(at, end));
  }
}

class Writer {
  constructor(little) { this.buffer = new Uint8Array(4096); this.length = 0; this.little = little; }
  reserve(size) {
    if (this.length + size <= this.buffer.length) return;
    let next = this.buffer.length * 2;
    while (next < this.length + size) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.buffer.subarray(0, this.length));
    this.buffer = grown;
  }
  view() { return new DataView(this.buffer.buffer); }
  bytes(data) { this.reserve(data.length); this.buffer.set(data, this.length); this.length += data.length; }
  u8(value) { this.reserve(1); this.buffer[this.length++] = value & 0xff; }
  u16(value) { this.reserve(2); this.view().setUint16(this.length, value, this.little); this.length += 2; }
  u32(value) { this.reserve(4); this.view().setUint32(this.length, value >>> 0, this.little); this.length += 4; }
  u64(value) { this.reserve(8); this.view().setBigUint64(this.length, BigInt.asUintN(64, value), this.little); this.length += 8; }
  ascii(text) { this.bytes(Uint8Array.from(text, (c) => c.charCodeAt(0))); }
  fixedString(text, size) {
    const encoded = textEncoder.encode(text);
    if (encoded.length >= size) throw new Error(`The name "${text}" is too long (maximum ${size - 1} bytes).`);
    this.reserve(size);
    this.buffer.fill(0, this.length, this.length + size);
    this.buffer.set(encoded, this.length);
    this.length += size;
  }
  cstring(text) { this.bytes(textEncoder.encode(text)); this.u8(0); }
  align(alignment, fill = 0) {
    if (alignment <= 1) return;
    const pad = (alignment - (this.length % alignment)) % alignment;
    this.reserve(pad);
    this.buffer.fill(fill, this.length, this.length + pad);
    this.length += pad;
  }
  setU32(at, value) { this.view().setUint32(at, value >>> 0, this.little); }
  setU16(at, value) { this.view().setUint16(at, value, this.little); }
  result() { return this.buffer.slice(0, this.length); }
}

/** Entries in their original archive order; added entries follow in path order. */
function inOriginalOrder(entries, order = []) {
  const rank = new Map(order.map((name, index) => [name, index]));
  return [...entries].sort((a, b) => {
    const ra = rank.has(a.name) ? rank.get(a.name) : Infinity;
    const rb = rank.has(b.name) ? rank.get(b.name) : Infinity;
    return ra !== rb ? ra - rb : a.name.localeCompare(b.name);
  });
}

function guessExtension(data) {
  const magic = ascii(data, 0, 4);
  if (/^[A-Za-z0-9]{4}$/.test(magic)) return `.${magic.toLowerCase()}`;
  return ".bin";
}

// ---------------------------------------------------------------- NARC (NitroFS)
function readNarc(bytes) {
  const r = new Reader(bytes, bytes[4] === 0xfe);
  const headerSize = r.u16(12);
  let at = headerSize;
  if (ascii(bytes, at, 4) !== "BTAF") throw new Error("NARC is missing its BTAF section.");
  const btafSize = r.u32(at + 4);
  const fileCount = r.u16(at + 8);
  const ranges = Array.from({ length: fileCount }, (_, index) => [r.u32(at + 12 + index * 8), r.u32(at + 16 + index * 8)]);
  at += btafSize;
  if (ascii(bytes, at, 4) !== "BTNF") throw new Error("NARC is missing its BTNF section.");
  const btnfSize = r.u32(at + 4);
  const fnt = at + 8;
  const gmif = at + btnfSize;
  if (ascii(bytes, gmif, 4) !== "GMIF") throw new Error("NARC is missing its GMIF section.");
  const dataStart = gmif + 8;
  const names = new Array(fileCount).fill(null);
  const firstOffset = r.u32(fnt);
  const dirCount = r.u16(fnt + 6);
  const named = firstOffset >= 8 && firstOffset === dirCount * 8 && fnt + firstOffset < gmif;
  if (named) {
    const walk = (dirId, prefix, depth) => {
      if (depth > 64) throw new Error("NARC directory nesting is too deep.");
      const entry = fnt + (dirId & 0xfff) * 8;
      let cursor = fnt + r.u32(entry);
      let fileId = r.u16(entry + 4);
      for (;;) {
        const control = r.u8(cursor++);
        if (!control) break;
        const length = control & 0x7f;
        const name = textDecoder.decode(r.slice(cursor, length));
        cursor += length;
        if (control & 0x80) {
          const child = r.u16(cursor);
          cursor += 2;
          walk(child, `${prefix}${name}/`, depth + 1);
        } else {
          if (fileId >= fileCount) throw new Error("NARC file name table references a missing file.");
          names[fileId++] = `${prefix}${name}`;
        }
      }
    };
    walk(0xf000, "", 0);
  }
  const entries = ranges.map(([start, end], index) => {
    if (end < start) throw new Error(`NARC file ${index} has an invalid range.`);
    const data = r.slice(dataStart + start, end - start);
    return { name: names[index] || `file_${String(index).padStart(4, "0")}${guessExtension(data)}`, data };
  });
  return {
    entries,
    state: { named, little: r.little, version: r.u16(6), order: entries.map((entry) => entry.name) },
  };
}

function writeNarc(entries, state) {
  const little = state?.little ?? true;
  const files = state?.named === false ? inOriginalOrder(entries, state.order) : nitroOrder(entries);
  const w = new Writer(little);
  w.ascii("NARC"); w.u16(0xfffe); w.u16(state?.version ?? 0x0100); w.u32(0); w.u16(16); w.u16(3);
  // BTAF
  const btaf = w.length;
  w.ascii("BTAF"); w.u32(12 + files.length * 8); w.u16(files.length); w.u16(0);
  const table = w.length;
  for (let k = 0; k < files.length; k += 1) { w.u32(0); w.u32(0); }
  // BTNF
  const btnf = w.length;
  w.ascii("BTNF"); w.u32(0);
  if (state?.named === false) {
    w.u32(4); w.u16(0); w.u16(1);
  } else {
    writeNitroFnt(w, files);
  }
  w.align(4, 0xff);
  w.setU32(btnf + 4, w.length - btnf);
  // GMIF
  const gmif = w.length;
  w.ascii("GMIF"); w.u32(0);
  const dataStart = w.length;
  files.forEach((file, index) => {
    w.align(4, 0xff);
    const start = w.length - dataStart;
    w.bytes(file.data);
    w.setU32(table + index * 8, start);
    w.setU32(table + index * 8 + 4, w.length - dataStart);
  });
  w.align(4, 0xff);
  w.setU32(gmif + 4, w.length - gmif);
  w.setU32(8, w.length);
  void btaf;
  return w.result();
}

/** NitroFS assigns file IDs directory by directory; this order makes IDs contiguous per directory. */
function nitroTree(entries) {
  const root = { name: "", dirs: new Map(), files: [] };
  for (const entry of entries) {
    const parts = entry.name.split("/");
    let dir = root;
    for (const part of parts.slice(0, -1)) {
      if (!dir.dirs.has(part)) dir.dirs.set(part, { name: part, dirs: new Map(), files: [] });
      dir = dir.dirs.get(part);
    }
    dir.files.push({ ...entry, base: parts.at(-1) });
  }
  const dirs = [];
  const queue = [root];
  while (queue.length) {
    const dir = queue.shift();
    dir.id = dirs.length;
    dirs.push(dir);
    dir.files.sort((a, b) => a.base.localeCompare(b.base));
    for (const child of [...dir.dirs.values()].sort((a, b) => a.name.localeCompare(b.name))) { child.parent = dir; queue.push(child); }
  }
  return dirs;
}
function nitroOrder(entries) { return nitroTree(entries).flatMap((dir) => dir.files); }
function writeNitroFnt(w, files) {
  const dirs = nitroTree(files);
  const fnt = w.length;
  let fileId = 0;
  for (const dir of dirs) {
    w.u32(0);
    w.u16(fileId);
    w.u16(dir.parent ? 0xf000 + dir.parent.id : dirs.length);
    fileId += dir.files.length;
  }
  for (const dir of dirs) {
    w.setU32(fnt + dir.id * 8, w.length - fnt);
    for (const file of dir.files) {
      const name = textEncoder.encode(file.base);
      if (name.length > 127) throw new Error(`NARC names are limited to 127 bytes: ${file.base}`);
      w.u8(name.length); w.bytes(name);
    }
    for (const child of [...dir.dirs.values()].sort((a, b) => a.id - b.id)) {
      const name = textEncoder.encode(child.name);
      if (name.length > 127) throw new Error(`NARC names are limited to 127 bytes: ${child.name}`);
      w.u8(0x80 | name.length); w.bytes(name); w.u16(0xf000 + child.id);
    }
    w.u8(0);
  }
}

// ---------------------------------------------------------------- RARC / CRAR (GameCube & Wii)
function rarcHash(name) {
  let hash = 0;
  for (const char of name) hash = (hash * 3 + char.charCodeAt(0)) & 0xffff;
  return hash;
}

function readRarc(bytes) {
  const little = ascii(bytes, 0, 4) === "CRAR";
  const r = new Reader(bytes, little);
  const headerSize = r.u32(8);
  const info = headerSize;
  const dataStart = info + r.u32(12);
  const dirCount = r.u32(info);
  const dirOffset = info + r.u32(info + 4);
  const nodeOffset = info + r.u32(info + 12);
  const stringOffset = info + r.u32(info + 20);
  const unknown = r.u16(info + 26);
  // Byte 0x1A of the info block is the "file IDs match node indexes" flag.
  const syncIds = r.u8(info + 26);
  const dirs = Array.from({ length: dirCount }, (_, index) => {
    const at = dirOffset + index * 16;
    return { type: ascii(bytes, at, 4), name: r.cstring(stringOffset + r.u32(at + 4)), count: r.u16(at + 10), first: r.u32(at + 12) };
  });
  const entries = [];
  const meta = {};
  const emptyDirs = [];
  const seen = new Set();
  const walk = (index, prefix, depth) => {
    if (depth > 64 || seen.has(index)) throw new Error("RARC directory table is cyclic.");
    seen.add(index);
    const dir = dirs[index];
    if (!dir) throw new Error("RARC references a missing directory.");
    let children = 0;
    for (let n = 0; n < dir.count; n += 1) {
      const at = nodeOffset + (dir.first + n) * 20;
      const id = r.u16(at);
      const flags = little ? r.u8(at + 7) : r.u8(at + 4);
      const nameOffset = little ? r.u16(at + 4) : r.u16(at + 6);
      const name = r.cstring(stringOffset + nameOffset);
      if (name === "." || name === "..") continue;
      children += 1;
      const offset = r.u32(at + 8);
      if (flags & 2) { walk(offset, `${prefix}${name}/`, depth + 1); continue; }
      const path = `${prefix}${name}`;
      entries.push({ name: path, data: r.slice(dataStart + offset, r.u32(at + 12)) });
      meta[path] = { id, flags };
    }
    if (!children && prefix) emptyDirs.push(prefix.slice(0, -1));
  };
  walk(0, "", 0);
  return {
    entries,
    state: { little, rootName: dirs[0]?.name || "root", rootType: dirs[0]?.type || "ROOT", unknown, syncIds, meta, emptyDirs, order: entries.map((entry) => entry.name) },
  };
}

function writeRarc(entries, state) {
  const little = Boolean(state?.little);
  // Build the directory tree in Switch Toolbox's order: files first, then subdirectories.
  const root = { name: state?.rootName || "root", type: state?.rootType || "ROOT", files: [], dirs: new Map() };
  const ensureDir = (parts) => {
    let dir = root;
    for (const part of parts) {
      if (!dir.dirs.has(part)) dir.dirs.set(part, { name: part, type: part.toUpperCase().padEnd(4, " ").slice(0, 4), files: [], dirs: new Map(), parent: dir });
      dir = dir.dirs.get(part);
    }
    return dir;
  };
  for (const entry of inOriginalOrder(entries, state?.order)) {
    const parts = entry.name.split("/");
    ensureDir(parts.slice(0, -1)).files.push({ ...entry, base: parts.at(-1) });
  }
  for (const empty of state?.emptyDirs || []) ensureDir(empty.split("/"));
  const dirs = [];
  const visit = (dir) => { dir.index = dirs.length; dirs.push(dir); for (const child of dir.dirs.values()) visit(child); };
  // Directory indexes follow a pre-order walk, matching how Nintendo's tools emit nodes.
  visit(root);

  const strings = [];
  const stringOffsets = new Map();
  let stringSize = 0;
  const addString = (text) => {
    if (stringOffsets.has(text)) return stringOffsets.get(text);
    const offset = stringSize;
    stringOffsets.set(text, offset);
    strings.push(text);
    stringSize += textEncoder.encode(text).length + 1;
    return offset;
  };
  addString("."); addString("..");
  for (const dir of dirs) { addString(dir.name); for (const file of dir.files) addString(file.base); }

  const w = new Writer(little);
  w.ascii(little ? "CRAR" : "RARC");
  w.u32(0); w.u32(0x20); w.u32(0); w.u32(0); w.u32(0); w.u32(0); w.u32(0);
  const info = w.length;
  const nodeTotal = dirs.reduce((total, dir) => total + dir.files.length + dir.dirs.size + 2, 0);
  w.u32(dirs.length); w.u32(0x20); w.u32(nodeTotal); w.u32(0); w.u32(0); w.u32(0);
  w.u16(nodeTotal);
  if (state?.unknown !== undefined) w.u16(state.unknown); else { w.u8(1); w.u8(0); }
  w.u32(0);
  let first = 0;
  for (const dir of dirs) {
    w.ascii(dir.type.padEnd(4, " ").slice(0, 4));
    w.u32(stringOffsets.get(dir.name));
    w.u16(rarcHash(dir.name));
    w.u16(dir.files.length + dir.dirs.size + 2);
    w.u32(first);
    first += dir.files.length + dir.dirs.size + 2;
  }
  w.align(32);
  w.setU32(info + 12, w.length - info);
  const pending = [];
  let fileId = 0;
  const node = (id, name, flags, offset, size) => {
    w.u16(id); w.u16(rarcHash(name));
    if (little) { w.u16(stringOffsets.get(name)); w.u8(0); w.u8(flags); } else { w.u8(flags); w.u8(0); w.u16(stringOffsets.get(name)); }
    w.u32(offset); w.u32(size); w.u32(0);
  };
  for (const dir of dirs) {
    for (const file of dir.files) {
      const flags = state?.meta?.[file.name]?.flags ?? 0x11;
      const id = (state?.syncIds ?? 1) ? fileId : (state?.meta?.[file.name]?.id ?? fileId);
      pending.push({ at: w.length + 8, data: file.data });
      node(id, file.base, flags & ~2, 0, file.data.length);
      fileId += 1;
    }
    for (const child of dir.dirs.values()) { node(0xffff, child.name, 0x02, child.index, 0x10); fileId += 1; }
    node(0xffff, ".", 0x02, dir.index, 0x10);
    node(0xffff, "..", 0x02, dir.parent ? dir.parent.index : 0xffffffff, 0x10);
    fileId += 2;
  }
  w.align(32);
  w.setU32(info + 20, w.length - info);
  for (const text of strings) w.cstring(text);
  w.align(32);
  w.setU32(info + 16, w.length - (info + w.view().getUint32(info + 20, little)));
  const dataStart = w.length;
  w.setU32(12, dataStart - info);
  for (const item of pending) {
    w.setU32(item.at, w.length - dataStart);
    w.bytes(item.data);
    w.align(32);
  }
  w.setU32(16, w.length - dataStart);
  w.setU32(20, w.length - dataStart);
  w.setU32(4, w.length);
  return w.result();
}

// ---------------------------------------------------------------- DARC (3DS)
function readDarc(bytes) {
  const little = bytes[4] === 0xff && bytes[5] === 0xfe;
  const r = new Reader(bytes, little);
  const tableOffset = r.u32(0x10);
  const dataOffset = r.u32(0x18);
  const nodeCount = r.u32(tableOffset + 8);
  const namesAt = tableOffset + nodeCount * 12;
  const readName = (offset) => {
    let end = namesAt + offset;
    while (end + 1 < bytes.length && (bytes[end] || bytes[end + 1])) end += 2;
    return new TextDecoder(little ? "utf-16le" : "utf-16be").decode(bytes.subarray(namesAt + offset, end));
  };
  const entries = [];
  const meta = {};
  const stack = [{ end: nodeCount, path: "" }];
  for (let index = 1; index < nodeCount; index += 1) {
    while (stack.length > 1 && index >= stack.at(-1).end) stack.pop();
    const at = tableOffset + index * 12;
    const nameWord = r.u32(at);
    const name = readName(nameWord & 0xffffff);
    const prefix = stack.at(-1).path;
    if (nameWord >>> 24) {
      const path = name === "." ? prefix : `${prefix}${name}/`;
      stack.push({ end: r.u32(at + 8), path });
      continue;
    }
    const path = `${prefix}${name}`;
    entries.push({ name: path, data: r.slice(r.u32(at + 4), r.u32(at + 8)) });
    meta[path] = { offset: r.u32(at + 4) };
  }
  const dot = nodeCount > 1 && (r.u32(tableOffset + 12) >>> 24) && readName(r.u32(tableOffset + 12) & 0xffffff) === ".";
  return { entries, state: { little, version: r.u32(8), dot, dataOffset, order: entries.map((entry) => entry.name) } };
}

function darcAlignment(name) {
  return /\.(bclim|bflim)$/i.test(name) ? 0x80 : 0x20;
}

function writeDarc(entries, state) {
  const little = state?.little ?? true;
  const files = inOriginalOrder(entries, state?.order);
  // Build node list: root, optional ".", then a depth-first tree (directories own a contiguous range).
  const tree = { dirs: new Map(), files: [] };
  for (const file of files) {
    const parts = file.name.split("/");
    let dir = tree;
    for (const part of parts.slice(0, -1)) {
      if (!dir.dirs.has(part)) dir.dirs.set(part, { dirs: new Map(), files: [] });
      dir = dir.dirs.get(part);
    }
    dir.files.push({ base: parts.at(-1), file });
  }
  const nodes = [{ name: "", dir: true, parent: 0 }];
  const emit = (dir, parentIndex) => {
    for (const item of dir.files) nodes.push({ name: item.base, file: item.file });
    for (const [name, child] of dir.dirs) {
      const index = nodes.length;
      const node = { name, dir: true, parent: parentIndex };
      nodes.push(node);
      emit(child, index);
      node.end = nodes.length;
    }
  };
  let base = 0;
  if (state?.dot ?? true) { nodes.push({ name: ".", dir: true, parent: 0 }); base = 1; }
  emit(tree, base);
  if (base) nodes[1].end = nodes.length;
  nodes[0].end = nodes.length;

  const nameOffsets = [];
  const nameParts = [];
  let nameSize = 0;
  for (const node of nodes) {
    nameOffsets.push(nameSize);
    const units = [...node.name].map((c) => c.charCodeAt(0));
    const encoded = new Uint8Array((units.length + 1) * 2);
    const view = new DataView(encoded.buffer);
    units.forEach((unit, k) => view.setUint16(k * 2, unit, little));
    nameParts.push(encoded);
    nameSize += encoded.length;
  }
  const w = new Writer(little);
  w.ascii("darc"); w.u16(0xfeff); w.u16(0x1c); w.u32(state?.version ?? 0x01000000);
  w.u32(0); w.u32(0x1c); w.u32(nodes.length * 12 + nameSize); w.u32(0);
  const table = w.length;
  for (let k = 0; k < nodes.length; k += 1) { w.u32(0); w.u32(0); w.u32(0); }
  for (const part of nameParts) w.bytes(part);
  nodes.forEach((node, index) => {
    const at = table + index * 12;
    w.setU32(at, (node.dir ? 0x01000000 : 0) | nameOffsets[index]);
    if (node.dir) { w.setU32(at + 4, node.parent); w.setU32(at + 8, node.end); }
  });
  let firstData = 0;
  nodes.forEach((node, index) => {
    if (!node.file) return;
    w.align(darcAlignment(node.name));
    if (!firstData) firstData = w.length;
    w.setU32(table + index * 12 + 4, w.length);
    w.setU32(table + index * 12 + 8, node.file.data.length);
    w.bytes(node.file.data);
  });
  w.setU32(0x18, firstData || w.length);
  w.setU32(0x0c, w.length);
  return w.result();
}

// ---------------------------------------------------------------- TMPK
function readTmpk(bytes) {
  const r = new Reader(bytes, false);
  const count = r.u32(4);
  const alignment = r.u32(8);
  const entries = Array.from({ length: count }, (_, index) => {
    const at = 16 + index * 16;
    return { name: r.cstring(r.u32(at)), data: r.slice(r.u32(at + 4), r.u32(at + 8)) };
  });
  return { entries, state: { alignment, order: entries.map((entry) => entry.name) } };
}

function writeTmpk(entries, state) {
  const files = inOriginalOrder(entries, state?.order);
  const alignment = state?.alignment || 4;
  const w = new Writer(false);
  w.ascii("TMPK"); w.u32(files.length); w.u32(alignment); w.u32(0);
  for (const file of files) { w.u32(0); w.u32(0); w.u32(file.data.length); w.u32(0); }
  files.forEach((file, index) => { w.setU32(16 + index * 16, w.length); w.cstring(file.name); });
  files.forEach((file, index) => {
    const ext = extensionOf(file.name);
    w.align(Math.max(alignment, ext === ".gtx" ? 0x2000 : ext === ".gmx" ? 0x40 : 0));
    w.setU32(16 + index * 16 + 4, w.length);
    w.bytes(file.data);
  });
  return w.result();
}

// ---------------------------------------------------------------- VIBS (Joy-Con HD rumble bundle)
function readVibs(bytes) {
  const r = new Reader(bytes, true);
  const version = r.u32(0);
  const count = r.u32(4);
  if (count > 100_000) throw new Error("VIBS entry count is implausible.");
  const meta = {};
  const entries = Array.from({ length: count }, (_, index) => {
    const at = 8 + index * 44;
    const name = r.cstring(at, 24);
    meta[name] = { unk: r.u32(at + 24), unk2: r.u32(at + 28) };
    return { name, data: r.slice(r.u32(at + 40), r.u32(at + 32)) };
  });
  return { entries, state: { version, meta, order: entries.map((entry) => entry.name) } };
}

function writeVibs(entries, state) {
  const files = inOriginalOrder(entries, state?.order);
  const w = new Writer(true);
  w.u32(state?.version ?? 1); w.u32(files.length);
  files.forEach((file, index) => {
    w.fixedString(file.name, 24);
    w.u32(state?.meta?.[file.name]?.unk ?? 0); w.u32(state?.meta?.[file.name]?.unk2 ?? 0);
    w.u32(file.data.length); w.u32(index); w.u32(0);
  });
  files.forEach((file, index) => { w.setU32(8 + index * 44 + 40, w.length); w.bytes(file.data); });
  return w.result();
}

// ---------------------------------------------------------------- ME01 / SA01
function readMe01(bytes) {
  const bigEndian = ascii(bytes, 0, 4) === "SA01";
  const r = new Reader(bytes, !bigEndian);
  const count = r.u32(4);
  const alignment = r.u32(8);
  if (count > 100_000) throw new Error("ME01 entry count is implausible.");
  const offsets = Array.from({ length: count }, (_, k) => r.u32(12 + k * 4));
  const sizes = Array.from({ length: count }, (_, k) => r.u32(12 + count * 4 + k * 4));
  let at = 12 + count * 8;
  const names = [];
  for (let k = 0; k < count; k += 1) {
    const name = r.cstring(at);
    names.push(name);
    at += textEncoder.encode(name).length + 1;
    while (at < bytes.length && bytes[at] === 0x30) at += 1;
  }
  const dataStart = at;
  const entries = names.map((name, k) => ({ name, data: r.slice(dataStart + offsets[k], sizes[k]) }));
  return { entries, state: { bigEndian, alignment, order: names } };
}

function writeMe01(entries, state) {
  const files = inOriginalOrder(entries, state?.order);
  const alignment = state?.alignment || 0x80;
  const w = new Writer(!state?.bigEndian);
  w.ascii(state?.bigEndian ? "SA01" : "ME01"); w.u32(files.length); w.u32(alignment);
  const offsetsAt = w.length;
  for (const file of files) { void file; w.u32(0); }
  for (const file of files) w.u32(file.data.length);
  files.forEach((file, index) => {
    const name = textEncoder.encode(file.name);
    if (name.length >= 128) throw new Error(`ME01 names are limited to 127 bytes: ${file.name}`);
    w.bytes(name); w.u8(0);
    if (index !== files.length - 1) for (let p = name.length + 1; p < 128; p += 1) w.u8(0x30);
    else w.align(alignment, 0x30);
  });
  const dataStart = w.length;
  files.forEach((file, index) => {
    w.setU32(offsetsAt + index * 4, w.length - dataStart);
    w.bytes(file.data);
    w.align(alignment, 0x30);
  });
  return w.result();
}

// ---------------------------------------------------------------- APAK
const APAK_ALIGNMENT = { ".bfres": 8192, ".pspk": 256, ".stfl": 64, ".strc": 64, ".layout": 64, ".atcol": 64, ".stsp": 64 };

function readApak(bytes) {
  const bigEndian = ((bytes[6] << 8) | bytes[7]) === 5;
  const r = new Reader(bytes, !bigEndian);
  const count = r.u32(8);
  const unknown1 = r.u32(12);
  const meta = {};
  const entries = Array.from({ length: count }, (_, index) => {
    const at = 0x18 + index * 64;
    const name = r.cstring(at + 32, 32);
    meta[name] = { hash: r.u32(at), alignment: r.u32(at + 16), unknown: [r.u32(at + 20), r.u32(at + 24), r.u32(at + 28)] };
    return { name, data: r.slice(r.u32(at + 4), r.u32(at + 8)) };
  });
  return { entries, state: { bigEndian, unknown1, meta, order: entries.map((entry) => entry.name) } };
}

function writeApak(entries, state) {
  const files = inOriginalOrder(entries, state?.order).map((file) => ({
    ...file,
    meta: state?.meta?.[file.name] || { hash: 0, alignment: APAK_ALIGNMENT[extensionOf(file.name)] || 64, unknown: [0, 0, 0] },
  }));
  const w = new Writer(!state?.bigEndian);
  w.ascii("APAK"); w.u16(0); w.u16(5); w.u32(files.length); w.u32(state?.unknown1 ?? 5381); w.u32(files.length * 64); w.u32(0);
  const table = w.length;
  for (const file of files) {
    w.u32(file.meta.hash); w.u32(0); w.u32(file.data.length); w.u32(file.data.length);
    w.u32(file.meta.alignment); file.meta.unknown.forEach((value) => w.u32(value));
    w.fixedString(file.name, 0x20);
  }
  const sorted = [...files].sort((a, b) => b.meta.alignment - a.meta.alignment || a.name.localeCompare(b.name));
  w.align(Math.max(1, ...files.map((file) => file.meta.alignment)));
  const dataStart = w.length;
  for (const file of sorted) {
    const index = files.indexOf(file);
    const start = w.length;
    w.setU32(table + index * 64 + 4, start);
    w.bytes(file.data);
    w.align(file.meta.alignment || 1);
    w.setU32(table + index * 64 + 12, w.length - start);
  }
  w.setU32(0x14, w.length - dataStart);
  return w.result();
}

// ---------------------------------------------------------------- PKG (Metroid Dread)
const CRC64_POLY = 0xc96c5795d7870f42n;
const CRC64_TABLE = (() => {
  const table = new Array(256);
  for (let n = 0; n < 256; n += 1) {
    let crc = BigInt(n);
    for (let k = 0; k < 8; k += 1) crc = crc & 1n ? (crc >> 1n) ^ CRC64_POLY : crc >> 1n;
    table[n] = crc;
  }
  return table;
})();
/** Switch Toolbox's Crc64.Compute (reflected ECMA-182, initial all-ones, no final XOR). */
export function crc64(text) {
  let crc = 0xffffffffffffffffn;
  for (const byte of textEncoder.encode(text)) crc = CRC64_TABLE[Number((crc ^ BigInt(byte)) & 0xffn)] ^ (crc >> 8n);
  return crc;
}

let pkgNameLookup = null;
/** Optional Metroid Dread hash → path dictionary (Switch Toolbox ships Resources/Hashes/MetroidDread.txt). */
export function setPkgHashNames(map) { pkgNameLookup = map; }
const hashName = (hash) => `${hash.toString(16).toUpperCase()}`;

function readPkg(bytes) {
  const r = new Reader(bytes, true);
  const count = r.u32(8);
  if (12 + count * 16 > bytes.length) throw new Error("PKG file table is truncated.");
  const meta = {};
  const entries = Array.from({ length: count }, (_, index) => {
    const at = 12 + index * 16;
    const hash = r.u64(at);
    const start = r.u32(at + 8);
    const end = r.u32(at + 12);
    if (end < start) throw new Error(`PKG file ${index} has an invalid range.`);
    const name = pkgNameLookup?.get(hash.toString()) || hashName(hash);
    meta[name] = { hash: hash.toString() };
    return { name, data: r.slice(start, end - start) };
  });
  return { entries, state: { meta, order: entries.map((entry) => entry.name) } };
}

function pkgHashFor(name, state) {
  if (state?.meta?.[name]) return BigInt(state.meta[name].hash);
  if (/^[0-9A-F]{1,16}$/.test(name)) return BigInt(`0x${name}`);
  return crc64(name);
}

function writePkg(entries, state) {
  const files = inOriginalOrder(entries, state?.order);
  const w = new Writer(true);
  w.u32(0); w.u32(0); w.u32(files.length);
  for (const file of files) { w.u64(pkgHashFor(file.name, state)); w.u32(0); w.u32(0); }
  w.align(128);
  w.setU32(0, w.length - 4);
  files.forEach((file, index) => {
    w.setU32(20 + index * 16, w.length);
    w.bytes(file.data);
    w.setU32(24 + index * 16, w.length);
    w.align(8);
  });
  w.setU32(4, w.length);
  return w.result();
}

// ---------------------------------------------------------------- read-only formats (Switch Toolbox cannot save these either)
function readLzarc(bytes) {
  const r = new Reader(bytes, false);
  const count = r.u32(8);
  const entries = Array.from({ length: count }, (_, index) => {
    const at = 12 + index * 148;
    const name = r.cstring(at, 128);
    const offset = r.u32(at + 128);
    const compressed = r.u32(at + 132);
    const size = r.u32(at + 144);
    // The payload is a headerless LZ11 stream 8 bytes into the record.
    const stream = r.slice(offset + 8, compressed - 8);
    const header = size <= 0xffffff ? Uint8Array.of(0x11, size & 0xff, (size >> 8) & 0xff, size >> 16)
      : Uint8Array.of(0x11, 0, 0, 0, size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, size >>> 24);
    const joined = new Uint8Array(header.length + stream.length);
    joined.set(header); joined.set(stream, header.length);
    return { name, data: nintendoLzDecompress(joined).data };
  });
  return { entries, state: {} };
}

function readNxarc(bytes) {
  const r = new Reader(bytes, true);
  const nameBlock = r.u32(12);
  const headerSize = r.u32(16);
  const count = r.u32(20);
  const names = [];
  let at = nameBlock;
  for (let k = 0; k < count; k += 1) { const name = r.cstring(at); names.push(name); at += textEncoder.encode(name).length + 1; }
  const entries = [];
  for (let k = 1; k < count; k += 1) {
    const record = headerSize + k * 32;
    const size = Number(r.u64(record));
    const offset = Number(r.u64(record + 8));
    const flag = r.u64(record + 16);
    let data = r.slice(offset, size);
    if (flag === 1n) data = compressionById("zlib").decompress(data, "").data;
    entries.push({ name: names[k] || `file_${k}.bin`, data });
  }
  return { entries, state: {} };
}

function readWta(bytes) {
  let r = new Reader(bytes, true);
  if (r.u32(4) !== 1) r = new Reader(bytes, false);
  const dataOffset = r.u32(24);
  const unknownSections = r.u32(40);
  const count = r.u32(44);
  const tableAt = 64 + unknownSections * 32;
  const infos = Array.from({ length: count }, (_, k) => {
    const at = tableAt + k * 32;
    return { alignment: r.u32(at + 8), size: r.u32(at + 12), compressed: r.u32(at + 16) };
  });
  let cursor = dataOffset;
  const entries = infos.map((info, k) => {
    const stored = info.compressed || info.size;
    let data = r.slice(cursor, stored);
    cursor += stored;
    if (info.alignment) cursor = Math.ceil(cursor / info.alignment) * info.alignment;
    if (info.compressed && info.compressed !== info.size && data[0] === 0x78 && data[1] === 0x5e) {
      data = compressionById("zlib").decompress(data, "").data;
    }
    let name = `File ${k}`;
    const magic = ascii(data, 0, 4);
    if ((magic === "FRES" || magic === "BNTX") && data.length > 20) {
      const inner = new Reader(data, true);
      const nameAt = inner.u32(16);
      if (nameAt < data.length) name = `${inner.cstring(nameAt) || name}.${magic === "FRES" ? "bfres" : "bntx"}`;
    }
    return { name, data };
  });
  return { entries, state: {} };
}

export const EXTRA_ARCHIVE_FORMATS = [
  { id: "narc", label: "NARC (Nitro archive)", detect: (b) => ascii(b, 0, 4) === "NARC", read: readNarc, write: writeNarc },
  { id: "rarc", label: "RARC (GameCube/Wii archive)", detect: (b) => ["RARC", "CRAR"].includes(ascii(b, 0, 4)), read: readRarc, write: writeRarc },
  { id: "darc", label: "DARC (3DS archive)", detect: (b) => ascii(b, 0, 4) === "darc", read: readDarc, write: writeDarc },
  { id: "tmpk", label: "TMPK archive", detect: (b) => ascii(b, 0, 4) === "TMPK", read: readTmpk, write: writeTmpk },
  { id: "me01", label: "ME01/SA01 archive", detect: (b) => ["ME01", "SA01"].includes(ascii(b, 0, 4)), read: readMe01, write: writeMe01 },
  { id: "apak", label: "APAK archive", detect: (b) => ascii(b, 0, 4) === "APAK", read: readApak, write: writeApak },
  { id: "nxarc", label: "NXARC (RAXN) archive", detect: (b) => ascii(b, 0, 4) === "RAXN", read: readNxarc },
  { id: "wta", label: "WTA texture archive", detect: (b) => ascii(b, 0, 3) === "WTA", read: readWta },
  { id: "vibs", label: "VIBS (HD rumble bundle)", detect: (b, name) => extensionOf(name) === ".vibs", read: readVibs, write: writeVibs },
  { id: "pkg", label: "PKG (Metroid Dread)", detect: (b, name) => extensionOf(name) === ".pkg", read: readPkg, write: writePkg },
  { id: "lzarc", label: "LZARC archive", detect: (b, name) => extensionOf(name) === ".lzarc", read: readLzarc },
];

export function detectExtraArchive(bytes, fileName = "") {
  if (!(bytes instanceof Uint8Array) || bytes.length < 8) return null;
  return EXTRA_ARCHIVE_FORMATS.find((format) => format.detect(bytes, fileName)) || null;
}

export function extraArchiveById(id) {
  return EXTRA_ARCHIVE_FORMATS.find((format) => format.id === id) || null;
}
