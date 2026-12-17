import test from "node:test";
import assert from "node:assert/strict";
import {
  createAssetSource, createGameSource, mergeGameSources, safePath,
} from "./game-source.js";

function fixture() {
  const reads = [];
  const file = (path, text = "") => ({ path, size: text.length,
    readBytes: async () => { reads.push(path); return new TextEncoder().encode(text); } });
  const entries = [
    file("YWW/base/code/pj023_elf_cpp/elf/pj023.elf"),
    file("YWW/base/content/model/a.bin", "base"),
    file("YWW/base/content/level/b.bin", "level"),
    file("YWW/base/meta/meta.xml", "<menu/>"),
    file("YWW/UPDATE DATA (v16)/code/pj023.elf"),
    file("YWW/UPDATE DATA (v16)/content/model/a.bin", "old"),
    file("YWW/UPDATE DATA (v32)/code/pj023.elf"),
    file("YWW/UPDATE DATA (v32)/content/model/a.bin", "new"),
    file("YWW/UPDATE DATA (v32)/meta/meta.xml", "<updated/>"),
    file("Other/UPDATE DATA (v99)/code/pj023.elf"),
    file("Other/UPDATE DATA (v99)/content/model/a.bin", "unrelated"),
    file("YWW/Original/content/level/forbidden.bin", "bad"),
    file("YWW/base/content/../escape.bin", "bad"),
  ];
  return { entries, reads };
}

test("indexes base content/meta lazily and applies matching updates in version order", async () => {
  const { entries, reads } = fixture();
  const source = await createGameSource(entries, entries[0].path);
  assert.equal(source.summary.content, 2);
  assert.equal(source.summary.meta, 1);
  assert.equal(source.summary.overrides, 3);
  assert.deepEqual(reads, []);
  assert.equal(new TextDecoder().decode(await source.read("content/model/a.bin")), "new");
  assert.equal(new TextDecoder().decode(await source.read("content/level/b.bin")), "level");
  assert.equal(new TextDecoder().decode(await source.read("meta/meta.xml")), "<updated/>");
  assert.equal(reads.length, 3);
  assert.equal(source.files.has("content/level/forbidden.bin"), false);
});

test("can mount base assets only for startup diagnostics", async () => {
  const { entries } = fixture();
  const source = await createGameSource(entries, entries[0].path, { includeUpdates: false });
  assert.deepEqual(source.summary.updateRoots, []);
  assert.equal(source.summary.overrides, 0);
  assert.equal(new TextDecoder().decode(await source.read("content/model/a.bin")), "base");
  assert.equal(new TextDecoder().decode(await source.read("meta/meta.xml")), "<menu/>");

  const raw = createAssetSource([
    { path: "Original/YWW/content/model/a.bin", size: 4,
      readBytes: async () => new TextEncoder().encode("base") },
    { path: "Original/YWW/UPDATE DATA (v32)/content/model/a.bin", size: 3,
      readBytes: async () => new TextEncoder().encode("new") },
  ], { includeUpdates: false });
  assert.deepEqual(raw.summary.updateRoots, []);
  assert.equal(new TextDecoder().decode(await raw.read("content/model/a.bin")), "base");
});

test("large game source indexes yield to the browser while checking paths", async () => {
  const entries = [
    { path: "base/code/pj023.rpx", size: 0 },
    ...Array.from({ length: 4001 }, (_, index) => ({
      path: `base/content/asset-${index}.bin`, size: 1,
    })),
  ];
  let browserTurnRan = false;
  setTimeout(() => { browserTurnRan = true; }, 0);
  const source = await createGameSource(entries, entries[0].path);
  assert.equal(browserTurnRan, true);
  assert.equal(source.files.size, 4001);
});

test("unsafe paths, duplicate layer paths and closed sources cannot be used", async () => {
  for (const path of ["../bad", "/root", "C:\\bad", "content/../bad", "content/./bad", "content/\0bad"])
    assert.equal(safePath(path), null);
  const { entries } = fixture();
  await assert.rejects(createGameSource([...entries, entries[1]], entries[0].path), /Duplicate game path/);
  let closed = 0;
  const source = await createGameSource(entries, entries[0].path, { dispose: async () => { closed++; } });
  await source.close(); await source.close();
  assert.equal(closed, 1);
  await assert.rejects(() => source.read("content/model/a.bin"), /closed/);
});

test("a failed update read never falls back silently to the base file", async () => {
  const { entries, reads } = fixture();
  entries.find((entry) => entry.path.includes("v32") && entry.path.endsWith("a.bin")).readBytes =
    async () => { throw new Error("range authorization expired"); };
  const source = await createGameSource(entries, entries[0].path);
  await assert.rejects(() => source.read("content/model/a.bin"), /authorization expired/);
  assert.deepEqual(reads, []);
});

test("Original-labelled source roots are excluded without discarding legitimate original-named assets", async () => {
  const source = await createGameSource([
    { path: "base/content/texture/original.png", size: 0 },
    { path: "Original/content/texture/unsafe.png", size: 0 },
  ], "base/code/pj023.elf");
  assert.equal(source.files.has("content/texture/original.png"), true);
  assert.equal(source.files.has("content/texture/unsafe.png"), false);
});

test("raw Original ZIPs provide assets only and override converted paths, never game code", async () => {
  let codeClosed = 0;
  let assetsClosed = 0;
  const code = await createGameSource([
    { path: "base/code/pj023_elf_cpp/elf/pj023.elf", size: 0,
      readBytes: async () => new Uint8Array() },
    { path: "base/content/model/yoshi.bfres", size: 9,
      readBytes: async () => new TextEncoder().encode("converted") },
    { path: "base/meta/meta.xml", size: 11,
      readBytes: async () => new TextEncoder().encode("<converted/>") },
  ], "base/code/pj023_elf_cpp/elf/pj023.elf", {
    dispose: async () => { codeClosed++; },
  });
  const assets = createAssetSource([
    { path: "Original/Yoshi's Woolly World [AYCE0101]/code/pj023.rpx", size: 3,
      readBytes: async () => new TextEncoder().encode("bad") },
    { path: "Original/Yoshi's Woolly World [AYCE0101]/content/model/yoshi.bfres", size: 3,
      readBytes: async () => new TextEncoder().encode("raw") },
    { path: "Original/Yoshi's Woolly World [AYCE0101]/meta/meta.xml", size: 6,
      readBytes: async () => new TextEncoder().encode("<raw/>") },
  ], { dispose: async () => { assetsClosed++; } });
  assert.equal(assets.files.has("code/pj023.rpx"), false);
  const merged = mergeGameSources(code, assets);
  assert.equal(merged.summary.rawAssetRoot, "Original/Yoshi's Woolly World [AYCE0101]");
  assert.equal(merged.summary.overrides, 2);
  assert.equal(new TextDecoder().decode(await merged.read("content/model/yoshi.bfres")), "raw");
  assert.equal(new TextDecoder().decode(await merged.read("meta/meta.xml")), "<raw/>");
  await merged.close();
  await merged.close();
  assert.equal(codeClosed, 1);
  assert.equal(assetsClosed, 1);
});
