// The timers a test file leaves behind. A page a test opened keeps its timers (network.js redraws every second, a draw
// waits 250 ms, ...), and they are Node's, not the jsdom window's: one that fires after the file's window is torn down
// fails ("cancelAnimationFrame is not defined") in whatever the worker runs next. Every one still pending when the file
// ends is cleared, before the window goes.
import { afterAll } from 'vitest';

const pending = new Set();
const { setTimeout: startTimeout, setInterval: startInterval, clearTimeout: stopTimeout, clearInterval: stopInterval } = globalThis;

globalThis.setTimeout = function setTimeout(callback, ...rest) {
  if (typeof callback !== 'function') return startTimeout(callback, ...rest);
  const timer = startTimeout(function (...values) { pending.delete(timer); return callback.apply(this, values); }, ...rest);
  pending.add(timer);
  return timer;
};
globalThis.setInterval = function setInterval(callback, ...rest) {
  const timer = startInterval(callback, ...rest);
  pending.add(timer);
  return timer;
};
globalThis.clearTimeout = function clearTimeout(timer) { pending.delete(timer); return stopTimeout(timer); };
globalThis.clearInterval = function clearInterval(timer) { pending.delete(timer); return stopInterval(timer); };

afterAll(() => {
  for (const timer of pending) stopTimeout(timer);
  pending.clear();
});
