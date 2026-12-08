// Auto-resume (Settings -> Downloads -> Resume): a download the network broke (or the browser's closing, or its crash) goes
// on by itself where the server allows it (the browser's downloads.resume), after a wait that grows with each try (2 s, 4 s,
// 8 s... with some randomness, up to 5 minutes) for as many tries as Settings say; while the computer is offline it waits,
// and everything waiting goes on the moment the connection is back. What it looks after is kept (KEY.DOWNLOAD_RETRIES), so
// it carries on after the service worker stops and the browser restarts; as the browser starts, the downloads it
// interrupted itself are taken up again. One the server can't resume is left to you: its note offers to start it over.
import { KEY, DOWNLOAD_RETRY_ALARM } from './constants.js';
import { backoffDelay } from './download-boost.js';
import { downloadsAction } from './download-watch.js';

const RESUMABLE = /^(NETWORK_|SERVER_FAILED|SERVER_UNREACHABLE|SERVER_CONTENT_LENGTH_MISMATCH|FILE_TRANSIENT_ERROR|CRASH|USER_SHUTDOWN)/;
const SHORT_MILLISECONDS = 30000; // (an alarm can't come sooner than half a minute: shorter waits use a timer as well)
const OFFLINE_MILLISECONDS = 30000;
const STARTUP_DAYS = 3;

let hooks = { preferences: async () => ({}), event() {} };
let retries = null;
let timer = 0;
const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;

async function readRetries() {
  if (retries) return retries;
  const stored = (await chrome.storage.local.get(KEY.DOWNLOAD_RETRIES).catch(() => ({})))[KEY.DOWNLOAD_RETRIES];
  retries = stored && typeof stored === 'object' ? stored : {};
  return retries;
}
const saveRetries = () => chrome.storage.local.set({ [KEY.DOWNLOAD_RETRIES]: retries || {} }).catch(() => {});

/** Whether a download that stopped with this error may go on by itself. */
export const resumableError = (error) => RESUMABLE.test(String(error || ''));

// The next try: an alarm (it outlives the worker), and a timer as well when it is sooner than an alarm can be.
async function schedule() {
  clearTimeout(timer);
  const times = Object.values(retries || {}).map((entry) => entry.at).filter((at) => at > 0);
  if (!times.length) { await chrome.alarms.clear(DOWNLOAD_RETRY_ALARM).catch(() => {}); return; }
  const at = Math.min(...times);
  chrome.alarms.create(DOWNLOAD_RETRY_ALARM, { when: Math.max(Date.now() + 1000, at) });
  if (at - Date.now() < SHORT_MILLISECONDS) timer = setTimeout(() => { resumeDue().catch(() => {}); }, Math.max(0, at - Date.now()));
}

/** downloads.onChanged: one interrupted is looked after (or left, when it can't or shouldn't go on); one finished is forgotten. */
export async function resumeChanged(delta) {
  const now = delta && delta.state && delta.state.current;
  if (now !== 'interrupted' && now !== 'complete') return;
  await readRetries();
  const key = String(delta.id);
  if (now === 'complete') {
    if (retries[key]) { delete retries[key]; await saveRetries(); await schedule(); }
    return;
  }
  const [item] = await chrome.downloads.search({ id: delta.id }).catch(() => []);
  if (item) await lookAfter(item);
}
async function lookAfter(item, { startup = false } = {}) {
  const key = String(item.id);
  const preferences = await hooks.preferences();
  const entry = retries[key] || { attempts: 0, at: 0, error: '' };
  const give = async (kind) => {
    if (retries[key]) { delete retries[key]; await saveRetries(); await schedule(); }
    hooks.event(kind, item);
  };
  if (item.error === 'USER_CANCELED') return give('cancelled');
  if (!preferences.downloadAutoResume || !resumableError(item.error)) return give('failed');
  if (!item.canResume) return give('failed');
  if (entry.attempts >= (preferences.downloadRetryLimit || 5)) return give('failed');
  entry.attempts++;
  entry.error = item.error || '';
  entry.at = Date.now() + (startup ? 3000 : backoffDelay(entry.attempts, { base: 2000, max: 5 * 60 * 1000 }));
  retries[key] = entry;
  await saveRetries();
  await schedule();
  hooks.event('interrupted', { ...item, retryAt: entry.at, attempts: entry.attempts });
}

/** The alarm or the timer (`all`: the connection is back, everything waiting goes now): those due are resumed. */
export async function resumeDue({ all = false } = {}) {
  await readRetries();
  const time = Date.now();
  let changed = false;
  for (const [key, entry] of Object.entries(retries)) {
    if (!all && entry.at > time) continue;
    if (!online()) { entry.at = time + OFFLINE_MILLISECONDS; changed = true; continue; } // (offline: waits, the try not counted)
    const [item] = await chrome.downloads.search({ id: Number(key) }).catch(() => []);
    if (!item || item.state !== 'interrupted') { delete retries[key]; changed = true; continue; }
    entry.at = 0;
    changed = true;
    const answer = await downloadsAction({ action: 'retry', id: item.id }).catch(() => ({ ok: false }));
    if (answer.ok) {
      if (answer.id !== item.id) delete retries[key]; // (the browser wouldn't resume it: started again, a new download)
      hooks.event('resumed', item);
    } else {
      await saveRetries();
      await lookAfter({ ...item, canResume: false });
    }
  }
  if (changed) await saveRetries();
  await schedule();
}

/** The browser started: the downloads it interrupted as it closed (or crashed), and those that broke lately, go on. */
export async function resumeOnStartup() {
  await readRetries();
  if (!(await hooks.preferences()).downloadAutoResume) return;
  const since = new Date(Date.now() - STARTUP_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const items = await chrome.downloads.search({ state: 'interrupted', startedAfter: since }).catch(() => []);
  for (const item of items) if (item.canResume && resumableError(item.error) && !retries[String(item.id)]) await lookAfter(item, { startup: true });
  await schedule();
}

/** "Try the failed again": each failed one (not cancelled) is resumed where it can be, else downloaded again. → how many. */
export async function retryFailed() {
  let count = 0;
  for (const item of await chrome.downloads.search({ state: 'interrupted' }).catch(() => [])) {
    if (item.error === 'USER_CANCELED') continue;
    if ((await downloadsAction({ action: 'retry', id: item.id })).ok) count++;
  }
  return count;
}

/** Starts it: `preferences()`, `event(kind, item)` ('interrupted' | 'resumed' | 'failed' | 'cancelled'; background.js may say so on the page). */
export function watchResume(options) {
  hooks = { ...hooks, ...options };
}
