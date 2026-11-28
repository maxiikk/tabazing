// A card's menu and its submenus in real Chrome (jsdom has no layout): resting the pointer on "More" opens its submenu beside
// the menu, its first item level with "More", inside the window; near the window's right edge it opens on the menu's left
// instead; shortcuts and chevrons sit at the items' end, the chevrons pointing the way their submenus open; the pointer on
// its way into an open submenu crosses other items without them taking over. Right to left, all of it mirrored.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch, sleep } from './helpers/harness.js';
import { waitFor, chord, pointerReady, settled, switcherFrame } from './helpers/scenario.js';
import EN from '../../dictionaries/en.json';
import HE from '../../dictionaries/he.json';

let servers, browser, extension;
beforeAll(async () => {
  servers = await startServers();
  ({ browser, extension } = await launch());
  await extension.run(() => chrome.storage.local.set({ onb: { at: 1, tour: true, flyout: true } })); // (no tour over it)
  const extensionPage = await extension.extensionPage();
  await extensionPage.evaluate((list) => Promise.all(list.map((url) => chrome.tabs.create({ url, active: false }))), ['Alpha', 'Bravo', 'Charlie', 'Delta'].map((name) => `${servers.main}/p/${name}`));
  await extensionPage.close();
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });

async function openSwitcher(lang, height = 1100) {
  await extension.run((lang) => chrome.storage.local.set({ prefs: { lang } }), lang);
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height });
  await page.goto(`${servers.main}/p/Start`);
  await page.bringToFront();
  await waitFor(() => page.evaluate(() => !!document.querySelector('[data-testid="overlay-frame"]'))); // (its switcher prepared)
  await chord(page, 'Alt', 'KeyE');
  const frame = await waitFor(async () => {
    const shown = switcherFrame(page);
    return shown && await shown.evaluate(() => document.documentElement.classList.contains('revealed') && document.querySelectorAll('[data-testid="card-tab"]').length > 2) && shown;
  });
  await pointerReady(frame); // (shown long enough for clicks to count)
  return { page, frame };
}
// The open menu and its submenu, and the boxes of their parts: the item labelled `label` (its label, hint and chevron).
const layout = (frame, label) => frame.evaluate((label) => {
  const box = (element) => { if (!element) return null; const bounds = element.getBoundingClientRect(); return { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom }; };
  const item = [...document.querySelectorAll('[data-testid="menu-item"]')].find((x) => x.querySelector('[data-testid="menu-item-label"]').textContent === label);
  const submenu = document.querySelector('[data-testid="submenu"]');
  const chevron = item && item.querySelector('[data-testid="menu-item-chevron"] svg');
  return {
    vw: innerWidth, vh: innerHeight,
    menu: box(document.querySelector('[data-testid="menu"]')), submenu: box(submenu),
    firstInSubmenu: box(submenu && submenu.querySelector('[data-testid="menu-item"]')),
    item: box(item), label: box(item && item.querySelector('[data-testid="menu-item-label"]')),
    hint: box(item && item.querySelector('[data-testid="menu-item-hint"]')), chevron: box(chevron),
    chevronTurn: chevron ? getComputedStyle(chevron).transform.replace(/^matrix\((.*)\)$/, '$1').split(',').map((x) => Math.round(Number(x))).join(' ') : null,
    expanded: item && item.getAttribute('aria-expanded'),
  };
}, label);
// Right-click the second card at its middle, or at `x` (from the left edge of the window): resolves once its menu is there,
// dropped in.
async function rightClickCard(frame, x = null) {
  await frame.evaluate((x) => {
    const card = document.querySelectorAll('[data-testid="card-tab"]')[1];
    const bounds = card.getBoundingClientRect();
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x ?? bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2 }));
  }, x);
  const menu = await waitFor(() => frame.$('[data-testid="menu"]'));
  expect(menu).toBeTruthy();
  await settled(menu);
}
// The submenu, once it is open and placed.
const submenuShown = async (frame) => { const submenu = await waitFor(() => frame.$('[data-testid="submenu"]')); expect(submenu).toBeTruthy(); await settled(submenu); };
const near = (value, expected, slack = 2) => expect(Math.abs(value - expected)).toBeLessThanOrEqual(slack);

describe('a card’s menu and its submenus, in Chrome', () => {
  it('resting the pointer on More opens it beside the menu, level with More, on screen; hints and chevrons at the end', async () => {
    const { page, frame } = await openSwitcher('en');
    await rightClickCard(frame);
    const before = await layout(frame, EN.actionMore);
    expect(before.menu).toBeTruthy();
    expect(before.submenu).toBe(null);
    await page.mouse.move((before.item.left + before.item.right) / 2, (before.item.top + before.item.bottom) / 2, { steps: 4 });
    await submenuShown(frame);
    const open = await layout(frame, EN.actionMore);
    expect(open.expanded).toBe('true');
    expect(open.submenu).toBeTruthy();
    near(open.submenu.left, open.menu.right - 2); // after the menu, the way the text runs
    near(open.firstInSubmenu.top, open.item.top); // its first item level with More
    expect(open.submenu.right).toBeLessThanOrEqual(open.vw - 8);
    expect(open.submenu.bottom).toBeLessThanOrEqual(open.vh - 8);
    expect(open.chevron.left).toBeGreaterThan(open.label.right);
    near(open.chevron.right, open.item.right - 10, 6); // (at the end, inside its padding)
    expect(open.chevronTurn).toBe('0 -1 1 0 0 0'); // ▸ (a quarter turn back: its ⌄ points right)
    const star = await layout(frame, EN.star);
    expect(star.hint.left).toBeGreaterThan(star.label.right);
    near(star.hint.right, star.item.right - 10, 2);
    await page.close();
  });

  it('the pointer going from Move to diagonally across Copy into Move to’s submenu, slowly: it stays open all the way; resting on Copy opens Copy’s', async () => {
    const { page, frame } = await openSwitcher('en');
    await rightClickCard(frame);
    const from = (await layout(frame, EN.tabMoveTo)).item;
    await page.mouse.move(from.left + 24, (from.top + from.bottom) / 2, { steps: 3 });
    await submenuShown(frame);
    const open = await layout(frame, EN.tabMoveTo);
    const copy = (await layout(frame, EN.menuCopy)).item;
    expect(copy.top).toBeGreaterThanOrEqual(from.bottom - 1); // (Copy is below Move to: the way there crosses it)
    // Into the submenu's fourth item, a step every 70 ms: slower than the wait for another item's submenu (it crosses Copy).
    const target = { x: open.submenu.left + 30, y: Math.min(open.submenu.bottom - 10, open.firstInSubmenu.top + 3.5 * (open.firstInSubmenu.bottom - open.firstInSubmenu.top)) };
    const start = { x: from.left + 24, y: (from.top + from.bottom) / 2 }, steps = 14, seen = new Set();
    let overCopy = 0;
    for (let i = 1; i <= steps; i++) {
      const x = start.x + ((target.x - start.x) * i) / steps, y = start.y + ((target.y - start.y) * i) / steps;
      await page.mouse.move(x, y);
      if (y >= copy.top && y <= copy.bottom && x <= copy.right) overCopy++;
      await sleep(70);
      seen.add(await frame.evaluate(() => (document.querySelector('[data-testid="submenu"]') || { getAttribute: () => '' }).getAttribute('aria-label')));
    }
    expect(overCopy * 70).toBeGreaterThan(150); // (long enough over Copy for it to have taken over without the aim)
    expect([...seen]).toEqual([EN.tabMoveTo]);
    // Back onto Copy, resting there: its own submenu.
    await page.mouse.move((copy.left + copy.right) / 2, (copy.top + copy.bottom) / 2, { steps: 4 });
    expect(await waitFor(() => frame.evaluate((label) => (document.querySelector('[data-testid="submenu"]') || { getAttribute: () => '' }).getAttribute('aria-label') === label, EN.menuCopy))).toBe(true);
    await page.close();
  });

  it('near the window’s right or bottom edge it opens on the left of its menu, moved up as far as it must', async () => {
    const { page, frame } = await openSwitcher('en', 700);
    await rightClickCard(frame, 1280 - 40);
    await frame.evaluate((label) => [...document.querySelectorAll('[data-testid="menu-item"]')].find((x) => x.textContent.startsWith(label)).click(), EN.actionMore);
    await submenuShown(frame);
    const open = await layout(frame, EN.actionMore);
    expect(open.menu.right).toBeGreaterThan(open.vw - 260); // (the menu itself against the edge)
    near(open.submenu.right, open.menu.left + 2);
    expect(open.submenu.left).toBeGreaterThanOrEqual(8);
    expect(open.submenu.top).toBeGreaterThanOrEqual(8);
    expect(open.submenu.bottom).toBeLessThanOrEqual(open.vh - 8);
    expect(open.firstInSubmenu.top).toBeLessThanOrEqual(open.item.top + 1); // (level with More, or higher: never below it)
    await page.close();
  });

  it('right to left: on the left of the menu, the chevron pointing left, the hints at the items’ left end', async () => {
    const { page, frame } = await openSwitcher('he');
    await rightClickCard(frame);
    await frame.evaluate((label) => [...document.querySelectorAll('[data-testid="menu-item"]')].find((x) => x.textContent.startsWith(label)).click(), HE.actionMore);
    await submenuShown(frame);
    const open = await layout(frame, HE.actionMore);
    near(open.submenu.right, open.menu.left + 2);
    near(open.firstInSubmenu.top, open.item.top);
    expect(open.chevron.right).toBeLessThan(open.label.left);
    expect(open.chevronTurn).toBe('0 1 -1 0 0 0'); // ◂
    const star = await layout(frame, HE.star);
    expect(star.hint.right).toBeLessThan(star.label.left);
    await page.close();
  });
});
