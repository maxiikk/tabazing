// Puts a snippet into a page's field (classic script, can't use imports): background.js injects it into the frame when
// one is wanted (an abbreviation typed, the "Insert a snippet" shortcut, the right-click menu, the command palette) and
// calls run(job) or picker(job). It asks for the fill-ins in a small form first, reads the clipboard and the selection
// for their placeholders, and inserts the text as typing would (execCommand insertText: the page's own scripts, React
// and the like, see an ordinary input, and Undo takes it back), else straight into the field with an input event.
// The picker lists the snippets with a search, at the caret. Both live in a closed shadow root: the page can't read
// them, and its styles don't reach them.
//
// A job: { parts, fields, name, remove, after, clipboard, claimed, texts, accent, ink, dir } for run (utils/snippets.js
// expandSnippet's parts and fields; remove: the abbreviation typed before the caret, to replace; after: the text after
// it; clipboard: whether reading it is allowed; claimed: into the field the background found (snippets.js claim)),
// { snippets: [{ id, name, abbreviation, folder, body }], claimed, texts, accent, ink, dir } for picker (accent: the
// extension's accent colour; ink: the colour of text on it).
(() => {
  if (window.__windowfulSnippetInsert) return;
  const SNIPPET = 'tabazing:snippet'; // keep in sync with MESSAGE.SNIPPET in utils/constants.js
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const send = (message) => { if (alive()) chrome.runtime.sendMessage({ type: SNIPPET, ...message }).catch(() => {}); };

  // ---- the field
  const isInput = (field) => field.tagName === 'INPUT' || field.tagName === 'TEXTAREA';
  const page = () => window.__windowfulSnippets; // snippets.js (in every frame)
  const editable = (element) => (page() ? page().editable(element) : element && (element.tagName === 'TEXTAREA' || (element.tagName === 'INPUT' && /^(?:text|search|url|tel|email)$/.test(element.type)) || element.isContentEditable) ? element : null);
  const deepActive = () => { let element = document.activeElement; while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement; return element; };
  function fieldFor(job) {
    const claimed = job.claimed && page() && page().target();
    return claimed || editable(deepActive());
  }
  // Where the caret is (or what is selected), to put it back after the form or the picker had the focus.
  function placeOf(field) {
    if (isInput(field)) return { start: field.selectionStart, end: field.selectionEnd };
    const selection = window.getSelection();
    const range = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
    return { range: range && field.contains(range.commonAncestorContainer) ? range.cloneRange() : null };
  }
  function restore(field, place) {
    if (deepActive() !== field) try { field.focus({ preventScroll: true }); } catch {}
    try {
      if (isInput(field)) { if (place.start !== null && place.start !== undefined) field.setSelectionRange(place.start, place.end); }
      else if (place.range) { const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(place.range); }
    } catch {}
  }
  const selectedText = (field, place) => (isInput(field) ? (place.start !== null && place.start !== undefined ? field.value.slice(place.start, place.end) : '') : place.range ? place.range.toString() : '');
  // Select the abbreviation just typed before the caret (so the snippet replaces it); false when it isn't there anymore.
  function selectBefore(field, abbreviation) {
    const length = abbreviation.length;
    if (isInput(field)) {
      const start = field.selectionStart;
      if (start === null || start !== field.selectionEnd || field.value.slice(start - length, start) !== abbreviation) return false;
      field.setSelectionRange(start - length, start);
      return true;
    }
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || !selection.isCollapsed) return false;
    let node = selection.anchorNode, offset = selection.anchorOffset;
    if (node && node.nodeType !== 3) { node = node.childNodes[offset - 1]; offset = node && node.nodeType === 3 ? node.data.length : 0; }
    if (!node || node.nodeType !== 3 || node.data.slice(offset - length, offset) !== abbreviation) return false;
    const range = document.createRange();
    range.setStart(node, offset - length);
    range.setEnd(node, offset);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }
  // Type `text` over the selection: as the browser types (the page hears an ordinary input, Undo works), else by hand.
  function insertText(field, text) {
    let done = false;
    try { done = document.execCommand('insertText', false, text); } catch {}
    if (done) return;
    if (isInput(field)) {
      field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
    } else {
      const selection = window.getSelection();
      if (!selection || !selection.rangeCount) return;
      const range = selection.getRangeAt(0);
      range.deleteContents();
      const fragment = document.createDocumentFragment();
      text.split('\n').forEach((line, i) => { if (i) fragment.append(document.createElement('br')); if (line) fragment.append(document.createTextNode(line)); });
      const last = fragment.lastChild;
      range.insertNode(fragment);
      if (last) { range.setStartAfter(last); range.collapse(true); selection.removeAllRanges(); selection.addRange(range); }
    }
    field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
  }
  function moveBack(field, count) {
    if (count <= 0) return;
    if (isInput(field)) { const at = Math.max(0, field.selectionEnd - count); field.setSelectionRange(at, at); return; }
    const selection = window.getSelection();
    if (selection && selection.modify) for (let i = 0; i < Math.min(count, 20000); i++) selection.modify('move', 'backward', 'character');
  }
  // The clipboard's text: from the paste a paste command makes (caught before anything is pasted), else the clipboard API.
  async function readClipboard() {
    let text = null;
    const onPaste = (event) => { text = event.clipboardData ? event.clipboardData.getData('text/plain') : ''; event.preventDefault(); event.stopImmediatePropagation(); };
    window.addEventListener('paste', onPaste, true);
    try { document.execCommand('paste'); } catch {}
    window.removeEventListener('paste', onPaste, true);
    if (text !== null) return text;
    try { return await navigator.clipboard.readText(); } catch { return ''; }
  }
  function fill(job, values, clipboard, selection) {
    let text = '', cursor = -1;
    for (const part of job.parts) {
      if (typeof part === 'string') text += part;
      else if (part.kind === 'cursor') { if (cursor < 0) cursor = text.length; }
      else if (part.kind === 'clipboard') text += clipboard;
      else if (part.kind === 'selection') text += selection;
      else if (part.kind === 'field') { const field = job.fields[part.index]; text += typeof values[part.index] === 'string' ? values[part.index] : field.kind === 'input' ? field.value : field.options[0]; }
    }
    return { text, cursor };
  }
  const uses = (job, kind) => job.parts.some((part) => part && part.kind === kind);

  function put(field, place, job, values, clipboard) {
    restore(field, place);
    if (job.remove && !selectBefore(field, job.remove)) return 'changed'; // typed on since: left as it is
    const { text, cursor } = fill(job, values, clipboard, selectedText(field, place));
    const full = text + (job.after || '');
    if (full) insertText(field, full);
    if (cursor >= 0) moveBack(field, full.length - cursor);
    return 'inserted';
  }
  /** Put a snippet in (asking for its fill-ins first): 'inserted', 'form' (asked), 'changed' (the abbreviation is gone), 'no-field'. */
  async function run(job) {
    const field = fieldFor(job);
    if (!field) return 'no-field';
    restore(field, placeOf(field));
    const place = placeOf(field);
    let clipboard = '';
    const wantsClipboard = uses(job, 'clipboard');
    if (wantsClipboard && job.clipboard) { clipboard = await readClipboard(); restore(field, place); }
    const hint = () => { if (wantsClipboard && !job.clipboard) setTimeout(() => toast(field, job, job.texts.clipboard), 0); };
    if (!job.fields.length) { const status = put(field, place, job, [], clipboard); if (status === 'inserted') hint(); return status; }
    form(field, place, job, (values) => { if (put(field, place, job, values, clipboard) === 'inserted') hint(); });
    return 'form';
  }

  // ---- what is shown: a panel at the caret, in a closed shadow root
  let open = null; // { host, close(restoreFocus) }
  const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.panel { --accent: #7dd3fc; --ink: #1b2a4a; --surface: #fffbfe; --surface-high: #f3edf7; --line: rgba(0,0,0,.12); --text: #1c1b1f; --muted: #605d66;
  position: fixed; inset-block-start: 0; inset-inline-start: 0; display: flex; flex-direction: column; max-height: min(420px, calc(100vh - 16px));
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--text); background: var(--surface);
  border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 12px 32px rgba(0,0,0,.22), 0 2px 6px rgba(0,0,0,.12); overflow: hidden;
  opacity: 0; transform: translateY(-4px) scale(.98); transition: opacity .12s ease, transform .12s ease; }
.panel.shown { opacity: 1; transform: none; }
@media (prefers-color-scheme: dark) { .panel { --surface: #211f26; --surface-high: #2b2930; --line: rgba(255,255,255,.12); --text: #e6e1e5; --muted: #a9a4b0; } }
@media (prefers-reduced-motion: reduce) { .panel { transition: none; transform: none; } }
.search { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-block-end: 1px solid var(--line); }
.search svg { flex: none; width: 16px; height: 16px; fill: var(--muted); }
input, select { font: inherit; color: inherit; }
.search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font-size: 14px; }
.body { display: flex; min-height: 0; flex: 1; }
.list { flex: 1 1 46%; min-width: 0; overflow-y: auto; padding: 6px; margin: 0; list-style: none; }
.row { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border-radius: 10px; cursor: pointer; }
.row[aria-selected="true"] { background: color-mix(in srgb, var(--accent) 16%, transparent); }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.abbreviation { flex: none; font: 11px/1.5 ui-monospace, Consolas, monospace; padding: 1px 6px; border-radius: 6px; background: var(--surface-high); border: 1px solid var(--line); color: var(--muted); }
.folder { flex: none; font-size: 11px; color: var(--muted); }
.preview { flex: 1 1 54%; min-width: 0; overflow-y: auto; padding: 10px 12px; border-inline-start: 1px solid var(--line); background: var(--surface-high); white-space: pre-wrap; overflow-wrap: anywhere; }
.chip { display: inline-block; padding: 0 5px; border-radius: 6px; background: color-mix(in srgb, var(--accent) 22%, transparent); color: color-mix(in srgb, var(--accent) 40%, var(--text)); font: 11px/1.6 ui-monospace, Consolas, monospace; }
.empty { padding: 16px 14px; color: var(--muted); }
.foot { display: flex; align-items: center; gap: 8px; padding: 7px 12px; border-block-start: 1px solid var(--line); color: var(--muted); font-size: 11px; }
.foot span { flex: 1; }
button { font: inherit; cursor: pointer; border-radius: 999px; padding: 6px 14px; border: 1px solid var(--line); background: transparent; color: inherit; }
button.link { padding: 2px 8px; border: 0; color: color-mix(in srgb, var(--accent) 40%, var(--text)); font-weight: 500; }
button.primary { background: var(--accent); border-color: var(--accent); color: var(--ink); font-weight: 500; }
button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
form { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; overflow-y: auto; }
.title { font-weight: 600; font-size: 13px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
form input, form select { padding: 7px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface-high); color: var(--text); font-size: 13px; }
.filled { max-height: 96px; overflow: hidden; padding: 8px 10px; border-radius: 8px; border: 1px dashed var(--line); white-space: pre-wrap; overflow-wrap: anywhere; color: var(--muted); font-size: 12px; }
.buttons { display: flex; justify-content: flex-end; gap: 8px; }
.toast { padding: 9px 12px; max-width: 320px; font-size: 12px; }
`;
  const make = (tag, className, text, testid) => { const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = text; if (testid) element.dataset.testid = testid; return element; };
  const ISOLATE = ['keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'paste', 'copy', 'cut', 'focusin', 'focusout', 'mousedown', 'mouseup', 'click', 'dblclick', 'pointerdown', 'pointerup', 'contextmenu', 'wheel'];
  function surface(job, label, testid) {
    close(false);
    const host = document.createElement('windowful-snippets');
    host.dataset.testid = 'snippet-host';
    host.style.cssText = 'all:initial;position:fixed;inset:0 auto auto 0;z-index:2147483647;display:block;';
    const root = host.attachShadow({ mode: 'closed' });
    try { const sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); root.adoptedStyleSheets = [sheet]; } catch { root.append(make('style', '', CSS, 'snippet-style')); }
    const panel = make('div', 'panel', undefined, testid);
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', label);
    panel.dir = job.dir === 'rtl' ? 'rtl' : 'ltr';
    if (/^#[0-9a-f]{6}$/i.test(job.accent || '')) panel.style.setProperty('--accent', job.accent);
    if (/^#[0-9a-f]{3,6}$/i.test(job.ink || '')) panel.style.setProperty('--ink', job.ink);
    root.append(panel);
    for (const type of ISOLATE) host.addEventListener(type, (event) => event.stopPropagation()); // the page's own shortcuts don't hear what is typed here
    return { host, root, panel };
  }
  // Show the panel at the caret: under it, else over it, inside the window.
  function place(field, host, panel, width) {
    panel.style.width = Math.min(width, window.innerWidth - 16) + 'px';
    (document.body || document.documentElement).append(host);
    const caret = caretRect(field), size = panel.getBoundingClientRect();
    let top = caret.bottom + 6;
    if (top + size.height > window.innerHeight - 8) top = Math.max(8, caret.top - size.height - 6);
    const start = panel.dir === 'rtl' ? caret.right - size.width : caret.left;
    panel.style.top = Math.max(8, top) + 'px';
    panel.style.left = Math.max(8, Math.min(start, window.innerWidth - size.width - 8)) + 'px';
    requestAnimationFrame(() => panel.classList.add('shown'));
  }
  function caretRect(field) {
    const box = field.getBoundingClientRect();
    if (!isInput(field)) {
      const selection = window.getSelection();
      if (selection && selection.rangeCount) {
        const range = selection.getRangeAt(0).cloneRange();
        range.collapse(false);
        const rects = range.getClientRects();
        const rect = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
        if (rect && (rect.top || rect.left || rect.height)) return rect;
      }
      return box;
    }
    // A copy of the field's text up to the caret, laid out as the field lays it out: where its end is, is the caret.
    const style = getComputedStyle(field);
    const mirror = document.createElement('div');
    for (const name of ['boxSizing', 'width', 'height', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize', 'lineHeight', 'fontFamily', 'textAlign', 'textTransform', 'textIndent', 'letterSpacing', 'wordSpacing', 'tabSize', 'direction']) mirror.style[name] = style[name];
    Object.assign(mirror.style, { position: 'fixed', top: box.top + 'px', left: box.left + 'px', visibility: 'hidden', overflow: 'hidden', whiteSpace: field.tagName === 'TEXTAREA' ? 'pre-wrap' : 'pre', overflowWrap: 'break-word' });
    mirror.textContent = field.value.slice(0, field.selectionEnd === null ? field.value.length : field.selectionEnd);
    const marker = make('span', '', '\u200b', 'snippet-caret');
    mirror.append(marker);
    (document.body || document.documentElement).append(mirror);
    const rect = marker.getBoundingClientRect();
    mirror.remove();
    const left = Math.min(Math.max(rect.left - field.scrollLeft, box.left), box.right), top = Math.min(Math.max(rect.top - field.scrollTop, box.top), box.bottom);
    return rect.height ? { left, right: left, top, bottom: Math.min(top + rect.height, box.bottom) } : box;
  }
  function close(giveBack = true) {
    if (!open) return;
    const { host, onOutside, field, place: where } = open;
    open = null;
    document.removeEventListener('mousedown', onOutside, true);
    host.remove();
    if (giveBack && field) restore(field, where);
  }
  function keep(host, field, where, extra = {}) {
    const onOutside = (event) => { if (!event.composedPath().includes(host)) close(false); };
    document.addEventListener('mousedown', onOutside, true);
    open = { host, onOutside, field, place: where, ...extra };
  }

  // ---- the form of fill-ins
  function form(field, where, job, done) {
    const { host, panel } = surface(job, job.name, 'snippet-form');
    const formElement = make('form', '', undefined, 'snippet-form-fields');
    formElement.append(make('div', 'title', job.name, 'snippet-form-title'));
    const controls = job.fields.map((item) => {
      const label = make('label', '', undefined, 'snippet-form-label');
      let control;
      if (item.kind === 'choice') {
        control = make('select', '', undefined, 'snippet-form-choice');
        for (const option of item.options) control.append(make('option', '', option, 'snippet-form-option'));
        label.append(item.name || job.texts.choose, control);
      } else {
        control = make('input', '', undefined, 'snippet-form-input');
        control.type = 'text';
        control.value = item.value;
        control.autocomplete = 'off';
        label.append(item.name, control);
      }
      formElement.append(label);
      return control;
    });
    const filled = make('div', 'filled', undefined, 'snippet-form-preview');
    const values = () => controls.map((control) => control.value);
    const show = () => { filled.textContent = fill(job, values(), '…', selectedText(field, where)).text; };
    const buttons = make('div', 'buttons', undefined, 'snippet-form-buttons');
    const cancel = make('button', '', job.texts.cancel, 'snippet-form-cancel');
    cancel.type = 'button';
    const insert = make('button', 'primary', job.texts.insert, 'snippet-form-insert');
    insert.type = 'submit';
    buttons.append(cancel, insert);
    formElement.append(filled, buttons);
    panel.append(formElement);
    show();
    formElement.addEventListener('input', show);
    formElement.addEventListener('change', show);
    formElement.addEventListener('submit', (event) => { event.preventDefault(); const chosen = values(); close(false); done(chosen); });
    cancel.addEventListener('click', () => close());
    formElement.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); close(); } });
    keep(host, field, where);
    place(field, host, panel, 340);
    if (controls[0]) controls[0].focus({ preventScroll: true });
  }

  // ---- the picker
  const PLACEHOLDER = /(\{(?:date|time)(?:[+-]\d{1,4}(?:min|[dwmyh]))*(?::[^{}]*)?\}|\{(?:clipboard|url|title|site|selection|cursor)\}|\{(?:input|choice):[^{}]*\})/;
  const inOrder = (haystack, needle) => { let at = 0; for (const character of needle) { at = haystack.indexOf(character, at) + 1; if (!at) return false; } return true; };
  function score(snippet, words) { // as utils/snippets.js snippetScore
    const name = snippet.name.toLowerCase(), abbreviation = snippet.abbreviation.toLowerCase(), rest = (snippet.folder + ' ' + snippet.body).toLowerCase();
    let total = 0;
    for (const word of words) {
      if (abbreviation && abbreviation === word) total += 100;
      else if (name.startsWith(word)) total += 60;
      else if (name.includes(word) || abbreviation.includes(word)) total += 40;
      else if (inOrder(name, word)) total += 15;
      else if (rest.includes(word)) total += 8;
      else return 0;
    }
    return total;
  }
  const SEARCH_ICON = 'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z';
  function picker(job) {
    const field = fieldFor(job);
    if (!field) return 'no-field';
    const where = placeOf(field);
    const { host, panel } = surface(job, job.texts.title, 'snippet-picker');
    const search = make('div', 'search', undefined, 'snippet-picker-search-box');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.dataset.testid = 'snippet-picker-search-icon';
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', SEARCH_ICON);
    path.dataset.testid = 'snippet-picker-search-icon-path';
    svg.append(path);
    const input = make('input', '', undefined, 'snippet-picker-search');
    input.type = 'text';
    input.placeholder = job.texts.search;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', 'snippet-list');
    search.append(svg, input);
    const body = make('div', 'body', undefined, 'snippet-picker-body');
    const list = make('ul', 'list', undefined, 'snippet-picker-list');
    list.id = 'snippet-list';
    list.setAttribute('role', 'listbox');
    const preview = make('div', 'preview', undefined, 'snippet-picker-preview');
    body.append(list, preview);
    const foot = make('div', 'foot', undefined, 'snippet-picker-foot');
    const manage = make('button', 'link', job.texts.manage, 'snippet-picker-manage');
    manage.type = 'button';
    foot.append(make('span', '', job.texts.hint, 'snippet-picker-hint'), manage);
    panel.append(search, body, foot);
    let shown = [], active = 0;
    const showPreview = () => {
      preview.replaceChildren();
      const snippet = shown[active];
      preview.hidden = !snippet;
      if (!snippet) return;
      for (const piece of snippet.body.split(PLACEHOLDER)) if (piece) preview.append(PLACEHOLDER.test(piece) && piece.startsWith('{') ? make('span', 'chip', piece, 'snippet-picker-placeholder') : document.createTextNode(piece));
    };
    const mark = () => {
      [...list.children].forEach((row, i) => row.setAttribute('aria-selected', String(i === active)));
      const row = list.children[active];
      if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
      if (row) input.setAttribute('aria-activedescendant', row.id); else input.removeAttribute('aria-activedescendant');
      showPreview();
    };
    const render = () => {
      const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      shown = words.length ? job.snippets.map((snippet, i) => [snippet, score(snippet, words), i]).filter(([, value]) => value > 0).sort((first, second) => second[1] - first[1] || first[2] - second[2]).map(([snippet]) => snippet) : job.snippets.slice();
      active = 0;
      list.replaceChildren(...shown.map((snippet, i) => {
        const row = make('li', 'row', undefined, 'snippet-picker-row');
        row.id = 'snippet-' + i;
        row.setAttribute('role', 'option');
        row.append(make('span', 'name', snippet.name, 'snippet-picker-name'));
        if (snippet.folder) row.append(make('span', 'folder', snippet.folder, 'snippet-picker-folder'));
        if (snippet.abbreviation) row.append(make('span', 'abbreviation', snippet.abbreviation, 'snippet-picker-abbreviation'));
        row.addEventListener('mousemove', () => { if (active !== i) { active = i; mark(); } });
        row.addEventListener('click', () => choose(i));
        return row;
      }));
      if (!shown.length) list.append(make('li', 'empty', job.snippets.length ? job.texts.noMatches : job.texts.empty, 'snippet-picker-empty'));
      mark();
    };
    const choose = (i) => {
      const snippet = shown[i];
      if (!snippet) return;
      close(true);
      send({ action: 'insert', id: snippet.id });
    };
    input.addEventListener('input', render);
    input.addEventListener('keydown', (event) => {
      const last = shown.length - 1;
      if (event.key === 'ArrowDown') active = active >= last ? 0 : active + 1;
      else if (event.key === 'ArrowUp') active = active <= 0 ? last : active - 1;
      else if (event.key === 'PageDown' || (event.key === 'End' && event.ctrlKey)) active = Math.min(last, active + 6);
      else if (event.key === 'PageUp' || (event.key === 'Home' && event.ctrlKey)) active = Math.max(0, active - 6);
      else if (event.key === 'Enter') { event.preventDefault(); return choose(active); }
      else if (event.key === 'Escape') { event.preventDefault(); return close(true); }
      else if (event.key === 'Tab') { event.preventDefault(); return; }
      else return;
      event.preventDefault();
      mark();
    });
    manage.addEventListener('click', () => { close(true); send({ action: 'manage' }); });
    keep(host, field, where);
    render();
    place(field, host, panel, 600);
    input.focus({ preventScroll: true });
    return 'picker';
  }

  // ---- a word near the caret, for a few seconds
  function toast(field, job, text) {
    if (!text) return;
    const { host, panel } = surface(job, text, 'snippet-toast');
    panel.setAttribute('role', 'status');
    panel.append(make('div', 'toast', text, 'snippet-toast-text'));
    keep(host, null, null);
    place(field, host, panel, 320);
    const shownHost = host;
    setTimeout(() => { if (open && open.host === shownHost) close(false); }, 5000);
  }

  Object.defineProperty(window, '__windowfulSnippetInsert', { value: { run, picker, close }, configurable: true, writable: true, enumerable: false });
})();
