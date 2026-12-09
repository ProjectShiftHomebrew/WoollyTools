function normalizeGfaPath(value) {
  const path = String(value ?? "").replace(/\\/g, "/");
  if (
    !path ||
    path.startsWith("/") ||
    /^[a-z]:/i.test(path) ||
    /[\u0000-\u001f\u007f]/.test(path)
  ) {
    throw new Error("Enter a safe relative GFA file path.");
  }
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    throw new Error("GFA file paths cannot contain empty, . or .. path parts.");
  }
  return parts.join("/");
}

function ensureNoPathCollision(entries, path, exceptEntry = null) {
  const key = path.toLocaleLowerCase("en-US");
  const collision = entries.find((entry) => {
    if (entry === exceptEntry) return false;
    const existing = String(entry.name).replace(/\\/g, "/").toLocaleLowerCase("en-US");
    return existing === key || existing.startsWith(`${key}/`) || key.startsWith(`${existing}/`);
  });
  if (collision) {
    const existing = String(collision.name).replace(/\\/g, "/").toLocaleLowerCase("en-US");
    if (existing === key) throw new Error(`A GFA entry already exists at or conflicts with ${collision.name}.`);
    throw new Error(`The path ${path} conflicts with existing GFA contents at ${collision.name}.`);
  }
}

export function createGfaEntryPaths(files, prefix = "") {
  if (!Array.isArray(files) || !files.length) throw new Error("Choose one or more files to add to the GFA.");
  const folderPrefix = String(prefix ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return files.map((file) => {
    let relativePath = String(file?.name || "").replace(/\\/g, "/");
    if (file?.webkitRelativePath) {
      const segments = String(file.webkitRelativePath).replace(/\\/g, "/").split("/");
      relativePath = segments.slice(1).join("/");
      if (!relativePath) throw new Error(`Could not determine a relative path for ${file.name || "a folder file"}.`);
    }
    return folderPrefix ? `${folderPrefix}/${relativePath}` : relativePath;
  });
}

export function renameGfaEntry(entries, entry, destination) {
  if (!Array.isArray(entries) || !entries.includes(entry)) {
    throw new Error("Select a file inside the open GFA first.");
  }
  const path = normalizeGfaPath(destination);
  ensureNoPathCollision(entries, path, entry);
  entry.name = path;
  return entry;
}

export function renameGfaEntries(entries, targets, sourcePrefix, destinationPrefix) {
  if (!Array.isArray(entries) || !Array.isArray(targets) || !targets.length) {
    throw new Error("Filter the GFA to one or more files before renaming paths.");
  }
  const selected = new Set(targets);
  if (selected.size !== targets.length || targets.some((entry) => !entries.includes(entry))) {
    throw new Error("Every renamed file must be a unique entry in the open GFA.");
  }
  const source = normalizeGfaPath(String(sourcePrefix ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, ""));
  const destinationValue = String(destinationPrefix ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
  const destination = destinationValue ? normalizeGfaPath(destinationValue) : "";
  const planned = targets.map((entry) => {
    const current = normalizeGfaPath(entry.name);
    if (current !== source && !current.startsWith(`${source}/`)) {
      throw new Error(`The filtered entry ${current} is not inside ${source}.`);
    }
    const suffix = current === source ? "" : current.slice(source.length + 1);
    const path = destination ? (suffix ? `${destination}/${suffix}` : destination) : suffix;
    return { entry, name: normalizeGfaPath(path) };
  });
  const names = new Set();
  const plannedPaths = [];
  const untouched = entries.filter((entry) => !selected.has(entry));
  for (const { name } of planned) {
    const key = name.toLocaleLowerCase("en-US");
    if (names.has(key) || plannedPaths.some((existing) =>
      existing.startsWith(`${key}/`) || key.startsWith(`${existing}/`))) {
      throw new Error(`The batch would create conflicting GFA paths at ${name}.`);
    }
    names.add(key);
    plannedPaths.push(key);
    ensureNoPathCollision(untouched, name);
  }
  for (const { entry, name } of planned) entry.name = name;
  return planned.map(({ entry }) => entry);
}

export function addGfaEntries(entries, additions) {
  if (!Array.isArray(entries) || !Array.isArray(additions) || !additions.length) {
    throw new Error("Choose one or more files to add to the GFA.");
  }
  const normalized = additions.map((addition) => ({
    name: normalizeGfaPath(addition.name),
    data: addition.data,
  }));
  const planned = [];
  for (const addition of normalized) {
    ensureNoPathCollision([...entries, ...planned], addition.name);
    planned.push(addition);
  }
  entries.push(...planned);
  return planned;
}

export function replaceGfaEntries(entries, replacements) {
  if (!Array.isArray(entries) || !Array.isArray(replacements) || !replacements.length) {
    throw new Error("Choose one or more replacement files for the open GFA.");
  }
  const byPath = new Map();
  for (const entry of entries) {
    const key = normalizeGfaPath(entry?.name).toLocaleLowerCase("en-US");
    const matches = byPath.get(key) || [];
    matches.push(entry);
    byPath.set(key, matches);
  }
  const planned = replacements.map((replacement) => {
    const name = normalizeGfaPath(replacement?.name);
    const data = replacement?.data;
    if (!(data instanceof Uint8Array)) throw new Error(`Replacement data for ${name} must be bytes.`);
    const matches = byPath.get(name.toLocaleLowerCase("en-US")) || [];
    if (matches.length !== 1) {
      throw new Error(matches.length
        ? `The GFA contains multiple entries at ${name}; refusing an ambiguous replacement.`
        : `No GFA entry exists at ${name}; replacement paths must match existing files.`);
    }
    return { entry: matches[0], name, data };
  });
  const targets = new Set(planned.map(({ entry }) => entry));
  if (targets.size !== planned.length) throw new Error("Choose each GFA replacement path only once.");
  for (const { entry, data } of planned) entry.data = data;
  return planned.map(({ entry }) => entry);
}

export function removeGfaEntry(entries, entry) {
  if (!Array.isArray(entries)) throw new Error("No GFA archive is open.");
  const index = entries.indexOf(entry);
  if (index < 0) throw new Error("The selected GFA entry no longer exists.");
  return entries.splice(index, 1)[0];
}

export function removeGfaEntries(entries, targets) {
  if (!Array.isArray(entries) || !Array.isArray(targets) || !targets.length) {
    throw new Error("Choose one or more files from the open GFA.");
  }
  const selected = new Set(targets);
  if (selected.size !== targets.length || targets.some((entry) => !entries.includes(entry))) {
    throw new Error("Every selected file must be a unique entry in the open GFA.");
  }
  const removed = entries.filter((entry) => selected.has(entry));
  const remaining = entries.filter((entry) => !selected.has(entry));
  entries.length = 0;
  for (const entry of remaining) entries.push(entry);
  return removed;
}
