function archivePath(entry) {
  const path = entry?.path ?? entry?.name;
  if (typeof path !== "string" || !path) return null;
  const normalized = path.replaceAll("\\", "/");
  if (/^(?:\/|[a-z]:\/)/i.test(normalized) || normalized.split("/").some((segment) => !segment || segment === "." || segment === "..")) {
    return null;
  }
  return normalized;
}

function equalBytes(left, right) {
  if (!(left instanceof Uint8Array) || !(right instanceof Uint8Array) || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function assertLimit(limit) {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError("The semantic diff limit must be a positive integer.");
  }
}

function propertyPath(path, key) {
  return /^[A-Za-z_$][\w$]*$/.test(key)
    ? `${path}.${key}`
    : `${path}[${JSON.stringify(key)}]`;
}

function compareJsonValues(before, after, path, changes, limit) {
  if (changes.length >= limit) return;
  if (Object.is(before, after)) return;
  const beforeIsArray = Array.isArray(before);
  const afterIsArray = Array.isArray(after);
  const beforeIsObject = before !== null && typeof before === "object";
  const afterIsObject = after !== null && typeof after === "object";

  if (beforeIsObject && afterIsObject && beforeIsArray === afterIsArray) {
    if (beforeIsArray) {
      const count = Math.max(before.length, after.length);
      for (let index = 0; index < count && changes.length < limit; index += 1) {
        const childPath = `${path}[${index}]`;
        if (index >= before.length) changes.push({ type: "added", path: childPath, after: after[index] });
        else if (index >= after.length) changes.push({ type: "removed", path: childPath, before: before[index] });
        else compareJsonValues(before[index], after[index], childPath, changes, limit);
      }
      return;
    }

    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    for (const key of keys) {
      if (changes.length >= limit) break;
      const childPath = propertyPath(path, key);
      if (!Object.hasOwn(before, key)) changes.push({ type: "added", path: childPath, after: after[key] });
      else if (!Object.hasOwn(after, key)) changes.push({ type: "removed", path: childPath, before: before[key] });
      else compareJsonValues(before[key], after[key], childPath, changes, limit);
    }
    return;
  }

  changes.push({ type: "changed", path, before, after });
}

export function diffStructuredValues(before, after, limit = 500) {
  assertLimit(limit);
  const changes = [];
  compareJsonValues(before, after, "$", changes, limit + 1);
  return { kind: "structured", changes: changes.slice(0, limit), truncated: changes.length > limit };
}

export function diffArchiveEntries(beforeEntries, afterEntries, limit = 500) {
  assertLimit(limit);
  if (!Array.isArray(beforeEntries) || !Array.isArray(afterEntries)) return null;
  const indexEntries = (entries) => {
    const indexed = new Map();
    for (const entry of entries) {
      const path = archivePath(entry);
      if (!path || indexed.has(path) || !(entry.data instanceof Uint8Array)) return null;
      indexed.set(path, entry);
    }
    return indexed;
  };
  const before = indexEntries(beforeEntries);
  const after = indexEntries(afterEntries);
  if (!before || !after) return null;

  const changes = [];
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort();
  for (const path of paths) {
    if (changes.length > limit) break;
    const oldEntry = before.get(path);
    const newEntry = after.get(path);
    if (!oldEntry) changes.push({ type: "added", path, afterBytes: newEntry.data?.length ?? null });
    else if (!newEntry) changes.push({ type: "removed", path, beforeBytes: oldEntry.data?.length ?? null });
    else if (!equalBytes(oldEntry.data, newEntry.data)) {
      changes.push({
        type: "modified",
        path,
        beforeBytes: oldEntry.data?.length ?? null,
        afterBytes: newEntry.data?.length ?? null,
      });
    }
  }
  return { kind: "archive", changes: changes.slice(0, limit), truncated: changes.length > limit };
}

export function diffSwitchAnalyses(before, after, limit = 500) {
  if (!before || !after || before.format !== after.format) return null;
  if (Array.isArray(before.entries) && Array.isArray(after.entries)) {
    return diffArchiveEntries(before.entries, after.entries, limit);
  }
  if (typeof before.json === "string" && typeof after.json === "string") {
    try {
      return diffStructuredValues(JSON.parse(before.json), JSON.parse(after.json), limit);
    } catch {
      return null;
    }
  }
  return null;
}
