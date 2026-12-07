import { describe, it, expect, vi } from 'vitest';
import { KEY, MESSAGE } from '../../utils/constants.js';
import {
  getSiteCode, saveRule, setRuleEnabled, removeRule, restoreRule, duplicateRule, moveRule, exportRule, importRule, mergeSiteCode,
  cssEntries, cssPatterns, userScriptsFor, wrapScript, rulesForUrl, siteCodeMatcher, RELAY_SCRIPT_ID,
} from '../../utils/site-code.js';

const SITE = 'https://example.com';
const ids = async () => (await getSiteCode()).rules.map((rule) => rule.name);

describe('the rules kept', () => {
  it('saving: a new one at the end (named after where it applies when it has no name), a change in its place', async () => {
    const first = await saveRule({ scope: 'site', target: 'example.com', css: 'body { color: red }' }, 1000);
    expect(first).toMatchObject({ name: 'example.com', enabled: true, scope: 'site', target: SITE, runAt: 'document_idle', world: 'USER_SCRIPT', created: 1000 });
    await saveRule({ name: 'Second', scope: 'pattern', target: '*://*.example.org/*', js: 'x()' });
    await saveRule({ ...first, name: 'First', css: 'body { color: blue }' }, 2000);
    const { rules } = await getSiteCode();
    expect(rules.map((rule) => rule.name)).toEqual(['First', 'Second']);
    expect(rules[0]).toMatchObject({ id: first.id, css: 'body { color: blue }', created: 1000, updated: 2000 });
    expect(await saveRule({ scope: 'regex', target: '([a-' })).toBe(null);
  });

  it('what comes from storage is checked: no id, nowhere to apply or a twice-used id is left out; unknown values fall back', async () => {
    await chrome.storage.local.set({ [KEY.SITE_CODE]: { rules: [
      { id: 'a1', scope: 'site', target: SITE, runAt: 'later', world: 'ISOLATED', enabled: 'yes' },
      { id: 'a1', scope: 'site', target: SITE },
      { id: 'BAD ID', scope: 'site', target: SITE },
      { id: 'b2', scope: 'page', target: 'chrome://settings' },
      'nonsense',
    ] } });
    const { rules } = await getSiteCode();
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ id: 'a1', runAt: 'document_idle', world: 'USER_SCRIPT', enabled: true, css: '', js: '' });
  });

  it('on and off, delete and Undo in its place, duplicate (off, right after it), move', async () => {
    const a = await saveRule({ name: 'A', scope: 'site', target: SITE, css: 'a{}' });
    const b = await saveRule({ name: 'B', scope: 'site', target: SITE, css: 'b{}' });
    await saveRule({ name: 'C', scope: 'site', target: SITE, css: 'c{}' });
    expect((await setRuleEnabled(a.id, false)).enabled).toBe(false);
    const removed = await removeRule(b.id);
    expect(removed.index).toBe(1);
    expect(await ids()).toEqual(['A', 'C']);
    await restoreRule(removed.rule, removed.index);
    expect(await ids()).toEqual(['A', 'B', 'C']);
    const copy = await duplicateRule(b.id, 'B (copy)');
    expect(copy).toMatchObject({ name: 'B (copy)', enabled: false, css: 'b{}' });
    expect(copy.id).not.toBe(b.id);
    expect(await ids()).toEqual(['A', 'B', 'B (copy)', 'C']);
    await moveRule(a.id, 3);
    expect(await ids()).toEqual(['B', 'B (copy)', 'C', 'A']);
    await moveRule(a.id, 0);
    expect(await ids()).toEqual(['A', 'B', 'B (copy)', 'C']);
  });

  it('the rules for a page, in their order; none on a page no rule can be about', async () => {
    await saveRule({ name: 'Site', scope: 'site', target: SITE });
    await saveRule({ name: 'Other', scope: 'site', target: 'https://example.org' });
    await saveRule({ name: 'Everywhere', scope: 'pattern', target: '<all_urls>' });
    const { rules } = await getSiteCode();
    expect(rulesForUrl(rules, 'https://example.com/x').map((rule) => rule.name)).toEqual(['Site', 'Everywhere']);
    expect(rulesForUrl(rules, 'chrome://extensions/')).toEqual([]);
  });
});

describe('files: a rule exported and imported, a backup merged', () => {
  it('an exported rule has no id, switch or times; imported, it comes in turned off with an id of its own', async () => {
    const rule = await saveRule({ name: 'Mine', scope: 'site', target: SITE, css: 'a{}', js: 'alert(1)', world: 'MAIN', runAt: 'document_start' });
    const file = JSON.parse(JSON.stringify(exportRule(rule)));
    expect(file).toEqual({ kind: 'windowful-site-code', version: 1, rule: { name: 'Mine', scope: 'site', target: SITE, css: 'a{}', js: 'alert(1)', runAt: 'document_start', world: 'MAIN' } });
    const imported = await importRule({ ...file, rule: { ...file.rule, enabled: true, id: rule.id } });
    expect(imported).toMatchObject({ name: 'Mine', enabled: false, world: 'MAIN', runAt: 'document_start' });
    expect(imported.id).not.toBe(rule.id);
    expect(await importRule('not a rule')).toBe(null);
    expect(await importRule({ kind: 'windowful-site-code', rule: { scope: 'site', target: 'chrome://x' } })).toBe(null);
  });

  it('merging a backup only adds: the same rule is skipped, a rule with JS comes in turned off', async () => {
    await saveRule({ name: 'Kept', scope: 'site', target: SITE, css: 'a{}' });
    const report = await mergeSiteCode([
      { name: 'Kept', scope: 'site', target: SITE, css: 'a{}', enabled: true },
      { name: 'Styles', scope: 'site', target: SITE, css: 'b{}', enabled: true },
      { name: 'Script', scope: 'site', target: SITE, js: 'go()', enabled: true },
      { name: 'Off script', scope: 'site', target: SITE, js: 'go()', enabled: false },
      { name: 'Broken', scope: 'regex', target: '(' },
    ]);
    expect(report).toEqual({ added: 3, updated: 0, skipped: 2, scriptsOff: 1 });
    const { rules } = await getSiteCode();
    expect(rules.map((rule) => [rule.name, rule.enabled])).toEqual([['Kept', true], ['Styles', true], ['Script', false], ['Off script', false]]);
  });
});

describe('what pages get', () => {
  it('the CSS of the rules that are on, in order, and the hosts it goes to (none: nowhere)', async () => {
    await saveRule({ name: 'A', scope: 'site', target: SITE, css: 'a{}' });
    await saveRule({ name: 'Off', scope: 'site', target: 'https://example.org', css: 'b{}', enabled: false });
    await saveRule({ name: 'JS only', scope: 'site', target: 'https://example.net', js: 'x()' });
    await saveRule({ name: 'B', scope: 'pattern', target: 'https://*.example.com/*', css: 'c{}' });
    const { rules } = await getSiteCode();
    expect(cssEntries(rules).map((entry) => entry.css)).toEqual(['a{}', 'c{}']);
    expect(cssPatterns(rules)).toEqual(['https://example.com/*', 'https://*.example.com/*']);
    expect(cssPatterns([])).toEqual([]);
  });

  it('a user script per rule with JS that is on, and the relay first when one runs in the page’s world', async () => {
    const isolated = await saveRule({ name: 'A', scope: 'site', target: SITE, js: 'a()', runAt: 'document_start' });
    await saveRule({ name: 'Off', scope: 'site', target: SITE, js: 'b()', enabled: false });
    await saveRule({ name: 'CSS', scope: 'site', target: SITE, css: 'x{}' });
    const main = await saveRule({ name: 'M', scope: 'regex', target: 'shop', js: 'm()', world: 'MAIN' });
    const scripts = userScriptsFor((await getSiteCode()).rules);
    expect(scripts.map((script) => [script.id, script.matches, script.runAt, script.world])).toEqual([
      [RELAY_SCRIPT_ID, ['*://*/*', 'file:///*'], 'document_start', 'USER_SCRIPT'],
      ['site-code-' + isolated.id, ['https://example.com/*'], 'document_start', 'USER_SCRIPT'],
      ['site-code-' + main.id, ['*://*/*', 'file:///*'], 'document_idle', 'MAIN'],
    ]);
  });

  it('the rules that put CSS or JS in a page, as the cards ask: those that are on and have code, each expression compiled once', async () => {
    await saveRule({ name: 'CSS', scope: 'site', target: SITE, css: 'a{}' });
    await saveRule({ name: 'Off', scope: 'site', target: SITE, css: 'b{}', enabled: false });
    await saveRule({ name: 'Empty', scope: 'site', target: SITE, css: '  ', js: '' });
    await saveRule({ name: 'Page', scope: 'page', target: SITE + '/cart', js: 'c()' });
    await saveRule({ name: 'Shop', scope: 'regex', target: 'shop', js: 'd()' });
    const compile = vi.spyOn(globalThis, 'RegExp');
    const rulesOf = siteCodeMatcher((await getSiteCode()).rules);
    const compiled = compile.mock.calls.length;
    expect(rulesOf(SITE + '/').map((rule) => rule.name)).toEqual(['CSS']);
    expect(rulesOf(SITE + '/cart#top').map((rule) => rule.name)).toEqual(['CSS', 'Page']);
    expect(rulesOf('https://shop.example.org/').map((rule) => rule.name)).toEqual(['Shop']);
    expect(rulesOf('chrome://settings/').map((rule) => rule.name)).toEqual([]);
    expect(compile.mock.calls.length).toBe(compiled);
    compile.mockRestore();
    expect(siteCodeMatcher([])(SITE + '/')).toEqual([]);
  });
});

describe('a rule’s script, wrapped', () => {
  // Run a wrapped script as a page at `href` would, with chrome.runtime.sendMessage (USER_SCRIPT world) or document (MAIN).
  async function run(script, href) {
    const sent = [], events = [];
    const fakeChrome = { runtime: { sendMessage: (message) => sent.push(message) } };
    const fakeDocument = { dispatchEvent: (event) => events.push(JSON.parse(event.detail)) };
    const fakeGlobal = { chrome: fakeChrome };
    const ran = vi.fn();
    new Function('location', 'globalThis', 'document', 'CustomEvent', 'ran', script)({ href }, fakeGlobal, fakeDocument, class { constructor(type, init) { this.type = type; this.detail = init.detail; } }, ran);
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { sent, events, ran };
  }
  const rule = { id: 'r1', scope: 'regex', target: '^https://example\\.com/shop', world: 'USER_SCRIPT' };

  it('runs only where the rule’s expression matches the page (Run now: anywhere)', async () => {
    expect((await run(wrapScript({ ...rule, js: 'ran()' }), 'https://example.com/shop/1')).ran).toHaveBeenCalled();
    expect((await run(wrapScript({ ...rule, js: 'ran()' }), 'https://example.com/blog')).ran).not.toHaveBeenCalled();
    expect((await run(wrapScript({ ...rule, js: 'ran()' }, { guard: false }), 'https://example.com/blog')).ran).toHaveBeenCalled();
  });

  it('await and return work at its top; an error it throws is reported with its message', async () => {
    expect((await run(wrapScript({ ...rule, js: 'await null;\nran();\nreturn;\nnever()' }), 'https://example.com/shop')).ran).toHaveBeenCalledTimes(1);
    const { sent } = await run(wrapScript({ ...rule, js: 'ran();\nthrow new Error("Broken here")' }), 'https://example.com/shop');
    expect(sent).toEqual([expect.objectContaining({ type: MESSAGE.SITE_CODE_ERROR, rule: 'r1', message: 'Broken here' })]);
  });

  it('in the page’s world it tells the relay by an event instead (no extension API there)', async () => {
    const { sent, events } = await run(wrapScript({ ...rule, world: 'MAIN', js: 'throw new Error("Nope")' }), 'https://example.com/shop');
    expect(sent).toEqual([]);
    expect(events).toEqual([expect.objectContaining({ type: MESSAGE.SITE_CODE_ERROR, rule: 'r1', message: 'Nope' })]);
  });
});
