// The Accessibility check's rules, without a page: which of axe-core's rules run and in which batches, how bad a finding is
// (error, warning, notice), the WCAG success criteria a rule is about and their Understanding pages, the score, the findings
// filtered, grouped and counted, the report (Markdown, JSON), a CSS selector for an element, the tab order and where it jumps
// around the page, and whether focusing an element changed how it looks.
// A classic script: accessibility.js (in pages) reads it from globalThis.__tabazingAccessibilityRules, tests import it for that.
(() => {
  const SEVERITIES = Object.freeze(['error', 'warning', 'notice']);
  // axe-core's rules left out: still being tried, on their way out, ones that only ask a person to look, and AAA.
  const SKIPPED_TAGS = Object.freeze(['experimental', 'deprecated', 'review-item', 'wcag2aaa']);
  // Rules that look at every piece of text or every target: each runs alone, so the page never waits long between two looks.
  const ALONE_RULES = Object.freeze(['color-contrast', 'link-in-text-block', 'target-size']);
  const BATCH_SIZE = 16;
  const IMPACT_WEIGHTS = Object.freeze({ critical: 10, serious: 7, moderate: 3, minor: 1 });
  // How a page is laid out rather than broken: worth knowing, never more than a notice.
  const NOTICE_RULES = new Set(['region', 'bypass', 'skip-link', 'page-has-heading-one']);
  const isNoticeRule = (rule) => NOTICE_RULES.has(rule) || /^landmark-/.test(rule);
  // The WCAG 2.2 Understanding page of each success criterion axe-core's rules name.
  const UNDERSTANDING = Object.freeze({
    '1.1.1': 'non-text-content', '1.2.1': 'audio-only-and-video-only-prerecorded', '1.2.2': 'captions-prerecorded',
    '1.3.1': 'info-and-relationships', '1.3.4': 'orientation', '1.3.5': 'identify-input-purpose',
    '1.4.1': 'use-of-color', '1.4.2': 'audio-control', '1.4.3': 'contrast-minimum', '1.4.4': 'resize-text', '1.4.6': 'contrast-enhanced', '1.4.12': 'text-spacing',
    '2.1.1': 'keyboard', '2.1.3': 'keyboard-no-exception', '2.2.1': 'timing-adjustable', '2.2.2': 'pause-stop-hide', '2.2.4': 'interruptions',
    '2.4.1': 'bypass-blocks', '2.4.2': 'page-titled', '2.4.3': 'focus-order', '2.4.4': 'link-purpose-in-context', '2.4.7': 'focus-visible', '2.4.9': 'link-purpose-link-only',
    '2.5.3': 'label-in-name', '2.5.8': 'target-size-minimum',
    '3.1.1': 'language-of-page', '3.1.2': 'language-of-parts', '3.2.5': 'change-on-request', '3.3.2': 'labels-or-instructions',
    '4.1.1': 'parsing', '4.1.2': 'name-role-value',
  });
  const understandingUrl = (number) => (UNDERSTANDING[number] ? `https://www.w3.org/WAI/WCAG22/Understanding/${UNDERSTANDING[number]}.html` : '');
  // The checks Windowful tabs adds to axe-core's (the tab order view finds them).
  const OWN_RULES = Object.freeze({
    'tab-order': { impact: 'moderate', tags: ['wcag2a', 'wcag243'] },
    'focus-visible': { impact: 'moderate', tags: ['wcag2aa', 'wcag247'] },
  });

  /** axe-core's rule ids to run ({ ruleId, tags } as axe.getRules() gives them), in batches: the slow ones alone, the rest BATCH_SIZE at a time. */
  function ruleBatches(rules, size = BATCH_SIZE) {
    const ids = rules.filter((rule) => !rule.tags.some((tag) => SKIPPED_TAGS.includes(tag))).map((rule) => rule.ruleId);
    const alone = ids.filter((id) => ALONE_RULES.includes(id)), rest = ids.filter((id) => !ALONE_RULES.includes(id));
    const batches = [];
    for (let i = 0; i < rest.length; i += size) batches.push(rest.slice(i, i + size));
    return [...batches, ...alone.map((id) => [id])];
  }

  /** The success criteria a rule's tags name ('wcag143' -> '1.4.3'), in order, each with its level ('A', 'AA') and Understanding page. */
  function criteriaOf(tags) {
    const level = tags.some((tag) => /^wcag2\d?aa$/.test(tag)) ? 'AA' : tags.some((tag) => /^wcag2\d?a$/.test(tag)) ? 'A' : '';
    const numbers = tags.filter((tag) => /^wcag\d{3,4}$/.test(tag)).map((tag) => {
      const digits = tag.slice(4);
      return digits.length === 3 ? digits.split('').join('.') : `${digits[0]}.${digits[1]}.${digits.slice(2)}`;
    });
    const order = (number) => number.split('.').map(Number);
    numbers.sort((a, b) => { const x = order(a), y = order(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
    return [...new Set(numbers)].map((number) => ({ number, level, url: understandingUrl(number) }));
  }
  const isBestPractice = (tags) => tags.includes('best-practice') || !tags.some((tag) => /^wcag\d{3,4}$/.test(tag));

  /** How bad a finding is: critical and serious are errors, moderate warnings, minor notices; best practices are never errors, the page's layout ones only notices. */
  function severityOf(rule, impact, tags = []) {
    if (isNoticeRule(rule)) return 'notice';
    const severity = impact === 'critical' || impact === 'serious' ? 'error' : impact === 'moderate' ? 'warning' : 'notice';
    return severity === 'error' && isBestPractice(tags) ? 'warning' : severity;
  }
  const worse = (a, b) => (SEVERITIES.indexOf(a) <= SEVERITIES.indexOf(b) ? a : b);

  /** The score, 0–100: the weight of the rules the page passes out of all the rules that had something to look at ({ impact, passed }). 100 when none had. */
  function scoreOf(rules) {
    let passed = 0, total = 0;
    for (const rule of rules) {
      const weight = IMPACT_WEIGHTS[rule.impact] || IMPACT_WEIGHTS.moderate;
      total += weight;
      if (rule.passed) passed += weight;
    }
    return total ? Math.round((100 * passed) / total) : 100;
  }

  /** How many findings of each severity: { error, warning, notice }. */
  function countBySeverity(findings) {
    const counts = { error: 0, warning: 0, notice: 0 };
    for (const finding of findings) counts[finding.severity]++;
    return counts;
  }

  /**
   * The findings the filters let through: `severities` (a Set; all when empty or missing), `rule` ('' for all) and `query`
   * (words all found in the rule's title, the element's selector or its HTML, any case). `rules`: rule id -> { title }.
   */
  function filterFindings(findings, { severities, rule = '', query = '' } = {}, rules = {}) {
    const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    return findings.filter((finding) => {
      if (severities && severities.size && !severities.has(finding.severity)) return false;
      if (rule && finding.rule !== rule) return false;
      if (!words.length) return true;
      const text = [finding.rule, rules[finding.rule] ? rules[finding.rule].title : '', finding.selector, finding.html].join(' ').toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }

  /** The findings by rule, the worst first (then the most found, then by name): [{ rule, severity, findings }]. */
  function groupFindings(findings, rules = {}) {
    const groups = new Map();
    for (const finding of findings) {
      if (!groups.has(finding.rule)) groups.set(finding.rule, { rule: finding.rule, severity: finding.severity, findings: [] });
      const group = groups.get(finding.rule);
      group.findings.push(finding);
      group.severity = worse(group.severity, finding.severity);
    }
    const title = (group) => (rules[group.rule] && rules[group.rule].title) || group.rule;
    return [...groups.values()].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || b.findings.length - a.findings.length || title(a).localeCompare(title(b)));
  }

  /** One element per mark: the findings on each element, the worst severity first. `findings` have `element`; those without are left out. */
  function marksOf(findings) {
    const marks = new Map();
    for (const finding of findings) {
      if (!finding.element) continue;
      const mark = marks.get(finding.element) || { element: finding.element, severity: 'notice', findings: [] };
      mark.findings.push(finding);
      mark.severity = worse(mark.severity, finding.severity);
      marks.set(finding.element, mark);
    }
    return [...marks.values()];
  }

  // ---------------------------------------------------------------- the report
  const inlineCode = (text) => { const value = String(text).replace(/\s+/g, ' '); const ticks = value.includes('`') ? '``' : '`'; return `${ticks}${ticks.length > 1 ? ' ' : ''}${value}${ticks.length > 1 ? ' ' : ''}${ticks}`; };
  const SNIPPET_MAX = 300;
  const snippet = (html) => { const value = String(html || '').replace(/\s+/g, ' ').trim(); return value.length > SNIPPET_MAX ? value.slice(0, SNIPPET_MAX - 1) + '…' : value; };
  const criteriaText = (rule, labels) => (rule.criteria.length
    ? rule.criteria.map((criterion) => `[${labels.criterion.replace('{number}', criterion.number).replace('{level}', criterion.level || 'A')}](${criterion.url})`).join(', ')
    : `${labels.bestPractice}${rule.learnMore ? ` ([${labels.learnMore}](${rule.learnMore}))` : ''}`);

  /**
   * The report as Markdown: the page, when and how it was checked, the score and counts, then each rule (the worst first)
   * with its criteria, why it matters and how to fix it, and each element (its selector and HTML).
   * `report`: { title, url, date, score, counts (text), engine, groups: [{ rule: { id, title, help, criteria, learnMore }, severity, findings }] };
   * `labels`: { heading, score, severities: { error, warning, notice }, criterion ('WCAG {number} ({level})'), bestPractice, learnMore, none }.
   */
  function markdownReport(report, labels) {
    const lines = [`# ${labels.heading}`, '', `**${report.title || report.url}**  `, `<${report.url}>`, '', `${report.date} · ${report.engine}`, '', `**${labels.score}: ${report.score}/100** · ${report.counts}`, ''];
    if (!report.groups.length) lines.push(labels.none, '');
    for (const group of report.groups) {
      lines.push(`## ${labels.severities[group.severity]}: ${group.rule.title} (${group.findings.length})`, '', criteriaText(group.rule, labels), '');
      if (group.rule.help) lines.push(group.rule.help, '');
      for (const finding of group.findings) {
        lines.push(`- ${inlineCode(finding.selector || finding.rule)}${finding.html ? ` ${inlineCode(snippet(finding.html))}` : ''}`);
        for (const detail of finding.details || []) lines.push(`  - ${detail}`);
      }
      lines.push('');
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  }

  /** The report as JSON (the same as markdownReport's, every finding with its selector, HTML, details and contrast). */
  function jsonReport(report) {
    return JSON.stringify({
      url: report.url, title: report.title, date: report.isoDate, engine: report.engine, score: report.score, counts: report.severityCounts,
      rules: report.groups.map((group) => ({
        id: group.rule.id, severity: group.severity, title: group.rule.title, help: group.rule.help,
        criteria: group.rule.criteria.map(({ number, level, url }) => ({ number, level, url })), learnMore: group.rule.learnMore || undefined,
        findings: group.findings.map((finding) => ({ severity: finding.severity, selector: finding.selector, html: snippet(finding.html), details: finding.details && finding.details.length ? finding.details : undefined, contrast: finding.contrast || undefined })),
      })),
    }, null, 2);
  }

  // ---------------------------------------------------------------- the page's elements
  const escapeCss = (text) => (globalThis.CSS && CSS.escape ? CSS.escape(text) : String(text).replace(/[^\w-]/g, '\\$&'));
  /** A CSS selector that finds just this element in its page (or shadow root): its id when unique, else the path down to it, as short as will do. */
  function cssSelector(element) {
    if (!element || element.nodeType !== 1) return '';
    const root = element.getRootNode ? element.getRootNode() : element.ownerDocument;
    const scope = root && root.querySelectorAll ? root : element.ownerDocument;
    const unique = (selector) => { try { return scope.querySelectorAll(selector).length === 1; } catch { return false; } };
    if (element.id && unique('#' + escapeCss(element.id))) return '#' + escapeCss(element.id);
    const parts = [];
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      if (node !== element && node.id && unique('#' + escapeCss(node.id))) { parts.unshift('#' + escapeCss(node.id)); break; }
      const name = node.localName;
      if (name === 'html' || name === 'body' || name === 'head') { parts.unshift(name); break; }
      // (classes a build tool or a state made up say little: left out)
      const classes = [...node.classList].filter((className) => /^-?[_a-zA-Z][\w-]*$/.test(className) && !/\d{3,}|^css-|^(is|has)-|^(active|hover|focus|selected|open)$/.test(className)).slice(0, 2);
      let part = name + classes.map((className) => '.' + escapeCss(className)).join('');
      const parent = node.parentElement;
      if (parent) {
        const kind = [...parent.children].filter((child) => child.localName === name);
        if (kind.filter((child) => classes.every((className) => child.classList.contains(className))).length > 1) part += ':nth-of-type(' + (kind.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      if (unique(parts.join(' > '))) break;
    }
    return parts.join(' > ');
  }

  const FOCUSABLE = 'a[href], area[href], button, input, select, textarea, iframe, summary, audio[controls], video[controls], [contenteditable]:not([contenteditable="false"]), [tabindex]';
  /** Whether the keyboard can reach an element (as far as its markup says: `shown(element)` says whether it is drawn). */
  function isTabbable(element, shown = () => true) {
    if (!element.matches(FOCUSABLE) || element.tabIndex < 0 || element.matches(':disabled') || (element.localName === 'input' && element.type === 'hidden')) return false;
    if (element.localName === 'summary' && !(element.parentElement && element.parentElement.localName === 'details' && element.parentElement.querySelector(':scope > summary') === element)) return element.hasAttribute('tabindex');
    if (element.closest('[inert]')) return false;
    for (let node = element.parentElement; node; node = node.parentElement) if (node.localName === 'details' && !node.open && !(element.localName === 'summary' && element.parentElement === node)) return false;
    return shown(element);
  }
  /** The elements the keyboard reaches, in the order of the page (open shadow roots and their slots in place). */
  function tabbableElements(root, shown) {
    const found = [];
    const walk = (parent) => {
      for (const child of parent.children) {
        if (isTabbable(child, shown)) found.push(child);
        if (child.shadowRoot && child.shadowRoot.mode === 'open') walk(child.shadowRoot);
        walk(child);
      }
    };
    walk(root);
    return found;
  }
  /** The order Tab goes through them: positive tabindex first (lowest first, the page's order for a tie), then the rest as they come. */
  function tabOrder(elements) {
    const indexed = elements.map((element, index) => ({ element, index, tab: element.tabIndex > 0 ? element.tabIndex : 0 }));
    return indexed.sort((a, b) => ((a.tab > 0) === (b.tab > 0) ? (a.tab - b.tab) || (a.index - b.index) : a.tab > 0 ? -1 : 1)).map(({ element }) => element);
  }
  const OVERLAP = 4; // pixels two boxes may share and still be apart
  /**
   * For each step of the tab order ({ left, top, right, bottom } boxes, page coordinates, in tab order): whether it jumps back
   * on the page: up to something wholly above that isn't the top of a next column, or back along the same line (against the
   * reading direction: `rtl`).
   */
  function orderJumps(boxes, rtl = false) {
    return boxes.map((box, i) => {
      if (!i || !box || !boxes[i - 1]) return false;
      const before = boxes[i - 1];
      const nextColumn = rtl ? box.right <= before.left + OVERLAP : box.left >= before.right - OVERLAP;
      if (box.bottom <= before.top + OVERLAP) return !nextColumn;
      const sameLine = box.top < before.bottom - OVERLAP && box.bottom > before.top + OVERLAP;
      return sameLine && (rtl ? box.left >= before.right - OVERLAP : box.right <= before.left + OVERLAP);
    });
  }
  // What focus can change about how an element looks (getComputedStyle's names).
  const FOCUS_PROPERTIES = Object.freeze(['outlineStyle', 'outlineWidth', 'outlineColor', 'outlineOffset', 'boxShadow', 'borderTopColor', 'borderBottomColor', 'borderTopWidth', 'borderBottomWidth',
    'backgroundColor', 'backgroundImage', 'color', 'textDecorationLine', 'transform', 'opacity', 'filter']);
  /** How an element looks, as far as focus is concerned: { property: value }. */
  const focusStyle = (style) => Object.fromEntries(FOCUS_PROPERTIES.map((property) => [property, String(style[property] || '')]));
  /** Whether focusing changed how it looks: an outline that shows, or any other of those values different. */
  function focusShows(before, after) {
    const outline = after.outlineStyle && after.outlineStyle !== 'none' && parseFloat(after.outlineWidth) > 0;
    if (outline && (before.outlineStyle !== after.outlineStyle || before.outlineWidth !== after.outlineWidth || before.outlineColor !== after.outlineColor)) return true;
    return FOCUS_PROPERTIES.some((property) => !property.startsWith('outline') && before[property] !== after[property]);
  }

  globalThis.__tabazingAccessibilityRules = Object.freeze({
    SEVERITIES, UNDERSTANDING, OWN_RULES,
    ruleBatches, criteriaOf, isBestPractice, severityOf, scoreOf, countBySeverity, filterFindings, groupFindings, marksOf,
    markdownReport, jsonReport, snippet, cssSelector, isTabbable, tabbableElements, tabOrder, orderJumps, focusStyle, focusShows,
  });
})();
