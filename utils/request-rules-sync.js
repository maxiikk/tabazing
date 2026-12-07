// Request rules in the browser (the background's side of utils/request-rules.js): the rules that are on registered as
// declarativeNetRequest rules: dynamic ones for everywhere, session ones for a tab, each kind in its own range of ids so the
// extension's other session rules are never touched. Registered again whenever the rules change, and when the extension
// starts, is installed or updated: nothing is done when the browser has them already. A rule the browser refuses is left out
// (the others are registered one by one) and what the browser said is kept for the manager (KEY.REQUEST_RULE_ERRORS).
// How often each rule applied is counted from the requests seen (countRequest) since the browser started
// (KEY.REQUEST_RULE_HITS): the browser itself tells only unpacked extensions. Firefox won't redirect to the data: address a
// mock answers with: there webRequest does it (answerMock).
import { KEY } from './constants.js';
import { MOCKS_FROM_WEB_REQUEST } from './browser.js';
import { withLock } from './store.js';
import { getRequestRules, dnrPlan, isOwnDnrId, DYNAMIC_ID_BASE, SESSION_ID_BASE, ID_RANGE, ruleProblems, dnrRuleOf } from './request-rules.js';
import { requestOutcome } from './request-rules-match.js';

const HITS_WRITE_MILLISECONDS = 1000;
const CHECK_ID = SESSION_ID_BASE + ID_RANGE; // the last id of the tabs' range: a rule tried out (checkRequestRule)
const CHECK_DOMAIN = 'windowful-tabs-check.invalid'; // …only for requests to a domain that can't exist, and taken off at once
// Firefox's webRequest types under the names declarativeNetRequest gives them.
const WEB_REQUEST_TYPES = Object.freeze({ beacon: 'ping', imageset: 'image', object_subrequest: 'object' });

let registered = []; // [{ rule, dnr }] the rules the browser has now, in order (what requests are counted against)
let loaded = null; // the first registering since the background started (until it is done, `registered` isn't known)
let known = false; // …and once it is done
let hits = null, hitsTimer = 0;

const api = () => chrome.declarativeNetRequest;
/** What the browser said, without its "Rule with id …" start. */
export const browserMessage = (error) => String((error && error.message) || error || '').replace(/^Rule with id \d+\s*/i, '').trim().slice(0, 300);
/** The rule the browser is given for an entry: its own, but a mock's in Firefox is an "allow" rule of its priority, which ranks
 * it among the others as the browser would (the mocks' listener answers the request: answerMock). */
const browserRule = (entry) => (MOCKS_FROM_WEB_REQUEST && entry.rule.action === 'mock' ? { ...entry.dnr, action: { type: 'allow' } } : entry.dnr);
const sameRules = (have, want) => have.length === want.length
  && JSON.stringify(have.slice().sort((one, other) => one.id - other.id)) === JSON.stringify(want.map(browserRule).sort((one, other) => one.id - other.id));

// Brings the browser's rules of one kind ('Dynamic' | 'Session') up to `entries`; resolves to those it has.
async function apply(kind, base, entries, errors) {
  const get = api()[`get${kind}Rules`], update = api()[`update${kind}Rules`];
  if (!get || !update) return [];
  const have = (await get.call(api())).filter((rule) => isOwnDnrId(rule.id, base) && rule.id !== CHECK_ID);
  if (sameRules(have, entries)) return entries;
  const removeRuleIds = have.map((rule) => rule.id);
  try {
    await update.call(api(), { removeRuleIds, addRules: entries.map(browserRule) });
    return entries;
  } catch {
    await update.call(api(), { removeRuleIds }).catch(() => {});
    const added = [];
    for (const entry of entries) {
      try { await update.call(api(), { addRules: [browserRule(entry)] }); added.push(entry); } catch (error) { errors[entry.rule.id] = browserMessage(error); }
    }
    return added;
  }
}
/** Register the rules that are on (and only those). Resolves to { errors } ({ [rule id]: what the browser said }). */
export function syncRequestRules() {
  const run = withLock('request-rules-sync', async () => {
    if (!api()) return { errors: {} };
    const data = await getRequestRules();
    const openTabs = new Set((await chrome.tabs.query({}).catch(() => [])).map((tab) => tab.id));
    const plan = dnrPlan(data, openTabs);
    const errors = {};
    const dynamic = await apply('Dynamic', DYNAMIC_ID_BASE, plan.dynamic, errors);
    const session = await apply('Session', SESSION_ID_BASE, plan.session, errors);
    registered = [...dynamic, ...session];
    known = true;
    if (MOCKS_FROM_WEB_REQUEST) listenForMocks(registered.some((entry) => entry.rule.action === 'mock'));
    await chrome.storage.session.set({ [KEY.REQUEST_RULE_ERRORS]: errors }).catch(() => {});
    return { errors };
  });
  if (!loaded) loaded = run.catch(() => {});
  return run;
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
  const probe = browserRule({ rule, dnr: dnrRuleOf({ ...rule, tabId: null }, CHECK_ID, 1) });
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
/** A request webRequest saw, as requestOutcome reads it. */
const requestOf = (details) => ({ url: details.url, type: WEB_REQUEST_TYPES[details.type] || details.type, method: details.method, tabId: details.tabId, initiator: details.initiator || details.originUrl || details.documentUrl || '' });
/**
 * Count a request the rules may have acted on, as webRequest saw it: `event` 'redirect' (onBeforeRedirect: a redirect or a
 * mock answered it), 'error' (onErrorOccurred: a block) or 'response' (onResponseStarted: an exception let it through, header
 * rules changed it). Resolves to the ids of the rules counted.
 */
export async function countRequest(event, details, now = Date.now()) {
  if (!registered.length || !details || typeof details.url !== 'string') return [];
  const { winner, headers } = requestOutcome(registered, requestOf(details));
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

// ---------------------------------------------------------------- mocks in Firefox
// Firefox's declarativeNetRequest won't redirect to a data: address: there a mock is given to it as an "allow" rule
// (browserRule), and a blocking webRequest listener sends the request to the mock's data: address when the mock is what applies.
// The listener is there only while a mock is on (it holds every request a moment). The background page's localStorage says so
// as the background starts: Firefox starts a stopped background for the listeners it added as it started, and holds the request
// until they have answered.
const MOCKS_ON = 'requestRuleMocks';
function mockAnswer(details) {
  const { winner, target } = requestOutcome(registered, requestOf(details));
  return winner && winner.rule.action === 'mock' && target.startsWith('data:') ? { redirectUrl: target } : {};
}
/** The mocks' webRequest listener: where a request goes (the rules known first, when the background has just started). */
export function answerMock(details) {
  if (!details || typeof details.url !== 'string' || details.url.startsWith('data:')) return {};
  if (known) return mockAnswer(details);
  if (!loaded) syncRequestRules().catch(() => {});
  return loaded.then(() => mockAnswer(details));
}
function listenForMocks(on) {
  const event = chrome.webRequest && chrome.webRequest.onBeforeRequest;
  try { if (on) localStorage.setItem(MOCKS_ON, '1'); else localStorage.removeItem(MOCKS_ON); } catch { /* no localStorage: added as the rules are registered */ }
  if (!event || on === event.hasListener(answerMock)) return;
  if (on) event.addListener(answerMock, { urls: ['<all_urls>'] }, ['blocking']);
  else event.removeListener(answerMock);
}
/** As the background starts (Firefox): the mocks' listener, at once, when a mock was on. */
export function listenForMocksAtStart() {
  if (!MOCKS_FROM_WEB_REQUEST) return;
  let on = false;
  try { on = localStorage.getItem(MOCKS_ON) === '1'; } catch { on = false; }
  if (on) listenForMocks(true);
}
