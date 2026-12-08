// Sticky notes on web pages (classic content script, no imports): the page's notes, drawn over it where they were put, to
// write in, move (drag the top band or the tape, or arrow keys on the band), resize (the folded corner, or arrow keys on
// it), recolour, copy, duplicate, fold into a bubble and delete (with Undo). Their text is plain: shown, a line starting
// "- [ ] " or "- [x] " is a box to tick (which changes that text) and a web address is a link; written, it is the text as
// it is. A note grows with its text until it is resized by hand; the one used last is on top of the others (kept so).
// Never declared in the manifest: the background injects it into a page's top frame only when the page has notes shown (as
// it finishes loading) or a page tool needs it (a note added, the page's notes hidden or shown, the switcher going to a
// note), right after stickyPlacement() (utils/sticky-notes.js) has set window.__tabazingStickyPlacement, which says where
// each note goes back to as the page changes size or content.
//
// The page is untrusted: everything is in a closed shadow root (the page can't reach in or restyle it), its keys go no
// further than the notes (the page's own shortcuts don't hear what is typed in them), the text is shown as text nodes
// (never as markup), and every change is asked of the background, which keeps the notes of the page its tab shows (it
// knows the address; this never says which).
//
// Cheap on any page: the notes sit in a box of no size (contain: layout), so the page never grows or scrolls because of
// them; they are placed in one frame, all read first then all written, only when something that could move them
// happened (the page resized or changed, fonts loaded), and only while the page has notes.
//
// Idempotent: a live copy makes later copies no-ops; one orphaned by an extension reload is taken down and replaced.
(() => {
  const STICKY = 'tabazing:sticky-notes'; // keep in sync with MESSAGE.STICKY_NOTES in utils/constants.js
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingStickyNotes;
  if (existing && existing.alive()) return;
  if (existing) existing.stop();
  const placement = window.__tabazingStickyPlacement, ui = window.__tabazingPageToolUi, arrowKeys = window.__tabazingArrowKeys;
  if (!placement || !ui) return;
  const { SIZES } = placement;

  const NOTES_MAX = 50; // keep in sync with LIMITS.STICKY_NOTES_PER_PAGE_MAX
  // Each colour's paper (its top and its bottom), its ink and its accent (the tape, the links, the swatch's edge). Keep the
  // names in sync with STICKY_COLORS in utils/sticky-notes.js.
  const PAPERS = {
    yellow: { paper: '#fff9cf', end: '#fdeb9b', ink: '#3b3110', accent: '#e9b100' },
    pink: { paper: '#ffe6ef', end: '#fbcadc', ink: '#4a1a2f', accent: '#e8558f' },
    blue: { paper: '#e5f1ff', end: '#c9dffa', ink: '#13304f', accent: '#3b86e3' },
    green: { paper: '#e6f7de', end: '#c9e8bb', ink: '#1c3a1f', accent: '#3aa556' },
    purple: { paper: '#f1e9ff', end: '#dbcdfa', ink: '#2c2052', accent: '#8660ea' },
    orange: { paper: '#ffecdb', end: '#fbd0aa', ink: '#4a2710', accent: '#ec7f27' },
    grey: { paper: '#f6f6f8', end: '#e0e0e7', ink: '#292a33', accent: '#8a8b98' },
  };
  const COLORS = Object.keys(PAPERS);
  const STEP = 10, BIG_STEP = 50; // pixels an arrow key moves or resizes a note by (with Shift)
  const CASCADE = 28; // how far a new note goes from one where it would have been (a copy from its note)
  const AUTO_HEIGHT_MAX = 420; // a note growing with its text stops there (then it scrolls)
  const PEEK_WIDTH = 240; // a folded note's first words, beside it
  const PEEK_CHARACTERS = 90;
  const TOOLS_WIDTH = 124; // the five tools of a note's top band, over the end of its date while shown
  const MENU_POINT_MILLISECONDS = 15000; // a right-click that long ago still says where a note from the menu goes
  const TEXT_SAVE_MILLISECONDS = 500;
  const PLACE_SAVE_MILLISECONDS = 400;
  const MUTATION_MILLISECONDS = 100;
  const TOAST_MILLISECONDS = 6000;
  const LEAVE_MILLISECONDS = 180;
  const FLASH_MILLISECONDS = 1400;
  const DAY_MILLISECONDS = 86400000;
  // A line that is a box to tick ("- [ ] " or "- [x] ", indented or not), and a web address in the text.
  const TASK = /^(\s*)[-*] \[([ xX])\](?: |$)/;
  const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
  const ICONS = {
    grip: '<path d="M6 4.5h.01M10 4.5h.01M6 8h.01M10 8h.01M6 11.5h.01M10 11.5h.01" stroke-width="2.2"/>',
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 3.6V3.2a1.2 1.2 0 0 0-1.2-1.2H3.2A1.2 1.2 0 0 0 2 3.2v6.1a1.2 1.2 0 0 0 1.2 1.2h.4"/>',
    duplicate: '<path d="M5 2.5h7.3a1.2 1.2 0 0 1 1.2 1.2V11"/><rect x="2.5" y="5" width="8.5" height="8.5" rx="1.6"/><path d="M6.75 7.4v3.7M4.9 9.25h3.7"/>',
    palette: '<path d="M8 2.5a5.5 5.5 0 1 0 0 11c.9 0 1.3-.6 1.1-1.3-.3-.9.3-1.7 1.2-1.7h1.4a1.8 1.8 0 0 0 1.8-1.8A5.9 5.9 0 0 0 8 2.5z"/><path d="M5 7.2h.01M6.8 5h.01M9.6 5h.01" stroke-width="2"/>',
    fold: '<path d="M4 8h8"/>',
    trash: '<path d="M2.8 4.2h10.4M6.2 4.2V2.8h3.6v1.4M4.2 4.2l.7 9h6.2l.7-9M6.7 6.6v4.4M9.3 6.6v4.4"/>',
    note: '<path d="M3 2.5h10v7l-4 4H3z"/><path d="M9 13.5v-4h4M5.5 5.5h5M5.5 7.5h3"/>',
    check: '<path d="M3.5 8.3l2.9 2.9 6-6.4" stroke-width="2.2"/>',
  };
  const STYLE = `
    .layer { position: absolute; top: 0; left: 0; width: 0; height: 0; contain: layout style; -webkit-font-smoothing: antialiased;
      font: 14px/1.55 var(--font); }
    svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; flex: none; pointer-events: none; }
    button { font: inherit; color: inherit; margin: 0; padding: 0; border: 0; background: transparent; }
    :focus-visible { outline: 2px solid var(--ring, #1a5fd6); outline-offset: 1px; }
    .note { --corner: 18px; --ring: color-mix(in srgb, var(--ink) 70%, transparent); position: absolute; top: 0; left: 0; pointer-events: auto; display: flex; flex-direction: column;
      color: var(--ink); filter: drop-shadow(0 1px 1.5px rgba(36, 28, 8, 0.18)) drop-shadow(0 10px 18px rgba(36, 28, 8, 0.16));
      transition: filter 0.2s, scale 0.2s cubic-bezier(0.2, 0.9, 0.3, 1.2), rotate 0.2s cubic-bezier(0.2, 0.9, 0.3, 1.2); }
    .note.auto { max-height: ${AUTO_HEIGHT_MAX}px; }
    .note:focus-within { filter: drop-shadow(0 1px 2px rgba(36, 28, 8, 0.2)) drop-shadow(0 14px 24px rgba(36, 28, 8, 0.2)); }
    .note.dragging { scale: 1.025; rotate: -1deg; filter: drop-shadow(0 3px 4px rgba(36, 28, 8, 0.16)) drop-shadow(0 26px 34px rgba(36, 28, 8, 0.28)); }
    .note.dragging, .note.dragging * { cursor: grabbing !important; }
    .layer.dusk .note { filter: drop-shadow(0 0 0.6px rgba(255, 255, 255, 0.5)) drop-shadow(0 12px 22px rgba(0, 0, 0, 0.55)); }
    .layer.dusk .paper { filter: brightness(0.94) saturate(1.06); }
    .note.away { visibility: hidden; }
    .note.popping { animation: stick 0.3s cubic-bezier(0.2, 0.9, 0.3, 1.25); }
    .note.leaving { animation: unstick ${LEAVE_MILLISECONDS}ms ease-in forwards; pointer-events: none; }
    .note.flash { animation: flash 1.2s ease-out; }
    @keyframes stick { from { opacity: 0; scale: 0.88; rotate: -3deg; } }
    @keyframes unstick { to { opacity: 0; scale: 0.9; rotate: 2deg; } }
    @keyframes flash { 0%, 100% { scale: 1; outline: 3px solid transparent; outline-offset: 10px; } 18% { scale: 1.05; outline: 3px solid var(--accent); outline-offset: 4px; }
      36% { scale: 1; } 52% { scale: 1.025; } 70% { scale: 1; outline: 3px solid var(--accent); outline-offset: 4px; } }
    @media (prefers-reduced-motion: reduce) { .note, .note *, .toast { animation: none !important; transition: none !important; } }
    @media print { .layer, .toast { display: none !important; } }
    /* The paper: a soft light from the top, its bottom corner folded over (that corner is the resize grip, placed by coordinates) */
    .paper { position: absolute; inset: 0; z-index: -1; border-radius: 3px; pointer-events: none;
      background: radial-gradient(130% 60% at 50% 0%, rgba(255, 255, 255, 0.6), rgba(255, 255, 255, 0) 70%), linear-gradient(175deg, var(--paper) 30%, var(--paper-end));
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.45), inset 0 -14px 20px -16px rgba(60, 40, 0, 0.22);
      clip-path: polygon(0 0, 100% 0, 100% calc(100% - var(--corner)), calc(100% - var(--corner)) 100%, 0 100%); }
    .tape { position: absolute; top: -9px; left: 50%; width: 64px; height: 19px; translate: -50% 0; rotate: -2.5deg; cursor: grab; touch-action: none;
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.6), rgba(255, 255, 255, 0.38)), color-mix(in srgb, var(--accent) 30%, transparent);
      box-shadow: 0 1px 1.5px rgba(0, 0, 0, 0.1); clip-path: polygon(0 8%, 4% 0, 96% 0, 100% 10%, 98% 50%, 100% 90%, 96% 100%, 4% 100%, 0 92%, 2% 50%); }
    .layer.dusk .tape { background: linear-gradient(180deg, rgba(255, 255, 255, 0.42), rgba(255, 255, 255, 0.26)), color-mix(in srgb, var(--accent) 30%, transparent); }
    .head { position: relative; flex: none; display: flex; align-items: center; gap: 2px; height: 34px; padding: 6px 6px 0; cursor: grab; touch-action: none; user-select: none; }
    .handle { flex: 1; align-self: stretch; min-width: 0; display: flex; align-items: center; gap: 4px; padding-inline: 2px 6px; border-radius: 7px; cursor: inherit; }
    .handle svg { opacity: 0.32; transition: opacity 0.15s; }
    .note:hover .handle svg, .handle:focus-visible svg { opacity: 0.7; }
    .when { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 11.5px; letter-spacing: 0.01em; font-variant-numeric: tabular-nums; opacity: 0.55; }
    /* Over the end of the date, which keeps the whole width while they are away */
    .tools { position: absolute; top: 6px; bottom: 0; inset-inline-end: 6px; display: flex; align-items: center; gap: 1px; transition: opacity 0.18s, translate 0.18s; }
    .note:hover .handle, .note:focus-within .handle { padding-inline-end: ${TOOLS_WIDTH}px; }
    @media (hover: none) { .handle { padding-inline-end: ${TOOLS_WIDTH}px; } }
    .tool { flex: none; width: 24px; height: 24px; border-radius: 7px; display: grid; place-items: center; cursor: pointer; opacity: 0.62; transition: opacity 0.12s, background-color 0.12s; }
    .tool svg { width: 15px; height: 15px; }
    .tool:hover, .tool:focus-visible, .tool[aria-expanded="true"] { opacity: 1; background: color-mix(in srgb, var(--ink) 9%, transparent); }
    .tool.danger:hover { color: #b3261e; background: rgba(179, 38, 30, 0.12); }
    @media (hover: hover) { .note:not(:hover):not(:focus-within) .tools { opacity: 0; translate: 0 -3px; pointer-events: none; } }
    .colors { flex: none; display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 14px 4px; }
    .colors[hidden] { display: none; }
    .swatch { width: 20px; height: 20px; border-radius: 50%; background: linear-gradient(160deg, var(--swatch), var(--swatch-end)); cursor: pointer;
      box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--swatch-edge) 65%, transparent); transition: transform 0.12s; }
    .swatch:hover { transform: scale(1.15); }
    .swatch[aria-checked="true"] { box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--swatch-edge) 65%, transparent), 0 0 0 2px var(--paper), 0 0 0 4px var(--ring); }
    .body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
    .display, textarea { flex: 1 1 auto; min-height: 0; width: 100%; margin: 0; padding: 2px 16px 22px; overflow: auto; overflow-wrap: anywhere; color: inherit; font: inherit;
      scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--ink) 25%, transparent) transparent; }
    .display { white-space: pre-wrap; cursor: text; }
    textarea { display: block; border: 0; outline: none !important; resize: none; background: transparent; }
    textarea::placeholder, .placeholder { color: inherit; opacity: 0.45; }
    .note:not(.editing) textarea, .note.editing .display { display: none; }
    .line { min-height: 1.55em; }
    .task { display: flex; align-items: flex-start; gap: 8px; }
    .check { flex: none; width: 16px; height: 16px; margin-top: 0.15em; border-radius: 5px; display: grid; place-items: center; cursor: pointer;
      background: rgba(255, 255, 255, 0.5); box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ink) 50%, transparent); transition: background-color 0.15s, box-shadow 0.15s; }
    .check svg { width: 12px; height: 12px; color: var(--paper); opacity: 0; scale: 0.6; transition: opacity 0.15s, scale 0.15s; }
    .check:hover { box-shadow: inset 0 0 0 1.5px var(--ink); }
    .check[aria-checked="true"] { background: var(--ink); box-shadow: none; }
    .check[aria-checked="true"] svg { opacity: 1; scale: 1; }
    .task-text { min-width: 0; flex: 1; }
    .done .task-text { text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--ink) 50%, transparent); opacity: 0.55; }
    .link { color: inherit; text-decoration: underline; text-decoration-color: var(--accent); text-decoration-thickness: 1.5px; text-underline-offset: 2px; cursor: pointer; }
    .link:hover { color: color-mix(in srgb, var(--ink) 75%, var(--accent)); text-decoration-thickness: 2px; }
    /* (placed by coordinates, in any language: it grows the note right and down) */
    .grip { position: absolute; right: 0; bottom: 0; width: 24px; height: 24px; cursor: nwse-resize; touch-action: none; border-radius: 0 0 3px 0;
      background: linear-gradient(135deg, color-mix(in srgb, var(--paper-end) 100%, #fff 20%) 0%, color-mix(in srgb, var(--paper-end) 82%, #000) 49%, transparent 50%) right bottom / var(--corner) var(--corner) no-repeat; }
    .grip:focus-visible { outline-offset: -2px; }
    .bubble { display: none; width: 100%; height: 100%; border-radius: 50%; place-items: center; cursor: pointer; touch-action: none; }
    .bubble svg { width: 18px; height: 18px; }
    .note.folded .paper { clip-path: none; border-radius: 50%; box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--accent) 55%, transparent), inset 0 -8px 12px -8px rgba(60, 40, 0, 0.25); }
    .note.folded > :not(.bubble, .paper, .peek) { display: none; }
    .note.folded .bubble { display: grid; }
    .note.folded:hover { scale: 1.08; }
    /* A folded note's first words, beside it (on the side with room: placed by coordinates) */
    .peek { display: none; position: absolute; top: 50%; left: calc(100% + 10px); translate: -4px -50%; width: max-content; max-width: ${PEEK_WIDTH}px; padding: 7px 11px; border-radius: 9px;
      background: linear-gradient(175deg, var(--paper), var(--paper-end)); font-size: 12.5px; line-height: 1.4; overflow-wrap: anywhere; opacity: 0; pointer-events: none;
      transition: opacity 0.15s, translate 0.15s; }
    .note.peek-left .peek { left: auto; right: calc(100% + 10px); translate: 4px -50%; }
    .note.folded .peek:not([hidden]) { display: block; }
    .bubble:hover ~ .peek, .bubble:focus-visible ~ .peek { opacity: 1; translate: 0 -50%; }
    .copier { position: fixed; top: 0; left: 0; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
  `;

  let texts = null;
  const views = new Map(); // id -> a note shown: { note, element, … }
  let lastColor = COLORS[0];
  let hidden = false; // the page's notes put away (the page tool, Ctrl+Alt+Shift+P), until shown again
  let popIn = false; // the notes shown next come in with a bounce (back from Undo, shown again)
  const ask = (message) => (alive() ? chrome.runtime.sendMessage({ type: STICKY, ...message }) : Promise.reject(new Error('gone')));
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
  const root = document.documentElement;
  const pageSize = () => ({ width: root.clientWidth || window.innerWidth, height: Math.max(root.scrollHeight, root.clientHeight) });
  const stillMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const topOrder = (except) => Math.max(-1, ...[...views.values()].filter((view) => view !== except).map((view) => view.note.z || 0));

  // ---------------------------------------------------------------- the shadow root
  const host = document.createElement('windowful-sticky-notes');
  host.setAttribute('style', 'position:absolute!important;top:0!important;left:0!important;width:0!important;height:0!important;margin:0!important;padding:0!important;border:0!important;'
    + 'display:block!important;z-index:2147483645!important;overflow:visible!important;transform:none!important;filter:none!important;contain:none!important;');
  const shadow = host.attachShadow({ mode: 'closed' });
  ui.adopt(shadow, STYLE);
  ui.look(host);
  const layer = document.createElement('div');
  layer.className = 'layer';
  const toast = document.createElement('div');
  toast.className = 'toast ui-toast';
  toast.hidden = true;
  toast.dataset.testid = 'sticky-notes-toast';
  toast.setAttribute('role', 'status');
  shadow.append(layer, toast);
  const attach = () => { if (!host.isConnected && root) root.append(host); };
  // What is typed in a note is the note's: the page's own shortcuts (a letter that searches, a key that pages) don't hear it.
  for (const type of ['keydown', 'keyup', 'keypress', 'copy', 'cut', 'paste', 'input', 'beforeinput', 'wheel']) {
    shadow.addEventListener(type, (event) => { if (type !== 'wheel' || event.target.closest('textarea, .display')) event.stopPropagation(); });
  }
  const make = (tag, className, testid) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (testid) element.dataset.testid = testid;
    return element;
  };
  const template = document.createElement('template');
  const icon = (name) => {
    template.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true">' + ICONS[name] + '</svg>'; // (the constants above: never the page's text)
    return template.content.firstChild.cloneNode(true);
  };
  function button(className, testid, label, iconName) {
    const element = make('button', className, testid);
    element.type = 'button';
    if (label) { element.title = label; element.setAttribute('aria-label', label); }
    if (iconName) element.append(icon(iconName));
    return element;
  }

  // ---------------------------------------------------------------- when a note was written
  const formats = new Map();
  function dateFormat(options) {
    const key = (layer.lang || '') + JSON.stringify(options);
    if (!formats.has(key)) {
      let format;
      try { format = new Intl.DateTimeFormat(layer.lang || undefined, options); } catch { format = new Intl.DateTimeFormat(undefined, options); }
      formats.set(key, format);
    }
    return formats.get(key);
  }
  // "Today 12:30", "Yesterday 09:10", else the day ("4 Dec", with the year when it was another one).
  function whenLabel(time) {
    const date = new Date(time), now = new Date();
    const dayOf = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
    const days = Math.round((dayOf(now) - dayOf(date)) / DAY_MILLISECONDS);
    const clock = dateFormat({ timeStyle: 'short' }).format(date);
    if (days === 0) return texts.today.replace('{time}', clock);
    if (days === 1) return texts.yesterday.replace('{time}', clock);
    return dateFormat(date.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { dateStyle: 'medium' }).format(date);
  }

  // ---------------------------------------------------------------- the text, as shown
  const textStarts = new WeakMap(); // a text node shown -> where it starts in its note's text (for the caret, once clicked)
  function addText(parent, text, start) {
    const node = document.createTextNode(text);
    textStarts.set(node, start);
    parent.append(node);
  }
  // A web address found in the text, without what ends the sentence it is in ("(see https://a.b/c)." -> https://a.b/c).
  function trimAddress(address) {
    let out = address.replace(/[.,;:!?'"’”»]+$/, '');
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
      while (out.endsWith(close) && out.split(open).length < out.split(close).length) out = out.slice(0, -1).replace(/[.,;:!?'"’”»]+$/, '');
    }
    return out;
  }
  function linkFor(address) {
    try {
      const url = new URL(/^www\./i.test(address) ? 'https://' + address : address);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
    } catch { return ''; }
  }
  // `text` (from `start` in the note's) into `parent`, its web addresses as links that open in a new tab.
  function linkify(parent, text, start) {
    let at = 0;
    for (const match of text.matchAll(LINK)) {
      if (match.index < at) continue;
      const address = trimAddress(match[0]), href = address && linkFor(address);
      if (!href) continue;
      if (match.index > at) addText(parent, text.slice(at, match.index), start + at);
      const link = make('a', 'link', 'sticky-note-link');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = href;
      addText(link, address, start + match.index);
      parent.append(link);
      at = match.index + address.length;
    }
    if (at < text.length) addText(parent, text.slice(at), start + at);
  }
  // The note's text shown (when it isn't being written): its lines, the boxes to tick, the links.
  function render(view) {
    const text = view.note.text;
    if (view.rendered === text) return;
    view.rendered = text;
    const lines = [];
    if (!text) {
      const placeholder = make('div', 'line placeholder', 'sticky-note-placeholder');
      placeholder.textContent = texts.placeholder;
      lines.push(placeholder);
    }
    let offset = 0;
    for (const line of text ? text.split('\n') : []) {
      const row = make('div', 'line', 'sticky-note-line');
      row.dataset.end = String(offset + line.length);
      const task = TASK.exec(line);
      if (task) {
        const done = task[2] !== ' ', rest = line.slice(task[0].length);
        const box = make('button', 'check', 'sticky-note-check');
        box.type = 'button';
        box.setAttribute('role', 'checkbox');
        box.setAttribute('aria-checked', String(done));
        box.setAttribute('aria-label', rest.trim() || texts.note);
        box.dataset.offset = String(offset + task[1].length + 3); // (where the space or the x is)
        box.append(icon('check'));
        const label = make('span', 'task-text', 'sticky-note-task');
        linkify(label, rest, offset + task[0].length);
        row.classList.add('task');
        row.classList.toggle('done', done);
        row.append(box, label);
      } else linkify(row, line, offset);
      lines.push(row);
      offset += line.length + 1;
    }
    view.display.replaceChildren(...lines);
  }
  // A box ticked (or not any more): its "[ ]" or "[x]" in the text.
  function tick(view, box) {
    const at = Number(box.dataset.offset), text = view.note.text;
    if (!/^[ xX]$/.test(text[at] || '')) return;
    const focused = shadow.activeElement === box;
    const next = text.slice(0, at) + (text[at] === ' ' ? 'x' : ' ') + text.slice(at + 1);
    view.textarea.value = next;
    save(view, { text: next, edited: Date.now() });
    paint(view);
    if (focused) { const again = view.display.querySelector(`[data-offset="${at}"]`); if (again) again.focus(); }
  }
  // Where in the text a click on it was (the caret goes there to write), else the end of its line, else the end.
  function caretAt(view, event) {
    const selection = typeof shadow.getSelection === 'function' ? shadow.getSelection() : document.getSelection();
    if (selection && selection.isCollapsed && textStarts.has(selection.anchorNode) && view.display.contains(selection.anchorNode)) return textStarts.get(selection.anchorNode) + selection.anchorOffset;
    let position = null;
    try { position = document.caretPositionFromPoint ? document.caretPositionFromPoint(event.clientX, event.clientY, { shadowRoots: [shadow] }) : null; } catch {}
    if (position && textStarts.has(position.offsetNode) && view.display.contains(position.offsetNode)) return textStarts.get(position.offsetNode) + position.offset;
    const line = event.target.closest && event.target.closest('.line');
    return line && line.dataset.end ? Number(line.dataset.end) : view.note.text.length;
  }
  // Write in the note: its text as it is, the caret at `caret`.
  function edit(view, caret = view.textarea.value.length) {
    if (view.note.collapsed || view.removed) return;
    view.editing = true;
    view.element.classList.add('editing');
    fit(view);
    view.textarea.focus({ preventScroll: true });
    try { view.textarea.setSelectionRange(caret, caret); } catch {}
  }
  function stopEditing(view) {
    saveText(view);
    view.editing = false;
    view.element.classList.remove('editing');
    fit(view);
    render(view);
  }
  // A note that grows with its text: the box being written in as tall as what is in it (the note stops at its most).
  function fit(view) {
    const textarea = view.textarea;
    if (view.note.sized || !view.editing) { if (textarea.style.height) textarea.style.height = ''; return; }
    textarea.style.height = '0px';
    textarea.style.height = textarea.scrollHeight + 'px';
  }
  // A folded note's first words (its boxes as text).
  function firstWords(text) {
    const words = text.split('\n').map((line) => line.replace(TASK, '$1')).join(' ').replace(/\s+/g, ' ').trim();
    return words.length > PEEK_CHARACTERS ? words.slice(0, PEEK_CHARACTERS - 1).trimEnd() + '…' : words;
  }

  // ---------------------------------------------------------------- a note on the page
  const sizeOf = (view, width = pageSize().width) => placement.sizeOf(view.note, width);
  const write = (view, name, value) => { if (view.written[name] !== value) { view.element.style[name] = value; view.written[name] = value; } };
  const writeClass = (view, name, on) => { if (view.written['.' + name] !== on) { view.element.classList.toggle(name, on); view.written['.' + name] = on; } };
  function paint(view) {
    const note = view.note, colors = PAPERS[note.color] || PAPERS.yellow;
    if (view.written.color !== note.color) {
      view.written.color = note.color;
      for (const [name, value] of [['--paper', colors.paper], ['--paper-end', colors.end], ['--ink', colors.ink], ['--accent', colors.accent]]) view.element.style.setProperty(name, value);
    }
    write(view, 'zIndex', String(note.z || 0));
    view.element.classList.toggle('folded', note.collapsed);
    view.bubble.setAttribute('aria-expanded', 'false');
    const first = note.text.trim().split('\n')[0].slice(0, 80);
    view.bubble.title = first || texts.note;
    view.bubble.setAttribute('aria-label', first ? `${texts.expand}: ${first}` : texts.expand);
    const words = firstWords(note.text);
    if (view.peek.textContent !== words) view.peek.textContent = words;
    view.peek.hidden = !words;
    const time = note.edited || note.t || Date.now(), label = whenLabel(time);
    if (view.when.textContent !== label) {
      view.when.textContent = label;
      view.when.title = dateFormat({ dateStyle: 'full', timeStyle: 'short' }).format(new Date(time));
    }
    for (const swatch of view.colors.children) {
      const checked = swatch.dataset.color === note.color;
      swatch.setAttribute('aria-checked', String(checked));
      swatch.tabIndex = checked ? 0 : -1;
    }
    if (!view.editing) render(view);
  }
  // Where it is now, written only when it changed (`view.x`/`view.y`: in the page's coordinates, from its top-left corner;
  // `width`: the page's, read before anything was written). A note that grows with its text is at least its height.
  function position(view, width = pageSize().width) {
    const size = sizeOf(view, width), auto = !view.note.sized && !view.note.collapsed;
    write(view, 'translate', `${Math.round(view.x)}px ${Math.round(view.y)}px`);
    write(view, 'width', size.width + 'px');
    write(view, 'height', auto ? '' : size.height + 'px');
    write(view, 'minHeight', auto ? size.height + 'px' : '');
    writeClass(view, 'auto', auto);
    writeClass(view, 'peek-left', view.x + SIZES.bubble + PEEK_WIDTH + 16 > width);
  }
  function mount(note, fresh = false, animate = false) {
    const element = make('div', 'note', 'sticky-note');
    element.setAttribute('role', 'group');
    element.setAttribute('aria-label', texts.note);
    element.dataset.id = note.id;
    const paper = make('div', 'paper', 'sticky-note-paper');
    const tape = make('div', 'tape', 'sticky-note-tape');
    const head = make('div', 'head', 'sticky-note-head');
    const handle = button('handle', 'sticky-note-handle', texts.move, 'grip');
    handle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Enter Delete Control+D Control+C');
    const when = make('span', 'when', 'sticky-note-when');
    const handleLabel = make('span', '', 'sticky-note-handle-label');
    handleLabel.hidden = true;
    handleLabel.textContent = texts.move;
    // Its name starts with what it shows (when the note was written), then what it does.
    when.id = 'sticky-note-when-' + note.id;
    handleLabel.id = 'sticky-note-handle-label-' + note.id;
    handle.removeAttribute('aria-label');
    handle.setAttribute('aria-labelledby', `${when.id} ${handleLabel.id}`);
    handle.append(when, handleLabel);
    const tools = make('div', 'tools', 'sticky-note-tools');
    const copy = button('tool', 'sticky-note-copy', texts.copy, 'copy');
    const twin = button('tool', 'sticky-note-duplicate', texts.duplicate, 'duplicate');
    const colorButton = button('tool', 'sticky-note-color-button', texts.color, 'palette');
    colorButton.setAttribute('aria-expanded', 'false');
    const fold = button('tool', 'sticky-note-fold', texts.collapse, 'fold');
    const remove = button('tool danger', 'sticky-note-delete', texts.remove, 'trash');
    tools.append(copy, twin, colorButton, fold, remove);
    tools.setAttribute('role', 'toolbar');
    tools.setAttribute('aria-label', texts.note);
    arrowKeys.rovingFocus(tools, { items: ':scope > button', rtl: () => layer.dir === 'rtl' });
    head.append(handle, tools);
    const colors = make('div', 'colors', 'sticky-note-colors');
    colors.setAttribute('role', 'radiogroup');
    colors.setAttribute('aria-label', texts.color);
    colors.hidden = true;
    for (const color of COLORS) {
      const swatch = button('swatch', 'sticky-note-color', texts.colors[color] || color);
      swatch.setAttribute('role', 'radio');
      swatch.dataset.color = color;
      swatch.style.setProperty('--swatch', PAPERS[color].paper);
      swatch.style.setProperty('--swatch-end', PAPERS[color].end);
      swatch.style.setProperty('--swatch-edge', PAPERS[color].accent);
      colors.append(swatch);
    }
    const body = make('div', 'body', 'sticky-note-body');
    const display = make('div', 'display', 'sticky-note-display');
    display.dir = 'auto';
    const textarea = make('textarea', '', 'sticky-note-text');
    textarea.value = note.text;
    textarea.placeholder = texts.placeholder;
    textarea.setAttribute('aria-label', texts.note);
    textarea.dir = 'auto';
    textarea.spellcheck = true;
    textarea.maxLength = 10000; // keep in sync with LIMITS.STICKY_TEXT_MAX
    body.append(display, textarea);
    const grip = button('grip', 'sticky-note-resize', texts.resize);
    const bubble = button('bubble', 'sticky-note-bubble', '', 'note');
    const peek = make('span', 'peek', 'sticky-note-peek');
    peek.setAttribute('aria-hidden', 'true');
    element.append(paper, tape, head, colors, body, grip, bubble, peek);
    const view = {
      id: note.id, note, element, handle, when, colorButton, fold, colors, display, textarea, bubble, peek, x: note.x, y: note.y, written: {}, rendered: null, editing: false, fresh,
      pending: false, ready: Promise.resolve(), anchorElement: null, anchorSelector: '', scroller: null, dragging: false, dragged: false, placeTimer: 0, sizeTimer: 0, textTimer: 0,
      flashTimer: 0, saving: 0, removed: false,
    };
    views.set(note.id, view);
    paint(view);
    position(view);
    wire(view, { head, tape, body, copy, twin, remove, grip });
    if (animate && !stillMotion()) {
      element.classList.add('popping');
      element.addEventListener('animationend', () => element.classList.remove('popping'), { once: true });
    }
    layer.append(element);
    attach();
    watch();
    return view;
  }
  // Taken off the page (`animate`: it lifts off first).
  function unmount(view, animate = false) {
    view.removed = true;
    clearTimeout(view.placeTimer);
    clearTimeout(view.sizeTimer);
    clearTimeout(view.textTimer);
    clearTimeout(view.flashTimer);
    anchorTo(view, null, '');
    views.delete(view.id);
    if (animate && !stillMotion()) {
      view.element.classList.add('leaving');
      setTimeout(() => view.element.remove(), LEAVE_MILLISECONDS);
    } else view.element.remove();
    if (!views.size) unwatch();
  }
  // Marked for a moment, on screen (the switcher's Sticky notes went to it).
  async function reveal(id) {
    await loading;
    if (hidden) await showAgain(false);
    let view = views.get(id);
    if (!view) return;
    schedule();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    view = views.get(id);
    if (!view) return;
    view.element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: stillMotion() ? 'auto' : 'smooth' });
    (view.note.collapsed ? view.bubble : view.handle).focus({ preventScroll: true });
    view.element.classList.remove('flash');
    clearTimeout(view.flashTimer);
    if (stillMotion()) return;
    void view.element.offsetWidth; // (the mark again from its start)
    view.element.classList.add('flash');
    view.flashTimer = setTimeout(() => view.element.classList.remove('flash'), FLASH_MILLISECONDS);
  }

  // ---------------------------------------------------------------- what is kept
  // A change to a note, once the background has it (a new one: once it was added).
  function save(view, change) {
    view.note = { ...view.note, ...change };
    view.saving++;
    view.ready = view.ready.then(() => (view.removed ? null : ask({ action: 'update', id: view.id, change }))).then(sayIfFailed, () => {}).then(() => { view.saving--; });
    return view.ready;
  }
  function saveText(view) {
    clearTimeout(view.textTimer);
    view.textTimer = 0;
    if (view.textarea.value !== view.note.text) {
      save(view, { text: view.textarea.value, edited: Date.now() });
      paint(view);
    }
  }
  // The note's place kept, with the element of the page it is stuck to now.
  function savePlace(view) {
    clearTimeout(view.placeTimer);
    view.placeTimer = 0;
    const anchor = anchorHere(view);
    save(view, { x: Math.round(view.x), y: Math.round(view.y), viewportWidth: pageSize().width, anchor });
  }
  const placeSoon = (view) => { clearTimeout(view.placeTimer); view.placeTimer = setTimeout(() => savePlace(view), PLACE_SAVE_MILLISECONDS); };
  // The page's element under the note's corner (one that scrolls with the page), as kept: where the note is in it.
  function anchorHere(view) {
    const hostBox = host.getBoundingClientRect();
    const x = clamp(view.x + hostBox.left + 2, 0, window.innerWidth - 1), y = clamp(view.y + hostBox.top + 2, 0, window.innerHeight - 1);
    const element = placement.anchorAt(x, y, host);
    if (!element) { anchorTo(view, null, ''); return null; }
    const box = element.getBoundingClientRect();
    const anchor = placement.describe(element, { left: box.left - hostBox.left, top: box.top - hostBox.top, width: box.width, height: box.height }, view.x, view.y);
    if (!anchor.selector || !anchor.width || !anchor.height) { anchorTo(view, null, ''); return null; }
    anchorTo(view, element, anchor.selector);
    textCache.set(element, anchor.text);
    return anchor;
  }
  async function discard(view) {
    unmount(view);
    await view.ready;
    ask({ action: 'remove', ids: [view.id] }).catch(() => {});
  }
  async function deleteNote(view) {
    const next = [...views.values()].filter((other) => other !== view).pop();
    saveText(view);
    unmount(view, true);
    await view.ready;
    const answer = await ask({ action: 'remove', ids: [view.id] }).catch(() => null);
    const removed = answer && Array.isArray(answer.removed) ? answer.removed : [];
    if (next && !next.removed) next.handle.focus({ preventScroll: true });
    if (removed.length) showToast(texts.removed, texts.undo, () => ask({ action: 'restore', items: removed }).then(() => { popIn = true; return loadState(); }, () => {}));
  }
  // The note's text to the clipboard (as the page lets it: else by a copy command).
  async function copyNote(view) {
    saveText(view);
    const text = view.textarea.value;
    let copied = false;
    try { await navigator.clipboard.writeText(text); copied = true; } catch {}
    if (!copied) {
      const before = shadow.activeElement, field = make('textarea', 'copier', 'sticky-notes-copier');
      field.value = text;
      shadow.append(field);
      field.select();
      try { copied = document.execCommand('copy'); } catch {}
      field.remove();
      if (before) before.focus({ preventScroll: true });
    }
    showToast(copied ? texts.copied : texts.copyFailed);
  }

  // ---------------------------------------------------------------- moving, resizing, typing
  // The note used goes on top of the others (its place in the pile kept).
  function raise(view) {
    const top = topOrder(view);
    if (top < (view.note.z || 0)) return;
    save(view, { z: top + 1 });
    paint(view);
  }
  // How tall the note is on screen (one growing with its text: as tall as it grew).
  const heightOf = (view, size) => (!view.note.sized && !view.note.collapsed && view.element.offsetHeight) || size.height;
  // Dragged by a pointer: the note (`mode` 'move') or its size ('resize'). A press that doesn't move is a click.
  function drag(view, event, mode) {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    raise(view);
    view.dragged = false;
    const target = event.currentTarget;
    try { target.setPointerCapture(event.pointerId); } catch {}
    const page = pageSize(), size = sizeOf(view, page.width), height = heightOf(view, size);
    const start = { x: event.clientX, y: event.clientY, left: view.x, top: view.y, width: size.width, height };
    let moved = false;
    const onMove = (move) => {
      const dx = move.clientX - start.x, dy = move.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) { moved = true; view.dragging = true; if (mode === 'move') view.element.classList.add('dragging'); }
      if (mode === 'move') {
        view.x = clamp(start.left + dx, 0, page.width - start.width);
        view.y = clamp(start.top + dy, 0, page.height - start.height);
      } else {
        view.note = {
          ...view.note,
          width: clamp(start.width + dx, SIZES.minimumWidth, Math.min(SIZES.maximumWidth, page.width - view.x)),
          height: clamp(start.height + dy, SIZES.minimumHeight, SIZES.maximumHeight),
          sized: true,
        };
        fit(view);
      }
      position(view, page.width);
    };
    const onEnd = () => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onEnd);
      target.removeEventListener('pointercancel', onEnd);
      if (!moved) return;
      view.dragging = false;
      view.dragged = true;
      view.element.classList.remove('dragging');
      if (mode === 'move') savePlace(view);
      else save(view, { width: view.note.width, height: view.note.height, sized: true });
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onEnd);
    target.addEventListener('pointercancel', onEnd);
  }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const commandKey = (event, code) => (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === code;
  function onHandleKey(view, event) {
    const arrow = arrows[event.key];
    if (arrow && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const step = event.shiftKey ? BIG_STEP : STEP, page = pageSize(), size = sizeOf(view, page.width);
      view.x = clamp(view.x + arrow[0] * step, 0, page.width - size.width);
      view.y = clamp(view.y + arrow[1] * step, 0, page.height - heightOf(view, size));
      position(view, page.width);
      view.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      placeSoon(view);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      edit(view);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteNote(view);
    } else if (commandKey(event, 'KeyD')) {
      event.preventDefault();
      if (!event.repeat) duplicate(view);
    } else if (commandKey(event, 'KeyC')) {
      event.preventDefault();
      if (!event.repeat) copyNote(view);
    }
  }
  function onGripKey(view, event) {
    const arrow = arrows[event.key];
    if (!arrow || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const step = event.shiftKey ? BIG_STEP : STEP, page = pageSize(), size = sizeOf(view, page.width);
    const width = clamp(size.width + arrow[0] * step, SIZES.minimumWidth, Math.min(SIZES.maximumWidth, page.width - view.x));
    const height = clamp(heightOf(view, size) + arrow[1] * step, SIZES.minimumHeight, SIZES.maximumHeight);
    view.note = { ...view.note, width, height, sized: true };
    fit(view);
    position(view, page.width);
    clearTimeout(view.sizeTimer);
    view.sizeTimer = setTimeout(() => { view.sizeTimer = 0; save(view, { width, height, sized: true }); }, PLACE_SAVE_MILLISECONDS);
  }
  function setColor(view, color, focus) {
    if (!PAPERS[color] || color === view.note.color) return;
    lastColor = color;
    save(view, { color });
    paint(view);
    if (focus) view.colors.querySelector(`[data-color="${color}"]`).focus();
  }
  function toggleColors(view, open = view.colors.hidden) {
    view.colors.hidden = !open;
    view.colorButton.setAttribute('aria-expanded', String(open));
    if (open) view.colors.querySelector('[aria-checked="true"]').focus();
  }
  function onColorsKey(view, event) {
    const index = COLORS.indexOf(view.note.color);
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const rtl = layer.dir === 'rtl' && (event.key === 'ArrowRight' || event.key === 'ArrowLeft') ? -1 : 1;
    if (step) {
      event.preventDefault();
      setColor(view, COLORS[(index + step * rtl + COLORS.length) % COLORS.length], true);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setColor(view, event.key === 'Home' ? COLORS[0] : COLORS[COLORS.length - 1], true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      toggleColors(view, false);
      view.colorButton.focus();
    }
  }
  function setFolded(view, collapsed) {
    saveText(view);
    save(view, { collapsed });
    if (collapsed && view.editing) stopEditing(view);
    paint(view);
    position(view);
    schedule();
    if (collapsed) view.bubble.focus();
    else if (view.note.text.trim()) view.handle.focus();
    else edit(view);
  }
  function wire(view, { head, tape, body, copy, twin, remove, grip }) {
    const { element, handle, display, textarea, colors, colorButton, fold, bubble } = view;
    element.addEventListener('focusin', () => raise(view));
    element.addEventListener('pointerdown', () => raise(view));
    // (a press on what can't take focus keeps it where it is: a new empty note isn't left, and so gone, by a click on it;
    // the text shown can be selected)
    element.addEventListener('mousedown', (event) => { if (!event.target.closest('textarea, button, .display')) event.preventDefault(); });
    element.addEventListener('focusout', (event) => {
      if (element.contains(event.relatedTarget)) return;
      if (!colors.hidden) toggleColors(view, false);
      if (!view.fresh) return;
      setTimeout(() => { if (view.fresh && !view.removed && !element.matches(':focus-within') && !textarea.value.trim()) discard(view); }, 0);
    });
    head.addEventListener('pointerdown', (event) => { if (!event.target.closest('.tool')) drag(view, event, 'move'); });
    tape.addEventListener('pointerdown', (event) => drag(view, event, 'move'));
    bubble.addEventListener('pointerdown', (event) => drag(view, event, 'move'));
    grip.addEventListener('pointerdown', (event) => drag(view, event, 'resize'));
    handle.addEventListener('keydown', (event) => onHandleKey(view, event));
    grip.addEventListener('keydown', (event) => onGripKey(view, event));
    handle.addEventListener('click', () => { if (!view.dragged) edit(view); view.dragged = false; });
    bubble.addEventListener('click', () => { if (!view.dragged) setFolded(view, false); view.dragged = false; });
    bubble.addEventListener('keydown', (event) => { if (arrows[event.key]) onHandleKey(view, event); });
    copy.addEventListener('click', () => copyNote(view));
    twin.addEventListener('click', () => duplicate(view));
    colorButton.addEventListener('click', () => toggleColors(view));
    colors.addEventListener('click', (event) => { const swatch = event.target.closest('.swatch'); if (swatch) setColor(view, swatch.dataset.color, true); });
    colors.addEventListener('keydown', (event) => onColorsKey(view, event));
    fold.addEventListener('click', () => setFolded(view, true));
    remove.addEventListener('click', () => deleteNote(view));
    // The text shown: a box ticks, a link opens, a click elsewhere writes there (not after selecting some of it).
    body.addEventListener('click', (event) => {
      if (view.editing || event.target.closest('.link')) return;
      const box = event.target.closest('.check');
      if (box) { tick(view, box); return; }
      const selection = typeof shadow.getSelection === 'function' ? shadow.getSelection() : document.getSelection();
      if (selection && !selection.isCollapsed && String(selection).trim()) return;
      edit(view, caretAt(view, event));
    });
    display.addEventListener('dragstart', (event) => event.preventDefault());
    textarea.addEventListener('input', () => {
      if (textarea.value.trim()) view.fresh = false;
      fit(view);
      clearTimeout(view.textTimer);
      view.textTimer = setTimeout(() => saveText(view), TEXT_SAVE_MILLISECONDS);
    });
    // (the window losing the focus keeps it being written: back to it, it still is)
    textarea.addEventListener('blur', () => { if (document.hasFocus()) stopEditing(view); else saveText(view); });
    textarea.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      saveText(view);
      handle.focus();
    });
  }

  // ---------------------------------------------------------------- placing the notes as the page changes
  // Elements stuck to (counted: notes may share one) are watched for size; their text read once until the page changes.
  const stuckTo = new Map();
  let textCache = new WeakMap();
  const textFor = (element) => {
    if (!textCache.has(element)) textCache.set(element, placement.textOf(element));
    return textCache.get(element);
  };
  function anchorTo(view, element, selector) {
    if (view.anchorElement === element) { view.anchorSelector = selector; return; }
    const before = view.anchorElement;
    if (before) {
      const count = (stuckTo.get(before) || 1) - 1;
      if (count) stuckTo.set(before, count);
      else { stuckTo.delete(before); if (resizes) resizes.unobserve(before); }
    }
    view.anchorElement = element;
    view.anchorSelector = selector;
    view.scroller = element ? scrollerOf(element) : null;
    if (element) {
      stuckTo.set(element, (stuckTo.get(element) || 0) + 1);
      if (resizes) resizes.observe(element);
    }
  }
  // The box around `element` that scrolls it, short of the page itself (a chat's list, an app's main pane), or null.
  function scrollerOf(element) {
    for (let node = element.parentElement; node && node !== document.body && node !== root; node = node.parentElement) {
      if (/(auto|scroll|hidden)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1) return node;
    }
    return null;
  }
  function anchorOf(view) {
    const saved = view.note.anchor;
    if (!saved) { if (view.anchorElement) anchorTo(view, null, ''); return null; }
    if (view.anchorElement && view.anchorElement.isConnected && view.anchorSelector === saved.selector) return view.anchorElement;
    let element = null;
    try { element = document.querySelector(saved.selector); } catch {}
    if (element === host) element = null;
    anchorTo(view, element, saved.selector);
    return element;
  }
  // Whether the page is dark (its background, else its root's): the paper is toned down a little and edged in light there.
  function pageIsDark() {
    for (const element of [document.body, root]) {
      if (!element) continue;
      const match = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?/.exec(getComputedStyle(element).backgroundColor || '');
      const alpha = match && match[4] !== undefined ? parseFloat(match[4]) / (match[4].endsWith('%') ? 100 : 1) : 1;
      if (!match || alpha < 0.5) continue;
      return (0.2126 * match[1] + 0.7152 * match[2] + 0.0722 * match[3]) / 255 < 0.4;
    }
    return false;
  }
  const shade = () => { if (views.size) layer.classList.toggle('dusk', pageIsDark()); };
  let frame = 0;
  const schedule = () => { if (!frame && views.size && document.visibilityState !== 'hidden') frame = requestAnimationFrame(layout); };
  // Every note where it goes now: everything read first, then written (one reflow for them all).
  function layout() {
    frame = 0;
    attach();
    const hostBox = host.getBoundingClientRect(), page = pageSize(), plans = [];
    for (const view of views.values()) {
      if (view.dragging || view.placeTimer) { plans.push({ view }); continue; }
      const element = anchorOf(view);
      let anchor = null, away = false;
      if (element) {
        const box = element.getBoundingClientRect();
        if (box.width || box.height) {
          anchor = { left: box.left - hostBox.left, top: box.top - hostBox.top, width: box.width, height: box.height, text: textFor(element) };
          if (view.scroller) {
            const clip = view.scroller.getBoundingClientRect(), top = box.top + Math.min(view.note.anchor.y, box.height);
            away = top < clip.top - 4 || top > clip.bottom - 4;
          }
        }
      }
      const grown = !view.note.sized && !view.note.collapsed ? view.element.offsetHeight : 0;
      plans.push({ view, at: placement.place(grown ? { ...view.note, height: grown } : view.note, { width: page.width, height: page.height, anchor }), away });
    }
    for (const { view, at, away } of plans) {
      if (at) { view.x = at.x; view.y = at.y; view.element.classList.toggle('away', away); }
      position(view, page.width);
    }
  }
  let resizes = null, mutations = null, mutationTimer = 0;
  const onMutation = (records) => {
    if (records.some((record) => record.target === root)) {
      attach();
      if (document.body && mutations) mutations.observe(document.body, { childList: true, subtree: true });
    }
    if (mutationTimer) return;
    mutationTimer = setTimeout(() => { mutationTimer = 0; textCache = new WeakMap(); shade(); schedule(); }, MUTATION_MILLISECONDS);
  };
  const onScroll = (event) => { if (event.target !== document) schedule(); };
  const onVisibility = () => { if (document.visibilityState === 'visible') schedule(); else flushAll(); };
  const flushAll = () => { for (const view of views.values()) { saveText(view); if (view.placeTimer) savePlace(view); } };
  // The page goes: a new note still empty goes with it (as when it is left), the others' last changes kept.
  const onPageHide = () => {
    for (const view of [...views.values()]) if (view.fresh && !view.textarea.value.trim()) discard(view);
    flushAll();
  };
  // Watching the page (only while it has notes).
  function watch() {
    if (resizes || mutations || !views.size) return;
    if (typeof ResizeObserver === 'function') {
      resizes = new ResizeObserver(schedule);
      resizes.observe(root);
      if (document.body) resizes.observe(document.body);
      for (const element of stuckTo.keys()) resizes.observe(element);
    }
    if (typeof MutationObserver === 'function') {
      mutations = new MutationObserver(onMutation);
      mutations.observe(root, { childList: true });
      if (document.body) mutations.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('load', schedule);
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule, () => {});
    shade();
    schedule();
  }
  function unwatch() {
    if (resizes) resizes.disconnect();
    if (mutations) mutations.disconnect();
    resizes = mutations = null;
    clearTimeout(mutationTimer);
    mutationTimer = 0;
    window.removeEventListener('resize', schedule);
    window.removeEventListener('load', schedule);
    document.removeEventListener('scroll', onScroll, { capture: true });
    document.removeEventListener('visibilitychange', onVisibility);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }

  // ---------------------------------------------------------------- the toast
  // What the background answers when it couldn't keep a change (storage full, or a write refused): said, the note left as it is
  // on the page (its text can still be copied).
  function sayIfFailed(answer) {
    if (answer && answer.failed && texts) showToast(answer.quota ? texts.storageFull : texts.saveFailed);
    return answer;
  }
  let toastTimer = 0;
  function showToast(text, action, onAction) {
    clearTimeout(toastTimer);
    toast.replaceChildren(document.createTextNode(text));
    if (action) {
      const undo = button('ui-toast-action', 'sticky-notes-undo', '');
      undo.textContent = action;
      undo.addEventListener('click', () => { hideToast(); onAction(); });
      toast.append(undo);
    }
    toast.hidden = false;
    attach();
    toastTimer = setTimeout(hideToast, TOAST_MILLISECONDS);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    toast.hidden = true;
    toast.replaceChildren();
  }

  // ---------------------------------------------------------------- a new note
  // Where the page was right-clicked last (highlight-hook.js keeps it), when that was just now.
  function menuPoint() {
    const hook = window.__tabazingHighlightHook, point = hook && hook.lastMenu;
    return point && Date.now() - point.t < MENU_POINT_MILLISECONDS && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
  }
  // A new note: empty, to write in (`fromMenu`: where the page was right-clicked), or a copy of one (`copy`: its text,
  // colour and size, a little further down from it).
  async function create(fromMenu, copy = null) {
    await loading;
    if (!texts) return;
    if (views.size >= NOTES_MAX) { showToast(texts.full); return; }
    if (hidden) { hidden = false; hideToast(); } // (adding one shows the page's notes again: the others come back with it)
    const hostBox = host.getBoundingClientRect(), page = pageSize(), rtl = layer.dir === 'rtl';
    const size = copy ? placement.sizeOf({ ...copy, collapsed: false }, page.width) : { width: Math.min(SIZES.width, page.width - 2 * SIZES.margin), height: SIZES.height };
    const point = fromMenu ? menuPoint() : null;
    const margin = 24;
    let x = copy ? copy.x + (rtl ? -CASCADE : CASCADE) : (point ? point.x : rtl ? margin : page.width - size.width - margin) - hostBox.left;
    let y = copy ? copy.y + CASCADE : (point ? point.y : margin) - hostBox.top;
    // (not right over another one: each one more down and towards the middle)
    for (let tries = 0; tries < 12 && [...views.values()].some((other) => Math.abs(other.x - x) < 12 && Math.abs(other.y - y) < 12); tries++) {
      y += CASCADE;
      x += rtl ? CASCADE : -CASCADE;
    }
    x = clamp(x, 0, page.width - size.width);
    y = clamp(y, 0, page.height - size.height);
    const note = {
      id: newId(), text: copy ? copy.text : '', color: copy ? copy.color : lastColor, x: Math.round(x), y: Math.round(y), width: size.width, height: size.height,
      viewportWidth: page.width, anchor: null, collapsed: false, sized: copy ? copy.sized : false, z: topOrder() + 1, edited: Date.now(),
    };
    const view = mount(note, !note.text.trim(), true);
    view.note.anchor = anchorHere(view);
    view.pending = true;
    view.ready = ask({ action: 'add', item: view.note }).then((answer) => {
      view.pending = false;
      if (answer && answer.item) return;
      if (answer && answer.failed) { sayIfFailed(answer); if (view.textarea.value.trim()) return; }
      unmount(view);
      if (answer && answer.full) showToast(texts.full);
    }, () => { view.pending = false; });
    if (copy) view.handle.focus({ preventScroll: true });
    else edit(view);
  }
  // Ctrl+D on a note's band, or its button: a copy of it, a little further down.
  function duplicate(view) {
    saveText(view);
    return create(false, { ...view.note, x: view.x, y: view.y, text: view.textarea.value });
  }

  // ---------------------------------------------------------------- the page's notes put away, and shown again
  // The page tool (Ctrl+Alt+Shift+P): the notes put away, kept so for the page until shown again (this, or the toast's Show).
  async function toggle() {
    await loading;
    if (!texts) return;
    if (hidden) { await showAgain(true); return; }
    if (!views.size) { showToast(texts.none); return; }
    flushAll();
    const answer = await ask({ action: 'hide', hidden: true }).catch(() => null);
    if (!answer || answer.hidden !== true) return;
    hidden = true;
    for (const view of [...views.values()]) unmount(view, true);
    showToast(texts.hidden, texts.show, () => showAgain(true));
  }
  async function showAgain(animate) {
    hideToast();
    await ask({ action: 'hide', hidden: false }).catch(() => null);
    hidden = false;
    popIn = animate;
    await loadState();
  }

  // ---------------------------------------------------------------- the page's notes, as kept
  // What the background keeps now: new notes shown, gone ones taken off, the others updated, except what is being changed
  // here (being typed, dragged, or not saved yet). Notes put away: none shown.
  function sync(items) {
    const shown = hidden ? [] : items;
    const ids = new Set(shown.map((item) => item.id));
    for (const view of [...views.values()]) if (!ids.has(view.id) && !view.pending) unmount(view);
    for (const item of shown) {
      const view = views.get(item.id);
      if (!view) { mount(item, false, popIn); continue; }
      const busy = view.dragging || view.placeTimer || view.sizeTimer || view.saving > 0;
      const typing = view.textTimer || view.textarea.matches(':focus');
      view.note = {
        ...item,
        ...(busy && {
          x: view.note.x, y: view.note.y, width: view.note.width, height: view.note.height, viewportWidth: view.note.viewportWidth, anchor: view.note.anchor, color: view.note.color,
          collapsed: view.note.collapsed, sized: view.note.sized, z: view.note.z,
        }),
        ...(typing && { text: view.note.text, edited: view.note.edited }),
      };
      if (!typing && view.textarea.value !== item.text) view.textarea.value = item.text;
      if (item.text.trim()) view.fresh = false;
      paint(view);
      fit(view);
    }
    popIn = false;
    schedule();
  }
  let loading = null;
  function loadState() {
    loading = ask({ action: 'state' }).then((answer) => {
      if (!answer || !Array.isArray(answer.items) || !answer.texts) return;
      texts = answer.texts;
      layer.dir = answer.dir === 'rtl' ? 'rtl' : 'ltr';
      if (answer.lang) layer.lang = answer.lang;
      hidden = answer.hidden === true;
      sync(answer.items);
      if (typeof answer.focus === 'string') Promise.resolve().then(() => reveal(answer.focus));
    }).catch(() => {});
    return loading;
  }
  let refreshTimer = 0;
  const refreshSoon = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(loadState, 150); };
  function onStorage(changes, area) {
    if (area === 'local' && changes.stickyNotes) refreshSoon();
  }
  // What the background asks: draw again (the tab went to another page, or its notes changed elsewhere), add a note, put
  // the notes away or show them again, go to a note. The answer (true) says this copy is here and listening.
  function onMessage(message, sender, respond) {
    if (!message || message.type !== STICKY || !sender || sender.id !== chrome.runtime.id) return;
    respond(true);
    run(message.action, message);
  }
  function run(action, message = {}) {
    if (action === 'refresh') return loadState();
    if (action === 'add') return create(message.from === 'menu');
    if (action === 'toggle') return toggle();
    if (action === 'reveal' && typeof message.id === 'string') return reveal(message.id);
    return null;
  }

  window.addEventListener('pagehide', onPageHide);
  chrome.storage.onChanged.addListener(onStorage);
  chrome.runtime.onMessage.addListener(onMessage);
  function stop() {
    unwatch();
    clearTimeout(refreshTimer);
    hideToast();
    window.removeEventListener('pagehide', onPageHide);
    try { chrome.storage.onChanged.removeListener(onStorage); chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    for (const view of [...views.values()]) unmount(view);
    host.remove();
    if (window.__tabazingStickyNotes === api) delete window.__tabazingStickyNotes;
  }
  const api = { alive, stop, run };
  window.__tabazingStickyNotes = api;
  loadState();
})();
