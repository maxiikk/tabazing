// The Highlights dialog (the menu, after Bookmarks; the palette; a tab card's mark): every page's highlights grouped by
// page with the page's note, found by text or note, filtered by colour, opened at the highlight, deleted with Undo, copied
// as Markdown. Tab cards of pages with highlights show how many.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, toastText, toastButton } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { KEY, MESSAGE } from '../../utils/constants.js';
import { highlightKey, getHighlights } from '../../utils/highlights.js';

const ARTICLE = 'https://a.example/article';
const RECIPE = 'https://b.example/recipe';
const item = (id, exact, more = {}) => ({ id, color: 'yellow', exact, prefix: '', suffix: '', start: 0, end: exact.length, note: '', t: 1000, ...more });
const PAGES = {
  [highlightKey(ARTICLE)]: { url: ARTICLE, title: 'Article', t: 3000, items: [item('article01', 'first point', { start: 10, t: 2000 }), item('article02', 'second point', { color: 'blue', note: 'check this', start: 50, t: 3000 })] },
  [highlightKey(RECIPE)]: { url: RECIPE, title: 'Recipe', t: 1000, items: [item('recipe001', 'two eggs', { color: 'green' })] },
};
const tabs = [{ title: 'Article', url: ARTICLE }, { title: 'Other', url: 'https://c.example/' }];
const seeded = () => boot({ tabs, beforeImport: () => chrome.storage.local.set({ [KEY.HIGHLIGHTS]: structuredClone(PAGES), notes: { [highlightKey(RECIPE)]: { u: RECIPE, n: 'for Sunday', t: 1 } } }) });
const pageTitles = () => allByTestId('highlights-page-title').map((title) => title.textContent);
const quotes = () => allByTestId('highlights-item-text').map((quote) => quote.textContent);
async function open(switcher) {
  byTestId('highlights-button').click();
  await waitFor(() => switcher.highlightsOpen() && byTestId('highlights-list'));
}
async function find(switcher, text) {
  const box = byTestId('highlights-search');
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  await waitFor(() => switcher.state.highlightsView.query === text); // (a moment after typing stops)
}

let clipboard;
beforeEach(() => {
  clipboard = { writeText: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
});

it('the menu’s Highlights, after Bookmarks: the pages, newest first, with their notes, counts and highlights', async () => {
  const switcher = await seeded();
  expect(byTestId('bookmarks-button-item').nextElementSibling).toBe(byTestId('highlights-button-item'));
  expect(byTestId('highlights-button-label').textContent).toBe(translate('highlightsTitle'));
  await open(switcher);
  expect(byTestId('highlights-count').textContent).toBe('3');
  expect(pageTitles()).toEqual(['Article', 'Recipe']);
  expect(quotes()).toEqual(['second point', 'first point', 'two eggs']);
  expect(allByTestId('highlights-page-count').map((count) => count.textContent)).toEqual([translate('highlightsCount', { count: 2 }), translate('highlightsCount', { count: 1 })]);
  expect(allByTestId('highlights-page-note').map((note) => [note.hidden, note.textContent])).toEqual([[true, ''], [false, 'for Sunday']]);
  expect(allByTestId('highlights-item-note-text').map((note) => note.textContent)).toEqual(['check this']);
  byTestId('highlights-sort').value = 'page';
  byTestId('highlights-sort').dispatchEvent(new Event('change'));
  expect(quotes()).toEqual(['first point', 'second point', 'two eggs']); // (By page: in each page's order, the pages by title)
});

it('the box finds by the text, a highlight’s note or the page’s note; the chips by colour', async () => {
  const switcher = await seeded();
  await open(switcher);
  await find(switcher, 'check');
  expect(quotes()).toEqual(['second point']);
  await find(switcher, 'sunday');
  expect(quotes()).toEqual(['two eggs']);
  await find(switcher, 'nothing like it');
  expect(quotes()).toEqual([]);
  expect(byTestId('highlights-empty').hidden).toBe(false);
  expect(byTestId('highlights-empty').textContent).toBe(translate('highlightsNoMatch'));
  await find(switcher, '');
  const chip = allByTestId('highlights-color').find((button) => button.dataset.color === 'green');
  chip.click();
  expect(chip.getAttribute('aria-pressed')).toBe('true');
  expect(quotes()).toEqual(['two eggs']);
  chip.click();
  expect(quotes()).toHaveLength(3);
});

it('a highlight in a colour of one’s own shows in it; the Custom colour chip finds every one of them', async () => {
  const pages = { [highlightKey(ARTICLE)]: { url: ARTICLE, title: 'Article', t: 3000, items: [item('article01', 'own colour', { color: '#123456', t: 2000 }), item('article02', 'named', { color: 'orange', t: 3000 })] } };
  const switcher = await boot({ tabs, beforeImport: () => chrome.storage.local.set({ [KEY.HIGHLIGHTS]: pages }) });
  await open(switcher);
  expect(allByTestId('highlights-color').map((chip) => chip.dataset.color)).toEqual(['yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'cyan', 'green', 'grey', 'custom']);
  const own = allByTestId('highlights-item').find((row) => row.dataset.color === '#123456');
  expect(own.style.getPropertyValue('--highlight')).toBe('#123456');
  const custom = allByTestId('highlights-color').at(-1);
  expect(custom.getAttribute('aria-label')).toBe(translate('highlightColorCustom'));
  custom.click();
  expect(quotes()).toEqual(['own colour']);
});

it('a click on a highlight opens its page there (the background goes to it)', async () => {
  const switcher = await seeded();
  await open(switcher);
  allByTestId('highlights-item')[2].click();
  await waitFor(() => chrome.runtime.sendMessage.mock.calls.length);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.HIGHLIGHT, action: 'open', url: RECIPE, id: 'recipe001' });
});

it('delete with Undo', async () => {
  const switcher = await seeded();
  await open(switcher);
  byTestId('highlights-item-delete', allByTestId('highlights-item')[0]).click();
  await waitFor(() => quotes().length === 2);
  expect((await getHighlights())[highlightKey(ARTICLE)].items.map((x) => x.id)).toEqual(['article01']);
  expect(toastText()).toBe(translate('highlightDeleted'));
  toastButton().click();
  await waitFor(() => quotes().length === 3);
  expect((await getHighlights())[highlightKey(ARTICLE)].items.map((x) => x.id).sort()).toEqual(['article01', 'article02']);
});

it('copies a page’s or every page’s highlights as Markdown', async () => {
  const switcher = await seeded();
  await open(switcher);
  byTestId('highlights-page-copy', allByTestId('highlights-page')[1]).click();
  await waitFor(() => clipboard.writeText.mock.calls.length === 1);
  expect(clipboard.writeText.mock.calls[0][0]).toBe('## [Recipe](https://b.example/recipe)\n\nfor Sunday\n\n> two eggs [↗](https://b.example/recipe#:~:text=two%20eggs)\n');
  byTestId('highlights-copy-all').click();
  await waitFor(() => clipboard.writeText.mock.calls.length === 2);
  expect(clipboard.writeText.mock.calls[1][0]).toMatch(/^## \[Article\]\(https:\/\/a\.example\/article\)\n\n> first point .*\n\n> second point .*\n\ncheck this\n\n## \[Recipe\]/s); // (each page's in its order)
  await waitFor(() => toastText() === translate('highlightsCopied', { count: 3 }));
});

it('a tab card of a page with highlights shows how many; its click opens the dialog on that page', async () => {
  const switcher = await seeded();
  expect(byTestId('card-highlights', cardOf('Other'))).toBe(null);
  const mark = byTestId('card-highlights', cardOf('Article'));
  expect(byTestId('card-highlights-count', mark).textContent).toBe('2');
  expect(mark.getAttribute('aria-label')).toBe(translate('cardHighlights', { count: 2 }));
  mark.click();
  await waitFor(() => switcher.highlightsOpen() && byTestId('highlights-list'));
  expect(allByTestId('highlights-item').find((row) => row.getAttribute('aria-selected') === 'true').id).toBe('highlight-article02');
});
