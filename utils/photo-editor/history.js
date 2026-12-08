// The photo editor's history: the states it can go back and forth between, each with what it is called (Undo's name) and
// what it costs in memory (canvases it holds that the step before didn't). It keeps at most `countLimit` steps and drops the
// oldest when the steps' bytes pass `byteLimit` (the first state stays: the picture as it was opened, for comparing).

/** How many bytes of pictures the history may keep: about a quarter of the device's memory, between 128 MB and 768 MB. */
export function historyBudget(deviceMemory = globalThis.navigator && navigator.deviceMemory) {
  const gigabytes = Number.isFinite(deviceMemory) && deviceMemory > 0 ? deviceMemory : 4;
  return Math.round(Math.min(768, Math.max(128, gigabytes * 1024 / 4)) * 1024 * 1024);
}

export function createHistory({ countLimit = 100, byteLimit = historyBudget() } = {}) {
  let entries = [];
  let index = -1;
  const total = () => entries.reduce((sum, entry) => sum + entry.bytes, 0);
  // The oldest steps after the first go first, never the one showing.
  function trim() {
    while (entries.length > 2 && index > 1 && (entries.length > countLimit || total() > byteLimit)) {
      entries.splice(1, 1);
      index--;
    }
  }
  return {
    /** A new state (the steps that were undone are gone). */
    push(label, state, bytes = 0) {
      entries = entries.slice(0, index + 1);
      entries.push({ label, state, bytes: Math.max(0, bytes) });
      index = entries.length - 1;
      trim();
      return entries[index].state;
    },
    reset(label, state, bytes = 0) {
      entries = [{ label, state, bytes }];
      index = 0;
    },
    undo() { if (index > 0) index--; return entries[index] ? entries[index].state : null; },
    redo() { if (index < entries.length - 1) index++; return entries[index] ? entries[index].state : null; },
    jumpTo(wanted) { if (wanted >= 0 && wanted < entries.length) index = wanted; return entries[index] ? entries[index].state : null; },
    get canUndo() { return index > 0; },
    get canRedo() { return index < entries.length - 1; },
    get index() { return index; },
    get current() { return entries[index] ? entries[index].state : null; },
    get first() { return entries[0] ? entries[0].state : null; },
    get bytes() { return total(); },
    /** The steps: [{ label, bytes }] (labels as given). */
    list: () => entries.map(({ label, bytes }) => ({ label, bytes })),
    undoLabel: () => (index > 0 ? entries[index].label : null),
    redoLabel: () => (index < entries.length - 1 ? entries[index + 1].label : null),
  };
}
