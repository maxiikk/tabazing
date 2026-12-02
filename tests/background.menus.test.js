// background.js + utils/context-menus.js: the browser's own right-click menus (a page, a link, the toolbar button). Made as
// the worker starts, made again when the workspaces' names or the language change, kept current as you go (the page shown,
// its star, the workspace in use, the time of day), and what each item does to the tab it was on.
import { describe, it, expect, vi } from 'vitest';
import { MESSAGE, KEY, MENUS_ALARM } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, launch } from './helpers/background.js';
import { getWorkspaces, setCurrentWorkspace } from '../utils/workspaces.js';
import { getStars, toggleStar, getSnoozed } from '../utils/store.js';
import { getArchived } from '../utils/archive.js';
import { whenLabel } from '../utils/snooze.js';

freshWorker();
const background = () => environment.background;
const menu = (id) => chrome._data.menus.get(id);
const settle = async (milliseconds = 200) => { await vi.advanceTimersByTimeAsync(milliseconds); await flush(20); };
const toasts = () => chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === MESSAGE.PAGE_TOAST).map(([tabId, message]) => [tabId, message.text]);
const member = (id, url, more = {}) => ({ id, url, title: '', pinned: false, used: 0, ...more });
const SHOP = { id: 'shop', name: 'Shop', color: 'green', key: 1, tabs: [member('cart', 'https://shop.example/cart', { title: 'Cart' })] };
const DOCS = { id: 'docs', name: 'Docs', color: 'blue', key: 2, tabs: [member('start', 'https://docs.example/start', { title: 'Start' })] };
const store = async (list, current = null) => { await chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current, last: null } }); await settle(); };
const now = (tab) => structuredClone(chrome._data.tabs.find((x) => x.id === tab.id));
const membersOf = async (id) => (await getWorkspaces()).list.find((x) => x.id === id).tabs;
const bindings = () => chrome.storage.session._data.get(KEY.WORKSPACE_TABS) || {};
// A click on an item, as the browser reports it (`tab`: the tab it was on; a copy, as the browser gives).
async function click(menuItemId, tab, info = {}) {
  chrome.contextMenus.onClicked._emit({ menuItemId, ...info }, tab && structuredClone(tab));
  await settle();
}
async function activate(tab) {
  chrome._data.tabs.forEach((x) => { if (x.windowId === tab.windowId) x.active = x.id === tab.id; });
  chrome.tabs.onActivated._emit({ tabId: tab.id, windowId: tab.windowId });
  await settle();
}
// This worker stopped by the browser and started again (the menus and storage.session stay as they are).
async function restart() {
  chrome._clearListeners();
  vi.resetModules();
  environment.background = await import('../background.js');
  await settle();
}
const workspaceReads = () => chrome.storage.local.get.mock.calls.filter(([keys]) => (typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys || {})).includes(KEY.WORKSPACES)).length;

describe('made', () => {
  it('as the worker starts, in the browser’s language: the page’s items, the toolbar button’s, and none on links while there is no workspace', () => {
    expect(menu('star')).toMatchObject({ title: 'Star this page', type: 'checkbox', contexts: ['page', 'frame'], documentUrlPatterns: ['http://*/*', 'https://*/*', 'file:///*'] });
    expect(menu('add-new')).toMatchObject({ title: 'New workspace with this page', parentId: 'add' });
    expect(menu('snooze:week')).toMatchObject({ title: 'Next week', parentId: 'snooze' });
    expect(['copy', 'archive', 'site'].map((id) => menu(id).title)).toEqual(['Copy title and link (Markdown)', 'Archive this tab', 'Show this site’s tabs']);
    expect(['save-window', 'duplicates', 'settings', 'whats-new'].map((id) => [menu(id).title, menu(id).contexts])).toEqual([['Save this window as a workspace', ['action']], ['Close duplicate tabs', ['action']], ['Settings', ['action']], ['What’s new', ['action']]]);
    expect(menu('switch')).toBeUndefined();
    expect(menu('link-add')).toBeUndefined();
    expect(menu('workspaces')).toBeUndefined();
  });

  it('again when a workspace is added or renamed: an item for each in every menu', async () => {
    await store([SHOP]);
    expect(['add:shop', 'switch:shop', 'link-add:shop', 'link-open:shop', 'workspaces:shop'].map((id) => menu(id) && menu(id).title)).toEqual(['Shop', 'Shop', 'Shop', 'Shop', 'Shop']);
    expect(menu('switch:all').title).toBe('All tabs (no workspace)');
    vi.clearAllMocks();
    await store([{ ...SHOP, name: 'Shopping', icon: '🛒' }, DOCS]);
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
    expect(menu('add:shop').title).toBe('🛒 Shopping');
    expect(menu('link-open:docs').title).toBe('Docs');
    await store([DOCS]);
    expect(menu('add:shop')).toBeUndefined();
  });

  it('not again when only what a workspace’s tabs show changes (their titles, when each was shown)', async () => {
    await store([SHOP]);
    vi.clearAllMocks();
    await store([{ ...SHOP, tabs: [member('cart', 'https://shop.example/cart', { title: 'Cart (2)', used: 5 })] }]);
    expect(chrome.contextMenus.removeAll).not.toHaveBeenCalled();
    expect(chrome.contextMenus.create).not.toHaveBeenCalled();
  });

  it('in the language Settings choose, once it changes (other settings change nothing)', async () => {
    vi.clearAllMocks();
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { animations: false } });
    await settle();
    expect(chrome.contextMenus.removeAll).not.toHaveBeenCalled();
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { lang: 'de' } });
    await settle();
    expect(menu('star').title).toBe('Diese Seite mit Stern markieren');
    expect(menu('duplicates').title).toBe('Doppelte Tabs schließen');
  });

  it('again when the extension is installed or updated (the browser may have dropped them)', async () => {
    vi.clearAllMocks();
    await Promise.all(chrome.runtime.onInstalled._emit({ reason: 'update', previousVersion: '6.24.1' }));
    await settle();
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
    expect(menu('star')).toBeDefined();
  });

  it('not again when the worker starts again (the browser keeps them while it sleeps, storage.session what they are): only after the browser has started', async () => {
    const { tab: cart, w: window } = seed('https://shop.example/cart');
    const news = chrome._addTab({ windowId: window.id, url: 'https://news.example/' });
    await store([SHOP]);
    vi.clearAllMocks();
    await restart();
    expect(chrome.contextMenus.removeAll).not.toHaveBeenCalled();
    expect(chrome.contextMenus.create).not.toHaveBeenCalled();
    expect(chrome.contextMenus.update).not.toHaveBeenCalled();
    await activate(news); // (what it gave before it stopped is known: only what changed is given)
    expect(chrome.contextMenus.update.mock.calls).toEqual([['add:shop', { checked: false }]]);
    await activate(cart);
    expect(menu('add:shop').checked).toBe(true);
    chrome.storage.session._data.clear(); // (the browser started again: what was kept is gone)
    vi.clearAllMocks();
    await restart();
    expect(chrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
    expect(menu('add:shop')).toMatchObject({ title: 'Shop', checked: true });
  });

  it('...a click that changes nothing, the worker started again: the checkmark the browser moved goes back all the same', async () => {
    const { tab } = seed('https://news.example/' + 'x'.repeat(2100)); // (a page that can’t be one of a workspace’s tabs)
    await store([SHOP]);
    await restart();
    vi.clearAllMocks();
    chrome._data.menus.get('add:shop').checked = true; // (as the browser does, before it tells of the click)
    await click('add:shop', tab, { checked: true, wasChecked: false });
    expect(toasts()).toEqual([[tab.id, 'This page can’t be added to a workspace']]);
    expect(menu('add:shop').checked).toBe(false);
    expect(chrome.contextMenus.update.mock.calls.map(([id]) => id)).toEqual(expect.arrayContaining(['add:shop', 'star', 'switch:all']));
  });

  it('the workspaces are read once after each change, for the menus and the rest of the worker', async () => {
    seed('https://shop.example/cart');
    await store([SHOP]);
    vi.clearAllMocks();
    await store([{ ...SHOP, tabs: [member('cart', 'https://shop.example/cart', { title: 'Cart (2)' })] }]);
    await settle(1000);
    expect(workspaceReads()).toBe(1);
  });
});

describe('kept current', () => {
  it('the checkmarks follow the page shown: the workspaces it is one of the tabs of, its star', async () => {
    const { tab: cart, w: window } = seed('https://shop.example/cart');
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    await store([SHOP, DOCS]);
    expect([menu('add:shop').checked, menu('add:docs').checked, menu('star').checked]).toEqual([true, false, false]);
    await toggleStar('https://shop.example/cart', 'Cart');
    await settle();
    expect(menu('star').checked).toBe(true);
    await activate(start);
    expect([menu('add:shop').checked, menu('add:docs').checked, menu('star').checked]).toEqual([false, true, false]);
    await activate(cart);
    expect(menu('star').checked).toBe(true);
  });

  it('...and the page the tab goes to, and the tab shown in the window brought to the front', async () => {
    const { tab } = seed('https://news.example/');
    const other = chrome._addWindow();
    const docs = chrome._addTab({ windowId: other.id, url: 'https://docs.example/start', active: true });
    await store([SHOP, DOCS]);
    expect(menu('add:shop').checked).toBe(false);
    chrome._data.tabs.find((x) => x.id === tab.id).url = 'https://shop.example/cart';
    chrome.tabs.onUpdated._emit(tab.id, { url: 'https://shop.example/cart' }, now(tab));
    await settle();
    expect(menu('add:shop').checked).toBe(true);
    chrome._data.windows.forEach((x) => { x.focused = x.id === other.id; });
    chrome.windows.onFocusChanged._emit(other.id);
    await settle();
    expect([menu('add:shop').checked, menu('add:docs').checked]).toEqual([false, true]);
    expect(docs.active).toBe(true);
  });

  it('a tab bound to one of a workspace’s tabs counts, wherever it went; one that only joined it doesn’t', async () => {
    const { tab } = seed('https://elsewhere.example/');
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { [tab.id]: { shop: 'cart', docs: '' } } });
    await store([SHOP, DOCS]);
    expect([menu('add:shop').checked, menu('add:docs').checked]).toEqual([true, false]);
  });

  it('the workspace in use: its item in both switch menus; All tabs when none is', async () => {
    seed();
    await store([SHOP, DOCS], 'docs');
    expect(['switch:all', 'switch:shop', 'switch:docs', 'workspaces:all', 'workspaces:docs'].map((id) => menu(id).checked)).toEqual([false, false, true, false, true]);
    await setCurrentWorkspace(null);
    await settle();
    expect(['switch:all', 'switch:docs', 'workspaces:all'].map((id) => menu(id).checked)).toEqual([true, false, true]);
  });

  it('only what changed is given, once a run of changes is over: going through tabs ends where it ends', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const cart = chrome._addTab({ windowId: window.id, url: 'https://shop.example/cart' });
    const blog = chrome._addTab({ windowId: window.id, url: 'https://blog.example/' });
    await store([SHOP]);
    vi.clearAllMocks();
    for (const tab of [cart, blog, cart, news]) {
      chrome._data.tabs.forEach((x) => { x.active = x.id === tab.id; });
      chrome.tabs.onActivated._emit({ tabId: tab.id, windowId: window.id });
      await vi.advanceTimersByTimeAsync(50);
    }
    await settle();
    expect(chrome.contextMenus.update).not.toHaveBeenCalled(); // (back on a page in no workspace: nothing to change)
    await activate(cart);
    expect(chrome.contextMenus.update.mock.calls).toEqual([['add:shop', { checked: true }]]);
  });

  it('this evening gives way to tomorrow evening at 17:00, and comes back at midnight: an alarm wakes the worker then (a timer would be lost as it sleeps)', async () => {
    vi.setSystemTime(new Date(2026, 9, 14, 16, 58));
    await store([]);
    expect([menu('snooze:evening').visible, menu('snooze:tomorrow-evening').visible]).toEqual([true, false]);
    const alarmAt = () => chrome._data.alarms.get(MENUS_ALARM).scheduledTime;
    expect(alarmAt()).toBe(new Date(2026, 9, 14, 17, 0, 1).getTime());
    vi.setSystemTime(alarmAt());
    chrome.alarms.onAlarm._emit({ name: MENUS_ALARM });
    await settle();
    expect([menu('snooze:evening').visible, menu('snooze:tomorrow-evening').visible]).toEqual([false, true]);
    expect(alarmAt()).toBe(new Date(2026, 9, 15, 0, 0, 1).getTime());
    vi.setSystemTime(alarmAt());
    chrome.alarms.onAlarm._emit({ name: MENUS_ALARM });
    await settle();
    expect([menu('snooze:evening').visible, menu('snooze:tomorrow-evening').visible]).toEqual([true, false]);
  });

  it('a window brought to the front: at once (a right-click into a window behind brings it to the front just before its menu shows)', async () => {
    const { tab } = seed('https://news.example/');
    const other = chrome._addWindow();
    chrome._addTab({ windowId: other.id, url: 'https://shop.example/cart', active: true });
    await store([SHOP]);
    expect(menu('add:shop').checked).toBe(false);
    chrome._data.windows.forEach((x) => { x.focused = x.id === other.id; });
    chrome.windows.onFocusChanged._emit(other.id);
    await vi.advanceTimersByTimeAsync(1);
    await flush(20);
    expect(menu('add:shop').checked).toBe(true);
    expect(tab.active).toBe(true);
  });

  it('Firefox says when a menu is about to show: it is made right for that tab then (one of its tab strip that isn’t the one shown)', async () => {
    const shown = [];
    chrome.contextMenus.onShown = { addListener: (listener) => shown.push(listener) };
    chrome.contextMenus.refresh = vi.fn();
    try {
      chrome._clearListeners();
      vi.resetModules();
      environment.background = await import('../background.js');
      await flush(20);
      const { w: window } = seed('https://news.example/');
      const cart = chrome._addTab({ windowId: window.id, url: 'https://shop.example/cart' });
      await store([SHOP]);
      expect(menu('add:shop').checked).toBe(false);
      shown[0]({ contexts: ['tab'], menuIds: [] }, now(cart));
      await flush(20);
      expect(menu('add:shop').checked).toBe(true);
      expect(chrome.contextMenus.refresh).toHaveBeenCalledTimes(1);
      shown[0]({ contexts: ['tab'], menuIds: [] }, now(cart));
      await flush(20);
      expect(chrome.contextMenus.refresh).toHaveBeenCalledTimes(1); // (nothing changed: nothing to show again)
    } finally {
      delete chrome.contextMenus.onShown;
      delete chrome.contextMenus.refresh;
    }
  });

  it('Firefox: as one shows, what it shows is read anew (a star given and a tab put in a workspace a moment ago, not heard of here yet)', async () => {
    const shown = [];
    chrome.contextMenus.onShown = { addListener: (listener) => shown.push(listener) };
    chrome.contextMenus.refresh = vi.fn();
    try {
      chrome._clearListeners();
      vi.resetModules();
      environment.background = await import('../background.js');
      await flush(20);
      const { tab } = seed('https://news.example/today');
      await store([SHOP]);
      shown[0]({ contexts: ['page'], menuIds: [] }, now(tab));
      await flush(20);
      expect([menu('star').checked, menu('add:shop').checked]).toEqual([false, false]);
      // Changed elsewhere (the switcher, another window): in storage, its word not here yet.
      chrome.storage.local._data.set(KEY.STARS, { 'https://news.example/today': { u: 'https://news.example/today', ti: 'Today', t: Date.now() } });
      chrome.storage.local._data.set(KEY.WORKSPACES, { list: [{ ...SHOP, tabs: [...SHOP.tabs, member('today', 'https://news.example/today')] }], current: null, last: null });
      shown[0]({ contexts: ['page'], menuIds: [] }, now(tab));
      await flush(20);
      expect([menu('star').checked, menu('add:shop').checked]).toEqual([true, true]);
      expect(chrome.contextMenus.refresh).toHaveBeenCalledTimes(1); // (shown again as they are now; the first time, as made)
    } finally {
      delete chrome.contextMenus.onShown;
      delete chrome.contextMenus.refresh;
    }
  });
});

describe('on a page', () => {
  it('Add to workspace ▸ a workspace: the tab into it (bound to it), said on the page; clicked again (its checkmark), out of it', async () => {
    const { tab } = seed('https://news.example/today');
    await store([SHOP]);
    await click('add:shop', tab, { checked: true, wasChecked: false });
    expect((await membersOf('shop')).map((x) => x.url)).toEqual(['https://shop.example/cart', 'https://news.example/today']);
    expect(Object.values(bindings()[tab.id] || {})).toHaveLength(1);
    expect(menu('add:shop').checked).toBe(true);
    await click('add:shop', tab, { checked: false, wasChecked: true });
    expect((await membersOf('shop')).map((x) => x.url)).toEqual(['https://shop.example/cart']);
    expect(menu('add:shop').checked).toBe(false);
    expect(toasts()).toEqual([[tab.id, 'Added to Shop'], [tab.id, 'Taken out of Shop']]);
  });

  it('...as its checkmark says once clicked, not the other way round from now: one not current yet as the menu showed (Chrome never says when) can’t do the opposite', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const cart = chrome._addTab({ windowId: window.id, url: 'https://shop.example/cart' });
    await store([SHOP]);
    await click('add:shop', news, { checked: false, wasChecked: true }); // (it showed the checkmark of a page of Shop)
    expect((await membersOf('shop')).map((x) => x.url)).toEqual(['https://shop.example/cart']);
    await activate(cart);
    await click('add:shop', now(cart), { checked: true, wasChecked: false }); // (it showed the checkmark of a page not in Shop)
    expect((await membersOf('shop')).map((x) => x.url)).toEqual(['https://shop.example/cart']);
    expect(toasts()).toEqual([[news.id, 'Not in Shop'], [cart.id, 'Already in Shop']]);
    expect(menu('add:shop').checked).toBe(true);
  });

  it('...a page in a popup or an app’s window: one of its tabs too, closed (only a normal window’s tabs are its open ones); a tab closed meanwhile can’t be', async () => {
    seed('https://news.example/');
    const popup = chrome._addWindow({ type: 'popup' });
    const signIn = chrome._addTab({ windowId: popup.id, url: 'https://login.example/start', title: 'Sign in', active: true });
    await store([SHOP]);
    await click('add:shop', signIn, { checked: true, wasChecked: false });
    expect((await membersOf('shop')).map((x) => [x.url, x.title])).toEqual([['https://shop.example/cart', 'Cart'], ['https://login.example/start', 'Sign in']]);
    expect(bindings()[signIn.id]).toBeUndefined();
    await click('add:shop', { ...now(signIn), id: 99, url: 'https://login.example/done' }, { checked: true, wasChecked: false });
    expect((await membersOf('shop'))).toHaveLength(2);
    expect(toasts()).toEqual([[signIn.id, 'Added to Shop'], [99, 'This page can’t be added to a workspace']]);
  });

  it('...a page that can’t be one of a workspace’s tabs says so; a workspace deleted meanwhile does nothing', async () => {
    const { tab } = seed('data:text/html,hello');
    await store([SHOP]);
    await click('add:shop', tab);
    expect(toasts()).toEqual([[tab.id, 'This page can’t be added to a workspace']]);
    await click('add:gone', tab);
    await click('switch:gone', tab);
    expect(toasts()).toHaveLength(1);
  });

  it('Add to workspace ▸ New workspace with this page: named after its project, the next free colour and digit, the tab its tab; not the one in use; then its card in Settings, to name it', async () => {
    const url = 'https://dev.azure.com/contoso/Payments/_git/web/pullrequest/42';
    const { tab } = seed(url);
    chrome._data.tabs.find((x) => x.id === tab.id).title = 'PR 42';
    await store([SHOP]);
    await click('add-new', tab);
    const { list, current } = await getWorkspaces();
    expect(list[1]).toMatchObject({ name: 'Payments', color: 'blue', key: 2, icon: '', tabs: [{ url, title: 'PR 42', pinned: false }] });
    expect(current).toBe(null);
    expect(bindings()[tab.id]).toEqual({ [list[1].id]: list[1].tabs[0].id });
    expect(menu('add:' + list[1].id)).toMatchObject({ title: 'Payments', checked: true });
    // The switcher over the page, on the new one's card in Settings -> Workspaces (it says how to name it there).
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'workspace:' + list[1].id, via: 'icon', hold: false, direction: 0 });
    expect(toasts()).toEqual([]);
  });

  it('...from a tab of the tab strip (Firefox) that isn’t the one shown: the switcher over the page on screen', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const blog = chrome._addTab({ windowId: window.id, url: 'https://blog.example/post' });
    await click('add-new', now(blog));
    const made = (await getWorkspaces()).list[0];
    expect(made.tabs.map((x) => x.url)).toEqual(['https://blog.example/post']);
    expect(launch().context).toMatchObject({ sourceTab: news.id, show: 'workspace:' + made.id });
  });

  it('...no room for another workspace: says so', async () => {
    const { tab } = seed('https://news.example/');
    await store(Array.from({ length: 40 }, (_, i) => ({ id: 'w' + i, name: 'Workspace ' + i, tabs: [] })));
    await click('add-new', tab);
    expect((await getWorkspaces()).list).toHaveLength(40);
    expect(toasts()).toEqual([[tab.id, 'There are as many workspaces as there can be (40).']]);
  });

  it('Switch to workspace ▸ a workspace: as its Alt+Shift digit does (its tab used last shown, said there); All tabs: none in use', async () => {
    const { tab, w: window } = seed('https://news.example/');
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    await store([DOCS]);
    await click('switch:docs', tab);
    expect(now(start).active).toBe(true);
    expect((await getWorkspaces()).current).toBe('docs');
    expect(menu('switch:docs').checked).toBe(true);
    await click('switch:all', now(start));
    expect((await getWorkspaces()).current).toBe(null);
    expect(toasts()).toEqual([[start.id, 'Workspace Docs'], [start.id, 'All tabs']]);
  });

  it('Star this page: starred, and off again, said on the page', async () => {
    const { tab } = seed('https://news.example/story');
    await click('star', tab, { checked: true, wasChecked: false });
    expect(Object.keys(await getStars())).toEqual(['https://news.example/story']);
    expect(menu('star').checked).toBe(true);
    await click('star', tab, { checked: false, wasChecked: true });
    expect(await getStars()).toEqual({});
    expect(toasts().map(([, text]) => text)).toEqual(['Starred', 'Star taken off']);
  });

  it('...as its checkmark says once clicked: one not current yet stars no page that was to lose its star, nor the other way round', async () => {
    const { tab } = seed('https://news.example/story');
    await click('star', tab, { checked: false, wasChecked: true });
    expect(await getStars()).toEqual({});
    await toggleStar('https://news.example/story', 'Story');
    await click('star', tab, { checked: true, wasChecked: false });
    expect(Object.keys(await getStars())).toEqual(['https://news.example/story']);
    expect(toasts().map(([, text]) => text)).toEqual(['Star taken off', 'Starred']);
    expect(menu('star').checked).toBe(true);
  });

  it('Snooze ▸ in 1 hour: the tab closes and opens again then, in its window, as pinned and in the tab group it was; said on the tab shown', async () => {
    const { tab: shown, w: window } = seed('https://news.example/');
    const group = chrome._addGroup({ windowId: window.id, title: 'Work', color: 'red' });
    const tab = chrome._addTab({ windowId: window.id, url: 'https://shop.example/cart', title: 'Cart', groupId: group.id });
    const at = Date.now() + 3600e3;
    await click('snooze:hour', tab);
    expect(chrome._data.tabs.some((x) => x.id === tab.id)).toBe(false);
    expect(await getSnoozed()).toEqual([expect.objectContaining({ url: 'https://shop.example/cart', title: 'Cart', at, windowId: window.id, pinned: false, group: { id: group.id, title: 'Work', color: 'red' } })]);
    expect(toasts()).toEqual([[shown.id, 'Snoozed 1 tab until ' + whenLabel(at)]]);
  });

  it('Snooze ▸ this evening, from a menu made before 17:00 and clicked after: tomorrow evening; next week: next Monday 9:00', async () => {
    vi.setSystemTime(new Date(2026, 9, 14, 17, 30)); // a Wednesday
    const { w: window } = seed('https://news.example/');
    const first = chrome._addTab({ windowId: window.id, url: 'https://a.example/' });
    const second = chrome._addTab({ windowId: window.id, url: 'https://b.example/' });
    await click('snooze:evening', first);
    await click('snooze:week', second);
    expect((await getSnoozed()).map((x) => x.at)).toEqual([new Date(2026, 9, 15, 18).getTime(), new Date(2026, 9, 19, 9).getTime()]);
  });

  it('...a tab that won’t close stays, not snoozed, and the page says so', async () => {
    const { tab } = seed('https://news.example/');
    chrome.tabs.remove.mockRejectedValueOnce(new Error('Tabs cannot be edited right now'));
    await click('snooze:hour', tab);
    expect(await getSnoozed()).toEqual([]);
    expect(now(tab)).toBeDefined();
    expect(toasts()).toEqual([[tab.id, 'Couldn’t snooze the tab.']]);
  });

  it('Archive this tab: into Tabs Archive, closed, said on the tab shown; when the bookmarks refuse, it stays and the page says so', async () => {
    const { tab: shown, w: window } = seed('https://news.example/');
    const tab = chrome._addTab({ windowId: window.id, url: 'https://shop.example/cart', title: 'Cart' });
    await click('archive', tab);
    expect((await getArchived()).map((x) => [x.url, x.title])).toEqual([['https://shop.example/cart', 'Cart']]);
    expect(now(tab)).toBeUndefined();
    chrome.bookmarks.create.mockRejectedValueOnce(new Error('no'));
    await click('archive', shown);
    expect(now(shown)).toBeDefined();
    expect(toasts()).toEqual([[shown.id, 'Archived 1 tab'], [shown.id, 'Couldn’t archive the tab: Chrome didn’t let Windowful tabs change your bookmarks.']]);
  });

  it('Copy title and link (Markdown): copied in the page by hotkey.js, as Alt+Shift+C does, and said', async () => {
    const { tab } = seed('https://news.example/story');
    chrome._data.tabs.find((x) => x.id === tab.id).title = 'Story [live]';
    chrome.scripting.executeScript.mockResolvedValue([{ result: true }]);
    await click('copy', tab, { frameId: 0 });
    expect(chrome.scripting.executeScript.mock.calls).toEqual([[{ target: { tabId: tab.id, frameIds: [0] }, func: background().copyInPage, args: ['[Story \\[live\\]](https://news.example/story)'] }]]);
    expect(toasts()).toEqual([[tab.id, 'Link copied as Markdown']]);
  });

  it('...right-clicked in a frame: copied there, else in the page itself; where neither can, the page says so', async () => {
    const { tab } = seed('https://news.example/story');
    chrome.scripting.executeScript.mockResolvedValueOnce([{ result: false }]).mockResolvedValueOnce([{ result: true }]);
    await click('copy', tab, { frameId: 3 });
    expect(chrome.scripting.executeScript.mock.calls.map(([options]) => options.target.frameIds)).toEqual([[3], [0]]);
    chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    await click('copy', tab, { frameId: 0 });
    expect(toasts().map(([, text]) => text)).toEqual(['Link copied as Markdown', 'This page won’t let Windowful tabs use the clipboard. Try from the popup (New Tab page).']);
  });

  it('copyInPage (run in the page): hotkey.js’s copy, where hotkey.js is', async () => {
    const copy = vi.fn(async () => true);
    window.__tabazingHotkey = { copy };
    try {
      expect(await background().copyInPage('[A](https://a.example/)')).toBe(true);
      expect(copy).toHaveBeenCalledWith('[A](https://a.example/)');
    } finally { delete window.__tabazingHotkey; }
    expect(background().copyInPage('x')).toBe(false);
  });

  it('Show this site’s tabs: the switcher, with "site:" and the page’s project in its search box', async () => {
    const { tab } = seed('https://dev.azure.com/contoso/Shop/_build/results?buildId=9');
    await click('site', tab);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, query: 'site:dev.azure.com/contoso/shop', via: 'icon', hold: false });
  });

  it('Inspect network (also the toolbar button’s): the network inspector for the page, in a tab beside it; again: that one, shown', async () => {
    const { tab } = seed('https://news.example/');
    await click('network', tab);
    const url = chrome.runtime.getURL(`markup/network.html?tab=${tab.id}`);
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url, openerTabId: tab.id }));
    vi.clearAllMocks();
    await activate(tab);
    await click('toolbar-network', now(tab));
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(chrome._data.tabs.find((x) => x.url === url).active).toBe(true);
  });

  it('a click without a tab (the browser didn’t say): the tab shown; on one of Windowful tabs’ own pages: nothing; on a private tab: only what keeps nothing', async () => {
    const { tab } = seed('https://news.example/');
    await click('star', undefined);
    expect(Object.keys(await getStars())).toEqual(['https://news.example/']);
    await click('star', { ...now(tab), url: 'https://secret.example/', incognito: true });
    await click('star', { ...now(tab), url: background().SWITCHER_URL });
    expect(Object.keys(await getStars())).toEqual(['https://news.example/']);
    expect(toasts().at(-1)).toEqual([tab.id, 'Not in a private window: it would keep something of what you browse there']);
    await click('settings', { ...now(tab), url: 'https://secret.example/', incognito: true }); // (keeps nothing: the switcher, showing Settings)
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'settings' });
  });

  it('after a click every state is given again (the browser moved the checkmark it showed itself)', async () => {
    const { tab } = seed('https://news.example/');
    await store([SHOP]);
    vi.clearAllMocks();
    await click('add:shop', tab);
    const given = chrome.contextMenus.update.mock.calls.map(([id]) => id);
    expect(given).toEqual(expect.arrayContaining(['add:shop', 'star', 'switch:all', 'switch:shop', 'workspaces:all']));
  });
});

describe('on a link', () => {
  it('Add link to workspace ▸ a workspace: the page it leads to is one of its tabs (closed, under the link’s text where the browser gives it); said on this page', async () => {
    const { tab } = seed('https://news.example/');
    await store([SHOP]);
    await click('link-add:shop', tab, { linkUrl: 'https://shop.example/orders', linkText: 'Orders' });
    expect((await membersOf('shop')).map((x) => [x.url, x.title])).toEqual([['https://shop.example/cart', 'Cart'], ['https://shop.example/orders', 'Orders']]);
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    await click('link-add:shop', tab, { linkUrl: 'https://shop.example/orders#latest' });
    await click('link-add:shop', tab, { linkUrl: 'mailto:someone@example.com' });
    expect(toasts().map(([, text]) => text)).toEqual(['Added to Shop', 'Already in Shop', 'This link can’t be added to a workspace']);
  });

  it('...a workspace with no room left says so', async () => {
    const { tab } = seed('https://news.example/');
    await store([{ ...SHOP, tabs: Array.from({ length: 300 }, (_, i) => member('m' + i, 'https://shop.example/' + i)) }]);
    await click('link-add:shop', tab, { linkUrl: 'https://shop.example/orders' });
    await click('link-open:shop', tab, { linkUrl: 'https://shop.example/orders' });
    expect(toasts().map(([, text]) => text)).toEqual(['Shop has no room for more tabs', 'Shop has no room for more tabs']);
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it('Open link in workspace ▸ a workspace: one of its tabs, opened in this window when it has none open, shown, said there; open already: that tab is shown', async () => {
    const { tab, w: window } = seed('https://news.example/');
    await store([SHOP]);
    await click('link-open:shop', tab, { linkUrl: 'https://shop.example/orders', linkText: 'Orders' });
    const opened = chrome._data.tabs.find((x) => x.url === 'https://shop.example/orders');
    expect(opened).toMatchObject({ windowId: window.id, active: true });
    const orders = (await membersOf('shop')).find((x) => x.url === 'https://shop.example/orders');
    expect(bindings()[opened.id]).toEqual({ shop: orders.id });
    await activate(tab);
    vi.clearAllMocks();
    await click('link-open:shop', tab, { linkUrl: 'https://shop.example/orders' });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(chrome.tabs.update).toHaveBeenCalledWith(opened.id, { active: true });
    expect(toasts()).toEqual([[opened.id, 'Already in Shop']]);
  });

  it('...said on the tab it opened', async () => {
    const { tab } = seed('https://news.example/');
    await store([SHOP]);
    await click('link-open:shop', tab, { linkUrl: 'https://shop.example/orders' });
    const opened = chrome._data.tabs.find((x) => x.url === 'https://shop.example/orders');
    expect(toasts()).toEqual([[opened.id, 'Opened in Shop']]);
  });

  it('...you are in that workspace then, from All tabs too (the one you were in is the one before it); its tab open already: the same', async () => {
    const { tab, w: window } = seed('https://news.example/');
    await store([SHOP, DOCS]);
    await click('link-open:shop', tab, { linkUrl: 'https://shop.example/orders' });
    expect(await getWorkspaces()).toMatchObject({ current: 'shop', last: null });
    await setCurrentWorkspace('docs');
    await activate(now(tab));
    await click('link-open:shop', now(tab), { linkUrl: 'https://shop.example/orders' });
    expect(await getWorkspaces()).toMatchObject({ current: 'shop', last: 'docs' });
    expect(chrome._data.tabs.filter((x) => x.windowId === window.id && x.url === 'https://shop.example/orders')).toHaveLength(1);
  });
});

describe('on a tab of the tab strip (Firefox) that isn’t the one shown', () => {
  it('said on the page on screen (that tab’s page is out of sight); its site’s tabs shown over it', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const blog = chrome._addTab({ windowId: window.id, url: 'https://blog.example/post', title: 'Post' });
    await store([SHOP]);
    await click('star', now(blog), { checked: true, wasChecked: false });
    await click('add:shop', now(blog), { checked: true, wasChecked: false });
    chrome.tabs.remove.mockRejectedValueOnce(new Error('Tabs cannot be edited right now'));
    await click('snooze:hour', now(blog)); // (one that won’t close)
    expect(Object.keys(await getStars())).toEqual(['https://blog.example/post']);
    expect((await membersOf('shop')).map((x) => x.url)).toContain('https://blog.example/post');
    expect(toasts()).toEqual([[news.id, 'Starred'], [news.id, 'Added to Shop'], [news.id, 'Couldn’t snooze the tab.']]);
    await click('site', now(blog));
    expect(launch().context).toMatchObject({ sourceTab: news.id, query: 'site:blog.example' });
  });

  it('Switch to workspace ▸ one it is a tab of: that tab is shown, said there (not the switcher over the page shown); another: as from the page shown', async () => {
    const { tab: news, w: window } = seed('https://news.example/');
    const cart = chrome._addTab({ windowId: window.id, url: 'https://shop.example/cart' });
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    await store([SHOP, DOCS]);
    await click('switch:shop', now(cart));
    expect(now(cart).active).toBe(true);
    expect((await getWorkspaces()).current).toBe('shop');
    expect(launch()).toBeUndefined();
    await click('switch:docs', now(news));
    expect(now(start).active).toBe(true);
    expect((await getWorkspaces()).current).toBe('docs');
    expect(toasts()).toEqual([[cart.id, 'Workspace Shop'], [start.id, 'Workspace Docs']]);
  });

  it('...one it isn’t a tab of: as from the page on screen, which is the one left open as you leave (Settings: close the tabs of the one you leave)', async () => {
    const { tab: cart, w: window } = seed('https://shop.example/cart');
    const orders = chrome._addTab({ windowId: window.id, url: 'https://shop.example/orders' });
    const blog = chrome._addTab({ windowId: window.id, url: 'https://blog.example/post' });
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { workspaceLeave: 'close' } });
    await store([{ ...SHOP, tabs: [...SHOP.tabs, member('orders', 'https://shop.example/orders')] }, DOCS], 'shop');
    await click('switch:docs', now(blog));
    const left = chrome._data.tabs.map((x) => x.url);
    expect(left).toEqual(expect.arrayContaining(['https://shop.example/cart', 'https://blog.example/post', 'https://docs.example/start']));
    expect(left).not.toContain('https://shop.example/orders');
    expect(chrome._data.tabs.find((x) => x.url === 'https://docs.example/start')).toMatchObject({ windowId: window.id, active: true });
    expect(now(cart).active).toBe(false);
    expect((await getWorkspaces()).current).toBe('docs');
  });
});

describe('on the toolbar button', () => {
  it('Workspaces ▸ a workspace: switched to, as from a page', async () => {
    const { tab, w: window } = seed('https://news.example/');
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    await store([DOCS]);
    await click('workspaces:docs', tab);
    expect((await getWorkspaces()).current).toBe('docs');
    expect(now(start).active).toBe(true);
    await click('workspaces:all', now(start));
    expect((await getWorkspaces()).current).toBe(null);
  });

  it('Close duplicate tabs: the switcher, showing the copies first (as its palette does: each says whether it closes, their button closes them, with Undo); none closes at once', async () => {
    const { tab, w: window } = seed('https://a.example/page');
    chrome._addTab({ windowId: window.id, url: 'https://a.example/page#inbox/thread' });
    await click('duplicates', tab);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'duplicates', via: 'icon', direction: 0 });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect(chrome._data.tabs).toHaveLength(2);
  });

  it('Settings and What’s new: the switcher, showing them at once', async () => {
    const { tab } = seed('https://news.example/');
    await click('settings', tab);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'settings', via: 'icon', direction: 0 });
    await settle(2000); // (another click while that one still opens: it is handed over as it is ready)
    await click('whats-new', tab);
    expect(launch().context).toMatchObject({ show: 'whats-new' });
  });

  it('Save this window as a workspace: the switcher, asking its name (as its palette does); nothing is made yet', async () => {
    const { tab } = seed('https://news.example/');
    await click('save-window', tab);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'save-window', via: 'icon', direction: 0 });
    expect((await getWorkspaces()).list).toEqual([]);
  });
});

describe('Settings -> Behaviour: Show Windowful tabs in the browser’s right-click menus', () => {
  it('off: none on pages and links (made again at once); the toolbar button keeps its own; on again: back', async () => {
    seed('https://news.example/');
    await store([SHOP]);
    expect(menu('star')).toBeDefined();
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { browserMenus: false } });
    await settle();
    expect([...chrome._data.menus.keys()]).toEqual(['workspaces', 'workspaces:all', 'workspaces:shop', 'save-window', 'duplicates', 'downloads', 'downloader', 'download-manager', 'usage', 'usage:show', 'usage:focus-start', 'usage:focus-end', 'more', 'watched', 'toolbar-network', 'snippets', 'settings', 'whats-new']);
    vi.clearAllMocks();
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { browserMenus: false, animations: false } }); // (another setting: nothing made again)
    await settle();
    expect(chrome.contextMenus.removeAll).not.toHaveBeenCalled();
    await chrome.storage.local.set({ [KEY.PREFERENCES]: {} });
    await settle();
    expect(menu('star')).toBeDefined();
    expect(menu('link-add:shop')).toBeDefined();
  });

  it('off as the worker starts (after the browser has started): only the toolbar button’s', async () => {
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { browserMenus: false } });
    chrome.storage.session._data.clear();
    await restart();
    expect(menu('star')).toBeUndefined();
    expect(menu('save-window')).toBeDefined();
  });
});
