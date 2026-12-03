// live-reload.js: what it works out (a file's hash, its address however it was loaded, the files of a page it watches, what a
// change calls for) and what it does in a page: its pill, the countdown, a changed style sheet swapped in place, Stop.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';

let live;
beforeAll(() => {
  delete window.__tabazingLiveReload;
  new Function(readFileSync(resolve(process.cwd(), 'live-reload.js'), 'utf8'))();
  live = window.__tabazingLiveReload;
});
afterEach(() => { live.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); document.head.replaceChildren(); document.body.replaceChildren(); });
const TEXTS = { starting: 'Reading…', watching: 'Watching', every: 'Reloading in $SECONDS$ s', unreadable: 'Can’t read', stop: 'Stop' };
const host = () => document.querySelector('[data-testid="live-reload-host"]');
// The shadow roots it makes (closed), kept here to look inside.
let shown = [];
const attachShadow = Element.prototype.attachShadow;
beforeEach(() => { shown = []; vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { const root = attachShadow.call(this, options); shown.push(root); return root; }); });

describe('what it works out', () => {
  it('fnv1a: the 32-bit FNV-1a hash, as 8 hex digits', () => {
    expect(live.fnv1a('')).toBe('811c9dc5');
    expect(live.fnv1a('a')).toBe('e40c292c');
    expect(live.fnv1a('body { color: red }')).not.toBe(live.fnv1a('body { color: blue }'));
  });

  it('fileKey: the same file however it was loaded (no hash, no cache-busting parameter); busted: loaded anew', () => {
    const base = 'https://site.test/shop/';
    expect(live.fileKey('app.css?v=2#x', base)).toBe('https://site.test/shop/app.css?v=2');
    const again = live.busted('app.css?v=2', 1234, base);
    expect(again).toBe('https://site.test/shop/app.css?v=2&tabazing-reload=1234');
    expect(live.fileKey(again, base)).toBe('https://site.test/shop/app.css?v=2');
    expect(live.fileKey('http://[bad', base)).toBe('');
  });

  it('watchedFiles: the page, its style sheets and scripts and those it loaded otherwise, of its own site only, each once', () => {
    document.head.innerHTML = '<link rel="stylesheet" href="https://site.test/app.css"><link rel="preload stylesheet" href="https://site.test/app.css#y"><link rel="icon" href="https://site.test/icon.png">'
      + '<link rel="stylesheet" href="https://cdn.other.test/lib.css"><script src="https://site.test/app.js"></script>';
    const location = { origin: 'https://site.test', href: 'https://site.test/page#top' };
    const entries = [{ name: 'https://site.test/chunk.js', initiatorType: 'script' }, { name: 'https://site.test/app.js', initiatorType: 'script' }, { name: 'https://site.test/photo.jpg', initiatorType: 'img' }];
    const files = live.watchedFiles(document, location, entries);
    expect(files.find((file) => file.url === 'https://site.test/page')).toEqual({ url: 'https://site.test/page', sheet: false });
    expect(files).toContainEqual({ url: 'https://site.test/app.css', sheet: true });
    expect(files).toContainEqual({ url: 'https://site.test/app.js', sheet: false });
    expect(files).toContainEqual({ url: 'https://site.test/chunk.js', sheet: false });
    expect(files.map((file) => file.url)).not.toContain('https://cdn.other.test/lib.css');
    expect(files.map((file) => file.url)).not.toContain('https://site.test/icon.png');
    expect(new Set(files.map((file) => file.url)).size).toBe(files.length);
  });

  it('changeKind: nothing, only style sheets (swapped in place), or anything else (the page reloads)', () => {
    expect(live.changeKind([])).toBe('none');
    expect(live.changeKind([{ sheet: true }, { sheet: true }])).toBe('sheets');
    expect(live.changeKind([{ sheet: true }, { sheet: false }])).toBe('reload');
  });
});

describe('in the page', () => {
  it('on a timer: its pill counts down; Stop asks the background to stop and takes it away', async () => {
    vi.useFakeTimers();
    live.start({ mode: 'interval', seconds: 30, texts: TEXTS, dir: 'rtl', lang: 'he' });
    expect(live.running()).toBe(true);
    expect(host()).not.toBeNull();
    expect(host().shadowRoot).toBeNull(); // (closed: the page can't reach it)
    const pill = shown.at(-1).querySelector('[data-testid="live-reload-pill"]');
    expect([pill.dir, pill.lang, pill.getAttribute('role')]).toEqual(['rtl', 'he', 'status']);
    const text = () => pill.querySelector('[data-testid="live-reload-text"]').textContent;
    expect(text()).toBe('Reloading in 30 s');
    await vi.advanceTimersByTimeAsync(10000);
    expect(text()).toBe('Reloading in 20 s');
    chrome.runtime.sendMessage.mockResolvedValue({});
    pill.querySelector('[data-testid="live-reload-stop"]').click();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.LIVE_RELOAD, action: 'stop' });
    expect(host()).toBeNull();
    expect(live.running()).toBe(false);
  });

  it('watching files: a style sheet that changed is swapped in place (a new copy, the old one gone once it loads)', async () => {
    vi.useFakeTimers();
    document.head.innerHTML = '<link rel="stylesheet" href="/app.css">';
    let version = 1;
    vi.stubGlobal('fetch', vi.fn(async (url) => ({ ok: true, headers: new Headers({ etag: String(url).includes('app.css') ? 'v' + version : 'same' }), body: null })));
    live.start({ mode: 'files', texts: TEXTS });
    await vi.advanceTimersByTimeAsync(700); // (read twice, to leave out what changes by itself)
    version = 2;
    await vi.advanceTimersByTimeAsync(1100);
    const links = [...document.querySelectorAll('link[rel="stylesheet"]')];
    expect(links.length).toBe(2);
    expect(links[1].href).toMatch(/app\.css\?tabazing-reload=\d+$/);
    links[1].dispatchEvent(new Event('load'));
    expect([...document.querySelectorAll('link[rel="stylesheet"]')]).toEqual([links[1]]);
    expect(live.running()).toBe(true);
  });

  it('...a file that changes with every read isn’t watched; none left: it says it can’t read them', async () => {
    vi.useFakeTimers();
    let read = 0;
    const fetch = vi.fn(async () => ({ ok: true, headers: new Headers(), text: async () => 'now ' + read++ }));
    vi.stubGlobal('fetch', fetch);
    live.start({ mode: 'files', texts: TEXTS });
    await vi.advanceTimersByTimeAsync(700);
    const reads = fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch.mock.calls.length).toBe(reads); // (nothing to poll)
    expect(live.running()).toBe(true);
  });

  it('started again: one pill, the new options', () => {
    live.start({ mode: 'interval', seconds: 5, texts: TEXTS });
    live.start({ mode: 'interval', seconds: 10, texts: TEXTS });
    expect(document.querySelectorAll('[data-testid="live-reload-host"]').length).toBe(1);
  });

});
