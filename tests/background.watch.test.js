// background.js + utils/watch-checks.js: the watched pages. Looked at when due (one alarm), read from an open tab showing
// the page or fetched with the user's cookies (read in an offscreen document in Chrome), what changed said by the badge, a
// note on the page on screen and a system notification (an optional permission); the right-click menus and the switcher's
// messages that add one.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MESSAGE, KEY, WATCH_ALARM } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, send, fromSwitcherPage, fromPage, launch } from './helpers/background.js';
import { makeWatch, getWatches } from '../utils/watch-store.js';
// (The worker is imported anew for each test: its functions are told apart by name.)

freshWorker();
const background = () => environment.background;
const settle = async (milliseconds = 1000) => { await vi.advanceTimersByTimeAsync(milliseconds); await flush(20); };
const toasts = () => chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === MESSAGE.PAGE_TOAST).map(([tabId, message]) => [tabId, message.text]);
const SHOP = 'https://shop.example/kettle';
const page = (price) => `<html><head><title>Kettle</title></head><body><nav>Menu</nav><div id="price">${price}</div></body></html>`;
// A page as fetch answers it.
const answer = (body, { status = 200, type = 'text/html; charset=utf-8' } = {}) => ({ ok: status < 400, status, headers: { get: () => type }, text: async () => body });
let fetched;
const store = async (...watches) => { await chrome.storage.local.set({ [KEY.WATCHES]: watches }); await settle(); };
const priceWatch = (more = {}) => makeWatch({ id: 'kettle', url: SHOP, title: 'Kettle', selector: '#price', label: 'Price', condition: { kind: 'below', value: 90 }, text: '100,00 €', ...more }, Date.now() - 3 * 3600000);
const stored = async (id = 'kettle') => (await getWatches()).find((watch) => watch.id === id);
// An event, as the fake chrome makes them (for the APIs it hasn't: notifications, offscreen).
const event = () => { const listeners = new Set(); return { addListener: (listener) => listeners.add(listener), removeListener: (listener) => listeners.delete(listener), hasListener: (listener) => listeners.has(listener), _emit: (...values) => [...listeners].map((listener) => listener(...values)) }; };

beforeEach(() => {
  fetched = vi.fn(async () => answer(page('80,00 €')));
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete chrome.notifications;
  delete chrome.offscreen;
});

describe('looking at the watches when due', () => {
  it('the alarm: a due watch fetched with the user’s cookies, its part read, the change kept (history, chart), the next alarm set', async () => {
    seed('https://news.example/');
    await store(priceWatch());
    chrome.alarms.onAlarm._emit({ name: WATCH_ALARM });
    await settle();
    expect(fetched).toHaveBeenCalledWith(SHOP, expect.objectContaining({ credentials: 'include', cache: 'no-store' }));
    const watch = await stored();
    expect(watch).toMatchObject({ text: '80,00 €', number: 80, status: 'ok', via: 'fetch', unseen: 1 });
    expect(watch.history).toHaveLength(1);
    expect(watch.history[0]).toMatchObject({ alert: true, before: '100,00 €', after: '80,00 €', number: 80, previousNumber: 100 });
    expect(watch.values.map(([, value]) => value)).toEqual([100, 80]);
    expect(chrome._data.alarms.get(WATCH_ALARM).scheduledTime).toBe(watch.next);
    expect(watch.next).toBeGreaterThan(Date.now() + 50 * 60000); // (an hour, give or take a tenth)
  });

  it('a watch not due yet, or paused, isn’t looked at; none left: no alarm', async () => {
    await store({ ...priceWatch(), next: Date.now() + 3600000 }, { ...priceWatch({ id: 'paused' }), paused: true });
    chrome.alarms.onAlarm._emit({ name: WATCH_ALARM });
    await settle();
    expect(fetched).not.toHaveBeenCalled();
    expect(chrome._data.alarms.get(WATCH_ALARM).scheduledTime).toBe((await stored()).next);
    await store({ ...priceWatch(), paused: true });
    expect(chrome._data.alarms.has(WATCH_ALARM)).toBe(false);
  });

  it('the page open in a tab: read from the tab as it shows (scripts and all), not fetched', async () => {
    seed(SHOP + '#reviews');
    chrome.scripting.executeScript.mockImplementation(async ({ func, args }) => [{ result: func.name === 'pageText' && args[0] === '#price' ? '  85,00 €\n' : undefined }]);
    await store(priceWatch());
    chrome.alarms.onAlarm._emit({ name: WATCH_ALARM });
    await settle();
    expect(fetched).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject({ text: '85,00 €', number: 85, via: 'tab', unseen: 1 });
  });

  it('a failed look: its reason kept (the HTTP status), no alert, looked at again later and later (backoff)', async () => {
    fetched.mockImplementation(async () => answer('Gone', { status: 404 }));
    await store(priceWatch());
    chrome.alarms.onAlarm._emit({ name: WATCH_ALARM });
    await settle();
    const first = await stored();
    expect(first).toMatchObject({ status: 'error', error: 'http', httpStatus: 404, failures: 1, unseen: 0, text: '100,00 €' });
    fetched.mockImplementation(async () => { throw new TypeError('Failed to fetch'); });
    expect(send({ type: MESSAGE.WATCH, action: 'check', id: 'kettle' }, fromSwitcherPage()).result).toBe(true);
    await settle();
    const second = await stored();
    expect(second).toMatchObject({ error: 'network', failures: 2 });
    expect(second.next - second.checked).toBeGreaterThan(first.next - first.checked);
    fetched.mockImplementation(async () => answer('<p>no price here</p>'));
    send({ type: MESSAGE.WATCH, action: 'check', id: 'kettle' }, fromSwitcherPage());
    await settle();
    expect(await stored()).toMatchObject({ error: 'missing', failures: 3 });
    fetched.mockImplementation(async () => answer('%PDF', { type: 'application/pdf' }));
    send({ type: MESSAGE.WATCH, action: 'check', id: 'kettle' }, fromSwitcherPage());
    await settle();
    expect(await stored()).toMatchObject({ error: 'type' });
  });

  it('Chrome (no DOMParser in its worker): the page read in the offscreen document it shares with the chime, closed a moment after', async () => {
    vi.stubGlobal('DOMParser', undefined);
    chrome.offscreen = { createDocument: vi.fn(async () => {}), closeDocument: vi.fn(async () => {}) };
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message.type === MESSAGE.WATCH_PARSE ? { text: '70 €', title: 'Kettle 2' } : undefined));
    await store(priceWatch());
    const { respond } = send({ type: MESSAGE.WATCH, action: 'check', id: 'kettle' }, fromSwitcherPage());
    await settle(0);
    expect(chrome.offscreen.createDocument).toHaveBeenCalledWith(expect.objectContaining({ url: 'markup/offscreen.html', reasons: ['DOM_PARSER', 'AUDIO_PLAYBACK', 'WORKERS', 'BLOBS'] }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.WATCH_PARSE, html: page('80,00 €'), selector: '#price' });
    expect(chrome.offscreen.closeDocument).not.toHaveBeenCalled();
    await settle();
    expect(chrome.offscreen.closeDocument).toHaveBeenCalled();
    expect(respond).toHaveBeenCalledWith({ ok: true, watch: expect.objectContaining({ text: '70 €', title: 'Kettle 2' }) });
  });
});

describe('saying what changed', () => {
  it('the badge counts the changes not seen (in amber, paused watches aside), the tooltip says so; all seen: the tab count again', async () => {
    seed('https://news.example/');
    await store({ ...priceWatch(), unseen: 2 }, { ...priceWatch({ id: 'other' }), unseen: 1 }, { ...priceWatch({ id: 'paused' }), unseen: 5, paused: true });
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '3' });
    expect(chrome.action.setBadgeBackgroundColor).toHaveBeenLastCalledWith({ color: background().BADGE_WATCH_COLORS[0] });
    expect(chrome.action.setTitle.mock.calls.at(-1)[0].title).toMatch(/3 changes on watched pages$/);
    await store({ ...priceWatch(), unseen: 0 });
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '1' }); // (the one tab)
    expect(chrome.action.setTitle.mock.calls.at(-1)[0].title).not.toMatch(/watched/);
  });

  it('a change its condition asks for: a note on the page on screen; one it doesn’t ask for: kept, said nowhere', async () => {
    const { tab } = seed('https://news.example/');
    await store(priceWatch());
    send({ type: MESSAGE.WATCH, action: 'check', id: 'kettle' }, fromSwitcherPage());
    await settle();
    expect(toasts()).toEqual([[tab.id, 'A watched page changed: Kettle']]);
    chrome.tabs.sendMessage.mockClear();
    fetched.mockImplementation(async () => answer(page('95,00 €')));
    send({ type: MESSAGE.WATCH, action: 'check', id: 'kettle' }, fromSwitcherPage());
    await settle();
    expect(toasts()).toEqual([]);
    const watch = await stored();
    expect(watch.history[0]).toMatchObject({ alert: false, number: 95 });
    expect(watch.unseen).toBe(1);
  });

  it('notifications, an optional permission: once given, a watch that asks shows one (the number before and after); clicked: its page, its changes seen', async () => {
    chrome.notifications = { create: vi.fn(async () => {}), clear: vi.fn(async () => true), onClicked: event() };
    chrome.permissions.onAdded._emit({ permissions: ['notifications'] });
    chrome.permissions.contains.mockImplementation(async ({ permissions }) => permissions.includes('notifications'));
    seed('https://news.example/');
    await store(priceWatch({ notify: true, name: 'My kettle' }));
    send({ type: MESSAGE.WATCH, action: 'check', id: 'kettle' }, fromSwitcherPage());
    await settle();
    expect(chrome.notifications.create).toHaveBeenCalledWith('tabazing-watch:kettle', expect.objectContaining({ type: 'basic', title: 'My kettle changed', message: 'Now 80 (was 100)', contextMessage: 'shop.example' }));
    chrome.notifications.onClicked._emit('tabazing-watch:kettle');
    await settle();
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: SHOP, active: true });
    expect((await stored()).unseen).toBe(0);
    expect(chrome.notifications.clear).toHaveBeenCalledWith('tabazing-watch:kettle');
  });

  it('no notification without the permission, or for a watch that doesn’t ask', async () => {
    chrome.notifications = { create: vi.fn(async () => {}), clear: vi.fn(async () => true), onClicked: event() };
    chrome.permissions.contains.mockImplementation(async () => false);
    await store(priceWatch({ notify: true }));
    send({ type: MESSAGE.WATCH, action: 'check', id: 'kettle' }, fromSwitcherPage());
    await settle();
    chrome.permissions.contains.mockImplementation(async () => true);
    await store(priceWatch({ id: 'quiet', notify: false }));
    send({ type: MESSAGE.WATCH, action: 'check', id: 'quiet' }, fromSwitcherPage());
    await settle();
    expect(chrome.notifications.create).not.toHaveBeenCalled();
  });
});

describe('adding a watch', () => {
  it('the page’s menu “Watch this page for changes…”: the switcher’s form, with what the page says now', async () => {
    const { tab } = seed(SHOP);
    chrome.scripting.executeScript.mockImplementation(async ({ func }) => [{ result: func.name === 'pageText' ? 'Kettle 100,00 €' : undefined }]);
    chrome.contextMenus.onClicked._emit({ menuItemId: 'watch-page' }, structuredClone(tab));
    await settle();
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'watch:draft' });
    expect(chrome.storage.session._data.get(KEY.WATCH_DRAFT)).toMatchObject({ url: SHOP, selector: '', text: 'Kettle 100,00 €' });
  });

  it('“Watch a part of this page…”: the picker in the page; what it picks: the form, with that part and what it says', async () => {
    const { tab } = seed(SHOP);
    chrome.contextMenus.onClicked._emit({ menuItemId: 'watch-part' }, structuredClone(tab));
    await settle();
    const picker = chrome.scripting.executeScript.mock.calls.find(([options]) => options.func.name === 'watchPicker')[0];
    expect(picker.target).toEqual({ tabId: tab.id, frameIds: [0] });
    expect(picker.args[0].hint).toBe('Click a part of the page. {up} {down} or the wheel: a bigger or smaller part. {escape}: cancel.');
    expect(chrome.storage.session._data.get(KEY.WATCH_PICKING)[tab.id].draft).toMatchObject({ url: SHOP });
    chrome.scripting.executeScript.mockImplementation(async ({ func, args }) => [{ result: func.name === 'pageText' && args[0] === '#price' ? '100,00 €' : undefined }]);
    send({ type: MESSAGE.WATCH_PICKED, selector: '#price', label: '  Price \n' }, fromPage(tab));
    await settle();
    expect(launch().context).toMatchObject({ show: 'watch:draft' });
    expect(chrome.storage.session._data.get(KEY.WATCH_DRAFT)).toMatchObject({ url: SHOP, selector: '#price', label: 'Price', text: '100,00 €' });
    expect(chrome.storage.session._data.get(KEY.WATCH_PICKING)[tab.id]).toBeUndefined();
  });

  it('a pick no picker was put in for, or from another tab, is ignored; cancelled: the form again only when it came from there', async () => {
    const { tab, w: window } = seed(SHOP);
    const other = chrome._addTab({ windowId: window.id, url: 'https://other.example/' });
    send({ type: MESSAGE.WATCH_PICKED, selector: '#price' }, fromPage(tab));
    await settle();
    expect(launch()).toBeUndefined();
    send({ type: MESSAGE.WATCH, action: 'pick', tabId: tab.id, url: SHOP, draft: { name: 'Mine' } }, fromSwitcherPage());
    await settle();
    send({ type: MESSAGE.WATCH_PICKED, selector: '#price' }, fromPage(other));
    await settle();
    expect(launch()).toBeUndefined();
    send({ type: MESSAGE.WATCH_PICKED, cancel: true }, fromPage(tab));
    await settle();
    expect(launch().context).toMatchObject({ show: 'watch:draft' });
    expect(chrome.storage.session._data.get(KEY.WATCH_DRAFT)).toMatchObject({ name: 'Mine', url: SHOP, reopen: true });
  });

  it('the toolbar button’s “Watched pages”: the switcher, showing them', async () => {
    const { tab } = seed('https://news.example/');
    chrome.contextMenus.onClicked._emit({ menuItemId: 'watched' }, structuredClone(tab));
    await settle();
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'watch' });
  });
});

describe('what the switcher asks', () => {
  it('read: what a part says now (the form’s preview); only the switcher may ask, only of web pages', async () => {
    let { respond } = send({ type: MESSAGE.WATCH, action: 'read', url: SHOP, selector: '#price' }, fromSwitcherPage());
    await settle();
    expect(respond).toHaveBeenCalledWith({ ok: true, text: '80,00 €', title: 'Kettle', via: 'fetch' });
    ({ respond } = send({ type: MESSAGE.WATCH, action: 'read', url: 'chrome://settings', selector: '' }, fromSwitcherPage()));
    await settle();
    expect(respond).toHaveBeenCalledWith({ ok: false, error: 'url' });
    const { tab } = seed('https://news.example/');
    expect(send({ type: MESSAGE.WATCH, action: 'read', url: SHOP, selector: '' }, fromPage(tab)).result).toBeUndefined();
  });

  it('check-all: every watch not paused, a few pages at once', async () => {
    let open = 0, most = 0;
    fetched.mockImplementation(async () => { open++; most = Math.max(most, open); await new Promise((resolve) => setTimeout(resolve, 100)); open--; return answer(page('80 €')); });
    const watches = Array.from({ length: 7 }, (_, i) => priceWatch({ id: 'w' + i, url: SHOP + i }));
    await store(...watches, { ...priceWatch({ id: 'paused' }), paused: true });
    const { respond } = send({ type: MESSAGE.WATCH, action: 'check-all' }, fromSwitcherPage());
    await settle(2000);
    expect(respond).toHaveBeenCalledWith({ ok: true, count: 7 });
    expect(fetched).toHaveBeenCalledTimes(7);
    expect(most).toBe(3);
  });
});
