import assert from "node:assert/strict";
import test from "node:test";

import {
  addGfaEntries,
  replaceGfaEntries,
  createGfaEntryPaths,
  removeGfaEntries,
  removeGfaEntry,
  renameGfaEntry,
  renameGfaEntries,
} from "./merino-gfa-edits.js";

test("renames a GFA entry while preserving its bytes", () => {
  const entry = { name: "content/old.mapbin", data: Uint8Array.of(1, 2) };
  const entries = [entry];
  renameGfaEntry(entries, entry, "content/new.mapbin");
  assert.equal(entry.name, "content/new.mapbin");
  assert.deepEqual([...entry.data], [1, 2]);
});

test("batch-renames filtered GFA paths atomically and preserves entry data", () => {
  const first = { name: "content/old/one.bin", data: Uint8Array.of(1) };
  const second = { name: "content/old/sub/two.bin", data: Uint8Array.of(2) };
  const unrelated = { name: "content/new/one.bin", data: Uint8Array.of(3) };
  const entries = [first, second, unrelated];
  assert.deepEqual(renameGfaEntries(entries, [first, second], "content/old/", "mods/new/"), [first, second]);
  assert.deepEqual(entries.map((entry) => entry.name), [
    "mods/new/one.bin",
    "mods/new/sub/two.bin",
    "content/new/one.bin",
  ]);
  assert.deepEqual([...first.data], [1]);

  const before = entries.map((entry) => entry.name);
  assert.throws(() => renameGfaEntries(entries, [first], "mods/new", "content/new"), /already exists/i);
  assert.deepEqual(entries.map((entry) => entry.name), before);
  assert.throws(() => renameGfaEntries(entries, [unrelated], "wrong", "renamed"), /not inside/i);
});

test("adds GFA files atomically and rejects duplicate paths", () => {
  const entries = [{ name: "content/original.bin", data: Uint8Array.of(1) }];
  assert.throws(() => addGfaEntries(entries, [
    { name: "content/new.bin", data: Uint8Array.of(2) },
    { name: "content/ORIGINAL.bin", data: Uint8Array.of(3) },
  ]), /already exists at or conflicts/i);
  assert.throws(() => addGfaEntries(entries, [
    { name: "content", data: Uint8Array.of(4) },
  ]), /conflicts with existing GFA contents/i);
  assert.equal(entries.length, 1);
  const added = addGfaEntries(entries, [{ name: "content/new.bin", data: Uint8Array.of(2) }]);
  assert.equal(added[0].name, "content/new.bin");
  assert.deepEqual([...added[0].data], [2]);
});

test("replaces matching GFA files atomically without changing entry paths", () => {
  const first = { name: "content/one.bin", data: Uint8Array.of(1) };
  const second = { name: "content/two.bin", data: Uint8Array.of(2) };
  const entries = [first, second];
  assert.deepEqual(replaceGfaEntries(entries, [
    { name: "content/ONE.bin", data: Uint8Array.of(9) },
    { name: "content/two.bin", data: Uint8Array.of(8, 7) },
  ]), [first, second]);
  assert.deepEqual([...first.data], [9]);
  assert.deepEqual([...second.data], [8, 7]);
  assert.deepEqual(entries.map((entry) => entry.name), ["content/one.bin", "content/two.bin"]);

  const before = entries.map((entry) => entry.data);
  assert.throws(() => replaceGfaEntries(entries, [
    { name: "content/one.bin", data: Uint8Array.of(3) },
    { name: "content/missing.bin", data: Uint8Array.of(4) },
  ]), /no GFA entry exists/i);
  assert.deepEqual(entries.map((entry) => entry.data), before);
});

test("preserves paths inside selected folders when planning GFA additions", () => {
  const files = [
    { name: "one.bin", webkitRelativePath: "chosen/content/one.bin" },
    { name: "two.bin", webkitRelativePath: "chosen/assets/two.bin" },
  ];
  assert.deepEqual(createGfaEntryPaths(files), ["content/one.bin", "assets/two.bin"]);
  assert.deepEqual(createGfaEntryPaths(files, "mods/custom/"), [
    "mods/custom/content/one.bin",
    "mods/custom/assets/two.bin",
  ]);
  assert.throws(() => createGfaEntryPaths([{ name: "lost.bin", webkitRelativePath: "chosen/" }]), /relative path/i);
});

test("rejects unsafe GFA paths", () => {
  const entry = { name: "content/file.bin", data: Uint8Array.of(1) };
  assert.throws(() => renameGfaEntry([entry], entry, "../outside.bin"), /cannot contain/i);
  assert.throws(() => addGfaEntries([], [{ name: "/absolute.bin", data: new Uint8Array() }]), /safe relative/i);
  assert.throws(() => addGfaEntries([], [{ name: "C:\\outside.bin", data: new Uint8Array() }]), /safe relative/i);
});

test("removes only the selected GFA entry", () => {
  const first = { name: "a.bin", data: Uint8Array.of(1) };
  const second = { name: "b.bin", data: Uint8Array.of(2) };
  const entries = [first, second];
  assert.equal(removeGfaEntry(entries, first), first);
  assert.deepEqual(entries, [second]);
});

test("removes a selected GFA batch after validating every reference", () => {
  const first = { name: "one.bin", data: new Uint8Array([1]) };
  const second = { name: "two.bin", data: new Uint8Array([2]) };
  const third = { name: "three.bin", data: new Uint8Array([3]) };
  const entries = [first, second, third];
  assert.deepEqual(removeGfaEntries(entries, [first, third]), [first, third]);
  assert.deepEqual(entries, [second]);

  const before = [...entries];
  assert.throws(() => removeGfaEntries(entries, [second, first]), /unique entry/i);
  assert.deepEqual(entries, before);
  assert.throws(() => removeGfaEntries(entries, [second, second]), /unique entry/i);
  assert.deepEqual(entries, before);
});
