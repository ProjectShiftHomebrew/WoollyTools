// Bezel Engine Archive (BEA, signature SCNE): reader and writer.
// Port of KillzXGaming's BezelEngineArchive_Lib (used by Switch Toolbox):
// header, _DIC Patricia-trie dictionary, ASST file records, _STR string pool
// and the _RLT relocation table. File payloads are usually Zstandard frames;
// the codec is injected so this module stays free of WebAssembly imports.

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const BEA_ARCHIVE_FORMAT = "BEA (Bezel Engine) archive";

export function isBeaArchive(bytes) {
  return bytes.length >= 4 && bytes[0] === 0x53 && bytes[1] === 0x43 && bytes[2] === 0x4e && bytes[3] === 0x45;
}

function hex64(value) {
  return `0x${value.toString(16).padStart(16, "0")}`;
}

/** Parse a BEA archive. File payloads are returned exactly as stored. */
export function readBea(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 0x48 || !isBeaArchive(bytes)) throw new Error("This is not a BEA (SCNE) archive.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ensure = (offset, length, label) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + length > bytes.length) {
      throw new Error(`Invalid BEA: ${label} points outside the file.`);
    }
  };
  const u16 = (offset) => { ensure(offset, 2, "u16"); return view.getUint16(offset, true); };
  const u32 = (offset) => { ensure(offset, 4, "u32"); return view.getUint32(offset, true); };
  const u64 = (offset) => { ensure(offset, 8, "u64"); return view.getBigUint64(offset, true); };
  const offset64 = (offset, label) => {
    const value = u64(offset);
    if (value > BigInt(bytes.length)) throw new Error(`Invalid BEA: ${label} offset is outside the file.`);
    return Number(value);
  };
  const string = (pointer, label) => {
    const target = offset64(pointer, label);
    if (!target) return null;
    const length = u16(target);
    ensure(target + 2, length, label);
    return textDecoder.decode(bytes.subarray(target + 2, target + 2 + length));
  };
  const signature = (offset, expected) => {
    ensure(offset, 4, expected);
    const found = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    if (found !== expected) throw new Error(`Invalid BEA: expected ${expected} at 0x${offset.toString(16)}, found ${JSON.stringify(found)}.`);
  };

  const rawVersion = u32(8);
  const version = { major: rawVersion >>> 24, major2: (rawVersion >>> 16) & 0xff, minor: (rawVersion >>> 8) & 0xff, minor2: rawVersion & 0xff };
  const header = {
    version,
    versionText: `${version.major}.${version.major2}.${version.minor}.${version.minor2}`,
    byteOrder: u16(12),
    alignment: bytes[14],
    targetAddressSize: bytes[15],
    firstBlockOffset: u16(22),
    relocationTableOffset: u32(24),
    fileSize: u32(28),
  };
  if (header.byteOrder !== 0xfeff) throw new Error(`Unsupported BEA byte-order mark 0x${header.byteOrder.toString(16)}.`);
  const fileCount = u32(32);
  const referenceCount = u32(36);
  if (fileCount > 1_000_000 || referenceCount > 1_000_000) throw new Error("Invalid BEA: file or reference count is implausible.");
  let fileArrayOffset;
  let dictionaryOffset;
  let references = [];
  if (version.major2 >= 5) {
    fileArrayOffset = offset64(48, "file array");
    dictionaryOffset = offset64(56, "dictionary");
    header.name = string(64, "archive name");
    header.compressionName = string(72, "compression name");
    const referenceOffset = offset64(80, "reference list");
    if (referenceOffset && referenceCount) {
      references = Array.from({ length: referenceCount }, (_, index) => string(referenceOffset + index * 8, "reference"));
    }
  } else {
    fileArrayOffset = offset64(40, "file array");
    dictionaryOffset = offset64(48, "dictionary");
    header.name = string(64, "archive name");
    header.compressionName = null;
  }
  header.references = references;

  const dictionaryKeys = [];
  if (dictionaryOffset) {
    const nodeCount = u32(dictionaryOffset + 4);
    if (nodeCount !== fileCount) throw new Error(`Invalid BEA: dictionary lists ${nodeCount} names for ${fileCount} files.`);
    for (let index = 1; index <= nodeCount; index += 1) {
      dictionaryKeys.push(string(dictionaryOffset + 8 + index * 16 + 8, "dictionary key"));
    }
  }

  const files = [];
  const names = new Set();
  for (let index = 0; index < fileCount; index += 1) {
    const recordOffset = offset64(fileArrayOffset + index * 8, "file record");
    signature(recordOffset, "ASST");
    let cursor = recordOffset + 16; // signature + block header (u32 next, u64 size)
    const file = { unk: u16(cursor), unk2: u16(cursor + 2) };
    const storedSize = u32(cursor + 4);
    file.uncompressedSize = u32(cursor + 8);
    cursor += 12;
    file.fileType = "";
    if (version.major2 >= 5) {
      ensure(cursor, 8, "file type");
      file.fileType = textDecoder.decode(bytes.subarray(cursor, cursor + 8)).replace(/\0+$/, "");
      cursor += 8;
    }
    file.unknown3 = u32(cursor);
    cursor += 4;
    file.fileId1 = 0n;
    file.fileId2 = 0n;
    if (version.major2 >= 6) {
      file.fileId1 = u64(cursor);
      file.fileId2 = u64(cursor + 8);
      cursor += 16;
    }
    const dataOffset = offset64(cursor, "file data");
    file.name = string(cursor + 8, "file name");
    if (!file.name) throw new Error(`Invalid BEA: file ${index} has no name.`);
    if (names.has(file.name)) throw new Error(`Invalid BEA: duplicate file name ${file.name}.`);
    names.add(file.name);
    ensure(dataOffset, storedSize, `data for ${file.name}`);
    file.stored = bytes.subarray(dataOffset, dataOffset + storedSize);
    file.compressed = storedSize !== file.uncompressedSize;
    files.push(file);
  }
  return { header, files, dictionaryKeys };
}

/** Decompress every file. `decompress(bytes, expectedSize)` must return a Uint8Array. */
export function extractBeaFiles(parsed, decompress) {
  return parsed.files.map((file) => {
    if (!file.compressed) return { name: file.name, data: file.stored.slice() };
    if (typeof decompress !== "function") throw new Error("The Zstandard runtime is not initialized.");
    const data = decompress(file.stored, file.uncompressedSize);
    if (data.length !== file.uncompressedSize) {
      throw new Error(`${file.name} expanded to ${data.length} bytes; the archive records ${file.uncompressedSize}.`);
    }
    return { name: file.name, data };
  });
}

/** Archive metadata as JSON-safe values. */
export function beaMetadata(parsed) {
  return {
    version: parsed.header.versionText,
    name: parsed.header.name,
    compression: parsed.header.compressionName || "none",
    alignment: `0x${(2 ** parsed.header.alignment).toString(16)}`,
    references: parsed.header.references,
    files: parsed.files.map((file) => ({
      name: file.name,
      type: file.fileType || undefined,
      storedBytes: file.stored.length,
      bytes: file.uncompressedSize,
      compressed: file.compressed,
      fileId: parsed.header.version.major2 >= 6 ? [hex64(file.fileId1), hex64(file.fileId2)] : undefined,
    })),
  };
}

// ---- Patricia-trie dictionary (NintendoWare _DIC), ported from ResDict.UpdateNodes ----

function keyBits(key) {
  let value = 0n;
  for (const byte of textEncoder.encode(key)) value = (value << 8n) | BigInt(byte);
  return value;
}

const bitAt = (value, index) => (index < 0 ? 0 : Number((value >> BigInt(index)) & 1n));

function bitLength(value) {
  return value === 0n ? 1 : value.toString(2).length;
}

function firstOneBit(value) {
  for (let index = 0; index < bitLength(value); index += 1) if (bitAt(value, index)) return index;
  throw new Error("Dictionary keys must not be empty.");
}

function bitMismatch(left, right) {
  const length = Math.max(bitLength(left), bitLength(right));
  for (let index = 0; index < length; index += 1) if (bitAt(left, index) !== bitAt(right, index)) return index;
  return -1;
}

/** Build the dictionary nodes (root first, then one per key in order). */
export function buildBeaDictionary(keys) {
  const root = { data: 0n, bit: -1, child: [], parent: null };
  root.child = [root, root];
  root.parent = root;
  const entries = new Map([[0n, { index: 0, node: root }]]);
  const insert = (data, node) => {
    if (entries.has(data)) throw new Error("Duplicate dictionary key.");
    entries.set(data, { index: entries.size, node });
  };
  const makeNode = (data, bit, parent) => {
    const node = { data, bit, parent, child: [] };
    node.child = [node, node];
    return node;
  };
  const search = (data) => {
    if (root.child[0] === root) return root;
    let node = root.child[0];
    let previous = node;
    for (;;) {
      previous = node;
      node = node.child[bitAt(data, node.bit)];
      if (node.bit <= previous.bit) break;
    }
    return previous;
  };
  for (const key of keys) {
    const data = keyBits(key);
    let current = search(data);
    const bit = bitMismatch(current.data, data);
    while (bit < current.parent.bit) current = current.parent;
    if (bit < current.bit) {
      const node = makeNode(data, bit, current.parent);
      node.child[bitAt(data, bit) ^ 1] = current;
      current.parent.child[bitAt(data, current.parent.bit)] = node;
      current.parent = node;
      insert(data, node);
    } else if (bit > current.bit) {
      const node = makeNode(data, bit, current);
      node.child[bitAt(data, bit) ^ 1] = bitAt(current.data, bit) === (bitAt(data, bit) ^ 1) ? current : root;
      current.child[bitAt(data, current.bit)] = node;
      insert(data, node);
    } else {
      const next = current.child[bitAt(data, bit)];
      const newBit = next !== root ? bitMismatch(next.data, data) : firstOneBit(data);
      const node = makeNode(data, newBit, current);
      node.child[bitAt(data, newBit) ^ 1] = next;
      current.child[bitAt(data, bit)] = node;
      insert(data, node);
    }
  }
  return [...entries.values()].map(({ node }, index) => ({
    reference: node.bit >>> 0,
    left: entries.get(node.child[0].data).index,
    right: entries.get(node.child[1].data).index,
    key: index === 0 ? "" : keys[index - 1],
  }));
}

/** Look up a key in a dictionary built by buildBeaDictionary; returns the node index or -1. */
export function findBeaDictionaryKey(nodes, key) {
  const data = keyBits(key);
  let previous = nodes[0];
  let node = nodes[previous.left];
  let previousBit = -1;
  for (;;) {
    const bit = node.reference | 0;
    if (bit <= previousBit) break;
    previousBit = bit;
    previous = node;
    node = nodes[bitAt(data, bit) ? node.right : node.left];
  }
  return node.key === key ? nodes.indexOf(node) : -1;
}

// ---- Writer (mirrors BezelEngineArchive_Lib FileSaver) ----

class Writer {
  constructor() {
    this.bytes = new Uint8Array(0x10000);
    this.position = 0;
    this.length = 0;
  }
  reserve(size) {
    if (size <= this.bytes.length) return;
    let next = this.bytes.length;
    while (next < size) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.bytes.subarray(0, this.length));
    this.bytes = grown;
  }
  view() { return new DataView(this.bytes.buffer); }
  advance(size) {
    this.reserve(this.position + size);
    const at = this.position;
    this.position += size;
    this.length = Math.max(this.length, this.position);
    return at;
  }
  raw(data) { const at = this.advance(data.length); this.bytes.set(data, at); }
  // Reserve first: advance() may replace the buffer, so the view must be created afterwards.
  u8(value) { const at = this.advance(1); this.view().setUint8(at, value); }
  u16(value) { const at = this.advance(2); this.view().setUint16(at, value, true); }
  u32(value) { const at = this.advance(4); this.view().setUint32(at, value >>> 0, true); }
  u64(value) { const at = this.advance(8); this.view().setBigUint64(at, BigInt(value), true); }
  align(alignment) { const padded = Math.ceil(this.position / alignment) * alignment; this.advance(padded - this.position); }
  patch32(at, value) { this.view().setUint32(at, value >>> 0, true); }
  patch64(at, value) { this.view().setBigUint64(at, BigInt(value), true); }
  result() { return this.bytes.slice(0, this.length); }
}

/**
 * Rebuild a BEA archive.
 * @param parsed  readBea() result (header and per-file metadata are preserved).
 * @param entries [{ name, data }] uncompressed contents, in the desired order.
 * @param compress (bytes) => Uint8Array Zstandard frame, used for compressed archives.
 */
export function writeBea(parsed, entries, compress) {
  const { header } = parsed;
  if (!Array.isArray(entries) || !entries.length) throw new Error("A BEA archive needs at least one file.");
  const versionMinor = header.version.major2;
  const alignment = 2 ** header.alignment;
  const previous = new Map(parsed.files.map((file) => [file.name, file]));
  const compressedArchive = parsed.files.some((file) => file.compressed) || /zstd/i.test(header.compressionName || "");
  const warnings = [];
  const seen = new Set();
  const files = entries.map((entry) => {
    const name = String(entry.name || "");
    if (!name) throw new Error("Every BEA file needs a name.");
    if (seen.has(name)) throw new Error(`Duplicate BEA file name: ${name}`);
    seen.add(name);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || 0);
    const source = previous.get(name);
    if (!source) warnings.push(`${name} is new; it was given empty type/ID fields.`);
    const meta = source || { unk: 2, unk2: 12, fileType: "", unknown3: 0, fileId1: 0n, fileId2: 0n, compressed: compressedArchive };
    if (textEncoder.encode(meta.fileType).length > 8) throw new Error(`File type of ${name} is longer than 8 bytes.`);
    let stored = data;
    if (meta.compressed) {
      if (typeof compress !== "function") throw new Error("The Zstandard runtime is not initialized.");
      stored = compress(data);
      if (stored.length === data.length) {
        // Equal sizes would make the archive record the file as uncompressed.
        throw new Error(`${name} compressed to exactly its own size; rebuild cannot mark it as compressed.`);
      }
    }
    return { ...meta, name, data, stored };
  });

  const w = new Writer();
  const strings = new Map();
  const relocations = [];
  const blockHeaders = [];
  const dataBlocks = [];
  const saveString = (value) => {
    if (value === null || value === undefined) { w.u64(0); return; }
    if (!strings.has(value)) strings.set(value, []);
    strings.get(value).push(w.position);
    w.u64(0xffffffffffffffffn);
  };
  const relocate = () => relocations.push(w.position);
  const blockHeader = () => { blockHeaders.push(w.position); w.u32(0); w.u64(0); };

  w.raw(textEncoder.encode("SCNE"));
  w.u32(0);
  w.u32(((header.version.major << 24) | (header.version.major2 << 16) | (header.version.minor << 8) | header.version.minor2) >>> 0);
  w.u16(header.byteOrder);
  w.u8(header.alignment);
  w.u8(header.targetAddressSize);
  w.u32(0);
  w.u16(0);
  const ofsFirstBlock = w.position; w.u16(0);
  const ofsRelocationTable = w.position; w.u32(0);
  const ofsFileSize = w.position; w.u32(0);
  w.u32(files.length);
  const references = versionMinor >= 5 ? header.references || [] : [];
  w.u32(references.length);
  let ofsAsstStart = 0;
  let ofsReferenceArray = 0;
  let ofsFileArray;
  let ofsDictionary;
  if (versionMinor >= 5) {
    ofsAsstStart = w.position; w.u64(0);
    relocate(); ofsFileArray = w.position; w.u64(0);
    relocate(); ofsDictionary = w.position; w.u64(0);
    relocate(); saveString(header.name);
    relocate(); saveString(header.compressionName);
    relocate(); ofsReferenceArray = w.position; w.u64(0);
  } else {
    relocate(); ofsFileArray = w.position; w.u64(0);
    relocate(); ofsDictionary = w.position; w.u64(0);
    w.u64(0);
    relocate(); saveString(header.name);
  }

  const referenceOffset = w.position;
  for (const reference of references) { relocate(); saveString(reference); }
  const fileArrayOffset = w.position;
  const fileSlots = files.map(() => { relocate(); const at = w.position; w.u64(0); return at; });
  w.advance(40 * files.length); // reserved space, as written by the original tool

  const dictionaryOffset = w.position;
  w.raw(textEncoder.encode("_DIC"));
  w.u32(files.length);
  for (const node of buildBeaDictionary(files.map((file) => file.name))) {
    w.u32(node.reference);
    w.u16(node.left);
    w.u16(node.right);
    relocate();
    saveString(node.key);
  }

  const firstAssetOffset = w.position;
  files.forEach((file, index) => {
    w.patch64(fileSlots[index], w.position);
    w.raw(textEncoder.encode("ASST"));
    blockHeader();
    w.u16(file.unk);
    w.u16(file.unk2);
    w.u32(file.stored.length);
    w.u32(file.data.length);
    if (versionMinor >= 5) {
      const type = new Uint8Array(8);
      type.set(textEncoder.encode(file.fileType));
      w.raw(type);
    }
    w.u32(file.unknown3);
    if (versionMinor >= 6) { w.u64(file.fileId1); w.u64(file.fileId2); }
    dataBlocks.push({ at: w.position, data: file.stored });
    w.u64(0xffffffffffffffffn);
    relocate();
    saveString(file.name);
  });

  w.raw(textEncoder.encode("_STR"));
  blockHeader();
  w.u32(strings.size - 1);
  for (const [value, offsets] of strings) {
    for (const at of offsets) w.patch64(at, w.position);
    const encoded = textEncoder.encode(value);
    if (encoded.length > 0xffff) throw new Error("A BEA string is longer than 65535 bytes.");
    w.u16(encoded.length);
    w.raw(encoded);
    w.u8(0);
    w.align(2);
  }
  const sectionSize = w.position;

  w.align(alignment);
  const relocationTableOffset = w.position;
  w.raw(textEncoder.encode("_RLT"));
  const endOfBlock = w.position;
  w.u32(relocationTableOffset);
  w.u32(1);
  w.u32(0);
  relocations.sort((a, b) => a - b);
  w.u64(0);
  w.u32(0);
  w.u32(sectionSize);
  w.u32(0);
  w.u32(relocations.length);
  for (const at of relocations) { w.u32(at); w.u16(1); w.u8(1); w.u8(0); }
  const archiveSize = w.position;
  w.patch32(ofsRelocationTable, relocationTableOffset);

  for (const block of dataBlocks) {
    w.align(alignment);
    w.patch64(block.at, w.position);
    w.raw(block.data);
  }

  const view = w.view();
  blockHeaders.forEach((at, index) => {
    const last = index === blockHeaders.length - 1;
    const size = last ? endOfBlock - at : blockHeaders[index + 1] - at;
    view.setUint32(at, last ? 0 : size, true);
    view.setBigUint64(at + 4, BigInt(size), true);
  });
  w.patch64(ofsFileArray, fileArrayOffset);
  if (ofsAsstStart) w.patch64(ofsAsstStart, firstAssetOffset);
  view.setUint16(ofsFirstBlock, firstAssetOffset & 0xffff, true);
  if (firstAssetOffset > 0xffff) warnings.push("The first file record is beyond 64 KiB; the 16-bit first-block header field was truncated, as in the original tool.");
  w.patch64(ofsDictionary, dictionaryOffset);
  if (ofsReferenceArray) w.patch64(ofsReferenceArray, referenceOffset);
  w.patch32(ofsFileSize, archiveSize);
  return { bytes: w.result(), warnings };
}
