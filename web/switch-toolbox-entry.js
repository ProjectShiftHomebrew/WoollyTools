import "./styles.css";
import "./switch-toolbox-browser.css";
import "./switch-zip-export.css";
import { convertGtxToPngs } from "./gtx.js";
import "./gtx-runtime-offline.js";
import initWasm, {
  decode_bson, decode_ctr_uncompressed, decode_dsp_adpcm, decode_etc1_texture, decode_gx_texture, deflate_data, deswizzle_tegra_mip, encode_bson, encode_bc, encode_dsp_adpcm, extract_gfa, inflate_data, lz4_frame_compress, lz4_frame_decompress,
  lzma_compress, lzma_decompress, pack_gfa, pack_gfa_layout, pack_sarc, zstd_compress, zstd_decompress,
} from "./pkg/woollytools_wasm.js";
import { setCompressionRuntime } from "./compression.js";
import { setBntxBlockEncoder, setBntxDeswizzler } from "./bntx.js";
import { setGtxBlockEncoder } from "./gtx.js";
import { setDspAdpcmDecoder, setDspAdpcmEncoder } from "./nintendo-audio.js";
import { setCtrEtc1TextureDecoder, setCtrUncompressedTextureDecoder } from "./ctr-bflim.js";
import { setGxTextureDecoder } from "./gx-texture.js";
import {
  mountSwitchToolboxBrowser,
  setSwitchToolboxBsonRuntime,
  setSwitchToolboxGtxConverter,
} from "./switch-toolbox-browser.js";
import {
  setSwitchArchiveGfaRuntime,
  setSwitchArchiveSarcRuntime,
  setSwitchArchiveZstdRuntime,
} from "./switch-toolbox-workbench.js";

await initWasm();
setCtrEtc1TextureDecoder((bytes, width, height, storageWidth, storageHeight, hasAlpha) =>
  decode_etc1_texture(bytes, width, height, storageWidth, storageHeight, hasAlpha));
setCtrUncompressedTextureDecoder((bytes, width, height, storageWidth, storageHeight, format) =>
  decode_ctr_uncompressed(bytes, width, height, storageWidth, storageHeight, format));
setGxTextureDecoder((bytes, width, height, storageWidth, storageHeight, format) =>
  decode_gx_texture(bytes, width, height, storageWidth, storageHeight, format));
setBntxDeswizzler((bytes, width, height, bytesPerBlock, tileMode, blockHeightLog2, isOrin) =>
  deswizzle_tegra_mip(bytes, width, height, bytesPerBlock, tileMode, blockHeightLog2, isOrin));
setBntxBlockEncoder((kind, rgba, width, height) => encode_bc(kind, rgba, width, height));
setGtxBlockEncoder((kind, rgba, width, height) => encode_bc(kind, rgba, width, height));
setDspAdpcmEncoder((samples, loopStart) => encode_dsp_adpcm(samples, loopStart));
setDspAdpcmDecoder((bytes, sampleCount, coefs, yn1, yn2) =>
  decode_dsp_adpcm(bytes, sampleCount, coefs, yn1, yn2));
setSwitchToolboxBsonRuntime({
  decode: (bytes, pretty) => decode_bson(bytes, pretty),
  encode: (json, version, byteOrder) => encode_bson(json, version, byteOrder),
});
setSwitchToolboxGtxConverter(convertGtxToPngs);
setSwitchArchiveGfaRuntime({
  extract: (bytes) => extract_gfa(bytes),
  pack: (files, version, compression, gfcpOffset, alignment = 0x10) => pack_gfa_layout(files, version, compression, gfcpOffset, alignment),
});
setSwitchArchiveSarcRuntime((entries, alignment) => pack_sarc(entries, alignment));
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
