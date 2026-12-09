import spriteArtMap from "./miyamoto-sprite-art-map.json" with { type: "json" };

export const MIYAMOTO_SPRITE_ARTWORK_MAX_FILES = 1_500;
export const MIYAMOTO_SPRITE_ARTWORK_MAX_BYTES = 100 * 1024 * 1024;

const mappedImageNames = new Set(
  Object.values(spriteArtMap.sprites).flat().map((name) => name.toLocaleLowerCase()),
);

export function indexMiyamotoSpriteArtworkFiles(inputFiles) {
  const files = Array.from(inputFiles || []);
  if (!files.length) throw new Error("Choose the sprites folder from an extracted Miyamoto distribution.");
  if (files.length > MIYAMOTO_SPRITE_ARTWORK_MAX_FILES) {
    throw new RangeError(`The artwork folder contains more than ${MIYAMOTO_SPRITE_ARTWORK_MAX_FILES.toLocaleString()} files.`);
  }
  const byName = new Map();
  let totalBytes = 0;
  for (const file of files) {
    if (!file || typeof file.name !== "string" || !/\.png$/i.test(file.name)) continue;
    totalBytes += Number(file.size) || 0;
    if (totalBytes > MIYAMOTO_SPRITE_ARTWORK_MAX_BYTES) {
      throw new RangeError("The selected sprite artwork exceeds the 100 MiB browser safety limit.");
    }
    const key = file.name.toLocaleLowerCase();
    if (mappedImageNames.has(key) && !byName.has(key)) byName.set(key, file);
  }
  if (!byName.size) {
    throw new Error("No Miyamoto sprite artwork matched. Choose the miyamotodata/sprites folder.");
  }
  return {
    files: byName,
    matchedImages: byName.size,
    mappedImages: mappedImageNames.size,
    spriteTypeCount: Object.keys(spriteArtMap.sprites).length,
  };
}

export function getMiyamotoSpriteArtworkNames(spriteId) {
  return spriteArtMap.sprites[String(Number(spriteId))] || [];
}
