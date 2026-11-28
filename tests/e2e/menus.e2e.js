// The browser's own right-click menus in real Chrome: every item the background makes is one Chrome takes (the unit tests'
// fake can't say whether Chrome accepts each property: a context, a pattern, a type, a state), a new workspace's items are
// made with them, and Settings takes those of pages and links away. Chrome has no call that lists them: an item is there
// when updating it works.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { launch, sleep } from './helpers/harness.js';

let browser, extension;
beforeAll(async () => { ({ browser, extension } = await launch()); await sleep(500); }, 120_000);
afterAll(async () => { await browser?.close(); });

// Of these ids, the items Chrome has (updating one it hasn't fails).
const present = (ids) => extension.run((list) => Promise.all(list.map((id) => chrome.contextMenus.update(id, {}).then(() => id, () => null))).then((found) => found.filter(Boolean)), ids);
async function waitForAll(ids) {
  for (let wait = 0; wait < 50 && (await present(ids)).length < ids.length; wait++) await sleep(100);
  return present(ids);
}

const PAGE = ['add', 'add-new', 'page-separator', 'star', 'snooze', 'snooze:hour', 'snooze:evening', 'snooze:tomorrow', 'snooze:tomorrow-evening', 'snooze:week', 'archive', 'copy-separator', 'copy', 'site'];
const BUTTON = ['save-window', 'duplicates', 'settings', 'whats-new'];

describe('the right-click menus, in Chrome', () => {
  it('as the worker starts: every item of a page and of the toolbar button, each one Chrome takes', async () => {
    expect(await waitForAll([...PAGE, ...BUTTON])).toEqual([...PAGE, ...BUTTON]);
    expect(await present(['switch', 'link-add', 'workspaces'])).toEqual([]); // (no workspace yet)
  });

  it('a workspace added: its items in every menu (a checkmark item, radio items, the links’), made again', async () => {
    await extension.run(() => chrome.storage.local.set({ workspaces: { list: [{ id: 'shop', name: 'Shop & more', icon: '🛒', color: 'green', key: 1, tabs: [] }], current: 'shop', last: null } }));
    const ids = ['add:shop', 'add-separator', 'switch', 'switch:all', 'switch:shop', 'link-add', 'link-add:shop', 'link-open', 'link-open:shop', 'workspaces', 'workspaces:all', 'workspaces:shop'];
    expect(await waitForAll(ids)).toEqual(ids);
    expect(await present(PAGE)).toEqual(PAGE);
  });

  it('the worker stopped (as Chrome does after half a minute without events) and started again: every item still there, none made again', async () => {
    const ids = [...PAGE, ...BUTTON, 'add:shop', 'switch:shop', 'link-add:shop', 'workspaces:shop'];
    // An item of the test's own: made again, they would all be removed first, and it with them.
    await extension.run(() => new Promise((resolve) => chrome.contextMenus.create({ id: 'e2e-mark', title: 'mark', contexts: ['page'] }, resolve)));
    const stopped = extension.serviceWorkerTarget;
    await (await extension.worker()).close(); // (puppeteer stops it, and lets go of it: one it is attached to can't stop)
    for (let wait = 0; wait < 50 && browser.targets().some((target) => extension.isWorker(target)); wait++) await sleep(100);
    expect(browser.targets().filter((target) => extension.isWorker(target))).toEqual([]);
    await (await browser.newPage()).goto('about:blank'); // (a new tab: an event that starts the worker again)
    await browser.waitForTarget((target) => extension.isWorker(target) && target !== stopped);
    await sleep(1500); // (what it does as it starts, and on the new tab)
    expect(await present([...ids, 'e2e-mark'])).toEqual([...ids, 'e2e-mark']);
  });

  it('Settings -> Behaviour turned off: none on pages or links, the toolbar button’s stay; on again, all back', async () => {
    const gone = async (ids) => { for (let wait = 0; wait < 50 && (await present(ids)).length; wait++) await sleep(100); return present(ids); };
    await extension.run(() => chrome.storage.local.set({ prefs: { browserMenus: false } }));
    expect(await gone([...PAGE, 'link-add:shop', 'switch:shop'])).toEqual([]);
    expect(await present([...BUTTON, 'workspaces:shop'])).toEqual([...BUTTON, 'workspaces:shop']);
    await extension.run(() => chrome.storage.local.set({ prefs: {} }));
    expect(await waitForAll([...PAGE, 'link-add:shop'])).toEqual([...PAGE, 'link-add:shop']);
  });
});
