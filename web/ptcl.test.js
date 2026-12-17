import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { applyPtclColorJson, ptclColorPreview, ptclColorsToJson, ptclTextureToGtx, readPtcl, replacePtclTexture } from "./ptcl.js";
import { inspectSwitchFile } from "./switch-toolbox-browser.js";

const url = new URL("../../../generated-artifacts/yww-extracted/Yoshi's Woolly World/Yoshi's Woolly World [AYCE0101]/content/effect/particle/YsEffect/YsEffect.ptcl", import.meta.url);
const allowLocalGameFixtures = process.env.WOOLLYTOOLS_ENABLE_GAME_FIXTURE_TESTS === "1";
const ptcl = allowLocalGameFixtures && existsSync(url) ? new Uint8Array(readFileSync(url)) : null;

function makeSyntheticPtcl() {
  const bytes = new Uint8Array(0xa00);
  const view = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  const writeString = (offset, value) => bytes.set(encoder.encode(`${value}\0`), offset);
  bytes.set(encoder.encode("EFTF"), 0);
  view.setUint32(4, 1, false);
  view.setUint32(8, 1, false);
  view.setUint32(0x10, 0x500, false);
  view.setUint32(72 + 16, 1, false);
  view.setUint32(72 + 20, 0x100, false);
  view.setUint32(0x100, 0x200, false);
  view.setUint32(72 + 8, 0x40, false);
  view.setUint32(0x200 + 56, 0x60, false);
  writeString(0x540, "synthetic_set");
  writeString(0x560, "synthetic_emitter");
  const colorOffset = 0x200 + 1616;
  for (let key = 0; key < 16; key += 1) {
    for (let channel = 0; channel < 4; channel += 1) {
      view.setFloat32(colorOffset + key * 16 + channel * 4, (key + channel + 1) / 32, false);
    }
  }
  return bytes;
}

test("rejects non-PTCL data", () => {
  assert.throws(() => readPtcl(new Uint8Array(128)), /EFTF\/SPBD/);
});

test("PTCL supported color edits update the preview and survive serialization/reopening", () => {
  const source = makeSyntheticPtcl();
  const parsed = readPtcl(source);
  assert.equal(parsed.emitterSets[0].emitters[0].name, "synthetic_emitter");
  const records = ptclColorsToJson(parsed);
  const before = ptclColorPreview(records, 0);
  assert.equal(before.color0[2][0], 3 / 32);

  records[0].color0[2] = [0.9, 0.35, 0.1, 0.75];
  records[0].color1[7] = [0.2, 0.4, 0.8, 0.5];
  const afterPreview = ptclColorPreview(records, 0);
  assert.deepEqual(afterPreview.color0[2], [0.9, 0.35, 0.1, 0.75]);
  assert.deepEqual(afterPreview.color1[7], [0.2, 0.4, 0.8, 0.5]);

  const edited = applyPtclColorJson(source, parsed, records);
  const reopened = readPtcl(edited);
  assert.deepEqual(reopened.emitterSets[0].emitters[0].color0[2], [0.9, 0.35, 0.1, 0.75].map(Math.fround));
  assert.deepEqual(reopened.emitterSets[0].emitters[0].color1[7], [0.2, 0.4, 0.8, 0.5].map(Math.fround));
  const reopenedPreview = ptclColorPreview(ptclColorsToJson(reopened), 0);
  assert.deepEqual(reopenedPreview.color0[2], [0.9, 0.35, 0.1, 0.75].map(Math.fround));
  assert.deepEqual(reopenedPreview.color1[7], [0.2, 0.4, 0.8, 0.5].map(Math.fround));
  assert.throws(() => ptclColorPreview([{ color0: [], color1: [] }]), /8 \[R, G, B, A\]/);
});

test("PTCL workbench inspection identifies color-only editing and simulation limits", async () => {
  const inspected = await inspectSwitchFile(makeSyntheticPtcl(), "synthetic.ptcl");
  assert.equal(inspected.format, "PTCL effect");
  assert.match(inspected.metadata.note, /emitter color tables/i);
  assert.match(inspected.metadata.note, /speed, lifetime, scale, and simulation editing are unsupported/i);
});

test("reads the YWW effect PTCL emitter sets and shared textures", { skip: !ptcl && "YWW dump not present" }, () => {
  const parsed = readPtcl(ptcl);
  assert.equal(parsed.header.signature, "EFTF");
  assert.equal(parsed.emitterSets.length, 386);
  assert.equal(parsed.emitterSets.reduce((sum, set) => sum + set.emitters.length, 0), 1146);
  assert.equal(parsed.textures.length, 82);
  assert.equal(parsed.emitterSets[1].name, "bbl_burst_00_ef");
  assert.deepEqual(parsed.emitterSets[1].emitters.map((emitter) => emitter.name), ["glow", "twinkle_star_01", "punc"]);
  const gtx = ptclTextureToGtx(ptcl, parsed, 0);
  assert.equal(new TextDecoder().decode(gtx.subarray(0, 4)), "Gfx2");
});

test("color edits and texture replacement change only their own bytes", { skip: !ptcl && "YWW dump not present" }, () => {
  const parsed = readPtcl(ptcl);
  const records = ptclColorsToJson(parsed);
  records[0].color0[0] = [0.5, 0.25, 0.125, 1];
  const edited = applyPtclColorJson(ptcl, parsed, records);
  const reread = readPtcl(edited);
  assert.deepEqual(reread.emitterSets[0].emitters[0].color0[0], [0.5, 0.25, 0.125, 1]);
  let changed = 0;
  for (let index = 0; index < ptcl.length; index += 1) if (ptcl[index] !== edited[index]) changed += 1;
  assert.ok(changed > 0 && changed <= 16);
  // Round-trip the texture through its own GTX wrapper: bytes must be identical.
  const same = replacePtclTexture(ptcl, parsed, 3, ptclTextureToGtx(ptcl, parsed, 3));
  assert.deepEqual(same, ptcl);
  assert.throws(() => replacePtclTexture(ptcl, parsed, 3, ptclTextureToGtx(ptcl, parsed, 0)), /does not match|needs/);
  records[0].emitter = "wrong";
  assert.throws(() => applyPtclColorJson(ptcl, parsed, records), /No emitter matches/);
});
