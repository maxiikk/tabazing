// background.js: the shortcuts on web pages (hotkey.js: Alt+Shift with a letter or a digit), done for the page's own tab.
import { describe, it, expect } from 'vitest';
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

  it('a workspace with no tab open opens its pages', async () => {
    const { tab } = seed('https://news.example/');
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [{ id: 'docs', name: 'Docs', color: 'blue', key: 2, sites: ['docs.example'], groups: [], pinned: false, pages: ['https://docs.example/start', 'https://docs.example/faq'] }], current: null } });
    await pageKey(tab, { action: 'workspace', key: 2 });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://docs.example/start', windowId: tab.windowId, active: true });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://docs.example/faq', windowId: tab.windowId, active: false });
    expect(background().goToWorkspace).toBeTypeOf('function');
  });
});
