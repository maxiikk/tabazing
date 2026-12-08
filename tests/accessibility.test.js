// accessibility.js (the Accessibility check page tool), a classic script: its source runs in the jsdom window after
// utils/accessibility.js, over a page with known problems, as the background injects them. axe-core is a stand-in that
// finds what the page is built to have (jsdom can't lay out or colour a page); each element's box is its data-box.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file) => readFileSync(resolve(process.cwd(), file), 'utf8');
const RULES = read('utils/accessibility.js');
const SOURCE = read('accessibility.js');
const TEMPLATES = {
  checking: 'Checking… {percent}%', criterion: 'WCAG {number} · Level {level}', contrast: 'Contrast {ratio}:1 (needs {expected}:1)',
  engine: 'Checked with axe-core {version}', scoreLabel: 'Score: {score} out of 100', title: 'Accessibility check', reportHeading: 'Accessibility report',
  error: 'Error', warning: 'Warning', notice: 'Notice', score: 'Score', bestPractice: 'Best practice', learnMore: 'Learn more', copied: 'Copied',
};
const TEXTS = Object.fromEntries([...new Set([...SOURCE.matchAll(/\btexts\.(\w+)/g)].map(([, name]) => name))].map((name) => [name, TEMPLATES[name] || name]));
const PLURALS = {
  errors: { one: '{count} error', other: '{count} errors' }, warnings: { one: '{count} warning', other: '{count} warnings' }, notices: { one: '{count} notice', other: '{count} notices' },
  more: { one: 'Show {count} more', other: 'Show {count} more' }, order: { one: '{count} element in the tab order', other: '{count} elements in the tab order' },
};
const PAGE = `
  <nav><a href="/" data-box="0,0,40,20">Home</a><a href="/about" data-box="50,0,40,20">About</a></nav>
  <h1 data-box="0,40,300,40">Shop</h1>
  <h3 data-box="0,90,300,24">Skipped level</h3>
  <img src="photo.png" data-box="0,120,120,60">
  <button id="empty" data-box="0,200,40,28"></button>
  <p class="faint" data-box="0,240,300,20">Hard to read</p>
  <p class="loose" data-box="0,270,300,20"><b>&lt;script&gt;</b> outside landmarks</p>
  <div class="row" data-box="0,300,300,30"><button class="one" data-box="200,300,60,30">One</button><button class="three" data-box="0,300,60,30">Three</button></div>`;
const RULE_LIST = ['image-alt', 'button-name', 'heading-order', 'color-contrast', 'html-has-lang', 'region', 'list', 'color-contrast-enhanced', 'new-rule'];
const RULE_TAGS = {
  'image-alt': ['wcag2a', 'wcag111'], 'button-name': ['wcag2a', 'wcag412'], 'heading-order': ['best-practice'], 'color-contrast': ['wcag2aa', 'wcag143'],
  'html-has-lang': ['wcag2a', 'wcag311'], region: ['best-practice'], list: ['wcag2a', 'wcag131'], 'color-contrast-enhanced': ['wcag2aaa', 'wcag146'], 'new-rule': ['experimental'],
};
const IMPACTS = { 'image-alt': 'critical', 'button-name': 'critical', 'heading-order': 'moderate', 'color-contrast': 'serious', 'html-has-lang': 'serious', region: 'moderate', list: 'serious' };
// What the stand-in finds: rule -> the elements (by selector) and what it says about each.
const FOUND = {
  'image-alt': [['img', { failureSummary: 'Fix any of the following:\n  Element does not have an alt attribute' }]],
  'button-name': [['#empty', {}]],
  'heading-order': [['h3', {}]],
  'color-contrast': [['p.faint', { any: [{ data: { fgColor: '#bbbbbb', bgColor: '#ffffff', contrastRatio: 1.92, expectedContrastRatio: '4.5:1', fontSize: '12.0pt', fontWeight: 'normal' } }] }]],
  'html-has-lang': [['html', {}]],
  region: [['p.loose', {}]],
};

let root; // the tool's closed shadow root
let axe;
let runs; // each axe.run: { context, options, resolve } while it is held
let holding = false;
const find = (testid, within = root) => within.querySelector(`[data-testid="${testid}"]`);
const findAll = (testid, within = root) => [...within.querySelectorAll(`[data-testid="${testid}"]`)];
const settle = async (milliseconds = 50) => { await vi.advanceTimersByTimeAsync(milliseconds); };
const focused = () => root.activeElement;
const keyDown = async (key, target = focused()) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(event);
  await settle();
  return event;
};
const click = async (element) => { element.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 })); await settle(); };
const copied = () => navigator.clipboard.writeText.mock.calls.map(([text]) => text);
const groups = () => findAll('accessibility-group').map((row) => [row.dataset.rule, find('accessibility-group-count', row).textContent]);
const host = () => document.querySelector('[data-testid="accessibility-host"]');
const api = () => window.__tabazingAccessibility;

function standIn() {
  return {
    version: '4.14.1',
    getRules: () => RULE_LIST.map((ruleId) => ({ ruleId, tags: RULE_TAGS[ruleId] })),
    _audit: { rules: RULE_LIST.map((id) => ({ id, impact: IMPACTS[id] })) },
    run: vi.fn((context, options) => new Promise((done) => {
      const result = { violations: [], passes: [] };
      for (const id of options.runOnly.values) {
        if (!FOUND[id]) { result.passes.push({ id, impact: null }); continue; }
        result.violations.push({
          id, impact: IMPACTS[id], tags: RULE_TAGS[id], help: `axe says: ${id}`, description: `axe explains ${id}`, helpUrl: `https://dequeuniversity.com/rules/axe/4.14/${id}?application=axeAPI`,
          nodes: FOUND[id].map(([selector, more]) => { const element = document.querySelector(selector); return { element, html: element.outerHTML.slice(0, 120), impact: IMPACTS[id], ...more }; }),
        });
      }
      runs.push({ context, options, resolve: () => done(result) });
      if (!holding) done(result);
    })),
  };
}
async function open(setup = {}) {
  const attach = Element.prototype.attachShadow;
  root = null;
  const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { root = attach.call(this, options); return root; });
  try { new Function(RULES)(); new Function(SOURCE)(); } finally { spy.mockRestore(); }
  api().toggle({ texts: TEXTS, plurals: PLURALS, rules: { 'image-alt': { title: 'Image without alternative text', help: 'Give it alt text.' } }, dir: 'ltr', lang: 'en', ...setup });
  await settle(400);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => setTimeout(() => callback(performance.now()), 16));
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => clearTimeout(id));
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) { this.callback = callback; }
    observe(element) { setTimeout(() => this.callback([{ target: element, isIntersecting: true }]), 0); }
    disconnect() {}
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
    const [left, top, width, height] = (this.dataset?.box || '0,0,0,0').split(',').map(Number);
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
  });
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function () { return this.dataset?.box ? [this.getBoundingClientRect()] : []; });
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => {}) } });
  document.body.innerHTML = PAGE;
  document.title = 'Shop';
  runs = [];
  holding = false;
  axe = standIn();
  globalThis.axe = axe;
});
afterEach(() => {
  api()?.stop();
  delete window.__tabazingAccessibility;
  delete globalThis.__tabazingAccessibilityRules;
  delete globalThis.axe;
  delete navigator.clipboard;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the check', () => {
  it('runs axe-core’s rules in batches (not the experimental or AAA ones), leaving its own panel out, then lists what it found by rule, the worst first', async () => {
    await open();
    expect(host()).not.toBeNull();
    expect(find('accessibility-title').textContent).toBe('Accessibility check');
    const ran = axe.run.mock.calls.flatMap(([, options]) => options.runOnly.values);
    expect(ran.sort()).toEqual(['button-name', 'color-contrast', 'heading-order', 'html-has-lang', 'image-alt', 'list', 'region']);
    expect(axe.run.mock.calls.at(-1)[1].runOnly.values).toEqual(['color-contrast']); // (the slow one alone, last)
    for (const [context] of axe.run.mock.calls) expect(context.exclude).toContain(host());
    expect(groups()).toEqual([['button-name', '1'], ['color-contrast', '1'], ['html-has-lang', '1'], ['image-alt', '1'], ['heading-order', '1'], ['tab-order', '1'], ['region', '1']]);
    expect(find('accessibility-count-error').textContent).toBe('4');
    expect(find('accessibility-count-warning').textContent).toBe('2');
    expect(find('accessibility-count-notice').textContent).toBe('1');
    expect(find('accessibility-progress').hidden).toBe(true);
    expect(find('accessibility-engine').textContent).toBe('Checked with axe-core 4.14.1');
  });

  it('scores the page by the weight of the rules it passes', async () => {
    await open();
    // failed: critical ×2 (20), serious ×2 (14), moderate ×3 (heading-order, region, tab-order: 9); passed: list, serious (7)
    expect(find('accessibility-score-value').textContent).toBe(String(Math.round((100 * 7) / 50)));
    expect(find('accessibility-score').getAttribute('aria-label')).toBe('Score: 14 out of 100');
  });

  it('shows its progress while it checks, and stops when it closes', async () => {
    holding = true;
    await open();
    expect(find('accessibility-progress').hidden).toBe(false);
    expect(find('accessibility-status').textContent).toBe('Checking… 0%');
    runs[0].resolve();
    await settle(200);
    expect(find('accessibility-status').textContent).toMatch(/^Checking… [1-9]\d?%$/);
    const asked = axe.run.mock.calls.length;
    api().toggle();
    expect(host()).toBeNull();
    for (const run of runs) run.resolve();
    await settle(400);
    expect(axe.run.mock.calls.length).toBe(asked);
    expect(api().opened).toBe(false);
  });

  it('gives the rules it knows its own title and explanation, the rest axe-core’s, each with its criterion or as a best practice', async () => {
    await open();
    const group = (rule) => findAll('accessibility-group').find((row) => row.dataset.rule === rule);
    expect(find('accessibility-group-title', group('image-alt')).textContent).toBe('Image without alternative text');
    expect(find('accessibility-group-title', group('button-name')).textContent).toBe('axe says: button-name');
    const bodies = findAll('accessibility-group-body');
    const about = (rule) => bodies[findAll('accessibility-group').indexOf(group(rule))];
    expect(find('accessibility-help', about('image-alt')).textContent).toBe('Give it alt text.');
    const criterion = find('accessibility-criterion', about('image-alt'));
    expect(criterion.textContent).toBe('WCAG 1.1.1 · Level A');
    expect(criterion.href).toBe('https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html');
    expect(criterion.rel).toBe('noopener noreferrer');
    expect(find('accessibility-best-practice', about('heading-order'))).not.toBeNull();
    expect(find('accessibility-learn-more', about('heading-order')).href).toBe('https://dequeuniversity.com/rules/axe/4.14/heading-order');
  });

  it('says so when the check fails', async () => {
    axe.run.mockImplementation(async () => { throw new Error('axe broke'); });
    await open();
    expect(find('accessibility-status').textContent).toBe('failed');
    expect(find('accessibility-copy-report').disabled).toBe(true);
  });

  it('says when it found nothing', async () => {
    document.documentElement.lang = 'en';
    for (const id of Object.keys(FOUND)) axe.run.mockImplementationOnce(async (context, options) => ({ violations: [], passes: options.runOnly.values.map((rule) => ({ id: rule })) }));
    document.querySelector('.one').remove();
    await open();
    expect(find('accessibility-empty-title').textContent).toBe('noFindings');
    expect(find('accessibility-score-value').textContent).toBe('100');
    document.documentElement.removeAttribute('lang');
  });
});

describe('the list', () => {
  it('the severity chips are one Tab stop, the arrows go along them (and stay inside the panel)', async () => {
    await open();
    const chips = ['error', 'warning', 'notice'].map((severity) => find('accessibility-filter-' + severity));
    expect(chips.map((chip) => chip.tabIndex)).toEqual([0, -1, -1]);
    const pageKeys = vi.fn();
    document.addEventListener('keydown', pageKeys);
    chips[0].focus();
    const press = (key) => { const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }); root.activeElement.dispatchEvent(event); return event; };
    expect(press('ArrowRight').defaultPrevented).toBe(true);
    expect(root.activeElement).toBe(chips[1]);
    press('End');
    expect(root.activeElement).toBe(chips[2]);
    expect(press('ArrowRight').defaultPrevented).toBe(false);
    press('Home');
    expect(root.activeElement).toBe(chips[0]);
    expect(chips.map((chip) => chip.tabIndex)).toEqual([0, -1, -1]);
    expect(pageKeys).not.toHaveBeenCalled();
    document.removeEventListener('keydown', pageKeys);
  });
  it('filters by severity, by rule and by words', async () => {
    await open();
    await click(find('accessibility-filter-warning'));
    expect(groups().map(([rule]) => rule)).toEqual(['heading-order', 'tab-order']);
    expect(find('accessibility-filter-warning').getAttribute('aria-pressed')).toBe('true');
    await click(find('accessibility-filter-notice'));
    expect(groups().map(([rule]) => rule)).toEqual(['heading-order', 'tab-order', 'region']);
    await click(find('accessibility-filter-warning'));
    await click(find('accessibility-filter-notice'));
    const select = find('accessibility-rule-filter');
    expect(findAll('accessibility-rule-option')[0].textContent).toBe('allRules (7)');
    select.value = 'image-alt';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(groups().map(([rule]) => rule)).toEqual(['image-alt']);
    select.value = '';
    select.dispatchEvent(new Event('change'));
    const search = find('accessibility-search');
    search.value = 'faint';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(groups().map(([rule]) => rule)).toEqual(['color-contrast']);
    search.value = 'nothing like this';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(find('accessibility-empty-title').textContent).toBe('noMatches');
  });

  it('a finding opens to its details, its HTML as text, its selector to copy and Show on the page', async () => {
    await open();
    const row = findAll('accessibility-finding').find((item) => find('accessibility-finding-selector', item).textContent === 'p.loose');
    await click(row);
    const details = find('accessibility-finding-details');
    const html = find('accessibility-html', details);
    expect(html.textContent).toBe('<p class="loose" data-box="0,270,300,20"><b>&lt;script&gt;</b> outside landmarks</p>');
    expect(html.children).toHaveLength(0);
    expect(find('accessibility-selector', details).textContent).toBe('p.loose');
    await click(find('accessibility-copy-selector', details));
    expect(copied()).toEqual(['p.loose']);
    expect(find('accessibility-toast').textContent).toBe('Copied');
    await click(find('accessibility-show', details));
    expect(document.querySelector('p.loose').scrollIntoView).toHaveBeenCalled();
    expect(find('accessibility-spotlight').classList.contains('flash')).toBe(true);
    expect(find('accessibility-spotlight').style.transform).toBe('translate(0px, 270px)');
    await settle(2000);
    expect(find('accessibility-spotlight').hidden).toBe(true);
  });

  it('shows the colours of a contrast finding, and the details axe-core gave', async () => {
    await open();
    await click(findAll('accessibility-finding').find((item) => find('accessibility-finding-selector', item).textContent === 'p.faint'));
    expect(find('accessibility-contrast-ratio').textContent).toBe('Contrast 1.92:1 (needs 4.5:1)');
    expect(findAll('accessibility-swatch').map((swatch) => swatch.textContent)).toEqual(['textColor #bbbbbb', 'backgroundColor #ffffff']);
    await click(findAll('accessibility-finding').find((item) => find('accessibility-finding-selector', item).textContent === 'img'));
    expect(findAll('accessibility-message').map((line) => line.textContent)).toEqual(['Fix any of the following:', 'Element does not have an alt attribute']);
  });

  it('a page-wide finding has no mark and can’t be shown', async () => {
    await open();
    const row = findAll('accessibility-finding').find((item) => find('accessibility-finding-selector', item).textContent === 'html');
    await click(row);
    expect(find('accessibility-show').disabled).toBe(true);
    expect(findAll('accessibility-mark')).toHaveLength(6); // (an element each, but html-has-lang's)
  });

  it('is keyboard accessible: arrows through the rows, right and left open and close, Enter shows on the page, Esc empties the search, then closes', async () => {
    await open();
    expect(focused()).toBe(find('accessibility-panel'));
    await keyDown('ArrowDown');
    const first = findAll('accessibility-group')[0].dataset.key;
    expect(focused().dataset.key).toBe(first);
    expect(focused().tabIndex).toBe(0);
    await keyDown('ArrowDown');
    expect(focused().dataset.testid).toBe('accessibility-finding');
    await keyDown('ArrowLeft');
    expect(focused().dataset.key).toBe(first);
    await keyDown('ArrowLeft');
    expect(focused().getAttribute('aria-expanded')).toBe('false');
    await keyDown('ArrowRight');
    expect(focused().getAttribute('aria-expanded')).toBe('true');
    await keyDown('ArrowRight');
    const finding = focused();
    expect(finding.dataset.testid).toBe('accessibility-finding');
    await keyDown('ArrowRight');
    expect(focused().getAttribute('aria-expanded')).toBe('true');
    expect(find('accessibility-finding-details')).not.toBeNull();
    const shown = await keyDown('Enter');
    expect(shown.defaultPrevented).toBe(true);
    expect(document.querySelector('#empty').scrollIntoView).toHaveBeenCalled();
    await keyDown('End');
    expect(focused()).toBe(findAll('accessibility-finding').at(-1));
    await keyDown('Home');
    expect(focused().dataset.key).toBe(first);
    const search = find('accessibility-search');
    search.focus();
    search.value = 'img';
    search.dispatchEvent(new Event('input'));
    await keyDown('Escape', search);
    expect(search.value).toBe('');
    expect(host()).not.toBeNull();
    await keyDown('Escape', search);
    expect(host()).toBeNull();
  });

  it('the page doesn’t hear keys pressed in the panel', async () => {
    await open();
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    await keyDown('a', find('accessibility-search'));
    document.removeEventListener('keydown', heard);
    expect(heard).not.toHaveBeenCalled();
  });

  it('reads right to left in such a language', async () => {
    await open({ dir: 'rtl', lang: 'he' });
    expect(find('accessibility-root').dir).toBe('rtl');
    await keyDown('ArrowDown', find('accessibility-panel'));
    const group = focused().dataset.key;
    await keyDown('ArrowLeft');
    expect(focused().dataset.testid).toBe('accessibility-finding');
    await keyDown('ArrowRight');
    expect(focused().dataset.key).toBe(group);
    await keyDown('ArrowRight');
    expect(focused().getAttribute('aria-expanded')).toBe('false');
  });
});

describe('on the page', () => {
  it('outlines and badges each element in its severity’s colour, placed over it', async () => {
    await open();
    const marks = findAll('accessibility-mark');
    const image = marks.find((mark) => mark.style.transform === 'translate(0px, 120px)');
    expect(image.dataset.severity).toBe('error');
    expect(image.style.width).toBe('120px');
    expect(image.hidden).toBe(false);
    expect(find('accessibility-mark-badge', image).getAttribute('aria-label')).toBe('Image without alternative text');
    expect(marks.find((mark) => mark.style.transform === 'translate(0px, 90px)').dataset.severity).toBe('warning');
    expect(marks.find((mark) => mark.style.transform === 'translate(0px, 270px)').dataset.severity).toBe('notice');
  });

  it('hovering a finding lights its element up; a badge opens its finding', async () => {
    await open();
    const row = findAll('accessibility-finding').find((item) => find('accessibility-finding-selector', item).textContent === 'h3');
    row.dispatchEvent(new MouseEvent('mouseenter'));
    await settle();
    expect(find('accessibility-spotlight').hidden).toBe(false);
    expect(find('accessibility-spotlight').style.transform).toBe('translate(0px, 90px)');
    row.dispatchEvent(new MouseEvent('mouseleave'));
    await settle();
    expect(find('accessibility-spotlight').hidden).toBe(true);
    await click(find('accessibility-filter-notice'));
    const badge = find('accessibility-mark-badge', findAll('accessibility-mark').find((mark) => mark.dataset.severity === 'notice'));
    expect(findAll('accessibility-mark')).toHaveLength(1);
    await click(badge);
    expect(find('accessibility-filter-notice').getAttribute('aria-pressed')).toBe('false');
    expect(focused().dataset.testid).toBe('accessibility-finding');
    expect(find('accessibility-finding-selector', focused()).textContent).toBe('p.loose');
  });

  it('the tab order view numbers what the keyboard reaches and flags the jumps and what shows no focus; the order finding names the element', async () => {
    // (jsdom draws no focus: the links and button.one are given an outline when focused)
    const style = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, ...more) => {
      const computed = style(element, ...more);
      return element === document.activeElement && element.matches('a, .one') ? Object.assign(Object.create(computed), { outlineStyle: 'solid', outlineWidth: '2px' }) : computed;
    });
    await open();
    const order = findAll('accessibility-finding').filter((row) => row.dataset.severity === 'warning').map((row) => find('accessibility-finding-selector', row).textContent);
    expect(order).toContain('button.three');
    find('accessibility-tab-order').focus();
    await click(find('accessibility-tab-order'));
    expect(find('accessibility-tab-order').getAttribute('aria-pressed')).toBe('true');
    expect(find('accessibility-root').classList.contains('ordering')).toBe(true);
    const badges = findAll('accessibility-order-badge');
    expect(badges.map((badge) => badge.textContent)).toEqual(['1', '2', '3', '4', '5']);
    expect(badges.map((badge) => badge.classList.contains('jump'))).toEqual([false, false, false, false, true]);
    await settle(400);
    expect(badges.map((badge) => badge.classList.contains('unseen'))).toEqual([false, false, true, false, true]);
    expect(badges[4].title).toBe('jump · noFocus');
    const unseen = findAll('accessibility-group').find((row) => row.dataset.rule === 'focus-visible');
    expect(find('accessibility-group-count', unseen).textContent).toBe('2');
    expect(root.activeElement).toBe(find('accessibility-tab-order'));
    expect(badges[2].style.transform).toBe('translate(-8px, 190px)');
    expect(find('accessibility-order-lines').querySelector('.jump').getAttribute('d')).toBe('M230 315L30 315');
    await click(find('accessibility-tab-order'));
    expect(findAll('accessibility-order-badge')).toHaveLength(0);
    expect(find('accessibility-order').hidden).toBe(true);
  });
});

describe('the report', () => {
  it('copies as Markdown and as JSON, with what the filters show', async () => {
    await open();
    await click(find('accessibility-copy-report'));
    const markdown = copied()[0];
    expect(markdown).toMatch(/^# Accessibility report\n\n\*\*Shop\*\* {2}\n<http:\/\/localhost[^>]*>/);
    expect(markdown).toContain('**Score: 14/100** · 4 errors · 2 warnings · 1 notice');
    expect(markdown).toContain('## Error: Image without alternative text (1)\n\n[WCAG 1.1.1 · Level A](https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html)\n\nGive it alt text.');
    await click(find('accessibility-filter-error'));
    await click(find('accessibility-copy-json'));
    const json = JSON.parse(copied()[1]);
    expect(json).toMatchObject({ title: 'Shop', engine: 'Checked with axe-core 4.14.1', score: 14, counts: { error: 4, warning: 0, notice: 0 } });
    expect(json.rules.map((rule) => rule.id)).toEqual(['button-name', 'color-contrast', 'html-has-lang', 'image-alt']);
    expect(json.rules[1].findings[0]).toMatchObject({ selector: 'p.faint', contrast: { foreground: '#bbbbbb', background: '#ffffff', ratio: 1.92, expected: 4.5 } });
  });

  it('Re-run checks again', async () => {
    await open();
    const before = axe.run.mock.calls.length;
    document.querySelector('img').alt = 'A photo';
    FOUND['image-alt'].saved = FOUND['image-alt'].splice(0);
    try {
      await click(find('accessibility-rerun'));
      await settle(400);
    } finally { FOUND['image-alt'].push(...FOUND['image-alt'].saved); }
    expect(axe.run.mock.calls.length).toBe(before * 2);
    expect(groups().map(([rule]) => rule)).not.toContain('image-alt');
  });
});

describe('opening and closing', () => {
  it('the shortcut again closes it and takes everything off the page; once more opens it again', async () => {
    await open();
    expect(findAll('accessibility-mark').length).toBeGreaterThan(0);
    api().toggle();
    expect(host()).toBeNull();
    expect(api().opened).toBe(false);
    api().toggle({ texts: TEXTS, plurals: PLURALS, rules: {}, dir: 'ltr', lang: 'en' });
    await settle(400);
    expect(host()).not.toBeNull();
    expect(findAll('accessibility-group').length).toBe(7);
  });

  it('a copy left by an extension reload is replaced', async () => {
    await open();
    const old = api();
    old.alive = () => false;
    const stop = vi.spyOn(old, 'stop');
    new Function(SOURCE)();
    expect(stop).toHaveBeenCalled();
    expect(api()).not.toBe(old);
  });

  it('does nothing without axe-core', () => {
    delete globalThis.axe;
    new Function(RULES)();
    new Function(SOURCE)();
    expect(api()).toBeUndefined();
  });
});
