const IMAGE_TYPES = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".avif", "image/avif"],
]);

export const MERINO_IMAGE_PREVIEW_MAX_BYTES = 32 * 1024 * 1024;

export function getMerinoImagePreviewMime(name) {
  const extension = String(name || "").match(/\.[^.\\/]+$/)?.[0]?.toLowerCase();
  return extension ? IMAGE_TYPES.get(extension) || null : null;
}

export function createMerinoImagePreviewBlob(name, data) {
  const mime = getMerinoImagePreviewMime(name);
  if (!mime) throw new Error("This file is not a supported browser image format.");
  if (!(data instanceof Uint8Array)) throw new TypeError("Image preview requires local byte data.");
  if (!data.length || data.length > MERINO_IMAGE_PREVIEW_MAX_BYTES) {
    throw new RangeError("Image previews must be between 1 byte and 32 MiB.");
  }
  return new Blob([data], { type: mime });
}
