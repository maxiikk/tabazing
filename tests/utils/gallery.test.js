import { describe, it, expect, vi } from 'vitest';
import {
  collectPageMedia, readGalleryPage, crawlGallery, dedupeKey, dedupeItems, sizeRank, retryAfter, siteOf, checkAll, filterGallery, galleryNames, GALLERY_LIMITS,
} from '../../utils/gallery.js';

const doc = (body, head = '') => new DOMParser().parseFromString(`<html><head>${head}</head><body>${body}</body></html>`, 'text/html');

describe('gallery page', () => {
  it('takes the full-size picture a thumbnail links to, the thumbnail shown', () => {
    const items = collectPageMedia(doc('<a href="/full/1.jpg"><img src="/thumb/1.jpg" alt="One"></a>'), 'https://a.test/g');
    expect(items).toEqual([{ url: 'https://a.test/full/1.jpg', thumb: 'https://a.test/thumb/1.jpg', kind: 'image', format: 'jpg', width: 0, height: 0, name: 'One' }]);
  });

  it('reads srcset\'s largest, lazy attributes and <picture> sources', () => {
    const items = collectPageMedia(doc(`
      <img src="/s.jpg" srcset="/s.jpg 300w, /l.jpg 1200w, /m.jpg 800w">
      <img src="data:image/gif;base64,R0lGOD" data-src="/lazy.png">
      <img data-srcset="/a-1x.webp 1x, /a-2x.webp 2x">
      <img src="/small.jpg" data-zoom-image="/zoom.jpg">
      <picture><source srcset="/p.avif 2000w, /p-small.avif 500w"><img src="/p.jpg"></picture>
      <img src="/icon.png" width="16" height="16">
      <img src="/logo.svg">`), 'https://a.test/');
    expect(items.map((item) => item.url)).toEqual([
      'https://a.test/l.jpg', 'https://a.test/lazy.png', 'https://a.test/a-2x.webp', 'https://a.test/zoom.jpg', 'https://a.test/p.jpg', 'https://a.test/p.avif',
    ]);
    expect(items[0]).toMatchObject({ width: 1200, thumb: 'https://a.test/s.jpg' });
  });

  it('collects videos only when asked', () => {
    const body = '<video poster="/poster.jpg" width="640"><source src="/clip.mp4"></video><a href="/movie.webm">movie</a>';
    expect(collectPageMedia(doc(body), 'https://a.test/').map((item) => item.url)).toEqual([]);
    expect(collectPageMedia(doc(body), 'https://a.test/', { videos: true })).toEqual([
      expect.objectContaining({ url: 'https://a.test/clip.mp4', kind: 'video', thumb: 'https://a.test/poster.jpg', width: 640 }),
      expect.objectContaining({ url: 'https://a.test/movie.webm', kind: 'video' }),
    ]);
  });

  it('keeps one of each picture: its biggest copy', () => {
    const items = collectPageMedia(doc('<img src="/up/cat-300x200.jpg"><a href="/up/cat.jpg">cat</a><img src="/dog.jpg?w=400"><img src="/dog.jpg?w=1600">'), 'https://a.test/');
    expect(items.map((item) => item.url)).toEqual(['https://a.test/up/cat.jpg', 'https://a.test/dog.jpg?w=1600']);
  });

  it('reads the next page and the title too', () => {
    const answer = readGalleryPage(doc('<a href="/g/1.jpg">1</a><a rel="next" href="/g?page=2">Next</a>', '<title> Cats </title>'), 'https://a.test/g');
    expect(answer).toMatchObject({ title: 'Cats', next: { url: 'https://a.test/g?page=2', via: 'rel' } });
    expect(answer.items).toHaveLength(1);
  });
});

describe('dedupe', () => {
  it.each([
    ['https://a.test/wp/photo-1024x768.jpg', 'https://a.test/wp/photo.jpg'],
    ['https://a.test/wp/photo-scaled.jpg', 'https://a.test/wp/photo.jpg'],
    ['https://a.test/p/photo_thumb.jpg', 'https://a.test/p/photo.jpg'],
    ['https://a.test/p/photo@2x.png', 'https://a.test/p/photo.png'],
    ['https://www.a.test/p/photo.jpg?w=300&h=200&fit=crop', 'https://a.test/p/photo.jpg'],
    ['https://lh3.a.test/abc=s1600', 'https://lh3.a.test/abc=w400-h300'],
    ['https://res.a.test/image/upload/w_800,h_600,c_fill/v1/cat.jpg', 'https://res.a.test/image/upload/v1/cat.jpg'],
  ])('%s is a copy of %s', (copy, original) => {
    expect(dedupeKey(copy)).toBe(dedupeKey(original));
  });

  it('keeps other parameters and other pictures apart', () => {
    expect(dedupeKey('https://a.test/i.php?id=1')).not.toBe(dedupeKey('https://a.test/i.php?id=2'));
    expect(dedupeKey('https://a.test/a.jpg')).not.toBe(dedupeKey('https://a.test/b.jpg'));
  });

  it('ranks the original above its sized copies', () => {
    expect(sizeRank('https://a.test/p.jpg')).toBe(Infinity);
    expect(sizeRank('https://a.test/p-300x200.jpg')).toBeLessThan(sizeRank('https://a.test/p-1024x768.jpg'));
    expect(sizeRank('https://a.test/p.jpg?w=400')).toBeLessThan(sizeRank('https://a.test/p.jpg?w=1600'));
    const kept = dedupeItems([{ url: 'https://a.test/p-300x200.jpg', thumb: 't', page: 1 }, { url: 'https://a.test/p.jpg', page: 2 }]);
    expect(kept).toEqual([{ url: 'https://a.test/p.jpg', thumb: 't', page: 1, pageUrl: undefined }]);
  });
});

// A fake site: pages by address ({ status, html, retryAfter }), each fetch counted.
function site(pages) {
  const fetched = [];
  const fetchPage = vi.fn(async (url) => {
    fetched.push(url);
    const entry = typeof pages[url] === 'function' ? pages[url]() : pages[url];
    if (!entry) return { ok: false, status: 404, html: '', url };
    return { ok: (entry.status || 200) < 400, status: entry.status || 200, html: entry.html || '', url, retryAfter: entry.retryAfter || '' };
  });
  return { fetchPage, fetched };
}
const parse = (html, url, options) => readGalleryPage(new DOMParser().parseFromString(html, 'text/html'), url, options);
const gallery = (images, next) => `${images.map((name) => `<a href="/full/${name}.jpg"><img src="/thumb/${name}.jpg"></a>`).join('')}${next ? `<a rel="next" href="${next}">next</a>` : ''}`;

describe('crawl', () => {
  it('follows the pages to the end, waiting between them', async () => {
    const { fetchPage, fetched } = site({
      'https://a.test/g': { html: gallery(['1', '2'], '/g?page=2') },
      'https://a.test/g?page=2': { html: gallery(['3'], '/g?page=3') },
      'https://a.test/g?page=3': { html: gallery(['4', '1']) },
    });
    const sleep = vi.fn(async () => {});
    const pages = [];
    const result = await crawlGallery({ start: 'https://a.test/g#top', fetchPage, parse, sleep, delay: 1500, onPage: (found) => pages.push(found) });
    expect(result).toEqual({ pages: 3, items: 4, errors: 0, reason: 'end' });
    // (page 3 has no Next: page 4 is guessed from its address, and isn't there)
    expect(fetched).toEqual(['https://a.test/g', 'https://a.test/g?page=2', 'https://a.test/g?page=3', 'https://a.test/g?page=4']);
    expect(sleep.mock.calls).toEqual([[1500], [1500], [1500]]);
    expect(pages.map((found) => found.items.map((item) => item.url.split('/').pop()))).toEqual([['1.jpg', '2.jpg'], ['3.jpg'], ['4.jpg']]);
    expect(pages[1].items[0]).toMatchObject({ page: 2, pageUrl: 'https://a.test/g?page=2', thumb: 'https://a.test/thumb/3.jpg' });
  });

  it('stops at a page seen already', async () => {
    const { fetchPage } = site({ 'https://a.test/1': { html: gallery(['a'], '/2') }, 'https://a.test/2': { html: gallery(['b'], '/1') } });
    expect(await crawlGallery({ start: 'https://a.test/1', fetchPage, parse, sleep: async () => {} })).toMatchObject({ pages: 2, reason: 'repeat' });
  });

  it('stops at a page with nothing new, and at a guessed page that is not there', async () => {
    const { fetchPage } = site({ 'https://a.test/?page=1': { html: gallery(['a']) }, 'https://a.test/?page=2': { html: gallery(['a']) } });
    expect(await crawlGallery({ start: 'https://a.test/?page=1', fetchPage, parse, sleep: async () => {} })).toMatchObject({ pages: 2, items: 1, reason: 'no-new' });
    const missing = site({ 'https://a.test/?page=1': { html: gallery(['a']) } });
    expect(await crawlGallery({ start: 'https://a.test/?page=1', fetchPage: missing.fetchPage, parse, sleep: async () => {} })).toMatchObject({ pages: 1, errors: 0, reason: 'end' });
  });

  it('stops at the page limit (at most MAX_PAGES), and on another site', async () => {
    const pages = {};
    for (let i = 1; i <= 30; i++) pages[`https://a.test/?page=${i}`] = { html: gallery([`i${i}`]) };
    const { fetchPage } = site(pages);
    expect(await crawlGallery({ start: 'https://a.test/?page=1', fetchPage, parse, sleep: async () => {}, maxPages: 5 })).toMatchObject({ pages: 5, reason: 'max-pages' });
    expect(await crawlGallery({ start: 'https://a.test/?page=1', fetchPage, parse, sleep: async () => {} })).toMatchObject({ pages: GALLERY_LIMITS.PAGES });
    const away = site({ 'https://a.test/': { html: gallery(['a'], 'https://b.test/2') }, 'https://b.test/2': { html: gallery(['b']) } });
    expect(await crawlGallery({ start: 'https://a.test/', fetchPage: away.fetchPage, parse, sleep: async () => {} })).toMatchObject({ pages: 1, reason: 'other-site' });
    expect(await crawlGallery({ start: 'https://a.test/', fetchPage: away.fetchPage, parse, sleep: async () => {}, sameSite: false })).toMatchObject({ pages: 2, reason: 'end' });
  });

  it('waits out a 429 (its Retry-After, else a doubling wait), then goes on', async () => {
    let tries = 0;
    const { fetchPage } = site({
      'https://a.test/1': { html: gallery(['a'], '/2') },
      'https://a.test/2': () => (++tries <= 2 ? { status: 429, retryAfter: tries === 1 ? '3' : '' } : { html: gallery(['b']) }),
    });
    const sleep = vi.fn(async () => {});
    expect(await crawlGallery({ start: 'https://a.test/1', fetchPage, parse, sleep, delay: 1000 })).toMatchObject({ pages: 2, items: 2, reason: 'end' });
    expect(sleep.mock.calls).toEqual([[1000], [3000], [2000]]);
  });

  it('stops when the server keeps refusing, or asks to wait too long', async () => {
    const { fetchPage } = site({ 'https://a.test/1': { html: gallery(['a'], '/2') }, 'https://a.test/2': { status: 503 } });
    expect(await crawlGallery({ start: 'https://a.test/1', fetchPage, parse, sleep: async () => {} })).toMatchObject({ pages: 1, errors: 1, reason: 'rate-limited' });
    const long = site({ 'https://a.test/1': { status: 429, retryAfter: '3600' } });
    expect(await crawlGallery({ start: 'https://a.test/1', fetchPage: long.fetchPage, parse, sleep: async () => {} })).toMatchObject({ pages: 0, reason: 'rate-limited' });
  });

  it('says when the first page could not be read, and stops when cancelled', async () => {
    const { fetchPage } = site({});
    expect(await crawlGallery({ start: 'https://a.test/x', fetchPage, parse, sleep: async () => {} })).toMatchObject({ pages: 0, errors: 1, reason: 'error' });
    const controller = new AbortController();
    const many = site({ 'https://a.test/1': { html: gallery(['a'], '/2') }, 'https://a.test/2': { html: gallery(['b'], '/3') } });
    const result = await crawlGallery({ start: 'https://a.test/1', fetchPage: many.fetchPage, parse, sleep: async () => controller.abort(), signal: controller.signal });
    expect(result).toMatchObject({ pages: 1, reason: 'cancelled' });
  });

  it('reads Retry-After as seconds or a date', () => {
    expect(retryAfter('5')).toBe(5000);
    expect(retryAfter(new Date(Date.UTC(2030, 0, 1, 0, 0, 10)).toUTCString(), Date.UTC(2030, 0, 1))).toBe(10000);
    expect(retryAfter('')).toBe(0);
    expect(retryAfter('soon')).toBe(0);
  });

  it('knows sites', () => {
    expect(siteOf('https://img.cdn.example.com/x')).toBe('example.com');
    expect(siteOf('https://www.example.co.uk/')).toBe('example.co.uk');
    expect(siteOf('http://127.0.0.1:8080/')).toBe('127.0.0.1');
  });
});

describe('pattern checks', () => {
  it('checks a few at once and tells each answer', async () => {
    let running = 0, most = 0;
    const probe = async (url) => { running++; most = Math.max(most, running); await new Promise((resolve) => setTimeout(resolve, 5)); running--; return url.includes('missing') ? null : { size: 10 }; };
    const results = [];
    const urls = ['https://a.test/1', 'https://a.test/missing', 'https://a.test/3', 'https://a.test/4', 'https://a.test/5', 'https://a.test/6'];
    expect(await checkAll(urls, probe, { onResult: (url, result) => results.push([url, !!result]) })).toBe(5);
    expect(most).toBe(GALLERY_LIMITS.CHECKS);
    expect(results).toContainEqual(['https://a.test/missing', false]);
    expect(results).toHaveLength(6);
  });
});

describe('review', () => {
  const items = [
    { url: 'https://a.test/big.jpg', kind: 'image', format: 'jpg', width: 2000, height: 1500, size: 900000 },
    { url: 'https://a.test/small.png', kind: 'image', format: 'png', width: 200, height: 100, size: 5000 },
    { url: 'https://a.test/unknown.jpeg', kind: 'image', format: 'jpeg', width: 0, height: 0, size: 0 },
    { url: 'https://a.test/clip.mp4', kind: 'video', format: 'mp4', width: 0, height: 0, size: 0 },
  ];
  it('filters by size, kind, type and text (what isn\'t known passes the sizes)', () => {
    const urls = (list) => list.map((item) => item.url.split('/').pop());
    expect(urls(filterGallery(items, { minWidth: 1000 }))).toEqual(['big.jpg', 'unknown.jpeg', 'clip.mp4']);
    expect(urls(filterGallery(items, { minHeight: 500, kind: 'image' }))).toEqual(['big.jpg', 'unknown.jpeg']);
    expect(urls(filterGallery(items, { format: 'jpg' }))).toEqual(['big.jpg', 'unknown.jpeg']);
    expect(urls(filterGallery(items, { minSize: 10000 }))).toEqual(['big.jpg', 'unknown.jpeg', 'clip.mp4']);
    expect(urls(filterGallery(items, { text: 'SMALL' }))).toEqual(['small.png']);
  });

  it('names the files by page and place, in the site\'s and gallery\'s folder', () => {
    const chosen = [{ page: 1 }, { page: 1 }, { page: 12 }];
    expect(galleryNames(chosen, { start: 'https://www.a.test/g', title: 'Cats: best/of' })).toEqual({ folder: 'a.test/Cats best of', names: ['p01-001', 'p01-002', 'p12-003'] });
    expect(galleryNames([{}, {}], { start: 'https://a.test/x', title: '' })).toEqual({ folder: 'a.test/gallery', names: ['001', '002'] });
  });
});
