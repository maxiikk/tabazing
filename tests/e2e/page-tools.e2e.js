// The page tools in real Chrome: started from the switcher's Page tools card over a page, they run in the page itself
// (page-tools.js, put there by the background) in a closed shadow root over everything. The colour picker reads the real
// screenshot (tabs.captureVisibleTab) pixel for pixel: the colour clicked is the page's, and the switcher opens on it; the
// inspector covers the page and Esc takes it all away, leaving the page as it was.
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
});
