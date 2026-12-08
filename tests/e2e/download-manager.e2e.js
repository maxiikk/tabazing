// The download manager's own downloads in real Chrome, from a local server that sends parts of a file (Range), one that
// doesn't, and one that breaks the connection halfway: a turbo download (several connections, the parts written into the
// file the browser's private storage holds, then saved) is the same file byte for byte; without ranges it is downloaded as
// usual; a broken one resumes by itself; a planned one starts on its alarm; Settings' folders by type put a page's download
// in Archives; and the page says a download finished.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServers, launch, sleep } from './helpers/harness.js';
import { Scenario, waitFor } from './helpers/scenario.js';

const DOWNLOADS = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../dist', `e2e-downloads-${process.pid}`);
const MESSAGE_DOWNLOADS = 'tabazing:downloads';
const DATA = crypto.randomBytes(3 * 1024 * 1024 + 4321);
const ETAG = '"file-v1"';

// /range/<name>: sends parts (Accept-Ranges, ETag); /plain/<name>: always the whole file; /drop/<name>: as /range/, but
// while `dropping` each answer breaks off after its first 256 KB.
const seen = { ranges: [], drops: 0 };
let dropping = false;
function fileServer() {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const [, kind] = /^\/(range|plain|drop)\//.exec(request.url) || [];
      if (!kind) { response.writeHead(404); return response.end(); }
      const type = request.url.endsWith('.zip') ? 'application/zip' : 'application/octet-stream';
      const headers = { 'content-type': type, 'cache-control': 'no-store' };
      if (kind !== 'plain') Object.assign(headers, { 'accept-ranges': 'bytes', etag: ETAG, 'last-modified': 'Mon, 01 Jan 2024 00:00:00 GMT' });
      const range = kind !== 'plain' && /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
      const ifRange = request.headers['if-range'];
      let start = 0, end = DATA.length - 1, status = 200;
      if (range && (!ifRange || ifRange === ETAG || ifRange.includes('2024'))) {
        start = Number(range[1]);
        end = range[2] ? Math.min(Number(range[2]), end) : end;
        status = 206;
        headers['content-range'] = `bytes ${start}-${end}/${DATA.length}`;
        if (kind === 'range') seen.ranges.push(`${start}-${end}`);
      }
      headers['content-length'] = end - start + 1;
      if (request.method === 'HEAD') { response.writeHead(status, headers); return response.end(); }
      response.writeHead(status, headers);
      const body = DATA.subarray(start, end + 1);
      if (kind === 'drop' && dropping) {
        seen.drops++;
        response.write(body.subarray(0, 256 * 1024));
        return setTimeout(() => request.socket.destroy(), 100);
      }
      response.end(body);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

let server, files, base, browser, extension, scenario, managerPage;
beforeAll(async () => {
  server = await startServers();
  server.serve('/archive-page', Buffer.from('<!doctype html><meta charset="utf-8"><title>Archive page</title><body><a id="pack" download>Pack</a></body>'), 'text/html; charset=utf-8');
  files = await fileServer();
  base = `http://127.0.0.1:${files.address().port}`;
  ({ browser, extension } = await launch({ downloads: DOWNLOADS }));
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
  managerPage = await browser.newPage();
  await managerPage.goto(`chrome-extension://${extension.id}/markup/download.html`);
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  files?.closeAllConnections();
  files?.close();
  for (const folder of [DOWNLOADS, `${DOWNLOADS}-profile`]) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

// Settings (the stored preferences) changed as the Settings page would.
const preferences = (changes) => extension.run(async (patch) => {
  const { prefs = {} } = await chrome.storage.local.get('prefs');
  await chrome.storage.local.set({ prefs: { ...prefs, ...patch } });
}, changes).then(() => sleep(300));
// The download page's message to the background (it is the page the background takes them from).
const ask = (message) => managerPage.evaluate((type, sent) => chrome.runtime.sendMessage({ type, ...sent }), MESSAGE_DOWNLOADS, message);
// The browser's download whose file name ends so, once it is complete: its path.
const finished = (ending, timeout = 30_000) => waitFor(() => extension.run((end) => chrome.downloads.search({ orderBy: ['-startTime'] })
  .then((items) => { const item = items.find((candidate) => candidate.filename.replace(/\\/g, '/').endsWith(end)); return item && item.state === 'complete' ? item.filename : null; }), ending), { timeout });
const sameFile = (file) => fs.readFileSync(file).equals(DATA);

describe('the download manager in real Chrome', () => {
  it('turbo: several connections at once, the parts put together into the same file byte for byte', async () => {
    await preferences({ downloadTurboMinSize: 0, downloadTurboConnections: 4, downloadFolders: 'off' });
    seen.ranges.length = 0;
    expect(await ask({ action: 'add', download: { url: `${base}/range/turbo.bin`, filename: 'turbo.bin', turbo: true } })).toMatchObject({ ok: true, turbo: expect.any(String) });
    const file = await finished('/turbo.bin');
    expect(file).toBeTruthy();
    expect(sameFile(file)).toBe(true);
    expect(new Set(seen.ranges).size).toBeGreaterThan(1); // (more than one part asked for)
    // Done: the turbo download is forgotten, its file in the private storage deleted.
    expect(await waitFor(() => extension.run(() => chrome.storage.local.get('turboJobs').then((stored) => (stored.turboJobs || []).length === 0)))).toBe(true);
  }, 60_000);

  it('turbo on a server that sends no parts: downloaded as usual', async () => {
    await preferences({ downloadTurboMinSize: 0, downloadFolders: 'off' });
    expect(await ask({ action: 'add', download: { url: `${base}/plain/plain.bin`, filename: 'plain.bin', turbo: true } })).toMatchObject({ ok: true });
    const file = await finished('/plain.bin');
    expect(file).toBeTruthy();
    expect(sameFile(file)).toBe(true);
    const item = await extension.run(() => chrome.downloads.search({ orderBy: ['-startTime'] }).then((items) => items.find((candidate) => candidate.filename.endsWith('plain.bin'))));
    expect(item.url).toMatch(/\/plain\/plain\.bin$/); // (the browser's own download of it, not a turbo file)
  }, 60_000);

  it('a download the connection broke goes on by itself, and the file is whole', async () => {
    await preferences({ downloadAutoResume: true, downloadRetryLimit: 10, downloadFolders: 'off' });
    dropping = true;
    seen.drops = 0;
    expect(await ask({ action: 'add', download: { url: `${base}/drop/broken.bin`, filename: 'broken.bin' } })).toMatchObject({ ok: true });
    // Chrome gives up after its own few tries; auto-resume takes it from there (Chrome no longer resumes it without a click
    // then: it starts again from the beginning).
    const waiting = await waitFor(() => extension.run(() => chrome.storage.local.get('downloadRetries').then((stored) => Object.keys(stored.downloadRetries || {}).length > 0)), { timeout: 30_000 });
    expect(waiting).toBe(true);
    dropping = false;
    const file = await waitFor(() => extension.run((ending) => chrome.downloads.search({ state: 'complete' })
      .then((items) => (items.find((item) => item.url.endsWith(ending)) || {}).filename || null), '/drop/broken.bin'), { timeout: 60_000 });
    expect(file).toBeTruthy();
    expect(seen.drops).toBeGreaterThan(0);
    expect(sameFile(file)).toBe(true);
    expect(await waitFor(() => extension.run(() => chrome.storage.local.get('downloadRetries').then((stored) => Object.keys(stored.downloadRetries || {}).length === 0)))).toBe(true);
  }, 120_000);

  it('a planned download starts on its alarm', async () => {
    await preferences({ downloadWindow: false, downloadFolders: 'off' });
    const at = Date.now() + 4000;
    const answer = await ask({ action: 'plan-add', entry: { url: `${base}/plain/planned.bin`, filename: 'planned.bin', at } });
    expect(answer).toMatchObject({ ok: true, id: expect.any(String) });
    const alarm = await extension.run(() => chrome.alarms.get('tabazing:download-plan'));
    expect(Math.abs(alarm.scheduledTime - at)).toBeLessThan(1500);
    expect(await extension.run(() => chrome.downloads.search({}).then((items) => items.some((item) => item.filename.endsWith('planned.bin'))))).toBe(false);
    const file = await finished('/planned.bin', 40_000);
    expect(file).toBeTruthy();
    expect(sameFile(file)).toBe(true);
    expect(await extension.run(() => chrome.storage.local.get('downloadPlan').then((stored) => stored.downloadPlan.entries.length))).toBe(0); // (once: done)
  }, 60_000);

  it('folders by type: a page’s archive saved in Archives, and the page says it finished', async () => {
    await sleep(1500); // (the notes about the downloads before are said, or not, by then)
    await preferences({ downloadFolders: 'type', downloadToast: true, downloadToastScope: 'all', downloadToastEvents: ['finished'] });
    const page = await browser.newPage();
    await page.goto(server.main + '/archive-page');
    await page.bringToFront();
    await page.evaluate((url) => { const link = document.getElementById('pack'); link.href = url; link.click(); }, `${base}/plain/pack.zip`);
    const file = await finished('/Archives/pack.zip');
    expect(file).toBeTruthy();
    expect(sameFile(file)).toBe(true);
    // The note on the page (in its closed shadow root: read through the DevTools protocol, which sees into it).
    const session = await page.createCDPSession();
    const noteText = async () => {
      const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
      let text = null;
      const walk = (node) => {
        const attributes = node.attributes || [];
        for (let i = 0; i < attributes.length; i += 2) {
          if (attributes[i] === 'data-testid' && attributes[i + 1] === 'download-toast-text') text = (node.children || []).map((child) => child.nodeValue || '').join('');
        }
        for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) walk(child);
      };
      walk(root);
      return text;
    };
    const text = await waitFor(noteText, { timeout: 10_000 });
    expect(text).toContain('pack.zip');
    await session.detach();
    await page.close();
  }, 60_000);
});
