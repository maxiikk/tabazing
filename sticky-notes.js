// Sticky notes on web pages (classic content script, no imports): the page's notes, drawn over it where they were put, to
// write in, move (drag the top band, or arrow keys on it), resize (the corner, or arrow keys on it), recolour, fold into a
// bubble and delete (with Undo). Never declared in the manifest: the background injects it into a page's top frame only
// when the page has notes (as it finishes loading) or one is being added (the Sticky note page tool: its shortcut, the
// right-click menu, the switcher), right after stickyPlacement() (utils/sticky-notes.js) has set
// window.__tabazingStickyPlacement, which says where each note goes back to as the page changes size or content.
//
// The page is untrusted: everything is in a closed shadow root (the page can't reach in or restyle it), its keys go no
// further than the notes (the page's own shortcuts don't hear what is typed in them), and every change is asked of the
// background, which keeps the notes of the page its tab shows (it knows the address; this never says which).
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
  const placement = window.__tabazingStickyPlacement;
  if (!placement) return;
  const { SIZES } = placement;

  const NOTES_MAX = 50; // keep in sync with LIMITS.STICKY_NOTES_PER_PAGE_MAX
  // Each colour's paper, its top band and its swatch (keep the names in sync with STICKY_COLORS in utils/sticky-notes.js).
  const PAPERS = {
    yellow: ['#fff7b8', '#ffec80', '#ffd60a'], pink: ['#ffdeeb', '#ffc4dc', '#ff6fae'], blue: ['#dcecff', '#c2ddff', '#4d9dff'],
    green: ['#ddf6d4', '#c3ecb6', '#3fbf5a'], purple: ['#ece3ff', '#dacbff', '#9a6cff'], orange: ['#ffe6cf', '#ffd1a6', '#ff9a3c'],
    grey: ['#f0f0f3', '#e0e0e6', '#9a9aa3'],
  };
  const COLORS = Object.keys(PAPERS);
  const STEP = 10, BIG_STEP = 50; // pixels an arrow key moves or resizes a note by (with Shift)
  const CASCADE = 28; // how far a new note goes from one where it would have been
  const MENU_POINT_MILLISECONDS = 15000; // a right-click that long ago still says where a note from the menu goes
  const TEXT_SAVE_MILLISECONDS = 500;
  const PLACE_SAVE_MILLISECONDS = 400;
  const MUTATION_MILLISECONDS = 100;
  const TOAST_MILLISECONDS = 6000;
  const ICONS = {
    grip: '<path d="M6 4.5h.01M10 4.5h.01M6 8h.01M10 8h.01M6 11.5h.01M10 11.5h.01" stroke-width="2.2"/>',
    palette: '<path d="M8 2.5a5.5 5.5 0 1 0 0 11c.9 0 1.3-.6 1.1-1.3-.3-.9.3-1.7 1.2-1.7h1.4a1.8 1.8 0 0 0 1.8-1.8A5.9 5.9 0 0 0 8 2.5z"/><path d="M5 7.2h.01M6.8 5h.01M9.6 5h.01" stroke-width="2"/>',
    fold: '<path d="M4 8h8"/>',
    trash: '<path d="M2.8 4.2h10.4M6.2 4.2V2.8h3.6v1.4M4.2 4.2l.7 9h6.2l.7-9M6.7 6.6v4.4M9.3 6.6v4.4"/>',
    note: '<path d="M3 2.5h10v7l-4 4H3z"/><path d="M9 13.5v-4h4M5.5 5.5h5M5.5 7.5h3"/>',
    resize: '<path d="M13 7l-6 6M13 11l-2 2"/>',
  };
  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .layer { position: absolute; top: 0; left: 0; width: 0; height: 0; contain: layout style; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #2a2614; -webkit-font-smoothing: antialiased; }
    svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; flex: none; pointer-events: none; }
    button { font: inherit; color: inherit; margin: 0; padding: 0; border: 0; background: transparent; }
    button:focus-visible { outline: 2px solid #1a5fd6; outline-offset: 1px; }
    .note { position: absolute; top: 0; left: 0; pointer-events: auto; display: flex; flex-direction: column; border-radius: 10px; background: var(--paper); color: #2a2614;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.07), 0 1px 2px rgba(0, 0, 0, 0.08), 0 12px 28px -8px rgba(0, 0, 0, 0.28); animation: stick 0.2s cubic-bezier(0.2, 0.9, 0.3, 1.25);
      transition: box-shadow 0.15s, scale 0.15s; }
    .note:focus-within { box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.1), 0 2px 4px rgba(0, 0, 0, 0.08), 0 18px 40px -10px rgba(0, 0, 0, 0.34); }
    .note.dragging { scale: 1.02; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.1), 0 4px 8px rgba(0, 0, 0, 0.1), 0 26px 52px -12px rgba(0, 0, 0, 0.4); }
    .note.dragging, .note.dragging * { cursor: grabbing !important; }
    .note.away { visibility: hidden; }
    @keyframes stick { from { opacity: 0; scale: 0.92; } }
    @keyframes rise { from { opacity: 0; transform: translate(-50%, 6px); } }
    @media (prefers-reduced-motion: reduce) { .note, .toast { animation: none !important; transition: none !important; } }
    @media print { .layer, .toast { display: none !important; } }
    .head { flex: none; display: flex; align-items: center; gap: 2px; height: 32px; padding: 0 4px; border-radius: 10px 10px 0 0; background: var(--band); cursor: grab; touch-action: none; user-select: none; }
    .handle { flex: 1; align-self: stretch; min-width: 0; margin: 3px 0; border-radius: 7px; display: flex; align-items: center; justify-content: center; cursor: inherit; opacity: 0.42; }
    .handle:hover, .handle:focus-visible { opacity: 0.85; }
    .tool { flex: none; width: 26px; height: 26px; border-radius: 7px; display: grid; place-items: center; cursor: pointer; opacity: 0.62; transition: opacity 0.12s, background-color 0.12s; }
    .tool:hover, .tool:focus-visible, .tool[aria-expanded="true"] { opacity: 1; background: rgba(0, 0, 0, 0.08); }
    .tool.danger:hover { color: #b3261e; background: rgba(179, 38, 30, 0.12); }
    @media (hover: hover) { .note:not(:hover):not(:focus-within) .tool { opacity: 0; } }
    .colors { flex: none; display: flex; flex-wrap: wrap; gap: 7px; padding: 9px 12px 3px; }
    .colors[hidden] { display: none; }
    .swatch { width: 20px; height: 20px; border-radius: 50%; background: var(--swatch); box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18); cursor: pointer; transition: transform 0.12s; }
    .swatch:hover { transform: scale(1.15); }
    .swatch[aria-checked="true"] { box-shadow: 0 0 0 2px var(--paper), 0 0 0 4px rgba(42, 38, 20, 0.55); }
    textarea { flex: 1; min-height: 0; width: 100%; display: block; margin: 0; border: 0; outline: none; resize: none; padding: 8px 14px 16px; background: transparent; color: inherit;
      font: inherit; overflow: auto; overflow-wrap: anywhere; scrollbar-width: thin; scrollbar-color: rgba(0, 0, 0, 0.22) transparent; }
    textarea::placeholder { color: inherit; opacity: 0.45; }
    /* (placed by coordinates, in any language: it grows the note right and down) */
    .grip { position: absolute; right: 0; bottom: 0; width: 20px; height: 20px; display: grid; place-items: center; border-radius: 0 0 10px 0; cursor: nwse-resize; touch-action: none; opacity: 0.4; }
    .grip:hover, .grip:focus-visible { opacity: 0.9; }
    .bubble { display: none; width: 100%; height: 100%; border-radius: 50%; place-items: center; cursor: pointer; touch-action: none; }
    .note.folded { border-radius: 50%; }
    .note.folded > :not(.bubble) { display: none; }
    .note.folded .bubble { display: grid; }
    .bubble svg { width: 18px; height: 18px; }
    .toast { position: fixed; z-index: 1; bottom: 24px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 14px; max-width: calc(100vw - 32px);
      padding: 10px 10px 10px 16px; border-radius: 12px; background: rgba(27, 29, 37, 0.97); color: #f3f4f8; font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.3); animation: rise 0.16s ease-out; pointer-events: auto; }
    .toast[hidden] { display: none; }
    .toast button { font-weight: 600; font-size: 12px; padding: 6px 12px; border-radius: 8px; color: #8ab4ff; cursor: pointer; }
    .toast button:hover { background: rgba(138, 180, 255, 0.14); }
    .toast button:focus-visible { outline-color: #8ab4ff; }
  `;

  let texts = null;
  const views = new Map(); // id -> a note shown: { note, element, … }
  let lastColor = COLORS[0];
  let raised = 0; // the z-index of the note brought forward last
  const ask = (message) => (alive() ? chrome.runtime.sendMessage({ type: STICKY, ...message }) : Promise.reject(new Error('gone')));
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
  const root = document.documentElement;
  const pageSize = () => ({ width: root.clientWidth || window.innerWidth, height: Math.max(root.scrollHeight, root.clientHeight) });

  // ---------------------------------------------------------------- the shadow root
  const host = document.createElement('windowful-sticky-notes');
  host.setAttribute('style', 'position:absolute!important;top:0!important;left:0!important;width:0!important;height:0!important;margin:0!important;padding:0!important;border:0!important;'
    + 'display:block!important;z-index:2147483645!important;overflow:visible!important;transform:none!important;filter:none!important;contain:none!important;');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STYLE;
  const layer = document.createElement('div');
  layer.className = 'layer';
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.hidden = true;
  toast.dataset.testid = 'sticky-notes-toast';
  toast.setAttribute('role', 'status');
  shadow.append(style, layer, toast);
  const attach = () => { if (!host.isConnected && root) root.append(host); };
  // What is typed in a note is the note's: the page's own shortcuts (a letter that searches, a key that pages) don't hear it.
  for (const type of ['keydown', 'keyup', 'keypress', 'copy', 'cut', 'paste', 'input', 'beforeinput', 'wheel']) {
    shadow.addEventListener(type, (event) => { if (type !== 'wheel' || event.target.closest('textarea')) event.stopPropagation(); });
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

  // ---------------------------------------------------------------- a note on the page
  const sizeOf = (view, width = pageSize().width) => placement.sizeOf(view.note, width);
  function paint(view) {
    const [paper, band] = PAPERS[view.note.color] || PAPERS.yellow;
    view.element.style.setProperty('--paper', paper);
    view.element.style.setProperty('--band', band);
    view.element.classList.toggle('folded', view.note.collapsed);
    view.bubble.setAttribute('aria-expanded', 'false');
    const first = view.note.text.trim().split('\n')[0].slice(0, 80);
    view.bubble.title = first || texts.note;
    view.bubble.setAttribute('aria-label', first ? `${texts.expand}: ${first}` : texts.expand);
    for (const swatch of view.colors.children) {
      const checked = swatch.dataset.color === view.note.color;
      swatch.setAttribute('aria-checked', String(checked));
      swatch.tabIndex = checked ? 0 : -1;
    }
  }
  // Where it is now, written only when it changed (`view.x`/`view.y`: in the page's coordinates, from its top-left corner;
  // `width`: the page's, read before anything was written).
  function position(view, width) {
    const size = sizeOf(view, width);
    const translate = `${Math.round(view.x)}px ${Math.round(view.y)}px`;
    if (view.written.translate !== translate) { view.element.style.translate = translate; view.written.translate = translate; }
    if (view.written.width !== size.width) { view.element.style.width = size.width + 'px'; view.written.width = size.width; }
    if (view.written.height !== size.height) { view.element.style.height = size.height + 'px'; view.written.height = size.height; }
  }
  function mount(note, fresh = false) {
    const element = make('div', 'note', 'sticky-note');
    element.setAttribute('role', 'group');
    element.setAttribute('aria-label', texts.note);
    element.dataset.id = note.id;
    const head = make('div', 'head', 'sticky-note-head');
    const handle = button('handle', 'sticky-note-handle', texts.move, 'grip');
    handle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Enter Delete');
    const colorButton = button('tool', 'sticky-note-color-button', texts.color, 'palette');
    colorButton.setAttribute('aria-expanded', 'false');
    const fold = button('tool', 'sticky-note-fold', texts.collapse, 'fold');
    const remove = button('tool danger', 'sticky-note-delete', texts.remove, 'trash');
    head.append(handle, colorButton, fold, remove);
    const colors = make('div', 'colors', 'sticky-note-colors');
    colors.setAttribute('role', 'radiogroup');
    colors.setAttribute('aria-label', texts.color);
    colors.hidden = true;
    for (const color of COLORS) {
      const swatch = button('swatch', 'sticky-note-color', texts.colors[color] || color);
      swatch.setAttribute('role', 'radio');
      swatch.dataset.color = color;
      swatch.style.setProperty('--swatch', PAPERS[color][2]);
      colors.append(swatch);
    }
    const textarea = make('textarea', '', 'sticky-note-text');
    textarea.value = note.text;
    textarea.placeholder = texts.placeholder;
    textarea.setAttribute('aria-label', texts.note);
    textarea.dir = 'auto';
    textarea.spellcheck = true;
    textarea.maxLength = 10000; // keep in sync with LIMITS.STICKY_TEXT_MAX
    const grip = button('grip', 'sticky-note-resize', texts.resize, 'resize');
    const bubble = button('bubble', 'sticky-note-bubble', '', 'note');
    element.append(head, colors, textarea, grip, bubble);
    const view = {
      id: note.id, note, element, handle, colorButton, fold, colors, textarea, bubble, x: note.x, y: note.y, written: {}, fresh, pending: false, ready: Promise.resolve(),
      anchorElement: null, anchorSelector: '', scroller: null, dragging: false, dragged: false, placeTimer: 0, sizeTimer: 0, textTimer: 0, saving: 0, removed: false,
    };
    views.set(note.id, view);
    paint(view);
    position(view);
    wire(view, head, remove, grip);
    layer.append(element);
    attach();
    watch();
    return view;
  }
  function unmount(view) {
    view.removed = true;
    clearTimeout(view.placeTimer);
    clearTimeout(view.sizeTimer);
    clearTimeout(view.textTimer);
    anchorTo(view, null, '');
    view.element.remove();
    views.delete(view.id);
    if (!views.size) unwatch();
  }

  // ---------------------------------------------------------------- what is kept
  // A change to a note, once the background has it (a new one: once it was added).
  function save(view, change) {
    view.note = { ...view.note, ...change };
    view.saving++;
    view.ready = view.ready.then(() => (view.removed ? null : ask({ action: 'update', id: view.id, change }))).catch(() => {}).then(() => { view.saving--; });
    return view.ready;
  }
  function saveText(view) {
    clearTimeout(view.textTimer);
    view.textTimer = 0;
    if (view.textarea.value !== view.note.text) save(view, { text: view.textarea.value });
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
    unmount(view);
    await view.ready;
    const answer = await ask({ action: 'remove', ids: [view.id] }).catch(() => null);
    const removed = answer && Array.isArray(answer.removed) ? answer.removed : [];
    if (next) next.handle.focus({ preventScroll: true });
    if (removed.length) showToast(texts.removed, texts.undo, () => ask({ action: 'restore', items: removed }).then(loadState, () => {}));
  }

  // ---------------------------------------------------------------- moving, resizing, typing
  function raise(view) {
    if (view.element.style.zIndex !== String(raised)) view.element.style.zIndex = String(++raised);
  }
  // Dragged by a pointer: the note (`mode` 'move') or its size ('resize'). A press that doesn't move is a click.
  function drag(view, event, mode) {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    raise(view);
    view.dragged = false;
    const target = event.currentTarget;
    try { target.setPointerCapture(event.pointerId); } catch {}
    const page = pageSize(), size = sizeOf(view, page.width);
    const start = { x: event.clientX, y: event.clientY, left: view.x, top: view.y, width: size.width, height: size.height };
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
        };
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
      else save(view, { width: view.note.width, height: view.note.height });
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onEnd);
    target.addEventListener('pointercancel', onEnd);
  }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  function onHandleKey(view, event) {
    const arrow = arrows[event.key];
    if (arrow && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const step = event.shiftKey ? BIG_STEP : STEP, page = pageSize(), size = sizeOf(view, page.width);
      view.x = clamp(view.x + arrow[0] * step, 0, page.width - size.width);
      view.y = clamp(view.y + arrow[1] * step, 0, page.height - size.height);
      position(view, page.width);
      view.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      placeSoon(view);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      view.textarea.focus();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteNote(view);
    }
  }
  function onGripKey(view, event) {
    const arrow = arrows[event.key];
    if (!arrow || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const step = event.shiftKey ? BIG_STEP : STEP, page = pageSize(), size = sizeOf(view, page.width);
    const width = clamp(size.width + arrow[0] * step, SIZES.minimumWidth, Math.min(SIZES.maximumWidth, page.width - view.x));
    const height = clamp(size.height + arrow[1] * step, SIZES.minimumHeight, SIZES.maximumHeight);
    view.note = { ...view.note, width, height };
    position(view, page.width);
    clearTimeout(view.sizeTimer);
    view.sizeTimer = setTimeout(() => { view.sizeTimer = 0; save(view, { width, height }); }, PLACE_SAVE_MILLISECONDS);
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
    paint(view);
    schedule();
    if (collapsed) view.bubble.focus();
    else view.textarea.focus();
  }
  function wire(view, head, remove, grip) {
    const { element, handle, textarea, colors, colorButton, fold, bubble } = view;
    element.addEventListener('focusin', () => raise(view));
    element.addEventListener('pointerdown', () => raise(view));
    // (a press on what can't take focus keeps it where it is: a new empty note isn't left, and so gone, by a click on it)
    element.addEventListener('mousedown', (event) => { if (!event.target.closest('textarea, button')) event.preventDefault(); });
    element.addEventListener('focusout', (event) => {
      if (element.contains(event.relatedTarget)) return;
      if (!colors.hidden) toggleColors(view, false);
      if (!view.fresh) return;
      setTimeout(() => { if (view.fresh && !view.removed && !element.matches(':focus-within') && !textarea.value.trim()) discard(view); }, 0);
    });
    head.addEventListener('pointerdown', (event) => { if (!event.target.closest('.tool')) drag(view, event, 'move'); });
    bubble.addEventListener('pointerdown', (event) => drag(view, event, 'move'));
    grip.addEventListener('pointerdown', (event) => drag(view, event, 'resize'));
    handle.addEventListener('keydown', (event) => onHandleKey(view, event));
    grip.addEventListener('keydown', (event) => onGripKey(view, event));
    handle.addEventListener('click', () => { if (!view.dragged) textarea.focus(); view.dragged = false; });
    bubble.addEventListener('click', () => { if (!view.dragged) setFolded(view, false); view.dragged = false; });
    bubble.addEventListener('keydown', (event) => { if (arrows[event.key]) onHandleKey(view, event); });
    colorButton.addEventListener('click', () => toggleColors(view));
    colors.addEventListener('click', (event) => { const swatch = event.target.closest('.swatch'); if (swatch) setColor(view, swatch.dataset.color, true); });
    colors.addEventListener('keydown', (event) => onColorsKey(view, event));
    fold.addEventListener('click', () => setFolded(view, true));
    remove.addEventListener('click', () => deleteNote(view));
    textarea.addEventListener('input', () => {
      if (textarea.value.trim()) view.fresh = false;
      clearTimeout(view.textTimer);
      view.textTimer = setTimeout(() => saveText(view), TEXT_SAVE_MILLISECONDS);
    });
    textarea.addEventListener('blur', () => saveText(view));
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
      plans.push({ view, at: placement.place(view.note, { width: page.width, height: page.height, anchor }), away });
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
    mutationTimer = setTimeout(() => { mutationTimer = 0; textCache = new WeakMap(); schedule(); }, MUTATION_MILLISECONDS);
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
    if (resizes || !views.size) return;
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
  let toastTimer = 0;
  function showToast(text, action, onAction) {
    clearTimeout(toastTimer);
    toast.replaceChildren(document.createTextNode(text));
    if (action) {
      const undo = button('', 'sticky-notes-undo', '');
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
  async function create(fromMenu) {
    await loading;
    if (!texts) return;
    if (views.size >= NOTES_MAX) { showToast(texts.full); return; }
    const hostBox = host.getBoundingClientRect(), page = pageSize(), rtl = layer.dir === 'rtl';
    const size = { width: Math.min(SIZES.width, page.width - 2 * SIZES.margin), height: SIZES.height };
    const point = fromMenu ? menuPoint() : null;
    const margin = 24;
    let x = (point ? point.x : rtl ? margin : page.width - size.width - margin) - hostBox.left;
    let y = (point ? point.y : margin) - hostBox.top;
    // (not right over another one: each one more down and towards the middle)
    for (let tries = 0; tries < 12 && [...views.values()].some((other) => Math.abs(other.x - x) < 12 && Math.abs(other.y - y) < 12); tries++) {
      y += CASCADE;
      x += rtl ? CASCADE : -CASCADE;
    }
    x = clamp(x, 0, page.width - size.width);
    y = clamp(y, 0, page.height - size.height);
    const note = { id: newId(), text: '', color: lastColor, x: Math.round(x), y: Math.round(y), width: size.width, height: size.height, viewportWidth: page.width, anchor: null, collapsed: false };
    const view = mount(note, true);
    raise(view);
    view.note.anchor = anchorHere(view);
    view.pending = true;
    view.ready = ask({ action: 'add', item: view.note }).then((answer) => {
      view.pending = false;
      if (answer && answer.item) return;
      unmount(view);
      if (answer && answer.full) showToast(texts.full);
    }, () => { view.pending = false; });
    view.textarea.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- the page's notes, as kept
  // What the background keeps now: new notes shown, gone ones taken off, the others updated, except what is being changed
  // here (being typed, dragged, or not saved yet).
  function sync(items) {
    const ids = new Set(items.map((item) => item.id));
    for (const view of [...views.values()]) if (!ids.has(view.id) && !view.pending) unmount(view);
    for (const item of items) {
      const view = views.get(item.id);
      if (!view) { mount(item); continue; }
      const busy = view.dragging || view.placeTimer || view.sizeTimer || view.saving > 0;
      const typing = view.textTimer || view.textarea.matches(':focus');
      view.note = {
        ...item,
        ...(busy && { x: view.note.x, y: view.note.y, width: view.note.width, height: view.note.height, viewportWidth: view.note.viewportWidth, anchor: view.note.anchor, color: view.note.color, collapsed: view.note.collapsed }),
        ...(typing && { text: view.note.text }),
      };
      if (!typing && view.textarea.value !== item.text) view.textarea.value = item.text;
      if (item.text.trim()) view.fresh = false;
      paint(view);
    }
    schedule();
  }
  let loading = null;
  function loadState() {
    loading = ask({ action: 'state' }).then((answer) => {
      if (!answer || !Array.isArray(answer.items) || !answer.texts) return;
      texts = answer.texts;
      layer.dir = answer.dir === 'rtl' ? 'rtl' : 'ltr';
      if (answer.lang) layer.lang = answer.lang;
      sync(answer.items);
    }).catch(() => {});
    return loading;
  }
  let refreshTimer = 0;
  const refreshSoon = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(loadState, 150); };
  function onStorage(changes, area) {
    if (area === 'local' && changes.stickyNotes) refreshSoon();
  }
  // What the background asks: draw again (the tab went to another page, or its notes changed elsewhere), or add a note.
  // The answer (true) says this copy is here and listening.
  function onMessage(message, sender, respond) {
    if (!message || message.type !== STICKY || !sender || sender.id !== chrome.runtime.id) return;
    respond(true);
    run(message.action, message);
  }
  function run(action, message = {}) {
    if (action === 'refresh') return loadState();
    if (action === 'add') return create(message.from === 'menu');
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
