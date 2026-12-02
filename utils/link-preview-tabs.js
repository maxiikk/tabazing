// The link preview, the background's part (background.js passes it the messages and the peek pages' ports). link-preview.js
// shows a link in a panel on its page, with the extension's peek page (markup/peek.html, peek.js) in it, which shows the
// link in a frame. What happens here:
//   - a preview gets a one-time token (startPreview), which the panel hands to its peek page (claim): only that page, in
//     that tab, then learns which link to show, and is let show it;
//   - while a preview is open (claimed, its page connected by a port), the pages it shows may be framed even if they
//     refuse to be: their X-Frame-Options header, and their Content-Security-Policy where it says frame-ancestors, are
//     taken away by declarativeNetRequest session rules that match ONLY the frames the extension itself loads
//     (initiatorDomains: the extension's own origin), in that tab only (tabIds), only for frames (resourceTypes
//     sub_frame). They are removed the moment the preview closes, its tab closes or goes to another page (the peek page's
//     port disconnects), and when the browser starts (session rules go anyway);
//   - its header's buttons: open in a tab (next to it or at the end: Settings), in a background tab, in a new window,
//     turn it off on this site.
// What is open is kept in storage.session (KEY.LINK_PREVIEWS), as this worker may be stopped while a preview is open.
import { MESSAGE, KEY, PEEK_PAGE, SWITCHER_PAGE } from './constants.js';
import { EXTENSION_ORIGIN } from './browser.js';
import { isOwnUrl } from './extension.js';
import { getPreferences, updatePreferences } from './store.js';
import './link-preview.js';

const rules = globalThis.__tabazingLinkRules;
export const PEEK_PORT = 'tabazing-peek';
export const RULE_IDS = Object.freeze({ FIRST: 1_900_000, LAST: 1_999_999 }); // (the media downloader's are below 1,900,000)
const sessionArea = chrome.storage.session;

/** The peek page's address, as pages may load it (Chrome: a per-session one, use_dynamic_url). */
export const peekPageUrl = () => chrome.runtime.getURL(PEEK_PAGE);
const hostOf = (url) => String(url || '').replace(/^[a-z-]+:\/\//, '').replace(/\/.*$/, '');
/** The hosts the extension's pages run at (Chrome: its id, and the per-session one; Firefox: its uuid). */
export const extensionHosts = () => [...new Set([hostOf(EXTENSION_ORIGIN), hostOf(chrome.runtime.getURL(''))])].filter(Boolean);
const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) => byte.toString(16).padStart(2, '0')).join('');

// ---------------------------------------------------------------------------------------------- the open previews
// { [tabId]: { token, url, claimed, frameId, ruleIds } }, one a tab. Changed one at a time (inTurn), as each change reads,
// then writes, the rules and storage.
let queue = Promise.resolve();
const inTurn = (task) => { const run = queue.then(task); queue = run.catch(() => {}); return run; };
async function readPreviews() {
  const stored = (await sessionArea.get(KEY.LINK_PREVIEWS).catch(() => ({})))[KEY.LINK_PREVIEWS];
  return stored && typeof stored === 'object' ? stored : {};
}
const writePreviews = (previews) => sessionArea.set({ [KEY.LINK_PREVIEWS]: previews }).catch(() => {});
const ports = new Map(); // tabId -> the peek page's port (this worker's run only)

/** A new preview of `url` in this tab (the one it had is over): its token. */
export function startPreview(tabId, url) {
  return inTurn(async () => {
    const previews = await readPreviews();
    if (previews[tabId]) await removeRules(previews[tabId].ruleIds);
    dropPort(tabId);
    const token = randomToken();
    previews[tabId] = { token, url, claimed: false, frameId: -1, ruleIds: [] };
    await writePreviews(previews);
    return token;
  });
}
/** That tab's preview is over (only the one with `token`, when given): its rules go. */
export function endPreview(tabId, token = null) {
  return inTurn(async () => {
    const previews = await readPreviews();
    const record = previews[tabId];
    if (!record || (token && record.token !== token)) return false;
    delete previews[tabId];
    dropPort(tabId);
    await removeRules(record.ruleIds);
    await writePreviews(previews);
    return true;
  });
}
function dropPort(tabId) {
  const port = ports.get(tabId);
  ports.delete(tabId);
  if (port) { try { port.disconnect(); } catch {} }
}
/** The token's preview was taken by its peek page (claimed): this page in this tab, by this token. */
async function claimed(sender, token) {
  const tabId = sender.tab.id;
  const record = (await readPreviews())[tabId];
  return record && record.claimed && typeof token === 'string' && record.token === token && record.frameId === sender.frameId ? record : null;
}

// --------------------------------------------------------------------------------------------------- framing rules
/**
 * The rules that let the preview in this tab show pages that refuse to be framed, and YouTube's player (it wants to know
 * who embeds it: `referer`, the address of the page the preview is on). Resolves to their ids. Each matches only frames
 * the extension's own pages load, in this tab.
 */
export async function addRules(tabId, referer) {
  if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateSessionRules) return [];
  const existing = await chrome.declarativeNetRequest.getSessionRules().catch(() => []);
  const taken = new Set(existing.map((rule) => rule.id));
  const ids = [];
  for (let id = RULE_IDS.FIRST; id <= RULE_IDS.LAST && ids.length < 3; id++) if (!taken.has(id)) ids.push(id);
  if (ids.length < 3) return [];
  const condition = { tabIds: [tabId], initiatorDomains: extensionHosts(), resourceTypes: ['sub_frame'] };
  const remove = (header) => ({ type: 'modifyHeaders', responseHeaders: [{ header, operation: 'remove' }] });
  const refererRule = /^https?:\/\//.test(referer || '') ? [{
    id: ids[2], priority: 1, condition: { ...condition, requestDomains: ['youtube-nocookie.com', 'youtube.com'] },
    action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: new URL(referer).origin + '/' }] },
  }] : [];
  const make = (onlyFrameAncestors) => [
    { id: ids[0], priority: 1, condition, action: remove('x-frame-options') },
    // A page's whole policy goes with its frame-ancestors (a header can't be edited, only taken away): where the browser can
    // tell (Chrome 128+), only from pages whose policy has frame-ancestors.
    { id: ids[1], priority: 1, condition: onlyFrameAncestors ? { ...condition, responseHeaders: [{ header: 'content-security-policy', values: ['*frame-ancestors*'] }] } : condition, action: remove('content-security-policy') },
    ...refererRule,
  ];
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: make(true) });
  } catch {
    try { await chrome.declarativeNetRequest.updateSessionRules({ addRules: make(false) }); } catch { return []; }
  }
  return ids.slice(0, 2 + refererRule.length);
}
export async function removeRules(ids) {
  const wanted = (ids || []).filter((id) => Number.isInteger(id) && id >= RULE_IDS.FIRST && id <= RULE_IDS.LAST);
  if (!wanted.length || !chrome.declarativeNetRequest) return;
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: wanted }).catch(() => {});
}
/** When the browser starts, or the worker after an update: no preview is open, none of its rules stays. */
export async function clearLinkPreviews() {
  await inTurn(async () => {
    if (chrome.declarativeNetRequest) {
      const existing = await chrome.declarativeNetRequest.getSessionRules().catch(() => []);
      await removeRules(existing.map((rule) => rule.id));
    }
    await sessionArea.remove(KEY.LINK_PREVIEWS).catch(() => {});
  });
}

// ------------------------------------------------------------------------------------------------------ messages
/** Show `url` in a preview over this tab's page (a subframe's link, the right-click menu, the palette). */
export async function showInTab(tabId, url) {
  const token = await startPreview(tabId, url);
  try {
    const reply = await chrome.tabs.sendMessage(tabId, { type: MESSAGE.LINK_PREVIEW_SHOW, url, token, page: peekPageUrl() }, { frameId: 0 });
    if (reply && reply.ok) return true;
  } catch {}
  await endPreview(tabId, token);
  return false;
}
/** Close this tab's preview on its page (it closes without telling back), and end it. */
async function closeInPage(tabId, token) {
  await chrome.tabs.sendMessage(tabId, { type: MESSAGE.LINK_PREVIEW_SHOW, close: true, token }, { frameId: 0 }).catch(() => {});
  await endPreview(tabId, token);
}
async function openTab(tab, url, active) {
  const preferences = await getPreferences().catch(() => ({}));
  const next = rules.cleanSettings(preferences).linkPreviewNewTab === 'next';
  return chrome.tabs.create({ url, active, windowId: tab.windowId, ...(next ? { index: tab.index + 1, openerTabId: tab.id } : {}) });
}

/**
 * MESSAGE.LINK_PREVIEW, from a page's frame, the peek page or the switcher: what is answered (undefined: nothing).
 * `say(tabId, what, params)` shows a short message on the page (background.js: its texts).
 */
export async function linkPreviewMessage(message, sender, say = () => {}) {
  const tab = sender && sender.tab;
  const fromPeek = !!tab && Number.isInteger(tab.id) && isOwnUrl(sender.url, PEEK_PAGE);
  const fromPage = !!tab && Number.isInteger(tab.id) && !isOwnUrl(sender.url);
  const fromSwitcher = isOwnUrl(sender && sender.url, SWITCHER_PAGE);
  const url = rules.previewableUrl(message.url);
  if (fromPage && !tab.incognito) {
    switch (message.action) {
      case 'warm': return { page: peekPageUrl() };
      case 'open':
        if (!url) return { ok: false };
        if (sender.frameId === 0) return { token: await startPreview(tab.id, url), page: peekPageUrl() };
        return { ok: await showInTab(tab.id, url) };
      case 'close':
        if (sender.frameId === 0 && typeof message.token === 'string') await endPreview(tab.id, message.token);
        return { ok: true };
      default: return undefined; // ('page', 'navigate', 'key': for the peek page)
    }
  }
  if (fromSwitcher) {
    if (message.action !== 'open' || !url || !Number.isInteger(message.tabId)) return { ok: false };
    return { ok: await showInTab(message.tabId, url) };
  }
  if (!fromPeek) return undefined;
  if (message.action === 'claim') return claim(sender, message.token);
  const record = await claimed(sender, message.token);
  if (!record) return { ok: false };
  switch (message.action) {
    case 'tab':
      if (!url) return { ok: false };
      await openTab(tab, url, true);
      await closeInPage(tab.id, record.token);
      return { ok: true };
    case 'background':
      if (!url) return { ok: false };
      await openTab(tab, url, false);
      return { ok: true };
    case 'window':
      if (!url) return { ok: false };
      await chrome.windows.create({ url, focused: true });
      await closeInPage(tab.id, record.token);
      return { ok: true };
    case 'off': {
      const site = rules.siteOf(tab.url);
      if (!site) return { ok: false };
      await updatePreferences({ linkPreviewOffSites: [...rules.cleanSettings(await getPreferences()).linkPreviewOffSites, site] });
      await closeInPage(tab.id, record.token);
      say(tab.id, 'off', { site });
      return { ok: true };
    }
    default: return { ok: false };
  }
}
// The peek page has the token its panel handed it: it learns the link, and the pages it shows may be framed now.
function claim(sender, token) {
  return inTurn(async () => {
    const tabId = sender.tab.id;
    const previews = await readPreviews();
    const record = previews[tabId];
    if (!record || record.claimed || typeof token !== 'string' || record.token !== token || !Number.isInteger(sender.frameId)) return { ok: false };
    record.claimed = true;
    record.frameId = sender.frameId;
    record.ruleIds = await addRules(tabId, sender.tab.url);
    await writePreviews(previews);
    return { ok: true, url: record.url, tabId, site: rules.siteOf(sender.tab.url) };
  });
}

/**
 * A peek page's port (PEEK_PORT): it says its token first, and stays connected while its preview is open. Its going (the
 * preview closed, its page gone, the tab closed) ends the preview. (It also goes when this worker stops: the peek page
 * connects again, and this worker, started again, takes it back by its token.)
 */
export function linkPreviewPort(port) {
  const sender = port.sender;
  if (!sender || !sender.tab || !Number.isInteger(sender.tab.id) || !isOwnUrl(sender.url, PEEK_PAGE)) { port.disconnect(); return; }
  const tabId = sender.tab.id;
  let token = null;
  port.onMessage.addListener(async (message) => {
    if (token || !message || typeof message.token !== 'string') return;
    if (!(await claimed(sender, message.token))) { port.disconnect(); return; }
    token = message.token;
    const before = ports.get(tabId);
    ports.set(tabId, port);
    if (before && before !== port) { try { before.disconnect(); } catch {} }
    try { port.postMessage({ ok: true }); } catch {}
  });
  port.onDisconnect.addListener(() => {
    if (!token || ports.get(tabId) !== port) return;
    ports.delete(tabId);
    endPreview(tabId, token).catch(() => {});
  });
}
/** A tab closed: its preview with it. */
export const linkPreviewTabRemoved = (tabId) => endPreview(tabId).catch(() => {});
