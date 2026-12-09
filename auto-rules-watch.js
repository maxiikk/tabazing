// Automatic download rules' watcher (utils/auto-rules-runner.js registers it for the sites the rules name, and puts it in
// their open pages when the rules change). It asks the background which rules run here; if any, it says what files the
// page has as it loads (pictures with their natural sizes, videos, sounds, links), and, for a rule that wants what comes
// later, what appears after (a MutationObserver: infinite feeds), in batches. The background decides what to download.
// Asked to (`scan`: a rule's Test or Run), it says everything the page has now. Self-contained: a plain content script.
(() => {
  const TYPE = 'tabazing:auto-rules'; // MESSAGE.AUTO_RULES (utils/constants.js)
  const BATCH_MILLISECONDS = 800;
  const LOAD_MILLISECONDS = 5000; // pictures that finish loading this soon still count as the page's own
  const ITEMS_MAX = 500;
  const OLD = window.__tabazingAutoRules;
  if (OLD && typeof OLD.refresh === 'function') { OLD.refresh(); return; }

  const visit = Math.random().toString(36).slice(2, 10);
  const reported = new Set();
  const waiting = new WeakSet();
  let pending = [], pendingPhase = 'load', timer = 0, observer = null, rules = [], started = 0;
  const send = (message) => { try { return chrome.runtime.sendMessage({ type: TYPE, ...message }).catch(() => null); } catch { return Promise.resolve(null); } };
  const absolute = (href) => {
    if (!href || /^\s*(?:data|blob|javascript):/i.test(href)) return '';
    try { const url = new URL(href, document.baseURI); return /^https?:$/.test(url.protocol) ? url.href.replace(/#.*$/s, '') : ''; } catch { return ''; }
  };

  // What one element is, as a file the rules may want (an <img> not loaded yet: once it is).
  function itemsOf(element, phase, all) {
    const found = [];
    const tag = element.localName;
    if (tag === 'img') {
      const url = absolute(element.currentSrc || element.src);
      if (!url) return found;
      if (!element.complete || !element.naturalWidth) {
        if (!all && !waiting.has(element)) {
          waiting.add(element);
          element.addEventListener('load', () => queue([element], Date.now() - started < LOAD_MILLISECONDS ? 'load' : 'new'), { once: true });
        }
        if (!all) return found;
      }
      found.push({ url, kind: 'image', width: element.naturalWidth || 0, height: element.naturalHeight || 0 });
    } else if (tag === 'video' || tag === 'audio') {
      for (const source of [element, ...element.querySelectorAll('source')]) {
        const url = absolute(source.currentSrc || source.src || source.getAttribute('src'));
        if (url) found.push({ url, kind: tag, width: element.videoWidth || 0, height: element.videoHeight || 0 });
      }
    } else if (tag === 'a') {
      const url = absolute(element.getAttribute('href'));
      if (url) found.push({ url, link: true });
    }
    return found;
  }
  const SELECTOR = 'img, video, audio, a[href]';
  function collect(roots, phase, all) {
    const items = [];
    for (const root of roots) {
      if (!root || root.nodeType !== 1) continue;
      const elements = root.matches(SELECTOR) ? [root, ...root.querySelectorAll(SELECTOR)] : root.querySelectorAll(SELECTOR);
      for (const element of elements) {
        for (const item of itemsOf(element, phase, all)) items.push(item);
        if (items.length >= ITEMS_MAX * 4) return items;
      }
    }
    return items;
  }
  function queue(roots, phase) {
    for (const item of collect(roots, phase, false)) {
      if (reported.has(item.url)) continue;
      reported.add(item.url);
      pending.push(item);
    }
    if (phase === 'new') pendingPhase = 'new';
    if (!pending.length) return;
    clearTimeout(timer);
    timer = setTimeout(flush, BATCH_MILLISECONDS);
  }
  function flush() {
    const items = pending.splice(0, ITEMS_MAX);
    const phase = pendingPhase;
    pendingPhase = 'load';
    if (items.length) send({ action: 'found', items, phase, visit });
    if (pending.length) timer = setTimeout(flush, BATCH_MILLISECONDS);
  }

  async function start() {
    const answer = await send({ action: 'hello' });
    rules = answer && Array.isArray(answer.rules) ? answer.rules : [];
    if (observer) { observer.disconnect(); observer = null; }
    if (!rules.length) return;
    started = Date.now();
    queue([document.documentElement], 'load');
    if (!rules.some((rule) => rule.when === 'new')) return;
    observer = new MutationObserver((records) => {
      const roots = [];
      for (const record of records) {
        if (record.type === 'attributes') roots.push(record.target);
        else for (const node of record.addedNodes) if (node.nodeType === 1) roots.push(node);
      }
      if (roots.length) queue(roots, 'new');
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'href'] });
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!message || message.type !== TYPE || message.action !== 'scan') return undefined;
    const items = [];
    const seen = new Set();
    for (const item of collect([document.documentElement], 'load', true)) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      items.push(item);
      if (items.length >= ITEMS_MAX) break;
    }
    respond({ items });
    return false;
  });
  window.__tabazingAutoRules = { refresh: () => { reported.clear(); start(); } };
  start();
})();
