const MAX_PREVIEW_KEYFRAMES = 20_000;

export function getBflanTrackPlot(track, frameSize = 0) {
  const keyframes = track?.keyframes;
  if (!Array.isArray(keyframes) || !keyframes.length || track.keyframesOmittedByLimit) {
    throw new Error("This BFLAN track has no complete keyframe list to preview.");
  }
  if (keyframes.length > MAX_PREVIEW_KEYFRAMES) {
    throw new RangeError("This BFLAN track is too large for the preview.");
  }
  const points = keyframes.map((keyframe, index) => {
    const frame = Number(keyframe?.frame);
    const value = Number(keyframe?.value);
    if (!Number.isFinite(frame) || !Number.isFinite(value)) {
      throw new Error(`BFLAN keyframe ${index + 1} has a non-finite frame or value.`);
    }
    if (index > 0 && frame < Number(keyframes[index - 1]?.frame)) {
      throw new Error("BFLAN keyframes are not ordered by frame; the preview will not guess their order.");
    }
    return { frame, value, slope: Number.isFinite(Number(keyframe?.slope)) ? Number(keyframe.slope) : null };
  });
  const lastFrame = Number(frameSize);
  const frameEnd = Math.max(1, Number.isFinite(lastFrame) ? lastFrame : 0, points.at(-1).frame);
  const values = points.map((point) => point.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const padding = rawMin === rawMax ? Math.max(1, Math.abs(rawMin) * 0.1) : (rawMax - rawMin) * 0.12;
  return {
    curveType: String(track.curveType || "unknown"),
    frameStart: Math.min(0, points[0].frame),
    frameEnd,
    valueMin: rawMin - padding,
    valueMax: rawMax + padding,
    points,
  };
}
