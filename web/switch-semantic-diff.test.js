import assert from "node:assert/strict";
import test from "node:test";

import { diffArchiveEntries, diffStructuredValues, diffSwitchAnalyses } from "./switch-semantic-diff.js";

test("semantic archive diff reports paths added, removed, and modified", () => {
  const result = diffArchiveEntries(
    [
      { path: "keep.bin", data: Uint8Array.of(1, 2) },
      { path: "edit/value.bin", data: Uint8Array.of(3, 4) },
      { path: "delete.bin", data: Uint8Array.of(5) },
    ],
    [
      { path: "keep.bin", data: Uint8Array.of(1, 2) },
      { path: "edit/value.bin", data: Uint8Array.of(3, 9, 4) },
      { path: "new.bin", data: Uint8Array.of(6) },
    ],
  );
  assert.deepEqual(result.changes, [
    { type: "removed", path: "delete.bin", beforeBytes: 1 },
    { type: "modified", path: "edit/value.bin", beforeBytes: 2, afterBytes: 3 },
    { type: "added", path: "new.bin", afterBytes: 1 },
  ]);
});

test("structured semantic diff reports logical JSON paths and before-after values", () => {
  const result = diffStructuredValues(
    { player: { speed: 5, enabled: true }, items: ["seed", "leaf"] },
    { player: { speed: 10 }, items: ["seed", "leaf", "flower"], added: null },
  );
  assert.deepEqual(result.changes, [
    { type: "added", path: "$.added", after: null },
    { type: "added", path: "$.items[2]", after: "flower" },
    { type: "removed", path: "$.player.enabled", before: true },
    { type: "changed", path: "$.player.speed", before: 5, after: 10 },
  ]);
});

test("semantic diff stays capped and rejects ambiguous archive paths", () => {
  const capped = diffStructuredValues({ a: 1, b: 2 }, { a: 3, b: 4 }, 1);
  assert.equal(capped.changes.length, 1);
  assert.equal(capped.truncated, true);
  assert.equal(diffArchiveEntries(
    [{ path: "same.bin", data: Uint8Array.of(1) }, { path: "same.bin", data: Uint8Array.of(2) }],
    [],
  ), null);
  assert.equal(diffSwitchAnalyses({ format: "raw" }, { format: "raw" }), null);
});

test("structured diff escapes property names and validates archive diff limits", () => {
  const result = diffStructuredValues({ "player.speed": 5, "items[0]": "old" }, { "player.speed": 10, "items[0]": "new" });
  assert.deepEqual(result.changes, [
    { type: "changed", path: '$["items[0]"]', before: "old", after: "new" },
    { type: "changed", path: '$["player.speed"]', before: 5, after: 10 },
  ]);
  assert.throws(() => diffArchiveEntries([], [], 0), /positive integer/i);
  assert.throws(() => diffArchiveEntries([], [], -1), /positive integer/i);
});
