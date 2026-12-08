// The Accessibility check's look at skipping blocks (WCAG 2.4.1 Bypass Blocks): a skip link among the first things Tab
// reaches whose target is hidden (it goes nowhere), one that stays invisible when focused (2.4.7 Focus Visible), and, with
// none, how many stops Tab makes before the main content (landmarks and headings let screen reader users skip too, so that
// one is to check by hand). Whether the page has landmarks and headings at all is axe-core's (bypass, region, landmark-*).
(() => {
  const checks = globalThis.__tabazingAccessibilityChecks, common = checks.common;
  const { detail } = common;
  const FIRST = 3; // a skip link is among the first this many stops
  const MANY_STOPS = 10; // ...worth having from this many stops before the main content
  const SETTLE_MILLISECONDS = 400;

  const rules = {
    'skip-link-broken': { impact: 'serious', criteria: ['2.4.1'], techniques: ['G1', 'G123', 'G124'] },
    'skip-link-hidden': { impact: 'serious', criteria: ['2.4.7', '2.4.1'], techniques: ['G1', 'C45'] },
    'skip-link-missing': { impact: 'moderate', criteria: ['2.4.1'], techniques: ['G1', 'G123', 'ARIA11', 'H69'] },
  };

  /** The element an in-page link goes to (by id, else by name), or null; undefined when it isn't an in-page link (nor a route of a single-page app: #/, #!). */
  function targetOf(link) {
    const href = link.getAttribute('href') || '';
    if (!/^#[^/!]/.test(href)) return undefined;
    let id = href.slice(1);
    try { id = decodeURIComponent(id); } catch { /* (as written) */ }
    return document.getElementById(id) || document.getElementsByName(id)[0] || null;
  }
  /** Where the main content starts: <main> or role="main", else the first <h1>. */
  const mainStart = () => document.querySelector('main, [role="main"]') || document.querySelector('h1');
  /** Whether it shows: a box of some size on the page (not moved off its start or top), not clipped away. */
  function onScreen(element) {
    const rect = element.getBoundingClientRect();
    const width = Math.max(document.documentElement.scrollWidth, innerWidth);
    if (rect.width < 2 || rect.height < 2 || rect.right + scrollX <= 0 || rect.bottom + scrollY <= 0 || rect.left + scrollX >= width) return false;
    const style = getComputedStyle(element);
    const clip = String(style.clip || '').match(/^rect\(\s*(-?[\d.]+)px[\s,]+(-?[\d.]+)px[\s,]+(-?[\d.]+)px[\s,]+(-?[\d.]+)px\s*\)$/);
    if (clip && (+clip[3] - +clip[1] < 2 || +clip[2] - +clip[4] < 2)) return false;
    if (/inset\(\s*50%/.test(style.clipPath || '')) return false;
    return common.isShown(element);
  }

  async function run(context) {
    const findings = [], checked = [];
    const first = context.tabbables.slice(0, FIRST).filter((element) => element.localName === 'a' && targetOf(element) !== undefined);
    if (first.length) {
      checked.push('skip-link-broken', 'skip-link-hidden');
      await common.keepingPage(async () => {
        for (const link of first) {
          const target = targetOf(link);
          if (target === null) findings.push({ rule: 'skip-link-broken', element: link, outcome: 'fail', details: [detail('detailTargetMissing', { target: link.getAttribute('href') })] });
          else if (!common.isShown(target)) findings.push({ rule: 'skip-link-broken', element: link, outcome: 'fail', details: [detail('detailTargetHidden', { target: link.getAttribute('href') })] });
          if (!common.focusOn(link) || onScreen(link)) continue;
          await context.wait(SETTLE_MILLISECONDS); // (one that slides in on focus)
          if (common.activeElement() === link && !onScreen(link)) findings.push({ rule: 'skip-link-hidden', element: link, outcome: 'fail', details: [] });
        }
      });
      return { findings, checked };
    }
    const main = mainStart();
    if (!main) return { findings, checked };
    const before = context.tabbables.filter((element) => !main.contains(element) && (element.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING)).length;
    if (before >= MANY_STOPS) {
      checked.push('skip-link-missing');
      findings.push({ rule: 'skip-link-missing', element: null, outcome: 'review', details: [detail('detailStopsBeforeMain', { count: before })] });
    }
    return { findings, checked };
  }

  common.register('bypass', { rules, run, targetOf, onScreen });
})();
