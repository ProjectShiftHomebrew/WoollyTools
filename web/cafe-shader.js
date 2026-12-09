// Wii U GSH/Gfx2 and FSHA 3.x program readers. FSHA layout follows the
// supplied nintoolbox lib-bfsha.c Wii U reader, not its Switch/BNSH parser.
const text = new TextDecoder();
const safeName = (name) => String(name).replace(/[^a-zA-Z0-9_.-]/g, "_") || "unnamed";

export function extractCafeShader(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function range(offset, size) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > bytes.length) {
      throw new Error(`Shader range outside container: offset ${offset}, size ${size}.`);
    }
  }
  function u32(offset) { range(offset, 4); return view.getUint32(offset, false); }
  function u16(offset) { range(offset, 2); return view.getUint16(offset, false); }
  function relative(offset) {
    range(offset, 4);
    const value = view.getInt32(offset, false);
    return value === 0 ? null : offset + value;
  }
  function string(offset) {
    if (offset === null) return "";
    range(offset, 1);
    let end = offset;
    while (end < bytes.length && bytes[end] && end - offset < 4096) end++;
    if (end === bytes.length || end - offset === 4096) throw new Error("Unterminated shader string.");
    return text.decode(bytes.subarray(offset, end));
  }
  function dictionary(field) {
    const start = relative(field);
    if (start === null) return [];
    range(start, 24);
    const count = u32(start + 4);
    if (count > 4096) throw new Error("Shader dictionary exceeds 4096 entries.");
    range(start + 8, (count + 1) * 16);
    return Array.from({ length: count }, (_, index) => {
      const node = start + 24 + index * 16;
      return { name: string(relative(node + 8)), offset: relative(node + 12) };
    });
  }
  const programs = [];
  const magic = text.decode(bytes.subarray(0, 4));
  if (magic === "Gfx2") {
    range(0, 32);
    const metadata = { platform: "Wii U", kind: "GSH", version: [u32(8), u32(12)], blocks: [] };
    let cursor = u32(4);
    if (cursor < 32) throw new Error("Invalid GSH header length.");
    while (cursor < bytes.length) {
      range(cursor, 32);
      if (text.decode(bytes.subarray(cursor, cursor + 4)) !== "BLK{") throw new Error("Invalid GSH block signature.");
      const headerSize = u32(cursor + 4), kind = u32(cursor + 16), size = u32(cursor + 20);
      if (headerSize < 32) throw new Error("Invalid GSH block-header length.");
      range(cursor, headerSize + size);
      const start = cursor + headerSize;
      const block = { kind, id: u32(cursor + 24), index: u32(cursor + 28), offset: start, size };
      metadata.blocks.push(block);
      if (kind === 5 || kind === 7 || kind === 9 || kind === 10) {
        const stage = ({ 5: "vertex", 7: "pixel", 9: "geometry", 10: "geometry_copy" })[kind];
        programs.push({ name: `${programs.length}_${stage}`, stage, data: bytes.slice(start, start + size), offset: start });
      }
      cursor += headerSize + size;
    }
    if (!programs.length) throw new Error("GSH contains no recognized GX2 programs.");
    return { metadata, programs };
  }
  if (magic !== "FSHA" || u16(8) !== 0xfeff) throw new Error("Only Wii U GSH and big-endian FSHA are supported.");
  range(0, 48);
  if (u32(12) !== bytes.length) throw new Error("FSHA declared size differs from the container size.");
  const major = bytes[4], micro = bytes[5];
  if (major !== 3 || (micro !== 4 && micro !== 5)) throw new Error(`Unsupported Wii U FSHA version ${major}.${micro}.`);
  const metadata = {
    platform: "Wii U", kind: "BFSHA", version: [major, micro, bytes[7]],
    name: string(relative(20)), path: string(relative(32)), models: [],
  };
  const models = dictionary(44);
  if (models.length !== u16(36)) throw new Error("FSHA model count differs from its dictionary.");
  for (let index = 0; index < models.length; index++) {
    const { name, offset } = models[index];
    if (offset === null) throw new Error(`Missing shader model ${name}.`);
    range(offset, 112);
    const count = u16(offset + 6), table = relative(offset + 88), keyTable = relative(offset + 92);
    const staticKeys = bytes[offset], dynamicKeys = bytes[offset + 1];
    const model = {
      name, staticOptionCount: u16(offset + 2), dynamicOptionCount: u16(offset + 4),
      programCount: count, attributes: dictionary(offset + 64), samplers: dictionary(offset + 72),
      uniformBlocks: dictionary(offset + 80), staticOptions: dictionary(offset + 48),
      dynamicOptions: dictionary(offset + 56), programs: [],
    };
    const stride = micro >= 5 ? 100 : 56;
    if (count && table === null) throw new Error(`Missing program table for ${name}.`);
    if (count) range(table, count * stride);
    for (let programIndex = 0; programIndex < count; programIndex++) {
      const record = table + programIndex * stride;
      const stages = [];
      const pointers = micro >= 5 ? [["vertex", 76], ["geometry", 80], ["pixel", 88]]
        : [["vertex", 40], ["geometry", 44], ["pixel", 48]];
      for (const [stage, pointer] of pointers) {
        const shader = relative(record + pointer);
        if (shader === null) continue;
        const registerCount = stage === "vertex" ? 52 : 41;
        range(shader, registerCount * 4 + 12);
        const size = u32(shader + registerCount * 4);
        const dataStart = relative(shader + registerCount * 4 + 4);
        if (!size) continue;
        if (dataStart === null) throw new Error("Nonempty shader has no program-data pointer.");
        range(dataStart, size);
        const filename = `${index}_${safeName(name)}/${programIndex}_${stage}`;
        const registers = Array.from({ length: registerCount }, (_, r) => u32(shader + r * 4));
        programs.push({ name: filename, stage, data: bytes.slice(dataStart, dataStart + size), offset: dataStart });
        stages.push({ name: filename, stage, offset: dataStart, size, registers, mode: u32(shader + registerCount * 4 + 8) });
      }
      const keyCount = staticKeys + dynamicKeys;
      let keys = [];
      if (keyTable !== null && keyCount) {
        range(keyTable + programIndex * keyCount * 4, keyCount * 4);
        keys = Array.from({ length: keyCount }, (_, k) => view.getInt32(keyTable + (programIndex * keyCount + k) * 4, false));
      }
      model.programs.push({ index: programIndex, flags: u16(record), attributes: u32(record + 4), keys, stages });
    }
    metadata.models.push(model);
  }
  return { metadata, programs };
}
