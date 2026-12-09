// The Accessibility check page tool (Ctrl+Alt+Y; classic script, no imports): all of axe-core's rules run over the page in
// short batches while the page stays responsive, then the checks axe-core can't make (utils/accessibility-checks/*.js: the
// keyboard, focus, modal dialogs, colours of controls, what moves, skip links, target sizes, text spacing, form fields), and
// what they find is listed in a panel: a score, counts by severity (and what needs checking by hand), the WCAG principles and
// success criteria held to the chosen target (WCAG 2.0, 2.1 or 2.2, A, AA or AAA), filters by severity, rule, standard and
// level, a search, the findings grouped by rule, success criterion or element, each rule with why it matters, how to fix it,
// every guideline it relates to (utils/wcag.js) and the pages about them. The findings are marked on the page (each element
// outlined and badged in its severity's colour). Expanding a finding shows its HTML and a CSS selector to copy; Show on the
// page scrolls to the element and flashes it. The report copies or downloads as Markdown, JSON or CSV. A colour vision
// preview shows the page as people with colour blindness see it.
// The tab order view numbers what the keyboard reaches, in the order Tab goes, joined by lines, and flags where the order
// jumps around the page and what showed no focus indicator.
// Never declared in the manifest: the background injects it into a page's top frame only when the tool is asked for, right
// after axe-core (utils/vendor/axe.min.js), the guidelines (utils/wcag.js), the tool's rules (utils/accessibility.js) and
// checks (utils/accessibility-checks/). The shortcut again closes it.
//
// The page is untrusted: everything is in a closed shadow root (the page can't reach in or restyle it), what the page says
// (its HTML, its texts) is shown as text, and keys pressed in the panel go no further than the panel.
//
// Cheap on any page: nothing runs while the tool is closed; the check stops as it closes (or with Stop, keeping what it found);
// each of the own checks has a few seconds and a cap on what it looks at (and says so in the panel's notes); the marks are
// placed in one frame after a scroll or a resize, only those near the screen (IntersectionObserver), and only when something
// could have moved them (scrolling, the window or a marked element changing size).
// The own checks focus the page's elements and press Tab on them as the keyboard would; each puts back focus, scrolling and
// any style it added before it returns.
//
// Idempotent: a live copy makes later copies no-ops; one orphaned by an extension reload is taken down and replaced.
(() => {
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingAccessibility;
  if (existing && existing.alive()) return;
  if (existing) existing.stop();
  const rules = globalThis.__tabazingAccessibilityRules, axe = globalThis.axe, ui = globalThis.__tabazingPageToolUi, arrowKeys = globalThis.__tabazingArrowKeys;
  const wcag = globalThis.__tabazingWcag, checks = globalThis.__tabazingAccessibilityChecks;
  if (!rules || !axe || !wcag) return;

  const GROUP_STEP = 50; // findings a group lists before a "Show more" row, and how many each adds
  const MARKS_MAX = 1500; // elements marked on the page at most
  const ORDER_MAX = 1000; // elements numbered in the tab order view at most
  const CHECKS = ['keyboard', 'focus', 'dialogs', 'bypass', 'motion', 'colors', 'target-size', 'text-spacing', 'forms']; // the own checks, in the order they run
  const CHECK_MILLISECONDS = 6000; // each own check's time at most
  const TABBABLES_MAX = 400; // elements in the tab order the own checks look at at most
  const VISIONS = ['none', 'protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia'];
  const FORMATS = ['markdown', 'json', 'csv'];
  const TARGET_KEY = 'accessibilityTarget'; // (KEY.ACCESSIBILITY_TARGET)
  const TOAST_MILLISECONDS = 2200;
  const FLASH_MILLISECONDS = 1600;
  const COLORS = { error: '#e5484d', warning: '#f59e0b', notice: '#3b82f6', review: '#0d9488', order: '#7c3aed' };
  const ICONS = {
    logo: '<circle cx="8" cy="8" r="6.6"/><circle cx="8" cy="4.7" r="1.1" fill="currentColor" stroke="none"/><path d="M4.7 6.7 8 7.4l3.3-.7M8 7.4v2.3l-1.6 2.8M8 9.7l1.6 2.8"/>',
    order: '<path d="M2.5 4h2v8M2.5 12h4M9 4.5h4.5M9 8h4.5M9 11.5h4.5"/>',
    rerun: '<path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13 2.5v3h-3"/>',
    dock: '<rect x="2" y="3" width="12" height="10" rx="1.6"/><path d="M10 3v10"/>',
    close: '<path d="M4 4l8 8M12 4l-8 8"/>',
    search: '<circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2l3.3 3.3"/>',
    chevron: '<path d="M6 3.5 10.5 8 6 12.5"/>',
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8a1.3 1.3 0 0 0-1.3 1.3v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/>',
    download: '<path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10"/>',
    stop: '<rect x="4" y="4" width="8" height="8" rx="1.5"/>',
    target: '<circle cx="8" cy="8" r="5"/><circle cx="8" cy="8" r="1.6"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2"/>',
    external: '<path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3"/>',
    check: '<circle cx="8" cy="8" r="6.5"/><path d="M5 8.2l2 2 4-4.2"/>',
  };

  const STYLE = `
    .root { --error: ${COLORS.error}; --warning: ${COLORS.warning}; --notice: ${COLORS.notice}; --review: ${COLORS.review}; --order: ${COLORS.order};
      --error-soft: rgba(229, 72, 77, .12); --warning-soft: rgba(245, 158, 11, .14); --notice-soft: rgba(59, 130, 246, .12); --review-soft: rgba(13, 148, 136, .12);
      font: 13px/1.45 var(--font); color: var(--text); -webkit-font-smoothing: antialiased; }
    @media (prefers-color-scheme: dark) { :host(:not([data-scheme="light"])) .root { --error-soft: rgba(229, 72, 77, .2); --warning-soft: rgba(245, 158, 11, .2); --notice-soft: rgba(59, 130, 246, .2); --review-soft: rgba(13, 148, 136, .24); } }
    :host([data-scheme="dark"]) .root { --error-soft: rgba(229, 72, 77, .2); --warning-soft: rgba(245, 158, 11, .2); --notice-soft: rgba(59, 130, 246, .2); --review-soft: rgba(13, 148, 136, .24); }
    .layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; z-index: 1; }
    .mark { position: fixed; top: 0; left: 0; border: 2px solid var(--color); border-radius: 3px; background: color-mix(in srgb, var(--color) 7%, transparent); will-change: transform; }
    .mark[data-severity="error"] { --color: var(--error); }
    .mark[data-severity="warning"] { --color: var(--warning); }
    .mark[data-severity="notice"] { --color: var(--notice); }
    .mark[data-severity="review"] { --color: var(--review); border-style: dashed; }
    .mark.dim { opacity: .35; }
    .badge { all: unset; position: absolute; top: -10px; inset-inline-start: -10px; min-width: 20px; height: 20px; padding: 0 5px; border-radius: 999px; background: var(--color); color: #fff;
      font: 700 11px/20px system-ui, sans-serif; text-align: center; font-variant-numeric: tabular-nums; box-shadow: 0 0 0 2px #fff, 0 2px 6px rgba(0, 0, 0, .3); pointer-events: auto; cursor: pointer; }
    .badge:hover { filter: brightness(1.1); transform: scale(1.08); }
    .spotlight { position: fixed; top: 0; left: 0; border-radius: 4px; outline: 3px solid var(--color, var(--accent)); outline-offset: 2px; background: color-mix(in srgb, var(--color, var(--accent)) 14%, transparent);
      box-shadow: 0 0 0 9999px rgba(15, 23, 42, .18); z-index: 2; pointer-events: none; transition: opacity .2s; }
    .spotlight.flash { animation: flash ${FLASH_MILLISECONDS}ms ease forwards; }
    @keyframes flash { 0%, 12%, 36% { outline-offset: 2px; } 24% { outline-offset: 8px; } 100% { opacity: 0; } }
    .order { z-index: 1; }
    .order svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
    .order .path { fill: none; stroke: var(--order); stroke-width: 1.6; stroke-opacity: .75; }
    .order .path.jump { stroke: var(--warning); stroke-width: 2.2; stroke-dasharray: 6 4; stroke-opacity: 1; }
    .order-badge { position: fixed; top: 0; left: 0; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px; background: var(--order); color: #fff; font: 700 11px/22px system-ui, sans-serif;
      text-align: center; font-variant-numeric: tabular-nums; box-shadow: 0 0 0 2px #fff, 0 2px 6px rgba(0, 0, 0, .3); will-change: transform; }
    .order-badge.jump { background: var(--warning); color: #1b1200; }
    .order-badge.unseen { background: var(--error); }
    .order-badge.jump::after, .order-badge.unseen::after { content: "!"; margin-inline-start: 2px; }
    .panel { position: fixed; inset-block: 16px; inset-inline-end: 16px; width: min(420px, calc(100vw - 32px)); max-height: calc(100vh - 32px); height: max-content; display: flex; flex-direction: column;
      pointer-events: auto; overflow: hidden; z-index: 3; }
    .panel.start { inset-inline-end: auto; inset-inline-start: 16px; }
    .root.busy .panel, .root.busy .badge { pointer-events: none; }
    .root.busy .stop { pointer-events: auto; }
    .root.ordering .marks { opacity: .3; }
    .root.ordering .marks .badge { visibility: hidden; }
    svg.icon { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; flex: none; }
    button { font: inherit; color: inherit; }
    .toggle { all: unset; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: var(--radius-control); border: 1px solid var(--outline); color: var(--text); font-weight: 600; font-size: 12px; cursor: pointer; white-space: nowrap; flex: none; }
    .toggle:hover { background: var(--hover); }
    .toggle[aria-pressed="true"] { background: var(--order); border-color: var(--order); color: #fff; }
    .progress { padding: 0 14px 10px; display: flex; flex-direction: column; gap: 6px; }
    .progress-line { display: flex; align-items: center; gap: 8px; }
    .progress-line .bar { flex: 1; }
    .bar { height: 4px; border-radius: 999px; background: var(--line); overflow: hidden; }
    .fill { height: 100%; width: 0; border-radius: inherit; background: var(--accent); transition: width .2s ease; }
    .status { color: var(--muted); font-size: 12px; }
    .summary { display: flex; align-items: center; gap: 12px; padding: 4px 14px 12px; }
    .score { position: relative; width: 58px; height: 58px; flex: none; display: grid; place-items: center; }
    .score svg { position: absolute; inset: 0; width: 100%; height: 100%; transform: rotate(-90deg); }
    .score circle { fill: none; stroke-width: 5; }
    .score .track { stroke: var(--line); }
    .score .arc { stroke: var(--score-color, var(--accent)); stroke-linecap: round; transition: stroke-dashoffset .5s ease; }
    .score-value { font-size: 18px; font-weight: 750; font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; flex: 1; min-width: 0; }
    .chip { all: unset; display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px 5px 8px; padding-inline: 8px 10px; border-radius: 999px; background: var(--soft); color: var(--text); font-size: 12px; font-weight: 550; cursor: pointer; border: 1px solid transparent; white-space: nowrap; }
    .chip[data-severity="error"] { --soft: var(--error-soft); --color: var(--error); }
    .chip[data-severity="warning"] { --soft: var(--warning-soft); --color: var(--warning); }
    .chip[data-severity="notice"] { --soft: var(--notice-soft); --color: var(--notice); }
    .chip[data-severity="review"] { --soft: var(--review-soft); --color: var(--review); }
    .chip:hover { border-color: var(--color); }
    .chip[aria-pressed="true"] { border-color: var(--color); box-shadow: inset 0 0 0 1px var(--color); }
    .chips.filtering .chip[aria-pressed="false"] { opacity: .5; }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--color); flex: none; }
    .dot.error { --color: var(--error); } .dot.warning { --color: var(--warning); } .dot.notice { --color: var(--notice); } .dot.review { --color: var(--review); }
    .chip-count { font-variant-numeric: tabular-nums; font-weight: 700; }
    .guidelines { display: flex; flex-direction: column; gap: 8px; padding: 0 14px 12px; }
    .principles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
    .principle { all: unset; box-sizing: border-box; display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 6px 8px; border-radius: 10px; background: var(--raised); border: 1px solid transparent; cursor: pointer; }
    .principle:hover { border-color: var(--outline); }
    .principle[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
    .principle-name { font-size: 11.5px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .principle-counts { display: flex; gap: 6px; font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .principle-counts .fail { color: var(--error); } .principle-counts .review { color: var(--review); } .principle-counts .pass { color: var(--success); }
    .options { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .options select { flex: 1 1 30%; min-width: 0; }
    .segmented { display: inline-flex; border: 1px solid var(--outline); border-radius: var(--radius-control); overflow: hidden; flex: none; }
    .segment { all: unset; padding: 4px 9px; font-size: 12px; font-weight: 600; cursor: pointer; color: var(--text); }
    .segment + .segment { border-inline-start: 1px solid var(--outline); }
    .segment:hover { background: var(--hover); }
    .segment[aria-pressed="true"] { background: var(--accent); color: var(--on-accent-base, #fff); }
    .filters { display: flex; gap: 8px; padding: 0 14px 12px; }
    select { flex: 0 1 46%; }
    .search { flex: 1; position: relative; display: flex; align-items: center; }
    .search svg.icon { position: absolute; inset-inline-start: 9px; color: var(--muted); pointer-events: none; width: 14px; height: 14px; }
    .search input { width: 100%; padding-inline: 30px 8px; }
    .list { flex: 1 1 auto; min-height: 60px; overflow: auto; border-block: 1px solid var(--line); padding: 6px; scrollbar-width: thin; overscroll-behavior: contain; }
    .row { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 8px; border-radius: 9px; cursor: pointer; }
    .row:hover, .row.hovered { background: var(--hover); }
    .row .chevron { width: 14px; height: 14px; color: var(--muted); transition: transform .15s; }
    .row[aria-expanded="true"] .chevron { transform: rotate(90deg); }
    [dir="rtl"] .row .chevron { transform: scaleX(-1); }
    [dir="rtl"] .row[aria-expanded="true"] .chevron { transform: rotate(90deg); }
    .group-title { flex: 1; min-width: 0; font-weight: 600; }
    .count { min-width: 22px; padding: 1px 7px; border-radius: 999px; background: var(--soft, var(--line)); color: var(--text); font-weight: 700; font-size: 11px; text-align: center; font-variant-numeric: tabular-nums; }
    .group-row[data-severity="error"] { --soft: var(--error-soft); --color: var(--error); }
    .group-row[data-severity="warning"] { --soft: var(--warning-soft); --color: var(--warning); }
    .group-row[data-severity="notice"] { --soft: var(--notice-soft); --color: var(--notice); }
    .group-row[data-severity="review"] { --soft: var(--review-soft); --color: var(--review); }
    .group-criteria { color: var(--muted); font-size: 11px; font-weight: 600; white-space: nowrap; flex: none; }
    .group-body { padding: 0 0 6px; padding-inline-start: 22px; }
    .about { margin: 2px 8px 8px; padding: 9px 10px; border-radius: 10px; background: var(--raised); color: var(--text); font-size: 12.5px; line-height: 1.5; }
    .about p { margin: 0 0 6px; }
    .links { display: flex; flex-wrap: wrap; gap: 6px 12px; }
    .link { display: inline-flex; align-items: center; gap: 4px; color: var(--accent); text-decoration: none; font-weight: 600; font-size: 12px; border-radius: 4px; }
    .link:hover { text-decoration: underline; }
    .link svg.icon { width: 12px; height: 12px; }
    .tag { color: var(--muted); font-size: 12px; font-weight: 600; }
    .criteria { display: flex; flex-direction: column; gap: 4px; margin: 0 0 8px; }
    .criterion { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; }
    .criterion-line { font-weight: 650; font-size: 12px; }
    .standards { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 8px; }
    .standard { display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--line); color: var(--text); font-size: 11px; font-weight: 600; text-decoration: none; white-space: nowrap; }
    a.standard:hover { border-color: var(--accent); color: var(--accent); }
    .standard.flag { border-style: dashed; color: var(--muted); }
    .about-label { margin: 6px 0 2px; color: var(--muted); font-size: 10.5px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; }
    .review-hint { color: var(--review); font-weight: 600; }
    .passed { margin: 6px 8px 4px; color: var(--muted); font-size: 12px; }
    .notes { margin: 0; padding: 8px 14px 0; padding-inline-start: 30px; color: var(--muted); font-size: 11.5px; }
    .notes li { margin: 1px 0; }
    .finding-row { font-size: 12.5px; padding-block: 5px; }
    .finding-label { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .finding-selector { font: 12px/1.4 var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .finding-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .finding-note { color: var(--muted); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .finding-details { margin: 2px 8px 8px; padding: 10px; border-radius: 10px; border: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
    .label { color: var(--muted); font-size: 10.5px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; }
    .code { margin: 0; padding: 7px 9px; border-radius: var(--radius-control); background: var(--raised); font: 11.5px/1.5 var(--mono); white-space: pre-wrap; word-break: break-all; max-height: 9em; overflow: auto; }
    .selector-line { display: flex; gap: 6px; align-items: flex-start; }
    .selector-line .code { flex: 1; min-width: 0; }
    .messages { margin: 0; padding-inline-start: 16px; color: var(--text); font-size: 12px; }
    .messages li { margin: 1px 0; }
    .messages li.lead { list-style: none; margin-inline-start: -16px; color: var(--muted); font-weight: 600; }
    .contrast { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; }
    .sample { padding: 3px 10px; border-radius: 6px; border: 1px solid var(--line); font-weight: 600; }
    .swatch { display: inline-flex; align-items: center; gap: 5px; color: var(--muted); }
    .swatch i { width: 14px; height: 14px; border-radius: 4px; border: 1px solid var(--line); display: inline-block; }
    .buttons { display: flex; flex-wrap: wrap; gap: 6px; }
    .more { all: unset; display: block; margin: 2px 8px 6px; padding: 5px 8px; border-radius: 8px; color: var(--accent); font-weight: 600; font-size: 12px; cursor: pointer; }
    .more:hover { background: var(--accent-soft); }
    .empty svg.icon { width: 36px; height: 36px; color: var(--success); }
    .foot { display: flex; align-items: center; gap: 6px; padding: 10px 12px; flex-wrap: wrap; }
    .foot select { flex: 0 1 auto; max-width: 9.5em; }
    .engine { margin-inline-start: auto; color: var(--muted); font-size: 11px; text-align: end; max-width: 46%; line-height: 1.35; }
    .toast { position: absolute; inset-block-end: 58px; opacity: 0; transition: opacity .15s; pointer-events: none; white-space: nowrap; animation: none; }
    .toast.shown { opacity: 1; }
    .clipboard { position: fixed; inset-block-start: 0; opacity: 0; pointer-events: none; }
    @media (prefers-reduced-motion: reduce) { .panel, .spotlight, .fill, .arc, .chevron, .toast { animation: none !important; transition: none !important; } }
    @media print { .root { display: none !important; } }
  `;

  // ---------------------------------------------------------------- the shadow root
  const host = document.createElement('windowful-accessibility');
  host.dataset.testid = 'accessibility-host';
  host.setAttribute('style', 'position:fixed!important;top:0!important;left:0!important;width:0!important;height:0!important;margin:0!important;padding:0!important;border:0!important;'
    + 'display:block!important;z-index:2147483646!important;overflow:visible!important;transform:none!important;filter:none!important;contain:none!important;opacity:1!important;'
    + 'pointer-events:none!important;');
  const shadow = host.attachShadow({ mode: 'closed' });
  ui.adopt(shadow, STYLE);
  ui.look(host);
  const SVG = 'http://www.w3.org/2000/svg';
  const make = (tag, className, testid, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (testid) element.dataset.testid = testid;
    if (text !== undefined && text !== null) element.textContent = text;
    return element;
  };
  const icon = (name) => {
    const element = document.createElementNS(SVG, 'svg');
    element.setAttribute('class', 'icon');
    element.setAttribute('viewBox', '0 0 16 16');
    element.setAttribute('aria-hidden', 'true');
    // (the extension's own drawings, never the page's text)
    element.innerHTML = ICONS[name];
    return element;
  };
  const iconButton = (testid, name, label, action) => {
    const button = make('button', 'icon-button ui-icon-button', testid);
    button.type = 'button';
    button.append(icon(name));
    button.setAttribute('aria-label', label);
    button.title = label;
    button.addEventListener('click', action);
    return button;
  };
  const smallButton = (testid, name, label, action, className = 'small ui-button ui-small') => {
    const button = make('button', className, testid);
    button.type = 'button';
    if (name) button.append(icon(name));
    button.append(label);
    button.addEventListener('click', action);
    return button;
  };

  // ---------------------------------------------------------------- the state
  let setup = null; // what the background gave: { texts, plurals, rules, target, dir, lang }
  let texts = {};
  let opened = false;
  let generation = 0; // a new check (or closing) makes the one running stop
  let scanning = false;
  let stopped = false; // Stop was pressed: what was found so far stays
  let progress = 0;
  let findings = []; // { id, rule, outcome, impact, severity, element, elementKey, html, selector, details, contrast, pageWide }
  let ruleInfo = new Map(); // rule id -> { id, title, help, impact, tags, criteria, primary, standards, sources, techniques, axeUrl, review, bestPractice, experimental }
  let outcomes = new Map(); // rule id -> { fail, review, pass } what each rule that had something to look at came to
  let notes = []; // what the check couldn't do: { key, values }
  let axeRules = new Map(); // rule id -> axe-core's { ruleId, tags, help, description, helpUrl }
  let elementKeys = new Map(); // element -> its number (the findings by element)
  let score = null;
  let checkedAt = null;
  let failed = false;
  let target = wcag.DEFAULT_TARGET;
  const severityFilter = new Set(), levelFilter = new Set();
  let ruleFilter = '', query = '', standardFilter = '', principleFilter = '';
  let groupBy = 'rule', vision = 'none', format = 'markdown';
  let focusAtStart = null; // what had focus on the page as the tool opened
  const expandedGroups = new Set(), expandedFindings = new Set();
  const groupLimits = new Map(); // group key -> findings it lists
  let current = ''; // the row the list's arrow keys are on (its key)
  let orderOn = false;
  let orderItems = []; // { element, number, jump, positive, unseen }
  let unseenFocus = new Set(); // elements that showed no focus indicator (the focus check)
  let hovered = null; // { element, severity } the spotlight is on
  let flashTimer = 0, toastTimer = 0;
  let nextId = 1;

  const lang = () => (setup && typeof setup.lang === 'string' && setup.lang) || 'en';
  const safely = (build, fallback) => { try { return build(); } catch { return fallback(); } };
  const numberFormat = () => safely(() => new Intl.NumberFormat(lang()), () => new Intl.NumberFormat('en'));
  const formatNumber = (number) => numberFormat().format(number);
  const fill = (template, values) => String(template || '').replace(/\{(\w+)\}/g, (whole, name) => (name in values ? values[name] : whole));
  const plural = (name, count) => {
    const forms = (setup && setup.plurals && setup.plurals[name]) || {};
    const category = safely(() => new Intl.PluralRules(lang()).select(count), () => 'other');
    return fill(forms[category] || forms.other || '{count}', { count: formatNumber(count) });
  };
  const titleOf = (rule) => { const info = ruleInfo.get(rule); return (info && info.title) || rule; };

  // ---------------------------------------------------------------- the panel
  const root = make('div', 'root', 'accessibility-root');
  const marksLayer = make('div', 'layer marks', 'accessibility-marks');
  const orderLayer = make('div', 'layer order', 'accessibility-order');
  const orderLines = document.createElementNS(SVG, 'svg');
  orderLines.dataset.testid = 'accessibility-order-lines';
  orderLines.setAttribute('aria-hidden', 'true');
  const orderPath = document.createElementNS(SVG, 'path');
  orderPath.setAttribute('class', 'path');
  const jumpPath = document.createElementNS(SVG, 'path');
  jumpPath.setAttribute('class', 'path jump');
  orderLines.append(orderPath, jumpPath);
  orderLayer.append(orderLines);
  orderLayer.hidden = true;
  const spotlight = make('div', 'spotlight', 'accessibility-spotlight');
  spotlight.hidden = true;

  const panel = make('section', 'panel ui-panel', 'accessibility-panel');
  panel.tabIndex = -1;
  const head = make('div', 'head ui-header', 'accessibility-head');
  const logo = make('div', 'logo ui-logo', 'accessibility-logo');
  logo.append(icon('logo'));
  const title = make('h2', 'title ui-title', 'accessibility-title');
  const orderToggle = make('button', 'toggle', 'accessibility-tab-order');
  orderToggle.type = 'button';
  orderToggle.setAttribute('aria-pressed', 'false');
  const orderLabel = make('span', null, 'accessibility-tab-order-label');
  orderToggle.append(icon('order'), orderLabel);
  orderToggle.addEventListener('click', () => setOrder(!orderOn));
  const rerunButton = iconButton('accessibility-rerun', 'rerun', '', () => check());
  const dockButton = iconButton('accessibility-dock', 'dock', '', () => { panelDrag?.reset(); panel.classList.toggle('start'); });
  const closeButton = iconButton('accessibility-close', 'close', '', () => close());
  closeButton.classList.add('ui-close');
  // (moved by its grip or its title bar, kept where it is put; docked again by the dock button)
  const draggable = globalThis.__tabazingDraggable;
  const panelGrip = draggable ? draggable.grip('accessibility-grip') : null;
  head.append(...(panelGrip ? [panelGrip] : []), logo, title, orderToggle, rerunButton, dockButton, closeButton);
  const panelDrag = draggable ? draggable.makeDraggable(panel, { handle: head, grip: panelGrip, kind: 'accessibility' }) : null;

  const progressBox = make('div', 'progress', 'accessibility-progress');
  const progressLine = make('div', 'progress-line', 'accessibility-progress-line');
  const bar = make('div', 'bar', 'accessibility-progress-bar');
  const barFill = make('div', 'fill', 'accessibility-progress-fill');
  bar.append(barFill);
  const stopButton = smallButton('accessibility-stop', 'stop', '', () => { stopped = true; render(); }, 'stop small ui-button ui-small');
  progressLine.append(bar, stopButton);
  const status = make('div', 'status', 'accessibility-status');
  status.setAttribute('role', 'status');
  progressBox.append(progressLine, status);

  const summary = make('div', 'summary', 'accessibility-summary');
  const scoreBox = make('div', 'score', 'accessibility-score');
  scoreBox.setAttribute('role', 'img');
  const ring = document.createElementNS(SVG, 'svg');
  ring.setAttribute('viewBox', '0 0 58 58');
  ring.setAttribute('aria-hidden', 'true');
  const RADIUS = 25, CIRCUMFERENCE = 2 * Math.PI * RADIUS;
  const track = document.createElementNS(SVG, 'circle'), arc = document.createElementNS(SVG, 'circle');
  for (const [circle, className] of [[track, 'track'], [arc, 'arc']]) {
    circle.setAttribute('class', className);
    circle.setAttribute('cx', '29'); circle.setAttribute('cy', '29'); circle.setAttribute('r', String(RADIUS));
  }
  arc.setAttribute('stroke-dasharray', String(CIRCUMFERENCE));
  arc.setAttribute('stroke-dashoffset', String(CIRCUMFERENCE));
  ring.append(track, arc);
  const scoreValue = make('span', 'score-value', 'accessibility-score-value', '–');
  scoreValue.setAttribute('aria-hidden', 'true');
  scoreBox.append(ring, scoreValue);
  const chips = make('div', 'chips', 'accessibility-chips');
  chips.setAttribute('role', 'group');
  const chipButtons = {};
  for (const severity of rules.SEVERITIES) {
    const chip = make('button', 'chip', 'accessibility-filter-' + severity);
    chip.type = 'button';
    chip.dataset.severity = severity;
    chip.setAttribute('aria-pressed', 'false');
    const dot = make('span', 'dot', 'accessibility-dot');
    const label = make('span', 'chip-label', 'accessibility-chip-label');
    const count = make('span', 'chip-count', 'accessibility-count-' + severity, '0');
    chip.append(dot, count, label);
    chip.addEventListener('click', () => {
      if (severityFilter.has(severity)) severityFilter.delete(severity); else severityFilter.add(severity);
      render();
    });
    chipButtons[severity] = { chip, count, label };
    chips.append(chip);
  }
  arrowKeys.rovingFocus(chips, { items: 'button', keyOf: (chip) => chip.dataset.severity });
  summary.append(scoreBox, chips);

  // The guidelines: the principles (what fails, needs a look, passes; a click filters), the target, the standard, the levels, the grouping.
  const guidelines = make('div', 'guidelines', 'accessibility-guidelines');
  const principles = make('div', 'principles', 'accessibility-principles');
  principles.setAttribute('role', 'group');
  const principleButtons = {};
  for (const principle of wcag.PRINCIPLES) {
    const button = make('button', 'principle', 'accessibility-principle-' + principle);
    button.type = 'button';
    button.dataset.principle = principle;
    button.setAttribute('aria-pressed', 'false');
    const name = make('span', 'principle-name', 'accessibility-principle-name');
    const counts = make('span', 'principle-counts', 'accessibility-principle-counts');
    counts.setAttribute('aria-hidden', 'true');
    const fail = make('span', 'fail', 'accessibility-principle-fail', '0'), review = make('span', 'review', 'accessibility-principle-review', '0'), pass = make('span', 'pass', 'accessibility-principle-pass', '0');
    counts.append(fail, review, pass);
    button.append(name, counts);
    button.addEventListener('click', () => { principleFilter = principleFilter === principle ? '' : principle; render(); });
    principleButtons[principle] = { button, name, fail, review, pass };
    principles.append(button);
  }
  arrowKeys.rovingFocus(principles, { items: 'button', keyOf: (button) => button.dataset.principle });
  const optionsRow = make('div', 'options', 'accessibility-options');
  const targetSelect = make('select', 'ui-select', 'accessibility-target');
  for (const id of wcag.TARGETS) {
    const { version, level } = wcag.parseTarget(id);
    const option = make('option', null, 'accessibility-target-option', `WCAG ${version} · ${level}`);
    option.value = id;
    targetSelect.append(option);
  }
  targetSelect.addEventListener('change', () => setTarget(targetSelect.value, true));
  const standardSelect = make('select', 'ui-select', 'accessibility-standard');
  standardSelect.addEventListener('change', () => { standardFilter = standardSelect.value; render(); });
  optionsRow.append(targetSelect, standardSelect);
  const viewRow = make('div', 'options', 'accessibility-view-options');
  const levels = make('div', 'segmented', 'accessibility-levels');
  levels.setAttribute('role', 'group');
  const levelButtons = {};
  for (const level of wcag.LEVELS) {
    const button = make('button', 'segment', 'accessibility-level-' + level, level);
    button.type = 'button';
    button.dataset.level = level;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => { if (levelFilter.has(level)) levelFilter.delete(level); else levelFilter.add(level); render(); });
    levelButtons[level] = button;
    levels.append(button);
  }
  arrowKeys.rovingFocus(levels, { items: 'button', keyOf: (button) => button.dataset.level });
  const grouping = make('div', 'segmented', 'accessibility-group-by');
  grouping.setAttribute('role', 'group');
  const groupButtons = {};
  for (const by of rules.GROUPINGS) {
    const button = make('button', 'segment', 'accessibility-group-by-' + by);
    button.type = 'button';
    button.dataset.by = by;
    button.setAttribute('aria-pressed', String(by === groupBy));
    button.addEventListener('click', () => setGrouping(by));
    groupButtons[by] = button;
    grouping.append(button);
  }
  arrowKeys.rovingFocus(grouping, { items: 'button', keyOf: (button) => button.dataset.by, current: (items) => items.find((item) => item.dataset.by === groupBy) });
  viewRow.append(levels, grouping);
  guidelines.append(principles, optionsRow, viewRow);

  const filters = make('div', 'filters', 'accessibility-filters');
  const ruleSelect = make('select', 'ui-select', 'accessibility-rule-filter');
  ruleSelect.addEventListener('change', () => { ruleFilter = ruleSelect.value; render(); });
  const searchBox = make('label', 'search', 'accessibility-search-box');
  const searchInput = make('input', 'ui-input', 'accessibility-search');
  searchInput.type = 'search';
  searchInput.addEventListener('input', () => { query = searchInput.value; render(); });
  searchBox.append(icon('search'), searchInput);
  filters.append(ruleSelect, searchBox);

  const notesList = make('ul', 'notes', 'accessibility-notes');
  notesList.hidden = true;
  const list = make('div', 'list', 'accessibility-list');
  list.setAttribute('role', 'region');
  const foot = make('div', 'foot', 'accessibility-foot');
  const formatSelect = make('select', 'ui-select', 'accessibility-format');
  for (const [kind, label] of [['markdown', 'Markdown'], ['json', 'JSON'], ['csv', 'CSV']]) { const option = make('option', null, 'accessibility-format-option', label); option.value = kind; formatSelect.append(option); }
  formatSelect.addEventListener('change', () => { format = FORMATS.includes(formatSelect.value) ? formatSelect.value : 'markdown'; });
  const copyReportButton = smallButton('accessibility-copy-report', 'copy', '', () => copyReport(), 'action ui-button ui-small');
  const downloadButton = smallButton('accessibility-download', 'download', '', () => downloadReport(), 'action ui-button ui-small');
  const visionSelect = make('select', 'ui-select', 'accessibility-vision');
  for (const kind of VISIONS) { const option = make('option', null, 'accessibility-vision-option'); option.value = kind; visionSelect.append(option); }
  visionSelect.addEventListener('change', () => setVision(visionSelect.value));
  const engine = make('div', 'engine', 'accessibility-engine');
  foot.append(formatSelect, copyReportButton, downloadButton, visionSelect, engine);
  const toast = make('div', 'toast ui-toast', 'accessibility-toast');
  toast.setAttribute('role', 'status');
  panel.append(head, progressBox, summary, guidelines, filters, notesList, list, foot, toast);
  panel.setAttribute('role', 'dialog');
  root.append(marksLayer, orderLayer, spotlight, panel);
  shadow.append(root);

  const VISION_TEXTS = { none: 'visionNone', protanopia: 'protanopia', deuteranopia: 'deuteranopia', tritanopia: 'tritanopia', achromatopsia: 'achromatopsia' };
  function applyTexts() {
    title.textContent = texts.title;
    panel.setAttribute('aria-label', texts.title);
    orderLabel.textContent = texts.tabOrder;
    orderToggle.title = texts.tabOrderHint;
    for (const [button, label] of [[rerunButton, texts.rerun], [dockButton, texts.dock], [closeButton, texts.close]]) { button.setAttribute('aria-label', label); button.title = label; }
    if (panelGrip) { panelGrip.setAttribute('aria-label', texts.move || ''); panelGrip.setAttribute('aria-description', texts.moveTip || ''); panelGrip.title = texts.moveTip || ''; }
    stopButton.lastChild.textContent = texts.stop;
    chips.setAttribute('aria-label', texts.severityFilter);
    for (const severity of rules.SEVERITIES) chipButtons[severity].label.textContent = texts[severity];
    principles.setAttribute('aria-label', texts.principles);
    for (const principle of wcag.PRINCIPLES) principleButtons[principle].name.textContent = texts[principle];
    targetSelect.setAttribute('aria-label', texts.target);
    targetSelect.title = texts.target;
    standardSelect.setAttribute('aria-label', texts.standardFilter);
    levels.setAttribute('aria-label', texts.levelFilter);
    for (const level of wcag.LEVELS) levelButtons[level].title = fill(texts.level, { level });
    grouping.setAttribute('aria-label', texts.groupBy);
    for (const by of rules.GROUPINGS) groupButtons[by].textContent = texts[{ rule: 'groupByRule', criterion: 'groupByCriterion', element: 'groupByElement' }[by]];
    ruleSelect.setAttribute('aria-label', texts.ruleFilter);
    searchInput.placeholder = texts.search;
    searchInput.setAttribute('aria-label', texts.search);
    notesList.setAttribute('aria-label', texts.notesHeading);
    list.setAttribute('aria-label', texts.findings);
    formatSelect.setAttribute('aria-label', texts.format);
    formatSelect.title = texts.format;
    copyReportButton.lastChild.textContent = texts.copyReport;
    downloadButton.lastChild.textContent = texts.download;
    visionSelect.setAttribute('aria-label', texts.vision);
    visionSelect.title = texts.vision;
    for (const option of visionSelect.options) option.textContent = texts[VISION_TEXTS[option.value]];
    engine.textContent = fill(texts.engine, { version: axe.version });
    root.dir = setup.dir === 'rtl' ? 'rtl' : 'ltr';
    root.lang = lang();
  }
  // (a button's text: a text node after its icon)
  stopButton.append(''); copyReportButton.append(''); downloadButton.append('');

  // ---------------------------------------------------------------- what each rule is about
  const idle = () => new Promise((resolve) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => resolve(), { timeout: 120 }) : setTimeout(resolve, 0)));
  const axeRuleOf = (id) => safely(() => axe._audit.rules.find((item) => item.id === id) || null, () => null);
  const impactOf = (id, fallback) => { const found = axeRuleOf(id); return (found && found.impact) || fallback || 'moderate'; };
  const ownRuleOf = (id) => {
    if (rules.OWN_RULES[id]) return rules.OWN_RULES[id];
    for (const name of CHECKS) { const module = checks && checks.modules[name]; if (module && module.rules[id]) return module.rules[id]; }
    return null;
  };
  const WCAG_URLS = { wcag20: 'https://www.w3.org/TR/WCAG20/', wcag21: 'https://www.w3.org/TR/WCAG21/', wcag22: 'https://www.w3.org/TR/WCAG22/' };
  function describeRule(id) {
    const given = setup.rules && setup.rules[id];
    const axeRule = axeRules.get(id), own = axeRule ? null : ownRuleOf(id);
    // (a check's own rule is tagged as axe-core would tag it, by its criteria)
    const tags = axeRule ? axeRule.tags : own ? own.criteria.map((number) => 'wcag' + number.replace(/\./g, '')) : [];
    const found = axeRule ? axeRuleOf(id) : null;
    const sources = wcag.standardsOf({ id, tags, criteria: own ? own.criteria : null, actIds: own ? own.act || [] : (found && found.actIds) || [], apg: own ? own.apg || '' : '' });
    return {
      id, tags, impact: own ? own.impact : impactOf(id, 'moderate'),
      title: (given && given.title) || (axeRule && axeRule.help) || id,
      help: (given && given.help) || (axeRule && axeRule.description) || '',
      sources, criteria: sources.criteria, standards: sources.standards, bestPractice: sources.bestPractice, experimental: sources.experimental,
      techniques: ((own && own.techniques) || []).map((technique) => ({ id: technique, url: wcag.techniqueUrl(technique) })).filter((technique) => technique.url),
      axeUrl: axeRule ? wcag.AXE_RULE_URL(id, axe.version) : '',
      primary: '', inTarget: true,
    };
  }
  const infoOf = (id) => { if (!ruleInfo.has(id)) ruleInfo.set(id, describeRule(id)); return ruleInfo.get(id); };
  // The other standards a rule is in, as badges ({ text, url }); `flags`: best practice, experimental too.
  function othersOf(info, flags = false) {
    const sources = info.sources, others = [];
    for (const standard of ['wcag20', 'wcag21', 'wcag22']) if (info.standards.includes(standard)) others.push({ text: wcag.STANDARD_NAMES[standard], url: WCAG_URLS[standard] });
    if (sources.section508) others.push({ text: wcag.STANDARD_NAMES.section508, url: wcag.STANDARD_URLS.section508 });
    if (sources.en301549.length) others.push({ text: `${wcag.STANDARD_NAMES.en301549} ${sources.en301549.join(', ')}`, url: wcag.STANDARD_URLS.en301549 });
    else if (sources.draftEn) others.push({ text: fill(texts.draftStandard, { name: wcag.STANDARD_NAMES.en301549 + ' V4' }), url: wcag.STANDARD_URLS.en301549 });
    if (sources.trustedTester.length) others.push({ text: `${wcag.STANDARD_NAMES.trustedTester} ${sources.trustedTester.join(', ')}`, url: wcag.STANDARD_URLS.trustedTester });
    if (sources.rgaa.length) others.push({ text: `${wcag.STANDARD_NAMES.rgaa} ${sources.rgaa.join(', ')}`, url: wcag.STANDARD_URLS.rgaa });
    if (sources.aria) others.push({ text: wcag.STANDARD_NAMES.aria, url: wcag.STANDARD_URLS.aria });
    if (flags && info.bestPractice) others.push({ text: texts.bestPractice, url: '', flag: true });
    if (flags && info.experimental) others.push({ text: texts.experimental, url: '', flag: true });
    return others;
  }
  // The pages to read about a rule beyond its criteria: the techniques, axe-core's page, the ACT rules, the APG pattern.
  function referencesOf(info) {
    const links = info.techniques.map((technique) => ({ text: fill(texts.technique, { id: technique.id }), url: technique.url, testid: 'accessibility-technique' }));
    if (info.axeUrl) links.push({ text: texts.axeRule, url: info.axeUrl, testid: 'accessibility-axe-rule' });
    for (const act of info.sources.act) links.push({ text: fill(texts.actRule, { id: act.id }), url: act.url, testid: 'accessibility-act-rule' });
    if (info.sources.apg) links.push({ text: fill(texts.apgPattern, { name: info.sources.apg.name }), url: info.sources.apg.url, testid: 'accessibility-apg' });
    return links;
  }

  // ---------------------------------------------------------------- rating against the target
  let ruleTable = {}; // rule id -> its info (what the rules' filters and groups read)
  let criteriaEntries = []; // [{ criterion, fail, review, pass }] the target's criteria the check had something to say about
  const ruleInTarget = (info) => !info.criteria.length || info.criteria.some((item) => wcag.inTarget(item, target));
  // Each finding's severity, the score and the criteria, for the target (again when it changes).
  function rate() {
    for (const info of ruleInfo.values()) {
      const inside = info.criteria.filter((item) => wcag.inTarget(item, target));
      info.inTarget = ruleInTarget(info);
      info.primary = (inside[0] || info.criteria[0] || {}).number || '';
    }
    for (const finding of findings) {
      const info = ruleInfo.get(finding.rule);
      finding.severity = rules.severityOf(finding.rule, finding.impact, info.tags, { outcome: finding.outcome, inTarget: info.inTarget });
    }
    ruleTable = Object.fromEntries(ruleInfo);
    const counted = [], results = [];
    for (const [id, entry] of outcomes) {
      const info = ruleInfo.get(id);
      if (!info || info.experimental) continue;
      const outcome = entry.fail ? 'fail' : entry.review ? 'review' : 'pass';
      if (info.inTarget && outcome !== 'review') counted.push({ impact: info.impact, passed: outcome === 'pass' });
      const criteria = info.criteria.filter((item) => wcag.inTarget(item, target));
      if (criteria.length) results.push({ criteria, outcome });
    }
    score = scanning || failed ? null : rules.scoreOf(counted);
    criteriaEntries = wcag.criteriaSummary(results);
  }
  function setTarget(value, save) {
    target = wcag.parseTarget(value).id;
    targetSelect.value = target;
    if (save) { try { chrome.storage.local.set({ [TARGET_KEY]: target }).catch(() => {}); } catch { /* (the extension was reloaded) */ } }
    rate();
    render();
  }
  function setGrouping(by) {
    if (!rules.GROUPINGS.includes(by) || by === groupBy) return;
    groupBy = by;
    expandedGroups.clear(); groupLimits.clear();
    current = '';
    if (findings.length <= 30) for (const finding of findings) expandedGroups.add(groupKeyOf(finding));
    render();
  }

  // ---------------------------------------------------------------- checking the page
  // Windowful tabs' own things on the page (this panel, drawings, notes...) aren't the page's.
  const ownElements = () => [...document.querySelectorAll('html > *, body > *')].filter((element) => element.localName.startsWith('windowful-') || element === host);
  const isOwn = (element) => {
    for (let node = element; node && node !== document.body && node !== document.documentElement; node = node.parentElement) if (node === host || node.localName.startsWith('windowful-')) return true;
    return false;
  };
  const isPageWide = (element) => !element || element === document.documentElement || element === document.body || !!element.closest('head');
  const htmlOf = (element) => (!element ? '' : isPageWide(element) ? element.cloneNode(false).outerHTML : element.outerHTML.slice(0, 600));
  function contrastOf(rule, node) {
    if (rule !== 'color-contrast' && rule !== 'color-contrast-enhanced') return null;
    const check = [...(node.any || []), ...(node.all || [])].find((item) => item.data && item.data.fgColor && item.data.bgColor);
    if (!check) return null;
    const { fgColor, bgColor, contrastRatio, expectedContrastRatio, fontSize, fontWeight } = check.data;
    return { foreground: fgColor, background: bgColor, ratio: Number(contrastRatio) || 0, expected: parseFloat(expectedContrastRatio) || 0, fontSize: fontSize || '', fontWeight: fontWeight || '' };
  }
  const detailsOf = (node) => {
    const lines = String(node.failureSummary || '').split('\n').map((line) => line.trim()).filter(Boolean);
    return lines.length ? lines : [...(node.any || []), ...(node.all || []), ...(node.none || [])].map((item) => item.message).filter(Boolean);
  };
  const formatValues = (values) => Object.fromEntries(Object.entries(values || {}).map(([name, value]) => [name, typeof value === 'number' ? formatNumber(value) : String(value)]));
  const textOfDetail = (item) => fill(texts[item.key] || item.key, formatValues(item.values));
  function record(id, outcome, count = 1) {
    infoOf(id);
    const entry = outcomes.get(id) || { fail: 0, review: 0, pass: 0 };
    entry[outcome] += count;
    outcomes.set(id, entry);
  }
  function addFinding(rule, { element = null, outcome = 'fail', impact = '', html, details = [], summary = '', contrast = null }) {
    const info = infoOf(rule);
    const pageWide = isPageWide(element);
    if (element && !pageWide && !elementKeys.has(element)) elementKeys.set(element, elementKeys.size + 1);
    findings.push({
      id: nextId++, rule, outcome, impact: impact || info.impact, severity: 'notice', element, elementKey: element && !pageWide ? elementKeys.get(element) : 0,
      html: html === undefined ? htmlOf(element) : String(html || ''), selector: element ? rules.cssSelector(element) : '', details, summary, contrast, pageWide,
    });
  }
  // Waits, but no longer than the check runs.
  const waitFor = (milliseconds, cancelled) => new Promise((resolve) => {
    const end = Date.now() + milliseconds;
    const tick = () => (cancelled() || Date.now() >= end ? resolve() : setTimeout(tick, Math.min(100, Math.max(0, end - Date.now()))));
    tick();
  });

  async function check() {
    const token = ++generation;
    scanning = true; stopped = false; failed = false; progress = 0; score = null;
    findings = []; ruleInfo = new Map(); outcomes = new Map(); notes = []; elementKeys = new Map(); nextId = 1; ruleTable = {}; criteriaEntries = [];
    expandedGroups.clear(); expandedFindings.clear(); groupLimits.clear();
    unseenFocus = new Set();
    hover(null);
    render();
    const closed = () => token !== generation;
    const cancelled = () => closed() || stopped;
    let axeList = [];
    try { axeList = axe.getRules(); } catch { axeList = []; }
    axeRules = new Map(axeList.map((rule) => [rule.ruleId, rule]));
    const batches = rules.ruleBatches(axeList);
    const modules = checks ? CHECKS.map((name) => checks.modules[name]).filter(Boolean) : [];
    const steps = batches.length + modules.length + 1;
    let done = 0;
    const advance = () => { done++; progress = done / steps; rate(); render(); };
    let context = null;
    try {
      if (modules.length) {
        context = checks.common.makeContext({ own: isOwn, shown: drawn, cap: TABBABLES_MAX, budget: CHECK_MILLISECONDS, cancelled, pause: idle, wait: (milliseconds) => waitFor(milliseconds, cancelled) });
        context.focusAtStart = focusAtStart;
        for (const module of modules) if (module.prepare) { try { module.prepare(context); } catch { /* (it runs without) */ } }
      }
      // axe-core's rules
      for (let i = 0; i < batches.length && !cancelled(); i++) {
        await idle();
        if (cancelled()) break;
        const exclude = ownElements();
        root.classList.add('busy'); // (the panel isn't the page: the colours behind text are read through it)
        let result;
        try {
          result = await axe.run(exclude.length ? { exclude } : document, {
            runOnly: { type: 'rule', values: batches[i] }, resultTypes: ['violations', 'incomplete'], elementRef: true, selectors: false, iframes: false, preload: false, performanceTimer: false,
          });
        } finally { root.classList.remove('busy'); }
        if (closed()) return;
        for (const [list, outcome] of [[result.violations, 'fail'], [result.incomplete, 'review']]) {
          for (const item of list) {
            record(item.id, outcome, item.nodes.length);
            for (const node of item.nodes) {
              const element = node.element && node.element.nodeType === 1 ? node.element : null;
              addFinding(item.id, { element, outcome, impact: node.impact || item.impact || impactOf(item.id), html: String(node.html || ''), details: detailsOf(node), contrast: contrastOf(item.id, node) });
            }
          }
        }
        for (const pass of result.passes) record(pass.id, 'pass');
        advance();
      }
      // the tab order
      if (!cancelled()) {
        await idle();
        const order = readOrder();
        if (order.length) {
          const jumps = order.filter((item) => item.jump);
          for (const item of jumps) addFinding('tab-order', { element: item.element });
          record('tab-order', jumps.length ? 'fail' : 'pass', Math.max(1, jumps.length));
        }
        advance();
      }
      // the checks axe-core can't make, each with its few seconds
      for (const module of modules) {
        if (cancelled()) break;
        await idle();
        if (cancelled()) break;
        const focused = shadow.activeElement;
        root.classList.add('busy');
        let result = null;
        try {
          context.startClock();
          result = await Promise.race([Promise.resolve().then(() => module.run(context)), waitFor(CHECK_MILLISECONDS * 2, closed).then(() => null)]);
        } catch { result = null; } finally {
          root.classList.remove('busy');
          if (!closed() && focused && focused.isConnected) focused.focus({ preventScroll: true });
        }
        if (closed()) return;
        if (result) {
          for (const item of result.findings) {
            const details = (item.details || []).map(textOfDetail);
            record(item.rule, item.outcome === 'review' ? 'review' : 'fail');
            addFinding(item.rule, { element: item.element || null, outcome: item.outcome === 'review' ? 'review' : 'fail', details, summary: details[0] || '' });
          }
          for (const id of result.checked || []) if (!outcomes.has(id)) record(id, 'pass');
          if (result.unseen) unseenFocus = new Set(result.unseen);
        }
        advance();
      }
    } catch {
      if (closed()) return;
      failed = true;
    }
    if (closed()) return;
    const frames = document.querySelectorAll('iframe, frame').length;
    const said = new Set();
    notes = [...(context ? context.notes : []),
      ...(frames ? [{ key: 'noteFrames', values: { count: frames } }] : []),
      ...(context && context.capped ? [{ key: 'noteTabsCapped', values: { count: context.cap } }] : []),
      ...(stopped ? [{ key: 'noteStopped', values: {} }] : []),
    ].filter((note) => { const key = note.key + JSON.stringify(note.values || {}); if (said.has(key)) return false; said.add(key); return true; });
    scanning = false; progress = 1;
    checkedAt = new Date();
    rate();
    if (findings.length <= 30) for (const finding of findings) expandedGroups.add(groupKeyOf(finding));
    // (the arrows start from the top of the final list, unless they are already in it)
    if (!list.contains(shadow.activeElement)) current = '';
    render();
    say(null);
    if (orderOn) showOrder();
  }

  // ---------------------------------------------------------------- the list
  const visibleFindings = () => rules.filterFindings(findings, { severities: severityFilter, rule: ruleFilter, query, standard: standardFilter, levels: levelFilter, principle: principleFilter }, ruleTable);
  const OUTCOME_TEXTS = { fail: 'outcomeFail', review: 'outcomeReview', pass: 'outcomePass' };
  function render() {
    progressBox.hidden = !scanning && !failed;
    barFill.style.width = Math.round(progress * 100) + '%';
    bar.hidden = failed;
    stopButton.hidden = !scanning;
    stopButton.disabled = stopped;
    status.textContent = failed ? texts.failed : scanning ? fill(texts.checking, { percent: formatNumber(Math.round(progress * 100)) }) : '';
    // the score
    scoreValue.textContent = score === null ? '–' : formatNumber(score);
    arc.setAttribute('stroke-dashoffset', String(CIRCUMFERENCE * (1 - (score || 0) / 100)));
    scoreBox.style.setProperty('--score-color', score === null ? 'var(--line)' : score >= 90 ? '#22a06b' : score >= 50 ? COLORS.warning : COLORS.error);
    scoreBox.setAttribute('aria-label', score === null ? texts.score : fill(texts.scoreLabel, { score: formatNumber(score) }));
    scoreBox.title = scoreBox.getAttribute('aria-label');
    // the counts and filters
    const counts = rules.countBySeverity(findings);
    for (const severity of rules.SEVERITIES) {
      chipButtons[severity].count.textContent = formatNumber(counts[severity]);
      chipButtons[severity].chip.setAttribute('aria-pressed', String(severityFilter.has(severity)));
      chipButtons[severity].chip.title = plural(severity + 's', counts[severity]);
    }
    chips.classList.toggle('filtering', severityFilter.size > 0);
    const byPrinciple = wcag.principlesSummary(criteriaEntries);
    for (const principle of wcag.PRINCIPLES) {
      const item = principleButtons[principle], tally = byPrinciple[principle];
      item.fail.textContent = formatNumber(tally.fail); item.review.textContent = formatNumber(tally.review); item.pass.textContent = formatNumber(tally.pass);
      const label = fill(texts.principleCounts, { name: texts[principle], fail: formatNumber(tally.fail), review: formatNumber(tally.review), pass: formatNumber(tally.pass) });
      item.button.setAttribute('aria-label', label);
      item.button.title = label;
      item.button.setAttribute('aria-pressed', String(principleFilter === principle));
    }
    targetSelect.value = target;
    for (const level of wcag.LEVELS) levelButtons[level].setAttribute('aria-pressed', String(levelFilter.has(level)));
    for (const by of rules.GROUPINGS) groupButtons[by].setAttribute('aria-pressed', String(by === groupBy));
    renderStandardOptions();
    renderRuleOptions();
    notesList.replaceChildren(...notes.map((note) => make('li', null, 'accessibility-note', textOfDetail(note))));
    notesList.hidden = scanning || !notes.length;
    const shown = visibleFindings();
    renderList(shown);
    renderMarks(shown);
    copyReportButton.disabled = downloadButton.disabled = scanning || failed;
  }
  function renderOptions(select, options) {
    const signature = JSON.stringify(options);
    if (select.dataset.signature !== signature) {
      select.replaceChildren(...options.map(([value, label]) => { const option = make('option', null, select.dataset.testid + '-option', label); option.value = value; return option; }));
      select.dataset.signature = signature;
    }
  }
  function renderRuleOptions() {
    const counts = new Map();
    for (const finding of findings) counts.set(finding.rule, (counts.get(finding.rule) || 0) + 1);
    if (ruleFilter && !counts.has(ruleFilter)) ruleFilter = '';
    renderOptions(ruleSelect, [['', `${texts.allRules} (${formatNumber(findings.length)})`], ...[...counts].sort((a, b) => titleOf(a[0]).localeCompare(titleOf(b[0]), lang())).map(([rule, count]) => [rule, `${titleOf(rule)} (${formatNumber(count)})`])]);
    ruleSelect.value = ruleFilter;
  }
  const standardName = (standard) => wcag.STANDARD_NAMES[standard] || texts[standard] || standard;
  function renderStandardOptions() {
    const counts = new Map();
    for (const finding of findings) for (const standard of (ruleTable[finding.rule] || {}).standards || []) counts.set(standard, (counts.get(standard) || 0) + 1);
    if (standardFilter && !counts.has(standardFilter)) standardFilter = '';
    renderOptions(standardSelect, [['', texts.allStandards], ...wcag.STANDARDS.filter((standard) => counts.has(standard)).map((standard) => [standard, `${standardName(standard)} (${formatNumber(counts.get(standard))})`])]);
    standardSelect.value = standardFilter;
  }
  const rowKey = (kind, id) => kind + ':' + id;
  const groupKeyOf = (finding) => rowKey('group', rules.groupKeyOf(finding, groupBy, ruleTable));
  // A group's row: its title and what it is about (a criterion's level, a rule's first criterion).
  function groupHeading(group) {
    if (group.by === 'criterion') {
      const criterion = wcag.criterion(group.criterion);
      return criterion ? { label: `${criterion.number} ${criterion.name}`, tag: criterion.level } : { label: texts.bestPractice, tag: '' };
    }
    if (group.by === 'element') return { label: group.element ? group.findings[0].selector : texts.pageWide, tag: '' };
    const info = ruleTable[group.rule] || infoOf(group.rule);
    const primary = info.primary ? wcag.criterion(info.primary) : null;
    return { label: info.title, tag: primary ? `${primary.number} · ${primary.level}` : info.experimental ? texts.experimental : texts.bestPractice };
  }
  function renderList(shown) {
    const focusedKey = shadow.activeElement && shadow.activeElement.dataset ? shadow.activeElement.dataset.key : '';
    const keep = list.scrollTop;
    list.replaceChildren();
    if (failed) return;
    if (!shown.length) {
      if (scanning) return;
      const empty = make('div', 'empty ui-empty', 'accessibility-empty');
      if (findings.length) empty.append(make('strong', null, 'accessibility-empty-title', texts.noMatches));
      else empty.append(icon('check'), make('strong', null, 'accessibility-empty-title', texts.noFindings), make('span', null, 'accessibility-empty-hint', texts.noFindingsHint));
      list.append(empty);
      return;
    }
    for (const group of rules.groupFindings(shown, ruleTable, groupBy)) {
      const key = rowKey('group', group.key);
      const open = expandedGroups.has(key);
      const groupRow = make('button', 'row group-row', 'accessibility-group');
      groupRow.type = 'button';
      groupRow.dataset.key = key;
      if (group.rule) groupRow.dataset.rule = group.rule;
      if (group.criterion) groupRow.dataset.criterion = group.criterion;
      groupRow.dataset.severity = group.severity;
      groupRow.setAttribute('aria-expanded', String(open));
      const heading = groupHeading(group);
      const dot = make('span', 'dot ' + group.severity, 'accessibility-dot');
      dot.setAttribute('aria-label', texts[group.severity]);
      groupRow.append(icon('chevron'), dot, make('span', 'group-title', 'accessibility-group-title', heading.label));
      if (heading.tag) groupRow.append(make('span', 'group-criteria', 'accessibility-group-criteria', heading.tag));
      groupRow.append(make('span', 'count', 'accessibility-group-count', formatNumber(group.findings.length)));
      groupRow.addEventListener('click', () => toggleGroup(key));
      groupRow.addEventListener('mouseenter', () => hoverGroup(group));
      groupRow.addEventListener('mouseleave', () => hover(null));
      list.append(groupRow);
      if (!open) continue;
      const body = make('div', 'group-body', 'accessibility-group-body');
      if (group.by === 'rule') body.append(aboutBox(ruleTable[group.rule] || infoOf(group.rule), group.findings.some((finding) => finding.outcome === 'review')));
      else if (group.by === 'criterion' && wcag.criterion(group.criterion)) body.append(criterionBox(wcag.criterion(group.criterion)));
      const limit = groupLimits.get(group.key) || GROUP_STEP;
      for (const finding of group.findings.slice(0, limit)) body.append(...findingRows(finding));
      if (group.findings.length > limit) {
        const more = make('button', 'more', 'accessibility-more', plural('more', Math.min(GROUP_STEP, group.findings.length - limit)));
        more.type = 'button';
        more.addEventListener('click', () => { groupLimits.set(group.key, limit + GROUP_STEP); render(); });
        body.append(more);
      }
      list.append(body);
    }
    if (groupBy === 'criterion' && !scanning) {
      const passed = criteriaEntries.filter((entry) => wcag.statusOf(entry) === 'pass').length;
      if (passed) list.append(make('p', 'passed', 'accessibility-passed-criteria', plural('passedCriteria', passed)));
    }
    const rows = listRows();
    if (!rows.some((row) => row.dataset.key === current)) current = rows.length ? rows[0].dataset.key : '';
    for (const row of rows) row.tabIndex = row.dataset.key === current ? 0 : -1;
    list.scrollTop = keep;
    if (focusedKey) { const again = rows.find((row) => row.dataset.key === focusedKey); if (again) again.focus({ preventScroll: true }); }
  }
  function link(text, url, testid, className = 'link') {
    const anchor = make('a', className, testid, text);
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    if (className === 'link') anchor.append(icon('external'));
    return anchor;
  }
  // A criterion's line ("SC 2.4.7 Focus Visible · AA · WCAG 2.0, 2.1, 2.2") with its Understanding and How to Meet pages.
  function criterionLine(criterion) {
    const line = make('div', 'criterion', 'accessibility-criterion');
    line.dataset.criterion = criterion.number;
    line.append(make('span', 'criterion-line', 'accessibility-criterion-line', wcag.criterionLine(criterion)));
    if (!wcag.inTarget(criterion, target)) line.append(make('span', 'tag', 'accessibility-outside-target', texts.outsideTarget));
    line.append(link(fill(texts.understanding, { number: criterion.number }), criterion.understanding, 'accessibility-understanding'), link(texts.howToMeet, criterion.howToMeet, 'accessibility-how-to-meet'));
    return line;
  }
  function criterionBox(criterion) {
    const about = make('div', 'about', 'accessibility-about');
    const criteria = make('div', 'criteria', 'accessibility-criteria');
    criteria.append(criterionLine(criterion));
    about.append(criteria);
    return about;
  }
  // What a rule is about: its criteria, the other standards, why it matters and how to fix it, the pages to read.
  function aboutBox(info, review) {
    const about = make('div', 'about', 'accessibility-about');
    if (info.criteria.length) {
      const criteria = make('div', 'criteria', 'accessibility-criteria');
      for (const criterion of info.criteria) criteria.append(criterionLine(criterion));
      about.append(criteria);
    }
    const others = othersOf(info, true);
    if (others.length) {
      const badges = make('div', 'standards', 'accessibility-standards');
      for (const other of others) badges.append(other.url ? link(other.text, other.url, 'accessibility-standard-badge', 'standard') : make('span', 'standard flag', 'accessibility-standard-flag', other.text));
      about.append(badges);
    }
    if (info.help) about.append(make('p', null, 'accessibility-help', info.help));
    if (review) about.append(make('p', 'review-hint', 'accessibility-review-hint', texts.reviewHint));
    const references = referencesOf(info);
    if (references.length) {
      const links = make('div', 'links', 'accessibility-links');
      for (const item of references) links.append(link(item.text, item.url, item.testid));
      about.append(links);
    }
    return about;
  }
  // A finding's row says, by the grouping: its element (by rule), its rule (by criterion, by element), and a note.
  function findingRows(finding) {
    const open = expandedFindings.has(finding.id);
    const row = make('button', 'row finding-row', 'accessibility-finding');
    row.type = 'button';
    row.dataset.key = rowKey('finding', finding.id);
    row.dataset.rule = finding.rule;
    row.dataset.severity = finding.severity;
    row.setAttribute('aria-expanded', String(open));
    const label = make('span', 'finding-label', 'accessibility-finding-label');
    const where = finding.selector || (finding.pageWide ? texts.pageWide : finding.rule);
    const note = finding.contrast ? fill(texts.contrast, { ratio: formatNumber(finding.contrast.ratio), expected: formatNumber(finding.contrast.expected) })
      : finding.summary || (finding.pageWide ? texts.pageWide : rules.snippet(finding.html));
    if (groupBy === 'rule') label.append(make('span', 'finding-selector', 'accessibility-finding-selector', where));
    else label.append(make('span', 'finding-title', 'accessibility-finding-title', titleOf(finding.rule)));
    label.append(make('span', 'finding-note', 'accessibility-finding-note', groupBy === 'criterion' ? where : note));
    const dot = make('span', 'dot ' + finding.severity, 'accessibility-dot');
    dot.setAttribute('aria-label', texts[finding.severity]);
    row.append(icon('chevron'), dot, label);
    row.addEventListener('click', () => toggleFinding(finding.id));
    row.addEventListener('mouseenter', () => hover(finding));
    row.addEventListener('mouseleave', () => hover(null));
    row.addEventListener('focus', () => hover(finding));
    row.addEventListener('blur', () => hover(null));
    if (!open) return [row];
    const details = make('div', 'finding-details', 'accessibility-finding-details');
    if (groupBy !== 'rule') details.append(aboutBox(ruleTable[finding.rule] || infoOf(finding.rule), finding.outcome === 'review'));
    if (finding.contrast) details.append(contrastSample(finding.contrast));
    if (finding.details.length) {
      details.append(make('div', 'label', 'accessibility-details-label', texts.details));
      const messages = make('ul', 'messages', 'accessibility-messages');
      for (const line of finding.details) messages.append(make('li', /:$/.test(line) ? 'lead' : null, 'accessibility-message', line));
      details.append(messages);
    }
    if (finding.html) {
      details.append(make('div', 'label', 'accessibility-details-label', texts.html));
      details.append(make('pre', 'code', 'accessibility-html', finding.html.length > 2000 ? finding.html.slice(0, 2000) + '…' : finding.html));
    }
    if (finding.selector) {
      details.append(make('div', 'label', 'accessibility-details-label', texts.selector));
      const line = make('div', 'selector-line', 'accessibility-selector-line');
      line.append(make('code', 'code', 'accessibility-selector', finding.selector), smallButton('accessibility-copy-selector', 'copy', texts.copySelector, () => copy(finding.selector)));
      details.append(line);
    }
    const buttons = make('div', 'buttons', 'accessibility-finding-buttons');
    const showButton = smallButton('accessibility-show', 'target', texts.showOnPage, () => showOnPage(finding), 'small primary ui-button ui-small ui-primary');
    showButton.disabled = !canShow(finding);
    if (showButton.disabled) showButton.title = finding.pageWide ? texts.pageWide : texts.notShown;
    buttons.append(showButton);
    details.append(buttons);
    return [row, details];
  }
  function contrastSample(contrast) {
    const box = make('div', 'contrast', 'accessibility-contrast');
    const sample = make('span', 'sample', 'accessibility-contrast-sample', 'Aa');
    sample.style.color = contrast.foreground;
    sample.style.background = contrast.background;
    const swatch = (label, color) => { const item = make('span', 'swatch', 'accessibility-swatch'); const chip = make('i', null, 'accessibility-swatch-color'); chip.style.background = color; item.append(chip, `${label} ${color}`); return item; };
    box.append(sample, make('strong', null, 'accessibility-contrast-ratio', fill(texts.contrast, { ratio: formatNumber(contrast.ratio), expected: formatNumber(contrast.expected) })), swatch(texts.textColor, contrast.foreground), swatch(texts.backgroundColor, contrast.background));
    return box;
  }
  function toggleGroup(key) {
    if (expandedGroups.has(key)) expandedGroups.delete(key); else expandedGroups.add(key);
    current = key;
    render();
    focusRow(current);
  }
  function toggleFinding(id) {
    if (expandedFindings.has(id)) expandedFindings.delete(id); else expandedFindings.add(id);
    current = rowKey('finding', id);
    render();
    focusRow(current);
  }
  const listRows = () => [...list.querySelectorAll('.row')];
  function focusRow(key) {
    const row = listRows().find((item) => item.dataset.key === key);
    if (!row) return;
    current = key;
    for (const item of listRows()) item.tabIndex = item === row ? 0 : -1;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
  }
  const findingOf = (key) => findings.find((finding) => rowKey('finding', finding.id) === key);

  // The list's keys: up and down through its rows, right opens (or goes in), left closes (or goes up), Enter shows a finding on the page.
  function onListKey(event) {
    const row = event.target.closest && event.target.closest('.row');
    if (!row || !list.contains(row)) return;
    const rows = listRows(), at = rows.indexOf(row), key = row.dataset.key;
    const finding = key.startsWith('finding:') ? findingOf(key) : null;
    const open = row.getAttribute('aria-expanded') === 'true';
    let handled = true;
    switch (event.key) {
      case 'ArrowDown': if (at < rows.length - 1) focusRow(rows[at + 1].dataset.key); break;
      case 'ArrowUp': if (at > 0) focusRow(rows[at - 1].dataset.key); break;
      case 'Home': focusRow(rows[0].dataset.key); break;
      case 'End': focusRow(rows[rows.length - 1].dataset.key); break;
      case 'ArrowRight': case 'ArrowLeft': {
        const forward = (event.key === 'ArrowRight') !== (root.dir === 'rtl');
        if (forward) { if (!open) (finding ? toggleFinding(finding.id) : toggleGroup(key)); else if (!finding && rows[at + 1]) focusRow(rows[at + 1].dataset.key); }
        else if (open) (finding ? toggleFinding(finding.id) : toggleGroup(key));
        else if (finding) focusRow(groupKeyOf(finding));
        break;
      }
      case 'Enter': if (finding) showOnPage(finding); else handled = false; break;
      default: handled = false;
    }
    if (handled) event.preventDefault();
  }
  list.addEventListener('keydown', onListKey);
  // Keys in the panel are the panel's (the page doesn't hear them); Esc empties the search, else closes the tool.
  function onPanelKey(event) {
    event.stopPropagation();
    if (event.type !== 'keydown') return;
    if (event.target === panel && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && listRows().length) { event.preventDefault(); focusRow(current || listRows()[0].dataset.key); return; }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (event.target === searchInput && searchInput.value) { searchInput.value = ''; query = ''; render(); return; }
    close();
  }
  for (const type of ['keydown', 'keyup', 'keypress']) panel.addEventListener(type, onPanelKey);

  // ---------------------------------------------------------------- on the page
  const marks = new Map(); // element -> { element, box, badge, severity, findings }
  const watched = new Map(); // element -> whether it is near the screen
  let intersection = null, resizing = null, placeFrame = 0;
  const canShow = (finding) => !!finding.element && !finding.pageWide && finding.element.isConnected;
  function watch(element) {
    if (watched.has(element)) return;
    watched.set(element, true);
    if (intersection) { watched.set(element, false); intersection.observe(element); }
    if (resizing) resizing.observe(element);
  }
  function startObserving() {
    if (typeof IntersectionObserver === 'function' && !intersection) {
      intersection = new IntersectionObserver((entries) => {
        for (const entry of entries) if (watched.has(entry.target)) watched.set(entry.target, entry.isIntersecting);
        schedulePlace();
      }, { rootMargin: '200px' });
    }
    if (typeof ResizeObserver === 'function' && !resizing) {
      resizing = new ResizeObserver(() => schedulePlace());
      resizing.observe(document.documentElement);
    }
    window.addEventListener('scroll', schedulePlace, { capture: true, passive: true });
    window.addEventListener('resize', schedulePlace, { passive: true });
  }
  function stopObserving() {
    if (intersection) { intersection.disconnect(); intersection = null; }
    if (resizing) { resizing.disconnect(); resizing = null; }
    watched.clear();
    window.removeEventListener('scroll', schedulePlace, { capture: true });
    window.removeEventListener('resize', schedulePlace);
    if (placeFrame) cancelAnimationFrame(placeFrame);
    placeFrame = 0;
  }
  function renderMarks(shown) {
    const wanted = rules.marksOf(shown.filter((finding) => canShow(finding))).slice(0, MARKS_MAX);
    const keep = new Set(wanted.map((mark) => mark.element));
    for (const [element, mark] of marks) if (!keep.has(element)) { mark.box.remove(); marks.delete(element); }
    for (const wantedMark of wanted) {
      let mark = marks.get(wantedMark.element);
      if (!mark) {
        const box = make('div', 'mark', 'accessibility-mark');
        const badge = make('button', 'badge', 'accessibility-mark-badge');
        badge.type = 'button';
        badge.tabIndex = -1;
        box.append(badge);
        mark = { element: wantedMark.element, box, badge, findings: [] };
        badge.addEventListener('click', () => selectFinding(mark.findings[0]));
        badge.addEventListener('mouseenter', () => hover(mark.findings[0]));
        badge.addEventListener('mouseleave', () => hover(null));
        marks.set(wantedMark.element, mark);
        marksLayer.append(box);
        box.hidden = true;
      }
      mark.findings = wantedMark.findings;
      mark.box.dataset.severity = wantedMark.severity;
      mark.badge.textContent = formatNumber(wantedMark.findings.length);
      const label = [...new Set(wantedMark.findings.map((finding) => titleOf(finding.rule)))].join(' · ');
      mark.badge.title = label;
      mark.badge.setAttribute('aria-label', label);
      watch(wantedMark.element);
    }
    schedulePlace();
  }
  // Opens the finding in the list (its group too), shows it there and on the page.
  function selectFinding(finding) {
    if (!finding) return;
    severityFilter.clear(); levelFilter.clear(); ruleFilter = ''; query = ''; standardFilter = ''; principleFilter = ''; searchInput.value = '';
    const key = groupKeyOf(finding);
    expandedGroups.add(key);
    expandedFindings.add(finding.id);
    const group = rules.groupFindings(findings.filter((item) => groupKeyOf(item) === key), ruleTable, groupBy).find(Boolean);
    const index = group ? group.findings.indexOf(finding) : 0;
    if (group && index >= (groupLimits.get(group.key) || GROUP_STEP)) groupLimits.set(group.key, Math.ceil((index + 1) / GROUP_STEP) * GROUP_STEP);
    render();
    focusRow(rowKey('finding', finding.id));
    flash(finding);
  }
  function hover(finding) {
    hovered = finding && canShow(finding) ? { elements: [finding.element], severity: finding.severity } : null;
    for (const row of list.querySelectorAll('.row.hovered')) row.classList.remove('hovered');
    if (finding) { const row = listRows().find((item) => item.dataset.key === rowKey('finding', finding.id)); if (row) row.classList.add('hovered'); }
    if (!hovered) { if (!flashTimer) spotlight.hidden = true; return; }
    for (const element of hovered.elements) watch(element);
    spotlight.classList.remove('flash');
    spotlight.style.setProperty('--color', COLORS[finding.severity]);
    schedulePlace();
  }
  function hoverGroup(group) {
    const first = group.findings.find(canShow);
    if (first) hover(first);
  }
  const reducedMotion = () => safely(() => matchMedia('(prefers-reduced-motion: reduce)').matches, () => false);
  function showOnPage(finding) {
    if (!canShow(finding)) return;
    finding.element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    flash(finding);
  }
  function flash(finding) {
    if (!canShow(finding)) return;
    hovered = { elements: [finding.element], severity: finding.severity };
    watch(finding.element);
    spotlight.style.setProperty('--color', COLORS[finding.severity]);
    spotlight.classList.remove('flash');
    void spotlight.offsetWidth; // (the animation starts again)
    spotlight.classList.add('flash');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { flashTimer = 0; spotlight.classList.remove('flash'); hovered = null; spotlight.hidden = true; }, FLASH_MILLISECONDS);
    schedulePlace();
  }
  function schedulePlace() { if (!placeFrame && opened) placeFrame = requestAnimationFrame(place); }
  // Every mark near the screen read first, then all placed: one layout per frame.
  function place() {
    placeFrame = 0;
    const reads = [];
    for (const mark of marks.values()) {
      if (watched.get(mark.element) === false || !mark.element.isConnected) { reads.push([mark, null]); continue; }
      reads.push([mark, mark.element.getBoundingClientRect()]);
    }
    const spot = hovered && hovered.elements[0].isConnected ? hovered.elements[0].getBoundingClientRect() : null;
    const order = orderOn ? orderReads() : null;
    for (const [mark, rect] of reads) {
      const shown = !!rect && (rect.width > 0 || rect.height > 0) && rect.bottom > -40 && rect.top < innerHeight + 40;
      mark.box.hidden = !shown;
      if (!shown) continue;
      mark.box.style.transform = `translate(${Math.round(rect.left)}px, ${Math.round(rect.top)}px)`;
      mark.box.style.width = Math.max(4, Math.round(rect.width)) + 'px';
      mark.box.style.height = Math.max(4, Math.round(rect.height)) + 'px';
    }
    spotlight.hidden = !spot;
    if (spot) {
      spotlight.style.transform = `translate(${Math.round(spot.left)}px, ${Math.round(spot.top)}px)`;
      spotlight.style.width = Math.max(4, Math.round(spot.width)) + 'px';
      spotlight.style.height = Math.max(4, Math.round(spot.height)) + 'px';
    }
    if (order) placeOrder(order);
  }

  // ---------------------------------------------------------------- the tab order
  const drawn = (element) => element.getClientRects().length > 0 && safely(() => getComputedStyle(element).visibility !== 'hidden', () => true);
  const pageRtl = () => safely(() => getComputedStyle(document.documentElement).direction === 'rtl', () => false);
  // What the keyboard reaches, in Tab's order, with where the order jumps back on the page and positive tabindex flagged.
  function readOrder() {
    const elements = rules.tabOrder(rules.tabbableElements(document.documentElement, drawn).filter((element) => element !== host)).slice(0, ORDER_MAX);
    const boxes = elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left + scrollX, top: rect.top + scrollY, right: rect.right + scrollX, bottom: rect.bottom + scrollY };
    });
    const jumps = rules.orderJumps(boxes, pageRtl());
    return elements.map((element, i) => ({ element, number: i + 1, jump: jumps[i], positive: element.tabIndex > 0 }));
  }
  function setOrder(on) {
    orderOn = on;
    orderToggle.setAttribute('aria-pressed', String(on));
    root.classList.toggle('ordering', on);
    if (on) showOrder(); else hideOrder();
  }
  function showOrder() {
    for (const item of orderItems) item.badge.remove();
    orderItems = readOrder().map((item) => {
      const badge = make('div', 'order-badge', 'accessibility-order-badge', formatNumber(item.number));
      const notes = [];
      if (item.jump) { badge.classList.add('jump'); notes.push(texts.jump); }
      if (item.positive) { badge.classList.add('jump'); notes.push(texts.positiveTabindex); }
      if (unseenFocus.has(item.element)) { badge.classList.add('unseen'); notes.push(texts.noFocus); }
      badge.title = notes.join(' · ');
      badge.hidden = true;
      orderLayer.append(badge);
      watch(item.element);
      return { ...item, badge };
    });
    orderLayer.hidden = false;
    say(plural('order', orderItems.length));
    schedulePlace();
  }
  function hideOrder() {
    for (const item of orderItems) item.badge.remove();
    orderItems = [];
    orderLayer.hidden = true;
    orderPath.setAttribute('d', ''); jumpPath.setAttribute('d', '');
  }
  // The badges near the screen and their neighbours (a line from or to one on screen), read.
  function orderReads() {
    const near = new Set();
    orderItems.forEach((item, i) => { if (watched.get(item.element) !== false) { near.add(i); if (i) near.add(i - 1); if (i < orderItems.length - 1) near.add(i + 1); } });
    const rects = new Map();
    for (const i of near) rects.set(i, orderItems[i].element.isConnected ? orderItems[i].element.getBoundingClientRect() : null);
    return rects;
  }
  function placeOrder(rects) {
    let lines = '', jumps = '';
    orderItems.forEach((item, i) => {
      const rect = rects.get(i);
      const shown = !!rect && watched.get(item.element) !== false && rect.bottom > -30 && rect.top < innerHeight + 30;
      item.badge.hidden = !shown;
      if (shown) item.badge.style.transform = `translate(${Math.round(rect.left - 8)}px, ${Math.round(rect.top - 10)}px)`;
      const before = i ? rects.get(i - 1) : null;
      if (rect && before && (shown || !orderItems[i - 1].badge.hidden)) {
        const segment = `M${Math.round(before.left + before.width / 2)} ${Math.round(before.top + before.height / 2)}L${Math.round(rect.left + rect.width / 2)} ${Math.round(rect.top + rect.height / 2)}`;
        if (item.jump) jumps += segment; else lines += segment;
      }
    });
    orderPath.setAttribute('d', lines);
    jumpPath.setAttribute('d', jumps);
  }
  // ---------------------------------------------------------------- the colour vision preview
  // The page as people with protanopia, deuteranopia, tritanopia or achromatopsia see it: an SVG colour matrix filter over the
  // whole page while one is chosen (the page's own filter put back after).
  let visionBox = null, savedFilter = null;
  function setVision(value) {
    vision = VISIONS.includes(value) ? value : 'none';
    visionSelect.value = vision;
    const style = document.documentElement.style;
    const colors = checks && checks.modules.colors;
    if (vision === 'none' || !colors) {
      if (savedFilter) {
        if (savedFilter.value) style.setProperty('filter', savedFilter.value, savedFilter.priority); else style.removeProperty('filter');
        if (!savedFilter.hadStyle && !document.documentElement.getAttribute('style')) document.documentElement.removeAttribute('style');
        savedFilter = null;
      }
      if (visionBox) { visionBox.remove(); visionBox = null; }
      return;
    }
    if (!visionBox) {
      visionBox = document.createElement('windowful-accessibility-vision');
      visionBox.dataset.testid = 'accessibility-vision-filters';
      visionBox.setAttribute('style', 'position:absolute!important;width:0!important;height:0!important;overflow:hidden!important;');
      const svg = document.createElementNS(SVG, 'svg');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
      for (const [kind, matrix] of Object.entries(colors.VISION)) {
        const filter = document.createElementNS(SVG, 'filter');
        filter.id = 'windowful-vision-' + kind;
        filter.setAttribute('color-interpolation-filters', 'linearRGB');
        const values = document.createElementNS(SVG, 'feColorMatrix');
        values.setAttribute('type', 'matrix');
        values.setAttribute('values', colors.matrixValues(matrix));
        filter.append(values);
        svg.append(filter);
      }
      visionBox.append(svg);
      document.documentElement.append(visionBox);
    }
    if (!savedFilter) savedFilter = { value: style.getPropertyValue('filter'), priority: style.getPropertyPriority('filter'), hadStyle: document.documentElement.hasAttribute('style') };
    style.setProperty('filter', `url(#windowful-vision-${vision})`, 'important');
  }

  // ---------------------------------------------------------------- copying
  function say(message) {
    clearTimeout(toastTimer);
    if (!message) { toast.classList.remove('shown'); return; }
    toast.textContent = message;
    toast.classList.add('shown');
    toastTimer = setTimeout(() => toast.classList.remove('shown'), TOAST_MILLISECONDS);
  }
  async function copy(value) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(value);
      copied = true;
    } catch {
      const focused = shadow.activeElement;
      const area = make('textarea', 'clipboard', 'accessibility-clipboard');
      area.value = value;
      panel.append(area);
      area.select();
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      area.remove();
      if (focused) focused.focus({ preventScroll: true });
    }
    say(copied ? texts.copied : texts.copyFailed);
    return copied;
  }
  // A rule as the report has it: its criteria (each with its line and pages, whether the target has it), the other standards, the pages to read.
  const reportRule = (info, review) => ({
    id: info.id, title: info.title, help: info.help, review, bestPractice: info.bestPractice, experimental: info.experimental, standards: info.standards,
    criteria: info.criteria.map((criterion) => ({ ...criterion, line: wcag.criterionLine(criterion), inTarget: wcag.inTarget(criterion, target) })),
    others: othersOf(info), links: referencesOf(info).map(({ text, url }) => ({ text, url })),
  });
  function report() {
    const shown = visibleFindings();
    const counts = rules.countBySeverity(shown);
    const date = checkedAt || new Date();
    const { version, level } = wcag.parseTarget(target);
    const byPrinciple = wcag.principlesSummary(criteriaEntries);
    const seen = new Set(criteriaEntries.map((entry) => entry.criterion.number));
    return {
      title: document.title, url: location.href, isoDate: date.toISOString(),
      date: safely(() => new Intl.DateTimeFormat(lang(), { dateStyle: 'medium', timeStyle: 'short' }).format(date), () => date.toISOString()),
      engine: fill(texts.engine, { version: axe.version }), score, severityCounts: counts, target: `WCAG ${version} ${level}`, targetId: target,
      counts: rules.SEVERITIES.map((severity) => plural(severity + 's', counts[severity])).join(' · '),
      principles: wcag.PRINCIPLES.map((principle) => ({ name: texts[principle], ...byPrinciple[principle] })),
      criteria: criteriaEntries.map((entry) => {
        const outcome = wcag.statusOf(entry);
        return { ...entry.criterion, line: wcag.criterionLine(entry.criterion), outcome, status: texts[OUTCOME_TEXTS[outcome]], fail: entry.fail, review: entry.review, pass: entry.pass };
      }),
      notChecked: wcag.CRITERIA.filter((criterion) => wcag.inTarget(criterion, target) && !seen.has(criterion.number)).map((criterion) => ({ ...criterion, line: wcag.criterionLine(criterion) })),
      notes: notes.map(textOfDetail),
      groups: rules.groupFindings(shown, ruleTable, 'rule').map((group) => ({ ...group, rule: reportRule(ruleTable[group.rule] || infoOf(group.rule), group.findings.some((finding) => finding.outcome === 'review')) })),
    };
  }
  function reportText(kind) {
    if (kind === 'json') return rules.jsonReport(report());
    if (kind === 'csv') return rules.csvReport(report());
    return rules.markdownReport(report(), {
      heading: texts.reportHeading, score: texts.score, target: texts.target, severities: { error: texts.error, warning: texts.warning, notice: texts.notice, review: texts.review },
      principles: texts.principles, criteria: texts.criteriaHeading, notChecked: texts.notChecked, notes: texts.notesHeading, howToMeet: texts.howToMeet, outsideTarget: texts.outsideTarget,
      bestPractice: texts.bestPractice, experimental: texts.experimental, alsoIn: texts.alsoIn, references: texts.references, reviewHint: texts.reviewHint,
      failed: texts.outcomeFail, review: texts.outcomeReview, passed: texts.outcomePass, none: texts.noFindings,
    });
  }
  const copyReport = () => copy(reportText(format));
  const FILE_TYPES = { markdown: ['md', 'text/markdown;charset=utf-8'], json: ['json', 'application/json;charset=utf-8'], csv: ['csv', 'text/csv;charset=utf-8'] };
  function downloadReport() {
    const [extension, type] = FILE_TYPES[format];
    const url = URL.createObjectURL(new Blob([reportText(format)], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    const site = (location.hostname || 'page').replace(/[^\w.-]+/g, '-');
    anchor.download = `accessibility-${site}-${(checkedAt || new Date()).toISOString().slice(0, 10)}.${extension}`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // ---------------------------------------------------------------- opening and closing
  function open(given) {
    setup = given && typeof given === 'object' ? given : { texts: {} };
    texts = setup.texts || {};
    target = wcag.parseTarget(setup.target).id;
    applyTexts();
    focusAtStart = checks ? checks.common.activeElement() : document.activeElement;
    if (!host.isConnected) document.documentElement.append(host);
    opened = true;
    startObserving();
    check();
    requestAnimationFrame(() => { if (opened) panel.focus({ preventScroll: true }); });
  }
  function close() {
    generation++;
    opened = false;
    scanning = false;
    stopObserving();
    for (const mark of marks.values()) mark.box.remove();
    marks.clear();
    if (orderOn) setOrder(false);
    setVision('none');
    clearTimeout(flashTimer); clearTimeout(toastTimer);
    flashTimer = 0;
    hovered = null;
    findings = [];
    focusAtStart = null;
    host.remove();
  }
  function toggle(given) { if (opened) close(); else open(given); }
  function stop() {
    close();
    if (window.__tabazingAccessibility === api) delete window.__tabazingAccessibility;
  }
  const api = { alive, stop, toggle, get opened() { return opened; } };
  window.__tabazingAccessibility = api;
})();
