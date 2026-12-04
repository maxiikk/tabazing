// Site CSS & JS in real Chrome. CSS: a rule's styles are in a page before its first frame is drawn (nothing flashes
// unstyled), come into a page already open when the rule is saved, and leave it at once, without a reload, when the rule
// is turned off; the editor (Ctrl+Alt+V, site-code.js in a closed shadow root, read here through the DevTools protocol)
// shows CSS in the page as it is typed and takes it away when the change is discarded, and Ctrl+S saves it.
// JS: Chrome for Testing runs user scripts once the extension has the "userScripts" permission and its "Allow User
// Scripts" switch is on. The permission is optional, and asking for it opens a prompt a headless browser can't answer: this
// file loads a copy of the extension with it among the permissions it has from the start, and turns the switch on as its
// details page does (chrome.developerPrivate, on chrome://extensions). A saved rule's script then runs as pages load, an
// error it throws is kept for the editor to show, and "Run now" runs the editor's script in the page at once.
// With SITE_CODE_SHOTS set to a folder, the editor and the manager are also photographed there.
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServers, launch } from './helpers/harness.js';
import { Scenario } from './helpers/scenario.js';
import { PARTS, ROOT } from '../../scripts/firefox.js';

// The page records its root's background colour in the first frames drawn, and whether they showed it (its opacity).
const FIXTURE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Site code fixture</title>
<script>window.drawn = []; const record = () => { const style = getComputedStyle(document.documentElement);
window.drawn.push({ opacity: style.opacity, background: style.backgroundColor }); if (window.drawn.length < 40) requestAnimationFrame(record); };
requestAnimationFrame(record);</script>
</head><body style="font:15px system-ui;margin:0;padding:24px"><h1>Site code</h1><p>A page to style.</p></body></html>`;

let server, browser, extension, scenario, folder;
const pages = [];
const poll = (check, timeout = 15000) => expect.poll(check, { timeout, interval: 150 });
beforeAll(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'windowful-tabs-site-code-'));
  for (const part of PARTS) cpSync(path.join(ROOT, part), path.join(folder, part), { recursive: true });
  const manifest = JSON.parse(readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
  manifest.permissions = [...manifest.permissions, 'userScripts'];
  manifest.optional_permissions = (manifest.optional_permissions || []).filter((permission) => permission !== 'userScripts');
  writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2));
  server = await startServers();
  server.serve('/site', Buffer.from(FIXTURE), 'text/html; charset=utf-8');
  server.serve('/site/other', Buffer.from(FIXTURE), 'text/html; charset=utf-8');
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
  await extension.run(() => chrome.storage.local.remove(['siteCode', 'prefs']));
  await poll(() => extension.run(() => chrome.storage.local.get('siteCss').then((stored) => (stored.siteCss || []).length))).toBe(0);
});

const rule = (fields) => ({ id: 'probe1', name: 'Probe', enabled: true, scope: 'site', target: server.main, css: '', js: '', runAt: 'document_idle', world: 'USER_SCRIPT', ...fields });
const saveRules = (rules) => extension.run((rules) => chrome.storage.local.set({ siteCode: { rules } }), rules);
const storedRules = () => extension.run(() => chrome.storage.local.get('siteCode').then((stored) => (stored.siteCode || { rules: [] }).rules));
const cssStored = () => extension.run(() => chrome.storage.local.get('siteCss').then((stored) => (stored.siteCss || []).map((entry) => entry.id)));
const registered = () => extension.run(async () => (await chrome.scripting.getRegisteredContentScripts()).map((script) => script.id));
// The background of the first frame the page showed in.
const firstShown = (page) => page.evaluate(() => (window.drawn.find((frame) => frame.opacity !== '0') || {}).background);
const background = (page) => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);

async function openPage(address = '/site') {
  const page = await browser.newPage();
  pages.push(page);
  await page.setViewport({ width: 1280, height: 860 });
  await page.goto(server.main + address);
  return scenario.ready(page);
}
async function shortcut(page) {
  await page.mouse.click(200, 820); // (the page has the keyboard)
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyV');
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
}
// `read` run on each of the tool's elements of that test id (inside its closed shadow root).
async function eachInTool(page, testid, read) {
  const session = await page.createCDPSession();
  try {
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    const found = [];
    const walk = (node) => {
      const attributes = node.attributes || [];
      for (let i = 0; i < attributes.length; i += 2) if (attributes[i] === 'data-testid' && attributes[i + 1] === testid) found.push(node.backendNodeId);
      for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) walk(child);
    };
    walk(root);
    const out = [];
    for (const backendNodeId of found) {
      const { object } = await session.send('DOM.resolveNode', { backendNodeId });
      const { result } = await session.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: read.toString(), returnByValue: true });
      out.push(result.value);
    }
    return out;
  } finally { await session.detach().catch(() => {}); }
}
const click = (page, testid) => eachInTool(page, testid, function () { this.click(); });
const shown = async (page, testid) => (await eachInTool(page, testid, function () { return !this.hidden && !!this.getClientRects().length; }))[0] === true;
const valueOf = async (page, testid) => (await eachInTool(page, testid, function () { return this.value; }))[0];
const textOf = async (page, testid) => (await eachInTool(page, testid, function () { return this.textContent; }))[0] || '';
async function typeIn(page, testid, text) {
  await eachInTool(page, testid, function () { this.focus(); });
  await page.keyboard.type(text, { delay: 5 });
}
async function shoot(page, name) {
  if (!process.env.SITE_CODE_SHOTS) return;
  await new Promise((resolve) => setTimeout(resolve, 500));
  await page.screenshot({ path: path.join(process.env.SITE_CODE_SHOTS, `site-code-${name}.png`) });
}

it('a rule’s CSS is in the page from its first frame, comes into open pages when saved and leaves them when turned off', async () => {
  const open = await openPage();
  await open.evaluate(() => { window.stayed = true; });
  expect(await background(open)).toBe('rgba(0, 0, 0, 0)');
  await saveRules([rule({ css: 'html { background-color: rgb(1, 2, 3) }' })]);
  await poll(() => registered()).toContain('site-code-css');
  await poll(() => background(open)).toBe('rgb(1, 2, 3)'); // (the open page, without a reload)

  const page = await openPage('/site/other');
  await poll(() => firstShown(page)).toBe('rgb(1, 2, 3)');

  await saveRules([rule({ enabled: false, css: 'html { background-color: rgb(1, 2, 3) }' })]);
  await poll(() => background(open)).toBe('rgba(0, 0, 0, 0)');
  await poll(() => background(page)).toBe('rgba(0, 0, 0, 0)');
  expect(await open.evaluate(() => window.stayed)).toBe(true);
  await poll(() => registered()).not.toContain('site-code-css'); // (nothing goes into pages while no rule has CSS)
});

it('the editor shows CSS in the page as it is typed, takes it away when discarded, and Ctrl+S saves it', async () => {
  const page = await openPage();
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await shortcut(page);
  await poll(() => shown(page, 'site-code-panel')).toBe(true);
  await shoot(page, 'list-empty');
  await click(page, 'site-code-new');
  await poll(() => shown(page, 'site-code-css-editor-input')).toBe(true);
  await typeIn(page, 'site-code-css-editor-input', 'html { background-color: rgb(4, 5, 6) }');
  expect(await valueOf(page, 'site-code-css-editor-input')).toBe('html { background-color: rgb(4, 5, 6) }');
  await poll(() => background(page)).toBe('rgb(4, 5, 6)');
  expect(await storedRules()).toEqual([]);

  await click(page, 'site-code-back');
  await poll(() => shown(page, 'site-code-confirm')).toBe(true);
  await click(page, 'site-code-confirm-discard');
  await poll(() => background(page)).toBe('rgba(0, 0, 0, 0)');

  await click(page, 'site-code-new');
  await typeIn(page, 'site-code-name', 'Calm');
  await typeIn(page, 'site-code-css-editor-input', 'html {\nbackground-color: rgb(7, 8, 9);\n');
  await poll(() => background(page)).toBe('rgb(7, 8, 9)');
  await shoot(page, 'editor-light');
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyS');
  await page.keyboard.up('Control');
  await poll(async () => (await storedRules()).map((saved) => [saved.name, saved.scope, saved.target, saved.enabled])).toEqual([['Calm', 'site', server.main, true]]);
  expect((await storedRules())[0].css.replace(/\s+/g, ' ')).toBe('html { background-color: rgb(7, 8, 9); }'); // (Enter indents, the brace closed as typed)
  await poll(() => textOf(page, 'site-code-toast-text')).toMatch(/Calm/);
  await poll(() => registered()).toContain('site-code-css');
  await poll(() => cssStored()).toEqual([(await storedRules())[0].id]);

  await page.reload();
  await scenario.ready(page);
  await poll(() => firstShown(page)).toBe('rgb(7, 8, 9)');
});

it('scripts, once allowed: a rule’s runs as pages load, its error is kept; Run now runs the editor’s at once', async () => {
  expect(await extension.run(() => typeof chrome.userScripts)).toBe('undefined'); // (the switch is off)
  const details = await browser.newPage();
  pages.push(details);
  await details.goto(`chrome://extensions/?id=${extension.id}`);
  await details.evaluate((id) => chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, userScriptsAccess: true }), extension.id);
  await poll(() => extension.run(() => typeof (globalThis.chrome.userScripts || {}).getScripts)).toBe('function');

  await saveRules([
    rule({ js: 'document.documentElement.dataset.siteCode = "ran";', runAt: 'document_start' }),
    rule({ id: 'probe2', name: 'Broken', js: 'const a = 1;\nmissingFunction();' }),
  ]);
  await poll(() => extension.run(async () => (await chrome.userScripts.getScripts()).map((script) => script.id).sort())).toEqual(['site-code-probe1', 'site-code-probe2']);
  const page = await openPage();
  await poll(() => page.evaluate(() => document.documentElement.dataset.siteCode)).toBe('ran');
  await poll(() => extension.run(() => chrome.storage.session.get('siteCodeErrors').then((stored) => stored.siteCodeErrors || {})))
    .toEqual({ probe2: expect.objectContaining({ message: expect.stringMatching(/missingFunction/), line: 2 }) });

  await shortcut(page);
  await poll(() => shown(page, 'site-code-panel')).toBe(true);
  await shoot(page, 'list');
  await click(page, 'site-code-new');
  await click(page, 'site-code-tab-js');
  await typeIn(page, 'site-code-js-editor-input', 'document.title = "Ran now";');
  await click(page, 'site-code-run');
  await poll(() => page.title()).toBe('Ran now');
  await shoot(page, 'editor-js');

  const manager = await browser.newPage();
  pages.push(manager);
  await manager.setViewport({ width: 1100, height: 640 });
  await manager.goto(`chrome-extension://${extension.id}/markup/site-code-manager.html`);
  const rowTexts = () => manager.$$eval('[data-testid="site-code-manager-row"]', (rows) => rows.map((row) => row.textContent));
  await poll(rowTexts).toEqual([expect.stringContaining('Probe'), expect.stringMatching(/Broken.*missingFunction/s)]);
  expect(await manager.$eval('[data-testid="site-code-manager-setup"]', (element) => element.hidden)).toBe(true);
  await shoot(manager, 'manager');
});
