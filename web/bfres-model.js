// Wii U (Cafe) BFRES model reader for the Switch WebBox model viewer.
// Reads FMDL → FSKL/FVTX/FSHP/FMAT names, decodes vertex attributes and
// index buffers, applies rigid bone transforms, and exports Wavefront OBJ.

const textDecoder = new TextDecoder();
const MAX_MODELS = 512;
const MAX_VERTICES = 4_000_000;
const MAX_INDICES = 12_000_000;

class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  ensure(offset, length, label) {
    if (!Number.isSafeInteger(offset) || offset < 0 || length < 0 || offset + length > this.bytes.length) {
      throw new Error(`Invalid BFRES model: ${label} points outside the file.`);
    }
  }

  u8(offset) { this.ensure(offset, 1, "byte"); return this.bytes[offset]; }
  u16(offset) { this.ensure(offset, 2, "u16"); return this.view.getUint16(offset, false); }
  u32(offset) { this.ensure(offset, 4, "u32"); return this.view.getUint32(offset, false); }
  i32(offset) { this.ensure(offset, 4, "i32"); return this.view.getInt32(offset, false); }
  f32(offset) { this.ensure(offset, 4, "f32"); return this.view.getFloat32(offset, false); }

  /** Wii U BFRES offsets are relative to the offset field itself; 0 means null. */
  rel(offset) {
    const value = this.i32(offset);
    return value ? offset + value : 0;
  }

  magic(offset) {
    this.ensure(offset, 4, "signature");
    return textDecoder.decode(this.bytes.subarray(offset, offset + 4));
  }

  string(fieldOffset) {
    const start = this.rel(fieldOffset);
    if (!start) return "";
    this.ensure(start, 1, "string");
    let end = start;
    const limit = Math.min(this.bytes.length, start + 4096);
    while (end < limit && this.bytes[end] !== 0) end += 1;
    return textDecoder.decode(this.bytes.subarray(start, end));
  }

  /** Read a Wii U resource dictionary (patricia tree) and return its named entries. */
  dict(fieldOffset) {
    const start = this.rel(fieldOffset);
    if (!start) return [];
    const count = this.u32(start + 4);
    if (count > 100_000) throw new Error("Invalid BFRES model: a dictionary is too large.");
    const result = [];
    for (let index = 0; index < count; index += 1) {
      const node = start + 24 + index * 16;
      result.push({ name: this.string(node + 8), offset: this.rel(node + 12) });
    }
    return result;
  }
}

function half(bits) {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
  if (exponent === 31) return fraction ? Number.NaN : sign * Infinity;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

const snorm = (value, bits) => Math.max(-1, value / (2 ** (bits - 1) - 1));

/** Decode one GX2 attribute element into up to four numbers. */
export function decodeGx2Attribute(view, offset, format) {
  const type = format & 0xff;
  const kind = format & 0xf00;
  const signed = kind === 0x200 || kind === 0x300;
  const normalized = kind === 0x000 || kind === 0x200;
  const isFloat = kind === 0x800;
  const scalar = (value, bits) => {
    if (!normalized) return value;
    return signed ? snorm(value, bits) : value / (2 ** bits - 1);
  };
  const read8 = (index) => (signed ? view.getInt8(offset + index) : view.getUint8(offset + index));
  const read16 = (index) => (signed ? view.getInt16(offset + index * 2, false) : view.getUint16(offset + index * 2, false));
  const read32 = (index) => (signed ? view.getInt32(offset + index * 4, false) : view.getUint32(offset + index * 4, false));
  switch (type) {
    case 0x00: return [scalar(read8(0), 8)];
    case 0x04: return [scalar(read8(0), 8), scalar(read8(1), 8)];
    case 0x0a: return [0, 1, 2, 3].map((index) => scalar(read8(index), 8));
    case 0x02: return [scalar(read16(0), 16)];
    case 0x03: return [half(view.getUint16(offset, false))];
    case 0x07: return [scalar(read16(0), 16), scalar(read16(1), 16)];
    case 0x08: return isFloat ? [0, 1].map((index) => half(view.getUint16(offset + index * 2, false)))
      : [scalar(read16(0), 16), scalar(read16(1), 16)];
    case 0x0e: return [0, 1, 2, 3].map((index) => scalar(read16(index), 16));
    case 0x0f: return [0, 1, 2, 3].map((index) => half(view.getUint16(offset + index * 2, false)));
    case 0x05: return [isFloat ? view.getFloat32(offset, false) : read32(0)];
    case 0x06: return [view.getFloat32(offset, false)];
    case 0x0b: {
      const packed = view.getUint32(offset, false);
      const component = (shift) => {
        const raw = (packed >> shift) & 0x3ff;
        return signed ? snorm(raw & 0x200 ? raw - 0x400 : raw, 10) : raw / 1023;
      };
      return [component(0), component(10), component(20)];
    }
    case 0x0d: return [0, 1].map((index) => view.getFloat32(offset + index * 4, false));
    case 0x11: return [0, 1, 2].map((index) => view.getFloat32(offset + index * 4, false));
    case 0x13: return [0, 1, 2, 3].map((index) => view.getFloat32(offset + index * 4, false));
    default:
      throw new Error(`Unsupported GX2 vertex attribute format 0x${format.toString(16)}.`);
  }
}

function gx2AttributeByteLength(format) {
  const sizes = new Map([
    [0x00, 1], [0x04, 2], [0x0a, 4], [0x02, 2], [0x03, 2],
    [0x07, 4], [0x08, 4], [0x0e, 8], [0x0f, 8], [0x05, 4],
    [0x06, 4], [0x0b, 4], [0x0d, 8], [0x11, 12], [0x13, 16],
  ]);
  const size = sizes.get(format & 0xff);
  if (!size) throw new Error(`Unsupported GX2 vertex attribute format 0x${format.toString(16)}.`);
  return size;
}

function readBuffer(reader, offset) {
  const size = reader.u32(offset + 4);
  const stride = reader.u16(offset + 12);
  const dataOffset = reader.rel(offset + 20);
  if (dataOffset) reader.ensure(dataOffset, size, "buffer data");
  return { size, stride, dataOffset };
}

function readVertexBuffer(reader, offset) {
  if (reader.magic(offset) !== "FVTX") throw new Error("Invalid BFRES model: missing FVTX vertex buffer.");
  const attributeCount = reader.u8(offset + 4);
  const bufferCount = reader.u8(offset + 5);
  const vertexCount = reader.u32(offset + 8);
  const skinCount = reader.u8(offset + 12);
  if (vertexCount > MAX_VERTICES) throw new Error("A BFRES vertex buffer exceeds the browser vertex limit.");
  const attributeArray = reader.rel(offset + 16);
  const bufferArray = reader.rel(offset + 24);
  const buffers = Array.from({ length: bufferCount }, (_, index) => readBuffer(reader, bufferArray + index * 0x18));
  const attributes = Array.from({ length: attributeCount }, (_, index) => {
    const base = attributeArray + index * 0x0c;
    return {
      name: reader.string(base),
      bufferIndex: reader.u8(base + 4),
      offset: reader.u16(base + 6),
      format: reader.u32(base + 8),
    };
  });
  return { vertexCount, skinCount, buffers, attributes };
}

function readAttribute(reader, vertexBuffer, name, components) {
  const attribute = vertexBuffer.attributes.find((item) => item.name === name);
  if (!attribute) return null;
  const buffer = vertexBuffer.buffers[attribute.bufferIndex];
  if (!buffer?.dataOffset) return null;
  const elementBytes = gx2AttributeByteLength(attribute.format);
  const output = new Float32Array(vertexBuffer.vertexCount * components);
  for (let vertex = 0; vertex < vertexBuffer.vertexCount; vertex += 1) {
    const at = buffer.dataOffset + vertex * buffer.stride + attribute.offset;
    if (at + elementBytes > buffer.dataOffset + buffer.size) throw new Error(`Attribute ${name} reads past its vertex buffer.`);
    const values = decodeGx2Attribute(reader.view, at, attribute.format);
    for (let component = 0; component < components; component += 1) {
      output[vertex * components + component] = values[component] ?? (component === 3 ? 1 : 0);
    }
  }
  return output;
}

function readIndices(reader, meshOffset, vertexCount) {
  const primitiveType = reader.u32(meshOffset);
  const indexFormat = reader.u32(meshOffset + 4);
  const indexCount = reader.u32(meshOffset + 8);
  const subMeshCount = reader.u16(meshOffset + 12);
  const subMeshArray = reader.rel(meshOffset + 16);
  const bufferOffset = reader.rel(meshOffset + 20);
  const firstVertex = reader.u32(meshOffset + 24);
  if (indexCount > MAX_INDICES) throw new Error("A BFRES mesh exceeds the browser index limit.");
  const buffer = readBuffer(reader, bufferOffset);
  if (!buffer.dataOffset) throw new Error("A BFRES mesh has no index buffer data.");
  const size = indexFormat === 1 || indexFormat === 9 ? 4 : 2;
  const littleEndian = indexFormat === 0 || indexFormat === 1;
  if (buffer.size < indexCount * size) throw new Error("A BFRES mesh index buffer is shorter than its declared index count.");
  const count = indexCount;
  const raw = new Uint32Array(count);
  for (let index = 0; index < count; index += 1) {
    const at = buffer.dataOffset + index * size;
    raw[index] = firstVertex + (size === 4
      ? reader.view.getUint32(at, littleEndian)
      : reader.view.getUint16(at, littleEndian));
  }
  let triangles;
  if (primitiveType === 4) triangles = raw.subarray(0, count - (count % 3));
  else if (primitiveType === 6) {
    const strip = [];
    for (let index = 2; index < count; index += 1) {
      const a = raw[index - 2]; const b = raw[index - 1]; const c = raw[index];
      if (a === b || b === c || a === c) continue;
      strip.push(...(index % 2 ? [b, a, c] : [a, b, c]));
    }
    triangles = Uint32Array.from(strip);
  } else {
    throw new Error(`Unsupported GX2 primitive type ${primitiveType}.`);
  }
  for (const value of triangles) {
    if (value >= vertexCount) throw new Error("A BFRES mesh index points past its vertex buffer.");
  }
  const subMeshes = Array.from({ length: subMeshCount }, (_, index) => ({
    offset: reader.u32(subMeshArray + index * 8),
    count: reader.u32(subMeshArray + index * 8 + 4),
  }));
  return { primitiveType, indexFormat, indexCount, triangles, subMeshes };
}

export function multiply(a, b) {
  const out = new Float64Array(16);
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[row * 4 + k] * b[k * 4 + column];
      out[row * 4 + column] = sum;
    }
  }
  return out;
}

export function composeBone(scale, rotation, translation, quaternion) {
  let [x, y, z, w] = rotation;
  if (!quaternion) {
    const [rx, ry, rz] = rotation;
    const cx = Math.cos(rx / 2); const sx = Math.sin(rx / 2);
    const cy = Math.cos(ry / 2); const sy = Math.sin(ry / 2);
    const cz = Math.cos(rz / 2); const sz = Math.sin(rz / 2);
    // Euler XYZ (applied X, then Y, then Z) as used by Cafe skeletons.
    w = cz * cy * cx + sz * sy * sx;
    x = cz * cy * sx - sz * sy * cx;
    y = cz * sy * cx + sz * cy * sx;
    z = sz * cy * cx - cz * sy * sx;
  }
  const [sx2, sy2, sz2] = scale;
  // Row-major matrix for column vectors: p' = M * p.
  return Float64Array.from([
    (1 - 2 * (y * y + z * z)) * sx2, 2 * (x * y - z * w) * sy2, 2 * (x * z + y * w) * sz2, translation[0],
    2 * (x * y + z * w) * sx2, (1 - 2 * (x * x + z * z)) * sy2, 2 * (y * z - x * w) * sz2, translation[1],
    2 * (x * z - y * w) * sx2, 2 * (y * z + x * w) * sy2, (1 - 2 * (x * x + y * y)) * sz2, translation[2],
    0, 0, 0, 1,
  ]);
}

const GX2_WRAP = ["repeat", "mirror", "clamp", "mirror-once", "clamp", "mirror-once", "clamp", "mirror-once"];

/** Read a Cafe FMAT: shader assignment, texture references bound to samplers, and the texture SRT. */
export function readMaterial(reader, offset, version) {
  if (reader.magic(offset) !== "FMAT") throw new Error("missing FMAT header");
  const name = reader.string(offset + 4);
  const samplerCount = reader.u8(offset + 0x10);
  const textureRefCount = reader.u8(offset + 0x11);
  const paramCount = reader.u16(offset + 0x12);
  const shaderAssign = reader.rel(offset + 0x24);
  const textureRefs = reader.rel(offset + 0x28);
  const samplerList = reader.rel(offset + 0x2c);
  const samplerDict = reader.dict(offset + 0x30);
  const paramList = reader.rel(offset + 0x34);
  const paramData = reader.rel(offset + 0x3c);
  const samplerStride = 0x18; // GX2 sampler (12), handle, name offset, index + padding
  const textures = [];
  for (let index = 0; index < textureRefCount; index += 1) {
    const textureName = textureRefs ? reader.string(textureRefs + index * 8) : "";
    let sampler = samplerDict[index]?.name || "";
    let wrapS = "repeat";
    let wrapT = "repeat";
    if (samplerList && index < samplerCount) {
      const word = reader.u32(samplerList + index * samplerStride);
      wrapS = GX2_WRAP[word & 7];
      wrapT = GX2_WRAP[(word >> 3) & 7];
      if (!sampler) sampler = reader.string(samplerList + index * samplerStride + 0x10);
    }
    textures.push({ name: textureName, sampler, wrapS, wrapT });
  }
  const params = {};
  if (paramList && paramData) {
    for (let index = 0; index < paramCount; index += 1) {
      // 3.3+: type, size, data offset, uniform offset, callback, depend indices, name (0x14).
      // Older files: type, padding, data offset, uniform offset, name (0x0c).
      const modern = version >= 0x03030000;
      const base = paramList + index * (modern ? 0x14 : 0x0c);
      const type = reader.u8(base);
      const dataOffset = reader.u16(base + 2);
      const paramName = reader.string(base + (modern ? 0x10 : 0x08));
      if (!paramName) continue;
      const at = paramData + dataOffset;
      if (type === 30 || type === 31 || type === 29) {
        // TexSrt (mode, scale xy, rotate, translate xy); TexSrtEx appends a matrix pointer.
        const floats = type === 29 ? [0, 1, 2, 3, 4].map((k) => reader.f32(at + k * 4)) : [1, 2, 3, 4, 5].map((k) => reader.f32(at + k * 4));
        params[paramName] = { type: "texsrt", mode: type === 29 ? 0 : reader.u32(at), scale: [floats[0], floats[1]], rotate: floats[2], translate: [floats[3], floats[4]] };
      } else if (type >= 12 && type <= 15) {
        params[paramName] = Array.from({ length: type - 11 }, (_, k) => reader.f32(at + k * 4));
      }
    }
  }
  const albedo = textures.find((texture) => texture.sampler === "_a0") || textures.find((texture) => /^_a/.test(texture.sampler)) || null;
  const srt = params.texsrtA0 || params.tex_mtx0 || params.texsrt0 || null;
  return {
    name,
    shaderArchive: shaderAssign ? reader.string(shaderAssign) : "",
    shadingModel: shaderAssign ? reader.string(shaderAssign + 4) : "",
    textures,
    albedo: albedo ? albedo.name : null,
    albedoWrap: albedo ? [albedo.wrapS, albedo.wrapT] : ["repeat", "repeat"],
    texSrt: srt?.type === "texsrt" ? srt : null,
    params,
  };
}

function readSkeleton(reader, offset, version) {
  if (!offset || reader.magic(offset) !== "FSKL") return { bones: [], matrixToBone: [], inverseBinds: [] };
  const flags = reader.u32(offset + 4);
  const boneCount = reader.u16(offset + 8);
  const smoothCount = reader.u16(offset + 10);
  const rigidCount = reader.u16(offset + 12);
  const boneArray = reader.rel(offset + 20);
  const matrixToBoneOffset = reader.rel(offset + 24);
  const quaternion = (flags & 0x3000) === 0; // Cafe FSKL: 0x0000 = quaternion, 0x1000 = Euler XYZ
  if (!boneArray) return { bones: [], matrixToBone: [], inverseBinds: [] };
  // Bone stride: 0x40 (SRT, rotation as 4 floats, user data). Files before
  // 3.4 append a 3x4 inverse model matrix to every bone (0x30 more bytes).
  const stride = version < 0x03040000 ? 0x70 : 0x40;
  const bones = [];
  for (let index = 0; index < boneCount; index += 1) {
    const base = boneArray + index * stride;
    const parentIndex = reader.view.getInt16(base + 6, false);
    const scale = [reader.f32(base + 0x14), reader.f32(base + 0x18), reader.f32(base + 0x1c)];
    const rotation = [reader.f32(base + 0x20), reader.f32(base + 0x24), reader.f32(base + 0x28), reader.f32(base + 0x2c)];
    const translation = [reader.f32(base + 0x30), reader.f32(base + 0x34), reader.f32(base + 0x38)];
    bones.push({ name: reader.string(base), parentIndex, scale, rotation, translation, local: composeBone(scale, rotation, translation, quaternion) });
  }
  for (const bone of bones) {
    let world = bone.local;
    const seen = new Set();
    for (let parent = bone.parentIndex; parent >= 0 && parent < bones.length && !seen.has(parent); parent = bones[parent].parentIndex) {
      seen.add(parent);
      world = multiply(bones[parent].local, world);
    }
    bone.world = world;
  }
  const matrixCount = smoothCount + rigidCount;
  const matrixToBone = matrixToBoneOffset
    ? Array.from({ length: matrixCount }, (_, index) => reader.u16(matrixToBoneOffset + index * 2))
    : [];
  const inverseBinds = bones.map((bone) => invertAffine(bone.world));
  return { bones, matrixToBone, smoothCount, rigidCount, quaternion, inverseBinds };
}

function transformPoint(matrix, x, y, z) {
  return [
    matrix[0] * x + matrix[1] * y + matrix[2] * z + matrix[3],
    matrix[4] * x + matrix[5] * y + matrix[6] * z + matrix[7],
    matrix[8] * x + matrix[9] * y + matrix[10] * z + matrix[11],
  ];
}

function transformNormal(matrix, x, y, z) {
  const nx = matrix[0] * x + matrix[1] * y + matrix[2] * z;
  const ny = matrix[4] * x + matrix[5] * y + matrix[6] * z;
  const nz = matrix[8] * x + matrix[9] * y + matrix[10] * z;
  const length = Math.hypot(nx, ny, nz) || 1;
  return [nx / length, ny / length, nz / length];
}

/** Invert an affine row-major 4x4 matrix. */
export function invertAffine(m) {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!det) return Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const r = [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
  ];
  const t = [m[3], m[7], m[11]];
  return Float64Array.from([
    r[0], r[1], r[2], -(r[0] * t[0] + r[1] * t[1] + r[2] * t[2]),
    r[3], r[4], r[5], -(r[3] * t[0] + r[4] * t[1] + r[5] * t[2]),
    r[6], r[7], r[8], -(r[6] * t[0] + r[7] * t[1] + r[8] * t[2]),
    0, 0, 0, 1,
  ]);
}

/** World matrices for a skeleton given per-bone local matrices (parents resolved by index). */
export function worldMatrices(bones, locals) {
  const worlds = new Array(bones.length);
  const resolve = (index, depth) => {
    if (worlds[index]) return worlds[index];
    const parent = bones[index].parentIndex;
    worlds[index] = parent >= 0 && parent < bones.length && depth < bones.length
      ? multiply(resolve(parent, depth + 1), locals[index])
      : locals[index];
    return worlds[index];
  };
  bones.forEach((_, index) => resolve(index, 0));
  return worlds;
}

/**
 * Pose a shape from its stored vertex data. Rigid (skin count 1) and unskinned vertices
 * are stored in bone space; smooth-skinned vertices are stored in model space and are
 * moved by (posed world × inverse bind world) blended by their weights.
 */
export function poseShape(shape, skeleton, worlds) {
  const { raw } = shape;
  const count = shape.vertexCount;
  const out = shape.positions;
  const outNormals = shape.normals;
  if (!skeleton.bones.length) { out.set(raw.positions); if (outNormals && raw.normals) outNormals.set(raw.normals); return; }
  const inverseBinds = skeleton.inverseBinds;
  const smooth = (bone) => multiply(worlds[bone], inverseBinds[bone]);
  const cache = new Map();
  const matrixFor = (bone, isSmooth) => {
    const key = isSmooth ? bone : -1 - bone;
    if (!cache.has(key)) cache.set(key, isSmooth ? smooth(bone) : worlds[bone]);
    return cache.get(key);
  };
  const skin = raw.skinCount;
  for (let vertex = 0; vertex < count; vertex += 1) {
    const px = raw.positions[vertex * 3]; const py = raw.positions[vertex * 3 + 1]; const pz = raw.positions[vertex * 3 + 2];
    const nx = raw.normals?.[vertex * 3] ?? 0; const ny = raw.normals?.[vertex * 3 + 1] ?? 0; const nz = raw.normals?.[vertex * 3 + 2] ?? 0;
    let influences;
    if (skin === 0) influences = [[shape.shapeBone, 1, false]];
    else if (skin === 1) influences = [[skeleton.matrixToBone[raw.skinIndices[vertex * 4]], 1, false]];
    else {
      influences = [];
      for (let k = 0; k < Math.min(skin, 4); k += 1) {
        const weight = raw.skinWeights ? raw.skinWeights[vertex * 4 + k] : (k === 0 ? 1 : 0);
        if (weight > 0) influences.push([skeleton.matrixToBone[raw.skinIndices[vertex * 4 + k]], weight, true]);
      }
    }
    let x = 0; let y = 0; let z = 0; let mx = 0; let my = 0; let mz = 0; let total = 0;
    for (const [bone, weight, isSmooth] of influences) {
      if (bone === undefined || !worlds[bone]) continue;
      const m = matrixFor(bone, isSmooth);
      const p = transformPoint(m, px, py, pz);
      x += p[0] * weight; y += p[1] * weight; z += p[2] * weight;
      mx += (m[0] * nx + m[1] * ny + m[2] * nz) * weight;
      my += (m[4] * nx + m[5] * ny + m[6] * nz) * weight;
      mz += (m[8] * nx + m[9] * ny + m[10] * nz) * weight;
      total += weight;
    }
    if (!total) { x = px; y = py; z = pz; mx = nx; my = ny; mz = nz; total = 1; }
    out[vertex * 3] = x / total; out[vertex * 3 + 1] = y / total; out[vertex * 3 + 2] = z / total;
    if (outNormals) {
      const length = Math.hypot(mx, my, mz) || 1;
      outNormals[vertex * 3] = mx / length; outNormals[vertex * 3 + 1] = my / length; outNormals[vertex * 3 + 2] = mz / length;
    }
  }
}

function skinningLabel(skinCount) {
  return skinCount === 0 ? "shape bone" : skinCount === 1 ? "rigid matrix" : `smooth skin (${skinCount} weights)`;
}

function computeBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[index + axis];
      if (!Number.isFinite(value)) continue;
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  return { min, max };
}

/** Parse every FMDL model in a Wii U BFRES file into renderable shapes. */
export function readBfresModels(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const reader = new Reader(bytes);
  if (reader.magic(0) !== "FRES") throw new Error("This file does not have a BFRES FRES header.");
  if (reader.u16(8) !== 0xfeff) throw new Error("Only big-endian Wii U BFRES models are supported by this viewer.");
  const version = reader.u32(4);
  const majorVersion = version >>> 24;
  if (majorVersion !== 2 && majorVersion !== 3) {
    throw new Error(`Wii U BFRES model versions 2.x and 3.x are supported; version ${majorVersion}.x is not.`);
  }
  const modelGroup = reader.rel(0x20);
  if (!modelGroup) return { version, models: [], warnings: [] };
  const modelCount = reader.u32(modelGroup + 4);
  if (modelCount > MAX_MODELS) throw new Error("This BFRES lists too many models.");
  const warnings = [];
  const models = [];
  for (let modelIndex = 0; modelIndex < modelCount; modelIndex += 1) {
    const node = modelGroup + 24 + modelIndex * 16;
    const name = reader.string(node + 8);
    const offset = reader.rel(node + 12);
    if (reader.magic(offset) !== "FMDL") {
      warnings.push(`Model ${name} has no FMDL header and was skipped.`);
      continue;
    }
    const skeleton = readSkeleton(reader, reader.rel(offset + 12), version);
    const vertexArray = reader.rel(offset + 16);
    const vertexBufferCount = reader.u16(offset + 32);
    const materialEntries = reader.dict(offset + 24);
    const materials = materialEntries.map((entry) => entry.name);
    const materialData = materialEntries.map((entry) => {
      try {
        return readMaterial(reader, entry.offset, version);
      } catch (error) {
        warnings.push(`Material ${entry.name} in ${name} could not be decoded: ${error.message || String(error)}`);
        return { name: entry.name, textures: [], albedo: null, albedoWrap: ["repeat", "repeat"], texSrt: null, params: {} };
      }
    });
    const shapeEntries = reader.dict(offset + 20);
    const vertexBuffers = Array.from({ length: vertexBufferCount }, (_, index) => readVertexBuffer(reader, vertexArray + index * 0x20));
    const shapes = [];
    for (const entry of shapeEntries) {
      try {
        const shapeOffset = entry.offset;
        if (reader.magic(shapeOffset) !== "FSHP") throw new Error("missing FSHP header");
        const materialIndex = reader.u16(shapeOffset + 14);
        const boneIndex = reader.u16(shapeOffset + 16);
        const vertexBufferIndex = reader.u16(shapeOffset + 18);
        // The LOD count byte moved: 3.x stores it at +0x17, 2.x at +0x1b.
        const meshCount = reader.u8(shapeOffset + (version < 0x03000000 ? 0x1b : 0x17));
        const vertexBuffer = vertexBuffers[vertexBufferIndex];
        if (!vertexBuffer) throw new Error(`vertex buffer ${vertexBufferIndex} is missing`);
        const positions = readAttribute(reader, vertexBuffer, "_p0", 3);
        if (!positions) throw new Error("no _p0 position attribute");
        const normals = readAttribute(reader, vertexBuffer, "_n0", 3);
        const uvs = readAttribute(reader, vertexBuffer, "_u0", 2);
        const raw = {
          positions: positions.slice(),
          normals: normals ? normals.slice() : null,
          skinCount: vertexBuffer.skinCount,
          skinIndices: vertexBuffer.skinCount ? readAttribute(reader, vertexBuffer, "_i0", 4) : null,
          skinWeights: vertexBuffer.skinCount > 1 ? readAttribute(reader, vertexBuffer, "_w0", 4) : null,
        };
        if (vertexBuffer.skinCount && !raw.skinIndices) throw new Error("skinned vertices have no _i0 bone indices");
        const skinning = skeleton.bones.length ? skinningLabel(vertexBuffer.skinCount) : "none";
        // FSHP: name, flags, index, material, bone, vertex buffer, counts, radius/bounding
        // fields, then (in both 2.x and 3.x) the FVTX offset at +0x20 and LOD mesh array at +0x24.
        const meshArray = reader.rel(shapeOffset + 0x24);
        if (!meshArray || !meshCount) throw new Error("no mesh (LOD) data");
        const mesh = readIndices(reader, meshArray, vertexBuffer.vertexCount);
        shapes.push({
          name: entry.name,
          material: materials[materialIndex] || `material_${materialIndex}`,
          materialIndex,
          boneName: skeleton.bones[boneIndex]?.name,
          shapeBone: boneIndex,
          raw,
          skinCount: vertexBuffer.skinCount,
          skinning,
          lodCount: meshCount,
          vertexCount: vertexBuffer.vertexCount,
          attributes: vertexBuffer.attributes.map(({ name: attributeName, format }) => ({ name: attributeName, format: `0x${format.toString(16)}` })),
          positions,
          normals,
          uvs,
          indices: mesh.triangles,
          triangleCount: mesh.triangles.length / 3,
        });
      } catch (error) {
        warnings.push(`Shape ${entry.name} in ${name} could not be decoded: ${error.message || String(error)}`);
      }
    }
    for (const shape of shapes) poseShape(shape, skeleton, skeleton.bones.map((bone) => bone.world));
    const allPositions = shapes.length
      ? Float32Array.from(shapes.flatMap((shape) => Array.from(shape.positions)))
      : new Float32Array();
    models.push({
      name,
      boneCount: skeleton.bones.length,
      bones: skeleton.bones.map((bone) => ({ name: bone.name, parentIndex: bone.parentIndex })),
      materials,
      materialData,
      skeleton,
      shapes,
      bounds: computeBounds(allPositions),
    });
  }
  return { version: `${bytes[4]}.${bytes[5]}.${bytes[6]}.${bytes[7]}`, models, warnings };
}

/** Export decoded shapes as Wavefront OBJ text (positions, UVs, normals, one group per shape). */
export function bfresModelsToObj(parsed, { modelName } = {}) {
  const lines = ["# Exported by Switch WebBox (WoollyTools) from a Wii U BFRES model"];
  let base = 0;
  for (const model of parsed.models) {
    if (modelName && model.name !== modelName) continue;
    for (const shape of model.shapes) {
      lines.push(`o ${model.name}/${shape.name}`, `usemtl ${shape.material}`);
      const count = shape.positions.length / 3;
      for (let index = 0; index < count; index += 1) {
        lines.push(`v ${shape.positions[index * 3].toFixed(6)} ${shape.positions[index * 3 + 1].toFixed(6)} ${shape.positions[index * 3 + 2].toFixed(6)}`);
      }
      if (shape.uvs) {
        for (let index = 0; index < count; index += 1) lines.push(`vt ${shape.uvs[index * 2].toFixed(6)} ${(1 - shape.uvs[index * 2 + 1]).toFixed(6)}`);
      }
      if (shape.normals) {
        for (let index = 0; index < count; index += 1) lines.push(`vn ${shape.normals[index * 3].toFixed(6)} ${shape.normals[index * 3 + 1].toFixed(6)} ${shape.normals[index * 3 + 2].toFixed(6)}`);
      }
      const ref = (index) => {
        const value = base + index + 1;
        if (shape.uvs && shape.normals) return `${value}/${value}/${value}`;
        if (shape.uvs) return `${value}/${value}`;
        if (shape.normals) return `${value}//${value}`;
        return String(value);
      };
      for (let index = 0; index < shape.indices.length; index += 3) {
        lines.push(`f ${ref(shape.indices[index])} ${ref(shape.indices[index + 1])} ${ref(shape.indices[index + 2])}`);
      }
      base += count;
    }
  }
  return `${lines.join("\n")}\n`;
}
