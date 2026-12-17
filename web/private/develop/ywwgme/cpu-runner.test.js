import test from "node:test";
import assert from "node:assert/strict";
import { createCpuRunner } from "./cpu-runner.js";

test("instruction budgets are batches, not a total execution limit; Pause ends the loop", async () => {
  let batches = 0, frames = 0, total = 0, tick = 0;
  const runner = createCpuRunner({
    step: async (budget) => {
      batches++; total += budget;
      assert.ok(budget >= 1000 && budget <= 200000);
      return { category: "instruction_budget", instructions: total };
    },
    yieldFrame: async () => { frames++; if (frames === 12) runner.pause(); },
    now: () => tick++,
  });
  const result = await runner.start();
  assert.equal(result.paused, true);
  assert.equal(batches, 12);
  assert.equal(frames, 12);
  assert.ok(total > 1000000);
  assert.equal(runner.running, false);
});

test("a real runtime stop terminates execution without retrying or hiding it", async () => {
  let batches = 0;
  const runner = createCpuRunner({
    step: async () => ({ category: ++batches === 3 ? "guest_fault" : "instruction_budget" }),
    yieldFrame: async () => {},
  });
  assert.equal((await runner.start()).status.category, "guest_fault");
  assert.equal(batches, 3);
  assert.equal(runner.running, false);
});

test("duplicate starts cannot overlap WASM calls, and Pause waits for the active call", async () => {
  let finish, started;
  const ready = new Promise((resolve) => { started = resolve; });
  let batches = 0;
  const runner = createCpuRunner({
    step: async () => {
      batches++; started();
      await new Promise((resolve) => { finish = resolve; });
      return { category: "instruction_budget" };
    },
    yieldFrame: async () => { throw new Error("Pause should skip the next frame"); },
  });
  const first = runner.start();
  assert.equal(runner.start(), first);
  await ready;
  runner.pause();
  assert.equal(runner.running, true);
  finish();
  assert.equal((await first).paused, true);
  assert.equal(runner.running, false);
  assert.equal(batches, 1);
});

test("rejected or synchronous failures release the runner without auto-retry", async () => {
  let failures = true, batches = 0;
  const runner = createCpuRunner({
    step: () => {
      batches++;
      if (failures) throw new Error("asset read failed");
      return { category: "guest_exit" };
    },
    yieldFrame: async () => {},
  });
  await assert.rejects(runner.start(), /asset read failed/);
  assert.equal(runner.running, false);
  assert.equal(batches, 1);
  failures = false;
  assert.equal((await runner.start()).status.category, "guest_exit");
});
