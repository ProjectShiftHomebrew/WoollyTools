export function createEditorHistory(maxSnapshots = 30) {
  if (!Number.isInteger(maxSnapshots) || maxSnapshots < 2) {
    throw new RangeError("Edit history must keep at least two snapshots.");
  }
  let snapshots = [];
  let index = -1;

  return {
    reset(value) {
      snapshots = [structuredClone(value)];
      index = 0;
    },
    push(value) {
      if (index < 0) {
        this.reset(value);
        return;
      }
      snapshots = snapshots.slice(0, index + 1);
      snapshots.push(structuredClone(value));
      if (snapshots.length > maxSnapshots) snapshots.shift();
      index = snapshots.length - 1;
    },
    moveTo(nextIndex) {
      if (!Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex >= snapshots.length) return null;
      index = nextIndex;
      return structuredClone(snapshots[index]);
    },
    get index() {
      return index;
    },
    get length() {
      return snapshots.length;
    },
    get canUndo() {
      return index > 0;
    },
    get canRedo() {
      return index >= 0 && index < snapshots.length - 1;
    },
  };
}
