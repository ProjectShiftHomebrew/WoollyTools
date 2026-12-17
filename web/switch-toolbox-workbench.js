import { extractSarcFile } from "./wiiu.js";
import { encodeSarc } from "./miyamoto-core.js";
import {
  encodeU8Archive,
  extractU8Archive,
  isNintendoLzHeader,
  isU8Archive,
} from "./u8.js";
import { compressionById, decompressedName, detectCompression, nintendoLzCompress, yaz0Compress } from "./compression.js";
import { detectExtraArchive, extraArchiveById } from "./switch-archives-extra.js";
import { BEA_ARCHIVE_FORMAT, beaMetadata, extractBeaFiles, isBeaArchive, readBea, writeBea } from "./bea.js";

export { BEA_ARCHIVE_FORMAT };
export const COMPRESSED_FILE_FORMAT = "Compressed file";

const MAX_INPUT_BYTES = 512 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 512 * 1024 * 1024;
const MAX_ZIP_BYTES = 256 * 1024 * 1024;
const MAX_VISIBLE_ENTRIES = 5_000;
const MAX_TEXT_PREVIEW_BYTES = 256 * 1024;
export const MAX_RAW_HEX_EDIT_BYTES = 64 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
export const GFA_ARCHIVE_FORMAT = "GFA (Good-Feel GfArch) archive";
const GFA_YWW_GFCP_OFFSET = 0x2000;
const GFA_VERSIONS = new Map([[0x0200, "2.0"], [0x0300, "3.0"], [0x0301, "3.1"]]);
const GFA_COMPRESSION = new Map([[0, "none"], [1, "bpe"], [3, "lz10"], [10, "zlib"]]);
let gfaRuntime = null;
let zstdRuntime = null;
let sarcRuntime = null;

/** Install the Zstandard codec used by BEA archives: { decompress(bytes, expectedSize), compress(bytes) }. */
export function setSwitchArchiveZstdRuntime(runtime) {
  zstdRuntime = runtime || null;
}

/** Install the WebAssembly SARC packer used when rebuilding edited archives. */
export function setSwitchArchiveSarcRuntime(runtime) {
  sarcRuntime = typeof runtime === "function" ? runtime : null;
}

/**
 * Install the WebAssembly GfArch reader/writer:
 * { extract(bytes), pack(files, version, compression, gfcpOffset, dataAlignment) }; offset 0 = default layout.
 * Slash-separated names are packed as real GfArch directory records.
 */
export function setSwitchArchiveGfaRuntime(runtime) {
  gfaRuntime = runtime || null;
}

export function isGfaArchive(bytes) {
  return bytes?.byteLength >= 4 && bytes[0] === 0x47 && bytes[1] === 0x46 && bytes[2] === 0x41 && bytes[3] === 0x43;
}

/** Read the GFAC/GFCP header fields needed to rebuild a GFA with its original settings. */
export function readGfaHeader(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 0x30 || !isGfaArchive(bytes)) throw new Error("Invalid or truncated GFAC header.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawVersion = view.getUint32(0x04, true);
  const version = GFA_VERSIONS.get(rawVersion);
  if (!version) throw new Error(`Unsupported GfArch version 0x${rawVersion.toString(16)}.`);
  const gfcpOffset = view.getUint32(0x14, true);
  const fileCount = view.getUint32(0x2c, true);
  const compressed = bytes[0x08] !== 0;
  let compression = "none";
  if (compressed) {
    if (gfcpOffset + 0x14 > bytes.byteLength
      || String.fromCharCode(...bytes.subarray(gfcpOffset, gfcpOffset + 4)) !== "GFCP") {
      throw new Error("The GFA compression header (GFCP) is missing or out of bounds.");
    }
    const rawCompression = view.getUint32(gfcpOffset + 0x08, true);
    compression = GFA_COMPRESSION.get(rawCompression);
    if (!compression) throw new Error(`Unsupported GFA compression type ${rawCompression}.`);
  }
  // Shipped YWW archives place each file on a 0x2000 boundary; detect the
  // alignment from the file records (directory records hold table pointers).
  let dataAlignment = 0x10000;
  for (let index = 0; index < fileCount && 0x30 + index * 16 + 16 <= bytes.byteLength; index += 1) {
    const record = 0x30 + index * 16;
    if (bytes[record + 7] & 1) continue;
    const size = view.getUint32(record + 8, true);
    const offset = view.getUint32(record + 12, true);
    if (!size) continue;
    while (dataAlignment > 0x10 && offset % dataAlignment) dataAlignment /= 2;
  }
  if (dataAlignment === 0x10000 && !fileCount) dataAlignment = 0x10;
  return {
    version,
    compression,
    gfcpOffset,
    fileCount,
    dataAlignment,
    ywwOffset: gfcpOffset === GFA_YWW_GFCP_OFFSET,
  };
}

/** Byte size of the GFA header, records and name table, counting one record per folder. */
function gfaFileTableEnd(files) {
  const encoder = new TextEncoder();
  const folders = new Set();
  let records = 0;
  let names = 0;
  for (const file of files) {
    const parts = file.name.split("/");
    for (let depth = 1; depth < parts.length; depth += 1) {
      const folder = parts.slice(0, depth).join("/");
      if (folders.has(folder)) continue;
      folders.add(folder);
      records += 1;
      names += encoder.encode(parts[depth - 1]).byteLength + 1;
    }
    records += 1;
    names += encoder.encode(parts.at(-1)).byteLength + 1;
  }
  return 0x30 + records * 0x10 + names;
}

/** GfArch tables sort names by their uppercase ASCII form, as in the shipped YWW archives. */
function compareGfaNames(left, right) {
  const a = left.name.toUpperCase();
  const b = right.name.toUpperCase();
  return a < b ? -1 : a > b ? 1 : 0;
}

function readGfaArchive(bytes, fileName) {
  if (!gfaRuntime) throw new Error("The GfArch WebAssembly runtime is not initialized.");
  const header = readGfaHeader(bytes);
  const extracted = Array.from(gfaRuntime.extract(bytes), (entry) => ({
    name: String(entry.name),
    data: entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data),
  }));
  let expanded = 0;
  for (const entry of extracted) {
    expanded += entry.data.byteLength;
    if (expanded > MAX_EXPANDED_BYTES) throw new Error("This GFA archive expands beyond the 512 MiB browser limit.");
  }
  const model = buildSwitchArchiveModel(extracted, fileName);
  model.format = GFA_ARCHIVE_FORMAT;
  model.compression = header.compression;
  model.gfa = header;
  return model;
}

function readBeaArchive(bytes, fileName) {
  const parsed = readBea(bytes);
  const expanded = parsed.files.reduce((total, file) => total + file.uncompressedSize, 0);
  if (expanded > MAX_EXPANDED_BYTES) throw new Error("This BEA archive expands beyond the 512 MiB browser limit.");
  if (parsed.files.some((file) => file.compressed) && !zstdRuntime) {
    throw new Error("The Zstandard WebAssembly runtime is not initialized.");
  }
  const files = extractBeaFiles(parsed, zstdRuntime?.decompress);
  const model = buildSwitchArchiveModel(files, fileName);
  model.format = BEA_ARCHIVE_FORMAT;
  model.compression = parsed.header.compressionName || (parsed.files.some((file) => file.compressed) ? "zstd" : undefined);
  model.bea = parsed;
  model.beaInfo = beaMetadata(parsed);
  return model;
}

function yaz0HoldsSarc(bytes) {
  // Decode only the first few output bytes: enough to see the SARC magic.
  let src = 16;
  const head = [];
  while (head.length < 4 && src < bytes.length) {
    const control = bytes[src++];
    for (let bit = 7; bit >= 0 && head.length < 4; bit -= 1) {
      if (!(control & (1 << bit))) return false;
      head.push(bytes[src++]);
    }
  }
  return String.fromCharCode(...head) === "SARC";
}

/** Switch Toolbox opens compressed files transparently; here the payload is one editable child entry. */
function readCompressedFile(bytes, fileName, format) {
  const { data, state } = format.decompress(bytes, fileName);
  if (data.byteLength > MAX_EXPANDED_BYTES) throw new Error(`This ${format.label} file expands beyond the 512 MiB browser limit.`);
  const model = buildSwitchArchiveModel([{ name: decompressedName(fileName, format), data }], fileName);
  model.format = COMPRESSED_FILE_FORMAT;
  model.compression = format.id;
  model.compressionLabel = format.label;
  model.compressionState = state || null;
  return model;
}

export function readSwitchArchive(input, fileName = "archive.sarc") {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength > MAX_INPUT_BYTES) {
    throw new Error("This browser archive reader is limited to 512 MiB input files.");
  }
  if (bytes.byteLength < 4) throw new Error("The selected file is too short to be a supported archive.");
  if (isGfaArchive(bytes)) return readGfaArchive(bytes, fileName);
  if (isBeaArchive(bytes)) return readBeaArchive(bytes, fileName);
  const extra = detectExtraArchive(bytes, fileName);
  if (extra) {
    const { entries, state } = extra.read(bytes, fileName);
    if (entries.reduce((total, entry) => total + entry.data.byteLength, 0) > MAX_EXPANDED_BYTES) {
      throw new Error(`This ${extra.label} expands beyond the 512 MiB browser limit.`);
    }
    const model = buildSwitchArchiveModel(entries, fileName);
    model.format = extra.label;
    model.extraArchive = extra.id;
    model.extraState = state;
    model.extraWritable = Boolean(extra.write);
    return model;
  }
  const wrapper = detectCompression(bytes, fileName);
  const yaz0Sarc = wrapper?.id === "yaz0" && yaz0HoldsSarc(bytes);
  if (wrapper && !yaz0Sarc && !(isNintendoLzHeader(bytes) && /\.(u8|arc|cmparc)$/i.test(fileName))) {
    return readCompressedFile(bytes, fileName, wrapper);
  }
  if (isU8Archive(bytes) || (isNintendoLzHeader(bytes) && /\.(u8|arc|cmparc)$/i.test(fileName))
    || /\.u8$/i.test(fileName)) {
    const parsed = extractU8Archive(bytes);
    const model = buildSwitchArchiveModel(parsed.entries, fileName);
    model.format = parsed.format;
    model.compression = parsed.compression || undefined;
    model.byteOrder = parsed.byteOrder;
    model.nodeCount = parsed.nodeCount;
    return model;
  }
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic !== "SARC" && magic !== "Yaz0") {
    throw new Error(`The file is not a supported U8/SARC/Yaz0 archive (found ${magic}).`);
  }
  if (magic === "Yaz0") {
    if (bytes.byteLength < 8) throw new Error("The Yaz0 header is incomplete.");
    const expandedSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, false);
    if (expandedSize > MAX_EXPANDED_BYTES) {
      throw new Error("This Yaz0 archive expands beyond the 512 MiB browser limit.");
    }
  }
  const entries = extractSarcFile(bytes);
  const model = buildSwitchArchiveModel(entries, fileName);
  model.format = magic === "Yaz0" ? "Yaz0/SZS archive" : "SARC archive";
  model.compression = magic === "Yaz0" ? "Yaz0" : undefined;
  return model;
}

export function buildSwitchArchiveModel(entries, fileName = "archive.sarc") {
  if (!Array.isArray(entries)) throw new Error("The archive reader returned an invalid file table.");
  let totalBytes = 0;
  const files = new Set();
  const directories = new Set();
  const normalized = entries.map((entry, index) => {
    const originalPath = String(entry?.path || entry?.name || `file_${String(index + 1).padStart(5, "0")}.bin`);
    const path = originalPath.replace(/\\/g, "/");
    const parts = path.split("/");
    if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) ||
        parts.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) {
      throw new Error(`Archive entry ${index + 1} has an unsafe path: ${originalPath}`);
    }
    if (files.has(path)) throw new Error(`The archive contains duplicate entry path: ${path}`);
    if (directories.has(path)) {
      throw new Error(`Archive paths conflict between a file and folder at ${path}`);
    }
    for (let depth = 1; depth < parts.length; depth += 1) {
      const parentPath = parts.slice(0, depth).join("/");
      if (files.has(parentPath)) {
        throw new Error(`Archive paths conflict between a file and folder: ${parentPath} and ${path}`);
      }
      directories.add(parentPath);
    }
    files.add(path);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || 0);
    totalBytes += data.byteLength;
    return { id: String(index), path, name: path.split("/").at(-1), data, size: data.byteLength };
  });
  normalized.sort((left, right) => left.path.localeCompare(right.path));
  return {
    fileName,
    entries: normalized,
    totalBytes,
    canZip: totalBytes <= MAX_ZIP_BYTES,
  };
}

export function getSwitchArchiveZipEntries(entries, query = "") {
  if (!Array.isArray(entries)) throw new Error("Select a supported archive before exporting its contents.");
  const normalizedQuery = String(query).trim().toLocaleLowerCase();
  const matches = entries.filter((entry) => {
    const path = String(entry?.path || entry?.name || "");
    return !normalizedQuery || path.toLocaleLowerCase().includes(normalizedQuery);
  });
  if (!matches.length) throw new Error("No archive entries match the ZIP filter.");
  const seen = new Set();
  let totalBytes = 0;
  return matches.map((entry) => {
    const originalPath = String(entry?.path || entry?.name || "");
    const path = originalPath.replace(/\\/g, "/");
    const parts = path.split("/");
    if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) ||
        parts.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) {
      throw new Error(`Unsafe archive path cannot be exported to ZIP: ${originalPath}`);
    }
    if (seen.has(path)) throw new Error(`Duplicate archive path cannot be exported safely: ${path}`);
    seen.add(path);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || 0);
    totalBytes += data.byteLength;
    if (totalBytes > MAX_ZIP_BYTES) {
      throw new Error("The filtered ZIP contents exceed the 256 MiB browser export limit.");
    }
    return { path, data };
  });
}

export function removeSwitchArchiveEntries(entries, query = "") {
  if (!Array.isArray(entries)) throw new Error("Select a supported archive before deleting its contents.");
  const normalizedQuery = String(query).trim().toLocaleLowerCase();
  if (!normalizedQuery) throw new Error("Enter a path filter before deleting archive entries.");
  const removed = entries.filter((entry) =>
    String(entry?.path || entry?.name || "").toLocaleLowerCase().includes(normalizedQuery));
  if (!removed.length) throw new Error("No archive entries match the current filter.");
  const removedSet = new Set(removed);
  return {
    removed,
    remaining: entries.filter((entry) => !removedSet.has(entry)),
  };
}

export function addSwitchArchiveEntries(archive, additions) {
  if (!Array.isArray(archive?.entries) || !Array.isArray(additions) || !additions.length) {
    throw new Error("Select a supported archive and one or more files to add.");
  }
  const paths = new Set();
  const existingPaths = archive.entries.map((entry) => String(entry.path || entry.name || "").replace(/\\/g, "/"));
  const normalized = additions.map((entry) => {
    const path = String(entry?.path || "").replace(/\\/g, "/");
    const parts = path.split("/");
    if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) ||
        parts.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) {
      throw new Error(`Enter a safe relative archive path for ${path || "each file"}.`);
    }
    if (archive.format === "U8 archive" && [...path].some((character) => character.charCodeAt(0) > 0x7f)) {
      throw new Error("U8 archive filenames must use ASCII characters.");
    }
    if (paths.has(path)) throw new Error(`Duplicate new archive path: ${path}`);
    paths.add(path);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || 0);
    return { name: path, path, data, size: data.byteLength };
  });
  const totalAddedBytes = normalized.reduce((total, entry) => total + entry.size, 0);
  if (totalAddedBytes > MAX_INPUT_BYTES) throw new Error("The selected files exceed the 512 MiB browser limit.");
  for (let index = 0; index < normalized.length; index += 1) {
    const entry = normalized[index];
    for (const existingPath of existingPaths) {
      if (existingPath === entry.path || existingPath.startsWith(`${entry.path}/`) ||
          entry.path.startsWith(`${existingPath}/`)) {
        throw new Error(`The path ${entry.path} conflicts with existing archive contents at ${existingPath}.`);
      }
    }
    for (let other = index + 1; other < normalized.length; other += 1) {
      const otherPath = normalized[other].path;
      if (otherPath === entry.path || otherPath.startsWith(`${entry.path}/`) ||
          entry.path.startsWith(`${otherPath}/`)) {
        throw new Error(`New archive paths conflict: ${entry.path} and ${otherPath}.`);
      }
    }
  }
  return [...archive.entries, ...normalized];
}

export function replaceSwitchArchiveEntries(archive, replacements) {
  if (!Array.isArray(archive?.entries) || !Array.isArray(replacements) || !replacements.length) {
    throw new Error("Select a supported archive and one or more replacement files.");
  }
  const byPath = new Map();
  for (const entry of archive.entries) {
    const path = String(entry?.path || entry?.name || "").replace(/\\/g, "/");
    const matches = byPath.get(path) || [];
    matches.push(entry);
    byPath.set(path, matches);
  }
  const planned = replacements.map((entry) => {
    const path = String(entry?.path || "").replace(/\\/g, "/");
    const parts = path.split("/");
    if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) ||
        parts.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) {
      throw new Error(`Enter a safe relative archive path for ${path || "each replacement"}.`);
    }
    if (archive.format === "U8 archive" && [...path].some((character) => character.charCodeAt(0) > 0x7f)) {
      throw new Error("U8 archive filenames must use ASCII characters.");
    }
    const matches = byPath.get(path) || [];
    if (matches.length !== 1) {
      throw new Error(matches.length
        ? `The archive has duplicate entries at ${path}; refusing an ambiguous replacement.`
        : `No archive entry exists at ${path}; replacement paths must match existing files.`);
    }
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data || 0);
    return { source: matches[0], path, data, size: data.byteLength };
  });
  if (new Set(planned.map((entry) => entry.source)).size !== planned.length) {
    throw new Error("Choose each archive replacement path only once.");
  }
  if (planned.reduce((total, entry) => total + entry.size, 0) > MAX_INPUT_BYTES) {
    throw new Error("The selected files exceed the 512 MiB browser limit.");
  }
  const replacementBySource = new Map(planned.map((entry) => [entry.source, entry]));
  return archive.entries.map((entry) => {
    const replacement = replacementBySource.get(entry);
    return replacement
      ? { ...entry, data: replacement.data, size: replacement.size }
      : entry;
  });
}

export function renameSwitchArchiveEntries(archive, query, sourcePrefix, destinationPrefix) {
  if (!Array.isArray(archive?.entries)) throw new Error("Select a supported archive before renaming files.");
  const filter = String(query ?? "").trim().toLocaleLowerCase();
  const source = String(sourcePrefix ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
  const destination = String(destinationPrefix ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!filter) throw new Error("Enter a path filter before batch renaming archive entries.");
  if (!source) throw new Error("Enter the existing path prefix to rename.");
  const safePrefix = (path, allowEmpty = false) => {
    if (!path && allowEmpty) return;
    const parts = path.split("/");
    if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) ||
        parts.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) {
      throw new Error(`Enter a safe relative archive path prefix for ${path || "the destination"}.`);
    }
  };
  safePrefix(source);
  safePrefix(destination, true);
  const selected = archive.entries.filter((entry) =>
    String(entry?.path || entry?.name || "").toLocaleLowerCase().includes(filter));
  if (!selected.length) throw new Error("No archive entries match the current filter.");
  const planned = selected.map((entry) => {
    const path = String(entry?.path || entry?.name || "").replace(/\\/g, "/");
    if (path !== source && !path.startsWith(`${source}/`)) {
      throw new Error(`The filtered entry ${path} is not inside ${source}.`);
    }
    const suffix = path === source ? "" : path.slice(source.length + 1);
    const nextPath = destination ? (suffix ? `${destination}/${suffix}` : destination) : suffix;
    safePrefix(nextPath);
    if (archive.format === "U8 archive" && [...nextPath].some((character) => character.charCodeAt(0) > 0x7f)) {
      throw new Error("U8 archive filenames must use ASCII characters.");
    }
    return { entry, oldPath: path, path: nextPath };
  });
  if (planned.every(({ oldPath, path }) => oldPath === path)) {
    throw new Error("The batch rename does not change any archive paths.");
  }
  const selectedSet = new Set(selected);
  const candidatePaths = [];
  for (const item of planned) {
    if (candidatePaths.some((path) => path === item.path || path.startsWith(`${item.path}/`) ||
        item.path.startsWith(`${path}/`))) {
      throw new Error(`The batch would create conflicting archive paths at ${item.path}.`);
    }
    candidatePaths.push(item.path);
    const collision = archive.entries.find((entry) => {
      if (selectedSet.has(entry)) return false;
      const path = String(entry?.path || entry?.name || "").replace(/\\/g, "/");
      return path === item.path || path.startsWith(`${item.path}/`) || item.path.startsWith(`${path}/`);
    });
    if (collision) throw new Error(`The path ${item.path} conflicts with existing archive contents at ${collision.path || collision.name}.`);
  }
  const renamed = new Map(planned.map(({ entry, path }) => [entry, path]));
  return archive.entries.map((entry) => {
    const path = renamed.get(entry);
    return path
      ? { ...entry, name: path.split("/").at(-1), path }
      : entry;
  });
}

export function rebuildSwitchArchive(model, entries = model?.entries) {
  if (!Array.isArray(entries)) throw new Error("Open an editable U8 or SARC archive first.");
  const fileName = model.fileName || model.metadata?.file;
  const byteOrder = model.byteOrder || model.metadata?.byteOrder;
  const compression = model.compression || model.metadata?.compression;
  if (typeof fileName !== "string" || !fileName) throw new Error("The source archive file name is missing.");
  const sourceEntries = entries.map((entry) => ({
    name: String(entry?.path || entry?.name || ""),
    data: entry?.data instanceof Uint8Array ? entry.data : new Uint8Array(entry?.data || 0),
  }));
  if (model.format === "U8 archive") {
    let bytes = encodeU8Archive(sourceEntries, { byteOrder });
    if (compression === "Nintendo LZ10") bytes = nintendoLzCompress(bytes, 0x10);
    if (compression === "Nintendo LZ11") bytes = nintendoLzCompress(bytes, 0x11);
    if (bytes.length > MAX_INPUT_BYTES) throw new Error("The rebuilt archive exceeds the 512 MiB browser limit.");
    return { bytes, fileName, format: model.format };
  }
  if (model.format === "SARC archive" || model.format === "Yaz0/SZS archive" || model.format === "SARC / SZS archive") {
    const alignedEntries = sourceEntries.map((entry) => {
      const extension = entry.name.slice(entry.name.lastIndexOf(".")).toLowerCase();
      const alignment = [".bntx", ".bfres"].includes(extension) ? 0x2000
        : [".bffnt", ".ffnt", ".bflim"].includes(extension) ? 0x80
          : [".msbt", ".byaml", ".byml", ".bflyt", ".bflan"].includes(extension) ? 0x10 : 4;
      return { ...entry, alignment };
    });
    let bytes = sarcRuntime
      ? new Uint8Array(sarcRuntime(alignedEntries, 4))
      : encodeSarc(alignedEntries);
    if (compression === "Yaz0") bytes = yaz0Compress(bytes);
    if (bytes.length > MAX_INPUT_BYTES) throw new Error("The rebuilt archive exceeds the 512 MiB browser limit.");
    return { bytes, fileName, format: model.format };
  }
  if (model.format === GFA_ARCHIVE_FORMAT) {
    if (!gfaRuntime) throw new Error("The GfArch WebAssembly runtime is not initialized.");
    const header = model.gfa || model.metadata?.gfa;
    if (!header?.version || !header?.compression) throw new Error("The original GFA version and compression settings are missing.");
    if (!sourceEntries.length) throw new Error("This GFA has no files. Add files before rebuilding, or download the original unchanged.");
    const seen = new Set();
    for (const entry of sourceEntries) {
      if (seen.has(entry.name)) throw new Error(`Duplicate GFA path cannot be packed: ${entry.name}`);
      seen.add(entry.name);
    }
    const files = [...sourceEntries].sort(compareGfaNames);
    // Keep the source GFCP payload offset (0x2000 for most Yoshi's Woolly World archives)
    // while the rebuilt file table still fits before it; otherwise use the default layout.
    const originalOffset = Number(header.gfcpOffset) || 0;
    const keepOffset = originalOffset > 0 && originalOffset % 0x10 === 0 && gfaFileTableEnd(files) <= originalOffset;
    const alignment = Number(header.dataAlignment) || 0x10;
    const keepAlignment = keepOffset && alignment > 0x10 && originalOffset % alignment === 0;
    const bytes = new Uint8Array(gfaRuntime.pack(files, header.version, header.compression,
      keepOffset ? originalOffset : 0, keepAlignment ? alignment : 0x10));
    if (bytes.length > MAX_INPUT_BYTES) throw new Error("The rebuilt archive exceeds the 512 MiB browser limit.");
    const warnings = originalOffset && !keepOffset
      ? [`The file table no longer fits before the original 0x${originalOffset.toString(16)} payload offset, so the default offset was used.`]
      : [];
    return { bytes, fileName, format: model.format, warnings };
  }
  if (model.format === BEA_ARCHIVE_FORMAT) {
    const parsed = model.bea;
    if (!parsed?.header) throw new Error("The original BEA header is missing.");
    // Keep the shipped file order (it is also the dictionary/record order); new files go last.
    const order = new Map(parsed.files.map((file, index) => [file.name, index]));
    const ordered = sourceEntries
      .map((entry, index) => ({ entry, rank: order.has(entry.name) ? order.get(entry.name) : parsed.files.length + index }))
      .sort((left, right) => left.rank - right.rank)
      .map(({ entry }) => entry);
    const { bytes, warnings } = writeBea(parsed, ordered, zstdRuntime?.compress);
    if (bytes.length > MAX_INPUT_BYTES) throw new Error("The rebuilt archive exceeds the 512 MiB browser limit.");
    return { bytes, fileName, format: model.format, warnings };
  }
  const extra = model.extraArchive ? extraArchiveById(model.extraArchive) : null;
  if (extra) {
    if (!extra.write) throw new Error(`${extra.label} files are read-only (Switch Toolbox cannot save them either).`);
    const seen = new Set();
    for (const entry of sourceEntries) {
      if (seen.has(entry.name)) throw new Error(`Duplicate archive path: ${entry.name}`);
      seen.add(entry.name);
    }
    const bytes = extra.write(sourceEntries, model.extraState);
    if (bytes.length > MAX_INPUT_BYTES) throw new Error("The rebuilt archive exceeds the 512 MiB browser limit.");
    return { bytes, fileName, format: model.format };
  }
  if (model.format === COMPRESSED_FILE_FORMAT) {
    if (sourceEntries.length !== 1) throw new Error("A compressed file holds exactly one file; keep a single entry before recompressing.");
    const bytes = compressionById(compression).compress(sourceEntries[0].data, model.compressionState);
    return { bytes, fileName, format: model.format };
  }
  throw new Error("Rebuilding is supported for U8, SARC, Yaz0/SZS, GFA, BEA, and compressed files only.");
}

export function renameSwitchArchiveEntry(archive, sourcePath, destinationPath) {
  if (!Array.isArray(archive?.entries)) throw new Error("Select an entry inside a supported archive first.");
  const normalize = (path) => String(path || "").replace(/\\/g, "/");
  const source = normalize(sourcePath);
  const destination = normalize(destinationPath).trim();
  const parts = destination.split("/");
  if (!destination || destination.startsWith("/") || /^[a-z]:/i.test(destination)
    || parts.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) {
    throw new Error("Enter a safe relative archive path such as folder/file.bin.");
  }
  if (archive.format === "U8 archive" && [...destination].some((character) => character.charCodeAt(0) > 0x7f)) {
    throw new Error("U8 archive filenames must use ASCII characters.");
  }
  const entryIndex = archive.entries.findIndex((entry) => normalize(entry.path || entry.name) === source);
  if (entryIndex < 0) throw new Error(`Could not find ${source} in the selected archive.`);
  for (let index = 0; index < archive.entries.length; index += 1) {
    if (index === entryIndex) continue;
    const existing = normalize(archive.entries[index].path || archive.entries[index].name);
    if (existing === destination || existing.startsWith(`${destination}/`) || destination.startsWith(`${existing}/`)) {
      throw new Error(`The path ${destination} conflicts with existing archive contents.`);
    }
  }
  const entry = archive.entries[entryIndex];
  entry.path = destination;
  entry.name = destination.split("/").at(-1);
  return entry;
}

export function replaceSwitchArchiveEntryData(archive, entryPath, inputBytes) {
  if (!Array.isArray(archive?.entries)) throw new Error("Select an entry inside a supported archive first.");
  const path = String(entryPath || "").replace(/\\/g, "/");
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes || 0);
  const entryIndex = archive.entries.findIndex((entry) => String(entry.path || entry.name || "").replace(/\\/g, "/") === path);
  if (entryIndex < 0) throw new Error(`Could not find ${path} in the selected archive.`);
  const previous = archive.entries[entryIndex];
  const updated = { ...previous, data: bytes, size: bytes.length };
  archive.entries[entryIndex] = updated;
  return updated;
}

export function propagateSwitchArchiveModelToParent(childArchive, parentArchive, entryPath) {
  if (!childArchive?.analysis || !parentArchive?.analysis) {
    throw new Error("Both nested and parent archive models must be open before propagating edits.");
  }
  const rebuilt = rebuildSwitchArchive(childArchive.analysis);
  childArchive.data = rebuilt.bytes;
  replaceSwitchArchiveEntryData(parentArchive.analysis, entryPath, rebuilt.bytes);
  return rebuilt;
}

export function filterSwitchArchiveEntries(entries, query = "") {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return entries;
  return entries.filter((entry) => entry.path.toLocaleLowerCase().includes(term));
}

export function describeSwitchEntry(entry) {
  const bytes = entry.data;
  const name = entry.name.toLowerCase();
  if (isPng(bytes)) return { kind: "image", mime: "image/png" };
  if (isJpeg(bytes)) return { kind: "image", mime: "image/jpeg" };
  if (isGif(bytes)) return { kind: "image", mime: "image/gif" };
  if (isWebp(bytes)) return { kind: "image", mime: "image/webp" };
  const textExtension = /\.(json|xml|ya?ml|txt|csv|md|ini|cfg|frag|vert|glsl|shader)$/i.test(name);
  if (textExtension && bytes.byteLength <= MAX_TEXT_PREVIEW_BYTES) {
    try {
      const text = decoder.decode(bytes);
      if (!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) return { kind: "text", text };
    } catch {
      // Keep binary and malformed text files in the hex preview.
    }
  }
  return { kind: "hex", text: formatHexPreview(bytes) };
}

export function formatHexPreview(bytes, limit = 256) {
  const shown = bytes.subarray(0, limit);
  const lines = [];
  for (let offset = 0; offset < shown.length; offset += 16) {
    const row = shown.subarray(offset, offset + 16);
    const hex = Array.from(row, (byte) => byte.toString(16).padStart(2, "0")).join(" ").padEnd(47, " ");
    const ascii = Array.from(row, (byte) => (byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : ".")).join("");
    lines.push(`${offset.toString(16).padStart(8, "0")}  ${hex}  ${ascii}`);
  }
  if (bytes.byteLength > shown.length) lines.push(`… ${bytes.byteLength - shown.length} more bytes`);
  return lines.join("\n");
}

export function formatSwitchHexEditorInput(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  if (bytes.byteLength > MAX_RAW_HEX_EDIT_BYTES) {
    throw new RangeError(`The hex editor is limited to ${MAX_RAW_HEX_EDIT_BYTES} bytes.`);
  }
  const lines = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    lines.push(Array.from(bytes.subarray(offset, offset + 16), (byte) =>
      byte.toString(16).padStart(2, "0")).join(" "));
  }
  return lines.join("\n");
}

export function parseSwitchHexEditorInput(input, expectedLength) {
  const compact = String(input ?? "").replace(/\s+/g, "");
  if (compact && (!/^[\da-f]+$/i.test(compact) || compact.length % 2 !== 0)) {
    throw new Error("Enter complete hexadecimal byte pairs, separated by spaces or line breaks.");
  }
  const length = compact.length / 2;
  if (length > MAX_RAW_HEX_EDIT_BYTES) {
    throw new RangeError(`The hex editor is limited to ${MAX_RAW_HEX_EDIT_BYTES} bytes.`);
  }
  if (!Number.isInteger(expectedLength) || expectedLength < 0 || expectedLength > MAX_RAW_HEX_EDIT_BYTES) {
    throw new RangeError(`Only files up to ${MAX_RAW_HEX_EDIT_BYTES} bytes can be edited here.`);
  }
  if (length !== expectedLength) {
    throw new RangeError(`Keep the entry at exactly ${expectedLength} bytes; this editor does not add or remove bytes.`);
  }
  return Uint8Array.from({ length }, (_, index) => Number.parseInt(compact.slice(index * 2, index * 2 + 2), 16));
}

export function formatSwitchBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

export function mountSwitchToolboxWorkbench(root) {
  if (!root) throw new Error("The Switch Toolbox workbench is missing from the page.");
  const input = root.querySelector("#switchArchiveInput");
  const fileName = root.querySelector("#switchArchiveName");
  const summary = root.querySelector("#switchArchiveSummary");
  const status = root.querySelector("#switchArchiveStatus");
  const search = root.querySelector("#switchArchiveSearch");
  const list = root.querySelector("#switchArchiveEntries");
  const preview = root.querySelector("#switchArchivePreview");
  const downloadSelected = root.querySelector("#switchDownloadSelected");
  const downloadZip = root.querySelector("#switchDownloadZip");
  let model = null;
  let selected = null;
  let previewUrl = null;

  const setStatus = (message, kind = "") => {
    status.textContent = message;
    status.className = `switch-archive-status ${kind}`.trim();
  };
  const revokePreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  };
  const renderPreview = (entry) => {
    revokePreview();
    selected = entry;
    downloadSelected.disabled = !entry;
    preview.replaceChildren();
    if (!entry) {
      preview.textContent = "Select a file to preview its contents.";
      return;
    }
    const heading = document.createElement("div");
    heading.className = "switch-preview-heading";
    const title = document.createElement("strong");
    title.textContent = entry.path;
    const detail = document.createElement("span");
    detail.textContent = `${formatSwitchBytes(entry.size)} · ${entry.size.toLocaleString()} bytes`;
    heading.append(title, detail);
    preview.append(heading);

    const description = describeSwitchEntry(entry);
    if (description.kind === "image") {
      previewUrl = URL.createObjectURL(new Blob([entry.data], { type: description.mime }));
      const image = document.createElement("img");
      image.className = "switch-preview-image";
      image.alt = entry.name;
      image.src = previewUrl;
      preview.append(image);
    } else {
      const pre = document.createElement("pre");
      pre.className = "switch-preview-text";
      pre.textContent = description.text;
      preview.append(pre);
    }
  };

  const renderEntries = () => {
    list.replaceChildren();
    if (!model) return;
    const filtered = filterSwitchArchiveEntries(model.entries, search.value);
    const shown = filtered.slice(0, MAX_VISIBLE_ENTRIES);
    const fragment = document.createDocumentFragment();
    for (const entry of shown) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "switch-archive-entry";
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(selected?.id === entry.id));
      button.title = entry.path;
      const path = document.createElement("span");
      path.className = "switch-archive-entry-path";
      path.textContent = entry.path;
      const size = document.createElement("span");
      size.className = "switch-archive-entry-size";
      size.textContent = formatSwitchBytes(entry.size);
      button.append(path, size);
      button.addEventListener("click", () => {
        renderPreview(entry);
        renderEntries();
      });
      fragment.append(button);
    }
    list.append(fragment);
    const remaining = filtered.length - shown.length;
    summary.textContent = `${model.entries.length.toLocaleString()} files · ${formatSwitchBytes(model.totalBytes)} expanded${filtered.length !== model.entries.length ? ` · ${filtered.length.toLocaleString()} matches` : ""}${remaining > 0 ? ` · showing first ${MAX_VISIBLE_ENTRIES.toLocaleString()}` : ""}`;
  };

  input.addEventListener("change", async () => {
    revokePreview();
    model = null;
    selected = null;
    search.value = "";
    search.disabled = true;
    list.replaceChildren();
    renderPreview(null);
    downloadZip.disabled = true;
    const file = input.files?.[0];
    fileName.textContent = file ? `${file.name} · ${formatSwitchBytes(file.size)}` : "No archive selected";
    summary.textContent = "";
    if (!file) {
      setStatus("Choose a local U8, LZ10/LZ11 ARC, SARC, or Yaz0/SZS archive.");
      return;
    }
    if (file.size > MAX_INPUT_BYTES) {
      setStatus("This browser workbench accepts archive files up to 512 MiB.", "bad");
      return;
    }
    setStatus("Reading and indexing the archive locally…");
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      model = readSwitchArchive(bytes, file.name);
      downloadZip.disabled = !model.canZip || model.entries.length === 0;
      search.disabled = model.entries.length === 0;
      setStatus(
        model.canZip
          ? "Archive loaded locally. No upload or server extraction was used."
          : "Archive loaded locally. Expanded data is over the 256 MiB ZIP export limit; download entries individually.",
        model.canZip ? "good" : "",
      );
      renderEntries();
    } catch (error) {
      model = null;
      setStatus(error.message || String(error), "bad");
    }
  });
  search.addEventListener("input", renderEntries);
  downloadSelected.addEventListener("click", () => {
    if (!selected) return;
    saveBlob(new Blob([selected.data]), selected.name);
  });
  downloadZip.addEventListener("click", async () => {
    if (!model?.canZip) return;
    downloadZip.disabled = true;
    setStatus("Building a ZIP in this browser…");
    try {
      const zip = new window.JSZip();
      for (const entry of model.entries) zip.file(entry.path, entry.data);
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 3 } });
      saveBlob(blob, `${safeFileName(model.fileName)}_files.zip`);
      setStatus("ZIP created and downloaded locally.", "good");
    } catch (error) {
      setStatus(`ZIP export failed: ${error.message || String(error)}`, "bad");
    } finally {
      downloadZip.disabled = !model?.canZip;
    }
  });
  window.addEventListener("pagehide", revokePreview, { once: true });
  setStatus("Choose a local U8, LZ10/LZ11 ARC, SARC, or Yaz0/SZS archive.");
}

function safeFileName(name) {
  return String(name || "archive").replace(/\.[^.]*$/, "").replace(/[^a-z0-9._-]+/gi, "_").slice(0, 100) || "archive";
}

function saveBlob(blob, name) {
  let url = "";
  let anchor = null;
  try {
    const basename = String(name || "download.bin").replace(/\\/g, "/").split("/").pop() || "download.bin";
    url = URL.createObjectURL(blob);
    anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = basename.replace(/[\\/:*?"<>|]+/g, "_");
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (error) {
    anchor?.remove();
    if (url) URL.revokeObjectURL(url);
    const statusElement = document.querySelector("#switchArchiveStatus");
    if (statusElement) {
      statusElement.textContent = `Download failed: ${error instanceof Error ? error.message : String(error)}`;
      statusElement.className = "switch-archive-status bad";
    }
    throw error;
  }
}

function startsWith(bytes, signature) {
  return signature.every((value, index) => bytes[index] === value);
}
function isPng(bytes) { return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); }
function isJpeg(bytes) { return startsWith(bytes, [0xff, 0xd8, 0xff]); }
function isGif(bytes) { return startsWith(bytes, [0x47, 0x49, 0x46, 0x38]); }
function isWebp(bytes) {
  return bytes.length >= 12
    && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF"
    && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
}
