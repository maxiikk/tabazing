// The media downloader's Links, Archives, SVGs and Icons in real Chrome: read from a page (its links, its links to archives,
// an inline SVG drawn from a sprite's symbol, SVG files, its favicon and its web app manifest's icons), the ticked archives
// downloaded in one ZIP (the one that can't be fetched named in a note inside it), an icon converted into an ICO and traced
// into an SVG, and an SVG made a PNG.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServers, launch } from './helpers/harness.js';
import { Scenario, waitFor, clickFor, closeShown } from './helpers/scenario.js';

// Where Chrome saves what the tests download (in the ignored dist folder), emptied after.
const DOWNLOADS = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../dist', `e2e-downloads-${process.pid}`);

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const STAR = 'M5 0L10 10H0z';
const svgFile = (color) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect width="40" height="40" fill="${color}"/></svg>`);
let server, browser, extension, scenario;
beforeAll(async () => {
  server = await startServers();
  server.serve('/resources', Buffer.from(`<!doctype html><meta charset="utf-8"><title>Resources page</title>
<link rel="icon" href="/favicon.png" sizes="32x32" type="image/png">
<link rel="manifest" href="/site.webmanifest">
<meta property="og:image" content="/social.png">
<body style="font:16px system-ui">
<svg style="display:none"><symbol id="star" viewBox="0 0 10 10"><path d="${STAR}"/></symbol></svg>
<p><a href="/about">About us</a> <a href="https://example.org/elsewhere">Elsewhere</a> <a href="/docs/paper.pdf">Paper</a></p>
<p><a href="/files/pack.zip">The pack</a> <a href="/files/tools.7z">Tools</a> <a href="/files/gone.tar.gz">Gone</a></p>
<svg width="24" height="24" aria-label="Star"><use href="#star"/></svg>
<img src="/logo.svg" width="40" height="40" alt="Logo">
<div style="width:40px;height:40px;background-image:url(/pattern.svg)"></div>
</body>`), 'text/html; charset=utf-8');
  server.serve('/site.webmanifest', Buffer.from(JSON.stringify({ name: 'Resources', icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }] })), 'application/manifest+json');
  for (const address of ['/favicon.png', '/icon-192.png', '/social.png']) server.serve(address, PIXEL, 'image/png');
  server.serve('/logo.svg', svgFile('#c00'), 'image/svg+xml');
  server.serve('/pattern.svg', svgFile('#0c0'), 'image/svg+xml');
  server.serve('/files/pack.zip', Buffer.from('PACK'), 'application/zip');
  server.serve('/files/tools.7z', Buffer.from('SEVEN'), 'application/x-7z-compressed');
  ({ browser, extension } = await launch());
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  await (await browser.target().createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS });
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); fs.rmSync(DOWNLOADS, { recursive: true, force: true }); });

// A ZIP's files, by name (stored: no compression).
function unzipFiles(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let end = buffer.length - 22;
  while (view.getUint32(end, true) !== 0x06054b50) end--;
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    const size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true), extraLength = view.getUint16(at + 30, true), commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = Buffer.from(buffer.subarray(at + 46, at + 46 + nameLength)).toString('utf8');
    const data = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    files.set(name, Buffer.from(buffer.subarray(data, data + size)));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}
const downloadCount = () => extension.run(() => chrome.downloads.search({}).then((items) => items.length));
// The next download (after `before` of them) once it is complete: its file's path.
const nextDownload = (before, timeout = 20_000) => waitFor(() => extension.run((count) => chrome.downloads.search({ orderBy: ['-startTime'] })
  .then((items) => (items.length > count && items[0].state === 'complete' ? items[0].filename : null)), before), { timeout });

const click = (frame, selector) => frame.evaluate((query) => { document.querySelector(query).click(); }, selector);
const names = (frame) => frame.evaluate(() => [...document.querySelectorAll('[data-testid="downloads-row-name"]')].map((name) => name.textContent));
async function openResources() {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(server.main + '/resources');
  const frame = await scenario.openSwitcher(page);
  expect(await clickFor(() => frame.$('[data-testid="downloads-button"]'), () => frame.$('[data-testid="downloads-popover"]'))).toBeTruthy();
  return { page, frame };
}
async function chooseKind(frame, kind) {
  await click(frame, `[data-testid="downloads-kind"][data-kind="${kind}"]`);
  expect(await waitFor(() => frame.evaluate(() => document.querySelector('[data-testid="downloads-list"]').getAttribute('aria-busy') === 'false'), { timeout: 15_000 })).toBe(true);
}
// Ticks the row whose picture is the file at `address` (its path).
const tickRow = (frame, address) => frame.evaluate((wanted) => {
  const row = [...document.querySelectorAll('[data-testid="downloads-row"]')].find((element) => (element.querySelector('[data-testid="downloads-row-image"]')?.getAttribute('src') || '').endsWith(wanted));
  row.querySelector('[data-testid="downloads-row-check"]').click();
}, address);

describe('the page’s links, archives, SVGs and icons', () => {
  it('reads them from the page when one is opened: links, archives, the SVGs (an inline one with its symbol), the icons with the manifest’s', async () => {
    const { page, frame } = await openResources();
    await chooseKind(frame, 'link');
    expect((await names(frame)).sort()).toEqual(['About us', 'Elsewhere', 'Gone', 'Paper', 'The pack', 'Tools']);
    const counts = await frame.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid="downloads-kind"]')]
      .map((chip) => [chip.dataset.kind, chip.querySelector('[data-testid="downloads-kind-count"]')?.textContent])));
    expect(counts).toMatchObject({ link: '6', archive: '3', svg: '3', icon: '3' });
    await chooseKind(frame, 'svg');
    const pictures = await frame.evaluate(() => [...document.querySelectorAll('[data-testid="downloads-row-image"]')].map((image) => decodeURIComponent(image.getAttribute('src'))));
    const inline = pictures.find((source) => source.startsWith('data:image/svg+xml'));
    expect(inline).toContain(STAR); // (the <use>'s symbol went with it: it is drawn on its own)
    expect(pictures.filter((source) => /\/(logo|pattern)\.svg$/.test(source))).toHaveLength(2);
    // (each picture loaded: the inline one drawn as it is on the page)
    expect(await waitFor(() => frame.evaluate(() => [...document.querySelectorAll('[data-testid="downloads-row-image"]')].every((image) => image.complete && image.naturalWidth > 0)))).toBe(true);
    await chooseKind(frame, 'icon');
    const icons = await frame.evaluate(() => [...document.querySelectorAll('[data-testid="downloads-row"]')].map((row) => row.querySelector('[data-testid="downloads-row-image"]')?.getAttribute('src')));
    expect(icons.sort()).toEqual([`${server.main}/favicon.png`, `${server.main}/icon-192.png`, `${server.main}/social.png`]);
    await closeShown(frame);
    await page.close();
  });

  it('the ticked archives in one ZIP; the one that couldn’t be fetched listed in a note inside', async () => {
    const { page, frame } = await openResources();
    await chooseKind(frame, 'archive');
    expect((await names(frame)).sort()).toEqual(['gone.tar.gz', 'pack.zip', 'tools.7z']);
    const before = await downloadCount();
    await click(frame, '[data-testid="downloads-select-all"]');
    await click(frame, '[data-testid="downloads-zip"]');
    const file = await nextDownload(before, 40_000); // (its name isn't the extension's here: the download folder set over CDP skips onDeterminingFilename; the unit tests check it)
    const files = unzipFiles(new Uint8Array(fs.readFileSync(file)));
    expect(files.get('pack.zip').toString()).toBe('PACK');
    expect(files.get('tools.7z').toString()).toBe('SEVEN');
    const note = [...files.keys()].find((name) => name.endsWith('.txt'));
    expect(note).toBeTruthy();
    expect(files.get(note).toString()).toContain(`${server.main}/files/gone.tar.gz`);
    expect(files.size).toBe(3);
    await page.close();
  });

  it('an icon converted into an ICO of the sizes ticked and traced into an SVG, and an SVG into a PNG', async () => {
    const { page, frame } = await openResources();
    await chooseKind(frame, 'icon');
    await tickRow(frame, '/favicon.png');
    await click(frame, '[data-testid="downloads-convert"]');
    expect(await waitFor(() => frame.$('[data-testid="downloads-convert-view"]'))).toBeTruthy();
    // (what this Chrome writes: PNG, JPEG and WebP at least; ICO and SVG always)
    const formats = await frame.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid="downloads-convert-format"]')].map((chip) => [chip.dataset.target, !chip.disabled])));
    expect(formats).toMatchObject({ png: true, jpeg: true, webp: true, ico: true, svg: true });
    await click(frame, '[data-testid="downloads-convert-format"][data-target="ico"]');
    // (the preview: the first picture as it comes out)
    expect(await waitFor(() => frame.evaluate(() => document.querySelector('[data-testid="downloads-convert-preview-caption"]').textContent.startsWith('ICO')), { timeout: 10_000 })).toBe(true);
    let before = await downloadCount();
    await click(frame, '[data-testid="downloads-convert-save"]');
    let file = await nextDownload(before);
    expect(file).toMatch(/\.ico$/);
    const icon = fs.readFileSync(file);
    expect([icon.readUInt16LE(0), icon.readUInt16LE(2), icon.readUInt16LE(4)]).toEqual([0, 1, 3]); // (an icon, three sizes)
    expect([0, 1, 2].map((index) => icon[6 + index * 16])).toEqual([16, 32, 48]);
    expect(icon.subarray(icon.readUInt32LE(6 + 12), icon.readUInt32LE(6 + 12) + 4).toString('latin1')).toBe('\x89PNG');
    expect(await waitFor(async () => !(await frame.$('[data-testid="downloads-convert-view"]')))).toBe(true);

    // Traced into shapes (in a worker), previewed as an SVG.
    await click(frame, '[data-testid="downloads-convert"]');
    expect(await waitFor(() => frame.$('[data-testid="downloads-convert-view"]'))).toBeTruthy();
    await click(frame, '[data-testid="downloads-convert-format"][data-target="svg"]');
    await frame.evaluate(() => {
      const mode = document.querySelector('[data-testid="downloads-convert-svg-mode"]');
      mode.value = 'trace';
      mode.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(await waitFor(() => frame.evaluate(() => !document.querySelector('[data-testid="downloads-convert-trace-note"]').hidden
      && document.querySelector('[data-testid="downloads-convert-preview-caption"]').textContent.startsWith('SVG')
      && (document.querySelector('[data-testid="downloads-convert-preview-image"]').getAttribute('src') || '').startsWith('data:image/svg+xml')), { timeout: 10_000 })).toBe(true);
    await click(frame, '[data-testid="downloads-convert-back"]');
    await chooseKind(frame, 'svg');
    await tickRow(frame, '/logo.svg');
    await click(frame, '[data-testid="downloads-convert"]');
    expect(await waitFor(() => frame.$('[data-testid="downloads-convert-view"]'))).toBeTruthy();
    await click(frame, '[data-testid="downloads-convert-format"][data-target="png"]');
    await frame.evaluate(() => {
      const sizes = document.querySelector('[data-testid="downloads-convert-sizes"]');
      sizes.value = '64';
      sizes.dispatchEvent(new Event('input', { bubbles: true }));
    });
    before = await downloadCount();
    await click(frame, '[data-testid="downloads-convert-save"]');
    file = await nextDownload(before);
    expect(file).toMatch(/\.png$/);
    const png = fs.readFileSync(file);
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([64, 64]);
    await page.close();
  });
});
