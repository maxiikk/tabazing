// Watched pages: the pure logic (no browser calls). What a page, or a part of it, says as text (pageText: the same reading
// in the open tab, in the offscreen document and in Firefox's background), that text made comparable (compareForm), the
// numbers in it in any locale's writing (parseNumber: "1.299,00 €", "$1,299.00", "1 299,50 zł", "CHF 1'299.–"), what changed
// word by word (wordDiff, compactDiff), whether that is worth an alert (evaluateChange), and when to look again
// (nextCheckAt: every few minutes to daily, spread out, slower after errors). The storage and the checking itself are in
// utils/watch-store.js and background.js.

/** How often a watch can look, in minutes (the form's choices). */
export const WATCH_INTERVALS = Object.freeze([5, 15, 30, 60, 180, 360, 720, 1440]);
export const DEFAULT_INTERVAL = 60;
/** What a watch alerts on: anything; a text appearing or going; its number going below or above a value; or changing by a share. */
export const WATCH_CONDITIONS = Object.freeze(['any', 'appears', 'disappears', 'below', 'above', 'percent']);
export const NUMBER_CONDITIONS = Object.freeze(['below', 'above', 'percent']);
export const WATCH_LIMITS = Object.freeze({
  HISTORY: 30, // the changes kept per watch, newest first
  VALUES: 60, // the numbers kept per watch for its chart
  TEXT: 20000, // characters kept of what a watch read (the rest is cut off: a whole page can be long)
  EXCERPT: 400, // characters kept of a change's before and after, when they are short enough to show whole
  CONTEXT_WORDS: 8, // unchanged words kept on each side of a change in its diff
  DIFF_CELLS: 4_000_000, // the most word pairs the diff compares; beyond, the middle shows as replaced whole
  BACKOFF_MAX_MINUTES: 1440 * 2, // the longest wait after errors
  MINIMUM_DELAY: 30_000, // the alarm's least delay (the browser's own least)
});

/**
 * The text of `root` (a document), or of the first element `selector` finds in it; null when the selector finds nothing.
 * Block elements start new lines, scripts, styles and hidden elements say nothing; spaces are tidied (normalizeText).
 * Self-contained: background.js injects it as is into a tab (scripting.executeScript, `root` is then the page's document).
 */
export function pageText(selector, root = document) {
  const BLOCK = /^(address|article|aside|blockquote|br|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|thead|tfoot|tr|ul)$/;
  const SKIP = /^(script|style|noscript|template|head|svg|canvas|iframe|object|embed|select|option)$/;
  let element = null;
  try { element = selector ? root.querySelector(selector) : root.body || root.documentElement; } catch { return null; }
  if (!element) return null;
  const out = [];
  const walk = (node) => {
    if (node.nodeType === 3) { out.push(node.nodeValue); return; }
    if (node.nodeType !== 1) return;
    const name = node.localName;
    if (SKIP.test(name) || node.hidden || node.getAttribute('aria-hidden') === 'true') return;
    if (name === 'img') { const alt = node.getAttribute('alt'); if (alt) out.push(' ' + alt + ' '); return; }
    if (name === 'input' && /^(text|number|search|)$/i.test(node.getAttribute('type') || '')) { out.push(' ' + (node.value || '') + ' '); return; }
    const block = BLOCK.test(name);
    if (block) out.push('\n');
    else if (name === 'td' || name === 'th') out.push('\t');
    for (const child of node.childNodes) walk(child);
    if (block) out.push('\n');
  };
  walk(element);
  return out.join('').replace(/[ \t\f\v\u00a0\u2000-\u200b\u202f\u205f\u3000]+/g, ' ').split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
}

/** `text` tidied as kept: each line's spaces made one, empty lines dropped, cut at WATCH_LIMITS.TEXT characters. */
export function normalizeText(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/[ \t\f\v\u00a0\u2000-\u200b\u202f\u205f\u3000]+/g, ' ').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join('\n').slice(0, WATCH_LIMITS.TEXT);
}

// A number as written: digits with thousands separators (',', '.', spaces, apostrophes; Indian lakh grouping), or plain digits,
// then decimals. Its sign is a minus written right before it.
const NUMBER = /[-−]?(?:\d{1,3}(?:,\d{2})+,\d{3}(?:\.\d+)?|\d{1,3}(?:[ \u00a0\u202f'’.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)/g;
const CURRENCY = /[$€£¥₹₽₺₩₪₫₴₦₱฿₡₲₵₸₼₾]|\b(?:USD|EUR|GBP|JPY|CHF|CAD|AUD|NZD|SEK|NOK|DKK|PLN|CZK|HUF|RON|BGN|RUB|UAH|TRY|ILS|INR|CNY|HKD|SGD|BRL|MXN|ZAR|AED|SAR|KRW|zł|Kč|kr|lei|Fr|руб|грн)\b|\bR\$/i;

/** A number as written in any locale's way ("1.299,00", "1,299.00", "1 299,5", "1'299.00", "1,29,999") as a number, or null. */
export function readNumber(written) {
  if (typeof written !== 'string') return null;
  let token = written.trim().replace(/^[−-]/, '-').replace(/[ \u00a0\u202f'’]/g, '');
  const negative = token.startsWith('-');
  if (negative) token = token.slice(1);
  if (!/^\d[\d.,]*$/.test(token)) return null;
  const dots = (token.match(/\./g) || []).length, commas = (token.match(/,/g) || []).length;
  let integer = token, decimals = '';
  if (dots && commas) { // both: the last one is the decimal point
    const at = Math.max(token.lastIndexOf('.'), token.lastIndexOf(','));
    integer = token.slice(0, at);
    decimals = token.slice(at + 1);
  } else if (dots + commas === 1) { // one: decimals, unless exactly three digits follow a short, non-zero start ("1.299" is 1299, "0.125" is not)
    const at = Math.max(token.indexOf('.'), token.indexOf(','));
    const after = token.slice(at + 1), before = token.slice(0, at);
    if (!(after.length === 3 && before.length <= 3 && before !== '0')) { integer = before; decimals = after; }
  }
  // (several of one kind: thousands separators)
  const value = Number(integer.replace(/[.,]/g, '') + (decimals ? '.' + decimals : ''));
  return Number.isFinite(value) ? (negative ? -value : value) : null;
}

/** Every number in `text`, as numbers, in order. */
export const numbersIn = (text) => (typeof text === 'string' ? [...text.matchAll(NUMBER)].map((match) => readNumber(match[0])).filter((value) => value !== null) : []);

/**
 * The number `text` is about: the first one written next to a currency (a price), else the first one; null when it has none.
 */
export function parseNumber(text) {
  if (typeof text !== 'string' || !text) return null;
  const matches = [...text.matchAll(NUMBER)];
  if (!matches.length) return null;
  const priced = matches.find((match) => {
    const before = text.slice(Math.max(0, match.index - 5), match.index), after = text.slice(match.index + match[0].length, match.index + match[0].length + 5);
    return CURRENCY.test(before) || CURRENCY.test(after);
  });
  return readNumber((priced || matches[0])[0]);
}

/**
 * `text` as compared: its spaces tidied, and, as the watch asks, all spaces dropped (`ignoreWhitespace`), in lower case
 * (`ignoreCase`), its numbers (dates, counters, times) made one sign (`ignoreNumbers`).
 */
export function compareForm(text, { ignoreCase = false, ignoreWhitespace = false, ignoreNumbers = false } = {}) {
  let out = normalizeText(text);
  if (ignoreNumbers) out = out.replace(/\d+(?:[.,:/\-]\d+)*/g, '#');
  if (ignoreCase) out = out.toLocaleLowerCase();
  if (ignoreWhitespace) out = out.replace(/\s+/g, '');
  return out;
}

// Words and the spaces between them, each a token of its own.
const tokens = (text) => (text ? text.match(/\s+|[^\s]+/g) : []);

/**
 * What changed from `before` to `after`, word by word: [['=' | '-' | '+', text]], the same kind of part never twice in a row.
 * The common start and end are found first; the middle by the longest common run of words (or as replaced whole when too long).
 */
export function wordDiff(before, after) {
  const first = tokens(before || ''), second = tokens(after || '');
  let start = 0;
  while (start < first.length && start < second.length && first[start] === second[start]) start++;
  let end = 0;
  while (end < first.length - start && end < second.length - start && first[first.length - 1 - end] === second[second.length - 1 - end]) end++;
  const old = first.slice(start, first.length - end), now = second.slice(start, second.length - end);
  const parts = [];
  const push = (kind, text) => {
    if (!text) return;
    const last = parts[parts.length - 1];
    if (last && last[0] === kind) last[1] += text; else parts.push([kind, text]);
  };
  push('=', first.slice(0, start).join(''));
  if (old.length * now.length > WATCH_LIMITS.DIFF_CELLS) {
    push('-', old.join(''));
    push('+', now.join(''));
  } else {
    // The longest common run, from the end (lengths[i][j]: of old from i and now from j), then walked from the start.
    const width = now.length + 1;
    const lengths = new Uint32Array((old.length + 1) * width);
    for (let i = old.length - 1; i >= 0; i--) {
      for (let j = now.length - 1; j >= 0; j--) {
        lengths[i * width + j] = old[i] === now[j] ? lengths[(i + 1) * width + j + 1] + 1 : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < old.length && j < now.length) {
      if (old[i] === now[j]) { push('=', old[i]); i++; j++; }
      else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) push('-', old[i++]);
      else push('+', now[j++]);
    }
    while (i < old.length) push('-', old[i++]);
    while (j < now.length) push('+', now[j++]);
  }
  push('=', first.slice(first.length - end).join(''));
  // A change that is only spaces reads as unchanged.
  return parts.map(([kind, text]) => [kind !== '=' && !text.trim() ? '=' : kind, text]).reduce((out, part) => {
    const last = out[out.length - 1];
    if (last && last[0] === part[0]) last[1] += part[1]; else out.push([...part]);
    return out;
  }, []).filter(([, text]) => text);
}

/** The characters `diff` added and removed, spaces not counted. */
export const diffSize = (diff) => diff.reduce((sum, [kind, text]) => sum + (kind === '=' ? 0 : text.replace(/\s+/g, '').length), 0);

/**
 * `diff` kept short for storing and showing: of each unchanged stretch only WATCH_LIMITS.CONTEXT_WORDS words on each side of a
 * change (an '…' part in between), and nothing of one before the first change or after the last beyond that.
 */
export function compactDiff(diff, context = WATCH_LIMITS.CONTEXT_WORDS) {
  const out = [];
  diff.forEach(([kind, text], index) => {
    if (kind !== '=') { out.push([kind, text.length > WATCH_LIMITS.TEXT / 4 ? text.slice(0, WATCH_LIMITS.TEXT / 4) + '…' : text]); return; }
    const words = tokens(text);
    const keep = context * 2; // (a word and its space)
    const hasBefore = index > 0, hasAfter = index < diff.length - 1;
    const head = hasBefore ? words.slice(0, keep) : [], tail = hasAfter ? words.slice(-keep) : [];
    if (words.length <= (hasBefore ? keep : 0) + (hasAfter ? keep : 0)) { if (hasBefore || hasAfter) out.push(['=', text]); return; }
    if (head.length) out.push(['=', head.join('')]);
    out.push(['…', '']);
    if (tail.length) out.push(['=', tail.join('')]);
  });
  // (nothing changed: nothing to show)
  return out.some(([kind]) => kind === '+' || kind === '-') ? out : [];
}

/** Whether `watch` alerts on numbers (its condition is about the number in it). */
export const isNumeric = (watch) => !!watch && !!watch.condition && NUMBER_CONDITIONS.includes(watch.condition.kind);

/**
 * What a check that read `now` means for `watch`, which last read `watch.text` (none yet: this is its baseline):
 * { changed, alert, number, previousNumber, diff, baseline }. `changed`: the text differs as the watch compares it (its
 * options); `alert`: the change is one its condition asks for (and at least its minimum size, for "anything changes").
 */
export function evaluateChange(watch, now) {
  const text = normalizeText(now);
  const number = parseNumber(text);
  const previous = typeof watch.text === 'string' ? watch.text : null;
  const previousNumber = typeof watch.number === 'number' ? watch.number : parseNumber(previous || '');
  if (previous === null) return { changed: false, alert: false, number, previousNumber: null, diff: [], baseline: true, text };
  const options = { ignoreCase: !!watch.ignoreCase, ignoreWhitespace: !!watch.ignoreWhitespace, ignoreNumbers: !!watch.ignoreNumbers && !isNumeric(watch) };
  const changed = compareForm(previous, options) !== compareForm(text, options);
  const diff = changed ? wordDiff(previous, text) : [];
  const condition = watch.condition || { kind: 'any' };
  let alert = false;
  if (changed) {
    const value = Number(condition.value);
    const has = (body) => compareForm(body, { ...options, ignoreWhitespace: false }).includes(compareForm(String(condition.text || ''), { ...options, ignoreWhitespace: false }));
    switch (condition.kind) {
      case 'appears': alert = !!String(condition.text || '').trim() && has(text) && !has(previous); break;
      case 'disappears': alert = !!String(condition.text || '').trim() && !has(text) && has(previous); break;
      case 'below': alert = number !== null && number !== previousNumber && Number.isFinite(value) && number < value; break;
      case 'above': alert = number !== null && number !== previousNumber && Number.isFinite(value) && number > value; break;
      case 'percent': alert = number !== null && previousNumber !== null && previousNumber !== 0 && Number.isFinite(value)
        && (Math.abs(number - previousNumber) / Math.abs(previousNumber)) * 100 >= value; break;
      default: alert = diffSize(diff) >= Math.max(0, Number(watch.minimumChange) || 0);
    }
  }
  return { changed, alert, number, previousNumber, diff, baseline: false, text };
}

/** How long `watch` waits before its next look, in minutes: its interval, doubled for each error in a row (to a limit). */
export function waitMinutes(watch) {
  const interval = WATCH_INTERVALS.includes(watch.interval) ? watch.interval : DEFAULT_INTERVAL;
  const failures = Math.max(0, Math.min(10, Number(watch.failures) || 0));
  return failures ? Math.min(interval * 2 ** failures, Math.max(interval, WATCH_LIMITS.BACKOFF_MAX_MINUTES)) : interval;
}

/**
 * When `watch` looks next, after a look at `now`: waitMinutes later, give or take a tenth (`random`, 0 to 1), so watches made
 * together don't all fetch at once.
 */
export function nextCheckAt(watch, now = Date.now(), random = Math.random()) {
  const minutes = waitMinutes(watch);
  return Math.round(now + minutes * 60000 * (0.9 + 0.2 * Math.min(1, Math.max(0, random))));
}

/** The watches due by `now` (not paused), soonest first. */
export const dueWatches = (watches, now = Date.now()) => watches.filter((watch) => !watch.paused && (watch.next || 0) <= now).sort((first, second) => (first.next || 0) - (second.next || 0));

/** When the next watch is due (not paused), or null when none is. */
export function nextDue(watches) {
  const times = watches.filter((watch) => !watch.paused).map((watch) => watch.next || 0);
  return times.length ? Math.min(...times) : null;
}

/** `list` with `item` first, at most `max` long. */
export const pushLimited = (list, item, max) => [item, ...(Array.isArray(list) ? list : [])].slice(0, max);

/** `text` cut to `max` characters (an ellipsis at the end when it was longer). */
export const excerpt = (text, max = WATCH_LIMITS.EXCERPT) => (typeof text === 'string' && text.length > max ? text.slice(0, max - 1) + '…' : text || '');

/**
 * `watch` after a look that read `now` at `at` (`via`: 'tab' or 'fetch'): its text, number, status, history and chart, and
 * when it looks next. Returns { watch, result } (result: evaluateChange's).
 */
export function applyCheck(watch, now, { at = Date.now(), via = 'fetch', random = Math.random() } = {}) {
  const result = evaluateChange(watch, now);
  const next = { ...watch, text: result.text, checked: at, via, status: 'ok', error: '', failures: 0 };
  if (result.number !== null) next.number = result.number; else delete next.number;
  const values = Array.isArray(watch.values) ? watch.values : [];
  if (result.number !== null && (result.baseline || !values.length || values[values.length - 1][1] !== result.number)) next.values = [...values, [at, result.number]].slice(-WATCH_LIMITS.VALUES);
  if (result.changed) {
    next.history = pushLimited(watch.history, {
      t: at, alert: result.alert, diff: compactDiff(result.diff),
      before: excerpt(watch.text), after: excerpt(result.text),
      ...(result.number !== null ? { number: result.number } : {}), ...(result.previousNumber !== null ? { previousNumber: result.previousNumber } : {}),
    }, WATCH_LIMITS.HISTORY);
    next.changed = at;
  }
  if (result.alert) next.unseen = (Number(watch.unseen) || 0) + 1;
  next.next = nextCheckAt(next, at, random);
  return { watch: next, result };
}

/** `watch` after a look that failed at `at` with `error` (a reason: 'http', 'network', 'timeout', 'type', 'missing', 'parse'). */
export function applyFailure(watch, error, { at = Date.now(), status = 0, random = Math.random() } = {}) {
  const next = { ...watch, checked: at, status: 'error', error, httpStatus: status || 0, failures: (Number(watch.failures) || 0) + 1 };
  next.next = nextCheckAt(next, at, random);
  return next;
}

/** What a change says in a few words: the words it added (else those it removed), cut to `max` characters. */
export function changeSummary(diff, max = 160) {
  const of = (kind) => diff.filter(([part]) => part === kind).map(([, text]) => text.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' … ');
  return excerpt(of('+') || of('-'), max);
}

/** Whether two addresses are the same page (their #fragments aside). */
export const samePage = (first, second) => typeof first === 'string' && typeof second === 'string' && first.split('#')[0] === second.split('#')[0];
