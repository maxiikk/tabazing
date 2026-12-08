// A page script that each test imports afresh (vi.resetModules) adds its listeners to the one window and document the
// tests share, and keeps its timers: an old copy would go on hearing the next test's events (an Escape, a launch
// meant for the next copy). What it adds while tracked is taken off after the test, as closing its page would.
import { vi, afterEach } from 'vitest';

const leftovers = [];
afterEach(() => {
  for (const undo of leftovers.splice(0)) undo();
});

/** From now until the test ends: the listeners added to window and document, and the intervals started. */
export function trackPageListeners() {
  for (const target of [window, document]) {
    const add = target.addEventListener;
    vi.spyOn(target, 'addEventListener').mockImplementation(function (...values) {
      leftovers.push(() => target.removeEventListener(...values));
      return add.apply(this, values);
    });
  }
  const repeat = globalThis.setInterval, stop = globalThis.clearInterval;
  vi.spyOn(globalThis, 'setInterval').mockImplementation((...values) => {
    const id = repeat(...values);
    leftovers.push(() => stop(id));
    return id;
  });
}
