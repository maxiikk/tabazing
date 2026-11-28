// Recognising the extension's own URLs.
// With "use_dynamic_url", chrome.runtime.getURL() returns a per-session random
// origin, while Chrome still reports some URLs (e.g. message senders) with the
// real extension id. Accept both.

const ORIGINS = [...new Set([chrome.runtime.getURL(''), `chrome-extension://${chrome.runtime.id}/`])];

export function isOwnUrl(url, path = '') {
  return typeof url === 'string' && ORIGINS.some((origin) => url.startsWith(origin + path));
}

// Key for the on-disk preview cache. Tab IDs don't survive a restart, URLs do.
// Drops the #fragment and any trailing slash, so https://a.com, https://a.com/
// and https://a.com/#top share one preview. Returns '' for anything unusable.
// Remembered: the switcher asks for the same few hundred addresses many times per redraw, and each
// answer means parsing the URL; every read of the workspaces asks for each of their tabs (40 x 300).
// Bounded (the oldest go first), and very long addresses (data: URLs) aren't kept.
export const NORMALIZED_URLS = 20000;
const normalized = new Map();
export function normalizeUrl(url) {
  if (typeof url !== 'string' || !url) return '';
  let normalizedUrl = normalized.get(url);
  if (normalizedUrl === undefined) {
    normalizedUrl = parseNormal(url);
    if (normalizedUrl === url) normalizedUrl = url; // (kept once, not twice: most addresses are their own key)
    if (url.length <= 2048) {
      if (normalized.size >= NORMALIZED_URLS) normalized.delete(normalized.keys().next().value);
      normalized.set(url, normalizedUrl);
    }
  }
  return normalizedUrl;
}
function parseNormal(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    if (parsed.pathname.length > 1) parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return parsed.href;
  } catch {
    return '';
  }
}

// Sites Chrome never lets an extension screenshot or draw on, even with access to all sites.
const NO_CAPTURE_HOSTS = /^(chromewebstore\.google\.com|chrome\.google\.com|microsoftedge\.microsoft\.com)$/;
export function isCapturableUrl(url) {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return false;
    if (NO_CAPTURE_HOSTS.test(parsed.host) && (parsed.host !== 'chrome.google.com' || parsed.pathname.startsWith('/webstore'))) return false;
    return true;
  } catch { return false; }
}

// Blank pages, New Tab pages and our own pages aren't worth listing as "recently closed".
export function isWorthReopening(url) {
  if (!url || isOwnUrl(url)) return false;
  return !/^(about:blank|chrome:\/\/newtab|chrome-search:|edge:\/\/newtab|brave:\/\/newtab)/.test(url);
}
