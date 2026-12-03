// utils/site-data.js: Site data (a page tool), its background half: the tab's cookies (chrome.cookies, the tab's own store)
// and what its origin keeps in the page (run here, in jsdom's page, as executeScript would run it in the tab's).
import { describe, it, expect, beforeEach } from 'vitest';
import { siteDataAction, cleanCookie, cookieUrl, SITE_DATA_VALUE_MAX } from '../../utils/site-data.js';

let tab;
const cookie = (fields) => ({ name: 'id', value: 'v', domain: 'shop.test', path: '/', hostOnly: true, secure: true, httpOnly: false, session: true, sameSite: 'lax', ...fields });
const names = (list) => list.map((item) => item.name);
beforeEach(() => {
  tab = chrome._addTab({ url: 'https://shop.test/cart' });
  chrome.scripting.executeScript.mockImplementation(async ({ func, args }) => [{ result: await func(...args) }]);
  localStorage.clear();
  sessionStorage.clear();
});

describe('cookies as the dialog shows them', () => {
  it('cleanCookie: its fields, a long value cut (said so), its end in milliseconds (none for a session cookie)', () => {
    const long = 'x'.repeat(SITE_DATA_VALUE_MAX + 1);
    expect(cleanCookie({ ...cookie({ value: long }), session: false, expirationDate: 1700000000.5 })).toMatchObject({ value: long.slice(0, SITE_DATA_VALUE_MAX), truncated: true, size: 2 + long.length, expires: 1700000000500, sameSite: 'lax' });
    expect(cleanCookie(cookie()).expires).toBe(null);
    expect(cleanCookie({ name: 'a' })).toMatchObject({ value: '', path: '/', sameSite: 'unspecified', secure: false });
  });
  it('cookieUrl: the address it belongs to', () => {
    expect(cookieUrl(cookie({ domain: '.shop.test', path: '/account' }))).toBe('https://shop.test/account');
    expect(cookieUrl(cookie({ secure: false }))).toBe('http://shop.test/');
  });
});

describe('siteDataAction', () => {
  it('read: the page’s cookies (its host’s on other paths too, once each) and its storage', async () => {
    chrome._data.cookies = [cookie(), cookie({ name: 'pref', path: '/account' }), cookie({ name: 'wide', domain: '.shop.test', hostOnly: false }), cookie({ name: 'other', domain: 'else.test' })];
    localStorage.setItem('theme', 'dark');
    sessionStorage.setItem('step', '2');
    const answer = await siteDataAction({ action: 'read', tabId: tab.id });
    expect(answer).toMatchObject({ ok: true, readable: true, origin: location.origin });
    expect(names(answer.cookies).sort()).toEqual(['id', 'pref', 'wide']);
    expect(answer.local).toEqual([{ name: 'theme', value: 'dark', truncated: false, size: 9 }]);
    expect(names(answer.session)).toEqual(['step']);
    expect(chrome.cookies.getAll).toHaveBeenCalledWith({ url: 'https://shop.test/cart', storeId: '0' });
  });

  it('read: a page that can’t be reached into still gives its cookies; not a web page: nothing', async () => {
    chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    chrome._data.cookies = [cookie()];
    expect(await siteDataAction({ action: 'read', tabId: tab.id })).toMatchObject({ ok: true, readable: false, local: [], cookies: [expect.objectContaining({ name: 'id' })] });
    const settings = chrome._addTab({ url: 'chrome://settings/' });
    expect(await siteDataAction({ action: 'read', tabId: settings.id })).toEqual({ ok: false });
    expect(await siteDataAction({ action: 'read', tabId: 'x' })).toEqual({ ok: false });
  });

  it('set and remove: a cookie the page has, found by name, domain and path, kept as it was but for its value', async () => {
    chrome._data.cookies = [cookie({ name: 'wide', domain: '.shop.test', hostOnly: false, session: false, expirationDate: 1900000000, sameSite: 'strict' })];
    expect(await siteDataAction({ action: 'set', tabId: tab.id, kind: 'cookie', name: 'wide', domain: '.shop.test', path: '/', value: 'new' })).toEqual({ ok: true });
    expect(chrome.cookies.set).toHaveBeenCalledWith({ url: 'https://shop.test/', name: 'wide', value: 'new', path: '/', secure: true, httpOnly: false, domain: '.shop.test', sameSite: 'strict', expirationDate: 1900000000, storeId: '0' });
    expect(await siteDataAction({ action: 'set', tabId: tab.id, kind: 'cookie', name: 'gone', domain: '.shop.test', path: '/', value: 'x' })).toEqual({ ok: false });
    expect(await siteDataAction({ action: 'remove', tabId: tab.id, kind: 'cookie', name: 'wide', domain: '.shop.test', path: '/' })).toEqual({ ok: true });
    expect(chrome._data.cookies).toEqual([]);
  });

  it('set and remove: local and session storage items; what can’t be changed is refused', async () => {
    expect(await siteDataAction({ action: 'set', tabId: tab.id, kind: 'local', name: 'theme', value: 'light' })).toMatchObject({ ok: true });
    expect(localStorage.getItem('theme')).toBe('light');
    expect(await siteDataAction({ action: 'remove', tabId: tab.id, kind: 'local', name: 'theme' })).toMatchObject({ ok: true });
    expect(localStorage.getItem('theme')).toBe(null);
    expect(await siteDataAction({ action: 'remove', tabId: tab.id, kind: 'session', name: 'none' })).toMatchObject({ ok: false });
    for (const message of [{ action: 'set', kind: 'cache', name: 'a', value: 'b' }, { action: 'set', kind: 'local', name: 'a' }, { action: 'remove', kind: 'junk', name: 'a' }, { action: 'other', kind: 'local', name: 'a' }]) {
      expect(await siteDataAction({ tabId: tab.id, ...message }), JSON.stringify(message)).toEqual({ ok: false });
    }
  });

  it('clear: every cookie of the page and all its storage', async () => {
    chrome._data.cookies = [cookie(), cookie({ name: 'pref', path: '/account' }), cookie({ name: 'other', domain: 'else.test' })];
    localStorage.setItem('a', '1');
    sessionStorage.setItem('b', '2');
    expect(await siteDataAction({ action: 'clear', tabId: tab.id })).toEqual({ ok: true, blocked: false });
    expect(names(chrome._data.cookies)).toEqual(['other']);
    expect([localStorage.length, sessionStorage.length]).toEqual([0, 0]);
  });
});
