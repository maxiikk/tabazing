// background.js + utils/usage.js: Time on sites. The time on the active tab of the focused window counted per site, per day
// and per hour (not while the browser is in the background or the user away, unless a tab plays sound), the visits, a
// worker started again going on where it was, the days kept; the daily limits (a warning, then the "Time’s up" page, more
// time and ignoring it from there) and focus mode (its sites blocked, its badge, its break, its rounds).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MESSAGE, KEY, USAGE_ALARM, FOCUS_ALARM, LIMIT_PAGE } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, send, fromSwitcherPage, fromPage, launch } from './helpers/background.js';
import { dayOf, addDays, usageDayKey } from '../utils/usage.js';

freshWorker();
const background = () => environment.background;
const settle = async (milliseconds = 50) => { await vi.advanceTimersByTimeAsync(milliseconds); await flush(30); };
const MINUTE = 60e3;
const START = new Date(2026, 4, 12, 10, 0).getTime(); // a Tuesday
const record = (time = Date.now()) => chrome.storage.local._data.get(usageDayKey(dayOf(time)));
const timeOn = (site, time) => ((record(time) || { s: {} }).s[site] || { t: 0 }).t;
const seconds = (site, time) => Math.round(timeOn(site, time) / 1000);
const visitsTo = (site, time) => ((record(time) || { s: {} }).s[site] || { v: 0 }).v;
const toasts = () => chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === MESSAGE.PAGE_TOAST).map(([tabId, message]) => [tabId, message.text]);
const minuteAlarm = async () => { chrome.alarms.onAlarm._emit({ name: USAGE_ALARM }); await settle(); };
const setPreferences = async (preferences) => { await chrome.storage.local.set({ [KEY.PREFERENCES]: preferences }); await settle(); };
const tabNow = (tab) => chrome._data.tabs.find((x) => x.id === tab.id);
async function activate(tab) {
  chrome._data.tabs.forEach((x) => { if (x.windowId === tab.windowId) x.active = x.id === tab.id; });
  chrome.tabs.onActivated._emit({ tabId: tab.id, windowId: tab.windowId });
  await settle();
}
// The "Time’s up" page's messages come from its own tab.
const fromLimitPage = (tab) => ({ id: chrome.runtime.id, url: tabNow(tab).url, tab: tabNow(tab), frameId: 0 });
async function ask(message, sender) {
  const { respond } = send({ type: MESSAGE.USAGE, ...message }, sender);
  await settle();
  return respond.mock.calls[0] && respond.mock.calls[0][0];
}
const blocked = (tab) => new URL(tabNow(tab).url).searchParams;
const onLimitPage = (tab) => tabNow(tab).url.startsWith(chrome.runtime.getURL(LIMIT_PAGE) + '?');

beforeEach(() => { vi.setSystemTime(START); });

describe('counting', () => {
  it('the active tab’s site (no www.), per hour; another tab: the time moves to its site; a visit each', async () => {
    const { w, tab } = seed('https://www.news.example/today');
    await activate(tab);
    await settle(90e3 - 50);
    const mail = chrome._addTab({ windowId: w.id, url: 'https://mail.example/inbox' });
    await activate(mail);
    expect(timeOn('news.example')).toBe(90e3);
    expect(record().s['news.example'].h).toEqual({ 10: 90e3 });
    expect([visitsTo('news.example'), visitsTo('mail.example')]).toEqual([1, 1]);
    await settle(30e3 - 50);
    await activate(tab); // (back: another visit)
    expect(timeOn('mail.example')).toBe(30e3);
    expect(visitsTo('news.example')).toBe(2);
  });

  it('across midnight: each day gets its own part', async () => {
    vi.setSystemTime(new Date(2026, 4, 12, 23, 59).getTime());
    const { tab } = seed('https://news.example/');
    await activate(tab);
    await minuteAlarm(); await settle(MINUTE); await minuteAlarm();
    const yesterday = new Date(2026, 4, 12, 23, 59).getTime();
    expect(record(yesterday).s['news.example'].h).toEqual({ 23: 60e3 });
    expect(record().s['news.example'].h[0]).toBeGreaterThan(0);
  });

  it('nothing while the browser is in the background; going on when it is back', async () => {
    const { w, tab } = seed('https://news.example/');
    await activate(tab);
    await settle(MINUTE - 50);
    chrome._data.windows.find((x) => x.id === w.id).focused = false;
    chrome.windows.onFocusChanged._emit(chrome.windows.WINDOW_ID_NONE);
    await settle(10 * MINUTE);
    await minuteAlarm();
    expect(seconds('news.example')).toBe(60);
    chrome._data.windows.find((x) => x.id === w.id).focused = true;
    chrome.windows.onFocusChanged._emit(w.id);
    await settle(MINUTE - 50);
    await minuteAlarm();
    expect(seconds('news.example')).toBe(120);
  });

  it('the user away (idle past Settings’ minutes): what was counted since then is taken back; a tab playing sound still counts', async () => {
    const { tab } = seed('https://news.example/');
    await activate(tab);
    for (let i = 0; i < 4; i++) { await settle(MINUTE - 80); await minuteAlarm(); }
    chrome.idle.queryState.mockResolvedValue('idle');
    await settle(MINUTE - 80);
    chrome.idle.onStateChanged._emit('idle');
    await settle();
    expect(Math.round(timeOn('news.example') / 1000)).toBe(180); // (away 2 minutes: since 10:03)
    expect(chrome.idle.queryState).toHaveBeenLastCalledWith(120);
    tabNow(tab).audible = true;
    chrome.tabs.onUpdated._emit(tab.id, { audible: true }, structuredClone(tabNow(tab)));
    await settle(MINUTE);
    await minuteAlarm();
    expect(Math.round(timeOn('news.example') / 1000)).toBe(240);
    await setPreferences({ usageAudible: false });
    await settle(MINUTE);
    await minuteAlarm();
    expect(Math.round(timeOn('news.example') / 1000)).toBe(240);
  });

  it('the screen locked: nothing from then', async () => {
    const { tab } = seed('https://news.example/');
    await activate(tab);
    await settle(MINUTE - 50);
    chrome.idle.queryState.mockResolvedValue('locked');
    chrome.idle.onStateChanged._emit('locked');
    await settle(5 * MINUTE);
    await minuteAlarm();
    expect(timeOn('news.example')).toBe(MINUTE);
  });

  it('the computer asleep (no check for a long while): only a short stretch counts, and coming back after half an hour is a new visit', async () => {
    const { tab } = seed('https://news.example/');
    await activate(tab);
    vi.setSystemTime(START + 60 * MINUTE);
    await minuteAlarm();
    expect(timeOn('news.example')).toBe(150e3);
    expect(visitsTo('news.example')).toBe(2);
  });

  it('a worker started again goes on from where the last one was: nothing counted twice, no new visit', async () => {
    const { tab } = seed('https://news.example/');
    await activate(tab);
    await settle(MINUTE - 50);
    chrome._clearListeners();
    vi.resetModules();
    environment.background = await import('../background.js');
    await settle();
    await settle(MINUTE - 50);
    await minuteAlarm();
    expect(Math.round(timeOn('news.example') / 1000)).toBe(120);
    expect(visitsTo('news.example')).toBe(1);
  });

  it('not the extension’s own pages, browser pages, files or private windows', async () => {
    const { w } = seed(chrome.runtime.getURL('markup/switcher.html'));
    for (const url of ['chrome://settings/', 'file:///C:/notes.txt']) await activate(chrome._addTab({ windowId: w.id, url }));
    const { tab } = seed('https://secret.example/', { incognito: true, focused: true });
    chrome._data.windows.forEach((x) => { x.focused = x.id === tab.windowId; });
    await activate(tab);
    await settle(MINUTE);
    await minuteAlarm();
    expect(record()).toBeUndefined();
  });

  it('Settings turned it off: counted up to then, nothing after, no alarm', async () => {
    const { tab } = seed('https://news.example/');
    await activate(tab);
    await settle(MINUTE - 50);
    await setPreferences({ usageTracking: false });
    await settle(5 * MINUTE);
    await minuteAlarm();
    expect(Math.round(timeOn('news.example') / 1000)).toBe(60);
    expect(chrome._data.alarms.has(USAGE_ALARM)).toBe(false);
    await setPreferences({});
    expect(chrome._data.alarms.has(USAGE_ALARM)).toBe(true);
  });

  it('the days past Settings’ number go', async () => {
    const today = dayOf(START), old = addDays(today, -30), kept = addDays(today, -29);
    await chrome.storage.local.set({ [KEY.USAGE_DAYS]: [old, kept], [usageDayKey(old)]: { s: {} }, [usageDayKey(kept)]: { s: {} } });
    await setPreferences({ usageDays: 30 });
    const { tab } = seed('https://news.example/');
    await activate(tab);
    expect(chrome.storage.local._data.get(KEY.USAGE_DAYS)).toEqual([kept, today]);
    expect(chrome.storage.local._data.has(usageDayKey(old))).toBe(false);
  });

  it('deleting a site’s time, or all of it: only the switcher may', async () => {
    const { tab } = seed('https://news.example/');
    await activate(tab);
    await settle(MINUTE);
    expect(await ask({ action: 'flush' }, fromSwitcherPage())).toEqual({ ok: true });
    expect(timeOn('news.example')).toBeGreaterThan(0);
    expect(send({ type: MESSAGE.USAGE, action: 'delete-all' }, fromPage(tab)).result).toBeUndefined();
    expect(await ask({ action: 'delete-site', site: 'news.example' }, fromSwitcherPage())).toEqual({ ok: true });
    expect(record().s['news.example']).toBeUndefined();
    expect(await ask({ action: 'delete-all' }, fromSwitcherPage())).toEqual({ ok: true });
    expect(record()).toBeUndefined();
    expect(chrome.storage.local._data.has(KEY.USAGE_DAYS)).toBe(false);
  });
});

describe('daily limits', () => {
  it('a warning a minute before; then every tab of the site shows the “Time’s up” page, and so does one opening it', async () => {
    await setPreferences({ usageLimits: { 'news.example': { minutes: 2 } } });
    const { w, tab } = seed('https://news.example/today');
    const other = chrome._addTab({ windowId: w.id, url: 'https://m.news.example/sport', active: false });
    await activate(tab);
    await settle(MINUTE + 300);
    expect(toasts()).toEqual([[tab.id, '1 minute left on news.example today']]);
    await settle(MINUTE);
    expect(onLimitPage(tab) && onLimitPage(other)).toBe(true);
    expect(Object.fromEntries(blocked(tab))).toEqual({ reason: 'limit', site: 'news.example', url: 'https://news.example/today' });
    const opened = chrome._addTab({ windowId: w.id, url: 'about:blank', active: false });
    await chrome.tabs.update(opened.id, { url: 'https://news.example/later' });
    await settle();
    expect(onLimitPage(opened)).toBe(true);
    expect(toasts()).toHaveLength(1);
  });

  it('the page asks how it stands; 5 more minutes (as many times as Settings allows), then ignoring it for today', async () => {
    await setPreferences({ usageLimits: { 'news.example': { minutes: 1 } } });
    const { tab } = seed('https://news.example/today');
    await activate(tab);
    await settle(MINUTE + 300);
    expect(onLimitPage(tab)).toBe(true);
    expect(await ask({ action: 'limit-state', site: 'news.example' }, fromLimitPage(tab))).toMatchObject({ ok: true, minutes: 1, moreLeft: 1, focusEnd: 0 });
    expect(await ask({ action: 'limit-more', site: 'news.example' }, fromLimitPage(tab))).toEqual({ ok: true });
    expect(tabNow(tab).url).toBe('https://news.example/today');
    await settle(5 * MINUTE + 300);
    expect(onLimitPage(tab)).toBe(true);
    expect(await ask({ action: 'limit-more', site: 'news.example' }, fromLimitPage(tab))).toEqual({ ok: false });
    expect(await ask({ action: 'limit-ignore', site: 'news.example' }, fromLimitPage(tab))).toEqual({ ok: true });
    expect(tabNow(tab).url).toBe('https://news.example/today');
    await settle(10 * MINUTE);
    expect(onLimitPage(tab)).toBe(false);
    expect(send({ type: MESSAGE.USAGE, action: 'limit-more', site: 'news.example' }, fromPage(tabNow(tab))).result).toBeUndefined(); // (a web page can't)
  });

  it('only on its weekdays; a limit taken away lets its tabs go back', async () => {
    await setPreferences({ usageLimits: { 'news.example': { minutes: 1, days: [0, 6] } } }); // (weekends; START is a Tuesday)
    const { tab } = seed('https://news.example/today');
    await activate(tab);
    await settle(3 * MINUTE);
    expect(onLimitPage(tab)).toBe(false);
    await setPreferences({ usageLimits: { 'news.example': { minutes: 1 } } });
    await minuteAlarm();
    expect(onLimitPage(tab)).toBe(true);
    await setPreferences({});
    expect(tabNow(tab).url).toBe('https://news.example/today');
  });
});

describe('focus mode', () => {
  it('from the switcher: its sites blocked, the badge counting down in red; its break lets them go (green), then it is over and counted', async () => {
    await setPreferences({ focusSites: ['news.example'], breakMinutes: 5 });
    const { w, tab } = seed('https://mail.example/');
    const news = chrome._addTab({ windowId: w.id, url: 'https://news.example/', active: false });
    await activate(tab);
    const at = Date.now();
    const answer = await ask({ action: 'focus-start', minutes: 25 }, fromSwitcherPage());
    expect(answer).toMatchObject({ ok: true, focus: { phase: 'focus', start: at, end: at + 25 * MINUTE, round: 1, rounds: 1 } });
    await settle(400);
    expect(onLimitPage(news) && blocked(news).get('reason')).toBe('focus');
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '25' });
    expect(chrome.action.setBadgeBackgroundColor).toHaveBeenLastCalledWith({ color: background().FOCUS_BADGE_COLORS.focus[0] });
    expect(chrome._data.alarms.get(FOCUS_ALARM).scheduledTime).toBe(at + 25 * MINUTE);
    expect(toasts()).toEqual([[tab.id, 'Focus for 25 minutes. Distracting sites are blocked until then.']]);
    expect(await ask({ action: 'limit-state', site: 'news.example' }, fromLimitPage(news))).toMatchObject({ focusEnd: at + 25 * MINUTE });
    await settle(MINUTE);
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '24' });
    await settle(24 * MINUTE);
    expect(chrome.storage.local._data.get(KEY.FOCUS)).toMatchObject({ phase: 'break', end: at + 30 * MINUTE });
    expect(tabNow(news).url).toBe('https://news.example/');
    expect(chrome.action.setBadgeBackgroundColor).toHaveBeenLastCalledWith({ color: background().FOCUS_BADGE_COLORS.break[0] });
    expect(toasts().at(-1)).toEqual([tab.id, 'Focus done. Take a break: 5 minutes']);
    await settle(5 * MINUTE);
    expect(chrome.storage.local._data.has(KEY.FOCUS)).toBe(false);
    expect(record()).toMatchObject({ f: 25 * MINUTE, r: 1 });
    expect(toasts().at(-1)).toEqual([tab.id, 'Focus session over. Well done!']);
  });

  it('rounds: focus, break, focus again; a worker that slept through phases catches up on the alarm', async () => {
    await setPreferences({ focusMinutes: 10, breakMinutes: 2, focusRounds: 2 });
    seed('https://mail.example/');
    const at = Date.now();
    chrome.contextMenus.onClicked._emit({ menuItemId: 'usage:focus-start' }, undefined);
    await settle(300);
    expect(chrome.storage.local._data.get(KEY.FOCUS)).toMatchObject({ phase: 'focus', focusMinutes: 10, rounds: 2 });
    expect(chrome._data.menus.get('usage:focus-end').visible).toBe(true);
    vi.clearAllTimers(); // (the worker asleep: no timer runs)
    vi.setSystemTime(at + 13 * MINUTE);
    chrome.alarms.onAlarm._emit({ name: FOCUS_ALARM });
    await settle();
    expect(chrome.storage.local._data.get(KEY.FOCUS)).toMatchObject({ phase: 'focus', round: 2, start: at + 12 * MINUTE });
    expect(toasts().at(-1)[1]).toBe('Focus, round 2 of 2');
    expect(record()).toMatchObject({ f: 10 * MINUTE, r: 1 });
  });

  it('ended early (the “Time’s up” page, the toolbar menu): its time so far counted, no round; its sites go back', async () => {
    await setPreferences({ focusSites: ['news.example'] });
    const { tab } = seed('https://news.example/');
    const at = Date.now();
    await ask({ action: 'focus-start', minutes: 25 }, fromSwitcherPage());
    expect(onLimitPage(tab)).toBe(true);
    await settle(10 * MINUTE);
    expect(await ask({ action: 'focus-end' }, fromLimitPage(tab))).toEqual({ ok: true });
    expect(tabNow(tab).url).toBe('https://news.example/');
    expect(Math.round(record().f / 1000)).toBe(Math.round((Date.now() - at) / 1000));
    expect(record().r).toBeUndefined();
    await settle(400);
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '1' }); // (the tab count again)
    expect(chrome._data.menus.get('usage:focus-start').visible).toBe(true);
  });
});

describe('the toolbar button’s menu', () => {
  it('Time on sites ▸ Show: the switcher shows the dashboard', async () => {
    const { tab } = seed('https://news.example/');
    chrome.contextMenus.onClicked._emit({ menuItemId: 'usage:show' }, structuredClone(tab));
    await settle(200);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'usage', via: 'icon' });
  });
});
