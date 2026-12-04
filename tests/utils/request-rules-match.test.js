// utils/request-rules-match.js: which of the browser's rules apply to a request, worked out as the browser does (the Request
// rules page's "Test a URL", and counting how often each rule applied).
import { describe, it, expect } from 'vitest';
import { urlFilterRegex, regexFilterRegex, hostOf, conditionMatches, redirectTarget, requestOutcome } from '../../utils/request-rules-match.js';
import { cleanRule, dnrPlan } from '../../utils/request-rules.js';

const matches = (filter, url) => urlFilterRegex(filter).test(url);
const request = (url, fields = {}) => ({ url, type: 'script', method: 'get', initiator: 'https://shop.example', tabId: 1, ...fields });
const plan = (...rules) => { const { dynamic, session } = dnrPlan({ paused: false, rules: rules.map((fields, i) => cleanRule({ id: 'r' + i, ...fields })) }); return [...dynamic, ...session]; };

describe('URL filters', () => {
  it('without anchors, anywhere in the address; letters in either case', () => {
    expect(matches('analytics', 'https://cdn.example/js/Analytics.min.js')).toBe(true);
    expect(matches('analytics', 'https://cdn.example/js/app.js')).toBe(false);
  });
  it('* any characters', () => {
    expect(matches('||cdn.example.com/app.*.js', 'https://cdn.example.com/app.3f2a.js')).toBe(true);
    expect(matches('||cdn.example.com/app.*.js', 'https://cdn.example.com/vendor.js')).toBe(false);
  });
  it('| anchors at the start or the end', () => {
    expect(matches('|https://a.example/', 'https://a.example/x')).toBe(true);
    expect(matches('|https://a.example/', 'http://x.test/?https://a.example/')).toBe(false);
    expect(matches('.js|', 'https://a.example/app.js')).toBe(true);
    expect(matches('.js|', 'https://a.example/app.js?v=1')).toBe(false);
  });
  it('|| anchors at the host or any of its subdomains, not at a host merely ending the same', () => {
    expect(matches('||example.com^', 'https://example.com/')).toBe(true);
    expect(matches('||example.com^', 'https://static.example.com/a.png')).toBe(true);
    expect(matches('||example.com^', 'https://user@example.com:8080/')).toBe(true);
    expect(matches('||example.com^', 'https://notexample.com/')).toBe(false);
    expect(matches('||example.com^', 'https://example.com.evil.test/')).toBe(false);
  });
  it('^ a separator or the end, not a letter, digit or _ - . %', () => {
    expect(matches('||example.com^', 'https://example.com')).toBe(true);
    expect(matches('/api^', 'https://a.example/api?x')).toBe(true);
    expect(matches('/api^', 'https://a.example/api-v2')).toBe(false);
  });
  it('filters the browser refuses are none', () => {
    expect(urlFilterRegex('')).toBeNull();
    expect(urlFilterRegex('||*.example')).toBeNull();
    expect(urlFilterRegex('π')).toBeNull();
  });
  it('regular expressions: case-insensitive unless asked, invalid ones none', () => {
    expect(regexFilterRegex('^https://A\\.example/').test('https://a.example/x')).toBe(true);
    expect(regexFilterRegex('^https://A\\.example/', true).test('https://a.example/x')).toBe(false);
    expect(regexFilterRegex('(')).toBeNull();
  });
  it('hosts of addresses and origins', () => {
    expect(hostOf('https://Shop.Example:8443/x')).toBe('shop.example');
    expect(hostOf('http://[::1]:3000/')).toBe('::1');
    expect(hostOf('not a url')).toBe('');
  });
});

describe('conditions', () => {
  it('without kinds, every kind but whole pages', () => {
    expect(conditionMatches({ urlFilter: 'a' }, request('https://a.example/', { type: 'image' }))).toBe(true);
    expect(conditionMatches({ urlFilter: 'a' }, request('https://a.example/', { type: 'main_frame' }))).toBe(false);
    expect(conditionMatches({ urlFilter: 'a', resourceTypes: ['main_frame'] }, request('https://a.example/', { type: 'main_frame' }))).toBe(true);
  });
  it('kinds, methods, tabs, initiator domains (and their subdomains)', () => {
    const condition = { urlFilter: '||api.example^', resourceTypes: ['xmlhttprequest'], requestMethods: ['post'], tabIds: [4], initiatorDomains: ['shop.example'] };
    const fits = request('https://api.example/v1', { type: 'xmlhttprequest', method: 'POST', tabId: 4, initiator: 'https://www.shop.example' });
    expect(conditionMatches(condition, fits)).toBe(true);
    expect(conditionMatches(condition, { ...fits, type: 'script' })).toBe(false);
    expect(conditionMatches(condition, { ...fits, method: 'get' })).toBe(false);
    expect(conditionMatches(condition, { ...fits, tabId: 5 })).toBe(false);
    expect(conditionMatches(condition, { ...fits, initiator: 'https://other.example' })).toBe(false);
    expect(conditionMatches(condition, { ...fits, initiator: '' })).toBe(false);
  });
});

describe('what happens to a request', () => {
  it('the first rule in the list wins', () => {
    const entries = plan({ name: 'Allow', action: 'allow', filter: '||cdn.example^' }, { name: 'Block', filter: '||cdn.example^' });
    expect(requestOutcome(entries, request('https://cdn.example/a.js')).winner.rule.name).toBe('Allow');
    expect(requestOutcome(entries.reverse(), request('https://cdn.example/a.js')).winner.rule.name).toBe('Allow'); // (the priority, not the order given)
  });
  it('a block below an allow doesn’t apply; header rules above the allow add their changes; below it, they don’t', () => {
    const entries = plan(
      { name: 'CORS', action: 'headers', filter: '||api.example^', headers: [{ target: 'response', header: 'access-control-allow-origin', value: '*' }] },
      { name: 'Allow', action: 'allow', filter: '||api.example^' },
      { name: 'Lower headers', action: 'headers', filter: '||api.example^', headers: [{ target: 'request', header: 'x-a', value: '1' }] },
      { name: 'Block', filter: '||api.example^' },
    );
    const outcome = requestOutcome(entries, request('https://api.example/v1'));
    expect(outcome.winner.rule.name).toBe('Allow');
    expect(outcome.headers.map((entry) => entry.rule.name)).toEqual(['CORS']);
  });
  it('blocked or redirected, its headers aren’t changed; nothing applies: no winner, every header rule in order', () => {
    const entries = plan({ name: 'H1', action: 'headers', filter: 'x', headers: [{ header: 'a', value: '1' }] }, { name: 'Block', filter: 'blocked' }, { name: 'H2', action: 'headers', filter: 'x', headers: [{ header: 'b', value: '2' }] });
    expect(requestOutcome(entries, request('https://x.example/blocked'))).toEqual({ winner: expect.objectContaining({ rule: expect.objectContaining({ name: 'Block' }) }), target: '', headers: [] });
    const free = requestOutcome(entries, request('https://x.example/free'));
    expect(free.winner).toBeNull();
    expect(free.headers.map((entry) => entry.rule.name)).toEqual(['H1', 'H2']);
  });
  it('a tab’s rule applies in that tab only', () => {
    const entries = plan({ name: 'Tab', filter: 'ads', tabId: 3 });
    expect(requestOutcome(entries, request('https://ads.example/', { tabId: 3 })).winner).toBeTruthy();
    expect(requestOutcome(entries, request('https://ads.example/', { tabId: 4 })).winner).toBeNull();
  });
  it('where a redirect sends it: the address, or the substitution with the groups found (\\0 all of it)', () => {
    const [plain] = plan({ action: 'redirect', filter: '||cdn.example.com/app.*.js', redirect: 'http://localhost:5173/app.js' });
    expect(requestOutcome([plain], request('https://cdn.example.com/app.91ab.js')).target).toBe('http://localhost:5173/app.js');
    const [regex] = plan({ action: 'redirect', match: 'regex', filter: '^https://cdn\\.example\\.com/(\\w+)\\.\\w+\\.js$', redirect: 'http://localhost:5173/\\1.js#\\0' });
    expect(redirectTarget(regex.dnr, 'https://cdn.example.com/app.91ab.js')).toBe('http://localhost:5173/app.js#https://cdn.example.com/app.91ab.js');
  });
  it('a mock redirects to its data: address', () => {
    const outcome = requestOutcome(plan({ action: 'mock', filter: '/api/user', mockType: 'application/json', mockBody: '{}' }), request('https://a.example/api/user', { type: 'xmlhttprequest' }));
    expect(outcome.target).toBe('data:application/json;charset=utf-8;base64,e30=');
  });
});
