// Named windows: what is kept, what a window is recognized by, and how names find their windows again after a restart.
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  WINDOW_NAMES, cleanWindowNames, getWindowNames, windowNamesOf, windowUrls, similarity, setWindowName, updateWindowUrls, windowNameClosed,
  markWindowNamesPending, matchWindowNames, rematchWindowNames,
} from '../../utils/window-names.js';
import { KEY } from '../../utils/constants.js';

const stored = () => chrome.storage.local._data.get(KEY.WINDOW_NAMES);
const tab = (url, index, extra = {}) => ({ url, index, ...extra });
const urls = (...names) => names.map((name) => `https://${name}.example/`);

afterEach(() => vi.useRealTimers());

describe('cleanWindowNames', () => {
  it('keeps names by window id (negative: waiting), trimmed and shortened, their addresses deduplicated', () => {
    expect(cleanWindowNames({
      7: { name: '  Research  ', urls: ['https://a.example/', 'https://a.example/', 5, ''], t: 3 },
      '-1': { name: 'Old', urls: [], t: 2, pending: 9 },
    })).toEqual({ 7: { name: 'Research', urls: ['https://a.example/'], t: 3 }, '-1': { name: 'Old', urls: [], t: 2, pending: 9 } });
    expect(cleanWindowNames({ 1: { name: 'x'.repeat(200), urls: Array.from({ length: 40 }, (unused, i) => 'https://e.example/' + i) } })[1]).toMatchObject({ name: 'x'.repeat(WINDOW_NAMES.NAME_MAX), t: 0 });
    expect(cleanWindowNames({ 1: { name: 'A', urls: Array.from({ length: 40 }, (unused, i) => 'https://e.example/' + i) } })[1].urls).toHaveLength(WINDOW_NAMES.URLS);
  });
  it('drops what isn’t one: no name, a key that isn’t a window id, not an object', () => {
    expect(cleanWindowNames({ 1: { name: ' ' }, abc: { name: 'A' }, 0: { name: 'Zero' }, 2: null, 3: { name: 5 } })).toEqual({});
    expect(cleanWindowNames(null)).toEqual({});
    expect(cleanWindowNames([{ name: 'A' }])).toEqual({});
    expect(cleanWindowNames('names')).toEqual({});
  });
  it('keeps the most recently given ones, up to COUNT', () => {
    const many = Object.fromEntries(Array.from({ length: WINDOW_NAMES.COUNT + 5 }, (unused, i) => [String(i + 1), { name: 'W' + i, urls: [], t: i + 1 }]));
    const kept = cleanWindowNames(many);
    expect(Object.keys(kept)).toHaveLength(WINDOW_NAMES.COUNT);
    expect(kept[1]).toBeUndefined(); // the oldest went
    expect(kept[WINDOW_NAMES.COUNT + 5].name).toBe('W' + (WINDOW_NAMES.COUNT + 4));
  });
});

describe('windowUrls and similarity', () => {
  it('a window is its first tabs’ addresses, in the tab strip’s order, normalized, without blank or New Tab pages', () => {
    expect(windowUrls([tab('https://b.example/x#top', 2), tab('chrome://newtab/', 0), tab('https://a.example/', 1), tab('about:blank', 3), tab('', 4, { pendingUrl: 'https://c.example/' }), tab('https://a.example/#again', 5)]))
      .toEqual(['https://a.example/', 'https://b.example/x', 'https://c.example/']);
    expect(windowUrls(Array.from({ length: 30 }, (unused, i) => tab('https://e.example/' + i, i)))).toHaveLength(WINDOW_NAMES.URLS);
    expect(windowUrls([])).toEqual([]);
  });
  it('how alike two windows are: the share of addresses they have in common', () => {
    expect(similarity(urls('a', 'b'), urls('b', 'a'))).toBe(1);
    expect(similarity(urls('a', 'b', 'c'), urls('a', 'b', 'd'))).toBe(0.5);
    expect(similarity(urls('a'), urls('b'))).toBe(0);
    expect(similarity([], urls('a'))).toBe(0);
    expect(similarity(urls('a'), [])).toBe(0);
  });
});

describe('naming a window', () => {
  it('setWindowName keeps it with what the window is recognized by; an empty name takes it away', async () => {
    vi.useFakeTimers({ now: 5000, toFake: ['Date'] });
    expect(await setWindowName(3, '  Work ', urls('a', 'b'))).toEqual({ 3: { name: 'Work', urls: urls('a', 'b'), t: 5000 } });
    await setWindowName(4, 'Play');
    expect(windowNamesOf(await getWindowNames())).toEqual({ 3: 'Work', 4: 'Play' });
    await setWindowName(3, '   ');
    expect(stored()).toEqual({ 4: { name: 'Play', urls: [], t: 5000 } });
  });
  it('windowNamesOf: the open windows’ names only (not those waiting for their window)', () => {
    expect(windowNamesOf({ 3: { name: 'Work', urls: [], t: 1 }, '-1': { name: 'Old', urls: [], t: 1, pending: 2 }, 5: { name: 'Waiting', urls: [], t: 1, pending: 2 } })).toEqual({ 3: 'Work' });
  });
  it('updateWindowUrls follows a named window’s tabs, writing only what changed', async () => {
    await setWindowName(3, 'Work', urls('a'));
    chrome.storage.local.set.mockClear();
    expect(await updateWindowUrls(3, urls('a'))).toBe(false);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(await updateWindowUrls(3, urls('a', 'b'))).toBe(true);
    expect(stored()[3].urls).toEqual(urls('a', 'b'));
    expect(await updateWindowUrls(9, urls('a'))).toBe(false); // (no name: nothing kept)
    expect(stored()[9]).toBeUndefined();
  });
});

describe('a named window closing', () => {
  it('with other windows open: its name goes', async () => {
    await setWindowName(3, 'Work', urls('a'));
    await windowNameClosed(3, true);
    expect(stored()).toEqual({});
  });
  it('as the last window: its name waits for it to come back (and no longer follows the id)', async () => {
    vi.useFakeTimers({ now: 7000, toFake: ['Date'] });
    await setWindowName(3, 'Work', urls('a'));
    await windowNameClosed(3, false);
    expect(stored()).toEqual({ '-1': { name: 'Work', urls: urls('a'), t: 7000, pending: 7000 } });
    expect(await updateWindowUrls(3, urls('b'))).toBe(false);
  });
  it('an unnamed window: nothing happens', async () => {
    await windowNameClosed(3, true);
    expect(stored()).toBeUndefined();
  });
});

describe('the browser starting again', () => {
  it('markWindowNamesPending: every name waits for its window (one waiting already keeps its time)', async () => {
    vi.useFakeTimers({ now: 9000, toFake: ['Date'] });
    await chrome.storage.local.set({ [KEY.WINDOW_NAMES]: { 1: { name: 'A', urls: urls('a'), t: 2 }, 2: { name: 'B', urls: urls('b'), t: 1 }, '-1': { name: 'C', urls: urls('c'), t: 3, pending: 100 } } });
    expect(await markWindowNamesPending()).toBe(true);
    const names = stored();
    expect(Object.keys(names).every((key) => Number(key) < 0)).toBe(true);
    expect(Object.values(names).map((entry) => [entry.name, entry.pending]).sort()).toEqual([['A', 9000], ['B', 9000], ['C', 100]]);
    expect(windowNamesOf(await getWindowNames())).toEqual({});
  });
  it('markWindowNamesPending with no names writes nothing', async () => {
    expect(await markWindowNamesPending()).toBe(false);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  const waiting = (name, list, extra = {}) => ({ name, urls: list, t: 1, pending: 1000, ...extra });
  it('matchWindowNames gives each name to the window most like it, at least half alike', () => {
    const names = { '-1': waiting('Work', urls('a', 'b', 'c', 'd')), '-2': waiting('Play', urls('x', 'y')) };
    const windows = [{ id: 11, urls: urls('x', 'y', 'z') }, { id: 12, urls: urls('a', 'b', 'c', 'e') }, { id: 13, urls: urls('q') }];
    expect(matchWindowNames(names, windows, 2000)).toEqual({ 11: { name: 'Play', urls: urls('x', 'y', 'z'), t: 1 }, 12: { name: 'Work', urls: urls('a', 'b', 'c', 'e'), t: 1 } });
  });
  it('the closest pair first, then the name given last; a window with a name keeps it', () => {
    const names = { '-1': waiting('Old', urls('a', 'b'), { t: 1 }), '-2': waiting('New', urls('a', 'b'), { t: 5 }), 12: { name: 'Mine', urls: urls('q'), t: 9 } };
    const windows = [{ id: 11, urls: urls('a', 'b') }, { id: 12, urls: urls('a', 'b') }];
    const out = matchWindowNames(names, windows, 2000);
    expect(out[11].name).toBe('New');
    expect(out[12].name).toBe('Mine');
    expect(out['-1']).toEqual(names['-1']); // (still waiting: another window may come back)
  });
  it('a name less than half alike keeps waiting, for a day', () => {
    const names = { '-1': waiting('Work', urls('a', 'b', 'c')) };
    const windows = [{ id: 11, urls: urls('a', 'x', 'y') }];
    expect(matchWindowNames(names, windows, 1000 + WINDOW_NAMES.PENDING_MILLISECONDS - 1)).toEqual(names);
    expect(matchWindowNames(names, windows, 1000 + WINDOW_NAMES.PENDING_MILLISECONDS)).toEqual({});
  });
  it('rematchWindowNames writes the names back to their windows, and only when something changed', async () => {
    vi.useFakeTimers({ now: 2000, toFake: ['Date'] });
    await chrome.storage.local.set({ [KEY.WINDOW_NAMES]: { '-1': waiting('Work', urls('a', 'b')) } });
    chrome.storage.local.set.mockClear();
    await rematchWindowNames([{ id: 4, urls: urls('q') }]);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(await rematchWindowNames([{ id: 4, urls: urls('a', 'b') }])).toEqual({ 4: { name: 'Work', urls: urls('a', 'b'), t: 1 } });
    expect(windowNamesOf(await getWindowNames())).toEqual({ 4: 'Work' });
    chrome.storage.local.set.mockClear();
    await rematchWindowNames([{ id: 4, urls: urls('a', 'b') }]); // (none waits: nothing to do)
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });
});
