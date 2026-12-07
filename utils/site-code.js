// Site CSS & JS: your own styles and scripts for sites. A rule has a name, a switch, where it applies (utils/site-code-match.js:
// a site, a page, a match pattern or a regular expression), CSS and/or JS, when its JS runs (document_start, document_end,
// document_idle) and in which world (USER_SCRIPT: a world of its own, the page's objects out of reach; MAIN: the page's own).
// Rules are kept in storage.local (KEY.SITE_CODE), in the order they are put in pages, on this computer only (never synced),
// written by the background and the manager page; backed up as site-code.json. A rule that comes from a file (an imported
// rule, a restored one with JS) comes in turned off: its code runs only once it is turned on here.
//
// What pages get (utils/site-code-scripts.js registers it): the CSS of the rules that are on (KEY.SITE_CSS, read by site-css.js
// as a page loads) and each rule's script wrapped (`wrapScript`): it runs only where the rule's expression matches the page,
// and an error it throws is reported back (MESSAGE.SITE_CODE_ERROR) with its line in the rule's own code.
import { KEY, LIMITS, MESSAGE } from './constants.js';
import { withLock } from './store.js';
import './site-code-match.js';

const match = globalThis.__tabazingSiteCodeMatch;
export const SITE_CODE_SCOPES = match.SCOPES;
export const SITE_CODE_RUN_AT = Object.freeze(['document_start', 'document_end', 'document_idle']);
export const SITE_CODE_WORLDS = Object.freeze(['USER_SCRIPT', 'MAIN']);
export const SITE_CODE_FILE_KIND = 'windowful-site-code'; // what an exported rule's file says it is
export const SCRIPT_ID_PREFIX = 'site-code-'; // the user scripts registered for the rules: 'site-code-<rule id>'
export const RELAY_SCRIPT_ID = 'site-code-relay'; // the one that passes on the errors of MAIN-world scripts
export const ERROR_EVENT = 'windowful-site-code-error'; // how a MAIN-world script tells the relay it failed
export const isRuleId = (value) => typeof value === 'string' && /^[a-z0-9]{1,24}$/.test(value);
export const { ruleMatches, matchSource, hostPatterns, isBroad, siteLabel, openableUrl, targetProblem, defaultTarget, originOf, canHaveRules, withoutHash } = match;

const isTime = (value) => Number.isFinite(value) && value > 0;
const code = (value) => (typeof value === 'string' ? value.slice(0, LIMITS.SITE_CODE_TEXT_MAX) : '');
const line = (value, maxLength) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength).trim();

export function newRuleId(now = Date.now()) {
  return (now.toString(36) + Math.random().toString(36).slice(2, 8)).slice(0, 24);
}
/** Whether a rule has CSS, and JS (not only spaces). */
export const hasCss = (rule) => !!rule && typeof rule.css === 'string' && rule.css.trim() !== '';
export const hasJs = (rule) => !!rule && typeof rule.js === 'string' && rule.js.trim() !== '';

/** One rule as kept, else null (no id, nowhere it applies). Its name defaults to where it applies. */
export function cleanRule(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || !isRuleId(raw.id)) return null;
  const scope = SITE_CODE_SCOPES.includes(raw.scope) ? raw.scope : 'site';
  const target = match.cleanTarget(scope, typeof raw.target === 'string' ? raw.target.slice(0, LIMITS.SITE_CODE_TARGET_MAX) : '');
  if (!target) return null;
  return {
    id: raw.id,
    name: line(raw.name, LIMITS.SITE_CODE_NAME_MAX) || line(target.replace(/^https?:\/\//, ''), LIMITS.SITE_CODE_NAME_MAX),
    enabled: raw.enabled !== false,
    scope, target, css: code(raw.css), js: code(raw.js),
    runAt: SITE_CODE_RUN_AT.includes(raw.runAt) ? raw.runAt : 'document_idle',
    world: SITE_CODE_WORLDS.includes(raw.world) ? raw.world : 'USER_SCRIPT',
    created: isTime(raw.created) ? raw.created : now, updated: isTime(raw.updated) ? raw.updated : now,
    url: typeof raw.url === 'string' && /^(https?|file):/i.test(raw.url) ? raw.url.slice(0, 2000) : '',
  };
}
function cleanData(raw) {
  const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const ids = new Set(), rules = [];
  for (const item of Array.isArray(data.rules) ? data.rules : []) {
    const rule = cleanRule(item);
    if (!rule || ids.has(rule.id) || rules.length >= LIMITS.SITE_CODE_RULES_MAX) continue;
    ids.add(rule.id);
    rules.push(rule);
  }
  return { rules };
}
const freeId = (rules, now) => { let id = newRuleId(now); while (rules.some((rule) => rule.id === id)) id = newRuleId(now); return id; };

// ---------------------------------------------------------------- storage
export async function getSiteCode() {
  return cleanData((await chrome.storage.local.get(KEY.SITE_CODE))[KEY.SITE_CODE]);
}
/** Change the rules: `change(data)` edits { rules } in place (or returns a new one). Resolves to what was written. */
export function updateSiteCode(change) {
  return withLock('site-code', async () => {
    const data = await getSiteCode();
    const next = cleanData((await change(data)) || data);
    await chrome.storage.local.set({ [KEY.SITE_CODE]: next });
    return next;
  });
}
/** The rules that apply to the page at `url`, in their order. */
export const rulesForUrl = (rules, url) => (canHaveRules(url) ? rules.filter((rule) => ruleMatches(rule, url)) : []);
/**
 * The rules that are on and put CSS or JS in the page at `url`, in their order, as a function of `url`: each rule's expression
 * (matchSource, as pages test it) is compiled once here, not for each page asked about (the switcher's cards).
 */
export function siteCodeMatcher(rules) {
  const compiled = [];
  for (const rule of rules) {
    const source = rule.enabled && (hasCss(rule) || hasJs(rule)) ? matchSource(rule) : '';
    if (!source) continue;
    try { compiled.push({ rule, expression: new RegExp(source) }); } catch { /* (an expression that can't be read applies nowhere) */ }
  }
  return (url) => {
    if (!compiled.length || !canHaveRules(url)) return [];
    const address = withoutHash(url);
    return compiled.filter(({ expression }) => expression.test(address)).map(({ rule }) => rule);
  };
}

/**
 * Save a rule: a new one (no id, or one not kept yet: added at the end) or a change to one (in its place). Resolves to it,
 * or null (nowhere it applies, or no room).
 */
export async function saveRule(raw, now = Date.now()) {
  let saved = null;
  await updateSiteCode((data) => {
    const index = raw && isRuleId(raw.id) ? data.rules.findIndex((rule) => rule.id === raw.id) : -1;
    if (index < 0 && data.rules.length >= LIMITS.SITE_CODE_RULES_MAX) return;
    const old = index >= 0 ? data.rules[index] : null;
    const rule = cleanRule({ ...(raw || {}), id: old ? old.id : isRuleId(raw && raw.id) ? raw.id : freeId(data.rules, now), created: old ? old.created : now, updated: now }, now);
    if (!rule) return;
    if (old) data.rules[index] = rule; else data.rules.push(rule);
    saved = rule;
  });
  return saved;
}
/** Turn a rule on or off. Resolves to it, or null. */
export async function setRuleEnabled(id, enabled) {
  let changed = null;
  await updateSiteCode((data) => {
    const rule = data.rules.find((item) => item.id === id);
    if (rule) { rule.enabled = !!enabled; changed = rule; }
  });
  return changed;
}
/** Delete a rule. Resolves to { rule, index } (for an Undo: restoreRule), or null. */
export async function removeRule(id) {
  let removed = null;
  await updateSiteCode((data) => {
    const index = data.rules.findIndex((rule) => rule.id === id);
    if (index >= 0) removed = { rule: data.rules.splice(index, 1)[0], index };
  });
  return removed;
}
/** Put a deleted rule back where it was (Undo). Resolves to it, or null. */
export async function restoreRule(raw, index = Infinity) {
  let restored = null;
  await updateSiteCode((data) => {
    const rule = cleanRule(raw);
    if (!rule || data.rules.some((other) => other.id === rule.id) || data.rules.length >= LIMITS.SITE_CODE_RULES_MAX) return;
    data.rules.splice(Math.max(0, Math.min(Number.isInteger(index) ? index : data.rules.length, data.rules.length)), 0, rule);
    restored = rule;
  });
  return restored;
}
/** A copy of a rule, named `name`, right after it and turned off. Resolves to it, or null. */
export async function duplicateRule(id, name, now = Date.now()) {
  let copy = null;
  await updateSiteCode((data) => {
    const index = data.rules.findIndex((rule) => rule.id === id);
    if (index < 0 || data.rules.length >= LIMITS.SITE_CODE_RULES_MAX) return;
    copy = cleanRule({ ...data.rules[index], id: freeId(data.rules, now), name, enabled: false, created: now, updated: now }, now);
    if (copy) data.rules.splice(index + 1, 0, copy);
  });
  return copy;
}
/** Move a rule to `to` in the order (the order rules are put in pages). Resolves to the rules. */
export async function moveRule(id, to) {
  return (await updateSiteCode((data) => {
    const from = data.rules.findIndex((rule) => rule.id === id);
    if (from < 0 || !Number.isInteger(to)) return;
    const [rule] = data.rules.splice(from, 1);
    data.rules.splice(Math.max(0, Math.min(to, data.rules.length)), 0, rule);
  })).rules;
}

// ---------------------------------------------------------------- files
/** A rule as a file's contents (an export): what it is, and the rule without its id, switch and times. */
export function exportRule(rule) {
  const { name, scope, target, css, js, runAt, world } = rule;
  return { kind: SITE_CODE_FILE_KIND, version: 1, rule: { name, scope, target, css, js, runAt, world } };
}
/** A rule read from a file (exportRule's, or a rule by itself), turned off, with an id of its own. Resolves to it, or null. */
export async function importRule(raw, now = Date.now()) {
  const given = raw && typeof raw === 'object' && raw.kind === SITE_CODE_FILE_KIND && raw.rule && typeof raw.rule === 'object' ? raw.rule : raw;
  if (!given || typeof given !== 'object' || Array.isArray(given)) return null;
  let added = null;
  await updateSiteCode((data) => {
    if (data.rules.length >= LIMITS.SITE_CODE_RULES_MAX) return;
    const rule = cleanRule({ ...given, id: freeId(data.rules, now), enabled: false, created: now, updated: now, url: '' }, now);
    if (rule) { data.rules.push(rule); added = rule; }
  });
  return added;
}
/**
 * Add a backup's rules (site-code.json's, without ids) to the ones here: one the same as a rule here (its name, where it
 * applies, its CSS and JS) is left out, and what doesn't fit. A rule with JS comes in turned off (its code runs only when
 * turned on here). Resolves to { added, updated, skipped, scriptsOff }.
 */
export function mergeSiteCode(items, now = Date.now()) {
  const out = { added: 0, updated: 0, skipped: 0, scriptsOff: 0 };
  const keyOf = (rule) => [rule.name, rule.scope, rule.target, rule.css, rule.js].join('\u0000');
  return updateSiteCode((data) => {
    const have = new Set(data.rules.map(keyOf));
    for (const item of Array.isArray(items) ? items : []) {
      const rule = cleanRule({ ...(item && typeof item === 'object' ? item : {}), id: freeId(data.rules, now) }, now);
      if (!rule || have.has(keyOf(rule)) || data.rules.length >= LIMITS.SITE_CODE_RULES_MAX) { out.skipped++; continue; }
      if (hasJs(rule) && rule.enabled) { rule.enabled = false; out.scriptsOff++; }
      data.rules.push(rule);
      have.add(keyOf(rule));
      out.added++;
    }
  }).then(() => out);
}

// ---------------------------------------------------------------- what pages get
/** The CSS site-css.js puts in pages: the rules that are on and have some, in order ({ id, match, css }). */
export const cssEntries = (rules) => rules.filter((rule) => rule.enabled && hasCss(rule) && matchSource(rule)).map((rule) => ({ id: rule.id, match: matchSource(rule), css: rule.css }));
/** The match patterns of the pages site-css.js goes in: those of the rules whose CSS it puts in pages (none: it goes nowhere). */
export function cssPatterns(rules) {
  const patterns = new Set();
  for (const rule of rules) if (rule.enabled && hasCss(rule)) for (const pattern of hostPatterns(rule)) patterns.add(pattern);
  return [...patterns];
}
/** The rules whose scripts are registered: on, with JS, applying somewhere. */
export const scriptRules = (rules) => rules.filter((rule) => rule.enabled && hasJs(rule) && hostPatterns(rule).length);

// The name a rule's script has in stack traces ("windowful-site-code/<id>.js:12:5"), which its errors' lines are read from.
const scriptName = (id) => `windowful-site-code/${id}.js`;
/**
 * A rule's script as it is put in pages: its code (`js`, else the rule's) runs as an async function's body (so `await` and
 * `return` work at its top), where the rule's expression matches the page (unless `guard` is false: Run now), from its
 * second line on; an error it throws, or a promise it rejects with, is reported with its line in the rule's code: from the
 * USER_SCRIPT world by a message, from MAIN (no extension API there) by an event the relay passes on.
 */
export function wrapScript(rule, { js = rule.js, guard = true } = {}) {
  const source = matchSource(rule);
  const send = rule.world === 'MAIN'
    ? `document.dispatchEvent(new CustomEvent(${JSON.stringify(ERROR_EVENT)}, { detail: JSON.stringify(report) }))`
    : '(globalThis.browser || globalThis.chrome).runtime.sendMessage(report)';
  const head = '(() => { '
    + (guard && source ? `if (!new RegExp(${JSON.stringify(source)}).test(location.href.replace(/#.*$/s, ''))) return; ` : '')
    + `const fail = (error) => { try { const stack = String(error && error.stack || ''); const at = new RegExp(${JSON.stringify(scriptName(rule.id).replace(/[.]/g, '\\.') + ':(\\d+):(\\d+)')}).exec(stack); `
    + `const report = { type: ${JSON.stringify(MESSAGE.SITE_CODE_ERROR)}, rule: ${JSON.stringify(rule.id)}, message: String(error && error.message || error).slice(0, 1000), `
    + `line: at ? Math.max(0, Number(at[1]) - 1) : 0, column: at ? Number(at[2]) : 0 }; ${send}; } catch {} }; `
    + 'try { (async () => {';
  return `${head}\n${js}\n})().catch(fail); } catch (error) { fail(error); } })();\n//# sourceURL=${scriptName(rule.id)}\n`;
}
/** The script that passes MAIN-world scripts' errors on (it runs in the USER_SCRIPT world, where messages can be sent). */
export const RELAY_SCRIPT = `(() => { if (globalThis.__windowfulSiteCodeRelay) return; globalThis.__windowfulSiteCodeRelay = true; `
  + `document.addEventListener(${JSON.stringify(ERROR_EVENT)}, (event) => { try { const report = JSON.parse(String(event.detail)); `
  + `if (report && report.type === ${JSON.stringify(MESSAGE.SITE_CODE_ERROR)}) (globalThis.browser || globalThis.chrome).runtime.sendMessage({ type: report.type, rule: String(report.rule), message: String(report.message), line: Number(report.line) || 0, column: Number(report.column) || 0 }); } catch {} }, true); })();`;
/** What userScripts.register is given for the rules whose scripts run: one each, in order, and the relay when one runs in MAIN. */
export function userScriptsFor(rules) {
  const list = scriptRules(rules).map((rule) => ({
    id: SCRIPT_ID_PREFIX + rule.id, matches: hostPatterns(rule), js: [{ code: wrapScript(rule) }], runAt: rule.runAt, world: rule.world, allFrames: false,
  }));
  const main = scriptRules(rules).filter((rule) => rule.world === 'MAIN');
  if (main.length) {
    const matches = [...new Set(main.flatMap((rule) => hostPatterns(rule)))];
    list.unshift({ id: RELAY_SCRIPT_ID, matches, js: [{ code: RELAY_SCRIPT }], runAt: 'document_start', world: 'USER_SCRIPT', allFrames: false });
  }
  return list;
}
