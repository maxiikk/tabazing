import { describe, it, expect } from 'vitest';
import '../../utils/site-code-match.js';

const match = globalThis.__tabazingSiteCodeMatch;
const rule = (scope, target) => ({ scope, target });

describe('where a rule applies', () => {
  it('a site: its origin, any page of it, not another site that starts the same', () => {
    expect(match.cleanSite('Example.com')).toBe('https://example.com');
    expect(match.cleanSite('http://localhost:3000/app?x')).toBe('http://localhost:3000');
    expect(match.cleanSite('file:///C:/notes.html')).toBe('file://');
    expect(match.cleanSite('chrome://settings')).toBe('');
    const site = rule('site', 'https://example.com');
    expect(match.ruleMatches(site, 'https://example.com')).toBe(true);
    expect(match.ruleMatches(site, 'https://example.com/a/b?c#d')).toBe(true);
    expect(match.ruleMatches(site, 'https://example.com?q=1')).toBe(true);
    expect(match.ruleMatches(site, 'https://example.com.evil.net/')).toBe(false);
    expect(match.ruleMatches(site, 'http://example.com/')).toBe(false);
    expect(match.ruleMatches(site, 'https://www.example.com/')).toBe(false);
  });

  it('a page: its address without the #part', () => {
    const page = rule('page', 'https://example.com/app?tab=2#top');
    expect(match.cleanTarget('page', page.target)).toBe('https://example.com/app?tab=2');
    expect(match.ruleMatches(page, 'https://example.com/app?tab=2#other')).toBe(true);
    expect(match.ruleMatches(page, 'https://example.com/app?tab=3')).toBe(false);
    expect(match.ruleMatches(page, 'https://example.com/app?tab=2&more')).toBe(false);
  });

  it('a match pattern, as extensions write them (subdomains, any scheme, any path, every site, files)', () => {
    const sub = rule('pattern', 'https://*.example.com/app/*');
    expect(match.ruleMatches(sub, 'https://example.com/app/x')).toBe(true);
    expect(match.ruleMatches(sub, 'https://a.b.example.com/app/')).toBe(true);
    expect(match.ruleMatches(sub, 'https://example.com/other')).toBe(false);
    expect(match.ruleMatches(sub, 'https://notexample.com/app/x')).toBe(false);
    expect(match.ruleMatches(rule('pattern', '*://example.com/*'), 'http://example.com/x')).toBe(true);
    expect(match.ruleMatches(rule('pattern', '<all_urls>'), 'file:///C:/a.html')).toBe(true);
    expect(match.ruleMatches(rule('pattern', 'file:///*'), 'https://example.com/')).toBe(false);
    for (const bad of ['example.com', 'https://example.com', 'ftp://x/*', 'https://exa*mple.com/*', 'file://host/*']) expect(match.isPattern(bad)).toBe(false);
  });

  it('a regular expression, tested against the address without its #part; a wrong one says what is wrong', () => {
    const expression = rule('regex', '^https://(www\\.)?example\\.com/(shop|cart)');
    expect(match.ruleMatches(expression, 'https://www.example.com/cart/1')).toBe(true);
    expect(match.ruleMatches(expression, 'https://example.com/blog#shop')).toBe(false);
    expect(match.targetProblem('regex', '([a-')).not.toBe('');
    expect(match.ruleMatches(rule('regex', '([a-'), 'https://example.com/')).toBe(false);
    expect(match.targetProblem('regex', '')).toBe('regex');
    expect(match.targetProblem('site', 'not a site at all')).toBe('site');
    expect(match.targetProblem('elsewhere', 'x')).toBe('scope');
  });

  it('a new rule starts at the page it is made on, for each kind', () => {
    const url = 'https://shop.example.com:8443/cart?x=1#y';
    expect(match.defaultTarget('site', url)).toBe('https://shop.example.com:8443');
    expect(match.defaultTarget('page', url)).toBe('https://shop.example.com:8443/cart?x=1');
    expect(match.defaultTarget('pattern', url)).toBe('https://shop.example.com/*');
    expect(match.defaultTarget('regex', url)).toBe('^https://shop\\.example\\.com:8443/');
    for (const scope of match.SCOPES) expect(match.ruleMatches(rule(scope, match.defaultTarget(scope, url)), url)).toBe(true);
  });
});

describe('the hosts the browser is told (so nothing goes in pages of other sites)', () => {
  it('a site or a page: its host, any port; a pattern: itself without its port; files', () => {
    expect(match.hostPatterns(rule('site', 'http://localhost:3000'))).toEqual(['http://localhost/*']);
    expect(match.hostPatterns(rule('page', 'https://example.com/a?b'))).toEqual(['https://example.com/*']);
    expect(match.hostPatterns(rule('pattern', '*://*.example.com:8080/app/*'))).toEqual(['*://*.example.com/*']);
    expect(match.hostPatterns(rule('pattern', '<all_urls>'))).toEqual(['*://*/*', 'file:///*']);
    expect(match.hostPatterns(rule('site', 'file://'))).toEqual(['file:///*']);
    expect(match.hostPatterns(rule('site', ''))).toEqual([]);
  });

  it('a regular expression: the host it starts with, else every site (its guard decides)', () => {
    expect(match.hostPatterns(rule('regex', '^https://example\\.com/'))).toEqual(['https://example.com/*']);
    expect(match.hostPatterns(rule('regex', '^https?://docs\\.example\\.com(?:[/?]|$)'))).toEqual(['*://docs.example.com/*']);
    expect(match.hostPatterns(rule('regex', '^file:///C:/'))).toEqual(['file:///*']);
    expect(match.hostPatterns(rule('regex', 'example\\.(com|org)'))).toEqual(['*://*/*', 'file:///*']);
    expect(match.hostPatterns(rule('regex', '^https://(www\\.)?example\\.com/'))).toEqual(['*://*/*', 'file:///*']);
    expect(match.isBroad(rule('regex', 'shop'))).toBe(true);
    expect(match.isBroad(rule('regex', '^https://example\\.com/'))).toBe(false);
  });

  it('what a rule is grouped under, and an address to open it at', () => {
    expect(match.siteLabel(rule('site', 'https://example.com'))).toBe('example.com');
    expect(match.siteLabel(rule('pattern', 'https://*.example.com/*'))).toBe('example.com');
    expect(match.siteLabel(rule('pattern', '<all_urls>'))).toBe('');
    expect(match.siteLabel(rule('regex', 'shop'))).toBe('');
    expect(match.siteLabel(rule('site', 'file://'))).toBe('file://');
    expect(match.openableUrl(rule('site', 'https://example.com'))).toBe('https://example.com/');
    expect(match.openableUrl(rule('page', 'https://example.com/a'))).toBe('https://example.com/a');
    expect(match.openableUrl(rule('pattern', 'http://example.com/app/'))).toBe('http://example.com/app/');
    expect(match.openableUrl(rule('pattern', '*://*/*'))).toBe('');
  });
});
