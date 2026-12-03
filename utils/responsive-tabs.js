// Responsive views (a page tool), the background's part: opening its page (markup/responsive.html, responsive.js) for a tab,
// and letting the pages it shows in frames load there even when they refuse to be framed. As with the link preview
// (utils/link-preview-tabs.js, whose rules these are), the rules match only frames the extension's own pages load, in that
// page's tab only, and only while the page is open: it connects a port (RESPONSIVE_PORT), and its going (the page closed or
// gone elsewhere) takes them away. What is open is kept in storage.session (KEY.RESPONSIVE_VIEWS), as this worker may be
// stopped meanwhile: the page connects again, and the rules it had are kept.
import { KEY, RESPONSIVE_PAGE } from './constants.js';
import { opensOutsidePrivate } from './browser.js';
import { isOwnUrl } from './extension.js';
import { addRules, removeRules } from './link-preview-tabs.js';

/** Whether a page at `url` can be shown in Responsive views: a web page. */
export const isResponsiveUrl = (url) => /^https?:\/\//i.test(String(url || ''));
/** The page's address, showing `url`. */
export const responsivePageUrl = (url) => `${chrome.runtime.getURL(RESPONSIVE_PAGE)}?url=${encodeURIComponent(url)}`;

let queue = Promise.resolve();
const inTurn = (task) => { const run = queue.then(task); queue = run.catch(() => {}); return run; };
async function readViews() {
  const stored = (await chrome.storage.session.get(KEY.RESPONSIVE_VIEWS).catch(() => ({})))[KEY.RESPONSIVE_VIEWS];
  return stored && typeof stored === 'object' ? stored : {};
}
const writeViews = (views) => (Object.keys(views).length ? chrome.storage.session.set({ [KEY.RESPONSIVE_VIEWS]: views }) : chrome.storage.session.remove(KEY.RESPONSIVE_VIEWS)).catch(() => {});
const ports = new Map(); // tabId -> the page's port (this worker's run only)

/** Open Responsive views of `tab`'s page, in a tab right after it (from a private window: in a window of its own). Resolves to its tab. */
export async function openResponsiveViews(tab) {
  if (!isResponsiveUrl(tab.url)) return null;
  const url = responsivePageUrl(tab.url);
  if (opensOutsidePrivate(url, tab.incognito)) {
    const window = await chrome.windows.create({ url, width: 1400, height: 900, focused: true });
    return (window.tabs && window.tabs[0]) || null;
  }
  const where = Number.isInteger(tab.windowId) ? { windowId: tab.windowId } : {};
  if (Number.isInteger(tab.index)) where.index = tab.index + 1;
  return chrome.tabs.create({ url, active: true, openerTabId: tab.id, ...where });
}

// The rules of this tab's page: the ones it has when they are still there, else new ones.
function allow(tabId) {
  return inTurn(async () => {
    const views = await readViews();
    const known = Array.isArray(views[tabId]) ? views[tabId] : [];
    const existing = known.length && chrome.declarativeNetRequest ? new Set((await chrome.declarativeNetRequest.getSessionRules().catch(() => [])).map((rule) => rule.id)) : new Set();
    if (known.length && known.every((id) => existing.has(id))) return true;
    await removeRules(known);
    views[tabId] = await addRules(tabId, '');
    await writeViews(views);
    return views[tabId].length > 0;
  });
}
/** That tab's page is gone: its rules go. */
export function endResponsiveViews(tabId) {
  return inTurn(async () => {
    const views = await readViews();
    if (!views[tabId]) return;
    await removeRules(views[tabId]);
    delete views[tabId];
    await writeViews(views);
  });
}

/** The page's port (RESPONSIVE_PORT): its frames may load while it is connected. Answers { ok } once they may. */
export function responsivePort(port) {
  const sender = port.sender;
  if (!sender || !sender.tab || !Number.isInteger(sender.tab.id) || sender.frameId !== 0 || !isOwnUrl(sender.url, RESPONSIVE_PAGE)) { port.disconnect(); return; }
  const tabId = sender.tab.id;
  const before = ports.get(tabId);
  ports.set(tabId, port);
  if (before && before !== port) { try { before.disconnect(); } catch {} }
  allow(tabId).then((ok) => { try { port.postMessage({ ok }); } catch {} }).catch(() => {});
  port.onDisconnect.addListener(() => {
    if (ports.get(tabId) !== port) return;
    ports.delete(tabId);
    endResponsiveViews(tabId).catch(() => {});
  });
}
/** A tab closed: its page's rules with it. */
export const responsiveTabRemoved = (tabId) => endResponsiveViews(tabId).catch(() => {});
/** When the browser starts, or the worker after an update: none is open (their rules went with clearLinkPreviews). */
export const clearResponsiveViews = () => chrome.storage.session.remove(KEY.RESPONSIVE_VIEWS).catch(() => {});
