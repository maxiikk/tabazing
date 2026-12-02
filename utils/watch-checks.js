// Watched pages: the background's looking (background.js says what was found: badge, toast, notification). A watch is read
// from an open tab showing its page when there is one (as the page shows it, built by its scripts and all), else fetched
// with the user's cookies (as the page is sent, before its scripts run) and read without running anything: Firefox's
// background has a DOMParser, Chrome's worker hasn't, so there it is read in an offscreen document (offscreen.js). Due
// watches are looked at a few at a time, at most so many each run; one alarm (WATCH_ALARM) wakes the worker for the next.
import { MESSAGE, WATCH_ALARM, OFFSCREEN_PAGE } from './constants.js';
import { pageText, normalizeText, applyCheck, applyFailure, dueWatches, nextDue, samePage, WATCH_LIMITS } from './page-watch.js';
import { getWatches, updateWatch } from './watch-store.js';

export const WATCH_CHECKS = Object.freeze({
  AT_ONCE: 3, // pages fetched at the same time
  PER_RUN: 20, // watches looked at in one run (the rest in the next, a moment later)
  TIMEOUT_MILLISECONDS: 30_000, // a page that takes longer is given up (this time)
  EARLY_MILLISECONDS: 15_000, // watches due this soon are looked at in the same run
  HTML_MAX: 5_000_000, // characters of a page read at most
});

// An open tab showing `url` (as loaded, not asleep), or null.
async function openTabOf(url) {
  const tabs = await chrome.tabs.query({}).catch(() => []);
  return tabs.find((tab) => !tab.incognito && !tab.discarded && tab.status === 'complete' && samePage(tab.url, url)) || null;
}

/** What `selector` ('' for the whole page) finds in the open tab `tab`: { ok, text, title, via: 'tab' } or { ok: false, error: 'missing' }; null when the tab can't be read. */
export async function readTab(tab, selector) {
  const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageText, args: [selector || ''] }).catch(() => []);
  if (!injection) return null;
  if (typeof injection.result !== 'string') return { ok: false, error: 'missing', via: 'tab' };
  return { ok: true, text: normalizeText(injection.result), title: tab.title || '', via: 'tab' };
}

// The offscreen document (Chrome) is opened for a run and closed after it.
let offscreenOpening = null;
async function openOffscreen() {
  const url = chrome.runtime.getURL(OFFSCREEN_PAGE);
  if (chrome.runtime.getContexts && (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })).length) return;
  offscreenOpening ||= chrome.offscreen.createDocument({ url: OFFSCREEN_PAGE, reasons: ['DOM_PARSER'], justification: 'Reads the text of the pages the user watches for changes.' })
    .catch((error) => { if (!/single offscreen/i.test(String(error && error.message))) throw error; })
    .finally(() => { offscreenOpening = null; });
  await offscreenOpening;
}
/** Close the offscreen document, when there is one. */
export const closeOffscreen = () => (chrome.offscreen && chrome.offscreen.closeDocument ? chrome.offscreen.closeDocument().catch(() => {}) : Promise.resolve());

/** The text `selector` finds in `html`, and its title: { text (null: not found), title }. */
export async function parseHtml(html, selector) {
  if (typeof DOMParser !== 'undefined') {
    const page = new DOMParser().parseFromString(html, 'text/html');
    return { text: pageText(selector || '', page), title: (page.title || '').trim() };
  }
  if (!chrome.offscreen) throw new Error('parse');
  await openOffscreen();
  const answer = await chrome.runtime.sendMessage({ type: MESSAGE.WATCH_PARSE, html, selector: selector || '' });
  if (!answer || typeof answer !== 'object') throw new Error('parse');
  return { text: typeof answer.text === 'string' ? answer.text : null, title: typeof answer.title === 'string' ? answer.title : '' };
}

/**
 * `url` fetched with the user's cookies and read: { ok: true, text, title, via: 'fetch' }, or { ok: false, error, status? }
 * (error: 'http' with the status, 'network', 'timeout', 'type': not a page, 'missing': the part isn't there, 'parse').
 */
export async function fetchPage(url, selector) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WATCH_CHECKS.TIMEOUT_MILLISECONDS);
  try {
    const response = await fetch(url, { credentials: 'include', cache: 'no-store', redirect: 'follow', signal: controller.signal });
    if (!response.ok) return { ok: false, error: 'http', status: response.status, via: 'fetch' };
    const type = (response.headers && response.headers.get('content-type')) || '';
    if (type && !/html|xml|text\/plain/i.test(type)) return { ok: false, error: 'type', via: 'fetch' };
    const body = (await response.text()).slice(0, WATCH_CHECKS.HTML_MAX);
    let parsed;
    if (/text\/plain/i.test(type)) parsed = { text: selector ? null : body, title: '' };
    else {
      try { parsed = await parseHtml(body, selector); } catch { return { ok: false, error: 'parse', via: 'fetch' }; }
    }
    if (typeof parsed.text !== 'string') return { ok: false, error: 'missing', via: 'fetch' };
    return { ok: true, text: normalizeText(parsed.text), title: parsed.title, via: 'fetch' };
  } catch {
    return { ok: false, error: controller.signal.aborted ? 'timeout' : 'network', via: 'fetch' };
  } finally {
    clearTimeout(timer);
  }
}

/** What the part `selector` of `url` says now: from an open tab showing it (as rendered) when there is one, else fetched. */
export async function readWatched(url, selector) {
  const tab = await openTabOf(url);
  const read = tab ? await readTab(tab, selector) : null;
  return read || fetchPage(url, selector);
}

const checking = new Set(); // the watches being looked at now
/**
 * Look at the watch `id` now: read, compared, kept (utils/page-watch.js applyCheck / applyFailure). Resolves to
 * { watch, result } (result: evaluateChange's, null when the look failed), or null (no such watch, or it is being looked
 * at already, or it was changed to another page or part meanwhile: this look isn't about it).
 */
export async function checkWatch(id) {
  if (checking.has(id)) return null;
  checking.add(id);
  try {
    const watch = (await getWatches()).find((x) => x.id === id);
    if (!watch) return null;
    const read = await readWatched(watch.url, watch.selector);
    const at = Date.now();
    let result = null;
    const kept = await updateWatch(id, (current) => {
      if (current.url !== watch.url || current.selector !== watch.selector) return null;
      if (!read.ok) return applyFailure(current, read.error, { at, status: read.status });
      const applied = applyCheck(current, read.text, { at, via: read.via });
      result = applied.result;
      return read.title ? { ...applied.watch, title: read.title.slice(0, 300) } : applied.watch;
    });
    return kept ? { watch: kept, result } : null;
  } finally {
    checking.delete(id);
  }
}

// `tasks` (functions giving promises) run at most `count` at once; resolves to their results, in order.
async function inParallel(tasks, count) {
  const results = new Array(tasks.length);
  let next = 0;
  const worker = async () => { while (next < tasks.length) { const index = next++; results[index] = await tasks[index]().catch(() => null); } };
  await Promise.all(Array.from({ length: Math.min(count, tasks.length) }, worker));
  return results;
}

/** Look at the watches `ids` (a few at once), then close the offscreen document. Resolves to what checkWatch found of each that was looked at. */
export async function checkWatches(ids) {
  const results = await inParallel(ids.map((id) => () => checkWatch(id)), WATCH_CHECKS.AT_ONCE);
  await closeOffscreen();
  return results.filter(Boolean);
}

/** Look at the watches due (`now`, or a moment after), at most WATCH_CHECKS.PER_RUN. */
export async function checkDueWatches(now = Date.now()) {
  const due = dueWatches(await getWatches(), now + WATCH_CHECKS.EARLY_MILLISECONDS).slice(0, WATCH_CHECKS.PER_RUN);
  return due.length ? checkWatches(due.map((watch) => watch.id)) : [];
}

/** Set the alarm for when the next watch is due (never sooner than the browser allows); none while none is. */
export async function scheduleWatches(now = Date.now()) {
  const when = nextDue(await getWatches());
  if (when === null) { await chrome.alarms.clear(WATCH_ALARM); return null; }
  const at = Math.max(when, now + WATCH_LIMITS.MINIMUM_DELAY);
  const alarm = await chrome.alarms.get(WATCH_ALARM);
  if (!alarm || Math.abs(alarm.scheduledTime - at) > 1000) await chrome.alarms.create(WATCH_ALARM, { when: at });
  return at;
}
