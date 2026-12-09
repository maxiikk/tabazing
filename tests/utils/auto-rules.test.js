import { describe, it, expect } from 'vitest';
import {
  cleanAutoRule, cleanAutoRules, cleanHost, hostMatches, pathMatches, ruleMatchesUrl, rulesForPage, matchPatternsOf, candidateMatches, collectedAs, needsSize,
  ruleFolder, ruleFromItems, throttle, visitAllowance, recordSeen, hasSeen, pruneSeen, kindOfUrl, isValidRegex, AUTO_RULE_LIMITS,
} from '../../utils/auto-rules.js';

const rule = (fields = {}) => cleanAutoRule({ id: 'r1', host: '*.example.com', ...fields }, 1000);

describe('auto rules: checked', () => {
  it('fills the defaults', () => {
    expect(rule()).toEqual({
      id: 'r1', name: 'example.com', enabled: true, paused: false, host: '*.example.com', path: '', collect: ['images'], linkPattern: '',
      conditions: { minWidth: 0, minHeight: 0, minSize: 0, maxSize: 0, extensions: [], urlContains: '', urlRegex: '' },
      when: 'new', folder: '', privateWindows: false, perMinute: AUTO_RULE_LIMITS.PER_MINUTE, created: 1000,
    });
  });

  it('cleans what it is given', () => {
    const cleaned = rule({ path: 'photos/*', collect: ['videos', 'nope', 'videos', 'links'], conditions: { minWidth: '1500.4', extensions: '.JPG, png;webp bad-ext!', urlRegex: '([' }, when: 'button', perMinute: 99999 });
    expect(cleaned).toMatchObject({ path: '/photos/*', collect: ['videos', 'links'], when: 'button', perMinute: AUTO_RULE_LIMITS.MAX_PER_MINUTE });
    expect(cleaned.conditions).toMatchObject({ minWidth: 1500, extensions: ['jpg', 'png', 'webp'], urlRegex: '' });
  });

  it.each([
    ['https://Example.com/path', 'example.com'], ['*.example.com', '*.example.com'], ['img*.cdn.example.com', 'img*.cdn.example.com'],
    ['127.0.0.1:8080', '127.0.0.1'], ['localhost', 'localhost'], ['*', ''], ['*.*', ''], ['example', ''], ['example.*', ''], ['', ''], ['exa mple.com', ''],
  ])('host %s is %s', (input, output) => {
    expect(cleanHost(input)).toBe(output);
  });

  it('drops rules without a host and repeated ids, and keeps RULES at most', () => {
    expect(cleanAutoRules([{ host: '*' }, { id: 'a', host: 'a.test' }, { id: 'a', host: 'b.test' }]).map((item) => [item.id, item.host])).toEqual([['a', 'a.test'], ['a1', 'b.test']]);
    expect(cleanAutoRules(Array.from({ length: 150 }, (unused, i) => ({ host: `s${i}.test` })))).toHaveLength(AUTO_RULE_LIMITS.RULES);
    expect(isValidRegex('([')).toBe(false);
    expect(isValidRegex('\\d+')).toBe(true);
  });
});

describe('auto rules: matching', () => {
  it('matches hosts with wildcards', () => {
    expect(hostMatches('*.example.com', 'example.com')).toBe(true);
    expect(hostMatches('*.example.com', 'a.b.example.com')).toBe(true);
    expect(hostMatches('*.example.com', 'badexample.com')).toBe(false);
    expect(hostMatches('example.com', 'www.example.com')).toBe(false);
    expect(hostMatches('img*.example.com', 'img42.example.com')).toBe(true);
    expect(hostMatches('img*.example.com', 'a.img42.example.com')).toBe(false);
  });

  it('matches paths as prefixes or patterns', () => {
    expect(pathMatches('', '/anything')).toBe(true);
    expect(pathMatches('/photos', '/photos/2024')).toBe(true);
    expect(pathMatches('/photos', '/videos')).toBe(false);
    expect(pathMatches('/u/*/photos', '/u/ann/photos?page=2')).toBe(true);
    expect(pathMatches('/u/*/photos', '/u/ann/videos')).toBe(false);
  });

  it('picks the rules for a page: on, not paused, private windows only when allowed', () => {
    const rules = [rule({ id: 'a' }), rule({ id: 'b', enabled: false }), rule({ id: 'c', paused: true }), rule({ id: 'd', when: 'button' }), rule({ id: 'e', privateWindows: true }), rule({ id: 'f', path: '/x' })];
    expect(rulesForPage(rules, 'https://www.example.com/').map((item) => item.id)).toEqual(['a', 'e']);
    expect(rulesForPage(rules, 'https://www.example.com/', { incognito: true }).map((item) => item.id)).toEqual(['e']);
    expect(rulesForPage(rules, 'https://www.example.com/x/1', { button: true }).map((item) => item.id)).toEqual(['a', 'd', 'e', 'f']);
    expect(rulesForPage(rules, 'https://other.test/')).toEqual([]);
    expect(ruleMatchesUrl(rules[0], 'file:///example.com/')).toBe(false);
  });

  it('registers the watcher for the rule\'s sites only', () => {
    expect(matchPatternsOf(rule())).toEqual(['*://*.example.com/*']);
    expect(matchPatternsOf(rule({ host: 'example.com' }))).toEqual(['*://example.com/*']);
    expect(matchPatternsOf(rule({ host: 'img*.cdn.example.com' }))).toEqual(['*://*.cdn.example.com/*']);
    expect(matchPatternsOf(rule({ host: '127.0.0.1' }))).toEqual(['*://127.0.0.1/*']);
  });

  it('checks the conditions', () => {
    const wide = rule({ conditions: { minWidth: 1500 } });
    expect(candidateMatches(wide, { url: 'https://example.com/a.jpg', width: 2000, height: 10 })).toBe(true);
    expect(candidateMatches(wide, { url: 'https://example.com/a.jpg', width: 1000 })).toBe(false);
    expect(candidateMatches(wide, { url: 'https://example.com/a.jpg' })).toBe(false); // (not known: no)
    expect(candidateMatches(wide, { url: 'https://example.com/a.mp4', kind: 'video' })).toBe(false); // (not collected)
    expect(candidateMatches(wide, { url: 'data:image/png;base64,x', width: 5000 })).toBe(false);
    const sized = rule({ collect: ['archives'], conditions: { minSize: 100, maxSize: 1000 } });
    expect(needsSize(sized)).toBe(true);
    expect(candidateMatches(sized, { url: 'https://example.com/a.zip', size: 500 })).toBe(true);
    expect(candidateMatches(sized, { url: 'https://example.com/a.zip', size: 5000 })).toBe(false);
    expect(candidateMatches(sized, { url: 'https://example.com/a.zip', size: 0 })).toBe(false);
    const typed = rule({ conditions: { extensions: ['jpg'], urlContains: '/full/', urlRegex: '\\d{3}\\.' } });
    expect(candidateMatches(typed, { url: 'https://example.com/full/123.jpeg' })).toBe(true);
    expect(candidateMatches(typed, { url: 'https://example.com/full/123.png' })).toBe(false);
    expect(candidateMatches(typed, { url: 'https://example.com/thumb/123.jpg' })).toBe(false);
    expect(candidateMatches(typed, { url: 'https://example.com/full/12.jpg' })).toBe(false);
  });

  it('collects links by their pattern', () => {
    const links = rule({ collect: ['links'], linkPattern: '*/download/*.bin' });
    expect(collectedAs(links, { url: 'https://example.com/download/x.bin', link: true })).toBe('links');
    expect(collectedAs(links, { url: 'https://example.com/other/x.bin', link: true })).toBe('');
    expect(collectedAs(rule({ collect: ['links'], linkPattern: 'release' }), { url: 'https://example.com/Release-1.0', link: true })).toBe('links');
    expect(collectedAs(rule({ collect: ['documents'] }), { url: 'https://example.com/a.pdf' })).toBe('documents');
    expect(kindOfUrl('https://example.com/a.7z?x=1')).toBe('archive');
  });

  it('fills the folder template', () => {
    expect(ruleFolder(rule({ name: 'My: rule', folder: 'Auto/{site}/{rule}/{kind}' }), 'https://www.example.com/x', 'images')).toBe('Auto/example.com/My rule/images');
    expect(ruleFolder(rule(), 'https://example.com/', 'images')).toBe('');
  });

  it('makes a rule from the picked items', () => {
    const draft = ruleFromItems('https://img.example.com/gallery', [
      { kind: 'image', url: 'https://x/a.jpg', format: 'jpeg', width: 1600, height: 900 },
      { kind: 'image', url: 'https://x/b.png', format: 'png', width: 2000, height: 1200 },
    ]);
    expect(draft).toMatchObject({ host: '*.example.com', name: 'example.com', collect: ['images'], conditions: { minWidth: 1600, minHeight: 900, extensions: ['jpg', 'png'] } });
    expect(ruleFromItems('http://127.0.0.1:9/x', [{ kind: 'image', url: 'http://127.0.0.1:9/a.jpg', width: 0 }])).toMatchObject({ host: '127.0.0.1', conditions: { minWidth: 0 } });
    expect(cleanAutoRule(draft)).not.toBeNull();
  });
});

describe('auto rules: throttle and safety pause', () => {
  it('allows perMinute downloads a minute', () => {
    const state = {}, limited = rule({ perMinute: 5 });
    expect(throttle(state, limited, 3, 0)).toEqual({ allowed: 3, pause: false });
    expect(throttle(state, limited, 3, 1000)).toEqual({ allowed: 2, pause: false });
    expect(throttle(state, limited, 1, 2000)).toEqual({ allowed: 0, pause: false });
    expect(throttle(state, limited, 2, 61_000)).toEqual({ allowed: 2, pause: false }); // (a minute on)
  });

  it('pauses a rule that asks for too much in a minute', () => {
    const state = {}, limited = rule({ perMinute: 5 });
    expect(throttle(state, limited, 8, 0)).toEqual({ allowed: 5, pause: false });
    expect(throttle(state, limited, 3, 10)).toEqual({ allowed: 0, pause: true });
  });

  it('caps a rule on one page visit', () => {
    const visits = {};
    expect(visitAllowance(visits, 7, 'https://a.test/', 'r', 150)).toBe(150);
    expect(visitAllowance(visits, 7, 'https://a.test/', 'r', 150)).toBe(50);
    expect(visitAllowance(visits, 7, 'https://a.test/', 'other', 10)).toBe(10);
    expect(visitAllowance(visits, 7, 'https://a.test/2', 'r', 10)).toBe(10); // (a new visit)
  });
});

describe('auto rules: what was downloaded', () => {
  it('remembers files (copies of one picture as one), counts them and keeps the latest', () => {
    let store = recordSeen({}, 'r', ['https://a.test/p-300x200.jpg'], 5);
    expect(hasSeen(store, 'r', 'https://a.test/p.jpg')).toBe(true);
    expect(hasSeen(store, 'other', 'https://a.test/p.jpg')).toBe(false);
    expect(store.r).toMatchObject({ count: 1, last: 5 });
    store = recordSeen(store, 'r', Array.from({ length: AUTO_RULE_LIMITS.SEEN_PER_RULE + 10 }, (unused, i) => `https://a.test/${i}.jpg`), 9);
    expect(Object.keys(store.r.urls)).toHaveLength(AUTO_RULE_LIMITS.SEEN_PER_RULE);
    expect(store.r.count).toBe(AUTO_RULE_LIMITS.SEEN_PER_RULE + 11);
  });

  it('forgets removed rules and the oldest past the total', () => {
    let store = recordSeen({}, 'a', ['https://a.test/1.jpg', 'https://a.test/2.jpg'], 1);
    store = recordSeen(store, 'b', ['https://a.test/3.jpg'], 2);
    store = recordSeen(store, 'gone', ['https://a.test/4.jpg'], 3);
    const pruned = pruneSeen(store, ['a', 'b'], 2);
    expect(Object.keys(pruned)).toEqual(['a', 'b']);
    expect(Object.keys(pruned.a.urls)).toHaveLength(1);
    expect(hasSeen(pruned, 'b', 'https://a.test/3.jpg')).toBe(true);
    expect(pruned.a.count).toBe(2);
  });
});
