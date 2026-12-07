// The tour in real Chrome (jsdom applies no CSS, lays nothing out): on a fresh install it shows over the switcher, the
// spotlight's hole around each step's target and its card beside it, all of the card on screen and not over the target;
// a step with nothing to point at in the middle. Left to right and right to left (Hebrew: the card on the other side).
// Screenshots of every step go to $TOUR_SHOTS when it is set (to look at them).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { join } from 'node:path';
import { startServers, launch, sleep } from './helpers/harness.js';

let server, browser, extension;
beforeAll(async () => {
  server = await startServers();
  ({ browser, extension } = await launch());
  for (const name of ['Alpha', 'Bravo', 'Charlie']) await (await browser.newPage()).goto(`${server.main}/p/${name}`);
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });

const frameOf = (page) => page.frames().find((frame) => frame.url().includes('markup/switcher.html'));
// The switcher over a page, staying open (Alt+E), with the tour not yet taken.
async function openWithTour(lang, size) {
  await extension.run((lang) => chrome.storage.local.set({ prefs: { lang }, onb: { at: 1, tour: false, flyout: true } }), lang);
  const page = await browser.newPage();
  await page.setViewport(size);
  await page.goto(`${server.main}/p/Home`);
  await page.bringToFront();
  await sleep(1500);
  await page.keyboard.down('Alt'); await page.keyboard.press('KeyE'); await page.keyboard.up('Alt');
  let frame = null;
  for (let i = 0; i < 40 && !frame; i++) { await sleep(100); frame = frameOf(page); }
  await frame.waitForSelector('[data-testid="tour-step-of"]', { timeout: 5000 });
  return { page, frame };
}
// Where the spotlight, the card and the step's target are, once the spotlight has stopped gliding.
const layout = (frame) => frame.evaluate(async () => {
  await new Promise((resolve) => setTimeout(resolve, 700));
  const rectangle = (element) => { if (!element) return null; const { left, top, right, bottom } = element.getBoundingClientRect(); return { left, top, right, bottom }; };
  return {
    step: document.querySelector('[data-testid="tour-step-of"]').textContent,
    title: document.querySelector('[data-testid="dialog-title"]').textContent,
    dialog: rectangle(document.querySelector('[data-testid="dialog"]')),
    spotlight: rectangle(document.querySelector('[data-testid="tour-spotlight"]')),
    side: document.querySelector('[data-testid="dialog"]').dataset.side || '',
    width: innerWidth, height: innerHeight,
  };
});
const overlap = (first, second) => Math.max(0, Math.min(first.right, second.right) - Math.max(first.left, second.left)) * Math.max(0, Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top));

async function walk(lang, size) {
  const { page, frame } = await openWithTour(lang, size);
  const steps = [];
  for (let i = 0; i < 12; i++) {
    const shown = await layout(frame);
    steps.push(shown);
    if (process.env.TOUR_SHOTS) await page.screenshot({ path: join(process.env.TOUR_SHOTS, `tour-${lang}-${i + 1}.png`) });
    const last = await frame.evaluate(() => !!document.querySelector('[data-testid="tour-done"]'));
    if (last) break;
    await frame.click('[data-testid="tour-next"]');
  }
  return { page, frame, steps };
}
function checkSteps(steps) {
  const count = Number(steps[0].step.split(' / ')[1]);
  expect(steps).toHaveLength(count);
  expect(count).toBeGreaterThanOrEqual(7);
  for (const shown of steps) {
    const { dialog, spotlight, width, height } = shown;
    // all of the card on screen
    expect(dialog.left, shown.title).toBeGreaterThanOrEqual(0);
    expect(dialog.top, shown.title).toBeGreaterThanOrEqual(0);
    expect(dialog.right, shown.title).toBeLessThanOrEqual(width);
    expect(dialog.bottom, shown.title).toBeLessThanOrEqual(height);
    if (spotlight.right - spotlight.left < 2) {
      // nothing to point at: the card in the middle
      expect(Math.abs((dialog.left + dialog.right) / 2 - width / 2), shown.title).toBeLessThan(2);
      continue;
    }
    // a hole on screen, the card beside it, not over it
    expect(spotlight.left, shown.title).toBeGreaterThanOrEqual(0);
    expect(spotlight.right, shown.title).toBeLessThanOrEqual(width);
    expect(overlap(dialog, spotlight), shown.title).toBe(0);
  }
}

describe('the tour', () => {
  it('left to right: every step on screen, the card beside the target', async () => {
    const { page, frame, steps } = await walk('en', { width: 1280, height: 800 });
    checkSteps(steps);
    expect(steps.some((shown) => shown.side === 'right')).toBe(true);
    expect(steps.some((shown) => shown.side === 'below')).toBe(true);
    await frame.click('[data-testid="tour-done"]');
    await sleep(300);
    expect(await frame.evaluate(() => document.querySelector('[data-testid="modal"]').hidden)).toBe(true);
    expect((await extension.run(() => chrome.storage.local.get('onb'))).onb.tour).toBe(true);
    await page.close();
  }, 60_000);

  it('right to left: mirrored, the card on the target’s left', async () => {
    const { page, frame, steps } = await walk('he', { width: 1280, height: 800 });
    expect(await frame.evaluate(() => document.documentElement.dir)).toBe('rtl');
    checkSteps(steps);
    expect(steps.some((shown) => shown.side === 'left')).toBe(true);
    expect(steps.some((shown) => shown.side === 'right')).toBe(false);
    await page.close();
  }, 60_000);

  it('a small window: the card still all on screen, and it follows a resize', async () => {
    const { page, frame, steps } = await walk('en', { width: 700, height: 560 });
    checkSteps(steps);
    await frame.click('[data-testid="tour-back"]');
    await page.setViewport({ width: 1100, height: 760 });
    const shown = await layout(frame);
    expect(shown.width).toBe(1100);
    expect(shown.dialog.right).toBeLessThanOrEqual(1100);
    expect(overlap(shown.dialog, shown.spotlight)).toBe(0);
    await page.close();
  }, 60_000);
});
