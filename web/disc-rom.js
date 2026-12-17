const MEDIA_UNIT_BYTES = 0x200;
const MAX_DIRECTORY_ENTRIES = 100_000;
const MAX_TABLE_BYTES = 64 * 1024 * 1024;
const MAX_PATH_BYTES = 4096;
const shiftJisDecoder = new TextDecoder("shift_jis", { fatal: true });
const utf16Decoder = new TextDecoder("utf-16le", { fatal: true });

function fail(message) {
  throw new Error(message);
}

function viewOf(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function hasMagic(bytes, offset, magic) {
  return offset >= 0 && offset + magic.length <= bytes.byteLength &&
    String.fromCharCode(...bytes.subarray(offset, offset + magic.length)) === magic;
}

function checkedRange(offset, size, limit, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) ||
      offset < 0 || size < 0 || offset + size > limit) {
    fail(`${label} is outside the supplied image.`);
  }
  return { start: offset, end: offset + size };
}

function safeComponent(name, label) {
  if (!name || name === "." || name === ".." || /[\\/\0]/.test(name) ||
      /[:*?"<>|\u0000-\u001f]/.test(name) || /[. ]$/.test(name) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ||
      name.length > MAX_PATH_BYTES) {
    fail(`${label} contains an unsafe or unsupported path component.`);
  }
  return name;
}

function validateFilePaths(entries, label) {
  const paths = new Set();
  for (const entry of entries) {
    const path = entry.path;
    const parts = path.split("/");
    if (!path || path.startsWith("/") || /^[a-z]:/i.test(path) ||
        parts.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) {
      fail(`${label} contains an unsafe path: ${path || "(empty)"}.`);
    }
    if (paths.has(path)) fail(`${label} contains a duplicate path: ${path}.`);
    paths.add(path);
  }
  for (const path of paths) {
    const parts = path.split("/");
    for (let depth = 1; depth < parts.length; depth += 1) {
      const parent = parts.slice(0, depth).join("/");
      if (paths.has(parent)) fail(`${label} has a file/folder path conflict at ${parent}.`);
    }
  }
}

function decodeShiftJisName(bytes, start, end, label) {
  const raw = bytes.subarray(start, end);
  if (!raw.length || raw.length > MAX_PATH_BYTES || raw.includes(0)) {
    fail(`${label} has an empty, oversized, or invalid name.`);
  }
  let name;
  try {
    name = shiftJisDecoder.decode(raw);
  } catch {
    fail(`${label} has a filename that is not valid Shift-JIS.`);
  }
  return safeComponent(name, label);
}

function parseGameCubeFst(header, fstBytes, imageBytes, sourceBytes) {
  const view = viewOf(header);
  const fstOffset = view.getUint32(0x424, false);
  const fstSize = view.getUint32(0x428, false);
  if (fstOffset < 0x440) fail("The GameCube FST overlaps the disc header.");
  if (fstSize < 12 || fstSize > MAX_TABLE_BYTES) {
    fail(`The GameCube FST size is invalid or exceeds the ${MAX_TABLE_BYTES / 1024 / 1024} MiB table limit.`);
  }
  checkedRange(fstOffset, fstSize, imageBytes, "The GameCube FST");
  if (fstBytes.byteLength !== fstSize) {
    fail("The GameCube FST range could not be read completely.");
  }
  const fstView = viewOf(fstBytes);
  const fstStart = 0;
  const fstEnd = fstBytes.byteLength;
  const rootFlags = fstView.getUint32(fstStart, false);
  const rootNameOffset = rootFlags & 0x00ffffff;
  const rootParent = fstView.getUint32(fstStart + 4, false);
  const nodeCount = fstView.getUint32(fstStart + 8, false);
  if ((rootFlags >>> 24) !== 1 || rootNameOffset !== 0 || rootParent !== 0 ||
      nodeCount < 1 || nodeCount > MAX_DIRECTORY_ENTRIES) {
    fail(`The GameCube FST root or entry count is invalid (maximum ${MAX_DIRECTORY_ENTRIES.toLocaleString()}).`);
  }
  const tableBytes = nodeCount * 12;
  if (!Number.isSafeInteger(tableBytes) || tableBytes > fstSize) {
    fail("The GameCube FST entry table exceeds its declared bounds.");
  }
  const namesStart = tableBytes;
  const namesEnd = fstEnd;
  const rootEnd = fstView.getUint32(fstStart + 8, false);
  if (rootEnd !== nodeCount) fail("The GameCube FST root directory has an invalid end index.");

  const readName = (word, index) => {
    const offset = word & 0x00ffffff;
    let end = namesStart + offset;
    if (end < namesStart || end >= namesEnd) fail(`GameCube FST entry ${index} has a name outside the string table.`);
    while (end < namesEnd && fstBytes[end] !== 0) end += 1;
    if (end >= namesEnd) fail(`GameCube FST entry ${index} has an unterminated name.`);
    return decodeShiftJisName(fstBytes, namesStart + offset, end, `GameCube FST entry ${index}`);
  };

  const root = { index: 0, end: nodeCount, path: "" };
  const directories = [root];
  const entries = [];
  for (let index = 1; index < nodeCount; index += 1) {
    while (directories.length > 1 && index >= directories.at(-1).end) directories.pop();
    const parent = directories.at(-1);
    const record = fstStart + index * 12;
    const flags = fstView.getUint32(record, false);
    const isDirectory = (flags >>> 24) === 1;
    if ((flags >>> 24) !== 0 && !isDirectory) {
      fail(`GameCube FST entry ${index} has an unsupported entry type.`);
    }
    const name = readName(flags, index);
    const path = parent.path ? `${parent.path}/${name}` : name;
    if (isDirectory) {
      const parentIndex = fstView.getUint32(record + 4, false);
      const endIndex = fstView.getUint32(record + 8, false);
      if (parentIndex !== parent.index || endIndex <= index || endIndex > parent.end) {
        fail(`GameCube FST directory ${path} has invalid parent or end indexes.`);
      }
      directories.push({ index, end: endIndex, path });
      continue;
    }
    const offset = fstView.getUint32(record + 4, false);
    const size = fstView.getUint32(record + 8, false);
    checkedRange(offset, size, imageBytes, `GameCube file ${path}`);
    if (size && offset < fstOffset + fstSize && fstOffset < offset + size) {
      fail(`GameCube file ${path} overlaps the FST table.`);
    }
    entries.push(sourceBytes
      ? { path, name, size, data: sourceBytes.subarray(offset, offset + size) }
      : { path, name, size, sourceOffset: offset });
  }
  validateFilePaths(entries, "The GameCube FST");
  const gameId = String.fromCharCode(...header.subarray(0, 6));
  let title = "";
  try {
    title = shiftJisDecoder.decode(header.subarray(0x20, 0x60)).replace(/\0+$/, "").trim();
  } catch {
    title = "";
  }
  return {
    format: "GameCube ISO / GCM",
    metadata: {
      format: "GameCube ISO / GCM",
      fileCount: entries.length,
      gameId,
      title,
      fstOffset,
      fstSize,
      imageBytes,
      readOnly: true,
      note: "The filesystem is listed from the disc FST. This reader does not modify the image.",
    },
    entries,
    readOnly: true,
  };
}

function readGameCubeIso(bytes) {
  if (bytes.byteLength < 0x430) fail("The GameCube disc header is truncated.");
  const header = bytes.subarray(0, 0x430);
  const view = viewOf(header);
  const fstOffset = view.getUint32(0x424, false);
  const fstSize = view.getUint32(0x428, false);
  checkedRange(fstOffset, fstSize, bytes.byteLength, "The GameCube FST");
  return parseGameCubeFst(header, bytes.subarray(fstOffset, fstOffset + fstSize), bytes.byteLength, bytes);
}

export async function inspectGameCubeDiscFile(file) {
  if (!file || !Number.isSafeInteger(file.size) || typeof file.slice !== "function") {
    fail("A readable local GameCube disc file is required.");
  }
  if (file.size < 0x430) fail("The GameCube disc header is truncated.");
  const header = new Uint8Array(await file.slice(0, 0x430).arrayBuffer());
  const view = viewOf(header);
  const fstOffset = view.getUint32(0x424, false);
  const fstSize = view.getUint32(0x428, false);
  if (fstOffset < 0x440) fail("The GameCube FST overlaps the disc header.");
  if (fstSize < 12 || fstSize > MAX_TABLE_BYTES) {
    fail(`The GameCube FST size is invalid or exceeds the ${MAX_TABLE_BYTES / 1024 / 1024} MiB table limit.`);
  }
  checkedRange(fstOffset, fstSize, file.size, "The GameCube FST");
  const fstBytes = new Uint8Array(await file.slice(fstOffset, fstOffset + fstSize).arrayBuffer());
  return parseGameCubeFst(header, fstBytes, file.size, null);
}

function readUtf16Name(bytes, offset, tableEnd, byteLength, label) {
  if (byteLength === 0 || byteLength > MAX_PATH_BYTES || byteLength % 2 !== 0 ||
      offset < 0 || offset + byteLength > tableEnd) {
    fail(`${label} has an invalid UTF-16 filename range.`);
  }
  let name;
  try {
    name = utf16Decoder.decode(bytes.subarray(offset, offset + byteLength));
  } catch {
    fail(`${label} has a malformed UTF-16 filename.`);
  }
  return safeComponent(name, label);
}

function readRomFs(bytes, baseOffset = 0, regionSize = bytes.byteLength) {
  const regionEnd = baseOffset + regionSize;
  checkedRange(baseOffset, regionSize, bytes.byteLength, "The RomFS region");
  if (!hasMagic(bytes, baseOffset, "IVFC")) fail("The RomFS header does not contain an IVFC signature.");
  if (regionSize < 0x60) fail("The RomFS IVFC header is truncated.");
  const view = viewOf(bytes);
  if (view.getUint32(baseOffset + 4, true) !== 0x10000) {
    fail("This RomFS IVFC version is unsupported.");
  }
  const masterHashSize = view.getUint32(baseOffset + 8, true);
  const level1BlockLog2 = view.getUint32(baseOffset + 0x1c, true);
  if (level1BlockLog2 < 4 || level1BlockLog2 > 31) {
    fail("The RomFS IVFC level-1 block size is unsupported.");
  }
  const level1Alignment = 2 ** level1BlockLog2;
  const afterMasterHash = baseOffset + 0x5c + masterHashSize;
  const level3Offset = Math.ceil(afterMasterHash / level1Alignment) * level1Alignment;
  if (level3Offset + 0x28 > regionEnd) fail("The RomFS level-3 header is outside the declared region.");
  const level3HeaderLength = view.getUint32(level3Offset, true);
  const directoryMetaOffset = view.getUint32(level3Offset + 0x0c, true);
  const directoryMetaSize = view.getUint32(level3Offset + 0x10, true);
  const fileMetaOffset = view.getUint32(level3Offset + 0x1c, true);
  const fileMetaSize = view.getUint32(level3Offset + 0x20, true);
  const fileDataOffset = view.getUint32(level3Offset + 0x24, true);
  if (level3HeaderLength < 0x28 || level3HeaderLength > 0x1000) {
    fail("The RomFS level-3 header length is invalid.");
  }
  if (directoryMetaSize > MAX_TABLE_BYTES || fileMetaSize > MAX_TABLE_BYTES) {
    fail(`The RomFS metadata tables exceed the ${MAX_TABLE_BYTES / 1024 / 1024} MiB safety limit.`);
  }
  const level3End = regionEnd - level3Offset;
  checkedRange(directoryMetaOffset, directoryMetaSize, level3End, "The RomFS directory metadata table");
  checkedRange(fileMetaOffset, fileMetaSize, level3End, "The RomFS file metadata table");
  if (fileDataOffset > level3End) fail("The RomFS file-data area is outside the declared region.");
  if (directoryMetaOffset < 0x28 || fileMetaOffset < 0x28 ||
      (directoryMetaOffset < fileMetaOffset + fileMetaSize && fileMetaOffset < directoryMetaOffset + directoryMetaSize) ||
      fileDataOffset < Math.max(directoryMetaOffset + directoryMetaSize, fileMetaOffset + fileMetaSize)) {
    fail("The RomFS metadata and file-data areas overlap or precede the level-3 header.");
  }
  if (level3HeaderLength > level3End) fail("The RomFS level-3 header exceeds its declared region.");
  const directoryStart = level3Offset + directoryMetaOffset;
  const directoryEnd = directoryStart + directoryMetaSize;
  const fileMetaStart = level3Offset + fileMetaOffset;
  const fileMetaEnd = fileMetaStart + fileMetaSize;
  const fileDataStart = level3Offset + fileDataOffset;
  const readDirectory = (recordOffset, path, expectedParent) => {
    if (recordOffset === 0xffffffff || recordOffset + 0x18 > directoryMetaSize) {
      fail("A RomFS directory record is outside the directory metadata table.");
    }
    const record = directoryStart + recordOffset;
    const parentOffset = view.getUint32(record, true);
    const firstChild = view.getUint32(record + 8, true);
    const firstFile = view.getUint32(record + 0x0c, true);
    const nameLength = view.getUint32(record + 0x14, true);
    const name = nameLength
      ? readUtf16Name(bytes, record + 0x18, directoryEnd, nameLength, "RomFS directory")
      : "";
    if (expectedParent !== undefined && parentOffset !== expectedParent) {
      fail("A RomFS directory points to a different parent than its directory tree.");
    }
    if (path && !name) fail("A non-root RomFS directory has an empty name.");
    return { offset: recordOffset, firstChild, firstFile, path: path ? `${path}/${name}` : name };
  };
  const root = readDirectory(0, "");
  const pending = [root];
  const visitedDirectories = new Set([0]);
  const visitedFileRecords = new Set();
  const entries = [];
  let fileRecords = 0;
  while (pending.length) {
    const directory = pending.pop();
    let fileOffset = directory.firstFile;
    const visitedFiles = new Set();
    while (fileOffset !== 0xffffffff) {
      if (visitedFiles.has(fileOffset)) fail("The RomFS file sibling chain contains a cycle.");
      visitedFiles.add(fileOffset);
      if (visitedFileRecords.has(fileOffset)) fail("The RomFS file tree contains a duplicate record reference.");
      visitedFileRecords.add(fileOffset);
      if (++fileRecords > MAX_DIRECTORY_ENTRIES || fileOffset + 0x20 > fileMetaSize) {
        fail(`The RomFS file table is invalid or exceeds ${MAX_DIRECTORY_ENTRIES.toLocaleString()} entries.`);
      }
      const record = fileMetaStart + fileOffset;
      if (view.getUint32(record, true) !== directory.offset) {
        fail("A RomFS file record points to a different parent directory.");
      }
      const next = view.getUint32(record + 4, true);
      const dataOffset = view.getBigUint64(record + 8, true);
      const dataSize = view.getBigUint64(record + 0x10, true);
      const nameLength = view.getUint32(record + 0x1c, true);
      if (dataOffset > BigInt(Number.MAX_SAFE_INTEGER) || dataSize > BigInt(Number.MAX_SAFE_INTEGER)) {
        fail("A RomFS file is too large for safe browser addressing.");
      }
      const name = readUtf16Name(bytes, record + 0x20, fileMetaEnd, nameLength, "RomFS file");
      const path = directory.path ? `${directory.path}/${name}` : name;
      const start = fileDataStart + Number(dataOffset);
      const size = Number(dataSize);
      checkedRange(start, size, regionEnd, `RomFS file ${path}`);
      entries.push({ path, name, data: bytes.subarray(start, start + size) });
      fileOffset = next;
    }
    let childOffset = directory.firstChild;
    const siblingChain = new Set();
    while (childOffset !== 0xffffffff) {
      if (siblingChain.has(childOffset)) fail("The RomFS directory sibling chain contains a cycle.");
      siblingChain.add(childOffset);
      if (visitedDirectories.has(childOffset)) fail("The RomFS directory tree contains a cycle or duplicate reference.");
      visitedDirectories.add(childOffset);
      if (visitedDirectories.size > MAX_DIRECTORY_ENTRIES) {
        fail(`The RomFS directory table exceeds ${MAX_DIRECTORY_ENTRIES.toLocaleString()} entries.`);
      }
      const child = readDirectory(childOffset, directory.path, directory.offset);
      pending.push(child);
      childOffset = view.getUint32(directoryStart + childOffset + 4, true);
    }
  }
  validateFilePaths(entries, "The RomFS");
  return {
    entries,
    metadata: {
      fileCount: entries.length,
      directoryCount: visitedDirectories.size,
      level3Offset: level3Offset - baseOffset,
      directoryMetadataBytes: directoryMetaSize,
      fileMetadataBytes: fileMetaSize,
    },
  };
}

function readExeFs(bytes, baseOffset, regionSize) {
  checkedRange(baseOffset, regionSize, bytes.byteLength, "The NCCH ExeFS section");
  if (regionSize < 0x200) fail("The NCCH ExeFS header is truncated.");
  const view = viewOf(bytes);
  const entries = [];
  const ranges = [];
  const names = new Set();
  let usedSlots = 0;
  for (let index = 0; index < 10; index += 1) {
    const record = baseOffset + index * 0x10;
    const nameBytes = bytes.subarray(record, record + 8);
    let nameLength = nameBytes.indexOf(0);
    if (nameLength < 0) nameLength = nameBytes.length;
    const dataOffset = view.getUint32(record + 8, true);
    const dataSize = view.getUint32(record + 0x0c, true);
    if (nameLength === 0) {
      if (dataOffset !== 0 || dataSize !== 0 || nameBytes.some((byte) => byte !== 0)) {
        fail(`The NCCH ExeFS entry ${index} has data but no filename.`);
      }
      continue;
    }
    usedSlots += 1;
    if (nameBytes.subarray(nameLength).some((byte) => byte !== 0)) {
      fail(`The NCCH ExeFS entry ${index} has nonzero bytes after its filename.`);
    }
    const rawName = nameBytes.subarray(0, nameLength);
    if (rawName.some((byte) => byte < 0x20 || byte > 0x7e)) {
      fail(`The NCCH ExeFS entry ${index} has an unsupported filename encoding.`);
    }
    const name = safeComponent(String.fromCharCode(...rawName), `NCCH ExeFS entry ${index}`);
    if (names.has(name)) fail(`The NCCH ExeFS contains a duplicate filename: ${name}.`);
    names.add(name);
    const dataRange = checkedRange(dataOffset, dataSize, regionSize - 0x200, `NCCH ExeFS file ${name}`);
    if (dataSize) {
      const range = { start: dataRange.start, end: dataRange.end, name };
      if (ranges.some((existing) => range.start < existing.end && existing.start < range.end)) {
        fail(`NCCH ExeFS file ${name} overlaps another file.`);
      }
      ranges.push(range);
    }
    const start = baseOffset + 0x200 + dataOffset;
    entries.push({ path: name, name, data: bytes.subarray(start, start + dataSize) });
  }
  validateFilePaths(entries, "The NCCH ExeFS");
  return {
    entries,
    metadata: {
      fileCount: entries.length,
      headerBytes: 0x200,
      sectionBytes: regionSize,
      usedFileSlots: usedSlots,
    },
  };
}

function readNcch(bytes, baseOffset, availableSize) {
  checkedRange(baseOffset, availableSize, bytes.byteLength, "The NCCH partition");
  if (!hasMagic(bytes, baseOffset + 0x100, "NCCH")) fail("The partition does not contain an NCCH header.");
  if (availableSize < 0x200) fail("The NCCH header is truncated.");
  const view = viewOf(bytes);
  const contentUnits = view.getUint32(baseOffset + 0x104, true);
  const declaredSize = contentUnits * MEDIA_UNIT_BYTES;
  if (!contentUnits || !Number.isSafeInteger(declaredSize) || declaredSize < 0x200 || declaredSize > availableSize) {
    fail("The NCCH declared content size is invalid or exceeds its containing partition.");
  }
  const flags = bytes[baseOffset + 0x18f];
  const noCrypto = Boolean(flags & 0x04);
  const exefsOffsetUnits = view.getUint32(baseOffset + 0x1a0, true);
  const exefsSizeUnits = view.getUint32(baseOffset + 0x1a4, true);
  const romfsOffsetUnits = view.getUint32(baseOffset + 0x1b0, true);
  const romfsSizeUnits = view.getUint32(baseOffset + 0x1b4, true);
  if ((exefsOffsetUnits === 0) !== (exefsSizeUnits === 0)) {
    fail("The NCCH ExeFS offset and size must either both be zero or both be present.");
  }
  if ((romfsOffsetUnits === 0) !== (romfsSizeUnits === 0)) {
    fail("The NCCH RomFS offset and size must either both be zero or both be present.");
  }
  const sections = [];
  for (const [name, offsetUnits, sizeUnits] of [
    ["ExeFS", exefsOffsetUnits, exefsSizeUnits],
    ["RomFS", romfsOffsetUnits, romfsSizeUnits],
  ]) {
    if (!sizeUnits) continue;
    const offset = offsetUnits * MEDIA_UNIT_BYTES;
    const size = sizeUnits * MEDIA_UNIT_BYTES;
    checkedRange(offset, size, declaredSize, `The NCCH ${name} section`);
    if (offset < 0x200) fail(`The NCCH ${name} section overlaps the header.`);
    sections.push({ name, offset, size });
  }
  const orderedSections = [...sections].sort((a, b) => a.offset - b.offset);
  for (let index = 1; index < orderedSections.length; index += 1) {
    if (orderedSections[index].offset < orderedSections[index - 1].offset + orderedSections[index - 1].size) {
      fail(`The NCCH ${orderedSections[index - 1].name} and ${orderedSections[index].name} sections overlap.`);
    }
  }
  const metadata = {
    contentBytes: declaredSize,
    partitionId: view.getBigUint64(baseOffset + 0x108, true).toString(16).padStart(16, "0"),
    programId: view.getBigUint64(baseOffset + 0x118, true).toString(16).padStart(16, "0"),
    encryption: noCrypto ? "none (NCCH no-crypto flag)" : "encrypted",
    exefsOffset: exefsOffsetUnits * MEDIA_UNIT_BYTES,
    exefsSize: exefsSizeUnits * MEDIA_UNIT_BYTES,
    romfsOffset: romfsOffsetUnits * MEDIA_UNIT_BYTES,
    romfsSize: romfsSizeUnits * MEDIA_UNIT_BYTES,
    readOnly: true,
  };
  if (!noCrypto) {
    fail("This NCCH is encrypted. Provide a legally obtained, user-authorized key through a future key-enabled reader; this reader does not decrypt data.");
  }
  if (!exefsSizeUnits && !romfsSizeUnits) {
    return { metadata: { ...metadata, filesystemAvailable: false }, entries: [] };
  }
  const exefs = exefsSizeUnits
    ? readExeFs(bytes, baseOffset + exefsOffsetUnits * MEDIA_UNIT_BYTES, exefsSizeUnits * MEDIA_UNIT_BYTES)
    : null;
  const romfs = romfsSizeUnits
    ? readRomFs(bytes, baseOffset + romfsOffsetUnits * MEDIA_UNIT_BYTES, romfsSizeUnits * MEDIA_UNIT_BYTES)
    : null;
  const entries = [...(exefs?.entries || []), ...(romfs?.entries || [])];
  validateFilePaths(entries, "The NCCH");
  return {
    metadata: {
      ...metadata,
      filesystemAvailable: true,
      ...(exefs ? { exefs: exefs.metadata } : {}),
      ...(romfs ? { romfs: romfs.metadata } : {}),
    },
    entries,
  };
}

function readNcsd(bytes) {
  if (bytes.byteLength < 0x160 || !hasMagic(bytes, 0x100, "NCSD")) {
    fail("The NCSD header is truncated or has an invalid signature.");
  }
  const view = viewOf(bytes);
  const contentUnits = view.getUint32(0x104, true);
  const imageSize = contentUnits * MEDIA_UNIT_BYTES;
  if (!contentUnits || !Number.isSafeInteger(imageSize) || imageSize < 0x160 || imageSize > bytes.byteLength) {
    fail("The NCSD declared image size is invalid or exceeds the supplied image.");
  }
  const partitions = [];
  for (let index = 0; index < 8; index += 1) {
    const record = 0x120 + index * 8;
    const offsetUnits = view.getUint32(record, true);
    const sizeUnits = view.getUint32(record + 4, true);
    if ((offsetUnits === 0) !== (sizeUnits === 0)) fail(`NCSD partition ${index} has an incomplete range.`);
    if (!sizeUnits) continue;
    const offset = offsetUnits * MEDIA_UNIT_BYTES;
    const size = sizeUnits * MEDIA_UNIT_BYTES;
    checkedRange(offset, size, imageSize, `NCSD partition ${index}`);
    if (offset < 0x160) fail(`NCSD partition ${index} overlaps the NCSD header.`);
    partitions.push({ index, offset, size });
  }
  const sorted = [...partitions].sort((a, b) => a.offset - b.offset);
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index].offset < sorted[index - 1].offset + sorted[index - 1].size) {
      fail(`NCSD partitions ${sorted[index - 1].index} and ${sorted[index].index} overlap.`);
    }
  }
  const gameData = partitions.find((partition) => partition.index === 0);
  if (!gameData) fail("This NCSD has no primary game-data partition at index zero.");
  let nested = { metadata: { filesystemAvailable: false }, entries: [] };
  if (gameData) nested = readNcch(bytes, gameData.offset, gameData.size);
  return {
    format: "Nintendo 3DS NCSD",
    metadata: {
      format: "Nintendo 3DS NCSD",
      imageBytes: imageSize,
      partitions,
      primaryContent: nested.metadata,
      fileCount: nested.entries.length,
      readOnly: true,
      note: "The first NCCH game-data partition is read when it is unencrypted. Other NCSD partitions are listed but not opened.",
    },
    entries: nested.entries,
    readOnly: true,
  };
}

export function inspectDiscRom(input, fileName = "resource.bin") {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const extension = String(fileName).slice(String(fileName).lastIndexOf(".")).toLowerCase();
  if (hasMagic(bytes, 0x100, "NCSD") || extension === ".3ds" || extension === ".cci") return readNcsd(bytes);
  if (hasMagic(bytes, 0x100, "NCCH") || extension === ".ncch" || extension === ".cxi" || extension === ".cfa") {
    const result = readNcch(bytes, 0, bytes.byteLength);
    return {
      format: "Nintendo 3DS NCCH",
      metadata: {
        format: "Nintendo 3DS NCCH",
        ...result.metadata,
        fileCount: result.entries.length,
        note: "Only unencrypted NCCH ExeFS and RomFS files are listed. This reader is read-only.",
      },
      entries: result.entries,
      readOnly: true,
    };
  }
  if (hasMagic(bytes, 0, "IVFC") || extension === ".romfs") {
    const result = readRomFs(bytes);
    return {
      format: "Nintendo 3DS RomFS",
      metadata: {
        format: "Nintendo 3DS RomFS",
        ...result.metadata,
        readOnly: true,
        note: "This standalone RomFS is listed without decryption or modification.",
      },
      entries: result.entries,
      readOnly: true,
    };
  }
  if (extension === ".iso" || extension === ".gcm") return readGameCubeIso(bytes);
  return null;
}
