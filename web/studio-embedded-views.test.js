import assert from "node:assert/strict";
import test from "node:test";

import { createEmbeddedEditorViewCache } from "./studio-embedded-views.js";

test("embedded editors stay mounted and recover their view state after returning", () => {
  const scrollCalls = [];
  const launcher = {
    hidden: false,
    scrollIntoView: (options) => scrollCalls.push(options),
  };
  const view = { hidden: true, currentEditorValue: "preserve this" };
  const status = { textContent: "Loading…" };
  const cache = createEmbeddedEditorViewCache(launcher);

  assert.equal(cache.show("miyamoto", status), false);
  cache.register("miyamoto", view);
  assert.equal(cache.show("miyamoto", status), true);
  assert.equal(launcher.hidden, true);
  assert.equal(view.hidden, false);
  assert.equal(status.textContent, "");

  cache.hide(view);
  assert.equal(view.hidden, true);
  assert.equal(launcher.hidden, false);
  assert.equal(view.currentEditorValue, "preserve this");
  assert.deepEqual(scrollCalls, [{ behavior: "smooth", block: "start" }]);
});

