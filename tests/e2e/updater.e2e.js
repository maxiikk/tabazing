// The updater in real Chrome, against a server on this computer that stands in for GitHub (its manifest.json with an ETag,
// its CHANGELOG.md; the address kept as storage's KEY.UPDATE_SOURCE, which only a local address may be): the notice at the
// first switcher open since the browser started, not at the next; "Skip this version" and "Remind me later"; Settings ->
// Version (a look as it shows, the newer version's notes, "Update now"); and the progress dialog, which with no helper
// allowed and no folder chosen backs the data up and gives the steps by hand, saying why.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServers, launch, sleep, QUIET_MILLISECONDS } from './helpers/harness.js';
import { Scenario, waitFor, clickFor, switcherFrame, runAction } from './helpers/scenario.js';
import { translate, addDictionaries } from '../../utils/translations.js';
import EN from '../../dictionaries/en.json';
import { ROOT } from '../../scripts/firefox.js';

addDictionaries({ en: EN });
const MANIFEST = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
const FIRST = '99.0.0';
const SECOND = '99.1.0';

// The stand-in for GitHub: `remote.version` is what its manifest.json says; `remote.served` counts the answers by status.
const remote = { version: FIRST, served: [] };
const changelog = () => `# Changelog\n\n## [Unreleased]\n\n## [${SECOND}] - 2026-12-11\n\n### Fixed\n\n- The second fix\n\n## [${FIRST}] - 2026-12-10\n\n### Added\n\n- A brand new thing\n\n## [${MANIFEST.version}] - 2026-12-09\n\n### Added\n\n- What is installed\n`;
function startRemote() {
  const server = http.createServer((request, response) => {
    const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-cache' };
    const path = request.url.split('?')[0];
    if (path === '/manifest.json') {
      const etag = `"v${remote.version}"`;
      if (request.headers['if-none-match'] === etag) { remote.served.push(304); response.writeHead(304, { ...headers, etag }); return response.end(); }
      remote.served.push(200);
      response.writeHead(200, { ...headers, etag, 'content-type': 'application/json' });
      return response.end(JSON.stringify({ ...MANIFEST, version: remote.version }));
    }
    if (path === '/CHANGELOG.md') { response.writeHead(200, { ...headers, 'content-type': 'text/markdown; charset=utf-8' }); return response.end(changelog()); }
    response.writeHead(404, headers);
    response.end();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

let server, remoteServer, browser, extension, scenario, downloads;
beforeAll(async () => {
  downloads = mkdtempSync(join(tmpdir(), 'windowful-tabs-update-'));
  [server, remoteServer] = await Promise.all([startServers(), startRemote()]);
  ({ browser, extension } = await launch({ downloads }));
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
  await extension.run((base) => chrome.storage.local.set({ updateSource: base }), `http://127.0.0.1:${remoteServer.address().port}`);
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (remoteServer) { remoteServer.closeAllConnections(); await new Promise((resolve) => remoteServer.close(resolve)); }
  for (const folder of [downloads, downloads && `${downloads}-profile`]) if (folder) rmSync(folder, { recursive: true, force: true });
});

const kept = () => extension.run(() => chrome.storage.local.get('update').then((stored) => stored.update || {}));
// As if the browser had just started: the next switcher open is its first.
const newSession = () => extension.run(() => chrome.storage.session.remove('updateOpened'));
const noticeTitle = (frame) => frame.evaluate(() => { const title = document.querySelector('[data-testid="update-notice-title"]'); return title ? title.textContent : ''; });
async function closeSwitcher(page) {
  await page.keyboard.press('Escape');
  expect(await scenario.switcherClosed(page)).toBe(true);
}

describe('the update notice', () => {
  it('shows at the first open since the browser started, the focus left in the search box; the toolbar icon has a dot', async () => {
    const page = await scenario.open('First');
    const frame = await scenario.openSwitcher(page);
    expect(await waitFor(() => noticeTitle(frame))).toContain(FIRST);
    expect(await frame.evaluate(() => document.activeElement && document.activeElement.dataset.testid)).toBe('search');
    expect(await frame.evaluate(() => document.querySelector('[data-testid="live-status"]').textContent)).toContain(FIRST);
    expect(remote.served).toEqual([200]);
    expect((await kept()).latest).toBe(FIRST);
    expect(await waitFor(() => extension.run(() => chrome.action.getBadgeText({}).then((text) => text.endsWith('\u2022'))))).toBe(true);
    await closeSwitcher(page);
  });

  it('not at the next open', async () => {
    const page = await scenario.ready(await scenario.pageOf('First'));
    const frame = await scenario.openSwitcher(page);
    await sleep(QUIET_MILLISECONDS);
    expect(await noticeTitle(frame)).toBe('');
    expect(remote.served).toEqual([200]); // (no look either)
    await closeSwitcher(page);
  });

  it('Skip this version: not said again for it, said for the next one (the same file unchanged: a 304)', async () => {
    await newSession();
    let page = await scenario.ready(await scenario.pageOf('First'));
    let frame = await scenario.openSwitcher(page);
    expect(await waitFor(() => noticeTitle(frame))).toContain(FIRST);
    expect(remote.served).toEqual([200, 304]);
    expect(await clickFor(() => frame.$('[data-testid="update-notice-skip"]'), async () => !(await noticeTitle(frame)))).toBe(true);
    expect(await waitFor(async () => (await kept()).skipped === FIRST)).toBe(true);
    await closeSwitcher(page);
    expect(await waitFor(() => extension.run(() => chrome.action.getBadgeText({}).then((text) => !text.endsWith('\u2022'))))).toBe(true); // (no dot for a version skipped)

    await newSession();
    page = await scenario.ready(page);
    frame = await scenario.openSwitcher(page);
    await sleep(QUIET_MILLISECONDS);
    expect(await noticeTitle(frame)).toBe('');
    await closeSwitcher(page);

    remote.version = SECOND;
    await newSession();
    page = await scenario.ready(page);
    frame = await scenario.openSwitcher(page);
    expect(await waitFor(() => noticeTitle(frame))).toContain(SECOND);
    await closeSwitcher(page);
  });

  it('Remind me later: not said again that day', async () => {
    await newSession();
    let page = await scenario.ready(await scenario.pageOf('First'));
    let frame = await scenario.openSwitcher(page);
    expect(await waitFor(() => noticeTitle(frame))).toContain(SECOND);
    expect(await clickFor(() => frame.$('[data-testid="update-notice-later"]'), async () => !(await noticeTitle(frame)))).toBe(true);
    expect(await waitFor(async () => (await kept()).snoozedUntil > Date.now() + 23 * 3600 * 1000)).toBe(true);
    await closeSwitcher(page);

    await newSession();
    page = await scenario.ready(page);
    frame = await scenario.openSwitcher(page);
    await sleep(QUIET_MILLISECONDS);
    expect(await noticeTitle(frame)).toBe('');
    await closeSwitcher(page);
  });
});

describe('Settings -> Version and the progress dialog', () => {
  it('looks as the category shows, offers “Update now” with the newer version’s notes', async () => {
    const page = await scenario.ready(await scenario.pageOf('First'));
    const frame = await scenario.openSwitcher(page);
    const looks = remote.served.length;
    await runAction(frame, page, 'settings', 'settings');
    expect(await clickFor(() => frame.$('[data-testid="settings-tab-version"]'), () => frame.evaluate(() => !document.querySelector('[data-testid="settings-panel-version"]').hidden))).toBe(true);
    const status = () => frame.evaluate(() => document.querySelector('[data-testid="settings-version-status"]').textContent);
    expect(await waitFor(async () => (await status()).includes(SECOND))).toBe(true);
    expect(remote.served.length).toBe(looks + 1);
    expect(await frame.evaluate(() => document.querySelector('[data-testid="settings-version-installed"]').textContent)).toContain(MANIFEST.version);
    expect(await frame.evaluate(() => document.querySelector('[data-testid="settings-version-update"]').disabled)).toBe(false);
    const items = () => frame.evaluate(() => [...document.querySelectorAll('[data-testid="settings-version-notes"] [data-testid="whats-new-item"]')].map((item) => item.textContent));
    expect(await waitFor(async () => (await items()).length === 2)).toBe(true);
    expect(await items()).toEqual(['The second fix', 'A brand new thing']);
    expect(await frame.evaluate((id) => document.querySelector('[data-testid="settings-update-helper-command-text"]').textContent.includes(id), extension.id)).toBe(true);
  });

  it('“Update now” with no helper allowed and no folder chosen: the data backed up, then the steps by hand and why', async () => {
    const page = await scenario.ready(await scenario.pageOf('First'));
    const frame = switcherFrame(page);
    const steps = () => frame.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid="update-step"]')].map((item) => [item.dataset.step, item.dataset.status])));
    expect(await clickFor(() => frame.$('[data-testid="settings-version-update"]'), () => frame.$('[data-testid="update-steps"]'))).toBeTruthy();
    expect(await waitFor(async () => (await steps()).manual === 'waiting')).toBe(true);
    expect(await steps()).toEqual({ check: 'done', backup: 'done', manual: 'waiting' });
    expect(await frame.evaluate(() => document.querySelector('[data-testid="update-error"]').textContent)).toBe(translate('updateError', { error: 'not-allowed' }));
    expect(await frame.evaluate(() => document.querySelector('[data-testid="update-manual-git-text"]').textContent)).toBe('git pull --ff-only');
    expect(await frame.evaluate(() => document.querySelector('[data-testid="update-versions"]').textContent)).toContain(SECOND);
    expect(await waitFor(() => readdirSync(downloads).find((name) => /^windowful-tabs-backup-.*\.zip$/.test(name)))).toBeTruthy();
    expect(await clickFor(() => frame.$('[data-testid="update-close"]'), () => frame.evaluate(() => document.querySelector('[data-testid="modal"]').hidden))).toBe(true);
  });
});
