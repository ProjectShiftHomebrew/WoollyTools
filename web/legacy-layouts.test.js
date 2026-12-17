import test from "node:test";
import assert from "node:assert/strict";
import {
  inspectLegacyLayout,
  rebuildLegacyAnimation,
  rebuildLegacyLayout,
} from "./legacy-layouts.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

const text = (value) => new TextEncoder().encode(value);

function paneSection(signature, name, kind, littleEndian, size = 84) {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  bytes.set(text(signature), 0);
  view.setUint32(4, size, littleEndian);
  bytes[8] = 3;
  bytes[9] = 4;
  bytes[10] = 220;
  bytes[11] = 0x31;
  bytes.set(text(name), 12);
  if (kind === "BRLYT") bytes.set(text("User"), 28);
  const floats = (offset, values) => values.forEach((value, i) => view.setFloat32(offset + i * 4, value, littleEndian));
  floats(36, [1.25, -2.5, 3]);
  floats(48, [0, 90, 0]);
  floats(60, [1, 1]);
  view.setFloat32(68, 320, littleEndian);
  view.setFloat32(72, 240, littleEndian);
  if (signature === "txt1") {
    view.setUint16(84, 4, littleEndian);
    view.setUint16(86, 12, littleEndian);
    view.setUint16(88, 0, littleEndian);
    view.setUint16(90, 0, littleEndian);
    bytes[92] = 2;
    bytes[93] = 1;
    view.setUint32(96, 124, littleEndian);
    bytes.set([255, 250, 245, 255, 1, 2, 3, 255], 100);
    floats(108, [16, 18]);
    view.setFloat32(116, 0.5, littleEndian);
    view.setFloat32(120, 1.5, littleEndian);
    bytes[124] = littleEndian ? 0x4f : 0;
    bytes[125] = littleEndian ? 0 : 0x4f;
    bytes[126] = 0;
    bytes[127] = 0;
    bytes[128] = 0;
    bytes[129] = 0;
  }
  return bytes;
}

function marker(signature, littleEndian) {
  const bytes = new Uint8Array(8);
  bytes.set(text(signature));
  new DataView(bytes.buffer).setUint32(4, 8, littleEndian);
  return bytes;
}

function materialSection(name, littleEndian) {
  const bytes = new Uint8Array(40);
  const view = new DataView(bytes.buffer);
  bytes.set(text("mat1"));
  view.setUint32(4, bytes.length, littleEndian);
  view.setUint16(8, 1, littleEndian);
  view.setUint32(12, 20, littleEndian);
  bytes.set(text(name), 20);
  return bytes;
}

function layoutFile(kind, littleEndian, sections) {
  const size = 20 + sections.reduce((sum, section) => sum + section.length, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  const magic = kind === "BCLYT" ? "CLYT" : "RLYT";
  bytes.set(text(magic));
  view.setUint16(4, littleEndian ? 0xfffe : 0xfeff, false);
  if (kind === "BCLYT") {
    view.setUint16(6, 20, littleEndian);
    view.setUint32(8, 0x02000000, littleEndian);
    view.setUint32(12, size, littleEndian);
    view.setUint16(16, sections.length, littleEndian);
  } else {
    view.setUint16(6, 8, littleEndian);
    view.setUint32(8, size, littleEndian);
    view.setUint16(12, 20, littleEndian);
    view.setUint16(14, sections.length, littleEndian);
  }
  let at = 20;
  for (const section of sections) {
    bytes.set(section, at);
    at += section.length;
  }
  return bytes;
}

function animationFile(kind, littleEndian, curveCode = 1) {
  const sectionSize = curveCode === 2 ? 96 : 92;
  const section = new Uint8Array(sectionSize);
  const view = new DataView(section.buffer);
  section.set(text("pai1"));
  view.setUint32(4, sectionSize, littleEndian);
  view.setUint16(8, 60, littleEndian);
  section[10] = 0;
  view.setUint16(12, 0, littleEndian);
  view.setUint16(14, 1, littleEndian);
  view.setUint32(16, 20, littleEndian);
  view.setUint32(20, 24, littleEndian);
  section.set(text("Pane"), 24);
  section[44] = 1;
  section[45] = 0;
  view.setUint32(48, 28, littleEndian);
  section.set(text(kind === "BRLAN" ? "RLPA" : "CLPA"), 52);
  section[56] = 1;
  view.setUint32(60, 12, littleEndian);
  section[64] = 2;
  section[65] = 0;
  section[66] = curveCode;
  view.setUint16(68, 1, littleEndian);
  view.setUint32(72, 12, littleEndian);
  view.setFloat32(76, 5, littleEndian);
  if (curveCode === 2) {
    view.setFloat32(80, -7.25, littleEndian);
    view.setFloat32(84, 0.5, littleEndian);
  } else {
    view.setInt16(80, -7, littleEndian);
  }
  section.fill(0x6b, curveCode === 2 ? 88 : 84);
  const total = 20 + section.length;
  const bytes = new Uint8Array(total);
  const header = new DataView(bytes.buffer);
  bytes.set(text(kind === "BCLAN" ? "CLAN" : "RLAN"));
  header.setUint16(4, littleEndian ? 0xfffe : 0xfeff, false);
  if (kind === "BCLAN") {
    header.setUint16(6, 20, littleEndian);
    header.setUint32(8, 0x02000000, littleEndian);
    header.setUint32(12, total, littleEndian);
    header.setUint16(16, 1, littleEndian);
  } else {
    header.setUint16(6, 8, littleEndian);
    header.setUint32(8, total, littleEndian);
    header.setUint16(12, 20, littleEndian);
    header.setUint16(14, 1, littleEndian);
  }
  bytes.set(section, 20);
  return bytes;
}

for (const [kind, littleEndian] of [["BCLYT", false], ["BRLYT", true]]) {
  test(`${kind} decodes nested panes, text, materials, and byte order`, () => {
    const root = paneSection("pan1", "Root", kind, littleEndian);
    const label = paneSection("txt1", "Label", kind, littleEndian, 130);
    const materials = materialSection("PanelMaterial", littleEndian);
    const opaque = new Uint8Array(12);
    opaque.set(text("zzzz"));
    new DataView(opaque.buffer).setUint32(4, opaque.length, littleEndian);
    opaque.fill(0xa5, 8);
    const bytes = layoutFile(kind, littleEndian, [
      materials, root, marker("pas1", littleEndian), label, marker("pae1", littleEndian), opaque,
    ]);
    const result = inspectLegacyLayout(bytes, kind);
    assert.equal(result.capabilities.save, true);
    assert.equal(result.metadata.byteOrder, littleEndian ? "little-endian" : "big-endian");
    assert.deepEqual(result.metadata.panes.map(({ name, depth, parentSectionIndex }) => [name, depth, parentSectionIndex]), [
      ["Root", 0, null], ["Label", 1, 1],
    ]);
    assert.equal(result.metadata.texts[0].text, "O");
    assert.deepEqual(result.metadata.materials, [{ index: 0, name: "PanelMaterial" }]);
    assert.equal(result.metadata.panes[1].fontSize[0], 16);
    assert.deepEqual(result.entries.at(-1).data, opaque);

    const panes = structuredClone(result.metadata.panes);
    panes[1].translation = [9, 8, 7];
    panes[1].visible = false;
    const rebuilt = rebuildLegacyLayout(bytes, panes);
    const reopened = inspectLegacyLayout(rebuilt, kind);
    assert.deepEqual(reopened.metadata.panes[1].translation, [9, 8, 7]);
    assert.equal(reopened.metadata.panes[1].visible, false);
    assert.deepEqual(rebuilt.slice(-opaque.length), opaque);
    assert.deepEqual(rebuilt.slice(reopened.metadata.sections[1].offset,
      reopened.metadata.sections[1].offset + root.length), root);
    const unsafe = structuredClone(result.metadata.panes);
    unsafe[1].text = "Changed";
    assert.throws(() => rebuildLegacyLayout(bytes, unsafe), /identity, order, and count/);
  });
}

test("Wii reversed-magic layout files retain the normalized pane tree", () => {
  const bytes = layoutFile("BRLYT", true, [paneSection("pan1", "Root", "BRLYT", true)]);
  bytes.set(text("TYLR"), 0);
  bytes.set(text("1nap"), 20);
  const result = inspectLegacyLayout(bytes, "BRLYT");
  assert.equal(result.metadata.sections[0].signature, "pan1");
  assert.equal(result.metadata.panes[0].name, "Root");
});

for (const [kind, littleEndian, curveCode] of [["BCLAN", true, 1], ["BRLAN", false, 2]]) {
  test(`${kind} decodes and rebuilds ${curveCode === 2 ? "Hermite" : "step"} animation values`, () => {
    const bytes = animationFile(kind, littleEndian, curveCode);
    const analysis = inspectLegacyLayout(bytes, kind);
    assert.equal(analysis.capabilities.edit, true);
    assert.equal(analysis.metadata.animation.entries[0].paneName, "Pane");
    assert.equal(analysis.metadata.animation.entries[0].tags[0].tracks[0].keyframes[0].value,
      curveCode === 2 ? -7.25 : -7);
    const animation = structuredClone(analysis.metadata.animation);
    animation.frameSize = 120;
    animation.loop = true;
    animation.entries[0].tags[0].tracks[0].keyframes[0] = {
      frame: 12.5,
      value: curveCode === 2 ? 15.25 : 15,
      ...(curveCode === 2 ? { slope: -0.75 } : {}),
    };
    const rebuilt = rebuildLegacyAnimation(bytes, animation);
    const next = inspectLegacyLayout(rebuilt, kind).metadata.animation;
    assert.equal(next.frameSize, 120);
    assert.equal(next.loop, true);
    assert.deepEqual(next.entries[0].tags[0].tracks[0].keyframes[0], {
      frame: 12.5,
      value: curveCode === 2 ? 15.25 : 15,
      ...(curveCode === 2 ? { slope: -0.75 } : {}),
    });
    assert.deepEqual(rebuilt.slice(20 + (curveCode === 2 ? 88 : 84)),
      bytes.slice(20 + (curveCode === 2 ? 88 : 84)));
  });
}

test("layout readers reject malformed section lengths and broken hierarchy markers", () => {
  const littleEndian = true;
  const malformed = layoutFile("BRLYT", littleEndian, [marker("pan1", littleEndian)]);
  new DataView(malformed.buffer).setUint32(24, 0xffff, littleEndian);
  assert.throws(() => inspectLegacyLayout(malformed, "BRLYT"), /invalid signature or size/);
  const unclosed = layoutFile("BCLYT", littleEndian, [
    paneSection("pan1", "Root", "BCLYT", littleEndian), marker("pas1", littleEndian),
  ]);
  assert.equal(inspectLegacyLayout(unclosed, "BCLYT").metadata.paneHierarchyStatus, "unavailable");
  const shortAnimation = animationFile("BCLAN", true);
  new DataView(shortAnimation.buffer).setUint32(20 + 4, 7, true);
  assert.throws(() => inspectLegacyLayout(shortAnimation, "BCLAN"), /invalid signature or size/);
});

test("BLO is identified as preview-only and preserves raw sections", () => {
  const section = new Uint8Array(24);
  const view = new DataView(section.buffer);
  section.set(text("PAN1"));
  view.setUint32(4, section.length, false);
  section[8] = 6;
  section[9] = 1;
  section.set(text("Root"), 12);
  view.setUint16(16, 10, false);
  view.setUint16(18, 20, false);
  view.setUint16(20, 100, false);
  view.setInt16(22, 50, false);
  const bytes = new Uint8Array(16 + section.length);
  const viewHeader = new DataView(bytes.buffer);
  bytes.set(text("SCRNblo1"));
  viewHeader.setUint32(8, bytes.length, false);
  viewHeader.setUint32(12, 1, false);
  bytes.set(section, 16);
  const result = inspectLegacyLayout(bytes, "BLO");
  assert.equal(result.capabilities.save, false);
  assert.equal(result.metadata.panes[0].name, "Root");
  assert.equal(result.metadata.panes[0].width, 100);
  assert.deepEqual(result.entries[0].data, section);
});

test("Switch WebBox routes all five legacy layout families by signature and extension", async () => {
  const bclyt = layoutFile("BCLYT", true, [paneSection("pan1", "Root", "BCLYT", true)]);
  const brlyt = layoutFile("BRLYT", false, [paneSection("pan1", "Root", "BRLYT", false)]);
  const bclan = animationFile("BCLAN", true);
  const brlan = animationFile("BRLAN", false);
  const blo = new Uint8Array(16);
  blo.set(text("SCRNblo1"));
  new DataView(blo.buffer).setUint32(8, 16, false);
  new DataView(blo.buffer).setUint32(12, 0, false);
  for (const [bytes, fileName, expected] of [
    [bclyt, "theme.bin", "BCLYT layout"],
    [brlyt, "theme.brlyt", "BRLYT layout"],
    [bclan, "motion.bin", "BCLAN animation"],
    [brlan, "motion.brlan", "BRLAN animation"],
    [blo, "screen.bl0", "BLO layout"],
  ]) {
    const inspected = await inspectSwitchFile(bytes, fileName);
    assert.equal(inspected.format, expected);
    assert.equal(inspected.familyEditor.kind, expected === "BLO layout" ? "read-only"
      : expected.endsWith("animation") ? "legacy-animation" : "legacy-layout");
    if (expected === "BLO layout") assert.equal(inspected.familyEditor.editable, false);
  }
});
