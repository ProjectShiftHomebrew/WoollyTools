const NODE_NAMES = [
  "MapSet",
  "MapPolySet",
  "MapObjSet",
  "MapItemSet",
  "MapEnemySet",
  "MapLocator",
  "MapPath",
  "MapRect",
  "MapCircle",
  "MapTerrain",
];

const CHILD_TYPES = [
  ["MapPolySet", 0x001],
  ["MapObjSet", 0x002],
  ["MapItemSet", 0x004],
  ["MapEnemySet", 0x008],
  ["MapLocator", 0x010],
  ["MapPath", 0x020],
  ["MapRect", 0x040],
  ["MapCircle", 0x080],
  ["MapTerrain", 0x100],
];

const TABLE_KEYS = [
  ["objectTypes", 32],
  ["itemTypes", 32],
  ["collisionTypes", 32],
  ["rectTypes", 32],
  ["enemyTypes", 32],
  ["unkTypes1", 32],
];

const MAX_FILE_BYTES = 128 * 1024 * 1024;
const MAX_ARRAY_ITEMS = 100_000;
const MAX_NODES = 100_000;
const MAX_DEPTH = 128;
const decoder = new TextDecoder("utf-8", { fatal: false });
const encoder = new TextEncoder();

class MapbinReader {
  constructor(bytes, allowUnresolvedReferences = false) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.offset = 0;
    this.allowUnresolvedReferences = allowUnresolvedReferences;
    this.unresolvedReferenceCount = 0;
  }

  require(size, label = "MAPBIN") {
    if (!Number.isSafeInteger(size) || size < 0 || this.offset + size > this.bytes.length) {
      throw new Error(`The ${label} data is truncated.`);
    }
  }

  u32(label) {
    this.require(4, label);
    const value = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return value;
  }

  i32(label) {
    this.require(4, label);
    const value = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return value;
  }

  f32(label) {
    this.require(4, label);
    const value = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return value;
  }

  u64(label) {
    this.require(8, label);
    const value = this.view.getBigUint64(this.offset, false);
    this.offset += 8;
    return value;
  }

  fixedString(length, label) {
    this.require(length, label);
    const bytes = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    const stop = bytes.indexOf(0);
    return decoder.decode(stop < 0 ? bytes : bytes.subarray(0, stop));
  }

  array(readItem, label) {
    const count = this.u32(`${label} count`);
    if (count > MAX_ARRAY_ITEMS) throw new Error(`${label} exceeds the ${MAX_ARRAY_ITEMS.toLocaleString()}-item limit.`);
    const result = new Array(count);
    for (let index = 0; index < count; index += 1) result[index] = readItem();
    return result;
  }
}

function readVec2(reader) {
  return { x: reader.f32("vector"), y: reader.f32("vector") };
}

function readVec3(reader) {
  return { x: reader.f32("vector"), y: reader.f32("vector"), z: reader.f32("vector") };
}

function readLine(reader) {
  return {
    start: readVec2(reader),
    end: readVec2(reader),
    collisionNormal: readVec2(reader),
  };
}

function readParams(reader, count) {
  const intValues = Array.from({ length: count }, () => reader.i32("integer parameters"));
  const floatValues = Array.from({ length: count }, () => reader.f32("float parameters"));
  const stringValues = Array.from({ length: count }, () => reader.fixedString(64, "string parameters"));
  return { intValues, floatValues, stringValues };
}

function readOptional(reader, version, threshold, readValue, below = false) {
  const boundary = Math.fround(threshold);
  const present = below ? version < boundary : version >= boundary;
  return present ? readValue() : null;
}

function tableValue(tables, tableName, reader) {
  const index = reader.u32(`${tableName} index`);
  const table = tables[tableName];
  if (index >= table.length) {
    if (!reader.allowUnresolvedReferences) throw new Error(`MAPBIN ${tableName} index ${index} is out of range.`);
    reader.unresolvedReferenceCount += 1;
    return { unresolvedIndex: index };
  }
  return table[index];
}

function readNodeData(nodeType, reader, version, tables) {
  switch (nodeType) {
    case 0:
      return {
        unk1: readOptional(reader, version, 4.70, () => reader.i32("MapSet field")),
        boundsStart: readVec2(reader),
        boundsEnd: readVec2(reader),
      };
    case 1:
      return {
        line: readLine(reader),
        collisionType: tableValue(tables, "collisionTypes", reader),
        unk3: reader.u32("MapPolySet field"),
      };
    case 2:
    case 3: {
      const tableName = nodeType === 2 ? "objectTypes" : "itemTypes";
      const data = {
        name: tableValue(tables, tableName, reader),
        position: readVec3(reader),
        unk3: reader.f32("object field"),
        unk4: readVec2(reader),
        unk5: reader.fixedString(32, "object field"),
        unk6: readOptional(reader, version, 4.43, () => reader.i32("object field")),
        unk7: readOptional(reader, version, 4.44, () => reader.fixedString(32, "object field")),
        unk8: readVec2(reader),
        unk9: readVec2(reader),
        unk10: readOptional(reader, version, 4.71, () => reader.i32("object field")),
        unk11: readOptional(reader, version, 4.71, () => reader.i32("object field")),
        unk12: readOptional(reader, version, 4.71, () => reader.i32("object field")),
        unk13: readOptional(reader, version, 4.71, () => reader.i32("object field")),
        params: readParams(reader, 5),
      };
      if (nodeType === 2) {
        data.unk14 = readOptional(reader, version, 4.50, () =>
          Array.from({ length: 5 }, () => [
            reader.fixedString(32, "object table field"),
            reader.fixedString(32, "object table field"),
          ]),
        );
      }
      return data;
    }
    case 4:
      return {
        name: reader.fixedString(32, "enemy name"),
        direction: reader.fixedString(16, "enemy direction"),
        orientation: reader.fixedString(16, "enemy orientation"),
        position: readVec3(reader),
        unk7: readOptional(reader, version, 4.45, () => reader.fixedString(32, "enemy field")),
        unk8: readOptional(reader, version, 4.43, () => reader.fixedString(16, "enemy field"), true),
        unk9: readOptional(reader, version, 4.43, () => reader.fixedString(16, "enemy field"), true),
        unk10: readOptional(reader, version, 4.43, () => reader.fixedString(32, "enemy field"), true),
        unk11: readOptional(reader, version, 4.43, () => reader.i32("enemy field"), true),
        unk12: readOptional(reader, version, 4.43, () => reader.i32("enemy field"), true),
        unk13: reader.i32("enemy field"),
        unk14: readOptional(reader, version, 4.42, () => reader.i32("enemy field")),
        unk15: readOptional(reader, version, 4.44, () => reader.fixedString(32, "enemy field")),
        unk16: reader.f32("enemy field"),
        unk17: reader.f32("enemy field"),
        unk18: reader.f32("enemy field"),
        unk19: reader.f32("enemy field"),
        unk20: readOptional(reader, version, 4.71, () => reader.i32("enemy field")),
        unk21: readOptional(reader, version, 4.71, () => reader.i32("enemy field")),
        unk22: readOptional(reader, version, 4.71, () => reader.i32("enemy field")),
        unk23: readOptional(reader, version, 4.71, () => reader.i32("enemy field")),
        unk24: readOptional(reader, version, 4.72, () => reader.i32("enemy field")),
        params: readParams(reader, 5),
      };
    case 5:
      return { name: reader.fixedString(64, "locator name"), position: readVec3(reader), params: readParams(reader, 3) };
    case 6:
      return {
        name: reader.fixedString(64, "path name"),
        points: reader.array(() => readVec2(reader), "path points"),
        params: readParams(reader, 3),
      };
    case 7:
      return {
        name: reader.fixedString(64, "rectangle name"),
        boundsStart: readVec2(reader),
        boundsEnd: readVec2(reader),
        params: readParams(reader, 3),
      };
    case 8:
      return {
        name: reader.fixedString(64, "circle name"),
        position: readVec2(reader),
        radius: reader.f32("circle radius"),
        params: readParams(reader, 3),
      };
    case 9:
      return {
        collisionType: tableValue(tables, "collisionTypes", reader),
        position: readVec3(reader),
        unk3: readOptional(reader, version, 4.43, () => reader.i32("terrain field")),
        unk4: readOptional(reader, version, 4.44, () => reader.fixedString(32, "terrain field")),
        unk5: reader.f32("terrain field"),
        unk6: reader.f32("terrain field"),
        unk7: reader.f32("terrain field"),
        unk8: reader.f32("terrain field"),
        unk9: readOptional(reader, version, 4.71, () => reader.i32("terrain field")),
        unk10: readOptional(reader, version, 4.71, () => reader.i32("terrain field")),
        unk11: readOptional(reader, version, 4.71, () => reader.i32("terrain field")),
        unk12: readOptional(reader, version, 4.71, () => reader.i32("terrain field")),
        lines: reader.array(() => readLine(reader), "terrain lines"),
        params: readParams(reader, 3),
        unk15: readOptional(reader, version, 4.6, () =>
          Array.from({ length: 3 }, () => [
            reader.fixedString(32, "terrain table field"),
            reader.fixedString(32, "terrain table field"),
          ]),
        ),
      };
    default:
      throw new Error(`Unsupported MAPBIN node type ${nodeType}.`);
  }
}

function readNode(reader, version, tables, state, depth) {
  if (depth > MAX_DEPTH) throw new Error(`MAPBIN nesting exceeds the ${MAX_DEPTH}-level limit.`);
  state.nodeCount += 1;
  if (state.nodeCount > MAX_NODES) throw new Error(`MAPBIN has more than ${MAX_NODES.toLocaleString()} nodes.`);
  const nodeType = reader.u32("node type");
  if (nodeType >= NODE_NAMES.length) throw new Error(`Unknown MAPBIN node type ${nodeType}.`);
  const data = readNodeData(nodeType, reader, version, tables);
  const flags = reader.u32("child flags");
  if (flags & ~0x1ff) throw new Error(`MAPBIN node has unknown child flags 0x${flags.toString(16)}.`);
  const children = {};
  for (const [name, flag] of CHILD_TYPES) {
    if (flags & flag) {
      children[name] = reader.array(
        () => readNode(reader, version, tables, state, depth + 1),
        `${name} children`,
      );
    }
  }
  return { nodeType, nodeKind: NODE_NAMES[nodeType], data, children };
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  if (typeof value !== "string" || value.length > 4096) throw new Error("MAPBIN trailing data is invalid.");
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function decodeMapbin(input, { allowUnresolvedReferences = false } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > MAX_FILE_BYTES) throw new Error("MAPBIN files are limited to 128 MiB in the browser.");
  if (bytes.length < 16) throw new Error("The MAPBIN header is truncated.");
  const reader = new MapbinReader(bytes, allowUnresolvedReferences);
  const declaredBodySize = reader.u64("file size");
  // Shipped files count different portions of the header/alignment in this
  // field. Merino ignores it; actual reads below still validate every bound.
  if (declaredBodySize > BigInt(bytes.length)) throw new Error("The MAPBIN declared size exceeds the uploaded file.");
  const version = reader.f32("version");
  if (!Number.isFinite(version) || version <= 0 || version > 100) throw new Error("The MAPBIN version is invalid.");
  const tables = {};
  for (const [key, stringLength] of TABLE_KEYS) {
    tables[key] = reader.array(() => reader.fixedString(stringLength, `${key} table`), `${key} table`);
  }
  const state = { nodeCount: 0 };
  const root = readNode(reader, version, tables, state, 0);
  const trailing = bytes.subarray(reader.offset);
  if (trailing.length > 2048) throw new Error("MAPBIN has an unsupported opaque trailing-data block.");
  return {
    data: {
      version,
      ...tables,
      root,
      opaqueTrailingBase64: bytesToBase64(trailing),
    },
    info: {
      version,
      nodeCount: state.nodeCount,
      tableCounts: Object.fromEntries(TABLE_KEYS.map(([key]) => [key, tables[key].length])),
      trailingByteCount: trailing.length,
      unresolvedReferenceCount: reader.unresolvedReferenceCount,
    },
  };
}

class MapbinWriter {
  constructor() {
    this.bytes = new Uint8Array(4096);
    this.offset = 0;
  }

  ensure(size) {
    if (this.offset + size <= this.bytes.length) return;
    let nextSize = this.bytes.length;
    while (nextSize < this.offset + size) nextSize *= 2;
    const next = new Uint8Array(nextSize);
    next.set(this.bytes);
    this.bytes = next;
  }

  u32(value, label = "integer") {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0 || number > 0xffffffff) {
      throw new Error(`${label} must be an unsigned 32-bit integer.`);
    }
    this.ensure(4);
    new DataView(this.bytes.buffer).setUint32(this.offset, number, false);
    this.offset += 4;
  }

  i32(value, label = "integer") {
    const number = Number(value);
    if (!Number.isInteger(number) || number < -0x80000000 || number > 0x7fffffff) {
      throw new Error(`${label} must be a signed 32-bit integer.`);
    }
    this.ensure(4);
    new DataView(this.bytes.buffer).setInt32(this.offset, number, false);
    this.offset += 4;
  }

  f32(value, label = "number") {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(`${label} must be a finite number.`);
    this.ensure(4);
    new DataView(this.bytes.buffer).setFloat32(this.offset, number, false);
    this.offset += 4;
  }

  u64(value) {
    this.ensure(8);
    new DataView(this.bytes.buffer).setBigUint64(this.offset, BigInt(value), false);
    this.offset += 8;
  }

  fixedString(value, length, label) {
    if (typeof value !== "string") throw new Error(`${label} must be text.`);
    if (value.includes("\0")) throw new Error(`${label} cannot contain a null character.`);
    const encoded = encoder.encode(value);
    if (encoded.length > length) throw new Error(`${label} exceeds its ${length}-byte limit.`);
    this.ensure(length);
    this.bytes.set(encoded, this.offset);
    this.bytes.fill(0, this.offset + encoded.length, this.offset + length);
    this.offset += length;
  }

  raw(value) {
    this.ensure(value.length);
    this.bytes.set(value, this.offset);
    this.offset += value.length;
  }

  align(alignment) {
    const next = Math.ceil(this.offset / alignment) * alignment;
    this.ensure(next - this.offset);
    this.bytes.fill(0, this.offset, next);
    this.offset = next;
  }

  finish() {
    return this.bytes.slice(0, this.offset);
  }
}

function vector2(writer, value, label) {
  if (!value || typeof value !== "object") throw new Error(`${label} is missing.`);
  writer.f32(value.x, `${label}.x`);
  writer.f32(value.y, `${label}.y`);
}

function vector3(writer, value, label) {
  if (!value || typeof value !== "object") throw new Error(`${label} is missing.`);
  writer.f32(value.x, `${label}.x`);
  writer.f32(value.y, `${label}.y`);
  writer.f32(value.z, `${label}.z`);
}

function writeLine(writer, line) {
  vector2(writer, line?.start, "line.start");
  vector2(writer, line?.end, "line.end");
  vector2(writer, line?.collisionNormal, "line.collisionNormal");
}

function writeParams(writer, params, count) {
  if (!params || !Array.isArray(params.intValues) || !Array.isArray(params.floatValues) || !Array.isArray(params.stringValues)) {
    throw new Error("A MAPBIN parameter block is missing an array.");
  }
  for (const [name, values] of [
    ["intValues", params.intValues],
    ["floatValues", params.floatValues],
    ["stringValues", params.stringValues],
  ]) {
    if (values.length !== count) throw new Error(`params.${name} must contain ${count} values.`);
  }
  params.intValues.forEach((value, index) => writer.i32(value, `params.intValues[${index}]`));
  params.floatValues.forEach((value, index) => writer.f32(value, `params.floatValues[${index}]`));
  params.stringValues.forEach((value, index) => writer.fixedString(value, 64, `params.stringValues[${index}]`));
}

function versioned(writer, version, threshold, value, writeValue, label) {
  if (version < Math.fround(threshold)) return;
  if (value === null || value === undefined) throw new Error(`${label} is required for MAPBIN version ${version}.`);
  writeValue(value);
}

function addType(table, value, label) {
  if (value && typeof value === "object" && Object.hasOwn(value, "unresolvedIndex")) {
    if (!Number.isInteger(value.unresolvedIndex) || value.unresolvedIndex < 0 ||
        value.unresolvedIndex >= table.length) {
      throw new Error(`${label} refers to unresolved MAPBIN table index ${String(value.unresolvedIndex)}; rebuild is refused to avoid writing a broken reference.`);
    }
    return value.unresolvedIndex;
  }
  if (typeof value !== "string") throw new Error(`${label} must be text.`);
  let index = table.indexOf(value);
  if (index < 0) {
    table.push(value);
    index = table.length - 1;
  }
  return index;
}

function ensureTypeTables(data, node, depth = 0, state = { count: 0 }) {
  if (depth > MAX_DEPTH) throw new Error(`MAPBIN nesting exceeds the ${MAX_DEPTH}-level limit.`);
  state.count += 1;
  if (state.count > MAX_NODES) throw new Error(`MAPBIN has more than ${MAX_NODES.toLocaleString()} nodes.`);
  const kind = NODE_NAMES[node?.nodeType];
  const content = node?.data;
  if (!kind || !content || typeof content !== "object") throw new Error("A MAPBIN node is malformed.");
  if (node.nodeType === 1 || node.nodeType === 9) addType(data.collisionTypes, content.collisionType, "collisionType");
  if (node.nodeType === 2) addType(data.objectTypes, content.name, "object name");
  if (node.nodeType === 3) addType(data.itemTypes, content.name, "item name");
  for (const [childName] of CHILD_TYPES) {
    const children = node.children?.[childName];
    if (children === undefined) continue;
    if (!Array.isArray(children)) throw new Error(`children.${childName} must be an array.`);
    for (const child of children) ensureTypeTables(data, child, depth + 1, state);
  }
}

function writeNodeData(writer, node, version, tables) {
  const data = node.data;
  const writeInt = (value, label) => writer.i32(value, label);
  const writeString32 = (value, label) => writer.fixedString(value, 32, label);
  switch (node.nodeType) {
    case 0:
      versioned(writer, version, 4.70, data.unk1, (value) => writeInt(value, "MapSet.unk1"), "MapSet.unk1");
      vector2(writer, data.boundsStart, "boundsStart");
      vector2(writer, data.boundsEnd, "boundsEnd");
      break;
    case 1:
      writeLine(writer, data.line);
      writer.u32(addType(tables.collisionTypes, data.collisionType, "collisionType index"));
      writer.u32(data.unk3, "MapPolySet.unk3");
      break;
    case 2:
    case 3: {
      const table = node.nodeType === 2 ? tables.objectTypes : tables.itemTypes;
      writer.u32(addType(table, data.name, "object/item index"));
      vector3(writer, data.position, "position");
      writer.f32(data.unk3, "unk3");
      vector2(writer, data.unk4, "unk4");
      writeString32(data.unk5, "unk5");
      versioned(writer, version, 4.43, data.unk6, (value) => writeInt(value, "unk6"), "unk6");
      versioned(writer, version, 4.44, data.unk7, (value) => writeString32(value, "unk7"), "unk7");
      vector2(writer, data.unk8, "unk8");
      vector2(writer, data.unk9, "unk9");
      for (let index = 10; index <= 13; index += 1) {
        versioned(writer, version, 4.71, data[`unk${index}`], (value) => writeInt(value, `unk${index}`), `unk${index}`);
      }
      writeParams(writer, data.params, 5);
      if (node.nodeType === 2) {
        versioned(writer, version, 4.50, data.unk14, (pairs) => {
          if (!Array.isArray(pairs) || pairs.length !== 5) throw new Error("unk14 must have five string pairs.");
          for (const pair of pairs) {
            if (!Array.isArray(pair) || pair.length !== 2) throw new Error("Each unk14 entry must be a pair.");
            writeString32(pair[0], "unk14");
            writeString32(pair[1], "unk14");
          }
        }, "unk14");
      }
      break;
    }
    case 4:
      writer.fixedString(data.name, 32, "enemy name");
      writer.fixedString(data.direction, 16, "enemy direction");
      writer.fixedString(data.orientation, 16, "enemy orientation");
      vector3(writer, data.position, "position");
      versioned(writer, version, 4.45, data.unk7, (value) => writeString32(value, "unk7"), "unk7");
      if (version < Math.fround(4.43)) {
        writer.fixedString(data.unk8, 16, "unk8");
        writer.fixedString(data.unk9, 16, "unk9");
        writeString32(data.unk10, "unk10");
        writeInt(data.unk11, "unk11");
        writeInt(data.unk12, "unk12");
      }
      writeInt(data.unk13, "unk13");
      versioned(writer, version, 4.42, data.unk14, (value) => writeInt(value, "unk14"), "unk14");
      versioned(writer, version, 4.44, data.unk15, (value) => writeString32(value, "unk15"), "unk15");
      for (let index = 16; index <= 19; index += 1) writer.f32(data[`unk${index}`], `unk${index}`);
      for (let index = 20; index <= 23; index += 1) {
        versioned(writer, version, 4.71, data[`unk${index}`], (value) => writeInt(value, `unk${index}`), `unk${index}`);
      }
      versioned(writer, version, 4.72, data.unk24, (value) => writeInt(value, "unk24"), "unk24");
      writeParams(writer, data.params, 5);
      break;
    case 5:
      writer.fixedString(data.name, 64, "locator name");
      vector3(writer, data.position, "position");
      writeParams(writer, data.params, 3);
      break;
    case 6:
      writer.fixedString(data.name, 64, "path name");
      if (!Array.isArray(data.points) || data.points.length > MAX_ARRAY_ITEMS) throw new Error("MapPath.points is invalid.");
      writer.u32(data.points.length, "MapPath point count");
      data.points.forEach((point) => vector2(writer, point, "path point"));
      writeParams(writer, data.params, 3);
      break;
    case 7:
      writer.fixedString(data.name, 64, "rectangle name");
      vector2(writer, data.boundsStart, "boundsStart");
      vector2(writer, data.boundsEnd, "boundsEnd");
      writeParams(writer, data.params, 3);
      break;
    case 8:
      writer.fixedString(data.name, 64, "circle name");
      vector2(writer, data.position, "position");
      writer.f32(data.radius, "circle radius");
      writeParams(writer, data.params, 3);
      break;
    case 9:
      writer.u32(addType(tables.collisionTypes, data.collisionType, "collisionType index"));
      vector3(writer, data.position, "position");
      versioned(writer, version, 4.43, data.unk3, (value) => writeInt(value, "unk3"), "unk3");
      versioned(writer, version, 4.44, data.unk4, (value) => writeString32(value, "unk4"), "unk4");
      for (let index = 5; index <= 8; index += 1) writer.f32(data[`unk${index}`], `unk${index}`);
      for (let index = 9; index <= 12; index += 1) {
        versioned(writer, version, 4.71, data[`unk${index}`], (value) => writeInt(value, `unk${index}`), `unk${index}`);
      }
      if (!Array.isArray(data.lines) || data.lines.length > MAX_ARRAY_ITEMS) throw new Error("MapTerrain.lines is invalid.");
      writer.u32(data.lines.length, "terrain line count");
      data.lines.forEach((line) => writeLine(writer, line));
      writeParams(writer, data.params, 3);
      versioned(writer, version, 4.6, data.unk15, (pairs) => {
        if (!Array.isArray(pairs) || pairs.length !== 3) throw new Error("unk15 must have three string pairs.");
        for (const pair of pairs) {
          if (!Array.isArray(pair) || pair.length !== 2) throw new Error("Each unk15 entry must be a pair.");
          writeString32(pair[0], "unk15");
          writeString32(pair[1], "unk15");
        }
      }, "unk15");
      break;
    default:
      throw new Error(`Unsupported MAPBIN node type ${node.nodeType}.`);
  }
}

function writeNode(writer, node, version, tables, state, depth) {
  if (depth > MAX_DEPTH) throw new Error(`MAPBIN nesting exceeds the ${MAX_DEPTH}-level limit.`);
  state.count += 1;
  if (state.count > MAX_NODES) throw new Error(`MAPBIN has more than ${MAX_NODES.toLocaleString()} nodes.`);
  if (!Number.isInteger(node.nodeType) || node.nodeType < 0 || node.nodeType >= NODE_NAMES.length) {
    throw new Error("A MAPBIN node has an invalid nodeType.");
  }
  writer.u32(node.nodeType, "nodeType");
  writeNodeData(writer, node, version, tables);
  let flags = 0;
  for (const [name, flag] of CHILD_TYPES) {
    if (Array.isArray(node.children?.[name])) flags |= flag;
  }
  writer.u32(flags, "child flags");
  for (const [name, flag] of CHILD_TYPES) {
    if (!(flags & flag)) continue;
    const children = node.children[name];
    if (children.length > MAX_ARRAY_ITEMS) throw new Error(`${name} has too many child nodes.`);
    writer.u32(children.length, `${name} child count`);
    for (const child of children) writeNode(writer, child, version, tables, state, depth + 1);
  }
}

export function encodeMapbin(input) {
  if (!input || typeof input !== "object" || !input.root) throw new Error("MAPBIN JSON must contain a root node.");
  const data = structuredClone(input);
  const version = Number(data.version);
  if (!Number.isFinite(version) || version <= 0 || version > 100) throw new Error("MAPBIN version is invalid.");
  for (const [key] of TABLE_KEYS) {
    if (!Array.isArray(data[key])) throw new Error(`${key} must be an array.`);
    if (data[key].length > MAX_ARRAY_ITEMS) throw new Error(`${key} has too many entries.`);
  }
  ensureTypeTables(data, data.root);
  const writer = new MapbinWriter();
  writer.u64(0n);
  writer.f32(version, "version");
  for (const [key, stringLength] of TABLE_KEYS) {
    writer.u32(data[key].length, `${key} count`);
    for (const value of data[key]) writer.fixedString(value, stringLength, key);
  }
  writeNode(writer, data.root, version, data, { count: 0 }, 0);
  writer.raw(base64ToBytes(data.opaqueTrailingBase64 || ""));
  writer.align(0x20);
  const bytes = writer.finish();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setBigUint64(0, BigInt(bytes.length - 12), false);
  return bytes;
}

export function summarizeMapbin(data) {
  const counts = Object.fromEntries(NODE_NAMES.map((name) => [name, 0]));
  const visit = (node) => {
    const kind = NODE_NAMES[node.nodeType];
    if (kind) counts[kind] += 1;
    for (const [name] of CHILD_TYPES) {
      for (const child of node.children?.[name] || []) visit(child);
    }
  };
  visit(data.root);
  return counts;
}
