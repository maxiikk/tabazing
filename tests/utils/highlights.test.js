// utils/highlights.js: the highlights kept by page, finding them again on a page that changed (quote and position
// selectors, then fuzzy), their Markdown and their links to the very place.
import { describe, it, expect, beforeEach } from 'vitest';
import { KEY, LIMITS } from '../../utils/constants.js';
import {
  HIGHLIGHT_COLORS, isHighlightColor, customHighlightCss, highlightKey, cleanHighlight, getHighlights, highlightCounts, addHighlight, editHighlight, removeHighlights, restoreHighlights,
  mergeHighlights, textFragmentLink, highlightsMarkdown, orderOnPage, highlightAnchoring,
} from '../../utils/highlights.js';

const URL = 'https://example.com/article?b=2&a=1#top';
const anchoring = highlightAnchoring();
const page = (html) => { document.body.innerHTML = html; return anchoring.pageText(); };
// A range over the first `text` in the page's text.
function rangeOf(text) {
  const read = anchoring.pageText();
  const start = read.text.indexOf(text);
  return anchoring.toRange(read, start, start + text.length);
}

beforeEach(() => { document.body.innerHTML = ''; });

describe('kept by page', () => {
  it('a new one is kept under the page’s normalized address, with its title, and counted', async () => {
    const item = await addHighlight(URL, '  The   article ', { exact: 'some words', prefix: 'before ', suffix: ' after', start: 7, end: 17, color: 'green' });
    expect(item).toMatchObject({ color: 'green', exact: 'some words', start: 7, end: 17, note: '' });
    const pages = await getHighlights();
    const key = highlightKey(URL);
    expect(Object.keys(pages)).toEqual([key]);
    expect(pages[key]).toMatchObject({ url: URL, title: 'The article', items: [item] });
    expect(highlightCounts(pages)).toEqual({ [key]: 1 });
    expect(highlightKey('https://example.com/article?b=2&a=1#other')).toBe(key); // (the same page, whatever its fragment)
  });

  it('cleanHighlight keeps what is valid: no text or a bad id is nothing; an unknown colour is yellow; long text is cut', () => {
    expect(cleanHighlight({ id: 'abcdef12', exact: '   ' })).toBe(null);
    expect(cleanHighlight({ id: 'x', exact: 'text' })).toBe(null);
    const clean = cleanHighlight({ id: 'abcdef12', exact: 'x'.repeat(LIMITS.HIGHLIGHT_TEXT_MAX + 5), color: 'magenta', prefix: 'p'.repeat(50), start: 3, end: 1, note: '  hi  ', extra: 1 });
    expect(clean.color).toBe(HIGHLIGHT_COLORS[0]);
    expect(clean.exact).toHaveLength(LIMITS.HIGHLIGHT_TEXT_MAX);
    expect(clean.prefix).toHaveLength(LIMITS.HIGHLIGHT_CONTEXT);
    expect(clean.end).toBe(3 + LIMITS.HIGHLIGHT_TEXT_MAX);
    expect(clean.note).toBe('hi');
    expect(clean).not.toHaveProperty('extra');
  });

  it('a colour of one’s own is #rrggbb, kept in lower case; anything else like it is yellow', () => {
    const colorOf = (color) => cleanHighlight({ id: 'abcdef12', exact: 'text', color }).color;
    expect(colorOf('#A0B1C2')).toBe('#a0b1c2');
    expect(colorOf('grey')).toBe('grey');
    for (const color of ['#abc', '#a0b1c2ff', 'a0b1c2', 'rgb(1, 2, 3)', '#a0b1cg']) expect(colorOf(color)).toBe('yellow');
    expect(isHighlightColor('#a0b1c2')).toBe(true);
    expect(isHighlightColor('#A0B1C2')).toBe(false);
  });

  it('customHighlightCss: the page’s style for colours of one’s own, each once; nothing else gets in', () => {
    const css = customHighlightCss(['#ff8000', 'blue', '#ff8000', '#000"} body{x', 7]);
    expect(css.split('\n')).toEqual([
      '::highlight(windowful-custom-ff8000) { background-color: rgba(255, 128, 0, 0.38); color: inherit; }',
      'windowful-highlight[data-color="#ff8000"] { background-color: rgba(255, 128, 0, 0.38); }',
    ]);
    expect(customHighlightCss(['red'])).toBe('');
  });

  it('edits its colour and note; removes some and puts them back as they were (Undo)', async () => {
    const first = await addHighlight(URL, 'Page', { exact: 'one' });
    const second = await addHighlight(URL, 'Page', { exact: 'two' });
    expect(await editHighlight(URL, first.id, { color: 'pink', note: 'why' })).toMatchObject({ color: 'pink', note: 'why' });
    expect(await editHighlight(URL, 'zzzzzzzz', { color: 'pink' })).toBe(null);
    const removed = await removeHighlights(URL, [first.id]);
    expect(removed).toMatchObject([{ id: first.id, note: 'why' }]);
    expect((await getHighlights())[highlightKey(URL)].items.map((x) => x.id)).toEqual([second.id]);
    expect(await restoreHighlights(URL, 'Page', removed)).toBe(1);
    expect(await restoreHighlights(URL, 'Page', removed)).toBe(0); // (there already)
    await removeHighlights(URL, [first.id, second.id]);
    expect(await getHighlights()).toEqual({}); // (a page without any goes)
  });

  it('a page keeps at most HIGHLIGHTS_PER_PAGE_MAX; storage that isn’t highlights is left out', async () => {
    const items = Array.from({ length: LIMITS.HIGHLIGHTS_PER_PAGE_MAX }, (unused, i) => ({ id: 'id' + String(i).padStart(6, '0'), exact: 'text ' + i, t: 1 }));
    await chrome.storage.local.set({ [KEY.HIGHLIGHTS]: { [highlightKey(URL)]: { url: URL, title: 'Full', t: 1, items }, broken: { url: 5 }, other: 'x' } });
    expect(Object.keys(await getHighlights())).toEqual([highlightKey(URL)]);
    expect(await addHighlight(URL, 'Full', { exact: 'one more' })).toBe(null);
  });

  it('mergeHighlights (a restore) adds what is new, updates what changed, skips what is the same or broken', async () => {
    const item = await addHighlight(URL, 'Page', { exact: 'kept' });
    const result = await mergeHighlights([
      { url: URL, title: 'Page', items: [{ ...item }, { id: 'newone01', exact: 'new', t: 5 }, { id: 'bad', exact: 'x' }] },
      { url: 'https://other.example/', title: 'Other', items: [{ id: 'other001', exact: 'other', color: 'blue', note: 'n', t: 6 }] },
      { nothing: true },
    ]);
    expect(result).toEqual({ added: 2, updated: 0, skipped: 3 });
    expect(await mergeHighlights([{ url: URL, items: [{ ...item, color: 'purple' }] }])).toEqual({ added: 0, updated: 1, skipped: 0 });
    const pages = await getHighlights();
    expect(pages[highlightKey(URL)].items.map((x) => [x.exact, x.color])).toEqual([['kept', 'purple'], ['new', 'yellow']]);
    expect(pages[highlightKey('https://other.example/')].items[0]).toMatchObject({ exact: 'other', color: 'blue', note: 'n' });
  });
});

describe('found on the page', () => {
  it('describe: a selection across elements as its quote, the text around it and its place (spaces at its ends left out)', () => {
    page('<p>The quick <b>brown</b> fox</p><p>jumps over the lazy dog.</p><script>var brown = 1;</script>');
    const read = anchoring.pageText();
    expect(read.text).toBe('The quick brown foxjumps over the lazy dog.');
    const quote = anchoring.describe(rangeOf(' brown fox'), read);
    expect(quote).toEqual({ exact: 'brown fox', prefix: 'The quick ', suffix: 'jumps over the lazy dog.', start: 10, end: 19 });
    expect(anchoring.describe(rangeOf(' '), read)).toBe(null);
  });

  it('anchor: at its place; else the copy whose context agrees; else spaced otherwise; else nearly the same words', () => {
    page('<p>alpha beta gamma. alpha beta delta.</p>');
    const second = anchoring.describe(rangeOf('beta delta'));
    expect(anchoring.anchor(second)).toEqual({ start: second.start, end: second.end });
    // the page gained text before it: the same words found by their context, not the first copy
    page('<p>New intro. alpha beta gamma. alpha beta delta.</p>');
    const moved = anchoring.anchor({ exact: 'alpha beta', prefix: 'gamma. ', suffix: ' delta.', start: 18, end: 28 });
    expect(anchoring.pageText().text.slice(moved.start, moved.end + 7)).toBe('alpha beta delta.');
    expect(moved.start).toBe(29);
    // spaced otherwise
    page('<p>one   two\n three</p>');
    const spaced = anchoring.anchor({ exact: 'one two three', prefix: '', suffix: '', start: 50, end: 63 });
    expect(anchoring.pageText().text.slice(spaced.start, spaced.end)).toBe('one   two\n three');
    // a word changed
    page('<p>Prices start at twenty dollars per month for everyone.</p>');
    const fuzzy = anchoring.anchor({ exact: 'start at twelve dollars per month', prefix: 'Prices ', suffix: ' for', start: 7, end: 40 });
    expect(anchoring.pageText().text.slice(fuzzy.start, fuzzy.end)).toBe('start at twenty dollars per month');
    // gone
    expect(anchoring.anchor({ exact: 'completely different sentence here', start: 0 })).toBe(null);
  });

  it('anchor: a long quote by its first and last words, when what lies between changed a little', () => {
    const words = Array.from({ length: 80 }, (unused, i) => 'word' + i).join(' ');
    page('<p>Intro. ' + words.replace('word40', 'WORD40') + ' Outro.</p>');
    const found = anchoring.anchor({ exact: words, prefix: 'Intro. ', suffix: ' Outro.', start: 7 });
    const text = anchoring.pageText().text;
    expect(text.slice(found.start, found.end)).toBe(words.replace('word40', 'WORD40'));
  });

  it('toRange and pieces: a place as a range over text nodes, and the pieces of them it covers (white space between blocks left out)', () => {
    const read = page('<p>first <i>second</i></p>\n<p>third</p>');
    const range = anchoring.toRange(read, read.text.indexOf('second'), read.text.indexOf('third') + 5);
    expect(range.toString()).toBe('second\nthird');
    expect(anchoring.pieces(read, read.text.indexOf('second'), read.text.indexOf('third') + 5).map(({ node, from, to }) => node.data.slice(from, to))).toEqual(['second', 'third']);
  });
});

describe('Markdown and links', () => {
  it('textFragmentLink: #:~:text= with the words around it; a long quote as its first and last words; the page’s own fragment kept', () => {
    expect(textFragmentLink('https://a.example/x', { exact: 'well-known fact', prefix: 'is a ', suffix: ' about' })).toBe('https://a.example/x#:~:text=is%20a-,well%2Dknown%20fact,-about');
    const long = 'one two three four five six seven eight nine ten';
    expect(textFragmentLink('https://a.example/x#part:~:text=old', { exact: long })).toBe('https://a.example/x#part:~:text=one%20two%20three%20four,seven%20eight%20nine%20ten');
    expect(textFragmentLink('https://a.example/', { exact: '  ' })).toBe('https://a.example/');
  });

  it('highlightsMarkdown: a heading linked to each page, its note, then its highlights in the page’s order, quoted, with their notes', () => {
    const items = [
      { id: 'b', exact: 'second [one]', prefix: '', suffix: '', start: 20, note: 'mine', t: 1 },
      { id: 'a', exact: 'first\nline', prefix: '', suffix: '', start: 2, note: '', t: 2 },
    ];
    expect(orderOnPage([...items, { id: 'c', exact: 'lost', start: null, t: 0 }]).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    const markdown = highlightsMarkdown([{ url: 'https://a.example/(x)', title: 'A *page*', items }], { [highlightKey('https://a.example/(x)')]: 'Page note' });
    expect(markdown).toBe([
      '## [A \\*page\\*](https://a.example/(x%29)',
      'Page note',
      '> first\n> line [↗](https://a.example/(x%29#:~:text=first%20line)',
      '> second [one] [↗](https://a.example/(x%29#:~:text=second%20%5Bone%5D)',
      'mine',
    ].join('\n\n') + '\n');
  });
});
