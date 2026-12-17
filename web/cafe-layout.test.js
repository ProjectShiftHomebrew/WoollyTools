import test from "node:test";
import assert from "node:assert/strict";
import {
  encodeBflanKeyframeEdits,
  encodeBflytPaneEdits,
  extractCafeSections,
  shiftBflanTrackKeyframes,
  updateBflanKeyframeInspector,
  updateBflytPaneInspector,
  updateBflytPaneTree,
} from "./cafe-layout.js";

function makeBflyt(littleEndian = true, paneSignature = "pan1") {
  const sectionSize = 88;
  const bytes = new Uint8Array(20 + sectionSize);
  const view = new DataView(bytes.buffer);
  const u16 = (offset, value) => view.setUint16(offset, value, littleEndian);
  const u32 = (offset, value) => view.setUint32(offset, value, littleEndian);
  bytes.set(new TextEncoder().encode("FLYT"), 0);
  view.setUint16(4, littleEndian ? 0xfffe : 0xfeff, false);
  u16(6, 20);
  u32(8, 0x08000000);
  u32(12, bytes.length);
  u16(16, 1);
  const start = 20;
  bytes.set(new TextEncoder().encode(paneSignature), start);
  u32(start + 4, sectionSize);
  bytes[start + 8] = 3;
  bytes[start + 9] = 1;
  bytes[start + 10] = 210;
  bytes[start + 11] = 0x44;
  bytes.set(new TextEncoder().encode("Root"), start + 12);
  bytes.set(new TextEncoder().encode("Data"), start + 36);
  const float = (offset, value) => view.setFloat32(start + offset, value, littleEndian);
  [1, 2, 3].forEach((value, index) => float(44 + index * 4, value));
  [4, 5, 6].forEach((value, index) => float(56 + index * 4, value));
  [1, 1].forEach((value, index) => float(68 + index * 4, value));
  float(76, 128);
  float(80, 64);
  bytes.set([0xaa, 0xbb, 0xcc, 0xdd], start + 84);
  return bytes;
}

test("BFLYT edits boundary panes using the verified PAN1 base layout", () => {
  const original = makeBflyt(true, "bnd1");
  const parsed = extractCafeSections(original, "BFLYT");
  assert.equal(parsed.metadata.panes.length, 1);
  assert.equal(parsed.metadata.panes[0].type, "bnd1");
  assert.equal(parsed.metadata.paneSectionsSkipped, 0);
  const pane = structuredClone(parsed.metadata.panes[0]);
  pane.translation = [12, 34, 56];
  pane.width = 200;
  const rebuilt = encodeBflytPaneEdits(original, [pane]);
  const output = extractCafeSections(rebuilt, "BFLYT").metadata.panes[0];
  assert.equal(output.type, "bnd1");
  assert.deepEqual(output.translation, [12, 34, 56]);
  assert.equal(output.width, 200);
});

test("BFLYT pane inspector edits transforms, visibility, alpha, and dimensions safely", () => {
  const original = makeBflyt();
  const parsed = extractCafeSections(original, "BFLYT");
  const panes = structuredClone(parsed.metadata.panes);
  updateBflytPaneInspector(panes, 0, {
    visible: false,
    influenceAlpha: false,
    alpha: 128,
    translation: [10.5, -20, 30],
    rotation: [90, 0, -90],
    scale: [2, 3],
    width: 256,
    height: 96,
  });
  const rebuilt = encodeBflytPaneEdits(original, panes);
  const output = extractCafeSections(rebuilt, "BFLYT").metadata.panes[0];
  assert.equal(output.visible, false);
  assert.equal(output.influenceAlpha, false);
  assert.equal(output.alpha, 128);
  assert.deepEqual(output.translation, [10.5, -20, 30]);
  assert.deepEqual(output.rotation, [90, 0, -90]);
  assert.deepEqual(output.scale, [2, 3]);
  assert.equal(output.width, 256);
  assert.equal(output.height, 96);
});

test("BFLYT pane inspector rejects invalid field values and missing panes", () => {
  const panes = extractCafeSections(makeBflyt(), "BFLYT").metadata.panes;
  assert.throws(() => updateBflytPaneInspector(panes, 0, { visible: 1 }), /true or false/);
  assert.throws(() => updateBflytPaneInspector(panes, 0, { alpha: 256 }), /unsigned byte/);
  assert.throws(() => updateBflytPaneInspector(panes, 0, { translation: [1, Infinity, 3] }), /finite 32-bit floats/);
  assert.throws(() => updateBflytPaneInspector(panes, 99, { width: 10 }), /no longer available/);
});

test("BFLYT txt1 inspector edits text, layout, and font sizing with validation", () => {
  const original = makeBflytText();
  const panes = structuredClone(extractCafeSections(original, "BFLYT").metadata.panes);
  updateBflytPaneInspector(panes, 0, {
    text: "Save",
    textBoxName: "Info",
    textAlignment: 2,
    lineAlignment: 1,
    fontSize: [22, 24],
    characterSpace: 1.5,
    lineSpace: 2.5,
    fontTopColor: [1, 2, 3, 4],
    fontBottomColor: [5, 6, 7, 8],
    italicTilt: 0.25,
    shadowXY: [3, -4],
    shadowXYSize: [2, 3],
    shadowForeColor: [9, 10, 11, 12],
    shadowBackColor: [13, 14, 15, 16],
    shadowItalic: -0.5,
  });
  const rebuilt = encodeBflytPaneEdits(original, panes);
  const output = extractCafeSections(rebuilt, "BFLYT").metadata.panes[0];
  assert.equal(output.text, "Save");
  assert.equal(output.textBoxName, "Info");
  assert.equal(output.textAlignment, 2);
  assert.equal(output.lineAlignment, 1);
  assert.deepEqual(output.fontSize, [22, 24]);
  assert.equal(output.characterSpace, 1.5);
  assert.equal(output.lineSpace, 2.5);
  assert.deepEqual(output.fontTopColor, [1, 2, 3, 4]);
  assert.deepEqual(output.fontBottomColor, [5, 6, 7, 8]);
  assert.equal(output.italicTilt, 0.25);
  assert.deepEqual(output.shadowXY, [3, -4]);
  assert.deepEqual(output.shadowXYSize, [2, 3]);
  assert.deepEqual(output.shadowForeColor, [9, 10, 11, 12]);
  assert.deepEqual(output.shadowBackColor, [13, 14, 15, 16]);
  assert.equal(output.shadowItalic, -0.5);
  assert.throws(() => updateBflytPaneInspector(panes, 0, { textAlignment: 4 }), /text alignment/i);
  assert.throws(() => updateBflytPaneInspector(panes, 0, { text: "bad\0text" }), /null-free string/i);
  assert.throws(() => updateBflytPaneInspector(panes, 0, { fontSize: [1, Infinity] }), /two finite/i);
  assert.throws(() => updateBflytPaneInspector(panes, 0, { shadowForeColor: [1, 2, 3, 256] }), /four unsigned color bytes/i);
  assert.throws(() => updateBflytPaneInspector(panes, 0, { shadowItalic: Infinity }), /finite 32-bit float/i);
});

test("BFLYT text inspector refuses txt1-only fields on ordinary panes", () => {
  const panes = extractCafeSections(makeBflyt(), "BFLYT").metadata.panes;
  assert.throws(() => updateBflytPaneInspector(panes, 0, { text: "label" }), /only available on txt1/i);
});

function makeBflan({ littleEndian = true, curveType = 1 } = {}) {
  const keyframeStride = curveType === 2 ? 12 : 8;
  const sectionSize = 84 + keyframeStride + 4;
  const bytes = new Uint8Array(20 + sectionSize);
  const view = new DataView(bytes.buffer);
  const u16 = (offset, value) => view.setUint16(offset, value, littleEndian);
  const u32 = (offset, value) => view.setUint32(offset, value, littleEndian);
  bytes.set(new TextEncoder().encode("FLAN"), 0);
  view.setUint16(4, littleEndian ? 0xfffe : 0xfeff, false);
  u16(6, 20);
  u32(8, 0x08000000);
  u32(12, bytes.length);
  u16(16, 1);
  const start = 20;
  bytes.set(new TextEncoder().encode("pai1"), start);
  u32(start + 4, sectionSize);
  u16(start + 8, 60);
  bytes[start + 10] = 0;
  u16(start + 12, 0);
  u16(start + 14, 1);
  u32(start + 16, 20);
  u32(start + 20, 24);
  bytes.set(new TextEncoder().encode("Pane"), start + 24);
  bytes[start + 52] = 1;
  bytes[start + 53] = 0;
  u32(start + 56, 36);
  bytes.set(new TextEncoder().encode("RLPA"), start + 60);
  bytes[start + 64] = 1;
  u32(start + 68, 12);
  bytes[start + 72] = 0;
  bytes[start + 73] = 0;
  bytes[start + 74] = curveType;
  u16(start + 76, 1);
  u32(start + 80, 12);
  view.setFloat32(start + 84, 5, littleEndian);
  if (curveType === 2) {
    view.setFloat32(start + 88, 8.5, littleEndian);
    view.setFloat32(start + 92, -1.25, littleEndian);
  } else {
    view.setInt16(start + 88, -5, littleEndian);
  }
  bytes.fill(0x5a, start + 84 + keyframeStride);
  return bytes;
}

function makeBflytText(littleEndian = true) {
  const bytes = new Uint8Array(20 + 180);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FLYT"));
  view.setUint16(4, littleEndian ? 0xfffe : 0xfeff, false);
  view.setUint16(6, 20, littleEndian);
  view.setUint32(8, 0x08000000, littleEndian);
  view.setUint32(12, bytes.length, littleEndian);
  view.setUint16(16, 1, littleEndian);
  bytes.set(new TextEncoder().encode("txt1"), 20);
  view.setUint32(24, 180, littleEndian);
  bytes[28] = 1;
  bytes[30] = 255;
  bytes.set(new TextEncoder().encode("Message"), 32);
  bytes.set(new TextEncoder().encode("Caption"), 56);
  view.setUint16(104, 10, littleEndian);
  view.setUint16(106, 10, littleEndian);
  view.setFloat32(116, 0.5, littleEndian);
  view.setUint32(120, 164, littleEndian);
  bytes.set([240, 230, 220, 255], 124);
  bytes.set([10, 20, 30, 255], 128);
  view.setFloat32(132, 18, littleEndian);
  view.setFloat32(136, 20, littleEndian);
  view.setFloat32(140, 1, littleEndian);
  view.setFloat32(144, 2, littleEndian);
  view.setUint32(148, 174, littleEndian);
  view.setFloat32(152, 1, littleEndian);
  view.setFloat32(156, -1, littleEndian);
  view.setFloat32(160, 1, littleEndian);
  view.setFloat32(164, 1, littleEndian);
  bytes.set([0, 0, 0, 128], 168);
  bytes.set([255, 255, 255, 128], 172);
  view.setFloat32(176, 0, littleEndian);
  const text = new TextEncoder().encode("Edit");
  for (let index = 0; index < text.length; index += 1) {
    bytes[184 + index * 2 + (littleEndian ? 0 : 1)] = text[index];
  }
  bytes.set(new TextEncoder().encode("Name"), 194);
  bytes[192] = 0;
  bytes[193] = 0;
  return bytes;
}

function makeCafeSection(signature, bytes) {
  const section = bytes.slice();
  section.set(new TextEncoder().encode(signature), 0);
  return section;
}

function makeMarkerSection(signature, littleEndian = true) {
  const section = new Uint8Array(8);
  section.set(new TextEncoder().encode(signature), 0);
  new DataView(section.buffer).setUint32(4, section.length, littleEndian);
  return section;
}

function makeOpaqueCafeSection(signature, payload) {
  const section = new Uint8Array(8 + payload.length);
  section.set(new TextEncoder().encode(signature), 0);
  new DataView(section.buffer).setUint32(4, section.length, true);
  section.set(payload, 8);
  return section;
}

function wrapBflytSections(sections, { littleEndian = true, trailing = new Uint8Array() } = {}) {
  const length = 20 + sections.reduce((sum, section) => sum + section.length, 0) + trailing.length;
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FLYT"), 0);
  view.setUint16(4, littleEndian ? 0xfffe : 0xfeff, false);
  view.setUint16(6, 20, littleEndian);
  view.setUint32(8, 0x08000000, littleEndian);
  view.setUint32(12, length, littleEndian);
  view.setUint16(16, sections.length, littleEndian);
  let offset = 20;
  for (const section of sections) {
    bytes.set(section, offset);
    offset += section.length;
  }
  bytes.set(trailing, offset);
  return bytes;
}

for (const littleEndian of [true, false]) {
  test(`BFLYT pane edits preserve byte order and unknown bytes (${littleEndian ? "little" : "big"})`, () => {
    const original = makeBflyt(littleEndian);
    const parsed = extractCafeSections(original, "BFLYT");
    const pane = structuredClone(parsed.metadata.panes[0]);
    pane.originX = 2;
    pane.originY = 3;
    pane.parentOriginX = 1;
    pane.parentOriginY = 2;
    pane.translation = [11, -12.5, 13];
    pane.rotation = [0, 90, 180];
    pane.scale = [2, 3];
    pane.width = 256;
    pane.height = 128;
    pane.visible = false;
    pane.influenceAlpha = true;
    pane.alpha = 123;
    const rebuilt = encodeBflytPaneEdits(original, [pane]);
    const next = extractCafeSections(rebuilt, "BFLYT");
    assert.deepEqual(next.metadata.panes[0].translation, [11, -12.5, 13]);
    assert.deepEqual(next.metadata.panes[0].rotation, [0, 90, 180]);
    assert.deepEqual(next.metadata.panes[0].scale, [2, 3]);
    assert.deepEqual([
      next.metadata.panes[0].originX,
      next.metadata.panes[0].originY,
      next.metadata.panes[0].parentOriginX,
      next.metadata.panes[0].parentOriginY,
    ], [2, 3, 1, 2]);
    assert.equal(next.metadata.panes[0].width, 256);
    assert.equal(next.metadata.panes[0].height, 128);
    assert.equal(next.metadata.panes[0].visible, false);
    assert.equal(next.metadata.panes[0].influenceAlpha, true);
    assert.equal(next.metadata.panes[0].alpha, 123);
    assert.deepEqual(rebuilt.slice(104), original.slice(104));
    assert.deepEqual(original, makeBflyt(littleEndian));
  });
}

for (const curveType of [1, 2]) {
  test(`BFLAN rebuilds ${curveType === 2 ? "Hermite" : "step"} keyframes without moving track data`, () => {
    const original = makeBflan({ littleEndian: false, curveType });
    const parsed = extractCafeSections(original, "BFLAN");
    const animation = structuredClone(parsed.metadata.animationInfo);
    animation.frameSize = 120;
    animation.loop = true;
    const keyframe = animation.entries[0].tags[0].tracks[0].keyframes[0];
    keyframe.frame = 24;
    keyframe.value = curveType === 2 ? 13.75 : 17;
    if (curveType === 2) keyframe.slope = 0.5;
    const rebuilt = encodeBflanKeyframeEdits(original, animation);
    const result = extractCafeSections(rebuilt, "BFLAN").metadata.animationInfo;
    assert.equal(result.frameSize, 120);
    assert.equal(result.loop, true);
    assert.equal(result.entries[0].tags[0].tracks[0].keyframes[0].frame, 24);
    assert.equal(result.entries[0].tags[0].tracks[0].keyframes[0].value, curveType === 2 ? 13.75 : 17);
    if (curveType === 2) assert.equal(result.entries[0].tags[0].tracks[0].keyframes[0].slope, 0.5);
    const start = 20;
    const trackEnd = start + 84 + (curveType === 2 ? 12 : 8);
    assert.deepEqual(rebuilt.slice(trackEnd), original.slice(trackEnd));
    assert.deepEqual(original, makeBflan({ littleEndian: false, curveType }));
  });
}

test("BFLAN keyframe inspector edits globals and the chosen step frame atomically", () => {
  const original = makeBflan({ littleEndian: true, curveType: 1 });
  const animation = structuredClone(extractCafeSections(original, "BFLAN").metadata.animationInfo);
  const keyframe = updateBflanKeyframeInspector(animation, { entry: 0, tag: 0, track: 0, keyframe: 0 }, {
    frameSize: 96, loop: true, frame: 14.5, value: -12,
  });
  assert.equal(animation.frameSize, 96);
  assert.equal(animation.loop, true);
  assert.equal(keyframe.frame, 14.5);
  assert.equal(keyframe.value, -12);
  assert.throws(() => updateBflanKeyframeInspector(animation, { entry: 0, tag: 0, track: 0, keyframe: 0 }, {
    frameSize: 70000, loop: false, frame: 8, value: 3,
  }), /unsigned 16-bit/i);
  assert.equal(animation.frameSize, 96);
  assert.equal(animation.loop, true);
});

test("BFLAN keyframe inspector validates Hermite slopes and step integer bounds", () => {
  const step = structuredClone(extractCafeSections(makeBflan({ littleEndian: true, curveType: 1 }), "BFLAN").metadata.animationInfo);
  assert.throws(() => updateBflanKeyframeInspector(step, { entry: 0, tag: 0, track: 0, keyframe: 0 }, {
    frameSize: 10, loop: false, frame: 0, value: 32768,
  }), /signed 16-bit/i);
  const hermite = structuredClone(extractCafeSections(makeBflan({ littleEndian: true, curveType: 2 }), "BFLAN").metadata.animationInfo);
  const keyframe = updateBflanKeyframeInspector(hermite, { entry: 0, tag: 0, track: 0, keyframe: 0 }, {
    frameSize: 10, loop: false, frame: 2, value: 1.25, slope: -0.5,
  });
  assert.equal(keyframe.value, 1.25);
  assert.equal(keyframe.slope, -0.5);
  assert.throws(() => updateBflanKeyframeInspector(hermite, { entry: 0, tag: 0, track: 0, keyframe: 0 }, {
    frameSize: 10, loop: false, frame: 2, value: 1, slope: Infinity,
  }), /slope must be a finite/i);
});

test("BFLAN track frame shifting preserves keyframe data and rejects overflow atomically", () => {
  const animation = structuredClone(extractCafeSections(makeBflan({ littleEndian: true, curveType: 2 }), "BFLAN").metadata.animationInfo);
  const track = animation.entries[0].tags[0].tracks[0];
  track.keyframes.push({ frame: 8, value: 3, slope: 0.25 });
  track.keyframeCount = 2;
  const shifted = shiftBflanTrackKeyframes(animation, { entry: 0, tag: 0, track: 0 }, 2.5);
  assert.deepEqual(shifted.map(({ frame, value, slope }) => [frame, value, slope]), [[7.5, 8.5, -1.25], [10.5, 3, 0.25]]);
  assert.throws(() => shiftBflanTrackKeyframes(animation, { entry: 0, tag: 0, track: 0 }, -8), /no frames were changed/i);
  assert.deepEqual(track.keyframes.map(({ frame }) => frame), [7.5, 10.5]);
  assert.throws(() => shiftBflanTrackKeyframes(animation, { entry: 0, tag: 0, track: 0 }, Infinity), /finite 32-bit/i);
});

test("BFLYT edit refuses identity, name, text, and non-finite coordinate changes", () => {
  const original = makeBflyt();
  const pane = structuredClone(extractCafeSections(original, "BFLYT").metadata.panes[0]);
  pane.name = "Other";
  assert.throws(() => encodeBflytPaneEdits(original, [pane]), /identity and text metadata/);
  const badPosition = structuredClone(extractCafeSections(original, "BFLYT").metadata.panes[0]);
  badPosition.translation[0] = Infinity;
  assert.throws(() => encodeBflytPaneEdits(original, [badPosition]), /finite numbers/);
  const badOrigin = structuredClone(extractCafeSections(original, "BFLYT").metadata.panes[0]);
  badOrigin.originX = 4;
  assert.throws(() => encodeBflytPaneEdits(original, [badOrigin]), /origins must be integers/);
  assert.throws(() => encodeBflytPaneEdits(original, []), /pane list and order/);
});

test("BFLYT txt1 text can be replaced in place without changing its UTF-16 storage span", () => {
  const original = makeBflytText();
  const parsed = extractCafeSections(original, "BFLYT");
  const edited = structuredClone(parsed.metadata.panes);
  assert.equal(edited[0].text, "Edit");
  edited[0].text = "Save";
  const rebuilt = encodeBflytPaneEdits(original, edited);
  assert.equal(extractCafeSections(rebuilt, "BFLYT").metadata.panes[0].text, "Save");
  assert.deepEqual(rebuilt.slice(0, 184), original.slice(0, 184));
  assert.deepEqual(rebuilt.slice(192), original.slice(192));
});

test("BFLYT txt1 text can be shortened and updates its encoded length", () => {
  const original = makeBflytText();
  const parsed = extractCafeSections(original, "BFLYT");
  const edited = structuredClone(parsed.metadata.panes);
  edited[0].text = "Go";
  const rebuilt = encodeBflytPaneEdits(original, edited);
  const result = extractCafeSections(rebuilt, "BFLYT").metadata.panes[0];
  assert.equal(result.text, "Go");
  assert.equal(result.textByteLength, 4);
  assert.equal(result.textLengthBytes, 6);
  assert.equal(result.maxTextLengthBytes, 6);
  assert.equal(rebuilt[188], 0);
  assert.equal(rebuilt[189], 0);
  assert.equal(rebuilt[190], 0);
  assert.equal(rebuilt[191], 0);
  assert.deepEqual(rebuilt.slice(194), original.slice(194));
});

test("BFLYT restricted text keeps its maximum length while updating actual text length", () => {
  const original = makeBflytText();
  original[20 + 94] |= 0x02;
  const parsed = extractCafeSections(original, "BFLYT");
  const edited = structuredClone(parsed.metadata.panes);
  edited[0].text = "Go";
  const rebuilt = encodeBflytPaneEdits(original, edited);
  const result = extractCafeSections(rebuilt, "BFLYT").metadata.panes[0];
  assert.equal(result.text, "Go");
  assert.equal(result.textLengthBytes, 6);
  assert.equal(result.maxTextLengthBytes, 10);
});

for (const littleEndian of [true, false]) {
  test(`BFLYT txt1 text reads and rebuilds as UTF-16 ${littleEndian ? "little" : "big"}-endian`, () => {
    const original = makeBflytText(littleEndian);
    const parsed = extractCafeSections(original, "BFLYT");
    const edited = structuredClone(parsed.metadata.panes);
    assert.equal(edited[0].text, "Edit");
    edited[0].text = "Save";
    const rebuilt = encodeBflytPaneEdits(original, edited);
    const result = extractCafeSections(rebuilt, "BFLYT").metadata.panes[0];
    assert.equal(result.text, "Save");
    assert.deepEqual(rebuilt.slice(194), original.slice(194));
  });
}

test("BFLYT txt1 text and line alignment values rebuild in place", () => {
  const original = makeBflytText();
  const parsed = extractCafeSections(original, "BFLYT");
  const edited = structuredClone(parsed.metadata.panes);
  edited[0].textAlignment = 2;
  edited[0].lineAlignment = 1;
  const rebuilt = encodeBflytPaneEdits(original, edited);
  const result = extractCafeSections(rebuilt, "BFLYT").metadata.panes[0];
  assert.equal(result.textAlignment, 2);
  assert.equal(result.lineAlignment, 1);
  assert.equal(rebuilt[20 + 92], 2);
  assert.equal(rebuilt[20 + 93], 1);
});

test("BFLYT text-box names can grow into relocated UTF-8 storage", () => {
  const original = makeBflytText();
  const parsed = extractCafeSections(original, "BFLYT");
  const edited = structuredClone(parsed.metadata.panes);
  assert.equal(edited[0].textBoxName, "Name");
  edited[0].textBoxName = "Label";
  const rebuilt = encodeBflytPaneEdits(original, edited);
  const result = extractCafeSections(rebuilt, "BFLYT").metadata.panes[0];
  assert.equal(result.textBoxName, "Label");
  assert.ok(result.textBoxNameOffset >= 180);
  assert.deepEqual(rebuilt.slice(28, 20 + 92), original.slice(28, 20 + 92));
});

test("BFLYT text styling fields rebuild in place while preserving unrelated sections", () => {
  const original = makeBflytText();
  const parsed = extractCafeSections(original, "BFLYT");
  const edited = structuredClone(parsed.metadata.panes);
  edited[0].fontTopColor = [1, 2, 3, 4];
  edited[0].fontSize = [22, 24];
  edited[0].characterSpace = 3.5;
  edited[0].shadowXY = [2, -3];
  edited[0].shadowBackColor = [4, 5, 6, 7];
  const rebuilt = encodeBflytPaneEdits(original, edited);
  const result = extractCafeSections(rebuilt, "BFLYT").metadata.panes[0];
  assert.deepEqual(result.fontTopColor, [1, 2, 3, 4]);
  assert.deepEqual(result.fontSize, [22, 24]);
  assert.equal(result.characterSpace, 3.5);
  assert.deepEqual(result.shadowXY, [2, -3]);
  assert.deepEqual(result.shadowBackColor, [4, 5, 6, 7]);
  assert.deepEqual(rebuilt.slice(0, 124), original.slice(0, 124));
  assert.deepEqual(rebuilt.slice(180), original.slice(180));
  edited[0].lineSpace = Infinity;
  assert.throws(() => encodeBflytPaneEdits(original, edited), /finite 32-bit float/);
  edited[0].lineSpace = parsed.metadata.panes[0].lineSpace;
  edited[0].fontBottomColor = [0, 0, 0, 256];
  assert.throws(() => encodeBflytPaneEdits(original, edited), /unsigned color bytes/);
});

test("BFLYT txt1 text can grow while embedded terminators remain refused", () => {
  const original = makeBflytText();
  const parsed = extractCafeSections(original, "BFLYT");
  const differentLength = structuredClone(parsed.metadata.panes);
  differentLength[0].text = "Longer";
  const rebuilt = encodeBflytPaneEdits(original, differentLength);
  assert.equal(extractCafeSections(rebuilt, "BFLYT").metadata.panes[0].text, "Longer");
  const embeddedNull = structuredClone(parsed.metadata.panes);
  embeddedNull[0].text = "Sa\0e";
  assert.throws(() => encodeBflytPaneEdits(original, embeddedNull), /null-free string/);
});

test("BFLYT grows txt1 strings and recalculates offsets, section size, and file size", () => {
  const textSection = makeBflytText().slice(20);
  const paddedTextSection = new Uint8Array(textSection.length + 4);
  paddedTextSection.set(textSection);
  paddedTextSection.set([0xd1, 0xd2, 0xd3, 0xd4], textSection.length);
  const littleEndian = true;
  new DataView(paddedTextSection.buffer).setUint32(4, paddedTextSection.length, littleEndian);
  const opaqueSection = new Uint8Array(12);
  opaqueSection.set(new TextEncoder().encode("uknw"), 0);
  new DataView(opaqueSection.buffer).setUint32(4, opaqueSection.length, littleEndian);
  opaqueSection.set([0x31, 0x42, 0x53, 0x64], 8);
  const trailing = Uint8Array.of(0xe1, 0xe2, 0xe3);
  const original = wrapBflytSections([paddedTextSection, opaqueSection], { trailing });
  const source = extractCafeSections(original, "BFLYT");
  const edited = structuredClone(source.metadata.panes);
  edited[0].text = "A longer translated caption";
  edited[0].textBoxName = "TranslatedName";

  const rebuilt = encodeBflytPaneEdits(original, edited);
  const reopened = extractCafeSections(rebuilt, "BFLYT");
  const pane = reopened.metadata.panes[0];
  assert.equal(pane.text, "A longer translated caption");
  assert.equal(pane.textBoxName, "TranslatedName");
  assert.ok(reopened.sections[0].size > paddedTextSection.length);
  assert.equal(new DataView(rebuilt.buffer).getUint32(12, littleEndian), rebuilt.length);
  assert.deepEqual(reopened.entries.find((entry) => entry.signature === "uknw").data, opaqueSection);
  assert.deepEqual(reopened.entries.find((entry) => entry.signature === "trailing").data, trailing);
  assert.deepEqual(
    reopened.entries.find((entry) => entry.signature === "txt1").data.slice(textSection.length, textSection.length + 4),
    Uint8Array.of(0xd1, 0xd2, 0xd3, 0xd4),
  );
  assert.ok(pane.textOffset >= paddedTextSection.length);
  assert.ok(pane.textBoxNameOffset >= pane.textOffset + pane.textLengthBytes);
});

test("BFLYT relocates multibyte txt1 text in big-endian layouts", () => {
  const original = makeBflytText(false);
  const edited = structuredClone(extractCafeSections(original, "BFLYT").metadata.panes);
  edited[0].text = "世界の表示";
  edited[0].textBoxName = "名前";
  const rebuilt = encodeBflytPaneEdits(original, edited);
  const reopened = extractCafeSections(rebuilt, "BFLYT");
  assert.equal(reopened.metadata.byteOrder, "big-endian");
  assert.equal(reopened.metadata.panes[0].text, "世界の表示");
  assert.equal(reopened.metadata.panes[0].textBoxName, "名前");
});

test("BFLYT recognized pane nesting reopens after edits and preserves boundary sections", () => {
  const paneSection = makeBflyt(true).slice(20);
  const sections = [
    makeCafeSection("pan1", paneSection),
    makeMarkerSection("pas1"),
    makeCafeSection("pic1", paneSection),
    makeMarkerSection("pas1"),
    makeCafeSection("pan1", paneSection),
    makeMarkerSection("pae1"),
    makeCafeSection("pic1", paneSection),
    makeMarkerSection("pae1"),
    makeCafeSection("pan1", paneSection),
  ];
  const original = wrapBflytSections(sections);
  const parsed = extractCafeSections(original, "BFLYT");
  assert.equal(parsed.metadata.paneHierarchyStatus, "supported");
  assert.deepEqual(parsed.metadata.paneHierarchy.map(({ sectionIndex, parentSectionIndex, depth }) =>
    [sectionIndex, parentSectionIndex, depth]), [
    [0, null, 0],
    [2, 0, 1],
    [4, 2, 2],
    [6, 0, 1],
    [8, null, 0],
  ]);
  assert.deepEqual(parsed.metadata.paneHierarchy[0].childSectionIndices, [2, 6]);
  const edited = structuredClone(parsed.metadata.panes);
  edited[2].width = 256;
  const rebuilt = encodeBflytPaneEdits(original, edited);
  const reopened = extractCafeSections(rebuilt, "BFLYT");
  assert.equal(reopened.metadata.panes[2].width, 256);
  assert.deepEqual(reopened.metadata.paneHierarchy, parsed.metadata.paneHierarchy);
  assert.deepEqual(reopened.entries.filter((entry) => ["pas1", "pae1"].includes(entry.signature))
    .map((entry) => entry.data), parsed.entries.filter((entry) => ["pas1", "pae1"].includes(entry.signature))
    .map((entry) => entry.data));
});

test("BFLYT pane trees can add a copied child and rebuild sizes and markers", () => {
  const unknown = makeOpaqueCafeSection("uNKn", new Uint8Array([0x91, 0x92, 0x93, 0x94]));
  const original = wrapBflytSections([
    unknown,
    makeCafeSection("pan1", makeBflyt(true).slice(20)),
    makeOpaqueCafeSection("mAt1", new Uint8Array([0x44, 0x55, 0x66, 0x77])),
  ]);
  const source = extractCafeSections(original, "BFLYT");
  const tree = {
    panes: structuredClone(source.metadata.panes),
    paneHierarchy: source.metadata.panes.map((pane) => ({
      sectionIndex: pane.sectionIndex,
      parentSectionIndex: null,
      depth: 0,
      childSectionIndices: [],
    })),
  };
  const edited = updateBflytPaneTree(tree, { type: "add", sectionIndex: 1 });
  const rebuilt = encodeBflytPaneEdits(original, edited);
  const reopened = extractCafeSections(rebuilt, "BFLYT");
  assert.equal(reopened.metadata.panes.length, 2);
  assert.deepEqual(reopened.metadata.paneHierarchy.map(({ parentSectionIndex, depth }) =>
    [parentSectionIndex, depth]), [[null, 0], [1, 1]]);
  assert.equal(reopened.metadata.panes[1].name, "Root Copy");
  assert.equal(reopened.metadata.sectionCount, 6);
  assert.equal(new DataView(rebuilt.buffer, rebuilt.byteOffset, rebuilt.byteLength).getUint32(12, true), rebuilt.length);
  const unknownAfter = reopened.entries.find((entry) => entry.signature === "uNKn");
  assert.deepEqual(unknownAfter.data, unknown);
  assert.deepEqual(reopened.entries.find((entry) => entry.signature === "mAt1").data,
    source.entries.find((entry) => entry.signature === "mAt1").data);
});

test("BFLYT pane trees can reparent and remove subtrees without changing unknown sections", () => {
  const original = wrapBflytSections([
    makeOpaqueCafeSection("uNKn", new Uint8Array([1, 2, 3, 4])),
    makeCafeSection("pan1", makeBflyt(true).slice(20)),
    makeMarkerSection("pas1"),
    makeCafeSection("pic1", makeBflyt(true, "pic1").slice(20)),
    makeMarkerSection("pae1"),
    makeCafeSection("bnd1", makeBflyt(true, "bnd1").slice(20)),
    makeOpaqueCafeSection("mAt1", new Uint8Array([5, 4, 3, 2])),
  ]);
  const source = extractCafeSections(original, "BFLYT");
  const tree = { panes: structuredClone(source.metadata.panes), paneHierarchy: structuredClone(source.metadata.paneHierarchy) };
  const reparented = updateBflytPaneTree(tree, { type: "reparent", sectionIndex: 3, parentSectionIndex: 5 });
  const rebuilt = encodeBflytPaneEdits(original, reparented);
  const reopened = extractCafeSections(rebuilt, "BFLYT");
  assert.deepEqual(reopened.metadata.paneHierarchy.map(({ sectionIndex, parentSectionIndex, depth }) =>
    [sectionIndex, parentSectionIndex, depth]), [[1, null, 0], [2, null, 0], [4, 2, 1]]);
  const removed = updateBflytPaneTree({
    panes: structuredClone(reopened.metadata.panes),
    paneHierarchy: structuredClone(reopened.metadata.paneHierarchy),
  }, { type: "remove", sectionIndex: 2 });
  const withoutSubtree = extractCafeSections(encodeBflytPaneEdits(rebuilt, removed), "BFLYT");
  assert.equal(withoutSubtree.metadata.panes.length, 1);
  assert.equal(withoutSubtree.metadata.paneHierarchyStatus, "not-encoded");
  assert.deepEqual(withoutSubtree.entries.find((entry) => entry.signature === "uNKn").data,
    source.entries.find((entry) => entry.signature === "uNKn").data);
  assert.deepEqual(withoutSubtree.entries.find((entry) => entry.signature === "mAt1").data,
    source.entries.find((entry) => entry.signature === "mAt1").data);
});

for (const littleEndian of [true, false]) {
  test(`BFLYT pane hierarchy rebuild respects ${littleEndian ? "little" : "big"}-endian section sizes`, () => {
    const original = wrapBflytSections([
      makeCafeSection("pan1", makeBflyt(littleEndian).slice(20)),
      makeMarkerSection("pas1", littleEndian),
      makeCafeSection("pic1", makeBflyt(littleEndian, "pic1").slice(20)),
      makeMarkerSection("pae1", littleEndian),
      makeCafeSection("bnd1", makeBflyt(littleEndian, "bnd1").slice(20)),
    ], { littleEndian });
    const parsed = extractCafeSections(original, "BFLYT");
    const edited = updateBflytPaneTree({
      panes: structuredClone(parsed.metadata.panes),
      paneHierarchy: structuredClone(parsed.metadata.paneHierarchy),
    }, { type: "reparent", sectionIndex: 2, parentSectionIndex: 4 });
    const rebuilt = encodeBflytPaneEdits(original, edited);
    const reopened = extractCafeSections(rebuilt, "BFLYT");
    assert.equal(reopened.metadata.byteOrder, littleEndian ? "little-endian" : "big-endian");
    assert.deepEqual(reopened.metadata.paneHierarchy.map(({ parentSectionIndex, depth }) =>
      [parentSectionIndex, depth]), [[null, 0], [null, 0], [1, 1]]);
    for (const entry of reopened.entries.filter((item) => Number.isInteger(item.sectionIndex))) {
      assert.equal(new DataView(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength)
        .getUint32(4, littleEndian), entry.size);
    }
    assert.equal(new DataView(rebuilt.buffer, rebuilt.byteOffset, rebuilt.byteLength)
      .getUint32(12, littleEndian), rebuilt.length);
  });
}

test("BFLYT pane tree editor rejects cycles and removing the last pane", () => {
  const original = makeBflyt();
  const pane = extractCafeSections(original, "BFLYT").metadata.panes[0];
  const tree = {
    panes: [pane],
    paneHierarchy: [{ sectionIndex: pane.sectionIndex, parentSectionIndex: null, depth: 0, childSectionIndices: [] }],
  };
  assert.throws(() => updateBflytPaneTree(tree, { type: "remove", sectionIndex: pane.sectionIndex }), /at least one/);
  const withChild = updateBflytPaneTree(tree, { type: "add", sectionIndex: pane.sectionIndex });
  const childId = withChild.panes[1].sectionIndex;
  assert.throws(() => updateBflytPaneTree(withChild, {
    type: "reparent", sectionIndex: pane.sectionIndex, parentSectionIndex: childId,
  }), /itself or one of its descendants/);
});

test("BFLYT ambiguous nesting markers do not produce a fabricated pane tree", () => {
  const paneSection = makeBflyt(true).slice(20);
  const parsed = extractCafeSections(wrapBflytSections([
    makeMarkerSection("pas1"),
    paneSection,
  ]), "BFLYT");
  assert.equal(parsed.metadata.paneHierarchyStatus, "unavailable");
  assert.equal(parsed.metadata.paneHierarchy, null);
});

test("BFLAN editor refuses changes to curve layout and values outside signed 16-bit", () => {
  const original = makeBflan();
  const parsed = extractCafeSections(original, "BFLAN");
  const changed = structuredClone(parsed.metadata.animationInfo);
  changed.entries[0].tags[0].tracks[0].keyframeCount = 2;
  assert.throws(() => encodeBflanKeyframeEdits(original, changed), /layout cannot change/);
  const outOfRange = structuredClone(parsed.metadata.animationInfo);
  outOfRange.entries[0].tags[0].tracks[0].keyframes[0].value = 40000;
  assert.throws(() => encodeBflanKeyframeEdits(original, outOfRange), /signed 16-bit/);
});
