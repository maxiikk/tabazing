// background.js, Request rules and throttling: the rules registered with the browser when they change and when the browser
// starts again (the tabs' ones forgotten then: their tabs have new ids), a closed tab's rules and throttling forgotten, the
// debugger detached (Chrome's bar closed) forgetting the tab, requests the rules acted on counted, and what each page may ask.
import { describe, it, expect, vi } from 'vitest';
import { KEY, MESSAGE, REQUEST_RULES_PAGE } from '../utils/constants.js';
import { getRequestRules, saveRequestRule, DYNAMIC_ID_BASE, SESSION_ID_BASE } from '../utils/request-rules.js';
import { flush, freshWorker, seed, send, fromPage, fromSwitcherPage } from './helpers/background.js';

freshWorker();
const settle = async () => { await vi.advanceTimersByTimeAsync(50); await flush(30); };
const managerSender = () => ({ id: chrome.runtime.id, url: chrome.runtime.getURL(REQUEST_RULES_PAGE) });
const networkSender = () => ({ id: chrome.runtime.id, url: chrome.runtime.getURL('markup/network.html') });
async function ask(message, sender) {
  const { result, respond } = send({ type: MESSAGE.REQUEST_RULES, ...message }, sender);
  expect(result).toBe(true);
  for (let i = 0; i < 40 && !respond.mock.calls.length; i++) { await vi.advanceTimersByTimeAsync(10); await flush(); }
  return respond.mock.calls[0][0];
}

describe('the rules registered with the browser', () => {
  it('as they change: added, changed, taken off', async () => {
    const { tab } = seed('https://shop.example/');
    const rule = await saveRequestRule({ filter: '||analytics.example^' });
    await saveRequestRule({ filter: 'ads', tabId: tab.id });
    await settle();
    expect([...chrome._data.dynamicRules.values()]).toEqual([{ id: DYNAMIC_ID_BASE + 1, priority: 1, action: { type: 'block' }, condition: { urlFilter: '||analytics.example^' } }]);
    expect(chrome._data.sessionRules.get(SESSION_ID_BASE + 1).condition).toEqual({ urlFilter: 'ads', tabIds: [tab.id] });
    await saveRequestRule({ ...rule, enabled: false });
    await settle();
    expect(chrome._data.dynamicRules.size).toBe(0);
  });
  it('when the browser starts again: the tabs’ rules forgotten, the others registered again', async () => {
    const { tab } = seed('https://shop.example/');
    await saveRequestRule({ filter: 'everywhere' });
    await saveRequestRule({ filter: 'in the tab', tabId: tab.id });
    await settle();
    chrome._data.dynamicRules.clear();
    chrome._data.sessionRules.clear();
    chrome.runtime.onStartup._emit();
    await settle();
    expect((await getRequestRules()).rules.map((rule) => rule.filter)).toEqual(['everywhere']);
    expect([...chrome._data.dynamicRules.values()].map((rule) => rule.condition.urlFilter)).toEqual(['everywhere']);
    expect(chrome._data.sessionRules.size).toBe(0);
  });
  it('a closed tab: its rules and its throttling forgotten', async () => {
    const { tab } = seed('https://shop.example/');
    const other = chrome._addTab({ url: 'https://other.example/', windowId: tab.windowId });
    await saveRequestRule({ filter: 'mine', tabId: tab.id });
    await saveRequestRule({ filter: 'theirs', tabId: other.id });
    expect((await ask({ action: 'throttle', tabId: tab.id, settings: { preset: 'offline' } }, managerSender())).ok).toBe(true);
    await settle();
    chrome._data.tabs = chrome._data.tabs.filter((item) => item.id !== tab.id);
    chrome.tabs.onRemoved._emit(tab.id, { windowId: tab.windowId, isWindowClosing: false });
    await settle();
    expect((await getRequestRules()).rules.map((rule) => rule.filter)).toEqual(['theirs']);
    expect(chrome.storage.session._data.get(KEY.THROTTLING)).toEqual({});
  });
  it('requests the rules acted on are counted (a block’s error)', async () => {
    const rule = await saveRequestRule({ filter: 'ads' });
    await settle();
    chrome.webRequest.onErrorOccurred._emit({ url: 'https://ads.example/a.js', type: 'script', method: 'GET', tabId: 1, error: 'net::ERR_BLOCKED_BY_CLIENT' });
    await settle();
    expect((await ask({ action: 'status' }, managerSender())).hits).toEqual({ [rule.id]: { count: 1, last: expect.any(Number) } });
  });
});

describe('throttling', () => {
  it('a tab throttled from the switcher, shown to it, and the bar’s Cancel forgetting it', async () => {
    const { tab } = seed('https://shop.example/');
    expect(await ask({ action: 'throttle', tabId: tab.id, settings: { preset: 'fast-3g' } }, fromSwitcherPage())).toMatchObject({ ok: true });
    expect(await ask({ action: 'throttled' }, fromSwitcherPage())).toEqual({ throttled: { [tab.id]: expect.objectContaining({ preset: 'fast-3g' }) }, available: true, permission: true });
    chrome._data.debuggee.delete(tab.id);
    chrome.debugger.onDetach._emit({ tabId: tab.id }, 'canceled_by_user');
    await settle();
    expect((await ask({ action: 'throttled' }, networkSender())).throttled).toEqual({});
  });
  it('turned off from the network inspector: detached', async () => {
    const { tab } = seed('https://shop.example/');
    await ask({ action: 'throttle', tabId: tab.id }, networkSender());
    expect(await ask({ action: 'unthrottle', tabId: tab.id }, networkSender())).toEqual({ ok: true });
    expect(chrome._data.debuggee.has(tab.id)).toBe(false);
  });
  it('without the permission: said so; the permission taken away: no tab is throttled any more', async () => {
    const { tab } = seed('https://shop.example/');
    await ask({ action: 'throttle', tabId: tab.id }, managerSender());
    chrome.permissions.onRemoved._emit({ permissions: ['debugger'] });
    await settle();
    expect(chrome.storage.session._data.has(KEY.THROTTLING)).toBe(false);
    chrome.permissions.contains.mockResolvedValue(false);
    expect(await ask({ action: 'throttle', tabId: tab.id }, managerSender())).toEqual({ ok: false, reason: 'permission' });
    expect((await ask({ action: 'status' }, managerSender())).permission).toBe(false);
  });
});

describe('what each page may ask', () => {
  it('the page opened for a web page’s tab, with an address to block', async () => {
    const { tab } = seed('https://shop.example/');
    expect(await ask({ action: 'manager', tabId: tab.id, block: 'https://cdn.example/broken.js' }, networkSender())).toEqual({ ok: true });
    const opened = chrome._data.tabs.find((item) => (item.url || '').startsWith(chrome.runtime.getURL(REQUEST_RULES_PAGE)));
    expect(new URL(opened.url).searchParams.get('tab')).toBe(String(tab.id));
    expect(new URL(opened.url).searchParams.get('block')).toBe('https://cdn.example/broken.js');
  });
  it('a rule checked: its problems, or none', async () => {
    expect(await ask({ action: 'validate', rule: { filter: '' } }, managerSender())).toEqual({ problems: [{ field: 'filter', problem: 'empty' }], message: '' });
    expect(await ask({ action: 'validate', rule: { action: 'redirect', filter: 'old.js', redirect: 'https://y.example/new.js' } }, managerSender())).toEqual({ problems: [], message: '' });
  });
  it('the counts, the browser’s refusals and syncing only from the page; nothing from a web page', async () => {
    const { tab } = seed('https://shop.example/');
    for (const action of ['status', 'sync', 'validate', 'clear-hits']) {
      const { respond } = send({ type: MESSAGE.REQUEST_RULES, action }, fromSwitcherPage());
      await settle();
      expect(respond).toHaveBeenCalledWith(null);
    }
    const { respond } = send({ type: MESSAGE.REQUEST_RULES, action: 'throttle', tabId: tab.id }, fromPage(tab));
    await settle();
    expect(respond).toHaveBeenCalledWith(null);
    expect(chrome.debugger.attach).not.toHaveBeenCalled();
    expect(await ask({ action: 'sync' }, managerSender())).toEqual({ ok: true, errors: {} });
  });
});
