// Live reload (a page tool), the background's part: which tabs reload by themselves, and how. Kept in storage.session
// (KEY.LIVE_RELOADS: { [tabId]: { mode, seconds, scope, since } }), as this worker may be stopped meanwhile. live-reload.js runs
// in the page: it watches the page's own files ('files': a style sheet changed comes in on its own, anything else reloads the
// page) or reloads it every few seconds ('interval'). Each time the page loads again it is run in it again (liveReloadTabUpdated),
// until it is stopped, the tab goes to another site, or closes.
import { KEY } from './constants.js';

export const LIVE_RELOAD_MODES = Object.freeze(['files', 'interval']);
export const LIVE_RELOAD_SECONDS = Object.freeze([2, 5, 10, 30, 60, 300]);

/** What a page's address is watched as: its origin (a web page), or itself without its hash (a file); '' when it can't be. */
export function liveReloadScope(url) {
  try {
    const parsed = new URL(url);
    if (/^https?:$/.test(parsed.protocol)) return parsed.origin;
    if (parsed.protocol === 'file:') return 'file://' + parsed.pathname;
  } catch {}
  return '';
}
/** `value` as a tab's options: { mode, seconds } (files can't be watched on a file: page: it reloads every few seconds). */
export function cleanLiveReload(value, url = '') {
  const given = value && typeof value === 'object' ? value : {};
  const file = /^file:/i.test(url);
  const mode = !file && LIVE_RELOAD_MODES.includes(given.mode) ? given.mode : file ? 'interval' : 'files';
  const seconds = LIVE_RELOAD_SECONDS.includes(given.seconds) ? given.seconds : 5;
  return { mode, seconds };
}

let queue = Promise.resolve();
const inTurn = (task) => { const run = queue.then(task); queue = run.catch(() => {}); return run; };
export async function readLiveReloads() {
  const stored = (await chrome.storage.session.get(KEY.LIVE_RELOADS).catch(() => ({})))[KEY.LIVE_RELOADS];
  return stored && typeof stored === 'object' ? stored : {};
}
const writeLiveReloads = (reloads) => (Object.keys(reloads).length ? chrome.storage.session.set({ [KEY.LIVE_RELOADS]: reloads }) : chrome.storage.session.remove(KEY.LIVE_RELOADS)).catch(() => {});

// Runs in the page: the script is there (files: live-reload.js), started or stopped.
function startInPage(options) { if (window.__tabazingLiveReload) window.__tabazingLiveReload.start(options); }
function stopInPage() { if (window.__tabazingLiveReload) window.__tabazingLiveReload.stop(); }
async function runInPage(tabId, options) {
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['utils/page-tool-ui.js', 'live-reload.js'] });
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: startInPage, args: [options] });
}

/**
 * Live reload on `tab`, as `options` say ({ mode, seconds }); `texts()`: what the page shows, in its language (the
 * background's to translate). Resolves to whether it runs.
 */
export function startLiveReload(tab, options, texts) {
  return inTurn(async () => {
    const scope = liveReloadScope(tab.url);
    if (!scope) return false;
    const { mode, seconds } = cleanLiveReload(options, tab.url);
    try { await runInPage(tab.id, { mode, seconds, ...(await texts()) }); } catch { return false; }
    const reloads = await readLiveReloads();
    reloads[tab.id] = { mode, seconds, scope, since: Date.now() };
    await writeLiveReloads(reloads);
    return true;
  });
}
/** Live reload off on these tabs (all of them: none given). */
export function stopLiveReload(tabIds = null) {
  return inTurn(async () => {
    const reloads = await readLiveReloads();
    const ids = (tabIds || Object.keys(reloads)).map(Number).filter((id) => reloads[id]);
    for (const id of ids) {
      delete reloads[id];
      chrome.scripting.executeScript({ target: { tabId: id, frameIds: [0] }, func: stopInPage }).catch(() => {});
    }
    await writeLiveReloads(reloads);
    return ids.length;
  });
}
/** A tab loaded a page: still on the site, live reload goes on in it; elsewhere, it is over. */
export function liveReloadTabUpdated(tabId, changes, tab, texts) {
  if (changes.status !== 'complete' && !changes.url) return Promise.resolve();
  return inTurn(async () => {
    const reloads = await readLiveReloads(), record = reloads[tabId];
    if (!record) return;
    if (liveReloadScope(tab.url) !== record.scope) { delete reloads[tabId]; await writeLiveReloads(reloads); return; }
    if (changes.status === 'complete') await runInPage(tabId, { mode: record.mode, seconds: record.seconds, ...(await texts()) }).catch(() => {});
  });
}
export function liveReloadTabRemoved(tabId) {
  return inTurn(async () => {
    const reloads = await readLiveReloads();
    if (!reloads[tabId]) return;
    delete reloads[tabId];
    await writeLiveReloads(reloads);
  });
}
