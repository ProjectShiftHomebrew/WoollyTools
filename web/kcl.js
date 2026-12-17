// KCL v2 collision (signature 0x02020000; Mario Kart 8 / Splatoon generation).
// Switch Toolbox opens these through Syroot.NintenTools.MarioKart8 (KCLFile);
// this is a browser port of that layout: header, model octree, per-model
// position/normal/prism arrays and polygon octrees. Wii U files are
// big-endian, Switch files little-endian.

const SIGNATURE = 0x02020000;
const HEADER_SIZE = 0x38;
const MODEL_HEADER_SIZE = 0x3c;
const PRISM_SIZE = 0x14;
const FLAG_MASK = 0xc0000000;
const FLAG_VALUES = 0x80000000;
const FLAG_NO_DATA = 0xc0000000;
const MAX_PRISMS_PER_MODEL = 0xfffe; // u16 indices, 0xFFFF terminates a list

export function isKcl(bytes) {
  if (bytes.length < HEADER_SIZE) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0, false) === SIGNATURE || view.getUint32(0, true) === SIGNATURE;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a) => { const length = Math.hypot(...a); return length ? scale(a, 1 / length) : [0, 0, 0]; };

function makeReader(bytes, little) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ensure = (offset, length, label) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + length > bytes.length) {
      throw new Error(`Invalid KCL: ${label} points outside the file.`);
    }
  };
  return {
    ensure,
    u16: (o) => { ensure(o, 2, "u16"); return view.getUint16(o, little); },
    u32: (o) => { ensure(o, 4, "u32"); return view.getUint32(o, little); },
    f32: (o) => { ensure(o, 4, "f32"); return view.getFloat32(o, little); },
    vec: (o) => { ensure(o, 12, "vector"); return [0, 4, 8].map((k) => view.getFloat32(o + k, little)); },
    uvec: (o) => { ensure(o, 12, "vector"); return [0, 4, 8].map((k) => view.getUint32(o + k, little)); },
  };
}

function readPolygonOctree(r, groupStart, keyCount, prismCount, stats, depth = 0) {
  if (depth > 24) throw new Error("Invalid KCL: the polygon octree is too deep.");
  for (let index = 0; index < keyCount; index += 1) {
    const key = r.u32(groupStart + index * 4);
    const flags = (key & FLAG_MASK) >>> 0;
    const offset = groupStart + (key & ~FLAG_MASK);
    if (flags === FLAG_NO_DATA) { stats.empty += 1; continue; }
    if (flags === FLAG_VALUES) {
      stats.leaves += 1;
      let cursor = offset + 2;
      let count = 0;
      for (;;) {
        const prism = r.u16(cursor);
        if (prism === 0xffff) break;
        if (prism >= prismCount) throw new Error(`Invalid KCL: an octree leaf references prism ${prism} of ${prismCount}.`);
        count += 1;
        cursor += 2;
        if (count > prismCount) throw new Error("Invalid KCL: an octree leaf list is not terminated.");
      }
      stats.references += count;
      stats.maxLeaf = Math.max(stats.maxLeaf, count);
      continue;
    }
    stats.branches += 1;
    readPolygonOctree(r, offset, 8, prismCount, stats, depth + 1);
  }
}

function readModelOctree(r, groupStart, modelCount, stats, depth = 0) {
  if (depth > 24) throw new Error("Invalid KCL: the model octree is too deep.");
  for (let index = 0; index < 8; index += 1) {
    const key = r.u32(groupStart + index * 4);
    const flags = (key & FLAG_MASK) >>> 0;
    if (flags === FLAG_NO_DATA) { stats.empty += 1; continue; }
    if (flags & FLAG_VALUES) {
      const model = key & ~FLAG_MASK;
      if (model >= modelCount) throw new Error(`Invalid KCL: the model octree references model ${model} of ${modelCount}.`);
      stats.leaves += 1;
      continue;
    }
    stats.branches += 1;
    readModelOctree(r, groupStart + key, modelCount, stats, depth + 1);
  }
}

/** Parse a KCL v2 file. */
export function readKcl(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!isKcl(bytes)) throw new Error("This is not a KCL v2 (0x02020000) collision file.");
  const little = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false) !== SIGNATURE;
  const r = makeReader(bytes, little);
  const header = {
    byteOrder: little ? "little-endian" : "big-endian",
    octreeOffset: r.u32(4),
    modelArrayOffset: r.u32(8),
    modelCount: r.u32(12),
    min: r.vec(0x10),
    max: r.vec(0x1c),
    coordinateShift: r.uvec(0x28),
    unknown: r.u32(0x34),
  };
  if (header.modelCount > 0x10000) throw new Error("Invalid KCL: too many models.");
  const warnings = [];
  const modelOctree = { leaves: 0, branches: 0, empty: 0 };
  try { readModelOctree(r, header.octreeOffset, header.modelCount, modelOctree); }
  catch (error) { warnings.push(`Model octree: ${error.message}`); }
  const models = [];
  for (let index = 0; index < header.modelCount; index += 1) {
    const base = r.u32(header.modelArrayOffset + index * 4);
    r.ensure(base, MODEL_HEADER_SIZE, `model ${index}`);
    const model = {
      offset: base,
      positionOffset: r.u32(base),
      normalOffset: r.u32(base + 4),
      prismOffset: r.u32(base + 8),
      octreeOffset: r.u32(base + 12),
      prismThickness: r.f32(base + 16),
      min: r.vec(base + 20),
      coordinateMask: r.uvec(base + 32),
      coordinateShift: r.uvec(base + 44),
      sphereRadius: r.f32(base + 56),
    };
    const positionCount = (model.normalOffset - model.positionOffset) / 12;
    const normalCount = (model.prismOffset - model.normalOffset) / 12;
    const prismCount = (model.octreeOffset - model.prismOffset) / PRISM_SIZE;
    if (![positionCount, normalCount, prismCount].every((count) => Number.isInteger(count) && count >= 0)) {
      throw new Error(`Invalid KCL: model ${index} has misaligned arrays.`);
    }
    model.positions = Array.from({ length: positionCount }, (_, k) => r.vec(base + model.positionOffset + k * 12));
    model.normals = Array.from({ length: normalCount }, (_, k) => r.vec(base + model.normalOffset + k * 12));
    model.prisms = Array.from({ length: prismCount }, (_, k) => {
      const at = base + model.prismOffset + k * PRISM_SIZE;
      const prism = {
        fileOffset: at,
        length: r.f32(at),
        position: r.u16(at + 4),
        direction: r.u16(at + 6),
        normalA: r.u16(at + 8),
        normalB: r.u16(at + 10),
        normalC: r.u16(at + 12),
        flags: r.u16(at + 14),
        globalIndex: r.u32(at + 16),
      };
      if (prism.position >= positionCount || [prism.direction, prism.normalA, prism.normalB, prism.normalC].some((n) => n >= normalCount)) {
        throw new Error(`Invalid KCL: prism ${k} of model ${index} has an out-of-range index.`);
      }
      return prism;
    });
    const [shift] = model.coordinateShift;
    const rootCounts = model.coordinateMask.map((mask) => ((~mask >>> 0) >>> shift) + 1);
    model.rootCount = rootCounts[0] * rootCounts[1] * rootCounts[2];
    model.octree = { leaves: 0, branches: 0, empty: 0, references: 0, maxLeaf: 0 };
    try {
      if (model.rootCount > 1 << 20) throw new Error("the root grid is implausibly large");
      readPolygonOctree(r, base + model.octreeOffset, model.rootCount, prismCount, model.octree);
    } catch (error) {
      warnings.push(`Model ${index} octree: ${error.message}`);
    }
    models.push(model);
  }
  return { header, models, modelOctree, little, warnings };
}

/** Rebuild a prism's three corners (Wii KCL prism formula). */
export function prismVertices(model, prism) {
  const position = model.positions[prism.position];
  const face = model.normals[prism.direction];
  const crossA = cross(model.normals[prism.normalA], face);
  const crossB = cross(model.normals[prism.normalB], face);
  const normalC = model.normals[prism.normalC];
  const v2 = add(position, scale(crossB, prism.length / dot(crossB, normalC)));
  const v3 = add(position, scale(crossA, prism.length / dot(crossA, normalC)));
  return [position, v2, v3];
}

/** All triangles in global-index order, duplicates from overlapping models removed. */
export function kclTriangles(parsed) {
  const byGlobal = new Map();
  const loose = [];
  for (const model of parsed.models) {
    for (const prism of model.prisms) {
      const triangle = { vertices: prismVertices(model, prism), flags: prism.flags, globalIndex: prism.globalIndex, normal: model.normals[prism.direction] };
      if (!triangle.vertices.flat().every(Number.isFinite)) continue;
      if (byGlobal.has(prism.globalIndex)) continue;
      if (parsed.models.length > 1) byGlobal.set(prism.globalIndex, triangle);
      else loose.push(triangle);
    }
  }
  return parsed.models.length > 1 ? [...byGlobal.values()].sort((a, b) => a.globalIndex - b.globalIndex) : loose;
}

export const flagName = (flags) => `Flag_0x${flags.toString(16).padStart(4, "0")}`;

/** One viewer shape per collision flag value. */
export function kclToViewerModel(parsed) {
  const groups = new Map();
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const triangle of kclTriangles(parsed)) {
    if (!groups.has(triangle.flags)) groups.set(triangle.flags, []);
    groups.get(triangle.flags).push(triangle);
    for (const vertex of triangle.vertices) for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], vertex[axis]);
      max[axis] = Math.max(max[axis], vertex[axis]);
    }
  }
  const shapes = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([flags, triangles]) => {
    const positions = new Float32Array(triangles.length * 9);
    const normals = new Float32Array(triangles.length * 9);
    triangles.forEach((triangle, index) => {
      triangle.vertices.forEach((vertex, corner) => {
        positions.set(vertex, index * 9 + corner * 3);
        normals.set(triangle.normal, index * 9 + corner * 3);
      });
    });
    return {
      name: flagName(flags), flags, positions, normals, indices: Uint32Array.from({ length: triangles.length * 3 }, (_, k) => k),
      triangleCount: triangles.length, vertexCount: triangles.length * 3, materialIndex: -1,
    };
  });
  return { name: "KCL", shapes, bounds: { min, max } };
}

/** Wavefront OBJ with one group per collision flag (the group names round-trip through objToKclTriangles). */
export function kclToObj(parsed) {
  const lines = ["# KCL collision exported by WoollyTools Switch WebBox", "# Group names carry the 16-bit collision flags."];
  let vertex = 1;
  for (const shape of kclToViewerModel(parsed).shapes) {
    lines.push(`g ${shape.name}`);
    for (let k = 0; k < shape.positions.length; k += 3) {
      lines.push(`v ${shape.positions[k]} ${shape.positions[k + 1]} ${shape.positions[k + 2]}`);
    }
    for (let k = 0; k < shape.triangleCount; k += 1, vertex += 3) lines.push(`f ${vertex} ${vertex + 1} ${vertex + 2}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Parse OBJ triangles. Groups/objects/materials named like Flag_0x1234, 0x1234 or 1234 set the collision flags. */
export function objToKclTriangles(text, defaultFlags = 0) {
  if (!Number.isInteger(defaultFlags) || defaultFlags < 0 || defaultFlags > 0xffff) {
    throw new Error("Default collision flags must be 0–0xFFFF.");
  }
  const positions = [];
  const triangles = [];
  let flags = defaultFlags;
  const parseFlags = (name) => {
    const match = String(name).trim().match(/(?:^|_)(0x[0-9a-f]+|\d+)$/i);
    if (!match) return defaultFlags;
    const value = Number(match[1]);
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) throw new Error(`Collision flag ${match[1]} is outside 0–0xFFFF.`);
    return value;
  };
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [keyword, ...rest] = line.split(/\s+/);
    if (keyword === "v") {
      const vertex = rest.slice(0, 3).map(Number);
      if (vertex.length < 3 || !vertex.every(Number.isFinite)) throw new Error(`Invalid OBJ vertex: ${line}`);
      positions.push(vertex);
    } else if (keyword === "g" || keyword === "o" || keyword === "usemtl") {
      flags = parseFlags(rest.join(" "));
    } else if (keyword === "f") {
      const indices = rest.map((item) => {
        const vertexIndex = item.split("/")[0];
        if (!/^[+-]?\d+$/.test(vertexIndex)) throw new Error(`Invalid OBJ face: ${line}`);
        const value = Number(vertexIndex);
        const index = value < 0 ? positions.length + value : value - 1;
        if (!Number.isInteger(index) || index < 0 || index >= positions.length) throw new Error(`Invalid OBJ face: ${line}`);
        return index;
      });
      for (let k = 1; k + 1 < indices.length; k += 1) {
        triangles.push({ vertices: [positions[indices[0]], positions[indices[k]], positions[indices[k + 1]]], flags });
      }
    }
  }
  if (!triangles.length) throw new Error("The OBJ file has no faces.");
  return triangles;
}

/** Copy of the KCL with collision flags remapped ({ oldFlags: newFlags }); geometry and octrees are untouched. */
export function remapKclFlags(input, parsed, mapping) {
  const output = (input instanceof Uint8Array ? input : new Uint8Array(input)).slice();
  const view = new DataView(output.buffer);
  let changed = 0;
  for (const model of parsed.models) for (const prism of model.prisms) {
    const next = mapping[prism.flags];
    if (next === undefined || next === prism.flags) continue;
    if (!Number.isInteger(next) || next < 0 || next > 0xffff) throw new Error(`Collision flag ${next} is outside 0–0xFFFF.`);
    view.setUint16(prism.fileOffset + 14, next, parsed.little);
    changed += 1;
  }
  return { bytes: output, changed };
}

// ---- Builder ----

/** Triangle / axis-aligned box overlap (separating axis test, Akenine-Möller). `size` is a number or [x, y, z]. */
export function triangleIntersectsBox(vertices, boxMin, size) {
  const half = (Array.isArray(size) ? size : [size, size, size]).map((value) => value / 2);
  const center = boxMin.map((value, axis) => value + half[axis]);
  const v = vertices.map((vertex) => sub(vertex, center));
  const edges = [sub(v[1], v[0]), sub(v[2], v[1]), sub(v[0], v[2])];
  const epsilon = Math.max(...half) * 1e-6;
  for (let axis = 0; axis < 3; axis += 1) {
    const values = v.map((vertex) => vertex[axis]);
    if (Math.min(...values) > half[axis] + epsilon || Math.max(...values) < -half[axis] - epsilon) return false;
  }
  const extent = (axisVector) => half[0] * Math.abs(axisVector[0]) + half[1] * Math.abs(axisVector[1]) + half[2] * Math.abs(axisVector[2]);
  for (const edge of edges) for (let axis = 0; axis < 3; axis += 1) {
    const unit = [0, 0, 0];
    unit[axis] = 1;
    const test = cross(unit, edge);
    const projections = v.map((vertex) => dot(vertex, test));
    const radius = extent(test);
    const slack = epsilon * Math.hypot(...test);
    if (Math.min(...projections) > radius + slack || Math.max(...projections) < -radius - slack) return false;
  }
  const normal = cross(edges[0], edges[1]);
  return Math.abs(dot(normal, v[0])) <= extent(normal) + epsilon * Math.hypot(...normal);
}

/** Prisms the game would test at a point: walks the model octree and the model's polygon octree. */
export function queryKclPoint(input, parsed, point) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const r = makeReader(bytes, parsed.little);
  const { header } = parsed;
  const relative = point.map((value, axis) => value - header.min[axis]);
  let widths = header.coordinateShift.map((shift) => 2 ** shift);
  if (relative.some((value, axis) => value < 0 || value >= 2 * widths[axis])) return null;
  let group = header.octreeOffset;
  let origin = [0, 0, 0];
  let modelIndex = -1;
  for (let depth = 0; depth < 24; depth += 1) {
    const bits = relative.map((value, axis) => (value - origin[axis] >= widths[axis] ? 1 : 0));
    const key = r.u32(group + (bits[0] | (bits[1] << 1) | (bits[2] << 2)) * 4);
    const flags = (key & FLAG_MASK) >>> 0;
    if (flags === FLAG_NO_DATA) return null;
    if (flags & FLAG_VALUES) { modelIndex = key & ~FLAG_MASK; break; }
    origin = origin.map((value, axis) => value + bits[axis] * widths[axis]);
    widths = widths.map((width) => width / 2);
    group += key;
  }
  const model = parsed.models[modelIndex];
  if (!model) return null;
  const local = point.map((value, axis) => Math.floor(value - model.min[axis]));
  if (local.some((value, axis) => value < 0 || ((value >>> 0) & model.coordinateMask[axis]) !== 0)) return { model: modelIndex, prisms: [] };
  let [shift, yShift, zShift] = model.coordinateShift;
  let node = model.offset + model.octreeOffset;
  let key = r.u32(node + (((local[2] >> shift) << zShift) | ((local[1] >> shift) << yShift) | (local[0] >> shift)) * 4);
  while ((key & FLAG_VALUES) === 0) {
    node += key;
    shift -= 1;
    key = r.u32(node + ((((local[2] >> shift) & 1) << 2) | (((local[1] >> shift) & 1) << 1) | ((local[0] >> shift) & 1)) * 4);
  }
  if (((key & FLAG_MASK) >>> 0) === FLAG_NO_DATA) return { model: modelIndex, prisms: [] };
  const prisms = [];
  for (let cursor = node + (key & ~FLAG_MASK) + 2; ; cursor += 2) {
    const prism = r.u16(cursor);
    if (prism === 0xffff) break;
    prisms.push(prism);
  }
  return { model: modelIndex, prisms };
}

const ceilLog2 = (value) => (value <= 1 ? 0 : Math.ceil(Math.log2(value)));

function prismFromTriangle([v1, v2, v3]) {
  const direction = normalize(cross(sub(v2, v1), sub(v3, v1)));
  const normalA = normalize(cross(direction, sub(v3, v1)));
  const normalB = normalize(cross(sub(v2, v1), direction));
  const normalC = normalize(cross(direction, sub(v2, v3)));
  return { position: v1, direction, normalA, normalB, normalC, length: dot(sub(v2, v1), normalC) };
}

class Writer {
  constructor(little) { this.little = little; this.bytes = new Uint8Array(0x10000); this.length = 0; }
  reserve(size) {
    if (size <= this.bytes.length) return;
    let next = this.bytes.length;
    while (next < size) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.bytes.subarray(0, this.length));
    this.bytes = grown;
  }
  view() { return new DataView(this.bytes.buffer); }
  at(size) { this.reserve(this.length + size); const offset = this.length; this.length += size; return offset; }
  u16(value) { const offset = this.at(2); this.view().setUint16(offset, value, this.little); }
  u32(value) { const offset = this.at(4); this.view().setUint32(offset, value >>> 0, this.little); }
  f32(value) { const offset = this.at(4); this.view().setFloat32(offset, value, this.little); }
  vec(values) { for (const value of values) this.f32(value); }
  align(alignment) { while (this.length % alignment) this.at(1); }
  patch32(offset, value) { this.view().setUint32(offset, value >>> 0, this.little); }
  result() { return this.bytes.slice(0, this.length); }
}

function buildPolygonOctree(triangles, indices, boxMin, width, options, depth) {
  const inside = indices.filter((index) => triangleIntersectsBox(triangles[index].vertices, boxMin, width));
  if (inside.length <= options.maxTrianglesInCube || width <= options.minCubeSize || depth >= 12) {
    return { leaf: inside };
  }
  const half = width / 2;
  const children = [];
  for (let child = 0; child < 8; child += 1) {
    const childMin = [boxMin[0] + (child & 1 ? half : 0), boxMin[1] + (child & 2 ? half : 0), boxMin[2] + (child & 4 ? half : 0)];
    children.push(buildPolygonOctree(triangles, inside, childMin, half, options, depth + 1));
  }
  return { children };
}

function writeModel(w, triangles, globalIndices, options) {
  const base = w.length;
  const min = [0, 1, 2].map((axis) => Math.floor(Math.min(...triangles.flatMap((t) => t.vertices.map((v) => v[axis])))) - 1);
  const max = [0, 1, 2].map((axis) => Math.ceil(Math.max(...triangles.flatMap((t) => t.vertices.map((v) => v[axis])))) + 1);
  const exponents = max.map((value, axis) => ceilLog2(value - min[axis]));
  let cubePower = Math.max(ceilLog2(options.minCubeSize), Math.min(ceilLog2(options.maxCubeSize), Math.min(...exponents)));
  const rootTotal = (power) => exponents.reduce((total, exponent) => total * 2 ** Math.max(0, exponent - power), 1);
  while (rootTotal(cubePower) > options.maxRootCubes) cubePower += 1;
  const axisExponents = exponents.map((exponent) => Math.max(exponent, cubePower));
  const counts = axisExponents.map((exponent) => 2 ** (exponent - cubePower));
  const coordinateShift = [cubePower, axisExponents[0] - cubePower, axisExponents[0] - cubePower + axisExponents[1] - cubePower];
  const coordinateMask = axisExponents.map((exponent) => (exponent >= 32 ? 0 : (0xffffffff << exponent) >>> 0));

  const positions = [];
  const positionIndex = new Map();
  const normals = [];
  const normalIndex = new Map();
  const intern = (list, map, vector) => {
    const f = vector.map((value) => Math.fround(value));
    const key = f.join(",");
    if (!map.has(key)) { map.set(key, list.length); list.push(f); }
    return map.get(key);
  };
  const prisms = triangles.map((triangle, index) => {
    const prism = prismFromTriangle(triangle.vertices);
    return {
      length: prism.length,
      position: intern(positions, positionIndex, prism.position),
      direction: intern(normals, normalIndex, prism.direction),
      normalA: intern(normals, normalIndex, prism.normalA),
      normalB: intern(normals, normalIndex, prism.normalB),
      normalC: intern(normals, normalIndex, prism.normalC),
      flags: triangle.flags,
      globalIndex: globalIndices[index],
    };
  });
  if (positions.length > 0xffff || normals.length > 0xffff) throw new Error("A KCL model needs more than 65535 positions or normals.");

  const header = w.at(MODEL_HEADER_SIZE);
  const positionOffset = w.length - base;
  positions.forEach((vector) => w.vec(vector));
  const normalOffset = w.length - base;
  normals.forEach((vector) => w.vec(vector));
  const prismOffset = w.length - base;
  for (const prism of prisms) {
    w.f32(prism.length);
    [prism.position, prism.direction, prism.normalA, prism.normalB, prism.normalC, prism.flags].forEach((value) => w.u16(value));
    w.u32(prism.globalIndex);
  }
  const octreeOffset = w.length - base;

  // Root cubes ordered x fastest, then y, then z (index = z<<zShift | y<<yShift | x).
  const all = triangles.map((_, index) => index);
  const roots = [];
  for (let z = 0; z < counts[2]; z += 1) for (let y = 0; y < counts[1]; y += 1) for (let x = 0; x < counts[0]; x += 1) {
    const width = 2 ** cubePower;
    roots.push(buildPolygonOctree(triangles, all, [min[0] + x * width, min[1] + y * width, min[2] + z * width], width, options, 0));
  }
  // Breadth-first groups, then shared leaf lists.
  const groups = [{ nodes: roots }];
  for (let k = 0; k < groups.length; k += 1) {
    for (const node of groups[k].nodes) if (node.children) { node.group = groups.length; groups.push({ nodes: node.children }); }
  }
  let cursor = w.length;
  for (const group of groups) { group.start = cursor; cursor += group.nodes.length * 4; }
  const lists = new Map();
  let listCursor = cursor + 2; // leaf keys point two bytes before their list
  const listOrder = [];
  for (const group of groups) for (const node of group.nodes) {
    if (!node.leaf) continue;
    const key = node.leaf.join(",");
    if (!lists.has(key)) { lists.set(key, listCursor); listOrder.push(node.leaf); listCursor += (node.leaf.length + 1) * 2; }
    node.listStart = lists.get(key);
  }
  for (const group of groups) for (const node of group.nodes) {
    w.u32(node.children ? groups[node.group].start - group.start : (FLAG_VALUES | (node.listStart - 2 - group.start)) >>> 0);
  }
  w.u16(0);
  for (const list of listOrder) { list.forEach((index) => w.u16(index)); w.u16(0xffff); }
  w.align(4);

  const view = w.view();
  const fields = [positionOffset, normalOffset, prismOffset, octreeOffset];
  fields.forEach((value, k) => view.setUint32(header + k * 4, value, w.little));
  view.setFloat32(header + 16, options.prismThickness, w.little);
  min.forEach((value, k) => view.setFloat32(header + 20 + k * 4, value, w.little));
  coordinateMask.forEach((value, k) => view.setUint32(header + 32 + k * 4, value, w.little));
  coordinateShift.forEach((value, k) => view.setUint32(header + 44 + k * 4, value, w.little));
  view.setFloat32(header + 56, options.sphereRadius, w.little);
  return base;
}

/**
 * Build a KCL v2 file from triangles [{ vertices: [[x,y,z] x3], flags }].
 * Options default to typical MK8/Splatoon values; pass the source file's
 * readKcl() result as `template` to keep its byte order, thickness and radius.
 */
export function writeKcl(input, options = {}) {
  if (!Array.isArray(input)) throw new TypeError("KCL input must be an array of triangles.");
  const template = options.template;
  const settings = {
    littleEndian: options.littleEndian ?? template?.little ?? false,
    prismThickness: options.prismThickness ?? template?.models[0]?.prismThickness ?? 30,
    sphereRadius: options.sphereRadius ?? template?.models[0]?.sphereRadius ?? 25,
    maxTrianglesInCube: options.maxTrianglesInCube ?? 32,
    minCubeSize: options.minCubeSize ?? 32,
    maxCubeSize: options.maxCubeSize ?? 0x10000,
    maxRootCubes: options.maxRootCubes ?? 4096,
    unknown: options.unknown ?? template?.header.unknown ?? 0,
    maxPrismsPerModel: Math.min(options.maxPrismsPerModel ?? MAX_PRISMS_PER_MODEL, MAX_PRISMS_PER_MODEL),
  };
  for (const triangle of input) {
    if (!Array.isArray(triangle?.vertices) || triangle.vertices.length !== 3 ||
        triangle.vertices.some((vertex) => !Array.isArray(vertex) || vertex.length !== 3 || !vertex.every(Number.isFinite))) {
      throw new Error("Every KCL triangle must contain three finite 3D vertices.");
    }
    if (!Number.isInteger(triangle.flags) || triangle.flags < 0 || triangle.flags > 0xffff) {
      throw new Error("Collision flags must be 0–0xFFFF.");
    }
  }
  const triangles = input.filter((triangle) => {
    const [a, b, c] = triangle.vertices;
    return Math.hypot(...cross(sub(b, a), sub(c, a))) > 1e-9; // degenerate faces have no prism normal
  });
  if (!triangles.length) throw new Error("A KCL needs at least one non-degenerate triangle.");
  const min = [0, 1, 2].map((axis) => Math.min(...triangles.flatMap((t) => t.vertices.map((v) => v[axis]))));
  const max = [0, 1, 2].map((axis) => Math.max(...triangles.flatMap((t) => t.vertices.map((v) => v[axis]))));
  const shift = max.map((value, axis) => Math.max(0, ceilLog2(Math.max(1, value - min[axis])) - 1));

  // Model octree: 8 root cubes of 2^shift per axis; split until each cube fits one model's u16 prism indices.
  const modelTriangles = [];
  const buildModelNode = (indices, boxMin, widths, depth) => {
    const inside = indices.filter((index) => triangleIntersectsBox(triangles[index].vertices, boxMin, widths));
    if (inside.length <= settings.maxPrismsPerModel || depth >= 10) {
      if (inside.length > MAX_PRISMS_PER_MODEL) throw new Error("Too many overlapping triangles for one KCL model.");
      modelTriangles.push(inside);
      return { model: modelTriangles.length - 1 };
    }
    const half = widths.map((width) => width / 2);
    return { children: Array.from({ length: 8 }, (_, child) => buildModelNode(inside,
      [boxMin[0] + (child & 1 ? half[0] : 0), boxMin[1] + (child & 2 ? half[1] : 0), boxMin[2] + (child & 4 ? half[2] : 0)], half, depth + 1)) };
  };
  const all = triangles.map((_, index) => index);
  const rootWidths = shift.map((value) => 2 ** value);
  const modelRoots = triangles.length <= settings.maxPrismsPerModel
    ? (modelTriangles.push(all), Array.from({ length: 8 }, () => ({ model: 0 })))
    : Array.from({ length: 8 }, (_, child) => buildModelNode(all,
      [min[0] + (child & 1 ? rootWidths[0] : 0), min[1] + (child & 2 ? rootWidths[1] : 0), min[2] + (child & 4 ? rootWidths[2] : 0)], rootWidths, 0));

  const w = new Writer(settings.littleEndian);
  w.at(HEADER_SIZE);
  const octreeOffset = w.length;
  const groups = [{ nodes: modelRoots }];
  for (let k = 0; k < groups.length; k += 1) {
    for (const node of groups[k].nodes) if (node.children) { node.group = groups.length; groups.push({ nodes: node.children }); }
  }
  let cursor = w.length;
  for (const group of groups) { group.start = cursor; cursor += 32; }
  for (const group of groups) for (const node of group.nodes) {
    // A model with no triangles is never created; empty cubes are marked "no data".
    if (node.children) w.u32(groups[node.group].start - group.start);
    else if (!modelTriangles[node.model].length) w.u32(FLAG_NO_DATA);
    else w.u32(FLAG_VALUES | node.model);
  }
  const used = modelTriangles.map((list) => list.length > 0);
  const modelArrayOffset = w.length;
  const modelCount = modelTriangles.length;
  for (let k = 0; k < modelCount; k += 1) w.u32(0);
  w.align(4);
  const view = () => w.view();
  modelTriangles.forEach((indices, model) => {
    if (!used[model]) return;
    const base = writeModel(w, indices.map((index) => triangles[index]), indices, settings);
    view().setUint32(modelArrayOffset + model * 4, base, w.little);
  });
  // Unused (empty) models still need a valid offset; point them at the first real model.
  const firstModel = view().getUint32(modelArrayOffset + used.indexOf(true) * 4, w.little);
  used.forEach((isUsed, model) => { if (!isUsed) view().setUint32(modelArrayOffset + model * 4, firstModel, w.little); });

  w.patch32(0, SIGNATURE);
  w.patch32(4, octreeOffset);
  w.patch32(8, modelArrayOffset);
  w.patch32(12, modelCount);
  min.forEach((value, k) => view().setFloat32(0x10 + k * 4, value, w.little));
  max.forEach((value, k) => view().setFloat32(0x1c + k * 4, value, w.little));
  shift.forEach((value, k) => w.patch32(0x28 + k * 4, value));
  w.patch32(0x34, settings.unknown);
  return { bytes: w.result(), triangleCount: triangles.length, modelCount, droppedDegenerate: input.length - triangles.length };
}

/** Summary for the metadata panel. */
export function kclSummary(parsed) {
  const flags = new Map();
  let prisms = 0;
  for (const model of parsed.models) for (const prism of model.prisms) {
    prisms += 1;
    flags.set(prism.flags, (flags.get(prism.flags) || 0) + 1);
  }
  return {
    format: "KCL v2 collision",
    byteOrder: parsed.header.byteOrder,
    models: parsed.models.length,
    prisms,
    min: parsed.header.min,
    max: parsed.header.max,
    coordinateShift: parsed.header.coordinateShift,
    collisionFlags: [...flags.entries()].sort((a, b) => a[0] - b[0]).map(([value, count]) => ({ flags: `0x${value.toString(16).padStart(4, "0")}`, prisms: count })),
    modelDetails: parsed.models.map((model) => ({
      prisms: model.prisms.length, positions: model.positions.length, normals: model.normals.length,
      prismThickness: model.prismThickness, sphereRadius: model.sphereRadius, rootCubes: model.rootCount,
      octreeLeaves: model.octree.leaves, largestLeaf: model.octree.maxLeaf,
    })),
    warnings: parsed.warnings,
  };
}
