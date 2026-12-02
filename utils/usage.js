// Time on sites: how the time spent on the active tab is counted, per site, per day and per hour of the day; the
// periods the dashboard shows; the daily limits and focus mode's blocks. background.js counts (it alone writes the
// records), the switcher's dashboard and the "Time’s up" page read them. Nothing here translates: durations and
// dates are written by Intl, in the language asked for.
//
// A day's record is kept in storage.local under 'ud:YYYY-MM-DD' (the local date):
// { s: { [site]: { t: milliseconds, v: visits, h: { [hour]: milliseconds } } }, f: focus milliseconds, r: focus rounds }.
// The list of the days kept is 'usageDays', so the oldest can be removed.

export const USAGE_DAY_PREFIX = 'ud:';
export const MINUTE_MILLISECONDS = 60e3;
export const HOUR_MILLISECONDS = 3600e3;
// The longest stretch one count adds without the background having checked in between (it does every minute): more
// means the computer slept or the background was stopped, and that time isn't counted.
export const USAGE_GAP_MILLISECONDS = 150e3;
// Away from a site longer than this, coming back to it is a new visit.
export const VISIT_GAP_MILLISECONDS = 30 * MINUTE_MILLISECONDS;
export const MORE_MINUTES = 5; // "5 more minutes"
export const WARNING_MILLISECONDS = MINUTE_MILLISECONDS; // the warning before a limit is reached

const pad = (number) => String(number).padStart(2, '0');
/** The local date of `time` (a timestamp or a Date), as 'YYYY-MM-DD'. */
export function dayOf(time) {
  const date = new Date(time);
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}
export const usageDayKey = (day) => USAGE_DAY_PREFIX + day;
/** 'YYYY-MM-DD' as the local midnight it begins at (a Date). */
export function dateOfDay(day) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}
/** The day `count` days after `day` (before, when negative). */
export function addDays(day, count) {
  const date = dateOfDay(day);
  return dayOf(new Date(date.getFullYear(), date.getMonth(), date.getDate() + count));
}

/** A page's site: its host without "www.", for http(s) pages only ('' for any other). */
export function siteOf(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  } catch { return ''; }
}
/** A site as typed ("https://www.YouTube.com/watch", "youtube.com", " *.youtube.com "), cleaned: 'youtube.com', or '' when it isn't one. */
export function cleanSite(text) {
  const typed = (typeof text === 'string' ? text : '').trim().toLowerCase().replace(/^\*\./, '');
  if (!typed) return '';
  const site = siteOf(/^[a-z][a-z0-9+.-]*:\/\//.test(typed) ? typed : 'https://' + typed);
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(site) && site.length <= 253 ? site : '';
}
/** Does a rule ('youtube.com') take in `site` (itself, or one under it: 'm.youtube.com')? */
export const ruleMatches = (site, rule) => !!site && !!rule && (site === rule || site.endsWith('.' + rule));
/** The longest of `rules` that takes in `site` (the most precise), or ''. */
export function matchingRule(site, rules) {
  let best = '';
  for (const rule of rules) if (ruleMatches(site, rule) && rule.length > best.length) best = rule;
  return best;
}

/**
 * The time from `from` to `to`, cut at the local hours it spans: [{ day, hour, milliseconds }]. The hours come from the
 * local clock, so a day the clocks go forward has no 3:00 (Europe), and one they go back counts its repeated hour twice.
 */
export function splitByHour(from, to) {
  const parts = [];
  let time = from;
  while (time < to) {
    const date = new Date(time);
    let next = new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours() + 1).getTime();
    if (next <= time) next = time + HOUR_MILLISECONDS; // (never stuck on a clock change)
    const end = Math.min(next, to);
    parts.push({ day: dayOf(date), hour: date.getHours(), milliseconds: end - time });
    time = end;
  }
  return parts;
}
export const emptyDay = () => ({ s: {} });
const siteRecord = (record, site) => (record.s[site] ||= { t: 0, v: 0, h: {} });
/**
 * Adds the time on `site` from `from` to `to` to the day records (`records`: { [day]: record }, a missing day made),
 * or takes it away again with `sign` -1 (time counted before the user turned out to be away). Returns the days changed.
 */
export function addTime(records, site, from, to, sign = 1) {
  const changed = new Set();
  for (const { day, hour, milliseconds } of splitByHour(from, to)) {
    if (sign < 0 && !(records[day] && records[day].s[site])) continue;
    const record = (records[day] ||= emptyDay());
    const entry = siteRecord(record, site);
    entry.t = Math.max(0, entry.t + sign * milliseconds);
    entry.h[hour] = Math.max(0, (entry.h[hour] || 0) + sign * milliseconds);
    if (!entry.h[hour]) delete entry.h[hour];
    changed.add(day);
  }
  return [...changed];
}
/** A visit to `site` at `time` (it became the active tab). Returns its day. */
export function addVisit(records, site, time) {
  const day = dayOf(time);
  siteRecord((records[day] ||= emptyDay()), site).v += 1;
  return day;
}
/** Focus time from `from` to `to`, on the days it spans (`round`: one more focus session completed, on the last). */
export function addFocus(records, from, to, round = false) {
  const changed = new Set();
  for (const { day, milliseconds } of splitByHour(from, to)) {
    const record = (records[day] ||= emptyDay());
    record.f = (record.f || 0) + milliseconds;
    changed.add(day);
  }
  if (round) {
    const day = dayOf(Math.max(from, to - 1));
    const record = (records[day] ||= emptyDay());
    record.r = (record.r || 0) + 1;
    changed.add(day);
  }
  return [...changed];
}
/** The days of `days` older than the `keep` days up to `today` (today included): those to remove. */
export function daysToRemove(days, keep, today) {
  const oldest = addDays(today, -(keep - 1));
  return days.filter((day) => day < oldest);
}

/**
 * The stretch of an open segment (the time on the active site not counted yet) to count now: { from, to }.
 * `segment.start`: where its uncounted time begins; `segment.last`: when the background last saw it open. Past
 * `last` + USAGE_GAP_MILLISECONDS nothing counts (the computer slept). `cutAt`: the user has been away since then.
 */
export function segmentSpan(segment, now, cutAt = Infinity) {
  const from = segment.start;
  const to = Math.max(from, Math.min(now, segment.last + USAGE_GAP_MILLISECONDS, cutAt));
  return { from, to };
}
/** Is opening `site` now a new visit, after the segment that last ended (`previous`: { site, endedAt })? */
export const isNewVisit = (site, previous, now) => !previous || previous.site !== site || now - (previous.endedAt || 0) >= VISIT_GAP_MILLISECONDS;

// ---- the periods the dashboard shows
// The day weeks start on (0 Sunday … 6 Saturday): the setting, or the language's region's ('auto').
const SUNDAY_REGIONS = new Set(['US', 'CA', 'MX', 'BR', 'JP', 'KR', 'TW', 'HK', 'IL', 'PH', 'IN', 'ZA', 'AU', 'SA', 'PE', 'CO', 'VE', 'AR', 'GT', 'HN', 'PA', 'PR', 'DO', 'TH', 'ID', 'KE', 'ET', 'ZW', 'PK', 'BD', 'NP', 'MO', 'SG']);
const WEEK_STARTS = { sunday: 0, monday: 1, saturday: 6 };
export function weekStartOf(setting, language) {
  if (setting in WEEK_STARTS) return WEEK_STARTS[setting];
  try {
    const locale = new Intl.Locale(language || 'en-US').maximize();
    const info = typeof locale.getWeekInfo === 'function' ? locale.getWeekInfo() : locale.weekInfo;
    if (info && info.firstDay) return info.firstDay % 7;
    return SUNDAY_REGIONS.has(locale.region) ? 0 : 1;
  } catch { return 1; }
}
export const RANGES = ['today', 'yesterday', 'week', 'month'];
/**
 * A period, from `now`: { days (every day of it, in order: a week's or a month's later days too), elapsed (the days of
 * it up to today), previous (the days of the period before, as many as have passed of this one), previousHours (for
 * today: yesterday up to this hour) }. `weekStart`: 0 Sunday … 6 Saturday.
 */
export function periodOf(range, now = Date.now(), weekStart = 1) {
  const today = dayOf(now);
  if (range === 'yesterday') { const day = addDays(today, -1); return { days: [day], elapsed: [day], previous: [addDays(day, -1)] }; }
  if (range === 'week') {
    const back = (dateOfDay(today).getDay() - weekStart + 7) % 7;
    const first = addDays(today, -back);
    const days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
    return { days, elapsed: days.slice(0, back + 1), previous: days.slice(0, back + 1).map((day) => addDays(day, -7)) };
  }
  if (range === 'month') {
    const date = dateOfDay(today);
    const length = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    const days = Array.from({ length }, (_, i) => dayOf(new Date(date.getFullYear(), date.getMonth(), i + 1)));
    const previousLength = new Date(date.getFullYear(), date.getMonth(), 0).getDate();
    const previous = Array.from({ length: Math.min(date.getDate(), previousLength) }, (_, i) => dayOf(new Date(date.getFullYear(), date.getMonth() - 1, i + 1)));
    return { days, elapsed: days.slice(0, date.getDate()), previous };
  }
  return { days: [today], elapsed: [today], previous: [addDays(today, -1)], previousHours: new Date(now).getHours() + 1 };
}
const isHidden = (site, hidden) => hidden.some((rule) => ruleMatches(site, rule));
/**
 * What `records` ({ [day]: record }) add up to over `days`, without the `hidden` sites: { total, sites: [{ site, time,
 * visits }] (most time first), hours: 24 numbers, perDay: { [day]: milliseconds }, focus, rounds }. `hours`: only the
 * hours before it, on each day.
 */
export function summarize(records, days, { hidden = [], hours = 24, site: only = '' } = {}) {
  const bySite = new Map();
  const hourTotals = new Array(24).fill(0);
  const perDay = {};
  let total = 0, focus = 0, rounds = 0;
  for (const day of days) {
    const record = records[day];
    perDay[day] = 0;
    if (!record) continue;
    focus += record.f || 0;
    rounds += record.r || 0;
    for (const [site, entry] of Object.entries(record.s || {})) {
      if (only ? site !== only : isHidden(site, hidden)) continue;
      let time = 0;
      for (const [hour, milliseconds] of Object.entries(entry.h || {})) {
        if (Number(hour) >= hours) continue;
        hourTotals[Number(hour)] += milliseconds;
        time += milliseconds;
      }
      if (!time && !entry.v) continue;
      const sum = bySite.get(site) || { site, time: 0, visits: 0 };
      sum.time += time;
      sum.visits += entry.v || 0;
      bySite.set(site, sum);
      perDay[day] += time;
      total += time;
    }
  }
  const sites = [...bySite.values()].filter((sum) => sum.time > 0 || sum.visits > 0).sort((first, second) => second.time - first.time || second.visits - first.visits || first.site.localeCompare(second.site));
  return { total, sites, hours: hourTotals, perDay, focus, rounds };
}

// ---- daily limits ({ [rule]: { minutes, days: weekdays (0 Sunday … 6 Saturday; empty: every day) } })
/** The limit on `site` on `weekday`: { rule, minutes } (the most precise rule), or null. */
export function limitFor(site, limits, weekday) {
  const rules = Object.keys(limits || {}).filter((rule) => {
    const limit = limits[rule];
    return limit && limit.minutes > 0 && (!limit.days || !limit.days.length || limit.days.includes(weekday));
  });
  const rule = matchingRule(site, rules);
  return rule ? { rule, minutes: limits[rule].minutes } : null;
}
/** The time a rule's sites had on a day (its record). */
export function ruleTime(record, rule) {
  let time = 0;
  for (const [site, entry] of Object.entries((record && record.s) || {})) if (ruleMatches(site, rule)) time += entry.t || 0;
  return time;
}
/** Today's limit state ({ day, more: { [rule]: times "5 more minutes" was taken }, ignore: [rules] }), new each day. */
export const limitDayOf = (stored, today) => (stored && stored.day === today ? { day: today, more: { ...(stored.more || {}) }, ignore: [...(stored.ignore || [])] } : { day: today, more: {}, ignore: [] });
/**
 * Where `site` stands against its limit today: { rule, minutes, allowed, used, left } (milliseconds), or null (no
 * limit today, or it is ignored today). `record`: today's; `limitDay`: today's limit state.
 */
export function limitStatus(site, { limits, record, limitDay, weekday }) {
  const limit = limitFor(site, limits, weekday);
  if (!limit || (limitDay && limitDay.ignore.includes(limit.rule))) return null;
  const allowed = (limit.minutes + MORE_MINUTES * ((limitDay && limitDay.more[limit.rule]) || 0)) * MINUTE_MILLISECONDS;
  const used = ruleTime(record, limit.rule);
  return { ...limit, allowed, used, left: Math.max(0, allowed - used) };
}

// ---- focus mode ({ phase: 'focus' | 'break', start, end, round, rounds, focusMinutes, breakMinutes })
export const isFocusing = (focus, now = Date.now()) => !!focus && focus.phase === 'focus' && now < focus.end;
/** Does focus mode block `site` now (a focus phase running, and the site on the list)? */
export const focusBlocks = (site, focus, sites, now = Date.now()) => isFocusing(focus, now) && !!matchingRule(site, sites || []);
/** The phase after `focus` ends at `now`: its break (when breaks are on), the next round's focus, or null (all done). */
export function nextPhase(focus, now) {
  if (focus.phase === 'focus' && focus.breakMinutes > 0) return { ...focus, phase: 'break', start: now, end: now + focus.breakMinutes * MINUTE_MILLISECONDS };
  return focus.round < focus.rounds ? { ...focus, phase: 'focus', round: focus.round + 1, start: now, end: now + focus.focusMinutes * MINUTE_MILLISECONDS } : null;
}
/** The whole minutes left of a phase, rounded up (what the toolbar badge shows). */
export const minutesLeft = (focus, now = Date.now()) => Math.max(0, Math.ceil((focus.end - now) / MINUTE_MILLISECONDS));

// ---- writing it
/** A duration as "1h 05m"-like text in `language` (Intl's narrow units): "45s", "12m", "1h 5m", "26h". */
export function formatDuration(milliseconds, language) {
  const unit = (value, name) => new Intl.NumberFormat(language, { style: 'unit', unit: name, unitDisplay: 'narrow' }).format(value);
  if (milliseconds < MINUTE_MILLISECONDS) return unit(Math.round(milliseconds / 1000), 'second');
  const minutes = Math.round(milliseconds / MINUTE_MILLISECONDS);
  if (minutes < 60) return unit(minutes, 'minute');
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return rest ? unit(hours, 'hour') + ' ' + unit(rest, 'minute') : unit(hours, 'hour');
}
/** "12:04"-like: the minutes and seconds left (a countdown). */
export function formatClock(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return Math.floor(seconds / 60) + ':' + pad(seconds % 60);
}
