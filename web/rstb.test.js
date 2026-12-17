import assert from "node:assert/strict";
import test from "node:test";
import {
  patchResourceSizeTable,
  readResourceSizeTable,
  resourceKeyForPath,
  setResourceSize,
  writeResourceSizeTable,
} from "./rstb.js";

for (const littleEndian of [false, true]) {
  test(`RSTB sorted serialization, parse and size update (${littleEndian ? "LE" : "BE"})`, () => {
    const table = { kind: "RSTB", littleEndian, stringSize: 128, crcEntries: new Map(), nameEntries: new Map() };
    setResourceSize(table, "Stage/MainStage.szs", 0x5000);
    setResourceSize(table, "Pack/Bootup.pack", 0x3000);
    const bytes = writeResourceSizeTable(table);
    const parsed = readResourceSizeTable(bytes);
    assert.equal(parsed.littleEndian, littleEndian);
    assert.equal(parsed.crcEntries.size, 2);
    const result = patchResourceSizeTable(parsed, [{ relativePath: "content/Stage/MainStage.szs", originalSize: 0x2000, newSize: 0x6000 }]);
    assert.equal(result.report[0].status, "updated");
    assert.ok(result.report[0].value >= 0x6000);
    assert.deepEqual(readResourceSizeTable(writeResourceSizeTable(result.table)).crcEntries, result.table.crcEntries);
  });
}

test("resource path key strips dump and compression wrappers", () => {
  assert.equal(resourceKeyForPath("content/romfs/Stage/MainStage.szs"), "Stage/MainStage.szs");
});

test("RESTBL names, version, and allocation updates survive serialization", () => {
  const table = {
    kind: "RESTBL",
    littleEndian: true,
    version: 3,
    stringSize: 32,
    crcEntries: new Map([[0x12345678, 0x2000]]),
    nameEntries: new Map([["Stage/MainStage.szs", 0x3000]]),
  };
  const parsed = readResourceSizeTable(writeResourceSizeTable(table));
  assert.equal(parsed.kind, "RESTBL");
  assert.equal(parsed.version, 3);
  assert.equal(parsed.nameEntries.get("Stage/MainStage.szs"), 0x3000);
  assert.equal(parsed.crcEntries.get(0x12345678), 0x2000);

  const result = patchResourceSizeTable(parsed, [{
    relativePath: "romfs/Stage/MainStage.szs",
    originalSize: 0x2000,
    newSize: 0x6000,
  }]);
  const roundTrip = readResourceSizeTable(writeResourceSizeTable(result.table));
  assert.equal(result.report[0].status, "updated");
  assert.ok(roundTrip.nameEntries.get("Stage/MainStage.szs") >= 0x6000);
  assert.equal(roundTrip.version, 3);
});
