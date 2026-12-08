// The Sticky notes dialog (the menu, after Highlights; the palette; a tab card's mark): every page's sticky notes grouped
// by page, newest first, found by text or page, filtered by colour, gone to on their page, copied, deleted with Undo.
// Tab cards of pages with notes show how many.
import { it, expect, vi, beforeEach } from 'vitest';
import { waitFor, tick, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, toastText, toastButton } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { KEY, MESSAGE } from '../../utils/constants.js';
import { stickyKey, getStickyNotes } from '../../utils/sticky-notes.js';

const ARTICLE = 'https://a.example/article';
const RECIPE = 'https://b.example/recipe';
const note = (id, text, more = {}) => ({ id, text, color: 'yellow', x: 10, y: 10, width: 220, height: 188, t: 1000, edited: 1000, ...more });
const PAGES = {
  [stickyKey(ARTICLE)]: { url: ARTICLE, title: 'Article', t: 3000, items: [note('article01', 'read later', { edited: 2000 }), note('article02', '- [ ] call Anna\n- [x] buy milk', { color: 'blue', edited: 3000 })] },
  [stickyKey(RECIPE)]: { url: RECIPE, title: 'Recipe', t: 1000, hidden: true, items: [note('recipe001', 'two eggs', { color: 'green' }), note('recipe002', '  ')] },
};
const tabs = [{ title: 'Article', url: ARTICLE }, { title: 'Other', url: 'https://c.example/' }, { title: 'Recipe', url: RECIPE + '#method' }];
const seeded = () => boot({ tabs, beforeImport: () => chrome.storage.local.set({ [KEY.STICKY_NOTES]: structuredClone(PAGES) }) });
const texts = () => allByTestId('sticky-notes-item-text').map((text) => text.textContent);
const selected = () => allByTestId('sticky-notes-item').find((row) => row.getAttribute('aria-selected') === 'true');
async function open(switcher) {
  byTestId('sticky-notes-button').click();
  await waitFor(() => switcher.stickyNotesOpen() && byTestId('sticky-notes-list'));
}
async function find(text) {
  const box = byTestId('sticky-notes-search');
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  await tick(130);
}

let clipboard;
beforeEach(() => {
  clipboard = { writeText: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
});

it('the menu’s Sticky notes, after Highlights: the pages and their notes, newest first, each on its paper', async () => {
  const switcher = await seeded();
  expect(byTestId('highlights-button-item').nextElementSibling).toBe(byTestId('sticky-notes-button-item'));
  expect(byTestId('sticky-notes-button-label').textContent).toBe(translate('stickyNotesTitle'));
  await open(switcher);
  expect(byTestId('sticky-notes-count').textContent).toBe('4');
  expect(allByTestId('sticky-notes-page-title').map((title) => title.textContent)).toEqual(['Article', 'Recipe']);
  expect(texts()).toEqual(['☐ call Anna\n☑ buy milk', 'read later', 'two eggs', translate('stickyNotesBlank')]);
  expect(allByTestId('sticky-notes-item').map((row) => row.dataset.paper)).toEqual(['blue', 'yellow', 'green', 'yellow']);
  expect(allByTestId('sticky-notes-page-count').map((count) => count.textContent)).toEqual([translate('stickyNotesCount', { count: 2 }), translate('stickyNotesCount', { count: 2 })]);
  expect(allByTestId('sticky-notes-page-hidden').map((hidden) => hidden.textContent)).toEqual([translate('stickyNotesHiddenThere')]); // (only Recipe's are put away)
  expect(byTestId('sticky-notes-item-copy', allByTestId('sticky-notes-item')[3]).disabled).toBe(true); // (nothing to copy)
  expect(selected().id).toBe('sticky-note-article02');
});

it('the box finds by the note’s text or its page; the chips by colour', async () => {
  const switcher = await seeded();
  await open(switcher);
  await find('milk');
  expect(texts()).toEqual(['☐ call Anna\n☑ buy milk']);
  await find('recipe');
  expect(texts()).toEqual(['two eggs', translate('stickyNotesBlank')]);
  await find('nothing like it');
  expect(texts()).toEqual([]);
  expect(byTestId('sticky-notes-empty').hidden).toBe(false);
  expect(byTestId('sticky-notes-empty').textContent).toBe(translate('stickyNotesNoMatch'));
  await find('');
  const chip = allByTestId('sticky-notes-color').find((button) => button.dataset.paper === 'green');
  chip.click();
  expect(chip.getAttribute('aria-pressed')).toBe('true');
  expect(texts()).toEqual(['two eggs']);
  chip.click();
  expect(texts()).toHaveLength(4);
});

it('with no notes it says how to stick one', async () => {
  const switcher = await boot({ tabs });
  await open(switcher);
  expect(byTestId('sticky-notes-empty').textContent).toBe(translate('stickyNotesEmpty'));
  expect(byTestId('sticky-notes-count').textContent).toBe('0');
});

it('a click on a note goes to it on its page; the page’s title only opens the page', async () => {
  const switcher = await seeded();
  await open(switcher);
  allByTestId('sticky-notes-item')[2].click();
  await tick(5);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.STICKY_NOTES, action: 'open', url: RECIPE, id: 'recipe001' });
  const other = await seeded();
  await open(other);
  allByTestId('sticky-notes-page-title')[0].click();
  await tick(5);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.STICKY_NOTES, action: 'open', url: ARTICLE, id: undefined });
});

it('the keys: ↓ ↑ choose, Enter goes to the note, Ctrl+C copies its text, Del deletes it, Ctrl+Z puts it back, Esc closes', async () => {
  const switcher = await seeded();
  await open(switcher);
  key('ArrowDown');
  expect(selected().id).toBe('sticky-note-article01');
  key('c', { ctrlKey: true });
  await waitFor(() => clipboard.writeText.mock.calls.length === 1);
  expect(clipboard.writeText).toHaveBeenCalledWith('read later');
  await waitFor(() => toastText() === translate('stickyNoteCopied'));
  key('Delete');
  await waitFor(() => texts().length === 3);
  expect((await getStickyNotes())[stickyKey(ARTICLE)].items.map((x) => x.id)).toEqual(['article02']);
  expect(toastText()).toBe(translate('stickyNoteDeleted'));
  key('z', { ctrlKey: true });
  await waitFor(() => texts().length === 4);
  expect((await getStickyNotes())[stickyKey(ARTICLE)].items.map((x) => x.id).sort()).toEqual(['article01', 'article02']);
  key('End');
  key('ArrowUp');
  expect(selected().id).toBe('sticky-note-recipe001');
  key('Enter');
  await tick(5);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.STICKY_NOTES, action: 'open', url: RECIPE, id: 'recipe001' });
});

it('Esc empties the box, then closes', async () => {
  const switcher = await seeded();
  await open(switcher);
  await find('eggs');
  key('Escape');
  expect(byTestId('sticky-notes-search').value).toBe('');
  expect(texts()).toHaveLength(4);
  key('Escape');
  expect(switcher.stickyNotesOpen()).toBe(false);
});

it('delete with its bin, with Undo; a note changed elsewhere shows at once', async () => {
  const switcher = await seeded();
  await open(switcher);
  byTestId('sticky-notes-item-delete', allByTestId('sticky-notes-item')[2]).click();
  await waitFor(() => texts().length === 3);
  toastButton().click();
  await waitFor(() => texts().length === 4);
  const pages = structuredClone(PAGES);
  pages[stickyKey(RECIPE)].items[0].text = 'three eggs';
  await chrome.storage.local.set({ [KEY.STICKY_NOTES]: pages });
  await waitFor(() => texts().includes('three eggs'));
});

it('a tab card of a page with notes shows how many; its click opens the dialog on that page', async () => {
  const switcher = await seeded();
  expect(byTestId('card-sticky-notes', cardOf('Other'))).toBe(null);
  expect(byTestId('card-sticky-notes-count', cardOf('Article')).textContent).toBe('2');
  const mark = byTestId('card-sticky-notes', cardOf('Recipe')); // (its notes are for the page without its #)
  expect(mark.getAttribute('aria-label')).toBe(translate('cardStickyNotes', { count: 2 }));
  mark.click();
  await waitFor(() => switcher.stickyNotesOpen() && byTestId('sticky-notes-list'));
  expect(selected().id).toBe('sticky-note-recipe001');
});

it('the palette opens it', async () => {
  const switcher = await seeded();
  const action = switcher.PALETTE_ACTIONS.find((entry) => entry.id === 'open-sticky-notes');
  expect(action.title()).toBe(translate('paletteOpenStickyNotes'));
  await action.run();
  expect(switcher.stickyNotesOpen()).toBe(true);
});

it('the cards’ marks follow notes stuck or removed while the switcher is open', async () => {
  await seeded();
  const pages = structuredClone(PAGES);
  pages[stickyKey(ARTICLE)].items.push(note('article03', 'one more'));
  pages[stickyKey('https://c.example/')] = { url: 'https://c.example/', title: 'Other', t: 4000, items: [note('other001', 'hello')] };
  delete pages[stickyKey(RECIPE)];
  await chrome.storage.local.set({ [KEY.STICKY_NOTES]: pages });
  await waitFor(() => byTestId('card-sticky-notes-count', cardOf('Article')).textContent === '3');
  expect(byTestId('card-sticky-notes-count', cardOf('Other')).textContent).toBe('1');
  expect(byTestId('card-sticky-notes', cardOf('Recipe'))).toBe(null);
});
