// BCSV tables (little-endian, optional "VSCB" header at 0x0C).
// Port of Switch Toolbox's BCSVParse reader, extended with a writer that keeps
// the original row layout: every column keeps its offset and width, unknown
// padding bytes in each row are preserved, and only edited cells change.

import { BCSV_HEADER_NAMES } from "./bcsv-hashes.js";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(text) {
  let crc = 0xffffffff;
  for (const byte of textEncoder.encode(text)) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

let headerHashes = null;
/** Hash → { name, type } from the Switch Toolbox column list. */
export function bcsvHeaderHashes() {
  if (headerHashes) return headerHashes;
  headerHashes = new Map();
  for (const line of BCSV_HEADER_NAMES.split("\n")) {
    const hash = crc32(line);
    if (headerHashes.has(hash)) continue;
    const reference = line.match(/^(.*)\.hshCstringRef$/);
    if (reference) { headerHashes.set(hash, { name: reference[1], type: "hash" }); continue; }
    const space = line.lastIndexOf(" ");
    const type = line.slice(space + 1);
    headerHashes.set(hash, { name: line.slice(0, space), type: /^string\d+$/.test(type) ? "string" : type });
  }
  return headerHashes;
}

const NUMERIC = {
  u8: [1, "getUint8", "setUint8", 0, 0xff], s8: [1, "getInt8", "setInt8", -0x80, 0x7f],
  u16: [2, "getUint16", "setUint16", 0, 0xffff], s16: [2, "getInt16", "setInt16", -0x8000, 0x7fff],
  u32: [4, "getUint32", "setUint32", 0, 0xffffffff], s32: [4, "getInt32", "setInt32", -0x80000000, 0x7fffffff],
  hash: [4, "getUint32", "setUint32", 0, 0xffffffff],
};

export function isBcsv(bytes, fileName = "") {
  return /\.bcsv$/i.test(fileName)
    || (bytes.length >= 16 && bytes[12] === 0x56 && bytes[13] === 0x53 && bytes[14] === 0x43 && bytes[15] === 0x42);
}

function readCell(view, bytes, offset, column) {
  if (column.type === "f32") return view.getFloat32(offset, true);
  if (column.type === "string") {
    const raw = bytes.subarray(offset, offset + column.size);
    const end = raw.indexOf(0);
    return textDecoder.decode(end < 0 ? raw : raw.subarray(0, end));
  }
  const numeric = NUMERIC[column.type];
  if (!numeric) throw new Error(`Unsupported BCSV column type ${column.type}.`);
  const value = view[numeric[1]](offset, true);
  return column.type === "hash" ? `0x${value.toString(16).padStart(8, "0")}` : value;
}

/** Parse a BCSV table. Column types come from known names, otherwise from widths (as in Switch Toolbox). */
export function readBcsv(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 12) throw new Error("Invalid BCSV: the header is truncated.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rowCount = view.getUint32(0, true);
  const rowSize = view.getUint32(4, true);
  const fieldCount = view.getUint16(8, true);
  const flag1 = bytes[10];
  const flag2 = bytes[11];
  const fieldTable = flag1 === 1 ? 28 : 12;
  const dataOffset = fieldTable + fieldCount * 8;
  if (dataOffset > bytes.length) throw new Error("Invalid BCSV: the column table is truncated.");
  if (rowSize === 0 && rowCount) throw new Error("Invalid BCSV: rows have zero size.");
  const dataEnd = dataOffset + rowCount * rowSize;
  if (dataEnd > bytes.length) throw new Error(`Invalid BCSV: ${rowCount} rows of ${rowSize} bytes do not fit in the file.`);
  const known = bcsvHeaderHashes();
  const raw = Array.from({ length: fieldCount }, (_, index) => ({
    hash: view.getUint32(fieldTable + index * 8, true),
    offset: view.getUint32(fieldTable + index * 8 + 4, true),
    index,
  }));
  const byOffset = [...raw].sort((left, right) => left.offset - right.offset);
  const keys = new Set();
  const columns = raw.map((field) => {
    const next = byOffset.find((other) => other.offset > field.offset);
    const size = (next ? next.offset : rowSize) - field.offset;
    if (field.offset >= rowSize || size <= 0) throw new Error(`Invalid BCSV: column ${field.index} lies outside the ${rowSize}-byte row.`);
    const name = known.get(field.hash);
    let type;
    let guessed = false;
    // A known column may be narrower than its slot; the remaining bytes are padding and are preserved.
    if (name && (NUMERIC[name.type]?.[0] <= size || (name.type === "f32" && size >= 4) || name.type === "string")) {
      type = name.type;
    } else {
      guessed = true;
      type = size === 1 ? "u8" : size === 2 ? "s16" : size === 4 ? "s32" : "string";
    }
    let key = name?.name || `0x${field.hash.toString(16).padStart(8, "0")}`;
    if (keys.has(key)) key = `${key}#${field.index}`;
    keys.add(key);
    return { key, hash: field.hash, offset: field.offset, size, type, guessed };
  });
  // Switch Toolbox treats a 4-byte value as a float when its integer form has more than 6 digits.
  for (const column of columns) {
    if (!column.guessed || column.type !== "s32" || !rowCount) continue;
    let floatLike = false;
    let finite = true;
    for (let row = 0; row < rowCount; row += 1) {
      const at = dataOffset + row * rowSize + column.offset;
      if (String(view.getInt32(at, true)).length > 6) floatLike = true;
      if (!Number.isFinite(view.getFloat32(at, true))) finite = false;
    }
    if (floatLike && finite) column.type = "f32";
  }
  const rows = [];
  for (let row = 0; row < rowCount; row += 1) {
    const base = dataOffset + row * rowSize;
    const record = {};
    for (const column of columns) record[column.key] = readCell(view, bytes, base + column.offset, column);
    rows.push(record);
  }
  return { rowCount, rowSize, flag1, flag2, dataOffset, dataEnd, columns, rows };
}

function writeCell(view, bytes, offset, column, value, label) {
  if (column.type === "f32") {
    const number = typeof value === "string" ? Number(value) : value;
    if (typeof number !== "number" || !Number.isFinite(number)) throw new Error(`${label} must be a number.`);
    view.setFloat32(offset, number, true);
    return;
  }
  if (column.type === "string") {
    const encoded = textEncoder.encode(String(value ?? ""));
    if (encoded.length > column.size) throw new Error(`${label} is ${encoded.length} bytes; the column holds ${column.size}.`);
    bytes.fill(0, offset, offset + column.size);
    bytes.set(encoded, offset);
    return;
  }
  const [, , setter, minimum, maximum] = NUMERIC[column.type];
  let number = value;
  if (typeof value === "string" && value.trim() !== "") number = Number(value.trim());
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw new Error(`${label} must be a whole number from ${minimum} to ${maximum}.`);
  }
  view[setter](offset, number, true);
}

/**
 * Rebuild a BCSV from edited rows. Rows are objects keyed by column `key`; new
 * rows start from zero bytes, existing rows keep any bytes outside known columns.
 */
export function writeBcsv(input, parsed, rows) {
  const source = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!Array.isArray(rows)) throw new Error("BCSV rows must be an array of objects.");
  const trailer = source.subarray(parsed.dataEnd);
  const output = new Uint8Array(parsed.dataOffset + rows.length * parsed.rowSize + trailer.length);
  output.set(source.subarray(0, parsed.dataOffset));
  const view = new DataView(output.buffer);
  view.setUint32(0, rows.length, true);
  rows.forEach((record, row) => {
    if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error(`Row ${row + 1} must be an object.`);
    const unknown = Object.keys(record).filter((key) => !parsed.columns.some((column) => column.key === key));
    if (unknown.length) throw new Error(`Row ${row + 1} has unknown column ${unknown[0]}.`);
    const base = parsed.dataOffset + row * parsed.rowSize;
    if (row < parsed.rowCount) {
      const original = parsed.dataOffset + row * parsed.rowSize;
      output.set(source.subarray(original, original + parsed.rowSize), base);
    }
    for (const column of parsed.columns) {
      if (!(column.key in record)) {
        if (row >= parsed.rowCount) throw new Error(`New row ${row + 1} is missing column ${column.key}.`);
        continue;
      }
      writeCell(view, output, base + column.offset, column, record[column.key], `Row ${row + 1} ${column.key}`);
    }
  });
  output.set(trailer, parsed.dataOffset + rows.length * parsed.rowSize);
  return output;
}

function csvCell(value) {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function bcsvToCsv(parsed) {
  const lines = [parsed.columns.map((column) => csvCell(column.key)).join(",")];
  for (const row of parsed.rows) lines.push(parsed.columns.map((column) => csvCell(row[column.key])).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

/** Columns as JSON-safe metadata. */
export function bcsvColumnInfo(parsed) {
  return parsed.columns.map((column) => ({
    key: column.key, hash: `0x${column.hash.toString(16).padStart(8, "0")}`, offset: column.offset,
    size: column.size, type: column.guessed ? `${column.type} (guessed from width)` : column.type,
  }));
}
