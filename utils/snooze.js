// When a snoozed tab opens again: the times on offer, by one rule wherever you snooze (the switcher's Snooze menu, the
// browser's right-click menu on a page: background.js), and how a time is written.
import { uiLang } from './i18n.js';

const HOUR_MILLISECONDS = 3600e3;
const EVENING_HOUR = 18, MORNING_HOUR = 9;
const LATE_HOUR = 17; // from then on it is too late to snooze until this evening: tomorrow evening instead

/**
 * The times to snooze until, from `now`: `hour` (in an hour), `threeHours`, `evening` (today at 18:00), `tomorrow` (at 9:00),
 * `tomorrowEvening` (at 18:00), `week` (next Monday at 9:00; a week on, from a Monday). `lateForEvening`: it is 17:00 or
 * later, too late for this evening (tomorrow evening is offered instead).
 */
export function snoozeTimes(now = new Date()) {
  const at = (dayOffset, hour) => { const day = new Date(now); day.setDate(day.getDate() + dayOffset); day.setHours(hour, 0, 0, 0); return day.getTime(); };
  return {
    hour: now.getTime() + HOUR_MILLISECONDS, threeHours: now.getTime() + 3 * HOUR_MILLISECONDS,
    evening: at(0, EVENING_HOUR), tomorrow: at(1, MORNING_HOUR), tomorrowEvening: at(1, EVENING_HOUR),
    week: at(((8 - now.getDay()) % 7) || 7, MORNING_HOUR), lateForEvening: now.getHours() >= LATE_HOUR,
  };
}
/** When, after `now`, it next becomes too late for this evening or early enough again (17:00, else midnight). */
export function nextSnoozeChange(now = new Date()) {
  const next = new Date(now);
  if (now.getHours() >= LATE_HOUR) next.setDate(next.getDate() + 1);
  next.setHours(now.getHours() >= LATE_HOUR ? 0 : LATE_HOUR, 0, 0, 0);
  return next.getTime();
}
/** "Fri 09:00", or just "18:00" today, in the interface's language. */
export function whenLabel(timestamp) {
  const date = new Date(timestamp), today = new Date();
  const time = date.toLocaleTimeString(uiLang(), { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === today.toDateString() ? time : date.toLocaleDateString(uiLang(), { weekday: 'short' }) + ' ' + time;
}
