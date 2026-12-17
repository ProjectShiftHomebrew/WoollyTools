import { decompressYaz0 } from "./wiiu.js";

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();

function readAscii(bytes, start, end) {
  return String.fromCharCode(...bytes.subarray(start, end));
}

export function sarcNameHash(name) {
  let hash = 0;
  for (const byte of encoder.encode(name)) hash = (Math.imul(hash, 0x65) + byte) >>> 0;
  return hash;
}

function requiredAlignment(name, magic) {
  const lower = name.toLowerCase();
  if (magic === "BNTX" || magic === "FRES" || /\.(bntx|bfres)$/.test(lower)) return 0x2000;
  if (/\.(bffnt|bcfnt|brfnt|bflim)$/.test(lower)) return 0x80;
  if (/\.(msbt|byaml|byml|bflyt)$/.test(lower)) return 0x10;
  return 4;
}

function assertRange(bytes, offset, size, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) ||
      offset < 0 || size < 0 || offset + size > bytes.length) {
    throw new Error(`${label} is outside the SARC file.`);
  }
}

export function validateSwitchConsoleSafety(input, filename = "") {
  let bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let format = "SARC";
  if (readAscii(bytes, 0, 4) === "Yaz0") {
    bytes = decompressYaz0(bytes);
    format = "SZS / Yaz0-wrapped SARC";
  }
  if (bytes.length < 0x20 || readAscii(bytes, 0, 4) !== "SARC") {
    throw new Error("Only SARC and Yaz0-wrapped SARC files can be validated.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom = view.getUint16(6, false);
  if (bom !== 0xfeff && bom !== 0xfffe) throw new Error("SARC has an invalid byte-order marker.");
  const littleEndian = bom === 0xfffe;
  const headerSize = view.getUint16(4, littleEndian);
  const declaredSize = view.getUint32(8, littleEndian);
  const dataOffset = view.getUint32(12, littleEndian);
  if (headerSize !== 0x14) throw new Error("SARC header size is not 0x14.");
  if (declaredSize !== bytes.length) throw new Error("SARC file-size header does not match the payload.");
  if (view.getUint16(16, littleEndian) !== 0x0100) throw new Error("SARC version is not 0x0100.");
  if (readAscii(bytes, 20, 24) !== "SFAT") throw new Error("SARC SFAT table is missing.");

  const sfatHeaderSize = view.getUint16(24, littleEndian);
  const count = view.getUint16(26, littleEndian);
  if (sfatHeaderSize < 8) throw new Error("SARC SFAT header is too short.");
  assertRange(bytes, 20, sfatHeaderSize, "SARC SFAT header");
  const entriesStart = 20 + sfatHeaderSize;
  const sfntStart = entriesStart + count * 16;
  assertRange(bytes, entriesStart, count * 16, "SFAT entry table");
  assertRange(bytes, sfntStart, 8, "SFNT header");
  if (readAscii(bytes, sfntStart, sfntStart + 4) !== "SFNT") {
    throw new Error("SARC SFNT string table is missing.");
  }
  const sfntHeaderSize = view.getUint16(sfntStart + 4, littleEndian);
  if (sfntHeaderSize < 8) throw new Error("SARC SFNT header is too short.");
  assertRange(bytes, sfntStart, sfntHeaderSize, "SARC SFNT header");
  const stringStart = sfntStart + sfntHeaderSize;
  if (dataOffset < stringStart || dataOffset % 4 !== 0) {
    throw new Error("SARC data pool offset is not valid 4-byte alignment.");
  }
  assertRange(bytes, dataOffset, 0, "SARC data pool");

  const entries = [];
  const names = new Set();
  let previous = null;
  for (let index = 0; index < count; index += 1) {
    const nodeOffset = entriesStart + index * 16;
    const hash = view.getUint32(nodeOffset, littleEndian);
    const attributes = view.getUint32(nodeOffset + 4, littleEndian);
    const start = view.getUint32(nodeOffset + 8, littleEndian);
    const end = view.getUint32(nodeOffset + 12, littleEndian);
    if (!(attributes & 0x01000000)) throw new Error(`SARC entry ${index + 1} has no filename.`);
    if (end < start || dataOffset + end > bytes.length) {
      throw new Error(`SARC entry ${index + 1} has invalid data bounds.`);
    }

    const nameOffset = stringStart + (attributes & 0x00ffffff) * 4;
    if (nameOffset < stringStart || nameOffset >= dataOffset) {
      throw new Error(`SARC entry ${index + 1} filename points outside the SFNT string table.`);
    }
    assertRange(bytes, nameOffset, 1, `SARC entry ${index + 1} filename`);
    let nameEnd = nameOffset;
    while (nameEnd < dataOffset && bytes[nameEnd] !== 0) nameEnd += 1;
    if (nameEnd >= dataOffset) throw new Error(`SARC entry ${index + 1} filename is not terminated.`);
    let name;
    try {
      name = decoder.decode(bytes.subarray(nameOffset, nameEnd));
    } catch {
      throw new Error(`SARC entry ${index + 1} filename is not valid UTF-8.`);
    }
    if (!name || name.startsWith("/") || /^[a-z]:/i.test(name) ||
        name.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new Error(`SARC entry ${index + 1} has an unsafe or empty filename.`);
    }
    if (names.has(name)) throw new Error(`SARC contains duplicate filename ${name}.`);
    names.add(name);
    if (sarcNameHash(name) !== hash) throw new Error(`SARC entry ${name} has an incorrect SFAT hash.`);
    if (previous && (hash < previous.hash || (hash === previous.hash && name < previous.name))) {
      throw new Error("SFAT entries are not sorted by ascending 0x65 hash and name.");
    }
    previous = { hash, name };

    const absoluteStart = dataOffset + start;
    const magic = readAscii(bytes, absoluteStart, Math.min(absoluteStart + 4, dataOffset + end));
    const alignment = requiredAlignment(name, magic);
    if (absoluteStart % alignment !== 0) {
      throw new Error(`SARC entry ${name} starts at 0x${absoluteStart.toString(16)}, not its required 0x${alignment.toString(16)} boundary.`);
    }
    entries.push({ name, start: absoluteStart, end: dataOffset + end });
  }

  const ranges = entries.filter((entry) => entry.end > entry.start).sort((a, b) => a.start - b.start);
  for (let index = 1; index < ranges.length; index += 1) {
    const isSharedPayload = ranges[index].start === ranges[index - 1].start
      && ranges[index].end === ranges[index - 1].end;
    if (ranges[index].start < ranges[index - 1].end && !isSharedPayload) {
      throw new Error(`SARC payloads overlap: ${ranges[index - 1].name} and ${ranges[index].name}.`);
    }
  }

  return {
    format,
    filename,
    entryCount: count,
    checks: ["SARC section headers and byte order", "SFAT hash and sort order", "SFNT names and payload bounds", "payload overlap and supported asset alignment"],
    safe: true,
  };
}
