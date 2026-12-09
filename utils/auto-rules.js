// Automatic download rules: per site, what to download by itself ("every new picture wider than 1500 px on this site"). Pure:
// the rules checked and matched, the throttle that pauses a rule that fires too often, and the "already downloaded by this
// rule" store (bounded). utils/auto-rules-runner.js (the background) and auto-rules-watch.js (in the matching pages) use them.
// A rule: { id, name, enabled, paused, host ('*.example.com', 'example.com'; never just '*'), path ('' all, '/photos/*', a
// prefix), collect (['images', 'videos', 'audio', 'archives', 'documents', 'links']), linkPattern (the links' addresses: a
// wildcard pattern or a part of them), conditions { minWidth, minHeight, minSize, maxSize (bytes), extensions, urlContains,
// urlRegex }, when ('load': as the page loads, 'new': and what appears later, 'button': only on Run), folder (a folder
// template: {site}, {rule}, {kind}), privateWindows, perMinute, created }.

import { extensionOf, safeFileName, safeFolder } from './media-files.js';
import { dedupeKey, siteOf } from './gallery.js';

export const AUTO_RULE_LIMITS = Object.freeze({
  RULES: 100,
  PER_MINUTE: 30, // downloads a rule may start in a minute, unless it says otherwise
  MAX_PER_MINUTE: 300,
  BURST: 2, // a rule asked for more than this many times its minute's worth in a minute: paused (a toast says so)
  VISIT: 200, // downloads one rule starts on one visit of a page at most
  SEEN_PER_RULE: 2000, // addresses a rule remembers having downloaded (the oldest forgotten first)
  SEEN_TOTAL: 20000,
  NAME: 60,
  TEXT: 300,
  EXTENSIONS: 20,
  WINDOW: 60_000,
});

export const AUTO_COLLECT = Object.freeze(['images', 'videos', 'audio', 'archives', 'documents', 'links']);
export const AUTO_WHEN = Object.freeze(['load', 'new', 'button']);
const KIND_OF_COLLECT = { images: 'image', videos: 'video', audio: 'audio', archives: 'archive', documents: 'document' };
const EXTENSIONS = {
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'jxl'],
  video: ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi', 'ogv', 'wmv', 'flv', '3gp'],
  audio: ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba', 'wma'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst'],
  document: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'csv', 'epub'],
};
const KIND_OF_EXTENSION = new Map(Object.entries(EXTENSIONS).flatMap(([kind, list]) => list.map((extension) => [extension, kind])));

/** What a file is by its address's extension: 'image', 'video', 'audio', 'archive', 'document' or '' (unknown). */
export const kindOfUrl = (url) => KIND_OF_EXTENSION.get(extensionOf(url)) || '';

// ------------------------------------------------------------------------------------------------------------ checked
const HOST = /^(?:\*\.)?(?:[a-z0-9*](?:[a-z0-9*-]{0,61}[a-z0-9*])?\.)*[a-z0-9*](?:[a-z0-9*-]{0,61}[a-z0-9*])?$/;
/** A host pattern as rules keep it ('*.example.com'), else '' (not one: empty, just '*', a scheme, a path…). */
export function cleanHost(text) {
  const host = String(text || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/:].*$/s, '').replace(/\.$/, '');
  if (!host || !HOST.test(host) || !/[a-z0-9]/.test(host.replace(/\*/g, ''))) return '';
  if (!host.replace(/^\*\./, '').includes('.') && host !== 'localhost' && !/^\d/.test(host)) return '';
  if (/^[*.]+$/.test(host.split('.').slice(-1)[0])) return ''; // (no wildcard top-level domain)
  return host;
}
const validRegex = (text) => { try { new RegExp(text, 'i'); return true; } catch { return false; } };
/** Whether a regular expression (a rule's urlRegex) can be used. */
export const isValidRegex = (text) => !text || validRegex(text);
const count = (value, max) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.min(max, Math.round(Number(value))) : 0);
const text = (value, max = AUTO_RULE_LIMITS.TEXT) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** A rule as kept (anything wrong left out or its default), else null (no host). */
export function cleanAutoRule(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const host = cleanHost(raw.host);
  if (!host) return null;
  const conditions = raw.conditions && typeof raw.conditions === 'object' ? raw.conditions : {};
  const collect = (Array.isArray(raw.collect) ? raw.collect : []).filter((kind, index, list) => AUTO_COLLECT.includes(kind) && list.indexOf(kind) === index);
  const extensions = (Array.isArray(conditions.extensions) ? conditions.extensions : String(conditions.extensions || '').split(/[\s,;]+/))
    .map((extension) => String(extension).trim().toLowerCase().replace(/^\./, '')).filter((extension, index, list) => /^[a-z0-9]{1,6}$/.test(extension) && list.indexOf(extension) === index)
    .slice(0, AUTO_RULE_LIMITS.EXTENSIONS);
  const regex = text(conditions.urlRegex);
  const path = text(raw.path, 200);
  return {
    id: typeof raw.id === 'string' && /^[\w-]{1,40}$/.test(raw.id) ? raw.id : `rule${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: text(raw.name, AUTO_RULE_LIMITS.NAME) || host.replace(/^\*\./, ''),
    enabled: raw.enabled !== false,
    paused: raw.paused === true,
    host,
    path: path && !path.startsWith('/') && !path.startsWith('*') ? `/${path}` : path,
    collect: collect.length ? collect : ['images'],
    linkPattern: text(raw.linkPattern),
    conditions: {
      minWidth: count(conditions.minWidth, 100_000), minHeight: count(conditions.minHeight, 100_000),
      minSize: count(conditions.minSize, 1e12), maxSize: count(conditions.maxSize, 1e12),
      extensions, urlContains: text(conditions.urlContains), urlRegex: validRegex(regex) ? regex : '',
    },
    when: AUTO_WHEN.includes(raw.when) ? raw.when : 'new',
    folder: text(raw.folder, 200),
    privateWindows: raw.privateWindows === true,
    perMinute: count(raw.perMinute, AUTO_RULE_LIMITS.MAX_PER_MINUTE) || AUTO_RULE_LIMITS.PER_MINUTE,
    created: Number.isFinite(Number(raw.created)) && Number(raw.created) > 0 ? Number(raw.created) : now,
  };
}

/** The rules as kept: each checked, each id once, RULES at most. */
export function cleanAutoRules(list, now = Date.now()) {
  const seen = new Set();
  const rules = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const rule = cleanAutoRule(raw, now);
    if (!rule) continue;
    if (seen.has(rule.id)) rule.id = `${rule.id.slice(0, 32)}${rules.length.toString(36)}`;
    seen.add(rule.id);
    rules.push(rule);
    if (rules.length >= AUTO_RULE_LIMITS.RULES) break;
  }
  return rules;
}

// ----------------------------------------------------------------------------------------------------------- matching
const escape = (value) => value.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
/** Whether a host matches a rule's host pattern: '*.example.com' is example.com and every site under it; 'img*.example.com' one label. */
export function hostMatches(pattern, host) {
  const wanted = String(pattern || '').toLowerCase(), name = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!wanted || !name) return false;
  const rest = wanted.startsWith('*.') ? wanted.slice(2) : wanted;
  const body = escape(rest).replace(/\*/g, '[a-z0-9-]*');
  return new RegExp(`^${wanted.startsWith('*.') ? '(?:[a-z0-9.-]+\\.)?' : ''}${body}$`).test(name);
}
/** Whether a path (with its query) matches a rule's path: '' all, a pattern with '*', else a prefix. */
export function pathMatches(pattern, path) {
  if (!pattern) return true;
  const value = String(path || '/');
  if (!pattern.includes('*')) return value.startsWith(pattern);
  return new RegExp(`^${escape(pattern).replace(/\*/g, '.*')}`, 'i').test(value);
}
/** Whether a rule applies to a page. */
export function ruleMatchesUrl(rule, url) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(parsed.protocol)) return false;
  return hostMatches(rule.host, parsed.hostname) && pathMatches(rule.path, parsed.pathname + parsed.search);
}
/** The rules that run on a page by themselves (on, not paused, not "only on Run"; in a private window only those allowed there). */
export function rulesForPage(rules, url, { incognito = false, button = false } = {}) {
  return (rules || []).filter((rule) => rule.enabled && !rule.paused && (button || rule.when !== 'button') && (!incognito || rule.privateWindows) && ruleMatchesUrl(rule, url));
}
/** The match patterns a rule's watcher is registered for (a wildcard inside a label: its parent domain; the watcher checks). */
export function matchPatternsOf(rule) {
  const host = String(rule.host || '');
  const labels = host.split('.');
  const last = labels.reduce((found, label, index) => (label.includes('*') ? index : found), -1);
  if (last < 0) return [`*://${host}/*`];
  const rest = labels.slice(last + 1).join('.');
  return rest.includes('.') || rest === 'localhost' ? [`*://*.${rest}/*`] : [];
}

const globMatches = (pattern, value) => (pattern.includes('*')
  ? new RegExp(`^${escape(pattern).replace(/\*/g, '.*')}$`, 'i').test(value)
  : value.toLowerCase().includes(pattern.toLowerCase()));

/** What a page's file is for a rule: the collect kind it counts as ('images', 'links'…), else ''. */
export function collectedAs(rule, candidate) {
  const kind = candidate.kind || kindOfUrl(candidate.url);
  for (const collect of rule.collect) {
    if (collect === 'links') { if (candidate.link && (!rule.linkPattern || globMatches(rule.linkPattern, candidate.url))) return collect; continue; }
    if (KIND_OF_COLLECT[collect] === kind) return collect;
  }
  return '';
}
/** Whether a rule needs a file's size (asked from its server) to judge it. */
export const needsSize = (rule) => !!(rule.conditions.minSize || rule.conditions.maxSize);

/**
 * Whether a page's file (`{ url, kind, link, width, height, size }`: its picture's natural size, its size in bytes, 0 when not
 * known) is one the rule downloads. A condition that can't be judged (a size not known) fails.
 */
export function candidateMatches(rule, candidate) {
  const url = String(candidate.url || '');
  if (!/^https?:\/\//i.test(url) || !collectedAs(rule, candidate)) return false;
  const conditions = rule.conditions;
  const isImage = (candidate.kind || kindOfUrl(url)) === 'image';
  if (isImage && conditions.minWidth && !(candidate.width >= conditions.minWidth)) return false;
  if (isImage && conditions.minHeight && !(candidate.height >= conditions.minHeight)) return false;
  if (conditions.minSize && !(candidate.size >= conditions.minSize)) return false;
  if (conditions.maxSize && !(candidate.size > 0 && candidate.size <= conditions.maxSize)) return false;
  if (conditions.extensions.length) {
    const extension = extensionOf(url).replace('jpeg', 'jpg');
    if (!conditions.extensions.map((value) => value.replace('jpeg', 'jpg')).includes(extension)) return false;
  }
  if (conditions.urlContains && !url.toLowerCase().includes(conditions.urlContains.toLowerCase())) return false;
  if (conditions.urlRegex) { try { if (!new RegExp(conditions.urlRegex, 'i').test(url)) return false; } catch { return false; } }
  return true;
}

/** The folder a rule's files go to: its template filled ({site}, {rule}, {kind}), made safe. */
export function ruleFolder(rule, pageUrl, collect) {
  let host = '';
  try { host = new URL(pageUrl).hostname.replace(/^www\./, ''); } catch {}
  const filled = String(rule.folder || '').replace(/\{(site|rule|kind)\}/g, (all, token) => safeFileName({ site: host, rule: rule.name, kind: collect }[token] || '', 60));
  return safeFolder(filled);
}

/**
 * A new rule made from what was picked in the media downloader ("Always download images like these on this site…"): the
 * page's site, the kinds picked, the smallest width and height among the picked pictures (what is known), their extensions.
 */
export function ruleFromItems(pageUrl, items) {
  let host = '';
  try { host = new URL(pageUrl).hostname.replace(/^www\./, ''); } catch {}
  const site = siteOf(pageUrl) || host;
  const kinds = [...new Set(items.map((item) => ({ image: 'images', video: 'videos', audio: 'audio' }[item.kind])).filter(Boolean))];
  const images = items.filter((item) => item.kind === 'image');
  const smallest = (field) => { const known = images.map((item) => Number(item[field]) || 0).filter((value) => value > 0); return known.length === images.length && known.length ? Math.min(...known) : 0; };
  const extensions = [...new Set(items.map((item) => String(item.format || extensionOf(item.url) || '').toLowerCase().replace('jpeg', 'jpg')).filter((value) => /^[a-z0-9]{2,5}$/.test(value)))];
  return {
    name: site, host: site.includes('.') || site === 'localhost' ? (site === host ? site : `*.${site}`) : host, path: '', collect: kinds.length ? kinds : ['images'], linkPattern: '',
    conditions: { minWidth: smallest('width'), minHeight: smallest('height'), minSize: 0, maxSize: 0, extensions: extensions.slice(0, AUTO_RULE_LIMITS.EXTENSIONS), urlContains: '', urlRegex: '' },
    when: 'new', folder: '{site}', privateWindows: false, perMinute: AUTO_RULE_LIMITS.PER_MINUTE, enabled: true,
  };
}

// ----------------------------------------------------------------------------------------------------------- throttle
/**
 * The throttle: of `count` files a rule wants to download now, how many it may (`allowed`: its perMinute in any minute), and
 * whether it fires too often (`pause`: it asked for more than BURST times that in the last minute). `state` ({ [ruleId]: {
 * tried: [times], done: [times] } }) is changed in place.
 */
export function throttle(state, rule, count, now = Date.now()) {
  const entry = state[rule.id] || (state[rule.id] = { tried: [], done: [] });
  const recent = (times) => times.filter((time) => now - time < AUTO_RULE_LIMITS.WINDOW);
  entry.tried = recent(entry.tried);
  entry.done = recent(entry.done);
  const limit = rule.perMinute || AUTO_RULE_LIMITS.PER_MINUTE;
  const allowed = Math.max(0, Math.min(count, limit - entry.done.length));
  const pause = entry.tried.length + count > limit * AUTO_RULE_LIMITS.BURST;
  for (let i = 0; i < Math.min(count, limit * AUTO_RULE_LIMITS.BURST + 1); i++) entry.tried.push(now);
  for (let i = 0; i < allowed; i++) entry.done.push(now);
  return { allowed: pause ? 0 : allowed, pause };
}
/**
 * The cap per page visit: of `count` files, how many a rule may still start on this visit (`visits`: { [tabId]: { url,
 * rules: { [ruleId]: started } } }, a new address starting a new visit; changed in place).
 */
export function visitAllowance(visits, tabId, url, ruleId, count, cap = AUTO_RULE_LIMITS.VISIT) {
  const visit = visits[tabId] && visits[tabId].url === url ? visits[tabId] : (visits[tabId] = { url, rules: {} });
  const started = visit.rules[ruleId] || 0;
  const allowed = Math.max(0, Math.min(count, cap - started));
  visit.rules[ruleId] = started + allowed;
  return allowed;
}

// ------------------------------------------------------------------------------------------- what a rule has downloaded
/** The key a file is remembered by: its address without a CDN's sizes (one picture in two sizes: downloaded once). */
export const seenKey = (url) => dedupeKey(url);
/** Whether a rule has downloaded this file already. */
export const hasSeen = (store, ruleId, url) => !!(store && store[ruleId] && store[ruleId].urls && store[ruleId].urls[seenKey(url)]);

/**
 * The store with these files noted as downloaded by the rule (its count and last time too), each rule keeping its
 * SEEN_PER_RULE latest. A new object; `store` left as it was.
 */
export function recordSeen(store, ruleId, urls, now = Date.now()) {
  const before = (store && store[ruleId]) || { count: 0, last: 0, urls: {} };
  const known = { ...before.urls };
  for (const url of urls) known[seenKey(url)] = now;
  let entries = Object.entries(known);
  if (entries.length > AUTO_RULE_LIMITS.SEEN_PER_RULE) entries = entries.sort((a, b) => b[1] - a[1]).slice(0, AUTO_RULE_LIMITS.SEEN_PER_RULE);
  return { ...store, [ruleId]: { count: before.count + urls.length, last: urls.length ? now : before.last, urls: Object.fromEntries(entries) } };
}

/** The store without the rules that are gone, and SEEN_TOTAL addresses at most in all (the oldest forgotten). */
export function pruneSeen(store, ruleIds, total = AUTO_RULE_LIMITS.SEEN_TOTAL) {
  const keep = new Set(ruleIds);
  const kept = Object.fromEntries(Object.entries(store || {}).filter(([id, entry]) => keep.has(id) && entry && typeof entry === 'object'));
  const all = Object.entries(kept).flatMap(([id, entry]) => Object.entries(entry.urls || {}).map(([key, time]) => [id, key, time]));
  if (all.length <= total) return kept;
  const cutoff = new Set(all.sort((a, b) => b[2] - a[2]).slice(total).map(([id, key]) => `${id}\n${key}`));
  return Object.fromEntries(Object.entries(kept).map(([id, entry]) => [id, { ...entry, urls: Object.fromEntries(Object.entries(entry.urls || {}).filter(([key]) => !cutoff.has(`${id}\n${key}`))) }]));
}
