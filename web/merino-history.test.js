import assert from "node:assert/strict";
import test from "node:test";

import { createMerinoHistory } from "./merino-history.js";

test("tracks undo and redo without cloning file byte buffers", () => {
  const history = createMerinoHistory();
  const bytes = Uint8Array.of(1, 2, 3);
  const initial = { entries: [{ name: "a.bin", data: bytes }] };
  history.reset(initial);
  history.push({ entries: [{ name: "renamed.bin", data: bytes }] });
  assert.equal(history.canUndo, true);
  assert.equal(history.moveTo(0).entries[0].data, bytes);
  assert.equal(history.canRedo, true);
  assert.equal(history.moveTo(1).entries[0].name, "renamed.bin");
});

test("a new edit after undo discards the redo branch and bounds retained snapshots", () => {
  const history = createMerinoHistory(3);
  history.reset({ value: 0 });
  history.push({ value: 1 });
  history.push({ value: 2 });
  history.moveTo(1);
  history.push({ value: 3 });
  assert.equal(history.canRedo, false);
  history.push({ value: 4 });
  assert.equal(history.length, 3);
  assert.equal(history.moveTo(0).value, 1);
});
