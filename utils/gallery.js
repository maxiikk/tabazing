// Download gallery…: what one page of a gallery holds, read from its HTML (a Document from DOMParser: in the offscreen document
// in Chrome, in the background page in Firefox), and the crawl from page to page (utils/gallery-crawl.js runs it in the
// background, with the page's cookies). Pure: the fetching, parsing and waiting come in as functions, so the tests drive it.
// The pictures are read like the page scan reads them (utils/media-scan.js): a srcset's largest, the lazy-loading attributes
// (data-src, data-srcset, data-original…), a <picture>'s sources, and a link to the full-size picture around a thumbnail
// (the full size kept, the thumbnail shown in the review).

import { findNextPage } from './next-page.js';
import { extensionOf, safeFileName, safeFolder } from './media-files.js';

export const GALLERY_LIMITS = Object.freeze({
  PAGES: 20, // pages crawled unless the user says otherwise
  MAX_PAGES: 500,
  DELAY: 1000, // milliseconds between two pages (politeness)
  MAX_DELAY: 60_000,
  MAX_WAIT: 120_000, // the longest a Retry-After is waited for: past it, the crawl stops ('rate-limited')
  RETRIES: 3, // 429 / 503 answers for one page before the crawl stops
  MAX_ITEMS: 5000, // items one gallery collects at most
  CHECKS: 4, // HEAD checks at once (From a pattern)
  TINY: 48, // pictures this small (both sides, from their attributes) are icons, not the gallery's
});

const IMAGE_FILE = /\.(jpe?g|png|gif|webp|avif|bmp|tiff?|heic|heif|jxl)(?:[?#]|$)/i;
const VIDEO_FILE = /\.(mp4|m4v|webm|mov|ogv|mkv)(?:[?#]|$)/i;
const LAZY_ATTRIBUTES = ['data-src', 'data-original', 'data-lazy-src', 'data-lazy', 'data-url', 'data-hi-res-src', 'data-full', 'data-full-src', 'data-large', 'data-large-src', 'data-zoom-image', 'data-orig-file', 'data-image'];
const LAZY_SRCSET = ['data-srcset', 'data-lazy-srcset'];
const FULL_SIZE_ATTRIBUTES = ['data-full', 'data-full-src', 'data-large', 'data-large-src', 'data-zoom-image', 'data-orig-file', 'data-hi-res-src'];

// ------------------------------------------------------------------------------------------------------------ dedupe
// Query parameters CDNs size a picture with, and path forms of a picture's smaller copies.
const SIZE_PARAMETERS = new Set(['w', 'h', 'width', 'height', 'size', 'resize', 'fit', 'crop', 'quality', 'q', 'dpr', 'auto', 'fm', 'format', 'sz', 'maxwidth', 'maxheight', 'mw', 'mh', 'imwidth', 'scale']);
const PATH_SIZES = [
  [/-(\d{2,5})x(\d{2,5})(?=\.[a-z0-9]{2,5}$)/i, (found) => Number(found[1]) * Number(found[2])], // WordPress: photo-300x200.jpg
  [/[_-](?:thumb|thumbnail|small|medium|large|sm|md|lg|xl|preview|tn)(?=\.[a-z0-9]{2,5}$)/i, () => 1], // photo_thumb.jpg
  [/-scaled(?=\.[a-z0-9]{2,5}$)/i, () => 4e6], // WordPress' big copy
  [/@[1-4]x(?=\.[a-z0-9]{2,5}$)/i, () => 2], // retina copies
  [/=(?:[swh]\d{1,5}|w\d{1,5}-h\d{1,5})(?:-[a-z0-9-]+)?$/i, (found) => Number((/\d+/.exec(found[0]) || [0])[0]) ** 2], // Google's =s1600, =w800-h600
];
const TRANSFORM = /^[a-z]{1,3}_[^/,]+(?:,[a-z]{1,3}_[^/,]+)*$/i; // a Cloudinary-like path part: /w_800,h_600,c_fill/

function parse(url) { try { return new URL(url); } catch { return null; } }

/**
 * The key copies of one picture share: its address without the sizes a CDN or a CMS adds ("photo-300x200.jpg",
 * "photo.jpg?w=800", "photo=s1600", "/w_800,c_fill/photo.jpg" are all "photo.jpg").
 */
export function dedupeKey(url) {
  const parsed = parse(url);
  if (!parsed) return String(url || '');
  parsed.hash = '';
  for (const name of [...parsed.searchParams.keys()]) if (SIZE_PARAMETERS.has(name.toLowerCase())) parsed.searchParams.delete(name);
  let path = parsed.pathname.split('/').filter((segment) => !(TRANSFORM.test(segment) && /(?:^|,)[whc]_/i.test(segment))).join('/');
  for (const [form] of PATH_SIZES) path = path.replace(form, '');
  parsed.pathname = path;
  return `${parsed.host.replace(/^www\./, '')}${parsed.pathname}${parsed.search}`.toLowerCase();
}

/** How big a copy an address asks for: Infinity for one with no size (the original), else a number to compare. */
export function sizeRank(url) {
  const parsed = parse(url);
  if (!parsed) return 0;
  let rank = Infinity;
  for (const [name, value] of parsed.searchParams) {
    if (/^(?:w|width|maxwidth|mw|imwidth|sz|size)$/i.test(name) && Number(value) > 0) rank = Math.min(rank, Number(value) ** 2);
    if (/^(?:h|height|maxheight|mh)$/i.test(name) && Number(value) > 0) rank = Math.min(rank, Number(value) ** 2);
  }
  for (const [form, size] of PATH_SIZES) { const found = form.exec(parsed.pathname); if (found) rank = Math.min(rank, size(found)); }
  const cloudinary = /\/w_(\d{1,5})/i.exec(parsed.pathname);
  if (cloudinary) rank = Math.min(rank, Number(cloudinary[1]) ** 2);
  return rank;
}

/** Items with one of each picture: the biggest copy kept (in the place of the first), the rest left out. */
export function dedupeItems(items) {
  const kept = new Map();
  for (const item of items) {
    const key = dedupeKey(item.url);
    const before = kept.get(key);
    if (!before) kept.set(key, item);
    else if (sizeRank(item.url) > sizeRank(before.url)) kept.set(key, { ...item, thumb: before.thumb || item.thumb, page: before.page, pageUrl: before.pageUrl });
  }
  return [...kept.values()];
}

// --------------------------------------------------------------------------------------------------------- one page
const largestOf = (srcset) => {
  let best = '', bestSize = -1;
  for (const candidate of String(srcset || '').split(/,\s+(?=\S)/)) {
    const [url, descriptor = '1x'] = candidate.trim().split(/\s+/);
    const size = parseFloat(descriptor) * (descriptor.endsWith('w') ? 1 : 1000);
    if (url && size > bestSize) { best = url; bestSize = size; }
  }
  return best;
};
const widthOf = (srcset) => {
  let best = 0;
  for (const candidate of String(srcset || '').split(/,\s+(?=\S)/)) {
    const descriptor = candidate.trim().split(/\s+/)[1] || '';
    if (descriptor.endsWith('w')) best = Math.max(best, parseFloat(descriptor) || 0);
  }
  return best;
};
const number = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.round(Number(value)) : 0);

// The best address an <img> (or <source>) holds: its full-size attribute, its srcset's largest, a lazy one, then src.
function imageSources(element) {
  const full = FULL_SIZE_ATTRIBUTES.map((name) => element.getAttribute(name)).find(Boolean);
  const srcset = largestOf(element.getAttribute('srcset')) || LAZY_SRCSET.map((name) => largestOf(element.getAttribute(name))).find(Boolean);
  const lazy = LAZY_ATTRIBUTES.map((name) => element.getAttribute(name)).find((value) => value && !/^data:/i.test(value));
  const source = element.getAttribute('src');
  const best = full || srcset || lazy || (source && !/^data:/i.test(source) ? source : '');
  const shown = (source && !/^data:/i.test(source) ? source : '') || lazy || srcset;
  const width = number(element.getAttribute('width')) || number(widthOf(element.getAttribute('srcset') || element.getAttribute('data-srcset')));
  return { best, shown, width, height: number(element.getAttribute('height')) };
}

/**
 * The pictures (and with `videos`, the videos) of a gallery page: [{ url, thumb, kind, format, width, height, name }], each
 * once (its biggest copy). `pageUrl`: the page's address, which its links are read against (or its <base>).
 */
export function collectPageMedia(doc, pageUrl, { videos = false } = {}) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return [];
  const baseElement = doc.querySelector('base[href]');
  let base = pageUrl;
  if (baseElement) { try { base = new URL(baseElement.getAttribute('href'), pageUrl).href; } catch { /* the page's */ } }
  const absolute = (href) => {
    if (typeof href !== 'string' || !href.trim() || /^\s*(?:data|blob|javascript):/i.test(href)) return '';
    try { const url = new URL(href.trim(), base); return /^https?:$/.test(url.protocol) ? url.href.replace(/#.*$/s, '') : ''; } catch { return ''; }
  };
  const found = [];
  const add = (url, details) => {
    if (!url || /\.svgz?(?:[?#]|$)/i.test(url)) return;
    const format = (extensionOf(url) || (details.kind === 'video' ? 'mp4' : 'jpg')).replace('jpeg', 'jpg');
    found.push({ url, thumb: details.thumb || '', kind: details.kind, format, width: details.width || 0, height: details.height || 0, name: String(details.name || '').trim().slice(0, 100) });
  };
  const tiny = (source) => source.width && source.height && source.width <= GALLERY_LIMITS.TINY && source.height <= GALLERY_LIMITS.TINY;
  const used = new Set();
  // Links to a full-size picture (around a thumbnail, or bare).
  for (const link of doc.querySelectorAll('a[href]')) {
    const url = absolute(link.getAttribute('href'));
    if (!url || !IMAGE_FILE.test(url)) continue;
    const image = link.querySelector('img');
    const source = image ? imageSources(image) : null;
    if (image) used.add(image);
    add(url, { kind: 'image', thumb: source ? absolute(source.shown) : '', name: (image && image.getAttribute('alt')) || link.getAttribute('title') || '' });
  }
  for (const image of doc.querySelectorAll('img')) {
    if (used.has(image)) continue;
    const source = imageSources(image);
    if (tiny(source)) continue;
    const url = absolute(source.best);
    if (url) add(url, { kind: 'image', thumb: absolute(source.shown), width: source.width, height: source.height, name: image.getAttribute('alt') });
  }
  for (const source of doc.querySelectorAll('picture > source')) {
    const url = absolute(largestOf(source.getAttribute('srcset')) || LAZY_SRCSET.map((name) => largestOf(source.getAttribute(name))).find(Boolean));
    if (url) add(url, { kind: 'image' });
  }
  for (const meta of doc.querySelectorAll('meta[property="og:image"], meta[name="og:image"], meta[property="og:image:url"]')) {
    const url = absolute(meta.getAttribute('content'));
    if (url) add(url, { kind: 'image' });
  }
  if (videos) {
    for (const video of doc.querySelectorAll('video')) {
      const poster = absolute(video.getAttribute('poster'));
      for (const element of [video, ...video.querySelectorAll('source')]) {
        const url = absolute(element.getAttribute('src') || element.getAttribute('data-src'));
        if (url && !/\.(m3u8|mpd)(?:[?#]|$)/i.test(url)) add(url, { kind: 'video', thumb: poster, width: number(video.getAttribute('width')), height: number(video.getAttribute('height')) });
      }
    }
    for (const link of doc.querySelectorAll('a[href]')) {
      const url = absolute(link.getAttribute('href'));
      if (url && VIDEO_FILE.test(url)) add(url, { kind: 'video', name: link.textContent });
    }
  }
  return dedupeItems(found);
}

/** A gallery page read: { items, next: { url, via } | null, title }. `selector`: the Next button the user picked. */
export function readGalleryPage(doc, pageUrl, { selector = '', videos = false } = {}) {
  const title = (doc.querySelector('title') && doc.querySelector('title').textContent.trim()) || '';
  return { items: collectPageMedia(doc, pageUrl, { videos }), next: findNextPage(doc, pageUrl, { selector }), title: title.slice(0, 200) };
}

/** The same, from the page's HTML (DOMParser: the offscreen document's, or the Firefox background page's). */
export function parseGalleryPage(html, pageUrl, options = {}) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  return readGalleryPage(doc, pageUrl, options);
}

// ----------------------------------------------------------------------------------------------------------- the crawl
// A site as its last two labels (its last three after a short second one: example.co.uk), for "this site only".
export function siteOf(url) {
  const parsed = parse(url);
  if (!parsed) return '';
  const labels = parsed.hostname.replace(/^www\./, '').split('.');
  if (/^\d+$/.test(labels[labels.length - 1]) || labels.length <= 2) return parsed.hostname;
  const keep = labels[labels.length - 2].length <= 3 && labels[labels.length - 1].length === 2 ? 3 : 2;
  return labels.slice(-keep).join('.');
}

/** How long a 429 / 503 answer asks to wait (Retry-After: seconds, or a date), in milliseconds (0: it doesn't say). */
export function retryAfter(value, now = Date.now()) {
  const text = String(value || '').trim();
  if (!text) return 0;
  if (/^\d+(?:\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000);
  const when = Date.parse(text);
  return Number.isFinite(when) ? Math.max(0, when - now) : 0;
}

/**
 * Crawls a gallery from `start`: each page fetched (`fetchPage(url)` → { ok, status, html, url, retryAfter }), read
 * (`parse(html, url, { selector, videos })` → readGalleryPage's answer), and its new items given to `onPage({ page, url,
 * items, next })`, then on to its next page after `delay` milliseconds. A 429 / 503 is waited out (its Retry-After, else
 * the delay doubled each time; RETRIES times at most). Stops (`reason`): 'end' (no next page), 'repeat' (a page seen
 * already), 'no-new' (a page with nothing new), 'max-pages', 'other-site' (with `sameSite`, a page on another site),
 * 'items' (MAX_ITEMS), 'rate-limited', 'error' (the first page could not be read), 'cancelled' (`signal`).
 * Answers { pages, items, errors, reason }.
 */
export async function crawlGallery({ start, fetchPage, parse: read, sleep, maxPages = GALLERY_LIMITS.PAGES, delay = GALLERY_LIMITS.DELAY, sameSite = true, selector = '', videos = false, signal = null, onPage = () => {}, onError = () => {} }) {
  const pages = Math.max(1, Math.min(GALLERY_LIMITS.MAX_PAGES, Math.round(Number(maxPages)) || GALLERY_LIMITS.PAGES));
  const pause = Math.max(0, Math.min(GALLERY_LIMITS.MAX_DELAY, Number(delay) || 0));
  const site = siteOf(start);
  const visited = new Set();
  const keys = new Set();
  let url = String(start || '').replace(/#.*$/s, ''), page = 0, count = 0, errors = 0, reason = 'end', guessed = false;
  const cancelled = () => !!(signal && signal.aborted);
  while (url) {
    if (cancelled()) { reason = 'cancelled'; break; }
    if (page >= pages) { reason = 'max-pages'; break; }
    if (visited.has(url)) { reason = 'repeat'; break; }
    if (sameSite && siteOf(url) !== site) { reason = 'other-site'; break; }
    visited.add(url);
    if (page > 0 && pause) await sleep(pause);
    let response = null, tries = 0, wait = Math.max(pause, 1000);
    for (;;) {
      if (cancelled()) break;
      try { response = await fetchPage(url); } catch { response = null; }
      if (!response || (response.status !== 429 && response.status !== 503)) break;
      if (++tries > GALLERY_LIMITS.RETRIES) { response = { ok: false, status: 429, limited: true }; break; }
      const asked = retryAfter(response.retryAfter);
      if (asked > GALLERY_LIMITS.MAX_WAIT) { response = { ok: false, status: 429, limited: true }; break; }
      await sleep(asked || wait);
      wait = Math.min(GALLERY_LIMITS.MAX_WAIT, wait * 2);
    }
    if (cancelled()) { reason = 'cancelled'; break; }
    if (response && response.limited) { errors++; onError({ url, status: 429 }); reason = 'rate-limited'; break; }
    if (!response || !response.ok) {
      // (a guessed page that isn't there: the gallery's end, not an error)
      if (!(guessed && response && response.status === 404)) { errors++; onError({ url, status: response ? response.status : 0 }); }
      reason = page === 0 ? 'error' : 'end';
      break;
    }
    let answer;
    try { answer = await read(response.html, response.url || url, { selector, videos }); } catch { answer = null; }
    if (!answer) { errors++; onError({ url, status: 0 }); reason = page === 0 ? 'error' : 'end'; break; }
    if (response.url && response.url !== url) visited.add(response.url.replace(/#.*$/s, ''));
    page++;
    const fresh = [];
    for (const item of answer.items || []) {
      const key = dedupeKey(item.url);
      if (keys.has(key) || count + fresh.length >= GALLERY_LIMITS.MAX_ITEMS) continue;
      keys.add(key);
      fresh.push({ ...item, page, pageUrl: url });
    }
    count += fresh.length;
    await onPage({ page, url, items: fresh, next: answer.next, title: answer.title || '' });
    if (count >= GALLERY_LIMITS.MAX_ITEMS) { reason = 'items'; break; }
    if (!fresh.length && page > 1) { reason = 'no-new'; break; }
    url = answer.next && answer.next.url ? answer.next.url.replace(/#.*$/s, '') : '';
    guessed = !!(answer.next && answer.next.via === 'guess');
  }
  return { pages: page, items: count, errors, reason };
}

/**
 * The addresses of a pattern checked (`probe(url)` → { size, mime, format, kind } | null: a HEAD request), CHECKS at once,
 * each answer to `onResult(url, probe | null, index)`. Answers how many exist. Stops early on `signal`.
 */
export async function checkAll(urls, probe, { concurrency = GALLERY_LIMITS.CHECKS, signal = null, onResult = () => {} } = {}) {
  let next = 0, found = 0;
  const worker = async () => {
    while (next < urls.length && !(signal && signal.aborted)) {
      const index = next++;
      let result = null;
      try { result = await probe(urls[index]); } catch { result = null; }
      if (result) found++;
      await onResult(urls[index], result, index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, urls.length)) }, worker));
  return found;
}

// --------------------------------------------------------------------------------------------------------- the review
/**
 * The review's filters: `minWidth` / `minHeight` (pixels: what isn't known passes), `kind` ('image' / 'video' / ''), `format`
 * ('jpg'…), `minSize` (bytes: what isn't known passes) and `text` (in the address).
 */
export function filterGallery(items, { minWidth = 0, minHeight = 0, kind = '', format = '', minSize = 0, text = '' } = {}) {
  const query = String(text || '').trim().toLowerCase();
  return items.filter((item) => (!minWidth || !item.width || item.width >= minWidth)
    && (!minHeight || !item.height || item.height >= minHeight)
    && (!kind || item.kind === kind)
    && (!format || item.format === format || (format === 'jpg' && item.format === 'jpeg'))
    && (!minSize || !item.size || item.size >= minSize)
    && (!query || String(item.url).toLowerCase().includes(query)));
}

/**
 * What the chosen items are saved as: the folder "site/gallery" (the gallery: its first page's title) and each file's name,
 * its page and its place among them zero-padded ("p01-001"), so the files sort in the gallery's order.
 */
export function galleryNames(items, { start = '', title = '' } = {}) {
  const pages = items.reduce((most, item) => Math.max(most, item.page || 0), 0);
  const pageWidth = Math.max(2, String(pages).length);
  const indexWidth = Math.max(3, String(items.length).length);
  const host = (parse(start) && parse(start).hostname.replace(/^www\./, '')) || '';
  const folder = safeFolder([host, safeFileName(title, 60) || 'gallery'].filter(Boolean).join('/'));
  const names = items.map((item, index) => `${item.page ? `p${String(item.page).padStart(pageWidth, '0')}-` : ''}${String(index + 1).padStart(indexWidth, '0')}`);
  return { folder, names };
}
