// The new features in real Chrome, as a user goes through them: plain cards and the card styles of Settings -> Cards, the
// card's menu with its submenus (keys and mouse), the jump letters, the "New" tag of tabs not visited yet, closing the tabs
// around one, moving tabs (another window, a new one, splitting a window, along the strip) and naming windows, sorting a
// window's tabs, opening a list of links, putting the other tabs to sleep, and renaming a tab. Each scenario starts from a
// window of its own pages, with the default settings, and checks the browser's real tabs.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { startServers, launch } from './helpers/harness.js';
import { Scenario, waitFor, chord, switcherFrame, shownSwitcher, closeShown, cardTitles, cardMenu, choose, chooseItem, clickFor, menuLabels, switcherToast, runAction, focusedItem } from './helpers/scenario.js';
import { translate, addDictionaries } from '../../utils/translations.js';
import EN from '../../dictionaries/en.json';

addDictionaries({ en: EN });
let server, browser, extension, scenario;
beforeAll(async () => {
  server = await startServers();
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });
beforeEach(() => extension.run(() => chrome.storage.local.remove('prefs')));

const setPreferences = (preferences) => extension.run((wanted) => chrome.storage.local.get('prefs').then(({ prefs }) => chrome.storage.local.set({ prefs: { ...prefs, ...wanted } })), preferences);
const preferences = () => extension.run(() => chrome.storage.local.get('prefs').then(({ prefs }) => prefs || {}));
const unseenTabs = () => extension.run(() => chrome.storage.session.get('unseen').then(({ unseen }) => Object.keys(unseen || {})));
const titlesOf = (tabs) => tabs.map((tab) => tab.title);
// The tabs of the window `windowId`, in their order.
const windowTabs = async (windowId) => (await scenario.tabs()).filter((tab) => tab.windowId === windowId);
const tabNamed = async (title) => (await scenario.tabs()).find((tab) => tab.title === title);
const stripOf = async (windowId) => titlesOf(await windowTabs(windowId)).join();
// Until the window's tabs are these (titles, in order); then checks they are.
async function expectStrip(windowId, expected) {
  await waitFor(async () => (await stripOf(windowId)) === expected);
  expect(await stripOf(windowId)).toBe(expected);
}
/**
 * A window of these pages only (every tab there was before closed, and with them the other windows), `pinned` (titles)
 * pinned: resolves to the last one's page, shown (the switcher opens over it), and the window's id.
 */
async function pagesOnly(names, { pinned = [] } = {}) {
  const before = (await scenario.tabs()).map((tab) => tab.id);
  const pages = [];
  for (const name of names) pages.push(await scenario.open(name));
  await extension.run((ids) => chrome.tabs.remove(ids), before);
  for (const title of pinned) await extension.run((id) => chrome.tabs.update(id, { pinned: true }), (await tabNamed(title)).id);
  return { page: await scenario.ready(pages.at(-1)), windowId: (await tabNamed(names.at(-1))).windowId };
}
// Esc until the switcher over `page` has closed.
async function closeSwitcher(page) {
  const frame = switcherFrame(page);
  expect(!frame || await closeShown(frame)).toBe(true);
}
const menuOpen = (frame) => frame.evaluate(() => !!document.querySelector('[data-testid="menu"]'));
// The label of the submenu open ('' when none is).
const openSubmenu = (frame) => frame.evaluate(() => { const open = document.querySelector('[data-testid="submenu"]'); return open ? open.getAttribute('aria-label') : ''; });

describe('cards and their menu', () => {
  it('Settings -> Cards -> Card style: Plain draws titles only (no picture, no buttons), Simple the site’s icon and × only', async () => {
    const { page } = await pagesOnly(['Alpha', 'Bravo', 'Charlie']);
    const frame = await scenario.openSwitcher(page);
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
      pictures: card.querySelectorAll('[data-testid="card-thumb"]').length, shots: card.querySelectorAll('[data-testid="card-preview"]').length,
    })).sort((first, second) => first.title.localeCompare(second.title)));
    await style('plain');
    expect(await waitFor(async () => (await preferences()).cardButtons === 'none')).toBe(true);
    expect(await preferences()).toMatchObject({ cardPicture: 'none', cardButtons: 'none', showTags: false });
    expect(await waitFor(async () => (await look()).every((card) => card.pictures === 0))).toBe(true);
    expect(await look()).toEqual(['Alpha', 'Bravo', 'Charlie'].map((title) => ({ title, buttons: [], pictures: 0, shots: 0 })));
    await style('simple');
    expect(await waitFor(async () => (await preferences()).cardButtons === 'close')).toBe(true);
    expect(await waitFor(async () => (await look()).every((card) => card.pictures === 1))).toBe(true);
    // (× and the tick box that goes with it: no quick actions)
    expect(await look()).toEqual(['Alpha', 'Bravo', 'Charlie'].map((title) => ({ title, buttons: ['card-close', 'card-pick'], pictures: 1, shots: 0 })));
    await closeSwitcher(page);
  });

  it('plain cards: their menu (a right-click, Shift+F10, the menu key) still reaches every action', async () => {
    await setPreferences({ cardPicture: 'none', cardButtons: 'none', showTags: false });
    const { page } = await pagesOnly(['Alpha', 'Bravo', 'Charlie']);
    const frame = await scenario.openSwitcher(page);
    await cardMenu(frame, 'Bravo');
    expect(await menuLabels(frame)).toEqual(expect.arrayContaining([EN.star, EN.tabPin, EN.renameTab, EN.workspaceAddTo, EN.tabMoveTo, EN.menuCopy, EN.actionSnooze, EN.tabArchive, EN.actionMore, EN.actionClose]));
    await chooseItem(frame, EN.tabPin);
    expect(await waitFor(async () => (await tabNamed('Bravo')).pinned)).toBe(true);
    // The keyboard: the selected card's menu (Bravo's still), from Shift+F10 or the menu key.
    for (const open of [() => chord(page, 'Shift', 'F10'), () => page.keyboard.press('ContextMenu')]) {
      await open();
      expect(await waitFor(() => menuOpen(frame))).toBe(true);
      expect(await menuLabels(frame)).toContain(EN.tabUnpin);
      await page.keyboard.press('Escape');
      expect(await waitFor(async () => !(await menuOpen(frame)))).toBe(true);
    }
    await cardMenu(frame, 'Alpha');
    await chooseItem(frame, EN.actionClose);
    expect(await waitFor(async () => !(await tabNamed('Alpha')))).toBe(true);
    await closeSwitcher(page);
  });

  it('the menu’s submenus open with the keys (→, Enter; ← and Esc go back) and with the mouse (resting on one, a click)', async () => {
    const { page } = await pagesOnly(['Alpha', 'Bravo', 'Charlie']);
    const frame = await scenario.openSwitcher(page);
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
    await page.keyboard.press('c'); // (a word of its own: the arrow keys since ended the "m")
    expect(await focusedItem(frame)).toBe(EN.menuCopy);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('c');
    expect(await focusedItem(frame)).toBe(EN.menuCopy);
    await page.keyboard.press('Enter');
    expect(await waitFor(async () => (await openSubmenu(frame)) === EN.menuCopy)).toBe(true);
    expect(await menuLabels(frame)).toEqual([EN.copyLink, EN.paletteCopyMarkdown, EN.copyTitle]);
    await page.keyboard.press('Escape'); // (one level)
    expect(await waitFor(async () => (await openSubmenu(frame)) === '')).toBe(true);
    expect(await menuOpen(frame)).toBe(true);
    // The mouse: resting on More opens it; a click on Snooze opens that one instead.
    const item = (label) => frame.evaluateHandle((label) => [...document.querySelectorAll('[data-testid="menu-item"]')].find((menuItem) => menuItem.querySelector('[data-testid="menu-item-label"]').textContent === label), label).then((handle) => handle.asElement());
    await (await item(EN.actionMore)).hover();
    expect(await waitFor(async () => (await openSubmenu(frame)) === EN.actionMore)).toBe(true);
    expect(await menuLabels(frame)).toEqual(expect.arrayContaining([EN.sleepOthers, EN.muteOthers]));
    await (await item(EN.actionSnooze)).click();
    expect(await waitFor(async () => (await openSubmenu(frame)) === EN.actionSnooze)).toBe(true);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    expect(await waitFor(async () => !(await menuOpen(frame)))).toBe(true);
    await closeSwitcher(page);
  });
});

describe('going to a tab', () => {
  it('jump letters: Alt+J puts a letter on every card; typing one goes to its tab', async () => {
    const { page } = await pagesOnly(['Alpha', 'Bravo', 'Charlie', 'Delta']);
    const frame = await scenario.openSwitcher(page);
    await chord(page, 'Alt', 'KeyJ');
    const labels = await waitFor(async () => {
      const found = await frame.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid="card-tab"]')].map((card) => [
        card.querySelector('[data-testid="card-title"]').textContent, (card.querySelector('[data-testid="card-jump"]') || {}).textContent || ''])));
      return Object.values(found).every(Boolean) && Object.keys(found).length === 4 && found;
    });
    expect(labels).toBeTruthy();
    expect(new Set(Object.values(labels)).size).toBe(4);
    await page.keyboard.type(labels.Bravo);
    expect(await waitFor(async () => (await tabNamed('Bravo')).active)).toBe(true);
    expect(await scenario.switcherClosed(page)).toBe(true);
  });

  it('Alt+Shift+J on a page opens the switcher with the letters on', async () => {
    const page = await scenario.ready(await scenario.pageOf('Bravo'));
    await scenario.pageKey(page, 'Shift', 'KeyJ');
    const frame = await shownSwitcher(page, () => document.querySelectorAll('[data-testid="card-jump"]').length > 0);
    expect(frame).toBeTruthy();
    expect(await closeShown(frame)).toBe(true);
  });

  it('a tab opened in the background says “New” until it is looked at', async () => {
    const { page } = await pagesOnly(['Alpha', 'Bravo']);
    await extension.run((url) => chrome.tabs.create({ url, active: false }), scenario.url('Later'));
    expect(await waitFor(async () => (await tabNamed('Later')) && (await unseenTabs()).length === 1)).toBe(true);
    const unseen = (frame) => frame.evaluate(() => [...document.querySelectorAll('[data-testid="card-tab"]')].filter((card) => card.querySelector('[data-testid="card-unseen"]'))
      .map((card) => [card.querySelector('[data-testid="card-title"]').textContent, card.querySelector('[data-testid="card-unseen"]').textContent]));
    // (A switcher prepared in the page shows what it drew at once, then what it reads again: the tag may come a moment later.)
    const tagged = async (frame, expected) => { await waitFor(async () => JSON.stringify(await unseen(frame)) === JSON.stringify(expected)); return unseen(frame); };
    let frame = await scenario.openSwitcher(page);
    expect(await tagged(frame, [['Later', EN.unseenTag]])).toEqual([['Later', EN.unseenTag]]);
    await closeSwitcher(page);
    const later = await scenario.ready(await scenario.pageOf('Later')); // (looked at)
    expect(await waitFor(async () => (await unseenTabs()).length === 0)).toBe(true);
    frame = await scenario.openSwitcher(later);
    expect(await tagged(frame, [])).toEqual([]);
    await closeSwitcher(later);
  });
});

describe('the tabs around one, windows and the tab strip', () => {
  it('Close multiple tabs ▸ to the right, to the left, the others: never the pinned ones, and Undo brings them back', async () => {
    const { page, windowId } = await pagesOnly(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Home'], { pinned: ['Home'] });
    const frame = await scenario.openSwitcher(page);
    expect(await stripOf(windowId)).toBe('Home,Alpha,Bravo,Charlie,Delta');
    await cardMenu(frame, 'Bravo');
    await choose(frame, EN.menuCloseMany, translate('tabCloseRight', { count: 2 }));
    await expectStrip(windowId, 'Home,Alpha,Bravo');
    expect(await waitFor(async () => (await switcherToast(frame)).includes(translate('closedCount', { count: 2 })))).toBe(true); // (with its Undo)
    await chord(page, 'Control', 'KeyZ');
    await expectStrip(windowId, 'Home,Alpha,Bravo,Charlie,Delta');
    await cardMenu(frame, 'Bravo');
    await choose(frame, EN.menuCloseMany, translate('tabCloseLeft', { count: 1 }));
    await expectStrip(windowId, 'Home,Bravo,Charlie,Delta');
    await cardMenu(frame, 'Charlie');
    await choose(frame, EN.menuCloseMany, translate('tabCloseOthers', { count: 2 }));
    await expectStrip(windowId, 'Home,Charlie');
    expect((await tabNamed('Home')).pinned).toBe(true);
    await closeSwitcher(page);
  });

  it('Move to ▸ Split the window here; a window named; Move to ▸ that window by its name, a new window; Alt+Shift+Home', async () => {
    await setPreferences({ allWindows: true });
    const { page, windowId } = await pagesOnly(['Alpha', 'Bravo', 'Charlie', 'Home'], { pinned: ['Home'] });
    const frame = await scenario.openSwitcher(page);
    await cardMenu(frame, 'Bravo');
    await choose(frame, EN.tabMoveTo, EN.moveSplit);
    const split = await waitFor(async () => { const bravo = await tabNamed('Bravo'); return bravo && bravo.windowId !== windowId && bravo.windowId; });
    expect(split).toBeTruthy();
    await expectStrip(split, 'Bravo,Charlie');
    expect(await stripOf(windowId)).toBe('Home,Alpha');
    // Its row in the window list: ⋯ -> Rename window…
    const row = () => frame.$(`[data-window-id="${split}"]`);
    expect(await waitFor(row)).toBeTruthy();
    await (await row()).hover();
    expect(await clickFor(() => frame.$(`[data-window-id="${split}"] [data-testid="window-more"]`), () => menuOpen(frame))).toBe(true);
    await chooseItem(frame, EN.windowRename);
    expect(await waitFor(() => frame.$('[data-testid="window-name-input"]'))).toBeTruthy();
    await page.keyboard.type('Research');
    await page.keyboard.press('Enter');
    expect(await waitFor(async () => {
      const { windowNames } = await extension.run(() => chrome.storage.local.get('windowNames'));
      return !!windowNames && !!windowNames[split] && windowNames[split].name === 'Research';
    })).toBe(true);
    expect(await waitFor(async () => (await (await row()).evaluate((element) => element.textContent)).includes('Research'))).toBe(true);
    await cardMenu(frame, 'Alpha');
    await choose(frame, EN.tabMoveTo, translate('windowChoice', { window: 'Research', count: 2 }));
    await expectStrip(split, 'Bravo,Charlie,Alpha');
    await cardMenu(frame, 'Charlie');
    await choose(frame, EN.tabMoveTo, EN.paletteNewWindow);
    const alone = await waitFor(async () => { const charlie = await tabNamed('Charlie'); return charlie && charlie.windowId !== split && charlie.windowId; });
    expect(await stripOf(alone)).toBe('Charlie');
    // Alt+Shift+Home: the selected card's tab to the start of its window.
    await cardMenu(frame, 'Alpha');
    await page.keyboard.press('Escape');
    await chord(page, 'Alt', 'Shift', 'Home');
    await expectStrip(split, 'Alpha,Bravo');
    await closeSwitcher(page);
  });

  it('Sort this window’s tabs by title: pinned ones stay first; Undo puts them back', async () => {
    const { page, windowId } = await pagesOnly(['Delta', 'Alpha', 'Charlie', 'Bravo', 'Home'], { pinned: ['Home'] });
    const frame = await scenario.openSwitcher(page);
    await runAction(frame, page, 'sort title', 'sort-tabs-title');
    await expectStrip(windowId, 'Home,Alpha,Bravo,Charlie,Delta');
    expect(await waitFor(async () => (await switcherToast(frame)).includes(translate('windowSorted', { by: 'title' })))).toBe(true);
    await chord(page, 'Control', 'KeyZ');
    await expectStrip(windowId, 'Home,Delta,Alpha,Charlie,Bravo');
    await closeSwitcher(page);
  });

  it('Open links…: every address in the text once, in tabs of this window', async () => {
    const { page, windowId } = await pagesOnly(['Home']);
    const frame = await scenario.openSwitcher(page);
    await runAction(frame, page, 'open links', 'open-links');
    expect(await waitFor(() => frame.$('[data-testid="links-input"]'))).toBeTruthy();
    const host = server.main.replace(/^http:\/\//, '');
    await page.keyboard.type(`Read ${server.main}/p/First and ${host}/p/Second, then ${server.main}/p/First again.`);
    expect(await waitFor(async () => (await frame.evaluate(() => document.querySelector('[data-testid="links-count"]').textContent)) === translate('linksCount', { count: 2 }))).toBe(true);
    await chord(page, 'Control', 'Enter');
    await expectStrip(windowId, 'Home,First,Second');
    await closeSwitcher(page);
  });

  it('More ▸ Put the other tabs to sleep: once the switcher closes, the others sleep but the one shown and pinned ones; Mute the other tabs: none plays', async () => {
    const { page } = await pagesOnly(['Pinned', 'Alpha', 'Bravo', 'Home'], { pinned: ['Pinned'] });
    const frame = await scenario.openSwitcher(page);
    await cardMenu(frame, 'Alpha');
    await choose(frame, EN.actionMore, EN.muteOthers);
    expect(await waitFor(async () => (await switcherToast(frame)).includes(EN.othersMuteNone))).toBe(true);
    await cardMenu(frame, 'Alpha');
    await choose(frame, EN.actionMore, EN.sleepOthers);
    expect(await waitFor(async () => (await switcherToast(frame)).includes(translate('sleepLaterCount', { count: 1 })))).toBe(true); // (Bravo)
    await closeSwitcher(page);
    expect(await waitFor(async () => (await tabNamed('Bravo')).discarded)).toBe(true);
    const others = await Promise.all(['Pinned', 'Alpha', 'Home'].map(tabNamed));
    expect(others.map((tab) => tab.discarded)).toEqual([false, false, false]);
  });

  it('F2 renames the selected tab: its card and the search go by the new name; Use the page’s title gives its own back', async () => {
    const { page } = await pagesOnly(['Alpha', 'Bravo', 'Home']);
    const frame = await scenario.openSwitcher(page);
    await cardMenu(frame, 'Bravo');
    await page.keyboard.press('Escape');
    await page.keyboard.press('F2');
    expect(await waitFor(() => frame.$('[data-testid="rename-name"]'))).toBeTruthy();
    await page.keyboard.type('Bug 4567');
    await page.keyboard.press('Enter');
    expect(await waitFor(async () => (await cardTitles(frame)).includes('Bug 4567'))).toBe(true);
    expect(await cardTitles(frame)).not.toContain('Bravo');
    const { titles } = await extension.run(() => chrome.storage.local.get('titles'));
    expect(Object.values(titles).map((kept) => kept.n)).toEqual(['Bug 4567']);
    expect((await tabNamed('Bravo')).title).toBe('Bravo'); // (the page keeps its own)
    await page.keyboard.type('4567');
    expect(await waitFor(() => frame.evaluate(() => [...document.querySelectorAll('[data-testid="search-dropdown"] [role="option"]')].some((row) => row.textContent.includes('Bug 4567'))))).toBe(true);
    await page.keyboard.press('Escape'); // (the search is emptied)
    await cardMenu(frame, 'Bug 4567');
    await chooseItem(frame, EN.renameTab);
    expect(await clickFor(() => frame.$('[data-testid="rename-reset"]'), async () => (await cardTitles(frame)).includes('Bravo'))).toBe(true);
    expect(await cardTitles(frame)).not.toContain('Bug 4567');
    await closeSwitcher(page);
  });
});
