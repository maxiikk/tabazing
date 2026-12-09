// The download manager's notes on the page you are on (background.js: Settings -> Downloads -> Notes on the page): a download
// started, finished, failed, was interrupted (and resumes by itself), resumed or was planned, a burst of them in one note
// ("5 downloads finished"). They stack at the bottom, on the end side (or where their grip moved them: utils/draggable.js), in
// the page tools' look (utils/page-tool-ui.js, injected
// before this), each with its buttons (Open, Show in folder, Try again, Cancel...) and a close button; they never take the
// focus, are read out (an error at once), and go after a moment unless the pointer or the focus is on them.
// A classic script, injected again for each note: the background then calls globalThis.__tabazingDownloadToast.show(...).
(() => {
  if (globalThis.__tabazingDownloadToast) return;
  const DOWNLOAD_TOAST_ACTION = 'tabazing:download-toast-action'; // MESSAGE.DOWNLOAD_TOAST_ACTION (utils/constants.js)
  const NOTES_MAX = 4;
  const SHOW_MILLISECONDS = 8000, LONG_MILLISECONDS = 14000;

  const STYLE = `
    .stack { position: fixed; z-index: 2147483647; inset-block-end: 20px; inset-inline-end: 20px; display: flex; flex-direction: column; align-items: flex-end;
      gap: 8px; max-width: min(440px, calc(100vw - 40px)); pointer-events: none; }
    .stack .ui-toast { position: static; translate: none; left: auto; pointer-events: auto; max-width: 100%; align-items: flex-start; padding-inline-end: 6px; }
    .stack .ui-toast.error { border-inline-start: 4px solid var(--danger); }
    .stack .ui-toast.success { border-inline-start: 4px solid var(--success); }
    .text { flex: 1; min-width: 0; padding-block: 3px; overflow-wrap: anywhere; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; flex: none; }
    .close { all: unset; display: grid; place-items: center; width: 26px; height: 26px; border-radius: var(--radius-control); color: inherit; opacity: .7; cursor: pointer; font-size: 16px; line-height: 1; }
    .close:hover { opacity: 1; background: color-mix(in srgb, var(--inverse-text) 10%, transparent); }
    .close:focus-visible { outline: 2px solid var(--inverse-accent); outline-offset: 1px; opacity: 1; }
    .stack > .ui-grip { pointer-events: auto; height: 22px; background: var(--surface, Canvas); box-shadow: var(--shadow-small, 0 1px 3px rgba(0, 0, 0, .2)); }
  `;

  let host = null, stack = null, drag = null;
  const notes = new Map(); // key -> { element, timer, left, since, held }

  function ensureHost(dir, lang, labels) {
    if (!host || !host.isConnected) {
      const ui = globalThis.__tabazingPageToolUi, draggable = globalThis.__tabazingDraggable;
      host = document.createElement('windowful-download-notes');
      host.style.cssText = 'all: initial';
      const shadow = host.attachShadow({ mode: 'closed' });
      if (ui) { ui.adopt(shadow, STYLE); ui.look(host); }
      stack = document.createElement('div');
      stack.className = 'stack';
      stack.dataset.testid = 'download-toast-stack';
      stack.setAttribute('role', 'region');
      // (moved by its grip, over the notes: where it is put is kept for the next ones)
      if (draggable) {
        const grip = draggable.grip('download-toast-grip', { label: labels.move, tip: labels.moveTip });
        stack.append(grip);
        drag = draggable.makeDraggable(stack, { grip, kind: 'download-notes' });
      }
      shadow.append(stack);
      (document.body || document.documentElement).append(host);
    }
    stack.dir = dir;
    stack.lang = lang;
  }

  function dismiss(key) {
    const note = notes.get(key);
    if (!note) return;
    clearTimeout(note.timer);
    notes.delete(key);
    note.element.remove();
    if (!notes.size && host) { host.remove(); host = null; drag?.destroy(); drag = null; }
  }
  // The time it shows runs only while neither the pointer nor the focus is on it.
  function countDown(key) {
    const note = notes.get(key);
    if (!note || note.held) return;
    note.since = Date.now();
    note.timer = setTimeout(() => dismiss(key), note.left);
  }
  function hold(key, held) {
    const note = notes.get(key);
    if (!note || note.held === held) return;
    note.held = held;
    if (held) { clearTimeout(note.timer); note.left = Math.max(1500, note.left - (Date.now() - note.since)); } else countDown(key);
  }

  function button(className, testid, label, run) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.dataset.testid = testid;
    element.textContent = label;
    element.addEventListener('click', run);
    return element;
  }

  /** One note ({ key, tone: 'info' | 'success' | 'error', text, actions: [{ action, label, ids?, text? }] }). */
  function showNote(note, labels) {
    const key = String(note.key || Math.random());
    dismiss(key);
    const element = document.createElement('div');
    element.className = 'ui-toast ' + (note.tone || 'info');
    element.dataset.testid = 'download-toast';
    element.dataset.kind = String(note.kind || '');
    element.setAttribute('role', note.tone === 'error' ? 'alert' : 'status');
    element.setAttribute('aria-live', note.tone === 'error' ? 'assertive' : 'polite');
    element.setAttribute('aria-atomic', 'true');
    const text = document.createElement('span');
    text.className = 'text';
    text.dataset.testid = 'download-toast-text';
    const actions = document.createElement('span');
    actions.className = 'actions';
    actions.dataset.testid = 'download-toast-actions';
    for (const action of (note.actions || []).slice(0, 3)) {
      actions.append(button('ui-toast-action', 'download-toast-' + action.action, action.label, async () => {
        if (action.action === 'copy') {
          try { await navigator.clipboard.writeText(String(action.text || '')); } catch {}
        } else {
          try { chrome.runtime.sendMessage({ type: DOWNLOAD_TOAST_ACTION, action: action.action, ids: action.ids || [] }).catch(() => {}); } catch {}
        }
        dismiss(key);
      }));
    }
    const close = button('close', 'download-toast-close', '\u00d7', () => dismiss(key));
    close.setAttribute('aria-label', labels.dismiss || 'Dismiss');
    close.title = labels.dismiss || 'Dismiss';
    actions.append(close);
    element.append(text, actions);
    element.addEventListener('pointerenter', () => hold(key, true));
    element.addEventListener('pointerleave', () => { if (!element.matches(':focus-within')) hold(key, false); });
    element.addEventListener('focusin', () => hold(key, true));
    element.addEventListener('focusout', () => { if (!element.matches(':hover')) hold(key, false); });
    element.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); dismiss(key); } });
    stack.append(element);
    notes.set(key, { element, timer: 0, left: note.tone === 'error' || (note.actions || []).length ? LONG_MILLISECONDS : SHOW_MILLISECONDS, since: 0, held: false });
    setTimeout(() => { text.textContent = String(note.text || '').slice(0, 300); }, 50); // (a live region that comes with its text is often not read)
    countDown(key);
    while (notes.size > NOTES_MAX) dismiss(notes.keys().next().value);
  }

  /** The background's notes: { notes: [...], dir, lang, labels: { dismiss, region } }. */
  function show(message) {
    if (window.top !== window || !message || !Array.isArray(message.notes)) return false;
    const labels = message.labels || {};
    ensureHost(message.dir === 'rtl' ? 'rtl' : 'ltr', typeof message.lang === 'string' ? message.lang.slice(0, 10) : '', labels);
    if (labels.region) stack.setAttribute('aria-label', labels.region);
    for (const note of message.notes.slice(0, NOTES_MAX)) showNote(note, labels);
    return true;
  }

  globalThis.__tabazingDownloadToast = Object.freeze({ show, dismiss });
})();
