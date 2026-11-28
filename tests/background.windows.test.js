// background.js: named windows (utils/window-names.js). What a named window is recognized by follows its tabs, a name
// goes with its window (or waits, when it was the last one), and after the browser starts again each name finds its
// window by its tabs.
import { describe, it, expect, vi } from 'vitest';
import { KEY, LIMITS } from '../utils/constants.js';
import { environment, flush, freshWorker } from './helpers/background.js';

freshWorker();
const names = () => chrome.storage.local._data.get(KEY.WINDOW_NAMES);
const setNames = (value) => chrome.storage.local.set({ [KEY.WINDOW_NAMES]: value });
const page = (name) => `https://${name}.example/`;
// A window with tabs on these pages (`id` given), in order.
function windowWith(id, ...pages) {
  chrome._addWindow({ id });
  return pages.map((name, i) => chrome._addTab({ windowId: id, url: page(name), active: i === 0 }));
}
async function reimport() {
  chrome._clearListeners();
  vi.resetModules();
  environment.background = await import('../background.js');
  await flush();
}

describe('a named window’s tabs change', () => {
  it('what it is recognized by follows them, a moment after the last change (one write)', async () => {
    const [first] = windowWith(1, 'a', 'b');
    await setNames({ 1: { name: 'Work', urls: [page('a'), page('b')], t: 5 } });
    await flush();
    chrome.tabs.update(first.id, { url: page('c') }); // (the fake tells onUpdated with the change)
    await flush();
    chrome.tabs.onCreated._emit(chrome._addTab({ windowId: 1, url: page('d') }));
    await flush();
    await vi.advanceTimersByTimeAsync(1999);
    expect(names()[1].urls).toEqual([page('a'), page('b')]);
    chrome.storage.local.set.mockClear();
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(names()[1]).toEqual({ name: 'Work', urls: [page('c'), page('b'), page('d')], t: 5 });
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
  });

  it('every way a tab comes, goes or moves counts; a window closing, or one without a name, doesn’t', async () => {
    windowWith(1, 'a');
    windowWith(2, 'b');
    await setNames({ 1: { name: 'Work', urls: [], t: 5 } });
    await flush();
    const refreshes = async (emit) => {
      emit();
      await flush();
      await vi.advanceTimersByTimeAsync(2000);
      await flush();
      const changed = names()[1].urls.length > 0;
      await setNames({ 1: { name: 'Work', urls: [], t: 5 } });
      await flush();
      return changed;
    };
    expect(await refreshes(() => chrome.tabs.onMoved._emit(1, { windowId: 1, fromIndex: 0, toIndex: 0 }))).toBe(true);
    expect(await refreshes(() => chrome.tabs.onAttached._emit(1, { newWindowId: 1, newPosition: 0 }))).toBe(true);
    expect(await refreshes(() => chrome.tabs.onDetached._emit(1, { oldWindowId: 1, oldPosition: 0 }))).toBe(true);
    expect(await refreshes(() => chrome.tabs.onRemoved._emit(9, { windowId: 1, isWindowClosing: false }))).toBe(true);
    expect(await refreshes(() => chrome.tabs.onRemoved._emit(9, { windowId: 1, isWindowClosing: true }))).toBe(false);
    expect(await refreshes(() => chrome.tabs.onUpdated._emit(1, { title: 'New title' }, { id: 1, windowId: 1 }))).toBe(false); // (its address didn't change)
    expect(await refreshes(() => chrome.tabs.onMoved._emit(2, { windowId: 2, fromIndex: 0, toIndex: 0 }))).toBe(false); // (window 2 has no name)
    expect(names()[2]).toBeUndefined();
  });

  it('a window named while the worker runs is followed from then on', async () => {
    windowWith(1, 'a');
    chrome.tabs.onMoved._emit(1, { windowId: 1, fromIndex: 0, toIndex: 0 }); // (read: no names yet)
    await flush();
    await setNames({ 1: { name: 'Work', urls: [], t: 5 } });
    await flush();
    chrome.tabs.onMoved._emit(1, { windowId: 1, fromIndex: 0, toIndex: 0 });
    await flush();
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    expect(names()[1].urls).toEqual([page('a')]);
  });
});

describe('a named window closes', () => {
  it('while others stay open: its name goes, a moment later', async () => {
    windowWith(1, 'a');
    windowWith(2, 'b');
    await setNames({ 2: { name: 'Work', urls: [page('b')], t: 5 } });
    await flush();
    await chrome.windows.remove(2);
    chrome.windows.onRemoved._emit(2);
    await flush();
    await vi.advanceTimersByTimeAsync(9999);
    expect(names()[2]).toBeDefined();
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(names()).toEqual({});
  });

  it('as the last one (the browser quitting, or a Mac keeping it open): its name waits for the window to come back', async () => {
    windowWith(2, 'b');
    await setNames({ 2: { name: 'Work', urls: [page('b')], t: 5 } });
    await flush();
    await chrome.windows.remove(2);
    chrome.windows.onRemoved._emit(2);
    await flush();
    await vi.advanceTimersByTimeAsync(10000);
    await flush();
    expect(names()).toEqual({ '-1': { name: 'Work', urls: [page('b')], t: 5, pending: Date.now() } });
    // It comes back (Ctrl+Shift+T): its name with it.
    windowWith(7, 'b');
    chrome.windows.onCreated._emit({ id: 7 });
    await flush();
    await vi.advanceTimersByTimeAsync(LIMITS.STARTUP_OPEN_MILLISECONDS);
    await flush();
    expect(names()).toEqual({ 7: { name: 'Work', urls: [page('b')], t: 5 } });
  });

  it('an unnamed window closing changes nothing', async () => {
    windowWith(1, 'a');
    windowWith(2, 'b');
    await setNames({ 1: { name: 'Work', urls: [page('a')], t: 5 } });
    await flush();
    chrome.windows.onRemoved._emit(2);
    await flush();
    await vi.advanceTimersByTimeAsync(10000);
    await flush();
    expect(names()).toEqual({ 1: { name: 'Work', urls: [page('a')], t: 5 } });
  });
});

describe('the browser starts again', () => {
  it('each name goes to the window whose tabs are most like it, once the browser has put them back', async () => {
    await setNames({ 1: { name: 'Work', urls: [page('a'), page('b'), page('c')], t: 5 }, 2: { name: 'Play', urls: [page('x'), page('y')], t: 6 } });
    windowWith(1, 'x', 'y', 'z'); // (window ids start again: 1 is now another window)
    await Promise.all(chrome.runtime.onStartup._emit());
    await flush();
    expect(Object.keys(names()).every((key) => Number(key) < 0)).toBe(true); // none points at a window until matched
    windowWith(2, 'a', 'b', 'c', 'd');
    windowWith(3, 'q');
    await vi.advanceTimersByTimeAsync(LIMITS.STARTUP_OPEN_MILLISECONDS);
    await flush();
    expect(names()).toEqual({
      1: { name: 'Play', urls: [page('x'), page('y'), page('z')], t: 6 },
      2: { name: 'Work', urls: [page('a'), page('b'), page('c'), page('d')], t: 5 },
    });
  });

  it('a name whose window hasn’t come back keeps waiting: a window that comes later, alike enough, gets it', async () => {
    await setNames({ 1: { name: 'Work', urls: [page('a'), page('b')], t: 5 } });
    windowWith(1, 'q');
    await Promise.all(chrome.runtime.onStartup._emit());
    await vi.advanceTimersByTimeAsync(LIMITS.STARTUP_OPEN_MILLISECONDS);
    await flush();
    expect(Object.values(names()).map((entry) => entry.name)).toEqual(['Work']);
    expect(names()[1]).toBeUndefined();
    windowWith(4, 'a', 'b', 'c');
    chrome.windows.onCreated._emit({ id: 4 });
    await flush();
    await vi.advanceTimersByTimeAsync(LIMITS.STARTUP_OPEN_MILLISECONDS);
    await flush();
    expect(names()).toEqual({ 4: { name: 'Work', urls: [page('a'), page('b'), page('c')], t: 5 } });
  });

  it('a worker that starts while names wait looks for their windows (it may have stopped before it did)', async () => {
    await setNames({ '-1': { name: 'Work', urls: [page('a')], t: 5, pending: Date.now() } });
    windowWith(3, 'a');
    await reimport();
    await vi.advanceTimersByTimeAsync(LIMITS.STARTUP_OPEN_MILLISECONDS);
    await flush();
    expect(names()).toEqual({ 3: { name: 'Work', urls: [page('a')], t: 5 } });
  });

  it('with no names, starting writes nothing and a new window reads nothing more', async () => {
    windowWith(1, 'a');
    await Promise.all(chrome.runtime.onStartup._emit());
    chrome.windows.onCreated._emit({ id: 1 });
    await flush();
    await vi.advanceTimersByTimeAsync(LIMITS.STARTUP_OPEN_MILLISECONDS);
    await flush();
    expect(names()).toBeUndefined();
    expect(chrome.windows.getAll).not.toHaveBeenCalledWith(expect.objectContaining({ populate: true }));
  });
});
