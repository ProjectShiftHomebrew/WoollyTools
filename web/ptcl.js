// Wii U effect particle container (PTCL, signature EFTF / SPBD).
// Port of Switch Toolbox's PTCL_WiiU reader: emitter sets, emitters, their
// textures (exported as GTX), and the editable color tables.

const textDecoder = new TextDecoder();
const NULL_OFFSET = 0xffffffff;
const SPBD_EMITTER_COLOR_OFFSET = 1358;
const EFTF_EMITTER_COLOR_OFFSET = 1616;

/** PTCL surface format → GX2 surface format. */
export const PTCL_GX2_FORMATS = {
  2: [0x1a, "RGBA8"], 3: [0x31, "BC1"], 4: [0x431, "BC1 sRGB"], 5: [0x32, "BC2"], 6: [0x432, "BC2 sRGB"],
  7: [0x33, "BC3"], 8: [0x433, "BC3 sRGB"], 9: [0x34, "BC4"], 10: [0x234, "BC4 SNORM"], 11: [0x35, "BC5"],
  12: [0x235, "BC5 SNORM"], 13: [0x01, "R8"], 14: [0x07, "RG8"], 15: [0x1a, "RGBA8"], 25: [0x08, "R5G6B5"],
};

function reader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ensure = (offset, length, label) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + length > bytes.length) {
      throw new Error(`Invalid PTCL: ${label} points outside the file.`);
    }
  };
  return {
    view,
    ensure,
    u8: (o) => { ensure(o, 1, "byte"); return bytes[o]; },
    u16: (o) => { ensure(o, 2, "u16"); return view.getUint16(o, false); },
    u32: (o) => { ensure(o, 4, "u32"); return view.getUint32(o, false); },
    f32: (o) => { ensure(o, 4, "f32"); return view.getFloat32(o, false); },
    cstring: (o) => {
      ensure(o, 1, "string");
      let end = o;
      while (end < bytes.length && end - o < 1024 && bytes[end]) end += 1;
      return textDecoder.decode(bytes.subarray(o, end));
    },
  };
}

function readTexture(r, offset, header) {
  const width = r.u16(offset);
  const height = r.u16(offset + 2);
  const tileMode = r.u32(offset + 4);
  const swizzle = r.u32(offset + 8);
  let cursor = offset + 12;
  let wrapMode;
  if (header.spbd) {
    cursor += 8; // alignment, pitch
    wrapMode = r.u8(cursor);
    cursor += 4;
  } else {
    wrapMode = r.u8(cursor);
    cursor += 4;
  }
  const mipCount = r.u32(cursor); cursor += 4;
  const compSel = [0, 1, 2, 3].map((k) => r.u8(cursor + k)); cursor += 4;
  if (header.spbd) cursor += 13 * 4;
  cursor += 4 * 5; // enabled mip level, mip bias, original format/pos/size
  const surfaceFormat = r.u32(cursor);
  const imageSize = r.u32(cursor + 4);
  const dataPos = r.u32(cursor + 8);
  const end = cursor + 12 + 164;
  const empty = !width || !height || !surfaceFormat;
  return {
    width, height, tileMode, swizzle, wrapMode, mipCount: mipCount < 14 ? mipCount : 1, compSel,
    surfaceFormat, imageSize, dataPos, empty, descriptorOffset: offset, end,
  };
}

/** Parse a Wii U PTCL file. */
export function readPtcl(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const r = reader(bytes);
  r.ensure(0, 0x48, "header");
  const signature = textDecoder.decode(bytes.subarray(0, 4));
  if (signature !== "EFTF" && signature !== "SPBD") throw new Error("This is not a Wii U EFTF/SPBD effect (PTCL) file.");
  const header = {
    signature,
    spbd: signature === "SPBD",
    version: r.u32(4),
    emitterSetCount: r.u32(8),
    nameTableOffset: r.u32(0x10),
    textureTableOffset: r.u32(0x14),
    textureTableSize: r.u32(0x18),
    shaderTableOffset: r.u32(0x1c),
    shaderTableSize: r.u32(0x20),
    keyAnimationTableOffset: r.u32(0x24),
    keyAnimationTableSize: r.u32(0x28),
    primitiveTableOffset: r.u32(0x2c),
    primitiveTableSize: r.u32(0x30),
    shaderParamTableOffset: r.u32(0x34),
    shaderParamTableSize: r.u32(0x38),
  };
  if (header.emitterSetCount > 100000) throw new Error("Invalid PTCL: too many emitter sets.");
  const name = (offset) => (offset === NULL_OFFSET ? "" : r.cstring(header.nameTableOffset + offset));
  const textures = [];
  const textureByPos = new Map();
  const emitterSets = [];
  let cursor = header.spbd ? 0x40 : 72;
  for (let setIndex = 0; setIndex < header.emitterSetCount; setIndex += 1) {
    const emitterCount = r.u32(cursor + 16);
    const emitterTable = r.u32(cursor + 20);
    const set = { name: name(r.u32(cursor + 8)), emitters: [] };
    if (emitterCount > 4096) throw new Error(`Invalid PTCL: emitter set ${set.name} lists too many emitters.`);
    cursor += 28;
    const tableStride = header.spbd ? 8 : 16;
    for (let emitterIndex = 0; emitterIndex < emitterCount; emitterIndex += 1) {
      const emitterOffset = r.u32(emitterTable + emitterIndex * tableStride);
      const emitter = { name: name(r.u32(emitterOffset + 56)), offset: emitterOffset, textures: [] };
      let textureCursor = emitterOffset + 64;
      for (let slot = 0; slot < (header.spbd ? 2 : 3); slot += 1) {
        const texture = readTexture(r, textureCursor, header);
        textureCursor = texture.end;
        if (texture.empty) continue;
        let shared = textureByPos.get(texture.dataPos);
        if (!shared) {
          r.ensure(header.textureTableOffset + texture.dataPos, texture.imageSize, "texture data");
          shared = { ...texture, index: textures.length, name: `Texture${textures.length}`, users: [] };
          textures.push(shared);
          textureByPos.set(texture.dataPos, shared);
        }
        shared.users.push(`${set.name}/${emitter.name}`);
        emitter.textures.push({ slot, index: shared.index });
      }
      emitter.colorOffset = emitterOffset + (header.spbd ? SPBD_EMITTER_COLOR_OFFSET : EFTF_EMITTER_COLOR_OFFSET);
      r.ensure(emitter.colorOffset, 256, "emitter colors");
      const colors = (base) => Array.from({ length: 8 }, (_, k) => [0, 1, 2, 3].map((c) => r.f32(base + k * 16 + c * 4)));
      emitter.color0 = colors(emitter.colorOffset);
      emitter.color1 = colors(emitter.colorOffset + 128);
      set.emitters.push(emitter);
    }
    emitterSets.push(set);
  }
  return { header, emitterSets, textures };
}

function block(view, bytes, cursor, type, size) {
  bytes.set([0x42, 0x4c, 0x4b, 0x7b], cursor);
  [32, 1, 0, type, size, 0, 0].forEach((value, index) => view.setUint32(cursor + 4 + index * 4, value, false));
  return cursor + 32;
}

/** Wrap a PTCL texture as a single-image GTX (base mip level) for the GTX decoder. */
export function ptclTextureToGtx(input, parsed, textureIndex) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const texture = parsed.textures[textureIndex];
  if (!texture) throw new Error(`PTCL texture ${textureIndex} does not exist.`);
  const format = PTCL_GX2_FORMATS[texture.surfaceFormat];
  if (!format) throw new Error(`PTCL texture format ${texture.surfaceFormat} is not supported.`);
  const start = parsed.header.textureTableOffset + texture.dataPos;
  const data = bytes.subarray(start, start + texture.imageSize);
  const gtx = new Uint8Array(32 + 32 + 156 + 32 + data.length + 32);
  const view = new DataView(gtx.buffer);
  gtx.set([0x47, 0x66, 0x78, 0x32]);
  [32, 7, 1, 2, 0, 0, 0].forEach((value, index) => view.setUint32(4 + index * 4, value, false));
  let cursor = block(view, gtx, 32, 0x0b, 156);
  const surface = [1, texture.width, texture.height, 1, 1, format[0], 0, 1, data.length, 0, 0, 0,
    texture.tileMode, texture.swizzle, 0x200, 0];
  surface.forEach((value, index) => view.setUint32(cursor + index * 4, value >>> 0, false));
  // View fields after the 13 mip offsets: first mip, mip count, first slice, slice count, component selectors.
  view.setUint32(cursor + 0x74, 0, false);
  view.setUint32(cursor + 0x78, 1, false);
  view.setUint32(cursor + 0x7c, 0, false);
  view.setUint32(cursor + 0x80, 1, false);
  gtx.set(texture.compSel.map((value) => Math.min(value, 5)), cursor + 0x84);
  cursor += 156;
  cursor = block(view, gtx, cursor, 0x0c, data.length);
  gtx.set(data, cursor);
  cursor += data.length;
  block(view, gtx, cursor, 0x01, 0);
  return gtx;
}

/** Return a copy of the PTCL with one emitter's color tables replaced (8 RGBA floats each). */
export function writePtclEmitterColors(input, parsed, setIndex, emitterIndex, color0, color1) {
  const emitter = parsed.emitterSets[setIndex]?.emitters[emitterIndex];
  if (!emitter) throw new Error("Choose a PTCL emitter first.");
  const output = (input instanceof Uint8Array ? input : new Uint8Array(input)).slice();
  const view = new DataView(output.buffer);
  [color0, color1].forEach((table, tableIndex) => {
    if (!Array.isArray(table) || table.length !== 8 || table.some((color) => !Array.isArray(color) || color.length !== 4 || color.some((value) => !Number.isFinite(value)))) {
      throw new Error(`Color table ${tableIndex} must contain 8 [R, G, B, A] number entries.`);
    }
    table.forEach((color, key) => color.forEach((value, channel) =>
      view.setFloat32(emitter.colorOffset + tableIndex * 128 + key * 16 + channel * 4, value, false)));
  });
  return output;
}

/** Replace a texture's swizzled payload from a GTX whose surface matches exactly. */
export function replacePtclTexture(input, parsed, textureIndex, replacementGtx) {
  const texture = parsed.textures[textureIndex];
  if (!texture) throw new Error(`PTCL texture ${textureIndex} does not exist.`);
  const gtx = replacementGtx instanceof Uint8Array ? replacementGtx : new Uint8Array(replacementGtx);
  const view = new DataView(gtx.buffer, gtx.byteOffset, gtx.byteLength);
  if (textDecoder.decode(gtx.subarray(0, 4)) !== "Gfx2") throw new Error("Replacement is not a GTX file.");
  let cursor = view.getUint32(4, false);
  let surface = null;
  let image = null;
  let mips = new Uint8Array();
  while (cursor + 32 <= gtx.length && textDecoder.decode(gtx.subarray(cursor, cursor + 4)) === "BLK{") {
    const type = view.getUint32(cursor + 16, false);
    const size = view.getUint32(cursor + 20, false);
    const start = cursor + view.getUint32(cursor + 4, false);
    if (start + size > gtx.length) throw new Error("Replacement GTX block is truncated.");
    if (type === 0x0b || type === 0x0a) surface = start;
    else if (type === 0x0c && !image) image = gtx.subarray(start, start + size);
    else if (type === 0x0d) mips = gtx.subarray(start, start + size);
    else if (type === 0x01) break;
    cursor = start + size;
  }
  if (surface === null || !image) throw new Error("Replacement GTX has no surface or image block.");
  const format = PTCL_GX2_FORMATS[texture.surfaceFormat]?.[0];
  const width = view.getUint32(surface + 4, false);
  const height = view.getUint32(surface + 8, false);
  const gx2Format = view.getUint32(surface + 20, false);
  const tileMode = view.getUint32(surface + 48, false);
  const checks = [["width", width, texture.width], ["height", height, texture.height], ["format", gx2Format, format], ["tile mode", tileMode, texture.tileMode]];
  for (const [label, actual, expected] of checks) {
    if (actual !== expected) throw new Error(`Replacement ${label} ${actual} does not match the PTCL texture (${expected}).`);
  }
  const combined = new Uint8Array(image.length + mips.length);
  combined.set(image);
  combined.set(mips, image.length);
  if (combined.length < texture.imageSize) throw new Error(`Replacement has ${combined.length} bytes; the PTCL slot needs ${texture.imageSize}.`);
  const output = (input instanceof Uint8Array ? input : new Uint8Array(input)).slice();
  output.set(combined.subarray(0, texture.imageSize), parsed.header.textureTableOffset + texture.dataPos);
  return output;
}

/** Editable color tables as plain JSON (one record per emitter). */
export function ptclColorsToJson(parsed) {
  return parsed.emitterSets.flatMap((set, setIndex) => set.emitters.map((emitter, emitterIndex) => ({
    set: set.name, emitter: emitter.name, setIndex, emitterIndex, color0: emitter.color0, color1: emitter.color1,
  })));
}

/** Clamp a selected emitter's supported color keys for display in a color-key preview. */
export function ptclColorPreview(records, recordIndex = 0) {
  if (!Array.isArray(records)) throw new Error("PTCL color preview expects an array of emitter records.");
  const record = records[recordIndex];
  if (!record) return null;
  const clampTable = (table, label) => {
    if (!Array.isArray(table) || table.length !== 8 ||
        table.some((color) => !Array.isArray(color) || color.length !== 4 || color.some((value) => !Number.isFinite(value)))) {
      throw new Error(`${label} must contain 8 [R, G, B, A] number entries.`);
    }
    return table.map((color) => color.map((value) => Math.max(0, Math.min(1, value))));
  };
  return {
    set: String(record.set ?? ""),
    emitter: String(record.emitter ?? ""),
    color0: clampTable(record.color0, "Color table 0"),
    color1: clampTable(record.color1, "Color table 1"),
  };
}

/** Apply every color record from edited JSON; records are matched by set/emitter index and name. */
export function applyPtclColorJson(input, parsed, records) {
  if (!Array.isArray(records)) throw new Error("PTCL color JSON must be an array of emitter records.");
  let output = input instanceof Uint8Array ? input : new Uint8Array(input);
  for (const record of records) {
    const emitter = parsed.emitterSets[record?.setIndex]?.emitters[record?.emitterIndex];
    if (!emitter || parsed.emitterSets[record.setIndex].name !== record.set || emitter.name !== record.emitter) {
      throw new Error(`No emitter matches ${record?.set}/${record?.emitter} at ${record?.setIndex}/${record?.emitterIndex}.`);
    }
    output = writePtclEmitterColors(output, parsed, record.setIndex, record.emitterIndex, record.color0, record.color1);
  }
  return output;
}
