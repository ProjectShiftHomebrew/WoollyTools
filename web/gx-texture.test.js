import test from "node:test";
import assert from "node:assert/strict";
import { decodeGxTexturePreview, setGxTextureDecoder } from "./gx-texture.js";

test("routes supported GX payloads to the separate offline decoder", () => {
  const rgba = new Uint8Array([255, 0, 0, 255]);
  setGxTextureDecoder((input, width, height, storageWidth, storageHeight, format) => {
    assert.deepEqual([...input], [0xaa]);
    assert.deepEqual([width, height, storageWidth, storageHeight, format], [1, 1, 8, 8, 0]);
    return rgba;
  });

  const preview = decodeGxTexturePreview(new Uint8Array([0xaa]), {
    width: 1, height: 1, storageWidth: 8, storageHeight: 8, format: 0,
  });
  assert.equal(preview.status, "preview");
  assert.equal(preview.format, "I4");
  assert.equal(preview.rgba, rgba);
});

test("leaves indexed and unknown GX formats labeled raw", () => {
  setGxTextureDecoder(() => {
    throw new Error("unsupported data must not reach the preview decoder");
  });

  const indexed = decodeGxTexturePreview(new Uint8Array([0]), {
    width: 8, height: 8, format: 8,
  });
  assert.equal(indexed.status, "raw");
  assert.equal(indexed.format, "C4");
  assert.match(indexed.note, /external palette/);
  assert.equal(indexed.rgba, null);

  const unknown = decodeGxTexturePreview(new Uint8Array([0]), {
    width: 8, height: 8, format: 7,
  });
  assert.equal(unknown.status, "raw");
  assert.match(unknown.note, /unsupported/);
});

test("fails explicitly if a supported format has no decoder runtime", () => {
  setGxTextureDecoder(null);
  assert.throws(
    () => decodeGxTexturePreview(new Uint8Array(32), {
      width: 8, height: 8, format: 0,
    }),
    /not initialized/,
  );
});
