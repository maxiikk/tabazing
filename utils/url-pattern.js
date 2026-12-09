// Numbered addresses for Download gallery… ("From a pattern"): one address with ranges and lists in it, expanded into every
// address it stands for. Pure: no browser APIs, so the switcher (its live preview) and the background (the download) share it.
//   [001-120]   numbers, zero-padded to the width the range is written with (001, 002 … 120); [1-120] has none
//   [a-z]       letters (one case: [A-Z] for capitals)
//   [0-100:5]   a step (0, 5, 10 … 100); a range written backwards counts down ([10-1])
//   {a,b,c}     a list of words
// Several of them multiply (every combination, the leftmost changing slowest), up to PATTERN_LIMITS.MAX_URLS addresses: the
// rest is left out, and said so (`capped`). Brackets that are none of these stay as they are (an IPv6 host, a literal "[x]").

export const PATTERN_LIMITS = Object.freeze({
  MAX_URLS: 5000, // addresses one pattern gives at most
  PREVIEW: 3, // the first and the last this many, in the preview
  MAX_PARTS: 8, // ranges and lists in one pattern
  LIST_MAX: 500, // words in one {…} list
});

const NUMBERS = /^\[(\d{1,9})-(\d{1,9})(?::(\d{1,9}))?\]/;
const LETTERS = /^\[([a-z])-([a-z])(?::(\d{1,2}))?\]|^\[([A-Z])-([A-Z])(?::(\d{1,2}))?\]/;
const LIST = /^\{([^{}]*,[^{}]*)\}/;

// A range as { count, at(i) }: its values without being written out (a pattern may stand for millions of addresses).
function numberRange(fromText, toText, stepText) {
  const from = Number(fromText), to = Number(toText), step = Math.max(1, Number(stepText) || 1);
  const width = (fromText.length > 1 && fromText.startsWith('0')) || (toText.length > 1 && toText.startsWith('0')) ? Math.max(fromText.length, toText.length) : 0;
  const direction = to >= from ? 1 : -1;
  const count = Math.floor(Math.abs(to - from) / step) + 1;
  return { count, at: (i) => String(from + direction * i * step).padStart(width, '0') };
}
function letterRange(fromText, toText, stepText) {
  const from = fromText.charCodeAt(0), to = toText.charCodeAt(0), step = Math.max(1, Number(stepText) || 1);
  const direction = to >= from ? 1 : -1;
  const count = Math.floor(Math.abs(to - from) / step) + 1;
  return { count, at: (i) => String.fromCharCode(from + direction * i * step) };
}

/**
 * A pattern's parts: [text | { count, at }] and its problem ('' none; 'empty', 'no-range': nothing to expand, 'parts': too many
 * ranges, 'url': not a web address).
 */
export function parsePattern(pattern) {
  const text = String(pattern || '').trim();
  if (!text) return { parts: [], error: 'empty' };
  const parts = [];
  let literal = '', ranges = 0;
  for (let index = 0; index < text.length;) {
    const rest = text.slice(index);
    let found = null, range = null;
    if ((found = NUMBERS.exec(rest))) range = numberRange(found[1], found[2], found[3]);
    else if ((found = LETTERS.exec(rest))) range = found[1] ? letterRange(found[1], found[2], found[3]) : letterRange(found[4], found[5], found[6]);
    else if ((found = LIST.exec(rest))) {
      const words = found[1].split(',').map((word) => word.trim()).slice(0, PATTERN_LIMITS.LIST_MAX);
      range = { count: words.length, at: (i) => words[i] };
    }
    if (range) {
      if (literal) parts.push(literal);
      literal = '';
      parts.push(range);
      ranges++;
      index += found[0].length;
    } else {
      literal += text[index];
      index++;
    }
  }
  if (literal) parts.push(literal);
  if (!ranges) return { parts, error: 'no-range' };
  if (ranges > PATTERN_LIMITS.MAX_PARTS) return { parts, error: 'parts' };
  if (!/^https?:\/\/[^/\s]/i.test(text)) return { parts, error: 'url' };
  return { parts, error: '' };
}

/** How many addresses a pattern stands for (0 when it is not one). */
export function patternCount(pattern) {
  const { parts, error } = parsePattern(pattern);
  if (error) return 0;
  return parts.reduce((total, part) => (typeof part === 'string' ? total : total * part.count), 1);
}

// The address at position `index` (0-based) of the whole product: the last range changes fastest.
function addressAt(parts, index) {
  let rest = index, out = '';
  const values = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (typeof part === 'string') { values[i] = part; continue; }
    values[i] = part.at(rest % part.count);
    rest = Math.floor(rest / part.count);
  }
  for (const value of values) out += value;
  return out;
}

/**
 * The addresses a pattern stands for: { urls, total, capped (more than `max`: only the first `max` given), error }.
 */
export function expandPattern(pattern, { max = PATTERN_LIMITS.MAX_URLS } = {}) {
  const { parts, error } = parsePattern(pattern);
  if (error) return { urls: [], total: 0, capped: false, error };
  const total = parts.reduce((count, part) => (typeof part === 'string' ? count : count * part.count), 1);
  const limit = Math.min(total, Math.max(0, max));
  const urls = [];
  for (let index = 0; index < limit; index++) urls.push(addressAt(parts, index));
  return { urls, total, capped: total > limit, error: '' };
}

/** The live preview: { total, first: [...], last: [...], capped (more than MAX_URLS), error }. */
export function patternPreview(pattern, { show = PATTERN_LIMITS.PREVIEW, max = PATTERN_LIMITS.MAX_URLS } = {}) {
  const { parts, error } = parsePattern(pattern);
  if (error) return { total: 0, first: [], last: [], capped: false, error };
  const total = parts.reduce((count, part) => (typeof part === 'string' ? count : count * part.count), 1);
  const used = Math.min(total, max);
  const first = [], last = [];
  for (let index = 0; index < Math.min(show, used); index++) first.push(addressAt(parts, index));
  for (let index = Math.max(show, used - show); index < used; index++) last.push(addressAt(parts, index));
  return { total, first, last, capped: total > max, error: '' };
}
