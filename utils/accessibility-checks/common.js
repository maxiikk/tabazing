// What the Accessibility check's own checks (utils/accessibility-checks/*.js, the ones axe-core can't make: they move focus,
// press Tab, time what moves...) share: where they register, colours and their contrast, what an element's background is,
// whether it is drawn, whether it looks like something to click, its name, and the context a check runs in (the tab order,
// the time it has, whether it was cancelled, a pause now and then so the page stays responsive).
// Each check module adds itself to globalThis.__tabazingAccessibilityChecks.modules by name (injected again, it replaces
// itself): { rules: { id: { impact, criteria, techniques, act, apg } }, run(context) -> { findings, checked } }, where a finding
// is { rule, element, outcome: 'fail' | 'review', details: [{ key, values }] } and `checked` the rules that had something to
// look at (passed unless something failed). A check puts back whatever it changed before it returns.
// Classic scripts: the background injects them after utils/accessibility.js; tests import them.
(() => {
  const registry = globalThis.__tabazingAccessibilityChecks || (globalThis.__tabazingAccessibilityChecks = { modules: {} });
  const register = (name, module) => { registry.modules[name] = Object.freeze(module); };

  // ---------------------------------------------------------------- colours
  /** A CSS colour as getComputedStyle gives it ('rgb(…)', 'rgba(…)', '#rgb', '#rrggbb', 'transparent') as { r, g, b, a }; null when it can't be read. */
  function parseColor(value) {
    const color = String(value || '').trim().toLowerCase();
    if (!color) return null;
    if (color === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    const hex = color.match(/^#([\da-f]{3,8})$/);
    if (hex) {
      const digits = hex[1].length <= 4 ? hex[1].split('').map((digit) => digit + digit) : hex[1].match(/../g);
      const [r, g, b, a = 'ff'] = digits;
      return { r: parseInt(r, 16), g: parseInt(g, 16), b: parseInt(b, 16), a: parseInt(a, 16) / 255 };
    }
    const functional = color.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
    if (!functional) return null;
    const alpha = functional[4] === undefined ? 1 : functional[4].endsWith('%') ? parseFloat(functional[4]) / 100 : parseFloat(functional[4]);
    return { r: +functional[1], g: +functional[2], b: +functional[3], a: Math.max(0, Math.min(1, alpha)) };
  }
  /** `top` laid over `bottom` (opaque). */
  const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const channel = (value) => { const share = value / 255; return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4; };
  /** WCAG's relative luminance. */
  const luminance = ({ r, g, b }) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  /** WCAG's contrast ratio of two opaque colours (1 to 21), to two decimals. */
  function contrastRatio(a, b) {
    const x = luminance(a), y = luminance(b);
    return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100;
  }
  const hexOf = ({ r, g, b }) => '#' + [r, g, b].map((value) => Math.round(value).toString(16).padStart(2, '0')).join('');
  const WHITE = Object.freeze({ r: 255, g: 255, b: 255, a: 1 });
  const parentOf = (node) => node.parentElement || (node.parentNode && node.parentNode.host) || null;
  /** The colour behind an element: its and its ancestors' background colours laid over each other (white under all); null where an image or gradient is part of it. */
  function backgroundOf(element, { self = true } = {}) {
    const layers = [];
    for (let node = self ? element : parentOf(element); node && node.nodeType === 1; node = parentOf(node)) {
      const style = getComputedStyle(node);
      if (style.backgroundImage && style.backgroundImage !== 'none') return null;
      const color = parseColor(style.backgroundColor);
      if (color && color.a > 0) { layers.push(color); if (color.a >= 1) break; }
    }
    return layers.reduceRight((under, layer) => blend(layer, under), WHITE);
  }

  // ---------------------------------------------------------------- elements
  /** Whether the element is drawn: it has a box, isn't hidden, nor see-through. */
  function isShown(element) {
    if (!element || !element.isConnected || !element.getClientRects().length) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.visibility !== 'collapse' && parseFloat(style.opacity || '1') > 0;
  }
  const INTERACTIVE_ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'slider', 'spinbutton', 'combobox', 'textbox', 'searchbox', 'treeitem']);
  const NATIVE = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, audio[controls], video[controls], [contenteditable]:not([contenteditable="false"]), label, option';
  const HANDLER_ATTRIBUTES = /^(onclick|onmousedown|onmouseup|onpointerdown|onpointerup|ng-click|v-on:click|@click|\(click\)|x-on:click|jsaction|hx-get|hx-post)$/i;
  const hasHandlerAttribute = (element) => [...element.attributes].some((attribute) => HANDLER_ATTRIBUTES.test(attribute.name));
  const roleOf = (element) => (element.getAttribute('role') || '').trim().split(/\s+/)[0];
  /**
   * Whether an element looks like something to click or press: a widget role, a click handler in its markup, or the hand
   * cursor its parent doesn't already have. (Listeners added from script can't be seen from here.)
   */
  function looksInteractive(element) {
    if (element.matches(NATIVE)) return false;
    const parentControl = element.parentElement && element.parentElement.closest(`${NATIVE}, [role="button"], [role="link"], [onclick]`);
    if (parentControl) return false; // (a part of a control)
    if (INTERACTIVE_ROLES.has(roleOf(element)) || hasHandlerAttribute(element)) return true;
    if (getComputedStyle(element).cursor !== 'pointer') return false;
    const parent = element.parentElement;
    return !parent || getComputedStyle(parent).cursor !== 'pointer';
  }
  const textOf = (element) => String((element && (typeof element.innerText === 'string' ? element.innerText : element.textContent)) || '').replace(/\s+/g, ' ').trim();
  /** An element's accessible name, near enough: aria-labelledby, aria-label, a <label>, its text, an image's alt, title. */
  function nameOf(element) {
    const labelledby = (element.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map((id) => element.ownerDocument.getElementById(id)).filter(Boolean);
    if (labelledby.length) return labelledby.map(textOf).join(' ').trim();
    const label = (element.getAttribute('aria-label') || '').trim();
    if (label) return label;
    if (element.labels && element.labels.length) return [...element.labels].map(textOf).join(' ').trim();
    const images = [...element.querySelectorAll('img[alt], [aria-label]')].map((image) => image.getAttribute('alt') || image.getAttribute('aria-label')).join(' ');
    return (textOf(element) || images || element.getAttribute('title') || '').trim();
  }
  /** The active element, inside open shadow roots too. */
  function activeElement() {
    let element = document.activeElement;
    while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement;
    return element;
  }
  /** Focuses an element without scrolling: whether it got focus. */
  function focusOn(element) {
    try { element.focus({ preventScroll: true, focusVisible: true }); } catch { return false; }
    return activeElement() === element;
  }
  /** A Tab (or Shift+Tab) keydown on the element, as the page's scripts hear one: whether they cancelled it. */
  function pressTab(element, backwards = false) {
    const event = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', keyCode: 9, which: 9, shiftKey: backwards, bubbles: true, cancelable: true, composed: true });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const detail = (key, values = {}) => ({ key, values });

  // ---------------------------------------------------------------- the context
  /**
   * What a check is given: `tabbables` (the tab order, at most `cap`), `own(element)` (the tool's own elements, never the
   * page's), `shown`, `cancelled()`, `pause()` (between chunks), `timeUp()` (past the time each check has: `budget`
   * milliseconds from `startClock()`), `notes` (what it couldn't do: { key, values }).
   */
  function makeContext(options = {}) {
    const rules = globalThis.__tabazingAccessibilityRules;
    const own = options.own || (() => false);
    const shown = options.shown || isShown;
    const cap = options.cap || 400;
    const all = rules.tabOrder(rules.tabbableElements(document.documentElement, shown)).filter((element) => !own(element));
    const budget = options.budget || 4000;
    let started = Date.now();
    return {
      tabbables: all.slice(0, cap), capped: all.length > cap, cap, own, shown, budget,
      cancelled: options.cancelled || (() => false),
      pause: options.pause || (() => new Promise((resolve) => setTimeout(resolve, 0))),
      wait: options.wait || ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))),
      startClock() { started = Date.now(); },
      timeUp: () => Date.now() - started > budget,
      notes: [],
    };
  }
  /** Runs `work()` and puts back what it may have moved: focus and the window's scroll. */
  async function keepingPage(work) {
    const focused = activeElement(), x = window.scrollX, y = window.scrollY;
    try { return await work(); } finally {
      const now = activeElement();
      if (now && now !== focused && now !== document.body && typeof now.blur === 'function') now.blur();
      if (focused && focused !== document.body && focused.isConnected) { try { focused.focus({ preventScroll: true }); } catch { /* (it takes no focus any more) */ } }
      if ((window.scrollX !== x || window.scrollY !== y) && typeof window.scrollTo === 'function') { try { window.scrollTo(x, y); } catch { /* (jsdom) */ } }
    }
  }

  registry.common = Object.freeze({
    register, parseColor, blend, luminance, contrastRatio, hexOf, backgroundOf, isShown, looksInteractive, hasHandlerAttribute, roleOf, nameOf, textOf,
    activeElement, focusOn, pressTab, detail, makeContext, keepingPage, NATIVE, INTERACTIVE_ROLES, HANDLER_ATTRIBUTES,
  });
})();
