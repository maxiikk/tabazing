// background.js + utils/workspace-tabs.js: the workspaces' open tabs. Switching to one (its tabs opened again when none is
// open, in this window or a new one, asleep until visited), what leaving the one before does, MESSAGE.WORKSPACE's other
// actions, and following the tabs: which one joins or is kept in a workspace, a member that follows its tab, the one in use
// following the tab you go to, a browser start, the toolbar's title.
import { describe, it, expect, vi } from 'vitest';
import { MESSAGE, KEY } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, fromSwitcherPage, fromPage, send } from './helpers/background.js';
import { getWorkspaces, getWorkspacePending } from '../utils/workspaces.js';

freshWorker();
const background = () => environment.background;
const member = (id, url, more = {}) => ({ id, url, title: '', pinned: false, used: 0, ...more });
const DOCS = { id: 'docs', name: 'Docs', color: 'blue', key: 2, tabs: [member('start', 'https://docs.example/start', { title: 'Start', used: 10 }), member('faq', 'https://docs.example/faq', { title: 'FAQ', used: 30, pinned: true }), member('api', 'https://docs.example/api', { title: 'API', used: 20 })] };
const SHOP = { id: 'shop', name: 'Shop', color: 'green', key: 1, tabs: [member('pr', 'https://dev.azure.com/contoso/shop/pr/1', { title: 'PR 1' }), member('board', 'https://board.example/', { title: 'Board' })], sites: ['wrike.com'] };
const store = async (list, current = null, last = null) => { await chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current, last } }); await flush(5); };
const setPreferences = async (preferences) => { await chrome.storage.local.set({ [KEY.PREFERENCES]: preferences }); await flush(10); };
const bindings = () => chrome.storage.session._data.get(KEY.WORKSPACE_TABS) || {};
const windowsKept = () => chrome.storage.session._data.get(KEY.WORKSPACE_WINDOWS) || {};
const membersOf = async (id) => (await getWorkspaces()).list.find((x) => x.id === id).tabs;
const tabsIn = (windowId) => chrome._data.tabs.filter((tab) => tab.windowId === windowId).sort((first, second) => first.index - second.index);
const tabAt = (url) => chrome._data.tabs.find((tab) => tab.url === url);
const toasts = () => chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === MESSAGE.PAGE_TOAST).map(([tabId, message]) => [tabId, message.text]);
const wait = async (milliseconds) => { vi.advanceTimersByTime(milliseconds); await flush(20); };
// The browser started a while ago (tabs opening now are not the ones it puts back).
const started = () => chrome.storage.session.set({ [KEY.BOOT_AT]: Date.now() - 60000 });
async function ask(message) {
  const { result, respond } = send({ type: MESSAGE.WORKSPACE, ...message }, fromSwitcherPage());
  expect(result).toBe(true);
  for (let i = 0; i < 40 && !respond.mock.calls.length; i++) await flush(5);
  await flush(10);
  return respond.mock.calls[0][0];
}
// A tab goes to another page (as Chrome tells it).
function navigate(tab, url, title) {
  const kept = chrome._data.tabs.find((x) => x.id === tab.id);
  kept.url = url;
  delete kept.pendingUrl;
  if (title !== undefined) kept.title = title;
  chrome.tabs.onUpdated._emit(tab.id, { url, status: 'loading' }, structuredClone(kept));
}
function retitle(tab, title) {
  const kept = chrome._data.tabs.find((x) => x.id === tab.id);
  kept.title = title;
  chrome.tabs.onUpdated._emit(tab.id, { title }, structuredClone(kept));
}
async function activate(tab) {
  chrome._data.tabs.forEach((x) => { if (x.windowId === tab.windowId) x.active = x.id === tab.id; });
  chrome.tabs.onActivated._emit({ tabId: tab.id, windowId: tab.windowId });
  await flush(10);
}

describe('switching to a workspace none of whose tabs is open', () => {
  it('opens them all in this window, in their order after its tabs, pinned ones pinned, the one shown last on screen, the others asleep until visited', async () => {
    const { tab, w: window } = seed('https://news.example/');
    await store([DOCS]);
    const answer = await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id, windowId: window.id });
    expect(tabsIn(window.id).map((x) => x.url)).toEqual(['https://news.example/', 'https://docs.example/start', 'https://docs.example/faq', 'https://docs.example/api']);
    const faq = tabAt('https://docs.example/faq');
    expect(answer).toEqual({ ok: true, name: 'Docs', opened: 3, tabId: faq.id, state: 'opened' }); // (FAQ was shown last)
    expect(faq).toMatchObject({ active: true, pinned: true, discarded: false });
    expect(chrome.tabs.create.mock.calls[0][0]).toMatchObject({ url: 'https://docs.example/faq', active: true }); // (made first: on screen at once)
    expect([tabAt('https://docs.example/start'), tabAt('https://docs.example/api')].map((x) => [x.active, x.discarded])).toEqual([[false, true], [false, true]]);
    expect(bindings()).toEqual({ [tabAt('https://docs.example/start').id]: { docs: 'start' }, [faq.id]: { docs: 'faq' }, [tabAt('https://docs.example/api').id]: { docs: 'api' } });
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: null });
    expect(toasts()).toEqual([[faq.id, 'Workspace Docs: 3 tabs opened']]); // (the switcher has closed: the page says it)
    expect(chrome.windows.update).toHaveBeenCalledWith(window.id, { focused: true });
  });

  it('Settings: they load at once; with no tab shown last, the first is shown', async () => {
    const { tab } = seed('https://news.example/');
    await setPreferences({ workspaceLazy: false });
    await store([{ ...DOCS, tabs: DOCS.tabs.map((x) => ({ ...x, used: 0 })) }]);
    const answer = await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id });
    expect(answer.tabId).toBe(tabAt('https://docs.example/start').id);
    expect(chrome.tabs.discard).not.toHaveBeenCalled();
  });

  it('Settings: in a new window, kept as its window: they open there again; `where` says otherwise', async () => {
    const { tab, w: window } = seed('https://news.example/');
    await setPreferences({ workspaceWindow: 'new' });
    await store([DOCS]);
    const answer = await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id });
    const opened = tabAt('https://docs.example/faq').windowId;
    expect(opened).not.toBe(window.id);
    expect(chrome.windows.create).toHaveBeenCalledWith({ url: 'https://docs.example/faq', focused: true });
    expect(tabsIn(opened).map((x) => x.url)).toEqual(['https://docs.example/start', 'https://docs.example/faq', 'https://docs.example/api']);
    expect(answer.tabId).toBe(tabAt('https://docs.example/faq').id);
    expect(windowsKept()).toEqual({ [opened]: 'docs' });
    // Its tabs close (the window stays, with another tab): next time they open in its window, whatever Settings say.
    chrome._addTab({ windowId: opened, url: 'https://other.example/' });
    await chrome.tabs.remove(tabsIn(opened).filter((x) => x.url.startsWith('https://docs.example/')).map((x) => x.id));
    await setPreferences({ workspaceWindow: 'current' });
    await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id });
    expect(tabAt('https://docs.example/start').windowId).toBe(opened);
    await chrome.tabs.remove(tabsIn(opened).filter((x) => x.url.startsWith('https://docs.example/')).map((x) => x.id));
    await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id, where: 'current' });
    expect(tabAt('https://docs.example/start').windowId).toBe(window.id);
  });

  it('Chrome: a tab whose address isn’t there yet goes to sleep once it is, unless it was shown meanwhile', async () => {
    const { tab, w: window } = seed('https://news.example/');
    await store([DOCS]);
    chrome.tabs.create.mockImplementation(async (options) => { // (as Chrome answers: the address is pending)
      const made = chrome._addTab({ windowId: options.windowId, index: options.index, url: '', pendingUrl: options.url, active: options.active !== false, pinned: !!options.pinned, status: 'loading' });
      chrome.tabs.onCreated._emit(structuredClone(made));
      return structuredClone(made);
    });
    await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id, windowId: window.id });
    expect(chrome.tabs.discard).not.toHaveBeenCalled();
    const [start, api] = ['https://docs.example/start', 'https://docs.example/api'].map((url) => chrome._data.tabs.find((x) => x.pendingUrl === url));
    navigate({ id: start.id }, 'https://docs.example/start');
    await flush(20);
    expect(chrome.tabs.discard).toHaveBeenCalledWith(start.id);
    chrome._data.tabs.find((x) => x.id === api.id).active = true; // (shown before its address came)
    navigate({ id: api.id }, 'https://docs.example/api');
    await flush(20);
    expect(chrome.tabs.discard).not.toHaveBeenCalledWith(api.id);
  });

  it('one the browser won’t open is left out; when it is the one to show, the first that opened is shown', async () => {
    const { tab, w: window } = seed('https://news.example/');
    await store([DOCS]);
    chrome.tabs.create.mockImplementation(async (options) => {
      if (options.url === 'https://docs.example/faq') throw new Error('Illegal URL');
      const made = chrome._addTab({ windowId: options.windowId, index: options.index, url: options.url, active: options.active !== false, pinned: !!options.pinned });
      chrome.tabs.onCreated._emit(structuredClone(made));
      return structuredClone(made);
    });
    const answer = await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id });
    const start = tabAt('https://docs.example/start');
    expect(answer).toMatchObject({ opened: 2, tabId: start.id, state: 'opened' });
    expect(start).toMatchObject({ active: true, discarded: false }); // (made shown, not asleep)
    expect(tabsIn(window.id).map((x) => x.url)).toEqual(['https://news.example/', 'https://docs.example/start', 'https://docs.example/api']);
  });

  it('none to open and none open: nothing opens (the switcher says it has none); one unknown, or an action that isn’t one, is refused; only the switcher may ask', async () => {
    const { tab } = seed('https://news.example/');
    await store([{ ...DOCS, tabs: [] }]);
    expect(await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id })).toEqual({ ok: true, name: 'Docs', opened: 0, state: 'empty' });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(await ask({ action: 'switch', id: 'nope' })).toEqual({ ok: false, error: 'no such workspace' });
    expect(await ask({ action: 'explode', id: 'docs' })).toEqual({ ok: false, error: 'unknown action' });
    expect(await ask({ action: 'toString', id: 'docs' })).toEqual({ ok: false, error: 'unknown action' });
    expect(send({ type: MESSAGE.WORKSPACE, action: 'switch', id: 'docs' }, fromPage(tab)).result).toBeUndefined();
    expect(send({ type: MESSAGE.WORKSPACE, action: 7 }, fromSwitcherPage()).result).toBeUndefined();
  });
});

describe('switching to one that is open', () => {
  it('shows its tab used last (in its window), opens nothing; from one of its tabs, says so (the page then shows the switcher)', async () => {
    const { tab, w: window } = seed('https://news.example/');
    const other = chrome._addWindow({ focused: false });
    const start = chrome._addTab({ windowId: other.id, url: 'https://docs.example/start' });
    const api = chrome._addTab({ windowId: other.id, url: 'https://docs.example/api' });
    await chrome.storage.session.set({ [KEY.MRU]: [tab.id, api.id, start.id] });
    await store([DOCS]);
    expect(await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id })).toEqual({ ok: true, name: 'Docs', opened: 0, tabId: api.id, state: 'shown' });
    expect(chrome.tabs.update).toHaveBeenCalledWith(api.id, { active: true });
    expect(chrome.windows.update).toHaveBeenCalledWith(other.id, { focused: true });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(await ask({ action: 'switch', id: 'docs', sourceTabId: start.id })).toMatchObject({ tabId: start.id, state: 'here' });
    expect(window).toBeTruthy();
  });

  it('without focus (the switcher only shows its tabs): it is the one in use, nothing is shown', async () => {
    seed('https://docs.example/start');
    await store([DOCS, SHOP], 'shop');
    expect(await ask({ action: 'switch', id: 'docs', focus: false })).toEqual({ ok: true, name: 'Docs', opened: 0 });
    expect(chrome.tabs.update).not.toHaveBeenCalled();
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: 'shop' });
  });
});

describe('leaving the one in use before (Settings)', () => {
  // Shop's tabs: its PR (a member), a joined page, a page its rule takes in, a pinned tab (its rule takes pinned ones), a New Tab
  // page joined to it, and a page in Docs too. Docs is closed.
  async function shopOpen(preferences) {
    const { tab: pr, w: window } = seed('https://dev.azure.com/contoso/shop/pr/1');
    const joined = chrome._addTab({ windowId: window.id, url: 'https://joined.example/', title: 'Joined', lastAccessed: 500 });
    const ruled = chrome._addTab({ windowId: window.id, url: 'https://www.wrike.com/task/1', title: 'Task', audible: true });
    const pinned = chrome._addTab({ windowId: window.id, url: 'https://mail.example/', pinned: true });
    const blank = chrome._addTab({ windowId: window.id, url: 'chrome://newtab/' });
    const both = chrome._addTab({ windowId: window.id, url: 'https://docs.example/api' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [joined.id]: { shop: '' }, [blank.id]: { shop: '' }, [both.id]: { shop: '' } } });
    await setPreferences(preferences);
    await store([{ ...SHOP, pinned: true }, DOCS], 'shop');
    return { pr, joined, ruled, pinned, blank, both, window };
  }

  it('keep (the default): its tabs stay as they are', async () => {
    const { pr } = await shopOpen({});
    await ask({ action: 'switch', id: 'docs', sourceTabId: pr.id });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: 'shop' });
  });

  it('sleep: its tabs go to sleep, not one shown or playing, nor one in the new one, nor the page it was asked from', async () => {
    const { pr, joined, ruled, pinned, blank, both } = await shopOpen({ workspaceLeave: 'sleep' });
    await ask({ action: 'switch', id: 'docs', sourceTabId: pr.id });
    const slept = chrome.tabs.discard.mock.calls.map(([id]) => id);
    expect(slept.sort()).toEqual([joined.id, pinned.id, blank.id].sort());
    expect(slept).not.toContain(pr.id); // (the page the shortcut was pressed on)
    expect(slept).not.toContain(ruled.id); // (playing)
    expect(slept).not.toContain(both.id); // (in Docs too: Docs is open, so it is the one shown)
    expect(chrome._data.tabs.find((x) => x.id === both.id).active).toBe(true);
  });

  it('close: its tabs close, after the new one’s opened, staying in it: joined ones and those its rules took in are its tabs now', async () => {
    const { pr, joined, ruled, pinned, blank, both } = await shopOpen({ workspaceLeave: 'close' });
    await ask({ action: 'switch', id: 'docs', sourceTabId: pr.id });
    const closed = chrome.tabs.remove.mock.calls.flatMap(([ids]) => [].concat(ids));
    expect(closed.sort()).toEqual([joined.id, ruled.id, blank.id].sort());
    expect(chrome._data.tabs.some((x) => x.id === pr.id)).toBe(true); // (the page it was asked from)
    expect(chrome._data.tabs.some((x) => x.id === pinned.id)).toBe(true); // (pinned, not one of its tabs)
    expect(chrome._data.tabs.some((x) => x.id === both.id)).toBe(true); // (in Docs)
    expect((await membersOf('shop')).map((x) => [x.url, x.title])).toEqual([
      ['https://dev.azure.com/contoso/shop/pr/1', 'PR 1'], ['https://board.example/', 'Board'], ['https://joined.example/', 'Joined'], ['https://www.wrike.com/task/1', 'Task'],
    ]);
    expect((await membersOf('shop'))[2].used).toBe(500); // (when it was last shown: opened first next time)
    expect(tabsIn(pr.windowId).map((x) => x.url)).toEqual(['https://dev.azure.com/contoso/shop/pr/1', 'https://mail.example/', 'https://docs.example/api']); // (Docs was open: its tab shown)
  });

  it('close, switching to a closed one: its tabs open first, then the old one’s close', async () => {
    const { tab: pr, w: window } = seed('https://dev.azure.com/contoso/shop/pr/1');
    chrome._addTab({ windowId: window.id, url: 'https://board.example/' });
    await setPreferences({ workspaceLeave: 'close' });
    await store([SHOP, DOCS], 'shop');
    await ask({ action: 'switch', id: 'docs', sourceTabId: pr.id });
    expect(tabsIn(window.id).map((x) => x.url)).toEqual(['https://dev.azure.com/contoso/shop/pr/1', 'https://docs.example/start', 'https://docs.example/faq', 'https://docs.example/api']);
    expect(chrome.tabs.create.mock.invocationCallOrder[0]).toBeLessThan(chrome.tabs.remove.mock.invocationCallOrder[0]);
    expect(chrome.tabs.remove).toHaveBeenCalledTimes(1);
  });

  it('from the switcher only showing its tabs: it waits until the switcher closes, and spares the tab you are on and the one it was opened over', async () => {
    const { pr, joined } = await shopOpen({ workspaceLeave: 'close' });
    const docsTab = chrome._addTab({ windowId: pr.windowId, url: 'https://docs.example/start' });
    await ask({ action: 'switch', id: 'docs', focus: false });
    await ask({ action: 'switch', id: 'shop', focus: false }); // (going through the buttons)
    await ask({ action: 'switch', id: 'docs', focus: false });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    await activate(docsTab); // (chosen in the switcher)
    send({ type: MESSAGE.CLOSED, reason: 'switch', launch: null, sourceTab: pr.id, window: pr.windowId }, fromSwitcherPage());
    await flush(40);
    const closed = chrome.tabs.remove.mock.calls.flatMap(([ids]) => [].concat(ids));
    expect(closed).toContain(joined.id);
    expect(closed).not.toContain(pr.id); // (the tab it was opened over)
    expect(closed).not.toContain(docsTab.id);
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: 'shop' });
    chrome.tabs.remove.mockClear();
    send({ type: MESSAGE.CLOSED, reason: 'cancel', launch: null }, fromSwitcherPage()); // (once)
    await flush(20);
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  });

  it('from the switcher, back to the one it started with: nothing leaves', async () => {
    const { pr } = await shopOpen({ workspaceLeave: 'sleep' });
    await ask({ action: 'switch', id: 'docs', focus: false });
    await ask({ action: 'leave' });
    await ask({ action: 'switch', id: 'shop', focus: false });
    send({ type: MESSAGE.CLOSED, reason: 'switch', launch: null }, fromSwitcherPage());
    await flush(40);
    expect(chrome.tabs.discard).not.toHaveBeenCalled();
    expect(pr).toBeTruthy();
  });
});

describe('the other actions', () => {
  it('open-members: its closed tabs (or those asked for) in the window asked for, else where its tabs are; the first shown; behind: none shown, all loading', async () => {
    const { tab, w: window } = seed('https://news.example/');
    const other = chrome._addWindow({ focused: false });
    chrome._addTab({ windowId: other.id, url: 'https://docs.example/start' });
    await store([DOCS]);
    const answer = await ask({ action: 'open-members', id: 'docs', memberIds: ['api'] });
    const api = tabAt('https://docs.example/api');
    expect(answer).toEqual({ ok: true, opened: 1, tabId: api.id, tabIds: [api.id] });
    expect(api).toMatchObject({ windowId: other.id, active: true }); // (where its tabs are)
    expect(chrome.tabs.discard).not.toHaveBeenCalled();
    const behind = await ask({ action: 'open-members', id: 'docs', windowId: window.id, focus: false });
    const faq = tabAt('https://docs.example/faq');
    expect(behind).toEqual({ ok: true, opened: 1, tabId: faq.id, tabIds: [faq.id] });
    expect(faq).toMatchObject({ windowId: window.id, active: false, pinned: true, discarded: false }); // (one opened behind loads)
    expect(await ask({ action: 'open-members', id: 'docs' })).toEqual({ ok: true, opened: 0 }); // (none closed)
    expect(bindings()[api.id]).toEqual({ docs: 'api' });
    expect(tab).toBeTruthy();
  });

  it('open-members of many: the first shown (it answers then), the others asleep until visited; in a new window when asked', async () => {
    seed('https://news.example/');
    await store([DOCS]);
    const answer = await ask({ action: 'open-members', id: 'docs', where: 'new' });
    const start = tabAt('https://docs.example/start');
    expect(answer).toEqual({ ok: true, opened: 3, tabId: start.id, tabIds: [start.id] });
    expect(tabsIn(start.windowId).map((x) => [x.url, x.discarded])).toEqual([['https://docs.example/start', false], ['https://docs.example/faq', true], ['https://docs.example/api', true]]);
    expect(windowsKept()).toEqual({ [start.windowId]: 'docs' });
  });

  it('open-members of a closed one: as switching to it opens them (Settings: in a new window, then its window); `where: current`: in the window you are in', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    await setPreferences({ workspaceWindow: 'new' });
    await store([DOCS, SHOP]);
    expect(await ask({ action: 'open-members', id: 'docs', memberIds: ['api'], sourceTabId: news.id })).toMatchObject({ ok: true, opened: 1 });
    const api = tabAt('https://docs.example/api');
    expect(api.windowId).not.toBe(window.id);
    expect(windowsKept()).toEqual({ [api.windowId]: 'docs' });
    await ask({ action: 'open-members', id: 'docs', memberIds: ['start'], sourceTabId: news.id }); // (open now: where its tabs are)
    expect(tabAt('https://docs.example/start').windowId).toBe(api.windowId);
    await ask({ action: 'open-members', id: 'shop', memberIds: ['board'], sourceTabId: news.id, where: 'current' });
    expect(tabAt('https://board.example/').windowId).toBe(window.id);
    await setPreferences({ workspaceWindow: 'current' });
    await ask({ action: 'open-members', id: 'shop', memberIds: ['pr'], sourceTabId: news.id }); // (open: where its tabs are, as before)
    expect(tabAt('https://dev.azure.com/contoso/shop/pr/1').windowId).toBe(window.id);
  });

  it('open-members behind, of many: it answers once all are open, with all their tabs (what an Undo closes)', async () => {
    const { w: window } = seed('https://news.example/');
    await store([DOCS]);
    const answer = await ask({ action: 'open-members', id: 'docs', windowId: window.id, focus: false });
    expect(answer).toEqual({ ok: true, opened: 3, tabId: tabAt('https://docs.example/start').id, tabIds: ['start', 'faq', 'api'].map((x) => tabAt('https://docs.example/' + x).id) });
    expect(tabsIn(window.id).map((x) => [x.url, x.active, x.discarded])).toEqual([
      ['https://news.example/', true, false], ['https://docs.example/start', false, true], ['https://docs.example/faq', false, true], ['https://docs.example/api', false, true],
    ]);
  });

  it('a snoozed tab of it opens by itself, at its time: not with the others (switching to it, open-members of all), only when asked for by its id; all of them snoozed, nothing opens', async () => {
    const { tab, w: window } = seed('https://news.example/');
    const snooze = (urls) => chrome.storage.local.set({ [KEY.SNOOZED]: urls.map((url, i) => ({ id: 'z' + i, url, title: '', at: Date.now() + 3600000, windowId: window.id, pinned: false, t: Date.now() })) });
    await snooze(['https://docs.example/faq#later']); // (the same page, as members are compared)
    await store([DOCS]);
    const answer = await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id, windowId: window.id });
    expect(tabsIn(window.id).map((x) => x.url)).toEqual(['https://news.example/', 'https://docs.example/start', 'https://docs.example/api']);
    expect(answer).toMatchObject({ opened: 2, tabId: tabAt('https://docs.example/api').id, state: 'opened' }); // (API was shown last of those that open)
    await chrome.tabs.remove(tabsIn(window.id).filter((x) => x.url.startsWith('https://docs.example/')).map((x) => x.id));
    await wait(1000);
    expect(await ask({ action: 'open-members', id: 'docs', windowId: window.id, focus: false })).toMatchObject({ opened: 2 });
    expect(tabAt('https://docs.example/faq')).toBe(undefined);
    expect(await ask({ action: 'open-members', id: 'docs', memberIds: ['faq'], windowId: window.id, focus: false })).toMatchObject({ opened: 1 });
    expect(tabAt('https://docs.example/faq')).toBeTruthy();
    await chrome.tabs.remove(tabsIn(window.id).filter((x) => x.url.startsWith('https://docs.example/')).map((x) => x.id));
    await wait(1000);
    await snooze(DOCS.tabs.map((x) => x.url));
    chrome.tabs.create.mockClear();
    expect(await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id, windowId: window.id })).toMatchObject({ ok: true, opened: 0, state: 'empty' });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it('close: every open tab of it closes, staying in it (a full one keeps what it can’t keep open); Undo opens the same ones again', async () => {
    const { w: window } = seed('https://news.example/');
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    const joined = chrome._addTab({ windowId: window.id, url: 'https://joined.example/', title: 'Joined' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [joined.id]: { docs: '' } } });
    await store([DOCS]);
    const answer = await ask({ action: 'close', id: 'docs' });
    const joinedId = (await membersOf('docs')).find((x) => x.url === 'https://joined.example/').id;
    expect(answer).toEqual({ ok: true, closed: [start.id, joined.id], memberIds: ['start', joinedId], windowId: window.id });
    expect(tabsIn(window.id).map((x) => x.url)).toEqual(['https://news.example/']);
    expect(await ask({ action: 'open-members', id: 'docs', memberIds: answer.memberIds, focus: false })).toMatchObject({ opened: 2 });
    expect(tabsIn(window.id).map((x) => x.url)).toEqual(['https://news.example/', 'https://docs.example/start', 'https://joined.example/']);
    expect(await ask({ action: 'close', id: 'nope' })).toEqual({ ok: false, error: 'no such workspace' });
  });

  it('close answers the window most of its tabs closed from: its Undo opens them there again, also with Settings → In a new window (it never had one)', async () => {
    const { w: main } = seed('https://news.example/');
    for (const url of ['https://docs.example/start', 'https://docs.example/api']) chrome._addTab({ windowId: main.id, url });
    const other = chrome._addWindow({ focused: false });
    chrome._addTab({ windowId: other.id, url: 'https://docs.example/faq' });
    await setPreferences({ workspaceWindow: 'new' });
    await store([DOCS]);
    const answer = await ask({ action: 'close', id: 'docs' });
    expect(answer).toMatchObject({ ok: true, memberIds: ['start', 'faq', 'api'], windowId: main.id });
    chrome.windows.create.mockClear();
    expect(await ask({ action: 'open-members', id: 'docs', memberIds: answer.memberIds, windowId: answer.windowId, focus: false })).toMatchObject({ opened: 3 });
    expect(chrome.windows.create).not.toHaveBeenCalled();
    expect(tabsIn(main.id).map((x) => x.url)).toEqual(['https://news.example/', 'https://docs.example/start', 'https://docs.example/faq', 'https://docs.example/api']);
    expect(windowsKept()).toEqual({}); // (not its window now: it was the window they closed from)
  });

  it('close: a page that no longer fits stays open', async () => {
    const { w: window } = seed('https://news.example/');
    const joined = chrome._addTab({ windowId: window.id, url: 'https://joined.example/' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [joined.id]: { docs: '' } } });
    await store([{ ...DOCS, tabs: Array.from({ length: 300 }, (unused, i) => ({ url: 'https://full.example/' + i })) }]);
    expect(await ask({ action: 'close', id: 'docs' })).toEqual({ ok: true, closed: [], memberIds: [], windowId: null });
    expect(chrome._data.tabs.some((x) => x.id === joined.id)).toBe(true);
  });

  it('use: the one kept on screen as it closed, open again (its tabs reopened), is the one in use again, the one before it as before; not while it is closed', async () => {
    const { w: window } = seed('https://news.example/');
    await store([DOCS, SHOP], null, 'docs');
    expect(await ask({ action: 'use', id: 'docs', last: 'shop' })).toEqual({ ok: true, used: false });
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
    const start = await chrome.tabs.create({ windowId: window.id, url: 'https://docs.example/start' });
    await flush(20);
    expect(bindings()[start.id]).toEqual({ docs: 'start' });
    expect(await ask({ action: 'use', id: 'docs', last: 'shop' })).toEqual({ ok: true, used: true });
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: 'shop' });
  });

  it('sleep: its open tabs go to sleep, not the one shown nor one playing', async () => {
    const { tab, w: window } = seed('https://docs.example/start');
    const faq = chrome._addTab({ windowId: window.id, url: 'https://docs.example/faq' });
    const api = chrome._addTab({ windowId: window.id, url: 'https://docs.example/api', audible: true });
    await store([DOCS]);
    expect(await ask({ action: 'sleep', id: 'docs' })).toEqual({ ok: true, slept: 1 });
    expect(chrome.tabs.discard.mock.calls).toEqual([[faq.id]]);
    expect([tab, api].every(Boolean)).toBe(true);
    expect(await ask({ action: 'sleep', id: 'nope' })).toEqual({ ok: false, error: 'no such workspace' });
  });

  it('add / keep: open tabs become its tabs (bound to them), pages too; what it has already or can’t take is counted', async () => {
    const { tab, w: window } = seed('https://news.example/', {});
    const joined = chrome._addTab({ windowId: window.id, url: 'https://joined.example/', title: 'Joined' });
    const settingsTab = chrome._addTab({ windowId: window.id, url: 'chrome://settings/' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [joined.id]: { docs: '' } } });
    await store([DOCS]);
    const added = await ask({ action: 'add', id: 'docs', tabIds: [tab.id, settingsTab.id, 999], pages: [{ url: 'https://docs.example/faq#x' }, { url: 'https://new.example/', title: 'New' }] });
    const kept = await ask({ action: 'keep', id: 'docs', tabIds: [joined.id] });
    const members = await membersOf('docs');
    expect(added).toEqual({ ok: true, added: 2, kept: 1, skipped: 1, addedIds: [members[3].id, members[4].id] }); // (FAQ it had: not one to take out again)
    expect(kept).toEqual({ ok: true, added: 1, kept: 0, skipped: 0, addedIds: [members[5].id] });
    expect(members.map((x) => x.url)).toEqual(['https://docs.example/start', 'https://docs.example/faq', 'https://docs.example/api', 'https://news.example/', 'https://new.example/', 'https://joined.example/']);
    expect(bindings()).toMatchObject({ [tab.id]: { docs: members[3].id }, [joined.id]: { docs: members[5].id } });
    expect(await ask({ action: 'add', id: 'nope', tabIds: [tab.id] })).toEqual({ ok: false, error: 'no such workspace' });
  });

  it('remove: its tabs taken out, their open tabs stay open but in it no more; an Undo (add what it answered) puts them back where they were', async () => {
    const { tab } = seed('https://elsewhere.example/');
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [tab.id]: { docs: 'faq', shop: '' } } });
    await store([DOCS, SHOP]);
    const answer = await ask({ action: 'remove', id: 'docs', memberIds: ['faq', 'nope'] });
    expect(answer).toEqual({ ok: true, removed: [{ ...DOCS.tabs[1], index: 1 }] });
    expect((await membersOf('docs')).map((x) => x.id)).toEqual(['start', 'api']);
    expect(bindings()).toEqual({ [tab.id]: { shop: '' } });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect(await ask({ action: 'add', id: 'docs', pages: answer.removed })).toMatchObject({ added: 1, addedIds: ['faq'] });
    expect((await membersOf('docs')).map((x) => x.id)).toEqual(['start', 'faq', 'api']);
  });

  it('add of a page open in a tab (a link’s page, an Undo): that tab is its tab now, so it is seen to close (the one in use is closed then)', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const guide = chrome._addTab({ windowId: window.id, url: 'https://docs.example/guide#intro' });
    await store([DOCS], 'docs');
    expect(await ask({ action: 'add', id: 'docs', pages: [{ url: 'https://docs.example/guide', title: 'Guide' }] })).toMatchObject({ ok: true, added: 1 });
    expect(bindings()[guide.id]).toEqual({ docs: (await membersOf('docs')).at(-1).id });
    await chrome.tabs.remove(guide.id);
    await wait(500);
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
    expect(news).toBeTruthy();
  });

  it('a workspace the switcher has just written is found, even before storage has said so', async () => {
    const { tab } = seed('https://news.example/');
    await store([DOCS]);
    await ask({ action: 'sleep', id: 'docs' }); // (the workspaces are read, and kept)
    chrome.storage.local._data.set(KEY.WORKSPACES, { list: [DOCS, { id: 'fresh', name: 'Fresh' }], current: null, last: null }); // (written, its change not heard yet)
    expect(await ask({ action: 'add', id: 'fresh', tabIds: [tab.id] })).toMatchObject({ ok: true, added: 1 });
  });

  it('leave: all tabs', async () => {
    seed();
    await store([DOCS], 'docs');
    expect(await ask({ action: 'leave' })).toEqual({ ok: true });
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
  });
});

describe('following the tabs', () => {
  it('a new tab joins the workspace of the tab it was opened from (Settings: until it closes), or of the window it opened in, or the one in use', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    chrome._addTab({ windowId: window.id, url: 'https://board.example/' }); // (Shop is open)
    await started();
    await store([DOCS, SHOP], 'shop');
    const fromDocs = await chrome.tabs.create({ windowId: window.id, url: 'https://link.example/a', openerTabId: start.id });
    await flush(20);
    expect(bindings()[fromDocs.id]).toEqual({ docs: '' });
    const plain = await chrome.tabs.create({ windowId: window.id, url: 'https://link.example/b' });
    await flush(20);
    expect(bindings()[plain.id]).toEqual({ shop: '' }); // (the one in use)
    const docsWindow = chrome._addWindow({ focused: false });
    await chrome.storage.session.set({ [KEY.WORKSPACE_WINDOWS]: { [docsWindow.id]: 'docs' } });
    vi.resetModules(); // (what is kept is read again by a worker that starts again)
    chrome._clearListeners();
    environment.background = await import('../background.js');
    await flush(10);
    const inItsWindow = await chrome.tabs.create({ windowId: docsWindow.id, url: 'https://link.example/c' });
    await flush(20);
    expect(bindings()[inItsWindow.id]).toEqual({ docs: '' });
    expect((await membersOf('docs')).map((x) => x.url)).not.toContain('https://link.example/a'); // (joined: not one of its tabs)
  });

  it('opened from a tab in two workspaces: the one in use if it is one of them, else the one used last', async () => {
    const { tab: both, w: window } = seed('https://docs.example/start');
    const shopTab = chrome._addTab({ windowId: window.id, url: 'https://board.example/' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [both.id]: { shop: '' } }, [KEY.MRU]: [both.id, shopTab.id] });
    await started();
    await store([DOCS, SHOP], null);
    const opened = await chrome.tabs.create({ windowId: window.id, url: 'https://link.example/', openerTabId: both.id });
    await flush(30);
    expect(bindings()[opened.id]).toEqual({ shop: '' }); // (Shop's tab was used more recently than any other of Docs')
    await store([DOCS, SHOP], 'docs');
    const again = await chrome.tabs.create({ windowId: window.id, url: 'https://link.example/2', openerTabId: both.id });
    await flush(30);
    expect(bindings()[again.id]).toEqual({ docs: '' });
  });

  it('Settings: kept in it (one without a page yet once it has one), or not at all', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    await started();
    await setPreferences({ workspaceJoin: 'keep' });
    await store([DOCS]);
    const kept = await chrome.tabs.create({ windowId: window.id, url: 'https://link.example/kept', openerTabId: start.id });
    await flush(20);
    const keptMember = (await membersOf('docs')).find((x) => x.url === 'https://link.example/kept');
    expect(bindings()[kept.id]).toEqual({ docs: keptMember.id });
    const blank = await chrome.tabs.create({ windowId: window.id, url: 'chrome://newtab/', openerTabId: start.id });
    await flush(20);
    expect(bindings()[blank.id]).toEqual({ docs: '' });
    navigate(blank, 'https://typed.example/', 'Typed');
    await flush(30);
    const typed = (await membersOf('docs')).find((x) => x.url === 'https://typed.example/');
    expect(typed).toMatchObject({ title: 'Typed' });
    expect(bindings()[blank.id]).toEqual({ docs: typed.id });
    await setPreferences({ workspaceJoin: 'off' });
    const off = await chrome.tabs.create({ windowId: window.id, url: 'https://link.example/off', openerTabId: start.id });
    await flush(20);
    expect(bindings()[off.id]).toBeUndefined();
  });

  it('not a tab the browser puts back as it starts, nor a popup window’s, nor one some workspace has already (by its rules)', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    await store([DOCS, SHOP], 'docs');
    const restored = await chrome.tabs.create({ windowId: window.id, url: 'https://restored.example/' });
    await flush(20);
    expect(bindings()[restored.id]).toBeUndefined(); // (the browser started a moment ago)
    await started();
    const popup = chrome._addWindow({ type: 'popup', focused: false });
    const inPopup = await chrome.tabs.create({ windowId: popup.id, url: 'https://login.example/', openerTabId: start.id });
    const ruled = await chrome.tabs.create({ windowId: window.id, url: 'https://www.wrike.com/task/2', openerTabId: start.id });
    await flush(30);
    expect(bindings()[inPopup.id]).toBeUndefined();
    expect(bindings()[ruled.id]).toBeUndefined(); // (Shop's rule takes it in)
  });

  it('a tab at the address of one of its tabs no other tab has is that tab: opened there, or gone there', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    await store([DOCS]);
    const opened = await chrome.tabs.create({ windowId: window.id, url: 'https://docs.example/faq' });
    const second = await chrome.tabs.create({ windowId: window.id, url: 'https://docs.example/faq' });
    await flush(20);
    expect(bindings()[opened.id]).toEqual({ docs: 'faq' });
    expect(bindings()[second.id]).toBeUndefined(); // (FAQ has its tab)
    navigate(news, 'https://docs.example/api#top');
    await flush(20);
    expect(bindings()[news.id]).toEqual({ docs: 'api' });
  });

  it('the tab you are on, gone to the page of one of its tabs, is that tab, used now (shown first when it opens again); one behind isn’t', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const behind = chrome._addTab({ windowId: window.id, url: 'https://other.example/' });
    await store([DOCS]);
    navigate(news, 'https://docs.example/start');
    navigate(behind, 'https://docs.example/api');
    await flush(20);
    expect(bindings()).toEqual({ [news.id]: { docs: 'start' }, [behind.id]: { docs: 'api' } });
    await wait(15000);
    expect((await membersOf('docs')).map((x) => x.used > 30)).toEqual([true, false, false]); // (more recent than FAQ, shown last)
  });

  it('Settings on: one of its tabs that goes to another page takes its member along (soon), and its title (later); to another of its tabs’ page, it is that one', async () => {
    const { tab } = seed('https://docs.example/start');
    await store([DOCS]);
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [tab.id]: { docs: 'start' } } });
    vi.resetModules();
    chrome._clearListeners();
    environment.background = await import('../background.js');
    await flush(10);
    navigate(tab, 'https://docs.example/guide', 'Guide');
    await flush(20);
    expect((await membersOf('docs'))[0].url).toBe('https://docs.example/start'); // (not at once)
    await wait(2000);
    expect((await membersOf('docs'))[0]).toMatchObject({ id: 'start', url: 'https://docs.example/guide', title: 'Guide' });
    retitle(tab, 'Guide (2)');
    await wait(2000);
    expect((await membersOf('docs'))[0].title).toBe('Guide'); // (a title can change every second: written later)
    await wait(16000);
    expect((await membersOf('docs'))[0].title).toBe('Guide (2)'); // (but within 20 s: Chrome stops a worker idle for 30)
    navigate(tab, 'https://docs.example/api');
    await wait(2000);
    expect(bindings()[tab.id]).toEqual({ docs: 'api' });
    expect((await membersOf('docs')).map((x) => x.url)).toEqual(['https://docs.example/guide', 'https://docs.example/faq', 'https://docs.example/api']);
  });

  it('Settings off: its member keeps its address and title (the tab is still its tab)', async () => {
    const { tab } = seed('https://docs.example/start');
    await setPreferences({ workspaceFollow: false });
    await store([DOCS]);
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [tab.id]: { docs: 'start' } } });
    vi.resetModules();
    chrome._clearListeners();
    environment.background = await import('../background.js');
    await flush(10);
    navigate(tab, 'https://docs.example/guide', 'Guide');
    retitle(tab, 'Guide');
    await wait(61000);
    expect((await membersOf('docs'))[0]).toMatchObject({ url: 'https://docs.example/start', title: 'Start' });
    expect(bindings()[tab.id]).toEqual({ docs: 'start' });
  });

  it('a tab closes: it is no workspace’s tab now, its member stays, with the title it had last', async () => {
    const { tab, w: window } = seed('https://docs.example/start');
    chrome._addTab({ windowId: window.id, url: 'https://news.example/' });
    await store([DOCS]);
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [tab.id]: { docs: 'start' } } });
    vi.resetModules();
    chrome._clearListeners();
    environment.background = await import('../background.js');
    await flush(10);
    retitle(tab, 'Start (3 new)');
    await flush(20);
    await chrome.tabs.remove(tab.id);
    await flush(20);
    expect((await membersOf('docs'))[0].title).toBe('Start'); // (written a moment later: tabs close in bursts)
    await wait(500);
    expect(bindings()).toEqual({});
    expect((await membersOf('docs'))[0]).toMatchObject({ id: 'start', title: 'Start (3 new)' });
  });

  it('going to a tab of another workspace: that one is in use now (the one used last, of several); when it was shown: its tab’s `used`', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [start.id]: { docs: 'start' } } });
    await store([DOCS, SHOP], 'shop');
    vi.resetModules();
    chrome._clearListeners();
    environment.background = await import('../background.js');
    await flush(10);
    await activate(start);
    expect((await getWorkspaces()).current).toBe('shop'); // (not at once: it may only be passed through)
    await wait(300);
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: 'shop' });
    await activate(news); // (in none: the one in use stays)
    await wait(300);
    expect((await getWorkspaces()).current).toBe('docs');
    await wait(20000);
    expect((await membersOf('docs'))[0].used).toBeGreaterThan(10);
  });

  it('…but not a tab only passed through, nor the neighbour the browser shows when a tab closes', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    const closing = chrome._addTab({ windowId: window.id, url: 'https://closing.example/' });
    await store([DOCS, SHOP], 'shop');
    await activate(start);
    await activate(news);
    await wait(300);
    expect((await getWorkspaces()).current).toBe('shop');
    await activate(start);
    await chrome.tabs.remove(closing.id);
    await wait(300);
    expect((await getWorkspaces()).current).toBe('shop');
  });

  it('another tab put in its place is what it was; a closed window is no workspace’s window', async () => {
    const { tab, w: window } = seed('https://docs.example/start');
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [tab.id]: { docs: 'start' } }, [KEY.WORKSPACE_WINDOWS]: { [window.id]: 'docs' } });
    await store([DOCS]);
    vi.resetModules();
    chrome._clearListeners();
    environment.background = await import('../background.js');
    await flush(10);
    chrome.tabs.onReplaced._emit(77, tab.id);
    await flush(20);
    expect(bindings()).toEqual({ 77: { docs: 'start' } });
    chrome.windows.onRemoved._emit(window.id);
    await flush(20);
    expect(windowsKept()).toEqual({});
  });

  it('the browser starts (or the extension is updated): open tabs at their addresses are its tabs again; what is kept of tabs and windows gone goes', async () => {
    const { w: window } = seed('https://docs.example/faq');
    const copy = chrome._addTab({ windowId: window.id, url: 'https://docs.example/faq' });
    chrome._addTab({ windowId: window.id, url: 'https://docs.example/start#top' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { 500: { docs: 'api' } }, [KEY.WORKSPACE_WINDOWS]: { 600: 'docs', [window.id]: 'docs' } });
    await store([DOCS]);
    vi.resetModules();
    chrome._clearListeners();
    environment.background = await import('../background.js');
    await flush(10);
    await chrome.runtime.onStartup._emit()[0];
    await flush(30);
    const [faq] = chrome._data.tabs.filter((x) => x.url === 'https://docs.example/faq');
    expect(bindings()).toEqual({ [faq.id]: { docs: 'faq' }, [tabAt('https://docs.example/start#top').id]: { docs: 'start' } });
    expect(bindings()[copy.id]).toBeUndefined();
    expect(windowsKept()).toEqual({ [window.id]: 'docs' });
  });

  it('installed or updated: what the shortcuts on web pages read of the workspaces is written (kept apart since 6.25)', async () => {
    seed();
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [{ id: 'docs', name: 'Docs', key: 2, pages: ['https://docs.example/'] }], current: 'docs' } });
    await chrome.runtime.onInstalled._emit({ reason: 'update', previousVersion: '6.24.1' })[0];
    await flush(20);
    expect(chrome.storage.local._data.get(KEY.WORKSPACE_KEYS)).toEqual({ digits: [0, 2], previous: true, count: 1 });
  });

  it('before the worker stops, what was seen of its tabs is written', async () => {
    const { tab } = seed('https://docs.example/start');
    await store([DOCS]);
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [tab.id]: { docs: 'start' } } });
    vi.resetModules();
    chrome._clearListeners();
    chrome.runtime.onSuspend = { addListener: vi.fn() };
    try {
      environment.background = await import('../background.js');
      await flush(10);
      retitle(tab, 'Start (1)');
      await flush(20);
      chrome.runtime.onSuspend.addListener.mock.calls[0][0]();
      await flush(20);
      expect((await membersOf('docs'))[0].title).toBe('Start (1)');
    } finally { delete chrome.runtime.onSuspend; }
  });

  it('what is seen of its tabs (shown one after the other, a title that changes every second) is kept for a next worker once for the run of it, and written once', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    const faq = chrome._addTab({ windowId: window.id, url: 'https://docs.example/faq' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [start.id]: { docs: 'start' }, [faq.id]: { docs: 'faq' } } });
    await store([DOCS], 'docs');
    await restartWorker();
    chrome.storage.session.set.mockClear();
    chrome.storage.local.set.mockClear();
    const writesOf = (area, name) => chrome.storage[area].set.mock.calls.filter(([items]) => name in items).length;
    for (let second = 0; second < 4; second++) {
      await activate(second % 2 ? faq : start);
      retitle(start, 'Start (' + second + ')');
      await wait(1000);
    }
    expect(writesOf('session', KEY.WORKSPACE_PENDING)).toBe(0);
    await wait(1500);
    expect(writesOf('session', KEY.WORKSPACE_PENDING)).toBe(1);
    expect(chrome.storage.session._data.get(KEY.WORKSPACE_PENDING).members.docs.start).toMatchObject({ title: 'Start (3)' });
    await wait(15000);
    expect(writesOf('local', KEY.WORKSPACES)).toBe(1);
    expect((await membersOf('docs')).map((x) => x.title)).toEqual(['Start (3)', 'FAQ', 'API']);
    expect(chrome.storage.session._data.get(KEY.WORKSPACE_PENDING).members).toEqual({}); // (written: nothing for a next worker to write)
  });
});

describe('the toolbar icon’s title', () => {
  it('names the workspace in use (with its icon), and is the plain one again with none', async () => {
    await store([{ ...DOCS, icon: '📚' }], 'docs');
    await wait(300);
    expect(chrome.action.setTitle).toHaveBeenLastCalledWith({ title: 'Windowful tabs · 📚 Docs (Alt+Q)' });
    await store([DOCS], null);
    await wait(300);
    expect(chrome.action.setTitle).toHaveBeenLastCalledWith({ title: 'Windowful tabs (Alt+Q)' });
    chrome.action.setTitle.mockClear();
    await setPreferences({ lang: 'de' }); // (in the language chosen)
    await wait(300);
    expect(chrome.action.setTitle).toHaveBeenCalledTimes(1);
    expect(background().updateActionTitle).toBeTypeOf('function');
  });
});

describe('the toolbar icon’s badge', () => {
  const colors = () => [chrome.action.setBadgeBackgroundColor.mock.calls.at(-1)[0].color, chrome.action.setBadgeTextColor.mock.calls.at(-1)[0].color];
  it('takes the colour of the workspace in use, and its own again on All tabs; set only when it changes', async () => {
    await store([DOCS, { ...SHOP, color: 'yellow' }], 'docs');
    await wait(300);
    expect(colors()).toEqual(['#1a73e8', '#ffffff']);
    await store([DOCS, { ...SHOP, color: 'yellow' }], 'shop');
    await wait(300);
    expect(colors()).toEqual(['#e37400', '#10131a']); // (near black reads better on it)
    chrome.action.setBadgeBackgroundColor.mockClear();
    await store([{ ...DOCS, name: 'Docs (2)' }, { ...SHOP, color: 'yellow' }], 'shop'); // (another change, the same colour)
    await wait(300);
    expect(chrome.action.setBadgeBackgroundColor).not.toHaveBeenCalled();
    await store([DOCS, SHOP], null);
    await wait(300);
    expect(colors()).toEqual(['#1B2A4A', '#D2FF3C']);
  });

  it('every one of them reads well: its text and its colour at least 4.5:1 apart', () => {
    const luminance = (color) => {
      const [red, green, blue] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255).map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const contrast = (first, second) => { const [light, dark] = [luminance(first), luminance(second)].sort((one, other) => other - one); return (light + 0.05) / (dark + 0.05); };
    const { BADGE_COLORS, BADGE_OWN_COLORS } = background();
    expect(Object.keys(BADGE_COLORS).sort()).toEqual(['blue', 'cyan', 'green', 'grey', 'orange', 'pink', 'purple', 'red', 'yellow']); // (every tab group colour)
    for (const [color, [fill, text]] of [...Object.entries(BADGE_COLORS), ['own', BADGE_OWN_COLORS]]) expect(contrast(fill, text), color).toBeGreaterThanOrEqual(4.5);
  });
});

// A workspace with no tabs of its own yet, and none its rules take in.
const EMPTY = { id: 'empty', name: 'Empty', color: 'grey', key: 3, tabs: [] };
// The worker is stopped (Chrome stops an idle one) and started again by the next event: what it had in memory is gone, and
// so are its timers.
async function restartWorker() {
  vi.clearAllTimers();
  chrome._clearListeners();
  vi.resetModules();
  environment.background = await import('../background.js');
  await flush(10);
}
// Chrome answers tabs.create before the address is there (it is pending).
function addressesPending() {
  chrome.tabs.create.mockImplementation(async (options) => {
    const made = chrome._addTab({ windowId: options.windowId, index: options.index, url: '', pendingUrl: options.url, active: options.active !== false, pinned: !!options.pinned, status: 'loading' });
    chrome.tabs.onCreated._emit(structuredClone(made));
    return structuredClone(made);
  });
}
const pendingAt = (url) => chrome._data.tabs.find((x) => x.pendingUrl === url || x.url === url);
const removed = () => chrome.tabs.remove.mock.calls.flatMap(([ids]) => [].concat(ids));

describe('open while its own tabs are: the tabs its rules take in only show with it', () => {
  // Shop takes in the pinned tabs (a rule kept from before 6.25), and the pinned mail tab is open; none of Shop's own is.
  async function pinnedMail(current = null) {
    const { tab: mail, w: window } = seed('https://mail.example/');
    chrome._data.tabs.find((x) => x.id === mail.id).pinned = true;
    const news = chrome._addTab({ windowId: window.id, url: 'https://news.example/' });
    await store([{ ...SHOP, sites: [], pinned: true }, DOCS], current);
    return { mail, news, window };
  }

  it('switching to it opens its tabs: a tab its rules take in doesn’t make it open', async () => {
    const { news, window } = await pinnedMail();
    const answer = await ask({ action: 'switch', id: 'shop', sourceTabId: news.id });
    expect(answer).toMatchObject({ opened: 2, state: 'opened', tabId: tabAt('https://dev.azure.com/contoso/shop/pr/1').id });
    expect(tabsIn(window.id).map((x) => x.url)).toEqual(['https://mail.example/', 'https://news.example/', 'https://dev.azure.com/contoso/shop/pr/1', 'https://board.example/']);
  });

  it('closing it closes its own tabs, not the pinned one; closed then, switching to it opens them again', async () => {
    const { mail, window } = await pinnedMail();
    const pr = chrome._addTab({ windowId: window.id, url: 'https://dev.azure.com/contoso/shop/pr/1' });
    const board = chrome._addTab({ windowId: window.id, url: 'https://board.example/' });
    expect(await ask({ action: 'close', id: 'shop' })).toEqual({ ok: true, closed: [pr.id, board.id], memberIds: ['pr', 'board'], windowId: window.id });
    expect(chrome._data.tabs.some((x) => x.id === mail.id)).toBe(true);
    expect(await ask({ action: 'switch', id: 'shop', sourceTabId: mail.id })).toMatchObject({ opened: 2, state: 'opened' });
  });

  it('going to the pinned tab from another workspace stays in that one; a tab opened from it doesn’t join the one whose rules take it in', async () => {
    const { mail, window } = await pinnedMail('docs');
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    await started();
    await activate(mail);
    await wait(300);
    expect((await getWorkspaces()).current).toBe('docs');
    const opened = await chrome.tabs.create({ windowId: window.id, url: 'https://link.example/', openerTabId: mail.id });
    await flush(20);
    expect(bindings()[opened.id]).toEqual({ docs: '' }); // (Docs is in use, and open)
    expect(start).toBeTruthy();
  });

  it('one with rules only shows the tab they take in used last (the page it was asked from, when it is one), and takes new tabs in', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const first = chrome._addTab({ windowId: window.id, url: 'https://www.wrike.com/task/1' });
    const second = chrome._addTab({ windowId: window.id, url: 'https://www.wrike.com/task/2' });
    await chrome.storage.session.set({ [KEY.MRU]: [news.id, second.id, first.id] });
    await started();
    const WRIKE = { id: 'wrike', name: 'Wrike', color: 'red', key: 4, tabs: [], sites: ['wrike.com'] };
    await store([WRIKE, DOCS]);
    expect(await ask({ action: 'switch', id: 'wrike', sourceTabId: news.id })).toEqual({ ok: true, name: 'Wrike', opened: 0, tabId: second.id, state: 'shown' });
    expect(await ask({ action: 'switch', id: 'wrike', sourceTabId: first.id })).toMatchObject({ tabId: first.id, state: 'here' });
    const typed = await chrome.tabs.create({ windowId: window.id, url: 'chrome://newtab/' });
    await flush(20);
    expect(bindings()[typed.id]).toEqual({ wrike: '' }); // (switched to on purpose: in use, though none of its own tabs is open)
  });
});

describe('the one in use that closes is in use no more', () => {
  it('its last tab closed: none is in use (it is the one before), a new tab joins nothing, and switching to it opens its tabs again', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    await started();
    await store([DOCS, SHOP], 'docs', 'shop');
    const start = await chrome.tabs.create({ windowId: window.id, url: 'https://docs.example/start' });
    const api = await chrome.tabs.create({ windowId: window.id, url: 'https://docs.example/api' });
    await flush(20);
    await chrome.tabs.remove(start.id);
    await wait(500);
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: 'shop' }); // (API is still open)
    await chrome.tabs.remove(api.id);
    await wait(500);
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
    const stray = await chrome.tabs.create({ windowId: window.id, url: 'https://unrelated.example/' });
    await flush(20);
    expect(bindings()[stray.id]).toBeUndefined();
    expect(await ask({ action: 'switch', id: 'docs', sourceTabId: news.id })).toMatchObject({ opened: 3, state: 'opened' });
  });

  it('closed with its menu’s Close: none is in use', async () => {
    const { tab: start } = seed('https://docs.example/start');
    chrome._addTab({ windowId: start.windowId, url: 'https://news.example/' });
    await store([DOCS], 'docs');
    await ask({ action: 'close', id: 'docs' });
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
  });

  it('…and the switcher’s Undo opens its tabs again: in use again, the one before as it was; no leaving waits for the switcher to close', async () => {
    const { tab: start } = seed('https://docs.example/start');
    chrome._addTab({ windowId: start.windowId, url: 'https://news.example/' });
    await store([DOCS, SHOP], 'docs', 'shop');
    const closed = await ask({ action: 'close', id: 'docs' });
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
    expect(await ask({ action: 'open-members', id: 'docs', memberIds: closed.memberIds, focus: false, use: true, last: 'shop' })).toMatchObject({ ok: true, opened: 1 });
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: 'shop' });
    expect((await getWorkspacePending()).leaving).toBe(null);
    await wait(1000); // (its tabs are open: it isn't left as closed)
    expect((await getWorkspaces()).current).toBe('docs');
    // Without `use` (an Undo of closing one that wasn't in use), the one in use stays as it is.
    await ask({ action: 'close', id: 'docs' });
    await ask({ action: 'open-members', id: 'docs', focus: false });
    expect((await getWorkspaces()).current).toBe(null);
  });

  it('closed from the switcher shown over one of its tabs (it closes with them): the tab its window shows then says so, and how to open it again', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    chrome._addTab({ windowId: window.id, url: 'https://docs.example/start', active: false });
    chrome._addTab({ windowId: window.id, url: 'https://docs.example/faq', active: false });
    await store([DOCS, { ...SHOP, key: 0 }], 'docs');
    expect(await ask({ action: 'close', id: 'docs', notify: true, windowId: window.id })).toMatchObject({ ok: true, memberIds: ['start', 'faq'] });
    await flush(20);
    expect(toasts()).toEqual([[news.id, 'Docs closed: its 2 tabs stay in it. Alt+Shift+2 opens it again.']]);
    chrome._addTab({ windowId: window.id, url: 'https://board.example/', active: false });
    await ask({ action: 'close', id: 'shop', notify: true, windowId: window.id }); // (no shortcut: switching to it does)
    await flush(20);
    expect(toasts()[1][1]).toBe('Shop closed: its tab stays in it. Switching to it opens it again.');
    await ask({ action: 'close', id: 'docs' }); // (without `notify`: the switcher says it, with Undo)
    await flush(20);
    expect(toasts()).toHaveLength(2);
  });

  it('shown in the switcher (switched to from its buttons), its last tab closed there: none is in use all the same, and the switcher closing leaves nothing', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    await setPreferences({ workspaceLeave: 'close' });
    await store([DOCS, SHOP], 'shop');
    const start = await chrome.tabs.create({ windowId: window.id, url: 'https://docs.example/start', active: false });
    await flush(20);
    await ask({ action: 'switch', id: 'docs', focus: false });
    expect((await getWorkspaces()).current).toBe('docs');
    await chrome.tabs.remove(start.id); // (its card's ×)
    await wait(500);
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
    send({ type: MESSAGE.CLOSED, reason: 'cancel', launch: null, sourceTab: news.id, window: window.id }, fromSwitcherPage());
    await flush(40);
    expect((await getWorkspaces()).current).toBe(null);
    expect(chrome.tabs.remove).toHaveBeenCalledTimes(1);
  });

  it('one in use that is closed (as kept) takes no new tab in', async () => {
    const { w: window } = seed('https://news.example/');
    await started();
    await store([DOCS], 'docs');
    const stray = await chrome.tabs.create({ windowId: window.id, url: 'https://unrelated.example/' });
    await flush(20);
    expect(bindings()[stray.id]).toBeUndefined();
  });

  it('one switched to with none of its tabs open takes new tabs in until it is left (from a page, or the switcher: a new one); open, then closed, it is left', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    await started();
    await store([DOCS, EMPTY]);
    expect(await ask({ action: 'switch', id: 'empty', sourceTabId: news.id })).toEqual({ ok: true, name: 'Empty', opened: 0, state: 'empty' });
    const typed = await chrome.tabs.create({ windowId: window.id, url: 'https://typed.example/' });
    await flush(20);
    expect(bindings()[typed.id]).toEqual({ empty: '' });
    await chrome.tabs.remove(typed.id);
    await wait(500);
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'empty' });
    await ask({ action: 'switch', id: 'empty', focus: false }); // (made in the switcher)
    const again = await chrome.tabs.create({ windowId: window.id, url: 'https://again.example/' });
    await flush(20);
    expect(bindings()[again.id]).toEqual({ empty: '' });
    await ask({ action: 'leave' });
    const after = await chrome.tabs.create({ windowId: window.id, url: 'https://after.example/' });
    await flush(20);
    expect(bindings()[after.id]).toBeUndefined();
  });

  it('another open tab at the address of its last tab is that tab now: it is left once that one closes too', async () => {
    const { w: window } = seed('https://news.example/');
    await store([DOCS], 'docs');
    const start = await chrome.tabs.create({ windowId: window.id, url: 'https://docs.example/start' });
    await flush(20);
    const copy = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start#again' }); // (not bound: start has its tab)
    await chrome.tabs.remove(start.id);
    await wait(500);
    expect((await getWorkspaces()).current).toBe('docs');
    expect(bindings()[copy.id]).toEqual({ docs: 'start' });
    await chrome.tabs.remove(copy.id);
    await wait(500);
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
  });

  it('one that wasn’t open (after the browser started without its tabs, say) stays in use as other tabs close', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const other = chrome._addTab({ windowId: window.id, url: 'https://other.example/' });
    await store([DOCS], 'docs');
    await chrome.tabs.remove(other.id);
    await wait(500);
    expect((await getWorkspaces()).current).toBe('docs');
    expect(news).toBeTruthy();
  });

  it('…nor as the last window closes (the browser quitting): it is still the one in use when it starts again', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [start.id]: { docs: 'start' } } });
    await restartWorker();
    await store([DOCS], 'docs');
    await chrome.windows.remove(window.id);
    chrome.tabs.onRemoved._emit(start.id, { windowId: window.id, isWindowClosing: true });
    await wait(500);
    expect((await getWorkspaces()).current).toBe('docs');
  });
});

describe('leaving the one before never closes what you are on', () => {
  it('close: switching to one with nothing to show (no tabs at all, or none the browser would open) closes nothing; from a page, the switcher shows it', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    const faq = chrome._addTab({ windowId: window.id, url: 'https://docs.example/faq' });
    const FILES = { id: 'files', name: 'Files', color: 'grey', key: 4, tabs: [member('notes', 'file:///C:/notes.txt')] };
    await setPreferences({ workspaceLeave: 'close' });
    await store([DOCS, EMPTY, FILES], 'docs');
    await background().pageKeyAction(structuredClone(start), { action: 'workspace', key: 3 });
    await flush(40);
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect(await getWorkspaces()).toMatchObject({ current: 'empty', last: 'docs' });
    chrome.tabs.create.mockImplementation(async () => { throw new Error('Illegal URL'); }); // (as Firefox, for file: addresses)
    expect(await ask({ action: 'switch', id: 'files', sourceTabId: faq.id })).toMatchObject({ opened: 0, state: 'empty' });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect(tabsIn(window.id).map((x) => x.id)).toEqual([start.id, faq.id]);
  });

  it('close: a window none of whose tabs would be left keeps a New Tab page, in no workspace', async () => {
    const { tab: news } = seed('https://news.example/');
    const other = chrome._addWindow({ focused: false });
    const start = chrome._addTab({ windowId: other.id, url: 'https://docs.example/start', active: true });
    const faq = chrome._addTab({ windowId: other.id, url: 'https://docs.example/faq' });
    await started();
    await setPreferences({ workspaceLeave: 'close' });
    await store([DOCS, SHOP], 'docs');
    await ask({ action: 'switch', id: 'shop', sourceTabId: news.id });
    expect(removed().sort()).toEqual([start.id, faq.id].sort());
    const [kept] = tabsIn(other.id);
    expect(tabsIn(other.id)).toHaveLength(1);
    expect(kept).toMatchObject({ url: 'chrome://newtab/', active: true });
    await flush(20);
    expect(bindings()[kept.id]).toBeUndefined();
    const made = chrome.tabs.create.mock.calls.findIndex(([options]) => options.windowId === other.id);
    expect(chrome.tabs.create.mock.invocationCallOrder[made]).toBeLessThan(chrome.tabs.remove.mock.invocationCallOrder[0]); // (first: else the window would close)
  });

  it('…and so does one whose tabs its own Close closes', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    await store([DOCS]);
    expect(await ask({ action: 'close', id: 'docs' })).toMatchObject({ closed: [start.id], memberIds: ['start'] });
    expect(tabsIn(window.id).map((x) => x.url)).toEqual(['chrome://newtab/']);
  });

  it('…a page it can’t keep stays open, in it no more: it is closed', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    const settingsPage = chrome._addTab({ windowId: window.id, url: 'chrome://settings/' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [settingsPage.id]: { docs: '' } } });
    await store([DOCS], 'docs');
    expect(await ask({ action: 'close', id: 'docs' })).toMatchObject({ closed: [start.id] });
    expect(bindings()[settingsPage.id]).toBeUndefined();
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
  });

  it('going through the switcher’s buttons, then to a closed one: only the one in use before them is left, and it is the one before', async () => {
    const ALPHA = { id: 'alpha', name: 'Alpha', color: 'blue', key: 1, tabs: [member('a1', 'https://alpha.example/1'), member('a2', 'https://alpha.example/2')] };
    const BETA = { id: 'beta', name: 'Beta', color: 'green', key: 2, tabs: [member('b1', 'https://beta.example/1'), member('b2', 'https://beta.example/2')] };
    const GAMMA = { id: 'gamma', name: 'Gamma', color: 'red', key: 3, tabs: [member('c1', 'https://gamma.example/1')] };
    const { tab: a1, w: window } = seed('https://alpha.example/1');
    const a2 = chrome._addTab({ windowId: window.id, url: 'https://alpha.example/2' });
    const other = chrome._addWindow({ focused: false });
    const b1 = chrome._addTab({ windowId: other.id, url: 'https://beta.example/1', active: true });
    const b2 = chrome._addTab({ windowId: other.id, url: 'https://beta.example/2' });
    await setPreferences({ workspaceLeave: 'close' });
    await store([ALPHA, BETA, GAMMA], 'alpha');
    await ask({ action: 'switch', id: 'beta', focus: false }); // (only looked at)
    expect(await getWorkspaces()).toMatchObject({ current: 'beta', last: 'alpha' });
    await ask({ action: 'switch', id: 'gamma', sourceTabId: a1.id, windowId: window.id });
    expect(removed()).toEqual([a2.id]); // (a1: the tab it was asked from)
    expect([b1, b2].every((x) => chrome._data.tabs.some((y) => y.id === x.id))).toBe(true);
    expect(await getWorkspaces()).toMatchObject({ current: 'gamma', last: 'alpha' });
    send({ type: MESSAGE.CLOSED, reason: 'switch', launch: null }, fromSwitcherPage());
    await flush(40);
    expect(removed()).toEqual([a2.id]); // (left once)
  });

  it('…then to All tabs: the one before is the one in use before them', async () => {
    seed('https://docs.example/start');
    await store([DOCS, SHOP, EMPTY], 'docs', 'empty');
    await ask({ action: 'switch', id: 'shop', focus: false });
    await ask({ action: 'switch', id: 'empty', focus: false });
    expect(await getWorkspaces()).toMatchObject({ current: 'empty', last: 'docs' });
    await ask({ action: 'switch', id: 'docs', focus: false }); // (back to it: as before they were gone through)
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: 'empty' });
    await ask({ action: 'switch', id: 'shop', focus: false });
    await ask({ action: 'leave' });
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
  });

  it('the switcher closing on a tab of the one it left (chosen, or the page it was opened over): that one is still in use, nothing leaves', async () => {
    const { tab: pr, w: window } = seed('https://dev.azure.com/contoso/shop/pr/1');
    const board = chrome._addTab({ windowId: window.id, url: 'https://board.example/' });
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    await setPreferences({ workspaceLeave: 'close' });
    await store([SHOP, DOCS, EMPTY], 'shop', 'empty');
    await ask({ action: 'switch', id: 'docs', focus: false });
    await activate(board); // (found in the search, say)
    send({ type: MESSAGE.CLOSED, reason: 'switch', launch: null, sourceTab: pr.id, window: window.id }, fromSwitcherPage());
    await flush(40);
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect(await getWorkspaces()).toMatchObject({ current: 'shop', last: 'empty' });
    await ask({ action: 'switch', id: 'docs', focus: false });
    await activate(pr);
    send({ type: MESSAGE.CLOSED, reason: 'cancel', launch: null, sourceTab: pr.id, window: window.id }, fromSwitcherPage()); // (Esc: back on the page)
    await flush(40);
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect((await getWorkspaces()).current).toBe('shop');
    expect(start).toBeTruthy();
  });

  it('a leaving that waited too long (the switcher never said it closed) is dropped', async () => {
    const { tab: pr, w: window } = seed('https://dev.azure.com/contoso/shop/pr/1');
    const board = chrome._addTab({ windowId: window.id, url: 'https://board.example/' });
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    await setPreferences({ workspaceLeave: 'close' });
    await store([SHOP, DOCS], 'shop');
    await ask({ action: 'switch', id: 'docs', focus: false });
    vi.advanceTimersByTime(11 * 60 * 1000);
    await activate(start);
    send({ type: MESSAGE.CLOSED, reason: 'switch', launch: null, sourceTab: pr.id, window: window.id }, fromSwitcherPage());
    await flush(40);
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect(board).toBeTruthy();
  });
});

describe('opening many tabs, a few at a time', () => {
  const BIG = { id: 'big', name: 'Big', color: 'cyan', key: 5, tabs: Array.from({ length: 12 }, (unused, i) => member('p' + i, 'https://big.example/' + i, { used: i === 3 ? 50 : 0 })) };

  it('Chrome: the one shown first (it answers then), then at most 5 loading their address at once; each asleep once it has it, even late', async () => {
    const { tab, w: window } = seed('https://news.example/');
    await store([BIG]);
    addressesPending();
    const answer = await ask({ action: 'switch', id: 'big', sourceTabId: tab.id, windowId: window.id });
    expect(answer).toEqual({ ok: true, name: 'Big', opened: 12, tabId: pendingAt('https://big.example/3').id, state: 'opened' });
    expect(chrome.tabs.create).toHaveBeenCalledTimes(6);
    expect(chrome.tabs.create.mock.calls[0][0]).toMatchObject({ url: 'https://big.example/3', active: true });
    navigate(pendingAt('https://big.example/0'), 'https://big.example/0'); // (its address: asleep, its place free)
    await flush(30);
    expect(chrome.tabs.discard).toHaveBeenCalledWith(pendingAt('https://big.example/0').id);
    expect(chrome.tabs.create).toHaveBeenCalledTimes(7);
    await wait(10000); // (the others' addresses take long: their places free all the same)
    expect(chrome.tabs.create).toHaveBeenCalledTimes(12);
    await wait(40000);
    navigate(pendingAt('https://big.example/1'), 'https://big.example/1'); // (very late: still asleep)
    await flush(30);
    expect(chrome.tabs.discard).toHaveBeenCalledWith(pendingAt('https://big.example/1').id);
    expect(tabsIn(window.id).map((x) => x.pendingUrl || x.url)).toEqual(['https://news.example/', ...BIG.tabs.map((x) => x.url)]);
    expect(Object.keys(bindings())).toHaveLength(12);
  });

  it('Chrome: one shown before its address came, then left, stays awake', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    await store([DOCS]);
    addressesPending();
    await ask({ action: 'switch', id: 'docs', sourceTabId: news.id, windowId: window.id });
    const [start, api] = ['https://docs.example/start', 'https://docs.example/api'].map(pendingAt);
    await activate(api);
    await activate(start); // (and on: before API's address came)
    navigate(api, 'https://docs.example/api');
    await flush(20);
    expect(chrome.tabs.discard).not.toHaveBeenCalledWith(api.id);
  });

  // In real Chrome a tab put to sleep keeps the title it had: put to sleep the moment its address came, the tab strip showed
  // its address (tests/e2e/workspaces.e2e.js).
  it('Chrome: one whose address is there but not its page’s title yet sleeps once it has it (a moment later at most)', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    await store([DOCS]);
    chrome.tabs.create.mockImplementation(async (options) => { // (as Chrome: the address, shown as its title, while it loads)
      const made = chrome._addTab({ windowId: options.windowId, index: options.index, url: options.url, title: options.url.replace(/^https:\/\//, ''), active: options.active !== false, pinned: !!options.pinned, status: 'loading' });
      chrome.tabs.onCreated._emit(structuredClone(made));
      return structuredClone(made);
    });
    await ask({ action: 'switch', id: 'docs', sourceTabId: news.id, windowId: window.id });
    const [start, api] = ['https://docs.example/start', 'https://docs.example/api'].map(tabAt);
    await flush(20);
    expect(chrome.tabs.discard).not.toHaveBeenCalled();
    retitle(start, 'Start here');
    await flush(20);
    expect(chrome.tabs.discard.mock.calls).toEqual([[start.id]]);
    await wait(2900);
    expect(chrome.tabs.discard.mock.calls).toEqual([[start.id]]);
    await wait(200); // (API's page says no title: asleep all the same)
    expect(chrome.tabs.discard.mock.calls).toEqual([[start.id], [api.id]]);
  });

  it('the others go around the one shown, where it is by the time they open', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    await store([{ ...BIG, tabs: BIG.tabs.slice(0, 5) }]);
    chrome.tabs.create.mockImplementationOnce(async (options) => {
      const made = chrome._addTab({ windowId: options.windowId, index: options.index, url: options.url, active: options.active !== false, pinned: !!options.pinned });
      chrome.tabs.onCreated._emit(structuredClone(made));
      chrome._addTab({ windowId: window.id, url: 'https://late.example/', index: 0 }); // (a tab opened meanwhile, before it)
      return structuredClone(made);
    });
    const answer = await ask({ action: 'switch', id: 'big', sourceTabId: news.id, windowId: window.id });
    expect(answer.tabId).toBe(tabAt('https://big.example/3').id);
    expect(tabsIn(window.id).map((x) => x.url)).toEqual(['https://late.example/', 'https://news.example/', ...BIG.tabs.slice(0, 5).map((x) => x.url)]);
  });
});

describe('a worker stopped and started again goes on', () => {
  it('when a tab was last shown: written by the next worker, as its tab closes', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [start.id]: { docs: 'start' } } });
    await store([DOCS], 'docs');
    await restartWorker();
    await activate(start);
    await wait(10000); // (idle: Chrome stops it before it wrote)
    await restartWorker();
    await chrome.tabs.remove(start.id);
    await flush(20); // (the new worker reads what is yet to be written)
    await wait(500);
    expect((await membersOf('docs'))[0].used).toBeGreaterThan(10);
    expect(news).toBeTruthy();
  });

  it('join = keep: a tab without a page yet is kept once it has one', async () => {
    const { tab: start, w: window } = seed('https://docs.example/start');
    await started();
    await setPreferences({ workspaceJoin: 'keep' });
    await store([DOCS]);
    const blank = await chrome.tabs.create({ windowId: window.id, url: 'chrome://newtab/', openerTabId: start.id });
    await flush(20);
    expect(bindings()[blank.id]).toEqual({ docs: '' });
    await restartWorker();
    navigate(blank, 'https://typed.example/', 'Typed');
    await flush(30);
    const typed = (await membersOf('docs')).find((x) => x.url === 'https://typed.example/');
    expect(typed).toMatchObject({ title: 'Typed' });
    expect(bindings()[blank.id]).toEqual({ docs: typed.id });
  });

  it('the leaving that waits for the switcher to close', async () => {
    const { tab: pr, w: window } = seed('https://dev.azure.com/contoso/shop/pr/1');
    const board = chrome._addTab({ windowId: window.id, url: 'https://board.example/' });
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    await setPreferences({ workspaceLeave: 'close' });
    await store([SHOP, DOCS], 'shop');
    await ask({ action: 'switch', id: 'docs', focus: false });
    await restartWorker();
    await activate(start);
    send({ type: MESSAGE.CLOSED, reason: 'switch', launch: null, sourceTab: pr.id, window: window.id }, fromSwitcherPage());
    await flush(40);
    expect(removed()).toEqual([board.id]);
  });
});

describe('going to another window', () => {
  it('the one in use follows the tab shown in the window you go to, as when you go to a tab', async () => {
    const { tab: pr } = seed('https://dev.azure.com/contoso/shop/pr/1');
    const other = chrome._addWindow({ focused: false });
    chrome._addTab({ windowId: other.id, url: 'https://docs.example/start', active: true });
    const plain = chrome._addWindow({ focused: false });
    chrome._addTab({ windowId: plain.id, url: 'https://news.example/', active: true });
    await store([SHOP, DOCS], 'shop');
    chrome.windows.onFocusChanged._emit(other.id);
    await flush(10);
    expect((await getWorkspaces()).current).toBe('shop'); // (not at once)
    await wait(300);
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: 'shop' });
    chrome.windows.onFocusChanged._emit(plain.id); // (its tab is in none)
    await flush(10);
    await wait(300);
    expect((await getWorkspaces()).current).toBe('docs');
    expect(pr).toBeTruthy();
  });
});

describe('switching from a page', () => {
  it('to one that is open: its tab shown says so, even while it loads again (it was asleep)', async () => {
    const { tab: news } = seed('https://news.example/');
    const other = chrome._addWindow({ focused: false });
    const start = chrome._addTab({ windowId: other.id, url: 'https://docs.example/start', discarded: true });
    await store([DOCS]);
    chrome.tabs.sendMessage.mockRejectedValueOnce(new Error('Could not establish connection. Receiving end does not exist.'));
    await background().pageKeyAction(structuredClone(news), { action: 'workspace', key: 2 });
    await flush(20);
    await wait(background().TOAST_RETRY_MILLISECONDS);
    expect(toasts()).toEqual([[start.id, 'Workspace Docs'], [start.id, 'Workspace Docs']]); // (the first found no page yet)
  });
});

describe('reading the workspaces', () => {
  it('once for the toolbar’s title and what follows the tabs (they can be big)', async () => {
    const { tab } = seed('https://docs.example/start');
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [tab.id]: { docs: 'start' } } });
    await restartWorker();
    await store([DOCS], 'docs');
    await wait(300);
    expect(chrome.action.setTitle).toHaveBeenLastCalledWith({ title: 'Windowful tabs · Docs (Alt+Q)' });
    chrome.storage.local.get.mockClear();
    retitle(tab, 'Start (2)');
    await flush(20);
    expect(chrome.storage.local.get.mock.calls.filter(([keys]) => [].concat(keys).includes(KEY.WORKSPACES))).toEqual([]);
  });
});

describe('in Firefox', () => {
  it('a tab opened to load only when visited is asleep from the start, with its title (a pinned one goes to sleep once it has its address)', async () => {
    chrome.runtime.getURL.mockImplementation((path = '') => `moz-extension://6f1e2d3c-4b5a-4c7d-8e9f-0a1b2c3d4e5f/${String(path).replace(/^\//, '')}`);
    vi.resetModules();
    chrome._clearListeners();
    environment.background = await import('../background.js');
    await flush(10);
    const { tab } = seed('https://news.example/');
    await store([{ ...DOCS, tabs: [DOCS.tabs[0], { ...DOCS.tabs[1], used: 0, pinned: false }, { ...DOCS.tabs[2], used: 0, pinned: true }] }]);
    await ask({ action: 'switch', id: 'docs', sourceTabId: tab.id });
    const calls = chrome.tabs.create.mock.calls.map(([options]) => options);
    expect(calls[0]).toMatchObject({ url: 'https://docs.example/start', active: true });
    expect(calls[0]).not.toHaveProperty('discarded');
    expect(calls[1]).toMatchObject({ url: 'https://docs.example/faq', active: false, discarded: true, title: 'FAQ' });
    expect(calls[2]).not.toHaveProperty('discarded'); // (pinned)
    expect(chrome.tabs.discard.mock.calls).toEqual([[tabAt('https://docs.example/api').id]]);
  });
});
