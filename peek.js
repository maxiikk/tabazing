// The link preview's page (markup/peek.html), which link-preview.js puts in its panel on the web page: a slim header
// (back, forward, reload, the page's icon, title and address, open in a tab, pin, more, maximize, close) over what the
// link shows: the page itself in a frame, or, for a direct link to a file, a picture (fitted; a click shows it at its
// real size), a video or a song with the browser's controls, a PDF in the browser's viewer, a YouTube or Vimeo video
// in its player. A page that refuses to be framed (the background lets it for this preview only:
// utils/link-preview-tabs.js) and still isn't shown gets "This site can’t be previewed", with "Open in a new tab".
//
// How it is wired:
//   - the panel (link-preview.js, on the page) loads this page ahead (hidden), then hands it a one-time token and a
//     private MessageChannel port, by a window message addressed to the extension's origin ('connect'). With the
//     token, the background says which link to show ('claim') and lets the sites framed here be shown.
//   - the page in the frame runs link-preview.js too: it asks its parent ('ask'); this page answers ('hello', with a
//     nonce) only to its own frame. That frame then says, straight to this page (chrome.runtime messages reach every
//     extension page), where it is ('page': its address as the browser says it, title, icon), the links clicked in it
//     ('navigate': they open here) and the preview's keys pressed in it ('key').
//   - what concerns the panel (close, move, maximize, pin, dim) goes to it through the port; what concerns tabs to the
//     background. A port to the background stays open while the preview is: its closing ends the preview there (and
//     the rules that let pages be framed).
// The preview keeps its own history (back / forward): each page is shown in a new frame, so the tab's history is left
// as it was.
import { MESSAGE } from './utils/constants.js';
import { loadLang, localizePage } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { IS_FIREFOX } from './utils/browser.js';
import './utils/link-preview.js';

const rules = globalThis.__tabazingLinkRules;
const PEEK = 'tabazing-peek'; // what this page and link-preview.js mark their window messages with
const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-presentation';
const ALLOW = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';
const BLOCKED_MILLISECONDS = 1500; // a page loaded that hasn't said where it is by then: the browser refused to show it
const PEEK_PORT = 'tabazing-peek'; // (utils/link-preview-tabs.js PEEK_PORT)
const NOTICE_MILLISECONDS = 2400;
const TOOLTIP_MILLISECONDS = 450;
const IS_MAC = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');

const byId = (id) => document.getElementById(id);
const header = byId('header'), content = byId('content'), progress = byId('progress'), menu = byId('menu'), more = byId('more');
const notice = byId('notice'), tooltip = byId('tooltip');
const make = (tag, className, testid, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.dataset.testid = testid;
  if (text != null) element.textContent = text;
  return element;
};

const peek = {
  port: null,       // the panel's (link-preview.js) end of the private channel
  token: '',
  tabId: -1,
  site: '',         // the site of the page the preview is on ("Turn off on …")
  entries: [],      // the preview's history: { url, title, icon, plain }
  index: -1,
  view: null,       // what shows: { kind, url, frame, nonce, reported, blockedTimer }
  pinned: false, maximized: false, backdrop: true,
  closing: false,
};
const entry = () => peek.entries[peek.index] || null;
const send = (message) => {
  try { return chrome.runtime.sendMessage({ type: MESSAGE.LINK_PREVIEW, ...message }).catch(() => null); } catch { return Promise.resolve(null); }
};

// Listening from the very start: the panel's 'connect' may come before the language is read.
addEventListener('message', onWindowMessage);
chrome.runtime.onMessage.addListener(onRuntimeMessage);
const started = (async () => {
  const stored = await chrome.storage.local.get('prefs').catch(() => ({}));
  applyAccent(stored.prefs && stored.prefs.accent);
  await loadLang();
  localizePage();
  for (const kbd of document.querySelectorAll('kbd[data-shortcut]')) kbd.textContent = rules.shortcutText(kbd.dataset.shortcut, IS_MAC);
  for (const button of header.querySelectorAll('.icon-button[data-action]')) {
    const shortcut = SHORTCUT_OF[button.dataset.action];
    if (shortcut) button.setAttribute('aria-keyshortcuts', rules.SHORTCUTS[shortcut].replace('Control', IS_MAC ? 'Meta' : 'Control'));
  }
})();
const SHORTCUT_OF = { back: 'back', forward: 'forward', reload: 'reload', tab: 'tab', pin: 'pin', maximize: 'maximize', close: 'close' };

function onWindowMessage(event) {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data[PEEK] === 'connect' && event.source === window.parent && !peek.port && !peek.closing && event.ports && event.ports[0] && typeof data.token === 'string') {
    connect(data, event.ports[0]);
  } else if (data[PEEK] === 'ask' && peek.view && peek.view.frame && event.source === peek.view.frame.contentWindow) {
    // (answered to that frame's origin only: what it says next goes through the browser, which names its sender)
    peek.view.asked = true;
    clearTimeout(peek.view.blockedTimer);
    event.source.postMessage({ [PEEK]: 'hello', nonce: peek.view.nonce }, event.origin && event.origin !== 'null' ? event.origin : '*');
  }
}

async function connect(data, port) {
  peek.port = port;
  port.onmessage = onPanelMessage;
  document.documentElement.dataset.theme = data.theme === 'light' ? 'light' : 'dark';
  applyState(data.state);
  await started;
  const reply = await send({ action: 'claim', token: data.token });
  if (!reply || typeof reply.url !== 'string') { tellPanel({ type: 'close' }); peek.port = null; return; }
  peek.token = data.token;
  peek.tabId = reply.tabId;
  peek.site = reply.site || '';
  byId('turn-off').hidden = !peek.site;
  menu.querySelector('.menu-separator').hidden = !peek.site;
  byId('turn-off-text').textContent = translate('peekTurnOff', { site: peek.site });
  holdPort();
  navigate(reply.url, { history: 'push' });
  requestAnimationFrame(() => tellPanel({ type: 'ready', title: titleOf(entry()) }));
}
// The port that keeps the preview open in the background. It also drops when the background's worker is stopped (idle):
// connected again, the worker takes it back by the token. One the background refuses (the preview is over) is let go.
function holdPort() {
  if (peek.closing || !peek.token) return;
  let accepted = false;
  const port = chrome.runtime.connect({ name: PEEK_PORT });
  port.onMessage.addListener((message) => { if (message && message.ok) accepted = true; });
  port.onDisconnect.addListener(() => { if (accepted && !peek.closing) setTimeout(holdPort, 100); });
  port.postMessage({ token: peek.token });
}
const tellPanel = (message) => { try { if (peek.port) peek.port.postMessage(message); } catch {} };

// --------------------------------------------------------------------------------------------- what the link shows
/**
 * Show `url`: history 'push' (a new page), 'replace' (the same place) or 'none' (back / forward / reload). `plain`:
 * a YouTube or Vimeo address shows its page, not only its player (what a click in the player opens).
 */
function navigate(text, { history = 'push', plain = false } = {}) {
  const url = rules.previewableUrl(text);
  if (!url) return;
  if (history === 'push') { peek.entries.splice(peek.index + 1, Infinity, { url, title: '', icon: '', plain }); peek.index = peek.entries.length - 1; }
  else if (history === 'replace' && entry()) Object.assign(entry(), { url, title: '', icon: '', plain });
  closeMenu();
  showView(url, plain);
  drawHeader();
}

function showView(url, plain) {
  leaveView();
  const embed = plain ? '' : rules.embedUrl(url);
  const kind = embed ? 'embed' : rules.mediaKind(url) || 'page';
  const view = peek.view = { kind, url, frame: null, nonce: randomNonce(), reported: false, asked: false, blockedTimer: null };
  content.className = 'content';
  content.dataset.kind = kind;
  if (kind === 'image') return showImage(view);
  if (kind === 'video' || kind === 'audio') return showPlayer(view);
  const frame = make('iframe', kind === 'page' ? 'page' : kind === 'embed' ? 'embed' : 'document', 'peek-frame');
  frame.setAttribute('allow', ALLOW);
  frame.setAttribute('allowfullscreen', '');
  if (kind !== 'pdf') frame.setAttribute('sandbox', SANDBOX); // (no going to the top: a page can't take the tab away; a PDF viewer won't run sandboxed)
  frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  frame.title = hostOf(url);
  view.frame = frame;
  setLoading(true);
  // Every page the frame loads asks who hosts it (link-preview.js), before it has loaded. One that hasn't is the browser's
  // error page (it refused to frame the site), unless it says so a little later, or it holds frames of its own.
  frame.addEventListener('load', () => {
    if (peek.view !== view) return;
    setLoading(false);
    const asked = view.asked;
    view.asked = false;
    clearTimeout(view.blockedTimer);
    if (kind !== 'page' || asked) return;
    view.blockedTimer = setTimeout(() => {
      let framesInside = 0;
      try { framesInside = frame.contentWindow ? frame.contentWindow.length : 0; } catch {}
      if (peek.view === view && !view.asked && !framesInside) showProblem('blocked');
    }, BLOCKED_MILLISECONDS);
  });
  frame.src = kind === 'embed' ? embed : url;
  content.append(frame);
}
function leaveView() {
  const view = peek.view;
  if (!view) return;
  clearTimeout(view.blockedTimer);
  for (const media of content.querySelectorAll('video, audio')) { try { media.pause(); } catch {} }
  content.replaceChildren();
  peek.view = null;
}
const randomNonce = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');
function setLoading(loading) {
  progress.hidden = !loading;
  content.classList.toggle('loading', loading && !!peek.view && peek.view.kind === 'page');
  if (loading) progress.setAttribute('aria-busy', 'true'); else progress.removeAttribute('aria-busy');
}

// A picture: fitted to the preview; a click shows it at its real size (scrolled to where it was clicked), and back.
function showImage(view) {
  const viewer = make('div', 'viewer', 'peek-viewer');
  viewer.tabIndex = 0;
  viewer.setAttribute('role', 'img');
  const image = make('img', '', 'peek-image');
  image.alt = '';
  image.decoding = 'async';
  const size = make('span', 'viewer-size', 'peek-image-size');
  size.hidden = true;
  setLoading(true);
  image.addEventListener('load', () => {
    if (peek.view !== view) return;
    setLoading(false);
    image.classList.add('shown');
    size.textContent = `${image.naturalWidth} × ${image.naturalHeight}`;
    size.hidden = false;
    viewer.setAttribute('aria-label', translate('peekImage', { name: fileName(view.url), width: image.naturalWidth, height: image.naturalHeight }));
    viewer.classList.toggle('fits', image.naturalWidth <= viewer.clientWidth && image.naturalHeight <= viewer.clientHeight);
  });
  image.addEventListener('error', () => { if (peek.view === view) showProblem('file'); });
  const toggle = (x, y) => {
    if (viewer.classList.contains('fits')) return;
    const bounds = image.getBoundingClientRect();
    const shareX = bounds.width ? (x - bounds.left) / bounds.width : 0.5, shareY = bounds.height ? (y - bounds.top) / bounds.height : 0.5;
    const actual = viewer.classList.toggle('actual');
    if (actual) {
      viewer.scrollLeft = image.naturalWidth * shareX - viewer.clientWidth / 2;
      viewer.scrollTop = image.naturalHeight * shareY - viewer.clientHeight / 2;
    }
  };
  image.addEventListener('click', (event) => toggle(event.clientX, event.clientY));
  viewer.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      const bounds = image.getBoundingClientRect();
      toggle(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
    }
  });
  image.src = view.url;
  viewer.append(image);
  content.append(viewer, size);
}
// A video or a song, with the browser's own controls, playing at once.
function showPlayer(view) {
  const video = view.kind === 'video';
  const media = make(video ? 'video' : 'audio', video ? 'video' : '', video ? 'peek-video' : 'peek-audio');
  media.controls = true;
  media.autoplay = true;
  media.preload = 'auto';
  if (video) media.playsInline = true;
  setLoading(true);
  media.addEventListener('loadeddata', () => { if (peek.view === view) setLoading(false); });
  media.addEventListener('error', () => { if (peek.view === view) showProblem('file'); });
  media.src = view.url;
  if (video) { content.append(media); return; }
  const player = make('div', 'player', 'peek-player');
  const art = make('div', 'player-art', 'peek-player-art');
  art.innerHTML = '<svg viewBox="0 0 16 16" width="40" height="40" aria-hidden="true"><path d="M6 12.2V3.6l7-1.4v8.4" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><circle cx="4.4" cy="12.2" r="1.7" fill="currentColor"/><circle cx="11.4" cy="10.6" r="1.7" fill="currentColor"/></svg>';
  player.append(art, make('div', 'player-name', 'peek-player-name', fileName(view.url)), media);
  content.append(player);
}

// "This site can’t be previewed" (it refused to be shown in a frame) or "This file can’t be shown here".
function showProblem(kind) {
  const view = peek.view;
  if (!view || content.querySelector('.problem')) return;
  setLoading(false);
  if (view.frame) view.frame.hidden = true;
  for (const media of content.querySelectorAll('video, audio')) { try { media.pause(); } catch {} }
  for (const child of content.children) child.hidden = true;
  const box = make('div', 'problem', 'peek-problem');
  box.dataset.problem = kind;
  const icon = make('div', 'problem-icon', 'peek-problem-icon');
  const blocked = kind === 'blocked';
  icon.innerHTML = blocked
    ? '<svg viewBox="0 0 16 16" width="26" height="26" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.6" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M2 6h12M6.2 8.4l3.6 3.2M9.8 8.4l-3.6 3.2" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>'
    : '<svg viewBox="0 0 16 16" width="26" height="26" aria-hidden="true"><path d="M4 1.8h5.2L12.5 5v9.2h-8.5z" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/><path d="M9 1.8V5.3h3.5M6.5 8.5l3 3M9.5 8.5l-3 3" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const heading = make('h1', '', 'peek-problem-heading', translate(blocked ? 'peekBlockedHeading' : 'peekFileHeading'));
  heading.id = 'problem-heading';
  box.setAttribute('role', 'alert');
  const text = make('p', '', 'peek-problem-text');
  const host = make('span', 'problem-host', 'peek-problem-host', hostOf(view.url));
  const [before, after] = translate(blocked ? 'peekBlockedText' : 'peekFileText', { site: '\u0000' }).split('\u0000');
  text.append(before, host, after || '');
  const buttons = make('div', 'problem-buttons', 'peek-problem-buttons');
  const open = make('button', 'text-button primary', 'peek-problem-open', translate('peekOpenTabButton'));
  open.type = 'button';
  open.addEventListener('click', () => run('tab'));
  const retry = make('button', 'text-button', 'peek-problem-retry', translate('peekTryAgain'));
  retry.type = 'button';
  retry.addEventListener('click', () => run('reload'));
  buttons.append(open, retry);
  box.append(icon, heading, text, buttons);
  content.append(box);
  open.focus({ preventScroll: true });
}

// ------------------------------------------------------------------------------------------------------ the header
const hostOf = (url) => { try { return new URL(url).host; } catch { return ''; } };
function fileName(url) {
  try { const parts = new URL(url).pathname.split('/').filter(Boolean); return decodeURIComponent(parts[parts.length - 1] || '') || hostOf(url); } catch { return url; }
}
const titleOf = (item) => (item ? item.title || (rules.mediaKind(item.url) ? fileName(item.url) : '') || hostOf(item.url) : '');
function drawHeader() {
  const item = entry();
  if (!item) return;
  let url;
  try { url = new URL(item.url); } catch { return; }
  const kind = peek.view ? peek.view.kind : 'page';
  const title = item.title || (kind !== 'page' && kind !== 'embed' ? fileName(item.url) : '');
  byId('title').textContent = title;
  byId('host').textContent = url.host;
  byId('path').textContent = url.pathname === '/' && !url.search ? '' : decodeSafely(url.pathname + url.search);
  byId('lock').hidden = url.protocol !== 'https:';
  const favicon = byId('favicon');
  const source = IS_FIREFOX ? item.icon : chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(item.url)}&size=32`);
  if (source && /^(https?|data|chrome-extension|moz-extension):/.test(source)) {
    if (favicon.getAttribute('src') !== source) {
      favicon.onload = () => { favicon.hidden = false; byId('globe').hidden = true; };
      favicon.onerror = () => { favicon.hidden = true; byId('globe').hidden = false; };
      favicon.src = source;
    }
  } else { favicon.hidden = true; favicon.removeAttribute('src'); byId('globe').hidden = false; }
  byId('back').disabled = peek.index <= 0;
  byId('forward').disabled = peek.index >= peek.entries.length - 1;
  document.title = titleOf(item);
  tellPanel({ type: 'title', title: titleOf(item) });
}
const decodeSafely = (text) => { try { return decodeURI(text); } catch { return text; } };

// What the page in the frame says: where it is now (its own links and scripts take it places too), its title and
// icon; the links clicked in it; the preview's keys. Only from this tab's frame that was answered (its nonce): the
// browser names the sender, so the address is the frame's real one.
function onRuntimeMessage(message, sender) {
  if (!message || message.type !== MESSAGE.LINK_PREVIEW || !peek.token || !peek.view) return false;
  if (!sender || !sender.tab || sender.tab.id !== peek.tabId || message.nonce !== peek.view.nonce) return false;
  if (message.action === 'page') pageSays(sender.url, message.title, message.icon);
  else if (message.action === 'navigate') navigate(message.url, { history: 'push', plain: peek.view.kind === 'embed' });
  else if (message.action === 'key') run(message.key);
  return false;
}
function pageSays(url, title, icon) {
  const view = peek.view;
  if (view.kind !== 'page' || !rules.previewableUrl(url)) return;
  const first = !view.reported;
  view.reported = true;
  clearTimeout(view.blockedTimer);
  const problem = content.querySelector('.problem');
  if (problem) { problem.remove(); for (const child of content.children) child.hidden = false; }
  const item = entry();
  if (item.url !== url && !first) { // it went somewhere by itself: a page of its own in the history
    peek.entries.splice(peek.index + 1, Infinity, { url, title: '', icon: '', plain: false });
    peek.index = peek.entries.length - 1;
  }
  const current = entry();
  current.url = url; // (the first time: where the link led, redirects and all)
  if (typeof title === 'string') current.title = title.trim().slice(0, 300);
  if (typeof icon === 'string' && /^(https?|data):/.test(icon)) current.icon = icon;
  view.url = url;
  drawHeader();
}

// ------------------------------------------------------------------------------------------------------- actions
function run(action) {
  if (!peek.token) return;
  const item = entry();
  switch (action) {
    case 'close': if (!closeMenu(true)) tellPanel({ type: 'close' }); return;
    case 'back': if (peek.index > 0) { peek.index -= 1; navigate(entry().url, { history: 'none', plain: entry().plain }); } return;
    case 'forward': if (peek.index < peek.entries.length - 1) { peek.index += 1; navigate(entry().url, { history: 'none', plain: entry().plain }); } return;
    case 'reload': if (item) navigate(item.url, { history: 'none', plain: item.plain }); return;
    case 'tab':
      if (!item) return;
      tellPanel({ type: 'expand' });
      send({ action: 'tab', url: item.url });
      return;
    case 'background': if (item) send({ action: 'background', url: item.url }).then((reply) => { if (reply && reply.ok) say(translate('peekOpenedBackground')); }); closeMenu(); return;
    case 'window': if (item) send({ action: 'window', url: item.url }); closeMenu(); return;
    case 'copy': if (item) copy(item.url); closeMenu(); return;
    case 'backdrop': case 'pin': case 'maximize': tellPanel({ type: action }); return;
    case 'off': if (peek.site) send({ action: 'off' }); closeMenu(); return;
    case 'more': return menu.hidden ? openMenu() : closeMenu(true);
    default:
  }
}
async function copy(url) {
  let copied = false;
  try { await navigator.clipboard.writeText(url); copied = true; } catch {
    const field = make('textarea', '', 'peek-copy-field', url);
    document.body.append(field);
    field.select();
    try { copied = document.execCommand('copy'); } catch {}
    field.remove();
  }
  say(translate(copied ? 'peekCopied' : 'peekCopyFailed'));
}
let noticeTimer = null;
function say(text) {
  notice.textContent = text;
  notice.classList.add('shown');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.classList.remove('shown'), NOTICE_MILLISECONDS);
}
function applyState(state) {
  if (!state || typeof state !== 'object') return;
  peek.pinned = !!state.pinned; peek.maximized = !!state.maximized; peek.backdrop = !!state.backdrop;
  byId('pin').setAttribute('aria-pressed', String(peek.pinned));
  byId('maximize').setAttribute('aria-pressed', String(peek.maximized));
  byId('backdrop').setAttribute('aria-checked', String(peek.backdrop));
  byId('pin').dataset.label = translate(peek.pinned ? 'peekUnpin' : 'peekPin');
  byId('maximize').dataset.label = translate(peek.maximized ? 'peekRestore' : 'peekMaximize');
  for (const id of ['pin', 'maximize']) byId(id).setAttribute('aria-label', byId(id).dataset.label);
}

// What the panel says: its state changed (pinned, maximized, dimming), the keyboard is to come here, it is closing.
function onPanelMessage(event) {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'state') applyState(data.state);
  else if (data.type === 'focus') takeFocus(data.wrap);
  else if (data.type === 'closing') { peek.closing = true; leaveView(); hideTooltip(); }
}
// Into the preview: to what it shows (keys scroll the page at once), or, coming round with Tab, to the first button.
function takeFocus(wrap) {
  if (wrap) { const first = focusables()[0]; if (first) { first.focus({ preventScroll: true }); return; } }
  if (document.activeElement && document.activeElement !== document.body) return;
  const target = content.querySelector('.problem .primary, iframe:not([hidden]), .viewer, video, audio');
  try { (target || byId('close')).focus({ preventScroll: true }); } catch {}
}
const focusables = () => [...header.querySelectorAll('.icon-button')].filter((button) => !button.disabled && button.offsetParent !== null);

// -------------------------------------------------------------------------------------------------------- the menu
function openMenu() {
  hideTooltip();
  menu.hidden = false;
  more.setAttribute('aria-expanded', 'true');
  const items = menuItems();
  if (items[0]) items[0].focus({ preventScroll: true });
}
/** Closes the menu; true if it was open. `focusButton`: back to "More" (Esc, or the button again). */
function closeMenu(focusButton = false) {
  if (menu.hidden) return false;
  menu.hidden = true;
  more.setAttribute('aria-expanded', 'false');
  if (focusButton) more.focus({ preventScroll: true });
  return true;
}
const menuItems = () => [...menu.querySelectorAll('.menu-item')].filter((item) => !item.hidden);
menu.addEventListener('keydown', (event) => {
  const items = menuItems();
  const index = items.indexOf(document.activeElement);
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) { event.preventDefault(); items[(index + step + items.length) % items.length].focus(); }
  else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); items[event.key === 'Home' ? 0 : items.length - 1].focus(); }
  else if (event.key === 'Tab') closeMenu();
});
document.addEventListener('pointerdown', (event) => { if (!menu.hidden && !menu.contains(event.target) && !more.contains(event.target)) closeMenu(); }, true);

// ---------------------------------------------------------------------------------------------- input on this page
document.addEventListener('click', (event) => {
  const button = event.target.closest && event.target.closest('[data-action]');
  if (button && !button.disabled) run(button.dataset.action);
});
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented) return;
  if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) return wrapTab(event);
  const action = rules.shortcutOf(event);
  if (!action) return;
  const target = event.target;
  if (action === 'window' && target && target.closest && target.closest('button')) return; // (Shift+Enter on a button presses it)
  if ((action === 'tab' || action === 'background') && target && target.closest && target.closest('button')) return;
  event.preventDefault();
  run(action);
}, false);
// Shift+Tab from the first button goes round to what the preview shows (Tab from there leaves to the page, and the
// panel sends the keyboard back to the first button: link-preview.js).
function wrapTab(event) {
  const buttons = focusables();
  if (event.shiftKey && document.activeElement === buttons[0]) {
    const target = content.querySelector('iframe:not([hidden]), .viewer, video, audio, .problem button');
    if (target) { event.preventDefault(); target.focus({ preventScroll: true }); }
  }
}

// Moved by its header: how far the pointer went (on the screen: the panel moves under it) goes to the panel.
let dragging = null;
header.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !event.isPrimary || event.target.closest('button, .menu') || !peek.token) return;
  event.preventDefault();
  try { header.setPointerCapture(event.pointerId); } catch {}
  dragging = { x: event.screenX, y: event.screenY, pointerId: event.pointerId, frame: 0, moved: false };
  hideTooltip();
  tellPanel({ type: 'drag', phase: 'start' });
});
header.addEventListener('pointermove', (event) => {
  if (!dragging || event.pointerId !== dragging.pointerId) return;
  const dx = event.screenX - dragging.x, dy = event.screenY - dragging.y;
  if (!dragging.moved && Math.hypot(dx, dy) < 3) return;
  if (!dragging.moved) { dragging.moved = true; header.classList.add('dragging'); content.style.pointerEvents = 'none'; }
  cancelAnimationFrame(dragging.frame);
  dragging.frame = requestAnimationFrame(() => tellPanel({ type: 'drag', phase: 'move', dx, dy }));
});
const endDrag = (event) => {
  if (!dragging || event.pointerId !== dragging.pointerId) return;
  cancelAnimationFrame(dragging.frame);
  const { moved } = dragging;
  if (moved) tellPanel({ type: 'drag', phase: 'move', dx: event.screenX - dragging.x, dy: event.screenY - dragging.y });
  dragging = null;
  header.classList.remove('dragging');
  content.style.pointerEvents = '';
  tellPanel({ type: 'drag', phase: 'end', moved });
};
header.addEventListener('pointerup', endDrag);
header.addEventListener('pointercancel', endDrag);
header.addEventListener('dblclick', (event) => { if (!event.target.closest('button, .menu')) run('maximize'); });

// Tooltips: the button's name and its keys, soon after the pointer rests on it (at once while moving along the
// header), and for the keyboard.
let tooltipTimer = null, tooltipShownAt = 0;
function showTooltipFor(button, delay) {
  clearTimeout(tooltipTimer);
  const label = button.getAttribute('aria-label');
  if (!label || button.disabled || dragging || !menu.hidden) return;
  tooltipTimer = setTimeout(() => {
    byId('tooltip-text').textContent = label;
    const shortcut = SHORTCUT_OF[button.dataset.action];
    byId('tooltip-shortcut').textContent = shortcut ? rules.shortcutText(shortcut, IS_MAC) : '';
    tooltip.classList.add('shown');
    const bounds = button.getBoundingClientRect(), own = tooltip.getBoundingClientRect();
    const x = Math.min(Math.max(bounds.left + bounds.width / 2 - own.width / 2, 6), innerWidth - own.width - 6);
    tooltip.style.left = `${Math.round(x)}px`;
    tooltip.style.top = `${Math.round(bounds.bottom + 6)}px`;
    tooltipShownAt = Date.now();
  }, Date.now() - tooltipShownAt < 600 ? 0 : delay);
}
function hideTooltip() {
  clearTimeout(tooltipTimer);
  if (tooltip.classList.contains('shown')) tooltipShownAt = Date.now();
  tooltip.classList.remove('shown');
}
for (const button of header.querySelectorAll('.icon-button')) {
  button.addEventListener('pointerenter', () => showTooltipFor(button, TOOLTIP_MILLISECONDS));
  button.addEventListener('pointerleave', hideTooltip);
  button.addEventListener('focus', () => { if (button.matches(':focus-visible')) showTooltipFor(button, 0); });
  button.addEventListener('blur', hideTooltip);
  button.addEventListener('pointerdown', hideTooltip);
}

export { peek, navigate, run, pageSays, showProblem, takeFocus };
