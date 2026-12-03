// utils/link-check.js: Broken links (a page tool), its background half: the page's links gathered in it (run here, in
// jsdom's page), each address asked for without cookies (fetch faked), and the links outlined on the page.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { collectPageLinks, markPageLinks, checkLink, linkVerdict, linkCheckAction } from '../../utils/link-check.js';

const page = location.href.split('#')[0];
const answer = (status, fields = {}) => ({ ok: status >= 200 && status < 300, status, redirected: false, url: '', body: { cancel: vi.fn(async () => {}) }, ...fields });
beforeEach(() => {
  chrome.scripting.executeScript.mockImplementation(async ({ func, args }) => [{ result: await func(...args) }]);
  document.body.innerHTML = `
    <h2 id="here">Here</h2>
    <a href="https://shop.test/a" aria-label="First">one</a>
    <a href="https://shop.test/a#reviews" aria-label="Again">two</a>
    <a href="/relative" title="Relative">three</a>
    <a href="#here" aria-label="To here">here</a>
    <a href="#missing" aria-label="To nowhere">nowhere</a>
    <a href="#/route">route</a>
    <a href="mailto:a@b.test">mail</a>
    <a href="javascript:void 0">script</a>
    <a href="http://[bad">bad</a>
    <img src="https://shop.test/gone.png" alt="Gone">
    <img src="https://shop.test/fine.png" alt="Fine">`;
  const [gone, fine] = document.images;
  Object.defineProperties(gone, { complete: { value: true }, naturalWidth: { value: 0 } });
  Object.defineProperties(fine, { complete: { value: true }, naturalWidth: { value: 40 } });
});
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

describe('in the page', () => {
  it('collectPageLinks: each address once (its #part left off), the parts of the page that aren’t there, the pictures that didn’t load, and how many aren’t web links', () => {
    const found = collectPageLinks(500, 200);
    expect(found.links).toEqual([{ url: 'https://shop.test/a', text: 'First', count: 2 }, { url: new URL('/relative', page).href, text: 'Relative', count: 1 }]);
    expect(found.total).toBe(3);
    expect(found.fragments).toEqual([{ url: page + '#missing', text: 'To nowhere' }]);
    expect(found.images).toEqual([{ url: 'https://shop.test/gone.png', text: 'Gone' }]);
    expect(found.other).toBe(2);
    expect(collectPageLinks(1, 200).links).toHaveLength(1);
  });

  it('markPageLinks: outlines the links to those addresses (and pictures from them), scrolls to the one asked for, and takes the outlines off again', () => {
    const [first, second] = document.querySelectorAll('a');
    first.style.outline = '1px dotted blue';
    const scrolled = vi.fn();
    first.scrollIntoView = scrolled;
    expect(markPageLinks(['https://shop.test/a', 'https://shop.test/gone.png'], 'https://shop.test/a', 'test.marks')).toBe(3);
    expect(second.style.outline).toContain('solid');
    expect(document.images[0].style.outline).toContain('solid');
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(markPageLinks([], '', 'test.marks')).toBe(0);
    expect(first.style.outline).toBe('1px dotted blue');
    expect(second.style.outline).toBe('');
  });
});

describe('asking an address', () => {
  it('checkLink: HEAD without cookies; a GET when HEAD fails; its answer and where it ended', async () => {
    const fetch = vi.fn(async (url, { method }) => (method === 'HEAD' ? answer(405) : answer(200, { redirected: true, url: 'https://shop.test/b' })));
    vi.stubGlobal('fetch', fetch);
    expect(await checkLink('https://shop.test/a')).toEqual({ ok: true, status: 200, redirected: true, url: 'https://shop.test/b', error: '' });
    expect(fetch.mock.calls.map(([, options]) => [options.method, options.credentials])).toEqual([['HEAD', 'omit'], ['GET', 'omit']]);
    fetch.mockImplementation(async () => answer(200));
    await checkLink('https://shop.test/a');
    expect(fetch).toHaveBeenCalledTimes(3); // (HEAD answered: no GET)
  });

  it('checkLink: a network failure, a timeout, and what isn’t a web address', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await checkLink('https://gone.test/')).toMatchObject({ ok: false, status: null, error: 'network' });
    vi.stubGlobal('fetch', vi.fn((url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))));
    expect(await checkLink('https://slow.test/', 5)).toMatchObject({ ok: false, error: 'timeout' });
    for (const address of ['ftp://a.test/', 'nonsense']) expect(await checkLink(address)).toMatchObject({ ok: false, error: 'invalid' });
  });

  it('linkVerdict: broken, restricted, redirected or fine', () => {
    expect([null, { status: null }, { status: 404 }, { status: 500 }, { status: 0 }].map(linkVerdict)).toEqual(['broken', 'broken', 'broken', 'broken', 'broken']);
    expect([401, 403, 407, 429].map((status) => linkVerdict({ status }))).toEqual(['restricted', 'restricted', 'restricted', 'restricted']);
    expect(linkVerdict({ status: 200, redirected: true })).toBe('redirected');
    expect(linkVerdict({ status: 204 })).toBe('fine');
  });
});

describe('linkCheckAction', () => {
  it('collect and mark on a web page or a file, not elsewhere; check gives the verdict too', async () => {
    const tab = chrome._addTab({ url: 'https://shop.test/' });
    expect(await linkCheckAction({ action: 'collect', tabId: tab.id })).toMatchObject({ ok: true, total: 3, other: 2 });
    expect(await linkCheckAction({ action: 'mark', tabId: tab.id, urls: ['https://shop.test/a', 7], focus: 'https://shop.test/a' })).toEqual({ ok: true, count: 2 });
    const settings = chrome._addTab({ url: 'chrome://settings/' });
    expect(await linkCheckAction({ action: 'collect', tabId: settings.id })).toEqual({ ok: false });
    vi.stubGlobal('fetch', vi.fn(async () => answer(404)));
    expect(await linkCheckAction({ action: 'check', url: 'https://shop.test/gone' })).toMatchObject({ ok: false, status: 404, verdict: 'broken' });
    expect(await linkCheckAction({ action: 'check' })).toEqual({ ok: false });
    expect(await linkCheckAction({ action: 'other', tabId: tab.id })).toEqual({ ok: false });
  });
});
