// The real tab strip from the switcher: closing the tabs beside one (a card's menu, the palette), "Move to ▸" (another
// window, a new one, the start or end of its window, splitting it), moving the selected tab or group with
// Alt+Shift+arrows / Home / End, sorting a window's tabs, putting each site's tabs in a group, copying a window's links,
// and Undo of each. Against the real switcher page and the fake chrome.* API; elements by data-testid only.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, tabByTitle, entryByTitle, toastText, toastButton } from '../helpers/quiet-boot.js';
import { menuLabels, menuItem, openSubmenu, chooseMenu } from '../helpers/menus.js';
import { translate } from '../../utils/translations.js';

const page = (title) => ({ title, url: `https://${title.toLowerCase()}.example/` });
const ABCD = () => ['A', 'B', 'C', 'D'].map(page);
const live = (id) => chrome._data.tabs.find((x) => x.id === id);
const order = (windowId = 1) => chrome._data.tabs.filter((x) => x.windowId === windowId).sort((first, second) => first.index - second.index).map((x) => x.title + (x.groupId >= 0 ? '*' + x.groupId : '') + (x.pinned ? '^' : ''));
const urls = (windowId = 1) => chrome._data.tabs.filter((x) => x.windowId === windowId).sort((first, second) => first.index - second.index).map((x) => x.url);
const selectTab = (switcher, title) => switcher.selectKey('t' + tabByTitle(switcher, title).id);
const altShift = (name) => key(name, { altKey: true, shiftKey: true });

let clipboard;
beforeEach(() => {
  clipboard = { writeText: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
});

describe('closing the tabs beside one', () => {
  const withPinned = () => [{ ...page('P'), pinned: true }, ...ABCD()];

  it('a card\'s menu, after Close: Close multiple tabs ▸ the others, and those to its right and left, with how many (never a pinned tab)', async () => {
    const switcher = await boot({ tabs: withPinned() });
    switcher.cardMenu(entryByTitle(switcher, 'B'));
    expect(menuLabels().slice(-2)).toEqual([translate('tabClose'), translate('menuCloseMany')]);
    expect(menuItem(translate('menuCloseMany')).classList.contains('danger')).toBe(true);
    await openSubmenu(translate('menuCloseMany'));
    expect(menuLabels()).toEqual([translate('tabCloseOthers', { count: 3 }), translate('tabCloseRight', { count: 2 }), translate('tabCloseLeft', { count: 1 })]);
    for (const label of menuLabels()) expect(byTestId('menu-item-icon', menuItem(label))).toBeTruthy();
    expect(menuItem(translate('tabCloseRight', { count: 2 })).classList.contains('danger')).toBe(true);
  });

  it('at an end of its window (or pinned) only "the other tabs": the others are all on one side', async () => {
    const switcher = await boot({ tabs: withPinned() });
    switcher.cardMenu(entryByTitle(switcher, 'D'));
    await openSubmenu(translate('menuCloseMany'));
    expect(menuLabels()).toEqual([translate('tabCloseOthers', { count: 3 })]);
    switcher.closePops();
    switcher.cardMenu(entryByTitle(switcher, 'P'));
    await openSubmenu(translate('menuCloseMany'));
    expect(menuLabels()).toEqual([translate('tabCloseOthers', { count: 4 })]);
  });

  it('a lone tab (only pinned ones beside it) has none of them', async () => {
    const switcher = await boot({ tabs: [{ ...page('P'), pinned: true }, page('A')] });
    switcher.cardMenu(entryByTitle(switcher, 'A'));
    expect(menuLabels().at(-1)).toBe(translate('tabClose'));
  });

  it('"to the right" closes those, at once, with Undo bringing them back where they were', async () => {
    const switcher = await boot({ tabs: withPinned() });
    switcher.cardMenu(entryByTitle(switcher, 'B'));
    await chooseMenu(translate('menuCloseMany'), translate('tabCloseRight', { count: 2 }));
    await waitFor(() => order().length === 3);
    expect(order()).toEqual(['P^', 'A', 'B']);
    await waitFor(() => toastButton());
    expect(toastText()).toBe(translate('closedCount', { count: 2 }));
    toastButton().click();
    await waitFor(() => order().length === 5);
    expect(urls()).toEqual(['p', 'a', 'b', 'c', 'd'].map((x) => `https://${x}.example/`));
  });

  it('"to the left" and "the others"', async () => {
    const switcher = await boot({ tabs: withPinned() });
    await switcher.closeBeside(tabByTitle(switcher, 'C'), 'left');
    expect(order()).toEqual(['P^', 'C', 'D']);
    await switcher.reload();
    await switcher.closeBeside(tabByTitle(switcher, 'C'), 'others');
    expect(order()).toEqual(['P^', 'C']);
  });

  it('tabsBeside: only the tab\'s own window, in the tab strip\'s order', async () => {
    const switcher = await boot({ tabs: ABCD(), preferences: { allWindows: true }, beforeImport: () => { chrome._addTab({ windowId: 2, ...page('X') }); } });
    const titles = (side) => switcher.tabsBeside(tabByTitle(switcher, 'B'), side).map((x) => x.title);
    expect(titles('others')).toEqual(['A', 'C', 'D']);
    expect(titles('right')).toEqual(['C', 'D']);
    expect(titles('left')).toEqual(['A']);
    expect(switcher.tabsBeside(tabByTitle(switcher, 'X'), 'others')).toEqual([]);
  });

  it('in an overlay, closing the others from another tab\'s card shows that tab before the page Windowful tabs is on closes', async () => {
    const switcher = await boot({ tabs: ABCD(), overlay: true });
    const kept = tabByTitle(switcher, 'C'), own = tabByTitle(switcher, 'A');
    const others = [tabByTitle(switcher, 'B').id, tabByTitle(switcher, 'D').id];
    await switcher.closeBeside(kept, 'others');
    expect(chrome.tabs.remove.mock.calls).toEqual([[others], [own.id]]);
    expect(chrome.tabs.update.mock.calls).toEqual([[kept.id, { active: true }]]);
    expect(chrome.tabs.update.mock.invocationCallOrder[0]).toBeLessThan(chrome.tabs.remove.mock.invocationCallOrder[1]);
  });

  it('...closing with them before it can offer Undo, its next open does (a while after): the tabs come back where they were', async () => {
    let switcher = await boot({ tabs: ABCD(), overlay: true });
    const kept = tabByTitle(switcher, 'C');
    await switcher.closeBeside(kept, 'others');
    expect(chrome.storage.session._data.get('closedUndo')).toEqual({ at: expect.any(Number), tabs: [expect.objectContaining({ url: 'https://a.example/', index: 0 }), expect.objectContaining({ url: 'https://b.example/', index: 1 }), expect.objectContaining({ url: 'https://d.example/', index: 3 })] });
    switcher = await boot({ tabs: [], overlay: true, context: { sourceTab: kept.id, direction: 0 } }); // (Alt+Q again, on C)
    await waitFor(() => toastButton());
    expect(toastText()).toBe(translate('closedCount', { count: 3 }));
    expect(chrome.storage.session._data.has('closedUndo')).toBe(false); // (offered once)
    key('z', { code: 'KeyZ', ctrlKey: true }); // (Ctrl+Z, as the note says)
    await waitFor(() => order().length === 4);
    expect(urls()).toEqual(['a', 'b', 'c', 'd'].map((x) => `https://${x}.example/`));
  });

  it('...not when it opens again long after, nor from a note that isn’t one', async () => {
    const { LIMITS } = await import('../../utils/constants.js');
    for (const left of [{ at: Date.now() - LIMITS.CLOSED_UNDO_MILLISECONDS - 1000, tabs: [{ url: 'https://a.example/', windowId: 1, index: 0, pinned: false }] }, { at: Date.now(), tabs: 'nothing' }, { at: Date.now(), tabs: [{ url: 7 }] }]) {
      await chrome.storage.session.set({ closedUndo: left });
      const switcher = await boot({ tabs: ABCD() });
      await waitFor(() => !chrome.storage.session._data.has('closedUndo'));
      expect(switcher.state.undo).toEqual([]);
      expect(toastButton()).toBeFalsy();
      chrome._data.tabs.length = 0;
    }
  });

  it('the palette: close the tabs to the right / left of this one, with how many', async () => {
    const switcher = await boot({ tabs: ABCD(), context: { sourceTab: 2 } }); // (B)
    switcher.openPalette();
    const action = (id) => switcher.state.palette.items.find((item) => item.kind === 'action' && item.action.id === id);
    expect(action('close-right').action.subtitle()).toBe(translate('tabs', { count: 2 }));
    expect(action('close-left').action.subtitle()).toBe(translate('tabs', { count: 1 }));
    expect(action('close-right').action.title()).toBe(translate('paletteCloseRight'));
    await switcher.runAction(action('close-right').action);
    await waitFor(() => order().length === 2);
    expect(order()).toEqual(['A', 'B']);
    expect(switcher.state.palette).toBe(null);
    expect(toastButton()).toBeTruthy();
  });

  it('the palette offers none of them where there are no such tabs', async () => {
    const switcher = await boot({ tabs: ABCD() }); // (A, the first)
    switcher.openPalette();
    const ids = switcher.state.palette.items.filter((item) => item.kind === 'action').map((item) => item.action.id);
    expect(ids).toContain('close-right');
    expect(ids).not.toContain('close-left');
  });
});

describe('Move to ▸', () => {
  const twoWindows = (extra = {}) => boot({ tabs: ABCD(), ...extra, beforeImport: () => { chrome._addWindow({ id: 2 }); chrome._addTab({ windowId: 2, ...page('X'), active: true }); chrome._addTab({ windowId: 2, ...page('Y') }); } });
  const openMoveMenu = async (switcher, title) => {
    switcher.cardMenu(entryByTitle(switcher, title));
    await openSubmenu(translate('tabMoveTo'));
  };

  it('a card\'s menu has it as a submenu after Add to workspace: the other windows by name with how many tabs, a new window, the start, the end, splitting the window, a tab group', async () => {
    const switcher = await twoWindows();
    switcher.cardMenu(entryByTitle(switcher, 'B'));
    const labels = menuLabels();
    expect(labels[labels.indexOf(translate('workspaceAddTo')) + 1]).toBe(translate('tabMoveTo'));
    const submenu = await openSubmenu(translate('tabMoveTo'));
    expect(menuLabels()).toEqual([translate('windowChoice', { window: 'Window 2', count: 2 }), translate('paletteNewWindow'), translate('moveStart'), translate('moveEnd'), translate('moveSplit'), translate('moveToGroup')]);
    expect(allByTestId('menu-separator', submenu)).toHaveLength(2);
    // (the keys that move the selected card there too)
    expect([translate('moveStart'), translate('moveEnd')].map((label) => menuItem(label).getAttribute('aria-keyshortcuts'))).toEqual(['Alt+Shift+Home', 'Alt+Shift+End']);
  });

  it('the first tab has no "start" nor "split", the last no "end"', async () => {
    const switcher = await boot({ tabs: ABCD() });
    await openMoveMenu(switcher, 'A');
    expect(menuLabels()).toEqual([translate('paletteNewWindow'), translate('moveEnd'), translate('moveToGroup')]);
    switcher.closePops();
    await openMoveMenu(switcher, 'D');
    expect(menuLabels()).toEqual([translate('paletteNewWindow'), translate('moveStart'), translate('moveSplit'), translate('moveToGroup')]);
  });

  it('to another window: at its end, with Undo, the note naming it', async () => {
    const switcher = await twoWindows();
    await openMoveMenu(switcher, 'B');
    menuItem(translate('windowChoice', { window: 'Window 2', count: 2 })).click();
    await waitFor(() => live(tabByTitle(switcher, 'B')?.id ?? 2).windowId === 2 && toastButton());
    expect(order(2)).toEqual(['X', 'Y', 'B']);
    expect(toastText()).toBe(translate('movedToCount', { count: 1, window: 'Window 2' }));
    toastButton().click();
    await waitFor(() => order(1).length === 4);
    expect(order(1)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('to a new window', async () => {
    const switcher = await boot({ tabs: ABCD() });
    await openMoveMenu(switcher, 'C');
    menuItem(translate('paletteNewWindow')).click();
    await waitFor(() => chrome.windows.create.mock.calls.length);
    expect(chrome.windows.create).toHaveBeenCalledWith({ tabId: tabByTitle(switcher, 'C')?.id ?? 3, focused: false });
  });

  it('to the start or the end of its window (after the pinned tabs), with Undo', async () => {
    const switcher = await boot({ tabs: [{ ...page('P'), pinned: true }, ...ABCD()] });
    await openMoveMenu(switcher, 'C');
    menuItem(translate('moveStart')).click();
    await waitFor(() => toastButton());
    expect(order()).toEqual(['P^', 'C', 'A', 'B', 'D']);
    expect(toastText()).toBe(translate('tabsMovedStart', { count: 1 }));
    toastButton().click();
    await waitFor(() => order()[1] === 'A');
    expect(order()).toEqual(['P^', 'A', 'B', 'C', 'D']);
    await switcher.moveTabsToEdge([tabByTitle(switcher, 'B')], 'end');
    expect(order()).toEqual(['P^', 'A', 'C', 'D', 'B']);
    expect(toastText()).toBe(translate('tabsMovedEnd', { count: 1 }));
  });

  it('ticked tabs keep their order; pinned ones go to the start or end of the pinned tabs; already there: a note, no Undo', async () => {
    const switcher = await boot({ tabs: [{ ...page('P'), pinned: true }, { ...page('Q'), pinned: true }, ...ABCD()] });
    await switcher.moveTabsToEdge(['P', 'B', 'D'].map((title) => tabByTitle(switcher, title)), 'end');
    expect(order()).toEqual(['Q^', 'P^', 'A', 'C', 'B', 'D']);
    await switcher.moveTabsToEdge(['B', 'D'].map((title) => tabByTitle(switcher, title)), 'start');
    expect(order()).toEqual(['Q^', 'P^', 'B', 'D', 'A', 'C']);
    const undoCount = switcher.state.undo.length;
    await switcher.moveTabsToEdge(['B', 'D'].map((title) => tabByTitle(switcher, title)), 'start');
    expect(switcher.state.undo.length).toBe(undoCount);
    expect(toastText()).toBe(translate('tabMoveEdge', { where: 'start' }));
  });

  it('"Split the window here": this tab and the ones after it to a new window', async () => {
    const switcher = await boot({ tabs: ABCD() });
    await openMoveMenu(switcher, 'C');
    menuItem(translate('moveSplit')).click();
    await waitFor(() => toastButton());
    const created = chrome._data.windows.at(-1).id;
    expect(order(created)).toEqual(['C', 'D']);
    expect(order(1)).toEqual(['A', 'B']);
    expect(toastText()).toBe(translate('movedCount', { count: 2 }));
  });

  it('the ticked tabs\' More has it: from one window the start and end too, from several only the windows', async () => {
    const switcher = await twoWindows({ preferences: { allWindows: true } });
    switcher.pick(entryByTitle(switcher, 'B'));
    switcher.pick(entryByTitle(switcher, 'D'));
    byTestId('actions-more').click();
    await openSubmenu(translate('tabMoveTo'));
    expect(menuLabels()).toEqual([translate('windowChoice', { window: 'Window 2', count: 2 }), translate('paletteNewWindow'), translate('moveStart'), translate('moveEnd'), translate('moveToGroup')]);
    menuItem(translate('moveStart')).click();
    await waitFor(() => order()[0] === 'B');
    expect(order()).toEqual(['B', 'D', 'A', 'C']);
    expect(switcher.state.picked.size).toBe(0);
    switcher.pick(entryByTitle(switcher, 'A'));
    switcher.pick(entryByTitle(switcher, 'X'));
    byTestId('actions-more').click();
    await openSubmenu(translate('tabMoveTo'));
    expect(menuLabels()).toEqual([translate('windowChoice', { window: translate('thisWindow'), count: 4 }), translate('windowChoice', { window: 'Window 2', count: 2 }), translate('paletteNewWindow'), translate('moveToGroup')]);
  });
});

describe('Alt+Shift+arrows, Home and End: the selected card along the tab strip', () => {
  it('one place right, then back; the note says where it is now, with Undo', async () => {
    const switcher = await boot({ tabs: ABCD() });
    selectTab(switcher, 'B');
    const event = altShift('ArrowRight');
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => order()[2] === 'B' && toastButton());
    expect(order()).toEqual(['A', 'C', 'B', 'D']);
    expect(toastText()).toBe(translate('tabMovedPlace', { place: 3, count: 4 }));
    expect(switcher.state.entries[switcher.state.selected].tab.title).toBe('B'); // (the selection stays on it)
    altShift('ArrowLeft');
    altShift('ArrowLeft');
    await waitFor(() => order()[0] === 'B');
    expect(order()).toEqual(['B', 'A', 'C', 'D']);
  });

  it('a run of presses on one card is one Undo, back to where it began (Ctrl+Z too)', async () => {
    const switcher = await boot({ tabs: ABCD() });
    selectTab(switcher, 'A');
    altShift('ArrowRight');
    altShift('ArrowRight');
    altShift('ArrowRight');
    await waitFor(() => order()[3] === 'A');
    expect(switcher.state.undo).toHaveLength(1);
    expect(switcher.state.undo[0]).toMatchObject({ kind: 'order', count: 1 });
    key('z', { code: 'KeyZ', ctrlKey: true });
    await waitFor(() => order()[0] === 'A');
    expect(order()).toEqual(['A', 'B', 'C', 'D']);
    expect(toastText()).toBe(translate('movedBackCount', { count: 1 }));
  });

  it('a pause makes a new run (its own Undo)', async () => {
    const switcher = await boot({ tabs: ABCD() });
    selectTab(switcher, 'A');
    altShift('ArrowRight');
    await waitFor(() => switcher.state.undo.length === 1);
    switcher.state.undo[0].at -= switcher.NUDGE_RUN_MILLISECONDS;
    altShift('ArrowRight');
    await waitFor(() => switcher.state.undo.length === 2);
  });

  it('right to left, ← moves it toward the end of the strip (the way the arrow points there)', async () => {
    const switcher = await boot({ tabs: ABCD(), preferences: { lang: 'he' } });
    selectTab(switcher, 'B');
    altShift('ArrowLeft');
    await waitFor(() => order()[2] === 'B');
    expect(order()).toEqual(['A', 'C', 'B', 'D']);
  });

  it('Home and End: to the start and the end of its window', async () => {
    const switcher = await boot({ tabs: ABCD() });
    selectTab(switcher, 'C');
    altShift('Home');
    await waitFor(() => order()[0] === 'C');
    expect(toastText()).toBe(translate('tabMovedPlace', { place: 1, count: 4 }));
    altShift('End');
    await waitFor(() => order()[3] === 'C');
    expect(order()).toEqual(['A', 'B', 'D', 'C']);
  });

  it('never past the edge of the window, nor of the pinned tabs: a note says it is there already', async () => {
    const switcher = await boot({ tabs: [{ ...page('P'), pinned: true }, ...ABCD()] });
    selectTab(switcher, 'D');
    altShift('ArrowRight');
    await waitFor(() => toastText() === translate('tabMoveEdge', { where: 'end' }));
    selectTab(switcher, 'A');
    altShift('ArrowLeft');
    await waitFor(() => toastText() === translate('tabMoveEdge', { where: 'start' }));
    selectTab(switcher, 'P');
    altShift('ArrowRight');
    await waitFor(() => toastText() === translate('tabMoveEdge', { where: 'end' }));
    expect(order()).toEqual(['P^', 'A', 'B', 'C', 'D']);
    expect(chrome.tabs.move).not.toHaveBeenCalled();
    expect(switcher.state.undo).toEqual([]);
  });

  it('a tab steps over a whole tab group (one place, as its tile is one card)', async () => {
    const switcher = await boot({ tabs: [page('A'), { ...page('W1'), groupId: 7 }, { ...page('W2'), groupId: 7 }, page('B')], preferences: { showGroups: false }, beforeImport: () => { chrome._addGroup({ id: 7, title: 'Work', color: 'blue', windowId: 1 }); } });
    selectTab(switcher, 'A');
    altShift('ArrowRight');
    await waitFor(() => chrome.tabs.move.mock.calls.length);
    expect(chrome.tabs.move).toHaveBeenCalledWith(tabByTitle(switcher, 'A').id, { index: 2 });
    expect(chrome.tabs.group).not.toHaveBeenCalled();
    await waitFor(() => order()[2] === 'A');
    expect(order()).toEqual(['W1*7', 'W2*7', 'A', 'B']);
  });

  it('a tab in a group moves within it, and at its edge leaves it, in place', async () => {
    const switcher = await boot({ tabs: [page('A'), { ...page('W1'), groupId: 7 }, { ...page('W2'), groupId: 7 }, page('B')], preferences: { showGroups: false }, beforeImport: () => { chrome._addGroup({ id: 7, title: 'Work', color: 'blue', windowId: 1 }); } });
    selectTab(switcher, 'W1');
    altShift('ArrowRight');
    await waitFor(() => order()[2] === 'W1*7');
    expect(order()).toEqual(['A', 'W2*7', 'W1*7', 'B']);
    altShift('ArrowRight');
    await waitFor(() => toastText() === translate('tabLeftGroup', { name: 'Work' }));
    expect(chrome.tabs.ungroup).toHaveBeenCalledWith(tabByTitle(switcher, 'W1').id);
    expect(order()).toEqual(['A', 'W2*7', 'W1', 'B']);
    // Undo: back in its group, in its place.
    key('z', { code: 'KeyZ', ctrlKey: true });
    await waitFor(() => order()[1] === 'W1*7');
    expect(order()).toEqual(['A', 'W1*7', 'W2*7', 'B']);
  });

  it('a group\'s tile moves the whole group past the tab or group beside it, or to the start / end', async () => {
    const switcher = await boot({ tabs: [page('A'), { ...page('W1'), groupId: 7 }, { ...page('W2'), groupId: 7 }, page('B'), page('C')], beforeImport: () => { chrome._addGroup({ id: 7, title: 'Work', color: 'blue', windowId: 1 }); } });
    switcher.selectKey('g7');
    altShift('ArrowRight');
    await waitFor(() => chrome.tabGroups.move.mock.calls.length === 1);
    expect(chrome.tabGroups.move).toHaveBeenCalledWith(7, { index: 2 });
    await waitFor(() => order()[1] === 'B');
    expect(order()).toEqual(['A', 'B', 'W1*7', 'W2*7', 'C']);
    expect(toastText()).toBe(translate('groupMoved', { name: 'Work' }));
    expect(switcher.state.undo.at(-1).count).toBe(2);
    await waitFor(() => switcher.state.entries[switcher.state.selected]?.key === 'g7');
    altShift('Home');
    await waitFor(() => order()[0] === 'W1*7');
    altShift('End');
    await waitFor(() => order()[4] === 'W2*7');
    expect(order()).toEqual(['A', 'B', 'C', 'W1*7', 'W2*7']);
    expect(chrome.tabGroups.move).toHaveBeenLastCalledWith(7, { index: -1 });
  });

  it('Shift+arrows without Alt still tick a range; Alt+Shift+arrows end a run of ticking and tick nothing', async () => {
    const switcher = await boot({ tabs: ABCD(), context: { direction: 0 } });
    switcher.setSort('order');
    selectTab(switcher, 'A');
    key('ArrowRight', { shiftKey: true });
    expect(switcher.state.picked.size).toBe(2);
    altShift('ArrowRight');
    expect(switcher.state.shiftBase).toBe(null);
    await waitFor(() => toastButton());
    expect(switcher.state.picked.size).toBe(2);
  });

  it('a card that isn\'t an open tab or a group: nothing moves', async () => {
    const switcher = await boot({ tabs: ABCD() });
    expect(switcher.nudgeEntry({ kind: 'closed', key: 'c1' }, 1)).toBe(undefined);
    expect(switcher.nudgeEntry(null, 1)).toBe(undefined);
    expect(chrome.tabs.move).not.toHaveBeenCalled();
  });
});

describe('putting a window\'s tabs in order: arrangeWindow and restoreOrder', () => {
  it('moves each group as one block, its tabs in order within it, and a run of other tabs in one move', async () => {
    const switcher = await boot({ tabs: [page('A'), { ...page('G1'), groupId: 7 }, { ...page('G2'), groupId: 7 }, page('B'), page('C')], beforeImport: () => { chrome._addGroup({ id: 7, title: 'G', windowId: 1 }); } });
    const id = (title) => tabByTitle(switcher, title).id;
    await switcher.arrangeWindow(1, ['G2', 'G1', 'C', 'B', 'A'].map(id));
    expect(order()).toEqual(['G2*7', 'G1*7', 'C', 'B', 'A']);
    expect(chrome.tabGroups.move).toHaveBeenCalledWith(7, { index: 0 });
    expect(chrome.tabs.move.mock.calls).toEqual([[id('G2'), { index: 0 }], [[id('C'), id('B'), id('A')], { windowId: 1, index: 2 }]]);
  });

  it('leaves what is in its place already, and tabs not named keep their order after the others', async () => {
    const switcher = await boot({ tabs: ABCD() });
    const id = (title) => tabByTitle(switcher, title).id;
    await switcher.arrangeWindow(1, ['A', 'B', 'D'].map(id));
    expect(order()).toEqual(['A', 'B', 'D', 'C']);
    expect(chrome.tabs.move.mock.calls).toEqual([[[id('D'), id('C')], { windowId: 1, index: 2 }]]); // (from the first one out of place, in one move)
    chrome.tabs.move.mockClear();
    await switcher.arrangeWindow(1, ['A', 'B', 'D', 'C'].map(id));
    expect(chrome.tabs.move).not.toHaveBeenCalled();
  });

  it('pinned tabs are moved among themselves, never in one move with the others', async () => {
    const switcher = await boot({ tabs: [{ ...page('P'), pinned: true }, { ...page('Q'), pinned: true }, page('A'), page('B')] });
    const id = (title) => tabByTitle(switcher, title).id;
    await switcher.arrangeWindow(1, ['Q', 'P', 'B', 'A'].map(id));
    expect(order()).toEqual(['Q^', 'P^', 'B', 'A']);
    expect(chrome.tabs.move.mock.calls).toEqual([[[id('Q'), id('P')], { windowId: 1, index: 0 }], [[id('B'), id('A')], { windowId: 1, index: 2 }]]);
  });

  it('restoreOrder: out of groups they weren\'t in, back into those they were, then in their order', async () => {
    const switcher = await boot({ tabs: [page('A'), { ...page('W1'), groupId: 7 }, { ...page('W2'), groupId: 7 }, page('B')], beforeImport: () => { chrome._addGroup({ id: 7, title: 'Work', color: 'blue', windowId: 1 }); } });
    const records = switcher.undoRecord(await switcher.windowStrip(1));
    const id = (title) => tabByTitle(switcher, title).id;
    await chrome.tabs.ungroup([id('W1')]);
    await chrome.tabs.group({ tabIds: [id('B')], groupId: 7 });
    await chrome.tabs.move(id('A'), { index: -1 });
    await switcher.restoreOrder(records);
    expect(order()).toEqual(['A', 'W1*7', 'W2*7', 'B']);
    expect(chrome.tabs.ungroup).toHaveBeenLastCalledWith([id('B')]);
  });
});

describe('sorting a window\'s tabs', () => {
  const MIXED = () => [
    { ...page('Pin'), pinned: true },
    { title: 'zeta', url: 'https://b.example/2' },
    { title: 'Alpha', url: 'https://c.example/' },
    { title: 'Grouped z', url: 'https://g.example/z', groupId: 7 },
    { title: 'Grouped a', url: 'https://g.example/a', groupId: 7 },
    { title: 'beta', url: 'https://b.example/1' },
    { title: 'Item 10', url: 'https://a.example/10' },
    { title: 'Item 9', url: 'https://a.example/9' },
  ];
  const withGroup = { beforeImport: () => { chrome._addGroup({ id: 7, title: 'G', color: 'red', windowId: 1 }); } };

  it('by title: pinned tabs first as they are, the group (sorted inside it), then the other tabs (numbers in order); Undo puts them back', async () => {
    const switcher = await boot({ tabs: MIXED(), ...withGroup });
    await switcher.sortWindowTabs(1, 'title');
    expect(order()).toEqual(['Pin^', 'Grouped a*7', 'Grouped z*7', 'Alpha', 'beta', 'Item 9', 'Item 10', 'zeta']);
    expect(toastText()).toBe(translate('windowSorted', { by: 'title' }));
    expect(switcher.state.undo.at(-1)).toMatchObject({ kind: 'order' });
    toastButton().click();
    await waitFor(() => order()[1] === 'zeta');
    expect(order()).toEqual(['Pin^', 'zeta', 'Alpha', 'Grouped z*7', 'Grouped a*7', 'beta', 'Item 10', 'Item 9']);
  });

  it('by site: each site\'s tabs together (by host), as they were within it', async () => {
    const switcher = await boot({ tabs: MIXED(), ...withGroup });
    await switcher.sortWindowTabs(1, 'site');
    expect(order()).toEqual(['Pin^', 'Grouped z*7', 'Grouped a*7', 'Item 10', 'Item 9', 'zeta', 'beta', 'Alpha']);
  });

  it('by recent use: the one used last first', async () => {
    const switcher = await boot({ tabs: ABCD() });
    switcher.state.tabs = ['C', 'A', 'D', 'B'].map((title) => switcher.state.tabs.find((x) => x.title === title));
    expect(switcher.sortedStrip(await switcher.windowStrip(1), 'recent').map((id) => live(id).title)).toEqual(['C', 'A', 'D', 'B']);
  });

  it('in that order already: a note, nothing moves, no Undo', async () => {
    const switcher = await boot({ tabs: ABCD() });
    await switcher.sortWindowTabs(1, 'title');
    expect(toastText()).toBe(translate('windowSortedAlready'));
    expect(chrome.tabs.move).not.toHaveBeenCalled();
    expect(switcher.state.undo).toEqual([]);
  });

  it('the palette sorts this window, by site, title or recent use', async () => {
    const switcher = await boot({ tabs: [page('B'), page('A')] });
    switcher.openPalette();
    const actions = switcher.state.palette.items.filter((item) => item.kind === 'action').map((item) => item.action);
    expect(actions.filter((action) => action.id.startsWith('sort-tabs-')).map((action) => [action.id, action.title()])).toEqual([
      ['sort-tabs-site', translate('paletteSortTabsSite')], ['sort-tabs-title', translate('paletteSortTabsTitle')], ['sort-tabs-recent', translate('paletteSortTabsRecent')],
    ]);
    await switcher.runAction(actions.find((action) => action.id === 'sort-tabs-title'));
    await waitFor(() => order()[0] === 'A');
    expect(switcher.state.palette).toBe(null);
  });

  it('the palette offers no sort for a window of one tab (besides pinned ones)', async () => {
    const switcher = await boot({ tabs: [{ ...page('P'), pinned: true }, page('A')] });
    switcher.openPalette();
    expect(switcher.state.palette.items.some((item) => item.kind === 'action' && item.action.id.startsWith('sort-tabs-'))).toBe(false);
  });
});

describe('each site\'s tabs in a tab group', () => {
  const SITES = () => [
    page('Solo'),
    { title: 'Doc 1', url: 'https://docs.example/1' },
    { title: 'Repo', url: 'https://github.com/acme/api/pulls' },
    { title: 'Doc 2', url: 'https://docs.example/2' },
    { title: 'Repo files', url: 'https://github.com/acme/api/tree/main' },
    { title: 'Pinned doc', url: 'https://docs.example/3', pinned: true },
    { title: 'Grouped doc', url: 'https://docs.example/4', groupId: 9 },
  ];
  const groups = { beforeImport: () => { chrome._addGroup({ id: 9, title: 'Elsewhere', color: 'blue', windowId: 1 }); } };

  it('sites with two or more tabs outside groups (not pinned) get a group each, named after the site, in colours not used yet; Undo takes them out', async () => {
    const switcher = await boot({ tabs: SITES(), ...groups });
    await switcher.groupWindowSites(1);
    const made = chrome._data.groups.filter((group) => group.id !== 9);
    expect(made.map((group) => group.title)).toEqual(['docs.example', 'acme/api']);
    expect(made.every((group) => group.color !== 'blue' && group.color !== 'grey')).toBe(true);
    expect(new Set(made.map((group) => group.color)).size).toBe(2);
    const groupOf = (title) => chrome._data.groups.find((group) => group.id === live(tabByTitle(switcher, title).id).groupId)?.title;
    expect(['Doc 1', 'Doc 2', 'Repo', 'Repo files', 'Solo', 'Pinned doc', 'Grouped doc'].map(groupOf)).toEqual(['docs.example', 'docs.example', 'acme/api', 'acme/api', undefined, undefined, 'Elsewhere']);
    expect(toastText()).toBe(translate('groupSitesDone', { count: 2 }));
    toastButton().click();
    await waitFor(() => chrome._data.groups.length === 1);
    expect(['Doc 1', 'Doc 2', 'Repo', 'Repo files'].map(groupOf)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('a group of that name in the window takes its tabs', async () => {
    const switcher = await boot({ tabs: [{ title: 'Doc 1', url: 'https://docs.example/1' }, { title: 'Doc 2', url: 'https://docs.example/2' }], beforeImport: () => { chrome._addGroup({ id: 4, title: 'docs.example', color: 'green', windowId: 1 }); } });
    await switcher.groupWindowSites(1);
    expect(chrome.tabs.group).toHaveBeenCalledWith({ tabIds: [1, 2], groupId: 4 });
    expect(chrome._data.groups).toHaveLength(1);
  });

  it('none to group: a note says so', async () => {
    const switcher = await boot({ tabs: ABCD() });
    await switcher.groupWindowSites(1);
    expect(toastText()).toBe(translate('groupSitesNone'));
    expect(chrome.tabs.group).not.toHaveBeenCalled();
  });

  it('the palette offers it only when some site has such tabs, naming them', async () => {
    const switcher = await boot({ tabs: SITES(), ...groups });
    switcher.openPalette();
    const action = switcher.state.palette.items.find((item) => item.kind === 'action' && item.action.id === 'group-sites').action;
    expect(action.title()).toBe(translate('groupSites'));
    expect(action.subtitle()).toBe('docs.example, acme/api');
  });

  it('siteClusters leaves out pinned, grouped and non-web tabs, and sites of one tab', async () => {
    const switcher = await boot({ tabs: [...SITES(), { title: 'Settings', url: 'chrome://settings/' }, { title: 'More settings', url: 'chrome://settings/x' }], ...groups });
    expect(switcher.siteClusters(switcher.state.tabs).map((cluster) => [cluster.name, cluster.tabs.length])).toEqual(expect.arrayContaining([['docs.example', 2], ['acme/api', 2]]));
    expect(switcher.siteClusters(switcher.state.tabs)).toHaveLength(2);
  });
});

describe('copying the links of many tabs', () => {
  const twoWindows = () => boot({ tabs: ABCD(), beforeImport: () => { chrome._addWindow({ id: 2 }); chrome._addTab({ windowId: 2, ...page('X') }); chrome._addTab({ windowId: 2, ...page('Y') }); } });

  it('this window\'s, in the tab strip\'s order: plain, or as Markdown', async () => {
    const switcher = await boot({ tabs: ABCD() });
    await switcher.copyWindowLinks(1, 'plain');
    expect(clipboard.writeText).toHaveBeenLastCalledWith(['a', 'b', 'c', 'd'].map((x) => `https://${x}.example/`).join('\n'));
    expect(toastText()).toBe(translate('copiedCount', { count: 4 }));
    await switcher.copyWindowLinks(1, 'markdown');
    expect(clipboard.writeText).toHaveBeenLastCalledWith('- [A](https://a.example/)\n- [B](https://b.example/)\n- [C](https://c.example/)\n- [D](https://d.example/)');
  });

  it('every window\'s: this one first, a blank line between windows, Windowful tabs\' own pages left out', async () => {
    const switcher = await twoWindows();
    chrome._addTab({ windowId: 2, title: 'Own', url: chrome.runtime.getURL('markup/switcher.html') });
    await switcher.copyAllLinks();
    expect(clipboard.writeText).toHaveBeenLastCalledWith('https://a.example/\nhttps://b.example/\nhttps://c.example/\nhttps://d.example/\n\nhttps://x.example/\nhttps://y.example/');
    expect(toastText()).toBe(translate('copiedCount', { count: 6 }));
  });

  it('the palette: this window\'s links or Markdown (the palette stays), and every window\'s when there are others', async () => {
    const switcher = await twoWindows();
    switcher.openPalette();
    const action = (id) => switcher.state.palette.items.find((item) => item.kind === 'action' && item.action.id === id)?.action;
    expect(action('copy-all-links').subtitle()).toBe(translate('windowsCount', { count: 2 }));
    await switcher.runAction(action('copy-window-links'));
    expect(clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(switcher.state.palette).not.toBe(null);
    await switcher.runAction(action('copy-window-markdown'));
    expect(clipboard.writeText.mock.calls[1][0]).toMatch(/^- \[A\]/);
  });

  it('the palette offers every window\'s links only when there are other windows', async () => {
    const switcher = await boot({ tabs: ABCD() });
    switcher.openPalette();
    expect(switcher.state.palette.items.some((item) => item.kind === 'action' && item.action.id === 'copy-all-links')).toBe(false);
  });
});
