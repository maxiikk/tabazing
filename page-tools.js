// The page tools in a page: the colour picker (a magnifier over a screenshot of the page, pixel by pixel), the inspector (an
// element's fonts and styles, its box), measuring (a ruler, the distances between two elements), screenshots (an area, an
// element, the visible page or the whole of it, copied or downloaded), hiding elements (uBlock's element zapper's way: until
// the page reloads), editing the page's text (designMode), the layout debugger (every box outlined, a column grid over the
// page, what sticks out sideways), the page's outline (its headings, words, links, images and what search engines read of it)
// and the QR codes found on it. Not a content script of every page: the background runs it in a page only when one of them is
// asked for (chrome.scripting.executeScript), then starts the tool (start({ tool, texts, ... })). Everything it shows is in a
// closed shadow root (the page's styles don't reach it, the page's scripts can't read it), above everything else; the page
// itself is left as it is (but for what is hidden or edited, and the layout's outlines while they are on). Esc closes it.
// Only the background can translate: it passes the texts in (background.js pageToolTexts). The screenshot comes from it too
// (tabs.captureVisibleTab, which a page can't take): the page's own pixels, read exactly, devicePixelRatio and all.
(() => {
  if (window.__tabazingPageTools) return; // (run again: the one already here is started again)
  const PAGE_TOOLS = 'tabazing:page-tools'; // keep in sync with MESSAGE.PAGE_TOOLS in utils/constants.js
  const ui = globalThis.__tabazingPageToolUi; // the page tools' look (utils/page-tool-ui.js)
  const arrowKeys = globalThis.__tabazingArrowKeys; // the arrows through the toolbar and the panels (utils/arrow-keys.js)
  const draggable = globalThis.__tabazingDraggable; // the toolbar and the cards moved by their grips (utils/draggable.js)
  const elementSelector = globalThis.__tabazingElementSelector; // a hidden element's selector, to keep it hidden (utils/element-selector.js)
  const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong', '-apple-system', 'blinkmacsystemfont']);
  const LOUPE_CELLS = 15, LOUPE_CELL = 10; // the magnifier: 15 × 15 pixels of the screen, 10 CSS pixels each
  const RECAPTURE_MILLISECONDS = 350; // after a scroll or a resize, the screenshot is taken again once it settles
  const CAPTURE_GAP_MILLISECONDS = 560; // Chrome takes about 2 screenshots a second (keep above LIMITS.CAPTURE_GAP_MILLISECONDS)
  const FULL_PAGE_MAX_PIXELS = 16384; // the tallest whole-page screenshot, in the screen's pixels (what a canvas can hold)
  const LAYOUT_GRID = 'layoutGrid'; // keep in sync with KEY.LAYOUT_GRID in utils/constants.js
  const LAYOUT_ELEMENTS_MAX = 6000; // the elements looked at for what sticks out sideways
  const escapeCss = (text) => (window.CSS && CSS.escape ? CSS.escape(text) : String(text).replace(/[^\w-]/g, '\\$&'));

  // ---------------------------------------------------------------- what is worked out (no page needed: tested on its own)
  /** The families of a CSS font-family value, unquoted, in order: '"Helvetica Neue", Arial, sans-serif' -> ['Helvetica Neue', 'Arial', 'sans-serif']. */
  function parseFontStack(value) {
    const families = [];
    let current = '', quote = '';
    for (const character of String(value || '')) {
      if (quote) { if (character === quote) quote = ''; else current += character; }
      else if (character === '"' || character === "'") quote = character;
      else if (character === ',') { families.push(current); current = ''; }
      else current += character;
    }
    families.push(current);
    return families.map((family) => family.trim().replace(/\s+/g, ' ')).filter(Boolean);
  }
  /**
   * The family of a stack the text is really shown in: the first the browser has, which sets a sample otherwise than the
   * generic fonts alone (WhatFont's way), or the first generic one. '' when none of them can be told. `measure(font)`: how
   * wide a sample is in that CSS font.
   */
  function renderedFont(stack, measure) {
    for (const family of parseFontStack(stack)) {
      if (GENERIC_FAMILIES.has(family.toLowerCase())) return family;
      const quoted = '"' + family.replace(/["\\]/g, '\\$&') + '"';
      if (['monospace', 'serif', 'sans-serif'].some((generic) => measure('72px ' + quoted + ', ' + generic) !== measure('72px ' + generic))) return family;
    }
    return '';
  }
  /** A CSS selector that finds just this element in its page: its id when that is unique, else the path down to it (its classes, which of its kind it is), as short as will do. */
  function cssSelector(element) {
    if (!element || element.nodeType !== 1) return '';
    const page = element.ownerDocument;
    const unique = (selector) => { try { return page.querySelectorAll(selector).length === 1; } catch { return false; } };
    if (element.id && unique('#' + escapeCss(element.id))) return '#' + escapeCss(element.id);
    const parts = [];
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      if (node !== element && node.id && unique('#' + escapeCss(node.id))) { parts.unshift('#' + escapeCss(node.id)); break; }
      const name = node.localName;
      if (name === 'html' || name === 'body') { parts.unshift(name); break; }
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
  /**
   * The distances between two boxes ({ left, top, right, bottom }), as lines to draw: { axis: 'x' (across, at height `at`) or
   * 'y' (down, at `at` across), from, to, length }. Apart: the gap between them; one over the other: how far in its edges are.
   */
  function distancesBetween(a, b) {
    const lines = [];
    const middle = (lowA, highA, lowB, highB) => { const low = Math.max(lowA, lowB), high = Math.min(highA, highB); return high > low ? (low + high) / 2 : (lowB + highB) / 2; };
    const add = (axis, from, to, at) => { if (to - from >= 0.5) lines.push({ axis, from, to, at, length: Math.round((to - from) * 100) / 100 }); };
    const across = middle(a.top, a.bottom, b.top, b.bottom), down = middle(a.left, a.right, b.left, b.right);
    if (b.left >= a.right) add('x', a.right, b.left, across);
    else if (a.left >= b.right) add('x', b.right, a.left, across);
    else { add('x', Math.min(a.left, b.left), Math.max(a.left, b.left), across); add('x', Math.min(a.right, b.right), Math.max(a.right, b.right), across); }
    if (b.top >= a.bottom) add('y', a.bottom, b.top, down);
    else if (a.top >= b.bottom) add('y', b.bottom, a.top, down);
    else { add('y', Math.min(a.top, b.top), Math.max(a.top, b.top), down); add('y', Math.min(a.bottom, b.bottom), Math.max(a.bottom, b.bottom), down); }
    return lines;
  }
  /** A length as it is shown: 12, 12.5, 0.33. */
  const pixels = (value) => String(Math.round(value * 100) / 100);
  /** A colour as '#RRGGBB' ('#RRGGBBAA' when see-through), from { r, g, b, a } (a 0–1). */
  const hexOf = ({ r, g, b, a = 1 }) => '#' + [r, g, b, ...(a < 1 ? [Math.round(a * 255)] : [])].map((value) => value.toString(16).padStart(2, '0')).join('').toUpperCase();
  const luminanceOf = ({ r, g, b }) => [r, g, b].map((value) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  /** The WCAG contrast ratio between two colours (1–21). */
  const contrastOf = (one, other) => { const [light, dark] = [luminanceOf(one), luminanceOf(other)].sort((x, y) => y - x); return (light + 0.05) / (dark + 0.05); };
  /** The CSS that sets an element's text as it is: what C copies. `values`: styleValues. */
  function stylesText(selector, values) {
    const lines = [
      ['font-family', values.fontFamily], ['font-size', values.fontSize], ['font-weight', values.fontWeight], ['line-height', values.lineHeight],
      ['letter-spacing', values.letterSpacing], ['color', values.color], ['background-color', values.background],
      ['width', values.width], ['height', values.height], ['padding', values.padding], ['margin', values.margin], ['border-radius', values.borderRadius],
    ].filter(([, value]) => value !== undefined && value !== '');
    return (selector || '*') + ' {\n' + lines.map(([name, value]) => '  ' + name + ': ' + value + ';\n').join('') + '}';
  }
  /**
   * The part of a screenshot (`width` × `height` pixels, `scale` of them per CSS pixel) a box of the page ({ left, top,
   * width, height }) is: { x, y, width, height } in its pixels, kept inside it; null when none of the box is on screen.
   */
  function cropBox(box, scale, width, height) {
    const left = Math.max(0, Math.floor(box.left * scale)), top = Math.max(0, Math.floor(box.top * scale));
    const right = Math.min(width, Math.ceil((box.left + box.width) * scale)), bottom = Math.min(height, Math.ceil((box.top + box.height) * scale));
    return right - left >= 1 && bottom - top >= 1 ? { x: left, y: top, width: right - left, height: bottom - top } : null;
  }
  /** How many words a text has, in any script (a word of Chinese or Thai too: the browser's own word breaking). */
  function countWords(text, lang) {
    const value = String(text || '');
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      let count = 0;
      try { for (const part of new Intl.Segmenter(lang || undefined, { granularity: 'word' }).segment(value)) if (part.isWordLike) count++; return count; } catch {}
    }
    return (value.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
  }
  /** Headings ({ level, text }) in order, each with `skipped`: it goes down more than one level from the one before (an h4 after an h2, a page starting at h2). */
  const markSkippedLevels = (headings) => headings.map((heading, i) => ({ ...heading, skipped: heading.level > (i ? headings[i - 1].level : 0) + 1 }));
  /** The headings as a Markdown list, nested as they are (the highest level at the left). */
  function outlineMarkdown(headings) {
    if (!headings.length) return '';
    const top = Math.min(...headings.map((heading) => heading.level));
    return headings.map((heading) => '  '.repeat(heading.level - top) + '- ' + heading.text).join('\n');
  }
  /**
   * The columns of a layout grid across a screen `viewportWidth` wide: `columns` of them, `gutter` apart, in a container at most
   * `width` wide (0: the whole screen), centred. [{ left, width }] in CSS pixels.
   */
  function gridColumns(viewportWidth, { columns = 12, gutter = 24, width = 0 } = {}) {
    const container = width > 0 ? Math.min(width, viewportWidth) : viewportWidth, count = Math.max(1, Math.round(columns));
    const space = Math.max(0, Math.min(gutter, container / count)), column = (container - space * (count - 1)) / count;
    if (column <= 0) return [];
    const start = (viewportWidth - container) / 2;
    return Array.from({ length: count }, (_, i) => ({ left: start + i * (column + space), width: column }));
  }
  /**
   * How far a box ({ left, right }) sticks out of a screen `viewportWidth` wide on the side a page scrolls to (the right; the
   * left on a right-to-left page), in whole CSS pixels (0: it doesn't).
   */
  const overflowBy = (box, viewportWidth, rtl = false) => Math.max(0, Math.floor(rtl ? -box.left : box.right - viewportWidth));
  /**
   * How a page `total` tall is pictured a screen (`viewport` tall) at a time, at most `limit` of it: [{ y: where it is scrolled
   * to, from, to: the part of the page taken from that screen }], top to bottom, nothing twice.
   */
  function pageSlices(total, viewport, limit = Infinity) {
    const height = Math.min(total, limit), slices = [];
    if (!(viewport > 0) || !(height > 0)) return slices;
    for (let from = 0; from < height; from += viewport) slices.push({ y: Math.max(0, Math.min(from, total - viewport)), from, to: Math.min(height, from + viewport) });
    return slices;
  }
  const TITLE_LENGTH = [30, 60], DESCRIPTION_LENGTH = [70, 160];
  /**
   * What search engines and shared links see of a page (`meta`: its title, description, canonical address, language, viewport,
   * robots directives, Open Graph title and image), each { key, value, length?, status: 'good' | 'warn' | 'bad' }.
   */
  function metaChecks({ title = '', description = '', canonical = '', lang = '', viewport = '', robots = '', openGraphTitle = '', openGraphImage = '' } = {}) {
    const length = (text) => [...text].length;
    const within = (text, [low, high]) => length(text) >= low && length(text) <= high;
    return [
      { key: 'title', value: title, length: length(title), status: !title ? 'bad' : within(title, TITLE_LENGTH) ? 'good' : 'warn' },
      { key: 'description', value: description, length: length(description), status: description && within(description, DESCRIPTION_LENGTH) ? 'good' : 'warn' },
      { key: 'canonical', value: canonical, status: canonical ? 'good' : 'warn' },
      { key: 'lang', value: lang, status: lang ? 'good' : 'bad' },
      { key: 'viewport', value: viewport, status: viewport ? 'good' : 'bad' },
      { key: 'robots', value: robots, status: /\b(noindex|none)\b/i.test(robots) ? 'warn' : 'good' },
      { key: 'openGraph', value: openGraphTitle, status: openGraphTitle && openGraphImage ? 'good' : 'warn' },
    ];
  }

  // ---------------------------------------------------------------- reading the page
  let colorCanvas = null;
  /** Any CSS colour (rgb(), oklch(), a name...) as { r, g, b, a }: drawn and read back, as the browser understands it. */
  function colorOf(css) {
    colorCanvas ||= document.createElement('canvas');
    colorCanvas.width = colorCanvas.height = 1;
    const context = colorCanvas.getContext('2d', { willReadFrequently: true });
    if (!context) return { r: 0, g: 0, b: 0, a: 0 };
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = '#000';
    context.fillStyle = css;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
    return { r, g, b, a: Math.round((alpha / 255) * 100) / 100 };
  }
  // The background the element's text is seen on: its own, else that of the first one around it that has one (white at last).
  function backgroundOf(element) {
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const color = colorOf(getComputedStyle(node).backgroundColor);
      if (color.a > 0) return color;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }
  let measureContext = null;
  const measureText = (font) => {
    measureContext ||= document.createElement('canvas').getContext('2d');
    if (!measureContext) return 0;
    measureContext.font = font;
    return measureContext.measureText('mmmmmmmmmmlli1WQ@#ŋж').width;
  };
  /** What the inspector shows of an element (and C copies). */
  function styleValues(element) {
    const style = getComputedStyle(element), box = element.getBoundingClientRect();
    const four = (prefix, suffix = '') => ['Top', 'Right', 'Bottom', 'Left'].map((side) => style[prefix + side + suffix]);
    const short = (values) => (values.every((value) => value === values[0]) ? values[0] : values.join(' '));
    const color = colorOf(style.color), background = backgroundOf(element);
    return {
      fontFamily: style.fontFamily, rendered: renderedFont(style.fontFamily, measureText), fontSize: style.fontSize, fontWeight: style.fontWeight,
      lineHeight: style.lineHeight, letterSpacing: style.letterSpacing, color: hexOf(color), background: hexOf(background),
      contrast: contrastOf(color, background), width: pixels(box.width) + 'px', height: pixels(box.height) + 'px',
      padding: short(four('padding')), margin: short(four('margin')), borderRadius: style.borderRadius === '0px' ? '' : style.borderRadius,
      margins: four('margin').map(parseFloat), borders: four('border', 'Width').map(parseFloat), paddings: four('padding').map(parseFloat),
    };
  }

  // ---------------------------------------------------------------- what it shows
  const STYLE = `
    .root { position: fixed; inset: 0; font: 13px/1.4 var(--font); color: var(--text); pointer-events: none; -webkit-font-smoothing: antialiased; }
    .glass { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; }
    .glass.picking { cursor: none; }
    .layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
    .toolbar { position: fixed; inset-block-start: 14px; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 6px; pointer-events: auto; transition: opacity .18s ease; }
    .tools { display: flex; align-items: center; gap: 2px; padding: 4px; }
    .tools .ui-grip { cursor: grab; }
    .tool { all: unset; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 10px; border-radius: var(--radius-control); color: var(--text); cursor: pointer; font-weight: 500; white-space: nowrap; transition: background-color var(--duration-short) var(--ease); }
    .tool:hover { background: var(--hover); }
    .tool:focus-visible { outline: 3px solid var(--focus); outline-offset: 1px; }
    .tool[aria-pressed="true"] { background: var(--accent); color: var(--accent-text); }
    .tool svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; flex: none; }
    .divider { width: 1px; align-self: stretch; margin: 4px 2px; background: var(--line); }
    .hint { padding: 3px 12px; border-radius: 999px; background: var(--surface); border: 1px solid var(--line); color: var(--muted); font-size: 12px; box-shadow: var(--shadow-small); max-width: min(640px, 92vw); text-align: center; }
    .box { position: fixed; border-style: solid; }
    .margin-box { border-color: rgba(246, 178, 107, .55); }
    .border-box { border-color: rgba(255, 229, 153, .75); }
    .padding-box { border-color: rgba(147, 196, 125, .6); }
    .content-box { background: rgba(111, 168, 220, .55); }
    .outline { position: fixed; outline: 1.5px solid #ff3d7f; outline-offset: -1px; }
    .outline.anchor { outline-color: var(--accent); outline-style: dashed; }
    .tooltip { position: fixed; min-width: 240px; max-width: 360px; padding: 10px 12px; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-card); box-shadow: var(--shadow); }
    .tooltip.pinned { border-color: var(--accent); }
    .heading { display: flex; justify-content: space-between; gap: 12px; margin-block-end: 8px; font-weight: 600; }
    .tag { color: #c2408f; font-family: var(--mono); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .dimensions { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .font { font-size: 20px; line-height: 1.2; margin-block-end: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .stack { color: var(--muted); font-size: 11px; margin-block-end: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rows { display: grid; grid-template-columns: auto 1fr; gap: 3px 12px; }
    .label { color: var(--muted); }
    .value { font-variant-numeric: tabular-nums; display: flex; align-items: center; gap: 6px; min-width: 0; }
    .swatch { width: 14px; height: 14px; border-radius: 4px; border: 1px solid var(--line); flex: none; }
    .grade { font-size: 10px; font-weight: 700; padding: 0 5px; border-radius: 4px; background: #1f9d55; color: #fff; }
    .grade.fail { background: #d64545; }
    .selector { margin-block-start: 8px; padding-block-start: 8px; border-block-start: 1px solid var(--line); font-family: var(--mono); font-size: 11px; color: var(--muted); word-break: break-all; }
    .guide { position: fixed; background: rgba(255, 61, 127, .7); }
    .guide.across { left: 0; right: 0; height: 1px; }
    .guide.down { top: 0; bottom: 0; width: 1px; }
    .position { position: fixed; padding: 2px 6px; border-radius: 6px; background: #ff3d7f; color: #fff; font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .ruler { position: fixed; border: 1px dashed #ff3d7f; background: rgba(255, 61, 127, .08); }
    .size { position: fixed; padding: 2px 7px; border-radius: 6px; background: #ff3d7f; color: #fff; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; transform: translate(-50%, -50%); }
    .distance { position: fixed; background: #ff3d7f; }
    .distance.x { height: 1px; }
    .distance.y { width: 1px; }
    .loupe { position: fixed; width: ${LOUPE_CELLS * LOUPE_CELL}px; height: ${LOUPE_CELLS * LOUPE_CELL}px; border-radius: 50%; overflow: hidden; box-shadow: 0 0 0 2px #fff, 0 0 0 3px rgba(0, 0, 0, .35), var(--shadow); transform: translate(-50%, -50%); }
    .loupe canvas { width: 100%; height: 100%; display: block; image-rendering: pixelated; }
    .reading { position: fixed; display: flex; align-items: center; gap: 6px; padding: 4px 9px 4px 5px; border-radius: 999px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow-small); font: 600 12px/1.2 var(--mono); transform: translateX(-50%); white-space: nowrap; }
    .reading .swatch { width: 16px; height: 16px; border-radius: 50%; }
    .codes { position: fixed; inset: 0; width: 100%; height: 100%; }
    .codes polygon { fill: color-mix(in srgb, var(--accent) 14%, transparent); stroke: var(--accent); stroke-width: 3; stroke-linejoin: round; }
    .codes text { fill: #fff; font: 700 13px var(--font); text-anchor: middle; dominant-baseline: central; }
    .codes circle { fill: var(--accent); }
    .card { position: fixed; inset-block-start: 16px; inset-inline-end: 16px; width: min(380px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow: auto; padding: 12px 14px 14px; pointer-events: auto; }
    .card-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-block-end: 8px; }
    .result { display: grid; grid-template-columns: auto 1fr; gap: 6px 10px; padding: 10px 0; border-block-start: 1px solid var(--line); }
    .number { width: 22px; height: 22px; border-radius: 50%; background: var(--accent); color: var(--accent-text); display: grid; place-items: center; font-weight: 700; font-size: 12px; }
    .text { font-family: var(--mono); font-size: 12px; white-space: pre-wrap; word-break: break-all; max-height: 8.5em; overflow: auto; }
    .text strong { color: var(--accent); }
    .actions { grid-column: 2; display: flex; gap: 6px; }
    .glass.off { pointer-events: none; }
    .glass.zapping { cursor: pointer; }
    .glass.dim { background: var(--scrim); cursor: default; }
    @media (max-width: 860px) { .tools .tool > span { display: none; } }
    .selection { position: fixed; outline: 1.5px solid #fff; box-shadow: 0 0 0 1px rgba(0, 0, 0, .55), 0 0 0 100vmax rgba(15, 23, 42, .42); }
    .outline.shoot { outline: 2px solid var(--accent); background: color-mix(in srgb, var(--accent) 8%, transparent); }
    .outline.zap { outline: 2px solid #e5484d; background: rgba(229, 72, 77, .16); }
    .outline.flash { outline: 3px solid var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); animation: flash 1.6s ease forwards; }
    @keyframes flash { 0%, 60% { opacity: 1; } 100% { opacity: 0; } }
    .size.accent { background: var(--accent); color: var(--accent-text); }
    .label-tag { position: fixed; padding: 2px 7px; border-radius: 6px; background: #e5484d; color: #fff; font: 600 11px/1.5 var(--mono); white-space: nowrap; max-width: min(420px, 80vw); overflow: hidden; text-overflow: ellipsis; }
    .panel { display: flex; align-items: center; gap: 6px; padding-block: 4px; padding-inline: 12px 4px; background: var(--surface); border: 1px solid var(--line); border-radius: 999px; box-shadow: var(--shadow); }
    .count { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; }
    .badge { min-width: 22px; padding: 1px 7px; border-radius: 999px; background: #e5484d; color: #fff; font-weight: 700; text-align: center; font-variant-numeric: tabular-nums; }
    .badge.none { background: var(--line); color: var(--muted); }
    .panel .action { border-radius: 999px; }
    .card.center { inset-block-start: 50%; inset-inline-end: auto; left: 50%; translate: -50% -50%; width: min(640px, calc(100vw - 32px)); display: flex; flex-direction: column; gap: 10px; }
    .card.center .card-heading { margin: 0; }
    .meta { color: var(--muted); font-weight: 500; font-size: 12px; font-variant-numeric: tabular-nums; margin-inline-start: auto; }
    .preview { display: grid; place-items: center; min-height: 80px; overflow: hidden; border-radius: var(--radius-card); border: 1px solid var(--line); background: repeating-conic-gradient(#e7e9ee 0 25%, #fff 0 50%) 0 0 / 16px 16px; }
    .preview canvas { display: block; max-width: 100%; max-height: min(56vh, 520px); width: auto; height: auto; }
    .buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
    .stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-block-end: 12px; }
    .stat { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 8px 10px; border-radius: 10px; background: var(--raised); }
    .stat-value { font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .stat-label { color: var(--muted); font-size: 11px; line-height: 1.25; }
    .stat.warn .stat-value { color: #d64545; }
    .section-title { margin: 0 0 6px; color: var(--muted); font-size: 11px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; }
    .headings { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1px; }
    .heading-link { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100%; padding-block: 5px; padding-inline-end: 8px; border-radius: 8px; cursor: pointer; }
    .heading-link:hover { background: var(--hover); }
    .heading-link:focus-visible { outline: 3px solid var(--focus); outline-offset: -3px; }
    .level { flex: none; min-width: 24px; padding: 1px 4px; border-radius: 5px; background: var(--accent-soft); color: var(--accent); font: 700 10px/1.5 var(--mono); text-align: center; }
    .heading-link.skipped .level { background: rgba(214, 69, 69, .16); color: #d64545; }
    .heading-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .skip { flex: none; color: #d64545; font-weight: 700; }
    .empty { color: var(--muted); padding: 4px 0; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .card-footer { display: flex; justify-content: flex-end; gap: 6px; margin-block-start: 10px; padding-block-start: 10px; border-block-start: 1px solid var(--line); }
    @media (prefers-reduced-motion: reduce) { .outline.flash { animation: none; } }
    @media (prefers-reduced-motion: reduce) { .toolbar { transition: none; } }
    .keep { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; cursor: pointer; white-space: nowrap; }
    .scope.ui-segmented { padding: 2px; }
    .scope .ui-segment { height: 24px; font-size: 12px; white-space: nowrap; }
    .card-heading .ui-grip { margin-inline-start: -6px; }
    .card-heading .grow { flex: 1; min-width: 0; }
    .panel.wide { flex-wrap: wrap; justify-content: center; border-radius: 14px; max-width: min(760px, 94vw); padding: 4px 6px; }
    .field { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-size: 12px; }
    .field input { all: unset; box-sizing: border-box; width: 58px; height: 26px; padding: 0 6px; border: 1px solid var(--line); border-radius: var(--radius-small); color: var(--text); background: var(--raised); font-variant-numeric: tabular-nums; text-align: end; cursor: text; }
    .field input:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--focus); }
    .field input:disabled { opacity: .45; }
    .grid-column { position: fixed; top: 0; bottom: 0; background: rgba(255, 61, 127, .09); border-inline: 1px solid rgba(255, 61, 127, .3); }
    .outline.overflow { outline: 2px dashed #e5484d; background: rgba(229, 72, 77, .1); }
    .outline.overflow.current { outline: 3px solid #e5484d; background: rgba(229, 72, 77, .18); }
    .model { position: relative; display: grid; grid-template: auto 1fr auto / auto 1fr auto; align-items: center; justify-items: center; gap: 0 4px; padding: 1px 4px; border: 1px dashed rgba(127, 127, 127, .6); border-radius: 4px; direction: ltr; font: 10px/1.45 ui-monospace, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
    .model > .top { grid-area: 1 / 2; } .model > .left { grid-area: 2 / 1; } .model > .inner { grid-area: 2 / 2; justify-self: stretch; } .model > .right { grid-area: 2 / 3; } .model > .bottom { grid-area: 3 / 2; }
    .model-name { position: absolute; top: 1px; left: 4px; color: var(--muted); font: 9px/1.45 system-ui, sans-serif; }
    .model.margin { margin-block-start: 8px; background: rgba(246, 178, 107, .2); }
    .model.border { background: rgba(255, 229, 153, .3); border-style: solid; }
    .model.padding { background: rgba(147, 196, 125, .26); }
    .model.content { display: block; padding: 3px 8px; background: rgba(111, 168, 220, .34); border-style: solid; text-align: center; }
    .search { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; align-items: center; gap: 4px 8px; margin-block: 2px 12px; font-size: 12px; }
    .search-value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
    .search-value.missing { color: var(--muted); font-style: italic; }
    .search-length { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #1f9d55; }
    .dot.warn { background: #e0a100; }
    .dot.bad { background: #d64545; }
  `;
  const ICONS = {
    inspect: 'M4 4l7 17 2.5-7.5L21 11z',
    measure: 'M3 17l14-14 4 4-14 14zM7 13l2 2M10 10l2 2M13 7l2 2',
    color: 'M15 4l5 5-2 2-1-1-8 8H6v-3l8-8-1-1zM4 20l2-2',
    eyedropper: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8v8M8 12h8',
    screenshot: 'M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M9 12h6M12 9v6',
    hide: 'M3 3l18 18M10.6 6.1A9.6 9.6 0 0112 6c5 0 8.5 4.2 9.5 6-.5.9-1.5 2.3-2.9 3.5M6.6 7.6C4.6 8.9 3.2 10.8 2.5 12c1 1.8 4.5 6 9.5 6 1.6 0 3-.4 4.3-1.1M9.9 10a3 3 0 004.1 4.1',
    edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
    copy: 'M9 9h10v10H9zM5 15V5h10',
    download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
    undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',
    restore: 'M2.5 12c1-1.8 4.5-6 9.5-6s8.5 4.2 9.5 6c-1 1.8-4.5 6-9.5 6s-8.5-4.2-9.5-6zM12 9a3 3 0 100 6 3 3 0 000-6z',
    markdown: 'M3 6h18v12H3zM6 15V9l2.5 3L11 9v6M16 9v6M14 13l2 2 2-2',
    layout: 'M4 4h16v16H4zM4 9h16M9 9v11',
    outlines: 'M3 3h18v18H3zM7 7h10v10H7z',
    grid: 'M4 4v16M9 4v16M15 4v16M20 4v16',
    next: 'M5 12h14M13 6l6 6-6 6',
    page: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7',
    visible: 'M3 5h18v12H3zM8 21h8M12 17v4',
    close: 'M6 6l12 12M18 6L6 18',
  };
  const SVG = 'http://www.w3.org/2000/svg';
  function icon(name) {
    const svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }
  function makeElement(tag, className, text, testid) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = text;
    if (testid) element.dataset.testid = testid;
    return element;
  }
  const place = (element, { left, top, width, height }) => Object.assign(element.style, {
    left: left + 'px', top: top + 'px', ...(width === undefined ? {} : { width: Math.max(0, width) + 'px' }), ...(height === undefined ? {} : { height: Math.max(0, height) + 'px' }),
  });

  let state = null;

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    (document.body || document.documentElement).append(area);
    area.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch {}
    area.remove();
    return copied;
  }
  function toast(text) {
    if (!state) return;
    state.toast?.remove();
    const note = makeElement('div', 'toast ui-toast', text, 'page-tools-toast');
    note.setAttribute('role', 'status');
    state.root.append(note);
    state.toast = note;
    setTimeout(() => { if (note.isConnected) note.remove(); }, 2200);
  }
  const send = (message) => chrome.runtime.sendMessage({ type: PAGE_TOOLS, ...message });
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  // The element under a point of the page (never the tools' own).
  const elementAt = (x, y) => (document.elementsFromPoint(x, y) || []).find((element) => element !== state.host) || null;

  // ---------------------------------------------------------------- the toolbar
  function buildToolbar() {
    const { texts } = state;
    const toolbar = makeElement('div', 'toolbar', null, 'page-tools-toolbar');
    const tools = makeElement('div', 'tools ui-bar', null, 'page-tools-modes');
    tools.setAttribute('role', 'toolbar');
    const modeButton = (mode, label, keys = '') => {
      const button = makeElement('button', 'tool', null, 'page-tools-mode');
      button.type = 'button';
      button.dataset.mode = mode;
      button.title = keys ? label + '\n' + keys : label;
      button.setAttribute('aria-label', label); // (its words are left out in a narrow window)
      if (keys) button.setAttribute('aria-description', keys);
      button.append(icon(mode), makeElement('span', '', label));
      button.addEventListener('click', (event) => { event.stopPropagation(); setMode(mode); });
      return button;
    };
    const grip = draggable.grip('page-tools-grip', { label: texts.move, tip: texts.moveTip });
    tools.append(grip, modeButton('inspect', texts.inspect), modeButton('measure', texts.measure), modeButton('color', texts.color),
      modeButton('screenshot', texts.screenshot), modeButton('hide', texts.hide, texts.hideKeys), modeButton('edit', texts.edit), modeButton('layout', texts.layout));
    if (typeof window.EyeDropper === 'function') {
      const native = makeElement('button', 'tool', null, 'page-tools-eyedropper');
      native.type = 'button';
      native.title = texts.eyedropper;
      native.setAttribute('aria-label', texts.eyedropper);
      native.append(icon('eyedropper'));
      native.addEventListener('click', (event) => { event.stopPropagation(); nativePick(); });
      tools.append(native);
    }
    tools.append(makeElement('span', 'divider'));
    const close = makeElement('button', 'tool', null, 'page-tools-close');
    close.type = 'button';
    close.title = texts.close;
    close.setAttribute('aria-label', texts.close);
    close.append(icon('close'));
    close.addEventListener('click', (event) => { event.stopPropagation(); stop(); });
    tools.append(close);
    const hint = makeElement('div', 'hint', '', 'page-tools-hint');
    hint.setAttribute('aria-live', 'polite');
    toolbar.append(tools, hint, buildHiddenPanel(), buildShotPanel(), buildLayoutPanel());
    arrowKeys.rovingFocus(tools, { items: ':scope > :not(.ui-grip)', keyOf: (button) => button.dataset.mode || button.dataset.testid, current: (buttons) => buttons.find((button) => button.getAttribute('aria-pressed') === 'true') });
    arrowKeys.rovingFocus(state.hiddenPanel.panel, { items: ':scope > button' });
    arrowKeys.rovingFocus(state.hiddenPanel.scope, { items: 'button' });
    arrowKeys.rovingFocus(state.shotPanel, { items: 'button' });
    arrowKeys.rovingFocus(state.layoutPanel.panel, { items: '[aria-pressed]' });
    state.toolbar = toolbar;
    state.hint = hint;
    state.root.append(toolbar);
    state.toolbarDrag = draggable.makeDraggable(toolbar, { handle: tools, grip, kind: 'page-tools-toolbar' });
  }
  // Screenshots: what is on screen, or the whole page (under the hint, while taking one).
  function buildShotPanel() {
    const { texts } = state;
    const panel = makeElement('div', 'panel', null, 'page-tools-shot-panel');
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', texts.screenshot);
    panel.hidden = true;
    panel.append(actionButton('visible', texts.visibleArea, () => shoot(null), 'page-tools-shot-visible', { keys: 'Enter' }),
      actionButton('page', texts.fullPage, shootFullPage, 'page-tools-shot-full', { keys: 'F' }));
    state.shotPanel = panel;
    return panel;
  }
  // The layout debugger: outlines and the grid turned on and off, the grid's columns, gutter and width, what sticks out.
  function buildLayoutPanel() {
    const { texts } = state;
    const panel = makeElement('div', 'panel wide', null, 'page-tools-layout-panel');
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', texts.layout);
    panel.hidden = true;
    const toggle = (name, label, run, testid, keys) => {
      const button = actionButton(name, label, run, testid, { keys });
      button.setAttribute('aria-pressed', 'false');
      return button;
    };
    const outlines = toggle('outlines', texts.layoutOutlines, () => setLayout({ outlines: !state.layout.outlines }), 'page-tools-layout-outlines', 'O');
    const grid = toggle('grid', texts.layoutGrid, () => setLayout({ grid: !state.layout.grid }), 'page-tools-layout-grid', 'G');
    const field = (label, key, testid, minimum, maximum) => {
      const wrapper = makeElement('label', 'field', null, testid + '-field'), input = makeElement('input', '', null, testid);
      input.type = 'number';
      input.min = String(minimum);
      input.max = String(maximum);
      input.inputMode = 'numeric';
      input.addEventListener('input', () => {
        const value = Number(input.value);
        if (Number.isFinite(value) && value >= minimum && value <= maximum) setLayout({ settings: { ...state.layout.settings, [key]: Math.round(value) } });
      });
      wrapper.append(makeElement('span', '', label, testid + '-label'), input);
      return { wrapper, input };
    };
    const columns = field(texts.layoutColumns, 'columns', 'page-tools-layout-columns', 1, 24);
    const gutter = field(texts.layoutGutter, 'gutter', 'page-tools-layout-gutter', 0, 200);
    const width = field(texts.layoutWidth, 'width', 'page-tools-layout-width', 0, 4000);
    width.input.title = texts.layoutWidthHint;
    const count = makeElement('span', 'count', null, 'page-tools-layout-overflow');
    count.setAttribute('role', 'status');
    const badge = makeElement('span', 'badge', '0', 'page-tools-layout-overflow-number'), status = makeElement('span', '', '', 'page-tools-layout-overflow-text');
    count.append(badge, status);
    const next = actionButton('next', texts.layoutNext, nextOverflow, 'page-tools-layout-next', { keys: 'N' });
    panel.append(outlines, grid, columns.wrapper, gutter.wrapper, width.wrapper, makeElement('span', 'divider', null, 'page-tools-layout-divider'), count, next);
    state.layoutPanel = { panel, outlines, grid, columns: columns.input, gutter: gutter.input, width: width.input, badge, status, next };
    return panel;
  }
  // Hiding: how many are hidden, Undo, Show all again (under the hint, while hiding).
  function buildHiddenPanel() {
    const { texts } = state;
    const panel = makeElement('div', 'panel wide', null, 'page-tools-hidden-panel');
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', texts.hide);
    panel.hidden = true;
    const count = makeElement('span', 'count', null, 'page-tools-hidden-count');
    count.setAttribute('role', 'status');
    const badge = makeElement('span', 'badge none', '0', 'page-tools-hidden-number');
    count.append(makeElement('span', '', texts.hiddenLabel, 'page-tools-hidden-label'), badge);
    const panelButton = (name, label, run, testid, keys) => {
      const button = makeElement('button', 'action ui-button ui-small', null, testid);
      button.type = 'button';
      button.append(icon(name), makeElement('span', '', label));
      if (keys) button.setAttribute('aria-keyshortcuts', keys);
      button.addEventListener('click', (event) => { event.stopPropagation(); run(); });
      return button;
    };
    const undo = panelButton('undo', texts.undo, undoHide, 'page-tools-undo', 'Control+Z');
    const restore = panelButton('restore', texts.showAll, restoreHidden, 'page-tools-show-all');
    // Kept hidden after a reload (a setting), for the site or this page only.
    const keep = makeElement('label', 'keep', null, 'page-tools-keep-hidden-label');
    keep.title = texts.keepHiddenTip || '';
    const keepSwitch = makeElement('input', 'ui-switch', null, 'page-tools-keep-hidden');
    keepSwitch.type = 'checkbox';
    keepSwitch.setAttribute('role', 'switch');
    keepSwitch.checked = state.keepHidden;
    keepSwitch.addEventListener('change', () => {
      state.keepHidden = keepSwitch.checked;
      send({ action: 'hidden-settings', keepHidden: state.keepHidden }).catch(() => {});
      showHiddenCount();
    });
    keep.append(keepSwitch, makeElement('span', '', texts.keepHidden, 'page-tools-keep-hidden-text'));
    const scope = makeElement('div', 'scope ui-segmented', null, 'page-tools-hide-scope-group');
    scope.setAttribute('role', 'radiogroup');
    scope.setAttribute('aria-label', texts.hideScope);
    const scopeButtons = ['site', 'page'].map((value) => {
      const button = makeElement('button', 'ui-segment', value === 'site' ? texts.hideSite : texts.hidePage, 'page-tools-hide-scope');
      button.type = 'button';
      button.dataset.scope = value;
      button.setAttribute('role', 'radio');
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        state.hideScope = value;
        send({ action: 'hidden-settings', hideScope: value }).catch(() => {});
        showHiddenCount();
      });
      return button;
    });
    scope.append(...scopeButtons);
    keep.hidden = !state.canKeep;
    panel.append(count, undo, restore, keep, scope);
    state.hiddenPanel = { panel, badge, undo, restore, keep, keepSwitch, scope, scopeButtons };
    return panel;
  }

  // ---------------------------------------------------------------- the modes
  function setMode(mode) {
    if (!state) return;
    if (state.mode === 'edit' && mode !== 'edit') stopEditing();
    state.mode = mode;
    state.pinned = null;
    state.hovered = null;
    state.ruler = null;
    state.anchor = null;
    state.drag = null;
    state.widen = 0;
    clearLayer();
    closeShot();
    for (const button of state.toolbar.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    arrowKeys.refresh(state.toolbar.querySelector('[data-mode]').parentElement);
    const { texts } = state;
    state.hint.textContent = { inspect: texts.inspectHint, measure: texts.measureHint, color: texts.colorHint, screenshot: texts.screenshotHint, edit: texts.editHint, layout: texts.layoutHint }[mode] || '';
    state.hint.hidden = !state.hint.textContent;
    state.glass.classList.toggle('picking', mode === 'color');
    state.glass.classList.toggle('zapping', mode === 'hide');
    state.glass.classList.toggle('off', mode === 'edit' || mode === 'layout');
    state.hiddenPanel.panel.hidden = mode !== 'hide';
    state.shotPanel.hidden = mode !== 'screenshot';
    state.layoutPanel.panel.hidden = mode !== 'layout';
    showHiddenCount();
    if (mode === 'layout') startLayout();
    else stopLayout();
    if (mode === 'color') startPicking();
    else if (mode === 'edit') startEditing();
    else if (state.last) hover(state.last.x, state.last.y, false);
  }
  function clearLayer() {
    state.layer.replaceChildren();
  }
  function drawBoxModel(element, values) {
    const box = element.getBoundingClientRect();
    const [marginTop, marginRight, marginBottom, marginLeft] = values.margins.map((value) => Math.max(0, value || 0));
    const [borderTop, borderRight, borderBottom, borderLeft] = values.borders.map((value) => value || 0);
    const [paddingTop, paddingRight, paddingBottom, paddingLeft] = values.paddings.map((value) => value || 0);
    const frame = (className, left, top, width, height, widths) => {
      const part = makeElement('div', 'box ' + className, null, 'page-tools-box');
      place(part, { left, top, width, height });
      part.style.borderWidth = widths.map((value) => value + 'px').join(' ');
      state.layer.append(part);
    };
    frame('margin-box', box.left - marginLeft, box.top - marginTop, box.width + marginLeft + marginRight, box.height + marginTop + marginBottom, [marginTop, marginRight, marginBottom, marginLeft]);
    frame('border-box', box.left, box.top, box.width, box.height, [borderTop, borderRight, borderBottom, borderLeft]);
    frame('padding-box', box.left + borderLeft, box.top + borderTop, box.width - borderLeft - borderRight, box.height - borderTop - borderBottom, [paddingTop, paddingRight, paddingBottom, paddingLeft]);
    frame('content-box', box.left + borderLeft + paddingLeft, box.top + borderTop + paddingTop, box.width - borderLeft - borderRight - paddingLeft - paddingRight, box.height - borderTop - borderBottom - paddingTop - paddingBottom, [0, 0, 0, 0]);
  }
  function drawOutline(element, anchor = false) {
    const box = element.getBoundingClientRect(), outline = makeElement('div', 'outline' + (anchor ? ' anchor' : ''), null, 'page-tools-outline');
    place(outline, box);
    state.layer.append(outline);
    return box;
  }
  function drawDistances(from, to) {
    const a = drawOutline(from, true), b = drawOutline(to);
    for (const line of distancesBetween(a, b)) {
      const bar = makeElement('div', 'distance ' + line.axis, null, 'page-tools-distance');
      place(bar, line.axis === 'x' ? { left: line.from, top: line.at, width: line.to - line.from } : { left: line.at, top: line.from, height: line.to - line.from });
      const label = makeElement('div', 'size', pixels(line.length), 'page-tools-distance-label');
      place(label, line.axis === 'x' ? { left: (line.from + line.to) / 2, top: line.at - 12 } : { left: line.at + 22, top: (line.from + line.to) / 2 });
      state.layer.append(bar, label);
    }
  }
  // The element's margin, border, padding and content in numbers, one inside the other (the browser's developer tools' way).
  function boxModelDiagram(values) {
    const { texts } = state, number = (value) => (Number.isFinite(value) && value !== 0 ? pixels(value) : '–');
    const side = (where, value) => makeElement('span', where, number(value), 'page-tools-model-value');
    const layer = (kind, name, [top, right, bottom, left], inner) => {
      const box = makeElement('div', 'model ' + kind, null, 'page-tools-model-' + kind);
      inner.classList.add('inner');
      box.append(makeElement('span', 'model-name', name, 'page-tools-model-name'), side('top', top), side('left', left), inner, side('right', right), side('bottom', bottom));
      return box;
    };
    const across = (sides) => (sides[1] || 0) + (sides[3] || 0), down = (sides) => (sides[0] || 0) + (sides[2] || 0);
    const width = Math.max(0, parseFloat(values.width) - across(values.borders) - across(values.paddings));
    const height = Math.max(0, parseFloat(values.height) - down(values.borders) - down(values.paddings));
    const content = makeElement('div', 'model content', pixels(width) + ' × ' + pixels(height), 'page-tools-model-content');
    const diagram = layer('margin', texts.margin, values.margins, layer('border', texts.border, values.borders, layer('padding', texts.padding, values.paddings, content)));
    diagram.setAttribute('aria-hidden', 'true'); // (the numbers alone say little read out; the rows above say the size)
    return diagram;
  }
  function tooltipFor(element, values) {
    const { texts } = state, tip = makeElement('div', 'tooltip' + (state.pinned ? ' pinned' : ''), null, 'page-tools-tooltip');
    const heading = makeElement('div', 'heading', null, 'page-tools-tooltip-heading');
    const classes = [...element.classList].slice(0, 2).map((className) => '.' + className).join('');
    heading.append(makeElement('span', 'tag', element.localName + classes, 'page-tools-tag'), makeElement('span', 'dimensions', values.width.replace('px', '') + ' × ' + values.height.replace('px', ''), 'page-tools-dimensions'));
    const shown = values.rendered || parseFontStack(values.fontFamily)[0] || '';
    const font = makeElement('div', 'font', shown, 'page-tools-font');
    font.style.fontFamily = values.fontFamily;
    font.style.fontWeight = values.fontWeight;
    const rows = makeElement('div', 'rows', null, 'page-tools-rows');
    const row = (label, ...value) => {
      const cell = makeElement('span', 'value', null, 'page-tools-value');
      cell.append(...value.map((part) => (typeof part === 'string' ? document.createTextNode(part) : part)));
      rows.append(makeElement('span', 'label', label, 'page-tools-label'), cell);
    };
    const swatch = (color) => { const square = makeElement('span', 'swatch', null, 'page-tools-swatch'); square.style.background = color; return square; };
    const grade = (pass, text) => makeElement('span', 'grade' + (pass ? '' : ' fail'), text, 'page-tools-grade');
    row(texts.size, values.fontSize);
    row(texts.weight, values.fontWeight);
    row(texts.lineHeight, values.lineHeight);
    row(texts.letterSpacing, values.letterSpacing);
    row(texts.textColor, swatch(values.color), values.color);
    row(texts.background, swatch(values.background), values.background);
    const large = parseFloat(values.fontSize) >= 24 || (parseFloat(values.fontSize) >= 18.66 && Number(values.fontWeight) >= 700);
    row(texts.contrast, pixels(values.contrast) + ':1', grade(values.contrast >= (large ? 3 : 4.5), 'AA'), grade(values.contrast >= (large ? 4.5 : 7), 'AAA'));
    tip.append(heading, font);
    if (shown !== values.fontFamily) tip.append(makeElement('div', 'stack', values.fontFamily, 'page-tools-stack'));
    tip.append(rows, boxModelDiagram(values), makeElement('div', 'selector', cssSelector(element), 'page-tools-selector'));
    state.layer.append(tip);
    // Below the element, or above it, or beside the pointer: on screen.
    const box = element.getBoundingClientRect(), size = tip.getBoundingClientRect(), gap = 10;
    let top = box.bottom + gap;
    if (top + size.height > innerHeight - 8) top = box.top - size.height - gap;
    if (top < 8) top = Math.min(innerHeight - size.height - 8, (state.last ? state.last.y : 0) + 20);
    const left = Math.min(Math.max(8, box.left), innerWidth - size.width - 8);
    place(tip, { left, top: Math.max(8, top) });
  }
  // The pointer is at (x, y): what is under it is shown, as the mode wants.
  function hover(x, y, altKey) {
    if (!state || !['inspect', 'measure', 'screenshot', 'hide'].includes(state.mode) || state.shotCard) return;
    state.last = { x, y, altKey };
    const element = elementAt(x, y);
    if (element !== state.hovered) state.widen = 0;
    state.hovered = element;
    clearLayer();
    if (state.mode === 'screenshot') return drawShotTarget(element);
    if (state.mode === 'hide') return drawHideTarget();
    if (state.mode === 'measure') {
      if (state.ruler) drawRuler();
      else if (element) drawOutline(element);
      const across = makeElement('div', 'guide across', null, 'page-tools-guide'), down = makeElement('div', 'guide down', null, 'page-tools-guide');
      across.style.top = y + 'px';
      down.style.left = x + 'px';
      const position = makeElement('div', 'position', Math.round(x) + ', ' + Math.round(y), 'page-tools-position');
      place(position, { left: Math.min(x + 10, innerWidth - 80), top: y + 10 > innerHeight - 30 ? y - 28 : y + 10 });
      state.layer.append(across, down, position);
    }
    const anchor = state.pinned || (altKey ? state.anchor : null);
    if (anchor && element && anchor !== element && (altKey || state.mode === 'inspect')) {
      if (state.mode === 'inspect') { const values = styleValues(anchor); drawBoxModel(anchor, values); tooltipFor(anchor, values); }
      if (altKey || state.mode === 'measure') drawDistances(anchor, element);
      else drawOutline(element);
      return;
    }
    if (state.mode === 'inspect' && (state.pinned || element)) {
      const shown = state.pinned || element, values = styleValues(shown);
      drawBoxModel(shown, values);
      tooltipFor(shown, values);
    }
  }
  function drawRuler() {
    const { x, y, width, height } = state.ruler;
    const ruler = makeElement('div', 'ruler', null, 'page-tools-ruler');
    place(ruler, { left: x, top: y, width, height });
    const label = makeElement('div', 'size', Math.round(width) + ' × ' + Math.round(height), 'page-tools-ruler-size');
    place(label, { left: x + width / 2, top: height > 30 ? y + height / 2 : y + height + 16 });
    state.layer.append(ruler, label);
  }

  // ---------------------------------------------------------------- the colour picker
  // The page as it is on screen (the tools hidden), its pixels read: { bitmap, data, width, height, scale: screen pixels per
  // CSS pixel } (`pixels: false`: the picture alone, no data).
  async function capture({ pixels = true } = {}) {
    state.host.style.visibility = 'hidden';
    await nextFrame();
    await nextFrame();
    let bitmap = null;
    try { bitmap = await grabScreen(); } finally { if (state) state.host.style.visibility = ''; }
    if (!state) { bitmap?.close?.(); return null; }
    if (!bitmap) { toast(state.texts.captureFailed); return null; }
    if (!pixels) return { bitmap, data: null, width: bitmap.width, height: bitmap.height, scale: bitmap.width / innerWidth };
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    return { bitmap, data: context.getImageData(0, 0, bitmap.width, bitmap.height).data, width: bitmap.width, height: bitmap.height, scale: bitmap.width / innerWidth };
  }
  // The screen as the background pictures it, an ImageBitmap (null when it couldn't).
  async function grabScreen() {
    let answer = null;
    try { answer = await send({ action: 'capture' }); } catch {}
    if (!answer || typeof answer.image !== 'string') return null;
    // (decoded here, not loaded as an address: a page's rules on pictures can't stop it)
    const binary = atob(answer.image.slice(answer.image.indexOf(',') + 1)), bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    try { return await createImageBitmap(new Blob([bytes], { type: 'image/png' })); } catch { return null; }
  }
  async function startPicking() {
    clearLayer();
    const shot = await capture();
    if (!state || state.mode !== 'color' || !shot) return;
    state.shot = shot;
    const loupe = makeElement('div', 'loupe', null, 'page-tools-loupe'), canvas = makeElement('canvas', '', null, 'page-tools-loupe-canvas');
    const side = LOUPE_CELLS * LOUPE_CELL, ratio = window.devicePixelRatio || 1;
    canvas.width = canvas.height = Math.round(side * ratio);
    loupe.append(canvas);
    const reading = makeElement('div', 'reading', null, 'page-tools-reading');
    const swatch = makeElement('span', 'swatch', null, 'page-tools-reading-swatch'), hex = makeElement('span', '', '', 'page-tools-reading-hex');
    reading.append(swatch, hex);
    state.loupe = { loupe, canvas, reading, swatch, hex };
    state.layer.append(loupe, reading);
    const at = state.last || { x: innerWidth / 2, y: innerHeight / 2 };
    state.pixel ||= { x: Math.floor(at.x * shot.scale), y: Math.floor(at.y * shot.scale) };
    drawLoupe();
  }
  const pixelAt = (x, y) => {
    const { data, width } = state.shot, at = (y * width + x) * 4;
    return { r: data[at], g: data[at + 1], b: data[at + 2] };
  };
  function drawLoupe() {
    if (!state || !state.shot || !state.loupe) return;
    const { shot, loupe: { loupe, canvas, reading, swatch, hex } } = state;
    state.pixel.x = Math.min(Math.max(0, state.pixel.x), shot.width - 1);
    state.pixel.y = Math.min(Math.max(0, state.pixel.y), shot.height - 1);
    const { x, y } = state.pixel, half = (LOUPE_CELLS - 1) / 2, cell = canvas.width / LOUPE_CELLS;
    const context = canvas.getContext('2d');
    context.imageSmoothingEnabled = false;
    context.fillStyle = '#808080';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(shot.bitmap, x - half, y - half, LOUPE_CELLS, LOUPE_CELLS, 0, 0, canvas.width, canvas.height);
    context.strokeStyle = 'rgba(127, 127, 127, .35)';
    context.lineWidth = 1;
    context.beginPath();
    for (let i = 1; i < LOUPE_CELLS; i++) {
      const at = Math.round(i * cell) + 0.5;
      context.moveTo(at, 0); context.lineTo(at, canvas.height);
      context.moveTo(0, at); context.lineTo(canvas.width, at);
    }
    context.stroke();
    const color = pixelAt(x, y), light = luminanceOf(color) > 0.4;
    context.lineWidth = Math.max(2, cell / 6);
    context.strokeStyle = light ? '#000' : '#fff';
    context.strokeRect(half * cell, half * cell, cell, cell);
    const left = x / shot.scale, top = y / shot.scale;
    place(loupe, { left, top });
    place(reading, { left, top: top + (LOUPE_CELLS * LOUPE_CELL) / 2 + 10 > innerHeight - 30 ? top - (LOUPE_CELLS * LOUPE_CELL) / 2 - 36 : top + (LOUPE_CELLS * LOUPE_CELL) / 2 + 10 });
    swatch.style.background = hexOf(color);
    hex.textContent = hexOf(color);
  }
  async function picked(hex) {
    if (!state || state.mode === 'picked') return;
    state.mode = 'picked';
    state.loupe?.loupe.remove();
    state.loupe?.reading.remove();
    const copied = await copyText(hex);
    if (copied) toast(state.texts.copiedColor.replace('$VALUE$', hex));
    send({ action: 'picked', color: hex }).catch(() => {});
    setTimeout(stop, copied ? 450 : 0);
  }
  async function nativePick() {
    state.host.style.visibility = 'hidden';
    try {
      const result = await new window.EyeDropper().open();
      if (state) state.host.style.visibility = '';
      if (result && /^#[0-9a-f]{6}$/i.test(result.sRGBHex)) return picked(result.sRGBHex.toUpperCase());
      const color = colorOf(result.sRGBHex);
      return picked(hexOf({ ...color, a: 1 }));
    } catch {
      if (state) state.host.style.visibility = '';
    }
  }
  // After a scroll or a resize what is on screen changed: a new screenshot, once it settles.
  function recaptureSoon() {
    if (!state) return;
    if (state.mode !== 'color') { if (state.last) requestAnimationFrame(() => state && state.last && hover(state.last.x, state.last.y, state.last.altKey)); return; }
    clearTimeout(state.recaptureTimer);
    state.loupe?.loupe.remove();
    state.loupe?.reading.remove();
    state.loupe = null;
    state.recaptureTimer = setTimeout(() => { if (state && state.mode === 'color') startPicking(); }, RECAPTURE_MILLISECONDS);
  }

  // ---------------------------------------------------------------- what the cards share
  function closeButton() {
    return ui.closeButton('page-tools-card-close', state.texts.close, (event) => { event.stopPropagation(); stop(); }, 'close');
  }
  // A card's title row (`extra`: shown between the title and ×); the card is named by its title, and moved by its grip.
  function cardHeading(card, title, extra) {
    const heading = makeElement('div', 'card-heading', null, 'page-tools-card-heading'), text = makeElement('span', 'ui-title', title, 'page-tools-card-title');
    text.id = 'page-tools-card-title';
    const grip = draggable.grip('page-tools-card-grip', { label: state.texts.move, tip: state.texts.moveTip });
    text.classList.add('grow');
    heading.append(grip, text, ...(extra ? [extra] : []), closeButton());
    card.setAttribute('aria-labelledby', text.id);
    state.cardDrags = state.cardDrags.filter((drag) => (drag.box.isConnected ? true : (drag.destroy(), false)));
    const drag = draggable.makeDraggable(card, { handle: heading, grip, kind: card.classList.contains('center') ? 'page-tools-shot' : 'page-tools-card' });
    state.cardDrags.push({ box: card, destroy: drag.destroy });
    return heading;
  }
  function actionButton(name, label, run, testid, { primary = false, keys = '' } = {}) {
    const button = makeElement('button', 'action ui-button ui-small' + (primary ? ' primary ui-primary' : ''), null, testid);
    button.type = 'button';
    button.append(icon(name), makeElement('span', '', label));
    if (keys) button.setAttribute('aria-keyshortcuts', keys);
    button.addEventListener('click', (event) => { event.stopPropagation(); run(); });
    return button;
  }
  // Tab and Shift+Tab go round a card's buttons (a card that has the page dimmed under it).
  function keepFocusIn(card, event) {
    const buttons = [...card.querySelectorAll('button:not(:disabled)')];
    if (!buttons.length) return;
    const at = buttons.indexOf(state.shadow.activeElement);
    const next = at < 0 ? (event.shiftKey ? buttons.length - 1 : 0) : (at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next].focus();
  }
  const numberText = (value) => { try { return new Intl.NumberFormat(state.lang || undefined).format(value); } catch { return String(value); } };

  // ---------------------------------------------------------------- screenshots
  // Pointing: the element a click captures, outlined, with its size; dragging: the area, the rest of the page dimmed.
  function drawShotTarget(element) {
    const sizeLabel = (box, testid) => {
      const label = makeElement('div', 'size accent', Math.round(box.width) + ' × ' + Math.round(box.height), testid);
      const bottom = box.top + box.height;
      place(label, { left: Math.min(Math.max(box.left + box.width / 2, 48), innerWidth - 48), top: bottom + 18 > innerHeight - 8 ? Math.max(16, bottom - 18) : bottom + 16 });
      return label;
    };
    if (state.drag && state.selection) {
      const { x, y, width, height } = state.selection, area = makeElement('div', 'selection', null, 'page-tools-selection');
      place(area, { left: x, top: y, width, height });
      state.layer.append(area, sizeLabel({ left: x, top: y, width, height }, 'page-tools-selection-size'));
      return;
    }
    if (!element) return;
    const box = element.getBoundingClientRect(), outline = makeElement('div', 'outline shoot', null, 'page-tools-outline');
    place(outline, box);
    state.layer.append(outline, sizeLabel(box, 'page-tools-target-size'));
  }
  // A box of the page (an area, an element's; none: all that is on screen) pictured and shown, to copy or download.
  async function shoot(box) {
    if (!state || state.busy) return;
    state.busy = true;
    state.drag = null;
    state.selection = null;
    clearLayer();
    const shot = await capture({ pixels: false });
    if (!state) { shot?.bitmap.close?.(); return; }
    state.busy = false;
    if (!shot) return;
    const area = cropBox(box || { left: 0, top: 0, width: innerWidth, height: innerHeight }, shot.scale, shot.width, shot.height);
    if (!area) { shot.bitmap.close?.(); return; }
    const canvas = makeElement('canvas', '', null, 'page-tools-shot-image');
    canvas.width = area.width;
    canvas.height = area.height;
    canvas.getContext('2d')?.drawImage(shot.bitmap, area.x, area.y, area.width, area.height, 0, 0, area.width, area.height);
    shot.bitmap.close?.();
    showShot(canvas);
  }
  const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  // What stays on screen as the page scrolls (fixed, sticky): hidden after the first screen of a whole-page screenshot, or
  // a header would be in every one of them. Kept in `hidden` to show again.
  function hidePinned(hidden) {
    const elements = document.body ? document.body.getElementsByTagName('*') : [];
    for (let i = 0; i < elements.length && i < LAYOUT_ELEMENTS_MAX; i++) {
      const element = elements[i];
      if (element === state.host || !['fixed', 'sticky'].includes(getComputedStyle(element).position)) continue;
      hidden.push({ element, value: element.style.getPropertyValue('visibility'), priority: element.style.getPropertyPriority('visibility') });
      element.style.setProperty('visibility', 'hidden', 'important');
    }
  }
  /**
   * The whole page (at most FULL_PAGE_MAX_PIXELS tall), a screen at a time: scrolled down screen by screen (at the browser's
   * pace for screenshots), each pictured and put together, then scrolled back where it was.
   */
  async function shootFullPage() {
    if (!state || state.busy || state.shotCard) return;
    state.busy = true;
    state.drag = null;
    state.selection = null;
    clearLayer();
    const scroller = document.scrollingElement || document.documentElement, start = { left: scrollX, top: scrollY }, pinned = [];
    const total = Math.max(scroller.scrollHeight, document.documentElement.scrollHeight), limit = Math.floor(FULL_PAGE_MAX_PIXELS / (window.devicePixelRatio || 1));
    const slices = pageSlices(total, innerHeight, limit);
    let canvas = null, failed = false;
    try {
      for (const [i, slice] of slices.entries()) {
        if (!state) break;
        if (slices.length > 1) toast(state.texts.fullPageProgress.replace('$DONE$', numberText(i + 1)).replace('$TOTAL$', numberText(slices.length)));
        window.scrollTo({ left: start.left, top: slice.y, behavior: 'instant' });
        if (i === 1) hidePinned(pinned);
        if (i) await wait(CAPTURE_GAP_MILLISECONDS); // (and what loads as it comes on screen has a moment)
        if (!state) break;
        state.host.style.visibility = 'hidden';
        await nextFrame();
        await nextFrame();
        let bitmap = await grabScreen();
        if (!bitmap && state) { await wait(CAPTURE_GAP_MILLISECONDS); bitmap = await grabScreen(); }
        if (state) state.host.style.visibility = '';
        if (!bitmap || !state) { bitmap?.close?.(); failed = true; break; }
        const scale = bitmap.width / innerWidth;
        if (!canvas) {
          canvas = makeElement('canvas', '', null, 'page-tools-shot-image');
          canvas.width = bitmap.width;
          canvas.height = Math.round(slices[slices.length - 1].to * scale);
        }
        // (where the slice is on screen: the page may have scrolled less far than asked)
        const from = Math.round((slice.from - scrollY) * scale), height = Math.round((slice.to - slice.from) * scale);
        canvas.getContext('2d')?.drawImage(bitmap, 0, from, bitmap.width, height, 0, Math.round(slice.from * scale), bitmap.width, height);
        bitmap.close?.();
      }
    } finally {
      for (const { element, value, priority } of pinned) {
        if (value) element.style.setProperty('visibility', value, priority);
        else element.style.removeProperty('visibility');
      }
      window.scrollTo({ left: start.left, top: start.top, behavior: 'instant' });
    }
    if (!state) return;
    state.busy = false;
    if (failed || !canvas) { toast(state.texts.captureFailed); return; }
    showShot(canvas);
    if (total > limit) toast(state.texts.fullPageCut);
  }
  function showShot(canvas) {
    const { texts } = state;
    state.toolbar.hidden = true;
    state.glass.classList.add('dim');
    clearLayer();
    const card = makeElement('div', 'card center ui-panel', null, 'page-tools-shot');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    const size = makeElement('span', 'meta', numberText(canvas.width) + ' × ' + numberText(canvas.height) + ' px', 'page-tools-shot-size');
    const preview = makeElement('div', 'preview', null, 'page-tools-shot-preview');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', texts.screenshot);
    preview.append(canvas);
    // (a page's rules on pictures can't stop a canvas, nor its copy)
    const copyImage = async () => {
      let copied = false;
      try {
        const blob = new Promise((resolve, reject) => canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('no image'))), 'image/png'));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        copied = true;
      } catch {}
      if (state) toast(copied ? texts.imageCopied : texts.copyFailed);
    };
    const download = async () => {
      let answer = null;
      try { answer = await send({ action: 'save', image: canvas.toDataURL('image/png') }); } catch {}
      if (state) toast(answer && answer.ok ? texts.screenshotSaved : texts.saveFailed);
    };
    const again = () => { closeShot(); if (state.last) hover(state.last.x, state.last.y, false); };
    const buttons = makeElement('div', 'buttons', null, 'page-tools-shot-actions');
    const save = actionButton('download', texts.download, download, 'page-tools-shot-download', { primary: true, keys: 'Control+S' });
    buttons.append(actionButton('screenshot', texts.retake, again, 'page-tools-shot-again'), actionButton('copy', texts.copyImage, copyImage, 'page-tools-shot-copy', { keys: 'Control+C' }), save);
    card.append(cardHeading(card, texts.screenshot, size), preview, buttons);
    state.root.append(card);
    state.shotCard = { card, copyImage, download };
    save.focus();
  }
  function closeShot() {
    if (!state || !state.shotCard) return;
    state.shotCard.card.remove();
    state.shotCard = null;
    state.toolbar.hidden = false;
    state.glass.classList.remove('dim');
  }

  // ---------------------------------------------------------------- hiding elements
  // Hidden here (kept here, not in the tools' state: closed and opened again, they can still come back); with "Keep hidden
  // after reload" on, each also kept as a rule (utils/hidden-elements.js: the background puts it in the page as CSS from then on).
  const hiddenElements = [];
  // What a click hides: the element pointed at, or (↑ / ↓) one around it; never the page's <html> or <body>.
  function hideTarget() {
    let element = state.hovered;
    if (!element || element.localName === 'html' || element.localName === 'body') return null;
    for (let i = 0; i < state.widen; i++) {
      const parent = element.parentElement;
      if (!parent || parent.localName === 'body' || parent.localName === 'html') { state.widen = i; break; }
      element = parent;
    }
    return element;
  }
  const describeElement = (element) => element.localName + (element.id ? '#' + element.id : '') + [...element.classList].slice(0, 2).map((className) => '.' + className).join('');
  function drawHideTarget() {
    const element = hideTarget();
    if (!element) return;
    const box = element.getBoundingClientRect(), outline = makeElement('div', 'outline zap', null, 'page-tools-outline');
    place(outline, box);
    const label = makeElement('div', 'label-tag', describeElement(element) + '  ' + Math.round(box.width) + ' × ' + Math.round(box.height), 'page-tools-hide-target');
    place(label, { left: Math.min(Math.max(4, box.left), Math.max(4, innerWidth - 240)), top: box.top >= 26 ? box.top - 24 : Math.max(4, Math.min(innerHeight - 26, box.top + 4)) });
    state.layer.append(outline, label);
  }
  function hideElement(element) {
    if (!state || !element) return;
    const entry = { element, value: element.style.getPropertyValue('display'), priority: element.style.getPropertyPriority('display'), saving: null };
    // Kept hidden after a reload: its selector (worked out while it shows) kept for the site or the page.
    if (state.keepHidden && state.canKeep && elementSelector) {
      const selector = elementSelector.selectorFor(element);
      if (selector) {
        entry.saving = send({ action: 'hidden-save', selector, scope: state.hideScope, label: elementSelector.labelFor(element) })
          .then((answer) => (answer && answer.ok && typeof answer.id === 'string' ? answer.id : ''), () => '');
      }
    }
    hiddenElements.push(entry);
    element.style.setProperty('display', 'none', 'important');
    state.widen = 0;
    showHiddenCount();
    if (state.last) hover(state.last.x, state.last.y, false);
  }
  const bringBack = ({ element, value, priority }) => { if (value) element.style.setProperty('display', value, priority); else element.style.removeProperty('display'); };
  // (the rules of what is brought back are forgotten too, once they are known)
  const forgetRules = (entries, ids = []) => {
    const savings = entries.map((entry) => entry.saving).filter(Boolean);
    if (!savings.length && !ids.length) return;
    Promise.all(savings).then((saved) => {
      const all = [...saved, ...ids].filter(Boolean);
      if (all.length) send({ action: 'hidden-remove', ids: all }).catch(() => {});
    });
  };
  function undoHide() {
    const last = hiddenElements.pop();
    if (last) { bringBack(last); forgetRules([last]); }
    showHiddenCount();
    if (state && state.last) hover(state.last.x, state.last.y, false);
  }
  // Every element hidden here, and those kept hidden from before on this page.
  function restoreHidden() {
    const entries = hiddenElements.splice(0);
    entries.reverse().forEach(bringBack);
    const kept = savedRules.splice(0).map((rule) => rule.id);
    forgetRules(entries, kept);
    showHiddenCount();
    if (state && state.last) hover(state.last.x, state.last.y, false);
  }
  // The rules kept from before that hide something on this page ([{ id, selector }]), read when the tools start.
  const savedRules = [];
  async function readSavedRules() {
    const answer = await send({ action: 'hidden-list' }).catch(() => null);
    const rules = answer && Array.isArray(answer.rules) ? answer.rules : [];
    const mine = new Set(await Promise.all(hiddenElements.map((entry) => entry.saving).filter(Boolean)));
    savedRules.splice(0, savedRules.length, ...rules.filter((rule) => rule && typeof rule.id === 'string' && !mine.has(rule.id) && matchesHere(rule.selector)));
    showHiddenCount();
  }
  const matchesHere = (selector) => { try { return !!document.querySelector(selector); } catch { return false; } };
  function showHiddenCount() {
    if (!state || !state.hiddenPanel) return;
    const { badge, undo, restore, keepSwitch, scope, scopeButtons } = state.hiddenPanel;
    const total = hiddenElements.length + savedRules.length;
    badge.textContent = numberText(total);
    badge.classList.toggle('none', !total);
    undo.disabled = !hiddenElements.length;
    restore.disabled = !total;
    keepSwitch.checked = state.keepHidden;
    scope.hidden = !state.canKeep || !state.keepHidden;
    for (const button of scopeButtons) button.setAttribute('aria-checked', String(button.dataset.scope === state.hideScope));
    arrowKeys.refresh(scope);
  }

  // ---------------------------------------------------------------- editing the page's text
  // The whole page editable (the browser's designMode) while the mode is on.
  function startEditing() {
    if (state.editing) return;
    state.editing = { designMode: document.designMode };
    document.designMode = 'on';
  }
  function stopEditing() {
    if (!state || !state.editing) return;
    document.designMode = state.editing.designMode === 'on' ? 'on' : 'off';
    state.editing = null;
  }

  // ---------------------------------------------------------------- the layout debugger
  // The page as it is (the glass off: it can still be clicked, scrolled, typed in), its boxes outlined, a column grid over it,
  // and what sticks out sideways (what makes a page scroll sideways on a phone) outlined, with by how much.
  const LAYOUT_DEFAULTS = Object.freeze({ columns: 12, gutter: 24, width: 1200 });
  const OUTLINE_COLORS = ['#ff3d7f', '#2f6fed', '#1f9d55', '#e0a100', '#8e4ec6', '#00a2c7'];
  /** The grid's settings as kept ({ columns, gutter, width }): whole numbers in range, the defaults for what isn't. */
  function cleanGrid(value) {
    const number = (key, minimum, maximum) => {
      const given = value && value[key] != null ? Math.round(Number(value[key])) : NaN;
      return Number.isFinite(given) && given >= minimum && given <= maximum ? given : LAYOUT_DEFAULTS[key];
    };
    return { columns: number('columns', 1, 24), gutter: number('gutter', 0, 200), width: number('width', 0, 4000) };
  }
  // Every element of the page outlined, its colour by how deep it is (on top of what it has: !important).
  function outlinesCss() {
    const rules = ['body * { outline: 1px solid ' + OUTLINE_COLORS[0] + 'b3 !important; outline-offset: -1px !important; }'];
    for (let depth = 1; depth <= 12; depth++) rules.push('body' + ' > *'.repeat(depth) + ' { outline-color: ' + OUTLINE_COLORS[(depth - 1) % OUTLINE_COLORS.length] + 'b3 !important; }');
    return rules.join('\n');
  }
  async function startLayout() {
    if (state.layout) { drawLayout(); return; }
    state.layout = { outlines: true, grid: false, settings: { ...LAYOUT_DEFAULTS }, style: null, overflowing: [], current: -1, findTimer: 0 };
    setLayout({});
    findOverflow();
    let stored = null;
    try { stored = (await chrome.storage.local.get(LAYOUT_GRID))[LAYOUT_GRID]; } catch {}
    if (stored && state && state.layout) setLayout({ settings: cleanGrid(stored) }, false);
  }
  function stopLayout() {
    if (!state || !state.layout) return;
    clearTimeout(state.layout.findTimer);
    state.layout.style?.remove();
    state.layout = null;
  }
  // Outlines and the grid on or off, the grid's settings changed (`keep`: and kept for next time).
  function setLayout(changes, keep = true) {
    if (!state || !state.layout) return;
    Object.assign(state.layout, changes);
    const { outlines, grid, settings } = state.layout, panel = state.layoutPanel;
    if (changes.settings) {
      state.layout.settings = cleanGrid(settings);
      if (keep) try { chrome.storage.local.set({ [LAYOUT_GRID]: state.layout.settings }).catch(() => {}); } catch {}
    }
    panel.outlines.setAttribute('aria-pressed', String(outlines));
    panel.grid.setAttribute('aria-pressed', String(grid));
    for (const key of ['columns', 'gutter', 'width']) {
      const input = panel[key];
      input.disabled = !grid;
      if (state.shadow.activeElement !== input) input.value = String(state.layout.settings[key]);
    }
    if (outlines && !state.layout.style) {
      const style = document.createElement('style');
      style.dataset.testid = 'page-tools-layout-style';
      style.textContent = outlinesCss();
      (document.head || document.documentElement).append(style);
      state.layout.style = style;
    } else if (!outlines && state.layout.style) {
      state.layout.style.remove();
      state.layout.style = null;
    }
    drawLayout();
  }
  // Whether what an element shows outside its box is cut off before it reaches the page's edge (a carousel, a menu kept off
  // screen), or it is fixed to the screen: then it doesn't make the page scroll sideways.
  function keptIn(element) {
    if (getComputedStyle(element).position === 'fixed') return true;
    if (typeof element.checkVisibility === 'function' && !element.checkVisibility({ visibilityProperty: true })) return true;
    for (let node = element.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX !== 'visible' || style.position === 'fixed') return true;
    }
    return false;
  }
  // The outermost elements that stick out sideways (in the page's order), and by how much.
  function findOverflow() {
    if (!state || !state.layout) return;
    const width = document.documentElement.clientWidth, rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    const elements = document.body ? document.body.getElementsByTagName('*') : [], found = [];
    for (let i = 0; i < elements.length && i < LAYOUT_ELEMENTS_MAX; i++) {
      const element = elements[i];
      if (element === state.host || found.some((outer) => outer.element.contains(element))) continue;
      const box = element.getBoundingClientRect(), by = box.width || box.height ? overflowBy(box, width, rtl) : 0;
      if (by && !keptIn(element)) found.push({ element, by });
    }
    state.layout.overflowing = found;
    state.layout.current = Math.min(state.layout.current, found.length - 1);
    const { badge, status, next } = state.layoutPanel;
    badge.textContent = numberText(found.length);
    badge.hidden = !found.length;
    status.textContent = found.length ? state.texts.layoutOverflowing : state.texts.layoutNoOverflow;
    next.disabled = !found.length;
    drawLayout();
  }
  // The next of them scrolled to and marked.
  function nextOverflow() {
    if (!state || !state.layout || !state.layout.overflowing.length) return;
    const { overflowing } = state.layout;
    state.layout.current = (state.layout.current + 1) % overflowing.length;
    const still = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    overflowing[state.layout.current].element.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: still ? 'auto' : 'smooth' });
    drawLayout();
  }
  function drawLayout() {
    if (!state || !state.layout) return;
    clearLayer();
    const { grid, settings, overflowing, current } = state.layout;
    if (grid) {
      for (const column of gridColumns(document.documentElement.clientWidth, settings)) {
        const part = makeElement('div', 'grid-column', null, 'page-tools-grid-column');
        place(part, { left: column.left, top: 0, width: column.width });
        state.layer.append(part);
      }
    }
    overflowing.forEach(({ element, by }, i) => {
      if (!element.isConnected) return;
      const box = element.getBoundingClientRect();
      if (box.bottom < 0 || box.top > innerHeight) return;
      const outline = makeElement('div', 'outline overflow' + (i === current ? ' current' : ''), null, 'page-tools-overflow');
      place(outline, box);
      const label = makeElement('div', 'label-tag', describeElement(element) + '  +' + numberText(by) + ' px', 'page-tools-overflow-label');
      place(label, { left: Math.min(Math.max(4, box.left), Math.max(4, innerWidth - 240)), top: box.top >= 26 ? box.top - 24 : Math.max(4, Math.min(innerHeight - 26, box.top + 4)) });
      state.layer.append(outline, label);
    });
  }

  // ---------------------------------------------------------------- the page's outline
  const WORDS_PER_MINUTE = 230;
  /**
   * The page's shown headings in order ({ level, text, element, skipped }) and what it has: words, links, images, and the
   * images with no text for who can't see them.
   */
  function readOutline() {
    const shown = (element) => (typeof element.checkVisibility === 'function' ? element.checkVisibility() : !element.closest('[hidden]'));
    const textOf = (element) => (typeof element.innerText === 'string' ? element.innerText : element.textContent || '');
    const headings = [];
    for (const element of document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')) {
      if (headings.length >= 500) break;
      const level = Math.min(6, Math.max(1, Number(element.getAttribute('aria-level')) || Number(element.localName.slice(1)) || 2));
      const text = textOf(element).replace(/\s+/g, ' ').trim();
      if (text && shown(element)) headings.push({ level, text: text.slice(0, 200), element });
    }
    const images = [...document.images];
    return {
      headings: markSkippedLevels(headings),
      words: countWords(document.body ? textOf(document.body) : '', document.documentElement.lang),
      links: document.querySelectorAll('a[href]').length,
      images: images.length,
      unlabelled: images.filter((image) => !image.hasAttribute('alt') && !image.getAttribute('aria-label') && !image.getAttribute('aria-labelledby') && !['presentation', 'none'].includes(image.getAttribute('role'))).length,
    };
  }
  function showOutline() {
    const { texts } = state, outline = readOutline();
    let readingTime = '';
    try { readingTime = new Intl.NumberFormat(state.lang || undefined, { style: 'unit', unit: 'minute', unitDisplay: 'long' }).format(Math.ceil(outline.words / WORDS_PER_MINUTE)); } catch { readingTime = numberText(Math.ceil(outline.words / WORDS_PER_MINUTE)); }
    const card = makeElement('div', 'card ui-panel', null, 'page-tools-outline-card');
    card.setAttribute('role', 'dialog');
    const stats = makeElement('div', 'stats', null, 'page-tools-stats');
    const stat = (value, label, testid, warn = false) => {
      const tile = makeElement('div', 'stat' + (warn ? ' warn' : ''), null, testid);
      tile.append(makeElement('span', 'stat-value', value, 'page-tools-stat-value'), makeElement('span', 'stat-label', label, 'page-tools-stat-label'));
      stats.append(tile);
    };
    stat(numberText(outline.words), texts.words, 'page-tools-stat-words');
    stat(readingTime, texts.readingTime, 'page-tools-stat-reading');
    stat(numberText(outline.headings.length), texts.headings, 'page-tools-stat-headings');
    stat(numberText(outline.links), texts.links, 'page-tools-stat-links');
    stat(numberText(outline.images), texts.images, 'page-tools-stat-images');
    stat(numberText(outline.unlabelled), texts.missingAlt, 'page-tools-stat-alt', outline.unlabelled > 0);
    const searchTitle = makeElement('h2', 'section-title', texts.searchHeading, 'page-tools-search-title');
    searchTitle.id = 'page-tools-search-title';
    const title = makeElement('h2', 'section-title', texts.headings, 'page-tools-headings-title');
    title.id = 'page-tools-headings-title';
    card.append(cardHeading(card, texts.outline), stats, searchTitle, searchChecks(searchTitle.id), title);
    if (!outline.headings.length) card.append(makeElement('p', 'empty', texts.noHeadings, 'page-tools-no-headings'));
    else {
      const list = makeElement('ol', 'headings', null, 'page-tools-headings');
      list.setAttribute('aria-labelledby', title.id);
      for (const heading of outline.headings) {
        const item = makeElement('li', '', null, 'page-tools-heading-item'), link = makeElement('button', 'heading-link' + (heading.skipped ? ' skipped' : ''), null, 'page-tools-heading');
        link.type = 'button';
        link.style.paddingInlineStart = 8 + (heading.level - 1) * 14 + 'px';
        link.append(makeElement('span', 'level', 'H' + heading.level, 'page-tools-heading-level'), makeElement('span', 'heading-text', heading.text, 'page-tools-heading-text'));
        if (heading.skipped) {
          link.title = texts.skippedLevel;
          const mark = makeElement('span', 'skip', '!', 'page-tools-heading-skip');
          mark.setAttribute('aria-hidden', 'true');
          link.append(mark, makeElement('span', 'sr-only', texts.skippedLevel, 'page-tools-heading-skip-text'));
        }
        link.addEventListener('click', () => jumpTo(heading.element));
        item.append(link);
        list.append(item);
      }
      // ↑ / ↓ / Home / End go through the headings.
      list.addEventListener('keydown', (event) => {
        const links = [...list.querySelectorAll('.heading-link')], at = links.indexOf(state.shadow.activeElement);
        const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: links.length - 1 }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        links[Math.max(0, Math.min(links.length - 1, to))].focus();
      });
      card.append(list);
    }
    const footer = makeElement('div', 'card-footer', null, 'page-tools-outline-footer');
    const copy = actionButton('markdown', texts.copyMarkdown, async () => toast((await copyText(outlineMarkdown(outline.headings))) ? texts.outlineCopied : texts.copyFailed), 'page-tools-outline-copy', { primary: true });
    copy.disabled = !outline.headings.length;
    footer.append(copy);
    card.append(footer);
    state.root.append(card);
    (card.querySelector('.heading-link') || card.querySelector('.close')).focus();
  }
  // What search engines and shared links read of the page, each with a dot: fine, worth a look, missing.
  const SEARCH_LABELS = { title: 'metaTitle', description: 'metaDescription', canonical: 'metaCanonical', lang: 'metaLanguage', viewport: 'metaViewport', robots: 'metaRobots', openGraph: 'metaOpenGraph' };
  function searchChecks(labelledBy) {
    const { texts } = state, content = (selector) => (document.querySelector(selector)?.getAttribute('content') || '').trim();
    const canonical = document.querySelector('link[rel~="canonical" i]');
    const checks = metaChecks({
      title: document.title.trim(), description: content('meta[name="description" i]'), canonical: canonical ? canonical.href : '',
      lang: document.documentElement.lang || '', viewport: content('meta[name="viewport" i]'), robots: content('meta[name="robots" i]'),
      openGraphTitle: content('meta[property="og:title" i]'), openGraphImage: content('meta[property="og:image" i]'),
    });
    const list = makeElement('div', 'search', null, 'page-tools-search');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-labelledby', labelledBy);
    for (const check of checks) {
      const why = check.status === 'good' ? texts.metaGood
        : check.key === 'title' && check.value ? texts.metaTitleLength
          : check.key === 'description' && check.value ? texts.metaDescriptionLength
            : check.key === 'robots' ? texts.metaNoIndex
              : check.key === 'openGraph' && check.value ? texts.metaOpenGraphImage : texts.metaMissing;
      const dot = makeElement('span', 'dot' + (check.status === 'good' ? '' : ' ' + check.status), null, 'page-tools-search-status');
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', why);
      dot.title = why;
      const value = makeElement('span', 'search-value' + (check.value ? '' : ' missing'), check.value || texts.metaNotSet, 'page-tools-search-value');
      if (check.value) value.title = check.value;
      const length = makeElement('span', 'search-length', check.value && check.length !== undefined ? numberText(check.length) : '', 'page-tools-search-length');
      if (length.textContent) length.title = texts.characters;
      list.append(dot, makeElement('span', 'label', texts[SEARCH_LABELS[check.key]], 'page-tools-search-label'), value, length);
    }
    return list;
  }
  // A heading chosen: scrolled to the middle of the screen, and outlined for a moment.
  function jumpTo(element) {
    if (!state || !element.isConnected) return;
    const still = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    element.scrollIntoView?.({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    clearTimeout(state.flashTimer);
    state.flashTimer = setTimeout(() => {
      if (!state) return;
      clearLayer();
      const flash = makeElement('div', 'outline flash', null, 'page-tools-flash');
      place(flash, element.getBoundingClientRect());
      state.layer.append(flash);
    }, still ? 0 : 450);
  }

  // ---------------------------------------------------------------- the QR codes found
  // The text of a code: a web link with its site in bold (what it really opens, shown in full before it is opened), or as it is.
  function codeText(text) {
    const box = makeElement('div', 'text', null, 'page-tools-code-text');
    let url = null;
    try { url = /^https?:\/\//i.test(text) ? new URL(text) : null; } catch {}
    if (!url) { box.textContent = text; return { box, link: null }; }
    const at = text.toLowerCase().indexOf(url.host.toLowerCase());
    if (at < 0) box.textContent = text;
    else box.append(text.slice(0, at), makeElement('strong', '', text.slice(at, at + url.host.length), 'page-tools-code-host'), text.slice(at + url.host.length));
    return { box, link: url.href };
  }
  function showCodes(results, width) {
    const { texts } = state, scale = width ? width / innerWidth : 1;
    const outlines = document.createElementNS(SVG, 'svg');
    outlines.setAttribute('class', 'codes');
    outlines.dataset.testid = 'page-tools-codes';
    results.forEach(({ corners }, i) => {
      if (!Array.isArray(corners) || corners.length !== 4) return;
      const points = corners.map(({ x, y }) => [x / scale, y / scale]);
      const polygon = document.createElementNS(SVG, 'polygon'), badge = document.createElementNS(SVG, 'circle'), number = document.createElementNS(SVG, 'text');
      polygon.setAttribute('points', points.map((point) => point.join(',')).join(' '));
      polygon.dataset.testid = 'page-tools-code-outline';
      badge.setAttribute('cx', points[0][0]); badge.setAttribute('cy', points[0][1]); badge.setAttribute('r', 12);
      badge.dataset.testid = 'page-tools-code-badge';
      number.setAttribute('x', points[0][0]); number.setAttribute('y', points[0][1]);
      number.textContent = String(i + 1);
      number.dataset.testid = 'page-tools-code-number';
      outlines.append(polygon, badge, number);
    });
    state.layer.append(outlines);
    const card = makeElement('div', 'card ui-panel', null, 'page-tools-card');
    card.setAttribute('role', 'dialog');
    card.append(cardHeading(card, texts.codesFound));
    results.forEach(({ text }, i) => {
      const result = makeElement('div', 'result', null, 'page-tools-result'), { box, link } = codeText(text);
      const actions = makeElement('div', 'actions', null, 'page-tools-result-actions');
      const action = (label, primary, run, testid) => { const button = makeElement('button', 'action ui-button ui-small' + (primary ? ' primary ui-primary' : ''), label, testid); button.type = 'button'; button.addEventListener('click', run); actions.append(button); };
      if (link) action(texts.openLink, true, () => { send({ action: 'open', url: link }).catch(() => {}); stop(); }, 'page-tools-result-open');
      action(texts.copy, !link, async () => toast((await copyText(text)) ? texts.copied : texts.copyFailed), 'page-tools-result-copy');
      result.append(makeElement('span', 'number', String(i + 1), 'page-tools-result-number'), box, actions);
      card.append(result);
    });
    state.root.append(card);
    card.querySelector('.close').focus();
  }

  // ---------------------------------------------------------------- the page's events, while the tools are on
  const handlers = {
    pointermove(event) {
      if (!state) return;
      if (state.mode === 'color') {
        if (!state.shot) { state.last = { x: event.clientX, y: event.clientY }; return; }
        state.pixel = { x: Math.floor(event.clientX * state.shot.scale), y: Math.floor(event.clientY * state.shot.scale) };
        drawLoupe();
        return;
      }
      if (state.drag) {
        const { x, y } = state.drag;
        const area = { x: Math.min(x, event.clientX), y: Math.min(y, event.clientY), width: Math.abs(event.clientX - x), height: Math.abs(event.clientY - y) };
        if (state.mode === 'screenshot') state.selection = area;
        else state.ruler = area;
      }
      hover(event.clientX, event.clientY, event.altKey);
    },
    pointerdown(event) {
      if (!state || event.button !== 0) return;
      event.preventDefault();
      if (state.mode === 'measure' || (state.mode === 'screenshot' && !state.shotCard && !state.busy)) {
        state.drag = { x: event.clientX, y: event.clientY };
        state.ruler = null;
        state.selection = null;
        state.glass.setPointerCapture?.(event.pointerId);
      }
    },
    pointerup(event) {
      if (!state || event.button !== 0) return;
      if (state.mode === 'measure') {
        if (state.ruler && state.ruler.width < 2 && state.ruler.height < 2) state.ruler = null;
        state.drag = null;
        hover(event.clientX, event.clientY, event.altKey);
      } else if (state.mode === 'screenshot') {
        if (!state.drag || state.shotCard) return;
        const area = state.selection, element = elementAt(event.clientX, event.clientY);
        state.drag = null;
        // (a drag: that area; a click: the element's box)
        if (area && area.width >= 4 && area.height >= 4) shoot({ left: area.x, top: area.y, width: area.width, height: area.height });
        else if (element) shoot(element.getBoundingClientRect());
      } else if (state.mode === 'hide') {
        if (elementAt(event.clientX, event.clientY) !== state.hovered) hover(event.clientX, event.clientY, false);
        hideElement(hideTarget());
      } else if (state.mode === 'inspect') {
        const element = elementAt(event.clientX, event.clientY);
        state.pinned = state.pinned === element ? null : element;
        hover(event.clientX, event.clientY, event.altKey);
      } else if (state.mode === 'color' && state.shot) {
        state.pixel = { x: Math.floor(event.clientX * state.shot.scale), y: Math.floor(event.clientY * state.shot.scale) };
        picked(hexOf(pixelAt(state.pixel.x, state.pixel.y)));
      }
    },
    keydown(event) {
      if (!state) return;
      const done = () => { event.preventDefault(); event.stopPropagation(); };
      if (event.key === 'Escape') { done(); stop(); return; }
      // (An arrow on the toolbar or a panel, focused from the keyboard: theirs, not the ruler's, the loupe's or the hiding's.)
      const inner = event.target === state.host ? state.shadow.activeElement : null;
      if (inner && inner.classList.contains('ui-grip')) return; // (the grip's arrows move the toolbar or the card: utils/draggable.js)
      if (inner && inner.matches(':focus-visible') && arrowKeys.handles(event, inner)) return;
      if (state.mode === 'layout') {
        // (O, G, N: unless typing, in the page or in the grid's fields)
        const target = event.target, typing = state.shadow.activeElement?.localName === 'input' || (target !== state.host && (target.isContentEditable || /^(input|textarea|select)$/.test(target.localName || '')));
        if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
        const key = event.key.toLowerCase();
        if (key === 'o') { done(); setLayout({ outlines: !state.layout.outlines }); }
        else if (key === 'g') { done(); setLayout({ grid: !state.layout.grid }); }
        else if (key === 'n') { done(); nextOverflow(); }
        return;
      }
      if (state.mode === 'scan' || state.mode === 'outline' || state.mode === 'edit') return;
      const command = event.ctrlKey || event.metaKey, ours = event.target === state.host; // (a key on one of the tools' own buttons)
      if (state.shotCard) {
        if (event.key === 'Tab') { done(); keepFocusIn(state.shotCard.card, event); }
        else if (command && !event.altKey && (event.key === 'c' || event.key === 'C')) { done(); state.shotCard.copyImage(); }
        else if (command && !event.altKey && (event.key === 's' || event.key === 'S')) { done(); state.shotCard.download(); }
        return;
      }
      if (state.mode === 'screenshot' && event.key === 'Enter' && !ours) { done(); shoot(null); return; }
      if (state.mode === 'screenshot' && (event.key === 'f' || event.key === 'F') && !command && !event.altKey) { done(); shootFullPage(); return; }
      if (state.mode === 'measure' && state.ruler && !event.altKey) {
        // The ruler nudged by the arrows (Shift: 10 pixels at a time); with Ctrl / ⌘, made bigger or smaller.
        const step = event.shiftKey ? 10 : 1, moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
        if (moves) {
          done();
          const ruler = state.ruler;
          if (command) { ruler.width = Math.max(1, ruler.width + moves[0]); ruler.height = Math.max(1, ruler.height + moves[1]); }
          else { ruler.x += moves[0]; ruler.y += moves[1]; }
          if (state.last) hover(state.last.x, state.last.y, false);
          return;
        }
      }
      if (state.mode === 'hide') {
        if (command && (event.key === 'z' || event.key === 'Z')) { done(); undoHide(); return; }
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          done();
          state.widen = Math.max(0, state.widen + (event.key === 'ArrowUp' ? 1 : -1));
          clearLayer();
          drawHideTarget();
          return;
        }
        if ((event.key === 'Enter' && !ours) || event.key === 'Delete') { done(); hideElement(hideTarget()); return; }
      }
      if (event.key === 'Alt') {
        done();
        if (!state.anchor) state.anchor = state.hovered;
        if (state.last) hover(state.last.x, state.last.y, true);
        return;
      }
      if (state.mode === 'inspect' && (event.key === 'c' || event.key === 'C') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        done();
        const element = state.pinned || state.hovered;
        if (element) copyText(stylesText(cssSelector(element), styleValues(element))).then((copied) => toast(copied ? state.texts.stylesCopied : state.texts.copyFailed));
        return;
      }
      if (state.mode === 'color' && state.shot && state.pixel) {
        const step = event.shiftKey ? 10 : 1;
        const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        if (moves[event.key]) { done(); state.pixel.x += moves[event.key][0]; state.pixel.y += moves[event.key][1]; drawLoupe(); return; }
        if (event.key === 'Enter' || event.key === ' ') { done(); picked(hexOf(pixelAt(state.pixel.x, state.pixel.y))); }
      }
    },
    keyup(event) {
      if (!state || event.key !== 'Alt' || state.mode === 'edit') return;
      event.preventDefault(); // (and the browser's menu bar doesn't take the focus)
      state.anchor = null;
      if (state.last) hover(state.last.x, state.last.y, false);
    },
    scroll: () => (state && state.layout ? requestAnimationFrame(drawLayout) : recaptureSoon()),
    resize() {
      if (!state || !state.layout) return recaptureSoon();
      requestAnimationFrame(drawLayout);
      clearTimeout(state.layout.findTimer);
      state.layout.findTimer = setTimeout(findOverflow, RECAPTURE_MILLISECONDS);
    },
  };
  const PAGE_EVENTS = ['keydown', 'keyup', 'scroll', 'resize'];

  /**
   * Show a tool: 'inspect', 'measure', 'color', 'screenshot', 'hide', 'edit', 'layout' (with the toolbar to change between
   * them), 'outline' (the page's headings and counts) or 'scan' (the QR codes found: `results` [{ text, corners: [{ x, y }] × 4
   * in the screenshot's pixels, or none }], `width` the screenshot's). `texts`: what it says, from the background; `dir`,
   * `lang`: of its language; `keepHidden`, `hideScope`: whether what is hidden is kept hidden after a reload, and where (the
   * settings), `canKeep`: whether it can be on this page (not in a private window).
   */
  function start({ tool = 'inspect', texts = {}, dir = 'ltr', lang = '', results = [], width = 0, keepHidden = true, hideScope = 'site', canKeep = false } = {}) {
    stop();
    const host = document.createElement('div');
    host.dataset.testid = 'page-tools-host';
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:block';
    host.style.setProperty('outline', 'none', 'important'); // (the layout's outlines leave the tools be)
    host.setAttribute('contenteditable', 'false'); // (editing the page's text leaves the tools be)
    const shadow = host.attachShadow({ mode: 'closed' });
    ui.adopt(shadow, STYLE);
    ui.look(host);
    const root = makeElement('div', 'root', null, 'page-tools-root');
    // A landmark of its own: the tools are not part of any of the page's.
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', texts.title);
    root.dir = dir === 'rtl' ? 'rtl' : 'ltr';
    if (lang) root.lang = lang;
    const layer = makeElement('div', 'layer', null, 'page-tools-layer');
    shadow.append(root);
    state = {
      host, shadow, root, layer, texts, lang, mode: tool, glass: null, toolbar: null, hint: null, hiddenPanel: null, shotPanel: null, layoutPanel: null, layout: null, last: null, hovered: null, pinned: null, anchor: null,
      drag: null, ruler: null, selection: null, widen: 0, busy: false, shot: null, shotCard: null, editing: null, pixel: null, loupe: null, toast: null, recaptureTimer: 0, flashTimer: 0,
      keepHidden: keepHidden !== false, hideScope: hideScope === 'page' ? 'page' : 'site', canKeep: canKeep === true, toolbarDrag: null, cardDrags: [],
    };
    if (tool === 'scan' || tool === 'outline') {
      root.append(layer);
      (document.body || document.documentElement).append(host);
      if (tool === 'scan') showCodes(Array.isArray(results) ? results : [], width);
      else showOutline();
    } else {
      const glass = makeElement('div', 'glass', null, 'page-tools-glass');
      for (const name of ['pointermove', 'pointerdown', 'pointerup']) glass.addEventListener(name, handlers[name]);
      glass.addEventListener('contextmenu', (event) => event.preventDefault());
      glass.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); });
      state.glass = glass;
      root.append(glass, layer);
      buildToolbar();
      (document.body || document.documentElement).append(host);
      setMode(tool);
      if (state.canKeep) readSavedRules();
    }
    for (const name of PAGE_EVENTS) window.addEventListener(name, handlers[name], true);
  }
  function stop() {
    if (!state) return;
    stopEditing();
    stopLayout();
    for (const name of PAGE_EVENTS) window.removeEventListener(name, handlers[name], true);
    state.toolbarDrag?.destroy();
    state.cardDrags.forEach((drag) => drag.destroy());
    clearTimeout(state.recaptureTimer);
    clearTimeout(state.flashTimer);
    state.shot?.bitmap.close?.();
    state.host.remove();
    state = null;
  }

  window.__tabazingPageTools = {
    start, stop, running: () => !!state, parseFontStack, renderedFont, cssSelector, distancesBetween, stylesText, contrastOf, hexOf,
    cropBox, countWords, markSkippedLevels, outlineMarkdown, gridColumns, overflowBy, pageSlices, metaChecks, cleanGrid,
  };
})();
