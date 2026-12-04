// The Accessibility check page tool (Ctrl+Alt+Y; classic script, no imports): axe-core's rules run over the page in short
// batches while the page stays responsive, and what they find is listed in a panel (a score, counts by severity, filters by
// severity and by rule, a search, each rule with why it matters, how to fix it and the WCAG success criterion it is about)
// and marked on the page (each element outlined and badged in its severity's colour). Expanding a finding shows its HTML and
// a CSS selector to copy; Show on the page scrolls to the element and flashes it. The report copies as Markdown or JSON.
// The tab order view numbers what the keyboard reaches, in the order Tab goes, joined by lines, and flags where the order
// jumps around the page and (as far as can be told) what shows no focus indicator.
// Never declared in the manifest: the background injects it into a page's top frame only when the tool is asked for, right
// after axe-core (utils/vendor/axe.min.js) and the tool's rules (utils/accessibility.js). The shortcut again closes it.
//
// The page is untrusted: everything is in a closed shadow root (the page can't reach in or restyle it), what the page says
// (its HTML, its texts) is shown as text, and keys pressed in the panel go no further than the panel.
//
// Cheap on any page: nothing runs while the tool is closed; the check stops as it closes; the marks are placed in one frame
// after a scroll or a resize, only those near the screen (IntersectionObserver), and only when something could have moved
// them (scrolling, the window or a marked element changing size).
//
// Idempotent: a live copy makes later copies no-ops; one orphaned by an extension reload is taken down and replaced.
(() => {
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingAccessibility;
  if (existing && existing.alive()) return;
  if (existing) existing.stop();
  const rules = globalThis.__tabazingAccessibilityRules, axe = globalThis.axe;
  if (!rules || !axe) return;

  const GROUP_STEP = 50; // findings a rule lists before a "Show more" row, and how many each adds
  const MARKS_MAX = 1500; // elements marked on the page at most
  const ORDER_MAX = 1000; // elements numbered in the tab order view at most
  const FOCUS_CHECK_MAX = 400; // elements whose focus indicator is checked at most
  const FOCUS_CHUNK = 25; // ...this many between two pauses
  const TOAST_MILLISECONDS = 2200;
  const FLASH_MILLISECONDS = 1600;
  const COLORS = { error: '#e5484d', warning: '#f59e0b', notice: '#3b82f6', order: '#7c3aed' };
  const ICONS = {
    logo: '<circle cx="8" cy="8" r="6.6"/><circle cx="8" cy="4.7" r="1.1" fill="currentColor" stroke="none"/><path d="M4.7 6.7 8 7.4l3.3-.7M8 7.4v2.3l-1.6 2.8M8 9.7l1.6 2.8"/>',
    order: '<path d="M2.5 4h2v8M2.5 12h4M9 4.5h4.5M9 8h4.5M9 11.5h4.5"/>',
    rerun: '<path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13 2.5v3h-3"/>',
    dock: '<rect x="2" y="3" width="12" height="10" rx="1.6"/><path d="M10 3v10"/>',
    close: '<path d="M4 4l8 8M12 4l-8 8"/>',
    search: '<circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2l3.3 3.3"/>',
    chevron: '<path d="M6 3.5 10.5 8 6 12.5"/>',
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8a1.3 1.3 0 0 0-1.3 1.3v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/>',
    markdown: '<rect x="1.5" y="3.5" width="13" height="9" rx="1.6"/><path d="M4 10.5v-5l2 2.4 2-2.4v5M11.5 5.5v5M10 9l1.5 1.5L13 9"/>',
    json: '<path d="M5.5 2.5c-1.7 0-1.7 1-1.7 2.5S3.3 7.6 2 8c1.3.4 1.8 1.5 1.8 3s0 2.5 1.7 2.5M10.5 2.5c1.7 0 1.7 1 1.7 2.5s.5 2.6 1.8 3c-1.3.4-1.8 1.5-1.8 3s0 2.5-1.7 2.5"/>',
    target: '<circle cx="8" cy="8" r="5"/><circle cx="8" cy="8" r="1.6"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2"/>',
    external: '<path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3"/>',
    check: '<circle cx="8" cy="8" r="6.5"/><path d="M5 8.2l2 2 4-4.2"/>',
  };

  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .root { --surface: rgba(255, 255, 255, .98); --raised: #f4f6fa; --text: #172033; --muted: #5d6779; --line: rgba(20, 30, 50, .12); --accent: #6d4aff; --accent-soft: rgba(109, 74, 255, .12);
      --shadow: 0 18px 48px rgba(15, 23, 42, .22), 0 2px 8px rgba(15, 23, 42, .12); --error: ${COLORS.error}; --warning: ${COLORS.warning}; --notice: ${COLORS.notice}; --order: ${COLORS.order};
      --error-soft: rgba(229, 72, 77, .12); --warning-soft: rgba(245, 158, 11, .14); --notice-soft: rgba(59, 130, 246, .12);
      font: 13px/1.45 system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; color: var(--text); -webkit-font-smoothing: antialiased; }
    @media (prefers-color-scheme: dark) { .root { --surface: rgba(22, 26, 36, .98); --raised: #1f2533; --text: #eef1f6; --muted: #9aa5b8; --line: rgba(255, 255, 255, .11); --accent: #9d86ff; --accent-soft: rgba(157, 134, 255, .16);
      --shadow: 0 18px 48px rgba(0, 0, 0, .55), 0 2px 8px rgba(0, 0, 0, .35); --error-soft: rgba(229, 72, 77, .2); --warning-soft: rgba(245, 158, 11, .2); --notice-soft: rgba(59, 130, 246, .2); } }
    .layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; z-index: 1; }
    .mark { position: fixed; top: 0; left: 0; border: 2px solid var(--color); border-radius: 3px; background: color-mix(in srgb, var(--color) 7%, transparent); will-change: transform; }
    .mark[data-severity="error"] { --color: var(--error); }
    .mark[data-severity="warning"] { --color: var(--warning); }
    .mark[data-severity="notice"] { --color: var(--notice); }
    .mark.dim { opacity: .35; }
    .badge { all: unset; position: absolute; top: -10px; inset-inline-start: -10px; min-width: 20px; height: 20px; padding: 0 5px; border-radius: 999px; background: var(--color); color: #fff;
      font: 700 11px/20px system-ui, sans-serif; text-align: center; font-variant-numeric: tabular-nums; box-shadow: 0 0 0 2px #fff, 0 2px 6px rgba(0, 0, 0, .3); pointer-events: auto; cursor: pointer; }
    .badge:hover { filter: brightness(1.1); transform: scale(1.08); }
    .badge:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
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
      background: var(--surface); border: 1px solid var(--line); border-radius: 16px; box-shadow: var(--shadow); -webkit-backdrop-filter: blur(16px) saturate(1.3); backdrop-filter: blur(16px) saturate(1.3);
      pointer-events: auto; overflow: hidden; z-index: 3; animation: enter .22s cubic-bezier(.2, .9, .3, 1.1); }
    .panel.start { inset-inline-end: auto; inset-inline-start: 16px; }
    .panel:focus { outline: none; }
    .root.busy .panel, .root.busy .badge { pointer-events: none; }
    .root.ordering .marks { opacity: .3; }
    .root.ordering .marks .badge { visibility: hidden; }
    @keyframes enter { from { opacity: 0; transform: translateY(-6px) scale(.99); } }
    svg.icon { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; flex: none; }
    button { font: inherit; color: inherit; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .head { display: flex; align-items: center; gap: 8px; padding: 12px 12px 10px 14px; padding-inline: 14px 10px; }
    .logo { width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; color: #fff; background: linear-gradient(135deg, #8b6bff, #5b3df5); box-shadow: 0 4px 12px rgba(109, 74, 255, .35); flex: none; }
    .logo svg.icon { width: 18px; height: 18px; stroke-width: 1.4; }
    .title { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -.01em; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .icon-button { all: unset; width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; color: var(--muted); cursor: pointer; flex: none; }
    .icon-button:hover { background: var(--line); color: var(--text); }
    .icon-button:focus-visible, .toggle:focus-visible, .chip:focus-visible, .action:focus-visible, .row:focus-visible, .link:focus-visible, .small:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .icon-button:disabled { opacity: .4; cursor: default; background: transparent; }
    .toggle { all: unset; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--line); color: var(--text); font-weight: 550; font-size: 12px; cursor: pointer; white-space: nowrap; flex: none; }
    .toggle:hover { background: var(--raised); }
    .toggle[aria-pressed="true"] { background: var(--order); border-color: var(--order); color: #fff; }
    .progress { padding: 0 14px 10px; display: flex; flex-direction: column; gap: 6px; }
    .bar { height: 4px; border-radius: 999px; background: var(--line); overflow: hidden; }
    .fill { height: 100%; width: 0; border-radius: inherit; background: linear-gradient(90deg, #8b6bff, #5b3df5); transition: width .2s ease; }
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
    .chip:hover { border-color: var(--color); }
    .chip[aria-pressed="true"] { border-color: var(--color); box-shadow: inset 0 0 0 1px var(--color); }
    .chips.filtering .chip[aria-pressed="false"] { opacity: .5; }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--color); flex: none; }
    .dot.error { --color: var(--error); } .dot.warning { --color: var(--warning); } .dot.notice { --color: var(--notice); }
    .chip-count { font-variant-numeric: tabular-nums; font-weight: 700; }
    .filters { display: flex; gap: 8px; padding: 0 14px 12px; }
    select, input { font: inherit; color: var(--text); background: var(--raised); border: 1px solid var(--line); border-radius: 9px; height: 32px; min-width: 0; }
    select { flex: 0 1 46%; padding: 0 8px; cursor: pointer; }
    .search { flex: 1; position: relative; display: flex; align-items: center; }
    .search svg.icon { position: absolute; inset-inline-start: 9px; color: var(--muted); pointer-events: none; width: 14px; height: 14px; }
    .search input { width: 100%; padding-inline: 30px 8px; }
    select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; border-color: transparent; }
    .list { flex: 1 1 auto; min-height: 60px; overflow: auto; border-block: 1px solid var(--line); padding: 6px; scrollbar-width: thin; overscroll-behavior: contain; }
    .row { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 8px; border-radius: 9px; cursor: pointer; }
    .row:hover, .row.hovered { background: var(--raised); }
    .row .chevron { width: 14px; height: 14px; color: var(--muted); transition: transform .15s; }
    .row[aria-expanded="true"] .chevron { transform: rotate(90deg); }
    [dir="rtl"] .row .chevron { transform: scaleX(-1); }
    [dir="rtl"] .row[aria-expanded="true"] .chevron { transform: rotate(90deg); }
    .group-title { flex: 1; min-width: 0; font-weight: 600; }
    .count { min-width: 22px; padding: 1px 7px; border-radius: 999px; background: var(--soft, var(--line)); color: var(--text); font-weight: 700; font-size: 11px; text-align: center; font-variant-numeric: tabular-nums; }
    .group-row[data-severity="error"] { --soft: var(--error-soft); --color: var(--error); }
    .group-row[data-severity="warning"] { --soft: var(--warning-soft); --color: var(--warning); }
    .group-row[data-severity="notice"] { --soft: var(--notice-soft); --color: var(--notice); }
    .group-body { padding: 0 0 6px; padding-inline-start: 22px; }
    .about { margin: 2px 8px 8px; padding: 9px 10px; border-radius: 10px; background: var(--raised); color: var(--text); font-size: 12.5px; line-height: 1.5; }
    .about p { margin: 0 0 6px; }
    .links { display: flex; flex-wrap: wrap; gap: 6px 12px; }
    .link { display: inline-flex; align-items: center; gap: 4px; color: var(--accent); text-decoration: none; font-weight: 600; font-size: 12px; border-radius: 4px; }
    .link:hover { text-decoration: underline; }
    .link svg.icon { width: 12px; height: 12px; }
    .tag { color: var(--muted); font-size: 12px; font-weight: 600; }
    .finding-row { font-size: 12.5px; padding-block: 5px; }
    .finding-label { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .finding-selector { font: 12px/1.4 ui-monospace, "Cascadia Code", "SF Mono", Consolas, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .finding-note { color: var(--muted); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .finding-details { margin: 2px 8px 8px; padding: 10px; border-radius: 10px; border: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
    .label { color: var(--muted); font-size: 10.5px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; }
    .code { margin: 0; padding: 7px 9px; border-radius: 8px; background: var(--raised); font: 11.5px/1.5 ui-monospace, "Cascadia Code", "SF Mono", Consolas, monospace; white-space: pre-wrap; word-break: break-all; max-height: 9em; overflow: auto; }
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
    .small { all: unset; display: inline-flex; align-items: center; gap: 5px; padding: 5px 9px; border-radius: 8px; border: 1px solid var(--line); font-size: 12px; font-weight: 550; cursor: pointer; white-space: nowrap; }
    .small:hover { background: var(--raised); }
    .small.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .small.primary:hover { filter: brightness(1.08); }
    .small:disabled { opacity: .45; cursor: default; }
    .small svg.icon { width: 14px; height: 14px; }
    .more { all: unset; display: block; margin: 2px 8px 6px; padding: 5px 8px; border-radius: 8px; color: var(--accent); font-weight: 600; font-size: 12px; cursor: pointer; }
    .more:hover { background: var(--accent-soft); }
    .empty { padding: 26px 16px; text-align: center; color: var(--muted); display: flex; flex-direction: column; align-items: center; gap: 6px; }
    .empty svg.icon { width: 36px; height: 36px; color: #22a06b; stroke-width: 1.3; }
    .empty strong { color: var(--text); font-size: 14px; }
    .foot { display: flex; align-items: center; gap: 6px; padding: 10px 12px; flex-wrap: wrap; }
    .action { all: unset; display: inline-flex; align-items: center; gap: 6px; padding: 6px 11px; border-radius: 9px; border: 1px solid var(--line); font-weight: 550; font-size: 12px; cursor: pointer; white-space: nowrap; }
    .action:hover { background: var(--raised); }
    .action:disabled { opacity: .45; cursor: default; background: transparent; }
    .engine { margin-inline-start: auto; color: var(--muted); font-size: 11px; text-align: end; max-width: 46%; line-height: 1.35; }
    .toast { position: absolute; inset-block-end: 58px; left: 50%; transform: translateX(-50%); padding: 7px 12px; border-radius: 9px; background: #151b25; color: #f2f4f8; font-weight: 550; font-size: 12px;
      box-shadow: var(--shadow); opacity: 0; transition: opacity .15s; pointer-events: none; white-space: nowrap; }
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
  try {
    const sheet = new CSSStyleSheet(); // (not an inline style: a page whose CSP allows none still takes it)
    sheet.replaceSync(STYLE);
    shadow.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = STYLE;
    shadow.append(style);
  }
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
    const button = make('button', 'icon-button', testid);
    button.type = 'button';
    button.append(icon(name));
    button.setAttribute('aria-label', label);
    button.title = label;
    button.addEventListener('click', action);
    return button;
  };
  const smallButton = (testid, name, label, action, className = 'small') => {
    const button = make('button', className, testid);
    button.type = 'button';
    if (name) button.append(icon(name));
    button.append(label);
    button.addEventListener('click', action);
    return button;
  };

  // ---------------------------------------------------------------- the state
  let setup = null; // what the background gave: { texts, plurals, rules, dir, lang }
  let texts = {};
  let opened = false;
  let generation = 0; // a new check (or closing) makes the one running stop
  let scanning = false;
  let progress = 0;
  let findings = []; // { id, rule, severity, element, html, selector, details, contrast, pageWide }
  let ruleInfo = new Map(); // rule id -> { id, title, help, criteria, learnMore, impact, tags }
  let score = null;
  let checkedAt = null;
  let failed = false;
  const severityFilter = new Set();
  let ruleFilter = '', query = '';
  const expandedGroups = new Set(), expandedFindings = new Set();
  const groupLimits = new Map(); // rule id -> findings it lists
  let current = ''; // the row the list's arrow keys are on (its key)
  let orderOn = false;
  let orderItems = []; // { element, number, jump, positive, unseen }
  let unseenFocus = new Set(); // elements that showed no focus indicator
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

  const panel = make('section', 'panel', 'accessibility-panel');
  panel.tabIndex = -1;
  const head = make('div', 'head', 'accessibility-head');
  const logo = make('div', 'logo', 'accessibility-logo');
  logo.append(icon('logo'));
  const title = make('h2', 'title', 'accessibility-title');
  const orderToggle = make('button', 'toggle', 'accessibility-tab-order');
  orderToggle.type = 'button';
  orderToggle.setAttribute('aria-pressed', 'false');
  const orderLabel = make('span', null, 'accessibility-tab-order-label');
  orderToggle.append(icon('order'), orderLabel);
  orderToggle.addEventListener('click', () => setOrder(!orderOn));
  const rerunButton = iconButton('accessibility-rerun', 'rerun', '', () => check());
  const dockButton = iconButton('accessibility-dock', 'dock', '', () => panel.classList.toggle('start'));
  const closeButton = iconButton('accessibility-close', 'close', '', () => close());
  head.append(logo, title, orderToggle, rerunButton, dockButton, closeButton);

  const progressBox = make('div', 'progress', 'accessibility-progress');
  const bar = make('div', 'bar', 'accessibility-progress-bar');
  const barFill = make('div', 'fill', 'accessibility-progress-fill');
  bar.append(barFill);
  const status = make('div', 'status', 'accessibility-status');
  status.setAttribute('role', 'status');
  progressBox.append(bar, status);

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
  summary.append(scoreBox, chips);

  const filters = make('div', 'filters', 'accessibility-filters');
  const ruleSelect = make('select', null, 'accessibility-rule-filter');
  ruleSelect.addEventListener('change', () => { ruleFilter = ruleSelect.value; render(); });
  const searchBox = make('label', 'search', 'accessibility-search-box');
  const searchInput = make('input', null, 'accessibility-search');
  searchInput.type = 'search';
  searchInput.addEventListener('input', () => { query = searchInput.value; render(); });
  searchBox.append(icon('search'), searchInput);
  filters.append(ruleSelect, searchBox);

  const list = make('div', 'list', 'accessibility-list');
  list.setAttribute('role', 'region');
  const foot = make('div', 'foot', 'accessibility-foot');
  const copyReportButton = smallButton('accessibility-copy-report', 'markdown', '', () => copyReport('markdown'), 'action');
  const copyJsonButton = smallButton('accessibility-copy-json', 'json', '', () => copyReport('json'), 'action');
  const engine = make('div', 'engine', 'accessibility-engine');
  foot.append(copyReportButton, copyJsonButton, engine);
  const toast = make('div', 'toast', 'accessibility-toast');
  toast.setAttribute('role', 'status');
  panel.append(head, progressBox, summary, filters, list, foot, toast);
  panel.setAttribute('role', 'dialog');
  root.append(marksLayer, orderLayer, spotlight, panel);
  shadow.append(root);

  function applyTexts() {
    title.textContent = texts.title;
    panel.setAttribute('aria-label', texts.title);
    orderLabel.textContent = texts.tabOrder;
    orderToggle.title = texts.tabOrderHint;
    for (const [button, label] of [[rerunButton, texts.rerun], [dockButton, texts.dock], [closeButton, texts.close]]) { button.setAttribute('aria-label', label); button.title = label; }
    chips.setAttribute('aria-label', texts.severityFilter);
    for (const severity of rules.SEVERITIES) chipButtons[severity].label.textContent = texts[severity];
    ruleSelect.setAttribute('aria-label', texts.ruleFilter);
    searchInput.placeholder = texts.search;
    searchInput.setAttribute('aria-label', texts.search);
    list.setAttribute('aria-label', texts.findings);
    copyReportButton.lastChild.textContent = texts.copyReport;
    copyJsonButton.lastChild.textContent = texts.copyJson;
    engine.textContent = fill(texts.engine, { version: axe.version });
    root.dir = setup.dir === 'rtl' ? 'rtl' : 'ltr';
    root.lang = lang();
  }
  // (the button's text: a text node after its icon)
  copyReportButton.append(''); copyJsonButton.append('');

  // ---------------------------------------------------------------- checking the page
  const idle = () => new Promise((resolve) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => resolve(), { timeout: 120 }) : setTimeout(resolve, 0)));
  const impactOf = (rule, fallback) => safely(() => { const found = axe._audit.rules.find((item) => item.id === rule); return (found && found.impact) || fallback || 'moderate'; }, () => fallback || 'moderate');
  // Windowful tabs' own things on the page (this panel, drawings, notes...) aren't the page's.
  const ownElements = () => [...document.querySelectorAll('html > *, body > *')].filter((element) => element.localName.startsWith('windowful-') || element === host);
  const isPageWide = (element) => !element || element === document.documentElement || element === document.body || !!element.closest('head');
  function describeRule(id, violation) {
    const own = setup.rules && setup.rules[id];
    const tags = violation ? violation.tags : (rules.OWN_RULES[id] || {}).tags || [];
    const best = rules.isBestPractice(tags);
    return {
      id, tags, impact: violation ? impactOf(id, violation.impact) : (rules.OWN_RULES[id] || {}).impact || 'moderate',
      title: (own && own.title) || (violation && violation.help) || id,
      help: (own && own.help) || (violation && violation.description) || '',
      criteria: rules.criteriaOf(tags),
      learnMore: best && violation && /^https:\/\//.test(violation.helpUrl || '') ? violation.helpUrl.replace(/\?.*$/, '') : '',
    };
  }
  function contrastOf(rule, node) {
    if (rule !== 'color-contrast') return null;
    const check = [...(node.any || []), ...(node.all || [])].find((item) => item.data && item.data.fgColor);
    if (!check) return null;
    const { fgColor, bgColor, contrastRatio, expectedContrastRatio, fontSize, fontWeight } = check.data;
    return { foreground: fgColor, background: bgColor, ratio: Number(contrastRatio) || 0, expected: parseFloat(expectedContrastRatio) || 0, fontSize: fontSize || '', fontWeight: fontWeight || '' };
  }
  const detailsOf = (node) => String(node.failureSummary || '').split('\n').map((line) => line.trim()).filter(Boolean);

  async function check() {
    const token = ++generation;
    scanning = true; failed = false; progress = 0; score = null;
    findings = []; ruleInfo = new Map(); nextId = 1;
    expandedGroups.clear(); expandedFindings.clear(); groupLimits.clear();
    unseenFocus = new Set();
    hover(null);
    render();
    let batches = [];
    try { batches = rules.ruleBatches(axe.getRules()); } catch { batches = []; }
    const steps = batches.length + 1;
    const violated = new Map(), passed = new Map();
    try {
      for (let i = 0; i < batches.length; i++) {
        await idle();
        if (token !== generation) return;
        const exclude = ownElements();
        root.classList.add('busy'); // (the panel isn't the page: the colours behind text are read through it)
        let result;
        try {
          result = await axe.run(exclude.length ? { exclude } : document, {
            runOnly: { type: 'rule', values: batches[i] }, resultTypes: ['violations'], elementRef: true, selectors: false, iframes: false, preload: false, performanceTimer: false,
          });
        } finally { root.classList.remove('busy'); }
        if (token !== generation) return;
        for (const violation of result.violations) {
          violated.set(violation.id, impactOf(violation.id, violation.impact));
          if (!ruleInfo.has(violation.id)) ruleInfo.set(violation.id, describeRule(violation.id, violation));
          for (const node of violation.nodes) {
            const element = node.element && node.element.nodeType === 1 ? node.element : null;
            findings.push({
              id: nextId++, rule: violation.id, severity: rules.severityOf(violation.id, node.impact || violation.impact, violation.tags), element,
              html: String(node.html || ''), selector: element ? rules.cssSelector(element) : '', details: detailsOf(node), contrast: contrastOf(violation.id, node), pageWide: isPageWide(element),
            });
          }
        }
        for (const pass of result.passes) if (!violated.has(pass.id)) passed.set(pass.id, impactOf(pass.id, pass.impact));
        progress = (i + 1) / steps;
        render();
      }
      await idle();
      if (token !== generation) return;
      const order = readOrder();
      if (order.length) {
        const jumps = order.filter((item) => item.jump);
        if (jumps.length) {
          ruleInfo.set('tab-order', describeRule('tab-order', null));
          for (const item of jumps) findings.push({ id: nextId++, rule: 'tab-order', severity: rules.severityOf('tab-order', rules.OWN_RULES['tab-order'].impact, rules.OWN_RULES['tab-order'].tags), element: item.element, html: item.element.outerHTML.slice(0, 600), selector: rules.cssSelector(item.element), details: [], contrast: null, pageWide: false });
          violated.set('tab-order', rules.OWN_RULES['tab-order'].impact);
        } else passed.set('tab-order', rules.OWN_RULES['tab-order'].impact);
      }
    } catch {
      if (token !== generation) return;
      failed = true;
    }
    for (const id of violated.keys()) passed.delete(id);
    score = failed ? null : rules.scoreOf([...[...violated.values()].map((impact) => ({ impact, passed: false })), ...[...passed.values()].map((impact) => ({ impact, passed: true }))]);
    scanning = false; progress = 1;
    checkedAt = new Date();
    if (findings.length <= 30) for (const finding of findings) expandedGroups.add(finding.rule);
    render();
    say(null);
    if (orderOn) showOrder();
  }

  // ---------------------------------------------------------------- the list
  const visibleFindings = () => rules.filterFindings(findings, { severities: severityFilter, rule: ruleFilter, query }, Object.fromEntries(ruleInfo));
  function render() {
    progressBox.hidden = !scanning && !failed;
    barFill.style.width = Math.round(progress * 100) + '%';
    bar.hidden = failed;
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
    renderRuleOptions();
    const shown = visibleFindings();
    renderList(shown);
    renderMarks(shown);
    copyReportButton.disabled = copyJsonButton.disabled = scanning || failed;
  }
  function renderRuleOptions() {
    const counts = new Map();
    for (const finding of findings) counts.set(finding.rule, (counts.get(finding.rule) || 0) + 1);
    if (ruleFilter && !counts.has(ruleFilter)) ruleFilter = '';
    const options = [['', `${texts.allRules} (${formatNumber(findings.length)})`], ...[...counts].sort((a, b) => titleOf(a[0]).localeCompare(titleOf(b[0]), lang())).map(([rule, count]) => [rule, `${titleOf(rule)} (${formatNumber(count)})`])];
    const signature = JSON.stringify(options);
    if (ruleSelect.dataset.signature !== signature) {
      ruleSelect.replaceChildren(...options.map(([value, label]) => { const option = make('option', null, 'accessibility-rule-option', label); option.value = value; return option; }));
      ruleSelect.dataset.signature = signature;
    }
    ruleSelect.value = ruleFilter;
  }
  const rowKey = (kind, id) => kind + ':' + id;
  function renderList(shown) {
    const focusedKey = shadow.activeElement && shadow.activeElement.dataset ? shadow.activeElement.dataset.key : '';
    const keep = list.scrollTop;
    list.replaceChildren();
    if (failed) return;
    if (!shown.length) {
      if (scanning) return;
      const empty = make('div', 'empty', 'accessibility-empty');
      if (findings.length) empty.append(make('strong', null, 'accessibility-empty-title', texts.noMatches));
      else empty.append(icon('check'), make('strong', null, 'accessibility-empty-title', texts.noFindings), make('span', null, 'accessibility-empty-hint', texts.noFindingsHint));
      list.append(empty);
      return;
    }
    for (const group of rules.groupFindings(shown, Object.fromEntries(ruleInfo))) {
      const info = ruleInfo.get(group.rule) || describeRule(group.rule, null);
      const open = expandedGroups.has(group.rule);
      const groupRow = make('button', 'row group-row', 'accessibility-group');
      groupRow.type = 'button';
      groupRow.dataset.key = rowKey('group', group.rule);
      groupRow.dataset.rule = group.rule;
      groupRow.dataset.severity = group.severity;
      groupRow.setAttribute('aria-expanded', String(open));
      groupRow.append(icon('chevron'), make('span', 'dot ' + group.severity, 'accessibility-dot'), make('span', 'group-title', 'accessibility-group-title', info.title), make('span', 'count', 'accessibility-group-count', formatNumber(group.findings.length)));
      groupRow.querySelector('.dot').setAttribute('aria-label', texts[group.severity]);
      groupRow.addEventListener('click', () => toggleGroup(group.rule));
      groupRow.addEventListener('mouseenter', () => hoverGroup(group));
      groupRow.addEventListener('mouseleave', () => hover(null));
      list.append(groupRow);
      if (!open) continue;
      const body = make('div', 'group-body', 'accessibility-group-body');
      const about = make('div', 'about', 'accessibility-about');
      if (info.help) about.append(make('p', null, 'accessibility-help', info.help));
      const links = make('div', 'links', 'accessibility-links');
      for (const criterion of info.criteria) links.append(link(fill(texts.criterion, { number: criterion.number, level: criterion.level || 'A' }), criterion.url, 'accessibility-criterion'));
      if (!info.criteria.length) {
        links.append(make('span', 'tag', 'accessibility-best-practice', texts.bestPractice));
        if (info.learnMore) links.append(link(texts.learnMore, info.learnMore, 'accessibility-learn-more'));
      }
      about.append(links);
      body.append(about);
      const limit = groupLimits.get(group.rule) || GROUP_STEP;
      for (const finding of group.findings.slice(0, limit)) body.append(...findingRows(finding));
      if (group.findings.length > limit) {
        const more = make('button', 'more', 'accessibility-more', plural('more', Math.min(GROUP_STEP, group.findings.length - limit)));
        more.type = 'button';
        more.addEventListener('click', () => { groupLimits.set(group.rule, limit + GROUP_STEP); render(); });
        body.append(more);
      }
      list.append(body);
    }
    const rows = listRows();
    if (!rows.some((row) => row.dataset.key === current)) current = rows.length ? rows[0].dataset.key : '';
    for (const row of rows) row.tabIndex = row.dataset.key === current ? 0 : -1;
    list.scrollTop = keep;
    if (focusedKey) { const again = rows.find((row) => row.dataset.key === focusedKey); if (again) again.focus({ preventScroll: true }); }
  }
  function link(text, url, testid) {
    const anchor = make('a', 'link', testid, text);
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.append(icon('external'));
    return anchor;
  }
  function findingRows(finding) {
    const open = expandedFindings.has(finding.id);
    const row = make('button', 'row finding-row', 'accessibility-finding');
    row.type = 'button';
    row.dataset.key = rowKey('finding', finding.id);
    row.dataset.severity = finding.severity;
    row.setAttribute('aria-expanded', String(open));
    const label = make('span', 'finding-label', 'accessibility-finding-label');
    label.append(make('span', 'finding-selector', 'accessibility-finding-selector', finding.selector || (finding.pageWide ? texts.pageWide : finding.rule)));
    const note = finding.contrast ? fill(texts.contrast, { ratio: formatNumber(finding.contrast.ratio), expected: formatNumber(finding.contrast.expected) })
      : finding.pageWide ? texts.pageWide : rules.snippet(finding.html);
    label.append(make('span', 'finding-note', 'accessibility-finding-note', note));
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
    const showButton = smallButton('accessibility-show', 'target', texts.showOnPage, () => showOnPage(finding), 'small primary');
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
  function toggleGroup(rule) {
    if (expandedGroups.has(rule)) expandedGroups.delete(rule); else expandedGroups.add(rule);
    current = rowKey('group', rule);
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
  const groupKeyOf = (finding) => rowKey('group', finding.rule);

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
        if (forward) { if (!open) (finding ? toggleFinding(finding.id) : toggleGroup(key.slice(6))); else if (!finding && rows[at + 1]) focusRow(rows[at + 1].dataset.key); }
        else if (open) (finding ? toggleFinding(finding.id) : toggleGroup(key.slice(6)));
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
  // Opens the finding in the list (its rule too), shows it there and on the page.
  function selectFinding(finding) {
    if (!finding) return;
    severityFilter.clear(); ruleFilter = ''; query = ''; searchInput.value = '';
    expandedGroups.add(finding.rule);
    expandedFindings.add(finding.id);
    const group = rules.groupFindings(findings.filter((item) => item.rule === finding.rule)).find(Boolean);
    const index = group ? group.findings.indexOf(finding) : 0;
    if (index >= (groupLimits.get(finding.rule) || GROUP_STEP)) groupLimits.set(finding.rule, Math.ceil((index + 1) / GROUP_STEP) * GROUP_STEP);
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
    checkFocus(generation);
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
  const activeElement = () => { let element = document.activeElement; while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement; return element; };
  // Focuses each element in turn to see whether anything about it changes (best effort: only where the browser would show focus).
  async function checkFocus(token) {
    if (scanning) return;
    const items = orderItems.slice(0, FOCUS_CHECK_MAX);
    const before = shadow.activeElement;
    const unseen = new Set();
    say(texts.checkingFocus);
    for (let i = 0; i < items.length; i++) {
      if (token !== generation || !orderOn) break;
      const element = items[i].element;
      if (!element.isConnected) continue;
      const style = getComputedStyle(element);
      const resting = rules.focusStyle(style);
      try { element.focus({ preventScroll: true, focusVisible: true }); } catch { continue; }
      if (activeElement() !== element || !safely(() => element.matches(':focus-visible'), () => false)) continue;
      if (!rules.focusShows(resting, rules.focusStyle(getComputedStyle(element)))) unseen.add(element);
      if (i % FOCUS_CHUNK === FOCUS_CHUNK - 1) { element.blur(); await idle(); }
    }
    const focused = activeElement();
    if (focused && focused !== document.body && items.some((item) => item.element === focused)) focused.blur();
    if (before && before.isConnected) before.focus({ preventScroll: true });
    if (token !== generation || !orderOn) return;
    unseenFocus = unseen;
    for (const item of orderItems) if (unseen.has(item.element)) { item.badge.classList.add('unseen'); item.badge.title = [item.badge.title, texts.noFocus].filter(Boolean).join(' · '); }
    findings = findings.filter((finding) => finding.rule !== 'focus-visible');
    if (unseen.size) {
      ruleInfo.set('focus-visible', describeRule('focus-visible', null));
      const own = rules.OWN_RULES['focus-visible'];
      for (const element of unseen) findings.push({ id: nextId++, rule: 'focus-visible', severity: rules.severityOf('focus-visible', own.impact, own.tags), element, html: element.outerHTML.slice(0, 600), selector: rules.cssSelector(element), details: [], contrast: null, pageWide: false });
    } else ruleInfo.delete('focus-visible');
    render();
    say(plural('order', orderItems.length));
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
  function report() {
    const shown = visibleFindings();
    const counts = rules.countBySeverity(shown);
    const date = checkedAt || new Date();
    return {
      title: document.title, url: location.href, isoDate: date.toISOString(),
      date: safely(() => new Intl.DateTimeFormat(lang(), { dateStyle: 'medium', timeStyle: 'short' }).format(date), () => date.toISOString()),
      engine: fill(texts.engine, { version: axe.version }), score, severityCounts: counts,
      counts: rules.SEVERITIES.map((severity) => plural(severity + 's', counts[severity])).join(' · '),
      groups: rules.groupFindings(shown, Object.fromEntries(ruleInfo)).map((group) => ({ ...group, rule: ruleInfo.get(group.rule) || describeRule(group.rule, null) })),
    };
  }
  function copyReport(kind) {
    const value = kind === 'json' ? rules.jsonReport(report()) : rules.markdownReport(report(), {
      heading: texts.reportHeading, score: texts.score, severities: { error: texts.error, warning: texts.warning, notice: texts.notice },
      criterion: texts.criterion, bestPractice: texts.bestPractice, learnMore: texts.learnMore, none: texts.noFindings,
    });
    return copy(value);
  }

  // ---------------------------------------------------------------- opening and closing
  function open(given) {
    setup = given && typeof given === 'object' ? given : { texts: {} };
    texts = setup.texts || {};
    applyTexts();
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
    clearTimeout(flashTimer); clearTimeout(toastTimer);
    flashTimer = 0;
    hovered = null;
    findings = [];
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
