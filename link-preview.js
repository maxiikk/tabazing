// The link preview on web pages (classic content script, in every frame; utils/link-preview.js before it gives the
// rules): a link opened with the trigger chosen in Settings (Shift+click by default, Alt+click, a long press, hovering,
// a small drag, a middle click) shows in a floating panel over the page, without leaving it. The panel is drawn here,
// in a closed shadow root of one element on the page's top layer; what is in it is the extension's own page
// (markup/peek.html, peek.js), which shows the link itself in a frame, with its header and buttons.
//
// Nothing happens on a page until it is used: the listeners only look at what they are given (no timers, no reading of
// the page), the settings are read the first time a pointer or a key is used here (and again when two seconds old), and
// the panel is made the first time a preview is about to open. A subframe asks the top frame (through the background)
// to show its link. A frame that IS a preview's page (peek.html said so, from the extension's own origin) opens no
// previews: its links open in the preview, and the preview's keys are passed on to it.
//
// Security: only real (isTrusted) input counts, so a page can't open previews by itself. The page can't reach into the
// closed shadow root; the frame's one-time token goes to the extension's origin only, and what the panel and the frame
// say to each other goes through a private MessageChannel. The page can still restyle the one element on its top layer:
// a panel made see-through, moved or covered (to have clicks land in the preview unseen) is closed at once.
//
// Idempotent: declared in the manifest and injected on install/reload: a live copy makes later copies no-ops; one
// orphaned by an extension reload is replaced.
(() => {
  const VERSION = 1;
  const MESSAGE = 'tabazing:link-preview'; // keep in sync with MESSAGE.LINK_PREVIEW in utils/constants.js
  const SHOW = 'tabazing:link-preview-show'; // ...and MESSAGE.LINK_PREVIEW_SHOW
  const PEEK = 'tabazing-peek'; // what this script and markup/peek.html mark their window messages with
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };

  const existing = window.__tabazingLinkPreview;
  if (existing && existing.version === VERSION && existing.alive()) return;
  if (existing) { try { existing.cleanup(); } catch {} }
  const rules = globalThis.__tabazingLinkRules;
  if (!rules) return;
  const { LIMITS } = rules;
  const isTop = window === window.top;
  const extensionOrigin = (() => {
    try { const base = chrome.runtime.getURL(''); return base.startsWith('moz-extension:') ? base.replace(/\/+$/, '') : `chrome-extension://${chrome.runtime.id}`; } catch { return ''; }
  })();
  const send = (message) => {
    if (!alive()) return Promise.resolve(null);
    try { return chrome.runtime.sendMessage({ type: MESSAGE, ...message }).catch(() => null); } catch { return Promise.resolve(null); }
  };
  const reducedMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

  // ------------------------------------------------------------------------------------------------- settings
  let settings = null; // rules.cleanSettings(prefs), once read
  let places = null;   // KEY.LINK_PREVIEW_PLACES
  let settingsAt = 0;
  let reading = null;
  function readSettings(force = false) {
    if (reading) return reading;
    if (!alive() || (!force && Date.now() - settingsAt < 2000)) return Promise.resolve();
    reading = chrome.storage.local.get(['prefs', 'linkPreviewPlaces']).then((stored) => {
      settings = rules.cleanSettings(stored.prefs);
      places = stored.linkPreviewPlaces && typeof stored.linkPreviewPlaces === 'object' ? stored.linkPreviewPlaces : null;
      settingsAt = Date.now();
    }, () => {}).then(() => { reading = null; });
    return reading;
  }
  // A change in the settings (made in Settings, or "Turn off on this site") counts at once, here too.
  function onStorageChanged(changes, area) {
    if (area === 'local' && settings && (changes.prefs || changes.linkPreviewPlaces)) (reading || Promise.resolve()).then(() => readSettings(true));
  }
  // The page's address as far as this frame knows it (a subframe: its top page's origin, where the browser says it).
  const topUrl = () => {
    const ancestors = location.ancestorOrigins;
    return isTop || !ancestors || !ancestors.length ? location.href : ancestors[ancestors.length - 1];
  };
  const enabled = () => !!settings && settings.linkPreview && !framed && alive()
    && !rules.isOffSite(settings.linkPreviewOffSites, location.href) && !rules.isOffSite(settings.linkPreviewOffSites, topUrl());
  const trigger = () => settings.linkPreviewTrigger;
  const linkAt = (event) => rules.linkOf(event.composedPath ? event.composedPath() : [event.target], location.href);

  // ------------------------------------------------------------------------------------------------- triggers
  let press = null;     // a long press under way: { x, y, pointerId, link, timer }
  let hover = null;     // the link the pointer is on: { link, point, timer, warmTimer, keyTimer }
  let dragged = null;   // a link being dragged: { link, x, y }
  let swallowUntil = 0; // the click (and touch menu) that end a long press that opened a preview are the page's no more
  let keyOpened = '';   // the key held for a hover trigger that opened the preview (its letting go is ours)
  let lastPointer = null;

  const point = (event) => ({ x: event.clientX, y: event.clientY });
  const modifiersFree = (event) => !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;

  function onPointerDown(event) {
    if (!event.isTrusted) return;
    readSettings();
    cancelHover();
    cancelPress();
    lastPointer = point(event);
    if (!enabled()) return;
    const kind = trigger();
    if (kind !== 'long-press' && !rules.clickOpens(kind, event)) return;
    const link = linkAt(event);
    if (!link) return;
    warm();
    if (kind === 'long-press' && event.button === 0 && event.isPrimary && modifiersFree(event)) {
      press = { ...point(event), pointerId: event.pointerId, link, timer: setTimeout(longPressed, LIMITS.LONG_PRESS_MILLISECONDS) };
    }
  }
  function onPointerMove(event) {
    if (press && event.pointerId === press.pointerId && !rules.heldStill(press, event.clientX, event.clientY)) cancelPress();
  }
  function cancelPress() { if (press) { clearTimeout(press.timer); press = null; } }
  function longPressed() {
    const done = press;
    press = null;
    if (!done || !enabled() || !done.link.element.isConnected) return;
    swallowUntil = Date.now() + 1500;
    openFrom(done.link, { x: done.x, y: done.y });
  }
  // A Shift (or Alt) press on a link would select text, or start a drag: not when it opens a preview.
  function onMouseDown(event) {
    if (!event.isTrusted || !enabled() || !rules.clickOpens(trigger(), event) || !linkAt(event)) return;
    event.preventDefault();
  }
  function swallow(event) {
    if (swallowUntil < Date.now()) return false;
    if (event.type === 'click') swallowUntil = 0;
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  }
  function onClick(event) {
    if (!event.isTrusted) return;
    if (event.button === 0 && swallow(event)) return;
    if (!enabled() || !rules.clickOpens(trigger(), event)) return;
    const link = linkAt(event);
    if (!link) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    openFrom(link, point(event));
  }
  function onContextMenu(event) {
    if (!event.isTrusted) return;
    if (swallow(event)) return;
    lastPointer = point(event);
    contextLink = linkAt(event);
  }
  let contextLink = null; // the link last right-clicked: "Preview link" opens from it

  function onDragStart(event) {
    cancelPress();
    cancelHover();
    if (!event.isTrusted || !enabled() || trigger() !== 'drag') return;
    const link = linkAt(event);
    if (link) { dragged = { link, x: event.screenX, y: event.screenY }; warm(); }
  }
  function onDragEnd(event) {
    const start = dragged;
    dragged = null;
    if (!start || !event.isTrusted || !enabled()) return;
    const effect = event.dataTransfer ? event.dataTransfer.dropEffect : 'none';
    if (rules.dragOpens(start, { x: event.screenX, y: event.screenY }, effect)) openFrom(start.link, point(event));
  }

  function onMouseOver(event) {
    if (!event.isTrusted) return;
    if (!settings) { readSettings(); return; }
    if (!enabled() || !rules.isHoverTrigger(trigger()) || current) return;
    const link = linkAt(event);
    if (!link) { if (hover && !hover.link.element.contains(event.target)) cancelHover(); return; }
    if (hover && hover.link.element === link.element) return;
    cancelHover();
    hover = { link, point: point(event) };
    hover.warmTimer = setTimeout(warm, LIMITS.WARM_MILLISECONDS);
    const key = rules.hoverKey(trigger());
    if (!key) hover.timer = setTimeout(hovered, settings.linkPreviewHoverDelay);
    else if (heldAlone(event, key)) armKey(key);
  }
  function onMouseOut(event) {
    if (!hover || !event.isTrusted) return;
    const to = event.relatedTarget;
    if (!to || !hover.link.element.contains(to)) cancelHover();
  }
  function onMouseMove(event) { if (hover && event.isTrusted) hover.point = point(event); }
  const heldAlone = (event, key) => (key === 'Shift' ? event.shiftKey && !event.altKey : event.altKey && !event.shiftKey) && !event.ctrlKey && !event.metaKey;
  function armKey(key) {
    if (!hover || hover.keyTimer) return;
    hover.keyTimer = setTimeout(() => { if (hover) { keyOpened = key; hovered(); } }, LIMITS.MODIFIER_HOVER_MILLISECONDS);
  }
  function disarmKey() { if (hover && hover.keyTimer) { clearTimeout(hover.keyTimer); hover.keyTimer = null; } }
  function hovered() {
    const done = hover;
    cancelHover();
    if (done && enabled() && done.link.element.isConnected) openFrom(done.link, done.point);
  }
  function cancelHover() {
    if (!hover) return;
    clearTimeout(hover.timer); clearTimeout(hover.warmTimer); clearTimeout(hover.keyTimer);
    hover = null;
  }

  function onKeyDown(event) {
    if (!event.isTrusted) return;
    if (framed) return;
    if (current && !current.pinned && event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      close('key');
      return;
    }
    readSettings();
    if (!hover || !settings) return;
    const key = rules.hoverKey(trigger());
    if (key && event.key === key && !event.repeat && heldAlone(event, key)) armKey(key);
    else if (event.key !== key) cancelHover();
  }
  function onKeyUp(event) {
    if (!event.isTrusted) return;
    if (keyOpened && event.key === keyOpened) { keyOpened = ''; event.preventDefault(); return; } // (Firefox's menu bar stays shut)
    if (hover && event.key === rules.hoverKey(settings && trigger())) disarmKey();
  }
  const onScroll = () => { cancelHover(); cancelPress(); };
  const onBlur = (event) => { if (event.target === window) { cancelHover(); cancelPress(); keyOpened = ''; } }; // (the window's, not an element's)

  // Getting ready: the worker woken and the panel's page loaded ahead (a hover trigger, or a press that may be one),
  // so the preview shows the moment it is asked for.
  let warmedAt = 0;
  function warm() {
    if (!alive()) return;
    if (isTop && peekPage) prepareSpare();
    if (Date.now() - warmedAt < 10000 && peekPage) return;
    warmedAt = Date.now();
    send({ action: 'warm' }).then((reply) => {
      if (reply && typeof reply.page === 'string') { peekPage = reply.page; if (isTop) prepareSpare(); }
    });
  }

  // ------------------------------------------------------------------------------------------- the preview's page
  // Inside a preview: peek.html, the parent, says so (from the extension's origin; nothing else can send that). Each
  // frame asks its parent at once, addressed to the extension's origin: a parent that isn't the extension never sees it.
  let framed = false;
  let framedNonce = '';  // peek.html's word for this frame: what it goes by in what it tells it
  let framedTitle = null;
  let framedHref = '';
  let framedWatch = null;
  function onWindowMessage(event) {
    const data = event.data;
    if (!data || typeof data !== 'object' || event.origin !== extensionOrigin) return;
    if (data[PEEK] === 'hello' && !isTop && event.source === window.parent && typeof data.nonce === 'string') {
      framedNonce = data.nonce;
      if (!framed) startFramed(); else reportPage();
    }
  }
  function startFramed() {
    framed = true;
    cancelHover(); cancelPress();
    reportPage();
    addEventListener('click', onFramedClick, false);
    addEventListener('keydown', onFramedKey, false);
    addEventListener('popstate', reportPage);
    addEventListener('hashchange', reportPage);
    addEventListener('load', reportPage);
    framedWatch = setInterval(() => { if (location.href !== framedHref) reportPage(); }, 700); // (pages that move on by themselves: history.pushState)
    const watchTitle = () => {
      const title = document.querySelector('title');
      if (!title || framedTitle) return;
      framedTitle = new MutationObserver(reportPage);
      framedTitle.observe(title, { childList: true, characterData: true, subtree: true });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { watchTitle(); reportPage(); }, { once: true });
    else watchTitle();
  }
  const sendFramed = (message) => send({ ...message, nonce: framedNonce });
  let reportTimer = null;
  function reportPage() {
    clearTimeout(reportTimer);
    framedHref = location.href;
    reportTimer = setTimeout(() => {
      const icon = document.querySelector('link[rel~="icon" i]');
      sendFramed({ action: 'page', title: document.title || '', icon: icon ? icon.href : '' });
    }, 30);
  }
  // A link clicked in the preview opens in it (the page's own handlers first: what they took care of is theirs). With
  // Ctrl / ⌘ it opens in a tab, as anywhere.
  function onFramedClick(event) {
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey) return;
    const link = linkAt(event);
    if (!link) return;
    event.preventDefault();
    sendFramed({ action: 'navigate', url: link.url });
  }
  const typingIn = (event) => {
    const target = event.composedPath ? event.composedPath()[0] : event.target;
    return !!target && (target.isContentEditable || /^(input|textarea|select)$/i.test(target.localName || ''));
  };
  function onFramedKey(event) {
    if (!event.isTrusted || event.defaultPrevented) return;
    const action = rules.shortcutOf(event);
    if (!action || (action !== 'close' && typingIn(event))) return;
    event.preventDefault();
    sendFramed({ action: 'key', key: action });
  }

  // ------------------------------------------------------------------------------------------------------ the panel
  const THEMES = {
    dark: {
      header: '#1a202b', surface: '#11151c', bar: 'rgba(255,255,255,.07)', accent: '#7DD3FC',
      shadow: '0 0 0 1px rgba(255,255,255,.09),0 28px 70px -14px rgba(0,0,0,.65),0 10px 28px -10px rgba(0,0,0,.45)',
    },
    light: {
      header: '#ffffff', surface: '#f5f6f8', bar: 'rgba(15,23,42,.07)', accent: '#0B84D8',
      shadow: '0 0 0 1px rgba(15,23,42,.10),0 28px 70px -14px rgba(15,23,42,.38),0 10px 28px -10px rgba(15,23,42,.2)',
    },
  };
  const EASE_OUT = 'cubic-bezier(.05,.7,.1,1)', EASE = 'cubic-bezier(.2,0,0,1)';
  const HANDLE = 8; // px of each edge that resizes (corners: twice that)
  const CURSORS = { top: 'ns-resize', bottom: 'ns-resize', left: 'ew-resize', right: 'ew-resize', 'top-left': 'nwse-resize', 'bottom-right': 'nwse-resize', 'top-right': 'nesw-resize', 'bottom-left': 'nesw-resize' };

  let shell = null;    // the panel's elements, made once
  let peekPage = '';   // markup/peek.html's address (from the background: in Chrome a per-session one)
  let spare = null;    // a peek frame loaded ahead: { frame, loaded }
  let current = null;  // the preview showing (see show())

  const css = (element, styles) => { element.style.cssText = styles; return element; };
  const make = (tag, testid, styles) => { const element = document.createElement(tag); element.dataset.testid = testid; return css(element, styles); };
  const viewport = () => ({ width: document.documentElement.clientWidth || innerWidth, height: innerHeight });

  const HOST_STYLE = 'all:initial;display:block;position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;'
    + 'background:transparent;overflow:visible;z-index:2147483647;pointer-events:none;color-scheme:normal;opacity:1;visibility:visible;transform:none;filter:none';
  function buildShell() {
    const host = make('div', 'link-preview-host', HOST_STYLE + ';display:none');
    try { host.setAttribute('popover', 'manual'); } catch {}
    const root = host.attachShadow({ mode: 'closed' });
    const backdrop = make('div', 'link-preview-backdrop', 'position:absolute;inset:0;background:rgba(6,9,14,.42);pointer-events:auto;opacity:0');
    const box = make('div', 'link-preview-box', 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:auto;outline:none');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const panel = make('div', 'link-preview-panel', 'position:absolute;inset:0;border-radius:14px;overflow:hidden;isolation:isolate');
    const skeleton = make('div', 'link-preview-skeleton', 'position:absolute;inset:0;display:flex;flex-direction:column;pointer-events:none');
    const head = make('div', 'link-preview-skeleton-header', 'height:44px;flex:none;display:flex;align-items:center;gap:10px;padding:0 14px;box-sizing:border-box');
    const bar = (testid, width, height) => make('div', testid, `height:${height}px;width:${width};border-radius:${height / 2}px;flex:none`);
    const icon = bar('link-preview-skeleton-icon', '16px', 16);
    const title = bar('link-preview-skeleton-title', '34%', 10);
    head.append(bar('link-preview-skeleton-button', '18px', 18), bar('link-preview-skeleton-button', '18px', 18), icon, title);
    const progress = make('div', 'link-preview-progress', 'height:2px;flex:none;position:relative;overflow:hidden');
    const progressBar = make('div', 'link-preview-progress-bar', 'position:absolute;top:0;bottom:0;width:35%;border-radius:2px');
    progress.append(progressBar);
    const body = make('div', 'link-preview-skeleton-body', 'flex:1;display:flex;flex-direction:column;gap:12px;padding:28px 32px;box-sizing:border-box;overflow:hidden');
    const lines = ['62%', '88%', '80%', '91%', '45%'].map((width, index) => bar('link-preview-skeleton-line', width, index ? 9 : 16));
    body.append(...lines);
    skeleton.append(head, progress, body);
    panel.append(skeleton);
    box.append(panel);
    const handles = rules.EDGES.map((edge) => {
      const handle = make('div', 'link-preview-resize', handleStyle(edge));
      handle.dataset.edge = edge;
      handle.addEventListener('pointerdown', (event) => startResize(event, edge));
      box.append(handle);
      return handle;
    });
    root.append(backdrop, box);
    backdrop.addEventListener('pointerdown', (event) => { if (event.isTrusted && current && !current.pinned && event.button === 0) close('outside'); });
    backdrop.addEventListener('wheel', (event) => event.preventDefault(), { passive: false }); // (the page doesn't scroll under it)
    shell = { host, root, backdrop, box, panel, skeleton, head, icon, title, progress, progressBar, lines, handles, guard: null };
    return shell;
  }
  function handleStyle(edge) {
    const corner = edge.includes('-'), size = HANDLE * 2, out = -HANDLE / 2;
    const vertical = edge.startsWith('top') ? `top:${out}px` : edge.startsWith('bottom') ? `bottom:${out}px` : `top:${HANDLE}px;bottom:${HANDLE}px`;
    const horizontal = edge.endsWith('left') ? `left:${out}px` : edge.endsWith('right') ? `right:${out}px` : `left:${HANDLE}px;right:${HANDLE}px`;
    const sized = corner ? `width:${size}px;height:${size}px` : edge === 'top' || edge === 'bottom' ? `height:${HANDLE}px` : `width:${HANDLE}px`;
    return `position:absolute;${vertical};${horizontal};${sized};cursor:${CURSORS[edge]};z-index:2;touch-action:none`;
  }
  function paint(theme) {
    const colors = THEMES[theme] || THEMES.dark;
    const { panel, head, skeleton, progress, progressBar, lines, icon, title } = shell;
    panel.style.background = colors.surface;
    panel.style.boxShadow = colors.shadow;
    head.style.background = colors.header;
    skeleton.style.background = colors.surface;
    progress.style.background = colors.header;
    progressBar.style.background = colors.accent;
    for (const element of [...head.children, ...lines]) element.style.background = colors.bar;
    icon.style.borderRadius = '5px';
    title.style.marginInlineStart = '2px';
  }
  function ensureHost() {
    if (!shell) buildShell();
    if (!shell.host.isConnected) (document.documentElement || document).appendChild(shell.host);
    return shell;
  }
  function newFrame() {
    const frame = document.createElement('iframe');
    frame.dataset.testid = 'link-preview-frame';
    frame.setAttribute('allow', 'clipboard-write; fullscreen; autoplay; encrypted-media; picture-in-picture');
    frame.setAttribute('allowfullscreen', '');
    frame.setAttribute('allowtransparency', 'true');
    css(frame, 'all:initial;display:block;position:absolute;inset:0;width:100%;height:100%;border:0;margin:0;padding:0;opacity:0;background:transparent;color-scheme:normal');
    const entry = { frame, loaded: false };
    frame.addEventListener('load', () => { entry.loaded = true; if (current && current.frame === frame) connect(); });
    frame.src = peekPage;
    return entry;
  }
  // A frame loaded ahead, hidden, to take the next preview.
  function prepareSpare() {
    if (!peekPage || (spare && spare.frame.src === peekPage) || !document.documentElement) return;
    ensureHost();
    spare = newFrame();
    spare.frame.style.visibility = 'hidden';
    shell.panel.prepend(spare.frame); // (where it will show: a frame moved elsewhere in the page loads again)
  }

  function themeOf() {
    const chosen = settings ? settings.linkPreviewTheme : 'page';
    if (chosen === 'light' || chosen === 'dark') return chosen;
    for (const element of [document.body, document.documentElement]) {
      if (!element) continue;
      const dark = rules.isDarkColor(getComputedStyle(element).backgroundColor);
      if (dark != null) return dark ? 'dark' : 'light';
    }
    try {
      const scheme = getComputedStyle(document.documentElement).colorScheme || '';
      if (/dark/.test(scheme) && !/light/.test(scheme)) return 'dark';
      if (/light/.test(scheme)) return 'light';
      return matchMedia('(prefers-color-scheme: dark)').matches && /dark/.test(scheme) ? 'dark' : 'light';
    } catch { return 'light'; }
  }

  // ---------------------------------------------------------------------------------------------- opening, closing
  async function openFrom(link, at) {
    cancelHover(); cancelPress();
    if (!alive()) return;
    if (!isTop) { send({ action: 'open', url: link.url }); return; } // the top frame shows it (the background passes it on)
    show({ url: link.url, element: link.element, point: at });
    const reply = await send({ action: 'open', url: link.url });
    if (!current || current.url !== link.url || current.token) return;
    if (!reply || !reply.token || !reply.page) { close('refused'); return; }
    current.token = reply.token;
    peekPage = reply.page;
    if (!current.frame || current.frame.src !== peekPage) replaceFrame();
    connect();
  }

  // Shown at once, before the background has answered: the panel with its skeleton, opening from the link.
  function show({ url, element = null, point: at = null, token = null, page = null }) {
    if (current) close('replaced', true);
    if (page) peekPage = page;
    ensureHost();
    const { host, box, backdrop, panel, skeleton, progressBar } = shell;
    const theme = themeOf();
    paint(theme);
    const site = rules.siteOf(url);
    const perSite = !!(settings && settings.linkPreviewPerSite);
    const rect = rules.placeRect({
      size: settings ? settings.linkPreviewSize : 'remember', position: settings ? settings.linkPreviewPosition : 'center',
      viewport: viewport(), point: at, remembered: rules.rememberedRect(places, site, perSite),
    });
    const entry = spare && spare.frame.src === peekPage && peekPage ? spare : peekPage ? newFrame() : { frame: null, loaded: false };
    spare = null;
    current = {
      url, token, element, theme, site, perSite, rect, restore: null, maximized: false, pinned: false,
      backdrop: !settings || settings.linkPreviewBackdrop, docked: !!settings && /^(left|right)$/.test(settings.linkPreviewPosition) && (!settings || settings.linkPreviewSize !== 'remember' || !rules.rememberedRect(places, site, perSite)),
      entry, frame: entry.frame, port: null, connected: false, ready: false, previousFocus: deepActive(), opening: null,
    };
    if (entry.frame) {
      entry.frame.style.visibility = '';
      entry.frame.style.opacity = '0';
      if (!entry.frame.isConnected || entry.frame.parentNode !== panel) panel.append(entry.frame);
    }
    skeleton.style.display = 'flex';
    skeleton.style.opacity = '1';
    place(rect);
    box.setAttribute('aria-label', site || url);
    host.style.cssText = HOST_STYLE;
    try { if (!host.matches(':popover-open')) host.showPopover(); } catch {}
    setBackdrop();
    current.shimmer = progressBar.animate([{ transform: 'translateX(-110%)' }, { transform: 'translateX(320%)' }], { duration: 1100, iterations: Infinity, easing: EASE });
    animateIn(element, at, rect);
    addEventListener('focusin', onFocusIn, true);
    addEventListener('resize', onResize);
    startGuard();
    focusFrame();
    if (token && entry.frame) connect();
    else if (token) { current.token = token; replaceFrame(); connect(); }
    if (token) current.token = token;
  }
  // The panel's page for this preview: the one loaded ahead if it is ready for it, else a new one.
  function replaceFrame() {
    if (!current) return;
    if (current.frame) current.frame.remove();
    const entry = spare && spare.frame.src === peekPage ? spare : newFrame();
    spare = null;
    entry.frame.style.visibility = '';
    entry.frame.style.opacity = '0';
    current.entry = entry;
    current.frame = entry.frame;
    if (entry.frame.parentNode !== shell.panel) shell.panel.append(entry.frame);
    focusFrame();
  }
  function animateIn(element, at, rect) {
    const { box, backdrop } = shell;
    if (current.backdrop && !current.pinned) backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reducedMotion() ? 80 : 220, easing: EASE });
    if (reducedMotion()) { box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100 }); return; }
    let from = at;
    try { if (element && element.isConnected) { const bounds = element.getBoundingClientRect(); if (bounds.width || bounds.height) from = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }; } } catch {}
    if (current.docked) {
      const side = settings.linkPreviewPosition === 'right' ? 1 : -1;
      box.animate([{ opacity: 0, transform: `translateX(${side * 48}px)` }, { opacity: 1, transform: 'none' }], { duration: 240, easing: EASE_OUT });
      return;
    }
    const centerX = rect.x + rect.width / 2, centerY = rect.y + rect.height / 2;
    const dx = from ? (from.x - centerX) * 0.55 : 0, dy = from ? (from.y - centerY) * 0.55 : 24;
    box.animate([
      { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(.62)` },
      { opacity: 1, offset: 0.45 },
      { opacity: 1, transform: 'none' },
    ], { duration: 260, easing: EASE_OUT });
  }

  // The frame has loaded and the background has given the token: hand it to the frame, addressed to the extension
  // (a frame the page swapped for its own never gets it), with the private channel everything else goes through.
  function connect() {
    if (!current || current.connected || !current.token || !current.entry.loaded || !current.frame) return;
    const target = current.frame.contentWindow;
    if (!target) return;
    const channel = new MessageChannel();
    current.port = channel.port1;
    current.port.onmessage = onPeekMessage;
    current.connected = true;
    try {
      target.postMessage({ [PEEK]: 'connect', token: current.token, url: current.url, theme: current.theme, state: state() }, extensionOrigin, [channel.port2]);
    } catch { current.connected = false; }
  }
  const state = () => (current ? { pinned: current.pinned, maximized: current.maximized, backdrop: current.backdrop } : {});
  const tell = (message) => { try { if (current && current.port) current.port.postMessage(message); } catch {} };

  function onPeekMessage(event) {
    const data = event.data;
    if (!current || !data || typeof data !== 'object') return;
    switch (data.type) {
      case 'ready': return ready(data.title);
      case 'title': if (typeof data.title === 'string') shell.box.setAttribute('aria-label', data.title.slice(0, 300)); return;
      case 'close': return close(data.reason === 'tab' ? 'tab' : 'peek');
      case 'drag': return drag(data);
      case 'maximize': return toggleMaximized();
      case 'pin': current.pinned = !current.pinned; setBackdrop(); tell({ type: 'state', state: state() }); return;
      case 'backdrop': current.backdrop = !current.backdrop; setBackdrop(true); tell({ type: 'state', state: state() }); return;
      case 'expand': return expand();
      default:
    }
  }
  function ready(title) {
    if (!current || current.ready) return;
    current.ready = true;
    if (typeof title === 'string' && title) shell.box.setAttribute('aria-label', title.slice(0, 300));
    const { skeleton } = shell;
    const frame = current.frame;
    frame.style.opacity = '1';
    frame.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reducedMotion() ? 0 : 140, easing: EASE });
    const fade = skeleton.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reducedMotion() ? 0 : 160, easing: EASE });
    const hide = () => { if (current && current.ready) { skeleton.style.display = 'none'; if (current.shimmer) current.shimmer.cancel(); } };
    fade.onfinish = hide;
    setTimeout(hide, 400);
    focusFrame();
  }
  function setBackdrop(animate = false) {
    const { backdrop } = shell;
    const on = !!current && current.backdrop && !current.pinned;
    backdrop.style.background = on ? 'rgba(6,9,14,.42)' : 'transparent';
    backdrop.style.pointerEvents = current && !current.pinned ? 'auto' : 'none'; // (a click outside closes it, but pinned)
    if (animate && !reducedMotion()) backdrop.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 160, easing: EASE });
    backdrop.style.opacity = '1';
  }
  function place(rect) {
    const { box } = shell;
    box.style.left = rect.x + 'px';
    box.style.top = rect.y + 'px';
    box.style.width = rect.width + 'px';
    box.style.height = rect.height + 'px';
    if (current) current.rect = rect;
  }
  function animateTo(rect) {
    const from = current.rect;
    place(rect);
    if (reducedMotion()) return;
    shell.box.animate([
      { left: from.x + 'px', top: from.y + 'px', width: from.width + 'px', height: from.height + 'px' },
      { left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px' },
    ], { duration: 200, easing: EASE });
  }
  function toggleMaximized() {
    if (current.maximized) { current.maximized = false; animateTo(rules.fitRect(current.restore || current.rect, viewport())); }
    else { current.restore = current.rect; current.maximized = true; animateTo(rules.maximizedRect(viewport())); }
    tell({ type: 'state', state: state() });
  }
  // "Open in a new tab": the panel grows to the whole window, then the tab takes over.
  function expand() {
    if (!current || reducedMotion()) return;
    const { box, backdrop } = shell;
    const size = viewport();
    const from = current.rect;
    box.animate([
      { left: from.x + 'px', top: from.y + 'px', width: from.width + 'px', height: from.height + 'px' },
      { left: '0px', top: '0px', width: size.width + 'px', height: size.height + 'px' },
    ], { duration: 180, easing: EASE, fill: 'forwards' });
    backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' });
  }

  // Moved by its header (peek.js passes on how far the pointer went), resized by its edges.
  let moving = null;
  function drag(data) {
    if (data.phase === 'start') { moving = { ...current.rect }; return; }
    if (!moving) return;
    if (data.phase === 'move' && Number.isFinite(data.dx) && Number.isFinite(data.dy)) {
      current.maximized = false;
      current.docked = false;
      place(rules.moveRect(moving, data.dx, data.dy, viewport()));
    }
    if (data.phase === 'end') { moving = null; if (data.moved) remember(); tell({ type: 'state', state: state() }); }
  }
  function startResize(event, edge) {
    if (!event.isTrusted || !current || event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    try { handle.setPointerCapture(event.pointerId); } catch {}
    const start = { ...current.rect }, x = event.clientX, y = event.clientY;
    if (current.frame) current.frame.style.pointerEvents = 'none';
    let frameRequest = 0;
    const move = (moved) => {
      cancelAnimationFrame(frameRequest);
      frameRequest = requestAnimationFrame(() => {
        if (!current) return;
        current.maximized = false;
        current.docked = false;
        place(rules.resizeRect(start, edge, moved.clientX - x, moved.clientY - y, viewport()));
      });
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      if (!current) return;
      if (current.frame) current.frame.style.pointerEvents = '';
      remember();
      tell({ type: 'state', state: state() });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
  // Where it was moved or resized to, for next time ('remember' size).
  function remember() {
    if (!current || !alive()) return;
    places = rules.rememberPlace(places, current.perSite ? current.site : '', current.rect, Date.now());
    try { chrome.storage.local.set({ linkPreviewPlaces: places }).catch(() => {}); } catch {}
  }
  function onResize() {
    if (!current) return;
    const size = viewport();
    if (current.maximized) place(rules.maximizedRect(size));
    else if (current.docked) place(rules.placeRect({ size: settings.linkPreviewSize === 'remember' ? 'medium' : settings.linkPreviewSize, position: settings.linkPreviewPosition, viewport: size }));
    else place(rules.fitRect(current.rect, size));
  }

  // The keyboard stays in the preview while it is open (not pinned): it goes back there when the page would take it.
  const deepActive = () => { let element = document.activeElement; while (element && element.shadowRoot && element.shadowRoot.activeElement) element = element.shadowRoot.activeElement; return element; };
  function onFocusIn(event) {
    if (!current || current.pinned || event.target === shell.host) return;
    focusFrame(true);
  }
  function focusFrame(wrap = false) {
    if (!current || !current.frame) return;
    try { current.frame.focus({ preventScroll: true }); } catch {}
    tell({ type: 'focus', wrap });
  }

  // Is the panel really what is on screen? The page can't reach into it, but it can restyle or cover its one element:
  // a panel hidden that way could take clicks meant for the page. Checked while it is open; such a panel closes.
  function startGuard() {
    stopGuard();
    let strikes = 0;
    shell.guard = setInterval(() => {
      if (!current) return stopGuard();
      strikes = shown() ? 0 : strikes + 1;
      if (strikes >= 2) close('hidden');
    }, 250);
  }
  function stopGuard() { if (shell && shell.guard) { clearInterval(shell.guard); shell.guard = null; } }
  function shown() {
    const { host, box } = shell;
    if (!host.isConnected || document.visibilityState !== 'visible') return document.visibilityState !== 'visible';
    const style = getComputedStyle(host);
    if (style.display === 'none' || style.visibility !== 'visible' || parseFloat(style.opacity) < 1 || (style.transform && style.transform !== 'none')
      || (style.filter && style.filter !== 'none') || (style.clipPath && style.clipPath !== 'none') || (style.mixBlendMode && style.mixBlendMode !== 'normal')) return false;
    for (const element of [document.documentElement, document.body]) {
      if (!element) continue;
      const outer = getComputedStyle(element);
      if (parseFloat(outer.opacity || '1') < 1 || (outer.filter && outer.filter !== 'none')) return false;
    }
    const bounds = box.getBoundingClientRect(), size = viewport();
    const x = Math.min(Math.max(bounds.left + bounds.width / 2, 1), size.width - 1), y = Math.min(Math.max(bounds.top + 22, 1), size.height - 1);
    const found = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : host;
    return !found || found === host;
  }

  function close(reason, quick = false) {
    if (!current) return;
    const closing = current;
    current = null;
    moving = null;
    removeEventListener('focusin', onFocusIn, true);
    removeEventListener('resize', onResize);
    stopGuard();
    if (closing.token && reason !== 'background') send({ action: 'close', token: closing.token });
    try { if (closing.port) { closing.port.postMessage({ type: 'closing' }); closing.port.close(); } } catch {}
    const { host, box, backdrop, skeleton } = shell;
    const focusWasInside = document.activeElement === host;
    const finish = () => {
      if (current) return; // (another preview opened meanwhile, in the same panel)
      if (closing.frame) closing.frame.remove();
      if (closing.shimmer) closing.shimmer.cancel();
      skeleton.style.display = 'flex';
      try { if (host.matches(':popover-open')) host.hidePopover(); } catch {}
      host.style.cssText = HOST_STYLE + ';display:none';
    };
    if (quick) { if (closing.frame) closing.frame.remove(); }
    else if (reducedMotion() || reason === 'hidden') finish();
    else {
      const duration = reason === 'tab' ? 120 : 150;
      box.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: reason === 'tab' ? 'none' : 'scale(.97)' }], { duration, easing: EASE, fill: 'forwards' }).onfinish = (animation) => {
        if (!current) { finish(); box.getAnimations().forEach((running) => running.cancel()); backdrop.getAnimations().forEach((running) => running.cancel()); }
        void animation;
      };
      backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: EASE, fill: 'forwards' });
    }
    if (quick) return;
    if (focusWasInside && reason !== 'tab') {
      const target = closing.element && closing.element.isConnected ? closing.element : closing.previousFocus;
      try { if (target && target.focus) target.focus({ preventScroll: true }); } catch {}
    }
  }

  // The background: show a link (a subframe's, the right-click menu's, the palette's), or close.
  function onRuntimeMessage(message, sender, respond) {
    if (!message || message.type !== SHOW || !isTop) return false;
    if (message.close) { if (!message.token || (current && current.token === message.token)) close('background'); respond({ ok: true }); return false; }
    const url = rules.previewableUrl(message.url);
    if (!url || typeof message.token !== 'string' || typeof message.page !== 'string') { respond({ ok: false }); return false; }
    readSettings(true).then(() => {
      const link = contextLink && contextLink.url === url ? contextLink : null;
      show({ url, element: link ? link.element : null, point: link ? lastPointer : null, token: message.token, page: message.page });
    });
    respond({ ok: true });
    return false;
  }

  // ------------------------------------------------------------------------------------------------------ wiring
  const LISTENERS = [
    ['pointerdown', onPointerDown, { capture: true, passive: true }],
    ['pointermove', onPointerMove, { capture: true, passive: true }],
    ['pointerup', cancelPress, { capture: true, passive: true }],
    ['pointercancel', cancelPress, { capture: true, passive: true }],
    ['mousedown', onMouseDown, true],
    ['click', onClick, true],
    ['auxclick', onClick, true],
    ['contextmenu', onContextMenu, true],
    ['mouseover', onMouseOver, { capture: true, passive: true }],
    ['mouseout', onMouseOut, { capture: true, passive: true }],
    ['mousemove', onMouseMove, { capture: true, passive: true }],
    ['keydown', onKeyDown, true],
    ['keyup', onKeyUp, true],
    ['dragstart', onDragStart, { capture: true, passive: true }],
    ['dragend', onDragEnd, { capture: true, passive: true }],
    ['scroll', onScroll, { capture: true, passive: true }],
    ['blur', onBlur, true],
    ['pagehide', () => { if (current) close('hidden', true); }, false],
    ['message', onWindowMessage, false],
  ];
  for (const [type, listener, options] of LISTENERS) addEventListener(type, listener, options);
  try { chrome.runtime.onMessage.addListener(onRuntimeMessage); } catch {}
  try { chrome.storage.onChanged.addListener(onStorageChanged); } catch {}
  if (!isTop && extensionOrigin) { try { window.parent.postMessage({ [PEEK]: 'ask' }, extensionOrigin); } catch {} }

  function cleanup() {
    for (const [type, listener, options] of LISTENERS) removeEventListener(type, listener, options);
    for (const [type, listener] of [['click', onFramedClick], ['keydown', onFramedKey], ['popstate', reportPage], ['hashchange', reportPage], ['load', reportPage]]) removeEventListener(type, listener, false);
    if (framedTitle) framedTitle.disconnect();
    clearInterval(framedWatch);
    try { chrome.runtime.onMessage.removeListener(onRuntimeMessage); } catch {}
    try { chrome.storage.onChanged.removeListener(onStorageChanged); } catch {}
    cancelHover(); cancelPress();
    if (current) close('cleanup', true);
    stopGuard();
    if (shell) shell.host.remove();
  }
  window.__tabazingLinkPreview = Object.freeze({
    version: VERSION, alive, cleanup,
    // for the tests (the page never sees this window's properties: content scripts have their own)
    test: { root: () => shell && shell.root, current: () => current, show, close, readSettings, isFramed: () => framed },
  });
})();
