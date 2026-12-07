// Request rules in real Firefox, on a local server: a rule blocks a page's script, another sends one to another address, a
// third adds a response header the page reads through fetch; a mock answers a fetch and an XMLHttpRequest with its own body
// and type. Firefox's declarativeNetRequest won't send a request to the data: address a mock answers with: there the mock is
// an "allow" rule of its rank, and webRequest answers (utils/request-rules-sync.js), so a rule above a mock still wins, a mock
// above another rule wins, and a mock is counted when it answers.
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServers } from '../helpers/harness.js';
import { launchFirefox, ORIGIN } from '../helpers/firefox.js';

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Request rules fixture</title>
<script src="/rules/analytics.js"></script><script src="/rules/app.3f2a.js"></script></head><body><h1>Request rules</h1></body></html>`;
const MOCK_BODY = '{"from":"mock","word":"καλημέρα"}';

let servers, browser, extension;
const pages = [];
const poll = (check, timeout = 15000) => expect.poll(check, { timeout, interval: 150 });
beforeAll(async () => {
  servers = await startServers();
  const serve = (path, text, type) => servers.serve(path, Buffer.from(text), type, { 'cache-control': 'no-store' });
  serve('/rules/page', PAGE, 'text/html; charset=utf-8');
  serve('/rules/analytics.js', 'window.analyticsRan = true;', 'text/javascript');
  serve('/rules/app.3f2a.js', 'window.app = "production";', 'text/javascript');
  serve('/rules/local-app.js', 'window.app = "local";', 'text/javascript');
  serve('/rules/api.json', JSON.stringify({ from: 'server' }), 'application/json');
  ({ browser, extension } = await launchFirefox());
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });
afterEach(async () => {
  while (pages.length) await pages.pop().close().catch(() => {});
  await extension.run(() => chrome.storage.local.remove('requestRules'));
  await poll(() => extension.run(() => chrome.declarativeNetRequest.getDynamicRules().then((rules) => rules.length))).toBe(0);
});

const rule = (fields) => ({ name: 'Rule', enabled: true, action: 'block', match: 'filter', filter: '', types: [], domains: [], methods: [], tabId: null, redirect: '', mockType: 'application/json', mockBody: '', headers: [], created: 1, updated: 1, ...fields });
async function saveRules(rules) {
  await extension.run((rules) => chrome.storage.local.set({ requestRules: { paused: false, rules } }), rules.map((fields, i) => rule({ id: `rule${i}`, ...fields })));
  await poll(() => extension.run(() => chrome.declarativeNetRequest.getDynamicRules().then((rules) => rules.length))).toBe(rules.filter((fields) => fields.enabled !== false).length);
}
const errors = () => extension.run(() => chrome.storage.session.get('requestRuleErrors').then((stored) => stored.requestRuleErrors || {}));
async function openPage(address = '/rules/page') {
  const page = await browser.newPage();
  pages.push(page);
  await page.goto(servers.main + address);
  return page;
}
const fetched = (page, path) => page.evaluate(async (path) => {
  try { const response = await fetch(path, { cache: 'no-store' }); return { status: response.status, type: response.headers.get('content-type'), body: await response.text() }; } catch (error) { return { error: String(error) }; }
}, path);
const requested = (page, path) => page.evaluate((path) => new Promise((resolve) => {
  const request = new XMLHttpRequest();
  request.open('GET', path);
  request.onload = () => resolve({ status: request.status, type: request.getResponseHeader('content-type'), body: request.responseText });
  request.onerror = () => resolve({ error: 'failed' });
  request.send();
}), path);
const MOCKED = { status: 200, type: 'application/json;charset=utf-8', body: MOCK_BODY };

it('a block, a redirect to another address, a header added to responses and a mock answering a fetch and a request', async () => {
  await saveRules([
    { name: 'Analytics', filter: '/rules/analytics.js', types: ['script'] },
    { name: 'Local app', action: 'redirect', filter: '/rules/app.*.js', redirect: `${servers.main}/rules/local-app.js`, types: ['script'] },
    { name: 'Header', action: 'headers', filter: '/rules/api.json', headers: [{ target: 'response', operation: 'set', header: 'X-Windowful', value: 'on' }, { target: 'response', operation: 'set', header: 'Access-Control-Expose-Headers', value: 'X-Windowful' }] },
    { name: 'Mock', action: 'mock', filter: '/rules/mock', mockType: 'application/json', mockBody: MOCK_BODY, types: ['xhr'] },
  ]);
  expect(await errors()).toEqual({});
  const page = await openPage();
  expect(await page.evaluate(() => ({ analytics: !!window.analyticsRan, app: window.app }))).toEqual({ analytics: false, app: 'local' });
  expect(await page.evaluate(async () => { const response = await fetch('/rules/api.json', { cache: 'no-store' }); return [response.headers.get('x-windowful'), (await response.json()).from]; })).toEqual(['on', 'server']);
  expect(await fetched(page, '/rules/mock')).toEqual(MOCKED);
  expect(await requested(page, '/rules/mock?second')).toEqual(MOCKED);
  await poll(() => extension.run(() => chrome.storage.session.get('requestRuleHits').then((stored) => stored.requestRuleHits?.rule3?.count))).toBe(2);
});

it('a mock ranks among the other rules as it is listed: one above it wins, it wins over one below it', async () => {
  await saveRules([
    { name: 'Block first', filter: '/rules/first' },
    { name: 'Mock', action: 'mock', filter: '/rules/', mockType: 'text/plain', mockBody: 'mocked' },
    { name: 'Block after', filter: '/rules/after' },
  ]);
  const page = await openPage('/p/ranks');
  expect(await fetched(page, '/rules/first')).toMatchObject({ error: expect.any(String) });
  expect(await fetched(page, '/rules/after')).toEqual({ status: 200, type: 'text/plain;charset=utf-8', body: 'mocked' });
  expect(await fetched(page, '/p/other')).toMatchObject({ status: 200, type: 'text/html; charset=utf-8' });
});

it('a mock turned off answers no more, and answers again once turned on', async () => {
  await saveRules([{ name: 'Mock', action: 'mock', filter: '/rules/mock', mockBody: MOCK_BODY }]);
  const page = await openPage('/p/toggled');
  expect(await fetched(page, '/rules/mock')).toEqual(MOCKED);
  await saveRules([{ name: 'Mock', action: 'mock', filter: '/rules/mock', mockBody: MOCK_BODY, enabled: false }]);
  await poll(() => fetched(page, '/rules/mock')).toMatchObject({ status: 404 });
  await saveRules([{ name: 'Mock', action: 'mock', filter: '/rules/mock', mockBody: MOCK_BODY }]);
  await poll(() => fetched(page, '/rules/mock')).toEqual(MOCKED);
});

it('the Request rules page takes a mock: Firefox is asked for what it is given, an “allow” rule', async () => {
  const url = `${ORIGIN}/markup/request-rules.html`;
  await extension.run((url) => chrome.tabs.create({ url }), url);
  let manager = null;
  await poll(async () => {
    for (const candidate of await browser.pages()) {
      if (candidate !== extension.page && await candidate.evaluate((url) => location.href === url && document.readyState === 'complete', url).catch(() => false)) manager = candidate;
    }
    return !!manager;
  }).toBe(true); // (puppeteer lists the extension's pages as about:blank)
  pages.push(manager);
  const check = (rule) => manager.evaluate((rule) => chrome.runtime.sendMessage({ type: 'tabazing:request-rules', action: 'validate', rule }), rule);
  expect(await check(rule({ action: 'mock', filter: '/rules/mock', mockBody: MOCK_BODY }))).toEqual({ problems: [], message: '' });
  expect(await check(rule({ action: 'mock', match: 'regex', filter: '(unclosed', mockBody: MOCK_BODY }))).toMatchObject({ problems: [expect.objectContaining({ field: 'filter' })] });
});
