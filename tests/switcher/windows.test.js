// Windows in the switcher: their names (the window list, the cards' window tags, "Move to ▸", the palette), renaming one
// (a double-click, its menu, the palette), a window's menu (go there, merge it, copy its links, sort its tabs, close it
// with Undo), and the palette's "Go to window: …". Against the real switcher page and the fake chrome.* API; elements by
// data-testid only.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, tabByTitle, entryByTitle, toastText, toastButton, closedMessage } from '../helpers/quiet-boot.js';
import { KEY } from '../../utils/constants.js';
import { menuLabels, menuItem, openSubmenu } from '../helpers/menus.js';
import { translate } from '../../utils/translations.js';

const page = (title) => ({ title, url: `https://${title.toLowerCase()}.example/` });
const ABC = () => ['A', 'B', 'C'].map(page);
const stored = () => chrome.storage.local._data.get(KEY.WINDOW_NAMES);
const named = (names) => Object.fromEntries(Object.entries(names).map(([id, name]) => [id, { name, urls: [], t: 1 }]));
const labels = () => allByTestId('window-label').map((x) => x.textContent);
const row = (windowId) => allByTestId('window-row').find((x) => x.dataset.windowId === String(windowId));
const rowButton = (windowId) => byTestId('window-item', row(windowId));
const order = (windowId) => chrome._data.tabs.filter((x) => x.windowId === windowId).sort((first, second) => first.index - second.index).map((x) => x.title);
// Window 1 (A, B, C) and window 2 (X, Y), every window's tabs shown (the window list) unless `allWindows` is false.
const twoWindows = ({ names = null, allWindows = true, second = ['X', 'Y'], ...extra } = {}) => boot({
  tabs: ABC(), preferences: { allWindows }, ...extra,
  beforeImport: async () => {
    chrome._addWindow({ id: 2 });
    second.forEach((title, i) => chrome._addTab({ windowId: 2, ...page(title), active: i === 0 }));
    if (names) await chrome.storage.local.set({ [KEY.WINDOW_NAMES]: names });
  },
});

let clipboard;
beforeEach(() => {
  clipboard = { writeText: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
});

describe('a window\'s name', () => {
  it('shows in the window list, on the cards\' window tags and on its merge button; this window, named, says so by its count', async () => {
    await twoWindows({ names: named({ 1: 'Home', 2: 'Research' }) });
    expect(labels()).toEqual([translate('allWindows'), 'Home', 'Research']);
    expect(byTestId('window-count', row(1)).textContent).toBe(translate('windowThisCount', { count: 3 }));
    expect(byTestId('window-count', row(2)).textContent).toBe(translate('tabs', { count: 2 }));
    expect(byTestId('card-window-tag', cardOf('X')).textContent).toBe('Research');
    expect(byTestId('window-merge', row(2)).title).toBe(translate('mergeWindowInto', { window: 'Research' }));
    expect(byTestId('window-merge', row(2)).getAttribute('aria-label')).toBe(translate('mergeWindowInto', { window: 'Research' }));
  });

  it('without one: "This window", and the others numbered in the order they were opened, among every window', async () => {
    const switcher = await twoWindows({ allWindows: false });
    chrome._addWindow({ id: 5 });
    chrome._addTab({ windowId: 5, ...page('Z') });
    await switcher.reload();
    expect(switcher.windowLabel(1)).toBe(translate('thisWindow'));
    expect(switcher.windowLabel(2)).toBe(translate('windowCount', { number: 2 }));
    expect(switcher.windowLabel(5)).toBe(translate('windowCount', { number: 3 }));
    expect(switcher.windowLabel(9)).toBe(translate('windowCount', { number: 4 })); // (a window opened since: after them)
  });

  it('a name waiting for its window to come back (after a restart) names no window yet', async () => {
    const switcher = await twoWindows({ names: { '-1': { name: 'Old', urls: [], t: 1, pending: 5 }, 2: { name: 'Waiting', urls: [], t: 1, pending: 5 } } });
    expect(switcher.state.windowNames).toEqual({});
    expect(labels()).toEqual([translate('allWindows'), translate('thisWindow'), translate('windowCount', { number: 2 })]);
  });

  it('a name given or taken away elsewhere shows at once; what a window is recognized by changing redraws nothing', async () => {
    const switcher = await twoWindows();
    await chrome.storage.local.set({ [KEY.WINDOW_NAMES]: named({ 2: 'Research' }) });
    await waitFor(() => labels().includes('Research'));
    expect(switcher.state.windowNames).toEqual({ 2: 'Research' });
    const before = row(2);
    await chrome.storage.local.set({ [KEY.WINDOW_NAMES]: { 2: { name: 'Research', urls: ['https://x.example/'], t: 1 } } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(row(2)).toBe(before);
  });
});

describe('renaming a window', () => {
  it('a double-click on it in the window list: a card with its name, Enter saves it, with what the window is recognized by', async () => {
    const switcher = await twoWindows();
    row(2).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const editor = byTestId('window-name-editor');
    expect(editor.getAttribute('role')).toBe('dialog');
    expect(editor.getAttribute('aria-labelledby')).toBe(byTestId('window-name-title').id);
    expect(byTestId('window-name-title').textContent).toBe(translate('windowNameTitle'));
    expect(byTestId('window-name-note').textContent).toBe(translate('windowNameNote'));
    const input = byTestId('window-name-input');
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('');
    expect(input.placeholder).toBe(translate('windowCount', { number: 2 }));
    input.value = '  Research ';
    byTestId('window-name-save').click();
    await waitFor(() => labels().includes('Research'));
    expect(byTestId('window-name-editor')).toBe(null);
    expect(stored()[2]).toMatchObject({ name: 'Research', urls: ['https://x.example/', 'https://y.example/'] });
    expect(toastText()).toBe(translate('windowNamed', { name: 'Research' }));
    expect(switcher.state.windows.find((x) => x.id === 2).label).toBe('Research');
  });

  it('an empty name gives it its number back', async () => {
    await twoWindows({ names: named({ 2: 'Research' }) });
    row(2).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(byTestId('window-name-input').value).toBe('Research');
    byTestId('window-name-input').value = ' ';
    byTestId('window-name-save').click();
    await waitFor(() => labels().includes(translate('windowCount', { number: 2 })));
    expect(stored()).toEqual({});
    expect(toastText()).toBe(translate('windowNameRemoved'));
  });

  it('Esc (back to the search box, as from any field) or Cancel (back to the window) leaves it as it was', async () => {
    await twoWindows();
    row(2).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    byTestId('window-name-input').value = 'Nope';
    const event = key('Escape');
    expect(event.defaultPrevented).toBe(true);
    expect(byTestId('window-name-editor')).toBe(null);
    expect(document.activeElement).toBe(byTestId('search'));
    rowButton(2).focus();
    row(2).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    byTestId('window-name-cancel').click();
    expect(byTestId('window-name-editor')).toBe(null);
    expect(document.activeElement).toBe(rowButton(2));
    expect(stored()).toBeUndefined();
  });

  it('a double-click on its merge or ⋯ button doesn\'t open it', async () => {
    await twoWindows();
    byTestId('window-more', row(2)).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    byTestId('window-merge', row(2)).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(byTestId('window-name-editor')).toBe(null);
  });

  it('the palette names this window, with or without the window list', async () => {
    const switcher = await boot({ tabs: ABC() });
    switcher.openPalette();
    const action = switcher.state.palette.items.find((item) => item.kind === 'action' && item.action.id === 'rename-window').action;
    expect(action.title()).toBe(translate('paletteRenameWindow'));
    expect(action.subtitle()).toBe(translate('thisWindow'));
    await switcher.runAction(action);
    expect(switcher.state.palette).toBe(null);
    expect(document.activeElement).toBe(byTestId('window-name-input'));
    byTestId('window-name-input').value = 'Home';
    byTestId('window-name-save').click();
    await waitFor(() => stored());
    expect(stored()[1].name).toBe('Home');
    expect(switcher.windowLabel(1)).toBe('Home');
  });
});

describe('a window\'s menu', () => {
  it('its ⋯: go there, rename, merge, copy its links, sort its tabs, close it (this window: what fits it)', async () => {
    const switcher = await twoWindows();
    const more = byTestId('window-more', row(2));
    expect(more.getAttribute('aria-haspopup')).toBe('menu');
    expect(more.title).toBe(translate('windowMenu', { window: switcher.windowLabel(2) }));
    // Each one names its window (a screen reader tells them apart).
    expect(more.getAttribute('aria-label')).toBe(translate('windowMenu', { window: switcher.windowLabel(2) }));
    expect(byTestId('window-more', row(1)).getAttribute('aria-label')).toBe(translate('windowMenu', { window: switcher.windowLabel(1) }));
    expect(switcher.windowLabel(1)).not.toBe(switcher.windowLabel(2));
    more.click();
    expect(menuLabels()).toEqual([translate('windowGoTo'), translate('windowRename'), translate('mergeThis'), translate('menuCopy'), translate('windowSort'), translate('windowClose')]);
    expect(allByTestId('menu-separator')).toHaveLength(2);
    for (const label of [translate('menuCopy'), translate('windowSort')]) expect(menuItem(label).getAttribute('aria-haspopup')).toBe('menu');
    expect(menuItem(translate('windowClose')).classList.contains('danger')).toBe(true);
    for (const item of allByTestId('menu-item')) expect(byTestId('menu-item-icon', item)).toBeTruthy();
    byTestId('window-more', row(1)).click();
    expect(menuLabels()).toEqual([translate('windowRename'), translate('menuCopy'), translate('windowSort')]);
    expect(allByTestId('window-more')).toHaveLength(2); // (not on "All windows")
  });

  it('a right-click on the window opens it at the pointer; Shift+F10 or the menu key on it, below it (not the card\'s menu)', async () => {
    await twoWindows();
    rowButton(2).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 }));
    expect(byTestId('menu').anchor).toBe(rowButton(2));
    expect(menuLabels()[0]).toBe(translate('windowGoTo'));
    byTestId('menu').close();
    rowButton(1).focus();
    const event = key('F10', { shiftKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(byTestId('menu').anchor).toBe(rowButton(1));
    expect(menuLabels()[0]).toBe(translate('windowRename'));
    byTestId('menu').close();
    rowButton(2).focus();
    key('ContextMenu');
    expect(menuLabels()[0]).toBe(translate('windowGoTo'));
  });

  it('Go to this window: the tab it shows, and Windowful tabs closes', async () => {
    const switcher = await twoWindows();
    byTestId('window-more', row(2)).click();
    menuItem(translate('windowGoTo')).click();
    await waitFor(() => switcher.state.done);
    expect(chrome.tabs.update).toHaveBeenCalledWith(tabByTitle(switcher, 'X').id, { active: true });
    expect(chrome.windows.update).toHaveBeenCalledWith(2, { focused: true });
    expect(closedMessage().reason).toBe('switch');
  });

  it('Merge into this window, and Copy links (in its tab strip\'s order)', async () => {
    const switcher = await twoWindows();
    byTestId('window-more', row(2)).click();
    await openSubmenu(translate('menuCopy'));
    expect(menuLabels()).toEqual([translate('actionCopy'), translate('actionCopyMarkdown')]);
    menuItem(translate('actionCopy')).click();
    await waitFor(() => clipboard.writeText.mock.calls.length);
    expect(clipboard.writeText).toHaveBeenCalledWith('https://x.example/\nhttps://y.example/');
    byTestId('window-more', row(2)).click();
    menuItem(translate('mergeThis')).click();
    await waitFor(() => order(1).length === 5);
    expect(order(1)).toEqual(['A', 'B', 'C', 'X', 'Y']);
    expect(switcher.state.undo.at(-1).kind).toBe('merge');
  });

  it('Sort its tabs ▸: by site, name or recent use, or each site\'s tabs in a group', async () => {
    await twoWindows({ second: ['Y', 'X'] });
    byTestId('window-more', row(2)).click();
    await openSubmenu(translate('windowSort'));
    expect(menuLabels()).toEqual([translate('sortBySite'), translate('sortByName'), translate('sortByRecent'), translate('groupSites')]);
    menuItem(translate('sortByName')).click();
    await waitFor(() => order(2)[0] === 'X');
    expect(order(2)).toEqual(['X', 'Y']);
    expect(order(1)).toEqual(['A', 'B', 'C']);
    expect(toastText()).toBe(translate('windowSorted', { by: 'title' }));
  });

  it('Close window: it closes; Undo brings it back as the browser kept it, with its name', async () => {
    const switcher = await twoWindows({ names: named({ 2: 'Research' }) });
    byTestId('window-more', row(2)).click();
    menuItem(translate('windowClose')).click();
    await waitFor(() => toastButton());
    expect(chrome.windows.remove).toHaveBeenCalledWith(2);
    expect(toastText()).toBe(translate('windowClosed', { window: 'Research' }));
    expect(labels()).not.toContain('Research');
    chrome._data.closed.push({ lastModified: Math.floor(Date.now() / 1000) - 60, window: { sessionId: 'older', tabs: [] } }, { lastModified: Math.floor(Date.now() / 1000), window: { sessionId: 'w2', tabs: [] } });
    chrome._data.closed.reverse(); // (newest first, as the browser lists them)
    chrome.sessions.restore.mockImplementation(async () => {
      chrome._addWindow({ id: 6 });
      const tabs = ['X', 'Y'].map((title) => chrome._addTab({ windowId: 6, ...page(title) }));
      return { window: { id: 6, tabs } };
    });
    toastButton().click();
    await waitFor(() => toastText() === translate('windowReopened'));
    expect(chrome.sessions.restore).toHaveBeenCalledWith('w2');
    expect(stored()[6]).toMatchObject({ name: 'Research', urls: ['https://x.example/', 'https://y.example/'] });
    await waitFor(() => labels().includes('Research'));
    expect(switcher.state.done).toBe(false);
  });

  it('Undo of closing a window the browser no longer lists: a note says so', async () => {
    await twoWindows();
    byTestId('window-more', row(2)).click();
    menuItem(translate('windowClose')).click();
    await waitFor(() => toastButton());
    toastButton().click();
    await waitFor(() => toastText() === translate('errorUndo'));
    expect(chrome.sessions.restore).not.toHaveBeenCalled();
  });
});

describe('the palette: Go to window', () => {
  const goActions = (switcher) => switcher.state.palette.items.filter((item) => item.kind === 'action' && item.action.id.startsWith('window-')).map((item) => item.action);

  it('one for each other window, by its name, with how many tabs and the one it shows (read when the palette opens)', async () => {
    const switcher = await twoWindows({ allWindows: false, names: named({ 2: 'Research' }) });
    switcher.openPalette();
    await waitFor(() => goActions(switcher).length === 1);
    const [action] = goActions(switcher);
    expect(action.id).toBe('window-2');
    expect(action.title()).toBe(translate('paletteGoWindow', { window: 'Research' }));
    expect(action.subtitle()).toBe(translate('tabs', { count: 2 }) + ' · X');
    await switcher.runAction(action);
    expect(chrome.windows.update).toHaveBeenCalledWith(2, { focused: true });
    expect(switcher.state.done).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chrome.storage.local._data.get(KEY.PALETTE_RECENT)).toBeUndefined(); // (its id lasts one browser session)
  });

  it('the tab it shows goes by the name it was given (F2), even one given while the palette is open; by its site without a title', async () => {
    const switcher = await twoWindows({ allWindows: false, second: ['X', 'Y'] });
    switcher.openPalette();
    await waitFor(() => goActions(switcher).length === 1);
    const [action] = goActions(switcher);
    await switcher.nameTab('https://x.example/', 'Sprint board');
    expect(action.subtitle()).toBe(translate('tabs', { count: 2 }) + ' · Sprint board');
    chrome._data.tabs.find((x) => x.title === 'X').title = '';
    await switcher.nameTab('https://x.example/', '');
    await switcher.reload();
    switcher.openPalette();
    await waitFor(() => goActions(switcher).length === 1);
    expect(goActions(switcher)[0].subtitle()).toBe(translate('tabs', { count: 2 }) + ' · x.example');
  });

  it('none with one window', async () => {
    const switcher = await boot({ tabs: ABC() });
    switcher.openPalette();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(goActions(switcher)).toEqual([]);
    expect(chrome.windows.getAll).not.toHaveBeenCalledWith(expect.objectContaining({ populate: true }));
  });

  it('windowChoices: every normal window once per list of tabs, this one first, Windowful tabs\' own pages not counted', async () => {
    const switcher = await twoWindows({ allWindows: false });
    chrome._addTab({ windowId: 2, title: 'Own', url: chrome.runtime.getURL('markup/switcher.html') });
    const [first, second] = await Promise.all([switcher.windowChoices(), switcher.windowChoices()]);
    expect(first).toBe(second);
    expect(first).toEqual([
      { id: 1, count: 3, activeId: tabByTitle(switcher, 'A').id, activePage: { url: 'https://a.example/', title: 'A' } },
      { id: 2, count: 2, activeId: expect.any(Number), activePage: { url: 'https://x.example/', title: 'X' } },
    ]);
    expect(await switcher.windowChoices()).toBe(first);
    expect(chrome.windows.getAll.mock.calls.filter(([query]) => query && query.populate)).toHaveLength(1);
    await switcher.reload();
    await switcher.windowChoices();
    expect(chrome.windows.getAll.mock.calls.filter(([query]) => query && query.populate)).toHaveLength(2);
  });
});

describe('Move to ▸ by name', () => {
  it('lists the other windows by their names', async () => {
    const switcher = await twoWindows({ allWindows: false, names: named({ 2: 'Research' }) });
    const items = await switcher.moveItems([tabByTitle(switcher, 'B')], byTestId('search'));
    expect(items[0].label).toBe(translate('windowChoice', { window: 'Research', count: 2 }));
    await items[0].run();
    await waitFor(() => toastButton());
    expect(toastText()).toBe(translate('movedToCount', { count: 1, window: 'Research' }));
    expect(entryByTitle(switcher, 'B')).toBe(undefined);
  });
});
