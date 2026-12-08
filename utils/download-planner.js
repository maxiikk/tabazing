// The download page's plan, the background's side (background.js wires it in): downloads that start at a date and time,
// every day or on some days of the week (a file fetched again each morning), or as soon as the queue lets them (at most as
// many at once as Settings say, and, if Settings say so, only inside the hours chosen: overnight). An alarm wakes it for
// the next one (chrome.alarms outlives the service worker and the browser's restarts; one missed while the browser was
// closed starts as it opens). What to do is utils/download-schedule.js's; this keeps the plan (KEY.DOWNLOAD_PLAN), starts
// what is due, and does what the download page asks.
import { KEY, DOWNLOAD_PLAN_ALARM } from './constants.js';
import { cleanPlan, cleanEntry, planStep, firstRun, nextOccurrence, PLAN_MAX } from './download-schedule.js';

const IDLE_SECONDS = 120;

let hooks = { preferences: async () => ({}), start: async () => ({ ok: false }), running: async () => 0, event() {} };
let ticking = null;

export async function readPlan() {
  const stored = (await chrome.storage.local.get(KEY.DOWNLOAD_PLAN).catch(() => ({})))[KEY.DOWNLOAD_PLAN];
  return cleanPlan(stored);
}
const savePlan = (entries) => chrome.storage.local.set({ [KEY.DOWNLOAD_PLAN]: { entries } }).catch(() => {});

async function idleNow() {
  if (!chrome.idle || !chrome.idle.queryState) return true;
  const state = await chrome.idle.queryState(IDLE_SECONDS).catch(() => 'active');
  return state !== 'active';
}

/** One look at the plan: what is due starts while the queue has room (and the hours allow); the alarm is set for the next. */
export function planTick() {
  ticking ||= (async () => {
    try {
      const preferences = await hooks.preferences();
      const entries = await readPlan();
      const limit = preferences.downloadQueueLimit || 0;
      const free = limit ? Math.max(0, limit - (await hooks.running())) : Infinity;
      const now = Date.now();
      const window = preferences.downloadWindow ? { from: preferences.downloadWindowFrom, to: preferences.downloadWindowTo } : null;
      const step = planStep(entries, { now, free, window, idle: await idleNow() });
      await savePlan(step.entries);
      for (const entry of step.start) await startEntry(entry);
      if (step.wake) chrome.alarms.create(DOWNLOAD_PLAN_ALARM, { when: Math.max(step.wake, Date.now() + 1000) });
      else await chrome.alarms.clear(DOWNLOAD_PLAN_ALARM).catch(() => {});
    } catch {} finally { ticking = null; }
  })();
  return ticking;
}
async function startEntry(entry) {
  let result = { ok: false };
  try { result = await hooks.start(entry); } catch {}
  if (result && result.ok) return;
  const entries = await readPlan();
  const kept = entries.find((candidate) => candidate.id === entry.id);
  if (kept) { kept.lastError = 'start'; await savePlan(entries); }
  hooks.event('failed', { id: `plan:${entry.id}`, name: entry.filename || entry.url, own: true });
}

/**
 * The download page's plan buttons: 'plan-add' ({ entry }: a new one; a single one without a time starts as soon as the
 * queue lets it), 'plan-update' ({ id, entry }), 'plan-remove' ({ id }), 'plan-start' ({ id }: now, whatever the hours and
 * the queue say), 'plan-pause' ({ id, paused }). Answers { ok, id? }.
 */
export async function planAction(message) {
  let entries = await readPlan();
  const now = Date.now();
  const index = entries.findIndex((entry) => entry.id === message.id);
  if (message.action === 'plan-add') {
    if (entries.length >= PLAN_MAX) return { ok: false };
    const entry = cleanEntry({ ...message.entry, id: `p${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, created: now, enabled: true, queued: false }, entries.length);
    if (!entry) return { ok: false };
    entry.nextRun = firstRun(entry, now);
    if (!entry.nextRun) return { ok: false };
    entries.push(entry);
    await savePlan(entries);
    if (entry.nextRun > now + 1000) hooks.event('scheduled', { id: `plan:${entry.id}`, name: entry.filename || entry.url, own: true, at: entry.nextRun });
    await planTick();
    return { ok: true, id: entry.id };
  }
  if (index < 0) return { ok: false };
  if (message.action === 'plan-update') {
    const entry = cleanEntry({ ...entries[index], ...message.entry, id: entries[index].id, created: entries[index].created, queued: false });
    if (!entry) return { ok: false };
    entry.nextRun = firstRun(entry, now);
    entries[index] = entry;
  } else if (message.action === 'plan-remove') entries.splice(index, 1);
  else if (message.action === 'plan-pause') {
    const entry = entries[index];
    entry.enabled = !message.paused;
    if (entry.enabled && entry.repeat !== 'once' && entry.nextRun < now) entry.nextRun = nextOccurrence(entry, now);
  } else if (message.action === 'plan-start') {
    const entry = entries[index];
    await savePlan(entries.flatMap((candidate) => (candidate.id !== entry.id ? [candidate] : entry.repeat === 'once' ? []
      : [{ ...candidate, queued: false, runs: candidate.runs + 1, lastRun: now, nextRun: nextOccurrence(candidate, now) }])));
    await startEntry(entry);
    await planTick();
    return { ok: true };
  } else return { ok: false };
  await savePlan(entries);
  await planTick();
  return { ok: true };
}

/**
 * Starts it: `preferences()`, `start(entry)` (downloads it: { ok }), `running()` (how many of the browser's and turbo's
 * downloads run now), `event(kind, details)` (background.js may say so on the page).
 */
export function watchPlan(options) {
  hooks = { ...hooks, ...options };
}
