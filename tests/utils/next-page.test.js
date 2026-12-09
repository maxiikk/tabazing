import { describe, it, expect } from 'vitest';
import { findNextPage, pageNumberOf } from '../../utils/next-page.js';

const page = (body, head = '') => new DOMParser().parseFromString(`<html><head>${head}</head><body>${body}</body></html>`, 'text/html');

describe('next page', () => {
  it('follows <link rel="next"> first, then <a rel="next">', () => {
    expect(findNextPage(page('<a href="/x">Next</a>', '<link rel="next" href="/gallery/2">'), 'https://a.test/gallery/1')).toEqual({ url: 'https://a.test/gallery/2', via: 'rel' });
    expect(findNextPage(page('<a rel="nofollow next" href="?page=2">→</a>'), 'https://a.test/list')).toEqual({ url: 'https://a.test/list?page=2', via: 'rel' });
  });

  it('reads links against <base>', () => {
    expect(findNextPage(page('<a rel="next" href="p2.html">2</a>', '<base href="https://cdn.test/g/">'), 'https://a.test/g')).toMatchObject({ url: 'https://cdn.test/g/p2.html' });
  });

  it.each([
    ['Next ›', 'en'], ['Older posts', 'en'], ['Επόμενη', 'el'], ['ΕΠΌΜΕΝΗ ΣΕΛΊΔΑ', 'el'], ['Weiter', 'de'], ['Nächste Seite', 'de'],
    ['Successiva', 'it'], ['Page suivante', 'fr'], ['Siguiente', 'es'], ['Próxima página', 'es'], ['Следующая', 'ru'], ['Далее »', 'ru'],
    ['التالي', 'ar'], ['הבא', 'he'], ['Următoarea', 'ro'], ['»', 'symbol'], ['›', 'symbol'],
  ])('finds the link labelled "%s" (%s)', (label) => {
    const doc = page(`<a href="/p/1">Previous</a> <a href="/about">About</a> <a href="/p/3">${label}</a>`);
    expect(findNextPage(doc, 'https://a.test/p/2')).toEqual({ url: 'https://a.test/p/3', via: 'label' });
  });

  it('reads aria-label and title, never a "previous" or "last" one', () => {
    expect(findNextPage(page('<a href="/b" aria-label="Next page"><svg></svg></a>'), 'https://a.test/a')).toMatchObject({ url: 'https://a.test/b', via: 'label' });
    expect(findNextPage(page('<a href="/c" title="Επόμενη"><img alt=""></a>'), 'https://a.test/a')).toMatchObject({ url: 'https://a.test/c' });
    expect(findNextPage(page('<a href="/z">Last »</a><a href="/b">« Previous</a><a href="/first">First</a>'), 'https://a.test/a')).toBeNull();
  });

  it('prefers a pagination block\'s labelled link', () => {
    const doc = page('<article><a href="/story-next">Next story</a></article><nav class="pagination"><a href="/list/3">Next</a></nav>');
    expect(findNextPage(doc, 'https://a.test/list/2')).toMatchObject({ url: 'https://a.test/list/3' });
  });

  it('finds the number after the current page in a pagination block', () => {
    const doc = page('<div class="pager"><a href="/g?pg=1">1</a><span class="current">2</span><a href="/g?pg=3">3</a><a href="/g?pg=4">4</a></div>');
    expect(findNextPage(doc, 'https://a.test/g?pg=2')).toEqual({ url: 'https://a.test/g?pg=3', via: 'number' });
    const aria = page('<nav><a href="/s/1">1</a><a aria-current="page" href="/s/2">2</a><a href="/s/3">3</a></nav>');
    expect(findNextPage(aria, 'https://a.test/s/whatever')).toEqual({ url: 'https://a.test/s/3', via: 'number' });
  });

  it('finds the address one page on: ?page=N, &p=N, /page/N/', () => {
    expect(findNextPage(page('<a href="/list?page=3&sort=new">more</a>'), 'https://a.test/list?page=2&sort=new')).toEqual({ url: 'https://a.test/list?page=3&sort=new', via: 'address' });
    expect(findNextPage(page('<a href="/x?q=cat&p=5">5</a>'), 'https://a.test/x?q=cat&p=4')).toMatchObject({ url: 'https://a.test/x?q=cat&p=5' });
    expect(findNextPage(page('<a href="/blog/page/3/">go</a>'), 'https://a.test/blog/page/2/')).toEqual({ url: 'https://a.test/blog/page/3/', via: 'address' });
    // (the first page has no number: the link to page 2 of the same place)
    expect(findNextPage(page('<a href="/list?page=2">go</a>'), 'https://a.test/list')).toEqual({ url: 'https://a.test/list?page=2', via: 'address' });
    expect(findNextPage(page('<a href="/blog/page/2/">older</a>'), 'https://a.test/blog/')).toMatchObject({ url: 'https://a.test/blog/page/2/' });
  });

  it('guesses the next number when nothing links to it', () => {
    expect(findNextPage(page('<p>nothing</p>'), 'https://a.test/x?page=7')).toEqual({ url: 'https://a.test/x?page=8', via: 'guess' });
    expect(findNextPage(page('<p>nothing</p>'), 'https://a.test/x')).toBeNull();
  });

  it('uses the picked Next button first', () => {
    const doc = page('<a rel="next" href="/wrong">n</a><div id="more"><button><a href="/right">load</a></button></div><span class="go"><a href="/also">›</a></span>');
    expect(findNextPage(doc, 'https://a.test/', { selector: '#more' })).toEqual({ url: 'https://a.test/right', via: 'selector' });
    expect(findNextPage(doc, 'https://a.test/', { selector: '.go a' })).toEqual({ url: 'https://a.test/also', via: 'selector' });
    expect(findNextPage(doc, 'https://a.test/', { selector: '##bad' })).toMatchObject({ via: 'rel' });
  });

  it('never gives the page itself or a script link', () => {
    expect(findNextPage(page('<a rel="next" href="#top">n</a><a href="javascript:next()">Next</a>'), 'https://a.test/g')).toBeNull();
  });

  it('reads the page number an address holds', () => {
    expect(pageNumberOf('https://a.test/x?paged=3').number).toBe(3);
    expect(pageNumberOf('https://a.test/x?paged=3').make(4)).toBe('https://a.test/x?paged=4');
    expect(pageNumberOf('https://a.test/news/page-12.html').make(13)).toBe('https://a.test/news/page-13.html');
    expect(pageNumberOf('https://a.test/x?id=3')).toBeNull();
  });
});
