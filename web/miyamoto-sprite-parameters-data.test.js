import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getMiyamotoSpriteParameterDescriptors } from "./miyamoto-sprite-parameters.js";

const catalog = JSON.parse(readFileSync(new URL("./miyamoto-sprite-parameters.json", import.meta.url), "utf8"));

test("source sprite-setting catalog safely exposes supported parameters for all 724 sprites", () => {
  assert.equal(catalog.sprites.length, 724);
  let editableCount = 0;
  let readOnlyCount = 0;
  for (const sprite of catalog.sprites) {
    const result = getMiyamotoSpriteParameterDescriptors(sprite);
    editableCount += result.parameters.length;
    readOnlyCount += result.unsupportedCount;
  }
  assert.equal(editableCount, 2595);
  assert.equal(readOnlyCount, 103);
  assert.ok(catalog.sprites.find((sprite) => sprite.id === 0).controls.length > 0);
});
