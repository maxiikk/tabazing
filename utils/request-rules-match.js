// Which of the browser's declarativeNetRequest rules apply to a request, worked out the way the browser does, for the Request
// rules page's "Test a URL" box and for counting how often each rule applied (the browser tells only unpacked extensions:
// declarativeNetRequest.onRuleMatchedDebug, testMatchOutcome). Reads the rules as they are given to the browser
// (utils/request-rules.js: dnrRuleOf), so what is tested is what is registered.
//
// URL filters: `*` any characters, `|` at the start or the end anchors there, `||` at the start anchors at the start of the host
// or of one of its subdomains, `^` a separator (any character but a letter, a digit, `_ - . %`, or the end of the address);
// everything else is itself, letters in either case. Without anchors a filter may match anywhere in the address.

// Every request type the browser's rules know, and those a rule without types applies to (all but pages).
export const DNR_RESOURCE_TYPES = Object.freeze(['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'other']);
// When two rules of the same priority match, the one whose action comes first here wins (the browser's order).
const ACTION_ORDER = Object.freeze(['allow', 'allowAllRequests', 'block', 'upgradeScheme', 'redirect', 'modifyHeaders']);

const cache = new Map();
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** A URL filter as a regular expression (null: one the browser refuses: empty, not ASCII, or starting with ||*). */
export function urlFilterRegex(filter, caseSensitive = false) {
  const key = (caseSensitive ? '1' : '0') + filter;
  if (cache.has(key)) return cache.get(key);
  let regex = null;
  if (typeof filter === 'string' && filter && /^[\x20-\x7e]*$/.test(filter) && !filter.startsWith('||*')) {
    let rest = filter, head = '', tail = '';
    if (rest.startsWith('||')) { head = '^[a-z][a-z0-9+.-]*:\\/\\/(?:[^/?#@]*@)?(?:[^/?#]*\\.)?'; rest = rest.slice(2); }
    else if (rest.startsWith('|')) { head = '^'; rest = rest.slice(1); }
    if (rest.endsWith('|') && rest.length) { tail = '$'; rest = rest.slice(0, -1); }
    const body = [...rest].map((character) => (character === '*' ? '.*' : character === '^' ? '(?:[^a-zA-Z0-9_.%-]|$)' : escape(character))).join('');
    try { regex = new RegExp(head + body + tail, caseSensitive ? '' : 'i'); } catch { regex = null; }
  }
  if (cache.size > 500) cache.clear();
  cache.set(key, regex);
  return regex;
}
/** A regular expression filter as one JavaScript runs (null: not valid). The browser's RE2 knows less (no lookarounds, no
 * backreferences): utils/request-rules.js checks with the browser before saving. */
export function regexFilterRegex(source, caseSensitive = false) {
  const key = 'r' + (caseSensitive ? '1' : '0') + source;
  if (cache.has(key)) return cache.get(key);
  let regex = null;
  try { regex = typeof source === 'string' && source ? new RegExp(source, caseSensitive ? '' : 'i') : null; } catch { regex = null; }
  cache.set(key, regex);
  return regex;
}
/** The host of an address or origin, without its port ('' if none). */
export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch { return ''; }
}
const domainMatches = (host, domains) => domains.some((domain) => host === domain || host.endsWith('.' + domain));

/**
 * Whether a rule's condition (declarativeNetRequest's) applies to a request: { url, type (a request type), initiator (the
 * origin it came from, '' for none), method, tabId }.
 */
export function conditionMatches(condition, request) {
  if (!condition || !request || typeof request.url !== 'string') return false;
  const type = request.type || 'other';
  if (condition.resourceTypes ? !condition.resourceTypes.includes(type) : type === 'main_frame') return false;
  if (condition.excludedResourceTypes && condition.excludedResourceTypes.includes(type)) return false;
  const method = String(request.method || 'get').toLowerCase();
  if (condition.requestMethods && !condition.requestMethods.includes(method)) return false;
  if (condition.excludedRequestMethods && condition.excludedRequestMethods.includes(method)) return false;
  if (condition.tabIds && !condition.tabIds.includes(request.tabId)) return false;
  if (condition.initiatorDomains) {
    const host = hostOf(request.initiator || '');
    if (!host || !domainMatches(host, condition.initiatorDomains)) return false;
  }
  if (condition.requestDomains && !domainMatches(hostOf(request.url), condition.requestDomains)) return false;
  const caseSensitive = condition.isUrlFilterCaseSensitive === true;
  if (condition.regexFilter) { const regex = regexFilterRegex(condition.regexFilter, caseSensitive); return !!regex && regex.test(request.url); }
  if (condition.urlFilter) { const regex = urlFilterRegex(condition.urlFilter, caseSensitive); return !!regex && regex.test(request.url); }
  return true;
}

/** Where a redirect rule sends a request (`url` its address): the rule's address, or its substitution with `\0`–`\9` the
 * groups the regular expression found. */
export function redirectTarget(dnrRule, url) {
  const redirect = dnrRule && dnrRule.action && dnrRule.action.redirect;
  if (!redirect) return '';
  if (typeof redirect.url === 'string') return redirect.url;
  if (typeof redirect.regexSubstitution === 'string') {
    const regex = regexFilterRegex(dnrRule.condition.regexFilter, dnrRule.condition.isUrlFilterCaseSensitive === true);
    if (!regex) return '';
    return url.replace(regex, (...found) => redirect.regexSubstitution.replace(/\\(\d)/g, (whole, digit) => found[Number(digit)] ?? ''));
  }
  if (typeof redirect.extensionPath === 'string') return redirect.extensionPath;
  return '';
}

/**
 * What happens to a request, from `entries` ([{ rule, dnr }]: each rule with its declarativeNetRequest rule): `winner` the entry
 * whose action is taken (allow, block, redirect; null when none applies), `target` where it redirects to, and `headers` the
 * entries that change its headers (none when it is blocked or redirected; else those of a priority at least the allowing
 * rule's, in the order they apply).
 */
export function requestOutcome(entries, request) {
  const matching = entries.filter((entry) => entry && entry.dnr && conditionMatches(entry.dnr.condition, request));
  const rank = (entry) => ACTION_ORDER.indexOf(entry.dnr.action.type);
  const sorted = matching.slice().sort((one, other) => (other.dnr.priority || 1) - (one.dnr.priority || 1) || rank(one) - rank(other));
  const winner = sorted.find((entry) => entry.dnr.action.type !== 'modifyHeaders') || null;
  const floor = winner ? winner.dnr.priority || 1 : 0;
  const headers = winner && winner.dnr.action.type !== 'allow' ? [] : sorted.filter((entry) => entry.dnr.action.type === 'modifyHeaders' && (entry.dnr.priority || 1) >= floor);
  return { winner, target: winner && winner.dnr.action.type === 'redirect' ? redirectTarget(winner.dnr, request.url) : '', headers };
}
