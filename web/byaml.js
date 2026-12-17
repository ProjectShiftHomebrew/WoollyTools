// SPDX-License-Identifier: GPL-3.0-only
// JavaScript port of Switch Toolbox BYML reading and writing logic; see wiiu-extractors/ATTRIBUTIONS.md.

const TYPE = Object.freeze({
  STRING_INDEX: 0xa0,
  PATH_INDEX: 0xa1,
  ARRAY: 0xc0,
  DICTIONARY: 0xc1,
  STRING_ARRAY: 0xc2,
  PATH_ARRAY: 0xc3,
  BOOLEAN: 0xd0,
  INTEGER: 0xd1,
  FLOAT: 0xd2,
  UINTEGER: 0xd3,
  LONG: 0xd4,
  ULONG: 0xd5,
  DOUBLE: 0xd6,
  NULL: 0xff,
});

const CONTAINER_TYPES = new Set([TYPE.ARRAY, TYPE.DICTIONARY, TYPE.STRING_ARRAY, TYPE.PATH_ARRAY]);
const TYPED_JSON_VALUES = new Map([
  ["uinteger", TYPE.UINTEGER],
  ["long", TYPE.LONG],
  ["ulong", TYPE.ULONG],
  ["double", TYPE.DOUBLE],
]);
const MAX_COLLECTION_ITEMS = 1_000_000;
const MAX_RECURSION_DEPTH = 128;

function assertRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`BYAML ${label} is truncated or outside the file.`);
  }
}

function makeReader(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 16) throw new Error("BYAML header is truncated.");
  const signature = String.fromCharCode(bytes[0], bytes[1]);
  if (signature !== "BY" && signature !== "YB") {
    throw new Error("Not a BYAML file (expected BY or YB signature).");
  }
  const littleEndian = signature === "YB";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset) => {
    assertRange(bytes, offset, 2, "16-bit value");
    return view.getUint16(offset, littleEndian);
  };
  const u32 = (offset) => {
    assertRange(bytes, offset, 4, "32-bit value");
    return view.getUint32(offset, littleEndian);
  };
  const i32 = (offset) => {
    assertRange(bytes, offset, 4, "32-bit value");
    return view.getInt32(offset, littleEndian);
  };
  const f32 = (offset) => {
    assertRange(bytes, offset, 4, "float");
    return view.getFloat32(offset, littleEndian);
  };
  const typeAt = (offset) => {
    if (!Number.isInteger(offset) || offset < 0 || offset >= bytes.length) return 0;
    const type = bytes[offset];
    return Object.values(TYPE).includes(type) ? type : 0;
  };

  let shiftJisDecoder;
  if (!littleEndian) {
    try {
      shiftJisDecoder = new TextDecoder("shift_jis");
    } catch {
      shiftJisDecoder = new TextDecoder("utf-8");
    }
  }

  return {
    bytes,
    littleEndian,
    signature,
    u16,
    u32,
    i32,
    f32,
    typeAt,
    decoder: littleEndian ? new TextDecoder("utf-8") : shiftJisDecoder,
  };
}

function decodeString(bytes, decoder, offset) {
  let end = offset;
  while (end < bytes.length && bytes[end] !== 0) end += 1;
  if (end >= bytes.length) throw new Error("BYAML string is missing its null terminator.");
  return decoder.decode(bytes.subarray(offset, end));
}

function packedNode(reader, offset) {
  const word = reader.u32(offset);
  return {
    length: reader.littleEndian ? word >>> 8 : word & 0x00ffffff,
    type: reader.littleEndian ? word & 0xff : word >>> 24,
  };
}

function readCollection(reader, offset, expectedType, context, depth, valuePath = []) {
  if (depth > MAX_RECURSION_DEPTH) throw new Error("BYAML nesting exceeds the safe depth limit.");
  const { bytes, u32 } = reader;
  assertRange(bytes, offset, 4, "collection header");
  const { length, type } = packedNode(reader, offset);
  if (type !== expectedType) {
    throw new Error(`BYAML collection at 0x${offset.toString(16)} has type 0x${type.toString(16)}, expected 0x${expectedType.toString(16)}.`);
  }
  if (length > MAX_COLLECTION_ITEMS) throw new Error("BYAML collection exceeds the safe item limit.");

  if (type === TYPE.STRING_ARRAY) {
    if (valuePath.length) context.stringArrayPaths?.push(valuePath);
    assertRange(bytes, offset + 4, length * 4, "string offset table");
    const strings = [];
    for (let index = 0; index < length; index += 1) {
      const relative = u32(offset + 4 + index * 4);
      const stringOffset = offset + relative;
      assertRange(bytes, stringOffset, 1, "string offset");
      strings.push(decodeString(bytes, reader.decoder, stringOffset));
    }
    return strings;
  }

  if (type === TYPE.PATH_ARRAY) {
    assertRange(bytes, offset + 4, (length + 1) * 4, "path offset table");
    const paths = [];
    for (let index = 0; index < length; index += 1) {
      const start = offset + u32(offset + 4 + index * 4);
      const end = offset + u32(offset + 4 + (index + 1) * 4);
      if (end < start || (end - start) % 28 !== 0) {
        throw new Error(`BYAML path ${index + 1} has an invalid byte length.`);
      }
      assertRange(bytes, start, end - start, "path points");
      const points = [];
      for (let pointOffset = start; pointOffset < end; pointOffset += 28) {
        points.push({
          position: [reader.f32(pointOffset), reader.f32(pointOffset + 4), reader.f32(pointOffset + 8)],
          normal: [reader.f32(pointOffset + 12), reader.f32(pointOffset + 16), reader.f32(pointOffset + 20)],
          unknown: reader.u32(pointOffset + 24),
        });
      }
      paths.push(points);
    }
    return paths;
  }

  if (type === TYPE.ARRAY) {
    assertRange(bytes, offset + 4, length, "array type table");
    const typeStart = offset + 4;
    const valuesStart = (typeStart + length + 3) & ~3;
    assertRange(bytes, valuesStart, length * 4, "array values");
    const result = [];
    for (let index = 0; index < length; index += 1) {
      result.push(readValue(reader, bytes[typeStart + index], valuesStart + index * 4, context, depth + 1, [...valuePath, index]));
    }
    return result;
  }

  if (type === TYPE.DICTIONARY) {
    assertRange(bytes, offset + 4, length * 8, "dictionary entries");
    const result = Object.create(null);
    for (let index = 0; index < length; index += 1) {
      const entryOffset = offset + 4 + index * 8;
      const nameAndType = u32(entryOffset);
      const nameIndex = reader.littleEndian ? nameAndType & 0x00ffffff : nameAndType >>> 8;
      const valueType = reader.littleEndian ? nameAndType >>> 24 : nameAndType & 0xff;
      if (!context.names || nameIndex >= context.names.length) {
        throw new Error(`BYAML dictionary name index ${nameIndex} is outside the name table.`);
      }
      const name = context.names[nameIndex];
      if (Object.hasOwn(result, name)) throw new Error(`BYAML dictionary repeats the key "${name}".`);
      result[name] = readValue(reader, valueType, entryOffset + 4, context, depth + 1, [...valuePath, name]);
    }
    return result;
  }

  throw new Error(`Unsupported BYAML collection type 0x${type.toString(16)}.`);
}

function read64Bit(reader, type, valueOffset) {
  const pointer = reader.u32(valueOffset);
  assertRange(reader.bytes, pointer, 8, "64-bit value");
  if (type === TYPE.DOUBLE) {
    return new DataView(reader.bytes.buffer, reader.bytes.byteOffset, reader.bytes.byteLength)
      .getFloat64(pointer, reader.littleEndian);
  }
  const view = new DataView(reader.bytes.buffer, reader.bytes.byteOffset, reader.bytes.byteLength);
  const value = type === TYPE.LONG
    ? view.getBigInt64(pointer, reader.littleEndian)
    : view.getBigUint64(pointer, reader.littleEndian);
  return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)
    ? Number(value)
    : value.toString();
}

function readValue(reader, type, valueOffset, context, depth, valuePath = []) {
  if (depth > MAX_RECURSION_DEPTH) throw new Error("BYAML nesting exceeds the safe depth limit.");
  const { bytes, littleEndian, u32, i32, f32 } = reader;
  if (CONTAINER_TYPES.has(type)) {
    const target = u32(valueOffset);
    return readCollection(reader, target, type, context, depth + 1, valuePath);
  }
  if (type === TYPE.FLOAT) {
    context.scalarTypeHints?.push({ path: valuePath, type });
    const value = f32(valueOffset);
    if (!Number.isFinite(value)) context.unsupportedTypes?.add(type);
    return value;
  }
  switch (type) {
    case TYPE.STRING_INDEX: {
      const index = i32(valueOffset);
      if (!context.strings || index < 0 || index >= context.strings.length) {
        throw new Error(`BYAML string index ${index} is outside the string table.`);
      }
      return context.strings[index];
    }
    case TYPE.PATH_INDEX: {
      const index = i32(valueOffset);
      if (!context.paths || index < 0 || index >= context.paths.length) {
        throw new Error(`BYAML path index ${index} is outside the path table.`);
      }
      return { $byamlPathIndex: index };
    }
    case TYPE.BOOLEAN:
      return i32(valueOffset) !== 0;
    case TYPE.INTEGER:
      return i32(valueOffset);
    case TYPE.UINTEGER:
      return { $byamlType: "uinteger", value: u32(valueOffset) };
    case TYPE.LONG:
    case TYPE.ULONG:
    case TYPE.DOUBLE: {
      const typeName = type === TYPE.LONG ? "long" : type === TYPE.ULONG ? "ulong" : "double";
      const value = read64Bit(reader, type, valueOffset);
      if (type === TYPE.DOUBLE && !Number.isFinite(value)) {
        context.unsupportedTypes?.add(type);
        return { $byamlType: typeName, value: String(value) };
      }
      return {
        $byamlType: typeName,
        value: type === TYPE.DOUBLE && Object.is(value, -0) ? "-0" : value,
      };
    }
    case TYPE.NULL:
      return null;
    default:
      throw new Error(`Unsupported BYAML value type 0x${type.toString(16)} (${littleEndian ? "little" : "big"} endian).`);
  }
}

export function decodeByaml(input) {
  const reader = makeReader(input);
  const { bytes, littleEndian, u16, u32, typeAt } = reader;
  const version = u16(2);
  const nameArrayOffset = u32(4);
  const stringArrayOffset = u32(8);
  let supportPaths = false;
  let pathArrayOffset = 0;
  let rootOffset = u32(12);

  if (bytes.length >= 20) {
    const thirdOffset = u32(12);
    const fourthOffset = u32(16);
    const thirdType = typeAt(thirdOffset);
    const fourthType = typeAt(fourthOffset);
    if ((thirdType === 0 || thirdType === TYPE.PATH_ARRAY) &&
        (fourthType === TYPE.ARRAY || fourthType === TYPE.DICTIONARY)) {
      supportPaths = true;
      pathArrayOffset = thirdOffset;
      rootOffset = fourthOffset;
    }
  }
  assertRange(bytes, rootOffset, 4, "root node offset");
  const rootType = typeAt(rootOffset);
  if (rootType !== TYPE.ARRAY && rootType !== TYPE.DICTIONARY) {
    throw new Error("BYAML root node is not an array or dictionary.");
  }

  const context = {
    names: nameArrayOffset ? readCollection(reader, nameArrayOffset, TYPE.STRING_ARRAY, {}, 0) : [],
    strings: stringArrayOffset ? readCollection(reader, stringArrayOffset, TYPE.STRING_ARRAY, {}, 0) : [],
    paths: pathArrayOffset ? readCollection(reader, pathArrayOffset, TYPE.PATH_ARRAY, {}, 0) : [],
    unsupportedTypes: new Set(),
    scalarTypeHints: [],
    stringArrayPaths: [],
  };
  const root = readCollection(reader, rootOffset, rootType, context, 0, []);
  return {
    format: "BYAML / BYML",
    version,
    byteOrder: littleEndian ? "little-endian" : "big-endian",
    supportPaths,
    nameCount: context.names.length,
    stringCount: context.strings.length,
    pathCount: context.paths.length,
    paths: context.paths,
    unsupportedTypes: [...context.unsupportedTypes].map((type) => `0x${type.toString(16)}`),
    scalarTypeHints: context.scalarTypeHints,
    stringArrayPaths: context.stringArrayPaths,
    rootType: rootType === TYPE.ARRAY ? "array" : "dictionary",
    rootCount: Array.isArray(root) ? root.length : Object.keys(root).length,
    root,
  };
}

function align4(value) {
  return (value + 3) & ~3;
}

function encodeByamlString(value, littleEndian) {
  if (value.includes("\0")) throw new Error("BYAML strings cannot contain a null byte.");
  if (!littleEndian && /[^\x00-\x7f]/.test(value)) {
    throw new Error("Big-endian BYAML editing currently accepts ASCII strings only; non-ASCII Shift-JIS text is preserved by the original file but cannot be re-encoded yet.");
  }
  return new TextEncoder().encode(value);
}

function byamlPacked(type, length, littleEndian) {
  if (!Number.isInteger(length) || length < 0 || length > 0x00ffffff) {
    throw new Error("BYAML collection is too large to encode.");
  }
  return littleEndian ? (length << 8) | type : (type << 24) | length;
}

function byamlStringArraySize(values, littleEndian) {
  const encoded = values.map((value) => encodeByamlString(value, littleEndian));
  return { encoded, size: align4(4 + (values.length + 1) * 4 + encoded.reduce((size, value) => size + value.length + 1, 0)) };
}

export function encodeByaml(root, {
  version = 3,
  byteOrder = "little-endian",
  supportPaths = false,
  pathCount = 0,
  paths = [],
  unsupportedTypes = [],
  scalarTypeHints = [],
  stringArrayPaths = [],
} = {}) {
  if (!root || typeof root !== "object" || (!Array.isArray(root) && Object.getPrototypeOf(root) !== Object.prototype && Object.getPrototypeOf(root) !== null)) {
    throw new Error("BYAML root must be an object or array.");
  }
  if (!Number.isInteger(Number(version)) || Number(version) < 1 || Number(version) > 0xffff) {
    throw new Error("BYAML version is invalid.");
  }
  if (!Array.isArray(paths) || paths.length > MAX_COLLECTION_ITEMS) {
    throw new Error("BYAML path table is invalid or too large.");
  }
  if (pathCount > 0 && paths.length !== pathCount) {
    throw new Error("BYAML path table count does not match the source metadata.");
  }
  if (unsupportedTypes.length) {
    throw new Error(`The original BYAML contains value types that cannot yet be preserved: ${unsupportedTypes.join(", ")}.`);
  }

  const littleEndian = byteOrder === "little-endian";
  if (!littleEndian && byteOrder !== "big-endian") throw new Error("BYAML byte order is invalid.");
  const names = new Set();
  const strings = new Set();
  const nodes = [];
  const wideValues = [];
  const visited = new WeakSet();
  if (!Array.isArray(scalarTypeHints) || scalarTypeHints.some((hint) =>
    !hint || !Array.isArray(hint.path) || hint.type !== TYPE.FLOAT ||
    hint.path.some((part) => typeof part !== "string" && !Number.isInteger(part)))) {
    throw new Error("BYAML scalar type metadata is invalid.");
  }
  const floatHints = new Set(scalarTypeHints.map((hint) => JSON.stringify(hint.path)));
  if (!Array.isArray(stringArrayPaths) || stringArrayPaths.some((path) =>
    !Array.isArray(path) || path.some((part) => typeof part !== "string" && !Number.isInteger(part)))) {
    throw new Error("BYAML string-array metadata is invalid.");
  }
  const stringArrayPathSet = new Set(stringArrayPaths.map((path) => JSON.stringify(path)));
  let valueCount = 0;

  function inspect(value, depth = 0, path = []) {
    valueCount += 1;
    if (valueCount > 250_000) throw new Error("BYAML edit exceeds the safe node limit.");
    if (depth > MAX_RECURSION_DEPTH) throw new Error("BYAML nesting exceeds the safe depth limit.");
    if (value === null) return { type: TYPE.NULL, value };
    if (typeof value === "boolean") return { type: TYPE.BOOLEAN, value };
    if (typeof value === "string") {
      encodeByamlString(value, littleEndian);
      strings.add(value);
      return { type: TYPE.STRING_INDEX, value };
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new Error("BYAML cannot encode NaN or infinite values.");
      if (floatHints.has(JSON.stringify(path))) {
        if (!Number.isFinite(Math.fround(value))) throw new Error("Float value is outside the supported 32-bit range.");
        return { type: TYPE.FLOAT, value };
      }
      if (Number.isInteger(value)) {
        if (value < -0x80000000 || value > 0x7fffffff) {
          throw new Error(`Integer ${value} is outside the supported signed 32-bit range.`);
        }
        return { type: TYPE.INTEGER, value };
      }
      if (!Number.isFinite(Math.fround(value))) throw new Error("Float value is outside the supported 32-bit range.");
      return { type: TYPE.FLOAT, value };
    }
    if (typeof value !== "object") throw new Error(`BYAML cannot encode values of type ${typeof value}.`);
    if (Object.hasOwn(value, "$byamlType")) {
      if (Object.keys(value).length !== 2 || !Object.hasOwn(value, "value")) {
        throw new Error("Typed BYAML values must contain only $byamlType and value.");
      }
      const type = TYPED_JSON_VALUES.get(value.$byamlType);
      if (!type) throw new Error(`Unsupported typed BYAML value ${String(value.$byamlType)}.`);
      if (type === TYPE.UINTEGER) {
        const number = Number(value.value);
        if (!Number.isInteger(number) || number < 0 || number > 0xffffffff) {
          throw new Error("BYAML unsigned integers must be between 0 and 4294967295.");
        }
        return { type, value: number };
      }
      if (type === TYPE.DOUBLE) {
        const number = Number(value.value);
        if (!Number.isFinite(number)) throw new Error("BYAML doubles must be finite numbers.");
        return { type, value: number, wideIndex: wideValues.push({ type, value: number }) - 1 };
      }
      let integer;
      try {
        if (typeof value.value === "number" && !Number.isSafeInteger(value.value)) {
          throw new Error("unsafe numeric integer");
        }
        if (typeof value.value !== "number" && typeof value.value !== "string") {
          throw new Error("not an integer");
        }
        if (typeof value.value === "string" && !/^-?\d+$/.test(value.value)) {
          throw new Error("not a decimal integer");
        }
        integer = BigInt(value.value);
      } catch {
        throw new Error(`BYAML ${value.$byamlType} values must be decimal integers; use a string for values outside JavaScript's safe integer range.`);
      }
      const minimum = type === TYPE.LONG ? -(1n << 63n) : 0n;
      const maximum = type === TYPE.LONG ? (1n << 63n) - 1n : (1n << 64n) - 1n;
      if (integer < minimum || integer > maximum) {
        throw new Error(`BYAML ${value.$byamlType} value is outside its 64-bit range.`);
      }
      return { type, value: integer, wideIndex: wideValues.push({ type, value: integer }) - 1 };
    }
    if (Object.keys(value).length === 1 && Object.hasOwn(value, "$byamlPathIndex")) {
      const index = Number(value.$byamlPathIndex);
      if (!Number.isInteger(index) || index < 0 || index >= paths.length) {
        throw new Error(`BYAML path index ${value.$byamlPathIndex} is outside the path table.`);
      }
      return { type: TYPE.PATH_INDEX, value: index };
    }
    if (visited.has(value)) throw new Error("BYAML cannot encode circular references.");
    visited.add(value);

    if (Array.isArray(value)) {
      if (value.length > MAX_COLLECTION_ITEMS) throw new Error("BYAML array exceeds the safe item limit.");
      if (stringArrayPathSet.has(JSON.stringify(path))) {
        if (!value.every((item) => typeof item === "string")) {
          throw new Error("BYAML string-array values must remain strings.");
        }
        const encoded = value.map((item) => encodeByamlString(item, littleEndian));
        const node = { type: TYPE.STRING_ARRAY, encodedValues: encoded, size: byamlStringArraySize(value, littleEndian).size };
        nodes.push(node);
        return { type: TYPE.STRING_ARRAY, node };
      }
      const node = { type: TYPE.ARRAY, values: value.map((item, index) => inspect(item, depth + 1, [...path, index])) };
      nodes.push(node);
      return { type: TYPE.ARRAY, node };
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error("BYAML objects must be plain JSON dictionaries.");
    }
    const keys = Object.keys(value).sort();
    if (keys.length > MAX_COLLECTION_ITEMS) throw new Error("BYAML dictionary exceeds the safe item limit.");
    for (const key of keys) {
      encodeByamlString(key, littleEndian);
      names.add(key);
    }
    const node = {
      type: TYPE.DICTIONARY,
      entries: keys.map((key) => ({ key, value: inspect(value[key], depth + 1, [...path, key]) })),
    };
    nodes.push(node);
    return { type: TYPE.DICTIONARY, node };
  }

  const rootValue = inspect(root);
  if (rootValue.type !== TYPE.ARRAY && rootValue.type !== TYPE.DICTIONARY) {
    throw new Error("BYAML root must be an object or array.");
  }

  const nameTable = [...names].sort();
  const stringTable = [...strings].sort();
  const nameIndices = new Map(nameTable.map((value, index) => [value, index]));
  const stringIndices = new Map(stringTable.map((value, index) => [value, index]));
  const hasPathTable = supportPaths || paths.length > 0;
  const headerSize = hasPathTable ? 20 : 16;
  const nameArray = byamlStringArraySize(nameTable, littleEndian);
  const stringArray = stringTable.length ? byamlStringArraySize(stringTable, littleEndian) : null;
  const nameOffset = headerSize;
  const stringOffset = stringArray ? nameOffset + nameArray.size : 0;
  let allocation = align4(nameOffset + nameArray.size);
  if (stringArray) allocation = align4(stringOffset + stringArray.size);
  const pathOffset = hasPathTable && paths.length ? allocation : 0;
  if (pathOffset) {
    let pathDataSize = 4 + (paths.length + 1) * 4;
    for (const [pathIndex, points] of paths.entries()) {
      if (!Array.isArray(points) || points.length > MAX_COLLECTION_ITEMS) {
        throw new Error(`BYAML path ${pathIndex + 1} is invalid or too large.`);
      }
      pathDataSize += points.length * 28;
      for (const [pointIndex, point] of points.entries()) {
        if (!point || !Array.isArray(point.position) || point.position.length !== 3 ||
            !Array.isArray(point.normal) || point.normal.length !== 3 ||
            ![...point.position, ...point.normal].every((number) => Number.isFinite(Number(number))) ||
            !Number.isInteger(Number(point.unknown)) || Number(point.unknown) < 0 || Number(point.unknown) > 0xffffffff) {
          throw new Error(`BYAML path ${pathIndex + 1}, point ${pointIndex + 1} is invalid.`);
        }
      }
    }
    allocation = align4(allocation + pathDataSize);
  }

  for (const node of nodes) {
    node.offset = allocation;
    if (node.type === TYPE.DICTIONARY) {
      node.size = 4 + node.entries.length * 8;
    } else if (node.type === TYPE.STRING_ARRAY) {
      // The inline string table already includes its header, offsets, null
      // terminators, and alignment in the size computed during inspection.
    } else {
      node.valuesOffset = align4(node.offset + 4 + node.values.length);
      node.size = node.valuesOffset - node.offset + node.values.length * 4;
    }
    allocation = align4(allocation + node.size);
  }
  const wideValueStart = align4(allocation);
  allocation = wideValueStart + wideValues.length * 8;
  const rootOffset = rootValue.node.offset;
  if (allocation > 512 * 1024 * 1024) throw new Error("Encoded BYAML would exceed the browser file-size limit.");

  const bytes = new Uint8Array(allocation);
  const view = new DataView(bytes.buffer);
  const u16 = (offset, value) => view.setUint16(offset, value, littleEndian);
  const u32 = (offset, value) => view.setUint32(offset, value >>> 0, littleEndian);
  const i32 = (offset, value) => view.setInt32(offset, value, littleEndian);
  const f32 = (offset, value) => view.setFloat32(offset, value, littleEndian);
  bytes.set(new TextEncoder().encode(littleEndian ? "YB" : "BY"), 0);
  u16(2, Number(version));
  u32(4, nameOffset);
  u32(8, stringOffset);
  if (hasPathTable) {
    u32(12, pathOffset);
    u32(16, rootOffset);
  } else {
    u32(12, rootOffset);
  }

  function writeStringArray(offset, type, encodedValues) {
    u32(offset, byamlPacked(type, encodedValues.length, littleEndian));
    let stringCursor = offset + 4 + (encodedValues.length + 1) * 4;
    for (let index = 0; index < encodedValues.length; index += 1) {
      u32(offset + 4 + index * 4, stringCursor - offset);
      bytes.set(encodedValues[index], stringCursor);
      stringCursor += encodedValues[index].length;
      bytes[stringCursor++] = 0;
    }
    u32(offset + 4 + encodedValues.length * 4, stringCursor - offset);
  }

  writeStringArray(nameOffset, TYPE.STRING_ARRAY, nameArray.encoded);
  if (stringArray) writeStringArray(stringOffset, TYPE.STRING_ARRAY, stringArray.encoded);
  if (pathOffset) {
    u32(pathOffset, byamlPacked(TYPE.PATH_ARRAY, paths.length, littleEndian));
    let pointsOffset = pathOffset + 4 + (paths.length + 1) * 4;
    for (let pathIndex = 0; pathIndex < paths.length; pathIndex += 1) {
      u32(pathOffset + 4 + pathIndex * 4, pointsOffset - pathOffset);
      for (const point of paths[pathIndex]) {
        for (let axis = 0; axis < 3; axis += 1) view.setFloat32(pointsOffset + axis * 4, Number(point.position[axis]), littleEndian);
        for (let axis = 0; axis < 3; axis += 1) view.setFloat32(pointsOffset + 12 + axis * 4, Number(point.normal[axis]), littleEndian);
        u32(pointsOffset + 24, Number(point.unknown));
        pointsOffset += 28;
      }
    }
    u32(pathOffset + 4 + paths.length * 4, pointsOffset - pathOffset);
  }

  function writeValue(value, offset) {
    if (value.type === TYPE.PATH_INDEX) {
      i32(offset, value.value);
    } else if (value.type === TYPE.STRING_INDEX) {
      u32(offset, stringIndices.get(value.value));
    } else if (value.type === TYPE.ARRAY || value.type === TYPE.DICTIONARY) {
      u32(offset, value.node.offset);
    } else if (value.type === TYPE.STRING_ARRAY) {
      u32(offset, value.node.offset);
    } else if (value.type === TYPE.BOOLEAN) {
      u32(offset, value.value ? 1 : 0);
    } else if (value.type === TYPE.INTEGER) {
      i32(offset, value.value);
    } else if (value.type === TYPE.FLOAT) {
      f32(offset, value.value);
    } else if (value.type === TYPE.UINTEGER) {
      u32(offset, value.value);
    } else if ([TYPE.LONG, TYPE.ULONG, TYPE.DOUBLE].includes(value.type)) {
      const wideOffset = wideValueStart + value.wideIndex * 8;
      u32(offset, wideOffset);
      const wideValue = wideValues[value.wideIndex];
      if (value.type === TYPE.LONG) view.setBigInt64(wideOffset, wideValue.value, littleEndian);
      else if (value.type === TYPE.ULONG) view.setBigUint64(wideOffset, wideValue.value, littleEndian);
      else view.setFloat64(wideOffset, wideValue.value, littleEndian);
    } else {
      u32(offset, 0);
    }
  }

  for (const node of nodes) {
    if (node.type === TYPE.DICTIONARY) {
      u32(node.offset, byamlPacked(TYPE.DICTIONARY, node.entries.length, littleEndian));
      node.entries.forEach(({ key, value }, index) => {
        const entryOffset = node.offset + 4 + index * 8;
        const nameIndex = nameIndices.get(key);
        const keyAndType = littleEndian
          ? (value.type << 24) | nameIndex
          : (nameIndex << 8) | value.type;
        u32(entryOffset, keyAndType);
        writeValue(value, entryOffset + 4);
      });
    } else if (node.type === TYPE.STRING_ARRAY) {
      writeStringArray(node.offset, TYPE.STRING_ARRAY, node.encodedValues);
    } else {
      u32(node.offset, byamlPacked(TYPE.ARRAY, node.values.length, littleEndian));
      node.values.forEach((value, index) => {
        bytes[node.offset + 4 + index] = value.type;
        writeValue(value, node.valuesOffset + index * 4);
      });
    }
  }

  return bytes;
}
