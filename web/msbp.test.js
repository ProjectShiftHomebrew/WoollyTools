import test from "node:test";
import assert from "node:assert/strict";
import { decodeMsbp, encodeMsbp } from "./msbp.js";

function makeMsbp({ bigEndian = false, encoding = 0 } = {}) {
  const u32 = (target, offset, value) => new DataView(target.buffer).setUint32(offset, value, !bigEndian);
  const u16 = (target, offset, value) => new DataView(target.buffer).setUint16(offset, value, !bigEndian);
  const string = (text) => {
    if (encoding === 1) {
      const bytes = new Uint8Array((text.length + 1) * 2);
      const view = new DataView(bytes.buffer);
      for (let index = 0; index < text.length; index += 1) {
        view.setUint16(index * 2, text.charCodeAt(index), false);
      }
      return bytes;
    }
    return new TextEncoder().encode(`${text}\u0000`);
  };
  const ctiText = string("Color");
  const ctiBody = new Uint8Array(8 + ctiText.length);
  u32(ctiBody, 0, 1);
  u32(ctiBody, 4, 8);
  ctiBody.set(ctiText, 8);
  const slbText = string("Default");
  const slbBody = new Uint8Array(12 + slbText.length + 2);
  u32(slbBody, 0, 1);
  u32(slbBody, 4, 1);
  u32(slbBody, 8, 12);
  slbBody.set(slbText, 12);
  u16(slbBody, 12 + slbText.length, 0x1234);
  const sections = [
    ["CTI1", ctiBody],
    ["SLB1", slbBody],
    ["ZZZ1", Uint8Array.of(9, 8, 7, 6)],
  ];
  const chunks = sections.map(([signature, body]) => {
    const chunk = new Uint8Array(Math.ceil((16 + body.length) / 16) * 16).fill(0xab);
    chunk.set(new TextEncoder().encode(signature));
    u32(chunk, 4, body.length);
    chunk.fill(0, 8, 16);
    chunk.set(body, 16);
    return chunk;
  });
  const size = 32 + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const header = new Uint8Array(32);
  header.set(new TextEncoder().encode("MsgPrjBn"));
  new DataView(header.buffer).setUint16(8, bigEndian ? 0xfeff : 0xfffe, false);
  header[12] = encoding;
  header[13] = 3;
  u16(header, 14, sections.length);
  u32(header, 18, size);
  const output = new Uint8Array(size);
  output.set(header);
  let cursor = 32;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}

function sectionBody(bytes, signature) {
  const parsed = decodeMsbp(bytes);
  const section = parsed.assets.find((entry) => entry.signature === signature);
  return section ? bytes.slice(section.offset + 16, section.offset + 16 + section.size) : null;
}

for (const { label, bigEndian, encoding } of [
  { label: "little-endian UTF-8", bigEndian: false, encoding: 0 },
  { label: "big-endian UTF-8", bigEndian: true, encoding: 0 },
  { label: "little-endian UTF-16BE strings", bigEndian: false, encoding: 1 },
]) {
  test(`rebuilds MSBP CTI1 and SLB1 text using ${label}`, () => {
    const original = makeMsbp({ bigEndian, encoding });
    const parsed = decodeMsbp(original);
    const edited = structuredClone(parsed.assets);
    edited[0].strings[0].text = "Palette";
    edited[1].groups[0].texts[0].text = "Modern";
    const rebuilt = encodeMsbp(original, edited);
    const result = decodeMsbp(rebuilt);
    assert.equal(result.metadata.byteOrder, parsed.metadata.byteOrder);
    assert.equal(result.metadata.encoding, parsed.metadata.encoding);
    assert.equal(result.assets[0].strings[0].text, "Palette");
    assert.equal(result.assets[1].groups[0].texts[0].text, "Modern");
    assert.equal(result.assets[1].groups[0].texts[0].unknown, 0x1234);
    assert.deepEqual(sectionBody(rebuilt, "ZZZ1"), sectionBody(original, "ZZZ1"));
    assert.equal(new DataView(rebuilt.buffer).getUint32(18, !bigEndian), rebuilt.length);
  });
}

test("MSBP returns an identical copy when no supported strings changed", () => {
  const original = makeMsbp();
  const parsed = decodeMsbp(original);
  assert.deepEqual(encodeMsbp(original, parsed.assets), original);
});

test("MSBP refuses changes to section order, string indexes, counts, and SLB metadata", () => {
  const original = makeMsbp();
  const parsed = decodeMsbp(original);
  const moved = structuredClone(parsed.assets);
  moved[0].strings[0].index = 2;
  assert.throws(() => encodeMsbp(original, moved), /order and source offsets/);
  const countChanged = structuredClone(parsed.assets);
  countChanged[0].strings.push({ index: 1, offset: 0, text: "extra" });
  assert.throws(() => encodeMsbp(original, countChanged), /string count cannot change/);
  const metadataChanged = structuredClone(parsed.assets);
  metadataChanged[1].groups[0].texts[0].unknown++;
  assert.throws(() => encodeMsbp(original, metadataChanged), /unknown entry metadata/);
  assert.throws(() => encodeMsbp(original, [...parsed.assets].reverse()), /section order/);
});
