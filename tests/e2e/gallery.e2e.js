// Download gallery… and the automatic download rules in real Chrome, from a local server: three galleries of three pages (one
// with <link rel="next">, one with ?page=N links only, one whose Next link says "Επόμενη") crawled in the background (each
// page fetched and read in the offscreen document, never opened in a tab), the full-size pictures behind the thumbnails
// collected and saved as one ZIP; a numbered pattern whose missing files are skipped after HEAD requests; and an auto rule
// on the local site that downloads only the large pictures, those the page had and those added later, never twice.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from './helpers/harness.js';
import { Scenario, waitFor, clickFor, closeShown } from './helpers/scenario.js';
import { png } from './helpers/png.js';

const DOWNLOADS = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../dist', `e2e-downloads-${process.pid}`);
const MESSAGE_GALLERY = 'tabazing:gallery';
const MESSAGE_AUTO_RULES = 'tabazing:auto-rules';

// Each picture its own bytes (its width and colour), the thumbnails small ones.
const files = new Map();
let shade = 0;
const picture = (address, width, height = 20) => { shade += 23; files.set(address, png(width, height, () => [shade % 256, 90, 160, 255])); };
for (const gallery of ['rel', 'list', 'el']) {
  for (let page = 1; page <= 3; page++) {
    for (const letter of ['a', 'b']) {
      picture(`/full/${gallery}-${page}-${letter}.png`, 60 + page, 40);
      picture(`/thumb/${gallery}-${page}-${letter}.png`, 6);
    }
  }
}
for (const number of [1, 2, 4, 6]) picture(`/seq/img${number}.png`, 10 + number); // (3 and 5 are missing)
for (const number of [1, 2]) { picture(`/big/${number}.png`, 1600); picture(`/small/${number}.png`, 200); }

const html = (title, body, head = '') => `<!doctype html><meta charset="utf-8"><title>${title}</title>${head}<body>${body}</body>`;
const thumbs = (gallery, page) => ['a', 'b'].map((letter) => `<a href="/full/${gallery}-${page}-${letter}.png"><img src="/thumb/${gallery}-${page}-${letter}.png" width="60" height="40" alt=""></a>`).join('');
function pageOf(url) {
  const [pathname, query = ''] = url.split('?');
  let match = /^\/rel\/([1-3])$/.exec(pathname);
  if (match) {
    const page = Number(match[1]);
    return html(`Rel gallery ${page}`, thumbs('rel', page), page < 3 ? `<link rel="next" href="/rel/${page + 1}">` : '');
  }
  if (pathname === '/list') {
    const page = Number(new URLSearchParams(query).get('page') || 1);
    if (page > 3) return html('List gallery', '<p>Nothing here.</p>');
    const numbers = [1, 2, 3].map((number) => `<a href="/list?page=${number}">${number}</a>`).join(' ');
    return html(`List gallery ${page}`, `${thumbs('list', page)}<nav>${numbers}</nav>`);
  }
  match = /^\/el\/([1-3])$/.exec(pathname);
  if (match) {
    const page = Number(match[1]);
    return html(`Συλλογή ${page}`, `${thumbs('el', page)}${page < 3 ? `<p><a href="/el/${page + 1}">Επόμενη</a></p>` : ''}`);
  }
  if (pathname === '/feed') return html('Feed', '<h1>Feed</h1><img src="/big/1.png" alt=""><img src="/small/1.png" alt="">');
  return null;
}

const requests = [];
function siteServer() {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      const page = pageOf(request.url);
      if (page !== null) {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return response.end(page);
      }
      const body = files.get(request.url.split('?')[0]);
      if (!body) { response.writeHead(404, { 'content-type': 'text/plain' }); return response.end('missing'); }
      response.writeHead(200, { 'content-type': 'image/png', 'content-length': body.length, 'cache-control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : body);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// A ZIP's files, by name (stored: no compression).
function unzipFiles(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let end = buffer.length - 22;
  while (view.getUint32(end, true) !== 0x06054b50) end--;
  const found = new Map();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    const size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true), extraLength = view.getUint16(at + 30, true), commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = Buffer.from(buffer.subarray(at + 46, at + 46 + nameLength)).toString('utf8');
    const data = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    found.set(name, Buffer.from(buffer.subarray(data, data + size)));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return found;
}

let site, base, browser, extension, scenario, extensionPage;
beforeAll(async () => {
  site = await siteServer();
  base = `http://127.0.0.1:${site.address().port}`;
  ({ browser, extension } = await launch({ downloads: DOWNLOADS }));
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  scenario = new Scenario({ browser, extension, server: { main: base } });
  await scenario.skipFirstRun();
  await extension.run(async () => {
    const { prefs = {} } = await chrome.storage.local.get('prefs');
    await chrome.storage.local.set({ prefs: { ...prefs, downloadFolders: 'off', downloadToast: false } });
  });
  extensionPage = await extension.extensionPage();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  site?.closeAllConnections();
  site?.close();
  for (const folder of [DOWNLOADS, `${DOWNLOADS}-profile`]) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

// A message to the background, as the switcher sends it (from the extension's own page).
const ask = (type, message) => extensionPage.evaluate((kind, sent) => chrome.runtime.sendMessage({ type: kind, ...sent }), type, message);
// A crawl started and waited for: its job once it ended.
async function crawl(start) {
  const answer = await ask(MESSAGE_GALLERY, { action: 'start', mode: 'pages', start, options: { delay: 0, maxPages: 20 } });
  expect(answer).toMatchObject({ ok: true, id: expect.any(String) });
  return waitFor(async () => { const { job } = await ask(MESSAGE_GALLERY, { action: 'get', id: answer.id }); return job && job.status !== 'running' ? job : null; }, { timeout: 30_000 });
}
const fullPictures = (gallery) => [1, 2, 3].flatMap((page) => ['a', 'b'].map((letter) => `${base}/full/${gallery}-${page}-${letter}.png`));
const downloadsOf = () => extension.run(() => chrome.downloads.search({}).then((items) => items.map(({ url, filename, state }) => ({ url, filename, state }))));
const set = (frame, testid, value, event = 'input') => frame.evaluate((id, text, kind) => {
  const element = document.querySelector(`[data-testid="${id}"]`);
  element.value = text;
  element.dispatchEvent(new Event(kind, { bubbles: true }));
}, testid, value, event);
const click = (frame, testid) => frame.evaluate((id) => { document.querySelector(`[data-testid="${id}"]`).click(); }, testid);
async function openGallery(address) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(address);
  const frame = await scenario.openSwitcher(page);
  expect(await clickFor(() => frame.$('[data-testid="downloads-button"]'), () => frame.$('[data-testid="downloads-popover"]'))).toBeTruthy();
  await click(frame, 'downloads-more');
  const opened = await waitFor(() => frame.evaluate(() => {
    const item = [...document.querySelectorAll('[data-testid="menu-item"]')].find((entry) => entry.textContent.includes('Download gallery'));
    if (item) item.click();
    return !!document.querySelector('[data-testid="gallery-view"]');
  }));
  expect(opened).toBe(true);
  return { page, frame };
}
// The review once its crawl ended: the addresses of its rows.
const reviewed = (frame) => waitFor(() => frame.evaluate(() => {
  const stop = document.querySelector('[data-testid="gallery-stop"]');
  if (!document.querySelector('[data-testid="gallery-review"]') || !stop || !stop.hidden) return null;
  return [...document.querySelectorAll('[data-testid="gallery-row-name"]')].map((name) => name.title);
}), { timeout: 30_000 });

describe('Download gallery…', () => {
  it('follows <link rel="next"> through three pages, collects the full-size pictures behind the thumbnails, and saves them as one ZIP', async () => {
    const { page, frame } = await openGallery(`${base}/rel/1`);
    expect(await frame.evaluate(() => document.querySelector('[data-testid="gallery-start"]').value)).toBe(`${base}/rel/1`);
    await set(frame, 'gallery-delay', '0');
    const before = requests.length;
    await click(frame, 'gallery-go');
    const addresses = await reviewed(frame);
    expect(addresses).toEqual(fullPictures('rel'));
    expect(requests.slice(before).filter((line) => /^GET \/rel\//.test(line)).sort()).toEqual(['GET /rel/2', 'GET /rel/3', 'GET /rel/1'].sort());
    expect(await frame.evaluate(() => document.querySelector('[data-testid="gallery-progress"]').textContent)).toMatch(/3/);
    // (only one tab: the pages were fetched, not opened)
    expect((await scenario.tabs()).filter((tab) => tab.url.includes('/rel/'))).toHaveLength(1);
    expect(await waitFor(() => frame.evaluate(() => !document.querySelector('[data-testid="gallery-zip"]').disabled))).toBe(true);
    const known = new Set((await downloadsOf()).map((item) => item.filename));
    await click(frame, 'gallery-zip');
    const file = await waitFor(async () => (await downloadsOf()).find((item) => item.state === 'complete' && item.filename.endsWith('.zip') && !known.has(item.filename))?.filename, { timeout: 40_000 });
    expect(file).toBeTruthy();
    const zipped = unzipFiles(new Uint8Array(fs.readFileSync(file)));
    expect(zipped.size).toBe(6);
    expect([...zipped.keys()].every((name) => /^p0[1-3]-00[1-6]\.png$/.test(name))).toBe(true);
    const wanted = fullPictures('rel').map((address) => files.get(new URL(address).pathname));
    for (const body of zipped.values()) expect(wanted.some((picture) => picture.equals(body))).toBe(true);
    expect(new Set([...zipped.values()].map((body) => body.toString('base64'))).size).toBe(6);
    await closeShown(frame);
    await page.close();
  }, 90_000);

  it('follows ?page=N links without rel="next", and a Next link that says "Επόμενη"', async () => {
    const listed = await crawl(`${base}/list`);
    expect(listed.items.map((item) => item.url)).toEqual(fullPictures('list'));
    expect(listed.items.map((item) => item.page)).toEqual([1, 1, 2, 2, 3, 3]);
    expect(listed.errors).toBe(0);
    const greek = await crawl(`${base}/el/1`);
    expect(greek.items.map((item) => item.url)).toEqual(fullPictures('el'));
    expect(greek).toMatchObject({ pages: 3, reason: 'end', title: 'Συλλογή 1' });
  }, 60_000);

  it('a numbered pattern: a live preview, HEAD requests first, the missing files left out', async () => {
    const { page, frame } = await openGallery(`${base}/rel/1`);
    await set(frame, 'gallery-mode', 'pattern', 'change');
    await set(frame, 'gallery-pattern', `${base}/seq/img[1-6].png`);
    const preview = await frame.evaluate(() => ({
      count: document.querySelector('[data-testid="gallery-preview-count"]').textContent,
      urls: [...document.querySelectorAll('[data-testid="gallery-preview-url"]')].map((line) => line.textContent),
    }));
    expect(preview.count).toMatch(/6/);
    expect(preview.urls[0]).toBe(`${base}/seq/img1.png`);
    expect(preview.urls.at(-1)).toBe(`${base}/seq/img6.png`);
    expect(await frame.evaluate(() => document.querySelector('[data-testid="gallery-check"]').checked)).toBe(true);
    const before = requests.length;
    await click(frame, 'gallery-go');
    const addresses = await reviewed(frame);
    expect(addresses).toEqual([1, 2, 4, 6].map((number) => `${base}/seq/img${number}.png`));
    const asked = requests.slice(before).filter((line) => line.includes('/seq/'));
    expect(asked.filter((line) => line.startsWith('HEAD ')).length).toBeGreaterThanOrEqual(6);
    expect(asked.some((line) => line.startsWith('GET /seq/img3') || line.startsWith('GET /seq/img5'))).toBe(false);
    await closeShown(frame);
    await page.close();
  }, 60_000);
});

describe('automatic download rules', () => {
  it('downloads only the large pictures of the site, those it had and those added later, and none twice after a reload', async () => {
    const saved = await ask(MESSAGE_AUTO_RULES, { action: 'save', rule: { name: 'Large pictures', host: '127.0.0.1', collect: ['images'], conditions: { minWidth: 1000 }, when: 'new' } });
    expect(saved).toMatchObject({ ok: true, id: expect.any(String) });
    expect(await waitFor(() => extension.run(() => chrome.scripting.getRegisteredContentScripts().then((scripts) => scripts.some((script) => script.id === 'tabazing-auto-rules'))))).toBe(true);
    const page = await browser.newPage();
    await page.goto(`${base}/feed`);
    const downloaded = (name) => downloadsOf().then((items) => items.filter((item) => item.url === `${base}${name}`));
    expect(await waitFor(async () => (await downloaded('/big/1.png')).some((item) => item.state === 'complete'), { timeout: 20_000 })).toBe(true);
    await page.evaluate(() => {
      for (const name of ['/big/2.png', '/small/2.png']) { const image = document.createElement('img'); image.src = name; document.body.append(image); }
    });
    expect(await waitFor(async () => (await downloaded('/big/2.png')).some((item) => item.state === 'complete'), { timeout: 20_000 })).toBe(true);
    await page.reload();
    await sleep(4000);
    expect(await downloaded('/big/1.png')).toHaveLength(1);
    expect(await downloaded('/big/2.png')).toHaveLength(1);
    expect(await downloaded('/small/1.png')).toHaveLength(0);
    expect(await downloaded('/small/2.png')).toHaveLength(0);
    const listed = await ask(MESSAGE_AUTO_RULES, { action: 'list' });
    expect(listed.stats[saved.id]).toMatchObject({ count: 2, last: expect.any(Number) });
    await page.close();
  }, 90_000);
});
