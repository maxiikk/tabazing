// A live stream recorded in real Firefox, where recordings run in the background page itself (Chrome: its offscreen
// document): a local HLS playlist that grows by an Opus segment a second (fragmented MP4 made with Mediabunny in the
// extension's page), recorded from now for a few seconds, its progress kept as it goes, stopped, then saved as a file that
// plays for about as long as it was recorded.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchFirefox, sleep } from '../helpers/firefox.js';
import { waitFor } from '../helpers/scenario.js';
import { M3U8, makeMedia, inspect, fragments, livePlaylist, streamPage, streamServer, serveParts } from '../helpers/streams.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DOWNLOADS = path.resolve(HERE, '../../../dist', `e2e-firefox-streams-${process.pid}`);
const routes = new Map();
const fetched = new Set();
let browser, extension, streams, base;

beforeAll(async () => {
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  ({ browser, extension } = await launchFirefox({ preferences: {
    'browser.download.folderList': 2, 'browser.download.dir': DOWNLOADS, 'browser.download.useDownloadDir': true, 'browser.download.always_ask_before_handling_new_types': false,
  } }));
  // (as text: the test runner would rewrite a dynamic import written in a function)
  await extension.run("import(chrome.runtime.getURL('utils/vendor/mediabunny.js')).then((mediabunny) => { window.mediabunny = mediabunny; })");
  const media = fragments(Buffer.from(await extension.run(makeMedia, { seconds: 40, kind: 'audio', codec: 'opus' }), 'base64'));
  await extension.run(`window.inspect = ${inspect.toString()}`);
  serveParts(routes, 'live', media);
  const live = livePlaylist(media.segments.length);
  routes.set('/live/audio.m3u8', () => ({ body: Buffer.from(live()), type: M3U8 }));
  routes.set('/live-page', () => ({ body: Buffer.from(streamPage('Live page', '/live/audio.m3u8')), type: 'text/html; charset=utf-8' }));
  streams = await streamServer(routes, fetched);
  base = `http://127.0.0.1:${streams.address().port}`;
}, 120_000);
afterAll(async () => {
  await browser?.close();
  streams?.closeAllConnections();
  streams?.close();
  fs.rmSync(DOWNLOADS, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

// The switcher's own messages to the background (MESSAGE.MEDIA_FILES), as its Record and Stop send them.
const mediaFiles = (message) => extension.run((wanted) => chrome.runtime.sendMessage({ type: 'tabazing:media-files', ...wanted }), message);
const recording = () => extension.local('recordings').then((jobs) => (jobs || [])[0] || null);

describe('a live stream recorded in Firefox', () => {
  it('records in the background page from now, keeps its progress, and on Stop saves a file that plays for about as long', async () => {
    const page = await browser.newPage();
    await page.goto(`${base}/live-page`);
    await waitFor(() => fetched.has('/live/audio.m3u8'));
    const tabId = await extension.tabId(page);
    const before = await extension.run(() => chrome.downloads.search({}).then((items) => items.length));
    const answer = await mediaFiles({ action: 'record', tabId, url: `${base}/live/audio.m3u8`, start: 'now', minutes: 0, megabytes: 0, name: 'Live' });
    expect(answer.ok).toBe(true);
    expect(await waitFor(async () => (await recording())?.state === 'recording', { timeout: 15_000 })).toBe(true);
    await sleep(6000);
    const job = await recording();
    expect(job.segments).toBeGreaterThanOrEqual(4);
    expect(job.bytes).toBeGreaterThan(0);
    const elapsed = job.elapsed / 1000;
    expect((await mediaFiles({ action: 'record-stop', tabId, id: answer.id })).ok).toBe(true);
    const file = await waitFor(() => extension.run((count) => chrome.downloads.search({ orderBy: ['-startTime'] })
      .then((items) => (items.length > count && items[0].state === 'complete' ? items[0].filename : null)), before), { timeout: 60_000, interval: 250 });
    expect(file).toMatch(/\.mp4$/);
    const result = await extension.run((base64) => window.inspect(base64), fs.readFileSync(file).toString('base64'));
    expect(result.tracks.map((track) => track.type)).toEqual(['audio']);
    expect(result.seconds).toBeGreaterThan(elapsed - 2);
    expect(result.seconds).toBeLessThan(elapsed + 5);
    expect(await waitFor(async () => (await recording()) === null)).toBe(true);
    await page.close();
  });
});
