import test from "node:test";
import assert from "node:assert/strict";
import { filterMiyamotoSprites, getMiyamotoSpriteCategories } from "./miyamoto-catalog.js";

const sprites = [
  { id: 0, name: "Goomba", categories: ["Enemies / Overworld", "Enemies / General"] },
  { id: 1, name: "Coin", categories: ["Items / Coins"] },
  { id: 2, name: "Hidden", categories: [] },
];

test("builds a stable unique sorted sprite category list", () => {
  assert.deepEqual(getMiyamotoSpriteCategories(sprites), [
    "Enemies / General",
    "Enemies / Overworld",
    "Items / Coins",
  ]);
});

test("filters sprite definitions by category without changing the catalog", () => {
  assert.deepEqual(filterMiyamotoSprites(sprites, "Items / Coins").map((sprite) => sprite.id), [1]);
  assert.equal(filterMiyamotoSprites(sprites).length, sprites.length);
  assert.equal(filterMiyamotoSprites(sprites, "Missing").length, 0);
});
