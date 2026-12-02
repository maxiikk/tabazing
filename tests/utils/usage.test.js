// utils/usage.js: how the time on sites is counted (per day and hour, across midnight and the clock changes), the
// dashboard's periods and sums, the daily limits and focus mode's phases.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  siteOf, cleanSite, ruleMatches, matchingRule, splitByHour, addTime, addVisit, addFocus, daysToRemove, segmentSpan, isNewVisit,
  weekStartOf, periodOf, summarize, limitFor, ruleTime, limitDayOf, limitStatus, focusBlocks, nextPhase, minutesLeft,
  formatDuration, formatClock, dayOf, addDays, USAGE_GAP_MILLISECONDS, VISIT_GAP_MILLISECONDS,
} from '../../utils/usage.js';

const MINUTE = 60e3, HOUR = 3600e3;
// Athens: the clocks go forward on 29 March 2026 (03:00 → 04:00) and back on 25 October 2026 (04:00 → 03:00).
let savedZone;
beforeAll(() => { savedZone = process.env.TZ; process.env.TZ = 'Europe/Athens'; });
afterAll(() => { if (savedZone === undefined) delete process.env.TZ; else process.env.TZ = savedZone; });
const at = (month, day, hour, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime();

describe('sites', () => {
  it('a page’s site is its host without www., for web pages only', () => {
    expect(siteOf('https://www.YouTube.com/watch?v=1')).toBe('youtube.com');
    expect(siteOf('http://m.example.org:8080/x')).toBe('m.example.org');
    expect(siteOf('chrome://settings')).toBe('');
    expect(siteOf('chrome-extension://abc/markup/switcher.html')).toBe('');
    expect(siteOf('file:///C:/a.html')).toBe('');
    expect(siteOf('not a url')).toBe('');
  });
  it('a typed site is cleaned, or refused', () => {
    expect(cleanSite(' https://www.Reddit.com/r/x ')).toBe('reddit.com');
    expect(cleanSite('*.twitter.com')).toBe('twitter.com');
    expect(cleanSite('news.ycombinator.com')).toBe('news.ycombinator.com');
    expect(cleanSite('')).toBe('');
    expect(cleanSite('two words')).toBe('');
  });
  it('a rule takes in its site and the ones under it, the most precise rule wins', () => {
    expect(ruleMatches('m.youtube.com', 'youtube.com')).toBe(true);
    expect(ruleMatches('notyoutube.com', 'youtube.com')).toBe(false);
    expect(matchingRule('music.youtube.com', ['youtube.com', 'music.youtube.com'])).toBe('music.youtube.com');
    expect(matchingRule('example.com', ['youtube.com'])).toBe('');
  });
});

describe('counting', () => {
  it('splits time at the hours and at midnight', () => {
    expect(splitByHour(at(3, 10, 22, 50), at(3, 11, 0, 10))).toEqual([
      { day: '2026-03-10', hour: 22, milliseconds: 10 * MINUTE },
      { day: '2026-03-10', hour: 23, milliseconds: HOUR },
      { day: '2026-03-11', hour: 0, milliseconds: 10 * MINUTE },
    ]);
  });
  it('the day the clocks go forward has no 3:00', () => {
    const parts = splitByHour(at(3, 29, 2, 30), at(3, 29, 2, 30) + HOUR);
    expect(parts).toEqual([{ day: '2026-03-29', hour: 2, milliseconds: 30 * MINUTE }, { day: '2026-03-29', hour: 4, milliseconds: 30 * MINUTE }]);
  });
  it('the day the clocks go back counts its repeated hour twice', () => {
    const start = at(10, 25, 2, 30); // 02:30 summer time; 03:00–04:00 then happens twice
    const parts = splitByHour(start, start + 3 * HOUR);
    expect(parts.reduce((sum, part) => sum + part.milliseconds, 0)).toBe(3 * HOUR);
    expect(parts.filter((part) => part.hour === 3).reduce((sum, part) => sum + part.milliseconds, 0)).toBe(2 * HOUR);
    expect(new Set(parts.map((part) => part.day))).toEqual(new Set(['2026-10-25']));
  });
  it('adds time and visits to the days and hours, and takes time back', () => {
    const records = {};
    expect(addTime(records, 'a.com', at(5, 1, 23, 30), at(5, 2, 0, 30)).sort()).toEqual(['2026-05-01', '2026-05-02']);
    addVisit(records, 'a.com', at(5, 2, 0, 0));
    expect(records['2026-05-01'].s['a.com']).toEqual({ t: 30 * MINUTE, v: 0, h: { 23: 30 * MINUTE } });
    expect(records['2026-05-02'].s['a.com']).toEqual({ t: 30 * MINUTE, v: 1, h: { 0: 30 * MINUTE } });
    addTime(records, 'a.com', at(5, 2, 0, 20), at(5, 2, 0, 30), -1);
    expect(records['2026-05-02'].s['a.com'].t).toBe(20 * MINUTE);
    addTime(records, 'b.com', at(5, 2, 0, 0), at(5, 2, 0, 5), -1); // nothing to take from
    expect(records['2026-05-02'].s['b.com']).toBeUndefined();
  });
  it('focus time goes on the days it spans, a finished round on the last', () => {
    const records = {};
    addFocus(records, at(6, 1, 23, 50), at(6, 2, 0, 15), true);
    expect(records['2026-06-01'].f).toBe(10 * MINUTE);
    expect(records['2026-06-02']).toMatchObject({ f: 15 * MINUTE, r: 1 });
  });
  it('an open segment counts up to now, never past a gap (sleep), never past the moment the user left', () => {
    const segment = { start: 1000, last: 1000 };
    expect(segmentSpan(segment, 61000)).toEqual({ from: 1000, to: 61000 });
    expect(segmentSpan(segment, 1000 + 10 * HOUR)).toEqual({ from: 1000, to: 1000 + USAGE_GAP_MILLISECONDS });
    expect(segmentSpan(segment, 61000, 31000)).toEqual({ from: 1000, to: 31000 });
    expect(segmentSpan(segment, 61000, 0)).toEqual({ from: 1000, to: 1000 });
  });
  it('a visit is a new site, or the same one after half an hour away', () => {
    expect(isNewVisit('a.com', null, 0)).toBe(true);
    expect(isNewVisit('a.com', { site: 'b.com', endedAt: 0 }, 1)).toBe(true);
    expect(isNewVisit('a.com', { site: 'a.com', endedAt: 0 }, MINUTE)).toBe(false);
    expect(isNewVisit('a.com', { site: 'a.com', endedAt: 0 }, VISIT_GAP_MILLISECONDS)).toBe(true);
  });
  it('removes the days older than the ones kept', () => {
    expect(daysToRemove(['2026-01-01', '2026-03-01', '2026-03-02', '2026-03-31'], 30, '2026-03-31')).toEqual(['2026-01-01', '2026-03-01']);
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(dayOf(at(3, 29, 23, 59))).toBe('2026-03-29');
  });
});

describe('periods', () => {
  it('weeks start as set, else as the language’s region has them', () => {
    expect(weekStartOf('sunday', 'el')).toBe(0);
    expect(weekStartOf('saturday', 'en')).toBe(6);
    expect(weekStartOf('auto', 'en-US')).toBe(0);
    expect(weekStartOf('auto', 'el')).toBe(1);
    expect(weekStartOf('auto', 'de')).toBe(1);
  });
  it('today, compared with yesterday up to this hour', () => {
    expect(periodOf('today', at(4, 15, 13, 20))).toEqual({ days: ['2026-04-15'], elapsed: ['2026-04-15'], previous: ['2026-04-14'], previousHours: 14 });
    expect(periodOf('yesterday', at(4, 15, 13))).toEqual({ days: ['2026-04-14'], elapsed: ['2026-04-14'], previous: ['2026-04-13'] });
  });
  it('this week from its first day, compared with as many days of the last one', () => {
    const week = periodOf('week', at(4, 15, 9), 1); // a Wednesday
    expect(week.days).toEqual(['2026-04-13', '2026-04-14', '2026-04-15', '2026-04-16', '2026-04-17', '2026-04-18', '2026-04-19']);
    expect(week.elapsed).toEqual(['2026-04-13', '2026-04-14', '2026-04-15']);
    expect(week.previous).toEqual(['2026-04-06', '2026-04-07', '2026-04-08']);
    expect(periodOf('week', at(4, 15, 9), 0).days[0]).toBe('2026-04-12');
  });
  it('this month, compared with the same days of the last (as many as it has)', () => {
    const month = periodOf('month', at(3, 31, 9));
    expect(month.days.length).toBe(31);
    expect(month.elapsed.length).toBe(31);
    expect(month.previous).toHaveLength(28);
    expect(month.previous[27]).toBe('2026-02-28');
  });
  it('sums the sites, hours and days, without the hidden ones', () => {
    const records = {};
    addTime(records, 'a.com', at(4, 14, 9), at(4, 14, 10));
    addTime(records, 'b.com', at(4, 14, 15), at(4, 14, 15, 30));
    addTime(records, 'secret.org', at(4, 15, 9), at(4, 15, 9, 30));
    addVisit(records, 'a.com', at(4, 14, 9));
    addFocus(records, at(4, 14, 9), at(4, 14, 9, 25), true);
    const sum = summarize(records, ['2026-04-14', '2026-04-15'], { hidden: ['secret.org'] });
    expect(sum.total).toBe(90 * MINUTE);
    expect(sum.sites).toEqual([{ site: 'a.com', time: HOUR, visits: 1 }, { site: 'b.com', time: 30 * MINUTE, visits: 0 }]);
    expect(sum.hours[9]).toBe(HOUR);
    expect(sum.perDay).toEqual({ '2026-04-14': 90 * MINUTE, '2026-04-15': 0 });
    expect(sum).toMatchObject({ focus: 25 * MINUTE, rounds: 1 });
    expect(summarize(records, ['2026-04-14'], { hours: 12 }).total).toBe(HOUR);
    expect(summarize(records, ['2026-04-15'], { site: 'secret.org' }).total).toBe(30 * MINUTE);
  });
});

describe('limits', () => {
  const limits = { 'youtube.com': { minutes: 30, days: [] }, 'news.com': { minutes: 10, days: [1, 2, 3, 4, 5] } };
  it('apply on their days to their sites', () => {
    expect(limitFor('m.youtube.com', limits, 0)).toEqual({ rule: 'youtube.com', minutes: 30 });
    expect(limitFor('news.com', limits, 6)).toBeNull();
    expect(limitFor('news.com', limits, 1)).toEqual({ rule: 'news.com', minutes: 10 });
    expect(limitFor('other.com', limits, 1)).toBeNull();
  });
  it('count every site under the rule, with the extra minutes taken and days ignored', () => {
    const records = {};
    addTime(records, 'youtube.com', at(4, 15, 9), at(4, 15, 9, 20));
    addTime(records, 'm.youtube.com', at(4, 15, 10), at(4, 15, 10, 15));
    const record = records['2026-04-15'];
    expect(ruleTime(record, 'youtube.com')).toBe(35 * MINUTE);
    const fresh = limitDayOf(null, '2026-04-15');
    expect(limitStatus('youtube.com', { limits, record, limitDay: fresh, weekday: 3 })).toEqual({ rule: 'youtube.com', minutes: 30, allowed: 30 * MINUTE, used: 35 * MINUTE, left: 0 });
    const more = limitDayOf({ day: '2026-04-15', more: { 'youtube.com': 2 }, ignore: [] }, '2026-04-15');
    expect(limitStatus('youtube.com', { limits, record, limitDay: more, weekday: 3 }).left).toBe(5 * MINUTE);
    expect(limitStatus('youtube.com', { limits, record, limitDay: { ...fresh, ignore: ['youtube.com'] }, weekday: 3 })).toBeNull();
    expect(limitDayOf({ day: '2026-04-14', more: { 'youtube.com': 2 }, ignore: ['x'] }, '2026-04-15')).toEqual({ day: '2026-04-15', more: {}, ignore: [] });
  });
});

describe('focus mode', () => {
  const focus = { phase: 'focus', start: 0, end: 25 * MINUTE, round: 1, rounds: 2, focusMinutes: 25, breakMinutes: 5 };
  it('blocks the listed sites while a focus phase runs', () => {
    expect(focusBlocks('www.reddit.com'.replace('www.', ''), focus, ['reddit.com'], MINUTE)).toBe(true);
    expect(focusBlocks('reddit.com', focus, ['reddit.com'], 26 * MINUTE)).toBe(false);
    expect(focusBlocks('reddit.com', { ...focus, phase: 'break' }, ['reddit.com'], MINUTE)).toBe(false);
    expect(focusBlocks('example.com', focus, ['reddit.com'], MINUTE)).toBe(false);
  });
  it('goes focus → break → focus → break → done', () => {
    const now = 25 * MINUTE;
    const pause = nextPhase(focus, now);
    expect(pause).toMatchObject({ phase: 'break', round: 1, end: now + 5 * MINUTE });
    const second = nextPhase(pause, pause.end);
    expect(second).toMatchObject({ phase: 'focus', round: 2, end: pause.end + 25 * MINUTE });
    const lastBreak = nextPhase(second, second.end);
    expect(lastBreak).toMatchObject({ phase: 'break', round: 2 });
    expect(nextPhase(lastBreak, lastBreak.end)).toBeNull();
    expect(nextPhase({ ...focus, rounds: 1, breakMinutes: 0 }, now)).toBeNull();
  });
  it('the badge’s minutes are rounded up', () => {
    expect(minutesLeft(focus, 0)).toBe(25);
    expect(minutesLeft(focus, 24 * MINUTE + 1)).toBe(1);
    expect(minutesLeft(focus, 30 * MINUTE)).toBe(0);
  });
});

describe('writing durations', () => {
  it('seconds, minutes, hours and minutes', () => {
    expect(formatDuration(45e3, 'en')).toBe('45s');
    expect(formatDuration(12 * MINUTE, 'en')).toBe('12m');
    expect(formatDuration(65 * MINUTE, 'en')).toBe('1h 5m');
    expect(formatDuration(2 * HOUR, 'en')).toBe('2h');
    expect(formatClock(65e3)).toBe('1:05');
  });
});
