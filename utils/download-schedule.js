// The download manager's plan (utils/download-planner.js keeps it, download-list.js shows and edits it): downloads that start
// later (at a date and time), again and again (every day, or on some days of the week, at a time), or as soon as one of the
// slots the queue allows is free; only while the computer is idle if asked; and, Settings say so, only inside the hours
// chosen (22:00–07:00: overnight). Pure: what is due, what starts now, when to look again. The times are the computer's own
// (a day that is 23 or 25 hours long, as the clocks change, keeps its "at 08:30").

export const PLAN_REPEATS = Object.freeze(['once', 'daily', 'weekly']);
export const PLAN_MAX = 200;
const WEB_URL = /^(https?|ftp):\/\//i;
const DAY_MINUTES = 24 * 60;

/** 'HH:MM' as minutes after midnight (-1 when it isn't a time). */
export function minutesOf(time) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(time || '').trim());
  if (!match) return -1;
  const hours = Number(match[1]), minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : -1;
}
const two = (number) => String(number).padStart(2, '0');
/** A time of day ('HH:MM') of a moment (ms). */
export const timeOfDay = (time) => { const date = new Date(time); return `${two(date.getHours())}:${two(date.getMinutes())}`; };
/** A time as a datetime-local field's value ("2024-05-01T09:30", local time). */
export const localMinute = (time) => { const date = new Date(time); return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${timeOfDay(time)}`; };

/** One planned download, each field checked (null when it has no address a download can start from). */
export function cleanEntry(raw, index = 0) {
  if (!raw || typeof raw !== 'object' || typeof raw.url !== 'string' || !WEB_URL.test(raw.url) || raw.url.length > 4000) return null;
  const repeat = PLAN_REPEATS.includes(raw.repeat) ? raw.repeat : 'once';
  const time = minutesOf(raw.time) >= 0 ? raw.time.trim().padStart(5, '0') : '';
  const days = Array.isArray(raw.days) ? [...new Set(raw.days.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort() : [];
  const number = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.round(Number(value)) : 0);
  if (repeat !== 'once' && !time) return null;
  if (repeat === 'weekly' && !days.length) return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 40) : `plan-${index}`, url: raw.url,
    filename: typeof raw.filename === 'string' ? raw.filename.slice(0, 300) : '', referrer: typeof raw.referrer === 'string' && WEB_URL.test(raw.referrer) ? raw.referrer.slice(0, 2000) : '',
    turbo: raw.turbo === true, idle: raw.idle === true, enabled: raw.enabled !== false, repeat, at: number(raw.at), time, days,
    nextRun: number(raw.nextRun), queued: raw.queued === true, created: number(raw.created), runs: number(raw.runs), lastRun: number(raw.lastRun),
    lastError: typeof raw.lastError === 'string' ? raw.lastError.slice(0, 100) : '',
  };
}
/** The plan as kept (KEY.DOWNLOAD_PLAN's `entries`), each entry valid, no id twice. */
export function cleanPlan(raw) {
  const list = raw && Array.isArray(raw.entries) ? raw.entries : Array.isArray(raw) ? raw : [];
  const seen = new Set();
  return list.map(cleanEntry).filter((entry) => entry && !seen.has(entry.id) && seen.add(entry.id)).slice(0, PLAN_MAX);
}

/**
 * When it is to start next, after `after` (ms): a single one at its time (or at once: `after`); a daily one at its time on
 * the first day it is still to come; a weekly one so on its days only.
 */
export function nextOccurrence(entry, after) {
  if (entry.repeat === 'once') return entry.at || after;
  const minutes = minutesOf(entry.time);
  if (minutes < 0) return 0;
  const start = new Date(after);
  for (let day = 0; day <= 8; day++) {
    const candidate = new Date(start.getFullYear(), start.getMonth(), start.getDate() + day, Math.floor(minutes / 60), minutes % 60, 0, 0);
    if (candidate.getTime() <= after) continue;
    if (entry.repeat === 'weekly' && !entry.days.includes(candidate.getDay())) continue;
    return candidate.getTime();
  }
  return 0;
}

/** Whether `time` (ms) is inside the hours from `from` to `to` ('HH:MM'; past midnight when `to` comes first; the same: always). */
export function inWindow(time, from, to) {
  const start = minutesOf(from), end = minutesOf(to);
  if (start < 0 || end < 0 || start === end) return true;
  const date = new Date(time), now = date.getHours() * 60 + date.getMinutes();
  return start < end ? now >= start && now < end : now >= start || now < end;
}
/** When the hours from `from` to `to` begin next, at `time` or after it (`time` itself when they have begun). */
export function windowOpens(time, from, to) {
  if (inWindow(time, from, to)) return time;
  const start = minutesOf(from), date = new Date(time);
  for (let day = 0; day <= 1; day++) {
    const candidate = new Date(date.getFullYear(), date.getMonth(), date.getDate() + day, Math.floor(start / 60), start % 60, 0, 0).getTime();
    if (candidate > time) return candidate;
  }
  return time + DAY_MINUTES * 60000;
}

/** A new entry's first start: { nextRun } for cleanEntry's fields (`now`: ms). */
export const firstRun = (entry, now) => (entry.repeat === 'once' ? Math.max(entry.at || now, 0) : nextOccurrence(entry, now));

/**
 * One look at the plan at `now`: those due join the queue; while the hours allow (`window`: { from, to } or null) and slots
 * are free (`free`: how many more may start), the queue's first start (those asked to wait for an idle computer only while
 * `idle`). Answers { entries (the plan after it: one-time entries that start leave it, repeating ones wait for their next
 * time), start (the entries to start now, as they were), wake (when to look again: ms, 0 never) }.
 */
export function planStep(entries, { now, free = Infinity, window = null, idle = true }) {
  let list = entries.map((entry) => (entry.enabled && !entry.queued && entry.nextRun && entry.nextRun <= now ? { ...entry, queued: true } : entry));
  const open = !window || inWindow(now, window.from, window.to);
  const start = [];
  if (open) {
    const waiting = list.filter((entry) => entry.enabled && entry.queued && (idle || !entry.idle)).sort((first, second) => first.nextRun - second.nextRun || first.created - second.created);
    for (const entry of waiting.slice(0, Math.max(0, free))) start.push(entry);
    const started = new Set(start.map((entry) => entry.id));
    list = list.flatMap((entry) => {
      if (!started.has(entry.id)) return [entry];
      if (entry.repeat === 'once') return [];
      return [{ ...entry, queued: false, nextRun: nextOccurrence(entry, now), runs: entry.runs + 1, lastRun: now, lastError: '' }];
    });
  }
  const times = list.filter((entry) => entry.enabled && !entry.queued && entry.nextRun > now).map((entry) => entry.nextRun);
  if (!open && list.some((entry) => entry.enabled && entry.queued)) times.push(windowOpens(now, window.from, window.to));
  return { entries: list, start, wake: times.length ? Math.min(...times) : 0 };
}
