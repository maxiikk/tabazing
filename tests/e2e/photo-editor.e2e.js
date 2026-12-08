// The photo editor in real Chrome: a picture opened from a link, cropped, turned, inverted and written on, saved as a PNG through
// the browser's downloads (its size and pixels read back); opened by "Edit image" in a picture's right-click menu and by the
// media downloader's Edit (both fetched by the background from another site, never a canvas the page tainted); and axe over
// the editor in the dark theme, the light one and right to left.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { startServers, launch } from './helpers/harness.js';
import { Scenario, waitFor } from './helpers/scenario.js';
import { png } from './helpers/png.js';

const AXE = readFileSync(new URL('../../utils/vendor/axe.min.js', import.meta.url), 'utf8');
// 200 × 100: red on the left half, blue on the right.
const HALVES = png(200, 100, (x) => (x < 100 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
// 64 × 48, green.
const GREEN = png(64, 48, () => [0, 160, 0, 255]);

let server, browser, extension, scenario;
beforeAll(async () => {
  server = await startServers();
  server.serve('/pictures/halves.png', HALVES, 'image/png');
  server.serve('/pictures/green.png', GREEN, 'image/png');
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });

const EDITOR = () => `chrome-extension://${extension.id}/markup/photo-editor.html`;
const byTestId = (testid) => `[data-testid="${testid}"]`;
/** The page's errors, collected from now on. */
function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}
/** The editor page `page`, its module as window.editor, saving into window.saved instead of the disk. */
async function editorModule(page) {
  await page.waitForFunction(() => document.readyState === 'complete');
  await page.evaluate("import('/photo-editor.js').then((editor) => { window.editor = editor; })");
  await page.evaluate(() => {
    window.saved = [];
    chrome.downloads.download = async (options) => { window.saved.push({ filename: options.filename, blob: await (await fetch(options.url)).blob() }); return 1; };
  });
}
/** The picture open in the editor: its size and layers. */
const opened = (page) => page.waitForFunction(() => window.editor && window.editor.state.doc && !document.querySelector('[data-testid="photo-editor"]').hidden, { timeout: 20_000 })
  .then(() => page.evaluate(() => ({ width: window.editor.state.doc.width, height: window.editor.state.doc.height, layers: window.editor.state.doc.layers.length, name: window.editor.state.name })));
/** A PNG's size and the [r, g, b, a] at each of `points`. */
const pixelsOf = (page, blobExpression, points) => page.evaluate(async (expression, points) => {
  const blob = (0, eval)(expression);
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0);
  const at = points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data]);
  let changed = 0;
  const top = context.getImageData(0, 0, bitmap.width, bitmap.height / 2).data;
  for (let i = 0; i < top.length; i += 4) if (Math.abs(top[i] - 0) + Math.abs(top[i + 1] - 255) + Math.abs(top[i + 2] - 255) > 60) changed++;
  return { type: blob.type, width: bitmap.width, height: bitmap.height, at, changed };
}, blobExpression, points);
const near = (actual, expected) => actual.every((value, index) => Math.abs(value - expected[index]) <= 3);

describe('editing a picture', () => {
  it('opened from a link: cropped square, turned right, inverted and written on, then saved as a PNG of what was made', async () => {
    const page = await browser.newPage();
    const errors = watchErrors(page);
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(EDITOR());
    await editorModule(page);

    await page.type(byTestId('photo-url'), `${server.main}/pictures/halves.png`);
    await page.click(byTestId('photo-url-open'));
    expect(await opened(page)).toEqual({ width: 200, height: 100, layers: 1, name: 'halves' });

    // Crop: 1:1 centred (x 50–150), applied with its button.
    await page.keyboard.press('c');
    await page.waitForSelector(byTestId('photo-crop-aspect'));
    await page.select(byTestId('photo-crop-aspect'), '1:1');
    await page.click(byTestId('photo-crop-apply'));
    await page.waitForFunction(() => window.editor.state.doc.width === 100);
    // Turned right: the red half on top, the blue one below.
    await page.evaluate(() => document.querySelector('[data-testid="photo-tab-image"]').click());
    await page.click(byTestId('photo-rotate-right'));
    // Inverted (red → cyan, blue → yellow), tried live then applied as one step.
    await page.evaluate(() => document.querySelector('[data-testid="photo-tab-adjust"]').click());
    await page.click(byTestId('photo-adjust-invert'));
    await page.click(byTestId('photo-adjust-apply'));
    await page.waitForFunction(() => !window.editor.state.applying && !window.editor.state.adjustments.invert, { timeout: 10_000 });
    // Text: the Text tool (T), a click in the top half, typed, finished with Escape.
    await page.keyboard.press('t');
    const point = await page.evaluate(() => {
      const { view } = window.editor.state, box = document.querySelector('[data-testid="photo-viewport"]').getBoundingClientRect();
      return { x: box.left + view.x + 8 * view.zoom, y: box.top + view.y + 30 * view.zoom };
    });
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(() => !document.querySelector('[data-testid="photo-text-input"]').hidden);
    await page.keyboard.type('Hi');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.editor.state.doc.layers.length === 2);
    const steps = await page.evaluate(() => [...document.querySelectorAll('[data-testid="photo-history-step"]')].map((step) => step.textContent));
    expect(steps.length).toBeGreaterThanOrEqual(5); // (opened, crop, turn, the adjustment, the text)

    await page.evaluate(() => document.querySelector('[data-testid="photo-tab-export"]').click());
    await page.waitForFunction(() => /100 × 100/.test(document.querySelector('[data-testid="photo-export-estimate"]').textContent), { timeout: 10_000 });
    await page.click(byTestId('photo-export-save'));
    await page.waitForFunction(() => window.saved.length === 1, { timeout: 20_000 });
    expect(await page.evaluate(() => window.saved[0].filename)).toBe('halves.png');
    const saved = await pixelsOf(page, 'window.saved[0].blob', [[95, 4], [50, 75], [95, 95]]);
    expect(saved).toMatchObject({ type: 'image/png', width: 100, height: 100 });
    expect(near(saved.at[0], [0, 255, 255, 255])).toBe(true); // cyan: red inverted, on top after the turn
    expect(near(saved.at[1], [255, 255, 0, 255])).toBe(true); // yellow: blue inverted, below
    expect(near(saved.at[2], [255, 255, 0, 255])).toBe(true);
    expect(saved.changed).toBeGreaterThan(20); // (the letters drawn in the top half)
    expect(errors).toEqual([]);
    await page.close();
  }, 120_000);

  it('a brush stroke, a pixelated area and a rectangle (its own layer, undone and redone), saved as a JPEG', async () => {
    const page = await browser.newPage();
    const errors = watchErrors(page);
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(EDITOR());
    await editorModule(page);
    await page.evaluate((url) => window.editor.openUrl(url), `${server.main}/pictures/halves.png`);
    await opened(page);
    const screen = (x, y) => page.evaluate((x, y) => {
      const { view } = window.editor.state, box = document.querySelector('[data-testid="photo-viewport"]').getBoundingClientRect();
      return { x: box.left + view.x + x * view.zoom, y: box.top + view.y + y * view.zoom };
    }, x, y);
    const drag = async (from, to) => {
      const start = await screen(...from), end = await screen(...to);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 8 });
      await page.mouse.up();
    };
    const steps = () => page.evaluate(() => document.querySelectorAll('[data-testid="photo-history-step"]:not(.undone)').length);
    await page.focus(byTestId('photo-viewport'));
    await page.keyboard.press('b');
    await drag([20, 50], [80, 50]);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="photo-history-step"]').length === 2);
    await page.keyboard.press('r');
    await drag([88, 0], [112, 24]);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="photo-history-step"]').length === 3);
    await page.keyboard.press('u');
    await drag([120, 20], [180, 80]);
    await page.waitForFunction(() => window.editor.state.doc.layers.length === 2);
    expect(await steps()).toBe(4);
    await page.keyboard.down('Control');
    await page.keyboard.press('z');
    await page.keyboard.up('Control');
    expect(await page.evaluate(() => window.editor.state.doc.layers.length)).toBe(1);
    await page.keyboard.down('Control');
    await page.keyboard.press('y');
    await page.keyboard.up('Control');
    expect(await page.evaluate(() => window.editor.state.doc.layers.length)).toBe(2);
    expect(await steps()).toBe(4);

    await page.evaluate(() => document.querySelector('[data-testid="photo-tab-export"]').click());
    await page.evaluate(() => [...document.querySelectorAll('[data-testid="photo-export-format-option"]')].find((option) => option.textContent === 'JPEG').click());
    await page.click(byTestId('photo-export-save'));
    await page.waitForFunction(() => window.saved.length === 1, { timeout: 20_000 });
    expect(await page.evaluate(() => window.saved[0].filename)).toBe('halves.jpg');
    const saved = await pixelsOf(page, 'window.saved[0].blob', [[50, 50], [10, 90], [120, 50], [150, 50]]);
    expect(saved).toMatchObject({ type: 'image/jpeg', width: 200, height: 100 });
    const close = (actual, expected) => actual.slice(0, 3).every((value, index) => Math.abs(value - expected[index]) <= 24);
    expect(close(saved.at[0], [0, 0, 0])).toBe(true); // the stroke
    expect(close(saved.at[1], [255, 0, 0])).toBe(true); // red, left alone
    expect(close(saved.at[2], [0, 0, 0])).toBe(true); // the rectangle's edge
    expect(close(saved.at[3], [0, 0, 255])).toBe(true); // blue inside it (not filled)
    const mixed = await page.evaluate(async () => {
      const bitmap = await createImageBitmap(window.saved[0].blob);
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const data = context.getImageData(88, 0, 24, 24).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 60 && data[i + 2] > 60) count++;
      return count;
    });
    expect(mixed).toBeGreaterThan(20); // (the area pixelated: red and blue blended)
    expect(errors).toEqual([]);
    await page.close();
  }, 120_000);
});

describe('opened from elsewhere', () => {
  /** The editor tab the background opens next (not one open already). */
  const nextEditor = () => {
    const before = new Set(browser.targets());
    return browser.waitForTarget((target) => !before.has(target) && target.url().startsWith(EDITOR()), { timeout: 15_000 }).then((target) => target.page());
  };

  it('Edit image in a picture’s right-click menu: a picture from another site, fetched by the background, opens next to its tab', async () => {
    const page = await scenario.open('Gallery');
    const tabId = await extension.tabId(page);
    const source = `${server.cross}/pictures/green.png`;
    const coming = nextEditor();
    await extension.run(async (tabId, source) => {
      const tab = await chrome.tabs.get(tabId);
      chrome.contextMenus.onClicked.dispatch({ menuItemId: 'edit-image', srcUrl: source, mediaType: 'image', editable: false, frameId: 0, pageUrl: tab.url }, tab);
    }, tabId, source);
    const editor = await coming;
    const errors = watchErrors(editor);
    await editorModule(editor);
    expect(await opened(editor)).toEqual({ width: 64, height: 48, layers: 1, name: 'green' });
    const next = await extension.run(async (tabId) => {
      const page = await chrome.tabs.get(tabId);
      const editorTab = (await chrome.tabs.query({ windowId: page.windowId })).find((tab) => tab.openerTabId === tabId && tab.url.includes('photo-editor.html'));
      return !!editorTab && editorTab.index === page.index + 1;
    }, tabId);
    expect(next).toBe(true);
    await editor.evaluate(() => document.querySelector('[data-testid="photo-tab-export"]').click());
    await editor.click(byTestId('photo-export-save'));
    await editor.waitForFunction(() => window.saved.length === 1, { timeout: 20_000 });
    const saved = await pixelsOf(editor, 'window.saved[0].blob', [[10, 10]]);
    expect(saved).toMatchObject({ width: 64, height: 48 });
    expect(near(saved.at[0], [0, 160, 0, 255])).toBe(true); // (its pixels readable: not a tainted canvas)
    expect(errors).toEqual([]);
    await editor.close();
    await page.close();
  }, 60_000);

  it('the media downloader’s Edit: the row’s picture, under its name, from the tab it was found in', async () => {
    const page = await scenario.open('Shop');
    const tabId = await extension.tabId(page);
    const switcher = await extension.extensionPage();
    const coming = nextEditor();
    await switcher.evaluate("import('/utils/constants.js').then((constants) => { window.MESSAGE = constants.MESSAGE; })");
    const answer = await switcher.evaluate((message) => chrome.runtime.sendMessage({ type: window.MESSAGE.MEDIA_FILES, ...message }),
      { action: 'edit-image', url: `${server.cross}/pictures/halves.png`, name: 'Product.png', tabId });
    expect(answer).toEqual({ ok: true });
    const editor = await coming;
    await editorModule(editor);
    expect(await opened(editor)).toEqual({ width: 200, height: 100, layers: 1, name: 'Product' });
    await editor.close();
    await switcher.close();
    await page.close();
  }, 60_000);
});

describe('accessibility', () => {
  const LOOKS = [['dark', { theme: 'dark', lang: 'en' }], ['light', { theme: 'light', lang: 'en' }], ['right to left', { theme: 'dark', lang: 'he' }]];
  for (const [look, preferences] of LOOKS) {
    it(`${look}: nothing axe finds on the start page and in the editor`, async () => {
      await extension.run((patch) => chrome.storage.local.get('prefs').then((stored) => chrome.storage.local.set({ prefs: { ...(stored.prefs || {}), ...patch } })), preferences);
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 800 });
      await page.goto(EDITOR());
      await editorModule(page);
      await page.evaluate(() => document.querySelector('[data-testid="photo-restore-no"]')?.click());
      await page.evaluate(AXE);
      const violations = () => page.evaluate(async () => {
        // (the theme is read after the first paint: its colours may still be fading in)
        await Promise.all(document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => null)));
        const result = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa', 'best-practice'] }, resultTypes: ['violations'] });
        return result.violations.flatMap((violation) => violation.nodes.filter((node) => ['moderate', 'serious', 'critical'].includes(node.impact || violation.impact))
          .map((node) => `${violation.id} (${node.impact || violation.impact}): ${node.target.join(' ')}`));
      });
      expect(await violations()).toEqual([]);
      await page.evaluate((url) => window.editor.openUrl(url), `${server.main}/pictures/halves.png`);
      await opened(page);
      expect(await page.evaluate(() => document.documentElement.dir)).toBe(preferences.lang === 'he' ? 'rtl' : 'ltr');
      expect(await waitFor(() => page.evaluate(() => !!document.querySelector('[data-testid="photo-layer-row"]')))).toBe(true);
      expect(await violations()).toEqual([]);
      await page.close();
    }, 60_000);
  }
});
