// Switch environment (a page tool): sets of addresses the same site runs at (local, dev, staging, production…), each a
// "base": an origin and perhaps a path it starts with. The page open at one of them opens at another with the rest of its
// address kept (http://localhost:3000/cart?id=7 -> https://shop.example/cart?id=7). Kept in storage.local
// (KEY.ENVIRONMENTS); the switcher's dialog makes, changes and uses them (switcher.js openEnvironments).
import { KEY } from './constants.js';
import { asUrl } from './web.js';

export const ENVIRONMENTS_MAX = 30; // sets kept
export const BASES_MAX = 12; // addresses in a set
const NAME_MAX = 60, LABEL_MAX = 40, URL_MAX = 2048;
/** The kinds of address a base can be told to be by its host, for its first label (each one's word is translated). */
export const ENVIRONMENT_KINDS = Object.freeze(['local', 'dev', 'test', 'staging', 'preview', 'production']);

const randomId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/**
 * A base's address as kept: 'https://host[:port][/path]' (lower-case origin, no slash at the end, no query), or '' when it
 * isn't a web address. Typed without its scheme it is http on this computer ('localhost:3000'), else https (asUrl).
 */
export function cleanBase(value) {
  const text = String(value || '').trim();
  let url;
  try { url = new URL(asUrl(text) || text); } catch { return ''; }
  if (!/^https?:$/.test(url.protocol) || !url.host) return '';
  const path = decodeURI(url.pathname).replace(/\/+$/, '');
  return (url.origin + path).slice(0, URL_MAX);
}
/** Anything (as stored, perhaps by an older version) as the list of sets: [{ id, name, bases: [{ id, label, url }] }], each valid, at most ENVIRONMENTS_MAX. */
export function cleanEnvironments(value) {
  const sets = [];
  for (const set of Array.isArray(value) ? value : []) {
    if (!set || typeof set !== 'object') continue;
    const bases = [];
    for (const base of Array.isArray(set.bases) ? set.bases : []) {
      const url = cleanBase(base && base.url);
      if (!url || bases.some((other) => other.url === url)) continue;
      bases.push({ id: typeof base.id === 'string' && base.id ? base.id.slice(0, 24) : randomId(), label: String(base.label || '').trim().slice(0, LABEL_MAX), url });
      if (bases.length >= BASES_MAX) break;
    }
    if (!bases.length) continue;
    sets.push({ id: typeof set.id === 'string' && set.id ? set.id.slice(0, 24) : randomId(), name: String(set.name || '').trim().slice(0, NAME_MAX), bases });
    if (sets.length >= ENVIRONMENTS_MAX) break;
  }
  return sets;
}
export async function getEnvironments() {
  const stored = await chrome.storage.local.get(KEY.ENVIRONMENTS).catch(() => ({}));
  return cleanEnvironments(stored[KEY.ENVIRONMENTS]);
}
export async function saveEnvironments(sets) {
  const clean = cleanEnvironments(sets);
  await chrome.storage.local.set({ [KEY.ENVIRONMENTS]: clean });
  return clean;
}
export const newEnvironmentId = randomId;

const parse = (url) => { try { const parsed = new URL(url); return /^https?:$/.test(parsed.protocol) ? parsed : null; } catch { return null; } };
/** The path a base starts with ('' for none), and its origin. */
function baseParts(base) {
  const url = parse(base.url);
  return url ? { origin: url.origin, path: decodeURI(url.pathname).replace(/\/+$/, '') } : null;
}
/**
 * The set and base the address `url` is at ({ set, base, rest }: `rest` what follows the base, path, query and hash), the
 * base with the longest path when several are; null when none is.
 */
export function matchEnvironment(url, sets) {
  const page = parse(url);
  if (!page) return null;
  const path = decodeURI(page.pathname);
  let best = null;
  for (const set of sets || []) {
    for (const base of set.bases || []) {
      const parts = baseParts(base);
      if (!parts || parts.origin !== page.origin) continue;
      if (parts.path && path !== parts.path && !path.startsWith(parts.path + '/')) continue;
      if (!best || parts.path.length > best.length) best = { set, base, length: parts.path.length, rest: path.slice(parts.path.length) + page.search + page.hash };
    }
  }
  return best && { set: best.set, base: best.base, rest: best.rest };
}
/** The address `rest` (what followed a base: '/cart?id=7') has at another base. */
export function addressAt(base, rest) {
  const parts = baseParts(base);
  if (!parts) return '';
  const tail = String(rest || '');
  const joined = parts.path + (tail && !/^[/?#]/.test(tail) ? '/' + tail : tail);
  return parts.origin + (joined.startsWith('/') ? '' : '/') + joined;
}
/** What a base's host says it is (ENVIRONMENT_KINDS): localhost and the like are 'local', 'staging.shop.example' is 'staging'; any other: 'production'. */
export function environmentKind(url) {
  const page = parse(url);
  if (!page) return 'production';
  const host = page.hostname.toLowerCase();
  if (host === 'localhost' || /^(127\.|0\.0\.0\.0$|\[::1\]$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || /\.(localhost|local|test|internal|lan)$/.test(host)) return 'local';
  const labels = host.split('.').slice(0, -1).join('.');
  if (/(^|[.-])(stag|stage|staging|stg)\d*([.-]|$)/.test(labels)) return 'staging';
  if (/(^|[.-])(dev|develop|development)\d*([.-]|$)/.test(labels)) return 'dev';
  if (/(^|[.-])(test|testing|qa|uat|sandbox)\d*([.-]|$)/.test(labels)) return 'test';
  if (/(^|[.-])(preview|pr-\d+|deploy-preview-\d+)([.-]|$)/.test(labels) || /\.(vercel\.app|netlify\.app|pages\.dev)$/.test(host)) return 'preview';
  return 'production';
}
// The name of the site a host is of, without what tells the environments apart: 'staging.shop.example' -> 'shop.example'.
const siteName = (host) => host.toLowerCase().replace(/^(www|stag|stage|staging|stg|dev|develop|development|test|testing|qa|uat|preview)\d*[.-]/, '');
/**
 * Where else the page at `url` may run, from the open tabs' addresses (`urls`): other origins open at the same path (not
 * the home page), or of the same site name. Origins, at most 6, none of them `url`'s or already in `taken`.
 */
export function suggestBases(url, urls, taken = []) {
  const page = parse(url);
  if (!page) return [];
  const known = new Set([page.origin, ...taken.map((base) => (parse(base) || {}).origin).filter(Boolean)]);
  const found = [];
  for (const other of urls || []) {
    const tab = parse(other);
    if (!tab || known.has(tab.origin)) continue;
    const samePath = page.pathname.length > 1 && tab.pathname === page.pathname;
    if (samePath || siteName(tab.host) === siteName(page.host)) { known.add(tab.origin); found.push(tab.origin); }
    if (found.length >= 6) break;
  }
  return found;
}
