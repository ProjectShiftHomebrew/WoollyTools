import test from "node:test";
import assert from "node:assert/strict";
import { isPrivatePickerShortcut } from "./private-picker.js";

test("G accepts normal, uppercase and forwarded code-only keyboard events", () => {
  assert.equal(isPrivatePickerShortcut({ key: "g" }), true);
  assert.equal(isPrivatePickerShortcut({ key: "G", shiftKey: true }), true);
  assert.equal(isPrivatePickerShortcut({ code: "KeyG" }), true);
  assert.equal(isPrivatePickerShortcut({ keyCode: 71 }), true);
  assert.equal(isPrivatePickerShortcut({ key: "h" }), false);
  assert.equal(isPrivatePickerShortcut({ key: "g", repeat: true }), false);
  assert.equal(isPrivatePickerShortcut({ key: "g", ctrlKey: true }), false);
});

test("file chooser focus does not block G, while typing a password does", () => {
  assert.equal(isPrivatePickerShortcut({ key: "g", target: { tagName: "INPUT", type: "file" } }), true);
  assert.equal(isPrivatePickerShortcut({ key: "g", target: { tagName: "INPUT", type: "password" } }), false);
  assert.equal(isPrivatePickerShortcut({ key: "g", target: { tagName: "TEXTAREA" } }), false);
  assert.equal(isPrivatePickerShortcut({ key: "g", target: { tagName: "SELECT" } }), false);
  assert.equal(isPrivatePickerShortcut({ key: "g", target: { isContentEditable: true } }), false);
  assert.equal(isPrivatePickerShortcut({ key: "g", target: { isContentEditable: false } }), true);
});
