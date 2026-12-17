import assert from "node:assert/strict";
import test from "node:test";
import { extractCafeShader } from "./cafe-shader.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

function makeGsh(stageKind = 5, payload = new Uint8Array([0x10, 0x20, 0x30, 0x40])) {
  const bytes = new Uint8Array(64 + payload.length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("Gfx2"), 0);
  view.setUint32(4, 32, false);
  view.setUint32(8, 1, false);
  view.setUint32(12, 0, false);
  bytes.set(new TextEncoder().encode("BLK{"), 32);
  view.setUint32(36, 32, false);
  view.setUint32(48, stageKind, false);
  view.setUint32(52, payload.length, false);
  view.setUint32(56, 1, false);
  view.setUint32(60, 0, false);
  bytes.set(payload, 64);
  return bytes;
}

function makeFsha() {
  const bytes = new Uint8Array(0x240);
  const view = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  const relative = (field, target) => view.setInt32(field, target - field, false);
  bytes.set(encoder.encode("FSHA"), 0);
  bytes[4] = 3;
  bytes[5] = 5;
  view.setUint16(8, 0xfeff, false);
  view.setUint32(12, bytes.length, false);
  view.setUint16(36, 1, false);
  relative(20, 0x60);
  relative(32, 0x70);
  relative(44, 0x80);
  bytes.set(encoder.encode("sample_shader\0"), 0x60);
  bytes.set(encoder.encode("shaders/sample\0"), 0x70);
  view.setUint32(0x84, 1, false);
  relative(0x80 + 24 + 8, 0x100);
  relative(0x80 + 24 + 12, 0x140);
  bytes.set(encoder.encode("model0\0"), 0x100);
  view.setUint16(0x140 + 2, 2, false);
  view.setUint16(0x140 + 4, 1, false);
  return bytes;
}

test("FSHA inspection exposes safe model metadata without implying recompilation", async () => {
  const inspected = await inspectSwitchFile(makeFsha(), "sample.bfsha");
  assert.equal(inspected.format, "BFSHA shader archive");
  assert.equal(inspected.metadata.kind, "BFSHA");
  assert.equal(inspected.metadata.models[0].name, "model0");
  assert.equal(inspected.metadata.models[0].staticOptionCount, 2);
  assert.equal(inspected.metadata.models[0].dynamicOptionCount, 1);
  assert.equal(inspected.entries.length, 0);
  assert.match(inspected.metadata.note, /shader editing\/recompilation is unsupported/i);
  assert.match(inspected.metadata.note, /real-file compatibility is not verified/i);
});

test("GSH extraction exposes embedded vertex shader programs", () => {
  const payload = new Uint8Array([0x10, 0x20, 0x30, 0x40]);
  const parsed = extractCafeShader(makeGsh(5, payload));
  assert.equal(parsed.metadata.kind, "GSH");
  assert.equal(parsed.programs.length, 1);
  assert.equal(parsed.programs[0].stage, "vertex");
  assert.deepEqual(parsed.programs[0].data, payload);
});

test("GSH extraction rejects archives without recognized shader stages", () => {
  assert.throws(() => extractCafeShader(makeGsh(4)), /no recognized GX2 programs/i);
});

test("the workbench exposes GSH stage programs as child entries", async () => {
  const inspected = await inspectSwitchFile(makeGsh(), "test.gsh");
  assert.equal(inspected.format, "GSH shader library");
  assert.equal(inspected.metadata.programCount, 1);
  assert.match(inspected.metadata.note, /shader editing\/recompilation is unsupported/i);
  assert.equal(inspected.entries[0].name, "0_vertex.bin");
  assert.deepEqual(inspected.entries[0].data, new Uint8Array([0x10, 0x20, 0x30, 0x40]));
});
