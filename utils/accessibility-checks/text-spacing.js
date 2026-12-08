// The Accessibility check's look at text spacing and reflow. WCAG 1.4.12 Text Spacing: with line height 1.5, paragraph
// spacing 2em, letter spacing 0.12em and word spacing 0.16em (the spacing of the W3C's text spacing bookmarklet) no text may
// be cut off; this check gives the page that spacing for a moment (and takes it away before anything is drawn) and lists
// the boxes that cut their text off only with it. 1.4.10 Reflow (no scrolling both ways at 320 CSS pixels wide, i.e. 1280
// at 400% zoom) and 1.4.4 Resize Text (200%) need the window's size changed, so they're left to check by hand, with a note
// when the page already scrolls sideways as it is.
(() => {
  const checks = globalThis.__tabazingAccessibilityChecks, common = checks.common;
  const { detail } = common;
  const SPACING = '*:not(windowful-accessibility):not(windowful-accessibility-vision) { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }';
  const SCAN_MAX = 3000;
  const FOUND_MAX = 60;
  const TOLERANCE = 2; // pixels of rounding

  const rules = {
    'text-spacing': { impact: 'serious', criteria: ['1.4.12'], techniques: ['C36', 'C35', 'F104'] },
    'reflow': { impact: 'moderate', criteria: ['1.4.10', '1.4.4'], techniques: ['C32', 'C31', 'C33', 'C38', 'SCR34', 'G206', 'C28', 'G179'] },
  };

  const hasOwnText = (element) => [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
  /** Boxes that cut off what overflows them (overflow hidden or clip, or an ellipsis) and hold text: { element, overflowX, overflowY }. */
  function clippingBoxes(context) {
    const boxes = [];
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
    let scanned = 0;
    for (let element = walker.nextNode(); element && scanned < SCAN_MAX; element = walker.nextNode()) {
      scanned++;
      if (context.own(element) || /^(script|style|svg|img|video|canvas|iframe|select|option|input|textarea)$/.test(element.localName)) continue;
      const style = getComputedStyle(element);
      const clipsX = /hidden|clip/.test(style.overflowX) || style.textOverflow === 'ellipsis', clipsY = /hidden|clip/.test(style.overflowY);
      if (!(clipsX || clipsY) || !element.textContent.trim() || !context.shown(element)) continue;
      boxes.push({ element, clipsX, clipsY });
    }
    if (scanned >= SCAN_MAX) context.notes.push(detail('noteScanCapped', { count: SCAN_MAX }));
    return boxes;
  }
  /** How much of each box's content it cuts off now: { x, y } pixels. */
  const cutOff = ({ element, clipsX, clipsY }) => ({
    x: clipsX ? Math.max(0, element.scrollWidth - element.clientWidth) : 0,
    y: clipsY ? Math.max(0, element.scrollHeight - element.clientHeight) : 0,
  });
  /**
   * The boxes that cut off text only with the bookmarklet's spacing (innermost first). The spacing is added and taken away
   * in one go, before the page is drawn again; the window's scroll is put back.
   */
  function newlyCut(context) {
    const boxes = clippingBoxes(context);
    if (!boxes.length) return [];
    const before = boxes.map(cutOff);
    const style = document.createElement('style');
    style.textContent = SPACING;
    const x = window.scrollX, y = window.scrollY;
    let after;
    (document.head || document.documentElement).append(style);
    try { after = boxes.map(cutOff); } finally {
      style.remove();
      if ((window.scrollX !== x || window.scrollY !== y) && typeof window.scrollTo === 'function') { try { window.scrollTo(x, y); } catch { /* (jsdom) */ } }
    }
    const cut = boxes.filter((box, index) => after[index].x > before[index].x + TOLERANCE || after[index].y > before[index].y + TOLERANCE).map((box) => box.element);
    return cut.filter((element) => !cut.some((other) => other !== element && element.contains(other))).sort((a, b) => Number(hasOwnText(b)) - Number(hasOwnText(a)));
  }

  async function run(context) {
    const findings = [], checked = ['reflow'];
    const cut = newlyCut(context);
    checked.push('text-spacing');
    for (const element of cut.slice(0, FOUND_MAX)) findings.push({ rule: 'text-spacing', element, outcome: 'fail', details: [] });
    if (cut.length > FOUND_MAX) context.notes.push(detail('noteFindingsCapped', { count: FOUND_MAX }));
    const width = document.documentElement.clientWidth || innerWidth;
    const sideways = document.documentElement.scrollWidth > width + TOLERANCE;
    findings.push({ rule: 'reflow', element: null, outcome: 'review', details: sideways ? [detail('detailScrollsSideways', { width: Math.round(width) })] : [] });
    return { findings, checked };
  }

  common.register('text-spacing', { rules, run, newlyCut, SPACING });
})();
