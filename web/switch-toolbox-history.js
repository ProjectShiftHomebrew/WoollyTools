export function createSwitchArchiveHistory(limit = 30, maxRetainedBytes = 256 * 1024 * 1024) {
  if (!Number.isInteger(limit) || limit < 2) throw new RangeError("Archive history must keep at least two states.");
  if (!Number.isSafeInteger(maxRetainedBytes) || maxRetainedBytes < 0) {
    throw new RangeError("Archive history byte limit must be a non-negative safe integer.");
  }
  let states = [];
  let index = -1;

  function entriesOf(state) {
    if (Array.isArray(state)) return state;
    if (Array.isArray(state?.entries)) return state.entries;
    return state && "data" in state ? [state] : [];
  }

  function retainedOldBytes() {
    const current = new Set(entriesOf(states.at(-1)).map((entry) => entry.data).filter(Boolean));
    const retained = new Set();
    for (const state of states) {
      for (const entry of entriesOf(state)) {
        if (entry.data && !current.has(entry.data)) retained.add(entry.data);
      }
    }
    return [...retained].reduce((total, bytes) => total + (bytes.byteLength ?? bytes.length ?? 0), 0);
  }

  return {
    reset(state) {
      states = [state];
      index = 0;
    },
    push(state) {
      if (index < 0) {
        this.reset(state);
        return;
      }
      states = states.slice(0, index + 1);
      states.push(state);
      if (states.length > limit) states.shift();
      index = states.length - 1;
      let prunedForMemory = false;
      while (states.length > 1 && retainedOldBytes() > maxRetainedBytes) {
        states.shift();
        index -= 1;
        prunedForMemory = true;
      }
      return { canUndo: index > 0, prunedForMemory };
    },
    move(direction) {
      const next = index + direction;
      if (next < 0 || next >= states.length) return null;
      index = next;
      return states[index];
    },
    get canUndo() { return index > 0; },
    get canRedo() { return index >= 0 && index < states.length - 1; },
  };
}
