// In-page fallback for Alt+Q / Alt+W / Alt+E and Alt+R (classic content script, can't use imports), the
// state of the Alt key, which the overlay reads when it opens (a quick Alt+Q tap may be over by then), and the
// shortcuts on web pages (Alt+Shift with a letter or a digit: copy the page's link, star it, the last tab, a workspace…;
// Ctrl+Alt with a letter: a page tool).
// Chrome's shortcut system can leave a key unassigned when another extension
// or app already owns it; this makes Alt+Q work on web pages anyway.
//
// Also reads the text the page shows, for searching inside pages (below): it goes to the extension's background only,
// which keeps it in memory, and nowhere else.
//
// Security: this runs on every page, so the page is untrusted. It reads
// nothing else from the page and only reacts to *real* key presses (isTrusted), so
// a page can't open the switcher by dispatching fake keyboard events.
//
// Idempotent: the script is both declared in the manifest and injected on
// install/reload. A live copy makes later copies no-ops; a copy orphaned by
// an extension reload (chrome.runtime.id is gone) is replaced.
(() => {
  const HOTKEY = 'tabazing:hotkey'; // keep in sync with MESSAGE.HOTKEY in utils/constants.js
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };

  const existing = window.__tabazingHotkey;
  if (existing && existing.alive()) return;
  if (existing) {
    window.removeEventListener('keydown', existing.onKey, true);
    if (existing.onAlt) { window.removeEventListener('keydown', existing.onAlt, true); window.removeEventListener('keyup', existing.onAlt, true); }
    if (existing.onBlur) window.removeEventListener('blur', existing.onBlur, true);
    if (existing.onVisibility) document.removeEventListener('visibilitychange', existing.onVisibility);
    try { if (existing.onToast) chrome.runtime.onMessage.removeListener(existing.onToast); } catch {}
  }

  // Is Alt held? 'unknown' unless this frame saw it go down recently (it may have been pressed in a
  // subframe, or before the page had the focus).
  let altDown = false;
  let altAt = 0;
  const altState = () => (Date.now() - altAt > 10000 ? 'unknown' : altDown ? 'down' : 'up');
  // Alt going down starts every shortcut: the background takes the page's screenshot now, while nothing covers it,
  // so the switcher doesn't wait for one when the letter comes (it also wakes a worker that was asleep).
  const ALT_DOWN = 'tabazing:alt-down'; // keep in sync with MESSAGE.ALT_DOWN in utils/constants.js
  function onAlt(event) {
    if (!event.isTrusted || event.key !== 'Alt') return;
    if (event.type === 'keydown') readPageKeys();
    const pressed = event.type === 'keydown' && !event.repeat;
    altDown = event.type === 'keydown';
    altAt = Date.now();
    if (pressed && alive()) chrome.runtime.sendMessage({ type: ALT_DOWN }).catch(() => {});
  }
  const onBlur = () => { altAt = 0; };
  // What this frame saw of Alt, and when: the background asks every frame of the page, as the focus may be in one
  // the overlay doesn't hear (an embedded editor or player).
  const altSeen = () => ({ state: altState(), at: altAt });

  // Alt+Q: open, card before the current tab; Alt+W: the card after it (both: letting go of Alt switches);
  // Alt+E: open and stay. Shift turns the direction around.
  const KEYS = { KeyQ: [-1, true], KeyW: [1, true], KeyE: [0, false] };
  // Alt+R (Option+R on a Mac): the command palette.
  const isPalette = (event) => event.code === 'KeyR' && event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey;
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');
  function onKey(event) {
    if (!event.isTrusted || event.repeat) return;
    // Ctrl+Alt (⌃⌥ on a Mac) with a letter, Shift or not: a page tool (unless Settings turned the shortcuts on web pages off).
    // On Windows, Ctrl+Alt is AltGr with a keyboard layout that has AltGr characters, and the browser may say so instead.
    const ctrlAlt = !event.metaKey && ((event.ctrlKey && event.altKey) || (!IS_MAC && typeof event.getModifierState === 'function' && event.getModifierState('AltGraph')));
    const tool = ctrlAlt && /^Key[A-Z]$/.test(event.code) ? toolKeys.get('Control+Alt+' + (event.shiftKey ? 'Shift+' : '') + event.code.slice(3)) : null;
    if (tool) {
      if (pageKeysOn === false || !alive() || (typingIn(event) && !fillsFromField(event, tool))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      return pageKey('tool', undefined, tool);
    }
    // Alt+Shift with a letter or a digit: a shortcut on web pages (unless Settings turned them off: then the page's own).
    const pageAction = event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey ? PAGE_KEYS[event.code] || workspacePageKey(event.code) : null;
    if (pageAction) {
      if (pageKeysOn === false || !alive() || typingIn(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      return pageKey(pageAction, pageAction === 'workspace' ? Number(event.code.slice(5)) : undefined);
    }
    const palette = isPalette(event);
    if (!palette && (!KEYS[event.code] || !event.altKey || event.ctrlKey || event.metaKey)) return;
    if (!alive()) { window.removeEventListener('keydown', onKey, true); return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (palette) return send({ type: HOTKEY, direction: 0, hold: false, palette: true });
    const [direction, hold] = KEYS[event.code];
    send({ type: HOTKEY, direction: event.shiftKey && direction ? -direction : direction, hold });
  }

  // Shortcuts on web pages: Alt+Shift+C copies the page's link (as Markdown), S stars it, Z goes back to the tab used
  // before, F shows the tabs of this site or project, J opens the switcher with a letter on each card (type it to go
  // there), P pins, M mutes, D duplicates it, 1-9 switch to that workspace and 0 to all tabs, A adds the tab to the
  // workspace in use, ` goes back to the workspace in use before, ] and [ go to the next and the previous workspace (in
  // their order). The background does them (MESSAGE.PAGE_KEY) and says so in a short note at the bottom of the page. A link
  // to copy comes back to be copied here, in the frame that has the keyboard (and so the clipboard); the page's right-click
  // menu has it copied here too (copy, run by the background).
  const PAGE_KEY = 'tabazing:page-key'; // keep in sync with MESSAGE.PAGE_KEY in utils/constants.js
  const PAGE_TOAST = 'tabazing:page-toast'; // ...and MESSAGE.PAGE_TOAST
  const PAGE_KEYS = { KeyC: 'copy', KeyS: 'star', KeyZ: 'last', KeyF: 'site', KeyJ: 'jump', KeyP: 'pin', KeyM: 'mute', KeyD: 'duplicate' };
  const WORKSPACE_STEPS = { BracketRight: 'workspace-next-in-order', BracketLeft: 'workspace-previous-in-order' };
  // The workspaces' keys, only while they mean something (the others stay the page's): a digit a workspace has (0, A while
  // there is one), ` while there is one to go back to (all tabs too, from one), ] and [ while there are two or more.
  const workspacePageKey = (code) => (/^Digit[0-9]$/.test(code) ? (workspaceKeys.has(Number(code.slice(5))) ? 'workspace' : null)
    : code === 'KeyA' ? (workspaceKeys.size ? 'workspace-add' : null) : code === 'Backquote' ? (workspaceBefore ? 'workspace-previous' : null)
    : (workspaceCount >= 2 && WORKSPACE_STEPS[code]) || null);
  // Settings -> Shortcuts -> On web pages: read each time Alt goes down here (no read at all on a page where it never does;
  // nothing listens to every change of storage), before the letter comes. Until it is known they are on, as by default.
  // What they need of the workspaces is kept apart from them (KEY.WORKSPACE_KEYS, written with them: utils/workspaces.js).
  let pageKeysOn = null;
  let workspaceKeys = new Set(); // the digits a workspace has (0 too, while there is one)
  let workspaceBefore = false; // is there a workspace to go back to (or all tabs, from the one in use)?
  let workspaceCount = 0; // how many workspaces there are
  // The page tools' shortcuts (utils/page-tool-keys.js, which can't be imported here): Settings -> Shortcuts changes them
  // (prefs.pageToolKeys: only what was changed, '' for none; a shortcut given there wins over a default).
  const TOOL_KEYS = {
    qr: 'Control+Alt+Q', scan: 'Control+Alt+Shift+Q', color: 'Control+Alt+C', colors: 'Control+Alt+Shift+C', inspect: 'Control+Alt+I',
    measure: 'Control+Alt+M', screenshot: 'Control+Alt+S', hide: 'Control+Alt+H', edit: 'Control+Alt+E', outline: 'Control+Alt+O', 'sticky-notes': 'Control+Alt+P',
        'sticky-notes-hide': 'Control+Alt+Shift+P', draw: 'Control+Alt+A', responsive: 'Control+Alt+R', 'live-reload': 'Control+Alt+W', environments: 'Control+Alt+N', layout: 'Control+Alt+G',
    'site-data': 'Control+Alt+K', 'page-errors': 'Control+Alt+J', 'broken-links': 'Control+Alt+B', 'url-parameters': 'Control+Alt+U', accessibility: 'Control+Alt+Y',
    'form-filler': 'Control+Alt+F', 'site-code': 'Control+Alt+V', 'request-rules': 'Control+Alt+X',
  };
  const isToolCombo = (value) => typeof value === 'string' && /^Control\+Alt\+(Shift\+)?[A-Z]$/.test(value);
  function toolKeysOf(own) {
    const mine = own && typeof own === 'object' ? own : {}, out = new Map(), changed = Object.keys(TOOL_KEYS).filter((tool) => tool in mine);
    for (const tool of changed) if (isToolCombo(mine[tool]) && !out.has(mine[tool])) out.set(mine[tool], tool);
    for (const tool of Object.keys(TOOL_KEYS)) if (!changed.includes(tool) && !out.has(TOOL_KEYS[tool])) out.set(TOOL_KEYS[tool], tool);
    return out;
  }
  let toolKeys = toolKeysOf({});
  function readPageKeys() {
    if (!alive()) return;
    chrome.storage.local.get(['prefs', 'workspaceKeys']).then((stored) => {
      pageKeysOn = !(stored.prefs && stored.prefs.pageKeys === false);
      toolKeys = toolKeysOf(stored.prefs && stored.prefs.pageToolKeys);
      const workspaces = stored.workspaceKeys || {};
      workspaceKeys = new Set(Array.isArray(workspaces.digits) ? workspaces.digits.filter((digit) => Number.isInteger(digit) && digit >= 0 && digit <= 9) : []);
      workspaceBefore = workspaces.previous === true;
      workspaceCount = Number.isInteger(workspaces.count) ? workspaces.count : 0;
    }).catch(() => {});
  }
  // Typing in a field or an editor: the keys are its own (Option+Shift types € or Ç on a Mac; code editors use Alt+Shift).
  const typingIn = (event) => {
    const target = event.composedPath ? event.composedPath()[0] : event.target;
    return !!target && (inEditor(target) || /^(INPUT|TEXTAREA|SELECT)$/.test(target.nodeName || ''));
  };
  // The Form filler's shortcut works in a form's field too (that is where you are when you want it), unless it types a
  // character of its own there (AltGr+F types "[" with some layouts, AltGr+A "ą" with others) or the field is a code editor's.
  const fillsFromField = (event, tool) => {
    const target = event.composedPath ? event.composedPath()[0] : event.target;
    const typesOwn = typeof event.key === 'string' && event.key.length === 1 && (!/\p{L}/u.test(event.key) || event.key.normalize('NFD').length > 1);
    return tool === 'form-filler' && !typesOwn && !!target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.nodeName || '') && !inEditor(target)
      && !(target.closest && target.closest('.monaco-editor, .CodeMirror, .cm-editor, .ace_editor'));
  };
  function pageKey(action, key, tool) {
    chrome.runtime.sendMessage({ type: PAGE_KEY, action, ...(key === undefined ? {} : { key }), ...(tool === undefined ? {} : { tool }) }).then(async (reply) => {
      if (reply && typeof reply.copy === 'string') chrome.runtime.sendMessage({ type: PAGE_KEY, action: 'copied', ok: await copyText(reply.copy) }).catch(() => {});
    }).catch(() => {});
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    if (window.top !== window) return false; // (a frame of another site never gets the top page's address in its own page)
    const previous = document.activeElement, area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    (document.body || document.documentElement).append(area);
    area.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch {}
    area.remove();
    if (previous && previous.focus) previous.focus({ preventScroll: true });
    return copied;
  }
  // The note: in its own shadow root (the page's styles don't reach it), at the bottom, gone after a moment. Only the top
  // frame shows one; only the extension can ask for it.
  function showToast(text, dir, lang) {
    const old = document.getElementById('windowful-tabs-toast');
    if (old) old.remove();
    const host = document.createElement('div');
    host.id = 'windowful-tabs-toast';
    host.style.cssText = 'all:initial;position:fixed;left:0;right:0;bottom:24px;z-index:2147483647;display:flex;justify-content:center;pointer-events:none';
    const root = host.attachShadow({ mode: 'closed' });
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.dir = dir;
    box.lang = lang;
    // (the page tools' toast, utils/page-tool-ui.js: the inverse of the system's scheme)
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    box.style.cssText = 'font:500 13px/1.45 system-ui,-apple-system,"Segoe UI Variable Text","Segoe UI",Roboto,sans-serif;border-radius:12px;padding:10px 16px;max-width:min(560px,calc(100vw - 32px));-webkit-font-smoothing:antialiased;'
      + (dark ? 'color:#11161e;background:#eceff4;box-shadow:0 4px 10px rgba(0,0,0,.35),0 14px 36px rgba(0,0,0,.55)'
        : 'color:#f2f4f8;background:#1a202b;box-shadow:0 4px 10px rgba(15,20,30,.06),0 14px 32px rgba(15,20,30,.14)');
    root.append(box);
    (document.body || document.documentElement).append(host);
    setTimeout(() => { box.textContent = text; }, 50); // (a live region that comes with its text is often not read)
    setTimeout(() => host.remove(), Math.min(7000, Math.max(2500, text.length * 55)));
  }
  const onToast = (message, sender) => {
    if (!alive() || sender.id !== chrome.runtime.id || !message || message.type !== PAGE_TOAST || typeof message.text !== 'string') return;
    showToast(message.text.slice(0, 300), message.dir === 'rtl' ? 'rtl' : 'ltr', typeof message.lang === 'string' ? message.lang.slice(0, 10) : '');
  };
  if (window.top === window && alive()) chrome.runtime.onMessage.addListener(onToast);

  // The service worker can be asleep or still starting when the key is pressed. Sending a
  // message normally wakes it, but if it isn't listening yet the call is rejected, and a
  // silently swallowed rejection looks like "Alt+Q does nothing". So retry once after a
  // moment, by which time the worker has woken.
  function send(message) {
    chrome.runtime.sendMessage(message).catch(() => new Promise((resolve) => setTimeout(resolve, 50))
      .then(() => { if (alive()) return chrome.runtime.sendMessage(message); })
      .catch(() => {}));
  }

  // Searching inside pages: the text this page shows, for the switcher's search. Read when the browser has a moment, a
  // little after the page has loaded and again each time you leave the tab (pages change while you use them), only in
  // the top frame, from the page's text (never what is typed in its fields or editors), up to the first TEXT_MAX characters, and
  // only sent when it changed. The background answers { more: false } when it isn't wanted (Settings -> Search inside
  // pages is off): this page then reads nothing more.
  const PAGE_TEXT = 'tabazing:page-text'; // keep in sync with MESSAGE.PAGE_TEXT in utils/constants.js
  const TEXT_MAX = 15000; // LIMITS.PAGE_TEXT_MAX
  // Inside an editor (contenteditable): where the browser doesn't say so itself, by the attribute.
  const inEditor = (element) => (typeof element.isContentEditable === 'boolean' ? element.isContentEditable : !!(element.closest && element.closest('[contenteditable]:not([contenteditable="false"])')));
  const NOT_TEXT = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'OPTION']);
  let textWanted = window.top === window && /^(https?|file):$/.test(location.protocol);
  let lastText = '', textTimer = 0;
  function readText() {
    textTimer = 0;
    if (!textWanted || !document.body) return;
    if (!alive()) { textWanted = false; return; }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (!node.parentNode || NOT_TEXT.has(node.parentNode.nodeName) || inEditor(node.parentNode) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    let text = '';
    for (let node = walker.nextNode(); node && text.length < TEXT_MAX; node = walker.nextNode()) {
      const value = node.nodeValue.slice(0, TEXT_MAX).replace(/\s+/g, ' ').trim();
      if (value) text += value + ' ';
    }
    text = text.slice(0, TEXT_MAX).trim();
    if (!text || text === lastText) return;
    lastText = text;
    chrome.runtime.sendMessage({ type: PAGE_TEXT, text }).then((reply) => { if (reply && reply.more === false) textWanted = false; }).catch(() => {});
  }
  const readSoon = (delay) => {
    if (!textWanted || textTimer) return;
    textTimer = setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(readText, { timeout: 3000 }) : readText()), delay);
  };
  const onVisibility = () => { if (document.visibilityState === 'hidden') readSoon(0); };
  if (textWanted) {
    if (document.readyState === 'complete') readSoon(1500); else window.addEventListener('load', () => readSoon(1500), { once: true });
    document.addEventListener('visibilitychange', onVisibility);
  }

  // JSON documents (an API's response, a .json file): the background puts the JSON viewer in them (unless Settings ->
  // Behaviour says not to). Other pages cost one look at their type. A text/plain one counts when it starts as an object or
  // an array (the viewer reads it whole before it takes over).
  const JSON_VIEWER = 'tabazing:json-viewer'; // keep in sync with MESSAGE.JSON_VIEWER in utils/constants.js
  const JSON_TYPE = /^(?:application|text)\/(?:[\w.-]+\+)?(?:x-)?json$/i; // (JSON_TYPE in utils/json-viewer.js)
  if (window.top === window && /^(https?|file):$/.test(location.protocol) && alive()) {
    const type = document.contentType || '';
    const startsAsJson = () => {
      const text = document.body && document.body.firstElementChild && document.body.firstElementChild.firstChild;
      if (text && text.nodeType === Node.TEXT_NODE && /^\s*[[{]/.test(text.data.slice(0, 256))) send({ type: JSON_VIEWER, action: 'found' });
    };
    if (JSON_TYPE.test(type)) send({ type: JSON_VIEWER, action: 'found' });
    else if (type === 'text/plain') {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startsAsJson, { once: true }); else startsAsJson();
    }
  }

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keydown', onAlt, true);
  window.addEventListener('keyup', onAlt, true);
  window.addEventListener('blur', onBlur, true);
  window.__tabazingHotkey = { alive, onKey, onAlt, onBlur, onVisibility, onToast, altState, altSeen, copy: copyText };
})();
