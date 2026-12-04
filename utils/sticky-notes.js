// Sticky notes stuck on web pages, kept with the page: storage.local KEY.STICKY_NOTES, by normalized URL (as its highlights
// and its note are), so they come back where they were, after a restart too, whichever tab shows the page.
//
// Where a note goes back to, as the page changes size or content: utils/page-anchors.js (its anchor, else its place on
// the page across a wider or narrower window, and always on the page).
//
// stickyPlacement() is what the page runs (injected by the background after pageAnchors() and before sticky-notes.js): it
// refers to nothing outside itself but the anchors it is given (window.__tabazingPageAnchors in the page).

import { KEY, LIMITS } from './constants.js';
import { highlightKey } from './highlights.js';
import { withLock } from './store.js';
import { pageAnchors, cleanAnchor } from './page-anchors.js';

// The colours of a note, in the order offered (the first is a new note's).
export const STICKY_COLORS = Object.freeze(['yellow', 'pink', 'blue', 'green', 'purple', 'orange', 'grey']);
const ID = /^[a-z0-9]{6,24}$/;
const COORDINATE_MAX = 1_000_000;
const isTime = (value) => Number.isFinite(value) && value > 0;
const cut = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const within = (value, low, high, otherwise) => (Number.isFinite(value) ? Math.min(Math.max(value, low), high) : otherwise);

/**
 * Where notes go on a page, as the page runs it: `install` puts it at window.__tabazingStickyPlacement for sticky-notes.js;
 * `anchors`: pageAnchors() (utils/page-anchors.js), which it adds to. Refers to nothing outside itself.
 */
export function stickyPlacement(install = false, anchors = globalThis.__tabazingPageAnchors) {
  const SIZES = { width: 248, height: 188, minimumWidth: 168, minimumHeight: 104, maximumWidth: 640, maximumHeight: 720, bubble: 40, margin: 8 };
  const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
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
  const place = (note, page) => anchors.follow(note, sizeOf(note, page.width), page);
  const api = { ...anchors, SIZES, place, sizeOf };
  if (install) window.__tabazingStickyPlacement = api;
  return api;
}
const { SIZES } = stickyPlacement(false, pageAnchors());

/** The key a page's notes are kept under ('' for an address that can't have any): the one its highlights have. */
export const stickyKey = (url) => highlightKey(url);
export const newStickyId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0');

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
