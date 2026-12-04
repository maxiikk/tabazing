// Sticky notes stuck on web pages, kept with the page: storage.local KEY.STICKY_NOTES, by normalized URL (as its highlights
// and its note are), so they come back where they were, after a restart too, whichever tab shows the page.
//
// Where a note goes back to, as the page changes size or content:
//   1. its anchor: the element under its corner when it was put there (a selector for it, how far into it the note was, and
//      the start of its text to tell it is still the same one): the note follows it as the page reflows, moves, grows or
//      narrows (further in, in proportion, when its width changed);
//   2. else (that element is gone, hidden, or now says something else) where it was on the page: as far from the left as it
//      was, or from the right when it was on the right, or in proportion when it was in the middle, should the window be
//      narrower or wider now;
//   3. and always on the page: never wider than the window, never past the page's end (so it never makes the page scroll).
//
// stickyPlacement() is what the page runs (injected by the background before sticky-notes.js): it refers to nothing outside
// itself.

import { KEY, LIMITS } from './constants.js';
import { highlightKey } from './highlights.js';
import { withLock } from './store.js';

// The colours of a note, in the order offered (the first is a new note's).
export const STICKY_COLORS = Object.freeze(['yellow', 'pink', 'blue', 'green', 'purple', 'orange', 'grey']);
const ID = /^[a-z0-9]{6,24}$/;
const COORDINATE_MAX = 1_000_000;
const ANCHOR_SELECTOR_MAX = 1000;
const isTime = (value) => Number.isFinite(value) && value > 0;
const cut = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const within = (value, low, high, otherwise) => (Number.isFinite(value) ? Math.min(Math.max(value, low), high) : otherwise);
const tenth = (value) => Math.round(value * 10) / 10;

/**
 * Where notes go on a page, as the page runs it: `install` puts it at window.__tabazingStickyPlacement for sticky-notes.js.
 * Refers to nothing outside itself.
 */
export function stickyPlacement(install = false) {
  const SIZES = { width: 248, height: 188, minimumWidth: 168, minimumHeight: 104, maximumWidth: 640, maximumHeight: 720, bubble: 40, margin: 8 };
  const TEXT_KEPT = 48; // characters of the anchor's text kept, to tell it is still the same element
  const TEXT_COMPARED = 16;
  const DEPTH_MAX = 12; // elements in a selector, at most
  const ANCHOR_CLIMB_MAX = 6;
  // Ids a framework makes up anew on every load (React's ":r3:", Ember's "ember123", long numbers, UUIDs): never anchored by.
  const MADE_UP_ID = /\d{4,}|^:|^[0-9a-f-]{16,}$|^(ember|react|radix|headlessui|mui|rc|ng|vue|svelte)[-_:]/i;
  const squeeze = (text) => String(text || '').replace(/\s+/g, ' ').trim();
  const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
  const escape = (value) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : String(value).replace(/[^\w-]/g, (character) => '\\' + character));
  // The start of an element's text (TEXT_KEPT characters), read only as far as that: cheap however much the element holds.
  function textOf(element) {
    const walker = element.ownerDocument.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */);
    let text = '';
    while (text.length < TEXT_KEPT * 4 && walker.nextNode()) text += walker.currentNode.nodeValue + ' ';
    return squeeze(text).slice(0, TEXT_KEPT);
  }
  const sameText = (saved, now) => !saved || squeeze(saved).slice(0, TEXT_COMPARED) === squeeze(now).slice(0, TEXT_COMPARED);

  function uniqueId(element) {
    const id = element.getAttribute('id');
    if (!id || MADE_UP_ID.test(id)) return '';
    const selector = '#' + escape(id);
    try { return element.ownerDocument.querySelectorAll(selector).length === 1 ? selector : ''; } catch { return ''; }
  }
  /** A selector that finds `element` again ('' for none): from the nearest steady id, else from <body>, by place among its kind. */
  function selectorFor(element) {
    const document = element && element.ownerDocument;
    if (!document || element.nodeType !== 1 || element === document.body || element === document.documentElement) return '';
    const parts = [];
    let rooted = false;
    for (let node = element; node && parts.length < DEPTH_MAX; node = node.parentElement) {
      if (node === document.body) { parts.unshift('body'); rooted = true; break; }
      if (node === document.documentElement || node.nodeType !== 1) break;
      const id = uniqueId(node);
      if (id) { parts.unshift(id); rooted = true; break; }
      const tag = node.localName, parent = node.parentElement;
      const kind = parent ? [...parent.children].filter((other) => other.localName === tag) : [node];
      parts.unshift(kind.length > 1 ? `${escape(tag)}:nth-of-type(${kind.indexOf(node) + 1})` : escape(tag));
    }
    const selector = parts.join(' > ');
    if (!selector || (!rooted && parts.length < 2)) return '';
    try { return document.querySelector(selector) === element ? selector : ''; } catch { return ''; }
  }
  // Whether `element` or one around it stays put on screen as the page scrolls (fixed, sticky): no anchor, it moves.
  function floats(element) {
    const view = element.ownerDocument.defaultView;
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const position = view.getComputedStyle(node).position;
      if (position === 'fixed' || position === 'sticky') return true;
    }
    return false;
  }
  /**
   * The page's element at (x, y) on screen to stick a note to, past `skip` (the notes' own element): the nearest box of some
   * size around what is there (a paragraph, not a word of it), that scrolls with the page. null when there is none.
   */
  function anchorAt(x, y, skip) {
    const document = skip.ownerDocument, view = document.defaultView;
    const candidates = document.elementsFromPoint(x, y).filter((element) => element !== skip && !skip.contains(element) && element !== document.documentElement && element !== document.body);
    for (const candidate of candidates) {
      if (floats(candidate)) continue;
      let element = candidate;
      for (let steps = 0; element && element !== document.body && steps < ANCHOR_CLIMB_MAX; steps++, element = element.parentElement) {
        const box = element.getBoundingClientRect(), display = view.getComputedStyle(element).display;
        if (box.width >= 48 && box.height >= 24 && display !== 'inline' && display !== 'contents') return selectorFor(element) ? element : null;
      }
      return null;
    }
    return null;
  }
  /** The anchor kept for a note at (x, y) on the page on `element`, whose box `box` is in the page's coordinates. */
  const describe = (element, box, x, y) => ({
    selector: selectorFor(element), x: Math.round((x - box.left) * 10) / 10, y: Math.round((y - box.top) * 10) / 10,
    width: Math.round(box.width * 10) / 10, height: Math.round(box.height * 10) / 10, text: textOf(element),
  });
  // Across a window `now` wide instead of `before`: as far from the side it was near, in proportion in the middle third.
  function acrossWidth(x, width, before, now) {
    if (!before || Math.abs(before - now) < 1) return x;
    const middle = x + width / 2;
    if (middle < before / 3) return x;
    if (middle > (before * 2) / 3) return now - (before - x);
    return (middle / before) * now - width / 2;
  }
  /** A note's size on a page `width` wide (a bubble when folded). */
  function sizeOf(note, width) {
    if (note.collapsed) return { width: SIZES.bubble, height: SIZES.bubble };
    return {
      width: clamp(note.width || SIZES.width, SIZES.minimumWidth, Math.min(SIZES.maximumWidth, width - 2 * SIZES.margin)),
      height: clamp(note.height || SIZES.height, SIZES.minimumHeight, SIZES.maximumHeight),
    };
  }
  /**
   * Where `note` goes now ({ x, y, via: 'anchor' | 'page' }), on a page `page.width` wide (the window, less its scroll bar)
   * and `page.height` tall, its anchor's box there (`page.anchor`: { left, top, width, height, text }) or null when it isn't.
   */
  function place(note, page) {
    const size = sizeOf(note, page.width), saved = note.anchor, found = page.anchor;
    let x, y, via = 'page';
    if (saved && found && found.width > 0 && found.height > 0 && saved.width > 0 && sameText(saved.text, found.text)) {
      x = found.left + (Math.abs(found.width - saved.width) < 1 ? saved.x : (saved.x / saved.width) * found.width);
      y = found.top + Math.min(saved.y, found.height);
      via = 'anchor';
    } else {
      x = acrossWidth(note.x, size.width, note.viewportWidth, page.width);
      y = note.y;
    }
    return { x: Math.round(clamp(x, 0, page.width - size.width)), y: Math.round(clamp(y, 0, page.height - size.height)), via };
  }
  const api = { SIZES, selectorFor, anchorAt, describe, place, sizeOf, sameText, textOf };
  if (install) window.__tabazingStickyPlacement = api;
  return api;
}
const { SIZES } = stickyPlacement();

/** The key a page's notes are kept under ('' for an address that can't have any): the one its highlights have. */
export const stickyKey = (url) => highlightKey(url);
export const newStickyId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0');

function cleanAnchor(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.selector !== 'string' || !raw.selector || raw.selector.length > ANCHOR_SELECTOR_MAX) return null;
  const width = within(raw.width, 0, COORDINATE_MAX, 0), height = within(raw.height, 0, COORDINATE_MAX, 0);
  if (!width || !height) return null;
  return {
    selector: raw.selector, x: tenth(within(raw.x, -COORDINATE_MAX, COORDINATE_MAX, 0)), y: tenth(within(raw.y, -COORDINATE_MAX, COORDINATE_MAX, 0)),
    width: tenth(width), height: tenth(height), text: cut(raw.text, 48),
  };
}
/** One note as stored, from anything: null when it has no id. */
export function cleanStickyNote(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  const t = isTime(raw.t) ? raw.t : 0;
  return {
    id: raw.id,
    text: cut(raw.text, LIMITS.STICKY_TEXT_MAX),
    color: STICKY_COLORS.includes(raw.color) ? raw.color : STICKY_COLORS[0],
    x: Math.round(within(raw.x, 0, COORDINATE_MAX, 0)),
    y: Math.round(within(raw.y, 0, COORDINATE_MAX, 0)),
    width: Math.round(within(raw.width, SIZES.minimumWidth, SIZES.maximumWidth, SIZES.width)),
    height: Math.round(within(raw.height, SIZES.minimumHeight, SIZES.maximumHeight, SIZES.height)),
    viewportWidth: Math.round(within(raw.viewportWidth, 0, COORDINATE_MAX, 0)),
    anchor: cleanAnchor(raw.anchor),
    collapsed: raw.collapsed === true,
    // (resized by hand: it keeps its height; else it grows with its text. One kept before this was known: when not as tall as a new one)
    sized: typeof raw.sized === 'boolean' ? raw.sized : Number.isFinite(raw.height) && Math.round(raw.height) !== SIZES.height,
    z: Math.round(within(raw.z, 0, COORDINATE_MAX, 0)), // its place in the pile: the one brought forward last is the highest
    t,
    edited: isTime(raw.edited) ? raw.edited : t,
  };
}
const cleanTitle = (title) => String(title || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.TITLE_MAX);
function cleanPage(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.url !== 'string' || !Array.isArray(raw.items)) return null;
  const seen = new Set(), items = [];
  for (const item of raw.items) {
    const clean = cleanStickyNote(item);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    items.push(clean);
    if (items.length >= LIMITS.STICKY_NOTES_PER_PAGE_MAX) break;
  }
  if (!items.length) return null;
  return {
    url: raw.url.slice(0, LIMITS.MAX_URL_KEY), title: cleanTitle(raw.title), t: isTime(raw.t) ? raw.t : Math.max(0, ...items.map((x) => x.edited)), items,
    ...(raw.hidden === true && { hidden: true }),
  };
}

/** Every page's notes: { [key]: { url, title, t, items, hidden? } } (`hidden`: put away on the page, until shown again). */
export async function getStickyNotes() {
  const stored = (await chrome.storage.local.get(KEY.STICKY_NOTES))[KEY.STICKY_NOTES];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [key, raw] of Object.entries(stored)) {
      const page = key.length <= LIMITS.MAX_URL_KEY ? cleanPage(raw) : null;
      if (page) out[key] = page;
    }
  }
  return out;
}

// Change the stored notes in one go (under a lock shared with the extension's other pages): `change` gets them all and
// changes them in place; what it returns is what this resolves to. The pages changed longest ago go past the limit.
function updateStickyNotes(change) {
  return withLock('stickyNotes', async () => {
    const pages = await getStickyNotes();
    const result = change(pages);
    for (const [key, page] of Object.entries(pages)) if (!page.items.length) delete pages[key];
    Object.keys(pages).sort((first, second) => pages[second].t - pages[first].t).slice(LIMITS.STICKY_PAGES_MAX).forEach((key) => delete pages[key]);
    await chrome.storage.local.set({ [KEY.STICKY_NOTES]: pages });
    return result;
  });
}
function pageFor(pages, url, title) {
  const key = stickyKey(url);
  if (!key) return null;
  if (!pages[key]) pages[key] = { url, title: cleanTitle(title), t: Date.now(), items: [] };
  else if (title) pages[key].title = cleanTitle(title);
  return pages[key];
}

/** A new note on the page at `url` (given an id when it has none, or one the page has): resolves to it as kept, or null (none fits). */
export function addStickyNote(url, title, raw) {
  return updateStickyNotes((pages) => {
    const page = pageFor(pages, url, title);
    if (!page || page.items.length >= LIMITS.STICKY_NOTES_PER_PAGE_MAX) return null;
    const id = raw && typeof raw.id === 'string' && ID.test(raw.id) && !page.items.some((x) => x.id === raw.id) ? raw.id : newStickyId();
    const now = Date.now();
    const item = cleanStickyNote({ ...raw, id, t: now, edited: now, z: Math.max(0, ...page.items.map((x) => x.z + 1)) });
    page.items.push(item);
    page.t = now;
    delete page.hidden; // (a note added shows the page's notes again)
    return item;
  });
}
// What a note may have changed: its text, colour, place, size (by hand or not), whether it is folded, its place in the pile.
const CHANGEABLE = ['text', 'color', 'x', 'y', 'width', 'height', 'viewportWidth', 'anchor', 'collapsed', 'sized', 'z'];
/** A note changed (any of CHANGEABLE): resolves to it as kept now, or null when it isn't there. */
export function editStickyNote(url, id, change = {}) {
  const key = stickyKey(url);
  return updateStickyNotes((pages) => {
    const page = pages[key];
    const index = page ? page.items.findIndex((x) => x.id === id) : -1;
    if (index < 0) return null;
    const before = page.items[index], now = Date.now();
    const picked = Object.fromEntries(CHANGEABLE.filter((name) => change && name in change).map((name) => [name, change[name]]));
    const item = cleanStickyNote({ ...before, ...picked, edited: 'text' in picked && picked.text !== before.text ? now : before.edited });
    page.items[index] = item;
    page.t = now;
    return item;
  });
}
/** The page's notes put away (`hidden`) or shown again: resolves to whether they are hidden now, or null when it has none. */
export function setStickyHidden(url, hidden) {
  const key = stickyKey(url);
  return updateStickyNotes((pages) => {
    const page = pages[key];
    if (!page) return null;
    if (hidden) page.hidden = true;
    else delete page.hidden;
    return !!hidden;
  });
}
/** How many notes each page has: { [key]: count }. */
export const stickyCounts = (pages) => Object.fromEntries(Object.entries(pages).map(([key, page]) => [key, page.items.length]));
/** Take these notes (ids) off the page: resolves to them (for Undo: restoreStickyNotes). */
export function removeStickyNotes(url, ids) {
  const key = stickyKey(url), gone = new Set(ids);
  return updateStickyNotes((pages) => {
    const page = pages[key];
    if (!page) return [];
    const removed = page.items.filter((x) => gone.has(x.id));
    page.items = page.items.filter((x) => !gone.has(x.id));
    return removed;
  });
}
/** Undo: notes taken off (removeStickyNotes) back on their page, as they were. Resolves to how many came back. */
export function restoreStickyNotes(url, title, items) {
  return updateStickyNotes((pages) => {
    const page = pageFor(pages, url, title);
    if (!page) return 0;
    let count = 0;
    for (const raw of items) {
      const item = cleanStickyNote(raw);
      if (!item || page.items.some((x) => x.id === item.id) || page.items.length >= LIMITS.STICKY_NOTES_PER_PAGE_MAX) continue;
      page.items.push(item);
      count++;
    }
    if (count) page.t = Date.now();
    return count;
  });
}
// A restore (utils/backup.js): pages ([{ url, title, items }]) and their notes, added to the ones here. A note that is here
// (the same id on the same page) is updated when it differs; nothing here goes. Resolves to { added, updated, skipped }.
export function mergeStickyNotes(list) {
  return updateStickyNotes((pages) => {
    const out = { added: 0, updated: 0, skipped: 0 };
    for (const raw of Array.isArray(list) ? list : []) {
      const page = raw && typeof raw.url === 'string' && Array.isArray(raw.items) ? pageFor(pages, raw.url, raw.title) : null;
      if (!page) { out.skipped += Array.isArray(raw && raw.items) ? raw.items.length : 1; continue; }
      for (const entry of raw.items) {
        const item = cleanStickyNote(entry);
        if (!item) { out.skipped++; continue; }
        if (!item.t || item.t > Date.now()) item.t = Date.now();
        if (!item.edited || item.edited > Date.now()) item.edited = item.t;
        const index = page.items.findIndex((x) => x.id === item.id);
        if (index >= 0) {
          if (JSON.stringify(page.items[index]) === JSON.stringify(item)) out.skipped++;
          else { page.items[index] = item; out.updated++; }
        } else if (page.items.length >= LIMITS.STICKY_NOTES_PER_PAGE_MAX) out.skipped++;
        else { page.items.push(item); out.added++; }
        page.t = Math.max(page.t, item.edited);
      }
    }
    return out;
  });
}
