import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { minutesOf, cleanEntry, cleanPlan, nextOccurrence, inWindow, windowOpens, firstRun, planStep, localMinute } from '../../utils/download-schedule.js';

let savedZone;
beforeAll(() => { savedZone = process.env.TZ; process.env.TZ = 'Europe/Athens'; });
afterAll(() => { if (savedZone === undefined) delete process.env.TZ; else process.env.TZ = savedZone; });

const at = (...parts) => new Date(...parts).getTime();
const HOUR = 60 * 60 * 1000;
const entry = (fields) => cleanEntry({ url: 'https://files.test/a.zip', ...fields });

describe('a planned download', () => {
  it('needs a web address; a repeating one a time, a weekly one its days', () => {
    expect(entry({ repeat: 'daily', time: '8:05' })).toMatchObject({ repeat: 'daily', time: '08:05', enabled: true, queued: false });
    expect(cleanEntry({ url: 'file:///C:/a.zip' })).toBeNull();
    expect(entry({ repeat: 'daily', time: '25:00' })).toBeNull();
    expect(entry({ repeat: 'weekly', time: '09:00', days: [] })).toBeNull();
    expect(entry({ repeat: 'weekly', time: '09:00', days: [3, 1, 1, 9] }).days).toEqual([1, 3]);
    expect(entry({ repeat: 'sometimes' }).repeat).toBe('once');
    expect(minutesOf('23:59')).toBe(1439);
    expect(minutesOf('noon')).toBe(-1);
  });

  it('the plan keeps each id once', () => {
    expect(cleanPlan({ entries: [{ id: 'a', url: 'https://a.test/' }, { id: 'a', url: 'https://b.test/' }, { url: 'nope' }] }).map((item) => item.url)).toEqual(['https://a.test/']);
    expect(cleanPlan(null)).toEqual([]);
  });

  it('a time for a datetime-local field is the computer’s own', () => {
    expect(localMinute(at(2024, 4, 1, 9, 5))).toBe('2024-05-01T09:05');
  });
});

describe('when it starts next', () => {
  it('a single one at its time, or at once', () => {
    expect(nextOccurrence(entry({ at: 5000 }), 1000)).toBe(5000);
    expect(firstRun(entry({}), 1000)).toBe(1000);
  });

  it('a daily one today while its time is still to come, else tomorrow', () => {
    const daily = entry({ repeat: 'daily', time: '08:30' });
    expect(nextOccurrence(daily, at(2024, 4, 1, 7, 0))).toBe(at(2024, 4, 1, 8, 30));
    expect(nextOccurrence(daily, at(2024, 4, 1, 8, 30))).toBe(at(2024, 4, 2, 8, 30));
  });

  it('keeps its time of day as the clocks change (a 23- and a 25-hour day)', () => {
    const daily = entry({ repeat: 'daily', time: '08:30' });
    const spring = nextOccurrence(daily, at(2024, 2, 30, 9, 0));
    expect(new Date(spring).getHours()).toBe(8);
    expect(spring - at(2024, 2, 30, 8, 30)).toBe(23 * HOUR);
    const autumn = nextOccurrence(daily, at(2024, 9, 26, 9, 0));
    expect(autumn - at(2024, 9, 26, 8, 30)).toBe(25 * HOUR);
  });

  it('a weekly one on its days only', () => {
    const weekly = entry({ repeat: 'weekly', time: '09:00', days: [1, 3] }); // Monday, Wednesday
    expect(nextOccurrence(weekly, at(2024, 4, 1, 10, 0))).toBe(at(2024, 4, 6, 9, 0)); // (Wednesday 1 May, after its time: Monday)
    expect(nextOccurrence(weekly, at(2024, 4, 6, 8, 0))).toBe(at(2024, 4, 6, 9, 0));
  });
});

describe('the hours downloads may start', () => {
  it('past midnight when the end comes first; the same start and end: always', () => {
    expect(inWindow(at(2024, 4, 1, 23, 0), '22:00', '07:00')).toBe(true);
    expect(inWindow(at(2024, 4, 1, 6, 59), '22:00', '07:00')).toBe(true);
    expect(inWindow(at(2024, 4, 1, 7, 0), '22:00', '07:00')).toBe(false);
    expect(inWindow(at(2024, 4, 1, 12, 0), '09:00', '17:00')).toBe(true);
    expect(inWindow(at(2024, 4, 1, 12, 0), '09:00', '09:00')).toBe(true);
    expect(windowOpens(at(2024, 4, 1, 12, 0), '22:00', '07:00')).toBe(at(2024, 4, 1, 22, 0));
    expect(windowOpens(at(2024, 4, 1, 18, 0), '09:00', '17:00')).toBe(at(2024, 4, 2, 9, 0));
    expect(windowOpens(at(2024, 4, 1, 23, 0), '22:00', '07:00')).toBe(at(2024, 4, 1, 23, 0));
  });
});

describe('a look at the plan', () => {
  const now = at(2024, 4, 1, 12, 0);
  const plan = () => [
    entry({ id: 'later', at: now + HOUR, nextRun: now + HOUR, created: 1 }),
    entry({ id: 'due', at: now - 1000, nextRun: now - 1000, created: 2 }),
    entry({ id: 'daily', repeat: 'daily', time: '11:00', nextRun: now - 2000, created: 3 }),
  ];

  it('those due join the queue and start as slots are free: a single one leaves, a repeating one waits for its next time', () => {
    const one = planStep(plan(), { now, free: 1 });
    expect(one.start.map((item) => item.id)).toEqual(['daily']);
    expect(one.entries.find((item) => item.id === 'daily')).toMatchObject({ queued: false, runs: 1, lastRun: now, nextRun: at(2024, 4, 2, 11, 0) });
    expect(one.entries.find((item) => item.id === 'due').queued).toBe(true);
    expect(one.wake).toBe(now + HOUR);
    const next = planStep(one.entries, { now, free: 3 });
    expect(next.start.map((item) => item.id)).toEqual(['due']);
    expect(next.entries.map((item) => item.id)).toEqual(['later', 'daily']);
  });

  it('outside the hours allowed nothing starts, and it looks again when they begin', () => {
    const closed = planStep(plan(), { now, window: { from: '22:00', to: '07:00' } });
    expect(closed.start).toEqual([]);
    expect(closed.entries.filter((item) => item.queued).map((item) => item.id)).toEqual(['due', 'daily']);
    expect(closed.wake).toBe(now + HOUR);
    const onlyQueued = planStep(closed.entries.filter((item) => item.queued), { now, window: { from: '22:00', to: '07:00' } });
    expect(onlyQueued.wake).toBe(at(2024, 4, 1, 22, 0));
  });

  it('one waiting for an idle computer waits while it is in use; one switched off never starts', () => {
    const list = [entry({ id: 'idle', idle: true, nextRun: now - 1 }), entry({ id: 'off', enabled: false, nextRun: now - 1 })];
    expect(planStep(list, { now, idle: false }).start).toEqual([]);
    expect(planStep(list, { now, idle: true }).start.map((item) => item.id)).toEqual(['idle']);
  });
});
