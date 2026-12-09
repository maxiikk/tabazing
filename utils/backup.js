// Backup & Restore: everything Windowful tabs keeps, as one zip ("windowful-tabs-backup-<date>.zip") with a "backup" folder of JSON
// files, and back. A restore adds (merges) by default: nothing there is deleted, and nothing is made twice. Each kind can
// instead be left out, or (those in REPLACEABLE) replace what is here: what is here goes first, and comes back if the
// backup's can't be written. What isn't the user's own (caches, the closed-tab log, the photo editor's unsaved picture)
// isn't in a backup.
//
//   backup/info.json            what this is: { app, version, made, files, schema } (schema: BACKUP_SCHEMA; none before 6.56: 1)
//   backup/settings.json        Settings (restored only when asked: it replaces the current ones)
//   backup/notes.json           notes on pages (tabs): [{ url, note, t }]
//   backup/titles.json          names given to tabs (shown instead of their pages' titles): [{ url, title, t }]
//   backup/bookmark-notes.json  notes on bookmarks: [{ url, title, path, note, t }] (the bookmark: its address in that folder)
//   backup/stars.json           starred pages: [{ url, title, t }]
//   backup/bookmarks.json       every bookmark and folder: [{ title, type, children: [{ title, url } | { title, children }] }]
//   backup/archive.json         the archived tabs (also in bookmarks.json, under the archive folder): [{ url, title, t }]
//   backup/snoozed.json         snoozed tabs: [{ url, title, at, pinned, group }]
//   backup/highlights.json      text highlighted on pages: [{ url, title, items: [{ id, color, exact, prefix, suffix, start, end, note, t }] }]
//   backup/sticky-notes.json    sticky notes on pages: [{ url, title, items: [{ id, text, color, x, y, width, height, viewportWidth, anchor, collapsed, sized, z, t, edited }] }]
//   backup/drawings.json        drawings on pages: [{ url, title, t, hidden?, items: [{ id, kind, points | x, y, width, height, stroke, fill, … }], images: { id: data: URL } }] (utils/drawings.js)
//   backup/workspaces.json      workspaces: [{ name, color, key, icon, tabs: [{ url, title, pinned }], sites, groups, pinned }]
//                               (utils/workspaces.js; one made before 6.25 has `pages`, its addresses, instead of `tabs`)
//   backup/snippets.json        text snippets: [{ name, abbreviation, body, folder, uses, used }] (utils/snippets.js)
//   backup/form-sets.json       the Form filler's saved sets: [{ name, origin, path, digit, passwords, fields: [{ name, id, autocomplete, label, type, value | checked | values }], created, updated }] (utils/form-sets.js)
//   backup/site-code.json       Site CSS & JS's rules, in their order: [{ name, enabled, scope, target, css, js, runAt, world, created, updated, url }] (utils/site-code.js)
//   backup/hidden-elements.json elements kept hidden on pages: [{ scope, target, selector, label: { tag, text }, enabled, created }] (utils/hidden-elements.js;
//                               none before 6.60: a backup without it restores the rest)
//   backup/request-rules.json   Request rules for everywhere (not a tab's), in their order: [{ name, enabled, action, match, filter, types, domains, methods, redirect, mockType, mockBody, headers, created, updated }] (utils/request-rules.js)
//   (from schema 2, 6.56:)
//   backup/environments.json    Switch environment's sets: [{ name, bases: [{ label, url }] }] (utils/environments.js)
//   backup/watches.json         watched pages: [{ url, title, name, selector, label, condition, interval, notify, paused, text, history, values, … }] (utils/watch-store.js)
//   backup/download-rules.json  where downloads are saved: [{ enabled, when, value, folder, rename, conflict }] (utils/download-manager.js cleanRules)
//   backup/download-plan.json   planned and repeating downloads: [{ url, filename, referrer, turbo, idle, repeat, at, time, days }] (utils/download-schedule.js)
//   (from schema 3, 6.61:)
//   backup/auto-rules.json      automatic download rules: [{ name, enabled, host, path, collect, linkPattern, conditions, when, folder, privateWindows, perMinute, created }] (utils/auto-rules.js)
//   backup/download-settings.json  the media downloader's options: { folder, conflict, saveAs, … } (restored with the settings)
//   backup/responsive-devices.json the screen sizes Responsive views shows: [{ device, rotated, width?, height? }] (restored with the settings)
//
// Restoring, per kind:
//   - bookmarks: a bookmark already here is skipped (no duplicates): one of the same address (exactly: "#inbox" and
//     "#sent" are two pages) in the same folder, else one anywhere (moved since). Each one here stands for one of the
//     backup's, so a page kept in two folders comes back in both. The others are made in their folder: the existing
//     one of the same name in the same place, else made, and only when something goes in it. One Chrome refuses
//     is left out; managed bookmarks (an organization's) are never copied;
//   - archive: a page not bookmarked anywhere goes into the archive folder;
//   - notes on pages and on bookmarks: the backup's note goes on the page / bookmark, over the one there (the only
//     thing a restore replaces), with its time; a bookmark's note is put on the bookmark of that address in that
//     folder, or else on one of that address anywhere;
//   - stars, names given to tabs and snoozed tabs: added when the page has none yet; a snooze whose time has passed is left
//     out (it would open at once);
//   - workspaces: added when none here has the same name (their key kept when no workspace has it); one that has it gets
//     the backup's tabs it doesn't have;
//   - highlights: added to their page; one there already (the same id on the same page) takes the backup's colour and note;
//   - sticky notes: added to their page; one there already (the same id on the same page) takes the backup's text, colour and place;
//   - drawings: added to their page, above what it has; one there already (the same id on the same page) stays as it is;
//   - snippets: added unless one here has the same name and text;
//   - the Form filler's sets: added unless one here has the same name for the same site and pages (its digit kept when the site has no set with it);
//   - Site CSS & JS's rules: added at the end unless one here has the same name, place, CSS and JS; one with JS comes in turned
//     off (its script runs only once turned on here: `scriptsOff` counts them);
//   - elements kept hidden: added unless one here hides the same selector in the same place;
//   - Request rules: added at the end unless one here does the same in the same places; each comes in turned off, so no request
//     changes until it is turned on here (`turnedOff` counts those that were on);
//   - Switch environment's sets: added unless one here has the same addresses;
//   - watched pages: added unless one here watches the same part of the same page (each starts looking afresh);
//   - download rules: added at the end unless one here is the same;
//   - planned downloads: added unless one here is the same, each turned off (nothing downloads until it is turned on here);
//   - automatic download rules: added unless one here does the same on the same site, each turned off (nothing downloads by
//     itself until it is turned on here: `turnedOff` counts those that were on);
//   - settings, the downloader's options and Responsive views' sizes: only with `settings: true`, and only the valid ones.
// The caps on stars, notes, names and snoozed tabs never drop anything that is there: what doesn't fit is left out. An entry
// that isn't one (no address, a note that isn't text) is counted as left out.
import { mergeStars, mergeNotes, mergeTitles, mergeBookmarkNotes, mergeSnoozed, getStars, getNotes, getTitles, getBookmarkNotes, getSnoozed, getPreferences, updatePreferences, validPreferences } from './store.js';
import { getArchived, addArchived, ARCHIVE_FOLDER } from './archive.js';
export { zipFiles, unzipFiles } from './zip.js';
import { folderTypeOf, topFolder } from './browser.js';
import { getWorkspaces, mergeWorkspaces } from './workspaces.js';
import { getHighlights, mergeHighlights } from './highlights.js';
import { getSnippets, mergeSnippets } from './snippets.js';
import { getStickyNotes, mergeStickyNotes } from './sticky-notes.js';
import { getAllDrawings, mergeDrawings } from './drawings.js';
import { getFormSets, mergeFormSets } from './form-sets.js';
import { getSiteCode, mergeSiteCode } from './site-code.js';
import { getRequestRules, backupRequestRules, mergeRequestRules, updateRequestRules } from './request-rules.js';
import { updateSiteCode } from './site-code.js';
import { getHiddenElements, mergeHiddenElements, updateHiddenElements } from './hidden-elements.js';
import { updateSnippets } from './snippets.js';
import { updateFormSets } from './form-sets.js';
import { getEnvironments, saveEnvironments, cleanEnvironments, ENVIRONMENTS_MAX } from './environments.js';
import { getWatches, updateWatches, makeWatch, watchId } from './watch-store.js';
import { cleanRules, RULES_MAX } from './download-manager.js';
import { cleanPlan, PLAN_MAX } from './download-schedule.js';
import { cleanViews } from './responsive-devices.js';
import { cleanAutoRules, AUTO_RULE_LIMITS } from './auto-rules.js';
import { withLock } from './store.js';
import { KEY } from './constants.js';

export const BACKUP_DIRECTORY = 'backup';
export const BACKUP_SCHEMA = 3;
export const BACKUP_FILES = ['info', 'settings', 'notes', 'titles', 'bookmark-notes', 'stars', 'bookmarks', 'archive', 'snoozed', 'workspaces', 'highlights', 'sticky-notes', 'drawings', 'snippets', 'form-sets', 'site-code', 'hidden-elements', 'request-rules', 'environments', 'watches', 'download-rules', 'download-plan', 'auto-rules', 'download-settings', 'responsive-devices'];
/** The kinds a restore offers, in this order (each a file's name); those in REPLACEABLE can also replace what is here. */
export const RESTORE_KINDS = Object.freeze(['bookmarks', 'archive', 'notes', 'titles', 'bookmark-notes', 'stars', 'snoozed', 'workspaces', 'highlights', 'sticky-notes', 'drawings', 'snippets', 'form-sets', 'site-code', 'hidden-elements', 'request-rules', 'environments', 'watches', 'download-rules', 'download-plan', 'auto-rules']);
export const REPLACEABLE = Object.freeze(['notes', 'titles', 'bookmark-notes', 'stars', 'highlights', 'sticky-notes', 'drawings', 'snippets', 'form-sets', 'site-code', 'hidden-elements', 'request-rules', 'environments', 'watches', 'download-rules', 'download-plan', 'auto-rules']);
/** The downloader's options a backup can set (switcher.js readDownloadSettings keeps only its own anyway). */
const DOWNLOAD_SETTING_KEYS = ['folder', 'conflict', 'saveAs', 'connections', 'speedLimit', 'retries', 'showWhenDone', 'audio', 'pattern', 'sort', 'convert', 'tags', 'subtitles', 'zip'];
const MAX_FILE = 50 * 1024 * 1024; // a backup file bigger than this isn't one of ours
const MAX_DEPTH = 100; // folders in folders: deeper than this isn't a real bookmarks tree
const isUrlAllowed = (url) => typeof url === 'string' && url.length > 0 && url.length <= 8192 && /^[a-z][\w+.-]*:/i.test(url);
const text = (value, maxLength = 1000) => (typeof value === 'string' ? value.slice(0, maxLength) : '');
const canonical = (url) => { try { return new URL(url).href; } catch { return url; } }; // as Chrome keeps it ("https://x.com" is "https://x.com/")
const day = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const backupName = (date = new Date()) => `windowful-tabs-backup-${day(date)}`;
/** The downloader's options as a backup keeps them: the known ones only, each one small. */
function downloadSettingsOf(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of DOWNLOAD_SETTING_KEYS) {
    const value = raw[key];
    if (value === undefined || typeof value === 'function') continue;
    const json = JSON.stringify(value);
    if (json !== undefined && json.length <= 10_000) out[key] = value;
  }
  return out;
}

// ---------------------------------------------------------------- schema and preview
/** A backup's schema: info.json's, else 1 (made before 6.56, which wrote none). */
export function schemaOf(backup) {
  const schema = Number(backup && backup.info && backup.info.schema);
  return Number.isInteger(schema) && schema > 0 ? schema : 1;
}
/**
 * A backup (readBackup's output) as this version reads it: an older one's data brought up to BACKUP_SCHEMA. Schema 1 may
 * hold a workspace made before 6.25, with `pages` (its addresses) where there are now `tabs`; one before schema 3 (6.61) has
 * no automatic download rules, which needs nothing more. A newer one's is read as it is: what this version doesn't know is
 * left out.
 */
export function migrateBackup(backup) {
  const out = { ...(backup || {}) };
  if (schemaOf(backup) < 2 && Array.isArray(out.workspaces)) {
    out.workspaces = out.workspaces.map((workspace) => {
      if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace.tabs) || !Array.isArray(workspace.pages)) return workspace;
      const { pages, ...rest } = workspace;
      return { ...rest, tabs: pages.filter((url) => typeof url === 'string').map((url) => ({ url, title: '', pinned: false })) };
    });
  }
  out.info = { ...(out.info && typeof out.info === 'object' ? out.info : {}), schema: Math.max(schemaOf(backup), BACKUP_SCHEMA) };
  return out;
}
/**
 * What a backup holds, for the restore's preview: { counts: { kind: n } (RESTORE_KINDS: bookmarks, highlights, sticky notes
 * and drawings count their items, the others their entries), settings (it has some), made, version, schema, newer (made by
 * a version that knows more than this one) }.
 */
export function backupPreview(backup) {
  const data = backup || {};
  const list = (key) => (Array.isArray(data[key]) ? data[key] : []);
  const items = (key) => list(key).reduce((total, page) => total + (page && Array.isArray(page.items) ? page.items.length : 0), 0);
  const marks = (nodes, depth = 0) => (depth > MAX_DEPTH ? 0 : nodes.reduce((total, node) => total + (!node || typeof node !== 'object' ? 0 : node.url !== undefined ? 1 : marks(Array.isArray(node.children) ? node.children : [], depth + 1)), 0));
  const counts = {};
  for (const kind of RESTORE_KINDS) counts[kind] = kind === 'bookmarks' ? marks(list(kind)) : ['highlights', 'sticky-notes', 'drawings'].includes(kind) ? items(kind) : list(kind).length;
  const info = data.info && typeof data.info === 'object' ? data.info : {};
  const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
  return {
    counts, settings: isObject(data.settings) || isObject(data['download-settings']) || Array.isArray(data['responsive-devices']),
    made: typeof info.made === 'string' ? info.made : '', version: typeof info.version === 'string' ? info.version : '', schema: schemaOf(data), newer: schemaOf(data) > BACKUP_SCHEMA,
  };
}

// ---------------------------------------------------------------- replacing a kind
// What each kind that can be replaced is kept in (drawings: their index and every page's, picture's, thumbnail's and small picture's key).
const STORAGE_OF = {
  notes: [KEY.NOTES], titles: [KEY.TITLES], 'bookmark-notes': [KEY.BOOKMARK_NOTES], stars: [KEY.STARS], highlights: [KEY.HIGHLIGHTS], 'sticky-notes': [KEY.STICKY_NOTES],
  snippets: [KEY.SNIPPETS, KEY.SNIPPET_KEYS], 'form-sets': [KEY.FORM_SETS], 'site-code': [KEY.SITE_CODE], 'hidden-elements': [KEY.HIDDEN_ELEMENTS], 'request-rules': [KEY.REQUEST_RULES],
  environments: [KEY.ENVIRONMENTS], watches: [KEY.WATCHES], 'download-rules': [KEY.DOWNLOAD_RULES], 'download-plan': [KEY.DOWNLOAD_PLAN],
  'auto-rules': [KEY.AUTO_RULES, KEY.AUTO_RULES_SEEN],
};
async function keysOf(kind) {
  if (kind !== 'drawings') return STORAGE_OF[kind];
  const area = chrome.storage.local;
  const all = area.getKeys ? await area.getKeys() : Object.keys(await area.get(null));
  return [KEY.DRAWINGS, ...all.filter((key) => /^dw[itp]?:/.test(key))];
}
// Emptying a kind: through its own module where that keeps more than the list (the Form filler's options, request rules'
// pause) or where others wait their turn for it; else its keys go.
const CLEARS = {
  snippets: () => updateSnippets((data) => { data.list = []; }),
  'form-sets': () => updateFormSets((data) => { data.sets = []; }),
  'site-code': () => updateSiteCode((data) => { data.rules = []; }),
  'hidden-elements': () => updateHiddenElements((data) => { data.rules = []; }),
  'request-rules': () => updateRequestRules((data) => { data.rules = []; }),
  environments: () => saveEnvironments([]),
  watches: () => updateWatches(() => []),
  drawings: () => withLock('drawings', async () => chrome.storage.local.remove(await keysOf('drawings'))),
};
/** What `kinds` replace is kept first, then emptied; `undo()` puts back what was kept (a restore that failed half-way). */
async function replaceKinds(kinds) {
  const kept = [];
  const undo = async () => {
    for (const { kind, snapshot } of kept.reverse()) {
      await chrome.storage.local.remove(await keysOf(kind)).catch(() => {});
      await chrome.storage.local.set(snapshot).catch(() => {});
    }
  };
  try {
    for (const kind of kinds) {
      const snapshot = await chrome.storage.local.get(await keysOf(kind));
      kept.push({ kind, snapshot });
      await (CLEARS[kind] ? CLEARS[kind]() : chrome.storage.local.remove(STORAGE_OF[kind]));
    }
  } catch (error) {
    await undo();
    throw error;
  }
  return undo;
}

/**
 * The backup's JSON files by kind ({ notes: [...], ... }) from a Map(path -> text): the zip's, or a chosen folder's.
 * They are one folder's files: a folder holding several backups gives the newest one (by its info.json, else the
 * name that sorts last: windowful-tabs-backup-<date>), never a mix of them; a folder named "backup" before any other.
 */
export function readBackup(files) {
  const directories = new Map(); // folder ("" or "…/") -> { kind: data }
  for (const [path, body] of files) {
    const match = /^(.*\/)?([\w-]+)\.json$/.exec(path.replace(/\\/g, '/'));
    if (!match || !BACKUP_FILES.includes(match[2]) || body.length > MAX_FILE) continue;
    let data;
    try { data = JSON.parse(body); } catch { continue; } // a broken file is left out
    const directory = match[1] || '';
    if (!directories.has(directory)) directories.set(directory, {});
    directories.get(directory)[match[2]] = data;
  }
  const made = (folder) => { const timestamp = Date.parse(folder.info && folder.info.made); return Number.isFinite(timestamp) ? timestamp : 0; };
  const named = (directory) => /(?:^|\/)backup\/$/.test(directory);
  const found = [...directories].filter(([, folder]) => Object.keys(folder).some((key) => key !== 'info'))
    .sort(([firstDirectory, x], [secondDirectory, y]) => named(firstDirectory) - named(secondDirectory) || made(x) - made(y) || (firstDirectory < secondDirectory ? -1 : firstDirectory > secondDirectory ? 1 : 0));
  if (!found.length) throw new Error('no backup files');
  return found[found.length - 1][1];
}

// ---------------------------------------------------------------- export
/** Everything Windowful tabs keeps, as the backup's files ([{ name, data }], their paths in the zip). */
export async function makeBackup({ version = '' } = {}) {
  const [preferences, notes, bookmarkNotes, stars, snoozed, archived, tree, workspaces, titles, highlights, stickyNotes, drawings, snippets, formSets, siteCode, hiddenElements, requestRules, environments, watches, extra] = await Promise.all([
    getPreferences(), getNotes(), getBookmarkNotes(), getStars(), getSnoozed(), chrome.bookmarks ? getArchived().catch(() => []) : [],
    chrome.bookmarks ? chrome.bookmarks.getTree().catch(() => []) : [], getWorkspaces().catch(() => ({ list: [] })), getTitles(), getHighlights(), getStickyNotes().catch(() => ({})), getAllDrawings().catch(() => []), getSnippets().catch(() => ({ list: [] })), getFormSets().catch(() => ({ sets: [] })), getSiteCode().catch(() => ({ rules: [] })), getHiddenElements().catch(() => ({ rules: [] })), getRequestRules().catch(() => ({ rules: [] })),
    getEnvironments().catch(() => []), getWatches().catch(() => []),
    chrome.storage.local.get([KEY.DOWNLOAD_RULES, KEY.DOWNLOAD_PLAN, KEY.AUTO_RULES, KEY.DOWNLOAD_SETTINGS, KEY.RESPONSIVE_DEVICES]).catch(() => ({})),
  ]);
  const { iconTips, ...settings } = preferences; // (a counter, not a setting)
  // bookmarks as a tree of titles (ids are this computer's own); the notes on them by their address and folders
  const marks = [], bookmarkNoteList = [];
  const walk = (node, path) => {
    if (node.url) {
      const note = bookmarkNotes[node.id];
      if (note && note.n) bookmarkNoteList.push({ url: node.url, title: node.title || '', path, note: note.n, t: note.t });
      return { title: node.title || '', url: node.url };
    }
    return { title: node.title || '', ...(node.folderType ? { type: node.folderType } : {}), children: (node.children || []).map((child) => walk(child, [...path, node.title || ''])) };
  };
  for (const top of (tree[0] && tree[0].children) || []) marks.push({ ...walk(top, []), type: folderTypeOf(top) || undefined });
  const data = {
    settings,
    notes: Object.values(notes).map((x) => ({ url: x.u, note: x.n, t: x.t })),
    titles: Object.values(titles).map((x) => ({ url: x.u, title: x.n, t: x.t })),
    'bookmark-notes': bookmarkNoteList,
    stars: Object.values(stars).map((x) => ({ url: x.u, title: x.ti, t: x.t })),
    bookmarks: marks,
    archive: archived.map((x) => ({ url: x.url, title: x.title, t: x.t })),
    snoozed: snoozed.map((x) => ({ url: x.url, title: x.title, at: x.at, pinned: x.pinned, group: x.group })),
    workspaces: workspaces.list.map(({ name, color, key, icon, tabs, sites, groups, pinned }) => ({ name, color, key, icon, tabs: tabs.map(({ url, title, pinned: tabPinned }) => ({ url, title, pinned: tabPinned })), sites, groups, pinned })), // (ids are this computer's own)
    highlights: Object.values(highlights).map(({ url, title, items }) => ({ url, title, items })),
    'sticky-notes': Object.values(stickyNotes).map(({ url, title, items }) => ({ url, title, items })),
    drawings,
    snippets: snippets.list.map(({ name, abbreviation, body, folder, uses, used }) => ({ name, abbreviation, body, folder, uses, used })),
    'form-sets': formSets.sets.map(({ id, ...set }) => set), // (ids are this computer's own)
    'site-code': siteCode.rules.map(({ id, ...rule }) => rule),
    'hidden-elements': hiddenElements.rules.map(({ id, ...rule }) => rule),
    'request-rules': backupRequestRules(requestRules),
    environments: environments.map(({ name, bases }) => ({ name, bases: bases.map(({ label, url }) => ({ label, url })) })), // (ids are this computer's own)
    watches: watches.map(({ id, next, status, error, failures, unseen, ...watch }) => watch),
    'download-rules': cleanRules(extra[KEY.DOWNLOAD_RULES]).map(({ id, ...rule }) => rule),
    'download-plan': cleanPlan(extra[KEY.DOWNLOAD_PLAN]).map(({ url, filename, referrer, turbo, idle, enabled, repeat, at, time, days }) => ({ url, filename, referrer, turbo, idle, enabled, repeat, at, time, days })),
    'auto-rules': cleanAutoRules(extra[KEY.AUTO_RULES]).map(({ id, paused, ...rule }) => rule), // (ids are this computer's own)
    'download-settings': downloadSettingsOf(extra[KEY.DOWNLOAD_SETTINGS]),
    'responsive-devices': cleanViews(extra[KEY.RESPONSIVE_DEVICES]),
  };
  const info = { app: 'Windowful tabs', version, made: new Date().toISOString(), schema: BACKUP_SCHEMA, files: Object.keys(data).map((key) => key + '.json') };
  const files = [{ name: `${BACKUP_DIRECTORY}/info.json`, data: JSON.stringify(info, null, 2) }];
  for (const [key, value] of Object.entries(data)) files.push({ name: `${BACKUP_DIRECTORY}/${key}.json`, data: JSON.stringify(value, null, 2) });
  const counts = { notes: data.notes.length, titles: data.titles.length, bookmarkNotes: bookmarkNoteList.length, stars: data.stars.length, archive: data.archive.length, snoozed: data.snoozed.length, workspaces: data.workspaces.length, highlights: data.highlights.reduce((total, page) => total + page.items.length, 0), stickyNotes: data['sticky-notes'].reduce((total, page) => total + page.items.length, 0), drawings: drawings.reduce((total, page) => total + page.items.length, 0), snippets: data.snippets.length, formSets: data['form-sets'].length, siteCode: data['site-code'].length, hiddenElements: data['hidden-elements'].length, requestRules: data['request-rules'].length, environments: data.environments.length, watches: data.watches.length, downloadRules: data['download-rules'].length, downloadPlan: data['download-plan'].length, autoRules: data['auto-rules'].length, bookmarks: 0 };
  const count = (node) => { for (const child of node.children || []) { if (child.url) counts.bookmarks++; else count(child); } };
  marks.forEach(count);
  return { files, counts };
}

// ---------------------------------------------------------------- restore
const empty = () => ({ added: 0, updated: 0, skipped: 0 });
/**
 * Add a backup's data to what is here (readBackup's output). Resolves to what happened, per kind:
 * { bookmarks, folders, archive, notes, titles, bmNotes, stars, snoozed: { added, updated, skipped }, settings: boolean }.
 */
// One restore at a time, in every Windowful tabs page: two at once would each find the other's bookmarks missing and make
// them too (a second Backup & Restore dialog, or another window's, waits for the first). Its own queue where there
// are no Web Locks: store.js's single queue would have it wait for the merges it starts itself.
let restoring = Promise.resolve();
export function restoreBackup(backup, options = {}) {
  if (globalThis.navigator && navigator.locks) return navigator.locks.request('tabazing:restore', () => restore(backup, options));
  const run = restoring.then(() => restore(backup, options));
  restoring = run.catch(() => {});
  return run;
}
// The restore itself: the backup brought up to this version's schema, the kinds left out taken away, those replaced emptied
// (and put back as they were if anything after fails), then everything merged.
async function restore(raw, { settings = false, now = Date.now(), kinds = {} } = {}) {
  const backup = migrateBackup(raw);
  const modeOf = (kind) => (kinds[kind] === 'skip' ? 'skip' : kinds[kind] === 'replace' && REPLACEABLE.includes(kind) ? 'replace' : 'merge');
  const data = Object.fromEntries(Object.entries(backup).filter(([key]) => !RESTORE_KINDS.includes(key) || modeOf(key) !== 'skip'));
  const replaced = REPLACEABLE.filter((kind) => modeOf(kind) === 'replace' && Array.isArray(backup[kind])); // (one the backup hasn't: nothing to replace it with)
  const undo = await replaceKinds(replaced);
  try {
    return { ...(await mergeBackup(data, { settings, now })), replaced };
  } catch (error) {
    await undo();
    throw error;
  }
}
async function mergeBackup(backup, { settings, now }) {
  const report = { bookmarks: empty(), folders: empty(), archive: empty(), notes: empty(), titles: empty(), bookmarkNotes: empty(), stars: empty(), snoozed: empty(), workspaces: empty(), highlights: empty(), stickyNotes: empty(), drawings: empty(), snippets: empty(), formSets: empty(), siteCode: { ...empty(), scriptsOff: 0 }, hiddenElements: empty(), requestRules: { ...empty(), turnedOff: 0 }, environments: empty(), watches: empty(), downloadRules: empty(), downloadPlan: { ...empty(), turnedOff: 0 }, autoRules: { ...empty(), turnedOff: 0 }, settings: false };
  const list = (key) => (Array.isArray(backup[key]) ? backup[key] : []);
  // ---- bookmarks and folders
  // Every bookmark here and each one made, by its address as Chrome keeps it (so "#inbox" and "#sent" are two):
  // { id, top, rel (the folder names under its top folder), used (it stands for one of the backup's) }.
  const marks = new Map();
  const keep = (id, url, top, folderPath) => { const canonicalUrl = canonical(url), mark = { id, top, relativePath: folderPath.join('\u0000'), used: false }; if (!marks.has(canonicalUrl)) marks.set(canonicalUrl, []); marks.get(canonicalUrl).push(mark); return mark; };
  const marksOf = (url) => marks.get(canonical(url)) || [];
  let tops = [];
  if (chrome.bookmarks) {
    const tree = await chrome.bookmarks.getTree();
    tops = (tree[0] && tree[0].children) || [];
    const walk = (node, top, folderPath) => { for (const child of node.children || []) { if (child.url) keep(child.id, child.url, top, folderPath); else walk(child, top, [...folderPath, child.title || '']); } };
    for (const top of tops) walk(top, top.id, []);
    // The browser's own folders (the bookmarks bar, Other bookmarks, Mobile; Firefox's Bookmarks Menu): by their kind,
    // else their name, else Other (a backup from Firefox restored in Chrome: its menu's bookmarks go into Other bookmarks).
    // Managed bookmarks (set by an organization) are Chrome's to keep: never copied.
    const other = topFolder(tops, 'other') || tops[1] || tops[0];
    const topFor = (item) => (item.type && topFolder(tops, item.type))
      || tops.find((folder) => folder.title === item.title) || other;
    // The backup's bookmarks and folders in order, each with its place: { url, title, top, rel } or { folder, top, rel, empty }.
    const plan = [];
    const countMarks = (items) => (Array.isArray(items) ? items : []).reduce((total, it) => total + (!it || typeof it !== 'object' ? 0 : it.url !== undefined ? 1 : countMarks(it.children)), 0);
    const collect = (items, top, folderPath) => {
      for (const it of Array.isArray(items) ? items : []) {
        if (!it || typeof it !== 'object') continue;
        if (it.url !== undefined) {
          if (isUrlAllowed(it.url)) plan.push({ url: it.url, title: text(it.title, 2000), top, relativePath: folderPath });
          else report.bookmarks.skipped++;
        } else if (Array.isArray(it.children)) {
          if (folderPath.length >= MAX_DEPTH) { report.bookmarks.skipped += countMarks(it.children); continue; } // (deeper than any real tree)
          const path = [...folderPath, text(it.title, 2000)];
          plan.push({ folder: true, top, relativePath: path, empty: !it.children.length });
          collect(it.children, top, path);
        }
      }
    };
    for (const topEntry of list('bookmarks')) {
      if (!topEntry || !Array.isArray(topEntry.children)) continue;
      if (topEntry.type === 'managed' || !topFor(topEntry)) { report.bookmarks.skipped += countMarks(topEntry.children); continue; }
      collect(topEntry.children, topFor(topEntry).id, []);
    }
    // Which are here already: first one of that address in that same folder, then one anywhere (moved since). Each
    // bookmark here stands for one of the backup's: a page kept in two folders comes back in both.
    const marked = plan.filter((x) => !x.folder);
    for (const x of marked) { const match = marksOf(x.url).find((candidate) => !candidate.used && candidate.top === x.top && candidate.relativePath === x.relativePath.join('\u0000')); if (match) { match.used = true; x.at = match; } }
    for (const x of marked) if (!x.at) { const match = marksOf(x.url).find((candidate) => !candidate.used); if (match) { match.used = true; x.at = match; } }
    // The rest is made, in order. A folder is the one there of that name in that place, else made, and only when
    // something goes in it (or it is empty in the backup too): a folder moved since doesn't come back empty.
    const folderIds = new Map(); // top + names -> id
    const folderFor = async (top, folderPath) => {
      let id = top, key = top;
      for (const name of folderPath) {
        key += '\u0000' + name;
        let next = folderIds.get(key);
        if (!next) {
          const there = (await chrome.bookmarks.getChildren(id).catch(() => [])).find((child) => !child.url && child.title === name);
          if (there) next = there.id;
          else {
            try { next = (await chrome.bookmarks.create({ parentId: id, title: name })).id; } catch { return null; }
            report.folders.added++;
          }
          folderIds.set(key, next);
        }
        id = next;
      }
      return id;
    };
    for (const x of plan) {
      if (x.folder) { if (x.empty) await folderFor(x.top, x.relativePath); continue; }
      if (x.at) { report.bookmarks.skipped++; continue; } // bookmarked already: no duplicate
      const parentId = await folderFor(x.top, x.relativePath);
      let made = null;
      if (parentId) try { made = await chrome.bookmarks.create({ parentId, title: x.title, url: x.url }); } catch { /* one Chrome refuses: left out */ }
      if (!made) { report.bookmarks.skipped++; continue; }
      x.at = keep(made.id, made.url || x.url, x.top, x.relativePath);
      x.at.used = true;
      report.bookmarks.added++;
    }
    report.folders.skipped = Math.max(0, plan.filter((x) => x.folder).length - report.folders.added);
    // ---- the archive (pages not bookmarked anywhere yet)
    const fresh = [];
    for (const page of list('archive')) {
      if (!page || !isUrlAllowed(page.url) || marksOf(page.url).length || fresh.some((entry) => canonical(entry.url) === canonical(page.url))) { report.archive.skipped++; continue; }
      fresh.push({ url: page.url, title: text(page.title, 2000) });
    }
    if (fresh.length) {
      const made = await addArchived(fresh);
      for (const created of made) keep(created.id, created.url, null, []);
      report.archive.added += made.length;
      report.archive.skipped += fresh.length - made.length;
    }
    // ---- notes on bookmarks: on the bookmark of that address in that folder, else one of that address anywhere;
    // never two of the backup's notes on one bookmark
    const changes = {};
    for (const x of list('bookmark-notes')) {
      if (!x || !isUrlAllowed(x.url) || typeof x.note !== 'string' || !x.note.trim()) { report.bookmarkNotes.skipped++; continue; }
      const path = Array.isArray(x.path) ? x.path.map(String) : null;
      const top = path && (tops.find((folder) => folder.title === path[0]) || {}).id;
      const relativePath = path && path.slice(1).join('\u0000');
      const free = marksOf(x.url).filter((mark) => !changes[mark.id]);
      const target = free.find((mark) => path && mark.relativePath === relativePath && mark.top === top) || free.find((mark) => path && mark.relativePath === relativePath) || free[0];
      if (!target) { report.bookmarkNotes.skipped++; continue; }
      changes[target.id] = { n: text(x.note), u: x.url, t: x.t };
    }
    const result = await mergeBookmarkNotes(changes);
    report.bookmarkNotes.added += result.added; report.bookmarkNotes.updated += result.updated; report.bookmarkNotes.skipped += result.skipped;
  } else {
    report.bookmarks.skipped += list('bookmarks').reduce((total, topEntry) => total + (topEntry && Array.isArray(topEntry.children) ? topEntry.children.length : 0), 0);
  }
  // ---- notes on pages, names given to tabs, stars, snoozed tabs (an entry that isn't one counts as left out)
  const merge = async (kind, items, ok, mergeItems) => {
    const good = items.filter(ok);
    Object.assign(report[kind], await mergeItems(good));
    report[kind].skipped += items.length - good.length;
  };
  const when = (time) => (Number.isFinite(time) && time > 0 && time <= now ? time : now);
  await merge('notes', list('notes'), (x) => x && isUrlAllowed(x.url) && typeof x.note === 'string',
    (good) => mergeNotes(good.map((x) => ({ url: x.url, note: x.note, t: when(x.t) }))));
  await merge('titles', list('titles'), (x) => x && isUrlAllowed(x.url) && typeof x.title === 'string' && !!x.title.trim(),
    (good) => mergeTitles(good.map((x) => ({ url: x.url, title: text(x.title, 1000), t: when(x.t) }))));
  await merge('stars', list('stars'), (x) => x && isUrlAllowed(x.url),
    (good) => mergeStars(good.map((x) => ({ url: x.url, title: text(x.title, 300), t: when(x.t) }))));
  await merge('snoozed', list('snoozed'), (x) => x && isUrlAllowed(x.url) && Number.isFinite(x.at) && x.at > now, // (one whose time has passed: left out)
    (good) => mergeSnoozed(good.map((x, i) => ({ id: `r${now.toString(36)}-${i}`, url: x.url, title: text(x.title, 300), at: x.at, windowId: null, pinned: x.pinned === true, t: now, group: x.group || null }))));
  // ---- workspaces: those whose name isn't here yet, and the tabs one of the same name doesn't have
  Object.assign(report.workspaces, await mergeWorkspaces(list('workspaces')));
  // ---- highlights on pages: added to their page (an entry that isn't one counts as left out)
  Object.assign(report.highlights, await mergeHighlights(list('highlights')));
  // ---- sticky notes on pages: the same
  Object.assign(report.stickyNotes, await mergeStickyNotes(list('sticky-notes')));
  // ---- drawings on pages: added to their page, with their images
  Object.assign(report.drawings, await mergeDrawings(list('drawings')));

  // ---- snippets: those whose name and text aren't here yet
  Object.assign(report.snippets, await mergeSnippets(list('snippets'), now));
  // ---- the Form filler's sets: those not here yet (by site, pages and name)
  Object.assign(report.formSets, await mergeFormSets(list('form-sets'), now));
  // ---- Site CSS & JS's rules: those not here yet, their scripts off (utils/site-code-scripts.js puts them in pages: the background hears the change)
  Object.assign(report.siteCode, await mergeSiteCode(list('site-code'), now));
  // ---- elements kept hidden: those not here yet (the background puts them in pages: it hears the change)
  Object.assign(report.hiddenElements, await mergeHiddenElements(list('hidden-elements'), now));
  // ---- Request rules: those not here yet, turned off (the background registers them once one is turned on)
  Object.assign(report.requestRules, await mergeRequestRules(list('request-rules'), now));
  // ---- Switch environment's sets, watched pages, download rules and planned downloads: those not here yet
  Object.assign(report.environments, await mergeEnvironments(list('environments')));
  Object.assign(report.watches, await mergeWatches(list('watches'), now));
  Object.assign(report.downloadRules, await mergeDownloadRules(list('download-rules')));
  Object.assign(report.downloadPlan, await mergeDownloadPlan(list('download-plan'), now));
  // ---- automatic download rules: those not here yet, turned off (the background registers them once one is turned on)
  Object.assign(report.autoRules, await mergeAutoRules(list('auto-rules'), now));
  // ---- settings, only when asked: the ones the backup has a valid value for (another is left as it is); the downloader's
  // options and Responsive views' sizes with them
  if (settings && backup.settings && typeof backup.settings === 'object' && !Array.isArray(backup.settings)) {
    const patch = validPreferences(backup.settings);
    delete patch.iconTips;
    await updatePreferences(patch);
    report.settings = true;
  }
  if (settings) {
    const extra = {};
    const options = downloadSettingsOf(backup['download-settings']);
    if (Object.keys(options).length) extra[KEY.DOWNLOAD_SETTINGS] = { ...downloadSettingsOf((await chrome.storage.local.get(KEY.DOWNLOAD_SETTINGS))[KEY.DOWNLOAD_SETTINGS]), ...options };
    if (Array.isArray(backup['responsive-devices']) && backup['responsive-devices'].length) extra[KEY.RESPONSIVE_DEVICES] = cleanViews(backup['responsive-devices']);
    if (Object.keys(extra).length) { await chrome.storage.local.set(extra); report.settings = true; }
  }
  return report;
}

// ---------------------------------------------------------------- merging the kinds added in schema 2
async function mergeEnvironments(items) {
  const report = empty();
  const here = await getEnvironments();
  const sameAs = (set) => set.bases.map((base) => base.url).sort().join('\n');
  const seen = new Set(here.map(sameAs));
  const added = [];
  for (const item of items) {
    const [set] = cleanEnvironments([item && typeof item === 'object' ? { name: item.name, bases: (Array.isArray(item.bases) ? item.bases : []).map((base) => ({ label: base && base.label, url: base && base.url })) } : null]);
    if (!set || seen.has(sameAs(set)) || here.length + added.length >= ENVIRONMENTS_MAX) { report.skipped++; continue; }
    seen.add(sameAs(set));
    added.push(set);
  }
  if (added.length) await saveEnvironments([...here, ...added]);
  report.added = added.length;
  return report;
}
async function mergeWatches(items, now) {
  const report = empty();
  const sameAs = (watch) => `${canonical(watch.url)}\n${watch.selector || ''}`;
  await updateWatches((list) => {
    const seen = new Set(list.map(sameAs)), added = [];
    for (const item of items) {
      if (!item || typeof item !== 'object' || typeof item.url !== 'string' || !/^(https?|file):/i.test(item.url) || seen.has(sameAs(item))) { report.skipped++; continue; }
      const watch = makeWatch({ ...item, id: watchId() }, now);
      watch.paused = item.paused === true;
      if (typeof item.text === 'string') watch.text = item.text;
      if (Number.isFinite(item.checked)) watch.checked = item.checked;
      if (Number.isFinite(item.number)) watch.number = item.number;
      if (Array.isArray(item.history)) watch.history = item.history.slice(0, 50);
      if (Array.isArray(item.values)) watch.values = item.values.filter((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite)).slice(-500);
      if (Number.isFinite(item.created)) watch.created = item.created;
      seen.add(sameAs(watch));
      added.push(watch);
    }
    report.added = added.length;
    return added.length ? [...list, ...added] : list;
  });
  return report;
}
async function mergeDownloadRules(items) {
  const report = empty();
  const here = cleanRules((await chrome.storage.local.get(KEY.DOWNLOAD_RULES))[KEY.DOWNLOAD_RULES]);
  const sameAs = ({ when, value, folder, rename, conflict }) => JSON.stringify([when, value, folder, rename, conflict]);
  const seen = new Set(here.map(sameAs)), added = [];
  const stamp = Date.now().toString(36);
  for (const item of items) {
    const [rule] = item && typeof item === 'object' ? cleanRules([{ ...item, id: `rule-r${stamp}-${added.length}` }]) : [];
    if (!rule || seen.has(sameAs(rule)) || here.length + added.length >= RULES_MAX) { report.skipped++; continue; }
    seen.add(sameAs(rule));
    added.push(rule);
  }
  if (added.length) await chrome.storage.local.set({ [KEY.DOWNLOAD_RULES]: { rules: [...here, ...added] } });
  report.added = added.length;
  return report;
}
async function mergeDownloadPlan(items, now) {
  const report = { ...empty(), turnedOff: 0 };
  const here = cleanPlan((await chrome.storage.local.get(KEY.DOWNLOAD_PLAN))[KEY.DOWNLOAD_PLAN]);
  const sameAs = ({ url, filename, repeat, at, time, days }) => JSON.stringify([url, filename, repeat, at, time, days]);
  const seen = new Set(here.map(sameAs)), added = [];
  for (const item of items) {
    const [entry] = item && typeof item === 'object' ? cleanPlan([{ ...item, id: `plan-r${now.toString(36)}-${added.length}`, enabled: false, queued: false, nextRun: 0, created: now, runs: 0, lastRun: 0, lastError: '' }]) : [];
    if (!entry || seen.has(sameAs(entry)) || here.length + added.length >= PLAN_MAX) { report.skipped++; continue; }
    if (item.enabled !== false) report.turnedOff++;
    seen.add(sameAs(entry));
    added.push(entry);
  }
  if (added.length) await chrome.storage.local.set({ [KEY.DOWNLOAD_PLAN]: { entries: [...here, ...added] } });
  report.added = added.length;
  return report;
}

// ---------------------------------------------------------------- merging the kinds added in schema 3
async function mergeAutoRules(items, now) {
  const report = { ...empty(), turnedOff: 0 };
  const here = cleanAutoRules((await chrome.storage.local.get(KEY.AUTO_RULES))[KEY.AUTO_RULES], now);
  const sameAs = ({ host, path, collect, linkPattern, conditions, when }) => JSON.stringify([host, path, [...collect].sort(), linkPattern, conditions, when]);
  const seen = new Set(here.map(sameAs)), added = [];
  for (const item of items) {
    const [rule] = item && typeof item === 'object' ? cleanAutoRules([{ ...item, id: `auto-r${now.toString(36)}-${added.length}`, enabled: false, paused: false }], now) : [];
    if (!rule || seen.has(sameAs(rule)) || here.length + added.length >= AUTO_RULE_LIMITS.RULES) { report.skipped++; continue; }
    if (item.enabled !== false) report.turnedOff++;
    seen.add(sameAs(rule));
    added.push(rule);
  }
  if (added.length) await chrome.storage.local.set({ [KEY.AUTO_RULES]: [...here, ...added] });
  report.added = added.length;
  return report;
}
export { ARCHIVE_FOLDER };
