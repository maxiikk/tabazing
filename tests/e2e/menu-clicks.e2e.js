// Chrome's own right-click menus in real Chrome, clicked: what each item does to the tab it was on (menus.e2e.js checks that
// Chrome takes every item). Chrome has no way to click its menus from a test: the click is handed to the background's own
// listener through the service worker (chrome.contextMenus.onClicked.dispatch, with what Chrome would pass: the item, the
// checkmark it had and has, the link, the tab), and the page's note, the tabs, the workspaces, the stars, the snoozed tabs
// and the archive are checked as they are.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch } from './helpers/harness.js';
import { Scenario, waitFor, shownSwitcher, closeShown, pointerReady, clickFor, switcherToast } from './helpers/scenario.js';
import { translate, addDictionaries } from '../../utils/translations.js';
import EN from '../../dictionaries/en.json';

addDictionaries({ en: EN });
let server, browser, extension, scenario;
beforeAll(async () => {
  server = await startServers();
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
  await scenario.watchToasts();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });

const SHOP = { id: 'shop', name: 'Shop', color: 'green', key: 1 };
const membersOf = async (id) => ((await scenario.workspaces()).list.find((workspace) => workspace.id === id) || { tabs: [] }).tabs;
const tabAt = async (name) => (await scenario.tabs()).find((tab) => tab.url === scenario.url(name));
const local = (key) => extension.run((key) => chrome.storage.local.get(key).then((stored) => stored[key]), key);
/**
 * A click on the item `id` of the menu shown over `page` (or the tab with that id), `info`: the rest Chrome says (linkUrl,
 * checked, wasChecked…).
 */
async function click(page, id, info = {}) {
  const tabId = Number.isInteger(page) ? page : await extension.tabId(page);
  await extension.run(async (tabId, info) => {
    const tab = await chrome.tabs.get(tabId);
    chrome.contextMenus.onClicked.dispatch({ menuItemId: info.menuItemId, editable: false, frameId: 0, pageUrl: tab.url, ...info }, tab);
  }, tabId, { menuItemId: id, ...info });
}
// What `click()` makes the background say on pages: find(text) resolves to the first note since with that text in it
// ({ tabId, text }), or undefined after a while.
async function noteFrom(click) {
  const said = (await scenario.toasts()).length;
  await click();
  return { find: (text) => scenario.toast(text, said) };
}

describe('a page’s right-click menu', () => {
  it('Add to workspace ▸ a workspace puts the page in it (its checkmark then takes it out); New workspace with this page makes one', async () => {
    await scenario.setWorkspaces({ list: [{ ...SHOP, tabs: [] }], current: null, last: null });
    const page = await scenario.open('Article');
    let said = await noteFrom(() => click(page, 'add:shop', { checked: true, wasChecked: false }));
    expect(await said.find(translate('pageToastAddedToWorkspace', { name: 'Shop' }))).toBeTruthy();
    expect((await membersOf('shop')).map((member) => member.url)).toEqual([scenario.url('Article')]);
    said = await noteFrom(() => click(page, 'add:shop', { checked: false, wasChecked: true }));
    expect(await said.find(translate('pageToastRemovedFromWorkspace', { name: 'Shop' }))).toBeTruthy();
    expect(await membersOf('shop')).toEqual([]);
    await click(page, 'add-new');
    const made = await waitFor(async () => (await scenario.workspaces()).list.find((workspace) => workspace.id !== 'shop'));
    expect(made).toBeTruthy();
    expect(made.tabs.map((member) => member.url)).toEqual([scenario.url('Article')]);
    expect((await scenario.workspaces()).current).toBe(null); // (you stay where you are)
    // The switcher over the page, on its card in Settings -> Workspaces: its name selected, to type another, as its note says.
    const settings = await shownSwitcher(page, (id) => {
      const name = document.querySelector(`[data-testid="settings-workspace"][data-workspace="${id}"] [data-testid="workspace-name-input"]`);
      return !!name && document.activeElement === name && name.selectionEnd === name.value.length && name.selectionStart === 0;
    }, { argument: made.id });
    expect(settings).toBeTruthy();
    expect(await settings.evaluate(() => document.querySelector('[data-testid="toast"]').textContent)).toBe(translate('workspaceMadeFromPage', { name: made.name }));
    await settings.page().keyboard.type('Reading');
    expect(await waitFor(async () => (await scenario.workspaces()).list.find((workspace) => workspace.id === made.id).name === 'Reading')).toBe(true);
    expect(await closeShown(settings)).toBe(true);
    await scenario.setWorkspaces({ list: [{ ...SHOP, tabs: [] }], current: null, last: null });
    await page.close();
  });

  it('Star this page stars it (and again takes the star away)', async () => {
    const page = await scenario.open('Starry');
    let said = await noteFrom(() => click(page, 'star', { checked: true, wasChecked: false }));
    expect(await said.find(EN.pageToastStarred)).toBeTruthy();
    expect(Object.values(await local('stars') || {}).map((star) => star.u || star.url)).toContain(scenario.url('Starry'));
    said = await noteFrom(() => click(page, 'star', { checked: false, wasChecked: true }));
    expect(await said.find(EN.pageToastUnstarred)).toBeTruthy();
    await page.close();
  });

  it('Snooze ▸ in 1 hour closes the tab and keeps it to open again then; Archive this tab closes it into the archive', async () => {
    const holder = await scenario.open('Holder'); // (the window keeps a tab)
    const later = await scenario.open('Later');
    const before = Date.now();
    let said = await noteFrom(() => click(later, 'snooze:hour'));
    expect(await waitFor(async () => !(await tabAt('Later')))).toBe(true);
    const snoozed = (await local('snoozed')) || [];
    const kept = snoozed.find((item) => item.url === scenario.url('Later'));
    expect(kept).toBeTruthy();
    expect(kept.at - before).toBeGreaterThan(55 * 60 * 1000);
    expect(kept.at - before).toBeLessThan(65 * 60 * 1000);
    expect(await said.find(translate('snoozedCount', { count: 1, time: '' }))).toMatchObject({ tabId: await extension.tabId(holder) }); // ("Snoozed 1 tab until 7:05", on the tab shown now)
    const old = await scenario.open('Old');
    said = await noteFrom(() => click(old, 'archive'));
    expect(await waitFor(async () => !(await tabAt('Old')))).toBe(true);
    expect(await said.find(translate('archivedCount', { count: 1 }))).toBeTruthy();
    const archived = await extension.run((url) => chrome.bookmarks.search({ url }), scenario.url('Old'));
    expect(archived).toHaveLength(1);
    await holder.close();
  });

  it('Copy title and link (Markdown) copies them in the page', async () => {
    const page = await scenario.open('Copied');
    const tabId = await extension.tabId(page);
    // What the page's shortcuts' script (in the extension's own world there) writes to the clipboard, kept to be read.
    await extension.run((tabId) => chrome.scripting.executeScript({ target: { tabId }, func: () => {
      window.copiedText = null;
      navigator.clipboard.writeText = (text) => { window.copiedText = text; return Promise.resolve(); };
    } }), tabId);
    const said = await noteFrom(() => click(page, 'copy'));
    expect(await said.find(EN.pageToastCopied)).toBeTruthy();
    const copied = await extension.run((tabId) => chrome.scripting.executeScript({ target: { tabId }, func: () => window.copiedText }).then((results) => results[0].result), tabId);
    expect(copied).toBe(`[Copied](${scenario.url('Copied')})`);
    await page.close();
  });

  it('Show this site’s tabs opens the switcher on the site’s tabs (site:)', async () => {
    const page = await scenario.open('Site');
    await click(page, 'site');
    const frame = await shownSwitcher(page, () => document.documentElement.classList.contains('revealed') && /^site:\S+/.test(document.querySelector('[data-testid="search"]').value));
    expect(frame).toBeTruthy();
    expect(await closeShown(frame)).toBe(true);
    await page.close();
  });

  it('Switch to workspace ▸ a workspace opens its tabs; ▸ All tabs leaves it', async () => {
    await scenario.setWorkspaces({ list: [{ ...SHOP, tabs: [{ url: scenario.url('Cart'), title: 'Cart' }] }], current: null, last: null });
    const page = await scenario.open('Somewhere');
    const said = await noteFrom(() => click(page, 'switch:shop', { checked: true, wasChecked: false }));
    const cart = await waitFor(async () => { const tab = await tabAt('Cart'); return tab && tab.active && tab; });
    expect(cart).toBeTruthy();
    expect((await scenario.workspaces()).current).toBe('shop');
    expect(await said.find(translate('pageToastWorkspaceOpened', { name: 'Shop', count: 1 }))).toMatchObject({ tabId: cart.id });
    const cartPage = await scenario.ready(await scenario.pageOf('Cart'));
    await click(cartPage, 'switch:all', { checked: true, wasChecked: false });
    expect(await waitFor(async () => (await scenario.workspaces()).current === null)).toBe(true);
    await cartPage.close();
    await page.close();
  });
});

describe('a link’s right-click menu', () => {
  it('Add link to workspace ▸ makes the page it leads to one of its tabs; Open link in workspace ▸ opens it there, in use', async () => {
    await scenario.setWorkspaces({ list: [{ ...SHOP, tabs: [] }], current: null, last: null });
    const page = await scenario.open('Links');
    let said = await noteFrom(() => click(page, 'link-add:shop', { linkUrl: scenario.url('Linked'), linkText: 'Linked' }));
    expect(await said.find(translate('pageToastAddedToWorkspace', { name: 'Shop' }))).toBeTruthy();
    expect((await membersOf('shop')).map((member) => member.url)).toEqual([scenario.url('Linked')]);
    expect(await tabAt('Linked')).toBeUndefined(); // (closed until it is opened)
    said = await noteFrom(() => click(page, 'link-open:shop', { linkUrl: scenario.url('Opened'), linkText: 'Opened' }));
    const opened = await waitFor(async () => { const tab = await tabAt('Opened'); return tab && tab.active && tab; });
    expect(opened).toBeTruthy();
    expect(await said.find(translate('pageToastOpenedInWorkspace', { name: 'Shop' }))).toMatchObject({ tabId: opened.id });
    const member = (await membersOf('shop')).find((kept) => kept.url === scenario.url('Opened'));
    expect(member).toBeTruthy();
    expect(await waitFor(async () => {
      const { workspaceTabs } = await extension.run(() => chrome.storage.session.get('workspaceTabs'));
      return ((workspaceTabs || {})[opened.id] || {}).shop === member.id;
    })).toBe(true);
    await (await scenario.pageOf('Opened')).close();
    await page.close();
  });
});

describe('the toolbar button’s right-click menu', () => {
  it('Close duplicate tabs shows the copies first (each says whether it stays or closes); closing them keeps the one used last, and Undo brings them back', async () => {
    const first = await scenario.open('Twice');
    const firstId = await extension.tabId(first);
    const other = await scenario.open('Unique');
    const second = await browser.newPage();
    await second.goto(scenario.url('Twice'));
    await scenario.ready(second);
    const kept = (await scenario.tabs()).find((tab) => tab.url === scenario.url('Twice') && tab.id !== firstId).id; // (the one used last: shown)
    const twice = async () => (await scenario.tabs()).filter((tab) => tab.url === scenario.url('Twice'));
    await click(kept, 'duplicates');
    // The switcher over the page shown, in its duplicates view: only the copies (not Unique), nothing closed yet.
    const frame = await shownSwitcher(second, () => !!document.querySelector('[data-testid="duplicates-close"]') && document.querySelectorAll('[data-testid="card-tab"]').length >= 2);
    expect(frame).toBeTruthy();
    await pointerReady(frame);
    const cards = await frame.evaluate(() => [...document.querySelectorAll('[data-testid="card-tab"]')].map((card) => ({
      key: card.id, title: card.querySelector('[data-testid="card-title"]').textContent,
      stays: !!card.querySelector('[data-testid="card-duplicate-stays"]'), closes: !!card.querySelector('[data-testid="card-duplicate-closes"]'),
    })));
    expect(cards.map((card) => card.title)).not.toContain('Unique');
    expect(cards.filter((card) => card.title === 'Twice')).toEqual([
      { key: 'opt-t' + kept, title: 'Twice', stays: true, closes: false }, // (the one that stays first)
      { key: 'opt-t' + firstId, title: 'Twice', stays: false, closes: true },
    ]);
    expect(await frame.evaluate(() => document.querySelector('[data-testid="actions-count"]').textContent)).toBe(translate('duplicatesSummary', { count: cards.filter((card) => card.closes).length }));
    expect(await twice()).toHaveLength(2);
    // Closing them: the one used last stays; the note offers Undo, which brings the other back.
    const closeButton = () => frame.$('[data-testid="duplicates-close"]');
    expect(await clickFor(closeButton, async () => (await twice()).length === 1)).toBe(true);
    expect((await twice()).map((tab) => tab.id)).toEqual([kept]);
    expect(await waitFor(() => first.isClosed())).toBe(true);
    expect(await waitFor(async () => (await switcherToast(frame)).includes(translate('closedCount', { count: cards.filter((card) => card.closes).length })))).toBe(true);
    expect(await clickFor(() => frame.$('[data-testid="toast-action"]'), async () => (await twice()).length === 2)).toBe(true);
    expect((await twice()).map((tab) => tab.id)).toContain(kept);
    expect(await closeShown(frame)).toBe(true); // (an Esc Chrome gave the page instead: see closeShown)
    await extension.run((ids) => chrome.tabs.remove(ids), (await twice()).filter((tab) => tab.id !== kept).map((tab) => tab.id));
    await other.close();
    await second.close();
  });

  it('Save this window as a workspace: the switcher asks its name, then this window’s pages are its tabs, the one in use', async () => {
    await scenario.setWorkspaces({ list: [], current: null, last: null });
    const page = await scenario.open('Saved');
    const windowId = (await tabAt('Saved')).windowId;
    await click(page, 'save-window');
    const frame = await shownSwitcher(page, () => !!document.querySelector('[data-testid="workspace-form"]') && document.activeElement === document.querySelector('[data-testid="workspace-form-name"]'));
    expect(frame).toBeTruthy();
    await frame.page().keyboard.type('Saved window'); // (over the name it starts with, selected)
    await pointerReady(frame); // (an overlay takes Create once it has been seen long enough, as a person types)
    await frame.page().keyboard.press('Enter');
    const made = await waitFor(async () => (await scenario.workspaces()).list.find((workspace) => workspace.name === 'Saved window'));
    expect(made).toBeTruthy();
    const pages = (await scenario.tabs()).filter((tab) => tab.windowId === windowId && /^https?:/.test(tab.url)).map((tab) => tab.url);
    expect(made.tabs.map((member) => member.url).sort()).toEqual([...new Set(pages)].sort());
    expect(await waitFor(async () => (await scenario.workspaces()).current === made.id)).toBe(true);
    expect(await closeShown(frame)).toBe(true);
    await scenario.setWorkspaces({ list: [], current: null, last: null });
    await page.close();
  });

  it('What’s new and Settings open the switcher showing them', async () => {
    const page = await scenario.open('Toolbar');
    await click(page, 'whats-new');
    const notes = await shownSwitcher(page, () => !document.querySelector('[data-testid="modal"]').hidden && !!document.querySelector('[data-testid="whats-new-body"]'));
    expect(notes).toBeTruthy();
    expect(await closeShown(notes)).toBe(true);
    await scenario.ready(page);
    await click(page, 'settings');
    const settings = await shownSwitcher(page, () => !!document.querySelector('[data-testid="settings-tab-cards"]'));
    expect(settings).toBeTruthy();
    expect(await closeShown(settings)).toBe(true);
    await page.close();
  });
});
