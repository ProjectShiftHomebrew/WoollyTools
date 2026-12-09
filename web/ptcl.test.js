import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { applyPtclColorJson, ptclColorsToJson, ptclTextureToGtx, readPtcl, replacePtclTexture } from "./ptcl.js";

const url = new URL("../../../generated-artifacts/yww-extracted/Yoshi's Woolly World/Yoshi's Woolly World [AYCE0101]/content/effect/particle/YsEffect/YsEffect.ptcl", import.meta.url);
const ptcl = existsSync(url) ? new Uint8Array(readFileSync(url)) : null;

test("rejects non-PTCL data", () => {
  assert.throws(() => readPtcl(new Uint8Array(128)), /EFTF\/SPBD/);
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
