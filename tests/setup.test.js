// The fake chrome.* API itself (tests/setup/chrome.js): the parts other tests rely on.
import { describe, it, expect } from 'vitest';

describe('fake chrome.tabs.query', () => {
  it('matches exact URLs and match patterns', async () => {
    chrome._addTab({ url: 'https://a.com/x' });
    chrome._addTab({ url: 'http://b.org/' });
    chrome._addTab({ url: 'chrome://newtab/' });
    chrome._addTab({ url: 'https://sub.c.net/p' });
    const urls = async (url) => (await chrome.tabs.query({ url })).map((tab) => tab.url);
    expect(await urls('https://a.com/x')).toEqual(['https://a.com/x']);
    expect(await urls('http://*/*')).toEqual(['http://b.org/']);
    expect(await urls(['http://*/*', 'https://*/*'])).toEqual(['https://a.com/x', 'http://b.org/', 'https://sub.c.net/p']);
    expect(await urls('*://*.c.net/*')).toEqual(['https://sub.c.net/p']);
    expect(await urls('<all_urls>')).not.toContain('chrome://newtab/');
  });
  it('is reset before every test', async () => {
    expect(await chrome.tabs.query({})).toEqual([]);
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
});

describe('fake chrome.storage', () => {
  it('round-trips values as copies and reports changes', async () => {
    const seen = [];
    chrome.storage.onChanged.addListener((changes, area) => seen.push([Object.keys(changes), area]));
    const value = { a: [1] };
    await chrome.storage.local.set({ k: value });
    value.a.push(2);
    expect(await chrome.storage.local.get('k')).toEqual({ k: { a: [1] } });
    expect(await chrome.storage.local.get({ missing: 5 })).toEqual({ missing: 5 });
    await chrome.storage.local.remove('k');
    expect(seen).toEqual([[['k'], 'local'], [['k'], 'local']]);
  });
});

describe('fake chrome.contextMenus', () => {
  it('keeps the items made, refuses an id made twice or a parent there isn’t (in the callback), and is emptied by removeAll', async () => {
    const errors = [];
    const made = (properties) => chrome.contextMenus.create(properties, () => errors.push(chrome.runtime.lastError && chrome.runtime.lastError.message));
    made({ id: 'parent', title: 'Parent', contexts: ['page'] });
    made({ id: 'child', parentId: 'parent', title: 'Child', type: 'checkbox' });
    made({ id: 'child', title: 'Again' });
    made({ id: 'orphan', parentId: 'none', title: 'Orphan' });
    expect(errors).toEqual([undefined, undefined, 'Cannot create item with duplicate id child', 'Cannot find menu item with id none']);
    expect(chrome.runtime.lastError).toBe(undefined); // (only inside the callback)
    expect([...chrome._data.menus.keys()]).toEqual(['parent', 'child']);
    await chrome.contextMenus.update('child', { checked: true });
    expect(chrome._data.menus.get('child')).toMatchObject({ title: 'Child', checked: true });
    await expect(chrome.contextMenus.update('orphan', { checked: true })).rejects.toThrow('Cannot find menu item with id orphan');
    await chrome.contextMenus.removeAll();
    expect(chrome._data.menus.size).toBe(0);
  });
});

describe('fake chrome.tabs.move / update', () => {
  const order = () => chrome._data.tabs.filter((tab) => tab.windowId === 1).sort((first, second) => first.index - second.index).map((tab) => tab.title);
  const seed = () => ['A', 'B', 'C', 'D'].map((title) => chrome._addTab({ windowId: 1, title }));
  it('moves a tab to exactly the index asked for, left or right', async () => {
    const [firstTab, , , fourthTab] = seed();
    await chrome.tabs.move(firstTab.id, { index: 2 });
    expect(order()).toEqual(['B', 'C', 'A', 'D']);
    await chrome.tabs.move(fourthTab.id, { index: 0 });
    expect(order()).toEqual(['D', 'B', 'C', 'A']);
    await chrome.tabs.move(fourthTab.id, { index: -1 });
    expect(order()).toEqual(['B', 'C', 'A', 'D']);
  });
  it('moves several tabs one after another from the index asked for, in their order', async () => {
    const [firstTab, secondTab, thirdTab, fourthTab] = seed();
    await chrome.tabs.move([fourthTab.id, thirdTab.id], { index: 0 });
    expect(order()).toEqual(['D', 'C', 'A', 'B']);
    await chrome.tabs.move([firstTab.id, secondTab.id], { index: -1 });
    expect(order()).toEqual(['D', 'C', 'A', 'B']);
    await chrome.tabs.move([firstTab.id, secondTab.id], { index: 1 });
    expect(order()).toEqual(['D', 'A', 'B', 'C']);
  });
  it('moves a pinned tab to the end of the pinned ones, an unpinned one just after them', async () => {
    const [, secondTab, thirdTab] = seed();
    await chrome.tabs.update(thirdTab.id, { pinned: true });
    expect(order()).toEqual(['C', 'A', 'B', 'D']);
    await chrome.tabs.update(secondTab.id, { pinned: true });
    expect(order()).toEqual(['C', 'B', 'A', 'D']);
    await chrome.tabs.update(thirdTab.id, { pinned: false });
    expect(order()).toEqual(['B', 'C', 'A', 'D']);
  });
});
