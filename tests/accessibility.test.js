// accessibility.js (the Accessibility check page tool), a classic script: its source runs in the jsdom window after
// utils/wcag.js and utils/accessibility.js (and, where a test asks, the own checks), over a page with known problems, as
// the background injects them. axe-core is a stand-in that finds what the page is built to have (jsdom can't lay out or
// colour a page); each element's box is its data-box.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file) => readFileSync(resolve(process.cwd(), file), 'utf8');
const WCAG = read('utils/wcag.js');
const RULES = read('utils/accessibility.js');
const CHECKS = ['common', 'keyboard', 'focus', 'dialogs', 'bypass', 'motion', 'colors', 'target-size', 'text-spacing', 'forms'].map((name) => read(`utils/accessibility-checks/${name}.js`));
const SOURCE = read('accessibility.js');
const TEMPLATES = {
  checking: 'Checking… {percent}%', contrast: 'Contrast {ratio}:1 (needs {expected}:1)', engine: 'Checked with axe-core {version}', scoreLabel: 'Score: {score} out of 100',
  title: 'Accessibility check', reportHeading: 'Accessibility report', error: 'Error', warning: 'Warning', notice: 'Notice', review: 'Needs review', score: 'Score', target: 'Target',
  bestPractice: 'Best practice', experimental: 'Experimental', copied: 'Copied', understanding: 'Understanding {number}', howToMeet: 'How to meet', technique: 'Technique {id}',
  axeRule: 'axe rule', actRule: 'ACT rule {id}', apgPattern: 'APG: {name}', outsideTarget: 'Beyond the target', principleCounts: '{name}: {fail} failed, {review} to review, {pass} passed',
  perceivable: 'Perceivable', operable: 'Operable', understandable: 'Understandable', robust: 'Robust', outcomeFail: 'Fails', outcomeReview: 'To review', outcomePass: 'Passes',
  detailLooksClickable: 'Looks clickable ({why}) but Tab never reaches it', noteStopped: 'Stopped before the end', noteFrames: '{count} frames not checked',
};
const TEXTS = Object.fromEntries([...new Set([...[...SOURCE.matchAll(/\btexts\.(\w+)/g)].map(([, name]) => name), ...Object.keys(TEMPLATES)])].map((name) => [name, TEMPLATES[name] || name]));
const PLURALS = {
  errors: { one: '{count} error', other: '{count} errors' }, warnings: { one: '{count} warning', other: '{count} warnings' }, notices: { one: '{count} notice', other: '{count} notices' },
  reviews: { one: '{count} to review', other: '{count} to review' }, more: { one: 'Show {count} more', other: 'Show {count} more' },
  order: { one: '{count} element in the tab order', other: '{count} elements in the tab order' }, passedCriteria: { one: '{count} criterion passed', other: '{count} criteria passed' },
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
const RULE_LIST = ['image-alt', 'button-name', 'heading-order', 'color-contrast', 'html-has-lang', 'region', 'list', 'color-contrast-enhanced', 'new-rule', 'old-rule'];
const RULE_TAGS = {
  'image-alt': ['wcag2a', 'wcag111', 'section508', 'EN-301-549', 'EN-9.1.1.1', 'TT7.a', 'RGAA-1.1.1'], 'button-name': ['wcag2a', 'wcag412'], 'heading-order': ['best-practice'],
  'color-contrast': ['wcag2aa', 'wcag143'], 'html-has-lang': ['wcag2a', 'wcag311'], region: ['best-practice'], list: ['wcag2a', 'wcag131'], 'color-contrast-enhanced': ['wcag2aaa', 'wcag146'],
  'new-rule': ['experimental'], 'old-rule': ['deprecated'],
};
const IMPACTS = { 'image-alt': 'critical', 'button-name': 'critical', 'heading-order': 'moderate', 'color-contrast': 'serious', 'html-has-lang': 'serious', region: 'moderate', list: 'serious', 'color-contrast-enhanced': 'serious' };
const CONTRAST = { any: [{ data: { fgColor: '#bbbbbb', bgColor: '#ffffff', contrastRatio: 1.92, expectedContrastRatio: '4.5:1', fontSize: '12.0pt', fontWeight: 'normal' } }] };
// What the stand-in finds: rule -> the elements (by selector) and what it says about each; INCOMPLETE: what it can't tell.
const FOUND = {
  'image-alt': [['img', { failureSummary: 'Fix any of the following:\n  Element does not have an alt attribute' }]],
  'button-name': [['#empty', {}]],
  'heading-order': [['h3', {}]],
  'color-contrast': [['p.faint', CONTRAST]],
  'html-has-lang': [['html', {}]],
  region: [['p.loose', {}]],
  'color-contrast-enhanced': [['p.faint', CONTRAST]],
};
const INCOMPLETE = { 'color-contrast': [['h1', { any: [{ message: 'Element’s background color could not be determined due to a background image' }] }]] };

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
const choose = async (select, value) => { select.value = value; select.dispatchEvent(new Event('change')); await settle(); };
const copied = () => navigator.clipboard.writeText.mock.calls.map(([text]) => text);
const groups = () => findAll('accessibility-group').map((row) => [row.dataset.rule || row.dataset.criterion || row.dataset.key, find('accessibility-group-count', row).textContent]);
const groupOf = (rule) => findAll('accessibility-group').find((row) => row.dataset.rule === rule);
const bodyOf = (rule) => { const row = groupOf(rule); return row.nextElementSibling && row.nextElementSibling.dataset.testid === 'accessibility-group-body' ? row.nextElementSibling : null; };
const findingAt = (selector) => findAll('accessibility-finding').find((item) => find('accessibility-finding-selector', item)?.textContent === selector);
const host = () => document.querySelector('[data-testid="accessibility-host"]');
const api = () => window.__tabazingAccessibility;

function standIn() {
  const nodesOf = (id, table) => table[id].map(([selector, more]) => { const element = document.querySelector(selector); return { element, html: element.outerHTML.slice(0, 120), impact: IMPACTS[id], ...more }; });
  const result = (id, table) => ({ id, impact: IMPACTS[id], tags: RULE_TAGS[id], help: `axe says: ${id}`, description: `axe explains ${id}`, nodes: nodesOf(id, table) });
  return {
    version: '4.14.1',
    getRules: () => RULE_LIST.map((ruleId) => ({ ruleId, tags: RULE_TAGS[ruleId], help: `axe says: ${ruleId}`, description: `axe explains ${ruleId}` })),
    _audit: { rules: RULE_LIST.map((id) => ({ id, impact: IMPACTS[id], actIds: id === 'image-alt' ? ['23a2a8'] : undefined })) },
    run: vi.fn((context, options) => new Promise((done) => {
      const found = { violations: [], incomplete: [], passes: [] };
      for (const id of options.runOnly.values) {
        if (FOUND[id]) found.violations.push(result(id, FOUND));
        if (INCOMPLETE[id]) found.incomplete.push(result(id, INCOMPLETE));
        if (!FOUND[id] && !INCOMPLETE[id]) found.passes.push({ id, impact: null });
      }
      runs.push({ context, options, resolve: () => done(found) });
      if (!holding) done(found);
    })),
  };
}
async function open(setup = {}, { checks = false, wait = 400 } = {}) {
  const attach = Element.prototype.attachShadow;
  root = null;
  const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { root = attach.call(this, options); return root; });
  try {
    new Function(WCAG)(); new Function(RULES)();
    if (checks) for (const source of CHECKS) new Function(source)();
    new Function(SOURCE)();
  } finally { spy.mockRestore(); }
  api().toggle({ texts: TEXTS, plurals: PLURALS, rules: { 'image-alt': { title: 'Image without alternative text', help: 'Give it alt text.' } }, target: '', dir: 'ltr', lang: 'en', ...setup });
  await settle(wait);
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
  delete globalThis.__tabazingWcag;
  delete globalThis.__tabazingAccessibilityChecks;
  delete globalThis.axe;
  delete navigator.clipboard;
  document.documentElement.removeAttribute('style');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the check', () => {
  it('runs all of axe-core’s rules but the deprecated ones in batches (the slow ones alone, last), leaving its own panel out, then lists what it found, the worst first', async () => {
    await open();
    expect(host()).not.toBeNull();
    expect(find('accessibility-title').textContent).toBe('Accessibility check');
    const ran = axe.run.mock.calls.flatMap(([, options]) => options.runOnly.values);
    expect(ran.sort()).toEqual(['button-name', 'color-contrast', 'color-contrast-enhanced', 'heading-order', 'html-has-lang', 'image-alt', 'list', 'new-rule', 'region']);
    expect(axe.run.mock.calls.slice(-2).map(([, options]) => options.runOnly.values)).toEqual([['color-contrast'], ['color-contrast-enhanced']]);
    for (const [context, options] of axe.run.mock.calls) {
      expect(context.exclude).toContain(host());
      expect(options.resultTypes).toEqual(['violations', 'incomplete']);
    }
    expect(groups()).toEqual([['color-contrast', '2'], ['button-name', '1'], ['html-has-lang', '1'], ['image-alt', '1'], ['heading-order', '1'], ['tab-order', '1'],
      ['color-contrast-enhanced', '1'], ['region', '1']]);
    expect(['error', 'warning', 'notice', 'review'].map((severity) => find('accessibility-count-' + severity).textContent)).toEqual(['4', '2', '2', '1']);
    expect(find('accessibility-progress').hidden).toBe(true);
    expect(find('accessibility-engine').textContent).toBe('Checked with axe-core 4.14.1');
  });

  it('lists what axe-core couldn’t tell as needing review, with what to check by hand', async () => {
    await open();
    const review = findAll('accessibility-finding', bodyOf('color-contrast')).find((row) => row.dataset.severity === 'review');
    expect(find('accessibility-finding-selector', review).textContent).toBe('h1');
    expect(find('accessibility-review-hint', bodyOf('color-contrast')).textContent).toBe('reviewHint');
    await click(review);
    expect(findAll('accessibility-message').map((line) => line.textContent)).toEqual(['Element’s background color could not be determined due to a background image']);
    await click(find('accessibility-filter-review'));
    expect(groups()).toEqual([['color-contrast', '1']]);
  });

  it('scores the page by the weight of the rules it passes, among those the target holds it to', async () => {
    await open();
    // failed: critical ×2 (20), serious ×2 (14), moderate ×3 (heading-order, region, tab-order: 9); passed: list, serious (7);
    // left out: color-contrast-enhanced (AAA, beyond WCAG 2.2 AA) and new-rule (experimental)
    expect(find('accessibility-score-value').textContent).toBe('14');
    expect(find('accessibility-score').getAttribute('aria-label')).toBe('Score: 14 out of 100');
  });

  it('sums up the target’s success criteria by principle, and filters by one', async () => {
    await open();
    const tally = (principle) => ['fail', 'review', 'pass'].map((outcome) => find('accessibility-principle-' + outcome, find('accessibility-principle-' + principle)).textContent);
    expect(['perceivable', 'operable', 'understandable', 'robust'].map(tally)).toEqual([['2', '0', '1'], ['1', '0', '0'], ['1', '0', '0'], ['1', '0', '0']]);
    expect(find('accessibility-principle-perceivable').getAttribute('aria-label')).toBe('Perceivable: 2 failed, 0 to review, 1 passed');
    await click(find('accessibility-principle-robust'));
    expect(groups()).toEqual([['button-name', '1']]);
    expect(find('accessibility-principle-robust').getAttribute('aria-pressed')).toBe('true');
  });

  it('the target decides what fails: a stricter one makes the AAA finding an error, counts it in the score, and is kept', async () => {
    await open();
    expect(find('accessibility-target').value).toBe('2.2-AA');
    expect(groupOf('color-contrast-enhanced').dataset.severity).toBe('notice');
    await choose(find('accessibility-target'), '2.2-AAA');
    expect(groupOf('color-contrast-enhanced').dataset.severity).toBe('error');
    expect(find('accessibility-score-value').textContent).toBe('12'); // (7 out of 57)
    expect(find('accessibility-count-error').textContent).toBe('5');
    expect(await chrome.storage.local.get('accessibilityTarget')).toEqual({ accessibilityTarget: '2.2-AAA' });
  });

  it('opens with the target saved last time', async () => {
    await open({ target: '2.0-A' });
    expect(find('accessibility-target').value).toBe('2.0-A');
    expect(groupOf('color-contrast').dataset.severity).toBe('notice'); // (1.4.3 is AA)
  });

  it('shows its progress while it checks; Stop keeps what it found so far and says so', async () => {
    holding = true;
    await open();
    expect(find('accessibility-progress').hidden).toBe(false);
    expect(find('accessibility-status').textContent).toBe('Checking… 0%');
    expect(find('accessibility-stop').hidden).toBe(false);
    runs[0].resolve();
    await settle(200);
    expect(find('accessibility-status').textContent).toMatch(/^Checking… [1-9]\d?%$/);
    await click(find('accessibility-stop'));
    for (const run of runs) run.resolve();
    await settle(400);
    expect(axe.run).toHaveBeenCalledTimes(2);
    expect(find('accessibility-progress').hidden).toBe(true);
    expect(groups().map(([rule]) => rule)).toContain('image-alt');
    expect(groups().map(([rule]) => rule)).not.toContain('color-contrast-enhanced');
    expect(findAll('accessibility-note').map((note) => note.textContent)).toEqual(['Stopped before the end']);
  });

  it('stops when it closes', async () => {
    holding = true;
    await open();
    runs[0].resolve();
    await settle(200);
    const asked = axe.run.mock.calls.length;
    api().toggle();
    expect(host()).toBeNull();
    for (const run of runs) run.resolve();
    await settle(400);
    expect(axe.run.mock.calls.length).toBe(asked);
    expect(api().opened).toBe(false);
  });

  it('says so when the check fails', async () => {
    axe.run.mockImplementation(async () => { throw new Error('axe broke'); });
    await open();
    expect(find('accessibility-status').textContent).toBe('failed');
    expect(find('accessibility-copy-report').disabled).toBe(true);
  });

  it('says when it found nothing', async () => {
    axe.run.mockImplementation(async (context, options) => ({ violations: [], incomplete: [], passes: options.runOnly.values.map((rule) => ({ id: rule })) }));
    document.querySelector('.one').remove();
    await open();
    expect(find('accessibility-empty-title').textContent).toBe('noFindings');
    expect(find('accessibility-score-value').textContent).toBe('100');
  });

  it('notes the frames it doesn’t look into', async () => {
    document.body.insertAdjacentHTML('beforeend', '<iframe src="about:blank"></iframe>');
    await open();
    expect(findAll('accessibility-note').map((note) => note.textContent)).toEqual(['1 frames not checked']);
  });
});

describe('the guidelines of each finding', () => {
  it('a rule shows each success criterion it is about (number, name, level, the WCAG versions), its pages, every other standard and the sources', async () => {
    await open();
    const about = bodyOf('image-alt');
    expect(find('accessibility-group-title', groupOf('image-alt')).textContent).toBe('Image without alternative text');
    expect(find('accessibility-group-criteria', groupOf('image-alt')).textContent).toBe('1.1.1 · A');
    expect(find('accessibility-help', about).textContent).toBe('Give it alt text.');
    const criterion = find('accessibility-criterion', about);
    expect(criterion.dataset.criterion).toBe('1.1.1');
    expect(find('accessibility-criterion-line', criterion).textContent).toBe('SC 1.1.1 Non-text Content · A · WCAG 2.0, 2.1, 2.2');
    expect(find('accessibility-outside-target', criterion)).toBeNull();
    const understanding = find('accessibility-understanding', criterion);
    expect([understanding.textContent, understanding.href, understanding.rel]).toEqual(['Understanding 1.1.1', 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html', 'noopener noreferrer']);
    expect(find('accessibility-how-to-meet', criterion).href).toBe('https://www.w3.org/WAI/WCAG22/quickref/#non-text-content');
    expect(findAll('accessibility-standard-badge', about).map((badge) => badge.textContent)).toEqual(['WCAG 2.0', 'WCAG 2.1', 'WCAG 2.2', 'Section 508', 'EN 301 549 9.1.1.1', 'Trusted Tester 5 7.a', 'RGAA 4 1.1.1']);
    expect(find('accessibility-axe-rule', about).href).toBe('https://dequeuniversity.com/rules/axe/4.14/image-alt');
    const act = find('accessibility-act-rule', about);
    expect([act.textContent, act.href]).toEqual(['ACT rule 23a2a8', 'https://www.w3.org/WAI/standards-guidelines/act/rules/23a2a8/']);
  });

  it('marks a criterion beyond the target, a best practice and an experimental rule as such', async () => {
    await open();
    const enhanced = find('accessibility-criterion', bodyOf('color-contrast-enhanced'));
    expect(find('accessibility-criterion-line', enhanced).textContent).toBe('SC 1.4.6 Contrast (Enhanced) · AAA · WCAG 2.0, 2.1, 2.2');
    expect(find('accessibility-outside-target', enhanced).textContent).toBe('Beyond the target');
    expect(find('accessibility-group-criteria', groupOf('heading-order')).textContent).toBe('Best practice');
    expect(findAll('accessibility-standard-flag', bodyOf('heading-order')).map((flag) => flag.textContent)).toEqual(['Best practice']);
    expect(find('accessibility-criteria', bodyOf('heading-order'))).toBeNull();
    expect(find('accessibility-axe-rule', bodyOf('heading-order')).href).toBe('https://dequeuniversity.com/rules/axe/4.14/heading-order');
  });

  it('filters by standard and by level', async () => {
    await open();
    const options = findAll('accessibility-standard-option').map((option) => [option.value, option.textContent]);
    expect(options).toEqual([['', 'allStandards'], ['wcag20', 'WCAG 2.0 (7)'], ['wcag21', 'WCAG 2.1 (7)'], ['wcag22', 'WCAG 2.2 (7)'], ['section508', 'Section 508 (6)'], ['en301549', 'EN 301 549 (6)'],
      ['trustedTester', 'Trusted Tester 5 (1)'], ['rgaa', 'RGAA 4 (1)'], ['act', 'W3C ACT (1)'], ['bestPractice', 'Best practice (2)']]);
    await choose(find('accessibility-standard'), 'bestPractice');
    expect(groups().map(([rule]) => rule)).toEqual(['heading-order', 'region']);
    await choose(find('accessibility-standard'), '');
    await click(find('accessibility-level-AAA'));
    expect(groups().map(([rule]) => rule)).toEqual(['color-contrast-enhanced']);
    await click(find('accessibility-level-A'));
    expect(groups().map(([rule]) => rule)).toEqual(['button-name', 'html-has-lang', 'image-alt', 'tab-order', 'color-contrast-enhanced']);
  });

  it('groups by success criterion (the passed ones counted) or by element', async () => {
    await open();
    await click(find('accessibility-group-by-criterion'));
    expect(find('accessibility-group-by-criterion').getAttribute('aria-pressed')).toBe('true');
    expect(groups()).toEqual([['1.1.1', '1'], ['1.4.3', '2'], ['3.1.1', '1'], ['4.1.2', '1'], ['2.4.3', '1'], ['', '2'], ['1.4.6', '1']]
      .map(([criterion, count]) => [criterion || expect.any(String), count]));
    const contrast = findAll('accessibility-group').find((row) => row.dataset.criterion === '1.4.3');
    expect(find('accessibility-group-title', contrast).textContent).toBe('1.4.3 Contrast (Minimum)');
    expect(find('accessibility-criterion-line', contrast.nextElementSibling).textContent).toBe('SC 1.4.3 Contrast (Minimum) · AA · WCAG 2.0, 2.1, 2.2');
    expect(find('accessibility-passed-criteria').textContent).toBe('1 criterion passed');
    await click(find('accessibility-group-by-element'));
    const faint = findAll('accessibility-group').find((row) => find('accessibility-group-title', row).textContent === 'p.faint');
    expect(find('accessibility-group-count', faint).textContent).toBe('2');
    expect(findAll('accessibility-finding-title', faint.nextElementSibling).map((title) => title.textContent)).toEqual(['axe says: color-contrast', 'axe says: color-contrast-enhanced']);
  });
});

describe('the list', () => {
  it('the severity chips are one Tab stop, the arrows go along them (and stay inside the panel)', async () => {
    await open();
    const chips = ['error', 'warning', 'notice', 'review'].map((severity) => find('accessibility-filter-' + severity));
    expect(chips.map((chip) => chip.tabIndex)).toEqual([0, -1, -1, -1]);
    const pageKeys = vi.fn();
    document.addEventListener('keydown', pageKeys);
    chips[0].focus();
    const press = (key) => { const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }); root.activeElement.dispatchEvent(event); return event; };
    expect(press('ArrowRight').defaultPrevented).toBe(true);
    expect(root.activeElement).toBe(chips[1]);
    press('End');
    expect(root.activeElement).toBe(chips[3]);
    expect(press('ArrowRight').defaultPrevented).toBe(false);
    press('Home');
    expect(root.activeElement).toBe(chips[0]);
    expect(pageKeys).not.toHaveBeenCalled();
    document.removeEventListener('keydown', pageKeys);
  });

  it('filters by severity, by rule and by words', async () => {
    await open();
    await click(find('accessibility-filter-warning'));
    expect(groups().map(([rule]) => rule)).toEqual(['heading-order', 'tab-order']);
    expect(find('accessibility-filter-warning').getAttribute('aria-pressed')).toBe('true');
    await click(find('accessibility-filter-notice'));
    expect(groups().map(([rule]) => rule)).toEqual(['heading-order', 'tab-order', 'color-contrast-enhanced', 'region']);
    await click(find('accessibility-filter-warning'));
    await click(find('accessibility-filter-notice'));
    expect(findAll('accessibility-rule-filter-option')[0].textContent).toBe('allRules (9)');
    await choose(find('accessibility-rule-filter'), 'image-alt');
    expect(groups().map(([rule]) => rule)).toEqual(['image-alt']);
    await choose(find('accessibility-rule-filter'), '');
    const search = find('accessibility-search');
    search.value = 'faint';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(groups().map(([rule]) => rule)).toEqual(['color-contrast', 'color-contrast-enhanced']);
    search.value = 'nothing like this';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(find('accessibility-empty-title').textContent).toBe('noMatches');
  });

  it('a finding opens to its details, its HTML as text, its selector to copy and Show on the page', async () => {
    await open();
    await click(findingAt('p.loose'));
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
    await click(findAll('accessibility-finding', bodyOf('color-contrast')).find((row) => row.dataset.severity === 'error'));
    expect(find('accessibility-contrast-ratio').textContent).toBe('Contrast 1.92:1 (needs 4.5:1)');
    expect(findAll('accessibility-swatch').map((swatch) => swatch.textContent)).toEqual(['textColor #bbbbbb', 'backgroundColor #ffffff']);
    await click(findingAt('img'));
    expect(findAll('accessibility-message').map((line) => line.textContent)).toEqual(['Fix any of the following:', 'Element does not have an alt attribute']);
  });

  it('a page-wide finding has no mark and can’t be shown', async () => {
    await open();
    await click(findingAt('html'));
    expect(find('accessibility-show').disabled).toBe(true);
    expect(findAll('accessibility-mark')).toHaveLength(7); // (an element each, but html-has-lang's)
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
    expect(focused().dataset.testid).toBe('accessibility-finding');
    await keyDown('ArrowRight');
    expect(focused().getAttribute('aria-expanded')).toBe('true');
    expect(find('accessibility-finding-details')).not.toBeNull();
    const shown = await keyDown('Enter');
    expect(shown.defaultPrevented).toBe(true);
    expect(document.querySelector('p.faint').scrollIntoView).toHaveBeenCalled();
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
    expect(marks.find((mark) => mark.style.transform === 'translate(0px, 40px)').dataset.severity).toBe('review');
  });

  it('hovering a finding lights its element up; a badge opens its finding', async () => {
    await open();
    const row = findingAt('h3');
    row.dispatchEvent(new MouseEvent('mouseenter'));
    await settle();
    expect(find('accessibility-spotlight').hidden).toBe(false);
    expect(find('accessibility-spotlight').style.transform).toBe('translate(0px, 90px)');
    row.dispatchEvent(new MouseEvent('mouseleave'));
    await settle();
    expect(find('accessibility-spotlight').hidden).toBe(true);
    await click(find('accessibility-filter-notice'));
    const badge = find('accessibility-mark-badge', findAll('accessibility-mark').find((mark) => mark.style.transform === 'translate(0px, 270px)'));
    expect(findAll('accessibility-mark')).toHaveLength(2); // (p.loose, p.faint's AAA contrast)
    await click(badge);
    expect(find('accessibility-filter-notice').getAttribute('aria-pressed')).toBe('false');
    expect(focused().dataset.testid).toBe('accessibility-finding');
    expect(find('accessibility-finding-selector', focused()).textContent).toBe('p.loose');
  });

  it('the tab order view numbers what the keyboard reaches and flags where it jumps; the order finding names the element', async () => {
    await open();
    expect(find('accessibility-finding-selector', findAll('accessibility-finding', bodyOf('tab-order'))[0]).textContent).toBe('button.three');
    find('accessibility-tab-order').focus();
    await click(find('accessibility-tab-order'));
    expect(find('accessibility-tab-order').getAttribute('aria-pressed')).toBe('true');
    expect(find('accessibility-root').classList.contains('ordering')).toBe(true);
    const badges = findAll('accessibility-order-badge');
    expect(badges.map((badge) => badge.textContent)).toEqual(['1', '2', '3', '4', '5']);
    expect(badges.map((badge) => badge.classList.contains('jump'))).toEqual([false, false, false, false, true]);
    await settle(400);
    expect(badges[4].title).toBe('jump');
    expect(root.activeElement).toBe(find('accessibility-tab-order'));
    expect(badges[2].style.transform).toBe('translate(-8px, 190px)');
    expect(find('accessibility-order-lines').querySelector('.jump').getAttribute('d')).toBe('M230 315L30 315');
    await click(find('accessibility-tab-order'));
    expect(findAll('accessibility-order-badge')).toHaveLength(0);
    expect(find('accessibility-order').hidden).toBe(true);
  });
});

describe('the checks axe-core can’t make', () => {
  // jsdom keeps computed styles until the page changes, which focus alone doesn't: a mark on <html> tells it focus moved.
  // (It reads no pseudo-element's style, and its buttons' borders change on focus: the page's are none.)
  const focusMoved = () => document.documentElement.toggleAttribute('data-focus-moved');
  beforeEach(() => {
    const computed = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => { if (pseudo) throw new Error('jsdom has no pseudo-elements'); return computed.call(window, element); });
    document.addEventListener('focusin', focusMoved);
    document.addEventListener('focusout', focusMoved);
    document.head.insertAdjacentHTML('beforeend', '<style id="focus-style">button, a { outline-style: none; border-style: none; } a:focus, .one:focus { outline-style: solid; outline-width: 3px; outline-color: rgb(0, 0, 0); }</style>');
    document.body.insertAdjacentHTML('beforeend', '<div class="buy" onclick="buy()" data-box="0,340,80,30">Buy</div>');
  });
  afterEach(() => {
    document.removeEventListener('focusin', focusMoved);
    document.removeEventListener('focusout', focusMoved);
    document.getElementById('focus-style').remove();
  });

  it('runs each after axe-core and lists its findings with their criteria, details and sources; focus goes back to where it was', async () => {
    await open({}, { checks: true, wait: 3000 });
    const unreachable = bodyOf('keyboard-unreachable');
    expect(find('accessibility-finding-selector', findAll('accessibility-finding', unreachable)[0]).textContent).toBe('div.buy');
    expect(find('accessibility-criterion-line', unreachable).textContent).toBe('SC 2.1.1 Keyboard · A · WCAG 2.0, 2.1, 2.2');
    expect(findAll('accessibility-technique', unreachable).map((link) => link.textContent)).toEqual(['Technique G202', 'Technique SCR29', 'Technique SCR35', 'Technique F54', 'Technique F42']);
    expect(find('accessibility-technique', unreachable).href).toBe('https://www.w3.org/WAI/WCAG22/Techniques/general/G202');
    expect(find('accessibility-apg', unreachable).href).toBe('https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/');
    expect(find('accessibility-axe-rule', unreachable)).toBeNull();
    expect(find('accessibility-finding-note', findAll('accessibility-finding', unreachable)[0]).textContent).toBe('Looks clickable (onclick) but Tab never reaches it');
    expect(groupOf('keyboard-unreachable').dataset.severity).toBe('error');
    const visible = bodyOf('focus-visible');
    expect(findAll('accessibility-finding', visible).map((row) => find('accessibility-finding-selector', row).textContent)).toEqual(['#empty', 'button.three']);
    expect(find('accessibility-act-rule', visible).href).toBe('https://www.w3.org/WAI/standards-guidelines/act/rules/oj04fd/');
    expect(groupOf('target-size-enhanced').dataset.severity).toBe('notice'); // (AAA)
    expect(groupOf('reflow').dataset.severity).toBe('review');
    expect(document.activeElement).toBe(host());
    expect(root.activeElement).toBe(find('accessibility-panel'));
  });

  it('the tab order view flags what showed no focus', async () => {
    await open({}, { checks: true, wait: 3000 });
    await click(find('accessibility-tab-order'));
    const badges = findAll('accessibility-order-badge');
    expect(badges.map((badge) => badge.classList.contains('unseen'))).toEqual([false, false, true, false, true]);
    expect(badges[4].title).toBe('jump · noFocus');
  });

  it('the colour vision preview filters the page while chosen, and puts the page’s own filter back', async () => {
    document.documentElement.style.setProperty('filter', 'contrast(1.1)');
    await open({}, { checks: true, wait: 3000 });
    await choose(find('accessibility-vision'), 'deuteranopia');
    expect(document.documentElement.style.getPropertyValue('filter')).toBe('url(#windowful-vision-deuteranopia)');
    expect(document.documentElement.style.getPropertyPriority('filter')).toBe('important');
    const filters = document.querySelector('[data-testid="accessibility-vision-filters"]');
    expect([...filters.querySelectorAll('filter')].map((filter) => filter.id)).toEqual(['windowful-vision-protanopia', 'windowful-vision-deuteranopia', 'windowful-vision-tritanopia', 'windowful-vision-achromatopsia']);
    await choose(find('accessibility-vision'), 'none');
    expect(document.documentElement.style.getPropertyValue('filter')).toBe('contrast(1.1)');
    expect(document.querySelector('[data-testid="accessibility-vision-filters"]')).toBeNull();
    await choose(find('accessibility-vision'), 'achromatopsia');
    api().toggle();
    expect(document.documentElement.style.getPropertyValue('filter')).toBe('contrast(1.1)');
  });
});

describe('the report', () => {
  it('copies as Markdown with the target, the principles, each criterion and every finding’s guidelines and sources', async () => {
    await open();
    await click(find('accessibility-copy-report'));
    const markdown = copied()[0];
    expect(markdown).toMatch(/^# Accessibility report\n\n\*\*Shop\*\* {2}\n<http:\/\/localhost[^>]*>/);
    expect(markdown).toContain('**Target: WCAG 2.2 AA** · **Score: 14/100** · 4 errors · 2 warnings · 2 notices · 1 to review');
    expect(markdown).toContain('| Perceivable | 2 | 0 | 1 |');
    expect(markdown).toContain('- Fails: [SC 1.4.3 Contrast (Minimum) · AA · WCAG 2.0, 2.1, 2.2](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)');
    expect(markdown).toContain('- Passes: [SC 1.3.1 Info and Relationships · A · WCAG 2.0, 2.1, 2.2](https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html)');
    expect(markdown).toContain('## Error: Image without alternative text (1)');
    expect(markdown).toContain('https://www.w3.org/WAI/standards-guidelines/act/rules/23a2a8/');
  });

  it('copies as JSON and CSV, with what the filters show', async () => {
    await open();
    await click(find('accessibility-filter-error'));
    await choose(find('accessibility-format'), 'json');
    await click(find('accessibility-copy-report'));
    const json = JSON.parse(copied()[0]);
    expect(json).toMatchObject({ title: 'Shop', engine: 'Checked with axe-core 4.14.1', target: '2.2-AA', score: 14, counts: { error: 4, warning: 0, notice: 0, review: 0 } });
    expect(json.rules.map((rule) => rule.id)).toEqual(['button-name', 'color-contrast', 'html-has-lang', 'image-alt']);
    expect(json.rules[1].findings).toEqual([expect.objectContaining({ selector: 'p.faint', contrast: expect.objectContaining({ foreground: '#bbbbbb', background: '#ffffff', ratio: 1.92, expected: 4.5 }) })]);
    expect(json.rules[1].criteria[0]).toMatchObject({ number: '1.4.3', level: 'AA', versions: ['2.0', '2.1', '2.2'], inTarget: true });
    await choose(find('accessibility-format'), 'csv');
    await click(find('accessibility-copy-report'));
    const lines = copied()[1].replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('severity,rule,title,criteria,levels,versions,standards,selector,html,details,understanding,references');
    expect(lines).toHaveLength(5);
    expect(lines[2]).toMatch(/^error,color-contrast,axe says: color-contrast,1\.4\.3 Contrast \(Minimum\),AA,2\.0; 2\.1; 2\.2,wcag20; wcag21; wcag22; section508; en301549,p\.faint,/);
  });

  it('downloads as a file named after the site and the day', async () => {
    const created = [];
    vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: vi.fn((blob) => { created.push(blob); return 'blob:report'; }), revokeObjectURL: vi.fn() }));
    const saved = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { saved.push([this.download, this.getAttribute('href')]); });
    await open();
    await choose(find('accessibility-format'), 'json');
    await click(find('accessibility-download'));
    expect(saved).toEqual([[expect.stringMatching(/^accessibility-localhost-\d{4}-\d{2}-\d{2}\.json$/), 'blob:report']]);
    expect(created[0].type).toBe('application/json;charset=utf-8');
    expect(JSON.parse(await new Promise((done) => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.readAsText(created[0]); })).score).toBe(14);
  });

  it('Re-run checks again', async () => {
    await open();
    const before = axe.run.mock.calls.length;
    document.querySelector('img').alt = 'A photo';
    const saved = FOUND['image-alt'];
    delete FOUND['image-alt'];
    try {
      await click(find('accessibility-rerun'));
      await settle(400);
    } finally { FOUND['image-alt'] = saved; }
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
    expect(findAll('accessibility-group').length).toBe(8);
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

  it('does nothing without axe-core or the guidelines', () => {
    delete globalThis.axe;
    new Function(WCAG)(); new Function(RULES)(); new Function(SOURCE)();
    expect(api()).toBeUndefined();
    globalThis.axe = axe;
    delete globalThis.__tabazingWcag;
    new Function(SOURCE)();
    expect(api()).toBeUndefined();
  });
});
