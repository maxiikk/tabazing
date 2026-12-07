// Site CSS & JS in real Firefox. JS runs through Firefox's user scripts, once the extension has the optional "userScripts"
// permission (Firefox asks for nothing more than that): "Allow scripts" on the rules page asks for it, and the prompt it opens
// is answered by itself here (extensions.webextOptionalPermissionPrompts off, as a headless browser can't). A saved rule's
// script then runs as pages load, in the isolated world or the page's, and an error it throws is kept for the editor, with its
// line. CSS: a rule's styles are in a page before it is first shown (site-css.js draws a loading page see-through until it has
// read them), and leave it at once, without a reload, when the rule is turned off.
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServers } from '../helpers/harness.js';
import { launchFirefox, ORIGIN } from '../helpers/firefox.js';
import { GECKO_ID } from '../../../scripts/firefox.js';

// The page records its root's background colour and opacity in the first frames drawn, with when they were drawn.
const FIXTURE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Site code fixture</title>
<script>window.drawn = []; const record = () => { const style = getComputedStyle(document.documentElement);
window.drawn.push({ opacity: style.opacity, background: style.backgroundColor, at: performance.now() }); if (window.drawn.length < 40) requestAnimationFrame(record); };
requestAnimationFrame(record);</script>
</head><body><h1>Site code</h1></body></html>`;
const HOLD_MILLISECONDS = 1500; // site-css.js: the longest a loading page is drawn see-through

let servers, browser, extension;
const pages = [];
const poll = (check, timeout = 15000) => expect.poll(check, { timeout, interval: 150 });
beforeAll(async () => {
  servers = await startServers();
  servers.serve('/site', Buffer.from(FIXTURE), 'text/html; charset=utf-8', { 'cache-control': 'no-store' });
  ({ browser, extension } = await launchFirefox({ preferences: { 'extensions.webextOptionalPermissionPrompts': false } }));
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });
afterEach(async () => {
  while (pages.length) await pages.pop().close().catch(() => {});
  await extension.run(() => chrome.storage.local.remove('siteCode'));
  await poll(() => extension.run(() => chrome.storage.local.get('siteCss').then((stored) => (stored.siteCss || []).length))).toBe(0);
});

const rule = (fields) => ({ id: 'probe1', name: 'Probe', enabled: true, scope: 'site', target: servers.main, css: '', js: '', runAt: 'document_idle', world: 'USER_SCRIPT', ...fields });
const saveRules = (rules) => extension.run((rules) => chrome.storage.local.set({ siteCode: { rules } }), rules);
const userScripts = () => extension.run(() => chrome.userScripts.getScripts().then((scripts) => scripts.map((script) => script.id).sort()));
async function openPage(address = '/site') {
  const page = await browser.newPage();
  pages.push(page);
  await page.goto(servers.main + address);
  return page;
}
// One of the extension's pages in a tab of its own (web pages can't open it). Puppeteer lists it as about:blank: it is found
// by the address it is at.
async function extensionPage(path) {
  const url = `${ORIGIN}/${path}`;
  await extension.run((url) => chrome.tabs.create({ url }), url);
  let page = null;
  await poll(async () => {
    for (const candidate of await browser.pages()) {
      if (candidate !== extension.page && await candidate.evaluate((url) => location.href === url && document.readyState === 'complete', url).catch(() => false)) page = candidate;
    }
    return !!page;
  }).toBe(true);
  pages.push(page);
  return page;
}
// The permission as Firefox's add-ons page grants it (for the tests that don't go through "Allow scripts").
async function allowScripts() {
  await extension.inBrowserWindow(async (id) => {
    const { ExtensionPermissions } = ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
    await ExtensionPermissions.add(id, { permissions: ['userScripts'], origins: [] }, WebExtensionPolicy.getByID(id).extension);
  }, GECKO_ID);
  await poll(() => extension.run(() => chrome.permissions.contains({ permissions: ['userScripts'] }))).toBe(true);
}
const testid = (page, id, read) => page.evaluate((id, read) => { const element = document.querySelector(`[data-testid="${id}"]`); return element ? (read === 'shown' ? !element.hidden : element.textContent) : null; }, id, read);
// A real click (a user's: what permissions.request wants) on an element of the extension's page in front. Puppeteer sends no
// input to the extension's pages in Firefox: Firefox's window does, at the element's place in its tab.
async function clickInFront(page, id) {
  const { x, y } = await page.evaluate((id) => { const box = document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; }, id);
  await extension.inBrowserWindow((x, y) => {
    const box = gBrowser.selectedBrowser.getBoundingClientRect();
    for (const type of ['mousedown', 'mouseup']) window.synthesizeMouseEvent(type, box.x + x, box.y + y, { button: 0, clickCount: 1 });
  }, x, y);
}

it('“Allow scripts” on the rules page gets the permission, and scripts can run at once', async () => {
  await saveRules([rule({ js: 'document.documentElement.dataset.siteCode = "ran";' })]);
  expect(await extension.run(() => chrome.permissions.contains({ permissions: ['userScripts'] }))).toBe(false);
  const manager = await extensionPage('markup/site-code-manager.html#setup');
  await poll(() => testid(manager, 'site-code-manager-allow', 'shown')).toBe(true);
  await clickInFront(manager, 'site-code-manager-allow');
  await poll(() => extension.run(() => chrome.permissions.contains({ permissions: ['userScripts'] }))).toBe(true);
  await poll(() => testid(manager, 'site-code-manager-ready', 'shown')).toBe(true);
  expect(await testid(manager, 'site-code-manager-setup', 'shown')).toBe(false);
  await poll(userScripts).toEqual(['site-code-probe1']);
});

it('a rule’s script runs as its pages load, in the isolated world and in the page’s; an error it throws is kept with its line', async () => {
  await allowScripts();
  await saveRules([
    rule({ id: 'isolated', js: 'document.documentElement.dataset.siteCode = "isolated";' }),
    rule({ id: 'page', world: 'MAIN', runAt: 'document_start', js: 'window.fromSiteCode = typeof chrome === "undefined" || !chrome.runtime ? "page" : "extension";' }),
    rule({ id: 'failing', js: 'const value = 1;\nthrow new Error("broken on purpose");' }),
  ]);
  await poll(userScripts).toEqual(['site-code-failing', 'site-code-isolated', 'site-code-page', 'site-code-relay']);
  const page = await openPage();
  await poll(() => page.evaluate(() => [document.documentElement.dataset.siteCode, window.fromSiteCode])).toEqual(['isolated', 'page']);
  await poll(() => extension.run(() => chrome.storage.session.get('siteCodeErrors').then((stored) => stored.siteCodeErrors?.failing)))
    .toMatchObject({ rule: 'failing', message: 'broken on purpose', line: 2, url: `${servers.main}/site` });
  await saveRules([rule({ id: 'isolated', enabled: false, js: 'document.documentElement.dataset.siteCode = "isolated";' })]);
  await poll(userScripts).toEqual([]);
  const again = await openPage();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(await again.evaluate(() => document.documentElement.dataset.siteCode || null)).toBe(null);
});

it('a rule’s CSS is there when its page is first shown, and goes at once when the rule is turned off', async () => {
  const css = 'html { background: rgb(1, 2, 3) !important; }';
  await saveRules([rule({ id: 'styled', css })]);
  await poll(() => extension.run(() => chrome.storage.local.get('siteCss').then((stored) => (stored.siteCss || []).length))).toBe(1);
  const page = await openPage();
  await poll(() => page.evaluate(() => window.drawn.length)).toBeGreaterThan(5);
  const first = await page.evaluate(() => window.drawn.find((frame) => frame.opacity !== '0'));
  expect(first.background).toBe('rgb(1, 2, 3)');
  expect(first.at).toBeLessThan(HOLD_MILLISECONDS);
  await saveRules([rule({ id: 'styled', css, enabled: false })]);
  await poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).not.toBe('rgb(1, 2, 3)');
});
