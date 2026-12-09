export function getMiyamotoSpriteCategories(sprites) {
  return [...new Set(sprites.flatMap((sprite) => sprite.categories || []))]
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right));
}

export function filterMiyamotoSprites(sprites, category = "") {
  if (!category) return sprites;
  return sprites.filter((sprite) => (sprite.categories || []).includes(category));
}
