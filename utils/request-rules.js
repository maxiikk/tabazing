// Request rules: what the browser does with requests, with its declarativeNetRequest API. A rule has a name, a switch, where it
// applies (a URL filter or a regular expression; the kinds of request, the sites they come from, their methods; everywhere, or
// only in one tab) and what it does:
//   block     the request fails
//   redirect  it goes to another address (with a regular expression, `\1`… put in what its groups found)
//   mock      it is answered with the rule's own body and type (a data: address it is redirected to)
//   headers   request and response headers are set, appended to or removed
//   allow     nothing below it in the list applies (an exception)
// The list's order is the rules' priority: of the rules that apply to a request, the highest wins; header rules above it add
// their changes. Rules are kept in storage.local (KEY.REQUEST_RULES, with `paused`: all of them off at once), on this computer
// only; written by the background and the manager page. The background registers them (utils/request-rules-sync.js): the
// rules for everywhere as dynamic rules, those for one tab as session rules (gone with the tab, and when the browser closes).
// Backed up as request-rules.json, without the tabs' ones; rules that come from a file come in turned off.
import { KEY, LIMITS } from './constants.js';
import { withLock } from './store.js';
import { regexFilterRegex, conditionMatches, hostOf } from './request-rules-match.js';

export const RULE_ACTIONS = Object.freeze(['block', 'redirect', 'mock', 'headers', 'allow']);
export const MATCH_KINDS = Object.freeze(['filter', 'regex']);
// The kinds of request a rule can be limited to, and the browser's types each stands for.
export const REQUEST_TYPES = Object.freeze({
  script: ['script'], stylesheet: ['stylesheet'], image: ['image'], xhr: ['xmlhttprequest'], font: ['font'], media: ['media'],
  document: ['main_frame'], frame: ['sub_frame'], websocket: ['websocket'], other: ['other', 'ping', 'csp_report', 'object'],
});
export const REQUEST_TYPE_IDS = Object.freeze(Object.keys(REQUEST_TYPES));
export const REQUEST_METHODS = Object.freeze(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
export const HEADER_TARGETS = Object.freeze(['request', 'response']);
export const HEADER_OPERATIONS = Object.freeze(['set', 'append', 'remove']);
// The request headers the browser lets a rule append to (others: set or remove).
export const APPENDABLE_REQUEST_HEADERS = Object.freeze(['accept', 'accept-encoding', 'accept-language', 'access-control-request-headers', 'cache-control', 'connection', 'content-language', 'cookie', 'forwarded', 'if-match', 'if-none-match', 'keep-alive', 'range', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'user-agent', 'via', 'want-digest', 'x-forwarded-for']);
export const MOCK_TYPES = Object.freeze(['application/json', 'text/plain', 'text/html', 'text/javascript', 'text/css', 'image/svg+xml', 'application/xml']);
export const RULES_FILE_KIND = 'windowful-request-rules'; // what an exported set of rules says it is
// The browser's rule ids the rules get: dynamic ones from DYNAMIC_ID_BASE, session ones (a tab's) from SESSION_ID_BASE, each in
// a range of ID_RANGE (the extension's other session rules use 1 000 000 to 1 999 999).
export const DYNAMIC_ID_BASE = 2_000_000;
export const SESSION_ID_BASE = 2_100_000;
export const ID_RANGE = 100_000;
export const isOwnDnrId = (id, base) => Number.isInteger(id) && id > base && id <= base + ID_RANGE;
export const isRuleId = (value) => typeof value === 'string' && /^[a-z0-9]{1,24}$/.test(value);

const isTime = (value) => Number.isFinite(value) && value > 0;
const line = (value, maxLength) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength).trim();
const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const listOf = (value, allowed) => [...new Set((Array.isArray(value) ? value : []).filter((item) => allowed.includes(item)))];
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i;

export function newRuleId(now = Date.now()) {
  return (now.toString(36) + Math.random().toString(36).slice(2, 8)).slice(0, 24);
}
/** Initiator domains from a list or text ("example.com, *.cdn.net https://a.org/x"): lower case, without schemes, paths and "*.". */
export function cleanDomains(value) {
  const items = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/);
  const out = [];
  for (const item of items) {
    const domain = String(item ?? '').trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#:].*$/, '').replace(/^\*\.|^\./, '').replace(/\.$/, '');
    if (domain && !out.includes(domain) && out.length < LIMITS.REQUEST_RULE_DOMAINS_MAX) out.push(domain);
  }
  return out;
}
const isDomain = (domain) => /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(domain) || /^[0-9a-f:]+$/.test(domain);
function cleanHeader(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const header = String(raw.header ?? '').trim().slice(0, 200);
  if (!header) return null;
  const operation = pick(raw.operation, HEADER_OPERATIONS, 'set');
  return { target: pick(raw.target, HEADER_TARGETS, 'response'), operation, header, value: operation === 'remove' ? '' : String(raw.value ?? '').replace(/[\r\n]+/g, ' ').slice(0, LIMITS.REQUEST_RULE_HEADER_VALUE_MAX) };
}

/** One rule as kept, else null (no id, nothing it applies to). Its name defaults to its filter. */
export function cleanRule(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || !isRuleId(raw.id)) return null;
  const filter = String(raw.filter ?? '').trim().slice(0, LIMITS.REQUEST_RULE_FILTER_MAX);
  if (!filter) return null;
  const action = pick(raw.action, RULE_ACTIONS, 'block');
  return {
    id: raw.id,
    name: line(raw.name, LIMITS.REQUEST_RULE_NAME_MAX) || line(filter, LIMITS.REQUEST_RULE_NAME_MAX),
    enabled: raw.enabled !== false,
    action, match: pick(raw.match, MATCH_KINDS, 'filter'), filter,
    types: listOf(raw.types, REQUEST_TYPE_IDS), domains: cleanDomains(raw.domains), methods: listOf(raw.methods, REQUEST_METHODS),
    tabId: Number.isInteger(raw.tabId) && raw.tabId >= 0 ? raw.tabId : null,
    redirect: String(raw.redirect ?? '').trim().slice(0, LIMITS.REQUEST_RULE_FILTER_MAX),
    mockType: line(raw.mockType, 100) || 'application/json',
    mockBody: typeof raw.mockBody === 'string' ? raw.mockBody.slice(0, LIMITS.REQUEST_RULE_MOCK_MAX) : '',
    headers: (Array.isArray(raw.headers) ? raw.headers : []).map(cleanHeader).filter(Boolean).slice(0, LIMITS.REQUEST_RULE_HEADERS_MAX),
    created: isTime(raw.created) ? raw.created : now, updated: isTime(raw.updated) ? raw.updated : now,
  };
}
function cleanData(raw) {
  const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const ids = new Set(), rules = [];
  for (const item of Array.isArray(data.rules) ? data.rules : []) {
    const rule = cleanRule(item);
    if (!rule || ids.has(rule.id) || rules.length >= LIMITS.REQUEST_RULES_MAX) continue;
    ids.add(rule.id);
    rules.push(rule);
  }
  return { paused: data.paused === true, rules };
}
const freeId = (rules, now) => { let id = newRuleId(now); while (rules.some((rule) => rule.id === id)) id = newRuleId(now); return id; };

// ---------------------------------------------------------------- checking a rule
/** Whether a redirect address puts in groups of the regular expression (`\0`–`\9`). */
export const usesGroups = (rule) => rule.match === 'regex' && /\\\d/.test(rule.redirect);
const isAddress = (text) => { try { const url = new URL(text); return /^(https?|wss?|ftp|data|blob|file):$/.test(url.protocol) || url.protocol === 'chrome-extension:' || url.protocol === 'moz-extension:'; } catch { return false; } };
/**
 * What is wrong with a rule before it is given to the browser: [{ field, problem }] (none: fine). Fields 'filter', 'redirect',
 * 'mock', 'headers', 'domains'; problems: empty, ascii (a URL filter has only ASCII characters: write other letters
 * %-encoded or in punycode), anchor (|| followed by *), regex (not a valid regular expression), groups (\1 without a regular
 * expression), url (not a whole address), loop (redirects to an address it applies to again), big (the mock is too big),
 * none (no header), name (not a header’s name), value (no value), append (that request header can only be set or removed),
 * domain (not a domain).
 */
export function ruleProblems(rule) {
  const problems = [];
  const add = (field, problem) => problems.push({ field, problem });
  if (!rule || typeof rule !== 'object') return [{ field: 'filter', problem: 'empty' }];
  const filter = String(rule.filter ?? '').trim();
  if (!filter) add('filter', 'empty');
  else if (rule.match === 'regex') { if (!regexFilterRegex(filter)) add('filter', 'regex'); }
  else if (!/^[\x20-\x7e]*$/.test(filter)) add('filter', 'ascii');
  else if (filter.startsWith('||*')) add('filter', 'anchor');
  if (rule.action === 'redirect') {
    const target = String(rule.redirect ?? '').trim();
    if (!target) add('redirect', 'empty');
    else if (/\\\d/.test(target) && rule.match !== 'regex') add('redirect', 'groups');
    else if (!isAddress(target.replace(/\\\d/g, 'x'))) add('redirect', 'url');
    else if (!/\\\d/.test(target) && filter && conditionMatches(conditionOf({ ...rule, types: [], methods: [], domains: [], tabId: null }), { url: target, type: 'xmlhttprequest', method: 'get' })) add('redirect', 'loop');
  }
  if (rule.action === 'mock' && String(rule.mockBody ?? '').length >= LIMITS.REQUEST_RULE_MOCK_MAX) add('mock', 'big');
  if (rule.action === 'headers') {
    const headers = Array.isArray(rule.headers) ? rule.headers : [];
    if (!headers.length) add('headers', 'none');
    for (const header of headers) {
      if (!HEADER_NAME.test(String(header.header ?? '').trim())) { add('headers', 'name'); break; }
      if (header.operation !== 'remove' && !String(header.value ?? '').trim()) { add('headers', 'value'); break; }
      if (header.target === 'request' && header.operation === 'append' && !APPENDABLE_REQUEST_HEADERS.includes(String(header.header).trim().toLowerCase())) { add('headers', 'append'); break; }
    }
  }
  if (cleanDomains(rule.domains).some((domain) => !isDomain(domain))) add('domains', 'domain');
  return problems;
}

// ---------------------------------------------------------------- the browser's rules
/** UTF-8 text as base64 (a mock's body in its data: address). */
export function base64Of(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
/** The data: address a mock rule answers with. */
export const mockUrl = (rule) => `data:${rule.mockType.split(';')[0].replace(/[,\s]/g, '') || 'text/plain'};charset=utf-8;base64,${base64Of(rule.mockBody || '')}`;

/** A rule's declarativeNetRequest condition. */
export function conditionOf(rule) {
  const condition = rule.match === 'regex' ? { regexFilter: rule.filter } : { urlFilter: rule.filter };
  const types = [...new Set((rule.types || []).flatMap((type) => REQUEST_TYPES[type] || []))];
  if (types.length) condition.resourceTypes = types;
  if (rule.domains && rule.domains.length) condition.initiatorDomains = [...rule.domains];
  if (rule.methods && rule.methods.length) condition.requestMethods = [...rule.methods];
  if (Number.isInteger(rule.tabId)) condition.tabIds = [rule.tabId];
  return condition;
}
/** A rule's declarativeNetRequest action. */
export function actionOf(rule) {
  switch (rule.action) {
    case 'allow': return { type: 'allow' };
    case 'redirect': return { type: 'redirect', redirect: usesGroups(rule) ? { regexSubstitution: rule.redirect } : { url: rule.redirect } };
    case 'mock': return { type: 'redirect', redirect: { url: mockUrl(rule) } };
    case 'headers': {
      const action = { type: 'modifyHeaders' };
      for (const target of HEADER_TARGETS) {
        const list = rule.headers.filter((header) => header.target === target)
          .map((header) => (header.operation === 'remove' ? { header: header.header.toLowerCase(), operation: 'remove' } : { header: header.header.toLowerCase(), operation: header.operation, value: header.value }));
        if (list.length) action[target === 'request' ? 'requestHeaders' : 'responseHeaders'] = list;
      }
      return action;
    }
    default: return { type: 'block' };
  }
}
/** A rule as the browser's rule `id`, of `priority`. */
export const dnrRuleOf = (rule, id, priority) => ({ id, priority, action: actionOf(rule), condition: conditionOf(rule) });

/**
 * The browser's rules for the rules that are on (none while paused), in two lists of { rule, dnr }: `dynamic` (everywhere) and
 * `session` (one tab's: those of tabs not in `openTabs`, when given, left out). The first rule in the list has the highest
 * priority; each list's ids count up from its base.
 */
export function dnrPlan(data, openTabs = null) {
  const active = data.paused ? [] : data.rules.filter((rule) => rule.enabled && (!Number.isInteger(rule.tabId) || !openTabs || openTabs.has(rule.tabId)));
  const plan = { dynamic: [], session: [] };
  active.forEach((rule, index) => {
    const list = Number.isInteger(rule.tabId) ? plan.session : plan.dynamic;
    const id = (list === plan.session ? SESSION_ID_BASE : DYNAMIC_ID_BASE) + list.length + 1;
    list.push({ rule, dnr: dnrRuleOf(rule, id, active.length - index) });
  });
  return plan;
}
/**
 * The rules that change the requests of a page, as a function of its `url` and its tab's id: those that are on (and not all
 * paused) and are limited to sites the page is of (`domains`, the sites requests come from: its host or one above it) or to its
 * tab, or both. Rules for every site in every tab are left out (they would be every page's).
 */
export function pageRulesMatcher(data) {
  const scoped = data && !data.paused ? data.rules.filter((rule) => rule.enabled && (rule.domains.length || Number.isInteger(rule.tabId))) : [];
  return (url, tabId) => {
    if (!scoped.length || !/^https?:/i.test(url || '')) return [];
    const host = hostOf(url);
    return scoped.filter((rule) => (!Number.isInteger(rule.tabId) || rule.tabId === tabId)
      && (!rule.domains.length || rule.domains.some((domain) => host === domain || host.endsWith('.' + domain))));
  };
}

// ---------------------------------------------------------------- storage
export async function getRequestRules() {
  return cleanData((await chrome.storage.local.get(KEY.REQUEST_RULES))[KEY.REQUEST_RULES]);
}
/** Change the rules: `change(data)` edits { paused, rules } in place (or returns a new one). Resolves to what was written. */
export function updateRequestRules(change) {
  return withLock('request-rules', async () => {
    const data = await getRequestRules();
    const next = cleanData((await change(data)) || data);
    await chrome.storage.local.set({ [KEY.REQUEST_RULES]: next });
    return next;
  });
}
/** Save a rule: a new one (added at the top, or at `index`) or a change to one (in its place). Resolves to it, or null. */
export async function saveRequestRule(raw, { now = Date.now(), index = 0 } = {}) {
  let saved = null;
  await updateRequestRules((data) => {
    const at = raw && isRuleId(raw.id) ? data.rules.findIndex((rule) => rule.id === raw.id) : -1;
    if (at < 0 && data.rules.length >= LIMITS.REQUEST_RULES_MAX) return;
    const old = at >= 0 ? data.rules[at] : null;
    const rule = cleanRule({ ...(raw || {}), id: old ? old.id : isRuleId(raw && raw.id) ? raw.id : freeId(data.rules, now), created: old ? old.created : now, updated: now }, now);
    if (!rule) return;
    if (old) data.rules[at] = rule; else data.rules.splice(Math.max(0, Math.min(index, data.rules.length)), 0, rule);
    saved = rule;
  });
  return saved;
}
/** Turn a rule on or off. Resolves to it, or null. */
export async function setRequestRuleEnabled(id, enabled) {
  let changed = null;
  await updateRequestRules((data) => {
    const rule = data.rules.find((item) => item.id === id);
    if (rule) { rule.enabled = !!enabled; changed = rule; }
  });
  return changed;
}
/** Pause all the rules, or go on with them. */
export const setRequestRulesPaused = (paused) => updateRequestRules((data) => { data.paused = !!paused; });
/** Delete a rule. Resolves to { rule, index } (for an Undo: restoreRequestRule), or null. */
export async function removeRequestRule(id) {
  let removed = null;
  await updateRequestRules((data) => {
    const index = data.rules.findIndex((rule) => rule.id === id);
    if (index >= 0) removed = { rule: data.rules.splice(index, 1)[0], index };
  });
  return removed;
}
/** Put a deleted rule back where it was (Undo). Resolves to it, or null. */
export async function restoreRequestRule(raw, index = Infinity) {
  let restored = null;
  await updateRequestRules((data) => {
    const rule = cleanRule(raw);
    if (!rule || data.rules.some((other) => other.id === rule.id) || data.rules.length >= LIMITS.REQUEST_RULES_MAX) return;
    data.rules.splice(Math.max(0, Math.min(Number.isInteger(index) ? index : data.rules.length, data.rules.length)), 0, rule);
    restored = rule;
  });
  return restored;
}
/** A copy of a rule, named `name`, right after it and turned off. Resolves to it, or null. */
export async function duplicateRequestRule(id, name, now = Date.now()) {
  let copy = null;
  await updateRequestRules((data) => {
    const index = data.rules.findIndex((rule) => rule.id === id);
    if (index < 0 || data.rules.length >= LIMITS.REQUEST_RULES_MAX) return;
    copy = cleanRule({ ...data.rules[index], id: freeId(data.rules, now), name, enabled: false, created: now, updated: now }, now);
    if (copy) data.rules.splice(index + 1, 0, copy);
  });
  return copy;
}
/** Move a rule to `to` in the order (its priority). Resolves to the rules. */
export async function moveRequestRule(id, to) {
  return (await updateRequestRules((data) => {
    const from = data.rules.findIndex((rule) => rule.id === id);
    if (from < 0 || !Number.isInteger(to)) return;
    const [rule] = data.rules.splice(from, 1);
    data.rules.splice(Math.max(0, Math.min(to, data.rules.length)), 0, rule);
  })).rules;
}
/** Forget the rules of tabs that are closed (all tabs' rules when `openTabs` is null: the browser started). Resolves to how many went. */
export async function forgetTabRules(openTabs = null) {
  let gone = 0;
  const data = await getRequestRules();
  if (!data.rules.some((rule) => Number.isInteger(rule.tabId) && (!openTabs || !openTabs.has(rule.tabId)))) return 0;
  await updateRequestRules((current) => {
    const kept = current.rules.filter((rule) => !Number.isInteger(rule.tabId) || (openTabs && openTabs.has(rule.tabId)));
    gone = current.rules.length - kept.length;
    current.rules = kept;
  });
  return gone;
}

// ---------------------------------------------------------------- files
const portable = ({ name, action, match, filter, types, domains, methods, redirect, mockType, mockBody, headers }) => ({ name, action, match, filter, types, domains, methods, redirect, mockType, mockBody, headers });
/** Rules as a file's contents (an export): what it is, and each rule without its id, switch, tab and times. */
export const exportRequestRules = (rules) => ({ kind: RULES_FILE_KIND, version: 1, rules: rules.map(portable) });
/** The rules (portable, turned on as they were) for the backup's request-rules.json: those for everywhere, in order. */
export const backupRequestRules = (data) => data.rules.filter((rule) => !Number.isInteger(rule.tabId)).map((rule) => ({ ...portable(rule), enabled: rule.enabled, created: rule.created, updated: rule.updated }));
/** The rules of a file (exportRequestRules's, a list, or one rule), each with an id of its own and turned off, at the end.
 * Resolves to those added (none: not a file of rules, or no room). */
export async function importRequestRules(raw, now = Date.now()) {
  const given = raw && typeof raw === 'object' && raw.kind === RULES_FILE_KIND && Array.isArray(raw.rules) ? raw.rules : Array.isArray(raw) ? raw : raw && typeof raw === 'object' && raw.filter ? [raw] : [];
  const added = [];
  if (!given.length) return added;
  await updateRequestRules((data) => {
    for (const item of given) {
      if (data.rules.length >= LIMITS.REQUEST_RULES_MAX) break;
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rule = cleanRule({ ...portable(item), id: freeId(data.rules, now), enabled: false, created: now, updated: now }, now);
      if (rule) { data.rules.push(rule); added.push(rule); }
    }
  });
  return added;
}
/**
 * Add a backup's rules (request-rules.json's) to the ones here, at the end: one the same as a rule here (its name, action and
 * conditions) is left out, and what doesn't fit. Each comes in turned off, so nothing changes until it is turned on here.
 * Resolves to { added, updated, skipped, turnedOff } (turnedOff: those that were on in the backup).
 */
export function mergeRequestRules(items, now = Date.now()) {
  const out = { added: 0, updated: 0, skipped: 0, turnedOff: 0 };
  const keyOf = (rule) => JSON.stringify(portable(rule));
  return updateRequestRules((data) => {
    const have = new Set(data.rules.map(keyOf));
    for (const item of Array.isArray(items) ? items : []) {
      const given = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
      const rule = cleanRule({ ...given, id: freeId(data.rules, now), tabId: null, enabled: false }, now);
      if (!rule || have.has(keyOf(rule)) || data.rules.length >= LIMITS.REQUEST_RULES_MAX) { out.skipped++; continue; }
      if (given.enabled !== false) out.turnedOff++;
      data.rules.push(rule);
      have.add(keyOf(rule));
      out.added++;
    }
  }).then(() => out);
}
