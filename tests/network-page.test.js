import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { KEY } from '../utils/constants.js';
import { createRecord, harLog } from '../utils/network.js';
import { trackPageListeners } from './helpers/page-listeners.js';

// The network inspector page: network.js runs at import (top-level await) against markup/network.html, for the tab its
// address names (?tab=), and listens to the fake chrome.webRequest events. Elements are found by data-testid only.
const BODY = readFileSync(resolve(process.cwd(), 'markup/network.html'), 'utf8')
  .match(/<body>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
const allByTestId = (id) => [...document.querySelectorAll(`[data-testid="${id}"]`)];
const wait = (milliseconds = 0) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function waitFor(check, tries = 200) {
  for (let i = 0; i < tries; i++) { if (check()) return; await wait(5); }
  throw new Error('waitFor: timed out');
}
const names = () => allByTestId('network-name').map((element) => element.textContent);
const clipboard = () => navigator.clipboard.writeText.mock.calls.at(-1)?.[0];
const key = (target, keyName, options = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true, ...options }));

let page, tab, time;
async function open() {
  chrome._clearListeners(); // the page a test before opened hears nothing of this one's
  tab = chrome._addTab({ url: 'https://www.example.com/', title: 'Example' });
  chrome._addTab({ url: 'chrome://settings', title: 'Settings' });
  history.replaceState(null, '', `?tab=${tab.id}`);
  document.body.innerHTML = BODY;
  vi.resetModules();
  trackPageListeners(); // (an old copy would take an Escape first, to close what it had open)
  page = await import('../network.js');
  await wait();
}

// A whole request as webRequest tells it, from onBeforeRequest to onCompleted (or onErrorOccurred).
function request(requestId, { url = 'https://www.example.com/api/items', method = 'GET', type = 'xmlhttprequest', tabId = tab.id, status = 200, statusLine = `HTTP/1.1 ${status} OK`,
  requestHeaders = [{ name: 'Accept', value: '*/*' }], responseHeaders = [{ name: 'Content-Type', value: 'application/json' }, { name: 'Content-Length', value: '1234' }], error = '', requestBody } = {}) {
  const base = { requestId: String(requestId), tabId, url, method, type, frameId: 0, initiator: 'https://www.example.com' };
  const start = time;
  time += 100;
  chrome.webRequest.onBeforeRequest._emit({ ...base, timeStamp: start, requestBody });
  chrome.webRequest.onSendHeaders._emit({ ...base, timeStamp: start + 5, requestHeaders });
  if (error) { chrome.webRequest.onErrorOccurred._emit({ ...base, timeStamp: start + 30, error }); return; }
  chrome.webRequest.onHeadersReceived._emit({ ...base, timeStamp: start + 40, statusCode: status, statusLine, responseHeaders });
  chrome.webRequest.onCompleted._emit({ ...base, timeStamp: start + 60, statusCode: status, statusLine, responseHeaders, ip: '93.184.216.34', fromCache: false });
}

beforeEach(async () => {
  time = 1_700_000_000_000;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
  await open();
});

describe('network page: capturing', () => {
  it('opens for the tab its address names, listening to that tab only', () => {
    expect(document.title).toBe('Network · Example');
    expect(allByTestId('network-tab-option').map((option) => option.textContent)).toEqual(['Example']);
    expect(byTestId('network-tab').value).toBe(String(tab.id));
    expect(chrome.webRequest.onBeforeRequest.addListener).toHaveBeenCalledWith(expect.any(Function), { urls: ['<all_urls>'], tabId: tab.id }, ['requestBody']);
    expect(chrome.webRequest.onSendHeaders.addListener).toHaveBeenCalledWith(expect.any(Function), { urls: ['<all_urls>'], tabId: tab.id }, ['requestHeaders', 'extraHeaders']);
    expect(byTestId('network-empty').hidden).toBe(false);
  });

  it('lists the tab’s requests, with their status, and not other tabs’', async () => {
    request(1, { url: 'https://www.example.com/api/items?page=2' });
    request(2, { url: 'https://cdn.example.com/missing.js', type: 'script', status: 404, statusLine: 'HTTP/1.1 404 Not Found' });
    request(3, { tabId: tab.id + 100, url: 'https://elsewhere.com/x' });
    await waitFor(() => allByTestId('network-row').length === 2);
    expect(names()).toEqual(['items?page=2', 'missing.js']);
    expect(allByTestId('network-status').map((element) => element.textContent)).toEqual(['200 OK', '404 Not Found']);
    expect(allByTestId('network-row')[1].className).toContain('status-client');
    expect(allByTestId('network-cell-size')[0].textContent).toBe('1.2 kB');
    expect(byTestId('network-summary-requests').textContent).toBe('2 requests');
    expect(byTestId('network-empty').hidden).toBe(true);
    expect(byTestId('network-grid').getAttribute('aria-rowcount')).toBe('3');
    expect(page.state.records[0]).toMatchObject({ ip: '93.184.216.34', protocol: 'http/1.1', resourceSize: 1234, finished: true });
  });

  it('shows a failure in plain words and announces it', async () => {
    request(1, { url: 'https://nowhere.invalid/', error: 'net::ERR_NAME_NOT_RESOLVED' });
    await waitFor(() => allByTestId('network-status').length === 1);
    expect(byTestId('network-status').textContent).toBe('Failed');
    expect(byTestId('network-cell-status').title).toBe('The address could not be found (DNS) (net::ERR_NAME_NOT_RESOLVED)');
    await waitFor(() => byTestId('network-live').textContent !== '');
    expect(byTestId('network-live').textContent).toBe('nowhere.invalid failed: The address could not be found (DNS) (net::ERR_NAME_NOT_RESOLVED)');
  });

  it('keeps each hop of a redirect', async () => {
    const base = { requestId: '7', tabId: tab.id, method: 'GET', type: 'xmlhttprequest', frameId: 0 };
    chrome.webRequest.onBeforeRequest._emit({ ...base, url: 'https://www.example.com/old', timeStamp: time });
    chrome.webRequest.onBeforeRedirect._emit({ ...base, url: 'https://www.example.com/old', timeStamp: time + 10, statusCode: 301, redirectUrl: 'https://www.example.com/new' });
    chrome.webRequest.onBeforeRequest._emit({ ...base, url: 'https://www.example.com/new', timeStamp: time + 11 });
    await waitFor(() => allByTestId('network-row').length === 2);
    expect(page.state.records.map((record) => [record.id, record.status, record.redirectUrl])).toEqual([['7', 301, 'https://www.example.com/new'], ['7:1', 0, '']]);
  });

  it('starts again on a new page, unless the log is preserved', async () => {
    request(1);
    request(2, { url: 'https://www.example.com/', type: 'main_frame' });
    await waitFor(() => page.state.records.length === 1);
    byTestId('network-preserve').click();
    request(3, { url: 'https://www.example.com/', type: 'main_frame' });
    expect(page.state.records).toHaveLength(2);
    await wait(10);
    expect((await chrome.storage.local.get(KEY.NETWORK))[KEY.NETWORK].preserveLog).toBe(true);
  });

  it('stops and starts recording, and clears', async () => {
    byTestId('network-record').click();
    expect(byTestId('network-record').getAttribute('aria-pressed')).toBe('false');
    expect(chrome.webRequest.onBeforeRequest.removeListener).toHaveBeenCalled();
    request(1);
    expect(page.state.records).toHaveLength(0);
    key(document, 'e', { ctrlKey: true });
    expect(page.state.recording).toBe(true);
    request(2);
    expect(page.state.records).toHaveLength(1);
    byTestId('network-clear').click();
    expect(page.state.records).toHaveLength(0);
  });
});

describe('network page: the list', () => {
  beforeEach(async () => {
    request(1, { url: 'https://www.example.com/b.json', status: 200 });
    request(2, { url: 'https://www.example.com/a.json', method: 'POST', status: 500, statusLine: 'HTTP/1.1 500 Internal Server Error' });
    request(3, { url: 'https://www.example.com/c.css', type: 'stylesheet', status: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/css' }] });
    await waitFor(() => allByTestId('network-row').length === 3);
  });
  const header = (column) => allByTestId('network-column-header').find((element) => element.dataset.column === column);
  const sortButton = (column) => header(column).querySelector('[data-testid="network-sort-button"]');

  it('sorts by a column, the other way round on a second click, and by several with Shift', async () => {
    sortButton('name').click();
    await waitFor(() => names()[0] === 'a.json');
    expect(names()).toEqual(['a.json', 'b.json', 'c.css']);
    expect(header('name').getAttribute('aria-sort')).toBe('ascending');
    sortButton('name').click();
    await waitFor(() => names()[0] === 'c.css');
    expect(header('name').getAttribute('aria-sort')).toBe('descending');
    sortButton('method').click();
    sortButton('name').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    await waitFor(() => names().join() === 'b.json,c.css,a.json');
    expect(page.state.settings.sort).toEqual([{ column: 'method', descending: false }, { column: 'name', descending: false }]);
    await wait(10);
    expect((await chrome.storage.local.get(KEY.NETWORK))[KEY.NETWORK].sort).toEqual(page.state.settings.sort);
  });

  it('filters by the search box, the type chips and Errors only', async () => {
    const filter = byTestId('network-filter');
    filter.value = 'method:POST';
    filter.dispatchEvent(new Event('input'));
    await waitFor(() => names().join() === 'a.json');
    expect(byTestId('network-summary-requests').textContent).toBe('Shown: 1 / 3');
    filter.value = '-status-code:500 .json';
    filter.dispatchEvent(new Event('input'));
    await waitFor(() => names().join() === 'b.json');
    filter.value = '';
    filter.dispatchEvent(new Event('input'));
    await waitFor(() => names().length === 3);
    allByTestId('network-kind').find((chip) => chip.dataset.kind === 'stylesheet').click();
    await waitFor(() => names().join() === 'c.css');
    expect(allByTestId('network-kind').find((chip) => chip.dataset.kind === 'stylesheet').getAttribute('aria-pressed')).toBe('true');
    allByTestId('network-kind').find((chip) => chip.dataset.kind === 'all').click();
    byTestId('network-errors-only').click();
    await waitFor(() => names().join() === 'a.json');
    filter.value = '/[/';
    filter.dispatchEvent(new Event('input'));
    await waitFor(() => filter.getAttribute('aria-invalid') === 'true');
  });

  it('the type chips go with ← → (one Tab stop), stopping at the last', async () => {
    const chips = allByTestId('network-kind');
    expect(chips.filter((chip) => chip.tabIndex === 0)).toEqual([chips[0]]);
    chips[0].focus();
    chips[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(chips[1]);
    expect(chips[1].getAttribute('aria-pressed')).toBe('false');
    chips[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(chips.at(-1));
    expect(chips.at(-1).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))).toBe(true); // (the last: it stops)
    await waitFor(() => chips.at(-1).tabIndex === 0);
    expect(chips.filter((chip) => chip.tabIndex === 0)).toEqual([chips.at(-1)]);
  });

  it('moves with the arrow keys, opens with Enter, copies with Ctrl+C, closes with Escape', async () => {
    const grid = byTestId('network-grid');
    key(grid, 'ArrowDown');
    key(grid, 'ArrowDown');
    expect(grid.getAttribute('aria-activedescendant')).toBe('row-2');
    key(grid, 'c', { ctrlKey: true });
    await wait();
    expect(clipboard()).toBe('https://www.example.com/a.json');
    key(grid, 'Enter');
    expect(byTestId('network-detail').hidden).toBe(false);
    expect(byTestId('network-detail-title').textContent).toBe('a.json');
    key(document, 'Escape');
    expect(byTestId('network-detail').hidden).toBe(true);
  });
});

describe('network page: the detail', () => {
  beforeEach(async () => {
    request(1, {
      url: 'https://www.example.com/api/save?draft=1', method: 'POST',
      requestHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Cookie', value: 'sid=abc; theme=dark' }],
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Set-Cookie', value: 'token=1; Path=/; HttpOnly' }, { name: 'X-Request-Id', value: 'r-9' }],
      requestBody: { raw: [{ bytes: new TextEncoder().encode('{"name":"Ann"}').buffer }] },
    });
    await waitFor(() => allByTestId('network-row').length === 1);
    allByTestId('network-row')[0].click();
  });
  const detailTab = (name) => allByTestId('network-detail-tab').find((element) => element.dataset.tab === name);

  it('offers the tabs the request has', () => {
    expect(allByTestId('network-detail-tab').map((element) => element.dataset.tab)).toEqual(['headers', 'payload', 'preview', 'response', 'initiator', 'timing', 'cookies']);
    expect(detailTab('headers').getAttribute('aria-selected')).toBe('true');
  });

  it('copies the headers ticked, as lines or JSON', async () => {
    const rows = allByTestId('network-header-pair');
    const row = (name) => rows.find((element) => element.querySelector('[data-testid="network-header-name"]').textContent === name);
    row('X-Request-Id').querySelector('[data-testid="network-header-check"]').click();
    row('Cookie').querySelector('[data-testid="network-header-check"]').click();
    expect(byTestId('network-copy-selected').textContent).toBe('Copy the selected (2)');
    byTestId('network-copy-selected').click();
    await wait();
    expect(clipboard()).toBe('X-Request-Id: r-9\nCookie: sid=abc; theme=dark');
    const format = byTestId('network-copy-format');
    format.value = 'json';
    format.dispatchEvent(new Event('change'));
    byTestId('network-copy-selected').click();
    await wait();
    expect(JSON.parse(clipboard())).toEqual({ 'X-Request-Id': 'r-9', Cookie: 'sid=abc; theme=dark' });
    row('X-Request-Id').querySelector('[data-testid="network-header-value"]').click();
    await wait();
    expect(clipboard()).toBe('r-9');
    expect(byTestId('network-toast').textContent).toBe('Copied');
  });

  it('shows the payload, the cookies and the timing', () => {
    detailTab('payload').click();
    expect(byTestId('network-detail-panel').textContent).toContain('draft');
    expect(byTestId('network-json-tree')).not.toBeNull();
    detailTab('cookies').click();
    expect(allByTestId('network-cookie-row').length).toBe(3);
    detailTab('timing').click();
    expect(byTestId('network-timing-table')).not.toBeNull();
  });

  it('copies the request as a command from the Copy menu', async () => {
    byTestId('network-copy').click();
    byTestId('network-menu-copy-curl-bash').click();
    await wait();
    expect(clipboard()).toBe("curl 'https://www.example.com/api/save?draft=1' \\\n  -H 'Content-Type: application/json' \\\n  -b 'sid=abc; theme=dark' \\\n  --data-raw '{\"name\":\"Ann\"}'");
    byTestId('network-copy').click();
    byTestId('network-menu-copy-power-shell').click();
    await wait();
    expect(clipboard()).toContain("Invoke-WebRequest -UseBasicParsing -Uri 'https://www.example.com/api/save?draft=1'");
    expect(byTestId('network-menu')).toBeNull();
  });

  it('copies the properties chosen', async () => {
    page.copyAs(page.state.records[0], 'properties');
    const panel = byTestId('network-properties-panel');
    for (const box of panel.querySelectorAll('[data-testid="network-property-check"]')) if (box.checked !== ['url', 'status'].includes(box.dataset.field)) box.click();
    byTestId('network-properties-copy').click();
    await wait();
    expect(clipboard()).toBe('URL: https://www.example.com/api/save?draft=1\nStatus: 200 OK');
  });
});

describe('network page: HAR', () => {
  it('imports a HAR file, stopping the recording, and shows its responses', async () => {
    const record = Object.assign(createRecord({ requestId: 'x', url: 'https://www.example.com/data.json', type: 'xmlhttprequest', timeStamp: time }), {
      status: 200, endTime: time + 50, finished: true, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      responseBody: { text: '{"items":[1,2]}', encoding: '', mimeType: 'application/json' },
    });
    expect(await page.importHar(JSON.stringify(harLog([record])))).toBe(true);
    expect(page.state.recording).toBe(false);
    await waitFor(() => names().join() === 'data.json');
    allByTestId('network-row')[0].click();
    allByTestId('network-detail-tab').find((element) => element.dataset.tab === 'response').click();
    expect(byTestId('network-response-code').textContent).toContain('"items"');
    allByTestId('network-detail-tab').find((element) => element.dataset.tab === 'preview').click();
    expect(byTestId('network-json-tree')).not.toBeNull();
    expect(byTestId('network-replay').hidden).toBe(true);
  });

  it('refuses a file that isn’t HAR', async () => {
    expect(await page.importHar('not json')).toBe(false);
    expect(byTestId('network-toast').textContent).not.toBe('');
    expect(page.state.recording).toBe(true);
  });

  it('exports what was captured', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:har');
    URL.revokeObjectURL = vi.fn();
    const saved = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    request(1);
    page.exportHar(page.state.records);
    expect(saved.mock.contexts[0].download).toMatch(/^www\.example\.com-.*\.har$/);
    saved.mockRestore();
    const blob = URL.createObjectURL.mock.calls[0][0];
    const har = JSON.parse(await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(blob); }));
    expect(har.log.entries.map((entry) => entry.request.url)).toEqual(['https://www.example.com/api/items']);
    expect(har.log.creator.name).toBe('Windowful tabs');
  });
});
