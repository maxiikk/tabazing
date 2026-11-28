// utils/snooze.js: the times a tab can be snoozed until (the switcher's Snooze menu and the page's right-click menu), and
// how a time is written.
import { describe, it, expect } from 'vitest';
import { snoozeTimes, nextSnoozeChange, whenLabel } from '../../utils/snooze.js';

const HOUR = 3600e3;
const at = (day, hour, minute = 0) => new Date(2026, 9, day, hour, minute).getTime(); // October 2026: the 14th is a Wednesday

describe('snoozeTimes', () => {
  it('in 1 h, in 3 h, this evening 18:00, tomorrow 9:00, tomorrow evening 18:00, next Monday 9:00', () => {
    const now = new Date(at(14, 10, 30));
    expect(snoozeTimes(now)).toEqual({
      hour: now.getTime() + HOUR, threeHours: now.getTime() + 3 * HOUR, evening: at(14, 18), tomorrow: at(15, 9), tomorrowEvening: at(15, 18),
      week: at(19, 9), lateForEvening: false,
    });
  });
  it('from 17:00 it is too late for this evening (tomorrow evening instead); 16:59 is not', () => {
    expect(snoozeTimes(new Date(at(14, 16, 59))).lateForEvening).toBe(false);
    expect(snoozeTimes(new Date(at(14, 17))).lateForEvening).toBe(true);
    expect(snoozeTimes(new Date(at(14, 23, 59))).lateForEvening).toBe(true);
  });
  it('next week is the coming Monday: a week on from a Monday, the next day from a Sunday', () => {
    expect(snoozeTimes(new Date(at(19, 8))).week).toBe(at(26, 9));
    expect(snoozeTimes(new Date(at(18, 8))).week).toBe(at(19, 9));
  });
  it('tomorrow crosses the end of a month', () => {
    expect(snoozeTimes(new Date(2026, 9, 31, 12)).tomorrow).toBe(new Date(2026, 10, 1, 9).getTime());
  });
});

describe('nextSnoozeChange', () => {
  it('17:00 today before then, midnight after', () => {
    expect(nextSnoozeChange(new Date(at(14, 10)))).toBe(at(14, 17));
    expect(nextSnoozeChange(new Date(at(14, 16, 59)))).toBe(at(14, 17));
    expect(nextSnoozeChange(new Date(at(14, 17)))).toBe(at(15, 0));
    expect(nextSnoozeChange(new Date(at(14, 23, 30)))).toBe(at(15, 0));
  });
});

describe('whenLabel', () => {
  it('just the time today, the weekday too otherwise', () => {
    const today = new Date(); today.setHours(18, 0, 0, 0);
    const time = today.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' });
    expect(whenLabel(today.getTime())).toBe(time);
    const other = new Date(today); other.setDate(other.getDate() + 2);
    expect(whenLabel(other.getTime())).toBe(other.toLocaleDateString('en', { weekday: 'short' }) + ' ' + time);
  });
});
