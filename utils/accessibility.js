// The Accessibility check's rules, without a page: which of axe-core's rules run and in which batches, how bad a finding is
// (error, warning, notice, or one to check by hand), the score, the findings filtered (by severity, rule, standard, level,
// principle, words), grouped (by rule, by success criterion, by element) and counted, the report (Markdown, JSON, CSV, each
// with every finding's guidelines and the pages about them), a CSS selector for an element, the tab order and where it
// jumps around the page. The guidelines themselves (WCAG's success criteria, the other standards) are utils/wcag.js's.
// A classic script: accessibility.js (in pages) reads it from globalThis.__tabazingAccessibilityRules, tests import it for that.
(() => {
  const SEVERITIES = Object.freeze(['error', 'warning', 'notice', 'review']);
  // axe-core's rules left out: only those on their way out (experimental and AAA ones run, and are rated as such).
  const SKIPPED_TAGS = Object.freeze(['deprecated']);
  // Rules that look at every piece of text or every target: each runs alone, so the page never waits long between two looks.
  const ALONE_RULES = Object.freeze(['color-contrast', 'color-contrast-enhanced', 'link-in-text-block', 'target-size']);
  const BATCH_SIZE = 16;
  const IMPACT_WEIGHTS = Object.freeze({ critical: 10, serious: 7, moderate: 3, minor: 1 });
  // How a page is laid out rather than broken: worth knowing, never more than a notice.
  const NOTICE_RULES = new Set(['region', 'bypass', 'skip-link', 'page-has-heading-one']);
  const isNoticeRule = (rule) => NOTICE_RULES.has(rule) || /^landmark-/.test(rule);
  // The checks the tab order view makes (the others are utils/accessibility-checks/*.js's).
  const OWN_RULES = Object.freeze({
    'tab-order': { impact: 'moderate', criteria: ['2.4.3'], techniques: ['G59', 'C27', 'F44', 'F85'] },
  });

  /** axe-core's rule ids to run ({ ruleId, tags } as axe.getRules() gives them), in batches: the slow ones alone, the rest BATCH_SIZE at a time. */
  function ruleBatches(rules, size = BATCH_SIZE) {
    const ids = rules.filter((rule) => !rule.tags.some((tag) => SKIPPED_TAGS.includes(tag))).map((rule) => rule.ruleId);
    const alone = ids.filter((id) => ALONE_RULES.includes(id)), rest = ids.filter((id) => !ALONE_RULES.includes(id));
    const batches = [];
    for (let i = 0; i < rest.length; i += size) batches.push(rest.slice(i, i + size));
    return [...batches, ...alone.map((id) => [id])];
  }
  const isBestPractice = (tags) => tags.includes('best-practice') || !tags.some((tag) => /^wcag\d{3,4}$/.test(tag));

  /**
   * How bad a finding is: one to check by hand ('review': axe-core's "incomplete", the checks' own) is just that; critical and
   * serious are errors, moderate warnings, minor notices; best practices are never errors; a rule still being tried
   * (experimental), the page's layout ones and those about criteria beyond the target (`inTarget` false: advisory) only notices.
   */
  function severityOf(rule, impact, tags = [], { outcome = 'fail', inTarget = true } = {}) {
    if (outcome === 'review') return 'review';
    if (isNoticeRule(rule) || tags.includes('experimental') || !inTarget) return 'notice';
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

  /** How many findings of each severity: { error, warning, notice, review }. */
  function countBySeverity(findings) {
    const counts = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0]));
    for (const finding of findings) counts[finding.severity]++;
    return counts;
  }

  /**
   * The findings the filters let through: `severities` and `levels` (Sets; all when empty or missing), `rule`, `standard`
   * (a utils/wcag.js STANDARDS name) and `principle` ('' for all), and `query` (words all found in the rule's title, the
   * element's selector or its HTML, any case). `rules`: rule id -> { title, standards, criteria: [{ level, principle }] }.
   */
  function filterFindings(findings, { severities, rule = '', query = '', standard = '', levels, principle = '' } = {}, rules = {}) {
    const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    return findings.filter((finding) => {
      if (severities && severities.size && !severities.has(finding.severity)) return false;
      if (rule && finding.rule !== rule) return false;
      const info = rules[finding.rule] || {};
      const criteria = info.criteria || [];
      if (standard && !(info.standards || []).includes(standard)) return false;
      if (levels && levels.size && !criteria.some((criterion) => levels.has(criterion.level))) return false;
      if (principle && !criteria.some((criterion) => criterion.principle === principle)) return false;
      if (!words.length) return true;
      const text = [finding.rule, info.title || '', finding.selector, finding.html].join(' ').toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }

  const GROUPINGS = Object.freeze(['rule', 'criterion', 'element']);
  /**
   * Which group a finding goes in: its rule ('rule:image-alt'), the first success criterion its rule is about ('sc:1.1.1',
   * 'sc:' for best practices: `rules[id].primary` names it) or its element ('element:12' from `finding.elementKey`, 'page'
   * for what is about the whole page).
   */
  function groupKeyOf(finding, by = 'rule', rules = {}) {
    if (by === 'criterion') return 'sc:' + ((rules[finding.rule] && rules[finding.rule].primary) || '');
    if (by === 'element') return finding.pageWide || !finding.elementKey ? 'page' : 'element:' + finding.elementKey;
    return 'rule:' + finding.rule;
  }
  const numberParts = (number) => String(number).split('.').map(Number);
  const compareNumbers = (a, b) => { if (!a || !b) return a ? -1 : b ? 1 : 0; const x = numberParts(a), y = numberParts(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
  /**
   * The findings in groups (`by`: 'rule', 'criterion' or 'element'), the worst first, then the most found (by criterion: in
   * the criteria's order), then by name: [{ key, by, rule, criterion, element, severity, findings }].
   */
  function groupFindings(findings, rules = {}, by = 'rule') {
    const groups = new Map();
    for (const finding of findings) {
      const key = groupKeyOf(finding, by, rules);
      if (!groups.has(key)) {
        groups.set(key, {
          key, by, severity: finding.severity, findings: [],
          rule: by === 'rule' ? finding.rule : '', criterion: by === 'criterion' ? key.slice(3) : '', element: by === 'element' && key !== 'page' ? finding.element : null,
        });
      }
      const group = groups.get(key);
      group.findings.push(finding);
      group.severity = worse(group.severity, finding.severity);
    }
    const title = (group) => (group.rule && rules[group.rule] && rules[group.rule].title) || group.rule || (group.findings[0] && group.findings[0].selector) || '';
    return [...groups.values()].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)
      || (by === 'criterion' ? compareNumbers(a.criterion, b.criterion) : 0)
      || b.findings.length - a.findings.length || title(a).localeCompare(title(b)));
  }

  /** One element per mark: the findings on each element, the worst severity first. `findings` have `element`; those without are left out. */
  function marksOf(findings) {
    const marks = new Map();
    for (const finding of findings) {
      if (!finding.element) continue;
      const mark = marks.get(finding.element) || { element: finding.element, severity: SEVERITIES[SEVERITIES.length - 1], findings: [] };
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
  const markdownLink = (text, url) => (url ? `[${String(text).replace(/[[\]]/g, '\\$&')}](${url})` : text);
  const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  /**
   * What a rule is about, as report lines: its success criteria (the line, Understanding and How to Meet), the other
   * standards, the pages to read. `rule`: { criteria: [{ line, understanding, howToMeet, inTarget }], others: [{ text, url }],
   * links: [{ text, url }], bestPractice, experimental }.
   */
  function aboutLines(rule, labels) {
    const lines = [];
    for (const criterion of rule.criteria || []) {
      lines.push(`- ${markdownLink(criterion.line, criterion.understanding)} · ${markdownLink(labels.howToMeet, criterion.howToMeet)}${criterion.inTarget ? '' : ` · ${labels.outsideTarget}`}`);
    }
    if (rule.bestPractice) lines.push(`- ${labels.bestPractice}`);
    if (rule.experimental) lines.push(`- ${labels.experimental}`);
    if ((rule.others || []).length) lines.push(`- ${labels.alsoIn}: ${rule.others.map((other) => markdownLink(other.text, other.url)).join(' · ')}`);
    if ((rule.links || []).length) lines.push(`- ${labels.references}: ${rule.links.map((item) => markdownLink(item.text, item.url)).join(' · ')}`);
    return lines;
  }

  /**
   * The report as Markdown: the page, when and how it was checked, the target, the score and counts, the principles and the
   * success criteria (failed, to check by hand, passed, and those of the target nothing could check automatically), what
   * the check couldn't do, then each rule (the worst first) with its guidelines, why it matters and how to fix it, and each
   * element (its selector, HTML and details).
   * `report`: { title, url, date, score, counts (text), engine, target (text), principles: [{ name, fail, review, pass }],
   * criteria: [{ line, understanding, status (text), fail, review, pass }], notChecked: [{ line, understanding }], notes: [text],
   * groups: [{ rule: { id, title, help, review, criteria, others, links, bestPractice, experimental }, severity, findings }] };
   * `labels`: { heading, score, target, severities, principles, criteria, notChecked, notes, howToMeet, outsideTarget,
   * bestPractice, experimental, alsoIn, references, reviewHint, failed, review, passed, none }.
   */
  function markdownReport(report, labels) {
    const lines = [`# ${labels.heading}`, '', `**${report.title || report.url}**  `, `<${report.url}>`, '', `${report.date} · ${report.engine}`, '',
      `**${labels.target}: ${report.target}** · **${labels.score}: ${report.score === null || report.score === undefined ? '–' : report.score}/100** · ${report.counts}`, ''];
    if ((report.principles || []).length) {
      lines.push(`## ${labels.principles}`, '', `| | ${labels.failed} | ${labels.review} | ${labels.passed} |`, '|---|---:|---:|---:|');
      for (const principle of report.principles) lines.push(`| ${cell(principle.name)} | ${principle.fail} | ${principle.review} | ${principle.pass} |`);
      lines.push('');
    }
    if ((report.criteria || []).length) {
      lines.push(`## ${labels.criteria}`, '');
      for (const criterion of report.criteria) lines.push(`- ${criterion.status}: ${markdownLink(criterion.line, criterion.understanding)}`);
      lines.push('');
    }
    if ((report.notChecked || []).length) {
      lines.push(`## ${labels.notChecked}`, '');
      for (const criterion of report.notChecked) lines.push(`- ${markdownLink(criterion.line, criterion.understanding)}`);
      lines.push('');
    }
    if ((report.notes || []).length) lines.push(`## ${labels.notes}`, '', ...report.notes.map((note) => `- ${note}`), '');
    if (!report.groups.length) lines.push(labels.none, '');
    for (const group of report.groups) {
      lines.push(`## ${labels.severities[group.severity]}: ${group.rule.title} (${group.findings.length})`, '', ...aboutLines(group.rule, labels), '');
      if (group.rule.help) lines.push(group.rule.help, '');
      if (group.rule.review) lines.push(`_${labels.reviewHint}_`, '');
      for (const finding of group.findings) {
        lines.push(`- ${inlineCode(finding.selector || finding.rule)}${finding.html ? ` ${inlineCode(snippet(finding.html))}` : ''}`);
        for (const detail of finding.details || []) lines.push(`  - ${detail}`);
      }
      lines.push('');
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  }

  /** A rule's guidelines as data: its criteria, other standards, pages. */
  const ruleData = (rule) => ({
    id: rule.id, title: rule.title, help: rule.help || undefined, review: rule.review || undefined, bestPractice: rule.bestPractice || undefined, experimental: rule.experimental || undefined,
    criteria: (rule.criteria || []).map(({ number, name, level, versions, understanding, howToMeet, inTarget }) => ({ number, name, level, versions, inTarget, understanding, howToMeet })),
    standards: rule.standards || [], others: (rule.others || []).map(({ text, url }) => ({ text, url: url || undefined })), links: (rule.links || []).map(({ text, url }) => ({ text, url })),
  });
  /** The report as JSON (the same as markdownReport's, every finding with its selector, HTML, details and contrast, every rule with its guidelines and pages). */
  function jsonReport(report) {
    return JSON.stringify({
      url: report.url, title: report.title, date: report.isoDate, engine: report.engine, target: report.targetId, score: report.score, counts: report.severityCounts,
      criteria: (report.criteria || []).map(({ number, name, level, versions, outcome, fail, review, pass, understanding }) => ({ number, name, level, versions, outcome, fail, review, pass, understanding })),
      notChecked: (report.notChecked || []).map(({ number, name, level, understanding }) => ({ number, name, level, understanding })),
      notes: report.notes && report.notes.length ? report.notes : undefined,
      rules: report.groups.map((group) => ({
        ...ruleData(group.rule), severity: group.severity,
        findings: group.findings.map((finding) => ({ severity: finding.severity, selector: finding.selector, html: snippet(finding.html), details: finding.details && finding.details.length ? finding.details : undefined, contrast: finding.contrast || undefined })),
      })),
    }, null, 2);
  }

  const CSV_COLUMNS = Object.freeze(['severity', 'rule', 'title', 'criteria', 'levels', 'versions', 'standards', 'selector', 'html', 'details', 'understanding', 'references']);
  // (a value a spreadsheet would take for a formula starts with ' instead)
  const csvField = (value) => { const raw = String(value === undefined || value === null ? '' : value); const text = /^[=+@\t]/.test(raw) ? `'${raw}` : raw; return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
  /** The report as CSV: one row per finding, with its rule's criteria, levels, WCAG versions, standards and pages (spreadsheets read it). */
  function csvReport(report) {
    const rows = [CSV_COLUMNS];
    for (const group of report.groups) {
      const rule = group.rule, criteria = rule.criteria || [];
      const shared = {
        criteria: criteria.map((criterion) => `${criterion.number} ${criterion.name}`).join('; '), levels: [...new Set(criteria.map((criterion) => criterion.level))].join('; '),
        versions: [...new Set(criteria.flatMap((criterion) => criterion.versions))].join('; '), standards: (rule.standards || []).join('; '),
        understanding: criteria.map((criterion) => criterion.understanding).join(' '), references: (rule.links || []).map((item) => item.url).join(' '),
      };
      for (const finding of group.findings) {
        rows.push([finding.severity, rule.id, rule.title, shared.criteria, shared.levels, shared.versions, shared.standards, finding.selector, snippet(finding.html), (finding.details || []).join(' | '), shared.understanding, shared.references]);
      }
    }
    // (a mark at the start tells spreadsheets it is UTF-8)
    return '\uFEFF' + rows.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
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
  globalThis.__tabazingAccessibilityRules = Object.freeze({
    SEVERITIES, OWN_RULES, GROUPINGS, CSV_COLUMNS,
    ruleBatches, isBestPractice, severityOf, scoreOf, countBySeverity, filterFindings, groupKeyOf, groupFindings, marksOf,
    markdownReport, jsonReport, csvReport, snippet, cssSelector, isTabbable, tabbableElements, tabOrder, orderJumps,
  });
})();
