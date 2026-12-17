import { decodeByaml, encodeByaml } from "./byaml.js";
import { extractSarcFile } from "./wiiu.js";
import { encodeSarc, wrapYaz0Literals } from "./miyamoto-core.js";

const MAX_INPUT_BYTES = 512 * 1024 * 1024;

export function openSpotlightArchive(input, fileName = "stage.szs") {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > MAX_INPUT_BYTES) throw new Error("This browser editor is limited to 512 MiB input files.");
  const entries = extractSarcFile(bytes).map((entry) => ({
    name: entry.name.replace(/\\/g, "/"),
    data: new Uint8Array(entry.data),
  }));
  if (!entries.length) throw new Error("The selected SARC/SZS archive contains no files.");
  const bymlPaths = entries.filter((entry) => /\.(byml|byaml)$/i.test(entry.name)).map((entry) => entry.name);
  return { fileName, entries, bymlPaths };
}

function normalizeStageEntryPath(value) {
  const path = String(value ?? "").replace(/\\/g, "/");
  if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new Error("Enter a safe relative stage-archive path.");
  }
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    throw new Error("Stage-archive paths cannot contain empty, . or .. path parts.");
  }
  return parts.join("/");
}

function assertNoStagePathCollision(entries, path, except = null) {
  const key = path.toLocaleLowerCase("en-US");
  if (entries.some((entry) => entry !== except && entry.name.toLocaleLowerCase("en-US") === key)) {
    throw new Error(`A stage-archive entry already exists at or conflicts with ${path}.`);
  }
}

export function addSpotlightArchiveEntry(archive, path, data) {
  if (!Array.isArray(archive?.entries)) throw new Error("Open a SARC/SZS stage archive first.");
  const name = normalizeStageEntryPath(path);
  assertNoStagePathCollision(archive.entries, name);
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || 0);
  if (/\.(byml|byaml)$/i.test(name)) openSpotlightByml(bytes);
  const entry = { name, data: bytes };
  archive.entries.push(entry);
  if (/\.(byml|byaml)$/i.test(name)) archive.bymlPaths.push(name);
  return entry;
}

export function replaceSpotlightArchiveEntry(archive, entry, data) {
  if (!archive?.entries?.includes(entry)) throw new Error("Select a file inside the open stage archive first.");
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || 0);
  if (/\.(byml|byaml)$/i.test(entry.name)) openSpotlightByml(bytes);
  entry.data = bytes;
  return entry;
}

export function renameSpotlightArchiveEntry(archive, entry, destination) {
  if (!archive?.entries?.includes(entry)) throw new Error("Select a file inside the open stage archive first.");
  const name = normalizeStageEntryPath(destination);
  assertNoStagePathCollision(archive.entries, name, entry);
  const previousName = entry.name;
  entry.name = name;
  archive.bymlPaths = archive.bymlPaths.filter((path) => path !== previousName);
  if (/\.(byml|byaml)$/i.test(name)) archive.bymlPaths.push(name);
  return entry;
}

export function removeSpotlightArchiveEntry(archive, entry) {
  if (!Array.isArray(archive?.entries)) throw new Error("No stage archive is open.");
  const index = archive.entries.indexOf(entry);
  if (index < 0) throw new Error("The selected stage-archive entry no longer exists.");
  archive.entries.splice(index, 1);
  archive.bymlPaths = archive.bymlPaths.filter((path) => path !== entry.name);
  return entry;
}

export function openSpotlightByml(bytes) {
  const parsed = decodeByaml(bytes);
  return {
    root: parsed.root,
    version: parsed.version,
    byteOrder: parsed.byteOrder,
    supportPaths: parsed.supportPaths,
    pathCount: parsed.pathCount,
    paths: parsed.paths,
    unsupportedTypes: parsed.unsupportedTypes,
    scalarTypeHints: parsed.scalarTypeHints,
    stringArrayPaths: parsed.stringArrayPaths,
    rootType: parsed.rootType,
  };
}

export function rebuildSpotlightByml(root, sourceMetadata) {
  return encodeByaml(root, {
    version: sourceMetadata.version,
    byteOrder: sourceMetadata.byteOrder,
    supportPaths: sourceMetadata.supportPaths,
    pathCount: sourceMetadata.pathCount,
    paths: sourceMetadata.paths,
    unsupportedTypes: sourceMetadata.unsupportedTypes,
    scalarTypeHints: sourceMetadata.scalarTypeHints,
    stringArrayPaths: sourceMetadata.stringArrayPaths,
  });
}

export function findSpotlightSceneNodes(root, maximumNodes = 50_000) {
  const nodes = [];
  const visited = new WeakSet();
  const visit = (value, path, depth, parentArray = null, parentIndex = -1) => {
    if (!value || typeof value !== "object" || depth > 128 || nodes.length >= maximumNodes || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      value.forEach((child, index) => visit(child, `${path}[${index}]`, depth + 1, value, index));
      return;
    }
    const positionKey = Object.keys(value).find((key) => /^(translate|translation|position)$/i.test(key));
    const position = positionKey ? vectorCoordinates(value[positionKey]) : null;
    if (position) {
      const isZonePlacement = /\/ZoneList(?:\[\d+\])(?:\/|$)/i.test(path);
      nodes.push({
        key: path || "$",
        label: `${isZonePlacement ? "Zone · " : ""}${String(value.UnitConfigName || value.ObjName || value.Name || value.name || value.UnitName || `Object ${nodes.length + 1}`)}`,
        isZonePlacement,
        positionKey,
        position,
        source: value,
        parentArray,
        parentIndex,
      });
    }
    for (const [key, child] of Object.entries(value)) {
      if (child && typeof child === "object" && !Array.isArray(child)) {
        const isVector = vectorCoordinates(child);
        if (isVector && /^(translate|translation|position)$/i.test(key)) continue;
      }
      visit(child, `${path}/${escapeJsonPointer(key)}`, depth + 1);
    }
  };
  visit(root, "$", 0);
  return nodes;
}

export function filterSpotlightSceneNodes(nodes, query = "", limit = 250) {
  if (!Array.isArray(nodes) || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new RangeError("Scene list limit must be from 1 to 1000.");
  }
  const normalizedQuery = String(query).trim().toLocaleLowerCase("en-US");
  const matching = normalizedQuery
    ? nodes.filter((node) => `${node.label} ${node.key}`.toLocaleLowerCase("en-US").includes(normalizedQuery))
    : nodes;
  return { nodes: matching.slice(0, limit), total: matching.length };
}

function sequenceCoordinates(value) {
  if (Array.isArray(value) && value.length >= 2 && value.every((entry) => Number.isFinite(Number(entry)))) {
    return {
      x: Number(value[0]),
      y: value.length > 2 ? Number(value[1]) : 0,
      z: Number(value.length > 2 ? value[2] : value[1]),
      hasY: value.length > 2,
    };
  }
  const vector = vectorCoordinates(value);
  if (!vector) return null;
  const zOnly = vector.kind === "object" && !vector.keys.yKey && Boolean(vector.keys.zKey);
  return { x: vector.x, y: zOnly ? 0 : vector.y, z: zOnly ? Number(value[vector.keys.zKey]) : vector.z, hasY: !zOnly && vector.hasY };
}

export function findSpotlightCoordinateSequences(root, maximumSequences = 20_000, maximumPoints = 50_000) {
  const sequences = [];
  const visited = new WeakSet();
  let pointCount = 0;
  let visitedNodes = 0;
  const visit = (value, path, depth) => {
    if (!value || typeof value !== "object" || depth > 128 || sequences.length >= maximumSequences ||
        visitedNodes >= 250_000 || visited.has(value)) return;
    visitedNodes += 1;
    visited.add(value);
    if (Array.isArray(value)) {
      const coordinates = value.length >= 2 && value.length <= maximumPoints - pointCount
        ? value.map(sequenceCoordinates)
        : [];
      if (coordinates.length >= 2 && coordinates.every(Boolean)) {
        sequences.push({
          key: path || "$",
          label: (path || "$").split("/").at(-1).replace(/\[\d+\]$/, "") || "Root sequence",
          points: value,
          coordinates,
        });
        pointCount += value.length;
      }
      for (let index = 0; index < value.length && visitedNodes < 250_000; index += 1) {
        visit(value[index], `${path}[${index}]`, depth + 1);
      }
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (visitedNodes >= 250_000) break;
      visit(child, `${path}/${escapeJsonPointer(key)}`, depth + 1);
    }
  };
  visit(root, "$", 0);
  return sequences;
}

export function setSpotlightSequencePoint(sequence, pointIndex, x, y, z) {
  if (!Array.isArray(sequence?.points) || !Number.isInteger(pointIndex) || !sequence.points[pointIndex]) {
    throw new Error("Select a coordinate sequence point first.");
  }
  const next = [Number(x), Number(y), Number(z)];
  if (!next.every(Number.isFinite)) throw new TypeError("Path coordinates must be finite numbers.");
  const point = sequence.points[pointIndex];
  if (Array.isArray(point)) {
    if (point.length < 2 || point.some((value) => !Number.isFinite(Number(value)))) {
      throw new Error("This path point has an unsupported array shape.");
    }
    point[0] = next[0];
    if (point.length > 2) {
      point[1] = next[1];
      point[2] = next[2];
    } else {
      point[1] = next[2];
    }
    return;
  }
  const vector = vectorCoordinates(point);
  if (!vector) throw new Error("This path point is not a supported coordinate object.");
  point[vector.keys.xKey] = next[0];
  if (vector.keys.yKey) point[vector.keys.yKey] = next[1];
  if (vector.keys.zKey) point[vector.keys.zKey] = next[2];
}

export function addSpotlightSequencePoint(sequence, offset = 100) {
  if (!Array.isArray(sequence?.points) || !sequence.points.length || sequence.points.length >= 50_000) {
    throw new Error("Select a non-empty path sequence with fewer than 50,000 points.");
  }
  const shift = Number(offset);
  if (!Number.isFinite(shift)) throw new TypeError("Path point offset must be finite.");
  const previous = sequence.points.at(-1);
  const copy = JSON.parse(JSON.stringify(previous));
  const coordinates = sequenceCoordinates(previous);
  if (!coordinates) throw new Error("The last path point is not a supported coordinate.");
  sequence.points.push(copy);
  setSpotlightSequencePoint(sequence, sequence.points.length - 1, coordinates.x + shift, coordinates.y, coordinates.z);
  return sequence.points.length - 1;
}

export function appendSpotlightSequenceShape(sequence, shape, pointCount = 8, size = 100) {
  if (!Array.isArray(sequence?.points) || !sequence.points.length || sequence.points.length >= 50_000) {
    throw new Error("Select a non-empty path with room for more coordinate points.");
  }
  const type = String(shape).toLowerCase();
  const count = Number(pointCount);
  const dimension = Number(size);
  if (!["line", "circle", "square"].includes(type)) throw new Error("Choose a supported path shape.");
  if (!Number.isInteger(count) || count < (type === "circle" ? 3 : 2) || count > 500) {
    throw new RangeError(type === "circle" ? "Circle templates need 3 to 500 points." : "Line templates need 2 to 500 points.");
  }
  if (!Number.isFinite(dimension) || dimension <= 0) throw new RangeError("Shape size must be a positive finite number.");
  if (sequence.points.length + count > 50_000) throw new RangeError("This path cannot exceed 50,000 points.");
  const simplePoint = (point) => {
    if (Array.isArray(point)) {
      return (point.length === 2 || point.length === 3) && point.every((value) => Number.isFinite(Number(value)));
    }
    if (!point || typeof point !== "object" || Array.isArray(point)) return false;
    const keys = Object.keys(point);
    return keys.length >= 2 && keys.every((key) => ["x", "y", "z"].includes(key.toLowerCase())) &&
      Boolean(vectorCoordinates(point));
  };
  if (!sequence.points.every(simplePoint)) {
    throw new Error("Path templates only edit plain coordinate vectors; points with extra metadata remain unchanged.");
  }
  const origin = sequenceCoordinates(sequence.points.at(-1));
  if (!origin) throw new Error("The final path point has no supported coordinate.");
  const generated = [];
  if (type === "line") {
    for (let index = 1; index <= count; index += 1) {
      generated.push({ x: origin.x + dimension * index / count, y: origin.y, z: origin.z });
    }
  } else if (type === "circle") {
    for (let index = 0; index < count; index += 1) {
      const angle = (Math.PI * 2 * index) / count;
      generated.push({
        x: origin.x + Math.cos(angle) * dimension,
        y: origin.y,
        z: origin.z + Math.sin(angle) * dimension,
      });
    }
  } else {
    const half = dimension / 2;
    generated.push(
      { x: origin.x - half, y: origin.y, z: origin.z - half },
      { x: origin.x + half, y: origin.y, z: origin.z - half },
      { x: origin.x + half, y: origin.y, z: origin.z + half },
      { x: origin.x - half, y: origin.y, z: origin.z + half },
    );
  }
  if (generated.some((point) => ![point.x, point.y, point.z].every(Number.isFinite))) {
    throw new RangeError("Shape coordinates exceed the finite number range.");
  }
  const firstIndex = sequence.points.length;
  for (const point of generated) {
    const clone = structuredClone(sequence.points.at(-1));
    sequence.points.push(clone);
    setSpotlightSequencePoint(sequence, sequence.points.length - 1, point.x, point.y, point.z);
  }
  return { firstIndex, count: generated.length };
}

export function insertSpotlightSequencePoint(sequence, pointIndex, offset = 100) {
  if (!Array.isArray(sequence?.points) || sequence.points.length < 2 ||
      sequence.points.length >= 50_000 || !Number.isInteger(pointIndex) ||
      pointIndex < 0 || pointIndex >= sequence.points.length) {
    throw new Error("Select a valid point in a path with fewer than 50,000 points.");
  }
  const shift = Number(offset);
  if (!Number.isFinite(shift)) throw new TypeError("Path point offset must be finite.");
  const previous = sequence.points[pointIndex];
  const coordinates = sequenceCoordinates(previous);
  if (!coordinates || !Number.isFinite(coordinates.x + shift)) {
    throw new Error("The selected path point cannot be copied safely.");
  }
  const copy = structuredClone(previous);
  setSpotlightSequencePoint({ points: [copy] }, 0, coordinates.x + shift, coordinates.y, coordinates.z);
  const insertedIndex = pointIndex + 1;
  sequence.points.splice(insertedIndex, 0, copy);
  return insertedIndex;
}

export function moveSpotlightSequencePoint(sequence, fromIndex, toIndex) {
  if (!Array.isArray(sequence?.points) || !Number.isInteger(fromIndex) ||
      !Number.isInteger(toIndex) || fromIndex < 0 || fromIndex >= sequence.points.length ||
      toIndex < 0 || toIndex >= sequence.points.length) {
    throw new Error("Choose a valid source and destination path point.");
  }
  if (fromIndex === toIndex) return toIndex;
  const [point] = sequence.points.splice(fromIndex, 1);
  sequence.points.splice(toIndex, 0, point);
  return toIndex;
}

export function removeSpotlightSequencePoint(sequence, pointIndex) {
  if (!Array.isArray(sequence?.points) || sequence.points.length <= 2 ||
      !Number.isInteger(pointIndex) || pointIndex < 0 || pointIndex >= sequence.points.length) {
    throw new Error("A path must keep at least two valid points.");
  }
  return sequence.points.splice(pointIndex, 1)[0];
}

function vectorCoordinates(value) {
  if (Array.isArray(value) && value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]))) {
    return value.length > 2
      ? { x: Number(value[0]), y: Number(value[1]), z: Number(value[2]), kind: "array", hasY: true }
      : { x: Number(value[0]), y: 0, z: Number(value[1]), kind: "array", hasY: false };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  const xKey = keys.find((key) => key.toLowerCase() === "x");
  const yKey = keys.find((key) => key.toLowerCase() === "y");
  const zKey = keys.find((key) => key.toLowerCase() === "z");
  if (!xKey || !(yKey || zKey)) return null;
  const x = Number(value[xKey]);
  const y = yKey ? Number(value[yKey]) : 0;
  const z = zKey ? Number(value[zKey]) : 0;
  if (![x, y, z].every(Number.isFinite)) return null;
  return { x, y, z, kind: "object", hasY: Boolean(yKey), keys: { xKey, yKey, zKey } };
}

export function setSpotlightPosition(node, x, z) {
  if (!node?.source || !node.position) throw new Error("Select a scene object first.");
  setSpotlightVector(node, node.positionKey, x, node.position.y, z);
}

export function listSpotlightEditableProperties(node) {
  if (!node?.source || typeof node.source !== "object" || Array.isArray(node.source)) return [];
  const protectedKeys = new Set([
    "id", "layerconfigname", "rotate", "rotation", "scale", String(node.positionKey || "").toLowerCase(),
  ]);
  return Object.entries(node.source)
    .filter(([key, value]) => {
      if (protectedKeys.has(key.toLowerCase()) || value === null || vectorCoordinates(value)) return false;
      if (typeof value === "string") return !value.includes("\0");
      if (typeof value === "boolean") return true;
      return typeof value === "number" && Number.isFinite(value);
    })
    .map(([key, value]) => ({ key, value, type: typeof value }));
}

export function setSpotlightScalarProperty(node, key, value) {
  if (!node?.source || typeof node.source !== "object" || Array.isArray(node.source) ||
      typeof key !== "string" || !Object.hasOwn(node.source, key)) {
    throw new Error("Choose an existing scalar property on the selected placement.");
  }
  if (["id", "layerconfigname", "rotate", "rotation", "scale", String(node.positionKey || "").toLowerCase()].includes(key.toLowerCase()) ||
      vectorCoordinates(node.source[key])) {
    throw new Error("This property is edited through its dedicated transform or identity controls.");
  }
  const current = node.source[key];
  if (typeof current === "string") {
    if (typeof value !== "string" || value.includes("\0")) throw new TypeError(`${key} must be a null-free string.`);
  } else if (typeof current === "boolean") {
    if (typeof value !== "boolean") throw new TypeError(`${key} must remain true or false.`);
  } else if (typeof current === "number") {
    if (typeof value !== "number" || !Number.isFinite(Math.fround(value))) {
      throw new TypeError(`${key} must remain a finite 32-bit number.`);
    }
    if (Number.isInteger(current) && (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff)) {
      throw new RangeError(`${key} must remain a signed 32-bit integer.`);
    }
  } else {
    throw new Error(`${key} is not a supported scalar property.`);
  }
  node.source[key] = value;
  return value;
}

export function setSpotlightScalarPropertyForGroup(nodes, key, value) {
  if (!Array.isArray(nodes) || !nodes.length || new Set(nodes).size !== nodes.length) {
    throw new Error("Select one or more unique placements before applying a shared property.");
  }
  const staged = nodes.map((node) => {
    if (!Object.hasOwn(node?.source || {}, key)) {
      throw new Error(`Every selected placement must contain the ${key} property.`);
    }
    const candidate = { ...node, source: structuredClone(node.source) };
    setSpotlightScalarProperty(candidate, key, value);
    return { node, value: candidate.source[key] };
  });
  for (const { node, value: nextValue } of staged) node.source[key] = nextValue;
  return nodes;
}

export function setSpotlightLayerForGroup(nodes, layerName) {
  if (!Array.isArray(nodes) || !nodes.length || new Set(nodes).size !== nodes.length) {
    throw new Error("Select one or more unique placements before changing their layer.");
  }
  const layer = String(layerName ?? "").trim();
  if (!layer || layer.includes("\0")) throw new Error("Scene layer name must be a non-empty string.");
  if (nodes.some((node) => !node?.source || typeof node.source !== "object" || Array.isArray(node.source))) {
    throw new Error("Every selected placement must have an editable source record.");
  }
  for (const node of nodes) node.source.LayerConfigName = layer;
  return nodes;
}

export function getSpotlightVector(node, key) {
  if (!node?.source || !Object.hasOwn(node.source, key)) return null;
  const value = vectorCoordinates(node.source[key]);
  return value ? { x: value.x, y: value.y, z: value.z, hasY: value.hasY } : null;
}

export function getSpotlightPreviewTransform(node) {
  if (!node?.source || typeof node.source !== "object" || Array.isArray(node.source)) {
    return { yawDegrees: 0, scaleX: 1, scaleZ: 1 };
  }
  const findVector = (pattern) => {
    const key = Object.keys(node.source).find((name) => pattern.test(name));
    return key ? getSpotlightVector(node, key) : null;
  };
  const rotation = findVector(/^(rotate|rotation)$/i);
  const scale = findVector(/^scale$/i);
  const boundedScale = (value) => Number.isFinite(value)
    ? Math.max(0.1, Math.min(8, Math.abs(value)))
    : 1;
  return {
    yawDegrees: Number.isFinite(rotation?.y) ? rotation.y : 0,
    scaleX: boundedScale(scale?.x),
    scaleZ: boundedScale(scale?.z),
  };
}

export function setSpotlightVector(node, key, x, y, z) {
  if (!node?.source || !Object.hasOwn(node.source, key)) throw new Error(`This object has no ${key} vector.`);
  const next = [Number(x), Number(y), Number(z)];
  if (!next.every(Number.isFinite)) throw new TypeError("Scene vector values must be finite numbers.");
  const existing = vectorCoordinates(node.source[key]);
  if (!existing) throw new Error(`The ${key} field is not a supported 3D vector.`);
  const stored = node.source[key];
  if (existing.kind === "array") {
    stored[0] = next[0];
    if (stored.length > 2) {
      stored[1] = next[1];
      stored[2] = next[2];
    } else {
      stored[1] = next[2];
    }
    return;
  }
  stored[existing.keys.xKey] = next[0];
  if (existing.keys.yKey) stored[existing.keys.yKey] = next[1];
  if (existing.keys.zKey) stored[existing.keys.zKey] = next[2];
}

export function duplicateSpotlightNode(node, offsetX = 100, offsetZ = 0) {
  if (!node?.source || !Array.isArray(node.parentArray) || !Number.isInteger(node.parentIndex)) {
    throw new Error("This scene object is not inside a placement array and cannot be duplicated safely.");
  }
  const shiftX = Number(offsetX);
  const shiftZ = Number(offsetZ);
  if (!Number.isFinite(shiftX) || !Number.isFinite(shiftZ)) {
    throw new TypeError("Duplicate offsets must be finite numbers.");
  }
  const copy = structuredClone(node.source);
  const copiedPosition = findSpotlightSceneNodes(copy, 1000)[0];
  if (!copiedPosition) throw new Error("Could not locate the copied object's placement coordinates.");
  setSpotlightPosition(copiedPosition, node.position.x + shiftX, node.position.z + shiftZ);
  if (typeof copy.Id === "string") {
    const prefix = node.isZonePlacement ? "zone" : "obj";
    if (new RegExp(`^${prefix}\\d+$`).test(copy.Id)) {
      let highestId = -1;
      for (const entry of node.parentArray) {
        const match = String(entry?.Id || "").match(new RegExp(`^${prefix}(\\d+)$`));
        if (match) highestId = Math.max(highestId, Number(match[1]));
      }
      copy.Id = `${prefix}${highestId + 1}`;
    }
  }
  node.parentArray.splice(node.parentIndex + 1, 0, copy);
  return copy;
}

export function duplicateSpotlightNodes(node, count = 1, offsetX = 100, offsetZ = 0) {
  return duplicateSpotlightSelection([node], count, offsetX, offsetZ);
}

export function duplicateSpotlightSelection(nodes, count = 1, offsetX = 100, offsetZ = 0) {
  const copiesToMake = Number(count);
  if (!Number.isInteger(copiesToMake) || copiesToMake < 1 || copiesToMake > 500) {
    throw new RangeError("Choose between 1 and 500 placement copies.");
  }
  const spacingX = Number(offsetX);
  const spacingZ = Number(offsetZ);
  if (!Number.isFinite(spacingX) || !Number.isFinite(spacingZ)) {
    throw new TypeError("Duplicate spacing must use finite numbers.");
  }
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > 10_000) {
    throw new Error("Select one or more placements to duplicate.");
  }
  const sourceSet = new Set();
  const nextIds = new Map();
  const copies = [];
  const insertions = [];
  for (const node of nodes) {
    if (!node?.source || !Array.isArray(node.parentArray) || !Number.isInteger(node.parentIndex)) {
      throw new Error("This scene object is not inside a placement array and cannot be duplicated safely.");
    }
    if (node.parentArray[node.parentIndex] !== node.source || sourceSet.has(node.source)) {
      throw new Error("Every selected placement must still exist in the current scene.");
    }
    sourceSet.add(node.source);
    if (!Number.isFinite(node.position?.x) || !Number.isFinite(node.position?.z)) {
      throw new Error("Every selected placement needs finite X/Z coordinates.");
    }
    const positionKey = node.positionKey;
    const sourceVector = getSpotlightVector(node, positionKey);
    if (!sourceVector) throw new Error("Every selected placement needs a supported position vector.");

    for (let copyIndex = 1; copyIndex <= copiesToMake; copyIndex += 1) {
      const x = node.position.x + spacingX * copyIndex;
      const z = node.position.z + spacingZ * copyIndex;
      if (!Number.isFinite(x) || !Number.isFinite(z)) {
        throw new RangeError("The requested placement offsets exceed the coordinate range.");
      }
      const copy = structuredClone(node.source);
      const copiedPosition = findSpotlightSceneNodes(copy, 1000)[0];
      if (!copiedPosition) throw new Error("Could not locate the copied object's placement coordinates.");
      setSpotlightPosition(copiedPosition, x, z);

      if (typeof copy.Id === "string") {
        const prefix = node.isZonePlacement ? "zone" : "obj";
        if (new RegExp(`^${prefix}\\d+$`).test(copy.Id)) {
          let counters = nextIds.get(node.parentArray);
          if (!counters) {
            counters = new Map();
            nextIds.set(node.parentArray, counters);
          }
          if (!counters.has(prefix)) {
            let highestId = -1;
            for (const entry of node.parentArray) {
              const match = String(entry?.Id || "").match(new RegExp(`^${prefix}(\\d+)$`));
              if (match) highestId = Math.max(highestId, Number(match[1]));
            }
            counters.set(prefix, highestId + 1);
          }
          const nextId = counters.get(prefix);
          copy.Id = `${prefix}${nextId}`;
          counters.set(prefix, nextId + 1);
        }
      }
      copies.push(copy);
      insertions.push({ node, copy, copyIndex });
    }
  }

  insertions.sort((left, right) =>
    right.node.parentIndex - left.node.parentIndex || right.copyIndex - left.copyIndex);
  for (const { node, copy } of insertions) node.parentArray.splice(node.parentIndex + 1, 0, copy);
  return copies;
}

export function removeSpotlightNode(node) {
  if (!node?.source || !Array.isArray(node.parentArray) || !Number.isInteger(node.parentIndex)) {
    throw new Error("This scene object is not inside a placement array and cannot be removed safely.");
  }
  if (node.parentArray[node.parentIndex] !== node.source) {
    throw new Error("The scene list changed; select the object again before removing it.");
  }
  node.parentArray.splice(node.parentIndex, 1);
}

export function moveSpotlightNodes(nodes, dx, dy = 0, dz = 0) {
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > 100_000) {
    throw new Error("Select one or more scene placements to move.");
  }
  const offsets = [dx, dy, dz].map(Number);
  if (!offsets.every(Number.isFinite)) throw new TypeError("Group movement offsets must be finite numbers.");
  const seen = new Set();
  const destinations = nodes.map((node) => {
    if (!node?.source || !Array.isArray(node.parentArray) || !Number.isInteger(node.parentIndex) ||
        node.parentArray[node.parentIndex] !== node.source || seen.has(node.source)) {
      throw new Error("Every selected placement must still exist in the current scene.");
    }
    seen.add(node.source);
    const vector = getSpotlightVector(node, node.positionKey);
    if (!vector) throw new Error("Every selected placement needs a supported position vector.");
    if (!vector.hasY && offsets[1] !== 0) {
      throw new Error("At least one selected placement has no Y coordinate; set group ΔY to zero.");
    }
    const next = [vector.x + offsets[0], vector.y + offsets[1], vector.z + offsets[2]];
    if (!next.every(Number.isFinite)) throw new RangeError("Group movement would create a non-finite position.");
    return { node, next };
  });
  for (const { node, next } of destinations) {
    setSpotlightVector(node, node.positionKey, ...next);
  }
  return nodes;
}

export function transformSpotlightSelection(nodes, rotationYDegrees = 0, scaleFactor = 1) {
  if (!Array.isArray(nodes) || nodes.length < 2 || nodes.length > 100_000) {
    throw new Error("Select at least two scene placements to transform as a group.");
  }
  const angle = Number(rotationYDegrees);
  const factor = Number(scaleFactor);
  if (!Number.isFinite(angle) || !Number.isFinite(factor) || factor <= 0 || factor > 100) {
    throw new RangeError("Group rotation must be finite and scale must be greater than 0 and at most 100.");
  }
  const unique = new Set();
  const records = nodes.map((node) => {
    if (!node?.source || !Array.isArray(node.parentArray) || !Number.isInteger(node.parentIndex) ||
        node.parentArray[node.parentIndex] !== node.source || unique.has(node.source)) {
      throw new Error("Every selected placement must still exist in the current scene.");
    }
    unique.add(node.source);
    const position = getSpotlightVector(node, node.positionKey);
    if (!position) throw new Error("Every selected placement needs a supported position vector.");
    const rotationKey = Object.keys(node.source).find((key) => /^(rotate|rotation)$/i.test(key));
    const rotation = rotationKey ? getSpotlightVector(node, rotationKey) : null;
    if (rotationKey && !rotation) throw new Error(`The ${rotationKey} field is not a supported rotation vector.`);
    if (rotationKey && angle !== 0 && !rotation.hasY) {
      throw new Error(`The ${rotationKey} field has no Y axis for group yaw rotation.`);
    }
    const scaleKey = Object.keys(node.source).find((key) => /^scale$/i.test(key));
    const scale = scaleKey ? getSpotlightVector(node, scaleKey) : null;
    if (scaleKey && !scale) throw new Error("A selected placement has an unsupported scale vector.");
    return { node, position, rotationKey, rotation, scaleKey, scale };
  });
  const centerX = records.reduce((sum, record) => sum + record.position.x, 0) / records.length;
  const centerZ = records.reduce((sum, record) => sum + record.position.z, 0) / records.length;
  const radians = angle * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const changes = records.map((record) => {
    const dx = record.position.x - centerX;
    const dz = record.position.z - centerZ;
    const position = [
      centerX + factor * (dx * cosine + dz * sine),
      record.position.y,
      centerZ + factor * (-dx * sine + dz * cosine),
    ];
    const rotation = record.rotation?.hasY
      ? [record.rotation.x, record.rotation.y + angle, record.rotation.z]
      : null;
    const scale = record.scale
      ? [record.scale.x * factor, record.scale.y * factor, record.scale.z * factor]
      : null;
    if (![...position, ...(rotation || []), ...(scale || [])].every(Number.isFinite)) {
      throw new RangeError("Group transform would create a non-finite scene value.");
    }
    return { ...record, nextPosition: position, nextRotation: rotation, nextScale: scale };
  });
  for (const change of changes) {
    setSpotlightVector(change.node, change.node.positionKey, ...change.nextPosition);
    if (change.rotationKey && change.nextRotation) {
      setSpotlightVector(change.node, change.rotationKey, ...change.nextRotation);
    }
    if (change.scaleKey && change.nextScale) {
      setSpotlightVector(change.node, change.scaleKey, ...change.nextScale);
    }
  }
  return {
    transformed: changes.length,
    rotated: changes.filter((change) => Boolean(change.nextRotation)).length,
    scaled: changes.filter((change) => Boolean(change.scaleKey)).length,
  };
}

export function spotlightCanvasDragOffset(deltaX, deltaY, scale) {
  const values = [deltaX, deltaY, scale].map(Number);
  if (!values.every(Number.isFinite) || values[2] <= 0) {
    throw new TypeError("Canvas drag offsets need finite pixel movement and a positive scene scale.");
  }
  return {
    x: Math.round(values[0] / values[2]),
    z: Math.round(-values[1] / values[2]),
  };
}

export function removeSpotlightNodes(nodes) {
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > 100_000) {
    throw new Error("Select one or more scene placements to delete.");
  }
  const seen = new Set();
  for (const node of nodes) {
    if (!node?.source || !Array.isArray(node.parentArray) || !Number.isInteger(node.parentIndex) ||
        node.parentArray[node.parentIndex] !== node.source || seen.has(node.source)) {
      throw new Error("Every selected placement must still exist in the current scene.");
    }
    seen.add(node.source);
  }
  const groups = new Map();
  for (const node of nodes) {
    const entries = groups.get(node.parentArray) || [];
    entries.push(node.parentIndex);
    groups.set(node.parentArray, entries);
  }
  for (const [parentArray, indexes] of groups) {
    indexes.sort((left, right) => right - left);
    for (const index of indexes) parentArray.splice(index, 1);
  }
  return nodes;
}

export function rebuildSpotlightArchive(archive, replacements) {
  if (!archive?.entries?.length) throw new Error("Open a SARC/SZS stage archive first.");
  const updated = archive.entries.map((entry) => ({
    name: entry.name,
    data: replacements.has(entry.name) ? replacements.get(entry.name) : entry.data,
  }));
  const sarc = encodeSarc(updated);
  return /\.szs$/i.test(archive.fileName) ? wrapYaz0Literals(sarc) : sarc;
}

function escapeJsonPointer(value) {
  return value.replaceAll("~", "~0").replaceAll("/", "~1");
}
