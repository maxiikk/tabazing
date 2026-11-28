// The cards and their menu in real Firefox (tests/e2e/features.e2e.js in Chrome), the switcher framed in a page: the card
// styles of Settings -> Cards (plain cards: no picture, no button, their menu by a right-click or Shift+F10),
// the card's menu with its submenus (keys and mouse), the jump letters (Alt+J; Alt+Shift+J on a page), and renaming a tab
// (F2). Each scenario starts from a window of its own pages, with the default settings.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { startServers } from '../helpers/harness.js';
import { launchFirefox, sleep } from '../helpers/firefox.js';
import { waitFor, chord, cardTitles, cardMenu, chooseItem, clickFor, menuLabels, runAction, focusedItem, switcherToast } from '../helpers/scenario.js';
import { translate, addDictionaries } from '../../../utils/translations.js';
import EN from '../../../dictionaries/en.json';

addDictionaries({ en: EN });
let servers, browser, extension;
beforeAll(async () => {
  servers = await startServers();
  ({ browser, extension } = await launchFirefox());
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });
beforeEach(() => extension.run(() => chrome.storage.local.remove('prefs')));

const url = (name) => `${servers.main}/p/${name}`;
const preferences = () => extension.local('prefs').then((prefs) => prefs || {});
const menuOpen = (frame) => frame.evaluate(() => !!document.querySelector('[data-testid="menu"]'));
// The label of the submenu open ('' when none is).
const openSubmenu = (frame) => frame.evaluate(() => { const open = document.querySelector('[data-testid="submenu"]'); return open ? open.getAttribute('aria-label') : ''; });
/** A window of these pages only (every other tab closed): resolves to the last one's page, shown. */
async function pagesOnly(names) {
  const before = (await extension.tabs()).map((tab) => tab.id);
  let page = null;
  for (const name of names) {
    page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(url(name));
  }
  if (before.length) await extension.run((ids) => chrome.tabs.remove(ids), before);
  return page;
}

describe('cards and their menu, in Firefox', () => {
  it('Settings -> Cards -> Card style: Plain draws titles only (no picture, no buttons), Simple the site’s icon and × only', async () => {
    const page = await pagesOnly(['Alpha', 'Bravo', 'Charlie']);
    const frame = await extension.openOver(page);
    const style = async (name) => {
      await runAction(frame, page, 'settings', 'settings');
      expect(await clickFor(() => frame.$('[data-testid="settings-tab-cards"]'), () => frame.$('[data-testid="select-settings-card-style"]'))).toBeTruthy();
      await clickFor(() => frame.$('[data-testid="select-settings-card-style"]'), () => menuOpen(frame));
      await chooseItem(frame, translate('settingsCardStyleName', { style: name }));
      const settingsOpen = () => frame.evaluate(() => !!document.querySelector('[data-testid="settings-tab-cards"]'));
      for (let tries = 0; tries < 3 && (await settingsOpen()); tries++) { // (Esc: Settings closes)
        await page.keyboard.press('Escape');
        await waitFor(async () => !(await settingsOpen()), { timeout: 1000 });
      }
      expect(await settingsOpen()).toBe(false);
    };
    const look = () => frame.evaluate(() => [...document.querySelectorAll('[data-testid="card-tab"]')].map((card) => ({
      title: card.querySelector('[data-testid="card-title"]').textContent, buttons: [...card.querySelectorAll('button')].map((button) => button.dataset.testid).sort(),
      pictures: card.querySelectorAll('[data-testid="card-thumb"]').length,
    })).sort((first, second) => first.title.localeCompare(second.title)));
    await style('plain');
    expect(await waitFor(async () => (await preferences()).cardButtons === 'none')).toBe(true);
    expect(await preferences()).toMatchObject({ cardPicture: 'none', cardButtons: 'none', showTags: false });
    expect(await waitFor(async () => (await look()).every((card) => card.pictures === 0))).toBe(true);
    expect(await look()).toEqual(['Alpha', 'Bravo', 'Charlie'].map((title) => ({ title, buttons: [], pictures: 0 })));
    await style('simple');
    expect(await waitFor(async () => (await preferences()).cardButtons === 'close')).toBe(true);
    expect(await waitFor(async () => (await look()).every((card) => card.pictures === 1))).toBe(true);
    expect(await look()).toEqual(['Alpha', 'Bravo', 'Charlie'].map((title) => ({ title, buttons: ['card-close', 'card-pick'], pictures: 1 })));
    expect(await extension.closeOver(page)).toBe(true);
  });

  it('plain cards: their menu (a right-click, Shift+F10) still reaches every action', async () => {
    await extension.setPreferences({ cardPicture: 'none', cardButtons: 'none', showTags: false });
    const page = await pagesOnly(['Alpha', 'Bravo', 'Charlie']);
    const frame = await extension.openOver(page);
    await cardMenu(frame, 'Bravo');
    expect(await menuLabels(frame)).toEqual(expect.arrayContaining([EN.star, EN.tabPin, EN.renameTab, EN.workspaceAddTo, EN.tabMoveTo, EN.menuCopy, EN.actionSnooze, EN.tabArchive, EN.actionMore, EN.actionClose]));
    await chooseItem(frame, EN.tabPin);
    expect(await waitFor(async () => (await extension.tabNamed('Bravo')).pinned)).toBe(true);
    expect(await waitFor(async () => (await switcherToast(frame)).includes(translate('pinnedOne', { title: 'Bravo' })))).toBe(true); // (it knows now)
    // Shift+F10: Bravo's still, selected (WebDriver has no menu key to press: tests/e2e/features.e2e.js presses it in Chrome).
    await chord(page, 'Shift', 'F10');
    expect(await waitFor(() => menuOpen(frame))).toBe(true);
    expect(await menuLabels(frame)).toContain(EN.tabUnpin);
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await menuOpen(frame)))).toBe(true);
    await cardMenu(frame, 'Alpha');
    await chooseItem(frame, EN.actionClose);
    expect(await waitFor(async () => !(await extension.tabNamed('Alpha')))).toBe(true);
    expect(await extension.closeOver(page)).toBe(true);
  });

  it('the menu’s submenus open with the keys (→, Enter; ← and Esc go back) and with the mouse (resting on one, a click)', async () => {
    const page = await pagesOnly(['Alpha', 'Bravo', 'Charlie']);
    const frame = await extension.openOver(page);
    await cardMenu(frame, 'Bravo');
    await page.keyboard.press('Escape'); // (the menu closes; Bravo stays selected)
    await chord(page, 'Shift', 'F10');
    expect(await waitFor(async () => (await focusedItem(frame)) === EN.star)).toBe(true); // (its first item)
    await page.keyboard.press('m'); // (type-ahead: the first item starting with M)
    expect(await focusedItem(frame)).toBe(EN.tabMoveTo);
    await page.keyboard.press('ArrowRight');
    expect(await waitFor(async () => (await openSubmenu(frame)) === EN.tabMoveTo)).toBe(true);
    expect(await waitFor(async () => (await menuLabels(frame)).includes(EN.paletteNewWindow))).toBe(true);
    await page.keyboard.press('ArrowLeft');
    expect(await waitFor(async () => (await openSubmenu(frame)) === '')).toBe(true);
    expect(await focusedItem(frame)).toBe(EN.tabMoveTo);
    await sleep(800); // (letters typed within 700 ms of each other make one word: this one starts anew)
    await page.keyboard.press('c');
    expect(await focusedItem(frame)).toBe(EN.menuCopy);
    await page.keyboard.press('Enter');
    expect(await waitFor(async () => (await openSubmenu(frame)) === EN.menuCopy)).toBe(true);
    expect(await menuLabels(frame)).toEqual([EN.copyLink, EN.paletteCopyMarkdown, EN.copyTitle]);
    await page.keyboard.press('Escape'); // (one level)
    expect(await waitFor(async () => (await openSubmenu(frame)) === '')).toBe(true);
    expect(await menuOpen(frame)).toBe(true);
    const item = (label) => frame.evaluateHandle((label) => [...document.querySelectorAll('[data-testid="menu-item"]')].find((menuItem) => menuItem.querySelector('[data-testid="menu-item-label"]').textContent === label), label).then((handle) => handle.asElement());
    await (await item(EN.actionMore)).hover();
    expect(await waitFor(async () => (await openSubmenu(frame)) === EN.actionMore)).toBe(true);
    expect(await menuLabels(frame)).toEqual(expect.arrayContaining([EN.sleepOthers, EN.muteOthers]));
    await (await item(EN.actionSnooze)).click();
    expect(await waitFor(async () => (await openSubmenu(frame)) === EN.actionSnooze)).toBe(true);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await menuOpen(frame)))).toBe(true);
    expect(await extension.closeOver(page)).toBe(true);
  });
});

describe('going to a tab, and naming it, in Firefox', () => {
  it('jump letters: Alt+J puts a letter on every card; typing one goes to its tab', async () => {
    const page = await pagesOnly(['Alpha', 'Bravo', 'Charlie', 'Delta']);
    const frame = await extension.openOver(page);
    await chord(page, 'Alt', 'KeyJ');
    const labels = await waitFor(async () => {
      const found = await frame.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid="card-tab"]')].map((card) => [
        card.querySelector('[data-testid="card-title"]').textContent, (card.querySelector('[data-testid="card-jump"]') || {}).textContent || ''])));
      return Object.values(found).every(Boolean) && Object.keys(found).length === 4 && found;
    });
    expect(labels).toBeTruthy();
    expect(new Set(Object.values(labels)).size).toBe(4);
    await page.keyboard.type(labels.Bravo);
    expect(await waitFor(async () => (await extension.tabNamed('Bravo')).active)).toBe(true);
    expect(await extension.switcherClosed(page)).toBe(true);
  });

  it('Alt+Shift+J on a page opens the switcher with the letters on', async () => {
    const page = await extension.ready((await browser.pages()).find((candidate) => candidate.url() === url('Bravo')));
    await page.keyboard.down('Alt');
    await sleep(150); // (the page's shortcuts read the workspaces' keys as Alt goes down)
    await chord(page, 'Shift', 'KeyJ');
    await page.keyboard.up('Alt');
    expect(await extension.shownOver(page, () => document.querySelectorAll('[data-testid="card-jump"]').length > 0)).toBeTruthy();
    expect(await extension.closeOver(page)).toBe(true);
  });

  it('F2 renames the selected tab: its card and the search go by the new name; Use the page’s title gives its own back', async () => {
    const page = await pagesOnly(['Alpha', 'Bravo', 'Home']);
    const frame = await extension.openOver(page);
    await cardMenu(frame, 'Bravo');
    await page.keyboard.press('Escape');
    await page.keyboard.press('F2');
    expect(await waitFor(() => frame.$('[data-testid="rename-name"]'))).toBeTruthy();
    await page.keyboard.type('Bug 4567');
    await page.keyboard.press('Enter');
    expect(await waitFor(async () => (await cardTitles(frame)).includes('Bug 4567'))).toBe(true);
    expect(await cardTitles(frame)).not.toContain('Bravo');
    const titles = await extension.local('titles');
    expect(Object.values(titles).map((kept) => kept.n)).toEqual(['Bug 4567']);
    expect((await extension.tabNamed('Bravo')).title).toBe('Bravo'); // (the page keeps its own)
    await page.keyboard.type('4567');
    expect(await waitFor(() => frame.evaluate(() => [...document.querySelectorAll('[data-testid="search-dropdown"] [role="option"]')].some((row) => row.textContent.includes('Bug 4567'))))).toBe(true);
    await page.keyboard.press('Escape'); // (the search is emptied)
    await cardMenu(frame, 'Bug 4567');
    await chooseItem(frame, EN.renameTab);
    expect(await clickFor(() => frame.$('[data-testid="rename-reset"]'), async () => (await cardTitles(frame)).includes('Bravo'))).toBe(true);
    expect(await cardTitles(frame)).not.toContain('Bug 4567');
    expect(await extension.closeOver(page)).toBe(true);
  });
});
