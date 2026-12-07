// utils/request-rules.js: rules as kept, what is wrong with one, the browser's rules they become (every action, regular
// expression substitution, headers, priorities, a tab's rules as session rules, ids that never collide), storage, files, backup.
import { describe, it, expect } from 'vitest';
import { KEY, LIMITS } from '../../utils/constants.js';
import {
  cleanRule, cleanDomains, ruleProblems, conditionOf, actionOf, dnrRuleOf, dnrPlan, pageRulesMatcher, mockUrl, isOwnDnrId, DYNAMIC_ID_BASE, SESSION_ID_BASE, ID_RANGE,
  getRequestRules, saveRequestRule, setRequestRuleEnabled, setRequestRulesPaused, removeRequestRule, restoreRequestRule, duplicateRequestRule, moveRequestRule,
  forgetTabRules, exportRequestRules, backupRequestRules, importRequestRules, mergeRequestRules, RULES_FILE_KIND,
} from '../../utils/request-rules.js';

const rule = (fields = {}) => cleanRule({ id: 'r1', filter: '||ads.example^', ...fields }, 1000);
const stored = () => chrome.storage.local._data.get(KEY.REQUEST_RULES);
const problemsOf = (fields) => ruleProblems({ action: 'block', match: 'filter', filter: '||example.com^', ...fields });

describe('a rule as kept', () => {
  it('fills in what is missing, keeps only known values, names it after its filter', () => {
    expect(rule({ types: ['script', 'nope', 'script'], methods: ['post', 'BREW'], action: 'explode', match: 'glob', tabId: -1, headers: [{ header: ' x-a ', value: 'one\ntwo' }, { value: 'no name' }] })).toEqual({
      id: 'r1', name: '||ads.example^', enabled: true, action: 'block', match: 'filter', filter: '||ads.example^', types: ['script'], domains: [], methods: ['post'], tabId: null,
      redirect: '', mockType: 'application/json', mockBody: '', headers: [{ target: 'response', operation: 'set', header: 'x-a', value: 'one two' }], created: 1000, updated: 1000,
    });
  });
  it('is nothing without an id or a filter', () => {
    expect(cleanRule({ filter: 'x' })).toBeNull();
    expect(cleanRule({ id: 'r1', filter: '  ' })).toBeNull();
    expect(cleanRule({ id: 'Bad id!', filter: 'x' })).toBeNull();
  });
  it('reads initiator domains from text: lower case, no scheme, path, port or "*.", each once', () => {
    expect(cleanDomains('Example.com, *.cdn.net https://a.org/x a.org:8080; .b.io')).toEqual(['example.com', 'cdn.net', 'a.org', 'b.io']);
  });
  it('a header removed has no value', () => {
    expect(rule({ action: 'headers', headers: [{ target: 'request', operation: 'remove', header: 'Cookie', value: 'x' }] }).headers).toEqual([{ target: 'request', operation: 'remove', header: 'Cookie', value: '' }]);
  });
});

describe('what is wrong with a rule', () => {
  it('nothing, for a plain block', () => expect(problemsOf({})).toEqual([]));
  it('no filter; a URL filter with other than ASCII; one starting with ||*', () => {
    expect(problemsOf({ filter: ' ' })).toEqual([{ field: 'filter', problem: 'empty' }]);
    expect(problemsOf({ filter: '||παράδειγμα.gr' })).toEqual([{ field: 'filter', problem: 'ascii' }]);
    expect(problemsOf({ filter: '||*.example.com' })).toEqual([{ field: 'filter', problem: 'anchor' }]);
  });
  it('a regular expression that isn’t one', () => expect(problemsOf({ match: 'regex', filter: '^https://(a' })).toEqual([{ field: 'filter', problem: 'regex' }]));
  it('a redirect: nowhere, groups without a regular expression, not an address, back to itself', () => {
    expect(problemsOf({ action: 'redirect', redirect: '' })).toEqual([{ field: 'redirect', problem: 'empty' }]);
    expect(problemsOf({ action: 'redirect', redirect: 'https://x.test/\\1' })).toEqual([{ field: 'redirect', problem: 'groups' }]);
    expect(problemsOf({ action: 'redirect', redirect: 'localhost:5173/app.js' })).toEqual([{ field: 'redirect', problem: 'url' }]);
    expect(problemsOf({ action: 'redirect', filter: '||example.com^', redirect: 'https://example.com/other.js' })).toEqual([{ field: 'redirect', problem: 'loop' }]);
    expect(problemsOf({ action: 'redirect', filter: '||cdn.example.com/app.*.js', redirect: 'http://localhost:5173/app.js' })).toEqual([]);
    expect(problemsOf({ action: 'redirect', match: 'regex', filter: '^https://cdn\\.example\\.com/(.*)$', redirect: 'http://localhost:5173/\\1' })).toEqual([]);
  });
  it('a mock too big', () => expect(problemsOf({ action: 'mock', mockBody: 'x'.repeat(LIMITS.REQUEST_RULE_MOCK_MAX) })).toEqual([{ field: 'mock', problem: 'big' }]));
  it('headers: none, a bad name, no value, appending to a request header that can’t take it', () => {
    expect(problemsOf({ action: 'headers', headers: [] })).toEqual([{ field: 'headers', problem: 'none' }]);
    expect(problemsOf({ action: 'headers', headers: [{ target: 'response', operation: 'set', header: 'bad name', value: '1' }] })).toEqual([{ field: 'headers', problem: 'name' }]);
    expect(problemsOf({ action: 'headers', headers: [{ target: 'response', operation: 'set', header: 'x-a', value: ' ' }] })).toEqual([{ field: 'headers', problem: 'value' }]);
    expect(problemsOf({ action: 'headers', headers: [{ target: 'request', operation: 'append', header: 'Authorization', value: 'x' }] })).toEqual([{ field: 'headers', problem: 'append' }]);
    expect(problemsOf({ action: 'headers', headers: [{ target: 'request', operation: 'append', header: 'Cookie', value: 'a=1' }, { target: 'response', operation: 'remove', header: 'content-security-policy' }] })).toEqual([]);
  });
  it('initiator sites that aren’t domains', () => {
    expect(problemsOf({ domains: 'shop.example, 192.168.0.1' })).toEqual([]);
    expect(problemsOf({ domains: 'ex_ample.com' })).toEqual([{ field: 'domains', problem: 'domain' }]);
  });
});

describe('the browser’s rules', () => {
  it('a block: its URL filter, kinds as the browser’s types, initiator domains, methods', () => {
    expect(dnrRuleOf(rule({ types: ['script', 'xhr', 'other'], domains: ['shop.example'], methods: ['get', 'post'] }), 7, 3)).toEqual({
      id: 7, priority: 3, action: { type: 'block' },
      condition: { urlFilter: '||ads.example^', resourceTypes: ['script', 'xmlhttprequest', 'other', 'ping', 'csp_report', 'object'], initiatorDomains: ['shop.example'], requestMethods: ['get', 'post'] },
    });
  });
  it('a tab’s rule applies in its tab only; an allow is an allow', () => {
    expect(conditionOf(rule({ tabId: 12 }))).toEqual({ urlFilter: '||ads.example^', tabIds: [12] });
    expect(actionOf(rule({ action: 'allow' }))).toEqual({ type: 'allow' });
  });
  it('a redirect to an address, or (a regular expression with groups) a substitution', () => {
    expect(actionOf(rule({ action: 'redirect', filter: '||cdn.example.com/app.*.js', redirect: 'http://localhost:5173/app.js' }))).toEqual({ type: 'redirect', redirect: { url: 'http://localhost:5173/app.js' } });
    const regex = rule({ action: 'redirect', match: 'regex', filter: '^https://cdn\\.example\\.com/(.*)$', redirect: 'http://localhost:5173/\\1' });
    expect(dnrRuleOf(regex, 1, 1)).toEqual({ id: 1, priority: 1, action: { type: 'redirect', redirect: { regexSubstitution: 'http://localhost:5173/\\1' } }, condition: { regexFilter: '^https://cdn\\.example\\.com/(.*)$' } });
  });
  it('a mock: a redirect to a data: address holding its body (UTF-8, base64) and type', () => {
    const mock = rule({ action: 'mock', mockType: 'application/json; charset=x', mockBody: '{"ok":"ναι"}' });
    expect(mockUrl(mock)).toBe('data:application/json;charset=utf-8;base64,' + Buffer.from('{"ok":"ναι"}', 'utf8').toString('base64'));
    expect(actionOf(mock)).toEqual({ type: 'redirect', redirect: { url: mockUrl(mock) } });
  });
  it('headers: request and response ones apart, names in lower case, removed ones without a value', () => {
    expect(actionOf(rule({ action: 'headers', headers: [
      { target: 'response', operation: 'set', header: 'Access-Control-Allow-Origin', value: '*' },
      { target: 'response', operation: 'remove', header: 'Content-Security-Policy' },
      { target: 'request', operation: 'set', header: 'User-Agent', value: 'Test/1' },
      { target: 'request', operation: 'append', header: 'Cookie', value: 'a=1' },
    ] }))).toEqual({
      type: 'modifyHeaders',
      requestHeaders: [{ header: 'user-agent', operation: 'set', value: 'Test/1' }, { header: 'cookie', operation: 'append', value: 'a=1' }],
      responseHeaders: [{ header: 'access-control-allow-origin', operation: 'set', value: '*' }, { header: 'content-security-policy', operation: 'remove' }],
    });
  });

  it('the plan: the rules that are on, the first the highest priority; everywhere ones dynamic, tabs’ ones session, each from its own base', () => {
    const data = { paused: false, rules: [rule({ id: 'a' }), rule({ id: 'b', tabId: 5 }), rule({ id: 'c', enabled: false }), rule({ id: 'd' }), rule({ id: 'e', tabId: 9 })] };
    const plan = dnrPlan(data);
    expect(plan.dynamic.map((entry) => [entry.rule.id, entry.dnr.id, entry.dnr.priority])).toEqual([['a', DYNAMIC_ID_BASE + 1, 4], ['d', DYNAMIC_ID_BASE + 2, 2]]);
    expect(plan.session.map((entry) => [entry.rule.id, entry.dnr.id, entry.dnr.priority])).toEqual([['b', SESSION_ID_BASE + 1, 3], ['e', SESSION_ID_BASE + 2, 1]]);
    expect(dnrPlan(data, new Set([5])).session.map((entry) => entry.rule.id)).toEqual(['b']);
    expect(dnrPlan({ ...data, paused: true })).toEqual({ dynamic: [], session: [] });
  });
  it('its ids never meet the extension’s other session rules (1 000 000–1 999 999) or each other, even with every rule on', () => {
    const rules = Array.from({ length: LIMITS.REQUEST_RULES_MAX }, (unused, i) => rule({ id: 'r' + i, tabId: i % 2 ? i : null }));
    const plan = dnrPlan({ paused: false, rules });
    const ids = [...plan.dynamic, ...plan.session].map((entry) => entry.dnr.id);
    expect(new Set(ids).size).toBe(rules.length);
    expect(plan.dynamic.every((entry) => isOwnDnrId(entry.dnr.id, DYNAMIC_ID_BASE))).toBe(true);
    expect(plan.session.every((entry) => isOwnDnrId(entry.dnr.id, SESSION_ID_BASE) && entry.dnr.id < SESSION_ID_BASE + ID_RANGE)).toBe(true);
    expect(ids.every((id) => id >= 2_000_000)).toBe(true);
  });
  it('the rules a page’s requests get, as the cards ask: on, limited to its site (or one above it) or to its tab, not paused', () => {
    const data = { paused: false, rules: [rule({ id: 'all' }), rule({ id: 'site', domains: ['example.com'] }), rule({ id: 'tab', tabId: 5 }),
      rule({ id: 'both', domains: ['shop.example.com'], tabId: 7 }), rule({ id: 'off', domains: ['example.com'], enabled: false })] };
    const rulesOf = pageRulesMatcher(data);
    const idsOf = (url, tabId) => rulesOf(url, tabId).map((found) => found.id);
    expect(idsOf('https://example.com/a', 1)).toEqual(['site']);
    expect(idsOf('https://shop.example.com/', 5)).toEqual(['site', 'tab']);
    expect(idsOf('https://shop.example.com/', 7)).toEqual(['site', 'both']);
    expect(idsOf('https://notexample.com/', 1)).toEqual([]);
    expect(idsOf('chrome://settings/', 5)).toEqual([]);
    expect(pageRulesMatcher({ ...data, paused: true })('https://example.com/', 5)).toEqual([]);
    expect(pageRulesMatcher(null)('https://example.com/', 5)).toEqual([]);
  });
});

describe('the rules in storage', () => {
  it('a new rule goes on top; a change stays in place, keeping when it was made', async () => {
    const first = await saveRequestRule({ filter: '||a.example^' }, { now: 10 });
    const second = await saveRequestRule({ filter: '||b.example^' }, { now: 20 });
    expect((await getRequestRules()).rules.map((item) => item.id)).toEqual([second.id, first.id]);
    const changed = await saveRequestRule({ ...first, name: 'A' }, { now: 30 });
    expect(changed).toMatchObject({ id: first.id, name: 'A', created: 10, updated: 30 });
    expect(stored().rules.map((item) => item.name)).toEqual(['||b.example^', 'A']);
  });
  it('no room: nothing saved', async () => {
    chrome.storage.local._data.set(KEY.REQUEST_RULES, { rules: Array.from({ length: LIMITS.REQUEST_RULES_MAX }, (unused, i) => ({ id: 'r' + i, filter: 'x' + i })) });
    expect(await saveRequestRule({ filter: 'one more' })).toBeNull();
    expect(stored().rules).toHaveLength(LIMITS.REQUEST_RULES_MAX);
  });
  it('turned off, paused, moved, duplicated (off, right after it), deleted and put back', async () => {
    const one = await saveRequestRule({ filter: 'one' }, { now: 1 });
    const two = await saveRequestRule({ filter: 'two' }, { now: 2 });
    await setRequestRuleEnabled(one.id, false);
    await setRequestRulesPaused(true);
    expect(stored()).toMatchObject({ paused: true, rules: [{ id: two.id }, { id: one.id, enabled: false }] });
    expect((await moveRequestRule(one.id, 0)).map((item) => item.id)).toEqual([one.id, two.id]);
    const copy = await duplicateRequestRule(two.id, 'two (copy)', 3);
    expect(stored().rules.map((item) => [item.name, item.enabled])).toEqual([['one', false], ['two', true], ['two (copy)', false]]);
    const removed = await removeRequestRule(two.id);
    expect(removed.index).toBe(1);
    await restoreRequestRule(removed.rule, removed.index);
    expect(stored().rules.map((item) => item.id)).toEqual([one.id, two.id, copy.id]);
  });
  it('the rules of closed tabs are forgotten (all tabs’ ones when the browser starts again)', async () => {
    await saveRequestRule({ filter: 'everywhere' });
    await saveRequestRule({ filter: 'tab 4', tabId: 4 });
    await saveRequestRule({ filter: 'tab 5', tabId: 5 });
    expect(await forgetTabRules(new Set([4]))).toBe(1);
    expect(stored().rules.map((item) => item.filter)).toEqual(['tab 4', 'everywhere']);
    expect(await forgetTabRules()).toBe(1);
    expect(stored().rules.map((item) => item.filter)).toEqual(['everywhere']);
  });
});

describe('files and the backup', () => {
  it('an export has each rule without its id, switch, tab and times; importing it adds them at the end, turned off', async () => {
    const kept = await saveRequestRule({ filter: 'kept' });
    const file = exportRequestRules([rule({ name: 'Ads', tabId: 3 })]);
    expect(file).toEqual({ kind: RULES_FILE_KIND, version: 1, rules: [{ name: 'Ads', action: 'block', match: 'filter', filter: '||ads.example^', types: [], domains: [], methods: [], redirect: '', mockType: 'application/json', mockBody: '', headers: [] }] });
    const added = await importRequestRules(JSON.parse(JSON.stringify(file)), 50);
    expect(added).toHaveLength(1);
    expect(stored().rules.map((item) => [item.id === kept.id, item.name, item.enabled, item.tabId])).toEqual([[true, 'kept', true, null], [false, 'Ads', false, null]]);
    expect(await importRequestRules({ something: 'else' })).toEqual([]);
  });
  it('the backup leaves out the tabs’ rules; merging adds only what isn’t here, turned off, and counts those that were on', async () => {
    const here = await saveRequestRule({ name: 'Same', filter: 'same' });
    await saveRequestRule({ filter: 'only in a tab', tabId: 8 });
    const backup = backupRequestRules(await getRequestRules());
    expect(backup.map((item) => item.name)).toEqual(['Same']);
    const result = await mergeRequestRules([...backup, { name: 'New', filter: 'new', enabled: true }, { name: 'Was off', filter: 'off', enabled: false }, 'junk']);
    expect(result).toEqual({ added: 2, updated: 0, skipped: 2, turnedOff: 1 });
    expect(stored().rules.map((item) => [item.name, item.enabled])).toEqual([['only in a tab', true], ['Same', true], ['New', false], ['Was off', false]]);
    expect(stored().rules.find((item) => item.id === here.id)).toBeTruthy();
  });
});
