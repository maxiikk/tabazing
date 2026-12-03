// Workspaces in real Firefox (tests/e2e/workspaces.e2e.js goes through them in Chrome), where the switcher framed in a page
// makes its calls through the background (utils/api-bridge.js). A tab put in one (Alt+Shift+A on its page, a card's menu,
// Alt+A in the switcher) stays in it once closed: a closed card in its view, which opens it again. Switching to a workspace
// none of whose tabs is open opens them all, the others than the one shown born asleep (Firefox's tabs.create: discarded,
// with its title). Settings moves its tabs about (the framed switcher writes them itself), a closed workspace's button opens
// it, its menu closes it (Undo) or opens it in a window of its own; a tab opened from one of its tabs joins it, and closing
// it keeps that one too, never closing its window.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers } from '../helpers/harness.js';
import { launchFirefox, sleep } from '../helpers/firefox.js';
import { waitFor, chord, cardTitles, cardNamed, cardMenu, choose, chooseItem, clickFor, runAction, switcherToast } from '../helpers/scenario.js';
import { translate, addDictionaries } from '../../../utils/translations.js';
import EN from '../../../dictionaries/en.json';

addDictionaries({ en: EN });
let servers, browser, extension;
beforeAll(async () => {
  servers = await startServers();
  // A page with a link that opens in a new tab (its opener: the page).
  servers.serve('/links', Buffer.from('<!doctype html><meta charset="utf-8"><title>Links</title><a id="out" href="/p/Joined" target="_blank">Joined</a>'), 'text/html; charset=utf-8');
  ({ browser, extension } = await launchFirefox());
  await extension.watchToasts();
  await open('Base'); // (the window keeps a tab of no workspace)
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });

const SHOP = { id: 'shop', name: 'Shop', color: 'green', key: 1 };
const DOCS = { id: 'docs', name: 'Docs', color: 'blue', key: 2 };
const url = (name) => `${servers.main}/p/${name}`;
const membersOf = async (id) => (await extension.workspaces()).list.find((workspace) => workspace.id === id).tabs;
const tabAt = async (name) => (await extension.tabs()).find((tab) => tab.url === url(name));
const open = (name) => extension.openPage(url(name));
const ready = (page) => extension.ready(page);
const pageOf = async (name) => (await browser.pages()).find((page) => page.url() === url(name));
// Alt+Shift with a key on a page (hotkey.js): its content script reads the workspaces' keys as Alt goes down, then the key.
async function pageKey(page, code) {
  await page.keyboard.down('Alt');
  await sleep(150);
  await chord(page, 'Shift', code);
  await page.keyboard.up('Alt');
}
const switcherClosed = (page) => extension.switcherClosed(page);

describe('workspaces in Firefox', () => {
  let cart, wishlist, other;

  it('Alt+Shift+A on a page, a card’s menu and Alt+A in the framed switcher put tabs in the workspace in use', async () => {
    await extension.setWorkspaces({ list: [{ ...SHOP, tabs: [] }, { ...DOCS, tabs: [{ url: url('Guide'), title: 'Guide' }] }], current: 'shop', last: null });
    cart = await open('Cart');
    const said = (await extension.toasts()).length;
    await pageKey(cart, 'KeyA');
    expect(await extension.toast(translate('pageToastAddedToWorkspace', { name: 'Shop' }), said)).toMatchObject({ tabId: await extension.tabId(cart) });
    expect((await membersOf('shop')).map((member) => member.url)).toEqual([url('Cart')]);
    expect(Object.values(await extension.bindings())).toContainEqual({ shop: (await membersOf('shop'))[0].id });

    wishlist = await open('Wishlist');
    other = await open('Other');
    const frame = await extension.openOver(other);
    expect(await cardTitles(frame)).toEqual(expect.arrayContaining(['Cart', 'Wishlist', 'Other']));
    await cardMenu(frame, 'Wishlist');
    await choose(frame, EN.workspaceAddTo, 'Shop');
    expect(await waitFor(async () => (await membersOf('shop')).length === 2)).toBe(true);
    await cardMenu(frame, 'Other');
    await other.keyboard.press('Escape'); // (the menu closes; its card stays selected)
    await chord(other, 'Alt', 'KeyA');
    expect(await waitFor(() => frame.evaluate(() => !!document.querySelector('[data-testid="menu"]')))).toBe(true);
    await other.keyboard.press('Digit1');
    expect(await waitFor(async () => (await membersOf('shop')).length === 3)).toBe(true);
    expect((await membersOf('shop')).map((member) => member.url)).toEqual(['Cart', 'Wishlist', 'Other'].map(url));
    const bindings = await extension.bindings();
    for (const page of [wishlist, other]) expect(bindings[await extension.tabId(page)]).toMatchObject({ shop: expect.any(String) });
    expect(await extension.closeOver(other)).toBe(true);
  });

  it('closed, it is still one of its tabs: a closed card in its view, which opens it again', async () => {
    const cartTab = await extension.tabId(cart);
    await cart.close();
    expect(await waitFor(async () => !(cartTab in await extension.bindings()))).toBe(true);
    const frame = await extension.openOver(other, () => document.querySelectorAll('[data-testid="card-member"]').length > 0);
    expect(await cardTitles(frame, 'card-member')).toEqual(['Cart']);
    expect(await cardTitles(frame)).toEqual(expect.arrayContaining(['Wishlist', 'Other']));
    expect(await frame.evaluate(() => document.querySelector('[data-testid="card-member"]').textContent)).toContain(EN.closedLabel);
    const reopened = await clickFor(() => cardNamed(frame, 'Cart', 'card-member'), async () => { const tab = await tabAt('Cart'); return tab && tab.active && tab; });
    expect(reopened).toBeTruthy();
    expect(await switcherClosed(other)).toBe(true);
    const member = (await membersOf('shop')).find((kept) => kept.url === url('Cart'));
    expect(await waitFor(async () => ((await extension.bindings())[reopened.id] || {}).shop === member.id)).toBe(true);
    cart = await waitFor(() => pageOf('Cart')); // (puppeteer may attach the reopened tab a moment later)
  });

  it('Settings moves its tabs (the framed switcher writes them itself): Cart one place down', async () => {
    const frame = await extension.openOver(other);
    await runAction(frame, other, 'settings', 'settings');
    expect(await clickFor(() => frame.$('[data-testid="settings-tab-workspaces"]'), () => frame.$('[data-testid="settings-workspace"][data-workspace="shop"]'))).toBeTruthy();
    const editor = '[data-testid="settings-workspace"][data-workspace="shop"]';
    expect(await clickFor(() => frame.$(`${editor} [data-testid="workspace-summary"]`), () => frame.$(`${editor} [data-testid="workspace-members"]`))).toBeTruthy();
    const cartMember = (await membersOf('shop'))[0];
    const titles = () => frame.evaluate((editor) => [...document.querySelectorAll(`${editor} [data-testid="workspace-member-title"]`)].map((title) => title.textContent), editor);
    expect(await titles()).toEqual(['Cart', 'Wishlist', 'Other']);
    expect(await clickFor(() => frame.$(`${editor} [data-member="${cartMember.id}"] [data-testid="workspace-member-down"]`),
      async () => (await membersOf('shop'))[1].id === cartMember.id)).toBe(true);
    expect((await membersOf('shop')).map((member) => member.url)).toEqual(['Wishlist', 'Cart', 'Other'].map(url));
    expect(await waitFor(async () => (await titles()).join() === 'Wishlist,Cart,Other')).toBe(true);
    // (and back, so the rest goes as before)
    expect(await clickFor(() => frame.$(`${editor} [data-member="${cartMember.id}"] [data-testid="workspace-member-up"]`),
      async () => (await membersOf('shop'))[0].id === cartMember.id)).toBe(true);
    expect(await extension.closeOver(other)).toBe(true);
  });

  it('all its tabs closed, switching to it opens them all: the one used last shown, the others born asleep with their titles, pinned ones pinned', async () => {
    for (const page of [cart, wishlist, other]) await page.close();
    expect(await waitFor(async () => (await extension.workspaces()).current === null)).toBe(true);
    expect((await extension.workspaces()).last).toBe('shop');
    // Other is pinned now (as it was when it closed), and Wishlist was used last.
    await extension.withModules(() => window.extensionModules.workspaces.updateWorkspaces(({ list }) => ({ list: list.map((workspace) => (workspace.id !== 'shop' ? workspace
      : { ...workspace, tabs: workspace.tabs.map((member) => ({ ...member, pinned: member.url.endsWith('/Other'), used: member.url.endsWith('/Wishlist') ? Date.now() : 1 })) })) })));
    const home = await open('Home');
    const said = (await extension.toasts()).length;
    await pageKey(home, 'Digit1');
    const shown = await waitFor(async () => { const tab = await tabAt('Wishlist'); return tab && tab.active && tab; });
    expect(shown).toMatchObject({ discarded: false, pinned: false });
    // Cart: made asleep, with its title (it never loads until it is shown); Other, pinned (Firefox makes no pinned tab
    // asleep): put to sleep once its address is there.
    const born = await waitFor(() => tabAt('Cart'));
    expect(born).toMatchObject({ title: 'Cart', discarded: true, active: false, pinned: false });
    const pinned = await waitFor(async () => { const tab = await tabAt('Other'); return tab && tab.discarded && tab; }, { timeout: 10000 });
    expect(pinned).toMatchObject({ title: 'Other', active: false, pinned: true });
    expect((await tabAt('Cart')).discarded).toBe(true); // (still)
    const strip = (await extension.tabs()).filter((tab) => tab.windowId === shown.windowId).map((tab) => tab.title);
    expect(strip).toEqual(['Other', 'Base', 'Home', 'Cart', 'Wishlist']); // (pinned first; the others after the window's tabs, in its order)
    expect(await extension.toast(translate('pageToastWorkspaceOpened', { name: 'Shop', count: 3 }), said)).toMatchObject({ tabId: shown.id });
    expect((await extension.workspaces()).current).toBe('shop');
    const members = await membersOf('shop');
    const bindings = await extension.bindings();
    for (const name of ['Cart', 'Wishlist', 'Other']) expect(bindings[(await tabAt(name)).id]).toEqual({ shop: members.find((member) => member.url === url(name)).id });
    await home.close();
  });

  it('a closed workspace’s button in the framed switcher opens all its tabs, and the switcher closes on the one shown', async () => {
    const wishlistPage = await ready(await pageOf('Wishlist'));
    const frame = await extension.openOver(wishlistPage);
    const chip = () => frame.$('[data-testid="workspace-chip"][data-workspace="docs"]');
    expect(await (await chip()).evaluate((element) => element.classList.contains('dormant'))).toBe(true); // (closed: dimmed)
    expect(await clickFor(chip, async () => { const tab = await tabAt('Guide'); return tab && tab.active; })).toBe(true);
    expect(await switcherClosed(wishlistPage)).toBe(true);
    expect((await extension.workspaces())).toMatchObject({ current: 'docs', last: 'shop' });
  });

  it('its button’s menu: Close it (its tab stays in it; Undo opens it again), then Open in a new window: a window of its own', async () => {
    const wishlistPage = await ready(await pageOf('Wishlist'));
    let frame = await extension.openOver(wishlistPage);
    const chip = () => frame.$('[data-testid="workspace-chip"][data-workspace="docs"]');
    const menuOpen = () => frame.evaluate(() => !!document.querySelector('[data-testid="menu"]'));
    expect(await clickFor(chip, menuOpen, { button: 'right' })).toBe(true);
    await chooseItem(frame, EN.workspaceClose);
    expect(await waitFor(async () => !(await tabAt('Guide')))).toBe(true);
    expect((await membersOf('docs')).map((member) => member.url)).toEqual([url('Guide')]);
    expect(await waitFor(async () => (await switcherToast(frame)).includes(translate('workspaceClosed', { name: 'Docs', count: 1 })))).toBe(true);
    await chord(wishlistPage, 'Control', 'KeyZ');
    const back = await waitFor(() => tabAt('Guide'));
    expect(back).toMatchObject({ active: false }); // (behind: the switcher stays over Wishlist)
    expect(await waitFor(async () => ((await extension.bindings())[back.id] || {}).docs === (await membersOf('docs'))[0].id)).toBe(true);
    expect(await extension.closeOver(wishlistPage)).toBe(true);

    await extension.workspaceAction({ action: 'close', id: 'docs' });
    expect(await waitFor(async () => !(await tabAt('Guide')))).toBe(true);
    const windowOfWishlist = (await tabAt('Wishlist')).windowId;
    frame = await extension.openOver(wishlistPage);
    expect(await clickFor(chip, menuOpen, { button: 'right' })).toBe(true);
    await chooseItem(frame, EN.workspaceOpenWindow);
    const guide = await waitFor(() => tabAt('Guide'));
    expect(guide).toBeTruthy();
    expect(guide.windowId).not.toBe(windowOfWishlist);
    expect(await extension.run(() => chrome.storage.session.get('workspaceWindows').then((stored) => stored.workspaceWindows || {}))).toMatchObject({ [guide.windowId]: 'docs' });
    expect((await extension.workspaces()).current).toBe('docs');
  });

  it('a tab opened from one of its tabs joins it (Firefox’s openerTabId); closing it then keeps both, and its window a New Tab page', async () => {
    const guide = await tabAt('Guide');
    const guidePage = await ready(await pageOf('Guide'));
    await guidePage.goto(`${servers.main}/links`);
    expect(await waitFor(async () => (await membersOf('docs'))[0].url === `${servers.main}/links`, { timeout: 6000 })).toBe(true); // (its address follows the tab's)
    await guidePage.click('#out');
    const joined = await waitFor(() => tabAt('Joined'));
    expect(joined).toMatchObject({ windowId: guide.windowId });
    expect(await waitFor(async () => ((await extension.bindings())[joined.id] || {}).docs === '')).toBe(true); // ('' = joined: it leaves when it closes)
    expect((await membersOf('docs')).map((member) => member.url)).toEqual([`${servers.main}/links`]);
    const closed = await extension.workspaceAction({ action: 'close', id: 'docs' });
    expect(closed).toMatchObject({ ok: true });
    expect(closed.closed).toHaveLength(2);
    expect((await membersOf('docs')).map((member) => member.url)).toEqual([`${servers.main}/links`, url('Joined')]);
    const left = await waitFor(async () => { const tabs = (await extension.tabs()).filter((tab) => tab.windowId === guide.windowId); return tabs.length === 1 && tabs[0].url === 'about:newtab' && tabs; });
    expect(left).toBeTruthy();
    await extension.run((windowId) => chrome.windows.remove(windowId), guide.windowId);
  });
});
