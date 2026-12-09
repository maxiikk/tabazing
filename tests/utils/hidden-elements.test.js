// utils/hidden-elements.js: the elements hidden with the page tools that stay hidden after a reload, kept for a site or a page,
// put in those pages as CSS through Site CSS & JS's way (KEY.SITE_CSS, site-css.js).
import { describe, it, expect } from 'vitest';
import { KEY } from '../../utils/constants.js';
import {
  cleanSelector, cleanHiddenRule, getHiddenElements, saveHidden, removeHidden, removeHiddenForSite, setHiddenEnabled, editHiddenSelector,
  hiddenTarget, hiddenRulesForUrl, hiddenRulesForSite, hiddenMatcher, hiddenCss, hiddenCssEntries, hiddenPatterns, mergeHiddenElements,
} from '../../utils/hidden-elements.js';
import { syncSiteCode } from '../../utils/site-code-scripts.js';

const PAGE = 'https://shop.example/cart?step=2#top';

describe('selectors kept', () => {
  it('takes a selector as it is, trimmed', () => {
    expect(cleanSelector('  #banner  ')).toBe('#banner');
    expect(cleanSelector('main > div.ad:nth-of-type(2)')).toBe('main > div.ad:nth-of-type(2)');
    expect(cleanSelector('[aria-label="Close {x}; now"]')).toBe('[aria-label="Close {x}; now"]'); // (in quotes: text)
    expect(cleanSelector('#a\\{b')).toBe('#a\\{b'); // (escaped)
  });
  it('refuses what would get out of its rule, and what isn’t one', () => {
    for (const bad of ['', '   ', 'a { color: red', 'a } body', 'a; b', 'a /* x */', 'a\nb', '[title="open', '#a\\', '</style>', null, 42]) expect(cleanSelector(bad)).toBe('');
    expect(cleanSelector('a'.repeat(1001))).toBe('');
  });
});

describe('where an element is kept hidden', () => {
  it('its site, or its page without the #part', () => {
    expect(hiddenTarget('site', PAGE)).toBe('https://shop.example');
    expect(hiddenTarget('page', PAGE)).toBe('https://shop.example/cart?step=2');
    expect(hiddenTarget('site', 'chrome://settings/')).toBe('');
  });
  it('a rule is cleaned up, or refused', () => {
    expect(cleanHiddenRule({ id: 'abc', scope: 'odd', target: 'https://Shop.example/', selector: '#x', label: { tag: 'DIV', text: '  Big   sale  ' }, created: 5 }))
      .toEqual({ id: 'abc', scope: 'site', target: 'https://shop.example', selector: '#x', label: { tag: 'div', text: 'Big sale' }, enabled: true, created: 5 });
    expect(cleanHiddenRule({ id: 'abc', scope: 'site', target: 'https://shop.example', selector: 'a {' })).toBeNull();
    expect(cleanHiddenRule({ id: 'Bad Id', scope: 'site', target: 'https://shop.example', selector: '#x' })).toBeNull();
  });
});

describe('keeping them', () => {
  it('saves one for the site or the page; the same one again is turned on, not kept twice', async () => {
    const site = await saveHidden({ scope: 'site', url: PAGE, selector: '#banner', label: { tag: 'div', text: 'Sale' } }, 1000);
    const page = await saveHidden({ scope: 'page', url: PAGE, selector: '.promo' }, 2000);
    expect(site).toMatchObject({ scope: 'site', target: 'https://shop.example', selector: '#banner', enabled: true, created: 1000 });
    expect(page).toMatchObject({ scope: 'page', target: 'https://shop.example/cart?step=2' });
    await setHiddenEnabled(site.id, false);
    const again = await saveHidden({ scope: 'site', url: PAGE, selector: '#banner' }, 3000);
    expect(again.id).toBe(site.id);
    const { rules } = await getHiddenElements();
    expect(rules).toHaveLength(2);
    expect(rules[0].enabled).toBe(true);
  });
  it('none for a page that can’t have any, or a selector that isn’t one', async () => {
    expect(await saveHidden({ scope: 'site', url: 'chrome://newtab/', selector: '#x' })).toBeNull();
    expect(await saveHidden({ scope: 'site', url: PAGE, selector: 'a { b' })).toBeNull();
    expect((await getHiddenElements()).rules).toEqual([]);
  });
  it('which apply where: the site’s on all its pages, the page’s on that one only; the site’s rules are its own and its pages’', async () => {
    await saveHidden({ scope: 'site', url: PAGE, selector: '#a' });
    await saveHidden({ scope: 'page', url: PAGE, selector: '#b' });
    await saveHidden({ scope: 'site', url: 'https://other.example/', selector: '#c' });
    const { rules } = await getHiddenElements();
    expect(hiddenRulesForUrl(rules, 'https://shop.example/cart?step=2#x').map((rule) => rule.selector)).toEqual(['#a', '#b']);
    expect(hiddenRulesForUrl(rules, 'https://shop.example/cart').map((rule) => rule.selector)).toEqual(['#a']);
    expect(hiddenRulesForUrl(rules, 'https://shop.example.evil/').map((rule) => rule.selector)).toEqual([]);
    expect(hiddenRulesForSite(rules, 'https://shop.example/elsewhere').map((rule) => rule.selector)).toEqual(['#a', '#b']);
    const count = hiddenMatcher(rules);
    expect(count('https://shop.example/cart?step=2')).toBe(2);
    expect(count('https://shop.example/')).toBe(1);
    expect(count('chrome://settings')).toBe(0);
    await setHiddenEnabled(rules[0].id, false);
    expect(hiddenMatcher((await getHiddenElements()).rules)('https://shop.example/')).toBe(0);
  });
  it('removes some, or all of a site’s; edits a selector (not into one kept already, nor into none)', async () => {
    const a = await saveHidden({ scope: 'site', url: PAGE, selector: '#a' });
    const b = await saveHidden({ scope: 'page', url: PAGE, selector: '#b' });
    await saveHidden({ scope: 'site', url: 'https://other.example/', selector: '#c' });
    expect(await editHiddenSelector(a.id, '#b')).toMatchObject({ selector: '#b' }); // (another scope: not the same rule)
    expect(await editHiddenSelector(a.id, 'x {')).toBeNull();
    expect(await removeHidden([b.id, 'nope'])).toBe(1);
    expect(await removeHiddenForSite(PAGE)).toBe(1);
    expect((await getHiddenElements()).rules.map((rule) => rule.selector)).toEqual(['#c']);
  });
});

describe('in pages', () => {
  it('a selector hidden whatever the page says', () => {
    expect(hiddenCss('#a')).toBe('#a { display: none !important; }');
  });
  it('one entry for each site or page, for the top frame, of the rules that are on; their hosts', async () => {
    await saveHidden({ scope: 'site', url: PAGE, selector: '#a' });
    await saveHidden({ scope: 'site', url: PAGE, selector: '[data-x="1"]' });
    const off = await saveHidden({ scope: 'page', url: PAGE, selector: '#off' });
    await setHiddenEnabled(off.id, false);
    const { rules } = await getHiddenElements();
    const entries = hiddenCssEntries(rules);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ top: true, css: '#a { display: none !important; }\n[data-x="1"] { display: none !important; }' });
    expect(new RegExp(entries[0].match).test('https://shop.example/any')).toBe(true);
    expect(hiddenPatterns(rules)).toEqual(['https://shop.example/*']);
  });
  it('syncSiteCode puts them with the site CSS, and registers site-css.js for their hosts', async () => {
    await saveHidden({ scope: 'site', url: PAGE, selector: '#a' });
    await syncSiteCode();
    const stored = chrome.storage.local._data.get(KEY.SITE_CSS);
    expect(stored.some((entry) => entry.top && entry.css === '#a { display: none !important; }')).toBe(true);
    expect(chrome._data.contentScripts.get('site-code-css').matches).toContain('https://shop.example/*');
  });
});

describe('backups', () => {
  it('adds the rules not kept already', async () => {
    await saveHidden({ scope: 'site', url: PAGE, selector: '#a' });
    const report = await mergeHiddenElements([
      { scope: 'site', target: 'https://shop.example', selector: '#a' },
      { scope: 'page', target: 'https://shop.example/cart', selector: '#b', enabled: false, created: 7 },
      { scope: 'site', target: 'javascript:alert(1)', selector: '#c' },
      null,
    ]);
    expect(report).toEqual({ added: 1, skipped: 3 });
    const { rules } = await getHiddenElements();
    expect(rules[1]).toMatchObject({ selector: '#b', enabled: false, created: 7 });
  });
});
