const PARAM_TYPES = Object.freeze([
  "Bool", "Float", "Int", "Vec2", "Vec3", "Vec4", "Color", "String32", "String64",
  "Curve1", "Curve2", "Curve3", "Curve4", "BufferInt", "BufferFloat", "String256",
  "Quaternion", "UInt", "BufferUInt", "BufferBinary", "StringRef",
]);

const MAX_ITEMS = 250_000;
const MAX_DEPTH = 64;

function assertRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`AAMP ${label} is outside the file or truncated.`);
  }
}

function hexHash(value) {
  return `0x${value.toString(16).padStart(8, "0")}`;
}

function createReader(input, littleEndian) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u8 = (offset, label = "byte") => {
    assertRange(bytes, offset, 1, label);
    return bytes[offset];
  };
  const u16 = (offset, label = "16-bit value") => {
    assertRange(bytes, offset, 2, label);
    return view.getUint16(offset, littleEndian);
  };
  const u32 = (offset, label = "32-bit value") => {
    assertRange(bytes, offset, 4, label);
    return view.getUint32(offset, littleEndian);
  };
  const i32 = (offset, label = "32-bit value") => {
    assertRange(bytes, offset, 4, label);
    return view.getInt32(offset, littleEndian);
  };
  const f32 = (offset, label = "float") => {
    assertRange(bytes, offset, 4, label);
    return view.getFloat32(offset, littleEndian);
  };
  return { bytes, view, littleEndian, u8, u16, u32, i32, f32 };
}

function parseParamValue(reader, type, offset, limit) {
  const { bytes, u8, u32, i32, f32, littleEndian } = reader;
  const typeName = PARAM_TYPES[type] || `Unknown${type}`;
  const requirePayload = (size) => {
    if (offset + size > limit) throw new Error(`AAMP ${typeName} value is truncated.`);
  };
  const floatVector = (count) => {
    requirePayload(count * 4);
    return Array.from({ length: count }, (_, index) => f32(offset + index * 4, `${typeName} component`));
  };
  const decodeString = (maximum) => {
    const endLimit = Math.min(limit, offset + maximum);
    if (offset > endLimit) throw new Error(`AAMP ${typeName} string offset is invalid.`);
    let end = offset;
    while (end < endLimit && bytes[end] !== 0) end += 1;
    return new TextDecoder("utf-8").decode(bytes.subarray(offset, end));
  };
  const curveCount = type >= 9 && type <= 12 ? type - 8 : 0;
  if (curveCount) {
    const curves = [];
    for (let curve = 0; curve < curveCount; curve += 1) {
      const base = offset + curve * 128;
      requirePayload((curve + 1) * 128);
      curves.push({
        flags: [u32(base), u32(base + 4)],
        samples: Array.from({ length: 30 }, (_, index) => f32(base + 8 + index * 4, `${typeName} sample`)),
      });
    }
    return curves;
  }

  switch (type) {
    case 0:
      requirePayload(1);
      return u8(offset) !== 0;
    case 1:
      requirePayload(4);
      return f32(offset);
    case 2:
      requirePayload(4);
      return i32(offset);
    case 3:
      return floatVector(2);
    case 4:
      return floatVector(3);
    case 5:
    case 6:
    case 16:
      return floatVector(4);
    case 7:
      return decodeString(32);
    case 8:
      return decodeString(64);
    case 15:
      return decodeString(256);
    case 20:
      return decodeString(limit - offset);
    case 17:
      requirePayload(4);
      return u32(offset);
    case 13:
    case 14:
    case 18:
    case 19: {
      const binary = type === 19;
      const itemSize = binary ? 1 : 4;
      const countOffset = offset - 4;
      if (countOffset < 0) throw new Error(`AAMP ${typeName} count is missing.`);
      const count = u32(countOffset, `${typeName} count`);
      if (count > MAX_ITEMS || offset + count * itemSize > limit) throw new Error(`AAMP ${typeName} buffer has an invalid length.`);
      if (binary) return Array.from(bytes.subarray(offset, offset + count));
      if (type === 14) return Array.from({ length: count }, (_, index) => f32(offset + index * 4));
      if (type === 13) return Array.from({ length: count }, (_, index) => i32(offset + index * 4));
      return Array.from({ length: count }, (_, index) => u32(offset + index * 4));
    }
    default:
      requirePayload(Math.max(0, limit - offset));
      return { rawHex: Array.from(bytes.subarray(offset, limit), (byte) => byte.toString(16).padStart(2, "0")).join("") };
  }
}

function decodeV1(reader, rootOffset) {
  let itemCount = 0;
  function parseEntry(offset, parentEnd) {
    if (++itemCount > MAX_ITEMS) throw new Error("AAMP has too many parameter entries.");
    assertRange(reader.bytes, offset, 12, "v1 entry header");
    const size = reader.u32(offset, "v1 entry size");
    if (size < 12 || offset + size > parentEnd) throw new Error("AAMP v1 entry size is invalid.");
    const type = reader.u32(offset + 4, "v1 entry type");
    const hash = reader.u32(offset + 8, "v1 entry hash");
    const payloadOffset = offset + 12;
    return {
      end: offset + size,
      value: { hash: hexHash(hash), type: PARAM_TYPES[type] || `Unknown${type}`, value: parseParamValue(reader, type, payloadOffset, offset + size) },
    };
  }

  function parseObject(offset, parentEnd, depth) {
    if (depth > MAX_DEPTH) throw new Error("AAMP nesting exceeds the safe depth limit.");
    assertRange(reader.bytes, offset, 16, "v1 object header");
    const size = reader.u32(offset, "v1 object size");
    const count = reader.u32(offset + 4, "v1 object entry count");
    const hash = reader.u32(offset + 8, "v1 object hash");
    const groupHash = reader.u32(offset + 12, "v1 object group hash");
    if (size < 16 || offset + size > parentEnd || count > MAX_ITEMS) throw new Error("AAMP v1 object bounds are invalid.");
    const entries = [];
    let cursor = offset + 16;
    for (let index = 0; index < count; index += 1) {
      const parsed = parseEntry(cursor, offset + size);
      entries.push(parsed.value);
      cursor = parsed.end;
    }
    if (cursor > offset + size) throw new Error("AAMP v1 object entries exceed the object size.");
    return {
      end: offset + size,
      value: { hash: hexHash(hash), groupHash: hexHash(groupHash), parameters: entries },
    };
  }

  function parseList(offset, parentEnd, depth) {
    if (depth > MAX_DEPTH) throw new Error("AAMP nesting exceeds the safe depth limit.");
    assertRange(reader.bytes, offset, 16, "v1 list header");
    const size = reader.u32(offset, "v1 list size");
    const hash = reader.u32(offset + 4, "v1 list hash");
    const childCount = reader.u32(offset + 8, "v1 child-list count");
    const objectCount = reader.u32(offset + 12, "v1 object count");
    if (size < 16 || offset + size > parentEnd || childCount + objectCount > MAX_ITEMS) {
      throw new Error("AAMP v1 list bounds are invalid.");
    }
    const lists = [];
    const objects = [];
    let cursor = offset + 16;
    for (let index = 0; index < childCount; index += 1) {
      const parsed = parseList(cursor, offset + size, depth + 1);
      lists.push(parsed.value);
      cursor = parsed.end;
    }
    for (let index = 0; index < objectCount; index += 1) {
      const parsed = parseObject(cursor, offset + size, depth + 1);
      objects.push(parsed.value);
      cursor = parsed.end;
    }
    return { end: offset + size, value: { hash: hexHash(hash), lists, objects } };
  }

  return parseList(rootOffset, reader.bytes.length, 0).value;
}

function decodeV2(reader, rootOffset) {
  let itemCount = 0;
  const active = new Set();
  function parseEntry(offset, parentEnd) {
    if (++itemCount > MAX_ITEMS) throw new Error("AAMP has too many parameter entries.");
    assertRange(reader.bytes, offset, 8, "v2 entry");
    const hash = reader.u32(offset, "v2 entry hash");
    const field = reader.u32(offset + 4, "v2 entry data pointer");
    const type = field >>> 24;
    const relativeOffset = field & 0x00ffffff;
    const valueOffset = relativeOffset === 0 ? 0 : offset + relativeOffset * 4;
    if (valueOffset && valueOffset >= parentEnd) throw new Error("AAMP v2 parameter pointer leaves its parent data.");
    const value = relativeOffset === 0 &&
      [7, 8, 15, 20].includes(type)
      ? ""
      : relativeOffset === 0
        ? null
        : parseParamValue(reader, type, valueOffset, parentEnd);
    return { hash: hexHash(hash), type: PARAM_TYPES[type] || `Unknown${type}`, value };
  }

  function parseObject(offset, parentEnd, depth) {
    if (depth > MAX_DEPTH) throw new Error("AAMP nesting exceeds the safe depth limit.");
    assertRange(reader.bytes, offset, 8, "v2 object header");
    const hash = reader.u32(offset, "v2 object hash");
    const entryOffsetUnits = reader.u16(offset + 4, "v2 parameter offset");
    const count = reader.u16(offset + 6, "v2 parameter count");
    if (count > MAX_ITEMS) throw new Error("AAMP v2 object has too many parameters.");
    const entriesStart = entryOffsetUnits ? offset + entryOffsetUnits * 4 : 0;
    if (count && (!entriesStart || entriesStart + count * 8 > parentEnd)) throw new Error("AAMP v2 object parameter table is invalid.");
    const parameters = [];
    for (let index = 0; index < count; index += 1) {
      parameters.push(parseEntry(entriesStart + index * 8, parentEnd));
    }
    return { hash: hexHash(hash), parameters };
  }

  function parseList(offset, parentEnd, depth) {
    if (depth > MAX_DEPTH) throw new Error("AAMP nesting exceeds the safe depth limit.");
    if (active.has(offset)) throw new Error("AAMP v2 list contains a recursive offset.");
    active.add(offset);
    assertRange(reader.bytes, offset, 12, "v2 list header");
    const hash = reader.u32(offset, "v2 list hash");
    const childOffsetUnits = reader.u16(offset + 4, "v2 child-list offset");
    const childCount = reader.u16(offset + 6, "v2 child-list count");
    const objectOffsetUnits = reader.u16(offset + 8, "v2 object offset");
    const objectCount = reader.u16(offset + 10, "v2 object count");
    if (childCount + objectCount > MAX_ITEMS) throw new Error("AAMP v2 list has too many children.");
    const lists = [];
    const objects = [];
    const childStart = childOffsetUnits ? offset + childOffsetUnits * 4 : 0;
    const objectStart = objectOffsetUnits ? offset + objectOffsetUnits * 4 : 0;
    if (childCount && (!childStart || childStart + childCount * 12 > parentEnd)) throw new Error("AAMP v2 child-list table is invalid.");
    if (objectCount && (!objectStart || objectStart + objectCount * 8 > parentEnd)) throw new Error("AAMP v2 object table is invalid.");
    for (let index = 0; index < childCount; index += 1) {
      lists.push(parseList(childStart + index * 12, parentEnd, depth + 1));
    }
    for (let index = 0; index < objectCount; index += 1) {
      objects.push(parseObject(objectStart + index * 8, parentEnd, depth + 1));
    }
    active.delete(offset);
    return { hash: hexHash(hash), lists, objects };
  }

  return parseList(rootOffset, reader.bytes.length, 0);
}

export function decodeAamp(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 24 || String.fromCharCode(...bytes.subarray(0, 4)) !== "AAMP") {
    throw new Error("Not a valid AAMP parameter archive.");
  }
  const probe = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleVersion = probe.getUint32(4, true);
  const littleEndian = littleVersion === 1 || littleVersion === 2 ||
    (probe.getUint32(8, true) & 1) === 1;
  const reader = createReader(bytes, littleEndian);
  const version = reader.u32(4, "AAMP version");
  const flags = reader.u32(8, "AAMP flags");
  const pioVersion = reader.u32(16, "AAMP parameter-object version");
  let parameterObjectType = "";
  let rootOffset;
  let root;

  if (version === 1) {
    const typeLength = reader.u32(20, "AAMP type-string length");
    if (typeLength > bytes.length - 24) throw new Error("AAMP v1 type string exceeds the file.");
    parameterObjectType = new TextDecoder("utf-8").decode(bytes.subarray(24, 24 + typeLength)).replace(/\0.*$/s, "");
    rootOffset = 24 + typeLength;
    root = decodeV1(reader, rootOffset);
  } else if (version === 2) {
    assertRange(bytes, 0, 0x30, "v2 header");
    const typeOffset = reader.u32(20, "AAMP type-string offset");
    if (typeOffset > bytes.length - 0x30) throw new Error("AAMP v2 type-string offset exceeds the file.");
    const typeLength = Math.min(typeOffset || 64, 256);
    let end = 0x30;
    while (end < 0x30 + typeLength && bytes[end] !== 0) end += 1;
    parameterObjectType = new TextDecoder("utf-8").decode(bytes.subarray(0x30, end));
    rootOffset = 0x30 + typeOffset;
    if (rootOffset >= bytes.length) throw new Error("AAMP v2 root offset exceeds the file.");
    root = decodeV2(reader, rootOffset);
  } else {
    throw new Error(`Unsupported AAMP version ${version}.`);
  }

  return {
    metadata: {
      format: "AAMP",
      version,
      byteOrder: littleEndian ? "little-endian" : "big-endian",
      flags: hexHash(flags),
      parameterObjectVersion: pioVersion,
      parameterObjectType,
      reservedHeaderBytes: Array.from(bytes.subarray(12, 16)),
      opaqueHeaderBytes: version === 2 ? Array.from(bytes.subarray(24, 48)) : [],
      rootOffset,
      listCount: countLists(root),
      objectCount: countObjects(root),
      parameterCount: countParameters(root),
    },
    root,
  };
}

function aampHash(value) {
  const result = typeof value === "string" && /^0x[0-9a-f]+$/i.test(value)
    ? Number.parseInt(value.slice(2), 16)
    : Number(value);
  if (!Number.isInteger(result) || result < 0 || result > 0xffffffff) {
    throw new Error(`Invalid AAMP hash: ${String(value)}.`);
  }
  return result;
}

function aampBytes(parts) {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function aampWriter(littleEndian) {
  return {
    u8(value) {
      return Uint8Array.of(Number(value) & 0xff);
    },
    u16(value) {
      const bytes = new Uint8Array(2);
      new DataView(bytes.buffer).setUint16(0, Number(value), littleEndian);
      return bytes;
    },
    u32(value) {
      const bytes = new Uint8Array(4);
      new DataView(bytes.buffer).setUint32(0, Number(value) >>> 0, littleEndian);
      return bytes;
    },
    i32(value) {
      if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) throw new Error("AAMP integer is outside the signed 32-bit range.");
      const bytes = new Uint8Array(4);
      new DataView(bytes.buffer).setInt32(0, value, littleEndian);
      return bytes;
    },
    f32(value) {
      if (!Number.isFinite(Number(value))) throw new Error("AAMP float must be finite.");
      const bytes = new Uint8Array(4);
      new DataView(bytes.buffer).setFloat32(0, Number(value), littleEndian);
      return bytes;
    },
  };
}

function encodeAampValue(type, value, writer, typeId) {
  const vectorSizes = { Vec2: 2, Vec3: 3, Vec4: 4, Color: 4, Quaternion: 4 };
  if (type === "Bool") {
    if (typeof value !== "boolean") throw new Error("AAMP boolean values must be true or false.");
    return writer.u8(value ? 1 : 0);
  }
  if (type === "Float") return writer.f32(value);
  if (type === "Int") return writer.i32(value);
  if (type === "UInt") {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new Error("AAMP unsigned integer is outside the 32-bit range.");
    return writer.u32(value);
  }
  if (vectorSizes[type]) {
    if (!Array.isArray(value) || value.length !== vectorSizes[type]) throw new Error(`AAMP ${type} needs ${vectorSizes[type]} components.`);
    return aampBytes(value.map((component) => writer.f32(component)));
  }
  const stringLimits = { String32: 32, String64: 64, String256: 256, StringRef: 1024 };
  if (stringLimits[type]) {
    const stringBytes = new TextEncoder().encode(String(value));
    if (stringBytes.length >= stringLimits[type]) throw new Error(`${type} exceeds its fixed field limit.`);
    return aampBytes([stringBytes, Uint8Array.of(0)]);
  }
  const bufferTypes = { BufferInt: "i32", BufferFloat: "f32", BufferUInt: "u32", BufferBinary: "u8" };
  if (bufferTypes[type]) {
    if (!Array.isArray(value) || value.length > MAX_ITEMS) throw new Error(`${type} must be an array of supported values.`);
    if (type === "BufferBinary" && value.some((item) => !Number.isInteger(item) || item < 0 || item > 255)) {
      throw new Error("BufferBinary values must be bytes from 0 to 255.");
    }
    const encode = bufferTypes[type] === "i32" ? writer.i32
      : bufferTypes[type] === "f32" ? writer.f32
        : bufferTypes[type] === "u32" ? writer.u32
          : (item) => writer.u8(item);
    return aampBytes(value.map((item) => encode(item)));
  }
  const curveTypes = { Curve1: 1, Curve2: 2, Curve3: 3, Curve4: 4 };
  if (curveTypes[type]) {
    if (!Array.isArray(value) || value.length !== curveTypes[type]) throw new Error(`${type} requires ${curveTypes[type]} curve records.`);
    return aampBytes(value.map((curve) => {
      if (!Array.isArray(curve.samples) || curve.samples.length !== 30) throw new Error(`${type} curve records need 30 samples.`);
      if (!Array.isArray(curve.flags) || curve.flags.length !== 2) throw new Error(`${type} curve records need two flags.`);
      return aampBytes([...curve.flags.map((flag) => writer.u32(flag)), ...curve.samples.map((sample) => writer.f32(sample))]);
    }));
  }
  if (Number.isInteger(typeId) && value && typeof value.rawHex === "string" &&
      value.rawHex.length <= 512 * 1024 * 1024 && /^(?:[0-9a-f]{2})*$/i.test(value.rawHex)) {
    return Uint8Array.from(value.rawHex.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16));
  }
  throw new Error(`AAMP type “${type}” cannot be rebuilt.`);
}

export function encodeAampV1(root, metadata = {}) {
  if (!root || typeof root !== "object" || !Array.isArray(root.lists) || !Array.isArray(root.objects)) {
    throw new Error("AAMP root must contain lists and objects arrays.");
  }
  const littleEndian = metadata.byteOrder !== "big-endian";
  const writer = aampWriter(littleEndian);
  function buildEntry(entry) {
    const type = PARAM_TYPES.indexOf(entry.type);
    const typeId = type >= 0 ? type : /^Unknown\d+$/.test(entry.type) ? Number(entry.type.slice(7)) : -1;
    if (typeId < 0 || typeId > 0xffffffff) throw new Error(`Unsupported AAMP entry type ${String(entry.type)}.`);
    const payload = encodeAampValue(entry.type, entry.value, writer, typeId);
    return aampBytes([writer.u32(12 + payload.length), writer.u32(typeId), writer.u32(aampHash(entry.hash)), payload]);
  }
  function buildObject(object) {
    if (!Array.isArray(object.parameters)) throw new Error("AAMP objects must contain a parameters array.");
    const entries = object.parameters.map(buildEntry);
    return aampBytes([
      writer.u32(16 + entries.reduce((size, entry) => size + entry.length, 0)),
      writer.u32(entries.length),
      writer.u32(aampHash(object.hash)),
      writer.u32(aampHash(object.groupHash)),
      ...entries,
    ]);
  }
  function buildList(list, depth = 0) {
    if (depth > MAX_DEPTH || !Array.isArray(list.lists) || !Array.isArray(list.objects)) {
      throw new Error("AAMP list is malformed or too deeply nested.");
    }
    const children = list.lists.map((child) => buildList(child, depth + 1));
    const objects = list.objects.map(buildObject);
    return aampBytes([
      writer.u32(16 + children.reduce((sum, child) => sum + child.length, 0) + objects.reduce((sum, object) => sum + object.length, 0)),
      writer.u32(aampHash(list.hash)),
      writer.u32(children.length),
      writer.u32(objects.length),
      ...children,
      ...objects,
    ]);
  }

  const typeBytes = new TextEncoder().encode(String(metadata.parameterObjectType || ""));
  if (typeBytes.length > 255) throw new Error("AAMP parameter-object type name is too long.");
  const rootBytes = buildList(root);
  const header = new Uint8Array(24);
  header.set(new TextEncoder().encode("AAMP"));
  const headerView = new DataView(header.buffer);
  headerView.setUint32(4, 1, littleEndian);
  const reservedHeaderBytes = metadata.reservedHeaderBytes;
  if (reservedHeaderBytes !== undefined) {
    if (!Array.isArray(reservedHeaderBytes) || reservedHeaderBytes.length !== 4 ||
        reservedHeaderBytes.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
      throw new Error("AAMP reserved header bytes are invalid.");
    }
    header.set(reservedHeaderBytes, 12);
  }
  const flags = metadata.flags ? aampHash(metadata.flags) : 0;
  headerView.setUint32(8, (flags & 0xfffffffe) | (littleEndian ? 1 : 0), littleEndian);
  headerView.setUint32(16, Number(metadata.parameterObjectVersion) || 0, littleEndian);
  headerView.setUint32(20, typeBytes.length, littleEndian);
  return aampBytes([header, typeBytes, rootBytes]);
}

export function encodeAampV2(root, metadata = {}) {
  if (!root || typeof root !== "object" || !Array.isArray(root.lists) || !Array.isArray(root.objects)) {
    throw new Error("AAMP v2 root must contain lists and objects arrays.");
  }
  const littleEndian = metadata.byteOrder !== "big-endian";
  const writer = aampWriter(littleEndian);
  let buffer = new Uint8Array(4096);
  let view = new DataView(buffer.buffer);
  let cursor = 0;
  const ensure = (length) => {
    if (length > 512 * 1024 * 1024) throw new Error("AAMP v2 output exceeds the 512 MiB browser limit.");
    if (length <= buffer.length) return;
    let size = buffer.length;
    while (size < length) size = Math.min(512 * 1024 * 1024, size * 2);
    const next = new Uint8Array(size);
    next.set(buffer);
    buffer = next;
    view = new DataView(buffer.buffer);
  };
  const allocate = (length, alignment = 4) => {
    if (!Number.isSafeInteger(length) || length < 0) throw new Error("AAMP v2 contains an invalid block size.");
    cursor = Math.ceil(cursor / alignment) * alignment;
    ensure(cursor + length);
    const offset = cursor;
    cursor += length;
    return offset;
  };
  const offsetUnits = (from, to, maximum, label) => {
    const delta = to - from;
    if (delta < 0 || delta % 4 !== 0 || delta / 4 > maximum) {
      throw new Error(`AAMP v2 ${label} offset is outside the supported range.`);
    }
    return delta / 4;
  };
  const setBytes = (offset, bytes) => {
    ensure(offset + bytes.length);
    buffer.set(bytes, offset);
  };
  const isStringType = (type) => ["String32", "String64", "String256", "StringRef"].includes(type);
  const isBufferType = (type) => ["BufferInt", "BufferFloat", "BufferUInt", "BufferBinary"].includes(type);
  let parameterCount = 0;

  function writeList(list, offset, depth = 0) {
    if (depth > MAX_DEPTH || !Array.isArray(list?.lists) || !Array.isArray(list?.objects)) {
      throw new Error("AAMP v2 list is malformed or too deeply nested.");
    }
    if (list.lists.length > 0xffff || list.objects.length > 0xffff) {
      throw new Error("AAMP v2 list has too many children to encode.");
    }
    view.setUint32(offset, aampHash(list.hash), littleEndian);
    const childTable = list.lists.length ? allocate(list.lists.length * 12) : 0;
    const objectTable = list.objects.length ? allocate(list.objects.length * 8) : 0;
    view.setUint16(offset + 4, childTable ? offsetUnits(offset, childTable, 0xffff, "child-list table") : 0, littleEndian);
    view.setUint16(offset + 6, list.lists.length, littleEndian);
    view.setUint16(offset + 8, objectTable ? offsetUnits(offset, objectTable, 0xffff, "object table") : 0, littleEndian);
    view.setUint16(offset + 10, list.objects.length, littleEndian);
    list.lists.forEach((child, index) => writeList(child, childTable + index * 12, depth + 1));
    list.objects.forEach((object, index) => writeObject(object, objectTable + index * 8));
  }

  function writeObject(object, offset) {
    if (!Array.isArray(object?.parameters) || object.parameters.length > 0xffff) {
      throw new Error("AAMP v2 objects must contain at most 65,535 parameters.");
    }
    const entries = object.parameters;
    parameterCount += entries.length;
    if (parameterCount > MAX_ITEMS) throw new Error("AAMP v2 has too many parameter entries.");
    view.setUint32(offset, aampHash(object.hash), littleEndian);
    const table = entries.length ? allocate(entries.length * 8) : 0;
    view.setUint16(offset + 4, table ? offsetUnits(offset, table, 0xffff, "parameter table") : 0, littleEndian);
    view.setUint16(offset + 6, entries.length, littleEndian);
    entries.forEach((entry, index) => {
      const entryOffset = table + index * 8;
      const typeId = PARAM_TYPES.indexOf(entry.type);
      const unknownMatch = /^Unknown(\d+)$/.exec(String(entry.type));
      const numericType = typeId >= 0 ? typeId : unknownMatch ? Number(unknownMatch[1]) : -1;
      if (!Number.isInteger(numericType) || numericType < 0 || numericType > 0xff || unknownMatch) {
        throw new Error(`AAMP v2 type ${String(entry.type)} cannot be rebuilt safely.`);
      }
      view.setUint32(entryOffset, aampHash(entry.hash), littleEndian);
      if (entry.value === null || (isStringType(entry.type) && entry.value === "")) {
        view.setUint32(entryOffset + 4, numericType << 24, littleEndian);
        return;
      }
      let payload = encodeAampValue(entry.type, entry.value, writer, numericType);
      let valueOffset;
      if (isBufferType(entry.type)) {
        if (!Array.isArray(entry.value) || entry.value.length > MAX_ITEMS) {
          throw new Error(`${entry.type} must be an array of supported values.`);
        }
        const block = allocate(4 + payload.length);
        setBytes(block, writer.u32(entry.value.length));
        setBytes(block + 4, payload);
        valueOffset = block + 4;
      } else {
        const block = allocate(payload.length);
        setBytes(block, payload);
        valueOffset = block;
      }
      const relativeOffset = offsetUnits(entryOffset, valueOffset, 0x00ffffff, "parameter payload");
      view.setUint32(entryOffset + 4, ((numericType << 24) | relativeOffset) >>> 0, littleEndian);
    });
  }

  const headerOffset = allocate(0x30);
  if (headerOffset !== 0) throw new Error("AAMP v2 header allocation failed.");
  buffer.set(new TextEncoder().encode("AAMP"), 0);
  const typeBytes = new TextEncoder().encode(String(metadata.parameterObjectType || ""));
  if (typeBytes.length > 255) throw new Error("AAMP parameter-object type name is too long.");
  const typeStorageLength = Math.ceil((typeBytes.length + 1) / 4) * 4;
  const typeOffset = allocate(typeStorageLength);
  setBytes(typeOffset, aampBytes([typeBytes, Uint8Array.of(0)]));
  const rootOffset = allocate(12);
  view.setUint32(4, 2, littleEndian);
  const flags = metadata.flags ? aampHash(metadata.flags) : 0;
  view.setUint32(8, (flags & 0xfffffffe) | (littleEndian ? 1 : 0), littleEndian);
  view.setUint32(16, Number(metadata.parameterObjectVersion) || 0, littleEndian);
  view.setUint32(20, rootOffset - 0x30, littleEndian);
  writeList(root, rootOffset, 0);
  const reservedHeaderBytes = metadata.reservedHeaderBytes;
  if (reservedHeaderBytes !== undefined) {
    if (!Array.isArray(reservedHeaderBytes) || reservedHeaderBytes.length !== 4 ||
        reservedHeaderBytes.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
      throw new Error("AAMP reserved header bytes are invalid.");
    }
    buffer.set(reservedHeaderBytes, 12);
  }
  const opaqueHeaderBytes = metadata.opaqueHeaderBytes;
  if (opaqueHeaderBytes !== undefined) {
    if (!Array.isArray(opaqueHeaderBytes) || opaqueHeaderBytes.length !== 24 ||
        opaqueHeaderBytes.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
      throw new Error("AAMP opaque header bytes are invalid.");
    }
    buffer.set(opaqueHeaderBytes, 24);
  }
  return buffer.slice(0, cursor);
}

function countLists(list) {
  return 1 + (list.lists || []).reduce((sum, child) => sum + countLists(child), 0);
}

function countObjects(list) {
  return (list.objects || []).length + (list.lists || []).reduce((sum, child) => sum + countObjects(child), 0);
}

function countParameters(list) {
  return (list.objects || []).reduce((sum, object) => sum + object.parameters.length, 0) +
    (list.lists || []).reduce((sum, child) => sum + countParameters(child), 0);
}
