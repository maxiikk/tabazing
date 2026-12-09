// Streams in real Chrome, from a local server whose segments are fragmented MP4 made with Mediabunny in the extension's
// download page and cut at their fragments: a live HLS playlist that grows by a segment a second is recorded (Record it…,
// then Stop in the download manager) into a file that plays for about as long as it was recorded; a master playlist
// with two sound tracks and a WebVTT subtitle playlist is downloaded with all of them (Choose quality and tracks…) into
// one MKV; an AES-128 encrypted one (not DRM) is decrypted as it downloads; a SAMPLE-AES one tagged for Widevine shows
// the lock, says why, and downloads nothing.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServers, launch, sleep } from './helpers/harness.js';
import { Scenario, waitFor, clickFor, chooseItem } from './helpers/scenario.js';
import { M3U8, makeMedia, inspect, fragments, livePlaylist, streamPage as page, streamServer as serve, serveParts as serveOn } from './helpers/streams.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DOWNLOADS = path.resolve(HERE, '../../dist', `e2e-streams-${process.pid}`);
const EN = JSON.parse(fs.readFileSync(path.resolve(HERE, '../../dictionaries/en.json'), 'utf8'));
const LIVE_SECONDS = 40, VOD_SECONDS = 6;
const KEY = crypto.randomBytes(16), IV = crypto.randomBytes(16);
const WIDEVINE = 'urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed';

const encrypt = (segment) => { const cipher = crypto.createCipheriv('aes-128-cbc', KEY, IV); return Buffer.concat([cipher.update(segment), cipher.final()]); };
const hex = (bytes) => `0x${bytes.toString('hex')}`;

// A VOD media playlist of `parts` (one second each), its init segment `init.mp4` beside it; `key`: its #EXT-X-KEY line.
function vodPlaylist(count, { key = '' } = {}) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MAP:URI="init.mp4"'];
  if (key) lines.push(key);
  for (let i = 0; i < count; i++) lines.push('#EXTINF:1.000,', `${i}.m4s`);
  return [...lines, '#EXT-X-ENDLIST', ''].join('\n');
}
const vtt = (start, end, text) => `WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:0\n\n00:00:0${start}.000 --> 00:00:0${end}.000\n${text}\n`;

let media;
const routes = new Map(); // path -> () => { body, type }
const fetched = new Set(); // the paths asked for
const streamServer = () => serve(routes, fetched);
const serveParts = (...parameters) => serveOn(routes, ...parameters);
let server, streams, base, browser, extension, scenario, toolPage;
beforeAll(async () => {
  server = await startServers();
  ({ browser, extension } = await launch({ downloads: DOWNLOADS }));
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
  toolPage = await browser.newPage();
  await toolPage.goto(`chrome-extension://${extension.id}/markup/download.html`);
  // (as text: vitest rewrites an import() written in this file)
  await toolPage.evaluate("import('/utils/vendor/mediabunny.js').then((mediabunny) => { window.mediabunny = mediabunny; })");
  const made = async (options) => fragments(Buffer.from(await toolPage.evaluate(makeMedia, options), 'base64'));
  media = { live: await made({ seconds: LIVE_SECONDS, kind: 'video' }), video: await made({ seconds: VOD_SECONDS, kind: 'video' }),
    english: await made({ seconds: VOD_SECONDS, kind: 'audio', frequency: 440 }), german: await made({ seconds: VOD_SECONDS, kind: 'audio', frequency: 660 }) };
  await toolPage.evaluate(`window.inspect = ${inspect.toString()}`);

  // Live
  serveParts('live', media.live);
  const live = livePlaylist(media.live.segments.length);
  routes.set('/live/video.m3u8', () => ({ body: Buffer.from(live()), type: M3U8 }));
  routes.set('/live-page', () => ({ body: Buffer.from(page('Live page', '/live/video.m3u8')), type: 'text/html; charset=utf-8' }));
  // Tracks: a picture, two sound tracks, English subtitles in two WebVTT segments
  serveParts('tracks/video', media.video);
  serveParts('tracks/en', media.english);
  serveParts('tracks/de', media.german);
  for (const folder of ['video', 'en', 'de']) routes.set(`/tracks/${folder}/index.m3u8`, () => ({ body: Buffer.from(vodPlaylist(media[{ video: 'video', en: 'english', de: 'german' }[folder]].segments.length)), type: M3U8 }));
  routes.set('/tracks/subs/index.m3u8', () => ({ body: Buffer.from('#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:3.000,\n0.vtt\n#EXTINF:3.000,\n1.vtt\n#EXT-X-ENDLIST\n'), type: M3U8 }));
  routes.set('/tracks/subs/0.vtt', () => ({ body: Buffer.from(vtt(0, 2, 'Hello')), type: 'text/vtt' }));
  routes.set('/tracks/subs/1.vtt', () => ({ body: Buffer.from(vtt(3, 5, 'Goodbye')), type: 'text/vtt' }));
  routes.set('/tracks/master.m3u8', () => ({ body: Buffer.from([
    '#EXTM3U', '#EXT-X-VERSION:7',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",LANGUAGE="en",NAME="English",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="en/index.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",LANGUAGE="de",NAME="Deutsch",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="de/index.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="text",LANGUAGE="en",NAME="English",DEFAULT=NO,AUTOSELECT=YES,URI="subs/index.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x180,FRAME-RATE=10,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="sound",SUBTITLES="text"', 'video/index.m3u8', '',
  ].join('\n')), type: M3U8 }));
  routes.set('/tracks-page', () => ({ body: Buffer.from(page('Tracks page', '/tracks/master.m3u8')), type: 'text/html; charset=utf-8' }));
  // AES-128 (the key at an address the playlist names, the IV in its tag); the picture's init segment is not encrypted
  serveParts('aes', media.video, encrypt);
  routes.set('/aes/key.bin', () => ({ body: KEY, type: 'application/octet-stream' }));
  routes.set('/aes/index.m3u8', () => ({ body: Buffer.from(vodPlaylist(media.video.segments.length, { key: `#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=${hex(IV)}` })), type: M3U8 }));
  routes.set('/aes-page', () => ({ body: Buffer.from(page('Encrypted page', '/aes/index.m3u8')), type: 'text/html; charset=utf-8' }));
  // DRM: SAMPLE-AES with a Widevine key format (its segments are the plain ones: it must not be asked for them at all)
  serveParts('drm', media.video);
  routes.set('/drm/index.m3u8', () => ({ body: Buffer.from(vodPlaylist(media.video.segments.length, { key: `#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,URI="data:text/plain;base64,AAAA",KEYFORMAT="${WIDEVINE}",KEYFORMATVERSIONS="1"` })), type: M3U8 }));
  routes.set('/drm-page', () => ({ body: Buffer.from(page('Protected page', '/drm/index.m3u8')), type: 'text/html; charset=utf-8' }));

  streams = await streamServer();
  base = `http://127.0.0.1:${streams.address().port}`;
}, 180_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  streams?.closeAllConnections();
  streams?.close();
  for (const folder of [DOWNLOADS, `${DOWNLOADS}-profile`]) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const downloadCount = () => extension.run(() => chrome.downloads.search({}).then((items) => items.length));
// The next download (after `before` of them) once it is complete: its file's path.
const nextDownload = (before, timeout = 60_000) => waitFor(() => extension.run((count) => chrome.downloads.search({ orderBy: ['-startTime'] })
  .then((items) => (items.length > count && items[0].state === 'complete' ? items[0].filename : null)), before), { timeout, interval: 250 });
const inspectFile = (file) => toolPage.evaluate((base64) => window.inspect(base64), fs.readFileSync(file).toString('base64'));
const rows = (frame) => frame.evaluate(() => document.querySelectorAll('[data-testid="downloads-row"]').length);

// The page, the switcher over it, its media list with the page's one stream in it (its probe done).
async function openStream(address, ready = '[data-testid="downloads-row"]') {
  const tab = await browser.newPage();
  await tab.setViewport({ width: 1280, height: 800 });
  await tab.goto(base + address);
  await waitFor(() => [...fetched].some((fetchedPath) => fetchedPath.endsWith('.m3u8')));
  const frame = await scenario.openSwitcher(tab);
  expect(await clickFor(() => frame.$('[data-testid="downloads-button"]'), () => frame.$('[data-testid="downloads-popover"]'))).toBeTruthy();
  expect(await waitFor(() => frame.$(ready), { timeout: 20_000 })).toBeTruthy();
  expect(await rows(frame)).toBe(1);
  return { tab, frame };
}
async function rowMenu(frame, label) {
  expect(await clickFor(() => frame.$('[data-testid="downloads-row-more"]'), () => frame.$('[data-testid="menu"]'))).toBeTruthy();
  await chooseItem(frame, label);
}

describe('streams in real Chrome', () => {
  it('a live HLS stream: LIVE, Record it…, its progress in the download manager, Stop; the file plays for about as long', async () => {
    const { tab, frame } = await openStream('/live-page', '[data-testid="downloads-row-live"]');
    expect(await frame.$eval('[data-testid="downloads-row-live"]', (badge) => badge.textContent)).toBe(EN.downloadsBadgeLive);
    await rowMenu(frame, EN.downloadsRecordLive);
    expect(await waitFor(() => frame.$('[data-testid="downloads-record-view"]'))).toBeTruthy();
    const before = await downloadCount();
    await frame.$eval('[data-testid="downloads-record-go"]', (button) => button.click());
    const recording = () => extension.run(() => chrome.storage.local.get('recordings').then((stored) => (stored.recordings || [])[0] || null));
    expect(await waitFor(async () => (await recording())?.state === 'recording', { timeout: 15_000 })).toBe(true);
    await tab.close();

    const manager = await browser.newPage();
    await manager.goto(`chrome-extension://${extension.id}/markup/download.html`);
    expect(await waitFor(() => manager.$('[data-testid="manager-queue-record"]'), { timeout: 15_000 })).toBeTruthy();
    await sleep(7000);
    const job = await recording();
    expect(job.segments).toBeGreaterThanOrEqual(5);
    expect(job.bytes).toBeGreaterThan(0);
    expect(await manager.$eval('[data-testid="manager-queue-record"] [data-testid="manager-queue-status"]', (status) => status.textContent)).toContain('segments');
    const elapsed = job.elapsed / 1000;
    await manager.$eval('[data-testid="manager-queue-record-stop"]', (button) => button.click());
    const file = await nextDownload(before);
    expect(file).toMatch(/\.mp4$/);
    const result = await inspectFile(file);
    expect(result.tracks.map((track) => track.type)).toEqual(['video']);
    // (from now: it starts at the live edge's newest segments, then each new one as it comes, none twice)
    expect(result.seconds).toBeGreaterThan(elapsed - 2);
    expect(result.seconds).toBeLessThan(elapsed + 5);
    expect(await waitFor(async () => (await recording()) === null)).toBe(true);
    await manager.close();
  }, 120_000);

  it('a master playlist with two sound tracks and subtitles: all chosen, muxed into one MKV with their languages', async () => {
    const { tab, frame } = await openStream('/tracks-page');
    await rowMenu(frame, EN.downloadsChooseTracks);
    const view = await waitFor(() => frame.$('[data-testid="downloads-tracks-view"] [data-testid="downloads-track-subtitle-input"]'), { timeout: 15_000 });
    expect(view).toBeTruthy();
    const before = await downloadCount();
    await frame.evaluate(() => {
      const unticked = () => [...document.querySelectorAll('[data-testid="downloads-track-audio-input"], [data-testid="downloads-track-subtitle-input"]')].find((box) => !box.checked);
      for (let box = unticked(), tries = 0; box && tries < 10; box = unticked(), tries++) box.click();
      const container = document.querySelector('[data-testid="downloads-tracks-container"]');
      container.value = 'mkv';
      container.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('[data-testid="downloads-tracks-download"]').click();
    });
    const file = await nextDownload(before, 90_000);
    expect(file).toMatch(/\.mkv$/);
    const result = await inspectFile(file);
    expect(result.format).toMatch(/Matroska/);
    expect(result.tracks.filter((track) => track.type === 'audio').map((track) => track.language).sort()).toEqual(['deu', 'eng']);
    expect(result.tracks.filter((track) => track.type === 'video')).toHaveLength(1);
    expect(fs.readFileSync(file).includes(Buffer.from('S_TEXT/'))).toBe(true); // (the subtitles' track: Mediabunny reads no text tracks back)
    expect(fs.readFileSync(file).includes(Buffer.from('Goodbye'))).toBe(true);
    expect(Math.abs(result.seconds - VOD_SECONDS)).toBeLessThan(1.5);
    await tab.close();
  }, 120_000);

  it('an AES-128 encrypted stream (not DRM): decrypted as it downloads, a file that plays', async () => {
    const { tab, frame } = await openStream('/aes-page');
    expect(await frame.$('[data-testid="downloads-row-lock"]')).toBeNull();
    const before = await downloadCount();
    await frame.$eval('[data-testid="downloads-row-download"]', (button) => button.click());
    const file = await nextDownload(before, 90_000);
    const result = await inspectFile(file);
    expect(result.tracks.map((track) => track.type)).toEqual(['video']);
    expect(Math.abs(result.seconds - VOD_SECONDS)).toBeLessThan(1.5);
    expect(fetched.has('/aes/key.bin')).toBe(true);
    await tab.close();
  }, 120_000);

  it('a SAMPLE-AES stream for Widevine: the lock, why, and no download', async () => {
    const { tab, frame } = await openStream('/drm-page', '[data-testid="downloads-row-lock"]');
    const download = await frame.$eval('[data-testid="downloads-row-download"]', (button) => ({ disabled: button.getAttribute('aria-disabled'), label: button.getAttribute('aria-label') }));
    expect(download.disabled).toBe('true');
    expect(download.label).toContain('DRM');
    const before = await downloadCount();
    await frame.$eval('[data-testid="downloads-row-download"]', (button) => button.click());
    const view = await waitFor(() => frame.$('[data-testid="downloads-drm-view"]'));
    expect(view).toBeTruthy();
    expect(await frame.$eval('[data-testid="downloads-drm-system"]', (text) => text.textContent)).toContain('Widevine');
    expect(await frame.$eval('[data-testid="downloads-drm-never"]', (text) => text.textContent)).toBe(EN.downloadsDrmNever);
    await sleep(1500);
    expect(await downloadCount()).toBe(before);
    expect([...fetched].some((fetchedPath) => fetchedPath.startsWith('/drm/') && fetchedPath.endsWith('.m4s'))).toBe(false);
    await tab.close();
  }, 60_000);
});
