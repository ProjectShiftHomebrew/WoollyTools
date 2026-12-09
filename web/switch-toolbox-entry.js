import "./styles.css";
import "./switch-toolbox-browser.css";
import "./switch-zip-export.css";
import { convertGtxToPngs } from "./gtx.js";
import "./gtx-runtime-offline.js";
import initWasm, {
  decode_bson, deflate_data, encode_bson, extract_gfa, inflate_data, lz4_frame_compress, lz4_frame_decompress,
  lzma_compress, lzma_decompress, pack_gfa, pack_gfa_layout, zstd_compress, zstd_decompress,
} from "./pkg/woollytools_wasm.js";
import { setCompressionRuntime } from "./compression.js";
import {
  mountSwitchToolboxBrowser,
  setSwitchToolboxBsonRuntime,
  setSwitchToolboxGtxConverter,
} from "./switch-toolbox-browser.js";
import { setSwitchArchiveGfaRuntime, setSwitchArchiveZstdRuntime } from "./switch-toolbox-workbench.js";

await initWasm();
setSwitchToolboxBsonRuntime({
  decode: (bytes, pretty) => decode_bson(bytes, pretty),
  encode: (json, version, byteOrder) => encode_bson(json, version, byteOrder),
});
setSwitchToolboxGtxConverter(convertGtxToPngs);
setSwitchArchiveGfaRuntime({
  extract: (bytes) => extract_gfa(bytes),
  pack: (files, version, compression, gfcpOffset, alignment = 0x10) => pack_gfa_layout(files, version, compression, gfcpOffset, alignment),
});
setSwitchArchiveZstdRuntime({
  decompress: (bytes, expectedSize) => zstd_decompress(bytes, expectedSize),
  compress: (bytes) => zstd_compress(bytes),
});
setCompressionRuntime({
  inflate: inflate_data, deflate: deflate_data,
  lz4FrameDecompress: lz4_frame_decompress, lz4FrameCompress: lz4_frame_compress,
  lzmaDecompress: lzma_decompress, lzmaCompress: lzma_compress,
  zstdDecompress: zstd_decompress, zstdCompress: zstd_compress,
});
const workbench = document.getElementById("switchToolboxWorkbench");
mountSwitchToolboxBrowser(workbench);
workbench.dataset.ready = "true";
