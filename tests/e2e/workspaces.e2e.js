// Workspaces in real Chrome, the way a user goes through them. A tab put in one (Alt+Shift+A on its page, a card's menu or
// Alt+A in the switcher) stays in it once closed: its workspace's view shows it as a closed card, which opens it again. A
// workspace none of whose tabs is open is not in use, and switching to it (Alt+Shift+digit on a page, its button) opens all
// its tabs: the one used last shown, the others asleep yet at their addresses and with their titles, pinned ones pinned.
// One with a tab open opens nothing more. Tabs opened from its tabs join it, a tab of it that goes elsewhere takes its place
// along, closing it keeps them all (and never empties a window), it can have a window of its own (closing that window keeps
// the tabs that joined it, as its own), and after a restart its open tabs are its tabs again by their addresses, and those
// that had joined it join it again.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch } from './helpers/harness.js';
import { Scenario, waitFor, chord, cardTitles, cardNamed, cardMenu, choose, clickFor, switcherToast } from './helpers/scenario.js';
import EN from '../../dictionaries/en.json';

let server, browser, extension, scenario, base;
beforeAll(async () => {
  server = await startServers();
  // A page with a link that opens in a new tab (its opener: the page).
  server.serve('/links', Buffer.from('<!doctype html><meta charset="utf-8"><title>Links</title><a id="out" href="/p/Joined" target="_blank">Joined</a>'), 'text/html; charset=utf-8');
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
  await scenario.watchToasts();
  [base] = await browser.pages(); // (the window's first tab: it stays, so the window does)
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });

const SHOP = { id: 'shop', name: 'Shop', color: 'green', key: 1 };
const DOCS = { id: 'docs', name: 'Docs', color: 'blue', key: 2 };
const bindings = () => extension.run(() => chrome.storage.session.get('workspaceTabs').then((stored) => stored.workspaceTabs || {}));
const membersOf = async (id) => (await scenario.workspaces()).list.find((workspace) => workspace.id === id).tabs;
const tabAt = async (name) => (await scenario.tabs()).find((tab) => tab.url === scenario.url(name));
const named = (tabs) => tabs.map((tab) => tab.url.split('/').pop()); // (a test page's name, 'links', 'about:blank')
// Alt+Shift with a key on a page (hotkey.js).
const pageKey = (page, code) => scenario.pageKey(page, 'Shift', code);
// The tabs that joined a workspace, as kept by their addresses (for a restart).
const joinedKept = () => extension.run(() => chrome.storage.local.get('workspaceJoined').then((stored) => stored.workspaceJoined || []));
const nameOf = (template, values) => Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, value), template);

describe('a tab put in a workspace stays in it', () => {
  let cart, wishlist, other;

  it('Alt+Shift+A on a page, a card’s menu and Alt+A in the switcher put tabs in the workspace in use', async () => {
    await scenario.setWorkspaces({ list: [{ ...SHOP, tabs: [] }, { ...DOCS, tabs: [{ url: scenario.url('Guide'), title: 'Guide' }] }], current: 'shop', last: null });
    cart = await scenario.open('Cart');
    const said = (await scenario.toasts()).length;
    await pageKey(cart, 'KeyA');
    expect(await scenario.toast(nameOf(EN.pageToastAddedToWorkspace, { name: 'Shop' }), said)).toMatchObject({ tabId: await extension.tabId(cart) });
    expect((await membersOf('shop')).map((member) => member.url)).toEqual([scenario.url('Cart')]);
    expect(Object.values(await bindings())).toContainEqual({ shop: (await membersOf('shop'))[0].id });

    // Two more tabs (they join Shop until they close: it is in use and open); one put in it from its card's menu, the
    // other with Alt+A, its digit choosing Shop.
    wishlist = await scenario.open('Wishlist');
    other = await scenario.open('Other');
    const frame = await scenario.openSwitcher(other);
    expect(await cardTitles(frame)).toEqual(expect.arrayContaining(['Cart', 'Wishlist', 'Other']));
    await cardMenu(frame, 'Wishlist');
    await choose(frame, EN.workspaceAddTo, 'Shop');
    expect(await waitFor(async () => (await membersOf('shop')).length === 2)).toBe(true);
    expect(await waitFor(async () => (await switcherToast(frame)).includes('Shop'))).toBe(true);
    await cardMenu(frame, 'Other');
    await other.keyboard.press('Escape'); // (the menu closes; its card stays selected)
    await chord(other, 'Alt', 'KeyA');
    await waitFor(() => frame.evaluate(() => !!document.querySelector('[data-testid="menu"]')));
    await other.keyboard.press('Digit1');
    expect(await waitFor(async () => (await membersOf('shop')).length === 3)).toBe(true);
    expect((await membersOf('shop')).map((member) => member.url)).toEqual(['Cart', 'Wishlist', 'Other'].map((name) => scenario.url(name)));
    await other.keyboard.press('Escape');
    expect(await scenario.switcherClosed(other)).toBe(true);
  });

  it('closed, it is still one of its tabs: a closed card in its view, which opens it again', async () => {
    const cartTab = await extension.tabId(cart);
    await cart.close();
    expect(await waitFor(async () => !(cartTab in await bindings()))).toBe(true);
    expect((await membersOf('shop')).map((member) => member.url)).toContain(scenario.url('Cart'));
    const frame = await scenario.openSwitcher(other, { ready: () => document.querySelectorAll('[data-testid="card-member"]').length > 0 });
    expect(await cardTitles(frame, 'card-member')).toEqual(['Cart']);
    expect(await cardTitles(frame)).toEqual(expect.arrayContaining(['Wishlist', 'Other']));
    expect(await frame.evaluate(() => document.querySelector('[data-testid="card-member"]').textContent)).toContain(EN.closedLabel);
    const reopened = await clickFor(() => cardNamed(frame, 'Cart', 'card-member'), async () => { const tab = await tabAt('Cart'); return tab && tab.active && tab; });
    expect(reopened).toBeTruthy();
    expect(await scenario.switcherClosed(other)).toBe(true);
    const cartMember = (await membersOf('shop')).find((member) => member.url === scenario.url('Cart'));
    expect(await waitFor(async () => ((await bindings())[reopened.id] || {}).shop === cartMember.id)).toBe(true);
    cart = await scenario.pageOf('Cart');
  });

  it('all its tabs closed, it is in use no more; switching to it then opens them all: the one used last shown, the others asleep at their addresses, with their titles, pinned ones pinned', async () => {
    for (const page of [cart, wishlist, other]) await page.close();
    expect(await waitFor(async () => (await scenario.workspaces()).current === null)).toBe(true);
    expect((await scenario.workspaces()).last).toBe('shop');
    // Other is pinned now (as it was when it closed), and Wishlist was used last.
    await scenario.control(() => window.extensionModules.workspaces.updateWorkspaces(({ list }) => ({ list: list.map((workspace) => (workspace.id !== 'shop' ? workspace
      : { ...workspace, tabs: workspace.tabs.map((member) => ({ ...member, pinned: member.url.endsWith('/Other'), used: member.url.endsWith('/Wishlist') ? Date.now() : 1 })) })) })));
    const home = await scenario.open('Home');
    const said = (await scenario.toasts()).length;
    await pageKey(home, 'Digit1');
    const shown = await waitFor(async () => { const tab = await tabAt('Wishlist'); return tab && tab.active && tab; });
    expect(shown).toMatchObject({ discarded: false, pinned: false });
    // The others asleep once Chrome has their addresses and their pages' titles (the tab strip shows them).
    const asleep = await waitFor(async () => { const tabs = [await tabAt('Cart'), await tabAt('Other')]; return tabs.every((tab) => tab && tab.discarded) && tabs; }, { timeout: 10000 });
    expect(asleep).toBeTruthy();
    expect(asleep.map((tab) => [tab.title, tab.active])).toEqual([['Cart', false], ['Other', false]]);
    expect(asleep[1].pinned).toBe(true);
    const strip = await scenario.tabs();
    expect(named(strip.filter((tab) => tab.windowId === shown.windowId))).toEqual(['Other', 'about:blank', 'Home', 'Cart', 'Wishlist']); // (pinned first; the others after the window's tabs, in its order)
    expect(await scenario.toast(nameOf(EN.pageToastWorkspaceOpened, { name: 'Shop' }).replace(/:.*$/, ': 3'), said)).toMatchObject({ tabId: shown.id });
    expect((await scenario.workspaces()).current).toBe('shop');
    const members = await membersOf('shop');
    expect(await waitFor(async () => { const kept = await bindings(); return strip.filter((tab) => tab.url.includes('/p/') && !tab.url.endsWith('/Home')).every((tab) => kept[tab.id] && members.some((member) => member.id === kept[tab.id].shop)); })).toBe(true);
    await home.close();
  });

  it('one of its tabs open, switching to it opens nothing more: that tab shows, and the others are closed cards in its view', async () => {
    for (const name of ['Cart', 'Other']) await (await scenario.pageOf(name)).close();
    // In Docs now (its tab opens), then back to Shop with Alt+Shift+1 there.
    const wishlistPage = await scenario.ready(await scenario.pageOf('Wishlist'));
    await pageKey(wishlistPage, 'Digit2');
    const guide = await waitFor(async () => { const tab = await tabAt('Guide'); return tab && tab.active && tab; });
    expect(guide).toBeTruthy();
    expect(await waitFor(async () => (await scenario.workspaces()).current === 'docs')).toBe(true);
    const before = (await scenario.tabs()).length;
    const said = (await scenario.toasts()).length;
    await pageKey(await scenario.ready(await scenario.pageOf('Guide')), 'Digit1');
    expect(await waitFor(async () => (await tabAt('Wishlist')).active)).toBe(true);
    expect(await scenario.toast(nameOf(EN.pageToastWorkspace, { name: 'Shop' }), said)).toBeTruthy();
    expect((await scenario.tabs()).length).toBe(before);
    const frame = await scenario.openSwitcher(wishlistPage, { ready: () => document.querySelectorAll('[data-testid="card-member"]').length === 2 });
    expect(await cardTitles(frame)).toContain('Wishlist');
    expect(await cardTitles(frame, 'card-member')).toEqual(['Cart', 'Other']);
    await wishlistPage.keyboard.press('Escape');
    await scenario.switcherClosed(wishlistPage);
  });

  it('a closed workspace’s button in the switcher opens all its tabs, and the switcher closes on the one shown', async () => {
    const guideTab = (await tabAt('Guide')).id;
    await (await scenario.pageOf('Guide')).close();
    expect(await waitFor(async () => !(guideTab in await bindings()))).toBe(true);
    const wishlistPage = await scenario.pageOf('Wishlist');
    const frame = await scenario.openSwitcher(wishlistPage);
    const chip = () => frame.$('[data-testid="workspace-chip"][data-workspace="docs"]');
    expect(await (await chip()).evaluate((element) => element.classList.contains('dormant'))).toBe(true); // (closed: dimmed)
    expect(await clickFor(chip, async () => { const tab = await tabAt('Guide'); return tab && tab.active; })).toBe(true);
    expect(await scenario.switcherClosed(wishlistPage)).toBe(true);
    expect((await scenario.workspaces()).current).toBe('docs');
  });
});

describe('a workspace’s tabs as they are used', () => {
  it('a tab opened from one of its tabs joins it (until it closes); one of its tabs that goes to another page takes its place along', async () => {
    const guide = await scenario.pageOf('Guide');
    await guide.goto(`${server.main}/links`);
    const docsMember = (await membersOf('docs'))[0];
    // (the address changed: Settings -> its tabs follow theirs, a moment later)
    expect(await waitFor(async () => (await membersOf('docs'))[0].url === `${server.main}/links`, { timeout: 6000 })).toBe(true);
    expect((await membersOf('docs'))[0].id).toBe(docsMember.id);
    await guide.click('#out');
    const joined = await waitFor(() => tabAt('Joined'));
    expect(joined).toBeTruthy();
    expect(await waitFor(async () => ((await bindings())[joined.id] || {}).docs === '')).toBe(true); // ('' = joined: it leaves when it closes)
    expect((await membersOf('docs')).map((member) => member.url)).not.toContain(scenario.url('Joined'));
  });

  it('closing it: its tabs close and stay in it (one that joined it too); a window left without a tab keeps a New Tab page', async () => {
    // Docs in a window of its own: its tabs close there, and only they were there.
    const answer = await scenario.workspaceAction({ action: 'close', id: 'docs' });
    expect(answer).toMatchObject({ ok: true });
    expect((await membersOf('docs')).map((member) => member.url)).toEqual([`${server.main}/links`, scenario.url('Joined')]);
    const opened = await scenario.workspaceAction({ action: 'switch', id: 'docs', where: 'new' });
    expect(opened).toMatchObject({ ok: true, state: 'opened', opened: 2 });
    const windowId = (await scenario.tabs()).find((tab) => tab.id === opened.tabId).windowId;
    const windowsBefore = await extension.run(() => chrome.windows.getAll({ windowTypes: ['normal'] }).then((windows) => windows.length));
    expect(await waitFor(async () => (await scenario.tabs()).filter((tab) => tab.windowId === windowId).length === 2)).toBe(true);
    const closed = await scenario.workspaceAction({ action: 'close', id: 'docs' });
    expect(closed.closed).toHaveLength(2);
    const left = await waitFor(async () => { const tabs = (await scenario.tabs()).filter((tab) => tab.windowId === windowId); return tabs.length === 1 && tabs; });
    expect(left).toBeTruthy();
    expect(left[0].url || left[0].pendingUrl).toMatch(/^chrome:\/\/new/);
    expect(await extension.run(() => chrome.windows.getAll({ windowTypes: ['normal'] }).then((windows) => windows.length))).toBe(windowsBefore);
    expect(browser.connected).toBe(true);
    expect((await scenario.workspaces()).current).not.toBe('docs'); // (closed: in use no more)
    await extension.run((windowId) => chrome.windows.remove(windowId), windowId);
  });

  it('Settings, in a new window: a closed workspace opens in a window of its own, and there again the next time', async () => {
    await extension.run(() => chrome.storage.local.get('prefs').then(({ prefs }) => chrome.storage.local.set({ prefs: { ...prefs, workspaceWindow: 'new' } })));
    const home = await scenario.open('Home');
    const windowOfHome = (await tabAt('Home')).windowId;
    const docsTabs = async () => { const tabs = await scenario.tabs(); return [tabs.find((tab) => tab.url === `${server.main}/links`), tabs.find((tab) => tab.url === scenario.url('Joined'))]; };
    await pageKey(home, 'Digit2');
    const opened = await waitFor(async () => { const tabs = await docsTabs(); return tabs.every(Boolean) && tabs; });
    expect(opened).toBeTruthy();
    const windowId = opened[0].windowId;
    expect(opened[1].windowId).toBe(windowId);
    expect(windowId).not.toBe(windowOfHome);
    expect(named((await scenario.tabs()).filter((tab) => tab.windowId === windowId))).toEqual(['links', 'Joined']);
    expect(await extension.run(() => chrome.storage.session.get('workspaceWindows').then((stored) => stored.workspaceWindows || {}))).toMatchObject({ [windowId]: 'docs' });
    // Its tabs closed (the window stays: another tab is in it), they open there again.
    await extension.run((windowId) => chrome.tabs.create({ windowId, url: 'about:blank', active: false }), windowId);
    await scenario.workspaceAction({ action: 'close', id: 'docs' });
    expect(await waitFor(async () => !(await docsTabs()).some(Boolean))).toBe(true);
    await pageKey(await scenario.ready(home), 'Digit2');
    expect(await waitFor(async () => { const tabs = await docsTabs(); return tabs.every((tab) => tab && tab.windowId === windowId); })).toBe(true);
    await extension.run(() => chrome.storage.local.get('prefs').then(({ prefs }) => chrome.storage.local.set({ prefs: { ...prefs, workspaceWindow: 'current' } })));
  });

  it('a slow site’s tabs opened asleep show their pages’ titles in the tab strip, not their addresses', async () => {
    // (Chrome keeps the title a tab had as it went to sleep: put to sleep as soon as its address came, before its page
    // said its title, it showed its address for good)
    const slow = (name) => `${server.main}/slow/${name}`;
    const names = ['Alpha', 'Bravo', 'Charlie'];
    await scenario.control((members) => window.extensionModules.workspaces.updateWorkspaces(({ list }) => ({ list: [...list, { id: 'reading', name: 'Reading', color: 'red', key: 3, tabs: members }] })),
      names.map((name) => ({ url: slow(name), title: name })));
    const start = await scenario.open('Start');
    await pageKey(start, 'Digit3');
    const opened = await waitFor(async () => {
      const tabs = await scenario.tabs();
      const found = names.map((name) => tabs.find((tab) => tab.url === slow(name)));
      return found.every(Boolean) && found.filter((tab) => tab.discarded).length === 2 && found;
    }, { timeout: 10000 });
    expect(opened).toBeTruthy();
    expect(opened.map((tab) => [tab.active, tab.discarded])).toEqual([[true, false], [false, true], [false, true]]); // (its first tab shown)
    expect(opened.map((tab) => tab.title)).toEqual(names);
    await start.close();
  });

  it('a window closed with a tab that joined its workspace: that tab is one of its own then, as closing the workspace makes it (the browser still open)', async () => {
    await scenario.control((url) => window.extensionModules.workspaces.updateWorkspaces(({ list }) => ({ list: [...list, { id: 'notes', name: 'Notes', color: 'purple', key: 4, tabs: [{ url, title: 'Notes' }] }] })), scenario.url('Notes'));
    const opened = await scenario.workspaceAction({ action: 'switch', id: 'notes', where: 'new' });
    expect(opened).toMatchObject({ ok: true, state: 'opened' });
    const windowId = (await scenario.tabs()).find((tab) => tab.id === opened.tabId).windowId;
    const link = await extension.run((windowId, openerTabId, url) => chrome.tabs.create({ windowId, url, openerTabId }), windowId, opened.tabId, scenario.url('Kept'));
    expect(await waitFor(async () => ((await bindings())[link.id] || {}).notes === '')).toBe(true); // (joined: until it closes)
    expect(await waitFor(async () => (await joinedKept()).some((entry) => entry.tab === link.id && entry.workspace === 'notes'), { timeout: 6000 })).toBe(true);
    expect(await waitFor(async () => (await tabAt('Kept')).status === 'complete')).toBe(true);
    await extension.run((windowId) => chrome.windows.remove(windowId), windowId);
    const members = await waitFor(async () => { const tabs = await membersOf('notes'); return tabs.length === 2 && tabs; }, { timeout: 20000 });
    expect(members && members.map((member) => [member.url, member.title])).toEqual([[scenario.url('Notes'), 'Notes'], [scenario.url('Kept'), 'Kept']]);
    expect((await scenario.workspaces()).current).not.toBe('notes'); // (its tabs closed: in use no more)
  }, 40_000);

  it('a restart: the open tabs at its tabs’ addresses are its tabs again, and those that had joined it join it again', async () => {
    const links = (await scenario.tabs()).find((tab) => tab.url === `${server.main}/links`);
    const joined = await extension.run((windowId, openerTabId, url) => chrome.tabs.create({ windowId, url, openerTabId, active: false }), links.windowId, links.id, scenario.url('Later'));
    expect(await waitFor(async () => ((await bindings())[joined.id] || {}).docs === '')).toBe(true);
    // (kept by its address a moment after it joined)
    expect(await waitFor(async () => (await joinedKept()).some((entry) => entry.tab === joined.id && entry.workspace === 'docs'), { timeout: 6000 })).toBe(true);
    const before = await bindings();
    const ownTabs = Object.entries(before).filter(([, entry]) => entry.docs).map(([tabId, entry]) => [Number(tabId), entry.docs]);
    expect(ownTabs.length).toBeGreaterThan(0);
    // What the browser kept of them is gone after a restart (the tabs have new ids then); the extension starts again.
    await extension.run(() => chrome.storage.session.clear());
    await extension.reload();
    await scenario.watchToasts();
    const after = await waitFor(async () => { const kept = await bindings(); return ownTabs.every(([tabId, memberId]) => (kept[tabId] || {}).docs === memberId) && kept; }, { timeout: 10000 });
    expect(after).toBeTruthy();
    expect(after[joined.id]).toEqual({ docs: '' });
  });
});
