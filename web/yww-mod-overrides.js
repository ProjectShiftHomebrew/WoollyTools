const encoder = new TextEncoder();
const MOD_DATABASE = "woollytools-yww-mods";
const MOD_DATABASE_VERSION = 1;
const MOD_STORE = "mods";

function openModDatabase(indexedDb = globalThis.indexedDB) {
  if (!indexedDb) {
    return Promise.reject(new Error("This browser does not provide IndexedDB."));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDb.open(MOD_DATABASE, MOD_DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(MOD_STORE)) {
        database.createObjectStore(MOD_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open the local mod store."));
    request.onblocked = () => reject(new Error("The local mod store is blocked by another open tab."));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("The local mod transaction failed."));
    transaction.onabort = () => reject(transaction.error || new Error("The local mod transaction was aborted."));
  });
}

/**
 * Converts a game-relative path into a safe, stable lookup key.
 * Case is preserved for display, but lookup is case-insensitive to match
 * common archive tooling and ChromeOS file selection behavior.
 */
export function normalizeYwwPath(input) {
  if (typeof input !== "string" || input.includes("\0")) {
    throw new TypeError("A game file path must be a non-empty string.");
  }

  const path = input.replaceAll("\\", "/").trim();
  if (!path || /^[a-z]:/i.test(path)) {
    throw new Error("The path is empty or absolute.");
  }

  const segments = path.split("/").filter((part) => part && part !== ".");
  if (!segments.length || segments.some((part) => part === "..")) {
    throw new Error("The path escapes the game directory.");
  }

  const relativePath = segments.join("/");
  return {
    path: relativePath,
    key: relativePath.toLocaleLowerCase("en-US"),
  };
}

function bytesFrom(value) {
  if (value instanceof Uint8Array) return value.slice();
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  if (typeof value === "string") return encoder.encode(value);
  throw new TypeError("Mod file data must be bytes, an ArrayBuffer, or text.");
}

function validateModFiles(files) {
  const output = new Map();
  for (const file of files) {
    const normalized = normalizeYwwPath(file.path);
    if (output.has(normalized.key)) {
      throw new Error(`The mod contains duplicate paths that differ only by case: ${normalized.path}`);
    }
    output.set(normalized.key, {
      path: normalized.path,
      bytes: bytesFrom(file.bytes),
    });
  }
  if (!output.size) throw new Error("The mod contains no files.");
  return output;
}

/**
 * Resolves game paths against a prioritized set of mods.
 *
 * The original reader is injected so the same interface can wrap an in-memory
 * test fixture, an IndexedDB-backed game tree, or the future WASM VFS.
 */
export class YwwModOverrides {
  constructor(readOriginalFile) {
    if (typeof readOriginalFile !== "function") {
      throw new TypeError("An original-game file reader is required.");
    }
    this.readOriginalFile = readOriginalFile;
    this.mods = new Map();
  }

  addMod({ id, name, files, priority = 0, enabled = true }) {
    if (typeof id !== "string" || !id.trim()) throw new Error("A mod ID is required.");
    if (typeof name !== "string" || !name.trim()) throw new Error("A mod name is required.");
    if (!Number.isFinite(priority)) throw new Error("Mod priority must be a finite number.");
    if (this.mods.has(id)) throw new Error(`A mod with ID "${id}" is already installed.`);

    const fileMap = validateModFiles(files);
    this.mods.set(id, {
      id,
      name: name.trim(),
      enabled: Boolean(enabled),
      priority,
      files: fileMap,
    });
    return this.getMod(id);
  }

  async addDirectory({ id, name, fileList, priority = 0, enabled = true }) {
    const files = [];
    for (const file of Array.from(fileList || [])) {
      if (file.webkitRelativePath) {
        const parts = file.webkitRelativePath.replaceAll("\\", "/").split("/");
        // webkitdirectory includes the chosen folder name as its first segment.
        parts.shift();
        if (!parts.length) continue;
        files.push({ path: parts.join("/"), bytes: await file.arrayBuffer() });
      } else {
        files.push({ path: file.name, bytes: await file.arrayBuffer() });
      }
    }
    return this.addMod({ id, name, files, priority, enabled });
  }

  async addZip({ id, name, archiveFile, priority = 0, enabled = true, stripRoot = false, JSZip = globalThis.JSZip }) {
    if (!JSZip?.loadAsync) {
      throw new Error("The ZIP reader is unavailable. Load the bundled JSZip module first.");
    }
    const archive = await JSZip.loadAsync(archiveFile);
    const entries = Object.values(archive.files).filter((entry) => !entry.dir);
    if (!entries.length) throw new Error("The ZIP contains no files.");

    let root = "";
    if (stripRoot) {
      const firstSegments = entries.map((entry) => entry.name.replaceAll("\\", "/").split("/")[0]);
      if (!firstSegments[0] || firstSegments.some((segment) => segment !== firstSegments[0])) {
        throw new Error("The ZIP does not have one shared top-level folder to remove.");
      }
      root = `${firstSegments[0]}/`;
    }

    const files = [];
    for (const entry of entries) {
      const entryPath = entry.name.replaceAll("\\", "/");
      const path = root && entryPath.startsWith(root) ? entryPath.slice(root.length) : entryPath;
      if (!path) continue;
      files.push({ path, bytes: await entry.async("uint8array") });
    }
    return this.addMod({ id, name, files, priority, enabled });
  }

  removeMod(id) {
    return this.mods.delete(id);
  }

  setModState(id, changes = {}) {
    const mod = this.mods.get(id);
    if (!mod) throw new Error(`Mod "${id}" is not installed.`);
    if ("enabled" in changes) mod.enabled = Boolean(changes.enabled);
    if ("priority" in changes) {
      if (!Number.isFinite(changes.priority)) throw new Error("Mod priority must be a finite number.");
      mod.priority = changes.priority;
    }
    return this.getMod(id);
  }

  getMod(id) {
    const mod = this.mods.get(id);
    if (!mod) return null;
    return {
      id: mod.id,
      name: mod.name,
      enabled: mod.enabled,
      priority: mod.priority,
      fileCount: mod.files.size,
      byteLength: [...mod.files.values()].reduce((sum, file) => sum + file.bytes.byteLength, 0),
    };
  }

  listMods() {
    return [...this.mods.values()]
      .sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name))
      .map((mod) => this.getMod(mod.id));
  }

  async saveOffline(indexedDb = globalThis.indexedDB) {
    const database = await openModDatabase(indexedDb);
    try {
      const transaction = database.transaction(MOD_STORE, "readwrite");
      const store = transaction.objectStore(MOD_STORE);
      store.clear();
      for (const mod of this.mods.values()) {
        store.put({
          id: mod.id,
          name: mod.name,
          enabled: mod.enabled,
          priority: mod.priority,
          files: [...mod.files.values()].map((file) => ({
            path: file.path,
            bytes: file.bytes,
          })),
        });
      }
      await transactionDone(transaction);
    } finally {
      database.close();
    }
  }

  static async restoreOffline(readOriginalFile, indexedDb = globalThis.indexedDB) {
    const database = await openModDatabase(indexedDb);
    let records;
    try {
      const transaction = database.transaction(MOD_STORE, "readonly");
      const request = transaction.objectStore(MOD_STORE).getAll();
      records = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Could not read saved mods."));
      });
      await transactionDone(transaction);
    } finally {
      database.close();
    }

    const manager = new YwwModOverrides(readOriginalFile);
    for (const record of records || []) {
      manager.addMod(record);
    }
    return manager;
  }

  async resolve(gamePath) {
    const normalized = normalizeYwwPath(gamePath);
    const activeMods = [...this.mods.values()]
      .filter((mod) => mod.enabled && mod.files.has(normalized.key))
      .sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));

    if (activeMods.length) {
      const mod = activeMods[0];
      const file = mod.files.get(normalized.key);
      return {
        path: file.path,
        bytes: file.bytes.slice(),
        source: "mod",
        modId: mod.id,
        modName: mod.name,
      };
    }

    const original = await this.readOriginalFile(normalized.path);
    if (original == null) return null;
    return {
      path: normalized.path,
      bytes: bytesFrom(original),
      source: "original",
      modId: null,
      modName: null,
    };
  }

  async listOverrides() {
    const paths = new Map();
    for (const mod of this.mods.values()) {
      if (!mod.enabled) continue;
      for (const file of mod.files.values()) {
        if (!paths.has(file.path.toLocaleLowerCase("en-US"))) {
          paths.set(file.path.toLocaleLowerCase("en-US"), file.path);
        }
      }
    }

    const output = [];
    for (const path of paths.values()) {
      const resolved = await this.resolve(path);
      if (resolved?.source === "mod") {
        output.push({ path, modId: resolved.modId, modName: resolved.modName });
      }
    }
    return output.sort((a, b) => a.path.localeCompare(b.path));
  }
}
