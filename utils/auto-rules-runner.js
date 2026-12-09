// Automatic download rules, the background's side (background.js wires it in): auto-rules-watch.js is registered for the
// sites the rules name (and put in the open pages of those sites when the rules change), says what files its page has, and
// this downloads those a rule wants (utils/auto-rules.js: its conditions, each file once, the throttle and the cap per
// visit) through the download manager's queue. Only on the sites a rule lists; in a private window only with a rule that
// says so (and the extension allowed there).

import { KEY, MESSAGE } from './constants.js';
import {
  cleanAutoRule, cleanAutoRules, rulesForPage, ruleMatchesUrl, matchPatternsOf, candidateMatches, collectedAs, needsSize, ruleFolder,
  throttle, visitAllowance, hasSeen, recordSeen, pruneSeen, kindOfUrl, ruleFromItems, AUTO_RULE_LIMITS,
} from './auto-rules.js';
import { checkAll } from './gallery.js';
import { downloadMedia, probeFile } from './media-downloads.js';
import { mediaName, extensionOf } from './media-files.js';

const SCRIPT_ID = 'tabazing-auto-rules';
const WATCH_FILE = 'auto-rules-watch.js';
const ITEMS_MAX = 500; // files one report may name
const PROBES_MAX = 60; // sizes asked of their servers for one report and rule
const TOAST_MILLISECONDS = 1500; // a rule's downloads said together after this quiet
const SCAN_MILLISECONDS = 10_000;

let hooks = { downloaded() {}, paused() {} };
const throttles = {}; // { [ruleId]: { tried, done } }
const visits = {}; // { [tabId]: { url, rules } }
const toasts = new Map(); // `${tabId} ${ruleId}` -> { tab, rule, count, kinds, timer }
let saving = Promise.resolve();
let syncing = Promise.resolve();
let reports = Promise.resolve();

/** `downloaded({ tab, rule, count, images })` (a rule's downloads, grouped), `paused({ tab, rule })` (it fired too often). */
export function watchAutoRules(options) { hooks = { ...hooks, ...options }; }

export async function readAutoRules() {
  const stored = (await chrome.storage.local.get(KEY.AUTO_RULES).catch(() => ({})))[KEY.AUTO_RULES];
  return cleanAutoRules(stored);
}
async function readSeen() {
  const stored = (await chrome.storage.local.get(KEY.AUTO_RULES_SEEN).catch(() => ({})))[KEY.AUTO_RULES_SEEN];
  return stored && typeof stored === 'object' ? stored : {};
}
// The rules (and what they downloaded) changed one at a time: `change(rules, seen)` answers the new { rules?, seen? }.
function update(change) {
  const run = saving.then(async () => {
    const [rules, seen] = await Promise.all([readAutoRules(), readSeen()]);
    const next = await change(rules, seen);
    const write = {};
    if (next && next.rules) write[KEY.AUTO_RULES] = cleanAutoRules(next.rules);
    if (next && next.seen) write[KEY.AUTO_RULES_SEEN] = pruneSeen(next.seen, (write[KEY.AUTO_RULES] || rules).map((rule) => rule.id));
    if (Object.keys(write).length) await chrome.storage.local.set(write);
    return next && next.answer;
  });
  saving = run.catch(() => {});
  return run;
}

// ------------------------------------------------------------------------------------------------ the watcher's pages
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const watched = (rules) => rules.filter((rule) => rule.enabled && !rule.paused && rule.when !== 'button');
async function canRunInPrivate() {
  return !!(chrome.extension && chrome.extension.isAllowedIncognitoAccess && (await Promise.resolve(chrome.extension.isAllowedIncognitoAccess()).catch(() => false)));
}

/**
 * Registers the watcher for the sites of the rules that run by themselves (none: unregistered), and with `inject` puts it in
 * the open pages they apply to now (those that have it already read their rules again). One at a time.
 */
export function syncAutoRules({ inject = false } = {}) {
  const run = syncing.then(async () => {
    const rules = await readAutoRules();
    const active = watched(rules);
    const patterns = [...new Set(active.flatMap(matchPatternsOf))].sort();
    const [registered] = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] }).catch(() => []);
    if (!patterns.length) {
      if (registered) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] }).catch(() => {});
    } else if (!(registered && sameJson([...(registered.matches || [])].sort(), patterns))) {
      if (registered) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] }).catch(() => {});
      await chrome.scripting.registerContentScripts([{ id: SCRIPT_ID, js: [WATCH_FILE], matches: patterns, runAt: 'document_idle', allFrames: false, persistAcrossSessions: true }]).catch(() => {});
    }
    if (inject && active.length) {
      const tabs = await chrome.tabs.query({}).catch(() => []);
      await Promise.all(tabs.filter((tab) => !tab.discarded && rulesForPage(active, tab.url || '', { incognito: tab.incognito }).length)
        .map((tab) => injectWatcher(tab.id)));
    }
    return patterns.length;
  });
  syncing = run.catch(() => {});
  return run;
}
const injectWatcher = (tabId) => chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: [WATCH_FILE] }).then(() => true, () => false);

// What a page's watcher asks to know: the rules that run there by themselves (what it needs of them).
async function rulesOfTab(tab) {
  if (tab.incognito && !(await canRunInPrivate())) return [];
  return rulesForPage(await readAutoRules(), tab.url || '', { incognito: tab.incognito });
}

// ---------------------------------------------------------------------------------------------------------- judging
const cleanItem = (item) => (item && typeof item === 'object' && typeof item.url === 'string' && /^https?:\/\//i.test(item.url) && item.url.length <= 4000 ? {
  url: item.url.replace(/#.*$/s, ''), kind: ['image', 'video', 'audio'].includes(item.kind) ? item.kind : '', link: item.link === true,
  width: Number(item.width) > 0 ? Math.round(Number(item.width)) : 0, height: Number(item.height) > 0 ? Math.round(Number(item.height)) : 0, size: 0,
} : null);
function cleanItems(items) {
  const seen = new Set();
  const list = [];
  for (const raw of Array.isArray(items) ? items.slice(0, ITEMS_MAX * 2) : []) {
    const item = cleanItem(raw);
    if (!item || seen.has(item.url)) continue;
    seen.add(item.url);
    list.push(item);
    if (list.length >= ITEMS_MAX) break;
  }
  return list;
}
// The page's files a rule wants (sizes asked of their servers when it says how big), not downloaded by it before (`seen`).
async function wanted(rule, items, seen) {
  const candidates = items.filter((item) => collectedAs(rule, item) && !(seen && hasSeen(seen, rule.id, item.url)));
  if (needsSize(rule)) {
    const probed = candidates.slice(0, PROBES_MAX);
    await checkAll(probed.map((item) => item.url), probeFile, { onResult: (url, probe, index) => { if (probe) probed[index].size = Number(probe.size) || 0; } });
  }
  return candidates.filter((item) => candidateMatches(rule, item));
}
const fileOf = (rule, item) => {
  const extension = extensionOf(item.url).replace('jpeg', 'jpg');
  const kind = item.kind || kindOfUrl(item.url) || 'file';
  return { url: item.url, name: mediaName({ url: item.url }) || 'file', extension, format: extension, kind, size: item.size || 0, collect: collectedAs(rule, item) };
};

/**
 * What a page's watcher found (`phase`: 'load', what the page had as it loaded; 'new', what came later), downloaded for each
 * rule that wants it: each file once per rule, at most its perMinute in a minute and VISIT per visit; a rule that asks for
 * far more is paused. Answers { ok, started }.
 */
export function autoRulesFound(tab, message) {
  return serially(async () => {
    const items = cleanItems(message.items);
    if (!tab || !items.length) return { ok: true, started: 0 };
    const rules = (await rulesOfTab(tab)).filter((rule) => message.phase !== 'new' || rule.when === 'new');
    if (!rules.length) return { ok: true, started: 0 };
    const visit = `${tab.url}\n${String(message.visit || '').slice(0, 40)}`;
    let started = 0;
    for (const rule of rules) started += await runRule(tab, rule, items, visit);
    return { ok: true, started };
  });
}
// One report (or Run) at a time: two at once could both download a file before either noted it.
function serially(task) {
  const run = reports.then(task);
  reports = run.catch(() => {});
  return run;
}
async function runRule(tab, rule, items, visit) {
  const seen = await readSeen();
  const found = await wanted(rule, items, seen);
  if (!found.length) return 0;
  const { allowed, pause } = throttle(throttles, rule, found.length);
  if (pause) {
    await update((rules) => ({ rules: rules.map((x) => (x.id === rule.id ? { ...x, paused: true } : x)) }));
    hooks.paused({ tab, rule });
    return 0;
  }
  const count = visitAllowance(visits, tab.id, visit, rule.id, allowed);
  if (!count) return 0;
  const files = found.slice(0, count).map((item) => fileOf(rule, item));
  const groups = new Map();
  for (const file of files) {
    const folder = ruleFolder(rule, tab.url, file.collect);
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(file);
  }
  let started = 0;
  for (const [folder, list] of groups) {
    const answer = await downloadMedia(tab.id, list, { folder, start: 'queue' }).catch(() => null);
    if (answer) started += (answer.direct || 0) + (answer.managed || 0) + (answer.planned || 0);
  }
  if (!started) return 0;
  await update((rules, stored) => ({ seen: recordSeen(stored, rule.id, files.map((file) => file.url)) }));
  sayLater(tab, rule, started, files.every((file) => file.kind === 'image'));
  return started;
}
function sayLater(tab, rule, count, images) {
  const key = `${tab.id} ${rule.id}`;
  const entry = toasts.get(key) || { tab, rule, count: 0, images: true, timer: 0 };
  entry.count += count;
  entry.images = entry.images && images;
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => { toasts.delete(key); hooks.downloaded({ tab: entry.tab, rule: entry.rule, count: entry.count, images: entry.images }); }, TOAST_MILLISECONDS);
  toasts.set(key, entry);
}

// ----------------------------------------------------------------------------------------------------- test and run
// The open tab a rule is for: the one on screen if it is, else the one used last.
async function tabForRule(rule, tabId) {
  if (Number.isInteger(tabId)) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    return tab && ruleMatchesUrl(rule, tab.url || '') ? tab : null;
  }
  const tabs = (await chrome.tabs.query({}).catch(() => [])).filter((tab) => !tab.discarded && ruleMatchesUrl(rule, tab.url || '') && (!tab.incognito || rule.privateWindows));
  return tabs.sort((a, b) => (b.active - a.active) || ((b.lastAccessed || 0) - (a.lastAccessed || 0)))[0] || null;
}
// What the page in `tab` has now (its watcher put in if it isn't there yet).
async function scanTab(tab) {
  if (!(await injectWatcher(tab.id))) return null;
  const answer = await Promise.race([
    chrome.tabs.sendMessage(tab.id, { type: MESSAGE.AUTO_RULES, action: 'scan' }, { frameId: 0 }).catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), SCAN_MILLISECONDS)),
  ]);
  return answer && Array.isArray(answer.items) ? cleanItems(answer.items) : null;
}

/**
 * The rules' buttons (MESSAGE.AUTO_RULES from the switcher and the download manager page): list, save ({ rule }), remove ({ id }),
 * toggle ({ id, enabled }), site ({ url }: the rules of a page), site-toggle ({ url, enabled }), test ({ rule, tabId? }: what it
 * would download in its open page now, nothing downloaded), run ({ id, tabId? }: now, in its open page), draft ({ url, items }:
 * a new rule from what was picked, left for the download page's editor) and forget ({ id }: what it downloaded).
 */
export async function autoRulesAction(message) {
  switch (message.action) {
    case 'list': {
      const [rules, seen] = await Promise.all([readAutoRules(), readSeen()]);
      return { ok: true, rules, stats: Object.fromEntries(rules.map((rule) => [rule.id, { count: (seen[rule.id] && seen[rule.id].count) || 0, last: (seen[rule.id] && seen[rule.id].last) || 0 }])), private: await canRunInPrivate() };
    }
    case 'save': {
      const rule = cleanAutoRule(message.rule);
      if (!rule) return { ok: false, error: 'host' };
      return update((rules) => {
        const index = rules.findIndex((x) => x.id === rule.id);
        if (index < 0 && rules.length >= AUTO_RULE_LIMITS.RULES) return { answer: { ok: false, error: 'full' } };
        const next = index < 0 ? [...rules, rule] : rules.map((x, i) => (i === index ? { ...rule, created: x.created } : x));
        return { rules: next, answer: { ok: true, id: rule.id } };
      });
    }
    case 'remove':
      return update((rules, seen) => ({ rules: rules.filter((rule) => rule.id !== message.id), seen, answer: { ok: true } }));
    case 'toggle':
      return update((rules) => ({ rules: rules.map((rule) => (rule.id === message.id ? { ...rule, enabled: message.enabled === true, paused: false } : rule)), answer: { ok: true } }));
    case 'forget':
      return update((rules, seen) => { const next = { ...seen }; delete next[message.id]; return { seen: next, answer: { ok: true } }; });
    case 'site': {
      const url = String(message.url || '');
      const rules = (await readAutoRules()).filter((rule) => ruleMatchesUrl(rule, url));
      return { ok: true, rules };
    }
    case 'site-toggle': {
      const url = String(message.url || '');
      return update((rules) => ({ rules: rules.map((rule) => (ruleMatchesUrl(rule, url) ? { ...rule, enabled: message.enabled === true, paused: false } : rule)), answer: { ok: true } }));
    }
    case 'draft': {
      const items = (Array.isArray(message.items) ? message.items : []).slice(0, 500).filter((item) => item && typeof item.url === 'string');
      const rule = ruleFromItems(String(message.url || ''), items);
      if (!cleanAutoRule(rule)) return { ok: false, error: 'host' };
      await chrome.storage.session.set({ [KEY.AUTO_RULE_DRAFT]: { rule, at: Date.now() } });
      return { ok: true };
    }
    case 'test':
    case 'run': {
      const rule = message.action === 'test' ? cleanAutoRule(message.rule) : (await readAutoRules()).find((x) => x.id === message.id);
      if (!rule) return { ok: false, error: 'rule' };
      const tab = await tabForRule(rule, message.tabId);
      if (!tab) return { ok: false, error: 'no-tab' };
      if (tab.incognito && !(await canRunInPrivate())) return { ok: false, error: 'no-tab' };
      const items = await scanTab(tab);
      if (!items) return { ok: false, error: 'page', title: tab.title || '' };
      const page = { title: tab.title || '', url: tab.url || '' };
      if (message.action === 'test') {
        const found = await wanted(rule, items, await readSeen());
        return { ok: true, page, total: items.length, items: found.slice(0, 200).map(({ url, kind, width, height, size }) => ({ url, kind: kind || kindOfUrl(url), width, height, size })), count: found.length };
      }
      const started = await serially(() => runRule(tab, rule, items, `${tab.url}\nrun${Date.now()}`));
      return { ok: true, page, started };
    }
    default: return { ok: false };
  }
}

/** What a page's watcher says (MESSAGE.AUTO_RULES from a page): hello (its rules), found ({ items, phase, visit }). */
export async function autoRulesFromPage(tab, message) {
  if (message.action === 'hello') {
    const rules = await rulesOfTab(tab);
    return { rules: rules.map((rule) => ({ id: rule.id, when: rule.when })) };
  }
  if (message.action === 'found') return autoRulesFound(tab, message);
  return null;
}

/** The rules changed: the watcher follows; what gone rules downloaded is forgotten. */
export function autoRulesChanged() {
  syncAutoRules({ inject: true }).catch(() => {});
  update((rules, seen) => ({ seen })).catch(() => {});
}
/** A tab closed: its visit forgotten. */
export function autoRulesTabRemoved(tabId) { delete visits[tabId]; }
