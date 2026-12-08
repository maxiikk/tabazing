// The Accessibility check's look at modal dialogs open on the page (<dialog> opened with showModal(), role="dialog" or
// "alertdialog" with aria-modal="true", or one that keeps focus inside like a modal does): that focus was in it when the
// check began (WCAG 2.4.3 Focus Order), that Tab can't leave it for the page behind (2.4.3, the APG dialog pattern), that
// the page behind is hidden from screen readers too (1.3.1, 4.1.2), and that a <dialog> has a name (4.1.2). Whether Esc
// closes it and focus goes back to what opened it can't be tried without closing it: that is left to check by hand.
(() => {
  const checks = globalThis.__tabazingAccessibilityChecks, common = checks.common;
  const { detail } = common;
  const DIALOGS = 'dialog[open], [role="dialog"], [role="alertdialog"]';

  const rules = {
    'modal-focus-inside': { impact: 'serious', criteria: ['2.4.3'], techniques: ['SCR26', 'SCR37', 'G59'], apg: 'dialog' },
    'modal-focus-trap': { impact: 'serious', criteria: ['2.4.3'], techniques: ['SCR37', 'G59'], apg: 'dialog' },
    'modal-background': { impact: 'serious', criteria: ['1.3.1', '4.1.2'], techniques: ['ARIA4', 'ARIA6'], apg: 'dialog' },
    'modal-name': { impact: 'serious', criteria: ['4.1.2'], techniques: ['ARIA6', 'ARIA16'], apg: 'dialog' },
    'modal-review': { impact: 'moderate', criteria: ['2.1.2', '2.4.3'], techniques: ['SCR37'], apg: 'dialog' },
  };

  const isNativeModal = (element) => { try { return element.localName === 'dialog' && element.matches(':modal'); } catch { return false; } };
  const declaredModal = (element) => isNativeModal(element) || element.getAttribute('aria-modal') === 'true';
  /** The dialogs open on the page (drawn), outermost only. */
  function openDialogs(context) {
    const all = [...document.querySelectorAll(DIALOGS)].filter((element) => !context.own(element) && context.shown(element) && !(element.localName === 'dialog' && !element.open));
    return all.filter((element) => !all.some((other) => other !== element && other.contains(element)));
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** Whether hidden from screen readers or out of reach: in something aria-hidden or inert. */
  const hiddenBehind = (element) => !!element.closest('[aria-hidden="true"], [inert]');

  /** Whether Tab stays inside the dialog: nothing outside takes focus, the page moves it back in, or the browser's own modal keeps it. */
  async function keepsFocus(dialog, context) {
    if (isNativeModal(dialog)) return true;
    const inside = context.tabbables.filter((element) => dialog.contains(element));
    const outside = context.tabbables.filter((element) => !dialog.contains(element) && !hiddenBehind(element));
    if (!outside.length) return true;
    if (!inside.length) return false;
    for (const [from, backwards] of [[inside[inside.length - 1], false], [inside[0], true]]) {
      if (!common.focusOn(from)) continue;
      const cancelled = common.pressTab(from, backwards);
      await settle();
      if (cancelled && dialog.contains(common.activeElement())) continue;
      // The page didn't take Tab: the next thing out of the dialog gets focus, unless the page puts it back.
      const next = backwards ? [...outside].reverse().find((element) => element.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING) || outside[outside.length - 1]
        : outside.find((element) => element.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_PRECEDING) || outside[0];
      try { next.focus({ preventScroll: true }); } catch { continue; }
      await settle();
      if (!dialog.contains(common.activeElement())) return false;
    }
    return true;
  }

  async function run(context) {
    const findings = [], checked = [];
    const dialogs = openDialogs(context);
    if (!dialogs.length) return { findings, checked };
    await common.keepingPage(async () => {
      for (const dialog of dialogs) {
        if (context.cancelled()) break;
        const modal = declaredModal(dialog);
        const trapped = await keepsFocus(dialog, context);
        if (!modal && !trapped) continue; // (a dialog that leaves the page usable: not a modal one)
        checked.push('modal-focus-inside', 'modal-focus-trap', 'modal-background', 'modal-review');
        const startedIn = context.focusAtStart && dialog.contains(context.focusAtStart);
        if (!startedIn) findings.push({ rule: 'modal-focus-inside', element: dialog, outcome: 'fail', details: [] });
        if (!trapped) findings.push({ rule: 'modal-focus-trap', element: dialog, outcome: 'fail', details: [detail('detailTabLeaves')] });
        if (!modal) {
          const exposed = [...document.body.children].some((child) => !child.contains(dialog) && !context.own(child) && !/^(script|style|template|noscript)$/.test(child.localName) && !hiddenBehind(child) && common.textOf(child));
          if (exposed) findings.push({ rule: 'modal-background', element: dialog, outcome: 'fail', details: [detail('detailNotAriaModal')] });
        }
        if (dialog.localName === 'dialog' && !dialog.hasAttribute('role')) {
          checked.push('modal-name');
          if (!(dialog.getAttribute('aria-label') || '').trim() && !(dialog.getAttribute('aria-labelledby') || '').trim()) findings.push({ rule: 'modal-name', element: dialog, outcome: 'fail', details: [] });
        }
        findings.push({ rule: 'modal-review', element: dialog, outcome: 'review', details: [] });
      }
    });
    return { findings, checked };
  }

  common.register('dialogs', { rules, run, openDialogs, keepsFocus });
})();
