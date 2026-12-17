import { decodeAamp, encodeAampV1, encodeAampV2 } from "./aamp.js";
import { listAampParameters, setAampParameterValue } from "./aamp-parameter-editor.js";
import { extractBflim, replaceBflimTextureFromRgba } from "./bflim.js";
import { extractBarsAudio, replaceBarsAudio } from "./bars.js";
import { extractBfgrpFiles } from "./bfgrp.js";
import {
  extractBfres,
  findBfresTextureGtxEntry,
  getBfresPngEncodingSettings,
  replaceBfresTexturePayload,
} from "./bfres.js";
import { extractCafeShader } from "./cafe-shader.js";
import { readBnsh } from "./bnsh.js";
import { bfresModelsToObj, poseShape, readBfresModels } from "./bfres-model.js";
import { bfresModelsToGlb, getBfresGlbExportSummary } from "./glb-export.js";
import { injectBfresMeshGlb } from "./bfres-mesh-inject.js";
import { readBfresSkeletalAnimations, sampleSkeletonPose } from "./bfres-anim.js";
import { applyPtclColorJson, PTCL_GX2_FORMATS, ptclColorPreview, ptclColorsToJson, ptclTextureToGtx, readPtcl, replacePtclTexture } from "./ptcl.js";
import { detectExtraArchive, setPkgHashNames } from "./switch-archives-extra.js";
import { COMPRESSION_FORMATS, compressionById, decompressedName, detectCompression } from "./compression.js";
import { isKcl, kclSummary, kclToObj, kclToViewerModel, objToKclTriangles, readKcl, remapKclFlags, writeKcl } from "./kcl.js";
import { bcsvColumnInfo, bcsvToCsv, isBcsv, readBcsv, writeBcsv } from "./bcsv.js";
import { BfresModelViewer, shapeColor } from "./bfres-model-viewer.js";
import {
  encodeBffntEdits,
  extractBffnt,
  decodeBffntSheets,
  updateBffntCharacterMapInspector,
  updateBffntInspector,
} from "./bffnt.js";
import {
  extractBfsarAudio,
  extractBfsarSections,
  extractBfwarWaves,
  replaceBfsarAudioInPlace,
  replaceBfwarWaveInPlace,
} from "./bfsar.js";
import { getBflanTrackPlot } from "./bflan-preview.js";
import { extractFseq, formatFseqHex, parseFseqHex, replaceFseqData } from "./bfseq.js";
import { decodeByaml, encodeByaml } from "./byaml.js";
import { inspectBntx, replaceBntxTexture, replaceBntxTextureFromRgba } from "./bntx.js";
import {
  encodeBflanKeyframeEdits,
  encodeBflytPaneEdits,
  extractCafeSections,
  shiftBflanTrackKeyframes,
  updateBflanKeyframeInspector,
  updateBflytPaneInspector,
  updateBflytPaneTree,
} from "./cafe-layout.js";
import { decodeDds, rgbaToPng } from "./dds.js";
import { decodeCtrBflim, replaceCtrBflimTextureFromRgba } from "./ctr-bflim.js";
import { decodeMapbin, encodeMapbin, summarizeMapbin } from "./mapbin.js";
import { layoutBffntSample } from "./bffnt-preview.js";
import { classifySwitchAudioPreview } from "./switch-audio-preview.js";
import {
  CODEC_DSP_ADPCM, CODEC_IMA_ADPCM, CODEC_PCM16, buildStreamFile, buildWaveFile, decodeWav, isNintendoAudio, nintendoAudioToWav,
  readNintendoAudioMetadata,
} from "./nintendo-audio.js";
import { createProjectWorkspace, PROJECT_CREDITS } from "./project-workspace.js";
import { rankSwitchFiles } from "./command-palette.js";
import { applyPatch, createBpsPatch, createVcdiffPatch, crc32 } from "./binary-patch.js";
import { sarcNameHash, validateSwitchConsoleSafety } from "./switch-console-validator.js";
import {
  duplicateMapbinNode,
  duplicateMapbinNodes,
  MapbinVisualEditor,
  removeMapbinNodes,
} from "./mapbin-visual-editor.js";
import { decodeMsbt, encodeMsbtMessages, exportMsbtCsv, importMsbtCsv } from "./msbt.js";
import { decodeMsbp, encodeMsbp } from "./msbp.js";
import { encodeDdsToGtx, encodeRgbaToGtx } from "./gtx.js";
import { isU8Archive } from "./u8.js";
import {
  describeSwitchEntry,
  addSwitchArchiveEntries,
  replaceSwitchArchiveEntries,
  formatHexPreview,
  formatSwitchHexEditorInput,
  formatSwitchBytes,
  MAX_RAW_HEX_EDIT_BYTES,
  getSwitchArchiveZipEntries,
  removeSwitchArchiveEntries,
  renameSwitchArchiveEntry,
  replaceSwitchArchiveEntryData,
  parseSwitchHexEditorInput,
  propagateSwitchArchiveModelToParent,
  rebuildSwitchArchive,
  readSwitchArchive,
  GFA_ARCHIVE_FORMAT,
  BEA_ARCHIVE_FORMAT,
  COMPRESSED_FILE_FORMAT,
} from "./switch-toolbox-workbench.js";
import { createSwitchArchiveHistory } from "./switch-toolbox-history.js";
import { diffSwitchAnalyses } from "./switch-semantic-diff.js";
import { inspectDiscRom, inspectGameCubeDiscFile } from "./disc-rom.js";

import { inspectLegacyLayout, rebuildLegacyAnimation, rebuildLegacyLayout } from "./legacy-layouts.js";
import {
  decodeBclim,
  decodeCtpk,
  decodeCtxb,
  decodeNutexb,
  decodeTex3ds,
  decodeTga,
  decodeTxtg,
  decodeXtx,
  replaceCtxbTextureFromRgba,
  replaceTex3dsTextureFromRgba,
} from "./texture-legacy.js";
import { gcAudioToWav, isGcAudio } from "./gc-audio.js";
import { decodePckAudio, replacePckAudio } from "./pck.js";
import { inspectBarsList } from "./barslist.js";

import {
  decodeBfttf,
  inspectNvnShader,
  inspectSwitchBfsha,
  readEff,
  readEfct,
  readNushdb,
  readSharc,
  readSharcfb,
  writeEfctEdits,
} from "./effect-font-shader.js";
import {
  decodeBsmat,
  decodeCourseMapCamera,
  decodeDkctfMsbt,
  decodeNknCsv,
  decodeNloc,
  decodeTpFileSizeTable,
  encodeBsmat,
  encodeCourseMapCamera,
  encodeNknCsv,
  encodeNloc,
  encodeTpFileSizeTable,
  decodeXlink,
  inspectLuac,
  isCourseMapCameraName,
  isTpFileSizeTableName,
} from "./data-formats.js";

const textDecoder = new TextDecoder("utf-8", { fatal: false });
const textEncoder = new TextEncoder();
const MAX_FILE_BYTES = 512 * 1024 * 1024;
const MAX_AUDIO_PREVIEW_INPUT_BYTES = 128 * 1024 * 1024;
const MAX_AUDIO_PREVIEW_ZIP_BYTES = 256 * 1024 * 1024;
const MAX_BFRES_TEXTURE_EXPORT_BYTES = 128 * 1024 * 1024;
const MAX_BATCH_EXPORT_BYTES = 256 * 1024 * 1024;
const MAX_NODES = 25_000;
let gtxConverter;
let bsonRuntime = null;

export function setSwitchToolboxGtxConverter(converter) {
  if (typeof converter !== "function") throw new TypeError("The GTX converter must be a function.");
  gtxConverter = converter;
}

export function setSwitchToolboxBsonRuntime(runtime) {
  if (typeof runtime?.decode !== "function" || typeof runtime?.encode !== "function") {
    throw new TypeError("The BSON runtime must provide decode and encode functions.");
  }
  bsonRuntime = runtime;
}

export async function decodeBfresTexturePng(analysis, textureName, converter = gtxConverter) {
  if (analysis?.format !== "BFRES resource") throw new Error("Select an inspected BFRES resource first.");
  if (typeof converter !== "function") throw new Error("The local GTX texture decoder is not initialized.");
  const texture = findBfresTextureGtxEntry({
    textureNames: analysis.metadata?.textureNames,
    entries: analysis.entries,
  }, textureName);
  const decoded = await converter(texture.data, texture.name);
  const image = decoded?.images?.find((candidate) =>
    candidate?.data instanceof Uint8Array && /\.png$/i.test(candidate.name || ""));
  if (!image) throw new Error("The local GTX decoder did not produce a PNG image.");
  return { name: image.name, data: image.data };
}

export async function decodeAllBfresTexturePngs(analysis, converter = gtxConverter, onProgress = () => {}) {
  if (analysis?.format !== "BFRES resource") throw new Error("Select an inspected BFRES resource first.");
  const names = analysis.metadata?.textureNames;
  if (!Array.isArray(names) || !names.length) throw new Error("This BFRES has no indexed textures to export.");
  const gtxEntries = analysis.entries.filter((entry) =>
    entry?.data instanceof Uint8Array && magicOf(entry.data).startsWith("Gfx2"));
  const alignedEntries = gtxEntries.length === names.length;
  const files = [];
  const usedNames = new Set();
  let totalBytes = 0;
  for (let index = 0; index < names.length; index += 1) {
    const textureName = String(names[index]);
    onProgress(index + 1, names.length, textureName);
    const oneTextureAnalysis = alignedEntries
      ? { ...analysis, metadata: { ...analysis.metadata, textureNames: [textureName] }, entries: [gtxEntries[index]] }
      : analysis;
    const image = await decodeBfresTexturePng(oneTextureAnalysis, textureName, converter);
    totalBytes += image.data.length;
    if (totalBytes > MAX_BFRES_TEXTURE_EXPORT_BYTES) {
      throw new RangeError("Decoded BFRES PNGs exceed the 128 MiB batch-export limit.");
    }
    const base = textureName.replace(/\\/g, "/").split("/").at(-1).replace(/\.[^.]+$/, "") || `texture-${index + 1}`;
    const safeBase = base.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 120) || `texture-${index + 1}`;
    let fileName = `${safeBase}.png`;
    let duplicate = 2;
    while (usedNames.has(fileName.toLocaleLowerCase("en-US"))) {
      fileName = `${safeBase}-${duplicate}.png`;
      duplicate += 1;
    }
    usedNames.add(fileName.toLocaleLowerCase("en-US"));
    files.push({ name: fileName, data: image.data });
  }
  return files;
}

function bsonHeader(bytes) {
  if (bytes.length < 16 || magicOf(bytes).slice(0, 4) !== "BSON") {
    throw new Error("This is not a valid Good-Feel BSON file.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bigVersion = view.getUint32(4, false);
  const littleVersion = view.getUint32(4, true);
  const byteOrder = bigVersion === 2 || bigVersion === 3 ? "big-endian" : "little-endian";
  const version = byteOrder === "big-endian" ? bigVersion : littleVersion;
  if (version !== 2 && version !== 3) {
    throw new Error(`Good-Feel BSON version ${version} is not supported for editing.`);
  }
  return { version, byteOrder };
}

function bsonFloatPaths(jsonText) {
  const paths = [];
  let offset = 0;
  const skipWhitespace = () => {
    while (/\s/.test(jsonText[offset] || "")) offset += 1;
  };
  const readString = () => {
    const start = offset++;
    while (offset < jsonText.length) {
      if (jsonText[offset] === "\\") offset += 2;
      else if (jsonText[offset++] === '"') break;
    }
    return JSON.parse(jsonText.slice(start, offset));
  };
  const readValue = (path) => {
    skipWhitespace();
    const char = jsonText[offset];
    if (char === "{") {
      offset += 1;
      skipWhitespace();
      if (jsonText[offset] === "}") { offset += 1; return; }
      while (offset < jsonText.length) {
        skipWhitespace();
        const key = readString();
        skipWhitespace();
        if (jsonText[offset++] !== ":") throw new Error("Invalid BSON JSON object.");
        readValue([...path, key]);
        skipWhitespace();
        const separator = jsonText[offset++];
        if (separator === "}") return;
        if (separator !== ",") throw new Error("Invalid BSON JSON object.");
      }
      throw new Error("Unterminated BSON JSON object.");
    }
    if (char === "[") {
      offset += 1;
      skipWhitespace();
      if (jsonText[offset] === "]") { offset += 1; return; }
      let index = 0;
      while (offset < jsonText.length) {
        readValue([...path, index++]);
        skipWhitespace();
        const separator = jsonText[offset++];
        if (separator === "]") return;
        if (separator !== ",") throw new Error("Invalid BSON JSON array.");
      }
      throw new Error("Unterminated BSON JSON array.");
    }
    if (char === '"') { readString(); return; }
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(jsonText.slice(offset));
    if (number) {
      offset += number[0].length;
      if (/[.eE]/.test(number[0])) paths.push(path);
      return;
    }
    const literal = /^(?:true|false|null)/.exec(jsonText.slice(offset));
    if (!literal) throw new Error("Invalid BSON JSON value.");
    offset += literal[0].length;
  };
  readValue([]);
  skipWhitespace();
  if (offset !== jsonText.length) throw new Error("Unexpected data after BSON JSON.");
  return paths;
}

function validateBsonJsonValue(value, label = "$", path = [], floatPaths = new Set()) {
  if (value === null) return;
  if (isBsonBinaryValue(value)) {
    if (!isValidBsonBase64(value.base64)) {
      throw new Error(`${label}: BSON binary base64 must be a valid padded base64 string.`);
    }
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${label}: non-finite numbers are not valid BSON JSON values.`);
    if (Number.isInteger(value) && !floatPaths.has(JSON.stringify(path))) {
      if (value < -2147483648 || value > 2147483647) {
        throw new Error(`${label}: integer values must fit in a signed 32-bit field.`);
      }
    } else if (!Number.isFinite(Math.fround(value)) ||
        (value !== 0 && Math.fround(value) === 0) ||
        Math.abs(value) > 3.402823466e38) {
      throw new Error(`${label}: floating-point values must fit in a 32-bit field.`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => validateBsonJsonValue(entry, `${label}[${index}]`, [...path, index], floatPaths));
    return;
  }
  if (value && typeof value === "object") {
    if (Object.hasOwn(value, "$gfBsonType")) {
      throw new Error(`${label}: $gfBsonType is reserved for typed BSON values; binary values need exactly $gfBsonType and base64 fields.`);
    }
    for (const [key, entry] of Object.entries(value)) {
      validateBsonJsonValue(entry, `${label}.${key}`, [...path, key], floatPaths);
    }
  }
}

function isBsonBinaryValue(value) {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === 2 &&
    value.$gfBsonType === "binary" &&
    typeof value.base64 === "string";
}

function isValidBsonBase64(value) {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    return false;
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  if (value.endsWith("==")) return alphabet.indexOf(value[value.length - 3]) % 16 === 0;
  if (value.endsWith("=")) return alphabet.indexOf(value[value.length - 2]) % 4 === 0;
  return true;
}

export function listBsonBinaryValues(jsonText) {
  const root = JSON.parse(jsonText);
  const values = [];
  const formatPath = (path) => path.reduce((formatted, part) => {
    if (typeof part === "number") return `${formatted}[${part}]`;
    return /^[A-Za-z_$][\w$]*$/.test(part)
      ? `${formatted}.${part}`
      : `${formatted}[${JSON.stringify(part)}]`;
  }, "$");
  const visit = (value, path) => {
    if (!value || typeof value !== "object") return;
    if (!Array.isArray(value) && value.$gfBsonType === "binary") {
      const tagged = isBsonBinaryValue(value);
      const valid = tagged && isValidBsonBase64(value.base64);
      const padding = valid ? (value.base64.endsWith("==") ? 2 : value.base64.endsWith("=") ? 1 : 0) : 0;
      values.push({
        path: formatPath(path),
        pathParts: [...path],
        base64: typeof value.base64 === "string" ? value.base64 : "",
        valid,
        byteLength: valid ? (value.base64.length / 4) * 3 - padding : null,
      });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((entry, index) => visit(entry, [...path, index]));
    } else {
      for (const [key, entry] of Object.entries(value)) visit(entry, [...path, key]);
    }
  };
  visit(root, []);
  return values;
}

function encodeBsonBinaryBase64(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("BSON binary replacement must be a byte array.");
  }
  let encoded = "";
  const chunkSize = 0x6000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    encoded += btoa(String.fromCharCode(...chunk));
  }
  return encoded;
}

export function replaceBsonBinaryValue(jsonText, pathParts, bytes) {
  if (!Array.isArray(pathParts) || !pathParts.length ||
      pathParts.some((part) => !(typeof part === "string" || (Number.isInteger(part) && part >= 0)))) {
    throw new TypeError("A BSON binary value path is required.");
  }
  const root = JSON.parse(jsonText);
  let value = root;
  for (const part of pathParts) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, part)) {
      throw new Error("The selected BSON binary value no longer exists.");
    }
    value = value[part];
  }
  if (!isBsonBinaryValue(value)) {
    throw new Error("The selected BSON value is not a valid tagged binary value.");
  }
  value.base64 = encodeBsonBinaryBase64(bytes);
  return JSON.stringify(root, null, 2);
}

export function decodeBsonBinaryBase64(value, maxBytes = Infinity) {
  if (!isValidBsonBase64(value)) {
    throw new Error("BSON binary base64 must be valid padded base64.");
  }
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const byteLength = (value.length / 4) * 3 - padding;
  const outputLength = Math.min(byteLength, Math.max(0, Math.floor(maxBytes)));
  const output = new Uint8Array(outputLength);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let outputOffset = 0;
  for (let index = 0; index < value.length && outputOffset < outputLength; index += 4) {
    const a = alphabet.indexOf(value[index]);
    const b = alphabet.indexOf(value[index + 1]);
    const c = value[index + 2] === "=" ? 0 : alphabet.indexOf(value[index + 2]);
    const d = value[index + 3] === "=" ? 0 : alphabet.indexOf(value[index + 3]);
    const block = (a << 18) | (b << 12) | (c << 6) | d;
    output[outputOffset++] = (block >>> 16) & 0xff;
    if (outputOffset < outputLength) output[outputOffset++] = (block >>> 8) & 0xff;
    if (outputOffset < outputLength) output[outputOffset++] = block & 0xff;
  }
  return output;
}

export function rebuildBsonJson(jsonText, header, runtime = bsonRuntime) {
  if (!header || typeof runtime?.encode !== "function") {
    throw new Error("The BSON encoder is not initialized.");
  }
  const root = JSON.parse(jsonText);
  if (!root || Array.isArray(root) || typeof root !== "object") {
    throw new Error("The BSON root must be a JSON object.");
  }
  const floatPaths = new Set((header.floatPaths || []).map((path) => JSON.stringify(path)));
  validateBsonJsonValue(root, "$", [], floatPaths);
  const serialize = (value, path = []) => {
    if (value === null || typeof value !== "object") {
      if (typeof value === "number" && Number.isInteger(value) &&
          floatPaths.has(JSON.stringify(path))) {
        return Object.is(value, -0) ? "-0.0" : `${value}.0`;
      }
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      return `[${value.map((entry, index) => serialize(entry, [...path, index])).join(",")}]`;
    }
    return `{${Object.entries(value)
      .map(([key, entry]) => `${JSON.stringify(key)}:${serialize(entry, [...path, key])}`)
      .join(",")}}`;
  };
  return { root, bytes: runtime.encode(serialize(root), header.version, header.byteOrder) };
}

export function appendMsbtMessage(jsonText) {
  const edited = JSON.parse(jsonText);
  const model = Array.isArray(edited) ? { messages: edited } : edited;
  if (!model || typeof model !== "object" || !Array.isArray(model.messages)) {
    throw new Error('Expected a JSON object containing a "messages" array.');
  }
  if (model.messages.length >= 1_000_000) throw new Error("MSBT already has the maximum supported message count.");
  const index = model.messages.length;
  model.messages.push({ index, text: "" });
  return { index, json: asJson(model) };
}

function magicOf(bytes) {
  return textDecoder.decode(bytes.subarray(0, Math.min(8, bytes.length)));
}

function extensionOf(name) {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot).toLowerCase();
}

function isFontAnalysisFormat(format) {
  return /^(?:BFFNT|BCFNT|BRFNT) font · /.test(format || "");
}

function asJson(value) {
  return JSON.stringify(value, (_, current) => {
    if (current instanceof Uint8Array) return `[${current.length} bytes]`;
    if (current instanceof ArrayBuffer) return `[${current.byteLength} bytes]`;
    return current;
  }, 2);
}

export function createBatchExportReport({ kind, source, reportFile, outputs, items }) {
  if (!Array.isArray(outputs) || outputs.length === 0) {
    throw new Error("A batch export report requires at least one exported file.");
  }
  if (!Array.isArray(items)) throw new Error("A batch export report requires per-item results.");
  return {
    format: "WoollyTools batch export report",
    version: 1,
    kind,
    source,
    reportFile,
    outputBytes: outputs.reduce((total, output) => total + output.bytes, 0),
    outputFileCount: outputs.length,
    outputs,
    items,
  };
}

export async function createBatchExportArchive({ Zip, kind, source, reportFile, outputs, items }) {
  if (typeof Zip !== "function") throw new Error("The bundled ZIP library is unavailable.");
  if (!Array.isArray(outputs) || outputs.length === 0) {
    throw new Error("A batch export archive requires at least one exported file.");
  }
  for (const output of outputs) {
    if (!(output.data instanceof Uint8Array) || !output.data.byteLength) {
      throw new Error(`Batch output ${output.path || "(unnamed)"} has no file bytes.`);
    }
  }
  const manifestOutputs = outputs.map(({ sourcePath, path, data }) => ({
    sourcePath,
    path,
    bytes: data.byteLength,
  }));
  const report = createBatchExportReport({
    kind,
    source,
    reportFile,
    outputs: manifestOutputs,
    items,
  });
  const archive = new Zip();
  for (const output of outputs) archive.file(output.path, output.data);
  archive.file(reportFile, JSON.stringify(report, null, 2));
  return { bytes: await archive.generateAsync({ type: "uint8array", compression: "STORE" }), report };
}

export function normalizeSwitchDownloadFilename(name) {
  const basename = String(name || "download.bin").replace(/\\/g, "/").split("/").pop() || "download.bin";
  return basename.replace(/[\\/:*?"<>|]+/g, "_");
}

export function triggerSwitchDownload(name, bytes, mime = "application/octet-stream", browser = globalThis) {
  let url = "";
  let anchor = null;
  try {
    const blob = new browser.Blob([bytes], { type: mime });
    url = browser.URL.createObjectURL(blob);
    anchor = browser.document.createElement("a");
    anchor.href = url;
    anchor.download = normalizeSwitchDownloadFilename(name);
    browser.document.body.append(anchor);
    anchor.click();
    anchor.remove();
    browser.setTimeout(() => browser.URL.revokeObjectURL(url), 1500);
    return anchor.download;
  } catch (error) {
    anchor?.remove();
    if (url) browser.URL.revokeObjectURL(url);
    const status = browser.document?.querySelector?.("#switchBrowserStatus");
    if (status) {
      status.textContent = `Download failed: ${error instanceof Error ? error.message : String(error)}`;
      status.dataset.state = "error";
    }
    throw error;
  }
}

function downloadBlob(name, bytes, mime = "application/octet-stream") {
  return triggerSwitchDownload(name, bytes, mime);
}

function downloadFileSource(name, file) {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name.replace(/[\\/:*?"<>|]+/g, "_");
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function imageMime(name, bytes) {
  const extension = extensionOf(name);
  if (extension === ".png" || (bytes.length > 8 && magicOf(bytes).startsWith("\x89PNG"))) return "image/png";
  if (extension === ".jpg" || extension === ".jpeg" || (bytes[0] === 0xff && bytes[1] === 0xd8)) return "image/jpeg";
  if (extension === ".gif" || magicOf(bytes).startsWith("GIF8")) return "image/gif";
  if (extension === ".webp" || (magicOf(bytes).startsWith("RIFF") && textDecoder.decode(bytes.subarray(8, 12)) === "WEBP")) return "image/webp";
  return "";
}

function textPreview(name, bytes) {
  const extension = extensionOf(name);
  const textExtension = /\.(txt|json|xml|csv|yaml|yml|glsl|vert|frag|md|ini|cfg|log)$/i.test(extension);
  const sample = bytes.subarray(0, Math.min(bytes.length, 32_768));
  if (sample.includes(0) && !textExtension) return "";
  const text = textDecoder.decode(sample);
  if (!textExtension && text.length && (text.match(/\uFFFD/g)?.length || 0) > text.length / 100) return "";
  return text;
}

function childEntries(entries = []) {
  return entries.map((entry, index) => ({
    name: String(entry.path || entry.name || `entry_${index + 1}.bin`),
    data: entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || []),
  }));
}

function safeResourceLeaf(value, fallback) {
  return String(value || fallback).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").slice(0, 120) || fallback;
}

async function inspectDecodedTextureFamily(parsed, note) {
  const entries = [];
  const usedNames = new Set();
  let imageData;
  let imageName;
  const warnings = [];
  for (const texture of parsed.textures || []) {
    if (!(texture.rgba instanceof Uint8Array)) {
      if (texture.limitation) warnings.push(`${texture.name || `Texture ${texture.index + 1}`}: ${texture.limitation}`);
      else warnings.push(`${texture.name || `Texture ${texture.index + 1}`}: no decoded RGBA preview is available.`);
      continue;
    }
    const png = await rgbaToPng(texture.width, texture.height, texture.rgba);
    const stem = safeResourceLeaf(texture.name, `texture-${texture.index + 1}`)
      .replace(/\.[^.]+$/, "") || `texture-${texture.index + 1}`;
    let outputName = `textures/${stem}.png`;
    let duplicate = 2;
    while (usedNames.has(outputName.toLocaleLowerCase("en-US"))) {
      outputName = `textures/${stem}-${duplicate}.png`;
      duplicate += 1;
    }
    usedNames.add(outputName.toLocaleLowerCase("en-US"));
    entries.push({ name: outputName, data: png });
    if (!imageData) {
      imageData = png;
      imageName = outputName;
    }
  }
  return {
    format: parsed.format,
    metadata: {
      ...parsed.metadata,
      textures: (parsed.metadata?.textures || []).map((texture) => ({
        name: texture.name,
        width: texture.width,
        height: texture.height,
        format: texture.format,
        mipCount: texture.mipCount,
        arrayCount: texture.arrayCount,
        limitation: texture.limitation || undefined,
      })),
      previewedTextureCount: entries.length,
      note,
    },
    entries,
    imageData,
    imageName,
    warnings,
  };
}

async function inspectBflim(bytes, name, onProgress) {
  const footer = bytes.length - 0x28;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isCafe = footer >= 0 && view.getUint16(footer + 4, false) === 0xfeff;
  if (isCafe) {
    const result = extractBflim(bytes);
    const baseName = name.replace(/\.bflim$/i, "");
    const gtxEntry = { name: `${baseName}.gtx`, data: result.gtx };
    const warnings = [];
    let decodedImages = [];
    if (gtxConverter) {
      try {
        const converted = await gtxConverter(result.gtx, gtxEntry.name, onProgress);
        decodedImages = converted.images || [];
        warnings.push(...(converted.errors || []));
      } catch (error) {
        warnings.push(`Wii U texture was wrapped as GTX, but PNG preview conversion failed: ${error.message || String(error)}`);
      }
    } else {
      warnings.push("Wii U texture was wrapped as GTX. Initialize the local GTX decoder to preview PNG.");
    }
    const pngEntries = decodedImages.map((image, index) => ({
      name: `${baseName}${decodedImages.length > 1 ? `-${index}` : ""}.png`,
      data: image.data,
    }));
    const firstImage = decodedImages[0];
    return {
      format: "BFLIM · Wii U",
      metadata: {
        ...result.metadata,
        decodedTextureCount: decodedImages.length,
        textures: decodedImages.map(({ name: textureName, width, height }) => ({ name: textureName, width, height })),
      },
      entries: [gtxEntry, ...pngEntries],
      imageData: firstImage?.data,
      imageName: pngEntries[0]?.name,
      warnings,
    };
  }
  const result = decodeCtrBflim(bytes);
  const png = await rgbaToPng(result.width, result.height, result.rgba);
  return {
    format: "BFLIM · Nintendo 3DS",
    metadata: result.metadata,
    entries: [{ name: `${name.replace(/\.bflim$/i, "")}.png`, data: png }],
    imageData: png,
    imageName: `${name.replace(/\.bflim$/i, "")}.png`,
  };
}

let pkgHashLoad = null;
/** Metroid Dread PKG names come from Switch Toolbox's hash list, fetched only when a PKG is opened. */
function loadPkgHashNames() {
  pkgHashLoad ||= import("./hashes/metroid-dread.json")
    .then((module) => setPkgHashNames(new Map(Object.entries(module.default))))
    .catch(() => { pkgHashLoad = null; });
  return pkgHashLoad;
}

export async function inspectSwitchFile(input, fileName = "resource.bin", onProgress, options = {}) {
  const extension = extensionOf(fileName);
  if ((extension === ".iso" || extension === ".gcm") &&
      input && Number.isSafeInteger(input.size) && typeof input.slice === "function") {
    const discRom = await inspectGameCubeDiscFile(input);
    return {
      ...discRom,
      entries: discRom.entries.map((entry) => ({ ...entry, path: entry.path || entry.name })),
    };
  }
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const magic = magicOf(bytes);
  const discRom = inspectDiscRom(bytes, fileName);
  if (discRom) {
    return {
      ...discRom,
      entries: childEntries(discRom.entries).map((entry) => ({ ...entry, path: entry.name })),
    };
  }
  if (magic.startsWith("MSUR") || extension === ".bsmat") {
    const parsed = decodeBsmat(bytes);
    return {
      format: "BSMAT material",
      bsmat: parsed,
      familyEditor: { kind: "bsmat", value: parsed, label: "BSMAT material editor" },
      metadata: {
        material: parsed.name,
        shader: parsed.shaderPath,
        shaderStages: parsed.shaderStages.length,
        uniforms: parsed.shaderStages.reduce((total, stage) => total + stage.uniforms.length, 0),
        samplers: parsed.shaderStages.reduce((total, stage) => total + stage.samplers.length, 0),
        note: "Uniform formats, enum values, reserved bytes, and trailing bytes are retained in the editable JSON model.",
      },
      json: asJson(parsed),
    };
  }
  if (extension === ".nkn") {
    const parsed = decodeNknCsv(bytes);
    return {
      format: "NKN encrypted CSV",
      nkn: parsed,
      familyEditor: { kind: "nkn", value: parsed.text, label: "NKN CSV text editor" },
      metadata: {
        encoding: "UTF-8 CSV",
        decryptedBytes: textEncoder.encode(parsed.text).length,
        paddingBytes: parsed.paddingBytes,
        editable: true,
        note: "The original NKN AES-CBC layout is retained; rebuilt text uses the source's 128-byte zero-padding rule.",
      },
      text: parsed.text,
      json: asJson({ format: parsed.format, text: parsed.text }),
    };
  }
  if (magic.startsWith("NLOC") || extension === ".nloc" || extension === ".loc") {
    const parsed = decodeNloc(bytes);
    return {
      format: "NLOC localization",
      nloc: parsed,
      familyEditor: { kind: "nloc", value: parsed, label: "NLOC localization editor" },
      metadata: {
        languageId: parsed.languageId,
        byteOrder: parsed.byteOrder,
        entries: parsed.entryCount,
        note: "Entry IDs and header fields are retained; editing text rebuilds offsets without changing entry order.",
      },
      json: asJson(parsed),
    };
  }
  if (magic.startsWith("XLNK") || extension === ".bslnk" || extension === ".belnk") {
    const parsed = decodeXlink(bytes);
    return {
      format: "XLINK effect link",
      xlink: parsed,
      familyEditor: { kind: "read-only", label: "XLINK inspection", editable: false, note: parsed.note },
      metadata: {
        version: parsed.header.version,
        parameters: parsed.parameterTable.definitions.length,
        localProperties: parsed.localPropertyNames.length + parsed.localEnumPropertyNames.length,
        readOnly: true,
        note: parsed.note,
      },
      json: asJson(parsed),
    };
  }
  if ((bytes.length >= 4 && bytes[0] === 0x1b && magic.slice(1, 4) === "Lua") || extension === ".luac") {
    const parsed = inspectLuac(bytes);
    return {
      format: "LUAC bytecode",
      luac: parsed,
      familyEditor: { kind: "read-only", label: "LUAC header inspection", editable: false, note: parsed.note },
      metadata: parsed,
      json: asJson(parsed),
      warnings: [parsed.note],
    };
  }
  if (magic.startsWith("RFRM") && bytes.length >= 24 &&
      textDecoder.decode(bytes.subarray(20, 24)) === "MSBT") {
    const parsed = decodeDkctfMsbt(bytes);
    const entries = parsed.chunks.map((chunk, index) => ({
      name: `${chunk.type || `chunk-${index + 1}`}.msbt`,
      data: chunk.data,
    }));
    for (const chunk of parsed.chunks) {
      if (!chunk.standardMsbt) continue;
      try { chunk.messageTable = decodeMsbt(chunk.data); }
      catch (error) { chunk.warning = error instanceof Error ? error.message : String(error); }
    }
    return {
      format: "DKCTF MSBT wrapper",
      dkctfMsbt: parsed,
      familyEditor: { kind: "read-only", label: "DKCTF MSBT wrapper", editable: false, note: parsed.note },
      metadata: {
        byteOrder: parsed.byteOrder,
        chunks: parsed.chunks.length,
        messageTables: parsed.chunks.filter((chunk) => chunk.messageTable).length,
        readOnly: true,
        note: parsed.note,
      },
      entries: childEntries(entries),
      json: asJson({
        ...parsed,
        chunks: parsed.chunks.map(({ data, messageTable, ...chunk }) => ({
          ...chunk,
          messageTable: messageTable ? {
            messageCount: messageTable.messageCount,
            textEncoding: messageTable.textEncoding,
            messages: messageTable.messages,
          } : undefined,
        })),
      }),
      warnings: parsed.chunks.filter((chunk) => chunk.warning).map((chunk) => `${chunk.type}: ${chunk.warning}`),
    };
  }
  if (isCourseMapCameraName(fileName)) {
    const parsed = decodeCourseMapCamera(bytes);
    return {
      format: "Course MapCamera data",
      mapCamera: parsed,
      familyEditor: { kind: "map-camera", value: parsed, label: "Course MapCamera editor" },
      metadata: {
        byteOrder: parsed.byteOrder,
        note: "The known 49-byte camera record is editable; bytes after it are preserved as trailing data.",
      },
      json: asJson(parsed),
    };
  }
  if (isTpFileSizeTableName(fileName)) {
    const parsed = decodeTpFileSizeTable(bytes, fileName);
    return {
      format: "TPHD file-size table",
      tpFileSizeTable: parsed,
      familyEditor: { kind: "tphd", value: parsed, label: "TPHD file-size table editor" },
      metadata: {
        kind: parsed.kind,
        entries: parsed.entries.length,
        note: "Rows remain ordered arrays so duplicate paths are not collapsed; the rebuilt table preserves every row.",
      },
      json: asJson(parsed),
    };
  }
  if (magic.startsWith("AKPK") || extension === ".pck") {
    const parsed = decodePckAudio(bytes, { companionBanks: options.companionBanks || [] });
    return {
      format: "PCK Wwise audio archive",
      pck: parsed,
      metadata: {
        ...parsed.metadata,
        decodedSoundCount: parsed.decodedSounds.filter((sound) => sound.status === "decoded").length,
        retainedSoundCount: parsed.decodedSounds.filter((sound) => sound.status !== "decoded").length,
        capabilities: parsed.metadata.version === 1 && parsed.metadata.rebuildSafe
          ? "Extract WEM, convert supported PCM WEM to WAV, and replace existing sounds."
          : "Extract WEM and convert supported PCM WEM to WAV; rebuilding is disabled for this PCK.",
        note: "WEM codecs other than PCM are retained unchanged. Companion banks are matched by their embedded IDs, not filenames.",
      },
      entries: childEntries(parsed.entries),
      json: asJson(parsed.manifest),
      warnings: parsed.warnings,
    };
  }
  if (isGcAudio(bytes)) {
    const converted = gcAudioToWav(bytes, fileName);
    return {
      format: `${converted.parsed.kind} GameCube/Wii audio`,
      metadata: {
        format: converted.parsed.kind,
        codec: converted.parsed.codec,
        sampleRate: converted.parsed.sampleRate,
        sampleCount: converted.parsed.sampleCount,
        channelCount: converted.parsed.channelCount,
        looping: converted.parsed.looping,
        loopStart: converted.parsed.loopStart,
        loopEnd: converted.parsed.loopEnd,
        blocks: converted.parsed.blocks?.length,
        note: "Local DSP-ADPCM decode and WAV export are supported. Rebuilding the original IDSP/HPS container from an edit is not exposed.",
      },
      gcAudio: converted.parsed,
      audioPreviewEntries: [{ name: converted.name, data: converted.wav }],
      entries: [{ name: converted.name, data: converted.wav }],
    };
  }
  if (magic.startsWith("ARSL") || extension === ".barslist") {
    const parsed = inspectBarsList(bytes);
    return {
      format: "BARSLIST audio index",
      barsList: parsed,
      metadata: {
        ...parsed.metadata,
        readOnly: true,
        note: "Only the 16-byte header and byte order are verified. Record parsing and companion resolution are unsupported.",
      },
      warnings: [parsed.metadata.limitation],
    };
  }
  if (magic.startsWith("DFvN") || extension === ".xtx") {
    return inspectDecodedTextureFamily(decodeXtx(bytes),
      "Supported 2D RGBA8 and BC1–BC5 levels preview as PNG. Arrays, 3D targets, ASTC, BC7, BC6H, and unknown formats remain unpreviewed.");
  }
  if (magic.startsWith("ctxb") || extension === ".ctxb") {
    const parsed = decodeCtxb(bytes);
    const result = await inspectDecodedTextureFamily({
      ...parsed,
      format: "CTXB texture container",
      metadata: { ...parsed.metadata, format: "CTXB" },
    }, "PICA base levels preview as PNG. PNG replacement is limited to single-level supported formats and must retain the original payload size.");
    result.ctxb = parsed;
    result.familyEditor = {
      kind: "ctxb",
      label: "CTXB texture replacement",
      editable: true,
      note: "Preview is read-only. PNG replacement is limited to single-level supported formats; exact-size encoded payload replacement is available only when a matching payload is supplied.",
    };
    return result;
  }
  if (magic.startsWith("CTPK") || extension === ".ctpk") {
    const parsed = decodeCtpk(bytes);
    return inspectDecodedTextureFamily({
      ...parsed,
      format: "CTPK texture package",
    }, "Single-face mapped PICA base levels preview as PNG. Package rebuilding, cube faces, and mip previews are unsupported.");
  }
  if (magic.startsWith("6PK0") || extension === ".txtg") {
    const zstd = compressionById("zstd");
    const parsed = decodeTxtg(bytes, { decompress: (compressed) => zstd.decompress(compressed).data });
    return {
      format: "TXTG texture resource",
      metadata: {
        ...parsed.metadata,
        note: "Zstandard-compressed surfaces can be extracted in native layout. Pixel preview/deswizzling and replacement are not wired into this editor.",
      },
      entries: childEntries(parsed.surfaces.map((surface) => ({
        name: `surfaces/array-${surface.arrayLevel}/mip-${surface.mipLevel}.native.bin`,
        data: surface.data,
      }))),
      warnings: ["TXTG surface export is native-layout data, not a PNG conversion."],
    };
  }
  if (extension === ".nutexb" || (bytes.length >= 8 && textDecoder.decode(bytes.subarray(bytes.length - 7, bytes.length - 4)) === "XET")) {
    return inspectDecodedTextureFamily(decodeNutexb(bytes),
      "Supported 2D RGBA8 and BC1–BC5 levels preview as PNG. Arrays, 3D targets, ASTC, BC7, BC6H, and unknown formats remain unpreviewed.");
  }
  if (magic.startsWith("CLIM") || extension === ".bclim") {
    try {
      const decoded = decodeBclim(bytes);
      const png = await rgbaToPng(decoded.width, decoded.height, decoded.rgba);
      const outputName = `${fileName.replace(/\.bclim$/i, "")}.png`;
      return {
        format: "BCLIM 3DS texture",
        metadata: { ...decoded.metadata, note: "Verified PICA and ETC preview only. Replacement is not exposed by this handler." },
        imageData: png,
        imageName: outputName,
        entries: [{ name: outputName, data: png }],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/not supported by the browser decoder/i.test(message)) throw error;
      return {
        format: "BCLIM 3DS texture · unsupported encoding",
        metadata: { readOnly: true, limitation: message, note: "The source remains available unchanged; this pixel format has no verified browser decoder." },
        warnings: [message],
      };
    }
  }
  if (extension === ".tex") {
    const decoded = decodeTex3ds(bytes);
    const png = await rgbaToPng(decoded.width, decoded.height, decoded.rgba);
    const outputName = `${safeResourceLeaf(decoded.metadata.name, "texture")}.png`;
    return {
      format: "3DS TEX texture",
      metadata: {
        ...decoded.metadata,
        note: "Base-level preview and same-size PNG replacement are supported for mapped uncompressed PICA formats. RGB8 and ETC replacement are unsupported; remaining mip bytes are preserved unchanged.",
      },
      imageData: png,
      imageName: outputName,
      entries: [{ name: outputName, data: png }],
      tex3ds: decoded.metadata,
      familyEditor: {
        kind: "tex3ds",
        label: "3DS TEX texture replacement",
        editable: true,
        note: "Preview is read-only. PNG replacement changes only the base-level pixels in a same-size copy; mip data and the header stay unchanged. ETC and RGB8 PNG replacement are unsupported.",
      },
    };
  }
  if (extension === ".tga") {
    const decoded = decodeTga(bytes);
    const png = await rgbaToPng(decoded.width, decoded.height, decoded.rgba);
    const outputName = `${fileName.replace(/\.tga$/i, "")}.png`;
    return {
      format: "TGA image",
      metadata: { ...decoded.metadata, note: "Unpaletted true-color and grayscale images preview and export as PNG. TGA editing/rebuild is unsupported." },
      imageData: png,
      imageName: outputName,
      entries: [{ name: outputName, data: png }],
    };
  }

  if (magic.startsWith("BNTX") || extension === ".bntx") {
    const parsed = await inspectBntx(bytes, { toPng: options.toPng });
    return {
      format: parsed.format,
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      json: asJson(parsed.metadata),
      warnings: parsed.warnings,
    };
  }
  if (magic.startsWith("BSON") || extension === ".bson") {
    if (!bsonRuntime) throw new Error("The Good-Feel BSON WebAssembly runtime is not initialized.");
    const header = bsonHeader(bytes);
    const json = bsonRuntime.decode(bytes, true);
    header.floatPaths = bsonFloatPaths(json);
    return {
      format: "Good-Feel BSON",
      metadata: {
        format: "Good-Feel BSON",
        version: header.version,
        byteOrder: header.byteOrder,
        editable: true,
        note: "This editor preserves null and binary values (shown as $gfBsonType/base64), along with supported BSON scalars, arrays, and objects. Unknown or malformed node types are refused.",
      },
      bson: header,
      json,
    };
  }
  if (magic === "AAMP" || extension === ".aamp") {
    const parsed = decodeAamp(bytes);
    return {
      format: "AAMP parameter archive",
      metadata: parsed.metadata,
      aamp: parsed,
      json: asJson({ metadata: parsed.metadata, root: parsed.root }),
    };
  }
  if (magic.startsWith("SARC") || magic.startsWith("Yaz0") || magic === "GFAC" || magic === "SCNE" || isU8Archive(bytes)
    || detectCompression(bytes, fileName) || detectExtraArchive(bytes, fileName)
    || [".sarc", ".szs", ".yaz0", ".u8", ".arc", ".cmparc", ".gfa", ".bea"].includes(extension)) {
    if (extension === ".pkg") await loadPkgHashNames();
    const model = readSwitchArchive(bytes, fileName);
    return {
      format: model.format || "SARC / SZS archive",
      extraArchive: model.extraArchive,
      extraState: model.extraState,
      extraWritable: model.extraWritable,
      compression: model.compression,
      compressionState: model.compressionState,
      gfa: model.gfa,
      bea: model.bea,
      metadata: {
        format: model.format || "SARC / SZS",
        file: fileName,
        compression: model.compressionLabel || model.compression || undefined,
        gfaVersion: model.gfa?.version,
        gfaPayloadOffset: model.gfa ? `0x${model.gfa.gfcpOffset.toString(16)}` : undefined,
        gfaYoshiWoollyWorldOffset: model.gfa ? model.gfa.ywwOffset : undefined,
        gfaDataAlignment: model.gfa ? `0x${model.gfa.dataAlignment.toString(16)}` : undefined,
        bea: model.beaInfo,
        byteOrder: model.byteOrder || undefined,
        nodeCount: model.nodeCount || undefined,
        entryCount: model.entries.length,
        expandedBytes: model.totalBytes,
        expandedSize: formatSwitchBytes(model.totalBytes),
        byteSize: formatSwitchBytes(bytes.length),
        note: "Archive entries remain local to this browser session.",
      },
      entries: childEntries(model.entries),
    };
  }

  if (isKcl(bytes) && (extension === ".kcl" || extension === "" || extension === ".bin")) {
    const parsed = readKcl(bytes);
    const summary = kclSummary(parsed);
    return {
      format: "KCL collision",
      kcl: parsed,
      metadata: {
        ...summary,
        note: "Collision flags are game-specific 16-bit values and are preserved unless changed. KCL v2 parsing, rebuilding, and spatial queries have synthetic-fixture coverage; real-file game compatibility is not verified.",
      },
      warnings: parsed.warnings,
    };
  }

  if (magic.startsWith("FSHA") && bytes.length >= 8 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true) === 0x20202020) {
    const parsed = inspectSwitchBfsha(bytes);
    return { format: "BFSHA shader archive", metadata: parsed.metadata, entries: [], json: asJson(parsed.metadata) };
  }

  if (magic.startsWith("FSHA") || magic.startsWith("Gfx2") || extension === ".bfsha" || extension === ".gsh") {
    const parsed = extractCafeShader(bytes);
    const programs = parsed.programs.map((program) => ({
      name: `${program.name}.bin`,
      data: program.data,
    }));
    const modelCount = parsed.metadata.models?.length || 0;
    return {
      format: parsed.metadata.kind === "BFSHA" ? "BFSHA shader archive" : "GSH shader library",
      metadata: {
        ...parsed.metadata,
        programCount: parsed.programs.length,
        modelCount,
        note: "Inspection and raw stage export only. Model options, attributes, samplers, uniform blocks, registers, and program keys are shown as metadata; shader editing/recompilation is unsupported. Parser coverage uses synthetic fixtures; real-file compatibility is not verified.",
      },
      entries: childEntries(programs),
      json: asJson(parsed.metadata),
    };
  }

  if (magic.startsWith("AAHS") || extension === ".sharc") {
    const parsed = readSharc(bytes);
    return {
      format: "SHARC shader source archive",
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      json: asJson(parsed.metadata),
    };
  }

  if (magic.startsWith("BAHS") || extension === ".sharcfb") {
    const parsed = readSharcfb(bytes);
    return {
      format: "SHARCFB shader archive",
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      json: asJson(parsed.metadata),
    };
  }

  if (magic.startsWith("BNSH") || extension === ".bnsh") {
    const parsed = readBnsh(bytes);
    return {
      format: "BNSH shader archive",
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      warnings: parsed.warnings,
      json: asJson(parsed.metadata),
    };
  }

  if ((magic.startsWith("HBSS") && bytes.length >= 20 && textDecoder.decode(bytes.subarray(16, 20)) === "RDHS") ||
      extension === ".nushdb") {
    const parsed = readNushdb(bytes);
    return {
      format: "NUSHDB shader database",
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      json: asJson(parsed.metadata),
    };
  }

  if (magic.startsWith("NVNsh") || extension === ".nvnbin") {
    const parsed = inspectNvnShader(bytes);
    return { format: "NVNSH shader binary", metadata: parsed.metadata, entries: [], json: asJson(parsed.metadata) };
  }

  if (magic.startsWith("EFCF") || magic.startsWith("EFCC") || extension === ".efc") {
    const parsed = readEfct(bytes);
    return {
      format: "EFCF effect table",
      efct: parsed,
      familyEditor: {
        kind: "efct",
        value: parsed.entries.map(({ activeTime, ptclStringSlot, stringBankSlot, slotSpecificPtclData }) => ({
          activeTime, ptclStringSlot, stringBankSlot, slotSpecificPtclData,
        })),
        label: "EFCF numeric row editor",
      },
      metadata: {
        format: `EFCF effect table (${parsed.magic})`,
        version: parsed.version,
        byteOrder: parsed.byteOrder,
        entryCount: parsed.entries.length,
        stringCount: parsed.strings.length,
        slotSpecificDataCount: parsed.slotSpecificDataCount,
        entries: parsed.displayEntries,
        note: "Switch Toolbox shows effect timing and references. Numeric table rows can be edited safely; string-table structure, reserved fields, and all unknown trailing bytes are preserved.",
      },
      json: asJson(parsed.displayEntries),
      entries: [],
    };
  }

  if (magic.startsWith("EFFN") || extension === ".eff") {
    const parsed = readEff(bytes);
    return {
      format: "EFF Namco effect",
      metadata: {
        format: "EFFN effect wrapper",
        headerBytes: parsed.headerBytes,
        embeddedSignature: parsed.payloadSignature,
        embeddedBytes: parsed.payloadBytes,
        note: parsed.note,
      },
      entries: childEntries([{ name: `${fileName.replace(/\.eff$/i, "")}.ptcl`, data: parsed.payload }]),
    };
  }

  if (isBcsv(bytes, fileName)) {
    const parsed = readBcsv(bytes);
    const guessed = parsed.columns.filter((column) => column.guessed).length;
    return {
      format: "BCSV table",
      bcsv: parsed,
      metadata: {
        format: "BCSV table",
        rows: parsed.rowCount,
        rowBytes: parsed.rowSize,
        header: parsed.flag1 === 1 ? "VSCB" : "short",
        columns: bcsvColumnInfo(parsed),
        note: guessed
          ? `${guessed} column names are not in the known hash list; their types are guessed from column widths, as in Switch Toolbox.`
          : "Every column name and type comes from the known hash list.",
      },
      json: asJson(parsed.rows),
    };
  }

  if (magic.startsWith("EFTF") || magic.startsWith("SPBD") || extension === ".ptcl") {
    const parsed = readPtcl(bytes);
    const stem = fileName.replace(/\.ptcl$/i, "");
    return {
      format: "PTCL effect",
      ptcl: parsed,
      metadata: {
        format: `PTCL (${parsed.header.signature}, version ${parsed.header.version})`,
        emitterSets: parsed.emitterSets.length,
        emitters: parsed.emitterSets.reduce((sum, set) => sum + set.emitters.length, 0),
        textures: parsed.textures.map((texture) => ({
          name: texture.name, size: `${texture.width}x${texture.height}`,
          format: PTCL_GX2_FORMATS[texture.surfaceFormat]?.[1] || `unknown ${texture.surfaceFormat}`,
          tileMode: texture.tileMode, mips: texture.mipCount, usedBy: texture.users.slice(0, 8),
        })),
        sets: parsed.emitterSets.map((set) => ({ name: set.name, emitters: set.emitters.map((emitter) => emitter.name) })),
        note: "Textures open as GTX children (base mip). The supported editor changes emitter color tables; texture data can be replaced with a matching GTX. Speed, lifetime, scale, and simulation editing are unsupported; all other bytes stay unchanged. Real-file compatibility is not verified by the synthetic PTCL fixture tests.",
      },
      entries: parsed.textures.flatMap((texture) => {
        try { return [{ name: `${stem}.textures/${texture.name}.gtx`, data: ptclTextureToGtx(bytes, parsed, texture.index) }]; }
        catch { return []; }
      }),
      json: asJson(ptclColorsToJson(parsed)),
    };
  }

  if (magic.startsWith("FRES") || extension === ".bfres") {
    const parsed = extractBfres(bytes);
    return {
      format: "BFRES resource",
      metadata: {
        format: "BFRES",
        version: `0x${parsed.version.toString(16)}`,
        groupCount: parsed.groupCount,
        extractedFileCount: parsed.entries.length,
        textureNames: parsed.textureNames,
        warnings: parsed.warnings,
      },
      entries: childEntries(parsed.entries),
      warnings: parsed.warnings,
    };
  }

  if (magic.startsWith("BARS") || extension === ".bars") {
    const parsed = extractBarsAudio(bytes);
    return {
      format: "BARS audio archive",
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      bars: parsed,
      audioArchive: { kind: "BARS", ...parsed },
      json: asJson(parsed.manifest),
      warnings: parsed.warnings,
    };
  }

  if (extension === ".bfgrp") {
    const parsed = extractBfgrpFiles(bytes);
    return {
      format: "BFGRP audio group",
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      json: asJson(parsed.manifest),
      warnings: parsed.warnings,
    };
  }

  if (extension === ".bfsar") {
    const parsed = extractBfsarSections(bytes);
    let audioArchive = null;
    let audioWarning = "";
    try {
      const audio = extractBfsarAudio(bytes);
      audioArchive = { kind: "BFSAR", ...audio };
    } catch (error) {
      audioWarning = error instanceof Error ? error.message : String(error);
    }
    return {
      format: "BFSAR audio archive",
      metadata: {
        ...parsed.metadata,
        audioLibrary: audioArchive
          ? `${audioArchive.assets.length} embedded audio file(s) resolved`
          : `Audio resolver unavailable: ${audioWarning}`,
      },
      entries: childEntries([...parsed.entries, ...(audioArchive?.entries || [])]),
      audioArchive,
      json: asJson(parsed.manifest || parsed.metadata),
      warnings: audioWarning ? [audioWarning] : parsed.warnings,
    };
  }

  if (extension === ".bfwar" || extension === ".bcwar") {
    const parsed = extractBfwarWaves(bytes);
    return {
      format: "BFWAR/BCWAR wave archive",
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      audioArchive: { kind: parsed.metadata.format.startsWith("BCWAR") ? "BCWAR" : "BFWAR", ...parsed },
      json: asJson(parsed.manifest),
      warnings: parsed.warnings,
    };
  }

  if (extension === ".fseq" || extension === ".bfseq") {
    const parsed = extractFseq(bytes);
    return {
      format: "FSEQ sound sequence",
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      fseq: parsed,
      json: asJson(parsed.manifest),
      warnings: parsed.warnings,
    };
  }

  if (magic.startsWith("MsgPrjBn") || extension === ".msbp") {
    const parsed = decodeMsbp(bytes);
    return {
      format: "MSBP message project",
      metadata: {
        format: parsed.manifest.format,
        version: parsed.manifest.version,
        textEncoding: parsed.manifest.encoding,
        byteOrder: parsed.manifest.byteOrder,
        sectionCount: parsed.manifest.sectionCount,
        warnings: parsed.warnings,
      },
      entries: childEntries(parsed.entries),
      msbp: parsed.assets,
      json: asJson(parsed.manifest),
      warnings: parsed.warnings,
    };
  }

  if (magic.startsWith("BY") || magic.startsWith("YB") || [".byaml", ".byml", ".sbyml", ".bprm"].includes(extension)) {
    const parsed = decodeByaml(bytes);
    return {
      format: "BYAML / BYML structured data",
      metadata: {
        format: parsed.format,
        version: parsed.version,
        byteOrder: parsed.byteOrder,
        supportPaths: parsed.supportPaths,
        rootType: parsed.rootType,
        rootCount: parsed.rootCount,
        nameCount: parsed.nameCount,
        stringCount: parsed.stringCount,
        pathCount: parsed.pathCount,
        unsupportedTypes: parsed.unsupportedTypes,
      },
      byaml: parsed,
      json: asJson(parsed.root),
    };
  }

  if (magic.startsWith("MsgStdBn") || extension === ".msbt") {
    const parsed = decodeMsbt(bytes);
    const exportValue = {
      format: parsed.format,
      version: parsed.version,
      byteOrder: parsed.byteOrder,
      textEncoding: parsed.textEncoding,
      sections: parsed.sections,
      messages: parsed.messages,
    };
    return {
      format: "MSBT message table",
      metadata: {
        format: parsed.format,
        version: parsed.version,
        byteOrder: parsed.byteOrder,
        textEncoding: parsed.textEncoding,
        messageCount: parsed.messageCount,
        hasIdTable: parsed.hasIdTable,
        sections: parsed.sections,
      },
      messages: parsed.messages,
      json: asJson(exportValue),
      messagePreviewLimit: 200,
    };
  }

  if (magic.startsWith("FLYT") || extension === ".bflyt") {
    const parsed = extractCafeSections(bytes, "BFLYT");
    return {
      format: "BFLYT layout",
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      json: asJson(parsed.metadata),
      warnings: parsed.metadata.semanticSummaryWarning ? [parsed.metadata.semanticSummaryWarning] : [],
    };
  }

  if (magic.startsWith("FLAN") || extension === ".bflan") {
    const parsed = extractCafeSections(bytes, "BFLAN");
    return {
      format: "BFLAN animation",
      metadata: parsed.metadata,
      animationInfo: parsed.metadata.animationInfo,
      entries: childEntries(parsed.entries),
      json: asJson(parsed.metadata),
      warnings: parsed.metadata.semanticSummaryWarning ? [parsed.metadata.semanticSummaryWarning] : [],
    };
  }

  const legacyLayoutKind =
    magic.startsWith("CLYT") || extension === ".bclyt" ? "BCLYT" :
    magic.startsWith("CLAN") || extension === ".bclan" ? "BCLAN" :
    ["RLYT", "TYLR"].includes(magic.slice(0, 4)) || extension === ".brlyt" ? "BRLYT" :
    ["RLAN", "NALR"].includes(magic.slice(0, 4)) || extension === ".brlan" ? "BRLAN" :
    magic.startsWith("SCRN") || extension === ".bl0" ? "BLO" : null;
  if (legacyLayoutKind) {
    const parsed = inspectLegacyLayout(bytes, legacyLayoutKind);
    const isLayout = legacyLayoutKind === "BCLYT" || legacyLayoutKind === "BRLYT";
    const isAnimation = legacyLayoutKind === "BCLAN" || legacyLayoutKind === "BRLAN";
    return {
      ...parsed,
      familyEditor: {
        kind: isLayout ? "legacy-layout" : isAnimation ? "legacy-animation" : "read-only",
        value: isLayout ? parsed.metadata.panes : isAnimation ? parsed.metadata.animation : parsed.metadata,
        label: `${legacyLayoutKind} ${isLayout ? "pane" : "animation"} editor`,
        editable: Boolean(parsed.capabilities?.edit && parsed.capabilities?.save),
        note: parsed.capabilities?.save
          ? `Only verified fixed-layout ${legacyLayoutKind} fields can be rebuilt; identity, ordering, and record counts stay fixed.`
          : parsed.metadata.limitation || `${legacyLayoutKind} is preview-only; rebuilding is unsupported.`,
      },
    };
  }

  if (["FFNT", "CFNT", "RFNT", "TNFR"].includes(magic.slice(0, 4)) || [".bffnt", ".bcfnt", ".brfnt"].includes(extension)) {
    const parsed = extractBffnt(bytes);
    const sheets = await decodeBffntSheets(bytes, parsed);
    const entries = childEntries(parsed.entries);
    entries.push(...childEntries(sheets.images));
    const formatName = parsed.metadata.magic === "CFNT" ? "BCFNT" :
      parsed.metadata.magic === "RFNT" || parsed.metadata.magic === "TNFR" ? "BRFNT" : "BFFNT";
    return {
      format: `${formatName} font · ${parsed.metadata.platform}`,
      metadata: { ...parsed.metadata, format: formatName },
      entries,
      json: asJson({ ...parsed.metadata, format: formatName }),
      warnings: sheets.warnings,
    };
  }

  if ([".bfttf", ".bfotf"].includes(extension) ||
      (bytes.length >= 4 && [0x1a879bd9, 0x1e1af836, 0xc1de68f3]
        .includes(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true)))) {
    const parsed = decodeBfttf(bytes);
    const baseName = fileName.replace(/\.(?:bf|b)ttf$|\.bfotf$/i, "") || "font";
    return {
      format: "BFTTF encrypted font",
      metadata: {
        format: "BFTTF / BFOTF",
        fontKind: parsed.fontKind,
        decryptedBytes: parsed.declaredSize,
        paddedBytes: parsed.paddedBytes,
        note: parsed.note,
      },
      entries: childEntries([{ name: `${baseName}.${parsed.fontKind.startsWith("OpenType") ? "otf" : "ttf"}`, data: parsed.font }]),
    };
  }

  if (magic.startsWith("DDS ") || extension === ".dds") {
    const decoded = decodeDds(bytes);
    const png = await rgbaToPng(decoded.width, decoded.height, decoded.rgba);
    return {
      format: "DDS texture",
      metadata: {
        format: "DDS",
        width: decoded.width,
        height: decoded.height,
        byteSize: formatSwitchBytes(bytes.length),
      },
      entries: [{ name: `${fileName.replace(/\.dds$/i, "")}.png`, data: png }],
      imageData: png,
      imageName: `${fileName.replace(/\.dds$/i, "")}.png`,
    };
  }

  if (magic.startsWith("Gfx2") || extension === ".gtx") {
    if (!gtxConverter) throw new Error("The in-browser GTX decoder is not initialized.");
    const converted = await gtxConverter(bytes, fileName, onProgress);
    return {
      format: "GTX / GFD texture",
      metadata: {
        format: "GTX",
        textureCount: converted.images.length,
        textures: converted.images.map(({ name, width, height }) => ({ name, width, height })),
      },
      entries: childEntries(converted.images),
      warnings: converted.errors,
    };
  }

  if (extension === ".bflim" || (bytes.length >= 40 && textDecoder.decode(bytes.subarray(bytes.length - 0x28, bytes.length - 0x24)) === "FLIM")) {
    return inspectBflim(bytes, fileName, onProgress);
  }

  if (extension === ".mapbin") {
    const parsed = decodeMapbin(bytes);
    const nodeCounts = summarizeMapbin(parsed);
    return {
      format: "MAPBIN scene data",
      metadata: { format: "MAPBIN", version: parsed.version, nodeCounts },
      mapbin: parsed,
      json: asJson(parsed),
    };
  }

  const described = describeSwitchEntry({ name: fileName, data: bytes });
  return {
    format: "Raw / unsupported resource",
    metadata: {
      file: fileName,
      size: bytes.length,
      sizeFormatted: formatSwitchBytes(bytes.length),
      signature: Array.from(bytes.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join(" "),
      note: "No dedicated editor is included for this format yet. The original bytes can still be downloaded unchanged.",
    },
    text: described.kind === "text" ? described.text : textPreview(fileName, bytes),
  };
}

function makeNode(data, name, path, parent = null, lazyFileHandle = null) {
  return {
    id: `sw-${crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`}`,
    data,
    originalData: data,
    lazyFileHandle,
    lazyReadPromise: null,
    analysisPromise: null,
    byteSize: data?.byteLength ?? lazyFileHandle?.size ?? 0,
    isDirty: false,
    name,
    path,
    parent,
    depth: parent ? parent.depth + 1 : 0,
    children: [],
    isExpanded: false,
    analysis: null,
    inspectionError: "",
  };
}

export function buildSourceFolderTree(files, rootLabel) {
  const rootName = String(rootLabel || "").trim();
  if (!rootName || /[\/\\\0]/.test(rootName) || rootName === "." || rootName === "..") {
    throw new Error("The selected source folder has an invalid name.");
  }
  const root = makeNode(null, rootName, rootName);
  root.isDirectory = true;
  root.sourceRoot = true;
  root.isExpanded = true;
  const directories = new Map([["", root]]);
  const filePaths = new Set();

  for (const file of files || []) {
    const sourcePath = String(file?.webkitRelativePath || "").replace(/\\/g, "/");
    const sourceParts = sourcePath.split("/");
    if (sourceParts.length < 2 || sourceParts[0] !== rootName ||
        sourceParts.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) {
      throw new Error(`Could not determine a safe path inside ${rootName} for ${file?.name || "a selected file"}.`);
    }
    const parts = sourceParts.slice(1);
    const relativePath = parts.join("/");
    if (filePaths.has(relativePath)) {
      throw new Error(`The selected folder contains more than one file at ${relativePath}.`);
    }
    filePaths.add(relativePath);

    let parent = root;
    for (let depth = 1; depth < parts.length; depth += 1) {
      const folderPath = parts.slice(0, depth).join("/");
      let folder = directories.get(folderPath);
      if (!folder) {
        if (filePaths.has(folderPath)) throw new Error(`The selected folder has conflicting file and folder paths at ${folderPath}.`);
        folder = makeNode(null, parts[depth - 1], folderPath, parent);
        folder.isDirectory = true;
        directories.set(folderPath, folder);
        parent.children.push(folder);
      }
      parent = folder;
    }
    if (directories.has(relativePath)) {
      throw new Error(`The selected folder has conflicting file and folder paths at ${relativePath}.`);
    }
    parent.children.push(makeNode(null, file.name, relativePath, parent, file));
  }

  const sortChildren = (node) => {
    node.children.sort((left, right) =>
      Number(Boolean(right.isDirectory)) - Number(Boolean(left.isDirectory)) ||
      left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" }));
    for (const child of node.children) sortChildren(child);
  };
  sortChildren(root);
  return root;
}

export async function readSwitchNodeBytes(node) {
  if (node?.data instanceof Uint8Array) return node.data;
  if (node?.lazyFileRange) {
    if (!node.lazyReadPromise) {
      node.lazyReadPromise = (async () => {
        const { file, offset, size } = node.lazyFileRange;
        const bytes = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
        if (bytes.byteLength !== size) throw new Error(`${node.path} could not be read completely from its source image.`);
        node.data = bytes;
        node.originalData = bytes;
        return bytes;
      })();
    }
    try {
      return await node.lazyReadPromise;
    } finally {
      node.lazyReadPromise = null;
    }
  }
  if (!node?.lazyFileHandle) throw new Error(`${node?.path || "The selected node"} has no readable source file.`);
  if (!node.lazyReadPromise) {
    node.lazyReadPromise = (async () => {
      const bytes = new Uint8Array(await node.lazyFileHandle.arrayBuffer());
      node.data = bytes;
      node.originalData = bytes;
      node.byteSize = bytes.byteLength;
      return bytes;
    })();
  }
  try {
    return await node.lazyReadPromise;
  } finally {
    node.lazyReadPromise = null;
  }
}

function treeIconSvg(node) {
  if (node.isDirectory) {
    return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="#e8c66a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5h7l2 2h9v10H3z"/></svg>';
  }
  const extension = extensionOf(node.name);
  let kind = "file";
  if (node.children.length || [".gfa", ".sarc", ".szs", ".u8", ".bfres", ".bfsar", ".bars", ".darc", ".rarc"].includes(extension)) kind = "archive";
  else if ([".bntx", ".gtx", ".bflim", ".dds", ".png"].includes(extension)) kind = "texture";
  else if ([".bfwav", ".bfstm", ".bcstm", ".bcwav", ".brstm", ".wav"].includes(extension)) kind = "audio";
  else if ([".bfres", ".bch", ".bmd", ".glb"].includes(extension)) kind = "model";
  else if ([".msbt", ".byml", ".byaml", ".aamp", ".mapbin", ".bson", ".bflyt"].includes(extension)) kind = "data";
  const paths = {
    archive: '<path d="M3 6.5h18v12H3zM3 10h18M7 13h4M7 16h7"/>',
    texture: '<path d="M3 19V5h18v14zM4 17l5-5 3 3 3-4 5 6M8 9h.01"/>',
    audio: '<path d="M10 18V6l10-2v12M10 9l10-2M7 21a3 2 0 1 0 0-4 3 2 0 0 0 0 4ZM17 19a3 2 0 1 0 0-4 3 2 0 0 0 0 4Z"/>',
    model: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5 12 12l8-4.5M12 12v9M8 5.2l8 4.5"/>',
    data: '<path d="M8 4H5v16h3M16 4h3v16h-3M10 8h4M10 12h4M10 16h4"/>',
    file: '<path d="M6 3h8l4 4v14H6zM14 3v5h5M9 13h6M9 17h6"/>',
  };
  const color = { archive: "#a9b5ff", texture: "#f1bd74", audio: "#ed8fd4", model: "#81c7ff", data: "#90ddb8", file: "#a3adbe" }[kind];
  return `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[kind]}</svg>`;
}

function isRebuildableArchive(node) {
  if (node?.analysis?.extraArchive) return Boolean(node.analysis.extraWritable && Array.isArray(node.analysis.entries));
  return Boolean(Array.isArray(node?.analysis?.entries) && [
    "U8 archive",
    "SARC archive",
    "Yaz0/SZS archive",
    "SARC / SZS archive",
    GFA_ARCHIVE_FORMAT,
    BEA_ARCHIVE_FORMAT,
    COMPRESSED_FILE_FORMAT,
  ].includes(node.analysis.format));
}

function findRebuildableArchive(node) {
  for (let current = node; current; current = current.parent) {
    if (isRebuildableArchive(current)) return current;
  }
  return null;
}

function findTopRebuildableArchive(node) {
  let top = null;
  for (let current = node; current; current = current.parent) {
    if (isRebuildableArchive(current)) top = current;
  }
  return top;
}

function findUnknownAampTypes(list, result = new Set()) {
  for (const object of list?.objects || []) {
    for (const parameter of object.parameters || []) {
      if (/^Unknown\d+$/.test(parameter.type)) result.add(parameter.type);
    }
  }
  for (const child of list?.lists || []) findUnknownAampTypes(child, result);
  return [...result].sort();
}

function flattenNodes(nodes, result = []) {
  for (const node of nodes) {
    result.push(node);
    flattenNodes(node.children, result);
  }
  return result;
}

function safeJsonPreview(value, maximum = 40_000) {
  return value.length > maximum
    ? `${value.slice(0, maximum)}\n\n… preview clipped. Use Export JSON for the full data.`
    : value;
}

export function positionSwitchContextMenu({
  x,
  y,
  width,
  height,
  viewportWidth,
  viewportHeight,
  margin = 8,
}) {
  const maxLeft = Math.max(margin, viewportWidth - width - margin);
  const maxTop = Math.max(margin, viewportHeight - height - margin);
  return {
    left: Math.min(Math.max(margin, x), maxLeft),
    top: Math.min(Math.max(margin, y), maxTop),
  };
}

export function mountSwitchToolboxBrowser(root) {
  if (!root) throw new Error("Switch Toolbox browser root is missing.");
  const filesInput = root.querySelector("#switchOpenFiles");
  const folderInput = root.querySelector("#switchOpenFolder");
  const searchInput = root.querySelector("#switchFileSearch");
  const tree = root.querySelector("#switchFileTree");
  const tabsElement = root.querySelector("#switchOpenTabs");
  const zenToggle = root.querySelector("#switchZenToggle");
  const contextMenu = root.querySelector("#switchContextMenu");
  const splitter = root.querySelector("#switchBrowserSplitter");
  const commandDialog = document.querySelector("#switchCommandDialog");
  const commandSearch = document.querySelector("#switchCommandSearch");
  const commandResults = document.querySelector("#switchCommandResults");
  const status = root.querySelector("#switchBrowserStatus");
  const formatBadge = root.querySelector("#switchSelectedFormat");
  const selectedName = root.querySelector("#switchSelectedName");
  const selectedPath = root.querySelector("#switchSelectedPath");
  const downloadOriginal = root.querySelector("#switchDownloadOriginal");
  const downloadJson = root.querySelector("#switchDownloadJson");
  const zipContentsFilter = root.querySelector("#switchZipContentsFilter");
  const deleteFilteredArchiveEntries = root.querySelector("#switchDeleteFilteredEntries");
  const downloadEntries = root.querySelector("#switchDownloadEntries");
  const archiveEditTools = root.querySelector("#switchArchiveEditTools");
  const archiveReplacementInput = root.querySelector("#switchArchiveReplacement");
  const replaceArchiveEntryButton = root.querySelector("#switchReplaceArchiveEntry");
  const rebuildArchiveButton = root.querySelector("#switchRebuildArchive");
  const archiveAddPath = root.querySelector("#switchArchiveAddPath");
  const archiveAddFiles = root.querySelector("#switchArchiveAddFiles");
  const archiveAddFolder = root.querySelector("#switchArchiveAddFolder");
  const archiveReplaceExisting = root.querySelector("#switchArchiveReplaceExisting");
  const nestedArchivePathFilter = root.querySelector("#switchArchivePathFilter");
  const deleteMatchingArchiveEntriesButton = root.querySelector("#switchDeleteMatchingArchiveEntries");
  const renameNestedSourcePrefix = root.querySelector("#switchArchiveRenameSourcePrefix");
  const renameNestedDestinationPrefix = root.querySelector("#switchArchiveRenameDestinationPrefix");
  const renameMatchingArchiveEntriesButton = root.querySelector("#switchRenameMatchingArchiveEntries");
  const archiveRenamePath = root.querySelector("#switchArchiveRenamePath");
  const renameArchiveEntryButton = root.querySelector("#switchRenameArchiveEntry");
  const applyResourceToParent = root.querySelector("#switchApplyResourceToParent");
  const addArchiveEntryButton = root.querySelector("#switchAddArchiveEntry");
  const deleteArchiveEntryButton = root.querySelector("#switchDeleteArchiveEntry");
  const archiveUndoButton = root.querySelector("#switchArchiveUndo");
  const archiveRedoButton = root.querySelector("#switchArchiveRedo");
  const archiveEditInfo = root.querySelector("#switchArchiveEditInfo");
  const bfresTools = root.querySelector("#switchBfresTextureTools");
  const bfresModelTools = root.querySelector("#switchBfresModelTools");
  const bfresModelSelect = root.querySelector("#switchBfresModelSelect");
  const bfresModelCanvas = root.querySelector("#switchBfresModelCanvas");
  const bfresWireframe = root.querySelector("#switchBfresWireframe");
  const bfresResetCamera = root.querySelector("#switchBfresResetCamera");
  const bfresExportObj = root.querySelector("#switchExportBfresObj");
  const bfresExportGlb = root.querySelector("#switchExportBfresGlb");
  const bfresShapeList = root.querySelector("#switchBfresShapeList");
  const bfresModelInfo = root.querySelector("#switchBfresModelInfo");
  const bfresTexturesToggle = root.querySelector("#switchBfresTextures");
  const bfresImportGlbInput = root.querySelector("#switchBfresImportGlb");
  const bfresImportGlbButton = root.querySelector("#switchBfresImportGlbButton");
  const bfresAnimationControls = root.querySelector("#switchBfresAnimationControls");
  const bfresAnimationSelect = root.querySelector("#switchBfresAnimationSelect");
  const bfresAnimationPlay = root.querySelector("#switchBfresAnimationPlay");
  const bfresAnimationFrame = root.querySelector("#switchBfresAnimationFrame");
  const bfresAnimationInfo = root.querySelector("#switchBfresAnimationInfo");
  let bfresViewer = null;
  let bfresModelState = null;
  let bfresTextureToken = 0;
  let bfresAnimationTimer = 0;
  const bfresTextureSelect = root.querySelector("#switchBfresTextureSelect");
  const bfresReplacementInput = root.querySelector("#switchBfresReplacementGtx");
  const replaceBfresButton = root.querySelector("#switchReplaceBfresTexture");
  const bfresPngReplacementInput = root.querySelector("#switchBfresReplacementPng");
  const replaceBfresPngButton = root.querySelector("#switchReplaceBfresPng");
  const exportBfresTextureButton = root.querySelector("#switchExportBfresTexture");
  const exportAllBfresTexturesButton = root.querySelector("#switchExportAllBfresTextures");
  const bntxTools = root.querySelector("#switchBntxTextureTools");
  const bntxTextureSelect = root.querySelector("#switchBntxTextureSelect");
  const bntxSubresourceSelect = root.querySelector("#switchBntxSubresourceSelect");
  const bntxMipSelect = root.querySelector("#switchBntxMipSelect");
  const bntxPreviewInfo = root.querySelector("#switchBntxPreviewInfo");
  const bntxReplacementInput = root.querySelector("#switchBntxReplacementDds");
  const replaceBntxButton = root.querySelector("#switchReplaceBntxTexture");
  const bntxPngReplacementInput = root.querySelector("#switchBntxReplacementPng");
  const replaceBntxPngButton = root.querySelector("#switchReplaceBntxPng");
  const ctrBflimTools = root.querySelector("#switchCtrBflimTools");
  const ctrBflimReplacementInput = root.querySelector("#switchCtrBflimReplacementPng");
  const replaceCtrBflimButton = root.querySelector("#switchReplaceCtrBflimPng");
  const cafeBflimTools = root.querySelector("#switchCafeBflimTools");
  const cafeBflimReplacementInput = root.querySelector("#switchCafeBflimReplacementPng");
  const replaceCafeBflimButton = root.querySelector("#switchReplaceCafeBflimPng");
  const ddsTools = root.querySelector("#switchDdsTools");
  const ddsToGtxButton = root.querySelector("#switchDdsToGtx");
  const ptclTools = root.querySelector("#switchPtclTools");
  const ptclJson = root.querySelector("#switchPtclJson");
  const ptclInfo = root.querySelector("#switchPtclInfo");
  const ptclDownloadButton = root.querySelector("#switchPtclDownload");
  const ptclEmitterSelect = root.querySelector("#switchPtclEmitterSelect");
  const ptclPreviewCanvas = root.querySelector("#switchPtclPreviewCanvas");
  const ptclPreviewInfo = root.querySelector("#switchPtclPreviewInfo");
  const ptclTextureSelect = root.querySelector("#switchPtclTextureSelect");
  const ptclTextureFile = root.querySelector("#switchPtclTextureFile");
  const ptclTextureReplace = root.querySelector("#switchPtclTextureReplace");
  const compressionFormat = root.querySelector("#switchCompressionFormat");
  const compressionFile = root.querySelector("#switchCompressionFile");
  compressionFormat.replaceChildren(...COMPRESSION_FORMATS.map((format) => new Option(format.label, format.id)));
  async function compressionInput() {
    const file = compressionFile.files?.[0];
    if (file) return { name: file.name, data: new Uint8Array(await file.arrayBuffer()) };
    if (selected) return { name: selected.name, data: selected.data };
    throw new Error("Choose a file or select one in the tree.");
  }
  root.querySelector("#switchCompressionDecompress").addEventListener("click", async () => {
    try {
      const { name, data } = await compressionInput();
      const format = compressionById(compressionFormat.value);
      const result = format.decompress(data, name);
      downloadBlob(decompressedName(name, format), result.data);
      setStatus(`Decompressed ${name} (${format.label}): ${formatSwitchBytes(data.length)} → ${formatSwitchBytes(result.data.length)}.`, "success");
    } catch (error) {
      setStatus(`Decompression failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  root.querySelector("#switchCompressionCompress").addEventListener("click", async () => {
    try {
      const { name, data } = await compressionInput();
      const format = compressionById(compressionFormat.value);
      const packed = format.compress(data);
      downloadBlob(`${name}${format.extensions[0]}`, packed);
      setStatus(`Compressed ${name} with ${format.label}: ${formatSwitchBytes(data.length)} → ${formatSwitchBytes(packed.length)}.`, "success");
    } catch (error) {
      setStatus(`Compression failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  const kclTools = root.querySelector("#switchKclTools");
  const kclCanvas = root.querySelector("#switchKclCanvas");
  const kclWireframe = root.querySelector("#switchKclWireframe");
  const kclExportObj = root.querySelector("#switchKclExportObj");
  const kclObjFile = root.querySelector("#switchKclObjFile");
  const kclReplace = root.querySelector("#switchKclReplace");
  const kclFlagList = root.querySelector("#switchKclFlagList");
  const kclFlagMap = root.querySelector("#switchKclFlagMap");
  const kclInfo = root.querySelector("#switchKclInfo");
  const kclApplyFlags = root.querySelector("#switchKclApplyFlags");
  let kclViewer = null;
  let kclShown = null;
  const bcsvTools = root.querySelector("#switchBcsvTools");
  const bcsvJson = root.querySelector("#switchBcsvJson");
  const bcsvInfo = root.querySelector("#switchBcsvInfo");
  const bcsvDownloadButton = root.querySelector("#switchBcsvDownload");
  const bcsvCsvButton = root.querySelector("#switchBcsvCsv");
  const byamlTools = root.querySelector("#switchByamlTools");
  const byamlJson = root.querySelector("#switchByamlJson");
  const byamlInfo = root.querySelector("#switchByamlInfo");
  const byamlDownloadButton = root.querySelector("#switchByamlDownload");
  const aampTools = root.querySelector("#switchAampTools");
  const aampJson = root.querySelector("#switchAampJson");
  const aampSearch = root.querySelector("#switchAampSearch");
  const aampTreeInfo = root.querySelector("#switchAampTreeInfo");
  const aampParameterList = root.querySelector("#switchAampParameterList");
  const aampInfo = root.querySelector("#switchAampInfo");
  const aampDownloadButton = root.querySelector("#switchAampDownload");
  const bsonTools = root.querySelector("#switchBsonTools");
  const bsonJson = root.querySelector("#switchBsonJson");
  const bsonInfo = root.querySelector("#switchBsonInfo");
  const bsonDownloadButton = root.querySelector("#switchBsonDownload");
  const bsonBinaryMode = root.querySelector("#switchBsonBinaryMode");
  const bsonBinaryPreviews = root.querySelector("#switchBsonBinaryPreviews");
  const fseqTools = root.querySelector("#switchFseqTools");
  const fseqHex = root.querySelector("#switchFseqHex");
  const fseqInfo = root.querySelector("#switchFseqInfo");
  const fseqDownloadButton = root.querySelector("#switchFseqDownload");
  const msbtTools = root.querySelector("#switchMsbtTools");
  const msbtJson = root.querySelector("#switchMsbtJson");
  const msbtInfo = root.querySelector("#switchMsbtInfo");
  const msbtExportCsvButton = root.querySelector("#switchMsbtExportCsv");
  const msbtImportCsvButton = root.querySelector("#switchMsbtImportCsv");
  const msbtCsvFile = root.querySelector("#switchMsbtCsvFile");
  const msbtAddButton = root.querySelector("#switchMsbtAdd");
  const msbtDownloadButton = root.querySelector("#switchMsbtDownload");
  const msbpTools = root.querySelector("#switchMsbpTools");
  const msbpJson = root.querySelector("#switchMsbpJson");
  const msbpInfo = root.querySelector("#switchMsbpInfo");
  const msbpDownloadButton = root.querySelector("#switchMsbpDownload");
  const cafeTools = root.querySelector("#switchCafeTools");
  const cafeJson = root.querySelector("#switchCafeJson");
  const cafeInfo = root.querySelector("#switchCafeInfo");
  const cafePaneSelect = root.querySelector("#switchCafePaneSelect");
  const cafePaneFields = root.querySelector("#switchCafePaneFields");
  const cafeApplyPaneButton = root.querySelector("#switchCafeApplyPane");
  const cafeDuplicatePaneButton = root.querySelector("#switchCafeDuplicatePane");
  const cafeRemovePaneButton = root.querySelector("#switchCafeRemovePane");
  const cafeParentSelect = root.querySelector("#switchCafeParentSelect");
  const cafeReparentPaneButton = root.querySelector("#switchCafeReparentPane");
  const cafeDownloadButton = root.querySelector("#switchCafeDownload");
  const flanTools = root.querySelector("#switchFlanTools");
  const flanJson = root.querySelector("#switchFlanJson");
  const flanInfo = root.querySelector("#switchFlanInfo");
  const flanDownloadButton = root.querySelector("#switchFlanDownload");
  const flanPaneSelect = root.querySelector("#switchFlanPane");
  const flanTagSelect = root.querySelector("#switchFlanTag");
  const flanTrackSelect = root.querySelector("#switchFlanTrack");
  const flanKeyframeSelect = root.querySelector("#switchFlanKeyframe");
  const flanFrameSize = root.querySelector("#switchFlanFrameSize");
  const flanLoop = root.querySelector("#switchFlanLoop");
  const flanFrame = root.querySelector("#switchFlanFrame");
  const flanValue = root.querySelector("#switchFlanValue");
  const flanSlope = root.querySelector("#switchFlanSlope");
  const flanApplyControls = root.querySelector("#switchFlanApplyControls");
  const flanFrameOffset = root.querySelector("#switchFlanFrameOffset");
  const flanShiftTrack = root.querySelector("#switchFlanShiftTrack");
  const flanPlotCanvas = root.querySelector("#switchFlanPlot");
  const flanPlotInfo = root.querySelector("#switchFlanPlotInfo");
  const fontTools = root.querySelector("#switchFontTools");
  const fontJson = root.querySelector("#switchFontJson");
  const fontInfo = root.querySelector("#switchFontInfo");
  const fontDownloadButton = root.querySelector("#switchFontDownload");
  const fontGlyphSelect = root.querySelector("#switchFontGlyphSelect");
  const fontApplyControls = root.querySelector("#switchFontApplyControls");
  const fontMapRow = root.querySelector("#switchFontMapRow");
  const fontMapGlyph = root.querySelector("#switchFontMapGlyph");
  const fontMapLabel = root.querySelector("#switchFontMapLabel");
  const fontMapApply = root.querySelector("#switchFontMapApply");
  const fontSampleText = root.querySelector("#switchFontSampleText");
  const fontSampleCanvas = root.querySelector("#switchFontSampleCanvas");
  const fontSampleInfo = root.querySelector("#switchFontSampleInfo");
  const fontFields = {
    height: root.querySelector("#switchFontHeight"),
    width: root.querySelector("#switchFontWidth"),
    ascent: root.querySelector("#switchFontAscent"),
    lineFeed: root.querySelector("#switchFontLineFeed"),
    alterCharacterIndex: root.querySelector("#switchFontAlternate"),
    defaultLeft: root.querySelector("#switchFontDefaultLeft"),
    defaultGlyphWidth: root.querySelector("#switchFontDefaultGlyph"),
    defaultCharacterWidth: root.querySelector("#switchFontDefaultCharacter"),
    left: root.querySelector("#switchFontGlyphLeft"),
    glyphWidth: root.querySelector("#switchFontGlyphWidth"),
    characterWidth: root.querySelector("#switchFontGlyphAdvance"),
  };
  const mapbinTools = root.querySelector("#switchMapbinTools");
  const mapbinCanvas = root.querySelector("#switchMapbinCanvas");
  const mapbinNodeSelect = root.querySelector("#switchMapbinNodeSelect");
  const mapbinX = root.querySelector("#switchMapbinX");
  const mapbinY = root.querySelector("#switchMapbinY");
  const mapbinZ = root.querySelector("#switchMapbinZ");
  const mapbinApplyButton = root.querySelector("#switchMapbinApplyPosition");
  const mapbinDuplicateButton = root.querySelector("#switchMapbinDuplicate");
  const mapbinDeleteButton = root.querySelector("#switchMapbinDelete");
  const mapbinDownloadButton = root.querySelector("#switchMapbinDownload");
  const mapbinInfo = root.querySelector("#switchMapbinInfo");
  const familyTools = root.querySelector("#switchFamilyTools");
  const familyTitle = root.querySelector("#switchFamilyTitle");
  const familyNote = root.querySelector("#switchFamilyNote");
  const familyJsonLabel = root.querySelector("#switchFamilyJsonLabel");
  const familyJson = root.querySelector("#switchFamilyJson");
  const familySaveRow = root.querySelector("#switchFamilySaveRow");
  const familySaveButton = root.querySelector("#switchFamilySave");
  const familyImageReplace = root.querySelector("#switchFamilyImageReplace");
  const familyTextureSelect = root.querySelector("#switchFamilyTexture");
  const familyPngInput = root.querySelector("#switchFamilyPng");
  const familyReplacePngButton = root.querySelector("#switchFamilyReplacePng");
  const familyPckReplace = root.querySelector("#switchFamilyPckReplace");
  const familyPckSoundSelect = root.querySelector("#switchFamilyPckSound");
  const familyWemInput = root.querySelector("#switchFamilyWem");
  const familyReplaceWemButton = root.querySelector("#switchFamilyReplaceWem");
  const previewPane = root.querySelector("#switchPreviewPane");
  const previewEmpty = root.querySelector("#switchPreviewEmpty");
  const previewImage = root.querySelector("#switchPreviewImage");
  const previewChannelCanvas = root.querySelector("#switchPreviewChannelCanvas");
  const imagePreviewTools = root.querySelector("#switchImagePreviewTools");
  const previewChannelSelect = root.querySelector("#switchPreviewChannel");
  const previewDownloadPng = root.querySelector("#switchPreviewDownloadPng");
  const previewImageInfo = root.querySelector("#switchPreviewImageInfo");
  const previewText = root.querySelector("#switchPreviewText");
  const rawHexTools = root.querySelector("#switchRawHexTools");
  const rawHexInput = root.querySelector("#switchRawHexInput");
  const rawHexInfo = root.querySelector("#switchRawHexInfo");
  const rawHexApply = root.querySelector("#switchRawHexApply");
  const audioPreview = root.querySelector("#switchAudioPreview");
  const audioPreviewInfo = root.querySelector("#switchAudioPreviewInfo");
  const audioDecodeButton = root.querySelector("#switchAudioDecode");
  const audioTrackLabel = root.querySelector("#switchAudioTrackLabel");
  const audioTrackSelect = root.querySelector("#switchAudioTrack");
  const audioDownloads = root.querySelector("#switchAudioDownloads");
  const audioDownloadTrack = root.querySelector("#switchAudioDownloadTrack");
  const audioDownloadAll = root.querySelector("#switchAudioDownloadAll");
  const audioPlayer = root.querySelector("#switchAudioPlayer");
  const projectNameInput = root.querySelector("#switchProjectName");
  const projectConsoleInput = root.querySelector("#switchProjectConsole");
  const projectGameIdInput = root.querySelector("#switchProjectGameId");
  const projectModNameInput = root.querySelector("#switchProjectModName");
  const projectPresetInput = root.querySelector("#switchProjectPreset");
  const projectModifiedCount = root.querySelector("#switchProjectModifiedCount");
  const projectModifiedFiles = root.querySelector("#switchProjectModifiedFiles");
  const projectChangelog = root.querySelector("#switchProjectChangelog");
  const projectSourceLabel = root.querySelector("#switchProjectSourceLabel");
  const projectLoadInput = root.querySelector("#switchProjectLoad");
  const projectMergeInput = root.querySelector("#switchProjectMerge");
  const projectMergeFolderInput = root.querySelector("#switchProjectMergeFolder");
  const createBpsButton = root.querySelector("#switchCreateBps");
  const createXdeltaButton = root.querySelector("#switchCreateXdelta");
  const patchInput = root.querySelector("#switchPatchInput");
  const applyPatchButton = root.querySelector("#switchApplyPatch");
  const patchInfo = root.querySelector("#switchPatchInfo");
  const validateConsoleSafetyButton = root.querySelector("#switchValidateConsoleSafety");
  const calculateHashesButton = root.querySelector("#switchCalculateHashes");
  const consoleSafetyInfo = root.querySelector("#switchConsoleSafetyInfo");
  const creditsDialog = document.querySelector("#switchCreditsDialog");
  const creditsText = document.querySelector("#switchCreditsText");
  const audioDetails = root.querySelector("#switchAudioDetails");
  const audioReplaceTools = root.querySelector("#switchAudioReplaceTools");
  const audioReplaceInput = root.querySelector("#switchAudioReplaceWav");
  const audioReplaceButton = root.querySelector("#switchAudioReplace");
  const audioReplaceLoop = root.querySelector("#switchAudioReplaceLoop");
  const barsReplaceTools = root.querySelector("#switchBarsReplaceTools");
  const barsAudioSelect = root.querySelector("#switchBarsAudioSelect");
  const barsReplaceInput = root.querySelector("#switchBarsReplaceWav");
  const barsReplaceLoop = root.querySelector("#switchBarsReplaceLoop");
  const archiveAudioDetails = root.querySelector("#switchArchiveAudioDetails");
  const archiveAudioSearch = root.querySelector("#switchArchiveAudioSearch");
  const archiveAudioTable = root.querySelector("#switchArchiveAudioTable");
  const barsReplaceButton = root.querySelector("#switchBarsReplace");
  const messageList = root.querySelector("#switchMessageList");
  const metadataPane = root.querySelector("#switchMetadataPane");
  const tabButtons = [...root.querySelectorAll("[data-switch-tab]")];
  const roots = [];
  const openTabs = [];
  let sourceFolderLabel = "";
  let savedSourceFolderLabel = "";
  const project = createProjectWorkspace({ saveFile: downloadBlob });
  const archiveHistories = new WeakMap();
  let selected = null;
  let contextMenuInvoker = null;
  let contextMenuNode = null;
  let contextReplacePending = false;
  let contextAddPending = false;
  let rawHexSourceNode = null;
  let rawHexSourceBytes = null;
  let previewObjectUrl = "";
  let activePreviewImage = null;
  let imageChannelRenderId = 0;
  let decodedAudioEntries = [];
  let activeTab = "preview";
  let mapbinEditor = null;
  let renameInputNodePath = "";
  let flanEditable = false;
  let flanSelection = { entry: 0, tag: 0, track: 0, keyframe: 0 };
  let fontEditable = false;
  let fontMapSource = [];
  let fontSampleRenderId = 0;

  const updateBntxPngReplacementState = () => {
    const texture = selected?.analysis?.metadata?.textures?.find((item) =>
      String(item.index) === bntxTextureSelect.value);
    replaceBntxPngButton.disabled = bntxTools.hidden ||
      !/^(R8G8B8A8|BC1|BC2|BC3|BC4_UNORM|BC5_UNORM)/.test(texture?.format || "") ||
      !bntxPngReplacementInput.files?.length;
  };

  function refreshBntxSubresourceSelector(analysis = selected?.analysis) {
    const texture = analysis?.metadata?.textures?.find((item) =>
      String(item.index) === bntxTextureSelect.value);
    const subresources = Array.isArray(texture?.subresources) ? texture.subresources : [];
    const previousIndex = bntxSubresourceSelect.value;
    bntxSubresourceSelect.replaceChildren();
    for (const subresource of subresources) {
      const option = document.createElement("option");
      option.value = String(subresource.index);
      option.textContent = subresource.label;
      bntxSubresourceSelect.append(option);
    }
    if ([...bntxSubresourceSelect.options].some((option) => option.value === previousIndex)) {
      bntxSubresourceSelect.value = previousIndex;
    }
    bntxSubresourceSelect.disabled = bntxSubresourceSelect.options.length < 2;
  }

  function refreshBntxMipSelector(analysis = selected?.analysis) {
    const texture = analysis?.metadata?.textures?.find((item) =>
      String(item.index) === bntxTextureSelect.value);
    const subresource = texture?.subresources?.find((item) =>
      String(item.index) === bntxSubresourceSelect.value);
    const mips = Array.isArray(subresource?.mips) ? subresource.mips : [];
    const channelSelectors = texture?.componentSelectors?.every((value) => value === 0)
      ? "default RGBA"
      : texture?.componentSelectors?.join(", ") || "default RGBA";
    const previousLevel = bntxMipSelect.value;
    bntxMipSelect.replaceChildren();
    for (const mip of mips) {
      if (!mip.previewName) continue;
      const option = document.createElement("option");
      option.value = String(mip.level);
      option.textContent = `Mip ${mip.level} · ${mip.width}×${mip.height}`;
      bntxMipSelect.append(option);
    }
    if ([...bntxMipSelect.options].some((option) => option.value === previousLevel)) {
      bntxMipSelect.value = previousLevel;
    }
    bntxMipSelect.disabled = bntxMipSelect.options.length < 2;
    bntxPreviewInfo.textContent = texture && subresource
      ? `${texture.format} · ${subresource.label} · ${texture.width}×${texture.height} · ${texture.mipCount} mip level${texture.mipCount === 1 ? "" : "s"} · channel selectors ${channelSelectors}.`
      : "";
  }

  const setStatus = (message, state = "neutral") => {
    status.textContent = message;
    status.dataset.state = state;
  };

  async function ensureNodeData(node) {
    return readSwitchNodeBytes(node);
  }

  validateConsoleSafetyButton.addEventListener("click", async () => {
    if (!selected) {
      consoleSafetyInfo.dataset.safe = "false";
      consoleSafetyInfo.textContent = "Select a SARC or SZS archive first.";
      return;
    }
    try {
      const result = validateSwitchConsoleSafety(await ensureNodeData(selected), selected.name);
      consoleSafetyInfo.dataset.safe = "true";
      consoleSafetyInfo.textContent = `Supported structural checks passed · ${result.format} · ${result.entryCount} entries · ${result.checks.join(", ")}. This is not a full game-compatibility guarantee.`;
      setStatus(`Checked ${selected.name}: SARC sections, hashes, ordering, data bounds, and supported alignment.`, "success");
    } catch (error) {
      consoleSafetyInfo.dataset.safe = "false";
      consoleSafetyInfo.textContent = `Validation failed: ${error instanceof Error ? error.message : String(error)}`;
      setStatus(consoleSafetyInfo.textContent, "error");
    }
  });

  calculateHashesButton.addEventListener("click", async () => {
    if (!selected) {
      consoleSafetyInfo.dataset.safe = "false";
      consoleSafetyInfo.textContent = "Select a file first.";
      return;
    }
    try {
      const bytes = await ensureNodeData(selected);
      const crc = crc32(bytes).toString(16).padStart(8, "0").toUpperCase();
      const containingArchive = findRebuildableArchive(selected.parent);
      const archivePath = containingArchive
        ? selected.path.slice(containingArchive.path.length + 1)
        : selected.name;
      const pathHash = sarcNameHash(archivePath).toString(16).padStart(8, "0").toUpperCase();
      consoleSafetyInfo.dataset.safe = "";
      consoleSafetyInfo.textContent = `CRC32 ${crc} · SARC 0x65 hash ${pathHash} for ${archivePath} · ${bytes.length} bytes`;
      setStatus(`Calculated local CRC32 and SARC name hash for ${selected.name}.`, "success");
    } catch (error) {
      consoleSafetyInfo.dataset.safe = "false";
      consoleSafetyInfo.textContent = `Hash calculation failed: ${error instanceof Error ? error.message : String(error)}`;
      setStatus(consoleSafetyInfo.textContent, "error");
    }
  });

  function updateZipExportButton() {
    const entries = selected?.analysis?.entries;
    const query = zipContentsFilter.value.trim().toLocaleLowerCase();
    const count = Array.isArray(entries)
      ? entries.filter((entry) => String(entry.path || entry.name || "").toLocaleLowerCase().includes(query)).length
      : 0;
    zipContentsFilter.disabled = !entries?.length;
    downloadEntries.disabled = count === 0;
    deleteFilteredArchiveEntries.disabled = !entries?.length || !query || count === 0;
    deleteFilteredArchiveEntries.textContent = `Delete matching (${count.toLocaleString()})`;
    downloadEntries.title = count
      ? `Export ${count.toLocaleString()} matching archive entr${count === 1 ? "y" : "ies"}`
      : "No archive entries match the current filter.";
  }

  function populateFlanSelect(select, items, label) {
    const previous = select.value;
    select.replaceChildren();
    for (const [index, item] of items.entries()) {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = label(item, index);
      select.append(option);
    }
    if (items.length) {
      const index = Number(previous);
      select.value = Number.isInteger(index) && index >= 0 && index < items.length
        ? String(index)
        : "0";
    }
    select.disabled = !flanEditable || !items.length;
  }

  function updateFlanInspector() {
    let animation;
    try {
      animation = JSON.parse(flanJson.value);
    } catch {
      for (const control of [
        flanPaneSelect, flanTagSelect, flanTrackSelect, flanKeyframeSelect,
        flanFrameSize, flanLoop, flanFrame, flanValue, flanSlope, flanApplyControls,
        flanFrameOffset, flanShiftTrack,
      ]) control.disabled = true;
      drawFlanTrackPlot(null);
      return;
    }
    const entries = Array.isArray(animation.entries) ? animation.entries : [];
    const clampIndex = (index, length) => length
      ? Math.max(0, Math.min(Number.isInteger(index) ? index : 0, length - 1))
      : 0;
    flanSelection.entry = clampIndex(flanSelection.entry, entries.length);
    populateFlanSelect(flanPaneSelect, entries, (entry, index) => `${index + 1}. ${entry.paneName || "(unnamed pane)"}`);
    flanPaneSelect.value = String(flanSelection.entry);
    const tags = Array.isArray(entries[flanSelection.entry]?.tags) ? entries[flanSelection.entry].tags : [];
    flanSelection.tag = clampIndex(flanSelection.tag, tags.length);
    populateFlanSelect(flanTagSelect, tags, (tag, index) => `${index + 1}. ${tag.signature}`);
    flanTagSelect.value = String(flanSelection.tag);
    const tracks = Array.isArray(tags[flanSelection.tag]?.tracks) ? tags[flanSelection.tag].tracks : [];
    flanSelection.track = clampIndex(flanSelection.track, tracks.length);
    populateFlanSelect(flanTrackSelect, tracks, (track, index) => `${index + 1}. ${track.curveType} · ${track.keyframeCount} frames`);
    flanTrackSelect.value = String(flanSelection.track);
    const track = tracks[flanSelection.track];
    const keyframes = Array.isArray(track?.keyframes) ? track.keyframes : [];
    flanSelection.keyframe = clampIndex(flanSelection.keyframe, keyframes.length);
    populateFlanSelect(flanKeyframeSelect, keyframes, (keyframe, index) => `${index + 1}. frame ${keyframe.frame}`);
    flanKeyframeSelect.value = String(flanSelection.keyframe);
    const keyframe = keyframes[flanSelection.keyframe];
    flanFrameSize.value = animation.frameSize ?? "";
    flanLoop.checked = Boolean(animation.loop);
    flanFrame.value = keyframe?.frame ?? "";
    flanValue.value = keyframe?.value ?? "";
    flanSlope.value = keyframe?.slope ?? "";
    const hasKeyframe = Boolean(keyframe && flanEditable);
    flanFrameSize.disabled = !flanEditable;
    flanLoop.disabled = !flanEditable;
    flanFrame.disabled = !hasKeyframe;
    flanValue.disabled = !hasKeyframe;
    flanSlope.disabled = !hasKeyframe || track?.curveType !== "hermite";
    flanApplyControls.disabled = !hasKeyframe;
    const hasCompleteTrack = Boolean(track && !track.keyframesOmittedByLimit &&
      Array.isArray(track.keyframes) && track.keyframes.length > 0 &&
      track.keyframes.length === track.keyframeCount);
    flanFrameOffset.disabled = !flanEditable || !hasCompleteTrack;
    flanShiftTrack.disabled = !flanEditable || !hasCompleteTrack;
    drawFlanTrackPlot(track, animation.frameSize, flanSelection.keyframe);
  }

  function drawFlanTrackPlot(track, frameSize = 0, selectedKeyframe = -1) {
    const canvas = flanPlotCanvas;
    const context = canvas.getContext("2d");
    if (!context) {
      flanPlotInfo.textContent = "Canvas rendering is unavailable in this browser.";
      return;
    }
    const { width, height } = canvas;
    context.clearRect(0, 0, width, height);
    context.fillStyle = "#10141e";
    context.fillRect(0, 0, width, height);
    let plot;
    try {
      plot = getBflanTrackPlot(track, frameSize);
    } catch (error) {
      flanPlotInfo.textContent = error instanceof Error ? error.message : String(error);
      return;
    }
    const margin = { left: 52, right: 18, top: 18, bottom: 32 };
    const graphWidth = width - margin.left - margin.right;
    const graphHeight = height - margin.top - margin.bottom;
    const x = (frame) => margin.left + ((frame - plot.frameStart) / (plot.frameEnd - plot.frameStart)) * graphWidth;
    const y = (value) => margin.top + (1 - (value - plot.valueMin) / (plot.valueMax - plot.valueMin)) * graphHeight;

    context.strokeStyle = "#263044";
    context.fillStyle = "#8f9bb0";
    context.font = "12px ui-monospace, monospace";
    context.lineWidth = 1;
    for (let step = 0; step <= 4; step += 1) {
      const gridX = margin.left + graphWidth * step / 4;
      const gridY = margin.top + graphHeight * step / 4;
      context.beginPath();
      context.moveTo(gridX, margin.top);
      context.lineTo(gridX, margin.top + graphHeight);
      context.moveTo(margin.left, gridY);
      context.lineTo(margin.left + graphWidth, gridY);
      context.stroke();
      context.fillText(String(Math.round(plot.frameStart + (plot.frameEnd - plot.frameStart) * step / 4)), gridX - 6, height - 10);
      const value = plot.valueMax - (plot.valueMax - plot.valueMin) * step / 4;
      context.fillText(Number(value.toPrecision(4)).toString(), 5, gridY + 4);
    }
    context.strokeStyle = "#8ee0bd";
    context.lineWidth = 2;
    context.beginPath();
    plot.points.forEach((point, index) => {
      const px = x(point.frame);
      const py = y(point.value);
      if (index === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    });
    context.stroke();
    plot.points.forEach((point, index) => {
      context.beginPath();
      context.arc(x(point.frame), y(point.value), index === selectedKeyframe ? 6 : 4, 0, Math.PI * 2);
      context.fillStyle = index === selectedKeyframe ? "#ffd166" : "#8ee0bd";
      context.fill();
    });
    flanPlotInfo.textContent = `${plot.curveType} track · ${plot.points.length} stored keyframes. Connecting lines are visual guides, not a runtime simulation of game interpolation.`;
  }

  function snapshotArchive(rootArchive) {
    return rootArchive.analysis.entries.map((entry) => ({
      ...entry,
      data: entry.data,
      size: entry.data?.length ?? entry.size,
    }));
  }

  function sameArchiveState(left, right) {
    return left.length === right.length && left.every((entry, index) =>
      String(entry.path || entry.name || "") === String(right[index].path || right[index].name || "") &&
      entry.data === right[index].data);
  }

  function ensureArchiveHistory(node) {
    const rootArchive = findTopRebuildableArchive(node);
    if (!rootArchive) return null;
    let history = archiveHistories.get(rootArchive);
    if (!history) {
      history = createSwitchArchiveHistory(30);
      history.reset(snapshotArchive(rootArchive));
      archiveHistories.set(rootArchive, history);
    }
    return { rootArchive, history };
  }

  function updateArchiveHistoryButtons() {
    const current = ensureArchiveHistory(selected);
    archiveUndoButton.hidden = !current;
    archiveRedoButton.hidden = !current;
    archiveUndoButton.disabled = !current?.history.canUndo;
    archiveRedoButton.disabled = !current?.history.canRedo;
  }

  function recordArchiveHistory(node) {
    const current = ensureArchiveHistory(node);
    if (!current) return;
    const snapshot = snapshotArchive(current.rootArchive);
    const history = current.history;
    const previous = history.move(0);
    if (previous && sameArchiveState(previous, snapshot)) return;
    history.push(snapshot);
    updateArchiveHistoryButtons();
  }

  function restoreArchiveHistory(direction) {
    const current = ensureArchiveHistory(selected);
    if (!current) return;
    const snapshot = current.history.move(direction);
    if (!snapshot) return;
    current.rootArchive.analysis.entries = snapshot.map((entry) => ({ ...entry, data: entry.data }));
    syncArchiveNode(current.rootArchive);
    selected = current.rootArchive;
    renderTree();
    renderDetails();
    updateArchiveHistoryButtons();
    setStatus(direction < 0
      ? "Archive edit undone. Use Redo archive edit to restore it."
      : "Archive edit redone.", "success");
  }

  function updateMapbinFields(node, selectedNodes = node ? [node] : []) {
    if (!node) {
      mapbinX.value = "";
      mapbinY.value = "";
      mapbinZ.value = "";
      mapbinX.disabled = mapbinY.disabled = mapbinZ.disabled = true;
      mapbinApplyButton.disabled = true;
      mapbinDuplicateButton.disabled = true;
      mapbinDeleteButton.disabled = true;
      root.querySelector("#switchMapbinSelectionInfo").textContent = "Click a marker to select it; Shift/Ctrl-click to select several.";
      return;
    }
    mapbinNodeSelect.value = node.key;
    mapbinX.value = String(node.point.x);
    mapbinY.value = String(node.point.y);
    mapbinZ.value = String(node.point.z);
    const groupSelected = selectedNodes.length > 1;
    mapbinX.disabled = mapbinY.disabled = mapbinZ.disabled = groupSelected;
    mapbinApplyButton.disabled = groupSelected;
    const selectedKeys = selectedNodes.map(({ key }) => key);
    mapbinDuplicateButton.disabled = !selectedKeys.length ||
      (selectedKeys.length > 1 && selectedKeys.some((key) => key.includes("/point ")));
    mapbinDeleteButton.disabled = !selectedKeys.length;
    mapbinDuplicateButton.textContent = groupSelected
      ? `Duplicate selected (${selectedKeys.length})`
      : "Duplicate selected";
    mapbinDeleteButton.textContent = groupSelected
      ? `Delete selected (${selectedKeys.length})`
      : "Delete selected";
    root.querySelector("#switchMapbinSelectionInfo").textContent = groupSelected
      ? `${selectedNodes.length} nodes selected. Drag any selected marker to move the group, or duplicate/delete the group below.`
      : `${node.kind} · ${node.name}${node.key.includes("/point ") ? ` · ${node.key.split("/").at(-1)}` : ""}`;
  }

  function renderMapbinTools(analysis) {
    const data = analysis?.format === "MAPBIN scene data" ? analysis.mapbin : null;
    mapbinTools.hidden = !data;
    mapbinDownloadButton.disabled = !data;
    if (!data) return;

    if (!mapbinEditor) {
      mapbinEditor = new MapbinVisualEditor(mapbinCanvas, {
        onSelect: updateMapbinFields,
        onChange: (editedData, _editedNode, selectedNodes) => {
          if (selected?.analysis?.mapbin === editedData) {
            selected.analysis.json = asJson(editedData);
          }
          const movedCount = selectedNodes?.length || 1;
          mapbinInfo.textContent = `${movedCount} positioned node${movedCount === 1 ? "" : "s"} moved. Download the edited copy to keep the changes.`;
          setStatus(`MAPBIN updated ${movedCount} selected node${movedCount === 1 ? "" : "s"}.`, "success");
        },
      });
    }
    if (mapbinEditor.data !== data) mapbinEditor.setData(data);

    const nodes = mapbinEditor.nodes;
    mapbinNodeSelect.replaceChildren();
    for (const node of nodes) {
      const option = document.createElement("option");
      option.value = node.key;
      option.textContent = node.label;
      mapbinNodeSelect.append(option);
    }
    updateMapbinFields(mapbinEditor.getSelected());
    if (!nodes.length) mapbinInfo.textContent = "This MAPBIN has no positioned nodes to move.";
    else mapbinInfo.textContent = `${nodes.length.toLocaleString()} positioned nodes. Shift/Ctrl-click markers to move, duplicate, or delete a group together.`;
  }

  function renderFamilyTools(analysis) {
    const format = analysis?.format || "";
    const editor = analysis?.familyEditor;
    const isPck = format === "PCK Wwise audio archive";
    const isTextureReplacement = editor?.kind === "ctxb" || editor?.kind === "tex3ds";
    const isGcAudio = format.endsWith("GameCube/Wii audio");
    const isBclim = format.startsWith("BCLIM 3DS texture");
    const isBarsList = format === "BARSLIST audio index";
    const isTexturePreview = [
      "XTX Tegra texture container", "NUTEXB Tegra texture", "CTPK texture package",
      "TXTG texture resource", "TGA image", "3DS TEX texture",
    ].includes(format);
    const supportedFamily = Boolean(editor || isPck || isGcAudio || isBclim || isBarsList || isTexturePreview);
    familyTools.hidden = !supportedFamily;
    familySaveRow.hidden = !editor || editor.editable === false || editor.kind === "read-only";
    familyJson.hidden = familySaveRow.hidden;
    familyJsonLabel.hidden = familySaveRow.hidden;
    familyImageReplace.hidden = !isTextureReplacement;
    familyPckReplace.hidden = !isPck;
    if (!supportedFamily) return;

    familyTitle.textContent = editor?.label || format;
    familyNote.textContent = editor?.note || analysis?.metadata?.note ||
      analysis?.metadata?.capabilities || "Use only the operations listed for this format. The source file stays unchanged.";
    if (editor && !familySaveRow.hidden) {
      familyJsonLabel.textContent = editor.kind === "nkn" ? "CSV text" : "Editable data (JSON)";
      familyJson.value = editor.kind === "nkn" ? editor.value : asJson(editor.value);
      familyJson.setAttribute("aria-label", `${editor.label} data`);
      familySaveButton.textContent = editor.kind === "nkn" ? "Rebuild and download NKN" : `Rebuild and download ${format.split(" ")[0]}`;
    } else {
      familyJson.value = "";
    }
    familyReplacePngButton.disabled = !isTextureReplacement || !familyPngInput.files?.length;
    if (isTextureReplacement) {
      const textures = editor.kind === "ctxb"
        ? (analysis.ctxb?.metadata?.textures || [])
        : [analysis.tex3ds || analysis.metadata];
      const previous = familyTextureSelect.value;
      familyTextureSelect.replaceChildren(...textures.map((texture) => new Option(
        `${texture.name || `Texture ${texture.index + 1}`} · ${texture.width}×${texture.height} · ${texture.format || "PICA"}`,
        String(texture.index ?? 0),
      )));
      if (textures.some((texture) => String(texture.index ?? 0) === previous)) familyTextureSelect.value = previous;
      familyTextureSelect.hidden = textures.length < 2;
    }
    if (isPck) {
      familyPckSoundSelect.replaceChildren();
      for (const sound of analysis.pck.sounds) {
        const option = new Option(`${sound.index}: ${sound.name}`, String(sound.index));
        familyPckSoundSelect.append(option);
      }
      familyReplaceWemButton.disabled = analysis.pck.metadata.version !== 1 ||
        !analysis.pck.metadata.rebuildSafe || !analysis.pck.sounds.length || !familyWemInput.files?.length;
    }
  }

  function renderArchiveEditTools() {
    const selectedArchive = isRebuildableArchive(selected);
    const parentArchive = selected?.parent ? findRebuildableArchive(selected.parent) : null;
    const editArchive = selectedArchive ? selected : parentArchive;
    archiveEditTools.hidden = !selectedArchive && !parentArchive;
    rebuildArchiveButton.hidden = !selectedArchive;
    rebuildArchiveButton.disabled = !selectedArchive;
    archiveReplacementInput.closest("label").hidden = !parentArchive;
    replaceArchiveEntryButton.hidden = !parentArchive;
    replaceArchiveEntryButton.disabled = !parentArchive || !archiveReplacementInput.files?.length;
    archiveRenamePath.closest("label").hidden = !parentArchive;
    renameArchiveEntryButton.hidden = !parentArchive;
    applyResourceToParent.closest("label").hidden = !parentArchive;
    archiveAddPath.closest("label").hidden = !editArchive;
    archiveAddFiles.closest("label").hidden = !editArchive;
    archiveAddFolder.closest("label").hidden = !editArchive;
    archiveReplaceExisting.closest("label").hidden = !editArchive;
    addArchiveEntryButton.hidden = !editArchive;
    addArchiveEntryButton.disabled = !editArchive ||
      !(archiveAddFiles.files?.length || archiveAddFolder.files?.length);
    addArchiveEntryButton.textContent = archiveReplaceExisting.checked ? "Replace matching files" : "Add files";
    nestedArchivePathFilter.closest("label").hidden = !editArchive;
    const nestedFilter = nestedArchivePathFilter.value.trim();
    const matchingNestedEntries = editArchive && nestedFilter
      ? editArchive.analysis.entries.filter((entry) =>
        String(entry?.path || entry?.name || "").toLocaleLowerCase().includes(nestedFilter.toLocaleLowerCase()))
      : [];
    deleteMatchingArchiveEntriesButton.hidden = !editArchive;
    deleteMatchingArchiveEntriesButton.disabled = !editArchive || !nestedFilter || !matchingNestedEntries.length;
    deleteMatchingArchiveEntriesButton.textContent = `Delete matching files (${matchingNestedEntries.length.toLocaleString()})`;
    renameNestedSourcePrefix.closest("label").hidden = !editArchive;
    renameNestedDestinationPrefix.closest("label").hidden = !editArchive;
    renameMatchingArchiveEntriesButton.hidden = !editArchive;
    renameMatchingArchiveEntriesButton.disabled = !editArchive || !nestedFilter || !matchingNestedEntries.length;
    renameMatchingArchiveEntriesButton.textContent = `Rename matching files (${matchingNestedEntries.length.toLocaleString()})`;
    deleteArchiveEntryButton.hidden = !parentArchive;
    deleteArchiveEntryButton.disabled = !parentArchive;
    if (selectedArchive) {
      renameInputNodePath = "";
      archiveRenamePath.value = "";
      applyResourceToParent.checked = false;
      archiveEditInfo.textContent = `${selected.analysis.format} · ${selected.analysis.entries.length.toLocaleString()} entries. Rebuild downloads a new file and leaves the source unchanged.`;
    } else if (parentArchive) {
      const relativePath = selected.path.slice(parentArchive.path.length + 1);
      if (renameInputNodePath !== selected.path) {
        archiveRenamePath.value = relativePath;
        renameInputNodePath = selected.path;
      }
      const entryExists = parentArchive.analysis.entries
        .some((entry) => (entry.path || entry.name) === relativePath);
      renameArchiveEntryButton.disabled = !entryExists || !archiveRenamePath.value.trim();
      archiveEditInfo.textContent = `Selected ${relativePath} inside ${parentArchive.name}. Replacement updates only this browser's copy.`;
    } else {
      renameInputNodePath = "";
      archiveRenamePath.value = "";
      applyResourceToParent.checked = false;
      archiveEditInfo.textContent = "The source archive is never changed. Rebuilt files download to your device.";
    }
    updateArchiveHistoryButtons();
  }

  function syncArchiveNode(archive) {
    for (let current = archive; current; current = current.parent) current.isDirty = true;
    const existing = new Map(
      archive.children.map((child) => [child.path.slice(archive.path.length + 1), child]),
    );
    const available = Math.max(0, MAX_NODES - (flattenNodes(roots).length - archive.children.length));
    const entries = archive.analysis.entries;
    archive.children = entries.slice(0, available).map((entry) => {
      const relativePath = String(entry.path || entry.name || "");
      const path = `${archive.path}/${relativePath}`;
      const old = existing.get(relativePath);
      if (old) {
        if (old.data !== entry.data) {
          old.data = entry.data;
          old.analysis = null;
          old.children = [];
        }
        return old;
      }
      return makeNode(entry.data, relativePath.split("/").at(-1), path, archive);
    });
    const totalBytes = entries.reduce((total, entry) => total + entry.data.length, 0);
    archive.analysis.metadata = {
      ...archive.analysis.metadata,
      entryCount: entries.length,
      expandedBytes: totalBytes,
      expandedSize: formatSwitchBytes(totalBytes),
    };
    if (entries.length > archive.children.length) {
      setStatus(`Archive has ${entries.length.toLocaleString()} files; showing ${archive.children.length.toLocaleString()} in the file tree.`, "neutral");
    }
  }

  function replaceArchiveEntryData(archive, relativePath, bytes) {
    replaceSwitchArchiveEntryData(archive.analysis, relativePath, bytes);
    syncArchiveNode(archive);
  }

  function propagateArchiveToTop(archive) {
    let changedArchive = archive;
    while (changedArchive?.parent) {
      const outerArchive = findRebuildableArchive(changedArchive.parent);
      if (!outerArchive) break;
      const nestedPath = changedArchive.path.slice(outerArchive.path.length + 1);
      propagateSwitchArchiveModelToParent(changedArchive, outerArchive, nestedPath);
      syncArchiveNode(outerArchive);
      changedArchive = outerArchive;
    }
  }

  function updateProjectPanel() {
    if (!projectModifiedCount) return;
    project.configure({
      projectName: projectNameInput.value,
      console: projectConsoleInput.value,
      gameId: projectGameIdInput.value,
      modName: projectModNameInput.value,
      exportPreset: projectPresetInput.value,
      sourceLabel: savedSourceFolderLabel,
    });
    projectSourceLabel.textContent = sourceFolderLabel
      ? `Mounted source folder: ${sourceFolderLabel} · nested paths are preserved; source files stay unchanged.`
      : savedSourceFolderLabel
        ? `Saved source folder: ${savedSourceFolderLabel} · reopen it to browse the original files.`
        : "No source folder mounted. Open a folder to browse its nested paths without changing its files.";
    const entries = [...project.state.modified.values()];
    projectModifiedCount.textContent = `${entries.length} modified`;
    projectModifiedFiles.replaceChildren();
    if (!entries.length) projectModifiedFiles.textContent = "Edited files appear here after you rebuild or download a changed resource.";
    for (const entry of entries) {
      const row = document.createElement("div");
      const label = document.createElement("span");
      label.textContent = `${entry.path} · ${formatSwitchBytes(entry.bytes.length)}`;
      const revert = document.createElement("button");
      revert.type = "button";
      revert.className = "secondary-action";
      revert.textContent = "Revert";
      revert.addEventListener("click", () => revertProjectFile(entry.path));
      const download = document.createElement("button");
      download.type = "button";
      download.className = "secondary-action";
      download.textContent = "Download";
      download.addEventListener("click", () => downloadBlob(entry.path.split("/").at(-1) || "modified.bin", entry.bytes));
      row.append(label, download, revert);
      projectModifiedFiles.append(row);
    }
    projectChangelog.textContent = project.formatChangelog();
    updatePatchControls();
  }

  function updatePatchControls() {
    const edited = selected && project.state.modified.get(selected.path);
    const originalAvailable = selected?.originalData instanceof Uint8Array;
    createBpsButton.disabled = !selected || !edited || !originalAvailable;
    createXdeltaButton.disabled = !selected || !edited || !originalAvailable;
    applyPatchButton.disabled = !selected || !originalAvailable || !patchInput.files?.length;
    patchInfo.textContent = edited
      ? originalAvailable
        ? `Patch source: ${selected.path} · ${formatSwitchBytes(selected.originalData.length)} original → ${formatSwitchBytes(edited.bytes.length)} edited.`
        : `Patch source: ${selected.path} · original bytes are unavailable.`
      : "Create a patch after saving an edited copy in Projects, or apply a patch to the selected original file.";
  }

  function revertProjectFile(path) {
    if (!project.revert(path)) return;
    const node = flattenNodes(roots).find((candidate) => candidate.path === path);
    if (node) {
      node.data = node.originalData;
      node.byteSize = node.originalData?.byteLength ?? node.byteSize;
      node.analysis = null;
      node.children = [];
      for (let current = node; current; current = current.parent) {
        current.isDirty = project.state.modified.has(current.path);
      }
    }
    updateProjectPanel();
    renderTree();
    if (node && selected === node) void selectNode(node);
  }

  function recordProjectFile(target, bytes, action = "Edited resource") {
    const rootNode = target;
    for (let current = target; current; current = current.parent) current.isDirty = true;
    if (target) {
      if (!(target.originalData instanceof Uint8Array) && target.data instanceof Uint8Array) {
        target.originalData = target.data;
      }
      target.data = bytes;
      target.byteSize = bytes.byteLength;
    }
    project.record(rootNode?.path || target?.name || "file.bin", bytes, action,
      target?.parent ? `Changed ${target.name} inside ${target.parent.name}.` : `Updated ${target?.name || "file"}.`,
      { originalSize: target?.originalData?.length ?? null, originalBytes: target?.originalData ?? null });
    updateProjectPanel();
  }

  async function downloadEditedResource(name, bytes, mime = "application/octet-stream") {
    const target = selected;
    let updatedParent = false;
    const parentArchive = applyResourceToParent.checked && target?.parent
      ? findRebuildableArchive(target.parent)
      : null;
    if (applyResourceToParent.checked && (!parentArchive || !target)) {
      throw new Error("Select a file inside a rebuildable archive to apply edits to its parent.");
    }
    downloadBlob(name, bytes, mime);
    if (parentArchive) {
      const relativePath = target.path.slice(parentArchive.path.length + 1);
      replaceArchiveEntryData(parentArchive, relativePath, bytes);
      target.data = bytes;
      target.byteSize = bytes.byteLength;
      target.analysis = null;
      target.children = [];
      propagateArchiveToTop(parentArchive);
      recordArchiveHistory(parentArchive);
      const topArchive = findTopRebuildableArchive(parentArchive) || parentArchive;
      const rebuilt = rebuildSwitchArchive(topArchive.analysis);
      recordProjectFile(topArchive, rebuilt.bytes, "Rebuilt parent archive");
      renderTree();
      updatedParent = true;
    } else if (target && !target.parent) {
      recordProjectFile(target, bytes, "Rebuilt / replaced");
    }
    if (updatedParent) await selectNode(target);
    return updatedParent;
  }

  function renderKclTools(analysis) {
    const parsed = analysis?.format === "KCL collision" ? analysis.kcl : null;
    kclTools.hidden = !parsed;
    if (!parsed) return;
    if (kclShown === parsed) return;
    kclShown = parsed;
    kclFlagMap.value = "{}";
    const model = kclToViewerModel(parsed);
    kclFlagList.replaceChildren();
    model.shapes.forEach((shape, index) => {
      const label = document.createElement("label");
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = true;
      toggle.addEventListener("change", () => kclViewer?.setShapeVisible(index, toggle.checked));
      const swatch = document.createElement("span");
      swatch.className = "switch-model-swatch";
      swatch.style.background = `rgb(${shapeColor(index).map((value) => Math.round(value * 255)).join(",")})`;
      label.append(toggle, swatch, document.createTextNode(` ${shape.name} (${shape.triangleCount})`));
      kclFlagList.append(label);
    });
    const prisms = parsed.models.reduce((sum, item) => sum + item.prisms.length, 0);
    kclInfo.textContent = `${parsed.header.byteOrder} · ${parsed.models.length} models · ${prisms} prisms · ${model.shapes.length} collision flag values. Drag to orbit, scroll to zoom.`
      + " Parser/writer compatibility is synthetic-fixture verified only."
      + (parsed.warnings.length ? ` Warnings: ${parsed.warnings.join(" ")}` : "");
    try {
      kclViewer ||= new BfresModelViewer(kclCanvas);
      kclViewer.setWireframe(kclWireframe.checked);
      kclViewer.setShowTextures(false);
      kclViewer.setModel(model);
    } catch (error) {
      kclInfo.textContent += ` 3D preview unavailable: ${error instanceof Error ? error.message : String(error)}.`;
    }
  }

  kclWireframe.addEventListener("change", () => kclViewer?.setWireframe(kclWireframe.checked));
  kclExportObj.addEventListener("click", () => {
    const parsed = selected?.analysis?.kcl;
    if (!parsed) return;
    downloadBlob(`${selected.name.replace(/\.kcl$/i, "")}.obj`, textEncoder.encode(kclToObj(parsed)), "text/plain");
  });
  kclApplyFlags.addEventListener("click", async () => {
    const parsed = selected?.analysis?.kcl;
    if (!parsed) return;
    try {
      const raw = JSON.parse(kclFlagMap.value || "{}");
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Use an object such as {\"0x0010\": \"0x0020\"}.");
      const toNumber = (value) => {
        const number = typeof value === "number" ? value : Number(String(value).trim());
        if (!Number.isInteger(number) || number < 0 || number > 0xffff) throw new Error(`${value} is not a 16-bit collision flag.`);
        return number;
      };
      const mapping = Object.fromEntries(Object.entries(raw).map(([from, to]) => [toNumber(from), toNumber(to)]));
      const { bytes, changed } = remapKclFlags(selected.data, parsed, mapping);
      if (!changed) throw new Error("No prism uses the listed source flags.");
      const applied = await downloadEditedResource(`${selected.name.replace(/\.kcl$/i, "")}.edited.kcl`, bytes);
      setStatus(`Changed the flags of ${changed} prisms.${applied ? " Applied to the parent archive copy." : " The original file was left unchanged."}`, "success");
    } catch (error) {
      setStatus(`KCL flag edit refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  kclReplace.addEventListener("click", async () => {
    const parsed = selected?.analysis?.kcl;
    const file = kclObjFile.files?.[0];
    if (!parsed || !file) { setStatus("Choose an OBJ file to rebuild the collision from.", "error"); return; }
    try {
      const triangles = objToKclTriangles(await file.text());
      const result = writeKcl(triangles, { template: parsed });
      const applied = await downloadEditedResource(`${selected.name.replace(/\.kcl$/i, "")}.rebuilt.kcl`, result.bytes);
      setStatus(`Rebuilt KCL with ${result.triangleCount} prisms in ${result.modelCount} model(s), keeping the source byte order, prism thickness and sphere radius.`
        + (result.droppedDegenerate ? ` Skipped ${result.droppedDegenerate} zero-area faces.` : "")
        + (applied ? " Applied to the parent archive copy." : ""), "success");
    } catch (error) {
      setStatus(`KCL rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  function renderBcsvTools(analysis) {
    const parsed = analysis?.format === "BCSV table" ? analysis.bcsv : null;
    bcsvTools.hidden = !parsed;
    if (!parsed) return;
    if (bcsvJson.dataset.sourceNode !== selected?.id) {
      bcsvJson.value = asJson(parsed.rows);
      bcsvJson.dataset.sourceNode = selected?.id || "";
    }
    const guessed = parsed.columns.filter((column) => column.guessed).length;
    bcsvInfo.textContent = `${parsed.rowCount} rows · ${parsed.columns.length} columns · ${parsed.rowSize} bytes per row`
      + (guessed ? ` · ${guessed} unnamed columns typed by width` : "");
  }

  bcsvDownloadButton.addEventListener("click", async () => {
    const parsed = selected?.analysis?.bcsv;
    if (!parsed) return;
    try {
      const rebuilt = writeBcsv(selected.data, parsed, JSON.parse(bcsvJson.value));
      const applied = await downloadEditedResource(`${selected.name.replace(/\.bcsv$/i, "")}.edited.bcsv`, rebuilt);
      setStatus(applied ? "Rebuilt BCSV downloaded and applied to the parent archive copy." : "Rebuilt BCSV downloaded. The original file was left unchanged.", "success");
    } catch (error) {
      setStatus(`BCSV rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  bcsvCsvButton.addEventListener("click", () => {
    const parsed = selected?.analysis?.bcsv;
    if (!parsed) return;
    downloadBlob(`${selected.name.replace(/\.bcsv$/i, "")}.csv`, textEncoder.encode(bcsvToCsv(parsed)), "text/csv");
  });

  function renderPtclTools(analysis) {
    const parsed = analysis?.format === "PTCL effect" ? analysis.ptcl : null;
    ptclTools.hidden = !parsed;
    if (!parsed) return;
    if (ptclJson.dataset.sourceNode !== selected?.id) {
      ptclJson.value = asJson(ptclColorsToJson(parsed));
      ptclJson.dataset.sourceNode = selected?.id || "";
      ptclEmitterSelect.replaceChildren();
      ptclColorsToJson(parsed).forEach((record, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        option.textContent = `${record.set || "(unnamed set)"} / ${record.emitter || `(emitter ${record.emitterIndex})`}`;
        ptclEmitterSelect.append(option);
      });
      ptclEmitterSelect.value = ptclEmitterSelect.options.length ? "0" : "";
      ptclTextureSelect.replaceChildren();
      for (const texture of parsed.textures) {
        const option = document.createElement("option");
        option.value = String(texture.index);
        option.textContent = `${texture.name} · ${texture.width}×${texture.height} · ${PTCL_GX2_FORMATS[texture.surfaceFormat]?.[1] || texture.surfaceFormat} · ${texture.users[0] || ""}`;
        ptclTextureSelect.append(option);
      }
    }
    ptclInfo.textContent = `${parsed.emitterSets.length} emitter sets · ${parsed.textures.length} textures. Color tables are linear floats; alpha is the 4th value. Other simulation parameters are not decoded or editable.`;
    drawPtclColorPreview();
  }

  function drawPtclColorPreview() {
    const context = ptclPreviewCanvas.getContext("2d");
    const width = ptclPreviewCanvas.width;
    const height = ptclPreviewCanvas.height;
    if (!context) {
      ptclPreviewInfo.textContent = "Preview unavailable: this browser cannot draw to canvas.";
      return;
    }
    context.clearRect(0, 0, width, height);
    context.fillStyle = "#141821";
    context.fillRect(0, 0, width, height);
    try {
      const records = JSON.parse(ptclJson.value || "[]");
      const preview = ptclColorPreview(records, Number(ptclEmitterSelect.value || 0));
      if (!preview) {
        ptclPreviewInfo.textContent = "No editable emitter color tables are available.";
        return;
      }
      const labels = [
        { title: "Color table 0", colors: preview.color0, y: 43 },
        { title: "Color table 1", colors: preview.color1, y: 112 },
      ];
      context.font = "12px system-ui, sans-serif";
      context.textBaseline = "middle";
      for (const row of labels) {
        context.fillStyle = "#aeb7c8";
        context.fillText(row.title, 12, row.y);
        row.colors.forEach(([red, green, blue, alpha], index) => {
          const x = 150 + index * 75;
          for (let tileY = -16; tileY <= 16; tileY += 8) for (let tileX = -16; tileX <= 16; tileX += 8) {
            context.fillStyle = ((tileX + tileY) / 8) % 2 ? "#282e3a" : "#1d222d";
            context.fillRect(x + tileX, row.y - 16 + tileY + 16, 8, 8);
          }
          context.beginPath();
          context.arc(x, row.y, 15, 0, Math.PI * 2);
          context.fillStyle = `rgba(${Math.round(red * 255)}, ${Math.round(green * 255)}, ${Math.round(blue * 255)}, ${alpha})`;
          context.fill();
          context.strokeStyle = "#dce5f455";
          context.stroke();
          context.fillStyle = "#8993a6";
          context.textAlign = "center";
          context.fillText(String(index), x, row.y + 25);
        });
      }
      context.textAlign = "left";
      ptclPreviewInfo.textContent = `${preview.set || "(unnamed set)"} / ${preview.emitter || "(unnamed emitter)"} · two 8-key color tables. This is a color preview, not a particle simulation.`;
    } catch (error) {
      ptclPreviewInfo.textContent = `Preview unavailable: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  ptclJson.addEventListener("input", drawPtclColorPreview);
  ptclEmitterSelect.addEventListener("change", drawPtclColorPreview);

  async function applyPtclEdit(rebuilt, message) {
    const applied = await downloadEditedResource(`${selected.name.replace(/\.ptcl$/i, "")}.edited.ptcl`, rebuilt);
    setStatus(applied ? `${message} Applied to the parent archive copy.` : `${message} The original file was left unchanged.`, "success");
  }

  ptclDownloadButton.addEventListener("click", async () => {
    const parsed = selected?.analysis?.ptcl;
    if (!parsed) return;
    try {
      const rebuilt = applyPtclColorJson(selected.data, parsed, JSON.parse(ptclJson.value));
      await applyPtclEdit(rebuilt, "Rebuilt PTCL downloaded.");
    } catch (error) {
      setStatus(`PTCL rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  ptclTextureReplace.addEventListener("click", async () => {
    const parsed = selected?.analysis?.ptcl;
    const file = ptclTextureFile.files?.[0];
    if (!parsed || !file) { setStatus("Choose a PTCL texture and a GTX file first.", "error"); return; }
    try {
      const colored = applyPtclColorJson(selected.data, parsed, JSON.parse(ptclJson.value));
      const rebuilt = replacePtclTexture(colored, parsed, Number(ptclTextureSelect.value), new Uint8Array(await file.arrayBuffer()));
      await applyPtclEdit(rebuilt, `Replaced ${parsed.textures[Number(ptclTextureSelect.value)].name}.`);
    } catch (error) {
      setStatus(`PTCL texture replacement refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  function renderByamlTools(analysis) {
    const parsed = analysis?.format === "BYAML / BYML structured data" ? analysis.byaml : null;
    byamlTools.hidden = !parsed;
    byamlDownloadButton.disabled = !parsed || parsed.unsupportedTypes.length > 0;
    if (!parsed) return;
    if (byamlJson.dataset.sourceNode !== selected?.id) {
      byamlJson.value = asJson(parsed.root);
      byamlJson.dataset.sourceNode = selected?.id || "";
    }
    byamlInfo.textContent = parsed.unsupportedTypes.length
        ? `Read/export works, but rebuilding is disabled because the source contains unsupported typed values (${parsed.unsupportedTypes.join(", ")}).`
        : `Version ${parsed.version} · ${parsed.byteOrder}. Supports strings, booleans, null, signed 32-bit integers, floats, unsigned 32-bit values, 64-bit integers/doubles, arrays, dictionaries, and ${parsed.pathCount} preserved path entries. Keep typed scalars as {"$byamlType":"ulong","value":"18446744073709551615"}; large 64-bit integers use decimal strings.`;
  }

  function renderAampTools(analysis) {
    const parsed = analysis?.format === "AAMP parameter archive" ? analysis.aamp : null;
    aampTools.hidden = !parsed;
    const unknownTypes = parsed?.metadata.version === 2 ? findUnknownAampTypes(parsed.root) : [];
    const versionSupported = parsed && [1, 2].includes(parsed.metadata.version);
    aampDownloadButton.disabled = !versionSupported || unknownTypes.length > 0;
    if (!parsed) {
      renderAampParameterControls(analysis);
      return;
    }
    if (aampJson.dataset.sourceNode !== selected?.id) {
      aampJson.value = asJson(parsed.root);
      aampJson.dataset.sourceNode = selected?.id || "";
      aampSearch.value = "";
    }
    aampInfo.textContent = unknownTypes.length
      ? `AAMP v2 · ${parsed.metadata.byteOrder}. Rebuilding is disabled because unknown types (${unknownTypes.join(", ")}) cannot be preserved safely.`
      : versionSupported
        ? `AAMP v${parsed.metadata.version} · ${parsed.metadata.byteOrder}. Edit the parameter tree and download a rebuilt v${parsed.metadata.version} copy.`
        : `AAMP v${parsed.metadata.version} can be previewed and exported as JSON; binary rebuilding is unavailable for this version.`;
    renderAampParameterControls(analysis);
  }

  function renderAampParameterControls(analysis) {
    aampParameterList.replaceChildren();
    const parsed = analysis?.format === "AAMP parameter archive" ? analysis.aamp : null;
    aampSearch.disabled = !parsed;
    if (!parsed) {
      aampTreeInfo.textContent = "";
      return;
    }
    let rootData;
    let parameters;
    try {
      rootData = JSON.parse(aampJson.value);
      parameters = listAampParameters(rootData, aampSearch.value);
      analysis.json = asJson({ metadata: parsed.metadata, root: rootData });
    } catch (error) {
      aampTreeInfo.textContent = `Parameter tree unavailable: ${error.message || String(error)}.`;
      return;
    }
    const limit = 500;
    const visible = parameters.slice(0, limit);
    aampTreeInfo.textContent = `${parameters.length.toLocaleString()} matching parameters${parameters.length > limit ? ` · showing the first ${limit}; narrow the search to find more` : ""}. Edit a value to update the rebuild JSON below.`;
    if (!parameters.length) {
      const empty = document.createElement("small");
      empty.textContent = aampSearch.value.trim() ? "No parameters match this search." : "This archive contains no editable parameters.";
      aampParameterList.append(empty);
      return;
    }
    const applyValue = (record, value) => {
      try {
        setAampParameterValue(rootData, record.path, value);
        aampJson.value = asJson(rootData);
        analysis.json = asJson({ metadata: parsed.metadata, root: rootData });
        setStatus(`Updated ${record.type} ${record.hash}. Rebuild AAMP to keep this change.`, "success");
        renderAampParameterControls(analysis);
      } catch (error) {
        setStatus(`AAMP parameter update refused: ${error.message || String(error)}`, "error");
        renderAampParameterControls(analysis);
      }
    };
    for (const record of visible) {
      const card = document.createElement("article");
      card.className = "switch-aamp-parameter";
      const header = document.createElement("header");
      const hash = document.createElement("span");
      hash.textContent = record.hash;
      const type = document.createElement("span");
      type.textContent = record.type;
      header.append(hash, type);
      const context = document.createElement("small");
      context.className = "switch-aamp-context";
      context.textContent = record.context;
      card.append(header, context);
      if (record.type === "Bool") {
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = record.value === true;
        input.setAttribute("aria-label", `${record.type} ${record.hash}`);
        input.addEventListener("change", () => applyValue(record, input.checked));
        card.append(input);
      } else if (["Float", "Int", "UInt"].includes(record.type)) {
        const input = document.createElement("input");
        input.type = "number";
        input.step = record.type === "Float" ? "any" : "1";
        input.value = String(record.value ?? "");
        input.setAttribute("aria-label", `${record.type} ${record.hash}`);
        input.addEventListener("change", () => applyValue(record, input.value));
        card.append(input);
      } else if (["Vec2", "Vec3", "Vec4", "Color", "Quaternion"].includes(record.type) &&
          Array.isArray(record.value)) {
        const vector = document.createElement("div");
        vector.className = "switch-aamp-vector";
        record.value.forEach((component, index) => {
          const input = document.createElement("input");
          input.type = "number";
          input.step = "any";
          input.value = String(component);
          input.setAttribute("aria-label", `${record.type} ${record.hash}, component ${index + 1}`);
          input.addEventListener("change", () => {
            const next = [...vector.querySelectorAll("input")].map((field) => field.value);
            applyValue(record, next);
          });
          vector.append(input);
        });
        card.append(vector);
      } else if (/^(String|Buffer|Curve)/.test(record.type)) {
        const isString = record.type.startsWith("String");
        const input = document.createElement(isString ? "input" : "textarea");
        if (isString) {
          input.type = "text";
          input.value = String(record.value ?? "");
        } else {
          input.value = JSON.stringify(record.value);
          input.spellcheck = false;
          input.addEventListener("change", () => {
            try {
              applyValue(record, JSON.parse(input.value));
            } catch (error) {
              setStatus(`AAMP value must be valid JSON: ${error.message || String(error)}`, "error");
            }
          });
        }
        input.setAttribute("aria-label", `${record.type} ${record.hash}`);
        if (isString) input.addEventListener("change", () => applyValue(record, input.value));
        card.append(input);
      } else {
        const raw = document.createElement("small");
        raw.textContent = `Read-only value: ${JSON.stringify(record.value)}`;
        card.append(raw);
      }
      aampParameterList.append(card);
    }
  }

  function renderBsonTools(analysis) {
    const header = analysis?.format === "Good-Feel BSON" ? analysis.bson : null;
    bsonTools.hidden = !header;
    bsonDownloadButton.disabled = !header || !bsonRuntime;
    if (!header) {
      bsonBinaryPreviews.replaceChildren();
      return;
    }
    if (bsonJson.dataset.sourceNode !== selected?.id) {
      bsonJson.value = analysis.json;
      bsonJson.dataset.sourceNode = selected?.id || "";
    }
    renderBsonBinaryPreviews();
    bsonInfo.textContent =
      `Good-Feel BSON v${header.version} · ${header.byteOrder}. Edit JSON and rebuild a separate copy; the source file stays unchanged.`;
  }

  function renderBsonBinaryPreviews() {
    if (!bsonBinaryPreviews) return;
    bsonBinaryPreviews.replaceChildren();
    let values;
    try {
      values = listBsonBinaryValues(bsonJson.value);
    } catch (error) {
      const message = document.createElement("small");
      message.textContent = `Binary previews unavailable until the JSON is valid: ${error instanceof Error ? error.message : String(error)}`;
      bsonBinaryPreviews.append(message);
      return;
    }
    if (!values.length) {
      const message = document.createElement("small");
      message.textContent = "No tagged BSON binary values in the current JSON.";
      bsonBinaryPreviews.append(message);
      return;
    }
    for (const [index, value] of values.entries()) {
      const card = document.createElement("section");
      card.className = "switch-bson-binary-card";
      const heading = document.createElement("strong");
      heading.textContent = value.path;
      const detail = document.createElement("small");
      const preview = document.createElement("pre");
      const downloadButton = document.createElement("button");
      const replaceButton = document.createElement("button");
      const replaceInput = document.createElement("input");
      downloadButton.type = "button";
      downloadButton.className = "secondary-action";
      downloadButton.textContent = "Download exact bytes";
      downloadButton.disabled = !value.valid;
      replaceButton.type = "button";
      replaceButton.className = "secondary-action";
      replaceButton.textContent = "Replace from file";
      replaceButton.disabled = !value.valid;
      replaceButton.setAttribute("aria-label", `Replace ${value.path} from file`);
      replaceInput.type = "file";
      replaceInput.hidden = true;
      replaceInput.tabIndex = -1;
      const sourceNodeId = selected?.id;
      if (!value.valid) {
        detail.textContent = "Invalid binary tag or Base64 encoding. Download is disabled.";
        preview.textContent = "No bytes were decoded.";
      } else {
        detail.textContent = value.byteLength === 0
          ? "Empty binary value · 0 bytes."
          : `${value.byteLength.toLocaleString()} bytes.`;
        if (value.byteLength === 0) {
          preview.textContent = "Empty binary value.";
        } else {
          const bytes = decodeBsonBinaryBase64(value.base64, 2048);
          const truncated = bytes.length < value.byteLength;
          if (bsonBinaryMode.value === "text") {
            try {
              preview.textContent = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: truncated }) +
                (truncated ? "\n… preview truncated; download the full value" : "");
            } catch {
              preview.textContent = "This payload is not valid UTF-8 text. Switch to hexadecimal preview.";
            }
          } else {
            const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(" ");
            preview.textContent = hex + (truncated ? "\n… preview truncated; download the full value" : "");
          }
        }
      }
      downloadButton.addEventListener("click", () => {
        if (!value.valid) return;
        const bytes = decodeBsonBinaryBase64(value.base64);
        downloadBlob(`bson-binary-${index + 1}.bin`, bytes);
        setStatus(`Downloaded ${value.path} as ${bytes.length.toLocaleString()} exact bytes.`, "success");
      });
      replaceButton.addEventListener("click", () => replaceInput.click());
      replaceInput.addEventListener("change", async () => {
        const file = replaceInput.files?.[0];
        if (!file) return;
        try {
          const replacement = new Uint8Array(await file.arrayBuffer());
          if (selected?.id !== sourceNodeId || selected?.analysis?.format !== "Good-Feel BSON") {
            throw new Error("The selected BSON file changed before the replacement finished loading.");
          }
          bsonJson.value = replaceBsonBinaryValue(bsonJson.value, value.pathParts, replacement);
          renderBsonBinaryPreviews();
          setStatus(`Replaced ${value.path} with ${file.name} (${replacement.length.toLocaleString()} bytes).`, "success");
        } catch (error) {
          setStatus(`Could not replace ${value.path}: ${error instanceof Error ? error.message : String(error)}`, "error");
        } finally {
          replaceInput.value = "";
        }
      });
      card.append(heading, detail, preview, replaceButton, replaceInput, downloadButton);
      bsonBinaryPreviews.append(card);
    }
  }

  function renderFseqTools(analysis) {
    const parsed = analysis?.format === "FSEQ sound sequence" ? analysis.fseq : null;
    fseqTools.hidden = !parsed;
    fseqDownloadButton.disabled = !parsed;
    if (!parsed) return;
    if (fseqHex.dataset.sourceNode !== selected?.id) {
      fseqHex.value = formatFseqHex(parsed.entries[0].data);
      fseqHex.dataset.sourceNode = selected?.id || "";
    }
    fseqInfo.textContent =
      `DATA event code · ${parsed.metadata.dataSection.codeBytes.toLocaleString()} bytes · ${parsed.metadata.byteOrder}. Edit exact-length hex bytes; labels and section offsets stay unchanged. This is not rendered audio.`;
  }

  function renderMsbtTools(analysis) {
    const parsed = analysis?.format === "MSBT message table" ? analysis : null;
    msbtTools.hidden = !parsed;
    msbtExportCsvButton.disabled = !parsed;
    msbtImportCsvButton.disabled = !parsed;
    msbtAddButton.disabled = !parsed;
    msbtDownloadButton.disabled = !parsed;
    if (!parsed) return;
    if (msbtJson.dataset.sourceNode !== selected?.id) {
      msbtJson.value = asJson({ messages: parsed.messages });
      msbtJson.dataset.sourceNode = selected?.id || "";
    }
    msbtInfo.textContent =
      `${parsed.metadata.textEncoding} · ${parsed.metadata.messageCount.toLocaleString()} messages. Edit text and rename existing labels in JSON; keep each message's label count unchanged. Indexes and existing IDs stay fixed. Append { "index": ${parsed.metadata.messageCount}, "text": "New message"${parsed.metadata.hasIdTable ? ', "messageId": 123' : ""} } for a plain, unlabeled message. CSV import checks labels and IDs before applying text. ${parsed.metadata.hasIdTable ? "New IDs must be unique." : "This file has no NLI1 table for adding message IDs."} Control-code bytes stay unchanged.`;
  }

  function renderMsbpTools(analysis) {
    const parsed = analysis?.format === "MSBP message project" ? analysis : null;
    msbpTools.hidden = !parsed;
    msbpDownloadButton.disabled = !parsed || (parsed.warnings || []).length > 0;
    if (!parsed) return;
    if (msbpJson.dataset.sourceNode !== selected?.id) {
      msbpJson.value = asJson({ sections: parsed.msbp });
      msbpJson.dataset.sourceNode = selected?.id || "";
    }
    msbpInfo.textContent = parsed.warnings?.length
      ? `Read-only: the project has malformed text sections (${parsed.warnings.join("; ")}).`
      : `${parsed.metadata.textEncoding} · ${parsed.metadata.sectionCount} sections. Edit CTI1/SLB1 strings; unknown sections and index structure are preserved.`;
  }

  function updateCafePaneFields() {
    cafePaneFields.replaceChildren();
    cafeApplyPaneButton.disabled = true;
    const sectionIndex = Number(cafePaneSelect.value);
    try {
      const edited = JSON.parse(cafeJson.value);
      const pane = edited.panes?.find((entry) => entry.sectionIndex === sectionIndex);
      if (!pane) {
        cafeInfo.textContent = "The selected pane is missing from the current JSON. Restore its original pane list before using the inspector.";
        return;
      }
      const addCheckbox = (labelText, field) => {
        const label = document.createElement("label");
        label.className = "switch-cafe-check";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = Boolean(pane[field]);
        input.dataset.cafeField = field;
        label.append(input, document.createTextNode(labelText));
        cafePaneFields.append(label);
      };
      const addNumber = (labelText, field, value, index = null) => {
        const label = document.createElement("label");
        label.textContent = labelText;
        const input = document.createElement("input");
        input.type = "number";
        input.step = field === "alpha" ? "1" : "any";
        if (field === "alpha") {
          input.min = "0";
          input.max = "255";
        }
        input.value = value === null || value === undefined ? "" : String(value);
        input.dataset.cafeField = field;
        if (index !== null) input.dataset.cafeIndex = String(index);
        label.append(input);
        cafePaneFields.append(label);
      };
      const addText = (labelText, field, value) => {
        const label = document.createElement("label");
        label.textContent = labelText;
        const input = document.createElement("input");
        input.type = "text";
        input.value = value ?? "";
        input.dataset.cafeField = field;
        label.append(input);
        cafePaneFields.append(label);
      };
      const addSelect = (labelText, field, value, options) => {
        const label = document.createElement("label");
        label.textContent = labelText;
        const select = document.createElement("select");
        select.dataset.cafeField = field;
        for (const [optionValue, optionLabel] of options) {
          const option = document.createElement("option");
          option.value = String(optionValue);
          option.textContent = optionLabel;
          select.append(option);
        }
        select.value = String(value);
        label.append(select);
        cafePaneFields.append(label);
      };
      const addColor = (labelText, field, value) => {
        const label = document.createElement("label");
        label.textContent = labelText;
        const input = document.createElement("input");
        input.type = "color";
        input.value = `#${value.slice(0, 3).map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
        input.dataset.cafeField = field;
        label.append(input);
        cafePaneFields.append(label);
        addNumber(`${labelText} alpha`, field, value[3], 3);
      };
      addCheckbox("Visible", "visible");
      addCheckbox("Influence alpha", "influenceAlpha");
      addNumber("Alpha", "alpha", pane.alpha);
      for (const [field, axisNames] of [
        ["translation", ["X", "Y", "Z"]],
        ["rotation", ["X", "Y", "Z"]],
        ["scale", ["X", "Y"]],
      ]) {
        axisNames.forEach((axis, index) => addNumber(`${field} ${axis}`, field, pane[field]?.[index], index));
      }
      addNumber("Width", "width", pane.width);
      addNumber("Height", "height", pane.height);
      if (pane.type === "txt1") {
        addText("Text", "text", pane.text);
        addText("Text-box name", "textBoxName", pane.textBoxName);
        addSelect("Text alignment", "textAlignment", pane.textAlignment, [
          [0, "Left"], [1, "Center"], [2, "Right"], [3, "Justified"],
        ]);
        addSelect("Line alignment", "lineAlignment", pane.lineAlignment, [
          [0, "Top"], [1, "Center"], [2, "Bottom"],
        ]);
        addNumber("Font width", "fontSize", pane.fontSize?.[0], 0);
        addNumber("Font height", "fontSize", pane.fontSize?.[1], 1);
        addNumber("Character spacing", "characterSpace", pane.characterSpace);
        addNumber("Line spacing", "lineSpace", pane.lineSpace);
        addColor("Font top color", "fontTopColor", pane.fontTopColor);
        addColor("Font bottom color", "fontBottomColor", pane.fontBottomColor);
        addNumber("Italic tilt", "italicTilt", pane.italicTilt);
        addNumber("Shadow X", "shadowXY", pane.shadowXY?.[0], 0);
        addNumber("Shadow Y", "shadowXY", pane.shadowXY?.[1], 1);
        addNumber("Shadow size X", "shadowXYSize", pane.shadowXYSize?.[0], 0);
        addNumber("Shadow size Y", "shadowXYSize", pane.shadowXYSize?.[1], 1);
        addColor("Shadow front color", "shadowForeColor", pane.shadowForeColor);
        addColor("Shadow back color", "shadowBackColor", pane.shadowBackColor);
        addNumber("Shadow italic", "shadowItalic", pane.shadowItalic);
      }
      cafeApplyPaneButton.disabled = false;
    } catch (error) {
      cafeInfo.textContent = `Pane inspector needs valid JSON: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  function renderCafeTreeActions(treeData, treeEditable) {
    const panes = treeData?.panes || [];
    const hierarchy = treeData?.paneHierarchy || [];
    const selectedId = Number(cafePaneSelect.value);
    const entryById = new Map(hierarchy.map((entry) => [entry.sectionIndex, entry]));
    cafePaneSelect.replaceChildren();
    for (const pane of panes) {
      const option = document.createElement("option");
      option.value = String(pane.sectionIndex);
      const depth = entryById.get(pane.sectionIndex)?.depth || 0;
      option.textContent = `${"↳ ".repeat(depth)}${pane.type} · ${pane.name || "(unnamed)"}`;
      cafePaneSelect.append(option);
    }
    cafePaneSelect.value = panes.some((pane) => pane.sectionIndex === selectedId)
      ? String(selectedId)
      : String(panes[0]?.sectionIndex ?? "");
    cafePaneSelect.disabled = !panes.length;

    const selected = Number(cafePaneSelect.value);
    const descendantIds = new Set();
    const collectDescendants = (id) => {
      for (const childId of entryById.get(id)?.childSectionIndices || []) {
        descendantIds.add(childId);
        collectDescendants(childId);
      }
    };
    collectDescendants(selected);
    cafeParentSelect.replaceChildren();
    const rootOption = document.createElement("option");
    rootOption.value = "";
    rootOption.textContent = "Top level";
    cafeParentSelect.append(rootOption);
    for (const pane of panes) {
      if (pane.sectionIndex === selected || descendantIds.has(pane.sectionIndex)) continue;
      const option = document.createElement("option");
      option.value = String(pane.sectionIndex);
      option.textContent = `${"↳ ".repeat(entryById.get(pane.sectionIndex)?.depth || 0)}${pane.name || pane.type}`;
      cafeParentSelect.append(option);
    }
    const currentParent = entryById.get(selected)?.parentSectionIndex;
    cafeParentSelect.value = currentParent === null || currentParent === undefined ? "" : String(currentParent);
    const disabled = !treeEditable || !panes.length;
    cafeDuplicatePaneButton.disabled = disabled;
    cafeRemovePaneButton.disabled = disabled || panes.length < 2;
    cafeParentSelect.disabled = disabled;
    cafeReparentPaneButton.disabled = disabled;
  }

  function applyCafeTreeOperation(type) {
    try {
      const edited = JSON.parse(cafeJson.value);
      const sectionIndex = Number(cafePaneSelect.value);
      const operation = { type, sectionIndex };
      if (type === "reparent") {
        operation.parentSectionIndex = cafeParentSelect.value === ""
          ? null
          : Number(cafeParentSelect.value);
      }
      const updated = updateBflytPaneTree(edited, operation);
      cafeJson.value = asJson(updated);
      cafePaneSelect.value = type === "add"
        ? String(updated.panes.at(-1).sectionIndex)
        : String(updated.panes.some((pane) => pane.sectionIndex === sectionIndex)
          ? sectionIndex
          : updated.panes[0].sectionIndex);
      renderCafeTreeActions(updated, true);
      updateCafePaneFields();
      cafeInfo.textContent = type === "add"
        ? "Added a child copy. Edit its values, then rebuild to save the pane tree."
        : type === "remove"
          ? "Removed the selected pane and its descendants. Rebuild to save the pane tree."
          : "Updated the pane parent. Rebuild to save the pane tree.";
    } catch (error) {
      setStatus(`Could not edit BFLYT pane tree: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  }

  function renderCafeTools(analysis) {
    const parsed = analysis?.format === "BFLYT layout" ? analysis : null;
    const panes = parsed?.metadata?.panes || [];
    const canEdit = Boolean(parsed && panes.length && !parsed.metadata.semanticSummaryWarning);
    const treeEditable = Boolean(canEdit && parsed.metadata.paneHierarchyStatus !== "unavailable" &&
      !parsed.metadata.paneSectionsSkipped);
    cafeTools.hidden = !parsed;
    cafeDownloadButton.disabled = !canEdit;
    if (!parsed) {
      cafePaneSelect.disabled = true;
      cafePaneSelect.replaceChildren();
      cafePaneFields.replaceChildren();
      cafeApplyPaneButton.disabled = true;
      return;
    }
    if (cafeJson.dataset.sourceNode !== selected?.id) {
      const paneHierarchy = parsed.metadata.paneHierarchy ||
        (parsed.metadata.paneHierarchyStatus === "not-encoded"
          ? panes.map((pane) => ({
              sectionIndex: pane.sectionIndex,
              parentSectionIndex: null,
              depth: 0,
              childSectionIndices: [],
            }))
          : null);
      cafeJson.value = asJson({ panes, paneHierarchy });
      cafeJson.dataset.sourceNode = selected?.id || "";
    }
    let editTreeData;
    try {
      editTreeData = JSON.parse(cafeJson.value);
    } catch {
      editTreeData = { panes, paneHierarchy: parsed.metadata.paneHierarchy || [] };
    }
    const displayTreeData = {
      panes: editTreeData.panes || panes,
      paneHierarchy: Array.isArray(editTreeData.paneHierarchy)
        ? editTreeData.paneHierarchy
        : (editTreeData.panes || panes).map((pane) => ({
            sectionIndex: pane.sectionIndex,
            parentSectionIndex: null,
            depth: 0,
            childSectionIndices: [],
          })),
    };
    renderCafeTreeActions(displayTreeData, treeEditable && Array.isArray(editTreeData.paneHierarchy));
    cafeApplyPaneButton.disabled = !canEdit;
    const hierarchyNote = parsed.metadata.paneHierarchyStatus === "supported"
      ? "Recognized pane nesting is indented and preserved. "
      : parsed.metadata.paneHierarchyStatus === "unavailable"
        ? "Pane nesting markers are ambiguous; only source order is shown. "
        : "Known nesting markers were not present; source order is shown. ";
    cafeInfo.textContent = canEdit
      ? `${panes.length} panes · ${parsed.metadata.byteOrder}. ${hierarchyNote}${treeEditable ? "Add child copies, remove subtrees, or reparent panes. " : ""}Edit transforms, txt1 text, font sizing, colors, shadows, and alignment. Unknown data stays unchanged.`
      : "This BFLYT has no safely decoded panes to edit.";
    if (canEdit) updateCafePaneFields();
  }

  function renderFlanTools(analysis) {
    const parsed = analysis?.format === "BFLAN animation" ? analysis : null;
    const info = parsed?.animationInfo;
    const canEdit = Boolean(info && !info.keyframesTruncated && !info.tagSummariesTruncated);
    flanTools.hidden = !parsed;
    flanEditable = canEdit;
    flanDownloadButton.disabled = !canEdit;
    if (!parsed) {
      updateFlanInspector();
      return;
    }
    if (flanJson.dataset.sourceNode !== selected?.id) {
      flanJson.value = asJson(info || {});
      flanJson.dataset.sourceNode = selected?.id || "";
      flanSelection = { entry: 0, tag: 0, track: 0, keyframe: 0 };
    }
    updateFlanInspector();
    flanInfo.textContent = canEdit
      ? `${info.entries.length} panes · ${info.textures.length} textures. Edit frame size, loop, and existing keyframe values without changing track layout.`
      : "This BFLAN has no safely decoded animation tracks to rebuild.";
  }

  function renderFontTools(analysis) {
    const parsed = isFontAnalysisFormat(analysis?.format) ? analysis : null;
    const info = parsed?.metadata?.fontInfo;
    const widths = parsed?.metadata?.characterWidths;
    const characterMap = parsed?.metadata?.characterMap || [];
    const mapEditable = characterMap.length <= 50_000;
    const canEdit = Boolean(info && Array.isArray(widths) &&
      parsed.metadata.sections?.some((section) => section.name === "FINF"));
    fontEditable = canEdit;
    fontMapSource = mapEditable ? characterMap : [];
    fontTools.hidden = !parsed;
    fontDownloadButton.disabled = !canEdit;
    if (!parsed) {
      fontSampleRenderId += 1;
      const context = fontSampleCanvas.getContext("2d");
      context?.clearRect(0, 0, fontSampleCanvas.width, fontSampleCanvas.height);
      fontSampleInfo.textContent = "Wii U Cafe font sheets can be previewed here; unsupported sheet formats remain raw.";
      updateFontInspector();
      return;
    }
    if (fontJson.dataset.sourceNode !== selected?.id) {
      const editableWidths = (widths || []).map(({ glyphIndex, left, glyphWidth, characterWidth }) => ({
        glyphIndex,
        left,
        glyphWidth,
        characterWidth,
      }));
      fontJson.value = asJson({
        fontInfo: info || {},
        characterWidths: editableWidths,
        ...(mapEditable ? {
          characterMap: characterMap.map(({ codePoint, glyphIndex }) => ({ codePoint, glyphIndex })),
        } : {}),
      });
      fontJson.dataset.sourceNode = selected?.id || "";
      fontGlyphSelect.value = "0";
    }
    renderFontSample(parsed);
    updateFontInspector();
    fontInfo.textContent = canEdit
      ? `${parsed.metadata.platform} · ${widths.length} glyph-width rows · ${characterMap.length} mapped code points. ${mapEditable ? "Glyph mapping, metrics, and advances can be edited; texture sheets stay unchanged." : "Map editing is disabled above 50,000 rows; metrics and advances remain editable."}`
      : "This font has no safely decoded metrics to edit.";
  }

  async function renderFontSample(analysis) {
    const renderId = ++fontSampleRenderId;
    const canvas = fontSampleCanvas;
    const context = canvas.getContext("2d");
    if (!context) {
      fontSampleInfo.textContent = "Canvas rendering is unavailable in this browser.";
      return;
    }
    context.clearRect(0, 0, canvas.width, canvas.height);
    let layout;
    try {
      const edited = JSON.parse(fontJson.value);
      const previewMetadata = {
        ...analysis.metadata,
        fontInfo: edited.fontInfo || analysis.metadata.fontInfo,
        characterWidths: edited.characterWidths || analysis.metadata.characterWidths,
        characterMap: Array.isArray(edited.characterMap)
          ? edited.characterMap.map((row, index) => ({
            ...analysis.metadata.characterMap[index],
            ...row,
          }))
          : analysis.metadata.characterMap,
      };
      layout = layoutBffntSample(fontSampleText.value, previewMetadata);
    } catch (error) {
      fontSampleInfo.textContent = error instanceof Error ? error.message : String(error);
      return;
    }
    const sheetEntries = new Map((analysis.entries || [])
      .map((entry) => [entry.name, entry.data])
      .filter(([name, data]) => /^sheet_\d+\.png$/i.test(name) && data instanceof Uint8Array));
    if (!sheetEntries.size) {
      fontSampleInfo.textContent = analysis.metadata.platform === "Cafe"
        ? "No supported decoded PNG sheet is available for this font. The original sheet bytes remain exportable."
        : "This font platform's embedded texture sheets are preserved, but sample rendering currently targets decoded Wii U Cafe sheets.";
      return;
    }

    const loadedSheets = new Map();
    try {
      for (const placement of layout.placements) {
        if (loadedSheets.has(placement.sheetIndex)) continue;
        const data = sheetEntries.get(`sheet_${placement.sheetIndex}.png`);
        if (!data) continue;
        const image = await createImageBitmap(new Blob([data], { type: "image/png" }));
        if (renderId !== fontSampleRenderId) {
          image.close();
          return;
        }
        loadedSheets.set(placement.sheetIndex, image);
      }
      if (renderId !== fontSampleRenderId) return;
      const scale = Math.min(1, canvas.width / Math.max(1, layout.width));
      const verticalScale = Math.min(scale, canvas.height / Math.max(1, layout.height));
      context.save();
      context.scale(verticalScale, verticalScale);
      for (const placement of layout.placements) {
        const image = loadedSheets.get(placement.sheetIndex);
        if (!image) continue;
        context.drawImage(
          image,
          placement.sourceX,
          placement.sourceY,
          placement.sourceWidth,
          placement.sourceHeight,
          placement.x,
          placement.y,
          placement.sourceWidth,
          placement.sourceHeight,
        );
      }
      context.restore();
      const missing = layout.omitted;
      fontSampleInfo.textContent = `${layout.placements.length} glyph cells rendered from local sheet data.${missing ? ` ${missing} unmapped or unavailable glyph${missing === 1 ? "" : "s"} omitted.` : ""}${layout.truncated ? " Preview was capped to keep drawing responsive." : ""}`;
    } catch (error) {
      if (renderId === fontSampleRenderId) {
        fontSampleInfo.textContent = `Could not render font sheets: ${error instanceof Error ? error.message : String(error)}`;
      }
    } finally {
      for (const image of loadedSheets.values()) image.close();
    }
  }

  function updateFontInspector() {
    let edits;
    try {
      edits = JSON.parse(fontJson.value);
    } catch {
      fontGlyphSelect.replaceChildren();
      for (const field of Object.values(fontFields)) field.disabled = true;
      fontGlyphSelect.disabled = true;
      fontApplyControls.disabled = true;
      fontMapRow.disabled = true;
      fontMapGlyph.disabled = true;
      fontMapApply.disabled = true;
      fontMapLabel.textContent = "BFFNT JSON is not valid.";
      return;
    }
    const info = edits?.fontInfo;
    const widths = Array.isArray(edits?.characterWidths) ? edits.characterWidths : [];
    const previousIndex = Number(fontGlyphSelect.value);
    fontGlyphSelect.replaceChildren();
    for (const [index, row] of widths.entries()) {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = `Row ${index + 1} · glyph ${row.glyphIndex}`;
      fontGlyphSelect.append(option);
    }
    const selectedIndex = Number.isInteger(previousIndex) && previousIndex >= 0 && previousIndex < widths.length
      ? previousIndex
      : 0;
    if (widths.length) fontGlyphSelect.value = String(selectedIndex);
    const row = widths[selectedIndex];
    for (const key of [
      "height", "width", "ascent", "lineFeed", "alterCharacterIndex",
      "defaultLeft", "defaultGlyphWidth", "defaultCharacterWidth",
    ]) {
      fontFields[key].value = info?.[key] ?? "";
      fontFields[key].disabled = !fontEditable || !info;
    }
    for (const key of ["left", "glyphWidth", "characterWidth"]) {
      fontFields[key].value = row?.[key] ?? "";
      fontFields[key].disabled = !fontEditable || !row;
    }
    fontGlyphSelect.disabled = !fontEditable || !widths.length;
    fontApplyControls.disabled = !fontEditable || !info || !row;
    const map = Array.isArray(edits.characterMap) ? edits.characterMap : [];
    const mapIndex = fontMapRow.valueAsNumber;
    const hasEditableMap = fontEditable && fontMapSource.length > 0 &&
      map.length === fontMapSource.length && map.length <= 50_000 &&
      Number.isInteger(mapIndex) && mapIndex >= 0 && mapIndex < map.length;
    const mapRow = hasEditableMap ? map[mapIndex] : null;
    const sourceMapRow = hasEditableMap ? fontMapSource[mapIndex] : null;
    fontMapRow.disabled = !fontEditable || !map.length || map.length > 50_000;
    fontMapGlyph.value = mapRow?.glyphIndex ?? "";
    fontMapGlyph.disabled = !hasEditableMap;
    fontMapApply.disabled = !hasEditableMap;
    fontMapLabel.textContent = hasEditableMap
      ? `U+${Number(sourceMapRow.codePoint).toString(16).toUpperCase().padStart(4, "0")} · ${
          sourceMapRow.mappingType === 0 ? "sequential range (shifts together)"
            : sourceMapRow.mappingType === 1 ? "explicit table row"
              : sourceMapRow.mappingType === 2 ? "scan-table row" : "unsupported mapping"
        }`
      : map.length > 50_000
        ? "Direct mapping controls are limited to fonts with at most 50,000 rows."
        : "No safely editable character-map row is available.";
  }

  function setTab(tab) {
    activeTab = tab;
    previewPane.hidden = tab !== "preview";
    metadataPane.hidden = tab !== "metadata";
    for (const button of tabButtons) button.setAttribute("aria-selected", String(button.dataset.switchTab === tab));
  }

  function clearPreview() {
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = "";
    activePreviewImage = null;
    imageChannelRenderId += 1;
    audioPlayer.pause();
    audioPlayer.removeAttribute("src");
    audioPlayer.load();
    audioPlayer.hidden = true;
    audioPreview.hidden = true;
    audioPreviewInfo.textContent = "";
    audioDecodeButton.hidden = true;
    audioDecodeButton.disabled = false;
    audioTrackLabel.hidden = true;
    audioDownloads.hidden = true;
    audioTrackSelect.replaceChildren();
    decodedAudioEntries = [];
    audioDetails.hidden = true;
    audioDetails.replaceChildren();
    audioReplaceTools.hidden = true;
    archiveAudioDetails.hidden = true;
    archiveAudioSearch.value = "";
    archiveAudioTable.replaceChildren();
    barsReplaceTools.hidden = true;
    barsAudioSelect.replaceChildren();
    barsReplaceInput.value = "";
    barsReplaceLoop.checked = false;
    previewImage.hidden = true;
    previewImage.removeAttribute("src");
    previewChannelCanvas.hidden = true;
    previewChannelCanvas.width = 1;
    previewChannelCanvas.height = 1;
    imagePreviewTools.hidden = true;
    previewChannelSelect.value = "rgba";
    previewImageInfo.textContent = "";
    previewText.hidden = true;
    previewText.textContent = "";
    messageList.hidden = true;
    messageList.replaceChildren();
    previewEmpty.hidden = false;
  }

  async function renderPreviewChannel() {
    const image = activePreviewImage;
    if (!image) return;
    const renderId = ++imageChannelRenderId;
    const channel = previewChannelSelect.value;
    if (channel === "rgba") {
      previewChannelCanvas.hidden = true;
      previewImage.hidden = false;
      previewImageInfo.textContent = `${image.description} · original RGBA view`;
      return;
    }
    previewImage.hidden = true;
    previewChannelCanvas.hidden = false;
    try {
      const bitmap = await createImageBitmap(new Blob([image.data], { type: "image/png" }));
      if (renderId !== imageChannelRenderId || activePreviewImage !== image) {
        bitmap.close();
        return;
      }
      previewChannelCanvas.width = bitmap.width;
      previewChannelCanvas.height = bitmap.height;
      const context = previewChannelCanvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Canvas pixel access is unavailable.");
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const pixels = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
      const channelIndex = { r: 0, g: 1, b: 2, a: 3 }[channel];
      for (let offset = 0; offset < pixels.data.length; offset += 4) {
        const value = pixels.data[offset + channelIndex];
        if (channel === "a") {
          pixels.data[offset] = 255;
          pixels.data[offset + 1] = 255;
          pixels.data[offset + 2] = 255;
        } else {
          pixels.data[offset] = value;
          pixels.data[offset + 1] = value;
          pixels.data[offset + 2] = value;
        }
      }
      context.putImageData(pixels, 0, 0);
      previewImageInfo.textContent = `${image.description} · ${channel.toUpperCase()} channel`;
    } catch (error) {
      if (renderId === imageChannelRenderId) {
        previewChannelCanvas.hidden = true;
        previewImage.hidden = false;
        previewImageInfo.textContent = `Channel view unavailable: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  }

  function showImagePreview(node, data, name, mime = "image/png", description = "") {
    if (!(data instanceof Uint8Array)) return false;
    const isPng = mime === "image/png";
    activePreviewImage = isPng ? {
      data,
      name,
      description: description || name,
    } : null;
    previewObjectUrl = URL.createObjectURL(new Blob([data], { type: mime }));
    previewImage.src = previewObjectUrl;
    previewImage.alt = name || node.name;
    previewImage.hidden = false;
    previewEmpty.hidden = true;
    imagePreviewTools.hidden = !isPng;
    previewDownloadPng.disabled = !isPng;
    if (isPng) {
      previewChannelSelect.value = "rgba";
      previewImageInfo.textContent = `${description || name} · original RGBA view`;
    }
    return true;
  }

  function findTreeItem(node) {
    if (!node) return null;
    const row = [...tree.querySelectorAll(".switch-tree-row")]
      .find((candidate) => candidate.dataset.nodeId === node.id);
    return row?.querySelector('[role="treeitem"]') || null;
  }

  function focusTreeNode(node) {
    const item = findTreeItem(node);
    item?.focus();
    return Boolean(item);
  }

  function renderTree() {
    const query = searchInput.value.trim().toLowerCase();
    const nodes = [];
    if (query) {
      nodes.push(...flattenNodes(roots).filter((node) => node.path.toLowerCase().includes(query)));
    } else {
      const visit = (items) => {
        for (const node of items) {
          nodes.push(node);
          if (node.isExpanded) visit(node.children);
        }
      };
      visit(roots);
    }
    tree.replaceChildren();
    searchInput.disabled = roots.length === 0;
    const visibleNodes = nodes.slice(0, MAX_NODES);
    const tabbableNode = visibleNodes.includes(selected) ? selected : visibleNodes[0];
    for (const node of visibleNodes) {
      const row = document.createElement("div");
      row.className = "switch-tree-row";
      row.setAttribute("role", "presentation");
      row.dataset.nodeId = node.id;
      row.style.paddingLeft = `${8 + node.depth * 13}px`;
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "switch-tree-toggle";
      toggle.textContent = node.children.length ? (node.isExpanded ? "▾" : "▸") : "·";
      toggle.setAttribute("aria-label", `${node.isExpanded ? "Collapse" : "Expand"} ${node.name}`);
      toggle.setAttribute("aria-expanded", String(node.isExpanded));
      toggle.disabled = node.children.length === 0;
      toggle.tabIndex = -1;
      toggle.addEventListener("click", () => {
        node.isExpanded = !node.isExpanded;
        renderTree();
      });
      const button = document.createElement("button");
      button.type = "button";
      button.className = "switch-tree-select";
      button.setAttribute("role", "treeitem");
      button.setAttribute("aria-selected", String(node === selected));
      button.setAttribute("aria-level", String(node.depth + 1));
      const siblings = node.parent ? node.parent.children : roots;
      button.setAttribute("aria-posinset", String(siblings.indexOf(node) + 1));
      button.setAttribute("aria-setsize", String(siblings.length));
      button.tabIndex = node === tabbableNode ? 0 : -1;
      if (node.children.length) button.setAttribute("aria-expanded", String(node.isExpanded));
      const icon = document.createElement("span");
      icon.className = "switch-tree-kind";
      icon.innerHTML = treeIconSvg(node);
      const label = document.createElement("span");
      label.className = "switch-tree-name";
      label.textContent = `${node.name}${node.isDirty ? " •" : ""}`;
      label.title = node.path;
      button.append(icon, label);
      button.addEventListener("click", () => void selectNode(node));
      row.append(toggle, button);
      tree.append(row);
    }
    if (nodes.length > MAX_NODES) {
      setStatus(`Showing the first ${MAX_NODES.toLocaleString()} matching entries. Narrow the search to see more.`, "neutral");
    }
  }

  tree.addEventListener("keydown", (event) => {
    const item = event.target.closest('[role="treeitem"]');
    if (!item) return;
    const row = item.closest(".switch-tree-row");
    const node = flattenNodes(roots).find((candidate) => candidate.id === row?.dataset.nodeId);
    if (!node) return;
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      const bounds = item.getBoundingClientRect();
      showNodeContextMenu(node, bounds.left, bounds.bottom, item);
      return;
    }
    const visibleRows = [...tree.querySelectorAll(".switch-tree-row")];
    const currentIndex = visibleRows.indexOf(row);
    const focusAt = (index) => {
      if (index < 0 || index >= visibleRows.length) return false;
      visibleRows[index].querySelector('[role="treeitem"]')?.focus();
      return true;
    };
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focusAt(currentIndex + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusAt(event.key === "Home" ? 0 : visibleRows.length - 1);
    } else if (event.key === "ArrowRight" && node.children.length) {
      event.preventDefault();
      if (!node.isExpanded) {
        node.isExpanded = true;
        renderTree();
        focusTreeNode(node);
      } else {
        focusAt(currentIndex + 1);
      }
    } else if (event.key === "ArrowLeft") {
      if (node.isExpanded && node.children.length && !searchInput.value.trim()) {
        event.preventDefault();
        node.isExpanded = false;
        renderTree();
        focusTreeNode(node);
      } else {
        let parent = node.parent;
        while (parent && !findTreeItem(parent)) parent = parent.parent;
        if (parent) {
          event.preventDefault();
          focusTreeNode(parent);
        }
      }
    }
  });

  function getArchiveAudioAssets(archive) {
    if (archive?.kind === "BARS") {
      return archive.assets.map((asset) => ({
        index: asset.index,
        name: asset.name,
        filename: asset.audio,
        signature: asset.audioSignature,
        byteLength: asset.audioBytes,
      }));
    }
    if (archive?.kind === "BFSAR" || archive?.kind === "BFWAR" || archive?.kind === "BCWAR") {
      return archive.assets.map((asset) => {
        const names = Array.isArray(asset.names) ? asset.names : [];
        return {
          index: asset.fileIndex,
          name: names.length ? names[0] : asset.filename,
          filename: asset.filename,
          signature: asset.signature,
          byteLength: asset.byteLength,
        };
      });
    }
    return [];
  }

  function renderArchiveAudioTable(archive) {
    const assets = getArchiveAudioAssets(archive);
    const query = archiveAudioSearch.value.trim().toLocaleLowerCase();
    const matching = assets.filter((asset) =>
      `${asset.index} ${asset.name} ${asset.signature} ${asset.filename}`.toLocaleLowerCase().includes(query));
    const maximum = 500;
    const entryByName = new Map((archive?.entries || []).map((entry) => [entry.name, entry]));
    const table = document.createElement("table");
    const head = document.createElement("thead");
    const header = document.createElement("tr");
    for (const label of ["Index", "Asset", "Type", "Codec", "Rate", "Channels", "Loop", "Size"]) {
      const cell = document.createElement("th");
      cell.textContent = label;
      header.append(cell);
    }
    head.append(header);
    const body = document.createElement("tbody");
    for (const asset of matching.slice(0, maximum)) {
      const source = entryByName.get(asset.filename);
      let audio = null;
      let audioParseError = "";
      if (source?.data) {
        try { audio = readNintendoAudioMetadata(source.data); }
        catch (error) {
          audioParseError = error instanceof Error ? `Invalid: ${error.message}` : `Invalid: ${String(error)}`;
        }
      }
      const row = document.createElement("tr");
      for (const value of [
        String(asset.index),
        asset.name || asset.filename,
        asset.signature || "Unknown",
        audio?.codecName || audioParseError || "—",
        audio?.sampleRate ? `${audio.sampleRate} Hz` : "—",
        audio?.channelCount ? String(audio.channelCount) : "—",
        audio?.looping ? `${audio.loopStart}–${audio.loopEnd}` : "No",
        formatSwitchBytes(asset.byteLength),
      ]) {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.append(cell);
      }
      body.append(row);
    }
    table.append(head, body);
    const scroll = document.createElement("div");
    scroll.className = "switch-audio-table-scroll";
    scroll.append(table);
    archiveAudioTable.replaceChildren(scroll);
    if (matching.length > maximum) {
      const note = document.createElement("p");
      note.className = "switch-browser-status";
      note.textContent = `Showing ${maximum.toLocaleString()} of ${matching.length.toLocaleString()} audio assets. Refine the search to see more.`;
      archiveAudioTable.append(note);
    } else if (!matching.length) {
      const note = document.createElement("p");
      note.className = "switch-browser-status";
      note.textContent = "No audio assets match this search.";
      archiveAudioTable.append(note);
    }
  }

  function updateBarsReplaceState() {
    const archive = selected?.analysis?.audioArchive;
    const asset = getArchiveAudioAssets(archive).find((entry) =>
      String(entry.index) === barsAudioSelect.value);
    barsReplaceButton.disabled = !asset?.filename || !barsReplaceInput.files?.length;
  }

  function renderMessageTable(messages, maximum = 200) {
    const table = document.createElement("table");
    const head = document.createElement("thead");
    const header = document.createElement("tr");
    for (const label of ["Index", "Label / ID", "Message"]) {
      const th = document.createElement("th");
      th.textContent = label;
      header.append(th);
    }
    head.append(header);
    const body = document.createElement("tbody");
    for (const message of messages.slice(0, maximum)) {
      const row = document.createElement("tr");
      const indexCell = document.createElement("td");
      indexCell.textContent = String(message.index);
      const labelCell = document.createElement("td");
      labelCell.textContent = [...(message.labels || []), ...(message.messageId === undefined ? [] : [`#${message.messageId}`])].join("\n") || "—";
      const textCell = document.createElement("td");
      textCell.textContent = message.text;
      row.append(indexCell, labelCell, textCell);
      body.append(row);
    }
    table.append(head, body);
    messageList.replaceChildren(table);
    if (messages.length > maximum) {
      const note = document.createElement("p");
      note.className = "switch-browser-status";
      note.textContent = `Showing ${maximum.toLocaleString()} of ${messages.length.toLocaleString()} messages. Export JSON for the complete table.`;
      messageList.append(note);
    }
  }

  function renderPreview(node) {
    clearPreview();
    if (!node) return;
    const analysis = node.analysis || {};
    const archiveAudio = analysis.audioArchive;
    const archiveAudioAssets = getArchiveAudioAssets(archiveAudio).filter((asset) =>
      asset.filename && ["FWAV", "CWAV", "FSTM", "CSTM"].includes(asset.signature));
    if (archiveAudio) {
      archiveAudioDetails.hidden = false;
      renderArchiveAudioTable(archiveAudio);
      barsReplaceTools.hidden = false;
      barsAudioSelect.replaceChildren(...archiveAudioAssets.map((asset) => new Option(
        `${asset.name} · ${asset.signature} · ${formatSwitchBytes(asset.byteLength)}`,
        String(asset.index),
      )));
      barsReplaceButton.disabled = !archiveAudioAssets.length || !barsReplaceInput.files?.length;
    }
    const audioFormat = classifySwitchAudioPreview(node.name) ||
      (analysis.audioPreviewEntries?.length ? { mode: "decoded" } : null);
    if (audioFormat) {
      audioPreview.hidden = false;
      previewEmpty.hidden = true;
      if (audioFormat.mode === "native") {
        previewObjectUrl = URL.createObjectURL(new Blob([node.data], { type: audioFormat.mime }));
        audioPlayer.src = previewObjectUrl;
        audioPlayer.hidden = false;
        audioPreviewInfo.textContent = "Playing a browser-supported audio file locally; the file is not uploaded.";
        return;
      }
      if (!analysis.audioPreviewEntries && isNintendoAudio(node.data)) {
        try {
          const { parsed, wav } = nintendoAudioToWav(node.data);
          node.analysis ||= {};
          node.analysis.nintendoAudio = parsed;
          node.analysis.audioPreviewEntries = [{ name: `${node.name.split("/").pop().replace(/\.[^.]+$/, "")}.wav`, data: wav }];
        } catch (error) {
          audioPreviewInfo.textContent = `Local audio decoding failed: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
      renderNintendoAudioDetails(node);
      const decodedEntries = node.analysis?.audioPreviewEntries;
      if (Array.isArray(decodedEntries) && decodedEntries.length) {
        decodedAudioEntries = decodedEntries;
        audioTrackLabel.hidden = decodedEntries.length < 2;
        audioDownloads.hidden = false;
        audioTrackSelect.replaceChildren();
        decodedEntries.forEach((entry, index) => {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = entry.name;
          audioTrackSelect.append(option);
        });
        const firstTrack = decodedEntries[0];
        previewObjectUrl = URL.createObjectURL(new Blob([firstTrack.data], { type: "audio/wav" }));
        audioPlayer.src = previewObjectUrl;
        audioPlayer.hidden = false;
        audioPreviewInfo.textContent = node.analysis?.nintendoAudio
          ? "Decoded on this device by the built-in Nintendo audio decoder. Nothing was uploaded."
          : `${decodedEntries.length} decoded WAV track${decodedEntries.length === 1 ? "" : "s"} ready. Playback data is kept in this browser tab.`;
        return;
      }
      audioPreviewInfo.textContent = "This format is not browser-playable. Clicking the button sends only this file to the WoollyTools audio decoder and returns a temporary WAV preview; the source stays unchanged.";
      audioDecodeButton.hidden = false;
      return;
    }
    if (analysis.format === "BNTX texture container") {
      const texture = analysis.metadata?.textures?.find((item) =>
        String(item.index) === bntxTextureSelect.value);
      const subresource = texture?.subresources?.find((item) =>
        String(item.index) === bntxSubresourceSelect.value);
      const mip = subresource?.mips?.find((item) => String(item.level) === bntxMipSelect.value);
      const entry = mip?.previewName && analysis.entries?.find((item) => item.name === mip.previewName);
      if (texture && mip && entry?.data instanceof Uint8Array) {
        showImagePreview(
          node,
          entry.data,
          mip.previewName,
          "image/png",
          `${texture.name} · ${subresource.label} · ${texture.format} · ${mip.width}×${mip.height} · mip ${mip.level}`,
        );
        return;
      }
    }
    const image = imageMime(node.name, node.data);
    if (analysis.imageData instanceof Uint8Array) {
      showImagePreview(node, analysis.imageData, analysis.imageName || node.name, "image/png");
      return;
    }
    if (image) {
      showImagePreview(node, node.data, node.name, image);
      return;
    }
    if (analysis.messages) {
      renderMessageTable(analysis.messages, analysis.messagePreviewLimit || 200);
      messageList.hidden = false;
      previewEmpty.hidden = true;
      return;
    }
    if (analysis.text || textPreview(node.name, node.data)) {
      previewText.textContent = analysis.text || textPreview(node.name, node.data);
      previewText.hidden = false;
      previewEmpty.hidden = true;
      return;
    }
    if (analysis.json) {
      previewText.textContent = safeJsonPreview(analysis.json);
      previewText.hidden = false;
      previewEmpty.hidden = true;
      return;
    }
    const described = describeSwitchEntry({ name: node.name, data: node.data });
    previewText.textContent = formatHexPreview(node.data, 1024);
    if (described.kind === "image") previewText.textContent = `${described.description || "Image data"}\n\n${previewText.textContent}`;
    previewText.hidden = false;
    previewEmpty.hidden = true;
  }

  function renderOpenTabs() {
    tabsElement.replaceChildren();
    for (const node of openTabs) {
      const tab = document.createElement("div");
      tab.className = "switch-open-tab";
      tab.setAttribute("role", "presentation");
      const select = document.createElement("button");
      select.type = "button";
      select.className = "switch-open-tab-select";
      select.setAttribute("role", "tab");
      select.setAttribute("aria-selected", String(node === selected));
      select.setAttribute("aria-controls", "switchBrowserEditor");
      select.id = `switch-tab-${node.id}`;
      select.tabIndex = node === selected ? 0 : -1;
      select.textContent = `${node.path}${node.isDirty ? " •" : ""}`;
      select.title = node.path;
      select.addEventListener("click", () => void selectNode(node));
      select.addEventListener("auxclick", (event) => {
        if (event.button === 1) {
          event.preventDefault();
          closeOpenTab(node);
        }
      });
      const close = document.createElement("button");
      close.type = "button";
      close.className = "switch-open-tab-close";
      close.setAttribute("aria-label", `Close ${node.path}`);
      close.textContent = "×";
      close.addEventListener("click", () => closeOpenTab(node));
      tab.append(select, close);
      tabsElement.append(tab);
    }
    tabsElement.hidden = openTabs.length === 0;
    const activeTabButton = tabsElement.querySelector('[role="tab"][aria-selected="true"]');
    const editor = root.querySelector("#switchBrowserEditor");
    if (activeTabButton) editor.setAttribute("aria-labelledby", activeTabButton.id);
    else editor.removeAttribute("aria-labelledby");
  }

  tabsElement.addEventListener("keydown", (event) => {
    const current = event.target.closest('[role="tab"]');
    if (!current) return;
    const tabs = [...tabsElement.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(current);
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") nextIndex = (index + tabs.length - 1) % tabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabs.length - 1;
    else if (event.key === "Delete") {
      event.preventDefault();
      const node = openTabs.find((candidate) => candidate.id === current.id.slice("switch-tab-".length));
      if (node) closeOpenTab(node);
      return;
    } else return;
    event.preventDefault();
    tabs[nextIndex]?.focus();
    tabs[nextIndex]?.click();
  });

  function closeOpenTab(node) {
    const index = openTabs.indexOf(node);
    if (index < 0) return;
    openTabs.splice(index, 1);
    if (selected === node) {
      const next = openTabs[Math.min(index, openTabs.length - 1)] || null;
      if (next) void selectNode(next);
      else {
        selected = null;
        renderTree();
        renderOpenTabs();
        renderDetails();
      }
    } else renderOpenTabs();
    queueMicrotask(() => {
      const next = openTabs[Math.min(index, openTabs.length - 1)];
      if (next) tabsElement.querySelector(`#switch-tab-${next.id}`)?.focus();
      else if (!focusTreeNode(selected)) tree.focus();
    });
  }

  function renderDetails() {
    stopBfresAnimation();
    clearPreview();
    updateZipExportButton();
    if (!selected) {
      renderRawHexEditor(null);
      renderArchiveEditTools();
      formatBadge.textContent = "READY";
      selectedName.textContent = "No file selected";
      selectedPath.textContent = "Open one or more files to browse their formats.";
      downloadOriginal.disabled = true;
      downloadOriginal.textContent = "Download original";
      downloadJson.hidden = true;
      mapbinDownloadButton.disabled = true;
      byamlDownloadButton.disabled = true;
      byamlTools.hidden = true;
      ptclTools.hidden = true;
      bcsvTools.hidden = true;
      kclTools.hidden = true;
      kclShown = null;
      aampDownloadButton.disabled = true;
      aampTools.hidden = true;
      bsonDownloadButton.disabled = true;
      bsonTools.hidden = true;
      fseqDownloadButton.disabled = true;
      fseqTools.hidden = true;
      msbtAddButton.disabled = true;
      msbtDownloadButton.disabled = true;
      msbtTools.hidden = true;
      msbpDownloadButton.disabled = true;
      msbpTools.hidden = true;
      cafeDownloadButton.disabled = true;
      cafeTools.hidden = true;
      flanDownloadButton.disabled = true;
      flanTools.hidden = true;
      fontDownloadButton.disabled = true;
      fontTools.hidden = true;
      bfresTools.hidden = true;
      bfresModelTools.hidden = true;
      bntxTools.hidden = true;
      replaceBfresButton.disabled = true;
      replaceBfresPngButton.disabled = true;
      ctrBflimTools.hidden = true;
      cafeBflimTools.hidden = true;
      replaceCafeBflimButton.disabled = true;
      ddsTools.hidden = true;
      mapbinTools.hidden = true;
      familyTools.hidden = true;
      metadataPane.textContent = "No metadata is available yet.";
      clearPreview();
      return;
    }

    const analysis = selected.analysis || {};
    renderRawHexEditor(selected);
    formatBadge.textContent = analysis.format || "UNINSPECTED";
    selectedName.textContent = selected.name;
    selectedPath.textContent = `${selected.path} · ${formatSwitchBytes(selected.byteSize)}`;
    downloadOriginal.disabled = false;
    downloadOriginal.textContent = selected.hexEdited ? "Download edited copy" : "Download original";
    downloadJson.hidden = !analysis.json;
    const textureNames = analysis.metadata?.textureNames || [];
    bfresTools.hidden = analysis.format !== "BFRES resource" || textureNames.length === 0;
    if (!bfresTools.hidden) {
      const previousName = bfresTextureSelect.value;
      bfresTextureSelect.replaceChildren();
      for (const name of textureNames) {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        bfresTextureSelect.append(option);
      }
      if (textureNames.includes(previousName)) bfresTextureSelect.value = previousName;
    }
    replaceBfresButton.disabled = bfresTools.hidden || !bfresReplacementInput.files?.length;
    replaceBfresPngButton.disabled = bfresTools.hidden || !bfresPngReplacementInput.files?.length;
    renderBfresModels(selected, analysis);
    const bntxTextures = analysis.format === "BNTX texture container"
      ? (analysis.metadata?.textures || []).filter((texture) =>
        texture.subresources?.length > 0 &&
        texture.subresources.some((subresource) =>
          subresource.mips.some((mip) => Boolean(mip.previewName))))
      : [];
    bntxTools.hidden = !bntxTextures.length;
    ctrBflimTools.hidden = analysis.format !== "BFLIM · Nintendo 3DS";
    replaceCtrBflimButton.disabled = ctrBflimTools.hidden || !ctrBflimReplacementInput.files?.length;
    cafeBflimTools.hidden = analysis.format !== "BFLIM · Wii U";
    replaceCafeBflimButton.disabled = cafeBflimTools.hidden || !cafeBflimReplacementInput.files?.length;
    if (!bntxTools.hidden) {
      const previousName = bntxTextureSelect.value;
      bntxTextureSelect.replaceChildren();
      for (const texture of bntxTextures) {
        const option = document.createElement("option");
        option.value = String(texture.index);
        option.textContent = `${texture.name} · ${texture.width}×${texture.height} · ${texture.format}`;
        bntxTextureSelect.append(option);
      }
      if (bntxTextures.some((texture) => String(texture.index) === previousName)) bntxTextureSelect.value = previousName;
    }
    refreshBntxSubresourceSelector(analysis);
    refreshBntxMipSelector(analysis);
    replaceBntxButton.disabled = bntxTools.hidden || !bntxReplacementInput.files?.length;
    updateBntxPngReplacementState();
    ddsTools.hidden = analysis.format !== "DDS texture";
    renderByamlTools(analysis);
    renderPtclTools(analysis);
    renderBcsvTools(analysis);
    renderKclTools(analysis);
    renderAampTools(analysis);
    renderBsonTools(analysis);
    renderFseqTools(analysis);
    renderMsbtTools(analysis);
    renderMsbpTools(analysis);
    renderCafeTools(analysis);
    renderFlanTools(analysis);
    renderFontTools(analysis);
    renderMapbinTools(analysis);
    renderFamilyTools(analysis);
    renderArchiveEditTools();
    metadataPane.textContent = analysis.inspectionError
      ? `Inspection stopped: ${analysis.inspectionError}\n\nThe original file is still available to download.`
      : safeJsonPreview(asJson(analysis.metadata || {}));
    renderPreview(selected);
  }

  function renderRawHexEditor(node) {
    const isContainer = Boolean(node && (
      isRebuildableArchive(node) || node.children?.length || node.analysis?.entries?.length ||
      node.analysis?.format === "GameCube ISO / GCM"
    ));
    const parentArchive = node?.parent ? findRebuildableArchive(node.parent) : null;
    rawHexTools.hidden = !node || isContainer || (node.parent && !parentArchive);
    if (rawHexTools.hidden) {
      rawHexApply.disabled = true;
      return;
    }
    const tooLarge = node.data.byteLength > MAX_RAW_HEX_EDIT_BYTES;
    rawHexInput.disabled = tooLarge;
    rawHexApply.disabled = tooLarge;
    rawHexInfo.textContent = tooLarge
      ? `This file is ${formatSwitchBytes(node.data.byteLength)}; manual hex edits are limited to ${MAX_RAW_HEX_EDIT_BYTES.toLocaleString()} bytes. Use a format-specific editor or replace the archive entry instead.`
      : `${node.data.byteLength.toLocaleString()} bytes · fixed-length edits only · the uploaded file remains unchanged until you download the browser copy.`;
    if (rawHexSourceNode !== node || rawHexSourceBytes !== node.data) {
      rawHexInput.value = tooLarge ? "" : formatSwitchHexEditorInput(node.data);
      rawHexSourceNode = node;
      rawHexSourceBytes = node.data;
    }
  }

  async function analyzeNode(node) {
    if (node.analysis) return node.analysis;
    if (node.analysisPromise) return node.analysisPromise;
    node.analysisPromise = (async () => {
      try {
        const isGameCubeDiscFile = !node.data && node.lazyFileHandle &&
          [".iso", ".gcm"].includes(extensionOf(node.name));
        const data = isGameCubeDiscFile ? node.lazyFileHandle : await ensureNodeData(node);
        const inspectOptions = {};
        if (!isGameCubeDiscFile && data instanceof Uint8Array && magicOf(data).startsWith("AKPK")) {
          inspectOptions.companionBanks = [];
          for (const candidate of flattenNodes(roots)) {
            if (candidate.isDirectory) continue;
            if (candidate === node || extensionOf(candidate.name) !== ".bnk") continue;
            try {
              inspectOptions.companionBanks.push({ data: await ensureNodeData(candidate) });
            } catch (error) {
              setStatus(`${candidate.name}: companion bank could not be read: ${error instanceof Error ? error.message : String(error)}`, "neutral");
            }
          }
        }
        const result = await inspectSwitchFile(data, node.name, (message) => setStatus(message), inspectOptions);
        node.analysis = result;
        const isGameCubeDisc = result.format === "GameCube ISO / GCM";
        const allEntries = isGameCubeDisc ? (result.entries || []) : childEntries(result.entries || []);
        const room = Math.max(0, MAX_NODES - flattenNodes(roots).length);
        for (const entry of allEntries.slice(0, room)) {
          const relativePath = isGameCubeDisc ? entry.path : entry.name;
          const path = `${node.path}/${relativePath}`;
          const child = makeNode(
            isGameCubeDisc ? null : entry.data,
            isGameCubeDisc ? relativePath.split("/").at(-1) : entry.name.split("/").pop(),
            path,
            node,
          );
          if (isGameCubeDisc) {
            child.byteSize = entry.size;
            child.readOnlySource = true;
            child.lazyFileRange = {
              file: node.lazyFileHandle,
              offset: entry.sourceOffset,
              size: entry.size,
            };
          }
          node.children.push(child);
        }
        if (allEntries.length > room) {
          setStatus(`${result.format}: showing ${room.toLocaleString()} of ${allEntries.length.toLocaleString()} entries; narrow the archive or folder to browse more.`, "neutral");
        } else if (result.warnings?.length) {
          setStatus(`${result.format}: ${result.warnings.join(" ")}`, "neutral");
        } else {
          setStatus(`${result.format}: inspection complete.`, "success");
        }
        renderTree();
        return result;
      } catch (error) {
        node.inspectionError = error instanceof Error ? error.message : String(error);
        node.analysis = {
          format: "Raw / inspection issue",
          metadata: {
            file: node.name,
            size: formatSwitchBytes(node.byteSize),
            signature: Array.from((node.data || new Uint8Array()).subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join(" "),
          },
          inspectionError: node.inspectionError,
        };
        setStatus(`${node.name}: ${node.inspectionError}`, "error");
        renderTree();
        return node.analysis;
      } finally {
        node.analysisPromise = null;
      }
    })();
    return node.analysisPromise;
  }

  async function selectNode(node) {
    clearPreview();
    if (node?.isDirectory) {
      node.isExpanded = !node.isExpanded;
      renderTree();
      return;
    }
    archiveReplacementInput.value = "";
    if (!openTabs.includes(node)) openTabs.push(node);
    selected = node;
    for (let parent = node.parent; parent; parent = parent.parent) parent.isExpanded = true;
    renderOpenTabs();
    updatePatchControls();
    renderTree();
    setStatus(`Inspecting ${node.path}…`);
    await analyzeNode(node);
    if (node.children.length) node.isExpanded = true;
    renderTree();
    setTab("preview");
    renderDetails();
  }

  async function showNodeDiff(node) {
    await selectNode(node);
    const modified = project.state.modified.get(node.path)?.bytes;
    if (!modified) {
      setStatus("This file has no saved project edit to compare with its original.", "neutral");
      return;
    }
    const original = node.originalData || new Uint8Array();
    try {
      const [originalAnalysis, modifiedAnalysis] = await Promise.all([
        inspectSwitchFile(original, node.name),
        inspectSwitchFile(modified, node.name),
      ]);
      const semantic = diffSwitchAnalyses(originalAnalysis, modifiedAnalysis);
      if (semantic) {
        const valueText = (value) => {
          const text = JSON.stringify(value);
          return text === undefined ? String(value) : text.length > 180 ? `${text.slice(0, 177)}…` : text;
        };
        const output = [
          `${node.path}`,
          `${semantic.kind === "archive" ? "Archive path" : "Structured value"} changes`,
          "",
        ];
        for (const change of semantic.changes) {
          if (semantic.kind === "archive") {
            if (change.type === "added") output.push(`+ ${change.path} (${change.afterBytes ?? "?"} bytes)`);
            else if (change.type === "removed") output.push(`- ${change.path} (${change.beforeBytes ?? "?"} bytes)`);
            else output.push(`~ ${change.path} (${change.beforeBytes ?? "?"} → ${change.afterBytes ?? "?"} bytes)`);
          } else {
            const before = valueText(change.before);
            const after = valueText(change.after);
            if (change.type === "added") output.push(`+ ${change.path}: ${after}`);
            else if (change.type === "removed") output.push(`- ${change.path}: ${before}`);
            else output.push(`~ ${change.path}: ${before} → ${after}`);
          }
        }
        if (!semantic.changes.length) output.push("No logical differences.");
        if (semantic.truncated) output.push("\nSemantic diff clipped after 500 changes.");
        previewImage.hidden = true;
        previewText.hidden = false;
        previewText.textContent = output.join("\n");
        setTab("preview");
        setStatus(
          semantic.changes.length
            ? `Showing ${semantic.changes.length} semantic change${semantic.changes.length === 1 ? "" : "s"} against the untouched source.`
            : "No logical differences; the binary encoding may still differ.",
          "success",
        );
        return;
      }
    } catch {
      // Unsupported or malformed values retain the existing byte-level fallback.
    }
    const limit = Math.max(original.length, modified.length);
    const ranges = [];
    let start = -1;
    for (let offset = 0; offset < limit; offset += 1) {
      const changed = original[offset] !== modified[offset];
      if (changed && start < 0) start = offset;
      if (!changed && start >= 0) {
        ranges.push([start, offset]);
        start = -1;
        if (ranges.length >= 500) break;
      }
    }
    if (start >= 0 && ranges.length < 500) ranges.push([start, limit]);
    const output = [`${node.path}`, `Original: ${original.length} bytes · Modified: ${modified.length} bytes`, ""];
    for (const [from, to] of ranges) {
      const end = Math.min(to, from + 32);
      const before = Array.from(original.subarray(from, end), (byte) => byte.toString(16).padStart(2, "0")).join(" ");
      const after = Array.from(modified.subarray(from, end), (byte) => byte.toString(16).padStart(2, "0")).join(" ");
      output.push(`@ 0x${from.toString(16).padStart(8, "0")} (${to - from} changed byte${to - from === 1 ? "" : "s"})`);
      output.push(`- ${before}${to - from > 32 ? " …" : ""}`);
      output.push(`+ ${after}${to - from > 32 ? " …" : ""}`);
    }
    if (!ranges.length) output.push("No byte differences.");
    if (ranges.length >= 500) output.push("\nDiff clipped after 500 changed ranges.");
    previewImage.hidden = true;
    previewText.hidden = false;
    previewText.textContent = output.join("\n");
    setTab("preview");
    setStatus(`Showing ${ranges.length} changed byte range${ranges.length === 1 ? "" : "s"} against the untouched source.`, "success");
  }

  async function batchExportArchiveAssets(rootNode, kind) {
    if (!window.JSZip) throw new Error("The bundled ZIP library is unavailable.");
    if (!["textures", "audio", "models"].includes(kind)) throw new Error(`Unsupported batch export type: ${kind}.`);
    const stack = [rootNode];
    const usedPaths = new Set();
    const results = [];
    const outputFiles = [];
    let outputBytes = 0;

    const addFile = (node, name, data) => {
      if (!(data instanceof Uint8Array) || !data.byteLength) return null;
      const relativeNodePath = node === rootNode ? "" : node.path.slice(rootNode.path.length + 1);
      const parts = `${relativeNodePath}/${name}`.split("/")
        .filter((part) => part && part !== "." && part !== "..")
        .map((part) => part.replace(/[\\:*?"<>|\u0000-\u001f]/g, "_"));
      if (!parts.length) return;
      let path = parts.join("/");
      const base = path.replace(/\.[^.]+$/, "");
      const suffix = path.slice(base.length);
      let duplicate = 2;
      while (usedPaths.has(path.toLocaleLowerCase("en-US"))) {
        path = `${base}-${duplicate}${suffix}`;
        duplicate += 1;
      }
      if (outputBytes + data.byteLength > MAX_BATCH_EXPORT_BYTES) {
        throw new RangeError("Decoded batch assets exceed the 256 MiB ZIP export limit.");
      }
      usedPaths.add(path.toLocaleLowerCase("en-US"));
      outputBytes += data.byteLength;
      const output = { sourcePath: node.path, path, data };
      outputFiles.push(output);
      return output;
    };

    while (stack.length) {
      const node = stack.pop();
      const outputStart = outputFiles.length;
      try {
        const analysis = await analyzeNode(node);
        if (kind === "textures") {
          if (analysis.format === "BFRES resource") {
            const files = await decodeAllBfresTexturePngs(analysis, gtxConverter);
            for (const file of files) addFile(node, file.name, file.data);
          } else {
            for (const entry of analysis.entries || []) {
              const data = entry.data;
              if (data instanceof Uint8Array && data[0] === 0x89
                && textDecoder.decode(data.subarray(1, 4)) === "PNG") {
                addFile(node, entry.name, data);
              }
            }
          }
        } else if (kind === "audio") {
          const sources = isNintendoAudio(node.data)
            ? [{ name: node.name, data: node.data }]
            : [];
          for (const entry of sources) {
            const { wav } = nintendoAudioToWav(entry.data);
            addFile(node, `${entry.name.replace(/\.[^.]+$/, "")}.wav`, wav);
          }
        } else if (kind === "models" && analysis.format === "BFRES resource") {
          const parsed = readBfresModels(node.data);
          for (const model of parsed.models) {
            addFile(node, `${model.name}.glb`, bfresModelsToGlb(parsed, { modelName: model.name }));
          }
        }
        const outputs = outputFiles.slice(outputStart);
        results.push(outputs.length
          ? { sourcePath: node.path, status: "exported", outputs: outputs.map(({ path, data }) => ({ path, bytes: data.byteLength })) }
          : { sourcePath: node.path, status: "skipped", reason: `No supported ${kind} assets were found in this item.` });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const outputs = outputFiles.slice(outputStart);
        results.push({
          sourcePath: node.path,
          status: outputs.length ? "partial" : "failed",
          ...(outputs.length ? { outputs: outputs.map(({ path, data }) => ({ path, bytes: data.byteLength })) } : {}),
          reason: detail,
        });
      }
      stack.push(...node.children.slice().reverse());
    }

    if (!outputFiles.length) {
      const failure = results.find((item) => item.status === "failed" || item.status === "partial");
      const detail = failure ? ` ${failure.sourcePath}: ${failure.reason}` : "";
      throw new Error(`No supported ${kind} assets were found in this archive.${detail}`);
    }
    let reportPath = "__woollytools-export-report.json";
    let reportSuffix = 2;
    while (usedPaths.has(reportPath.toLocaleLowerCase("en-US"))) {
      reportPath = `__woollytools-export-report-${reportSuffix}.json`;
      reportSuffix += 1;
    }
    const failures = results.filter((item) => item.status === "failed" || item.status === "partial");
    const skipped = results.filter((item) => item.status === "skipped");
    const { bytes } = await createBatchExportArchive({
      Zip: window.JSZip,
      kind,
      source: rootNode.path,
      reportFile: reportPath,
      outputs: outputFiles,
      items: results,
    });
    const stem = rootNode.name.replace(/\.[^.]+$/, "") || "archive";
    downloadBlob(`${stem}.${kind}.zip`, bytes, "application/zip");
    const warning = failures.length
      ? ` ${failures.length} item(s) failed or exported partially; first issue: ${failures[0].sourcePath}: ${failures[0].reason}`
      : "";
    const skippedNote = skipped.length ? ` ${skipped.length} item(s) had no supported ${kind} asset.` : "";
    setStatus(
      `Exported ${outputFiles.length} ${kind} file(s) as a local ZIP; per-item results are in ${reportPath}.${skippedNote}${warning}`,
      failures.length || skipped.length ? "neutral" : "success",
    );
  }

  async function addFiles(fileList, { selectFirst = true } = {}) {
    const files = [...fileList];
    if (!files.length) return;
    const folderPath = files.find((file) => file.webkitRelativePath)?.webkitRelativePath;
    const folderRootName = folderPath?.replace(/\\/g, "/").split("/")[0] || "";
    if (folderPath) {
      sourceFolderLabel = folderRootName || sourceFolderLabel;
      savedSourceFolderLabel = sourceFolderLabel;
    }
    const accepted = [];
    for (const file of files) {
      if (!file.size) {
        setStatus(`${file.name} is empty and was not opened.`, "error");
        continue;
      }
      const isGameCubeDisc = [".iso", ".gcm"].includes(extensionOf(file.name));
      if (file.size > MAX_FILE_BYTES && !isGameCubeDisc) {
        setStatus(`${file.name} is ${formatSwitchBytes(file.size)}; the browser workbench limit is ${formatSwitchBytes(MAX_FILE_BYTES)} per file.`, "error");
        continue;
      }
      if (flattenNodes(roots).length + accepted.length >= MAX_NODES) {
        setStatus("The file list reached the browser workbench limit.", "error");
        break;
      }
      accepted.push(file);
    }
    let acceptedNodes;
    if (folderRootName) {
      try {
        const folderRoot = buildSourceFolderTree(accepted, folderRootName);
        const currentNodeCount = flattenNodes(roots).length;
        if (currentNodeCount + flattenNodes([folderRoot]).length > MAX_NODES) {
          throw new RangeError(`The selected folder exceeds the ${MAX_NODES.toLocaleString()}-item browser workbench limit after its folders are included.`);
        }
        roots.push(folderRoot);
        acceptedNodes = flattenNodes([folderRoot]).filter((node) => !node.isDirectory);
      } catch (error) {
        setStatus(`Could not index the selected folder: ${error instanceof Error ? error.message : String(error)}`, "error");
        return;
      }
    } else {
      acceptedNodes = accepted.map((file) => makeNode(null, file.name, file.name, null, file));
      roots.push(...acceptedNodes);
    }
    if (folderPath) updateProjectPanel();
    for (const node of acceptedNodes) {
      if (!/resourcetable|\.rstb$|\.restbl$/i.test(node.path)) continue;
      try {
        const data = await ensureNodeData(node);
        const magic = String.fromCharCode(...data.subarray(0, 6));
        if (magic === "RSTB" || magic === "RESTBL") {
          project.setResourceTableSource(node.path, data);
          projectNameInput.dataset.resourceTable = node.path;
          setStatus(`Found ${magic} at ${node.path}; its allocations will be refreshed when exporting this mod.`, "success");
        }
      } catch (error) {
        setStatus(`${node.path} looks like a resource size table but could not be read: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    }
    if (acceptedNodes.length) {
      renderTree();
      const sourceDetail = folderRootName ? ` from ${folderRootName} across its original folders` : "";
      setStatus(`Indexed ${acceptedNodes.length} file${acceptedNodes.length === 1 ? "" : "s"}${sourceDetail} without reading their contents. Select a file to inspect it.`, "success");
      if (selectFirst) await selectNode(acceptedNodes[0]);
    }
  }

  filesInput.addEventListener("change", () => {
    void addFiles(filesInput.files, { selectFirst: true });
    filesInput.value = "";
  });
  folderInput.addEventListener("change", () => {
    void addFiles(folderInput.files, { selectFirst: false });
    folderInput.value = "";
  });
  searchInput.addEventListener("input", renderTree);
  const setSplitWidth = (clientX) => {
    const workspace = root;
    const bounds = workspace.getBoundingClientRect();
    const maximum = Math.max(245, bounds.width - 356);
    const width = Math.min(maximum, Math.max(245, clientX - bounds.left));
    workspace.style.setProperty("--switch-sidebar-width", `${width}px`);
    splitter.setAttribute("aria-valuemin", "245");
    splitter.setAttribute("aria-valuemax", String(Math.round(maximum)));
    splitter.setAttribute("aria-valuenow", String(Math.round(width)));
  };
  const syncSplitWidthToViewport = () => {
    if (!splitter.getClientRects().length) return;
    const bounds = root.getBoundingClientRect();
    const current = Number.parseFloat(getComputedStyle(root).getPropertyValue("--switch-sidebar-width")) || 310;
    setSplitWidth(bounds.left + current);
  };
  syncSplitWidthToViewport();
  window.addEventListener("resize", syncSplitWidthToViewport);
  splitter.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    splitter.setPointerCapture(event.pointerId);
    setSplitWidth(event.clientX);
  });
  splitter.addEventListener("pointermove", (event) => {
    if (splitter.hasPointerCapture(event.pointerId)) setSplitWidth(event.clientX);
  });
  splitter.addEventListener("keydown", (event) => {
    const bounds = root.getBoundingClientRect();
    const current = Number.parseFloat(getComputedStyle(root).getPropertyValue("--switch-sidebar-width")) || 310;
    if (event.key === "Home") {
      event.preventDefault();
      setSplitWidth(bounds.left + 245);
    } else if (event.key === "End") {
      event.preventDefault();
      setSplitWidth(bounds.right - 350);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      setSplitWidth(bounds.left + current + (event.key === "ArrowLeft" ? -16 : 16));
    }
  });
  const closeContextMenu = (restoreFocus = false) => {
    if (contextMenu.hidden) return;
    contextMenu.hidden = true;
    if (restoreFocus) {
      if (!focusTreeNode(contextMenuNode)) contextMenuInvoker?.focus();
    }
    contextMenuInvoker = null;
    contextMenuNode = null;
  };
  function showNodeContextMenu(node, x, y, invoker) {
    contextMenuNode = node;
    contextMenuInvoker = findTreeItem(node) || invoker || null;
    contextMenu.setAttribute("aria-label", `Actions for ${node.name}`);
    contextMenu.replaceChildren();
    const actions = node.isDirectory
      ? [
        [node.isExpanded ? "Collapse folder" : "Expand folder", () => {
          node.isExpanded = !node.isExpanded;
          renderTree();
        }],
        ...(!node.sourceRoot
          ? [["Copy relative folder path", () => navigator.clipboard.writeText(node.path)]]
          : []),
      ]
      : [
        ["Open in tab", () => void selectNode(node)],
        ["Download / Save As…", async () => downloadBlob(node.name, await ensureNodeData(node))],
        ["Copy relative path", () => navigator.clipboard.writeText(node.path)],
        ["Copy CRC32", async () => navigator.clipboard.writeText(crc32(await ensureNodeData(node)).toString(16).padStart(8, "0").toUpperCase())],
        ["Copy SARC 0x65 hash", () => {
          const archive = findRebuildableArchive(node.parent);
          const archivePath = archive ? node.path.slice(archive.path.length + 1) : node.name;
          return navigator.clipboard.writeText(sarcNameHash(archivePath).toString(16).padStart(8, "0").toUpperCase());
        }],
      ];
    if (node.isDirectory) {
      for (const [label, action] of actions) {
        const item = document.createElement("button");
        item.type = "button";
        item.setAttribute("role", "menuitem");
        item.textContent = label;
        item.addEventListener("click", async () => {
          closeContextMenu();
          try {
            await action();
            if (label.startsWith("Copy")) setStatus(`${label.replace("Copy ", "")} copied.`, "success");
          } catch (error) {
            setStatus(`Could not complete “${label}”: ${error instanceof Error ? error.message : String(error)}`, "error");
          }
          if (!focusTreeNode(node)) focusTreeNode(node.parent);
        });
        contextMenu.append(item);
      }
      contextMenu.hidden = false;
      const menuBounds = contextMenu.getBoundingClientRect();
      const position = positionSwitchContextMenu({
        x, y, width: menuBounds.width, height: menuBounds.height,
        viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
      });
      contextMenu.style.left = `${position.left}px`;
      contextMenu.style.top = `${position.top}px`;
      contextMenu.querySelector("button")?.focus();
      return;
    }
    if (project.state.modified.has(node.path)) {
      actions.push(["View Diff vs. Original", () => showNodeDiff(node)]);
      actions.push(["Revert to original", () => revertProjectFile(node.path)]);
    }
    const parentArchive = node.parent ? findRebuildableArchive(node.parent) : null;
    if (parentArchive) {
      actions.push(["Replace File…", async () => {
        await selectNode(node);
        renderArchiveEditTools();
        contextReplacePending = true;
        archiveReplacementInput.value = "";
        archiveReplacementInput.click();
      }]);
      actions.push(["Rename inside archive…", async () => {
        const oldPath = node.path.slice(parentArchive.path.length + 1);
        const newPath = window.prompt("New path inside the archive:", oldPath);
        if (newPath === null || !newPath.trim()) return;
        const entry = renameSwitchArchiveEntry(parentArchive.analysis, oldPath, newPath);
        syncArchiveNode(parentArchive);
        propagateArchiveToTop(parentArchive);
        recordArchiveHistory(parentArchive);
        renderTree();
        const renamed = flattenNodes(roots).find((candidate) => candidate.path === `${parentArchive.path}/${entry.path}`);
        if (renamed) await selectNode(renamed);
        setStatus(`Renamed ${oldPath} to ${entry.path}. Rebuild the top-level archive to export the change.`, "success");
      }]);
      actions.push(["Delete from archive…", async () => {
        const relativePath = node.path.slice(parentArchive.path.length + 1);
        if (!window.confirm(`Delete ${relativePath} from ${parentArchive.name}? The source file will remain unchanged.`)) return;
        const index = parentArchive.analysis.entries.findIndex((entry) => (entry.path || entry.name) === relativePath);
        if (index < 0) throw new Error(`Could not find ${relativePath} in the archive.`);
        parentArchive.analysis.entries = parentArchive.analysis.entries.filter((_, entryIndex) => entryIndex !== index);
        syncArchiveNode(parentArchive);
        propagateArchiveToTop(parentArchive);
        recordArchiveHistory(parentArchive);
        renderTree();
        await selectNode(parentArchive);
        setStatus(`Deleted ${relativePath} from the in-memory archive copy. Rebuild the top-level archive to export the change.`, "success");
      }]);
    }
    const canBatchExport = node.children.length > 0
      || /\.(?:sarc|szs|gfa|bea|u8|darc|rarc|bars|bfgrp|bfsar|bfres|bntx|gtx|bflim|bffnt|ptcl)$/i.test(node.name);
    if (isRebuildableArchive(node)) {
      actions.push(["Add file into archive…", async () => {
        await selectNode(node);
        renderArchiveEditTools();
        contextAddPending = true;
        archiveAddFiles.value = "";
        archiveAddFiles.click();
      }]);
      actions.push(["Save native archive…", async () => {
        await selectNode(node);
        renderArchiveEditTools();
        rebuildArchiveButton.click();
      }]);
    }
    if (canBatchExport) {
      actions.push(["Batch export textures (PNG)", () => batchExportArchiveAssets(node, "textures")]);
      actions.push(["Batch export audio (WAV)", () => batchExportArchiveAssets(node, "audio")]);
      actions.push(["Batch export models (GLB)", () => batchExportArchiveAssets(node, "models")]);
    }
    if (node.children.length) actions.push([
      node.isExpanded ? "Collapse" : "Expand",
      () => { node.isExpanded = !node.isExpanded; renderTree(); },
    ]);
    for (const [label, action] of actions) {
      const item = document.createElement("button");
      item.type = "button";
      item.setAttribute("role", "menuitem");
      item.textContent = label;
      item.addEventListener("click", async () => {
        closeContextMenu();
        try {
          await action();
          if (label.startsWith("Copy")) setStatus(`${label.replace("Copy ", "")} copied.`, "success");
        } catch (error) {
          setStatus(`Could not complete “${label}”: ${error instanceof Error ? error.message : String(error)}`, "error");
        }
        if (!focusTreeNode(node)) focusTreeNode(node.parent);
      });
      contextMenu.append(item);
    }
    contextMenu.hidden = false;
    const menuBounds = contextMenu.getBoundingClientRect();
    const position = positionSwitchContextMenu({
      x,
      y,
      width: menuBounds.width,
      height: menuBounds.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
    contextMenu.style.left = `${position.left}px`;
    contextMenu.style.top = `${position.top}px`;
    contextMenu.querySelector("button")?.focus();
  }
  tree.addEventListener("contextmenu", (event) => {
    const row = event.target.closest(".switch-tree-row");
    const node = row && flattenNodes(roots).find((candidate) => candidate.id === row.dataset.nodeId);
    if (!node) return;
    event.preventDefault();
    showNodeContextMenu(node, event.clientX, event.clientY, event.target.closest('[role="treeitem"]'));
  });
  contextMenu.addEventListener("keydown", (event) => {
    const items = [...contextMenu.querySelectorAll('[role="menuitem"]')];
    const currentIndex = items.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      closeContextMenu(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const offset = event.key === "ArrowDown" ? 1 : -1;
      items[(currentIndex + offset + items.length) % items.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "Tab") {
      closeContextMenu(true);
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (!contextMenu.contains(event.target)) closeContextMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !contextMenu.hidden) {
      event.preventDefault();
      closeContextMenu(true);
    }
    if (!commandDialog.open && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      closeContextMenu();
      commandDialog.showModal();
      commandSearch.setAttribute("aria-expanded", "true");
      commandSearch.value = "";
      renderCommandResults();
      commandSearch.focus();
    }
  });
  let commandSelection = 0;
  function renderCommandResults() {
    const matches = rankSwitchFiles(flattenNodes(roots).filter((node) => !node.isDirectory), commandSearch.value, 30);
    commandSelection = Math.min(commandSelection, Math.max(0, matches.length - 1));
    commandResults.replaceChildren();
    matches.forEach((node, index) => {
      const option = document.createElement("button");
      option.type = "button";
      option.setAttribute("role", "option");
      option.id = `switch-command-option-${index}`;
      option.setAttribute("aria-selected", String(index === commandSelection));
      const name = document.createElement("span");
      name.textContent = node.name;
      const path = document.createElement("small");
      path.textContent = node.path;
      option.append(name, path);
      option.addEventListener("click", () => {
        commandDialog.close();
        void selectNode(node);
      });
      commandResults.append(option);
    });
    const activeOption = commandResults.querySelector(`#switch-command-option-${commandSelection}`);
    if (activeOption) commandSearch.setAttribute("aria-activedescendant", activeOption.id);
    else commandSearch.removeAttribute("aria-activedescendant");
  }
  commandDialog.addEventListener("close", () => {
    commandSearch.setAttribute("aria-expanded", "false");
    commandSearch.removeAttribute("aria-activedescendant");
  });
  commandSearch.addEventListener("input", () => {
    commandSelection = 0;
    renderCommandResults();
  });
  commandSearch.addEventListener("keydown", (event) => {
    const options = [...commandResults.querySelectorAll("button")];
    if (event.key === "Escape") commandDialog.close();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!options.length) return;
      commandSelection = (commandSelection + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length;
      renderCommandResults();
      commandResults.querySelectorAll("button")[commandSelection]?.scrollIntoView({ block: "nearest" });
    }
    if (event.key === "Enter") options[commandSelection]?.click();
  });
  root.querySelector("#switchExpandAll").addEventListener("click", () => {
    for (const node of flattenNodes(roots)) if (node.children.length) node.isExpanded = true;
    renderTree();
  });
  root.querySelector("#switchCollapseAll").addEventListener("click", () => {
    for (const node of flattenNodes(roots)) node.isExpanded = false;
    renderTree();
  });
  for (const button of tabButtons) button.addEventListener("click", () => setTab(button.dataset.switchTab));
  archiveReplacementInput.addEventListener("change", renderArchiveEditTools);
  const updateAddArchiveControls = () => {
    const files = [...(archiveAddFiles.files || []), ...(archiveAddFolder.files || [])];
    const hasFolderPaths = files.some((file) => file.webkitRelativePath);
    const autoPath = archiveAddPath.dataset.autoPath || "";
    if (autoPath && archiveAddPath.value === autoPath) archiveAddPath.value = "";
    archiveAddPath.dataset.autoPath = "";
    if (!archiveAddPath.value.trim() && files.length === 1 && !hasFolderPaths) {
      archiveAddPath.value = files[0].name;
      archiveAddPath.dataset.autoPath = files[0].name;
    }
    renderArchiveEditTools();
  };
  archiveAddFiles.addEventListener("change", updateAddArchiveControls);
  archiveAddFolder.addEventListener("change", updateAddArchiveControls);
  archiveReplaceExisting.addEventListener("change", renderArchiveEditTools);
  nestedArchivePathFilter.addEventListener("input", renderArchiveEditTools);
  renameNestedSourcePrefix.addEventListener("input", renderArchiveEditTools);
  renameNestedDestinationPrefix.addEventListener("input", renderArchiveEditTools);
  archiveAddPath.addEventListener("input", () => {
    archiveAddPath.dataset.autoPath = "";
    renderArchiveEditTools();
  });
  archiveRenamePath.addEventListener("input", renderArchiveEditTools);
  archiveReplacementInput.addEventListener("change", () => {
    if (!contextReplacePending) return;
    contextReplacePending = false;
    if (archiveReplacementInput.files?.length) replaceArchiveEntryButton.click();
  });
  archiveReplacementInput.addEventListener("cancel", () => { contextReplacePending = false; });
  archiveAddFiles.addEventListener("change", () => {
    if (!contextAddPending) return;
    contextAddPending = false;
    if (archiveAddFiles.files?.length) addArchiveEntryButton.click();
  });
  archiveAddFiles.addEventListener("cancel", () => { contextAddPending = false; });
  replaceArchiveEntryButton.addEventListener("click", async () => {
    const target = selected;
    const archive = target?.parent ? findRebuildableArchive(target.parent) : null;
    const file = archiveReplacementInput.files?.[0];
    if (!archive || !target || !file) return;
    if (file.size > MAX_FILE_BYTES) {
      setStatus("The replacement file exceeds the 512 MiB browser limit.", "error");
      return;
    }
    try {
      const relativePath = target.path.slice(archive.path.length + 1);
      const entryIndex = archive.analysis.entries.findIndex((entry) => (entry.path || entry.name) === relativePath);
      if (entryIndex < 0) throw new Error(`Could not find ${relativePath} in the parent archive.`);
      const data = new Uint8Array(await file.arrayBuffer());
      const entry = archive.analysis.entries[entryIndex];
      archive.analysis.entries = archive.analysis.entries.map((current, index) =>
        index === entryIndex ? { ...current, data, size: data.length } : current);
      target.data = data;
      target.analysis = null;
      target.children = [];
      syncArchiveNode(archive);
      propagateArchiveToTop(archive);
      recordArchiveHistory(archive);
      const replacedName = relativePath;
      archiveReplacementInput.value = "";
      renderTree();
      if (selected === target) await selectNode(target);
      setStatus(`Replaced ${replacedName}. Nested parent archives were updated in memory; rebuild the top-level archive to download them.`, "success");
    } catch (error) {
      setStatus(`Archive replacement failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      renderArchiveEditTools();
    }
  });
  addArchiveEntryButton.addEventListener("click", async () => {
    const archive = findRebuildableArchive(selected);
    const files = [...(archiveAddFiles.files || []), ...(archiveAddFolder.files || [])];
    if (!archive || !files.length) return;
    if (files.some((file) => file.size > MAX_FILE_BYTES)) {
      setStatus("At least one selected file exceeds the 512 MiB browser limit.", "error");
      return;
    }
    try {
      const enteredPath = archiveAddPath.value.trim().replace(/\\/g, "/");
      const folderImport = files.some((file) => file.webkitRelativePath);
      const exactSinglePath = files.length === 1 && !folderImport && enteredPath && !enteredPath.endsWith("/");
      const folderPrefix = exactSinglePath ? "" : enteredPath.replace(/\/+$/, "");
      const additions = await Promise.all(files.map(async (file) => {
        let relativePath = file.name;
        if (file.webkitRelativePath) {
          const segments = file.webkitRelativePath.replace(/\\/g, "/").split("/");
          relativePath = segments.slice(1).join("/");
          if (!relativePath) throw new Error(`Could not determine a relative path for ${file.name}.`);
        } else if (exactSinglePath) {
          relativePath = enteredPath;
        }
        const path = folderPrefix ? `${folderPrefix}/${relativePath}` : relativePath;
        const data = new Uint8Array(await file.arrayBuffer());
        return { path, data };
      }));
      const replacing = archiveReplaceExisting.checked;
      if (replacing && !window.confirm(
        `Replace ${additions.length.toLocaleString()} archive files at matching paths? You can undo this edit.`,
      )) return;
      archive.analysis.entries = replacing
        ? replaceSwitchArchiveEntries(archive.analysis, additions)
        : addSwitchArchiveEntries(archive.analysis, additions);
      syncArchiveNode(archive);
      propagateArchiveToTop(archive);
      recordArchiveHistory(archive);
      const addedCount = additions.length;
      archiveAddPath.value = "";
      archiveAddFiles.value = "";
      archiveAddFolder.value = "";
      renderTree();
      await selectNode(archive);
      setStatus(`${replacing ? "Replaced" : "Added"} ${addedCount.toLocaleString()} file${addedCount === 1 ? "" : "s"}. Nested parent archives were updated in memory; rebuild the top-level archive to download them.`, "success");
    } catch (error) {
      setStatus(`Adding archive file failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      renderArchiveEditTools();
    }
  });
  renameArchiveEntryButton.addEventListener("click", async () => {
    const target = selected;
    const archive = target?.parent ? findRebuildableArchive(target.parent) : null;
    if (!archive || !target) return;
    const oldPath = target.path.slice(archive.path.length + 1);
    try {
      const entry = renameSwitchArchiveEntry(archive.analysis, oldPath, archiveRenamePath.value);
      const newPath = entry.path;
      syncArchiveNode(archive);
      propagateArchiveToTop(archive);
      recordArchiveHistory(archive);
      renderTree();
      const renamedNode = archive.children.find((child) => child.path === `${archive.path}/${newPath}`);
      if (renamedNode) {
        await selectNode(renamedNode);
        setStatus(`Renamed ${oldPath} to ${newPath}. Nested parent archives were updated in memory; rebuild the top-level archive to download them.`, "success");
      } else {
        await selectNode(archive);
        setStatus(`Renamed ${oldPath} to ${newPath}. It is beyond the visible tree limit; rebuild the parent archive to download the change.`, "success");
      }
    } catch (error) {
      setStatus(`Archive rename failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      renderArchiveEditTools();
    }
  });
  deleteArchiveEntryButton.addEventListener("click", async () => {
    const target = selected;
    const archive = target?.parent ? findRebuildableArchive(target.parent) : null;
    if (!archive || !target) return;
    const relativePath = target.path.slice(archive.path.length + 1);
    const entryIndex = archive.analysis.entries.findIndex((entry) => (entry.path || entry.name) === relativePath);
    if (entryIndex < 0) {
      setStatus(`Could not find ${relativePath} in the parent archive.`, "error");
      return;
    }
    archive.analysis.entries = archive.analysis.entries.filter((_, index) => index !== entryIndex);
    syncArchiveNode(archive);
    propagateArchiveToTop(archive);
    recordArchiveHistory(archive);
    renderTree();
    await selectNode(archive);
    setStatus(`Deleted ${relativePath}. Nested parent archives were updated in memory; rebuild the top-level archive to download them.`, "success");
  });
  deleteMatchingArchiveEntriesButton.addEventListener("click", async () => {
    const archive = findRebuildableArchive(selected);
    const query = nestedArchivePathFilter.value.trim();
    if (!archive || !query) return;
    try {
      const { removed, remaining } = removeSwitchArchiveEntries(archive.analysis.entries, query);
      if (!window.confirm(
        `Delete ${removed.length.toLocaleString()} archive files matching “${query}”? You can undo this edit.`,
      )) return;
      archive.analysis.entries = remaining;
      syncArchiveNode(archive);
      propagateArchiveToTop(archive);
      recordArchiveHistory(archive);
      renderTree();
      await selectNode(archive);
      setStatus(`Deleted ${removed.length.toLocaleString()} matching archive files. Nested parent archives were updated in memory; rebuild the top-level archive to download them.`, "success");
    } catch (error) {
      setStatus(`Could not delete matching archive files: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      renderArchiveEditTools();
    }
  });
  renameMatchingArchiveEntriesButton.addEventListener("click", async () => {
    const archive = findRebuildableArchive(selected);
    const query = nestedArchivePathFilter.value.trim();
    if (!archive || !query) return;
    try {
      const nextEntries = renameSwitchArchiveEntries(
        archive.analysis,
        query,
        renameNestedSourcePrefix.value,
        renameNestedDestinationPrefix.value,
      );
      const renamedCount = nextEntries.filter((entry, index) =>
        entry.path !== archive.analysis.entries[index]?.path).length;
      if (!window.confirm(
        `Rename ${renamedCount.toLocaleString()} archive files under “${renameNestedSourcePrefix.value.trim()}”? You can undo this edit.`,
      )) return;
      archive.analysis.entries = nextEntries;
      syncArchiveNode(archive);
      propagateArchiveToTop(archive);
      recordArchiveHistory(archive);
      renderTree();
      await selectNode(archive);
      setStatus(`Renamed ${renamedCount.toLocaleString()} matching archive files. Nested parent archives were updated in memory; rebuild the top-level archive to download them.`, "success");
    } catch (error) {
      setStatus(`Could not rename matching archive files: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      renderArchiveEditTools();
    }
  });
  rebuildArchiveButton.addEventListener("click", () => {
    if (!isRebuildableArchive(selected)) return;
    try {
      const archive = findTopRebuildableArchive(selected) || selected;
      const rebuilt = rebuildSwitchArchive(archive.analysis);
      if (/SARC|SZS|Yaz0/i.test(rebuilt.format)) {
        const safety = validateSwitchConsoleSafety(rebuilt.bytes, rebuilt.fileName);
        consoleSafetyInfo.dataset.safe = "true";
        consoleSafetyInfo.textContent = `Supported structural checks passed · rebuilt ${safety.format} · ${safety.entryCount} entries · ${safety.checks.join(", ")}. This is not a full game-compatibility guarantee.`;
      }
      const extension = extensionOf(rebuilt.fileName);
      const stem = extension ? rebuilt.fileName.slice(0, -extension.length) : rebuilt.fileName;
      const outputName = `${stem}.rebuilt${extension || ".arc"}`;
      const trackedProject = !archive.parent;
      downloadBlob(outputName, rebuilt.bytes);
      if (trackedProject) recordProjectFile(archive, rebuilt.bytes, "Rebuilt archive");
      else {
        for (let current = archive; current; current = current.parent) current.isDirty = true;
      }
      const rebuildNotes = rebuilt.warnings?.length ? ` ${rebuilt.warnings.join(" ")}` : "";
      const projectNote = trackedProject ? " The modified copy is tracked in Projects." : " This nested export is separate; rebuild the containing game archive to include it in Projects.";
      setStatus(`${rebuilt.format} rebuilt as ${outputName}. The source file remains unchanged.${projectNote}${rebuildNotes}`, "success");
    } catch (error) {
      setStatus(`Archive rebuild failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  archiveUndoButton.addEventListener("click", () => restoreArchiveHistory(-1));
  archiveRedoButton.addEventListener("click", () => restoreArchiveHistory(1));
  downloadOriginal.addEventListener("click", () => {
    if (!selected) return;
    if (selected.data instanceof Uint8Array) downloadBlob(selected.name, selected.data);
    else if (selected.lazyFileHandle) downloadFileSource(selected.name, selected.lazyFileHandle);
  });
  rawHexApply.addEventListener("click", async () => {
    const target = selected;
    if (!target || rawHexApply.disabled) return;
    try {
      const bytes = parseSwitchHexEditorInput(rawHexInput.value, target.data.byteLength);
      const changed = bytes.some((byte, index) => byte !== target.data[index]);
      if (target.parent) {
        const archive = findRebuildableArchive(target.parent);
        if (!archive) throw new Error("The parent resource cannot be rebuilt as a supported archive.");
        const relativePath = target.path.slice(archive.path.length + 1);
        replaceArchiveEntryData(archive, relativePath, bytes);
        target.data = bytes;
        target.analysis = null;
        target.children = [];
        propagateArchiveToTop(archive);
        recordArchiveHistory(archive);
        renderTree();
      } else {
        target.data = bytes;
        target.analysis = null;
        target.children = [];
      }
      target.hexEdited = target.hexEdited || changed;
      await selectNode(target);
      setStatus(changed
        ? `${target.path} updated in this browser copy. The uploaded source stays unchanged; download or rebuild to save the edit.`
        : `No bytes changed in ${target.path}.`, "success");
    } catch (error) {
      setStatus(`Hex edit refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  downloadJson.addEventListener("click", () => {
    if (selected?.analysis?.json) downloadBlob(`${selected.name}.json`, textEncoder.encode(selected.analysis.json), "application/json");
  });
  familySaveButton.addEventListener("click", async () => {
    const target = selected;
    const analysis = target?.analysis;
    const editor = analysis?.familyEditor;
    if (!target || !editor || editor.editable === false || editor.kind === "read-only") return;
    try {
      const value = editor.kind === "nkn" ? familyJson.value : JSON.parse(familyJson.value);
      let rebuilt;
      switch (editor.kind) {
        case "bsmat": rebuilt = encodeBsmat(value); break;
        case "nkn": rebuilt = encodeNknCsv(value); break;
        case "nloc": rebuilt = encodeNloc(value); break;
        case "tphd": rebuilt = encodeTpFileSizeTable(value); break;
        case "map-camera": rebuilt = encodeCourseMapCamera(value); break;
        case "efct": rebuilt = writeEfctEdits(target.data, analysis.efct, value); break;
        case "legacy-layout": rebuilt = rebuildLegacyLayout(target.data, value); break;
        case "legacy-animation": rebuilt = rebuildLegacyAnimation(target.data, value); break;
        default: throw new Error(`No verified rebuild action is registered for ${editor.kind}.`);
      }
      const extension = extensionOf(target.name);
      const stem = extension ? target.name.slice(0, -extension.length) : target.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension}`, rebuilt);
      if (!applied) {
        target.analysis = null;
        target.children = [];
        await selectNode(target);
      }
      setStatus(applied
        ? `${target.name} was rebuilt and applied to the parent archive copy.`
        : `Rebuilt ${target.name} as a separate edited copy; the uploaded source remains unchanged.`, "success");
    } catch (error) {
      setStatus(`${editor.label} refused the edit: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  familyPngInput.addEventListener("change", () => {
    familyReplacePngButton.disabled = familyImageReplace.hidden || !familyPngInput.files?.length;
  });
  familyReplacePngButton.addEventListener("click", async () => {
    const target = selected;
    const analysis = target?.analysis;
    const file = familyPngInput.files?.[0];
    if (!target || !file || !analysis?.familyEditor ||
        !["ctxb", "tex3ds"].includes(analysis.familyEditor.kind)) return;
    let bitmap = null;
    let canvas = null;
    try {
      const pngBytes = new Uint8Array(await file.arrayBuffer());
      const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      if (pngMagic.some((byte, index) => pngBytes[index] !== byte)) throw new Error("The replacement file is not a valid PNG image.");
      bitmap = await createImageBitmap(new Blob([pngBytes], { type: "image/png" }));
      const textureIndex = Number(familyTextureSelect.value || 0);
      const texture = analysis.familyEditor.kind === "ctxb"
        ? analysis.ctxb.textures.find((item) => item.index === textureIndex)
        : analysis.tex3ds;
      if (!texture) throw new Error("Select a texture before replacing it.");
      if (bitmap.width !== texture.width || bitmap.height !== texture.height) {
        throw new Error(`PNG dimensions must match the selected texture (${texture.width} × ${texture.height}).`);
      }
      canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("The browser could not create a local PNG pixel surface.");
      context.drawImage(bitmap, 0, 0);
      const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const rebuilt = analysis.familyEditor.kind === "ctxb"
        ? replaceCtxbTextureFromRgba(target.data, textureIndex, rgba)
        : replaceTex3dsTextureFromRgba(target.data, rgba);
      const extension = extensionOf(target.name);
      const stem = extension ? target.name.slice(0, -extension.length) : target.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension}`, rebuilt);
      if (!applied) {
        target.analysis = null;
        target.children = [];
        await selectNode(target);
      }
      setStatus(applied
        ? `Replaced ${texture.name || `texture ${textureIndex + 1}`} and updated the parent archive copy.`
        : `Replaced ${texture.name || "texture"} in a separate edited copy; the original remains unchanged.`, "success");
    } catch (error) {
      setStatus(`PNG replacement refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      bitmap?.close();
      if (canvas) { canvas.width = 0; canvas.height = 0; }
    }
  });
  familyWemInput.addEventListener("change", () => {
    const parsed = selected?.analysis?.pck;
    familyReplaceWemButton.disabled = !parsed || parsed.metadata.version !== 1 ||
      !parsed.metadata.rebuildSafe || !familyWemInput.files?.length;
  });
  familyReplaceWemButton.addEventListener("click", async () => {
    const target = selected;
    const parsed = target?.analysis?.pck;
    const file = familyWemInput.files?.[0];
    if (!target || !parsed || !file) return;
    try {
      const replacement = new Uint8Array(await file.arrayBuffer());
      const rebuilt = replacePckAudio(target.data, Number(familyPckSoundSelect.value), replacement);
      const extension = extensionOf(target.name) || ".pck";
      const stem = extensionOf(target.name) ? target.name.slice(0, -extension.length) : target.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension}`, rebuilt);
      if (!applied) {
        target.analysis = null;
        target.children = [];
        await selectNode(target);
      }
      setStatus(applied
        ? "The existing PCK sound was replaced in the parent archive copy."
        : "The PCK sound was replaced in a separate rebuilt copy; the source remains unchanged.", "success");
    } catch (error) {
      setStatus(`PCK replacement refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  downloadEntries.addEventListener("click", async () => {
    if (!selected?.analysis?.entries?.length) return;
    if (!window.JSZip) {
      setStatus("ZIP creation is unavailable in this browser session.", "error");
      return;
    }
    try {
      downloadEntries.disabled = true;
      const entries = getSwitchArchiveZipEntries(selected.analysis.entries, zipContentsFilter.value);
      setStatus(`Packaging ${entries.length.toLocaleString()} matching entries…`);
      const zip = new window.JSZip();
      for (const entry of entries) zip.file(entry.path, entry.data, { binary: true });
      const archive = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
      downloadBlob(`${selected.name}.contents.zip`, archive, "application/zip");
      setStatus(`Exported ${entries.length.toLocaleString()} matching entries to ZIP.`, "success");
    } catch (error) {
      setStatus(`ZIP export failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      updateZipExportButton();
    }
  });
  deleteFilteredArchiveEntries.addEventListener("click", async () => {
    if (!isRebuildableArchive(selected)) return;
    const query = zipContentsFilter.value.trim();
    if (!query) return;
    const entries = selected.analysis.entries;
    const matchCount = entries.filter((entry) =>
      String(entry.path || entry.name || "").toLocaleLowerCase().includes(query.toLocaleLowerCase())).length;
    if (!matchCount) return;
    const confirmed = window.confirm(
      `Delete ${matchCount.toLocaleString()} archive entries matching “${query}”? The archive history can undo this edit.`,
    );
    if (!confirmed) return;
    try {
      ensureArchiveHistory(selected);
      const result = removeSwitchArchiveEntries(entries, query);
      selected.analysis.entries = result.remaining;
      syncArchiveNode(selected);
      propagateArchiveToTop(selected);
      recordArchiveHistory(selected);
      renderTree();
      await selectNode(selected);
      setStatus(`Deleted ${result.removed.length.toLocaleString()} matching archive entries. Use Undo archive edit to restore them.`, "success");
    } catch (error) {
      setStatus(`Could not delete matching archive entries: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      updateZipExportButton();
      renderArchiveEditTools();
    }
  });
  zipContentsFilter.addEventListener("input", updateZipExportButton);
  bfresReplacementInput.addEventListener("change", () => {
    replaceBfresButton.disabled = bfresTools.hidden || !bfresReplacementInput.files?.length;
  });
  bfresPngReplacementInput.addEventListener("change", () => {
    replaceBfresPngButton.disabled = bfresTools.hidden || !bfresPngReplacementInput.files?.length;
  });
  bntxReplacementInput.addEventListener("change", () => {
    replaceBntxButton.disabled = bntxTools.hidden || !bntxReplacementInput.files?.length;
  });
  bntxPngReplacementInput.addEventListener("change", updateBntxPngReplacementState);
  ctrBflimReplacementInput.addEventListener("change", () => {
    replaceCtrBflimButton.disabled = ctrBflimTools.hidden || !ctrBflimReplacementInput.files?.length;
  });
  cafeBflimReplacementInput.addEventListener("change", () => {
    replaceCafeBflimButton.disabled = cafeBflimTools.hidden || !cafeBflimReplacementInput.files?.length;
  });
  bntxTextureSelect.addEventListener("change", () => {
    updateBntxPngReplacementState();
    refreshBntxSubresourceSelector();
    refreshBntxMipSelector();
    renderPreview(selected);
  });
  bntxSubresourceSelect.addEventListener("change", () => {
    refreshBntxMipSelector();
    renderPreview(selected);
  });
  bntxMipSelect.addEventListener("change", () => renderPreview(selected));
  previewChannelSelect.addEventListener("change", () => void renderPreviewChannel());
  previewDownloadPng.addEventListener("click", () => {
    if (!activePreviewImage) return;
    downloadBlob(activePreviewImage.name, activePreviewImage.data, "image/png");
    setStatus(`Downloaded ${activePreviewImage.name} as PNG.`, "success");
  });
  replaceBntxPngButton.addEventListener("click", async () => {
    if (!selected || selected.analysis?.format !== "BNTX texture container" ||
        !bntxPngReplacementInput.files?.[0]) return;
    let bitmap = null;
    let canvas = null;
    try {
      const textureIndex = Number(bntxTextureSelect.value);
      const texture = selected.analysis.metadata.textures.find((item) => item.index === textureIndex);
      if (!/^(R8G8B8A8|BC1|BC2|BC3|BC4_UNORM|BC5_UNORM)/.test(texture?.format || "")) {
        throw new Error("PNG replacement currently supports R8G8B8A8, BC1–BC3, and unsigned BC4/BC5 BNTX textures.");
      }
      const file = bntxPngReplacementInput.files[0];
      const pngBytes = new Uint8Array(await file.arrayBuffer());
      const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      if (pngMagic.some((byte, index) => pngBytes[index] !== byte)) {
        throw new Error("The replacement file is not a valid PNG image.");
      }
      bitmap = await createImageBitmap(new Blob([pngBytes], { type: "image/png" }));
      if (bitmap.width !== texture.width || bitmap.height !== texture.height) {
        throw new Error(`PNG dimensions must match the selected texture (${texture.width} × ${texture.height}).`);
      }
      canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("The browser could not create a local PNG pixel surface.");
      context.drawImage(bitmap, 0, 0);
      const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const rebuilt = replaceBntxTextureFromRgba(selected.data, textureIndex, rgba);
      const filename = `${selected.name.replace(/\.bntx$/i, "")}.edited.bntx`;
      const applied = await downloadEditedResource(filename, rebuilt);
      setStatus(applied
        ? `Replaced ${texture.name} from PNG in the browser's parent-archive copy and downloaded the edited BNTX. The source remains unchanged.`
        : `Replaced ${texture.name} from PNG and downloaded a separate edited BNTX copy.`, "success");
    } catch (error) {
      setStatus(`BNTX PNG replacement refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      bitmap?.close();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  });
  replaceBntxButton.addEventListener("click", async () => {
    if (!selected || selected.analysis?.format !== "BNTX texture container" || !bntxReplacementInput.files?.[0]) return;
    try {
      const textureIndex = Number(bntxTextureSelect.value);
      const textureName = selected.analysis.metadata.textures.find((texture) => texture.index === textureIndex)?.name || `texture ${textureIndex + 1}`;
      setStatus(`Checking replacement DDS for ${textureName}…`);
      const replacement = new Uint8Array(await bntxReplacementInput.files[0].arrayBuffer());
      const rebuilt = replaceBntxTexture(selected.data, textureIndex, replacement);
      const filename = `${selected.name.replace(/\.bntx$/i, "")}.edited.bntx`;
      const applied = await downloadEditedResource(filename, rebuilt);
      setStatus(applied
        ? `Replaced ${textureName} in the browser's parent-archive copy and downloaded the edited BNTX. The source file remains unchanged.`
        : `Replaced ${textureName} and downloaded a separate edited BNTX copy.`, "success");
    } catch (error) {
      setStatus(`BNTX replacement refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  replaceCtrBflimButton.addEventListener("click", async () => {
    if (!selected || selected.analysis?.format !== "BFLIM · Nintendo 3DS" ||
        !ctrBflimReplacementInput.files?.[0]) return;
    let bitmap = null;
    let canvas = null;
    try {
      const file = ctrBflimReplacementInput.files[0];
      const pngBytes = new Uint8Array(await file.arrayBuffer());
      const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      if (pngMagic.some((byte, index) => pngBytes[index] !== byte)) {
        throw new Error("The replacement file is not a valid PNG image.");
      }
      bitmap = await createImageBitmap(new Blob([pngBytes], { type: "image/png" }));
      const { width, height } = selected.analysis.metadata;
      if (bitmap.width !== width || bitmap.height !== height) {
        throw new Error(`PNG dimensions must match the selected texture (${width} × ${height}).`);
      }
      canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("The browser could not create a local PNG pixel surface.");
      context.drawImage(bitmap, 0, 0);
      const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const rebuilt = replaceCtrBflimTextureFromRgba(selected.data, rgba);
      const filename = `${selected.name.replace(/\.bflim$/i, "")}.edited.bflim`;
      const applied = await downloadEditedResource(filename, rebuilt);
      setStatus(applied
        ? "Replaced the 3DS BFLIM pixels from PNG in a parent-archive copy. The original remains unchanged."
        : "Replaced the 3DS BFLIM pixels from PNG and downloaded a separate edited copy.", "success");
    } catch (error) {
      setStatus(`3DS BFLIM PNG replacement refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      bitmap?.close();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  });
  replaceCafeBflimButton.addEventListener("click", async () => {
    if (!selected || selected.analysis?.format !== "BFLIM · Wii U" ||
        !cafeBflimReplacementInput.files?.[0]) return;
    let bitmap = null;
    let canvas = null;
    try {
      const metadata = selected.analysis.metadata;
      if (![12, 21].includes(metadata.formatId)) {
        throw new Error(
          `Wii U BFLIM ${metadata.formatName} PNG replacement is not supported; only BC1 and BC1 sRGB can be re-encoded.`,
        );
      }
      if (typeof gtxConverter !== "function") {
        throw new Error("The local GTX decoder is not initialized, so the replacement cannot be verified.");
      }
      const file = cafeBflimReplacementInput.files[0];
      const pngBytes = new Uint8Array(await file.arrayBuffer());
      const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      if (pngMagic.some((byte, index) => pngBytes[index] !== byte)) {
        throw new Error("The replacement file is not a valid PNG image.");
      }
      bitmap = await createImageBitmap(new Blob([pngBytes], { type: "image/png" }));
      if (bitmap.width !== metadata.width || bitmap.height !== metadata.height) {
        throw new Error(`PNG dimensions must match the selected texture (${metadata.width} × ${metadata.height}).`);
      }
      canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("The browser could not create a local PNG pixel surface.");
      context.drawImage(bitmap, 0, 0);
      const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      setStatus("Re-encoding and checking the Wii U GX2 texture…");
      const encoded = await encodeRgbaToGtx(
        rgba,
        metadata.width,
        metadata.height,
        1,
        (message) => setStatus(message),
        {
          tileMode: metadata.tileMode,
          swizzle: metadata.swizzle >>> 8,
          srgb: metadata.formatId === 21,
        },
      );
      const rebuilt = replaceBflimTextureFromRgba(selected.data, rgba, encoded.gtx);
      const reopened = extractBflim(rebuilt);
      const checked = await gtxConverter(reopened.gtx, selected.name, () => {});
      const decoded = checked.images?.find((image) =>
        image.width === metadata.width && image.height === metadata.height);
      if (!decoded) {
        const reason = checked.errors?.filter(Boolean).join(" ");
        throw new Error(reason
          ? `The rebuilt BFLIM did not decode at its original dimensions: ${reason}`
          : "The rebuilt BFLIM did not decode at its original dimensions.");
      }
      const filename = `${selected.name.replace(/\.bflim$/i, "")}.edited.bflim`;
      const applied = await downloadEditedResource(filename, rebuilt);
      setStatus(applied
        ? "Replaced the Wii U BFLIM from PNG, reopened and decoded it, then applied the edited copy to the parent archive. The original remains unchanged."
        : "Replaced the Wii U BFLIM from PNG, reopened and decoded it, and downloaded a separate edited copy.", "success");
    } catch (error) {
      setStatus(`Wii U BFLIM PNG replacement refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      bitmap?.close();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  });
  replaceBfresButton.addEventListener("click", async () => {
    if (!selected || !bfresReplacementInput.files?.[0]) return;
    try {
      setStatus("Checking replacement texture compatibility…");
      const replacement = new Uint8Array(await bfresReplacementInput.files[0].arrayBuffer());
      const rebuilt = replaceBfresTexturePayload(selected.data, bfresTextureSelect.value, replacement);
      const applied = await downloadEditedResource(`${selected.name.replace(/\.bfres$/i, "")}.edited.bfres`, rebuilt);
      setStatus(applied
        ? "BFRES texture replacement passed compatibility checks and was applied to the parent archive copy."
        : "BFRES texture replacement passed size and GX2 surface checks.", "success");
    } catch (error) {
      setStatus(`BFRES replacement refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  replaceBfresPngButton.addEventListener("click", async () => {
    if (!selected || selected.analysis?.format !== "BFRES resource" ||
        !bfresPngReplacementInput.files?.[0]) return;
    let bitmap = null;
    let canvas = null;
    try {
      const textureName = bfresTextureSelect.value;
      const textureEntry = findBfresTextureGtxEntry({
        textureNames: selected.analysis.metadata?.textureNames,
        entries: selected.analysis.entries,
      }, textureName);
      const settings = getBfresPngEncodingSettings(textureEntry.data);
      const file = bfresPngReplacementInput.files[0];
      const pngBytes = new Uint8Array(await file.arrayBuffer());
      const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      if (pngMagic.some((byte, index) => pngBytes[index] !== byte)) {
        throw new Error("The replacement file is not a valid PNG image.");
      }
      bitmap = await createImageBitmap(new Blob([pngBytes], { type: "image/png" }));
      if (bitmap.width !== settings.width || bitmap.height !== settings.height) {
        throw new Error(`PNG dimensions must match the selected texture (${settings.width} × ${settings.height}).`);
      }
      canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("The browser could not create a local PNG pixel surface.");
      context.drawImage(bitmap, 0, 0);
      const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const encoded = await encodeRgbaToGtx(
        rgba,
        settings.width,
        settings.height,
        settings.mipCount,
        (message) => setStatus(message),
        {
          format: settings.kind,
          tileMode: settings.tileMode,
          swizzle: settings.swizzle,
          srgb: settings.srgb,
        },
      );
      const rebuilt = replaceBfresTexturePayload(selected.data, textureName, encoded.gtx);
      const filename = `${selected.name.replace(/\.bfres$/i, "")}.edited.bfres`;
      const applied = await downloadEditedResource(filename, rebuilt);
      setStatus(applied
        ? `Re-encoded the ${settings.kind} PNG with matching GX2 settings and applied ${textureName} to a parent-archive copy.`
        : `Re-encoded the ${settings.kind} PNG and downloaded an edited BFRES copy with ${textureName} replaced.`, "success");
    } catch (error) {
      setStatus(`BFRES PNG replacement refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      bitmap?.close();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  });
  function showBfresModel(index) {
    const model = bfresModelState?.parsed.models[index];
    if (!model) return;
    bfresShapeList.replaceChildren();
    model.shapes.forEach((shape, shapeIndex) => {
      const label = document.createElement("label");
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = true;
      toggle.addEventListener("change", () => bfresViewer?.setShapeVisible(shapeIndex, toggle.checked));
      const swatch = document.createElement("span");
      swatch.className = "switch-model-swatch";
      swatch.style.background = `rgb(${shapeColor(shapeIndex).map((value) => Math.round(value * 255)).join(",")})`;
      label.title = `${shape.name} · ${shape.material} · ${shape.vertexCount} vertices · ${shape.triangleCount} triangles · ${shape.skinning}`;
      label.append(toggle, swatch, document.createTextNode(` ${shape.name}`));
      bfresShapeList.append(label);
    });
    const vertices = model.shapes.reduce((sum, shape) => sum + shape.vertexCount, 0);
    const triangles = model.shapes.reduce((sum, shape) => sum + shape.triangleCount, 0);
    const smooth = model.shapes.filter((shape) => shape.skinCount > 1).length;
    const warnings = bfresModelState.parsed.warnings.length;
    bfresModelInfo.textContent = `${model.shapes.length} shapes · ${vertices} vertices · ${triangles} triangles · ${model.boneCount} bones · ${model.materials.length} materials`
      + (smooth ? ` · ${smooth} smooth-skinned shapes` : "")
      + (warnings ? ` · ${warnings} shapes could not be decoded (see metadata)` : "")
      + ". Wii U BFRES 2.x/3.x only; skeletal animation preview is 3.x only. Materials and bones are read-only; GLB import is limited to static, unskinned 3.x geometry. Drag to orbit, scroll to zoom, Shift+drag to pan. Albedo (_a0) textures and texture SRT are applied; game shader lighting effects are approximated with simple diffuse light.";
    if (!bfresViewer) {
      try {
        bfresViewer = new BfresModelViewer(bfresModelCanvas);
      } catch (error) {
        bfresModelInfo.textContent = `3D preview unavailable: ${error instanceof Error ? error.message : String(error)}. OBJ export still works.`;
        return;
      }
    }
    stopBfresAnimation();
    for (const shape of model.shapes) poseShape(shape, model.skeleton, model.skeleton.bones.map((bone) => bone.world));
    bfresViewer.setWireframe(bfresWireframe.checked);
    bfresViewer.setShowTextures(bfresTexturesToggle.checked);
    bfresViewer.setModel(model);
    renderBfresAnimationOptions(model);
    loadBfresModelTextures(model);
  }

  async function loadBfresModelTextures(model) {
    const token = ++bfresTextureToken;
    const resource = bfresModelState?.resource;
    const available = new Set(resource?.analysis?.metadata?.textureNames || []);
    const names = bfresViewer.textureNames();
    const missing = names.filter((name) => !available.has(name));
    let loaded = 0;
    for (const name of names.filter((item) => available.has(item))) {
      try {
        const png = await decodeBfresTexturePng(resource.analysis, name);
        if (token !== bfresTextureToken) return;
        const bitmap = await createImageBitmap(new Blob([png.data], { type: "image/png" }));
        if (token !== bfresTextureToken) return;
        if (bfresViewer.setTexture(name, bitmap)) loaded += 1;
      } catch (error) {
        missing.push(`${name} (${error instanceof Error ? error.message : String(error)})`);
      }
    }
    if (token !== bfresTextureToken || !names.length) return;
    setStatus(`Applied ${loaded} of ${names.length} albedo textures to ${model.name}.`
      + (missing.length ? ` Not in this BFRES or not decodable: ${missing.join(", ")}.` : ""), missing.length ? "neutral" : "success");
  }

  function bfresAnimationsFor(model) {
    return (bfresModelState?.animations || []).filter((animation) =>
      animation.bones.some((bone) => model.skeleton.bones.some((skeletonBone) => skeletonBone.name === bone.name)));
  }

  function renderBfresAnimationOptions(model) {
    const animations = bfresAnimationsFor(model);
    bfresAnimationControls.hidden = !animations.length || !model.skeleton.bones.length;
    bfresAnimationSelect.replaceChildren();
    const bind = document.createElement("option");
    bind.value = "";
    bind.textContent = "Bind pose";
    bfresAnimationSelect.append(bind);
    for (const animation of animations) {
      const option = document.createElement("option");
      option.value = animation.name;
      option.textContent = `${animation.name} (${animation.frameCount} frames${animation.loop ? ", loops" : ""})`;
      bfresAnimationSelect.append(option);
    }
    bfresAnimationFrame.value = "0";
    bfresAnimationFrame.max = "0";
    bfresAnimationInfo.textContent = animations.length ? `${animations.length} skeletal animations` : "";
  }

  function applyBfresAnimationFrame(frame) {
    const model = bfresModelState?.parsed.models[Number(bfresModelSelect.value)];
    if (!model || !bfresViewer) return;
    const animation = bfresAnimationsFor(model).find((item) => item.name === bfresAnimationSelect.value);
    const worlds = animation
      ? sampleSkeletonPose(model.skeleton, animation, frame)
      : model.skeleton.bones.map((bone) => bone.world);
    for (const shape of model.shapes) poseShape(shape, model.skeleton, worlds);
    bfresViewer.updateGeometry();
    bfresAnimationInfo.textContent = animation ? `Frame ${Math.round(frame)} / ${animation.frameCount}` : "Bind pose";
  }

  function stopBfresAnimation() {
    if (bfresAnimationTimer) cancelAnimationFrame(bfresAnimationTimer);
    bfresAnimationTimer = 0;
    bfresAnimationPlay.textContent = "Play";
  }

  bfresAnimationSelect.addEventListener("change", () => {
    stopBfresAnimation();
    const model = bfresModelState?.parsed.models[Number(bfresModelSelect.value)];
    const animation = model && bfresAnimationsFor(model).find((item) => item.name === bfresAnimationSelect.value);
    bfresAnimationFrame.max = String(animation ? Math.max(0, animation.frameCount) : 0);
    bfresAnimationFrame.value = "0";
    applyBfresAnimationFrame(0);
  });
  bfresAnimationFrame.addEventListener("input", () => {
    stopBfresAnimation();
    applyBfresAnimationFrame(Number(bfresAnimationFrame.value));
  });
  bfresAnimationPlay.addEventListener("click", () => {
    if (bfresAnimationTimer) { stopBfresAnimation(); return; }
    const model = bfresModelState?.parsed.models[Number(bfresModelSelect.value)];
    const animation = model && bfresAnimationsFor(model).find((item) => item.name === bfresAnimationSelect.value);
    if (!animation) { bfresAnimationInfo.textContent = "Choose an animation to play."; return; }
    bfresAnimationPlay.textContent = "Pause";
    let frame = Number(bfresAnimationFrame.value);
    let last = performance.now();
    const tick = (now) => {
      frame += ((now - last) / 1000) * 60;
      last = now;
      if (frame > animation.frameCount) frame %= Math.max(1, animation.frameCount); // preview always repeats
      bfresAnimationFrame.value = String(Math.floor(frame));
      applyBfresAnimationFrame(frame);
      bfresAnimationTimer = requestAnimationFrame(tick);
    };
    bfresAnimationTimer = requestAnimationFrame(tick);
  });
  bfresTexturesToggle.addEventListener("change", () => bfresViewer?.setShowTextures(bfresTexturesToggle.checked));

  function renderBfresModels(resource, analysis) {
    if (analysis.format !== "BFRES resource") {
      bfresModelTools.hidden = true;
      return;
    }
    if (bfresModelState?.resource !== resource || bfresModelState?.data !== resource.data) {
      try {
        let animations = [];
        let animationWarnings = [];
        try {
          const animationResult = readBfresSkeletalAnimations(resource.data);
          animations = animationResult.animations;
          animationWarnings = animationResult.warnings;
        } catch (error) {
          animationWarnings = [error instanceof Error ? error.message : String(error)];
        }
        bfresModelState = { resource, data: resource.data, parsed: readBfresModels(resource.data), animations, animationWarnings };
      } catch (error) {
        bfresModelState = null;
        bfresModelTools.hidden = true;
        analysis.metadata = { ...(analysis.metadata || {}), modelError: error instanceof Error ? error.message : String(error) };
        return;
      }
      const { parsed } = bfresModelState;
      analysis.metadata = {
        ...(analysis.metadata || {}),
        models: parsed.models.map((model) => ({
          name: model.name,
          bones: model.boneCount,
          materials: model.materials,
          shapes: model.shapes.map((shape) => ({
            name: shape.name, material: shape.material, vertices: shape.vertexCount,
            triangles: shape.triangleCount, lods: shape.lodCount, skinCount: shape.skinCount,
            placement: shape.skinning, attributes: shape.attributes,
          })),
        })),
        modelWarnings: parsed.warnings,
        modelSupport: {
          input: "Big-endian Wii U BFRES 2.x and 3.x",
          modelView: "2.x and 3.x",
          skeletalAnimationPreview: "3.x FSKA only",
          geometryExport: "OBJ and GLB",
          geometryImport: "Static, unskinned Wii U BFRES 3.x; matching shape/material names and vertex counts; fixed-layout pointers only",
          materialEditing: "Not supported",
          boneEditing: "Not supported",
          animationImportExport: "Not supported",
        },
        skeletalAnimations: bfresModelState.animations.map((animation) => ({
          name: animation.name, frames: animation.frameCount, loop: animation.loop,
          rotation: animation.euler ? "Euler XYZ" : "quaternion", bones: animation.bones.length,
        })),
        animationWarnings: bfresModelState.animationWarnings,
        materialsDetail: parsed.models.flatMap((model) => model.materialData.map((material) => ({
          model: model.name, name: material.name, shader: `${material.shaderArchive}/${material.shadingModel}`,
          albedo: material.albedo, textures: material.textures.map((texture) => `${texture.sampler}=${texture.name}`),
        }))),
      };
      bfresModelSelect.replaceChildren();
      parsed.models.forEach((model, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        option.textContent = `${model.name} (${model.shapes.length} shapes)`;
        bfresModelSelect.append(option);
      });
      const drawable = parsed.models.some((model) => model.shapes.length);
      bfresModelTools.hidden = !drawable;
      if (drawable) {
        const first = parsed.models.findIndex((model) => model.shapes.length);
        bfresModelSelect.value = String(first);
        requestAnimationFrame(() => showBfresModel(first));
      }
      updateBfresImportState();
      return;
    }
    bfresModelTools.hidden = !bfresModelState.parsed.models.some((model) => model.shapes.length);
    updateBfresImportState();
  }

  function updateBfresImportState() {
    const model = bfresModelState?.parsed.models[Number(bfresModelSelect.value)];
    bfresImportGlbButton.disabled = !model ||
      selected?.analysis?.format !== "BFRES resource" ||
      !bfresImportGlbInput.files?.length;
  }

  bfresImportGlbInput.addEventListener("change", updateBfresImportState);
  bfresModelSelect.addEventListener("change", () => {
    showBfresModel(Number(bfresModelSelect.value));
    updateBfresImportState();
  });
  bfresWireframe.addEventListener("change", () => bfresViewer?.setWireframe(bfresWireframe.checked));
  bfresResetCamera.addEventListener("click", () => showBfresModel(Number(bfresModelSelect.value)));
  bfresExportObj.addEventListener("click", () => {
    const model = bfresModelState?.parsed.models[Number(bfresModelSelect.value)];
    if (!model) return;
    const obj = bfresModelsToObj(bfresModelState.parsed, { modelName: model.name });
    const base = bfresModelState.resource.name.replace(/\.bfres$/i, "") || "bfres";
    downloadBlob(`${base}.${model.name}.obj`, new TextEncoder().encode(obj), "model/obj");
    setStatus(`Exported ${model.name} as OBJ (${model.shapes.length} shapes). The BFRES was not changed.`, "success");
  });
  bfresExportGlb.addEventListener("click", () => {
    const model = bfresModelState?.parsed.models[Number(bfresModelSelect.value)];
    if (!model) return;
    try {
      const glb = bfresModelsToGlb(bfresModelState.parsed, { modelName: model.name });
      const base = bfresModelState.resource.name.replace(/\.bfres$/i, "") || "bfres";
      downloadBlob(`${base}.${model.name}.glb`, glb, "model/gltf-binary");
      const summary = getBfresGlbExportSummary(bfresModelState.parsed, { modelName: model.name });
      const omissions = summary.omitted.length ? ` Omitted: ${summary.omitted.join(" ")}` : "";
      setStatus(`Exported ${model.name} as a binary glTF model (${model.shapes.length} shapes). The BFRES was not changed.${omissions}`, "success");
    } catch (error) {
      setStatus(`GLB export failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  bfresImportGlbButton.addEventListener("click", async () => {
    const target = selected;
    const model = bfresModelState?.parsed.models[Number(bfresModelSelect.value)];
    const file = bfresImportGlbInput.files?.[0];
    if (!target || target.analysis?.format !== "BFRES resource" || !model || !file) return;
    try {
      setStatus(`Validating ${file.name} against ${model.name}…`);
      const glb = new Uint8Array(await file.arrayBuffer());
      const rebuilt = injectBfresMeshGlb(target.data, glb, { modelName: model.name });
      const applied = await downloadEditedResource(
        `${target.name.replace(/\.bfres$/i, "")}.${model.name}.imported.bfres`,
        rebuilt,
      );
      if (!applied) {
        target.analysis = null;
        target.children = [];
        bfresModelState = null;
        await selectNode(target);
      }
      setStatus(applied
        ? `Imported static geometry into ${model.name} and updated the parent archive copy.`
        : `Imported static geometry into ${model.name} and rebuilt the BFRES. Fixed-size pointers and RLT remain unchanged.`,
      "success");
    } catch (error) {
      setStatus(`BFRES mesh import refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      bfresImportGlbInput.value = "";
      updateBfresImportState();
    }
  });
  exportBfresTextureButton.addEventListener("click", async () => {
    const resource = selected;
    const textureName = bfresTextureSelect.value;
    if (!resource || resource.analysis?.format !== "BFRES resource" || !textureName) return;
    try {
      setStatus(`Decoding ${textureName} locally from BFRES…`);
      const png = await decodeBfresTexturePng(resource.analysis, textureName);
      const base = resource.name.replace(/\.bfres$/i, "") || "bfres";
      downloadBlob(`${base}.${textureName}.png`, png.data, "image/png");
      setStatus(`Exported ${textureName} as PNG locally. The BFRES and archive were not changed.`, "success");
    } catch (error) {
      setStatus(`Texture export failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  exportAllBfresTexturesButton.addEventListener("click", async () => {
    const resource = selected;
    if (!resource || resource.analysis?.format !== "BFRES resource") return;
    if (!window.JSZip) {
      setStatus("The local ZIP library is unavailable; no textures were exported.", "error");
      return;
    }
    try {
      const textures = resource.analysis.metadata?.textureNames || [];
      setStatus(`Preparing local PNG export for ${textures.length} BFRES textures…`);
      const files = await decodeAllBfresTexturePngs(
        resource.analysis,
        gtxConverter,
        (current, total, name) => setStatus(`Decoding BFRES texture ${current}/${total}: ${name} locally…`),
      );
      const zip = new window.JSZip();
      for (const file of files) zip.file(file.name, file.data);
      const bytes = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
      const base = resource.name.replace(/\.bfres$/i, "") || "bfres";
      downloadBlob(`${base}.textures.zip`, bytes, "application/zip");
      setStatus(`Exported ${files.length} BFRES textures as PNGs. The source resource was not changed.`, "success");
    } catch (error) {
      setStatus(`Texture batch export failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  fseqDownloadButton.addEventListener("click", async () => {
    if (!selected || selected.analysis?.format !== "FSEQ sound sequence") return;
    try {
      const sequence = parseFseqHex(fseqHex.value);
      const rebuilt = replaceFseqData(selected.data, sequence);
      const outputName = `${selected.name.replace(/\.(?:fseq|bfseq)$/i, "")}.edited.fseq`;
      const applied = await downloadEditedResource(outputName, rebuilt);
      setStatus(applied
        ? "FSEQ event bytes were rebuilt with unchanged section sizes and applied to a parent-archive copy."
        : "FSEQ event bytes were rebuilt. The original file remains unchanged.", "success");
    } catch (error) {
      setStatus(`FSEQ edit refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  ddsToGtxButton.addEventListener("click", async () => {
    if (!selected || selected.analysis?.format !== "DDS texture") return;
    try {
      ddsToGtxButton.disabled = true;
      const encoded = await encodeDdsToGtx(selected.data, (message) => setStatus(message));
      downloadBlob(`${selected.name.replace(/\.dds$/i, "")}.gtx`, encoded.gtx);
      setStatus(`Converted DDS to GTX (${encoded.metadata.width}×${encoded.metadata.height}).`, "success");
    } catch (error) {
      setStatus(`DDS to GTX conversion failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      ddsToGtxButton.disabled = false;
    }
  });
  mapbinNodeSelect.addEventListener("change", () => mapbinEditor?.select(mapbinNodeSelect.value));
  mapbinDuplicateButton.addEventListener("click", () => {
    const data = selected?.analysis?.mapbin;
    const nodes = mapbinEditor?.getSelectedNodes() || [];
    if (!data || !nodes.length) return;
    try {
      const keys = nodes.map(({ key }) => key);
      const duplicates = keys.length === 1 && keys[0].includes("/point ")
        ? [duplicateMapbinNode(data, keys[0])]
        : duplicateMapbinNodes(data, keys, 4, 4);
      selected.analysis.json = asJson(data);
      mapbinEditor.setData(data);
      renderMapbinTools(selected.analysis);
      const newKeys = duplicates.map(({ selectedKey }) => selectedKey);
      mapbinEditor.setSelection(newKeys, newKeys.at(-1));
      setStatus(`Duplicated ${newKeys.length} MAPBIN placement${newKeys.length === 1 ? "" : "s"} with a +4, +4 offset.`, "success");
    } catch (error) {
      setStatus(`MAPBIN duplicate refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  mapbinDeleteButton.addEventListener("click", () => {
    const data = selected?.analysis?.mapbin;
    const keys = mapbinEditor?.getSelectedNodes().map(({ key }) => key) || [];
    if (!data || !keys.length) return;
    try {
      removeMapbinNodes(data, keys);
      selected.analysis.json = asJson(data);
      mapbinEditor.setData(data);
      renderMapbinTools(selected.analysis);
      mapbinEditor.setSelection([], null);
      setStatus(`Deleted ${keys.length} selected MAPBIN node${keys.length === 1 ? "" : "s"}.`, "success");
    } catch (error) {
      setStatus(`MAPBIN delete refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  mapbinApplyButton.addEventListener("click", () => {
    if (!mapbinEditor) return;
    const x = Number(mapbinX.value);
    const y = Number(mapbinY.value);
    const z = Number(mapbinZ.value || 0);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      setStatus("Enter valid finite MAPBIN coordinates.", "error");
      return;
    }
    if (mapbinEditor.setSelectedPosition(x, y, z)) {
      mapbinInfo.textContent = "Unsaved MAPBIN changes. Download the edited copy to keep them.";
    }
  });
  mapbinDownloadButton.addEventListener("click", async () => {
    if (!selected?.analysis?.mapbin) return;
    try {
      const encoded = encodeMapbin(selected.analysis.mapbin);
      const applied = await downloadEditedResource(`${selected.name.replace(/\.mapbin$/i, "")}.edited.mapbin`, encoded);
      setStatus(applied
        ? "Rebuilt MAPBIN was applied to the parent archive copy."
        : "Rebuilt MAPBIN downloaded. The original file was left unchanged.", "success");
    } catch (error) {
      setStatus(`MAPBIN export failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  byamlDownloadButton.addEventListener("click", async () => {
    if (!selected?.analysis?.byaml || selected.analysis.byaml.unsupportedTypes.length > 0) return;
    try {
      const editedRoot = JSON.parse(byamlJson.value);
      const rebuilt = encodeByaml(editedRoot, selected.analysis.byaml);
      const extension = extensionOf(selected.name);
      const stem = extension ? selected.name.slice(0, -extension.length) : selected.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension || ".byml"}`, rebuilt);
      selected.analysis.json = asJson(editedRoot);
      setStatus(applied
        ? "Rebuilt BYAML was applied to the parent archive copy."
        : "Rebuilt BYAML downloaded. The original file was left unchanged.", "success");
    } catch (error) {
      setStatus(`BYAML rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  aampSearch.addEventListener("input", () => renderAampParameterControls(selected?.analysis));
  aampJson.addEventListener("change", () => renderAampParameterControls(selected?.analysis));
  aampDownloadButton.addEventListener("click", async () => {
    const metadata = selected?.analysis?.aamp?.metadata;
    if (![1, 2].includes(metadata?.version) || (metadata.version === 2 && findUnknownAampTypes(selected.analysis.aamp.root).length)) return;
    try {
      const editedRoot = JSON.parse(aampJson.value);
      const encoder = metadata.version === 2 ? encodeAampV2 : encodeAampV1;
      const rebuilt = encoder(editedRoot, metadata);
      const extension = extensionOf(selected.name);
      const stem = extension ? selected.name.slice(0, -extension.length) : selected.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension || ".aamp"}`, rebuilt);
      selected.analysis.json = asJson({ metadata: selected.analysis.aamp.metadata, root: editedRoot });
      setStatus(applied
        ? `Rebuilt AAMP v${metadata.version} was applied to the parent archive copy.`
        : `Rebuilt AAMP v${metadata.version} downloaded. The original file was left unchanged.`, "success");
    } catch (error) {
      setStatus(`AAMP rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  bsonDownloadButton.addEventListener("click", async () => {
    const header = selected?.analysis?.bson;
    if (!header || !bsonRuntime) return;
    try {
      const { root: editedRoot, bytes: rebuilt } = rebuildBsonJson(bsonJson.value, header);
      const extension = extensionOf(selected.name);
      const stem = extension ? selected.name.slice(0, -extension.length) : selected.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension || ".bson"}`, rebuilt);
      selected.analysis.json = asJson(editedRoot);
      bsonJson.value = selected.analysis.json;
      setStatus(applied
        ? "Rebuilt BSON was applied to the parent archive copy."
        : "Rebuilt BSON downloaded. The original file was left unchanged.", "success");
    } catch (error) {
      setStatus(`BSON rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  bsonJson.addEventListener("input", renderBsonBinaryPreviews);
  bsonBinaryMode.addEventListener("change", renderBsonBinaryPreviews);

  msbtAddButton.addEventListener("click", () => {
    if (selected?.analysis?.format !== "MSBT message table") return;
    try {
      const result = appendMsbtMessage(msbtJson.value);
      msbtJson.value = result.json;
      msbtInfo.textContent = `Draft message ${result.index} added. Enter its plain text${selected.analysis.metadata.hasIdTable ? " and optionally a unique messageId" : ""}, then rebuild.`;
      msbtJson.focus();
    } catch (error) {
      setStatus(`Could not add an MSBT message: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  msbtExportCsvButton.addEventListener("click", () => {
    if (selected?.analysis?.format !== "MSBT message table") return;
    try {
      const edited = JSON.parse(msbtJson.value);
      const messages = Array.isArray(edited) ? edited : edited.messages;
      const csv = exportMsbtCsv(messages);
      const extension = extensionOf(selected.name);
      const stem = extension ? selected.name.slice(0, -extension.length) : selected.name;
      downloadBlob(`${stem}.csv`, textEncoder.encode(csv), "text/csv;charset=utf-8");
      setStatus("Exported an MSBT translation CSV with message labels and IDs for import validation.", "success");
    } catch (error) {
      setStatus(`MSBT CSV export refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  msbtImportCsvButton.addEventListener("click", () => {
    if (selected?.analysis?.format === "MSBT message table") msbtCsvFile.click();
  });

  msbtCsvFile.addEventListener("change", async () => {
    const file = msbtCsvFile.files?.[0];
    if (!file || selected?.analysis?.format !== "MSBT message table") return;
    try {
      const edited = JSON.parse(msbtJson.value);
      const currentMessages = Array.isArray(edited) ? edited : edited.messages;
      const imported = importMsbtCsv(await file.text(), currentMessages);
      msbtJson.value = asJson(Array.isArray(edited)
        ? imported.messages
        : { ...edited, messages: imported.messages });
      msbtInfo.textContent = `Imported text for ${imported.updatedCount} message${imported.updatedCount === 1 ? "" : "s"}. Labels, IDs, and control-code metadata stayed unchanged. Rebuild to download the MSBT.`;
      setStatus(`Imported ${imported.updatedCount} MSBT translation row${imported.updatedCount === 1 ? "" : "s"}; message labels and IDs were checked.`, "success");
    } catch (error) {
      setStatus(`MSBT CSV import refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      msbtCsvFile.value = "";
    }
  });

  msbtDownloadButton.addEventListener("click", async () => {
    if (selected?.analysis?.format !== "MSBT message table") return;
    try {
      const edited = JSON.parse(msbtJson.value);
      const messages = Array.isArray(edited) ? edited : edited.messages;
      const rebuilt = encodeMsbtMessages(selected.data, messages);
      const rebuiltModel = decodeMsbt(rebuilt);
      const extension = extensionOf(selected.name);
      const stem = extension ? selected.name.slice(0, -extension.length) : selected.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension || ".msbt"}`, rebuilt);
      selected.analysis.messages = rebuiltModel.messages;
      selected.analysis.metadata.messageCount = rebuiltModel.messageCount;
      selected.analysis.metadata.sections = rebuiltModel.sections;
      selected.analysis.json = asJson({
        format: rebuiltModel.format,
        version: rebuiltModel.version,
        byteOrder: rebuiltModel.byteOrder,
        textEncoding: rebuiltModel.textEncoding,
        messageCount: rebuiltModel.messageCount,
        hasIdTable: rebuiltModel.hasIdTable,
        sections: rebuiltModel.sections,
        messages: rebuiltModel.messages,
      });
      msbtJson.value = asJson({ messages: rebuiltModel.messages });
      setStatus(applied
        ? "Rebuilt MSBT was applied to the parent archive copy; labels, message indexes, and IDs were preserved."
        : "Rebuilt MSBT downloaded. Labels, message indexes, and IDs were preserved; the original source file was left unchanged.", "success");
    } catch (error) {
      setStatus(`MSBT rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  msbpDownloadButton.addEventListener("click", async () => {
    if (selected?.analysis?.format !== "MSBP message project" || selected.analysis.warnings?.length) return;
    try {
      const edited = JSON.parse(msbpJson.value);
      const rebuilt = encodeMsbp(selected.data, edited.sections);
      const extension = extensionOf(selected.name);
      const stem = extension ? selected.name.slice(0, -extension.length) : selected.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension || ".msbp"}`, rebuilt);
      setStatus(applied
        ? "Rebuilt MSBP was applied to the parent archive copy; unedited sections were preserved."
        : "Rebuilt MSBP downloaded. The original project and unedited sections were preserved.", "success");
    } catch (error) {
      setStatus(`MSBP rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  cafePaneSelect.addEventListener("change", updateCafePaneFields);
  cafeDuplicatePaneButton.addEventListener("click", () => applyCafeTreeOperation("add"));
  cafeRemovePaneButton.addEventListener("click", () => applyCafeTreeOperation("remove"));
  cafeReparentPaneButton.addEventListener("click", () => applyCafeTreeOperation("reparent"));
  cafeApplyPaneButton.addEventListener("click", () => {
    try {
      const edited = JSON.parse(cafeJson.value);
      const sectionIndex = Number(cafePaneSelect.value);
      const pane = edited.panes?.find((entry) => entry.sectionIndex === sectionIndex);
      if (!pane) throw new Error("The selected pane is missing from the current JSON.");
      const edits = {};
      for (const input of cafePaneFields.querySelectorAll("[data-cafe-field]")) {
        const field = input.dataset.cafeField;
        if (input.type === "checkbox") {
          edits[field] = input.checked;
        } else if (input.type === "color") {
          const hex = input.value.slice(1);
          edits[field] = [...(pane[field] || [0, 0, 0, 255])];
          edits[field][0] = Number.parseInt(hex.slice(0, 2), 16);
          edits[field][1] = Number.parseInt(hex.slice(2, 4), 16);
          edits[field][2] = Number.parseInt(hex.slice(4, 6), 16);
        } else if (input.dataset.cafeIndex !== undefined) {
          edits[field] ||= [...pane[field]];
          edits[field][Number(input.dataset.cafeIndex)] = input.valueAsNumber;
        } else if (input.type === "number") {
          edits[field] = input.valueAsNumber;
        } else {
          edits[field] = input.value;
        }
      }
      updateBflytPaneInspector(edited.panes, sectionIndex, edits);
      cafeJson.value = asJson(edited);
      updateCafePaneFields();
      cafeInfo.textContent = `Pane ${pane.name || "(unnamed)"} controls applied to the JSON. Rebuild to create the edited BFLYT.`;
      setStatus("Applied selected BFLYT pane controls. Rebuild to download the edited layout.", "success");
    } catch (error) {
      setStatus(`Could not apply BFLYT pane controls: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  cafeDownloadButton.addEventListener("click", async () => {
    if (selected?.analysis?.format !== "BFLYT layout") return;
    try {
      const edited = JSON.parse(cafeJson.value);
      const rebuilt = encodeBflytPaneEdits(selected.data, edited);
      const extension = extensionOf(selected.name);
      const stem = extension ? selected.name.slice(0, -extension.length) : selected.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension || ".bflyt"}`, rebuilt);
      setStatus(applied
        ? "Rebuilt BFLYT was applied to the parent archive copy; unknown data was preserved."
        : "Rebuilt BFLYT downloaded. The original layout and its unknown data were preserved.", "success");
    } catch (error) {
      setStatus(`BFLYT rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  flanJson.addEventListener("change", updateFlanInspector);
  flanPaneSelect.addEventListener("change", () => {
    flanSelection = { entry: Number(flanPaneSelect.value), tag: 0, track: 0, keyframe: 0 };
    updateFlanInspector();
  });
  flanTagSelect.addEventListener("change", () => {
    flanSelection.tag = Number(flanTagSelect.value);
    flanSelection.track = 0;
    flanSelection.keyframe = 0;
    updateFlanInspector();
  });
  flanTrackSelect.addEventListener("change", () => {
    flanSelection.track = Number(flanTrackSelect.value);
    flanSelection.keyframe = 0;
    updateFlanInspector();
  });
  flanKeyframeSelect.addEventListener("change", () => {
    flanSelection.keyframe = Number(flanKeyframeSelect.value);
    updateFlanInspector();
  });
  flanApplyControls.addEventListener("click", () => {
    try {
      const edited = JSON.parse(flanJson.value);
      updateBflanKeyframeInspector(edited, flanSelection, {
        frameSize: flanFrameSize.valueAsNumber,
        loop: flanLoop.checked,
        frame: flanFrame.valueAsNumber,
        value: flanValue.valueAsNumber,
        slope: flanSlope.valueAsNumber,
      });
      flanJson.value = asJson(edited);
      updateFlanInspector();
      flanInfo.textContent = "Frame, loop, and selected keyframe controls are applied to the JSON. Rebuild to write the BFLAN copy.";
      setStatus("Applied BFLAN inspector controls. Rebuild to download the edited animation.", "success");
    } catch (error) {
      setStatus(`Could not apply BFLAN controls: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  flanShiftTrack.addEventListener("click", () => {
    try {
      const edited = JSON.parse(flanJson.value);
      const shifted = shiftBflanTrackKeyframes(edited, flanSelection, flanFrameOffset.valueAsNumber);
      flanJson.value = asJson(edited);
      updateFlanInspector();
      flanInfo.textContent = `Shifted ${shifted.length} frames in the selected track. Keyframe values and binary track layout stay unchanged. Rebuild to write the BFLAN copy.`;
      setStatus(`Shifted all ${shifted.length} keyframes in the selected track.`, "success");
    } catch (error) {
      setStatus(`Could not shift BFLAN track: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  flanDownloadButton.addEventListener("click", async () => {
    if (selected?.analysis?.format !== "BFLAN animation") return;
    try {
      const edited = JSON.parse(flanJson.value);
      const rebuilt = encodeBflanKeyframeEdits(selected.data, edited);
      const extension = extensionOf(selected.name);
      const stem = extension ? selected.name.slice(0, -extension.length) : selected.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension || ".bflan"}`, rebuilt);
      setStatus(applied
        ? "Rebuilt BFLAN was applied to the parent archive copy; unknown data was preserved."
        : "Rebuilt BFLAN downloaded. The original animation and unknown data were preserved.", "success");
    } catch (error) {
      setStatus(`BFLAN rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  fontJson.addEventListener("change", () => {
    updateFontInspector();
    if (isFontAnalysisFormat(selected?.analysis?.format)) renderFontSample(selected.analysis);
  });
  fontSampleText.addEventListener("input", () => {
    if (isFontAnalysisFormat(selected?.analysis?.format)) renderFontSample(selected.analysis);
  });
  fontGlyphSelect.addEventListener("change", updateFontInspector);
  fontMapRow.addEventListener("change", updateFontInspector);
  fontApplyControls.addEventListener("click", () => {
    try {
      const edited = JSON.parse(fontJson.value);
      const values = Object.fromEntries(Object.entries(fontFields).map(([key, input]) => [key, input.valueAsNumber]));
      updateBffntInspector(edited, Number(fontGlyphSelect.value), values);
      fontJson.value = asJson(edited);
      updateFontInspector();
      renderFontSample(selected.analysis);
      fontInfo.textContent = "Applied font metrics and the selected glyph-width row to the JSON. Rebuild to write the BFFNT copy.";
      setStatus("Applied BFFNT font and glyph controls. Rebuild to download the edited font.", "success");
    } catch (error) {
      setStatus(`Could not apply BFFNT controls: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  fontMapApply.addEventListener("click", () => {
    try {
      const edited = JSON.parse(fontJson.value);
      const shiftedRows = updateBffntCharacterMapInspector(
        edited,
        fontMapRow.valueAsNumber,
        fontMapGlyph.valueAsNumber,
        fontMapSource,
      );
      fontJson.value = asJson(edited);
      updateFontInspector();
      renderFontSample(selected.analysis);
      const message = shiftedRows > 1
        ? `Shifted ${shiftedRows} entries in the sequential mapping range.`
        : "Applied the selected character mapping.";
      fontInfo.textContent = `${message} Rebuild to write the BFFNT copy.`;
      setStatus(message, "success");
    } catch (error) {
      setStatus(`Could not apply BFFNT mapping: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  fontDownloadButton.addEventListener("click", async () => {
    if (!isFontAnalysisFormat(selected?.analysis?.format)) return;
    try {
      const edited = JSON.parse(fontJson.value);
      const rebuilt = encodeBffntEdits(selected.data, edited);
      const extension = extensionOf(selected.name);
      const stem = extension ? selected.name.slice(0, -extension.length) : selected.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension || ".bffnt"}`, rebuilt);
      setStatus(applied
        ? "Rebuilt BFFNT was applied to the parent archive copy; texture sheets and lookup tables were preserved."
        : "Rebuilt BFFNT downloaded. Glyph metrics changed in place; texture sheets and lookup tables were preserved.", "success");
    } catch (error) {
      setStatus(`BFFNT rebuild refused: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  function renderNintendoAudioDetails(node) {
    const parsed = node.analysis?.nintendoAudio;
    if (!parsed) return;
    const rows = [
      ["Container", `${parsed.kind} · ${parsed.littleEndian ? "little-endian" : "big-endian"}`],
      ["Codec", parsed.codecName],
      ["Sample rate", `${parsed.sampleRate.toLocaleString()} Hz`],
      ["Channels", String(parsed.channelCount)],
      ["Length", `${parsed.sampleCount.toLocaleString()} samples (${(parsed.sampleCount / parsed.sampleRate).toFixed(2)} s)`],
      ["Loop", parsed.looping ? `${parsed.loopStart.toLocaleString()} → ${parsed.loopEnd.toLocaleString()}` : "No loop"],
    ];
    if (parsed.blockCount) rows.push(["Blocks", `${parsed.blockCount} × ${parsed.blockSize.toLocaleString()} bytes`]);
  if (parsed.codec === CODEC_IMA_ADPCM) {
    rows.push(["WAV replacement", parsed.kind === "FWAV" || parsed.kind === "CWAV"
      ? "Supported for FWAV/CWAV waves"
      : "Not supported for FSTM/CSTM streams; the original stays unchanged"]);
  }
    const table = document.createElement("table");
    table.className = "switch-audio-table";
    for (const [label, value] of rows) {
      const row = document.createElement("tr");
      const th = document.createElement("th");
      th.textContent = label;
      const td = document.createElement("td");
      td.textContent = value;
      row.append(th, td);
      table.append(row);
    }
    audioDetails.replaceChildren(table);
    audioDetails.hidden = false;
    audioReplaceTools.hidden = parsed.codec !== CODEC_DSP_ADPCM && parsed.codec !== CODEC_PCM16
      && !(parsed.codec === CODEC_IMA_ADPCM && ["FWAV", "CWAV"].includes(parsed.kind));
    audioReplaceLoop.checked = parsed.looping;
  }

  audioReplaceButton.addEventListener("click", async () => {
    const target = selected;
    const parsed = target?.analysis?.nintendoAudio;
    const file = audioReplaceInput.files?.[0];
    if (!parsed || !file) {
      setStatus("Choose a .wav file to replace this audio.", "error");
      return;
    }
    try {
      const wav = decodeWav(new Uint8Array(await file.arrayBuffer()));
      if (parsed.codec === CODEC_IMA_ADPCM && parsed.kind !== "FWAV" && parsed.kind !== "CWAV") {
        throw new Error("IMA-ADPCM WAV replacement is currently supported only for FWAV/CWAV waves. FSTM/CSTM streams remain unchanged.");
      }
      const looping = audioReplaceLoop.checked;
      const length = wav.channels[0].length;
      const loopStart = looping && parsed.looping && parsed.loopStart < length ? parsed.loopStart : 0;
      const options = { sampleRate: wav.sampleRate, kind: parsed.kind, littleEndian: parsed.littleEndian, looping, loopStart };
      const rebuilt = parsed.kind.endsWith("STM")
        ? buildStreamFile(wav.channels, options)
        : buildWaveFile(wav.channels, {
          ...options,
          codec: parsed.codec === CODEC_PCM16 ? CODEC_PCM16 : parsed.codec === CODEC_IMA_ADPCM ? CODEC_IMA_ADPCM : CODEC_DSP_ADPCM,
        });
      const applied = await downloadEditedResource(target.name.split("/").pop(), rebuilt);
      setStatus(applied
        ? `Encoded ${file.name} as ${parsed.kind} and applied it to the parent archive copy.`
        : `Encoded ${file.name} as ${parsed.kind} with the original filename.`, "success");
    } catch (error) {
      setStatus(`Audio replacement failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });

  barsAudioSelect.addEventListener("change", updateBarsReplaceState);
  archiveAudioSearch.addEventListener("input", () => renderArchiveAudioTable(selected?.analysis?.audioArchive));
  barsReplaceInput.addEventListener("change", updateBarsReplaceState);
  barsReplaceButton.addEventListener("click", async () => {
    const target = selected;
    const archive = target?.analysis?.audioArchive;
    const asset = getArchiveAudioAssets(archive).find((entry) =>
      String(entry.index) === barsAudioSelect.value);
    const file = barsReplaceInput.files?.[0];
    if (!target || !asset?.filename || !file) {
      setStatus("Select a supported audio archive asset and a replacement WAV.", "error");
      return;
    }
    try {
      const sourceEntry = archive.entries.find((entry) => entry.name === asset.filename);
      if (!sourceEntry) throw new Error(`Could not locate audio asset ${asset.name}.`);
      const { parsed: original } = nintendoAudioToWav(sourceEntry.data);
      if (original.codec === CODEC_IMA_ADPCM && original.kind !== "FWAV" && original.kind !== "CWAV") {
        throw new Error("IMA-ADPCM archive audio can be replaced only when it is an FWAV/CWAV wave. FSTM/CSTM streams remain unchanged.");
      }
      if (original.codec !== CODEC_DSP_ADPCM && original.codec !== CODEC_PCM16 && original.codec !== CODEC_IMA_ADPCM) {
        throw new Error(`${original.codecName} archive audio cannot be rebuilt in this editor.`);
      }
      const wav = decodeWav(new Uint8Array(await file.arrayBuffer()));
      const looping = barsReplaceLoop.checked;
      const sampleCount = wav.channels[0]?.length || 0;
      const loopStart = looping && original.looping && original.loopStart < sampleCount
        ? original.loopStart
        : 0;
      if ((original.kind === "FSTM" || original.kind === "CSTM") && original.codec !== CODEC_DSP_ADPCM) {
        throw new Error("FSTM/CSTM replacement currently requires the DSP-ADPCM codec.");
      }
      const options = {
        sampleRate: wav.sampleRate,
        kind: original.kind,
        littleEndian: original.littleEndian,
        looping,
        loopStart,
      };
      const replacement = original.kind === "FSTM" || original.kind === "CSTM"
        ? buildStreamFile(wav.channels, options)
        : buildWaveFile(wav.channels, {
          ...options,
          codec: original.codec === CODEC_PCM16 ? CODEC_PCM16 : original.codec === CODEC_IMA_ADPCM ? CODEC_IMA_ADPCM : CODEC_DSP_ADPCM,
        });
      const rebuilt = archive.kind === "BARS"
        ? replaceBarsAudio(target.data, asset.index, replacement)
        : archive.kind === "BFSAR"
          ? replaceBfsarAudioInPlace(target.data, asset.index, replacement)
          : replaceBfwarWaveInPlace(target.data, asset.index, replacement);
      const applied = await downloadEditedResource(target.name.split("/").pop(), rebuilt);
      if (!applied) {
        target.analysis = null;
        target.children = [];
        await selectNode(target);
      }
      barsReplaceInput.value = "";
      setStatus(
        `Encoded ${file.name} as ${original.kind} and replaced ${archive.kind} audio asset ${asset.name}. The original archive remains unchanged.`,
        "success",
      );
    } catch (error) {
      setStatus(`Audio archive replacement failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    } finally {
      updateBarsReplaceState();
    }
  });

  audioTrackSelect.addEventListener("change", () => {
    const track = decodedAudioEntries[Number(audioTrackSelect.value)];
    if (!track) return;
    audioPlayer.pause();
    audioPlayer.removeAttribute("src");
    audioPlayer.load();
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = "";
    previewObjectUrl = URL.createObjectURL(new Blob([track.data], { type: "audio/wav" }));
    audioPlayer.src = previewObjectUrl;
    audioPlayer.hidden = false;
  });
  audioDownloadTrack.addEventListener("click", () => {
    const track = decodedAudioEntries[Number(audioTrackSelect.value)] || decodedAudioEntries[0];
    if (!track) return;
    const safeName = track.name.replace(/[\\/]+/g, "_");
    downloadBlob(safeName, track.data, "audio/wav");
    setStatus(`Downloaded decoded audio track ${safeName}.`, "success");
  });
  audioDownloadAll.addEventListener("click", async () => {
    if (!decodedAudioEntries.length) return;
    if (!window.JSZip) {
      audioPreviewInfo.textContent = "The local ZIP writer is unavailable; you can still download the selected WAV.";
      return;
    }
    audioDownloadAll.disabled = true;
    try {
      const zip = new window.JSZip();
      for (const entry of decodedAudioEntries) zip.file(entry.name, entry.data);
      const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 3 } });
      if (bytes.length > MAX_AUDIO_PREVIEW_ZIP_BYTES) {
        throw new RangeError(`The WAV ZIP exceeds the ${formatSwitchBytes(MAX_AUDIO_PREVIEW_ZIP_BYTES)} download limit.`);
      }
      const base = (selected?.name || "decoded-audio").replace(/\.[^.]+$/, "");
      downloadBlob(`${base}.decoded-wav.zip`, bytes, "application/zip");
      setStatus(`Downloaded ${decodedAudioEntries.length.toLocaleString()} decoded WAV tracks as a ZIP.`, "success");
    } catch (error) {
      audioPreviewInfo.textContent = `Could not build WAV ZIP: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      audioDownloadAll.disabled = false;
    }
  });
  audioDecodeButton.addEventListener("click", async () => {
    const target = selected;
    if (!target || classifySwitchAudioPreview(target.name)?.mode !== "decode") return;
    if (target.data.length > MAX_AUDIO_PREVIEW_INPUT_BYTES) {
      audioPreviewInfo.textContent = `Browser preview decoding is limited to ${formatSwitchBytes(MAX_AUDIO_PREVIEW_INPUT_BYTES)}. The original file is still available to download.`;
      return;
    }
    const fileName = target.name.split("/").pop() || "game-audio.bfwav";
    audioDecodeButton.disabled = true;
    audioPreviewInfo.textContent = "Decoding supported Nintendo audio locally for temporary playback…";
    setStatus(`Decoding ${fileName} for browser playback…`);
    try {
      const sourceEntries = isNintendoAudio(target.data)
        ? [{ name: fileName, data: target.data }]
        : (target.analysis?.entries || []).filter((entry) => isNintendoAudio(entry.data));
      if (!sourceEntries.length) {
        throw new Error("This codec has no bundled offline decoder in this edition. No server or network conversion is available.");
      }
      let totalBytes = 0;
      const entries = sourceEntries.map((entry) => {
        const { wav } = nintendoAudioToWav(entry.data);
        totalBytes += wav.length;
        if (totalBytes > MAX_AUDIO_PREVIEW_ZIP_BYTES) {
          throw new RangeError(`Decoded WAVs exceed the ${formatSwitchBytes(MAX_AUDIO_PREVIEW_ZIP_BYTES)} browser limit.`);
        }
        return { name: `${String(entry.name).replace(/\.[^.]+$/, "")}.wav`, data: wav };
      });
      target.analysis ||= {};
      target.analysis.audioPreviewEntries = entries;
      if (selected === target) {
        renderPreview(target);
        setStatus(`Decoded ${entries.length.toLocaleString()} WAV track${entries.length === 1 ? "" : "s"} for playback.`, "success");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (selected === target) {
        audioPreviewInfo.textContent = `Audio preview failed: ${message} The original file remains unchanged.`;
        setStatus(`Audio preview failed: ${message}`, "error");
      }
    } finally {
      if (selected === target) audioDecodeButton.disabled = false;
    }
  });

  for (const button of tabButtons) button.setAttribute("aria-selected", String(button.dataset.switchTab === activeTab));
  for (const input of [projectNameInput, projectConsoleInput, projectGameIdInput, projectModNameInput, projectPresetInput]) {
    input.addEventListener("input", updateProjectPanel);
    input.addEventListener("change", updateProjectPanel);
  }
  root.querySelector("#switchProjectExport").addEventListener("click", async () => {
    try {
      await project.exportLayeredMod({ preset: projectPresetInput.value });
      updateProjectPanel();
      setStatus(`Exported the modified files, changelog, and credits as a ${projectPresetInput.selectedOptions[0]?.textContent || "selected"} ZIP.`, "success");
    }
    catch (error) { setStatus(`Layered mod export failed: ${error instanceof Error ? error.message : String(error)}`, "error"); }
  });
  const writeFolderButton = root.querySelector("#switchProjectWriteFolder");
  writeFolderButton.disabled = typeof window.showDirectoryPicker !== "function";
  writeFolderButton.title = writeFolderButton.disabled
    ? "Direct folder writing is unavailable here; use the layered ZIP export."
    : "Write only the modified project files into a separate output folder.";
  writeFolderButton.addEventListener("click", async () => {
    try {
      const directory = await window.showDirectoryPicker({ mode: "readwrite" });
      const result = await project.exportToDirectory(directory, { preset: projectPresetInput.value });
      updateProjectPanel();
      setStatus(`Wrote ${result.fileCount} modified file${result.fileCount === 1 ? "" : "s"} into ${result.metadataRoot}, with changelog and credits.`, "success");
    } catch (error) {
      if (error?.name !== "AbortError") setStatus(`Folder export failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  root.querySelector("#switchProjectSave").addEventListener("click", async () => {
    try {
      await project.saveSnapshot();
      updateProjectPanel();
      setStatus("Saved the portable WoollyTools project snapshot.", "success");
    }
    catch (error) { setStatus(`Project save failed: ${error instanceof Error ? error.message : String(error)}`, "error"); }
  });
  projectLoadInput.addEventListener("change", async () => {
    const file = projectLoadInput.files?.[0];
    if (!file) return;
    try {
      const loaded = await project.loadSnapshot(new Uint8Array(await file.arrayBuffer()));
      projectNameInput.value = loaded.projectName;
      projectConsoleInput.value = loaded.console;
      projectGameIdInput.value = loaded.gameId;
      projectModNameInput.value = loaded.modName;
      projectPresetInput.value = loaded.exportPreset || "standard";
      sourceFolderLabel = "";
      savedSourceFolderLabel = loaded.sourceLabel || "";
      updateProjectPanel();
      setStatus(`Loaded project with ${loaded.modified.length} modified file${loaded.modified.length === 1 ? "" : "s"}.`, "success");
    } catch (error) { setStatus(`Project load failed: ${error instanceof Error ? error.message : String(error)}`, "error"); }
    finally { projectLoadInput.value = ""; }
  });
  async function finishSecondaryModImport(preview) {
    const conflicts = preview.conflicts;
    const overwriteConflicts = conflicts.length > 0 && window.confirm(
      `Found ${conflicts.length} overlapping file${conflicts.length === 1 ? "" : "s"}:\n\n` +
      `${conflicts.slice(0, 8).map(({ path, reason }) => `• ${path} — ${reason}`).join("\n")}` +
      `${conflicts.length > 8 ? `\n… and ${conflicts.length - 8} more` : ""}\n\n` +
      "OK replaces all listed conflicts with the incoming copies. Cancel keeps the current copies. New files and safe non-overlapping BYAML/MSBT changes are imported either way.",
    );
    const result = project.applySecondaryModPreview(preview, { overwriteConflicts });
    updateProjectPanel();
    setStatus(
      `Secondary mod: ${result.added.length} new, ${result.merged.length} structured files merged, ` +
      `${result.overwritten.length} replaced, ${result.kept.length} conflicts kept, ${result.unchanged.length} unchanged.`,
      result.kept.length ? "warning" : "success",
    );
  }
  projectMergeInput.addEventListener("change", async () => {
    const file = projectMergeInput.files?.[0];
    if (!file) return;
    try { await finishSecondaryModImport(await project.previewSecondaryMod(new Uint8Array(await file.arrayBuffer()))); }
    catch (error) { setStatus(`Secondary mod import failed: ${error instanceof Error ? error.message : String(error)}`, "error"); }
    finally { projectMergeInput.value = ""; }
  });
  projectMergeFolderInput.addEventListener("change", async () => {
    const files = projectMergeFolderInput.files;
    if (!files?.length) return;
    try { await finishSecondaryModImport(await project.previewSecondaryModFiles(files)); }
    catch (error) { setStatus(`Secondary mod import failed: ${error instanceof Error ? error.message : String(error)}`, "error"); }
    finally { projectMergeFolderInput.value = ""; }
  });
  root.querySelector("#switchProjectCopyLog").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(project.formatChangelog()); setStatus("Copied the project changelog as Markdown.", "success"); }
    catch (error) { setStatus(`Could not copy changelog: ${error instanceof Error ? error.message : String(error)}`, "error"); }
  });
  root.querySelector("#switchProjectDetect").addEventListener("click", async () => {
    try {
      const files = flattenNodes(roots).map((node) => ({
        path: node.path,
        read: async () => /(?:^|\/)meta\/meta\.xml$|(?:^|\/)control\.nacp$/i.test(node.path)
          ? ensureNodeData(node)
          : new Uint8Array(),
      }));
      const folder = sourceFolderLabel || roots[0]?.path.split("/")[0] || projectNameInput.value;
      const detected = await project.detect(folder, files);
      if (detected.console) projectConsoleInput.value = detected.console;
      if (detected.titleId) projectGameIdInput.value = detected.titleId;
      updateProjectPanel();
      setStatus(
        detected.titleId
          ? `Detected ${detected.name || folder}: ${detected.console || "select console"} · ${detected.titleId} (${detected.source}).`
          : `Could not identify a title ID for ${detected.name || folder}; the editable Game ID field was left unchanged.`,
        detected.titleId ? "success" : "neutral",
      );
    } catch (error) { setStatus(`Game detection failed: ${error instanceof Error ? error.message : String(error)}`, "error"); }
  });
  createBpsButton.addEventListener("click", () => {
    const edited = selected && project.state.modified.get(selected.path);
    if (!selected || !edited) return;
    try {
      const bytes = createBpsPatch(selected.originalData, edited.bytes, `WoollyTools: ${selected.path}`);
      downloadBlob(`${selected.name}.bps`, bytes, "application/octet-stream");
      setStatus(`Created optional BPS patch for ${selected.name}; full-file export remains available.`, "success");
    } catch (error) { setStatus(`BPS patch creation failed: ${error instanceof Error ? error.message : String(error)}`, "error"); }
  });
  createXdeltaButton.addEventListener("click", () => {
    const edited = selected && project.state.modified.get(selected.path);
    if (!selected || !edited) return;
    try {
      const bytes = createVcdiffPatch(selected.originalData, edited.bytes);
      downloadBlob(`${selected.name}.xdelta`, bytes, "application/octet-stream");
      setStatus(`Created optional VCDIFF patch for ${selected.name}; full-file export remains available.`, "success");
    } catch (error) { setStatus(`VCDIFF patch creation failed: ${error instanceof Error ? error.message : String(error)}`, "error"); }
  });
  patchInput.addEventListener("change", updatePatchControls);
  applyPatchButton.addEventListener("click", async () => {
    if (!selected || !patchInput.files?.[0]) return;
    try {
      const patchBytes = new Uint8Array(await patchInput.files[0].arrayBuffer());
      const result = applyPatch(selected.originalData, patchBytes);
      downloadBlob(selected.name, result);
      recordProjectFile(selected, result, "Applied binary patch");
      setStatus(`Applied the patch to the selected original and downloaded ${selected.name}. The source file was unchanged.`, "success");
    } catch (error) { setStatus(`Patch application failed: ${error instanceof Error ? error.message : String(error)}`, "error"); }
  });
  creditsText.textContent = PROJECT_CREDITS;
  document.querySelector("#switchCreditsOpen").addEventListener("click", () => creditsDialog.showModal());
  document.querySelector("#switchCreditsClose").addEventListener("click", () => creditsDialog.close());
  updateProjectPanel();
  window.addEventListener("pagehide", clearPreview, { once: true });
  zenToggle.addEventListener("click", () => {
    const enabled = document.body.classList.toggle("switch-zen-mode");
    zenToggle.setAttribute("aria-pressed", String(enabled));
    zenToggle.textContent = enabled ? "Exit Zen mode" : "Zen mode";
  });
  renderOpenTabs();
  renderTree();
  renderDetails();
}
