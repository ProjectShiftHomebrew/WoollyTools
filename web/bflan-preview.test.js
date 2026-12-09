import assert from "node:assert/strict";
import test from "node:test";

import { getBflanTrackPlot } from "./bflan-preview.js";

test("BFLAN plot preserves keyframe order, frame bounds, and value range", () => {
  const plot = getBflanTrackPlot({
    curveType: "hermite",
    keyframes: [
      { frame: 2, value: 4, slope: 0.5 },
      { frame: 10, value: 8, slope: -0.25 },
    ],
  }, 12);
  assert.equal(plot.frameStart, 0);
  assert.equal(plot.frameEnd, 12);
  assert.equal(plot.curveType, "hermite");
  assert.deepEqual(plot.points, [
    { frame: 2, value: 4, slope: 0.5 },
    { frame: 10, value: 8, slope: -0.25 },
  ]);
  assert.ok(plot.valueMin < 4);
  assert.ok(plot.valueMax > 8);
});

test("BFLAN plot supports constant tracks and a single keyframe", () => {
  const plot = getBflanTrackPlot({
    curveType: "step",
    keyframes: [{ frame: 0, value: -3 }],
  }, 20);
  assert.equal(plot.frameEnd, 20);
  assert.deepEqual(plot.points, [{ frame: 0, value: -3, slope: null }]);
  assert.ok(plot.valueMin < -3);
  assert.ok(plot.valueMax > -3);
});

test("BFLAN plot refuses missing, truncated, invalid, or out-of-order keys", () => {
  assert.throws(() => getBflanTrackPlot({ keyframes: [] }), /no complete keyframe list/);
  assert.throws(() => getBflanTrackPlot({
    keyframes: [{ frame: 0, value: 1 }],
    keyframesOmittedByLimit: true,
  }), /no complete keyframe list/);
  assert.throws(() => getBflanTrackPlot({ keyframes: [{ frame: NaN, value: 1 }] }), /non-finite/);
  assert.throws(() => getBflanTrackPlot({
    keyframes: [{ frame: 2, value: 1 }, { frame: 1, value: 2 }],
  }), /not ordered/);
});
