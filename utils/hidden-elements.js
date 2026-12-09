// Elements hidden with the page tools that stay hidden after a reload: a CSS selector for each, kept for its site (its
// origin) or one page (its address without the #part), put in those pages as CSS (`selector { display: none !important; }`)
// by the same way as Site CSS & JS's styles (utils/site-code-scripts.js: KEY.SITE_CSS and site-css.js, from document_start),
// so what the page adds later is hidden too. Kept in storage.local KEY.HIDDEN_ELEMENTS: { rules: [{ id, scope, target,
// selector, label: { tag, text }, enabled, created }] }.
import { KEY, LIMITS } from './constants.js';
import { withLock } from './store.js';
import './site-code-match.js';

const match = globalThis.__tabazingSiteCodeMatch;
export const HIDDEN_SCOPES = Object.freeze(['site', 'page']);
const isTime = (value) => Number.isFinite(value) && value > 0;
const isId = (value) => typeof value === 'string' && /^[a-z0-9]{1,24}$/.test(value);
const newId = (now) => (now.toString(36) + Math.random().toString(36).slice(2, 8)).slice(0, 24);
const line = (value, maxLength) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength).trim();

/**
 * A selector as kept, else '' (none, too long, or one that would get out of its rule: an unescaped brace, a semicolon, a
 * comment, a line break, a quote left open). Whether the page's CSS can read it is the page's business: one it can't hides nothing.
 */
export function cleanSelector(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > LIMITS.HIDDEN_SELECTOR_MAX) return '';
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (/[\n\r\f\0]/.test(character)) return '';
    if (character === '\\') { if (i === text.length - 1) return ''; i++; continue; }
    if (quote) { if (character === quote) quote = ''; continue; }
    if (character === '"' || character === "'") { quote = character; continue; }
    if (character === '{' || character === '}' || character === ';' || character === '<') return '';
    if (character === '/' && text[i + 1] === '*') return '';
  }
  return quote ? '' : text;
}
const cleanLabel = (raw) => ({ tag: line(raw && raw.tag, 40).toLowerCase().replace(/[^a-z0-9-]/g, ''), text: line(raw && raw.text, LIMITS.HIDDEN_LABEL_MAX) });

/** One rule as kept, else null. */
export function cleanHiddenRule(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || !isId(raw.id)) return null;
  const scope = HIDDEN_SCOPES.includes(raw.scope) ? raw.scope : 'site';
  const target = match.cleanTarget(scope, typeof raw.target === 'string' ? raw.target.slice(0, LIMITS.SITE_CODE_TARGET_MAX) : '');
  const selector = cleanSelector(raw.selector);
  if (!target || !selector) return null;
  return { id: raw.id, scope, target, selector, label: cleanLabel(raw.label), enabled: raw.enabled !== false, created: isTime(raw.created) ? raw.created : now };
}
const sameRule = (a, b) => a.scope === b.scope && a.target === b.target && a.selector === b.selector;
function cleanData(raw) {
  const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const rules = [];
  for (const item of Array.isArray(data.rules) ? data.rules : []) {
    const rule = cleanHiddenRule(item);
    if (!rule || rules.length >= LIMITS.HIDDEN_ELEMENTS_MAX || rules.some((other) => other.id === rule.id || sameRule(other, rule))) continue;
    rules.push(rule);
  }
  return { rules };
}
const freeId = (rules, now) => { let id = newId(now); while (rules.some((rule) => rule.id === id)) id = newId(now); return id; };

// ---------------------------------------------------------------- storage
export async function getHiddenElements() {
  return cleanData((await chrome.storage.local.get(KEY.HIDDEN_ELEMENTS))[KEY.HIDDEN_ELEMENTS]);
}
/** Change the rules: `change(data)` edits { rules } in place (or returns a new one). Resolves to what was written. */
export function updateHiddenElements(change) {
  return withLock('hidden-elements', async () => {
    const data = await getHiddenElements();
    const next = cleanData((await change(data)) || data);
    await chrome.storage.local.set({ [KEY.HIDDEN_ELEMENTS]: next });
    return next;
  });
}

/** Where an element hidden on the page at `url` is kept hidden: its site, or that page. '' when the page can't have any. */
export const hiddenTarget = (scope, url) => (match.canHaveRules(url) ? match.defaultTarget(scope === 'page' ? 'page' : 'site', url) : '');
/** The rules for the page at `url` (on or off), in the order they were made. */
export const hiddenRulesForUrl = (rules, url) => (match.canHaveRules(url) ? rules.filter((rule) => match.ruleMatches(rule, url)) : []);
/** The rules kept for `url`'s site: every one whose target is that site or one of its pages. */
export function hiddenRulesForSite(rules, url) {
  const origin = match.originOf(url);
  return origin ? rules.filter((rule) => match.originOf(rule.scope === 'site' ? rule.target + '/' : rule.target) === origin) : [];
}
/** The number of rules that are on for each page asked about (the switcher's cards), each target's expression made once. */
export function hiddenMatcher(rules) {
  const compiled = [];
  for (const rule of rules) {
    const source = rule.enabled ? match.matchSource(rule) : '';
    if (source) try { compiled.push(new RegExp(source)); } catch { /* (applies nowhere) */ }
  }
  return (url) => {
    if (!compiled.length || !match.canHaveRules(url)) return 0;
    const address = match.withoutHash(url);
    return compiled.filter((expression) => expression.test(address)).length;
  };
}

/**
 * Keep an element hidden on the page at `url` (`scope` 'site': on every page of its site; 'page': on that one). The same
 * selector kept already for the same place is turned on again, not kept twice. Resolves to the rule, or null (a page that
 * can't have any, a selector that isn't one, no room).
 */
export async function saveHidden({ scope = 'site', url = '', selector = '', label = null } = {}, now = Date.now()) {
  const target = hiddenTarget(scope, url);
  const clean = cleanSelector(selector);
  if (!target || !clean) return null;
  let saved = null;
  await updateHiddenElements((data) => {
    const wanted = { scope: scope === 'page' ? 'page' : 'site', target, selector: clean };
    const known = data.rules.find((rule) => sameRule(rule, wanted));
    if (known) { known.enabled = true; saved = known; return; }
    if (data.rules.length >= LIMITS.HIDDEN_ELEMENTS_MAX) return;
    saved = cleanHiddenRule({ ...wanted, id: freeId(data.rules, now), label, created: now }, now);
    if (saved) data.rules.push(saved);
  });
  return saved;
}
/** Forget rules (their ids). Resolves to how many were. */
export async function removeHidden(ids) {
  const gone = new Set((Array.isArray(ids) ? ids : [ids]).filter(isId));
  let removed = 0;
  if (!gone.size) return 0;
  await updateHiddenElements((data) => {
    const before = data.rules.length;
    data.rules = data.rules.filter((rule) => !gone.has(rule.id));
    removed = before - data.rules.length;
  });
  return removed;
}
/** Forget every rule kept for `url`'s site (its own and its pages'). Resolves to how many were. */
export async function removeHiddenForSite(url) {
  let removed = 0;
  await updateHiddenElements((data) => {
    const gone = new Set(hiddenRulesForSite(data.rules, url).map((rule) => rule.id));
    removed = gone.size;
    data.rules = data.rules.filter((rule) => !gone.has(rule.id));
  });
  return removed;
}
/** Turn a rule on or off. Resolves to it, or null (not kept). */
export async function setHiddenEnabled(id, enabled) {
  let changed = null;
  await updateHiddenElements((data) => {
    const rule = data.rules.find((item) => item.id === id);
    if (rule) { rule.enabled = !!enabled; changed = rule; }
  });
  return changed;
}
/** Change a rule's selector. Resolves to the rule, or null (not kept, or not a selector). */
export async function editHiddenSelector(id, selector) {
  const clean = cleanSelector(selector);
  if (!clean) return null;
  let changed = null;
  await updateHiddenElements((data) => {
    const rule = data.rules.find((item) => item.id === id);
    if (!rule) return;
    if (data.rules.some((other) => other !== rule && sameRule(other, { ...rule, selector: clean }))) return;
    rule.selector = clean;
    changed = rule;
  });
  return changed;
}

// ---------------------------------------------------------------- in pages
/** A rule's CSS: its selector hidden, whatever the page says. */
export const hiddenCss = (selector) => `${selector} { display: none !important; }`;
/**
 * What site-css.js gets for the rules that are on: one entry per site or page ({ id, match, css, top: true }: the top frame
 * only, where they were hidden), each selector a rule of its own (one the page's CSS can't read leaves the others be).
 */
export function hiddenCssEntries(rules) {
  const groups = new Map();
  for (const rule of rules) {
    const source = rule.enabled ? match.matchSource(rule) : '';
    if (!source) continue;
    const group = groups.get(source) || { id: 'hidden-' + rule.id, match: source, css: [], top: true };
    group.css.push(hiddenCss(rule.selector));
    groups.set(source, group);
  }
  return [...groups.values()].map((group) => ({ ...group, css: group.css.join('\n') }));
}
/** The hosts site-css.js is registered for, for the rules that are on. */
export function hiddenPatterns(rules) {
  const patterns = new Set();
  for (const rule of rules) if (rule.enabled) for (const pattern of match.hostPatterns(rule)) patterns.add(pattern);
  return [...patterns];
}

// ---------------------------------------------------------------- backups
/** Add rules from a backup (without their ids): those not kept already (the same selector for the same place). Resolves to { added, skipped }. */
export async function mergeHiddenElements(items, now = Date.now()) {
  const report = { added: 0, skipped: 0 };
  await updateHiddenElements((data) => {
    for (const item of Array.isArray(items) ? items : []) {
      const rule = cleanHiddenRule({ ...(item && typeof item === 'object' ? item : {}), id: freeId(data.rules, now) }, now);
      if (!rule || data.rules.some((other) => sameRule(other, rule)) || data.rules.length >= LIMITS.HIDDEN_ELEMENTS_MAX) { report.skipped++; continue; }
      data.rules.push(rule);
      report.added++;
    }
  });
  return report;
}
