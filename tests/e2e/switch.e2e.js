// What a page sees of Windowful tabs in real Chrome while tabs are switched with the keyboard (tests/e2e/alt-tab.e2e.js
// checks where each press lands): one frame, kept drawn but at no opacity until a key is pressed, on screen while
// Alt is held, and unseen again once Windowful tabs has closed, with nothing of the switcher shown before it is opened.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch, sleep } from './helpers/harness.js';

let server, browser, extension, first, second;
beforeAll(async () => {
  server = await startServers();
  ({ browser, extension } = await launch());
  await extension.run(() => chrome.storage.local.set({ onb: { at: 1, tour: true, flyout: true } })); // no tour over the switcher
  // Two pages, used one after the other: `second` is shown, `first` is the tab used before it.
  first = await browser.newPage();
  await first.goto(`${server.main}/p/First`);
  await first.bringToFront();
  await sleep(600);
  second = await browser.newPage();
  await second.goto(`${server.main}/p/Second`);
  await second.bringToFront();
  await sleep(2500); // (its frame is prepared meanwhile)
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });

const activeTitle = () => extension.run(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.title);
async function waitForActive(title) {
  for (let wait = 0; wait < 100; wait++) { if (await activeTitle() === title) return true; await sleep(50); }
  return false;
}
// The overlay's frame element, as the page sees it.
const overlay = (page) => page.evaluate(() => {
  const frames = [...document.querySelectorAll('[data-testid="overlay-frame"]')];
  const frame = frames[0];
  const style = frame && getComputedStyle(frame);
  return frame ? { count: frames.length, opacity: style.opacity, visibility: style.visibility, display: style.display, pointerEvents: style.pointerEvents, open: frame.matches(':popover-open'), inert: frame.inert } : null;
});
const switcherFrame = (page) => page.frames().find((frame) => frame.url().includes('markup/switcher.html'));
const revealed = (page) => switcherFrame(page).evaluate(() => document.documentElement.classList.contains('revealed'));
async function waitFor(test) {
  for (let wait = 0; wait < 100; wait++) { if (await test().catch(() => false)) return true; await sleep(50); }
  return false;
}

describe('switching with Alt held, in Chrome', () => {
  it('a prepared frame waits in the page: drawn (so Chrome has painted it ahead) but at no opacity, click-through, showing nothing', async () => {
    expect(await overlay(second)).toEqual({ count: 1, opacity: '0', visibility: 'visible', display: 'block', pointerEvents: 'none', open: false, inert: true });
    expect(await revealed(second)).toBe(false);
    // It has drawn the tabs, unseen.
    expect(await switcherFrame(second).evaluate(() => document.querySelectorAll('[data-testid="card-tab"]').length)).toBeGreaterThanOrEqual(2);
  });

  it('a quick Alt+W tap switches to the tab used before', async () => {
    expect(await activeTitle()).toBe('Second');
    await second.keyboard.down('Alt'); await second.keyboard.press('KeyW'); await second.keyboard.up('Alt');
    expect(await waitForActive('First')).toBe(true);
  });

  it('...and back again from there', async () => {
    await sleep(2500); // (the frame of the page now shown is prepared)
    await first.keyboard.down('Alt'); await first.keyboard.press('KeyW'); await first.keyboard.up('Alt');
    expect(await waitForActive('Second')).toBe(true);
  });

  it('Alt held: Windowful tabs is on screen over the page until Alt is let go, which switches', async () => {
    await sleep(2500);
    await second.keyboard.down('Alt'); await second.keyboard.press('KeyW');
    expect(await waitFor(() => revealed(second))).toBe(true);
    expect(await waitFor(async () => (await overlay(second)).opacity === '1')).toBe(true);
    expect(await overlay(second)).toMatchObject({ count: 1, opacity: '1', pointerEvents: 'auto', open: true, inert: false });
    expect(await activeTitle()).toBe('Second'); // not yet
    await second.keyboard.up('Alt');
    expect(await waitForActive('First')).toBe(true);
  });

  it('Esc closes it: the page has its prepared frame back, unseen', async () => {
    await first.bringToFront();
    await sleep(2500);
    await first.keyboard.down('Alt'); await first.keyboard.press('KeyE'); await first.keyboard.up('Alt');
    expect(await waitFor(async () => (await overlay(first)).opacity === '1')).toBe(true);
    await first.keyboard.press('Escape');
    expect(await waitFor(async () => (await overlay(first)).opacity === '0')).toBe(true);
    expect(await activeTitle()).toBe('First');
    expect(await waitFor(async () => await switcherFrame(first).evaluate(() => document.querySelectorAll('[data-testid="card-tab"]').length) >= 2)).toBe(true); // prepared again
    expect(await overlay(first)).toMatchObject({ count: 1, opacity: '0', pointerEvents: 'none', open: false, inert: true });
    expect(await revealed(first)).toBe(false);
  });
});
