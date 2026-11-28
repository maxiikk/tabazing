// The names people give their windows ("Research" instead of "Window 2"): the switcher's window list (Rename window…)
// and its palette set them; the window list, the tags on the cards, "Move to…" and the palette show them.
//
// storage.local KEY.WINDOW_NAMES: { [windowId]: { name, urls, t } }. `urls`: the addresses of the window's first
// tabs (windowUrls), which the background keeps current while it is named; `t`: when it was named.
// Window ids last one browser session. When the browser starts again, every name waits under a negative key with
// `pending` (when it began waiting), and the background gives it to the window whose first tabs are most alike (at
// least half of them the same: matchWindowNames) once the browser has put its windows back. A window closed while
// others stay open loses its name; the last one closed keeps it, waiting (the browser is quitting, or on a Mac it
// stays open with no window) for the window that comes back. A name no window came back for is forgotten a day later.
// Everything here works in the background and in the switcher; nothing translates.
import { KEY } from './constants.js';
import { withLock } from './store.js';
import { normalizeUrl, isWorthReopening } from './extension.js';

export const WINDOW_NAMES = Object.freeze({
  NAME_MAX: 60,           // characters in a name
  URLS: 20,               // the window's first tabs whose addresses it is recognized by
  MATCH: 0.5,             // ...and the least share of them two windows must have in common (Jaccard) to be the same one
  COUNT: 50,              // names kept, the most recently given ones
  PENDING_MILLISECONDS: 24 * 3600 * 1000, // a name waits this long for its window to come back
});

const isKey = (key) => /^-?\d+$/.test(key) && key !== '0' && key !== '-0';
const isTime = (value) => Number.isFinite(value) && value > 0;
const cleanUrls = (urls) => (Array.isArray(urls) ? [...new Set(urls.filter((url) => typeof url === 'string' && url && url.length <= 2048))].slice(0, WINDOW_NAMES.URLS) : []);

/** The stored names, checked: the most recently given WINDOW_NAMES.COUNT of them. */
export function cleanWindowNames(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = Object.entries(raw)
    .filter(([key, entry]) => isKey(key) && entry && typeof entry.name === 'string' && entry.name.trim())
    .map(([key, entry]) => [key, {
      name: entry.name.trim().slice(0, WINDOW_NAMES.NAME_MAX),
      urls: cleanUrls(entry.urls),
      t: isTime(entry.t) ? entry.t : 0,
      ...(isTime(entry.pending) ? { pending: entry.pending } : {}),
    }])
    .sort(([, first], [, second]) => second.t - first.t)
    .slice(0, WINDOW_NAMES.COUNT);
  for (const [key, entry] of entries) out[key] = entry;
  return out;
}

/** Every stored name, those waiting for their window included: { [key]: { name, urls, t, pending? } }. */
export async function getWindowNames() {
  return cleanWindowNames((await chrome.storage.local.get(KEY.WINDOW_NAMES))[KEY.WINDOW_NAMES]);
}
const saveWindowNames = (names) => chrome.storage.local.set({ [KEY.WINDOW_NAMES]: cleanWindowNames(names) });

/** The open windows' names, by window id: { [windowId]: name } (those waiting for their window left out). */
export function windowNamesOf(names) {
  const out = {};
  for (const [key, entry] of Object.entries(names)) if (!entry.pending && Number(key) > 0) out[key] = entry.name;
  return out;
}

/** What a window is recognized by: the addresses of its first tabs, in the tab strip's order (blank and New Tab pages
 * left out), normalized. */
export function windowUrls(tabs) {
  const urls = tabs.slice().sort((first, second) => first.index - second.index).map((tab) => tab.url || tab.pendingUrl || '')
    .filter((url) => isWorthReopening(url)).map(normalizeUrl).filter(Boolean);
  return [...new Set(urls)].slice(0, WINDOW_NAMES.URLS);
}

/** How alike two windows' addresses are: the share they have in common (0 to 1, Jaccard); 0 when either has none. */
export function similarity(firstUrls, secondUrls) {
  if (!firstUrls.length || !secondUrls.length) return 0;
  const first = new Set(firstUrls), second = new Set(secondUrls);
  let shared = 0;
  for (const url of first) if (second.has(url)) shared++;
  return shared / (first.size + second.size - shared);
}

/** Name a window (`urls`: windowUrls of its tabs); an empty name takes its name away. Resolves to the stored names. */
export function setWindowName(windowId, name, urls = []) {
  return withLock('windowNames', async () => {
    const names = await getWindowNames();
    const text = String(name || '').trim().slice(0, WINDOW_NAMES.NAME_MAX);
    if (text) names[windowId] = { name: text, urls: cleanUrls(urls), t: Date.now() };
    else delete names[windowId];
    await saveWindowNames(names);
    return names;
  });
}

/** A named window's tabs changed: what it is recognized by follows (written only when it changed). Resolves to
 * whether it did. */
export function updateWindowUrls(windowId, urls) {
  return withLock('windowNames', async () => {
    const names = await getWindowNames();
    const entry = names[windowId];
    const next = cleanUrls(urls);
    if (!entry || entry.pending || JSON.stringify(entry.urls) === JSON.stringify(next)) return false;
    names[windowId] = { ...entry, urls: next };
    await saveWindowNames(names);
    return true;
  });
}

// A key for a name that waits for its window: below every other one waiting (window ids are positive).
const waitingKey = (names) => String(Math.min(0, ...Object.keys(names).map(Number)) - 1);

/** A named window closed: with other windows still open it was closed for good (its name goes); as the last one
 * (`othersOpen` false) its name waits for it to come back. */
export function windowNameClosed(windowId, othersOpen) {
  return withLock('windowNames', async () => {
    const names = await getWindowNames();
    const entry = names[windowId];
    if (!entry || entry.pending) return;
    delete names[windowId];
    if (!othersOpen) names[waitingKey(names)] = { ...entry, pending: Date.now() };
    await saveWindowNames(names);
  });
}

/** The browser started again: window ids are new, so every name waits for its window (rematchWindowNames). Resolves
 * to whether any does. */
export function markWindowNamesPending(now = Date.now()) {
  return withLock('windowNames', async () => {
    const names = await getWindowNames();
    const out = {};
    for (const [key, entry] of Object.entries(names)) if (entry.pending) out[key] = entry;
    for (const entry of Object.values(names)) if (!entry.pending) out[waitingKey(out)] = { ...entry, pending: now };
    if (Object.values(names).some((entry) => !entry.pending)) await saveWindowNames(out);
    return Object.keys(out).length > 0;
  });
}

/**
 * The names waiting for a window, given to the windows they were (`windows`: the open ones, [{ id, urls }]): each to
 * the one most alike, at least WINDOW_NAMES.MATCH alike, that has no name; the closest pairs first, and of equally
 * close ones the name given last. Those still waiting stay (a window may come back later), until PENDING_MILLISECONDS.
 */
export function matchWindowNames(names, windows, now = Date.now()) {
  const out = {}, waiting = [];
  for (const [key, entry] of Object.entries(names)) (entry.pending ? waiting.push([key, entry]) : (out[key] = entry));
  const pairs = [];
  for (const [key, entry] of waiting) {
    for (const window of windows) {
      if (out[window.id]) continue;
      const score = similarity(entry.urls, window.urls);
      if (score >= WINDOW_NAMES.MATCH) pairs.push({ key, entry, window, score });
    }
  }
  pairs.sort((first, second) => second.score - first.score || second.entry.t - first.entry.t);
  const given = new Set();
  for (const { key, entry, window } of pairs) {
    if (given.has(key) || out[window.id]) continue;
    given.add(key);
    out[window.id] = { name: entry.name, urls: window.urls, t: entry.t };
  }
  for (const [key, entry] of waiting) if (!given.has(key) && now - entry.pending < WINDOW_NAMES.PENDING_MILLISECONDS) out[key] = entry; // (its key stays: below every window id)
  return out;
}

/** matchWindowNames on what is stored, written back when anything changed. Resolves to the names. */
export function rematchWindowNames(windows, now = Date.now()) {
  return withLock('windowNames', async () => {
    const names = await getWindowNames();
    if (!Object.values(names).some((entry) => entry.pending)) return names;
    const next = matchWindowNames(names, windows, now);
    if (JSON.stringify(next) !== JSON.stringify(names)) await saveWindowNames(next);
    return next;
  });
}
