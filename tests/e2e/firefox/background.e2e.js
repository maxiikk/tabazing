// Firefox stops the extension's background once it has been unused a while (an event page: Chrome's service worker
// sleeps too, tests/e2e/menus.e2e.js), and starts it again for what it listens to. In real Firefox, stopped as Firefox
// stops it: the right-click menus stay, made right for their tab as one shows, and act; a switcher open over a page,
// whose way to the background (utils/api-bridge.js) closed with it, reads everything again and goes on following the tabs;
// the shortcuts on pages start it again.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers } from '../helpers/harness.js';
import { launchFirefox, sleep } from '../helpers/firefox.js';
import { waitFor, cardTitles, cardMenu } from '../helpers/scenario.js';

let servers, browser, extension;
const pages = {};
beforeAll(async () => {
  servers = await startServers();
  ({ browser, extension } = await launchFirefox());
  for (const name of ['Alpha', 'Charlie', 'Delta', 'Bravo']) {
    pages[name] = await browser.newPage();
    await pages[name].setViewport({ width: 1280, height: 800 });
    await pages[name].goto(url(name));
  }
  await extension.setWorkspaces({ list: [{ id: 'shop', name: 'Shop', color: 'green', key: 1, tabs: [{ url: url('Alpha'), title: 'Alpha' }] }], current: null, last: null });
  await sleep(1000); // (the pages loaded, and what the background does about them done)
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });

const url = (name) => `${servers.main}/p/${name}`;
const TAB_MENU = 'tabContextMenu';

describe('when Firefox has stopped the background', () => {
  it('the right-click menus stay; one shown starts it again, which makes its checkmarks right for its tab; a click acts', async () => {
    await extension.tabMenu('Bravo');
    expect(await extension.menuItemsWhen(TAB_MENU, (items) => items['add:shop'] && !items['add:shop'].checked)).toBeTruthy();
    await extension.closeMenu(TAB_MENU);
    await extension.stopBackground();
    expect(await extension.tabMenu('Alpha')).toBe('open');
    expect(await extension.menuItemsWhen(TAB_MENU, (items) => items['add:shop'] && items['add:shop'].checked)).toBeTruthy(); // (Alpha's, not Bravo's)
    expect(await extension.backgroundState()).toBe('running');
    await extension.stopBackground();
    await extension.menuItemsWhen(TAB_MENU, (items) => items.star); // (still open)
    await extension.chooseMenuItem(TAB_MENU, 'star');
    expect(await waitFor(async () => Object.values((await extension.local('stars')) || {}).some((star) => star.u === url('Alpha')))).toBe(true);
  });

  it('a switcher open over a page reads everything again: a tab closed meanwhile goes, and it goes on following the tabs and acting', async () => {
    const page = pages.Bravo;
    const frame = await extension.openOver(page);
    expect(await cardTitles(frame)).toEqual(expect.arrayContaining(['Alpha', 'Charlie', 'Delta']));
    await extension.stopBackground();
    await extension.run(async () => { const [tab] = await chrome.tabs.query({ title: 'Charlie' }); await chrome.tabs.remove(tab.id); });
    expect(await waitFor(async () => !(await cardTitles(frame)).includes('Charlie'))).toBe(true);
    await sleep(500);
    await extension.stopBackground(); // (again, the switcher still open: what the tabs do reaches it once more)
    await extension.run(async () => { const [tab] = await chrome.tabs.query({ title: 'Alpha' }); await chrome.tabs.remove(tab.id); });
    expect(await waitFor(async () => !(await cardTitles(frame)).includes('Alpha'))).toBe(true);
    await cardMenu(frame, 'Delta');
    await page.keyboard.press('Escape'); // (the menu closes; Delta stays selected)
    await page.keyboard.press('Delete');
    expect(await waitFor(async () => !(await extension.tabNamed('Delta')))).toBe(true);
    expect(await extension.closeOver(page)).toBe(true);
  });

  it('the shortcuts on pages start it again: Alt+W tapped goes to the tab used before', async () => {
    const echo = await browser.newPage();
    await echo.goto(url('Echo'));
    await sleep(800);
    await extension.ready(pages.Bravo);
    await sleep(800);
    await extension.stopBackground();
    await pages.Bravo.keyboard.down('Alt');
    await pages.Bravo.keyboard.press('KeyW');
    await sleep(30);
    await pages.Bravo.keyboard.up('Alt');
    expect(await waitFor(async () => (await extension.tabNamed('Echo')).active)).toBe(true);
  });
});
