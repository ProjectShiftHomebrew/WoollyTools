import assert from "node:assert/strict";
import test from "node:test";
import catalog from "./miyamoto-sprite-catalog.json" with { type: "json" };

test("bundled Miyamoto sprite catalog has unique, named entries and useful metadata", () => {
  assert.equal(catalog.sprites.length, 724);
  const ids = new Set(catalog.sprites.map((sprite) => sprite.id));
  assert.equal(ids.size, catalog.sprites.length);
  assert.equal(catalog.sprites[0].id, 0);
  assert.equal(catalog.sprites[0].name, "Goomba");
  assert.ok(catalog.sprites[0].notes.length > 0);
  assert.ok(catalog.sprites.every((sprite) =>
    Number.isInteger(sprite.id) &&
    typeof sprite.name === "string" &&
    Array.isArray(sprite.categories)));
  assert.match(catalog.source, /GPL-3\.0/);
});
