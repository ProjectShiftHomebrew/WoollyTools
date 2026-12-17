// Continuous execution is a sequence of bounded, non-overlapping WASM calls.
// Yield between calls so input/Pause/painting can run; there is no total cap.
export function createCpuRunner({
  step, onStatus = () => {},
  yieldFrame = () => new Promise((resolve) => requestAnimationFrame(resolve)),
  now = () => performance.now(),
  initialBudget = 10000, minBudget = 1000, maxBudget = 200000, targetMs = 8,
}) {
  let active = null;
  let pauseRequested = false;
  let running = false;
  return {
    get running() { return running; },
    pause() { pauseRequested = true; },
    start() {
      if (active) return active;
      pauseRequested = false;
      running = true;
      active = Promise.resolve().then(async () => {
        let status;
        let budget = Math.max(minBudget, Math.min(maxBudget, initialBudget));
        try {
          while (!pauseRequested) {
            const began = now();
            status = await step(budget);
            onStatus(status);
            // A real stop takes precedence over a simultaneously requested
            // pause. Do not resume faults or hide them behind "Paused".
            if (status.category !== "instruction_budget")
              return { paused: false, status };
            if (pauseRequested) break;
            const elapsed = Math.max(0.25, now() - began);
            const factor = Math.max(0.5, Math.min(2, targetMs / elapsed));
            budget = Math.max(minBudget, Math.min(maxBudget, Math.round(budget * factor)));
            await yieldFrame();
          }
          return { paused: true, status };
        } finally {
          running = false;
          active = null;
        }
      });
      return active;
    },
  };
}
