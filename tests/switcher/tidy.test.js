// The switcher's side of: tabs updated in the background, related tabs (Alt+L, Alt+B), a site's tabs, tidying old tabs,
// and the search that learns what you choose.
import { describe, it, expect } from 'vitest';
import { key, waitFor, tick } from '../helpers/switcher.js';
import { boot as quietBoot } from '../helpers/quiet-boot.js';
import { byTestId, allByTestId, openCards, titleOf, selectedTitle } from '../helpers/switcher-ui.js';
import { menuLabels, menuItem, openSubmenu } from '../helpers/menus.js';
import { translate } from '../../utils/translations.js';
import { MESSAGE, KEY } from '../../utils/constants.js';

const tab = (title, url, more = {}) => ({ title, url, ...more });
const card = (title) => openCards().find((x) => titleOf(x) === title);
const typeInSearch = (text) => { const box = byTestId('search'); box.focus(); box.value = text; box.dispatchEvent(new Event('input', { bubbles: true })); };
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const DAY = 864e5;

describe('updated in the background', () => {
  const tabs = () => [tab('Start', 'https://start.example/'), tab('Build', 'https://ci.example/9'), tab('Docs', 'https://docs.example/')];
  it('its card says "Updated", the filter shows only those, and the search finds them by "updated"', async () => {
    const switcher = await quietBoot({ tabs: tabs(), beforeImport: async () => { const build = chrome._data.tabs.find((x) => x.title === 'Build'); await chrome.storage.session.set({ [KEY.CHANGED]: { [build.id]: Date.now() } }); } });
    expect(byTestId('card-updated', card('Build')).textContent).toBe(translate('updatedTag'));
    expect(byTestId('card-updated', card('Docs'))).toBe(null);
    byTestId('filter-updated').click();
    expect(openCards().map(titleOf)).toEqual(['Build']);
    switcher.state.query = 'updated';
    switcher.deriveSearch();
    expect(switcher.state.found.map((entry) => entry.tab.title)).toEqual(['Build']);
  });
  it('Settings -> Cards off: no tag, no filter', async () => {
    await quietBoot({ tabs: tabs(), preferences: { markUpdated: false }, beforeImport: async () => { const build = chrome._data.tabs.find((x) => x.title === 'Build'); await chrome.storage.session.set({ [KEY.CHANGED]: { [build.id]: Date.now() } }); } });
    expect(allByTestId('card-updated')).toEqual([]);
    expect(byTestId('filter-updated')).toBe(null);
  });
});

describe('related tabs', () => {
  const family = () => {
    const tabs = [tab('Start', 'https://start.example/'), tab('Board', 'https://dev.azure.com/contoso/Shop/_boards/board/t/Team'), tab('PR 42', 'https://dev.azure.com/contoso/Shop/_git/web/pullrequest/42'),
      tab('PR 42 files', 'https://dev.azure.com/contoso/Shop/_git/web/pullrequest/42?_a=files'), tab('Item 88', 'https://dev.azure.com/contoso/Shop/_workitems/edit/88'), tab('Elsewhere', 'https://else.example/')];
    return tabs;
  };
  const linkOpeners = () => {
    const [, board, pr, files, item] = chrome._data.tabs;
    pr.openerTabId = board.id; files.openerTabId = pr.id; // (Item 88 is related only by what the page names)
    return { board, pr, files, item };
  };
  it('Alt+L shows the tab and its related ones, each saying why; the background’s answer adds those its text names; Esc goes back', async () => {
    let ids;
    const switcher = await quietBoot({ tabs: family(), beforeImport: () => { ids = linkOpeners(); } });
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.RELATED ? { related: [{ tabId: ids.item.id, why: 'named' }] } : undefined));
    switcher.select(switcher.state.entries.findIndex((entry) => entry.tab && entry.tab.title === 'PR 42'));
    key('l', { code: 'KeyL', altKey: true });
    await waitFor(() => switcher.state.related);
    expect(openCards().map(titleOf).sort()).toEqual(['Board', 'Item 88', 'PR 42', 'PR 42 files']);
    const why = (title) => byTestId('card-related-why', card(title))?.textContent;
    expect([why('Board'), why('PR 42 files'), why('Item 88'), why('PR 42')]).toEqual(['opener', 'opened', 'named', undefined].map((reason) => reason && translate('relatedWhy', { why: reason })));
    expect(byTestId('actions-count').textContent).toContain(translate('relatedCount', { count: 3 }));
    key('Escape');
    expect(switcher.state.related).toBe(null);
    expect(openCards()).toHaveLength(6);
    expect(selectedTitle()).toBe('PR 42');
  });
  it('Alt+B selects the tab the selected one was opened from; a tab opened from none says so', async () => {
    const switcher = await quietBoot({ tabs: family(), beforeImport: () => { linkOpeners(); } });
    switcher.select(switcher.state.entries.findIndex((entry) => entry.tab && entry.tab.title === 'PR 42 files'));
    key('b', { code: 'KeyB', altKey: true });
    expect(selectedTitle()).toBe('PR 42');
    key('b', { code: 'KeyB', altKey: true });
    expect(selectedTitle()).toBe('Board');
    key('b', { code: 'KeyB', altKey: true });
    expect(byTestId('toast').textContent).toContain(translate('openerNone'));
  });
  it('nothing related: says so, and stays where it was', async () => {
    const switcher = await quietBoot({ tabs: [tab('Start', 'https://start.example/'), tab('Alone', 'https://alone.example/')] });
    await switcher.showRelated(switcher.state.entries[0]);
    expect(switcher.state.related).toBe(null);
    expect(byTestId('toast').textContent).toContain(translate('relatedNone'));
  });
});

describe('a site’s tabs, and tidying old ones', () => {
  const tabs = () => [tab('Start', 'https://start.example/'), tab('PR', 'https://github.com/acme/api/pull/1'), tab('Issue', 'https://github.com/acme/api/issues/2'), tab('Other repo', 'https://github.com/acme/web')];
  it('the card’s menu groups or closes the tabs of its project (the repository here); Undo brings them back', async () => {
    const switcher = await quietBoot({ tabs: tabs(), context: { direction: 0 } });
    switcher.cardMenu(switcher.state.entries.find((entry) => entry.tab && entry.tab.title === 'PR'));
    const group = translate('siteGroup', { count: 2, site: 'acme/api' }), close = translate('siteClose', { count: 2, site: 'acme/api' });
    await openSubmenu(translate('actionMore'));
    expect(menuLabels()).toContain(group);
    key('Escape');
    await openSubmenu(translate('menuCloseMany'));
    expect(menuLabels()).toContain(close);
    menuItem(close).click();
    await waitFor(() => chrome._data.tabs.length === 2);
    expect(chrome._data.tabs.map((x) => x.title).sort()).toEqual(['Other repo', 'Start']);
  });
  it('grouping a site’s tabs makes a group named after it', async () => {
    const switcher = await quietBoot({ tabs: tabs() });
    await switcher.groupSite(switcher.state.tabs.find((x) => x.title === 'PR'));
    expect(chrome.tabs.group).toHaveBeenCalled();
    expect(chrome._data.groups.map((group) => group.title)).toEqual(['acme/api']);
    expect(byTestId('toast').textContent).toContain(translate('siteGrouped', { count: 2, name: 'acme/api' }));
  });
  it('the palette closes or archives the tabs not used for a week', async () => {
    const switcher = await quietBoot({ tabs: [tab('Start', 'https://start.example/'), tab('Old', 'https://old.example/', { lastAccessed: Date.now() - 9 * DAY }), tab('Pinned old', 'https://p.example/', { pinned: true, lastAccessed: Date.now() - 9 * DAY })] });
    expect(switcher.oldTabs().map((x) => x.title)).toEqual(['Old']);
    expect(switcher.paletteActions().map((action) => action.id)).toEqual(expect.arrayContaining(['close-old', 'archive-old']));
  });
  it('tabs the automatic tidying archived are said once, with a button to see them', async () => {
    await quietBoot({ tabs: [tab('Start', 'https://start.example/')], beforeImport: () => chrome.storage.session.set({ [KEY.TIDIED]: { count: 3, days: 7, t: 1 } }) });
    await waitFor(() => byTestId('toast') && !byTestId('toast').hidden);
    expect(byTestId('toast').textContent).toContain(translate('tidiedArchived', { count: 3 }));
    expect(chrome.storage.session._data.has(KEY.TIDIED)).toBe(false);
  });
});

describe('the search learns what you choose', () => {
  const tabs = () => [tab('Start', 'https://start.example/'), tab('Pipeline runs', 'https://ci.example/runs'), tab('Pipeline settings', 'https://ci.example/settings')];
  it('what was chosen for these words (or for longer ones starting with them) comes first', async () => {
    const switcher = await quietBoot({ tabs: tabs(), beforeImport: () => chrome.storage.local.set({ [KEY.CHOICES]: { pipeline: { 'https://ci.example/settings': { c: 2, t: Date.now() } } } }) });
    typeInSearch('pipe');
    await waitFor(() => switcher.state.choices && Object.keys(switcher.state.choices).length);
    await nextFrame();
    expect(switcher.state.dropdown.items.map((row) => row.entry.tab.title)).toEqual(['Pipeline settings', 'Pipeline runs']);
  });
  it('choosing a result tells the background, which keeps it; not with Settings -> Search off', async () => {
    const switcher = await quietBoot({ tabs: tabs() });
    typeInSearch('pipeline');
    await nextFrame();
    key('ArrowDown');
    key('Enter');
    await tick(0);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.CHOICE, typed: 'pipeline', key: switcher.state.dropdown.items[1].key });
  });
  it('Settings -> Search -> Learn off: nothing is told, nothing learned is used', async () => {
    const switcher = await quietBoot({ tabs: tabs(), preferences: { learnSearch: false }, beforeImport: () => chrome.storage.local.set({ [KEY.CHOICES]: { pipeline: { 'https://ci.example/settings': { c: 2, t: Date.now() } } } }) });
    typeInSearch('pipeline');
    await nextFrame();
    expect(switcher.state.dropdown.items.map((row) => row.entry.tab.title)).toEqual(['Pipeline runs', 'Pipeline settings']);
    key('Enter');
    await tick(0);
    expect(chrome.runtime.sendMessage.mock.calls.some(([message]) => message && message.type === MESSAGE.CHOICE)).toBe(false);
  });
});
