// The browser's own right-click menus (chrome.contextMenus, which Firefox also calls `menus`): what they hold, and keeping
// them as things are. On a page (and in its frames): add it to a workspace (a checkmark by each one it is in) or to a new
// one, switch workspaces, star it, snooze it, archive it, watch it (or a part of it) for changes, copy its title and link as Markdown, show its site's tabs, inspect its
// network, its media
// (the downloader's list, or its best video, its sound, its pictures at once), its page tools. On a video: picture in picture (Chrome). On a video
// or a sound: download it. On a picture: the QR code in it. On a link: preview it, the media at it; a QR code of it; add it to a workspace, or open it in one.
// On a selected text: highlight it (with a note), a QR code of it, or save it as a snippet; in a field: insert a snippet; on a page, its highlights in a panel beside it. On the toolbar button: the workspaces, saving the window
// as a workspace, closing duplicate tabs, the media downloader, Time on sites, the watched pages, the network inspector, the snippets (and starting or ending a focus
// session), Settings, What's new (the last ones under "More" past the browser's limit). In Firefox, on a tab of its tab strip
// too: the page's items, for that tab.
// Only the background uses this. It shows no text of its own (background.js passes the titles in: only it can translate),
// and what a click does is background.js's (menuClicked).
import { KEY } from './constants.js';
import { memberOf, memberById } from './workspaces.js';
import { snoozeTimes } from './snooze.js';

/** The pages the page's items show on, and the links the link's items do: web pages and files. */
export const MENU_PAGES = Object.freeze(['http://*/*', 'https://*/*', 'file:///*']);
/** The snooze items, by the end of their ids (menuSnoozeAt). */
export const MENU_SNOOZES = Object.freeze(['hour', 'evening', 'tomorrow', 'tomorrow-evening', 'week']);
/** The page's media items that download at once, by the end of their ids: its best video, its sound, all its pictures. */
export const MENU_MEDIA = Object.freeze(['video', 'audio', 'image']);
/**
 * The page tools' items, by the end of their ids: as the switcher's Page tools (QR code, Scan QR codes, Pick a colour, Inspect,
 * Measure, Screenshot, Hide elements, Edit page text, Page outline, Sticky note, Hide or show sticky notes, Draw), then, after a
 * line, the ones for making pages (Responsive
 * views, Live reload, Switch environment, Layout debugger, Site data, Page errors, Broken links: from MENU_DEVELOPER_TOOLS on).
 */
export const MENU_PAGE_TOOLS = Object.freeze(['qr', 'scan', 'color', 'inspect', 'measure', 'screenshot', 'hide', 'edit', 'outline', 'sticky-notes', 'sticky-notes-hide', 'draw', 'responsive', 'live-reload', 'environments', 'layout', 'site-data', 'page-errors', 'broken-links', 'url-parameters', 'accessibility', 'form-filler', 'site-code', 'request-rules']);
const MENU_DEVELOPER_TOOLS = 'responsive';

// A menu takes "&" as "the next letter is the key for this item" (Firefox, and Chrome on Windows and Linux): "&&" shows "&".
const plain = (title) => String(title).replace(/&/g, '&&');
const nameOf = (workspace) => plain((workspace.icon ? workspace.icon + ' ' : '') + workspace.name);

/**
 * Every item, in order (each parent before its items), as chrome.contextMenus.create takes them, without what changes as you
 * go (menuStates). `workspaces`: { list } (utils/workspaces.js); `texts`: the titles (background.js: menuTexts); `tabStrip`:
 * the browser has a menu on the tabs of its tab strip (Firefox), where the page's items show too, for that tab (but
 * copying, which only the page itself can do); `pages`: false leaves out the items of pages, links and tabs (Settings ->
 * Behaviour: browserMenus), and keeps the toolbar button's; `pictureInPicture`: a video's "Picture in picture" (Chrome); `snippets`: the snippets a field's menu lists ([{ id, name, abbreviation }]).
 */
export function menuItems({ list }, texts, { tabStrip = false, pages = true, pictureInPicture = false, snippets = [] } = {}) {
  const page = { contexts: ['page', 'frame', ...(tabStrip ? ['tab'] : [])], documentUrlPatterns: MENU_PAGES };
  const inPage = { contexts: ['page', 'frame'], documentUrlPatterns: MENU_PAGES };
  const link = { contexts: ['link'], documentUrlPatterns: MENU_PAGES, targetUrlPatterns: MENU_PAGES };
  const button = { contexts: ['action'] };
  const items = [];
  const add = (id, title, where, more = {}) => items.push({ id, ...(title === null ? {} : { title: plain(title) }), ...where, ...more });
  const separator = (id, where, more = {}) => add(id, null, where, { type: 'separator', ...more });
  const each = (prefix, parentId, where, type = 'normal') => { for (const workspace of list) items.push({ id: prefix + ':' + workspace.id, title: nameOf(workspace), parentId, type, ...where }); };
  if (pages) {
    // On a page: its workspaces (only "New workspace with this page" while there is none)...
    add('add', texts.add, page);
    each('add', 'add', page, 'checkbox');
    if (list.length) separator('add-separator', page, { parentId: 'add' });
    add('add-new', texts.addNew, page, { parentId: 'add' });
    if (list.length) {
      add('switch', texts.switchTo, page);
      add('switch:all', texts.allTabs, page, { parentId: 'switch', type: 'radio' });
      each('switch', 'switch', page, 'radio');
    }
    // ...what is done to it...
    separator('page-separator', page);
    add('star', texts.star, page, { type: 'checkbox' });
    add('snooze', texts.snooze, page);
    for (const when of MENU_SNOOZES) add('snooze:' + when, texts.snoozes[when], page, { parentId: 'snooze' });
    add('archive', texts.archive, page);
    add('watch-page', texts.watchPage, page);
    add('watch-part', texts.watchPart, inPage);
    // ...and what it is.
    separator('copy-separator', page);
    add('copy', texts.copy, inPage);
    add('site', texts.site, page);
    add('network', texts.network, page);
    // Its media (the downloader): the list, or its best video, its sound, its pictures at once; on a video or a sound, that one.
    separator('media-separator', inPage);
    add('media', texts.media, inPage);
    add('media:show', texts.mediaItems.show, inPage, { parentId: 'media' });
    separator('media:separator', inPage, { parentId: 'media' });
    for (const kind of MENU_MEDIA) add('media:' + kind, texts.mediaItems[kind], inPage, { parentId: 'media' });
    // On a video: picture in picture (where the browser lets an extension open it: not Firefox, which has its own), then download it.
    if (pictureInPicture) add('picture-in-picture', texts.pictureInPicture, { contexts: ['video'], documentUrlPatterns: MENU_PAGES });
    add('media-video', texts.mediaVideo, { contexts: ['video'], documentUrlPatterns: MENU_PAGES });
    add('media-audio', texts.mediaAudio, { contexts: ['audio'], documentUrlPatterns: MENU_PAGES });
    // On a link: its preview (http and https links only: link-preview.js), the media at it (a video's page, a playlist, a
    // file), in the downloader.
    add('link-preview', texts.preview, { ...link, targetUrlPatterns: ['http://*/*', 'https://*/*'] });
    add('link-media', texts.linkMedia, link);
    // Its page tools (a QR code of it, the codes on it, a colour, its fonts and styles, measuring); on a picture, the photo
    // editor and the QR code in it; on a link or a selected text, a QR code of it.
    separator('page-tools-separator', inPage);
    add('page-tools', texts.pageTools, inPage);
    for (const tool of MENU_PAGE_TOOLS) {
      if (tool === MENU_DEVELOPER_TOOLS) separator('page-tools:separator', inPage, { parentId: 'page-tools' });
      add('page-tools:' + tool, texts.pageToolItems[tool], inPage, { parentId: 'page-tools' });
    }
    add('edit-image', texts.editImage, { contexts: ['image'], documentUrlPatterns: MENU_PAGES });
    add('qr-image', texts.qrImage, { contexts: ['image'], documentUrlPatterns: MENU_PAGES });
    add('qr-link', texts.qrLink, link);
    add('qr-text', texts.qrText, { contexts: ['selection'], documentUrlPatterns: MENU_PAGES });
    // On a link (while there is a workspace).
    if (list.length) {
      add('link-add', texts.addLink, link);
      each('link-add', 'link-add', link);
      add('link-open', texts.openLink, link);
      each('link-open', 'link-open', link);
    }
    // On text selected in a page: highlight it (with a note); on a page: the list of its highlights and its note beside it.
    const selection = { contexts: ['selection'], documentUrlPatterns: MENU_PAGES };
    add('highlight', texts.highlight, selection);
    add('highlight-note', texts.highlightNote, selection);
    separator('highlights-separator', inPage);
    add('highlights-panel', texts.highlightsPanel, inPage);
    // In a field: the snippets most used (while there is one), and the picker of them all; on a selection: save it as one.
    if (snippets.length) {
      const field = { contexts: ['editable'], documentUrlPatterns: MENU_PAGES };
      add('snippet', texts.insertSnippet, field);
      for (const snippet of snippets) add('snippet:' + snippet.id, snippet.name + (snippet.abbreviation ? '   ' + snippet.abbreviation : ''), field, { parentId: 'snippet' });
      separator('snippet-separator', field, { parentId: 'snippet' });
      add('snippet:more', texts.moreSnippets, field, { parentId: 'snippet' });
    }
    add('snippet-save', texts.saveSnippet, { contexts: ['selection'], documentUrlPatterns: MENU_PAGES });
  }
  // On the toolbar button (at most ACTION_MENU_TOP_LEVEL_LIMIT, 6, at the top).
  if (list.length) {
    add('workspaces', texts.workspaces, button);
    add('workspaces:all', texts.allTabs, button, { parentId: 'workspaces', type: 'radio' });
    each('workspaces', 'workspaces', button, 'radio');
  }
  add('save-window', texts.saveWindow, button);
  add('duplicates', texts.duplicates, button);
  // Downloads: the media downloader (in the switcher) and the download manager (its page).
  add('downloads', texts.downloads, button);
  add('downloader', texts.media, button, { parentId: 'downloads' });
  add('download-manager', texts.downloadManager, button, { parentId: 'downloads' });
  add('usage', texts.usage, button);
  add('usage:show', texts.usageItems.show, button, { parentId: 'usage' });
  add('usage:focus-start', texts.usageItems.focusStart, button, { parentId: 'usage' });
  add('usage:focus-end', texts.usageItems.focusEnd, button, { parentId: 'usage' });
  add('watched', texts.watched, button);
  add('toolbar-network', texts.network, button);
  add('snippets', texts.snippets, button);
  add('settings', texts.settings, button);
  add('whats-new', texts.whatsNew, button);
  return withMore(items, texts.more);
}

/** The toolbar button's menu takes at most ACTION_TOP_ITEMS items at its top: past that, the last ones go in a "More" item, the last at its top. */
export const ACTION_TOP_ITEMS = 6;
function withMore(items, title) {
  const top = items.filter((item) => item.contexts.includes('action') && !item.parentId);
  if (top.length <= ACTION_TOP_ITEMS) return items;
  const moved = new Set(top.slice(ACTION_TOP_ITEMS - 1).map((item) => item.id));
  const result = items.map((item) => (moved.has(item.id) ? { ...item, parentId: 'more' } : item));
  result.splice(result.findIndex((item) => moved.has(item.id)), 0, { id: 'more', title: plain(title), contexts: ['action'] });
  return result;
}

/** The member of `workspace` the open `tab` is: the one it is bound to (KEY.WORKSPACE_TABS: `bindings`), else the one at its address; or null. */
export function pageMember(workspace, tab, bindings = {}) {
  const bound = bindings[tab.id] && bindings[tab.id][workspace.id];
  return memberById(workspace, bound) || memberOf(workspace, tab.url || tab.pendingUrl);
}

/**
 * What changes as you go, by item id ({ checked } or { visible }): which workspace is in use; for the page shown (`tab`; null:
 * none known, those are left as they are) whether it is starred (`starred`) and which workspaces it is one of the tabs of;
 * whether it is too late to snooze until this evening (tomorrow evening instead, as in the switcher); whether a focus session
 * runs (`focusing`: End focus instead of Start focus).
 */
export function menuStates({ list, current }, tab, { starred = false, bindings = {}, now = new Date(), focusing = false } = {}) {
  const late = snoozeTimes(now).lateForEvening;
  const states = {
    'snooze:evening': { visible: !late }, 'snooze:tomorrow-evening': { visible: late },
    'usage:focus-start': { visible: !focusing }, 'usage:focus-end': { visible: !!focusing },
  };
  if (list.length) {
    for (const prefix of ['switch', 'workspaces']) {
      states[prefix + ':all'] = { checked: !current };
      for (const workspace of list) states[prefix + ':' + workspace.id] = { checked: workspace.id === current };
    }
  }
  if (tab) {
    states.star = { checked: !!starred };
    for (const workspace of list) states['add:' + workspace.id] = { checked: !!pageMember(workspace, tab, bindings) };
  }
  return states;
}

/** What an item's id names: { item, detail } ('switch:abc' -> { item: 'switch', detail: 'abc' }; 'star' -> { item: 'star', detail: '' }). */
export function menuChoice(id) {
  const text = String(id), at = text.indexOf(':');
  return at < 0 ? { item: text, detail: '' } : { item: text.slice(0, at), detail: text.slice(at + 1) };
}

/** When the snooze item `when` (MENU_SNOOZES) snoozes until, from `now`, or null. This evening, once it is too late for it, is tomorrow evening (a menu made before 17:00). */
export function menuSnoozeAt(when, now = new Date()) {
  const times = snoozeTimes(now);
  if (when === 'evening') return times.lateForEvening ? times.tomorrowEvening : times.evening;
  return { hour: times.hour, tomorrow: times.tomorrow, 'tomorrow-evening': times.tomorrowEvening, week: times.week }[when] ?? null;
}

// A short fingerprint of a long text (53 bits: cyrb53), with its length: what the items made are, kept small.
function fingerprint(text) {
  let first = 0xdeadbeef, second = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    first = Math.imul(first ^ code, 2654435761);
    second = Math.imul(second ^ code, 1597334677);
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909);
  second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909);
  return (4294967296 * (2097151 & second) + (first >>> 0)).toString(36) + '.' + text.length;
}

// What the menus hold: { signature: the items as made (their fingerprint), states: { id: its state as given, in JSON } };
// null: unknown (all made again next); undefined: not read yet. Kept in storage.session too (KEY.MENUS): the browser keeps
// the menus while this worker sleeps, so the one it starts again makes them only when they changed. Nothing is kept there
// once the browser has started again, or the extension was installed or updated: they are all made again then.
let made;
const keep = () => chrome.storage.session.set({ [KEY.MENUS]: made }).catch(() => {});
async function known() {
  if (made !== undefined) return made;
  const kept = (await chrome.storage.session.get(KEY.MENUS).catch(() => ({})))[KEY.MENUS];
  if (made === undefined) made = kept && typeof kept.signature === 'string' && kept.states && typeof kept.states === 'object' ? kept : null; // (not forgotten meanwhile)
  return made;
}
/** Are the menus known to be there, as made last (by this worker or one before it in this browser session)? */
export async function menusKnown() { return !!(await known()); }
/**
 * Make the menus `items` (menuItems), each with its state from `states` (menuStates): all of them again (removeAll, then
 * create) when they aren't the ones made last (another language, a workspace added or renamed, the browser has just
 * started), else only the states that changed. `api`: chrome.contextMenus (Firefox: chrome.menus). Resolves to whether
 * anything changed. One run at a time (background.js waits for each).
 */
export async function applyMenus(api, items, states) {
  const signature = fingerprint(JSON.stringify(items));
  const current = await known();
  if (!current || current.signature !== signature) {
    made = null;
    await chrome.storage.session.remove(KEY.MENUS).catch(() => {}); // (until all are made: a worker stopped halfway makes them again)
    await api.removeAll();
    const given = {};
    for (const item of items) {
      const state = states[item.id] || {};
      given[item.id] = JSON.stringify(state);
      try { api.create({ ...item, ...state }, () => void chrome.runtime.lastError); } catch {} // (one the browser refuses: the others still go in)
    }
    made = { signature, states: given };
    await keep();
    return true;
  }
  const changes = Object.entries(states).filter(([id, state]) => Object.hasOwn(current.states, id) && current.states[id] !== JSON.stringify(state));
  if (!changes.length) return false;
  for (const [id, state] of changes) current.states[id] = JSON.stringify(state);
  await Promise.all(changes.map(([id, state]) => Promise.resolve().then(() => api.update(id, state)).catch(() => {})));
  await keep();
  return true;
}
/** A click changes a checkmark by itself: every state is given again by the next applyMenus. */
export async function forgetMenuStates() {
  const current = await known();
  if (!current) return;
  for (const id of Object.keys(current.states)) current.states[id] = '';
  await keep();
}
/** The browser may have dropped the menus (the extension was updated): the next applyMenus makes them all again. */
export function forgetMenus() {
  made = null;
  chrome.storage.session.remove(KEY.MENUS).catch(() => {});
}
