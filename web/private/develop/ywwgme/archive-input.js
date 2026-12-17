import {
  createAssetSource, createGameSource, isOriginalSourcePath, mergeGameSources,
} from "./game-source.js";

const SOLID_ARCHIVE_LIMIT = 256 * 1024 * 1024;

export function isUpdatePath(path) {
  return /\bupdate\b|\bv32\b/i.test(path);
}

function executableCandidates(entries) {
  return entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => {
      const { path } = entry;
      const normalized = path.replaceAll("\\", "/");
      return !normalized.startsWith("/") && !/^[a-z]:\//i.test(normalized) &&
        !normalized.split("/").includes("..") && !/original/i.test(normalized) &&
        /\.(elf|rpx)$/i.test(normalized);
    })
    .map(({ entry, index }) => ({ entry, index, path: entry.path }));
}

function executableQuality(path, preferElf = false) {
  return (preferElf
    ? (/\.elf$/i.test(path) ? 1000 : 0)
    : (/\.rpx$/i.test(path) ? 1000 : 0)) +
    (/(^|[\\/])code[\\/]pj023\.rpx$/i.test(path) ? 500 : 0) +
    (/pj023_(?:elf_)?cpp[\\/]/i.test(path) ? 100 : 0) +
    (/\.elf$/i.test(path) ? 10 : 0) +
    (/(^|[\\/])pj023\.(elf|rpx)$/i.test(path) ? 1 : 0);
}

function bestExecutable(candidates, { preferElf = false } = {}) {
  return candidates
    .sort((a, b) => executableQuality(b.path, preferElf) -
      executableQuality(a.path, preferElf) ||
      a.index - b.index)[0]?.entry;
}

function chooseBaseExecutable(entries, options = {}) {
  return bestExecutable(executableCandidates(entries)
    .filter(({ path }) => !isUpdatePath(path)), options);
}

export function chooseExecutable(entries, {
  preferUpdate = false,
  preferElf = false,
} = {}) {
  const updates = executableCandidates(entries)
    .filter(({ path }) => isUpdatePath(path))
    .sort((a, b) => {
      const aVersion = Number(a.path.match(/\bv(\d+)\b/i)?.[1] || 0);
      const bVersion = Number(b.path.match(/\bv(\d+)\b/i)?.[1] || 0);
      return bVersion - aVersion ||
        executableQuality(b.path, preferElf) -
          executableQuality(a.path, preferElf) ||
        a.index - b.index;
    });
  if (!preferUpdate) {
    return chooseBaseExecutable(entries, { preferElf }) || updates[0]?.entry;
  }
  return updates[0]?.entry || chooseBaseExecutable(entries, { preferElf });
}

async function extractZip(reader, {
  log, password, assetOnly = false, build = "update", includeUpdates = true,
  preferElf = false,
}) {
  const { ZipReader, BlobWriter, Uint8ArrayWriter } = await import("./vendor/zip/zip.js");
  const zip = new ZipReader(reader);
  try {
    const entries = await zip.getEntries();
    if (assetOnly) {
      const source = createAssetSource(entries.filter((entry) => !entry.directory).map((entry) => ({
        path: entry.filename, size: entry.uncompressedSize,
        readBytes: () => entry.getData(new Uint8ArrayWriter(), { password: password || undefined }),
      })), { log, dispose: () => zip.close(), includeUpdates });
      log(`Raw asset ZIP indexed: ${source.summary.content.toLocaleString()} content files and ${source.summary.meta.toLocaleString()} meta files.`);
      return { file: null, path: null, cppCount: 0, source };
    }
    const executableEntries = entries.filter((entry) => !entry.directory)
      .map((entry) => ({ path: entry.filename, entry }));
    const executable = chooseExecutable(executableEntries, {
      preferUpdate: build !== "base", preferElf,
    });
    if (!executable) throw new Error("No eligible .elf or .rpx executable was found inside this ZIP. Paths marked Original are excluded.");
    const baseExecutable = chooseBaseExecutable(executableEntries) || executable;
    const cppCount = entries.filter((entry) => /\.cpp$/i.test(entry.filename)).length;
    log(`ZIP directory read: ${entries.length.toLocaleString()} entries. Selected ${executable.path}.`);
    if (isUpdatePath(executable.path) && baseExecutable.path !== executable.path) {
      log(`Using the update executable for matching code/data; base assets mount first from ${baseExecutable.path}, then update files override matching paths.`, "ok");
    } else if (isUpdatePath(executable.path)) {
      log("Only an update executable was eligible. No base-game executable was found outside folders marked Original.", "warn");
    } else {
      log(/\.rpx$/i.test(executable.path)
        ? "Selected the base-game RPX for title startup."
        : "Selected the base-game ELF for title startup; the RPX module-load callback is unavailable.");
    }
    let lastPercent = -1;
    const blob = await executable.entry.getData(new BlobWriter(), {
      password: password || undefined,
      onprogress: (loaded, total) => {
        const percent = total ? Math.floor(loaded / total * 4) * 25 : 0;
        if (percent !== lastPercent) {
          lastPercent = percent;
          log(`Reading selected executable: ${percent}%`);
        }
      },
    });
    const sourceEntries = entries.filter((entry) => !entry.directory).map((entry) => ({
      path: entry.filename, size: entry.uncompressedSize,
      readBytes: () => entry.getData(new Uint8ArrayWriter(), { password: password || undefined }),
    }));
    let source = await createGameSource(sourceEntries, executable.path, {
      log, dispose: () => zip.close(), assetBasePath: baseExecutable.path, includeUpdates,
    });
    const rawOriginalAssets = sourceEntries.filter((entry) =>
      isOriginalSourcePath(entry.path) && /(?:^|\/)(content|meta)\//i.test(entry.path));
    if (rawOriginalAssets.length) {
      const assets = createAssetSource(rawOriginalAssets, { log, includeUpdates });
      source = mergeGameSources(source, assets);
      log(`Mounted ${assets.summary.content.toLocaleString()} raw content and ${assets.summary.meta.toLocaleString()} raw meta files from Original paths only; executable code remains from the repaired build.`, "ok");
    }
    return { file: new File([blob], executable.path.split("/").at(-1)),
      path: executable.path, cppCount, source };
  } catch (error) {
    await zip.close();
    throw error;
  }
}

export async function readLocalArchive(file, {
  log = () => {},
  password = "",
  assetOnly = false,
  build = "base",
  includeUpdates = true,
  preferElf = false,
} = {}) {
  if (!assetOnly && /original/i.test(file.name)) {
    throw new Error("This archive is labelled Original. Choose the repaired decompiled build instead.");
  }
  if (/\.zip$/i.test(file.name)) {
    const { BlobReader } = await import("./vendor/zip/zip.js");
    return extractZip(new BlobReader(file), {
      log, password, assetOnly, build, includeUpdates, preferElf,
    });
  }
  if (assetOnly) throw new Error("A raw asset supplement must be a ZIP file.");
  if (!/\.(7z|rar)$/i.test(file.name)) throw new Error("Choose a .zip, .7z, or .rar archive.");
  if (file.size > SOLID_ARCHIVE_LIMIT) {
    throw new Error("Browser 7z/RAR reading is limited to 256 MB because this decoder holds the compressed archive in WASM memory. Use a ZIP, an extracted folder, or a saved private ZIP for a larger game. No upload was started.");
  }
  const { Archive } = await import("./vendor/libarchive/libarchive.js");
  Archive.init({ workerUrl: new URL("./vendor/libarchive/worker-bundle.js", import.meta.url).href });
  const archive = await Archive.open(file);
  try {
    if (password) await archive.usePassword(password);
    if (!password && await archive.hasEncryptedData()) {
      throw new Error("This archive is encrypted. Enter its archive password and choose it again.");
    }
    const files = await archive.getFilesArray();
    const entries = files.map((entry) => ({
      path: entry.file.path || `${entry.path || ""}/${entry.file.name}`.replace(/^\/+/, ""),
      entry,
    }));
    const executable = chooseExecutable(entries, {
      preferUpdate: build !== "base", preferElf,
    });
    if (!executable) throw new Error("No eligible .elf or .rpx executable was found inside this archive. Paths marked Original are excluded.");
    const baseExecutable = chooseBaseExecutable(entries) || executable;
    log(`Archive directory read: ${files.length.toLocaleString()} files. Selected ${executable.path}.`);
    if (isUpdatePath(executable.path) && baseExecutable.path !== executable.path) {
      log(`Using the update executable for matching code/data; base assets mount first from ${baseExecutable.path}, then update files override matching paths.`, "ok");
    } else if (isUpdatePath(executable.path)) {
      log("Only an update executable was eligible. No base-game executable was found outside folders marked Original.", "warn");
    }
    const extracted = await executable.entry.file.extract();
    const sourceEntries = entries.map(({ path, entry }) => ({
      path, size: entry.file.size,
      readBytes: async () => (await entry.file.extract()).arrayBuffer(),
    }));
    let source = await createGameSource(sourceEntries, executable.path, {
      log, dispose: () => archive.close(), assetBasePath: baseExecutable.path, includeUpdates,
    });
    const rawOriginalAssets = sourceEntries.filter((entry) =>
      isOriginalSourcePath(entry.path) && /(?:^|\/)(content|meta)\//i.test(entry.path));
    if (rawOriginalAssets.length) {
      const assets = createAssetSource(rawOriginalAssets, { log, includeUpdates });
      source = mergeGameSources(source, assets);
      log(`Mounted ${assets.summary.content.toLocaleString()} raw content and ${assets.summary.meta.toLocaleString()} raw meta files from Original paths only; executable code remains from the repaired build.`, "ok");
    }
    return { file: extracted, path: executable.path, source,
      cppCount: entries.filter((entry) => /\.cpp$/i.test(entry.path)).length };
  } catch (error) {
    await archive.close();
    throw error;
  }
}

export async function readPrivateZip(file, {
  log = () => {},
  assetOnly = false,
  build = "base",
  includeUpdates = true,
  preferElf = false,
} = {}) {
  if (/original/i.test(file.filename) && !assetOnly) {
    throw new Error("This ZIP is labelled Original. Choose the repaired decompiled build instead.");
  }
  const url = `/api/woollytools/library/${encodeURIComponent(file.id)}/range`;
  const response = await fetch(url, { method: "HEAD", credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error(response.status === 401
    ? "Private access expired. Press G and unlock the library again."
    : `The saved ZIP could not be opened (HTTP ${response.status}).`);
  const { HttpRangeReader } = await import("./vendor/zip/zip.js");
  log("Reading the private ZIP with authenticated byte ranges; the full archive is not downloaded.");
  return extractZip(new HttpRangeReader(url, {
    credentials: "same-origin", useRangeHeader: true, forceRangeRequests: true,
    preventHeadRequest: false,
  }), { log, assetOnly, build, includeUpdates, preferElf });
}
