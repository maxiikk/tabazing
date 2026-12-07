// background.js: the page tools' background half (started from the switcher and the right-click menus, what page-tools.js
// asks for its own tab: its screenshot, a colour picked, a link to open).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { MESSAGE, KEY } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, fromSwitcherPage, fromPage, send, launch } from './helpers/background.js';

freshWorker();
afterEach(() => vi.unstubAllGlobals());

const background = () => environment.background;
const toasts = () => chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === MESSAGE.PAGE_TOAST).map(([, message]) => message.text);
const started = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.func === background().startPageTools).map(([options]) => options.args[0]);
const injected = () => chrome.scripting.executeScript.mock.calls.filter(([options]) => options.files && options.files.includes('page-tools.js')).map(([options]) => options.target);
async function ask(message, sender) {
  const { result, respond } = send({ type: MESSAGE.PAGE_TOOLS, ...message }, sender);
  expect(result).toBe(true);
  for (let i = 0; i < 20 && !respond.mock.calls.length; i++) await flush();
  return respond.mock.calls[0][0];
}
async function click(menuItemId, tab, info = {}) {
  chrome.contextMenus.onClicked._emit({ menuItemId, ...info }, structuredClone(tab));
  await vi.advanceTimersByTimeAsync(1000);
  await flush(20);
}
// The browser's QR reader, finding `texts` in whatever it is shown (and a blank canvas for this file's own reader, after it).
function detector(texts) {
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 800, height: 600, close: vi.fn() })));
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage() {}, getImageData: (x, y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4).fill(255) }) }; }
  });
  vi.stubGlobal('BarcodeDetector', class {
    static async getSupportedFormats() { return ['qr_code']; }
    async detect() { return texts.map((rawValue) => ({ rawValue, cornerPoints: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }] })); }
  });
}

describe('the right-click menus', () => {
  it('Page tools ▸ Pick a colour, Inspect, Measure: page-tools.js in the page’s top frame, started with its texts', async () => {
    const { tab } = seed('https://site.test/');
    await click('page-tools:color', tab);
    expect(injected()).toEqual([{ tabId: tab.id, frameIds: [0] }]);
    expect(started()).toEqual([expect.objectContaining({ tool: 'color', dir: 'ltr', texts: expect.objectContaining({ color: 'Colour', copiedColor: 'Copied $VALUE$', close: 'Close (Esc)' }) })]);
    await click('page-tools:measure', tab);
    expect(started().at(-1).tool).toBe('measure');
  });

  it('...on a page no extension may run in: said on the page', async () => {
    const { tab } = seed('https://site.test/');
    chrome.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access contents of the page'));
    await click('page-tools:inspect', tab);
    expect(toasts()).toEqual(['Page tools can’t run on this page']);
  });

  it('Page tools ▸ QR code, QR code for this link, …for this text: the switcher’s QR dialog, on the page, the link or the text', async () => {
    const { tab } = seed('https://site.test/');
    await click('page-tools:qr', tab);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'qr' });
    await vi.advanceTimersByTimeAsync(2000);
    await click('qr-link', tab, { linkUrl: 'https://other.test/page?a=1' });
    expect(launch().context).toMatchObject({ show: 'qr:https://other.test/page?a=1' });
    await vi.advanceTimersByTimeAsync(2000);
    await click('qr-text', tab, { selectionText: '  Hello there  ' });
    expect(launch().context).toMatchObject({ show: 'qr:Hello there' });
  });

  it('...not for a link that isn’t a web page’s', async () => {
    const { tab } = seed('https://site.test/');
    await click('qr-link', tab, { linkUrl: 'javascript:alert(1)' });
    expect(launch()).toBeUndefined();
  });

  it('Scan QR code (on a picture): the picture fetched and read, the codes listed in the page', async () => {
    const { tab } = seed('https://site.test/');
    detector(['https://pay.test/invoice']);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['png']), { status: 200 })));
    await click('qr-image', tab, { srcUrl: 'https://site.test/code.png' });
    expect(fetch).toHaveBeenCalledWith('https://site.test/code.png');
    expect(started()).toEqual([expect.objectContaining({ tool: 'scan', results: [{ text: 'https://pay.test/invoice', corners: null }], texts: expect.objectContaining({ codesFound: '1 QR code found' }) })]);
    expect(chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
  });

  it('Page tools ▸ Scan QR codes: the visible page pictured, the codes outlined where they are; none: said', async () => {
    const { tab, w } = seed('https://site.test/');
    detector(['first', 'second']);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['png']), { status: 200 })));
    await click('page-tools:scan', tab);
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledWith(w.id, { format: 'png' });
    const [options] = started();
    expect(options).toMatchObject({ tool: 'scan', width: 800, texts: expect.objectContaining({ codesFound: '2 QR codes found' }) });
    expect(options.results.map((result) => [result.text, result.corners.length])).toEqual([['first', 4], ['second', 4]]);
    detector([]);
    await click('page-tools:scan', tab);
    expect(toasts()).toEqual(['No QR codes found on the visible part of the page']);
  });
});

describe('from the switcher', () => {
  it('start: page-tools.js goes in at once (a page it can’t run in is said by the switcher), the tool once the switcher has gone', async () => {
    const { tab } = seed('https://site.test/');
    expect(await ask({ action: 'start', tool: 'inspect', tabId: tab.id }, fromSwitcherPage())).toEqual({ ok: true });
    expect(started()).toEqual([]);
    await vi.advanceTimersByTimeAsync(background().PAGE_TOOLS_DELAY_MILLISECONDS + 50);
    await flush(20);
    expect(started()).toEqual([expect.objectContaining({ tool: 'inspect' })]);
    chrome.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access contents of the page'));
    expect(await ask({ action: 'start', tool: 'color', tabId: tab.id }, fromSwitcherPage())).toEqual({ ok: false });
  });

  it('not on the browser’s own pages, nor a tool it doesn’t know', async () => {
    const { tab } = seed('chrome://settings/');
    expect(await ask({ action: 'start', tool: 'color', tabId: tab.id }, fromSwitcherPage())).toEqual({ ok: false });
    const { tab: page } = seed('https://site.test/');
    expect(await ask({ action: 'start', tool: 'format-disk', tabId: page.id }, fromSwitcherPage())).toEqual({ ok: false });
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('palette: the colours the page uses, read in its top frame', async () => {
    const { tab } = seed('https://site.test/');
    chrome.scripting.executeScript.mockResolvedValueOnce([{ result: [{ hex: '#112233', count: 4 }] }]);
    expect(await ask({ action: 'palette', tabId: tab.id }, fromSwitcherPage())).toEqual({ ok: true, colors: [{ hex: '#112233', count: 4 }] });
    expect(chrome.scripting.executeScript.mock.calls[0][0].target).toEqual({ tabId: tab.id, frameIds: [0] });
  });
});

describe('from page-tools.js', () => {
  it('picked: kept first among the recent colours, and the switcher opens on it', async () => {
    const { tab } = seed('https://site.test/');
    await chrome.storage.local.set({ [KEY.PICKED_COLORS]: ['#000000', '#FF0000'] });
    expect(await ask({ action: 'picked', color: '#ff0000' }, fromPage(tab))).toEqual({ ok: true });
    expect(chrome.storage.local._data.get(KEY.PICKED_COLORS)).toEqual(['#FF0000', '#000000']);
    expect(launch().context).toMatchObject({ sourceTab: tab.id, show: 'color:FF0000' });
  });

  it('...not kept in a private window; nothing but a colour taken', async () => {
    const { tab } = seed('https://site.test/', { incognito: true });
    tab.incognito = true;
    await ask({ action: 'picked', color: '#123456' }, fromPage(tab));
    expect(chrome.storage.local._data.has(KEY.PICKED_COLORS)).toBe(false);
    const { tab: other } = seed('https://site.test/');
    expect(await ask({ action: 'picked', color: 'red; background: url(x)' }, fromPage(other))).toEqual({});
  });

  it('open: a web link found in a code, next to the page; any other kind of link isn’t', async () => {
    const { tab } = seed('https://site.test/');
    expect(await ask({ action: 'open', url: 'https://pay.test/invoice' }, fromPage(tab))).toEqual({ ok: true });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://pay.test/invoice', windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id, active: true });
    expect(await ask({ action: 'open', url: 'javascript:alert(1)' }, fromPage(tab))).toEqual({});
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
  });

  it('capture: the page’s screenshot, for the tab shown only; a frame inside the page gets nothing', async () => {
    const { tab } = seed('https://site.test/');
    expect(await ask({ action: 'capture' }, fromPage(tab))).toEqual({ image: 'data:image/jpeg;base64,AAAA' });
    expect(await ask({ action: 'capture' }, { ...fromPage(tab), frameId: 2 })).toEqual({});
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(1);
  });

  it('save: a screenshot downloaded into the downloads folder, named after the site and the time; nothing but a PNG taken', async () => {
    const { tab } = seed('https://www.site.test/page');
    expect(await ask({ action: 'save', image: 'data:image/png;base64,iVBORw0KGgo=' }, fromPage(tab))).toEqual({ ok: true });
    const [options] = chrome.downloads.download.mock.calls[0];
    expect(options).toMatchObject({ url: 'data:image/png;base64,iVBORw0KGgo=', conflictAction: 'uniquify' });
    expect(options.filename).toMatch(/^screenshot-site\.test-\d{4}-\d{2}-\d{2}-\d{6}\.png$/);
    expect(await ask({ action: 'save', image: 'data:text/html;base64,PHNjcmlwdD4=' }, fromPage(tab))).toEqual({ ok: false });
    expect(await ask({ action: 'save', image: 'https://evil.test/a.png' }, fromPage(tab))).toEqual({ ok: false });
    expect(chrome.downloads.download).toHaveBeenCalledTimes(1);
  });

  it('screenshotName: the local date and time; a page with no host just the time', () => {
    const date = new Date(2026, 11, 2, 9, 5, 7);
    expect(background().screenshotName('https://www.example.com/a', date)).toBe('screenshot-example.com-2026-12-02-090507.png');
    expect(background().screenshotName('file:///C:/notes.html', date)).toBe('screenshot-2026-12-02-090507.png');
  });
});

describe('the new tools from the right-click menu', () => {
  it('Page tools ▸ Screenshot, Hide elements, Edit page text, Page outline start in the page', async () => {
    const { tab } = seed('https://site.test/');
    for (const tool of ['screenshot', 'hide', 'edit', 'outline']) await click('page-tools:' + tool, tab);
    expect(started().map((options) => options.tool)).toEqual(['screenshot', 'hide', 'edit', 'outline']);
    expect(started()[0].texts).toEqual(expect.objectContaining({ screenshot: 'Screenshot', download: 'Download PNG', headings: 'Headings' }));
  });
});
