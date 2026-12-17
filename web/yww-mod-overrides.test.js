import assert from "node:assert/strict";
import test from "node:test";
import { normalizeYwwPath, YwwModOverrides } from "./yww-mod-overrides.js";

test("normalizes separators but keeps the game directory hierarchy", () => {
  assert.deepEqual(normalizeYwwPath("\\content\\model\\yoshi"), {
    path: "content/model/yoshi",
    key: "content/model/yoshi",
  });
});

test("rejects traversal and absolute drive paths", () => {
  assert.throws(() => normalizeYwwPath("../meta/title"), /escapes/);
  assert.throws(() => normalizeYwwPath("C:\\game\\content\\file"), /absolute/);
});

test("a higher-priority mod replaces only its matching path", async () => {
  const original = new Map([
    ["content/model/yoshi", new TextEncoder().encode("original model")],
    ["content/mapdata/level01", new TextEncoder().encode("original map")],
  ]);
  const mods = new YwwModOverrides(async (path) => original.get(path) ?? null);

  mods.addMod({
    id: "low",
    name: "Low priority",
    priority: 1,
    files: [
      { path: "content/model/yoshi", bytes: "low model" },
      { path: "content/texture/yoshi", bytes: "new texture" },
    ],
  });
  mods.addMod({
    id: "high",
    name: "High priority",
    priority: 9,
    files: [{ path: "CONTENT/MODEL/YOSHI", bytes: "high model" }],
  });

  const model = await mods.resolve("content/model/yoshi");
  assert.equal(new TextDecoder().decode(model.bytes), "high model");
  assert.equal(model.modId, "high");
  assert.equal(model.source, "mod");

  const map = await mods.resolve("content/mapdata/level01");
  assert.equal(new TextDecoder().decode(map.bytes), "original map");
  assert.equal(map.source, "original");

  const overrides = await mods.listOverrides();
  assert.deepEqual(overrides.map((item) => item.path), [
    "content/model/yoshi",
    "content/texture/yoshi",
  ]);
});

test("disabled mods fall back to original files; missing originals stay missing", async () => {
  const mods = new YwwModOverrides(async (path) => (
    path === "content/model/yoshi" ? new Uint8Array([1, 2, 3]) : null
  ));
  mods.addMod({
    id: "test",
    name: "Test Mod",
    files: [{ path: "content/model/yoshi", bytes: new Uint8Array([9]) }],
  });
  mods.setModState("test", { enabled: false });

  assert.equal((await mods.resolve("content/model/yoshi")).source, "original");
  assert.equal(await mods.resolve("content/unknown"), null);
});

test("rejects path collisions within a mod", () => {
  const mods = new YwwModOverrides(async () => null);
  assert.throws(() => mods.addMod({
    id: "collision",
    name: "Collision",
    files: [
      { path: "content/model/Yoshi", bytes: "a" },
      { path: "content/model/yoshi", bytes: "b" },
    ],
  }), /duplicate paths/i);
});

test("ZIP import removes an optional shared wrapper directory", async () => {
  const fakeZip = {
    loadAsync: async () => ({
      files: {
        "MyMod/content/model/yoshi": {
          name: "MyMod/content/model/yoshi",
          dir: false,
          async: async () => new TextEncoder().encode("replacement"),
        },
        "MyMod/": { name: "MyMod/", dir: true },
      },
    }),
  };
  const mods = new YwwModOverrides(async () => null);
  await mods.addZip({
    id: "zipmod",
    name: "ZIP Mod",
    archiveFile: new ArrayBuffer(0),
    JSZip: fakeZip,
    stripRoot: true,
  });
  const result = await mods.resolve("content/model/yoshi");
  assert.equal(result.source, "mod");
  assert.equal(result.path, "content/model/yoshi");
  assert.equal(new TextDecoder().decode(result.bytes), "replacement");
});

test("folder import removes only the selected folder prefix", async () => {
  const mods = new YwwModOverrides(async () => null);
  await mods.addDirectory({
    id: "foldermod",
    name: "Folder Mod",
    fileList: [{
      name: "yoshi.bin",
      webkitRelativePath: "My Folder Mod/content/model/yoshi.bin",
      arrayBuffer: async () => new TextEncoder().encode("folder replacement").buffer,
    }],
  });
  const result = await mods.resolve("content/model/yoshi.bin");
  assert.equal(result.source, "mod");
  assert.equal(new TextDecoder().decode(result.bytes), "folder replacement");
});

test("mod snapshots remain in memory and never require browser storage", async () => {
  const mods = new YwwModOverrides(async () => null);
  mods.addMod({ id: "snapshot", name: "Snapshot", files: [{ path: "content/model/yoshi.bin", bytes: new Uint8Array([4, 5]) }] });
  const snapshot = await mods.saveOffline();
  assert.equal(snapshot.version, 1);
  assert.deepEqual([...snapshot.mods[0].files[0].bytes], [4, 5]);
  const restored = await YwwModOverrides.restoreOffline(async () => null, snapshot);
  const result = await restored.resolve("content/model/yoshi.bin");
  assert.equal(result.source, "mod");
  assert.deepEqual([...result.bytes], [4, 5]);
});
