// Workspaces in the switcher: their buttons (All, each one with its icon, name and how many of its tabs are open, a closed
// one dimmed, the ⋯ of the one in use, +), switching (a press, Ctrl+press, Alt+Shift+digit, Alt+Shift+`, the palette),
// which open tabs are in one (the background keeps which tab is whose), what a workspace with no tab here shows; and a
// launch that starts with words in the search box (Alt+Shift+F on a page).
import { describe, it, expect } from 'vitest';
import { key, waitFor, tick } from '../helpers/switcher.js';
import { boot as quietBoot, closedMessage, toastText } from '../helpers/quiet-boot.js';
import { byTestId, allByTestId, openCards, titleOf } from '../helpers/switcher-ui.js';
import { TABS, SHOP, WRIKE, DOCS, tab, member, withWorkspaces, workspaceMessages, lastWorkspaceMessage, answering } from '../helpers/workspaces.js';
import { translate } from '../../utils/translations.js';
import { KEY } from '../../utils/constants.js';
import { getWorkspaces } from '../../utils/workspaces.js';

const chipNames = () => allByTestId('workspace-chip-name').map((x) => x.textContent);
const shown = () => openCards().map(titleOf).sort();
const finished = () => !!closedMessage();
const chip = (name) => allByTestId('workspace-chip').find((x) => byTestId('workspace-chip-name', x).textContent === name);

describe('the workspaces’ buttons', () => {
  it('with none yet: only a small "+ Workspace"', async () => {
    await quietBoot({ tabs: TABS() });
    expect(allByTestId('workspace-chip')).toEqual([]);
    expect(byTestId('workspace-all').hidden).toBe(true);
    expect(byTestId('workspace-strip').hidden).toBe(true);
    expect(byTestId('workspace-list').hidden).toBe(true);
    expect(byTestId('workspace-new-label').textContent).toBe(translate('workspaceFirst'));
  });

  it('All, then each with its colour, icon, name and how many of its tabs are open; the one in use pressed (its ⋯ beside it), only its tabs shown', async () => {
    await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    expect(chipNames()).toEqual(['Shop', 'Wrike', 'Docs']);
    expect(byTestId('workspace-chip-icon', chip('Shop')).textContent).toBe('🛒');
    expect(allByTestId('workspace-dot').map((x) => x.dataset.groupColor)).toEqual(['green', 'red', 'blue']);
    expect(allByTestId('workspace-count').map((x) => x.textContent)).toEqual(['2', '1', '2']); // (Docs: closed, the 2 tabs it keeps)
    expect(allByTestId('workspace-chip').map((x) => x.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    expect(byTestId('workspace-all').getAttribute('aria-pressed')).toBe('false');
    expect(byTestId('workspace-more').previousElementSibling).toBe(chip('Shop'));
    expect(shown()).toEqual(['Shop PR', 'Shop build']);
  });

  it('a closed one looks it (dimmed), and its tooltip and name for screen readers say how many tabs are open, its key and what a press (or Ctrl+press) does', async () => {
    await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces(null, [SHOP, DOCS, { id: 'bare', name: 'Bare', color: 'grey' }]) });
    expect(allByTestId('workspace-chip').map((x) => x.classList.contains('dormant'))).toEqual([false, true, true]);
    const shopState = translate('workspaceSummary', { state: 'open', open: 2, total: 4 });
    expect(chip('Shop').getAttribute('aria-label')).toBe(translate('workspaceChipAria', { name: '🛒 Shop', summary: shopState }));
    expect(chip('Shop').title.split('\n')).toEqual(['🛒 Shop', shopState, translate('workspaceChipKey', { key: 'Alt+Shift+1' }), translate('workspaceChipHint', { state: 'open', key: 'Ctrl' })]);
    expect(chip('Docs').title.split('\n')[1]).toBe(translate('workspaceSummary', { state: 'closed', open: 0, total: 2 }));
    expect(chip('Bare').title.split('\n')[1]).toBe(translate('workspaceSummary', { state: 'empty', open: 0, total: 0 }));
    // Ctrl+click opens a new window only for a closed one: only its tooltip says so (an open one's tabs are somewhere, an
    // empty one has none).
    expect(chip('Docs').title.split('\n').at(-1)).toBe(translate('workspaceChipHint', { state: 'closed', key: 'Ctrl' }));
    expect(chip('Docs').title).toContain('Ctrl+');
    expect([chip('Shop').title, chip('Bare').title].some((title) => title.includes('Ctrl+'))).toBe(false);
    expect(chip('Bare').title.split('\n').at(-1)).toBe(translate('workspaceChipHint', { state: 'open', key: 'Ctrl' }));
    expect(byTestId('workspace-count', chip('Bare'))).toBe(null); // (nothing to count)
  });

  it('a press on an open one shows only its tabs, and the background keeps it the one in use (it does what leaving the one before does)', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces() });
    expect(shown()).toHaveLength(5);
    chip('Wrike').click();
    expect(shown()).toEqual(['Task']);
    expect(lastWorkspaceMessage()).toEqual({ action: 'switch', id: 'wrike', focus: false });
    byTestId('workspace-all').click();
    expect(shown()).toHaveLength(5);
    expect(switcher.state.workspace).toBe(null);
    expect(lastWorkspaceMessage()).toEqual({ action: 'leave' });
    expect(finished()).toBe(false);
  });

  it('a closed one: the background opens its tabs (or shows its tab elsewhere), and Windowful tabs closes on them', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces() });
    answering({ ok: true, name: 'Docs', opened: 2, tabId: 42, state: 'opened' });
    chip('Docs').click();
    await waitFor(() => finished());
    expect(workspaceMessages()).toEqual([{ action: 'switch', id: 'docs', sourceTabId: switcher.CONTEXT.sourceTab, windowId: switcher.CONTEXT.sourceWindow }]);
    expect(closedMessage().reason).toBe('switch');
  });

  it('a closed one whose rules take in an open tab (the pinned ones) is closed all the same: dimmed, counting the tabs it keeps; a press opens them', async () => {
    const switcher = await quietBoot({ tabs: [...TABS(), tab('Mail', 'https://mail.example/', { pinned: true })], beforeImport: withWorkspaces(null, [SHOP, WRIKE, { ...DOCS, pinned: true }]) });
    expect(chip('Docs').classList.contains('dormant')).toBe(true);
    expect(byTestId('workspace-count', chip('Docs')).textContent).toBe('2');
    expect(chip('Docs').title.split('\n')[1]).toBe(translate('workspaceSummary', { state: 'closed', open: 0, total: 2 }));
    expect(chip('Wrike').classList.contains('dormant')).toBe(false); // (rules only: what they take in is what it has)
    answering({ ok: true, name: 'Docs', opened: 2, tabId: 42, state: 'opened' });
    chip('Docs').click();
    await waitFor(() => finished());
    expect(workspaceMessages()).toEqual([{ action: 'switch', id: 'docs', sourceTabId: switcher.CONTEXT.sourceTab, windowId: switcher.CONTEXT.sourceWindow }]);
  });

  it('Ctrl+press (or Shift+press) on a closed one opens its tabs in a new window', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces() });
    answering({ ok: true, name: 'Docs', opened: 2, tabId: 42, state: 'opened' });
    chip('Docs').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    await waitFor(() => finished());
    expect(workspaceMessages()).toEqual([{ action: 'switch', id: 'docs', sourceTabId: switcher.CONTEXT.sourceTab, windowId: switcher.CONTEXT.sourceWindow, where: 'new' }]);
  });

  it('…and on an open one, whose tabs are here: as a press', async () => {
    await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces() });
    chip('Shop').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    expect(shown()).toEqual(['Shop PR', 'Shop build']);
    expect(lastWorkspaceMessage()).toEqual({ action: 'switch', id: 'shop', focus: false });
  });

  it('one with no tab at all: nothing to open, so it is in use here and says how to give it tabs, with buttons for this tab and this window’s', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces(null, [SHOP, { id: 'bare', name: 'Bare', color: 'grey', icon: '📦' }]) });
    answering({ ok: true, name: 'Bare', opened: 0, state: 'empty' });
    await switcher.switchWorkspace('bare');
    expect(finished()).toBe(false);
    expect(switcher.state.workspace).toBe('bare');
    expect(openCards()).toEqual([]);
    expect(byTestId('open-empty').hidden).toBe(true);
    expect(byTestId('workspace-empty').hidden).toBe(false);
    expect(byTestId('workspace-empty-title').textContent).toBe(translate('workspaceEmpty', { name: '📦 Bare' }));
    expect(byTestId('workspace-empty-how').textContent).toBe(translate('workspaceEmptyHow'));
    expect(byTestId('workspace-empty-add-window-label').textContent).toBe(translate('workspaceAddWindowTabs', { count: 5 }));
    expect(switcher.elements.live.textContent).toBe(translate('workspaceEntered', { name: '📦 Bare', tabs: translate('tabs', { count: 0 }) }));
    answering({ ok: true, added: 1, kept: 0, skipped: 0, addedIds: ['x'] });
    byTestId('workspace-empty-add-tab').click(); // (the tab Windowful tabs was opened over)
    await waitFor(() => workspaceMessages().some((message) => message.action === 'add'));
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'bare', tabIds: [switcher.CONTEXT.sourceTab], pages: [] });
    await waitFor(() => toastText() === translate('workspaceAdded', { count: 1, name: '📦 Bare' }));
  });

  it('…a page Windowful tabs is over that can’t be a workspace’s gets no button; a window of one tab, no window button', async () => {
    await quietBoot({ tabs: [tab('Settings', 'chrome://settings/'), tab('Start', 'https://start.example/')], beforeImport: withWorkspaces('bare', [{ id: 'bare', name: 'Bare' }]) });
    expect(byTestId('workspace-empty-add-tab')).toBe(null);
    expect(byTestId('workspace-empty-add-window')).toBe(null);
    expect(byTestId('workspace-empty-buttons')).toBe(null);
  });

  // Docs' two tabs open in window 2 (only this window's tabs show: Settings), and a tab there that is in no workspace.
  const docsElsewhere = (...pages) => async () => {
    await withWorkspaces('docs')();
    const other = chrome._addWindow({ id: 2 });
    for (const [url, title] of pages) chrome._addTab({ windowId: other.id, url, title });
    chrome._addTab({ windowId: other.id, url: 'https://elsewhere.example/', title: 'Elsewhere' });
  };
  it('its view shows its tabs in the other windows too (only this window’s show otherwise), tagged with their window; choosing one goes there', async () => {
    const switcher = await quietBoot({ tabs: TABS(), preferences: { allWindows: false }, beforeImport: docsElsewhere(['https://docs.example/start', 'Docs start'], ['https://docs.example/faq', 'FAQ']) });
    expect(switcher.state.workspaceOthers.map((x) => x.title).sort()).toEqual(['Docs start', 'Elsewhere', 'FAQ']);
    expect(shown()).toEqual(['Docs start', 'FAQ']);
    expect(openCards().map((card) => byTestId('card-window-tag', card).textContent)).toEqual([translate('windowCount', { number: 2 }), translate('windowCount', { number: 2 })]);
    expect(allByTestId('card-member')).toEqual([]); // (open, elsewhere: not closed ones)
    expect(byTestId('open-empty').hidden).toBe(true);
    expect(byTestId('count').textContent).toBe(translate('tabs', { count: 2 }));
    expect(chip('Docs').classList.contains('dormant')).toBe(false);
    // All tabs: this window's only, as Settings say.
    byTestId('workspace-all').click();
    expect(shown()).toEqual(TABS().map((x) => x.title).sort());
    expect(byTestId('card-window-tag')).toBe(null);
    // A press on its button only shows them (they are open): Windowful tabs stays.
    chip('Docs').click();
    expect(lastWorkspaceMessage()).toEqual({ action: 'switch', id: 'docs', focus: false });
    expect(shown()).toEqual(['Docs start', 'FAQ']);
    expect(finished()).toBe(false);
    const faq = switcher.state.entries.findIndex((entry) => entry.tab && entry.tab.title === 'FAQ');
    await switcher.choose(faq);
    expect(chrome.windows.update).toHaveBeenCalledWith(2, { focused: true });
    expect(closedMessage().reason).toBe('switch');
  });

  it('…some of them in another window, the others closed: the open ones (tagged) then the closed ones, as its button says', async () => {
    const switcher = await quietBoot({ tabs: TABS(), preferences: { allWindows: false }, beforeImport: docsElsewhere(['https://docs.example/start', 'Docs start']) });
    expect(shown()).toEqual(['Docs start']);
    expect(allByTestId('card-member').map(titleOf)).toEqual(['FAQ']);
    expect(byTestId('open-empty').hidden).toBe(true);
    expect(chip('Docs').getAttribute('aria-label')).toBe(translate('workspaceChipAria', { name: 'Docs', summary: translate('workspaceSummary', { state: 'open', open: 1, total: 2 }) }));
    expect(switcher.state.workspace).toBe('docs');
  });

  it('…their previews, as this window’s tabs’ (read once the first cards are drawn); ticked, closed and drawn like them', async () => {
    const shot = { img: 'data:image/jpeg;base64,AAAA', t: Date.now() };
    const switcher = await quietBoot({
      tabs: TABS(), preferences: { allWindows: false },
      beforeImport: async () => { await docsElsewhere(['https://docs.example/start', 'Docs start'], ['https://docs.example/faq', 'FAQ'])(); await chrome.storage.local.set({ 'pv:https://docs.example/start': shot }); },
    });
    await waitFor(() => !!byTestId('card-preview', openCards().find((card) => titleOf(card) === 'Docs start')));
    const start = switcher.state.workspaceOthers.find((x) => x.title === 'Docs start');
    expect(switcher.state.previews[start.id]).toEqual(shot);
    switcher.pick(switcher.state.entries.find((entry) => entry.tab && entry.tab.id === start.id));
    expect(switcher.targets().map((x) => x.title)).toEqual(['Docs start']);
    expect(switcher.state.picked.has(start.id)).toBe(true);
    await chrome.tabs.remove(start.id); // (closed elsewhere: its card goes)
    await waitFor(() => shown().length === 1);
    expect(shown()).toEqual(['FAQ']);
    expect(switcher.state.picked.size).toBe(0);
    expect(allByTestId('card-member').map(titleOf)).toEqual(['Docs start']); // (a closed one of it now)
  });

  it('…with all windows shown and one window picked in the list, only that window’s (as the list says)', async () => {
    const switcher = await quietBoot({ tabs: TABS(), preferences: { allWindows: true }, beforeImport: docsElsewhere(['https://docs.example/start', 'Docs start']) });
    expect(switcher.state.workspaceOthers).toEqual([]);
    expect(shown()).toEqual(['Docs start']); // (all windows: its tab in window 2 is one of them)
    switcher.setScope(1);
    expect(shown()).toEqual([]);
    expect(byTestId('open-empty').textContent).toBe(translate('workspaceSomeElsewhere', { name: 'Docs' }));
  });

  it('Alt+Shift+digit switches to the workspace with that key, Alt+Shift+0 to all tabs; a key no one has says so', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces() });
    key('1', { code: 'Digit1', altKey: true, shiftKey: true });
    expect(switcher.state.workspace).toBe('shop');
    key('2', { code: 'Digit2', altKey: true, shiftKey: true });
    expect(shown()).toEqual(['Task']);
    key('0', { code: 'Digit0', altKey: true, shiftKey: true });
    expect(switcher.state.workspace).toBe(null);
    key('7', { code: 'Digit7', altKey: true, shiftKey: true });
    expect(toastText()).toContain(translate('pageToastNoWorkspace', { key: '7' }));
  });

  it('Alt+Shift+` goes back to the one in use before (back and forth), from the only one to all tabs; with none, says so', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop', undefined, 'wrike') });
    expect(switcher.state.workspaceLast).toBe('wrike');
    key('~', { code: 'Backquote', altKey: true, shiftKey: true });
    expect(switcher.state.workspace).toBe('wrike');
    key('~', { code: 'Backquote', altKey: true, shiftKey: true });
    expect(switcher.state.workspace).toBe('shop');
    expect(workspaceMessages().map((message) => message.id)).toEqual(['wrike', 'shop']);
    switcher.state.workspaceLast = null;
    key('~', { code: 'Backquote', altKey: true, shiftKey: true });
    expect(switcher.state.workspace).toBe(null);
    key('~', { code: 'Backquote', altKey: true, shiftKey: true });
    expect(switcher.state.workspace).toBe('shop'); // (all tabs was "the one before": Shop is now)
    switcher.state.workspace = null;
    switcher.state.workspaceLast = null;
    key('~', { code: 'Backquote', altKey: true, shiftKey: true });
    expect(toastText()).toBe(translate('pageToastNoPreviousWorkspace'));
  });

  it('the palette switches to each one, back to all tabs and to the one before; makes one, saves the window as one, adds the tab to one, closes the one in use, opens its closed tabs', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop', undefined, 'docs') });
    const ids = switcher.paletteActions().map((action) => action.id);
    expect(ids).toEqual(expect.arrayContaining(['workspace-wrike', 'workspace-docs', 'workspace-all', 'workspace-previous', 'workspace-new', 'workspace-save-window', 'workspace-add', 'workspace-close', 'workspace-open-closed']));
    expect(ids).not.toContain('workspace-shop'); // (in use)
    const action = (id) => switcher.paletteActions().find((x) => x.id === id);
    expect(action('workspace-previous').title()).toBe(translate('paletteWorkspacePrevious', { name: 'Docs' }));
    expect(action('workspace-close').title()).toBe(translate('paletteWorkspaceClose', { name: '🛒 Shop' }));
    expect(action('workspace-open-closed').subtitle()).toBe(translate('tabs', { count: 2 }));
    expect(action('workspace-save-window').subtitle()).toBe(translate('tabs', { count: 5 }));
  });

  it('…with none in use: none to close, none of whose closed tabs to open', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces() });
    const ids = switcher.paletteActions().map((action) => action.id);
    expect(ids).not.toContain('workspace-close');
    expect(ids).not.toContain('workspace-open-closed');
    expect(ids).not.toContain('workspace-previous');
  });
});

describe('which tabs are in one (the background keeps which tab is which workspace’s)', () => {
  // Docs' tabs: one at its start page's address, one bound to its FAQ (it went to another page since), one joined to it.
  const DOCS_TABS = () => [...TABS(), tab('Start', 'https://docs.example/start'), tab('Moved FAQ', 'https://elsewhere.example/'), tab('Joined', 'https://joined.example/')];
  const bound = () => chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { 7: { docs: 'faq' }, 8: { docs: '' }, 99: { docs: 'start' } } });

  it('its tabs (at their addresses, or bound to them), the joined ones and those its rules take in are shown, and counted on its button', async () => {
    await quietBoot({ tabs: DOCS_TABS(), beforeImport: async () => { await withWorkspaces('docs', [SHOP, { ...DOCS, sites: ['news.example'] }])(); await bound(); } });
    expect(shown()).toEqual(['Joined', 'Moved FAQ', 'News', 'Start']);
    expect(allByTestId('workspace-count').map((x) => x.textContent)).toEqual(['2', '4']);
  });

  it('the background binds a tab, or another one is in use, while it is open: drawn again', async () => {
    const switcher = await quietBoot({ tabs: DOCS_TABS(), beforeImport: withWorkspaces('docs', [SHOP, DOCS]) });
    expect(shown()).toEqual(['Start']);
    expect(allByTestId('card-member').map(titleOf)).toEqual(['FAQ']);
    await bound();
    await waitFor(() => shown().length === 3);
    expect(shown()).toEqual(['Joined', 'Moved FAQ', 'Start']);
    expect(allByTestId('card-member')).toEqual([]); // (its FAQ is open now: the moved tab)
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP, DOCS], current: 'shop', last: 'docs' } }); // (you went to a Shop tab)
    await waitFor(() => switcher.state.workspace === 'shop');
    expect(shown()).toEqual(['Shop PR', 'Shop build']);
    expect(switcher.state.workspaceLast).toBe('docs');
  });

  it('the one asked for stays shown until the background has it in use (other changes can be read first)', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    chip('Wrike').click();
    expect(switcher.state.workspace).toBe('wrike');
    expect(switcher.state.workspaceLast).toBe('shop');
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { 1: { shop: '' } } }); // (read before Wrike is in use)
    await tick(80);
    expect(switcher.state.workspace).toBe('wrike');
    expect(switcher.state.workspaceLast).toBe('shop'); // (not the stored one: the one left here)
    expect(switcher.workspaceInUse({ list: switcher.state.workspaces, current: 'wrike' })).toBe('wrike'); // (in use now: nothing waits)
    expect(switcher.workspaceInUse({ list: switcher.state.workspaces, current: 'shop' })).toBe('shop');
  });

  it('worked out once for what is drawn from the same tabs, workspaces and groups (the other windows’ tabs too)', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    const index = switcher.workspaceMembership();
    switcher.refresh();
    expect(switcher.workspaceMembership()).toBe(index);
    switcher.state.tabs = switcher.state.tabs.slice(1);
    expect(switcher.workspaceMembership()).not.toBe(index);
    const again = switcher.workspaceMembership();
    switcher.state.workspaceOthers = [];
    expect(switcher.workspaceMembership()).not.toBe(again);
  });

  it('the other windows’ tabs are read only while only this window’s show and there are workspaces; one closing there is drawn at once', async () => {
    const switcher = await quietBoot({
      tabs: TABS(), beforeImport: async () => { await withWorkspaces('shop')(); const other = chrome._addWindow({ id: 2 }); chrome._addTab({ windowId: other.id, url: 'https://board.example/shop', title: 'Board' }); },
    });
    expect(switcher.state.workspaceOthers.map((x) => x.title)).toEqual(['Board']);
    expect(allByTestId('card-member').map(titleOf)).toEqual(['Shop wiki']); // (Board is open, in window 2)
    const board = chrome._data.tabs.find((x) => x.title === 'Board');
    await chrome.tabs.remove(board.id);
    await waitFor(() => allByTestId('card-member').length === 2);
    expect(allByTestId('card-member').map(titleOf)).toEqual(['Board', 'Shop wiki']);
  });

  it('…none read with all windows shown, or without workspaces', async () => {
    const all = await quietBoot({ tabs: TABS(), preferences: { allWindows: true }, beforeImport: async () => { await withWorkspaces('shop')(); chrome._addTab({ windowId: chrome._addWindow({ id: 2 }).id, url: 'https://x.example/' }); } });
    expect(all.state.workspaceOthers).toEqual([]);
    expect(all.state.tabs).toHaveLength(6);
    const none = await quietBoot({ tabs: TABS() });
    expect(none.state.workspaceOthers).toEqual([]);
  });

  // Board open in window 2, and what the shortcuts on pages read of the workspaces (KEY.WORKSPACE_KEYS).
  const withBoard = (digits) => async () => {
    await withWorkspaces('shop')();
    await chrome.storage.local.set({ [KEY.WORKSPACE_KEYS]: { digits, previous: false } });
    chrome._addTab({ windowId: chrome._addWindow({ id: 2 }).id, url: 'https://board.example/shop', title: 'Board' });
  };
  it('…asked for with this window’s, in one question, as soon as that small summary says there are workspaces (not once they are read)', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withBoard([0, 1, 2, 3]) });
    // Storage as it is, but the workspaces' read (a big one) held until released.
    const data = chrome.storage.local._data;
    let release = null;
    const held = new Promise((resolve) => { release = resolve; });
    chrome.storage.local.get.mockImplementation(async (keys) => {
      const wanted = keys === null || keys === undefined ? [...data.keys()] : typeof keys === 'object' && !Array.isArray(keys) ? Object.keys(keys) : [].concat(keys);
      if (wanted.includes(KEY.WORKSPACES)) await held;
      return Object.fromEntries(wanted.filter((name) => data.has(name) || (keys && typeof keys === 'object' && !Array.isArray(keys))).map((name) => [name, data.has(name) ? structuredClone(data.get(name)) : keys[name]]));
    });
    chrome.tabs.query.mockClear();
    const loading = switcher.load();
    await waitFor(() => chrome.tabs.query.mock.calls.length > 0);
    expect(chrome.tabs.query.mock.calls).toEqual([[{ windowType: 'normal' }]]);
    release();
    await loading;
    expect(chrome.tabs.query).toHaveBeenCalledTimes(1);
    expect(switcher.state.tabs.map((x) => x.title).sort()).toEqual(TABS().map((x) => x.title).sort()); // (this window's)
    expect(switcher.state.workspaceOthers.map((x) => x.title)).toEqual(['Board']);
  });

  it('…and once they are read when it says there are none while there are (a change on its way)', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withBoard([]) });
    expect(switcher.state.workspaceOthers.map((x) => x.title)).toEqual(['Board']);
    expect(allByTestId('card-member').map(titleOf)).toEqual(['Shop wiki']);
  });
});

describe('a launch with words for the search box', () => {
  it('opens with them typed, and their results shown (Alt+Shift+F on a page: its site’s tabs)', async () => {
    const switcher = await quietBoot({ tabs: TABS(), context: { direction: 0, query: 'site:dev.azure.com/contoso/shop' } });
    await tick(150);
    expect(byTestId('search').value).toBe('site:dev.azure.com/contoso/shop');
    expect(switcher.state.dropdown.items.map((row) => row.entry.tab.title).sort()).toEqual(['Shop PR', 'Shop build']);
  });
});

describe('what the background is told to do, read back', () => {
  it('a workspace made and changed by the switcher is the stored one', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces(null, [SHOP]) });
    await switcher.changeWorkspaces(({ list, current }) => ({ list: list.map((x) => ({ ...x, name: 'Shop team' })), current }));
    expect((await getWorkspaces()).list[0]).toMatchObject({ name: 'Shop team', tabs: SHOP.tabs.map(({ id, url }) => expect.objectContaining({ id, url })) });
    expect(chipNames()).toEqual(['Shop team']);
  });

  it('the members of one are in its order, its closed ones too', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop', [{ ...SHOP, tabs: [member('wiki', 'https://wiki.example/shop', 'Shop wiki'), ...SHOP.tabs.filter((x) => x.id !== 'wiki')] }]) });
    expect(switcher.state.entries.filter((entry) => entry.kind === 'member').map((entry) => entry.member.id)).toEqual(['wiki', 'board']);
  });
});
