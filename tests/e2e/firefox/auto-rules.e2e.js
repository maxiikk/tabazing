// Download gallery… and an automatic download rule in real Firefox, where the crawl reads its pages in the background page
// itself (Chrome: its offscreen document) and the rule's watcher is registered through scripting: a three-page gallery
// with rel="next" collected, and a rule on the local site downloading only the large picture, once.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchFirefox, sleep } from '../helpers/firefox.js';
import { waitFor } from '../helpers/scenario.js';
import { png } from '../helpers/png.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DOWNLOADS = path.resolve(HERE, '../../../dist', `e2e-firefox-auto-rules-${process.pid}`);
const files = new Map([
  ['/big.png', png(1600, 10, () => [200, 40, 40, 255])],
  ['/small.png', png(100, 10, () => [40, 200, 40, 255])],
  ...[1, 2, 3].map((page) => [`/full/${page}.png`, png(30 + page, 10, () => [40, 40, 200, 255])]),
  ...[1, 2, 3].map((page) => [`/thumb/${page}.png`, png(4, 4, () => [0, 0, 0, 255])]),
]);
const pages = new Map([
  ['/feed', '<title>Feed</title><img src="/big.png" alt=""><img src="/small.png" alt="">'],
  ...[1, 2, 3].map((page) => [`/gallery/${page}`, `<title>Gallery ${page}</title>${page < 3 ? `<link rel="next" href="/gallery/${page + 1}">` : ''}<a href="/full/${page}.png"><img src="/thumb/${page}.png" alt=""></a>`]),
]);
let browser, extension, site, base;

beforeAll(async () => {
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  ({ browser, extension } = await launchFirefox({ preferences: {
    'browser.download.folderList': 2, 'browser.download.dir': DOWNLOADS, 'browser.download.useDownloadDir': true, 'browser.download.always_ask_before_handling_new_types': false,
  } }));
  site = await new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const page = pages.get(request.url);
      if (page) { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return response.end(`<!doctype html><meta charset="utf-8">${page}`); }
      const body = files.get(request.url);
      if (!body) { response.writeHead(404); return response.end(); }
      response.writeHead(200, { 'content-type': 'image/png', 'content-length': body.length });
      response.end(request.method === 'HEAD' ? undefined : body);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
  base = `http://127.0.0.1:${site.address().port}`;
  await extension.setPreferences({ downloadFolders: 'off', downloadToast: false });
}, 120_000);
afterAll(async () => {
  await browser?.close();
  site?.closeAllConnections();
  site?.close();
  fs.rmSync(DOWNLOADS, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const ask = (type, message) => extension.run((kind, sent) => chrome.runtime.sendMessage({ type: kind, ...sent }), type, message);
const downloaded = (url) => extension.run((wanted) => chrome.downloads.search({}).then((items) => items.filter((item) => item.url === wanted).map((item) => item.state)), url);

describe('Download gallery… and auto rules in Firefox', () => {
  it('crawls a gallery’s Next pages, read in the background page, the full-size pictures collected', async () => {
    const answer = await ask('tabazing:gallery', { action: 'start', mode: 'pages', start: `${base}/gallery/1`, options: { delay: 0 } });
    expect(answer).toMatchObject({ ok: true });
    const job = await waitFor(async () => { const { job: found } = await ask('tabazing:gallery', { action: 'get', id: answer.id }); return found && found.status !== 'running' ? found : null; }, { timeout: 30_000 });
    expect(job.items.map((item) => item.url)).toEqual([1, 2, 3].map((page) => `${base}/full/${page}.png`));
    expect(job).toMatchObject({ pages: 3, reason: 'end', errors: 0 });
  }, 60_000);

  it('a rule on the site downloads only the large picture, and not again after a reload', async () => {
    const saved = await ask('tabazing:auto-rules', { action: 'save', rule: { name: 'Large', host: '127.0.0.1', collect: ['images'], conditions: { minWidth: 1000 }, when: 'load' } });
    expect(saved).toMatchObject({ ok: true });
    expect(await waitFor(() => extension.run(() => chrome.scripting.getRegisteredContentScripts().then((scripts) => scripts.some((script) => script.id === 'tabazing-auto-rules'))))).toBe(true);
    const page = await browser.newPage();
    await page.goto(`${base}/feed`);
    expect(await waitFor(async () => (await downloaded(`${base}/big.png`)).includes('complete'), { timeout: 20_000 })).toBe(true);
    await page.reload();
    await sleep(3000);
    expect(await downloaded(`${base}/big.png`)).toHaveLength(1);
    expect(await downloaded(`${base}/small.png`)).toHaveLength(0);
    await page.close();
  }, 60_000);
});
