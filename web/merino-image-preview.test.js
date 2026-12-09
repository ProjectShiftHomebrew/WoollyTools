import assert from "node:assert/strict";
import test from "node:test";

import {
  createMerinoImagePreviewBlob,
  getMerinoImagePreviewMime,
  MERINO_IMAGE_PREVIEW_MAX_BYTES,
} from "./merino-image-preview.js";

test("recognizes supported raster image extensions without trusting filename case", () => {
  assert.equal(getMerinoImagePreviewMime("content/texture.PNG"), "image/png");
  assert.equal(getMerinoImagePreviewMime("photo.jpeg"), "image/jpeg");
  assert.equal(getMerinoImagePreviewMime("anim.gif"), "image/gif");
  assert.equal(getMerinoImagePreviewMime("model.gtx"), null);
  assert.equal(getMerinoImagePreviewMime("image.svg"), null);
});

test("creates local image blobs and refuses unsupported or oversized content", () => {
  const blob = createMerinoImagePreviewBlob("image.webp", Uint8Array.of(1, 2, 3));
  assert.equal(blob.type, "image/webp");
  assert.equal(blob.size, 3);
  assert.throws(() => createMerinoImagePreviewBlob("image.svg", Uint8Array.of(1)), /supported browser image/i);
  assert.throws(() => createMerinoImagePreviewBlob("image.png", new Uint8Array(MERINO_IMAGE_PREVIEW_MAX_BYTES + 1)), /32 MiB/i);
});
