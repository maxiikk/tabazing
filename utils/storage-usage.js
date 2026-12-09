// Settings -> Storage: what Windowful tabs keeps on this computer, feature by feature, how full each place it keeps it in
// is, and what can be cleaned up. The places: storage.local (most of it), storage.session (what lasts until the browser
// closes), IndexedDB (the photo editor's work in progress) and the origin private file system (turbo downloads' parts),
// the last two counted in the site's quota (navigator.storage.estimate). A write refused for want of room is told apart
// (isQuotaError), so what failed can say so.
import { KEY } from './constants.js';
import { USAGE_DAY_PREFIX } from './usage.js';
import { storageQuotas } from './browser.js';
import { withLock } from './store.js';
import { sessionBytes, clearSession } from './photo-editor/autosave.js';

/** How full a place may get before Windowful tabs warns about it. */
export const STORAGE_WARN_RATIO = 0.8;
const TURBO_FILE_PREFIX = 'turbo-'; // utils/turbo-host.js: each turbo download's file, turbo-<job id>
const SOURCE_KEEP_MILLISECONDS = 7 * 24 * 60 * 60 * 1000; // where a file saved over a week ago came from: gone on a clean-up

/** Whether a write failed for want of room: Chrome's QUOTA_BYTES, IndexedDB's and the file system's QuotaExceededError, a full disk. */
export function isQuotaError(error) {
  if (!error) return false;
  const text = typeof error === 'string' ? error : `${error.name || ''} ${error.message || ''}`;
  return /quota|QUOTA_BYTES|NS_ERROR_DOM_QUOTA|disk (?:is )?full|no space/i.test(text);
}

const named = (...names) => (key) => names.includes(key);
/**
 * The features, in the order Settings lists them, each with the keys of storage.local that are its (the first one whose
 * test a key passes; what no feature claims is 'other'). The photo editor keeps nothing there (IndexedDB only); downloads
 * also have the turbo downloads' files.
 */
export const STORAGE_FEATURES = Object.freeze([
  { id: 'notes', keys: named(KEY.NOTES, KEY.TITLES, KEY.BOOKMARK_NOTES, KEY.STARS, KEY.HIGHLIGHTS) },
  { id: 'stickyNotes', keys: named(KEY.STICKY_NOTES) },
  { id: 'drawings', keys: (key) => key === KEY.DRAWINGS || /^dw[it]?:/.test(key) },
  { id: 'siteCode', keys: named(KEY.SITE_CODE, KEY.SITE_CSS, KEY.HIDDEN_ELEMENTS) },
  { id: 'requestRules', keys: named(KEY.REQUEST_RULES) },
  { id: 'closedTabs', keys: named(KEY.CLOSED_LOG, KEY.CLOSED_HIDDEN, KEY.SNOOZED) },
  { id: 'downloads', keys: named(KEY.DOWNLOADED, KEY.DOWNLOAD_SOURCES, KEY.TURBO_JOBS, KEY.DOWNLOAD_PLAN, KEY.DOWNLOAD_RETRIES, KEY.DOWNLOAD_RULES, KEY.DOWNLOAD_SETTINGS, KEY.DOWNLOADS_AT_ONCE, KEY.AUTO_RULES, KEY.AUTO_RULES_SEEN) },
  { id: 'photoEditor', keys: () => false },
  { id: 'caches', keys: (key) => /^(?:pv(?:hd)?|dwp):/.test(key) || [KEY.PREVIEW_INDEX, KEY.SHARP_INDEX, KEY.PREVIEW_CLEANUP, KEY.FAVICONS, KEY.RATES, KEY.WEATHER].includes(key) },
  { id: 'usage', keys: (key) => key.startsWith(USAGE_DAY_PREFIX) || key === KEY.USAGE_DAYS || key === KEY.USAGE_LIMIT_DAY },
  { id: 'other', keys: () => true },
]);
/** The feature a key of storage.local is part of. */
export const featureOf = (key) => STORAGE_FEATURES.find((feature) => feature.keys(key)).id;

// A value's size as the browser counts it: its key and its JSON, in UTF-8.
const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
const utf8Length = (text) => (encoder ? encoder.encode(text).length : unescape(encodeURIComponent(text)).length);
export const entryBytes = (key, value) => utf8Length(key) + utf8Length(JSON.stringify(value === undefined ? null : value));

/**
 * What an area holds: { total, features: { [id]: bytes } }. The browser's own count where it has one (getKeys and
 * getBytesInUse), else measured from what the area holds (Firefox; an older Chrome).
 */
export async function measureArea(area, byFeature = true) {
  if (!area) return { total: 0, features: {} };
  const features = {};
  if (typeof area.getBytesInUse === 'function' && (!byFeature || typeof area.getKeys === 'function')) {
    try {
      const total = await area.getBytesInUse(null);
      if (byFeature) {
        const groups = {};
        for (const key of await area.getKeys()) (groups[featureOf(key)] ||= []).push(key);
        for (const [id, keys] of Object.entries(groups)) features[id] = await area.getBytesInUse(keys);
      }
      return { total, features };
    } catch { /* (measured below) */ }
  }
  const all = await area.get(null);
  let total = 0;
  for (const [key, value] of Object.entries(all)) {
    const bytes = entryBytes(key, value);
    total += bytes;
    if (byFeature) features[featureOf(key)] = (features[featureOf(key)] || 0) + bytes;
  }
  return { total, features };
}

// ---------------------------------------------------------------- the turbo downloads' files
async function fileRoot() {
  if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.getDirectory !== 'function') return null;
  return navigator.storage.getDirectory().catch(() => null);
}
/** The turbo downloads' files in the origin private file system: [{ name, id, size }]. */
export async function turboFiles() {
  const root = await fileRoot();
  if (!root || typeof root.entries !== 'function') return [];
  const out = [];
  for await (const [name, handle] of root.entries()) {
    if (handle.kind !== 'file' || !name.startsWith(TURBO_FILE_PREFIX)) continue;
    const file = await handle.getFile().catch(() => null);
    out.push({ name, id: name.slice(TURBO_FILE_PREFIX.length), size: file ? file.size : 0 });
  }
  return out;
}

// ---------------------------------------------------------------- the whole picture
/** The site's quota and how much of it is used (IndexedDB, the file system, caches...): { bytes, quota } (0 where unknown). */
async function originEstimate() {
  if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.estimate !== 'function') return { bytes: 0, quota: 0 };
  const estimate = await navigator.storage.estimate().catch(() => null);
  return { bytes: (estimate && estimate.usage) || 0, quota: (estimate && estimate.quota) || 0 };
}

/**
 * How much each feature keeps and how full each place is: { features: [{ id, bytes }] (STORAGE_FEATURES' order), total,
 * local, session, origin: { bytes, quota } (quota null: no fixed limit; 0: unknown) }.
 */
export async function storageUsage() {
  const quotas = storageQuotas();
  const [local, session, origin, files, editor] = await Promise.all([
    measureArea(chrome.storage.local).catch(() => ({ total: 0, features: {} })),
    measureArea(chrome.storage.session, false).catch(() => ({ total: 0 })),
    originEstimate(),
    turboFiles().catch(() => []),
    sessionBytes().catch(() => 0),
  ]);
  const extra = { downloads: files.reduce((sum, file) => sum + file.size, 0), photoEditor: editor };
  const features = STORAGE_FEATURES.map(({ id }) => ({ id, bytes: (local.features[id] || 0) + (extra[id] || 0) }));
  return {
    features, total: features.reduce((sum, feature) => sum + feature.bytes, 0),
    local: { bytes: local.total, quota: quotas.local }, session: { bytes: session.total, quota: quotas.session }, origin,
  };
}

/** The places past STORAGE_WARN_RATIO of their quota ([{ place: 'local' | 'session' | 'origin', ratio }], fullest first). */
export function storageWarnings(usage) {
  const out = [];
  for (const place of ['local', 'session', 'origin']) {
    const { bytes, quota } = usage[place] || {};
    if (quota > 0 && bytes / quota >= STORAGE_WARN_RATIO) out.push({ place, ratio: Math.min(1, bytes / quota) });
  }
  return out.sort((first, second) => second.ratio - first.ratio);
}

/** How full the places with a quota are, read quickly (no per-feature count): what the switcher checks as it opens. */
export async function storageFullness() {
  const quotas = storageQuotas();
  const [local, session, origin] = await Promise.all([
    quotas.local ? measureArea(chrome.storage.local, false).catch(() => ({ total: 0 })) : { total: 0 },
    measureArea(chrome.storage.session, false).catch(() => ({ total: 0 })),
    originEstimate(),
  ]);
  return storageWarnings({ local: { bytes: local.total, quota: quotas.local }, session: { bytes: session.total, quota: quotas.session }, origin });
}

// ---------------------------------------------------------------- cleaning up
// Each resolves to how many things went. What they keep is never touched: a turbo download not finished, a picture a drawing
// shows, a download still being tried again.
const CLEANUPS = {
  // "Recently closed": the tabs closed in the last days (the browser's own list stays)
  async closedTabs() {
    const stored = await chrome.storage.local.get([KEY.CLOSED_LOG, KEY.CLOSED_HIDDEN]);
    const count = Array.isArray(stored[KEY.CLOSED_LOG]) ? stored[KEY.CLOSED_LOG].length : 0;
    await chrome.storage.local.remove([KEY.CLOSED_LOG, KEY.CLOSED_HIDDEN]);
    return count;
  },
  // the photo editor's work in progress
  async photoEditor() {
    const had = await sessionBytes().catch(() => 0);
    await clearSession();
    return had ? 1 : 0;
  },
  // what finished downloads left behind: the media downloader's downloaded marks, where files saved over a week ago came
  // from, and turbo files no download has any more (what is being tried again is the background's: left)
  async downloads() {
    const stored = await chrome.storage.local.get([KEY.DOWNLOADED, KEY.DOWNLOAD_SOURCES, KEY.TURBO_JOBS]);
    let count = Array.isArray(stored[KEY.DOWNLOADED]) ? stored[KEY.DOWNLOADED].length : 0;
    const sources = stored[KEY.DOWNLOAD_SOURCES] && typeof stored[KEY.DOWNLOAD_SOURCES] === 'object' ? stored[KEY.DOWNLOAD_SOURCES] : {};
    const recent = Object.fromEntries(Object.entries(sources).filter(([, source]) => source && Date.now() - (Number(source.at) || 0) < SOURCE_KEEP_MILLISECONDS));
    const dropped = Object.keys(sources).length - Object.keys(recent).length;
    if (dropped) { await chrome.storage.local.set({ [KEY.DOWNLOAD_SOURCES]: recent }); count += dropped; }
    if (stored[KEY.DOWNLOADED] !== undefined) await chrome.storage.local.remove(KEY.DOWNLOADED);
    const jobs = new Set((Array.isArray(stored[KEY.TURBO_JOBS]) ? stored[KEY.TURBO_JOBS] : []).map((job) => job && job.id));
    const root = await fileRoot();
    for (const file of await turboFiles().catch(() => [])) {
      if (jobs.has(file.id)) continue;
      try { await root.removeEntry(file.name); count++; } catch { /* (one in use: left) */ }
    }
    return count;
  },
  // pictures and pages no drawing has any more (left behind by an older version, or a write cut short)
  drawings: () => withLock('drawings', async () => {
    const keys = typeof chrome.storage.local.getKeys === 'function' ? await chrome.storage.local.getKeys() : Object.keys(await chrome.storage.local.get(null));
    const index = (await chrome.storage.local.get(KEY.DRAWINGS))[KEY.DRAWINGS] || {};
    const pages = keys.filter((key) => key.startsWith('dw:'));
    const stored = await chrome.storage.local.get(pages);
    const used = new Set();
    const removals = [];
    for (const key of pages) {
      const page = stored[key];
      if (!Object.hasOwn(index, key.slice(3))) { removals.push(key); continue; }
      for (const id of Object.keys((page && page.images) || {})) used.add(id);
    }
    for (const key of keys) {
      if ((key.startsWith('dwi:') || key.startsWith('dwp:')) && !used.has(key.slice(4))) removals.push(key);
      if (key.startsWith('dwt:') && !Object.hasOwn(index, key.slice(4))) removals.push(key);
    }
    if (removals.length) await chrome.storage.local.remove(removals);
    return removals.length;
  }),
  // the cards' screenshots, the drawings' pictures in small and the lookups kept a while (made again as they are needed)
  async caches() {
    const keys = typeof chrome.storage.local.getKeys === 'function' ? await chrome.storage.local.getKeys() : Object.keys(await chrome.storage.local.get(null));
    const removals = keys.filter((key) => featureOf(key) === 'caches');
    if (removals.length) await chrome.storage.local.remove(removals);
    return keys.filter((key) => /^pv:/.test(key)).length;
  },
};
/** The features Settings -> Storage has a Clean up for. */
export const STORAGE_CLEANUPS = Object.freeze(Object.keys(CLEANUPS));
/** Clean up a feature (one of STORAGE_CLEANUPS): resolves to how many things went. */
export function cleanStorage(id) {
  if (!Object.hasOwn(CLEANUPS, id)) return Promise.reject(new Error('no such cleanup: ' + id));
  return CLEANUPS[id]();
}
