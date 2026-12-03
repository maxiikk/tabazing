// Site data (a page tool): what the page's site keeps in the browser, for the switcher's dialog: its cookies (those the page
// gets, and those of its host on other paths), its local and session storage, its IndexedDB databases, its cache storage and
// its service workers, and how much room they take. Read, changed and deleted here, in the background: the cookies through
// chrome.cookies (the tab's own cookie store: a private window's, a Firefox container's), the rest in the page's top frame
// (a content script's world shares the page's origin, so its storage).
//
// Values are long at times (a token, a JSON state): each is sent cut at SITE_DATA_VALUE_MAX characters, said so.
export const SITE_DATA_VALUE_MAX = 4096;
export const SITE_DATA_ITEMS_MAX = 500;
export const SITE_DATA_KINDS = Object.freeze(['cookie', 'local', 'session', 'database', 'cache', 'worker']);
const EDITABLE = ['cookie', 'local', 'session'];

/** The address a cookie belongs to: what chrome.cookies.remove and set want to find it by. */
export function cookieUrl(cookie) {
  return `${cookie.secure ? 'https' : 'http'}://${String(cookie.domain || '').replace(/^\./, '')}${cookie.path || '/'}`;
}
/** What the dialog shows of a cookie (its value cut when long; its end as a time in milliseconds, none for a session cookie). */
export function cleanCookie(cookie) {
  const value = String(cookie.value ?? '');
  return {
    name: String(cookie.name ?? ''), value: value.slice(0, SITE_DATA_VALUE_MAX), truncated: value.length > SITE_DATA_VALUE_MAX, size: String(cookie.name ?? '').length + value.length,
    domain: String(cookie.domain || ''), path: String(cookie.path || '/'), hostOnly: !!cookie.hostOnly, secure: !!cookie.secure, httpOnly: !!cookie.httpOnly,
    sameSite: typeof cookie.sameSite === 'string' ? cookie.sameSite : 'unspecified', expires: cookie.session || !Number.isFinite(cookie.expirationDate) ? null : Math.round(cookie.expirationDate * 1000),
  };
}
const sameCookie = (first, second) => first.name === second.name && first.domain === second.domain && first.path === second.path;

// The cookie store a tab's cookies are in: Firefox names it on the tab; Chrome lists which tabs each store has.
async function storeOf(tab) {
  if (typeof tab.cookieStoreId === 'string') return tab.cookieStoreId;
  const stores = await chrome.cookies.getAllCookieStores().catch(() => []);
  const store = stores.find((candidate) => Array.isArray(candidate.tabIds) && candidate.tabIds.includes(tab.id));
  return store ? store.id : undefined;
}
// The page's cookies: those sent to its address, and those of its host on its other paths; sorted by name.
async function readCookies(tab) {
  const storeId = await storeOf(tab);
  const host = new URL(tab.url).hostname;
  const lists = await Promise.all([
    chrome.cookies.getAll({ url: tab.url, ...(storeId && { storeId }) }).catch(() => []),
    chrome.cookies.getAll({ domain: host, ...(storeId && { storeId }) }).catch(() => []),
  ]);
  const found = [];
  for (const cookie of lists.flat()) if (!found.some((other) => sameCookie(other, cookie))) found.push(cookie);
  return { storeId, cookies: found.slice(0, SITE_DATA_ITEMS_MAX) };
}

/**
 * Runs in the page (its top frame, a content script's world): what the page's origin keeps. Self-contained.
 * Resolves to { origin, local, session, databases, caches, workers, usage, quota }.
 */
export async function readSiteStorage(valueMax, itemsMax) {
  const read = (storage) => {
    const items = [];
    try {
      const area = storage();
      for (let i = 0; i < area.length && items.length < itemsMax; i++) {
        const name = area.key(i);
        const value = area.getItem(name) ?? '';
        items.push({ name, value: value.slice(0, valueMax), truncated: value.length > valueMax, size: name.length + value.length });
      }
    } catch {}
    return items;
  };
  const result = { origin: location.origin, local: read(() => localStorage), session: read(() => sessionStorage), databases: [], caches: [], workers: [], usage: null, quota: null };
  try { if (globalThis.indexedDB && indexedDB.databases) result.databases = (await indexedDB.databases()).filter((database) => database.name).slice(0, itemsMax).map((database) => ({ name: database.name, version: database.version ?? null })); } catch {}
  try {
    if (globalThis.caches) {
      for (const name of (await caches.keys()).slice(0, itemsMax)) {
        let count = null;
        try { count = (await (await caches.open(name)).keys()).length; } catch {}
        result.caches.push({ name, count });
      }
    }
  } catch {}
  try {
    if (navigator.serviceWorker) {
      result.workers = (await navigator.serviceWorker.getRegistrations()).slice(0, itemsMax)
        .map((registration) => ({ name: registration.scope, script: (registration.active || registration.waiting || registration.installing || {}).scriptURL || '' }));
    }
  } catch {}
  try {
    const estimate = await navigator.storage.estimate();
    if (Number.isFinite(estimate.usage)) result.usage = estimate.usage;
    if (Number.isFinite(estimate.quota)) result.quota = estimate.quota;
  } catch {}
  return result;
}
/**
 * Runs in the page (its top frame, a content script's world): change what the page's origin keeps. `action`: 'set' (a local
 * or session storage item's value), 'remove' (one item of `kind`) or 'clear' (all of it). Self-contained. Resolves to whether
 * it was done ('blocked': a database the page still has open is deleted once it lets go).
 */
export async function changeSiteStorage(action, kind, name, value) {
  const area = (which) => (which === 'local' ? localStorage : sessionStorage);
  const deleteDatabase = (database) => new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(database);
    request.onsuccess = () => resolve(true);
    request.onerror = () => resolve(false);
    request.onblocked = () => resolve('blocked');
  });
  const unregister = async (scope) => {
    for (const registration of await navigator.serviceWorker.getRegistrations()) if (scope === null || registration.scope === scope) await registration.unregister();
    return true;
  };
  try {
    if (action === 'set' && (kind === 'local' || kind === 'session')) { area(kind).setItem(name, value); return true; }
    if (action === 'remove') {
      if (kind === 'local' || kind === 'session') { const had = area(kind).getItem(name) !== null; area(kind).removeItem(name); return had; }
      if (kind === 'database') return await deleteDatabase(name);
      if (kind === 'cache') return await caches.delete(name);
      if (kind === 'worker') return await unregister(name);
      return false;
    }
    if (action === 'clear') {
      const results = [];
      for (const which of ['local', 'session']) { try { area(which).clear(); results.push(true); } catch { results.push(false); } }
      try { if (globalThis.indexedDB && indexedDB.databases) for (const database of await indexedDB.databases()) if (database.name) results.push(await deleteDatabase(database.name)); } catch { results.push(false); }
      try { if (globalThis.caches) for (const cache of await caches.keys()) results.push(await caches.delete(cache)); } catch { results.push(false); }
      try { if (navigator.serviceWorker) results.push(await unregister(null)); } catch { results.push(false); }
      return results.includes('blocked') ? 'blocked' : !results.includes(false);
    }
  } catch {}
  return false;
}

const inPage = (tab, func, args) => chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func, args })
  .then(([injection] = []) => (injection ? injection.result : undefined), () => undefined);
const isWebPage = (tab) => !!tab && /^https?:\/\//i.test(tab.url || '');

/**
 * The switcher's questions about a tab's site data ({ action, tabId, ... }): 'read' (all of it), 'remove' ({ kind, name,
 * domain?, path? }: a cookie is named by its domain and path too), 'set' ({ kind: 'cookie' | 'local' | 'session', name, value,
 * domain?, path? }) and 'clear' (all the site keeps: its cookies, storage, databases, caches and service workers). Only a web
 * page's; a cookie only among those its page has.
 */
export async function siteDataAction(message) {
  const tab = Number.isInteger(message.tabId) ? await chrome.tabs.get(message.tabId).catch(() => null) : null;
  if (!isWebPage(tab)) return { ok: false };
  const { action, kind } = message;
  if (action === 'read') {
    const [{ cookies }, storage] = await Promise.all([readCookies(tab), inPage(tab, readSiteStorage, [SITE_DATA_VALUE_MAX, SITE_DATA_ITEMS_MAX])]);
    return { ok: true, readable: !!storage, cookies: cookies.map(cleanCookie), ...(storage || { origin: new URL(tab.url).origin, local: [], session: [], databases: [], caches: [], workers: [], usage: null, quota: null }) };
  }
  if (action === 'clear') {
    const { storeId, cookies } = await readCookies(tab);
    for (const cookie of cookies) await chrome.cookies.remove({ url: cookieUrl(cookie), name: cookie.name, ...(storeId && { storeId }) }).catch(() => null);
    const done = await inPage(tab, changeSiteStorage, ['clear', null, null, null]);
    return { ok: done === true || done === 'blocked', blocked: done === 'blocked' };
  }
  if (!SITE_DATA_KINDS.includes(kind) || typeof message.name !== 'string' || (action === 'set' && (!EDITABLE.includes(kind) || typeof message.value !== 'string'))) return { ok: false };
  if (kind === 'cookie') {
    const { storeId, cookies } = await readCookies(tab);
    const cookie = cookies.find((candidate) => sameCookie(candidate, { name: message.name, domain: message.domain, path: message.path }));
    if (!cookie) return { ok: false };
    const store = storeId ? { storeId } : {};
    if (action === 'remove') return { ok: !!(await chrome.cookies.remove({ url: cookieUrl(cookie), name: cookie.name, ...store }).catch(() => null)) };
    if (action !== 'set') return { ok: false };
    const changed = await chrome.cookies.set({
      url: cookieUrl(cookie), name: cookie.name, value: message.value, path: cookie.path, secure: cookie.secure, httpOnly: cookie.httpOnly,
      ...(cookie.hostOnly ? {} : { domain: cookie.domain }), ...(cookie.sameSite && cookie.sameSite !== 'unspecified' ? { sameSite: cookie.sameSite } : {}),
      ...(cookie.session || !Number.isFinite(cookie.expirationDate) ? {} : { expirationDate: cookie.expirationDate }), ...store,
    }).catch(() => null);
    return { ok: !!changed };
  }
  if (action !== 'remove' && action !== 'set') return { ok: false };
  const done = await inPage(tab, changeSiteStorage, [action, kind, message.name, action === 'set' ? message.value : null]);
  return { ok: done === true || done === 'blocked', blocked: done === 'blocked' };
}
