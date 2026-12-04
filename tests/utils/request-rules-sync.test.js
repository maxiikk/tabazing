// utils/request-rules-sync.js: the rules that are on registered with the browser (dynamic ones for everywhere, session ones for a
// tab, in their own ranges of ids, the extension's other rules untouched), only when something changed; rules the browser refuses
// left out with what it said; a rule checked with the browser before it is saved; how often each rule applied.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { KEY } from '../../utils/constants.js';
import { saveRequestRule, setRequestRulesPaused, DYNAMIC_ID_BASE, SESSION_ID_BASE } from '../../utils/request-rules.js';

let sync;
const dynamicIds = () => [...chrome._data.dynamicRules.keys()].sort();
const sessionIds = () => [...chrome._data.sessionRules.keys()].sort();
beforeEach(async () => {
  vi.resetModules();
  sync = await import('../../utils/request-rules-sync.js');
});

describe('registering the rules', () => {
  it('everywhere ones as dynamic rules, a tab’s as session rules; the extension’s own session rules stay', async () => {
    const tab = chrome._addTab({ url: 'https://shop.example/' });
    chrome._data.sessionRules.set(1_000_001, { id: 1_000_001, priority: 1, action: { type: 'block' }, condition: { urlFilter: 'other' } });
    await saveRequestRule({ filter: 'everywhere' });
    await saveRequestRule({ filter: 'in a tab', tabId: tab.id });
    await saveRequestRule({ filter: 'a closed tab', tabId: 999 });
    expect(await sync.syncRequestRules()).toEqual({ errors: {} });
    expect(dynamicIds()).toEqual([DYNAMIC_ID_BASE + 1]);
    expect(sessionIds()).toEqual([1_000_001, SESSION_ID_BASE + 1]);
    expect(chrome._data.sessionRules.get(SESSION_ID_BASE + 1).condition).toEqual({ urlFilter: 'in a tab', tabIds: [tab.id] });
  });
  it('again with nothing changed: the browser isn’t asked to change anything', async () => {
    await saveRequestRule({ filter: 'one' });
    await sync.syncRequestRules();
    chrome.declarativeNetRequest.updateDynamicRules.mockClear();
    await sync.syncRequestRules();
    expect(chrome.declarativeNetRequest.updateDynamicRules).not.toHaveBeenCalled();
  });
  it('paused: every rule taken off; reordered: the priorities follow', async () => {
    const first = await saveRequestRule({ filter: 'first' });
    await saveRequestRule({ filter: 'second' });
    await sync.syncRequestRules();
    expect([...chrome._data.dynamicRules.values()].map((rule) => [rule.condition.urlFilter, rule.priority])).toEqual([['second', 2], ['first', 1]]);
    await setRequestRulesPaused(true);
    await sync.syncRequestRules();
    expect(dynamicIds()).toEqual([]);
    expect(first).toBeTruthy();
  });
  it('a rule the browser refuses is left out, the others registered, and what it said kept for the page', async () => {
    const bad = await saveRequestRule({ filter: 'bad' });
    await saveRequestRule({ filter: 'good' });
    const real = chrome.declarativeNetRequest.updateDynamicRules;
    chrome.declarativeNetRequest.updateDynamicRules = vi.fn(async (options) => {
      if ((options.addRules || []).some((rule) => rule.condition.urlFilter === 'bad')) throw new Error(`Rule with id ${DYNAMIC_ID_BASE + 2} is too complex.`);
      return real(options);
    });
    const { errors } = await sync.syncRequestRules().finally(() => { chrome.declarativeNetRequest.updateDynamicRules = real; });
    expect(errors).toEqual({ [bad.id]: 'is too complex.' });
    expect([...chrome._data.dynamicRules.values()].map((rule) => rule.condition.urlFilter)).toEqual(['good']);
    expect(await sync.requestRuleErrors()).toEqual(errors);
  });
});

describe('checking a rule with the browser', () => {
  const rule = (fields) => ({ id: 'check', name: 'x', enabled: true, action: 'block', match: 'filter', filter: '||a.example^', types: [], domains: [], methods: [], tabId: null, redirect: '', mockType: 'text/plain', mockBody: '', headers: [], ...fields });
  it('its own problems first, without asking the browser', async () => {
    expect(await sync.checkRequestRule(rule({ filter: '' }))).toEqual({ problems: [{ field: 'filter', problem: 'empty' }], message: '' });
    expect(chrome.declarativeNetRequest.updateSessionRules).not.toHaveBeenCalled();
  });
  it('a regular expression the browser’s RE2 can’t read', async () => {
    expect(await sync.checkRequestRule(rule({ match: 'regex', filter: '^https://a(?=b)' }))).toEqual({ problems: [{ field: 'filter', problem: 'browser-regex' }], message: '' });
    chrome.declarativeNetRequest.isRegexSupported.mockResolvedValueOnce({ isSupported: false, reason: 'memoryLimitExceeded' });
    expect((await sync.checkRequestRule(rule({ match: 'regex', filter: '^(a+)+$' }))).problems).toEqual([{ field: 'filter', problem: 'memory' }]);
  });
  it('tried out as a session rule for a domain that can’t exist, and taken off again; refused: what the browser said', async () => {
    expect(await sync.checkRequestRule(rule({}))).toEqual({ problems: [], message: '' });
    expect(sessionIds()).toEqual([]);
    chrome.declarativeNetRequest.updateSessionRules.mockRejectedValueOnce(new Error('Rule with id 2200000 specifies an incorrect value for the "redirect" key.'));
    expect(await sync.checkRequestRule(rule({}))).toEqual({ problems: [{ field: 'browser', problem: 'browser' }], message: 'specifies an incorrect value for the "redirect" key.' });
  });
});

describe('how often each rule applied', () => {
  it('counted from what webRequest saw: a block’s error, a redirect, an allow’s and header rules’ responses', async () => {
    const block = await saveRequestRule({ name: 'Block', filter: 'ads' }, { index: 9 });
    const headers = await saveRequestRule({ name: 'Headers', action: 'headers', filter: 'api', headers: [{ header: 'x-a', value: '1' }] }, { index: 9 });
    const redirect = await saveRequestRule({ name: 'Redirect', action: 'redirect', filter: 'old.js', redirect: 'https://new.example/new.js' }, { index: 9 });
    await sync.syncRequestRules();
    const seen = (url, type = 'script') => ({ url, type, method: 'GET', tabId: 1, initiator: 'https://shop.example' });
    expect(await sync.countRequest('error', seen('https://ads.example/a.js'), 100)).toEqual([block.id]);
    expect(await sync.countRequest('response', seen('https://ads.example/a.js'), 100)).toEqual([]); // (an error is what a block does)
    expect(await sync.countRequest('response', seen('https://x.example/api', 'xmlhttprequest'), 200)).toEqual([headers.id]);
    expect(await sync.countRequest('redirect', seen('https://cdn.example/old.js'), 300)).toEqual([redirect.id]);
    await sync.countRequest('error', seen('https://ads.example/b.js'), 400);
    expect(await sync.requestRuleHits()).toEqual({ [block.id]: { count: 2, last: 400 }, [headers.id]: { count: 1, last: 200 }, [redirect.id]: { count: 1, last: 300 } });
    await sync.clearRequestRuleHits();
    expect(await sync.requestRuleHits()).toEqual({});
    expect(chrome.storage.session._data.get(KEY.REQUEST_RULE_HITS)).toEqual({});
  });
});
