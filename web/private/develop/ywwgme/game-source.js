// A directory index, not an eager copy of a multi-gigabyte game.
export function safePath(path) {
  const value = String(path).replaceAll("\\", "/");
  if (!value || value.startsWith("/") || /^[a-z]:/i.test(value) ||
      value.includes("\0") || value.split("/").some((part) => part === ".." || part === "."))
    return null;
  return value;
}

function titleRoot(path) {
  const parts = path.split("/");
  const code = parts.findIndex((part) => part.toLowerCase() === "code");
  return code < 0 ? null : parts.slice(0, code).join("/");
}

const parent = (root) => root.includes("/") ? root.slice(0, root.lastIndexOf("/")) : "";
const update = (path) => /\bupdate\b|\bv32\b/i.test(path);
const version = (root) => Number(root.match(/\bv(\d+)\b/i)?.[1] || 0);

export function isOriginalSourcePath(path) {
  const parts = path.split("/");
  const boundary = parts.findIndex((part) => /^(code|content|meta)$/i.test(part));
  return /original/i.test(parts.slice(0, boundary < 0 ? parts.length : boundary).join("/"));
}

const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0));

export async function createGameSource(input, executablePath, {
  log = () => {},
  dispose = async () => {},
  assetBasePath = executablePath,
  includeUpdates = true,
} = {}) {
  const entries = [];
  for (let index = 0; index < input.length; index++) {
    const entry = input[index];
    const path = safePath(entry.path);
    if (path && !isOriginalSourcePath(path)) entries.push({ ...entry, path });
    if ((index + 1) % 2000 === 0) {
      log(`Checking game paths: ${(index + 1).toLocaleString()} of ${input.length.toLocaleString()}.`);
      await yieldToBrowser();
    }
  }
  const baseRoot = titleRoot(safePath(assetBasePath) || "");
  const updateRootSet = new Set();
  if (baseRoot !== null && !update(baseRoot)) {
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if (/(?:^|\/)pj023\.(elf|rpx)$/i.test(entry.path)) {
        const root = titleRoot(entry.path);
        if (root !== null && root !== baseRoot && update(root) &&
            parent(root) === parent(baseRoot)) updateRootSet.add(root);
      }
      if ((index + 1) % 2000 === 0) await yieldToBrowser();
    }
  }
  const updateRoots = includeUpdates
    ? [...updateRootSet].sort((a, b) => version(a) - version(b) || a.localeCompare(b))
    : [];
  const roots = baseRoot === null ? [] : [baseRoot, ...updateRoots];
  const files = new Map();
  let overrides = 0;
  for (const root of roots) {
    const prefix = root ? root + "/" : "";
    const layerPaths = new Set();
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if ((index + 1) % 2000 === 0) await yieldToBrowser();
      if (!entry.path.startsWith(prefix)) continue;
      const relative = entry.path.slice(prefix.length);
      if (!/^(content|meta)\//.test(relative) || relative.endsWith("/")) continue;
      if (layerPaths.has(relative)) throw new Error(`Duplicate game path in ${root}: ${relative}`);
      layerPaths.add(relative);
      if (files.has(relative)) overrides++;
      files.set(relative, { ...entry, virtualPath: relative, layer: root, update: root !== baseRoot });
    }
  }
  let content = 0;
  let meta = 0;
  let bytes = 0;
  let summarized = 0;
  for (const [path, entry] of files) {
    if (path.startsWith("content/")) content++;
    if (path.startsWith("meta/")) meta++;
    bytes += entry.size || 0;
    summarized++;
    if (summarized % 4000 === 0) await yieldToBrowser();
  }
  const summary = {
    baseRoot, updateRoots, overrides,
    content, meta, bytes,
  };
  let closed = false;
  return {
    files, summary,
    async read(path) {
      if (closed) throw new Error("Game source is closed. Select the source again.");
      const entry = files.get(path);
      if (!entry) throw new Error(`Game asset not found: ${path}`);
      log(`Reading ${entry.update ? "update override" : "base file"}: ${path}`);
      const bytes = await entry.readBytes();
      return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    },
    async close() {
      if (!closed) { closed = true; await dispose(); }
    },
  };
}

function assetRoot(path) {
  const parts = path.split("/");
  const boundary = parts.findIndex((part) => /^(content|meta)$/i.test(part));
  if (boundary < 0) return null;
  return { root: parts.slice(0, boundary).join("/"), relative: parts.slice(boundary).join("/") };
}

export function createAssetSource(input, {
  log = () => {},
  dispose = async () => {},
  includeUpdates = true,
} = {}) {
  const roots = new Map();
  for (const raw of input) {
    const path = safePath(raw.path);
    if (!path || path.endsWith("/")) continue;
    const resolved = assetRoot(path);
    if (!resolved || !/^(content|meta)\//i.test(resolved.relative)) continue;
    let entries = roots.get(resolved.root);
    if (!entries) roots.set(resolved.root, entries = []);
    entries.push({ ...raw, path, relative: resolved.relative });
  }
  if (!roots.size) throw new Error("The selected Original ZIP contains no raw content/ or meta/ files.");
  const candidates = [...roots.keys()];
  const bases = candidates.filter((root) => !update(root));
  const rank = (root) => [
    /\[AYCE0101\]/i.test(root) ? 1 : 0,
    roots.get(root).length,
    version(root),
  ];
  const compare = (a, b) => {
    const left = rank(a);
    const right = rank(b);
    for (let i = 0; i < left.length; i++) {
      if (left[i] !== right[i]) return right[i] - left[i];
    }
    return a.localeCompare(b);
  };
  const baseRoot = (bases.length ? bases : candidates).sort(compare)[0];
  const updateRoots = includeUpdates
    ? candidates
      .filter((root) => root !== baseRoot && update(root) && parent(root) === parent(baseRoot))
      .sort((a, b) => version(a) - version(b) || a.localeCompare(b))
    : [];
  const files = new Map();
  let overrides = 0;
  for (const root of [baseRoot, ...updateRoots]) {
    const layerPaths = new Set();
    for (const entry of roots.get(root)) {
      if (layerPaths.has(entry.relative)) {
        throw new Error(`Duplicate raw game asset path in ${root}: ${entry.relative}`);
      }
      layerPaths.add(entry.relative);
      if (files.has(entry.relative)) overrides++;
      files.set(entry.relative, {
        ...entry, virtualPath: entry.relative, layer: root, update: root !== baseRoot,
      });
    }
  }
  const summary = {
    baseRoot,
    updateRoots,
    overrides,
    content: [...files.keys()].filter((path) => path.startsWith("content/")).length,
    meta: [...files.keys()].filter((path) => path.startsWith("meta/")).length,
    bytes: [...files.values()].reduce((sum, entry) => sum + (entry.size || 0), 0),
  };
  let closed = false;
  return {
    files,
    summary,
    async read(path) {
      if (closed) throw new Error("Raw game assets are closed. Select the source again.");
      const entry = files.get(path);
      if (!entry) throw new Error(`Raw game asset not found: ${path}`);
      log(`Reading original raw asset: ${path}`);
      const bytes = await entry.readBytes();
      return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    },
    async close() {
      if (!closed) {
        closed = true;
        await dispose();
      }
    },
  };
}

export function mergeGameSources(codeSource, rawAssetSource) {
  const files = new Map(codeSource.files);
  const owners = new Map([...files.keys()].map((path) => [path, codeSource]));
  let rawOverrides = 0;
  for (const [path, entry] of rawAssetSource.files) {
    if (files.has(path)) rawOverrides++;
    files.set(path, entry);
    owners.set(path, rawAssetSource);
  }
  const summary = {
    ...codeSource.summary,
    rawAssetRoot: rawAssetSource.summary.baseRoot,
    rawAssetUpdateRoots: rawAssetSource.summary.updateRoots,
    content: [...files.keys()].filter((path) => path.startsWith("content/")).length,
    meta: [...files.keys()].filter((path) => path.startsWith("meta/")).length,
    bytes: [...files.values()].reduce((sum, entry) => sum + (entry.size || 0), 0),
    overrides: (codeSource.summary.overrides || 0) + rawOverrides,
  };
  let closed = false;
  return {
    files,
    summary,
    async read(path) {
      const owner = owners.get(path);
      if (!owner) throw new Error(`Game asset not found: ${path}`);
      return owner.read(path);
    },
    async close() {
      if (closed) return;
      closed = true;
      await Promise.all([codeSource.close(), rawAssetSource.close()]);
    },
  };
}

export async function createFolderSource(files, executablePath, options = {}) {
  const { log = () => {} } = options;
  const entries = [];
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    entries.push({
      path: file.webkitRelativePath || file.name,
      size: file.size,
      readBytes: () => file.arrayBuffer(),
    });
    if ((index + 1) % 2000 === 0) {
      log(`Indexing selected folder: ${(index + 1).toLocaleString()} of ${files.length.toLocaleString()} files.`);
      await yieldToBrowser();
    }
  }
  return createGameSource(entries, executablePath, options);
}

export async function readTitleMetadata(source) {
  const entry = source.files.get("meta/meta.xml");
  if (!entry) return null;
  if (entry.size > 1024 * 1024) throw new Error("meta.xml exceeds the 1 MB metadata safety limit.");
  const xml = new TextDecoder().decode(await source.read("meta/meta.xml"));
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.querySelector("parsererror")) throw new Error("meta/meta.xml is not valid XML.");
  const value = (tag) => document.querySelector(tag)?.textContent?.trim() || "";
  return { title: value("longname_en") || value("shortname_en"),
    titleId: value("title_id"), region: value("region") };
}
