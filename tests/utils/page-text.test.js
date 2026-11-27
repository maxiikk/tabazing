// Searching inside pages: folding, keeping a page's text, finding the pages with every word, snippets.
import { describe, it, expect } from 'vitest';
import { fold, cleanPageText, snippetAt, findInPages } from '../../utils/page-text.js';
import { LIMITS } from '../../utils/constants.js';

const page = (tabId, text) => ({ tabId, text, folded: fold(text) });

describe('fold and cleanPageText', () => {
  it('lower case without accents, letter for letter', () => {
    expect(fold('Église Übersicht Καρτέλα')).toBe('eglise ubersicht καρτελα');
    expect(fold('Retry Policy').length).toBe('Retry Policy'.length);
  });
  it('a page’s text with its spaces collapsed, cut at the most kept', () => {
    expect(cleanPageText('  a \n\n b\tc  ')).toBe('a b c');
    expect(cleanPageText('x'.repeat(LIMITS.PAGE_TEXT_MAX + 50)).length).toBe(LIMITS.PAGE_TEXT_MAX);
    expect(cleanPageText(null)).toBe('');
  });
});

describe('snippetAt', () => {
  it('the text around a place, cut at spaces, with … where it is cut', () => {
    const text = 'one two three four five six seven eight nine ten eleven twelve';
    expect(snippetAt(text, text.indexOf('six'), 3, 10)).toBe('…four five six seven…');
    expect(snippetAt('short text', 0, 5)).toBe('short text');
  });
});

describe('findInPages', () => {
  const pages = [
    page(1, 'The build failed: the retry policy gave up after three attempts.'),
    page(2, 'Retry later. Policy documents are on the wiki. retry retry retry'),
    page(3, 'Nothing to see here.'),
    page(4, 'Δοκιμή της πολιτικής επανάληψης'),
  ];
  it('pages with every word typed (accents optional), the whole phrase first, then the most hits', () => {
    expect(findInPages(pages, 'retry policy').map((x) => x.tabId)).toEqual([1, 2]);
    expect(findInPages(pages, 'retry').map((x) => x.tabId)).toEqual([2, 1]); // four hits before one
    expect(findInPages(pages, 'πολιτικης').map((x) => x.tabId)).toEqual([4]);
    expect(findInPages(pages, 'retry nothing')).toEqual([]);
  });
  it('a snippet around the phrase, else the longest word; one-letter words are not looked for', () => {
    const [first] = findInPages(pages, 'Retry Policy');
    expect(first.snippet).toContain('retry policy');
    expect(findInPages(pages, 'a')).toEqual([]);
    expect(findInPages(pages, '')).toEqual([]);
    expect(findInPages(pages, 'retry', 1).length).toBe(1);
  });
});
