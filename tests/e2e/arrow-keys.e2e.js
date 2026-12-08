// The arrow keys alone through the switcher's groups in real Chrome (utils/arrow-keys.js): the media downloader opened from
// its button with ↓ and gone through part by part, and a grid of tiles (the colours picked lately) moved through by the
// rows the window lays it out in, which jsdom can't draw.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch } from './helpers/harness.js';
import { Scenario, waitFor, closeShown } from './helpers/scenario.js';

let servers, browser, scenario;
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
beforeAll(async () => {
  servers = await startServers();
  servers.serve('/pixel.png', PIXEL, 'image/png');
  servers.serve('/media', Buffer.from(`<!doctype html><meta charset="utf-8"><title>Media page</title><body>
${Array.from({ length: 4 }, (unused, i) => `<img src="/pixel.png?${i}" width="400" height="300" alt="">`).join('')}
<video src="/clip.mp4" controls></video><audio src="/song.mp3" controls></audio></body>`), 'text/html; charset=utf-8');
  let extension;
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server: servers });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });

// The focused element's test id (and, for a row's control, its row's place among the rows).
const focused = (frame) => frame.evaluate(() => {
  const element = document.activeElement, row = element && element.closest('[data-testid="downloads-row"]');
  return { testid: element && element.dataset.testid, row: row ? [...document.querySelectorAll('[data-testid="downloads-row"]')].indexOf(row) : -1, visible: !!element && element.matches(':focus-visible') };
});

describe('the arrows alone', () => {
  it('the media downloader: ↓ on its button opens it, then from part to part and along each, Esc back to the button', async () => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(servers.main + '/media');
    const frame = await scenario.openSwitcher(page);
    try {
      await frame.focus('[data-testid="search"]');
      await frame.evaluate(() => document.querySelector('[data-testid="downloads-button"]').focus()); // (from the search: as from the keyboard)
      expect(await focused(frame)).toMatchObject({ testid: 'downloads-button', visible: true });
      // (the keys go where the window's focus is: not before the switcher's frame has it)
      expect(await waitFor(() => frame.evaluate(() => document.hasFocus() && document.activeElement.matches('[data-testid="downloads-button"]:focus-visible')))).toBe(true);
      await page.keyboard.press('ArrowDown');
      expect(await waitFor(() => frame.evaluate(() => document.querySelectorAll('[data-testid="downloads-row"]').length >= 2), { timeout: 15000 })).toBe(true);
      // (until the rows stay as they are: the files' sizes, asked for as they show, can still sort them again)
      const order = () => frame.evaluate(() => [...document.querySelectorAll('[data-testid="downloads-row-name"]')].map((name) => name.textContent).join('|'));
      let before = '';
      expect(await waitFor(async () => { const now = await order(); const same = now === before; before = now; return same; }, { timeout: 15000, interval: 1000 })).toBe(true);
      expect(await waitFor(async () => (await focused(frame)).testid === 'downloads-search')).toBe(true);
      await page.keyboard.press('ArrowDown');
      const kind = await focused(frame);
      expect(kind.testid).toBe('downloads-kind');
      const kindName = () => frame.evaluate(() => document.activeElement.dataset.kind || document.activeElement.textContent);
      const firstKind = await kindName();
      await page.keyboard.press('ArrowRight');
      expect((await focused(frame)).testid).toBe('downloads-kind');
      expect(await kindName()).not.toBe(firstKind);
      await page.keyboard.press('Home');
      expect(await kindName()).toBe(firstKind);
      await page.keyboard.press('ArrowDown');
      expect(await focused(frame)).toMatchObject({ row: 0 });
      const first = await focused(frame);
      await page.keyboard.press('ArrowRight');
      const across = await focused(frame);
      expect(across.row).toBe(0);
      expect(across.testid).not.toBe(first.testid);
      await page.keyboard.press('ArrowDown');
      expect(await focused(frame)).toMatchObject({ row: 1, testid: across.testid });
      expect(await frame.evaluate(() => [...document.querySelectorAll('[data-testid="downloads-list"] button, [data-testid="downloads-list"] input')].filter((control) => control.tabIndex === 0).length)).toBe(1);
      await page.keyboard.press('ArrowUp');
      expect(await focused(frame)).toMatchObject({ row: 0, testid: across.testid });
      await page.keyboard.press('Escape');
      expect(await waitFor(() => frame.evaluate(() => !document.querySelector('[data-testid="downloads-popover"]')))).toBe(true);
      expect((await focused(frame)).testid).toBe('downloads-button');
    } finally {
      await closeShown(frame);
      await page.close();
    }
  });

  it('a grid of tiles (the colours picked lately): ↓ ↑ to the one under or above as laid out, ← → along, at any width', async () => {
    const colors = Array.from({ length: 24 }, (unused, i) => '#' + (i * 0x0a0b0c + 0x101010).toString(16).padStart(6, '0').slice(-6));
    await scenario.extension.run((picked) => chrome.storage.local.set({ pickedColors: picked }), colors);
    let wrapped = false;
    for (const width of [1280, 560]) {
      const page = await browser.newPage();
      await page.setViewport({ width, height: 800 });
      await page.goto(servers.main + '/media');
      const frame = await scenario.openSwitcher(page);
      try {
        await frame.evaluate(() => document.querySelector('[data-testid="page-tools-button"]').click());
        expect(await waitFor(() => frame.evaluate(() => !!document.querySelector('[data-testid="page-tool"][data-tool="colors"]')))).toBe(true);
        await frame.evaluate(() => document.querySelector('[data-testid="page-tool"][data-tool="colors"]').click());
        expect(await waitFor(() => frame.evaluate(() => document.querySelectorAll('[data-testid="color-recent-swatch"]').length === 24))).toBe(true);
        const tiles = () => frame.evaluate(() => [...document.querySelectorAll('[data-testid="color-recent-swatch"]')].map((tile) => { const box = tile.getBoundingClientRect(); return { top: Math.round(box.top), middle: Math.round(box.left + box.width / 2) }; }));
        const at = () => frame.evaluate(() => [...document.querySelectorAll('[data-testid="color-recent-swatch"]')].indexOf(document.activeElement));
        const laid = await tiles(), firstRow = laid.filter((tile) => tile.top === laid[0].top).length;
        await frame.evaluate(() => document.querySelector('[data-testid="color-recent-swatch"]').focus());
        await page.keyboard.press('ArrowRight');
        expect(await at()).toBe(1);
        await page.keyboard.press('ArrowDown');
        if (firstRow < laid.length) {
          wrapped = true;
          const below = await at();
          expect(laid[below].top).toBeGreaterThan(laid[1].top);
          expect(Math.abs(laid[below].middle - laid[1].middle)).toBeLessThan(8); // (the same column)
          await page.keyboard.press('ArrowUp');
        }
        expect(await at()).toBe(1);
        await page.keyboard.press('End');
        expect(await at()).toBe(23);
        await page.keyboard.press('Home');
        expect(await at()).toBe(0);
      } finally {
        await closeShown(frame);
        await page.close();
      }
    }
    expect(wrapped).toBe(true); // (in more than one row: at least in the narrow window)
  });
});