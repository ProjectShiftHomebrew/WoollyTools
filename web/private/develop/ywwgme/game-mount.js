import initWoollyToolsWasm, { extract_gfa } from "../../../pkg/woollytools_wasm.js";

const ROOT = "/yww/title";
const DEFAULT_CACHE = 256 * 1024 * 1024;
const MAX_GFA_DEPTH = 12;
const MAX_GFA_FILES = 50_000;
const MAX_GFA_BYTES = 512 * 1024 * 1024;
let gfaWasmReady;

function loadGfaWasm() {
  if (!gfaWasmReady) gfaWasmReady = initWoollyToolsWasm();
  return gfaWasmReady;
}

function safeGfaPath(value) {
  const path = String(value).replaceAll("\\", "/");
  if (!path || path.startsWith("/") || path.includes("\0") ||
      path.split("/").some((part) => !part || part === "." || part === ".."))
    return null;
  return path;
}

async function expandGfaFiles(source, log, extractGfa) {
  const files = new Map(source.files);
  const pending = [...files.entries()]
    .filter(([path]) => /\.gfa$/i.test(path))
    .map(([path, entry]) => ({ path, entry, depth: 0 }));
  const seen = new Set();
  let expandedArchives = 0;
  let expandedFiles = 0;
  let expandedBytes = 0;

  while (pending.length) {
    const current = pending.shift();
    if (seen.has(current.path)) continue;
    seen.add(current.path);
    if (current.depth >= MAX_GFA_DEPTH) {
      log(`Nested GFA depth limit reached at ${current.path}; left it available as an archive.`, "warn");
      continue;
    }
    try {
      const bytes = current.entry.readVirtual
        ? await current.entry.readVirtual()
        : await source.read(current.path);
      const entries = await extractGfa(bytes);
      let archiveFiles = 0;
      const root = current.path.replace(/\.gfa$/i, "");
      for (const item of entries) {
        const child = safeGfaPath(item?.name);
        const data = item?.data instanceof Uint8Array
          ? item.data
          : item?.data ? new Uint8Array(item.data) : null;
        if (!child || !data) {
          throw new Error("GFA contains an invalid path or missing file data.");
        }
        if (expandedFiles + 1 > MAX_GFA_FILES ||
            expandedBytes + data.byteLength > MAX_GFA_BYTES) {
          throw new Error("GFA expansion exceeded the browser safety limit.");
        }
        const path = `${root}/${child}`;
        const existing = files.get(path);
        if (!(existing?.update && !current.entry.update)) {
          const virtualEntry = {
            size: data.byteLength,
            update: Boolean(current.entry.update),
            layer: current.entry.layer,
            readVirtual: async () => data,
          };
          files.set(path, virtualEntry);
          if (/\.gfa$/i.test(path)) {
            pending.push({ path, entry: virtualEntry, depth: current.depth + 1 });
          }
        }
        archiveFiles++;
        expandedFiles++;
        expandedBytes += data.byteLength;
      }
      expandedArchives++;
      log(`Expanded ${current.path}: ${archiveFiles.toLocaleString()} game files.`);
    } catch (error) {
      log(`Could not expand ${current.path}: ${error.message || error}. The original archive remains mounted.`, "warn");
    }
  }

  if (expandedArchives) {
    log(`Mounted ${expandedFiles.toLocaleString()} files from ${expandedArchives.toLocaleString()} GFA archives (${(expandedBytes / 1024 ** 2).toFixed(1)} MB expanded).`, "ok");
  }
  return files;
}

function removeTree(FS, path) {
  if (!FS.analyzePath(path).exists) return;
  for (const name of FS.readdir(path)) {
    if (name === "." || name === "..") continue;
    const child = path + "/" + name;
    if (FS.isDir(FS.stat(child).mode)) removeTree(FS, child);
    else FS.unlink(child);
  }
  FS.rmdir(path);
}

export async function mountGameSource(engine, source, {
  log = () => {},
  cacheBytes = DEFAULT_CACHE,
  extractGfa = async (bytes) => {
    await loadGfaWasm();
    return extract_gfa(bytes);
  },
} = {}) {
  const FS = engine.FS;
  if (!FS || !engine.ccall) throw new Error("The loaded engine predates game-file support. Reload the page.");
  const files = await expandGfaFiles(source, log, extractGfa);
  engine.ywwFileSource = undefined;
  removeTree(FS, ROOT);
  FS.mkdirTree(ROOT + "/content");
  FS.mkdirTree(ROOT + "/meta");
  const nodes = new Map();
  const directories = new Set([ROOT, ROOT + "/content", ROOT + "/meta"]);
  const children = new Map();
  const childMap = (directory) => {
    let entries = children.get(directory);
    if (!entries) children.set(directory, entries = new Map());
    return entries;
  };
  const ensureDirectory = (path) => {
    if (directories.has(path)) return;
    const parent = path.slice(0, path.lastIndexOf("/"));
    ensureDirectory(parent);
    FS.mkdirTree(path);
    directories.add(path);
    childMap(parent).set(path.slice(path.lastIndexOf("/") + 1), { kind: "directory" });
  };
  const ensureFileNode = (relative) => {
    let node = nodes.get(relative);
    if (node) return node;
    const entry = files.get(relative);
    if (!entry) return undefined;
    const path = ROOT + "/" + relative;
    const directory = path.slice(0, path.lastIndexOf("/"));
    ensureDirectory(directory);
    const name = path.slice(path.lastIndexOf("/") + 1);
    FS.createDataFile(directory, name, new Uint8Array(), true, true);
    node = FS.lookupPath(path).node;
    const original = node.node_ops.getattr;
    node.node_ops = { ...node.node_ops, getattr: (current) => ({
      ...original(current), size: entry.size ?? current.usedBytes,
      blocks: Math.ceil((entry.size || 0) / 4096),
    }) };
    nodes.set(relative, node);
    childMap(directory).set(name, { kind: "file", relative });
    return node;
  };
  let indexedFiles = 0;
  for (const [relative, entry] of files) {
    const path = ROOT + "/" + relative;
    const directory = path.slice(0, path.lastIndexOf("/"));
    ensureDirectory(directory);
    childMap(directory).set(path.slice(path.lastIndexOf("/") + 1), {
      kind: "file", relative,
    });
    indexedFiles += 1;
    if (indexedFiles % 2000 === 0) {
      log(`Indexing game files: ${indexedFiles.toLocaleString()} of ${files.size.toLocaleString()}.`);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  let indexedDirectories = 0;
  for (const [directory, entries] of children) {
    const node = FS.lookupPath(directory).node;
    node.node_ops = {
      ...node.node_ops,
      readdir: () => {
        const names = [".", ".."];
        for (const [name, child] of entries) {
          names.push(name);
          if (child.kind === "file") ensureFileNode(child.relative);
        }
        return names;
      },
    };
    indexedDirectories += 1;
    if (indexedDirectories % 1000 === 0) {
      log(`Preparing virtual game folders: ${indexedDirectories.toLocaleString()}.`);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  const cache = new Map();
  const inFlight = new Map();
  const missing = new Set();
  const outsidePaths = new Set();
  let bytesCached = 0;
  let lastError = "";
  const isOpen = (node) => FS.streams.some((stream) => stream?.node === node);
  const bridge = {
    get lastError() { return lastError; },
    get bytesCached() { return bytesCached; },
    takeLastError() {
      const error = lastError;
      lastError = "";
      return error;
    },
    async ensure(path) {
      if (!path.startsWith(ROOT + "/")) {
        if (outsidePaths.size < 5 && !outsidePaths.has(path)) {
          outsidePaths.add(path);
          log(`Game requested a file outside the mounted title: ${path}`, "warn");
        }
        return;
      }
      const relative = path.slice(ROOT.length + 1);
      const entry = files.get(relative);
      const node = ensureFileNode(relative);
      if (!node) {
        if (!directories.has(path) && !missing.has(relative)) {
          missing.add(relative);
          log(`Missing game file: ${relative}. The runtime needs its original game path/format.`, "warn");
        }
        return; // CafeFilesystem returns its real NOT_FOUND status.
      }
      if (cache.has(relative)) {
        const value = cache.get(relative);
        cache.delete(relative); cache.set(relative, value);
        return;
      }
      const pending = inFlight.get(relative);
      if (pending) return pending;
      const request = (async () => {
        const expected = files.get(relative).size || 0;
        if (expected > cacheBytes) throw new Error(`Asset ${relative} is larger than the ${cacheBytes / 1024 ** 2} MB per-file browser cache.`);
        const data = entry.readVirtual
          ? await entry.readVirtual()
          : await source.read(relative);
        if (data.length > cacheBytes) throw new Error(`Asset ${relative} exceeds the browser file cache.`);
        for (const [oldPath, size] of cache) {
          if (bytesCached + data.length <= cacheBytes) break;
          const oldNode = nodes.get(oldPath);
          if (isOpen(oldNode)) continue;
          oldNode.contents = new Uint8Array();
          oldNode.usedBytes = 0;
          bytesCached -= size;
          cache.delete(oldPath);
        }
        if (bytesCached + data.length > cacheBytes)
          throw new Error("The game has too many open assets for the browser cache. Close/reset the runtime before retrying.");
        FS.writeFile(path, data, { canOwn: true });
        bytesCached += data.length;
        cache.set(relative, data.length);
        log(`Available to emulated filesystem: /vol/${relative} (${data.length.toLocaleString()} bytes).`, "ok");
      })();
      inFlight.set(relative, request);
      try {
        await request;
      } finally {
        if (inFlight.get(relative) === request) inFlight.delete(relative);
      }
    },
    reportError(message) { lastError = message; log(`Game filesystem error: ${message}`, "warn"); },
  };
  engine.ywwFileSource = bridge;
  const contentCount = [...files.keys()].filter((path) => path.startsWith("content/")).length;
  const metaCount = [...files.keys()].filter((path) => path.startsWith("meta/")).length;
  log(`Mounted ${contentCount.toLocaleString()} content files and ${metaCount.toLocaleString()} meta files by directory index; bytes are read on demand.`, "ok");
  log(`Update layers: ${source.summary.updateRoots.length}; replacement paths: ${source.summary.overrides.toLocaleString()}.`, "ok");
  return bridge;
}
