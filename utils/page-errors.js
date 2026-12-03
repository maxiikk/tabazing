// Page errors (a page tool): what went wrong on the open tabs, for who builds pages, in one list across them: errors thrown
// and promises rejected with nothing to catch them, console.error calls, Content-Security-Policy refusals (error-hook.js in
// the page's world, through error-relay.js) and requests that failed or were answered with an error status (seen here, by
// webRequest). Collected only once it is turned on (the dialog's switch: KEY.PAGE_ERRORS_ON): the two scripts are then
// registered for every page's top frame, and put into the tabs already open.
//
// Kept for each tab in storage.session (KEY.PAGE_ERRORS) until it loads another page or closes: the same error again counts
// up instead of filling the list, at most PAGE_ERRORS_MAX of them. Everything from the page is untrusted text: checked,
// cut to size, never more than about its own tab.
import { KEY } from './constants.js';

export const PAGE_ERRORS_MAX = 200; // a tab's, the oldest go first
export const PAGE_ERROR_KINDS = Object.freeze(['error', 'rejection', 'console', 'network', 'csp']);
export const PAGE_ERRORS_REPORT_MAX = 200000; // a report's characters (a batch of error-hook.js's, as JSON)
const BATCH_MAX = 50;
const MESSAGE_MAX = 1000, STACK_MAX = 4000, SOURCE_MAX = 2048;
const SAVE_DELAY_MILLISECONDS = 400;
// Requests the browser stops on its own as a page goes, or that the page itself gave up: not the page's errors.
const IGNORED_FAILURES = /^net::ERR_(ABORTED|BLOCKED_BY_CLIENT)$|^NS_BINDING_ABORTED$/;
const SCRIPTS = Object.freeze([
  { id: 'page-errors-relay', js: ['error-relay.js'], matches: ['<all_urls>'], runAt: 'document_start', allFrames: false },
  { id: 'page-errors-hook', js: ['error-hook.js'], matches: ['<all_urls>'], runAt: 'document_start', allFrames: false, world: 'MAIN' },
]);
const INJECTABLE = /^(https?|file):/i;

const text = (value, max) => (typeof value === 'string' ? value : value == null ? '' : String(value)).slice(0, max);
const whole = (value) => (Number.isInteger(value) && value >= 0 && value < 1e7 ? value : null);
/** One error as it is kept, from what a page or a request says of it (untrusted): null when it isn't one. */
export function cleanPageError(entry, now = Date.now()) {
  if (!entry || typeof entry !== 'object' || !PAGE_ERROR_KINDS.includes(entry.kind)) return null;
  const message = text(entry.message, MESSAGE_MAX).trim();
  if (!message) return null;
  const source = text(entry.source, SOURCE_MAX);
  return {
    kind: entry.kind, message, source: /^(https?|file|blob|data|chrome-extension|moz-extension):/i.test(source) ? source.slice(0, SOURCE_MAX) : '',
    line: whole(entry.line), column: whole(entry.column), stack: text(entry.stack, STACK_MAX), status: whole(entry.status), type: text(entry.type, 40),
    count: 1, first: now, last: now,
  };
}
const sameError = (first, second) => first.kind === second.kind && first.message === second.message && first.source === second.source && first.line === second.line && first.column === second.column;
/** `list` with `entry` in it: the same error again counts up (and is the newest), a new one goes last; the oldest go past the most. */
export function addPageError(list, entry) {
  const at = list.findIndex((other) => sameError(other, entry));
  if (at >= 0) {
    const [same] = list.splice(at, 1);
    list.push({ ...same, count: Math.min(same.count + entry.count, 1e6), last: entry.last, stack: same.stack || entry.stack });
  } else list.push(entry);
  if (list.length > PAGE_ERRORS_MAX) list.splice(0, list.length - PAGE_ERRORS_MAX);
  return list;
}

// ---- kept per tab: in memory while the worker runs, written to storage.session a moment after a change
let tabs = null, loading = null, saveTimer = 0, on = null;
async function load() {
  if (tabs) return tabs;
  loading = loading || chrome.storage.session.get(KEY.PAGE_ERRORS).then((stored) => {
    const kept = stored[KEY.PAGE_ERRORS];
    tabs = tabs || (kept && typeof kept === 'object' ? kept : {});
    return tabs;
  }, () => (tabs = tabs || {}));
  return loading;
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = 0; chrome.storage.session.set({ [KEY.PAGE_ERRORS]: tabs }).catch(() => {}); }, SAVE_DELAY_MILLISECONDS);
}
/** Whether page errors are collected (the dialog's switch), read once while the worker runs. */
export async function pageErrorsOn() {
  if (on === null) {
    const stored = await chrome.storage.local.get(KEY.PAGE_ERRORS_ON).then((values) => values[KEY.PAGE_ERRORS_ON] === true, () => false);
    if (on === null) on = stored; // (turned on or off while it was read: that stands)
  }
  return on;
}
async function record(tabId, url, entries, fresh = false) {
  const all = await load();
  if (fresh || !all[tabId]) all[tabId] = { url: text(url, SOURCE_MAX), items: [] };
  for (const entry of entries) addPageError(all[tabId].items, entry);
  saveSoon();
}

/** What error-relay.js passed on from the tab's top frame (error-hook.js's batch, as JSON). */
export async function notePageErrors(tab, frameUrl, report) {
  if (typeof report !== 'string' || report.length > PAGE_ERRORS_REPORT_MAX || !(await pageErrorsOn())) return false;
  let batch;
  try { batch = JSON.parse(report); } catch { return false; }
  if (!Array.isArray(batch)) return false;
  const now = Date.now();
  const entries = batch.slice(0, BATCH_MAX).map((entry) => cleanPageError(entry && entry.kind === 'network' ? null : entry, now)).filter(Boolean); // (requests: seen here only)
  if (entries.length) await record(tab.id, frameUrl || tab.url, entries);
  return true;
}
/**
 * A tab's request answered (webRequest.onResponseStarted): its page loading anew starts its list again; an error status
 * (400 and over) goes in it.
 */
export async function notePageResponse(details) {
  if (!details || details.tabId < 0 || !(await pageErrorsOn())) return;
  const main = details.type === 'main_frame';
  if (details.statusCode < 400) { if (main) await record(details.tabId, details.url, [], true); return; }
  const entry = cleanPageError({ kind: 'network', message: text(details.statusLine, MESSAGE_MAX).replace(/^HTTP\/[\d.]+\s*/i, '') || String(details.statusCode), source: details.url, status: details.statusCode, type: details.type });
  if (entry) await record(details.tabId, main ? details.url : '', [entry], main);
}
/** A tab's request that failed (webRequest.onErrorOccurred): one the page or the browser gave up on is left out. */
export async function notePageRequestError(details) {
  if (!details || details.tabId < 0 || IGNORED_FAILURES.test(details.error || '') || !(await pageErrorsOn())) return;
  const main = details.type === 'main_frame';
  const entry = cleanPageError({ kind: 'network', message: details.error, source: details.url, type: details.type });
  if (entry) await record(details.tabId, main ? details.url : '', [entry], main);
}
export async function pageErrorsTabRemoved(tabId) {
  const all = await load();
  if (!all[tabId]) return;
  delete all[tabId];
  saveSoon();
}

// ---- turned on and off: the scripts registered for the pages to come, and put into those open
async function registerScripts(wanted) {
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: SCRIPTS.map((script) => script.id) }).catch(() => []);
  if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: registered.map((script) => script.id) }).catch(() => {});
  if (wanted) await chrome.scripting.registerContentScripts(SCRIPTS.map((script) => ({ ...script }))).catch(() => {});
}
async function injectInto(tab) {
  const target = { tabId: tab.id, frameIds: [0] };
  await chrome.scripting.executeScript({ target, files: ['error-relay.js'] }).catch(() => {});
  await chrome.scripting.executeScript({ target, files: ['error-hook.js'], world: 'MAIN' }).catch(() => {});
}
/** Collecting turned on (the scripts in every open page from now on) or off (what was collected forgotten). */
export async function setPageErrorsOn(wanted) {
  on = !!wanted;
  await chrome.storage.local.set({ [KEY.PAGE_ERRORS_ON]: on }).catch(() => {});
  await registerScripts(on);
  if (on) {
    const open = await chrome.tabs.query({}).catch(() => []);
    await Promise.all(open.filter((tab) => INJECTABLE.test(tab.url || '') && !tab.discarded).map(injectInto));
  } else {
    await load();
    tabs = {};
    saveSoon();
  }
  return on;
}
/** As the extension starts or is updated: the scripts registered as the switch says. */
export async function syncPageErrorScripts() {
  on = null;
  await registerScripts(await pageErrorsOn());
}

/**
 * The switcher's questions: { action: 'list' } (whether it collects, and each tab's errors), { action: 'on', on } and
 * { action: 'clear', tabIds? } (none: all).
 */
export async function pageErrorsAction(message) {
  switch (message.action) {
    case 'list': return { ok: true, on: await pageErrorsOn(), tabs: structuredClone(await load()) };
    case 'on': return { ok: true, on: await setPageErrorsOn(message.on === true) };
    case 'clear': {
      const all = await load();
      for (const id of Array.isArray(message.tabIds) ? message.tabIds.filter(Number.isInteger) : Object.keys(all)) if (all[id]) all[id].items = [];
      saveSoon();
      return { ok: true };
    }
    default: return { ok: false };
  }
}
