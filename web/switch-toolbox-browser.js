import { decodeAamp, encodeAampV1, encodeAampV2 } from "./aamp.js";
import { listAampParameters, setAampParameterValue } from "./aamp-parameter-editor.js";
import { extractBflim } from "./bflim.js";
import { extractBarsAudio } from "./bars.js";
import { extractBfgrpFiles } from "./bfgrp.js";
import { extractBfres, findBfresTextureGtxEntry, replaceBfresTexturePayload } from "./bfres.js";
import { bfresModelsToObj, poseShape, readBfresModels } from "./bfres-model.js";
import { readBfresSkeletalAnimations, sampleSkeletonPose } from "./bfres-anim.js";
import { applyPtclColorJson, PTCL_GX2_FORMATS, ptclColorsToJson, ptclTextureToGtx, readPtcl, replacePtclTexture } from "./ptcl.js";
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
import { extractBfsarSections } from "./bfsar.js";
import { getBflanTrackPlot } from "./bflan-preview.js";
import { extractFseq, formatFseqHex, parseFseqHex, replaceFseqData } from "./bfseq.js";
import { decodeByaml, encodeByaml } from "./byaml.js";
import { inspectBntx, replaceBntxTexture } from "./bntx.js";
import {
  encodeBflanKeyframeEdits,
  encodeBflytPaneEdits,
  extractCafeSections,
  shiftBflanTrackKeyframes,
  updateBflanKeyframeInspector,
  updateBflytPaneInspector,
} from "./cafe-layout.js";
import { decodeDds, rgbaToPng } from "./dds.js";
import { decodeCtrBflim } from "./ctr-bflim.js";
import { decodeMapbin, encodeMapbin, summarizeMapbin } from "./mapbin.js";
import { layoutBffntSample } from "./bffnt-preview.js";
import { classifySwitchAudioPreview, readConvertedWavZip } from "./switch-audio-preview.js";
import {
  duplicateMapbinNode,
  duplicateMapbinNodes,
  MapbinVisualEditor,
  removeMapbinNodes,
} from "./mapbin-visual-editor.js";
import { decodeMsbt, encodeMsbtMessages, exportMsbtCsv, importMsbtCsv } from "./msbt.js";
import { decodeMsbp, encodeMsbp } from "./msbp.js";
import { encodeDdsToGtx } from "./gtx.js";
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

const textDecoder = new TextDecoder("utf-8", { fatal: false });
const textEncoder = new TextEncoder();
const MAX_FILE_BYTES = 512 * 1024 * 1024;
const MAX_AUDIO_PREVIEW_INPUT_BYTES = 128 * 1024 * 1024;
const MAX_AUDIO_PREVIEW_ZIP_BYTES = 256 * 1024 * 1024;
const MAX_BFRES_TEXTURE_EXPORT_BYTES = 128 * 1024 * 1024;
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

function validateBsonJsonValue(value, path = "$") {
  if (value === null) throw new Error(`${path}: null values cannot be represented safely by this BSON writer.`);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${path}: non-finite numbers are not valid BSON JSON values.`);
    if (Number.isInteger(value)) {
      if (value < -2147483648 || value > 2147483647) {
        throw new Error(`${path}: integer values must fit in a signed 32-bit field.`);
      }
    } else if (Math.abs(value) > 3.402823466e38) {
      throw new Error(`${path}: floating-point values must fit in a 32-bit field.`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => validateBsonJsonValue(entry, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      validateBsonJsonValue(entry, `${path}.${key}`);
    }
  }
}

export function rebuildBsonJson(jsonText, header, runtime = bsonRuntime) {
  if (!header || typeof runtime?.encode !== "function") {
    throw new Error("The BSON encoder is not initialized.");
  }
  const root = JSON.parse(jsonText);
  if (!root || Array.isArray(root) || typeof root !== "object") {
    throw new Error("The BSON root must be a JSON object.");
  }
  validateBsonJsonValue(root);
  return { root, bytes: runtime.encode(JSON.stringify(root), header.version, header.byteOrder) };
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

function asJson(value) {
  return JSON.stringify(value, (_, current) => {
    if (current instanceof Uint8Array) return `[${current.length} bytes]`;
    if (current instanceof ArrayBuffer) return `[${current.byteLength} bytes]`;
    return current;
  }, 2);
}

function downloadBlob(name, bytes, mime = "application/octet-stream") {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name.replace(/[\\/:*?"<>|]+/g, "_");
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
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
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const extension = extensionOf(fileName);
  const magic = magicOf(bytes);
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
    return {
      format: "Good-Feel BSON",
      metadata: {
        format: "Good-Feel BSON",
        version: header.version,
        byteOrder: header.byteOrder,
        editable: true,
        note: "This editor rebuilds supported BSON scalar, array, and object values; unsupported source data is refused by the decoder.",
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
      metadata: { ...summary, note: "Collision flags are game-specific 16-bit values; they are shown as hex and kept exactly unless you change them." },
      warnings: parsed.warnings,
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

  if (magic === "EFTF" || magic === "SPBD" || extension === ".ptcl") {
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
        note: "Textures open as GTX children (base mip). Shader, key-animation and primitive tables are kept byte-for-byte.",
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
    return {
      format: "BFSAR audio archive",
      metadata: parsed.metadata,
      entries: childEntries(parsed.entries),
      json: asJson(parsed.manifest || parsed.metadata),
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

  if (["FFNT", "CFNT", "RFNT", "TNFR"].includes(magic.slice(0, 4)) || [".bffnt", ".bcfnt", ".brfnt"].includes(extension)) {
    const parsed = extractBffnt(bytes);
    const sheets = await decodeBffntSheets(bytes, parsed);
    const entries = childEntries(parsed.entries);
    entries.push(...childEntries(sheets.images));
    return {
      format: `BFFNT font · ${parsed.metadata.platform}`,
      metadata: parsed.metadata,
      entries,
      json: asJson(parsed.metadata),
      warnings: sheets.warnings,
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

function makeNode(data, name, path, parent = null) {
  return {
    id: `sw-${crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`}`,
    data,
    name,
    path,
    parent,
    depth: parent ? parent.depth + 1 : 0,
    children: [],
    analysis: null,
    inspectionError: "",
  };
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

export function mountSwitchToolboxBrowser(root) {
  if (!root) throw new Error("Switch Toolbox browser root is missing.");
  const filesInput = root.querySelector("#switchOpenFiles");
  const folderInput = root.querySelector("#switchOpenFolder");
  const searchInput = root.querySelector("#switchFileSearch");
  const tree = root.querySelector("#switchFileTree");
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
  const bfresShapeList = root.querySelector("#switchBfresShapeList");
  const bfresModelInfo = root.querySelector("#switchBfresModelInfo");
  const bfresTexturesToggle = root.querySelector("#switchBfresTextures");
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
  const exportBfresTextureButton = root.querySelector("#switchExportBfresTexture");
  const exportAllBfresTexturesButton = root.querySelector("#switchExportAllBfresTextures");
  const bntxTools = root.querySelector("#switchBntxTextureTools");
  const bntxTextureSelect = root.querySelector("#switchBntxTextureSelect");
  const bntxReplacementInput = root.querySelector("#switchBntxReplacementDds");
  const replaceBntxButton = root.querySelector("#switchReplaceBntxTexture");
  const ddsTools = root.querySelector("#switchDdsTools");
  const ddsToGtxButton = root.querySelector("#switchDdsToGtx");
  const ptclTools = root.querySelector("#switchPtclTools");
  const ptclJson = root.querySelector("#switchPtclJson");
  const ptclInfo = root.querySelector("#switchPtclInfo");
  const ptclDownloadButton = root.querySelector("#switchPtclDownload");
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
  const previewPane = root.querySelector("#switchPreviewPane");
  const previewEmpty = root.querySelector("#switchPreviewEmpty");
  const previewImage = root.querySelector("#switchPreviewImage");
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
  const messageList = root.querySelector("#switchMessageList");
  const metadataPane = root.querySelector("#switchMetadataPane");
  const tabButtons = [...root.querySelectorAll("[data-switch-tab]")];
  const roots = [];
  const archiveHistories = new WeakMap();
  let selected = null;
  let rawHexSourceNode = null;
  let rawHexSourceBytes = null;
  let previewObjectUrl = "";
  let decodedAudioEntries = [];
  let activeTab = "preview";
  let mapbinEditor = null;
  let renameInputNodePath = "";
  let flanEditable = false;
  let flanSelection = { entry: 0, tag: 0, track: 0, keyframe: 0 };
  let fontEditable = false;
  let fontMapSource = [];
  let fontSampleRenderId = 0;

  const setStatus = (message, state = "neutral") => {
    status.textContent = message;
    status.dataset.state = state;
  };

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

  async function downloadEditedResource(name, bytes, mime = "application/octet-stream") {
    const target = selected;
    let updatedParent = false;
    if (applyResourceToParent.checked) {
      const archive = target?.parent ? findRebuildableArchive(target.parent) : null;
      if (!archive || !target) throw new Error("Select a file inside a rebuildable archive to apply edits to its parent.");
      const relativePath = target.path.slice(archive.path.length + 1);
      replaceArchiveEntryData(archive, relativePath, bytes);
      target.data = bytes;
      target.analysis = null;
      target.children = [];
      propagateArchiveToTop(archive);
      recordArchiveHistory(archive);
      renderTree();
      updatedParent = true;
    }
    downloadBlob(name, bytes, mime);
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
      ptclTextureSelect.replaceChildren();
      for (const texture of parsed.textures) {
        const option = document.createElement("option");
        option.value = String(texture.index);
        option.textContent = `${texture.name} · ${texture.width}×${texture.height} · ${PTCL_GX2_FORMATS[texture.surfaceFormat]?.[1] || texture.surfaceFormat} · ${texture.users[0] || ""}`;
        ptclTextureSelect.append(option);
      }
    }
    ptclInfo.textContent = `${parsed.emitterSets.length} emitter sets · ${parsed.textures.length} textures. Colors are linear floats; alpha is the 4th value.`;
  }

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
    if (!header) return;
    if (bsonJson.dataset.sourceNode !== selected?.id) {
      bsonJson.value = analysis.json;
      bsonJson.dataset.sourceNode = selected?.id || "";
    }
    bsonInfo.textContent =
      `Good-Feel BSON v${header.version} · ${header.byteOrder}. Edit JSON and rebuild a separate copy; the source file stays unchanged.`;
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
      `${parsed.metadata.textEncoding} · ${parsed.metadata.messageCount.toLocaleString()} messages. Append { "index": ${parsed.metadata.messageCount}, "text": "New message"${parsed.metadata.hasIdTable ? ', "messageId": 123' : ""} }. New labels are not supported; ${parsed.metadata.hasIdTable ? "new IDs must be unique." : "this file has no NLI1 table for adding message IDs."} Existing labels, IDs, and control-code messages stay unchanged.`;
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
        addText("Text-box name · same byte length", "textBoxName", pane.textBoxName);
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

  function renderCafeTools(analysis) {
    const parsed = analysis?.format === "BFLYT layout" ? analysis : null;
    const panes = parsed?.metadata?.panes || [];
    const canEdit = Boolean(parsed && panes.length && !parsed.metadata.semanticSummaryWarning);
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
      cafeJson.value = asJson({ panes });
      cafeJson.dataset.sourceNode = selected?.id || "";
    }
    const previousSectionIndex = cafePaneSelect.value;
    cafePaneSelect.replaceChildren();
    for (const [index, pane] of panes.entries()) {
      const option = document.createElement("option");
      option.value = String(pane.sectionIndex);
      option.textContent = `${index + 1}. ${pane.type} · ${pane.name || "(unnamed)"}`;
      cafePaneSelect.append(option);
    }
    cafePaneSelect.disabled = !canEdit;
    cafePaneSelect.value = panes.some((pane) => String(pane.sectionIndex) === previousSectionIndex)
      ? previousSectionIndex
      : String(panes[0]?.sectionIndex ?? "");
    cafeApplyPaneButton.disabled = !canEdit;
    cafeInfo.textContent = canEdit
      ? `${panes.length} panes · ${parsed.metadata.byteOrder}. Edit local and parent origins, transforms, txt1 text, font sizing, colors, shadows, and alignment. Unknown data stays unchanged.`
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
    const parsed = analysis?.format?.startsWith("BFFNT font · ") ? analysis : null;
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
    previewImage.hidden = true;
    previewImage.removeAttribute("src");
    previewText.hidden = true;
    previewText.textContent = "";
    messageList.hidden = true;
    messageList.replaceChildren();
    previewEmpty.hidden = false;
  }

  function renderTree() {
    const query = searchInput.value.trim().toLowerCase();
    const nodes = flattenNodes(roots).filter((node) => !query || node.path.toLowerCase().includes(query));
    tree.replaceChildren();
    searchInput.disabled = roots.length === 0;
    for (const node of nodes.slice(0, MAX_NODES)) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "treeitem");
      button.setAttribute("aria-selected", String(node === selected));
      button.style.paddingLeft = `${8 + node.depth * 13}px`;
      const icon = document.createElement("span");
      icon.className = "switch-tree-kind";
      icon.textContent = node.children.length ? "▣" : "·";
      const label = document.createElement("span");
      label.className = "switch-tree-name";
      label.textContent = node.name;
      label.title = node.path;
      button.append(icon, label);
      button.addEventListener("click", () => void selectNode(node));
      tree.append(button);
    }
    if (nodes.length > MAX_NODES) {
      setStatus(`Showing the first ${MAX_NODES.toLocaleString()} matching entries. Narrow the search to see more.`, "neutral");
    }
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
    const audioFormat = classifySwitchAudioPreview(node.name);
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
      const decodedEntries = analysis.audioPreviewEntries;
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
        audioPreviewInfo.textContent = `${decodedEntries.length} decoded WAV track${decodedEntries.length === 1 ? "" : "s"} ready. Playback data is kept in this browser tab.`;
        return;
      }
      audioPreviewInfo.textContent = "This format is not browser-playable. Clicking the button sends only this file to the WoollyTools audio decoder and returns a temporary WAV preview; the source stays unchanged.";
      audioDecodeButton.hidden = false;
      return;
    }
    const image = imageMime(node.name, node.data);
    if (analysis.imageData instanceof Uint8Array) {
      previewObjectUrl = URL.createObjectURL(new Blob([analysis.imageData], { type: "image/png" }));
      previewImage.src = previewObjectUrl;
      previewImage.alt = analysis.imageName || node.name;
      previewImage.hidden = false;
      previewEmpty.hidden = true;
      return;
    }
    if (image) {
      previewObjectUrl = URL.createObjectURL(new Blob([node.data], { type: image }));
      previewImage.src = previewObjectUrl;
      previewImage.alt = node.name;
      previewImage.hidden = false;
      previewEmpty.hidden = true;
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

  function renderDetails() {
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = "";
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
      ddsTools.hidden = true;
      mapbinTools.hidden = true;
      metadataPane.textContent = "No metadata is available yet.";
      clearPreview();
      return;
    }

    const analysis = selected.analysis || {};
    renderRawHexEditor(selected);
    formatBadge.textContent = analysis.format || "UNINSPECTED";
    selectedName.textContent = selected.name;
    selectedPath.textContent = `${selected.path} · ${formatSwitchBytes(selected.data.length)}`;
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
    renderBfresModels(selected, analysis);
    const bntxTextures = analysis.format === "BNTX texture container"
      ? (analysis.metadata?.textures || []).filter((texture) =>
        texture.mipCount === 1 && texture.arrayCount === 1 && texture.depth === 1 &&
        !texture.format.startsWith("ASTC") && texture.export.includes(" · "))
      : [];
    bntxTools.hidden = !bntxTextures.length;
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
    replaceBntxButton.disabled = bntxTools.hidden || !bntxReplacementInput.files?.length;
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
    renderArchiveEditTools();
    metadataPane.textContent = analysis.inspectionError
      ? `Inspection stopped: ${analysis.inspectionError}\n\nThe original file is still available to download.`
      : safeJsonPreview(asJson(analysis.metadata || {}));
    renderPreview(selected);
  }

  function renderRawHexEditor(node) {
    const isContainer = Boolean(node && (
      isRebuildableArchive(node) || node.children?.length || node.analysis?.entries?.length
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
    try {
      const result = await inspectSwitchFile(node.data, node.name, (message) => setStatus(message));
      node.analysis = result;
      const allEntries = childEntries(result.entries || []);
      const room = Math.max(0, MAX_NODES - flattenNodes(roots).length);
      for (const entry of allEntries.slice(0, room)) {
        const path = `${node.path}/${entry.name}`;
        node.children.push(makeNode(entry.data, entry.name.split("/").pop(), path, node));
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
          size: formatSwitchBytes(node.data.length),
          signature: Array.from(node.data.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join(" "),
        },
        inspectionError: node.inspectionError,
      };
      setStatus(`${node.name}: ${node.inspectionError}`, "error");
      renderTree();
      return node.analysis;
    }
  }

  async function selectNode(node) {
    archiveReplacementInput.value = "";
    selected = node;
    renderTree();
    setStatus(`Inspecting ${node.path}…`);
    await analyzeNode(node);
    setTab("preview");
    renderDetails();
  }

  async function addFiles(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    const accepted = [];
    for (const file of files) {
      if (!file.size) {
        setStatus(`${file.name} is empty and was not opened.`, "error");
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        setStatus(`${file.name} is ${formatSwitchBytes(file.size)}; the browser workbench limit is ${formatSwitchBytes(MAX_FILE_BYTES)} per file.`, "error");
        continue;
      }
      if (roots.length >= MAX_NODES) {
        setStatus("The file list reached the browser workbench limit.", "error");
        break;
      }
      try {
        const data = new Uint8Array(await file.arrayBuffer());
        accepted.push(makeNode(data, file.name, file.webkitRelativePath || file.name));
      } catch (error) {
        setStatus(`Could not read ${file.name}: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    }
    roots.push(...accepted);
    if (accepted.length) {
      renderTree();
      setStatus(`Opened ${accepted.length} file${accepted.length === 1 ? "" : "s"} locally. Select a file to inspect it.`, "success");
      await selectNode(accepted[0]);
    }
  }

  filesInput.addEventListener("change", () => {
    void addFiles(filesInput.files);
    filesInput.value = "";
  });
  folderInput.addEventListener("change", () => {
    void addFiles(folderInput.files);
    folderInput.value = "";
  });
  searchInput.addEventListener("input", renderTree);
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
      const rebuilt = rebuildSwitchArchive(selected.analysis);
      const extension = extensionOf(rebuilt.fileName);
      const stem = extension ? rebuilt.fileName.slice(0, -extension.length) : rebuilt.fileName;
      const outputName = `${stem}.rebuilt${extension || ".arc"}`;
      downloadBlob(outputName, rebuilt.bytes);
      const rebuildNotes = rebuilt.warnings?.length ? ` ${rebuilt.warnings.join(" ")}` : "";
      setStatus(`${rebuilt.format} rebuilt as ${outputName}. The source file remains unchanged.${rebuildNotes}`, "success");
    } catch (error) {
      setStatus(`Archive rebuild failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  });
  archiveUndoButton.addEventListener("click", () => restoreArchiveHistory(-1));
  archiveRedoButton.addEventListener("click", () => restoreArchiveHistory(1));
  downloadOriginal.addEventListener("click", () => {
    if (selected) downloadBlob(selected.name, selected.data);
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
  bntxReplacementInput.addEventListener("change", () => {
    replaceBntxButton.disabled = bntxTools.hidden || !bntxReplacementInput.files?.length;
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
      + ". Drag to orbit, scroll to zoom, Shift+drag to pan. Albedo (_a0) textures and texture SRT are applied; game shader lighting effects are approximated with simple diffuse light.";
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
      return;
    }
    bfresModelTools.hidden = !bfresModelState.parsed.models.some((model) => model.shapes.length);
  }

  bfresModelSelect.addEventListener("change", () => showBfresModel(Number(bfresModelSelect.value)));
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
      const extension = extensionOf(selected.name);
      const stem = extension ? selected.name.slice(0, -extension.length) : selected.name;
      const applied = await downloadEditedResource(`${stem}.edited${extension || ".msbt"}`, rebuilt);
      selected.analysis.messages = messages;
      selected.analysis.json = asJson({
        format: "MSBT",
        version: selected.analysis.metadata.version,
        byteOrder: selected.analysis.metadata.byteOrder,
        textEncoding: selected.analysis.metadata.textEncoding,
        messageCount: messages.length,
        hasIdTable: selected.analysis.metadata.hasIdTable,
        sections: selected.analysis.metadata.sections,
        messages,
      });
      setStatus(applied
        ? "Rebuilt MSBT was applied to the parent archive copy; message structure was preserved."
        : "Rebuilt MSBT downloaded. Message structure and the original source file were preserved.", "success");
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
      const rebuilt = encodeBflytPaneEdits(selected.data, edited.panes);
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
    if (selected?.analysis?.format?.startsWith("BFFNT font · ")) renderFontSample(selected.analysis);
  });
  fontSampleText.addEventListener("input", () => {
    if (selected?.analysis?.format?.startsWith("BFFNT font · ")) renderFontSample(selected.analysis);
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
    if (!selected?.analysis?.format?.startsWith("BFFNT font · ")) return;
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

  audioTrackSelect.addEventListener("change", () => {
    const track = decodedAudioEntries[Number(audioTrackSelect.value)];
    if (!track) return;
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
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
    if (!window.JSZip) {
      audioPreviewInfo.textContent = "The local ZIP reader is unavailable; the source file remains unchanged.";
      return;
    }
    const fileName = target.name.split("/").pop() || "game-audio.bfwav";
    const form = new FormData();
    form.append("format", "wav");
    form.append("files", new Blob([target.data], { type: "application/octet-stream" }), fileName);
    audioDecodeButton.disabled = true;
    audioPreviewInfo.textContent = "Decoding this selected audio file for temporary playback…";
    setStatus(`Decoding ${fileName} for browser playback…`);
    try {
      const response = await fetch("/api/woollytools/audio/convert", {
        method: "POST",
        body: form,
        credentials: "same-origin",
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `Audio conversion failed (HTTP ${response.status}).`);
      }
      const contentLength = Number(response.headers.get("content-length"));
      if (Number.isFinite(contentLength) && contentLength > MAX_AUDIO_PREVIEW_ZIP_BYTES) {
        throw new Error(`Decoded preview ZIP exceeds the ${formatSwitchBytes(MAX_AUDIO_PREVIEW_ZIP_BYTES)} browser limit.`);
      }
      const zipBlob = await response.blob();
      if (zipBlob.size > MAX_AUDIO_PREVIEW_ZIP_BYTES) {
        throw new Error(`Decoded preview ZIP exceeds the ${formatSwitchBytes(MAX_AUDIO_PREVIEW_ZIP_BYTES)} browser limit.`);
      }
      const entries = await readConvertedWavZip(new Uint8Array(await zipBlob.arrayBuffer()), window.JSZip);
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
  renderTree();
  renderDetails();
}
