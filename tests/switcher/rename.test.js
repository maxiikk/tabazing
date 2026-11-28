// A tab's own name (its menu's Rename…, F2): shown instead of its page's title wherever Windowful tabs shows the page,
// kept by address, found by the search under both.
import { describe, it, expect, vi } from 'vitest';
import { key, tick, waitFor } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, toastText, toastButton } from '../helpers/quiet-boot.js';
import { menuItem } from '../helpers/menus.js';
import { translate } from '../../utils/translations.js';
import { KEY } from '../../utils/constants.js';

const tab = (title, url) => ({ title, url });
const tabs = () => [tab('Alpha', 'https://alpha.example/'), tab('Boards - Azure DevOps', 'https://dev.azure.com/contoso/Shop/_boards/board'), tab('Charlie', 'https://charlie.example/')];
const BOARD = 'https://dev.azure.com/contoso/Shop/_boards/board';
const stored = async () => (await chrome.storage.local.get(KEY.TITLES))[KEY.TITLES] || {};
const named = (titles) => ({ beforeImport: () => chrome.storage.local.set({ [KEY.TITLES]: Object.fromEntries(Object.entries(titles).map(([url, n]) => [url, { u: url, n, t: Date.now() }])) }) });
const select = (switcher, title) => switcher.select(switcher.state.entries.findIndex((entry) => entry.tab && entry.tab.title === title));
const rename = async (name) => { byTestId('rename-name').value = name; byTestId('rename-editor').requestSubmit(); await waitFor(() => !byTestId('rename-editor')); await tick(20); };

describe('renaming a tab', () => {
  it('Rename… in its menu: a card at its title with the name selected; Save shows the new name on its card (its tooltip keeps the page’s title)', async () => {
    const switcher = await boot({ tabs: tabs() });
    select(switcher, 'Boards - Azure DevOps');
    key('F10', { shiftKey: true });
    menuItem(translate('renameTab')).click();
    const editor = byTestId('rename-editor');
    expect(editor.getAttribute('role')).toBe('dialog');
    expect(byTestId('rename-title').textContent).toBe(translate('renameTitle'));
    expect(byTestId('rename-note').textContent).toBe(translate('renameNote'));
    const input = byTestId('rename-name');
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Boards - Azure DevOps');
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    expect(byTestId('rename-reset').hidden).toBe(true); // (no name yet)
    await rename('  Sprint\n board ');
    expect(await stored()).toEqual({ [BOARD]: { u: BOARD, n: 'Sprint board', t: expect.any(Number) } });
    expect(byTestId('card-title', cardOf('Sprint board'))).not.toBe(null);
    expect(cardOf('Sprint board').title).toBe('Boards - Azure DevOps\n' + BOARD);
    expect(toastText()).toBe(translate('renamedTab', { name: 'Sprint board' }));
    expect(document.activeElement).toBe(byTestId('search'));
  });

  it('F2 names the selected tab; Undo gives back what it was called', async () => {
    const switcher = await boot({ tabs: tabs() });
    select(switcher, 'Charlie');
    const event = key('F2');
    expect(event.defaultPrevented).toBe(true);
    await rename('Mine');
    expect(cardOf('Mine')).not.toBe(undefined);
    toastButton().click();
    await waitFor(() => cardOf('Charlie'));
    expect(await stored()).toEqual({});
  });

  it('Esc, or a press outside it, leaves the name as it was', async () => {
    const switcher = await boot({ tabs: tabs() });
    select(switcher, 'Charlie');
    key('F2');
    byTestId('rename-name').value = 'Nope';
    key('Escape', { target: byTestId('rename-name') });
    expect(byTestId('rename-editor')).toBe(null);
    key('F2');
    byTestId('rename-name').value = 'Nope';
    await tick(5); // (it listens for presses outside from just after it opens: not the press that opened it)
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(byTestId('rename-editor')).toBe(null);
    await tick(20);
    expect(await stored()).toEqual({});
    expect(cardOf('Charlie')).not.toBe(undefined);
  });

  it('"Use the page’s title" takes the name off; so does saving it empty, or saving the page’s own title', async () => {
    const switcher = await boot({ tabs: tabs(), ...named({ 'https://charlie.example/': 'Chuck' }) });
    expect(cardOf('Chuck')).not.toBe(undefined);
    select(switcher, 'Charlie');
    key('F2');
    expect(byTestId('rename-name').value).toBe('Chuck');
    expect(byTestId('rename-name').placeholder).toBe('Charlie');
    expect(byTestId('rename-reset').hidden).toBe(false);
    byTestId('rename-reset').click();
    await waitFor(() => cardOf('Charlie'));
    expect(toastText()).toBe(translate('renameRemoved'));
    expect(await stored()).toEqual({});
    for (const name of ['Again', '   ', 'Again', ' Charlie ']) {
      select(switcher, 'Charlie');
      if (!byTestId('rename-editor')) key('F2');
      await rename(name);
    }
    expect(await stored()).toEqual({});
    expect(cardOf('Charlie')).not.toBe(undefined);
  });

  it('nothing changed: nothing is saved, nothing said', async () => {
    const switcher = await boot({ tabs: tabs() });
    select(switcher, 'Charlie');
    key('F2');
    chrome.storage.local.set.mockClear();
    await rename('Charlie');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(byTestId('toast').hidden).toBe(true);
  });

  it('only an open tab’s card, and only an address it can keep', async () => {
    const LONG = 'https://long.example/?q=' + 'a'.repeat(2100);
    chrome._data.closed = [{ lastModified: Math.floor(Date.now() / 1000) - 60, tab: { sessionId: 'c1', url: 'https://gone.example/', title: 'Gone' } }];
    const switcher = await boot({ tabs: [...tabs(), tab('Long', LONG)] });
    switcher.renameTab(switcher.state.entries.find((entry) => entry.kind === 'closed'));
    switcher.renameTab(null);
    expect(byTestId('rename-editor')).toBe(null);
    select(switcher, 'Long');
    key('F2');
    expect(byTestId('rename-editor')).toBe(null);
    expect(toastText()).toBe(translate('urlTooLong'));
  });
});

describe('where the name shows', () => {
  it('every tab of that page, its card in Recently closed, the big preview (the page’s title as its tooltip), the palette', async () => {
    chrome._data.closed = [{ lastModified: Math.floor(Date.now() / 1000) - 60, tab: { sessionId: 'c1', url: 'https://gone.example/', title: 'Gone page' } }];
    const switcher = await boot({ tabs: [...tabs(), tab('Charlie again', 'https://charlie.example/#part')], ...named({ 'https://charlie.example/': 'Chuck', 'https://gone.example/': 'Old friend' }) });
    expect(allByTestId('card-tab').filter((card) => byTestId('card-title', card).textContent === 'Chuck')).toHaveLength(2);
    expect(cardOf('Old friend', 'closed')).not.toBe(undefined);
    switcher.openBig(switcher.state.entries.find((entry) => entry.tab && entry.tab.title === 'Charlie'));
    expect(byTestId('big-preview-title').textContent).toBe('Chuck');
    expect(byTestId('big-preview-title').title).toBe('Charlie');
    switcher.closeBig();
    expect(switcher.tabName(switcher.state.tabs.find((x) => x.title === 'Charlie'))).toBe('Chuck');
    expect(switcher.tabName(switcher.state.tabs.find((x) => x.title === 'Alpha'))).toBe('Alpha');
  });

  it('sorted by name, by its name', async () => {
    const switcher = await boot({ tabs: tabs(), ...named({ 'https://alpha.example/': 'Zulu' }) });
    switcher.setSort('name');
    expect(switcher.state.entries.filter((entry) => entry.kind === 'tab').map((entry) => switcher.tabTitle(entry.tab))).toEqual(['Boards - Azure DevOps', 'Charlie', 'Zulu']);
  });

  it('copied as Markdown, and bookmarked, by its name', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const switcher = await boot({ tabs: tabs(), ...named({ 'https://charlie.example/': 'Chuck [old]' }) });
    await switcher.copyLinks(switcher.state.tabs.filter((x) => x.title === 'Charlie' || x.title === 'Alpha'), 'markdown');
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('- [Chuck \\[old\\]](https://charlie.example/)'));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('- [Alpha](https://alpha.example/)'));
    expect(switcher.pageOf(switcher.state.tabs.find((x) => x.title === 'Charlie'))).toEqual({ title: 'Chuck [old]', url: 'https://charlie.example/' });
    vi.unstubAllGlobals();
  });
});

describe('the search finds it by both', () => {
  const type = async (switcher, text) => { const box = byTestId('search'); box.focus(); box.value = text; box.dispatchEvent(new Event('input', { bubbles: true })); switcher.flushSearch(); };

  it('by its name and by its page’s title; its result shows the name, then its site and its page’s title', async () => {
    const switcher = await boot({ tabs: tabs(), ...named({ [BOARD]: 'Sprint board' }) });
    await type(switcher, 'sprint');
    expect(switcher.state.found.map((entry) => entry.tab.title)).toEqual(['Boards - Azure DevOps']);
    const row = byTestId('dropdown-row-tab');
    expect(byTestId('dropdown-title', row).textContent).toBe('Sprint board');
    expect(byTestId('dropdown-subtitle', row).textContent).toBe('dev.azure.com · Boards - Azure DevOps');
    await type(switcher, 'azure devops');
    expect(switcher.state.found.map((entry) => entry.tab.title)).toEqual(['Boards - Azure DevOps']);
    expect(switcher.matchTier('sprint', switcher.state.tabs.find((x) => x.url === BOARD))).toBe(3); // (its name starts with it: as a title would)
  });

  it('a closed page with a name is found by it too', async () => {
    chrome._data.closed = [{ lastModified: Math.floor(Date.now() / 1000) - 60, tab: { sessionId: 'c1', url: 'https://gone.example/', title: 'Gone page' } }];
    const switcher = await boot({ tabs: tabs(), ...named({ 'https://gone.example/': 'Old friend' }) });
    await type(switcher, 'old friend');
    const rows = switcher.dropdownRows('old friend');
    expect(rows.map((row) => row.kind)).toContain('closed');
    expect(byTestId('dropdown-title', byTestId('dropdown-row-closed')).textContent).toBe('Old friend');
  });
});
