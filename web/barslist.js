const ascii = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));

/** Reads the validated BARSLIST header; record and companion-file rules are unspecified. */
export function inspectBarsList(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 16 || ascii(bytes, 0, 4) !== "ARSL") {
    throw new Error("This is not a BARSLIST file (expected ARSL header).");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom = view.getUint16(4, false);
  if (bom !== 0xfeff && bom !== 0xfffe) throw new Error("BARSLIST has an invalid byte-order marker.");
  const littleEndian = bom === 0xfffe;
  const version = view.getUint16(6, littleEndian);
  const reserved = view.getUint32(8, littleEndian);
  const entryCount = view.getUint32(12, littleEndian);
  if (entryCount > 1_000_000) throw new Error("BARSLIST declares an unreasonable entry count.");
  return {
    metadata: {
      format: "BARSLIST",
      signature: "ARSL",
      version,
      byteOrder: littleEndian ? "little-endian" : "big-endian",
      reserved,
      declaredEntryCount: entryCount,
      parsedEntryCount: 0,
      recordBytes: bytes.length - 16,
      limitation: "Switch Toolbox's BARSLIST handler reads the 16-byte header but does not parse records, resolve BARS companions, extract audio, or rebuild the list.",
    },
    entries: [],
    raw: bytes.slice(),
  };
}

export function rebuildBarsList() {
  throw new Error("BARSLIST record layout and companion-file rules are unsupported; source bytes were not changed.");
}
