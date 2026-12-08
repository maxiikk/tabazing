// The Accessibility check's look at how big things to press are for WCAG 2.5.5 Target Size (Enhanced), AAA: at least 44 by
// 44 CSS pixels, except a link inside a sentence, a control the browser draws at its own size and one with an equivalent of
// that size on the page (which is to check by hand). The minimum (2.5.8, AA: 24 by 24 or spaced apart) is axe-core's
// target-size rule.
(() => {
  const checks = globalThis.__tabazingAccessibilityChecks, common = checks.common;
  const { detail } = common;
  const ENHANCED = 44;
  const FOUND_MAX = 150;

  const rules = {
    'target-size-enhanced': { impact: 'minor', criteria: ['2.5.5'], techniques: ['C42'] },
  };

  /** Whether a link sits inside a sentence: its block has text of its own around it. */
  function inSentence(element) {
    if (element.localName !== 'a') return false;
    const display = getComputedStyle(element).display;
    if (display !== 'inline') return false;
    const block = element.parentElement;
    if (!block) return false;
    const own = [...block.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join('').replace(/\s+/g, '');
    return own.length > 0;
  }
  /** A checkbox, radio button or range slider the browser draws (with no appearance of the page's own). */
  function userAgentControl(element) {
    if (element.localName !== 'input' || !/^(checkbox|radio|range|color)$/.test(element.type)) return false;
    return getComputedStyle(element).appearance !== 'none';
  }

  async function run(context) {
    const findings = [], checked = [];
    for (const element of context.tabbables) {
      if (findings.length >= FOUND_MAX || context.timeUp() || context.cancelled()) break;
      if (element.localName === 'iframe' || /^(textarea|select)$/.test(element.localName) || (element.localName === 'input' && !/^(button|submit|reset|image|checkbox|radio|range|color|file)$/.test(element.type))) continue;
      if (element.matches('[contenteditable]:not([contenteditable="false"])') || inSentence(element) || userAgentControl(element)) continue;
      // (a checkbox or radio button with a <label> around or for it counts its label too)
      const label = element.labels && element.labels[0];
      const rect = element.getBoundingClientRect();
      const width = Math.max(rect.width, label ? label.getBoundingClientRect().width : 0), height = Math.max(rect.height, label ? label.getBoundingClientRect().height : 0);
      if (!rect.width || !rect.height) continue;
      if (!checked.length) checked.push('target-size-enhanced');
      if (width >= ENHANCED && height >= ENHANCED) continue;
      findings.push({ rule: 'target-size-enhanced', element, outcome: 'fail', details: [detail('detailTargetSize', { width: Math.round(width), height: Math.round(height), expected: ENHANCED })] });
    }
    if (findings.length >= FOUND_MAX) context.notes.push(detail('noteFindingsCapped', { count: FOUND_MAX }));
    return { findings, checked };
  }

  common.register('target-size', { rules, run, inSentence });
})();
