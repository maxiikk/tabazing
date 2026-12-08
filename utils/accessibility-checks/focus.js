// The Accessibility check's focus checks, on each element Tab reaches, focused in turn as the keyboard would (the browser
// scrolls it into view the same way): whether focusing it shows (WCAG 2.4.7 Focus Visible), whether what shows stands out
// from what is around it (1.4.11 Non-text Contrast, 2.4.13 Focus Appearance) and is thick enough (2.4.13), and whether a
// fixed or sticky bar (a header, a cookie banner) hides it wholly (2.4.11 Focus Not Obscured (Minimum)) or in part (2.4.12).
// Focus, the scroll of the window and of what scrolled inside it are put back afterwards.
(() => {
  const checks = globalThis.__tabazingAccessibilityChecks, common = checks.common;
  const { detail, parseColor, contrastRatio, backgroundOf, blend, hexOf } = common;
  const CHUNK = 20;
  const INDICATOR_CONTRAST = 3;
  const INDICATOR_THICKNESS = 2; // CSS pixels: Focus Appearance's minimum

  const rules = {
    'focus-visible': { impact: 'serious', criteria: ['2.4.7'], techniques: ['G149', 'G165', 'G195', 'C15', 'C40', 'C45', 'F55', 'F78'], act: ['oj04fd'] },
    'focus-indicator-contrast': { impact: 'serious', criteria: ['1.4.11', '2.4.13'], techniques: ['G195', 'C40', 'C41'] },
    'focus-appearance': { impact: 'minor', criteria: ['2.4.13'], techniques: ['C40', 'C41', 'G195'] },
    'focus-obscured': { impact: 'serious', criteria: ['2.4.11'], techniques: ['C43', 'F110'] },
    'focus-obscured-partly': { impact: 'minor', criteria: ['2.4.12'], techniques: ['C43'] },
  };

  // What focus can change about how an element looks (getComputedStyle's names).
  const PROPERTIES = ['outlineStyle', 'outlineWidth', 'outlineColor', 'outlineOffset', 'boxShadow', 'borderTopColor', 'borderBottomColor', 'borderTopWidth', 'borderBottomWidth',
    'borderTopStyle', 'backgroundColor', 'backgroundImage', 'color', 'textDecorationLine', 'transform', 'opacity', 'filter'];
  const PSEUDO_PROPERTIES = ['content', 'backgroundColor', 'borderTopColor', 'borderBottomColor', 'borderBottomWidth', 'boxShadow', 'outlineStyle', 'opacity', 'transform', 'width', 'height'];
  const read = (style, properties) => Object.fromEntries(properties.map((property) => [property, String(style[property] || '')]));
  /** How an element looks as far as focus can change it: itself, its ::before and ::after, its parent (focus-within). */
  function looks(element) {
    const parent = element.parentElement;
    const pseudo = (which) => { try { return read(getComputedStyle(element, which), PSEUDO_PROPERTIES); } catch { return {}; } };
    return { self: read(getComputedStyle(element), PROPERTIES), before: pseudo('::before'), after: pseudo('::after'), parent: parent ? read(getComputedStyle(parent), PROPERTIES) : {} };
  }
  const differs = (a, b) => Object.keys(a).some((key) => a[key] !== b[key]);
  const outlineShows = (style) => style.outlineStyle && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
  /** Whether focusing changed how it looks at all: an outline that shows, or anything else about it, its pseudo-elements or its parent. */
  function changed(resting, focused) {
    if (outlineShows(focused.self) && (resting.self.outlineStyle !== focused.self.outlineStyle || resting.self.outlineWidth !== focused.self.outlineWidth || resting.self.outlineColor !== focused.self.outlineColor)) return true;
    const self = Object.keys(focused.self).some((key) => !key.startsWith('outline') && resting.self[key] !== focused.self[key]);
    return self || differs(resting.before, focused.before) || differs(resting.after, focused.after) || differs(resting.parent, focused.parent);
  }
  const firstColor = (shadow) => { const match = String(shadow).match(/rgba?\([^)]*\)|#[\da-f]{3,8}/i); return match ? parseColor(match[0]) : null; };
  const lengths = (shadow) => (String(shadow).replace(/rgba?\([^)]*\)/g, '').match(/-?[\d.]+px/g) || []).map(parseFloat);
  /**
   * What the focus indicator is, where it can be told: { kind: 'outline' | 'shadow' | 'border' | 'background', color, against,
   * thickness } (the colour it is drawn in, the colour it is seen against, how thick it is); null for the browser's own ring
   * ('auto') or a change that can't be measured (text colour, an underline, a pseudo-element).
   */
  function indicatorOf(element, resting, focused) {
    const now = focused.self, was = resting.self;
    const outside = () => backgroundOf(element, { self: false }), inside = () => backgroundOf(element);
    if (outlineShows(now) && (now.outlineStyle !== was.outlineStyle || now.outlineWidth !== was.outlineWidth || now.outlineColor !== was.outlineColor)) {
      if (now.outlineStyle === 'auto') return null;
      return { kind: 'outline', color: parseColor(now.outlineColor), against: parseFloat(now.outlineOffset) < 0 ? inside() : outside(), thickness: parseFloat(now.outlineWidth) };
    }
    if (now.boxShadow !== was.boxShadow && now.boxShadow && now.boxShadow !== 'none') {
      const [, , blur = 0, spread = 0] = lengths(now.boxShadow);
      return { kind: 'shadow', color: firstColor(now.boxShadow), against: /\binset\b/.test(now.boxShadow) ? inside() : outside(), thickness: spread > 0 ? spread : blur / 2 };
    }
    if (now.borderTopColor !== was.borderTopColor || now.borderBottomColor !== was.borderBottomColor || now.borderTopWidth !== was.borderTopWidth || now.borderBottomWidth !== was.borderBottomWidth) {
      const bottom = now.borderBottomColor !== was.borderBottomColor || now.borderBottomWidth !== was.borderBottomWidth;
      return { kind: 'border', color: parseColor(bottom ? now.borderBottomColor : now.borderTopColor), against: parseColor(bottom ? was.borderBottomColor : was.borderTopColor), thickness: parseFloat(bottom ? now.borderBottomWidth : now.borderTopWidth) };
    }
    if (now.backgroundColor !== was.backgroundColor && now.backgroundImage === was.backgroundImage) {
      const under = outside();
      const after = parseColor(now.backgroundColor), before = parseColor(was.backgroundColor);
      if (!under || !after || !before) return null;
      return { kind: 'background', color: blend(after, under), against: blend(before, under), thickness: Infinity };
    }
    return null;
  }
  /** How the indicator measures: { ratio, thin }; null where it can't be told (a colour behind it from an image). */
  function measure(indicator) {
    if (!indicator || !indicator.color || !indicator.against || indicator.color.a === 0) return null;
    const color = indicator.color.a < 1 ? blend(indicator.color, indicator.against) : indicator.color;
    return { ratio: contrastRatio(color, indicator.against), thin: indicator.thickness < INDICATOR_THICKNESS, color: hexOf(color), against: hexOf(indicator.against) };
  }

  // ---------------------------------------------------------------- hidden behind bars
  const pinned = new WeakMap();
  /** The fixed or sticky element (the element itself or what holds it) that a point on the page hits, if any. */
  function pinnedOf(element) {
    if (pinned.has(element)) return pinned.get(element);
    let found = null;
    for (let node = element; node && node.nodeType === 1 && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      const position = getComputedStyle(node).position;
      if (position === 'fixed' || position === 'sticky') { found = node; break; }
    }
    pinned.set(element, found);
    return found;
  }
  /** How much of a focused element is hidden by something fixed or sticky drawn over it: 'all', 'part' or 'none' (five points tried), and by what. */
  function hiddenBy(element, context) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) return { amount: 'none', by: null };
    const left = Math.max(rect.left + 2, 1), right = Math.min(rect.right - 2, innerWidth - 1), top = Math.max(rect.top + 2, 1), bottom = Math.min(rect.bottom - 2, innerHeight - 1);
    const points = [[(left + right) / 2, (top + bottom) / 2], [left, top], [right, top], [left, bottom], [right, bottom]];
    let covered = 0, by = null;
    for (const [x, y] of points) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || hit === element || element.contains(hit) || hit.contains(element) || context.own(hit)) continue;
      const bar = pinnedOf(hit);
      if (!bar || bar.contains(element)) continue;
      covered++; by = bar;
    }
    return { amount: covered === points.length ? 'all' : covered ? 'part' : 'none', by };
  }

  // Where focus scrolls things inside the page, to put them back.
  function rememberScrolls(element, saved) {
    for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      if (!saved.has(node) && (node.scrollTop || node.scrollLeft || node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)) saved.set(node, [node.scrollTop, node.scrollLeft]);
    }
  }

  async function run(context) {
    const findings = [], unseen = [];
    const cssSelector = globalThis.__tabazingAccessibilityRules.cssSelector;
    const canHitTest = typeof document.elementFromPoint === 'function';
    const html = document.documentElement, hadStyle = html.hasAttribute('style'), smooth = html.style.getPropertyValue('scroll-behavior'), smoothPriority = html.style.getPropertyPriority('scroll-behavior');
    const saved = new Map();
    let looked = 0, measured = 0, placed = 0;
    await common.keepingPage(async () => {
      html.style.setProperty('scroll-behavior', 'auto', 'important');
      try {
        const items = context.tabbables;
        for (let i = 0; i < items.length; i++) {
          if (i % CHUNK === CHUNK - 1) { await context.pause(); if (context.cancelled()) break; if (context.timeUp()) { context.notes.push(detail('noteTimeUp')); break; } }
          const element = items[i];
          if (!element.isConnected) continue;
          rememberScrolls(element, saved);
          const resting = looks(element);
          try { element.focus({ focusVisible: true }); } catch { continue; }
          if (common.activeElement() !== element) continue;
          let visible = false;
          try { visible = element.matches(':focus-visible'); } catch { visible = true; }
          if (visible) {
            looked++;
            const focused = looks(element);
            if (!changed(resting, focused)) { unseen.push(element); findings.push({ rule: 'focus-visible', element, outcome: 'fail', details: [] }); }
            else {
              const indicator = measure(indicatorOf(element, resting, focused));
              if (indicator) {
                measured++;
                if (indicator.ratio < INDICATOR_CONTRAST) findings.push({ rule: 'focus-indicator-contrast', element, outcome: 'fail', details: [detail('detailIndicatorContrast', { ratio: indicator.ratio, expected: INDICATOR_CONTRAST, color: indicator.color, against: indicator.against })] });
                else if (indicator.thin) findings.push({ rule: 'focus-appearance', element, outcome: 'fail', details: [detail('detailIndicatorThin', { expected: INDICATOR_THICKNESS })] });
              }
            }
          }
          if (canHitTest) {
            placed++;
            const hidden = hiddenBy(element, context);
            if (hidden.amount !== 'none') findings.push({ rule: hidden.amount === 'all' ? 'focus-obscured' : 'focus-obscured-partly', element, outcome: 'fail', details: [detail('detailHiddenBy', { selector: cssSelector(hidden.by) })] });
          }
        }
      } finally {
        if (smooth) html.style.setProperty('scroll-behavior', smooth, smoothPriority); else html.style.removeProperty('scroll-behavior');
        if (!hadStyle && !html.getAttribute('style')) html.removeAttribute('style');
        for (const [node, [top, left]] of saved) { node.scrollTop = top; node.scrollLeft = left; }
      }
    });
    const checked = [];
    if (looked) checked.push('focus-visible');
    if (measured) checked.push('focus-indicator-contrast', 'focus-appearance');
    if (placed) checked.push('focus-obscured', 'focus-obscured-partly');
    return { findings, checked, unseen };
  }

  common.register('focus', { rules, run, looks, changed, indicatorOf, measure, hiddenBy });
})();
