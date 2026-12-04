import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import '../../utils/accessibility.js';
const rules = globalThis.__tabazingAccessibilityRules;
const axe = createRequire(import.meta.url)('axe-core');

const finding = (rule, severity, more = {}) => ({ rule, severity, selector: '', html: '', details: [], ...more });

describe('ruleBatches', () => {
  it('leaves out the experimental, deprecated, review-only and AAA rules', () => {
    const batches = rules.ruleBatches([
      { ruleId: 'image-alt', tags: ['wcag2a', 'wcag111'] },
      { ruleId: 'new-one', tags: ['experimental'] },
      { ruleId: 'old-one', tags: ['deprecated'] },
      { ruleId: 'look', tags: ['review-item'] },
      { ruleId: 'enhanced', tags: ['wcag2aaa', 'wcag146'] },
    ]);
    expect(batches).toEqual([['image-alt']]);
  });
  it('runs the slow rules alone, after the rest in batches of the size', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ ruleId: `rule-${i}`, tags: [] }));
    const batches = rules.ruleBatches([{ ruleId: 'color-contrast', tags: [] }, ...many, { ruleId: 'target-size', tags: [] }], 2);
    expect(batches).toEqual([['rule-0', 'rule-1'], ['rule-2', 'rule-3'], ['rule-4'], ['color-contrast'], ['target-size']]);
  });
  it('runs most of axe-core’s rules, each once', () => {
    const all = rules.ruleBatches(axe.getRules()).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(all).toEqual(expect.arrayContaining(['image-alt', 'button-name', 'label', 'color-contrast', 'heading-order', 'html-has-lang', 'meta-viewport', 'tabindex', 'region']));
    expect(all).not.toContain('color-contrast-enhanced');
  });
});

describe('criteriaOf', () => {
  it('reads the success criteria, in order, with the level and the Understanding page', () => {
    expect(rules.criteriaOf(['cat.color', 'wcag2aa', 'wcag143', 'wcag111'])).toEqual([
      { number: '1.1.1', level: 'AA', url: 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html' },
      { number: '1.4.3', level: 'AA', url: 'https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html' },
    ]);
  });
  it('reads two-digit criteria and the 2.1 and 2.2 levels', () => {
    expect(rules.criteriaOf(['wcag21aa', 'wcag1412'])).toEqual([{ number: '1.4.12', level: 'AA', url: 'https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html' }]);
    expect(rules.criteriaOf(['wcag22aa', 'wcag258'])[0].number).toBe('2.5.8');
    expect(rules.criteriaOf(['wcag2a', 'wcag412'])[0].level).toBe('A');
  });
  it('has none for a best practice', () => {
    expect(rules.criteriaOf(['best-practice', 'cat.semantics'])).toEqual([]);
  });
  it('knows the Understanding page of every criterion the rules that run name, and of its own', () => {
    const ran = new Set(rules.ruleBatches(axe.getRules()).flat());
    const tags = [...axe.getRules().filter((rule) => ran.has(rule.ruleId)).flatMap((rule) => rule.tags), ...Object.values(rules.OWN_RULES).flatMap((rule) => rule.tags)];
    const missing = rules.criteriaOf(tags).filter((criterion) => !criterion.url).map((criterion) => criterion.number);
    expect(missing).toEqual([]);
  });
});

describe('severityOf', () => {
  it('makes critical and serious errors, moderate warnings, minor notices', () => {
    const wcag = ['wcag2a', 'wcag111'];
    expect(rules.severityOf('image-alt', 'critical', wcag)).toBe('error');
    expect(rules.severityOf('label', 'serious', wcag)).toBe('error');
    expect(rules.severityOf('tab-order', 'moderate', wcag)).toBe('warning');
    expect(rules.severityOf('something', 'minor', wcag)).toBe('notice');
  });
  it('never makes a best practice an error', () => {
    expect(rules.severityOf('heading-order', 'serious', ['best-practice'])).toBe('warning');
    expect(rules.severityOf('empty-heading', 'critical', ['cat.name-role-value'])).toBe('warning');
  });
  it('makes the page’s layout rules only notices', () => {
    for (const rule of ['region', 'bypass', 'skip-link', 'page-has-heading-one', 'landmark-one-main', 'landmark-unique']) expect(rules.severityOf(rule, 'serious', ['wcag2a', 'wcag241']), rule).toBe('notice');
  });
});

describe('scoreOf', () => {
  it('is 100 with nothing to look at or nothing found', () => {
    expect(rules.scoreOf([])).toBe(100);
    expect(rules.scoreOf([{ impact: 'critical', passed: true }, { impact: 'minor', passed: true }])).toBe(100);
  });
  it('weighs the failed rules by their impact', () => {
    expect(rules.scoreOf([{ impact: 'critical', passed: false }, { impact: 'minor', passed: true }])).toBe(9);
    expect(rules.scoreOf([{ impact: 'critical', passed: true }, { impact: 'minor', passed: false }])).toBe(91);
    expect(rules.scoreOf([{ impact: 'unknown', passed: false }, { impact: 'moderate', passed: true }])).toBe(50);
  });
});

describe('counting, filtering and grouping', () => {
  const findings = [
    finding('image-alt', 'error', { selector: 'img.hero', html: '<img class="hero">' }),
    finding('region', 'notice', { selector: 'p', html: '<p>Hi</p>' }),
    finding('image-alt', 'error', { selector: 'img.logo', html: '<img class="logo">' }),
    finding('heading-order', 'warning', { selector: 'h3', html: '<h3>Late</h3>' }),
  ];
  const titles = { 'image-alt': { title: 'Image without alternative text' }, 'heading-order': { title: 'Heading level skipped' }, region: { title: 'Content outside landmarks' } };
  it('counts each severity', () => {
    expect(rules.countBySeverity(findings)).toEqual({ error: 2, warning: 1, notice: 1 });
    expect(rules.countBySeverity([])).toEqual({ error: 0, warning: 0, notice: 0 });
  });
  it('filters by severity, rule and words', () => {
    expect(rules.filterFindings(findings, { severities: new Set(['error', 'notice']) })).toHaveLength(3);
    expect(rules.filterFindings(findings, { severities: new Set() })).toHaveLength(4);
    expect(rules.filterFindings(findings, { rule: 'heading-order' }).map((item) => item.selector)).toEqual(['h3']);
    expect(rules.filterFindings(findings, { query: 'LOGO img' }).map((item) => item.selector)).toEqual(['img.logo']);
    expect(rules.filterFindings(findings, { query: 'skipped' }, titles).map((item) => item.rule)).toEqual(['heading-order']);
    expect(rules.filterFindings(findings, { severities: new Set(['warning']), query: 'img' })).toEqual([]);
  });
  it('groups by rule, the worst first, then the most found, then by title', () => {
    const more = [...findings, finding('label', 'error'), finding('bypass', 'notice'), finding('bypass', 'notice')];
    const groups = rules.groupFindings(more, { ...titles, label: { title: 'Form field without a label' }, bypass: { title: 'No way to skip' } });
    expect(groups.map((group) => [group.rule, group.findings.length])).toEqual([['image-alt', 2], ['label', 1], ['heading-order', 1], ['bypass', 2], ['region', 1]]);
  });
  it('gives a group the worst severity of its findings', () => {
    const [group] = rules.groupFindings([finding('tab-order', 'notice'), finding('tab-order', 'warning')]);
    expect(group.severity).toBe('warning');
  });
  it('makes one mark per element, the worst severity of its findings', () => {
    const image = {}, heading = {};
    const marks = rules.marksOf([finding('a', 'notice', { element: image }), finding('b', 'error', { element: image }), finding('c', 'warning', { element: heading }), finding('d', 'error')]);
    expect(marks.map((mark) => [mark.element, mark.severity, mark.findings.length])).toEqual([[image, 'error', 2], [heading, 'warning', 1]]);
  });
});

describe('the report', () => {
  const labels = {
    heading: 'Accessibility check', score: 'Score', severities: { error: 'Error', warning: 'Warning', notice: 'Notice' },
    criterion: 'WCAG {number} (Level {level})', bestPractice: 'Best practice', learnMore: 'Learn more', none: 'Nothing found.',
  };
  const report = {
    title: 'Shop', url: 'https://shop.example/', date: '4 December 2026', isoDate: '2026-12-04T10:00:00.000Z', engine: 'axe-core 4.14.1', score: 72,
    counts: '1 error · 1 warning', severityCounts: { error: 1, warning: 1, notice: 0 },
    groups: [
      {
        rule: { id: 'image-alt', title: 'Image without alternative text', help: 'Give it alt text.', criteria: rules.criteriaOf(['wcag2a', 'wcag111']) }, severity: 'error',
        findings: [finding('image-alt', 'error', { selector: 'img.hero', html: '<img\n  class="hero"\n  src="a`b.png">', details: ['Fix any of the following:', 'Element has no alt attribute'] })],
      },
      {
        rule: { id: 'heading-order', title: 'Heading level skipped', help: '', criteria: [], learnMore: 'https://dequeuniversity.com/rules/axe/4.14/heading-order' }, severity: 'warning',
        findings: [finding('heading-order', 'warning', { selector: 'h3', html: '<h3>Late</h3>', contrast: null })],
      },
    ],
  };
  it('writes Markdown with the score, the rules, their criteria and each element', () => {
    expect(rules.markdownReport(report, labels)).toBe([
      '# Accessibility check', '', '**Shop**  ', '<https://shop.example/>', '', '4 December 2026 · axe-core 4.14.1', '', '**Score: 72/100** · 1 error · 1 warning', '',
      '## Error: Image without alternative text (1)', '', '[WCAG 1.1.1 (Level A)](https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html)', '', 'Give it alt text.', '',
      '- `img.hero` `` <img class="hero" src="a`b.png"> ``', '  - Fix any of the following:', '  - Element has no alt attribute', '',
      '## Warning: Heading level skipped (1)', '', 'Best practice ([Learn more](https://dequeuniversity.com/rules/axe/4.14/heading-order))', '',
      '- `h3` `<h3>Late</h3>`', '',
    ].join('\n'));
  });
  it('says when nothing was found', () => {
    const text = rules.markdownReport({ ...report, url: 'https://a.example/', title: '', groups: [] }, labels);
    expect(text).toContain('**https://a.example/**');
    expect(text.trimEnd().endsWith('Nothing found.')).toBe(true);
  });
  it('writes JSON with every finding', () => {
    const json = JSON.parse(rules.jsonReport(report));
    expect(json).toMatchObject({ url: 'https://shop.example/', title: 'Shop', date: '2026-12-04T10:00:00.000Z', engine: 'axe-core 4.14.1', score: 72, counts: { error: 1, warning: 1, notice: 0 } });
    expect(json.rules[0]).toEqual({
      id: 'image-alt', severity: 'error', title: 'Image without alternative text', help: 'Give it alt text.',
      criteria: [{ number: '1.1.1', level: 'A', url: 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html' }],
      findings: [{ severity: 'error', selector: 'img.hero', html: '<img class="hero" src="a`b.png">', details: ['Fix any of the following:', 'Element has no alt attribute'] }],
    });
    expect(json.rules[1].learnMore).toBe('https://dequeuniversity.com/rules/axe/4.14/heading-order');
    expect(json.rules[1].findings[0]).toEqual({ severity: 'warning', selector: 'h3', html: '<h3>Late</h3>' });
  });
  it('shortens long HTML', () => {
    const long = rules.snippet(`<div>${'x'.repeat(400)}</div>`);
    expect(long).toHaveLength(300);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('cssSelector', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  const only = (selector, element) => { expect(document.querySelectorAll(selector)).toHaveLength(1); expect(document.querySelector(selector)).toBe(element); };
  it('uses a unique id', () => {
    document.body.innerHTML = '<main><button id="buy">Buy</button></main>';
    expect(rules.cssSelector(document.getElementById('buy'))).toBe('#buy');
  });
  it('escapes an id that isn’t a plain name', () => {
    document.body.innerHTML = '<p id="1 a:b">x</p>';
    const element = document.body.firstElementChild;
    const selector = rules.cssSelector(element);
    only(selector, element);
  });
  it('numbers what has twins, as short as will do', () => {
    document.body.innerHTML = '<nav id="menu"><ul><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul></nav><ul><li><a href="/c">C</a></li><li><a href="/d">D</a></li></ul>';
    const link = document.querySelectorAll('a')[1];
    const selector = rules.cssSelector(link);
    expect(selector).toBe('#menu > ul > li:nth-of-type(2) > a');
    only(selector, link);
    expect(rules.cssSelector(document.querySelectorAll('a')[3])).toBe('body > ul > li:nth-of-type(2) > a');
  });
  it('uses meaningful classes and leaves out generated and state ones', () => {
    document.body.innerHTML = '<div class="card css-1x2y is-open"><img class="photo"></div><div class="card"><span></span></div>';
    const selector = rules.cssSelector(document.querySelector('img'));
    expect(selector).toBe('img.photo');
    document.body.insertAdjacentHTML('beforeend', '<span></span>');
    expect(rules.cssSelector(document.querySelector('span'))).toBe('div.card:nth-of-type(2) > span');
  });
  it('stops at body when nothing is unique on the way', () => {
    document.body.innerHTML = '<p></p><p><b></b></p><p><b></b></p>';
    const bold = document.querySelectorAll('b')[1];
    const selector = rules.cssSelector(bold);
    only(selector, bold);
  });
  it('is empty for what isn’t an element', () => {
    expect(rules.cssSelector(null)).toBe('');
    expect(rules.cssSelector(document.createTextNode('x'))).toBe('');
  });
});

describe('the tab order', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  const names = (elements) => elements.map((element) => element.dataset.name);
  it('finds what the keyboard reaches', () => {
    document.body.innerHTML = `
      <a data-name="link" href="/">Link</a><a data-name="no-href">No</a>
      <button data-name="button">B</button><button data-name="disabled" disabled>D</button>
      <input data-name="hidden-input" type="hidden"><input data-name="input">
      <div data-name="focusable" tabindex="0"></div><div data-name="minus" tabindex="-1"></div>
      <div inert><button data-name="inert">I</button></div>
      <details><summary data-name="summary">S</summary><button data-name="closed">C</button></details>
      <details open><summary data-name="open-summary">S</summary><button data-name="open">O</button></details>
      <button data-name="unseen">U</button>`;
    const shown = (element) => element.dataset.name !== 'unseen';
    expect(names(rules.tabbableElements(document.body, shown))).toEqual(['link', 'button', 'input', 'focusable', 'summary', 'open-summary', 'open']);
  });
  it('goes into open shadow roots in place', () => {
    document.body.innerHTML = '<button data-name="first">1</button><div id="host"></div><button data-name="last">3</button>';
    const shadow = document.getElementById('host').attachShadow({ mode: 'open' });
    shadow.innerHTML = '<button data-name="inside">2</button>';
    expect(names(rules.tabbableElements(document.body))).toEqual(['first', 'inside', 'last']);
  });
  it('puts positive tabindex first, lowest first, then the rest as they come', () => {
    document.body.innerHTML = '<button data-name="a"></button><button data-name="b" tabindex="2"></button><button data-name="c"></button><button data-name="d" tabindex="1"></button><button data-name="e" tabindex="2"></button>';
    expect(names(rules.tabOrder([...document.querySelectorAll('button')]))).toEqual(['d', 'b', 'e', 'a', 'c']);
  });
});

describe('orderJumps', () => {
  const box = (left, top, width = 50, height = 20) => ({ left, top, right: left + width, bottom: top + height });
  it('is quiet for reading order: along a line, then down', () => {
    expect(rules.orderJumps([box(0, 0), box(60, 0), box(0, 40), box(60, 40)])).toEqual([false, false, false, false]);
  });
  it('flags a step back along the same line', () => {
    expect(rules.orderJumps([box(120, 0), box(60, 0), box(0, 0)])).toEqual([false, true, true]);
  });
  it('flags a step up that isn’t the top of a next column', () => {
    expect(rules.orderJumps([box(0, 100), box(0, 0)])).toEqual([false, true]);
    expect(rules.orderJumps([box(0, 0), box(0, 40), box(200, 0)])).toEqual([false, false, false]);
  });
  it('reads right to left on such a page', () => {
    expect(rules.orderJumps([box(120, 0), box(60, 0), box(0, 0)], true)).toEqual([false, false, false]);
    expect(rules.orderJumps([box(0, 0), box(60, 0)], true)).toEqual([false, true]);
    expect(rules.orderJumps([box(200, 0), box(200, 40), box(0, 0)], true)).toEqual([false, false, false]);
  });
  it('lets boxes touch a little', () => {
    expect(rules.orderJumps([box(0, 0), box(48, 0)])).toEqual([false, false]);
  });
  it('skips what has no box', () => {
    expect(rules.orderJumps([box(0, 100), null, box(0, 0)])).toEqual([false, false, false]);
  });
});

describe('focusShows', () => {
  const resting = { outlineStyle: 'none', outlineWidth: '0px', outlineColor: 'rgb(0, 0, 0)', outlineOffset: '0px', boxShadow: 'none', borderTopColor: 'rgb(0, 0, 0)', borderBottomColor: 'rgb(0, 0, 0)',
    borderTopWidth: '1px', borderBottomWidth: '1px', backgroundColor: 'rgb(255, 255, 255)', backgroundImage: 'none', color: 'rgb(0, 0, 0)', textDecorationLine: 'none', transform: 'none', opacity: '1', filter: 'none' };
  it('reads only what focus can change', () => {
    expect(Object.keys(rules.focusStyle({ ...resting, width: '10px' }))).toEqual(Object.keys(resting));
    expect(rules.focusStyle({}).outlineStyle).toBe('');
  });
  it('sees an outline', () => {
    expect(rules.focusShows(resting, { ...resting, outlineStyle: 'solid', outlineWidth: '2px' })).toBe(true);
  });
  it('doesn’t count an outline of no width, or one that was already there', () => {
    expect(rules.focusShows(resting, { ...resting, outlineStyle: 'solid', outlineWidth: '0px' })).toBe(false);
    const outlined = { ...resting, outlineStyle: 'solid', outlineWidth: '2px' };
    expect(rules.focusShows(outlined, outlined)).toBe(false);
  });
  it('sees any other change: a shadow, a colour, an underline', () => {
    for (const change of [{ boxShadow: '0 0 0 3px blue' }, { backgroundColor: 'rgb(0, 0, 255)' }, { textDecorationLine: 'underline' }, { borderBottomColor: 'red' }]) {
      expect(rules.focusShows(resting, { ...resting, ...change }), JSON.stringify(change)).toBe(true);
    }
  });
  it('sees nothing when nothing changed', () => {
    expect(rules.focusShows(resting, { ...resting })).toBe(false);
  });
});
