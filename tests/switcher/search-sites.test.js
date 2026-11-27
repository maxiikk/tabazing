// The search for people with many work tabs: what a page is on Azure DevOps, GitHub, Jira or Wrike (its tag, and the
// words it is found by), "site:" and "in:", the filter on top of the results (and Alt+↓ / Alt+↑), searching inside
// pages, and sorting by site.
import { describe, it, expect } from 'vitest';
import { key, waitFor } from '../helpers/switcher.js';
import { boot as quietBoot } from '../helpers/quiet-boot.js';
import { byTestId, allByTestId, titles } from '../helpers/switcher-ui.js';
import { translate } from '../../utils/translations.js';
import { MESSAGE } from '../../utils/constants.js';

const tab = (title, url, more = {}) => ({ title, url, ...more });
const ado = (path) => 'https://dev.azure.com/contoso/Shop' + path;
const typeInSearch = (text) => { const box = byTestId('search'); box.focus(); box.value = text; box.dispatchEvent(new Event('input', { bubbles: true })); };
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const resultTitles = () => allByTestId('dropdown-title', byTestId('search-dropdown')).map((x) => x.textContent);
const WORK = () => [
  tab('Start', 'https://start.example/'),
  tab('Fix the login form', ado('/_git/web/pullrequest/42')),
  tab('Stories', ado('/_boards/board/t/Team/Stories?workitem=88')),
  tab('Nightly', ado('/_build/results?buildId=901')),
  tab('acme/api', 'https://github.com/acme/api'),
  tab('Release notes', 'https://www.wrike.com/open.htm?id=123456'),
];

describe('what a page is on its site', () => {
  it('a pull request is found by "pr 42", its number, "pull request" and its repository; a work item by its number', async () => {
    const switcher = await quietBoot({ tabs: WORK() });
    const found = (query) => { switcher.state.query = query; switcher.deriveSearch(); return switcher.state.found.map((entry) => entry.tab.title); };
    expect(found('pr 42')).toEqual(['Fix the login form']);
    expect(found('pull request')).toEqual(['Fix the login form']);
    expect(found('42')).toEqual(['Fix the login form']);
    expect(found('88')).toEqual(['Stories']);
    expect(found('build 901')).toEqual(['Nightly']);
    expect(found('task 123456')).toEqual(['Release notes']);
  });

  it('its card says what it is ("PR 42", "#88", "Build 901", "Task 123456"), its project in the tag’s tooltip', async () => {
    await quietBoot({ tabs: WORK() });
    const tags = allByTestId('card-site-tag');
    expect(tags.map((x) => x.textContent)).toEqual(expect.arrayContaining(['PR 42', '#88', 'Build 901', 'Repo', 'Task 123456']));
    expect(tags.find((x) => x.textContent === 'PR 42').title).toBe('Shop › web');
    expect(tags.find((x) => x.textContent === 'PR 42').dataset.service).toBe('azure');
  });

  it('Settings -> the tags off: none on the cards, and the pages are still found by those words', async () => {
    const switcher = await quietBoot({ tabs: WORK(), preferences: { showSiteTags: false } });
    expect(allByTestId('card-site-tag')).toEqual([]);
    switcher.state.query = 'pr 42';
    switcher.deriveSearch();
    expect(switcher.state.found.map((entry) => entry.tab.title)).toEqual(['Fix the login form']);
  });
});

describe('site: and in:', () => {
  it('site: alone lists everything of that site or project; with words, only what matches there', async () => {
    await quietBoot({ tabs: WORK() });
    typeInSearch('site:dev.azure.com/contoso/shop');
    await nextFrame();
    expect(resultTitles().sort()).toEqual(['Fix the login form', 'Nightly', 'Stories']);
    typeInSearch('nightly site:github.com');
    await nextFrame();
    expect(resultTitles()).toEqual([]); // nothing there: "Search Google for …" instead
    expect(allByTestId('dropdown-row-google')).toHaveLength(1);
  });

  it('in: keeps one kind of result, and the words in the results are marked without it', async () => {
    const switcher = await quietBoot({ tabs: WORK() });
    switcher.state.closed = [{ id: 'l1', kind: 'tab', url: 'https://old.example/login', title: 'Old login', timestamp: Date.now() - 60e3, count: 1, fields: [['Old login', 'https://old.example/login']] }];
    typeInSearch('login');
    await nextFrame();
    expect(switcher.state.dropdown.items.map((row) => row.kind).sort()).toEqual(['closed', 'tab']);
    typeInSearch('login in:closed');
    await nextFrame();
    expect(switcher.state.dropdown.items.map((row) => row.kind)).toEqual(['closed']);
    expect(allByTestId('search-highlight', byTestId('search-dropdown')).map((x) => x.textContent)).toEqual(['login']);
    expect(byTestId('search-source-closed').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('the search’s filter', () => {
  it('a button per kind it looks through, each with how many results it has; a press shows only that kind', async () => {
    const switcher = await quietBoot({ tabs: WORK() });
    switcher.state.closed = [{ id: 'l1', kind: 'tab', url: 'https://old.example/login', title: 'Old login', timestamp: Date.now() - 60e3, count: 1, fields: [['Old login', 'https://old.example/login']] }];
    typeInSearch('login');
    await nextFrame();
    const bar = byTestId('search-sources');
    expect(bar.getAttribute('role')).toBe('toolbar');
    const count = (source) => byTestId('search-source-count', byTestId('search-source-' + source)).textContent;
    expect([count('all'), count('tabs'), count('closed')]).toEqual(['2', '1', '1']);
    expect(byTestId('search-source-all').getAttribute('aria-pressed')).toBe('true');
    byTestId('search-source-tabs').click();
    expect(switcher.state.searchSource).toBe('tabs');
    expect(switcher.state.dropdown.items.map((row) => row.kind)).toEqual(['tab']);
    expect(byTestId('search-source-tabs').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(byTestId('search')); // (the box keeps the focus)
  });

  it('Alt+↓ / Alt+↑ go to the next kind or the one before; emptying the search starts again with everything', async () => {
    const switcher = await quietBoot({ tabs: WORK() });
    typeInSearch('login');
    await nextFrame();
    key('ArrowDown', { altKey: true });
    expect(switcher.state.searchSource).toBe('tabs');
    key('ArrowUp', { altKey: true });
    expect(switcher.state.searchSource).toBe('all');
    key('ArrowUp', { altKey: true }); // round to the last one shown
    expect(switcher.state.searchSource).toBe('history');
    key('Escape');
    expect(switcher.state.searchSource).toBe('all');
    expect(byTestId('search-sources')).toBe(null);
  });

  it('only the kinds Settings -> Search looks through have a button', async () => {
    await quietBoot({ tabs: WORK(), preferences: { searchArchive: false, searchClosed: false, searchPages: false } });
    typeInSearch('login');
    await nextFrame();
    expect(allByTestId('search-source-label').map((x) => x.textContent)).toEqual(['all', 'tabs', 'bookmarks', 'history'].map((source) => translate('searchSource', { source })));
  });
});

describe('searching inside pages', () => {
  const answering = (switcher, found) => chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.FIND_TEXT ? { found: found(switcher) } : undefined));
  const idOf = (switcher, title) => switcher.state.tabs.find((x) => x.title === title).id;

  it('asks the background, and lists the tabs whose text has the words, with them marked in a snippet', async () => {
    const switcher = await quietBoot({ tabs: WORK() });
    answering(switcher, () => [{ tabId: idOf(switcher, 'Nightly'), hits: 3, snippet: '…step 4: the retry policy gave up after three attempts…' }]);
    typeInSearch('retry policy');
    await waitFor(() => byTestId('dropdown-page-text'));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.FIND_TEXT, query: 'retry policy' });
    const row = byTestId('dropdown-page-text').closest('[data-testid="dropdown-row-tab"]');
    expect(byTestId('dropdown-title', row).textContent).toBe('Nightly');
    expect(byTestId('dropdown-page-tag', row).textContent).toBe(translate('searchSource', { source: 'pages' }));
    expect(allByTestId('search-highlight', byTestId('dropdown-page-text')).map((x) => x.textContent)).toEqual(['retry', 'policy']);
    expect(byTestId('search-source-count', byTestId('search-source-pages')).textContent).toBe('1');
    key('Enter');
    await waitFor(() => chrome.tabs.update.mock.calls.length);
    expect(chrome.tabs.update).toHaveBeenCalledWith(idOf(switcher, 'Nightly'), { active: true });
  });

  it('"In pages" shows each tab found by its text, also one whose title matched too, with its snippet', async () => {
    const switcher = await quietBoot({ tabs: WORK() });
    answering(switcher, () => [{ tabId: idOf(switcher, 'Fix the login form'), hits: 1, snippet: 'the login form validates…' }, { tabId: idOf(switcher, 'Stories'), hits: 1, snippet: 'login is slow' }]);
    typeInSearch('login');
    await waitFor(() => switcher.state.pageText.found.size === 2);
    await nextFrame();
    expect(allByTestId('dropdown-page-text')).toHaveLength(1); // (with everything: only where the text is why it came up)
    byTestId('search-source-pages').click();
    expect(resultTitles()).toEqual(['Fix the login form', 'Stories']);
    expect(allByTestId('dropdown-page-text')).toHaveLength(2);
  });

  it('nothing is asked for under three letters, nor with Settings -> Search inside pages off', async () => {
    await quietBoot({ tabs: WORK(), preferences: { searchPages: false } });
    typeInSearch('retry policy');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(chrome.runtime.sendMessage.mock.calls.some(([message]) => message && message.type === MESSAGE.FIND_TEXT)).toBe(false);
    expect(byTestId('search-source-pages')).toBe(null);
  });
});

describe('By site', () => {
  it('a section per site or project, most recently used first, the sites of one tab under "Other sites" at the end', async () => {
    const switcher = await quietBoot({ tabs: [...WORK(), tab('Issues', 'https://github.com/acme/api/issues/3')] });
    switcher.setSort('site');
    expect(allByTestId('section-name').map((x) => x.textContent)).toEqual(['Shop', 'acme/api', translate('sortOtherSites')]);
    expect(titles().slice(0, 3)).toEqual(['Fix the login form', 'Stories', 'Nightly']);
    // Alt+W steps through the cards as shown, site by site.
    expect(switcher.state.steps.map((entry) => entry.tab.title)).toEqual(titles());
    expect(byTestId('select-label', byTestId('select-sort')).textContent).toBe(translate('sortBySite'));
  });
});

describe('the audit’s cases', () => {
  it('a filter button pressed from the keyboard keeps the focus (on the new button)', async () => {
    await quietBoot({ tabs: WORK() });
    typeInSearch('login');
    await nextFrame();
    byTestId('search-source-tabs').focus();
    byTestId('search-source-tabs').click();
    expect(document.activeElement).toBe(byTestId('search-source-tabs'));
    expect(byTestId('search-source-tabs').getAttribute('aria-pressed')).toBe('true');
  });
  it('Alt+L with the results showing: the related tabs of the highlighted result, not of the card under them', async () => {
    const switcher = await quietBoot({ tabs: WORK() });
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.RELATED ? { related: [{ tabId: switcher.state.tabs.find((x) => x.title === 'Stories').id, why: 'named' }] } : undefined));
    typeInSearch('nightly');
    await nextFrame();
    key('l', { code: 'KeyL', altKey: true });
    await waitFor(() => switcher.state.related);
    expect(switcher.state.related.title).toBe('Nightly');
    expect(switcher.state.searchSource).toBe('all');
  });
});
