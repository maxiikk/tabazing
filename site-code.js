// The Site CSS & JS page tool (Ctrl+Alt+V; classic script, no imports): your own styles and scripts for the site of the page
// it is opened on. It lists the rules that apply to the page, turns them on and off, and edits one: its name, where it
// applies (the site, the page, a match pattern, a regular expression; with whether it applies to this page, and to a link
// tried), its CSS (shown on the page as it is typed, put back as it was if not saved) and its JS (when it runs, in which
// world; run at once on the page), with a code editor (utils/code-editor.js) that marks the code's errors, and the errors
// the script threw when it ran. The rules are kept by the background (MESSAGE.SITE_CODE; utils/site-code.js).
// Never declared in the manifest: the background puts it in a page's top frame when the tool is asked for, right after
// utils/site-code-match.js, utils/vendor/acorn.js, utils/code-editor.js and site-css.js (whose `preview` shows the CSS), and
// runs it with its setup (run(setup)).
//
// The page is untrusted: the panel is in a closed shadow root, and keys pressed in it go no further than the panel.
// Idempotent: a live copy makes later copies no-ops; one orphaned by an extension reload is taken down and replaced.
(() => {
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingSiteCode;
  if (existing && existing.alive()) return;
  if (existing) existing.stop();
  const match = globalThis.__tabazingSiteCodeMatch, codeEditor = globalThis.__tabazingCodeEditor, ui = globalThis.__tabazingPageToolUi;
  if (!match || !codeEditor) return;

  const MESSAGE_TYPE = 'tabazing:site-code'; // keep in sync with MESSAGE.SITE_CODE in utils/constants.js
  const TOAST_MILLISECONDS = 2600;
  const UNDO_MILLISECONDS = 6000;
  const PREVIEW_MILLISECONDS = 200;
  const NAME_MAX = 80, TARGET_MAX = 2000; // (LIMITS.SITE_CODE_NAME_MAX and SITE_CODE_TARGET_MAX)
  const DRAFT_ID = 'draft'; // what a rule not saved yet is called while it is shown on the page
  const ICONS = {
    logo: '<path d="M5.2 3.2C3.8 3.2 3.6 4 3.6 5v1.4c0 .8-.5 1.4-1.3 1.6.8.2 1.3.8 1.3 1.6V11c0 1 .2 1.8 1.6 1.8M10.8 3.2c1.4 0 1.6.8 1.6 1.8v1.4c0 .8.5 1.4 1.3 1.6-.8.2-1.3.8-1.3 1.6V11c0 1-.2 1.8-1.6 1.8"/><path d="M6.6 10.2l2.8-4.4"/>',
    close: '<path d="M4 4l8 8M12 4l-8 8"/>',
    dock: '<rect x="2" y="3" width="12" height="10" rx="1.6"/><path d="M10 3v10"/>',
    back: '<path d="M9.8 3.5 5.3 8l4.5 4.5"/>',
    plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
    list: '<path d="M5.5 4.5h7.5M5.5 8h7.5M5.5 11.5h7.5"/><circle cx="3" cy="4.5" r=".7" fill="currentColor" stroke="none"/><circle cx="3" cy="8" r=".7" fill="currentColor" stroke="none"/><circle cx="3" cy="11.5" r=".7" fill="currentColor" stroke="none"/>',
    save: '<path d="M3 3.8A.8.8 0 0 1 3.8 3h7l2.2 2.2v7a.8.8 0 0 1-.8.8H3.8a.8.8 0 0 1-.8-.8z"/><path d="M5.5 3v2.8h4.2V3M5.2 13V9.4h5.6V13"/>',
    play: '<path d="M5 3.4v9.2l7.4-4.6z"/>',
    reload: '<path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13 2.8v2.6h-2.6"/>',
    remove: '<path d="M2.8 4.5h10.4M6.3 4.5V3h3.4v1.5M4.2 4.5l.6 8.4a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8.4M6.7 7v4.3M9.3 7v4.3"/>',
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8a1.3 1.3 0 0 0-1.3 1.3v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/>',
    warning: '<path d="M8 2.3l6 10.7H2z"/><path d="M8 6.6v3"/><circle cx="8" cy="11.3" r=".6" fill="currentColor" stroke="none"/>',
    shield: '<path d="M8 1.8l5 1.9v3.8c0 3.1-2.1 5.6-5 6.7-2.9-1.1-5-3.6-5-6.7V3.7z"/><path d="M8 5.4v3"/><circle cx="8" cy="10.6" r=".6" fill="currentColor" stroke="none"/>',
    error: '<circle cx="8" cy="8" r="6"/><path d="M8 4.9v3.6"/><circle cx="8" cy="11" r=".65" fill="currentColor" stroke="none"/>',
    yes: '<circle cx="8" cy="8" r="6"/><path d="M5.4 8.2l1.8 1.8 3.4-3.8"/>',
    no: '<circle cx="8" cy="8" r="6"/><path d="M5.8 5.8l4.4 4.4"/>',
    key: '<circle cx="5.5" cy="10.5" r="2.8"/><path d="M7.5 8.5l5.5-5.5M11 5l1.6 1.6M9.4 6.6l1.2 1.2"/>',
    empty: '<path d="M5.2 3.2C3.8 3.2 3.6 4 3.6 5v1.4c0 .8-.5 1.4-1.3 1.6.8.2 1.3.8 1.3 1.6V11c0 1 .2 1.8 1.6 1.8M10.8 3.2c1.4 0 1.6.8 1.6 1.8v1.4c0 .8.5 1.4 1.3 1.6-.8.2-1.3.8-1.3 1.6V11c0 1-.2 1.8-1.6 1.8"/>',
    edit: '<path d="M10.6 2.9l2.5 2.5-7.6 7.6H3v-2.5z"/><path d="M9.2 4.3l2.5 2.5"/>',
  };

  const STYLE = `
    .root { font: 13px/1.45 var(--font); color: var(--text); -webkit-font-smoothing: antialiased; }
    .panel { position: fixed; inset-block-start: 12px; inset-inline-end: 12px; width: min(560px, calc(100vw - 24px)); max-height: calc(100vh - 24px); display: flex; flex-direction: column;
      pointer-events: auto; overflow: hidden; z-index: 3; }
    .panel.tall { height: calc(100vh - 24px); }
    .panel.start { inset-inline-end: auto; inset-inline-start: 12px; }
    svg.icon { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; flex: none; }
    [dir="rtl"] .back svg.icon { transform: scaleX(-1); }
    button, input, select, textarea { font: inherit; color: inherit; }
    .titles { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .site { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: ltr; text-align: start; unicode-bidi: plaintext; }
    .tab:focus-visible { outline-offset: -3px; }
    .body { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
    .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .field-label { color: var(--muted); font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
    select, input[type="text"], input[type="url"] { width: 100%; }
    .code-text { font: 12px var(--mono); direction: ltr; text-align: start; }
    input.invalid { border-color: var(--danger); background: var(--danger-soft); }
    .hint { color: var(--muted); font-size: 11.5px; line-height: 1.4; }
    /* the list */
    .list-head { display: flex; align-items: center; gap: 8px; padding: 12px 14px 6px; }
    .list-title { margin: 0; flex: 1; font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
    .rules { list-style: none; margin: 0; padding: 0 8px 10px; display: flex; flex-direction: column; gap: 2px; }
    .rule { display: flex; align-items: center; gap: 6px; border-radius: 11px; padding-inline: 10px 4px; }
    .rule:hover, .rule.current { background: var(--hover); }
    .rule.off .rule-name { color: var(--muted); }
    .row-main { all: unset; flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; padding: 8px 6px; border-radius: 10px; cursor: pointer; }
    .rule-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; align-items: center; gap: 6px; }
    .rule-where { color: var(--muted); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rule-where .code-text { font-size: 11px; }
    .badges { display: inline-flex; gap: 4px; flex: none; }
    .badge { font: 700 9.5px/1 var(--mono); padding: 3px 5px; border-radius: 5px; letter-spacing: .03em; background: var(--accent-soft); color: var(--accent); }
    .badge.js { background: var(--warning-soft); color: var(--warning); }
    .badge.failed { background: var(--danger-soft); color: var(--danger); font-family: inherit; }
    .rule .icon-button { width: 28px; height: 28px; opacity: 0; }
    .rule:hover .icon-button, .rule.current .icon-button, .rule .icon-button:focus-visible { opacity: 1; }
    .list-foot { display: flex; gap: 8px; padding: 10px 14px 14px; border-block-start: 1px solid var(--line); }
    .list-foot .button.primary { flex: 1; }
    /* the elements kept hidden */
    .hidden-section { border-block-start: 1px solid var(--line); }
    .hidden-section[hidden] { display: none; }
    .hidden-hint { margin: 0; padding: 0 14px 6px; }
    .hidden-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; padding: 7px 6px; }
    .hidden-selector { font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
    .hidden-rule.off .hidden-selector { color: var(--muted); }
    .not-found { color: var(--warning); font-weight: 600; }
    .hidden-edit-line { display: flex; gap: 6px; align-items: center; }
    .hidden-edit-line input { flex: 1; min-width: 0; height: 28px; }
    .hidden-edit-line input.invalid { border-color: var(--danger); }
    /* the editor */
    .edit { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
    .edit-head { display: flex; align-items: center; gap: 4px; padding: 10px 10px 0; padding-inline-start: 6px; flex: none; }
    .edit-name { flex: 1; min-width: 0; height: 34px !important; font-size: 14px !important; font-weight: 650; background: transparent !important; border-color: transparent !important; }
    .edit-name:hover { border-color: var(--line) !important; }
    .edit-name:focus-visible { background: var(--raised) !important; }
    .switch-row { display: inline-flex; align-items: center; gap: 7px; padding: 0 8px; height: 30px; border-radius: 8px; cursor: pointer; color: var(--muted); font-size: 12px; font-weight: 600; flex: none; }
    .switch-row:hover { background: var(--hover); }
    .where { display: grid; grid-template-columns: minmax(0, 150px) minmax(0, 1fr); gap: 6px 8px; padding: 8px 14px 0; flex: none; }
    .where .field-label { grid-column: 1 / -1; }
    .match-line { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-height: 22px; font-size: 12px; }
    .status { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; }
    .status svg.icon { width: 14px; height: 14px; }
    .status.yes { color: var(--success); }
    .status.no { color: var(--muted); }
    .status.bad { color: var(--danger); font-weight: 500; }
    .try { grid-column: 1 / -1; display: flex; gap: 8px; align-items: center; }
    .try input { height: 28px; font-size: 12px; flex: 1; }
    .tabs-row { display: flex; align-items: flex-end; gap: 2px; padding: 10px 14px 0; border-block-end: 1px solid var(--line); flex: none; }
    .tab { all: unset; position: relative; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: 8px 8px 0 0; cursor: pointer; color: var(--muted); font-weight: 600; font-size: 12.5px; }
    .tab:hover { color: var(--text); background: var(--hover); }
    .tab[aria-selected="true"] { color: var(--text); }
    .tab[aria-selected="true"]::after { content: ""; position: absolute; inset-inline: 8px; inset-block-end: -1px; height: 2px; border-radius: 2px; background: var(--accent); }
    .tab-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }
    .tab-dot.problem { background: var(--danger); }
    .tabs-row .spacer { flex: 1; }
    .live { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 11.5px; padding-block-end: 8px; }
    .live::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--success); box-shadow: 0 0 0 3px var(--success-soft); }
    .code-pane { display: flex; flex-direction: column; gap: 8px; padding: 10px 14px 0; flex: 1 1 auto; min-height: 0; }
    .code-pane .code-editor { flex: 1 1 auto; min-height: 180px; }
    .code-pane.panes { padding: 0; }
    .code-pane.bottom { flex: none; padding-block-start: 6px; }
    .options { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: center; gap: 6px 10px; flex: none; }
    .options .field { display: contents; }
    .options .hint { grid-column: 1 / -1; }
    .card { display: flex; gap: 9px; align-items: flex-start; padding: 9px 11px; border-radius: 10px; font-size: 12px; flex: none; }
    .card svg.icon { width: 15px; height: 15px; margin-top: 1px; }
    .card-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
    .card.warning { background: var(--warning-soft); color: var(--warning); }
    .card.setup { background: var(--accent-soft); color: var(--text); }
    .card.setup svg.icon { color: var(--accent); }
    .card.failed { background: var(--danger-soft); color: var(--danger); }
    .card.failed .card-text { color: var(--text); }
    .card-title { font-weight: 650; }
    .problems { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; flex: none; max-height: 64px; overflow: auto; }
    .problem { all: unset; display: flex; gap: 6px; align-items: center; font-size: 12px; color: var(--danger); cursor: pointer; border-radius: 5px; padding: 1px 4px; }
    .problem:hover { background: var(--danger-soft); }
    .problem svg.icon { width: 13px; height: 13px; }
    .keys { color: var(--muted); font-size: 11px; flex: none; }
    .edit-foot { display: flex; align-items: center; gap: 8px; padding: 10px 14px 14px; flex: none; flex-wrap: wrap; }
    .edit-foot .spacer { flex: 1; }
    .confirm { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px; border-radius: 10px; background: var(--warning-soft); }
    .confirm-text { flex: 1; font-weight: 600; color: var(--warning); }
    .toast { opacity: 0; transition: opacity .15s; pointer-events: none; animation: none; }
    .toast.shown { opacity: 1; pointer-events: auto; }
    @media (prefers-reduced-motion: reduce) { .panel, .toast, input[type="checkbox"].toggle, input[type="checkbox"].toggle::after { animation: none !important; transition: none !important; } }
    @media print { .root { display: none !important; } }
  ` + codeEditor.STYLE;

  // ---------------------------------------------------------------- the shadow root
  const host = document.createElement('windowful-site-code');
  host.dataset.testid = 'site-code-host';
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
  const iconButton = (testid, name, action, className = 'icon-button ui-icon-button') => {
    const button = make('button', className, testid);
    button.type = 'button';
    button.append(icon(name));
    button.addEventListener('click', action);
    return button;
  };
  const textButton = (testid, name, action, className = 'button ui-button') => {
    const button = make('button', className, testid);
    button.type = 'button';
    if (name) button.append(icon(name));
    button.append(make('span', null, testid + '-label'));
    if (action) button.addEventListener('click', action);
    return button;
  };
  const setLabel = (button, label) => { button.lastChild.textContent = label; };
  const setIconLabel = (button, label) => { button.setAttribute('aria-label', label); button.title = label; };
  const select = (testid, values) => {
    const element = make('select', 'ui-select', testid);
    for (const value of values) element.append(Object.assign(make('option', null, `${testid}-option`), { value }));
    return element;
  };

  // ---------------------------------------------------------------- the state
  let setup = { texts: {} };
  let texts = {};
  let rules = []; // the rules that apply to this page, in their order
  let hiddenRules = []; // the elements kept hidden on this page's site ([{ id, scope, target, selector, label, enabled, created }])
  let editingHidden = ''; // the id of the one whose selector is being edited
  let status = { permission: false, usable: false, needsSwitch: true, canRunNow: false };
  let errors = {}; // rule id -> the error its script last threw
  let opened = false;
  let view = 'list'; // 'list' or 'edit'
  let draft = null; // the rule being edited: { id ('' when new), name, enabled, scope, target, css, js, runAt, world }
  let saved = ''; // the rule being edited as it was saved (JSON), to tell whether it changed
  let tab = 'css';
  let currentRule = 0;
  let previewTimer = 0, toastTimer = 0;
  let undoAction = null;
  let pageFocus = null;

  const lang = () => (setup && typeof setup.lang === 'string' && setup.lang) || 'en';
  const fill = (template, values) => String(template || '').replace(/\{(\w+)\}/g, (whole, name) => (name in values ? values[name] : whole));
  const pageUrl = () => match.withoutHash(location.href);
  const ask = (action, payload = {}) => {
    if (!alive()) return Promise.resolve(null);
    return chrome.runtime.sendMessage({ type: MESSAGE_TYPE, action, ...payload }).then((answer) => {
      if (answer && Array.isArray(answer.rules)) rules = answer.rules;
      if (answer && Array.isArray(answer.hidden)) hiddenRules = answer.hidden;
      if (answer && answer.status && typeof answer.status === 'object') status = answer.status;
      if (answer && answer.errors && typeof answer.errors === 'object') errors = answer.errors;
      return answer;
    }, () => null);
  };
  const siteCss = () => (window.__tabazingSiteCss && window.__tabazingSiteCss.alive() ? window.__tabazingSiteCss : null);
  const hasText = (text) => typeof text === 'string' && text.trim() !== '';
  const scopeText = (scope) => (texts.scopes && texts.scopes[scope]) || scope;
  // Where a rule applies, on one line: its kind of address in the page's language, then the address itself, left to right.
  function whereParts(rule, line, testid) {
    const plainSite = rule.scope === 'site' && rule.target !== 'file://';
    if (!plainSite) line.append(make('span', null, `${testid}-scope`, `${scopeText(rule.scope)} · `));
    const target = make('bdi', plainSite ? null : 'code-text', `${testid}-text`, plainSite ? rule.target.replace(/^https?:\/\//, '') : rule.target);
    target.dir = 'ltr';
    line.append(target);
  }

  // ---------------------------------------------------------------- the panel
  const root = make('div', 'root', 'site-code-root');
  const panel = make('section', 'panel ui-panel', 'site-code-panel');
  panel.tabIndex = -1;
  panel.setAttribute('role', 'dialog');
  const head = make('div', 'head ui-header', 'site-code-head');
  const logo = make('div', 'logo ui-logo', 'site-code-logo');
  logo.append(icon('logo'));
  const titles = make('div', 'titles', 'site-code-titles');
  const title = make('h2', 'title ui-title', 'site-code-title');
  title.id = 'site-code-title';
  const siteLine = make('span', 'site ui-subtitle', 'site-code-site');
  titles.append(title, siteLine);
  panel.setAttribute('aria-labelledby', title.id);
  const managerButton = iconButton('site-code-manager', 'list', () => ask('manager'));
  const dockButton = iconButton('site-code-dock', 'dock', () => { panelDrag?.reset(); panel.classList.toggle('start'); });
  const closeButton = iconButton('site-code-close', 'close', () => leave(() => close()), 'icon-button ui-icon-button ui-close');
  // (moved by its grip or its title bar, kept where it is put; docked again by the dock button)
  const draggable = globalThis.__tabazingDraggable;
  const panelGrip = draggable ? draggable.grip('site-code-grip') : null;
  head.append(...(panelGrip ? [panelGrip] : []), logo, titles, managerButton, dockButton, closeButton);
  const panelDrag = draggable ? draggable.makeDraggable(panel, { handle: head, grip: panelGrip, kind: 'site-code' }) : null;

  // -- the list of this page's rules
  const listView = make('div', 'body', 'site-code-list-view');
  const listHead = make('div', 'list-head', 'site-code-list-head');
  const listTitle = make('h3', 'list-title', 'site-code-list-title');
  listTitle.id = 'site-code-list-title';
  listHead.append(listTitle);
  const ruleList = make('ul', 'rules', 'site-code-rules');
  ruleList.setAttribute('aria-labelledby', listTitle.id);
  ruleList.addEventListener('keydown', onListKey);
  const empty = make('div', 'empty ui-empty', 'site-code-empty');
  const emptyTitle = make('strong', null, 'site-code-empty-title');
  const emptyHint = make('span', null, 'site-code-empty-hint');
  empty.append(icon('empty'), emptyTitle, emptyHint);
  listView.append(listHead, ruleList, empty);
  // -- the elements kept hidden on this site (Page tools -> Hide elements, "Keep hidden after reload")
  const hiddenSection = make('section', 'hidden-section', 'site-code-hidden');
  const hiddenHead = make('div', 'list-head', 'site-code-hidden-head');
  const hiddenTitle = make('h3', 'list-title', 'site-code-hidden-title');
  hiddenTitle.id = 'site-code-hidden-title';
  hiddenSection.setAttribute('aria-labelledby', hiddenTitle.id);
  const hiddenRemoveAll = textButton('site-code-hidden-remove-all', 'remove', () => removeAllHidden(), 'button ui-button ui-small ui-danger');
  hiddenHead.append(hiddenTitle, hiddenRemoveAll);
  const hiddenHint = make('p', 'hint hidden-hint', 'site-code-hidden-hint');
  const hiddenList = make('ul', 'rules', 'site-code-hidden-rules');
  hiddenList.setAttribute('aria-labelledby', hiddenTitle.id);
  hiddenSection.append(hiddenHead, hiddenHint, hiddenList);
  listView.append(hiddenSection);
  const listFoot = make('div', 'list-foot', 'site-code-list-foot');
  const newButton = textButton('site-code-new', 'plus', () => edit(null), 'button primary ui-button ui-primary');
  const allButton = textButton('site-code-all', 'list', () => ask('manager'));
  listFoot.append(newButton, allButton);

  // -- editing a rule
  const editView = make('div', 'edit', 'site-code-edit-view');
  const editHead = make('div', 'edit-head', 'site-code-edit-head');
  const backButton = iconButton('site-code-back', 'back', () => leave(() => showList()), 'icon-button ui-icon-button back');
  const nameInput = make('input', 'edit-name ui-input', 'site-code-name');
  nameInput.type = 'text';
  nameInput.maxLength = NAME_MAX;
  nameInput.autocomplete = 'off';
  nameInput.spellcheck = false;
  const enabledRow = make('label', 'switch-row', 'site-code-enabled-row');
  const enabledInput = make('input', 'toggle ui-switch', 'site-code-enabled');
  enabledInput.type = 'checkbox';
  enabledInput.setAttribute('role', 'switch');
  const enabledLabel = make('span', null, 'site-code-enabled-label');
  enabledRow.append(enabledInput, enabledLabel);
  const duplicateButton = iconButton('site-code-duplicate', 'copy', () => duplicateDraft());
  const deleteButton = iconButton('site-code-delete', 'remove', () => draft && draft.id && removeRule(draft.id), 'icon-button ui-icon-button ui-danger danger');
  editHead.append(backButton, nameInput, enabledRow, duplicateButton, deleteButton);

  const where = make('div', 'where', 'site-code-where');
  const whereLabel = make('label', 'field-label', 'site-code-where-label');
  whereLabel.htmlFor = 'site-code-scope';
  const scopeSelect = select('site-code-scope', match.SCOPES);
  scopeSelect.id = 'site-code-scope';
  const targetInput = make('input', 'code-text ui-input', 'site-code-target');
  targetInput.type = 'text';
  targetInput.maxLength = TARGET_MAX;
  targetInput.spellcheck = false;
  targetInput.autocomplete = 'off';
  targetInput.dir = 'ltr';
  const matchLine = make('div', 'match-line', 'site-code-match-line');
  const matchStatus = make('span', 'status', 'site-code-matches');
  const tryToggle = make('button', 'link ui-link', 'site-code-try-toggle');
  tryToggle.type = 'button';
  matchLine.append(matchStatus, tryToggle);
  const tryRow = make('div', 'try', 'site-code-try');
  tryRow.hidden = true;
  const tryInput = make('input', 'code-text ui-input', 'site-code-try-input');
  tryInput.type = 'url';
  tryInput.spellcheck = false;
  tryInput.autocomplete = 'off';
  tryInput.dir = 'ltr';
  const tryStatus = make('span', 'status', 'site-code-try-status');
  tryRow.append(tryInput, tryStatus);
  where.append(whereLabel, scopeSelect, targetInput, matchLine, tryRow);
  tryToggle.addEventListener('click', () => { tryRow.hidden = !tryRow.hidden; tryToggle.setAttribute('aria-expanded', String(!tryRow.hidden)); if (!tryRow.hidden) tryInput.focus(); });
  tryInput.addEventListener('input', () => showMatches());

  const tabsRow = make('div', 'tabs-row', 'site-code-tabs');
  tabsRow.setAttribute('role', 'tablist');
  const tabButton = (name) => {
    const button = make('button', 'tab', `site-code-tab-${name}`);
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.id = `site-code-tab-${name}`;
    button.setAttribute('aria-controls', `site-code-pane-${name}`);
    button.append(make('span', null, `site-code-tab-${name}-label`), Object.assign(make('span', 'tab-dot', `site-code-tab-${name}-dot`), { hidden: true }));
    button.addEventListener('click', () => showTab(name));
    return button;
  };
  const cssTab = tabButton('css'), jsTab = tabButton('js');
  const live = make('span', 'live', 'site-code-live');
  tabsRow.append(cssTab, jsTab, make('span', 'spacer', 'site-code-tabs-spacer'), live);
  tabsRow.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    showTab(tab === 'css' ? 'js' : 'css');
    (tab === 'css' ? cssTab : jsTab).focus();
  });

  const editorTexts = () => ({
    find: texts.find, previous: texts.findPrevious, next: texts.findNext, close: texts.findClose, none: texts.findNone,
    count: (current, total) => fill(texts.findCount, { current, total }),
  });
  const problemsFor = { css: [], js: [] };
  const makeEditor = (language) => codeEditor.create({
    language, testid: `site-code-${language}-editor`, texts: editorTexts(),
    onInput: () => { changed(); if (language === 'css') previewSoon(); },
    onSave: () => save(),
    onCheck: (list) => { problemsFor[language] = list; showProblems(); },
  });
  let cssEditor = null, jsEditor = null; // (made on the first run, with the texts)

  const cssPane = make('div', 'code-pane', 'site-code-pane-css');
  cssPane.id = 'site-code-pane-css';
  cssPane.setAttribute('role', 'tabpanel');
  cssPane.setAttribute('aria-labelledby', cssTab.id);
  const jsPane = make('div', 'code-pane', 'site-code-pane-js');
  jsPane.id = 'site-code-pane-js';
  jsPane.setAttribute('role', 'tabpanel');
  jsPane.setAttribute('aria-labelledby', jsTab.id);
  const card = (kind, testid, iconName) => {
    const element = make('div', `card ${kind}`, testid);
    const body = make('div', 'card-text', `${testid}-text`);
    element.append(icon(iconName), body);
    return [element, body];
  };
  const [setupCard, setupBody] = card('setup', 'site-code-setup', 'key');
  const setupTitle = make('span', 'card-title', 'site-code-setup-title');
  const setupText = make('span', null, 'site-code-setup-message');
  const setupButton = textButton('site-code-setup-button', null, () => ask('setup'), 'button primary small ui-button ui-primary ui-small');
  setupBody.append(setupTitle, setupText, setupButton);
  const [warningCard, warningBody] = card('warning', 'site-code-warning', 'shield');
  const warningText = make('span', null, 'site-code-warning-message');
  warningBody.append(warningText);
  const options = make('div', 'options', 'site-code-options');
  const runAtField = make('label', 'field', 'site-code-run-at-field');
  const runAtLabel = make('span', 'field-label', 'site-code-run-at-label');
  const runAtSelect = select('site-code-run-at', ['document_start', 'document_end', 'document_idle']);
  runAtField.append(runAtLabel, runAtSelect);
  const worldField = make('label', 'field', 'site-code-world-field');
  const worldLabel = make('span', 'field-label', 'site-code-world-label');
  const worldSelect = select('site-code-world', ['USER_SCRIPT', 'MAIN']);
  worldField.append(worldLabel, worldSelect);
  const worldHint = make('span', 'hint', 'site-code-world-hint');
  options.append(runAtField, worldField, worldHint);
  const [failedCard, failedBody] = card('failed', 'site-code-failed', 'error');
  const failedText = make('button', 'problem', 'site-code-failed-message');
  failedText.type = 'button';
  failedBody.append(failedText);
  failedText.addEventListener('click', () => { const error = draft && errors[draft.id]; if (error && error.line) { showTab('js'); jsEditor.goTo(error.line, error.column); } });
  const problemList = make('ul', 'problems', 'site-code-problems');
  const keysLine = make('span', 'keys', 'site-code-keys');
  jsPane.append(setupCard, warningCard, options, failedCard);
  const panes = make('div', 'code-pane panes', 'site-code-panes');
  panes.append(cssPane, jsPane);
  const bottom = make('div', 'code-pane bottom', 'site-code-bottom');
  bottom.append(problemList, keysLine);

  const editFoot = make('div', 'edit-foot', 'site-code-edit-foot');
  const saveButton = textButton('site-code-save', 'save', () => save(), 'button primary ui-button ui-primary');
  const discardButton = textButton('site-code-discard', null, () => discard());
  const runButton = textButton('site-code-run', 'play', () => runNow());
  const reloadButton = textButton('site-code-reload', 'reload', () => location.reload());
  reloadButton.hidden = true;
  const footSpacer = make('span', 'spacer', 'site-code-foot-spacer');
  const confirmBar = make('div', 'confirm', 'site-code-confirm');
  confirmBar.hidden = true;
  const confirmText = make('span', 'confirm-text', 'site-code-confirm-text');
  const confirmDiscard = textButton('site-code-confirm-discard', null, null, 'button small danger ui-button ui-small ui-danger');
  const confirmKeep = textButton('site-code-confirm-keep', null, () => hideConfirm(), 'button small ui-button ui-small');
  confirmBar.append(confirmText, confirmDiscard, confirmKeep);
  editFoot.append(saveButton, discardButton, footSpacer, reloadButton, runButton, confirmBar);
  editView.append(editHead, where, tabsRow, panes, bottom, editFoot);

  panel.append(head, listView, listFoot, editView);
  const toast = make('div', 'toast ui-toast', 'site-code-toast');
  toast.setAttribute('role', 'status');
  const toastText = make('span', null, 'site-code-toast-text');
  const toastUndo = make('button', 'toast-undo ui-toast-action', 'site-code-toast-undo');
  toastUndo.type = 'button';
  toastUndo.hidden = true;
  toastUndo.addEventListener('click', () => { const action = undoAction; hideToast(); if (action) action(); });
  toast.append(toastText, toastUndo);
  root.append(panel, toast);
  shadow.append(root);
  panel.hidden = true;

  // Keys in the panel are its own: none reaches the page. Esc goes back, then closes; Ctrl+S saves.
  root.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      if (!confirmBar.hidden) hideConfirm();
      else if (view === 'edit') leave(() => showList());
      else close();
      return;
    }
    if (view === 'edit' && (event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 's' || event.key === 'S') && !event.defaultPrevented) { event.preventDefault(); save(); }
  });
  for (const type of ['keyup', 'keypress', 'input', 'beforeinput', 'focusin', 'focusout', 'paste', 'copy', 'cut']) root.addEventListener(type, (event) => event.stopPropagation());

  // ---------------------------------------------------------------- texts
  function applyTexts() {
    root.dir = setup.dir === 'rtl' ? 'rtl' : 'ltr';
    root.lang = lang();
    title.textContent = texts.title || '';
    siteLine.textContent = match.originOf(location.href).replace(/^https?:\/\//, '') || location.href;
    setIconLabel(managerButton, texts.allRules || '');
    setIconLabel(dockButton, texts.dock || '');
    if (panelGrip) { panelGrip.setAttribute('aria-label', texts.move || ''); panelGrip.setAttribute('aria-description', texts.moveTip || ''); panelGrip.title = texts.moveTip || ''; }
    setIconLabel(closeButton, texts.close || '');
    listTitle.textContent = texts.onThisPage || '';
    emptyTitle.textContent = texts.empty || '';
    emptyHint.textContent = texts.emptyHint || '';
    setLabel(newButton, texts.newRule || '');
    setLabel(allButton, texts.allRules || '');
    setIconLabel(backButton, texts.back || '');
    nameInput.placeholder = texts.namePlaceholder || '';
    nameInput.setAttribute('aria-label', texts.name || '');
    enabledLabel.textContent = texts.enabled || '';
    setIconLabel(duplicateButton, texts.duplicate || '');
    setIconLabel(deleteButton, texts.remove || '');
    whereLabel.textContent = texts.appliesTo || '';
    for (const option of scopeSelect.options) option.textContent = scopeText(option.value);
    targetInput.setAttribute('aria-label', texts.appliesTo || '');
    tryToggle.textContent = texts.tryLink || '';
    tryToggle.setAttribute('aria-expanded', 'false');
    tryInput.placeholder = texts.tryPlaceholder || '';
    tryInput.setAttribute('aria-label', texts.tryLink || '');
    cssTab.firstChild.textContent = texts.css || 'CSS';
    jsTab.firstChild.textContent = texts.js || 'JavaScript';
    live.textContent = texts.live || '';
    cssEditor.input.placeholder = texts.cssPlaceholder || '';
    cssEditor.input.setAttribute('aria-label', texts.css || 'CSS');
    jsEditor.input.placeholder = texts.jsPlaceholder || '';
    jsEditor.input.setAttribute('aria-label', texts.js || 'JavaScript');
    setupTitle.textContent = texts.setupTitle || '';
    setupText.textContent = texts.setupText || '';
    setLabel(setupButton, texts.setupButton || '');
    warningText.textContent = texts.warning || '';
    runAtLabel.textContent = texts.runAt || '';
    for (const option of runAtSelect.options) option.textContent = (texts.runAtOptions || {})[option.value] || option.value;
    worldLabel.textContent = texts.world || '';
    for (const option of worldSelect.options) option.textContent = (texts.worldOptions || {})[option.value] || option.value;
    keysLine.textContent = texts.keys || '';
    setLabel(saveButton, texts.save || '');
    saveButton.title = texts.saveTitle || '';
    setLabel(discardButton, texts.discard || '');
    setLabel(runButton, texts.runNow || '');
    runButton.title = texts.runNowHint || '';
    setLabel(reloadButton, texts.reload || '');
    confirmText.textContent = texts.unsaved || '';
    setLabel(confirmDiscard, texts.discard || '');
    setLabel(confirmKeep, texts.keepEditing || '');
    toastUndo.textContent = texts.undo || '';
    hiddenTitle.textContent = texts.hiddenTitle || '';
    hiddenHint.textContent = texts.hiddenHint || '';
    setLabel(hiddenRemoveAll, texts.hiddenRemoveAll || '');
  }

  // ---------------------------------------------------------------- the list
  function renderList() {
    const focused = shadow.activeElement && ruleList.contains(shadow.activeElement) ? shadow.activeElement.closest('.rule')?.dataset.ruleId : '';
    ruleList.replaceChildren();
    rules.forEach((rule, index) => {
      const row = make('li', `rule${rule.enabled ? '' : ' off'}`, 'site-code-rule');
      row.dataset.ruleId = rule.id;
      const toggle = make('input', 'toggle ui-switch', 'site-code-rule-toggle');
      toggle.type = 'checkbox';
      toggle.setAttribute('role', 'switch');
      toggle.checked = rule.enabled;
      toggle.setAttribute('aria-label', fill(texts.toggleRule, { name: rule.name }));
      toggle.addEventListener('change', () => toggleRule(rule.id, toggle.checked));
      const main = make('button', 'row-main', 'site-code-rule-main');
      main.type = 'button';
      const name = make('span', 'rule-name', 'site-code-rule-name');
      name.append(make('span', null, 'site-code-rule-name-text', rule.name));
      const badges = make('span', 'badges', 'site-code-rule-badges');
      if (hasText(rule.css)) badges.append(make('span', 'badge', 'site-code-rule-badge-css', 'CSS'));
      if (hasText(rule.js)) badges.append(make('span', 'badge js', 'site-code-rule-badge-js', 'JS'));
      if (errors[rule.id]) { const failed = make('span', 'badge failed', 'site-code-rule-badge-failed', '!'); failed.title = errors[rule.id].message; badges.append(failed); }
      name.append(badges);
      const whereLine = make('span', 'rule-where', 'site-code-rule-where');
      whereParts(rule, whereLine, 'site-code-rule-where');
      main.append(name, whereLine);
      main.addEventListener('click', () => edit(rule));
      main.addEventListener('focus', () => { currentRule = index; markCurrent(); });
      const remove = iconButton('site-code-rule-remove', 'remove', () => removeRule(rule.id), 'icon-button ui-icon-button ui-danger danger');
      setIconLabel(remove, texts.remove || '');
      row.append(toggle, main, remove);
      ruleList.append(row);
    });
    empty.hidden = rules.length > 0;
    listHead.hidden = rules.length === 0;
    currentRule = Math.min(currentRule, Math.max(0, rules.length - 1));
    markCurrent();
    if (focused) focusRule(focused);
    renderHidden();
  }

  // ---------------------------------------------------------------- the elements kept hidden
  const finds = (selector) => { try { return !!document.querySelector(selector); } catch { return false; } };
  const validSelector = (selector) => { try { document.createDocumentFragment().querySelector(selector); return selector.trim() !== ''; } catch { return false; } };
  const appliesHere = (rule) => rule.scope !== 'page' || rule.target === pageUrl();
  const labelText = (rule) => {
    const label = rule.label || {};
    return [label.tag ? '<' + label.tag + '>' : '', label.text ? '“' + label.text + '”' : ''].filter(Boolean).join(' ') || rule.selector;
  };
  const timeText = (time) => { try { return new Intl.DateTimeFormat(lang(), { dateStyle: 'medium', timeStyle: 'short' }).format(time); } catch { return new Date(time).toLocaleString(); } };
  const focusHiddenEdit = (id) => [...hiddenList.children].find((row) => row.dataset.ruleId === id)?.querySelector('[data-testid="site-code-hidden-edit"]')?.focus();
  function renderHidden() {
    const focusedId = shadow.activeElement && hiddenList.contains(shadow.activeElement) ? shadow.activeElement.closest('.rule')?.dataset.ruleId : '';
    const focusedTestid = focusedId ? shadow.activeElement.dataset.testid : '';
    hiddenList.replaceChildren(...hiddenRules.map(hiddenRow));
    hiddenSection.hidden = !hiddenRules.length;
    if (focusedId) {
      const row = [...hiddenList.children].find((item) => item.dataset.ruleId === focusedId);
      const again = row && (row.querySelector(`[data-testid="${focusedTestid}"]`) || row.querySelector('input, button'));
      if (again) again.focus();
      else (hiddenList.querySelector('input, button') || newButton).focus();
    }
  }
  function hiddenRow(rule) {
    const row = make('li', `rule hidden-rule${rule.enabled ? '' : ' off'}`, 'site-code-hidden-rule');
    row.dataset.ruleId = rule.id;
    const toggle = make('input', 'toggle ui-switch', 'site-code-hidden-toggle');
    toggle.type = 'checkbox';
    toggle.setAttribute('role', 'switch');
    toggle.checked = rule.enabled;
    toggle.setAttribute('aria-label', fill(texts.hiddenToggle, { name: labelText(rule) }));
    toggle.addEventListener('change', () => hiddenAction('hidden-toggle', { id: rule.id, enabled: toggle.checked }));
    const main = make('div', 'hidden-main', 'site-code-hidden-main');
    const meta = make('span', 'rule-where', 'site-code-hidden-meta');
    meta.append(make('span', null, 'site-code-hidden-label', labelText(rule)), document.createTextNode(' · '),
      make('span', null, 'site-code-hidden-scope', (texts.hiddenScopes || {})[rule.scope] || rule.scope), document.createTextNode(' · '),
      make('span', null, 'site-code-hidden-at', fill(texts.hiddenAt, { time: timeText(rule.created) })));
    if (rule.enabled && appliesHere(rule) && !finds(rule.selector)) meta.append(document.createTextNode(' · '), make('span', 'not-found', 'site-code-hidden-not-found', texts.hiddenNotFound || ''));
    if (editingHidden === rule.id) {
      const input = make('input', 'code-text ui-input', 'site-code-hidden-selector-input');
      input.type = 'text';
      input.value = rule.selector;
      input.spellcheck = false;
      input.autocomplete = 'off';
      input.dir = 'ltr';
      input.setAttribute('aria-label', texts.hiddenEdit || '');
      const saveSelector = async () => {
        const selector = input.value.trim();
        const bad = () => { input.classList.add('invalid'); input.setAttribute('aria-invalid', 'true'); say(texts.hiddenBadSelector || ''); input.focus(); };
        if (!validSelector(selector)) return bad();
        const answer = await ask('hidden-edit', { id: rule.id, selector });
        if (!answer || answer.ok === false) return bad();
        editingHidden = '';
        renderHidden();
        focusHiddenEdit(rule.id);
      };
      const cancel = () => { editingHidden = ''; renderHidden(); focusHiddenEdit(rule.id); };
      input.addEventListener('input', () => { input.classList.remove('invalid'); input.removeAttribute('aria-invalid'); });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); saveSelector(); }
        else if (event.key === 'Escape') { event.preventDefault(); cancel(); }
      });
      const line = make('div', 'hidden-edit-line', 'site-code-hidden-edit-line');
      const saveButton = textButton('site-code-hidden-save', 'save', saveSelector, 'button ui-button ui-small ui-primary');
      setLabel(saveButton, texts.hiddenSave || '');
      const cancelButton = textButton('site-code-hidden-cancel', null, cancel, 'button ui-button ui-small');
      setLabel(cancelButton, texts.hiddenCancel || '');
      line.append(input, saveButton, cancelButton);
      main.append(line, meta);
      setTimeout(() => { if (input.isConnected) { input.focus(); input.select(); } }, 0);
    } else {
      const selector = make('bdi', 'code-text hidden-selector', 'site-code-hidden-selector', rule.selector);
      selector.dir = 'ltr';
      main.append(selector, meta);
    }
    const editButton = iconButton('site-code-hidden-edit', 'edit', () => { editingHidden = rule.id; renderHidden(); });
    setIconLabel(editButton, texts.hiddenEdit || '');
    const remove = iconButton('site-code-hidden-remove', 'remove', () => hiddenAction('hidden-remove', { id: rule.id }), 'icon-button ui-icon-button ui-danger danger');
    setIconLabel(remove, texts.hiddenRemove || '');
    row.append(toggle, main, ...(editingHidden === rule.id ? [] : [editButton]), remove);
    return row;
  }
  async function hiddenAction(action, payload) {
    await ask(action, payload);
    renderHidden();
  }
  async function removeAllHidden() {
    await ask('hidden-remove-site');
    renderHidden();
    if (!hiddenRules.length && opened) (rules.length ? ruleList.querySelector('.row-main') : newButton)?.focus();
  }
  function markCurrent() {
    [...ruleList.children].forEach((row, index) => row.classList.toggle('current', index === currentRule));
  }
  function focusRule(id) {
    const index = rules.findIndex((rule) => rule.id === id);
    if (index < 0) return;
    currentRule = index;
    markCurrent();
    ruleList.children[index].querySelector('.row-main').focus({ preventScroll: false });
  }
  function onListKey(event) {
    if (!rules.length) return;
    const rule = rules[currentRule];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      currentRule = Math.max(0, Math.min(rules.length - 1, currentRule + (event.key === 'ArrowDown' ? 1 : -1)));
      focusRule(rules[currentRule].id);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      focusRule(rules[event.key === 'Home' ? 0 : rules.length - 1].id);
    } else if (event.key === 'Delete' && rule) {
      event.preventDefault();
      removeRule(rule.id);
    } else if (event.key === ' ' && rule && event.target.classList.contains('row-main')) {
      event.preventDefault();
      toggleRule(rule.id, !rule.enabled);
    }
  }
  async function toggleRule(id, enabled) {
    const answer = await ask('toggle', { id, enabled });
    if (!answer) return;
    renderList();
    focusRule(id);
  }
  async function removeRule(id) {
    const answer = await ask('remove', { id });
    if (!answer || !answer.removed) return;
    const removed = answer.removed;
    if (view === 'edit' && draft && draft.id === id) { endPreview(); draft = null; showList(); }
    else renderList();
    if (rules.length) focusRule(rules[Math.min(currentRule, rules.length - 1)].id);
    else newButton.focus();
    say(fill(texts.deleted, { name: removed.rule.name }), async () => {
      const back = await ask('restore', { rule: removed.rule, index: removed.index });
      if (back && back.rule && opened) { if (view === 'list') { renderList(); focusRule(back.rule.id); } }
    });
  }

  // ---------------------------------------------------------------- editing
  const snapshot = () => JSON.stringify(currentRuleFromForm());
  function currentRuleFromForm() {
    return {
      id: draft ? draft.id : '', name: nameInput.value.trim(), enabled: enabledInput.checked, scope: scopeSelect.value, target: targetInput.value.trim(),
      css: cssEditor.value, js: jsEditor.value, runAt: runAtSelect.value, world: worldSelect.value,
    };
  }
  const dirty = () => !!draft && snapshot() !== saved;
  function edit(rule) {
    const url = pageUrl();
    draft = rule ? { ...rule } : {
      id: '', name: '', enabled: true, scope: 'site', target: match.defaultTarget('site', url), css: '', js: '', runAt: 'document_idle', world: 'USER_SCRIPT',
    };
    nameInput.value = draft.name;
    enabledInput.checked = draft.enabled !== false;
    scopeSelect.value = draft.scope;
    targetInput.value = draft.target;
    cssEditor.value = draft.css || '';
    jsEditor.value = draft.js || '';
    runAtSelect.value = draft.runAt || 'document_idle';
    worldSelect.value = draft.world || 'USER_SCRIPT';
    tryInput.value = '';
    tryRow.hidden = true;
    saved = snapshot();
    hideConfirm();
    view = 'edit';
    listView.hidden = true;
    listFoot.hidden = true;
    editView.hidden = false;
    panel.classList.add('tall');
    showTab(rule && !hasText(rule.css) && hasText(rule.js) ? 'js' : 'css', false);
    changed();
    (rule ? (tab === 'css' ? cssEditor : jsEditor) : { focus: () => nameInput.focus() }).focus();
  }
  function showList() {
    endPreview();
    draft = null;
    view = 'list';
    hideConfirm();
    editView.hidden = true;
    listView.hidden = false;
    listFoot.hidden = false;
    panel.classList.remove('tall');
    renderList();
    if (rules.length) focusRule(rules[Math.min(currentRule, rules.length - 1)].id); else newButton.focus();
  }
  function showTab(name, focus = true) {
    tab = name === 'js' ? 'js' : 'css';
    cssTab.setAttribute('aria-selected', String(tab === 'css'));
    jsTab.setAttribute('aria-selected', String(tab === 'js'));
    cssTab.tabIndex = tab === 'css' ? 0 : -1;
    jsTab.tabIndex = tab === 'js' ? 0 : -1;
    cssPane.hidden = tab !== 'css';
    jsPane.hidden = tab !== 'js';
    live.hidden = tab !== 'css';
    showProblems();
    showRun();
    if (focus) (tab === 'css' ? cssEditor : jsEditor).focus();
  }
  // Whether the rule as it is now applies to this page, and to the link tried; what is wrong with where it applies.
  function showMatches() {
    const rule = currentRuleFromForm();
    const problem = match.targetProblem(rule.scope, rule.target);
    targetInput.classList.toggle('invalid', !!problem);
    targetInput.setAttribute('aria-invalid', String(!!problem));
    targetInput.placeholder = (texts.targetHints || {})[rule.scope] || '';
    targetInput.title = (texts.targetHints || {})[rule.scope] || '';
    const showStatus = (element, kind, text) => {
      element.className = `status ${kind}`;
      element.replaceChildren(icon(kind === 'yes' ? 'yes' : kind === 'bad' ? 'error' : 'no'), make('span', null, `${element.dataset.testid}-text`, text));
      element.dataset.state = kind;
    };
    if (problem) {
      const known = ['site', 'page', 'pattern', 'regex', 'scope'].includes(problem);
      showStatus(matchStatus, 'bad', known ? (texts.targetProblems || {})[problem] || '' : fill(texts.regexProblem, { message: problem }));
      tryStatus.replaceChildren();
      return false;
    }
    const here = match.ruleMatches(rule, pageUrl());
    showStatus(matchStatus, here ? 'yes' : 'no', here ? texts.matchesHere : texts.notHere);
    const link = tryInput.value.trim();
    if (link) {
      const tried = match.ruleMatches(rule, link) || match.ruleMatches(rule, /^[a-z][\w+.-]*:/i.test(link) ? link : 'https://' + link);
      showStatus(tryStatus, tried ? 'yes' : 'no', tried ? texts.tryYes : texts.tryNo);
    } else tryStatus.replaceChildren();
    return true;
  }
  function changed() {
    if (!draft) return;
    showMatches();
    cssTab.querySelector('.tab-dot').hidden = !hasText(cssEditor.value) && !problemsFor.css.length;
    jsTab.querySelector('.tab-dot').hidden = !hasText(jsEditor.value) && !problemsFor.js.length;
    const isNew = !draft.id;
    duplicateButton.hidden = isNew;
    deleteButton.hidden = isNew;
    saveButton.disabled = !dirty() && !isNew;
    discardButton.disabled = !dirty();
    worldHint.textContent = (texts.worldHints || {})[worldSelect.value] || '';
    const scripts = hasText(jsEditor.value) || tab === 'js';
    setupCard.hidden = status.usable || !scripts;
    setupTitle.textContent = status.permission ? texts.switchTitle || '' : texts.setupTitle || '';
    setupText.textContent = status.permission ? texts.switchText || '' : texts.setupText || '';
    const error = draft.id && errors[draft.id];
    failedCard.hidden = !error;
    if (error) failedText.textContent = error.line ? fill(texts.runtimeErrorLine, { line: error.line, message: error.message }) : fill(texts.runtimeError, { message: error.message });
    showRun();
  }
  function showRun() {
    const js = tab === 'js' && hasText(jsEditor.value);
    runButton.hidden = !js || !status.usable;
    runButton.disabled = !status.canRunNow;
    runButton.title = status.canRunNow ? texts.runNowHint || '' : texts.runReload || '';
  }
  function showProblems() {
    problemList.replaceChildren();
    const list = problemsFor[tab] || [];
    for (const problem of list.slice(0, 5)) {
      const item = make('li', null, 'site-code-problem-item');
      const button = make('button', 'problem', 'site-code-problem');
      button.type = 'button';
      const message = tab === 'js' ? problem.message : problem.kind === 'property' || problem.kind === 'value' ? fill((texts.cssProblems || {})[problem.kind], { name: problem.name }) : (texts.cssProblems || {})[problem.kind] || problem.kind;
      button.append(icon('error'), make('span', null, 'site-code-problem-text', fill(texts.problemLine, { line: problem.line, message })));
      button.addEventListener('click', () => (tab === 'js' ? jsEditor : cssEditor).goTo(problem.line, problem.column));
      item.append(button);
      problemList.append(item);
    }
    problemList.hidden = !list.length;
    cssTab.querySelector('.tab-dot').classList.toggle('problem', problemsFor.css.length > 0);
    jsTab.querySelector('.tab-dot').classList.toggle('problem', problemsFor.js.length > 0);
    if (draft) {
      cssTab.querySelector('.tab-dot').hidden = !hasText(cssEditor.value) && !problemsFor.css.length;
      jsTab.querySelector('.tab-dot').hidden = !hasText(jsEditor.value) && !problemsFor.js.length;
    }
  }
  for (const element of [nameInput, targetInput]) element.addEventListener('input', () => { changed(); previewSoon(); });
  for (const element of [enabledInput, scopeSelect, runAtSelect, worldSelect]) element.addEventListener('change', () => {
    if (element === scopeSelect) targetInput.value = match.defaultTarget(scopeSelect.value, pageUrl());
    changed();
    previewSoon();
  });

  // -- the CSS shown on the page as it is typed
  const previewId = () => (draft && draft.id) || DRAFT_ID;
  function previewSoon() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(preview, PREVIEW_MILLISECONDS);
  }
  function preview() {
    clearTimeout(previewTimer);
    const styles = siteCss();
    if (!draft || !styles) return;
    const rule = currentRuleFromForm();
    const shown = rule.enabled && !match.targetProblem(rule.scope, rule.target) && match.ruleMatches(rule, pageUrl());
    styles.preview(previewId(), shown ? rule.css : '');
  }
  function endPreview(id = previewId()) {
    clearTimeout(previewTimer);
    const styles = siteCss();
    if (styles) styles.preview(id, null);
  }

  async function save() {
    if (!draft) return;
    const rule = currentRuleFromForm();
    if (!showMatches()) { targetInput.focus(); say(texts.saveFailed); return; }
    if (!rule.id) delete rule.id;
    const before = previewId();
    const answer = await ask('save', { rule });
    if (!answer || !answer.rule) { say(texts.saveFailed); return; }
    draft = { ...answer.rule };
    nameInput.value = draft.name;
    saved = snapshot();
    const styles = siteCss();
    if (styles) await styles.refresh();
    endPreview(before);
    if (before !== draft.id) endPreview(draft.id);
    changed();
    say(fill(texts.saved, { name: draft.name }));
  }
  function discard() {
    if (!draft) return;
    const original = draft.id ? rules.find((rule) => rule.id === draft.id) || draft : null;
    endPreview();
    edit(original);
  }
  async function duplicateDraft() {
    if (!draft || !draft.id) return;
    leave(async () => {
      const answer = await ask('duplicate', { id: draft.id });
      if (answer && answer.rule) { edit(answer.rule); say(fill(texts.saved, { name: answer.rule.name })); }
    });
  }
  async function runNow() {
    if (!draft || !hasText(jsEditor.value)) return;
    const rule = currentRuleFromForm();
    rule.id = draft.id || DRAFT_ID;
    const answer = await ask('run', { rule, js: jsEditor.value });
    if (answer && answer.ok) { say(texts.ran); return; }
    if (answer && answer.reason === 'reload') { reloadButton.hidden = false; say(texts.runReload); return; }
    if (answer && answer.reason === 'permission') { changed(); say(texts.setupTitle); return; }
    say(texts.runFailed);
  }
  // Leave the rule being edited: at once when nothing changed, else after "Discard" is chosen.
  function leave(then) {
    if (!dirty()) { then(); return; }
    confirmBar.hidden = false;
    for (const element of [saveButton, discardButton, runButton, reloadButton, footSpacer]) {
      element.dataset.wasHidden = String(element.hidden);
      element.hidden = true;
    }
    confirmDiscard.onclick = () => { hideConfirm(); endPreview(); saved = snapshot(); then(); };
    confirmKeep.focus();
  }
  function hideConfirm() {
    if (confirmBar.hidden) return;
    confirmBar.hidden = true;
    for (const element of [saveButton, discardButton, runButton, reloadButton, footSpacer]) { element.hidden = element.dataset.wasHidden === 'true'; delete element.dataset.wasHidden; }
    showRun();
  }

  // ---------------------------------------------------------------- the note
  function say(message, undo) {
    clearTimeout(toastTimer);
    if (!message) { hideToast(); return; }
    attach();
    toastText.textContent = message;
    undoAction = undo || null;
    toastUndo.hidden = !undo;
    toast.classList.add('shown');
    toastTimer = setTimeout(hideToast, undo ? UNDO_MILLISECONDS : TOAST_MILLISECONDS);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    toast.classList.remove('shown');
    undoAction = null;
    toastUndo.hidden = true;
    detachIfIdle();
  }

  // ---------------------------------------------------------------- opening and closing
  const attach = () => { if (!host.isConnected) document.documentElement.append(host); };
  function detachIfIdle() {
    if (!opened && !toast.classList.contains('shown')) host.remove();
  }
  function open() {
    opened = true;
    attach();
    panel.hidden = false;
    const wanted = setup.editId ? rules.find((rule) => rule.id === setup.editId) : null;
    if (wanted) edit(wanted);
    else if (setup.command === 'new') edit(null);
    else showList();
  }
  function close() {
    endPreview();
    opened = false;
    panel.hidden = true;
    draft = null;
    view = 'list';
    if (pageFocus && pageFocus.isConnected) { try { pageFocus.focus({ preventScroll: true }); } catch {} }
    detachIfIdle();
  }
  // What the background says: an error a rule's script threw on this page.
  function onMessage(message) {
    if (!alive()) { stop(); return; }
    if (!message || message.type !== MESSAGE_TYPE || message.action !== 'error' || !message.error) return;
    errors = { ...errors, [message.error.rule]: message.error };
    if (!opened) return;
    if (view === 'list') renderList(); else changed();
  }
  // Back in the page (from setting up scripts, or the manager): what may have changed.
  async function refresh() {
    if (!opened || document.visibilityState !== 'visible') return;
    await ask('state');
    if (view === 'list') renderList(); else changed();
  }
  function run(given) {
    setup = given && typeof given === 'object' ? given : { texts: {} };
    texts = setup.texts || {};
    if (Array.isArray(setup.rules)) rules = setup.rules;
    if (Array.isArray(setup.hidden)) hiddenRules = setup.hidden;
    if (setup.status && typeof setup.status === 'object') status = setup.status;
    if (setup.errors && typeof setup.errors === 'object') errors = setup.errors;
    if (!cssEditor || !opened) {
      if (cssEditor) { cssEditor.destroy(); jsEditor.destroy(); }
      cssEditor = makeEditor('css');
      jsEditor = makeEditor('js');
      cssPane.append(cssEditor.element);
      jsPane.insertBefore(jsEditor.element, options);
    }
    applyTexts();
    if (opened) { leave(() => (setup.editId || setup.command === 'new' ? open() : close())); return; }
    if (!opened) {
      const active = document.activeElement;
      pageFocus = active && active !== document.body && active !== host ? active : null;
    }
    open();
  }
  function stop() {
    close();
    clearTimeout(toastTimer);
    host.remove();
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    document.removeEventListener('visibilitychange', refresh);
    if (window.__tabazingSiteCode === api) delete window.__tabazingSiteCode;
  }
  const api = { alive, stop, run, get opened() { return opened; } };
  window.__tabazingSiteCode = api;
  chrome.runtime.onMessage.addListener(onMessage);
  document.addEventListener('visibilitychange', refresh);
})();
