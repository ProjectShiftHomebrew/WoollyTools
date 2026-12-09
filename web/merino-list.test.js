import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";

import {
  createMerinoFilteredZip,
  getMerinoEntryPage,
  getMerinoFilteredEntries,
  normalizeMerinoZipPath,
} from "./merino-list.js";

const entries = Array.from({ length: 12 }, (_, index) => ({ name: `content/level${index}.mapbin` }));

test("Merino archive list pages entries without dropping the next-page boundary", () => {
  const first = getMerinoEntryPage(entries, "", 0, 5);
  const second = getMerinoEntryPage(entries, "", first.nextOffset, 5);
  const final = getMerinoEntryPage(entries, "", second.nextOffset, 5);

  assert.equal(first.total, 12);
  assert.deepEqual(first.visible.map((entry) => entry.name), entries.slice(0, 5).map((entry) => entry.name));
  assert.deepEqual(second.visible.map((entry) => entry.name), entries.slice(5, 10).map((entry) => entry.name));
  assert.deepEqual(final.visible.map((entry) => entry.name), entries.slice(10).map((entry) => entry.name));
  assert.equal(final.hasMore, false);
});

test("Merino archive list filtering is case-insensitive and starts from the requested offset", () => {
  const result = getMerinoEntryPage(entries, "LEVEL1", 1, 3);
  assert.deepEqual(result.visible.map((entry) => entry.name), [
    "content/level10.mapbin",
    "content/level11.mapbin",
  ]);
  assert.equal(result.total, 3);
});

test("Merino archive list rejects invalid offsets and page sizes", () => {
  assert.throws(() => getMerinoEntryPage(entries, "", -1), /offset/i);
  assert.throws(() => getMerinoEntryPage(entries, "", 0, 0), /page size/i);
  assert.throws(() => getMerinoEntryPage(entries, "", 0, 2001), /page size/i);
});

test("Merino filtered archive export includes every matching entry, not only the visible page", () => {
  const matches = getMerinoFilteredEntries(entries, "LEVEL");
  assert.equal(matches.length, entries.length);
  assert.equal(getMerinoEntryPage(entries, "LEVEL", 0, 5).visible.length, 5);
});

test("Merino ZIP paths preserve folders and reject traversal or absolute paths", () => {
  assert.equal(normalizeMerinoZipPath("content\\world\\level.mapbin"), "content/world/level.mapbin");
  assert.throws(() => normalizeMerinoZipPath("../outside"), /unsafe/i);
  assert.throws(() => normalizeMerinoZipPath("/absolute/file"), /unsafe/i);
  assert.throws(() => normalizeMerinoZipPath("C:\\outside"), /unsafe/i);
});

test("Merino filtered ZIP export keeps matching paths and file bytes intact", async () => {
  const source = [
    { name: "content/world1/level.mapbin", data: Uint8Array.from([0, 17, 255]) },
    { name: "content/world2/level.mapbin", data: Uint8Array.from([4, 5]) },
    { name: "content/ui/title.bflim", data: Uint8Array.from([99]) },
  ];
  const bytes = await createMerinoFilteredZip(source, "world");
  const rebuilt = await JSZip.loadAsync(bytes);
  assert.deepEqual(Object.keys(rebuilt.files).sort(), [
    "content/",
    "content/world1/",
    "content/world1/level.mapbin",
    "content/world2/",
    "content/world2/level.mapbin",
  ]);
  assert.deepEqual(
    [...await rebuilt.file("content/world1/level.mapbin").async("uint8array")],
    [0, 17, 255],
  );
  assert.deepEqual(
    [...await rebuilt.file("content/world2/level.mapbin").async("uint8array")],
    [4, 5],
  );
});

test("Merino filtered ZIP export refuses duplicate normalized paths and empty filters", async () => {
  await assert.rejects(
    createMerinoFilteredZip([
      { name: "content\\same.bin", data: Uint8Array.of(1) },
      { name: "content/same.bin", data: Uint8Array.of(2) },
    ]),
    /duplicate/i,
  );
  await assert.rejects(createMerinoFilteredZip(entries, "no-match"), /no GFA files/i);
});
