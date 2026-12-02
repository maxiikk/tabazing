// Text snippets: saved blocks of text put into a page's field by typing their abbreviation (snippets.js), from the
// picker (the "Insert a snippet" shortcut), the right-click menu or the command palette; kept and edited in the
// switcher's Snippets dialog. Stored in storage.local (KEY.SNIPPETS), with what the pages need to expand
// abbreviations (KEY.SNIPPET_KEYS) written alongside, so the content script never reads the snippets themselves.
//
// A snippet's body may hold placeholders, filled in as it is put in:
//   {date} {time}                 today's date / the time now, as the browser's language writes them
//   {date:YYYY-MM-DD} {time:HH:mm} in a format of their own (YYYY YY MMMM MMM MM M DD D dddd ddd HH H hh h mm ss A, [text] as is)
//   {date+7d} {date-1m:D MMMM}     shifted: d days, w weeks, m months, y years, h hours, min minutes (several may follow)
//   {clipboard}                   what was copied (only with the clipboardRead permission, else nothing)
//   {url} {title} {site}          the page's address, title and site
//   {selection}                   the text selected in the field before it was put in
//   {cursor}                      where the caret goes afterwards
//   {input:Name} {input:Name=Default}  asked for in a small form first (the same name twice: asked once)
//   {choice:Yes|No} {choice:Size=S|M|L} one of these, chosen in that form
//   {{                            a "{" (so "{{date}" is the text "{date}")
// Anything else in braces is left as it is.
import { KEY } from './constants.js';
import { withLock } from './store.js';

export const SNIPPET_LIMITS = Object.freeze({ MAX: 1000, NAME: 120, ABBREVIATION: 40, BODY: 20000, FOLDER: 60, SITES: 200, MENU: 8 });
export const SNIPPET_TRIGGERS = Object.freeze(['instant', 'delimiter']); // as soon as it is typed, or at the Space, Tab or Enter after it
export const DEFAULT_SNIPPET_SETTINGS = Object.freeze({ expand: true, trigger: 'instant', sitesOff: Object.freeze([]) });
export const isSnippetId = (value) => typeof value === 'string' && /^[a-z0-9]{1,24}$/.test(value);

const isTime = (value) => Number.isFinite(value) && value > 0;
const text = (value, maxLength) => (typeof value === 'string' ? value.slice(0, maxLength) : '');
const line = (value, maxLength) => text(String(value ?? '').replace(/\s+/g, ' ').trim(), maxLength).trim();
export const cleanAbbreviation = (value) => text(String(value ?? '').replace(/\s+/g, ''), SNIPPET_LIMITS.ABBREVIATION);

/** A site as the "Off on these sites" list keeps it ("Mail.example.com/inbox" -> "mail.example.com"), else ''. */
export function cleanSite(value) {
  const host = String(value ?? '').trim().toLowerCase().replace(/^[a-z][\w+.-]*:\/\//, '').replace(/^\*\./, '').replace(/[/?#].*$/, '').replace(/^www\./, '');
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?$/.test(host) && host.length <= 253 ? host : '';
}
/** Whether expanding is off on this page's host (location.host: the site itself or one under it, with its port or any). */
export const isSiteOff = (host, sitesOff) => {
  const plain = String(host || '').toLowerCase().replace(/^www\./, '');
  const hosts = [plain, plain.replace(/:\d+$/, '')];
  return sitesOff.some((site) => hosts.some((name) => name === site || name.endsWith('.' + site)));
};

export function newSnippetId(now = Date.now()) {
  return (now.toString(36) + Math.random().toString(36).slice(2, 8)).slice(0, 24);
}

/** One snippet as kept, else null. */
export function cleanSnippet(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || !isSnippetId(raw.id)) return null;
  const snippet = {
    id: raw.id,
    name: line(raw.name, SNIPPET_LIMITS.NAME),
    abbreviation: cleanAbbreviation(raw.abbreviation),
    body: text(raw.body, SNIPPET_LIMITS.BODY),
    folder: line(raw.folder, SNIPPET_LIMITS.FOLDER),
    uses: Number.isInteger(raw.uses) && raw.uses > 0 ? raw.uses : 0,
    used: isTime(raw.used) ? raw.used : 0,
    t: isTime(raw.t) ? raw.t : now,
  };
  if (raw.example === true) snippet.example = true; // one of the examples put in on first open
  return snippet;
}
export function cleanSnippetSettings(raw) {
  const settings = raw && typeof raw === 'object' ? raw : {};
  const sitesOff = [...new Set((Array.isArray(settings.sitesOff) ? settings.sitesOff : []).map(cleanSite).filter(Boolean))].slice(0, SNIPPET_LIMITS.SITES);
  return {
    expand: settings.expand !== false,
    trigger: SNIPPET_TRIGGERS.includes(settings.trigger) ? settings.trigger : DEFAULT_SNIPPET_SETTINGS.trigger,
    sitesOff,
  };
}
function cleanData(raw) {
  const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const seen = new Set();
  const list = [];
  for (const item of Array.isArray(data.list) ? data.list : []) {
    const snippet = cleanSnippet(item);
    if (!snippet || seen.has(snippet.id) || list.length >= SNIPPET_LIMITS.MAX) continue;
    seen.add(snippet.id);
    list.push(snippet);
  }
  return { list, seeded: data.seeded === true, settings: cleanSnippetSettings(data.settings) };
}

/** What snippets.js on web pages needs: the abbreviations (none while expanding is off), when they expand, and where not. */
export function snippetKeys({ list, settings }) {
  const abbreviations = settings.expand ? [...new Set(list.map((snippet) => snippet.abbreviation).filter(Boolean))] : [];
  return { abbreviations, trigger: settings.trigger, sitesOff: settings.sitesOff };
}

// ---------------------------------------------------------------- storage
export async function getSnippets() {
  return cleanData((await chrome.storage.local.get(KEY.SNIPPETS))[KEY.SNIPPETS]);
}
/**
 * Change the snippets: `change(data)` edits { list, seeded, settings } in place (or returns a new one). Writes them and
 * the pages' snippetKeys (only when they changed: every page that read them hears of it). Resolves to what was written.
 */
export function updateSnippets(change) {
  return withLock('snippets', async () => {
    const stored = await chrome.storage.local.get([KEY.SNIPPETS, KEY.SNIPPET_KEYS]);
    const data = cleanData(stored[KEY.SNIPPETS]);
    const next = cleanData((await change(data)) || data);
    const keys = snippetKeys(next);
    const write = { [KEY.SNIPPETS]: next };
    if (JSON.stringify(stored[KEY.SNIPPET_KEYS]) !== JSON.stringify(keys)) write[KEY.SNIPPET_KEYS] = keys;
    await chrome.storage.local.set(write);
    return next;
  });
}
/** Write the pages' snippetKeys again if they don't match the snippets (after a restore, an update, a sync). */
export async function syncSnippetKeys() {
  const stored = await chrome.storage.local.get([KEY.SNIPPETS, KEY.SNIPPET_KEYS]);
  const keys = snippetKeys(cleanData(stored[KEY.SNIPPETS]));
  if (JSON.stringify(stored[KEY.SNIPPET_KEYS]) !== JSON.stringify(keys)) await chrome.storage.local.set({ [KEY.SNIPPET_KEYS]: keys });
  return keys;
}
/** Count one more use of this snippet (the menus and the picker list the most used first). */
export function recordSnippetUse(id, now = Date.now()) {
  return updateSnippets((data) => {
    const snippet = data.list.find((item) => item.id === id);
    if (snippet) { snippet.uses++; snippet.used = now; }
  });
}
/**
 * Add these snippets ([{ name, abbreviation, body, folder }], an import or a restore) to the ones here; one with the same
 * name and text as one here is left out, and what doesn't fit. Resolves to { added, skipped }.
 */
export function mergeSnippets(items, now = Date.now()) {
  const out = { added: 0, skipped: 0 };
  return updateSnippets((data) => {
    const have = new Set(data.list.map((snippet) => snippet.name + '\u0000' + snippet.body));
    const ids = new Set(data.list.map((snippet) => snippet.id));
    for (const item of Array.isArray(items) ? items : []) {
      let id = newSnippetId(now);
      while (ids.has(id)) id = newSnippetId(now);
      const snippet = cleanSnippet({ ...(item && typeof item === 'object' ? item : {}), id, example: false }, now);
      const key = snippet && snippet.name + '\u0000' + snippet.body;
      if (!snippet || !snippet.body || have.has(key) || data.list.length >= SNIPPET_LIMITS.MAX) { out.skipped++; continue; }
      if (!snippet.name) snippet.name = line(snippet.body, 40);
      have.add(key);
      ids.add(id);
      data.list.push(snippet);
      out.added++;
    }
  }).then(() => out);
}

// ---------------------------------------------------------------- import and export
const SNIPPET_FIELDS = { name: ['name', 'label', 'title'], abbreviation: ['abbreviation', 'shortcut', 'trigger', 'abbr', 'shortcode'], body: ['body', 'text', 'content', 'replace', 'snippet'], folder: ['folder', 'tag', 'group', 'category'] };
const pick = (item, names) => { for (const name of names) if (typeof item[name] === 'string') return item[name]; return ''; };
/** The snippets in an exported file (ours, or a list of { name, shortcut, text }-like entries from another expander), else null. */
export function parseSnippetFile(source) {
  let data;
  try { data = JSON.parse(source); } catch { return null; }
  const items = Array.isArray(data) ? data : data && Array.isArray(data.snippets) ? data.snippets : null;
  if (!items) return null;
  return items.filter((item) => item && typeof item === 'object').map((item) => ({
    name: pick(item, SNIPPET_FIELDS.name), abbreviation: pick(item, SNIPPET_FIELDS.abbreviation), body: pick(item, SNIPPET_FIELDS.body), folder: pick(item, SNIPPET_FIELDS.folder),
  })).filter((item) => item.body);
}
/** The snippets as an exported file's JSON ("windowful-tabs-snippets.json"). */
export function exportSnippets(list) {
  return JSON.stringify({ app: 'Windowful tabs', kind: 'snippets', version: 1, snippets: list.map(({ name, abbreviation, body, folder }) => ({ name, abbreviation, body, folder })) }, null, 2);
}

// ---------------------------------------------------------------- choosing
/** The snippets the right-click menu lists: the most used first, then the most recently used, then by name. */
export function topSnippets(list, count = SNIPPET_LIMITS.MENU) {
  return list.filter((snippet) => snippet.body).sort((first, second) => second.uses - first.uses || second.used - first.used || first.name.localeCompare(second.name)).slice(0, count);
}

const WORD = /[\p{L}\p{N}_]/u;
/**
 * The abbreviation the text before the caret ends with (the longest one), else ''. One that begins with a letter or
 * digit only counts as a word of its own: "sig" expands in "my sig", not in "design".
 */
export function matchAbbreviation(before, abbreviations) {
  let best = '';
  for (const abbreviation of abbreviations) {
    if (!abbreviation || abbreviation.length <= best.length || !before.endsWith(abbreviation)) continue;
    const prior = before.slice(0, before.length - abbreviation.length).slice(-1);
    if (WORD.test(abbreviation[0]) && prior && WORD.test(prior)) continue;
    best = abbreviation;
  }
  return best;
}
/**
 * The other snippets this abbreviation clashes with: [{ snippet, kind }]: 'same' (both have it: the first one wins), or,
 * when abbreviations expand as soon as they are typed, 'prefix' (one begins the other: the shorter one always wins).
 */
export function abbreviationConflicts(abbreviation, list, { id = '', trigger = 'instant' } = {}) {
  const out = [];
  if (!abbreviation) return out;
  for (const snippet of list) {
    if (snippet.id === id || !snippet.abbreviation) continue;
    if (snippet.abbreviation === abbreviation) out.push({ snippet, kind: 'same' });
    else if (trigger === 'instant' && (snippet.abbreviation.startsWith(abbreviation) || abbreviation.startsWith(snippet.abbreviation))) out.push({ snippet, kind: 'prefix' });
  }
  return out;
}
/** A fuzzy match of what was typed in a snippet's name, abbreviation, folder and text: a score (higher is better), or 0. */
export function snippetScore(snippet, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const name = snippet.name.toLowerCase(), abbreviation = snippet.abbreviation.toLowerCase(), rest = (snippet.folder + ' ' + snippet.body).toLowerCase();
  let score = 0;
  for (const word of words) {
    if (abbreviation && abbreviation === word) score += 100;
    else if (name.startsWith(word)) score += 60;
    else if (name.includes(word) || abbreviation.includes(word)) score += 40;
    else if (inOrder(name, word)) score += 15;
    else if (rest.includes(word)) score += 8;
    else return 0;
  }
  return score + Math.min(snippet.uses, 20) / 10;
}
const inOrder = (haystack, needle) => { let at = 0; for (const character of needle) { at = haystack.indexOf(character, at) + 1; if (!at) return false; } return true; };

// ---------------------------------------------------------------- placeholders
const PLACEHOLDER = /\{\{|\{(date|time)((?:[+-]\d{1,4}(?:min|[dwmyh]))*)(?::([^{}]*))?\}|\{(clipboard|url|title|site|selection|cursor)\}|\{(input|choice):([^{}]*)\}/g;
const PLACEHOLDER_PEEK = /\{(?:date|time|clipboard|url|title|site|selection|cursor|input:|choice:)/;
/** Whether a snippet's text has a placeholder that needs the page (clipboard, selection) or a form (input, choice). */
export const hasPlaceholders = (body) => PLACEHOLDER_PEEK.test(body);

function shifted(date, offsets) {
  const out = new Date(date.getTime());
  for (const [, sign, amount, unit] of offsets.matchAll(/([+-])(\d{1,4})(min|[dwmyh])/g)) {
    const count = Number(amount) * (sign === '-' ? -1 : 1);
    if (unit === 'd') out.setDate(out.getDate() + count);
    else if (unit === 'w') out.setDate(out.getDate() + count * 7);
    else if (unit === 'h') out.setHours(out.getHours() + count);
    else if (unit === 'min') out.setMinutes(out.getMinutes() + count);
    else { // months and years: the 31st plus a month is the last day of that month, not the 1st or 2nd after it
      const day = out.getDate();
      out.setDate(1);
      if (unit === 'm') out.setMonth(out.getMonth() + count); else out.setFullYear(out.getFullYear() + count);
      out.setDate(Math.min(day, new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate()));
    }
  }
  return out;
}
const safeLocale = (locale) => { try { return Intl.DateTimeFormat.supportedLocalesOf(locale ? [locale] : []).length ? locale : undefined; } catch { return undefined; } };
const two = (value) => String(value).padStart(2, '0');
/** A date in a format of its own (YYYY-MM-DD, D MMMM YYYY, HH:mm, h:mm A...), words in this language. */
export function formatDate(date, format, locale) {
  const language = safeLocale(locale);
  const named = (options) => new Intl.DateTimeFormat(language, options).format(date);
  return format.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|ss|A/g, (token, literal) => {
    if (literal !== undefined) return literal;
    switch (token) {
      case 'YYYY': return String(date.getFullYear());
      case 'YY': return two(date.getFullYear() % 100);
      case 'MMMM': return named({ month: 'long' });
      case 'MMM': return named({ month: 'short' });
      case 'MM': return two(date.getMonth() + 1);
      case 'M': return String(date.getMonth() + 1);
      case 'DD': return two(date.getDate());
      case 'D': return String(date.getDate());
      case 'dddd': return named({ weekday: 'long' });
      case 'ddd': return named({ weekday: 'short' });
      case 'HH': return two(date.getHours());
      case 'H': return String(date.getHours());
      case 'hh': return two(date.getHours() % 12 || 12);
      case 'h': return String(date.getHours() % 12 || 12);
      case 'mm': return two(date.getMinutes());
      case 'ss': return two(date.getSeconds());
      default: return date.getHours() < 12 ? 'AM' : 'PM'; // A
    }
  });
}
const siteOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

/**
 * A snippet's text with what is known now filled in (dates, times, the page's address, title and site): { parts, fields }.
 * `parts` are text, or { kind: 'cursor' | 'clipboard' | 'selection' } and { kind: 'field', index } for what is filled in
 * where it is put; `fields` are the form's: [{ kind: 'input', name, value } | { kind: 'choice', name, options }].
 */
export function expandSnippet(body, { url = '', title = '', now = Date.now(), locale } = {}) {
  const parts = [], fields = [], fieldIndex = new Map();
  const push = (part) => { if (typeof part === 'string') { if (!part) return; if (typeof parts[parts.length - 1] === 'string') { parts[parts.length - 1] += part; return; } } parts.push(part); };
  let at = 0;
  const language = safeLocale(locale);
  for (const match of String(body || '').matchAll(PLACEHOLDER)) {
    const [whole, dateKind, offsets, format, simple, fieldKind, argument] = match;
    push(body.slice(at, match.index));
    at = match.index + whole.length;
    if (whole === '{{') push('{');
    else if (dateKind) {
      const date = shifted(new Date(now), offsets || '');
      if (format !== undefined && format.trim()) push(formatDate(date, format.trim(), language));
      else push(dateKind === 'date' ? date.toLocaleDateString(language) : date.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' }));
    } else if (simple === 'url') push(url);
    else if (simple === 'title') push(title);
    else if (simple === 'site') push(siteOf(url));
    else if (simple) push({ kind: simple });
    else {
      const key = fieldKind + ':' + argument;
      if (!fieldIndex.has(key)) {
        if (fieldKind === 'input') {
          const equals = argument.indexOf('=');
          fields.push({ kind: 'input', name: (equals < 0 ? argument : argument.slice(0, equals)).trim(), value: equals < 0 ? '' : argument.slice(equals + 1) });
        } else {
          const equals = argument.indexOf('='), bar = argument.indexOf('|');
          const labelled = equals >= 0 && (bar < 0 || equals < bar);
          const options = (labelled ? argument.slice(equals + 1) : argument).split('|').map((option) => option.trim()).filter(Boolean);
          if (!options.length) { push(whole); continue; }
          fields.push({ kind: 'choice', name: labelled ? argument.slice(0, equals).trim() : '', options });
        }
        fieldIndex.set(key, fields.length - 1);
      }
      push({ kind: 'field', index: fieldIndex.get(key) });
    }
  }
  push(String(body || '').slice(at));
  return { parts, fields };
}
/**
 * An expanded snippet as text: { text, cursor } (cursor: where the caret goes, -1 for after it all), with the form's
 * `values` (by field; a field left out has its default, a choice its first option), and the clipboard's and the selection's text.
 */
export function fillSnippet({ parts, fields }, { values = [], clipboard = '', selection = '' } = {}) {
  let out = '', cursor = -1;
  for (const part of parts) {
    if (typeof part === 'string') out += part;
    else if (part.kind === 'cursor') { if (cursor < 0) cursor = out.length; }
    else if (part.kind === 'clipboard') out += clipboard;
    else if (part.kind === 'selection') out += selection;
    else if (part.kind === 'field') {
      const field = fields[part.index];
      const value = values[part.index];
      out += typeof value === 'string' ? value : field.kind === 'input' ? field.value : field.options[0];
    }
  }
  return { text: out, cursor };
}
