// Text snippets on web pages (classic content script, can't use imports): typing a snippet's abbreviation in a field
// puts the snippet in its place, and Alt+Shift+Space in a field opens the picker of the snippets (the in-page fallback of
// the "Insert a snippet" shortcut). The snippets themselves stay with the extension (utils/snippets.js): this only knows
// their abbreviations, when they expand and the sites where they don't (storage.local snippetKeys), and asks the
// background to put one in (which injects snippet-insert.js into this frame to do it).
//
// Tiny and lazy: nothing is read until a key is pressed in a field, and nothing is done while no snippet has an
// abbreviation. Only real key presses count (isTrusted): a page can't make a snippet expand by faking them. Never in a
// password field, nor one that says it takes a password or a card number.
//
// Idempotent: declared in the manifest and injected on install/reload; a live copy makes later copies no-ops, one
// orphaned by an extension reload is replaced.
(() => {
  const SNIPPET = 'tabazing:snippet'; // keep in sync with MESSAGE.SNIPPET in utils/constants.js
  const KEYS = 'snippetKeys'; // KEY.SNIPPET_KEYS
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };

  const existing = window.__windowfulSnippets;
  if (existing && existing.alive()) return;
  if (existing) existing.stop();

  let keys = null; // { abbreviations, trigger, sitesOff } once read
  let reading = false;
  let focusedAt = 0; // when a field here last had the focus (the shortcut goes to the frame used last)
  let target = null; // the field the background last asked about (claim): a snippet chosen in the palette goes there

  const clean = (value) => ({
    abbreviations: value && Array.isArray(value.abbreviations) ? value.abbreviations.filter((abbreviation) => typeof abbreviation === 'string' && abbreviation) : [],
    trigger: value && value.trigger === 'delimiter' ? 'delimiter' : 'instant',
    sitesOff: value && Array.isArray(value.sitesOff) ? value.sitesOff.filter((site) => typeof site === 'string') : [],
  });
  const onStorage = (changes, area) => { if (area === 'local' && changes[KEYS]) keys = clean(changes[KEYS].newValue); };
  function read() {
    if (reading || !alive()) return;
    reading = true;
    try { chrome.storage.onChanged.addListener(onStorage); } catch {}
    chrome.storage.local.get(KEYS).then((stored) => { if (!keys) keys = clean(stored[KEYS]); }).catch(() => { reading = false; });
  }

  // ---- the field typed in
  const TEXT_INPUTS = /^(?:text|search|url|tel|email)$/;
  const SECRET = /password|cc-|one-time-code/i;
  function editable(element) {
    if (!element || element.nodeType !== 1) return null;
    if (element.tagName === 'TEXTAREA' || (element.tagName === 'INPUT' && TEXT_INPUTS.test(element.type))) {
      return element.readOnly || element.disabled || SECRET.test(element.getAttribute('autocomplete') || '') ? null : element;
    }
    return element.isContentEditable ? element : null;
  }
  const fieldOf = (event) => editable((event.composedPath && event.composedPath()[0]) || event.target);
  const deepActive = () => { let element = document.activeElement; while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement; return element; };
  // The text just before the caret (enough for the longest abbreviation and the letter before it), or null.
  function textBefore(field) {
    if (field.tagName === 'INPUT' || field.tagName === 'TEXTAREA') {
      let start, end;
      try { start = field.selectionStart; end = field.selectionEnd; } catch { return null; }
      if (start === null || start !== end) return null;
      return field.value.slice(Math.max(0, start - 64), start);
    }
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || !selection.isCollapsed) return null;
    let node = selection.anchorNode, offset = selection.anchorOffset;
    if (node && node.nodeType !== 3) { node = node.childNodes[offset - 1]; offset = node && node.nodeType === 3 ? node.data.length : 0; }
    return node && node.nodeType === 3 ? node.data.slice(Math.max(0, offset - 64), offset) : null;
  }
  const WORD = /[\p{L}\p{N}_]/u;
  function match(before) { // the longest abbreviation it ends with; one that begins with a letter only as a word of its own (as utils/snippets.js matchAbbreviation)
    let best = '';
    for (const abbreviation of keys.abbreviations) {
      if (abbreviation.length <= best.length || !before.endsWith(abbreviation)) continue;
      const prior = before.slice(0, before.length - abbreviation.length).slice(-1);
      if (WORD.test(abbreviation[0]) && prior && WORD.test(prior)) continue;
      best = abbreviation;
    }
    return best;
  }
  const siteOff = () => { // (as utils/snippets.js isSiteOff)
    const host = location.host.toLowerCase().replace(/^www\./, '');
    const hosts = [host, host.replace(/:\d+$/, '')];
    return keys.sitesOff.some((site) => hosts.some((name) => name === site || name.endsWith('.' + site)));
  };
  function expand(field, after) {
    const before = textBefore(field);
    const abbreviation = before && match(before);
    if (!abbreviation) return false;
    target = field;
    chrome.runtime.sendMessage({ type: SNIPPET, action: 'expand', abbreviation, after }).catch(() => {});
    return true;
  }
  const ready = () => keys && keys.abbreviations.length && !siteOff();

  // ---- keys: Alt+Shift+Space (the picker), and Space, Tab or Enter after an abbreviation (when they expand then)
  const DELIMITERS = { ' ': ' ', Tab: '', Enter: '' }; // a Space stays after the snippet; a Tab or an Enter only expands it
  function onKey(event) {
    if (!event.isTrusted) return;
    const field = fieldOf(event);
    if (!field) return;
    if (!alive()) return stop();
    if (event.code === 'Space' && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) { target = field; chrome.runtime.sendMessage({ type: SNIPPET, action: 'picker' }).catch(() => {}); }
      return;
    }
    if (!keys) return read();
    if (keys.trigger !== 'delimiter' || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || !(event.key in DELIMITERS) || (event.key !== ' ' && event.shiftKey) || !ready()) return;
    if (expand(field, DELIMITERS[event.key])) { event.preventDefault(); event.stopImmediatePropagation(); }
  }
  function onInput(event) {
    if (!event.isTrusted || !keys || keys.trigger !== 'instant' || event.isComposing || event.inputType !== 'insertText' || !ready()) return;
    const field = fieldOf(event);
    if (!field) return;
    if (!alive()) return stop();
    expand(field, '');
  }
  const onFocus = (event) => { if (event.isTrusted && fieldOf(event)) focusedAt = Date.now(); };

  // The background asks every frame which has the field to put a snippet in (the shortcut, the command palette):
  // { at, focused } when this frame has one (the focused one, or the one the switcher's overlay covered), else null.
  function claim() {
    let field = editable(deepActive());
    if (!field && window === window.top && window.__tabazingOverlay && typeof window.__tabazingOverlay.focusBefore === 'function') field = editable(window.__tabazingOverlay.focusBefore());
    if (!field || !field.isConnected) return null;
    target = field;
    return { at: focusedAt, focused: document.hasFocus() };
  }

  function stop() {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('input', onInput, true);
    window.removeEventListener('focusin', onFocus, true);
    try { chrome.storage.onChanged.removeListener(onStorage); } catch {}
    if (window.__windowfulSnippets === handle) delete window.__windowfulSnippets;
  }
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('input', onInput, true);
  window.addEventListener('focusin', onFocus, true);
  const handle = { alive, stop, claim, target: () => (target && target.isConnected ? target : null), editable, deepActive, onKey, onInput, onFocus };
  Object.defineProperty(window, '__windowfulSnippets', { value: handle, configurable: true, writable: true, enumerable: false });
})();
