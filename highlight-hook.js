// Page highlights, on every page (classic content script, declared in the manifest for the top frame): only waits. Text
// selected with the mouse or the keyboard asks the background for the highlighter (highlighter.js) and its toolbar, unless
// Settings say the toolbar shows only when asked; Alt+Shift+H highlights what is selected and Alt+Shift+L shows the panel
// of the page's highlights (unless Settings turned the shortcuts on web pages off). Once the highlighter is there (the
// background puts it in at once on a page that has highlights), it does all that itself and this stands aside.
//
// It reads nothing of the page but whether text is selected (and where it was last right-clicked, for a sticky note put
// there from the menu), and only reacts to real input (isTrusted).
// Idempotent, as hotkey.js: a live copy makes later copies no-ops; one orphaned by an extension reload is replaced.
(() => {
  const HIGHLIGHT = 'tabazing:highlight'; // keep in sync with MESSAGE.HIGHLIGHT in utils/constants.js
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingHighlightHook;
  if (existing && existing.alive()) return;
  if (existing) existing.stop();

  const KEYS = { KeyH: 'highlight', KeyL: 'panel' };
  const api = { alive, stop, onSelect, onKey, lastMenu: null };
  let preferences = null; // read when Alt goes down or text is selected
  const readPreferences = () => chrome.storage.local.get('prefs').then((stored) => (preferences = stored.prefs || {}), () => (preferences = preferences || {}));
  const highlighter = () => { const loaded = window.__tabazingHighlighter; return loaded && loaded.alive() ? loaded : null; };
  const inEditor = (element) => !!element && (/^(INPUT|TEXTAREA|SELECT)$/.test(element.nodeName || '') || element.isContentEditable === true
    || !!(element.closest && element.closest('[contenteditable]:not([contenteditable="false"])')));
  const typingIn = (event) => inEditor(event.composedPath ? event.composedPath()[0] : event.target);
  function selected() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount || !selection.toString().trim() || inEditor(document.activeElement)) return false;
    const start = selection.getRangeAt(0).startContainer;
    return !inEditor(start.nodeType === 1 ? start : start.parentElement);
  }
  const load = (then, more = {}) => chrome.runtime.sendMessage({ type: HIGHLIGHT, action: 'load', then, ...more }).catch(() => {});

  function onSelect(event) {
    if (!event.isTrusted || highlighter() || !alive()) return;
    if (event.type === 'mouseup' ? event.button !== 0 : !(event.shiftKey || event.key === 'Shift' || ((event.ctrlKey || event.metaKey) && /^a$/i.test(event.key)))) return;
    setTimeout(async () => {
      if (!selected()) return;
      const read = await readPreferences();
      if (read.highlightToolbar === false || !selected()) return;
      // (the highlighter put in meanwhile, as on a page with highlights that has just loaded, came after this selection)
      const loaded = highlighter();
      if (loaded) loaded.run('toolbar'); else load('toolbar');
    }, 0);
  }
  function onKey(event) {
    if (!event.isTrusted || event.repeat) return;
    if (event.key === 'Alt') { readPreferences(); return; }
    const action = event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey ? KEYS[event.code] : null;
    if (!action || !alive() || (preferences && preferences.pageKeys === false) || typingIn(event)) return;
    if (action === 'highlight' && !selected()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const loaded = highlighter();
    if (loaded) loaded.run(action); else load(action);
  }

  // Where the page was right-clicked last, on screen: a sticky note added from the right-click menu goes there.
  function onMenu(event) {
    if (event.isTrusted) api.lastMenu = { x: event.clientX, y: event.clientY, t: Date.now() };
  }

  document.addEventListener('mouseup', onSelect, true);
  document.addEventListener('keyup', onSelect, true);
  document.addEventListener('contextmenu', onMenu, { capture: true, passive: true });
  window.addEventListener('keydown', onKey, true);
  function stop() {
    document.removeEventListener('mouseup', onSelect, true);
    document.removeEventListener('keyup', onSelect, true);
    document.removeEventListener('contextmenu', onMenu, { capture: true });
    window.removeEventListener('keydown', onKey, true);
  }
  window.__tabazingHighlightHook = api;
})();
