import assert from "node:assert/strict";
import test from "node:test";
import { rankSwitchFiles } from "./command-palette.js";

const nodes = [
  { name: "MainStage.szs", path: "romfs/Stage/MainStage.szs" },
  { name: "MainStage.bfres", path: "romfs/Model/MainStage.bfres" },
  { name: "PlayerTex.bntx", path: "romfs/Model/PlayerTex.bntx" },
];

test("command palette ranks exact names, prefixes and paths", () => {
  assert.equal(rankSwitchFiles(nodes, "MainStage")[0], nodes[0]);
  assert.deepEqual(rankSwitchFiles(nodes, "Model Player").map((node) => node.name), ["PlayerTex.bntx"]);
  assert.deepEqual(rankSwitchFiles(nodes, "missing"), []);
});

test("command palette respects result limits and empty queries", () => {
  assert.equal(rankSwitchFiles(nodes, "", 30).length, 0);
  assert.equal(rankSwitchFiles(nodes, "romfs", 1).length, 1);
});
