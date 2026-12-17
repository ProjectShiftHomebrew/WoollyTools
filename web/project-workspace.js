// In-memory offline mod project manager. Game data remains only in RAM until
// the user explicitly downloads a mod ZIP or a .woollytools-wbx snapshot.
import { CONSOLES, detectGameFromDump, findTitleIdInText } from "./title-ids.js";
import { patchResourceSizeTable, readResourceSizeTable, writeResourceSizeTable } from "./rstb.js";
import { decodeByaml, encodeByaml } from "./byaml.js";
import { decodeMsbt, encodeMsbtMessages } from "./msbt.js";

export const PROJECT_CREDITS = `# WoollyTools — Thanks and Credits

## A note of thanks

I built WoollyTools because people in the homebrew community showed me that curiosity, patience, and generosity can turn an idea into something real. This project carries a little of every person and community that encouraged me along the way. To everyone listed here: thank you for making the hard days easier, for sharing what you know, and for reminding me that I belong in this community too.

### Special thanks

- ZXMany, Mayro, SmallAnt, Failboat: For introducing me to the modding community. Thank you for opening a door into a world I did not know I could be part of. Your creativity with games I love inspired me to learn, experiment, and make something of my own.
- Funkyscott47: For inspiring me to start my first homebrew creations—I barely knew you, but you were like a mentor to me in the modding world. That encouragement stayed with me long after those first steps, and I carry it with me whenever I take on something new.
- TheHopefulLover (Omar): For being my friend all the way. Your friendship has meant more than I can fit into a credits file, and I am grateful you have been there through this journey.
- Star_Of_The_Sea: For being my emotional support throughout all the highs and lows, good and bad, success and pain. Your kindness helped me keep going when I needed it most, and I will always be grateful for that.
- Eaglercraft & Hosting Haven Community & Homebrew: For showing me that you can do anything no matter what big corps say. You made creativity feel open to everyone, and that belief is at the heart of this project.
- KindKid27, MrGreen, and the Hosting Haven Staff: For being my coding emotional support and letting me in your world :) Love y'all, you're the best people a guy could ask for <3 You made room for me, encouraged me, and helped make this community feel like home.

This project is dedicated with love to the friends, creators, and communities who helped me find my place in homebrew. Every tool in this workbench is a small thank-you.

## Open-source tools and research

- KillzXGaming & Contributors — Switch Toolbox (GPL-3.0) for format research and editor inspiration.
- Swiftshine — Tangle & gfarch-rs (MIT) for Rust GfArch archive handling.
- AboodXD — GTX Extractor (GPL-3.0) & GX2 surface swizzling research.
- LordNed — BFRES-Extractor for BFRES subfile extraction architecture.
- Rust & WebAssembly (wasm-pack / wasm-bindgen), Three.js, and JSZip teams — For enabling offline client-side compilation, 3D rendering, and archive packaging directly in the browser.

See the project repository's THIRD_PARTY_NOTICES.md for applicable license notices and full attribution details.
`;

const safePart = (value, fallback) => String(value || fallback).trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/\.+$/g, "") || fallback;
const timestamp = () => new Date().toISOString();
export const MAX_PROJECT_SNAPSHOT_DATA_BYTES = 512 * 1024 * 1024;
export const MAX_PROJECT_SNAPSHOT_ARCHIVE_BYTES = 768 * 1024 * 1024;
const formatBytes = (bytes) => `${Math.round(bytes / (1024 * 1024))} MiB`;
function assertSnapshotDataSize(bytes) {
  if (bytes > MAX_PROJECT_SNAPSHOT_DATA_BYTES) {
    throw new RangeError(
      `Project snapshots are limited to ${formatBytes(MAX_PROJECT_SNAPSHOT_DATA_BYTES)} of edited files, merge baselines, and source-table data. Remove some edits or use direct folder export for mod files.`,
    );
  }
}
function snapshotZipError(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (/out of memory|allocation failed|invalid typed array length|array buffer allocation|maximum call stack/i.test(message)) {
    return new RangeError(
      `The browser ran out of memory while processing this project snapshot. The ZIP fallback is limited to ${formatBytes(MAX_PROJECT_SNAPSHOT_DATA_BYTES)} of expanded project data and ${formatBytes(MAX_PROJECT_SNAPSHOT_ARCHIVE_BYTES)} per snapshot archive. Reduce the snapshot size or use direct folder export for mod files.`,
    );
  }
  return error;
}
function archiveByteLength(bytes) {
  if (bytes instanceof ArrayBuffer) return bytes.byteLength;
  if (ArrayBuffer.isView(bytes)) return bytes.byteLength;
  return null;
}
const isSizeTable = (bytes) => String.fromCharCode(...bytes.subarray(0, 6)) === "RESTBL" ||
  String.fromCharCode(...bytes.subarray(0, 4)) === "RSTB";

function normalizeProjectPath(input) {
  const path = String(input ?? "").replace(/\\/g, "/");
  const parts = path.split("/");
  if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) ||
      parts.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) {
    throw new Error("Project file path escapes the selected root and must stay inside the project folder.");
  }
  return path;
}

export function normalizeSecondaryModPath(input) {
  const path = String(input || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = path.split("/").filter((part) => part && part !== ".");
  if (!parts.length || parts.includes("..")) throw new Error("Secondary mod contains an unsafe file path.");
  const anchor = parts.findIndex((part) => /^(?:romfs|content|files)$/i.test(part));
  const relative = anchor >= 0 ? parts.slice(anchor + (parts[anchor].toLowerCase() === "files" ? 1 : 0)) : parts;
  if (!relative.length) throw new Error("Secondary mod entry has no file path.");
  return relative.join("/");
}

function sameValue(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left), rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

const MISSING = Symbol("missing");
const cloneValue = (value) => value === MISSING ? MISSING : structuredClone(value);

function mergeThreeWay(base, current, incoming, path, conflicts) {
  if (sameValue(current, base)) return cloneValue(incoming);
  if (sameValue(incoming, base) || sameValue(current, incoming)) return cloneValue(current);
  const baseArray = Array.isArray(base), currentArray = Array.isArray(current), incomingArray = Array.isArray(incoming);
  if (baseArray && currentArray && incomingArray &&
      base.length === current.length && base.length === incoming.length) {
    return base.map((value, index) => mergeThreeWay(value, current[index], incoming[index], `${path}[${index}]`, conflicts));
  }
  const isObject = (value) => value !== MISSING && value !== null && typeof value === "object" && !Array.isArray(value);
  if (isObject(base) && isObject(current) && isObject(incoming)) {
    const result = {};
    const keys = new Set([...Object.keys(base), ...Object.keys(current), ...Object.keys(incoming)]);
    for (const key of keys) {
      const baseHas = Object.hasOwn(base, key), currentHas = Object.hasOwn(current, key), incomingHas = Object.hasOwn(incoming, key);
      const baseValue = baseHas ? base[key] : MISSING;
      const currentValue = currentHas ? current[key] : MISSING;
      const incomingValue = incomingHas ? incoming[key] : MISSING;
      const set = (value) => Object.defineProperty(result, key, {
        value, enumerable: true, configurable: true, writable: true,
      });
      if (!baseHas) {
        if (currentHas && incomingHas) {
          const merged = mergeThreeWay(MISSING, currentValue, incomingValue, `${path}.${key}`, conflicts);
          if (merged !== MISSING) set(merged);
        } else if (currentHas || incomingHas) {
          set(cloneValue(currentHas ? currentValue : incomingValue));
        }
      } else if (!currentHas && !incomingHas) {
        continue;
      } else if (!currentHas) {
        if (!sameValue(incomingValue, baseValue)) conflicts.push(`${path}.${key} (deleted versus edited)`);
      } else if (!incomingHas) {
        if (sameValue(currentValue, baseValue)) continue;
        conflicts.push(`${path}.${key} (edited versus deleted)`);
        set(cloneValue(currentValue));
      } else {
        const merged = mergeThreeWay(baseValue, currentValue, incomingValue, `${path}.${key}`, conflicts);
        if (merged !== MISSING) set(merged);
      }
    }
    return result;
  }
  conflicts.push(path);
  return cloneValue(current);
}

function mergeByamlFiles(baseBytes, currentBytes, incomingBytes) {
  if (!baseBytes) return { conflicts: ["No untouched source copy is available for a safe three-way BYAML merge."] };
  const base = decodeByaml(baseBytes), current = decodeByaml(currentBytes);
  const incoming = decodeByaml(incomingBytes);
  const compatible = (left, right) => left.version === right.version && left.byteOrder === right.byteOrder &&
    left.supportPaths === right.supportPaths && sameValue(left.paths, right.paths) &&
    !left.unsupportedTypes.length && !right.unsupportedTypes.length;
  if (!compatible(base, current) || !compatible(base, incoming)) {
    return { conflicts: ["BYAML header or path-table metadata differs."] };
  }
  const conflicts = [];
  const root = mergeThreeWay(base.root, current.root, incoming.root, "$", conflicts);
  if (conflicts.length) return { conflicts };
  return {
    bytes: encodeByaml(root, {
      version: current.version,
      byteOrder: current.byteOrder,
      supportPaths: current.supportPaths,
      pathCount: current.pathCount,
      paths: current.paths,
      unsupportedTypes: [],
      scalarTypeHints: current.scalarTypeHints,
      stringArrayPaths: current.stringArrayPaths,
    }),
    conflicts: [],
  };
}

function mergeMsbtFiles(baseBytes, currentBytes, incomingBytes) {
  if (!baseBytes) return { conflicts: ["No untouched source copy is available for a safe three-way MSBT merge."] };
  try {
    const base = decodeMsbt(baseBytes), current = decodeMsbt(currentBytes), incoming = decodeMsbt(incomingBytes);
    const compatible = (left, right) => left.version === right.version && left.byteOrder === right.byteOrder &&
      left.textEncoding === right.textEncoding && left.messageCount === right.messageCount &&
      left.messages.every((message, index) =>
        message.messageId === right.messages[index]?.messageId &&
        sameValue(message.labels || [], right.messages[index]?.labels || []));
    if (!compatible(base, current) || !compatible(base, incoming)) {
      return { conflicts: ["MSBT labels, IDs, encoding, or message count differ."] };
    }
    const conflicts = [];
    const merged = current.messages.map((message, index) => {
      const baseMessage = base.messages[index], incomingMessage = incoming.messages[index];
      if (!sameValue(baseMessage.rawHex || null, message.rawHex || null) ||
          !sameValue(baseMessage.rawHex || null, incomingMessage.rawHex || null)) {
        if (message.text !== baseMessage.text || incomingMessage.text !== baseMessage.text) {
          conflicts.push(message.labels?.[0] || `message ${index} (control markers)`);
          return message;
        }
      }
      const text = mergeThreeWay(baseMessage.text, message.text, incomingMessage.text,
        message.labels?.[0] || `message ${index}`, conflicts);
      if (text !== message.text && message.rawHex) conflicts.push(message.labels?.[0] || `message ${index} (control markers)`);
      return { ...message, text };
    });
    if (conflicts.length) return { conflicts };
    return { bytes: encodeMsbtMessages(currentBytes, merged), conflicts: [] };
  } catch (error) {
    return { conflicts: [error instanceof Error ? error.message : "MSBT could not be decoded for a safe merge."] };
  }
}

export function createProjectWorkspace({ zip = () => globalThis.JSZip, saveFile, gameDetector = detectGameFromDump } = {}) {
  const originalFiles = new Map();
  const state = {
    projectName: "MyWoollyMod", console: "Switch", gameId: "UnknownGame", modName: "MyMod", exportPreset: "standard",
    modified: new Map(), changelog: [], sourceLabel: "", resourceTableSource: null,
  };
  function configure(values = {}) {
    for (const key of ["projectName", "console", "gameId", "modName", "exportPreset", "sourceLabel"]) {
      if (values[key] !== undefined) state[key] = String(values[key]);
    }
    return snapshot();
  }
  function record(path, bytes, action = "Edited file", summary = "Updated the in-memory project copy.", { originalSize = null, originalBytes = null } = {}) {
    const normalized = normalizeProjectPath(path || "file.bin");
    const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
    if (isSizeTable(copy)) {
      const table = readResourceSizeTable(copy);
      state.resourceTableSource = { path: normalized, bytes: copy.slice(), kind: table.kind };
    }
    const previous = state.modified.get(normalized);
    if (/\.(?:byaml|byml|msbt)$/i.test(normalized) && originalBytes && !originalFiles.has(normalized)) {
      originalFiles.set(normalized, originalBytes instanceof Uint8Array ? originalBytes.slice() : new Uint8Array(originalBytes));
    }
    const updatedAt = timestamp();
    state.modified.set(normalized, { path: normalized, bytes: copy, originalSize: previous?.originalSize ?? originalSize, updatedAt });
    state.changelog.unshift({ timestamp: updatedAt, path: normalized, action, summary, size: copy.length });
    return snapshot();
  }
  function revert(path) {
    const existed = state.modified.delete(path);
    originalFiles.delete(path);
    if (existed) state.changelog.unshift({ timestamp: timestamp(), path, action: "Reverted", summary: "Removed the modified copy from this project." });
    return existed;
  }
  function detect(path, files = []) { return gameDetector(path, files); }
  function setResourceTableSource(path, bytes) {
    const source = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
    const parsed = readResourceSizeTable(source);
    state.resourceTableSource = { path: normalizeProjectPath(path), bytes: source, kind: parsed.kind };
    return { path: state.resourceTableSource.path, kind: parsed.kind };
  }
  function getPackagePath(path, preset = "standard") {
    const relative = normalizeProjectPath(path);
    const titleId = safePart(state.gameId, "UnknownGame");
    const modName = safePart(state.modName, "Mod");
    if (preset === "atmosphere") {
      if (state.console !== "Switch" || !/^01[0-9A-F]{14}$/i.test(titleId)) throw new Error("Atmosphère export requires a Switch 16-digit Title ID.");
      return `atmosphere/contents/${titleId}/romfs/${relative.replace(/^(?:content|romfs)\//i, "")}`;
    }
    if (preset === "emulator") {
      if (state.console !== "Switch" || !/^01[0-9A-F]{14}$/i.test(titleId)) throw new Error("Emulator export requires a Switch 16-digit Title ID.");
      return `mods/contents/${titleId}/${modName}/${relative}`;
    }
    if (preset === "sdcafiine") {
      if (state.console !== "WiiU" || !/^00050000[0-9A-F]{8}$/i.test(titleId)) throw new Error("SDCafiine export requires a Wii U 16-digit Title ID.");
      return `${titleId}/${modName}/content/${relative.replace(/^content\//i, "")}`;
    }
    if (preset === "cemu") {
      if (state.console !== "WiiU" || !/^00050000[0-9A-F]{8}$/i.test(titleId)) throw new Error("Cemu graphic-pack export requires a Wii U 16-digit Title ID.");
      return `graphicPacks/WoollyTools/${titleId}/${modName}/content/${relative.replace(/^content\//i, "")}`;
    }
    if (preset !== "standard") throw new Error(`Unknown mod export layout: ${preset}`);
    return [safePart(state.projectName, "Project"), safePart(state.console, "UnknownConsole"), titleId, modName, relative].join("/");
  }
  function snapshot() {
    return { ...state, modified: [...state.modified.values()].map(({ path, bytes, originalSize, updatedAt }) => ({ path, bytes, originalSize, updatedAt })), changelog: state.changelog.slice() };
  }
  function filesWithUpdatedResourceTable(sourceFiles) {
    // Consumers only read file bytes. Reuse the workspace buffers instead of
    // duplicating every potentially large edited file before ZIP generation.
    const files = sourceFiles.map((file) => ({ ...file, bytes: file.bytes }));
    const modifiedTable = files.find((file) => isSizeTable(file.bytes));
    const tablePath = state.resourceTableSource?.path || modifiedTable?.path;
    const tableFile = state.resourceTableSource?.path === tablePath
      ? state.resourceTableSource
      : files.find((file) => file.path === tablePath);
    if (!tableFile) return { files, report: [], tablePath: null };
    const normalizedTablePath = normalizeProjectPath(tablePath);
    const table = readResourceSizeTable(tableFile.bytes);
    const updated = patchResourceSizeTable(table, files
      .filter((file) => file.path !== normalizedTablePath)
      .map((file) => ({ relativePath: file.path, originalSize: file.originalSize, newSize: file.bytes.length })));
    const patchedBytes = writeResourceSizeTable(updated.table);
    const existingIndex = files.findIndex((file) => file.path === normalizedTablePath);
    if (patchedBytes.length !== tableFile.bytes.length ||
        patchedBytes.some((byte, index) => byte !== tableFile.bytes[index])) {
      const previous = state.modified.get(normalizedTablePath);
      const updatedAt = timestamp();
      const patchedFile = {
        path: normalizedTablePath,
        bytes: patchedBytes,
        originalSize: modifiedTable?.originalSize ?? null,
        updatedAt,
      };
      if (existingIndex >= 0) files[existingIndex] = patchedFile;
      else files.push(patchedFile);
      if (!previous || previous.bytes.length !== patchedBytes.length ||
          patchedBytes.some((byte, index) => byte !== previous.bytes[index])) {
        state.modified.set(normalizedTablePath, patchedFile);
        state.changelog.unshift({
          timestamp: updatedAt,
          path: normalizedTablePath,
          action: "Patched RSTB",
          summary: `Updated allocation sizes for ${updated.report.filter((item) => item.status !== "unchanged").length} modified file(s).`,
          size: patchedBytes.length,
        });
      }
    }
    return { files, report: updated.report, tablePath };
  }
  async function exportLayeredMod({ preset = "standard" } = {}) {
    const Zip = zip();
    if (!Zip) throw new Error("The offline ZIP writer is unavailable.");
    const archive = new Zip();
    if (!state.modified.size) throw new Error("Edit or replace a file before exporting a layered mod.");
    const { files, report, tablePath } = filesWithUpdatedResourceTable([...state.modified.values()]);
    for (const file of files) archive.file(getPackagePath(file.path, preset), file.bytes);
    archive.file(`${safePart(state.projectName, "Project")}/${safePart(state.console, "Console")}/${safePart(state.gameId, "UnknownGame")}/${safePart(state.modName, "Mod")}/CHANGELOG.md`, formatChangelog());
    archive.file(`${safePart(state.projectName, "Project")}/${safePart(state.console, "Console")}/${safePart(state.gameId, "UnknownGame")}/${safePart(state.modName, "Mod")}/CREDITS.md`, PROJECT_CREDITS);
    const bytes = await archive.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 3 } });
    saveFile?.(`${safePart(state.projectName, "Project")}-${safePart(state.modName, "Mod")}-Layered-Mod.zip`, bytes, "application/zip");
    return bytes;
  }
  async function exportToDirectory(rootDirectoryHandle, { preset = "standard" } = {}) {
    if (!rootDirectoryHandle?.getDirectoryHandle) throw new Error("Choose a writable output folder in a browser that supports the File System Access API.");
    if (!state.modified.size) throw new Error("Edit or replace a file before writing a project folder.");
    const { files } = filesWithUpdatedResourceTable([...state.modified.values()]);
    async function write(path, contents) {
      const segments = String(path).replace(/\\/g, "/").split("/").filter(Boolean);
      if (!segments.length || segments.some((part) => part === "." || part === "..")) throw new Error("Output paths must stay inside the selected folder.");
      let directory = rootDirectoryHandle;
      for (const segment of segments.slice(0, -1)) directory = await directory.getDirectoryHandle(segment, { create: true });
      const file = await directory.getFileHandle(segments.at(-1), { create: true });
      const writable = await file.createWritable();
      await writable.write(contents);
      await writable.close();
    }
    for (const file of files) await write(getPackagePath(file.path, preset), file.bytes);
    const metadataRoot = [
      safePart(state.projectName, "Project"), safePart(state.console, "Console"),
      safePart(state.gameId, "UnknownGame"), safePart(state.modName, "Mod"),
    ].join("/");
    await write(`${metadataRoot}/CHANGELOG.md`, formatChangelog());
    await write(`${metadataRoot}/CREDITS.md`, PROJECT_CREDITS);
    return { fileCount: files.length, metadataRoot };
  }
  function formatChangelog() {
    if (!state.changelog.length) return "# Mod changelog\n\nNo changes recorded.\n";
    return `# ${state.projectName} — Mod changelog\n\n${state.changelog.map((entry) => `- ${entry.timestamp} — **${entry.action}** \`${entry.path}\`: ${entry.summary}`).join("\n")}\n`;
  }
  async function saveSnapshot() {
    const Zip = zip();
    if (!Zip) throw new Error("The offline ZIP writer is unavailable.");
    const archive = new Zip();
    const { files } = filesWithUpdatedResourceTable([...state.modified.values()]);
    const baselinePaths = [...originalFiles.keys()].filter((path) => files.some((file) => file.path === path));
    const payloadBytes = files.reduce((total, file) => total + file.bytes.byteLength, 0) +
      baselinePaths.reduce((total, path) => total + originalFiles.get(path).byteLength, 0) +
      (state.resourceTableSource?.bytes.byteLength || 0);
    assertSnapshotDataSize(payloadBytes);
    const metadata = {
      snapshotVersion: 1,
      projectName: state.projectName, console: state.console, gameId: state.gameId, modName: state.modName,
      exportPreset: state.exportPreset, sourceLabel: state.sourceLabel, changelog: state.changelog,
      resourceTableSource: state.resourceTableSource
        ? { path: state.resourceTableSource.path, kind: state.resourceTableSource.kind }
        : null,
      manifest: files.map(({ path, bytes, originalSize, updatedAt }) => ({ path, size: bytes.length, originalSize, updatedAt })),
      baselineManifest: baselinePaths,
    };
    archive.file("project.json", JSON.stringify(metadata, null, 2));
    archive.file("changelog.json", JSON.stringify(state.changelog, null, 2));
    archive.file("CREDITS.md", PROJECT_CREDITS);
    if (state.resourceTableSource) archive.file("source-resource-table.bin", state.resourceTableSource.bytes);
    for (const file of files) archive.file(`files/${file.path}`, file.bytes);
    for (const path of metadata.baselineManifest) archive.file(`baselines/${path}`, originalFiles.get(path));
    let bytes;
    try {
      // Stream each entry through the compressor so JSZip does not buffer an
      // entire uncompressed file while assembling the ZIP.
      bytes = await archive.generateAsync({
        type: "uint8array", streamFiles: true, compression: "DEFLATE", compressionOptions: { level: 3 },
      });
    } catch (error) {
      throw snapshotZipError(error);
    }
    if (bytes.byteLength > MAX_PROJECT_SNAPSHOT_ARCHIVE_BYTES) {
      throw new RangeError(`The project snapshot ZIP exceeds the ${formatBytes(MAX_PROJECT_SNAPSHOT_ARCHIVE_BYTES)} archive limit.`);
    }
    saveFile?.(`${safePart(state.projectName, "Project")}.woollytools-wbx`, bytes, "application/zip");
    return bytes;
  }
  async function loadSnapshot(bytes) {
    const Zip = zip();
    if (!Zip) throw new Error("The offline ZIP reader is unavailable.");
    const archiveSize = archiveByteLength(bytes);
    if (archiveSize !== null && archiveSize > MAX_PROJECT_SNAPSHOT_ARCHIVE_BYTES) {
      throw new RangeError(`The project snapshot ZIP exceeds the ${formatBytes(MAX_PROJECT_SNAPSHOT_ARCHIVE_BYTES)} archive limit.`);
    }
    let archive;
    try {
      archive = await Zip.loadAsync(bytes);
    } catch (error) {
      const reportedError = snapshotZipError(error);
      if (reportedError !== error) throw reportedError;
      throw new Error(`Could not open project snapshot ZIP: ${error instanceof Error ? error.message : String(error)}`);
    }
    const readEntry = async (entry, label, format = "uint8array") => {
      try {
        return await entry.async(format);
      } catch (error) {
        const reportedError = snapshotZipError(error);
        if (reportedError !== error) throw reportedError;
        throw new Error(`Could not read snapshot ${label}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    const metadataFile = archive.file("project.json");
    if (!metadataFile) throw new Error("This is not a WoollyTools project snapshot (project.json is missing).");
    let metadata;
    try {
      metadata = JSON.parse(await readEntry(metadataFile, "project metadata", "string"));
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error(`Snapshot project metadata is not valid JSON: ${error.message}`);
      throw error;
    }
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
      throw new Error("Snapshot project metadata must be a JSON object.");
    }
    if (metadata.manifest !== undefined && !Array.isArray(metadata.manifest)) {
      throw new Error("Snapshot file manifest is invalid.");
    }
    if (metadata.baselineManifest !== undefined && !Array.isArray(metadata.baselineManifest)) {
      throw new Error("Snapshot merge baseline manifest is invalid.");
    }
    const manifest = new Map();
    for (const item of metadata.manifest || []) {
      const path = normalizeProjectPath(item?.path);
      if (manifest.has(path) || !Number.isSafeInteger(item.size) || item.size < 0) {
        throw new Error(`Snapshot manifest contains an invalid or duplicate entry: ${path}`);
      }
      manifest.set(path, item);
    }
    const manifestBytes = [...manifest.values()].reduce((total, item) => total + item.size, 0);
    let payloadBytes = manifestBytes;
    const baselineEntries = new Map();
    for (const baselinePathValue of metadata.baselineManifest || []) {
      const baselinePath = normalizeProjectPath(baselinePathValue);
      const baseline = archive.file(`baselines/${baselinePath}`);
      if (!baseline) throw new Error(`Snapshot is missing the merge baseline for ${baselinePath}.`);
      baselineEntries.set(baselinePath, baseline);
      const baselineSize = baseline._data?.uncompressedSize;
      if (Number.isSafeInteger(baselineSize) && baselineSize >= 0) payloadBytes += baselineSize;
    }
    const snapshotSourceTableEntry = archive.file("source-resource-table.bin");
    if (snapshotSourceTableEntry) {
      const tableSize = snapshotSourceTableEntry._data?.uncompressedSize;
      if (Number.isSafeInteger(tableSize) && tableSize >= 0) payloadBytes += tableSize;
    }
    assertSnapshotDataSize(payloadBytes);
    const loadedFiles = new Map();
    const files = Object.entries(archive.files).filter(([path, entry]) => !entry.dir && path.startsWith("files/"));
    for (const [path, entry] of files) {
      const relativePath = normalizeProjectPath(path.slice("files/".length));
      if (loadedFiles.has(relativePath)) throw new Error(`Snapshot contains duplicate file path: ${relativePath}`);
      const match = manifest.get(relativePath);
      if (!match) throw new Error(`Snapshot file is missing from its manifest: ${relativePath}`);
      const fileBytes = await readEntry(entry, `file ${relativePath}`);
      if (fileBytes.byteLength !== match.size) throw new Error(`Snapshot file size does not match its manifest: ${relativePath}`);
      loadedFiles.set(relativePath, {
        path: relativePath,
        bytes: fileBytes,
        originalSize: match?.originalSize ?? null,
        updatedAt: typeof match?.updatedAt === "string" ? match.updatedAt : timestamp(),
      });
    }
    if (loadedFiles.size !== manifest.size) throw new Error("Snapshot manifest does not match its modified files.");
    const loadedBaselines = new Map();
    for (const baselinePathValue of metadata.baselineManifest || []) {
      const baselinePath = normalizeProjectPath(baselinePathValue);
      if (loadedBaselines.has(baselinePath) || !loadedFiles.has(baselinePath) ||
          !/\.(?:byaml|byml|msbt)$/i.test(baselinePath)) {
        throw new Error(`Snapshot contains an invalid merge baseline path: ${baselinePath}`);
      }
      const baseline = baselineEntries.get(baselinePath);
      if (!baseline) throw new Error(`Snapshot is missing the merge baseline for ${baselinePath}.`);
      loadedBaselines.set(baselinePath, await readEntry(baseline, `merge baseline ${baselinePath}`));
    }
    const sourceTableMetadata = metadata.resourceTableSource;
    const sourceTableEntry = archive.file("source-resource-table.bin");
    let resourceTableSource = null;
    if (sourceTableMetadata) {
      if (!sourceTableEntry) throw new Error("Snapshot is missing its source resource table.");
      const tablePath = normalizeProjectPath(sourceTableMetadata.path);
      const tableBytes = await readEntry(sourceTableEntry, "source resource table");
      const parsedTable = readResourceSizeTable(tableBytes);
      resourceTableSource = { path: tablePath, bytes: tableBytes, kind: parsedTable.kind };
    }
    configure(metadata);
    state.modified.clear();
    originalFiles.clear();
    state.resourceTableSource = resourceTableSource;
    state.changelog = Array.isArray(metadata.changelog) ? metadata.changelog : [];
    for (const [path, file] of loadedFiles) state.modified.set(path, file);
    for (const [path, baseline] of loadedBaselines) originalFiles.set(path, baseline);
    return snapshot();
  }
  async function inspectSecondaryEntries(sourceEntries) {
    const entries = [];
    const seenPaths = new Set();
    for (const { path: archivePath, dir, read } of sourceEntries) {
      if (dir || /(?:^|\/)(?:CHANGELOG\.md|CREDITS\.md|project\.json|changelog\.json)$/i.test(archivePath)) continue;
      const path = normalizeSecondaryModPath(archivePath);
      if (seenPaths.has(path)) {
        const previous = entries.find((entry) => entry.path === path);
        previous.status = "ambiguous";
        previous.reason = "The secondary mod contains multiple files that resolve to this project path.";
        delete previous.mergedBytes;
        continue;
      }
      seenPaths.add(path);
      const incomingBytes = await read();
      const current = state.modified.get(path);
      if (!current) {
        entries.push({ path, status: "add", incomingBytes, expectedCurrentBytes: null });
        continue;
      }
      if (current.bytes.length === incomingBytes.length && current.bytes.every((value, index) => value === incomingBytes[index])) {
        entries.push({ path, status: "unchanged", incomingBytes, expectedCurrentBytes: current.bytes.slice() });
        continue;
      }
      if (/\.(?:byaml|byml)$/i.test(path)) {
        try {
          const merged = mergeByamlFiles(originalFiles.get(path), current.bytes, incomingBytes);
          if (!merged.conflicts.length) {
            entries.push({ path, status: "merged", incomingBytes, mergedBytes: merged.bytes, expectedCurrentBytes: current.bytes.slice() });
            continue;
          }
          entries.push({ path, status: "conflict", incomingBytes, reason: merged.conflicts.slice(0, 8).join(", "), expectedCurrentBytes: current.bytes.slice() });
          continue;
        } catch (error) {
          entries.push({ path, status: "conflict", incomingBytes, reason: error instanceof Error ? error.message : String(error), expectedCurrentBytes: current.bytes.slice() });
          continue;
        }
      }
      if (/\.(?:msbt)$/i.test(path)) {
        const merged = mergeMsbtFiles(originalFiles.get(path), current.bytes, incomingBytes);
        if (!merged.conflicts.length) {
          entries.push({ path, status: "merged", incomingBytes, mergedBytes: merged.bytes, expectedCurrentBytes: current.bytes.slice() });
          continue;
        }
        entries.push({ path, status: "conflict", incomingBytes, reason: merged.conflicts.slice(0, 8).join(", "), expectedCurrentBytes: current.bytes.slice() });
        continue;
      }
      const reason = "Both mods changed this file; choose whether to keep the current copy or use the incoming copy.";
      entries.push({ path, status: "conflict", incomingBytes, reason, expectedCurrentBytes: current.bytes.slice() });
    }
    return { entries, conflicts: entries.filter((entry) => entry.status === "conflict" || entry.status === "ambiguous")
      .map(({ path, reason }) => ({ path, reason })) };
  }
  async function previewSecondaryMod(bytes) {
    const Zip = zip();
    if (!Zip) throw new Error("The offline ZIP reader is unavailable.");
    const archive = await Zip.loadAsync(bytes);
    return inspectSecondaryEntries(Object.entries(archive.files).map(([path, entry]) => ({
      path, dir: entry.dir, read: () => entry.async("uint8array"),
    })));
  }
  async function previewSecondaryModFiles(files) {
    const entries = Array.from(files || []).map((file) => ({
      path: file.webkitRelativePath || file.name,
      dir: false,
      read: async () => new Uint8Array(await file.arrayBuffer()),
    }));
    if (!entries.length) throw new Error("Select a folder containing mod files.");
    return inspectSecondaryEntries(entries);
  }
  function applySecondaryModPreview(preview, { overwriteConflicts = false } = {}) {
    if (!preview || !Array.isArray(preview.entries)) throw new Error("Secondary mod preview is invalid.");
    const result = { added: [], merged: [], overwritten: [], kept: [], unchanged: [] };
    const planned = [];
    const paths = new Set();
    for (const entry of preview.entries) {
      const path = normalizeProjectPath(entry?.path);
      if (paths.has(path)) throw new Error(`Secondary mod preview contains a duplicate path: ${path}`);
      paths.add(path);
      if (!["add", "merged", "conflict", "ambiguous", "unchanged"].includes(entry.status)) {
        throw new Error(`Secondary mod preview has an unsupported status for ${path}.`);
      }
      const current = state.modified.get(path);
      const expected = entry.expectedCurrentBytes;
      if (expected === null) {
        if (current) throw new Error(`Project file ${path} changed after the secondary mod preview.`);
      } else if (expected instanceof Uint8Array) {
        if (!current || current.bytes.length !== expected.length ||
            !current.bytes.every((value, index) => value === expected[index])) {
          throw new Error(`Project file ${path} changed after the secondary mod preview.`);
        }
      } else if (entry.status !== "add") {
        throw new Error(`Secondary mod preview is missing its comparison copy for ${path}.`);
      }
      planned.push({ ...entry, path });
    }
    for (const entry of planned) {
      if (entry.status === "ambiguous") { result.kept.push(entry.path); continue; }
      if (entry.status === "unchanged") { result.unchanged.push(entry.path); continue; }
      if (entry.status === "conflict" && !overwriteConflicts) { result.kept.push(entry.path); continue; }
      const bytes = entry.status === "merged" ? entry.mergedBytes : entry.incomingBytes;
      if (!(bytes instanceof Uint8Array)) throw new Error(`Secondary mod entry ${entry.path} has no valid data.`);
      const category = entry.status === "add" ? "added" : entry.status === "merged" ? "merged" : "overwritten";
      record(entry.path, bytes, category === "merged" ? "Merged secondary mod" : "Imported secondary mod", category === "merged"
        ? "Merged non-conflicting BYAML or MSBT edits from a secondary mod."
        : category === "overwritten" ? "Replaced the current project copy with an explicitly selected secondary-mod file."
        : "Imported a new file from a secondary mod.");
      result[category].push(entry.path);
    }
    return result;
  }
  return {
    state, configure, record, revert, detect, setResourceTableSource, getPackagePath, snapshot,
    exportLayeredMod, exportToDirectory, formatChangelog, saveSnapshot, loadSnapshot,
    previewSecondaryMod, previewSecondaryModFiles, applySecondaryModPreview,
  };
}

export { CONSOLES, findTitleIdInText };
