// Structured data formats ported from Switch Toolbox. Formats marked read-only
// intentionally expose source bytes alongside parsed metadata.

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const MAX_RECORDS = 1_000_000;

function bytesOf(input) {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function range(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`${label} is truncated or outside the file.`);
  }
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function align4(value) {
  return (value + 3) & ~3;
}

function fromHex(value, label) {
  if (typeof value !== "string" || value.length % 2 || !/^(?:[0-9a-f]{2})*$/i.test(value)) {
    throw new Error(`${label} must be an even-length hexadecimal string.`);
  }
  return Uint8Array.from(value.match(/../g) || [], (pair) => Number.parseInt(pair, 16));
}

function readCString(bytes, offset, label = "String") {
  range(bytes, offset, 1, label);
  let end = offset;
  while (end < bytes.length && bytes[end] !== 0) end += 1;
  if (end === bytes.length) throw new Error(`${label} has no null terminator.`);
  try {
    return { value: decoder.decode(bytes.subarray(offset, end)), end: end + 1 };
  } catch {
    throw new Error(`${label} is not valid UTF-8.`);
  }
}

function putCString(writer, value, label) {
  if (typeof value !== "string" || value.includes("\0")) throw new Error(`${label} must be text without null characters.`);
  writer.put(encoder.encode(value));
  writer.u8(0);
}

class ByteWriter {
  constructor() { this.parts = []; this.length = 0; }
  put(value) {
    const data = value instanceof Uint8Array ? value : Uint8Array.from(value);
    this.parts.push(data);
    this.length += data.length;
  }
  u8(value) { this.put([checkedInt(value, 0, 0xff, "8-bit value")]); }
  u32(value) {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, checkedInt(value, 0, 0xffffffff, "32-bit unsigned value"), true);
    this.put(bytes);
  }
  i32(value) {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setInt32(0, checkedInt(value, -0x80000000, 0x7fffffff, "32-bit signed value"), true);
    this.put(bytes);
  }
  f32(value) {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setFloat32(0, floatValue(value, "32-bit float"), true);
    this.put(bytes);
  }
  finish() {
    const output = new Uint8Array(this.length);
    let cursor = 0;
    for (const part of this.parts) { output.set(part, cursor); cursor += part.length; }
    return output;
  }
}

function checkedInt(value, minimum, maximum, label) {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw new Error(`${label} must be an integer from ${minimum} to ${maximum}.`);
  }
  return number;
}

function assertKeys(value, allowed, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown) throw new Error(`${label} contains unsupported field "${unknown}".`);
}

function floatValue(value, label) {
  const number = value === "-0" ? -0
    : value === "NaN" ? NaN
      : value === "Infinity" ? Infinity
        : value === "-Infinity" ? -Infinity
          : typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof number !== "number" || Number.isNaN(number) && value !== "NaN") {
    throw new Error(`${label} must be a number.`);
  }
  if (Number.isFinite(number) && !Number.isFinite(Math.fround(number))) throw new Error(`${label} is outside the 32-bit float range.`);
  return number;
}

function jsonFloat(value) {
  if (Number.isNaN(value)) return "NaN";
  if (value === Infinity) return "Infinity";
  if (value === -Infinity) return "-Infinity";
  if (Object.is(value, -0)) return "-0";
  return value;
}

const ENUMS = {
  translucency: ["NONE", "OPAQUE", "TRANSLUCENT", null, "SUBSTRACTIVE", null, null, null, "ADDITIVE", null, null, null, null, null, null, null, "OPAQUE_FWD"],
  blendOperation: ["ADD", "SUBDST", "SUBSRC", "MIN", "MAX"],
  blendMode: ["ZERO", "ONE", "SRC_COLOR", "INV_SRC_COLOR", "DST_COLOR", "INV_DST_COLOR", "SRC_ALPHA", "INV_SRC_ALPHA", "DST_ALPHA", "INV_DST_ALPHA"],
  cullMode: [null, null, "FRONT", "BACK", "NONE"],
  stencilOp: ["KEEP", "ZERO", "REPLACE", "INCRSAT", "DECRSAT", "INVERT", "INCR", "DECR"],
  compareMode: ["ALWAYS", "NEVER", "EQUAL", "NOTEQUAL", "LESS", "LESSEQUAL", "GREATER", "GREATEREQUAL"],
  fillMode: ["SOLID", "WIRE"],
  filterMode: ["NEAREST", "LINEAR", "NEARESTMIPNEAREST", "NEARESTMIPLINEAR", "LINEARMIPNEAREST", "LINEARMIPLINEAR"],
  wrapMode: ["CLAMP", "CLAMPCOLOR", "REPEAT", "MIRROR"],
  shaderType: ["Vertex", "Fragment"],
};

function enumRead(value, values) {
  return values[value] || value;
}

function enumWrite(value, values, label) {
  if (typeof value === "string") {
    const index = values.indexOf(value);
    if (index >= 0) return index;
  }
  return checkedInt(value, 0, 0xffffffff, label);
}

function parseBsmat(input) {
  const bytes = bytesOf(input);
  if (bytes.length < 4 || decoder.decode(bytes.subarray(0, 4)) !== "MSUR") {
    throw new Error("Not a BSMAT material file (expected MSUR).");
  }
  range(bytes, 4, 4, "BSMAT type ID");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 4;
  const u8 = (label) => { range(bytes, offset, 1, label); return bytes[offset++]; };
  const u32 = (label) => { range(bytes, offset, 4, label); const value = view.getUint32(offset, true); offset += 4; return value; };
  const i32 = (label) => { range(bytes, offset, 4, label); const value = view.getInt32(offset, true); offset += 4; return value; };
  const f32 = (label) => { range(bytes, offset, 4, label); const value = view.getFloat32(offset, true); offset += 4; return jsonFloat(value); };
  const cstring = (label) => { const result = readCString(bytes, offset, label); offset = result.end; return result.value; };
  const typeId = u32("BSMAT type ID");
  const name = cstring("BSMAT material name");
  const translucency = enumRead(u32("BSMAT translucency"), ENUMS.translucency);
  const renderLayer = u32("BSMAT render layer");
  const shaderPath = cstring("BSMAT shader path");
  const blending = {
    enabled: u8("BSMAT blend enable"),
    operation: enumRead(u32("BSMAT blend operation"), ENUMS.blendOperation),
    source: enumRead(u32("BSMAT source blend"), ENUMS.blendMode),
    destination: enumRead(u32("BSMAT destination blend"), ENUMS.blendMode),
  };
  const polygonInfo = { cullMode: enumRead(u32("BSMAT cull mode"), ENUMS.cullMode) };
  const stencil = {
    enabled: u8("BSMAT stencil enable"),
    mask: u32("BSMAT stencil mask"),
    reference: u32("BSMAT stencil reference"),
    fail: enumRead(u32("BSMAT stencil fail"), ENUMS.stencilOp),
    pass: enumRead(u32("BSMAT stencil pass"), ENUMS.stencilOp),
    depthFail: enumRead(u32("BSMAT stencil depth fail"), ENUMS.stencilOp),
    depthPass: enumRead(u32("BSMAT stencil depth pass"), ENUMS.stencilOp),
    compare: enumRead(u32("BSMAT stencil compare"), ENUMS.compareMode),
  };
  const alphaTest = {
    enabled: u8("BSMAT alpha-test enable"),
    compare: enumRead(u32("BSMAT alpha-test compare"), ENUMS.compareMode),
    reference: f32("BSMAT alpha-test reference"),
  };
  const polyFillMode = enumRead(u32("BSMAT polygon fill mode"), ENUMS.fillMode);
  const depthTest = {
    enabled: u8("BSMAT depth-test enable"),
    writeEnabled: u8("BSMAT depth-write enable"),
    compare: enumRead(u32("BSMAT depth compare"), ENUMS.compareMode),
    prepass: u8("BSMAT depth prepass"),
  };
  range(bytes, offset, 4, "BSMAT reserved bytes");
  const reservedHex = hex(bytes.subarray(offset, offset + 4));
  offset += 4;
  const stageCount = u32("BSMAT shader-stage count");
  if (stageCount > 4096) throw new Error("BSMAT declares too many shader stages.");
  const shaderStages = [];
  for (let stageIndex = 0; stageIndex < stageCount; stageIndex += 1) {
    const type = enumRead(u32(`BSMAT stage ${stageIndex} type`), ENUMS.shaderType);
    const uniformCount = u32(`BSMAT stage ${stageIndex} uniform count`);
    if (uniformCount > 65_536) throw new Error("BSMAT declares too many uniforms.");
    const uniforms = [];
    const uniformNames = new Set();
    for (let index = 0; index < uniformCount; index += 1) {
      const uniformName = cstring("BSMAT uniform name");
      if (uniformNames.has(uniformName)) throw new Error(`BSMAT repeats uniform name "${uniformName}".`);
      uniformNames.add(uniformName);
      const format = String.fromCharCode(u8("BSMAT uniform format"));
      if (!["f", "i", "u"].includes(format)) throw new Error(`BSMAT uniform "${uniformName}" uses unsupported value type "${format}".`);
      const count = i32("BSMAT uniform element count");
      if (count < 0 || count > 1_000_000) throw new Error(`BSMAT uniform "${uniformName}" has an invalid element count.`);
      const values = [];
      for (let item = 0; item < count; item += 1) {
        values.push(format === "f" ? f32("BSMAT float uniform")
          : format === "i" ? i32("BSMAT signed uniform") : u32("BSMAT unsigned uniform"));
      }
      uniforms.push({ name: uniformName, format, values });
    }
    const samplerCount = u32(`BSMAT stage ${stageIndex} sampler count`);
    if (samplerCount > 65_536) throw new Error("BSMAT declares too many samplers.");
    const samplers = [];
    for (let index = 0; index < samplerCount; index += 1) {
      samplers.push({
        name: cstring("BSMAT sampler name"),
        sampler: cstring("BSMAT sampler identifier"),
        type: cstring("BSMAT sampler type"),
        slotId: u32("BSMAT sampler slot"),
        filePath: cstring("BSMAT sampler file path"),
        minFilter: enumRead(u32("BSMAT minimum filter"), ENUMS.filterMode),
        magFilter: enumRead(u32("BSMAT magnification filter"), ENUMS.filterMode),
        mipFilter: enumRead(u32("BSMAT mip filter"), ENUMS.filterMode),
        compareMode: enumRead(u32("BSMAT sampler compare mode"), ENUMS.compareMode),
        wrapU: enumRead(u32("BSMAT U wrap mode"), ENUMS.wrapMode),
        wrapV: enumRead(u32("BSMAT V wrap mode"), ENUMS.wrapMode),
        borderColor: u32("BSMAT sampler border color"),
        minLod: f32("BSMAT sampler minimum LOD"),
        lodBias: f32("BSMAT sampler LOD bias"),
        anisotropic: f32("BSMAT sampler anisotropic value"),
        maxMipLevel: f32("BSMAT sampler maximum mip level"),
        maxAnisotropy: f32("BSMAT sampler maximum anisotropy"),
      });
    }
    shaderStages.push({ type, uniforms, samplers });
  }
  return {
    format: "BSMAT",
    typeId,
    name,
    translucency,
    renderLayer,
    shaderPath,
    blending,
    polygonInfo,
    stencil,
    alphaTest,
    polyFillMode,
    depthTest,
    reservedHex,
    shaderStages,
    trailingHex: hex(bytes.subarray(offset)),
  };
}

export function decodeBsmat(input) {
  return parseBsmat(input);
}

export function encodeBsmat(model) {
  if (!model || model.format !== "BSMAT" || !Array.isArray(model.shaderStages)) throw new Error("BSMAT model is invalid.");
  assertKeys(model, ["format", "typeId", "name", "translucency", "renderLayer", "shaderPath", "blending", "polygonInfo", "stencil", "alphaTest", "polyFillMode", "depthTest", "reservedHex", "shaderStages", "trailingHex"], "BSMAT model");
  assertKeys(model.blending, ["enabled", "operation", "source", "destination"], "BSMAT blending state");
  assertKeys(model.polygonInfo, ["cullMode"], "BSMAT polygon state");
  assertKeys(model.stencil, ["enabled", "mask", "reference", "fail", "pass", "depthFail", "depthPass", "compare"], "BSMAT stencil state");
  assertKeys(model.alphaTest, ["enabled", "compare", "reference"], "BSMAT alpha-test state");
  assertKeys(model.depthTest, ["enabled", "writeEnabled", "compare", "prepass"], "BSMAT depth-test state");
  const writer = new ByteWriter();
  writer.put(encoder.encode("MSUR"));
  writer.u32(model.typeId);
  putCString(writer, model.name, "BSMAT name");
  writer.u32(enumWrite(model.translucency, ENUMS.translucency, "BSMAT translucency"));
  writer.u32(model.renderLayer);
  putCString(writer, model.shaderPath, "BSMAT shader path");
  const blend = model.blending || {};
  writer.u8(blend.enabled);
  writer.u32(enumWrite(blend.operation, ENUMS.blendOperation, "BSMAT blend operation"));
  writer.u32(enumWrite(blend.source, ENUMS.blendMode, "BSMAT source blend"));
  writer.u32(enumWrite(blend.destination, ENUMS.blendMode, "BSMAT destination blend"));
  writer.u32(enumWrite(model.polygonInfo?.cullMode, ENUMS.cullMode, "BSMAT cull mode"));
  const stencil = model.stencil || {};
  writer.u8(stencil.enabled);
  writer.u32(stencil.mask);
  writer.u32(stencil.reference);
  for (const [key, label] of [["fail", "stencil fail"], ["pass", "stencil pass"], ["depthFail", "stencil depth fail"], ["depthPass", "stencil depth pass"], ["compare", "stencil compare"]]) {
    const values = key === "compare" ? ENUMS.compareMode : ENUMS.stencilOp;
    writer.u32(enumWrite(stencil[key], values, `BSMAT ${label}`));
  }
  const alpha = model.alphaTest || {};
  writer.u8(alpha.enabled);
  writer.u32(enumWrite(alpha.compare, ENUMS.compareMode, "BSMAT alpha-test compare"));
  writer.f32(alpha.reference);
  writer.u32(enumWrite(model.polyFillMode, ENUMS.fillMode, "BSMAT fill mode"));
  const depth = model.depthTest || {};
  writer.u8(depth.enabled);
  writer.u8(depth.writeEnabled);
  writer.u32(enumWrite(depth.compare, ENUMS.compareMode, "BSMAT depth compare"));
  writer.u8(depth.prepass);
  writer.put(fromHex(model.reservedHex ?? "00000000", "BSMAT reserved bytes"));
  const trailing = fromHex(model.trailingHex ?? "", "BSMAT trailing bytes");
  if (model.shaderStages.length > 4096) throw new Error("BSMAT has too many shader stages.");
  writer.u32(model.shaderStages.length);
  for (const [stageIndex, stage] of model.shaderStages.entries()) {
    assertKeys(stage, ["type", "uniforms", "samplers"], `BSMAT stage ${stageIndex}`);
    writer.u32(enumWrite(stage.type, ENUMS.shaderType, `BSMAT stage ${stageIndex} type`));
    if (!Array.isArray(stage.uniforms) || !Array.isArray(stage.samplers) ||
        stage.uniforms.length > 65_536 || stage.samplers.length > 65_536) {
      throw new Error(`BSMAT stage ${stageIndex} has invalid uniform or sampler lists.`);
    }
    writer.u32(stage.uniforms.length);
    const names = new Set();
    for (const uniform of stage.uniforms) {
      assertKeys(uniform, ["name", "format", "values"], "BSMAT uniform");
      if (typeof uniform.name !== "string" || names.has(uniform.name)) throw new Error("BSMAT uniform names must be unique strings.");
      names.add(uniform.name);
      if (!["f", "i", "u"].includes(uniform.format) || !Array.isArray(uniform.values) || uniform.values.length > 1_000_000) {
        throw new Error(`BSMAT uniform "${uniform.name}" has invalid type or values.`);
      }
      putCString(writer, uniform.name, "BSMAT uniform name");
      writer.u8(uniform.format.charCodeAt(0));
      writer.i32(uniform.values.length);
      for (const value of uniform.values) {
        if (uniform.format === "f") writer.f32(value);
        else if (uniform.format === "i") writer.i32(value);
        else writer.u32(value);
      }
    }
    writer.u32(stage.samplers.length);
    for (const sampler of stage.samplers) {
      assertKeys(sampler, ["name", "sampler", "type", "slotId", "filePath", "minFilter", "magFilter", "mipFilter", "compareMode", "wrapU", "wrapV", "borderColor", "minLod", "lodBias", "anisotropic", "maxMipLevel", "maxAnisotropy"], "BSMAT sampler");
      for (const key of ["name", "sampler", "type"]) putCString(writer, sampler[key], `BSMAT sampler ${key}`);
      writer.u32(sampler.slotId);
      putCString(writer, sampler.filePath, "BSMAT sampler file path");
      for (const [key, values, label] of [
        ["minFilter", ENUMS.filterMode, "minimum filter"], ["magFilter", ENUMS.filterMode, "magnification filter"],
        ["mipFilter", ENUMS.filterMode, "mip filter"], ["compareMode", ENUMS.compareMode, "sampler compare mode"],
        ["wrapU", ENUMS.wrapMode, "U wrap mode"], ["wrapV", ENUMS.wrapMode, "V wrap mode"],
      ]) writer.u32(enumWrite(sampler[key], values, `BSMAT ${label}`));
      writer.u32(sampler.borderColor);
      for (const [key, label] of [["minLod", "minimum LOD"], ["lodBias", "LOD bias"], ["anisotropic", "anisotropic value"], ["maxMipLevel", "maximum mip level"], ["maxAnisotropy", "maximum anisotropy"]]) {
        writer.f32(sampler[key]);
      }
    }
  }
  const prefix = writer.finish();
  const output = new Uint8Array(prefix.length + trailing.length);
  output.set(prefix);
  output.set(trailing, prefix.length);
  return output;
}

export function decodeNloc(input) {
  const bytes = bytesOf(input);
  if (bytes.length < 20 || decoder.decode(bytes.subarray(0, 4)) !== "NLOC") throw new Error("Not an NLOC localization file.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const marker = view.getUint32(4, true);
  const littleEndian = marker === 1;
  const readU32 = (offset) => { range(bytes, offset, 4, "NLOC header/table"); return view.getUint32(offset, littleEndian); };
  const languageId = readU32(8);
  const count = readU32(12);
  const unknown0x10 = readU32(16);
  if (count > MAX_RECORDS) throw new Error("NLOC declares too many localization entries.");
  const tableEnd = 20 + count * 8;
  range(bytes, 20, count * 8, "NLOC entry table");
  const entries = [];
  const stringBase = tableEnd;
  let consumedEnd = stringBase;
  for (let index = 0; index < count; index += 1) {
    const id = readU32(20 + index * 8);
    const relativeOffset = readU32(24 + index * 8);
    const start = stringBase + relativeOffset;
    range(bytes, start, 2, `NLOC string ${index}`);
    if ((start - stringBase) % 2) throw new Error(`NLOC string ${index} has an unaligned UTF-16 offset.`);
    let end = start;
    while (end + 1 < bytes.length && (bytes[end] !== 0 || bytes[end + 1] !== 0)) end += 2;
    if (end + 1 >= bytes.length) throw new Error(`NLOC string ${index} has no UTF-16 terminator.`);
    const text = new TextDecoder(littleEndian ? "utf-16le" : "utf-16be", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(start, end));
    entries.push({ id, text });
    consumedEnd = Math.max(consumedEnd, align4(end + 2));
  }
  return {
    format: "NLOC",
    byteOrder: littleEndian ? "little-endian" : "big-endian",
    unknown0x4: marker,
    unknown0x4RawHex: hex(bytes.subarray(4, 8)),
    languageId,
    entryCount: count,
    unknown0x10,
    entries,
    trailingHex: hex(bytes.subarray(consumedEnd)),
  };
}

export function encodeNloc(model) {
  if (!model || model.format !== "NLOC" || !Array.isArray(model.entries) || model.entries.length > MAX_RECORDS) throw new Error("NLOC model is invalid.");
  assertKeys(model, ["format", "byteOrder", "unknown0x4", "unknown0x4RawHex", "languageId", "entryCount", "unknown0x10", "entries", "trailingHex"], "NLOC model");
  const littleEndian = model.byteOrder === "little-endian";
  if (!littleEndian && model.byteOrder !== "big-endian") throw new Error("NLOC byte order is invalid.");
  const tableSize = 20 + model.entries.length * 8;
  const strings = [];
  const offsets = [];
  let size = tableSize;
  for (const [index, entry] of model.entries.entries()) {
    assertKeys(entry, ["id", "text"], `NLOC entry ${index}`);
    if (typeof entry.text !== "string" || entry.text.includes("\0")) throw new Error(`NLOC entry ${index} text is invalid.`);
    const encoded = new Uint8Array((entry.text.length + 1) * 2);
    const textView = new DataView(encoded.buffer);
    for (let position = 0; position < entry.text.length; position += 1) {
      textView.setUint16(position * 2, entry.text.charCodeAt(position), littleEndian);
    }
    const padding = (4 - (encoded.length % 4)) % 4;
    const aligned = new Uint8Array(encoded.length + padding);
    aligned.set(encoded);
    offsets.push(size - tableSize);
    strings.push(aligned);
    size += aligned.length;
  }
  const output = new Uint8Array(size);
  output.set(encoder.encode("NLOC"));
  const view = new DataView(output.buffer);
  let markerBytes;
  if (model.unknown0x4RawHex !== undefined) {
    markerBytes = fromHex(model.unknown0x4RawHex, "NLOC byte-order marker");
  } else {
    markerBytes = new Uint8Array(4);
    new DataView(markerBytes.buffer).setUint32(0, checkedInt(
      model.unknown0x4 ?? (littleEndian ? 1 : 0), 0, 0xffffffff, "NLOC byte-order marker",
    ), true);
  }
  if (markerBytes.length !== 4) throw new Error("NLOC byte-order marker must contain four bytes.");
  const markerValue = new DataView(markerBytes.buffer, markerBytes.byteOffset, markerBytes.byteLength).getUint32(0, true);
  if ((littleEndian && markerValue !== 1) || (!littleEndian && markerValue === 1)) {
    throw new Error("NLOC byte-order marker does not match the selected byte order.");
  }
  output.set(markerBytes, 4);
  view.setUint32(8, checkedInt(model.languageId, 0, 0xffffffff, "NLOC language ID"), littleEndian);
  view.setUint32(12, model.entries.length, littleEndian);
  view.setUint32(16, checkedInt(model.unknown0x10, 0, 0xffffffff, "NLOC unknown header field"), littleEndian);
  let cursor = tableSize;
  model.entries.forEach((entry, index) => {
    view.setUint32(20 + index * 8, checkedInt(entry.id, 0, 0xffffffff, "NLOC entry ID"), littleEndian);
    view.setUint32(24 + index * 8, offsets[index], littleEndian);
    output.set(strings[index], cursor);
    cursor += strings[index].length;
  });
  const trailing = fromHex(model.trailingHex ?? "", "NLOC trailing bytes");
  const result = new Uint8Array(output.length + trailing.length);
  result.set(output);
  result.set(trailing, output.length);
  return result;
}

// AES-128 CBC without PKCS#7. NKN's source pads UTF-8 data with zero bytes to
// 128-byte boundaries and encrypts complete blocks only.
function gfMul(a, b) {
  let result = 0;
  for (let index = 0; index < 8; index += 1) {
    if (b & 1) result ^= a;
    a = ((a << 1) ^ ((a & 0x80) ? 0x11b : 0)) & 0xff;
    b >>>= 1;
  }
  return result;
}
function gfPow(value, power) {
  let result = 1;
  while (power) {
    if (power & 1) result = gfMul(result, value);
    value = gfMul(value, value);
    power >>>= 1;
  }
  return result;
}
const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
for (let value = 0; value < 256; value += 1) {
  const inverse = value ? gfPow(value, 254) : 0;
  const s = inverse ^ ((inverse << 1) | (inverse >>> 7)) ^ ((inverse << 2) | (inverse >>> 6)) ^
    ((inverse << 3) | (inverse >>> 5)) ^ ((inverse << 4) | (inverse >>> 4)) ^ 0x63;
  SBOX[value] = s & 0xff;
  INV_SBOX[s & 0xff] = value;
}
function expandKey(key) {
  const expanded = new Uint8Array(176);
  expanded.set(key);
  let generated = 16;
  let rcon = 1;
  const temp = new Uint8Array(4);
  while (generated < expanded.length) {
    temp.set(expanded.subarray(generated - 4, generated));
    if (generated % 16 === 0) {
      const first = temp[0];
      temp[0] = SBOX[temp[1]] ^ rcon;
      temp[1] = SBOX[temp[2]];
      temp[2] = SBOX[temp[3]];
      temp[3] = SBOX[first];
      rcon = gfMul(rcon, 2);
    }
    for (let index = 0; index < 4; index += 1) {
      expanded[generated] = expanded[generated - 16] ^ temp[index];
      generated += 1;
    }
  }
  return expanded;
}
function addRoundKey(state, key, round) {
  for (let index = 0; index < 16; index += 1) state[index] ^= key[round * 16 + index];
}
function shiftRows(state, inverse = false) {
  const copy = state.slice();
  for (let row = 1; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      const sourceCol = (col + (inverse ? 4 - row : row)) % 4;
      state[row + col * 4] = copy[row + sourceCol * 4];
    }
  }
}
function mixColumns(state, inverse = false) {
  for (let col = 0; col < 4; col += 1) {
    const at = col * 4;
    const a = state[at], b = state[at + 1], c = state[at + 2], d = state[at + 3];
    if (inverse) {
      state[at] = gfMul(a, 14) ^ gfMul(b, 11) ^ gfMul(c, 13) ^ gfMul(d, 9);
      state[at + 1] = gfMul(a, 9) ^ gfMul(b, 14) ^ gfMul(c, 11) ^ gfMul(d, 13);
      state[at + 2] = gfMul(a, 13) ^ gfMul(b, 9) ^ gfMul(c, 14) ^ gfMul(d, 11);
      state[at + 3] = gfMul(a, 11) ^ gfMul(b, 13) ^ gfMul(c, 9) ^ gfMul(d, 14);
    } else {
      state[at] = gfMul(a, 2) ^ gfMul(b, 3) ^ c ^ d;
      state[at + 1] = a ^ gfMul(b, 2) ^ gfMul(c, 3) ^ d;
      state[at + 2] = a ^ b ^ gfMul(c, 2) ^ gfMul(d, 3);
      state[at + 3] = gfMul(a, 3) ^ b ^ c ^ gfMul(d, 2);
    }
  }
}
function aesBlock(block, expanded, decrypt = false) {
  const state = Uint8Array.from(block);
  if (!decrypt) {
    addRoundKey(state, expanded, 0);
    for (let round = 1; round < 10; round += 1) {
      for (let index = 0; index < 16; index += 1) state[index] = SBOX[state[index]];
      shiftRows(state);
      mixColumns(state);
      addRoundKey(state, expanded, round);
    }
    for (let index = 0; index < 16; index += 1) state[index] = SBOX[state[index]];
    shiftRows(state);
    addRoundKey(state, expanded, 10);
  } else {
    addRoundKey(state, expanded, 10);
    for (let round = 9; round > 0; round -= 1) {
      shiftRows(state, true);
      for (let index = 0; index < 16; index += 1) state[index] = INV_SBOX[state[index]];
      addRoundKey(state, expanded, round);
      mixColumns(state, true);
    }
    shiftRows(state, true);
    for (let index = 0; index < 16; index += 1) state[index] = INV_SBOX[state[index]];
    addRoundKey(state, expanded, 0);
  }
  return state;
}
const NKN_KEY = encoder.encode("au3x5kBAnBbxqsqP");
const NKN_IV = encoder.encode("L8bdU63qcwpNYvR7");
const NKN_ROUND_KEYS = expandKey(NKN_KEY);
function cbc(input, decrypt) {
  const bytes = bytesOf(input);
  if (bytes.length % 16) throw new Error("NKN AES data must contain complete 16-byte blocks.");
  const output = new Uint8Array(bytes.length);
  let previous = NKN_IV;
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const block = Uint8Array.from(bytes.subarray(offset, offset + 16));
    if (decrypt) {
      const decoded = aesBlock(block, NKN_ROUND_KEYS, true);
      for (let index = 0; index < 16; index += 1) output[offset + index] = decoded[index] ^ previous[index];
      previous = block;
    } else {
      for (let index = 0; index < 16; index += 1) block[index] ^= previous[index];
      const encrypted = aesBlock(block, NKN_ROUND_KEYS);
      output.set(encrypted, offset);
      previous = encrypted;
    }
  }
  return output;
}

export function decodeNknCsv(input) {
  const encrypted = bytesOf(input);
  const plaintext = cbc(encrypted, true);
  let textEnd = plaintext.length;
  while (textEnd > 0 && plaintext[textEnd - 1] === 0) textEnd -= 1;
  try {
    return {
      format: "NKN CSV",
      text: decoder.decode(plaintext.subarray(0, textEnd)),
      paddingBytes: plaintext.length - textEnd,
      encryptedLength: encrypted.length,
    };
  } catch {
    throw new Error("NKN plaintext is not valid UTF-8.");
  }
}

export function encodeNknCsv(text) {
  if (typeof text !== "string" || text.includes("\0")) throw new Error("NKN text must be valid text without null characters.");
  const source = encoder.encode(text);
  const paddedLength = Math.ceil(source.length / 128) * 128;
  const padded = new Uint8Array(paddedLength);
  padded.set(source);
  return cbc(padded, false);
}

export function inspectLuac(input) {
  const bytes = bytesOf(input);
  range(bytes, 0, 12, "LUAC header");
  if (bytes[0] !== 0x1b || decoder.decode(bytes.subarray(1, 4)) !== "Lua") throw new Error("Not a Lua bytecode file (expected ESC Lua).");
  const version = bytes[4];
  const format = bytes[5];
  if (bytes[6] !== 0 && bytes[6] !== 1) throw new Error("LUAC header has an invalid endianness flag.");
  return {
    format: "LUAC bytecode",
    version: `0x${version.toString(16).padStart(2, "0")}`,
    formatVersion: format,
    byteOrder: bytes[6] ? "little-endian" : "big-endian",
    intSize: bytes[7],
    sizeTSize: bytes[8],
    instructionSize: bytes[9],
    numberSize: bytes[10],
    integralNumbers: bytes[11] !== 0,
    byteLength: bytes.length,
    editable: false,
    note: "Switch Toolbox only decompiles when its external unluac.jar tool is installed; it does not rebuild Lua bytecode.",
  };
}

export function decodeDkctfMsbt(input) {
  const bytes = bytesOf(input);
  if (bytes.length < 32 || decoder.decode(bytes.subarray(0, 4)) !== "RFRM" ||
      decoder.decode(bytes.subarray(20, 24)) !== "MSBT") {
    throw new Error("Not a DKCTF MSBT form (expected RFRM and MSBT headers).");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const littleEndian = view.getUint32(4, true) !== 0;
  const readU32 = (offset) => { range(bytes, offset, 4, "DKCTF MSBT header"); return view.getUint32(offset, littleEndian); };
  const readU64 = (offset) => {
    range(bytes, offset, 8, "DKCTF MSBT header");
    const value = view.getBigUint64(offset, littleEndian);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("DKCTF MSBT size exceeds the safe file limit.");
    return Number(value);
  };
  const declaredSize = readU64(4);
  const formVersion = [readU32(24), readU32(28)];
  if (declaredSize && declaredSize > bytes.length) throw new Error("DKCTF MSBT declares a form size larger than the file.");
  const chunks = [];
  let cursor = 32;
  while (cursor < bytes.length) {
    if (bytes.length - cursor < 24) {
      if (bytes.subarray(cursor).every((value) => value === 0)) break;
      throw new Error("DKCTF MSBT has a truncated chunk descriptor.");
    }
    let type;
    try { type = decoder.decode(bytes.subarray(cursor, cursor + 4)); } catch { throw new Error("DKCTF MSBT chunk type is not UTF-8."); }
    const sizeBig = view.getBigInt64(cursor + 4, littleEndian);
    const relativeDataOffset = view.getBigInt64(cursor + 16, littleEndian);
    if (sizeBig < 0n || relativeDataOffset < 0n || sizeBig > BigInt(Number.MAX_SAFE_INTEGER) ||
        relativeDataOffset > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`DKCTF MSBT chunk ${type} has an invalid extent.`);
    const descriptorEnd = cursor + 24;
    const dataStart = descriptorEnd + Number(relativeDataOffset);
    const size = Number(sizeBig);
    range(bytes, dataStart, size, `DKCTF MSBT ${type} chunk`);
    const data = bytes.slice(dataStart, dataStart + size);
    chunks.push({
      type,
      size,
      offset: dataStart,
      data,
      standardMsbt: data.length >= 8 && decoder.decode(data.subarray(0, 8)) === "MsgStdBn",
    });
    const next = dataStart + size;
    if (next <= cursor || next > bytes.length) throw new Error(`DKCTF MSBT chunk ${type} does not advance within the file.`);
    cursor = next;
  }
  return {
    format: "DKCTF MSBT wrapper",
    byteOrder: littleEndian ? "little-endian" : "big-endian",
    declaredSize,
    formVersion,
    readOnly: true,
    chunks,
    note: "Switch Toolbox opens embedded MSBT chunks for viewing and export; the DKCTF wrapper has no save implementation.",
  };
}

function readUtf16Terminated(bytes, start, littleEndian, label) {
  range(bytes, start, 2, label);
  let end = start;
  while (end + 1 < bytes.length && (bytes[end] !== 0 || bytes[end + 1] !== 0)) end += 2;
  if (end + 1 >= bytes.length) throw new Error(`${label} has no UTF-16 terminator.`);
  return new TextDecoder(littleEndian ? "utf-16le" : "utf-16be", { fatal: true }).decode(bytes.subarray(start, end));
}

export function decodeTpFileSizeTable(input, fileName) {
  const bytes = bytesOf(input);
  const baseName = String(fileName).replace(/\\/g, "/").split("/").at(-1);
  const decompressed = baseName === "DecompressedSizeList.txt";
  if (!decompressed && baseName !== "FileSizeList.txt") throw new Error("TPHD file-size tables are identified by their exact source filenames.");
  const fields = [];
  let fieldStart = 0;
  for (let offset = 0; offset < bytes.length; offset += 1) {
    if (bytes[offset] !== 0) continue;
    let text;
    try { text = decoder.decode(bytes.subarray(fieldStart, offset)); }
    catch { throw new Error("TPHD file-size table contains invalid UTF-8 text."); }
    fields.push(text);
    fieldStart = offset + 1;
  }
  if (fieldStart !== bytes.length || fieldStart === 0) throw new Error("TPHD file-size table ends with an unterminated field.");
  const fieldsPerEntry = decompressed ? 4 : 2;
  if (fields.length % fieldsPerEntry) throw new Error("TPHD file-size table has an incomplete record.");
  const entries = [];
  for (let offset = 0; offset < fields.length; offset += fieldsPerEntry) {
    if (decompressed) {
      entries.push({
        compressedSize: checkedInt(fields[offset], 0, 0xffffffff, "TPHD compressed size"),
        decompressedSize: checkedInt(fields[offset + 1], 0, 0xffffffff, "TPHD decompressed size"),
        percentage: fields[offset + 2],
        filePath: fields[offset + 3],
      });
    } else {
      entries.push({
        filePath: fields[offset],
        size: checkedInt(fields[offset + 1], 0, 0xffffffff, "TPHD file size"),
      });
    }
  }
  return { format: "TPHD file-size table", kind: decompressed ? "decompressed" : "compressed", entries };
}

export function encodeTpFileSizeTable(model) {
  if (!model || model.format !== "TPHD file-size table" || !Array.isArray(model.entries)) throw new Error("TPHD table model is invalid.");
  assertKeys(model, ["format", "kind", "entries"], "TPHD table model");
  const decompressed = model.kind === "decompressed";
  if (!decompressed && model.kind !== "compressed") throw new Error("TPHD table kind is invalid.");
  const fields = [];
  for (const [index, entry] of model.entries.entries()) {
    assertKeys(entry, decompressed
      ? ["compressedSize", "decompressedSize", "percentage", "filePath"]
      : ["filePath", "size"], `TPHD entry ${index}`);
    if (!entry || typeof entry.filePath !== "string" || entry.filePath.includes("\0")) throw new Error(`TPHD entry ${index} has an invalid path.`);
    if (decompressed) {
      if (typeof entry.percentage !== "string" || entry.percentage.includes("\0")) throw new Error(`TPHD entry ${index} has an invalid percentage string.`);
      fields.push(String(checkedInt(entry.compressedSize, 0, 0xffffffff, "TPHD compressed size")));
      fields.push(String(checkedInt(entry.decompressedSize, 0, 0xffffffff, "TPHD decompressed size")));
      fields.push(entry.percentage, entry.filePath);
    } else {
      fields.push(entry.filePath, String(checkedInt(entry.size, 0, 0xffffffff, "TPHD file size")));
    }
  }
  const chunks = fields.map((field) => {
    if (field.includes("\0")) throw new Error("TPHD fields cannot contain null characters.");
    return encoder.encode(`${field}\0`);
  });
  const output = new Uint8Array(chunks.reduce((sum, part) => sum + part.length, 0));
  let cursor = 0;
  for (const part of chunks) { output.set(part, cursor); cursor += part.length; }
  return output;
}

const CAMERA_FIELDS = [
  "positionX", "positionY", "positionZ", "targetX", "targetY", "targetZ",
  "unknown1", "unknown2", "unknown3", "boundingWidth", "boundingHeight",
];

export function decodeCourseMapCamera(input) {
  const bytes = bytesOf(input);
  range(bytes, 0, 49, "Course MapCamera record");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isBig = view.getFloat32(28, false) === 1;
  const isLittle = view.getFloat32(28, true) === 1;
  if (!isBig && !isLittle) throw new Error("Course MapCamera byte order cannot be identified from its sentinel at offset 0x1C.");
  const littleEndian = !isBig && isLittle;
  const camera = {};
  CAMERA_FIELDS.forEach((field, index) => { camera[field] = jsonFloat(view.getFloat32(index * 4, littleEndian)); });
  camera.unknownByte = bytes[44];
  return {
    format: "Course MapCamera",
    byteOrder: littleEndian ? "little-endian" : "big-endian",
    camera,
    trailingHex: hex(bytes.subarray(49)),
  };
}

export function encodeCourseMapCamera(model) {
  if (!model || model.format !== "Course MapCamera" || !model.camera) throw new Error("Course MapCamera model is invalid.");
  assertKeys(model, ["format", "byteOrder", "camera", "trailingHex"], "Course MapCamera model");
  assertKeys(model.camera, [...CAMERA_FIELDS, "unknownByte"], "Course MapCamera fields");
  const littleEndian = model.byteOrder === "little-endian";
  if (!littleEndian && model.byteOrder !== "big-endian") throw new Error("Course MapCamera byte order is invalid.");
  const output = new Uint8Array(49);
  const view = new DataView(output.buffer);
  CAMERA_FIELDS.forEach((field, index) => view.setFloat32(index * 4, floatValue(model.camera[field], `MapCamera ${field}`), littleEndian));
  output[44] = checkedInt(model.camera.unknownByte, 0, 255, "MapCamera unknown byte");
  const trailing = fromHex(model.trailingHex ?? "", "MapCamera trailing bytes");
  const result = new Uint8Array(output.length + trailing.length);
  result.set(output);
  result.set(trailing, output.length);
  return result;
}

function checkedExtent(bytes, offset, length, label) {
  if (offset > MAX_RECORDS || length > MAX_RECORDS) throw new Error(`${label} exceeds the supported record limit.`);
  range(bytes, offset, length, label);
}

export function decodeXlink(input) {
  const bytes = bytesOf(input);
  if (bytes.length < 4 || decoder.decode(bytes.subarray(0, 4)) !== "XLNK") throw new Error("Not an XLINK effect-link file.");
  range(bytes, 0, 72, "XLINK header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (offset, label) => { checkedExtent(bytes, offset, 4, label); return view.getUint32(offset, true); };
  const u64 = (offset, label) => {
    checkedExtent(bytes, offset, 8, label);
    const value = view.getBigUint64(offset, true);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${label} exceeds the safe integer range.`);
    return Number(value);
  };
  const header = {
    fileSize: u32(4, "XLINK file size"),
    version: u32(8, "XLINK version"),
    resourceParameterCount: u32(12, "XLINK resource parameter count"),
    resourceAssetParameterCount: u32(16, "XLINK resource-asset parameter count"),
    triggerOverwriteCount: u32(20, "XLINK trigger overwrite count"),
    triggerOverwriteOffset: u32(24, "XLINK trigger overwrite offset"),
    localPropertyOffset: u32(28, "XLINK local-property offset"),
    localPropertyCount: u32(32, "XLINK local-property count"),
    localEnumPropertyCount: u32(36, "XLINK local-enum property count"),
    directValueCount: u32(40, "XLINK direct-value count"),
    randomCount: u32(44, "XLINK random count"),
    curveCount: u32(48, "XLINK curve count"),
    curvePointCount: u32(52, "XLINK curve-point count"),
    extraRegionOffset: u32(56, "XLINK extra-region offset"),
    userCount: u32(60, "XLINK user count"),
    conditionOffset: u32(64, "XLINK condition offset"),
    nameTableOffset: u32(68, "XLINK name-table offset"),
  };
  if (header.fileSize && header.fileSize > bytes.length) throw new Error("XLINK header declares a file size larger than the input.");
  for (const count of [
    header.resourceParameterCount, header.resourceAssetParameterCount, header.triggerOverwriteCount,
    header.localPropertyCount, header.localEnumPropertyCount, header.directValueCount, header.randomCount,
    header.curveCount, header.curvePointCount, header.userCount,
  ]) if (count > MAX_RECORDS) throw new Error("XLINK declares too many records.");

  let cursor = 72;
  const userHashes = [];
  const extraRegionOffsets = [];
  checkedExtent(bytes, cursor, header.userCount * 8, "XLINK user data table");
  for (let index = 0; index < header.userCount; index += 1) userHashes.push(u32(cursor + index * 4, "XLINK user hash"));
  cursor += header.userCount * 4;
  for (let index = 0; index < header.userCount; index += 1) extraRegionOffsets.push(u32(cursor + index * 4, "XLINK extra-region reference"));
  cursor += header.userCount * 4;

  checkedExtent(bytes, cursor, 20, "XLINK parameter definition header");
  const sectionSize = u32(cursor, "XLINK parameter section size");
  const userParamCount = u32(cursor + 4, "XLINK user parameter count");
  const assetParamCount = u32(cursor + 8, "XLINK asset parameter count");
  const unknownParamCount = u32(cursor + 12, "XLINK unknown parameter count");
  const triggerParamCount = u32(cursor + 16, "XLINK trigger parameter count");
  cursor += 20;
  const paramTotal = userParamCount + assetParamCount + triggerParamCount;
  if (paramTotal > MAX_RECORDS || !Number.isSafeInteger(paramTotal)) throw new Error("XLINK parameter definition count is invalid.");
  const nameTableStart = cursor + paramTotal * 12;
  checkedExtent(bytes, cursor, paramTotal * 12, "XLINK parameter definitions");
  const decodeName = (relative, label, baseOffset = header.nameTableOffset) => {
    const start = baseOffset + relative;
    checkedExtent(bytes, start, 1, label);
    return readCString(bytes, start, label).value;
  };
  const parseParam = (index, group) => {
    const at = cursor + index * 12;
    const nameOffset = u32(at, "XLINK parameter name offset");
    const type = u32(at + 4, "XLINK parameter type");
    const rawDefault = u32(at + 8, "XLINK parameter default");
    let defaultValue;
    if (type === 0) defaultValue = decodeName(rawDefault, "XLINK string default", nameTableStart);
    else if (type === 1) defaultValue = jsonFloat(view.getFloat32(at + 8, true));
    else if (type === 2) defaultValue = view.getInt32(at + 8, true);
    else defaultValue = { rawUint32: rawDefault };
    return { group, name: decodeName(nameOffset, "XLINK parameter name", nameTableStart), type, defaultValue };
  };
  const parameterDefinitions = [];
  let index = 0;
  for (let item = 0; item < userParamCount; item += 1) parameterDefinitions.push(parseParam(index++, "user"));
  for (let item = 0; item < assetParamCount; item += 1) parameterDefinitions.push(parseParam(index++, "asset"));
  for (let item = 0; item < triggerParamCount; item += 1) parameterDefinitions.push(parseParam(index++, "trigger"));

  const readMaskRecords = (start, count, width64, label) => {
    const records = [];
    let at = start;
    for (let item = 0; item < count; item += 1) {
      const mask = width64 ? u64(at, `${label} mask`) : u32(at, `${label} mask`);
      at += width64 ? 8 : 4;
      const values = [];
      for (let bit = 0; bit < 3; bit += 1) {
        if ((BigInt(mask) & (1n << BigInt(bit))) !== 0n) {
          values.push(u32(at, `${label} reference`));
          at += 4;
        } else values.push(null);
      }
      records.push({ mask, references: values });
    }
    return { records, end: at };
  };
  const assetRecords = readMaskRecords(nameTableStart, header.resourceAssetParameterCount, true, "XLINK resource-asset parameter");
  const triggerRecords = readMaskRecords(header.triggerOverwriteOffset, header.triggerOverwriteCount, false, "XLINK trigger overwrite");
  const localNames = (start, count, label) => {
    checkedExtent(bytes, start, count * 4, label);
    const names = [];
    for (let item = 0; item < count; item += 1) {
      const relative = u32(start + item * 4, `${label} name offset`);
      const nameStart = header.nameTableOffset + relative;
      checkedExtent(bytes, nameStart, 1, `${label} name`);
      let value;
      try {
        const text = readCString(bytes, nameStart, `${label} name`);
        value = text.value;
      } catch {
        value = { rawOffset: relative };
      }
      names.push(value);
    }
    return names;
  };
  const localPropertyNames = localNames(header.localPropertyOffset, header.localPropertyCount + header.localEnumPropertyCount, "XLINK local property");
  return {
    format: "XLINK effect link",
    readOnly: true,
    header,
    userData: { hashes: userHashes, extraRegionOffsets },
    parameterTable: {
      sectionSize,
      userParamCount,
      assetParamCount,
      unknownParamCount,
      triggerParamCount,
      definitions: parameterDefinitions,
    },
    resourceAssetParameters: assetRecords.records,
    triggerOverwriteParameters: triggerRecords.records,
    localPropertyNames: localPropertyNames.slice(0, header.localPropertyCount),
    localEnumPropertyNames: localPropertyNames.slice(header.localPropertyCount),
    preservedUnparsed: {
      resourceParameterCount: header.resourceParameterCount,
      directValueCount: header.directValueCount,
      randomCount: header.randomCount,
      curveCount: header.curveCount,
      curvePointCount: header.curvePointCount,
      extraRegionOffset: header.extraRegionOffset,
      conditionOffset: header.conditionOffset,
      nameTableOffset: header.nameTableOffset,
      nameTableStart,
      sourceByteLength: bytes.length,
    },
    note: "Switch Toolbox reads XLINK metadata and displays XML, but has no save implementation. Unparsed tables remain in the original bytes.",
  };
}

export function isCourseMapCameraName(fileName) {
  return String(fileName).replace(/\\/g, "/").split("/").at(-1) === "course_mapcamera.bin";
}

export function isTpFileSizeTableName(fileName) {
  const baseName = String(fileName).replace(/\\/g, "/").split("/").at(-1);
  return baseName === "FileSizeList.txt" || baseName === "DecompressedSizeList.txt";
}
