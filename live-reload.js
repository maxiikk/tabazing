// Live reload in a page (utils/live-reload-tabs.js runs it, and again each time the page loads while it is on). 'files': the
// page's own files are read every second (the page, its style sheets and scripts, on its own site only) and compared with what
// they were: a style sheet that changed is swapped in place (the page keeps its scroll, what is typed and its state), any other
// change reloads the page. 'interval': the page reloads every few seconds. A small pill in a corner says it is on, with Stop.
// Everything it shows is in a closed shadow root. A file that changes by itself with every read (a page that puts the time in
// it) isn't watched: it would reload the page all the time.
(() => {
  if (window.__tabazingLiveReload) return;
  const LIVE_RELOAD = 'tabazing:live-reload'; // keep in sync with MESSAGE.LIVE_RELOAD in utils/constants.js
  const POLL_MILLISECONDS = 1000, HIDDEN_POLL_MILLISECONDS = 5000, SETTLE_MILLISECONDS = 600;
  const FILES_MAX = 40;
  const BUST = 'tabazing-reload'; // the query parameter that makes a style sheet swapped in load anew

  // ---------------------------------------------------------------- what is worked out (tested on its own)
  /** A text's 32-bit FNV-1a hash, as hex (what tells a file changed when its server says nothing of it). */
  function fnv1a(text) {
    let hash = 0x811c9dc5;
    const value = String(text);
    for (let i = 0; i < value.length; i++) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }
  /** An address without the cache-busting parameter and without its hash: the same file however it was loaded. */
  function fileKey(url, base) {
    try {
      const parsed = new URL(url, base);
      parsed.searchParams.delete(BUST);
      parsed.hash = '';
      return parsed.href;
    } catch { return ''; }
  }
  /** The address again, made to load anew (`stamp`: the time). */
  function busted(url, stamp, base) {
    const parsed = new URL(url, base);
    parsed.searchParams.set(BUST, String(stamp));
    return parsed.href;
  }
  /**
   * The files of `page` (a document) to watch, at `location`: the page itself, its style sheets, its scripts, and the style
   * sheets and scripts it loaded otherwise (`entries`: the performance resource entries), of its own origin only, each once,
   * at most FILES_MAX. [{ url, sheet: whether it is a linked style sheet (swapped in place) }].
   */
  function watchedFiles(page, location, entries = []) {
    const origin = location.origin, files = new Map();
    const add = (url, sheet) => {
      const key = fileKey(url, location.href);
      if (!key || files.size >= FILES_MAX) return;
      let parsed;
      try { parsed = new URL(key); } catch { return; }
      if (parsed.origin !== origin || !/^https?:$/.test(parsed.protocol)) return;
      const known = files.get(key);
      if (known) known.sheet ||= sheet; else files.set(key, { url: key, sheet });
    };
    add(location.href, false);
    for (const link of page.querySelectorAll('link[rel~="stylesheet"][href]')) add(link.href, true);
    for (const script of page.querySelectorAll('script[src]')) add(script.src, false);
    for (const entry of entries) {
      if (['link', 'script', 'css'].includes(entry.initiatorType) || /\.(css|m?js)(\?|$)/i.test(entry.name)) add(entry.name, false);
    }
    return [...files.values()];
  }
  /** What a pass found changed ([{ url, sheet }]): 'none', 'sheets' (only linked style sheets: swapped in place) or 'reload'. */
  const changeKind = (changed) => (!changed.length ? 'none' : changed.every((file) => file.sheet) ? 'sheets' : 'reload');

  // ---------------------------------------------------------------- reading the files
  // What a file is now: its server's ETag or Last-Modified, else a hash of it; null when it can't be read (not found, a
  // server restarting: not a change).
  async function signatureOf(url) {
    try {
      const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) return null;
      const tag = response.headers.get('etag') || response.headers.get('last-modified');
      if (tag) { response.body?.cancel?.().catch?.(() => {}); return 'h:' + tag; }
      return 'b:' + fnv1a(await response.text());
    } catch { return null; }
  }

  // ---------------------------------------------------------------- what it shows
  const STYLE = `
    :host { all: initial; }
    .pill { position: fixed; inset-block-end: 14px; inset-inline-start: 14px; display: flex; align-items: center; gap: 8px; padding-block: 5px; padding-inline: 10px 5px;
      border-radius: 999px; background: rgba(21, 27, 37, .92); color: #f2f4f8; font: 500 12px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      box-shadow: 0 6px 18px rgba(0, 0, 0, .25); pointer-events: auto; transition: opacity .2s ease; opacity: .85; }
    .pill:hover { opacity: 1; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #3ecf8e; box-shadow: 0 0 0 3px rgba(62, 207, 142, .25); flex: none; }
    .pill.flash .dot { animation: pulse .8s ease 2; }
    .pill.problem .dot { background: #f5a524; box-shadow: 0 0 0 3px rgba(245, 165, 36, .25); }
    @keyframes pulse { 50% { transform: scale(1.6); } }
    .text { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .stop { all: unset; padding: 3px 9px; border-radius: 999px; background: rgba(255, 255, 255, .12); cursor: pointer; font-weight: 600; }
    .stop:hover { background: rgba(255, 255, 255, .22); }
    .stop:focus-visible { outline: 2px solid #6b9bff; outline-offset: 1px; }
    @media (prefers-reduced-motion: reduce) { .pill, .pill.flash .dot { transition: none; animation: none; } }
  `;
  let state = null;

  function makeElement(tag, className, text, testid) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = text;
    if (testid) element.dataset.testid = testid;
    return element;
  }
  function showPill() {
    const host = document.createElement('div');
    host.dataset.testid = 'live-reload-host';
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;display:block';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    const pill = makeElement('div', 'pill', null, 'live-reload-pill');
    pill.dir = state.dir === 'rtl' ? 'rtl' : 'ltr';
    if (state.lang) pill.lang = state.lang;
    pill.setAttribute('role', 'status');
    const text = makeElement('span', 'text', '', 'live-reload-text');
    const stop = makeElement('button', 'stop', state.texts.stop, 'live-reload-stop');
    stop.type = 'button';
    stop.addEventListener('click', () => { chrome.runtime.sendMessage({ type: LIVE_RELOAD, action: 'stop' }).catch(() => {}); end(); });
    pill.append(makeElement('span', 'dot', null, 'live-reload-dot'), text, stop);
    shadow.append(style, pill);
    (document.body || document.documentElement).append(host);
    Object.assign(state, { host, pill, text });
  }
  const say = (text, problem = false) => { if (!state) return; state.text.textContent = text; state.pill.classList.toggle('problem', problem); };
  const fill = (text, seconds) => String(text || '').replace('$SECONDS$', String(seconds));

  // ---------------------------------------------------------------- watching
  async function readAll(files) {
    return Promise.all(files.map((file) => signatureOf(file.url)));
  }
  async function beginWatching() {
    const files = watchedFiles(document, location, performance.getEntriesByType?.('resource') || []);
    const first = await readAll(files);
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MILLISECONDS));
    if (!state) return;
    const second = await readAll(files);
    if (!state) return;
    // (read twice: what changed between two reads in a row changes by itself)
    state.files = files.map((file, i) => ({ ...file, signature: second[i] })).filter((file, i) => first[i] !== null && first[i] === second[i]);
    if (!state.files.length) { say(state.texts.unreadable, true); return; }
    say(state.texts.watching);
    pollSoon();
  }
  function pollSoon() {
    clearTimeout(state.timer);
    state.timer = setTimeout(poll, document.hidden ? HIDDEN_POLL_MILLISECONDS : POLL_MILLISECONDS);
  }
  async function poll() {
    if (!state || state.polling) return;
    state.polling = true;
    const now = await readAll(state.files);
    state.polling = false;
    if (!state) return;
    const changed = state.files.filter((file, i) => now[i] !== null && now[i] !== file.signature);
    const kind = changeKind(changed);
    if (kind === 'reload') { end(); location.reload(); return; }
    if (kind === 'sheets') {
      state.files.forEach((file, i) => { if (now[i] !== null) file.signature = now[i]; });
      for (const file of changed) swapSheet(file.url);
      state.pill.classList.remove('flash');
      void state.pill.offsetWidth;
      state.pill.classList.add('flash');
    }
    pollSoon();
  }
  // A style sheet that changed: a new copy of its <link> loads, and the old one goes once it has (no flash of the page unstyled).
  function swapSheet(url) {
    for (const link of document.querySelectorAll('link[rel~="stylesheet"][href]')) {
      if (fileKey(link.href, location.href) !== url) continue;
      const copy = link.cloneNode();
      copy.href = busted(link.href, Date.now(), location.href);
      const done = () => link.remove();
      copy.addEventListener('load', done, { once: true });
      copy.addEventListener('error', done, { once: true });
      link.after(copy);
    }
  }
  const visible = () => { if (state && !document.hidden && state.mode === 'files' && state.files) { clearTimeout(state.timer); poll(); } };

  function countDown() {
    if (!state) return;
    const left = Math.max(0, Math.ceil((state.at - Date.now()) / 1000));
    say(fill(state.texts.every, left));
    if (left <= 0) { end(); location.reload(); return; }
    state.timer = setTimeout(countDown, 250);
  }

  /** Start: `mode` 'files' or 'interval' (every `seconds`); `texts`: { starting, watching, every ($SECONDS$: the seconds left), unreadable, stop }, from the background; `dir`, `lang`: of its language. */
  function start({ mode = 'files', seconds = 5, texts = {}, dir = 'ltr', lang = '' } = {}) {
    end();
    state = { mode, seconds, texts, dir, lang, files: null, timer: 0, polling: false, at: Date.now() + seconds * 1000 };
    showPill();
    if (mode === 'interval') countDown();
    else { say(texts.starting || ''); beginWatching(); }
    document.addEventListener('visibilitychange', visible);
  }
  function end() {
    if (!state) return;
    clearTimeout(state.timer);
    document.removeEventListener('visibilitychange', visible);
    state.host?.remove();
    state = null;
  }

  window.__tabazingLiveReload = { start, stop: end, running: () => !!state, fnv1a, fileKey, busted, watchedFiles, changeKind };
})();
