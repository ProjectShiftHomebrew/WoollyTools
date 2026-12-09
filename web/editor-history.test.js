import assert from "node:assert/strict";
import test from "node:test";

import { createEditorHistory } from "./editor-history.js";

test("editor history restores independent snapshots including typed arrays", () => {
  const history = createEditorHistory();
  const source = { areas: [{ objects: [{ x: 1 }], raw: new Uint8Array([7, 8]) }] };
  history.reset(source);
  source.areas[0].objects[0].x = 2;
  source.areas[0].raw[0] = 0;
  history.push(source);

  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);
  const original = history.moveTo(0);
  assert.equal(original.areas[0].objects[0].x, 1);
  assert.deepEqual([...original.areas[0].raw], [7, 8]);
  assert.equal(history.canRedo, true);
  assert.equal(history.moveTo(1).areas[0].objects[0].x, 2);
});

test("editor history discards redo states after a new branch", () => {
  const history = createEditorHistory();
  history.reset({ value: 0 });
  history.push({ value: 1 });
  history.push({ value: 2 });
  history.moveTo(0);
  history.push({ value: 3 });

  assert.equal(history.length, 2);
  assert.equal(history.canRedo, false);
  assert.equal(history.moveTo(1).value, 3);
});

test("editor history caps retained snapshots", () => {
  const history = createEditorHistory(3);
  history.reset({ value: 0 });
  for (let value = 1; value <= 4; value += 1) history.push({ value });

  assert.equal(history.length, 3);
  assert.equal(history.index, 2);
  assert.equal(history.moveTo(0).value, 2);
});
