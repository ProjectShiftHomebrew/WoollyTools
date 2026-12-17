const MAX_SAMPLE_CODE_POINTS = 512;

export function layoutBffntSample(text, metadata, maxWidth = 960) {
  const texture = metadata?.texture;
  const fontInfo = metadata?.fontInfo;
  const characterMap = metadata?.characterMap;
  if (!texture || !fontInfo || !Array.isArray(characterMap)) {
    throw new TypeError("A decoded BFFNT character map and texture layout are required.");
  }
  const cellWidth = Number(texture.cellWidth);
  const cellHeight = Number(texture.cellHeight);
  const cellsPerRow = Number(texture.cellsPerRow);
  const cellsPerColumn = Number(texture.cellsPerColumn);
  const sheetCount = Number(texture.sheetCount);
  const sheetWidth = Number(texture.sheetWidth);
  const sheetHeight = Number(texture.sheetHeight);
  const sheetCapacity = cellsPerRow * cellsPerColumn;
  if (![cellWidth, cellHeight, cellsPerRow, cellsPerColumn, sheetCount, sheetCapacity, sheetWidth, sheetHeight]
    .every(Number.isSafeInteger) ||
    cellWidth < 1 || cellHeight < 1 || cellsPerRow < 1 || cellsPerColumn < 1 ||
    sheetCount < 1 || sheetCapacity < 1 ||
    sheetWidth < cellWidth * cellsPerRow || sheetHeight < cellHeight * cellsPerColumn) {
    throw new Error("The BFFNT glyph-cell layout is invalid or has no texture sheets.");
  }

  const map = new Map();
  for (const row of characterMap) {
    if (Number.isInteger(row?.codePoint) && Number.isInteger(row?.glyphIndex)) {
      map.set(row.codePoint, row.glyphIndex);
    }
  }
  const widths = new Map();
  for (const row of metadata.characterWidths || []) {
    if (Number.isInteger(row?.glyphIndex)) widths.set(row.glyphIndex, row);
  }
  const fallbackGlyph = Number.isInteger(fontInfo.alterCharacterIndex) ? fontInfo.alterCharacterIndex : -1;
  const fallbackAdvance = Number(fontInfo.defaultCharacterWidth) || cellWidth;
  const lineFeed = Number(fontInfo.lineFeed) || Number(fontInfo.height) || cellHeight;
  const placements = [];
  let x = 0;
  let y = 0;
  let lineCount = 1;
  let omitted = 0;

  for (const character of Array.from(String(text ?? ""))) {
    if (placements.length + omitted >= MAX_SAMPLE_CODE_POINTS) {
      omitted += 1;
      continue;
    }
    if (character === "\n") {
      x = 0;
      y += lineFeed;
      lineCount += 1;
      continue;
    }
    if (lineCount > 4) {
      omitted += 1;
      continue;
    }
    const codePoint = character.codePointAt(0);
    let glyphIndex = map.get(codePoint);
    if (!Number.isInteger(glyphIndex) || glyphIndex < 0) glyphIndex = fallbackGlyph;
    if (!Number.isInteger(glyphIndex) || glyphIndex < 0) {
      x += fallbackAdvance;
      continue;
    }

    const metrics = widths.get(glyphIndex);
    const advance = Math.max(1, Number(metrics?.characterWidth) || fallbackAdvance);
    if (x > 0 && x + advance > maxWidth) {
      x = 0;
      y += lineFeed;
      lineCount += 1;
    }
    if (lineCount > 4) {
      omitted += 1;
      continue;
    }
    const sheetIndex = Math.floor(glyphIndex / sheetCapacity);
    const cellIndex = glyphIndex % sheetCapacity;
    if (sheetIndex < sheetCount) {
      placements.push({
        character,
        glyphIndex,
        sheetIndex,
        sourceX: (cellIndex % cellsPerRow) * cellWidth,
        sourceY: Math.floor(cellIndex / cellsPerRow) * cellHeight,
        sourceWidth: cellWidth,
        sourceHeight: cellHeight,
        x: x + (Number(metrics?.left) || 0),
        y,
        advance,
      });
    } else {
      omitted += 1;
    }
    x += advance;
  }

  return {
    placements,
    width: Math.max(1, Math.min(maxWidth, ...placements.map((item) => item.x + item.advance))),
    height: Math.max(cellHeight, Math.min(4, lineCount) * lineFeed),
    omitted,
    truncated: omitted > 0 || lineCount > 4,
  };
}
