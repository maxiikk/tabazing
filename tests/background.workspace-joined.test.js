// background.js + utils/workspace-tabs.js: the tabs that joined a workspace (until they close) are kept. Closing with their
// window, they become its own tabs, as closing the workspace makes them (unless the browser quit with it: then they join it
// again as it puts them back); after the browser (or the extension) started again they join it again; and each workspace
// has the windows opened for it again (kept by their tabs' addresses), never another one.
import { describe, it, expect, vi } from 'vitest';
import { KEY, MESSAGE } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, send, fromSwitcherPage } from './helpers/background.js';
import { getWorkspaces } from '../utils/workspaces.js';

freshWorker();
const member = (id, url, more = {}) => ({ id, url, title: '', pinned: false, used: 0, ...more });
const DOCS = { id: 'docs', name: 'Docs', color: 'blue', key: 2, tabs: [member('start', 'https://docs.example/start', { title: 'Start' }), member('faq', 'https://docs.example/faq', { title: 'FAQ' })] };
const SHOP = { id: 'shop', name: 'Shop', color: 'green', key: 1, tabs: [member('board', 'https://board.example/', { title: 'Board' })] };
const store = async (list, current = null, last = null) => { await chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current, last } }); await flush(5); };
const bindings = () => chrome.storage.session._data.get(KEY.WORKSPACE_TABS) || {};
const windowsKept = () => chrome.storage.session._data.get(KEY.WORKSPACE_WINDOWS) || {};
const joinedKept = () => chrome.storage.local._data.get(KEY.WORKSPACE_JOINED);
const windowPagesKept = () => chrome.storage.local._data.get(KEY.WORKSPACE_WINDOW_PAGES);
async function ask(message) {
  const { respond } = send({ type: MESSAGE.WORKSPACE, ...message }, fromSwitcherPage());
  for (let i = 0; i < 40 && !respond.mock.calls.length; i++) await flush(5);
  return respond.mock.calls[0][0];
}
const membersOf = async (id) => (await getWorkspaces()).list.find((x) => x.id === id).tabs;
const wait = async (milliseconds) => { vi.advanceTimersByTime(milliseconds); await flush(20); };
const joined = (tab, url = tab.url, pinned = false) => ({ workspace: 'docs', tab: tab.id, url, pinned });
// The browser started a while ago (tabs opening now are not the ones it puts back).
const started = () => chrome.storage.session.set({ [KEY.BOOT_AT]: Date.now() - 60000 });
// A tab opened from `opener` (a link): it joins the opener's workspace.
async function openFrom(opener, url) {
  const tab = await chrome.tabs.create({ windowId: opener.windowId, url, openerTabId: opener.id });
  await flush(20);
  return tab;
}
// A tab goes to another page, or its title changes (as Chrome tells it).
function update(tab, changes) {
  const kept = chrome._data.tabs.find((x) => x.id === tab.id);
  Object.assign(kept, changes);
  chrome.tabs.onUpdated._emit(tab.id, changes, structuredClone(kept));
}
// A window closes, as the browser closes it: each of its tabs with it, then the window.
async function closeWindow(windowId) {
  const tabs = chrome._data.tabs.filter((tab) => tab.windowId === windowId);
  await chrome.windows.remove(windowId);
  for (const tab of tabs) chrome.tabs.onRemoved._emit(tab.id, { windowId, isWindowClosing: true });
  chrome.windows.onRemoved._emit(windowId);
  await flush(20);
}
// The worker, stopped while it was idle, starts again (the browser still running): what it kept in storage.session too.
async function wakeWorker() {
  vi.clearAllTimers();
  chrome._clearListeners();
  vi.resetModules();
  environment.background = await import('../background.js');
  await flush(10);
}
// The worker starts again with what is kept: as after the browser started again (`restart`, storage.session is empty then
// and the tabs put back have new ids: `putBack` makes them), or after an update of the extension (`update`: the same tabs).
async function startAgain(how, putBack = () => {}) {
  vi.clearAllTimers();
  chrome._clearListeners();
  chrome.storage.session._data.clear();
  if (how === 'restart') Object.assign(chrome._data, { tabs: [], windows: [] });
  putBack();
  vi.resetModules();
  environment.background = await import('../background.js');
  await flush(10);
  if (how === 'restart') await Promise.all(chrome.runtime.onStartup._emit());
  else await Promise.all(chrome.runtime.onInstalled._emit({ reason: 'update', previousVersion: '6.24.1' }));
  await flush(30);
}

describe('a window that closes keeps the tabs that joined a workspace in it', () => {
  it('they become its own tabs, with the titles they had, once the browser is known to be still open; a New Tab page doesn’t', async () => {
    const { tab: news } = seed('https://news.example/');
    const docsWindow = chrome._addWindow({ focused: false });
    const start = chrome._addTab({ windowId: docsWindow.id, url: 'https://docs.example/start', active: true });
    await started();
    await store([DOCS, SHOP], 'docs');
    const link = await openFrom(start, 'https://link.example/a');
    const blank = await openFrom(start, 'chrome://newtab/');
    update(link, { title: 'Link A' });
    await wait(2000);
    expect(bindings()).toMatchObject({ [link.id]: { docs: '' }, [blank.id]: { docs: '' } });
    expect(joinedKept()).toEqual([joined(link)]); // (by its address: a New Tab page can't be one of its tabs)
    await closeWindow(docsWindow.id);
    await wait(1000);
    expect((await membersOf('docs')).map((x) => x.url)).toEqual(['https://docs.example/start', 'https://docs.example/faq']); // (not yet: the browser may be quitting)
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' }); // (its tabs closed: in use no more)
    await wait(10000);
    expect((await membersOf('docs')).map((x) => [x.url, x.title])).toEqual([['https://docs.example/start', 'Start'], ['https://docs.example/faq', 'FAQ'], ['https://link.example/a', 'Link A']]);
    await wait(2000);
    expect(joinedKept()).toEqual([]);
    expect(news).toBeTruthy();
  });

  it('…pinned as it was, and only while the workspace has room', async () => {
    seed('https://news.example/');
    const docsWindow = chrome._addWindow({ focused: false });
    const start = chrome._addTab({ windowId: docsWindow.id, url: 'https://docs.example/start', active: true });
    const full = { ...SHOP, tabs: Array.from({ length: 300 }, (unused, i) => member('m' + i, 'https://full.example/' + i)) };
    const board = chrome._addTab({ windowId: docsWindow.id, url: 'https://full.example/0' });
    await started();
    await store([DOCS, full], 'docs');
    const pinned = await openFrom(start, 'https://link.example/pinned');
    await chrome.tabs.update(pinned.id, { pinned: true });
    const crowded = await openFrom(board, 'https://link.example/crowded'); // (joins Shop, which is full)
    await wait(2000);
    expect(joinedKept()).toEqual([joined(pinned, 'https://link.example/pinned', true), { ...joined(crowded), workspace: 'shop' }]);
    await closeWindow(docsWindow.id);
    await wait(11000);
    expect((await membersOf('docs')).at(-1)).toMatchObject({ url: 'https://link.example/pinned', pinned: true });
    expect((await membersOf('shop'))).toHaveLength(300);
  });

  it('…not when the browser quits with it (no window is left): they join it again as it puts them back, and stay joined', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    await started();
    await store([DOCS], 'docs');
    const link = await openFrom(start, 'https://link.example/a');
    await wait(2000);
    await closeWindow(window.id);
    await wait(11000);
    expect((await membersOf('docs')).map((x) => x.url)).toEqual(['https://docs.example/start', 'https://docs.example/faq']);
    expect(joinedKept()).toEqual([{ ...joined(link), window: window.id }]); // (gone with its window: until it is known whether the browser quit)
    expect((await getWorkspaces()).current).toBe('docs'); // (still in use when it starts again)
    await startAgain('restart', () => { const { w: back } = seed('https://docs.example/start'); chrome._addTab({ windowId: back.id, url: 'https://link.example/a' }); });
    const again = chrome._data.tabs.find((x) => x.url === 'https://link.example/a');
    expect(again.id).not.toBe(link.id);
    expect(bindings()).toEqual({ [again.id - 1]: { docs: 'start' }, [again.id]: { docs: '' } });
    await wait(2000);
    expect(joinedKept()).toEqual([joined(again)]);
    expect(await membersOf('docs')).toHaveLength(2);
  });

  it('…the last window closed, the browser running on (a Mac): once another window opens, they become its own tabs a moment later, as after any window closed; at the next start a tab at that address is that tab, not a joined one', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    await started();
    await store([DOCS], 'docs');
    const link = await openFrom(start, 'https://link.example/a');
    update(link, { title: 'Link A' });
    await wait(2000);
    await closeWindow(window.id); // (Cmd+Shift+W: the browser keeps running)
    await wait(11000);
    expect(await membersOf('docs')).toHaveLength(2); // (no window: it may have quit)
    const other = chrome._addWindow({ focused: true }); // (Cmd+N)
    chrome.windows.onCreated._emit(other);
    await chrome.tabs.create({ windowId: other.id, url: 'https://news.example/' });
    await flush(20);
    await wait(5000);
    expect(await membersOf('docs')).toHaveLength(2); // (a moment later: a window reopened meanwhile would have its tabs join again)
    await wait(6000);
    expect((await membersOf('docs')).map((x) => [x.url, x.title])).toEqual([['https://docs.example/start', 'Start'], ['https://docs.example/faq', 'FAQ'], ['https://link.example/a', 'Link A']]);
    await wait(2000);
    expect(joinedKept()).toEqual([]);
    await startAgain('restart', () => { seed('https://link.example/a'); });
    const later = chrome._data.tabs.find((x) => x.url === 'https://link.example/a');
    const kept = (await membersOf('docs')).find((x) => x.url === 'https://link.example/a');
    expect(bindings()[later.id]).toEqual({ docs: kept.id });
  });

  it('…and when the worker stopped meanwhile (no window for a long while): the window that opens starts it again, and they become its own tabs all the same', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    await started();
    await store([DOCS], 'docs');
    await openFrom(start, 'https://link.example/a');
    await wait(2000);
    await closeWindow(window.id);
    await wait(11000);
    await wakeWorker(); // (Chrome stopped it, idle; a window opening starts it again)
    const other = chrome._addWindow({ focused: true });
    chrome.windows.onCreated._emit(other);
    await chrome.tabs.create({ windowId: other.id, url: 'https://news.example/' });
    await flush(20);
    await wait(11000);
    expect((await membersOf('docs')).map((x) => x.url)).toEqual(['https://docs.example/start', 'https://docs.example/faq', 'https://link.example/a']);
    await wait(2000);
    expect(joinedKept()).toEqual([]);
  });

  it('…nor when it is reopened at once (the browser’s Reopen closed window): its tabs join again', async () => {
    const { w: window } = seed('https://news.example/');
    const docsWindow = chrome._addWindow({ focused: false });
    const start = chrome._addTab({ windowId: docsWindow.id, url: 'https://docs.example/start', active: true });
    await started();
    await store([DOCS], 'docs');
    await openFrom(start, 'https://link.example/a');
    await wait(2000);
    await closeWindow(docsWindow.id);
    await wait(1000);
    const reopened = chrome._addWindow({ focused: true });
    await chrome.tabs.create({ windowId: reopened.id, url: 'https://docs.example/start' });
    const link = await chrome.tabs.create({ windowId: reopened.id, url: 'https://link.example/a' });
    await flush(20);
    expect(bindings()[link.id]).toEqual({ docs: '' });
    await wait(10000);
    expect(await membersOf('docs')).toHaveLength(2);
    await wait(2000);
    expect(joinedKept()).toEqual([joined(link)]);
    expect(window).toBeTruthy();
  });

  it('a joined tab closed on its own is in it no more, and no longer kept', async () => {
    const { tab: start } = seed('https://docs.example/start');
    await started();
    await store([DOCS], 'docs');
    const link = await openFrom(start, 'https://link.example/a');
    await wait(2000);
    expect(joinedKept()).toEqual([joined(link)]);
    await chrome.tabs.remove(link.id);
    await flush(20);
    await wait(12000);
    expect(joinedKept()).toEqual([]);
    expect(await membersOf('docs')).toHaveLength(2);
  });

  it('what is kept follows the joined tab (another page, pinned, put in another’s place), a moment later; not a page that can’t be one of its tabs, nor one of its own tabs', async () => {
    const { tab: start } = seed('https://docs.example/start');
    await started();
    await store([DOCS], 'docs');
    const link = await openFrom(start, 'https://link.example/a');
    await wait(2000);
    chrome.storage.local.set.mockClear();
    update(link, { url: 'https://link.example/b' });
    update(link, { url: 'https://link.example/c' });
    update(link, { pinned: true });
    await flush(20);
    await wait(2000);
    expect(joinedKept()).toEqual([joined(link, 'https://link.example/c', true)]);
    expect(chrome.storage.local.set.mock.calls.filter(([items]) => KEY.WORKSPACE_JOINED in items)).toHaveLength(1); // (one write for the run of them)
    chrome.tabs.onReplaced._emit(90, link.id);
    await flush(20);
    await wait(2000);
    expect(joinedKept()).toEqual([{ ...joined(link, 'https://link.example/c', true), tab: 90 }]);
    chrome._data.tabs.find((x) => x.id === link.id).id = 90;
    update({ id: 90 }, { url: 'chrome://settings/' });
    await flush(20);
    await wait(2000);
    expect(joinedKept()).toEqual([]);
    update({ id: 90 }, { url: 'https://docs.example/faq' }); // (one of its tabs' page: that tab now)
    await flush(20);
    await wait(2000);
    expect(bindings()[90]).toEqual({ docs: 'faq' });
    expect(joinedKept()).toEqual([]);
  });
});

describe('the browser (or the extension) started again', () => {
  it('the same tabs join again after an update of the extension (what was kept of open tabs is gone)', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    const first = chrome._addTab({ windowId: window.id, url: 'https://link.example/a' });
    const link = chrome._addTab({ windowId: window.id, url: 'https://link.example/a' });
    await chrome.storage.local.set({ [KEY.WORKSPACE_JOINED]: [joined(link, 'https://link.example/a#top')] });
    await store([DOCS], 'docs');
    await startAgain('update');
    expect(bindings()).toEqual({ [start.id]: { docs: 'start' }, [link.id]: { docs: '' } }); // (that tab, not the first at its address)
    expect(first).toBeTruthy();
  });

  it('one the browser puts back later joins again too; one that doesn’t come back is forgotten once it has put its tabs back, and joins nothing after; one of a workspace deleted since, at once', async () => {
    await chrome.storage.local.set({ [KEY.WORKSPACE_JOINED]: [{ workspace: 'docs', tab: 40, url: 'https://late.example/', pinned: false }, { workspace: 'docs', tab: 41, url: 'https://gone.example/', pinned: false }, { workspace: 'deleted', tab: 42, url: 'https://late.example/', pinned: false }] });
    await store([DOCS], null);
    await startAgain('restart', () => seed('https://docs.example/start'));
    const late = await chrome.tabs.create({ windowId: chrome._data.windows[0].id, url: 'https://late.example/' });
    await flush(20);
    expect(bindings()[late.id]).toEqual({ docs: '' });
    await wait(20000);
    await wait(2000);
    expect(joinedKept()).toEqual([{ workspace: 'docs', tab: late.id, url: 'https://late.example/', pinned: false }]);
    const other = chrome._addWindow({ focused: true });
    const gone = await chrome.tabs.create({ windowId: other.id, url: 'https://gone.example/' });
    await flush(20);
    expect(bindings()[gone.id]).toBeUndefined();
  });

  it('a window opened for a workspace is kept by its tabs’ addresses (following them, a moment after they change), until it is closed for good', async () => {
    const { tab: news } = seed('https://news.example/');
    await started();
    await store([DOCS, SHOP], null);
    await ask({ action: 'switch', id: 'docs', where: 'new', sourceTabId: news.id });
    const start = chrome._data.tabs.find((x) => x.url === 'https://docs.example/start');
    expect(windowsKept()).toEqual({ [start.windowId]: 'docs' });
    await wait(2000);
    expect(windowPagesKept()).toEqual([{ workspace: 'docs', urls: ['https://docs.example/start', 'https://docs.example/faq'], window: start.windowId }]);
    await openFrom(start, 'https://link.example/a');
    await wait(2000);
    await wait(2000);
    expect(windowPagesKept()).toEqual([{ workspace: 'docs', urls: ['https://docs.example/start', 'https://docs.example/faq', 'https://link.example/a'], window: start.windowId }]);
    await closeWindow(start.windowId);
    await wait(2000);
    expect(windowPagesKept()).toHaveLength(1); // (not yet: the browser may be quitting)
    await wait(10000);
    await wait(2000);
    expect(windowPagesKept()).toEqual([]);
  });

  it('each workspace has its window again once the browser has put its tabs back: the one opened for it before (the most alike, at least half of its addresses the same), its tabs there its own (or joined it), New Tab pages or not; a new tab there joins it', async () => {
    await chrome.storage.local.set({
      [KEY.WORKSPACE_JOINED]: [{ workspace: 'docs', tab: 1, url: 'https://link.example/a', pinned: false }],
      [KEY.WORKSPACE_WINDOW_PAGES]: [{ workspace: 'docs', urls: ['https://docs.example/start', 'https://docs.example/faq', 'https://link.example/a', 'https://link.example/gone'], window: 7 }],
    });
    await store([DOCS, SHOP], null);
    const windows = {};
    await startAgain('restart', () => {
      windows.main = seed('https://news.example/').w;
      windows.docs = seed('https://docs.example/start').w; // (Start, FAQ, a joined page, a New Tab page)
      for (const url of ['https://docs.example/faq', 'https://link.example/a', 'chrome://newtab/']) chrome._addTab({ windowId: windows.docs.id, url });
    });
    expect(windowsKept()).toEqual({});
    await wait(20000);
    expect(windowsKept()).toEqual({ [windows.docs.id]: 'docs' });
    await wait(2000);
    expect(windowPagesKept()).toEqual([{ workspace: 'docs', urls: ['https://docs.example/start', 'https://docs.example/faq', 'https://link.example/a'], window: windows.docs.id }]);
    const typed = await chrome.tabs.create({ windowId: windows.docs.id, url: 'https://typed.example/' });
    await flush(20);
    expect(bindings()[typed.id]).toEqual({ docs: '' }); // (a new tab there joins Docs, as in a window opened for it)
    expect(windows.main).toBeTruthy();
  });

  it('…never a window it didn’t have, however many of its tabs are there (new tabs there join nothing while all tabs are in use); nor one like its window that holds a page of no workspace, or another one’s tab', async () => {
    await store([DOCS, SHOP], null);
    let main;
    await startAgain('restart', () => {
      main = seed('https://docs.example/start').w; // (Docs' tabs, added to it from here; no window was opened for it)
      for (const url of ['https://docs.example/faq', 'https://news.example/']) chrome._addTab({ windowId: main.id, url });
    });
    await wait(20000);
    expect(windowsKept()).toEqual({});
    const typed = await chrome.tabs.create({ windowId: main.id, url: 'chrome://newtab/' });
    await flush(20);
    expect(bindings()[typed.id]).toBeUndefined();
    const docsWindow = [{ workspace: 'docs', urls: ['https://docs.example/start', 'https://docs.example/faq'], window: 3 }];
    for (const other of ['https://news.example/', 'https://board.example/']) {
      await chrome.storage.local.set({ [KEY.WORKSPACE_WINDOW_PAGES]: docsWindow });
      await startAgain('restart', () => {
        const { w: window } = seed('https://docs.example/start');
        for (const url of ['https://docs.example/faq', other]) chrome._addTab({ windowId: window.id, url });
      });
      await wait(20000);
      expect(windowsKept(), other).toEqual({});
      await wait(2000);
      expect(windowPagesKept(), other).toEqual([]); // (forgotten: no window came back for it)
    }
  });
});
