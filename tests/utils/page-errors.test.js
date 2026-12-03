// utils/page-errors.js: Page errors (a page tool), its background half: what the pages report (error-hook.js through
// error-relay.js) and the requests that failed, kept per tab, only while it is turned on; its scripts registered then.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { KEY } from '../../utils/constants.js';

let errors;
beforeEach(async () => {
  vi.resetModules(); // (what it keeps in memory: each test a fresh worker)
  errors = await import('../../utils/page-errors.js');
});
const report = (batch) => JSON.stringify(batch);
const listed = async () => (await errors.pageErrorsAction({ action: 'list' })).tabs;
const thrown = (fields) => ({ kind: 'error', message: 'TypeError: x is undefined', source: 'https://shop.test/app.js', line: 3, column: 7, stack: 'at f (app.js:3:7)', ...fields });

describe('one error as kept', () => {
  it('cleanPageError: a known kind with a message; its texts cut to size, numbers checked, a source only an address', () => {
    expect(errors.cleanPageError(thrown(), 5)).toEqual({ kind: 'error', message: 'TypeError: x is undefined', source: 'https://shop.test/app.js', line: 3, column: 7, stack: 'at f (app.js:3:7)', status: null, type: '', count: 1, first: 5, last: 5 });
    expect(errors.cleanPageError(thrown({ source: 'javascript:alert(1)', line: -1, column: 1.5, message: 'm'.repeat(2000) }))).toMatchObject({ source: '', line: null, column: null, message: 'm'.repeat(1000) });
    for (const entry of [null, 'x', { kind: 'warning', message: 'a' }, { kind: 'error', message: '  ' }]) expect(errors.cleanPageError(entry)).toBe(null);
  });
  it('addPageError: the same error again counts up and becomes the newest; past the most, the oldest go', () => {
    const list = [];
    errors.addPageError(list, errors.cleanPageError(thrown(), 1));
    errors.addPageError(list, errors.cleanPageError(thrown({ message: 'other' }), 2));
    errors.addPageError(list, errors.cleanPageError(thrown(), 3));
    expect(list.map((entry) => [entry.message, entry.count, entry.first, entry.last])).toEqual([['other', 1, 2, 2], ['TypeError: x is undefined', 2, 1, 3]]);
    for (let i = 0; i < errors.PAGE_ERRORS_MAX + 5; i++) errors.addPageError(list, errors.cleanPageError(thrown({ message: 'e' + i })));
    expect(list).toHaveLength(errors.PAGE_ERRORS_MAX);
    expect(list.at(-1).message).toBe('e' + (errors.PAGE_ERRORS_MAX + 4));
  });
});

describe('collecting', () => {
  it('off by default: nothing is kept, no script registered', async () => {
    const tab = chrome._addTab({ url: 'https://shop.test/' });
    expect(await errors.notePageErrors(tab, tab.url, report([thrown()]))).toBe(false);
    await errors.notePageResponse({ tabId: tab.id, statusCode: 500, statusLine: 'HTTP/1.1 500 Internal Server Error', url: 'https://shop.test/api', type: 'xmlhttprequest' });
    expect(await errors.pageErrorsAction({ action: 'list' })).toEqual({ ok: true, on: false, tabs: {} });
    await errors.syncPageErrorScripts();
    expect(chrome._data.contentScripts.size).toBe(0);
  });

  it('turned on: its two scripts registered for every page’s top frame (the hook in the page’s world) and put into the web pages open', async () => {
    const web = chrome._addTab({ url: 'https://shop.test/' });
    const file = chrome._addTab({ url: 'file:///C:/site/index.html' });
    chrome._addTab({ url: 'chrome://settings/' });
    chrome._addTab({ url: 'https://asleep.test/', discarded: true });
    expect(await errors.pageErrorsAction({ action: 'on', on: true })).toEqual({ ok: true, on: true });
    expect(chrome.storage.local._data.get(KEY.PAGE_ERRORS_ON)).toBe(true);
    expect([...chrome._data.contentScripts.values()]).toEqual([
      expect.objectContaining({ id: 'page-errors-relay', js: ['error-relay.js'], allFrames: false, runAt: 'document_start' }),
      expect.objectContaining({ id: 'page-errors-hook', js: ['error-hook.js'], world: 'MAIN', allFrames: false }),
    ]);
    const injected = chrome.scripting.executeScript.mock.calls.map(([options]) => [options.target.tabId, options.files[0], options.world]).sort((a, b) => a[0] - b[0]); // (the tabs at once: each its relay first)
    expect(injected).toEqual([[web.id, 'error-relay.js', undefined], [web.id, 'error-hook.js', 'MAIN'], [file.id, 'error-relay.js', undefined], [file.id, 'error-hook.js', 'MAIN']]);
    await errors.setPageErrorsOn(true); // (again: registered once, not refused as a duplicate)
    expect(chrome._data.contentScripts.size).toBe(2);
  });

  it('a page’s report: its errors kept for its tab (a request’s from the page left out: those are seen here), then saved for the worker’s next start', async () => {
    await errors.setPageErrorsOn(true);
    const tab = chrome._addTab({ url: 'https://shop.test/' });
    expect(await errors.notePageErrors(tab, tab.url, report([thrown(), { kind: 'console', message: 'console says' }, { kind: 'network', message: '404' }, thrown()]))).toBe(true);
    const kept = (await listed())[tab.id];
    expect(kept.url).toBe('https://shop.test/');
    expect(kept.items.map((entry) => [entry.kind, entry.count])).toEqual([['console', 1], ['error', 2]]);
    expect(await errors.notePageErrors(tab, tab.url, 'not json')).toBe(false);
    expect(await errors.notePageErrors(tab, tab.url, '"x".repeat'.padEnd(errors.PAGE_ERRORS_REPORT_MAX + 1, 'x'))).toBe(false);
    await vi.waitFor(() => expect(chrome.storage.session._data.get(KEY.PAGE_ERRORS)).toMatchObject({ [tab.id]: { items: [expect.anything(), expect.anything()] } }));
  });

  it('requests: an error status or a failure kept; one given up on is not; the page loading again starts its list again', async () => {
    await errors.setPageErrorsOn(true);
    const tabId = chrome._addTab({ url: 'https://shop.test/' }).id;
    await errors.notePageResponse({ tabId, statusCode: 404, statusLine: 'HTTP/1.1 404 Not Found', url: 'https://shop.test/logo.png', type: 'image' });
    await errors.notePageResponse({ tabId, statusCode: 200, url: 'https://shop.test/app.js', type: 'script' });
    await errors.notePageRequestError({ tabId, error: 'net::ERR_NAME_NOT_RESOLVED', url: 'https://cdn.gone.test/x.js', type: 'script' });
    await errors.notePageRequestError({ tabId, error: 'net::ERR_ABORTED', url: 'https://shop.test/slow', type: 'xmlhttprequest' });
    await errors.notePageRequestError({ tabId: -1, error: 'net::ERR_FAILED', url: 'https://worker.test/', type: 'other' });
    expect((await listed())[tabId].items.map((entry) => [entry.message, entry.status, entry.type])).toEqual([['404 Not Found', 404, 'image'], ['net::ERR_NAME_NOT_RESOLVED', null, 'script']]);
    await errors.notePageResponse({ tabId, statusCode: 200, url: 'https://shop.test/next', type: 'main_frame' });
    expect((await listed())[tabId]).toEqual({ url: 'https://shop.test/next', items: [] });
    await errors.notePageResponse({ tabId, statusCode: 503, statusLine: '', url: 'https://shop.test/down', type: 'main_frame' });
    expect((await listed())[tabId]).toMatchObject({ url: 'https://shop.test/down', items: [{ message: '503', status: 503 }] });
  });

  it('clear (some tabs, or all), a tab closed, and turned off: what was kept goes, and so do the scripts', async () => {
    await errors.setPageErrorsOn(true);
    const first = chrome._addTab({ url: 'https://a.test/' }), second = chrome._addTab({ url: 'https://b.test/' });
    for (const tab of [first, second]) await errors.notePageErrors(tab, tab.url, report([thrown()]));
    await errors.pageErrorsAction({ action: 'clear', tabIds: [first.id] });
    expect(Object.values(await listed()).map((kept) => kept.items.length)).toEqual([0, 1]);
    await errors.pageErrorsTabRemoved(second.id);
    expect(Object.keys(await listed())).toEqual([String(first.id)]);
    await errors.pageErrorsAction({ action: 'on', on: false });
    expect(await errors.pageErrorsAction({ action: 'list' })).toEqual({ ok: true, on: false, tabs: {} });
    expect(chrome._data.contentScripts.size).toBe(0);
    expect(await errors.pageErrorsAction({ action: 'junk' })).toEqual({ ok: false });
  });

  it('as the extension starts: the scripts registered again when it collects', async () => {
    await chrome.storage.local.set({ [KEY.PAGE_ERRORS_ON]: true });
    await errors.syncPageErrorScripts();
    expect([...chrome._data.contentScripts.keys()]).toEqual(['page-errors-relay', 'page-errors-hook']);
  });
});
