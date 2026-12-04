// Request rules in the browser (the background's side of utils/request-rules.js): the rules that are on registered as
// declarativeNetRequest rules: dynamic ones for everywhere, session ones for a tab, each kind in its own range of ids so the
// extension's other session rules are never touched. Registered again whenever the rules change, and when the extension
// starts, is installed or updated: nothing is done when the browser has them already. A rule the browser refuses is left out
// (the others are registered one by one) and what the browser said is kept for the manager (KEY.REQUEST_RULE_ERRORS).
// How often each rule applied is counted from the requests seen (countRequest) since the browser started
// (KEY.REQUEST_RULE_HITS): the browser itself tells only unpacked extensions.
import { KEY } from './constants.js';
import { withLock } from './store.js';
import { getRequestRules, dnrPlan, isOwnDnrId, DYNAMIC_ID_BASE, SESSION_ID_BASE, ID_RANGE, ruleProblems, dnrRuleOf } from './request-rules.js';
import { requestOutcome } from './request-rules-match.js';

const HITS_WRITE_MILLISECONDS = 1000;
const CHECK_ID = SESSION_ID_BASE + ID_RANGE; // the last id of the tabs' range: a rule tried out (checkRequestRule)
const CHECK_DOMAIN = 'windowful-tabs-check.invalid'; // …only for requests to a domain that can't exist, and taken off at once

let registered = []; // [{ rule, dnr }] the rules the browser has now, in order (what requests are counted against)
let hits = null, hitsTimer = 0;

const api = () => chrome.declarativeNetRequest;
/** What the browser said, without its "Rule with id …" start. */
export const browserMessage = (error) => String((error && error.message) || error || '').replace(/^Rule with id \d+\s*/i, '').trim().slice(0, 300);
const sameRules = (have, want) => have.length === want.length
  && JSON.stringify(have.slice().sort((one, other) => one.id - other.id)) === JSON.stringify(want.map((entry) => entry.dnr).sort((one, other) => one.id - other.id));

// Brings the browser's rules of one kind ('Dynamic' | 'Session') up to `entries`; resolves to those it has.
async function apply(kind, base, entries, errors) {
  const get = api()[`get${kind}Rules`], update = api()[`update${kind}Rules`];
  if (!get || !update) return [];
  const have = (await get.call(api())).filter((rule) => isOwnDnrId(rule.id, base) && rule.id !== CHECK_ID);
  if (sameRules(have, entries)) return entries;
  const removeRuleIds = have.map((rule) => rule.id);
  try {
    await update.call(api(), { removeRuleIds, addRules: entries.map((entry) => entry.dnr) });
    return entries;
  } catch {
    await update.call(api(), { removeRuleIds }).catch(() => {});
    const added = [];
    for (const entry of entries) {
      try { await update.call(api(), { addRules: [entry.dnr] }); added.push(entry); } catch (error) { errors[entry.rule.id] = browserMessage(error); }
    }
    return added;
  }
}
/** Register the rules that are on (and only those). Resolves to { errors } ({ [rule id]: what the browser said }). */
export function syncRequestRules() {
  return withLock('request-rules-sync', async () => {
    if (!api()) return { errors: {} };
    const data = await getRequestRules();
    const openTabs = new Set((await chrome.tabs.query({}).catch(() => [])).map((tab) => tab.id));
    const plan = dnrPlan(data, openTabs);
    const errors = {};
    const dynamic = await apply('Dynamic', DYNAMIC_ID_BASE, plan.dynamic, errors);
    const session = await apply('Session', SESSION_ID_BASE, plan.session, errors);
    registered = [...dynamic, ...session];
    await chrome.storage.session.set({ [KEY.REQUEST_RULE_ERRORS]: errors }).catch(() => {});
    return { errors };
  });
}
export async function requestRuleErrors() {
  const stored = (await chrome.storage.session.get(KEY.REQUEST_RULE_ERRORS).catch(() => ({})))[KEY.REQUEST_RULE_ERRORS];
  return stored && typeof stored === 'object' ? stored : {};
}

/**
 * What is wrong with a rule, the browser asked too (before it is saved): its own checks (ruleProblems), then whether the
 * browser takes its regular expression, then the rule tried out as a session rule that can apply to nothing. Resolves to
 * { problems, message } (message: what the browser said, '' if it took it).
 */
export async function checkRequestRule(rule) {
  const problems = ruleProblems(rule);
  if (problems.length || !api()) return { problems, message: '' };
  if (rule.match === 'regex' && api().isRegexSupported) {
    const answer = await api().isRegexSupported({ regex: rule.filter }).catch(() => ({ isSupported: true }));
    if (answer && answer.isSupported === false) return { problems: [{ field: 'filter', problem: answer.reason === 'memoryLimitExceeded' ? 'memory' : 'browser-regex' }], message: '' };
  }
  const probe = dnrRuleOf({ ...rule, tabId: null }, CHECK_ID, 1);
  probe.condition.requestDomains = [CHECK_DOMAIN];
  try {
    await api().updateSessionRules({ removeRuleIds: [CHECK_ID], addRules: [probe] });
  } catch (error) {
    return { problems: [{ field: 'browser', problem: 'browser' }], message: browserMessage(error) };
  } finally {
    await api().updateSessionRules({ removeRuleIds: [CHECK_ID] }).catch(() => {});
  }
  return { problems: [], message: '' };
}

// ---------------------------------------------------------------- how often each rule applied
/** The counts: { [rule id]: { count, last } }. */
export async function requestRuleHits() {
  if (hits) return hits;
  const stored = (await chrome.storage.session.get(KEY.REQUEST_RULE_HITS).catch(() => ({})))[KEY.REQUEST_RULE_HITS];
  hits = stored && typeof stored === 'object' ? stored : {};
  return hits;
}
export async function clearRequestRuleHits() {
  hits = {};
  clearTimeout(hitsTimer);
  await chrome.storage.session.set({ [KEY.REQUEST_RULE_HITS]: {} }).catch(() => {});
}
async function count(ruleIds, now) {
  const counts = await requestRuleHits();
  for (const id of ruleIds) counts[id] = { count: ((counts[id] && counts[id].count) || 0) + 1, last: now };
  clearTimeout(hitsTimer);
  hitsTimer = setTimeout(() => { chrome.storage.session.set({ [KEY.REQUEST_RULE_HITS]: hits }).catch(() => {}); }, HITS_WRITE_MILLISECONDS);
}
/**
 * Count a request the rules may have acted on, as webRequest saw it: `event` 'redirect' (onBeforeRedirect: a redirect or a
 * mock answered it), 'error' (onErrorOccurred: a block) or 'response' (onResponseStarted: an exception let it through, header
 * rules changed it). Resolves to the ids of the rules counted.
 */
export async function countRequest(event, details, now = Date.now()) {
  if (!registered.length || !details || typeof details.url !== 'string') return [];
  const request = { url: details.url, type: details.type, method: details.method, tabId: details.tabId, initiator: details.initiator || details.originUrl || details.documentUrl || '' };
  const { winner, headers } = requestOutcome(registered, request);
  const action = winner ? winner.dnr.action.type : '';
  const ids = [];
  if (event === 'redirect' && action === 'redirect') ids.push(winner.rule.id);
  else if (event === 'error' && action === 'block') ids.push(winner.rule.id);
  else if (event === 'response') {
    if (action === 'allow') ids.push(winner.rule.id);
    for (const entry of headers) ids.push(entry.rule.id);
  }
  if (ids.length) await count(ids, now);
  return ids;
}
