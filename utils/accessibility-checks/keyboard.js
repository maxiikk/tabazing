// The Accessibility check's keyboard checks: what looks clickable but Tab never reaches (WCAG 2.1.1 Keyboard), and where
// focus gets stuck: Tab and Shift+Tab both cancelled by the page, or focus pulled back when it moves on (2.1.2 No Keyboard
// Trap). Modal dialogs keep focus on purpose: utils/accessibility-checks/dialogs.js looks at them.
(() => {
  const checks = globalThis.__tabazingAccessibilityChecks, common = checks.common;
  const { detail } = common;
  const SCAN_MAX = 6000; // elements looked at for clickable ones at most
  const FOUND_MAX = 150; // ...and listed at most
  const CHUNK = 400;
  const COMPOSITES = '[role="tablist"], [role="listbox"], [role="menu"], [role="menubar"], [role="tree"], [role="treegrid"], [role="grid"], [role="radiogroup"], [role="toolbar"]';
  const MODALS = 'dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';
  const EDITORS = 'textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"][aria-multiline="true"], [role="application"]';

  const rules = {
    'keyboard-unreachable': { impact: 'serious', criteria: ['2.1.1'], techniques: ['G202', 'SCR29', 'SCR35', 'F54', 'F42'], apg: 'keyboard' },
    'keyboard-trap': { impact: 'critical', criteria: ['2.1.2'], techniques: ['G21', 'F10'], act: [] },
  };

  /** Why an element looks clickable, as the page has it: 'role="button"', 'onclick', 'cursor: pointer'. */
  function clickableBecause(element) {
    const role = common.roleOf(element);
    if (common.INTERACTIVE_ROLES.has(role)) return `role="${role}"`;
    const handler = [...element.attributes].find((attribute) => common.HANDLER_ATTRIBUTES.test(attribute.name));
    return handler ? handler.name : 'cursor: pointer';
  }
  /** Whether the keyboard can get to it another way: something inside it Tab reaches, or the composite widget it is part of is reached (its items take turns). */
  function reachedOtherwise(element, tabbable) {
    if (element.querySelector('a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])')) return true;
    const composite = element.closest(COMPOSITES);
    return !!composite && (tabbable.has(composite) || composite.hasAttribute('aria-activedescendant') || [...tabbable].some((item) => composite.contains(item)));
  }

  /** The elements that look clickable (a widget role, a click handler, the hand cursor) yet Tab never reaches, as findings. */
  async function unreachable(context) {
    const rulesModule = globalThis.__tabazingAccessibilityRules;
    const tabbable = new Set(context.tabbables);
    const found = [];
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (node) => (context.own(node) || /^(script|style|template|svg|head|noscript)$/.test(node.localName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let seen = 0;
    for (let element = walker.nextNode(); element; element = walker.nextNode()) {
      if (++seen > SCAN_MAX) { context.notes.push(detail('noteScanCapped', { count: SCAN_MAX })); break; }
      if (seen % CHUNK === 0) { await context.pause(); if (context.cancelled() || context.timeUp()) break; }
      if (/^(br|option|wbr)$/.test(element.localName)) continue;
      if (tabbable.has(element) || rulesModule.isTabbable(element, () => true) || !common.looksInteractive(element)) continue;
      if (element.closest('[inert]') || !context.shown(element)) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4 || reachedOtherwise(element, tabbable)) continue;
      found.push({ rule: 'keyboard-unreachable', element, outcome: 'fail', details: [detail('detailLooksClickable', { why: clickableBecause(element) })] });
      if (found.length >= FOUND_MAX) { context.notes.push(detail('noteFindingsCapped', { count: FOUND_MAX })); break; }
    }
    return found;
  }

  const inModal = (element) => !!(element && element.closest && element.closest(MODALS));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  /**
   * Where focus gets stuck: on each element Tab reaches, Tab and Shift+Tab both cancelled with focus left where it was (in
   * an editor that may be how it indents: to check by hand), or focus pulled back as it moves on to the next one.
   */
  async function traps(context) {
    const found = [], items = context.tabbables;
    for (let i = 0; i < items.length; i++) {
      if (i % 25 === 24) { await context.pause(); if (context.cancelled() || context.timeUp()) { context.notes.push(detail('noteTimeUp')); break; } }
      const element = items[i];
      if (!element.isConnected || inModal(element) || !common.focusOn(element)) continue;
      const forward = common.pressTab(element, false);
      const stayed = common.activeElement() === element;
      const backward = stayed && common.pressTab(element, true);
      if (forward && backward && common.activeElement() === element) {
        found.push({ rule: 'keyboard-trap', element, outcome: element.matches(EDITORS) ? 'review' : 'fail', details: [detail('detailTabCancelled')] });
        continue;
      }
      const next = items[i + 1];
      if (!next || !next.isConnected || inModal(next) || !common.focusOn(element)) continue;
      try { next.focus({ preventScroll: true }); } catch { continue; }
      await settle();
      const now = common.activeElement();
      const back = now && now !== next && !next.contains(now) && now !== document.body && !inModal(now) && !context.own(now)
        && (items.indexOf(now) >= 0 ? items.indexOf(now) <= i : now.contains(element));
      if (back) found.push({ rule: 'keyboard-trap', element, outcome: 'fail', details: [detail('detailFocusPulledBack')] });
    }
    return found;
  }

  async function run(context) {
    const findings = [...await unreachable(context)];
    if (!context.cancelled()) findings.push(...await common.keepingPage(() => traps(context)));
    return { findings, checked: ['keyboard-unreachable', ...(context.tabbables.length ? ['keyboard-trap'] : [])] };
  }

  common.register('keyboard', { rules, run, unreachable, traps, clickableBecause });
})();
