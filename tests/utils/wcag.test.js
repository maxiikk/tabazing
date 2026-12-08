import { describe, it, expect } from 'vitest';
import '../../utils/wcag.js';
const wcag = globalThis.__tabazingWcag;

describe('the success criteria', () => {
  it('has every WCAG 2.2 criterion once, in order, 87 of them (4.1.1 Parsing as well)', () => {
    const numbers = wcag.CRITERIA.map((item) => item.number);
    expect(numbers).toHaveLength(87);
    expect(new Set(numbers).size).toBe(87);
    expect([...numbers].sort(wcag.compareNumbers)).toEqual(numbers);
  });
  it('counts what each version has at each level, as the W3C does', () => {
    const count = (version, level) => wcag.CRITERIA.filter((item) => item.versions.includes(version) && item.level === level).length;
    expect([count('2.0', 'A'), count('2.0', 'AA'), count('2.0', 'AAA')]).toEqual([25, 13, 23]);
    expect(wcag.CRITERIA.filter((item) => item.since === '2.1')).toHaveLength(17);
    expect(wcag.CRITERIA.filter((item) => item.since === '2.2')).toHaveLength(9);
    expect(wcag.CRITERIA.filter((item) => item.versions.includes('2.2'))).toHaveLength(86);
  });
  it('gives each its name, level, principle, versions and pages', () => {
    expect(wcag.criterion('2.4.11')).toMatchObject({
      name: 'Focus Not Obscured (Minimum)', level: 'AA', principle: 'operable', since: '2.2', versions: ['2.2'],
      understanding: 'https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html', howToMeet: 'https://www.w3.org/WAI/WCAG22/quickref/#focus-not-obscured-minimum',
    });
    expect(wcag.criterion('1.4.3')).toMatchObject({ name: 'Contrast (Minimum)', level: 'AA', principle: 'perceivable', versions: ['2.0', '2.1', '2.2'] });
    expect(wcag.criterion('1.3.5')).toMatchObject({ level: 'AA', versions: ['2.1', '2.2'] });
    expect(wcag.criterion('9.9.9')).toBe(null);
  });
  it('marks 4.1.1 Parsing obsolete: in 2.0 and 2.1, not in 2.2', () => {
    expect(wcag.criterion('4.1.1')).toMatchObject({ obsolete: true, versions: ['2.0', '2.1'] });
  });
  it('writes a criterion’s line', () => {
    expect(wcag.criterionLine(wcag.criterion('2.4.11'))).toBe('SC 2.4.11 Focus Not Obscured (Minimum) · AA · WCAG 2.2');
    expect(wcag.criterionLine(wcag.criterion('2.4.7'))).toBe('SC 2.4.7 Focus Visible · AA · WCAG 2.0, 2.1, 2.2');
  });
});

describe('the target', () => {
  it('is a version and a level, WCAG 2.2 AA unless set', () => {
    expect(wcag.TARGETS).toEqual(['2.0-A', '2.0-AA', '2.0-AAA', '2.1-A', '2.1-AA', '2.1-AAA', '2.2-A', '2.2-AA', '2.2-AAA']);
    expect(wcag.parseTarget('2.1-AAA')).toEqual({ version: '2.1', level: 'AAA', id: '2.1-AAA' });
    expect(wcag.parseTarget('nonsense')).toEqual({ version: '2.2', level: 'AA', id: '2.2-AA' });
  });
  it('holds the criteria of its version at its level and below', () => {
    const { criterion, inTarget } = wcag;
    expect(inTarget(criterion('1.4.3'), '2.2-AA')).toBe(true);
    expect(inTarget(criterion('1.4.6'), '2.2-AA')).toBe(false);
    expect(inTarget(criterion('1.4.6'), '2.0-AAA')).toBe(true);
    expect(inTarget(criterion('2.5.8'), '2.1-AA')).toBe(false);
    expect(inTarget(criterion('4.1.1'), '2.2-A')).toBe(false);
    expect(inTarget(criterion('4.1.1'), '2.1-A')).toBe(true);
    expect(inTarget(null, '2.2-AA')).toBe(false);
  });
});

describe('standardsOf', () => {
  it('reads axe-core’s tags: the criteria and the other standards they map to', () => {
    const about = wcag.standardsOf({ id: 'color-contrast', tags: ['cat.color', 'wcag2aa', 'wcag143', 'TTv5', 'TT13.c', 'EN-301-549', 'EN-9.1.4.3', 'ACT', 'RGAA-3.2.1'], actIds: ['afw4f7', '09o5cg'] });
    expect(about.criteria.map((item) => item.number)).toEqual(['1.4.3']);
    expect(about).toMatchObject({ section508: true, en301549: ['9.1.4.3'], trustedTester: ['13.c'], rgaa: ['3.2.1'], aria: false, bestPractice: false, experimental: false });
    expect(about.act).toEqual([{ id: 'afw4f7', url: 'https://www.w3.org/WAI/standards-guidelines/act/rules/afw4f7/' }, { id: '09o5cg', url: 'https://www.w3.org/WAI/standards-guidelines/act/rules/09o5cg/' }]);
    expect(about.standards).toEqual(['wcag20', 'wcag21', 'wcag22', 'section508', 'en301549', 'trustedTester', 'rgaa', 'act']);
  });
  it('maps a check’s own criteria: EN 301 549’s clauses for 2.1 A/AA, Section 508 for 2.0 A/AA, a 2.2 one as EN’s draft', () => {
    const focus = wcag.standardsOf({ criteria: ['2.4.7', '2.4.11', '2.4.13'] });
    expect(focus.criteria.map((item) => item.number)).toEqual(['2.4.7', '2.4.11', '2.4.13']);
    expect(focus).toMatchObject({ section508: true, en301549: ['9.2.4.7'], draftEn: false });
    const obscured = wcag.standardsOf({ criteria: ['2.4.11'] });
    expect(obscured).toMatchObject({ section508: false, en301549: [], draftEn: true });
    expect(obscured.standards).toEqual(['wcag22', 'en301549']);
    const reflow = wcag.standardsOf({ criteria: ['1.4.10'] });
    expect(reflow).toMatchObject({ section508: false, en301549: ['9.1.4.10'] });
  });
  it('sorts the criteria and clauses by number, not as text', () => {
    const about = wcag.standardsOf({ tags: ['wcag1410', 'wcag143', 'wcag2a'] });
    expect(about.criteria.map((item) => item.number)).toEqual(['1.4.3', '1.4.10']);
    expect(about.en301549).toEqual(['9.1.4.3', '9.1.4.10']);
  });
  it('makes a rule with no criterion a best practice, and knows ARIA, experimental rules and the APG pattern', () => {
    const about = wcag.standardsOf({ id: 'aria-dialog-name', tags: ['cat.aria', 'best-practice'] });
    expect(about).toMatchObject({ bestPractice: true, aria: true, apg: { key: 'dialog', url: 'https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/', name: 'Dialog (Modal)' } });
    expect(about.standards).toEqual(['aria', 'bestPractice']);
    expect(wcag.standardsOf({ tags: ['experimental', 'wcag2a', 'wcag111'] }).standards).toContain('experimental');
    expect(wcag.standardsOf({ criteria: ['2.2.2'], apg: 'carousel' }).apg.url).toBe('https://www.w3.org/WAI/ARIA/apg/patterns/carousel/');
    expect(wcag.standardsOf({}).apg).toBe(null);
  });
  it('names every standard it can give', () => {
    for (const name of wcag.STANDARDS.filter((item) => item !== 'bestPractice' && item !== 'experimental')) expect(wcag.STANDARD_NAMES[name], name).toBeTruthy();
  });
});

describe('the pages to read', () => {
  it('finds a technique in its folder', () => {
    expect(wcag.techniqueUrl('G149')).toBe('https://www.w3.org/WAI/WCAG22/Techniques/general/G149');
    expect(wcag.techniqueUrl('ARIA11')).toBe('https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA11');
    expect(wcag.techniqueUrl('SCR29')).toBe('https://www.w3.org/WAI/WCAG22/Techniques/client-side-script/SCR29');
    expect(wcag.techniqueUrl('C40')).toBe('https://www.w3.org/WAI/WCAG22/Techniques/css/C40');
    expect(wcag.techniqueUrl('F78')).toBe('https://www.w3.org/WAI/WCAG22/Techniques/failures/F78');
    expect(wcag.techniqueUrl('H4')).toBe('https://www.w3.org/WAI/WCAG22/Techniques/html/H4');
    expect(wcag.techniqueUrl('X1')).toBe('');
  });
  it('links an axe-core rule to Deque University for its major and minor version', () => {
    expect(wcag.AXE_RULE_URL('image-alt', '4.14.1')).toBe('https://dequeuniversity.com/rules/axe/4.14/image-alt');
  });
});

describe('the summaries', () => {
  const { criterion } = wcag;
  const results = [
    { criteria: [criterion('1.1.1')], outcome: 'pass' },
    { criteria: [criterion('1.1.1')], outcome: 'fail' },
    { criteria: [criterion('2.4.7'), criterion('1.4.11')], outcome: 'review' },
    { criteria: [criterion('4.1.2')], outcome: 'pass' },
  ];
  it('counts each criterion’s rules by outcome, in the criteria’s order', () => {
    const entries = wcag.criteriaSummary(results);
    expect(entries.map((entry) => [entry.criterion.number, entry.fail, entry.review, entry.pass])).toEqual([['1.1.1', 1, 0, 1], ['1.4.11', 0, 1, 0], ['2.4.7', 0, 1, 0], ['4.1.2', 0, 0, 1]]);
    expect(entries.map(wcag.statusOf)).toEqual(['fail', 'review', 'review', 'pass']);
  });
  it('counts the criteria of each principle by what they come to', () => {
    expect(wcag.principlesSummary(wcag.criteriaSummary(results))).toEqual({
      perceivable: { fail: 1, review: 1, pass: 0 }, operable: { fail: 0, review: 1, pass: 0 }, understandable: { fail: 0, review: 0, pass: 0 }, robust: { fail: 0, review: 0, pass: 1 },
    });
  });
});
