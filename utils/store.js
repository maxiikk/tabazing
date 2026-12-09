// Two storage areas, on purpose:
//   - chrome.storage.session: MRU order, overlay flag, launch token. Kept in
//     memory only, wiped when the browser closes, readable only by extension
//     pages - never by content scripts or websites.
//   - chrome.storage.local: tab previews, keyed by normalized URL (tab IDs
//     don't survive a restart). Written to disk, kept 7 days, capped by count
//     and size. Images never leave the device: nothing here touches the network.
//
// Values are still validated on every read. Nothing untrusted can write here
// today, but a bug elsewhere shouldn't be able to turn bad data into bad
// behaviour.

import { KEY, LIMITS, SNOOZE_ALARM, previewKey, sharpKey, tabMetaKey, PREVIEW_PREFIXES, WINDOW_STATES, MODES, launchShow } from './constants.js';
import { normalizeUrl, isWorthReopening } from './extension.js';
import { emptyReview } from './review.js';
import { isAccent, DEFAULT_ACCENT } from './accent.js';
import { getArchived } from './archive.js';
import { cleanGroup } from './groups.js';
import { LANGS } from './i18n.js';
import { isVersion } from './releases.js';
import { cleanSite } from './usage.js';
import { downloadPreferences } from './download-manager.js';
import './link-preview.js'; // (the link preview's rules: globalThis.__tabazingLinkRules)
import { cleanPageToolKeys } from './page-tool-keys.js';
import { WEATHER_UNITS, cleanPlace } from './weather.js';
import { PICTURE_SIDES, PICTURE_SIDE } from './image-convert.js';

const sessionArea = chrome.storage.session;
const localArea = chrome.storage.local;

// Every read-modify-write goes through one queue so concurrent events
// (e.g. onActivated + onRemoved firing together) can't lose updates.
let queue = Promise.resolve();
function serial(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

// Same, but across contexts: the worker and the switcher page both write some
// keys, and Web Locks are shared by every page of the extension.
export function withLock(name, task) {
  return navigator.locks ? navigator.locks.request('tabazing:' + name, task) : serial(task);
}

// ---------- validation ----------
const isId = (value) => Number.isInteger(value) && value >= 0;
const isTime = (value) => Number.isFinite(value) && value > 0;
const isImage = (value) => typeof value === 'string' && PREVIEW_PREFIXES.some((prefix) => value.startsWith(prefix)) && value.length < 4 * 1024 * 1024; // a sharp copy is ~0.1-0.4 MB
const isPreview = (preview) => !!preview && typeof preview === 'object' && isImage(preview.img) && isTime(preview.t);

// The preview index: { [normalizedUrl]: { t: capturedAt, n: imageLength, s: last time an open tab had this URL } }.
// `s` is optional on read (older entries): it then counts as `t`.
function cleanIndex(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, entry] of Object.entries(raw)) {
      if (key && key.length <= LIMITS.MAX_URL_KEY && entry && isTime(entry.t) && Number.isFinite(entry.n) && entry.n >= 0) out[key] = { t: entry.t, n: entry.n, s: isTime(entry.s) ? entry.s : entry.t };
    }
  }
  return out;
}

// ---------- MRU ----------
export async function getMru() {
  const stored = (await sessionArea.get(KEY.MRU))[KEY.MRU];
  return Array.isArray(stored) ? stored.filter(isId).slice(0, LIMITS.MAX_MRU) : [];
}
export function touchMru(tabId) {
  return serial(async () => {
    const mru = (await getMru()).filter((id) => id !== tabId);
    mru.unshift(tabId);
    await sessionArea.set({ [KEY.MRU]: mru.slice(0, LIMITS.MAX_MRU) });
  });
}
export function removeFromMru(tabId) {
  return serial(async () => {
    await sessionArea.set({ [KEY.MRU]: (await getMru()).filter((id) => id !== tabId) });
  });
}
export function replaceInMru(oldId, newId) {
  return serial(async () => {
    const mru = (await getMru()).filter((id) => id !== newId).map((id) => (id === oldId ? newId : id));
    await sessionArea.set({ [KEY.MRU]: mru });
  });
}
export function seedMru(tabIds) {
  return serial(async () => {
    if (!(await getMru()).length) await sessionArea.set({ [KEY.MRU]: tabIds.filter(isId) });
  });
}

// ---------- previews (storage.local, keyed by normalized URL) ----------
const keyOf = (url) => {
  const key = normalizeUrl(url);
  return key && key.length <= LIMITS.MAX_URL_KEY ? key : '';
};

// Previews have no expiry on read: cleanupPreviews() is the only thing that
// deletes them, and it never touches a URL an open tab still has.
// When each page's preview was taken: url -> time (0: none). One read of the index, not of the images.
export async function previewTimes() {
  const index = cleanIndex((await localArea.get(KEY.PREVIEW_INDEX))[KEY.PREVIEW_INDEX]);
  return (url) => { const entry = index[keyOf(url)]; return entry ? entry.t : 0; };
}

// Is the page's preview at most `ms` old? Asked on every Alt+Q, so it is answered at once, from the saves this
// context made itself (only the worker saves previews), never by reading storage. (A worker that has only just
// started may have missed a save that recent: the page is then captured once more.)
// A time "in the future" (the system clock was set back since) counts as long ago: not fresh.
const savedAt = new Map(); // normalized url -> capture time, latest saves only
const within = (age, milliseconds) => age >= 0 && age <= milliseconds;
export function previewFresh(url, milliseconds) {
  const key = keyOf(url);
  return !!key && savedAt.has(key) && within(Date.now() - savedAt.get(key), milliseconds);
}
function noteSaved(key, capturedAt) {
  savedAt.delete(key);
  savedAt.set(key, capturedAt);
  if (savedAt.size > 50) savedAt.delete(savedAt.keys().next().value); // a few seconds' worth at most
}

// Returns { [normalizedUrl]: { img, t } } for the URLs that have a preview.
// Look entries up with normalizeUrl(url).
export async function getPreviews(urls) {
  const keys = [...new Set(urls.map(keyOf).filter(Boolean))];
  if (!keys.length) return {};
  const retrieved = await localArea.get(keys.map(previewKey));
  const out = {};
  for (const key of keys) {
    const candidate = retrieved[previewKey(key)];
    if (isPreview(candidate)) out[key] = candidate;
  }
  return out;
}

// URLs that open tabs have right now (null if Chrome can't tell us). A preview
// for one of these is kept as long as the tab is open, however old it is.
// Starred and archived pages count as open: their previews are kept even while no tab shows them; so do the workspaces'
// tabs (a closed one's card shows its picture).
async function openKeys() {
  try {
    const [tabs, stars, archived, members] = await Promise.all([chrome.tabs.query({ windowType: 'normal' }), getStars(), getArchived(), memberUrls()]);
    return new Set([...tabs.map((tab) => keyOf(tab.url || tab.pendingUrl)).filter(Boolean), ...Object.keys(stars), ...archived.map((entry) => keyOf(entry.url)).filter(Boolean), ...members.map(keyOf).filter(Boolean)]);
  } catch {
    return null;
  }
}
// The addresses of the workspaces' tabs (KEY.WORKSPACES, read as stored: utils/workspaces.js imports this file), or of the
// pages of one kept before 6.25 (they are its tabs, from the next time the workspaces are written).
async function memberUrls() {
  const stored = (await localArea.get(KEY.WORKSPACES))[KEY.WORKSPACES];
  const list = stored && Array.isArray(stored.list) ? stored.list : [];
  const urlsOf = (workspace) => (Array.isArray(workspace.tabs) ? workspace.tabs.map((member) => member && member.url) : Array.isArray(workspace.pages) ? workspace.pages : []);
  return list.flatMap((workspace) => (workspace && typeof workspace === 'object' ? urlsOf(workspace) : [])).filter((url) => typeof url === 'string');
}

// openKeys() at most once, and only if asked: a save may need it for both its caps and its sharp copy.
function lazyOpenKeys() {
  let cached = null;
  return () => (cached = cached || openKeys());
}

const seen = (entry) => Math.max(entry.t, entry.s);

// Who goes first when over a cap: previews no open tab uses (oldest first),
// then previews open tabs use (oldest capture first). `keep` is never listed.
function evictionOrder(index, open, keep) {
  const used = (key) => open.has(key);
  return Object.keys(index)
    .filter((key) => key !== keep)
    .sort((firstKey, secondKey) => (used(firstKey) - used(secondKey)) || (used(firstKey) ? index[firstKey].t - index[secondKey].t : seen(index[firstKey]) - seen(index[secondKey])));
}

const PREVIEW_LIMITS = { count: LIMITS.MAX_PREVIEWS, bytes: LIMITS.MAX_PREVIEW_BYTES };
const SHARP_LIMITS = { count: LIMITS.MAX_SHARP, bytes: LIMITS.MAX_SHARP_BYTES };
const overLimit = (index, caps = PREVIEW_LIMITS) => {
  const keys = Object.keys(index);
  return keys.length > caps.count || keys.reduce((sum, key) => sum + index[key].n, 0) > caps.bytes;
};

// Keys to delete so the cache fits both caps.
function overflow(index, open, keep, caps = PREVIEW_LIMITS) {
  let count = Object.keys(index).length;
  let bytes = Object.keys(index).reduce((sum, key) => sum + index[key].n, 0);
  const out = [];
  for (const key of evictionOrder(index, open, keep)) {
    if (count <= caps.count && bytes <= caps.bytes) break;
    out.push(key);
    count--;
    bytes -= index[key].n;
  }
  return out;
}

export function savePreview(url, data) {
  const key = keyOf(url);
  if (!key || !isPreview(data)) return Promise.resolve();
  const saved = serial(async () => {
    const getOpen = lazyOpenKeys();
    const index = cleanIndex((await localArea.get(KEY.PREVIEW_INDEX))[KEY.PREVIEW_INDEX]);
    index[key] = { t: data.t, n: data.img.length, s: Date.now() }; // a tab with this URL is open right now
    const open = overLimit(index) ? (await getOpen()) || new Set([key]) : new Set([key]);
    const evict = overflow(index, open, key);
    evict.forEach((evictedKey) => delete index[evictedKey]);
    if (evict.length) await localArea.remove(evict.map(previewKey));
    const write = () => localArea.set({ [previewKey(key)]: { img: data.img, t: data.t }, [KEY.PREVIEW_INDEX]: index });
    try {
      await write();
    } catch {
      // Quota exceeded: drop the first half of the eviction order, then try once more.
      const order = evictionOrder(index, (await getOpen()) || new Set(), key);
      const old = order.slice(0, Math.ceil(order.length / 2));
      old.forEach((evictedKey) => delete index[evictedKey]);
      await localArea.remove(old.map(previewKey));
      await write();
      evict.push(...old);
    }
    noteSaved(key, data.t);
    await saveSharp(key, isImage(data.sharp) ? { img: data.sharp, t: data.t } : null, index, getOpen);
  });
  saved.then(maybeCleanup).catch(() => {});
  return saved;
}

// The sharp copy of a capture (shown in the big preview). It lives exactly as long as its small copy
// (`idx`, the small previews' index, after any eviction) and has caps of its own: over them, those of
// closed tabs go first, then the oldest. A capture without a sharp copy drops the older sharp one.
// `getOpen` is the caller's openKeys(), so one save asks Chrome for the open tabs once.
async function saveSharp(key, sharp, index, getOpen) {
  const sharpIndex = cleanIndex((await localArea.get(KEY.SHARP_INDEX))[KEY.SHARP_INDEX]);
  const drop = Object.keys(sharpIndex).filter((entryKey) => !index[entryKey] || (entryKey === key && !sharp));
  drop.forEach((entryKey) => delete sharpIndex[entryKey]);
  if (sharp) sharpIndex[key] = { t: sharp.t, n: sharp.img.length, s: Date.now() };
  const open = overLimit(sharpIndex, SHARP_LIMITS) ? (await getOpen()) || new Set([key]) : new Set([key]);
  const over = overflow(sharpIndex, open, key, SHARP_LIMITS);
  over.forEach((entryKey) => delete sharpIndex[entryKey]);
  drop.push(...over);
  if (drop.length) await localArea.remove(drop.map(sharpKey));
  try {
    await localArea.set({ [KEY.SHARP_INDEX]: sharpIndex, ...(sharp ? { [sharpKey(key)]: sharp } : {}) });
  } catch { // no room: the cards' copy is what matters, so give up the sharp one
    delete sharpIndex[key];
    await localArea.set({ [KEY.SHARP_INDEX]: sharpIndex }).catch(() => {});
  }
}
// The big preview: the sharp copy of a page's latest capture, or null (then the small one is shown).
export async function getSharpPreview(url) {
  const key = keyOf(url);
  if (!key) return null;
  const stored = (await localArea.get(sharpKey(key)))[sharpKey(key)];
  return isPreview(stored) ? stored : null;
}

// Delete previews that no open tab uses and that are older than 7 days (counted
// from the last capture or the last time an open tab had that URL), then trim
// to the count and size caps. Previews of open tabs are never expired.
export function cleanupPreviews() {
  return serial(async () => {
    const open = await openKeys();
    if (!open) return; // can't tell which previews are in use: don't delete anything
    const index = cleanIndex((await localArea.get(KEY.PREVIEW_INDEX))[KEY.PREVIEW_INDEX]);
    const now = Date.now();
    for (const key of open) if (index[key]) index[key].s = now;
    const drop = Object.keys(index).filter((key) => !open.has(key) && seen(index[key]) <= now - LIMITS.PREVIEW_TIME_TO_LIVE_MILLISECONDS);
    drop.forEach((key) => delete index[key]);
    const extra = overflow(index, open, '');
    extra.forEach((key) => delete index[key]);
    drop.push(...extra);
    if (drop.length) await localArea.remove(drop.map(previewKey));
    await localArea.set({ [KEY.PREVIEW_INDEX]: index, [KEY.PREVIEW_CLEANUP]: now });
    await saveSharp('', null, index, async () => open); // the sharp copies follow
  });
}

// Called after every saved preview (i.e. on tab switches): run the cleanup at
// most every 6 hours, and never in the first minute after the browser starts,
// when Chrome may still be restoring tabs (their URLs must count as "open").
let cleaning = false;
async function maybeCleanup() {
  if (cleaning) return;
  const [boot, last] = await Promise.all([sessionArea.get(KEY.BOOT_AT), localArea.get(KEY.PREVIEW_CLEANUP)]);
  const now = Date.now();
  if (now - (boot[KEY.BOOT_AT] || 0) < LIMITS.CLEANUP_BOOT_DELAY_MILLISECONDS) return;
  if (now - (last[KEY.PREVIEW_CLEANUP] || 0) < LIMITS.CLEANUP_EVERY_MILLISECONDS) return;
  cleaning = true;
  try { await cleanupPreviews(); } finally { cleaning = false; }
}
export const markBoot = () => sessionArea.set({ [KEY.BOOT_AT]: Date.now() });
// storage.session is empty at the start of every browser session (and after an extension
// update/reload), so the first worker start that finds no marker is the start of the session.
// This backs up runtime.onStartup, which doesn't fire for every way an extension gets loaded.
export async function ensureBoot() {
  if (!(await sessionArea.get(KEY.BOOT_AT))[KEY.BOOT_AT]) await markBoot();
}

// ---------- tabs Chrome has discarded (storage.session) ----------
// tab.discarded is also true for tabs Chrome restores lazily after a restart, which
// aren't "sleeping" in any useful sense. A tab is only shown as Sleeping if we saw
// Chrome discard it during this browser session; storage.session survives the
// service worker being suspended and is wiped on browser restart, like tab ids.
export async function getSlept() {
  const stored = (await sessionArea.get(KEY.SLEPT))[KEY.SLEPT];
  return Array.isArray(stored) ? stored.filter(isId) : [];
}
export function markDiscarded(tabId, discarded) {
  if (!isId(tabId)) return Promise.resolve();
  return serial(async () => {
    const sleptTabs = await getSlept();
    const wasSlept = sleptTabs.includes(tabId);
    if (discarded === wasSlept) return;
    await sessionArea.set({ [KEY.SLEPT]: discarded ? [...sleptTabs, tabId].slice(-LIMITS.MAX_SLEPT) : sleptTabs.filter((id) => id !== tabId) });
  });
}
export function moveDiscarded(oldId, newId) {
  if (!isId(oldId) || !isId(newId)) return Promise.resolve();
  return serial(async () => {
    const sleptTabs = await getSlept();
    if (!sleptTabs.includes(oldId)) return;
    await sessionArea.set({ [KEY.SLEPT]: [...sleptTabs.filter((id) => id !== oldId && id !== newId), newId] });
  });
}

// ---------- closed-tab log (storage.local) ----------
// chrome.sessions only remembers the last 25 closed items, so we keep our own
// 7-day log. tabs.onRemoved doesn't say what the tab was, so we remember each
// open tab's url/title/icon in storage.session (memory only) as it changes,
// and move it into the log when the tab closes.
const isLoggableUrl = (url) => typeof url === 'string' && url.length <= LIMITS.MAX_URL_KEY && /^(https?|file|ftp|chrome):/.test(url);
const isClosedEntry = (entry) => !!entry && typeof entry === 'object' && isLoggableUrl(entry.url) && typeof entry.title === 'string'
  && typeof entry.favIconUrl === 'string' && isTime(entry.closedAt);

function cleanLog(raw) {
  const cutoff = Date.now() - LIMITS.CLOSED_LOG_TIME_TO_LIVE_MILLISECONDS;
  return Array.isArray(raw) ? raw.filter((entry) => isClosedEntry(entry) && entry.closedAt > cutoff).slice(0, LIMITS.MAX_CLOSED_LOG) : [];
}

export async function getClosedLog() {
  return cleanLog((await localArea.get(KEY.CLOSED_LOG))[KEY.CLOSED_LOG]);
}

const lastMeta = new Map(); // tabId -> last JSON written, to skip repeat writes (lost on worker restart: harmless)
// `group`: the tab group it is in ({ id, title, color }, utils/groups.js), so a tab reopened from the log goes back in it.
const metaOf = (tab, group = null) => {
  const url = (tab && (tab.url || tab.pendingUrl)) || '';
  if (!tab || !isId(tab.id) || tab.incognito || !isLoggableUrl(url) || !isWorthReopening(url)) return null;
  const icon = typeof tab.favIconUrl === 'string' && /^https?:/.test(tab.favIconUrl) && tab.favIconUrl.length <= 512 ? tab.favIconUrl : '';
  const cleanedGroup = tab.groupId >= 0 ? cleanGroup(group) : null;
  return { u: url, ti: String(tab.title || '').slice(0, 300), f: icon, ...(cleanedGroup ? { g: cleanedGroup } : {}) };
};

// Call whenever a tab's url, title, icon or group may have changed. A tab now on a page that isn't logged
// (New Tab, about:blank, our own pages...) forgets the page it showed before: closing it now closes nothing worth logging.
export function rememberTab(tab, group = null) {
  const meta = metaOf(tab, group);
  if (!meta) {
    if (!tab || !isId(tab.id) || lastMeta.get(tab.id) === '') return Promise.resolve();
    lastMeta.set(tab.id, ''); // '': known to have nothing stored
    return serial(() => sessionArea.remove(tabMetaKey(tab.id)));
  }
  const json = JSON.stringify(meta);
  if (lastMeta.get(tab.id) === json) return Promise.resolve();
  lastMeta.set(tab.id, json);
  return serial(() => sessionArea.set({ [tabMetaKey(tab.id)]: meta }));
}

// `groups`: id -> group, for the tabs that are in one.
export function rememberTabs(tabs, groups = new Map()) {
  const writes = {};
  for (const tab of tabs) {
    const meta = metaOf(tab, groups.get(tab.groupId));
    if (meta) { writes[tabMetaKey(tab.id)] = meta; lastMeta.set(tab.id, JSON.stringify(meta)); }
  }
  return serial(() => sessionArea.set(writes));
}

export function forgetTabMeta(tabId) {
  lastMeta.delete(tabId);
  return serial(() => sessionArea.remove(tabMetaKey(tabId)));
}

// A tab was closed: add it to the log (newest first, one entry per page). Closing a window or "close
// others" closes dozens of tabs at once, so closes are gathered for CLOSE_BATCH_MILLISECONDS and written in one go
// (one read and one write of the log, each entry's URL normalized once). Resolves once written.
const CLOSE_BATCH_MILLISECONDS = 100;
let closing = []; // [{ tabId, at }] waiting to be logged
let closeBatch = null; // { timer, done } while some are
export function logClosedTab(tabId) {
  lastMeta.delete(tabId);
  closing.push({ tabId, at: Date.now() });
  if (!closeBatch) {
    let done;
    const written = new Promise((resolve) => { done = resolve; });
    closeBatch = { timer: setTimeout(flushClosedTabs, CLOSE_BATCH_MILLISECONDS), done, written };
  }
  return closeBatch.written;
}

// Write the waiting closes now (the batch timer, or the worker about to be suspended).
export function flushClosedTabs() {
  if (!closeBatch) return Promise.resolve();
  const { timer, done } = closeBatch;
  clearTimeout(timer);
  const batch = closing;
  closing = [];
  closeBatch = null;
  const run = serial(async () => {
    const keys = batch.map((close) => tabMetaKey(close.tabId));
    const metas = await sessionArea.get(keys);
    const known = keys.filter((key) => metas[key]); // the rest: never seen (opened and closed instantly), or a blank/own page
    if (!known.length) return;
    await sessionArea.remove(known);
    const add = batch.map((close) => ({ m: metas[tabMetaKey(close.tabId)], at: close.at })).filter(({ m: meta }) => meta && typeof meta === 'object' && isLoggableUrl(meta.u));
    if (!add.length) return;
    let log = cleanLog((await localArea.get(KEY.CLOSED_LOG))[KEY.CLOSED_LOG]).map((entry) => ({ e: entry, k: normalizeUrl(entry.url) }));
    for (const { m: meta, at } of add) { // in closing order, as if each were written on its own
      const key = normalizeUrl(meta.u);
      log = log.filter((x) => x.k !== key);
      const group = cleanGroup(meta.g);
      log.unshift({ e: { url: meta.u, title: typeof meta.ti === 'string' ? meta.ti : '', favIconUrl: typeof meta.f === 'string' ? meta.f : '', closedAt: at, ...(group ? { group } : {}) }, k: key });
      log = log.slice(0, LIMITS.MAX_CLOSED_LOG);
    }
    await localArea.set({ [KEY.CLOSED_LOG]: log.map((x) => x.e) });
  });
  done(run);
  return run;
}

// Run once at browser start and after install/update: drop entries older than 7 days, cap the size.
export function cleanupClosedLog() {
  return serial(async () => {
    const raw = (await localArea.get(KEY.CLOSED_LOG))[KEY.CLOSED_LOG];
    const log = cleanLog(raw);
    if (!Array.isArray(raw) || log.length !== raw.length) await localArea.set({ [KEY.CLOSED_LOG]: log });
  });
}

// ---------- review prompt counters (storage.local, this device only) ----------
const count = (value) => (Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
function cleanReview(raw) {
  const empty = emptyReview();
  if (!raw || typeof raw !== 'object') return empty;
  return {
    since: isTime(raw.since) ? raw.since : empty.since, opens: count(raw.opens), soft: count(raw.soft), lastSoft: count(raw.lastSoft),
    asks: count(raw.asks), lastAsk: count(raw.lastAsk), done: raw.done === true,
    day: typeof raw.day === 'string' && raw.day.length <= 12 ? raw.day : '',
  };
}
export async function getReview() {
  return cleanReview((await localArea.get(KEY.REVIEW))[KEY.REVIEW]);
}
// `change` gets the current counters and returns the new ones.
export function updateReview(change) {
  return withLock('review', async () => {
    const next = cleanReview(change(await getReview()));
    await localArea.set({ [KEY.REVIEW]: next });
    return next;
  });
}

// ---------- first-run flags (storage.local) ----------
// `seen`: the version whose notes "What’s new" showed last ('' if none is known): the switcher shows the newer ones'
// once (switcher.js firstRun). The background sets it at install (nothing is new then) and at an update (the version
// updated from, unless one is known).
const cleanOnboard = (stored) => ({
  at: stored && isTime(stored.at) ? stored.at : 0, flyout: !!(stored && stored.flyout), tour: !!(stored && stored.tour),
  seen: stored && isVersion(stored.seen) ? stored.seen : '',
});
export async function getOnboard() {
  return cleanOnboard((await localArea.get(KEY.ONBOARD))[KEY.ONBOARD]);
}
/** Change some of the flags: `patch` holds them, or is a function of the flags as they are that returns them. */
export function updateOnboard(patch) {
  return withLock('onboard', async () => {
    const current = await getOnboard();
    const next = cleanOnboard({ ...current, ...(typeof patch === 'function' ? patch(current) : patch) });
    await localArea.set({ [KEY.ONBOARD]: next });
    return next;
  });
}

// ---------- snoozed tabs (storage.local) ----------
// Closed for now and reopened at `at` by the background (one chrome.alarms alarm, set to the soonest).
const isSnooze = (value) => !!value && typeof value === 'object' && typeof value.id === 'string' && typeof value.url === 'string' && value.url.length <= LIMITS.MAX_URL_KEY && isTime(value.at);
export async function getSnoozed() {
  const stored = (await localArea.get(KEY.SNOOZED))[KEY.SNOOZED];
  return Array.isArray(stored) ? stored.filter(isSnooze).map((x) => ({ id: x.id, url: x.url, title: String(x.title || '').slice(0, 300), at: x.at, windowId: isId(x.windowId) ? x.windowId : null, pinned: x.pinned === true, t: isTime(x.t) ? x.t : x.at, group: cleanGroup(x.group) })) : [];
}
async function scheduleSnoozeAlarm(list) {
  if (!chrome.alarms) return;
  if (!list.length) { await chrome.alarms.clear(SNOOZE_ALARM).catch(() => {}); return; }
  await chrome.alarms.create(SNOOZE_ALARM, { when: Math.max(Date.now() + 1000, Math.min(...list.map((x) => x.at))) }).catch(() => {});
}
// Each returns the list as it is afterwards.
export function addSnoozed(items) {
  return withLock('snoozed', async () => {
    const list = [...(await getSnoozed()), ...items.filter(isSnooze)].slice(-LIMITS.MAX_SNOOZED);
    await localArea.set({ [KEY.SNOOZED]: list });
    await scheduleSnoozeAlarm(list);
    return list;
  });
}
export function removeSnoozed(ids) {
  return withLock('snoozed', async () => {
    const list = (await getSnoozed()).filter((x) => !ids.includes(x.id));
    await localArea.set({ [KEY.SNOOZED]: list });
    await scheduleSnoozeAlarm(list);
    return list;
  });
}
// A restore (utils/backup.js): snoozed tabs added unless one of the same page is snoozed already; none that is there
// goes, so what doesn't fit under the cap is left out. Resolves to { added, updated, skipped }.
export function mergeSnoozed(items) {
  return withLock('snoozed', async () => {
    const list = await getSnoozed();
    const have = new Set(list.map((x) => keyOf(x.url) || x.url));
    const out = { added: 0, updated: 0, skipped: 0 };
    for (const x of items) {
      const key = keyOf(x.url) || x.url;
      if (!isSnooze(x) || have.has(key) || list.length >= LIMITS.MAX_SNOOZED) { out.skipped++; continue; }
      list.push(x);
      have.add(key);
      out.added++;
    }
    if (out.added) { await localArea.set({ [KEY.SNOOZED]: list }); await scheduleSnoozeAlarm(list); }
    return out;
  });
}
// The background, when the alarm goes off (or at start-up, for any that came due while Chrome was closed).
// `max`: take at most this many (the background takes one at a time, so a worker stopped halfway loses none
// it hadn't opened yet); `skip`: ids not to take (ones that already failed to open in this run).
export function takeDueSnoozed(now = Date.now(), { max: maximum = Infinity, skip = [] } = {}) {
  return withLock('snoozed', async () => {
    const list = await getSnoozed();
    const due = list.filter((x) => x.at <= now && !skip.includes(x.id)).slice(0, maximum);
    const rest = list.filter((x) => !due.includes(x));
    if (due.length) await localArea.set({ [KEY.SNOOZED]: rest });
    await scheduleSnoozeAlarm(rest);
    return due;
  });
}
// A due tab that could not be reopened goes back into the list, as it was (same id), for the next alarm to
// try again. One that is there already (put back twice, or snoozed again meanwhile) is not doubled.
export function putBackSnoozed(item) {
  return withLock('snoozed', async () => {
    const list = await getSnoozed();
    if (!isSnooze(item) || list.some((x) => x.id === item.id)) return list;
    list.push(item);
    await localArea.set({ [KEY.SNOOZED]: list });
    await scheduleSnoozeAlarm(list);
    return list;
  });
}

// ---------- woken snoozed tabs (storage.session) ----------
// Snoozed tabs reopen in the background, unannounced: the switcher tags them "Back from snooze" until
// they have been looked at (forgetWoken on activation) or for a day at most.
// ---------- tabs that changed in the background (storage.session) ----------
// A tab whose title or icon changed while nobody looked at it (a build finished, a comment came in, a count in its
// title went up): { [tabId]: when }, until it is looked at or closes.
export async function getChanged() {
  const stored = (await sessionArea.get(KEY.CHANGED))[KEY.CHANGED];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) for (const [key, at] of Object.entries(stored)) if (/^\d{1,10}$/.test(key) && isTime(at)) out[key] = at;
  return out;
}
export function markChanged(tabId, at = Date.now()) {
  if (!isId(tabId)) return Promise.resolve();
  return serial(async () => {
    const all = { ...(await getChanged()), [tabId]: at };
    const kept = Object.entries(all).sort((first, second) => second[1] - first[1]).slice(0, LIMITS.MAX_CHANGED);
    await sessionArea.set({ [KEY.CHANGED]: Object.fromEntries(kept) });
  });
}
export function forgetChanged(tabId) {
  return serial(async () => {
    const all = await getChanged();
    if (!(tabId in all)) return;
    delete all[tabId];
    await sessionArea.set({ [KEY.CHANGED]: all });
  });
}

// ---------- tabs not visited yet (storage.session) ----------
// A tab opened in the background (a link opened in a new tab, for one) that nobody has looked at since: { [tabId]: when it
// opened }, until it is looked at or closes. Only the background writes it.
export async function getUnseen() {
  const stored = (await sessionArea.get(KEY.UNSEEN))[KEY.UNSEEN];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) for (const [key, at] of Object.entries(stored)) if (/^\d{1,10}$/.test(key) && isTime(at)) out[key] = at;
  return out;
}
export function markUnseen(tabId, at = Date.now()) {
  if (!isId(tabId)) return Promise.resolve();
  return serial(async () => {
    const all = { ...(await getUnseen()), [tabId]: at };
    const kept = Object.entries(all).sort((first, second) => second[1] - first[1]).slice(0, LIMITS.MAX_UNSEEN);
    await sessionArea.set({ [KEY.UNSEEN]: Object.fromEntries(kept) });
  });
}
// Looked at or closed. Writes only when the tab was there (this runs on every tab switch).
export function forgetUnseen(tabId) {
  return serial(async () => {
    const all = await getUnseen();
    if (!(tabId in all)) return;
    delete all[tabId];
    await sessionArea.set({ [KEY.UNSEEN]: all });
  });
}
// Chrome swapped the tab for another one (tabs.onReplaced): the same tab, still not looked at.
export function moveUnseen(oldId, newId) {
  if (!isId(newId)) return Promise.resolve();
  return serial(async () => {
    const all = await getUnseen();
    if (!(oldId in all)) return;
    all[newId] = all[oldId];
    delete all[oldId];
    await sessionArea.set({ [KEY.UNSEEN]: all });
  });
}

export async function getWoken(now = Date.now()) {
  const stored = (await sessionArea.get(KEY.WOKEN))[KEY.WOKEN];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [key, at] of Object.entries(stored)) if (/^\d{1,10}$/.test(key) && isTime(at) && now - at < LIMITS.WOKEN_TIME_TO_LIVE_MILLISECONDS) out[key] = at;
  }
  return out;
}
export function markWoken(tabId, at = Date.now()) {
  if (!isId(tabId)) return Promise.resolve();
  return serial(async () => { await sessionArea.set({ [KEY.WOKEN]: { ...(await getWoken()), [tabId]: at } }); });
}
// Seen or closed. Writes only when the tab was there (this runs on every tab switch).
export function forgetWoken(tabId) {
  return serial(async () => {
    const all = await getWoken();
    if (!(tabId in all)) return;
    delete all[tabId];
    await sessionArea.set({ [KEY.WOKEN]: all });
  });
}

// ---------- notes on tabs (storage.local) ----------
// Keyed by normalized URL, like stars, so a note survives a restart (tab ids don't).
export async function getNotes() {
  const stored = (await localArea.get(KEY.NOTES))[KEY.NOTES];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [key, entry] of Object.entries(stored)) {
      if (key && entry && typeof entry.n === 'string' && entry.n && isTime(entry.t)) out[key] = { u: String(entry.u || '').slice(0, LIMITS.MAX_URL_KEY), n: entry.n.slice(0, LIMITS.NOTE_MAX), t: entry.t };
    }
  }
  return out;
}
// Set the note on a page; empty text removes it. Returns every note.
export function setNote(url, text) {
  const key = keyOf(url);
  const note = String(text || '').trim().slice(0, LIMITS.NOTE_MAX);
  return withLock('notes', async () => {
    const notes = await getNotes();
    if (!key || (notes[key] ? notes[key].n === note : !note)) return notes; // nothing changed
    if (note) notes[key] = { u: url, n: note, t: Date.now() }; else delete notes[key];
    Object.keys(notes).sort((firstKey, secondKey) => notes[secondKey].t - notes[firstKey].t).slice(LIMITS.MAX_NOTES).forEach((x) => delete notes[x]);
    await localArea.set({ [KEY.NOTES]: notes });
    return notes;
  });
}

// A restore: these notes ([{ url, note, t }]) on their pages, over the ones there; a page without a note gets one while
// there is room (no note that is there goes). Empty ones are left out, and a second one for the same page (only the
// first counts). A note keeps its time `t` (when it was written), if it has one. Resolves to { added, updated, skipped }.
export function mergeNotes(items) {
  return withLock('notes', async () => {
    const notes = await getNotes();
    const out = { added: 0, updated: 0, skipped: 0 };
    const seen = new Set();
    let count = Object.keys(notes).length;
    for (const x of items) {
      const key = keyOf(x.url);
      const note = String(x.note || '').trim().slice(0, LIMITS.NOTE_MAX);
      if (!key || !note || seen.has(key)) { out.skipped++; continue; }
      seen.add(key);
      const time = isTime(x.t) && x.t <= Date.now() ? x.t : Date.now();
      if (notes[key]) { if (notes[key].n === note) out.skipped++; else { notes[key] = { u: x.url, n: note, t: time }; out.updated++; } continue; }
      if (count >= LIMITS.MAX_NOTES) { out.skipped++; continue; }
      notes[key] = { u: x.url, n: note, t: time };
      count++;
      out.added++;
    }
    if (out.added || out.updated) await localArea.set({ [KEY.NOTES]: notes });
    return out;
  });
}

// ---------- names given to tabs (storage.local) ----------
// A tab renamed in the switcher (its menu's Rename…, F2) is shown with that name there instead of its page's title. Kept by
// normalized URL, like notes, so the name stays with the page (after a restart too), whichever tab shows it.
const cleanTitle = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.TITLE_MAX).trim(); // one line
export async function getTitles() {
  const stored = (await localArea.get(KEY.TITLES))[KEY.TITLES];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [key, entry] of Object.entries(stored)) {
      const name = entry && typeof entry.n === 'string' ? cleanTitle(entry.n) : '';
      if (key && key.length <= LIMITS.MAX_URL_KEY && name && isTime(entry.t)) out[key] = { u: String(entry.u || '').slice(0, LIMITS.MAX_URL_KEY), n: name, t: entry.t };
    }
  }
  return out;
}
// Name the page; an empty name gives it back its own title. The oldest names go past MAX_TITLES. Returns every name.
export function setTitle(url, name) {
  const key = keyOf(url);
  const title = cleanTitle(name);
  return withLock('titles', async () => {
    const titles = await getTitles();
    if (!key || (titles[key] ? titles[key].n === title : !title)) return titles; // nothing changed
    if (title) titles[key] = { u: url, n: title, t: Date.now() }; else delete titles[key];
    Object.keys(titles).sort((firstKey, secondKey) => titles[secondKey].t - titles[firstKey].t).slice(LIMITS.MAX_TITLES).forEach((x) => delete titles[x]);
    await localArea.set({ [KEY.TITLES]: titles });
    return titles;
  });
}
// A restore: these names ([{ url, title, t }]) on their pages, where a page has none yet (one that has a name keeps it) and
// while there is room (none that is there goes). Resolves to { added, updated, skipped }.
export function mergeTitles(items) {
  return withLock('titles', async () => {
    const titles = await getTitles();
    const out = { added: 0, updated: 0, skipped: 0 };
    let count = Object.keys(titles).length;
    for (const x of items) {
      const key = keyOf(x.url);
      const title = cleanTitle(x.title);
      if (!key || !title || titles[key] || count >= LIMITS.MAX_TITLES) { out.skipped++; continue; }
      titles[key] = { u: x.url, n: title, t: isTime(x.t) && x.t <= Date.now() ? x.t : Date.now() };
      count++;
      out.added++;
    }
    if (out.added) await localArea.set({ [KEY.TITLES]: titles });
    return out;
  });
}

// ---------- notes on bookmarks (storage.local) ----------
// Keyed by the bookmark's id, not by an address: a bookmark's note stays with that bookmark (when its address is
// edited too), and has nothing to do with the note on a tab, which is about the page the tab shows.
export async function getBookmarkNotes() {
  const stored = (await localArea.get(KEY.BOOKMARK_NOTES))[KEY.BOOKMARK_NOTES];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [id, entry] of Object.entries(stored)) {
      if (/^\w{1,40}$/.test(id) && entry && typeof entry.n === 'string' && entry.n && isTime(entry.t)) out[id] = { u: String(entry.u || '').slice(0, LIMITS.MAX_URL_KEY), n: entry.n.slice(0, LIMITS.NOTE_MAX), t: entry.t };
    }
  }
  return out;
}
// Set several bookmarks' notes at once: { [id]: { n, u } } (an empty text, or null, removes that one). Returns every note.
// Kept on this computer only, as every other note.
export function putBookmarkNotes(changes) {
  return withLock('bmNotes', async () => {
    const notes = await getBookmarkNotes();
    for (const [id, change] of Object.entries(changes || {})) {
      const note = String((change && change.n) || '').trim().slice(0, LIMITS.NOTE_MAX);
      const url = String((change && change.u) || (notes[id] && notes[id].u) || '').slice(0, LIMITS.MAX_URL_KEY);
      if (note) notes[id] = { u: url, n: note, t: Date.now() }; else delete notes[id];
    }
    Object.keys(notes).sort((firstKey, secondKey) => notes[secondKey].t - notes[firstKey].t).slice(LIMITS.MAX_NOTES).forEach((x) => delete notes[x]);
    await localArea.set({ [KEY.BOOKMARK_NOTES]: notes });
    return notes;
  });
}
export const setBookmarkNote = (id, text, url = '') => putBookmarkNotes({ [id]: { n: text, u: url } });
// A restore: these notes ({ [id]: { n, u, t } }) on their bookmarks, over the ones there; none that is there goes (no
// trimming: what doesn't fit is left out). A note keeps its time `t`, if it has one. Resolves to { added, updated, skipped }.
export function mergeBookmarkNotes(changes) {
  return withLock('bmNotes', async () => {
    const notes = await getBookmarkNotes();
    const out = { added: 0, updated: 0, skipped: 0 };
    let count = Object.keys(notes).length;
    for (const [id, change] of Object.entries(changes || {})) {
      const note = String((change && change.n) || '').trim().slice(0, LIMITS.NOTE_MAX);
      if (!/^\w{1,40}$/.test(id) || !note) { out.skipped++; continue; }
      const url = String((change && change.u) || '').slice(0, LIMITS.MAX_URL_KEY);
      const time = change && isTime(change.t) && change.t <= Date.now() ? change.t : Date.now();
      if (notes[id]) { if (notes[id].n === note) out.skipped++; else { notes[id] = { u: url, n: note, t: time }; out.updated++; } continue; }
      if (count >= LIMITS.MAX_NOTES) { out.skipped++; continue; }
      notes[id] = { u: url, n: note, t: time };
      count++;
      out.added++;
    }
    if (out.added || out.updated) await localArea.set({ [KEY.BOOKMARK_NOTES]: notes });
    return out;
  });
}

// ---------- stars (storage.local) ----------
// Pages the user starred, keyed by normalized URL (tab ids don't survive a restart).
// Not bookmarks: they live only in Windowful tabs, on this computer.
const isStar = (value) => !!value && typeof value === 'object' && typeof value.u === 'string' && value.u.length <= LIMITS.MAX_URL_KEY && isTime(value.t);
// ---------- site icons (Firefox: storage.local) ----------
// Firefox gives extensions no favicon service (Chrome's /_favicon/), and the switcher's pages show only their own and
// data: pictures: the background keeps each site's icon as a small data: URL (utils/favicons.js), by host.
const isFaviconEntry = (entry) => !!entry && typeof entry === 'object' && typeof entry.d === 'string' && entry.d.startsWith('data:image/') && entry.d.length <= LIMITS.FAVICON_MAX_LENGTH && isTime(entry.t);
/** { [host]: data: URL } */
export async function getFavicons() {
  const stored = (await localArea.get(KEY.FAVICONS))[KEY.FAVICONS];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) for (const [host, entry] of Object.entries(stored)) if (host && isFaviconEntry(entry)) out[host] = entry.d;
  return out;
}
/** When the icon of `host` was kept, from which address: { s, t }, or null. */
export async function faviconSource(host) {
  const entry = ((await localArea.get(KEY.FAVICONS))[KEY.FAVICONS] || {})[host];
  return isFaviconEntry(entry) ? { s: entry.s, t: entry.t } : null;
}
/** Keep `dataUrl` as the icon of `host` (taken from `source`); the oldest go past LIMITS.MAX_FAVICONS. */
export function putFavicon(host, dataUrl, source) {
  if (!host || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/') || dataUrl.length > LIMITS.FAVICON_MAX_LENGTH) return Promise.resolve();
  return withLock('favicons', async () => {
    const stored = (await localArea.get(KEY.FAVICONS))[KEY.FAVICONS];
    const all = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    all[host] = { d: dataUrl, s: String(source || '').slice(0, 512), t: Date.now() };
    const kept = Object.entries(all).filter(([, entry]) => isFaviconEntry(entry)).sort((first, second) => second[1].t - first[1].t).slice(0, LIMITS.MAX_FAVICONS);
    await localArea.set({ [KEY.FAVICONS]: Object.fromEntries(kept) });
  });
}

export async function getStars() {
  const stored = (await localArea.get(KEY.STARS))[KEY.STARS];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [key, entry] of Object.entries(stored)) if (key && isStar(entry)) out[key] = { u: entry.u, ti: String(entry.ti || '').slice(0, 300), t: entry.t };
  }
  return out;
}
// A restore: these pages ([{ url, title, t }]) starred unless they are already; no star that is there goes (what doesn't
// fit under the cap is left out). Resolves to { added, updated, skipped }.
export function mergeStars(items) {
  return withLock('stars', async () => {
    const stars = await getStars();
    const out = { added: 0, updated: 0, skipped: 0 };
    let count = Object.keys(stars).length;
    for (const x of items) {
      const key = keyOf(x.url);
      if (!key || stars[key] || count >= LIMITS.MAX_STARS || x.url.length > LIMITS.MAX_URL_KEY) { out.skipped++; continue; }
      stars[key] = { u: x.url, ti: String(x.title || '').slice(0, 300), t: isTime(x.t) ? x.t : Date.now() };
      count++;
      out.added++;
    }
    if (out.added) await localArea.set({ [KEY.STARS]: stars });
    return out;
  });
}
// Star or unstar a page. Returns the new state (true = starred).
export function toggleStar(url, title) { return changeStar(url, title, (starred) => !starred); }
// Star a page (`on`) or take its star off, whatever it is now (a page starred already keeps its star as it is). Returns
// the new state.
export function setStar(url, title, on) { return changeStar(url, title, () => !!on); }
// `wanted(starred)`: whether the page is to be starred, from whether it is.
function changeStar(url, title, wanted) {
  const key = keyOf(url);
  if (!key) return Promise.resolve(false);
  return withLock('stars', async () => {
    const stars = await getStars();
    const on = wanted(!!stars[key]);
    if (on === !!stars[key]) return on;
    if (!on) delete stars[key]; else {
      stars[key] = { u: url, ti: String(title || '').slice(0, 300), t: Date.now() };
      const keys = Object.keys(stars).sort((firstKey, secondKey) => stars[secondKey].t - stars[firstKey].t);
      keys.slice(LIMITS.MAX_STARS).forEach((x) => delete stars[x]); // over the cap: the oldest stars go
    }
    await localArea.set({ [KEY.STARS]: stars });
    return on;
  });
}

// ---------- switcher layout (storage.local) ----------
export const SORTS = Object.freeze(['recent', 'order', 'name', 'site']);
export const SETTINGS_TABS = Object.freeze(['look', 'cards', 'search', 'palette', 'behave', 'workspaces', 'usage', 'downloads', 'preview', 'storage', 'keys', 'version']); // Settings' categories
// Names the view's fields had before 6.16.6; read once more so the history's look and range and the open folders
// survive the update (the next updateView() writes the new names only).
const OLD_VIEW_NAMES = { histLayout: 'historyLayout', histRange: 'historyRange', bmvOpen: 'bookmarksViewOpen', bmvSel: 'bookmarksViewSelected' };
export async function getView() {
  const saved = (await localArea.get(KEY.VIEW))[KEY.VIEW] || {};
  const stored = { ...saved };
  for (const [oldName, name] of Object.entries(OLD_VIEW_NAMES)) if (!(name in stored) && oldName in stored) stored[name] = stored[oldName];
  return {
    sort: SORTS.includes(stored.sort) ? stored.sort : 'recent',
    collapsed: Array.isArray(stored.collapsed) ? stored.collapsed.filter((x) => typeof x === 'string' && x.length <= 300).slice(0, LIMITS.MAX_COLLAPSED) : [],
    settingsTab: SETTINGS_TABS.includes(stored.settingsTab) ? stored.settingsTab : 'look', // the category Settings last showed
    markFolder: typeof stored.markFolder === 'string' && /^\w{1,40}$/.test(stored.markFolder) ? stored.markFolder : '', // the bookmarks folder "Bookmark…" last saved into
    // the History and Bookmarks views: the history's look and time range, the open folders, the selected row (their
    // search boxes start empty each time)
    historyLayout: stored.historyLayout === 'grid' ? 'grid' : 'list',
    historyRange: ['all', 'today', 'week', 'month'].includes(stored.historyRange) ? stored.historyRange : 'all',
    bookmarksViewOpen: Array.isArray(stored.bookmarksViewOpen) ? stored.bookmarksViewOpen.filter((x) => typeof x === 'string' && /^\w{1,40}$/.test(x)).slice(-500) : [],
    bookmarksViewSelected: typeof stored.bookmarksViewSelected === 'string' && /^\w{1,40}$/.test(stored.bookmarksViewSelected) ? stored.bookmarksViewSelected : '',
  };
}
export function updateView(patch) {
  return withLock('view', async () => {
    const next = { ...(await getView()), ...patch };
    next.collapsed = next.collapsed.slice(-LIMITS.MAX_COLLAPSED);
    await localArea.set({ [KEY.VIEW]: next });
    return next;
  });
}

// ---------- the tab group the switcher is inside of (storage.session) ----------
// Set when a group's tile is opened, cleared when the group is left: until then every open shows that group.
// Chrome's group ids last one browser session, so this does too.
export async function getGroup() {
  const stored = (await sessionArea.get(KEY.GROUP))[KEY.GROUP];
  return stored && isId(stored.id) ? stored.id : null;
}
export const setGroup = (id) => (isId(id) ? sessionArea.set({ [KEY.GROUP]: { id, t: Date.now() } }) : sessionArea.remove(KEY.GROUP));

// ---------- "Recently closed" entries removed from the list (storage.local) ----------
// Chrome's own list of closed tabs can't be edited, so an entry removed from it is remembered here instead:
// { [key]: t } hides what was closed at or before `t` under that key (closedKey). Kept a month at most.
export const closedKey = (item) => (item.kind === 'window' ? 'w:' : '') + (keyOf(item.url) || item.url);
export async function getClosedHidden(now = Date.now()) {
  const stored = (await localArea.get(KEY.CLOSED_HIDDEN))[KEY.CLOSED_HIDDEN];
  const out = {};
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [key, time] of Object.entries(stored)) if (key && key.length <= LIMITS.MAX_URL_KEY + 2 && isTime(time) && now - time < LIMITS.CLOSED_HIDDEN_TIME_TO_LIVE_MILLISECONDS) out[key] = time;
  }
  return out;
}
// `keys`: { [key]: t }, hide what was closed under each key at or before its t; with `show`, show those keys again.
export function hideClosed(keys, show = false) {
  return withLock('closedHidden', async () => {
    const all = await getClosedHidden();
    for (const [key, time] of Object.entries(keys)) { if (show) delete all[key]; else all[key] = Math.max(all[key] || 0, time); }
    const kept = Object.entries(all).sort((firstEntry, secondEntry) => secondEntry[1] - firstEntry[1]).slice(0, LIMITS.MAX_CLOSED_HIDDEN);
    await localArea.set({ [KEY.CLOSED_HIDDEN]: Object.fromEntries(kept) });
    return Object.fromEntries(kept);
  });
}

// ---------- settings (storage.local) ----------
export const THEMES = Object.freeze(['system', 'dark', 'light', 'midnight', 'ocean', 'forest', 'paper', 'contrast']); // Settings -> Theme (paper is a light one)
export const SEARCH_LIMITS = Object.freeze([8, 14, 24]); // Settings -> Search: how many results the list shows
export const AUTO_SLEEP_MINUTES = Object.freeze([0, 60, 240, 1440, 4320, 10080]); // Settings -> Put tabs to sleep: never, 1 h, 4 h, 1, 3, 7 days
export const AUTO_ARCHIVE_DAYS = Object.freeze([0, 7, 14, 30]); // Settings -> Archive tabs: never, after 7, 14, 30 days
// Settings -> Workspaces (utils/workspace-tabs.js), the first of each the default: where the tabs of a workspace opened again
// go, what a tab opened from one of its tabs does, and what happens to the tabs of the one switched away from.
export const WORKSPACE_WINDOW_CHOICES = Object.freeze(['current', 'new']);
export const WORKSPACE_JOIN_CHOICES = Object.freeze(['join', 'keep', 'off']);
export const WORKSPACE_LEAVE_CHOICES = Object.freeze(['keep', 'sleep', 'close']);
// Settings -> Cards, the first of each the default: how big the cards are, which buttons they have (and when they show),
// their picture (a screenshot, the site's icon, none: the title row alone) and its height, the room around them, their text,
// and when the site's name is beside the title (auto: on wide cards without tags).
export const CARD_SIZE_CHOICES = Object.freeze(['default', 'small', 'large', 'list']);
export const CARD_BUTTON_CHOICES = Object.freeze(['hover', 'always', 'close', 'none']);
export const CARD_PICTURE_CHOICES = Object.freeze(['shot', 'icon', 'none']);
export const PICTURE_HEIGHT_CHOICES = Object.freeze(['tall', 'short']);
export const CARD_SPACING_CHOICES = Object.freeze(['comfortable', 'compact']);
export const TEXT_SIZE_CHOICES = Object.freeze(['normal', 'small', 'large']);
export const SHOW_HOST_CHOICES = Object.freeze(['auto', 'always', 'never']);
// Settings -> Command palette, the first of each the default: its colours (match: Windowful tabs' theme), where it sits, how
// wide it is, how tall its rows are, and where it searches when it opens.
export const PALETTE_THEME_CHOICES = Object.freeze(['match', 'glass', 'nord', 'solarized', 'dracula', 'terminal']);
export const PALETTE_POSITION_CHOICES = Object.freeze(['top', 'center', 'bottom']);
export const PALETTE_WIDTH_CHOICES = Object.freeze(['normal', 'compact', 'wide']);
export const PALETTE_DENSITY_CHOICES = Object.freeze(['comfortable', 'compact']);
export const PALETTE_SCOPE_CHOICES = Object.freeze(['all', 'actions', 'tabs', 'bookmarks', 'history', 'calculator']);
// Settings -> Link preview: its choices (utils/link-preview.js), the first of each the default (the hover delay's is 500 ms).
const linkRules = globalThis.__tabazingLinkRules;
export const { TRIGGERS: LINK_PREVIEW_TRIGGERS, HOVER_DELAYS: LINK_PREVIEW_HOVER_DELAYS, SIZES: LINK_PREVIEW_SIZES, POSITIONS: LINK_PREVIEW_POSITIONS, THEMES: LINK_PREVIEW_THEMES, NEW_TAB_PLACES: LINK_PREVIEW_NEW_TAB_PLACES } = linkRules;
// A shortcut given to a palette action, as aria-keyshortcuts writes it: Control and / or Alt (Shift may come too), then a
// letter, a digit or F1-F12 ('Control+Shift+D', 'Alt+F2'). Control is ⌘ on a Mac.
export const isPaletteCombo = (value) => typeof value === 'string' && /^(?=(Control|Alt)\+)(Control\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|F[1-9]|F1[0-2])$/.test(value);
// Settings -> Time on sites (utils/usage.js): after how many minutes without input the time stops counting, how many days
// are kept, the day weeks start on (auto: the language's region's), and how many times a day "5 more minutes" is offered.
export const USAGE_IDLE_CHOICES = Object.freeze([1, 2, 5, 10, 15]);
export const USAGE_DAYS_CHOICES = Object.freeze([30, 90, 180, 365]);
export const WEEK_START_CHOICES = Object.freeze(['auto', 'monday', 'sunday', 'saturday']);
export const LIMIT_MORE_CHOICES = Object.freeze([0, 1, 2]);
export const USAGE_SITES_MAX = 200; // the sites a list (focus blocks, hidden, limits) holds at most
// Settings -> Behaviour -> Selected text (highlighter.js): the assistant "Ask" opens, the languages its Translate offers
// (those Chrome translates on the device; Google Translate for the rest), and the currencies amounts are converted to.
export const ASK_ASSISTANT_CHOICES = Object.freeze(['claude', 'chatgpt', 'perplexity', 'google']);
export const TRANSLATE_LANGUAGES = Object.freeze(['ar', 'bg', 'bn', 'cs', 'da', 'de', 'el', 'en', 'es', 'fi', 'fr', 'he', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'kn', 'ko',
  'lt', 'mr', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'ta', 'te', 'th', 'tr', 'uk', 'vi', 'zh', 'zh-Hant']);
export const CONVERT_CURRENCIES = Object.freeze(['USD', 'EUR', 'GBP', 'JPY', 'CNY', 'INR', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON',
  'TRY', 'ILS', 'AED', 'SAR', 'RUB', 'UAH', 'BRL', 'MXN', 'ZAR', 'KRW', 'SGD', 'HKD', 'THB']);
const wholeIn = (value, low, high, fallback) => (Number.isInteger(value) && value >= low && value <= high ? value : fallback);
const siteList = (value) => (Array.isArray(value) ? [...new Set(value.map(cleanSite).filter(Boolean))].slice(0, USAGE_SITES_MAX) : []);
// { [site]: { minutes, days: weekdays (0 Sunday … 6 Saturday; none: every day) } }
function usageLimits(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [rule, limit] of Object.entries(value).slice(0, USAGE_SITES_MAX)) {
    const site = cleanSite(rule);
    if (!site || !limit || !Number.isInteger(limit.minutes) || limit.minutes < 1 || limit.minutes > 1440) continue;
    const days = Array.isArray(limit.days) ? [...new Set(limit.days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort() : [];
    out[site] = { minutes: limit.minutes, days: days.length === 7 ? [] : days };
  }
  return out;
}
const isActionId = (value) => typeof value === 'string' && /^[a-z][a-z0-9-]{0,40}$/.test(value);
const palettePins = (value) => (Array.isArray(value) ? [...new Set(value.filter(isActionId))].slice(0, LIMITS.PALETTE_PINNED) : []);
// { actionId: combo }, one action per combo (the first one kept).
function paletteKeys(value) {
  const out = {}, taken = new Set();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [id, combo] of Object.entries(value)) {
    if (!isActionId(id) || !isPaletteCombo(combo) || taken.has(combo) || taken.size >= LIMITS.PALETTE_KEYS) continue;
    taken.add(combo);
    out[id] = combo;
  }
  return out;
}
export async function getPreferences() {
  return cleanPreferences((await localArea.get(KEY.PREFERENCES))[KEY.PREFERENCES] || {});
}
// Of these settings (a backup's), the ones with a valid value, as they are kept: { theme: 'purple', accent: '#abcdef' }
// gives { accent: '#ABCDEF' }. Unknown names are left out.
export function validPreferences(raw) {
  const base = cleanPreferences({}), out = {};
  for (const [key, x] of Object.entries(raw || {})) {
    if (!(key in base)) continue;
    const kept = cleanPreferences({ [key]: x })[key];
    if (kept !== base[key] || x === base[key]) out[key] = kept; // (an invalid value gives the default)
  }
  return out;
}
function cleanPreferences(raw) {
  const on = (x) => x !== false; // switches that default to on: only an explicit `false` turns one off
  return {
    lang: raw.lang === 'auto' || LANGS.includes(raw.lang) ? raw.lang : 'auto', startup: raw.startup === true,
    cardSize: CARD_SIZE_CHOICES.includes(raw.cardSize) ? raw.cardSize : 'default', accent: isAccent(raw.accent) ? raw.accent.toUpperCase() : DEFAULT_ACCENT,
    allWindows: raw.allWindows === true, theme: THEMES.includes(raw.theme) ? raw.theme : 'system',
    pinnedFirst: on(raw.pinnedFirst), showClosed: on(raw.showClosed), showSnoozed: on(raw.showSnoozed), showAge: on(raw.showAge), showGroups: on(raw.showGroups), groupWrap: raw.groupWrap === true,
    ownWindow: raw.ownWindow === true, titleLines: raw.titleLines === 1 ? 1 : 2,
    searchHistory: on(raw.searchHistory), searchBookmarks: on(raw.searchBookmarks),
    searchPages: on(raw.searchPages), searchArchive: on(raw.searchArchive), searchClosed: on(raw.searchClosed), // what the search looks through
    searchLimit: SEARCH_LIMITS.includes(raw.searchLimit) ? raw.searchLimit : 14, // results the search's list shows at once
    showSiteTags: on(raw.showSiteTags), // "PR 42", "Build 901"... on the cards of Azure DevOps, GitHub, Jira, Wrike pages
    markUpdated: on(raw.markUpdated), // "Updated" on a tab whose title or icon changed while you weren't looking
    markUnseen: on(raw.markUnseen), // "New" on a tab opened in the background, until you look at it
    learnSearch: on(raw.learnSearch), // the search puts first what you chose before for the same words (utils/choices.js)
    autoSleep: AUTO_SLEEP_MINUTES.includes(raw.autoSleep) ? raw.autoSleep : 0, // put tabs not used for this many minutes to sleep (0: never)
    autoArchive: AUTO_ARCHIVE_DAYS.includes(raw.autoArchive) ? raw.autoArchive : 0, // move tabs not used for this many days into the archive (0: never)
    noDuplicates: raw.noDuplicates === true, // a new tab whose page is open already: switch to that tab instead
    workspaceWindow: WORKSPACE_WINDOW_CHOICES.includes(raw.workspaceWindow) ? raw.workspaceWindow : 'current', // a workspace none of whose tabs is open opens them in the window you are in, or in a new one
    workspaceJoin: WORKSPACE_JOIN_CHOICES.includes(raw.workspaceJoin) ? raw.workspaceJoin : 'join', // a tab opened from one of its tabs (or in its window, or while it is in use): in it until it closes, kept in it, or not in it
    workspaceLeave: WORKSPACE_LEAVE_CHOICES.includes(raw.workspaceLeave) ? raw.workspaceLeave : 'keep', // the workspace switched away from: its tabs stay open, go to sleep, or close (kept in it)
    workspaceLazy: on(raw.workspaceLazy), // a workspace's tabs opened again load only when you go to them
    workspaceFollow: on(raw.workspaceFollow), // one of a workspace's tabs that goes to another page takes it along (its address and title follow)
    showWorkspaceTags: on(raw.showWorkspaceTags), // a tab's workspace on its card, outside that workspace
    pageKeys: on(raw.pageKeys), // the shortcuts on web pages (Alt+Shift+C, S, Z, F, J, P, M, D, A, `, 0-9; Ctrl+Alt with a letter, the page tools: hotkey.js)
    pageToolKeys: cleanPageToolKeys(raw.pageToolKeys), // the page tools' shortcuts you changed ({ tool: combo }, '' for none; utils/page-tool-keys.js)
    browserMenus: on(raw.browserMenus), // the items on the browser's right-click menus of pages, links (and Firefox's tabs): utils/context-menus.js
    jsonViewer: on(raw.jsonViewer), // raw JSON documents shown in the JSON viewer (json-viewer.js)
    updateCheck: on(raw.updateCheck), // a look for a newer version at the switcher's first open since the browser started (Settings -> Version)
    updateDaily: raw.updateDaily === true, // ...and once a day (chrome.alarms UPDATE_ALARM)
    animations: on(raw.animations), // off: nothing moves or fades (Lite mode without leaving out the previews)
    showNumbers: on(raw.showNumbers), // the 1-9 on the first cards (Alt+1-9 work either way)
    showPlayer: on(raw.showPlayer), // the media player in the header
    showWeather: on(raw.showWeather), // the weather in the header (nothing is fetched until a place is chosen)
    weatherPlace: cleanPlace(raw.weatherPlace), // its place (utils/weather.js), or null: none chosen yet
    weatherUnits: WEATHER_UNITS.includes(raw.weatherUnits) ? raw.weatherUnits : 'auto', // °C and km/h, °F and mph, or by the region of the browser's language
    // Picture in picture (utils/picture-in-picture.js; Chrome only): a video kept playing in its own window when
    // the switcher leaves its tab, closed again when you come back; Chrome's automatic picture in picture for any
    // other way of switching (media-hook.js); and the 10 s skip buttons in its window
    pictureInPictureOnSwitch: raw.pictureInPictureOnSwitch === true,
    pictureInPictureCloseOnReturn: on(raw.pictureInPictureCloseOnReturn),
    pictureInPictureEverywhere: raw.pictureInPictureEverywhere === true,
    pictureInPictureSkipButtons: on(raw.pictureInPictureSkipButtons),
    showWindowList: on(raw.showWindowList), // the window list on the left, with the tabs of every window shown
    cardButtons: CARD_BUTTON_CHOICES.includes(raw.cardButtons) ? raw.cardButtons : 'hover', // a card's buttons: on hover, always, only ×, none (its menu has everything)
    cardPicture: CARD_PICTURE_CHOICES.includes(raw.cardPicture) ? raw.cardPicture : 'shot', // a card's picture: the page's screenshot, the site's icon (no screenshots read), none
    pictureHeight: PICTURE_HEIGHT_CHOICES.includes(raw.pictureHeight) ? raw.pictureHeight : 'tall', // that picture 16:10, or short (16:7)
    cardSpacing: CARD_SPACING_CHOICES.includes(raw.cardSpacing) ? raw.cardSpacing : 'comfortable', // the room in and between the cards
    textSize: TEXT_SIZE_CHOICES.includes(raw.textSize) ? raw.textSize : 'normal', // the cards' titles and tags
    showHost: SHOW_HOST_CHOICES.includes(raw.showHost) ? raw.showHost : 'auto', // the site's name beside a tab's title
    showFavicons: on(raw.showFavicons), // the site's icon before a card's title
    showTags: on(raw.showTags), // the tags on a card's picture (window, group, site, days ago, Updated, New, workspace...): off, none at all
    showNotePreview: on(raw.showNotePreview), // the first line of a tab's note on its card
    showUsedTime: raw.showUsedTime === true, // "5m ago", "2h ago" on every card (instead of "days ago")
    showGroupEdge: on(raw.showGroupEdge), // a grouped tab's card edged in its group's colour
    dimAsleep: on(raw.dimAsleep), // sleeping tabs' cards greyed (off: only "Asleep" on them)
    // the command palette: its look and layout...
    paletteTheme: PALETTE_THEME_CHOICES.includes(raw.paletteTheme) ? raw.paletteTheme : 'match',
    palettePosition: PALETTE_POSITION_CHOICES.includes(raw.palettePosition) ? raw.palettePosition : 'top',
    paletteWidth: PALETTE_WIDTH_CHOICES.includes(raw.paletteWidth) ? raw.paletteWidth : 'normal',
    paletteDensity: PALETTE_DENSITY_CHOICES.includes(raw.paletteDensity) ? raw.paletteDensity : 'comfortable',
    paletteIcons: on(raw.paletteIcons), // each row's icon
    paletteSubtitles: on(raw.paletteSubtitles), // each row's second line (which tab, which page)
    paletteFooter: on(raw.paletteFooter), // the keys at its bottom
    // ...what it lists...
    paletteGrouping: on(raw.paletteGrouping), // with nothing typed, the actions under headings (Pinned, Suggested, Recent, This tab...)
    paletteNumbers: on(raw.paletteNumbers), // the first nine rows numbered (Alt+1-9 run them either way)
    paletteHints: on(raw.paletteHints), // the actions' shortcuts beside them
    paletteShowRecent: on(raw.paletteShowRecent), // the recently run actions, with nothing typed
    paletteRemember: raw.paletteRemember === true, // it opens with the last search, selected
    paletteScope: PALETTE_SCOPE_CHOICES.includes(raw.paletteScope) ? raw.paletteScope : 'all', // where it searches when it opens
    paletteWebKeywords: on(raw.paletteWebKeywords), // "yt cats" searches YouTube
    // ...and what you made of it: actions pinned first, and shortcuts given to actions (used inside the palette)
    palettePinned: palettePins(raw.palettePinned),
    paletteKeys: paletteKeys(raw.paletteKeys),
    // Time on sites: whether it is counted (with the user away after usageIdle minutes, unless a tab plays sound and
    // usageAudible), the days kept, the week's first day; focus mode's lengths, rounds and the sites it blocks; the daily
    // limits, "5 more minutes" a day, and the sites left out of the dashboard
    usageTracking: on(raw.usageTracking),
    usageIdle: USAGE_IDLE_CHOICES.includes(raw.usageIdle) ? raw.usageIdle : 2,
    usageAudible: on(raw.usageAudible),
    usageDays: USAGE_DAYS_CHOICES.includes(raw.usageDays) ? raw.usageDays : 90,
    weekStart: WEEK_START_CHOICES.includes(raw.weekStart) ? raw.weekStart : 'auto',
    focusMinutes: wholeIn(raw.focusMinutes, 1, 240, 25),
    breakMinutes: wholeIn(raw.breakMinutes, 0, 60, 5),
    focusRounds: wholeIn(raw.focusRounds, 1, 8, 1),
    focusSites: siteList(raw.focusSites),
    usageLimits: usageLimits(raw.usageLimits),
    limitMore: LIMIT_MORE_CHOICES.includes(raw.limitMore) ? raw.limitMore : 1,
    usageHidden: siteList(raw.usageHidden),
    lite: raw.lite === true, // Lite mode: no screenshots, no animations
    iconTips: Number.isInteger(raw.iconTips) && raw.iconTips >= 0 ? raw.iconTips : 0, // times the toolbar-icon tip was shown
    highlightToolbar: on(raw.highlightToolbar), // selecting text on a page shows the highlight toolbar (off: only the right-click menu and Alt+Shift+H)
    selectionInsights: on(raw.selectionInsights), // that toolbar says what the selection is: an amount in other units, money, a time, a code decoded (utils/selection-insights.js)
    askAssistant: ASK_ASSISTANT_CHOICES.includes(raw.askAssistant) ? raw.askAssistant : 'claude', // its "Ask" opens this assistant
    translateTo: TRANSLATE_LANGUAGES.includes(raw.translateTo) ? raw.translateTo : 'auto', // its Translate's language (auto: the browser's)
    convertCurrency: CONVERT_CURRENCIES.includes(raw.convertCurrency) ? raw.convertCurrency : 'auto', // money selected, in this currency (auto: the browser's region's)
    pictureSide: PICTURE_SIDES.includes(raw.pictureSide) ? raw.pictureSide : PICTURE_SIDE, // the longest side a picture put on a page with Draw is kept at (utils/image-convert.js)
    keepHidden: on(raw.keepHidden), // what the page tools hide stays hidden after a reload (utils/hidden-elements.js)
    hideScope: raw.hideScope === 'page' ? 'page' : 'site', // ...on every page of its site, or on that page only
    ...downloadPreferences(raw), // the download manager's (utils/download-manager.js)
    ...linkRules.cleanSettings(raw), // the link preview: linkPreview, linkPreviewTrigger, … (utils/link-preview.js)
  };
}
export function updatePreferences(patch) {
  return withLock('prefs', async () => {
    const next = { ...(await getPreferences()), ...patch };
    await localArea.set({ [KEY.PREFERENCES]: next });
    return next;
  });
}

// ---------- the command palette's recently run actions and searches (storage.local) ----------
export async function getPaletteRecent() {
  const stored = (await localArea.get(KEY.PALETTE_RECENT))[KEY.PALETTE_RECENT];
  return Array.isArray(stored) ? [...new Set(stored.filter(isActionId))].slice(0, LIMITS.PALETTE_RECENT) : [];
}
// `id` goes first; resolves to the new list.
export function notePaletteRecent(id) {
  if (!isActionId(id)) return getPaletteRecent();
  return withLock('paletteRecent', async () => {
    const next = [id, ...(await getPaletteRecent()).filter((x) => x !== id)].slice(0, LIMITS.PALETTE_RECENT);
    await localArea.set({ [KEY.PALETTE_RECENT]: next });
    return next;
  });
}
// What was typed in the palette before running something from it (Alt+↑ / Alt+↓ go through them), newest first.
const isPaletteQuery = (value) => typeof value === 'string' && !!value.trim() && value.length <= LIMITS.PALETTE_QUERY_LENGTH;
export async function getPaletteQueries() {
  const stored = (await localArea.get(KEY.PALETTE_QUERIES))[KEY.PALETTE_QUERIES];
  return Array.isArray(stored) ? [...new Set(stored.filter(isPaletteQuery))].slice(0, LIMITS.PALETTE_QUERIES) : [];
}
export function notePaletteQuery(text) {
  const query = typeof text === 'string' ? text.trim() : '';
  if (!isPaletteQuery(query)) return getPaletteQueries();
  return withLock('paletteQueries', async () => {
    const next = [query, ...(await getPaletteQueries()).filter((x) => x !== query)].slice(0, LIMITS.PALETTE_QUERIES);
    await localArea.set({ [KEY.PALETTE_QUERIES]: next });
    return next;
  });
}
// Settings -> Command palette -> Forget recent actions and searches.
export const forgetPaletteHistory = () => localArea.remove([KEY.PALETTE_RECENT, KEY.PALETTE_QUERIES]);

// ---------- the "use Alt+Q" nudge (storage.local, this device only) ----------
export async function getNudge() {
  const stored = (await localArea.get(KEY.NUDGE))[KEY.NUDGE] || {};
  return { day: typeof stored.day === 'string' ? stored.day : '', runs: count(stored.runs), shown: count(stored.shown), last: count(stored.last), never: stored.never === true };
}
export function updateNudge(change) {
  return withLock('nudge', async () => {
    const next = change(await getNudge());
    await localArea.set({ [KEY.NUDGE]: next });
    return next;
  });
}

// ---------- resume (storage.session) ----------
// Capturing one tab in the switcher's own window hides the page the switcher sits on, which closes
// it. The switcher leaves a note of what it was showing, and opens again where it was.
export const setResume = (resume) => sessionArea.set({ [KEY.RESUME]: { ...resume, t: Date.now() } });
export async function takeResume() {
  const stored = (await sessionArea.get(KEY.RESUME))[KEY.RESUME];
  await sessionArea.remove(KEY.RESUME);
  return stored && isTime(stored.t) && Date.now() - stored.t < LIMITS.RESUME_TIME_TO_LIVE_MILLISECONDS ? stored : null;
}

// ---------- capture diagnostics (storage.session) ----------
// The last thing that happened when Windowful tabs tried to take a preview, so the switcher can say
// why one is missing ("Chrome blocked the screenshot: ..."). Memory only; never contains page content.
export async function noteCapture(stage, message = '', url = '') {
  let host = '';
  try { host = new URL(url).host; } catch {}
  try { await sessionArea.set({ [KEY.CAPTURE_DIAGNOSIS]: { t: Date.now(), stage, message: String(message), host } }); } catch {}
  // Pages Chrome never lets extensions screenshot (the Web Store, some built-in pages): remember them,
  // so the switcher stops offering "Capture preview" there. A later success forgets the page again.
  const key = url && normalizeUrl(url);
  if (!key) return;
  const blocked = stage === 'error' && /cannot be scripted|cannot access|extensions gallery|chrome:\/\/|edge:\/\//i.test(message);
  if (!blocked && stage !== 'ok') return;
  try {
    await serial(async () => {
      const stored = (await sessionArea.get(KEY.NO_CAPTURE))[KEY.NO_CAPTURE];
      if (!blocked && !(Array.isArray(stored) && stored.includes(key))) return; // a success on a page that wasn't listed: nothing to forget
      const list = (Array.isArray(stored) ? stored : []).filter((x) => typeof x === 'string' && x !== key); // a bad stored value counts as empty
      if (blocked) list.unshift(key);
      await sessionArea.set({ [KEY.NO_CAPTURE]: list.slice(0, 300) });
    });
  } catch {}
}
export async function getNoCapture() {
  const stored = (await sessionArea.get(KEY.NO_CAPTURE))[KEY.NO_CAPTURE];
  return new Set(Array.isArray(stored) ? stored.filter((x) => typeof x === 'string') : []);
}
export async function getCaptureNote() {
  const stored = (await sessionArea.get(KEY.CAPTURE_DIAGNOSIS))[KEY.CAPTURE_DIAGNOSIS];
  return stored && typeof stored === 'object' && isTime(stored.t) ? { t: stored.t, stage: String(stored.stage), message: String(stored.message || ''), host: String(stored.host || '') } : null;
}
export function setMru(ids) {
  return serial(() => sessionArea.set({ [KEY.MRU]: ids.filter(isId).slice(0, LIMITS.MAX_MRU) }));
}

// ---------- what each tab plays (storage.session) ----------
// Reported by the pages themselves (media-hook.js -> media-relay.js -> background), so untrusted: the
// report is parsed and checked here, and checked again on every read. Per tab and frame (an embedded
// video plays in its own frame); a frame that stops having media is dropped, and a tab with none.
const isMediaKey = (key) => /^\d{1,10}$/.test(key);
const mediaText = (text) => text.trim().slice(0, LIMITS.MEDIA_TEXT_MAX);
function cleanMediaState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.media !== 'boolean') return null;
  if (!raw.media) return { media: false };
  const flags = ['playing', 'canPrevious', 'canNext', 'muted'];
  if (flags.some((flag) => typeof raw[flag] !== 'boolean') || !['video', 'audio'].includes(raw.kind) || typeof raw.title !== 'string' || typeof raw.artist !== 'string') return null;
  return {
    media: true, playing: raw.playing, kind: raw.kind, title: mediaText(raw.title), artist: mediaText(raw.artist), canPrevious: raw.canPrevious, canNext: raw.canNext, muted: raw.muted,
    // in picture in picture (only said while it is), and whether Windowful tabs opened it as the tab was left
    ...(raw.pictureInPicture === true ? { pictureInPicture: true } : {}),
    ...(raw.pictureInPicture === true && raw.pictureInPictureAuto === true ? { pictureInPictureAuto: true } : {}),
  };
}
// A page's report (JSON text, at most LIMITS.MEDIA_STATE_MAX characters) -> a clean state, or null.
export function parseMedia(json) {
  if (typeof json !== 'string' || json.length > LIMITS.MEDIA_STATE_MAX) return null;
  try { return cleanMediaState(JSON.parse(json)); } catch { return null; }
}
// { [tabId]: { [frameId]: { media: true, playing, kind, title, artist, canPrevious, canNext, muted, t } } }
export async function getMedia() {
  const stored = (await sessionArea.get(KEY.MEDIA))[KEY.MEDIA];
  const out = {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return out;
  for (const [tab, frames] of Object.entries(stored)) {
    if (!isMediaKey(tab) || !frames || typeof frames !== 'object' || Array.isArray(frames)) continue;
    const ok = {};
    for (const [frame, entry] of Object.entries(frames)) {
      const state = isMediaKey(frame) && entry && isTime(entry.t) ? cleanMediaState(entry) : null;
      if (state && state.media) ok[frame] = { ...state, t: entry.t };
    }
    if (Object.keys(ok).length) out[tab] = ok;
  }
  return out;
}
export function setMedia(tabId, frameId, state) {
  if (!isId(tabId) || !isId(frameId) || !state) return Promise.resolve();
  return serial(async () => {
    const all = await getMedia();
    const frames = all[tabId] || {};
    if (!state.media && !frames[frameId]) return; // nothing was playing there, nothing is: no write
    if (state.media) frames[frameId] = { ...state, t: Date.now() }; else delete frames[frameId];
    // A page with many frames keeps only the latest few reports.
    Object.keys(frames).sort((firstKey, secondKey) => frames[secondKey].t - frames[firstKey].t).slice(LIMITS.MEDIA_FRAMES_MAX).forEach((key) => delete frames[key]);
    if (Object.keys(frames).length) all[tabId] = frames; else delete all[tabId];
    await sessionArea.set({ [KEY.MEDIA]: all });
  });
}
// What a tab's frames play, as the background just asked them (frameId -> clean state): replaces what was
// known for the tab. A frame still in the same state keeps its time (paused media ages out after an hour).
export function replaceMedia(tabId, states) {
  if (!isId(tabId)) return Promise.resolve();
  return serial(async () => {
    const all = await getMedia();
    const before = all[tabId] || {};
    const frames = {};
    for (const [frame, state] of Object.entries(states || {})) {
      if (!isMediaKey(frame) || !state || !state.media) continue;
      const old = before[frame];
      frames[frame] = { ...state, t: old && old.playing === state.playing ? old.t : Date.now() };
    }
    if (JSON.stringify(frames) === JSON.stringify(before)) return;
    if (Object.keys(frames).length) all[tabId] = frames; else delete all[tabId];
    await sessionArea.set({ [KEY.MEDIA]: all });
  });
}
// The tab closed, or loaded a new page (whose scripts report afresh). Resolves to whether it had any.
export function forgetMedia(tabId) {
  return serial(async () => {
    const all = await getMedia();
    if (!all[tabId]) return false;
    delete all[tabId];
    await sessionArea.set({ [KEY.MEDIA]: all });
    return true;
  });
}

// ---------- overlay bookkeeping ----------
// Stored (not kept in memory) so a restarted service worker still knows
// not to screenshot a tab that currently has the overlay on top of it.
export const setOverlayTab = (tabId) => sessionArea.set({ [KEY.OVERLAY]: { tabId, t: Date.now() } });
export const clearOverlayTab = () => sessionArea.remove(KEY.OVERLAY);
export async function isOverlayTab(tabId) {
  const overlay = (await sessionArea.get(KEY.OVERLAY))[KEY.OVERLAY];
  return !!overlay && overlay.tabId === tabId && isTime(overlay.t) && Date.now() - overlay.t < 10 * 60 * 1000;
}

// ---------- launch ----------
// The switcher page has to be web-accessible (it lives in an iframe on the
// page), so any site could try to load it. It only renders when it presents
// the one-time token the background created for this launch. All launch
// details are kept here, so the URL (which the page can see) holds nothing
// but that random token.
// A prepared frame's credential (KEY.STANDBY): it may read and draw the tabs of `tabId`'s window ahead, invisible,
// before any launch (only a launch shows it, or lets it act). Reusable until it expires: the frame is loaded
// afresh after each close and prepares again with the same token. One per tab: a new one replaces it.
export function createStandby(tabId, windowId) {
  return withLock('standby', async () => {
    const token = crypto.randomUUID(), now = Date.now();
    const kept = Object.entries((await sessionArea.get(KEY.STANDBY))[KEY.STANDBY] || {})
      .filter(([, entry]) => entry && entry.tabId !== tabId && isTime(entry.t) && now - entry.t < LIMITS.STANDBY_TIME_TO_LIVE_MILLISECONDS)
      .slice(-50);
    await sessionArea.set({ [KEY.STANDBY]: Object.fromEntries([...kept, [token, { tabId, windowId, t: now }]]) });
    return token;
  });
}
/** The tab and window `token` lets a frame prepare for ({ tabId, windowId }), or null (unknown or expired). */
export async function checkStandby(token) {
  if (typeof token !== 'string') return null;
  const entry = ((await sessionArea.get(KEY.STANDBY))[KEY.STANDBY] || {})[token];
  if (!entry || !isId(entry.tabId) || !isId(entry.windowId) || !isTime(entry.t) || Date.now() - entry.t > LIMITS.STANDBY_TIME_TO_LIVE_MILLISECONDS) return null;
  return { tabId: entry.tabId, windowId: entry.windowId };
}

// `token`: one made ahead (the background hands it to the page without waiting for this write: the browser carries
// out a context's calls in the order it made them, so the launch is stored before the page can pass it on).
export async function createLaunch(launchContext, token = crypto.randomUUID()) {
  await sessionArea.set({ [KEY.LAUNCH]: { token, t: Date.now(), context: launchContext } });
  return token;
}

/**
 * A launch context as the background wrote it, checked, as the switcher uses it; null if it names no tab or window.
 * `token`: the launch's name; `at`: when it was made (epoch milliseconds).
 */
export function cleanLaunch(launchContext, token, at) {
  if (!launchContext || typeof launchContext !== 'object' || !isId(launchContext.sourceTab) || !isId(launchContext.window)) return null;
  return Object.freeze({
    sourceTab: launchContext.sourceTab,
    sourceWindow: launchContext.window,
    sourceState: WINDOW_STATES.includes(launchContext.state) ? launchContext.state : 'normal',
    direction: launchContext.direction === -1 ? -1 : launchContext.direction === 0 ? 0 : 1, // 0: Alt+E (open on the current tab and stay)
    hold: launchContext.hold === true, // opened by Alt+Q / Alt+W: letting go of Alt switches to the selected tab
    mode: MODES.includes(launchContext.mode) ? launchContext.mode : 'window',
    via: ['key', 'icon', 'startup'].includes(launchContext.via) ? launchContext.via : 'key', // how it was opened
    palette: launchContext.palette === true, // Alt+R: open straight into the command palette
    released: launchContext.released === true, // Alt+Q / Alt+W: Alt was already let go when it was opened (a quick tap)
    shot: launchContext.shot === true, // the page's screenshot is being taken: stay unseen until MESSAGE.SHOT says it is
    shotBy: isTime(launchContext.shotBy) ? launchContext.shotBy : 0, // ...or until then (epoch milliseconds): the background stops waiting for it then too
    resume: launchContext.resume === true, // back after capturing one tab's preview: a note says what was shown (takeResume)
    query: typeof launchContext.query === 'string' ? launchContext.query.slice(0, 300) : '', // what the search box starts with (Alt+Shift+F on a page: its site's tabs)
    show: launchShow(launchContext.show) ? launchContext.show : '', // what to show at once ('whats-new', 'settings', 'jump', 'duplicates', 'save-window', 'workspace:<id>'), or ''
    token: typeof token === 'string' ? token : '', // this launch's name, between the switcher, its page and the background
    at: isTime(at) ? at : Date.now(),
  });
}

// Returns the launch context if `token` is the current, unexpired token, and
// invalidates it; otherwise null. A wrong token does not invalidate the real one.
export function consumeLaunch(token) {
  return serial(async () => {
    const launch = (await sessionArea.get(KEY.LAUNCH))[KEY.LAUNCH];
    if (!launch || typeof token !== 'string' || typeof launch.token !== 'string' || launch.token !== token) return null;
    sessionArea.remove(KEY.LAUNCH).catch(() => {}); // (not waited for: the next read comes after it, in the order asked)
    if (!isTime(launch.t) || Date.now() - launch.t > LIMITS.LAUNCH_TIME_TO_LIVE_MILLISECONDS) return null;
    return cleanLaunch(launch.context, token, launch.t);
  });
}
