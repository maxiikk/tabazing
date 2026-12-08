// The guidelines the Accessibility check names, as data: every WCAG 2 success criterion (its number, its official English
// name, its level, the version that brought it in, 4.1.1 Parsing obsolete in 2.2) and how a finding maps onto the other
// standards: Section 508 (which takes in WCAG 2.0 A and AA), EN 301 549 (clause 9: WCAG 2.1 A and AA), the US Trusted
// Tester and France's RGAA (from axe-core's tags), W3C's ACT rules, WAI-ARIA and its Authoring Practices (APG) patterns,
// best practices and experimental rules. Then the pages to read about each: W3C's Understanding and How to Meet pages, the
// techniques, ACT rules, APG patterns. The criteria's names stay in English (they are the standard's own titles).
// WCAG 3 is a working draft without success criteria to conform to: nothing here claims to check it.
// A classic script: the page tool reads it from globalThis.__tabazingWcag, tests import it for that.
(() => {
  const VERSIONS = Object.freeze(['2.0', '2.1', '2.2']);
  const LEVELS = Object.freeze(['A', 'AA', 'AAA']);
  const PRINCIPLES = Object.freeze(['perceivable', 'operable', 'understandable', 'robust']);
  // number, Understanding page, name, level, version it came in ('!' after the version: obsolete in WCAG 2.2)
  const TABLE = [
    ['1.1.1', 'non-text-content', 'Non-text Content', 'A', '2.0'],
    ['1.2.1', 'audio-only-and-video-only-prerecorded', 'Audio-only and Video-only (Prerecorded)', 'A', '2.0'],
    ['1.2.2', 'captions-prerecorded', 'Captions (Prerecorded)', 'A', '2.0'],
    ['1.2.3', 'audio-description-or-media-alternative-prerecorded', 'Audio Description or Media Alternative (Prerecorded)', 'A', '2.0'],
    ['1.2.4', 'captions-live', 'Captions (Live)', 'AA', '2.0'],
    ['1.2.5', 'audio-description-prerecorded', 'Audio Description (Prerecorded)', 'AA', '2.0'],
    ['1.2.6', 'sign-language-prerecorded', 'Sign Language (Prerecorded)', 'AAA', '2.0'],
    ['1.2.7', 'extended-audio-description-prerecorded', 'Extended Audio Description (Prerecorded)', 'AAA', '2.0'],
    ['1.2.8', 'media-alternative-prerecorded', 'Media Alternative (Prerecorded)', 'AAA', '2.0'],
    ['1.2.9', 'audio-only-live', 'Audio-only (Live)', 'AAA', '2.0'],
    ['1.3.1', 'info-and-relationships', 'Info and Relationships', 'A', '2.0'],
    ['1.3.2', 'meaningful-sequence', 'Meaningful Sequence', 'A', '2.0'],
    ['1.3.3', 'sensory-characteristics', 'Sensory Characteristics', 'A', '2.0'],
    ['1.3.4', 'orientation', 'Orientation', 'AA', '2.1'],
    ['1.3.5', 'identify-input-purpose', 'Identify Input Purpose', 'AA', '2.1'],
    ['1.3.6', 'identify-purpose', 'Identify Purpose', 'AAA', '2.1'],
    ['1.4.1', 'use-of-color', 'Use of Color', 'A', '2.0'],
    ['1.4.2', 'audio-control', 'Audio Control', 'A', '2.0'],
    ['1.4.3', 'contrast-minimum', 'Contrast (Minimum)', 'AA', '2.0'],
    ['1.4.4', 'resize-text', 'Resize Text', 'AA', '2.0'],
    ['1.4.5', 'images-of-text', 'Images of Text', 'AA', '2.0'],
    ['1.4.6', 'contrast-enhanced', 'Contrast (Enhanced)', 'AAA', '2.0'],
    ['1.4.7', 'low-or-no-background-audio', 'Low or No Background Audio', 'AAA', '2.0'],
    ['1.4.8', 'visual-presentation', 'Visual Presentation', 'AAA', '2.0'],
    ['1.4.9', 'images-of-text-no-exception', 'Images of Text (No Exception)', 'AAA', '2.0'],
    ['1.4.10', 'reflow', 'Reflow', 'AA', '2.1'],
    ['1.4.11', 'non-text-contrast', 'Non-text Contrast', 'AA', '2.1'],
    ['1.4.12', 'text-spacing', 'Text Spacing', 'AA', '2.1'],
    ['1.4.13', 'content-on-hover-or-focus', 'Content on Hover or Focus', 'AA', '2.1'],
    ['2.1.1', 'keyboard', 'Keyboard', 'A', '2.0'],
    ['2.1.2', 'no-keyboard-trap', 'No Keyboard Trap', 'A', '2.0'],
    ['2.1.3', 'keyboard-no-exception', 'Keyboard (No Exception)', 'AAA', '2.0'],
    ['2.1.4', 'character-key-shortcuts', 'Character Key Shortcuts', 'A', '2.1'],
    ['2.2.1', 'timing-adjustable', 'Timing Adjustable', 'A', '2.0'],
    ['2.2.2', 'pause-stop-hide', 'Pause, Stop, Hide', 'A', '2.0'],
    ['2.2.3', 'no-timing', 'No Timing', 'AAA', '2.0'],
    ['2.2.4', 'interruptions', 'Interruptions', 'AAA', '2.0'],
    ['2.2.5', 're-authenticating', 'Re-authenticating', 'AAA', '2.0'],
    ['2.2.6', 'timeouts', 'Timeouts', 'AAA', '2.1'],
    ['2.3.1', 'three-flashes-or-below-threshold', 'Three Flashes or Below Threshold', 'A', '2.0'],
    ['2.3.2', 'three-flashes', 'Three Flashes', 'AAA', '2.0'],
    ['2.3.3', 'animation-from-interactions', 'Animation from Interactions', 'AAA', '2.1'],
    ['2.4.1', 'bypass-blocks', 'Bypass Blocks', 'A', '2.0'],
    ['2.4.2', 'page-titled', 'Page Titled', 'A', '2.0'],
    ['2.4.3', 'focus-order', 'Focus Order', 'A', '2.0'],
    ['2.4.4', 'link-purpose-in-context', 'Link Purpose (In Context)', 'A', '2.0'],
    ['2.4.5', 'multiple-ways', 'Multiple Ways', 'AA', '2.0'],
    ['2.4.6', 'headings-and-labels', 'Headings and Labels', 'AA', '2.0'],
    ['2.4.7', 'focus-visible', 'Focus Visible', 'AA', '2.0'],
    ['2.4.8', 'location', 'Location', 'AAA', '2.0'],
    ['2.4.9', 'link-purpose-link-only', 'Link Purpose (Link Only)', 'AAA', '2.0'],
    ['2.4.10', 'section-headings', 'Section Headings', 'AAA', '2.0'],
    ['2.4.11', 'focus-not-obscured-minimum', 'Focus Not Obscured (Minimum)', 'AA', '2.2'],
    ['2.4.12', 'focus-not-obscured-enhanced', 'Focus Not Obscured (Enhanced)', 'AAA', '2.2'],
    ['2.4.13', 'focus-appearance', 'Focus Appearance', 'AAA', '2.2'],
    ['2.5.1', 'pointer-gestures', 'Pointer Gestures', 'A', '2.1'],
    ['2.5.2', 'pointer-cancellation', 'Pointer Cancellation', 'A', '2.1'],
    ['2.5.3', 'label-in-name', 'Label in Name', 'A', '2.1'],
    ['2.5.4', 'motion-actuation', 'Motion Actuation', 'A', '2.1'],
    ['2.5.5', 'target-size-enhanced', 'Target Size (Enhanced)', 'AAA', '2.1'],
    ['2.5.6', 'concurrent-input-mechanisms', 'Concurrent Input Mechanisms', 'AAA', '2.1'],
    ['2.5.7', 'dragging-movements', 'Dragging Movements', 'AA', '2.2'],
    ['2.5.8', 'target-size-minimum', 'Target Size (Minimum)', 'AA', '2.2'],
    ['3.1.1', 'language-of-page', 'Language of Page', 'A', '2.0'],
    ['3.1.2', 'language-of-parts', 'Language of Parts', 'AA', '2.0'],
    ['3.1.3', 'unusual-words', 'Unusual Words', 'AAA', '2.0'],
    ['3.1.4', 'abbreviations', 'Abbreviations', 'AAA', '2.0'],
    ['3.1.5', 'reading-level', 'Reading Level', 'AAA', '2.0'],
    ['3.1.6', 'pronunciation', 'Pronunciation', 'AAA', '2.0'],
    ['3.2.1', 'on-focus', 'On Focus', 'A', '2.0'],
    ['3.2.2', 'on-input', 'On Input', 'A', '2.0'],
    ['3.2.3', 'consistent-navigation', 'Consistent Navigation', 'AA', '2.0'],
    ['3.2.4', 'consistent-identification', 'Consistent Identification', 'AA', '2.0'],
    ['3.2.5', 'change-on-request', 'Change on Request', 'AAA', '2.0'],
    ['3.2.6', 'consistent-help', 'Consistent Help', 'A', '2.2'],
    ['3.3.1', 'error-identification', 'Error Identification', 'A', '2.0'],
    ['3.3.2', 'labels-or-instructions', 'Labels or Instructions', 'A', '2.0'],
    ['3.3.3', 'error-suggestion', 'Error Suggestion', 'AA', '2.0'],
    ['3.3.4', 'error-prevention-legal-financial-data', 'Error Prevention (Legal, Financial, Data)', 'AA', '2.0'],
    ['3.3.5', 'help', 'Help', 'AAA', '2.0'],
    ['3.3.6', 'error-prevention-all', 'Error Prevention (All)', 'AAA', '2.0'],
    ['3.3.7', 'redundant-entry', 'Redundant Entry', 'A', '2.2'],
    ['3.3.8', 'accessible-authentication-minimum', 'Accessible Authentication (Minimum)', 'AA', '2.2'],
    ['3.3.9', 'accessible-authentication-enhanced', 'Accessible Authentication (Enhanced)', 'AAA', '2.2'],
    ['4.1.1', 'parsing', 'Parsing', 'A', '2.0!'],
    ['4.1.2', 'name-role-value', 'Name, Role, Value', 'A', '2.0'],
    ['4.1.3', 'status-messages', 'Status Messages', 'AA', '2.1'],
  ];
  const W3C = 'https://www.w3.org/WAI/WCAG22';
  const CRITERIA = Object.freeze(TABLE.map(([number, slug, name, level, came]) => {
    const since = came.replace('!', ''), obsolete = came.endsWith('!');
    const versions = VERSIONS.filter((version) => version >= since && !(obsolete && version === '2.2'));
    return Object.freeze({
      number, slug, name, level, since, obsolete, versions: Object.freeze(versions), principle: PRINCIPLES[Number(number[0]) - 1],
      understanding: `${W3C}/Understanding/${slug}.html`, howToMeet: `${W3C}/quickref/#${slug}`,
    });
  }));
  const BY_NUMBER = new Map(CRITERIA.map((criterion) => [criterion.number, criterion]));
  const criterion = (number) => BY_NUMBER.get(number) || null;
  const levelRank = (level) => LEVELS.indexOf(level);
  const compareNumbers = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

  // ---------------------------------------------------------------- the conformance target
  const TARGETS = Object.freeze(VERSIONS.flatMap((version) => LEVELS.map((level) => `${version}-${level}`)));
  const DEFAULT_TARGET = '2.2-AA';
  /** A target ('2.2-AA') as { version, level }: the default for anything else. */
  function parseTarget(target) {
    const value = TARGETS.includes(target) ? target : DEFAULT_TARGET;
    const [version, level] = value.split('-');
    return { version, level, id: value };
  }
  /** Whether the criterion is one a page must meet to conform to the target (its version has it, at the target's level or below). */
  function inTarget(item, target) {
    const { version, level } = parseTarget(target);
    return !!item && item.versions.includes(version) && levelRank(item.level) <= levelRank(level);
  }

  // ---------------------------------------------------------------- the other standards
  const SECTION_508_URL = 'https://www.access-board.gov/ict/#E205.4';
  const EN_301_549_URL = 'https://www.etsi.org/deliver/etsi_en/301500_301599/301549/03.02.01_60/en_301549v030201p.pdf';
  const TRUSTED_TESTER_URL = 'https://www.dhs.gov/trusted-tester';
  const RGAA_URL = 'https://accessibilite.numerique.gouv.fr/methode/criteres-et-tests/';
  const ARIA_URL = 'https://www.w3.org/TR/wai-aria-1.2/';
  const actUrl = (id) => `https://www.w3.org/WAI/standards-guidelines/act/rules/${id}/`;
  const APG = 'https://www.w3.org/WAI/ARIA/apg/';
  // The APG pattern (or practice) a rule's widget follows: [path, its English title].
  const APG_PAGES = Object.freeze({
    dialog: ['patterns/dialog-modal/', 'Dialog (Modal)'], carousel: ['patterns/carousel/', 'Carousel'], tooltip: ['patterns/tooltip/', 'Tooltip'],
    meter: ['patterns/meter/', 'Meter'], checkbox: ['patterns/checkbox/', 'Checkbox'], treeview: ['patterns/treeview/', 'Tree View'], button: ['patterns/button/', 'Button'],
    combobox: ['patterns/combobox/', 'Combobox'], landmarks: ['practices/landmark-regions/', 'Landmark Regions'], keyboard: ['practices/keyboard-interface/', 'Developing a Keyboard Interface'],
    names: ['practices/names-and-descriptions/', 'Providing Accessible Names and Descriptions'], tabs: ['patterns/tabs/', 'Tabs'], menu: ['patterns/menubar/', 'Menu and Menubar'],
    listbox: ['patterns/listbox/', 'Listbox'], slider: ['patterns/slider/', 'Slider'],
  });
  const APG_OF_RULE = Object.freeze({
    'aria-dialog-name': 'dialog', 'aria-tooltip-name': 'tooltip', 'aria-meter-name': 'meter', 'aria-toggle-field-name': 'checkbox', 'aria-treeitem-name': 'treeview',
    'aria-command-name': 'button', 'aria-input-field-name': 'combobox', 'aria-required-children': 'names', 'aria-required-parent': 'names', 'scrollable-region-focusable': 'keyboard',
    region: 'landmarks', bypass: 'landmarks', 'landmark-one-main': 'landmarks', 'landmark-banner-is-top-level': 'landmarks', 'landmark-contentinfo-is-top-level': 'landmarks',
    'landmark-main-is-top-level': 'landmarks', 'landmark-no-duplicate-banner': 'landmarks', 'landmark-no-duplicate-contentinfo': 'landmarks', 'landmark-no-duplicate-main': 'landmarks',
    'landmark-unique': 'landmarks', 'landmark-complementary-is-top-level': 'landmarks',
  });
  const apgOf = (key) => (APG_PAGES[key] ? { key, url: APG + APG_PAGES[key][0], name: APG_PAGES[key][1] } : null);
  // Where the techniques of each kind are: G149 -> general, ARIA11 -> aria...
  const TECHNIQUE_FOLDERS = Object.freeze([['ARIA', 'aria'], ['SCR', 'client-side-script'], ['SVR', 'server-side-script'], ['PDF', 'pdf'], ['SM', 'smil'], ['G', 'general'], ['H', 'html'], ['C', 'css'], ['F', 'failures'], ['T', 'text']]);
  function techniqueUrl(id) {
    const found = TECHNIQUE_FOLDERS.find(([prefix]) => new RegExp(`^${prefix}\\d+$`).test(id));
    return found ? `${W3C}/Techniques/${found[1]}/${id}` : '';
  }
  const AXE_RULE_URL = (id, version) => `https://dequeuniversity.com/rules/axe/${String(version || '4.14').split('.').slice(0, 2).join('.')}/${id}`;

  /** The success criteria an axe-core tag list names ('wcag143' -> 1.4.3), in order, each from the table. */
  function criteriaOfTags(tags) {
    const numbers = tags.filter((tag) => /^wcag\d{3,4}$/.test(tag)).map((tag) => {
      const digits = tag.slice(4);
      return digits.length === 3 ? digits.split('').join('.') : `${digits[0]}.${digits[1]}.${digits.slice(2)}`;
    });
    return [...new Set(numbers)].sort(compareNumbers).map(criterion).filter(Boolean);
  }

  /**
   * Every guideline a rule relates to, from its axe-core tags (or a check's own `criteria`), its ACT rule ids and its APG page:
   * { criteria, section508, en301549: [clause], trustedTester: [test], rgaa: [criterion], act: [{ id, url }], aria, apg,
   * bestPractice, experimental, standards: the filter's names it falls under }.
   */
  function standardsOf({ id = '', tags = [], criteria: numbers = null, actIds = [], apg = '' } = {}) {
    const criteria = numbers ? numbers.map(criterion).filter(Boolean).sort((a, b) => compareNumbers(a.number, b.number)) : criteriaOfTags(tags);
    const conforming = (item, version) => item.versions.includes(version) && item.level !== 'AAA';
    const en301549 = [...new Set([
      ...tags.filter((tag) => /^EN-9\.[\d.]+$/.test(tag)).map((tag) => tag.slice(3)),
      ...criteria.filter((item) => conforming(item, '2.1')).map((item) => `9.${item.number}`),
    ])].sort((a, b) => compareNumbers(a.slice(2), b.slice(2)));
    const draftEn = tags.includes('EN-301-549v4') || criteria.some((item) => item.since === '2.2' && item.level !== 'AAA');
    const section508 = tags.includes('section508') || criteria.some((item) => conforming(item, '2.0'));
    const trustedTester = tags.filter((tag) => /^TT\d+\.\w+$/.test(tag)).map((tag) => tag.slice(2));
    const rgaa = tags.filter((tag) => /^RGAA-[\d.]+$/.test(tag)).map((tag) => tag.slice(5));
    const act = [...new Set(actIds)].map((actId) => ({ id: actId, url: actUrl(actId) }));
    const aria = tags.includes('cat.aria') || /^aria-/.test(id);
    const experimental = tags.includes('experimental');
    const bestPractice = !criteria.length;
    const standards = [];
    for (const version of VERSIONS) if (criteria.some((item) => item.versions.includes(version))) standards.push('wcag' + version.replace('.', ''));
    if (section508) standards.push('section508');
    if (en301549.length || draftEn) standards.push('en301549');
    if (trustedTester.length) standards.push('trustedTester');
    if (rgaa.length) standards.push('rgaa');
    if (act.length) standards.push('act');
    if (aria) standards.push('aria');
    if (bestPractice) standards.push('bestPractice');
    if (experimental) standards.push('experimental');
    return { criteria, section508, en301549, draftEn: draftEn && !en301549.length, trustedTester, rgaa, act, aria, apg: apgOf(apg || APG_OF_RULE[id] || ''), bestPractice, experimental, standards };
  }
  const STANDARDS = Object.freeze(['wcag20', 'wcag21', 'wcag22', 'section508', 'en301549', 'trustedTester', 'rgaa', 'act', 'aria', 'bestPractice', 'experimental']);
  // The standards' own names (proper names: the same in every language).
  const STANDARD_NAMES = Object.freeze({
    wcag20: 'WCAG 2.0', wcag21: 'WCAG 2.1', wcag22: 'WCAG 2.2', section508: 'Section 508', en301549: 'EN 301 549', trustedTester: 'Trusted Tester 5', rgaa: 'RGAA 4', act: 'W3C ACT', aria: 'WAI-ARIA 1.2',
  });
  const STANDARD_URLS = Object.freeze({ section508: SECTION_508_URL, en301549: EN_301_549_URL, trustedTester: TRUSTED_TESTER_URL, rgaa: RGAA_URL, aria: ARIA_URL });

  /** A criterion's line: "SC 2.4.11 Focus Not Obscured (Minimum) · AA · WCAG 2.2" (the versions that have it). */
  const criterionLine = (item) => `SC ${item.number} ${item.name} · ${item.level} · WCAG ${item.versions.join(', ')}`;

  /** For each criterion: whether the page fails it, has something to look at by hand, or passes ({ number: { fail, review, pass } } counted by rule). */
  function criteriaSummary(results) {
    const summary = new Map();
    for (const { criteria, outcome } of results) {
      for (const item of criteria) {
        const entry = summary.get(item.number) || { criterion: item, fail: 0, review: 0, pass: 0 };
        entry[outcome]++;
        summary.set(item.number, entry);
      }
    }
    return [...summary.values()].sort((a, b) => compareNumbers(a.criterion.number, b.criterion.number));
  }
  /** What a criterion comes to: 'fail' when any rule fails it, else 'review' when any has something to look at, else 'pass'. */
  const statusOf = (entry) => (entry.fail ? 'fail' : entry.review ? 'review' : 'pass');
  /** By principle: how many criteria fail, need a look, pass ({ perceivable: { fail, review, pass } ... }). */
  function principlesSummary(entries) {
    const out = Object.fromEntries(PRINCIPLES.map((principle) => [principle, { fail: 0, review: 0, pass: 0 }]));
    for (const entry of entries) out[entry.criterion.principle][statusOf(entry)]++;
    return out;
  }

  globalThis.__tabazingWcag = Object.freeze({
    VERSIONS, LEVELS, PRINCIPLES, CRITERIA, TARGETS, DEFAULT_TARGET, STANDARDS, STANDARD_NAMES, STANDARD_URLS, APG_PAGES,
    criterion, levelRank, compareNumbers, parseTarget, inTarget, criteriaOfTags, standardsOf, techniqueUrl, actUrl, AXE_RULE_URL, criterionLine,
    criteriaSummary, statusOf, principlesSummary,
  });
})();
