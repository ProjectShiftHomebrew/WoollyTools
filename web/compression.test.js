import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import init, * as wasm from "./pkg/woollytools_wasm.js";
import { COMPRESSION_FORMATS, compressionById, decompressedName, detectCompression, setCompressionRuntime } from "./compression.js";
import { decompressYaz0 } from "./wiiu.js";
import { decompressNintendoLz } from "./u8.js";

await init({ module_or_path: readFileSync(new URL("./pkg/woollytools_wasm_bg.wasm", import.meta.url)) });
setCompressionRuntime({
  inflate: wasm.inflate_data, deflate: wasm.deflate_data,
  lz4FrameDecompress: wasm.lz4_frame_decompress, lz4FrameCompress: wasm.lz4_frame_compress,
  lzmaDecompress: wasm.lzma_decompress, lzmaCompress: wasm.lzma_compress,
  zstdDecompress: wasm.zstd_decompress, zstdCompress: wasm.zstd_compress,
});

function sample(size = 70_000) {
  const bytes = new Uint8Array(size);
  let seed = 7;
  for (let k = 0; k < size; k += 1) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    bytes[k] = k % 900 < 300 ? (k * 13) & 0xff : k % 900 < 600 ? 0x41 + (k % 7) : seed >>> 24;
  }
  return bytes;
}

const names = { "lz77-wii": "x.lz", lz10: "x.lz10", lz11: "x.lz11", lzss: "x.lzss", lzma: "x.lzma", zlib: "x.zlib" };

for (const format of COMPRESSION_FORMATS) {
  test(`${format.label}: compress → detect → decompress round-trip`, () => {
    for (const input of [sample(), new Uint8Array(0), Uint8Array.of(1, 2, 3), new Uint8Array(5000).fill(9)]) {
      if (!input.length && ["lz77-wii", "lz10", "lz11", "lzss", "lzma"].includes(format.id)) continue;
      const packed = format.compress(input);
      if (input.length > 1000) {
        const detected = detectCompression(packed, names[format.id] || `x${format.extensions[0]}`);
        assert.equal(detected?.id, format.id, "detected");
        if (input === input && input.length === 70_000 && !["meshcodec"].includes(format.id)) assert.ok(packed.length < input.length, "actually compresses");
      }
      const { data } = format.decompress(packed, names[format.id] || "");
      assert.deepEqual(data, input);
    }
  });
}

test("JS encoders interoperate with the existing independent decoders", () => {
  const input = sample();
  assert.deepEqual(decompressYaz0(compressionById("yaz0").compress(input)), input);
  assert.deepEqual(decompressNintendoLz(compressionById("lz10").compress(input)), input);
  assert.deepEqual(decompressNintendoLz(compressionById("lz11").compress(input)), input);
});

test("Decompressed names follow Switch Toolbox conventions", () => {
  assert.equal(decompressedName("Model.szs", compressionById("yaz0")), "Model.sarc");
  assert.equal(decompressedName("Model.bfres.zs", compressionById("zstd")), "Model.bfres");
  assert.equal(decompressedName("data.cmp", compressionById("lz4f")), "data.bin");
});
