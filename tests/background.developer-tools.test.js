// background.js + utils/responsive-tabs.js + utils/live-reload-tabs.js: the page tools for who builds pages, their background
// half: Responsive views (its page opened beside the tab, and its frames let load while it is open), Live reload (run in the
// page, again each time it loads on the same site, until stopped), Switch environment and the layout debugger.
import { describe, it, expect, vi } from 'vitest';
import { MESSAGE, KEY, RESPONSIVE_PAGE, RESPONSIVE_PORT } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, fromSwitcherPage, fromPage, send, launch } from './helpers/background.js';

freshWorker();

const background = () => environment.background;
const toasts = () => chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === MESSAGE.PAGE_TOAST).map(([, message]) => message.text);
const started = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.func === background().startPageTools).map(([options]) => options.args[0]);
const liveReloadRuns = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.files && options.files.includes('live-reload.js')).map(([options]) => options.target.tabId);
const liveReloadStarts = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.func && options.func.name === 'startInPage').map(([options]) => ({ tabId: options.target.tabId, ...options.args[0] }));
const reloads = () => chrome.storage.session._data.get(KEY.LIVE_RELOADS) || {};
const rules = () => [...chrome._data.sessionRules.values()];
async function click(menuItemId, tab) {
  chrome.contextMenus.onClicked._emit({ menuItemId }, structuredClone(tab));
  await vi.advanceTimersByTimeAsync(1000);
  await flush(20);
}
async function ask(message, sender) {
  const { result, respond } = send({ type: MESSAGE.LIVE_RELOAD, ...message }, sender);
  expect(result).toBe(true);
  for (let i = 0; i < 30 && !respond.mock.calls.length; i++) await flush();
  return respond.mock.calls[0][0];
}
// The Responsive views page's port, as runtime.onConnect hands it over.
function responsivePort(sender) {
  const listeners = [];
  const port = {
    name: RESPONSIVE_PORT, sender, postMessage: vi.fn(), disconnect: vi.fn(),
    onMessage: { addListener() {} },
    onDisconnect: { addListener: (listener) => listeners.push(listener) },
    gone: async () => { listeners.forEach((listener) => listener()); await flush(10); },
  };
  chrome.runtime.onConnect._emit(port);
  return port;
}

describe('the right-click menu’s tools for developers', () => {
  it('Responsive views: its page, right after the tab, on the page’s address', async () => {
    const { tab } = seed('https://site.test/shop?id=7');
    await click('page-tools:responsive', tab);
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({
      url: chrome.runtime.getURL(RESPONSIVE_PAGE) + '?url=' + encodeURIComponent('https://site.test/shop?id=7'), index: tab.index + 1, windowId: tab.windowId, openerTabId: tab.id, active: true,
    }));
  });

  it('...not on a file: said on the page', async () => {
    const { tab } = seed('file:///C:/site/index.html');
    await click('page-tools:responsive', tab);
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(toasts()).toEqual(['This tool works on web pages (http or https) only']);
  });

  it('Live reload: the switcher’s dialog; the layout debugger: in the page', async () => {
    const { tab } = seed('https://site.test/');
    await click('page-tools:live-reload', tab);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'live-reload' });
    await vi.advanceTimersByTimeAsync(2000);
    await click('page-tools:layout', tab);
    expect(started().at(-1)).toMatchObject({ tool: 'layout', texts: expect.objectContaining({ layoutGrid: 'Grid' }) });
  });
});

describe('Switch environment', () => {
  const environmentRuns = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.func && options.func.name === 'runEnvironmentSwitcher').map(([options]) => options.args[0]);
  const injected = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.files).map(([options]) => options.files);
  const cycles = () => chrome.runtime.sendMessage.mock.calls.map(([message]) => message).filter((message) => message.type === MESSAGE.CYCLE);
  const SETS = [{ id: 'set1', name: 'Shop', bases: [{ id: 'local', url: 'http://localhost:3000', label: '' }, { id: 'live', url: 'https://shop.test', label: 'Live' }] }];

  it('the switcher open: its dialog shows there; no overlay opened, nothing put in the page', async () => {
    const { tab } = seed('https://shop.test/cart?id=7#top');
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message.type === MESSAGE.CYCLE && message.show === 'environments' ? { ok: true } : undefined));
    await click('page-tools:environments', tab);
    expect(cycles()).toEqual([expect.objectContaining({ show: 'environments', direction: 0 })]);
    expect(launch()).toBeUndefined();
    expect(environmentRuns()).toEqual([]);
  });

  it('the switcher not open: in the page (environment-switcher.js), with the set’s addresses at the same path, query and hash; no overlay', async () => {
    const { tab } = seed('https://shop.test/cart?id=7#top');
    await chrome.storage.local.set({ [KEY.ENVIRONMENTS]: SETS });
    chrome.scripting.executeScript.mockImplementation(async (options) => [{ result: options.func ? injected().length > 0 : undefined }]);
    await click('page-tools:environments', tab);
    expect(injected()).toEqual([['utils/arrow-keys.js', 'utils/draggable.js', 'utils/page-tool-ui.js', 'environment-switcher.js']]);
    expect(environmentRuns().at(-1)).toMatchObject({
      items: [
        { label: 'Local', url: 'http://localhost:3000/cart?id=7#top', here: false },
        { label: 'Live', url: 'https://shop.test/cart?id=7#top', here: true },
      ],
      texts: expect.objectContaining({ manage: 'Manage environments…' }),
    });
    expect(launch()).toBeUndefined();
  });

  it('a page no script may run in: the switcher opens on its dialog', async () => {
    const { tab } = seed('https://shop.test/');
    chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    await click('page-tools:environments', tab);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'environments' });
  });

  it('the page’s environment-open is checked against the set; Manage opens the switcher’s dialog', async () => {
    const { tab } = seed('https://shop.test/cart?id=7#top');
    await chrome.storage.local.set({ [KEY.ENVIRONMENTS]: SETS });
    const ask = async (message) => {
      const { respond } = send({ type: MESSAGE.PAGE_TOOLS, ...message }, fromPage(tab));
      for (let i = 0; i < 30 && !respond.mock.calls.length; i++) await flush();
      return respond.mock.calls[0][0];
    };
    expect(await ask({ action: 'environment-open', url: 'https://evil.test/cart?id=7#top', newTab: false })).toEqual({ ok: false });
    expect(await ask({ action: 'environment-open', url: 'http://localhost:3000/cart?id=7#top', newTab: false })).toEqual({ ok: true });
    expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id, { url: 'http://localhost:3000/cart?id=7#top' });
    expect(await ask({ action: 'environments-manage' })).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'environments' });
  });
});

describe('the Responsive views page’s frames', () => {
  const sender = (tab, frameId = 0, url = chrome.runtime.getURL(RESPONSIVE_PAGE) + '?url=x') => ({ id: chrome.runtime.id, url, tab: structuredClone(tab), frameId });

  it('may load (the rules that let pages be framed, in its tab only) while its port is connected; they go with it', async () => {
    const { tab } = seed(chrome.runtime.getURL(RESPONSIVE_PAGE));
    const port = responsivePort(sender(tab));
    await flush(20);
    expect(port.postMessage).toHaveBeenCalledWith({ ok: true });
    expect(rules().length).toBeGreaterThan(0);
    for (const rule of rules()) expect(rule.condition).toMatchObject({ tabIds: [tab.id], initiatorDomains: [chrome.runtime.id], resourceTypes: ['sub_frame'] });
    expect(chrome.storage.session._data.get(KEY.RESPONSIVE_VIEWS)[tab.id]).toEqual(rules().map((rule) => rule.id));
    await port.gone();
    expect(rules()).toEqual([]);
    expect(chrome.storage.session._data.get(KEY.RESPONSIVE_VIEWS)).toBeUndefined();
  });

  it('...from that page’s top frame only', async () => {
    const { tab } = seed('https://site.test/');
    for (const port of [responsivePort(sender(tab, 3)), responsivePort(sender(tab, 0, 'https://site.test/'))]) expect(port.disconnect).toHaveBeenCalled();
    await flush(10);
    expect(rules()).toEqual([]);
  });

  it('closing its tab takes its rules away', async () => {
    const { tab } = seed(chrome.runtime.getURL(RESPONSIVE_PAGE));
    responsivePort(sender(tab));
    await flush(20);
    chrome.tabs.onRemoved._emit(tab.id, { windowId: tab.windowId, isWindowClosing: false });
    await flush(20);
    expect(rules()).toEqual([]);
  });
});

describe('live reload', () => {
  it('started from the switcher: live-reload.js in the page’s top frame, started with its texts; the tab kept as reloading', async () => {
    const { tab } = seed('http://localhost:3000/cart');
    expect(await ask({ action: 'start', tabId: tab.id, mode: 'interval', seconds: 10 }, fromSwitcherPage())).toEqual({ ok: true });
    expect(liveReloadRuns()).toEqual([tab.id]);
    expect(liveReloadStarts()).toEqual([expect.objectContaining({ tabId: tab.id, mode: 'interval', seconds: 10, dir: 'ltr', texts: expect.objectContaining({ every: 'Reloading in $SECONDS$ s', stop: 'Stop' }) })]);
    expect(reloads()[tab.id]).toEqual({ mode: 'interval', seconds: 10, scope: 'http://localhost:3000', since: Date.now() });
    expect(await ask({ action: 'list' }, fromSwitcherPage())).toEqual({ reloads: reloads() });
  });

  it('...what isn’t one of its choices is the usual: files, 5 seconds; a file is reloaded on a timer', async () => {
    const { tab } = seed('https://site.test/');
    await ask({ action: 'start', tabId: tab.id, mode: 'sometimes', seconds: 1 }, fromSwitcherPage());
    expect(reloads()[tab.id]).toMatchObject({ mode: 'files', seconds: 5 });
    const file = seed('file:///C:/site/index.html').tab;
    await ask({ action: 'start', tabId: file.id, mode: 'files', seconds: 30 }, fromSwitcherPage());
    expect(reloads()[file.id]).toMatchObject({ mode: 'interval', seconds: 30, scope: 'file:///C:/site/index.html' });
  });

  it('...not on a page it can’t run in, nor from anyone but the switcher', async () => {
    const { tab } = seed('https://site.test/');
    chrome.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access contents of the page'));
    expect(await ask({ action: 'start', tabId: tab.id }, fromSwitcherPage())).toEqual({ ok: false });
    const browserPage = seed('chrome://settings/').tab;
    expect(await ask({ action: 'start', tabId: browserPage.id }, fromSwitcherPage())).toEqual({ ok: false });
    expect(await ask({ action: 'start', tabId: tab.id }, fromPage(tab))).toEqual({});
    expect(reloads()).toEqual({});
  });

  it('the page loaded again on the same site: it runs there again; on another site it is over', async () => {
    const { tab } = seed('https://site.test/a');
    await ask({ action: 'start', tabId: tab.id, mode: 'files' }, fromSwitcherPage());
    chrome.tabs.onUpdated._emit(tab.id, { status: 'complete' }, { ...tab, url: 'https://site.test/b' });
    await flush(20);
    expect(liveReloadRuns()).toEqual([tab.id, tab.id]);
    chrome.tabs.onUpdated._emit(tab.id, { url: 'https://other.test/' }, { ...tab, url: 'https://other.test/' });
    await flush(20);
    expect(reloads()).toEqual({});
    chrome.tabs.onUpdated._emit(tab.id, { status: 'complete' }, { ...tab, url: 'https://other.test/' });
    await flush(20);
    expect(liveReloadRuns()).toEqual([tab.id, tab.id]);
  });

  it('stopped: by the switcher (some tabs or all), by its own pill (its tab only), or its tab closed', async () => {
    const tabs = ['https://a.test/', 'https://b.test/', 'https://c.test/', 'https://d.test/'].map((url) => seed(url).tab);
    for (const tab of tabs) await ask({ action: 'start', tabId: tab.id }, fromSwitcherPage());
    expect(await ask({ action: 'stop', tabIds: [tabs[0].id] }, fromSwitcherPage())).toEqual({ ok: true, count: 1 });
    expect(await ask({ action: 'stop' }, fromPage(tabs[1]))).toEqual({ ok: true, count: 1 });
    chrome.tabs.onRemoved._emit(tabs[2].id, { windowId: tabs[2].windowId, isWindowClosing: false });
    await flush(20);
    expect(Object.keys(reloads())).toEqual([String(tabs[3].id)]);
    expect(await ask({ action: 'stop' }, fromSwitcherPage())).toEqual({ ok: true, count: 1 });
    expect(reloads()).toEqual({});
    expect(chrome.storage.session._data.has(KEY.LIVE_RELOADS)).toBe(false);
  });
});

describe('Site data, Page errors and Broken links: asked by the switcher only', () => {
  async function reply(message, sender) {
    const { result, respond } = send(message, sender);
    if (result !== true) return undefined;
    for (let i = 0; i < 30 && !respond.mock.calls.length; i++) await flush();
    return respond.mock.calls[0][0];
  }

  it('a page asking gets no answer; the switcher gets the tab’s cookies, its errors, its links', async () => {
    const { tab } = seed('https://shop.test/');
    chrome._data.cookies.push({ name: 'cart', value: '3', domain: 'shop.test', hostOnly: true, path: '/', secure: true, httpOnly: false, session: true, storeId: '0' });
    chrome.scripting.executeScript.mockImplementation(async () => [{ result: null }]); // (the page's own storage unreadable)
    for (const type of [MESSAGE.SITE_DATA, MESSAGE.LINK_CHECK]) expect(send({ type, action: 'read', tabId: tab.id }, fromPage(tab)).result).toBeUndefined();
    expect(send({ type: MESSAGE.PAGE_ERRORS, action: 'list' }, fromPage(tab)).result).toBeUndefined();
    expect(send({ type: MESSAGE.SITE_DATA, action: 7 }, fromSwitcherPage()).result).toBeUndefined();
    expect(await reply({ type: MESSAGE.SITE_DATA, action: 'read', tabId: tab.id }, fromSwitcherPage())).toMatchObject({ ok: true, readable: false, cookies: [expect.objectContaining({ name: 'cart', value: '3' })] });
    expect(await reply({ type: MESSAGE.PAGE_ERRORS, action: 'list' }, fromSwitcherPage())).toEqual({ ok: true, on: false, tabs: {} });
    expect(await reply({ type: MESSAGE.LINK_CHECK, action: 'collect', tabId: tab.id }, fromSwitcherPage())).toEqual({ ok: false });
  });

  it('Page errors: a report from a page’s top frame is kept while they are collected; one from a frame in it, or while off, is not', async () => {
    const { tab } = seed('https://shop.test/');
    const report = JSON.stringify([{ kind: 'error', message: 'x is not defined', source: 'https://shop.test/app.js', line: 3, column: 9 }]);
    send({ type: MESSAGE.PAGE_ERRORS, action: 'report', report }, fromPage(tab));
    await flush(20);
    expect(await reply({ type: MESSAGE.PAGE_ERRORS, action: 'on', on: true }, fromSwitcherPage())).toEqual({ ok: true, on: true });
    send({ type: MESSAGE.PAGE_ERRORS, action: 'report', report }, { ...fromPage(tab), frameId: 2 });
    send({ type: MESSAGE.PAGE_ERRORS, action: 'report', report }, fromPage(tab));
    await flush(20);
    const { tabs } = await reply({ type: MESSAGE.PAGE_ERRORS, action: 'list' }, fromSwitcherPage());
    expect(tabs[tab.id].items).toEqual([expect.objectContaining({ kind: 'error', message: 'x is not defined', count: 1 })]);
  });

  it('Page errors: a request of the tab’s answered with an error goes in its list', async () => {
    const { tab } = seed('https://shop.test/');
    await reply({ type: MESSAGE.PAGE_ERRORS, action: 'on', on: true }, fromSwitcherPage());
    chrome.webRequest.onResponseStarted._emit({ tabId: tab.id, frameId: 0, type: 'xmlhttprequest', url: 'https://shop.test/api/cart', statusCode: 500, statusLine: 'HTTP/1.1 500 Internal Server Error', method: 'GET' });
    await flush(20);
    const { tabs } = await reply({ type: MESSAGE.PAGE_ERRORS, action: 'list' }, fromSwitcherPage());
    expect(tabs[tab.id].items).toEqual([expect.objectContaining({ kind: 'network', status: 500 })]);
  });
});