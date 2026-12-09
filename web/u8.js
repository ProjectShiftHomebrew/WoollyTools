const MAX_U8_NODES = 1_000_000;
const MAX_U8_EXPANDED_BYTES = 512 * 1024 * 1024;

export function isU8Archive(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4) return false;
  const bigEndian = bytes[0] === 0x55 && bytes[1] === 0xaa && bytes[2] === 0x38 && bytes[3] === 0x2d;
  const littleEndian = bytes[0] === 0x2d && bytes[1] === 0x38 && bytes[2] === 0xaa && bytes[3] === 0x55;
  return bigEndian || littleEndian;
}

export function isNintendoLzHeader(bytes) {
  return bytes instanceof Uint8Array && bytes.byteLength >= 4 && (bytes[0] === 0x10 || bytes[0] === 0x11);
}

export function decompressNintendoLz(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!isNintendoLzHeader(bytes)) throw new Error("The file does not have a Nintendo LZ10/LZ11 header.");
  let outputSize = bytes[1] | (bytes[2] << 8) | (bytes[3] << 16);
  let cursor = 4;
  if (outputSize === 0) {
    if (bytes.length < 8) throw new Error("The extended Nintendo LZ size header is truncated.");
    outputSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
    cursor = 8;
  }
  if (outputSize < 1 || outputSize > MAX_U8_EXPANDED_BYTES) {
    throw new Error("The Nintendo LZ archive expands beyond the 512 MiB browser limit.");
  }

  const output = new Uint8Array(outputSize);
  let written = 0;
  const readByte = () => {
    if (cursor >= bytes.length) throw new Error("The Nintendo LZ stream is truncated.");
    return bytes[cursor++];
  };
  while (written < outputSize) {
    const flags = readByte();
    for (let bit = 7; bit >= 0 && written < outputSize; bit -= 1) {
      if ((flags & (1 << bit)) === 0) {
        output[written++] = readByte();
        continue;
      }

      let length;
      let distance;
      if (bytes[0] === 0x10) {
        const first = readByte();
        const second = readByte();
        length = (first >>> 4) + 3;
        distance = (((first & 0x0f) << 8) | second) + 1;
      } else {
        const first = readByte();
        const kind = first >>> 4;
        if (kind === 0) {
          const second = readByte();
          const third = readByte();
          length = ((first & 0x0f) << 4) | (second >>> 4);
          length += 0x11;
          distance = (((second & 0x0f) << 8) | third) + 1;
        } else if (kind === 1) {
          const second = readByte();
          const third = readByte();
          const fourth = readByte();
          length = ((first & 0x0f) << 12) | (second << 4) | (third >>> 4);
          length += 0x111;
          distance = (((third & 0x0f) << 8) | fourth) + 1;
        } else {
          const second = readByte();
          length = kind + 1;
          distance = (((first & 0x0f) << 8) | second) + 1;
        }
      }

      if (distance > written) throw new Error("The Nintendo LZ stream references data before its output buffer.");
      for (let copied = 0; copied < length && written < outputSize; copied += 1) {
        output[written] = output[written - distance];
        written += 1;
      }
    }
  }
  return output;
}

export function wrapNintendoLzLiterals(input, type) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (type !== 0x10 && type !== 0x11) throw new Error("Only Nintendo LZ10 and LZ11 wrappers are supported.");
  if (!bytes.length || bytes.length > MAX_U8_EXPANDED_BYTES) {
    throw new Error("The U8 archive size is outside the 512 MiB browser limit.");
  }
  const extended = bytes.length > 0xffffff;
  const headerSize = extended ? 8 : 4;
  const wrappedLength = headerSize + bytes.length + Math.ceil(bytes.length / 8);
  if (wrappedLength > MAX_U8_EXPANDED_BYTES) throw new Error("The rebuilt LZ archive would exceed the 512 MiB browser limit.");
  const output = new Uint8Array(wrappedLength);
  output[0] = type;
  if (extended) new DataView(output.buffer).setUint32(4, bytes.length, true);
  else {
    output[1] = bytes.length & 0xff;
    output[2] = (bytes.length >>> 8) & 0xff;
    output[3] = (bytes.length >>> 16) & 0xff;
  }
  let source = 0;
  let target = headerSize;
  while (source < bytes.length) {
    output[target++] = 0;
    const count = Math.min(8, bytes.length - source);
    output.set(bytes.subarray(source, source + count), target);
    source += count;
    target += count;
  }
  return output;
}

export function encodeU8Archive(entries, { byteOrder = "big-endian" } = {}) {
  if (!Array.isArray(entries) || entries.length > MAX_U8_NODES) {
    throw new Error("The U8 file table is invalid or too large.");
  }
  const root = { type: "directory", name: "", children: new Map() };
  for (const [index, entry] of entries.entries()) {
    const path = String(entry?.path || entry?.name || "").replace(/\\/g, "/");
    const parts = path.split("/");
    if (!path || path.startsWith("/") || parts.some((part) => !part || part === "." || part === "..")) {
      throw new Error(`U8 entry ${index + 1} has an invalid relative path.`);
    }
    for (const part of parts) {
      if (part.includes("\0") || [...part].some((character) => character.charCodeAt(0) > 0x7f)) {
        throw new Error(`U8 entry ${path} contains a name that is not supported by the archive's ASCII string table.`);
      }
    }
    let directory = root;
    for (const part of parts.slice(0, -1)) {
      const existing = directory.children.get(part);
      if (existing && existing.type !== "directory") {
        throw new Error(`U8 path ${path} conflicts with a file named ${part}.`);
      }
      if (existing) directory = existing;
      else {
        const child = { type: "directory", name: part, children: new Map() };
        directory.children.set(part, child);
        directory = child;
      }
    }
    const name = parts.at(-1);
    if (directory.children.has(name)) throw new Error(`U8 contains a duplicate path ${path}.`);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || 0);
    directory.children.set(name, { type: "file", name, data });
  }

  const nodes = [];
  const visit = (directory, parentIndex = 0) => {
    const index = nodes.length;
    nodes.push({ type: "directory", name: directory.name, parentIndex, endIndex: 0 });
    const children = [...directory.children.values()].sort((left, right) => left.name.localeCompare(right.name));
    for (const child of children) {
      if (child.type === "directory") visit(child, index);
      else nodes.push(child);
    }
    nodes[index].endIndex = nodes.length;
  };
  visit(root);
  if (nodes.length > MAX_U8_NODES) throw new Error("The expanded U8 directory tree is too large.");

  const stringBytes = [0];
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (index === 0) {
      node.nameOffset = 0;
      continue;
    }
    node.nameOffset = stringBytes.length;
    if (node.nameOffset > 0x00ffffff) throw new Error("The U8 string table is too large.");
    for (const character of node.name) stringBytes.push(character.charCodeAt(0));
    stringBytes.push(0);
  }

  const rootOffset = 0x20;
  const nodeSectionSize = nodes.length * 12 + stringBytes.length;
  const align32 = (value) => Math.ceil(value / 0x20) * 0x20;
  const fileDataOffset = align32(rootOffset + nodeSectionSize);
  let totalLength = fileDataOffset;
  for (const node of nodes) {
    if (node.type !== "file") continue;
    totalLength = align32(totalLength);
    node.dataOffset = totalLength;
    totalLength += node.data.length;
    if (totalLength > MAX_U8_EXPANDED_BYTES) throw new Error("The rebuilt U8 archive exceeds the 512 MiB browser limit.");
  }
  const output = new Uint8Array(totalLength);
  const view = new DataView(output.buffer);
  const littleEndian = byteOrder === "little-endian";
  view.setUint32(0, 0x55aa382d, littleEndian);
  view.setUint32(4, rootOffset, littleEndian);
  view.setUint32(8, nodeSectionSize, littleEndian);
  view.setUint32(12, fileDataOffset, littleEndian);
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    const offset = rootOffset + index * 12;
    view.setUint32(offset, (node.type === "directory" ? 0x01000000 : 0) | node.nameOffset, littleEndian);
    view.setUint32(offset + 4, node.type === "directory" ? node.parentIndex : node.dataOffset, littleEndian);
    view.setUint32(offset + 8, node.type === "directory" ? node.endIndex : node.data.length, littleEndian);
    if (node.type === "file") output.set(node.data, node.dataOffset);
  }
  output.set(stringBytes, rootOffset + nodes.length * 12);
  return output;
}

export function extractU8Archive(input) {
  let bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let compression = "";
  if (!isU8Archive(bytes) && isNintendoLzHeader(bytes)) {
    compression = bytes[0] === 0x10 ? "Nintendo LZ10" : "Nintendo LZ11";
    bytes = decompressNintendoLz(bytes);
  }
  if (!isU8Archive(bytes)) throw new Error("The selected file does not have a U8 archive signature.");
  if (bytes.byteLength < 0x20) throw new Error("The U8 header is truncated.");

  const bigEndian = bytes[0] === 0x55;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readU32 = (offset) => {
    if (offset < 0 || offset + 4 > bytes.byteLength) throw new Error("A U8 header or node field is outside the file.");
    return view.getUint32(offset, !bigEndian);
  };
  const rootOffset = readU32(4);
  const nodeSectionSize = readU32(8);
  const dataOffset = readU32(12);
  if (rootOffset < 0x20 || rootOffset + 12 > bytes.byteLength) {
    throw new Error("The U8 root node offset is outside the archive.");
  }
  const rootFlags = readU32(rootOffset);
  if ((rootFlags >>> 24) !== 1 || (rootFlags & 0x00ffffff) !== 0) {
    throw new Error("The U8 root node is not a valid root directory.");
  }
  const nodeCount = readU32(rootOffset + 8);
  if (nodeCount < 1 || nodeCount > MAX_U8_NODES) {
    throw new Error(`The U8 node count must be between 1 and ${MAX_U8_NODES.toLocaleString()}.`);
  }
  const nodesEnd = rootOffset + nodeCount * 12;
  const stringsEnd = rootOffset + nodeSectionSize;
  if (!Number.isSafeInteger(nodesEnd) || nodesEnd > bytes.byteLength || stringsEnd < nodesEnd || stringsEnd > bytes.byteLength) {
    throw new Error("The U8 node or string table range is outside the archive.");
  }
  if (dataOffset < stringsEnd || dataOffset > bytes.byteLength) {
    throw new Error("The U8 file-data offset is outside the archive.");
  }
  const stringStart = nodesEnd;
  const readName = (nameOffset, nodeIndex) => {
    let cursor = stringStart + nameOffset;
    if (cursor < stringStart || cursor >= stringsEnd) {
      if (nodeIndex === 0 && nameOffset === 0) return "";
      throw new Error(`U8 node ${nodeIndex} has a name outside the string table.`);
    }
    const start = cursor;
    while (cursor < stringsEnd && bytes[cursor] !== 0) cursor += 1;
    if (cursor >= stringsEnd) throw new Error(`U8 node ${nodeIndex} has an unterminated name.`);
    let name = "";
    for (const byte of bytes.subarray(start, cursor)) {
      if (byte > 0x7f) throw new Error(`U8 node ${nodeIndex} has a non-ASCII name that this editor cannot safely decode.`);
      name += String.fromCharCode(byte);
    }
    if (nodeIndex > 0 && (!name || name === "." || name === ".." || /[\\/]/.test(name))) {
      throw new Error(`U8 node ${nodeIndex} has an unsafe path component.`);
    }
    return name;
  };

  const root = {
    index: 0,
    type: 1,
    parentIndex: 0,
    endIndex: nodeCount,
    name: "Root",
    path: "",
  };
  const directories = [root];
  const entries = [];
  for (let index = 1; index < nodeCount; index += 1) {
    while (directories.length > 1 && directories.at(-1).endIndex <= index) directories.pop();
    const offset = rootOffset + index * 12;
    const flags = readU32(offset);
    const type = flags >>> 24;
    const nameOffset = flags & 0x00ffffff;
    const setting1 = readU32(offset + 4);
    const setting2 = readU32(offset + 8);
    const name = readName(nameOffset, index);
    const parent = directories.at(-1);
    if (!parent || parent.endIndex <= index) throw new Error(`U8 node ${index} is outside its parent directory.`);
    const path = parent.path ? `${parent.path}/${name}` : name;
    if (type === 1) {
      if (setting1 !== parent.index || setting2 <= index || setting2 > parent.endIndex) {
        throw new Error(`U8 directory node ${index} has an invalid parent or end index.`);
      }
      const directory = { index, type, parentIndex: setting1, endIndex: setting2, name, path };
      directories.push(directory);
      continue;
    }
    if (type !== 0) throw new Error(`U8 node ${index} has unsupported node type ${type}.`);
    const fileOffset = setting1;
    const fileSize = setting2;
    const fileEnd = fileOffset + fileSize;
    if (!Number.isSafeInteger(fileEnd) || fileEnd > bytes.byteLength
      || (fileSize > 0 && fileOffset < dataOffset)) {
      throw new Error(`U8 file ${path} points outside the archive data.`);
    }
    entries.push({ name: path, data: bytes.slice(fileOffset, fileEnd) });
  }

  return {
    format: "U8 archive",
    compression,
    byteOrder: bigEndian ? "big-endian" : "little-endian",
    nodeCount,
    entries,
  };
}
