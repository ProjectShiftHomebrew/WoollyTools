const ascii = new TextDecoder("ascii");
const utf8 = new TextDecoder("utf-8");
const PANE_SIGNATURES = new Set(["pan1", "bnd1", "pic1", "txt1", "wnd1", "prt1"]);
const MAX_SECTIONS = 4096;
const MAX_RECORDS = 100_000;
const MAX_ANIMATION_TAGS = 50_000;
const MAX_ANIMATION_TRACKS = 50_000;
const MAX_ANIMATION_KEYFRAMES = 250_000;

function range(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error(`The layout is truncated at ${label}.`);
  }
}

function readString(bytes, offset, length) {
  range(bytes, offset, length, "a fixed-size string");
  const stop = bytes.subarray(offset, offset + length).indexOf(0);
  return utf8.decode(bytes.subarray(offset, offset + (stop < 0 ? length : stop)));
}

function readZ(bytes, offset, end, label) {
  range(bytes, offset, 1, label);
  if (end > bytes.length || offset >= end) throw new Error(`The layout ${label} offset is invalid.`);
  let stop = offset;
  while (stop < end && bytes[stop] !== 0) stop += 1;
  if (stop === end) throw new Error(`The layout ${label} is missing its terminator.`);
  return utf8.decode(bytes.subarray(offset, stop));
}

function readUtf16Z(bytes, offset, end, littleEndian) {
  range(bytes, offset, 2, "text");
  if (end > bytes.length || offset >= end || (end - offset) % 2 !== 0) {
    throw new Error("The layout text offset or length is invalid.");
  }
  let stop = offset;
  while (stop + 1 < end && (bytes[stop] !== 0 || bytes[stop + 1] !== 0)) stop += 2;
  if (stop + 1 >= end) throw new Error("The layout text is missing its UTF-16 terminator.");
  return new TextDecoder(littleEndian ? "utf-16le" : "utf-16be")
    .decode(bytes.subarray(offset, stop));
}

function decodeLayout(bytes, kind) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = ascii.decode(bytes.subarray(0, 4));
  const littleMagic = kind === "BCLYT" ? "CLYT" : kind === "BCLAN" ? "CLAN" :
    kind === "BRLYT" ? ["RLYT", "TYLR"] : ["RLAN", "NALR"];
  const accepted = Array.isArray(littleMagic) ? littleMagic : [littleMagic];
  if (!accepted.includes(signature)) throw new Error(`This is not a ${kind} file.`);
  range(bytes, 0, 20, "the header");
  const bom = view.getUint16(4, false);
  if (bom !== 0xfeff && bom !== 0xfffe) throw new Error(`The ${kind} byte-order marker is invalid.`);
  const littleEndian = bom === 0xfffe;
  const reverseSectionSignatures = signature === "TYLR" || signature === "NALR";
  const u16 = (at) => view.getUint16(at, littleEndian);
  const u32 = (at) => view.getUint32(at, littleEndian);
  let headerSize;
  let version;
  let declaredSize;
  let sectionCount;
  if (kind === "BCLYT" || kind === "BCLAN") {
    headerSize = u16(6);
    version = u32(8);
    declaredSize = u32(12);
    sectionCount = u16(16);
  } else {
    version = u16(6);
    declaredSize = u32(8);
    headerSize = u16(12);
    sectionCount = u16(14);
  }
  const fileSize = declaredSize || bytes.length;
  if (headerSize < 20 || headerSize > fileSize || fileSize > bytes.length ||
      !sectionCount || sectionCount > MAX_SECTIONS) {
    throw new Error(`The ${kind} header declares invalid bounds or section counts.`);
  }
  const sections = [];
  let cursor = headerSize;
  for (let i = 0; i < sectionCount; i += 1) {
    range(bytes, cursor, 8, `section ${i + 1}'s header`);
    const rawName = ascii.decode(bytes.subarray(cursor, cursor + 4));
    const name = reverseSectionSignatures ? [...rawName].reverse().join("") : rawName;
    const size = view.getUint32(cursor + 4, littleEndian);
    if (!/^[\x20-\x7e]{4}$/.test(name) || size < 8 || cursor + size > fileSize) {
      throw new Error(`The ${kind} section ${i + 1} has an invalid signature or size.`);
    }
    sections.push({ signature: name, offset: cursor, size, data: bytes.slice(cursor, cursor + size), index: i });
    cursor += size;
  }
  return {
    bytes, kind, signature, littleEndian, headerSize, version, declaredSize: fileSize,
    sectionCount, sections, trailing: bytes.slice(cursor, fileSize),
    outsideDeclared: bytes.slice(fileSize),
  };
}

function readPane(section, kind, littleEndian) {
  const bytes = section.data;
  if (section.size < 84) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ctr = kind === "BCLYT";
  const nameLength = ctr ? 24 : 16;
  const name = readString(bytes, 12, nameLength);
  const floats = (at, count) => Array.from({ length: count }, (_, i) => view.getFloat32(at + i * 4, littleEndian));
  const pane = {
    sectionIndex: section.index,
    sectionOffset: section.offset,
    type: section.signature,
    visible: Boolean(bytes[8] & 1),
    influenceAlpha: Boolean(bytes[8] & 2),
    origin: bytes[9],
    alpha: bytes[10],
    flags: bytes[11],
    name,
    ...(ctr ? {} : { userDataInfo: readString(bytes, 28, 8) }),
    translation: floats(36, 3),
    rotation: floats(48, 3),
    scale: floats(60, 2),
    width: floats(68, 1)[0],
    height: floats(72, 1)[0],
    parentSectionIndex: null,
    childSectionIndices: [],
    depth: 0,
  };
  if (section.signature === "txt1" && section.size >= 124) {
    const textOffset = view.getUint32(96, littleEndian);
    pane.textOffset = textOffset;
    pane.textLengthBytes = view.getUint16(84, littleEndian);
    pane.maxTextLengthBytes = view.getUint16(86, littleEndian);
    pane.materialIndex = view.getUint16(88, littleEndian);
    pane.fontIndex = view.getUint16(90, littleEndian);
    pane.textAlignment = bytes[92];
    pane.lineAlignment = bytes[93];
    pane.text = textOffset >= 124 && textOffset < section.size
      ? readUtf16Z(bytes, textOffset, section.size, littleEndian)
      : "";
    pane.fontTopColor = Array.from(bytes.subarray(100, 104));
    pane.fontBottomColor = Array.from(bytes.subarray(104, 108));
    pane.fontSize = floats(108, 2);
    pane.characterSpace = floats(116, 1)[0];
    pane.lineSpace = floats(120, 1)[0];
  }
  return pane;
}

function buildHierarchy(sections, panes) {
  const paneByIndex = new Map(panes.map((pane) => [pane.sectionIndex, pane]));
  const stack = [];
  let lastPaneIndex = null;
  let valid = true;
  for (const section of sections) {
    if (section.signature === "pas1") {
      stack.push({ marker: "pane", parent: lastPaneIndex });
    } else if (section.signature === "pae1") {
      if (stack.at(-1)?.marker !== "pane") { valid = false; break; }
      stack.pop();
    } else if (section.signature === "grs1") {
      stack.push({ marker: "group" });
    } else if (section.signature === "gre1") {
      if (stack.at(-1)?.marker !== "group") { valid = false; break; }
      stack.pop();
    } else {
      const pane = paneByIndex.get(section.index);
      if (!pane) continue;
      const paneParents = stack.filter((entry) => entry.marker === "pane").map((entry) => entry.parent);
      const parent = paneParents.at(-1);
      pane.depth = paneParents.length;
      if (parent !== undefined) {
        pane.parentSectionIndex = parent;
        paneByIndex.get(parent)?.childSectionIndices.push(pane.sectionIndex);
      }
      lastPaneIndex = pane.sectionIndex;
    }
  }
  if (stack.length) valid = false;
  return { status: valid ? "supported" : "unavailable", panes };
}

function readMaterials(section, littleEndian) {
  if (!section) return [];
  const bytes = section.data;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  range(bytes, 8, 4, "material table");
  const count = view.getUint16(8, littleEndian);
  if (count > MAX_RECORDS) throw new Error("The layout declares too many materials.");
  range(bytes, 12, count * 4, "material offset table");
  const materials = [];
  for (let i = 0; i < count; i += 1) {
    const at = view.getUint32(12 + i * 4, littleEndian);
    range(bytes, at, 20, "material name");
    materials.push({ index: i, name: readString(bytes, at, 20) });
  }
  return materials;
}

function parseLayout(input, kind) {
  const parsed = decodeLayout(input instanceof Uint8Array ? input : new Uint8Array(input), kind);
  const panes = parsed.sections
    .filter((section) => PANE_SIGNATURES.has(section.signature))
    .map((section) => readPane(section, kind, parsed.littleEndian))
    .filter(Boolean);
  const hierarchy = buildHierarchy(parsed.sections, panes);
  const materials = readMaterials(parsed.sections.find((section) => section.signature === "mat1"), parsed.littleEndian);
  const texts = panes.filter((pane) => pane.type === "txt1").map((pane) => ({
    sectionIndex: pane.sectionIndex, name: pane.name, text: pane.text,
    textLengthBytes: pane.textLengthBytes, maxTextLengthBytes: pane.maxTextLengthBytes,
    materialIndex: pane.materialIndex, fontIndex: pane.fontIndex,
  }));
  const platform = kind === "BCLYT" ? "Nintendo 3DS" : "Wii";
  return {
    format: kind,
    platform,
    byteOrder: parsed.littleEndian ? "little-endian" : "big-endian",
    version: parsed.version,
    headerSize: parsed.headerSize,
    declaredFileSize: parsed.declaredSize,
    sectionCount: parsed.sectionCount,
    sections: parsed.sections.map(({ signature, offset, size, index }) => ({ signature, offset, size, index })),
    panes,
    paneHierarchyStatus: hierarchy.status,
    materials,
    texts,
    reconstructionOrder: parsed.sections.map(({ index, signature }) => `${index}:${signature}`),
  };
}

function animationHeader(input, kind) {
  const parsed = decodeLayout(input instanceof Uint8Array ? input : new Uint8Array(input), kind);
  const section = parsed.sections.find((candidate) => candidate.signature === "pai1");
  if (!section) {
    return { ...parsed, animation: null };
  }
  const bytes = section.data;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = parsed.littleEndian;
  range(bytes, 8, 12, "animation header");
  const frameSize = view.getUint16(8, le);
  const loop = Boolean(bytes[10]);
  const textureCount = view.getUint16(12, le);
  const entryCount = view.getUint16(14, le);
  const entryTable = view.getUint32(16, le);
  if (textureCount > 4096 || entryCount > 16384) throw new Error("The animation declares too many entries.");
  range(bytes, 20, textureCount * 4, "animation texture offsets");
  const textures = [];
  for (let i = 0; i < textureCount; i += 1) {
    const at = 20 + view.getUint32(20 + i * 4, le);
    textures.push(readZ(bytes, at, bytes.length, "animation texture"));
  }
  range(bytes, entryTable, entryCount * 4, "animation entry offsets");
  const entries = [];
  let totalTags = 0;
  let totalTracks = 0;
  let totalKeyframes = 0;
  for (let i = 0; i < entryCount; i += 1) {
    const entry = view.getUint32(entryTable + i * 4, le);
    range(bytes, entry, 24, "animation entry");
    const paneName = readString(bytes, entry, 20);
    const tagCount = bytes[entry + 20];
    totalTags += tagCount;
    if (totalTags > MAX_ANIMATION_TAGS) {
      throw new Error("The animation exceeds the safe browser preview limit for tags.");
    }
    const target = bytes[entry + 21];
    range(bytes, entry + 24, tagCount * 4, "animation tag offsets");
    const tags = [];
    for (let t = 0; t < tagCount; t += 1) {
      const tagAt = entry + view.getUint32(entry + 24 + t * 4, le) + (target === 2 ? 4 : 0);
      range(bytes, tagAt, 8, "animation tag");
      const signature = ascii.decode(bytes.subarray(tagAt, tagAt + 4));
      const trackCount = bytes[tagAt + 4];
      totalTracks += trackCount;
      if (totalTracks > MAX_ANIMATION_TRACKS) {
        throw new Error("The animation exceeds the safe browser preview limit for tracks.");
      }
      range(bytes, tagAt + 8, trackCount * 4, "animation track offsets");
      const tracks = [];
      for (let k = 0; k < trackCount; k += 1) {
        const trackAt = tagAt + view.getUint32(tagAt + 8 + k * 4, le);
        range(bytes, trackAt, 12, "animation track");
        const curveCode = bytes[trackAt + 2];
        if (curveCode > 2) throw new Error(`The animation uses unsupported curve type ${curveCode}.`);
        const count = view.getUint16(trackAt + 4, le);
        totalKeyframes += count;
        if (totalKeyframes > MAX_ANIMATION_KEYFRAMES) {
          throw new Error("The animation exceeds the safe browser preview limit for keyframes.");
        }
        const dataAt = trackAt + view.getUint32(trackAt + 8, le);
        const stride = curveCode === 2 ? 12 : 8;
        range(bytes, dataAt, count * stride, "animation keyframes");
        const keyframes = Array.from({ length: count }, (_, f) => {
          const at = dataAt + f * stride;
          return {
            frame: view.getFloat32(at, le),
            value: curveCode === 2 ? view.getFloat32(at + 4, le) : view.getInt16(at + 4, le),
            ...(curveCode === 2 ? { slope: view.getFloat32(at + 8, le) } : {}),
          };
        });
        tracks.push({
          index: bytes[trackAt], target: bytes[trackAt + 1],
          curveType: ["constant", "step", "hermite"][curveCode],
          keyframes, keyframeCount: count, sourceOffset: trackAt,
          keyframeOffset: dataAt, stride,
        });
      }
      tags.push({ signature, tracks });
    }
    entries.push({ paneName, target, tags });
  }
  return { ...parsed, animationSection: section, animation: { frameSize, loop, textures, entries } };
}

export function inspectLegacyLayout(input, kind) {
  if (kind === "BCLYT" || kind === "BRLYT") {
    const metadata = parseLayout(input, kind);
    const parsed = decodeLayout(input instanceof Uint8Array ? input : new Uint8Array(input), kind);
    return {
      format: `${kind} layout`,
      metadata,
      entries: parsed.sections.map(({ signature, data, index }) => ({
        name: `sections/${String(index + 1).padStart(3, "0")}_${signature}.bin`, data,
      })),
      json: JSON.stringify(metadata, null, 2),
      capabilities: { view: true, edit: true, save: true },
    };
  }
  if (kind === "BCLAN" || kind === "BRLAN") {
    const parsed = animationHeader(input, kind);
    const metadata = {
      format: kind,
      platform: kind === "BCLAN" ? "Nintendo 3DS" : "Wii",
      byteOrder: parsed.littleEndian ? "little-endian" : "big-endian",
      version: parsed.version,
      headerSize: parsed.headerSize,
      declaredFileSize: parsed.declaredSize,
      sectionCount: parsed.sectionCount,
      sections: parsed.sections.map(({ signature, offset, size, index }) => ({ signature, offset, size, index })),
      animation: parsed.animation,
    };
    return {
      format: `${kind} animation`,
      metadata,
      animationInfo: parsed.animation,
      entries: parsed.sections.map(({ signature, data, index }) => ({
        name: `sections/${String(index + 1).padStart(3, "0")}_${signature}.bin`, data,
      })),
      json: JSON.stringify(metadata, null, 2),
      capabilities: { view: true, edit: true, save: true },
    };
  }
  if (kind === "BLO") return inspectBlo(input);
  throw new Error(`Unsupported legacy layout type ${kind}.`);
}

function inspectBlo(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  range(bytes, 0, 16, "BLO header");
  if (ascii.decode(bytes.subarray(0, 4)) !== "SCRN") throw new Error("This is not a GameCube BLO file.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = ascii.decode(bytes.subarray(4, 8));
  if (!["blo0", "blo1", "blo2"].includes(version)) throw new Error("The GameCube BLO version is unsupported.");
  const fileSize = view.getUint32(8, false);
  const count = view.getUint32(12, false);
  if (fileSize < 16 || fileSize > bytes.length || count > MAX_SECTIONS) {
    throw new Error("The GameCube BLO header declares invalid bounds or section counts.");
  }
  const sections = [];
  let cursor = 16;
  for (let i = 0; i < count; i += 1) {
    range(bytes, cursor, 8, `BLO section ${i + 1}`);
    const signature = ascii.decode(bytes.subarray(cursor, cursor + 4));
    const size = view.getUint32(cursor + 4, false);
    if (size < 8 || cursor + size > fileSize) throw new Error(`The BLO ${signature} section has an invalid size.`);
    sections.push({ signature, offset: cursor, size, index: i, data: bytes.slice(cursor, cursor + size) });
    cursor += size;
  }
  const panes = [];
  const stack = [];
  let hierarchyValid = true;
  for (const section of sections) {
    const data = section.data;
    const sv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (section.signature === "BGN1") { stack.push(panes.at(-1)?.sectionIndex ?? null); continue; }
    if (section.signature === "END1") { if (!stack.length) hierarchyValid = false; else stack.pop(); continue; }
    if (section.signature === "PAN1" && section.size >= 16) {
      const nameLength = Math.min(data[8], 255);
      range(data, 12, nameLength, "BLO pane name");
      const pane = {
        sectionIndex: section.index, type: "PAN1", name: readString(data, 12, 4),
        visible: Boolean(data[9]), left: sv.getUint16(16, false), top: sv.getUint16(18, false),
        width: sv.getUint16(20, false), height: sv.getInt16(22, false),
        parentSectionIndex: stack.at(-1) ?? null, depth: stack.length, childSectionIndices: [],
      };
      if (pane.parentSectionIndex !== null) panes.find((candidate) => candidate.sectionIndex === pane.parentSectionIndex)
        ?.childSectionIndices.push(pane.sectionIndex);
      panes.push(pane);
    } else if (section.signature === "PAN2" && section.size >= 48) {
      const pane = {
        sectionIndex: section.index, type: "PAN2", name: readString(data, 20, 12),
        width: sv.getFloat32(32, false), height: sv.getFloat32(36, false),
        left: sv.getFloat32(40, false), top: sv.getFloat32(44, false),
        parentSectionIndex: stack.at(-1) ?? null, depth: stack.length, childSectionIndices: [],
      };
      if (pane.parentSectionIndex !== null) panes.find((candidate) => candidate.sectionIndex === pane.parentSectionIndex)
        ?.childSectionIndices.push(pane.sectionIndex);
      panes.push(pane);
    }
  }
  if (stack.length) hierarchyValid = false;
  const metadata = {
    format: "BLO",
    platform: "GameCube",
    version,
    byteOrder: "big-endian",
    declaredFileSize: fileSize,
    sectionCount: count,
    sections: sections.map(({ signature, offset, size, index }) => ({ signature, offset, size, index })),
    panes,
    paneHierarchyStatus: hierarchyValid ? "supported" : "unavailable",
    materials: [],
    texts: [],
    limitation: "Switch Toolbox opens BLO in the shared layout editor, but its BLO Save method is empty; this browser port is preview-only.",
  };
  return {
    format: "BLO layout",
    metadata,
    entries: sections.map(({ signature, data, index }) => ({ name: `sections/${String(index + 1).padStart(3, "0")}_${signature}.bin`, data })),
    json: JSON.stringify(metadata, null, 2),
    capabilities: { view: true, edit: false, save: false },
  };
}

function validatePaneEdits(source, edited) {
  if (!Array.isArray(edited) || edited.length !== source.panes.length ||
      edited.some((pane, i) => pane.sectionIndex !== source.panes[i].sectionIndex ||
        pane.type !== source.panes[i].type || pane.name !== source.panes[i].name ||
        pane.origin !== source.panes[i].origin || pane.flags !== source.panes[i].flags ||
        pane.userDataInfo !== source.panes[i].userDataInfo ||
        pane.text !== source.panes[i].text || pane.textOffset !== source.panes[i].textOffset ||
        pane.textLengthBytes !== source.panes[i].textLengthBytes ||
        pane.maxTextLengthBytes !== source.panes[i].maxTextLengthBytes ||
        pane.materialIndex !== source.panes[i].materialIndex || pane.fontIndex !== source.panes[i].fontIndex ||
        pane.textAlignment !== source.panes[i].textAlignment || pane.lineAlignment !== source.panes[i].lineAlignment ||
        JSON.stringify(pane.fontTopColor) !== JSON.stringify(source.panes[i].fontTopColor) ||
        JSON.stringify(pane.fontBottomColor) !== JSON.stringify(source.panes[i].fontBottomColor) ||
        JSON.stringify(pane.fontSize) !== JSON.stringify(source.panes[i].fontSize) ||
        pane.characterSpace !== source.panes[i].characterSpace || pane.lineSpace !== source.panes[i].lineSpace)) {
    throw new Error("Pane identity, order, and count must remain unchanged.");
  }
}

export function rebuildLegacyLayout(input, editedPanes) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const kind = ascii.decode(bytes.subarray(0, 4)) === "CLYT" ? "BCLYT" : "BRLYT";
  const parsed = decodeLayout(bytes, kind);
  const source = parseLayout(bytes, kind);
  validatePaneEdits(source, editedPanes);
  const output = bytes.slice();
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  for (let i = 0; i < source.panes.length; i += 1) {
    const before = source.panes[i];
    const after = editedPanes[i];
    const at = before.sectionOffset;
    if (typeof after.visible !== "boolean" || typeof after.influenceAlpha !== "boolean" ||
        !Number.isInteger(after.alpha) || after.alpha < 0 || after.alpha > 255) {
      throw new Error(`Pane ${before.name} has invalid visibility or alpha values.`);
    }
    const flags = output[at + 8];
    output[at + 8] = (flags & 0xfc) | Number(after.visible) | (Number(after.influenceAlpha) << 1);
    output[at + 10] = after.alpha;
    for (const field of ["translation", "rotation", "scale"]) {
      const count = field === "scale" ? 2 : 3;
      if (!Array.isArray(after[field]) || after[field].length !== count ||
          after[field].some((value) => typeof value !== "number" || !Number.isFinite(Math.fround(value)))) {
        throw new Error(`Pane ${before.name} ${field} must contain ${count} finite 32-bit floats.`);
      }
      const offset = field === "translation" ? 36 : field === "rotation" ? 48 : 60;
      after[field].forEach((value, axis) => view.setFloat32(at + offset + axis * 4, value, parsed.littleEndian));
    }
    for (const field of ["width", "height"]) {
      if (typeof after[field] !== "number" || !Number.isFinite(Math.fround(after[field]))) {
        throw new Error(`Pane ${before.name} ${field} must be a finite 32-bit float.`);
      }
      view.setFloat32(at + (field === "width" ? 68 : 72), after[field], parsed.littleEndian);
    }
  }
  const reopened = parseLayout(output, kind);
  if (reopened.panes.length !== source.panes.length) throw new Error("The rebuilt layout did not reopen with the original pane count.");
  return output;
}

export function rebuildLegacyAnimation(input, editedAnimation) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const kind = ascii.decode(bytes.subarray(0, 4)) === "CLAN" ? "BCLAN" : "BRLAN";
  const parsed = animationHeader(bytes, kind);
  const source = parsed.animation;
  const edited = editedAnimation?.animation || editedAnimation;
  if (!source || !edited || !Array.isArray(edited.entries) ||
      edited.entries.length !== source.entries.length ||
      !Number.isInteger(edited.frameSize) || edited.frameSize < 0 || edited.frameSize > 65535 ||
      typeof edited.loop !== "boolean" || JSON.stringify(edited.textures) !== JSON.stringify(source.textures)) {
    throw new Error("Animation identity, texture list, frame size, or loop value is invalid.");
  }
  const output = bytes.slice();
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  const section = parsed.animationSection;
  view.setUint16(section.offset + 8, edited.frameSize, parsed.littleEndian);
  output[section.offset + 10] = Number(edited.loop);
  for (let i = 0; i < source.entries.length; i += 1) {
    const beforeEntry = source.entries[i];
    const afterEntry = edited.entries[i];
    if (afterEntry.paneName !== beforeEntry.paneName || afterEntry.target !== beforeEntry.target ||
        afterEntry.tags?.length !== beforeEntry.tags.length) throw new Error("Animation pane, target, and tag structure cannot change.");
    for (let t = 0; t < beforeEntry.tags.length; t += 1) {
      const beforeTag = beforeEntry.tags[t];
      const afterTag = afterEntry.tags[t];
      if (afterTag.signature !== beforeTag.signature || afterTag.tracks?.length !== beforeTag.tracks.length) {
        throw new Error("Animation tag and track structure cannot change.");
      }
      for (let k = 0; k < beforeTag.tracks.length; k += 1) {
        const before = beforeTag.tracks[k];
        const after = afterTag.tracks[k];
        if (after.index !== before.index || after.target !== before.target || after.curveType !== before.curveType ||
            after.keyframes?.length !== before.keyframeCount) {
          throw new Error("Animation track identity and keyframe counts cannot change.");
        }
        for (let f = 0; f < before.keyframeCount; f += 1) {
          const frame = after.keyframes[f];
          if (!Number.isFinite(frame.frame) || !Number.isFinite(Math.fround(frame.frame))) {
            throw new Error("Animation frame values must be finite 32-bit floats.");
          }
          const at = section.offset + before.keyframeOffset + f * before.stride;
          view.setFloat32(at, frame.frame, parsed.littleEndian);
          if (before.curveType === "hermite") {
            if (![frame.value, frame.slope].every((value) => Number.isFinite(value) && Number.isFinite(Math.fround(value)))) {
              throw new Error("Hermite animation values and slopes must be finite 32-bit floats.");
            }
            view.setFloat32(at + 4, frame.value, parsed.littleEndian);
            view.setFloat32(at + 8, frame.slope, parsed.littleEndian);
          } else {
            if (!Number.isInteger(frame.value) || frame.value < -32768 || frame.value > 32767) {
              throw new Error("Constant and step animation values must fit signed 16-bit integers.");
            }
            view.setInt16(at + 4, frame.value, parsed.littleEndian);
          }
        }
      }
    }
  }
  const reopened = animationHeader(output, kind).animation;
  if (reopened?.entries.length !== source.entries.length) throw new Error("The rebuilt animation did not reopen.");
  return output;
}
