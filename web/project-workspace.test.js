import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import {
  createProjectWorkspace, MAX_PROJECT_SNAPSHOT_DATA_BYTES, normalizeSecondaryModPath, PROJECT_CREDITS,
} from "./project-workspace.js";
import { lookupResourceSize, readResourceSizeTable, setResourceSize, writeResourceSizeTable } from "./rstb.js";
import { decodeByaml, encodeByaml } from "./byaml.js";
import { decodeMsbt } from "./msbt.js";
import { applyBpsPatch, createBpsPatch } from "./binary-patch.js";

const saveFile = (name, bytes, mime) => ({ name, bytes, mime });

function msbtWithTexts(texts) {
  const messages = texts.map((text) => new TextEncoder().encode(`${text}\0`));
  const body = new Uint8Array(4 + messages.length * 4 + messages.reduce((size, message) => size + message.length, 0));
  const bodyView = new DataView(body.buffer);
  bodyView.setUint32(0, messages.length, true);
  let offset = 4 + messages.length * 4;
  messages.forEach((message, index) => {
    bodyView.setUint32(4 + index * 4, offset, true);
    body.set(message, offset);
    offset += message.length;
  });
  const sectionSize = Math.ceil((16 + body.length) / 16) * 16;
  const section = new Uint8Array(sectionSize);
  section.set(new TextEncoder().encode("TXT2"));
  new DataView(section.buffer).setUint32(4, body.length, true);
  section.set(body, 16);
  const header = new Uint8Array(32);
  header.set(new TextEncoder().encode("MsgStdBn"));
  new DataView(header.buffer).setUint16(8, 0xfffe, false);
  header[12] = 0;
  header[13] = 3;
  new DataView(header.buffer).setUint16(14, 1, true);
  new DataView(header.buffer).setUint32(18, header.length + section.length, true);
  const bytes = new Uint8Array(header.length + section.length);
  bytes.set(header);
  bytes.set(section, header.length);
  return bytes;
}

test("project manager keeps modified bytes only in memory and exports layered paths", async () => {
  const downloads = [];
  const project = createProjectWorkspace({ zip: () => JSZip, saveFile: (...args) => downloads.push(saveFile(...args)) });
  project.configure({ projectName: "YWWMod", console: "WiiU", gameId: "0005000010184D00", modName: "Textures" });
  project.record("content/Stage/MainStage.szs", new Uint8Array([1, 2, 3]), "Replace", "Changed one archive copy.");
  const bytes = await project.exportLayeredMod();
  assert.match(downloads[0].name, /Layered-Mod\.zip$/);
  const zip = await JSZip.loadAsync(bytes);
  assert.deepEqual([...await zip.file("YWWMod/WiiU/0005000010184D00/Textures/content/Stage/MainStage.szs").async("uint8array")], [1, 2, 3]);
  assert.ok(await zip.file("YWWMod/WiiU/0005000010184D00/Textures/CHANGELOG.md").async("string"));
  assert.equal(
    await zip.file("YWWMod/WiiU/0005000010184D00/Textures/CREDITS.md").async("string"),
    PROJECT_CREDITS,
  );
});

test("portable snapshot round-trips metadata, files and changelog without browser storage", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  project.configure({
    projectName: "Demo", console: "Switch", gameId: "01007EF00011E000", modName: "Level",
    sourceLabel: "MountedGameFolder",
  });
  project.record("romfs/Stage/MainStage.szs", new Uint8Array([4, 5]), "Rebuilt", "Kept original path.");
  const snapshot = await project.saveSnapshot();
  const snapshotZip = await JSZip.loadAsync(snapshot);
  assert.equal(await snapshotZip.file("CREDITS.md").async("string"), PROJECT_CREDITS);
  const restored = createProjectWorkspace({ zip: () => JSZip });
  const state = await restored.loadSnapshot(snapshot);
  assert.equal(state.projectName, "Demo");
  assert.equal(state.sourceLabel, "MountedGameFolder");
  assert.equal(state.modified.length, 1);
  assert.deepEqual([...state.modified[0].bytes], [4, 5]);
  assert.equal(state.changelog[0].action, "Rebuilt");
  const exported = await JSZip.loadAsync(await restored.exportLayeredMod());
  assert.deepEqual(
    [...await exported.file("Demo/Switch/01007EF00011E000/Level/romfs/Stage/MainStage.szs").async("uint8array")],
    [4, 5],
  );
});

test("failed snapshot loads preserve the open project for malformed metadata and missing resource tables", async (t) => {
  const source = createProjectWorkspace({ zip: () => JSZip });
  source.configure({ projectName: "Broken", console: "Switch", gameId: "01007EF00011E000", modName: "Snapshot" });
  source.record("romfs/Stage/Saved.bin", new Uint8Array([1, 2]), "Saved edit", "Keep this open edit.");
  const savedSnapshot = await source.saveSnapshot();

  const cases = [
    {
      name: "malformed manifest metadata",
      mutate: async (archive) => {
        const metadata = JSON.parse(await archive.file("project.json").async("string"));
        metadata.manifest = { invalid: true };
        archive.file("project.json", JSON.stringify(metadata));
      },
      error: /Snapshot file manifest is invalid/,
    },
    {
      name: "missing saved resource table",
      mutate: async (archive) => {
        const metadata = JSON.parse(await archive.file("project.json").async("string"));
        metadata.resourceTableSource = { path: "System/Resource/ResourceSizeTable.product.srsizetable" };
        archive.file("project.json", JSON.stringify(metadata));
      },
      error: /Snapshot is missing its source resource table/,
    },
  ];

  for (const item of cases) {
    await t.test(item.name, async () => {
      const brokenArchive = await JSZip.loadAsync(savedSnapshot);
      await item.mutate(brokenArchive);
      const brokenSnapshot = await brokenArchive.generateAsync({ type: "uint8array" });
      const project = createProjectWorkspace({ zip: () => JSZip });
      project.configure({ projectName: "Unsaved", console: "WiiU", gameId: "0005000010184D00", modName: "Current" });
      project.record("content/Stage/Current.bin", new Uint8Array([8, 9]), "Unsaved edit", "Do not discard.");
      const before = project.snapshot();

      await assert.rejects(project.loadSnapshot(brokenSnapshot), item.error);
      assert.deepEqual(project.snapshot(), before, "metadata, modified bytes, and changelog must remain unchanged");
    });
  }
});

test("ZIP entry read failures report a clear error without replacing the open project", async () => {
  const source = createProjectWorkspace({ zip: () => JSZip });
  source.configure({ projectName: "Damaged", console: "Switch", gameId: "01007EF00011E000", modName: "Snapshot" });
  source.record("romfs/Stage/Saved.bin", new Uint8Array([1, 2]), "Saved edit", "Keep this open edit.");
  const savedSnapshot = await source.saveSnapshot();
  const brokenZip = {
    async loadAsync(bytes) {
      const archive = await JSZip.loadAsync(bytes);
      const targetPath = "files/romfs/Stage/Saved.bin";
      const files = { ...archive.files };
      files[targetPath] = {
        ...files[targetPath],
        async: async () => { throw new Error("compressed data checksum failed"); },
      };
      return { files, file: (path) => files[path] || null };
    },
  };
  const project = createProjectWorkspace({ zip: () => brokenZip });
  project.configure({ projectName: "Unsaved", console: "WiiU", gameId: "0005000010184D00", modName: "Current" });
  project.record("content/Stage/Current.bin", new Uint8Array([8, 9]), "Unsaved edit", "Do not discard.");
  const before = project.snapshot();

  await assert.rejects(project.loadSnapshot(savedSnapshot), /Could not read snapshot file romfs\/Stage\/Saved\.bin: compressed data checksum failed/);
  assert.deepEqual(project.snapshot(), before, "metadata, modified bytes, and changelog must remain unchanged");
});

test("snapshot reload and BPS patch application reproduce the edited project file", async () => {
  const source = encodeByaml({ Stage: { left: 0, right: 0 }, keep: "baseline" });
  const target = encodeByaml({ Stage: { left: 3, right: 0 }, keep: "baseline" });
  const project = createProjectWorkspace({ zip: () => JSZip });
  project.configure({
    projectName: "PatchResume", console: "Switch", gameId: "01007EF00011E000", modName: "RoundTrip",
  });
  project.record("romfs/Stage/Main.byaml", target, "Edit", "Changed one value.", { originalBytes: source });

  const snapshot = await project.saveSnapshot();
  const restored = createProjectWorkspace({ zip: () => JSZip });
  const loaded = await restored.loadSnapshot(snapshot);
  const file = loaded.modified.find((entry) => entry.path === "romfs/Stage/Main.byaml");
  assert.ok(file, "the edited project file survives snapshot reload");

  const patch = createBpsPatch(source, file.bytes, "synthetic project edit");
  const applied = applyBpsPatch(source, patch);
  assert.equal(applied.metadata, "synthetic project edit");
  assert.deepEqual(applied.bytes, file.bytes);
  assert.deepEqual(
    JSON.parse(JSON.stringify(decodeByaml(applied.bytes).root)),
    { Stage: { left: 3, right: 0 }, keep: "baseline" },
  );
  assert.deepEqual(source, encodeByaml({ Stage: { left: 0, right: 0 }, keep: "baseline" }));
});

test("portable snapshots retain only edited files and the baselines needed for later safe merges", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  const baseline = encodeByaml({ Stage: { Left: 0, Right: 0 } });
  project.configure({ projectName: "ResumeMerge", console: "Switch", gameId: "01007EF00011E000", modName: "Patch" });
  project.record("romfs/Stage/Main.byaml", encodeByaml({ Stage: { Left: 1, Right: 0 } }),
    "Local edit", "Changed left.", { originalBytes: baseline });

  const zip = await JSZip.loadAsync(await project.saveSnapshot());
  assert.ok(zip.file("files/romfs/Stage/Main.byaml"));
  assert.ok(zip.file("baselines/romfs/Stage/Main.byaml"));
  assert.equal(Object.keys(zip.files).some((path) => path.startsWith("source/")), false);

  const restored = createProjectWorkspace({ zip: () => JSZip });
  await restored.loadSnapshot(await zip.generateAsync({ type: "uint8array" }));
  const secondary = new JSZip();
  secondary.file("romfs/Stage/Main.byaml", encodeByaml({ Stage: { Left: 0, Right: 2 } }));
  const preview = await restored.previewSecondaryMod(await secondary.generateAsync({ type: "uint8array" }));
  assert.deepEqual(preview.conflicts, []);
  assert.deepEqual(restored.applySecondaryModPreview(preview).merged, ["romfs/Stage/Main.byaml"]);
  assert.deepEqual(
    JSON.parse(JSON.stringify(decodeByaml(restored.state.modified.get("romfs/Stage/Main.byaml").bytes).root)),
    { Stage: { Left: 1, Right: 2 } },
  );
});

test("project paths stay exact, source bytes remain unchanged, and large edits survive reload", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  project.configure({ projectName: "Large", console: "Switch", gameId: "01007EF00011E000", modName: "Patch" });
  const sourceBytes = new Uint8Array(16 * 1024 * 1024);
  for (let index = 0; index < sourceBytes.length; index += 1) sourceBytes[index] = (index * 31 + 17) & 0xff;
  const originalFirstByte = sourceBytes[0];
  project.record("romfs/Stage/Nested/MainStage.szs", sourceBytes, "Rebuilt");
  sourceBytes[0] ^= 0xff;
  assert.equal(project.state.modified.get("romfs/Stage/Nested/MainStage.szs").bytes[0], originalFirstByte);

  const snapshot = await project.saveSnapshot();
  const restored = createProjectWorkspace({ zip: () => JSZip });
  const loaded = await restored.loadSnapshot(snapshot);
  assert.equal(loaded.modified[0].path, "romfs/Stage/Nested/MainStage.szs");
  assert.equal(loaded.modified[0].bytes.length, 16 * 1024 * 1024);
  assert.equal(loaded.modified[0].bytes[0], originalFirstByte);
  const zip = await JSZip.loadAsync(await restored.exportLayeredMod());
  const exported = await zip.file("Large/Switch/01007EF00011E000/Patch/romfs/Stage/Nested/MainStage.szs").async("uint8array");
  assert.equal(exported.length, 16 * 1024 * 1024);
  assert.equal(exported[0], originalFirstByte);
  assert.equal(project.state.changelog.length, 1);
});

test("duplicate basenames stay distinct through snapshot reload and layered export", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  project.configure({ projectName: "FolderTree", console: "Switch", gameId: "01007EF00011E000", modName: "Nested" });
  project.record("Stage/World1/Main.bin", Uint8Array.of(1, 2), "Replace");
  project.record("Stage/World2/Main.bin", Uint8Array.of(8, 9), "Replace");

  const snapshotZip = await JSZip.loadAsync(await project.saveSnapshot());
  assert.ok(snapshotZip.file("files/Stage/World1/Main.bin"));
  assert.ok(snapshotZip.file("files/Stage/World2/Main.bin"));
  const restored = createProjectWorkspace({ zip: () => JSZip });
  const loaded = await restored.loadSnapshot(await snapshotZip.generateAsync({ type: "uint8array" }));
  assert.deepEqual(loaded.modified.map((file) => file.path).sort(), [
    "Stage/World1/Main.bin",
    "Stage/World2/Main.bin",
  ]);

  const exported = await JSZip.loadAsync(await restored.exportLayeredMod());
  const packageRoot = "FolderTree/Switch/01007EF00011E000/Nested";
  assert.deepEqual([...await exported.file(`${packageRoot}/Stage/World1/Main.bin`).async("uint8array")], [1, 2]);
  assert.deepEqual([...await exported.file(`${packageRoot}/Stage/World2/Main.bin`).async("uint8array")], [8, 9]);
});

test("large snapshots stream ZIP entries without copying edited file buffers", async () => {
  let snapshotFileBytes;
  let generationOptions;
  class CapturingZip extends JSZip {
    file(path, bytes, options) {
      if (path === "files/large/synthetic.bin") snapshotFileBytes = bytes;
      return super.file(path, bytes, options);
    }
    generateAsync(options) {
      generationOptions = options;
      return super.generateAsync(options);
    }
  }
  const project = createProjectWorkspace({ zip: () => CapturingZip });
  const largeFile = new Uint8Array(32 * 1024 * 1024);
  largeFile.fill(0x5a);
  project.record("large/synthetic.bin", largeFile, "Synthetic large edit");
  const workspaceBytes = project.state.modified.get("large/synthetic.bin").bytes;
  const snapshot = await project.saveSnapshot();

  assert.strictEqual(snapshotFileBytes, workspaceBytes, "snapshot ZIP input reuses the workspace buffer");
  assert.equal(generationOptions.streamFiles, true, "ZIP generation streams each file through compression");
  const restored = createProjectWorkspace({ zip: () => JSZip });
  const loaded = await restored.loadSnapshot(snapshot);
  assert.equal(loaded.modified[0].bytes.byteLength, 32 * 1024 * 1024);
  assert.equal(loaded.modified[0].bytes[0], 0x5a);
  assert.equal(loaded.modified[0].bytes.at(-1), 0x5a);
});

test("snapshot loading rejects an oversized expanded manifest before extracting file data", async () => {
  const archive = new JSZip();
  archive.file("project.json", JSON.stringify({
    snapshotVersion: 1,
    manifest: [{ path: "synthetic/oversized.bin", size: MAX_PROJECT_SNAPSHOT_DATA_BYTES + 1 }],
    baselineManifest: [],
  }));
  const snapshot = await archive.generateAsync({ type: "uint8array" });
  const project = createProjectWorkspace({ zip: () => JSZip });

  await assert.rejects(
    project.loadSnapshot(snapshot),
    new RegExp(`limited to 512 MiB of edited files`),
  );
});

test("snapshot ZIP memory failures report the browser fallback limits", async () => {
  class MemoryLimitedZip extends JSZip {
    generateAsync() {
      throw new RangeError("Array buffer allocation failed");
    }
  }
  const project = createProjectWorkspace({ zip: () => MemoryLimitedZip });
  project.record("synthetic/file.bin", new Uint8Array([1, 2, 3]));

  await assert.rejects(
    project.saveSnapshot(),
    /ZIP fallback is limited to 512 MiB of expanded project data and 768 MiB per snapshot archive/,
  );
});

test("layered exports and project snapshots include updated resource allocation tables", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  project.configure({ projectName: "SizeTest", console: "Switch", gameId: "01007EF00011E000", modName: "Patch" });
  const table = { kind: "RSTB", littleEndian: true, stringSize: 128, crcEntries: new Map(), nameEntries: new Map() };
  setResourceSize(table, "Stage/MainStage.szs", 0x2000);
  const tablePath = "System/Resource/ResourceSizeTable.product.srsizetable";
  project.setResourceTableSource(tablePath, writeResourceSizeTable(table));
  project.record("romfs/Stage/MainStage.szs", new Uint8Array(0x6000), "Rebuilt", "Changed stage.", { originalSize: 0x1000 });

  const mod = await project.exportLayeredMod();
  const zip = await JSZip.loadAsync(mod);
  const packageRoot = "SizeTest/Switch/01007EF00011E000/Patch";
  const modTableBytes = await zip.file(`${packageRoot}/${tablePath}`).async("uint8array");
  const modTable = readResourceSizeTable(modTableBytes);
  assert.ok(lookupResourceSize(modTable, "Stage/MainStage.szs") >= 0x6000);
  assert.equal(project.state.changelog.filter((entry) => entry.action === "Patched RSTB").length, 1);
  await project.exportLayeredMod();
  assert.equal(project.state.changelog.filter((entry) => entry.action === "Patched RSTB").length, 1);
  assert.ok(project.state.modified.has(tablePath), "generated resource table is listed as a project edit");

  const snapshot = await project.saveSnapshot();
  const restored = createProjectWorkspace({ zip: () => JSZip });
  const loaded = await restored.loadSnapshot(snapshot);
  assert.ok(loaded.modified.some((file) => file.path === tablePath));
  const resumed = await restored.exportLayeredMod();
  const resumedZip = await JSZip.loadAsync(resumed);
  assert.ok(await resumedZip.file(`${packageRoot}/${tablePath}`).async("uint8array"));
  assert.equal(restored.state.changelog.filter((entry) => entry.action === "Patched RSTB").length, 1);
});

test("resource-table export keeps user-edited entries while updating modified-file allocations", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  project.configure({ projectName: "RSTBEdit", console: "Switch", gameId: "01007EF00011E000", modName: "Patch" });
  const table = { kind: "RSTB", littleEndian: true, stringSize: 128, crcEntries: new Map(), nameEntries: new Map() };
  setResourceSize(table, "Stage/Main.byaml", 0x2000);
  const tablePath = "System/Resource/ResourceSizeTable.product.srsizetable";
  project.setResourceTableSource(tablePath, writeResourceSizeTable(table));
  const editedTable = readResourceSizeTable(writeResourceSizeTable(table));
  editedTable.nameEntries.set("Manual/Entry.byaml", 0x7000);
  project.record(tablePath, writeResourceSizeTable(editedTable), "Edit RSTB");
  project.record("romfs/Stage/Main.byaml", new Uint8Array(0x6000), "Rebuilt", "Changed stage.", { originalSize: 0x1000 });

  const zip = await JSZip.loadAsync(await project.exportLayeredMod());
  const outputTable = readResourceSizeTable(await zip.file(
    `RSTBEdit/Switch/01007EF00011E000/Patch/${tablePath}`,
  ).async("uint8array"));
  assert.equal(outputTable.nameEntries.get("Manual/Entry.byaml"), 0x7000);
  assert.ok(lookupResourceSize(outputTable, "Stage/Main.byaml") >= 0x6000);
});

test("unsafe relative paths are rejected and revert removes project file", () => {
  const project = createProjectWorkspace();
  assert.throws(() => project.record("../escape.bin", new Uint8Array([1])), /inside the project/);
  for (const path of ["/absolute.bin", "romfs//file.bin", "romfs/./file.bin", "C:\\outside.bin"]) {
    assert.throws(() => project.record(path, new Uint8Array([1])), /escapes/);
  }
  project.record("safe/file.bin", new Uint8Array([1]));
  assert.equal(project.revert("safe/file.bin"), true);
  assert.equal(project.state.modified.size, 0);
});

test("platform export presets use the required Switch and Wii U folder layouts", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  project.configure({ projectName: "Preset", console: "Switch", gameId: "01007EF00011E000", modName: "Forest" });
  assert.equal(project.getPackagePath("romfs/Stage/Field.szs", "atmosphere"), "atmosphere/contents/01007EF00011E000/romfs/Stage/Field.szs");
  assert.equal(project.getPackagePath("romfs/Stage/Field.szs", "emulator"), "mods/contents/01007EF00011E000/Forest/romfs/Stage/Field.szs");
  assert.throws(() => project.getPackagePath("romfs/file", "sdcafiine"), /Wii U/);
  project.configure({ console: "WiiU", gameId: "0005000010184D00" });
  assert.equal(project.getPackagePath("content/Stage/Field.szs", "sdcafiine"), "0005000010184D00/Forest/content/Stage/Field.szs");
  assert.equal(project.getPackagePath("content/Stage/Field.szs", "cemu"), "graphicPacks/WoollyTools/0005000010184D00/Forest/content/Stage/Field.szs");
  assert.throws(() => project.getPackagePath("../escape.bin", "standard"), /escapes/);

  project.record("content/Stage/Field.szs", new Uint8Array([1]));
  const zip = await JSZip.loadAsync(await project.exportLayeredMod({ preset: "sdcafiine" }));
  assert.ok(zip.file("0005000010184D00/Forest/content/Stage/Field.szs"));
  assert.equal(
    await zip.file("Preset/WiiU/0005000010184D00/Forest/CREDITS.md").async("string"),
    PROJECT_CREDITS,
  );
});

test("every layered ZIP preset includes the complete credits file", async () => {
  const cases = [
    { preset: "standard", console: "Switch", gameId: "01007EF00011E000", path: "romfs/file.bin" },
    { preset: "atmosphere", console: "Switch", gameId: "01007EF00011E000", path: "romfs/file.bin" },
    { preset: "emulator", console: "Switch", gameId: "01007EF00011E000", path: "romfs/file.bin" },
    { preset: "sdcafiine", console: "WiiU", gameId: "0005000010184D00", path: "content/file.bin" },
    { preset: "cemu", console: "WiiU", gameId: "0005000010184D00", path: "content/file.bin" },
  ];
  for (const item of cases) {
    const project = createProjectWorkspace({ zip: () => JSZip });
    project.configure({
      projectName: "PresetCredits", console: item.console, gameId: item.gameId, modName: "TestMod",
    });
    project.record(item.path, new Uint8Array([1]));
    const zip = await JSZip.loadAsync(await project.exportLayeredMod({ preset: item.preset }));
    assert.equal(
      await zip.file(`PresetCredits/${item.console}/${item.gameId}/TestMod/CREDITS.md`).async("string"),
      PROJECT_CREDITS,
      `${item.preset} export should contain the complete credits file`,
    );
  }
});

test("secondary mod ZIP merges non-overlapping BYAML keys and imports new paths", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  const original = encodeByaml({ Stage: { Left: 0, Right: 0, Shared: "same" } });
  const current = encodeByaml({ Stage: { Left: 1, Right: 0, Shared: "same" } });
  const incoming = encodeByaml({ Stage: { Left: 0, Right: 2, Shared: "same" }, Added: true });
  project.record("romfs/Stage/Main.byaml", current, "Local edit", "Changed left.", { originalBytes: original });
  const secondary = new JSZip();
  secondary.file("Second/Switch/01007EF00011E000/Forest/romfs/Stage/Main.byaml", incoming);
  secondary.file("Second/Switch/01007EF00011E000/Forest/romfs/Stage/Extra.bin", new Uint8Array([7, 8]));
  const preview = await project.previewSecondaryMod(await secondary.generateAsync({ type: "uint8array" }));
  assert.deepEqual(preview.conflicts, []);
  const result = project.applySecondaryModPreview(preview);
  assert.deepEqual(result.merged, ["romfs/Stage/Main.byaml"]);
  assert.deepEqual(result.added, ["romfs/Stage/Extra.bin"]);
  const merged = decodeByaml(project.state.modified.get("romfs/Stage/Main.byaml").bytes);
  assert.deepEqual(JSON.parse(JSON.stringify(merged.root)), { Stage: { Left: 1, Shared: "same", Right: 2 }, Added: true });
});

test("secondary mod ZIP merges MSBT message edits against the untouched source", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  const original = msbtWithTexts(["First", "Second"]);
  const current = msbtWithTexts(["Local first", "Second"]);
  const incoming = msbtWithTexts(["First", "Incoming second"]);
  project.record("romfs/Message.msbt", current, "Local edit", "Changed a message.", { originalBytes: original });
  const secondary = new JSZip();
  secondary.file("romfs/Message.msbt", incoming);
  const preview = await project.previewSecondaryMod(await secondary.generateAsync({ type: "uint8array" }));
  assert.deepEqual(preview.conflicts, []);
  const result = project.applySecondaryModPreview(preview);
  assert.deepEqual(result.merged, ["romfs/Message.msbt"]);
  const merged = decodeMsbt(project.state.modified.get("romfs/Message.msbt").bytes);
  assert.deepEqual(merged.messages.map((message) => message.text), ["Local first", "Incoming second"]);

  const conflictProject = createProjectWorkspace({ zip: () => JSZip });
  conflictProject.record("romfs/Message.msbt", msbtWithTexts(["Local first", "Second"]), "Local edit",
    "Changed a message.", { originalBytes: msbtWithTexts(["First", "Second"]) });
  const conflictingZip = new JSZip();
  conflictingZip.file("romfs/Message.msbt", msbtWithTexts(["Other first", "Second"]));
  const conflictPreview = await conflictProject.previewSecondaryMod(await conflictingZip.generateAsync({ type: "uint8array" }));
  assert.match(conflictPreview.conflicts[0].reason, /message 0/);
});

test("secondary mod collisions keep the local file unless overwrite is explicit", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  project.record("romfs/Stage/Main.bin", new Uint8Array([1, 2]), "Local edit");
  const secondary = new JSZip();
  secondary.file("romfs/Stage/Main.bin", new Uint8Array([3, 4]));
  const preview = await project.previewSecondaryMod(await secondary.generateAsync({ type: "uint8array" }));
  assert.equal(preview.conflicts.length, 1);
  assert.match(preview.conflicts[0].reason, /Both mods changed/);
  assert.deepEqual(project.applySecondaryModPreview(preview).kept, ["romfs/Stage/Main.bin"]);
  assert.deepEqual([...project.state.modified.get("romfs/Stage/Main.bin").bytes], [1, 2]);
  assert.deepEqual(project.applySecondaryModPreview(preview, { overwriteConflicts: true }).overwritten, ["romfs/Stage/Main.bin"]);
  assert.deepEqual([...project.state.modified.get("romfs/Stage/Main.bin").bytes], [3, 4]);
});

test("secondary mod import rejects duplicate normalized paths and stale previews", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  const duplicateZip = new JSZip();
  duplicateZip.file("First/Switch/01007EF00011E000/A/romfs/Stage/Main.bin", new Uint8Array([1]));
  duplicateZip.file("Second/Switch/01007EF00011E000/B/romfs/Stage/Main.bin", new Uint8Array([2]));
  const duplicatePreview = await project.previewSecondaryMod(await duplicateZip.generateAsync({ type: "uint8array" }));
  assert.equal(duplicatePreview.conflicts.length, 1);
  assert.match(duplicatePreview.conflicts[0].reason, /multiple files/);
  assert.deepEqual(project.applySecondaryModPreview(duplicatePreview).kept, ["romfs/Stage/Main.bin"]);
  assert.equal(project.state.modified.size, 0);

  project.record("romfs/Stage/Main.bin", new Uint8Array([3]), "Local edit");
  const incoming = new JSZip();
  incoming.file("romfs/Stage/Main.bin", new Uint8Array([4]));
  const preview = await project.previewSecondaryMod(await incoming.generateAsync({ type: "uint8array" }));
  project.record("romfs/Stage/Main.bin", new Uint8Array([5]), "Newer local edit");
  assert.throws(() => project.applySecondaryModPreview(preview, { overwriteConflicts: true }), /changed after/);
  assert.deepEqual([...project.state.modified.get("romfs/Stage/Main.bin").bytes], [5]);
});

test("secondary BYAML merge reports delete-versus-edit conflicts", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  const original = encodeByaml({ Stage: { Item: 1 } });
  const current = encodeByaml({ Stage: { Item: 2 } });
  const incoming = encodeByaml({ Stage: {} });
  project.record("romfs/Stage/Main.byaml", current, "Local edit", "Changed item.", { originalBytes: original });
  const secondary = new JSZip();
  secondary.file("romfs/Stage/Main.byaml", incoming);
  const preview = await project.previewSecondaryMod(await secondary.generateAsync({ type: "uint8array" }));
  assert.equal(preview.conflicts.length, 1);
  assert.match(preview.conflicts[0].reason, /edited versus deleted/);
  assert.deepEqual(project.applySecondaryModPreview(preview).kept, ["romfs/Stage/Main.byaml"]);
  assert.deepEqual(JSON.parse(JSON.stringify(decodeByaml(project.state.modified.get("romfs/Stage/Main.byaml").bytes).root)), { Stage: { Item: 2 } });
});

test("secondary structured merge requires an untouched baseline", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  project.record("romfs/Stage/Main.byaml", encodeByaml({ Stage: { Local: 1 } }), "Restored snapshot");
  const secondary = new JSZip();
  secondary.file("romfs/Stage/Main.byaml", encodeByaml({ Stage: { Incoming: 2 } }));
  const preview = await project.previewSecondaryMod(await secondary.generateAsync({ type: "uint8array" }));
  assert.match(preview.conflicts[0].reason, /No untouched source copy/);
});

test("secondary mod paths reject traversal and strip layered ZIP wrappers", async () => {
  const project = createProjectWorkspace({ zip: () => JSZip });
  assert.throws(() => normalizeSecondaryModPath("romfs/../outside.bin"), /unsafe file path/);
  const wrapped = new JSZip();
  wrapped.file("Mod/Switch/01007EF00011E000/Name/romfs/Stage/Field.szs", new Uint8Array([5]));
  const preview = await project.previewSecondaryMod(await wrapped.generateAsync({ type: "uint8array" }));
  assert.equal(preview.entries[0].path, "romfs/Stage/Field.szs");
  const folderPreview = await project.previewSecondaryModFiles([{
    name: "Field.szs",
    webkitRelativePath: "Secondary/romfs/Stage/Field.szs",
    arrayBuffer: async () => Uint8Array.of(6, 7).buffer,
  }]);
  assert.equal(folderPreview.entries[0].path, "romfs/Stage/Field.szs");
  assert.deepEqual([...folderPreview.entries[0].incomingBytes], [6, 7]);
});

test("direct folder export writes only modified files with metadata", async () => {
  const output = new Map();
  function makeDirectory(prefix = "") {
    const directories = new Map();
    return {
      async getDirectoryHandle(name) {
        if (!directories.has(name)) directories.set(name, makeDirectory(`${prefix}${name}/`));
        return directories.get(name);
      },
      async getFileHandle(name) {
        const path = `${prefix}${name}`;
        return {
          async createWritable() {
            return { write: async (bytes) => output.set(path, bytes), close: async () => {} };
          },
        };
      },
    };
  }
  const project = createProjectWorkspace({ zip: () => JSZip });
  project.configure({ projectName: "Disk", console: "Switch", gameId: "01007EF00011E000", modName: "Forest" });
  project.record("romfs/Stage/MainStage.szs", new Uint8Array([8, 9]), "Rebuilt");
  const result = await project.exportToDirectory(makeDirectory());
  assert.equal(result.fileCount, 1);
  assert.deepEqual([...output.get("Disk/Switch/01007EF00011E000/Forest/romfs/Stage/MainStage.szs")], [8, 9]);
  assert.ok(output.has("Disk/Switch/01007EF00011E000/Forest/CHANGELOG.md"));
  assert.ok(output.has("Disk/Switch/01007EF00011E000/Forest/CREDITS.md"));
  assert.equal(output.get("Disk/Switch/01007EF00011E000/Forest/CREDITS.md"), PROJECT_CREDITS);
  assert.equal(output.size, 3, "folder export writes only the modified file and project metadata");
});

test("credits source files and both app views retain the supplied acknowledgements", async () => {
  const rootCredits = await readFile(new URL("../CREDITS.md", import.meta.url), "utf8");
  const webCredits = await readFile(new URL("./CREDITS.md", import.meta.url), "utf8");
  const portal = await readFile(new URL("./studio-portal/index.html", import.meta.url), "utf8");
  const switchTemplate = await readFile(new URL("./switch-toolbox.template.html", import.meta.url), "utf8");
  const switchBrowser = await readFile(new URL("./switch-toolbox-browser.js", import.meta.url), "utf8");
  assert.equal(rootCredits, PROJECT_CREDITS);
  assert.equal(webCredits, PROJECT_CREDITS);
  assert.match(portal, /<summary>Special Thanks &amp; Credits<\/summary>/);
  assert.match(switchTemplate, /id="switchCreditsOpen"/);
  assert.match(switchTemplate, /id="switchCreditsText"/);
  assert.match(switchBrowser, /creditsText\.textContent = PROJECT_CREDITS/);
  for (const name of [
    "ZXMany", "Mayro", "SmallAnt", "Failboat", "Funkyscott47", "TheHopefulLover (Omar)",
    "Star_Of_The_Sea", "Eaglercraft", "KindKid27", "MrGreen", "KillzXGaming",
    "Swiftshine", "AboodXD", "LordNed", "Three.js", "JSZip",
  ]) {
    assert.ok(portal.includes(name), `Studio credits view is missing ${name}`);
  }
  for (const dedication of [
    "This project is dedicated with love to the friends, creators, and communities who helped me find my place in homebrew. Every tool in this workbench is a small thank-you.",
    "KillzXGaming &amp; Contributors — Switch Toolbox (GPL-3.0) for format research and editor inspiration.",
    "Swiftshine — Tangle &amp; gfarch-rs (MIT) for Rust GfArch archive handling.",
    "AboodXD — GTX Extractor (GPL-3.0) &amp; GX2 surface swizzling research.",
    "LordNed — BFRES-Extractor for BFRES subfile extraction architecture.",
  ]) {
    assert.ok(portal.includes(dedication), `Studio credits view is missing: ${dedication}`);
  }
});

test("credits retain the named dedication and complete open-source attributions", () => {
  for (const name of ["ZXMany", "Mayro", "SmallAnt", "Failboat", "Funkyscott47", "TheHopefulLover (Omar)", "Star_Of_The_Sea", "Eaglercraft", "KindKid27", "MrGreen", "KillzXGaming", "Swiftshine", "AboodXD", "LordNed", "Three.js", "JSZip"]) {
    assert.ok(PROJECT_CREDITS.includes(name), `missing credit for ${name}`);
  }
  for (const dedication of [
    "ZXMany, Mayro, SmallAnt, Failboat: For introducing me to the modding community.",
    "Funkyscott47: For inspiring me to start my first homebrew creations—I barely knew you, but you were like a mentor to me in the modding world.",
    "TheHopefulLover (Omar): For being my friend all the way.",
    "Star_Of_The_Sea: For being my emotional support throughout all the highs and lows, good and bad, success and pain.",
    "Eaglercraft & Hosting Haven Community & Homebrew: For showing me that you can do anything no matter what big corps say.",
    "KindKid27, MrGreen, and the Hosting Haven Staff: For being my coding emotional support and letting me in your world :) Love y'all, you're the best people a guy could ask for <3",
    "KillzXGaming & Contributors — Switch Toolbox (GPL-3.0) for format research and editor inspiration.",
    "Swiftshine — Tangle & gfarch-rs (MIT) for Rust GfArch archive handling.",
    "AboodXD — GTX Extractor (GPL-3.0) & GX2 surface swizzling research.",
    "LordNed — BFRES-Extractor for BFRES subfile extraction architecture.",
  ]) {
    assert.ok(PROJECT_CREDITS.includes(dedication), `missing exact credit: ${dedication}`);
  }
});
