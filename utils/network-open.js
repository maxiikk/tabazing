// The network inspector's settings (storage.local KEY.NETWORK) and opening it for a tab: the light part, shared by the
// background (its right-click menus), the switcher (a card's menu, the palette, the drawer) and the page itself
// (network.js). What the page does with what it captures is utils/network.js.
import { KEY, NETWORK_PAGE } from './constants.js';
import { opensOutsidePrivate } from './browser.js';

/** Every column of the request list, in their default order. */
export const NETWORK_COLUMNS = Object.freeze(['name', 'status', 'method', 'type', 'initiator', 'protocol', 'remote', 'size', 'time', 'speed', 'priority', 'cookies', 'setCookies', 'cache', 'waterfall']);
/** The columns shown until they are chosen otherwise. */
export const NETWORK_DEFAULT_COLUMNS = Object.freeze(['name', 'status', 'method', 'type', 'initiator', 'size', 'time', 'waterfall']);
/** How many requests the list keeps, at most (the oldest go first). */
export const NETWORK_MAX_REQUESTS = Object.freeze([1000, 2000, 5000, 10000, 20000]);
export const NETWORK_TIME_FORMATS = Object.freeze(['auto', 'milliseconds', 'seconds']);
export const NETWORK_SIZE_UNITS = Object.freeze(['decimal', 'binary']);
export const NETWORK_OPEN_IN = Object.freeze(['tab', 'window']);
const MIN_WIDTH = 40, MAX_WIDTH = 1200, MIN_DETAIL = 280, MAX_DETAIL = 2000;

export const NETWORK_DEFAULTS = Object.freeze({
  columns: NETWORK_DEFAULT_COLUMNS,
  widths: Object.freeze({}),
  sort: Object.freeze([]),
  preserveLog: false,
  openIn: 'tab',
  maxRequests: 5000,
  timeFormat: 'auto',
  sizeUnits: 'decimal',
  bodies: false,
  detailSize: 0,
});

/** `value` (as stored, perhaps by an older version, or anything) as settings: every field there and valid. */
export function cleanNetworkSettings(value) {
  const stored = value && typeof value === 'object' ? value : {};
  const columns = Array.isArray(stored.columns) ? [...new Set(stored.columns.filter((id) => NETWORK_COLUMNS.includes(id)))] : [];
  const widths = {};
  for (const [id, width] of Object.entries(stored.widths && typeof stored.widths === 'object' ? stored.widths : {})) {
    if (NETWORK_COLUMNS.includes(id) && Number.isFinite(width)) widths[id] = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)));
  }
  const sort = (Array.isArray(stored.sort) ? stored.sort : [])
    .filter((key) => key && NETWORK_COLUMNS.includes(key.column))
    .map((key) => ({ column: key.column, descending: !!key.descending }))
    .filter((key, index, keys) => keys.findIndex((other) => other.column === key.column) === index)
    .slice(0, 3);
  const pick = (list, given, fallback) => (list.includes(given) ? given : fallback);
  return {
    columns: columns.length ? columns : [...NETWORK_DEFAULT_COLUMNS],
    widths,
    sort,
    preserveLog: stored.preserveLog === true,
    openIn: pick(NETWORK_OPEN_IN, stored.openIn, NETWORK_DEFAULTS.openIn),
    maxRequests: pick(NETWORK_MAX_REQUESTS, stored.maxRequests, NETWORK_DEFAULTS.maxRequests),
    timeFormat: pick(NETWORK_TIME_FORMATS, stored.timeFormat, NETWORK_DEFAULTS.timeFormat),
    sizeUnits: pick(NETWORK_SIZE_UNITS, stored.sizeUnits, NETWORK_DEFAULTS.sizeUnits),
    bodies: stored.bodies === true,
    detailSize: Number.isFinite(stored.detailSize) && stored.detailSize > 0 ? Math.round(Math.min(MAX_DETAIL, Math.max(MIN_DETAIL, stored.detailSize))) : 0,
  };
}

export async function getNetworkSettings() {
  const stored = await chrome.storage.local.get(KEY.NETWORK).catch(() => ({}));
  return cleanNetworkSettings(stored[KEY.NETWORK]);
}
/** Change some settings (`patch`), keeping the others. Resolves to all of them. */
export async function updateNetworkSettings(patch) {
  const settings = cleanNetworkSettings({ ...await getNetworkSettings(), ...patch });
  await chrome.storage.local.set({ [KEY.NETWORK]: settings });
  return settings;
}

/** The inspector's address for the tab `tabId`. */
export const networkPageUrl = (tabId) => `${chrome.runtime.getURL(NETWORK_PAGE)}?tab=${encodeURIComponent(tabId)}`;
/** Whether the requests of a page at `url` can be seen: a web page (or a file); not the browser's or an extension's own. */
export const isInspectableUrl = (url) => /^(?:https?|file|ftp):/i.test(String(url || ''));
/** The tab the inspector's address `url` inspects, or null. */
export function networkTabOf(url) {
  try { const id = Number(new URL(url).searchParams.get('tab')); return Number.isInteger(id) && id >= 0 ? id : null; } catch { return null; }
}

/**
 * Open the network inspector for `tab` ({ id, windowId, index }): an inspector already open for it comes to the front; else
 * a new one opens, as Settings says, in a tab right after it or in a window of its own. Resolves to the inspector's tab.
 */
export async function openNetworkInspector(tab) {
  const url = networkPageUrl(tab.id);
  const open = (await chrome.tabs.query({}).catch(() => [])).find((other) => other.url === url || other.pendingUrl === url);
  if (open) {
    await chrome.tabs.update(open.id, { active: true });
    await chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
    return open;
  }
  const { openIn } = await getNetworkSettings();
  if (openIn === 'window' || opensOutsidePrivate(url, tab.incognito)) {
    const window = await chrome.windows.create({ url, type: 'popup', width: 1200, height: 800, focused: true });
    return (window.tabs && window.tabs[0]) || null;
  }
  const where = Number.isInteger(tab.windowId) ? { windowId: tab.windowId } : {};
  if (Number.isInteger(tab.index)) where.index = tab.index + 1;
  return chrome.tabs.create({ url, active: true, openerTabId: tab.id, ...where });
}
