// The page tools in real Chrome: started from the switcher's Page tools card over a page, they run in the page itself
// (page-tools.js, put there by the background) in a closed shadow root over everything. The colour picker reads the real
// screenshot (tabs.captureVisibleTab) pixel for pixel: the colour clicked is the page's, and the switcher opens on it; the
// inspector covers the page and Esc takes it all away, leaving the page as it was. Hidden elements stay hidden after a reload
// (one the page adds later too) until shown again; the toolbar is moved by its grip and stays where it was put. Switch
// environment shows in the page when the switcher isn't open, in the switcher's dialog when it is; that dialog's list stays
// inside it, however long an address.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch, sleep } from './helpers/harness.js';
import { Scenario, waitFor, switcherFrame, shownSwitcher, clickFor, settled } from './helpers/scenario.js';

const SWATCH = '#12AB34';
let server, browser, extension, scenario;
beforeAll(async () => {
  server = await startServers();
  server.serve('/tools', Buffer.from(`<!doctype html><meta charset="utf-8"><title>Tools page</title>
<body style="margin:0;font:16px system-ui;background:#fff">
<h1 style="margin:20px;font:700 32px/40px Georgia, serif">Heading</h1>
<div data-testid="swatch" style="position:absolute;left:100px;top:120px;width:400px;height:300px;background:${SWATCH}"></div>
</body>`), 'text/html; charset=utf-8');
  server.serve('/late', Buffer.from(`<!doctype html><meta charset="utf-8"><title>Late page</title>
<body style="margin:0;font:16px system-ui;background:#fff">
<div data-testid="banner" style="position:absolute;left:100px;top:120px;width:400px;height:200px;background:#c33">Subscribe now</div>
<script>setTimeout(() => { const late = document.createElement('aside'); late.dataset.testid = 'late'; late.textContent = 'Added later'; late.style.cssText = 'position:absolute;left:100px;top:400px;width:300px;height:100px;background:#36c'; document.body.append(late); }, 600);</script>
</body>`), 'text/html; charset=utf-8');
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });

async function openToolsPage() {
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 700 });
  await page.goto(server.main + '/tools');
  return scenario.ready(page);
}
const toolsHost = (page) => page.evaluate(() => !!document.querySelector('[data-testid="page-tools-host"]'));
// The extension's shadow roots in `page` made open from now on (until it reloads): the content scripts' world is patched, so
// the test can look into (and click in) what they show, as a person sees it. (Every tab at its address: one a failed test
// left open has it too.)
async function openShadows(page) {
  await extension.run((url) => chrome.tabs.query({}).then((tabs) => Promise.all(tabs.filter((tab) => tab.url === url).map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => {
    if (Element.prototype.attachShadow.opened) return;
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (options) { return attach.call(this, { ...options, mode: 'open' }); };
    Element.prototype.attachShadow.opened = true;
  } })))), page.url());
}
// In `hostTestid`'s (open) shadow root: the element `testid` ({ box, text }), else null.
const inShadow = (page, hostTestid, testid) => page.evaluate((hostTestid, testid) => {
  const root = document.querySelector(`[data-testid="${hostTestid}"]`)?.shadowRoot;
  const element = root && root.querySelector(`[data-testid="${testid}"]`);
  if (!element) return null;
  const box = element.getBoundingClientRect();
  return { box: { x: box.x, y: box.y, width: box.width, height: box.height }, text: element.textContent };
}, hostTestid, testid);
const clickInShadow = (page, hostTestid, testid) => page.evaluate((hostTestid, testid) => document.querySelector(`[data-testid="${hostTestid}"]`).shadowRoot.querySelector(`[data-testid="${testid}"]`).click(), hostTestid, testid);
const shownIn = (page, testid) => page.evaluate((testid) => { const element = document.querySelector(`[data-testid="${testid}"]`); return !!element && getComputedStyle(element).display !== 'none'; }, testid);
const hiddenRules = () => extension.run(() => chrome.storage.local.get('hiddenElements').then((stored) => (stored.hiddenElements && stored.hiddenElements.rules) || []));
// Click the middle of the page's element `testid` (the hide tool's pointer over it first).
async function clickOn(page, testid) {
  const box = await page.evaluate((testid) => { const rect = document.querySelector(`[data-testid="${testid}"]`).getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }; }, testid);
  await page.mouse.move(box.x, box.y);
  await page.mouse.move(box.x + 1, box.y + 1);
  await sleep(100);
  await page.mouse.click(box.x + 1, box.y + 1);
}
// Over `page`: the switcher, its Page tools card, the tool `id`; resolves once the tool is in the page.
async function startTool(page, id) {
  const frame = await scenario.openSwitcher(page);
  expect(await clickFor(() => frame.$('[data-testid="page-tools-button"]'), () => frame.$('[data-testid="page-tools-popover"]'))).toBeTruthy();
  const tile = await frame.$(`[data-testid="page-tool"][data-tool="${id}"]`);
  await settled(tile); // (the popover drops in: a press on a part not yet uncovered goes to the card under it)
  await tile.click();
  expect(await waitFor(() => toolsHost(page))).toBe(true);
  expect(await scenario.switcherClosed(page)).toBe(true);
}

describe('the page tools', () => {
  it('the colour picker: a click on the page picks its very pixel, and the switcher opens on that colour', async () => {
    const page = await openToolsPage();
    await startTool(page, 'color');
    await sleep(800); // (the screenshot it reads)
    // Until it has the screenshot a click picks nothing: clicked again.
    const shown = await waitFor(async () => {
      await page.mouse.move(300, 270);
      await page.mouse.move(301, 271);
      await page.mouse.click(301, 271);
      return shownSwitcher(page, () => !!document.querySelector('[data-testid="color-input"]'), { timeout: 2500 });
    }, { timeout: 12_000 });
    expect(shown).toBeTruthy();
    expect(await shown.evaluate(() => document.querySelector('[data-testid="color-input"]').value)).toBe(SWATCH);
    expect(await shown.evaluate(() => document.querySelector('[data-testid="color-format-hex"] [data-testid="color-format-value"]').textContent)).toBe(SWATCH);
    // (it stays a moment to say the colour was copied)
    expect(await waitFor(async () => !(await toolsHost(page)))).toBe(true);
    const stored = await extension.run(() => chrome.storage.local.get('pickedColors').then((found) => found.pickedColors));
    expect(stored[0]).toBe(SWATCH);
    await page.close();
  });

  it('the inspector covers the page in a shadow root of its own; Esc takes it away and the page is as it was', async () => {
    const page = await openToolsPage();
    await page.evaluate(() => scrollTo(0, 0));
    const before = await page.evaluate(() => ({ html: document.body.innerHTML.length, scroll: scrollY }));
    await startTool(page, 'inspect');
    const host = await page.evaluate(() => {
      const element = document.querySelector('[data-testid="page-tools-host"]');
      const box = element.getBoundingClientRect();
      return { open: element.shadowRoot, z: getComputedStyle(element).zIndex, box: [box.x, box.y, box.width, box.height], size: [innerWidth, innerHeight] };
    });
    expect(host.open).toBeNull(); // closed: the page's scripts can't reach into it
    expect(host.z).toBe('2147483647');
    expect(host.box).toEqual([0, 0, ...host.size]);
    await page.mouse.move(60, 40); // over the heading
    await sleep(200);
    await page.mouse.click(60, 40); // pinned
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await toolsHost(page)))).toBe(true);
    expect(await page.evaluate(() => ({ html: document.body.innerHTML.length, scroll: scrollY }))).toEqual(before);
    expect(switcherFrame(page)).toBeTruthy(); // (the prepared switcher, still waiting in the page)
    await page.close();
  });

  it('Hide elements: a click hides what is under it, kept for the site; Ctrl+Z brings it back and forgets it', async () => {
    const page = await openToolsPage();
    await startTool(page, 'hide');
    const swatchShown = () => shownIn(page, 'swatch');
    await clickOn(page, 'swatch');
    expect(await waitFor(async () => !(await swatchShown()))).toBe(true);
    expect(await waitFor(async () => (await hiddenRules()).length === 1)).toBe(true);
    await page.keyboard.down('Control');
    await page.keyboard.press('z');
    await page.keyboard.up('Control');
    expect(await waitFor(swatchShown)).toBe(true);
    expect(await waitFor(async () => (await hiddenRules()).length === 0)).toBe(true);
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await toolsHost(page)))).toBe(true);
    await page.close();
  });

  it('Hide elements: what was hidden stays hidden after a reload, one the page adds later too; Show all again brings them back for good', async () => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1000, height: 700 });
    await page.goto(server.main + '/late');
    await scenario.ready(page);
    expect(await waitFor(() => shownIn(page, 'late'))).toBe(true);
    await openShadows(page);
    await startTool(page, 'hide');
    const hint = await inShadow(page, 'page-tools-host', 'page-tools-hint');
    expect(!hint || hint.text === '' || hint.box.height === 0).toBe(true); // (no hint under the toolbar: the keys are in the mode's tooltip)
    await clickOn(page, 'banner');
    expect(await waitFor(async () => !(await shownIn(page, 'banner')))).toBe(true);
    await clickOn(page, 'late');
    expect(await waitFor(async () => !(await shownIn(page, 'late')))).toBe(true);
    expect(await waitFor(async () => (await hiddenRules()).length === 2)).toBe(true);
    const rules = await hiddenRules();
    expect(rules.map((rule) => rule.selector).sort()).toEqual(['aside[data-testid="late"]', 'div[data-testid="banner"]']); // (by their test ids, steadier than where they are)
    expect(rules.every((rule) => rule.scope === 'site' && rule.target === server.main && rule.enabled)).toBe(true);
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await toolsHost(page)))).toBe(true);

    await page.reload();
    await scenario.ready(page);
    expect(await page.evaluate(() => !!document.querySelector('[data-testid="banner"]'))).toBe(true);
    expect(await shownIn(page, 'banner')).toBe(false);
    expect(await waitFor(() => page.evaluate(() => !!document.querySelector('[data-testid="late"]')))).toBe(true);
    expect(await shownIn(page, 'late')).toBe(false); // (hidden as it came: no flash)

    await openShadows(page);
    await startTool(page, 'hide');
    expect(await waitFor(() => inShadow(page, 'page-tools-host', 'page-tools-show-all'))).toBeTruthy();
    await clickInShadow(page, 'page-tools-host', 'page-tools-show-all');
    expect(await waitFor(() => shownIn(page, 'banner'))).toBe(true);
    expect(await waitFor(() => shownIn(page, 'late'))).toBe(true);
    expect(await waitFor(async () => (await hiddenRules()).length === 0)).toBe(true);
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await toolsHost(page)))).toBe(true);
    await page.reload();
    await scenario.ready(page);
    expect(await waitFor(() => shownIn(page, 'late'))).toBe(true);
    expect(await shownIn(page, 'banner')).toBe(true);
    await page.close();
  });

  it('the page tools’ toolbar is moved by its grip, and comes back where it was put', async () => {
    const page = await openToolsPage();
    await openShadows(page);
    await startTool(page, 'hide');
    const grip = await waitFor(() => inShadow(page, 'page-tools-host', 'page-tools-grip'));
    const before = (await inShadow(page, 'page-tools-host', 'page-tools-toolbar')).box;
    const from = { x: grip.box.x + grip.box.width / 2, y: grip.box.y + grip.box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    const step = -Math.floor(Math.min(150, before.x) / 10); // (left, as far as there is room)
    for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + step * i, from.y + 30 * i);
    await page.mouse.up();
    const moved = (await inShadow(page, 'page-tools-host', 'page-tools-toolbar')).box;
    expect(Math.round(moved.x - before.x)).toBe(step * 10);
    expect(Math.round(moved.y - before.y)).toBe(300);
    expect(await waitFor(() => extension.run(() => chrome.storage.local.get('popupPositions').then((stored) => (stored.popupPositions || {})['page-tools-toolbar'])))).toBeTruthy();
    // (still where it was put while the pointer goes near it: it no longer jumps out of the way)
    await page.mouse.move(moved.x + 5, moved.y + 5);
    await sleep(300);
    expect((await inShadow(page, 'page-tools-host', 'page-tools-toolbar')).box.y).toBeCloseTo(moved.y, 0);
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await toolsHost(page)))).toBe(true);
    await startTool(page, 'hide');
    await waitFor(() => inShadow(page, 'page-tools-host', 'page-tools-toolbar'));
    await sleep(300);
    const again = (await inShadow(page, 'page-tools-host', 'page-tools-toolbar')).box;
    expect(Math.abs(again.x - moved.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(again.y - moved.y)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await extension.run(() => chrome.storage.local.remove('popupPositions'));
    await page.close();
  });

  it('Edit page text: the page takes typing while it runs, and is a page again after Esc', async () => {
    const page = await openToolsPage();
    await startTool(page, 'edit');
    expect(await page.evaluate(() => document.designMode)).toBe('on');
    await page.mouse.click(60, 40); // in the heading
    await page.keyboard.press('End');
    await page.keyboard.type(' changed');
    expect(await page.evaluate(() => document.querySelector('h1').textContent)).toBe('Heading changed');
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await toolsHost(page)))).toBe(true);
    expect(await page.evaluate(() => document.designMode)).toBe('off');
    await page.close();
  });

  it('Switch environment: a long address (a preview’s host, a deep path) ends in … inside its row, the list never scrolls sideways', async () => {
    const preview = 'https://feature-checkout-redesign-with-a-very-long-branch-name-1234.preview.shop.example';
    await extension.run((key, sets) => chrome.storage.local.set({ [key]: sets }), 'environments', [{ id: 'shop', name: 'Shop', bases: [{ id: 'here', url: server.main }, { id: 'preview', url: preview }] }]);
    const page = await openToolsPage();
    await page.goto(server.main + '/tools?' + 'path=/catalogue/category/subcategory/product-with-a-long-name/variant/'.repeat(4));
    await scenario.ready(page);
    const frame = await scenario.openSwitcher(page);
    expect(await clickFor(() => frame.$('[data-testid="page-tools-button"]'), () => frame.$('[data-testid="page-tools-popover"]'))).toBeTruthy();
    const tile = await frame.$('[data-testid="page-tool"][data-tool="environments"]');
    await settled(tile);
    await tile.click();
    expect(await waitFor(() => frame.$('[data-testid="environments-list"]'))).toBeTruthy();
    await sleep(400); // (the dialog grows in)
    const sizes = await frame.evaluate(() => {
      const list = document.querySelector('[data-testid="environments-list"]');
      const body = list.closest('.tool-dialog-body') || list.parentElement;
      const dialog = list.closest('[role="dialog"]') || body;
      const rows = [...list.querySelectorAll('[data-testid="environment"]')].map((row) => {
        const box = row.getBoundingClientRect(), address = row.querySelector('[data-testid="environment-address"]'), plus = row.querySelector('[data-testid="environment-new-tab"]').getBoundingClientRect();
        return { right: box.right, plusRight: plus.right, cut: address.scrollWidth > address.clientWidth };
      });
      return { body: [body.scrollWidth, body.clientWidth], dialogRight: dialog.getBoundingClientRect().right, rows };
    });
    expect(sizes.body[0]).toBeLessThanOrEqual(sizes.body[1]);
    for (const row of sizes.rows) {
      expect(row.right).toBeLessThanOrEqual(sizes.dialogRight);
      expect(row.plusRight).toBeLessThanOrEqual(row.right);
      expect(row.cut).toBe(true);
    }
    await page.close();
  });

  it('the Page tools card is wide enough for every tool at once: four a row, no scrolling, ↓ to the one under', async () => {
    const page = await openToolsPage();
    const frame = await scenario.openSwitcher(page);
    expect(await clickFor(() => frame.$('[data-testid="page-tools-button"]'), () => frame.$('[data-testid="page-tools-popover"]'))).toBeTruthy();
    await settled(await frame.$('[data-testid="page-tools-popover"]'));
    const layout = await frame.evaluate(() => {
      const body = document.querySelector('[data-testid="page-tools-body"]'), popover = document.querySelector('[data-testid="page-tools-popover"]').getBoundingClientRect();
      const tiles = [...document.querySelectorAll('[data-testid="page-tool"]')].map((tile) => tile.getBoundingClientRect());
      return { scrolls: body.scrollHeight > body.clientHeight + 1, inside: popover.left >= 0 && popover.right <= innerWidth && popover.bottom <= innerHeight,
        firstRow: tiles.filter((tile) => Math.abs(tile.top - tiles[0].top) < 2).length };
    });
    expect(layout).toEqual({ scrolls: false, inside: true, firstRow: 4 });
    await page.keyboard.press('ArrowDown');
    expect(await frame.evaluate(() => document.activeElement.dataset.tool)).toBe('inspect');
    await page.close();
  });

  it('the shortcuts on the page: Ctrl+Alt+N shows Switch environment in the page (no switcher opened), Ctrl+Alt+O starts the outlines in it', async () => {
    await extension.run((key, sets) => chrome.storage.local.set({ [key]: sets }), 'environments', [{ id: 'shop', name: 'Shop', bases: [{ id: 'here', url: server.main, label: 'Here' }, { id: 'other', url: 'https://shop.example', label: 'Live' }] }]);
    const page = await openToolsPage();
    await openShadows(page);
    await page.mouse.click(700, 600); // (the page has the keyboard)
    const press = async (code) => { await page.keyboard.down('Control'); await page.keyboard.down('Alt'); await page.keyboard.press(code); await page.keyboard.up('Alt'); await page.keyboard.up('Control'); };
    const inPage = () => page.evaluate(() => !!document.querySelector('[data-testid="environment-switcher-host"]'));
    await press('KeyN');
    expect(await waitFor(inPage)).toBe(true);
    expect(await waitFor(() => inShadow(page, 'environment-switcher-host', 'environment-switcher-list'))).toBeTruthy();
    const addresses = await page.evaluate(() => [...document.querySelector('[data-testid="environment-switcher-host"]').shadowRoot.querySelectorAll('[data-testid="environment-switcher-address"]')].map((element) => element.textContent));
    expect(addresses).toEqual([server.main + '/tools', 'https://shop.example/tools']);
    expect(await page.evaluate(() => document.querySelector('[data-testid="environment-switcher-host"]').shadowRoot.activeElement?.dataset.testid)).toBe('environment-switcher-go');
    expect(await scenario.switcherClosed(page)).toBe(true);
    expect(await shownSwitcher(page, () => !!document.querySelector('[data-testid="environments-form"]'), { timeout: 1000 })).toBeFalsy();
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await inPage()))).toBe(true);
    await page.mouse.click(700, 600);
    await press('KeyO');
    expect(await waitFor(() => toolsHost(page))).toBe(true);
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await toolsHost(page)))).toBe(true);
    await page.close();
  });

  it('Switch environment while the switcher is open over the page: its dialog there, nothing in the page', async () => {
    const page = await openToolsPage();
    await scenario.openSwitcher(page);
    const tabId = await extension.tabId(page);
    // (what the page's shortcut sends, hotkey.js)
    await extension.run((id) => chrome.scripting.executeScript({ target: { tabId: id, frameIds: [0] }, func: () => chrome.runtime.sendMessage({ type: 'tabazing:page-key', action: 'tool', tool: 'environments' }) }), tabId);
    expect(await shownSwitcher(page, () => !!document.querySelector('[data-testid="environments-form"]'), { timeout: 8000 })).toBeTruthy();
    expect(await page.evaluate(() => !!document.querySelector('[data-testid="environment-switcher-host"]'))).toBe(false);
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Escape'); await sleep(250); }
    expect(await scenario.switcherClosed(page)).toBe(true);
    await extension.run(() => chrome.storage.local.remove('environments'));
    await page.close();
  });

  it('Screenshot: Enter takes the visible page, Ctrl+S downloads it as a PNG named after the site', async () => {
    const page = await openToolsPage();
    const before = await extension.run(() => chrome.downloads.search({}).then((items) => items.length));
    await startTool(page, 'screenshot');
    await sleep(300);
    await page.keyboard.press('Enter');
    await sleep(800); // (the screenshot, then its card)
    await page.keyboard.down('Control');
    await page.keyboard.press('s');
    await page.keyboard.up('Control');
    const item = await waitFor(() => extension.run((count) => chrome.downloads.search({ orderBy: ['-startTime'] }).then((items) => items.length > count && items[0].filename ? items[0] : null), before), { timeout: 10_000 });
    expect(item.filename).toMatch(/screenshot-[^\\/]+-\d{4}-\d{2}-\d{2}-\d{6}( \(\d+\))?\.png$/);
    expect(item.mime).toBe('image/png');
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await toolsHost(page)))).toBe(true);
    await page.close();
  });
});
