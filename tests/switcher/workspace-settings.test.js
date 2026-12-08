// Settings -> Workspaces: how they behave (where a closed one's tabs open, what new tabs do, what leaving one does, loading
// only when visited, following a tab, the tags), then each workspace as a card that opens from its row: its name, icon,
// colour and shortcut; its tabs (up, down, out; this window's added); what it takes in by itself (closed at first); what can
// be done with it. A new one is made at once, its card open to name it.
import { describe, it, expect } from 'vitest';
import { waitFor, tick, key } from '../helpers/switcher.js';
import { boot, toastText, toastButton, closedMessage } from '../helpers/quiet-boot.js';
import { byTestId, allByTestId } from '../helpers/switcher-ui.js';
import { TABS, SHOP, WRIKE, DOCS, member, withWorkspaces, workspaceMessages, lastWorkspaceMessage, answering, realBackground } from '../helpers/workspaces.js';
import { translate } from '../../utils/translations.js';
import { KEY } from '../../utils/constants.js';
import { getWorkspaces } from '../../utils/workspaces.js';
import { getPreferences } from '../../utils/store.js';

const editor = (id) => document.querySelector(`[data-testid="settings-workspace"][data-workspace="${id}"]`);
const inEditor = (id, testid) => byTestId(testid, editor(id));
const allInEditor = (id, testid) => allByTestId(testid, editor(id));
const menuLabels = () => allByTestId('menu-item').map((item) => (byTestId('menu-item-label', item) || item).textContent);
const menuItem = (label) => allByTestId('menu-item').find((item) => (byTestId('menu-item-label', item) || item).textContent === label);
const type = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
const stored = async (id) => (await getWorkspaces()).list.find((x) => x.id === id);
async function openPane(switcher) {
  await chrome.storage.local.set({ [KEY.VIEW]: { sort: 'recent', collapsed: [], settingsTab: 'workspaces' } });
  await switcher.openSettings();
  await waitFor(() => byTestId('settings-panel-workspaces') && !byTestId('settings-panel-workspaces').hidden);
}

describe('how they behave', () => {
  it('where a closed one’s tabs open, what new tabs opened from one do, what leaving one does: each saved when chosen', async () => {
    const switcher = await boot({ tabs: TABS() });
    await openPane(switcher);
    expect(byTestId('settings-workspaces-how-title').textContent).toBe(translate('settingsWorkspacesHow'));
    const options = (testid) => [...byTestId('settings-' + testid).options].map((option) => [option.value, option.textContent]);
    expect(options('workspace-window')).toEqual([['current', translate('settingsWorkspaceWindowChoice', { choice: 'current' })], ['new', translate('settingsWorkspaceWindowChoice', { choice: 'new' })]]);
    expect(options('workspace-join').map(([value]) => value)).toEqual(['join', 'keep', 'off']);
    expect(options('workspace-leave').map(([value]) => value)).toEqual(['keep', 'sleep', 'close']);
    expect(byTestId('settings-workspace-join-note').textContent).toBe(translate('settingsWorkspaceJoinNote'));
    byTestId('select-settings-workspace-leave').click();
    menuItem(translate('settingsWorkspaceLeaveChoice', { choice: 'sleep' })).click();
    await waitFor(async () => (await getPreferences()).workspaceLeave === 'sleep');
    byTestId('select-settings-workspace-window').click();
    menuItem(translate('settingsWorkspaceWindowChoice', { choice: 'new' })).click();
    await waitFor(async () => (await getPreferences()).workspaceWindow === 'new');
    expect(switcher.state.preferences).toMatchObject({ workspaceLeave: 'sleep', workspaceWindow: 'new' });
  });

  it('loading only when visited, following a tab and the tags: switches that save; the tags go at once', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    expect(byTestId('card-workspace-tag')).not.toBe(null);
    await openPane(switcher);
    for (const [testid, label] of [['workspace-lazy', 'settingsWorkspaceLazy'], ['workspace-follow', 'settingsWorkspaceFollow'], ['show-workspace-tags', 'settingsShowWorkspaceTags']]) {
      expect(byTestId('settings-' + testid).checked).toBe(true);
      expect(byTestId('settings-' + testid + '-label').textContent).toBe(translate(label));
    }
    byTestId('settings-workspace-lazy').click();
    byTestId('settings-show-workspace-tags').click();
    await waitFor(async () => { const preferences = await getPreferences(); return !preferences.workspaceLazy && !preferences.showWorkspaceTags; });
    await waitFor(() => byTestId('card-workspace-tag') === null);
  });
});

describe('each workspace’s card', () => {
  it('a row that opens it: its colour, icon, name, how many of its tabs are open, its shortcut; closed at first (but the only one)', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await openPane(switcher);
    expect(allByTestId('settings-workspace').map((x) => x.dataset.workspace)).toEqual(['shop', 'wrike', 'docs']);
    expect(inEditor('shop', 'workspace-summary-name').textContent).toBe('🛒 Shop');
    expect(inEditor('shop', 'workspace-tab-count').textContent).toBe(translate('workspaceSummary', { state: 'open', open: 2, total: 4 }));
    expect(inEditor('docs', 'workspace-tab-count').textContent).toBe(translate('workspaceSummary', { state: 'closed', open: 0, total: 2 }));
    expect(inEditor('shop', 'workspace-summary-key').textContent).toBe('Alt+Shift+1');
    expect(inEditor('shop', 'workspace-summary').getAttribute('aria-expanded')).toBe('false');
    expect(inEditor('shop', 'workspace-body')).toBe(null);
    inEditor('shop', 'workspace-summary').click();
    expect(inEditor('shop', 'workspace-summary').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(inEditor('shop', 'workspace-summary'));
    expect(inEditor('shop', 'workspace-body').id).toBe(inEditor('shop', 'workspace-summary').getAttribute('aria-controls'));
    inEditor('shop', 'workspace-summary').click();
    expect(inEditor('shop', 'workspace-body')).toBe(null);
    const only = await boot({ tabs: TABS(), beforeImport: withWorkspaces(null, [SHOP]) });
    await openPane(only);
    expect(inEditor('shop', 'workspace-body')).not.toBe(null);
  });

  it('Edit… (its menu) opens Settings at its card, its name selected to type another', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await switcher.editWorkspace('wrike');
    const name = inEditor('wrike', 'workspace-name-input');
    expect(document.activeElement).toBe(name);
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, 'Wrike'.length]);
    expect(inEditor('shop', 'workspace-body')).toBe(null);
  });

  it('one a page’s right-click menu made (a launch asks for its card): Settings at its card, its name selected, a note on how to name it', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces(), context: { show: 'workspace:docs', direction: 0, via: 'icon' } });
    await waitFor(() => switcher.settingsOpen() && editor('docs') && document.activeElement === inEditor('docs', 'workspace-name-input'));
    expect(byTestId('settings-panel-workspaces').hidden).toBe(false);
    expect(inEditor('shop', 'workspace-body')).toBe(null);
    expect(document.activeElement.selectionEnd).toBe('Docs'.length);
    expect(toastText()).toBe(translate('workspaceMadeFromPage', { name: 'Docs' }));
    type(document.activeElement, 'Handbook');
    await waitFor(async () => (await stored('docs')).name === 'Handbook');
  });

  it('…one made just before a switcher prepared earlier opened (it read the workspaces before): read again first; one deleted meanwhile: nothing', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    const workspaces = chrome.storage.local._data.get(KEY.WORKSPACES);
    chrome.storage.local._data.set(KEY.WORKSPACES, { ...workspaces, list: [...workspaces.list, { id: 'fresh', name: 'news.example', color: 'cyan', key: 4, tabs: [member('news', 'https://news.example/', 'News')] }] }); // (as it was made: not heard of yet)
    switcher.showAtLaunch('workspace:fresh');
    await waitFor(() => editor('fresh') && document.activeElement === inEditor('fresh', 'workspace-name-input'));
    expect(toastText()).toBe(translate('workspaceMadeFromPage', { name: 'news.example' }));
    switcher.closeSettings();
    switcher.showAtLaunch('workspace:gone');
    await tick(30);
    expect(switcher.settingsOpen()).toBe(false);
  });

  it('its name and icon save a moment after typing stops; its colour at once; a shortcut another has can’t be chosen', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await switcher.editWorkspace('wrike');
    type(inEditor('wrike', 'workspace-name-input'), 'Tasks');
    type(inEditor('wrike', 'workspace-icon-input'), '✅');
    await waitFor(async () => (await stored('wrike')).icon === '✅');
    expect(await stored('wrike')).toMatchObject({ name: 'Tasks', icon: '✅' });
    await waitFor(() => allByTestId('workspace-chip-name').some((x) => x.textContent === 'Tasks')); // (its button too)
    inEditor('wrike', 'select-workspace-color').click();
    menuItem(translate('groupColorName', { color: 'yellow' })).click();
    await waitFor(async () => (await stored('wrike')).color === 'yellow');
    const options = [...inEditor('wrike', 'workspace-key').options];
    expect(options.find((option) => option.value === '1').disabled).toBe(true); // Shop's
    expect(options.find((option) => option.value === '2').disabled).toBe(false); // its own
    expect(options.find((option) => option.value === '1').textContent).toBe('Alt+Shift+1 · Shop');
  });

  it('…and at once on Enter, on leaving the field, as Settings close, and before Windowful tabs closes (the page goes with it): nothing typed is lost', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await switcher.editWorkspace('wrike');
    const name = inEditor('wrike', 'workspace-name-input');
    type(name, 'Tasks');
    key('Enter');
    const soon = { timeout: 300 }; // (before the 400 ms after the last key it would save at anyway)
    await waitFor(async () => (await stored('wrike')).name === 'Tasks', soon);
    type(name, 'Tasks 2');
    name.dispatchEvent(new Event('change', { bubbles: true })); // (the focus left it)
    await waitFor(async () => (await stored('wrike')).name === 'Tasks 2', soon);
    type(inEditor('wrike', 'workspace-sites'), 'tasks.example');
    inEditor('wrike', 'workspace-sites').dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(async () => (await stored('wrike')).sites?.join() === 'tasks.example', soon);
    type(inEditor('wrike', 'workspace-icon-input'), '✅');
    switcher.closeSettings();
    await waitFor(async () => (await stored('wrike')).icon === '✅', soon);
    await switcher.editWorkspace('wrike');
    type(inEditor('wrike', 'workspace-name-input'), 'Reading');
    await tick(100); // (a moment after the last key: Windowful tabs closes, the frame taken away as it says so)
    switcher.finish('cancel');
    await waitFor(() => closedMessage());
    expect((await stored('wrike')).name).toBe('Reading');
  });

  it('its tabs, in order: each with its icon, title and site, "open" while it is; up and down reorder them, the focus going along', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await switcher.editWorkspace('shop');
    expect(inEditor('shop', 'workspace-members-title').textContent).toBe(translate('workspaceMembers', { count: 4 }));
    const rows = () => allInEditor('shop', 'workspace-member');
    expect(rows().map((row) => byTestId('workspace-member-title', row).textContent)).toEqual(['Shop PR', 'Shop build', 'Board', 'Shop wiki']);
    expect(rows().map((row) => !!byTestId('workspace-member-open', row))).toEqual([true, true, false, false]);
    expect(byTestId('workspace-member-host', rows()[2]).textContent).toBe('board.example');
    expect(byTestId('workspace-member-up', rows()[0]).disabled).toBe(true);
    expect(byTestId('workspace-member-down', rows()[3]).disabled).toBe(true);
    byTestId('workspace-member-down', rows()[2]).click(); // Board below the wiki
    await waitFor(async () => (await stored('shop')).tabs.map((x) => x.id).join() === 'pr,build,wiki,board');
    await waitFor(() => byTestId('workspace-member-title', rows()[3]).textContent === 'Board');
    expect(document.activeElement).toBe(byTestId('workspace-member-up', rows()[3])); // (at the end now: its other button)
    byTestId('workspace-member-up', rows()[1]).click();
    await waitFor(async () => (await stored('shop')).tabs.map((x) => x.id).join() === 'build,pr,wiki,board');
    expect(switcher.state.entries.filter((entry) => entry.kind === 'member').map((entry) => entry.member.id)).toEqual([]); // (no workspace in use)
  });

  it('× takes one out (Undo puts it back); "Add this window’s tabs" adds them', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await realBackground();
    await switcher.editWorkspace('docs');
    byTestId('workspace-member-remove', allInEditor('docs', 'workspace-member')[1]).click();
    await waitFor(() => allInEditor('docs', 'workspace-member').length === 1);
    expect(lastWorkspaceMessage()).toEqual({ action: 'remove', id: 'docs', memberIds: ['faq'] });
    expect(toastText()).toBe(translate('memberRemoved', { count: 1, name: 'Docs' }));
    toastButton().click();
    await waitFor(() => allInEditor('docs', 'workspace-member').length === 2);
    expect(inEditor('docs', 'workspace-add-window').textContent).toBe(translate('workspaceAddWindowTabs', { count: 5 }));
    inEditor('docs', 'workspace-add-window').click();
    await waitFor(() => allInEditor('docs', 'workspace-member').length === 7);
    expect(lastWorkspaceMessage()).toEqual({ action: 'add', id: 'docs', tabIds: switcher.state.tabs.map((x) => x.id), pages: [] });
  });

  it('none yet: it says how to add some', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces(null, [WRIKE]) });
    await openPane(switcher);
    expect(inEditor('wrike', 'workspace-members-empty').textContent).toBe(translate('workspaceMembersEmpty'));
    expect(inEditor('wrike', 'workspace-members')).toBe(null);
  });

  it('"Also include automatically" (its addresses, group names, pinned tabs): closed while it has none; what is typed saves', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await switcher.editWorkspace('shop');
    expect(inEditor('shop', 'workspace-rules').hidden).toBe(true);
    expect(inEditor('shop', 'workspace-rules-toggle').getAttribute('aria-expanded')).toBe('false');
    inEditor('shop', 'workspace-rules-toggle').click();
    expect(inEditor('shop', 'workspace-rules').hidden).toBe(false);
    expect(inEditor('shop', 'workspace-rules-note').textContent).toBe(translate('workspaceRulesNote'));
    type(inEditor('shop', 'workspace-sites'), 'shop.example\napp.shop.example');
    inEditor('shop', 'workspace-pinned').click();
    await waitFor(async () => (await stored('shop')).sites?.length === 2);
    expect(await stored('shop')).toMatchObject({ sites: ['shop.example', 'app.shop.example'], pinned: true });
    await switcher.editWorkspace('wrike');
    expect(inEditor('wrike', 'workspace-rules').hidden).toBe(false); // (it has some)
  });

  it('what can be done with it: switch to it, close it (open) or open it in a new window (closed), duplicate, move up and down, delete (Undo)', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await switcher.editWorkspace('shop');
    await switcher.editWorkspace('docs');
    const actions = (id) => allInEditor(id, 'workspace-actions')[0].querySelectorAll('button');
    expect([...actions('shop')].map((x) => x.dataset.testid)).toEqual(['workspace-use', 'workspace-close', 'workspace-duplicate', 'workspace-move-down', 'workspace-delete']);
    expect([...actions('docs')].map((x) => x.dataset.testid)).toEqual(['workspace-use', 'workspace-open-window', 'workspace-duplicate', 'workspace-move-up', 'workspace-delete']);
    inEditor('docs', 'workspace-move-up').click();
    await waitFor(() => allByTestId('settings-workspace').map((x) => x.dataset.workspace).join() === 'shop,docs,wrike');
    expect(document.activeElement).toBe(inEditor('docs', 'workspace-move-up'));
    inEditor('docs', 'workspace-duplicate').click();
    await waitFor(() => allByTestId('settings-workspace').length === 4);
    expect(allByTestId('settings-workspace')[2].querySelector('[data-testid="workspace-summary-name"]').textContent).toBe(translate('workspaceCopyName', { name: 'Docs' }));
    expect(byTestId('workspace-body', allByTestId('settings-workspace')[2])).not.toBe(null); // (its card open)
    inEditor('wrike', 'workspace-summary').click();
    inEditor('wrike', 'workspace-delete').click();
    await waitFor(() => allByTestId('settings-workspace').length === 3);
    expect(toastText()).toBe(translate('workspaceDeleted', { name: 'Wrike' }));
    toastButton().click();
    await waitFor(() => allByTestId('settings-workspace').length === 4);
    answering({ ok: true, closed: [1, 2], memberIds: ['pr', 'build'] });
    inEditor('shop', 'workspace-close').click();
    await waitFor(() => toastText() === translate('workspaceClosed', { name: '🛒 Shop', count: 2 }));
    expect(lastWorkspaceMessage()).toEqual({ action: 'close', id: 'shop' });
  });

  it('a new one is made at once (of what the menu offers), its card open, its name selected to type another; the one in use stays (it is only set up)', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('wrike', [WRIKE]) });
    answering({ ok: true });
    await openPane(switcher);
    byTestId('settings-workspace-new').click();
    expect(menuLabels()).toEqual([translate('workspaceNewSelected', { count: 1 }), translate('workspaceNewWindow', { count: 5 }), translate('workspaceNewEmpty')]);
    menuItem(translate('workspaceNewEmpty')).click();
    await waitFor(() => allByTestId('settings-workspace').length === 2);
    const made = (await getWorkspaces()).list[1];
    expect(made).toMatchObject({ name: translate('workspaceDefaultName', { number: 2 }), tabs: [], key: 1 });
    const name = inEditor(made.id, 'workspace-name-input');
    expect(document.activeElement).toBe(name);
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, name.value.length]);
    expect(switcher.state.workspace).toBe('wrike');
    expect((await getWorkspaces()).current).toBe('wrike');
    expect(workspaceMessages().filter((message) => message.action === 'switch')).toEqual([]); // (nothing left to the one in use when Windowful tabs closes)
    expect(byTestId('workspace-form')).toBe(null); // (no small card over Settings)
  });

  it('its shortcut, and its name and colour when none is given, come from the workspaces as stored: one made elsewhere meanwhile counts', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces(null, [{ ...WRIKE, key: 1 }]) });
    answering({ ok: true });
    // (a page's right-click menu made one while Windowful tabs was open: it has the next free digit, 2, and the next colour)
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [{ ...WRIKE, key: 1 }, { id: 'page', name: 'Page', color: 'grey', key: 2, tabs: [] }], current: null, last: null } });
    expect(switcher.state.workspaces).toHaveLength(1); // (not read yet)
    await switcher.createWorkspace({ name: '', icon: '', color: '' }, undefined, { use: false });
    const made = (await getWorkspaces()).list[2];
    expect(made).toMatchObject({ name: translate('workspaceDefaultName', { number: 3 }), key: 3, color: 'blue' }); // (red and grey taken)
  });

  it('the focus stays in Settings, on a card’s heading: the copy’s after Duplicate, the one back after Undo of Delete, its own once Close took its button away', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    await realBackground();
    await switcher.editWorkspace('shop');
    await switcher.editWorkspace('docs');
    const summary = (id) => inEditor(id, 'workspace-summary');
    inEditor('docs', 'workspace-duplicate').focus();
    inEditor('docs', 'workspace-duplicate').click();
    await waitFor(() => allByTestId('settings-workspace').length === 4);
    const copy = (await getWorkspaces()).list[3];
    expect(copy.name).toBe(translate('workspaceCopyName', { name: 'Docs' }));
    await waitFor(() => document.activeElement === summary(copy.id));
    inEditor('docs', 'workspace-delete').focus();
    expect(inEditor('docs', 'workspace-delete').getAttribute('aria-haspopup')).toBe('menu'); // (it has tabs: it asks first)
    inEditor('docs', 'workspace-delete').click();
    expect(byTestId('menu').anchor).toBe(inEditor('docs', 'workspace-delete')); // (in place, at the button)
    expect(byTestId('menu-prompt-text').textContent).toBe(translate('workspaceDeleteAsk', { name: 'Docs', count: 2 }));
    key('Escape'); // (only the question goes: Settings stay, the focus back on the button)
    expect(byTestId('menu')).toBe(null);
    expect(byTestId('settings-panel-workspaces').hidden).toBe(false);
    expect(document.activeElement).toBe(inEditor('docs', 'workspace-delete'));
    inEditor('docs', 'workspace-delete').click();
    menuItem(translate('workspaceDelete')).click();
    await waitFor(() => allByTestId('settings-workspace').length === 3);
    expect(document.activeElement).toBe(summary('shop')); // (the first card's)
    toastButton().click();
    await waitFor(() => allByTestId('settings-workspace').length === 4);
    await waitFor(() => document.activeElement === summary('docs'));
    expect(byTestId('settings-panel-workspaces').hidden).toBe(false);
    inEditor('shop', 'workspace-close').focus();
    inEditor('shop', 'workspace-close').click();
    await waitFor(() => toastText() === translate('workspaceClosed', { name: '🛒 Shop', count: 2 }));
    await waitFor(() => !inEditor('shop', 'workspace-close'));
    expect(document.activeElement).toBe(summary('shop')); // (not the search box behind Settings)
  });

  it('with none yet: what they are, in two sentences, and the button for a new one', async () => {
    const switcher = await boot({ tabs: TABS() });
    await openPane(switcher);
    expect(allByTestId('settings-workspace')).toEqual([]);
    expect(byTestId('settings-workspaces-note').textContent).toBe(translate('settingsWorkspacesNote'));
    expect(byTestId('settings-workspace-new')).not.toBe(null);
  });

  it('drawn again when the workspaces change elsewhere; a card whose field has the focus once the focus leaves it', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await switcher.editWorkspace('docs'); // (its name has the focus)
    const name = inEditor('docs', 'workspace-name-input');
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP, WRIKE, { ...DOCS, tabs: [...DOCS.tabs, member('more', 'https://docs.example/more', 'More')] }], current: null, last: null } });
    await tick(100);
    expect(inEditor('docs', 'workspace-name-input')).toBe(name); // (left as it is while it has the focus)
    expect(allInEditor('docs', 'workspace-member')).toHaveLength(2);
    inEditor('docs', 'workspace-summary').focus();
    await waitFor(() => allInEditor('docs', 'workspace-member').length === 3);
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP, { ...DOCS, tabs: [...DOCS.tabs, member('more', 'https://docs.example/more', 'More')] }], current: null, last: null } }); // (one deleted elsewhere)
    await waitFor(() => allByTestId('settings-workspace').length === 2);
  });
});
