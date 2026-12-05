// The Form filler page tool (Ctrl+Alt+F; classic script, no imports): fills a page's form fields with realistic made-up
// data (utils/form-data.js: names, addresses, phone numbers, cards, dates… in the page's language's formats, kept to each
// field's rules), or with values that break those rules (to test how the form says so), clears them, and keeps their
// values as named sets per site to put back later (in one go, by a digit, or from the command palette). Fields are found
// and set by utils/form-fields.js so the page's own scripts (React, Vue, Angular, Svelte) notice.
// Never declared in the manifest: the background injects it into a page's top frame only when the tool is asked for, right
// after utils/vendor/faker.js, utils/form-data.js and utils/form-fields.js, and runs it with what to do (run(setup): 'toggle' opens the panel,
// filling when its setting says so, or closes it; 'fill', 'clear' and 'set' do that at once, with a note).
//
// The page is untrusted: the panel is in a closed shadow root (the page can't reach in or restyle it), what the page says
// (its forms' names, the values captured) is shown as text, and keys pressed in the panel go no further than the panel.
// The sets are kept by the background (MESSAGE.FORM_FILLER), for this page's site only.
//
// Idempotent: a live copy makes later copies no-ops; one orphaned by an extension reload is taken down and replaced.
(() => {
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingFormFiller;
  if (existing && existing.alive()) return;
  if (existing) existing.stop();
  const formData = globalThis.__tabazingFormData, formFields = globalThis.__tabazingFormFields;
  if (!formData || !formFields) return;

  const MESSAGE_TYPE = 'tabazing:form-filler'; // keep in sync with MESSAGE.FORM_FILLER in utils/constants.js
  const TOAST_MILLISECONDS = 2600;
  const UNDO_MILLISECONDS = 6000;
  const FLASH_MILLISECONDS = 1100;
  const FLASH_MAX = 300; // fields flashed at most
  const SET_FIELDS_MAX = 200, SET_VALUE_MAX = 5000; // (LIMITS.FORM_SET_FIELDS_MAX and FORM_SET_VALUE_MAX)
  const ICONS = {
    logo: '<rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M4.6 6.2h4.2M4.6 9.4h2.6"/><path d="M11.2 7.6l.55 1.25 1.25.55-1.25.55-.55 1.25-.55-1.25-1.25-.55 1.25-.55z" fill="currentColor" stroke-width=".8"/>',
    fill: '<path d="M2.5 13.5l7.2-7.2M9.7 6.3l1.2-1.2"/><path d="M11.6 1.6v2.2M10.5 2.7h2.2M13.6 5.6v1.8M12.7 6.5h1.8M6.3 1.8v1.4M5.6 2.5H7"/>',
    clear: '<path d="M6.5 13.5h7M3 9.7l5.8-5.8a1.4 1.4 0 0 1 2 0l2.3 2.3a1.4 1.4 0 0 1 0 2l-5.3 5.3H5.6L3 10.9a.85.85 0 0 1 0-1.2z"/><path d="M6.2 6.5l4.3 4.3"/>',
    close: '<path d="M4 4l8 8M12 4l-8 8"/>',
    dock: '<rect x="2" y="3" width="12" height="10" rx="1.6"/><path d="M10 3v10"/>',
    edit: '<path d="M10.6 2.7l2.7 2.7-7.6 7.6H3v-2.7z"/><path d="M9.1 4.2l2.7 2.7"/>',
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8a1.3 1.3 0 0 0-1.3 1.3v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/>',
    remove: '<path d="M2.8 4.5h10.4M6.3 4.5V3h3.4v1.5M4.2 4.5l.6 8.4a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8.4M6.7 7v4.3M9.3 7v4.3"/>',
    save: '<path d="M4.2 2.5h7.6a.7.7 0 0 1 .7.7v10.3L8 11 3.5 13.5V3.2a.7.7 0 0 1 .7-.7z"/><path d="M8 5v3.6M6.2 6.8h3.6"/>',
    back: '<path d="M9.8 3.5 5.3 8l4.5 4.5"/>',
    chevron: '<path d="M6 3.5 10.5 8 6 12.5"/>',
    warning: '<path d="M8 2.3l6 10.7H2z"/><path d="M8 6.6v3"/><circle cx="8" cy="11.3" r=".6" fill="currentColor" stroke="none"/>',
    invalid: '<circle cx="8" cy="8" r="6"/><path d="M8 4.9v3.6"/><circle cx="8" cy="11" r=".65" fill="currentColor" stroke="none"/>',
    empty: '<rect x="2.5" y="2" width="11" height="12" rx="2"/><path d="M5 5.5h6M5 8h6M5 10.5h3.5"/>',
  };

  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .root { --surface: rgba(255, 255, 255, .98); --raised: #f3f6f8; --text: #14202b; --muted: #5b6875; --line: rgba(20, 35, 50, .12); --accent: #0d9488; --accent-strong: #0f766e;
      --accent-soft: rgba(13, 148, 136, .12); --danger: #dc2626; --danger-soft: rgba(220, 38, 38, .1); --warning: #b45309; --warning-soft: rgba(245, 158, 11, .14);
      --shadow: 0 18px 48px rgba(15, 23, 42, .22), 0 2px 8px rgba(15, 23, 42, .12);
      font: 13px/1.45 system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; color: var(--text); -webkit-font-smoothing: antialiased; }
    @media (prefers-color-scheme: dark) { .root { --surface: rgba(20, 26, 33, .98); --raised: #1d2630; --text: #eaf0f4; --muted: #95a3b0; --line: rgba(255, 255, 255, .11); --accent: #2dd4bf;
      --accent-strong: #5eead4; --accent-soft: rgba(45, 212, 191, .14); --danger: #f87171; --danger-soft: rgba(248, 113, 113, .14); --warning: #fbbf24; --warning-soft: rgba(251, 191, 36, .13);
      --shadow: 0 18px 48px rgba(0, 0, 0, .55), 0 2px 8px rgba(0, 0, 0, .35); } }
    .panel { position: fixed; inset-block-start: 16px; inset-inline-end: 16px; width: min(360px, calc(100vw - 32px)); max-height: calc(100vh - 32px); display: flex; flex-direction: column;
      background: var(--surface); border: 1px solid var(--line); border-radius: 16px; box-shadow: var(--shadow); -webkit-backdrop-filter: blur(16px) saturate(1.3); backdrop-filter: blur(16px) saturate(1.3);
      pointer-events: auto; overflow: hidden; z-index: 3; animation: enter .22s cubic-bezier(.2, .9, .3, 1.1); }
    .panel.start { inset-inline-end: auto; inset-inline-start: 16px; }
    .panel:focus { outline: none; }
    @keyframes enter { from { opacity: 0; transform: translateY(-6px) scale(.99); } }
    svg.icon { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; flex: none; }
    [dir="rtl"] .back svg.icon, [dir="rtl"] .chevron { transform: scaleX(-1); }
    button, input, select { font: inherit; color: inherit; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .head { display: flex; align-items: center; gap: 8px; padding-block: 12px 10px; padding-inline: 14px 10px; }
    .logo { width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; color: #fff; background: linear-gradient(135deg, #2dd4bf, #0d9488 55%, #0e7490); box-shadow: 0 4px 12px rgba(13, 148, 136, .35); flex: none; }
    .logo svg.icon { width: 18px; height: 18px; stroke-width: 1.4; }
    .title { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -.01em; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .icon-button { all: unset; width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; color: var(--muted); cursor: pointer; flex: none; }
    .icon-button:hover { background: var(--line); color: var(--text); }
    .icon-button.danger:hover { background: var(--danger-soft); color: var(--danger); }
    .icon-button:focus-visible, .button:focus-visible, .row-main:focus-visible, .disclosure:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .body { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
    .section { padding: 0 14px 12px; display: flex; flex-direction: column; gap: 10px; }
    .actions { display: grid; grid-template-columns: 1fr auto; gap: 8px; }
    .button { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 34px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--line);
      font-weight: 600; font-size: 13px; cursor: pointer; white-space: nowrap; color: var(--text); }
    .button:hover { background: var(--raised); }
    .button.primary { background: var(--accent); border-color: transparent; color: #fff; box-shadow: 0 2px 10px rgba(13, 148, 136, .28); }
    .button.primary:hover { background: var(--accent-strong); }
    @media (prefers-color-scheme: dark) { .button.primary { color: #062a26; } }
    .button.primary.invalid { background: var(--danger); box-shadow: 0 2px 10px rgba(220, 38, 38, .28); }
    @media (prefers-color-scheme: dark) { .button.primary.invalid { color: #2a0606; } }
    .button.big { height: 38px; font-size: 14px; }
    .button.small { height: 28px; padding: 0 10px; font-size: 12px; border-radius: 8px; }
    .button.danger { color: var(--danger); }
    .button.danger:hover { background: var(--danger-soft); }
    .button:disabled { opacity: .45; cursor: default; }
    .switch { display: flex; align-items: flex-start; gap: 10px; padding: 9px 10px; border-radius: 11px; background: var(--raised); cursor: pointer; }
    .switch.on { background: var(--danger-soft); }
    .switch-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
    .switch-label { font-weight: 600; display: flex; align-items: center; gap: 6px; }
    .switch.on .switch-label { color: var(--danger); }
    .hint { color: var(--muted); font-size: 11.5px; line-height: 1.4; }
    input[type="checkbox"].toggle { appearance: none; -webkit-appearance: none; margin: 1px 0 0; width: 32px; height: 18px; border-radius: 999px; background: var(--line); position: relative; flex: none; cursor: pointer; transition: background .15s; }
    input[type="checkbox"].toggle::after { content: ""; position: absolute; top: 2px; inset-inline-start: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, .3); transition: inset-inline-start .15s; }
    input[type="checkbox"].toggle:checked { background: var(--accent); }
    .switch.on input[type="checkbox"].toggle:checked { background: var(--danger); }
    input[type="checkbox"].toggle:checked::after { inset-inline-start: 16px; }
    .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .field-label { color: var(--muted); font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
    select, input[type="text"] { width: 100%; height: 32px; padding: 0 9px; border-radius: 9px; border: 1px solid var(--line); background: var(--raised); color: var(--text); min-width: 0; }
    select { cursor: pointer; }
    select:focus-visible, input[type="text"]:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; border-color: transparent; }
    .disclosure { all: unset; display: inline-flex; align-items: center; gap: 5px; color: var(--muted); font-size: 12px; font-weight: 600; cursor: pointer; border-radius: 6px; padding: 2px 4px; margin-inline-start: -4px; align-self: flex-start; }
    .disclosure:hover { color: var(--text); }
    .disclosure .chevron { width: 12px; height: 12px; transition: transform .15s; }
    .disclosure[aria-expanded="true"] .chevron { transform: rotate(90deg); }
    .options { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 8px 10px; padding: 10px; border-radius: 11px; border: 1px solid var(--line); }
    .options .wide { grid-column: 1 / -1; }
    .check { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 12.5px; }
    .check input[type="checkbox"]:not(.toggle) { width: 15px; height: 15px; margin: 0; accent-color: var(--accent); flex: none; cursor: pointer; }
    .sets-head { display: flex; align-items: center; gap: 8px; padding: 12px 14px 6px; border-block-start: 1px solid var(--line); }
    .sets-title { margin: 0; flex: 1; font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
    .note { margin: 0 14px 8px; padding: 7px 10px; border-radius: 9px; background: var(--warning-soft); color: var(--warning); font-size: 12px; display: flex; gap: 7px; align-items: flex-start; }
    .note svg.icon { width: 14px; height: 14px; margin-top: 1px; }
    .sets { list-style: none; margin: 0; padding: 0 8px 10px; display: flex; flex-direction: column; gap: 2px; }
    .set { display: flex; align-items: center; gap: 2px; border-radius: 10px; padding-inline-end: 4px; }
    .set:hover, .set.current { background: var(--raised); }
    .row-main { all: unset; flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 7px 8px; border-radius: 10px; cursor: pointer; }
    .digit { width: 22px; height: 22px; border-radius: 6px; display: grid; place-items: center; flex: none; font: 700 12px/1 ui-monospace, "Cascadia Code", "SF Mono", Consolas, monospace;
      background: var(--accent-soft); color: var(--accent-strong); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); }
    .digit.none { background: transparent; border-style: dashed; border-color: var(--line); color: var(--muted); }
    .set-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .set-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .set-path { color: var(--muted); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .set .icon-button { width: 28px; height: 28px; opacity: 0; }
    .set:hover .icon-button, .set.current .icon-button, .set .icon-button:focus-visible { opacity: 1; }
    .empty { margin: 2px 14px 14px; padding: 18px 14px; border-radius: 12px; border: 1px dashed var(--line); text-align: center; color: var(--muted); display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 12px; }
    .empty svg.icon { width: 26px; height: 26px; color: var(--accent); stroke-width: 1.3; margin-bottom: 2px; }
    .empty strong { color: var(--text); font-size: 13px; }
    .view-head { display: flex; align-items: center; gap: 6px; padding: 0 14px 10px; }
    .view-title { margin: 0; font-size: 14px; font-weight: 650; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .warning { display: flex; gap: 8px; align-items: flex-start; padding: 8px 10px; border-radius: 9px; background: var(--warning-soft); color: var(--warning); font-size: 12px; }
    .warning svg.icon { width: 15px; height: 15px; margin-top: 1px; }
    .row2 { display: grid; grid-template-columns: 1fr 110px; gap: 10px; }
    .table { width: 100%; border-collapse: separate; border-spacing: 0 4px; table-layout: fixed; }
    .table th { text-align: start; color: var(--muted); font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; padding: 0 4px; }
    .table th.tight, .table td.tight { width: 32px; }
    .table td { padding: 0 2px; vertical-align: middle; }
    .key { font: 11.5px/1.3 ui-monospace, "Cascadia Code", "SF Mono", Consolas, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; padding: 0 2px; }
    .key-type { color: var(--muted); font: 10.5px/1.3 system-ui, sans-serif; display: block; padding: 0 2px; }
    .table input[type="text"], .table select { height: 28px; font-size: 12px; }
    .buttons { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .buttons .spacer { flex: 1; }
    .foot { padding: 10px 14px 14px; border-block-start: 1px solid var(--line); }
    .layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; z-index: 1; }
    .flash { position: fixed; top: 0; left: 0; border-radius: 5px; outline: 2px solid var(--accent); outline-offset: 1px; background: var(--accent-soft); animation: flash ${FLASH_MILLISECONDS}ms ease-out forwards; }
    .flash.invalid { outline-color: var(--danger); background: var(--danger-soft); }
    .flash.form { outline-style: dashed; background: transparent; outline-offset: 4px; }
    @keyframes flash { 0% { opacity: 0; } 15% { opacity: 1; } 65% { opacity: 1; } 100% { opacity: 0; } }
    .toast { position: fixed; inset-block-end: 28px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 12px; padding: 9px 10px 9px 14px; padding-inline: 14px 10px; border-radius: 11px;
      background: #151b25; color: #f2f4f8; font-weight: 550; font-size: 13px; box-shadow: 0 10px 30px rgba(0, 0, 0, .3); border: 1px solid #2c3646; opacity: 0; transition: opacity .15s;
      pointer-events: none; max-width: min(560px, calc(100vw - 32px)); z-index: 4; }
    .toast.shown { opacity: 1; pointer-events: auto; }
    .toast-undo { all: unset; color: #5eead4; font-weight: 700; cursor: pointer; padding: 3px 8px; border-radius: 7px; }
    .toast-undo:hover { background: rgba(255, 255, 255, .08); }
    .toast-undo:focus-visible { outline: 2px solid #5eead4; outline-offset: 1px; }
    @media (prefers-reduced-motion: reduce) { .panel, .flash, .toast, .chevron, input[type="checkbox"].toggle, input[type="checkbox"].toggle::after { animation: none !important; transition: none !important; } }
    @media print { .root { display: none !important; } }
  `;

  // ---------------------------------------------------------------- the shadow root
  const host = document.createElement('windowful-form-filler');
  host.dataset.testid = 'form-filler-host';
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
  const iconButton = (testid, name, action, className = 'icon-button') => {
    const button = make('button', className, testid);
    button.type = 'button';
    button.append(icon(name));
    button.addEventListener('click', action);
    return button;
  };
  const textButton = (testid, name, action, className = 'button') => {
    const button = make('button', className, testid);
    button.type = 'button';
    if (name) button.append(icon(name));
    button.append(make('span', null, testid + '-label'));
    button.addEventListener('click', action);
    return button;
  };
  const setLabel = (button, label) => { button.lastChild.textContent = label; };
  const setIconLabel = (button, label) => { button.setAttribute('aria-label', label); button.title = label; };
  const checkbox = (testid, className) => {
    const input = make('input', className, testid);
    input.type = 'checkbox';
    return input;
  };

  // ---------------------------------------------------------------- the state
  let setup = { texts: {}, plurals: {} }; // what the background gave: { texts, plurals, sets, options, private, dir, lang }
  let texts = {};
  let sets = []; // this page's saved sets (utils/form-sets.js)
  let options = { fillOnOpen: true, locale: 'auto', seed: '' };
  let opened = false;
  let view = 'main'; // 'main', 'save' or 'edit'
  let invalidMode = false;
  let forms = []; // the forms the scope can be (formsOf), as listed
  let pageFocus = null; // the field that had the focus when the tool was asked for
  let editing = null; // the set being edited: { id, fields: [...] }
  let currentSet = 0; // the row the list's arrow keys are on…
  let currentColumn = 0; // …and which of its buttons
  let toastTimer = 0, flashTimer = 0;
  let undoAction = null;

  const lang = () => (setup && typeof setup.lang === 'string' && setup.lang) || 'en';
  const safely = (build, fallback) => { try { return build(); } catch { return fallback(); } };
  const fill = (template, values) => String(template || '').replace(/\{(\w+)\}/g, (whole, name) => (name in values ? values[name] : whole));
  const plural = (name, count, values = {}) => {
    const forms = (setup && setup.plurals && setup.plurals[name]) || {};
    const category = safely(() => new Intl.PluralRules(lang()).select(count), () => 'other');
    return fill(forms[category] || forms.other || '{count}', { ...values, count: safely(() => new Intl.NumberFormat(lang()).format(count), () => String(count)) });
  };
  const ask = (action, payload = {}) => {
    if (!alive()) return Promise.resolve(null);
    return chrome.runtime.sendMessage({ type: MESSAGE_TYPE, action, ...payload }).then((answer) => {
      if (answer && Array.isArray(answer.sets)) sets = answer.sets;
      return answer;
    }, () => null);
  };
  // The element with the focus, in shadow roots and same-origin frames too (the page's, not the panel's).
  function deepFocus() {
    let element = document.activeElement;
    for (let depth = 0; element && depth < 20; depth++) {
      if (element === host) return null;
      let inner = null;
      if (element.shadowRoot && element.shadowRoot.activeElement) inner = element.shadowRoot.activeElement;
      else if (element.localName === 'iframe' || element.localName === 'frame') { try { inner = element.contentDocument && element.contentDocument.activeElement; } catch {} }
      if (!inner || inner === element) break;
      element = inner;
    }
    return element && element !== document.body && element !== document.documentElement ? element : null;
  }
  const formOfElement = (element) => (element ? element.form || (element.closest && element.closest('form')) || null : null);
  // The page's language's data (en-US, de-DE…), or the one chosen.
  const dataLocale = () => (options.locale !== 'auto' && formData.LOCALE_IDS.includes(options.locale) ? options.locale
    : formData.localeFor(document.documentElement.lang || (document.body && document.body.lang) || navigator.language));

  // ---------------------------------------------------------------- the panel
  const root = make('div', 'root', 'form-filler-root');
  const flashLayer = make('div', 'layer', 'form-filler-flashes');
  const panel = make('section', 'panel', 'form-filler-panel');
  panel.tabIndex = -1;
  panel.setAttribute('role', 'dialog');
  const head = make('div', 'head', 'form-filler-head');
  const logo = make('div', 'logo', 'form-filler-logo');
  logo.append(icon('logo'));
  const title = make('h2', 'title', 'form-filler-title');
  title.id = 'form-filler-title';
  panel.setAttribute('aria-labelledby', title.id);
  const dockButton = iconButton('form-filler-dock', 'dock', () => panel.classList.toggle('start'));
  const closeButton = iconButton('form-filler-close', 'close', () => close());
  head.append(logo, title, dockButton, closeButton);

  // -- the main view: fill, clear, the options and the saved sets
  const mainView = make('div', 'body', 'form-filler-main');
  const mainSection = make('div', 'section', 'form-filler-main-section');
  const actions = make('div', 'actions', 'form-filler-actions');
  const fillButton = textButton('form-filler-fill', 'fill', () => fillFields({ invalid: invalidMode }), 'button primary big');
  const clearButton = textButton('form-filler-clear', 'clear', () => clearFields(), 'button big');
  actions.append(fillButton, clearButton);
  const invalidSwitch = make('label', 'switch', 'form-filler-invalid-row');
  const invalidInput = checkbox('form-filler-invalid', 'toggle');
  invalidInput.setAttribute('role', 'switch');
  const invalidText = make('span', 'switch-text', 'form-filler-invalid-text');
  const invalidLabel = make('span', 'switch-label', 'form-filler-invalid-label');
  const invalidHint = make('span', 'hint', 'form-filler-invalid-hint');
  invalidText.append(invalidLabel, invalidHint);
  invalidSwitch.append(invalidInput, invalidText);
  invalidInput.addEventListener('change', () => setInvalid(invalidInput.checked));
  const scopeField = make('label', 'field', 'form-filler-scope-field');
  const scopeLabel = make('span', 'field-label', 'form-filler-scope-label');
  const scopeSelect = make('select', null, 'form-filler-scope');
  scopeField.append(scopeLabel, scopeSelect);
  scopeSelect.addEventListener('change', () => { const form = chosenForm(); if (form) flash([form], 'form'); });
  scopeSelect.addEventListener('focus', () => refreshForms());
  const optionsToggle = make('button', 'disclosure', 'form-filler-options-toggle');
  optionsToggle.type = 'button';
  optionsToggle.setAttribute('aria-expanded', 'false');
  const optionsLabel = make('span', null, 'form-filler-options-label');
  const optionsChevron = icon('chevron');
  optionsChevron.classList.add('chevron');
  optionsToggle.append(optionsChevron, optionsLabel);
  const optionsBox = make('div', 'options', 'form-filler-options');
  optionsBox.id = 'form-filler-options';
  optionsBox.hidden = true;
  optionsToggle.setAttribute('aria-controls', optionsBox.id);
  optionsToggle.addEventListener('click', () => {
    optionsBox.hidden = !optionsBox.hidden;
    optionsToggle.setAttribute('aria-expanded', String(!optionsBox.hidden));
  });
  const localeField = make('label', 'field', 'form-filler-locale-field');
  const localeLabel = make('span', 'field-label', 'form-filler-locale-label');
  const localeSelect = make('select', null, 'form-filler-locale');
  localeField.append(localeLabel, localeSelect);
  localeSelect.addEventListener('change', () => saveOptions({ locale: localeSelect.value }));
  const seedField = make('label', 'field', 'form-filler-seed-field');
  const seedLabel = make('span', 'field-label', 'form-filler-seed-label');
  const seedInput = make('input', null, 'form-filler-seed');
  seedInput.type = 'text';
  seedInput.maxLength = 40;
  seedInput.spellcheck = false;
  seedInput.autocomplete = 'off';
  seedField.append(seedLabel, seedInput);
  seedInput.addEventListener('change', () => saveOptions({ seed: seedInput.value.trim() }));
  const fillOnOpenRow = make('label', 'check wide', 'form-filler-fill-on-open-row');
  const fillOnOpenInput = checkbox('form-filler-fill-on-open');
  const fillOnOpenLabel = make('span', null, 'form-filler-fill-on-open-label');
  fillOnOpenRow.append(fillOnOpenInput, fillOnOpenLabel);
  fillOnOpenInput.addEventListener('change', () => saveOptions({ fillOnOpen: fillOnOpenInput.checked }));
  optionsBox.append(localeField, seedField, fillOnOpenRow);
  mainSection.append(actions, invalidSwitch, scopeField, optionsToggle, optionsBox);

  const setsHead = make('div', 'sets-head', 'form-filler-sets-head');
  const setsTitle = make('h3', 'sets-title', 'form-filler-sets-title');
  setsTitle.id = 'form-filler-sets-title';
  const saveAsButton = textButton('form-filler-save-as', 'save', () => openSave(), 'button small');
  setsHead.append(setsTitle, saveAsButton);
  const privateNote = make('p', 'note', 'form-filler-private');
  const privateText = make('span', null, 'form-filler-private-text');
  privateNote.append(icon('warning'), privateText);
  const setList = make('ul', 'sets', 'form-filler-sets');
  setList.setAttribute('aria-labelledby', setsTitle.id);
  setList.addEventListener('keydown', onListKey);
  const empty = make('div', 'empty', 'form-filler-empty');
  const emptyTitle = make('strong', null, 'form-filler-empty-title');
  const emptyHint = make('span', null, 'form-filler-empty-hint');
  empty.append(icon('empty'), emptyTitle, emptyHint);
  mainView.append(mainSection, setsHead, privateNote, setList, empty);

  // -- saving the values as a set
  const saveView = make('form', 'body', 'form-filler-save-view');
  saveView.noValidate = true;
  const saveHead = make('div', 'view-head', 'form-filler-save-head');
  const saveBack = iconButton('form-filler-save-back', 'back', () => showView('main'), 'icon-button back');
  const saveTitle = make('h3', 'view-title', 'form-filler-save-title');
  saveHead.append(saveBack, saveTitle);
  const saveSection = make('div', 'section', 'form-filler-save-section');
  const saveNameField = make('label', 'field', 'form-filler-save-name-field');
  const saveNameLabel = make('span', 'field-label', 'form-filler-save-name-label');
  const saveName = make('input', null, 'form-filler-save-name');
  saveName.type = 'text';
  saveName.maxLength = 80;
  saveName.autocomplete = 'off';
  saveNameField.append(saveNameLabel, saveName);
  const saveDigitField = make('label', 'field', 'form-filler-save-digit-field');
  const saveDigitLabel = make('span', 'field-label', 'form-filler-save-digit-label');
  const saveDigit = make('select', null, 'form-filler-save-digit');
  saveDigitField.append(saveDigitLabel, saveDigit);
  const saveRow = make('div', 'row2', 'form-filler-save-row');
  saveRow.append(saveNameField, saveDigitField);
  const everyPageRow = make('label', 'check', 'form-filler-save-every-page-row');
  const everyPageInput = checkbox('form-filler-save-every-page');
  const everyPageLabel = make('span', null, 'form-filler-save-every-page-label');
  everyPageRow.append(everyPageInput, everyPageLabel);
  const passwordsRow = make('label', 'check', 'form-filler-save-passwords-row');
  const passwordsInput = checkbox('form-filler-save-passwords');
  const passwordsLabel = make('span', null, 'form-filler-save-passwords-label');
  passwordsRow.append(passwordsInput, passwordsLabel);
  const passwordsWarning = make('p', 'warning', 'form-filler-save-warning');
  const passwordsWarningText = make('span', null, 'form-filler-save-warning-text');
  passwordsWarning.append(icon('warning'), passwordsWarningText);
  passwordsWarning.hidden = true;
  passwordsInput.addEventListener('change', () => { passwordsWarning.hidden = !passwordsInput.checked; });
  const saveButtons = make('div', 'buttons', 'form-filler-save-buttons');
  const saveConfirm = textButton('form-filler-save-confirm', 'save', null, 'button primary');
  saveConfirm.type = 'submit';
  const saveCancel = textButton('form-filler-save-cancel', null, () => showView('main'));
  saveButtons.append(saveConfirm, saveCancel);
  saveSection.append(saveRow, everyPageRow, passwordsRow, passwordsWarning, saveButtons);
  saveView.append(saveHead, saveSection);
  saveView.addEventListener('submit', (event) => { event.preventDefault(); saveSet(); });

  // -- editing a set
  const editView = make('form', 'body', 'form-filler-edit-view');
  editView.noValidate = true;
  const editHead = make('div', 'view-head', 'form-filler-edit-head');
  const editBack = iconButton('form-filler-edit-back', 'back', () => showView('main'), 'icon-button back');
  const editTitle = make('h3', 'view-title', 'form-filler-edit-title');
  editHead.append(editBack, editTitle);
  const editSection = make('div', 'section', 'form-filler-edit-section');
  const editNameField = make('label', 'field', 'form-filler-edit-name-field');
  const editNameLabel = make('span', 'field-label', 'form-filler-edit-name-label');
  const editName = make('input', null, 'form-filler-edit-name');
  editName.type = 'text';
  editName.maxLength = 80;
  editName.autocomplete = 'off';
  editNameField.append(editNameLabel, editName);
  const editDigitField = make('label', 'field', 'form-filler-edit-digit-field');
  const editDigitLabel = make('span', 'field-label', 'form-filler-edit-digit-label');
  const editDigit = make('select', null, 'form-filler-edit-digit');
  editDigitField.append(editDigitLabel, editDigit);
  const editRow = make('div', 'row2', 'form-filler-edit-row');
  editRow.append(editNameField, editDigitField);
  const editPathField = make('label', 'field', 'form-filler-edit-path-field');
  const editPathLabel = make('span', 'field-label', 'form-filler-edit-path-label');
  const editPath = make('input', null, 'form-filler-edit-path');
  editPath.type = 'text';
  editPath.spellcheck = false;
  editPath.autocomplete = 'off';
  const editPathHint = make('span', 'hint', 'form-filler-edit-path-hint');
  editPathField.append(editPathLabel, editPath, editPathHint);
  const editFieldsLabel = make('span', 'field-label', 'form-filler-edit-fields-label');
  const table = make('table', 'table', 'form-filler-edit-table');
  const tableHead = make('thead', null, 'form-filler-edit-table-head');
  const headRow = make('tr', null, 'form-filler-edit-table-head-row');
  const keyHeader = make('th', null, 'form-filler-edit-key-header');
  const valueHeader = make('th', null, 'form-filler-edit-value-header');
  const removeHeader = make('th', 'tight', 'form-filler-edit-remove-header');
  headRow.append(keyHeader, valueHeader, removeHeader);
  tableHead.append(headRow);
  const tableBody = make('tbody', null, 'form-filler-edit-table-body');
  table.append(tableHead, tableBody);
  const editButtons = make('div', 'buttons', 'form-filler-edit-buttons');
  const editSave = textButton('form-filler-edit-save', 'save', null, 'button primary');
  editSave.type = 'submit';
  const editCancel = textButton('form-filler-edit-cancel', null, () => showView('main'));
  const spacer = make('span', 'spacer', 'form-filler-edit-spacer');
  const editDuplicate = iconButton('form-filler-edit-duplicate', 'copy', () => editing && duplicateSet(editing.id));
  const editDelete = iconButton('form-filler-edit-delete', 'remove', () => editing && removeSet(editing.id), 'icon-button danger');
  editButtons.append(editSave, editCancel, spacer, editDuplicate, editDelete);
  editSection.append(editRow, editPathField, editFieldsLabel, table, editButtons);
  editView.append(editHead, editSection);
  editView.addEventListener('submit', (event) => { event.preventDefault(); saveEdit(); });

  panel.append(head, mainView, saveView, editView);
  const toast = make('div', 'toast', 'form-filler-toast');
  toast.setAttribute('role', 'status');
  const toastText = make('span', null, 'form-filler-toast-text');
  const toastUndo = make('button', 'toast-undo', 'form-filler-toast-undo');
  toastUndo.type = 'button';
  toastUndo.hidden = true;
  toastUndo.addEventListener('click', () => { const action = undoAction; hideToast(); if (action) action(); });
  toast.append(toastText, toastUndo);
  root.append(flashLayer, panel, toast);
  shadow.append(root);
  panel.hidden = true;

  // Keys in the panel are its own: none reaches the page. Esc goes back, then closes; a digit puts back that set.
  root.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      if (view !== 'main') showView('main');
      else close();
      return;
    }
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test((event.composedPath()[0] || {}).nodeName || '') && !['checkbox'].includes(event.composedPath()[0].type);
    if (view === 'main' && !typing && !event.ctrlKey && !event.altKey && !event.metaKey && /^Digit[1-9]$/.test(event.code)) {
      const set = sets.find((item) => item.digit === Number(event.code.slice(5)));
      if (set) { event.preventDefault(); applySet(set); }
    }
  });
  for (const type of ['keyup', 'keypress', 'input', 'beforeinput', 'focusin', 'focusout']) root.addEventListener(type, (event) => event.stopPropagation());

  // ---------------------------------------------------------------- texts
  function applyTexts() {
    root.dir = setup.dir === 'rtl' ? 'rtl' : 'ltr';
    root.lang = lang();
    title.textContent = texts.title || '';
    setIconLabel(dockButton, texts.dock || '');
    setIconLabel(closeButton, texts.close || '');
    setLabel(fillButton, texts.fill || '');
    setLabel(clearButton, texts.clear || '');
    invalidLabel.textContent = texts.invalid || '';
    invalidHint.textContent = texts.invalidHint || '';
    scopeLabel.textContent = texts.scope || '';
    optionsLabel.textContent = texts.options || '';
    localeLabel.textContent = texts.locale || '';
    seedLabel.textContent = texts.seed || '';
    seedInput.placeholder = texts.seedPlaceholder || '';
    seedField.title = texts.seedHint || '';
    fillOnOpenLabel.textContent = texts.fillOnOpen || '';
    setsTitle.textContent = texts.sets || '';
    setLabel(saveAsButton, texts.saveAs || '');
    privateText.textContent = texts.private || '';
    emptyTitle.textContent = texts.noSets || '';
    emptyHint.textContent = texts.noSetsHint || '';
    setIconLabel(saveBack, texts.cancel || '');
    saveTitle.textContent = texts.saveAs || '';
    saveNameLabel.textContent = texts.name || '';
    saveName.placeholder = texts.namePlaceholder || '';
    saveDigitLabel.textContent = texts.digit || '';
    saveDigitField.title = texts.digitHint || '';
    everyPageLabel.textContent = texts.everyPage || '';
    passwordsLabel.textContent = texts.includePasswords || '';
    passwordsWarningText.textContent = texts.passwordsWarning || '';
    setLabel(saveConfirm, texts.save || '');
    setLabel(saveCancel, texts.cancel || '');
    setIconLabel(editBack, texts.cancel || '');
    editNameLabel.textContent = texts.name || '';
    editDigitLabel.textContent = texts.digit || '';
    editDigitField.title = texts.digitHint || '';
    editPathLabel.textContent = texts.pages || '';
    editPathHint.textContent = texts.pagesHint || '';
    editFieldsLabel.textContent = texts.fields || '';
    keyHeader.textContent = texts.fields || '';
    valueHeader.textContent = texts.value || '';
    setLabel(editSave, texts.save || '');
    setLabel(editCancel, texts.cancel || '');
    setIconLabel(editDuplicate, texts.duplicate || '');
    setIconLabel(editDelete, texts.remove || '');
    toastUndo.textContent = texts.undo || '';
    const names = safely(() => new Intl.DisplayNames([lang()], { type: 'language' }), () => null);
    localeSelect.replaceChildren(new Option(texts.localeAuto || '', 'auto'), ...formData.LOCALE_IDS.map((id) => new Option(safely(() => (names && names.of(id)) || id, () => id), id)));
    for (const option of localeSelect.options) option.dataset.testid = 'form-filler-locale-option';
  }
  function applyOptions() {
    localeSelect.value = options.locale !== 'auto' && formData.LOCALE_IDS.includes(options.locale) ? options.locale : 'auto';
    seedInput.value = options.seed || '';
    fillOnOpenInput.checked = options.fillOnOpen !== false;
  }
  function saveOptions(patch) {
    options = { ...options, ...patch };
    if (!setup.private) ask('options', { options });
  }
  function setInvalid(on) {
    invalidMode = !!on;
    invalidInput.checked = invalidMode;
    invalidSwitch.classList.toggle('on', invalidMode);
    fillButton.classList.toggle('invalid', invalidMode);
  }

  // ---------------------------------------------------------------- the forms to fill
  const plainText = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  // A form's name: its aria-label (or what labels it), its heading, its legend, its name or id; else "Form 2".
  function formName(form, index) {
    const labelledBy = (form.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map((id) => { const element = form.getRootNode().getElementById?.(id); return element ? element.textContent : ''; }).join(' ');
    const heading = form.querySelector('h1, h2, h3, h4, h5, h6, legend');
    const name = plainText(form.getAttribute('aria-label')) || plainText(labelledBy) || plainText(heading && heading.textContent) || plainText(form.getAttribute('name')) || plainText(form.id);
    return name ? (name.length > 48 ? name.slice(0, 47) + '…' : name) : fill(texts.formNumber, { number: index + 1 });
  }
  // The fields a fill would fill there, a group of radio buttons counted once (as a fill counts it).
  function fillableCount(within) {
    const radioGroups = new Map();
    let count = 0;
    for (const field of formFields.collect(document, { within }).fields) {
      if (formFields.skipReason(field)) continue;
      if (field.type === 'radio' && field.name) {
        const owner = field.form || field.getRootNode();
        if (!radioGroups.has(owner)) radioGroups.set(owner, new Set());
        if (radioGroups.get(owner).has(field.name)) continue;
        radioGroups.get(owner).add(field.name);
      }
      count++;
    }
    return count;
  }
  // The scope list: the whole page, then each form with fields to fill (the one with the focus chosen, else the one chosen before).
  function refreshForms(preferred) {
    const before = chosenForm();
    forms = formFields.formsOf(document);
    const want = preferred !== undefined ? preferred : before;
    scopeSelect.replaceChildren(new Option(`${texts.wholePage || ''} · ${plural('fields', fillableCount(null))}`, ''));
    forms.forEach((form, index) => scopeSelect.append(new Option(`${formName(form, index)} · ${plural('fields', fillableCount(form))}`, String(index))));
    for (const option of scopeSelect.options) option.dataset.testid = 'form-filler-scope-option';
    const index = want ? forms.indexOf(want) : -1;
    scopeSelect.value = index >= 0 ? String(index) : '';
    scopeField.hidden = !forms.length;
  }
  const chosenForm = () => { const form = opened && scopeSelect.value !== '' ? forms[Number(scopeSelect.value)] : null; return form && form.isConnected ? form : null; };
  // What a command fills: the form chosen in the panel; else (the panel closed) the form with the focus; else the page.
  const scope = () => (opened ? chosenForm() : formOfElement(pageFocus));

  // ---------------------------------------------------------------- filling, clearing, sets
  function generator() {
    return formData.createGenerator({ seed: options.seed || `${Date.now()}:${Math.random()}`, locale: dataLocale(), now: Date.now() });
  }
  // Keeps the focus where it was (filling moves it through each field, as typing would).
  function keepingFocus(work) {
    const inPanel = opened ? shadow.activeElement : null;
    const result = work();
    if (inPanel && inPanel.isConnected) inPanel.focus({ preventScroll: true });
    else if (opened) panel.focus({ preventScroll: true });
    else if (pageFocus && pageFocus.isConnected) { try { pageFocus.focus({ preventScroll: true }); } catch {} }
    return result;
  }
  const skippedNote = (count) => (count ? ' · ' + plural('skippedFrames', count) : '');
  function fillFields({ invalid = false } = {}) {
    const { fields, skippedFrames } = formFields.collect(document, { within: scope() });
    const filled = keepingFocus(() => formFields.fill(fields, generator(), { invalid }));
    flash(filled, invalid ? 'invalid' : '');
    say((filled.length ? plural(invalid ? 'filledInvalid' : 'filled', filled.length) : texts.nothingToFill) + skippedNote(skippedFrames));
    return filled.length;
  }
  function clearFields() {
    const { fields, skippedFrames } = formFields.collect(document, { within: scope() });
    const cleared = keepingFocus(() => formFields.clear(fields));
    flash(cleared, '');
    say((cleared.length ? plural('cleared', cleared.length) : texts.nothingToFill) + skippedNote(skippedFrames));
    return cleared.length;
  }
  // A saved set, put back on the page's fields (wherever they are: a set knows them by name, id, autocomplete and label).
  function applySet(set) {
    const { fields } = formFields.collect(document);
    const { filled, missing } = keepingFocus(() => formFields.apply(fields, set.fields));
    flash(filled, '');
    say(plural('applied', filled.length, { name: set.name }) + (missing ? ' · ' + plural('missing', missing) : ''));
    return filled.length;
  }

  // ---------------------------------------------------------------- the saved sets list
  function digitOptions(select, own, setId) {
    const taken = new Map(sets.filter((set) => set.id !== setId && set.digit).map((set) => [set.digit, set.name]));
    select.replaceChildren(new Option(texts.noDigit || '', '0'));
    for (let digit = 1; digit <= 9; digit++) select.append(new Option(taken.has(digit) ? `${digit} · ${taken.get(digit)}` : String(digit), String(digit)));
    for (const option of select.options) option.dataset.testid = 'form-filler-digit-option';
    select.value = String(own || 0);
  }
  function renderSets() {
    const rows = [];
    currentSet = Math.min(currentSet, Math.max(0, sets.length - 1));
    sets.forEach((set, index) => {
      const item = make('li', 'set', 'form-filler-set');
      item.dataset.id = set.id;
      const main = make('button', 'row-main', 'form-filler-set-apply');
      main.type = 'button';
      main.setAttribute('aria-label', fill(texts.apply, { name: set.name }) + (set.digit ? ` (${set.digit})` : ''));
      const digit = make('span', set.digit ? 'digit' : 'digit none', 'form-filler-set-digit', set.digit ? String(set.digit) : '');
      digit.setAttribute('aria-hidden', 'true');
      const words = make('span', 'set-text', 'form-filler-set-text');
      words.append(make('span', 'set-name', 'form-filler-set-name', set.name),
        make('span', 'set-path', 'form-filler-set-path', `${set.path === '*' ? texts.everyPage : set.path} · ${plural('fields', set.fields.length)}`));
      main.append(digit, words);
      main.addEventListener('click', () => { currentSet = index; applySet(set); });
      const editButton = iconButton('form-filler-set-edit', 'edit', () => openEdit(set.id));
      setIconLabel(editButton, texts.edit || '');
      const duplicateButton = iconButton('form-filler-set-duplicate', 'copy', () => duplicateSet(set.id));
      setIconLabel(duplicateButton, texts.duplicate || '');
      const removeButton = iconButton('form-filler-set-delete', 'remove', () => removeSet(set.id), 'icon-button danger');
      setIconLabel(removeButton, texts.remove || '');
      for (const button of [editButton, duplicateButton, removeButton]) button.hidden = !!setup.private;
      item.append(main, editButton, duplicateButton, removeButton);
      item.addEventListener('focusin', () => { currentSet = index; const column = controlsOf(item).indexOf(shadow.activeElement); if (column >= 0) currentColumn = column; markCurrent(); });
      rows.push(item);
    });
    setList.replaceChildren(...rows);
    setList.hidden = !sets.length;
    empty.hidden = !!sets.length;
    privateNote.hidden = !setup.private;
    saveAsButton.disabled = !!setup.private;
    markCurrent();
  }
  const controlsOf = (item) => [...item.querySelectorAll('button')].filter((button) => !button.hidden);
  // One tab stop for the whole list: the current row's current button; the arrow keys move it.
  function markCurrent() {
    [...setList.children].forEach((item, index) => {
      item.classList.toggle('current', index === currentSet && setList.contains(shadow.activeElement));
      const controls = controlsOf(item);
      const column = Math.min(currentColumn, controls.length - 1);
      controls.forEach((button, at) => { button.tabIndex = index === currentSet && at === column ? 0 : -1; });
    });
  }
  function onListKey(event) {
    const items = [...setList.children];
    if (!items.length) return;
    const rtl = root.dir === 'rtl';
    let row = currentSet, column = currentColumn;
    const width = controlsOf(items[row]).length;
    switch (event.key) {
      case 'ArrowDown': row = Math.min(items.length - 1, row + 1); break;
      case 'ArrowUp': row = Math.max(0, row - 1); break;
      case 'Home': row = 0; break;
      case 'End': row = items.length - 1; break;
      case 'ArrowRight': column = rtl ? Math.max(0, column - 1) : Math.min(width - 1, column + 1); break;
      case 'ArrowLeft': column = rtl ? Math.min(width - 1, column + 1) : Math.max(0, column - 1); break;
      case 'Delete': if (!setup.private) { event.preventDefault(); removeSet(sets[row].id); } return;
      default: return;
    }
    event.preventDefault();
    currentSet = row;
    currentColumn = column;
    markCurrent();
    const controls = controlsOf(items[row]);
    const target = controls[Math.min(column, controls.length - 1)];
    if (target) target.focus();
  }
  function focusSet(id) {
    const index = sets.findIndex((set) => set.id === id);
    if (index >= 0) currentSet = index;
    currentColumn = 0;
    markCurrent();
    const item = setList.children[currentSet];
    const target = item ? controlsOf(item)[0] : null;
    if (target) target.focus({ preventScroll: false }); else fillButton.focus();
  }

  // ---------------------------------------------------------------- views
  function showView(name, focus) {
    view = name;
    mainView.hidden = name !== 'main';
    saveView.hidden = name !== 'save';
    editView.hidden = name !== 'edit';
    if (name === 'main') { renderSets(); if (focus) focusSet(focus); else fillButton.focus({ preventScroll: true }); }
  }
  function openSave() {
    if (setup.private) return;
    const captured = formFields.capture(formFields.collect(document, { within: chosenForm() }).fields, { passwords: true, maxFields: SET_FIELDS_MAX, maxValue: SET_VALUE_MAX });
    if (!captured.length) { say(texts.nothingToSave); return; }
    saveName.value = '';
    everyPageInput.checked = false;
    passwordsInput.checked = false;
    passwordsWarning.hidden = true;
    passwordsRow.hidden = !captured.some((field) => field.type === 'password');
    const used = new Set(sets.map((set) => set.digit));
    digitOptions(saveDigit, [1, 2, 3, 4, 5, 6, 7, 8, 9].find((digit) => !used.has(digit)) || 0, '');
    showView('save');
    saveName.focus();
  }
  async function saveSet() {
    const name = saveName.value.replace(/\s+/g, ' ').trim();
    if (!name) { saveName.focus(); return; }
    const fields = formFields.capture(formFields.collect(document, { within: chosenForm() }).fields, { passwords: passwordsInput.checked, maxFields: SET_FIELDS_MAX, maxValue: SET_VALUE_MAX });
    if (!fields.length) { say(texts.nothingToSave); return; }
    const answer = await ask('save', { name, everyPage: everyPageInput.checked, passwords: passwordsInput.checked, digit: Number(saveDigit.value) || 0, fields });
    if (!answer || !answer.saved) return;
    showView('main', answer.saved);
    say(fill(texts.saved, { name }));
  }
  const fieldKey = (field) => field.label || field.name || field.id || field.autocomplete;
  function openEdit(id) {
    const set = sets.find((item) => item.id === id);
    if (!set || setup.private) return;
    editing = { id, fields: set.fields.map((field) => ({ ...field })) };
    editTitle.textContent = set.name;
    editName.value = set.name;
    editPath.value = set.path;
    digitOptions(editDigit, set.digit, set.id);
    renderEditFields();
    showView('edit');
    editName.focus();
  }
  function renderEditFields() {
    tableBody.replaceChildren(...editing.fields.map((field, index) => {
      const row = make('tr', null, 'form-filler-edit-field-row');
      const keyCell = make('td', null, 'form-filler-edit-field-key-cell');
      const key = make('span', 'key', 'form-filler-edit-field-key', fieldKey(field));
      key.title = [field.name && `name=${field.name}`, field.id && `id=${field.id}`, field.autocomplete && `autocomplete=${field.autocomplete}`, field.label].filter(Boolean).join('\n');
      keyCell.append(key, make('span', 'key-type', 'form-filler-edit-field-type', field.type));
      const valueCell = make('td', null, 'form-filler-edit-field-value-cell');
      let input;
      if (field.type === 'checkbox' || field.type === 'radio') {
        input = make('select', null, 'form-filler-edit-field-value');
        input.append(new Option(texts.ticked || '', 'true'), new Option(texts.notTicked || '', 'false'));
        input.value = String(field.checked !== false);
        input.addEventListener('change', () => { field.checked = input.value === 'true'; });
      } else {
        input = make('input', null, 'form-filler-edit-field-value');
        input.type = 'text';
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.maxLength = SET_VALUE_MAX;
        input.value = Array.isArray(field.values) ? field.values.join(', ') : field.value || '';
        input.addEventListener('input', () => {
          if (Array.isArray(field.values)) field.values = input.value.split(',').map((value) => value.trim()).filter(Boolean);
          else field.value = input.value;
        });
      }
      input.setAttribute('aria-label', `${fieldKey(field)}: ${texts.value || ''}`);
      valueCell.append(input);
      const removeCell = make('td', 'tight', 'form-filler-edit-field-remove-cell');
      const remove = iconButton('form-filler-edit-field-remove', 'remove', () => {
        editing.fields.splice(index, 1);
        renderEditFields();
        const next = tableBody.querySelectorAll('[data-testid="form-filler-edit-field-remove"]')[Math.min(index, editing.fields.length - 1)];
        (next || editName).focus();
      }, 'icon-button danger');
      setIconLabel(remove, `${texts.removeField || ''}: ${fieldKey(field)}`);
      removeCell.append(remove);
      row.append(keyCell, valueCell, removeCell);
      return row;
    }));
    editSave.disabled = !editing.fields.length;
  }
  async function saveEdit() {
    if (!editing || !editing.fields.length) return;
    const name = editName.value.replace(/\s+/g, ' ').trim();
    if (!name) { editName.focus(); return; }
    const answer = await ask('update', { id: editing.id, name, path: editPath.value.trim() || '*', digit: Number(editDigit.value) || 0, fields: editing.fields });
    if (!answer || !answer.saved) return;
    const id = editing.id;
    editing = null;
    showView('main', id);
    say(fill(texts.saved, { name }));
  }
  async function duplicateSet(id) {
    const answer = await ask('duplicate', { id });
    if (!answer || !answer.saved) return;
    editing = null;
    showView('main', answer.saved);
  }
  async function removeSet(id) {
    const answer = await ask('remove', { id });
    if (!answer || !answer.removed) return;
    const removed = answer.removed;
    editing = null;
    showView('main');
    if (sets.length) focusSet(sets[Math.min(currentSet, sets.length - 1)].id);
    say(fill(texts.deleted, { name: removed.name }), async () => {
      const back = await ask('restore', { set: removed });
      if (back && back.saved && opened) { renderSets(); focusSet(back.saved); }
    });
  }

  // ---------------------------------------------------------------- the note and the flash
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
  // Where an element is on screen, in a same-origin frame too (moved by where the frames are).
  function boxOf(element) {
    let box = element.getBoundingClientRect();
    if ((box.width < 2 || box.height < 2) && element.labels && element.labels[0]) box = element.labels[0].getBoundingClientRect();
    let left = box.left, top = box.top;
    for (let view = element.ownerDocument.defaultView; view && view !== window; view = view.parent) {
      let frame = null;
      try { frame = view.frameElement; } catch {}
      if (!frame) break;
      const outer = frame.getBoundingClientRect();
      left += outer.left + frame.clientLeft;
      top += outer.top + frame.clientTop;
    }
    return { left, top, width: box.width, height: box.height };
  }
  function flash(elements, kind) {
    clearTimeout(flashTimer);
    flashLayer.replaceChildren();
    if (!elements.length) return;
    attach();
    const width = window.innerWidth, height = window.innerHeight;
    for (const element of elements.slice(0, FLASH_MAX)) {
      const box = boxOf(element);
      if (box.width < 1 || box.height < 1 || box.left > width || box.top > height || box.left + box.width < 0 || box.top + box.height < 0) continue;
      const mark = make('div', kind ? `flash ${kind}` : 'flash', 'form-filler-flash');
      mark.style.transform = `translate(${Math.round(box.left)}px, ${Math.round(box.top)}px)`;
      mark.style.width = `${Math.round(box.width)}px`;
      mark.style.height = `${Math.round(box.height)}px`;
      flashLayer.append(mark);
    }
    flashTimer = setTimeout(() => { flashLayer.replaceChildren(); detachIfIdle(); }, FLASH_MILLISECONDS);
  }

  // ---------------------------------------------------------------- opening and closing
  const attach = () => { if (!host.isConnected) document.documentElement.append(host); };
  function detachIfIdle() {
    if (!opened && !toast.classList.contains('shown') && !flashLayer.childElementCount) host.remove();
  }
  function open() {
    opened = true;
    attach();
    panel.hidden = false;
    refreshForms(formOfElement(pageFocus));
    applyOptions();
    setInvalid(invalidMode);
    editing = null;
    showView('main');
    requestAnimationFrame(() => { if (opened && !shadow.activeElement) fillButton.focus({ preventScroll: true }); });
  }
  function close() {
    opened = false;
    panel.hidden = true;
    editing = null;
    view = 'main';
    if (pageFocus && pageFocus.isConnected) { try { pageFocus.focus({ preventScroll: true }); } catch {} }
    detachIfIdle();
  }
  // What the background asks for (its setup: the texts, the page's sets, the settings, and the command).
  function run(given) {
    setup = given && typeof given === 'object' ? given : { texts: {}, plurals: {} };
    texts = setup.texts || {};
    if (Array.isArray(setup.sets)) sets = setup.sets;
    if (setup.options && typeof setup.options === 'object') options = { ...options, ...setup.options };
    applyTexts();
    if (!opened) pageFocus = deepFocus();
    switch (setup.command) {
      case 'fill': return fillFields({ invalid: setup.invalid === true });
      case 'clear': return clearFields();
      case 'set': {
        const set = sets.find((item) => item.id === setup.setId);
        return set ? applySet(set) : 0;
      }
      default:
        if (opened) { close(); return 0; }
        open();
        if (options.fillOnOpen !== false) fillFields({ invalid: invalidMode });
        else if (opened) renderSets();
        return 0;
    }
  }
  function stop() {
    close();
    clearTimeout(toastTimer); clearTimeout(flashTimer);
    host.remove();
    if (window.__tabazingFormFiller === api) delete window.__tabazingFormFiller;
  }
  const api = { alive, stop, run, get opened() { return opened; } };
  window.__tabazingFormFiller = api;
})();
