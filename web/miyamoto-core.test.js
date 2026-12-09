import assert from "node:assert/strict";
import test from "node:test";

import { extractSarcFile } from "./wiiu.js";
import {
  duplicateMiyamotoArea,
  duplicateMiyamotoPlacements,
  encodeMiyamotoLayer,
  encodeMiyamotoPaths,
  encodeMiyamotoSprites,
  encodeMiyamotoZones,
  encodeMiyamotoEntrances,
  encodeSarc,
  parseMiyamotoHexBytes,
  parseMiyamotoLayer,
  parseMiyamotoLevel,
  parseMiyamotoPaths,
  parseMiyamotoSprites,
  rebuildMiyamotoSZS,
  moveMiyamotoPlacements,
  moveMiyamotoObjectsToLayer,
  moveMiyamotoSpritesToLayer,
  setMiyamotoObjectDimensions,
  setMiyamotoSpritesInitialState,
  setMiyamotoSpritesZoneId,
  removeMiyamotoPlacements,
  selectMiyamotoShapesInRect,
  nudgeMiyamotoPlacement,
  wrapYaz0Literals,
  updateMiyamotoRawCourseBlock,
  updateMiyamotoZone,
  updateMiyamotoBounds,
  updateMiyamotoEntrance,
  addMiyamotoEntrance,
  deleteMiyamotoEntrance,
  readMiyamotoEventFlags,
  updateMiyamotoEventFlag,
} from "./miyamoto-core.js";
import {
  readMiyamotoSpriteParameter,
  writeMiyamotoSpriteParameterToGroup,
} from "./miyamoto-sprite-parameters.js";

const sampleObjects = () => [
  { id: "1-0-0", tileset: 2, type: 37, x: -12, y: 48, width: 3, height: 2, data: 6, reserved: new Uint8Array([1, 2, 3, 4, 5]) },
];

function sampleLevelFile() {
  return wrapYaz0Literals(encodeSarc([
    { name: "course/course1.bin", data: new Uint8Array(15 * 8) },
    { name: "course/course1_bgdatL0.bin", data: encodeMiyamotoLayer(sampleObjects()) },
    { name: "course/course1_bgdatL1.bin", data: encodeMiyamotoLayer([]) },
    { name: "content/keep.bin", data: new Uint8Array([7, 8, 9]) },
  ]));
}

function courseWithSprite(sprite) {
  const spriteBlock = encodeMiyamotoSprites([sprite]);
  const loadedIds = new Uint8Array(4);
  new DataView(loadedIds.buffer).setUint16(0, sprite.type, false);
  const course = new Uint8Array(15 * 8 + spriteBlock.length + loadedIds.length);
  const view = new DataView(course.buffer);
  const spriteOffset = 15 * 8;
  const loadedOffset = spriteOffset + spriteBlock.length;
  view.setUint32(7 * 8, spriteOffset, false);
  view.setUint32(7 * 8 + 4, spriteBlock.length, false);
  view.setUint32(8 * 8, loadedOffset, false);
  view.setUint32(8 * 8 + 4, loadedIds.length, false);
  course.set(spriteBlock, spriteOffset);
  course.set(loadedIds, loadedOffset);
  return course;
}

function courseWithUnknownBlock() {
  const bytes = new Uint8Array(15 * 8 + 4);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 15 * 8, false);
  view.setUint32(4, 4, false);
  bytes.set([0x10, 0x20, 0x30, 0x40], 15 * 8);
  return bytes;
}

function courseWithZone() {
  const bytes = new Uint8Array(15 * 8 + 28);
  const view = new DataView(bytes.buffer);
  const zoneOffset = 15 * 8;
  view.setUint32(9 * 8, zoneOffset, false);
  view.setUint32(9 * 8 + 4, 28, false);
  bytes.fill(0x5a, zoneOffset, zoneOffset + 28);
  view.setUint16(zoneOffset, 256, false);
  view.setUint16(zoneOffset + 2, 128, false);
  view.setUint16(zoneOffset + 4, 448, false);
  view.setUint16(zoneOffset + 6, 224, false);
  return bytes;
}

function courseWithZoneAndCameraBounds() {
  const bytes = new Uint8Array(15 * 8 + 56);
  bytes.set(courseWithZone());
  const view = new DataView(bytes.buffer);
  const boundOffset = 15 * 8 + 28;
  view.setUint32(2 * 8, boundOffset, false);
  view.setUint32(2 * 8 + 4, 28, false);
  view.setInt32(boundOffset, 101, false);
  view.setInt32(boundOffset + 4, -202, false);
  view.setInt32(boundOffset + 8, 303, false);
  view.setInt32(boundOffset + 12, -404, false);
  view.setUint16(boundOffset + 16, 0x5a, false);
  view.setUint16(boundOffset + 18, 0xf, false);
  view.setInt16(boundOffset + 20, -12, false);
  view.setInt16(boundOffset + 22, 34, false);
  bytes.set([0x91, 0x82, 0x73, 0x64], boundOffset + 24);
  return bytes;
}

function courseWithEntranceAndOptions() {
  const bytes = new Uint8Array(15 * 8 + 24 + 24);
  const view = new DataView(bytes.buffer);
  const optionsOffset = 15 * 8;
  const entranceOffset = optionsOffset + 24;
  view.setUint32(1 * 8, optionsOffset, false);
  view.setUint32(1 * 8 + 4, 24, false);
  view.setUint32(6 * 8, entranceOffset, false);
  view.setUint32(6 * 8 + 4, 24, false);
  bytes.fill(0x5a, optionsOffset, optionsOffset + 24);
  bytes.fill(0x3c, entranceOffset, entranceOffset + 24);
  view.setUint32(optionsOffset, 0x00000005, false);
  view.setUint32(optionsOffset + 4, 0x80000001, false);
  view.setUint16(entranceOffset, 320, false);
  view.setUint16(entranceOffset + 2, 192, false);
  bytes[entranceOffset + 8] = 7;
  bytes[entranceOffset + 9] = 2;
  bytes[entranceOffset + 10] = 9;
  bytes[entranceOffset + 11] = 3;
  bytes[entranceOffset + 12] = 1;
  bytes[entranceOffset + 22] = 4;
  return bytes;
}

test("encodes and reads Wii U SARC entries with aligned UTF-8 names", () => {
  const sarc = encodeSarc([
    { name: "course/level.bin", data: new Uint8Array([1, 2, 3]) },
    { name: "content/éclair.bin", data: new Uint8Array([4, 5]) },
  ]);
  const entries = extractSarcFile(sarc);
  assert.deepEqual(entries.map((entry) => entry.name).sort(), ["content/éclair.bin", "course/level.bin"]);
  assert.deepEqual([...entries.find((entry) => entry.name === "course/level.bin").data], [1, 2, 3]);
});

test("round-trips Yaz0 literal encoding through the Wii U decoder", () => {
  const raw = new Uint8Array(Array.from({ length: 257 }, (_, index) => index & 0xff));
  assert.deepEqual(extractSarcFile(wrapYaz0Literals(encodeSarc([{ name: "sample.bin", data: raw }])))[0].name, "sample.bin");
});

test("edits unsupported Miyamoto course blocks as validated same-size bytes and rebuilds them", () => {
  const source = encodeSarc([{ name: "course/course1.bin", data: courseWithUnknownBlock() }]);
  const level = parseMiyamotoLevel(source, "block.szs");
  const area = level.areas[0];
  assert.deepEqual([...parseMiyamotoHexBytes("DE AD BE EF")], [0xde, 0xad, 0xbe, 0xef]);
  assert.throws(() => parseMiyamotoHexBytes("A"), /complete hexadecimal/i);
  assert.throws(() => updateMiyamotoRawCourseBlock(area, 0, "00 FF"), /exactly 4 bytes/i);
  assert.throws(() => updateMiyamotoRawCourseBlock(area, 7, "00 00 00 00"), /structured/i);
  updateMiyamotoRawCourseBlock(area, 0, "DE AD BE EF");
  const rebuilt = rebuildMiyamotoSZS(level);
  const reopened = parseMiyamotoLevel(rebuilt, "rebuilt.szs");
  const block = reopened.areas[0].courseBlocks[0];
  assert.deepEqual(
    [...reopened.areas[0].courseSource.subarray(block.offset, block.offset + block.size)],
    [0xde, 0xad, 0xbe, 0xef],
  );
});

test("edits Miyamoto zone bounds while preserving camera, background, and unknown bytes", () => {
  const source = encodeSarc([{ name: "course/course1.bin", data: courseWithZone() }]);
  const level = parseMiyamotoLevel(source, "zone.szs");
  const area = level.areas[0];
  assert.equal(area.zones[0].zoneId, 0x5a);
  assert.equal(area.zones[0].boundId, 0x5a);
  assert.deepEqual(area.zones.map(({ x, y, width, height }) => [x, y, width, height]), [[256, 128, 448, 224]]);
  const before = area.zones[0].raw.slice();
  updateMiyamotoZone(area, 0, { x: 320, y: 192, width: 512, height: 256 });
  assert.throws(() => updateMiyamotoZone(area, 0, { width: 0 }), /whole number/);
  const rebuilt = rebuildMiyamotoSZS(level);
  const reopened = parseMiyamotoLevel(rebuilt, "rebuilt.szs");
  assert.deepEqual(
    reopened.areas[0].zones.map(({ x, y, width, height }) => [x, y, width, height]),
    [[320, 192, 512, 256]],
  );
  assert.equal(reopened.areas[0].zones[0].zoneId, 0x5a);
  assert.equal(reopened.areas[0].zones[0].boundId, 0x5a);
  assert.deepEqual([...reopened.areas[0].zones[0].raw.subarray(8)], [...before.subarray(8)]);
  assert.deepEqual([...encodeMiyamotoZones(area.zones).subarray(8, 28)], [...before.subarray(8)]);
  assert.throws(() => updateMiyamotoZone(area, 1, { x: 0 }), /Select a zone/);
});

test("edits Miyamoto zone camera and visibility settings and rebuilds them", () => {
  const course = courseWithZone();
  const zoneOffset = 15 * 8;
  course[zoneOffset + 14] = 0;
  course[zoneOffset + 15] = 3;
  course[zoneOffset + 16] = 0x77;
  course[zoneOffset + 17] = 0x84;
  course[zoneOffset + 18] = 0x33;
  course[zoneOffset + 19] = 0x66;
  course[zoneOffset + 20] = 1;
  course[zoneOffset + 21] = 0x55;
  course[zoneOffset + 22] = 12;
  course[zoneOffset + 23] = 2;
  course[zoneOffset + 24] = 0x44;
  course[zoneOffset + 25] = 4;
  const level = parseMiyamotoLevel(
    encodeSarc([{ name: "course/course1.bin", data: course }]),
    "zone-camera.szs",
  );
  const area = level.areas[0];
  const zone = area.zones[0];
  assert.deepEqual(
    [zone.cameraMode, zone.cameraZoom, zone.visibility, zone.cameraTrack, zone.music, zone.sfxMode, zone.type],
    [0, 3, 0x84, 1, 12, 2, 4],
  );
  updateMiyamotoZone(area, 0, {
    cameraMode: 3,
    cameraZoom: 8,
    cameraTrack: 2,
    music: 44,
    sfxMode: 5,
    type: 6,
    spotlight: true,
    fullDark: false,
  });
  assert.equal(zone.visibility, 0x94, "unexposed visibility bits remain unchanged");
  assert.throws(() => updateMiyamotoZone(area, 0, { cameraMode: 2, cameraZoom: 9 }), /between 0 and 8/);

  const rebuilt = rebuildMiyamotoSZS(level);
  const reopened = parseMiyamotoLevel(rebuilt, "zone-camera-rebuilt.szs");
  const saved = reopened.areas[0].zones[0];
  assert.deepEqual(
    [saved.cameraMode, saved.cameraZoom, saved.cameraTrack, saved.music, saved.sfxMode, saved.type, saved.visibility],
    [3, 8, 2, 44, 5, 6, 0x94],
  );
  assert.equal(saved.unknown1, 0x77);
  assert.equal(saved.backgroundId, 0x33);
  assert.equal(saved.unknown2, 0x66);
  assert.equal(saved.unknown3, 0x55);
  assert.equal(saved.raw[24], 0x44);
});

test("edits the camera-bound record linked to a zone and preserves padding", () => {
  const level = parseMiyamotoLevel(
    encodeSarc([{ name: "course/course1.bin", data: courseWithZoneAndCameraBounds() }]),
    "camera-bounds.szs",
  );
  const area = level.areas[0];
  assert.equal(area.cameraBounds.length, 1);
  assert.equal(area.cameraBounds[0].id, area.zones[0].boundId);
  assert.deepEqual(
    [
      area.cameraBounds[0].upper,
      area.cameraBounds[0].lower,
      area.cameraBounds[0].upper2,
      area.cameraBounds[0].lower2,
      area.cameraBounds[0].multiplayerZoomAdjust,
      area.cameraBounds[0].upperAdjust,
      area.cameraBounds[0].lowerAdjust,
    ],
    [101, -202, 303, -404, 15, -12, 34],
  );
  updateMiyamotoBounds(area, 0, {
    upper: 111,
    lower: -222,
    upper2: 333,
    lower2: -444,
    multiplayerZoomAdjust: 7,
    upperAdjust: 12,
    lowerAdjust: -34,
  });
  assert.throws(() => updateMiyamotoBounds(area, 0, { multiplayerZoomAdjust: 16 }), /from 0 to 15/);

  const reopened = parseMiyamotoLevel(rebuildMiyamotoSZS(level), "camera-bounds-rebuilt.szs");
  const saved = reopened.areas[0].cameraBounds[0];
  assert.deepEqual(
    [saved.upper, saved.lower, saved.upper2, saved.lower2, saved.multiplayerZoomAdjust, saved.upperAdjust, saved.lowerAdjust],
    [111, -222, 333, -444, 7, 12, -34],
  );
  assert.equal(saved.id, 0x5a);
  assert.deepEqual([...saved.raw.subarray(24)], [0x91, 0x82, 0x73, 0x64]);
  assert.equal(reopened.areas[0].zones[0].boundId, 0x5a);
});

test("edits Miyamoto entrances and 64 event flags without changing adjacent option bytes", () => {
  const source = encodeSarc([{ name: "course/course1.bin", data: courseWithEntranceAndOptions() }]);
  const level = parseMiyamotoLevel(source, "entrance-events.szs");
  const area = level.areas[0];
  const zoneRaw = new Uint8Array(28);
  zoneRaw[12] = 2;
  area.zones = [{ id: 0, zoneId: 2, x: 0, y: 0, width: 500, height: 500, raw: zoneRaw }];
  const originalEntranceBytes = area.entrances[0].raw.slice();
  const originalOptionBytes = area.eventOptions.slice();
  const flags = readMiyamotoEventFlags(area);
  assert.equal(flags[0], true);
  assert.equal(flags[2], true);
  assert.equal(flags[32], true);
  assert.equal(flags[63], true);
  updateMiyamotoEventFlag(area, 31, true);
  updateMiyamotoEventFlag(area, 32, false);
  updateMiyamotoEventFlag(area, 63, false);
  updateMiyamotoEntrance(area, 0, {
    x: 384, y: 256, destinationArea: 4, destinationEntrance: 11,
    type: 5, players: 2, transition: 7,
    cameraX: -120, cameraY: 256, playerDistance: 4, settings: 0x1234,
    otherId: 9, coinOrder: 5, pathId: 6, pathNodeIndex: 7,
  });
  assert.throws(() => updateMiyamotoEventFlag(area, 64, true), /0 to 63/);
  assert.throws(() => updateMiyamotoEntrance(area, 0, { type: 256 }), /0 to 255/);
  assert.throws(() => updateMiyamotoEntrance(area, 0, { cameraX: -32769 }), /-32768 to 32767/);
  const rebuilt = parseMiyamotoLevel(rebuildMiyamotoSZS(level), "rebuilt.szs");
  const reopened = rebuilt.areas[0];
  assert.equal(reopened.entrances[0].x, 384);
  assert.equal(reopened.entrances[0].y, 256);
  assert.equal(reopened.entrances[0].destinationArea, 4);
  assert.equal(reopened.entrances[0].destinationEntrance, 11);
  assert.equal(reopened.entrances[0].type, 5);
  assert.equal(reopened.entrances[0].players, 2);
  assert.equal(reopened.entrances[0].transition, 7);
  assert.equal(reopened.entrances[0].cameraX, -120);
  assert.equal(reopened.entrances[0].cameraY, 256);
  assert.equal(reopened.entrances[0].playerDistance, 4);
  assert.equal(reopened.entrances[0].settings, 0x1234);
  assert.equal(reopened.entrances[0].otherId, 9);
  assert.equal(reopened.entrances[0].coinOrder, 5);
  assert.equal(reopened.entrances[0].pathId, 6);
  assert.equal(reopened.entrances[0].pathNodeIndex, 7);
  assert.equal(reopened.entrances[0].zoneId, 2);
  assert.equal(reopened.entrances[0].raw[14], originalEntranceBytes[14]);
  assert.equal(reopened.entrances[0].raw[23], originalEntranceBytes[23]);
  const rebuiltFlags = readMiyamotoEventFlags(reopened);
  assert.equal(rebuiltFlags[31], true);
  assert.equal(rebuiltFlags[32], false);
  assert.equal(rebuiltFlags[63], false);
  assert.deepEqual([...reopened.eventOptions.subarray(8)], [...originalOptionBytes.subarray(8)]);
  assert.equal(encodeMiyamotoEntrances(area.entrances)[23], originalEntranceBytes[23]);
});

test("adds unique entrances and refuses deleting a still-referenced destination", () => {
  const level = parseMiyamotoLevel(
    encodeSarc([{ name: "course/course1.bin", data: courseWithEntranceAndOptions() }]),
    "entrance-add-delete.szs",
  );
  const area = level.areas[0];
  const first = addMiyamotoEntrance(area);
  const second = addMiyamotoEntrance(area);
  assert.equal(first.id, 0);
  assert.equal(second.id, 1);
  second.destinationArea = 1;
  second.destinationEntrance = first.id;
  assert.throws(() => deleteMiyamotoEntrance(level, area, 1), /Redirect those entrances first/);
  second.destinationEntrance = 200;
  assert.equal(deleteMiyamotoEntrance(level, area, 1), first);
  const rebuilt = parseMiyamotoLevel(rebuildMiyamotoSZS(level), "rebuilt.szs");
  assert.deepEqual(rebuilt.areas[0].entrances.map((entrance) => entrance.id), [7, 1]);
  const duplicates = [second, { ...second, raw: second.raw.slice() }];
  assert.throws(() => encodeMiyamotoEntrances(duplicates), /duplicated/);
});

test("parses Miyamoto layer records while preserving reserved bytes", () => {
  const parsed = parseMiyamotoLayer(encodeMiyamotoLayer(sampleObjects()), 1, 0);
  assert.equal(parsed.length, 1);
  assert.deepEqual(
    { tileset: parsed[0].tileset, type: parsed[0].type, x: parsed[0].x, y: parsed[0].y, width: parsed[0].width, height: parsed[0].height, data: parsed[0].data },
    { tileset: 2, type: 37, x: -12, y: 48, width: 3, height: 2, data: 6 },
  );
  assert.deepEqual([...parsed[0].reserved], [1, 2, 3, 4, 5]);
});

test("nudges object, sprite, and path placements within their coordinate ranges", () => {
  const object = { x: -32768, y: 32767 };
  nudgeMiyamotoPlacement(object, 1, -1, "objects");
  assert.deepEqual(object, { x: -32767, y: 32766 });
  const sprite = { x: 65530, y: 3 };
  nudgeMiyamotoPlacement(sprite, 1, -1, "sprites", 16);
  assert.deepEqual(sprite, { x: 65535, y: 0 });
  assert.throws(() => nudgeMiyamotoPlacement(sprite, 1, 0, "sprites", 1.5), /integer/i);
});

test("moves selected Miyamoto placements together and rejects overflow atomically", () => {
  const objects = [{ x: -10, y: 20 }, { x: 100, y: 200 }];
  moveMiyamotoPlacements(objects, 5, -7, "objects");
  assert.deepEqual(objects.map(({ x, y }) => [x, y]), [[-5, 13], [105, 193]]);
  const edge = [{ x: 32760, y: 0 }, { x: 0, y: 0 }];
  assert.throws(() => moveMiyamotoPlacements(edge, 10, 0, "objects"), /no placements were moved/i);
  assert.deepEqual(edge.map(({ x, y }) => [x, y]), [[32760, 0], [0, 0]]);
  assert.throws(() => moveMiyamotoPlacements(objects, 1.5, 0, "objects"), /whole stored-coordinate/i);
});

test("moves selected Miyamoto sprites to another layer without changing other record fields", () => {
  const first = {
    id: "1-sprite-0", type: 321, x: 100, y: 200, zoneId: 4, layer: 0,
    initialState: 3, raw: Uint8Array.from({ length: 24 }, (_, index) => index),
  };
  const second = {
    id: "1-sprite-1", type: 654, x: 300, y: 400, zoneId: 7, layer: 0,
    initialState: 9, raw: Uint8Array.from({ length: 24 }, (_, index) => 50 + index),
  };
  const area = { sprites: [first, second] };
  assert.deepEqual(moveMiyamotoSpritesToLayer(area, [first, second], 2), [first, second]);
  assert.deepEqual(area.sprites.map(({ layer }) => layer), [2, 2]);
  const rebuilt = parseMiyamotoSprites(encodeMiyamotoSprites(area.sprites));
  assert.deepEqual(rebuilt.map(({ type, x, y, zoneId, layer, initialState }) => (
    { type, x, y, zoneId, layer, initialState }
  )), [
    { type: 321, x: 100, y: 200, zoneId: 4, layer: 2, initialState: 3 },
    { type: 654, x: 300, y: 400, zoneId: 7, layer: 2, initialState: 9 },
  ]);
  assert.deepEqual([...rebuilt[0].raw.slice(18, 20)], [...first.raw.slice(18, 20)]);
  assert.deepEqual([...rebuilt[0].raw.slice(21, 24)], [...first.raw.slice(21, 24)]);
  assert.throws(() => moveMiyamotoSpritesToLayer(area, [first], 3), /0, 1, or 2/i);
  const outside = { id: "other" };
  assert.throws(() => moveMiyamotoSpritesToLayer(area, [first, outside], 1), /current area/i);
  assert.deepEqual(area.sprites.map(({ layer }) => layer), [2, 2]);
});

test("moves selected Miyamoto course objects between layers and keeps binary fields intact", () => {
  const first = { id: "1-0-0", tileset: 0, type: 4, x: 10, y: 20, width: 1, height: 1, data: 5, reserved: Uint8Array.of(1, 2, 3, 4, 5) };
  const movedObject = { id: "1-0-1", tileset: 1, type: 8, x: 30, y: 40, width: 2, height: 3, data: 6, reserved: Uint8Array.of(6, 7, 8, 9, 10) };
  const destinationObject = { id: "1-2-0", tileset: 2, type: 9, x: 50, y: 60, width: 4, height: 5, data: 7, reserved: Uint8Array.of(11, 12, 13, 14, 15) };
  const area = { areaNumber: 1, layers: [[first, movedObject], [], [destinationObject]] };

  assert.deepEqual(moveMiyamotoObjectsToLayer(area, 0, 2, [movedObject]), [movedObject]);
  assert.deepEqual(area.layers[0], [first]);
  assert.deepEqual(area.layers[2], [destinationObject, movedObject]);
  assert.equal(first.id, "1-0-0");
  assert.equal(destinationObject.id, "1-2-0");
  assert.equal(movedObject.id, "1-2-1");
  const rebuilt = parseMiyamotoLayer(encodeMiyamotoLayer(area.layers[2]), 1, 2);
  assert.deepEqual(rebuilt.map(({ tileset, type, x, y, width, height, data, reserved }) => ({
    tileset, type, x, y, width, height, data, reserved: [...reserved],
  })), [
    { tileset: 2, type: 9, x: 50, y: 60, width: 4, height: 5, data: 7, reserved: [11, 12, 13, 14, 15] },
    { tileset: 1, type: 8, x: 30, y: 40, width: 2, height: 3, data: 6, reserved: [6, 7, 8, 9, 10] },
  ]);
  assert.throws(() => moveMiyamotoObjectsToLayer(area, 0, 1, [movedObject]), /current layer/i);
  assert.deepEqual(area.layers[0], [first]);
});

test("sets dimensions on selected Miyamoto course objects atomically", () => {
  const first = { id: "1-0-0", width: 1, height: 2, reserved: Uint8Array.of(3, 4) };
  const second = { id: "1-1-0", width: 5, height: 6, reserved: Uint8Array.of(7, 8) };
  const area = { layers: [[first], [second], []] };
  assert.deepEqual(setMiyamotoObjectDimensions(area, [first, second], 16, 24), [first, second]);
  assert.deepEqual([[first.width, first.height], [second.width, second.height]], [[16, 24], [16, 24]]);
  assert.deepEqual([...first.reserved], [3, 4]);
  assert.throws(() => setMiyamotoObjectDimensions(area, [first, second], 65536, 1), /0 to 65535/i);
  assert.deepEqual([[first.width, first.height], [second.width, second.height]], [[16, 24], [16, 24]]);
});

test("sets a shared Miyamoto sprite initial state without changing other record bytes", () => {
  const first = {
    id: "1-sprite-0", type: 321, x: 100, y: 200, zoneId: 4, layer: 0,
    initialState: 3, raw: Uint8Array.from({ length: 24 }, (_, index) => index),
  };
  const second = {
    id: "1-sprite-1", type: 654, x: 300, y: 400, zoneId: 7, layer: 2,
    initialState: 9, raw: Uint8Array.from({ length: 24 }, (_, index) => 50 + index),
  };
  const area = { sprites: [first, second] };
  assert.deepEqual(setMiyamotoSpritesInitialState(area, [first, second], 11), [first, second]);
  const rebuilt = parseMiyamotoSprites(encodeMiyamotoSprites(area.sprites));
  assert.deepEqual(rebuilt.map(({ type, x, y, zoneId, layer, initialState }) => (
    { type, x, y, zoneId, layer, initialState }
  )), [
    { type: 321, x: 100, y: 200, zoneId: 4, layer: 0, initialState: 11 },
    { type: 654, x: 300, y: 400, zoneId: 7, layer: 2, initialState: 11 },
  ]);
  for (let index = 0; index < 2; index += 1) {
    assert.deepEqual([...rebuilt[index].raw.slice(6, 16)], [...area.sprites[index].raw.slice(6, 16)]);
    assert.deepEqual([...rebuilt[index].raw.slice(18, 20)], [...area.sprites[index].raw.slice(18, 20)]);
    assert.deepEqual([...rebuilt[index].raw.slice(21, 24)], [...area.sprites[index].raw.slice(21, 24)]);
  }
  assert.throws(() => setMiyamotoSpritesInitialState(area, [first], 256), /0 to 255/i);
  assert.throws(() => setMiyamotoSpritesInitialState(area, [first, { id: "outside" }], 1), /current area/i);
  assert.deepEqual(area.sprites.map((sprite) => sprite.initialState), [11, 11]);
});

test("sets a shared Miyamoto sprite zone ID without changing other record bytes", () => {
  const first = {
    id: "1-sprite-0", type: 321, x: 100, y: 200, zoneId: 4, layer: 0,
    initialState: 3, raw: Uint8Array.from({ length: 24 }, (_, index) => index),
  };
  const second = {
    id: "1-sprite-1", type: 654, x: 300, y: 400, zoneId: 7, layer: 2,
    initialState: 9, raw: Uint8Array.from({ length: 24 }, (_, index) => 50 + index),
  };
  const area = { sprites: [first, second] };
  assert.deepEqual(setMiyamotoSpritesZoneId(area, [first, second], 23), [first, second]);
  const rebuilt = parseMiyamotoSprites(encodeMiyamotoSprites(area.sprites));
  assert.deepEqual(rebuilt.map(({ type, x, y, zoneId, layer, initialState }) => (
    { type, x, y, zoneId, layer, initialState }
  )), [
    { type: 321, x: 100, y: 200, zoneId: 23, layer: 0, initialState: 3 },
    { type: 654, x: 300, y: 400, zoneId: 23, layer: 2, initialState: 9 },
  ]);
  for (let index = 0; index < 2; index += 1) {
    assert.deepEqual([...rebuilt[index].raw.slice(6, 16)], [...area.sprites[index].raw.slice(6, 16)]);
    assert.deepEqual([...rebuilt[index].raw.slice(18, 20)], [...area.sprites[index].raw.slice(18, 20)]);
    assert.deepEqual([...rebuilt[index].raw.slice(21, 24)], [...area.sprites[index].raw.slice(21, 24)]);
  }
  assert.throws(() => setMiyamotoSpritesZoneId(area, [first], 256), /0 to 255/i);
  assert.deepEqual(area.sprites.map((sprite) => sprite.zoneId), [23, 23]);
});

test("marquee-selects intersecting Miyamoto placements and preserves additive selection", () => {
  const first = { id: "first" };
  const second = { id: "second" };
  const third = { id: "third" };
  const shapes = [
    { object: first, x: 10, y: 10, w: 10, h: 10 },
    { object: second, x: 30, y: 30, w: 10, h: 10 },
    { object: third, x: 60, y: 60, w: 10, h: 10 },
  ];
  assert.deepEqual(
    selectMiyamotoShapesInRect(shapes, { x: 45, y: 45 }, { x: 20, y: 20 }, [first]).map(({ id }) => id),
    ["first", "second"],
  );
  assert.deepEqual(
    selectMiyamotoShapesInRect(shapes, { x: 20, y: 20 }, { x: 20, y: 20 }).map(({ id }) => id),
    ["first"],
  );
  assert.throws(() => selectMiyamotoShapesInRect(shapes, { x: NaN, y: 0 }, { x: 1, y: 1 }), /canvas points/i);
});

test("duplicates course objects with independent reserved bytes and validated offsets", () => {
  const objects = sampleObjects();
  const area = { areaNumber: 1, layers: [objects, [], []], sprites: [], paths: [] };
  const copies = duplicateMiyamotoPlacements(area, 0, "objects", objects[0], 2, 3, -2);
  assert.deepEqual(copies.map(({ x, y }) => [x, y]), [[-9, 46], [-6, 44]]);
  assert.notEqual(copies[0].reserved, objects[0].reserved);
  assert.deepEqual(parseMiyamotoLayer(encodeMiyamotoLayer(area.layers[0]), 1, 0).map(({ x, y }) => [x, y]), [
    [-12, 48], [-9, 46], [-6, 44],
  ]);
  const edgeArea = { areaNumber: 1, layers: [[{ ...objects[0], x: 32767 }], [], []] };
  assert.throws(() => duplicateMiyamotoPlacements(edgeArea, 0, "objects", edgeArea.layers[0][0], 1, 1, 0), /between -32768 and 32767/);
  assert.equal(edgeArea.layers[0].length, 1);
});

test("duplicates selected Miyamoto placements as a validated group", () => {
  const sources = [
    { id: "a", x: 10, y: 20, width: 2, height: 3, reserved: Uint8Array.of(1, 2, 3, 4, 5) },
    { id: "b", x: 30, y: 40, width: 4, height: 5, reserved: Uint8Array.of(6, 7, 8, 9, 10) },
  ];
  const area = { areaNumber: 1, layers: [sources, [], []], sprites: [], paths: [] };
  const copies = duplicateMiyamotoPlacements(area, 0, "objects", sources, 2, 3, -2);
  assert.deepEqual(copies.map(({ x, y }) => [x, y]), [[13, 18], [16, 16], [33, 38], [36, 36]]);
  assert.deepEqual(area.layers[0].map(({ id }) => id), ["a", "a-copy-1", "a-copy-2", "b", "b-copy-3", "b-copy-4"]);
  assert.notEqual(copies[0].reserved, sources[0].reserved);
  const edgeSources = [{ id: "safe", x: 10, y: 10 }, { id: "edge", x: 32767, y: 10 }];
  const edgeArea = { areaNumber: 1, layers: [edgeSources, [], []] };
  assert.throws(() => duplicateMiyamotoPlacements(edgeArea, 0, "objects", edgeSources, 1, 1, 0), /between -32768 and 32767/);
  assert.deepEqual(edgeArea.layers[0], edgeSources);
});

test("duplicates sprites while preserving each raw field and generating fresh editor IDs", () => {
  const sprite = {
    id: "1-sprite-0", type: 321, x: 100, y: 200, zoneId: 4, layer: 1, initialState: 3,
    raw: Uint8Array.from({ length: 24 }, (_, index) => index + 1),
  };
  const area = { areaNumber: 1, layers: [[], [], []], sprites: [sprite], paths: [] };
  const copies = duplicateMiyamotoPlacements(area, 1, "sprites", sprite, 2, 16, 8);
  assert.deepEqual(copies.map(({ x, y }) => [x, y]), [[116, 208], [132, 216]]);
  assert.notEqual(copies[0].raw, sprite.raw);
  assert.notEqual(copies[0].id, copies[1].id);
  const reopened = parseMiyamotoSprites(encodeMiyamotoSprites(area.sprites), 1);
  assert.deepEqual(reopened.map(({ type, x, y, zoneId, layer, initialState }) => [type, x, y, zoneId, layer, initialState]), [
    [321, 100, 200, 4, 1, 3], [321, 116, 208, 4, 1, 3], [321, 132, 216, 4, 1, 3],
  ]);
});

test("duplicates a selected Miyamoto sprite group with independent raw data", () => {
  const sprites = [
    { id: "s1", type: 1, x: 100, y: 200, layer: 0, raw: Uint8Array.of(1, 2, 3) },
    { id: "s2", type: 2, x: 300, y: 400, layer: 0, raw: Uint8Array.of(4, 5, 6) },
  ];
  const area = { areaNumber: 2, layers: [[], [], []], sprites, paths: [] };
  const copies = duplicateMiyamotoPlacements(area, 0, "sprites", sprites, 1, 8, -4);
  assert.deepEqual(copies.map(({ type, x, y }) => [type, x, y]), [[1, 108, 196], [2, 308, 396]]);
  assert.notEqual(copies[0].raw, sprites[0].raw);
  assert.notEqual(copies[1].raw, sprites[1].raw);
  assert.deepEqual(parseMiyamotoSprites(encodeMiyamotoSprites(sprites), 2).map(({ type, x, y }) => [type, x, y]), [
    [1, 100, 200], [1, 108, 196], [2, 300, 400], [2, 308, 396],
  ]);
});

test("duplicates path nodes in place and reindexes their path records", () => {
  const first = { id: "1-path-7-node-0", pathId: 7, nodeIndex: 0, x: 30, y: 40, speed: 1.5, acceleration: 2, delay: 4, raw: new Uint8Array(20) };
  const last = { id: "1-path-7-node-1", pathId: 7, nodeIndex: 1, x: 60, y: 70, speed: 1, acceleration: 1, delay: 0, raw: new Uint8Array(20) };
  const path = { id: 7, unknown: 0, loops: true, nodes: [first, last], raw: new Uint8Array(12) };
  const area = { areaNumber: 1, paths: [path], layers: [[], [], []], sprites: [] };
  const copies = duplicateMiyamotoPlacements(area, 0, "paths", first, 2, 5, 6);
  assert.deepEqual(path.nodes.map(({ x, y, nodeIndex }) => [x, y, nodeIndex]), [
    [30, 40, 0], [35, 46, 1], [40, 52, 2], [60, 70, 3],
  ]);
  assert.equal(copies[0].speed, 1.5);
  assert.notEqual(copies[0].raw, first.raw);
  const reopened = parseMiyamotoPaths(encodeMiyamotoPaths([path]).pathBytes, encodeMiyamotoPaths([path]).nodeBytes, 1);
  assert.deepEqual(reopened[0].nodes.map(({ x, y }) => [x, y]), [[30, 40], [35, 46], [40, 52], [60, 70]]);
});

test("duplicates selected path nodes across paths and reindexes both paths", () => {
  const first = { id: "1-path-7-node-0", pathId: 7, nodeIndex: 0, x: 30, y: 40, raw: new Uint8Array(20) };
  const second = { id: "1-path-7-node-1", pathId: 7, nodeIndex: 1, x: 60, y: 70, raw: new Uint8Array(20) };
  const other = { id: "1-path-8-node-0", pathId: 8, nodeIndex: 0, x: 90, y: 100, raw: new Uint8Array(20) };
  const paths = [
    { id: 7, nodes: [first, second], raw: new Uint8Array(12) },
    { id: 8, nodes: [other], raw: new Uint8Array(12) },
  ];
  const area = { areaNumber: 1, paths, layers: [[], [], []], sprites: [] };
  const copies = duplicateMiyamotoPlacements(area, 0, "paths", [first, other], 1, 5, 6);
  assert.deepEqual(copies.map(({ x, y, pathId }) => [x, y, pathId]), [[35, 46, 7], [95, 106, 8]]);
  assert.deepEqual(paths.map((path) => path.nodes.map(({ nodeIndex }) => nodeIndex)), [[0, 1, 2], [0, 1]]);
  const before = paths.map((path) => path.nodes.slice());
  assert.throws(() => duplicateMiyamotoPlacements(area, 0, "paths", [second, other], 1, 1, 0xffff), /Duplicated path Y/);
  assert.deepEqual(paths.map((path) => path.nodes), before);
});

test("removes multiple objects and sprites only from the selected collection", () => {
  const objects = [...sampleObjects(), { ...sampleObjects()[0], id: "1-0-1", x: 20 }];
  const sprites = [
    { id: "s1", type: 1, x: 10, y: 20, layer: 0 },
    { id: "s2", type: 2, x: 30, y: 40, layer: 0 },
  ];
  const area = { areaNumber: 1, layers: [objects, [], []], sprites, paths: [] };
  removeMiyamotoPlacements(area, 0, "objects", [objects[0], objects[1]]);
  assert.deepEqual(area.layers[0], []);
  assert.equal(area.sprites.length, 2);
  removeMiyamotoPlacements(area, 0, "sprites", [sprites[0]]);
  assert.deepEqual(area.sprites.map((sprite) => sprite.id), ["s2"]);
  assert.throws(() => removeMiyamotoPlacements(area, 0, "objects", [{ id: "foreign" }]), /belong to the current area/i);
});

test("removes path nodes in batches, reindexes the remainder, and drops empty paths", () => {
  const first = { id: "1-path-4-node-0", pathId: 4, nodeIndex: 0, x: 1, y: 2 };
  const second = { id: "1-path-4-node-1", pathId: 4, nodeIndex: 1, x: 3, y: 4 };
  const third = { id: "1-path-4-node-2", pathId: 4, nodeIndex: 2, x: 5, y: 6 };
  const other = { id: "1-path-5-node-0", pathId: 5, nodeIndex: 0, x: 7, y: 8 };
  const area = {
    areaNumber: 1,
    layers: [[], [], []],
    sprites: [],
    paths: [{ id: 4, nodes: [first, second, third] }, { id: 5, nodes: [other] }],
  };
  removeMiyamotoPlacements(area, 0, "paths", [first, third, other]);
  assert.equal(area.paths.length, 1);
  assert.equal(area.paths[0].nodes.length, 1);
  assert.equal(area.paths[0].nodes[0], second);
  assert.equal(second.nodeIndex, 0);
  assert.equal(second.id, "1-path-4-node-0");
});

test("parses sprite records and preserves unknown per-sprite bytes", () => {
  const raw = new Uint8Array(24);
  const view = new DataView(raw.buffer);
  view.setUint16(0, 321, false);
  view.setUint16(2, 0x1234, false);
  view.setUint16(4, 0x2345, false);
  view.setUint16(6, 0xabcd, false);
  raw.set([1, 2, 3, 4, 5, 6, 7, 8], 8);
  raw[16] = 9;
  raw[17] = 2;
  raw.set([10, 11], 18);
  raw[20] = 12;
  raw.set([13, 14, 15], 21);
  const parsed = parseMiyamotoSprites(new Uint8Array([...raw, 0, 0, 0, 0]), 2);
  assert.equal(parsed.length, 1);
  assert.deepEqual(
    { type: parsed[0].type, x: parsed[0].x, y: parsed[0].y, zoneId: parsed[0].zoneId, layer: parsed[0].layer, initialState: parsed[0].initialState },
    { type: 321, x: 0x1234, y: 0x2345, zoneId: 9, layer: 2, initialState: 12 },
  );
  parsed[0].x = 900;
  const rebuilt = encodeMiyamotoSprites(parsed);
  assert.deepEqual([...rebuilt.slice(8, 16)], [...raw.slice(8, 16)]);
  assert.deepEqual([...rebuilt.slice(21, 24)], [13, 14, 15]);
  assert.equal(new DataView(rebuilt.buffer).getUint16(2, false), 900);
  assert.throws(() => encodeMiyamotoSprites([{ type: 1, x: 1, y: 1, layer: 256 }]), /8-bit/i);
});

test("parses and rebuilds Wii U path nodes while preserving timing and unknown bytes", () => {
  const pathBytes = new Uint8Array(12);
  const pathView = new DataView(pathBytes.buffer);
  pathBytes[0] = 4;
  pathBytes[1] = 7;
  pathView.setUint16(2, 0, false);
  pathView.setUint16(4, 2, false);
  pathView.setUint16(6, 2, false);
  pathBytes.set([90, 91, 92, 93], 8);

  const nodeBytes = new Uint8Array(40);
  const nodeView = new DataView(nodeBytes.buffer);
  nodeView.setUint16(0, 80, false);
  nodeView.setUint16(2, 96, false);
  nodeView.setFloat32(4, 2.5, false);
  nodeView.setFloat32(8, 1.25, false);
  nodeView.setInt16(12, 15, false);
  nodeView.setUint16(14, 0x4567, false);
  nodeBytes.set([8, 9, 10, 11], 16);
  nodeView.setUint16(20, 120, false);
  nodeView.setUint16(22, 160, false);
  nodeView.setFloat32(24, 3.5, false);
  nodeView.setFloat32(28, 0.75, false);
  nodeView.setInt16(32, -3, false);
  nodeBytes.set([12, 13, 14, 15], 36);

  const paths = parseMiyamotoPaths(pathBytes, nodeBytes, 1);
  assert.equal(paths.length, 1);
  assert.equal(paths[0].id, 4);
  assert.equal(paths[0].loops, true);
  assert.deepEqual(paths[0].nodes.map(({ x, y }) => ({ x, y })), [
    { x: 80, y: 96 },
    { x: 120, y: 160 },
  ]);
  paths[0].nodes[1].x = 144;
  paths[0].nodes[0].speed = 5.75;
  paths[0].nodes[0].acceleration = 0.5;
  paths[0].nodes[0].delay = -7;
  paths[0].loops = false;
  const rebuilt = encodeMiyamotoPaths(paths);
  const reopened = parseMiyamotoPaths(rebuilt.pathBytes, rebuilt.nodeBytes);
  assert.equal(reopened[0].nodes[1].x, 144);
  assert.equal(reopened[0].nodes[0].speed, 5.75);
  assert.equal(reopened[0].nodes[0].acceleration, 0.5);
  assert.equal(reopened[0].nodes[0].delay, -7);
  assert.equal(reopened[0].loops, false);
  assert.equal(new DataView(rebuilt.nodeBytes.buffer).getUint16(14, false), 0x4567);
  assert.deepEqual([...rebuilt.pathBytes.slice(8, 12)], [90, 91, 92, 93]);
  assert.deepEqual([...rebuilt.nodeBytes.slice(36, 40)], [12, 13, 14, 15]);
  assert.throws(() => parseMiyamotoPaths(pathBytes, new Uint8Array()), /outside the node block/i);
  assert.throws(() => encodeMiyamotoPaths([{ id: 1, nodes: [{ x: 1, y: 1, delay: 32768 }] }]), /signed 16-bit/i);
  assert.throws(() => encodeMiyamotoPaths([{ id: 1, nodes: [{ x: 1, y: 1, speed: Infinity }] }]), /finite 32-bit/i);
});

test("opens an NSMBU level, rebuilds its edited objects, and leaves unrelated entries intact", () => {
  const level = parseMiyamotoLevel(sampleLevelFile(), "sample.szs");
  assert.equal(level.areas.length, 1);
  assert.equal(level.areas[0].layers[0][0].type, 37);
  level.areas[0].layers[0][0].x = 21;
  level.areas[0].layers[0].push({
    tileset: 0, type: 28, x: 64, y: 16, width: 2, height: 1, data: 13, reserved: new Uint8Array(5),
  });
  const rebuilt = rebuildMiyamotoSZS(level);
  const reopened = parseMiyamotoLevel(rebuilt, "rebuilt.szs");
  assert.deepEqual(reopened.areas[0].layers[0].map(({ x, type, data }) => ({ x, type, data })), [
    { x: 21, type: 37, data: 6 },
    { x: 64, type: 28, data: 13 },
  ]);
  assert.deepEqual([...reopened.entryByPath.get("content/keep.bin").data], [7, 8, 9]);
});

test("duplicates an area into the next slot and rebuilds it independently", () => {
  const level = parseMiyamotoLevel(sampleLevelFile(), "sample.szs");
  const original = level.areas[0];
  const duplicated = duplicateMiyamotoArea(level, 1);
  assert.equal(duplicated.areaNumber, 2);
  assert.equal(duplicated.coursePath, "course/course2.bin");
  assert.notEqual(duplicated.layers[0][0], original.layers[0][0]);
  duplicated.layers[0][0].x = 120;
  assert.equal(original.layers[0][0].x, -12);

  const rebuilt = rebuildMiyamotoSZS(level);
  const reopened = parseMiyamotoLevel(rebuilt, "duplicated.szs");
  assert.equal(reopened.areas.length, 2);
  assert.equal(reopened.areas[0].layers[0][0].x, -12);
  assert.equal(reopened.areas[1].layers[0][0].x, 120);
  assert.deepEqual([...reopened.entryByPath.get("content/keep.bin").data], [7, 8, 9]);
});

test("Miyamoto area duplication preserves independent area IDs and enforces four-area limit", () => {
  const level = parseMiyamotoLevel(sampleLevelFile());
  const second = duplicateMiyamotoArea(level, 1);
  assert.equal(second.layers[0][0].id, "2-0-0");
  assert.throws(() => duplicateMiyamotoArea(level, 9), /Select an existing area/i);
  duplicateMiyamotoArea(level, 2);
  duplicateMiyamotoArea(level, 3);
  assert.throws(() => duplicateMiyamotoArea(level, 1), /at most four areas/i);
});

test("path-node edits round-trip through a rebuilt NSMBU level archive", () => {
  const pathBytes = new Uint8Array(12);
  const pathView = new DataView(pathBytes.buffer);
  pathBytes[0] = 2;
  pathView.setUint16(4, 1, false);
  const nodeBytes = new Uint8Array(20);
  const nodeView = new DataView(nodeBytes.buffer);
  nodeView.setUint16(0, 32, false);
  nodeView.setUint16(2, 48, false);
  nodeView.setFloat32(4, 6.25, false);
  const course = new Uint8Array(120 + pathBytes.length + nodeBytes.length);
  const courseView = new DataView(course.buffer);
  const pathOffset = 120;
  const nodeOffset = pathOffset + pathBytes.length;
  courseView.setUint32(13 * 8, pathOffset, false);
  courseView.setUint32(13 * 8 + 4, pathBytes.length, false);
  courseView.setUint32(14 * 8, nodeOffset, false);
  courseView.setUint32(14 * 8 + 4, nodeBytes.length, false);
  course.set(pathBytes, pathOffset);
  course.set(nodeBytes, nodeOffset);
  const source = wrapYaz0Literals(encodeSarc([
    { name: "course/course1.bin", data: course },
    { name: "content/keep.bin", data: new Uint8Array([4, 5, 6]) },
  ]));
  const level = parseMiyamotoLevel(source);
  assert.equal(level.areas[0].paths[0].nodes[0].x, 32);
  level.areas[0].paths[0].nodes[0].y = 80;
  const rebuilt = rebuildMiyamotoSZS(level);
  const reopened = parseMiyamotoLevel(rebuilt);
  assert.deepEqual(
    { x: reopened.areas[0].paths[0].nodes[0].x, y: reopened.areas[0].paths[0].nodes[0].y, speed: reopened.areas[0].paths[0].nodes[0].speed },
    { x: 32, y: 80, speed: 6.25 },
  );
  assert.deepEqual([...reopened.entryByPath.get("content/keep.bin").data], [4, 5, 6]);
});

test("rebuilds sprites and loaded-sprite table without changing other course blocks", () => {
  const rawSprite = new Uint8Array(24);
  const rawView = new DataView(rawSprite.buffer);
  rawView.setUint16(0, 42, false);
  rawView.setUint16(2, 128, false);
  rawView.setUint16(4, 64, false);
  rawSprite.set([5, 6, 7, 8], 8);
  rawSprite[17] = 1;
  const course = courseWithSprite({
    type: 42, x: 128, y: 64, zoneId: 0, layer: 1, initialState: 0, raw: rawSprite,
  });
  const levelFile = wrapYaz0Literals(encodeSarc([
    { name: "course/course1.bin", data: course },
    { name: "course/course1_bgdatL0.bin", data: encodeMiyamotoLayer(sampleObjects()) },
    { name: "content/keep.bin", data: new Uint8Array([7, 8, 9]) },
  ]));
  const level = parseMiyamotoLevel(levelFile);
  assert.equal(level.areas[0].sprites.length, 1);
  assert.equal(level.areas[0].sprites[0].type, 42);
  level.areas[0].sprites[0].x = 160;
  level.areas[0].sprites.push({
    type: 43, x: 192, y: 64, zoneId: 0, layer: 1, initialState: 2, raw: new Uint8Array(24),
  });
  const rebuilt = rebuildMiyamotoSZS(level);
  const reopened = parseMiyamotoLevel(rebuilt);
  assert.deepEqual(reopened.areas[0].sprites.map(({ type, x, y, layer, initialState }) => ({ type, x, y, layer, initialState })), [
    { type: 42, x: 160, y: 64, layer: 1, initialState: 0 },
    { type: 43, x: 192, y: 64, layer: 1, initialState: 2 },
  ]);
  const courseBytes = reopened.entryByPath.get("course/course1.bin").data;
  const courseView = new DataView(courseBytes.buffer, courseBytes.byteOffset, courseBytes.byteLength);
  const loadedSpriteOffset = courseView.getUint32(8 * 8, false);
  const loadedSpriteSize = courseView.getUint32(8 * 8 + 4, false);
  assert.equal(loadedSpriteSize, 8);
  assert.deepEqual([
    courseView.getUint16(loadedSpriteOffset, false),
    courseView.getUint16(loadedSpriteOffset + 4, false),
  ], [42, 43]);
  assert.deepEqual([...reopened.entryByPath.get("content/keep.bin").data], [7, 8, 9]);
});

test("sprite parameter edits survive a complete SZS rebuild while adjacent bits are preserved", () => {
  const rawSprite = new Uint8Array(24);
  rawSprite[8] = 0xa5;
  const course = courseWithSprite({
    type: 42, x: 128, y: 64, zoneId: 0, layer: 1, initialState: 0, raw: rawSprite,
  });
  const levelFile = wrapYaz0Literals(encodeSarc([
    { name: "course/course1.bin", data: course },
    { name: "content/keep.bin", data: new Uint8Array([1, 2, 3]) },
  ]));
  const level = parseMiyamotoLevel(levelFile);
  const sprite = level.areas[0].sprites[0];
  const secondRawSprite = new Uint8Array(24);
  secondRawSprite[8] = 0x3c;
  const secondSprite = {
    ...sprite,
    id: "1-sprite-1",
    x: sprite.x + 16,
    raw: secondRawSprite,
  };
  level.areas[0].sprites.push(secondSprite);
  const parameter = { kind: "value", range: { start: 1, end: 1, length: 1 }, maximum: 15 };
  writeMiyamotoSpriteParameterToGroup([sprite, secondSprite], parameter, 3);
  const reopened = parseMiyamotoLevel(rebuildMiyamotoSZS(level));
  assert.deepEqual(reopened.areas[0].sprites.map((item) => readMiyamotoSpriteParameter(item, parameter)), [3, 3]);
  assert.deepEqual(reopened.areas[0].sprites.map((item) => item.raw[8] & 0x0f), [5, 12]);
});

test("rejects invalid SARC paths and object values instead of silently changing them", () => {
  assert.throws(() => encodeSarc([{ name: "../outside.bin", data: new Uint8Array() }]), /relative/i);
  assert.throws(() => encodeSarc([{ name: "same.bin", data: new Uint8Array() }, { name: "same.bin", data: new Uint8Array() }]), /duplicate path/i);
  assert.throws(() => encodeMiyamotoLayer([{ tileset: 4, type: 1, x: 0, y: 0, width: 1, height: 1, data: 0 }]), /tileset/i);
  assert.throws(() => encodeMiyamotoLayer([{ tileset: 0, type: 1, x: 40000, y: 0, width: 1, height: 1, data: 0 }]), /signed 16-bit/i);
  assert.throws(() => parseMiyamotoLevel(new Uint8Array([1, 2, 3])), /SARC|Yaz0/i);
});
