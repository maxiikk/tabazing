// Text highlighted on web pages, kept with the page: storage.local KEY.HIGHLIGHTS, by normalized URL (as notes are, so
// the highlights and the page's note go together, after a restart too, whichever tab shows the page).
//
// A highlight is found again the way the W3C Web Annotation model describes (and Hypothesis does it): by its text with
// a little of what is before and after it (TextQuoteSelector: exact, prefix, suffix) and by where it was in the page's
// text (TextPositionSelector: start, end). The position is tried first, then the quote wherever it is (its context and
// nearness to where it was decide between copies), then the quote with its spaces evened out, then the closest text with
// a few differences (the page changed a little). Not found: kept, and listed as such ("orphaned").
//
// highlightAnchoring() is what the page runs (injected by the background before highlighter.js): it refers to nothing
// outside itself.

import { KEY, LIMITS } from './constants.js';
import { normalizeUrl } from './extension.js';
import { withLock } from './store.js';

// The colours to choose from (the first is the one a highlight has when it says none), in the order shown; besides them, a
// colour of one's own: '#rrggbb' (lower case).
export const HIGHLIGHT_COLORS = Object.freeze(['yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'cyan', 'green', 'grey']);
const CUSTOM_COLOR = /^#[0-9a-f]{6}$/;
/** Whether a highlight may have this colour: one of HIGHLIGHT_COLORS, or '#rrggbb'. */
export const isHighlightColor = (color) => HIGHLIGHT_COLORS.includes(color) || (typeof color === 'string' && CUSTOM_COLOR.test(color));
// How each colour shows on a page: translucent, so the page's own text colour reads through, on light pages and dark ones.
const PAGE_TINTS = {
  yellow: 'rgba(255, 212, 0, 0.42)', orange: 'rgba(255, 149, 0, 0.36)', red: 'rgba(255, 69, 58, 0.30)', pink: 'rgba(255, 64, 150, 0.30)', purple: 'rgba(160, 100, 255, 0.32)',
  blue: 'rgba(64, 156, 255, 0.32)', cyan: 'rgba(50, 200, 224, 0.34)', green: 'rgba(52, 199, 89, 0.34)', grey: 'rgba(142, 142, 147, 0.36)',
};
const CUSTOM_ALPHA = 0.38;
const FOCUS_TINT = 'rgba(255, 149, 0, 0.72)';
// The page's style for them (the background's scripting.insertCSS, which no Content-Security-Policy of the page blocks): the
// CSS Custom Highlight API's (windowful-<colour>; windowful-noted underlines those with a note; windowful-focus is the one
// just gone to; windowful-reading and windowful-spoken, what Read aloud reads), and the same for the <windowful-highlight>
// elements of a browser without it.
export const HIGHLIGHT_PAGE_CSS = [
  ...HIGHLIGHT_COLORS.map((color) => `::highlight(windowful-${color}) { background-color: ${PAGE_TINTS[color]}; color: inherit; }`),
  '::highlight(windowful-noted) { text-decoration: underline dotted 2px; text-underline-offset: 3px; }',
  `::highlight(windowful-focus) { background-color: ${FOCUS_TINT}; }`,
  // (Read aloud: the sentence being read, and in it the word)
  '::highlight(windowful-reading) { background-color: rgba(64, 156, 255, 0.16); }',
  '::highlight(windowful-spoken) { background-color: rgba(64, 156, 255, 0.45); }',
  'windowful-highlight { all: unset; display: inline; color: inherit; border-radius: 0.2em; cursor: pointer; -webkit-box-decoration-break: clone; box-decoration-break: clone; transition: background-color 0.3s, box-shadow 0.3s; }',
  ...HIGHLIGHT_COLORS.map((color) => `windowful-highlight[data-color="${color}"] { background-color: ${PAGE_TINTS[color]}; }`),
  'windowful-highlight[data-note] { text-decoration: underline dotted 2px; text-underline-offset: 3px; }',
  `windowful-highlight[data-focus] { background-color: ${FOCUS_TINT}; box-shadow: 0 0 0 2px ${FOCUS_TINT}; }`,
  'windowful-highlighter { all: initial !important; position: fixed !important; inset: 0 auto auto 0 !important; width: 0 !important; height: 0 !important; z-index: 2147483647 !important; display: block !important; }',
].join('\n');
/** The page's style for colours of one's own ('#rrggbb'; anything else is left out): their windowful-custom-<rrggbb> highlights and elements. */
export function customHighlightCss(colors) {
  const rules = [];
  for (const color of new Set(colors)) {
    if (typeof color !== 'string' || !CUSTOM_COLOR.test(color)) continue;
    const tint = `rgba(${parseInt(color.slice(1, 3), 16)}, ${parseInt(color.slice(3, 5), 16)}, ${parseInt(color.slice(5, 7), 16)}, ${CUSTOM_ALPHA})`;
    rules.push(`::highlight(windowful-custom-${color.slice(1)}) { background-color: ${tint}; color: inherit; }`, `windowful-highlight[data-color="${color}"] { background-color: ${tint}; }`);
  }
  return rules.join('\n');
}
const ID = /^[a-z0-9]{6,24}$/;
const isTime = (value) => Number.isFinite(value) && value > 0;
const isOffset = (value) => Number.isInteger(value) && value >= 0;
const cut = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

/** The key a page's highlights are kept under ('' for an address that can't have any). */
export function highlightKey(url) {
  const key = normalizeUrl(url);
  return key && key.length <= LIMITS.MAX_URL_KEY ? key : '';
}
export const newHighlightId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0');

/** One highlight as stored, from anything: null when it has no text or no id. */
export function cleanHighlight(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  const exact = cut(raw.exact, LIMITS.HIGHLIGHT_TEXT_MAX);
  if (!exact.trim()) return null;
  const start = isOffset(raw.start) ? raw.start : null;
  const end = start !== null && isOffset(raw.end) && raw.end > start ? raw.end : start !== null ? start + exact.length : null;
  return {
    id: raw.id,
    color: typeof raw.color === 'string' && isHighlightColor(raw.color.toLowerCase()) ? raw.color.toLowerCase() : HIGHLIGHT_COLORS[0],
    exact,
    prefix: typeof raw.prefix === 'string' ? raw.prefix.slice(-LIMITS.HIGHLIGHT_CONTEXT) : '',
    suffix: cut(raw.suffix, LIMITS.HIGHLIGHT_CONTEXT),
    start,
    end,
    note: cut(raw.note, LIMITS.HIGHLIGHT_NOTE_MAX).trim(),
    t: isTime(raw.t) ? raw.t : 0,
  };
}
const cleanTitle = (title) => String(title || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.TITLE_MAX);
function cleanPage(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.url !== 'string' || !Array.isArray(raw.items)) return null;
  const seen = new Set();
  const items = [];
  for (const item of raw.items) {
    const clean = cleanHighlight(item);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    items.push(clean);
    if (items.length >= LIMITS.HIGHLIGHTS_PER_PAGE_MAX) break;
  }
  if (!items.length) return null;
  return { url: raw.url.slice(0, LIMITS.MAX_URL_KEY), title: cleanTitle(raw.title), t: isTime(raw.t) ? raw.t : Math.max(0, ...items.map((x) => x.t)), items };
}

/** Every page's highlights: { [key]: { url, title, t, items } }. */
export async function getHighlights() {
  const stored = (await chrome.storage.local.get(KEY.HIGHLIGHTS))[KEY.HIGHLIGHTS];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [key, raw] of Object.entries(stored)) {
      const page = key.length <= LIMITS.MAX_URL_KEY ? cleanPage(raw) : null;
      if (page) out[key] = page;
    }
  }
  return out;
}
/** How many highlights each page has: { [key]: count }. */
export const highlightCounts = (pages) => Object.fromEntries(Object.entries(pages).map(([key, page]) => [key, page.items.length]));

// Change the stored highlights in one go (under a lock shared with the other pages of the extension): `change` gets them
// all and changes them in place; what it returns is what this resolves to. The pages changed longest ago go past the limit.
function updateHighlights(change) {
  return withLock('highlights', async () => {
    const pages = await getHighlights();
    const result = change(pages);
    for (const [key, page] of Object.entries(pages)) if (!page.items.length) delete pages[key];
    Object.keys(pages).sort((first, second) => pages[second].t - pages[first].t).slice(LIMITS.HIGHLIGHT_PAGES_MAX).forEach((key) => delete pages[key]);
    await chrome.storage.local.set({ [KEY.HIGHLIGHTS]: pages });
    return result;
  });
}
function pageFor(pages, url, title) {
  const key = highlightKey(url);
  if (!key) return null;
  if (!pages[key]) pages[key] = { url, title: cleanTitle(title), t: Date.now(), items: [] };
  else if (title) pages[key].title = cleanTitle(title);
  return pages[key];
}

/** A new highlight on the page at `url` (given an id when it has none, or one the page has): resolves to it as kept, or null. */
export function addHighlight(url, title, raw) {
  return updateHighlights((pages) => {
    const page = pageFor(pages, url, title);
    if (!page || page.items.length >= LIMITS.HIGHLIGHTS_PER_PAGE_MAX) return null;
    const id = raw && typeof raw.id === 'string' && ID.test(raw.id) && !page.items.some((x) => x.id === raw.id) ? raw.id : newHighlightId();
    const item = cleanHighlight({ ...raw, id, t: Date.now() });
    if (!item) return null;
    page.items.push(item);
    page.t = item.t;
    return item;
  });
}
/** A highlight's colour or note changed ({ color?, note? }): resolves to it as kept now, or null when it isn't there. */
export function editHighlight(url, id, { color, note } = {}) {
  const key = highlightKey(url);
  return updateHighlights((pages) => {
    const page = pages[key];
    const index = page ? page.items.findIndex((x) => x.id === id) : -1;
    if (index < 0) return null;
    const item = cleanHighlight({ ...page.items[index], ...(color !== undefined && { color }), ...(note !== undefined && { note }) });
    if (!item) return null;
    page.items[index] = item;
    page.t = Date.now();
    return item;
  });
}
/** Take these highlights (ids) off the page: resolves to them (for Undo: restoreHighlights). */
export function removeHighlights(url, ids) {
  const key = highlightKey(url);
  const gone = new Set(ids);
  return updateHighlights((pages) => {
    const page = pages[key];
    if (!page) return [];
    const removed = page.items.filter((x) => gone.has(x.id));
    page.items = page.items.filter((x) => !gone.has(x.id));
    return removed;
  });
}
/** Undo: highlights taken off (removeHighlights) back on their page, as they were. Resolves to how many came back. */
export function restoreHighlights(url, title, items) {
  return updateHighlights((pages) => {
    const page = pageFor(pages, url, title);
    if (!page) return 0;
    let count = 0;
    for (const raw of items) {
      const item = cleanHighlight(raw);
      if (!item || page.items.some((x) => x.id === item.id) || page.items.length >= LIMITS.HIGHLIGHTS_PER_PAGE_MAX) continue;
      page.items.push(item);
      count++;
    }
    if (count) page.t = Date.now();
    return count;
  });
}

// A restore (utils/backup.js): pages ([{ url, title, items }]) and their highlights, added to the ones here. A highlight
// that is here (the same id on the same page) is updated when it differs; nothing here goes. Resolves to { added, updated, skipped }.
export function mergeHighlights(list) {
  return updateHighlights((pages) => {
    const out = { added: 0, updated: 0, skipped: 0 };
    for (const raw of Array.isArray(list) ? list : []) {
      const page = raw && typeof raw.url === 'string' && Array.isArray(raw.items) ? pageFor(pages, raw.url, raw.title) : null;
      if (!page) { out.skipped += Array.isArray(raw && raw.items) ? raw.items.length : 1; continue; }
      for (const entry of raw.items) {
        const item = cleanHighlight(entry);
        if (!item) { out.skipped++; continue; }
        if (!item.t || item.t > Date.now()) item.t = Date.now();
        const index = page.items.findIndex((x) => x.id === item.id);
        if (index >= 0) {
          if (JSON.stringify(page.items[index]) === JSON.stringify(item)) out.skipped++;
          else { page.items[index] = item; out.updated++; }
        } else if (page.items.length >= LIMITS.HIGHLIGHTS_PER_PAGE_MAX) out.skipped++;
        else { page.items.push(item); out.added++; }
        page.t = Math.max(page.t, item.t);
      }
    }
    return out;
  });
}

// ---------------------------------------------------------------- Markdown and links
const escapeMarkdown = (text) => text.replace(/([\\[\]*_`<>])/g, '\\$1');
const quoteLines = (text) => text.trim().split(/\r?\n/).map((line) => ('> ' + line.trim()).trimEnd()).join('\n');

/** A link that opens the page scrolled to this text and marks it (a text fragment: #:~:text=). */
export const textFragmentLink = (url, quote) => highlightAnchoring().link(url, quote);

/**
 * Pages' highlights as Markdown: each page a heading linked to it, its note (`notes`: { [key]: text }) under it, then
 * its highlights in the page's order, quoted, each followed by its note and with a link to the very place (↗).
 */
export function highlightsMarkdown(pages, notes = {}) {
  return pages.map((page) => {
    const key = highlightKey(page.url);
    const parts = ['## [' + escapeMarkdown(page.title || page.url) + '](' + page.url.replace(/\)/g, '%29') + ')'];
    if (notes[key]) parts.push(notes[key].trim());
    for (const item of orderOnPage(page.items)) {
      parts.push(quoteLines(item.exact) + ' [↗](' + textFragmentLink(page.url, item).replace(/\)/g, '%29') + ')');
      if (item.note) parts.push(item.note);
    }
    return parts.join('\n\n');
  }).join('\n\n') + '\n';
}
/** Highlights in the order they are on their page (where they were last found), the ones without a place last. */
export const orderOnPage = (items) => [...items].sort((first, second) => (first.start ?? Infinity) - (second.start ?? Infinity) || first.t - second.t);

// ---------------------------------------------------------------- anchoring (runs in the page)
// The page's text as one string (its text nodes in document order, not those of scripts, styles and the like), what
// a selection is there (describe), where a highlight is now (anchor), and that place as a Range. With `install`, it is
// kept as window.__tabazingAnchoring for highlighter.js. `context`: characters kept before and after (LIMITS.HIGHLIGHT_CONTEXT).
export function highlightAnchoring(install = false, context = 32) {
  const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'IFRAME', 'OBJECT', 'WINDOWFUL-HIGHLIGHTER']);
  const FUZZY_WORK = 30000000; // most steps one fuzzy search may take (characters looked at × the quote's length)

  function pageText(root = document.body) {
    const nodes = [], starts = [], index = new Map();
    let text = '';
    if (!root) return { text, nodes, starts, index };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.nodeType === 3 ? NodeFilter.FILTER_ACCEPT : SKIPPED.has(node.nodeName.toUpperCase()) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP),
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data) continue;
      index.set(node, nodes.length);
      nodes.push(node);
      starts.push(text.length);
      text += node.data;
    }
    return { text, nodes, starts, index };
  }
  // A boundary point (container, offset) as a place in the page's text.
  function offsetOf(page, container, offset) {
    if (page.index.has(container)) return page.starts[page.index.get(container)] + Math.min(offset, container.data.length);
    const point = document.createRange();
    try { point.setStart(container, offset); } catch { return -1; }
    let low = 0, high = page.nodes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (point.comparePoint(page.nodes[middle], 0) < 0) low = middle + 1; else high = middle;
    }
    return low < page.nodes.length ? page.starts[low] : page.text.length;
  }
  // What the range holds, as a quote and a place ({ exact, prefix, suffix, start, end }), its spaces at the ends left out; null if it holds no text.
  function describe(range, page = pageText()) {
    let start = offsetOf(page, range.startContainer, range.startOffset);
    let end = offsetOf(page, range.endContainer, range.endOffset);
    if (start < 0 || end <= start) return null;
    while (start < end && /\s/.test(page.text[start])) start++;
    while (end > start && /\s/.test(page.text[end - 1])) end--;
    if (end <= start) return null;
    return { exact: page.text.slice(start, end), prefix: page.text.slice(Math.max(0, start - context), start), suffix: page.text.slice(end, end + context), start, end };
  }

  // How well the text around [start, end) agrees with the prefix and suffix kept (characters that match, from the quote outwards).
  function contextScore(text, start, end, prefix, suffix) {
    let score = 0;
    for (let i = 1; i <= prefix.length && start - i >= 0 && text[start - i] === prefix[prefix.length - i]; i++) score++;
    for (let i = 0; i < suffix.length && end + i < text.length && text[end + i] === suffix[i]; i++) score++;
    return score;
  }
  function bestOccurrence(text, exact, prefix, suffix, expected) {
    let best = null;
    for (let at = text.indexOf(exact), count = 0; at >= 0 && count < 5000; at = text.indexOf(exact, at + 1), count++) {
      const score = contextScore(text, at, at + exact.length, prefix, suffix) * 4 - (expected === null ? 0 : Math.min(1, Math.abs(at - expected) / Math.max(1, text.length)));
      if (!best || score > best.score) best = { start: at, end: at + exact.length, score };
    }
    return best;
  }
  // The text with every run of white space as one space, and where each of its characters was in the original.
  function evenSpaces(text) {
    let out = '';
    const map = [];
    for (let i = 0; i < text.length; i++) {
      const space = /\s/.test(text[i]);
      if (space && out.endsWith(' ')) continue;
      out += space ? ' ' : text[i];
      map.push(i);
    }
    map.push(text.length);
    return { text: out, map };
  }
  // The closest match of `pattern` in text[from, to) with at most `errors` differences (Sellers' edit distance search;
  // each place remembers where its match started): { start, end, errors } or null. Ties go to the one nearest `expected`.
  function fuzzy(text, pattern, from, to, errors, expected) {
    const length = pattern.length;
    let previous = new Int32Array(length + 1), current = new Int32Array(length + 1);
    let previousStart = new Int32Array(length + 1), currentStart = new Int32Array(length + 1);
    for (let i = 0; i <= length; i++) { previous[i] = i; previousStart[i] = from; }
    let best = null;
    for (let j = from; j < to; j++) {
      current[0] = 0; currentStart[0] = j + 1;
      const character = text[j];
      for (let i = 1; i <= length; i++) {
        let cost = previous[i - 1] + (pattern[i - 1] === character ? 0 : 1), start = previousStart[i - 1];
        if (current[i - 1] + 1 < cost) { cost = current[i - 1] + 1; start = currentStart[i - 1]; }
        if (previous[i] + 1 < cost) { cost = previous[i] + 1; start = previousStart[i]; }
        current[i] = cost; currentStart[i] = start;
      }
      const found = current[length];
      if (found <= errors && (!best || found < best.errors || (found === best.errors && expected !== null && Math.abs(currentStart[length] - expected) < Math.abs(best.start - expected)))) best = { start: currentStart[length], end: j + 1, errors: found };
      [previous, current] = [current, previous];
      [previousStart, currentStart] = [currentStart, previousStart];
    }
    if (best) {
      while (best.start < best.end && /\s/.test(text[best.start])) best.start++;
      while (best.end > best.start && /\s/.test(text[best.end - 1])) best.end--;
    }
    return best && best.end > best.start ? best : null;
  }
  function fuzzyNear(text, pattern, expected, errors) {
    const reach = Math.max(2000, pattern.length * 4);
    const whole = text.length * pattern.length <= FUZZY_WORK;
    const from = whole || expected === null ? 0 : Math.max(0, expected - reach);
    const to = whole || expected === null ? Math.min(text.length, Math.floor(FUZZY_WORK / Math.max(1, pattern.length))) : Math.min(text.length, expected + pattern.length + reach);
    return fuzzy(text, pattern, from, to, errors, expected);
  }

  // Where the highlight ({ exact, prefix, suffix, start, end }) is in the page now: { start, end }, or null when its text isn't there.
  function anchor(selector, page = pageText()) {
    const { text } = page;
    const exact = selector.exact || '';
    if (!exact.trim()) return null;
    const expected = Number.isInteger(selector.start) ? selector.start : null;
    const prefix = selector.prefix || '', suffix = selector.suffix || '';
    if (expected !== null && text.slice(expected, expected + exact.length) === exact) return { start: expected, end: expected + exact.length };
    const found = bestOccurrence(text, exact, prefix, suffix, expected);
    if (found) return { start: found.start, end: found.end };
    // the same words, spaced otherwise
    const even = evenSpaces(text);
    const evenExact = exact.replace(/\s+/g, ' ').trim();
    const evenFound = bestOccurrence(even.text, evenExact, prefix.replace(/\s+/g, ' '), suffix.replace(/\s+/g, ' '), null);
    if (evenFound) return { start: even.map[evenFound.start], end: even.map[evenFound.end - 1] + 1 };
    // nearly the same words
    if (evenExact.length < 4) return null;
    const evenExpected = expected === null ? null : Math.max(0, even.map.findIndex((x) => x >= expected));
    if (evenExact.length <= 256) {
      const match = fuzzyNear(even.text, evenExact, evenExpected, Math.max(1, Math.floor(evenExact.length / 4)));
      return match ? { start: even.map[match.start], end: even.map[match.end - 1] + 1 } : null;
    }
    // a long one: its first and last words, each found, as long as what lies between is about as long as it was
    const head = evenExact.slice(0, 64), tail = evenExact.slice(-64);
    const first = fuzzyNear(even.text, head, evenExpected, 16);
    if (!first) return null;
    const last = fuzzyNear(even.text, tail, first.start + evenExact.length - 64, 16);
    if (!last || last.end <= first.start) return null;
    const span = last.end - first.start;
    if (span < evenExact.length * 0.7 || span > evenExact.length * 1.3) return null;
    return { start: even.map[first.start], end: even.map[last.end - 1] + 1 };
  }

  // A place in the page's text ({ start, end }) as a Range over its text nodes.
  function toRange(page, start, end) {
    const { nodes, starts } = page;
    if (!nodes.length || end <= start) return null;
    const find = (offset, atEnd) => {
      let low = 0, high = nodes.length - 1;
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (starts[middle] < offset || (!atEnd && starts[middle] === offset)) low = middle; else high = middle - 1;
      }
      return low;
    };
    const first = find(start, false), last = find(end, true);
    const range = document.createRange();
    range.setStart(nodes[first], Math.min(nodes[first].data.length, start - starts[first]));
    range.setEnd(nodes[last], Math.min(nodes[last].data.length, end - starts[last]));
    return range;
  }
  // The pieces of text nodes a place covers ([{ node, from, to }]), those of white space only left out (between blocks).
  function pieces(page, start, end) {
    const out = [];
    page.nodes.forEach((node, i) => {
      const from = Math.max(0, start - page.starts[i]), to = Math.min(node.data.length, end - page.starts[i]);
      if (to > from && node.data.slice(from, to).trim()) out.push({ node, from, to });
    });
    return out;
  }

  // A link that scrolls to the quote: a text fragment (#:~:text=[prefix-,]start[,end][,-suffix]): a long quote as its
  // first and last words, the words around it to tell copies apart.
  function link(url, { exact = '', prefix = '', suffix = '' } = {}) {
    const encode = (text) => encodeURIComponent(text).replace(/-/g, '%2D');
    const words = exact.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (!words.length) return url;
    const parts = words.length > 8 ? [words.slice(0, 4).join(' '), words.slice(-4).join(' ')] : [words.join(' ')];
    const before = prefix.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).slice(-3).join(' ');
    const after = suffix.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 3).join(' ');
    const directive = 'text=' + [before && encode(before) + '-', ...parts.map(encode), after && '-' + encode(after)].filter(Boolean).join(',');
    const at = url.indexOf('#');
    const base = at < 0 ? url + '#' : url.slice(0, at + 1) + url.slice(at + 1).split(':~:')[0];
    return base + ':~:' + directive;
  }

  const api = { pageText, offsetOf, describe, anchor, toRange, pieces, link };
  if (install) { window.__tabazingAnchoring = api; return true; }
  return api;
}
