export function createMerinoHistory(limit = 30) {
  if (!Number.isInteger(limit) || limit < 2) throw new RangeError("Merino history must keep at least two snapshots.");
  let snapshots = [];
  let index = -1;

  return {
    reset(snapshot) {
      snapshots = [snapshot];
      index = 0;
    },
    push(snapshot) {
      if (index < 0) {
        this.reset(snapshot);
        return;
      }
      snapshots = snapshots.slice(0, index + 1);
      snapshots.push(snapshot);
      if (snapshots.length > limit) snapshots.shift();
      index = snapshots.length - 1;
    },
    moveTo(nextIndex) {
      if (!Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex >= snapshots.length) return null;
      index = nextIndex;
      return snapshots[index];
    },
    get index() { return index; },
    get length() { return snapshots.length; },
    get canUndo() { return index > 0; },
    get canRedo() { return index >= 0 && index < snapshots.length - 1; },
  };
}
