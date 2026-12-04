// Request rules in real Chrome, on a local server: a rule blocks a page's script, another sends one to another address, a
// third adds a response header the page reads through fetch, a mock answers a fetch with its own JSON; and a tab throttled
// from the Request rules page makes its requests take longer, until it is turned off. Throttling needs the optional
// "debugger" permission, asked for from a click with a prompt a headless browser can't answer: this file loads a copy of the
// extension with it among the permissions it has from the start. With REQUEST_RULES_SHOTS set to a folder, the page is also
// photographed there (light and dark, and right to left).
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServers, launch } from './helpers/harness.js';
import { Scenario } from './helpers/scenario.js';
import { PARTS, ROOT } from '../../scripts/firefox.js';

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Request rules fixture</title>
<script src="/rules/analytics.js"></script><script src="/rules/app.3f2a.js"></script></head>
<body style="font:15px system-ui;margin:0;padding:24px"><h1>Request rules</h1><img src="/rules/logo.svg" alt=""></body></html>`;
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="#4a7"/></svg>';

let server, browser, extension, scenario, folder;
const pages = [];
const poll = (check, timeout = 15000) => expect.poll(check, { timeout, interval: 150 });
beforeAll(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'windowful-tabs-request-rules-'));
  for (const part of PARTS) cpSync(path.join(ROOT, part), path.join(folder, part), { recursive: true });
  const manifest = JSON.parse(readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
  manifest.permissions = [...manifest.permissions, 'debugger'];
  manifest.optional_permissions = (manifest.optional_permissions || []).filter((permission) => permission !== 'debugger');
  writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2));
  server = await startServers();
  const script = (text) => Buffer.from(text);
  server.serve('/rules/page', Buffer.from(PAGE), 'text/html; charset=utf-8', { 'cache-control': 'no-store' });
  server.serve('/rules/analytics.js', script('window.analyticsRan = true;'), 'text/javascript', { 'cache-control': 'no-store' });
  server.serve('/rules/app.3f2a.js', script('window.app = "production";'), 'text/javascript', { 'cache-control': 'no-store' });
  server.serve('/rules/local-app.js', script('window.app = "local";'), 'text/javascript', { 'cache-control': 'no-store' });
  server.serve('/rules/api.json', Buffer.from(JSON.stringify({ from: 'server' })), 'application/json', { 'cache-control': 'no-store' });
  server.serve('/rules/logo.svg', Buffer.from(LOGO), 'image/svg+xml');
  ({ browser, extension } = await launch({ folder }));
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (folder) rmSync(folder, { recursive: true, force: true });
});
afterEach(async () => {
  while (pages.length) await pages.pop().close().catch(() => {});
  await extension.run(() => chrome.storage.local.remove(['requestRules', 'prefs']));
  await poll(() => extension.run(() => chrome.declarativeNetRequest.getDynamicRules().then((rules) => rules.length))).toBe(0);
});

const rule = (fields) => ({ name: 'Rule', enabled: true, action: 'block', match: 'filter', filter: '', types: [], domains: [], methods: [], tabId: null, redirect: '', mockType: 'application/json', mockBody: '', headers: [], created: 1, updated: 1, ...fields });
async function saveRules(rules) {
  await extension.run((rules) => chrome.storage.local.set({ requestRules: { paused: false, rules } }), rules.map((fields, i) => rule({ id: `rule${i}`, ...fields })));
  await poll(() => extension.run(() => chrome.declarativeNetRequest.getDynamicRules().then((rules) => rules.length))).toBe(rules.filter((fields) => fields.enabled !== false).length);
}
async function openPage(address = '/rules/page') {
  const page = await browser.newPage();
  pages.push(page);
  await page.setViewport({ width: 1280, height: 860 });
  await page.goto(server.main + address);
  return page;
}
// How long the page takes to fetch something (ms).
const fetchTime = (page) => page.evaluate(async () => { const start = performance.now(); await (await fetch(`/rules/api.json?${Math.random()}`, { cache: 'no-store' })).text(); return performance.now() - start; });

it('a block, a redirect to another address, a header added to responses and a mock answering a fetch', async () => {
  await saveRules([
    { name: 'Analytics', filter: '/rules/analytics.js', types: ['script'] },
    { name: 'Local app', action: 'redirect', filter: '/rules/app.*.js', redirect: `${server.main}/rules/local-app.js`, types: ['script'] },
    { name: 'Header', action: 'headers', filter: '/rules/api.json', headers: [{ target: 'response', operation: 'set', header: 'X-Windowful', value: 'on' }, { target: 'response', operation: 'set', header: 'Access-Control-Expose-Headers', value: 'X-Windowful' }] },
    { name: 'Mock', action: 'mock', filter: '/rules/mock', mockType: 'application/json', mockBody: '{"from":"mock","word":"καλημέρα"}', types: ['xhr'] },
  ]);
  const page = await openPage();
  expect(await page.evaluate(() => ({ analytics: !!window.analyticsRan, app: window.app }))).toEqual({ analytics: false, app: 'local' });
  expect(await page.evaluate(async () => { const response = await fetch('/rules/api.json', { cache: 'no-store' }); return [response.headers.get('x-windowful'), (await response.json()).from]; })).toEqual(['on', 'server']);
  expect(await page.evaluate(async () => (await fetch('/rules/mock')).json())).toEqual({ from: 'mock', word: 'καλημέρα' });
}, 60_000);

it('a rule turned off, or every rule paused, no longer applies', async () => {
  await saveRules([{ name: 'Analytics', filter: '/rules/analytics.js' }]);
  await extension.run(() => chrome.storage.local.get('requestRules').then(({ requestRules }) => chrome.storage.local.set({ requestRules: { ...requestRules, paused: true } })));
  await poll(() => extension.run(() => chrome.declarativeNetRequest.getDynamicRules().then((rules) => rules.length))).toBe(0);
  const page = await openPage();
  expect(await page.evaluate(() => !!window.analyticsRan)).toBe(true);
}, 60_000);

it('a tab throttled from the Request rules page takes longer to load, the page says so, and Stop ends it', async () => {
  await saveRules([{ name: 'Analytics', filter: '/rules/analytics.js' }, { name: 'CORS', action: 'headers', filter: '/rules/api.json', headers: [{ target: 'response', operation: 'set', header: 'Access-Control-Allow-Origin', value: '*' }] }]);
  const page = await openPage();
  const tabId = await extension.tabId(page);
  const before = Math.min(await fetchTime(page), await fetchTime(page));
  const manager = await browser.newPage();
  pages.push(manager);
  await manager.setViewport({ width: 1280, height: 900 });
  await manager.goto(`chrome-extension://${extension.id}/markup/request-rules.html?tab=${tabId}`);
  await manager.waitForSelector('[data-testid="request-rules-recent-item"]');
  await manager.click('[data-testid="request-rules-throttle-preset-custom"]');
  await manager.evaluate(() => {
    const latency = document.querySelector('[data-testid="request-rules-throttle-latency"]');
    latency.value = '1200';
    latency.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await manager.click('[data-testid="request-rules-throttle-start"]');
  await manager.waitForSelector('[data-testid="request-rules-throttle-state"]:not([hidden])');
  expect(await manager.$eval('[data-testid="request-rules-throttle-state"]', (element) => element.textContent)).toBe('Throttled: Custom');
  expect(await extension.run(() => chrome.storage.session.get('throttling').then(({ throttling }) => Object.keys(throttling || {}).map(Number)))).toEqual([tabId]);
  const throttled = await fetchTime(page);
  expect(throttled).toBeGreaterThan(1100);
  expect(throttled).toBeGreaterThan(before + 900);
  await shots(manager, 'throttled');
  await manager.click('[data-testid="request-rules-throttle-stop"]');
  await poll(() => extension.run(() => chrome.storage.session.get('throttling').then(({ throttling }) => Object.keys(throttling || {}).length))).toBe(0);
  await manager.waitForSelector('[data-testid="request-rules-throttle-state"][hidden]');
  expect(await fetchTime(page)).toBeLessThan(900);
}, 90_000);

it('the dialog checks a rule with Chrome: a regular expression it can’t read is said next to the field', async () => {
  const manager = await browser.newPage();
  pages.push(manager);
  await manager.setViewport({ width: 1280, height: 900 });
  await manager.goto(`chrome-extension://${extension.id}/markup/request-rules.html`);
  await manager.click('[data-testid="request-rules-new"]');
  await manager.click('[data-testid="request-rules-match-regex"]');
  await manager.type('[data-testid="request-rules-filter"]', '^https://a(?=b)');
  await manager.click('[data-testid="request-rules-editor-save"]');
  await manager.waitForSelector('[data-testid="request-rules-filter-problem"]:not([hidden])');
  expect(await extension.run(() => chrome.storage.local.get('requestRules').then(({ requestRules }) => (requestRules ? requestRules.rules.length : 0)))).toBe(0);
  await manager.evaluate(() => { document.querySelector('[data-testid="request-rules-filter"]').value = ''; });
  await manager.click('[data-testid="request-rules-match-filter"]');
  await manager.type('[data-testid="request-rules-filter"]', '||ads.example^');
  await manager.click('[data-testid="request-rules-editor-save"]');
  await poll(() => extension.run(() => chrome.declarativeNetRequest.getDynamicRules().then((rules) => rules.map((item) => item.condition.urlFilter)))).toEqual(['||ads.example^']);
}, 60_000);

// The page photographed (REQUEST_RULES_SHOTS), in the light and dark themes and right to left.
async function shots(manager, name) {
  if (!process.env.REQUEST_RULES_SHOTS) return;
  for (const theme of ['dark', 'light']) {
    await extension.run((theme) => chrome.storage.local.set({ prefs: { theme } }), theme);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await manager.screenshot({ path: path.join(process.env.REQUEST_RULES_SHOTS, `request-rules-${name}-${theme}.png`), fullPage: true });
  }
  await manager.click('[data-testid="request-rules-new"]');
  await manager.click('[data-testid="request-rules-action-headers"]');
  await manager.evaluate(() => [...document.querySelectorAll('[data-testid="request-rules-header-preset"]')].find((button) => button.dataset.preset === 'cors').click());
  await manager.screenshot({ path: path.join(process.env.REQUEST_RULES_SHOTS, `request-rules-${name}-dialog.png`) });
  await manager.keyboard.press('Escape');
  await manager.evaluate(() => { document.documentElement.dir = 'rtl'; });
  await manager.screenshot({ path: path.join(process.env.REQUEST_RULES_SHOTS, `request-rules-${name}-rtl.png`), fullPage: true });
  await manager.evaluate(() => { document.documentElement.dir = 'ltr'; });
}
