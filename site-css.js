// Site CSS & JS's styles in a page (classic content script, every frame, from document_start): the CSS of the rules that are on
// and apply to this frame's address (KEY.SITE_CSS: [{ id, match, css }], written by the background in the rules' order), as
// constructed style sheets after the page's own (a page's Content Security Policy can't refuse them). Nothing flashes
// unstyled: until they are read, a page still loading is drawn see-through (opacity, which leaves what it has focusable; at
// most HOLD_MILLISECONDS), so the browser goes on showing what it showed before. A change to the rules (saved, turned off,
// deleted) changes them at once, without a reload. The editor (site-code.js, in this world too) shows a rule as it is typed
// (`preview`) and undoes it.
// Registered by the background only while some rule has CSS (utils/site-code-scripts.js), and put in open pages it applies to.
(() => {
  const STORAGE_KEY = 'siteCss'; // KEY.SITE_CSS in utils/constants.js
  const HOLD_MILLISECONDS = 1500;
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingSiteCss;
  if (existing && existing.alive()) { existing.refresh(); return; }
  if (existing) existing.stop();

  let entries = []; // what the background wrote
  const previews = new Map(); // rule id -> the CSS shown instead of its own while it is edited ('' shows none)
  const sheets = new Map(); // rule id -> { css, sheet } (a CSSStyleSheet, or a <style> where one can't be adopted)
  let stopped = false;
  const address = () => location.href.replace(/#.*$/s, '');
  // (`top`: the elements kept hidden with the page tools, which were hidden in the page itself, not in its frames)
  const applies = (entry) => { if (entry.top && window !== window.top) return false; try { return new RegExp(entry.match).test(address()); } catch { return false; } };

  // The style sheets wanted, in order: each rule's that applies here (its preview while edited), then previews of rules not saved yet.
  function wanted() {
    const out = [];
    for (const entry of entries) {
      if (previews.has(entry.id)) continue;
      if (typeof entry.css === 'string' && entry.css && applies(entry)) out.push({ id: entry.id, css: entry.css });
    }
    for (const [id, css] of previews) if (css) out.push({ id, css });
    const order = new Map(entries.map((entry, index) => [entry.id, index]));
    return out.sort((a, b) => (order.has(a.id) ? order.get(a.id) : Infinity) - (order.has(b.id) ? order.get(b.id) : Infinity));
  }
  let adoptable = true;
  function sheetFor(id, css) {
    const known = sheets.get(id);
    if (known && known.css === css) return known;
    if (known && known.sheet instanceof CSSStyleSheet) { try { known.sheet.replaceSync(css); known.css = css; return known; } catch {} }
    if (known && known.sheet.nodeType === 1) { known.sheet.textContent = css; known.css = css; return known; }
    let sheet = null;
    if (adoptable) { try { sheet = new CSSStyleSheet(); sheet.replaceSync(css); } catch { sheet = null; } }
    if (!sheet) {
      sheet = document.createElement('style');
      sheet.dataset.testid = 'site-css-style';
      sheet.dataset.windowfulSiteCss = id;
      sheet.textContent = css;
    }
    const made = { css, sheet };
    sheets.set(id, made);
    return made;
  }
  function apply() {
    if (stopped) return;
    const list = wanted();
    const keep = new Set(list.map((item) => item.id));
    for (const [id, made] of sheets) if (!keep.has(id)) { if (made.sheet.nodeType === 1) made.sheet.remove(); sheets.delete(id); }
    const made = list.map((item) => sheetFor(item.id, item.css));
    const constructed = made.filter((item) => item.sheet instanceof CSSStyleSheet).map((item) => item.sheet);
    try {
      if (adoptable) {
        const ours = new Set([...sheets.values()].map((item) => item.sheet));
        const others = [...document.adoptedStyleSheets].filter((sheet) => !ours.has(sheet) && !sheet.__windowfulSiteCss);
        constructed.forEach((sheet) => { sheet.__windowfulSiteCss = true; });
        document.adoptedStyleSheets = [...others, ...constructed];
      }
    } catch {
      // (a browser where this world can't adopt sheets in the page's document: <style> elements instead)
      adoptable = false;
      for (const [id, item] of [...sheets]) if (item.sheet instanceof CSSStyleSheet) sheets.delete(id);
      return apply();
    }
    const parent = document.head || document.documentElement;
    for (const item of made) {
      if (item.sheet.nodeType !== 1) continue;
      if (!parent) { requestAnimationFrame(apply); return; }
      parent.append(item.sheet); // (in order, after the page's own)
      watch();
    }
  }
  // Pages that rebuild their <head> can drop <style> elements: put back when that happens.
  const watcher = new MutationObserver(() => {
    if ([...sheets.values()].some((item) => item.sheet.nodeType === 1 && !item.sheet.isConnected)) apply();
  });
  let watched = null;
  function watch() {
    const parent = document.head || document.documentElement;
    if (!parent || watched === parent) return;
    watched = parent;
    watcher.observe(parent, { childList: true });
    if (parent !== document.documentElement) watcher.observe(document.documentElement, { childList: true });
  }
  function read() {
    if (!alive()) { release(); return Promise.resolve(); }
    return chrome.storage.local.get(STORAGE_KEY).then((stored) => {
      entries = Array.isArray(stored[STORAGE_KEY]) ? stored[STORAGE_KEY].filter((entry) => entry && typeof entry.id === 'string') : [];
      apply();
    }, () => {}).finally(release);
  }
  // The page kept from showing while the rules are read: a constructed sheet, which no Content Security Policy refuses.
  let holder = null, holdTimer = 0;
  function hold() {
    if (document.readyState !== 'loading' || !document.adoptedStyleSheets) return;
    try {
      holder = new CSSStyleSheet();
      holder.replaceSync('html { opacity: 0 !important; }');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, holder];
      holdTimer = setTimeout(release, HOLD_MILLISECONDS);
    } catch { holder = null; }
  }
  function release() {
    clearTimeout(holdTimer);
    if (!holder) return;
    const sheet = holder;
    holder = null;
    try { document.adoptedStyleSheets = [...document.adoptedStyleSheets].filter((item) => item !== sheet); } catch {}
  }
  function onChanged(changes, area) {
    if (area !== 'local' || !changes[STORAGE_KEY]) return;
    if (!alive()) { stop(); return; }
    entries = Array.isArray(changes[STORAGE_KEY].newValue) ? changes[STORAGE_KEY].newValue : [];
    apply();
  }
  // A single-page app moving to another address: the rules for that one.
  let lastAddress = address();
  const checkAddress = () => { if (address() !== lastAddress) { lastAddress = address(); apply(); } };
  const timer = setInterval(checkAddress, 1000);
  window.addEventListener('popstate', checkAddress);
  window.addEventListener('hashchange', checkAddress);
  function stop() {
    stopped = true;
    release();
    clearInterval(timer);
    watcher.disconnect();
    window.removeEventListener('popstate', checkAddress);
    window.removeEventListener('hashchange', checkAddress);
    try { chrome.storage.onChanged.removeListener(onChanged); } catch {}
    for (const item of sheets.values()) if (item.sheet.nodeType === 1) item.sheet.remove();
    try { document.adoptedStyleSheets = [...document.adoptedStyleSheets].filter((sheet) => !sheet.__windowfulSiteCss); } catch {}
    sheets.clear();
    if (window.__tabazingSiteCss === api) delete window.__tabazingSiteCss;
  }
  const api = {
    alive, stop,
    refresh: () => read(),
    /** Show `css` for rule `id` instead of what is saved (`null`: back to what is saved). */
    preview(id, css) {
      if (typeof id !== 'string') return;
      if (css === null || css === undefined) previews.delete(id); else previews.set(id, String(css));
      apply();
    },
    /** The rules whose CSS is in this page now (their ids). */
    applied: () => [...sheets.keys()],
  };
  window.__tabazingSiteCss = api;
  chrome.storage.onChanged.addListener(onChanged);
  hold();
  read();
})();
