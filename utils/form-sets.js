// The Form filler's saved sets: the values of a page's form fields, kept under a name ("Valid checkout", "Long names") for
// one page of a site (its origin and path; a path may have * in it) or every page of it ('*'), put back on the fields
// they were taken from (form-fields.js apply), from the panel, a digit (1-9, one set's per site) or the command palette.
// Stored in storage.local (KEY.FORM_SETS) with the panel's settings, written by the background only (form-filler.js asks
// it: MESSAGE.FORM_FILLER), backed up as form-sets.json. Passwords are kept only in a set saved with "Include passwords".
import { KEY, LIMITS } from './constants.js';
import { withLock } from './store.js';

export const FORM_FIELD_TYPES = Object.freeze(['text', 'email', 'tel', 'url', 'password', 'number', 'range', 'date', 'time', 'datetime-local', 'month', 'week', 'color',
  'checkbox', 'radio', 'select', 'textarea']);
export const DEFAULT_FORM_OPTIONS = Object.freeze({ fillOnOpen: true, locale: 'auto', seed: '' });
export const isFormSetId = (value) => typeof value === 'string' && /^[a-z0-9]{1,24}$/.test(value);

const isTime = (value) => Number.isFinite(value) && value > 0;
const text = (value, maxLength) => (typeof value === 'string' ? value.slice(0, maxLength) : '');
const line = (value, maxLength) => text(String(value ?? '').replace(/\s+/g, ' ').trim(), maxLength).trim();

export function newFormSetId(now = Date.now()) {
  return (now.toString(36) + Math.random().toString(36).slice(2, 8)).slice(0, 24);
}

/** The site a page's sets belong to: its origin ('https://shop.example.com', 'file://'), else '' (not a web page or a file). */
export function formOrigin(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') return 'file://';
    return /^https?:$/.test(parsed.protocol) ? parsed.origin.toLowerCase() : '';
  } catch { return ''; }
}
/** A path as kept: '*' (every page), else one starting with /, without a trailing / ('/checkout/' -> '/checkout'). */
export function cleanFormPath(value) {
  const path = String(value ?? '').trim().replace(/[?#].*$/, '');
  if (!path || path === '*') return '*';
  const out = ('/' + path.replace(/^\/+/, '')).replace(/\s+/g, '').slice(0, 500);
  return out.length > 1 ? out.replace(/\/+$/, '') || '/' : out;
}
/** Whether a page's path is one a set's `pattern` names ('*' any; * in it any characters). */
export function pathMatches(pattern, pathname) {
  const path = cleanFormPath(pathname);
  if (pattern === '*') return true;
  const expression = cleanFormPath(pattern).split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp('^' + expression + '$', 'i').test(path === '*' ? '/' : path);
}

function cleanField(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = FORM_FIELD_TYPES.includes(raw.type) ? raw.type : 'text';
  const field = { name: line(raw.name, 200), id: line(raw.id, 200), autocomplete: line(raw.autocomplete, 100).toLowerCase(), label: line(raw.label, 200), type };
  if (!field.name && !field.id && !field.autocomplete && !field.label) return null;
  if (type === 'checkbox' || type === 'radio') {
    field.value = text(raw.value, LIMITS.FORM_SET_VALUE_MAX);
    field.checked = raw.checked !== false;
  } else if (Array.isArray(raw.values)) field.values = raw.values.filter((value) => typeof value === 'string').slice(0, 100).map((value) => value.slice(0, LIMITS.FORM_SET_VALUE_MAX));
  else field.value = typeof raw.value === 'string' || typeof raw.value === 'number' ? String(raw.value).slice(0, LIMITS.FORM_SET_VALUE_MAX) : '';
  return field;
}
/** One set as kept, else null (no id, site or name, nothing in it). Without `passwords`, its password fields go. */
export function cleanFormSet(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || !isFormSetId(raw.id)) return null;
  const origin = typeof raw.origin === 'string' ? formOrigin(raw.origin === 'file://' ? 'file:///' : raw.origin) : '';
  if (!origin) return null;
  const passwords = raw.passwords === true;
  const fields = (Array.isArray(raw.fields) ? raw.fields : []).map(cleanField).filter((field) => field && (passwords || field.type !== 'password')).slice(0, LIMITS.FORM_SET_FIELDS_MAX);
  const name = line(raw.name, LIMITS.FORM_SET_NAME_MAX);
  if (!fields.length || !name) return null;
  return {
    id: raw.id, name, origin, path: cleanFormPath(raw.path),
    digit: Number.isInteger(raw.digit) && raw.digit >= 1 && raw.digit <= 9 ? raw.digit : 0, passwords, fields,
    created: isTime(raw.created) ? raw.created : now, updated: isTime(raw.updated) ? raw.updated : now,
  };
}
export function cleanFormOptions(raw) {
  const options = raw && typeof raw === 'object' ? raw : {};
  return {
    fillOnOpen: options.fillOnOpen !== false,
    locale: typeof options.locale === 'string' && /^[a-z]{2}-[A-Z]{2}$/.test(options.locale) ? options.locale : 'auto',
    seed: line(options.seed, 40),
  };
}
// The sets and settings as kept: valid sets only, each id once, each digit once per site (the first set keeps it).
function cleanData(raw) {
  const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const ids = new Set(), digits = new Set();
  const sets = [];
  for (const item of Array.isArray(data.sets) ? data.sets : []) {
    const set = cleanFormSet(item);
    if (!set || ids.has(set.id) || sets.length >= LIMITS.FORM_SETS_MAX) continue;
    ids.add(set.id);
    if (set.digit && digits.has(set.origin + set.digit)) set.digit = 0;
    if (set.digit) digits.add(set.origin + set.digit);
    sets.push(set);
  }
  return { sets, options: cleanFormOptions(data.options) };
}

/** A page's sets: those of its site whose path matches it, its own page's first, then by digit, then by name. */
export function setsForUrl(sets, url) {
  const origin = formOrigin(url);
  if (!origin) return [];
  let pathname = '/';
  try { pathname = new URL(url).pathname; } catch {}
  return sets.filter((set) => set.origin === origin && pathMatches(set.path, pathname)).sort((a, b) => (a.path === '*') - (b.path === '*')
    || (a.digit || 10) - (b.digit || 10) || a.name.localeCompare(b.name) || a.created - b.created);
}
// Gives `set` its digit on its site: another set there that had it loses it.
function claimDigit(sets, set) {
  if (!set.digit) return;
  for (const other of sets) if (other !== set && other.origin === set.origin && other.digit === set.digit) other.digit = 0;
}

// ---------------------------------------------------------------- storage
export async function getFormSets() {
  return cleanData((await chrome.storage.local.get(KEY.FORM_SETS))[KEY.FORM_SETS]);
}
/** Change the sets: `change(data)` edits { sets, options } in place (or returns a new one). Resolves to what was written. */
export function updateFormSets(change) {
  return withLock('form-sets', async () => {
    const data = await getFormSets();
    const next = cleanData((await change(data)) || data);
    await chrome.storage.local.set({ [KEY.FORM_SETS]: next });
    return next;
  });
}
/**
 * Save a new set for the page at `url`: { name, everyPage, passwords, digit, fields } (form-fields.js capture's fields).
 * Resolves to the set, or null when there was nothing to keep (or no room).
 */
export async function addFormSet(url, { name, everyPage = false, passwords = false, digit = 0, fields } = {}, now = Date.now()) {
  const origin = formOrigin(url);
  if (!origin) return null;
  let added = null;
  await updateFormSets((data) => {
    if (data.sets.length >= LIMITS.FORM_SETS_MAX) return;
    let id = newFormSetId(now);
    while (data.sets.some((set) => set.id === id)) id = newFormSetId(now);
    const set = cleanFormSet({ id, name, origin, path: everyPage ? '*' : new URL(url).pathname, digit, passwords: passwords === true, fields, created: now, updated: now }, now);
    if (!set) return;
    data.sets.push(set);
    claimDigit(data.sets, set);
    added = set;
  });
  return added;
}
/** Change a set: any of { name, path, digit, fields }. Resolves to it, or null when there is none (or it would be left empty). */
export async function editFormSet(id, patch = {}, now = Date.now()) {
  let edited = null;
  await updateFormSets((data) => {
    const index = data.sets.findIndex((set) => set.id === id);
    if (index < 0) return;
    const old = data.sets[index];
    const set = cleanFormSet({
      ...old, ...('name' in patch ? { name: patch.name } : {}), ...('path' in patch ? { path: patch.path } : {}), ...('digit' in patch ? { digit: Number(patch.digit) } : {}),
      ...(Array.isArray(patch.fields) ? { fields: patch.fields } : {}), updated: now,
    }, now);
    if (!set) return;
    data.sets[index] = set;
    claimDigit(data.sets, set);
    edited = set;
  });
  return edited;
}
/** A copy of a set named `name` (no digit: that stays the first's). Resolves to it, or null. */
export async function duplicateFormSet(id, name, now = Date.now()) {
  let copy = null;
  await updateFormSets((data) => {
    const index = data.sets.findIndex((set) => set.id === id);
    if (index < 0 || data.sets.length >= LIMITS.FORM_SETS_MAX) return;
    let newId = newFormSetId(now);
    while (data.sets.some((set) => set.id === newId)) newId = newFormSetId(now);
    copy = cleanFormSet({ ...data.sets[index], id: newId, name, digit: 0, created: now, updated: now }, now);
    if (copy) data.sets.splice(index + 1, 0, copy);
  });
  return copy;
}
/** Delete a set. Resolves to it (for an Undo: restoreFormSet), or null. */
export async function removeFormSet(id) {
  let removed = null;
  await updateFormSets((data) => {
    const index = data.sets.findIndex((set) => set.id === id);
    if (index >= 0) [removed] = data.sets.splice(index, 1);
  });
  return removed;
}
/** Put a deleted set back (Undo), with its digit unless another set has taken it since. Resolves to it, or null. */
export async function restoreFormSet(raw) {
  let restored = null;
  await updateFormSets((data) => {
    const set = cleanFormSet(raw);
    if (!set || data.sets.some((other) => other.id === set.id) || data.sets.length >= LIMITS.FORM_SETS_MAX) return;
    if (data.sets.some((other) => other.origin === set.origin && other.digit === set.digit)) set.digit = 0;
    data.sets.push(set);
    restored = set;
  });
  return restored;
}
/** Change the panel's settings ({ fillOnOpen, locale, seed }). Resolves to them. */
export async function setFormOptions(patch) {
  return (await updateFormSets((data) => { data.options = cleanFormOptions({ ...data.options, ...(patch && typeof patch === 'object' ? patch : {}) }); })).options;
}
/**
 * Add these sets (a restore: form-sets.json's, without ids) to the ones here: one named as a set of the same site and pages
 * here is left out, and what doesn't fit; a digit the site uses already is dropped. Resolves to { added, updated, skipped }.
 */
export function mergeFormSets(items, now = Date.now()) {
  const out = { added: 0, updated: 0, skipped: 0 };
  return updateFormSets((data) => {
    const have = new Set(data.sets.map((set) => `${set.origin}\u0000${set.path}\u0000${set.name}`));
    for (const item of Array.isArray(items) ? items : []) {
      let id = newFormSetId(now);
      while (data.sets.some((set) => set.id === id)) id = newFormSetId(now);
      const set = cleanFormSet({ ...(item && typeof item === 'object' ? item : {}), id }, now);
      const key = set && `${set.origin}\u0000${set.path}\u0000${set.name}`;
      if (!set || have.has(key) || data.sets.length >= LIMITS.FORM_SETS_MAX) { out.skipped++; continue; }
      if (set.digit && data.sets.some((other) => other.origin === set.origin && other.digit === set.digit)) set.digit = 0;
      data.sets.push(set);
      have.add(key);
      out.added++;
    }
  }).then(() => out);
}
