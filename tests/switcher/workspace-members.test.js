// A workspace's closed tabs, in its view: cards like a tab's but greyed and "Closed", after its open ones (not numbered, not
// stepped through by Alt+Q). Choosing one opens it again in its workspace's window (Ctrl / middle-click / Ctrl+Enter:
// behind), × or Del takes it out (Undo), its menu has the rest; "Open the 2 closed tabs". Then the tags a tab's card has of
// its workspace (and of one it only joined, with "Keep in"), and the workspaces' closed tabs among the search's results.
import { describe, it, expect, vi } from 'vitest';
import { URL as NodeUrl } from 'node:url';
import { key, waitFor, tick } from '../helpers/switcher.js';
import { boot, closedMessage, toastText, toastButton } from '../helpers/quiet-boot.js';
import { byTestId, allByTestId, openCards, titleOf } from '../helpers/switcher-ui.js';
import { TABS, SHOP, WRIKE, DOCS, PR, BUILD, BOARD, WIKI, tab, member, withWorkspaces, workspaceMessages, lastWorkspaceMessage, answering, realBackground } from '../helpers/workspaces.js';
import { menuLabels, menuItem, openSubmenu } from '../helpers/menus.js';
import { translate } from '../../utils/translations.js';
import { timeAgo } from '../../utils/i18n.js';
import { KEY } from '../../utils/constants.js';
import { getWorkspaces } from '../../utils/workspaces.js';

const members = () => allByTestId('card-member');
const memberCard = (title) => members().find((card) => titleOf(card) === title);
const finished = () => !!closedMessage();
const selectCard = (switcher, title) => switcher.select(switcher.state.entries.findIndex((entry) => (entry.tab ? entry.tab.title : entry.item && entry.item.title) === title));

describe('a workspace’s closed tabs, in its view', () => {
  it('follow its open ones in the same list: greyed, "Closed" on them, a bin and ⋯; not numbered, and Alt+Q steps over them', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    expect(openCards().map(titleOf)).toEqual(['Shop PR', 'Shop build']);
    expect(members().map(titleOf)).toEqual(['Board', 'Shop wiki']);
    expect(switcher.state.entries.map((entry) => entry.kind)).toEqual(['tab', 'tab', 'member', 'member']);
    expect(members()[0].parentElement).toBe(openCards()[0].parentElement); // (the same grid)
    const board = memberCard('Board');
    expect(board.classList.contains('closed')).toBe(true);
    expect(byTestId('card-pill', board) || byTestId('card-no-preview-label', board)).toBeTruthy();
    expect(byTestId('card-no-preview-label', board).textContent).toBe(translate('closedLabel'));
    expect(byTestId('card-number', board)).toBe(null);
    expect(byTestId('card-member-remove', board).title).toBe(translate('memberRemove', { name: '🛒 Shop' }) + ' (Del)');
    expect(byTestId('quick-more', board)).not.toBe(null);
    expect(board.title).toBe(translate('reopenTip', { title: 'Board' }) + '\n' + BOARD);
    expect(byTestId('open-empty').hidden).toBe(true);
    // Alt+Q / Alt+W: the open tabs only; 3 doesn't choose a closed one.
    expect(switcher.state.steps.map((entry) => entry.key)).toEqual(switcher.state.entries.filter((entry) => entry.kind === 'tab').map((entry) => entry.key));
    key('3', { code: 'Digit3', altKey: true });
    expect(workspaceMessages()).toEqual([]);
  });

  it('in a list, a "Closed" tag says it (there is no picture)', async () => {
    await boot({ tabs: TABS(), preferences: { cardSize: 'list' }, beforeImport: withWorkspaces('shop') });
    expect(byTestId('card-member-closed', memberCard('Board')).textContent).toBe(translate('closedLabel'));
  });

  it('Lite mode (its site’s icon for a picture): “Closed” on it all the same, and screen readers hear it (whatever its picture shows)', async () => {
    await boot({ tabs: TABS(), preferences: { lite: true }, beforeImport: withWorkspaces('shop') });
    const board = memberCard('Board');
    expect(byTestId('card-pill', board).textContent).toBe(translate('closedLabel'));
    const description = byTestId('card-description', board);
    expect(board.getAttribute('aria-describedby')).toBe(description.id);
    expect(description.textContent).toBe('board.example · ' + translate('closedLabel'));
    expect(byTestId('card-description', openCards()[0]).textContent).toBe('dev.azure.com'); // (an open tab's: its site only)
  });

  it('one that is snoozed shows once, as snoozed: not as a closed one, nor counted by “Open the closed tabs”, nor a closed one in the search; its button still counts it', async () => {
    const snoozed = { id: 'z1', url: WIKI + '#later', title: 'Shop wiki', at: Date.now() + 3600000, windowId: 1, pinned: false, t: Date.now() };
    const switcher = await boot({ tabs: TABS(), beforeImport: async () => { await withWorkspaces('shop')(); await chrome.storage.local.set({ [KEY.SNOOZED]: [snoozed] }); } });
    expect(members().map(titleOf)).toEqual(['Board']);
    expect(allByTestId('card-snoozed').map(titleOf)).toEqual(['Shop wiki']);
    expect(byTestId('workspace-open-closed-text').textContent).toBe(translate('workspaceOpenClosed', { count: 1 }));
    const shop = allByTestId('workspace-chip').find((chip) => chip.dataset.workspace === 'shop');
    expect(shop.getAttribute('aria-label')).toBe(translate('workspaceChipAria', { name: '🛒 Shop', summary: translate('workspaceSummary', { state: 'open', open: 2, total: 4 }) }));
    expect(switcher.dropdownRows('wiki').filter((row) => row.kind === 'member')).toEqual([]);
    expect(switcher.closedMemberList().map((item) => item.member.id)).toEqual(['board', 'start', 'faq']); // (Shop’s Board, then Docs’ two: not Shop’s wiki)
  });

  it('all of its tabs snoozed: it says so, none is a closed one; its button counts them', async () => {
    const snooze = (url, i) => ({ id: 'z' + i, url, title: '', at: Date.now() + 3600000, windowId: 1, pinned: false, t: Date.now() });
    await boot({ tabs: TABS(), beforeImport: async () => { await withWorkspaces('docs')(); await chrome.storage.local.set({ [KEY.SNOOZED]: DOCS.tabs.map((x, i) => snooze(x.url, i)) }); } });
    expect(members()).toEqual([]);
    expect(allByTestId('card-snoozed')).toHaveLength(2);
    expect(byTestId('open-empty').hidden).toBe(false);
    expect(byTestId('open-empty').textContent).toBe(translate('workspaceSnoozed', { name: 'Docs' }));
    expect(byTestId('workspace-open-closed').hidden).toBe(true);
    const docs = allByTestId('workspace-chip').find((chip) => chip.dataset.workspace === 'docs');
    expect(byTestId('workspace-count', docs).textContent).toBe('2');
    expect(docs.getAttribute('aria-label')).toBe(translate('workspaceChipAria', { name: 'Docs', summary: translate('workspaceSummary', { state: 'closed', open: 0, total: 2 }) }));
  });

  it('with its kept picture, greyed', async () => {
    await boot({ tabs: TABS(), beforeImport: async () => { await withWorkspaces('shop')(); await chrome.storage.local.set({ ['pv:' + WIKI]: { img: 'data:image/jpeg;base64,AAAA', t: 5 } }); } });
    await waitFor(() => byTestId('card-preview', memberCard('Shop wiki')));
    expect(byTestId('card-pill', memberCard('Shop wiki')).textContent).toBe(translate('closedLabel'));
  });

  it('by site, in a section of their own at the end', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: async () => { await withWorkspaces('shop', [{ ...SHOP, sites: ['news.example', 'start.example'] }])(); await chrome.storage.local.set({ view: { sort: 'site', collapsed: [] } }); } });
    expect(switcher.state.sections.at(-1)).toMatchObject({ key: 'm:', title: translate('workspaceClosedTabs', { name: '🛒 Shop' }) });
    expect(switcher.state.sections.at(-1).entries.map((entry) => entry.member.id)).toEqual(['board', 'wiki']);
    expect(switcher.state.steps.every((entry) => entry.kind !== 'member')).toBe(true);
  });

  it('none while a filter or the Starred filter keeps only open tabs', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    switcher.setFilter('pinned');
    expect(members()).toEqual([]);
    switcher.setFilter(null);
    switcher.toggleStarFilter();
    expect(members()).toEqual([]);
  });

  it('all its tabs closed: it says so above them; Recently closed has none of them twice', async () => {
    chrome._data.closed = [{ lastModified: Math.floor(Date.now() / 1000) - 60, tab: { sessionId: 's1', url: 'https://docs.example/start', title: 'Docs start (closed)' } }];
    await boot({
      tabs: TABS(), beforeImport: async () => {
        await withWorkspaces('docs', [SHOP, { ...DOCS, sites: ['docs.example'] }])();
        await chrome.storage.local.set({ [KEY.SNOOZED]: [{ id: 'z1', url: 'https://docs.example/later', title: 'Docs later', at: Date.now() + 3600000, windowId: 1, pinned: false, t: Date.now() }, { id: 'z2', url: 'https://news.example/x', title: 'News later', at: Date.now() + 3600000, windowId: 1, pinned: false, t: Date.now() }] });
      },
    });
    await tick(20);
    expect(openCards()).toEqual([]);
    expect(byTestId('open-empty').hidden).toBe(false);
    expect(byTestId('open-empty').textContent).toBe(translate('workspaceNotOpen', { name: 'Docs' }));
    expect(members().map(titleOf)).toEqual(['Docs start', 'FAQ']);
    expect(allByTestId('card-snoozed').map(titleOf)).toEqual(['Docs later']);
    expect(allByTestId('card-closed')).toEqual([]); // (its start page is a card of its own already)
  });

  it('letting go of Alt (Alt+Q) on one, the only cards being closed ones, opens none: Windowful tabs stays', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('docs') });
    expect(switcher.state.entries[switcher.state.selected].kind).toBe('member');
    switcher.cyclePress(1);
    switcher.altReleased();
    expect(switcher.state.holding).toBe(false);
    expect(workspaceMessages()).toEqual([]);
    expect(finished()).toBe(false);
  });

  it('choosing one (a click, Enter) opens it again in its workspace’s window, and Windowful tabs closes on it', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    answering({ ok: true, opened: 1, tabId: 77, tabIds: [77] });
    memberCard('Board').click();
    await waitFor(() => finished());
    expect(workspaceMessages()).toEqual([{ action: 'open-members', id: 'shop', memberIds: ['board'], sourceTabId: switcher.CONTEXT.sourceTab, focus: true }]);
    expect(closedMessage().reason).toBe('switch');
  });

  it('…Enter on the selected one; one that can’t open says so, and Windowful tabs stays', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    answering({ ok: true, opened: 0 });
    selectCard(switcher, 'Shop wiki');
    key('Enter');
    await waitFor(() => toastText() === translate('actionFailed'));
    expect(lastWorkspaceMessage()).toMatchObject({ action: 'open-members', memberIds: ['wiki'] });
    expect(finished()).toBe(false);
  });

  it('Ctrl+click, a middle-click and Ctrl+Enter open it behind: Windowful tabs stays, its card is an open tab’s now; Undo closes it again', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    await realBackground();
    memberCard('Board').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    await waitFor(() => openCards().map(titleOf).includes(BOARD)); // (a new tab: its address as its title, at first)
    expect(lastWorkspaceMessage()).toMatchObject({ action: 'open-members', id: 'shop', memberIds: ['board'], focus: false });
    expect(finished()).toBe(false);
    expect(members().map(titleOf)).toEqual(['Shop wiki']);
    expect(toastText()).toBe(translate('openedCount', { count: 1 }));
    const opened = chrome._data.tabs.find((x) => x.url === BOARD);
    expect(opened.active).toBe(false);
    toastButton().click();
    await waitFor(() => members().length === 2);
    expect(chrome._data.tabs.some((x) => x.url === BOARD)).toBe(false);
    memberCard('Shop wiki').dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    await waitFor(() => lastWorkspaceMessage().memberIds[0] === 'wiki');
    expect(lastWorkspaceMessage().focus).toBe(false);
    await waitFor(() => members().length === 1);
    selectCard(switcher, 'Board');
    key('Enter', { ctrlKey: true });
    await waitFor(() => members().length === 0);
    expect(finished()).toBe(false);
  });

  it('its bin or Del takes it out of its workspace (its page stays as it was); Undo puts it back where it was', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    await realBackground();
    byTestId('card-member-remove', memberCard('Board')).click();
    await waitFor(() => members().length === 1);
    expect(lastWorkspaceMessage()).toEqual({ action: 'remove', id: 'shop', memberIds: ['board'] });
    expect(toastText()).toBe(translate('memberRemoved', { count: 1, name: '🛒 Shop' }));
    expect((await getWorkspaces()).list[0].tabs.map((x) => x.id)).toEqual(['pr', 'build', 'wiki']);
    toastButton().click();
    await waitFor(() => members().length === 2);
    expect((await getWorkspaces()).list[0].tabs.map((x) => x.id)).toEqual(['pr', 'build', 'board', 'wiki']);
    selectCard(switcher, 'Shop wiki');
    key('Delete');
    await waitFor(() => members().length === 1);
    expect(switcher.state.entries[switcher.state.selected].member.id).toBe('board'); // (the one beside it is selected)
  });

  it('its button is a bin, not the × that closes a tab', async () => {
    await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    const remove = byTestId('card-member-remove', memberCard('Board'));
    expect(remove.classList.contains('delete')).toBe(true);
    expect(remove.getAttribute('aria-label')).toBe(translate('memberRemove', { name: '🛒 Shop' }));
    expect(remove.innerHTML).not.toBe(byTestId('card-close', openCards()[0]).innerHTML);
  });

  it('Del pressed on and on closes its open tabs, but takes none of its closed tabs out: that waits for a pause, and the note says so', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    await realBackground();
    const kept = async () => (await getWorkspaces()).list[0].tabs.map((x) => x.id);
    selectCard(switcher, 'Shop PR');
    key('Delete');
    await waitFor(() => openCards().map(titleOf).join() === 'Shop build');
    key('Delete');
    await waitFor(() => openCards().length === 0);
    expect(switcher.state.entries.map((entry) => entry.member.id)).toEqual(['pr', 'build', 'board', 'wiki']); // (closed, they stay in it)
    expect(switcher.state.entries[switcher.state.selected].member.id).toBe('pr'); // (the tab just closed is under the key now)
    key('Delete');
    key('Delete');
    await tick(20);
    expect(workspaceMessages()).toEqual([]);
    expect(await kept()).toEqual(['pr', 'build', 'board', 'wiki']);
    expect(toastText()).toBe(translate('memberRemoveAgain', { way: 'key', key: 'Del', name: '🛒 Shop' }));
    // ...the same with the mouse: its bin, clicked as the × of the tab closed under it was.
    byTestId('card-member-remove', memberCard('Board')).click();
    await tick(20);
    expect(workspaceMessages()).toEqual([]);
    expect(toastText()).toBe(translate('memberRemoveAgain', { way: 'click', key: 'Del', name: '🛒 Shop' }));
    // After a pause, Del takes the selected one out; the next ones go at once.
    await tick(switcher.MEMBER_PAUSE_MILLISECONDS + 50);
    key('Delete');
    await waitFor(() => members().length === 3);
    expect(lastWorkspaceMessage()).toEqual({ action: 'remove', id: 'shop', memberIds: ['pr'] });
    key('Delete');
    await waitFor(() => members().length === 2);
    expect(await kept()).toEqual(['board', 'wiki']);
  });

  it('each removal is undone on its own: Ctrl+Z puts back the last one taken out, then the one before, then reopens what was closed', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    await realBackground();
    const kept = async () => (await getWorkspaces()).list[0].tabs.map((x) => x.id);
    selectCard(switcher, 'Shop build');
    key('Delete');
    await waitFor(() => openCards().length === 1);
    await tick(switcher.MEMBER_PAUSE_MILLISECONDS + 50);
    selectCard(switcher, 'Board');
    key('Delete');
    await waitFor(() => members().length === 2);
    key('Delete');
    await waitFor(() => members().length === 1);
    expect(await kept()).toEqual(['pr', 'build']);
    expect(toastText()).toBe(translate('memberRemoved', { count: 1, name: '🛒 Shop' }));
    key('z', { code: 'KeyZ', ctrlKey: true });
    await waitFor(() => members().length === 2);
    expect(await kept()).toEqual(['pr', 'build', 'wiki']);
    expect(toastText()).toBe(translate('workspaceAdded', { count: 1, name: '🛒 Shop' }));
    key('z', { code: 'KeyZ', ctrlKey: true });
    await waitFor(() => members().length === 3);
    expect(await kept()).toEqual(['pr', 'build', 'board', 'wiki']); // (each where it was)
    expect(switcher.state.entries[switcher.state.selected].member.id).toBe('board'); // (the one put back is selected)
    expect(chrome._data.tabs.some((x) => x.url === BUILD)).toBe(false);
    key('z', { code: 'KeyZ', ctrlKey: true });
    await waitFor(() => chrome._data.tabs.some((x) => x.url === BUILD));
  });

  it('its menu: open it (here, behind, in a new window); star, rename, note; copy, move it to another workspace; take it out', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    selectCard(switcher, 'Board');
    key('F10', { shiftKey: true });
    expect(menuLabels()).toEqual([translate('closedReopen'), translate('closedBackground'), translate('closedNewWindow'), translate('star'), translate('renameTab'), translate('noteAdd'),
      translate('menuCopy'), translate('memberMoveTo'), translate('memberRemove', { name: '🛒 Shop' })]);
    expect(allByTestId('menu-separator')).toHaveLength(3);
    expect(['closedReopen', 'closedBackground', 'renameTab'].map((label) => menuItem(translate(label)).getAttribute('aria-keyshortcuts'))).toEqual(['Enter', 'Control+Enter', 'F2']);
    expect(menuItem(translate('memberRemove', { name: '🛒 Shop' })).getAttribute('aria-keyshortcuts')).toBe('Delete');
    await openSubmenu(translate('menuCopy'));
    expect(menuLabels()).toEqual([translate('copyLink'), translate('paletteCopyMarkdown'), translate('copyTitle')]);
    key('Escape');
    answering({ ok: true, opened: 1, tabId: 5, tabIds: [5] });
    menuItem(translate('closedNewWindow')).click();
    await waitFor(() => finished());
    expect(lastWorkspaceMessage()).toEqual({ action: 'open-members', id: 'shop', memberIds: ['board'], sourceTabId: switcher.CONTEXT.sourceTab, focus: true, where: 'new' });
  });

  it('…its only workspace: nowhere to move it to', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop', [SHOP]) });
    selectCard(switcher, 'Board');
    key('F10', { shiftKey: true });
    expect(menuLabels()).not.toContain(translate('memberMoveTo'));
  });

  it('…moved to another workspace: in that one now, out of this one; Undo puts it back in both', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    await realBackground();
    selectCard(switcher, 'Shop wiki');
    key('F10', { shiftKey: true });
    const submenu = await openSubmenu(translate('memberMoveTo'));
    expect(menuLabels()).toEqual(['Wrike', 'Docs']);
    expect(allByTestId('menu-item-dot', submenu).map((dot) => dot.dataset.groupColor)).toEqual(['red', 'blue']);
    expect(allByTestId('menu-item-key', submenu).map((x) => x.textContent)).toEqual(['2', '3']);
    key('3', { code: 'Digit3' }); // (its digit picks it)
    await waitFor(() => members().length === 1);
    const list = (await getWorkspaces()).list;
    expect(list.find((x) => x.id === 'docs').tabs.map((x) => x.url)).toEqual(['https://docs.example/start', 'https://docs.example/faq', WIKI]);
    expect(list.find((x) => x.id === 'shop').tabs.map((x) => x.id)).toEqual(['pr', 'build', 'board']);
    expect(toastText()).toBe(translate('memberMoved', { name: 'Docs' }));
    toastButton().click();
    await waitFor(() => members().length === 2);
    const back = (await getWorkspaces()).list;
    expect(back.find((x) => x.id === 'docs').tabs).toHaveLength(2);
    expect(back.find((x) => x.id === 'shop').tabs.map((x) => x.id)).toEqual(['pr', 'build', 'board', 'wiki']);
  });

  it('F2 (or Rename…) gives it a name of its own, shown on its card', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    selectCard(switcher, 'Board');
    key('F2');
    const input = byTestId('rename-name');
    expect(input.value).toBe('Board');
    input.value = 'Planning board';
    byTestId('rename-editor').requestSubmit();
    await waitFor(() => memberCard('Planning board'));
    expect(Object.values((await chrome.storage.local.get(KEY.TITLES))[KEY.TITLES]).map((x) => [x.u, x.n])).toEqual([[BOARD, 'Planning board']]);
  });

  it('"Open the 2 closed tabs" by the cards’ tools opens them all, behind; in a view with none, it isn’t there', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    const button = byTestId('workspace-open-closed');
    expect(button.hidden).toBe(false);
    expect(byTestId('workspace-open-closed-text').textContent).toBe(translate('workspaceOpenClosed', { count: 2 }));
    answering({ ok: true, opened: 2, tabId: 70, tabIds: [70, 71] });
    button.click();
    await waitFor(() => workspaceMessages().length === 1);
    expect(lastWorkspaceMessage()).toEqual({ action: 'open-members', id: 'shop', sourceTabId: switcher.CONTEXT.sourceTab, focus: false });
    await switcher.switchWorkspace(null);
    expect(byTestId('workspace-open-closed').hidden).toBe(true);
  });
});

describe('the tags of a tab’s workspaces, and of one it only joined', () => {
  it('outside a workspace’s view a tab of it says which (its colour, icon and name); in two, a dot for the other; its tooltip names them', async () => {
    await boot({ tabs: TABS(), beforeImport: withWorkspaces(null, [SHOP, { ...WRIKE, sites: ['wrike.com', 'contoso/shop/_git'] }]) });
    const pr = openCards().find((card) => titleOf(card) === 'Shop PR');
    const tag = byTestId('card-workspace-tag', pr);
    expect(tag.dataset.groupColor).toBe('green');
    expect(byTestId('card-workspace-tag-name', tag).textContent).toBe('🛒 Shop');
    expect(allByTestId('card-workspace-tag-dot', tag).map((dot) => dot.dataset.groupColor)).toEqual(['red']);
    expect(tag.title).toBe(translate('workspaceTagTip', { names: '🛒 Shop and ' + translate('workspaceTagJoined', { name: 'Wrike' }) })); // (Wrike's rules take it in: only while it is open)
    expect(tag.classList.contains('joined')).toBe(false);
    expect(byTestId('card-workspace-tag', openCards().find((card) => titleOf(card) === 'Start'))).toBe(null);
  });

  it('…one it is in only until it closes (it joined it, or its rules take it in) is outlined, and its tooltip says so', async () => {
    const switcher = await boot({
      tabs: [...TABS(), tab('Joined', 'https://joined.example/')],
      beforeImport: async () => { await withWorkspaces(null)(); await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { 6: { shop: '' } } }); },
    });
    const tagOf = (title) => byTestId('card-workspace-tag', openCards().find((card) => titleOf(card) === title));
    expect(tagOf('Joined').classList.contains('joined')).toBe(true);
    expect(tagOf('Joined').title).toBe(translate('workspaceTagTip', { names: translate('workspaceTagJoined', { name: '🛒 Shop' }) }));
    expect(tagOf('Task').classList.contains('joined')).toBe(true); // (Wrike's rules)
    expect(tagOf('Shop PR').classList.contains('joined')).toBe(false);
    expect(tagOf('Shop PR').title).toBe(translate('workspaceTagTip', { names: '🛒 Shop' }));
    // Kept in Shop now: drawn again, no longer outlined.
    switcher.state.workspaceTabs = { 6: { shop: 'joined' } };
    switcher.state.workspaces = switcher.state.workspaces.map((workspace) => (workspace.id === 'shop' ? { ...workspace, tabs: [...workspace.tabs, member('joined', 'https://joined.example/', 'Joined')] } : workspace));
    switcher.refresh();
    expect(tagOf('Joined').classList.contains('joined')).toBe(false);
  });

  it('in Shop’s view, not Shop’s own; Settings can turn the tags off', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop', [SHOP, { ...WRIKE, sites: ['contoso/shop/_git'] }]) });
    const pr = () => openCards().find((card) => titleOf(card) === 'Shop PR');
    expect(byTestId('card-workspace-tag-name', pr()).textContent).toBe('Wrike');
    expect(byTestId('card-workspace-tag', openCards().find((card) => titleOf(card) === 'Shop build'))).toBe(null);
    switcher.state.preferences = { ...switcher.state.preferences, showWorkspaceTags: false };
    switcher.refresh();
    expect(byTestId('card-workspace-tag', pr())).toBe(null);
  });

  it('a tab that only joined the one in use says "Until closed"; its menu keeps it in it for good', async () => {
    const switcher = await boot({
      tabs: [...TABS(), tab('Joined', 'https://joined.example/')],
      beforeImport: async () => { await withWorkspaces('shop')(); await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { 6: { shop: '' } } }); },
    });
    const joined = () => openCards().find((card) => titleOf(card) === 'Joined');
    expect(byTestId('card-joined', joined()).textContent).toBe(translate('memberJoinedTag'));
    expect(byTestId('card-joined', joined()).title).toBe(translate('memberJoinedTip', { name: '🛒 Shop' }));
    await realBackground();
    selectCard(switcher, 'Joined');
    key('F10', { shiftKey: true });
    menuItem(translate('memberKeep', { name: '🛒 Shop' })).click();
    await waitFor(() => !byTestId('card-joined', joined()));
    expect(lastWorkspaceMessage()).toEqual({ action: 'keep', id: 'shop', tabIds: [6] });
    expect(toastText()).toBe(translate('memberKept', { name: '🛒 Shop' }));
    expect((await getWorkspaces()).list[0].tabs.at(-1).url).toBe('https://joined.example/');
  });

  it('a tab its rules take in can be kept in it too; one of its own tabs can be taken out (it stays open)', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('wrike', [SHOP, WRIKE]) });
    selectCard(switcher, 'Task');
    key('F10', { shiftKey: true });
    expect(menuLabels()).toContain(translate('memberKeep', { name: 'Wrike' }));
    key('Escape', { target: allByTestId('menu-item')[0] });
    await switcher.switchWorkspace('shop');
    await realBackground();
    selectCard(switcher, 'Shop PR');
    key('F10', { shiftKey: true });
    expect(menuLabels()).not.toContain(translate('memberKeep', { name: '🛒 Shop' }));
    menuItem(translate('memberRemove', { name: '🛒 Shop' })).click();
    await waitFor(() => !openCards().some((card) => titleOf(card) === 'Shop PR'));
    expect(lastWorkspaceMessage()).toEqual({ action: 'remove', id: 'shop', memberIds: ['pr'] });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  });
});

describe('the workspaces’ closed tabs in the search', () => {
  const type = (text) => { const box = byTestId('search'); box.value = text; box.dispatchEvent(new Event('input')); };

  it('a closed tab of any workspace is found, with the workspace it is in; Enter opens it there, a middle-click behind', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    type('wiki');
    await waitFor(() => allByTestId('dropdown-row-member').length === 1);
    const row = byTestId('dropdown-row-member');
    expect(byTestId('dropdown-title', row).textContent).toBe('Shop wiki');
    expect(byTestId('dropdown-workspace-tag', row).textContent).toBe(translate('memberIn', { name: '🛒 Shop' }));
    expect(byTestId('dropdown-workspace-tag', row).dataset.groupColor).toBe('green');
    expect(byTestId('dropdown-source-member', row).getAttribute('aria-label')).toBe(translate('sourceWorkspace'));
    answering({ ok: true, opened: 1, tabId: 9, tabIds: [9] });
    row.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    await waitFor(() => workspaceMessages().length === 1);
    expect(lastWorkspaceMessage()).toEqual({ action: 'open-members', id: 'shop', memberIds: ['wiki'], sourceTabId: switcher.CONTEXT.sourceTab, focus: false });
    type('faq');
    await waitFor(() => allByTestId('dropdown-row-member').length === 1);
    key('Enter');
    await waitFor(() => finished());
    expect(lastWorkspaceMessage()).toEqual({ action: 'open-members', id: 'docs', memberIds: ['faq'], sourceTabId: switcher.CONTEXT.sourceTab, focus: true });
  });

  it('in:workspace (and its filter button) keeps only them; the button is there only while there are workspaces', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    type('shop');
    await waitFor(() => switcher.state.dropdown.items.length > 2);
    expect(byTestId('search-source-workspace')).not.toBe(null);
    expect(byTestId('search-source-label', byTestId('search-source-workspace')).textContent).toBe(translate('searchSource', { source: 'workspace' }));
    expect(switcher.state.dropdown.items.map((row) => row.kind)).toEqual(expect.arrayContaining(['tab', 'member']));
    type('shop in:workspace');
    await waitFor(() => switcher.state.dropdown.items.every((row) => row.kind === 'member'));
    expect(switcher.state.dropdown.items.map((row) => row.member.title).sort()).toEqual(['Board', 'Shop wiki']); // (Board's address has shop in it)
    const none = await boot({ tabs: TABS(), beforeImport: () => chrome.storage.local.remove(KEY.WORKSPACES) });
    type('news');
    await waitFor(() => none.state.dropdown.items.length > 0);
    expect(byTestId('search-source-workspace')).toBe(null);
  });

  it('one closed just now is a recently closed one too: in:closed and the Closed filter find it (its workspace’s closed tab, saying when it closed)', async () => {
    const closedAt = Math.floor(Date.now() / 1000) - 120;
    chrome._data.closed = [{ lastModified: closedAt, tab: { sessionId: 's1', url: WIKI, title: 'Shop wiki' } }];
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await waitFor(() => switcher.state.closed.length === 1);
    const all = switcher.dropdownRows('wiki');
    expect(all.map((row) => [row.kind, row.member.id])).toEqual([['member', 'wiki']]);
    expect(all.counts).toMatchObject({ all: 1, workspace: 1, closed: 1 });
    expect(switcher.rowSources(all[0])).toEqual(['workspace', 'closed']);
    for (const rows of [switcher.dropdownRows('wiki in:closed'), switcher.dropdownRows('wiki', { source: 'closed' }), switcher.dropdownRows('wiki in:workspace')]) expect(rows.map((row) => row.kind)).toEqual(['member']);
    type('wiki in:closed');
    await waitFor(() => allByTestId('dropdown-row-member').length === 1);
    expect(byTestId('dropdown-subtitle', byTestId('dropdown-row-member')).textContent).toBe(['wiki.example', translate('closedLabel'), timeAgo(closedAt)].join(' · '));
    expect(switcher.dropdownRows('board in:closed').map((row) => row.kind)).toEqual(['google']); // (closed long ago: a workspace's closed tab only)
  });

  it('a page open in a tab is that tab’s result, not a closed one', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    type('shop pr');
    await waitFor(() => switcher.state.dropdown.items.length > 0);
    expect(switcher.state.dropdown.items.filter((row) => row.kind === 'member')).toEqual([]);
    expect(switcher.state.dropdown.items[0].entry.tab.url).toBe(PR);
  });
});

describe('fast with many', () => {
  // The size to check: 500 tabs in 10 windows, and 40 workspaces of 300 tabs each whose titles the words typed find. What is
  // checked is the work each step does (the addresses it parses, what it makes again), not how long it takes, which depends
  // on what else the computer is doing (the tests run side by side): node's URL (as quick as a browser's, where jsdom's is a
  // thousand times slower) counts the addresses parsed.
  it('500 tabs and 40 workspaces of 300 tabs each: drawn again, read again and searched without going through their tabs again', async () => {
    let parsed = 0;
    vi.stubGlobal('URL', class extends NodeUrl { constructor(...parameters) { parsed++; super(...parameters); } });
    try {
      const tabs = Array.from({ length: 500 }, (unused, i) => tab('Pull request ' + i, 'https://site' + (i % 50) + '.example/page/' + i, { windowId: 1 + (i % 10) }));
      // (the first two tabs of each are open, the rest closed)
      const list = Array.from({ length: 40 }, (unused, workspaceIndex) => ({
        id: 'w' + workspaceIndex, name: 'W' + workspaceIndex, color: 'blue',
        tabs: Array.from({ length: 300 }, (unusedToo, memberIndex) => ({ id: 'm' + memberIndex, title: 'Pull request ' + memberIndex + ' of W' + workspaceIndex, url: memberIndex < 2 ? 'https://site' + memberIndex + '.example/page/' + memberIndex : 'https://dev.azure.com/contoso/W' + workspaceIndex + '/_git/web/pullrequest/' + memberIndex })),
      }));
      const switcher = await boot({ tabs, beforeImport: withWorkspaces('w0', list) });
      await tick(20); // (the search's fields of their closed tabs: worked out once drawn, when the computer has a moment)
      expect(switcher.state.tabs).toHaveLength(50); // (this window's; the others' are known: two of them are W0's)
      expect(switcher.state.workspaceOthers).toHaveLength(450);
      expect(members()).toHaveLength(298);
      const index = switcher.workspaceMembership(), closed = switcher.closedMemberList(), workspaces = switcher.state.workspaces;
      expect(closed).toHaveLength(40 * 298);
      // Typing, letter by letter, then a pause (every page scored again): the first letter looks at this window's tabs not
      // drawn (what each is on its site), not at the closed ones, worked out already; after it, no address is parsed and
      // nothing is worked out again.
      parsed = 0;
      expect(switcher.dropdownRows('p').counts.workspace).toBe(40 * 298);
      expect(parsed).toBeLessThanOrEqual(50);
      parsed = 0;
      for (const typed of ['pu', 'pul', 'pull', 'pull r', 'pull re', 'pull req']) expect(switcher.dropdownRows(typed).counts.workspace, typed).toBe(40 * 298);
      switcher.fullPass();
      expect(switcher.dropdownRows('pull request 7 of w3').filter((row) => row.kind === 'member').map((row) => row.member.title)[0]).toBe('Pull request 7 of W3');
      expect(parsed).toBe(0);
      expect(switcher.workspaceMembership()).toBe(index);
      expect(switcher.closedMemberList()).toBe(closed);
      // Drawn again, nothing changed: every card is kept.
      const before = members();
      switcher.refresh();
      expect(members().every((card, i) => card === before[i])).toBe(true);
      // Read again (the background said which tab is whose): the workspaces are the same objects, nothing of them parsed again.
      parsed = 0;
      await switcher.readWorkspaces();
      expect(switcher.state.workspaces).toBe(workspaces);
      expect(switcher.closedMemberList()).not.toBe(closed); // (another membership: the list again, from what each tab had)
      switcher.dropdownRows('pull re');
      expect(parsed).toBe(0);
    } finally { vi.unstubAllGlobals(); }
  }, 60000);
});

