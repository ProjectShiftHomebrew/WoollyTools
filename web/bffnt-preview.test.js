import assert from "node:assert/strict";
import test from "node:test";

import { layoutBffntSample } from "./bffnt-preview.js";

const metadata = {
  fontInfo: { height: 8, lineFeed: 10, alterCharacterIndex: 2, defaultCharacterWidth: 5 },
  texture: {
    cellWidth: 4, cellHeight: 6, cellsPerRow: 2, cellsPerColumn: 2,
    sheetCount: 2, sheetWidth: 8, sheetHeight: 12,
  },
  characterMap: [
    { codePoint: 65, glyphIndex: 0 },
    { codePoint: 66, glyphIndex: 4 },
    { codePoint: 67, glyphIndex: -1 },
  ],
  characterWidths: [
    { glyphIndex: 0, left: -1, glyphWidth: 3, characterWidth: 5 },
    { glyphIndex: 2, left: 0, glyphWidth: 4, characterWidth: 6 },
    { glyphIndex: 4, left: 1, glyphWidth: 4, characterWidth: 7 },
  ],
};

test("BFFNT preview maps Unicode characters to cells across texture sheets", () => {
  const result = layoutBffntSample("AB", metadata);
  assert.deepEqual(result.placements.map(({ glyphIndex, sheetIndex, sourceX, sourceY, x, advance }) => ({
    glyphIndex, sheetIndex, sourceX, sourceY, x, advance,
  })), [
    { glyphIndex: 0, sheetIndex: 0, sourceX: 0, sourceY: 0, x: -1, advance: 5 },
    { glyphIndex: 4, sheetIndex: 1, sourceX: 0, sourceY: 0, x: 6, advance: 7 },
  ]);
});

test("BFFNT preview uses the alternate glyph for unmapped and missing mappings", () => {
  const result = layoutBffntSample("C?", metadata);
  assert.deepEqual(result.placements.map(({ glyphIndex }) => glyphIndex), [2, 2]);
  assert.equal(result.placements[1].x, 6);
});

test("BFFNT preview wraps lines and caps rendered code points", () => {
  const wrapped = layoutBffntSample("AAAA", metadata, 9);
  assert.equal(wrapped.placements[0].y, 0);
  assert.equal(wrapped.placements[1].y, 10);
  const lineCapped = layoutBffntSample("A\nA\nA\nA\nA", metadata);
  assert.equal(lineCapped.placements.length, 4);
  assert.equal(lineCapped.truncated, true);
  const capped = layoutBffntSample("A".repeat(600), metadata);
  assert.equal(capped.placements.length, 512);
  assert.equal(capped.truncated, true);
});

test("BFFNT preview rejects malformed sheet layouts", () => {
  assert.throws(() => layoutBffntSample("A", {
    ...metadata,
    texture: { ...metadata.texture, cellsPerRow: 0 },
  }), /layout is invalid/);
  assert.throws(() => layoutBffntSample("A", {
    ...metadata,
    texture: { ...metadata.texture, sheetWidth: 7 },
  }), /layout is invalid/);
});
