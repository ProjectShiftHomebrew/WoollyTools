// Nintendo resource size tables: RSTB (BotW, Wii U big-endian / Switch
// little-endian) and RESTBL (TotK). Parses, edits and serialises the tables,
// and estimates updated allocation sizes for modified files.

import { crc32 } from "./binary-patch.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function guessRstbEndian(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fits = (little) => {
    const crcCount = view.getUint32(4, little);
    const nameCount = view.getUint32(8, little);
    return 12 + crcCount * 8 + nameCount * 132 === bytes.length;
  };
  if (fits(false)) return false;
  if (fits(true)) return true;
  throw new Error("RSTB entry counts do not match the file size in either byte order.");
}

export function readResourceSizeTable(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = decoder.decode(bytes.subarray(0, 6));
  if (magic === "RESTBL") {
    const version = view.getUint32(6, true);
    const stringSize = view.getUint32(10, true);
    const crcCount = view.getUint32(14, true);
    const nameCount = view.getUint32(18, true);
    let offset = 22;
    const crcEntries = new Map();
    for (let i = 0; i < crcCount; i += 1, offset += 8) crcEntries.set(view.getUint32(offset, true), view.getUint32(offset + 4, true));
    const nameEntries = new Map();
    for (let i = 0; i < nameCount; i += 1, offset += stringSize + 4) {
      const raw = bytes.subarray(offset, offset + stringSize);
      const end = raw.indexOf(0);
      nameEntries.set(decoder.decode(raw.subarray(0, end < 0 ? raw.length : end)), view.getUint32(offset + stringSize, true));
    }
    return { kind: "RESTBL", littleEndian: true, version, stringSize, crcEntries, nameEntries };
  }
  if (magic.slice(0, 4) !== "RSTB") throw new Error("This is not an RSTB or RESTBL resource size table.");
  const littleEndian = guessRstbEndian(bytes);
  const crcCount = view.getUint32(4, littleEndian);
  const nameCount = view.getUint32(8, littleEndian);
  let offset = 12;
  const crcEntries = new Map();
  for (let i = 0; i < crcCount; i += 1, offset += 8) crcEntries.set(view.getUint32(offset, littleEndian), view.getUint32(offset + 4, littleEndian));
  const nameEntries = new Map();
  for (let i = 0; i < nameCount; i += 1, offset += 132) {
    const raw = bytes.subarray(offset, offset + 128);
    const end = raw.indexOf(0);
    nameEntries.set(decoder.decode(raw.subarray(0, end < 0 ? raw.length : end)), view.getUint32(offset + 128, littleEndian));
  }
  return { kind: "RSTB", littleEndian, stringSize: 128, crcEntries, nameEntries };
}

export function writeResourceSizeTable(table) {
  const crcs = [...table.crcEntries.entries()].sort((a, b) => a[0] - b[0]);
  const names = [...table.nameEntries.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const le = table.littleEndian;
  if (table.kind === "RESTBL") {
    const size = table.stringSize;
    const bytes = new Uint8Array(22 + crcs.length * 8 + names.length * (size + 4));
    const view = new DataView(bytes.buffer);
    bytes.set(encoder.encode("RESTBL"));
    view.setUint32(6, table.version ?? 1, true);
    view.setUint32(10, size, true);
    view.setUint32(14, crcs.length, true);
    view.setUint32(18, names.length, true);
    let offset = 22;
    for (const [crc, value] of crcs) { view.setUint32(offset, crc, true); view.setUint32(offset + 4, value, true); offset += 8; }
    for (const [name, value] of names) {
      const encoded = encoder.encode(name);
      if (encoded.length >= size) throw new Error(`Resource name is too long for RESTBL: ${name}`);
      bytes.set(encoded, offset);
      view.setUint32(offset + size, value, true);
      offset += size + 4;
    }
    return bytes;
  }
  const bytes = new Uint8Array(12 + crcs.length * 8 + names.length * 132);
  const view = new DataView(bytes.buffer);
  bytes.set(encoder.encode("RSTB"));
  view.setUint32(4, crcs.length, le);
  view.setUint32(8, names.length, le);
  let offset = 12;
  for (const [crc, value] of crcs) { view.setUint32(offset, crc, le); view.setUint32(offset + 4, value, le); offset += 8; }
  for (const [name, value] of names) {
    const encoded = encoder.encode(name);
    if (encoded.length >= 128) throw new Error(`Resource name is too long for RSTB: ${name}`);
    bytes.set(encoded, offset);
    view.setUint32(offset + 128, value, le);
    offset += 132;
  }
  return bytes;
}

/** Converts a dump-relative path into the resource key a size table uses. */
export function resourceKeyForPath(relativePath) {
  let key = String(relativePath).replace(/\\/g, "/").replace(/^\/+/, "");
  key = key.replace(/^(?:[^/]+\/)*?(?:content)\//i, "");
  key = key.replace(/^romfs\//i, "");
  return key;
}

export function lookupResourceSize(table, key) {
  if (table.nameEntries.has(key)) return table.nameEntries.get(key);
  return table.crcEntries.get(crc32(encoder.encode(key)));
}

export function setResourceSize(table, key, value) {
  if (table.nameEntries.has(key)) table.nameEntries.set(key, value);
  else table.crcEntries.set(crc32(encoder.encode(key)), value);
}

/**
 * Estimates a new allocation size. Keeps the original overhead (table value
 * minus original file size) and never shrinks an existing entry.
 */
export function estimateResourceSize({ previousValue, originalSize, newSize }) {
  const base = Math.ceil(newSize / 32) * 32;
  const overhead = previousValue !== undefined && originalSize !== undefined && previousValue > originalSize
    ? previousValue - originalSize
    : 0x1000;
  return Math.max(previousValue || 0, base + overhead);
}

/**
 * Applies size updates for modified files. `files` is a list of
 * { relativePath, originalSize, newSize }; returns the edited table plus a report.
 */
export function patchResourceSizeTable(table, files, { addMissing = true } = {}) {
  const report = [];
  for (const file of files) {
    const key = resourceKeyForPath(file.relativePath);
    const previousValue = lookupResourceSize(table, key);
    if (previousValue === undefined) {
      if (!addMissing) {
        report.push({ key, status: "not listed", value: null });
        continue;
      }
      const value = estimateResourceSize({ newSize: file.newSize });
      setResourceSize(table, key, value);
      report.push({ key, status: "added", previous: null, value });
      continue;
    }
    const value = estimateResourceSize({ previousValue, originalSize: file.originalSize, newSize: file.newSize });
    setResourceSize(table, key, value);
    report.push({ key, status: value === previousValue ? "unchanged" : "updated", previous: previousValue, value });
  }
  return { table, report };
}
