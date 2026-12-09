import assert from "node:assert/strict";
import test from "node:test";

import { createSwitchArchiveHistory } from "./switch-toolbox-history.js";

test("archive history retains byte references, bounds states, and supports undo-redo", () => {
  const history = createSwitchArchiveHistory(3);
  const bytes = Uint8Array.of(1, 2, 3);
  history.reset({ path: "file.bin", data: bytes });
  history.push({ path: "renamed.bin", data: bytes });
  assert.equal(history.move(-1).data, bytes);
  assert.equal(history.canRedo, true);
  assert.equal(history.move(1).path, "renamed.bin");
  history.push({ path: "third.bin", data: bytes });
  history.push({ path: "fourth.bin", data: bytes });
  assert.equal(history.move(-1).path, "third.bin");
  assert.equal(history.move(-1).path, "renamed.bin");
  assert.equal(history.move(-1), null);
});

test("new archive edits after undo discard redo states", () => {
  const history = createSwitchArchiveHistory();
  history.reset({ value: 0 });
  history.push({ value: 1 });
  history.push({ value: 2 });
  history.move(-1);
  history.push({ value: 3 });
  assert.equal(history.canRedo, false);
  assert.equal(history.move(-1).value, 1);
});

test("drops old byte buffers rather than exceeding the undo memory budget", () => {
  const history = createSwitchArchiveHistory(10, 2);
  history.reset([{ path: "large.bin", data: Uint8Array.of(1, 2, 3) }]);
  const result = history.push([{ path: "large.bin", data: Uint8Array.of(4, 5, 6) }]);
  assert.equal(result.prunedForMemory, true);
  assert.equal(history.canUndo, false);
  assert.equal(history.move(-1), null);
});
