import { extractSarcFile } from "./wiiu.js";

const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const COURSE_HEADER_BYTES = 15 * 8;
const LAYER_RECORD_BYTES = 16;
const RAW_COURSE_BLOCK_EDIT_MAX = 64 * 1024;
const STRUCTURED_COURSE_BLOCKS = new Set([2, 7, 8, 9, 13, 14]);
const BOUND_RECORD_BYTES = 28;
const ZONE_RECORD_BYTES = 28;
const utf8 = new TextEncoder();

function align(value, boundary) {
  return Math.ceil(value / boundary) * boundary;
}

function checkedU16(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new RangeError(`${label} must fit in an unsigned 16-bit value.`);
  }
  return value;
}

function checkedU8(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    throw new RangeError(`${label} must fit in an unsigned 8-bit value.`);
  }
  return value;
}

function checkedI16(value, label) {
  if (!Number.isInteger(value) || value < -0x8000 || value > 0x7fff) {
    throw new RangeError(`${label} must fit in a signed 16-bit value.`);
  }
  return value;
}

function checkedI32(value, label) {
  if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) {
    throw new RangeError(`${label} must fit in a signed 32-bit value.`);
  }
  return value;
}

export function parseMiyamotoBounds(bytes, areaNumber = 1) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length % BOUND_RECORD_BYTES !== 0) {
    throw new Error(`Area ${areaNumber} camera-bound block has an invalid record length.`);
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const bounds = [];
  for (let offset = 0; offset < data.length; offset += BOUND_RECORD_BYTES) {
    bounds.push({
      index: bounds.length,
      upper: view.getInt32(offset, false),
      lower: view.getInt32(offset + 4, false),
      upper2: view.getInt32(offset + 8, false),
      lower2: view.getInt32(offset + 12, false),
      id: view.getUint16(offset + 16, false),
      multiplayerZoomAdjust: view.getUint16(offset + 18, false),
      upperAdjust: view.getInt16(offset + 20, false),
      lowerAdjust: view.getInt16(offset + 22, false),
      raw: data.slice(offset, offset + BOUND_RECORD_BYTES),
    });
  }
  return bounds;
}

export function updateMiyamotoBounds(area, boundIndex, changes) {
  if (!Array.isArray(area?.cameraBounds) || !Number.isInteger(boundIndex) ||
      boundIndex < 0 || boundIndex >= area.cameraBounds.length || !changes || typeof changes !== "object") {
    throw new Error("Select a camera-bound record linked to a zone first.");
  }
  const bound = area.cameraBounds[boundIndex];
  const next = {
    upper: changes.upper ?? bound.upper,
    lower: changes.lower ?? bound.lower,
    upper2: changes.upper2 ?? bound.upper2,
    lower2: changes.lower2 ?? bound.lower2,
    multiplayerZoomAdjust: changes.multiplayerZoomAdjust ?? bound.multiplayerZoomAdjust,
    upperAdjust: changes.upperAdjust ?? bound.upperAdjust,
    lowerAdjust: changes.lowerAdjust ?? bound.lowerAdjust,
  };
  for (const field of ["upper", "lower", "upper2", "lower2"]) checkedI32(next[field], `Camera ${field} bound`);
  if (next.multiplayerZoomAdjust !== bound.multiplayerZoomAdjust &&
      (!Number.isInteger(next.multiplayerZoomAdjust) || next.multiplayerZoomAdjust < 0 || next.multiplayerZoomAdjust > 15)) {
    throw new RangeError("Multiplayer screen-height adjustment must be from 0 to 15.");
  }
  checkedI16(next.upperAdjust, "Multiplayer upper-bound adjustment");
  checkedI16(next.lowerAdjust, "Multiplayer lower-bound adjustment");
  Object.assign(bound, next);
  return bound;
}

export function encodeMiyamotoBounds(bounds) {
  if (!Array.isArray(bounds) || bounds.length > 0xffff) {
    throw new Error("The camera-bound list is invalid or too large.");
  }
  const data = new Uint8Array(bounds.length * BOUND_RECORD_BYTES);
  const view = new DataView(data.buffer);
  bounds.forEach((bound, index) => {
    if (!(bound.raw instanceof Uint8Array) || bound.raw.length !== BOUND_RECORD_BYTES) {
      throw new Error(`Camera-bound record ${index + 1} has no preserved source bytes.`);
    }
    const offset = index * BOUND_RECORD_BYTES;
    data.set(bound.raw, offset);
    for (const [field, byteOffset] of [["upper", 0], ["lower", 4], ["upper2", 8], ["lower2", 12]]) {
      view.setInt32(offset + byteOffset, checkedI32(bound[field], `Camera ${field} bound`), false);
    }
    view.setUint16(offset + 16, checkedU16(bound.id, "Camera-bound ID"), false);
    if (!Number.isInteger(bound.multiplayerZoomAdjust) || bound.multiplayerZoomAdjust < 0 || bound.multiplayerZoomAdjust > 0xffff) {
      throw new RangeError("Multiplayer screen-height adjustment must fit in an unsigned 16-bit value.");
    }
    view.setUint16(offset + 18, bound.multiplayerZoomAdjust, false);
    view.setInt16(offset + 20, checkedI16(bound.upperAdjust, "Multiplayer upper-bound adjustment"), false);
    view.setInt16(offset + 22, checkedI16(bound.lowerAdjust, "Multiplayer lower-bound adjustment"), false);
  });
  return data;
}

function parseCourse(courseBytes, areaNumber) {
  if (courseBytes.length < COURSE_HEADER_BYTES) {
    throw new Error(`Area ${areaNumber} course header is truncated.`);
  }
  const view = new DataView(courseBytes.buffer, courseBytes.byteOffset, courseBytes.byteLength);
  const blocks = [];
  for (let index = 0; index < 15; index += 1) {
    const offset = view.getUint32(index * 8, false);
    const size = view.getUint32(index * 8 + 4, false);
    if (size && (offset < COURSE_HEADER_BYTES || offset + size > courseBytes.length)) {
      throw new Error(`Area ${areaNumber} course block ${index + 1} has invalid bounds.`);
    }
    blocks.push({ offset, size });
  }
  return blocks;
}

export function parseMiyamotoHexBytes(input) {
  const compact = String(input ?? "").replace(/\s+/g, "");
  if (!compact.length || compact.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(compact)) {
    throw new Error("Enter complete hexadecimal byte pairs, such as 01 A0 FF.");
  }
  const bytes = new Uint8Array(compact.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(compact.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

export function updateMiyamotoRawCourseBlock(area, blockIndex, hex) {
  if (!area || !Array.isArray(area.courseBlocks) || !Number.isInteger(blockIndex) ||
      blockIndex < 0 || blockIndex >= area.courseBlocks.length) {
    throw new Error("Select a course block first.");
  }
  if (STRUCTURED_COURSE_BLOCKS.has(blockIndex)) {
    throw new Error("This course block is edited by the structured sprite/path tools.");
  }
  const block = area.courseBlocks[blockIndex];
  if (!block?.size || !(area.courseSource instanceof Uint8Array)) {
    throw new Error("This course block is empty or its source bytes are unavailable.");
  }
  const current = area.rawCourseBlocks?.[blockIndex] ??
    area.courseSource.subarray(block.offset, block.offset + block.size);
  if (current.length > RAW_COURSE_BLOCK_EDIT_MAX) {
    throw new RangeError("Raw course block editing is limited to 64 KiB per block.");
  }
  const bytes = parseMiyamotoHexBytes(hex);
  if (bytes.length !== current.length) {
    throw new RangeError(`Keep this block at exactly ${current.length} bytes; resizing unknown course blocks is disabled.`);
  }
  area.rawCourseBlocks ||= {};
  area.rawCourseBlocks[blockIndex] = bytes;
  return bytes;
}

export function parseMiyamotoSprites(bytes, areaNumber = 1) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length % 24 !== 0 && data.length % 24 !== 4) {
    throw new Error(`Area ${areaNumber} sprite block has an invalid record length.`);
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const sprites = [];
  for (let offset = 0; offset + 24 <= data.length; offset += 24) {
    sprites.push({
      id: `${areaNumber}-sprite-${sprites.length}`,
      type: view.getUint16(offset, false),
      x: view.getUint16(offset + 2, false),
      y: view.getUint16(offset + 4, false),
      zoneId: data[offset + 16],
      layer: data[offset + 17],
      initialState: data[offset + 20],
      raw: data.slice(offset, offset + 24),
    });
  }
  return sprites;
}

export function parseMiyamotoZones(bytes, areaNumber = 1) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length % ZONE_RECORD_BYTES !== 0) {
    throw new Error(`Area ${areaNumber} zone block has an invalid record length.`);
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const zones = [];
  for (let offset = 0; offset < data.length; offset += ZONE_RECORD_BYTES) {
    zones.push({
      id: data[offset + 12],
      index: zones.length,
      x: view.getUint16(offset, false),
      y: view.getUint16(offset + 2, false),
      width: view.getUint16(offset + 4, false),
      height: view.getUint16(offset + 6, false),
      zoneId: data[offset + 12],
      boundId: data[offset + 13],
      cameraMode: data[offset + 14],
      cameraZoom: data[offset + 15],
      unknown1: data[offset + 16],
      visibility: data[offset + 17],
      backgroundId: data[offset + 18],
      unknown2: data[offset + 19],
      cameraTrack: data[offset + 20],
      unknown3: data[offset + 21],
      music: data[offset + 22],
      sfxMode: data[offset + 23],
      type: data[offset + 25],
      raw: data.slice(offset, offset + ZONE_RECORD_BYTES),
    });
  }
  return zones;
}

export function updateMiyamotoZone(area, zoneIndex, changes) {
  if (!Array.isArray(area?.zones) || !Number.isInteger(zoneIndex) ||
      zoneIndex < 0 || zoneIndex >= area.zones.length || !changes || typeof changes !== "object") {
    throw new Error("Select a zone from the current area first.");
  }
  const zone = area.zones[zoneIndex];
  const rawByte = (offset) => zone.raw?.[offset] ?? 0;
  const sourceVisibility = zone.visibility ?? rawByte(17);
  const next = {
    x: changes.x ?? zone.x,
    y: changes.y ?? zone.y,
    width: changes.width ?? zone.width,
    height: changes.height ?? zone.height,
    cameraMode: changes.cameraMode ?? zone.cameraMode ?? rawByte(14),
    cameraZoom: changes.cameraZoom ?? zone.cameraZoom ?? rawByte(15),
    cameraTrack: changes.cameraTrack ?? zone.cameraTrack ?? rawByte(20),
    music: changes.music ?? zone.music ?? rawByte(22),
    sfxMode: changes.sfxMode ?? zone.sfxMode ?? rawByte(23),
    type: changes.type ?? zone.type ?? rawByte(25),
    spotlight: changes.spotlight ?? Boolean(sourceVisibility & 0x10),
    fullDark: changes.fullDark ?? Boolean(sourceVisibility & 0x20),
  };
  for (const field of ["x", "y", "width", "height"]) {
    if (!Number.isInteger(next[field]) || next[field] < (field === "width" || field === "height" ? 1 : 0) ||
        next[field] > 0xffff) {
      throw new RangeError(`Zone ${field} must be a whole number from ${field === "width" || field === "height" ? 1 : 0} to 65535.`);
    }
  }
  const cameraModes = new Set([0, 1, 2, 3, 4, 5, 6, 7]);
  const cameraModeChanged = next.cameraMode !== (zone.cameraMode ?? rawByte(14));
  const cameraZoomChanged = next.cameraZoom !== (zone.cameraZoom ?? rawByte(15));
  if (cameraModeChanged && !cameraModes.has(next.cameraMode)) {
    throw new RangeError("Zone camera mode must be one of 0–7.");
  }
  if (cameraModeChanged || cameraZoomChanged) {
    const maxZoomIndex = next.cameraMode === 2 ? 8 : [1, 3, 4, 5].includes(next.cameraMode) ? 9 : 11;
    if (!Number.isInteger(next.cameraZoom) || next.cameraZoom < 0 || next.cameraZoom > maxZoomIndex) {
      throw new RangeError(`Zone camera zoom must be between 0 and ${maxZoomIndex} for this camera mode.`);
    }
  }
  for (const [field, minimum, maximum] of [
    ["cameraTrack", 0, 8], ["music", 0, 255], ["sfxMode", 0, 255], ["type", 0, 255],
  ]) {
    const sourceValue = zone[field] ?? rawByte({ cameraTrack: 20, music: 22, sfxMode: 23, type: 25 }[field]);
    if (next[field] !== sourceValue && (!Number.isInteger(next[field]) || next[field] < minimum || next[field] > maximum)) {
      throw new RangeError(`Zone ${field} must be a whole number from ${minimum} to ${maximum}.`);
    }
  }
  if (typeof next.spotlight !== "boolean" || typeof next.fullDark !== "boolean") {
    throw new TypeError("Zone visibility options must be booleans.");
  }
  next.visibility = (sourceVisibility & ~0x30) | (next.spotlight ? 0x10 : 0) | (next.fullDark ? 0x20 : 0);
  Object.assign(zone, next);
  return zone;
}

export function encodeMiyamotoZones(zones) {
  if (!Array.isArray(zones) || zones.length > 0xffff) {
    throw new Error("The zone list is invalid or too large.");
  }
  const bytes = new Uint8Array(zones.length * ZONE_RECORD_BYTES);
  const view = new DataView(bytes.buffer);
  zones.forEach((zone, index) => {
    if (!(zone.raw instanceof Uint8Array) || zone.raw.length !== ZONE_RECORD_BYTES) {
      throw new Error(`Zone ${index + 1} has no preserved source record.`);
    }
    const offset = index * ZONE_RECORD_BYTES;
    bytes.set(zone.raw, offset);
    for (const [field, fieldOffset, minimum] of [
      ["x", 0, 0], ["y", 2, 0], ["width", 4, 1], ["height", 6, 1],
    ]) {
      const value = zone[field];
      if (!Number.isInteger(value) || value < minimum || value > 0xffff) {
        throw new RangeError(`Zone ${field} must be a whole number from ${minimum} to 65535.`);
      }
      view.setUint16(offset + fieldOffset, value, false);
    }
    const byteFields = [
      ["cameraMode", 14, 0, 255],
      ["cameraZoom", 15, 0, 255],
      ["cameraTrack", 20, 0, 255],
      ["music", 22, 0, 255],
      ["sfxMode", 23, 0, 255],
      ["visibility", 17, 0, 255],
      ["type", 25, 0, 255],
    ];
    for (const [field, byteOffset, minimum, maximum] of byteFields) {
      const value = zone[field] ?? zone.raw[byteOffset];
      if (!Number.isInteger(value) || value < minimum || value > maximum) {
        throw new RangeError(`Zone ${field} must be a whole number from ${minimum} to ${maximum}.`);
      }
      bytes[offset + byteOffset] = value;
    }
  });
  return bytes;
}

export function parseMiyamotoEntrances(bytes, areaNumber = 1) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const recordBytes = 24;
  if (data.length % recordBytes !== 0) {
    throw new Error(`Area ${areaNumber} entrance block has an invalid record length.`);
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const entrances = [];
  for (let offset = 0; offset < data.length; offset += recordBytes) {
    entrances.push({
      id: data[offset + 8],
      x: view.getUint16(offset, false),
      y: view.getUint16(offset + 2, false),
      cameraX: view.getInt16(offset + 4, false),
      cameraY: view.getInt16(offset + 6, false),
      destinationArea: data[offset + 9],
      destinationEntrance: data[offset + 10],
      type: data[offset + 11],
      players: data[offset + 12],
      zoneId: data[offset + 13],
      playerDistance: data[offset + 15],
      settings: view.getUint16(offset + 16, false),
      otherId: data[offset + 18],
      coinOrder: data[offset + 19],
      pathId: data[offset + 20],
      pathNodeIndex: data[offset + 21],
      transition: data[offset + 22],
      raw: data.slice(offset, offset + recordBytes),
    });
  }
  return entrances;
}

export function updateMiyamotoEntrance(area, entranceIndex, changes) {
  if (!Array.isArray(area?.entrances) || !Number.isInteger(entranceIndex) ||
      entranceIndex < 0 || entranceIndex >= area.entrances.length || !changes || typeof changes !== "object") {
    throw new Error("Select an entrance from the current area first.");
  }
  const entrance = area.entrances[entranceIndex];
  const next = { ...entrance, ...changes };
  const ranges = {
    x: [0, 0xffff], y: [0, 0xffff],
    cameraX: [-0x8000, 0x7fff], cameraY: [-0x8000, 0x7fff],
    destinationArea: [0, 0xff], destinationEntrance: [0, 0xff],
    type: [0, 0xff], players: [0, 0xff], playerDistance: [0, 0xff],
    settings: [0, 0xffff], otherId: [0, 0xff], coinOrder: [0, 0xff],
    pathId: [0, 0xff], pathNodeIndex: [0, 0xff], transition: [0, 0xff],
  };
  for (const [field, [minimum, maximum]] of Object.entries(ranges)) {
    if (!Number.isInteger(next[field]) || next[field] < minimum || next[field] > maximum) {
      throw new RangeError(`Entrance ${field} must be a whole number from ${minimum} to ${maximum}.`);
    }
  }
  if (Array.isArray(area.zones) && area.zones.length) {
    const nearest = area.zones.reduce((best, zone) => {
      if (best.inside) return best;
      const left = zone.x;
      const top = zone.y;
      const right = left + zone.width;
      const bottom = top + zone.height;
      const dx = entrance.x < left ? left - entrance.x : entrance.x > right ? entrance.x - right : 0;
      const dy = entrance.y < top ? top - entrance.y : entrance.y > bottom ? entrance.y - bottom : 0;
      const distance = Math.hypot(dx, dy);
      if (distance === 0) return { zone, distance, inside: true };
      return distance < best.distance ? { zone, distance, inside: false } : best;
    }, { zone: null, distance: Infinity, inside: false });
    if (nearest.zone) next.zoneId = nearest.zone.zoneId;
  }
  Object.assign(entrance, Object.fromEntries(Object.keys(ranges).map((field) => [field, next[field]])));
  if (next.zoneId !== undefined) entrance.zoneId = next.zoneId;
  return entrance;
}

export function addMiyamotoEntrance(area) {
  if (!Array.isArray(area?.entrances) || !Array.isArray(area?.zones)) {
    throw new Error("Open a parsed area before adding an entrance.");
  }
  if (area.entrances.length >= 256) {
    throw new RangeError("An area cannot contain more than 256 entrance IDs.");
  }
  const usedIds = new Set(area.entrances.map((entrance) => entrance.id));
  let id = 0;
  while (usedIds.has(id) && id <= 255) id += 1;
  if (id > 255) throw new RangeError("No unused 8-bit entrance ID is available.");
  const zone = area.zones[0];
  const x = zone ? Math.min(0xffff, zone.x + Math.min(16, Math.max(0, zone.width - 1))) : 0;
  const y = zone ? Math.min(0xffff, zone.y + Math.min(16, Math.max(0, zone.height - 1))) : 0;
  const raw = new Uint8Array(24);
  raw[8] = id;
  raw[13] = zone?.zoneId ?? 0;
  const entrance = {
    id, x, y, cameraX: 0, cameraY: 0,
    destinationArea: Number.isInteger(area.areaNumber) ? area.areaNumber : 1,
    destinationEntrance: 0, type: 0, players: 1,
    zoneId: zone?.zoneId ?? 0, playerDistance: 0, settings: 0,
    otherId: 0, coinOrder: 0, pathId: 0, pathNodeIndex: 0, transition: 0, raw,
  };
  area.entrances.push(entrance);
  return entrance;
}

export function deleteMiyamotoEntrance(level, area, entranceIndex) {
  if (!Array.isArray(level?.areas) || !Array.isArray(area?.entrances) ||
      !Number.isInteger(entranceIndex) || entranceIndex < 0 || entranceIndex >= area.entrances.length) {
    throw new Error("Select an entrance from the current area first.");
  }
  const entrance = area.entrances[entranceIndex];
  const referenced = level.areas.some((sourceArea) => sourceArea.entrances?.some((candidate) =>
    candidate !== entrance && candidate.destinationArea === area.areaNumber &&
    candidate.destinationEntrance === entrance.id));
  if (referenced) {
    throw new Error(`Entrance ${entrance.id} is a destination for another entrance. Redirect those entrances first.`);
  }
  area.entrances.splice(entranceIndex, 1);
  return entrance;
}

export function encodeMiyamotoEntrances(entrances) {
  if (!Array.isArray(entrances) || entrances.length > 0xffff) {
    throw new Error("The entrance list is invalid or too large.");
  }
  const recordBytes = 24;
  const bytes = new Uint8Array(entrances.length * recordBytes);
  const view = new DataView(bytes.buffer);
  const ids = new Set();
  entrances.forEach((entrance, index) => {
    if (!(entrance.raw instanceof Uint8Array) || entrance.raw.length !== recordBytes) {
      throw new Error(`Entrance ${index + 1} has no preserved source record.`);
    }
    const offset = index * recordBytes;
    const id = checkedU8(entrance.id, "Entrance ID");
    if (ids.has(id)) throw new Error(`Entrance ID ${id} is duplicated.`);
    ids.add(id);
    bytes.set(entrance.raw, offset);
    view.setUint16(offset, checkedU16(entrance.x, "Entrance X"), false);
    view.setUint16(offset + 2, checkedU16(entrance.y, "Entrance Y"), false);
    view.setInt16(offset + 4, checkedI16(entrance.cameraX, "Entrance camera X"), false);
    view.setInt16(offset + 6, checkedI16(entrance.cameraY, "Entrance camera Y"), false);
    for (const [field, byteOffset] of [
      ["id", 8], ["destinationArea", 9], ["destinationEntrance", 10], ["type", 11],
      ["players", 12], ["zoneId", 13], ["playerDistance", 15], ["otherId", 18],
      ["coinOrder", 19], ["pathId", 20], ["pathNodeIndex", 21], ["transition", 22],
    ]) {
      bytes[offset + byteOffset] = checkedU8(entrance[field], `Entrance ${field}`);
    }
    view.setUint16(offset + 16, checkedU16(entrance.settings, "Entrance settings"), false);
    bytes[offset + 8] = id;
  });
  return bytes;
}

export function readMiyamotoEventFlags(area) {
  const bytes = area?.eventOptions;
  if (!(bytes instanceof Uint8Array) || bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const firstWord = view.getUint32(0, false);
  const secondWord = view.getUint32(4, false);
  return Array.from({ length: 64 }, (_, bit) => {
    const word = bit < 32 ? firstWord : secondWord;
    return Boolean(word & (1 << (bit % 32)));
  });
}

export function updateMiyamotoEventFlag(area, bit, enabled) {
  if (!(area?.eventOptions instanceof Uint8Array) || area.eventOptions.length < 24) {
    throw new Error("This area has no complete 24-byte options block for event flags.");
  }
  if (!Number.isInteger(bit) || bit < 0 || bit > 63 || typeof enabled !== "boolean") {
    throw new RangeError("Event flag must be an integer from 0 to 63 and have a boolean state.");
  }
  const updated = area.eventOptions.slice();
  const wordOffset = bit < 32 ? 0 : 4;
  const mask = (1 << (bit % 32)) >>> 0;
  const view = new DataView(updated.buffer);
  const current = view.getUint32(wordOffset, false);
  view.setUint32(wordOffset, enabled ? (current | mask) >>> 0 : (current & ~mask) >>> 0, false);
  area.eventOptions = updated;
  return readMiyamotoEventFlags(area);
}

export function encodeMiyamotoSprites(sprites) {
  if (!Array.isArray(sprites) || sprites.length > 0xffff) {
    throw new Error("The sprite list is invalid or too large.");
  }
  const bytes = new Uint8Array(sprites.length * 24 + 4);
  const view = new DataView(bytes.buffer);
  sprites.forEach((sprite, index) => {
    const offset = index * 24;
    const raw = sprite.raw instanceof Uint8Array && sprite.raw.length === 24
      ? sprite.raw
      : new Uint8Array(24);
    bytes.set(raw, offset);
    view.setUint16(offset, checkedU16(sprite.type, "Sprite ID"), false);
    view.setUint16(offset + 2, checkedU16(sprite.x, "Sprite X"), false);
    view.setUint16(offset + 4, checkedU16(sprite.y, "Sprite Y"), false);
    bytes[offset + 16] = checkedU8(sprite.zoneId ?? 0, "Sprite zone ID");
    bytes[offset + 17] = checkedU8(sprite.layer ?? 0, "Sprite layer");
    bytes[offset + 20] = checkedU8(sprite.initialState ?? 0, "Sprite initial state");
  });
  return bytes;
}

export function parseMiyamotoPaths(pathBytes, nodeBytes, areaNumber = 1) {
  const pathData = pathBytes instanceof Uint8Array ? pathBytes : new Uint8Array(pathBytes);
  const nodeData = nodeBytes instanceof Uint8Array ? nodeBytes : new Uint8Array(nodeBytes);
  if (pathData.length % 12 !== 0 || nodeData.length % 20 !== 0) {
    throw new Error(`Area ${areaNumber} path blocks have invalid record lengths.`);
  }
  const pathView = new DataView(pathData.buffer, pathData.byteOffset, pathData.byteLength);
  const nodeView = new DataView(nodeData.buffer, nodeData.byteOffset, nodeData.byteLength);
  const nodeCount = nodeData.length / 20;
  const paths = [];
  for (let offset = 0; offset < pathData.length; offset += 12) {
    const start = pathView.getUint16(offset + 2, false);
    const count = pathView.getUint16(offset + 4, false);
    if (start + count > nodeCount) {
      throw new Error(`Area ${areaNumber} path ${pathData[offset]} references nodes outside the node block.`);
    }
    const nodes = [];
    for (let index = 0; index < count; index += 1) {
      const nodeOffset = (start + index) * 20;
      nodes.push({
        id: `${areaNumber}-path-${pathData[offset]}-node-${index}`,
        pathId: pathData[offset],
        nodeIndex: index,
        x: nodeView.getUint16(nodeOffset, false),
        y: nodeView.getUint16(nodeOffset + 2, false),
        speed: nodeView.getFloat32(nodeOffset + 4, false),
        acceleration: nodeView.getFloat32(nodeOffset + 8, false),
        delay: nodeView.getInt16(nodeOffset + 12, false),
        raw: nodeData.slice(nodeOffset, nodeOffset + 20),
      });
    }
    paths.push({
      id: pathData[offset],
      unknown: pathData[offset + 1],
      loops: pathView.getUint16(offset + 6, false) === 2,
      nodes,
      raw: pathData.slice(offset, offset + 12),
    });
  }
  return paths;
}

export function encodeMiyamotoPaths(paths) {
  if (!Array.isArray(paths) || paths.length > 0xffff) {
    throw new Error("The path list is invalid or too large.");
  }
  const nodeCount = paths.reduce((count, path) => count + (Array.isArray(path.nodes) ? path.nodes.length : 0), 0);
  if (nodeCount > 0xffff) throw new Error("The path node table exceeds the 16-bit index limit.");
  const pathBytes = new Uint8Array(paths.length * 12);
  const nodeBytes = new Uint8Array(nodeCount * 20);
  const pathView = new DataView(pathBytes.buffer);
  const nodeView = new DataView(nodeBytes.buffer);
  let nodeStart = 0;
  paths.forEach((path, pathIndex) => {
    if (!Array.isArray(path.nodes)) throw new Error(`Path ${pathIndex + 1} has an invalid node list.`);
    const pathOffset = pathIndex * 12;
    const rawPath = path.raw instanceof Uint8Array && path.raw.length === 12 ? path.raw : new Uint8Array(12);
    pathBytes.set(rawPath, pathOffset);
    pathBytes[pathOffset] = checkedU8(path.id, "Path ID");
    pathBytes[pathOffset + 1] = checkedU8(path.unknown ?? 0, "Path unknown value");
    pathView.setUint16(pathOffset + 2, checkedU16(nodeStart, "Path node start"), false);
    pathView.setUint16(pathOffset + 4, checkedU16(path.nodes.length, "Path node count"), false);
    pathView.setUint16(pathOffset + 6, path.loops ? 2 : 0, false);
    for (const node of path.nodes) {
      const nodeOffset = nodeStart * 20;
      const rawNode = node.raw instanceof Uint8Array && node.raw.length === 20 ? node.raw : new Uint8Array(20);
      nodeBytes.set(rawNode, nodeOffset);
      nodeView.setUint16(nodeOffset, checkedU16(node.x, "Path node X"), false);
      nodeView.setUint16(nodeOffset + 2, checkedU16(node.y, "Path node Y"), false);
      if (node.speed !== undefined) {
        if (!Number.isFinite(Number(node.speed)) || !Number.isFinite(Math.fround(Number(node.speed)))) {
          throw new RangeError("Path node speed must be a finite 32-bit float.");
        }
        nodeView.setFloat32(nodeOffset + 4, Number(node.speed), false);
      }
      if (node.acceleration !== undefined) {
        if (!Number.isFinite(Number(node.acceleration)) || !Number.isFinite(Math.fround(Number(node.acceleration)))) {
          throw new RangeError("Path node acceleration must be a finite 32-bit float.");
        }
        nodeView.setFloat32(nodeOffset + 8, Number(node.acceleration), false);
      }
      if (node.delay !== undefined) nodeView.setInt16(nodeOffset + 12, checkedI16(node.delay, "Path node delay"), false);
      nodeStart += 1;
    }
  });
  return { pathBytes, nodeBytes };
}

export function parseMiyamotoLayer(bytes, areaNumber, layerNumber) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const objects = [];
  for (let offset = 0; offset + LAYER_RECORD_BYTES <= data.length; offset += LAYER_RECORD_BYTES) {
    const packedType = view.getUint16(offset, false);
    if (packedType === 0xffff) break;
    objects.push({
      id: `${areaNumber}-${layerNumber}-${objects.length}`,
      tileset: (packedType >>> 12) & 3,
      type: packedType & 0xff,
      x: view.getInt16(offset + 2, false),
      y: view.getInt16(offset + 4, false),
      width: view.getUint16(offset + 6, false),
      height: view.getUint16(offset + 8, false),
      data: data[offset + 10],
      reserved: data.slice(offset + 11, offset + 16),
    });
  }
  return objects;
}

export function encodeMiyamotoLayer(objects) {
  if (!Array.isArray(objects) || objects.length > 100_000) {
    throw new Error("The layer object list is invalid or too large.");
  }
  const bytes = new Uint8Array(objects.length * LAYER_RECORD_BYTES + 2);
  const view = new DataView(bytes.buffer);
  objects.forEach((object, index) => {
    const offset = index * LAYER_RECORD_BYTES;
    const tileset = checkedU16(object.tileset, "Tileset index");
    if (tileset > 3) throw new RangeError("Tileset index must be from 0 to 3.");
    const type = checkedU16(object.type, "Object type");
    if (type > 0xff) throw new RangeError("Object type must be from 0 to 255.");
    view.setUint16(offset, (tileset << 12) | type, false);
    view.setInt16(offset + 2, checkedI16(object.x, "Object X"), false);
    view.setInt16(offset + 4, checkedI16(object.y, "Object Y"), false);
    view.setUint16(offset + 6, checkedU16(object.width, "Object width"), false);
    view.setUint16(offset + 8, checkedU16(object.height, "Object height"), false);
    view.setUint8(offset + 10, checkedU16(object.data, "Object data"));
    const reserved = object.reserved instanceof Uint8Array ? object.reserved : new Uint8Array(object.reserved || 0);
    bytes.set(reserved.subarray(0, 5), offset + 11);
  });
  bytes[objects.length * LAYER_RECORD_BYTES] = 0xff;
  bytes[objects.length * LAYER_RECORD_BYTES + 1] = 0xff;
  return bytes;
}

export function nudgeMiyamotoPlacement(object, dx, dy, mode = "objects", amount = 1) {
  if (!object || !["objects", "sprites", "paths"].includes(mode)) {
    throw new Error("Select a course object, sprite, or path node to move.");
  }
  if (![dx, dy, amount].every(Number.isFinite) || ![dx, dy, amount].every(Number.isInteger) ||
      Math.abs(dx) > 1 || Math.abs(dy) > 1 || amount < 1) {
    throw new TypeError("Keyboard movement must use integer directions and a positive whole step.");
  }
  const minimum = mode === "objects" ? -32768 : 0;
  const maximum = mode === "objects" ? 32767 : 65535;
  object.x = Math.max(minimum, Math.min(maximum, object.x + dx * amount));
  object.y = Math.max(minimum, Math.min(maximum, object.y + dy * amount));
  return object;
}

export function moveMiyamotoPlacements(placements, dx, dy, mode = "objects") {
  if (!Array.isArray(placements) || !placements.length || placements.length > 100_000 ||
      !["objects", "sprites", "paths"].includes(mode)) {
    throw new Error("Select a valid group of course objects, sprites, or path nodes to move.");
  }
  const offsetX = Number(dx);
  const offsetY = Number(dy);
  if (![offsetX, offsetY].every(Number.isInteger)) {
    throw new TypeError("Group movement must use whole stored-coordinate units.");
  }
  const minimum = mode === "objects" ? -0x8000 : 0;
  const maximum = mode === "objects" ? 0x7fff : 0xffff;
  const seen = new Set();
  const moved = placements.map((placement) => {
    if (!placement || seen.has(placement) || !Number.isInteger(placement.x) || !Number.isInteger(placement.y)) {
      throw new Error("Every selected placement must be unique and have valid integer coordinates.");
    }
    seen.add(placement);
    const x = placement.x + offsetX;
    const y = placement.y + offsetY;
    if (x < minimum || x > maximum || y < minimum || y > maximum) {
      throw new RangeError(`All selected ${mode} coordinates must stay between ${minimum} and ${maximum}; no placements were moved.`);
    }
    return { placement, x, y };
  });
  for (const { placement, x, y } of moved) {
    placement.x = x;
    placement.y = y;
  }
  return placements;
}

export function moveMiyamotoSpritesToLayer(area, sprites, targetLayer) {
  if (!Array.isArray(area?.sprites) || !Array.isArray(sprites) || !sprites.length) {
    throw new Error("Select one or more sprites before changing their layer.");
  }
  if (!Number.isInteger(targetLayer) || targetLayer < 0 || targetLayer > 2) {
    throw new RangeError("Sprite layer must be 0, 1, or 2.");
  }
  const selected = new Set(sprites);
  if (selected.size !== sprites.length || sprites.some((sprite) => !area.sprites.includes(sprite))) {
    throw new Error("Every selected sprite must belong to the current area.");
  }
  for (const sprite of selected) sprite.layer = targetLayer;
  return [...selected];
}

export function moveMiyamotoObjectsToLayer(area, sourceLayer, targetLayer, objects) {
  if (!Array.isArray(area?.layers) || !Number.isInteger(sourceLayer) || sourceLayer < 0 || sourceLayer > 2 ||
      !Array.isArray(area.layers[sourceLayer]) || !Array.isArray(objects) || !objects.length) {
    throw new Error("Select one or more course objects before changing their layer.");
  }
  if (!Number.isInteger(targetLayer) || targetLayer < 0 || targetLayer > 2 ||
      !Array.isArray(area.layers[targetLayer])) {
    throw new RangeError("Course object layer must be 0, 1, or 2.");
  }
  const selected = new Set(objects);
  const source = area.layers[sourceLayer];
  const destination = area.layers[targetLayer];
  if (selected.size !== objects.length || objects.some((object) => !source.includes(object))) {
    throw new Error("Every selected course object must belong to the current layer.");
  }
  if (sourceLayer === targetLayer) return [...selected];
  if (destination.length + selected.size > 100_000) {
    throw new RangeError("The destination layer would exceed 100,000 course objects.");
  }
  const moved = source.filter((object) => selected.has(object));
  area.layers[sourceLayer] = source.filter((object) => !selected.has(object));
  area.layers[targetLayer] = [...destination, ...moved];
  const areaNumber = Number.isInteger(area.areaNumber) ? area.areaNumber : 0;
  area.layers[sourceLayer].forEach((object, index) => { object.id = `${areaNumber}-${sourceLayer}-${index}`; });
  area.layers[targetLayer].forEach((object, index) => { object.id = `${areaNumber}-${targetLayer}-${index}`; });
  return moved;
}

export function setMiyamotoObjectDimensions(area, objects, width, height) {
  if (!Array.isArray(area?.layers) || !Array.isArray(objects) || !objects.length) {
    throw new Error("Select one or more course objects before changing their size.");
  }
  if (![width, height].every((value) => Number.isInteger(value) && value >= 0 && value <= 0xffff)) {
    throw new RangeError("Course object width and height must be whole numbers from 0 to 65535.");
  }
  const selected = new Set(objects);
  const allObjects = area.layers.flat();
  if (selected.size !== objects.length || objects.some((object) => !allObjects.includes(object))) {
    throw new Error("Every selected course object must belong to the current area.");
  }
  for (const object of selected) {
    object.width = width;
    object.height = height;
  }
  return [...selected];
}

export function setMiyamotoSpritesInitialState(area, sprites, initialState) {
  if (!Array.isArray(area?.sprites) || !Array.isArray(sprites) || !sprites.length) {
    throw new Error("Select one or more sprites before changing their initial state.");
  }
  if (!Number.isInteger(initialState) || initialState < 0 || initialState > 255) {
    throw new RangeError("Sprite initial state must be a whole number from 0 to 255.");
  }
  const selected = new Set(sprites);
  if (selected.size !== sprites.length || sprites.some((sprite) => !area.sprites.includes(sprite))) {
    throw new Error("Every selected sprite must belong to the current area.");
  }
  for (const sprite of selected) sprite.initialState = initialState;
  return [...selected];
}

export function setMiyamotoSpritesZoneId(area, sprites, zoneId) {
  if (!Array.isArray(area?.sprites) || !Array.isArray(sprites) || !sprites.length) {
    throw new Error("Select one or more sprites before changing their zone ID.");
  }
  if (!Number.isInteger(zoneId) || zoneId < 0 || zoneId > 255) {
    throw new RangeError("Sprite zone ID must be a whole number from 0 to 255.");
  }
  const selected = new Set(sprites);
  if (selected.size !== sprites.length || sprites.some((sprite) => !area.sprites.includes(sprite))) {
    throw new Error("Every selected sprite must belong to the current area.");
  }
  for (const sprite of selected) sprite.zoneId = zoneId;
  return [...selected];
}

export function selectMiyamotoShapesInRect(shapes, start, end, baseSelection = []) {
  if (!Array.isArray(shapes) || !Array.isArray(baseSelection) ||
      ![start?.x, start?.y, end?.x, end?.y].every(Number.isFinite)) {
    throw new TypeError("Marquee selection needs valid canvas points and shape lists.");
  }
  const left = Math.min(start.x, end.x);
  const right = Math.max(start.x, end.x);
  const top = Math.min(start.y, end.y);
  const bottom = Math.max(start.y, end.y);
  const selected = new Map(
    baseSelection.filter((object) => object && object.id != null).map((object) => [object.id, object]),
  );
  for (const shape of shapes) {
    const object = shape?.object;
    if (!object || object.id == null ||
        ![shape.x, shape.y, shape.w, shape.h].every(Number.isFinite) ||
        shape.w < 0 || shape.h < 0) continue;
    const shapeRight = shape.x + shape.w;
    const shapeBottom = shape.y + shape.h;
    if (shape.x <= right && shapeRight >= left && shape.y <= bottom && shapeBottom >= top) {
      selected.set(object.id, object);
    }
  }
  return [...selected.values()];
}

export function removeMiyamotoPlacements(area, layerNumber, mode, placements) {
  if (!area || !["objects", "sprites", "paths"].includes(mode) || !Array.isArray(placements) || !placements.length) {
    throw new Error("Select one or more course objects, sprites, or path nodes to delete.");
  }
  const selected = new Set(placements);
  if (selected.size !== placements.length) throw new Error("The selected placement list contains duplicates.");
  let collections;
  if (mode === "objects") {
    if (!Number.isInteger(layerNumber) || !Array.isArray(area.layers?.[layerNumber])) {
      throw new Error("Select a valid object layer before deleting placements.");
    }
    collections = [area.layers[layerNumber]];
  } else if (mode === "sprites") {
    if (!Array.isArray(area.sprites)) throw new Error("This area has no editable sprite list.");
    collections = [area.sprites];
  } else {
    if (!Array.isArray(area.paths)) throw new Error("This area has no editable path list.");
    collections = area.paths.map((path) => path.nodes);
  }
  const available = new Set(collections.flat());
  if (placements.some((placement) => !available.has(placement))) {
    throw new Error("Every selected placement must belong to the current area, layer, and mode.");
  }
  if (mode === "paths") {
    for (const path of area.paths) {
      path.nodes = path.nodes.filter((node) => !selected.has(node));
      path.nodes.forEach((node, index) => {
        node.pathId = path.id;
        node.nodeIndex = index;
        node.id = `${area.areaNumber}-path-${path.id}-node-${index}`;
      });
    }
    area.paths = area.paths.filter((path) => path.nodes.length > 0);
  } else {
    const collection = collections[0];
    for (let index = collection.length - 1; index >= 0; index -= 1) {
      if (selected.has(collection[index])) collection.splice(index, 1);
    }
  }
  return placements;
}

export function duplicateMiyamotoPlacements(area, layerNumber, mode, selected, count = 1, dx = 1, dy = 0) {
  const sources = Array.isArray(selected) ? selected : [selected];
  const copiesToMake = Number(count);
  const offsetX = Number(dx);
  const offsetY = Number(dy);
  if (!["objects", "sprites", "paths"].includes(mode) || !area) {
    throw new Error("Select an area and an editable course-object, sprite, or path mode.");
  }
  if (!Number.isInteger(copiesToMake) || copiesToMake < 1 || copiesToMake > 500) {
    throw new RangeError("Choose between 1 and 500 placement copies.");
  }
  if (copiesToMake * sources.length > 100_000) {
    throw new RangeError("A single duplicate action is limited to 100,000 total placements.");
  }
  if (![offsetX, offsetY].every(Number.isInteger)) {
    throw new TypeError("Placement offsets must be whole stored-coordinate units.");
  }
  if (!sources.length || sources.length > 100_000 || new Set(sources).size !== sources.length || sources.some((source) => !source)) {
    throw new Error("Choose a non-empty group of unique placements to duplicate.");
  }
  const coordinateMin = mode === "objects" ? -0x8000 : 0;
  const coordinateMax = mode === "objects" ? 0x7fff : 0xffff;

  if (mode === "paths") {
    if (!Array.isArray(area.paths)) throw new Error("This area has no editable paths.");
    const plans = sources.map((source) => {
      const path = area.paths.find((candidate) => candidate.id === source.pathId);
      const sourceIndex = path?.nodes?.indexOf(source) ?? -1;
      if (!path || sourceIndex < 0) throw new Error("Every selected path node must belong to this area.");
      const copies = Array.from({ length: copiesToMake }, (_, index) => {
        const multiplier = index + 1;
        const x = source.x + offsetX * multiplier;
        const y = source.y + offsetY * multiplier;
        checkedU16(x, "Duplicated path X");
        checkedU16(y, "Duplicated path Y");
        return {
          ...structuredClone(source),
          x,
          y,
          raw: source.raw instanceof Uint8Array ? source.raw.slice() : new Uint8Array(20),
        };
      });
      return { path, sourceIndex, copies };
    });
    for (const path of new Set(plans.map((plan) => plan.path))) {
      const addedCount = plans.filter((plan) => plan.path === path).reduce((sum, plan) => sum + plan.copies.length, 0);
      if (path.nodes.length + addedCount > 0xffff) throw new Error("This path would exceed the 16-bit node limit.");
    }
    for (const plan of [...plans].sort((left, right) => right.sourceIndex - left.sourceIndex)) {
      plan.path.nodes.splice(plan.sourceIndex + 1, 0, ...plan.copies);
    }
    for (const path of new Set(plans.map((plan) => plan.path))) {
      path.nodes.forEach((node, index) => {
        node.pathId = path.id;
        node.nodeIndex = index;
        node.id = `${area.areaNumber}-path-${path.id}-node-${index}`;
      });
    }
    return plans.flatMap((plan) => plan.copies);
  }

  if (mode === "sprites" && !Array.isArray(area.sprites)) {
    throw new Error("This area has no editable sprite list.");
  }
  if (mode === "objects" && (!Number.isInteger(layerNumber) || !Array.isArray(area.layers?.[layerNumber]))) {
    throw new Error("Select a valid object layer before duplicating.");
  }
  const collection = mode === "sprites" ? area.sprites : area.layers[layerNumber];
  const plans = sources.map((source) => {
    const sourceIndex = collection.indexOf(source);
    if (sourceIndex < 0) throw new Error("Every selected placement must belong to the current area and layer.");
    return { source, sourceIndex };
  });
  const maximum = mode === "sprites" ? 0xffff : 100_000;
  if (collection.length + copiesToMake * sources.length > maximum) throw new Error("This placement list would exceed its record limit.");
  const usedIds = new Set(collection.map((entry) => entry.id));
  let nextId = 1;
  const copies = plans.map(({ source, sourceIndex }) => {
    const sourceCopies = Array.from({ length: copiesToMake }, (_, index) => {
      const multiplier = index + 1;
      const x = source.x + offsetX * multiplier;
      const y = source.y + offsetY * multiplier;
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < coordinateMin || x > coordinateMax ||
          y < coordinateMin || y > coordinateMax) {
        throw new RangeError(`Duplicated ${mode} coordinates must stay between ${coordinateMin} and ${coordinateMax}.`);
      }
      let id;
      do {
        id = `${source.id || `${area.areaNumber}-${mode}`}-copy-${nextId++}`;
      } while (usedIds.has(id));
      usedIds.add(id);
      return {
        ...structuredClone(source),
        id,
        x,
        y,
        ...(source.raw instanceof Uint8Array ? { raw: source.raw.slice() } : {}),
        ...(source.reserved instanceof Uint8Array ? { reserved: source.reserved.slice() } : {}),
      };
    });
    return { sourceIndex, sourceCopies };
  });
  for (const plan of [...copies].sort((left, right) => right.sourceIndex - left.sourceIndex)) {
    collection.splice(plan.sourceIndex + 1, 0, ...plan.sourceCopies);
  }
  const result = copies.flatMap((plan) => plan.sourceCopies);
  return result;
}

export function parseMiyamotoLevel(inputBytes, fileName = "level.szs") {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (bytes.length > MAX_ARCHIVE_BYTES) throw new Error("This browser editor is limited to 512 MiB input files.");
  const entries = extractSarcFile(bytes).map((entry) => ({
    name: entry.name.replace(/\\/g, "/"),
    data: new Uint8Array(entry.data),
  }));
  const entryByPath = new Map(entries.map((entry) => [entry.name, entry]));
  const areas = [];
  for (let areaNumber = 1; areaNumber <= 4; areaNumber += 1) {
    const coursePath = `course/course${areaNumber}.bin`;
    const courseEntry = entryByPath.get(coursePath);
    if (!courseEntry) {
      if (areaNumber === 1) throw new Error("No course/course1.bin was found. Choose an NSMBU/NSLU level SZS, not a tileset or game archive.");
      break;
    }
    const courseBlocks = parseCourse(courseEntry.data, areaNumber);
    const layers = [];
    for (let layerNumber = 0; layerNumber < 3; layerNumber += 1) {
      const path = `course/course${areaNumber}_bgdatL${layerNumber}.bin`;
      const entry = entryByPath.get(path);
      layers.push(entry ? parseMiyamotoLayer(entry.data, areaNumber, layerNumber) : []);
    }
    const spriteBlock = courseBlocks[7].size
      ? courseEntry.data.subarray(courseBlocks[7].offset, courseBlocks[7].offset + courseBlocks[7].size)
      : new Uint8Array();
    const sprites = parseMiyamotoSprites(spriteBlock, areaNumber);
    const getBlockBytes = (index) => courseBlocks[index].size
      ? courseEntry.data.subarray(courseBlocks[index].offset, courseBlocks[index].offset + courseBlocks[index].size)
      : new Uint8Array();
    const cameraBounds = parseMiyamotoBounds(getBlockBytes(2), areaNumber);
    const paths = parseMiyamotoPaths(getBlockBytes(13), getBlockBytes(14), areaNumber);
    const zones = parseMiyamotoZones(getBlockBytes(9), areaNumber);
    const entrances = parseMiyamotoEntrances(getBlockBytes(6), areaNumber);
    const options = getBlockBytes(1);
    areas.push({
      areaNumber,
      coursePath,
      courseSource: courseEntry.data,
      courseBlocks,
      layers,
      cameraBounds,
      sprites,
      paths,
      zones,
      entrances,
      eventOptions: options.length >= 24 ? options.slice() : null,
      rawCourseBlocks: {},
    });
  }
  return { fileName, entries, entryByPath, areas };
}

export function duplicateMiyamotoArea(level, sourceAreaNumber) {
  if (!level?.areas?.length) throw new Error("Open a level with at least one area first.");
  if (level.areas.length >= 4) throw new Error("Miyamoto supports at most four areas in this browser editor.");
  const source = level.areas.find((area) => area.areaNumber === Number(sourceAreaNumber));
  if (!source) throw new Error("Select an existing area to duplicate.");
  const areaNumber = Math.max(...level.areas.map((area) => area.areaNumber)) + 1;
  if (areaNumber > 4) throw new Error("No free area slot is available.");
  const sourceBytes = source.courseSource || level.entryByPath?.get(source.coursePath)?.data;
  if (!(sourceBytes instanceof Uint8Array)) throw new Error("The source area course data is unavailable.");
  const clone = {
    ...source,
    areaNumber,
    coursePath: `course/course${areaNumber}.bin`,
    courseSource: sourceBytes.slice(),
    courseBlocks: source.courseBlocks.map((block) => ({ ...block })),
    layers: source.layers.map((objects, layerNumber) => objects.map((object, index) => ({
      ...object,
      id: `${areaNumber}-${layerNumber}-${index}`,
      reserved: object.reserved instanceof Uint8Array ? object.reserved.slice() : object.reserved,
    }))),
    cameraBounds: (source.cameraBounds || []).map((bound) => ({ ...bound, raw: bound.raw.slice() })),
    sprites: source.sprites.map((sprite, index) => ({
      ...sprite,
      id: `${areaNumber}-sprite-${index}`,
      raw: sprite.raw instanceof Uint8Array ? sprite.raw.slice() : sprite.raw,
    })),
    paths: source.paths.map((path) => ({
      ...path,
      raw: path.raw instanceof Uint8Array ? path.raw.slice() : path.raw,
      nodes: path.nodes.map((node, index) => ({
        ...node,
        id: `${areaNumber}-path-${path.id}-node-${index}`,
        raw: node.raw instanceof Uint8Array ? node.raw.slice() : node.raw,
      })),
    })),
    zones: source.zones.map((zone) => ({ ...zone, raw: zone.raw.slice() })),
    entrances: source.entrances.map((entrance) => ({ ...entrance, raw: entrance.raw.slice() })),
    eventOptions: source.eventOptions?.slice() ?? null,
    rawCourseBlocks: Object.fromEntries(Object.entries(source.rawCourseBlocks || {})
      .map(([index, bytes]) => [index, bytes instanceof Uint8Array ? bytes.slice() : bytes])),
  };
  level.areas.push(clone);
  return clone;
}

export function buildMiyamotoSarc(level) {
  if (!level?.entries || !level?.areas?.length) throw new Error("Open a valid NSMBU/NSLU level first.");
  const updated = new Map(level.entries.map((entry) => [entry.name, entry.data]));
  for (const area of level.areas) {
    if (Array.isArray(area.sprites)) {
      const courseEntry = level.entryByPath.get(area.coursePath);
      const courseSource = area.courseSource || courseEntry?.data;
      if (!(courseSource instanceof Uint8Array)) {
        throw new Error(`Area ${area.areaNumber} has no source course block to rebuild.`);
      }
      const pathBlocks = encodeMiyamotoPaths(area.paths || []);
      const rawCourseBlocks = Object.fromEntries(
        Object.entries(area.rawCourseBlocks || {}).map(([index, bytes]) => [Number(index), bytes]),
      );
      const courseBytes = rebuildCourseBlocks(courseSource, area.courseBlocks, {
        ...rawCourseBlocks,
        2: encodeMiyamotoBounds(area.cameraBounds || []),
        7: encodeMiyamotoSprites(area.sprites),
        8: encodeLoadedSpriteIds(area.sprites),
        9: encodeMiyamotoZones(area.zones || []),
        ...(area.eventOptions instanceof Uint8Array ? { 1: area.eventOptions } : {}),
        6: encodeMiyamotoEntrances(area.entrances || []),
        13: pathBlocks.pathBytes,
        14: pathBlocks.nodeBytes,
      });
      updated.set(area.coursePath, courseBytes);
    }
    for (let layerNumber = 0; layerNumber < 3; layerNumber += 1) {
      const objects = area.layers[layerNumber];
      const path = `course/course${area.areaNumber}_bgdatL${layerNumber}.bin`;
      if (objects.length || updated.has(path)) updated.set(path, encodeMiyamotoLayer(objects));
    }
  }
  const entries = [...updated].map(([name, data]) => ({ name, data }));
  return encodeSarc(entries);
}

function encodeLoadedSpriteIds(sprites) {
  const ids = [...new Set(sprites.map((sprite) => checkedU16(sprite.type, "Sprite ID")))].sort((a, b) => a - b);
  const bytes = new Uint8Array(ids.length * 4);
  const view = new DataView(bytes.buffer);
  ids.forEach((id, index) => view.setUint16(index * 4, id, false));
  return bytes;
}

function rebuildCourseBlocks(courseBytes, sourceBlocks, replacements) {
  const blocks = sourceBlocks.map((block, index) =>
    Object.hasOwn(replacements, index) ? replacements[index] : courseBytes.slice(block.offset, block.offset + block.size));
  const firstBlockOffset = sourceBlocks.reduce((minimum, block) =>
    block.size > 0 ? Math.min(minimum, block.offset) : minimum, courseBytes.length);
  const metadata = firstBlockOffset > COURSE_HEADER_BYTES
    ? courseBytes.slice(COURSE_HEADER_BYTES, firstBlockOffset)
    : new Uint8Array();
  const startOffset = COURSE_HEADER_BYTES + metadata.length;
  const totalLength = startOffset + blocks.reduce((sum, block) => sum + block.length, 0);
  if (totalLength > MAX_ARCHIVE_BYTES) throw new Error("Rebuilt course data exceeds the browser file-size limit.");
  const output = new Uint8Array(totalLength);
  const view = new DataView(output.buffer);
  output.set(metadata, COURSE_HEADER_BYTES);
  let offset = startOffset;
  blocks.forEach((block, index) => {
    const headerOffset = index * 8;
    view.setUint32(headerOffset, block.length ? offset : 0, false);
    view.setUint32(headerOffset + 4, block.length, false);
    output.set(block, offset);
    offset += block.length;
  });
  return output;
}

export function encodeSarc(inputEntries, { defaultAlignment = 4 } = {}) {
  if (!Array.isArray(inputEntries) || inputEntries.length > 0xffff) {
    throw new Error("SARC file table is invalid or too large.");
  }
  const seenNames = new Set();
  const entries = inputEntries.map((entry) => {
    const name = String(entry.name || "").replace(/\\/g, "/");
    if (!name || name.startsWith("/") || name.split("/").some((part) => part === "..")) {
      throw new Error("SARC entry paths must be relative and must not traverse parent folders.");
    }
    if (seenNames.has(name)) throw new Error(`SARC contains duplicate path ${name}.`);
    seenNames.add(name);
    const nameBytes = utf8.encode(name);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || 0);
    const requestedAlignment = Number(entry.alignment || entry.requiredAlignment || defaultAlignment);
    if (!Number.isInteger(requestedAlignment) || requestedAlignment < 4 || requestedAlignment > 0x2000 ||
        (requestedAlignment & (requestedAlignment - 1)) !== 0) {
      throw new Error(`SARC entry ${name} has an invalid alignment; use a power of two from 4 through 0x2000.`);
    }
    return { name, nameBytes, data, hash: sarcNameHash(nameBytes), alignment: requestedAlignment };
  }).sort((left, right) => left.hash - right.hash || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));

  const nameOffsets = new Map();
  let stringBytesLength = 0;
  for (const entry of entries) {
    stringBytesLength = align(stringBytesLength, 4);
    nameOffsets.set(entry.name, stringBytesLength / 4);
    stringBytesLength += entry.nameBytes.length + 1;
  }
  const sfatStart = 0x14;
  const nodeStart = sfatStart + 0x0c;
  const sfntStart = nodeStart + entries.length * 16;
  const stringStart = sfntStart + 8;
  const dataAlignment = Math.max(0x20, defaultAlignment, ...entries.map((entry) => entry.alignment));
  const dataOffset = align(stringStart + stringBytesLength, dataAlignment);
  const dataRanges = [];
  let dataLength = 0;
  for (const entry of entries) {
    dataLength = align(dataLength, entry.alignment);
    const start = dataLength;
    dataLength += entry.data.length;
    dataRanges.push({ start, end: dataLength });
  }
  const output = new Uint8Array(dataOffset + dataLength);
  const view = new DataView(output.buffer);
  output.set(utf8.encode("SARC"), 0);
  view.setUint16(4, 0x14, false);
  view.setUint16(6, 0xfeff, false);
  view.setUint32(8, output.length, false);
  view.setUint32(12, dataOffset, false);
  view.setUint16(16, 0x0100, false);
  view.setUint16(18, 0, false);
  output.set(utf8.encode("SFAT"), sfatStart);
  view.setUint16(sfatStart + 4, 0x0c, false);
  view.setUint16(sfatStart + 6, entries.length, false);
  view.setUint32(sfatStart + 8, 0x65, false);
  output.set(utf8.encode("SFNT"), sfntStart);
  view.setUint16(sfntStart + 4, 8, false);
  view.setUint16(sfntStart + 6, 0, false);

  let nameOffset = 0;
  entries.forEach((entry, index) => {
    const node = nodeStart + index * 16;
    view.setUint32(node, entry.hash, false);
    view.setUint32(node + 4, 0x01000000 | nameOffsets.get(entry.name), false);
    view.setUint32(node + 8, dataRanges[index].start, false);
    view.setUint32(node + 12, dataRanges[index].end, false);
    const absoluteName = stringStart + nameOffsets.get(entry.name) * 4;
    output.set(entry.nameBytes, absoluteName);
    output[absoluteName + entry.nameBytes.length] = 0;
    nameOffset += entry.nameBytes.length + 1;
    output.set(entry.data, dataOffset + dataRanges[index].start);
  });
  return output;
}

export function wrapYaz0Literals(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const output = new Uint8Array(16 + bytes.length + Math.ceil(bytes.length / 8));
  const view = new DataView(output.buffer);
  output.set(utf8.encode("Yaz0"), 0);
  view.setUint32(4, bytes.length, false);
  let inputOffset = 0;
  let outputOffset = 16;
  while (inputOffset < bytes.length) {
    output[outputOffset++] = 0xff;
    const end = Math.min(inputOffset + 8, bytes.length);
    output.set(bytes.subarray(inputOffset, end), outputOffset);
    outputOffset += end - inputOffset;
    inputOffset = end;
  }
  return output.subarray(0, outputOffset);
}

export function rebuildMiyamotoSZS(level) {
  return wrapYaz0Literals(buildMiyamotoSarc(level));
}

function sarcNameHash(bytes) {
  let hash = 0;
  for (const byte of bytes) hash = Math.imul(hash, 0x65) + byte >>> 0;
  return hash;
}
