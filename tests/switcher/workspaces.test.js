// Workspaces in the switcher: their buttons, switching (a press, Alt+Shift+digit, the palette), making one, editing it in
// Settings, adding a site to one; and a launch that starts with words in the search box (Alt+Shift+F on a page).
import { describe, it, expect } from 'vitest';
import { key, waitFor, tick } from '../helpers/switcher.js';
import { boot as quietBoot } from '../helpers/quiet-boot.js';
import { byTestId, allByTestId, openCards, titleOf } from '../helpers/switcher-ui.js';
import { translate } from '../../utils/translations.js';
import { KEY } from '../../utils/constants.js';
import { getWorkspaces } from '../../utils/workspaces.js';

const tab = (title, url, more = {}) => ({ title, url, ...more });
const TABS = () => [tab('Start', 'https://start.example/'), tab('Shop PR', 'https://dev.azure.com/contoso/Shop/_git/web/pullrequest/42'), tab('Shop build', 'https://dev.azure.com/contoso/Shop/_build/results?buildId=9'), tab('Task', 'https://www.wrike.com/open.htm?id=7'), tab('News', 'https://news.example/')];
const SHOP = { id: 'shop', name: 'Shop', color: 'green', key: 1, sites: ['dev.azure.com/contoso/shop'], groups: [], pinned: false, pages: [] };
const WRIKE = { id: 'wrike', name: 'Wrike', color: 'red', key: 2, sites: ['wrike.com'], groups: [], pinned: false, pages: [] };
const withWorkspaces = (current = null, list = [SHOP, WRIKE]) => () => chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current } });
const chipNames = () => allByTestId('workspace-chip-name').map((x) => x.textContent);
const shown = () => openCards().map(titleOf).sort();

describe('the workspaces’ buttons', () => {
  it('with none yet: only a small "+ Workspace"', async () => {
    await quietBoot({ tabs: TABS() });
    expect(allByTestId('workspace-chip')).toEqual([]);
    expect(byTestId('workspace-new-label').textContent).toBe(translate('workspaceFirst'));
  });

  it('All, then each with its tabs counted; the one in use pressed, and only its tabs shown', async () => {
    await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    expect(chipNames()).toEqual(['Shop', 'Wrike']);
    expect(allByTestId('workspace-count').map((x) => x.textContent)).toEqual(['2', '1']);
    expect(allByTestId('workspace-chip').map((x) => x.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    expect(byTestId('workspace-all').getAttribute('aria-pressed')).toBe('false');
    expect(shown()).toEqual(['Shop PR', 'Shop build']);
  });

  it('a press switches, and it stays the one in use for the next opens', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces() });
    expect(shown()).toHaveLength(5);
    allByTestId('workspace-chip')[1].click();
    expect(shown()).toEqual(['Task']);
    await tick(0);
    expect((await getWorkspaces()).current).toBe('wrike');
    byTestId('workspace-all').click();
    expect(shown()).toHaveLength(5);
    expect(switcher.state.workspace).toBe(null);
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
    expect(byTestId('toast').textContent).toContain(translate('pageToastNoWorkspace', { key: '7' }));
  });

  it('an empty one says what to do', async () => {
    await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('docs', [{ ...SHOP, id: 'docs', name: 'Docs', sites: ['docs.example'] }]) });
    expect(openCards()).toEqual([]);
    expect(byTestId('open-empty').textContent).toBe(translate('workspaceEmpty', { name: 'Docs' }));
  });

  it('the palette switches to each one, and back to all tabs', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    const ids = switcher.paletteActions().map((action) => action.id);
    expect(ids).toEqual(expect.arrayContaining(['workspace-wrike', 'workspace-all', 'workspace-new']));
    expect(ids).not.toContain('workspace-shop'); // (in use)
  });
});

describe('making and changing them', () => {
  it('+ makes one of the selected card’s site (its project here), with the next free key, and opens it in Settings', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces(null, [WRIKE]) });
    switcher.select(switcher.state.entries.findIndex((entry) => entry.tab && entry.tab.title === 'Shop build'));
    byTestId('workspace-new').click();
    await waitFor(() => byTestId('settings-panel-workspaces') && !byTestId('settings-panel-workspaces').hidden);
    const { list } = await getWorkspaces();
    expect(list.map((x) => [x.name, x.key, x.sites])).toEqual([['Wrike', 2, ['wrike.com']], ['Shop', 1, ['dev.azure.com/contoso/shop']]]);
    expect(document.activeElement).toBe(allByTestId('workspace-name-input')[1]);
  });

  it('Settings saves a renamed one a moment after typing stops; Delete removes it, Undo brings it back', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    await switcher.editWorkspace('shop');
    const name = allByTestId('workspace-name-input')[0];
    name.value = 'Shop team';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(500); // (saved a moment after typing stops)
    expect((await getWorkspaces()).list[0].name).toBe('Shop team');
    await waitFor(() => chipNames()[0] === 'Shop team');
    allByTestId('workspace-delete')[0].click();
    await waitFor(() => switcher.state.workspaces.length === 1);
    expect(switcher.state.workspace).toBe(null);
    byTestId('toast').querySelector('button').click();
    await waitFor(() => switcher.state.workspaces.length === 2);
    expect(switcher.state.workspace).toBe('shop');
  });

  it('a key another one has can’t be chosen twice', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await switcher.editWorkspace('wrike');
    const options = [...allByTestId('workspace-key')[1].options];
    expect(options.find((option) => option.value === '1').disabled).toBe(true); // Shop's
    expect(options.find((option) => option.value === '2').disabled).toBe(false); // its own
  });

  it('a card’s menu adds its site to a workspace', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces(null, [WRIKE]) });
    await switcher.addSiteToWorkspace(switcher.state.tabs.find((x) => x.title === 'News'), 'wrike');
    expect((await getWorkspaces()).list[0].sites).toEqual(['wrike.com', 'news.example']);
    expect(byTestId('toast').textContent).toContain(translate('workspaceSiteAdded', { site: 'news.example', name: 'Wrike' }));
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

describe('the audit’s cases', () => {
  it('a name and addresses typed one right after the other are both saved', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces(null, [WRIKE]) });
    await switcher.editWorkspace('wrike');
    const name = allByTestId('workspace-name-input')[0], sites = allByTestId('workspace-sites')[0];
    name.value = 'Tasks';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    sites.value = 'wrike.com\napp.wrike.com';
    sites.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(500); // (saved a moment after typing stops)
    expect((await getWorkspaces()).list[0]).toMatchObject({ name: 'Tasks', sites: ['wrike.com', 'app.wrike.com'] });
  });
  it('a shortcut another workspace has is shown as one that can’t be chosen, and choosing it does nothing', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces() });
    await switcher.editWorkspace('wrike');
    const themed = byTestId('select-workspace-key', allByTestId('settings-workspace')[1]);
    themed.click();
    const taken = allByTestId('menu-item').find((item) => item.textContent.includes('Shop'));
    expect(taken.getAttribute('aria-disabled')).toBe('true');
    taken.click();
    await tick(0);
    expect((await getWorkspaces()).list.map((x) => x.key)).toEqual([1, 2]);
  });
});
