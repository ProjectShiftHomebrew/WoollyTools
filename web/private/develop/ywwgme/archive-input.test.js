import test from "node:test";
import assert from "node:assert/strict";
import { chooseExecutable, readLocalArchive } from "./archive-input.js";
import { BlobWriter, TextReader, ZipWriter, configure } from "./vendor/zip/zip.js";

configure({ useWebWorkers: false });

test("prefers the base RPX while retaining an explicit update selection", () => {
  const entries = [
    { path: "YWW (UPDATE DATA) (v32)/code/pj023_elf_cpp/elf/pj023.elf" },
    { path: "update (v31)/code/pj023.rpx" },
    { path: "update (v32)/code/pj023.rpx" },
    { path: "base/code/pj023.elf" },
    { path: "base/code/pj023_elf_cpp/elf/pj023.elf" },
    { path: "base/code/pj023.rpx" },
  ];
  assert.equal(chooseExecutable(entries), entries[5]);
  assert.equal(chooseExecutable([...entries].reverse()), entries[5]);
  assert.equal(chooseExecutable(entries, { preferUpdate: true }), entries[2]);
  assert.equal(chooseExecutable(entries, { preferElf: true }), entries[4]);
});

test("never selects paths marked Original and accepts an update when it is the only eligible executable", () => {
  const entries = [
    { path: "Original/code/pj023_elf_cpp/elf/pj023.elf" },
    { path: "update (v32)/code/pj023_cpp/elf/pj023.elf" },
  ];
  assert.equal(chooseExecutable(entries), entries[1]);
  assert.equal(chooseExecutable(entries.slice(0, 1)), undefined);
});

test("Windows paths prefer the base RPX unless update is explicitly requested", () => {
  const entries = [
    { path: "YWW\\UPDATE DATA (v32)\\code\\pj023_elf_cpp\\elf\\pj023.elf" },
    { path: "YWW\\base\\code\\pj023.rpx" },
    { path: "YWW\\UPDATE DATA (v32)\\code\\pj023.rpx" },
  ];
  assert.equal(chooseExecutable(entries), entries[1]);
  assert.equal(chooseExecutable(entries, { preferUpdate: true }), entries[2]);
});

test("ignores traversal entries and supports a raw RPX when no ELF exists", () => {
  assert.equal(chooseExecutable([{ path: "../bad.elf" }, { path: "/bad.elf" }]), undefined);
  assert.equal(chooseExecutable([{ path: "code/game.rpx" }]).path, "code/game.rpx");
});

test("loads the base RPX and mounts update assets as overlays", async () => {
  const writer = new ZipWriter(new BlobWriter());
  await writer.add("v32/code/pj023.elf", new TextReader("update"), { level: 0 });
  await writer.add("v32/code/pj023.rpx", new TextReader("selected-update-rpx"), { level: 0 });
  await writer.add("base/code/pj023_elf_cpp/elf/pj023.elf", new TextReader("converted-elf"), { level: 0 });
  await writer.add("base/code/pj023.rpx", new TextReader("selected-base-rpx"), { level: 0 });
  await writer.add("v32/code/cpp/shard.cpp", new TextReader("// source"), { level: 0 });
  await writer.add("base/content/audio/test.wav", new TextReader("base-audio"), { level: 0 });
  await writer.add("v32/content/audio/test.wav", new TextReader("updated-audio"), { level: 0 });
  await writer.add("content/large.bin", new TextReader("unrelated content"), { level: 0 });
  const blob = await writer.close();
  const result = await readLocalArchive(new File([blob], "game.zip"));
  assert.equal(result.path, "base/code/pj023.rpx");
  assert.equal(await result.file.text(), "selected-base-rpx");
  assert.equal(result.cppCount, 1);
  assert.equal(result.source.summary.baseRoot, "base");
  assert.equal(result.source.summary.updateRoots[0], "v32");
  assert.equal(new TextDecoder().decode(await result.source.read("content/audio/test.wav")), "updated-audio");
  await result.source.close();
});

test("defaults to the decompiled base executable", async () => {
  const writer = new ZipWriter(new BlobWriter());
  await writer.add("v32/code/pj023.rpx", new TextReader("update-rpx"), { level: 0 });
  await writer.add("base/code/pj023.rpx", new TextReader("base-rpx"), { level: 0 });
  const blob = await writer.close();
  const result = await readLocalArchive(new File([blob], "game.zip"));
  assert.equal(result.path, "base/code/pj023.rpx");
  assert.equal(await result.file.text(), "base-rpx");
  await result.source.close();
});

test("can select the converted base ELF while still mounting base assets", async () => {
  const writer = new ZipWriter(new BlobWriter());
  await writer.add("base/code/pj023.rpx", new TextReader("base-rpx"), { level: 0 });
  await writer.add(
    "base/code/pj023_elf_cpp/elf/pj023.elf",
    new TextReader("base-elf"),
    { level: 0 },
  );
  await writer.add("base/content/data/gameConfig.txt", new TextReader("config"), { level: 0 });
  const result = await readLocalArchive(
    new File([await writer.close()], "game.zip"),
    { preferElf: true, includeUpdates: false },
  );
  assert.equal(result.path, "base/code/pj023_elf_cpp/elf/pj023.elf");
  assert.equal(await result.file.text(), "base-elf");
  assert.equal(result.source.summary.baseRoot, "base");
  assert.equal(new TextDecoder().decode(await result.source.read("content/data/gameConfig.txt")), "config");
  await result.source.close();
});

test("keeps a ZIP open for later base/meta reads and update overrides", async () => {
  const writer = new ZipWriter(new BlobWriter());
  for (const [path, text] of [
    ["base/code/pj023.rpx", "RPX"],
    ["base/content/audio/test.wav", "base-audio"],
    ["base/meta/meta.xml", "<menu/>"],
    ["update (v32)/code/pj023.rpx", "UPDATE"],
    ["update (v32)/content/audio/test.wav", "updated-audio"],
  ]) await writer.add(path, new TextReader(text), { level: 0 });
  const result = await readLocalArchive(
    new File([await writer.close()], "game.zip"), { build: "update" },
  );
  assert.equal(result.path, "update (v32)/code/pj023.rpx");
  assert.equal(result.source.summary.baseRoot, "base");
  assert.deepEqual(result.source.summary.updateRoots, ["update (v32)"]);
  assert.equal(result.source.summary.overrides, 1);
  assert.equal(new TextDecoder().decode(await result.source.read("content/audio/test.wav")), "updated-audio");
  assert.equal(new TextDecoder().decode(await result.source.read("meta/meta.xml")), "<menu/>");
  await result.source.close();
});

test("opens a local ZIP as raw content/meta assets without requiring an executable", async () => {
  const writer = new ZipWriter(new BlobWriter());
  const expected = "raw-gfa-bytes";
  await writer.add("content/chara/keito/replace_tex.gfa", new TextReader(expected), { level: 0 });
  const result = await readLocalArchive(
    new File([await writer.close()], "yww-raw-runtime-assets.zip"),
    { assetOnly: true },
  );
  assert.equal(result.file, null);
  assert.equal(result.source.summary.content, 1);
  assert.equal(
    new TextDecoder().decode(await result.source.read("content/chara/keito/replace_tex.gfa")),
    expected,
  );
  await result.source.close();
});

test("reports browser limits before attempting to allocate a huge 7z or RAR", async () => {
  for (const name of ["game.7z", "game.rar"]) {
    await assert.rejects(() => readLocalArchive({ name, size: 257 * 1024 ** 2 }),
      /limited to 256 MB/);
  }
});
