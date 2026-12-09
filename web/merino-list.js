import JSZip from "jszip";

export function getMerinoFilteredEntries(entries, query = "") {
  if (!Array.isArray(entries)) throw new TypeError("Merino archive entries must be an array.");
  const normalizedQuery = String(query).trim().toLocaleLowerCase();
  return normalizedQuery
    ? entries.filter((entry) => String(entry.name).toLocaleLowerCase().includes(normalizedQuery))
    : entries;
}

export function normalizeMerinoZipPath(path) {
  if (typeof path !== "string" || !path || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new Error("A GFA entry has an empty or unsafe ZIP path.");
  }
  const normalized = path.replace(/\\/g, "/");
  const parts = normalized.split("/");
  if (normalized.startsWith("/") || /^[a-z]:/i.test(normalized) ||
      parts.some((part) => !part || part === "." || part === "..")) {
    throw new Error(`Unsafe GFA entry path cannot be exported to ZIP: ${path}`);
  }
  return normalized;
}

export async function createMerinoFilteredZip(entries, query = "") {
  const matches = getMerinoFilteredEntries(entries, query);
  if (!matches.length) throw new Error("No GFA files match the current filter.");
  const zip = new JSZip();
  const seenPaths = new Set();
  for (const entry of matches) {
    const path = normalizeMerinoZipPath(entry.name);
    if (seenPaths.has(path)) throw new Error(`Duplicate GFA path cannot be exported safely: ${path}`);
    seenPaths.add(path);
    zip.file(path, entry.data, { binary: true });
  }
  return zip.generateAsync({ type: "uint8array", compression: "STORE" });
}

export function getMerinoEntryPage(entries, query = "", offset = 0, pageSize = 500) {
  if (!Array.isArray(entries)) throw new TypeError("Merino archive entries must be an array.");
  if (!Number.isInteger(offset) || offset < 0) throw new RangeError("File-list offset must be a non-negative integer.");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 2000) {
    throw new RangeError("File-list page size must be between 1 and 2,000.");
  }
  const matches = getMerinoFilteredEntries(entries, query);
  const visible = matches.slice(offset, offset + pageSize);
  const nextOffset = offset + visible.length;
  return {
    matches,
    visible,
    total: matches.length,
    nextOffset,
    hasMore: nextOffset < matches.length,
  };
}
