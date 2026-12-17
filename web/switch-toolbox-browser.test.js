import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  appendMsbtMessage,
  createBatchExportArchive,
  createBatchExportReport,
  decodeBsonBinaryBase64,
  decodeAllBfresTexturePngs,
  decodeBfresTexturePng,
  replaceBsonBinaryValue,
  inspectSwitchFile,
  listBsonBinaryValues,
  readSwitchNodeBytes,
  rebuildBsonJson,
  setSwitchToolboxBsonRuntime,
  setSwitchToolboxGtxConverter,
  normalizeSwitchDownloadFilename,
  triggerSwitchDownload,
} from "./switch-toolbox-browser.js";
import { encodeByaml } from "./byaml.js";

import { readFile } from "node:fs/promises";

function makeTestRomFs(fileName = "f") {
  const bytes = new Uint8Array(0x200);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("IVFC"), 0);
  view.setUint32(4, 0x10000, true);
  view.setUint32(0x1c, 4, true);
  const encodedName = new TextEncoder().encode(fileName);
  const fileMetadataSize = 0x20 + encodedName.length * 2;
  const fileDataOffset = Math.ceil((0x60 + fileMetadataSize) / 0x10) * 0x10;
  const level3 = 0x60;
  view.setUint32(level3, 0x28, true);
  view.setUint32(level3 + 0x0c, 0x28, true);
  view.setUint32(level3 + 0x10, 0x32, true);
  view.setUint32(level3 + 0x1c, 0x60, true);
  view.setUint32(level3 + 0x20, fileMetadataSize, true);
  view.setUint32(level3 + 0x24, fileDataOffset, true);

  const directory = level3 + 0x28;
  view.setUint32(directory + 8, 0x18, true);
  view.setUint32(directory + 0x0c, 0xffffffff, true);
  view.setUint32(directory + 0x14, 0, true);
  view.setUint32(directory + 0x18 + 4, 0xffffffff, true);
  view.setUint32(directory + 0x18 + 8, 0xffffffff, true);
  view.setUint32(directory + 0x18 + 0x0c, 0, true);
  view.setUint32(directory + 0x18 + 0x14, 2, true);
  bytes.set(new TextEncoder().encode("d\u0000"), directory + 0x18 + 0x18);

  const file = level3 + 0x60;
  view.setUint32(file, 0x18, true);
  view.setUint32(file + 4, 0xffffffff, true);
  view.setBigUint64(file + 8, 0n, true);
  view.setBigUint64(file + 0x10, 1n, true);
  view.setUint32(file + 0x18, 0xffffffff, true);
  view.setUint32(file + 0x1c, encodedName.length * 2, true);
  for (let index = 0; index < encodedName.length; index += 1) {
    bytes[file + 0x20 + index * 2] = encodedName[index];
  }
  bytes[level3 + fileDataOffset] = 0x5a;
  return bytes;
}

function makeTestNcch({ encrypted = false } = {}) {
  const bytes = new Uint8Array(0x400);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("NCCH"), 0x100);
  view.setUint32(0x104, 2, true);
  view.setBigUint64(0x108, 0x1234n, true);
  view.setBigUint64(0x118, 0x5678n, true);
  bytes[0x18f] = encrypted ? 0 : 0x04;
  view.setUint32(0x1b0, 1, true);
  view.setUint32(0x1b4, 1, true);
  bytes.set(makeTestRomFs(), 0x200);
  return bytes;
}

function makeTestExeFs(files = [{ name: "code", data: [0x31, 0x32] }]) {
  const bytes = new Uint8Array(0x400);
  const data = [];
  const view = new DataView(bytes.buffer);
  for (const [index, file] of files.entries()) {
    const record = index * 0x10;
    bytes.set(new TextEncoder().encode(file.name), record);
    view.setUint32(record + 8, data.length, true);
    view.setUint32(record + 0x0c, file.data.length, true);
    data.push(...file.data);
  }
  bytes.set(data, 0x200);
  return bytes;
}

function makeTestNcchWithExeFs(exefs = makeTestExeFs(), { encrypted = false } = {}) {
  const bytes = new Uint8Array(0x800);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("NCCH"), 0x100);
  view.setUint32(0x104, bytes.length / 0x200, true);
  view.setBigUint64(0x108, 0x1234n, true);
  view.setBigUint64(0x118, 0x5678n, true);
  bytes[0x18f] = encrypted ? 0 : 0x04;
  view.setUint32(0x1a0, 1, true);
  view.setUint32(0x1a4, exefs.length / 0x200, true);
  view.setUint32(0x1b0, 3, true);
  view.setUint32(0x1b4, 1, true);
  bytes.set(exefs, 0x200);
  bytes.set(makeTestRomFs(), 0x600);
  return bytes;
}

function makeTestNcsd(ncch = makeTestNcch()) {
  const bytes = new Uint8Array(0x200 + ncch.length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("NCSD"), 0x100);
  view.setUint32(0x104, bytes.length / 0x200, true);
  view.setUint32(0x120, 1, true);
  view.setUint32(0x124, ncch.length / 0x200, true);
  bytes.set(ncch, 0x200);
  return bytes;
}

test("supported export families keep safe source-based download filenames", () => {
  const syntheticExports = [
    ["rebuilt archive", "fixture/world.rebuilt.arc", "world.rebuilt.arc"],
    ["original resource", "fixture/world.bfres", "world.bfres"],
    ["JSON metadata", "fixture/world.bfres.json", "world.bfres.json"],
    ["archive contents", "fixture/world.sarc.contents.zip", "world.sarc.contents.zip"],
    ["CSV table", "fixture/dialog.csv", "dialog.csv"],
    ["edited resource", "fixture/layout.edited.bflyt", "layout.edited.bflyt"],
    ["OBJ model", "fixture/scene.mesh.obj", "scene.mesh.obj"],
    ["GLB model", "fixture/scene.mesh.glb", "scene.mesh.glb"],
    ["texture PNG", "fixture/scene.albedo.png", "scene.albedo.png"],
    ["texture batch", "fixture/scene.textures.zip", "scene.textures.zip"],
    ["decoded audio track", "fixture/music_0.wav", "music_0.wav"],
    ["decoded audio batch", "fixture/music.decoded-wav.zip", "music.decoded-wav.zip"],
    ["compression output", "fixture/world.decompressed.szs", "world.decompressed.szs"],
    ["BPS patch", "fixture/world.sarc.bps", "world.sarc.bps"],
    ["VCDIFF patch", "fixture/world.sarc.xdelta", "world.sarc.xdelta"],
  ];
  for (const [family, suppliedName, expectedName] of syntheticExports) {
    assert.equal(normalizeSwitchDownloadFilename(suppliedName), expectedName, family);
  }
  assert.equal(normalizeSwitchDownloadFilename("../fixture/bad:name?.bin"), "bad_name_.bin");
});

test("blob downloads release failed URLs, report errors, and never return a saved filename", () => {
  const revoked = [];
  const status = { dataset: {}, textContent: "" };
  let attached = false;
  const anchor = {
    download: "",
    click() { throw new Error("synthetic download failure"); },
    remove() { attached = false; },
  };
  const browser = {
    Blob: class FakeBlob {},
    URL: {
      createObjectURL() { return "blob:synthetic"; },
      revokeObjectURL(url) { revoked.push(url); },
    },
    document: {
      createElement() { return anchor; },
      body: { append() { attached = true; } },
      querySelector() { return status; },
    },
    setTimeout() {},
  };
  assert.throws(
    () => triggerSwitchDownload("fixture/should-not-save.bin", new Uint8Array([1]), undefined, browser),
    /synthetic download failure/,
  );
  assert.deepEqual(revoked, ["blob:synthetic"]);
  assert.equal(attached, false);
  assert.equal(status.dataset.state, "error");
  assert.match(status.textContent, /Download failed: synthetic download failure/);
});

test("preview cleanup runs before inspection changes and on editor unload", async () => {
  const [browserSource, workbenchSource] = await Promise.all([
    readFile(new URL("./switch-toolbox-browser.js", import.meta.url), "utf8"),
    readFile(new URL("./switch-toolbox-workbench.js", import.meta.url), "utf8"),
  ]);
  assert.match(browserSource, /async function selectNode\(node\) \{\s*clearPreview\(\);/);
  assert.match(browserSource, /audioPlayer\.pause\(\);\s*audioPlayer\.removeAttribute\("src"\);\s*audioPlayer\.load\(\);/);
  assert.match(browserSource, /window\.addEventListener\("pagehide", clearPreview/);
  assert.match(workbenchSource, /window\.addEventListener\("pagehide", revokePreview/);
  const editedDownload = browserSource.slice(
    browserSource.indexOf("async function downloadEditedResource"),
    browserSource.indexOf("function renderKclTools"),
  );
  assert.ok(
    editedDownload.indexOf("downloadBlob(name, bytes, mime)") < editedDownload.indexOf("recordProjectFile("),
    "Project edits must not be recorded until the edited download succeeds.",
  );
});

function makeTestGameCubeIso() {
  const bytes = new Uint8Array(0x492);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("GM8E01"), 0);
  bytes.set(new TextEncoder().encode("Synthetic Disc"), 0x20);
  view.setUint32(0x424, 0x440, false);
  view.setUint32(0x428, 0x40, false);
  view.setUint32(0x440, 0x01000000, false);
  view.setUint32(0x444, 0, false);
  view.setUint32(0x448, 3, false);
  view.setUint32(0x44c, 0x01000001, false);
  view.setUint32(0x450, 0, false);
  view.setUint32(0x454, 3, false);
  view.setUint32(0x458, 5, false);
  view.setUint32(0x45c, 0x490, false);
  view.setUint32(0x460, 2, false);
  bytes.set(new TextEncoder().encode("\0sub\0a.bin\0"), 0x464);
  bytes.set([0xca, 0xfe], 0x490);
  return bytes;
}

test("the browser workbench exposes FSEQ event bytes for fixed-size editing", async () => {
  const bytes = new Uint8Array(44);
  bytes.set(new TextEncoder().encode("FSEQ"), 0);
  bytes.set([0xff, 0xfe], 4);
  const view = new DataView(bytes.buffer);
  view.setUint16(6, 1, true);
  view.setUint32(12, bytes.length, true);
  bytes.set(new TextEncoder().encode("DATA"), 32);
  view.setUint32(36, 12, true);
  bytes.set([0x10, 0x22, 0x30, 0x44], 40);
  const inspected = await inspectSwitchFile(bytes, "theme.fseq");
  assert.equal(inspected.format, "FSEQ sound sequence");
  assert.equal(inspected.fseq.metadata.dataSection.codeBytes, 4);
  assert.deepEqual([...inspected.fseq.entries[0].data], [0x10, 0x22, 0x30, 0x44]);
});

test("GameCube ISO lists exact nested paths and leaves the source image unchanged", async () => {
  const source = makeTestGameCubeIso();
  const before = source.slice();
  const result = await inspectSwitchFile(source, "synthetic.iso");
  assert.equal(result.format, "GameCube ISO / GCM");
  assert.equal(result.metadata.gameId, "GM8E01");
  assert.equal(result.metadata.title, "Synthetic Disc");
  assert.deepEqual(result.entries.map((entry) => entry.path), ["sub/a.bin"]);
  assert.deepEqual([...result.entries[0].data], [0xca, 0xfe]);
  assert.equal(result.readOnly, true);
  assert.deepEqual(source, before);
});

test("GameCube ISO preserves Shift-JIS filename text in archive paths", async () => {
  const source = makeTestGameCubeIso();
  source.set([0x82, 0xa0, 0x2e, 0x62, 0x69, 0x6e, 0], 0x469);
  const result = await inspectSwitchFile(source, "synthetic.gcm");
  assert.equal(result.entries[0].path, "sub/あ.bin");
});

test("full-size GameCube images index only the header and FST before lazy file reads", async () => {
  const source = makeTestGameCubeIso();
  const header = source.slice(0, 0x430);
  const fst = source.slice(0x440, 0x480);
  const imageBytes = 700 * 1024 * 1024;
  const ranges = [];
  const file = {
    size: imageBytes,
    slice(start, end) {
      ranges.push([start, end]);
      let range;
      if (start === 0 && end === 0x430) range = header;
      else if (start === 0x440 && end === 0x480) range = fst;
      else if (start === 0x490 && end === 0x492) range = source.slice(0x490, 0x492);
      else throw new Error(`Unexpected disc read ${start}..${end}`);
      return { arrayBuffer: async () => range.slice().buffer };
    },
  };

  const result = await inspectSwitchFile(file, "large-disc.iso");
  assert.equal(result.metadata.imageBytes, imageBytes);
  assert.equal(result.readOnly, true);
  assert.deepEqual(result.entries.map(({ path, size, sourceOffset }) => [path, size, sourceOffset]), [
    ["sub/a.bin", 2, 0x490],
  ]);
  assert.equal("data" in result.entries[0], false);
  assert.deepEqual(ranges, [[0, 0x430], [0x440, 0x480]]);

  const node = {
    path: "large-disc.iso/sub/a.bin",
    lazyFileRange: { file, offset: result.entries[0].sourceOffset, size: result.entries[0].size },
    data: null,
  };
  assert.deepEqual([...await readSwitchNodeBytes(node)], [0xca, 0xfe]);
  assert.deepEqual(ranges.at(-1), [0x490, 0x492]);
});

test("GameCube ISO rejects oversized tables and files that escape the image", async () => {
  const oversized = makeTestGameCubeIso();
  new DataView(oversized.buffer).setUint32(0x448, 0xffffffff, false);
  await assert.rejects(inspectSwitchFile(oversized, "broken.iso"), /entry count is invalid/i);

  const outOfBounds = makeTestGameCubeIso();
  new DataView(outOfBounds.buffer).setUint32(0x45c, 0xffffffff, false);
  await assert.rejects(inspectSwitchFile(outOfBounds, "broken.iso"), /outside the supplied image/i);
});

test("unencrypted NCCH and NCSD list read-only RomFS files with directory paths", async () => {
  const ncch = await inspectSwitchFile(makeTestNcch(), "sample.cxi");
  assert.equal(ncch.format, "Nintendo 3DS NCCH");
  assert.equal(ncch.metadata.encryption, "none (NCCH no-crypto flag)");
  assert.deepEqual(ncch.entries.map((entry) => entry.path), ["d/f"]);
  assert.deepEqual([...ncch.entries[0].data], [0x5a]);
  assert.equal(ncch.readOnly, true);

  const ncsd = await inspectSwitchFile(makeTestNcsd(), "sample.3ds");
  assert.equal(ncsd.format, "Nintendo 3DS NCSD");
  assert.equal(ncsd.metadata.partitions[0].index, 0);
  assert.deepEqual(ncsd.entries.map((entry) => entry.path), ["d/f"]);
});

test("unencrypted NCCH and NCSD list exact read-only ExeFS files alongside RomFS", async () => {
  const source = makeTestNcchWithExeFs();
  const before = source.slice();
  const ncch = await inspectSwitchFile(source, "sample.cxi");
  assert.equal(ncch.metadata.exefs.fileCount, 1);
  assert.deepEqual(ncch.entries.map((entry) => entry.path), ["code", "d/f"]);
  assert.deepEqual([...ncch.entries[0].data], [0x31, 0x32]);
  assert.equal(ncch.readOnly, true);
  assert.deepEqual(source, before);

  const ncsd = await inspectSwitchFile(makeTestNcsd(source), "sample.3ds");
  assert.deepEqual(ncsd.entries.map((entry) => entry.path), ["code", "d/f"]);
});

test("ExeFS rejects out-of-range file data and unsafe or malformed names", async () => {
  const outOfRange = makeTestNcchWithExeFs();
  new DataView(outOfRange.buffer).setUint32(0x208, 0xffffffff, true);
  await assert.rejects(inspectSwitchFile(outOfRange, "bad.cxi"), /ExeFS file code is outside/i);

  const unsafe = makeTestNcchWithExeFs(makeTestExeFs([{ name: "../bad", data: [1] }]));
  await assert.rejects(inspectSwitchFile(unsafe, "unsafe.cxi"), /unsafe or unsupported path component/i);

  const malformedName = makeTestNcchWithExeFs();
  malformedName.set([0, 0x58], 0x204);
  await assert.rejects(inspectSwitchFile(malformedName, "malformed.cxi"), /nonzero bytes after its filename/i);

  const missingName = makeTestNcchWithExeFs();
  missingName.fill(0, 0x200, 0x208);
  await assert.rejects(inspectSwitchFile(missingName, "nameless.cxi"), /has data but no filename/i);
});

test("ExeFS validates section tables, duplicate names, file overlap, and crypto", async () => {
  const duplicate = makeTestNcchWithExeFs(makeTestExeFs([
    { name: "same", data: [1] },
    { name: "same", data: [2] },
  ]));
  await assert.rejects(inspectSwitchFile(duplicate, "duplicate.cxi"), /duplicate filename/i);

  const overlap = makeTestNcchWithExeFs(makeTestExeFs([
    { name: "first", data: [1, 2] },
    { name: "second", data: [3] },
  ]));
  new DataView(overlap.buffer).setUint32(0x218, 1, true);
  await assert.rejects(inspectSwitchFile(overlap, "overlap.cxi"), /overlaps another file/i);

  const incompleteSection = makeTestNcchWithExeFs();
  new DataView(incompleteSection.buffer).setUint32(0x1a4, 0, true);
  await assert.rejects(inspectSwitchFile(incompleteSection, "incomplete.cxi"), /ExeFS offset and size/i);

  const outOfBoundsSection = makeTestNcchWithExeFs();
  new DataView(outOfBoundsSection.buffer).setUint32(0x1a4, 4, true);
  await assert.rejects(inspectSwitchFile(outOfBoundsSection, "section-range.cxi"), /ExeFS section is outside/i);

  const sectionOverlap = makeTestNcchWithExeFs();
  new DataView(sectionOverlap.buffer).setUint32(0x1b0, 2, true);
  await assert.rejects(inspectSwitchFile(sectionOverlap, "overlapping-sections.cxi"), /ExeFS and RomFS sections overlap/i);

  await assert.rejects(
    inspectSwitchFile(makeTestNcchWithExeFs(undefined, { encrypted: true }), "encrypted.cxi"),
    /NCCH is encrypted.*does not decrypt/i,
  );
});

test("encrypted NCCH data and malformed 3DS partition ranges fail explicitly", async () => {
  await assert.rejects(
    inspectSwitchFile(makeTestNcch({ encrypted: true }), "encrypted.cxi"),
    /NCCH is encrypted.*does not decrypt/i,
  );

  const malformed = makeTestNcsd();
  new DataView(malformed.buffer).setUint32(0x124, 0xffffffff, true);
  await assert.rejects(inspectSwitchFile(malformed, "broken.3ds"), /outside the supplied image/i);

  const noPrimary = makeTestNcsd();
  new DataView(noPrimary.buffer).setUint32(0x120, 0, true);
  new DataView(noPrimary.buffer).setUint32(0x124, 0, true);
  await assert.rejects(inspectSwitchFile(noPrimary, "empty.3ds"), /no primary game-data partition/i);

  const unsupported = makeTestNcsd();
  unsupported.set(new TextEncoder().encode("NOPE"), 0x300);
  await assert.rejects(inspectSwitchFile(unsupported, "unsupported.3ds"), /does not contain an NCCH header/i);
});

test("RomFS rejects unsafe paths and cyclic directory references", async () => {
  const unsafe = makeTestRomFs("..");
  await assert.rejects(inspectSwitchFile(unsafe, "unsafe.romfs"), /unsafe or unsupported path component/i);

  const cyclic = makeTestRomFs();
  new DataView(cyclic.buffer).setUint32(0x60 + 0x28 + 0x18 + 4, 0x18, true);
  await assert.rejects(inspectSwitchFile(cyclic, "cycle.romfs"), /sibling chain contains a cycle/i);

  const oversized = makeTestRomFs();
  new DataView(oversized.buffer).setUint32(0x60 + 0x10, 0x04000001, true);
  await assert.rejects(inspectSwitchFile(oversized, "oversized.romfs"), /metadata tables exceed/i);
});

test("MSBT quick-add appends an indexed draft while preserving other JSON fields", () => {
  const result = appendMsbtMessage(JSON.stringify({ language: "en", messages: [{ index: 0, text: "Hello" }] }));
  const parsed = JSON.parse(result.json);
  assert.equal(result.index, 1);
  assert.equal(parsed.language, "en");
  assert.deepEqual(parsed.messages[1], { index: 1, text: "" });
  assert.throws(() => appendMsbtMessage('{"items":[]}'), /messages.*array/i);
});

test("BFRES texture export decodes the selected GTX locally without editing its source", async () => {
  const gtx = Uint8Array.of(0x47, 0x66, 0x78, 0x32, 1, 2, 3);
  const source = { format: "BFRES resource", metadata: { textureNames: ["Cloth"] }, entries: [
    { name: "Texture/Cloth.gtx", data: gtx },
  ] };
  const pngBytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);
  let passedGtx;
  const exported = await decodeBfresTexturePng(source, "Cloth", async (bytes, name) => {
    passedGtx = { bytes, name };
    return { images: [{ name: "Cloth.png", data: pngBytes }] };
  });
  assert.equal(passedGtx.bytes, gtx);
  assert.equal(passedGtx.name, "Texture/Cloth.gtx");
  assert.deepEqual(exported, { name: "Cloth.png", data: pngBytes });
  assert.deepEqual([...source.entries[0].data], [0x47, 0x66, 0x78, 0x32, 1, 2, 3]);
});

test("BFRES batch export preserves texture order and creates unique local PNG names", async () => {
  const firstGtx = Uint8Array.of(0x47, 0x66, 0x78, 0x32, 1);
  const secondGtx = Uint8Array.of(0x47, 0x66, 0x78, 0x32, 2);
  const analysis = {
    format: "BFRES resource",
    metadata: { textureNames: ["shared", "shared"] },
    entries: [
      { name: "Texture/first.gtx", data: firstGtx },
      { name: "Texture/second.gtx", data: secondGtx },
    ],
  };
  const progress = [];
  const files = await decodeAllBfresTexturePngs(analysis, async (bytes) => ({
    images: [{ name: "texture.png", data: Uint8Array.of(bytes[4], 0x50, 0x4e, 0x47) }],
  }), (current, total, name) => progress.push([current, total, name]));
  assert.deepEqual(files.map((file) => file.name), ["shared.png", "shared-2.png"]);
  assert.deepEqual(files.map((file) => [...file.data]), [[1, 0x50, 0x4e, 0x47], [2, 0x50, 0x4e, 0x47]]);
  assert.deepEqual(progress, [[1, 2, "shared"], [2, 2, "shared"]]);
  assert.deepEqual([...analysis.entries[0].data], [0x47, 0x66, 0x78, 0x32, 1]);
});

test("batch export reports every source outcome and refuses empty success reports", () => {
  const report = createBatchExportReport({
    kind: "textures",
    source: "game.sarc",
    reportFile: "__woollytools-export-report.json",
    outputs: [{ sourcePath: "game.sarc/textures/a.bntx", path: "textures/a.png", bytes: 128 }],
    items: [
      { sourcePath: "game.sarc/textures/a.bntx", status: "exported", outputs: [{ path: "textures/a.png", bytes: 128 }] },
      { sourcePath: "game.sarc/sounds/b.bars", status: "skipped", reason: "No supported textures were found in this item." },
      { sourcePath: "game.sarc/broken.bntx", status: "failed", reason: "Invalid texture data." },
    ],
  });
  assert.equal(report.outputFileCount, 1);
  assert.equal(report.outputBytes, 128);
  assert.equal(report.items[1].status, "skipped");
  assert.equal(report.items[2].status, "failed");
  assert.throws(() => createBatchExportReport({ outputs: [], items: [] }), /at least one exported file/i);
});

test("batch export archive contains real files and a structured per-item report", async () => {
  const path = "__woollytools-export-report.json";
  const exported = await createBatchExportArchive({
    Zip: JSZip,
    kind: "textures",
    source: "game.sarc",
    reportFile: path,
    outputs: [{ sourcePath: "game.sarc/texture.bntx", path: "texture.png", data: Uint8Array.of(1, 2, 3) }],
    items: [
      { sourcePath: "game.sarc/texture.bntx", status: "exported", outputs: [{ path: "texture.png", bytes: 3 }] },
      { sourcePath: "game.sarc/broken.bntx", status: "failed", reason: "Invalid texture data." },
    ],
  });
  const zip = await JSZip.loadAsync(exported.bytes);
  assert.deepEqual([...await zip.file("texture.png").async("uint8array")], [1, 2, 3]);
  const report = JSON.parse(await zip.file(path).async("string"));
  assert.equal(report.outputBytes, 3);
  assert.equal(report.outputFileCount, 1);
  assert.equal(report.items[1].status, "failed");
  await assert.rejects(createBatchExportArchive({
    Zip: JSZip, kind: "textures", source: "empty.sarc", reportFile: path, outputs: [], items: [],
  }), /at least one exported file/i);
});

function makeSingleEntrySarc() {
  const bytes = new Uint8Array(0x41);
  const view = new DataView(bytes.buffer);
  const write = (offset, text) => {
    for (let index = 0; index < text.length; index += 1) bytes[offset + index] = text.charCodeAt(index);
  };
  write(0, "SARC");
  view.setUint16(4, 0x14, false);
  view.setUint16(6, 0xfeff, false);
  view.setUint32(8, bytes.length, false);
  view.setUint32(12, 0x40, false);
  view.setUint16(16, 0x0100, false);
  view.setUint16(18, 0, false);
  write(0x14, "SFAT");
  view.setUint16(0x18, 0x0c, false);
  view.setUint16(0x1a, 1, false);
  view.setUint32(0x1c, 0x65, false);
  view.setUint32(0x20, 0, false);
  view.setUint32(0x24, 0, false);
  view.setUint32(0x28, 0, false);
  view.setUint32(0x2c, 1, false);
  write(0x30, "SFNT");
  view.setUint16(0x34, 8, false);
  view.setUint16(0x36, 0, false);
  bytes[0x40] = 0x5a;
  return bytes;
}

function makeWiiUBflim() {
  const bytes = new Uint8Array(20 + 40);
  bytes.fill(0xff, 0, 20);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FLIM"), 20);
  view.setUint16(24, 0xfeff, false);
  view.setUint16(26, 20, false);
  view.setUint32(32, bytes.length, false);
  bytes.set(new TextEncoder().encode("imag"), 40);
  view.setUint32(44, 16, false);
  view.setUint16(48, 2, false);
  view.setUint16(50, 2, false);
  view.setUint16(52, 128, false);
  view.setUint8(54, 9);
  view.setUint8(55, 1);
  view.setUint32(bytes.length - 4, 16, false);
  return bytes;
}

function makeU8() {
  const strings = new TextEncoder().encode("\0Dir\0a.bin\0");
  const root = 0x20;
  const nodeCount = 3;
  const sectionSize = nodeCount * 12 + strings.length;
  const dataOffset = Math.ceil((root + sectionSize) / 0x20) * 0x20;
  const bytes = new Uint8Array(dataOffset + 1);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x55aa382d, false);
  view.setUint32(4, root, false);
  view.setUint32(8, sectionSize, false);
  view.setUint32(12, dataOffset, false);
  view.setUint32(root, 0x01000000, false);
  view.setUint32(root + 8, nodeCount, false);
  view.setUint32(root + 12, 0x01000001, false);
  view.setUint32(root + 20, nodeCount, false);
  view.setUint32(root + 24, 5, false);
  view.setUint32(root + 28, dataOffset, false);
  view.setUint32(root + 32, 1, false);
  bytes.set(strings, root + nodeCount * 12);
  bytes[dataOffset] = 0x5a;
  return bytes;
}

function wrapNintendoLz(bytes, type) {
  const header = Uint8Array.of(type, bytes.length & 0xff, (bytes.length >>> 8) & 0xff, (bytes.length >>> 16) & 0xff);
  const groups = [];
  for (let offset = 0; offset < bytes.length; offset += 8) {
    groups.push(Uint8Array.of(0), bytes.subarray(offset, offset + 8));
  }
  const result = new Uint8Array(header.length + groups.reduce((total, group) => total + group.length, 0));
  result.set(header);
  let cursor = header.length;
  for (const group of groups) {
    result.set(group, cursor);
    cursor += group.length;
  }
  return result;
}

function makeLittleEndianByml() {
  const bytes = new Uint8Array(48);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("YB"));
  view.setUint16(2, 2, true);
  view.setUint32(4, 20, true);
  view.setUint32(8, 0, true);
  view.setUint32(12, 36, true);
  view.setUint32(20, (1 << 8) | 0xc2, true);
  view.setUint32(24, 8, true);
  bytes.set(new TextEncoder().encode("count\0"), 28);
  view.setUint32(36, (1 << 8) | 0xc1, true);
  view.setUint32(40, 0xd1 << 24, true);
  view.setInt32(44, 42, true);
  return bytes;
}

function makeAampV1() {
  const bytes = new Uint8Array(76);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("AAMP"));
  view.setUint32(4, 1, true);
  view.setUint32(16, 1, true);
  view.setUint32(20, 4, true);
  bytes.set(new TextEncoder().encode("test"), 24);
  const root = 28;
  view.setUint32(root, 48, true);
  view.setUint32(root + 12, 1, true);
  const object = root + 16;
  view.setUint32(object, 32, true);
  view.setUint32(object + 4, 1, true);
  const entry = object + 16;
  view.setUint32(entry, 16, true);
  view.setUint32(entry + 4, 2, true);
  view.setUint32(entry + 8, 0x4444, true);
  view.setInt32(entry + 12, -17, true);
  return bytes;
}

function makeAampV2() {
  const bytes = new Uint8Array(96);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("AAMP"));
  view.setUint32(4, 2, true);
  view.setUint32(8, 1, true);
  view.setUint32(16, 2, true);
  view.setUint32(20, 16, true);
  bytes.set(new TextEncoder().encode("test"), 48);
  const list = 64;
  view.setUint32(list, 0x1111, true);
  view.setUint16(list + 8, 3, true);
  view.setUint16(list + 10, 1, true);
  const object = list + 12;
  view.setUint32(object, 0x2222, true);
  view.setUint16(object + 4, 2, true);
  view.setUint16(object + 6, 1, true);
  const entry = object + 8;
  view.setUint32(entry, 0x4444, true);
  view.setUint32(entry + 4, (2 << 24) | 2, true);
  view.setInt32(entry + 8, -17, true);
  return bytes;
}

function makeMsbt() {
  const message = new TextEncoder().encode("Hi\u0000");
  const body = new Uint8Array(8 + message.length);
  const bodyView = new DataView(body.buffer);
  bodyView.setUint32(0, 1, true);
  bodyView.setUint32(4, 8, true);
  body.set(message, 8);
  const bytes = new Uint8Array(64);
  bytes.set(new TextEncoder().encode("MsgStdBn"));
  new DataView(bytes.buffer).setUint16(8, 0xfffe, false);
  bytes[12] = 0;
  bytes[13] = 3;
  const view = new DataView(bytes.buffer);
  view.setUint16(14, 1, true);
  view.setUint32(18, bytes.length, true);
  bytes.set(new TextEncoder().encode("TXT2"), 32);
  view.setUint32(36, body.length, true);
  bytes.set(body, 48);
  return bytes;
}

function makeMsbp() {
  const text = new TextEncoder().encode("Hi\u0000");
  const body = new Uint8Array(8 + text.length);
  const bodyView = new DataView(body.buffer);
  bodyView.setUint32(0, 1, true);
  bodyView.setUint32(4, 8, true);
  body.set(text, 8);
  const bytes = new Uint8Array(64);
  bytes.set(new TextEncoder().encode("MsgPrjBn"));
  new DataView(bytes.buffer).setUint16(8, 0xfffe, false);
  bytes[13] = 3;
  const view = new DataView(bytes.buffer);
  view.setUint16(14, 1, true);
  view.setUint32(18, bytes.length, true);
  bytes.set(new TextEncoder().encode("CTI1"), 32);
  view.setUint32(36, body.length, true);
  bytes.set(body, 48);
  return bytes;
}

function makeBflyt() {
  const bytes = new Uint8Array(104);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FLYT"));
  view.setUint16(4, 0xfffe, false);
  view.setUint16(6, 20, true);
  view.setUint32(8, 0x08000000, true);
  view.setUint32(12, bytes.length, true);
  view.setUint16(16, 1, true);
  bytes.set(new TextEncoder().encode("pan1"), 20);
  view.setUint32(24, 84, true);
  bytes[28] = 1;
  bytes[30] = 255;
  bytes.set(new TextEncoder().encode("Pane"), 32);
  [0, 0, 0].forEach((value, index) => view.setFloat32(64 + index * 4, value, true));
  [0, 0, 0].forEach((value, index) => view.setFloat32(76 + index * 4, value, true));
  [1, 1].forEach((value, index) => view.setFloat32(88 + index * 4, value, true));
  view.setFloat32(96, 128, true);
  view.setFloat32(100, 64, true);
  return bytes;
}

function makeBflytText() {
  const bytes = new Uint8Array(200);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FLYT"));
  view.setUint16(4, 0xfffe, false);
  view.setUint16(6, 20, true);
  view.setUint32(8, 0x08000000, true);
  view.setUint32(12, bytes.length, true);
  view.setUint16(16, 1, true);
  bytes.set(new TextEncoder().encode("txt1"), 20);
  view.setUint32(24, 180, true);
  bytes[28] = 1;
  bytes[29] = 0x52;
  bytes[30] = 255;
  bytes.set(new TextEncoder().encode("Message"), 32);
  bytes.set(new TextEncoder().encode("Caption"), 56);
  view.setUint16(104, 10, true);
  view.setUint16(106, 10, true);
  view.setFloat32(116, 0.5, true);
  view.setUint32(120, 164, true);
  bytes.set([240, 230, 220, 255], 124);
  bytes.set([10, 20, 30, 255], 128);
  view.setFloat32(132, 18, true);
  view.setFloat32(136, 20, true);
  view.setFloat32(140, 1, true);
  view.setFloat32(144, 2, true);
  view.setUint32(148, 174, true);
  view.setFloat32(152, 1, true);
  view.setFloat32(156, -1, true);
  view.setFloat32(160, 1, true);
  view.setFloat32(164, 1, true);
  bytes.set([0, 0, 0, 128], 168);
  bytes.set([255, 255, 255, 128], 172);
  view.setFloat32(176, 0, true);
  for (let index = 0; index < 4; index += 1) bytes[184 + index * 2] = "Edit".charCodeAt(index);
  bytes.set(new TextEncoder().encode("Name"), 194);
  return bytes;
}

function makeBflan() {
  const sectionSize = 96;
  const bytes = new Uint8Array(20 + sectionSize);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FLAN"));
  view.setUint16(4, 0xfffe, false);
  view.setUint16(6, 20, true);
  view.setUint32(8, 0x08000000, true);
  view.setUint32(12, bytes.length, true);
  view.setUint16(16, 1, true);
  bytes.set(new TextEncoder().encode("pai1"), 20);
  view.setUint32(24, sectionSize, true);
  view.setUint16(28, 60, true);
  view.setUint16(34, 1, true);
  view.setUint32(36, 20, true);
  view.setUint32(40, 24, true);
  bytes.set(new TextEncoder().encode("Pane"), 44);
  bytes[72] = 1;
  view.setUint32(76, 36, true);
  bytes.set(new TextEncoder().encode("RLPA"), 80);
  bytes[84] = 1;
  view.setUint32(88, 12, true);
  bytes[94] = 1;
  view.setUint16(96, 1, true);
  view.setUint32(100, 12, true);
  view.setFloat32(104, 5, true);
  view.setInt16(108, -5, true);
  return bytes;
}

function makeBffnt() {
  const bytes = new Uint8Array(164);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("FFNT"));
  view.setUint16(4, 0xfffe, false);
  view.setUint16(6, 32, true);
  view.setUint32(8, 0x04000000, true);
  view.setUint32(12, bytes.length, true);
  view.setUint16(16, 3, true);
  bytes.set(new TextEncoder().encode("FINF"), 32);
  view.setUint32(36, 32, true);
  bytes[40] = 1;
  bytes[41] = 16;
  bytes[42] = 8;
  bytes[43] = 12;
  view.setUint16(44, 18, true);
  view.setUint16(46, 65, true);
  view.setInt8(48, -1);
  bytes[49] = 7;
  bytes[50] = 8;
  bytes[51] = 1;
  view.setUint32(52, 72, true);
  view.setUint32(56, 108, true);
  view.setUint32(60, 128, true);
  bytes.set(new TextEncoder().encode("TGLP"), 64);
  view.setUint32(68, 36, true);
  bytes[72] = 8;
  bytes[73] = 8;
  bytes[74] = 1;
  bytes[75] = 8;
  view.setUint32(76, 4, true);
  view.setUint16(80, 7, true);
  view.setUint16(84, 1, true);
  view.setUint16(86, 1, true);
  view.setUint16(88, 8, true);
  view.setUint16(90, 8, true);
  view.setUint32(92, 160, true);
  bytes.set(new TextEncoder().encode("CWDH"), 100);
  view.setUint32(104, 19, true);
  view.setUint16(108, 65, true);
  view.setUint16(110, 65, true);
  view.setUint32(112, 0, true);
  view.setInt8(116, -2);
  bytes[117] = 6;
  bytes[118] = 7;
  bytes.set(new TextEncoder().encode("CMAP"), 120);
  view.setUint16(128, 65, true);
  view.setUint16(130, 65, true);
  view.setUint16(132, 1, true);
  view.setUint32(136, 0, true);
  view.setInt16(140, 3, true);
  bytes.set([0x11, 0x22, 0x33, 0x44], 160);
  return bytes;
}

function makeBsonHeader(version = 3, littleEndian = false) {
  const bytes = new Uint8Array(16);
  bytes.set(new TextEncoder().encode("BSON"));
  new DataView(bytes.buffer).setUint32(4, version, littleEndian);
  return bytes;
}

test("the browser workbench opens SARC and exposes its entries", async () => {
  const result = await inspectSwitchFile(makeSingleEntrySarc(), "sample.sarc");
  assert.match(result.format, /SARC|SZS/i);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].data[0], 0x5a);
});

test("the browser workbench inspects U8 archives as expandable file trees", async () => {
  const result = await inspectSwitchFile(makeU8(), "sample.u8");
  assert.equal(result.format, "U8 archive");
  assert.equal(result.metadata.byteOrder, "big-endian");
  assert.equal(result.metadata.nodeCount, 3);
  assert.equal(result.entries[0].name, "Dir/a.bin");
  assert.equal(result.entries[0].data[0], 0x5a);
});

test("the browser workbench identifies compressed U8 .arc files", async () => {
  const result = await inspectSwitchFile(wrapNintendoLz(makeU8(), 0x11), "sample.arc");
  assert.equal(result.format, "U8 archive");
  assert.equal(result.metadata.compression, "Nintendo LZ11");
  assert.equal(result.entries[0].name, "Dir/a.bin");
});

test("folder file handles are read only on demand and concurrent reads share one result", async () => {
  let reads = 0;
  const node = {
    data: null,
    originalData: null,
    byteSize: 3,
    path: "content/world1/stage.bin",
    lazyFileHandle: {
      size: 3,
      async arrayBuffer() {
        reads += 1;
        await Promise.resolve();
        return Uint8Array.of(4, 5, 6).buffer;
      },
    },
  };
  assert.equal(reads, 0, "indexing a folder entry must not read its file handle");
  assert.equal(node.data, null);
  const [first, second] = await Promise.all([readSwitchNodeBytes(node), readSwitchNodeBytes(node)]);
  assert.equal(reads, 1);
  assert.strictEqual(first, second);
  assert.strictEqual(node.data, first);
  assert.strictEqual(node.originalData, first);
  assert.equal(node.byteSize, 3);
});

test("lazy file read errors remain explicit and can be retried", async () => {
  let attempts = 0;
  const node = {
    data: null,
    path: "content/broken.bin",
    lazyFileHandle: {
      async arrayBuffer() {
        attempts += 1;
        if (attempts === 1) throw new Error("source file is no longer available");
        return Uint8Array.of(9).buffer;
      },
    },
  };
  await assert.rejects(readSwitchNodeBytes(node), /no longer available/);
  assert.deepEqual([...await readSwitchNodeBytes(node)], [9]);
  assert.equal(attempts, 2);
  await assert.rejects(readSwitchNodeBytes({ path: "missing.bin" }), /no readable source file/);
});

test("the browser workbench previews decoded BYML and exports structured JSON", async () => {
  const result = await inspectSwitchFile(makeLittleEndianByml(), "stageinfo.byml");
  assert.match(result.format, /BYAML \/ BYML/i);
  assert.deepEqual(JSON.parse(result.json), { count: 42 });
});

test("the browser workbench keeps typed BYAML numeric values editable as tagged JSON", async () => {
  const root = {
    objectId: { $byamlType: "uinteger", value: 4294967295 },
    exactSeed: { $byamlType: "ulong", value: "18446744073709551615" },
  };
  const bytes = encodeByaml(root, { byteOrder: "little-endian" });
  const result = await inspectSwitchFile(bytes, "typed-resource.byml");
  assert.deepEqual(result.metadata.unsupportedTypes, []);
  assert.deepEqual(JSON.parse(result.json), root);
});

test("Wii U BFLIM previews and exports a decoded PNG while preserving the GTX source", async () => {
  const progress = [];
  const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);
  setSwitchToolboxGtxConverter(async (bytes, name, onProgress) => {
    assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), "Gfx2");
    assert.equal(name, "room.gtx");
    onProgress("Converted wrapped BFLIM");
    return { images: [{ name: "texture0.png", data: png, width: 2, height: 2 }], errors: [] };
  });
  const result = await inspectSwitchFile(makeWiiUBflim(), "room.bflim", (message) => progress.push(message));
  assert.equal(result.format, "BFLIM · Wii U");
  assert.equal(result.metadata.decodedTextureCount, 1);
  assert.equal(result.entries[0].name, "room.gtx");
  assert.equal(result.entries[1].name, "room.png");
  assert.deepEqual(result.imageData, png);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(progress, ["Converted wrapped BFLIM"]);
});

test("the browser workbench inspects AAMP and exposes its parameter tree as JSON", async () => {
  const result = await inspectSwitchFile(makeAampV1(), "sample.aamp");
  assert.equal(result.format, "AAMP parameter archive");
  assert.equal(JSON.parse(result.json).root.objects[0].parameters[0].value, -17);
});

test("the browser workbench exposes editable AAMP v2 metadata and values", async () => {
  const result = await inspectSwitchFile(makeAampV2(), "sample.aamp");
  assert.equal(result.format, "AAMP parameter archive");
  assert.equal(result.metadata.version, 2);
  assert.equal(result.metadata.byteOrder, "little-endian");
  assert.equal(JSON.parse(result.json).root.objects[0].parameters[0].value, -17);
});

test("the browser workbench exposes MSBT messages and encoding metadata", async () => {
  const result = await inspectSwitchFile(makeMsbt(), "sample.msbt");
  assert.equal(result.format, "MSBT message table");
  assert.equal(result.metadata.messageCount, 1);
  assert.equal(result.metadata.textEncoding, "UTF-8");
  assert.equal(result.messages[0].text, "Hi");
});

test("the browser workbench exposes editable MSBP section strings", async () => {
  const result = await inspectSwitchFile(makeMsbp(), "sample.msbp");
  assert.equal(result.format, "MSBP message project");
  assert.equal(result.msbp[0].signature, "CTI1");
  assert.equal(result.msbp[0].strings[0].text, "Hi");
});

test("the browser workbench exposes BFLYT pane transforms for editing", async () => {
  const result = await inspectSwitchFile(makeBflyt(), "layout.bflyt");
  assert.equal(result.format, "BFLYT layout");
  assert.equal(result.metadata.panes[0].name, "Pane");
  assert.deepEqual(result.metadata.panes[0].scale, [1, 1]);
  assert.equal(result.metadata.paneHierarchyStatus, "not-encoded");
  assert.equal(JSON.parse(result.json).paneHierarchy, null);
});

test("the browser workbench exposes decoded BFLYT txt1 strings", async () => {
  const result = await inspectSwitchFile(makeBflytText(), "message.bflyt");
  assert.equal(result.format, "BFLYT layout");
  assert.equal(result.metadata.panes[0].type, "txt1");
  assert.equal(result.metadata.panes[0].text, "Edit");
  assert.equal(result.metadata.panes[0].textByteLength, 8);
  assert.equal(result.metadata.panes[0].textBoxName, "Name");
  assert.deepEqual(result.metadata.panes[0].fontTopColor, [240, 230, 220, 255]);
  assert.deepEqual([
    result.metadata.panes[0].originX,
    result.metadata.panes[0].originY,
    result.metadata.panes[0].parentOriginX,
    result.metadata.panes[0].parentOriginY,
  ], [2, 0, 1, 1]);
});

test("the browser workbench exposes BFLAN keyframes for editing", async () => {
  const result = await inspectSwitchFile(makeBflan(), "animation.bflan");
  assert.equal(result.format, "BFLAN animation");
  assert.equal(result.animationInfo.entries[0].paneName, "Pane");
  assert.equal(result.animationInfo.entries[0].tags[0].tracks[0].keyframes[0].value, -5);
});

test("the browser workbench exposes BFFNT metrics and glyph-width tables", async () => {
  const result = await inspectSwitchFile(makeBffnt(), "font.bffnt");
  assert.equal(result.format, "BFFNT font · CTR");
  assert.equal(result.metadata.fontInfo.height, 16);
  assert.equal(result.metadata.characterWidths[0].glyphIndex, 65);
  assert.equal(result.metadata.characterMap[0].codePoint, 65);
});

test("the browser workbench identifies Good-Feel BSON version and byte order", async () => {
  setSwitchToolboxBsonRuntime({
    decode: () => JSON.stringify({ name: "Yoshi", count: 3 }),
    encode: () => new Uint8Array([1, 2, 3]),
  });
  const result = await inspectSwitchFile(makeBsonHeader(2), "object.bson");
  assert.equal(result.format, "Good-Feel BSON");
  assert.deepEqual(result.bson, { version: 2, byteOrder: "big-endian", floatPaths: [] });
  assert.deepEqual(JSON.parse(result.json), { name: "Yoshi", count: 3 });
});

test("BSON edits preserve source float types when a value becomes an integer", async () => {
  setSwitchToolboxBsonRuntime({
    decode: () => '{"ratio":1.0,"nested":{"scale":2.5}}',
    encode: (json) => new TextEncoder().encode(json),
  });
  const inspected = await inspectSwitchFile(makeBsonHeader(3), "object.bson");
  assert.deepEqual(inspected.bson.floatPaths, [["ratio"], ["nested", "scale"]]);
  const { bytes } = rebuildBsonJson(
    '{"ratio":4,"nested":{"scale":3}}',
    inspected.bson,
    { encode: (json) => new TextEncoder().encode(json) },
  );
  assert.equal(new TextDecoder().decode(bytes), '{"ratio":4.0,"nested":{"scale":3.0}}');
});

test("the BSON editor passes validated JSON with source version and byte order to its writer", () => {
  let argumentsSeen;
  const { root, bytes } = rebuildBsonJson(
    '{"name":"Yoshi","count":3}',
    { version: 2, byteOrder: "big-endian" },
    { encode: (...args) => (argumentsSeen = args, new Uint8Array([4, 5])) },
  );
  assert.deepEqual(root, { name: "Yoshi", count: 3 });
  assert.deepEqual([...bytes], [4, 5]);
  assert.deepEqual(argumentsSeen, ['{"name":"Yoshi","count":3}', 2, "big-endian"]);
});

test("the BSON editor preserves null and typed binary values in both byte orders", () => {
  for (const byteOrder of ["big-endian", "little-endian"]) {
    let encoded;
    const input = '{"nested":{"empty":null,"payload":{"$gfBsonType":"binary","base64":"AP8Q"}},"items":[null,{"$gfBsonType":"binary","base64":""}]}';
    const { root, bytes } = rebuildBsonJson(
      input,
      { version: 3, byteOrder },
      { encode: (json, version, endian) => {
        encoded = { json, version, endian };
        return new Uint8Array([0x42]);
      } },
    );
    assert.deepEqual(root, JSON.parse(input));
    assert.deepEqual(encoded, { json: input, version: 3, endian: byteOrder });
    assert.deepEqual([...bytes], [0x42]);
  }
});

test("BSON binary previews decode exact bytes, preserve empty values, and report malformed tags", () => {
  const json = '{"nested":{"payload":{"$gfBsonType":"binary","base64":"AP8Q"}},"items":[{"$gfBsonType":"binary","base64":""},{"$gfBsonType":"binary","base64":"not base64"},{"$gfBsonType":"binary","base64":9}]}';
  const values = listBsonBinaryValues(json);
  assert.deepEqual(values.map(({ path, valid, byteLength }) => ({ path, valid, byteLength })), [
    { path: "$.nested.payload", valid: true, byteLength: 3 },
    { path: "$.items[0]", valid: true, byteLength: 0 },
    { path: "$.items[1]", valid: false, byteLength: null },
    { path: "$.items[2]", valid: false, byteLength: null },
  ]);
  assert.deepEqual([...decodeBsonBinaryBase64(values[0].base64)], [0x00, 0xff, 0x10]);
  assert.deepEqual([...decodeBsonBinaryBase64(values[0].base64, 2)], [0x00, 0xff]);
  assert.deepEqual([...decodeBsonBinaryBase64(values[1].base64)], []);
  assert.throws(() => decodeBsonBinaryBase64("AB=="), /valid padded base64/i);
  assert.throws(() => listBsonBinaryValues('{"payload":'), SyntaxError);
});

test("BSON binary replacement changes only the selected value and rebuilds exact imported bytes", () => {
  const original = '{"name":"unchanged","nested":{"payload":{"$gfBsonType":"binary","base64":"AQID"},"keep":17},"items":[true]}';
  const selected = listBsonBinaryValues(original)[0];
  assert.deepEqual(selected.pathParts, ["nested", "payload"]);
  const replacement = new Uint8Array([0x00, 0x7f, 0x80, 0xff, 0x41]);
  const editedJson = replaceBsonBinaryValue(original, selected.pathParts, replacement);
  const edited = JSON.parse(editedJson);
  assert.deepEqual(edited, {
    name: "unchanged",
    nested: {
      payload: { $gfBsonType: "binary", base64: "AH+A/0E=" },
      keep: 17,
    },
    items: [true],
  });
  const rebuilt = rebuildBsonJson(editedJson, { version: 3, byteOrder: "little-endian" }, {
    encode(json, version, byteOrder) {
      assert.equal(version, 3);
      assert.equal(byteOrder, "little-endian");
      return new TextEncoder().encode(json);
    },
  });
  const reopenedRoot = JSON.parse(new TextDecoder().decode(rebuilt.bytes));
  const reopenedBinary = listBsonBinaryValues(JSON.stringify(reopenedRoot))[0];
  assert.deepEqual([...decodeBsonBinaryBase64(reopenedBinary.base64)], [...replacement]);
});

test("BSON binary replacement rejects stale paths and non-binary values", () => {
  const json = '{"value":3}';
  assert.throws(() => replaceBsonBinaryValue(json, ["missing"], new Uint8Array()), /no longer exists/i);
  assert.throws(() => replaceBsonBinaryValue(json, ["value"], new Uint8Array()), /not a valid tagged binary/i);
});

test("BSON binary replacement encodes large payloads across safe Base64 chunks", () => {
  const bytes = Uint8Array.from({ length: 0x6002 }, (_, index) => index & 0xff);
  const edited = replaceBsonBinaryValue(
    '{"payload":{"$gfBsonType":"binary","base64":""}}',
    ["payload"],
    bytes,
  );
  assert.deepEqual([...decodeBsonBinaryBase64(JSON.parse(edited).payload.base64)], [...bytes]);
});

test("the BSON editor rejects malformed binary tags and invalid base64", () => {
  const header = { version: 3, byteOrder: "big-endian" };
  assert.throws(
    () => rebuildBsonJson('{"value":{"$gfBsonType":"binary","base64":"not base64"}}', header, { encode() {} }),
    /valid padded base64/i,
  );
  assert.throws(
    () => rebuildBsonJson('{"value":{"$gfBsonType":"binary","base64":"AB=="}}', header, { encode() {} }),
    /valid padded base64/i,
  );
  assert.throws(
    () => rebuildBsonJson('{"value":{"$gfBsonType":"null"}}', header, { encode() {} }),
    /reserved for typed BSON/i,
  );
});

test("the BSON editor refuses numeric values that cannot be rebuilt safely", () => {
  assert.throws(() => rebuildBsonJson('{"value":2147483648}', { version: 3, byteOrder: "big-endian" }, { encode() {} }), /32-bit/i);
  assert.throws(() => rebuildBsonJson('[]', { version: 3, byteOrder: "big-endian" }, { encode() {} }), /root must be a JSON object/i);
});

test("unknown resources are identified as raw instead of mislabeled as supported", async () => {
  const result = await inspectSwitchFile(new Uint8Array([0x12, 0x34, 0x56]), "unknown.bin");
  assert.equal(result.format, "Raw / unsupported resource");
  assert.equal(result.metadata.size, 3);
  assert.equal(result.metadata.signature, "12 34 56");
});

test("known but truncated MSBT input reports a parser error", async () => {
  await assert.rejects(
    inspectSwitchFile(new TextEncoder().encode("MsgStdBn"), "broken.msbt"),
    /truncated header/i,
  );
});

test("GTX resources use the configured local texture converter", async () => {
  const progress = [];
  setSwitchToolboxGtxConverter(async (_bytes, _name, onProgress) => {
    onProgress("Decoding texture");
    return {
      images: [{ name: "texture.png", data: new Uint8Array([0x89, 0x50]), width: 1, height: 1 }],
      errors: [],
    };
  });
  const result = await inspectSwitchFile(new Uint8Array([1]), "texture.gtx", (message) => progress.push(message));
  assert.equal(result.format, "GTX / GFD texture");
  assert.equal(result.entries[0].name, "texture.png");
  assert.deepEqual(progress, ["Decoding texture"]);
});
