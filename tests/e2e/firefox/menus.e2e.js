// Firefox's own right-click menus, opened and clicked in its window as a user does (tests/e2e/menu-clicks.e2e.js hands
// Chrome's clicks to the background instead: Chrome has no way to click them from a test). The Firefox copy asks for
// `menus` (Firefox's own name for them, whose API has the tab strip's menu): on a tab of the tab strip, the page's items for
// that tab (its checkmarks: that tab's workspaces and star, made right as the menu shows), acting on it, not on the tab shown;
// on a page, the same and Copy; on a link, its workspaces; on a picture, Edit image; on the toolbar button, the workspaces,
// Settings and What's new.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startServers } from '../helpers/harness.js';
import { launchFirefox, TOOLBAR_BUTTON, ORIGIN } from '../helpers/firefox.js';
import { waitFor } from '../helpers/scenario.js';
import { png } from '../helpers/png.js';
import { OUT } from '../../../scripts/firefox.js';
import { translate, addDictionaries } from '../../../utils/translations.js';
import EN from '../../../dictionaries/en.json';

addDictionaries({ en: EN });
let servers, browser, extension;
const pages = {};
beforeAll(async () => {
  servers = await startServers();
  servers.serve('/links', Buffer.from('<!doctype html><meta charset="utf-8"><title>Links</title><p style="margin:40px"><a id="out" href="/p/Linked">Linked text</a></p><p style="margin:40px"><a id="other" href="/p/Opened">Opened</a></p>'), 'text/html; charset=utf-8');
  servers.serve('/pictures/green.png', png(64, 48, () => [0, 160, 0, 255]), 'image/png');
  servers.serve('/picture', Buffer.from(`<!doctype html><meta charset="utf-8"><title>Picture</title><img id="picture" src="${servers.cross}/pictures/green.png" width="64" height="48" style="margin:40px">`), 'text/html; charset=utf-8');
  ({ browser, extension } = await launchFirefox());
  await extension.watchToasts();
  for (const name of ['Alpha', 'Charlie', 'Bravo']) pages[name] = await open(url(name));
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });

const url = (name) => `${servers.main}/p/${name}`;
const open = (address) => extension.openPage(address);
const SHOP = { id: 'shop', name: 'Shop', color: 'green', key: 1, tabs: [] };
const membersOf = async (id) => (await extension.workspaces()).list.find((workspace) => workspace.id === id).tabs;
const starred = async () => Object.values((await extension.local('stars')) || {}).map((star) => star.u);
const TAB_MENU = 'tabContextMenu', PAGE_MENU = 'contentAreaContextMenu', BUTTON_MENU = 'toolbar-context-menu';

describe('Firefox’s right-click menus', () => {
  it('the Firefox copy asks for `menus`, Firefox’s own name for them', () => {
    const manifest = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'));
    expect(manifest.permissions).toContain('menus');
    expect(manifest.permissions).not.toContain('contextMenus');
  });

  it('a tab of the tab strip that isn’t shown: the page’s items for that tab (its workspaces and star checked as they are for it), no Copy', async () => {
    await extension.setWorkspaces({ list: [{ ...SHOP, tabs: [{ url: url('Alpha'), title: 'Alpha' }] }], current: null, last: null });
    await extension.withModules((address) => window.extensionModules.store.setStar(address, 'Alpha', true), url('Alpha'));
    expect(await extension.tabMenu('Alpha')).toBe('open');
    const forAlpha = await extension.menuItemsWhen(TAB_MENU, (items) => items['add:shop'] && items['add:shop'].checked && items.star && items.star.checked);
    expect(forAlpha).toBeTruthy();
    expect(Object.keys(forAlpha)).toEqual(expect.arrayContaining(['add', 'add:shop', 'add-new', 'switch', 'switch:all', 'switch:shop', 'star', 'snooze', 'snooze:hour', 'snooze:tomorrow', 'snooze:week', 'archive', 'site']));
    expect(forAlpha).not.toHaveProperty('copy'); // (only the page itself has the clipboard)
    expect(forAlpha['switch:all']).toMatchObject({ type: 'radio', checked: true }); // (no workspace in use)
    expect(forAlpha['add:shop']).toMatchObject({ label: 'Shop', type: 'checkbox' });
    await extension.closeMenu(TAB_MENU);
    expect(await extension.tabMenu('Bravo')).toBe('open'); // (the tab shown, in no workspace, not starred)
    expect(await extension.menuItemsWhen(TAB_MENU, (items) => items['add:shop'] && !items['add:shop'].checked && items.star && !items.star.checked)).toBeTruthy();
    await extension.closeMenu(TAB_MENU);
  });

  it('its items act on the tab right-clicked, not the one shown: Star this page takes Alpha’s star off; Add to workspace ▸ Shop puts Charlie in it', async () => {
    let said = (await extension.toasts()).length;
    await extension.tabMenu('Alpha');
    await extension.menuItemsWhen(TAB_MENU, (items) => items.star && items.star.checked);
    await extension.chooseMenuItem(TAB_MENU, 'star');
    expect(await waitFor(async () => !(await starred()).includes(url('Alpha')))).toBe(true);
    const bravoTab = (await extension.tabNamed('Bravo')).id;
    expect(await extension.toast(EN.pageToastUnstarred, said)).toMatchObject({ tabId: bravoTab }); // (said on the tab shown)
    said = (await extension.toasts()).length;
    await extension.tabMenu('Charlie');
    await extension.menuItemsWhen(TAB_MENU, (items) => items['add:shop'] && !items['add:shop'].checked);
    await extension.chooseMenuItem(TAB_MENU, 'add:shop');
    expect(await waitFor(async () => (await membersOf('shop')).length === 2)).toBe(true);
    expect((await membersOf('shop')).map((member) => member.url)).toEqual([url('Alpha'), url('Charlie')]);
    expect(await extension.toast(translate('pageToastAddedToWorkspace', { name: 'Shop' }), said)).toMatchObject({ tabId: bravoTab });
    expect((await extension.tabNamed('Bravo')).active).toBe(true); // (still the one shown)
    await extension.tabMenu('Charlie');
    expect(await extension.menuItemsWhen(TAB_MENU, (items) => items['add:shop'] && items['add:shop'].checked)).toBeTruthy();
    await extension.closeMenu(TAB_MENU);
  });

  it('on a tab that isn’t shown: New workspace with this page makes one of it (Windowful tabs shows it in Settings, its name selected); Archive this tab archives and closes it', async () => {
    const extra = await open(url('Delta'));
    await pages.Bravo.bringToFront();
    expect(await waitFor(async () => (await extension.tabNamed('Bravo')).active)).toBe(true);
    await extension.tabMenu('Delta');
    await extension.menuItemsWhen(TAB_MENU, (items) => items['add-new']);
    await extension.chooseMenuItem(TAB_MENU, 'add-new');
    const made = await waitFor(async () => (await extension.workspaces()).list.find((workspace) => workspace.id !== 'shop'));
    expect(made).toBeTruthy();
    expect(made.tabs.map((member) => member.url)).toEqual([url('Delta')]);
    // The switcher over the page shown, on its card in Settings -> Workspaces: its name selected, to type another, as its note says.
    const settings = await extension.shownOver(pages.Bravo, (id) => {
      const name = document.querySelector(`[data-testid="settings-workspace"][data-workspace="${id}"] [data-testid="workspace-name-input"]`);
      return !!name && document.activeElement === name && name.selectionStart === 0 && name.selectionEnd === name.value.length;
    }, { argument: made.id });
    expect(settings).toBeTruthy();
    expect(await settings.evaluate(() => document.querySelector('[data-testid="toast"]').textContent)).toBe(translate('workspaceMadeFromPage', { name: made.name }));
    expect(await extension.closeOver(pages.Bravo)).toBe(true);
    const said = (await extension.toasts()).length;
    await extension.tabMenu('Delta');
    await extension.menuItemsWhen(TAB_MENU, (items) => items.archive && items['add:' + made.id] && items['add:' + made.id].checked);
    await extension.chooseMenuItem(TAB_MENU, 'archive');
    expect(await waitFor(async () => !(await extension.tabNamed('Delta')))).toBe(true);
    expect(await extension.run((address) => chrome.bookmarks.search({ url: address }).then((found) => found.length), url('Delta'))).toBe(1);
    expect(await extension.toast(translate('archivedCount', { count: 1 }), said)).toMatchObject({ tabId: (await extension.tabNamed('Bravo')).id });
    expect(await waitFor(() => extra.isClosed())).toBe(true); // (puppeteer hears of it a moment after Firefox)
    const workspaces = await extension.workspaces();
    await extension.setWorkspaces({ ...workspaces, list: workspaces.list.filter((workspace) => workspace.id === 'shop') });
  });

  it('Switch to workspace ▸ Shop (a radio item): Shop is in use, its tab shown', async () => {
    await extension.tabMenu('Bravo');
    await extension.menuItemsWhen(TAB_MENU, (items) => items['switch:shop']);
    await extension.chooseMenuItem(TAB_MENU, 'switch:shop');
    expect(await waitFor(async () => (await extension.workspaces()).current === 'shop')).toBe(true);
    expect(await waitFor(async () => ['Alpha', 'Charlie'].includes((await extension.tabs()).find((tab) => tab.active)?.title))).toBe(true);
    await extension.tabMenu('Bravo');
    expect(await extension.menuItemsWhen(TAB_MENU, (items) => items['switch:shop'] && items['switch:shop'].checked && !items['switch:all'].checked)).toBeTruthy();
    await extension.closeMenu(TAB_MENU);
  });

  it('a page’s own menu (a right-click in it): the same items and Copy, which copies its title and link; Snooze ▸ In 1 hour closes the tab until then', async () => {
    const page = await open(url('Later'));
    await page.mouse.click(400, 300, { button: 'right' });
    const items = await extension.menuItemsWhen(PAGE_MENU, (found) => found.copy);
    expect(Object.keys(items)).toEqual(expect.arrayContaining(['add', 'switch', 'star', 'snooze', 'snooze:hour', 'archive', 'copy', 'site']));
    const said = (await extension.toasts()).length;
    await extension.chooseMenuItem(PAGE_MENU, 'copy');
    expect(await extension.toast(EN.pageToastCopied, said)).toMatchObject({ tabId: (await extension.tabNamed('Later')).id });
    expect(await extension.inBrowserWindow(() => navigator.clipboard.readText())).toBe(`[Later](${url('Later')})`);
    await page.mouse.click(400, 300, { button: 'right' });
    await extension.menuItemsWhen(PAGE_MENU, (found) => found['snooze:hour']);
    const before = Date.now();
    await extension.chooseMenuItem(PAGE_MENU, 'snooze:hour');
    expect(await waitFor(async () => !(await extension.tabNamed('Later')))).toBe(true);
    const kept = await waitFor(async () => ((await extension.local('snoozed')) || []).find((item) => item.url === url('Later')));
    expect(kept).toBeTruthy();
    expect(kept.at - before).toBeGreaterThan(55 * 60 * 1000);
    expect(kept.at - before).toBeLessThan(65 * 60 * 1000);
  });

  it('a link’s menu: Add link to workspace ▸ Shop makes the page it leads to one of Shop’s tabs (closed, named as the link reads); Open link in workspace ▸ opens it there', async () => {
    const page = await open(`${servers.main}/links`);
    const rightClickLink = async (selector) => {
      const box = await (await page.$(selector)).boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
    };
    await rightClickLink('#out');
    const items = await extension.menuItemsWhen(PAGE_MENU, (found) => found['link-add:shop']);
    expect(Object.keys(items)).toEqual(expect.arrayContaining(['link-add', 'link-add:shop', 'link-open', 'link-open:shop']));
    await extension.chooseMenuItem(PAGE_MENU, 'link-add:shop');
    const added = await waitFor(async () => (await membersOf('shop')).find((member) => member.url === url('Linked')));
    expect(added).toMatchObject({ title: 'Linked text' }); // (Firefox says what the link reads)
    expect(await extension.tabNamed('Linked')).toBeUndefined(); // (closed until it is opened)
    const said = (await extension.toasts()).length;
    await rightClickLink('#other');
    await extension.menuItemsWhen(PAGE_MENU, (found) => found['link-open:shop']);
    await extension.chooseMenuItem(PAGE_MENU, 'link-open:shop');
    const opened = await waitFor(async () => { const tab = await extension.tabNamed('Opened'); return tab && tab.active && tab; });
    expect(opened).toBeTruthy();
    expect(await extension.toast(translate('pageToastOpenedInWorkspace', { name: 'Shop' }), said)).toMatchObject({ tabId: opened.id });
    const member = (await membersOf('shop')).find((kept) => kept.url === url('Opened'));
    expect(await waitFor(async () => ((await extension.bindings())[opened.id] || {}).shop === member.id)).toBe(true);
    await page.close();
  });

  it('a picture’s menu: Edit image opens the photo editor next to the tab, with the picture (fetched by the background from another site)', async () => {
    const page = await open(`${servers.main}/picture`);
    const box = await (await page.$('#picture')).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
    const items = await extension.menuItemsWhen(PAGE_MENU, (found) => found['edit-image']);
    expect(Object.keys(items)).toContain('edit-image');
    await extension.chooseMenuItem(PAGE_MENU, 'edit-image');
    const editorUrl = `${ORIGIN}/markup/photo-editor.html`;
    let editor = null;
    expect(await waitFor(async () => {
      for (const candidate of await browser.pages()) {
        if (candidate !== extension.page && await candidate.evaluate((address) => location.href.startsWith(address) && !document.querySelector('[data-testid="photo-file-facts"]').hidden, editorUrl).catch(() => false)) editor = candidate;
      }
      return !!editor;
    })).toBe(true); // (puppeteer lists the extension's pages as about:blank)
    expect(await editor.evaluate(() => document.querySelector('[data-testid="photo-file-facts"]').textContent)).toBe(translate('photoFacts', { width: 64, height: 48, count: 1 }));
    const placed = await extension.run(async (address) => {
      const tabs = await chrome.tabs.query({});
      const picture = tabs.find((tab) => tab.title === 'Picture');
      const editorTab = tabs.find((tab) => tab.url.startsWith(address));
      return { next: editorTab.windowId === picture.windowId && editorTab.index === picture.index + 1, opener: editorTab.openerTabId === picture.id };
    }, editorUrl);
    expect(placed).toEqual({ next: true, opener: true });
    await editor.close();
    await page.close();
  });

  it('the toolbar button’s menu: its workspaces, Close duplicate tabs, Settings and What’s new; Settings opens Windowful tabs on Settings', async () => {
    const page = pages.Bravo;
    await page.bringToFront();
    // (Firefox keeps an extension's button in its Extensions panel until it is pinned to the toolbar: pinned, as a user does)
    await extension.inBrowserWindow((id) => { CustomizableUI.addWidgetToArea(id, CustomizableUI.AREA_NAVBAR); }, TOOLBAR_BUTTON);
    expect(await extension.rightClick(BUTTON_MENU, { id: TOOLBAR_BUTTON })).toBe('open');
    const items = await extension.menuItemsWhen(BUTTON_MENU, (found) => found.settings);
    expect(Object.keys(items)).toEqual(expect.arrayContaining(['workspaces', 'workspaces:all', 'workspaces:shop', 'duplicates', 'settings', 'whats-new']));
    expect(items['workspaces:shop'].checked).toBe(true); // (in use)
    await extension.chooseMenuItem(BUTTON_MENU, 'settings');
    const settings = await waitFor(async () => {
      for (const candidate of [await extension.overlayFrame(page), await extension.switcherWindow()].filter(Boolean)) {
        const frame = candidate.mainFrame ? candidate.mainFrame() : candidate;
        if (await frame.evaluate(() => !!document.querySelector('[data-testid="settings-tab-cards"]')).catch(() => false)) return candidate;
      }
      return null;
    });
    expect(settings).toBeTruthy();
  });
});
