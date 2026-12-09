// Which browser Windowful tabs runs in, and what differs between Chrome and Firefox where the code has to know. The same
// code runs in both (Firefox gets its own manifest: scripts/firefox.js); this module imports nothing, so every page,
// the background and the tests can use it.

/** Firefox (its extension pages are moz-extension:// pages; Chrome's chrome-extension://). */
export const IS_FIREFOX = typeof chrome !== 'undefined' && !!chrome.runtime && typeof chrome.runtime.getURL === 'function'
  && chrome.runtime.getURL('').startsWith('moz-extension:');
/** The browser's name, as the texts say it ({browser} in the dictionaries). */
export const BROWSER_NAME = IS_FIREFOX ? 'Firefox' : 'Chrome';
/** Whether a tab can be throttled (Request rules): Chrome's debugger API (the optional "debugger" permission), which Firefox
 * hasn't. */
export const THROTTLING_AVAILABLE = !IS_FIREFOX;
/** Whether a mock (Request rules) is answered from webRequest: Firefox's declarativeNetRequest refuses to redirect to a data:
 * address, its blocking webRequest (the Firefox manifest's webRequestBlocking) doesn't. Chrome's declarativeNetRequest does it. */
export const MOCKS_FROM_WEB_REQUEST = IS_FIREFOX;
/** Whether turbo downloads run in the background itself: Firefox's is a page (workers, blob: addresses); Chrome's service
 * worker has neither for long, so they run in its offscreen document. */
export const TURBO_IN_BACKGROUND = IS_FIREFOX || (typeof chrome !== 'undefined' && !chrome.offscreen);
/** Whether the background reads HTML itself (Download gallery…'s pages): Firefox's background page has a DOMParser; Chrome's
 * service worker hasn't, so there they are read in its offscreen document. */
export const PARSES_IN_BACKGROUND = typeof DOMParser !== 'undefined';
/** The origin the extension's frames run in: in Chrome its real id (getURL may give the per-session one of
 * use_dynamic_url); in Firefox its moz-extension://<uuid>, which is not the add-on's id. */
export const EXTENSION_ORIGIN = IS_FIREFOX ? chrome.runtime.getURL('').replace(/\/+$/, '') // (moz-extension://<uuid>: a URL object may not say)
  : typeof chrome !== 'undefined' && chrome.runtime ? `chrome-extension://${chrome.runtime.id}` : '';

/** Chrome shows none of the extension's own pages in a private window (manifest "incognito": "spanning"): one opened for a
 * private window (`isPrivate`) goes in a window of its own. Firefox shows them there. */
export const opensOutsidePrivate = (url, isPrivate) => !IS_FIREFOX && !!isPrivate && typeof url === 'string'
  && (url.startsWith(EXTENSION_ORIGIN + '/') || url.startsWith(chrome.runtime.getURL('')));

/** When a recently closed tab or window was closed, in milliseconds (0: unknown). Chrome gives seconds, Firefox milliseconds. */
export function closedTime(session) {
  const value = session && session.lastModified;
  if (!(value > 0)) return 0;
  return value > 1e11 ? value : value * 1000; // (1e11 seconds is the year 5138; 1e11 milliseconds is 1973)
}

// The top bookmark folders, which both browsers have under other ids (Firefox's also under no folderType).
const FIREFOX_FOLDERS = { toolbar_____: 'bookmarks-bar', unfiled_____: 'other', mobile______: 'mobile', menu________: 'menu' };
const CHROME_FOLDERS = { 1: 'bookmarks-bar', 2: 'other', 3: 'mobile' };
/** The bookmark tree's root, whose children are the top folders. */
export const BOOKMARKS_ROOT = IS_FIREFOX ? 'root________' : '0';
/** What a top bookmark folder is: 'bookmarks-bar', 'other' (Firefox: "Other Bookmarks"), 'mobile', 'menu' (Firefox's
 * Bookmarks Menu, which Chrome hasn't), or null. */
export const folderTypeOf = (node) => (node && (node.folderType || FIREFOX_FOLDERS[node.id] || CHROME_FOLDERS[node.id])) || null;
/** The top folder of this type among `nodes` (the root's children): one the browser names so first, then by its id. */
export const topFolder = (nodes, type) => nodes.find((node) => node.folderType === type) || nodes.find((node) => folderTypeOf(node) === type) || null;

// ---- user scripts (Site CSS & JS's scripts): the optional "userScripts" permission in both. Chrome also runs them only once
// "Allow User Scripts" is on for the extension, on its details page (before Chrome 138: Developer mode on the Extensions page);
// Firefox asks for the permission only, and can't run a script on a page at once (no userScripts.execute).
/** Whether scripts need a switch turned on in the browser besides the permission (Chrome's "Allow User Scripts"). */
export const USER_SCRIPTS_NEED_SWITCH = !IS_FIREFOX;
/** The page where that switch is: the extension's details page (Firefox: its add-ons page). */
export const extensionDetailsUrl = () => (IS_FIREFOX ? 'about:addons' : `chrome://extensions/?id=${chrome.runtime.id}`);

// ---- storage quotas (Settings -> Storage, utils/storage-usage.js). storage.session holds at most 10 MB in both browsers.
// storage.local: 10 MB in Chrome unless the manifest asks for "unlimitedStorage" (it does: then only the disk limits it);
// Firefox keeps it in IndexedDB with no quota of its own. Firefox may have no getBytesInUse: then what an area holds is measured.
export const SESSION_QUOTA_BYTES = 10 * 1024 * 1024;
/** The most each storage area may hold, in bytes: { local, session } (null: no fixed limit). */
export function storageQuotas() {
  const area = (name) => (typeof chrome !== 'undefined' && chrome.storage && chrome.storage[name]) || {};
  const permissions = typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function' ? chrome.runtime.getManifest().permissions || [] : [];
  const local = IS_FIREFOX || permissions.includes('unlimitedStorage') ? null : area('local').QUOTA_BYTES || 10 * 1024 * 1024;
  return { local, session: area('session').QUOTA_BYTES || SESSION_QUOTA_BYTES };
}
