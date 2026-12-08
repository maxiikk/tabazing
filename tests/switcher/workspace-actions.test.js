// What can be done with workspaces from the switcher: tabs added to one (Alt+A and its digits, a card's menu, the ticked tabs'
// More, cards dropped on a workspace's button), a workspace's own menu (right-click, its ⋯, Shift+F10: open, close, sleep,
// copy, move, duplicate, delete, each with Undo where it changes something), and making one (+: of the selected tabs, of this
// window's, of the tab group shown, or empty; then its name, icon and colour).
import { describe, it, expect, vi } from 'vitest';
import { key, waitFor, tick } from '../helpers/switcher.js';
import { boot, closedMessage, toastText, toastButton } from '../helpers/quiet-boot.js';
import { byTestId, allByTestId, openCards, titleOf } from '../helpers/switcher-ui.js';
import { TABS, SHOP, WRIKE, DOCS, PR, BUILD, BOARD, WIKI, tab, member, withWorkspaces, workspaceMessages, lastWorkspaceMessage, answering, realBackground } from '../helpers/workspaces.js';
import { menuLabels, menuItem, openSubmenu, topMenu } from '../helpers/menus.js';
import { translate } from '../../utils/translations.js';
import { getWorkspaces, getWorkspacePending } from '../../utils/workspaces.js';
import { KEY, LIMITS } from '../../utils/constants.js';

const chip = (name) => allByTestId('workspace-chip').find((x) => byTestId('workspace-chip-name', x).textContent === name);
const card = (title) => openCards().find((x) => titleOf(x) === title);
const selectCard = (switcher, title) => switcher.select(switcher.state.entries.findIndex((entry) => entry.tab && entry.tab.title === title));
const stored = async (id) => (await getWorkspaces()).list.find((x) => x.id === id);
const finished = () => !!closedMessage();
const rightClick = (node) => node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
const type = (text) => { const box = byTestId('search'); box.value = text; box.dispatchEvent(new Event('input')); };
const dragEvent = (type, { types = [], data = {} } = {}) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { types, setData: vi.fn(), getData: (format) => data[format] || '', effectAllowed: '', dropEffect: '' } });
  return event;
};
// Drag `from` (a card) and drop it on `to`; the dragover event, to see whether `to` took it.
function dragTo(from, to) {
  from.dispatchEvent(dragEvent('dragstart'));
  const over = dragEvent('dragover');
  to.dispatchEvent(over);
  if (over.defaultPrevented) to.dispatchEvent(dragEvent('drop'));
  from.dispatchEvent(dragEvent('dragend'));
  return over;
}

describe('adding tabs to a workspace', () => {
  it('Alt+A: a menu of the workspaces (their colours, their digits pick them) and a new one; into the one picked, said, with Undo', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await realBackground();
    selectCard(switcher, 'News');
    key('a', { code: 'KeyA', altKey: true });
    expect(menuLabels()).toEqual(['🛒 Shop', 'Wrike', 'Docs', translate('workspaceNewWith', { count: 1 })]);
    expect(allByTestId('menu-item-key').map((x) => x.textContent)).toEqual(['1', '2', '3']);
    expect(allByTestId('menu-item')[0].getAttribute('aria-keyshortcuts')).toBe('1');
    key('3', { code: 'Digit3', altKey: true, target: document.activeElement }); // (Alt still held)
    await waitFor(() => toastText() === translate('workspaceAdded', { count: 1, name: 'Docs' }));
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'docs', tabIds: [switcher.state.tabs.find((x) => x.title === 'News').id], pages: [] });
    expect((await stored('docs')).tabs.map((x) => x.url)).toEqual(['https://docs.example/start', 'https://docs.example/faq', 'https://news.example/']);
    expect(switcher.state.entries.find((entry) => entry.tab && entry.tab.title === 'News')).toBeTruthy(); // (no workspace in use: all tabs still show)
    toastButton().click();
    await waitFor(async () => (await stored('docs')).tabs.length === 2);
  });

  it('…the ticked tabs, all of them; ones it has already: "Already in"', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await realBackground();
    const tick = (title) => switcher.pick(switcher.state.entries.find((entry) => entry.tab && entry.tab.title === title));
    tick('Start');
    tick('News');
    key('a', { code: 'KeyA', altKey: true });
    expect(menuLabels().at(-1)).toBe(translate('workspaceNewWith', { count: 2 }));
    expect(allByTestId('menu-item').map((x) => x.getAttribute('role'))).toEqual(['menuitem', 'menuitem', 'menuitem', 'menuitem']); // (several: nothing to tick)
    menuItem('🛒 Shop').click();
    await waitFor(() => toastText() === translate('workspaceAdded', { count: 2, name: '🛒 Shop' }));
    expect(switcher.state.picked.size).toBe(0);
    tick('Shop PR');
    tick('Shop build');
    key('a', { code: 'KeyA', altKey: true });
    menuItem('🛒 Shop').click();
    await waitFor(() => toastText() === translate('workspaceAdded', { count: 0, name: '🛒 Shop' }));
    expect(byTestId('toast-action')).toBe(null); // (nothing to undo)
  });

  it('…one tab: each workspace ticked when it is one of its tabs (as the browser’s own menu); a press adds it or takes it out, with Undo', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await realBackground();
    selectCard(switcher, 'Shop PR');
    key('a', { code: 'KeyA', altKey: true });
    const items = allByTestId('menu-item').slice(0, 3);
    expect(items.map((x) => [x.getAttribute('role'), x.getAttribute('aria-checked')])).toEqual([['menuitemcheckbox', 'true'], ['menuitemcheckbox', 'false'], ['menuitemcheckbox', 'false']]);
    expect(items.map((x) => !!byTestId('menu-item-check', x).querySelector('svg'))).toEqual([true, false, false]); // (a tick on the one it is in)
    expect(document.activeElement).toBe(items[0]);
    menuItem('🛒 Shop').click(); // (ticked: out of it)
    await waitFor(() => toastText() === translate('memberRemoved', { count: 1, name: '🛒 Shop' }));
    expect((await stored('shop')).tabs.map((x) => x.id)).toEqual(['build', 'board', 'wiki']);
    expect(switcher.state.tabs.some((x) => x.url === PR)).toBe(true); // (it stays open)
    key('z', { code: 'KeyZ', ctrlKey: true }); // (Undo: back in it, where it was)
    await waitFor(() => toastText() === translate('workspaceAdded', { count: 1, name: '🛒 Shop' }));
    expect((await stored('shop')).tabs.map((x) => x.id)).toEqual(['pr', 'build', 'board', 'wiki']);
    // A card's menu: the same, in "Add to workspace ▸".
    selectCard(switcher, 'Shop PR');
    key('F10', { shiftKey: true });
    await openSubmenu(translate('workspaceAddTo'));
    expect(allByTestId('menu-item', topMenu()).slice(0, 3).map((x) => x.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    menuItem('Docs').click(); // (not ticked: into it)
    await waitFor(() => toastText() === translate('workspaceAdded', { count: 1, name: 'Docs' }));
    expect((await stored('docs')).tabs.map((x) => x.url)).toContain(PR);
    expect((await stored('shop')).tabs.map((x) => x.url)).toContain(PR); // (in both now)
  });

  it('…a closed tab of one (its page): ticked in its workspace, out of it there', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    await realBackground();
    switcher.select(switcher.state.entries.findIndex((entry) => entry.kind === 'member' && entry.member.id === 'wiki'));
    key('a', { code: 'KeyA', altKey: true });
    expect(allByTestId('menu-item').slice(0, 3).map((x) => x.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    menuItem('🛒 Shop').click();
    await waitFor(() => allByTestId('card-member').length === 1);
    expect((await stored('shop')).tabs.map((x) => x.id)).toEqual(['pr', 'build', 'board']);
  });

  it('“Move to ▸ Workspace ▸” for one of a workspace’s own open tabs: into the other one, out of this one (it stays open), one Undo (Ctrl+Z too) for both', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    await realBackground();
    selectCard(switcher, 'Shop build');
    key('F10', { shiftKey: true });
    await openSubmenu(translate('tabMoveTo'));
    expect(menuLabels().at(-1)).toBe(translate('moveToWorkspace')); // (at the end, after the windows and Tab group ▸)
    const submenu = await openSubmenu(translate('moveToWorkspace'));
    expect(menuLabels()).toEqual(['Wrike', 'Docs']);
    expect(allByTestId('menu-item-key', submenu).map((x) => x.textContent)).toEqual(['2', '3']);
    menuItem('Docs').click();
    await waitFor(() => toastText() === translate('memberMoved', { name: 'Docs' }));
    expect(toastButton()).not.toBe(null);
    expect((await stored('shop')).tabs.map((x) => x.id)).toEqual(['pr', 'board', 'wiki']);
    expect((await stored('docs')).tabs.map((x) => x.url)).toEqual(['https://docs.example/start', 'https://docs.example/faq', BUILD]);
    const build = switcher.state.tabs.find((x) => x.url === BUILD);
    expect(switcher.state.tabs.some((x) => x.id === build.id)).toBe(true); // (still open)
    expect(openCards().map(titleOf)).toEqual(['Shop PR']); // (out of Shop's view)
    key('z', { code: 'KeyZ', ctrlKey: true });
    await waitFor(() => toastText() === translate('memberMoved', { name: '🛒 Shop' }));
    expect((await stored('docs')).tabs).toHaveLength(2);
    expect((await stored('shop')).tabs.map((x) => x.id)).toEqual(['pr', 'build', 'board', 'wiki']);
    expect(openCards().map(titleOf).sort()).toEqual(['Shop PR', 'Shop build']);
  });

  it('…outside a workspace’s view: from the only one it is one of; one of two has none (each can be ticked off instead), nor a tab of none, nor with one workspace only', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces(null, [SHOP, WRIKE, { ...DOCS, tabs: [...DOCS.tabs, { id: 'pr2', url: PR, title: 'PR', pinned: false, used: 0 }] }]) });
    const moveLabels = async (title) => {
      selectCard(switcher, title);
      key('F10', { shiftKey: true });
      await openSubmenu(translate('tabMoveTo'));
      const labels = menuLabels();
      key('Escape');
      key('Escape');
      return labels;
    };
    expect(await moveLabels('Shop build')).toContain(translate('moveToWorkspace'));
    selectCard(switcher, 'Shop build');
    key('F10', { shiftKey: true });
    await openSubmenu(translate('tabMoveTo'));
    await openSubmenu(translate('moveToWorkspace'));
    expect(menuLabels()).toEqual(['Wrike', 'Docs']); // (from Shop)
    key('Escape');
    key('Escape');
    key('Escape');
    expect(await moveLabels('Shop PR')).not.toContain(translate('moveToWorkspace')); // (Shop's and Docs')
    expect(await moveLabels('News')).not.toContain(translate('moveToWorkspace'));
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP], current: null, last: null } });
    await waitFor(() => allByTestId('workspace-chip').length === 1);
    expect(await moveLabels('Shop build')).not.toContain(translate('moveToWorkspace'));
  });

  it('…nothing that can be one (a browser page selected): says how', async () => {
    const switcher = await boot({ tabs: [tab('Settings', 'chrome://settings/'), ...TABS()], beforeImport: withWorkspaces() });
    selectCard(switcher, 'Settings');
    key('a', { code: 'KeyA', altKey: true });
    expect(byTestId('menu')).toBe(null);
    expect(toastText()).toBe(translate('workspaceNothingToAdd'));
  });

  it('…while the search’s results show, the result highlighted, never the card under them: a closed tab of a workspace, a recently closed page', async () => {
    chrome._data.closed = [{ lastModified: Math.floor(Date.now() / 1000) - 60, tab: { sessionId: 's1', url: 'https://gone.example/page', title: 'Gone page' } }];
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    answering({ ok: true, added: 1, kept: 0, skipped: 0, addedIds: ['x'] });
    selectCard(switcher, 'News');
    type('faq');
    await waitFor(() => allByTestId('dropdown-row-member').length === 1);
    expect(switcher.state.dropdown.items[switcher.state.dropdown.highlighted].kind).toBe('member');
    key('a', { code: 'KeyA', altKey: true });
    expect(menuLabels().at(-1)).toBe(translate('workspaceNewWith', { count: 1 }));
    menuItem('🛒 Shop').click();
    await waitFor(() => workspaceMessages().length === 1);
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'shop', tabIds: [], pages: [{ url: 'https://docs.example/faq', title: 'FAQ' }] });
    type('gone page');
    await waitFor(() => switcher.state.dropdown.items.some((row) => row.kind === 'closed'));
    switcher.state.dropdown.highlighted = switcher.state.dropdown.items.findIndex((row) => row.kind === 'closed');
    rightClick(chip('Wrike')); // (a workspace's menu: "Add the selected tab" is that result too)
    menuItem(translate('workspaceAddSelected', { count: 1 })).click();
    await waitFor(() => workspaceMessages().length === 2);
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'wrike', tabIds: [], pages: [{ url: 'https://gone.example/page', title: 'Gone page' }] });
    type('zqxj');
    await waitFor(() => switcher.state.dropdown.items.map((row) => row.kind).join() === 'google'); // (found nothing: a web search)
    key('a', { code: 'KeyA', altKey: true }); // (a web search: nothing to add, not the card under it)
    expect(byTestId('menu')).toBe(null);
    expect(toastText()).toBe(translate('workspaceNothingToAdd'));
  });

  it('…Alt still held from Alt+Q: letting go of it leaves the menu to be used (nothing is chosen), and Alt+arrows go through the menu, not the cards', async () => {
    const switcher = await boot({ tabs: TABS(), context: { hold: true, direction: 1 }, beforeImport: withWorkspaces() });
    answering({ ok: true, added: 1, kept: 0, skipped: 0, addedIds: ['x'] });
    expect(switcher.state.holding).toBe(true);
    const selected = switcher.state.selected, selectedTab = switcher.state.entries[selected].tab;
    key('a', { code: 'KeyA', altKey: true });
    expect(byTestId('menu')).not.toBe(null);
    expect(switcher.state.holding).toBe(false);
    key('ArrowDown', { altKey: true });
    expect(document.activeElement).toBe(menuItem('Wrike'));
    expect(switcher.state.selected).toBe(selected);
    document.activeElement.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', code: 'AltLeft', bubbles: true, cancelable: true })); // (Alt let go)
    await tick(80); // (the search box comes back: the focus stays in the menu)
    expect(document.documentElement.classList.contains('alttab')).toBe(false);
    expect(byTestId('menu')).not.toBe(null);
    expect(document.activeElement).toBe(menuItem('Wrike'));
    expect(finished()).toBe(false);
    key('End');
    expect(document.activeElement).toBe(menuItem(translate('workspaceNewWith', { count: 1 })));
    key('Home');
    key('ArrowDown');
    document.activeElement.click();
    await waitFor(() => workspaceMessages().length === 1);
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'wrike', tabIds: [selectedTab.id], pages: [] });
    expect(finished()).toBe(false);
  });

  it('…Alt+Shift+digit over its menu: only the switch to that workspace (the menu closes), nothing added', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    answering({ ok: true });
    selectCard(switcher, 'News');
    key('a', { code: 'KeyA', altKey: true });
    key('2', { code: 'Digit2', altKey: true, shiftKey: true });
    await tick(20);
    expect(workspaceMessages()).toEqual([{ action: 'switch', id: 'wrike', focus: false }]);
    expect(byTestId('menu')).toBe(null);
    expect(document.activeElement).toBe(byTestId('search'));
    expect(switcher.state.workspace).toBe('wrike');
    key('a', { code: 'KeyA', altKey: true }); // (Alt+Shift+` too: back to the one before, and no more)
    key('`', { code: 'Backquote', altKey: true, shiftKey: true });
    await tick(20);
    expect(workspaceMessages().map((message) => message.action)).toEqual(['switch', 'leave']);
    expect(byTestId('menu')).toBe(null);
  });

  it('…with no workspace yet, the menu offers a new one with it', async () => {
    const switcher = await boot({ tabs: TABS() });
    selectCard(switcher, 'News');
    key('a', { code: 'KeyA', altKey: true });
    expect(menuLabels()).toEqual([translate('workspaceNewWith', { count: 1 })]);
    allByTestId('menu-item')[0].click();
    await waitFor(() => byTestId('workspace-form'));
    expect(byTestId('workspace-form-name').value).toBe('news.example');
  });

  it('a card’s menu and the ticked tabs’ More have "Add to workspace ▸"; a closed tab of one into another, as a page', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    answering({ ok: true, added: 1, kept: 0, skipped: 0, addedIds: ['w1'] });
    switcher.select(switcher.state.entries.findIndex((entry) => entry.kind === 'member' && entry.member.id === 'wiki'));
    key('a', { code: 'KeyA', altKey: true });
    menuItem('Docs').click();
    await waitFor(() => workspaceMessages().length === 1);
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'docs', tabIds: [], pages: [{ url: WIKI, title: 'Shop wiki' }] });
    switcher.pick(switcher.state.entries.find((entry) => entry.tab && entry.tab.title === 'Shop PR'));
    byTestId('actions-more').click();
    await openSubmenu(translate('workspaceAddTo'));
    expect(menuLabels()).toEqual(['🛒 Shop', 'Wrike', 'Docs', translate('workspaceNewWith', { count: 1 })]);
    key('2', { code: 'Digit2' }); // (its digits pick them here too)
    await waitFor(() => workspaceMessages().length === 2);
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'wrike', tabIds: [switcher.state.tabs.find((x) => x.title === 'Shop PR').id], pages: [] });
  });

  it('cards dropped on a workspace’s button go into it: a tab, the ticked tabs, a page that isn’t open; not one of its own closed tabs', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    answering((message) => ({ ok: true, added: (message.tabIds.length + message.pages.length), kept: 0, skipped: 0, addedIds: [] }));
    expect(dragTo(card('Shop build'), chip('Wrike')).defaultPrevented).toBe(true);
    await waitFor(() => workspaceMessages().length === 1);
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'wrike', tabIds: [switcher.state.tabs.find((x) => x.url === BUILD).id], pages: [] });
    const board = allByTestId('card-member').find((x) => titleOf(x) === 'Board');
    expect(dragTo(board, chip('Shop')).defaultPrevented).toBe(false); // (its own)
    expect(dragTo(board, chip('Docs')).defaultPrevented).toBe(true);
    await waitFor(() => workspaceMessages().length === 2);
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'docs', tabIds: [], pages: [{ url: BOARD, title: 'Board' }] });
  });

  it('…a link from elsewhere too (once dropped, its address read)', async () => {
    await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    answering({ ok: true, added: 1, kept: 0, skipped: 0, addedIds: [] });
    const over = dragEvent('dragover', { types: ['text/uri-list'] });
    chip('Docs').dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    chip('Docs').dispatchEvent(dragEvent('drop', { types: ['text/uri-list'], data: { 'text/uri-list': 'https://docs.example/new\nchrome://settings/' } }));
    await waitFor(() => workspaceMessages().length === 1);
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'docs', tabIds: [], pages: [{ url: 'https://docs.example/new', title: '' }] });
  });
});

describe('a workspace’s own menu', () => {
  it('right-click on an open one that isn’t in use: switch (its keys), open its closed tabs; add the selected tab, copy, its tabs to a new window, sleep, close; edit, duplicate, move; delete', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    selectCard(switcher, 'News');
    rightClick(chip('Shop'));
    expect(menuLabels()).toEqual([
      translate('workspaceUse'), translate('workspaceOpenClosed', { count: 2 }),
      translate('workspaceAddSelected', { count: 1 }), translate('workspaceCopyLinks'), translate('workspaceToWindow'), translate('workspaceSleep'), translate('workspaceClose'),
      translate('workspaceEdit'), translate('workspaceDuplicate'), translate('workspaceMove', { way: 'right' }),
      translate('workspaceDelete'),
    ]);
    expect(allByTestId('menu-separator')).toHaveLength(3);
    expect(menuItem(translate('workspaceUse')).getAttribute('aria-keyshortcuts')).toBe('Alt+Shift+1');
    expect(byTestId('menu-item-hint', menuItem(translate('workspaceUse'))).textContent).toBe('Alt+Shift+1');
  });

  it('…a closed one: open its tabs (here, or in a new window); the one in use: its ⋯; the last one moves left only', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    rightClick(chip('Docs'));
    expect(menuLabels().slice(0, 2)).toEqual([translate('workspaceOpenAll', { count: 2 }), translate('workspaceOpenWindow')]);
    expect(menuLabels()).not.toContain(translate('workspaceClose'));
    expect(menuLabels()).toContain(translate('workspaceMove', { way: 'left' }));
    expect(menuLabels()).not.toContain(translate('workspaceMove', { way: 'right' }));
    key('Escape', { target: allByTestId('menu-item')[0] });
    byTestId('workspace-more').click();
    expect(menuLabels()[0]).toBe(translate('workspaceOpenClosed', { count: 2 })); // (in use: no "switch to it")
    expect(switcher.state.workspace).toBe('shop');
  });

  it('…closed, though its rules take in an open tab (a pinned one): open its tabs, nothing to close; one with rules only: its tabs to close', async () => {
    await boot({ tabs: [...TABS(), tab('Mail', 'https://mail.example/', { pinned: true })], beforeImport: withWorkspaces(null, [SHOP, WRIKE, { ...DOCS, pinned: true }]) });
    rightClick(chip('Docs'));
    expect(menuLabels().slice(0, 2)).toEqual([translate('workspaceOpenAll', { count: 2 }), translate('workspaceOpenWindow')]);
    expect(menuLabels()).not.toContain(translate('workspaceClose'));
    expect(menuLabels()).not.toContain(translate('workspaceSleep'));
    key('Escape', { target: allByTestId('menu-item')[0] });
    rightClick(chip('Wrike'));
    expect(menuLabels()[0]).toBe(translate('workspaceUse'));
    expect(menuLabels()).toContain(translate('workspaceClose'));
  });

  it('Shift+F10 on a focused button opens its menu', async () => {
    await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    chip('Wrike').focus();
    key('F10', { shiftKey: true, target: chip('Wrike') });
    expect(byTestId('menu').anchor).toBe(chip('Wrike'));
  });

  it('close it: its open tabs close and stay in it, said with Undo (they open again, behind)', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await realBackground();
    rightClick(chip('Shop'));
    menuItem(translate('workspaceClose')).click();
    await waitFor(() => toastText() === translate('workspaceClosed', { name: '🛒 Shop', count: 2 }));
    expect(chrome._data.tabs.map((x) => x.title)).toEqual(['Start', 'Task', 'News']);
    expect(finished()).toBe(false);
    expect(chip('Shop').classList.contains('dormant')).toBe(true);
    toastButton().click();
    await waitFor(() => chrome._data.tabs.length === 5);
    expect(chrome._data.tabs.filter((x) => x.url === PR || x.url === BUILD).every((x) => !x.active)).toBe(true);
    expect(switcher.state.done).toBe(false);
  });

  it('…over one of its own tabs (the overlay), Windowful tabs closes with them, so it asks first (it can offer no Undo); the page says it then', async () => {
    let seen = null; // (the overlay takes clicks once it has been seen a moment)
    vi.stubGlobal('IntersectionObserver', class { constructor(callback, options) { if (options && options.trackVisibility) seen = callback; } observe() {} disconnect() {} });
    const switcher = await boot({ overlay: true, tabs: [tab('Shop PR', PR, { active: true }), ...TABS().filter((x) => x.url !== PR)], beforeImport: withWorkspaces('shop') });
    seen([{ isVisible: true }]);
    await tick(LIMITS.POINTER_VISIBLE_MILLISECONDS + 20);
    answering({ ok: true, closed: [], memberIds: [] });
    rightClick(chip('Shop'));
    menuItem(translate('workspaceClose')).click();
    await waitFor(() => byTestId('workspace-close-confirm'));
    expect(byTestId('dialog-title').textContent).toBe(translate('workspaceCloseTitle', { name: '🛒 Shop' }));
    expect(byTestId('workspace-close-confirm').textContent).toContain(translate('workspaceCloseText', { count: 2, name: '🛒 Shop' }));
    expect(document.activeElement).toBe(byTestId('workspace-close-confirm-ok'));
    expect(byTestId('workspace-close-confirm-ok').textContent).toBe(translate('workspaceCloseConfirm', { count: 2 }));
    byTestId('workspace-close-confirm-cancel').click(); // (Cancel: nothing closes, the focus back on its button)
    expect(workspaceMessages()).toEqual([]);
    expect(document.activeElement).toBe(chip('Shop'));
    await switcher.runAction(switcher.paletteActions().find((action) => action.id === 'workspace-close')); // (the palette asks too: the one in use)
    await waitFor(() => byTestId('workspace-close-confirm'));
    expect(switcher.state.palette).toBeFalsy();
    byTestId('workspace-close-confirm-ok').click();
    await waitFor(() => finished());
    expect(workspaceMessages()).toEqual([{ action: 'close', id: 'shop', notify: true, windowId: switcher.CONTEXT.sourceWindow }]);
    expect(closedMessage().reason).toBe('switch');
  });

  it('…closed while it was the one in use: its view stays (its closed tabs, a note that it closed, no other one in use); Undo opens its tabs again, and it is the one in use again (as before it closed), nothing left to do when Windowful tabs closes', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop', [SHOP, WRIKE, DOCS], 'docs') });
    await realBackground({ workspaceLeave: 'close' });
    byTestId('workspace-more').click();
    menuItem(translate('workspaceClose')).click();
    await waitFor(() => toastText() === translate('workspaceClosed', { name: '🛒 Shop', count: 2 }));
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'shop' }); // (closed: in use no more)
    await waitFor(() => allByTestId('card-member').length === 4);
    expect(switcher.state.workspace).toBe('shop'); // (its view, as it was)
    expect(byTestId('workspace-note-text').textContent).toBe(translate('workspaceKeptNote', { name: '🛒 Shop' }));
    expect(toastButton()).not.toBe(null); // (Close's Undo still offered: the note is no toast)
    toastButton().click();
    await waitFor(() => chrome._data.tabs.length === 5);
    await waitFor(() => switcher.state.workspace === 'shop');
    expect(await getWorkspaces()).toMatchObject({ current: 'shop', last: 'docs' });
    expect(lastWorkspaceMessage()).toMatchObject({ action: 'open-members', id: 'shop', focus: false, use: true, last: 'docs' });
    expect((await getWorkspacePending()).leaving).toBe(null);
    expect(switcher.state.entries.filter((entry) => entry.kind === 'tab').map((entry) => entry.tab.url).sort()).toEqual([PR, BUILD].sort()); // (its view again)
    expect(finished()).toBe(false);
  });

  it('…its Undo opens them in the window they closed from, also with Settings → In a new window (it never had one)', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await realBackground({ workspaceWindow: 'new' });
    rightClick(chip('Shop'));
    menuItem(translate('workspaceClose')).click();
    await waitFor(() => toastText() === translate('workspaceClosed', { name: '🛒 Shop', count: 2 }));
    const from = switcher.CONTEXT.sourceWindow;
    chrome.windows.create.mockClear();
    toastButton().click();
    await waitFor(() => chrome._data.tabs.length === 5);
    expect(lastWorkspaceMessage()).toMatchObject({ action: 'open-members', id: 'shop', windowId: from });
    expect(chrome.windows.create).not.toHaveBeenCalled();
    expect(chrome._data.tabs.filter((x) => x.url === PR || x.url === BUILD).map((x) => x.windowId)).toEqual([from, from]);
  });

  it('put its tabs to sleep: said how many', async () => {
    await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    answering({ ok: true, slept: 2 });
    rightClick(chip('Shop'));
    menuItem(translate('workspaceSleep')).click();
    await waitFor(() => toastText() === translate('workspaceSlept', { count: 2, name: '🛒 Shop' }));
    expect(lastWorkspaceMessage()).toEqual({ action: 'sleep', id: 'shop' });
  });

  it('copy its links: its open tabs’ and its closed ones’', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    rightClick(chip('Shop'));
    menuItem(translate('workspaceCopyLinks')).click();
    await waitFor(() => writeText.mock.calls.length === 1);
    expect(writeText.mock.calls[0][0].split('\n')).toEqual([PR, BUILD, BOARD, WIKI]);
  });

  it('add the selected tab to it; move it along the row; duplicate it (Undo takes the copy away)', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    answering({ ok: true, added: 1, kept: 0, skipped: 0, addedIds: ['n'] });
    selectCard(switcher, 'News');
    rightClick(chip('Wrike'));
    menuItem(translate('workspaceAddSelected', { count: 1 })).click();
    await waitFor(() => workspaceMessages().length === 1);
    expect(lastWorkspaceMessage()).toMatchObject({ action: 'add', id: 'wrike' });
    rightClick(chip('Wrike'));
    menuItem(translate('workspaceMove', { way: 'left' })).click();
    await waitFor(() => allByTestId('workspace-chip-name')[0].textContent === 'Wrike');
    expect((await getWorkspaces()).list.map((x) => x.id)).toEqual(['wrike', 'shop', 'docs']);
    rightClick(chip('Shop'));
    menuItem(translate('workspaceDuplicate')).click();
    await waitFor(() => allByTestId('workspace-chip').length === 4);
    const list = (await getWorkspaces()).list;
    expect(list.map((x) => x.name)).toEqual(['Wrike', 'Shop', translate('workspaceCopyName', { name: 'Shop' }), 'Docs']);
    expect(list[2]).toMatchObject({ key: 0, icon: '🛒', color: 'green' });
    expect(list[2].tabs.map((x) => x.url)).toEqual(SHOP.tabs.map((x) => x.url));
    expect(toastText()).toBe(translate('workspaceMade', { name: '🛒 ' + translate('workspaceCopyName', { name: 'Shop' }) }));
    toastButton().click();
    await waitFor(() => allByTestId('workspace-chip').length === 3);
  });

  it('…right to left, "Move left" moves it toward the end (the first one has nothing on its right)', async () => {
    const switcher = await boot({ tabs: TABS(), preferences: { lang: 'he' }, beforeImport: withWorkspaces() });
    const items = switcher.workspaceMenuItems(switcher.state.workspaces[0], chip('Shop')).filter(Boolean);
    expect(items.some((item) => item.icon === 'arrowRight')).toBe(false);
    await items.find((item) => item.icon === 'arrowLeft').run();
    expect((await getWorkspaces()).list.map((x) => x.id)).toEqual(['wrike', 'shop', 'docs']);
  });

  it('move its tabs to a new window (Undo puts them back); open a closed one in a new window', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    rightClick(chip('Shop'));
    menuItem(translate('workspaceToWindow')).click();
    await waitFor(() => chrome.windows.create.mock.calls.length === 1);
    await waitFor(() => chrome._data.tabs.filter((x) => x.url === PR || x.url === BUILD).every((x) => x.windowId !== 1));
    answering({ ok: true, name: 'Docs', opened: 2, tabId: 50, state: 'opened' });
    rightClick(chip('Docs'));
    menuItem(translate('workspaceOpenWindow')).click();
    await waitFor(() => finished());
    expect(lastWorkspaceMessage()).toEqual({ action: 'switch', id: 'docs', sourceTabId: switcher.CONTEXT.sourceTab, windowId: switcher.CONTEXT.sourceWindow, where: 'new' });
  });

  it('delete it: Undo brings it back where it was, in use if it was', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('wrike') });
    rightClick(chip('Wrike'));
    menuItem(translate('workspaceDelete')).click();
    await waitFor(() => allByTestId('workspace-chip').length === 2);
    expect(switcher.state.workspace).toBe(null);
    expect(toastText()).toBe(translate('workspaceDeleted', { name: 'Wrike' }));
    toastButton().click();
    await waitFor(() => allByTestId('workspace-chip').length === 3);
    expect((await getWorkspaces()).list.map((x) => x.id)).toEqual(['shop', 'wrike', 'docs']);
    expect(switcher.state.workspace).toBe('wrike');
  });

  it('delete one with tabs: it asks first, in place ("Delete Shop and its 4 tabs?"); Cancel keeps it; Ctrl+Z brings it back with its tabs, as stored', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    rightClick(chip('Docs'));
    menuItem(translate('workspaceDelete')).click();
    const asking = byTestId('menu');
    expect(asking.anchor).toBe(chip('Docs')); // (at its button)
    expect(byTestId('menu-prompt-text').textContent).toBe(translate('workspaceDeleteAsk', { name: 'Docs', count: 2 }));
    expect(byTestId('menu-prompt-note').textContent).toBe(translate('workspaceDeleteNote', { key: 'Ctrl+Z' }));
    expect(asking.getAttribute('aria-label')).toBe(translate('workspaceDeleteAsk', { name: 'Docs', count: 2 }));
    expect(menuLabels()).toEqual([translate('workspaceDelete'), translate('cancel')]);
    expect(document.activeElement).toBe(menuItem(translate('workspaceDelete')));
    menuItem(translate('cancel')).click(); // (nothing deleted, the focus back on its button)
    expect(byTestId('menu')).toBe(null);
    expect(document.activeElement).toBe(chip('Docs'));
    expect((await getWorkspaces()).list).toHaveLength(3);
    byTestId('workspace-more').click(); // (the one in use: its ⋯)
    menuItem(translate('workspaceDelete')).click();
    expect(byTestId('menu-prompt-text').textContent).toBe(translate('workspaceDeleteAsk', { name: '🛒 Shop', count: 4 }));
    // (its tabs change in the background meanwhile: it comes back as it was stored when deleted)
    const moved = { ...SHOP, tabs: SHOP.tabs.map((x) => (x.id === 'wiki' ? { ...x, title: 'Shop wiki 2' } : x)) };
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [moved, WRIKE, DOCS], current: 'shop', last: null } });
    menuItem(translate('workspaceDelete')).click();
    await waitFor(() => allByTestId('workspace-chip').length === 2);
    expect(switcher.state.workspace).toBe(null);
    expect(toastText()).toBe(translate('workspaceDeleted', { name: '🛒 Shop' }));
    expect(byTestId('toast-action').textContent).toBe(translate('undo') + ' (Ctrl+Z)');
    key('z', { code: 'KeyZ', ctrlKey: true });
    await waitFor(() => allByTestId('workspace-chip').length === 3);
    expect(toastText()).toBe(translate('workspaceRestored', { name: '🛒 Shop' }));
    const back = await getWorkspaces();
    expect(back.list.map((x) => x.id)).toEqual(['shop', 'wrike', 'docs']);
    expect(back.list[0].tabs.find((x) => x.id === 'wiki').title).toBe('Shop wiki 2');
    expect(back.current).toBe('shop');
    expect(switcher.state.workspace).toBe('shop');
  });

  it('…it asks all the same when the switcher was drawn again while its menu was open (a preview came, the background bound a tab): at its button (or ⋯) as drawn now', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    rightClick(chip('Docs'));
    const pressed = chip('Docs');
    switcher.refresh();
    expect(pressed.isConnected).toBe(false);
    menuItem(translate('workspaceDelete')).click();
    expect(byTestId('menu-prompt-text').textContent).toBe(translate('workspaceDeleteAsk', { name: 'Docs', count: 2 }));
    expect(byTestId('menu').anchor).toBe(chip('Docs'));
    expect((await getWorkspaces()).list).toHaveLength(3);
    menuItem(translate('cancel')).click();
    expect(document.activeElement).toBe(chip('Docs'));
    byTestId('workspace-more').click();
    switcher.refresh();
    menuItem(translate('workspaceDelete')).click();
    expect(byTestId('menu').anchor).toBe(byTestId('workspace-more'));
    expect(byTestId('menu-prompt-text').textContent).toBe(translate('workspaceDeleteAsk', { name: '🛒 Shop', count: 4 }));
    switcher.elements.workspaces.hidden = true; // (none drawn: the search box)
    switcher.askDeleteWorkspace('shop', pressed);
    expect(byTestId('menu').anchor).toBe(byTestId('search'));
    expect((await getWorkspaces()).list).toHaveLength(3);
  });

  it('Ctrl+Z of a delete when as many as there can be were made meanwhile: it says it can’t, and nothing changes (none dropped to make room)', async () => {
    const many = Array.from({ length: 38 }, (unused, i) => ({ id: 'w' + i, name: 'W' + i, color: 'grey', key: 0, tabs: [member('m' + i, 'https://w' + i + '.example/', 'W' + i)] }));
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces(null, [SHOP, WRIKE, ...many]) }); // (40)
    await switcher.deleteWorkspace('shop');
    const fresh = { id: 'fresh', name: 'Fresh', color: 'blue', key: 1, tabs: [member('f', 'https://fresh.example/', 'Fresh')] }; // (made elsewhere meanwhile: 40 again)
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [WRIKE, ...many, fresh], current: null, last: null } });
    await tick(80);
    chrome.storage.local.set.mockClear();
    await switcher.undoLast();
    expect(toastText()).toBe(translate('workspaceTooMany', { count: 40 }));
    expect((await getWorkspaces()).list.map((x) => x.id)).toEqual(['wrike', ...many.map((x) => x.id), 'fresh']);
    expect(chrome.storage.local.set.mock.calls.filter(([items]) => KEY.WORKSPACES in items)).toEqual([]);
  });

  it('…back, it has its shortcut only while no other one has taken it', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await switcher.deleteWorkspace('docs'); // (Alt+Shift+3)
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP, WRIKE, { id: 'fresh', name: 'Fresh', color: 'blue', key: 3, tabs: [] }], current: null, last: null } });
    await tick(80);
    await switcher.undoLast();
    let list = (await getWorkspaces()).list;
    expect(list.map((x) => [x.id, x.key])).toEqual([['shop', 1], ['wrike', 2], ['docs', 0], ['fresh', 3]]);
    await switcher.deleteWorkspace('wrike'); // (Alt+Shift+2: free while it is gone)
    await switcher.undoLast();
    list = (await getWorkspaces()).list;
    expect(list.find((x) => x.id === 'wrike').key).toBe(2);
  });

  it('…one with no tabs (rules only) goes at once, Ctrl+Z brings it back too', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    rightClick(chip('Wrike'));
    menuItem(translate('workspaceDelete')).click();
    await waitFor(() => allByTestId('workspace-chip').length === 2);
    expect(byTestId('menu-prompt')).toBe(null);
    switcher.elements.toast.hidden = true; // (the note gone by now: Ctrl+Z still undoes it)
    key('z', { code: 'KeyZ', ctrlKey: true });
    await waitFor(() => allByTestId('workspace-chip').length === 3);
    expect((await getWorkspaces()).list.find((x) => x.id === 'wrike')).toMatchObject({ sites: ['wrike.com'] });
  });

  it('duplicate and delete take it as it is stored, not as last drawn (its tabs may have changed meanwhile, in the background)', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    // (a tab of Docs went to another page and its title followed, written while Windowful tabs was open: not read yet)
    const renamed = { ...DOCS, tabs: [{ ...DOCS.tabs[0], url: 'https://docs.example/start2', title: 'Docs start 2', used: 99 }, DOCS.tabs[1]] };
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP, WRIKE, renamed], current: null, last: null } });
    expect(switcher.state.workspaces[2].tabs[0].title).toBe('Docs start');
    await switcher.duplicateWorkspace('docs');
    const copy = (await getWorkspaces()).list[3];
    expect(copy.tabs.map((x) => [x.url, x.title, x.used])).toEqual([['https://docs.example/start2', 'Docs start 2', 99], ['https://docs.example/faq', 'FAQ', 0]]);
    await switcher.deleteWorkspace('docs');
    expect((await getWorkspaces()).list.map((x) => x.id)).toEqual(['shop', 'wrike', copy.id]);
    toastButton().click(); // (Undo: back where it was, as it was stored)
    await waitFor(() => allByTestId('workspace-chip').length === 4);
    expect((await getWorkspaces()).list[2]).toMatchObject({ id: 'docs', tabs: renamed.tabs });
  });
});

describe('making one', () => {
  it('+: of the selected tab, of this window’s tabs, or empty; then its name (its site’s, to start with), icon and colour; it is the one in use', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces(null, [WRIKE]) });
    await realBackground();
    selectCard(switcher, 'Shop build');
    byTestId('workspace-new').click();
    expect(menuLabels()).toEqual([translate('workspaceNewSelected', { count: 1 }), translate('workspaceNewWindow', { count: 5 }), translate('workspaceNewEmpty')]);
    allByTestId('menu-item')[0].click();
    const form = byTestId('workspace-form');
    expect(byTestId('workspace-form-title', form).textContent).toBe(translate('workspaceNew'));
    expect(byTestId('workspace-form-name').value).toBe('Shop');
    expect(document.activeElement).toBe(byTestId('workspace-form-name'));
    expect(byTestId('workspace-form-note').textContent).toBe(translate('workspaceFormNote'));
    expect(allByTestId('workspace-form-color').find((x) => x.getAttribute('aria-checked') === 'true').dataset.groupColor).toBe('blue'); // (Wrike's red is taken)
    byTestId('workspace-form-name').value = 'Shop release';
    allByTestId('workspace-form-emoji')[1].click(); // 🛒
    expect(byTestId('workspace-form-icon').value).toBe('🛒');
    expect(allByTestId('workspace-form-emoji')[1].getAttribute('aria-pressed')).toBe('true');
    allByTestId('workspace-form-color').find((x) => x.dataset.groupColor === 'purple').click();
    form.requestSubmit();
    await waitFor(() => allByTestId('workspace-chip').length === 2);
    const made = (await getWorkspaces()).list[1];
    expect(made).toMatchObject({ name: 'Shop release', icon: '🛒', color: 'purple', key: 1 });
    expect(made.tabs.map((x) => [x.url, x.title])).toEqual([[BUILD, 'Shop build']]);
    expect(switcher.state.workspace).toBe(made.id);
    expect(workspaceMessages().map((message) => message.action)).toEqual(['add', 'switch']); // (its tab bound to it; it is the one in use)
    expect(lastWorkspaceMessage()).toEqual({ action: 'switch', id: made.id, focus: false });
    expect(openCards().map(titleOf)).toEqual(['Shop build']);
    expect(byTestId('workspace-form')).toBe(null);
    expect(document.activeElement).toBe(chip('Shop release')); // (its button: the focus isn't lost with the small card)
    expect(toastText()).toBe(translate('workspaceMade', { name: '🛒 Shop release' }));
    toastButton().click(); // (Undo: gone, and the one in use before is again)
    await waitFor(() => allByTestId('workspace-chip').length === 1);
    expect(switcher.state.workspace).toBe(null);
  });

  it('its icons and colours go with the arrows: one Tab stop each, a colour chosen as the arrows reach it (round from the last)', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces(null, [WRIKE]) });
    await realBackground();
    selectCard(switcher, 'Shop build');
    const selectedBefore = switcher.state.selected;
    byTestId('workspace-new').click();
    allByTestId('menu-item')[0].click();
    const colors = allByTestId('workspace-form-color'), emojis = allByTestId('workspace-form-emoji');
    const checked = () => colors.find((x) => x.getAttribute('aria-checked') === 'true');
    expect(colors.filter((x) => x.tabIndex === 0)).toEqual([checked()]);
    expect(emojis.filter((x) => x.tabIndex === 0)).toEqual([emojis[0]]);
    const blue = checked();
    blue.focus();
    key('ArrowRight');
    expect(document.activeElement).toBe(colors[colors.indexOf(blue) + 1]);
    expect(checked()).toBe(document.activeElement);
    key('End');
    expect(checked()).toBe(colors.at(-1));
    key('ArrowDown'); // (a radio group: round to the first)
    expect(checked()).toBe(colors[0]);
    expect(document.activeElement).toBe(colors[0]);
    emojis[0].focus();
    key('ArrowRight');
    expect(document.activeElement).toBe(emojis[1]);
    expect(emojis[1].getAttribute('aria-pressed')).toBe('false'); // (moving doesn't choose an icon: Enter or Space does)
    expect(byTestId('workspace-form')).not.toBe(null);
    expect(switcher.state.selected).toBe(selectedBefore);
  });

  it('…of this window’s tabs: all of them, in their workspace, named after the window when it has a name', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: () => chrome.storage.local.set({ windowNames: { 1: { name: 'Release', urls: [], t: 1 } } }) });
    answering({ ok: true, added: 5, kept: 0, skipped: 0, addedIds: [] });
    byTestId('workspace-new').click();
    menuItem(translate('workspaceNewWindow', { count: 5 })).click();
    expect(byTestId('workspace-form-name').value).toBe('Release');
    byTestId('workspace-form').requestSubmit();
    await waitFor(() => allByTestId('workspace-chip').length === 1);
    expect((await getWorkspaces()).list[0].tabs).toHaveLength(5);
    expect(workspaceMessages()[0]).toEqual({ action: 'add', id: switcher.state.workspace, tabIds: switcher.state.tabs.map((x) => x.id) });
  });

  it('…empty: named "Workspace 1" when no name is typed; its empty view says how to give it tabs, and Alt+A there offers the tab Windowful tabs was opened over', async () => {
    const switcher = await boot({ tabs: TABS() });
    answering({ ok: true, added: 1, kept: 0, skipped: 0, addedIds: ['x'] });
    byTestId('workspace-new').click();
    menuItem(translate('workspaceNewEmpty')).click();
    expect(byTestId('workspace-form-name').value).toBe('');
    byTestId('workspace-form').requestSubmit();
    await waitFor(() => allByTestId('workspace-chip').length === 1);
    const made = (await getWorkspaces()).list[0];
    expect(made).toMatchObject({ name: translate('workspaceDefaultName', { number: 1 }), tabs: [] });
    expect(byTestId('workspace-empty').hidden).toBe(false);
    expect(byTestId('workspace-empty-how').textContent).toBe(translate('workspaceEmptyHow'));
    expect(switcher.state.entries).toEqual([]);
    key('a', { code: 'KeyA', altKey: true });
    expect(menuLabels()).toEqual([translate('workspaceDefaultName', { number: 1 }), translate('workspaceNewWith', { count: 1 })]);
    menuItem(translate('workspaceDefaultName', { number: 1 })).click();
    await waitFor(() => lastWorkspaceMessage().action === 'add');
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: made.id, tabIds: [switcher.CONTEXT.sourceTab], pages: [] });
  });

  it('…a tab group’s tile selected: of that group (its name and colour)', async () => {
    const switcher = await boot({ tabs: [...TABS(), tab('G1', 'https://g1.example/', { groupId: 7 }), tab('G2', 'https://g2.example/', { groupId: 7 })], beforeImport: async () => { chrome._addGroup({ id: 7, title: 'Release', color: 'cyan', windowId: 1 }); } });
    switcher.select(switcher.state.entries.findIndex((entry) => entry.kind === 'group'));
    byTestId('workspace-new').click();
    expect(menuLabels()).toEqual([translate('workspaceNewWindow', { count: 7 }), translate('workspaceNewGroup', { name: 'Release' }), translate('workspaceNewEmpty')]);
    menuItem(translate('workspaceNewGroup', { name: 'Release' })).click();
    expect(byTestId('workspace-form-name').value).toBe('Release');
    expect(allByTestId('workspace-form-color').find((x) => x.getAttribute('aria-checked') === 'true').dataset.groupColor).toBe('cyan');
  });

  it('Esc or Cancel leaves it, making none', async () => {
    await boot({ tabs: TABS() });
    byTestId('workspace-new').click();
    menuItem(translate('workspaceNewEmpty')).click();
    key('Escape', { target: byTestId('workspace-form-name') });
    expect(byTestId('workspace-form')).toBe(null);
    byTestId('workspace-new').click();
    menuItem(translate('workspaceNewEmpty')).click();
    byTestId('workspace-form-cancel').click();
    expect(byTestId('workspace-form')).toBe(null);
    await tick(20);
    expect((await getWorkspaces()).list).toEqual([]);
  });

  it('past the most there can be, it says how many', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces(null, Array.from({ length: 40 }, (unused, i) => ({ id: 'w' + i, name: 'W' + i }))) });
    document.activeElement.blur(); // (as when its small card closed)
    await switcher.createWorkspace({ name: 'One more', icon: '', color: 'blue' });
    expect(toastText()).toBe(translate('workspaceTooMany', { count: 40 }));
    expect(document.activeElement).toBe(byTestId('search'));
  });

  it('the palette: a new one of this tab, this window saved as one, this tab added to one', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces(null, [DOCS]) });
    const run = (id) => switcher.runAction(switcher.paletteActions().find((action) => action.id === id));
    await run('workspace-new');
    expect(byTestId('workspace-form-name').value).toBe('start.example');
    byTestId('workspace-form-cancel').click();
    await run('workspace-save-window');
    expect(byTestId('workspace-form')).not.toBe(null);
    byTestId('workspace-form-cancel').click();
    await run('workspace-add');
    expect(menuLabels()).toEqual(['Docs', translate('workspaceNewWith', { count: 1 })]);
  });

  it('the toolbar button’s Save this window as a workspace (a launch that asks for it): the same small card, then this window’s tabs in the one made, in use', async () => {
    const switcher = await boot({ tabs: TABS(), context: { show: 'save-window', direction: 0, via: 'icon' }, beforeImport: () => chrome.storage.local.set({ windowNames: { 1: { name: 'Release', urls: [], t: 1 } } }) });
    answering({ ok: true, added: 5, kept: 0, skipped: 0, addedIds: [] });
    await waitFor(() => byTestId('workspace-form'));
    expect(byTestId('workspace-form-name').value).toBe('Release');
    expect(document.activeElement).toBe(byTestId('workspace-form-name'));
    byTestId('workspace-form').requestSubmit();
    await waitFor(() => allByTestId('workspace-chip').length === 1);
    expect((await getWorkspaces()).list[0]).toMatchObject({ name: 'Release', tabs: expect.any(Array) });
    expect((await getWorkspaces()).list[0].tabs).toHaveLength(5);
    expect(switcher.state.workspace).toBe((await getWorkspaces()).list[0].id);
  });

  it('…a window none of whose tabs can be in one: says so, and makes none', async () => {
    await boot({ tabs: [tab('Extensions', 'chrome://extensions/'), tab('Blank', 'about:blank')], context: { show: 'save-window', direction: 0, via: 'icon' } });
    await waitFor(() => toastText() === translate('workspaceWindowNothing'));
    expect(byTestId('workspace-form')).toBe(null);
    expect((await getWorkspaces()).list).toEqual([]);
  });
});

describe('keys and words for them', () => {
  it('the shortcuts list Alt+A, Alt+Shift+`, Alt+Shift+] / [ and opening a closed tab behind (the page keys too)', async () => {
    const switcher = await boot({ tabs: TABS() });
    const group = switcher.shortcutGroups().find(([id]) => id === 'workspaces')[2];
    expect(group.map(([, what]) => what)).toEqual([translate('keyWorkspace'), translate('keyWorkspaceAll'), translate('keyPagePreviousWorkspace'), translate('keyWorkspaceStep'), translate('keyAddToWorkspace'), translate('keyMemberBehind')]);
    expect(group[3][0]).toEqual(['Alt+Shift+]', 'Alt+Shift+[']);
    expect(group[4][0]).toEqual(['Alt+A']);
    // A closed tab's card takes Ctrl+click and a middle-click otherwise than an open tab's (it opens behind): the list says so.
    expect(group[5][0]).toEqual(['Ctrl+Enter', translate('keyboardClick', { key: 'Ctrl' }), translate('keyboardMiddle')]);
    const page = switcher.shortcutGroups().find(([id]) => id === 'page')[2];
    expect(page.at(-1)).toEqual([['Alt+Shift+]', 'Alt+Shift+['], translate('keyWorkspaceStep')]);
    expect(translate('settingsPageKeysNote')).toContain('] ');
  });
});
