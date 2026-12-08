import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import '../../utils/wcag.js';
import '../../utils/accessibility.js';
const rules = globalThis.__tabazingAccessibilityRules;
const wcag = globalThis.__tabazingWcag;
const axe = createRequire(import.meta.url)('axe-core');

const finding = (rule, severity, more = {}) => ({ rule, severity, selector: '', html: '', details: [], ...more });

describe('ruleBatches', () => {
  it('leaves out only the deprecated rules: the experimental, review-only and AAA ones run too', () => {
    const batches = rules.ruleBatches([
      { ruleId: 'image-alt', tags: ['wcag2a', 'wcag111'] },
      { ruleId: 'new-one', tags: ['experimental'] },
      { ruleId: 'old-one', tags: ['deprecated'] },
      { ruleId: 'look', tags: ['review-item'] },
      { ruleId: 'enhanced', tags: ['wcag2aaa', 'wcag146'] },
    ]);
    expect(batches).toEqual([['image-alt', 'new-one', 'look', 'enhanced']]);
  });
  it('runs the slow rules alone, after the rest in batches of the size', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ ruleId: `rule-${i}`, tags: [] }));
    const batches = rules.ruleBatches([{ ruleId: 'color-contrast', tags: [] }, ...many, { ruleId: 'target-size', tags: [] }], 2);
    expect(batches).toEqual([['rule-0', 'rule-1'], ['rule-2', 'rule-3'], ['rule-4'], ['color-contrast'], ['target-size']]);
  });
  it('runs every axe-core rule that isn’t deprecated, each once, the AAA ones too', () => {
    const all = rules.ruleBatches(axe.getRules()).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(all).toEqual(expect.arrayContaining(['image-alt', 'button-name', 'label', 'color-contrast', 'color-contrast-enhanced', 'heading-order', 'html-has-lang', 'meta-viewport', 'tabindex', 'region']));
    expect(all).toHaveLength(axe.getRules().filter((rule) => !rule.tags.includes('deprecated')).length);
  });
  it('knows every success criterion axe-core’s rules name', () => {
    const numbers = axe.getRules().flatMap((rule) => rule.tags).filter((tag) => /^wcag\d{3,4}$/.test(tag));
    expect(numbers.length).toBeGreaterThan(20);
    for (const tag of numbers) expect(wcag.criteriaOfTags([tag]), tag).toHaveLength(1);
  });
});

describe('isBestPractice', () => {
  it('is a rule tagged so, or one that names no success criterion', () => {
    expect(rules.isBestPractice(['best-practice', 'cat.semantics'])).toBe(true);
    expect(rules.isBestPractice(['cat.name-role-value'])).toBe(true);
    expect(rules.isBestPractice(['wcag2a', 'wcag412'])).toBe(false);
  });
});

describe('severityOf', () => {
  it('makes critical and serious errors, moderate warnings, minor notices', () => {
    const tags = ['wcag2a', 'wcag111'];
    expect(rules.severityOf('image-alt', 'critical', tags)).toBe('error');
    expect(rules.severityOf('label', 'serious', tags)).toBe('error');
    expect(rules.severityOf('tab-order', 'moderate', tags)).toBe('warning');
    expect(rules.severityOf('something', 'minor', tags)).toBe('notice');
  });
  it('never makes a best practice an error', () => {
    expect(rules.severityOf('heading-order', 'serious', ['best-practice'])).toBe('warning');
    expect(rules.severityOf('empty-heading', 'critical', ['cat.name-role-value'])).toBe('warning');
  });
  it('makes the page’s layout rules only notices', () => {
    for (const rule of ['region', 'bypass', 'skip-link', 'page-has-heading-one', 'landmark-one-main', 'landmark-unique']) expect(rules.severityOf(rule, 'serious', ['wcag2a', 'wcag241']), rule).toBe('notice');
  });
  it('makes what is to be checked by hand a review, whatever its impact', () => {
    expect(rules.severityOf('color-contrast', 'serious', ['wcag2aa', 'wcag143'], { outcome: 'review' })).toBe('review');
  });
  it('makes experimental rules and criteria beyond the target (advisory) notices', () => {
    expect(rules.severityOf('new-one', 'critical', ['experimental', 'wcag2a', 'wcag111'])).toBe('notice');
    expect(rules.severityOf('color-contrast-enhanced', 'serious', ['wcag2aaa', 'wcag146'], { inTarget: false })).toBe('notice');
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
    finding('image-alt', 'error', { selector: 'img.hero', html: '<img class="hero">', elementKey: 1 }),
    finding('region', 'notice', { selector: 'p', html: '<p>Hi</p>', elementKey: 2 }),
    finding('image-alt', 'error', { selector: 'img.logo', html: '<img class="logo">', elementKey: 3 }),
    finding('heading-order', 'warning', { selector: 'h3', html: '<h3>Late</h3>', elementKey: 1 }),
    finding('focus-visible', 'review', { selector: 'a', html: '<a>Go</a>', pageWide: true }),
  ];
  const info = (title, numbers, more = {}) => { const about = wcag.standardsOf({ criteria: numbers }); return { title, criteria: about.criteria, standards: about.standards, primary: numbers[0] || '', ...more }; };
  const titles = {
    'image-alt': info('Image without alternative text', ['1.1.1']), 'heading-order': info('Heading level skipped', []), region: info('Content outside landmarks', []),
    'focus-visible': info('No visible focus', ['2.4.7']),
  };
  it('counts each severity', () => {
    expect(rules.countBySeverity(findings)).toEqual({ error: 2, warning: 1, notice: 1, review: 1 });
    expect(rules.countBySeverity([])).toEqual({ error: 0, warning: 0, notice: 0, review: 0 });
  });
  it('filters by severity, rule and words', () => {
    expect(rules.filterFindings(findings, { severities: new Set(['error', 'notice']) })).toHaveLength(3);
    expect(rules.filterFindings(findings, { severities: new Set() })).toHaveLength(5);
    expect(rules.filterFindings(findings, { rule: 'heading-order' }).map((item) => item.selector)).toEqual(['h3']);
    expect(rules.filterFindings(findings, { query: 'LOGO img' }).map((item) => item.selector)).toEqual(['img.logo']);
    expect(rules.filterFindings(findings, { query: 'skipped' }, titles).map((item) => item.rule)).toEqual(['heading-order']);
    expect(rules.filterFindings(findings, { severities: new Set(['warning']), query: 'img' })).toEqual([]);
  });
  it('filters by standard, level and principle', () => {
    expect(rules.filterFindings(findings, { standard: 'bestPractice' }, titles).map((item) => item.rule)).toEqual(['region', 'heading-order']);
    expect(rules.filterFindings(findings, { standard: 'wcag20' }, titles).map((item) => item.rule)).toEqual(['image-alt', 'image-alt', 'focus-visible']);
    expect(rules.filterFindings(findings, { standard: 'en301549' }, titles)).toHaveLength(3);
    expect(rules.filterFindings(findings, { levels: new Set(['AA']) }, titles).map((item) => item.rule)).toEqual(['focus-visible']);
    expect(rules.filterFindings(findings, { principle: 'perceivable' }, titles).map((item) => item.selector)).toEqual(['img.hero', 'img.logo']);
    expect(rules.filterFindings(findings, { principle: 'operable', levels: new Set(['A']) }, titles)).toEqual([]);
  });
  it('groups by rule, the worst first, then the most found, then by title', () => {
    const more = [...findings.slice(0, 4), finding('label', 'error'), finding('bypass', 'notice'), finding('bypass', 'notice')];
    const groups = rules.groupFindings(more, { ...titles, label: { title: 'Form field without a label' }, bypass: { title: 'No way to skip' } });
    expect(groups.map((group) => [group.rule, group.findings.length])).toEqual([['image-alt', 2], ['label', 1], ['heading-order', 1], ['bypass', 2], ['region', 1]]);
  });
  it('groups by success criterion, the worst first, then in the criteria’s order, best practices apart', () => {
    const groups = rules.groupFindings(findings, titles, 'criterion');
    expect(groups.map((group) => [group.criterion, group.findings.length])).toEqual([['1.1.1', 2], ['', 2], ['2.4.7', 1]]);
    expect(groups[1].severity).toBe('warning');
  });
  it('groups by element, what is about the whole page apart', () => {
    const groups = rules.groupFindings(findings, titles, 'element');
    expect(groups.map((group) => [group.key, group.findings.map((item) => item.rule)])).toEqual([
      ['element:1', ['image-alt', 'heading-order']], ['element:3', ['image-alt']], ['element:2', ['region']], ['page', ['focus-visible']],
    ]);
  });
  it('gives a group the worst severity of its findings', () => {
    const [group] = rules.groupFindings([finding('tab-order', 'notice'), finding('tab-order', 'warning'), finding('tab-order', 'review')]);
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
    heading: 'Accessibility check', score: 'Score', target: 'Target', severities: { error: 'Error', warning: 'Warning', notice: 'Notice', review: 'To review' },
    principles: 'Principles', criteria: 'Success criteria', notChecked: 'Not checked automatically', notes: 'Notes', howToMeet: 'How to Meet', outsideTarget: 'beyond the target',
    bestPractice: 'Best practice', experimental: 'Experimental', alsoIn: 'Also in', references: 'References', reviewHint: 'Check this by hand.',
    failed: 'Failed', review: 'To review', passed: 'Passed', none: 'Nothing found.',
  };
  const contrast = wcag.criterion('1.1.1');
  const ruleOf = (id, numbers, more = {}) => {
    const about = wcag.standardsOf({ id, criteria: numbers });
    return {
      id, criteria: about.criteria.map((item) => ({ ...item, line: wcag.criterionLine(item), inTarget: wcag.inTarget(item, '2.2-AA') })), standards: about.standards,
      others: [{ text: 'Section 508', url: wcag.STANDARD_URLS.section508 }], links: [{ text: 'axe rule', url: wcag.AXE_RULE_URL(id) }], ...more,
    };
  };
  const report = {
    title: 'Shop', url: 'https://shop.example/', date: '4 December 2026', isoDate: '2026-12-04T10:00:00.000Z', engine: 'axe-core 4.14.1', score: 72, target: 'WCAG 2.2 AA', targetId: '2.2-AA',
    counts: '1 error · 1 warning', severityCounts: { error: 1, warning: 1, notice: 0, review: 0 },
    principles: [{ name: 'Perceivable', fail: 1, review: 0, pass: 2 }],
    criteria: [{ ...contrast, line: wcag.criterionLine(contrast), status: 'Failed', outcome: 'fail', fail: 1, review: 0, pass: 0 }],
    notChecked: [{ ...wcag.criterion('1.2.2'), line: wcag.criterionLine(wcag.criterion('1.2.2')) }],
    notes: ['Frames from other sites weren’t checked.'],
    groups: [
      {
        rule: ruleOf('image-alt', ['1.1.1'], { title: 'Image without alternative text', help: 'Give it alt text.' }), severity: 'error',
        findings: [finding('image-alt', 'error', { selector: 'img.hero', html: '<img\n  class="hero"\n  src="a`b.png">', details: ['Fix any of the following:', 'Element has no alt attribute'] })],
      },
      {
        rule: { id: '=heading-order', title: 'Heading, level skipped', help: '', criteria: [], standards: ['bestPractice'], bestPractice: true, review: true, others: [], links: [] }, severity: 'warning',
        findings: [finding('heading-order', 'warning', { selector: 'h3', html: '<h3>Late</h3>', contrast: null })],
      },
    ],
  };
  it('writes Markdown with the target, the score, the summaries, the rules, their guidelines and each element', () => {
    const text = rules.markdownReport(report, labels);
    expect(text.split('\n').slice(0, 9)).toEqual(['# Accessibility check', '', '**Shop**  ', '<https://shop.example/>', '', '4 December 2026 · axe-core 4.14.1', '', '**Target: WCAG 2.2 AA** · **Score: 72/100** · 1 error · 1 warning', '']);
    expect(text).toContain('## Principles\n\n| | Failed | To review | Passed |\n|---|---:|---:|---:|\n| Perceivable | 1 | 0 | 2 |');
    expect(text).toContain('- Failed: [SC 1.1.1 Non-text Content · A · WCAG 2.0, 2.1, 2.2](https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html)');
    expect(text).toContain('## Not checked automatically\n\n- [SC 1.2.2 Captions (Prerecorded) · A · WCAG 2.0, 2.1, 2.2](https://www.w3.org/WAI/WCAG22/Understanding/captions-prerecorded.html)');
    expect(text).toContain('## Notes\n\n- Frames from other sites weren’t checked.');
    expect(text).toContain([
      '## Error: Image without alternative text (1)', '',
      '- [SC 1.1.1 Non-text Content · A · WCAG 2.0, 2.1, 2.2](https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html) · [How to Meet](https://www.w3.org/WAI/WCAG22/quickref/#non-text-content)',
      '- Also in: [Section 508](https://www.access-board.gov/ict/#E205.4)', '- References: [axe rule](https://dequeuniversity.com/rules/axe/4.14/image-alt)', '',
      'Give it alt text.', '', '- `img.hero` `` <img class="hero" src="a`b.png"> ``', '  - Fix any of the following:', '  - Element has no alt attribute',
    ].join('\n'));
    expect(text).toContain('## Warning: Heading, level skipped (1)\n\n- Best practice\n\n_Check this by hand._\n\n- `h3` `<h3>Late</h3>`');
    expect(text.endsWith('`<h3>Late</h3>`\n')).toBe(true);
  });
  it('marks a criterion beyond the target', () => {
    const enhanced = ruleOf('color-contrast-enhanced', ['1.4.6'], { title: 'Contrast (enhanced)' });
    const text = rules.markdownReport({ ...report, groups: [{ rule: enhanced, severity: 'notice', findings: [finding('color-contrast-enhanced', 'notice')] }] }, labels);
    expect(text).toContain('(https://www.w3.org/WAI/WCAG22/quickref/#contrast-enhanced) · beyond the target');
  });
  it('says when nothing was found', () => {
    const text = rules.markdownReport({ ...report, url: 'https://a.example/', title: '', groups: [] }, labels);
    expect(text).toContain('**https://a.example/**');
    expect(text.trimEnd().endsWith('Nothing found.')).toBe(true);
  });
  it('writes JSON with every finding and its guidelines', () => {
    const json = JSON.parse(rules.jsonReport(report));
    expect(json).toMatchObject({ url: 'https://shop.example/', title: 'Shop', date: '2026-12-04T10:00:00.000Z', engine: 'axe-core 4.14.1', target: '2.2-AA', score: 72, counts: { error: 1, warning: 1, notice: 0, review: 0 } });
    expect(json.criteria).toEqual([{ number: '1.1.1', name: 'Non-text Content', level: 'A', versions: ['2.0', '2.1', '2.2'], outcome: 'fail', fail: 1, review: 0, pass: 0, understanding: contrast.understanding }]);
    expect(json.notChecked[0]).toEqual({ number: '1.2.2', name: 'Captions (Prerecorded)', level: 'A', understanding: 'https://www.w3.org/WAI/WCAG22/Understanding/captions-prerecorded.html' });
    expect(json.rules[0]).toEqual({
      id: 'image-alt', severity: 'error', title: 'Image without alternative text', help: 'Give it alt text.',
      criteria: [{ number: '1.1.1', name: 'Non-text Content', level: 'A', versions: ['2.0', '2.1', '2.2'], inTarget: true, understanding: contrast.understanding, howToMeet: contrast.howToMeet }],
      standards: ['wcag20', 'wcag21', 'wcag22', 'section508', 'en301549'], others: [{ text: 'Section 508', url: 'https://www.access-board.gov/ict/#E205.4' }],
      links: [{ text: 'axe rule', url: 'https://dequeuniversity.com/rules/axe/4.14/image-alt' }],
      findings: [{ severity: 'error', selector: 'img.hero', html: '<img class="hero" src="a`b.png">', details: ['Fix any of the following:', 'Element has no alt attribute'] }],
    });
    expect(json.rules[1]).toMatchObject({ bestPractice: true, review: true, standards: ['bestPractice'] });
    expect(json.rules[1].findings[0]).toEqual({ severity: 'warning', selector: 'h3', html: '<h3>Late</h3>' });
  });
  it('writes CSV, one row per finding, quoting what needs it and defusing formulas', () => {
    const text = rules.csvReport(report);
    expect(text.startsWith('\uFEFF')).toBe(true);
    const lines = text.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toBe(rules.CSV_COLUMNS.join(','));
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('error,image-alt,Image without alternative text,1.1.1 Non-text Content,A,2.0; 2.1; 2.2,wcag20; wcag21; wcag22; section508; en301549,img.hero,"<img class=""hero"" src=""a`b.png"">",Fix any of the following: | Element has no alt attribute,https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html,https://dequeuniversity.com/rules/axe/4.14/image-alt');
    expect(lines[2].startsWith('warning,\'=heading-order,"Heading, level skipped",')).toBe(true);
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
