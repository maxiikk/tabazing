// The Accessibility check's colour checks beyond axe-core's text contrast: whether the edges of text fields and drop-downs
// stand out from what is around them (WCAG 1.4.11 Non-text Contrast: 3:1, by their border or their own background), and the
// colour filters the panel's colour vision preview lays over the page (protanopia, deuteranopia, tritanopia: Machado, Oliveira
// and Fernandes 2009, full severity; achromatopsia: luminance only), in linear RGB as SVG's feColorMatrix takes them.
// (Text contrast, text over images and links told apart only by colour are axe-core's: color-contrast, link-in-text-block.)
(() => {
  const checks = globalThis.__tabazingAccessibilityChecks, common = checks.common;
  const { detail, parseColor, contrastRatio, backgroundOf, blend, hexOf } = common;
  const FIELDS = 'input:not([type]), input[type="text"], input[type="email"], input[type="password"], input[type="search"], input[type="tel"], input[type="url"], input[type="number"], '
    + 'input[type="date"], input[type="time"], input[type="datetime-local"], input[type="month"], input[type="week"], select, textarea, [role="textbox"], [role="combobox"], [role="searchbox"]';
  const FIELDS_MAX = 300;
  const NON_TEXT_CONTRAST = 3;

  const rules = {
    'non-text-contrast': { impact: 'moderate', criteria: ['1.4.11'], techniques: ['G207', 'G209'] },
  };

  const VISION = Object.freeze({
    protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
    deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.011820, 0.042940, 0.968881],
    tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.303900],
    achromatopsia: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
  });
  /** A 3×3 matrix as feColorMatrix's 4×5 values (alpha kept). */
  const matrixValues = (matrix) => [0, 1, 2].map((row) => `${matrix.slice(row * 3, row * 3 + 3).join(' ')} 0 0`).concat('0 0 0 1 0').join(' ');

  /**
   * How a field's edge stands out from what is around it: the best of its borders' and its own background's contrast with the
   * colour behind it ({ ratio, color, against }); null where that can't be told (an image behind it, no colours to read).
   */
  function edgeOf(field) {
    const style = getComputedStyle(field);
    const around = backgroundOf(field, { self: false });
    if (!around) return null;
    const candidates = [];
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      const width = parseFloat(style[`border${side}Width`]) || 0, color = parseColor(style[`border${side}Color`]);
      if (width >= 1 && style[`border${side}Style`] !== 'none' && style[`border${side}Style`] !== 'hidden' && color) candidates.push(blend(color, around));
    }
    const own = parseColor(style.backgroundColor);
    if (own && (!style.backgroundImage || style.backgroundImage === 'none')) candidates.push(blend(own, around));
    const shadow = String(style.boxShadow || '');
    const shadowColor = shadow && shadow !== 'none' ? parseColor((shadow.match(/rgba?\([^)]*\)|#[\da-f]{3,8}/i) || [])[0]) : null;
    if (shadowColor) candidates.push(blend(shadowColor, around));
    if (!candidates.length) return { ratio: 1, color: hexOf(around), against: hexOf(around) };
    const best = candidates.map((color) => ({ ratio: contrastRatio(color, around), color })).sort((a, b) => b.ratio - a.ratio)[0];
    return { ratio: best.ratio, color: hexOf(best.color), against: hexOf(around) };
  }

  async function run(context) {
    const findings = [];
    const fields = [...document.querySelectorAll(FIELDS)].filter((field) => !context.own(field) && !field.disabled && field.getAttribute('aria-disabled') !== 'true' && context.shown(field));
    if (fields.length > FIELDS_MAX) context.notes.push(detail('noteFieldsCapped', { count: FIELDS_MAX }));
    let looked = 0;
    for (const field of fields.slice(0, FIELDS_MAX)) {
      if (++looked % 50 === 0) { await context.pause(); if (context.cancelled()) break; }
      const edge = edgeOf(field);
      if (edge && edge.ratio < NON_TEXT_CONTRAST) findings.push({ rule: 'non-text-contrast', element: field, outcome: 'fail', details: [detail('detailEdgeContrast', { ratio: edge.ratio, expected: NON_TEXT_CONTRAST, color: edge.color, against: edge.against })] });
    }
    return { findings, checked: fields.length ? ['non-text-contrast'] : [] };
  }

  common.register('colors', { rules, run, edgeOf, VISION, matrixValues });
})();
