import assert from "node:assert/strict";
import test from "node:test";

import {
  getMiyamotoSpriteParameterDescriptors,
  readMiyamotoSpriteParameter,
  writeMiyamotoSpriteParameter,
  writeMiyamotoSpriteParameterToGroup,
} from "./miyamoto-sprite-parameters.js";

test("reads and edits a two-nybble sprite field while preserving surrounding nibbles", () => {
  const sprite = { raw: new Uint8Array(24) };
  sprite.raw[8] = 0x5a;
  sprite.raw[9] = 0xc3;
  const definition = {
    controls: [
      { kind: "value", nybble: "3-4", title: "Entrance ID" },
      { kind: "checkbox", nybble: "1", title: "High bit" },
    ],
  };
  const { parameters } = getMiyamotoSpriteParameterDescriptors(definition);
  const entrance = parameters.find((parameter) => parameter.title === "Entrance ID");
  assert.equal(readMiyamotoSpriteParameter(sprite, entrance), 0xc3);
  writeMiyamotoSpriteParameter(sprite, entrance, 0xa7);
  assert.equal(sprite.raw[9], 0xa7);
  assert.equal(sprite.raw[8], 0x5a);
  assert.throws(() => writeMiyamotoSpriteParameter(sprite, entrance, 0x10000), /0 to 255/);
});

test("sprite checkbox controls edit separate mask bits without disturbing other flags", () => {
  const sprite = { raw: new Uint8Array(24) };
  sprite.raw[8] = 0xa0;
  const { parameters } = getMiyamotoSpriteParameterDescriptors({
    controls: [
      { kind: "checkbox", nybble: "1", title: "Flag A" },
      { kind: "checkbox", nybble: "1", title: "Flag B" },
      { kind: "checkbox", nybble: "1", title: "Flag C", mask: "4" },
    ],
  });
  assert.equal(parameters.length, 3);
  const flagA = parameters.find((parameter) => parameter.title === "Flag A");
  const flagB = parameters.find((parameter) => parameter.title === "Flag B");
  const flagC = parameters.find((parameter) => parameter.title === "Flag C");
  assert.deepEqual(parameters.map((parameter) => parameter.editMask), [1, 2, 4]);
  assert.equal(readMiyamotoSpriteParameter(sprite, flagA), false);
  assert.equal(readMiyamotoSpriteParameter(sprite, flagB), true);
  assert.equal(readMiyamotoSpriteParameter(sprite, flagC), false);
  writeMiyamotoSpriteParameter(sprite, flagA, true);
  assert.equal(sprite.raw[8], 0xb0);
  writeMiyamotoSpriteParameter(sprite, flagB, false);
  assert.equal(sprite.raw[8], 0x90);
});

test("shared sprite setting edits preserve per-sprite bits and fail atomically", () => {
  const first = { raw: new Uint8Array(24) };
  const second = { raw: new Uint8Array(24) };
  first.raw[8] = 0x15;
  second.raw[8] = 0xa2;
  first.raw[9] = 0x7f;
  second.raw[9] = 0x33;
  const { parameters } = getMiyamotoSpriteParameterDescriptors({
    controls: [
      { kind: "checkbox", nybble: "1", title: "Flag A" },
      { kind: "value", nybble: "3-4", title: "Entrance ID" },
    ],
  });
  const entrance = parameters.find((parameter) => parameter.title === "Entrance ID");
  writeMiyamotoSpriteParameterToGroup([first, second], entrance, 0xc8);
  assert.deepEqual([first.raw[8], second.raw[8]], [0x15, 0xa2]);
  assert.deepEqual([first.raw[9], second.raw[9]], [0xc8, 0xc8]);
  assert.throws(() => writeMiyamotoSpriteParameterToGroup([first, second], entrance, 0x10000), /0 to 255/);
  assert.deepEqual([first.raw[9], second.raw[9]], [0xc8, 0xc8]);
});

test("sprite lists and numeric fields detect unsafe overlapping metadata", () => {
  const { parameters, unsupportedCount } = getMiyamotoSpriteParameterDescriptors({
    controls: [
      { kind: "list", nybble: "4", title: "Mode", entries: [{ value: "0", text: "A" }, { value: "3", text: "B" }] },
      { kind: "value", nybble: "4", title: "Conflicting mode" },
      { kind: "value", nybble: "5-6", title: "Movement ID" },
      { kind: "checkbox", bit: "30-32", title: "Unsupported bit field" },
    ],
  });
  assert.deepEqual(parameters.map((parameter) => parameter.title), ["Movement ID"]);
  assert.equal(unsupportedCount, 3);
});
