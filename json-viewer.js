// The JSON viewer: a raw JSON document (an API's response, a .json file) shown as a tree you can fold, search and copy
// values and paths from, with the text itself as it came (Raw) and formatted (Pretty). The background puts it in a top frame,
// after utils/json-viewer.js, when hotkey.js finds a JSON document there (and Settings -> Behaviour -> JSON viewer is on).
// It takes over only a document the browser shows as plain text (its <pre>, and Chrome's pretty-print box): Firefox's own
// JSON viewer is left alone. The page's own text stays in it, hidden; the viewer is in a closed shadow root over it.
(() => {
  const JSON_VIEWER = 'tabazing:json-viewer'; // keep in sync with MESSAGE.JSON_VIEWER in utils/constants.js
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingJsonViewer;
  if (existing && existing.alive()) return;
  const rules = globalThis.__tabazingJsonRules;
  if (!rules) return;
  const api = { alive, host: null };
  window.__tabazingJsonViewer = api;

  const ROW = 22; // a row's height, in pixels (--row)
  const LINE = 20; // a line of a long string shown whole
  const LONG_LINES = 12; // the most lines a long string's row takes (its box scrolls past that)
  const CHARACTER = 7.8; // about how wide a character of the monospace font is
  const OVERSCAN = 12; // rows drawn above and below the visible ones
  const FIRST_ROWS = 2000; // at first, levels unfold while the rows stay under this
  const COLOURED_PRETTY = 600000; // the Pretty view is coloured up to this many characters (plain past that)
  const SLICE = 8; // milliseconds of search at a time, between which the page stays responsive
  const LEVELS = [1, 2, 3, 4, 5, 6];
  const REVEALED_MATCHES = 1000; // "Show only matches" unfolds the way to this many of them
  const ACCENT = /^#[0-9a-f]{6}$/i;

  // The document's own text, when the browser shows it as plain text: a <pre> first in its body (and Chrome's pretty-print
  // box). What other extensions put in it holds no text of its own (their hosts); a page with more is not plain text.
  function documentText() {
    const body = document.body;
    if (!body) return null;
    const [pre, ...others] = body.children;
    if (!pre || pre.tagName !== 'PRE' || others.some((element) => !element.classList.contains('json-formatter-container') && element.textContent.trim())) return null;
    return pre.textContent;
  }

  async function start() {
    if (api.host || !alive()) return;
    const text = documentText();
    if (text === null) return;
    const declared = rules.isJsonType(document.contentType);
    if (!declared && !rules.looksLikeJson(text)) return;
    const asked = chrome.runtime.sendMessage({ type: JSON_VIEWER, action: 'texts' }).catch(() => null);
    const parsed = rules.parseJson(text);
    // A text/plain document only when all of it is an object or an array; a JSON one even when it is invalid (it says where).
    if (!declared && !(parsed.ok && rules.isContainer(parsed.value))) return;
    const setup = await asked;
    if (!setup || !setup.texts || api.host) return;
    show(text, parsed, setup);
  }

  const STYLE = `
:host { all: initial; }
.viewer {
  --row: ${ROW}px; --line: ${LINE}px; --accent: #7DD3FC;
  --mono: ui-monospace, 'Cascadia Mono', 'SF Mono', Consolas, 'Liberation Mono', Menlo, monospace;
  --sans: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  --page: #ffffff; --bar: #f6f8fa; --raised: #ffffff; --text: #1f2328; --muted: #59636e; --line-colour: #e4e8ee; --outline: #d0d7de;
  --hover: rgba(15, 23, 42, 0.045); --guide: rgba(15, 23, 42, 0.1); --accent-ink: color-mix(in srgb, var(--accent) 52%, #000);
  --focus-row: color-mix(in srgb, var(--accent) 22%, transparent);
  --string: #b91c1c; --number: #1d4ed8; --keyword: #7c3aed; --property: #0369a1; --punctuation: #4d5768;
  --mark: #fde68a; --mark-current: #f59e0b; --error: #dc2626;
  position: fixed; inset: 0; display: flex; flex-direction: column; overflow: hidden;
  background: var(--page); color: var(--text); font: 13px/1.4 var(--sans); color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  .viewer {
    --page: #0d1117; --bar: #11161e; --raised: #151b25; --text: #f2f4f8; --muted: #a2acbd; --line-colour: #242c39; --outline: #3a4557;
    --hover: rgba(255, 255, 255, 0.04); --guide: rgba(255, 255, 255, 0.09); --accent-ink: var(--accent);
    --focus-row: color-mix(in srgb, var(--accent) 16%, transparent);
    --string: #fca5a5; --number: #93c5fd; --keyword: #c4b5fd; --property: #7dd3fc; --punctuation: #a2acbd;
    --mark: rgba(250, 204, 21, 0.32); --mark-current: rgba(245, 158, 11, 0.8); --error: #f87171;
    color-scheme: dark;
  }
}
[hidden] { display: none !important; }
.viewer:not([data-view="tree"]) .tree-only, .viewer[data-view="tree"] .text-only, .viewer.invalid .tree-only { display: none !important; }
button, select, input { font: inherit; color: inherit; }
button:focus-visible, select:focus-visible, a:focus-visible, .chip:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: 1px; }
.icon { inline-size: 16px; block-size: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; flex: none; }

.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 8px 12px; background: var(--bar); border-block-end: 1px solid var(--line-colour); }
.tabs { display: inline-flex; gap: 2px; padding: 2px; border-radius: 9px; background: var(--hover); border: 1px solid var(--line-colour); }
.tab { border: 0; background: transparent; color: var(--muted); font-weight: 600; padding: 4px 12px; border-radius: 7px; cursor: pointer; }
.tab:hover { color: var(--text); }
.tab[aria-selected="true"] { background: var(--raised); color: var(--text); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14), 0 0 0 1px var(--line-colour); }
.tab[aria-disabled="true"] { opacity: 0.4; cursor: default; }
.search { display: flex; align-items: center; gap: 2px; flex: 1 1 280px; max-inline-size: 480px; min-inline-size: 220px; block-size: 30px; box-sizing: border-box;
  padding-inline: 8px 2px; border: 1px solid var(--outline); border-radius: 8px; background: var(--raised); color: var(--muted); }
.search:focus-within { border-color: var(--accent-ink); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 24%, transparent); }
.search input { flex: 1; min-inline-size: 0; border: 0; outline: 0; background: transparent; color: var(--text); padding-inline: 6px; }
.search input::-webkit-search-cancel-button { display: none; }
.match-count { font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; padding-inline: 4px; }
.tools { display: flex; align-items: center; gap: 4px; }
.icon-button { display: inline-grid; place-items: center; inline-size: 28px; block-size: 28px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--muted); cursor: pointer; }
.icon-button:hover:not(:disabled) { background: var(--hover); color: var(--text); }
.icon-button:disabled { opacity: 0.4; cursor: default; }
.icon-button[aria-pressed="true"] { color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 18%, transparent); }
.button { display: inline-flex; align-items: center; gap: 6px; block-size: 30px; box-sizing: border-box; padding-inline: 10px 12px; border: 1px solid var(--outline); border-radius: 8px; background: var(--raised); color: var(--text); cursor: pointer; }
.button:hover { border-color: var(--accent-ink); }
.button[aria-pressed="true"] { border-color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 16%, var(--raised)); }
.select { block-size: 30px; box-sizing: border-box; border: 1px solid var(--outline); border-radius: 8px; background: var(--raised); color: var(--text); padding-inline: 8px; cursor: pointer; }
.divider { inline-size: 1px; block-size: 20px; background: var(--line-colour); margin-inline: 4px; }
.info { margin-inline-start: auto; color: var(--muted); font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }

.panels { position: relative; flex: 1; min-block-size: 0; }
.scroller, .text { position: absolute; inset: 0; overflow: auto; margin: 0; }
.tree { position: relative; min-inline-size: 100%; font: 13px/var(--row) var(--mono); outline: none; }
.row { position: absolute; inset-inline-start: 0; min-inline-size: 100%; box-sizing: border-box; block-size: var(--row); display: flex; align-items: center;
  white-space: pre; padding-inline: 6px 24px; cursor: default; outline: none; }
.row:hover { background: var(--hover); }
.row.focused { background: var(--focus-row); }
.row.focused:focus-visible::before { content: ''; position: absolute; inset-block: 0; inset-inline-start: 0; inline-size: 3px; background: var(--accent-ink); }
.row.current { box-shadow: inset 0 0 0 1px var(--mark-current); }
.row.tall { align-items: flex-start; inline-size: 100%; }
.guides { flex: none; align-self: stretch; inline-size: calc(var(--depth) * 18px); background-image: repeating-linear-gradient(to right, transparent 0 8px, var(--guide) 8px 9px, transparent 9px 18px); }
.twisty { flex: none; display: grid; place-items: center; inline-size: 18px; block-size: 18px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--muted); cursor: pointer; }
.twisty:hover { color: var(--text); background: var(--hover); }
.twisty .icon { inline-size: 12px; block-size: 12px; transition: transform 0.12s ease; }
.row[aria-expanded="true"] .twisty .icon { transform: rotate(90deg); }
.leaf { flex: none; inline-size: 18px; }
.key { color: var(--property); }
.index { color: var(--muted); opacity: 0.75; font-size: 11.5px; margin-inline-end: 8px; }
.punctuation { color: var(--punctuation); }
.string { color: var(--string); }
.number { color: var(--number); }
.boolean, .null { color: var(--keyword); }
.ellipsis { color: var(--muted); padding-inline: 1px; }
.badge { margin-inline-start: 8px; padding: 0 7px; border-radius: 9px; font: 11px/16px var(--sans); color: var(--muted); background: var(--hover); border: 1px solid var(--line-colour); }
.link { color: inherit; text-decoration: underline; text-decoration-color: color-mix(in srgb, currentColor 40%, transparent); text-underline-offset: 2px; cursor: pointer; }
.link:hover { text-decoration-color: currentColor; }
.swatch { display: inline-block; inline-size: 11px; block-size: 11px; border-radius: 3px; margin-inline-end: 6px; background: var(--swatch); box-shadow: 0 0 0 1px var(--outline); flex: none; }
.dated { text-decoration: underline dotted; text-decoration-color: color-mix(in srgb, currentColor 50%, transparent); text-underline-offset: 3px; cursor: help; }
.row.tall .value { white-space: pre-wrap; overflow-wrap: anywhere; flex: 1; min-inline-size: 0; max-block-size: 100%; overflow: auto; line-height: var(--line); padding-block: 1px; box-sizing: border-box; }
.row.tall .value-box { display: flex; flex: 1; min-inline-size: 0; align-self: stretch; }
.text-button, .more-button { margin-inline-start: 8px; padding: 0 8px; border: 1px solid var(--outline); border-radius: 9px; background: var(--raised); color: var(--muted); font: 11px/16px var(--sans); cursor: pointer; }
.text-button:hover, .more-button:hover { color: var(--text); border-color: var(--accent-ink); }
.more-button { margin-inline-start: 18px; }
.actions { display: none; gap: 2px; margin-inline-start: 12px; font-family: var(--sans); }
.row:hover .actions, .row.focused .actions { display: inline-flex; }
.actions .icon-button { inline-size: 24px; block-size: 20px; }
.actions .icon { inline-size: 14px; block-size: 14px; }
mark { background: var(--mark); color: inherit; border-radius: 2px; }
.row.current mark { background: var(--mark-current); }

.text { padding: 12px 16px; box-sizing: border-box; font: 13px/1.55 var(--mono); white-space: pre; tab-size: 2; }
.wrap .text, .wrap .error-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.error { position: absolute; inset: 0; display: flex; flex-direction: column; }
.error-message { display: flex; gap: 10px; align-items: flex-start; padding: 12px 16px; background: color-mix(in srgb, var(--error) 10%, var(--page)); border-block-end: 1px solid color-mix(in srgb, var(--error) 35%, transparent); }
.error-message .icon { color: var(--error); inline-size: 20px; block-size: 20px; }
.error-title { font-weight: 700; }
.error-detail { color: var(--muted); margin-block-start: 2px; }
.error-text { flex: 1; margin: 0; padding: 12px 16px; overflow: auto; font: 13px/1.55 var(--mono); white-space: pre; }
.error-mark { background: var(--error); color: #fff; border-radius: 2px; box-shadow: 0 0 0 2px color-mix(in srgb, var(--error) 35%, transparent); }
.error-mark.end { display: inline-block; inline-size: 0.6em; block-size: 1.2em; vertical-align: text-bottom; }

.footer { display: flex; align-items: center; gap: 10px; padding: 3px 12px; min-block-size: 30px; box-sizing: border-box; border-block-start: 1px solid var(--line-colour); background: var(--bar); font-size: 12px; }
.crumbs { display: flex; align-items: center; gap: 1px; flex: 1; min-inline-size: 0; overflow: hidden; font-family: var(--mono); }
.crumb { flex: none; max-inline-size: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 2px 5px; border: 0; border-radius: 5px; background: transparent; color: var(--muted); cursor: pointer; }
.crumb:hover { background: var(--hover); color: var(--text); }
.crumb[aria-current="location"] { color: var(--text); font-weight: 600; }
.crumb-separator { color: var(--muted); opacity: 0.55; }
.path-copy { display: flex; align-items: center; gap: 4px; flex: none; }
.chip { padding: 1px 9px; border: 1px solid var(--outline); border-radius: 999px; background: var(--raised); color: var(--muted); font: 11px/18px var(--mono); cursor: pointer; }
.chip:hover:not(:disabled) { color: var(--text); border-color: var(--accent-ink); }
.chip:disabled { opacity: 0.4; cursor: default; }

.menu { position: fixed; z-index: 2; min-inline-size: 220px; max-inline-size: 420px; padding: 4px; border-radius: 10px; background: var(--raised); border: 1px solid var(--outline); box-shadow: 0 14px 36px rgba(0, 0, 0, 0.28); }
.menu-item { display: flex; align-items: center; justify-content: space-between; gap: 18px; inline-size: 100%; padding: 6px 10px; border: 0; border-radius: 6px; background: transparent; text-align: start; cursor: pointer; }
.menu-item:hover, .menu-item:focus { background: color-mix(in srgb, var(--accent) 18%, transparent); outline: none; }
.menu-hint { color: var(--muted); font: 11px var(--mono); max-inline-size: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.toast { position: fixed; inset-block-end: 46px; inset-inline: 0; margin-inline: auto; inline-size: max-content; max-inline-size: 80vw; padding: 7px 14px; border-radius: 999px;
  background: var(--text); color: var(--page); font-weight: 600; opacity: 0; transform: translateY(6px); transition: opacity 0.15s, transform 0.15s; pointer-events: none; }
.toast.shown { opacity: 1; transform: none; }
.clipboard { position: fixed; inset-block-start: 0; opacity: 0; pointer-events: none; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;

  const SVG = 'http://www.w3.org/2000/svg';
  const ICONS = {
    chevron: ['M9 6l6 6-6 6'],
    search: ['M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14z', 'M20 20l-4-4'],
    up: ['M6 15l6-6 6 6'],
    down: ['M6 9l6 6 6-6'],
    filter: ['M4 5h16l-6 8v5l-4 2v-7z'],
    expand: ['M7 6l5 5 5-5', 'M7 13l5 5 5-5'],
    collapse: ['M7 11l5-5 5 5', 'M7 18l5-5 5 5'],
    wrap: ['M4 6h16', 'M4 12h13a3 3 0 0 1 0 6h-4', 'M15 16l-2 2 2 2', 'M4 18h5'],
    copy: ['M9 9h10v11H9z', 'M5 15V4h10'],
    save: ['M12 4v11', 'M7 10l5 5 5-5', 'M5 20h14'],
    more: ['M12 5.5v.01', 'M12 12v.01', 'M12 18.5v.01'],
    error: ['M12 3l10 18H2z', 'M12 10v4', 'M12 17.5v.01'],
  };
  function icon(name) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'icon');
    for (const d of ICONS[name]) {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', d);
      if (name === 'more') path.setAttribute('stroke-width', '3');
      svg.append(path);
    }
    return svg;
  }
  function make(tag, className, testid, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (testid) element.dataset.testid = testid;
    if (text != null) element.textContent = text;
    return element;
  }
  function iconButton(name, label, testid, action) {
    const button = make('button', 'icon-button', testid);
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.append(icon(name));
    if (action) button.addEventListener('click', action);
    return button;
  }
  // The text, with what matches the search marked.
  function marked(parent, text, needle) {
    if (!needle) { parent.append(text); return; }
    const lower = text.toLowerCase();
    let at = 0;
    for (let found = lower.indexOf(needle); found >= 0; found = lower.indexOf(needle, at)) {
      if (found > at) parent.append(text.slice(at, found));
      parent.append(make('mark', null, 'json-mark', text.slice(found, found + needle.length)));
      at = found + needle.length;
    }
    if (at < text.length) parent.append(text.slice(at));
  }

  function show(text, parsed, setup) {
    const { texts } = setup;
    const plurals = setup.plurals || {};
    const lang = typeof setup.lang === 'string' && setup.lang ? setup.lang : 'en';
    const safely = (make, fallback) => { try { return make(); } catch { return fallback(); } };
    const numbers = safely(() => new Intl.NumberFormat(lang), () => new Intl.NumberFormat('en'));
    const pluralRules = safely(() => new Intl.PluralRules(lang), () => new Intl.PluralRules('en'));
    const dates = safely(() => new Intl.DateTimeFormat(lang, { dateStyle: 'full', timeStyle: 'long' }), () => new Intl.DateTimeFormat('en', { dateStyle: 'full', timeStyle: 'long' }));
    const formatNumber = (number) => numbers.format(number);
    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (whole, name) => (name in values ? values[name] : whole));
    const plural = (name, count) => { const forms = plurals[name] || {}; return fill(forms[pluralRules.select(count)] || forms.other || '{count}', { count: formatNumber(count) }); };
    const valid = parsed.ok;
    const root = valid ? rules.createNode(parsed.value) : null;

    // ----- The page: its text hidden (kept), the viewer over it. -----
    const host = make('div', null, 'json-viewer-host');
    for (const [property, value] of [['all', 'initial'], ['position', 'fixed'], ['inset', '0'], ['z-index', '2147483646'], ['display', 'block']]) host.style.setProperty(property, value, 'important');
    const shadow = host.attachShadow({ mode: 'closed' });
    try {
      const sheet = new CSSStyleSheet(); // (not an inline style: a page whose CSP allows none still takes it)
      sheet.replaceSync(STYLE);
      shadow.adoptedStyleSheets = [sheet];
    } catch {
      shadow.append(make('style', null, null, STYLE));
    }
    if (document.body) document.body.style.setProperty('display', 'none', 'important');
    document.documentElement.append(host);
    api.host = host;

    const viewer = make('div', 'viewer', 'json-viewer');
    viewer.dir = setup.dir === 'rtl' ? 'rtl' : 'ltr';
    viewer.lang = lang;
    if (ACCENT.test(setup.accent || '')) viewer.style.setProperty('--accent', setup.accent);
    if (!valid) viewer.classList.add('invalid');
    shadow.append(viewer);

    // ----- The bar. -----
    const bar = make('div', 'bar', 'json-bar');
    const tabList = make('div', 'tabs', 'json-tabs');
    tabList.setAttribute('role', 'tablist');
    tabList.setAttribute('aria-label', texts.views);
    const tabs = {};
    for (const [name, label] of [['tree', texts.tree], ['raw', texts.raw], ['pretty', texts.pretty]]) {
      const tab = make('button', 'tab', `json-tab-${name}`, label);
      tab.type = 'button';
      tab.id = `tab-${name}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', `panel-${name}`);
      if (!valid && name !== 'raw') tab.setAttribute('aria-disabled', 'true');
      tab.addEventListener('click', () => { if (tab.getAttribute('aria-disabled') !== 'true') setView(name); });
      tabs[name] = tab;
      tabList.append(tab);
    }
    tabList.addEventListener('keydown', (event) => {
      const names = Object.keys(tabs).filter((name) => tabs[name].getAttribute('aria-disabled') !== 'true');
      const backward = viewer.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft', forward = viewer.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
      const at = names.indexOf(view);
      const next = event.key === forward ? names[(at + 1) % names.length] : event.key === backward ? names[(at - 1 + names.length) % names.length]
        : event.key === 'Home' ? names[0] : event.key === 'End' ? names[names.length - 1] : null;
      if (!next) return;
      event.preventDefault();
      setView(next);
      tabs[next].focus();
    });

    const searchBox = make('div', 'search tree-only', 'json-search');
    const searchInput = make('input', null, 'json-search-input');
    searchInput.type = 'search';
    searchInput.placeholder = texts.search;
    searchInput.setAttribute('aria-label', texts.search);
    searchInput.spellcheck = false;
    searchInput.autocomplete = 'off';
    const matchCount = make('span', 'match-count', 'json-match-count');
    matchCount.setAttribute('aria-live', 'polite');
    const previousButton = iconButton('up', texts.previous, 'json-search-previous', () => stepMatch(-1));
    const nextButton = iconButton('down', texts.next, 'json-search-next', () => stepMatch(1));
    const filterButton = iconButton('filter', texts.onlyMatches, 'json-search-filter', () => setFiltering(!filtering));
    filterButton.setAttribute('aria-pressed', 'false');
    searchBox.append(icon('search'), searchInput, matchCount, previousButton, nextButton, filterButton);

    const tools = make('div', 'tools', 'json-tools');
    const expandButton = iconButton('expand', texts.expandAll, 'json-expand-all', () => expandTo(Infinity));
    const collapseButton = iconButton('collapse', texts.collapseAll, 'json-collapse-all', () => expandTo(1));
    expandButton.classList.add('tree-only');
    collapseButton.classList.add('tree-only');
    const levelSelect = make('select', 'select tree-only', 'json-level');
    levelSelect.setAttribute('aria-label', texts.level);
    levelSelect.title = texts.level;
    const placeholder = make('option', null, 'json-level-placeholder', texts.level);
    placeholder.value = '';
    placeholder.disabled = true;
    placeholder.selected = true;
    placeholder.hidden = true;
    levelSelect.append(placeholder);
    for (const level of LEVELS) {
      const option = make('option', null, 'json-level-option', fill(texts.levelOption, { level: formatNumber(level) }));
      option.value = String(level);
      levelSelect.append(option);
    }
    levelSelect.addEventListener('change', () => { const level = Number(levelSelect.value); levelSelect.value = ''; if (level) expandTo(level); });
    const wrapButton = iconButton('wrap', texts.wrap, 'json-wrap', () => {
      const on = !viewer.classList.contains('wrap');
      viewer.classList.toggle('wrap', on);
      wrapButton.setAttribute('aria-pressed', String(on));
    });
    wrapButton.classList.add('text-only');
    wrapButton.setAttribute('aria-pressed', 'false');
    const copyButton = make('button', 'button', 'json-copy');
    copyButton.type = 'button';
    copyButton.title = texts.copyAll;
    copyButton.append(icon('copy'), texts.copy);
    copyButton.addEventListener('click', () => copy(valid ? JSON.stringify(root.value, null, 2) : text));
    const saveButton = make('button', 'button', 'json-save');
    saveButton.type = 'button';
    saveButton.title = texts.saveTitle;
    saveButton.append(icon('save'), texts.save);
    saveButton.addEventListener('click', save);
    const divider = make('span', 'divider tree-only', null);
    tools.append(expandButton, collapseButton, levelSelect, divider, wrapButton, copyButton, saveButton);

    const info = make('span', 'info', 'json-info');
    const bytes = new Blob([text]).size;
    const kind = valid ? root.kind : null;
    info.textContent = [rules.formatBytes(bytes, lang), kind === 'object' ? plural('keys', root.count) : kind === 'array' ? plural('items', root.count) : ''].filter(Boolean).join(' · ');
    bar.append(tabList, searchBox, tools, info);

    // ----- The panels. -----
    const panels = make('div', 'panels', 'json-panels');
    const scroller = make('div', 'scroller', 'json-tree-scroller');
    scroller.id = 'panel-tree';
    scroller.setAttribute('role', 'tabpanel');
    scroller.setAttribute('aria-labelledby', 'tab-tree');
    const tree = make('div', 'tree', 'json-tree');
    tree.dir = 'ltr'; // (JSON reads left to right in every language)
    tree.setAttribute('role', 'tree');
    tree.setAttribute('aria-label', texts.treeLabel);
    scroller.append(tree);
    const rawPanel = valid ? make('pre', 'text', 'json-raw') : make('div', 'error', 'json-error');
    const prettyPanel = make('pre', 'text', 'json-pretty');
    for (const [panel, name] of [[rawPanel, 'raw'], [prettyPanel, 'pretty']]) {
      panel.id = `panel-${name}`;
      panel.dir = 'ltr';
      if (panel.tagName === 'PRE') panel.tabIndex = 0;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', `tab-${name}`);
      panel.hidden = true;
    }
    panels.append(scroller, rawPanel, prettyPanel);

    // ----- The footer: the path of the row in focus (or under the pointer), and its copy buttons. -----
    const footer = make('div', 'footer tree-only', 'json-footer');
    const crumbs = make('nav', 'crumbs', 'json-path');
    crumbs.dir = 'ltr';
    crumbs.setAttribute('aria-label', texts.path);
    const pathCopy = make('div', 'path-copy', null);
    const chips = {};
    for (const [form, label, title] of [['js', 'JS', texts.copyPathJs], ['jsonpath', 'JSONPath', texts.copyJsonPath], ['jq', 'jq', texts.copyJq]]) {
      const chip = make('button', 'chip', `json-copy-path-${form}`, label);
      chip.type = 'button';
      chip.title = title;
      chip.setAttribute('aria-label', title);
      chip.addEventListener('click', () => copy(rules.formatPath(rules.pathOf(focusNode), form)));
      chips[form] = chip;
      pathCopy.append(chip);
    }
    footer.append(crumbs, pathCopy);

    const menu = make('div', 'menu', 'json-menu');
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    const toast = make('div', 'toast', 'json-toast');
    toast.setAttribute('role', 'status');
    viewer.append(bar, panels, footer, menu, toast);

    // ----- Views. -----
    let view = 'tree';
    let prettyText = null;
    function setView(name) {
      view = name;
      viewer.dataset.view = name;
      for (const [tabName, tab] of Object.entries(tabs)) {
        tab.setAttribute('aria-selected', String(tabName === name));
        tab.tabIndex = tabName === name ? 0 : -1;
      }
      scroller.hidden = name !== 'tree';
      rawPanel.hidden = name !== 'raw';
      prettyPanel.hidden = name !== 'pretty';
      if (name === 'raw' && !rawPanel.firstChild) { if (valid) rawPanel.textContent = text; else showError(); }
      if (name === 'pretty' && !prettyPanel.firstChild) {
        prettyText ??= JSON.stringify(root.value, null, 2);
        if (prettyText.length <= COLOURED_PRETTY) prettyPanel.append(coloured(prettyText)); else prettyPanel.textContent = prettyText;
      }
      if (name === 'tree') render();
    }
    // Formatted JSON, coloured.
    function coloured(source) {
      const fragment = document.createDocumentFragment();
      const TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b|([{}[\],])/g;
      let at = 0;
      for (const match of source.matchAll(TOKEN)) {
        if (match.index > at) fragment.append(source.slice(at, match.index));
        const [whole, string, colon, number, boolean, nothing] = match;
        if (string) {
          fragment.append(make('span', colon ? 'key' : 'string', null, string));
          if (colon) fragment.append(make('span', 'punctuation', null, colon));
        } else fragment.append(make('span', number ? 'number' : boolean ? 'boolean' : nothing ? 'null' : 'punctuation', null, whole));
        at = match.index + whole.length;
      }
      if (at < source.length) fragment.append(source.slice(at));
      return fragment;
    }
    // Invalid JSON: what is wrong and where, the text with that character marked.
    function showError() {
      const { error } = parsed;
      const message = make('div', 'error-message', 'json-error-message');
      message.setAttribute('role', 'alert');
      message.dir = viewer.dir;
      const words = make('div', null, null);
      const where = { line: formatNumber(error.line), column: formatNumber(error.column) };
      words.append(make('div', 'error-title', null, texts.invalid), make('div', 'error-detail', 'json-error-detail', error.found ? fill(texts.errorAt, { found: error.found, ...where }) : fill(texts.errorEnd, where)));
      message.append(icon('error'), words);
      const source = make('pre', 'error-text', 'json-error-text');
      source.tabIndex = 0;
      const mark = make('mark', `error-mark${error.found ? '' : ' end'}`, 'json-error-mark', error.found);
      source.append(text.slice(0, error.offset), mark, text.slice(error.offset + error.found.length));
      rawPanel.append(message, source);
      requestAnimationFrame(() => { if (mark.scrollIntoView) mark.scrollIntoView({ block: 'center', inline: 'center' }); });
    }

    // ----- The tree's rows: only those in view are drawn. -----
    let rows = [], place = null, focusIndex = 0, focusNode = root, hoverNode = null, currentMatch = null;
    let rendered = { item: new Map(), close: new Map(), more: new Map() };
    const rowIndex = new WeakMap(); // a drawn row's element -> its index in rows
    const drawnAs = new WeakMap(); // a drawn row's element -> what it was drawn with (it is drawn again when that changes)
    let version = 0, frame = 0;
    const navigable = (row) => row && row.type !== 'close';
    const charactersPerLine = (node) => Math.max(20, Math.floor(((scroller.clientWidth || 1000) - node.depth * 18 - 180) / CHARACTER));
    const linesOf = (node) => Math.min(LONG_LINES, Math.ceil(JSON.stringify(node.value).length / charactersPerLine(node)));
    const extraOf = (row) => (row.type === 'item' && row.node.wide ? (linesOf(row.node) - 1) * LINE + 4 : 0);
    const findRow = (node) => rows.findIndex((row) => row.node === node && (row.type === 'item' || row.type === 'open'));

    function refresh() {
      const hadFocus = !!shadow.activeElement && rowIndex.has(shadow.activeElement);
      rows = rules.flatten(root, filtering && filter ? filter : null);
      place = rules.layout(rows, ROW, extraOf);
      tree.style.blockSize = `${place.height}px`;
      let index = -1;
      for (let at = focusNode; at && index < 0; at = at.parent) index = findRow(at);
      focusIndex = Math.max(0, index);
      focusNode = rows[focusIndex].node;
      version++;
      render();
      showPath(hoverNode || focusNode);
      if (hadFocus) focusRowElement();
    }
    const scheduleRender = () => { if (!frame) frame = requestAnimationFrame(render); };
    function render() {
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      if (view !== 'tree' || !place) return;
      const top = scroller.scrollTop, height = scroller.clientHeight || 800;
      const first = Math.max(0, place.indexAt(top) - OVERSCAN), last = Math.min(rows.length - 1, place.indexAt(top + height) + OVERSCAN);
      const next = { item: new Map(), close: new Map(), more: new Map() };
      const put = (index) => {
        const row = rows[index];
        const group = row.type === 'open' ? 'item' : row.type;
        let element = rendered[group].get(row.node);
        if (!element) {
          element = make('div', 'row', null);
          element.addEventListener('focus', onRowFocus);
          tree.append(element);
        }
        next[group].set(row.node, element);
        drawRow(element, row, index);
      };
      for (let i = first; i <= last; i++) put(i);
      if (focusIndex < first || focusIndex > last) put(focusIndex);
      for (const group of Object.keys(rendered)) for (const [node, element] of rendered[group]) if (next[group].get(node) !== element) element.remove();
      rendered = next;
    }
    function drawRow(element, row, index) {
      const { node } = row;
      rowIndex.set(element, index);
      element.style.insetBlockStart = `${place.top(index)}px`;
      const tall = place.heightOf(index);
      element.style.blockSize = tall === ROW ? '' : `${tall}px`;
      const focused = index === focusIndex;
      if (row.type !== 'close') element.tabIndex = focused ? 0 : -1;
      element.classList.toggle('focused', focused);
      const signature = `${row.type}|${node.expanded}|${node.wide}|${node.shown}|${version}|${currentMatch === node}`;
      if (drawnAs.get(element) === signature) return;
      drawnAs.set(element, signature);
      element.replaceChildren();
      element.className = `row${focused ? ' focused' : ''}${node.wide && row.type === 'item' ? ' tall' : ''}${currentMatch === node && row.type !== 'close' ? ' current' : ''}`;
      element.style.setProperty('--depth', String(row.type === 'more' ? node.depth + 1 : node.depth));
      element.append(make('span', 'guides', null));
      if (row.type === 'close') {
        element.dataset.testid = 'json-row-close';
        element.setAttribute('aria-hidden', 'true');
        element.append(make('span', 'leaf', null), make('span', 'punctuation', null, node.kind === 'array' ? ']' : '}'));
        if (hasComma(node)) element.append(make('span', 'punctuation', null, ','));
        return;
      }
      element.setAttribute('role', 'treeitem');
      if (row.type === 'more') {
        element.dataset.testid = 'json-row-more';
        element.setAttribute('aria-level', String(node.depth + 2));
        const button = make('button', 'more-button', 'json-show-more', plural('more', Math.min(rules.CHILD_STEP, node.count - node.shown)));
        button.type = 'button';
        button.tabIndex = -1;
        element.append(button);
        return;
      }
      element.dataset.testid = 'json-row';
      element.setAttribute('aria-level', String(node.depth + 1));
      element.setAttribute('aria-setsize', String(node.parent ? node.parent.count : 1));
      element.setAttribute('aria-posinset', String(node.index + 1));
      const container = rules.expandable(node);
      if (container) {
        element.setAttribute('aria-expanded', String(node.expanded));
        const twisty = make('button', 'twisty', 'json-row-toggle');
        twisty.type = 'button';
        twisty.tabIndex = -1;
        twisty.setAttribute('aria-hidden', 'true');
        twisty.append(icon('chevron'));
        element.append(twisty);
      } else {
        element.removeAttribute('aria-expanded');
        element.append(make('span', 'leaf', null));
      }
      const match = query ? matchInfo.get(node.pathKey) : null;
      if (node.parent) {
        if (node.parent.kind === 'object') {
          const key = make('span', 'key', 'json-key');
          marked(key, JSON.stringify(node.key), match && match.key ? needle : '');
          element.append(key, make('span', 'punctuation', null, ': '));
        } else element.append(make('span', 'index', 'json-index', String(node.key)));
      }
      drawValue(element, node, row.type, match && match.value ? needle : '');
      if (hasComma(node) && !(row.type === 'open')) element.append(make('span', 'punctuation', null, ','));
      const actions = make('span', 'actions', 'json-row-actions');
      const copyValue = iconButton('copy', texts.copyValue, 'json-row-copy', (event) => { event.stopPropagation(); copy(valueOf(node)); });
      const more = iconButton('more', texts.actions, 'json-row-menu', (event) => { event.stopPropagation(); openMenu(node, more); });
      copyValue.tabIndex = -1;
      more.tabIndex = -1;
      more.setAttribute('aria-haspopup', 'menu');
      actions.append(copyValue, more);
      element.append(actions);
    }
    const hasComma = (node) => !!node.parent && node.index < node.parent.count - 1;
    function drawValue(element, node, type, needle) {
      if (node.kind === 'object' || node.kind === 'array') {
        const [open, close] = node.kind === 'array' ? ['[', ']'] : ['{', '}'];
        if (!node.count) { element.append(make('span', 'punctuation', 'json-value', open + close)); return; }
        element.append(make('span', 'punctuation', 'json-value', open));
        if (type === 'item') element.append(make('span', 'ellipsis', null, '…'), make('span', 'punctuation', null, close));
        element.append(make('span', 'badge', 'json-count', plural(node.kind === 'array' ? 'items' : 'keys', node.count)));
        return;
      }
      const box = make('span', 'value-box', null);
      const value = make('span', `value ${node.kind}`, 'json-value');
      if (node.kind === 'string') {
        const whole = JSON.stringify(node.value);
        const long = whole.length > rules.LONG_STRING;
        if (rules.isColor(node.value) && (typeof CSS === 'undefined' || !CSS.supports || CSS.supports('color', node.value))) {
          const swatch = make('span', 'swatch', 'json-swatch');
          swatch.style.setProperty('--swatch', node.value);
          box.append(swatch);
        }
        if (rules.isLink(node.value)) {
          const link = make('a', 'link', 'json-link');
          link.href = node.value;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.tabIndex = -1;
          marked(link, whole.slice(1, -1), needle);
          value.append('"', link, '"');
        } else marked(value, long && !node.wide ? `${whole.slice(0, rules.LONG_STRING)}…` : whole, needle);
        box.append(value);
        element.append(box);
        if (long) {
          const toggle = make('button', 'text-button', 'json-long-toggle', node.wide ? texts.showLess : texts.showAll);
          toggle.type = 'button';
          toggle.tabIndex = -1;
          element.append(toggle);
        }
      } else {
        marked(value, rules.valueText(node.value), needle);
        box.append(value);
        element.append(box);
      }
      const date = rules.dateOf(node.value);
      if (date) {
        value.title = dates.format(date);
        value.classList.add('dated');
      }
    }
    // A value as it is copied: a string without its quotes, a number as written, a container as formatted JSON.
    const valueOf = (node) => (rules.isContainer(node.value) ? JSON.stringify(node.value, null, 2) : rules.valueText(node.value));

    // ----- Focus (one row at a time can be tabbed to) and the path. -----
    const elementOf = (index) => { const row = rows[index]; return row && rendered[row.type === 'open' ? 'item' : row.type].get(row.node); };
    function focusRowElement() {
      const element = elementOf(focusIndex);
      if (element) element.focus({ preventScroll: true });
    }
    function scrollToRow(index, centre = false) {
      const top = place.top(index), bottom = top + place.heightOf(index), height = scroller.clientHeight;
      if (centre && (top < scroller.scrollTop || bottom > scroller.scrollTop + height)) scroller.scrollTop = Math.max(0, top - height / 3);
      else if (top < scroller.scrollTop) scroller.scrollTop = top;
      else if (bottom > scroller.scrollTop + height) scroller.scrollTop = bottom - height;
    }
    function moveTo(index, { focus = true, centre = false } = {}) {
      if (index < 0 || index >= rows.length || !navigable(rows[index])) return;
      focusIndex = index;
      focusNode = rows[index].node;
      scrollToRow(index, centre);
      render();
      if (focus) focusRowElement();
      showPath(focusNode);
    }
    function onRowFocus(event) {
      const index = rowIndex.get(event.currentTarget);
      if (index === undefined || index === focusIndex) return;
      focusIndex = index;
      focusNode = rows[index].node;
      render();
      showPath(focusNode);
    }
    function showPath(node) {
      crumbs.replaceChildren();
      if (!node) return;
      const chain = [];
      for (let at = node; at; at = at.parent) chain.unshift(at);
      chain.forEach((at, i) => {
        if (i) crumbs.append(make('span', 'crumb-separator', null, '›'));
        const crumb = make('button', 'crumb', 'json-crumb', !at.parent ? '$' : typeof at.key === 'number' ? `[${at.key}]` : at.key);
        crumb.type = 'button';
        if (i === chain.length - 1) crumb.setAttribute('aria-current', 'location');
        crumb.addEventListener('click', () => goTo(at));
        crumbs.append(crumb);
      });
      chips.js.disabled = !focusNode || !focusNode.parent;
    }
    // Show a node (unfolding the way to it) and focus its row.
    function goTo(node, options = {}) {
      rules.revealPath(root, rules.pathOf(node));
      focusNode = node;
      refresh();
      moveTo(findRow(node), options);
    }
    const toggle = (node, open = !node.expanded) => {
      if (!rules.expandable(node) || node.expanded === open) return;
      node.expanded = open;
      focusNode = node;
      refresh();
    };
    function showMore(node) {
      node.shown += rules.CHILD_STEP;
      refresh();
    }
    function toggleWide(node) {
      node.wide = !node.wide;
      focusNode = node;
      refresh();
    }
    function expandTo(level) {
      const result = rules.expandToLevel(root, level);
      refresh();
      scrollToRow(focusIndex);
      if (!result.complete && level === Infinity) say(fill(texts.expandedPartly, { level: formatNumber(result.level) }));
    }

    // Keys in the tree (a treeview: https://www.w3.org/WAI/ARIA/apg/patterns/treeview/).
    let typed = '', typedAt = 0;
    tree.addEventListener('keydown', (event) => {
      if (!rowIndex.has(event.target) || event.altKey) return;
      const row = rows[focusIndex], node = row.node;
      const command = event.ctrlKey || event.metaKey;
      const step = (from, direction) => { let i = from + direction; while (i >= 0 && i < rows.length && !navigable(rows[i])) i += direction; return i; };
      const page = Math.max(1, Math.floor(scroller.clientHeight / ROW) - 1);
      let handled = true;
      if (command && event.key.toLowerCase() === 'c') {
        if (selectedText()) return;
        if (row.type !== 'more') copy(valueOf(node));
      } else if (command) handled = false;
      else if (event.key === 'ArrowDown') moveTo(step(focusIndex, 1));
      else if (event.key === 'ArrowUp') moveTo(step(focusIndex, -1));
      else if (event.key === 'PageDown') moveTo(step(Math.min(rows.length - 1, focusIndex + page) + 1, -1));
      else if (event.key === 'PageUp') moveTo(step(Math.max(0, focusIndex - page) - 1, 1));
      else if (event.key === 'Home') moveTo(0);
      else if (event.key === 'End') moveTo(step(rows.length, -1));
      else if (event.key === 'ArrowRight') {
        if (row.type !== 'more' && rules.expandable(node)) { if (!node.expanded) toggle(node, true); else moveTo(focusIndex + 1); }
      } else if (event.key === 'ArrowLeft') {
        if (row.type !== 'more' && rules.expandable(node) && node.expanded) toggle(node, false);
        else if (row.type === 'more') goTo(node);
        else if (node.parent) goTo(node.parent);
      } else if (event.key === 'Enter' || event.key === ' ') {
        if (row.type === 'more') showMore(node);
        else if (rules.expandable(node)) toggle(node);
        else if (node.kind === 'string' && JSON.stringify(node.value).length > rules.LONG_STRING) toggleWide(node);
        else if (event.key === 'Enter' && rules.isLink(node.value)) window.open(node.value, '_blank', 'noopener');
      } else if (event.key === '*') {
        const siblings = node.parent ? rules.childrenOf(node.parent) : [node];
        for (const sibling of siblings) if (rules.expandable(sibling)) sibling.expanded = true;
        refresh();
      } else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        if (row.type !== 'more') openMenu(node, elementOf(focusIndex));
      } else if (event.key.length === 1 && /\S/.test(event.key)) {
        // Typing jumps to the next row whose key starts with what was typed.
        const now = Date.now();
        typed = now - typedAt < 700 ? typed + event.key.toLowerCase() : event.key.toLowerCase();
        typedAt = now;
        const from = typed.length > 1 ? focusIndex : focusIndex + 1;
        for (let k = 0; k < rows.length; k++) {
          const i = (from + k) % rows.length;
          const candidate = rows[i];
          if (navigable(candidate) && candidate.type !== 'more' && candidate.node.parent && String(candidate.node.key).toLowerCase().startsWith(typed)) { moveTo(i); break; }
        }
      } else handled = false;
      if (handled) { event.preventDefault(); event.stopPropagation(); }
    });
    tree.addEventListener('click', (event) => {
      const element = event.target.closest && event.target.closest('.row');
      if (!element || !rowIndex.has(element) || event.target.closest('a')) return;
      const index = rowIndex.get(element);
      const row = rows[index];
      if (!row || row.type === 'close') return;
      moveTo(index);
      if (row.type === 'more') { showMore(row.node); return; }
      if (event.target.closest('.text-button')) { toggleWide(row.node); return; }
      if (rules.expandable(row.node) && !selectedText()) toggle(row.node);
    });
    tree.addEventListener('contextmenu', (event) => {
      const element = event.target.closest && event.target.closest('.row');
      if (!element || !rowIndex.has(element) || event.target.closest('a') || selectedText()) return;
      const row = rows[rowIndex.get(element)];
      if (!row || row.type !== 'item' && row.type !== 'open') return;
      event.preventDefault();
      moveTo(rowIndex.get(element));
      openMenu(row.node, null, event.clientX, event.clientY);
    });
    tree.addEventListener('mouseover', (event) => {
      const element = event.target.closest && event.target.closest('.row');
      const row = element && rowIndex.has(element) ? rows[rowIndex.get(element)] : null;
      if (row && row.node !== hoverNode) { hoverNode = row.node; showPath(hoverNode); }
    });
    tree.addEventListener('mouseleave', () => { hoverNode = null; showPath(focusNode); });
    scroller.addEventListener('scroll', scheduleRender, { passive: true });
    let width = scroller.clientWidth;
    window.addEventListener('resize', () => {
      if (scroller.clientWidth !== width && rows.some((row) => row.node.wide)) { width = scroller.clientWidth; refresh(); } else scheduleRender();
    });
    const selectedText = () => String((shadow.getSelection && shadow.getSelection()) || document.getSelection() || '');

    // ----- The row menu: copying its value, key and path. -----
    let menuFor = null;
    function openMenu(node, anchor, x, y) {
      closeMenu(false);
      menuFor = node;
      const path = rules.pathOf(node);
      const items = [[texts.copyValue, 'value', () => copy(valueOf(node)), '']];
      if (node.parent) items.push([texts.copyKey, 'key', () => copy(String(node.key)), '']);
      for (const [label, form] of [[texts.copyPathJs, 'js'], [texts.copyJsonPath, 'jsonpath'], [texts.copyJq, 'jq']]) {
        const formatted = rules.formatPath(path, form);
        if (formatted) items.push([label, form, () => copy(formatted), formatted]);
      }
      if (rules.isLink(node.value)) items.push([texts.openLink, 'link', () => window.open(node.value, '_blank', 'noopener'), '']);
      menu.replaceChildren(...items.map(([label, name, run, hint]) => {
        const item = make('button', 'menu-item', `json-menu-${name}`);
        item.type = 'button';
        item.tabIndex = -1;
        item.setAttribute('role', 'menuitem');
        item.append(make('span', null, null, label));
        if (hint) { const hintElement = make('span', 'menu-hint', null, hint); hintElement.dir = 'ltr'; item.append(hintElement); }
        item.addEventListener('click', () => { closeMenu(true); run(); });
        return item;
      }));
      menu.hidden = false;
      const box = anchor ? anchor.getBoundingClientRect() : { left: x, right: x, top: y, bottom: y };
      const menuWidth = menu.offsetWidth || 240, menuHeight = menu.offsetHeight || 200;
      const left = Math.max(4, Math.min(window.innerWidth - menuWidth - 4, anchor ? (viewer.dir === 'rtl' ? box.left : box.right - menuWidth) : x));
      const top = box.bottom + menuHeight + 4 > window.innerHeight ? Math.max(4, box.top - menuHeight - 4) : box.bottom + 4;
      menu.style.left = `${left}px`; // (placed by coordinates)
      menu.style.top = `${top}px`;
      menu.firstChild.focus();
    }
    function closeMenu(refocus) {
      if (menu.hidden) return;
      menu.hidden = true;
      menuFor = null;
      if (refocus && view === 'tree') focusRowElement();
    }
    menu.addEventListener('keydown', (event) => {
      const items = [...menu.children];
      const at = items.indexOf(shadow.activeElement);
      const go = (index) => items[(index + items.length) % items.length].focus();
      if (event.key === 'ArrowDown') go(at + 1);
      else if (event.key === 'ArrowUp') go(at - 1);
      else if (event.key === 'Home') go(0);
      else if (event.key === 'End') go(items.length - 1);
      else if (event.key === 'Escape' || event.key === 'Tab') closeMenu(true);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    shadow.addEventListener('pointerdown', (event) => { if (menuFor && !menu.contains(event.target)) closeMenu(false); });
    window.addEventListener('blur', () => closeMenu(false));

    // ----- Search: keys and values, a slice at a time (a new search stops the one before). -----
    let query = '', needle = '', matches = [], matchInfo = new Map(), matchIndex = -1, complete = true, searchRun = 0, searchTimer = 0;
    let filtering = false, filter = null;
    function search(value) {
      const run = ++searchRun;
      query = value.trim();
      needle = query.toLowerCase();
      matches = [];
      matchInfo = new Map();
      matchIndex = -1;
      currentMatch = null;
      filter = null;
      complete = !query;
      showCount();
      if (!query) { refresh(); return; }
      const steps = rules.searchJson(root.value, query);
      const slice = () => {
        if (run !== searchRun) return;
        const deadline = performance.now() + SLICE;
        for (;;) {
          const step = steps.next();
          if (step.done || matches.length >= rules.MATCH_LIMIT) { finish(); return; }
          if (step.value) {
            matches.push(step.value);
            matchInfo.set(rules.pathKeyOf(step.value.path), step.value);
            if (matches.length === 1) { matchIndex = 0; revealMatch(); }
          }
          if (performance.now() > deadline) break;
        }
        showCount();
        version++;
        render();
        setTimeout(slice, 0);
      };
      const finish = () => {
        complete = true;
        if (filtering) applyFilter();
        version++;
        refresh();
        showCount();
      };
      slice();
    }
    function applyFilter() {
      filter = rules.filterOf(matches);
      for (const match of matches.slice(0, REVEALED_MATCHES)) rules.revealPath(root, match.path.slice(0, -1));
    }
    function setFiltering(on) {
      filtering = on;
      filterButton.setAttribute('aria-pressed', String(on));
      if (on && complete && query) applyFilter();
      if (!on) filter = null;
      refresh();
      if (currentMatch) { const index = findRow(currentMatch); if (index >= 0) moveTo(index, { focus: false, centre: true }); }
    }
    function showCount() {
      const truncated = matches.length >= rules.MATCH_LIMIT;
      matchCount.textContent = !query ? '' : !matches.length ? (complete ? texts.noMatches : texts.searching)
        : fill(texts.matchCount, { current: formatNumber(matchIndex + 1), total: `${formatNumber(matches.length)}${truncated || !complete ? '+' : ''}` });
      previousButton.disabled = nextButton.disabled = matches.length < 2;
    }
    function revealMatch() {
      const node = rules.revealPath(root, matches[matchIndex].path);
      if (!node) return;
      currentMatch = node;
      focusNode = node;
      refresh();
      moveTo(findRow(node), { focus: false, centre: true });
      showCount();
    }
    function stepMatch(direction) {
      if (!matches.length) return;
      matchIndex = (matchIndex + direction + matches.length) % matches.length;
      revealMatch();
    }
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => search(searchInput.value), bytes > 1_000_000 ? 250 : 100);
    });
    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (searchTimer && searchInput.value.trim() !== query) { clearTimeout(searchTimer); searchTimer = 0; search(searchInput.value); return; }
        stepMatch(event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey) ? -1 : 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        if (searchInput.value) { searchInput.value = ''; clearTimeout(searchTimer); search(''); } else focusRowElement();
      }
    });
    // Ctrl+F (⌘F) searches the tree; in Raw and Pretty the browser finds as usual.
    window.addEventListener('keydown', (event) => {
      if (!api.host || view !== 'tree' || !valid) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        searchInput.focus();
        searchInput.select();
      }
    }, true);

    // ----- Copying and saving. -----
    let toastTimer = 0;
    function say(message) {
      toast.textContent = message;
      toast.classList.add('shown');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove('shown'), 2200);
    }
    async function copy(value) {
      let copied = false;
      try {
        await navigator.clipboard.writeText(value);
        copied = true;
      } catch {
        const focused = shadow.activeElement;
        const area = make('textarea', 'clipboard', null);
        area.value = value;
        viewer.append(area);
        area.select();
        try { copied = document.execCommand('copy'); } catch { copied = false; }
        area.remove();
        if (focused) focused.focus({ preventScroll: true });
      }
      say(copied ? texts.copied : texts.copyFailed);
    }
    function fileName() {
      let name = '';
      try { name = decodeURIComponent(location.pathname.split('/').pop() || ''); } catch { /* (a malformed address: the default name) */ }
      name = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').slice(0, 120) || 'response';
      return /\.json$/i.test(name) ? name : `${name}.json`;
    }
    function save() {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const link = make('a', null, 'json-save-link');
      link.href = url;
      link.download = fileName();
      viewer.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // ----- The first look: as many levels unfolded as fit, the root row in focus. -----
    if (valid) {
      rules.expandToLevel(root, Infinity, FIRST_ROWS);
      setView('tree');
      refresh();
      focusRowElement();
    } else setView('raw');
    showCount();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { start(); }, { once: true });
  else start();
})();
