// background.js: the shortcuts on web pages (hotkey.js: Alt+Shift with a letter or a digit), done for the page's own tab.
import { describe, it, expect, vi } from 'vitest';
import { MESSAGE, KEY } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, fromSwitcherPage, fromPage, send, launch } from './helpers/background.js';
import { getStars } from '../utils/store.js';
import { getWorkspaces } from '../utils/workspaces.js';

freshWorker();
const background = () => environment.background;
const pageKey = async (tab, message) => { const sent = send({ type: MESSAGE.PAGE_KEY, ...message }, fromPage(tab)); await flush(20); return sent; };
const toasts = () => chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === MESSAGE.PAGE_TOAST).map(([tabId, message, options]) => [tabId, message.text, options]);

describe('shortcuts on web pages', () => {
  it('only from a page, about its own tab', async () => {
    const { tab } = seed();
    expect(send({ type: MESSAGE.PAGE_KEY, action: 'pin' }, fromSwitcherPage()).result).toBeUndefined();
    expect(send({ type: MESSAGE.PAGE_KEY, action: 7 }, fromPage(tab)).result).toBeUndefined();
  });

  it('C: answers the page’s link as Markdown (brackets in the title escaped); the page says it copied it, and the note follows', async () => {
    const { tab } = seed('https://dev.azure.com/contoso/Shop/_git/web/pullrequest/42');
    chrome._data.tabs.find((x) => x.id === tab.id).title = 'PR 42 [draft]';
    const sent = await pageKey({ ...tab, title: 'PR 42 [draft]' }, { action: 'copy' });
    expect(sent.respond).toHaveBeenCalledWith({ copy: '[PR 42 \\[draft\\]](https://dev.azure.com/contoso/Shop/_git/web/pullrequest/42)' });
    await pageKey(tab, { action: 'copied', ok: true });
    expect(toasts().at(-1)).toEqual([tab.id, 'Link copied as Markdown', { frameId: 0 }]);
  });

  it('S stars the page and S again takes the star off; P pins, M mutes, D duplicates', async () => {
    const { tab } = seed('https://a.example/page');
    await pageKey({ ...tab, title: 'Page' }, { action: 'star' });
    expect(Object.keys(await getStars())).toEqual(['https://a.example/page']);
    await pageKey(tab, { action: 'star' });
    expect(await getStars()).toEqual({});
    await pageKey(tab, { action: 'pin' });
    expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id, { pinned: true });
    await pageKey(tab, { action: 'mute' });
    expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id, { muted: true });
    await pageKey(tab, { action: 'duplicate' });
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://a.example/page', index: tab.index + 1, openerTabId: tab.id }));
    expect(toasts().map(([, text]) => text)).toEqual(['Starred', 'Star taken off', 'Pinned', 'Muted']);
  });

  it('Z goes back to the tab used before; with none, says so', async () => {
    const { tab, w: window } = seed();
    const before = chrome._addTab({ windowId: window.id, url: 'https://before.example/', active: false });
    await chrome.storage.session.set({ [KEY.MRU]: [tab.id, before.id] });
    await pageKey(tab, { action: 'last' });
    expect(chrome.tabs.update).toHaveBeenCalledWith(before.id, { active: true });
    await chrome.storage.session.set({ [KEY.MRU]: [tab.id] });
    await pageKey(tab, { action: 'last' });
    expect(toasts().at(-1)[1]).toBe('No other tab to go back to');
  });

  it('J opens the switcher with the jump letters on its cards, staying open', async () => {
    const { tab } = seed('https://a.example/page');
    await pageKey(tab, { action: 'jump' });
    await flush(20);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, direction: 0, hold: false, show: 'jump' });
    expect(launch().context.query).toBeUndefined();
  });

  it('J with a switcher open already (its own window): it is told to show them', async () => {
    const { tab } = seed('https://a.example/page');
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.CYCLE ? { ok: true } : undefined));
    await pageKey(tab, { action: 'jump' });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.CYCLE, direction: 0, hold: false, show: 'jump' });
    expect(launch()).toBeUndefined();
  });

  it('F opens the switcher with "site:" and the page’s project in its search box', async () => {
    const { tab } = seed('https://dev.azure.com/contoso/Shop/_build/results?buildId=9');
    await pageKey(tab, { action: 'site' });
    await flush(20);
    expect(launch().context.query).toBe('site:dev.azure.com/contoso/shop');
  });

  it('1-9: the workspace with that key, its tab used last shown; 0: all tabs; a key no one has says so', async () => {
    const { tab, w: window } = seed('https://news.example/');
    const build = chrome._addTab({ windowId: window.id, url: 'https://dev.azure.com/contoso/Shop/_build', active: false });
    const pr = chrome._addTab({ windowId: window.id, url: 'https://dev.azure.com/contoso/Shop/_git/web/pullrequest/1', active: false });
    await chrome.storage.session.set({ [KEY.MRU]: [tab.id, pr.id, build.id] });
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [{ id: 'shop', name: 'Shop', color: 'green', key: 1, sites: ['dev.azure.com/contoso/shop'], groups: [], pinned: false, pages: [] }], current: null } });
    await pageKey(tab, { action: 'workspace', key: 1 });
    expect((await getWorkspaces()).current).toBe('shop');
    expect(chrome.tabs.update).toHaveBeenCalledWith(pr.id, { active: true });
    expect(toasts().at(-1)).toEqual([pr.id, 'Workspace Shop', { frameId: 0 }]);
    await pageKey(tab, { action: 'workspace', key: 0 });
    expect((await getWorkspaces()).current).toBe(null);
    await pageKey(tab, { action: 'workspace', key: 5 });
    expect(toasts().at(-1)[1]).toContain('Alt+Shift+5');
  });

  it('a workspace none of whose tabs is open: they open in this window (one kept before 6.25: its pages), and the page shown says so', async () => {
    const { tab } = seed('https://news.example/');
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [{ id: 'docs', name: 'Docs', color: 'blue', key: 2, sites: ['docs.example'], groups: [], pinned: false, pages: ['https://docs.example/start', 'https://docs.example/faq'] }], current: null } });
    await pageKey(tab, { action: 'workspace', key: 2 });
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://docs.example/start', windowId: tab.windowId, active: true }));
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://docs.example/faq', windowId: tab.windowId, active: false }));
    const shown = chrome._data.tabs.find((x) => x.url === 'https://docs.example/start');
    expect(toasts().at(-1)).toEqual([shown.id, 'Workspace Docs: 2 tabs opened', { frameId: 0 }]);
    expect((await getWorkspaces()).current).toBe('docs');
  });

  it('the note waits for a page that has only just opened to listen (a few tries, a moment apart)', async () => {
    const { tab } = seed('https://news.example/');
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [{ id: 'docs', name: 'Docs', key: 2, tabs: [{ url: 'https://docs.example/start' }] }], current: null } });
    chrome.tabs.sendMessage.mockRejectedValueOnce(new Error('Could not establish connection. Receiving end does not exist.'));
    await pageKey(tab, { action: 'workspace', key: 2 });
    expect(toasts()).toHaveLength(1);
    vi.advanceTimersByTime(background().TOAST_RETRY_MILLISECONDS);
    await flush(20);
    expect(toasts().map(([, text]) => text)).toEqual(['Workspace Docs: 1 tab opened', 'Workspace Docs: 1 tab opened']);
    chrome.tabs.sendMessage.mockRejectedValue(new Error('Receiving end does not exist'));
    const givingUp = background().pageToastSoon(tab.id, 'x');
    for (let i = 0; i < background().TOAST_TRIES + 2; i++) { await flush(5); vi.advanceTimersByTime(background().TOAST_RETRY_MILLISECONDS); }
    await givingUp;
    expect(toasts().filter(([, text]) => text === 'x')).toHaveLength(background().TOAST_TRIES); // (then it gives up)
    chrome.tabs.sendMessage.mockReset();
    chrome.tabs.sendMessage.mockRejectedValueOnce(new Error('No tab with id'));
    await background().pageToastSoon(tab.id, 'y');
    expect(toasts().filter(([, text]) => text === 'y')).toHaveLength(1); // (not a page still starting: not asked again)
  });

  it.each([['from one of its tabs', 2], ['one with no tab at all', 3]])('%s: the switcher shows its tabs (or that it has none)', async (unused, key) => {
    const { tab } = seed('https://docs.example/start');
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [{ id: 'docs', name: 'Docs', key: 2, tabs: [{ url: 'https://docs.example/start' }] }, { id: 'empty', name: 'Empty', key: 3 }], current: null } });
    await pageKey(tab, { action: 'workspace', key });
    await flush(20);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, direction: 0 });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it('A adds the page to the workspace in use; it says when it is in it already, when none is in use, when it can’t be added or there is no room', async () => {
    const { tab } = seed('https://docs.example/guide');
    const list = [{ id: 'docs', name: 'Docs', key: 2, tabs: [{ url: 'https://docs.example/start' }] }];
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current: null } });
    await pageKey({ ...tab, title: 'Guide' }, { action: 'workspace-add' });
    expect(toasts().at(-1)[1]).toBe('No workspace is in use: switch to one first, with Alt+Shift and its digit');
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current: 'docs' } });
    await pageKey({ ...tab, title: 'Guide' }, { action: 'workspace-add' });
    expect(toasts().at(-1)).toEqual([tab.id, 'Added to Docs', { frameId: 0 }]);
    const { list: [docs] } = await getWorkspaces();
    expect(docs.tabs.map((x) => x.url)).toEqual(['https://docs.example/start', 'https://docs.example/guide']);
    expect(chrome.storage.session._data.get(KEY.WORKSPACE_TABS)).toEqual({ [tab.id]: { docs: docs.tabs[1].id } });
    await pageKey(tab, { action: 'workspace-add' });
    expect(toasts().at(-1)[1]).toBe('Already in Docs');
    await pageKey({ ...tab, url: 'https://docs.example/' + 'x'.repeat(2100) }, { action: 'workspace-add' });
    expect(toasts().at(-1)[1]).toBe('This page can’t be added to a workspace');
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [{ ...list[0], tabs: Array.from({ length: 300 }, (unused, i) => ({ url: 'https://full.example/' + i })) }], current: 'docs' } });
    await pageKey({ ...tab, url: 'https://docs.example/other' }, { action: 'workspace-add' });
    expect(toasts().at(-1)[1]).toBe('Docs has no room for more tabs');
  });

  it('A on a page in a popup or an app’s window: one of the workspace’s tabs too, closed (only a normal window’s tabs are its open ones)', async () => {
    seed('https://news.example/');
    const popup = chrome._addWindow({ type: 'popup' });
    const signIn = chrome._addTab({ windowId: popup.id, url: 'https://login.example/start', title: 'Sign in', active: true });
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [{ id: 'docs', name: 'Docs', key: 2, tabs: [{ url: 'https://docs.example/start' }] }], current: 'docs' } });
    await pageKey(signIn, { action: 'workspace-add' });
    expect(toasts().at(-1)).toEqual([signIn.id, 'Added to Docs', { frameId: 0 }]);
    expect((await getWorkspaces()).list[0].tabs.map((x) => [x.url, x.title])).toEqual([['https://docs.example/start', ''], ['https://login.example/start', 'Sign in']]);
    expect(chrome.storage.session._data.get(KEY.WORKSPACE_TABS) || {}).toEqual({});
  });

  it('` goes back to the workspace in use before; from one that had none before: all tabs; with none at all, it says so', async () => {
    const { tab, w: window } = seed('https://news.example/');
    const start = chrome._addTab({ windowId: window.id, url: 'https://docs.example/start' });
    const list = [{ id: 'docs', name: 'Docs', key: 2, tabs: [{ url: 'https://docs.example/start' }] }, { id: 'shop', name: 'Shop', key: 1, tabs: [{ url: 'https://news.example/' }] }];
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current: 'shop', last: 'docs' } });
    await pageKey(tab, { action: 'workspace-previous' });
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: 'shop' });
    expect(chrome.tabs.update).toHaveBeenCalledWith(start.id, { active: true });
    expect(toasts().at(-1)).toEqual([start.id, 'Workspace Docs', { frameId: 0 }]);
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current: 'docs', last: null } });
    await pageKey(tab, { action: 'workspace-previous' });
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'docs' });
    expect(toasts().at(-1)[1]).toBe('All tabs');
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current: null, last: null } });
    await pageKey(tab, { action: 'workspace-previous' });
    expect(toasts().at(-1)[1]).toBe('No workspace to go back to');
    expect(background().goToPreviousWorkspace).toBeTypeOf('function');
  });

  it('] and [ go to the next and the previous workspace in their order, round from the last to the first; from All tabs, the first or the last', async () => {
    const { tab, w: window } = seed('https://news.example/');
    const names = ['alpha', 'beta', 'gamma'];
    const tabs = names.map((id) => chrome._addTab({ windowId: window.id, url: `https://${id}.example/` }));
    const list = names.map((id, i) => ({ id, name: id[0].toUpperCase() + id.slice(1), key: i ? 0 : 1, tabs: [{ url: `https://${id}.example/` }] }));
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current: null } });
    const go = async (action) => { await pageKey(tab, { action }); await flush(20); return (await getWorkspaces()).current; };
    const order = [];
    for (const action of ['workspace-next-in-order', 'workspace-next-in-order', 'workspace-next-in-order', 'workspace-next-in-order', 'workspace-previous-in-order', 'workspace-previous-in-order']) order.push(await go(action));
    expect(order).toEqual(['alpha', 'beta', 'gamma', 'alpha', 'gamma', 'beta']);
    expect(toasts().at(-1)).toEqual([tabs[1].id, 'Workspace Beta', { frameId: 0 }]); // (its tab shown)
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current: null } });
    expect(await go('workspace-previous-in-order')).toBe('gamma');
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [], current: null } });
    chrome.tabs.sendMessage.mockClear();
    await go('workspace-next-in-order'); // (none: nothing to do)
    expect(toasts()).toEqual([]);
    expect(background().goToWorkspaceInOrder).toBeTypeOf('function');
  });
});

describe('the page tools’ shortcuts (Ctrl+Alt with a letter)', () => {
  const started = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.func === background().startPageTools).map(([options]) => options.args[0].tool);

  it('a dialog of the switcher’s opens on the page’s tab; a tool that runs in the page starts there; an unknown one does nothing', async () => {
    const { tab } = seed('https://shop.test/');
    await pageKey(tab, { action: 'tool', tool: 'url-parameters' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'url-parameters' });
    await vi.advanceTimersByTimeAsync(2000);
    await pageKey(tab, { action: 'tool', tool: 'colors' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'color' });
    await pageKey(tab, { action: 'tool', tool: 'outline' });
    expect(started()).toEqual(['outline']);
    chrome.scripting.executeScript.mockClear();
    const sent = await pageKey(tab, { action: 'tool', tool: 'format-disk' });
    expect(sent.respond).toHaveBeenCalledWith({});
    expect(started()).toEqual([]);
  });

  it('Responsive views on a file: said on the page', async () => {
    const { tab } = seed('file:///C:/site/index.html');
    await pageKey(tab, { action: 'tool', tool: 'responsive' });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(toasts().at(-1)).toEqual([tab.id, 'This tool works on web pages (http or https) only', { frameId: 0 }]);
  });
});
