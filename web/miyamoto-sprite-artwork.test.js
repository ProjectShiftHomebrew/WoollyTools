import test from "node:test";
import assert from "node:assert/strict";
import {
  getMiyamotoSpriteArtworkNames,
  indexMiyamotoSpriteArtworkFiles,
  MIYAMOTO_SPRITE_ARTWORK_MAX_BYTES,
  MIYAMOTO_SPRITE_ARTWORK_MAX_FILES,
} from "./miyamoto-sprite-artwork.js";

test("Miyamoto sprite artwork map resolves known IDs to the desktop image files", () => {
  assert.deepEqual(getMiyamotoSpriteArtworkNames(0), ["goomba.png"]);
  assert.deepEqual(getMiyamotoSpriteArtworkNames(45), ["star_coin.png"]);
  assert.deepEqual(getMiyamotoSpriteArtworkNames(99999), []);
});

test("sprite artwork folder indexing matches names case-insensitively and ignores unrelated PNGs", () => {
  const goomba = { name: "Goomba.PNG", size: 10 };
  const unknown = { name: "not-a-miyamoto-sprite.png", size: 10 };
  const result = indexMiyamotoSpriteArtworkFiles([goomba, unknown, { name: "notes.txt", size: 10 }]);
  assert.equal(result.files.get("goomba.png"), goomba);
  assert.equal(result.matchedImages, 1);
  assert.ok(result.spriteTypeCount >= 300);
});

test("sprite artwork folder indexing refuses empty, mismatched, oversized, and excessive inputs", () => {
  assert.throws(() => indexMiyamotoSpriteArtworkFiles([]), /choose the sprites folder/i);
  assert.throws(() => indexMiyamotoSpriteArtworkFiles([{ name: "unrelated.png", size: 1 }]), /No Miyamoto sprite artwork matched/i);
  assert.throws(() => indexMiyamotoSpriteArtworkFiles([{ name: "goomba.png", size: MIYAMOTO_SPRITE_ARTWORK_MAX_BYTES + 1 }]), /100 MiB/i);
  assert.throws(() => indexMiyamotoSpriteArtworkFiles(
    Array.from({ length: MIYAMOTO_SPRITE_ARTWORK_MAX_FILES + 1 }, (_, index) => ({ name: `file-${index}.txt`, size: 0 })),
  ), /more than/i);
});
