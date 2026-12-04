// Times in the Media studio (studio.js): its fields show and take them as mm:ss.mmm (h:mm:ss.mmm past an hour).

/** `seconds` as "mm:ss.mmm", or "h:mm:ss.mmm" when it (or `longest`, so a column of times lines up) is an hour or more. */
export function formatTime(seconds, longest = seconds) {
  const milliseconds = Math.max(0, Math.round((Number(seconds) || 0) * 1000));
  const hours = Math.floor(milliseconds / 3600000);
  const minutes = Math.floor(milliseconds / 60000) % 60;
  const rest = `${String(Math.floor(milliseconds / 1000) % 60).padStart(2, '0')}.${String(milliseconds % 1000).padStart(3, '0')}`;
  return hours || longest >= 3600 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${String(minutes).padStart(2, '0')}:${rest}`;
}

/**
 * "83", "83.5", "1:23", "01:23.250", "1:02:03.5" (a decimal comma too) as seconds; null when it is none of those (or a
 * minute or second part is 60 or more).
 */
export function parseTime(text) {
  const value = String(text ?? '').trim().replace(',', '.');
  const match = /^(?:(?:(\d+):)?(\d{1,2}):)?(\d+(?:\.\d*)?|\.\d+)$/.exec(value);
  if (!match) return null;
  const [, hours, minutes, seconds] = match;
  if (minutes !== undefined && (Number(minutes) >= 60 || Number(seconds) >= 60)) return null;
  return Number(hours || 0) * 3600 + Number(minutes || 0) * 60 + Number(seconds);
}
