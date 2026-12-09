const decoder = new TextDecoder("ascii");
const MAX_SECTIONS = 4096;

function requireRange(bytes, offset, length, label) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > bytes.length
  ) {
    throw new Error(`The Cafe file is truncated at ${label}.`);
  }
}

function requireSectionRange(view, offset, length, label) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > view.byteLength
  ) {
    throw new Error(`The Cafe ${label} data is truncated.`);
  }
}

function readTerminatedString(bytes, offset, end, label) {
  if (offset < 0 || offset >= end || end > bytes.length) {
    throw new Error(`The Cafe ${label} string offset is invalid.`);
  }
  let stop = offset;
  while (stop < end && bytes[stop] !== 0) stop += 1;
  return new TextDecoder("utf-8").decode(bytes.subarray(offset, stop));
}

function terminatedStringByteLength(bytes, offset, end, label) {
  if (offset < 0 || offset >= end || end > bytes.length) {
    throw new Error(`The Cafe ${label} string offset is invalid.`);
  }
  for (let stop = offset; stop < end; stop += 1) {
    if (bytes[stop] === 0) return stop - offset;
  }
  throw new Error(`The Cafe ${label} string is missing its terminator.`);
}

function readUtf16TerminatedString(bytes, offset, label, littleEndian) {
  if (offset < 0 || offset + 1 >= bytes.length) {
    throw new Error(`The Cafe ${label} string offset is invalid.`);
  }
  let end = offset;
  while (end + 1 < bytes.length && (bytes[end] !== 0 || bytes[end + 1] !== 0)) end += 2;
  return new TextDecoder(littleEndian ? "utf-16le" : "utf-16be").decode(bytes.subarray(offset, end));
}

function utf16TerminatedByteLength(bytes, offset, label) {
  if (offset < 0 || offset + 1 >= bytes.length) {
    throw new Error(`The Cafe ${label} string offset is invalid.`);
  }
  for (let end = offset; end + 1 < bytes.length; end += 2) {
    if (bytes[end] === 0 && bytes[end + 1] === 0) return end - offset;
  }
  throw new Error(`The Cafe ${label} string is missing its UTF-16 terminator.`);
}

function parseBflanSummary(sections, littleEndian, version) {
  const bySignature = new Map(sections.map((section) => [section.signature, section]));
  const pat1 = bySignature.get("pat1");
  const pai1 = bySignature.get("pai1");
  const versionMajor = version >>> 24;
  const summary = {};

  if (pat1) {
    const bytes = pat1.data;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    requireSectionRange(view, 8, 16, "pat1");
    const animationOrder = view.getUint16(8, littleEndian);
    const groupCount = view.getUint16(10, littleEndian);
    const nameOffset = view.getUint32(12, littleEndian);
    const groupNamesOffset = view.getUint32(16, littleEndian);
    let cursor = 20;
    if (versionMajor >= 8) cursor += 4;
    requireSectionRange(view, cursor, 5, "pat1");
    const startFrame = view.getInt16(cursor, littleEndian);
    const endFrame = view.getInt16(cursor + 2, littleEndian);
    const childBinding = Boolean(bytes[cursor + 4]);
    const name = readTerminatedString(bytes, nameOffset, bytes.length, "animation name");
    const groups = [];
    if (groupCount > 4096) throw new Error("The BFLAN declares too many animation groups.");
    requireSectionRange(view, groupNamesOffset, groupCount * 28, "pat1 group-name table");
    for (let index = 0; index < groupCount; index += 1) {
      const start = groupNamesOffset + index * 28;
      groups.push(readTerminatedString(bytes, start, start + 28, "group name"));
    }
    summary.animation = { name, animationOrder, startFrame, endFrame, childBinding, groups };
  }

  if (pai1) {
    const bytes = pai1.data;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    requireSectionRange(view, 8, 12, "pai1");
    const frameSize = view.getUint16(8, littleEndian);
    const loop = Boolean(bytes[10]);
    const textureCount = view.getUint16(12, littleEndian);
    const entryCount = view.getUint16(14, littleEndian);
    const entryTableOffset = view.getUint32(16, littleEndian);
    if (textureCount > 4096 || entryCount > 16384) {
      throw new Error("The BFLAN declares too many texture or animation entries.");
    }
    const textureTableOffset = 20;
    requireSectionRange(view, textureTableOffset, textureCount * 4, "pai1 texture table");
    const textures = [];
    for (let index = 0; index < textureCount; index += 1) {
      const stringOffset = textureTableOffset + view.getUint32(textureTableOffset + index * 4, littleEndian);
      textures.push(readTerminatedString(bytes, stringOffset, bytes.length, "animation texture"));
    }

    const entries = [];
    let exportedKeyframeCount = 0;
    let parsedTrackCount = 0;
    let parsedTagCount = 0;
    let keyframesTruncated = false;
    let tagSummariesTruncated = false;
    const maxExportedKeyframes = 250_000;
    const maxParsedTracks = 50_000;
    const maxParsedTags = 50_000;
    if (entryCount) {
      requireSectionRange(view, entryTableOffset, entryCount * 4, "pai1 entry-offset table");
      for (let index = 0; index < entryCount; index += 1) {
        const entryOffset = view.getUint32(entryTableOffset + index * 4, littleEndian);
        requireSectionRange(view, entryOffset, 32, "pai1 pane entry");
        const paneName = readTerminatedString(bytes, entryOffset, entryOffset + 28, "animation pane");
        const tagCount = bytes[entryOffset + 28];
        const target = bytes[entryOffset + 29];
        requireSectionRange(view, entryOffset + 32, tagCount * 4, "pai1 tag-offset table");
        const tags = [];
        for (let tagIndex = 0; tagIndex < tagCount; tagIndex += 1) {
          if (parsedTagCount >= maxParsedTags) {
            tagSummariesTruncated = true;
            break;
          }
          parsedTagCount += 1;
          const rawTagOffset = view.getUint32(entryOffset + 32 + tagIndex * 4, littleEndian);
          const tagOffset = entryOffset + rawTagOffset + (target === 2 ? 4 : 0);
          requireSectionRange(view, tagOffset, 8, "pai1 animation tag");
          const signature = decoder.decode(bytes.subarray(tagOffset, tagOffset + 4));
          const trackCount = bytes[tagOffset + 4];
          requireSectionRange(view, tagOffset + 8, trackCount * 4, "pai1 track-offset table");
          const tracks = [];
          if (parsedTrackCount + trackCount > maxParsedTracks) {
            keyframesTruncated = true;
            tags.push({ signature, trackCount, tracks, tracksOmittedByLimit: true });
            continue;
          }
          parsedTrackCount += trackCount;
          for (let trackIndex = 0; trackIndex < trackCount; trackIndex += 1) {
            const trackOffset = tagOffset + view.getUint32(tagOffset + 8 + trackIndex * 4, littleEndian);
            requireSectionRange(view, trackOffset, 12, "pai1 animation track");
            const curveType = bytes[trackOffset + 2];
            if (curveType > 2) throw new Error(`Unsupported BFLAN curve type ${curveType}.`);
            const keyframeCount = view.getUint16(trackOffset + 4, littleEndian);
            const keyframeOffset = view.getUint32(trackOffset + 8, littleEndian);
            const keyframeStride = curveType === 2 ? 12 : 8;
            const keyframeStart = trackOffset + keyframeOffset;
            requireSectionRange(view, keyframeStart, keyframeCount * keyframeStride, "pai1 keyframe data");
            const canExportKeyframes = exportedKeyframeCount + keyframeCount <= maxExportedKeyframes;
            const keyframes = [];
            if (canExportKeyframes) {
              for (let keyframeIndex = 0; keyframeIndex < keyframeCount; keyframeIndex += 1) {
                const keyframeAt = keyframeStart + keyframeIndex * keyframeStride;
                keyframes.push({
                  frame: view.getFloat32(keyframeAt, littleEndian),
                  value: curveType === 2
                    ? view.getFloat32(keyframeAt + 4, littleEndian)
                    : view.getInt16(keyframeAt + 4, littleEndian),
                  ...(curveType === 2 ? { slope: view.getFloat32(keyframeAt + 8, littleEndian) } : {}),
                });
              }
              exportedKeyframeCount += keyframeCount;
            } else {
              keyframesTruncated = true;
            }
            tracks.push({
              sectionIndex: pai1.sectionIndex,
              keyframeOffset: keyframeStart,
              index: bytes[trackOffset],
              target: bytes[trackOffset + 1],
              curveType: ["constant", "step", "hermite"][curveType],
              keyframeCount,
              keyframes,
              ...(canExportKeyframes ? {} : { keyframesOmittedByLimit: true }),
            });
          }
          tags.push({ signature, trackCount, tracks });
        }
        entries.push({ paneName, target, tags });
      }
    }
    summary.animationInfo = {
      frameSize,
      loop,
      textures,
      entries,
      ...(keyframesTruncated
        ? {
            keyframesTruncated: true,
            keyframeExportLimit: maxExportedKeyframes,
            trackExportLimit: maxParsedTracks,
          }
        : {}),
      ...(tagSummariesTruncated ? { tagSummariesTruncated: true, tagSummaryLimit: maxParsedTags } : {}),
    };
  }
  return summary;
}

function parseBflytPaneSummary(sections, littleEndian) {
  const paneTypes = new Set(["pan1", "bnd1", "pic1", "txt1", "wnd1", "prt1"]);
  const panes = [];
  const skippedPaneSections = [];
  for (const section of sections) {
    if (!paneTypes.has(section.signature)) continue;
    if (section.size < 84) {
      skippedPaneSections.push(section.signature);
      continue;
    }
    const bytes = section.data;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const localOrigin = bytes[9] & 0x0f;
    const parentOrigin = bytes[9] >>> 4;
    const floats = (offset, count) =>
      Array.from({ length: count }, (_, index) => {
        const value = view.getFloat32(offset + index * 4, littleEndian);
        return Number.isFinite(value) ? value : null;
      });
    panes.push({
      sectionIndex: section.sectionIndex,
      type: section.signature,
      visible: Boolean(bytes[8] & 1),
      influenceAlpha: Boolean(bytes[8] & 2),
      originCode: bytes[9],
      originX: localOrigin % 4,
      originY: Math.floor(localOrigin / 4),
      parentOriginX: parentOrigin % 4,
      parentOriginY: Math.floor(parentOrigin / 4),
      alpha: bytes[10],
      paneFlags: bytes[11],
      name: readTerminatedString(bytes, 12, 36, "pane name"),
      userDataInfo: readTerminatedString(bytes, 36, 44, "pane user-data name"),
      translation: floats(44, 3),
      rotation: floats(56, 3),
      scale: floats(68, 2),
      width: floats(76, 1)[0],
      height: floats(80, 1)[0],
    });
    if (section.signature === "txt1" && section.size >= 164) {
      requireSectionRange(view, 84, 80, "txt1 text-pane data");
      const textOffset = view.getUint32(100, littleEndian);
      const textBoxNameOffset = view.getUint32(128, littleEndian);
      const text = textOffset
        ? readUtf16TerminatedString(bytes, textOffset, "pane text", littleEndian)
        : "";
      const textByteLength = textOffset
        ? utf16TerminatedByteLength(bytes, textOffset, "pane text")
        : 0;
      const textBoxName = textBoxNameOffset
        ? readTerminatedString(bytes, textBoxNameOffset, bytes.length, "text-box name")
        : "";
      const textBoxNameByteLength = textBoxNameOffset
        ? terminatedStringByteLength(bytes, textBoxNameOffset, bytes.length, "text-box name")
        : 0;
      panes[panes.length - 1].text = text;
      panes[panes.length - 1].textOffset = textOffset;
      panes[panes.length - 1].textByteLength = textByteLength;
      panes[panes.length - 1].textBoxName = textBoxName;
      panes[panes.length - 1].textBoxNameOffset = textBoxNameOffset;
      panes[panes.length - 1].textBoxNameByteLength = textBoxNameByteLength;
      panes[panes.length - 1].textLengthBytes = view.getUint16(84, littleEndian);
      panes[panes.length - 1].maxTextLengthBytes = view.getUint16(86, littleEndian);
      panes[panes.length - 1].textAlignment = bytes[92];
      panes[panes.length - 1].lineAlignment = bytes[93];
      panes[panes.length - 1].italicTilt = floats(96, 1)[0];
      panes[panes.length - 1].fontTopColor = Array.from(bytes.subarray(104, 108));
      panes[panes.length - 1].fontBottomColor = Array.from(bytes.subarray(108, 112));
      panes[panes.length - 1].fontSize = floats(112, 2);
      panes[panes.length - 1].characterSpace = floats(120, 1)[0];
      panes[panes.length - 1].lineSpace = floats(124, 1)[0];
      panes[panes.length - 1].shadowXY = floats(132, 2);
      panes[panes.length - 1].shadowXYSize = floats(140, 2);
      panes[panes.length - 1].shadowForeColor = Array.from(bytes.subarray(148, 152));
      panes[panes.length - 1].shadowBackColor = Array.from(bytes.subarray(152, 156));
      panes[panes.length - 1].shadowItalic = floats(156, 1)[0];
    }
  }
  return { panes, paneSectionsSkipped: skippedPaneSections.length };
}

export function updateBflytPaneInspector(paneData, sectionIndex, edits) {
  const panes = Array.isArray(paneData) ? paneData : paneData?.panes;
  if (!Array.isArray(panes) || !Number.isInteger(sectionIndex) ||
      !edits || typeof edits !== "object" || Array.isArray(edits)) {
    throw new Error("Select a decoded BFLYT pane before applying inspector values.");
  }
  const pane = panes.find((entry) => entry?.sectionIndex === sectionIndex);
  if (!pane) throw new Error("The selected BFLYT pane is no longer available.");
  const allowedFields = new Set([
    "visible", "influenceAlpha", "alpha", "translation", "rotation", "scale", "width", "height",
    "text", "textBoxName", "textAlignment", "lineAlignment", "fontSize", "characterSpace", "lineSpace",
    "italicTilt", "shadowXY", "shadowXYSize", "shadowForeColor", "shadowBackColor", "shadowItalic",
    "fontTopColor", "fontBottomColor",
  ]);
  if (Object.keys(edits).some((key) => !allowedFields.has(key))) {
    throw new Error("The BFLYT pane inspector received an unsupported field.");
  }
  const textFields = [
    "text", "textBoxName", "textAlignment", "lineAlignment", "fontSize", "characterSpace", "lineSpace",
    "italicTilt", "shadowXY", "shadowXYSize", "shadowForeColor", "shadowBackColor", "shadowItalic",
    "fontTopColor", "fontBottomColor",
  ];
  if (Object.keys(edits).some((key) => textFields.includes(key)) && pane.type !== "txt1") {
    throw new Error("Text styling controls are only available on txt1 panes.");
  }
  for (const key of ["visible", "influenceAlpha"]) {
    if (Object.hasOwn(edits, key) && typeof edits[key] !== "boolean") {
      throw new Error(`BFLYT pane ${key} must be true or false.`);
    }
  }
  if (Object.hasOwn(edits, "alpha") &&
      (!Number.isInteger(edits.alpha) || edits.alpha < 0 || edits.alpha > 0xff)) {
    throw new Error("BFLYT pane alpha must be an unsigned byte.");
  }
  for (const [key, length] of [["translation", 3], ["rotation", 3], ["scale", 2]]) {
    if (!Object.hasOwn(edits, key)) continue;
    const values = edits[key];
    if (!Array.isArray(values) || values.length !== length ||
        values.some((value) => typeof value !== "number" || !Number.isFinite(Math.fround(value)))) {
      throw new Error(`BFLYT pane ${key} must contain ${length} finite 32-bit floats.`);
    }
  }
  for (const key of ["width", "height"]) {
    if (Object.hasOwn(edits, key) && (typeof edits[key] !== "number" || !Number.isFinite(Math.fround(edits[key])))) {
      throw new Error(`BFLYT pane ${key} must be a finite 32-bit float.`);
    }
  }
  if (Object.hasOwn(edits, "text")) {
    if (pane.type !== "txt1" || typeof edits.text !== "string" || edits.text.includes("\0")) {
      throw new Error("BFLYT pane text must be a null-free string on a txt1 pane.");
    }
  }
  if (Object.hasOwn(edits, "textBoxName")) {
    if (pane.type !== "txt1" || typeof edits.textBoxName !== "string" || edits.textBoxName.includes("\0")) {
      throw new Error("BFLYT pane text-box name must be a null-free string on a txt1 pane.");
    }
  }
  if (Object.hasOwn(edits, "textAlignment") &&
      (!Number.isInteger(edits.textAlignment) || edits.textAlignment < 0 || edits.textAlignment > 3)) {
    throw new Error("BFLYT text alignment must be an integer from 0 to 3.");
  }
  if (Object.hasOwn(edits, "lineAlignment") &&
      (!Number.isInteger(edits.lineAlignment) || edits.lineAlignment < 0 || edits.lineAlignment > 2)) {
    throw new Error("BFLYT line alignment must be an integer from 0 to 2.");
  }
  for (const key of ["fontSize", "shadowXY", "shadowXYSize"]) {
    if (Object.hasOwn(edits, key) &&
        (!Array.isArray(edits[key]) || edits[key].length !== 2 ||
         edits[key].some((value) => typeof value !== "number" || !Number.isFinite(Math.fround(value))))) {
      throw new Error(`BFLYT ${key} must contain two finite 32-bit floats.`);
    }
  }
  for (const key of ["characterSpace", "lineSpace", "italicTilt", "shadowItalic"]) {
    if (Object.hasOwn(edits, key) &&
        (typeof edits[key] !== "number" || !Number.isFinite(Math.fround(edits[key])))) {
      throw new Error(`BFLYT ${key} must be a finite 32-bit float.`);
    }
  }
  for (const key of ["fontTopColor", "fontBottomColor", "shadowForeColor", "shadowBackColor"]) {
    if (Object.hasOwn(edits, key) &&
        (!Array.isArray(edits[key]) || edits[key].length !== 4 ||
         edits[key].some((value) => !Number.isInteger(value) || value < 0 || value > 0xff))) {
      throw new Error(`BFLYT ${key} must contain four unsigned color bytes.`);
    }
  }
  Object.assign(pane, edits);
  return pane;
}

/**
 * Losslessly splits the top-level sections of Wii U Cafe FLYT/FLAN files.
 * Section bodies are kept raw; this is an extractor, not a visual editor.
 */
export function extractCafeSections(input, expectedMagic) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const magic = expectedMagic === "BFLYT" ? "FLYT" : expectedMagic === "BFLAN" ? "FLAN" : "";
  if (!magic) throw new Error("Choose either a BFLYT layout or BFLAN animation.");
  requireRange(bytes, 0, 20, "header");
  if (decoder.decode(bytes.subarray(0, 4)) !== magic) {
    throw new Error(`This is not a ${expectedMagic} file (expected ${magic}).`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom = view.getUint16(4, false);
  if (bom !== 0xfeff && bom !== 0xfffe) {
    throw new Error("The Cafe file has an invalid byte-order marker.");
  }
  const littleEndian = bom === 0xfffe;
  const u16 = (offset) => {
    requireRange(bytes, offset, 2, "header");
    return view.getUint16(offset, littleEndian);
  };
  const u32 = (offset) => {
    requireRange(bytes, offset, 4, "header");
    return view.getUint32(offset, littleEndian);
  };

  const headerSize = u16(6);
  const version = u32(8);
  const declaredSize = u32(12);
  const sectionCount = u16(16);
  const fileSize = declaredSize || bytes.length;
  if (headerSize < 20 || headerSize > fileSize || fileSize > bytes.length) {
    throw new Error("The Cafe header size or declared file size is invalid.");
  }
  if (sectionCount < 1 || sectionCount > MAX_SECTIONS) {
    throw new Error(`The Cafe file declares an invalid number of sections (${sectionCount}).`);
  }

  const sections = [];
  const entries = [{
    name: "header.bin",
    signature: "header",
    offset: 0,
    size: headerSize,
    data: bytes.slice(0, headerSize),
  }];
  let offset = headerSize;
  for (let index = 0; index < sectionCount; index += 1) {
    if (offset + 8 > fileSize) {
      throw new Error(`The Cafe file is missing section ${index + 1}'s header.`);
    }
    const signature = decoder.decode(bytes.subarray(offset, offset + 4));
    if (!/^[\x20-\x7e]{4}$/.test(signature)) {
      throw new Error(`Cafe section ${index + 1} has an invalid signature.`);
    }
    const size = u32(offset + 4);
    if (size < 8 || offset + size > fileSize) {
      throw new Error(`Cafe section ${signature} has an invalid size.`);
    }
    const safeSignature = signature.replace(/[^a-z0-9_-]/gi, "_");
    const name = `sections/${String(index + 1).padStart(3, "0")}_${safeSignature}.bin`;
    const entry = {
      name,
      signature,
      sectionIndex: index,
      offset,
      size,
      data: bytes.slice(offset, offset + size),
    };
    sections.push(entry);
    entries.push(entry);
    offset += size;
  }

  if (offset < fileSize) {
    entries.push({
      name: "trailing.bin",
      signature: "trailing",
      offset,
      size: fileSize - offset,
      data: bytes.slice(offset, fileSize),
    });
  }

  const formatName = magic === "FLYT" ? "Wii U Cafe layout" : "Wii U Cafe layout animation";
  const metadata = {
      format: expectedMagic,
      platform: "Wii U Cafe",
      formatName,
      version: `0x${version.toString(16).padStart(8, "0")}`,
      byteOrder: littleEndian ? "little-endian" : "big-endian",
      headerSize,
      declaredFileSize: fileSize,
      sectionCount,
      parsedSectionBytes: offset - headerSize,
      trailingBytes: fileSize - offset,
      exportNote: "Header, section, and optional trailing files are lossless raw binary and can be concatenated in listed order to reconstruct the declared file. This export does not render or edit the layout or animation.",
      reconstructionOrder: entries.map((entry) => entry.name),
    };
  try {
    if (magic === "FLAN") {
      Object.assign(metadata, parseBflanSummary(sections, littleEndian, version));
    } else {
      Object.assign(metadata, parseBflytPaneSummary(sections, littleEndian));
    }
  } catch (error) {
    metadata.semanticSummaryWarning = error instanceof Error ? error.message : String(error);
  }
  return {
    metadata,
    entries,
    sections: sections.map(({ name, signature, offset: sectionOffset, size }) => ({
      name,
      signature,
      offset: sectionOffset,
      size,
      payloadSize: size - 8,
    })),
  };
}

export function encodeBflytPaneEdits(input, editedPanes) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const parsed = extractCafeSections(bytes, "BFLYT");
  const sourcePanes = parsed.metadata.panes || [];
  const panes = Array.isArray(editedPanes) ? editedPanes : editedPanes?.panes;
  if (!Array.isArray(panes) || panes.length !== sourcePanes.length || !sourcePanes.length) {
    throw new Error("BFLYT rebuilding requires the original pane list and order.");
  }
  const sectionList = parsed.sections;
  const littleEndian = parsed.metadata.byteOrder === "little-endian";
  const output = bytes.slice();
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  const paneOffsets = { translation: 44, rotation: 56, scale: 68 };
  for (let index = 0; index < sourcePanes.length; index += 1) {
    const source = sourcePanes[index];
    const pane = panes[index];
    if (!pane || pane.sectionIndex !== source.sectionIndex || pane.type !== source.type ||
        pane.name !== source.name || pane.userDataInfo !== source.userDataInfo ||
        pane.originCode !== source.originCode || pane.paneFlags !== source.paneFlags ||
        pane.textOffset !== source.textOffset || pane.textByteLength !== source.textByteLength ||
        pane.textLengthBytes !== source.textLengthBytes ||
        pane.maxTextLengthBytes !== source.maxTextLengthBytes ||
        pane.textBoxNameOffset !== source.textBoxNameOffset ||
        pane.textBoxNameByteLength !== source.textBoxNameByteLength) {
      throw new Error(`BFLYT pane ${index} identity and text metadata must remain unchanged.`);
    }
    if (Object.keys(pane).some((key) => ![
      "sectionIndex", "type", "visible", "influenceAlpha", "originCode", "alpha", "paneFlags",
      "originX", "originY", "parentOriginX", "parentOriginY",
      "name", "userDataInfo", "translation", "rotation", "scale", "width", "height",
      "text", "textOffset", "textByteLength", "textLengthBytes", "maxTextLengthBytes",
      "textAlignment", "lineAlignment", "textBoxName", "textBoxNameOffset", "textBoxNameByteLength",
      "italicTilt", "fontTopColor", "fontBottomColor", "fontSize", "characterSpace", "lineSpace",
      "shadowXY", "shadowXYSize", "shadowForeColor", "shadowBackColor", "shadowItalic",
    ].includes(key))) {
      throw new Error(`BFLYT pane ${index} contains unsupported fields.`);
    }
    const section = sectionList[pane.sectionIndex];
    if (!section || section.signature !== pane.type) {
      throw new Error(`BFLYT pane ${index} does not point to its original pane section.`);
    }
    if (typeof pane.visible !== "boolean" || typeof pane.influenceAlpha !== "boolean") {
      throw new Error(`BFLYT pane ${index} visibility flags must be boolean.`);
    }
    const originValues = [pane.originX, pane.originY, pane.parentOriginX, pane.parentOriginY];
    if (originValues.some((value) => !Number.isInteger(value) || value < 0 || value > 3)) {
      throw new Error(`BFLYT pane ${index} local and parent origins must be integers from 0 to 3.`);
    }
    const start = section.offset;
    const localOrigin = pane.originX + pane.originY * 4;
    const parentOrigin = pane.parentOriginX + pane.parentOriginY * 4;
    output[start + 9] = (parentOrigin << 4) | localOrigin;
    if (pane.text !== source.text) {
      if (pane.type !== "txt1" || typeof pane.text !== "string" || pane.text.includes("\0")) {
        throw new Error(`BFLYT pane ${index} text must be a null-free string on a txt1 pane.`);
      }
      const newTextByteLength = pane.text.length * 2;
      const restrictedLength = Boolean(output[start + 94] & 0x02);
      const storageLength = source.textByteLength + 2;
      const nameStart = source.textBoxNameOffset;
      const nameEnd = nameStart + source.textBoxNameByteLength + 1;
      if (!Number.isInteger(source.textOffset) || source.textOffset < 164 ||
          newTextByteLength > source.textByteLength ||
          source.textOffset + storageLength > section.size ||
          (source.textBoxNameOffset && source.textOffset < nameEnd && nameStart < source.textOffset + storageLength)) {
        throw new Error(`BFLYT pane ${index} text must fit its original UTF-16 storage without moving other data.`);
      }
      const newTextLengthBytes = newTextByteLength + 2;
      if (restrictedLength && newTextLengthBytes > source.maxTextLengthBytes) {
        throw new Error(`BFLYT pane ${index} text exceeds its restricted text capacity.`);
      }
      output.fill(0, start + source.textOffset, start + source.textOffset + storageLength);
      for (let charIndex = 0; charIndex < pane.text.length; charIndex += 1) {
        const codeUnit = pane.text.charCodeAt(charIndex);
        const byteOffset = start + source.textOffset + charIndex * 2;
        output[byteOffset + (littleEndian ? 0 : 1)] = codeUnit & 0xff;
        output[byteOffset + (littleEndian ? 1 : 0)] = codeUnit >>> 8;
      }
      view.setUint16(start + 84, newTextLengthBytes, littleEndian);
      if (!restrictedLength) view.setUint16(start + 86, newTextLengthBytes, littleEndian);
    }
    if (pane.textBoxName !== source.textBoxName) {
      if (pane.type !== "txt1" || typeof pane.textBoxName !== "string" || pane.textBoxName.includes("\0")) {
        throw new Error(`BFLYT pane ${index} text-box name must be a null-free string on a txt1 pane.`);
      }
      const encoded = new TextEncoder().encode(pane.textBoxName);
      const nameOffset = source.textBoxNameOffset;
      if (!Number.isInteger(nameOffset) || nameOffset < 164 ||
          encoded.length !== source.textBoxNameByteLength ||
          nameOffset + encoded.length + 1 > section.size) {
        throw new Error(`BFLYT pane ${index} text-box name must keep its original UTF-8 storage length.`);
      }
      const textStart = source.textOffset;
      const textEnd = textStart + source.textByteLength + 2;
      const nameEnd = nameOffset + encoded.length + 1;
      if (source.textOffset && nameOffset < textEnd && textStart < nameEnd) {
        throw new Error(`BFLYT pane ${index} text and text-box name storage overlap.`);
      }
      output.set(encoded, start + nameOffset);
    }
    if (pane.type === "txt1") {
      if (!Number.isInteger(pane.textAlignment) || pane.textAlignment < 0 || pane.textAlignment > 3 ||
          !Number.isInteger(pane.lineAlignment) || pane.lineAlignment < 0 || pane.lineAlignment > 2) {
        throw new Error(`BFLYT pane ${index} text and line alignment values are invalid.`);
      }
      output[start + 92] = pane.textAlignment;
      output[start + 93] = pane.lineAlignment;
      const scalarFloatFields = [
        ["italicTilt", 96],
        ["characterSpace", 120],
        ["lineSpace", 124],
        ["shadowItalic", 156],
      ];
      for (const [field, offset] of scalarFloatFields) {
        if (pane[field] === source[field]) continue;
        if (typeof pane[field] !== "number" || !Number.isFinite(Math.fround(pane[field]))) {
          throw new Error(`BFLYT pane ${index} ${field} must remain a finite 32-bit float.`);
        }
        view.setFloat32(start + offset, pane[field], littleEndian);
      }
      const floatArrayFields = [
        ["fontSize", 112, 2],
        ["shadowXY", 132, 2],
        ["shadowXYSize", 140, 2],
      ];
      for (const [field, offset, count] of floatArrayFields) {
        if (JSON.stringify(pane[field]) === JSON.stringify(source[field])) continue;
        if (!Array.isArray(pane[field]) || pane[field].length !== count ||
            pane[field].some((value) => typeof value !== "number" || !Number.isFinite(Math.fround(value)))) {
          throw new Error(`BFLYT pane ${index} ${field} must contain ${count} finite 32-bit floats.`);
        }
        pane[field].forEach((value, valueIndex) => view.setFloat32(start + offset + valueIndex * 4, value, littleEndian));
      }
      const colorFields = [
        ["fontTopColor", 104],
        ["fontBottomColor", 108],
        ["shadowForeColor", 148],
        ["shadowBackColor", 152],
      ];
      for (const [field, offset] of colorFields) {
        if (JSON.stringify(pane[field]) === JSON.stringify(source[field])) continue;
        if (!Array.isArray(pane[field]) || pane[field].length !== 4 ||
            pane[field].some((value) => !Number.isInteger(value) || value < 0 || value > 0xff)) {
          throw new Error(`BFLYT pane ${index} ${field} must contain four unsigned color bytes.`);
        }
        output.set(pane[field], start + offset);
      }
    } else if ([
      "text", "textBoxName", "textAlignment", "lineAlignment", "italicTilt",
      "fontTopColor", "fontBottomColor", "fontSize", "characterSpace", "lineSpace",
      "shadowXY", "shadowXYSize", "shadowForeColor", "shadowBackColor", "shadowItalic",
    ].some((field) => JSON.stringify(pane[field]) !== JSON.stringify(source[field]))) {
      throw new Error(`BFLYT pane ${index} text styling can only be changed on txt1 panes.`);
    }
    const sourceFlags = output[start + 8];
    output[start + 8] = (sourceFlags & 0xfc) |
      (pane.visible ? 1 : 0) |
      (pane.influenceAlpha ? 2 : 0);
    if (!Number.isInteger(pane.alpha) || pane.alpha < 0 || pane.alpha > 0xff) {
      throw new Error(`BFLYT pane ${index} alpha must be an unsigned byte.`);
    }
    output[start + 10] = pane.alpha;
    for (const [field, fieldOffset] of Object.entries(paneOffsets)) {
      const values = pane[field];
      const expectedCount = field === "scale" ? 2 : 3;
      if (!Array.isArray(values) || values.length !== expectedCount ||
          values.some((value) => typeof value !== "number" || !Number.isFinite(value))) {
        throw new Error(`BFLYT pane ${index} ${field} must contain ${expectedCount} finite numbers.`);
      }
      values.forEach((value, axis) => view.setFloat32(start + fieldOffset + axis * 4, value, littleEndian));
    }
    for (const field of ["width", "height"]) {
      if (typeof pane[field] !== "number" || !Number.isFinite(pane[field])) {
        throw new Error(`BFLYT pane ${index} ${field} must be a finite number.`);
      }
      view.setFloat32(start + (field === "width" ? 76 : 80), pane[field], littleEndian);
    }
  }
  return output;
}

export function updateBflanKeyframeInspector(editedAnimation, indices, edits) {
  const animation = editedAnimation?.animationInfo || editedAnimation;
  const path = [indices?.entry, indices?.tag, indices?.track, indices?.keyframe];
  if (!path.every(Number.isInteger) || !animation || !Array.isArray(animation.entries)) {
    throw new Error("Select a valid BFLAN pane, tag, track, and keyframe.");
  }
  const { entry: entryIndex, tag: tagIndex, track: trackIndex, keyframe: keyframeIndex } = indices;
  const track = animation.entries[entryIndex]?.tags?.[tagIndex]?.tracks?.[trackIndex];
  const keyframe = track?.keyframes?.[keyframeIndex];
  if (!track || !keyframe) throw new Error("The selected BFLAN keyframe is not available.");
  const frameSize = Number(edits?.frameSize);
  if (!Number.isInteger(frameSize) || frameSize < 0 || frameSize > 0xffff) {
    throw new RangeError("BFLAN frame size must be an unsigned 16-bit value.");
  }
  if (typeof edits.loop !== "boolean") throw new TypeError("BFLAN loop must be a boolean.");
  const frame = Number(edits.frame);
  const value = Number(edits.value);
  if (![frame, value].every((number) => Number.isFinite(number) && Number.isFinite(Math.fround(number)))) {
    throw new TypeError("BFLAN frame and value must be finite 32-bit numbers.");
  }
  let slope;
  if (track.curveType === "hermite") {
    slope = Number(edits.slope);
    if (!Number.isFinite(slope) || !Number.isFinite(Math.fround(slope))) {
      throw new TypeError("Hermite keyframe slope must be a finite 32-bit number.");
    }
  } else if (track.curveType !== "step" && track.curveType !== "constant") {
    throw new Error(`Unsupported BFLAN curve type ${track.curveType}.`);
  } else if (!Number.isInteger(value) || value < -0x8000 || value > 0x7fff) {
    throw new RangeError("Step and constant keyframe values must fit a signed 16-bit integer.");
  }
  animation.frameSize = frameSize;
  animation.loop = edits.loop;
  keyframe.frame = frame;
  keyframe.value = track.curveType === "hermite" ? value : Math.trunc(value);
  if (track.curveType === "hermite") keyframe.slope = slope;
  return keyframe;
}

export function shiftBflanTrackKeyframes(editedAnimation, indices, delta) {
  const animation = editedAnimation?.animationInfo || editedAnimation;
  if (![indices?.entry, indices?.tag, indices?.track].every(Number.isInteger) ||
      !animation || !Array.isArray(animation.entries)) {
    throw new Error("Select a valid BFLAN pane, tag, and track.");
  }
  const track = animation.entries[indices.entry]?.tags?.[indices.tag]?.tracks?.[indices.track];
  if (!track || !Array.isArray(track.keyframes) || track.keyframesOmittedByLimit ||
      track.keyframes.length !== track.keyframeCount || !track.keyframes.length) {
    throw new Error("The selected BFLAN track does not have a complete editable keyframe list.");
  }
  const offset = Number(delta);
  if (!Number.isFinite(offset) || !Number.isFinite(Math.fround(offset))) {
    throw new TypeError("BFLAN frame offset must be a finite 32-bit number.");
  }
  const frames = track.keyframes.map((keyframe) => {
    const frame = Number(keyframe?.frame);
    const shifted = frame + offset;
    if (!Number.isFinite(frame) || !Number.isFinite(Math.fround(frame)) ||
        !Number.isFinite(shifted) || !Number.isFinite(Math.fround(shifted)) || shifted < 0 || shifted > 0xffff) {
      throw new RangeError("Every shifted BFLAN frame must stay between 0 and 65535; no frames were changed.");
    }
    return shifted;
  });
  track.keyframes.forEach((keyframe, index) => { keyframe.frame = frames[index]; });
  return track.keyframes;
}

export function encodeBflanKeyframeEdits(input, editedAnimation) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const parsed = extractCafeSections(bytes, "BFLAN");
  const source = parsed.metadata.animationInfo;
  const animation = editedAnimation?.animationInfo || editedAnimation;
  if (!source || !Array.isArray(source.entries) || !Array.isArray(animation?.entries)) {
    throw new Error("BFLAN rebuilding requires a decoded animation track list.");
  }
  if (source.keyframesTruncated || source.tagSummariesTruncated) {
    throw new Error("BFLAN editing is disabled because the source track list was truncated by safety limits.");
  }
  if (animation.entries.length !== source.entries.length ||
      JSON.stringify(animation.textures) !== JSON.stringify(source.textures) ||
      animation.entries.some((entry, index) => {
        const original = source.entries[index];
        return !Array.isArray(entry?.tags) ||
          entry.paneName !== original.paneName ||
          entry.target !== original.target ||
          entry.tags.length !== original.tags.length ||
          entry.tags.some((tag, tagIndex) => tag.signature !== original.tags[tagIndex].signature);
      })) {
    throw new Error("BFLAN pane, target, texture, and tag structure cannot change.");
  }
  if (!Number.isInteger(animation.frameSize) || animation.frameSize < 0 || animation.frameSize > 0xffff ||
      typeof animation.loop !== "boolean") {
    throw new Error("BFLAN frame size must be a 16-bit value and loop must be boolean.");
  }
  const allowedInfoKeys = new Set([
    "frameSize", "loop", "textures", "entries", "keyframesTruncated", "keyframeExportLimit",
    "trackExportLimit", "tagSummariesTruncated", "tagSummaryLimit",
  ]);
  if (Object.keys(animation).some((key) => !allowedInfoKeys.has(key))) {
    throw new Error("BFLAN animation contains unsupported fields.");
  }
  for (const key of ["textures", "keyframesTruncated", "keyframeExportLimit", "trackExportLimit", "tagSummariesTruncated", "tagSummaryLimit"]) {
    if (JSON.stringify(animation[key]) !== JSON.stringify(source[key])) {
      throw new Error("BFLAN animation metadata cannot be changed.");
    }
  }
  const output = bytes.slice();
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  const littleEndian = parsed.metadata.byteOrder === "little-endian";
  const pai1 = parsed.sections.find((section) => section.signature === "pai1");
  if (!pai1) throw new Error("BFLAN has no pai1 animation section to rebuild.");
  view.setUint16(pai1.offset + 8, animation.frameSize, littleEndian);
  output[pai1.offset + 10] = animation.loop ? 1 : 0;

  const checkedF32 = (value, label) => {
    if (typeof value !== "number" || !Number.isFinite(value) || !Number.isFinite(Math.fround(value))) {
      throw new Error(`${label} must be a finite 32-bit number.`);
    }
    return value;
  };
  for (let entryIndex = 0; entryIndex < source.entries.length; entryIndex += 1) {
    const sourceEntry = source.entries[entryIndex];
    const entry = animation.entries[entryIndex];
    if (Object.keys(entry).some((key) => !["paneName", "target", "tags"].includes(key)) ||
        !Array.isArray(entry.tags) || entry.tags.length !== sourceEntry.tags.length) {
      throw new Error(`BFLAN pane ${entryIndex} tag count cannot change.`);
    }
    for (let tagIndex = 0; tagIndex < sourceEntry.tags.length; tagIndex += 1) {
      const sourceTag = sourceEntry.tags[tagIndex];
      const tag = entry.tags[tagIndex];
      if (Object.keys(tag).some((key) => !["signature", "trackCount", "tracks", "tracksOmittedByLimit"].includes(key)) ||
          tag.signature !== sourceTag.signature || tag.trackCount !== sourceTag.trackCount ||
          !Array.isArray(tag.tracks) || tag.tracks.length !== sourceTag.tracks.length) {
        throw new Error(`BFLAN pane ${entryIndex} tag structure cannot change.`);
      }
      for (let trackIndex = 0; trackIndex < sourceTag.tracks.length; trackIndex += 1) {
        const sourceTrack = sourceTag.tracks[trackIndex];
        const track = tag.tracks[trackIndex];
        if (Object.keys(track).some((key) => ![
          "sectionIndex", "keyframeOffset", "index", "target", "curveType", "keyframeCount",
          "keyframes", "keyframesOmittedByLimit",
        ].includes(key)) ||
            track.keyframesOmittedByLimit || !Array.isArray(track.keyframes) ||
            track.keyframes.length !== sourceTrack.keyframeCount ||
            track.sectionIndex !== sourceTrack.sectionIndex ||
            track.keyframeOffset !== sourceTrack.keyframeOffset ||
            track.index !== sourceTrack.index || track.target !== sourceTrack.target ||
            track.curveType !== sourceTrack.curveType || track.keyframeCount !== sourceTrack.keyframeCount) {
          throw new Error(`BFLAN track ${entryIndex}.${tagIndex}.${trackIndex} layout cannot change.`);
        }
        const keyframeFields = sourceTrack.curveType === "hermite" ? ["frame", "value", "slope"] : ["frame", "value"];
        for (let keyframeIndex = 0; keyframeIndex < sourceTrack.keyframes.length; keyframeIndex += 1) {
          const keyframe = track.keyframes[keyframeIndex];
          if (!keyframe || Object.keys(keyframe).some((key) => !keyframeFields.includes(key))) {
            throw new Error(`BFLAN keyframe ${entryIndex}.${tagIndex}.${trackIndex}.${keyframeIndex} has invalid fields.`);
          }
          const keyframeOffset = pai1.offset + sourceTrack.keyframeOffset + keyframeIndex *
            (sourceTrack.curveType === "hermite" ? 12 : 8);
          view.setFloat32(keyframeOffset, checkedF32(keyframe.frame, "BFLAN frame"), littleEndian);
          if (sourceTrack.curveType === "hermite") {
            view.setFloat32(keyframeOffset + 4, checkedF32(keyframe.value, "BFLAN value"), littleEndian);
            view.setFloat32(keyframeOffset + 8, checkedF32(keyframe.slope, "BFLAN slope"), littleEndian);
          } else {
            if (!Number.isInteger(keyframe.value) || keyframe.value < -0x8000 || keyframe.value > 0x7fff) {
              throw new Error("BFLAN step/constant keyframe values must fit a signed 16-bit integer.");
            }
            view.setInt16(keyframeOffset + 4, keyframe.value, littleEndian);
          }
        }
      }
    }
  }
  return output;
}
