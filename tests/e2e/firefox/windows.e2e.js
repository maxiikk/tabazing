// Windows and links in real Firefox (tests/e2e/features.e2e.js goes through them in Chrome), the switcher framed in a page:
// a window split off, named from its row in the window list, a tab moved to it by its name and to a new window, the
// window closed and brought back by Undo with its name (Firefox keeps closed windows its own way: utils/browser.js
// closedTime); Open links… opens every web address of a text once, and leaves out file: ones (Firefox opens none for an
// extension).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers } from '../helpers/harness.js';
import { launchFirefox } from '../helpers/firefox.js';
import { waitFor, chord, cardMenu, choose, chooseItem, clickFor, runAction, switcherToast } from '../helpers/scenario.js';
import { translate, addDictionaries } from '../../../utils/translations.js';
import EN from '../../../dictionaries/en.json';

addDictionaries({ en: EN });
let servers, browser, extension;
beforeAll(async () => {
  servers = await startServers();
  ({ browser, extension } = await launchFirefox());
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });

const url = (name) => `${servers.main}/p/${name}`;
const menuOpen = (frame) => frame.evaluate(() => !!document.querySelector('[data-testid="menu"]'));
const stripOf = async (windowId) => (await extension.tabs()).filter((tab) => tab.windowId === windowId).map((tab) => tab.title).join();
// Until the window's tabs are these (titles, in order); then checks they were (a tab Firefox brings back shows its address
// a moment as it loads again).
async function expectStrip(windowId, expected) {
  const strip = await waitFor(async () => { const now = await stripOf(windowId); return now === expected && now; });
  expect(strip || (await stripOf(windowId))).toBe(expected);
}
/** A window of these pages only (every other tab closed, and with them the other windows), `pinned` (titles) pinned: resolves to the last one's page and the window's id. */
async function pagesOnly(names, { pinned = [] } = {}) {
  const before = (await extension.tabs()).map((tab) => tab.id);
  let page = null;
  for (const name of names) {
    page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(url(name));
  }
  if (before.length) await extension.run((ids) => chrome.tabs.remove(ids), before);
  for (const title of pinned) await extension.run((id) => chrome.tabs.update(id, { pinned: true }), (await extension.tabNamed(title)).id);
  return { page, windowId: (await extension.tabNamed(names.at(-1))).windowId };
}

describe('windows in Firefox', () => {
  it('Move to ▸ Split the window here; the window named from its row; Move to ▸ that window by its name, a new window', async () => {
    await extension.setPreferences({ allWindows: true });
    const { page, windowId } = await pagesOnly(['Alpha', 'Bravo', 'Charlie', 'Home'], { pinned: ['Home'] });
    const frame = await extension.openOver(page);
    await cardMenu(frame, 'Bravo');
    await choose(frame, EN.tabMoveTo, EN.moveSplit);
    const split = await waitFor(async () => { const bravo = await extension.tabNamed('Bravo'); return bravo && bravo.windowId !== windowId && bravo.windowId; });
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
    expect(await waitFor(async () => ((await extension.local('windowNames')) || {})[split]?.name === 'Research')).toBe(true);
    expect(await waitFor(async () => (await (await row()).evaluate((element) => element.textContent)).includes('Research'))).toBe(true);
    await cardMenu(frame, 'Alpha');
    await choose(frame, EN.tabMoveTo, translate('windowChoice', { window: 'Research', count: 2 }));
    await expectStrip(split, 'Bravo,Charlie,Alpha');
    await cardMenu(frame, 'Charlie');
    await choose(frame, EN.tabMoveTo, EN.paletteNewWindow);
    const alone = await waitFor(async () => { const charlie = await extension.tabNamed('Charlie'); return charlie && charlie.windowId !== split && charlie.windowId; });
    expect(await stripOf(alone)).toBe('Charlie');
    expect(await extension.closeOver(page)).toBe(true);
  });

  it('Close window from its row’s menu; Undo brings it back, with its tabs and its name', async () => {
    const page = (await browser.pages()).find((candidate) => candidate.url() === url('Home'));
    const research = (await extension.tabNamed('Bravo')).windowId;
    const frame = await extension.openOver(page);
    const row = () => frame.$(`[data-window-id="${research}"]`);
    expect(await waitFor(row)).toBeTruthy();
    await (await row()).hover();
    expect(await clickFor(() => frame.$(`[data-window-id="${research}"] [data-testid="window-more"]`), () => menuOpen(frame))).toBe(true);
    await chooseItem(frame, EN.windowClose);
    expect(await waitFor(async () => !(await extension.tabNamed('Bravo')))).toBe(true);
    expect(await waitFor(async () => (await switcherToast(frame)).includes(translate('windowClosed', { window: 'Research' })))).toBe(true);
    await chord(page, 'Control', 'KeyZ');
    const back = await waitFor(async () => { const bravo = await extension.tabNamed('Bravo'); return bravo && bravo.windowId !== research && bravo.windowId; }, { timeout: 10000 });
    expect(back).toBeTruthy();
    await expectStrip(back, 'Bravo,Alpha');
    expect(await waitFor(async () => ((await extension.local('windowNames')) || {})[back]?.name === 'Research')).toBe(true);
    expect(await extension.closeOver(page)).toBe(true);
  });
});

describe('Open links…, in Firefox', () => {
  it('every web address in the text once, in tabs of this window; a file: one is left out (Firefox opens none for an extension)', async () => {
    const { page, windowId } = await pagesOnly(['Home']);
    const frame = await extension.openOver(page);
    await runAction(frame, page, 'open links', 'open-links');
    expect(await waitFor(() => frame.$('[data-testid="links-input"]'))).toBeTruthy();
    const host = servers.main.replace(/^http:\/\//, '');
    await page.keyboard.type(`Read ${servers.main}/p/First and ${host}/p/Second, then ${servers.main}/p/First again, and file:///C:/notes/todo.txt too.`);
    expect(await waitFor(async () => (await frame.evaluate(() => document.querySelector('[data-testid="links-count"]').textContent)) === translate('linksCount', { count: 2 }))).toBe(true);
    await chord(page, 'Control', 'Enter');
    await expectStrip(windowId, 'Home,First,Second');
    expect(await extension.closeOver(page)).toBe(true);
  });
});
