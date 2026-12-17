import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createGameSource } from "./game-source.js";
import { mountGameSource } from "./game-mount.js";

function createFakeFs() {
  const directories = new Set(["/"]);
  const nodes = new Map();
  const mkdirTree = (path) => {
    let current = "";
    for (const part of path.split("/").filter(Boolean)) {
      current += `/${part}`;
      directories.add(current);
      if (!nodes.has(current)) nodes.set(current, { isDirectory: true, node_ops: {} });
    }
  };
  return {
    streams: [],
    analyzePath(path) {
      return { exists: directories.has(path) || nodes.has(path) };
    },
    mkdirTree,
    readdir() { return [".", ".."]; },
    rmdir(path) { directories.delete(path); nodes.delete(path); },
    isDir(mode) { return mode === "directory"; },
    stat(path) { return { mode: nodes.get(path)?.isDirectory ? "directory" : "file" }; },
    lookupPath(path) {
      const node = nodes.get(path);
      if (!node) throw new Error(`Missing fake FS node ${path}`);
      return { node };
    },
    createDataFile(directory, name, data) {
      const path = `${directory}/${name}`;
      const contents = new Uint8Array(data);
      nodes.set(path, {
        contents,
        usedBytes: contents.length,
        node_ops: { getattr: (node) => ({ size: node.usedBytes }) },
      });
    },
    writeFile(path, data) {
      const node = nodes.get(path);
      node.contents = data;
      node.usedBytes = data.length;
    },
    unlink(path) { nodes.delete(path); },
  };
}

test("recoverable filesystem errors can be logged and consumed once", async () => {
  const engine = {
    ccall() {},
    FS: {
      analyzePath: () => ({ exists: false }),
      mkdirTree() {},
    },
  };
  const source = {
    files: new Map(),
    summary: { content: 0, meta: 0, updateRoots: [], overrides: 0 },
  };
  const bridge = await mountGameSource(engine, source, { log() {} });
  bridge.reportError("network unavailable");
  assert.equal(bridge.lastError, "network unavailable");
  assert.equal(bridge.takeLastError(), "network unavailable");
  assert.equal(bridge.lastError, "");
});

test("concurrent requests for one game file share a single browser read", async () => {
  let reads = 0;
  const engine = { ccall() {}, FS: createFakeFs() };
  const source = {
    files: new Map([["content/start.bin", { size: 4 }]]),
    summary: { content: 1, meta: 0, updateRoots: [], overrides: 0 },
    async read() {
      reads += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return new Uint8Array([1, 2, 3, 4]);
    },
  };
  const bridge = await mountGameSource(engine, source, { log() {} });
  await Promise.all([
    bridge.ensure("/yww/title/content/start.bin"),
    bridge.ensure("/yww/title/content/start.bin"),
  ]);
  assert.equal(reads, 1);
  assert.equal(bridge.bytesCached, 4);
});

test("GFA contents are mounted at their original archive directory paths", async () => {
  const engine = { ccall() {}, FS: createFakeFs() };
  const archivePath = "content/chara/keito/replace_tex.gfa";
  const expectedPath = "/yww/title/content/chara/keito/replace_tex/replace_tex.bfres";
  const source = {
    files: new Map([[archivePath, { size: 3 }]]),
    summary: { content: 1, meta: 0, updateRoots: [], overrides: 0 },
    async read(path) {
      assert.equal(path, archivePath);
      return new Uint8Array([71, 70, 65]);
    },
  };
  const messages = [];
  const bridge = await mountGameSource(engine, source, {
    log: (message) => messages.push(message),
    extractGfa: async (bytes) => {
      assert.deepEqual([...bytes], [71, 70, 65]);
      return [{ name: "replace_tex.bfres", data: new Uint8Array([1, 2, 3, 4]) }];
    },
  });

  await bridge.ensure(expectedPath);
  assert.deepEqual([...engine.FS.lookupPath(expectedPath).node.contents], [1, 2, 3, 4]);
  assert.ok(messages.some((message) => message.includes("Expanded content/chara/keito/replace_tex.gfa: 1 game files.")));
  assert.equal(bridge.bytesCached, 4);
});

test("GFA expansion follows nested archives without replacing update files", async () => {
  const engine = { ccall() {}, FS: createFakeFs() };
  const archivePath = "content/root.gfa";
  const updatePath = "content/root/nested/override.bin";
  const source = {
    files: new Map([
      [archivePath, { size: 1, update: false }],
      [updatePath, { size: 2, update: true }],
    ]),
    summary: { content: 2, meta: 0, updateRoots: [], overrides: 1 },
    async read(path) {
      if (path === archivePath) return new Uint8Array([1]);
      if (path === updatePath) return new Uint8Array([9, 9]);
      throw new Error(`Unexpected source read: ${path}`);
    },
  };
  const bridge = await mountGameSource(engine, source, {
    log() {},
    extractGfa: async (bytes) => bytes[0] === 1
      ? [
        { name: "nested.gfa", data: new Uint8Array([2]) },
        { name: "nested/override.bin", data: new Uint8Array([3, 3]) },
      ]
      : [{ name: "from_nested.bin", data: new Uint8Array([4, 5, 6]) }],
  });

  await bridge.ensure("/yww/title/content/root/nested/from_nested.bin");
  await bridge.ensure("/yww/title/content/root/nested/override.bin");
  assert.deepEqual(
    [...engine.FS.lookupPath("/yww/title/content/root/nested/from_nested.bin").node.contents],
    [4, 5, 6],
  );
  assert.deepEqual(
    [...engine.FS.lookupPath("/yww/title/content/root/nested/override.bin").node.contents],
    [9, 9],
  );
});

test("large game indexes yield back to the browser during path setup", async () => {
  const engine = { ccall() {}, FS: createFakeFs() };
  const files = new Map(
    Array.from({ length: 2001 }, (_, index) => [
      `content/chunk-${index}.bin`,
      { size: 1 },
    ]),
  );
  const source = {
    files,
    summary: { content: files.size, meta: 0, updateRoots: [], overrides: 0 },
  };
  let browserTurnRan = false;
  const messages = [];
  setTimeout(() => { browserTurnRan = true; }, 0);
  await mountGameSource(engine, source, { log: (message) => messages.push(message) });
  assert.equal(browserTurnRan, true);
  assert.ok(messages.some((message) => message.includes("Indexing game files:")));
});

test("C++ stdio suspends for asset reads, uses update bytes, evicts only closed files, and reports failures",
  { skip: !process.env.YWW_FILESYSTEM_PROBE }, async () => {
  assert.ok(process.env.YWW_FILESYSTEM_PROBE, "Compile filesystem-probe.cpp and set YWW_FILESYSTEM_PROBE to its JS path.");
  globalThis.window = {};
  const js = process.env.YWW_FILESYSTEM_PROBE;
  const { default: create } = await import(pathToFileURL(js));
  const engine = await create({ wasmBinary: new Uint8Array(await readFile(js.replace(/\.js$/, ".wasm"))) });
  const reads = [];
  const file = (path, text) => ({ path, size: text.length,
    readBytes: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      reads.push(path);
      return new TextEncoder().encode(text);
    } });
  const source = await createGameSource([
    file("base/code/pj023.elf", ""),
    file("base/content/a.bin", "BASE"),
    file("base/content/b.bin", "SECOND"),
    file("base/meta/meta.xml", "<meta/>"),
    file("update (v32)/code/pj023.elf", ""),
    file("update (v32)/content/a.bin", "PATCH"),
  ], "base/code/pj023.elf");
  const bridge = await mountGameSource(engine, source, { cacheBytes: 12 });
  engine.ccall("filesystem_probe_enable_source", null, [], []);
  assert.equal(reads.length, 0);
  assert.equal(source.files.get("content/a.bin").size, 5);
  const probe = (testCase) => engine._filesystem_probe_case(testCase);
  const checksum = (text) => [...text].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  assert.equal(await probe(0), checksum("PATCH"));
  assert.equal(await probe(1), checksum("<meta/>"));
  assert.equal(await probe(2), checksum("SECOND"));
  assert.ok(bridge.bytesCached <= 12);
  assert.equal(await probe(0), checksum("PATCH"));
  assert.equal(reads.filter((path) => path.endsWith("/a.bin")).length, 2);
  assert.equal(await probe(3), -1);
  const pinned = await mountGameSource(engine, source, { cacheBytes: 12 });
  await pinned.ensure("/yww/title/content/a.bin");
  const held = engine.FS.open("/yww/title/content/a.bin", "r");
  try {
    await pinned.ensure("/yww/title/meta/meta.xml");
    await pinned.ensure("/yww/title/content/b.bin");
    const first = new Uint8Array(1);
    assert.equal(engine.FS.read(held, first, 0, 1, 0), 1);
    assert.equal(first[0], "P".charCodeAt(0));
    assert.ok(pinned.bytesCached <= 12);
  } finally { engine.FS.close(held); }
  source.files.get("content/b.bin").readBytes = async () => { throw new Error("network unavailable"); };
  // Fresh mount forces a read rather than retaining the earlier cache.
  const failedBridge = await mountGameSource(engine, source);
  assert.equal(await probe(2), -2);
  assert.match(failedBridge.lastError, /network unavailable/);
  assert.match(failedBridge.takeLastError(), /network unavailable/);
  assert.equal(failedBridge.lastError, "");
  await source.close();
});
