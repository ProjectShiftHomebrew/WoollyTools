import assert from "node:assert/strict";
import test from "node:test";

import { bcsvToCsv, crc32, isBcsv, readBcsv, writeBcsv } from "./bcsv.js";

const COLUMNS = [
  ["UniqueID u16", 0, 2], ["BeforeDays u8", 2, 1], ["PosterItemID s16", 4, 2],
  ["BaseColorR f32", 8, 4], ["BuoyLv.hshCstringRef", 12, 4], ["MSLabel string32", 16, 32],
  [0x12345678, 48, 4], [0x9abcdef0, 52, 4],
];
const ROW_SIZE = 56;

function sample(withVscb = true) {
  const rows = [
    [7, 3, -5, 0.5, 0xdeadbeef, "Label_A", 1.25, 42],
    [8, 255, 1200, -2.75, 0x01020304, "Longer label B", -0.0001, -7],
  ];
  const tableOffset = withVscb ? 28 : 12;
  const dataOffset = tableOffset + COLUMNS.length * 8;
  const bytes = new Uint8Array(dataOffset + rows.length * ROW_SIZE + 4);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, rows.length, true);
  view.setUint32(4, ROW_SIZE, true);
  view.setUint16(8, COLUMNS.length, true);
  if (withVscb) {
    bytes[10] = 1;
    bytes.set(new TextEncoder().encode("VSCB"), 12);
    view.setUint32(16, 100000, true);
  }
  COLUMNS.forEach(([name, offset], index) => {
    view.setUint32(tableOffset + index * 8, typeof name === "number" ? name : crc32(name), true);
    view.setUint32(tableOffset + index * 8 + 4, offset, true);
  });
  rows.forEach((row, index) => {
    const base = dataOffset + index * ROW_SIZE;
    view.setUint16(base, row[0], true);
    view.setUint8(base + 2, row[1]);
    bytes[base + 3] = 0xaa; // padding byte that no column covers
    view.setInt16(base + 4, row[2], true);
    view.setFloat32(base + 8, row[3], true);
    view.setUint32(base + 12, row[4], true);
    bytes.set(new TextEncoder().encode(row[5]), base + 16);
    view.setFloat32(base + 48, row[6], true);
    view.setInt32(base + 52, row[7], true);
  });
  bytes.set([1, 2, 3, 4], bytes.length - 4); // trailing bytes after the table
  return bytes;
}

test("CRC32 matches the standard check value", () => {
  assert.equal(crc32("123456789"), 0xcbf43926);
});

test("BCSV reader names columns from the Switch Toolbox hash list and types them", () => {
  for (const withVscb of [true, false]) {
    const bytes = sample(withVscb);
    assert.equal(isBcsv(bytes, "x.bin"), withVscb);
    const parsed = readBcsv(bytes);
    assert.deepEqual(parsed.columns.map((column) => [column.key, column.type]), [
      ["UniqueID", "u16"], ["BeforeDays", "u8"], ["PosterItemID", "s16"], ["BaseColorR", "f32"],
      ["BuoyLv", "hash"], ["MSLabel", "string"], ["0x12345678", "f32"], ["0x9abcdef0", "s32"],
    ]);
    assert.deepEqual(parsed.rows[1], {
      UniqueID: 8, BeforeDays: 255, PosterItemID: 1200, BaseColorR: -2.75, BuoyLv: "0x01020304",
      MSLabel: "Longer label B", "0x12345678": Math.fround(-0.0001), "0x9abcdef0": -7,
    });
  }
});

test("BCSV writer is byte-identical when nothing changes and keeps unknown bytes", () => {
  const bytes = sample();
  const parsed = readBcsv(bytes);
  assert.deepEqual(writeBcsv(bytes, parsed, parsed.rows), bytes);
  const json = JSON.parse(JSON.stringify(parsed.rows));
  json[0].MSLabel = "Edited";
  json[0].BeforeDays = "9";
  json.push({ ...json[1], UniqueID: 9 });
  const rebuilt = writeBcsv(bytes, parsed, json);
  const reopened = readBcsv(rebuilt);
  assert.equal(reopened.rowCount, 3);
  assert.equal(reopened.rows[0].MSLabel, "Edited");
  assert.equal(reopened.rows[0].BeforeDays, 9);
  assert.equal(reopened.rows[2].UniqueID, 9);
  assert.equal(rebuilt[parsed.dataOffset + 3], 0xaa);
  assert.deepEqual([...rebuilt.subarray(-4)], [1, 2, 3, 4]);
  assert.match(bcsvToCsv(reopened), /^UniqueID,BeforeDays,/);
});

test("BCSV writer rejects out-of-range values and oversized strings", () => {
  const bytes = sample();
  const parsed = readBcsv(bytes);
  assert.throws(() => writeBcsv(bytes, parsed, [{ ...parsed.rows[0], BeforeDays: 256 }]), /0 to 255/);
  assert.throws(() => writeBcsv(bytes, parsed, [{ ...parsed.rows[0], MSLabel: "x".repeat(33) }]), /holds 32/);
  assert.throws(() => writeBcsv(bytes, parsed, [{ ...parsed.rows[0], Missing: 1 }]), /unknown column/);
  assert.throws(() => readBcsv(bytes.subarray(0, 60)), /do not fit|truncated/);
});
